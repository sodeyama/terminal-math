//! Math fast path: one LaTeX formula straight to a PNG that fills a whole
//! number of terminal cells, with no Typst page and no shared engine.
//!
//! The block pipeline (`render_block`) composes every block into a Typst
//! page and serializes all renders behind `render_guard`. Display math in a
//! coding-agent reply needs neither: RaTeX already emits outline SVG, and
//! `resvg` rasterizes it directly. Nothing here touches shared mutable
//! state, so [`render_math_batch`] runs items on a worker pool.
//!
//! The PNG is sized to `columns × cell` by `rows × cell` device pixels
//! exactly, so a terminal that draws it over that cell box never resamples
//! it (AT-M-301).

use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Mutex;
use std::time::Instant;

use ratex_types::color::Color;
use resvg::{tiny_skia, usvg};

use crate::limits::RenderDeadline;
use crate::math::formula_svg;
use crate::prose::boost_edge_alpha_with_gamma;
use crate::{ErrorCode, Limits, RenderError, SafeErrorRecord};

/// Largest cell box the fast path accepts, per axis, in device pixels.
pub const MAX_CELL_PX: u32 = 256;
/// Largest picture in cells per axis: Claude Code's `Image` takes 1-255.
pub const MAX_CELLS: u32 = 255;
/// Upper bound on worker threads for one batch.
pub const MAX_WORKERS: usize = 8;

/// Device pixels of one terminal cell.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct CellBox {
    pub width_px: u32,
    pub height_px: u32,
}

/// How a formula is drawn into the cell grid.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct MathRasterOptions {
    pub cell: CellBox,
    /// Size of one em in device pixels before any fit-to-width shrink.
    pub em_px: f64,
    /// Straight sRGB ink color.
    pub color: [u8; 3],
    /// Widest picture, in cells; wider formulas are scaled down to fit.
    pub max_columns: u32,
    /// Exponent applied to antialiased edge coverage; `1.0` is none.
    pub edge_alpha_gamma: f64,
}

/// One formula to render.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct MathItem {
    pub latex: String,
    pub display: bool,
}

/// A rendered formula sized to whole cells.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct MathRaster {
    pub png: Vec<u8>,
    pub width_px: u32,
    pub height_px: u32,
    pub columns: u32,
    pub rows: u32,
    pub duration_ms: u64,
}

/// Renders one formula through the fast path.
pub fn render_math_raster(
    item: &MathItem,
    options: &MathRasterOptions,
    limits: &Limits,
) -> Result<MathRaster, RenderError> {
    validate_options(options)?;
    let started = Instant::now();
    let deadline = RenderDeadline::new(limits.render_duration_ms);
    let mut raster = rasterize(item, options, limits, &deadline)?;
    raster.duration_ms = u64::try_from(started.elapsed().as_millis()).unwrap_or(u64::MAX);
    Ok(raster)
}

/// Renders every item on up to `workers` threads (clamped to
/// `1..=MAX_WORKERS` and to the item count). Results keep input order, and
/// one failing item never affects the others.
pub fn render_math_batch(
    items: &[MathItem],
    options: &MathRasterOptions,
    limits: &Limits,
    workers: usize,
) -> Vec<Result<MathRaster, RenderError>> {
    if items.is_empty() {
        return Vec::new();
    }
    let workers = workers.clamp(1, MAX_WORKERS).min(items.len());
    if workers == 1 {
        return items
            .iter()
            .map(|item| render_math_raster(item, options, limits))
            .collect();
    }
    let next = AtomicUsize::new(0);
    let slots: Vec<Mutex<Option<Result<MathRaster, RenderError>>>> =
        items.iter().map(|_| Mutex::new(None)).collect();
    std::thread::scope(|scope| {
        for _ in 0..workers {
            scope.spawn(|| loop {
                let index = next.fetch_add(1, Ordering::Relaxed);
                let Some(item) = items.get(index) else { break };
                let result = render_math_raster(item, options, limits);
                if let Ok(mut slot) = slots[index].lock() {
                    *slot = Some(result);
                }
            });
        }
    });
    slots
        .into_iter()
        .map(|slot| {
            slot.into_inner()
                .ok()
                .flatten()
                .unwrap_or_else(|| Err(failed("math worker produced no result")))
        })
        .collect()
}

/// An inline (text-style) formula sits in one terminal row beside the prose:
/// its em is the size of the terminal's text rather than a whole row, it is
/// scaled down to one row when taller, and its baseline lands on the row's
/// text baseline (this fraction of the row from the top).
const INLINE_EM_RATIO: f64 = 0.95;
const INLINE_BASELINE: f64 = 0.74;

fn rasterize(
    item: &MathItem,
    options: &MathRasterOptions,
    limits: &Limits,
    deadline: &RenderDeadline,
) -> Result<MathRaster, RenderError> {
    // The PNG budget matches Claude Code's 2 MiB `Image` source cap at the
    // default limits (512 KiB × 2²); pixel bounds scale the same way.
    let scaled = limits.scaled(2);
    scaled.check_source_bytes_per_block(item.latex.len() as u64)?;

    let [r, g, b] = options.color;
    let color = Color {
        r: f32::from(r) / 255.0,
        g: f32::from(g) / 255.0,
        b: f32::from(b) / 255.0,
        a: 1.0,
    };
    // One SVG user unit is one device pixel at the unshrunk size.
    let em_px = if item.display {
        options.em_px
    } else {
        options.em_px * INLINE_EM_RATIO
    };
    let image = formula_svg(&item.latex, item.display, em_px, color, limits, deadline)?;
    let ink_w = image.width_pt.max(1.0);
    let ink_h = (image.height_pt + image.depth_pt).max(1.0);

    let cell_w = f64::from(options.cell.width_px);
    let cell_h = f64::from(options.cell.height_px);
    let max_w = (f64::from(options.max_columns) * cell_w).min(f64::from(scaled.image_width_px));
    let max_rows = if item.display { MAX_CELLS } else { 1 };
    let max_h = (f64::from(max_rows) * cell_h).min(f64::from(scaled.image_height_px));
    let shrink = (max_w / ink_w).min(max_h / ink_h).min(1.0);
    let draw_w = ink_w * shrink;
    let draw_h = ink_h * shrink;

    let columns = cells_for(draw_w, cell_w);
    let rows = cells_for(draw_h, cell_h);
    let width_px = columns * options.cell.width_px;
    let height_px = rows * options.cell.height_px;
    scaled.check_image_width_px(width_px)?;
    scaled.check_image_height_px(height_px)?;
    scaled.check_image_pixels(u64::from(width_px) * u64::from(height_px))?;

    let tree = usvg::Tree::from_data(&image.svg, &usvg::Options::default())
        .map_err(|_| failed("formula SVG did not parse"))?;
    deadline.checkpoint()?;
    let size = tree.size();
    // ratex-svg writes its size in `pt`, which usvg reads as 4/3 px; map the
    // tree back to user units, then apply the fit shrink.
    let scale_x = (ink_w / f64::from(size.width())) * shrink;
    let scale_y = (ink_h / f64::from(size.height())) * shrink;
    // Whole-pixel offsets keep fraction bars and rules on the pixel grid.
    let dx = ((f64::from(width_px) - draw_w) / 2.0).floor();
    let dy = if item.display {
        ((f64::from(height_px) - draw_h) / 2.0).floor()
    } else {
        let baseline = f64::from(height_px) * INLINE_BASELINE;
        (baseline - image.height_pt * shrink)
            .clamp(0.0, (f64::from(height_px) - draw_h).max(0.0))
            .floor()
    };
    let mut pixmap =
        tiny_skia::Pixmap::new(width_px, height_px).ok_or_else(|| failed("pixmap allocation"))?;
    let transform = tiny_skia::Transform::from_row(
        scale_x as f32,
        0.0,
        0.0,
        scale_y as f32,
        dx as f32,
        dy as f32,
    );
    resvg::render(&tree, transform, &mut pixmap.as_mut());
    deadline.checkpoint()?;
    boost_edge_alpha_with_gamma(pixmap.data_mut(), options.edge_alpha_gamma);

    let png = pixmap
        .encode_png()
        .map_err(|_| failed("PNG encoding failed"))?;
    scaled.check_raw_png_bytes(png.len() as u64)?;
    deadline.checkpoint()?;
    Ok(MathRaster {
        png,
        width_px,
        height_px,
        columns,
        rows,
        duration_ms: 0,
    })
}

fn cells_for(extent_px: f64, cell_px: f64) -> u32 {
    let cells = (extent_px / cell_px).ceil();
    // `extent_px` is already bounded by `MAX_CELLS × cell_px`.
    (cells as u32).clamp(1, MAX_CELLS)
}

fn validate_options(options: &MathRasterOptions) -> Result<(), RenderError> {
    let cell_ok = |px: u32| (1..=MAX_CELL_PX).contains(&px);
    let valid = cell_ok(options.cell.width_px)
        && cell_ok(options.cell.height_px)
        && options.em_px.is_finite()
        && (4.0..=512.0).contains(&options.em_px)
        && (1..=MAX_CELLS).contains(&options.max_columns)
        && options.edge_alpha_gamma.is_finite()
        && (0.25..=4.0).contains(&options.edge_alpha_gamma);
    if valid {
        Ok(())
    } else {
        Err(RenderError::new(
            SafeErrorRecord {
                code: ErrorCode::RendererInputLimit,
                retryable: false,
                details: None,
            },
            "math raster options out of range",
        ))
    }
}

fn failed(message: &'static str) -> RenderError {
    RenderError::new(
        SafeErrorRecord {
            code: ErrorCode::RendererFailed,
            retryable: false,
            details: None,
        },
        message,
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    const CORPUS: &str = include_str!("../../../../tests/fixtures/math-corpus-24.json");

    fn corpus() -> Vec<MathItem> {
        serde_json::from_str::<Vec<String>>(CORPUS)
            .expect("corpus fixture is a JSON string array")
            .into_iter()
            .map(|latex| MathItem {
                latex,
                display: true,
            })
            .collect()
    }

    fn options() -> MathRasterOptions {
        MathRasterOptions {
            cell: CellBox {
                width_px: 14,
                height_px: 30,
            },
            em_px: 30.0,
            color: [0xd0, 0xe0, 0xf0],
            max_columns: 120,
            edge_alpha_gamma: 1.0,
        }
    }

    fn decode(png_bytes: &[u8]) -> (u32, u32, Vec<u8>) {
        let mut decoder = png::Decoder::new(std::io::Cursor::new(png_bytes));
        decoder.set_transformations(png::Transformations::EXPAND);
        let mut reader = decoder.read_info().expect("valid PNG header");
        let mut buffer = vec![0; reader.output_buffer_size().expect("buffer size")];
        let info = reader.next_frame(&mut buffer).expect("valid PNG frame");
        assert_eq!(info.color_type, png::ColorType::Rgba);
        buffer.truncate(info.buffer_size());
        (info.width, info.height, buffer)
    }

    fn item(latex: &str) -> MathItem {
        MathItem {
            latex: latex.to_owned(),
            display: true,
        }
    }

    #[test]
    fn every_corpus_formula_fills_whole_cells_exactly() {
        let options = options();
        for (index, item) in corpus().iter().enumerate() {
            let raster = render_math_raster(item, &options, &Limits::default())
                .unwrap_or_else(|error| panic!("formula {index} failed: {error:?}"));
            assert_eq!(
                raster.width_px,
                raster.columns * options.cell.width_px,
                "formula {index}"
            );
            assert_eq!(
                raster.height_px,
                raster.rows * options.cell.height_px,
                "formula {index}"
            );
            let (width, height, rgba) = decode(&raster.png);
            assert_eq!(
                (width, height),
                (raster.width_px, raster.height_px),
                "formula {index}"
            );
            assert!(
                rgba.chunks_exact(4).any(|px| px[3] > 0),
                "formula {index} has no ink"
            );
        }
    }

    #[test]
    fn opaque_ink_is_the_requested_color() {
        let options = options();
        let raster = render_math_raster(
            &item(r"\sum_{n=1}^{\infty} \frac{1}{n^2}"),
            &options,
            &Limits::default(),
        )
        .expect("renders");
        let (_, _, rgba) = decode(&raster.png);
        let opaque: Vec<&[u8]> = rgba.chunks_exact(4).filter(|px| px[3] == 255).collect();
        assert!(!opaque.is_empty());
        for px in opaque {
            assert_eq!(&px[..3], &options.color);
        }
    }

    #[test]
    fn ink_is_vertically_centered_within_one_pixel() {
        let options = options();
        let raster = render_math_raster(
            &item(r"x = \frac{-b \pm \sqrt{b^2 - 4ac}}{2a}"),
            &options,
            &Limits::default(),
        )
        .expect("renders");
        let (width, height, rgba) = decode(&raster.png);
        let row_has_ink = |y: u32| (0..width).any(|x| rgba[((y * width + x) * 4 + 3) as usize] > 0);
        let top = (0..height).find(|&y| row_has_ink(y)).expect("ink");
        let bottom = (0..height).rev().find(|&y| row_has_ink(y)).expect("ink");
        let above = top;
        let below = height - 1 - bottom;
        assert!(above.abs_diff(below) <= 2, "above {above} below {below}");
    }

    #[test]
    fn batch_output_is_identical_for_any_worker_count() {
        let items = corpus();
        let options = options();
        let serial = render_math_batch(&items, &options, &Limits::default(), 1);
        for workers in [2, 8] {
            let parallel = render_math_batch(&items, &options, &Limits::default(), workers);
            assert_eq!(serial.len(), parallel.len());
            for (index, (a, b)) in serial.iter().zip(&parallel).enumerate() {
                let (a, b) = (a.as_ref().expect("ok"), b.as_ref().expect("ok"));
                assert_eq!(
                    a.png, b.png,
                    "formula {index} differs with {workers} workers"
                );
            }
        }
    }

    #[test]
    fn invalid_latex_fails_only_its_own_item() {
        let items = vec![item(r"\frac{1}{2}"), item(r"\frac{1}{"), item("E = mc^2")];
        let results = render_math_batch(&items, &options(), &Limits::default(), 4);
        assert!(results[0].is_ok());
        assert_eq!(
            results[1].as_ref().expect_err("invalid").safe_record().code,
            ErrorCode::InvalidLatex
        );
        assert!(results[2].is_ok());
    }

    #[test]
    fn oversized_source_is_refused_with_a_limit_code() {
        let limits = Limits {
            source_bytes_per_block: 16,
            ..Limits::default()
        };
        let error = render_math_raster(&item("a + b + c + d + e + f + g"), &options(), &limits)
            .expect_err("too long");
        assert_eq!(error.safe_record().code, ErrorCode::RendererInputLimit);
    }

    #[test]
    fn wide_formulas_shrink_to_the_column_limit() {
        let options = MathRasterOptions {
            max_columns: 10,
            ..options()
        };
        let raster = render_math_raster(
            &item(r"a+b+c+d+e+f+g+h+i+j+k+l+m+n+o+p"),
            &options,
            &Limits::default(),
        )
        .expect("renders");
        assert!(raster.columns <= 10, "columns {}", raster.columns);
    }

    #[test]
    fn out_of_range_options_are_refused() {
        for bad in [
            MathRasterOptions {
                cell: CellBox {
                    width_px: 0,
                    height_px: 30,
                },
                ..options()
            },
            MathRasterOptions {
                em_px: f64::NAN,
                ..options()
            },
            MathRasterOptions {
                max_columns: 0,
                ..options()
            },
            MathRasterOptions {
                edge_alpha_gamma: 0.0,
                ..options()
            },
        ] {
            let error =
                render_math_raster(&item("x"), &bad, &Limits::default()).expect_err("refused");
            assert_eq!(error.safe_record().code, ErrorCode::RendererInputLimit);
        }
    }

    #[test]
    fn inline_items_fit_one_row_with_the_baseline_on_the_text_line() {
        for latex in [
            "x",
            "\\boldsymbol w^{\\mathsf T}\\boldsymbol a_i",
            "\\frac{1}{n_1-1}\\sum_i a_i",
            "\\int_0^1 f(x)\\,dx",
        ] {
            let inline = MathItem {
                latex: latex.to_owned(),
                display: false,
            };
            let raster = render_math_raster(&inline, &options(), &Limits::default())
                .unwrap_or_else(|error| panic!("{latex}: {error:?}"));
            assert_eq!(raster.rows, 1, "{latex} spans one row");
            assert_eq!(raster.height_px, 30, "{latex}");
            assert_eq!(raster.width_px, raster.columns * 14, "{latex}");
        }
        // A plain letter keeps its ink above the row's text baseline.
        let x = render_math_raster(
            &MathItem {
                latex: "x".to_owned(),
                display: false,
            },
            &options(),
            &Limits::default(),
        )
        .expect("x renders");
        let decoded = png::Decoder::new(std::io::Cursor::new(&x.png));
        let mut reader = decoded.read_info().expect("png header");
        let mut buf = vec![0; reader.output_buffer_size().expect("buffer size")];
        let info = reader.next_frame(&mut buf).expect("png frame");
        let stride = info.line_size;
        let ink_rows: Vec<usize> = (0..info.height as usize)
            .filter(|row| {
                buf[row * stride..(row + 1) * stride]
                    .chunks(4)
                    .any(|px| px[3] > 128)
            })
            .collect();
        let bottom = *ink_rows.last().expect("x has ink");
        let baseline = (30.0 * INLINE_BASELINE) as usize;
        assert!(
            bottom.abs_diff(baseline) <= 2,
            "x sits on the baseline: ink bottom {bottom}, baseline {baseline}"
        );
    }
}
