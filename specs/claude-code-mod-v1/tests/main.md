# Claude Code Mod V1 Acceptance Tests

## Status

- Plan: `../plans/main.md`
- Task checklist: `../tasks/main.md`
- A failed, skipped, retried, or unimplemented case is not a pass
  (AGENTS.md). Timing cases run on a release build, on a quiet machine
  (1-minute load average below 4), as the median of 5 runs.
- Shared corpus: `tests/fixtures/math-corpus-24.json` (the 24 display
  formulas used in the prior-art survey).

## Group 1 — Engine math fast path (`tmath-render`)

- **AT-M-101** Every corpus formula renders through the math fast path
  (RaTeX → SVG → resvg raster) without Typst and without taking
  `render_guard`.
- **AT-M-102** Output is deterministic: the same item and geometry give
  byte-identical PNGs across runs and across worker counts 1, 2, and 8.
- **AT-M-103** Speed gate: the 24-formula corpus renders in ≤ 40 ms wall
  through `tmath mod-render`, process spawn included; single-formula
  requests complete in ≤ 30 ms.
- **AT-M-104** Per-item limits: an over-long source, an exceeded deadline,
  an oversized pixel box, or an oversized PNG yields a stable error code
  for that item only; every other item in the batch still renders.
- **AT-M-105** Invalid LaTeX yields `invalid_latex` for that item only.
- **AT-M-106** Glyph parity: for each corpus formula, the fast-path ink
  bounding box matches the existing Typst path within 2 px at the same
  geometry, and a pixel snapshot hash is recorded per formula.

## Group 2 — `tmath mod-render` protocol and geometry

- **AT-M-201** Request and response follow schema `v: 1`; an unknown
  version or malformed JSON is refused with a stable code and exit status,
  never a panic.
- **AT-M-202** Request limits: more than 64 items or more than 256 KiB of
  TeX refuses the request. The response stays under 4 MiB and each PNG
  under 2 MiB (scaled down first, then refused per item).
- **AT-M-203** Geometry resolution order: explicit `cell` in the request,
  then the parent process's tty `TIOCGWINSZ`, then the configured
  fallback. Covered by a fake-tty harness on macOS and Linux, including a
  tmux-style report in logical pixels corrected by `TMATH_DPR`.
- **AT-M-204** The tty is opened read-only and non-blocking and is never
  read or written; verified by the resolver's I/O abstraction in tests.
- **AT-M-205** Stdout carries only the JSON response; stderr and logs
  carry no formula text, PNG bytes, or paths (`npm run security:check`
  extended to the new command).

## Group 3 — Quality

- **AT-M-301** Pixel-exact fit: each PNG is exactly
  `columns × cell_w × dpr` by `rows × cell_h × dpr` pixels.
- **AT-M-302** Every fully opaque ink pixel equals the requested
  foreground color.
- **AT-M-303** Ink is vertically centered in its rows within ±1 device
  pixel; display formulas are horizontally placed per the request.
- **AT-M-304** Weight: in a real Ghostty capture, the formula's stem
  luminance is within 5% of the terminal's own text in the same frame
  (scroll-lab luminance method).
- **AT-M-305** Blind comparison: on a sheet of the same formulas drawn by
  tmath, natsukium, and the best TeX mod in the same pane, with labels
  hidden, the maintainer prefers tmath. The sheet and the answer are
  recorded as evidence.

## Group 4 — The mod (`integrations/claude-code/`)

- **AT-M-401** `claude plugin validate` reports no refusals, `tsc` is
  clean, and `claude plugin test` passes.
- **AT-M-402** Segmenting: fenced code stays untouched; `$$…$$`, `\[…\]`,
  and bare display environments become images; while a reply streams, an
  unclosed display block stays text.
- **AT-M-403** One `mod-render` call per drawn message batches every
  uncached formula; a redraw while that call is in flight starts no
  second call.
- **AT-M-404** Cache hits draw without a process call; the cache is
  in-memory, bounded, and keyed by (tex, display, geometry, fg, weight).
- **AT-M-405** Fallbacks: a missing binary, an item error, a timeout, or
  a terminal without image support shows the formula as Unicode text
  (`inline_unicode` on, the default) or its TeX source (off), never a
  blank; `invalid_latex` keeps the TeX source; a missing binary shows one
  toast per session.
- **AT-M-406** The validate report shows no `fs.write`, no `http.fetch`,
  and no process other than the configured `tmath` binary.
- **AT-M-407** Inline `$…$` is shown as Unicode text.
- **AT-M-409** With `display` = `pane` or `both`, a finished main-loop
  reply holding display math appears in the math pane with its prose and
  formulas in document order, newest reply first; `/tmath` opens the pane
  at any width (taking the command over from the tmath skill where it is
  installed); subagent turns and replies without display math are not
  added.
- **AT-M-410** With `inline_images` on, a block holding inline math is laid
  out as wrapping words with each inline formula as a one-row image sized
  to the text and placed on the text baseline; `mod-render` items with
  `display: false` are always exactly one row; blocks without inline math,
  tables, and code blocks stay Markdown; with the setting off the reply is
  unchanged.
- **AT-M-408** With `[agent] claude_code = "mod"`, the shell wrapper runs
  `claude` untouched and starts no watcher; other agents are unaffected.

## Group 5 — Real terminals, scrolling, platforms

- **AT-M-501** macOS Ghostty, outside tmux: a reply with the 24 corpus
  formulas is drawn as images; screenshot evidence recorded.
- **AT-M-502** macOS Ghostty inside tmux (`allow-passthrough on`,
  `focus-events on`): the same reply is drawn as images.
- **AT-M-503** Scrolling: wheel and page scrolling through the reply leave
  no stale, duplicated, or missing images, and partly visible images clip
  at the viewport edge. Concrete cases are appended here by T-M-005 from
  the observed behavior of the surveyed mods, before Phase 4 closes.
- **AT-M-504** Resize and `/clear`: images re-fit to the new cell
  geometry after a resize, and nothing remains after `/clear`.
- **AT-M-505** Linux x86_64 and aarch64 release builds and smokes pass on a
  Linux host; a Linux
  real-terminal run (Ghostty or kitty) draws the corpus reply.
- **AT-M-506** kitty on macOS draws the corpus reply (P1 evidence).

## Group 6 — Product refocus (D5)

- **AT-M-601** `tmath agent`, `agent-viewer`, `agent-enable`,
  `agent-disable`, and `agent-allowed` are unknown commands (exit 2 with
  the usage hint); `tmath --help` lists only `render`, `watch`,
  `diagnose`, and `mod-render`.
- **AT-M-602** No source, script, workflow, or doc references the removed
  commands, the shell integration, or the coding-agent skill, except
  CHANGELOG history.
- **AT-M-603** `scripts/install.sh` installs the binary and launcher only:
  it edits no shell rc file and links no agent skill.
- **AT-M-604** `cargo test --workspace`, `cargo clippy --workspace
  --all-targets -- -D warnings`, `npm run security:check`, and the mod's
  `claude plugin validate` / `claude plugin test` pass after the removal.
- **AT-M-605** On the Linux host (evo, x86_64): the workspace builds and
  its tests pass, `tmath mod-render` renders the corpus and measures the
  cell from the parent tty, and the mod's tests pass.
