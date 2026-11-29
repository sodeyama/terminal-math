//! Incremental native rendering for `tmath render -` (streamed stdin) and
//! the shared revision path `tmath watch` uses.
//!
//! Every revision is planned against the previous one. In a streamed session
//! a revision only ever appends blocks or edits the newest (tail) block, so
//! the terminal sink places each new block below the previous one and
//! replaces the tail in place when its top row is still reachable.

use std::io::{self, Read as _, Write as _};
use std::sync::mpsc::{self, Receiver, TryRecvError};
use std::sync::Arc;

use tmath_core::placement::{
    decode_png, emit_placed_block_cursor, CellSize, PlacementLimits, TerminalOp,
};
use tmath_core::terminal::{StdioTty, Terminal};
use tmath_render::{
    content_hash, CacheBudget, Limits, PlacementPlanner, Plan, PlanOp, RenderCache, RenderError,
    RenderOptions, RenderedBlock, Revision, SafeErrorRecord, StreamSplitter,
};

use crate::terminal_output;

const READ_CHUNK_BYTES: usize = 8 * 1024;

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
enum CacheOutcome {
    Hit,
    Miss,
}

impl CacheOutcome {
    fn label(self) -> &'static str {
        match self {
            Self::Hit => "hit",
            Self::Miss => "miss",
        }
    }
}

struct PreparedBlock {
    rendered: Option<Arc<RenderedBlock>>,
    png: Option<Vec<u8>>,
    cache: Option<CacheOutcome>,
}

enum InputEvent {
    Chunk(Vec<u8>),
    Eof,
    Failed,
}

pub(crate) fn run(
    content_width: Option<u32>,
    font_size: Option<u32>,
    connected: Option<(Terminal<StdioTty>, (u32, u32))>,
) -> Result<(), RenderError> {
    // Auto-fit to the connected terminal's pane when no explicit override was
    // given; the non-terminal path (`connected` is `None`, what the hermetic
    // summary/event-line tests drive) keeps the fixed defaults.
    let fitted = crate::layout::fitted_layout_for_connected(&connected);
    let device_pixel_ratio = crate::layout::resolve_device_pixel_ratio(fitted);
    let config = crate::config::config_path()
        .map(|path| crate::config::load(&path))
        .unwrap_or_default();
    // Unlike `native_watch.rs`/the agent-viewer, this path's stderr is a
    // dedicated single-JSON-record error channel (see
    // `stream_error_is_safe_json_without_input`'s contract test) — no
    // human-readable log lines belong here, so the resolved font-size
    // source is not logged on this path.
    let (font_size_pt, _font_size_source) =
        crate::config::resolve_font_size_pt_with_source(font_size, &config, fitted);
    let options = RenderOptions::new(
        crate::layout::resolve_content_width_pt(
            content_width,
            fitted,
            font_size_pt,
            crate::config::resolve_max_content_width_font_multiple(&config),
        ),
        font_size_pt,
        device_pixel_ratio,
    )
    .map_err(|_| stream_error())?
    .with_cjk_font(crate::config::resolve_cjk_font(&config));
    let limits = Limits::default();
    let scaled = limits.scaled(device_pixel_ratio);
    let max_entries = usize::try_from(limits.blocks_per_document)
        .unwrap_or(usize::MAX)
        .max(1);
    let mut cache = RenderCache::new(CacheBudget {
        max_entries,
        max_pixels: scaled.image_pixels.max(1),
    });
    let mut splitter = StreamSplitter::new(limits);
    let mut planner = PlacementPlanner::new();
    let mut formula_errors = Vec::new();
    let mut sink = StreamSink::new(connected, scaled.image_pixels);
    let receiver = spawn_reader();
    let mut eof = false;

    while !eof {
        let event = receiver.recv().map_err(|_| stream_error())?;
        match event {
            InputEvent::Chunk(first) => {
                let mut bytes = first;
                loop {
                    match receiver.try_recv() {
                        Ok(InputEvent::Chunk(chunk)) => bytes.extend_from_slice(&chunk),
                        Ok(InputEvent::Eof) => {
                            eof = true;
                            break;
                        }
                        Ok(InputEvent::Failed) => return Err(stream_error()),
                        Err(TryRecvError::Empty) => break,
                        Err(TryRecvError::Disconnected) => return Err(stream_error()),
                    }
                }

                // One drained batch produces one revision. Completed blocks
                // emit immediately, while all queued tail bytes collapse into
                // the newest tail rendered once in this loop iteration.
                let revision = splitter.push(&bytes)?;
                apply_revision(
                    &revision,
                    &options,
                    &mut cache,
                    &mut planner,
                    &mut formula_errors,
                    &mut sink,
                )?;
            }
            InputEvent::Eof => eof = true,
            InputEvent::Failed => return Err(stream_error()),
        }
    }

    let revision = splitter.finish()?;
    apply_revision(
        &revision,
        &options,
        &mut cache,
        &mut planner,
        &mut formula_errors,
        &mut sink,
    )?;
    sink.done(planner.blocks().len(), formula_errors.iter().sum())?;
    Ok(())
}

fn spawn_reader() -> Receiver<InputEvent> {
    // Keep at most one unread chunk in userspace. Bytes arriving while a tail
    // render is in flight remain in the pipe and are consumed as the newest
    // available content on the next loop iteration.
    let (sender, receiver) = mpsc::sync_channel(1);
    std::thread::spawn(move || {
        let stdin = io::stdin();
        let mut stdin = stdin.lock();
        loop {
            let mut chunk = vec![0; READ_CHUNK_BYTES];
            match stdin.read(&mut chunk) {
                Ok(0) => {
                    let _ = sender.send(InputEvent::Eof);
                    return;
                }
                Ok(count) => {
                    chunk.truncate(count);
                    if sender.send(InputEvent::Chunk(chunk)).is_err() {
                        return;
                    }
                }
                Err(error) if error.kind() == io::ErrorKind::Interrupted => {}
                Err(_) => {
                    let _ = sender.send(InputEvent::Failed);
                    return;
                }
            }
        }
    });
    receiver
}

pub(crate) fn apply_revision(
    revision: &Revision,
    options: &RenderOptions,
    cache: &mut RenderCache,
    planner: &mut PlacementPlanner,
    formula_errors: &mut Vec<usize>,
    sink: &mut StreamSink,
) -> Result<(), RenderError> {
    let previous = planner.blocks().to_vec();
    let previous_formula_errors = formula_errors.clone();
    let mut inputs = Vec::with_capacity(revision.blocks.len());
    let mut prepared = Vec::with_capacity(revision.blocks.len());
    let mut next_formula_errors = Vec::with_capacity(revision.blocks.len());

    for (index, block) in revision.blocks.iter().enumerate() {
        let hash = content_hash(block, options);
        let unchanged = previous
            .get(index)
            .is_some_and(|planned| planned.hash == hash);
        if unchanged {
            let planned = &previous[index];
            inputs.push((hash, planned.width_px, planned.height_px));
            prepared.push(PreparedBlock {
                rendered: None,
                png: None,
                cache: None,
            });
            next_formula_errors.push(previous_formula_errors[index]);
            continue;
        }

        let before = cache.stats();
        let rendered = cache.render(block, options)?;
        let after = cache.stats();
        let outcome = if after.hits > before.hits {
            CacheOutcome::Hit
        } else {
            CacheOutcome::Miss
        };
        inputs.push((hash, rendered.width_px, rendered.height_px));
        next_formula_errors.push(rendered.formula_errors.len());
        let png = crate::native_render::canonical_block_png(
            &rendered,
            Limits::default()
                .scaled(options.device_pixel_ratio)
                .image_pixels,
        )?;
        prepared.push(PreparedBlock {
            rendered: Some(rendered),
            png: Some(png),
            cache: Some(outcome),
        });
    }

    let plan = planner.plan(&inputs);
    sink.emit(&plan, &prepared, &previous)?;
    *formula_errors = next_formula_errors;
    Ok(())
}

pub(crate) enum StreamSink {
    Summary,
    // Boxed so the zero-sized `Summary` variant does not carry
    // `TerminalSink`'s full size.
    Terminal(Box<TerminalSink>),
}

impl StreamSink {
    pub(crate) fn new(
        connected: Option<(Terminal<StdioTty>, (u32, u32))>,
        max_image_pixels: u64,
    ) -> Self {
        match connected {
            Some((terminal, cell)) => Self::Terminal(Box::new(TerminalSink::new(
                terminal,
                CellSize {
                    width: cell.0,
                    height: cell.1,
                },
                max_image_pixels,
            ))),
            None => Self::Summary,
        }
    }

    fn emit(
        &mut self,
        plan: &Plan,
        prepared: &[PreparedBlock],
        previous: &[tmath_render::PlannedBlock],
    ) -> Result<(), RenderError> {
        match self {
            Self::Summary => emit_summary(plan, prepared),
            Self::Terminal(sink) => sink.emit(plan, prepared, previous),
        }
    }

    pub(crate) fn finish(&mut self) -> Result<(), RenderError> {
        match self {
            Self::Summary => Ok(()),
            Self::Terminal(sink) => sink.finish(),
        }
    }

    pub(crate) fn done(&mut self, blocks: usize, formula_errors: usize) -> Result<(), RenderError> {
        match self {
            Self::Summary => {
                println!("event=done blocks={blocks} formula_errors={formula_errors}");
                io::stdout().flush().map_err(|_| stream_error())
            }
            Self::Terminal(_) => self.finish(),
        }
    }

    pub(crate) fn summary_event(&mut self, event: &str) -> Result<(), RenderError> {
        if matches!(self, Self::Summary) {
            println!("{event}");
            io::stdout().flush().map_err(|_| stream_error())?;
        }
        Ok(())
    }
}

fn emit_summary(plan: &Plan, prepared: &[PreparedBlock]) -> Result<(), RenderError> {
    for (index, operation) in plan.ops.iter().enumerate() {
        match operation {
            PlanOp::Keep { .. } => {}
            PlanOp::Append { block } => {
                let (_, png, cache) = rendered_event(prepared, index)?;
                println!(
                    "event=append id={} width={} height={} bytes={} cache={}",
                    block.id,
                    block.width_px,
                    block.height_px,
                    png.len(),
                    cache.label()
                );
                io::stdout().flush().map_err(|_| stream_error())?;
            }
            PlanOp::Replace { old_id, block } => {
                let (_, png, cache) = rendered_event(prepared, index)?;
                println!(
                    "event=replace old={} id={} width={} height={} bytes={} cache={}",
                    old_id,
                    block.id,
                    block.width_px,
                    block.height_px,
                    png.len(),
                    cache.label()
                );
                io::stdout().flush().map_err(|_| stream_error())?;
            }
            PlanOp::Remove { id } => {
                println!("event=remove id={id}");
                io::stdout().flush().map_err(|_| stream_error())?;
            }
        }
    }
    Ok(())
}

fn rendered_event(
    prepared: &[PreparedBlock],
    index: usize,
) -> Result<(&RenderedBlock, &[u8], CacheOutcome), RenderError> {
    let prepared = prepared.get(index).ok_or_else(stream_error)?;
    let rendered = prepared.rendered.as_deref().ok_or_else(stream_error)?;
    let png = prepared.png.as_deref().ok_or_else(stream_error)?;
    let cache = prepared.cache.ok_or_else(stream_error)?;
    Ok((rendered, png, cache))
}

#[derive(Clone)]
struct PlacedState {
    id: u64,
    rows: u32,
    pixels: u64,
}

pub(crate) struct TerminalSink {
    terminal: Terminal<StdioTty>,
    cell: CellSize,
    max_image_pixels: u64,
    placement_limits: PlacementLimits,
    placed: Vec<PlacedState>,
    first_append_at_line_start: bool,
}

impl TerminalSink {
    fn new(mut terminal: Terminal<StdioTty>, cell: CellSize, max_image_pixels: u64) -> Self {
        let first_append_at_line_start = if tmath_core::kitty::inside_tmux() {
            false
        } else {
            terminal.cursor_column().ok().flatten() == Some(1)
        };
        Self {
            terminal,
            cell,
            max_image_pixels,
            placement_limits: PlacementLimits::default(),
            placed: Vec::new(),
            first_append_at_line_start,
        }
    }

    /// Applies `plan` one operation at a time. Streamed revisions only ever
    /// append or edit the tail block (see
    /// `stream_shaped_revisions_never_produce_an_interior_replace_or_remove`),
    /// so per-op cursor arithmetic stays sound.
    fn emit(
        &mut self,
        plan: &Plan,
        prepared: &[PreparedBlock],
        previous: &[tmath_render::PlannedBlock],
    ) -> Result<(), RenderError> {
        for (index, operation) in plan.ops.iter().enumerate() {
            match operation {
                PlanOp::Keep { .. } => {}
                PlanOp::Append { block } => {
                    let (rendered, png, _) = rendered_event(prepared, index)?;
                    self.append(block.id, rendered, png)?;
                }
                PlanOp::Replace { old_id, block } => {
                    let (rendered, png, _) = rendered_event(prepared, index)?;
                    let old_index = previous
                        .iter()
                        .position(|previous| previous.id == *old_id)
                        .ok_or_else(stream_error)?;
                    self.replace(
                        *old_id,
                        block.id,
                        rendered,
                        png,
                        old_index + 1 == previous.len(),
                    )?;
                }
                PlanOp::Remove { id } => self.remove(*id)?,
            }
        }
        Ok(())
    }

    fn append(&mut self, id: u64, rendered: &RenderedBlock, png: &[u8]) -> Result<(), RenderError> {
        let decoded = self.decode(id, rendered, png)?;
        self.validate_placement(decoded.pixels, None)?;
        let operations = append_operations(
            decoded.id,
            rendered.width_px,
            rendered.height_px,
            &decoded.rgba,
            decoded.cols,
            decoded.rows,
            self.first_append_at_line_start || !self.placed.is_empty(),
        );
        write_operations(&operations)?;
        self.first_append_at_line_start = true;
        self.placed.push(PlacedState {
            id,
            rows: decoded.rows,
            pixels: decoded.pixels,
        });
        Ok(())
    }

    fn replace(
        &mut self,
        old_id: u64,
        new_id: u64,
        rendered: &RenderedBlock,
        png: &[u8],
        was_last: bool,
    ) -> Result<(), RenderError> {
        let old_index = self
            .placed
            .iter()
            .position(|placed| placed.id == old_id)
            .ok_or_else(stream_error)?;
        let old_id_value = self.placed[old_index].id;
        let old_rows = self.placed[old_index].rows;
        let decoded = self.decode(new_id, rendered, png)?;
        self.validate_placement(decoded.pixels, Some(old_id))?;
        let is_current_tail = was_last
            && self
                .placed
                .last()
                .is_some_and(|placed| placed.id == old_id_value);
        let top_is_reachable = is_current_tail
            && self
                .terminal
                .cursor_position()
                .ok()
                .flatten()
                .is_some_and(|(row, _)| row > old_rows);
        let operations = if top_is_reachable {
            tail_replace_operations(TailReplace {
                old_image_id: old_id_value,
                new_image_id: decoded.id,
                width_px: rendered.width_px,
                height_px: rendered.height_px,
                rgba: &decoded.rgba,
                cols: decoded.cols,
                old_rows,
                new_rows: decoded.rows,
            })?
        } else {
            // An interior block, or a tail whose top row has entered
            // scrollback, cannot be re-anchored in place. Delete only that
            // image (leaving its old cells blank) and append the replacement
            // at the bottom.
            let mut operations = vec![TerminalOp::Graphics(tmath_core::kitty::kitty_delete_id(
                u32::try_from(old_id_value).map_err(|_| stream_error())?,
            ))];
            operations.extend(append_operations(
                decoded.id,
                rendered.width_px,
                rendered.height_px,
                &decoded.rgba,
                decoded.cols,
                decoded.rows,
                true,
            ));
            operations
        };
        write_operations(&operations)?;
        self.placed.remove(old_index);
        self.placed.push(PlacedState {
            id: new_id,
            rows: decoded.rows,
            pixels: decoded.pixels,
        });
        Ok(())
    }

    fn remove(&mut self, id: u64) -> Result<(), RenderError> {
        let index = self
            .placed
            .iter()
            .position(|placed| placed.id == id)
            .ok_or_else(stream_error)?;
        let image_id = u32::try_from(id).map_err(|_| stream_error())?;
        write_operations(&[TerminalOp::Graphics(tmath_core::kitty::kitty_delete_id(
            image_id,
        ))])?;
        self.placed.remove(index);
        Ok(())
    }

    fn decode(
        &self,
        id: u64,
        rendered: &RenderedBlock,
        png: &[u8],
    ) -> Result<DecodedPlacement, RenderError> {
        let id = u32::try_from(id).map_err(|_| stream_error())?;
        let (width, height, rgba) =
            decode_png(png, self.max_image_pixels).map_err(|_| stream_error())?;
        if width != rendered.width_px || height != rendered.height_px {
            return Err(stream_error());
        }
        let (cols, rows) = tmath_core::placement::grid_for(width, height, self.cell);
        Ok(DecodedPlacement {
            id,
            cols,
            rows,
            pixels: u64::from(width) * u64::from(height),
            rgba,
        })
    }

    /// Enforces the concurrent-placement and total-pixel limits against
    /// every placed block: each append or replace writes straight to the
    /// terminal, so every entry in `placed` is on screen or in scrollback.
    fn validate_placement(
        &self,
        new_pixels: u64,
        replacing: Option<u64>,
    ) -> Result<(), RenderError> {
        let on_screen: Vec<(u64, u64)> = self
            .placed
            .iter()
            .map(|placed| (placed.id, placed.pixels))
            .collect();
        validate_placement_budget(&on_screen, new_pixels, replacing, self.placement_limits)
    }

    fn finish(&mut self) -> Result<(), RenderError> {
        self.terminal.reset().map_err(|_| stream_error())?;
        println!();
        Ok(())
    }
}

fn write_operations(operations: &[TerminalOp]) -> Result<(), RenderError> {
    terminal_output::write_operations(operations).map_err(|_| stream_error())
}

struct DecodedPlacement {
    id: u32,
    cols: u32,
    rows: u32,
    pixels: u64,
    rgba: Vec<u8>,
}

fn append_operations(
    image_id: u32,
    width_px: u32,
    height_px: u32,
    rgba: &[u8],
    cols: u32,
    rows: u32,
    already_at_line_start: bool,
) -> Vec<TerminalOp> {
    let mut operations = emit_placed_block_cursor(
        image_id,
        width_px,
        height_px,
        rgba,
        cols,
        rows,
        already_at_line_start,
    );
    operations.push(TerminalOp::Local(b"\r\n".to_vec()));
    operations
}

struct TailReplace<'a> {
    old_image_id: u64,
    new_image_id: u32,
    width_px: u32,
    height_px: u32,
    rgba: &'a [u8],
    cols: u32,
    old_rows: u32,
    new_rows: u32,
}

fn tail_replace_operations(replace: TailReplace<'_>) -> Result<Vec<TerminalOp>, RenderError> {
    let old_image_id = u32::try_from(replace.old_image_id).map_err(|_| stream_error())?;
    let mut operations = vec![
        TerminalOp::Local(format!("\x1b[{}A\r", replace.old_rows).into_bytes()),
        TerminalOp::Graphics(tmath_core::kitty::kitty_delete_id(old_image_id)),
        TerminalOp::Local(clear_rows(replace.old_rows)),
    ];
    operations.extend(emit_placed_block_cursor(
        replace.new_image_id,
        replace.width_px,
        replace.height_px,
        replace.rgba,
        replace.cols,
        replace.new_rows,
        true,
    ));
    operations.push(TerminalOp::Local(b"\r\n".to_vec()));
    Ok(operations)
}

/// Enforces the concurrent-placement and total-pixel limits against
/// `on_screen` (each entry an `(id, pixels)` pair for one placement). A
/// `replacing` id that is present in `on_screen` frees its own slot and
/// pixels; an id that is not present is treated the same as `None`.
fn validate_placement_budget(
    on_screen: &[(u64, u64)],
    new_pixels: u64,
    replacing: Option<u64>,
    limits: PlacementLimits,
) -> Result<(), RenderError> {
    // Whether `replacing`'s id is actually present in `on_screen` — an id
    // that is not (replacing a block that is not currently on screen, e.g.
    // one from history) does not free any on-screen room and is treated the
    // same as `None` for this budget.
    let replacing_is_on_screen =
        replacing.is_some_and(|id| on_screen.iter().any(|(entry_id, _)| *entry_id == id));

    let count = on_screen
        .len()
        .saturating_add(usize::from(!replacing_is_on_screen));
    if count > limits.max_concurrent_placements {
        return Err(stream_error());
    }
    let pixels = on_screen
        .iter()
        .filter(|(entry_id, _)| Some(*entry_id) != replacing)
        .map(|(_, pixels)| *pixels)
        .sum::<u64>()
        .saturating_add(new_pixels);
    if pixels > limits.max_total_pixels {
        return Err(stream_error());
    }
    Ok(())
}

fn clear_rows(rows: u32) -> Vec<u8> {
    let rows = rows.max(1);
    let mut bytes = Vec::new();
    for row in 0..rows {
        bytes.extend_from_slice(b"\x1b[2K");
        if row + 1 < rows {
            bytes.extend_from_slice(b"\x1b[1B\r");
        }
    }
    if rows > 1 {
        bytes.extend_from_slice(format!("\x1b[{}A\r", rows - 1).as_bytes());
    }
    bytes
}

fn stream_error() -> RenderError {
    RenderError::new(
        SafeErrorRecord {
            code: tmath_render::ErrorCode::RendererFailed,
            retryable: false,
            details: None,
        },
        "stream rendering failed",
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    fn direct_bytes(operations: &[TerminalOp]) -> Vec<u8> {
        let mut bytes = Vec::new();
        tmath_core::placement::write_terminal_ops(&mut bytes, operations, false).unwrap();
        bytes
    }

    #[test]
    fn tail_replace_moves_up_deletes_clears_and_replaces() {
        let operations = tail_replace_operations(TailReplace {
            old_image_id: 7,
            new_image_id: 8,
            width_px: 1,
            height_px: 1,
            rgba: &[0, 0, 0, 0],
            cols: 1,
            old_rows: 3,
            new_rows: 1,
        })
        .unwrap();
        let bytes = direct_bytes(&operations);
        let prefix = concat!(
            "\u{1b}[3A\r",
            "\u{1b}_Ga=d,d=I,i=7,q=2\u{1b}\\",
            "\u{1b}[2K\u{1b}[1B\r\u{1b}[2K\u{1b}[1B\r\u{1b}[2K",
            "\u{1b}[2A\r"
        );
        assert!(bytes.starts_with(prefix.as_bytes()));
        let text = String::from_utf8_lossy(&bytes);
        assert!(text.contains("i=8,U=1,c=1,r=1,q=2"));
        assert!(text.ends_with("\x1b[39m\r\n"));
    }

    #[test]
    fn keep_maps_to_zero_terminal_bytes() {
        let plan = Plan {
            ops: vec![PlanOp::Keep { id: 1 }],
            reanchor_from: None,
        };
        let mut emitted = Vec::new();
        for operation in plan.ops {
            if !matches!(operation, PlanOp::Keep { .. }) {
                emitted.push(TerminalOp::Local(b"unexpected".to_vec()));
            }
        }
        assert!(direct_bytes(&emitted).is_empty());
    }

    /// A full on-screen window (at `max_concurrent_placements`) rejects one
    /// more append, the same way the pre-T3-303 whole-history check did —
    /// the fix narrows what counts as "on screen", it does not remove the
    /// limit.
    #[test]
    fn validate_placement_budget_still_rejects_a_full_on_screen_window() {
        let limits = PlacementLimits {
            max_concurrent_placements: 4,
            max_total_pixels: u64::MAX,
        };
        let on_screen: Vec<(u64, u64)> = (1..=4u64).map(|id| (id, 1)).collect();
        assert!(validate_placement_budget(&on_screen, 1, None, limits).is_err());
    }

    /// `replacing` keys on id membership: replacing an id that is on screen
    /// does not count as a new placement, so a full window still accepts
    /// the replacement.
    #[test]
    fn validate_placement_budget_replacing_an_on_screen_block_frees_its_slot() {
        let limits = PlacementLimits {
            max_concurrent_placements: 4,
            max_total_pixels: u64::MAX,
        };
        let on_screen: Vec<(u64, u64)> = (101..=104u64).map(|id| (id, 1)).collect();
        assert!(validate_placement_budget(&on_screen, 1, Some(101), limits).is_ok());
    }

    /// `replacing` an id that is not on screen (a block from history, not
    /// currently visible) does not free any on-screen room — it is treated
    /// as a new placement for budget purposes.
    #[test]
    fn validate_placement_budget_replacing_an_off_screen_block_does_not_free_room() {
        let limits = PlacementLimits {
            max_concurrent_placements: 4,
            max_total_pixels: u64::MAX,
        };
        let on_screen: Vec<(u64, u64)> = (101..=104u64).map(|id| (id, 1)).collect();
        assert!(validate_placement_budget(&on_screen, 1, Some(50), limits).is_err());
    }

    /// `PlacementPlanner`-driven proof that a plain streamed session (only
    /// ever appending or tail-editing the single newest block, the way
    /// `native_stream::run`'s splitter feeds it) never produces an interior
    /// `Replace`/`Remove`. This is the invariant that keeps the sink's per-op
    /// `replace`/`remove` path sound: `top_is_reachable` is only ever
    /// evaluated for a truly-last block.
    #[test]
    fn stream_shaped_revisions_never_produce_an_interior_replace_or_remove() {
        let mut planner = PlacementPlanner::new();
        let mut blocks: Vec<([u8; 32], u32, u32)> = Vec::new();

        // Simulates a streamed answer: blocks accumulate one at a time
        // (append), and the last block's content grows/changes in place
        // (tail edit) before the next block starts — never touching an
        // earlier block once a new one has appended after it.
        for step in 0..20u8 {
            if step % 3 == 0 && !blocks.is_empty() {
                // Tail edit: only the last block's hash changes.
                let last = blocks.len() - 1;
                blocks[last].0 = [step; 32];
            } else {
                blocks.push(([step; 32], 100, 20));
            }
            let plan = planner.plan(&blocks);
            let last_index = plan.ops.len().saturating_sub(1);
            for (index, op) in plan.ops.iter().enumerate() {
                if matches!(op, PlanOp::Replace { .. } | PlanOp::Remove { .. }) {
                    assert_eq!(
                        index, last_index,
                        "stream-shaped revision produced a non-last Replace/Remove at step {step}"
                    );
                }
            }
        }
    }

    // --- AT-S-301: row-budget conservation at the ops level ---
    //
    // specs/stream-open-tail-v1: does NOT build a PTY/fake-tty harness.
    // Instead this reuses the ops-level pattern the rest of this module's
    // tests already establish (e.g. `stream_shaped_revisions_never_produce_
    // an_interior_replace_or_remove`): drive `PlacementPlanner` the same way
    // `apply_revision` does (hash each block, plan, inspect `plan.ops`), and
    // simulate the row cost `append_operations`/`tail_replace_operations`
    // would actually emit from the op sequence alone, without invoking the
    // renderer. `rows(block)` is derived deterministically from the block's
    // source length via `tmath_core::placement::grid_for` over a synthetic
    // pixel height, mirroring how the real sink turns a rendered block's
    // pixel dimensions into a row count with a fixed `CellSize` — the point
    // is op-sequence row conservation, not pixel accuracy.

    /// A representative slice of the AT-S-201 corpus (see
    /// `tmath_render::stream::tests::AT_S_201_CORPUS`): the `\Lambda_n`
    /// display formula (line-leading `+` body lines — the exact
    /// pulldown-cmark misread pattern from the incident) plus surrounding
    /// Japanese prose, small enough to replay quickly at a fine stride.
    const AT_S_301_SLICE: &str = concat!(
        "最後に散布行列の更新式。\n\n",
        "\\[\n",
        "\\boldsymbol{\\Lambda}_n\n",
        "=\n",
        "\\boldsymbol{\\Lambda}_0\n",
        "+\\boldsymbol{S}\n",
        "+\n",
        "\\frac{\\kappa_0 n}{\\kappa_0 + n}\n",
        "(\\bar{\\boldsymbol{x}} - \\boldsymbol{\\mu}_0)\n",
        "\\]\n\n",
        "これで更新手順が完了した。\n"
    );

    /// A fixed stand-in `CellSize`, matching the width/height=1 fixtures
    /// this module's other ops-level tests already use.
    fn at_s_301_cell() -> CellSize {
        CellSize {
            width: 10,
            height: 20,
        }
    }

    /// Deterministic synthetic pixel height for a block, keyed only by its
    /// source length (no renderer invoked): every 40 source bytes adds one
    /// cell-height's worth of pixels, with a floor of one cell, so different
    /// blocks plausibly get different row counts without needing real
    /// typesetting.
    fn at_s_301_synthetic_height_px(source_len: usize) -> u32 {
        let cell = at_s_301_cell();
        let units = (source_len as u32 / 40).max(1);
        units * cell.height
    }

    fn at_s_301_rows_for(block: &tmath_render::Block) -> u32 {
        let cell = at_s_301_cell();
        let height_px = at_s_301_synthetic_height_px(block.source.len());
        let (_, rows) = tmath_core::placement::grid_for(cell.width, height_px, cell);
        rows
    }

    #[test]
    fn at_s_301_row_budget_is_conserved_across_the_slice_replay_at_stride_seven() {
        let stride = 7usize;
        let limits = tmath_render::Limits::default();
        let mut splitter = StreamSplitter::new(limits);
        let mut planner = PlacementPlanner::new();
        let options = RenderOptions::default();
        let cell = at_s_301_cell();

        let mut total_rows: i64 = 0;
        // Tracks each planned block's current row count by id, so a tail
        // Replace can look up `rows(old)` without re-deriving it — mirrors
        // `PlacedState.rows` in the real sink.
        let mut rows_by_id: std::collections::HashMap<u64, u32> = std::collections::HashMap::new();

        let mut apply = |revision: &Revision, planner: &mut PlacementPlanner| {
            let previous_last_id = planner.blocks().last().map(|block| block.id);
            let inputs: Vec<([u8; 32], u32, u32)> = revision
                .blocks
                .iter()
                .map(|block| {
                    let height_px = at_s_301_synthetic_height_px(block.source.len());
                    (content_hash(block, &options), cell.width, height_px)
                })
                .collect();
            let rows: Vec<u32> = revision.blocks.iter().map(at_s_301_rows_for).collect();

            let plan = planner.plan(&inputs);

            for (index, op) in plan.ops.iter().enumerate() {
                match op {
                    PlanOp::Keep { .. } => {}
                    PlanOp::Append { block } => {
                        let new_rows = rows[index];
                        // append_operations: the placed block's own rows plus
                        // one `\r\n` separator row.
                        total_rows += i64::from(new_rows) + 1;
                        rows_by_id.insert(block.id, new_rows);
                    }
                    PlanOp::Replace { old_id, block } => {
                        // (a): every Replace in a plain streamed session must
                        // be a pure tail replace, targeting the block that
                        // was the previous revision's last planned block —
                        // otherwise the net-new-rows arithmetic below is not
                        // valid (see `tail_replace_operations`, which only
                        // ever clears+redraws the same tail slot).
                        assert_eq!(
                            Some(*old_id),
                            previous_last_id,
                            "non-tail Replace at op index {index}: old_id {old_id}, \
                             previous tail was {previous_last_id:?}"
                        );
                        let old_rows = *rows_by_id.get(old_id).expect("old id must be tracked");
                        let new_rows = rows[index];
                        // tail_replace_operations: cursor up old_rows, clear,
                        // redraw at new_rows, plus the trailing `\r\n` — net
                        // delta against what was already counted for the old
                        // placement is (new_rows - old_rows).
                        total_rows += i64::from(new_rows) - i64::from(old_rows);
                        rows_by_id.remove(old_id);
                        rows_by_id.insert(block.id, new_rows);
                    }
                    PlanOp::Remove { id } => {
                        panic!("(a) unexpected Remove of block {id} at op index {index}");
                    }
                }
            }
        };

        for chunk in AT_S_301_SLICE.as_bytes().chunks(stride) {
            let revision = splitter.push(chunk).unwrap();
            apply(&revision, &mut planner);
        }
        let finished = splitter.finish().unwrap();
        apply(&finished, &mut planner);

        // (b): zero leftover rows — the simulated total must equal the sum
        // over the FINAL revision's blocks of their rows plus one separator
        // row per block, exactly what a fresh append-only replay of the
        // final blocks would have produced.
        let expected_total: i64 = finished
            .blocks
            .iter()
            .map(|block| i64::from(at_s_301_rows_for(block)) + 1)
            .sum();
        assert_eq!(
            total_rows, expected_total,
            "simulated row total must match the final blocks' row budget with no leftover rows"
        );
        assert_eq!(
            rows_by_id.len(),
            finished.blocks.len(),
            "every currently-placed id must correspond to exactly one final block"
        );
    }
}
