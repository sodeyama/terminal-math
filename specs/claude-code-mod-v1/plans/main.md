# Claude Code Mod V1 Plan

## Status

- Plan state: **Approved** — decisions D1-D4 accepted as proposed on 2026-11-29
- Acceptance contract: `../tests/main.md`
- Task checklist: `../tasks/main.md`
- Scope: ship an optional Claude Code mod that typesets the math in Claude
  Code replies with the tmath engine, drawn inline in the transcript through
  Claude Code's own `Image` element. The standalone `tmath` binary stays the
  product; the mod is a thin integration that calls it.

## Why

The current Claude Code path (`scripts/shell/tmath-agent.sh` + `tmath agent`)
wraps `claude` in tmux and scrapes the pane. Five consecutive fixes on
2026-08-06 (`f014e76` .. `17e5e3e`) only filtered Claude Code
chrome out of the capture; every Claude Code UI change can break it again.

Claude Code 2.1.287+ runs mods. A mod receives the reply text directly
(`ui.render` on `AssistantMessage`, `turn.complete`), and draws pixels with
the `Image` element (kitty graphics, placed by Claude Code itself). That
removes screen scraping, tmux wrapping, and the separate viewer pane for
Claude Code users.

## Prior art survey (2026-11-29)

Nine public mods were cloned and benchmarked on the same 24 display
formulas (one pass, loaded machine; differences under 2x are not
significant). Harnesses drove each mod's own code; see
`docs/evidence/claude-code-mod-survey.md` (T-M-001) for the raw logs.

| Mod | Engine | Median ms/formula | 24-formula batch | Runtime deps | macOS |
|---|---|---|---|---|---|
| tmath engine (reference) | RaTeX → SVG → Typst → PNG, serial | 3.5 | ~86 ms (serial) | none | yes |
| natsukium/claude-code-figures-plugin | MathJax 4 in-mod → `resvg` CLI per formula, parallel | 16 | 72 ms | `resvg` | yes |
| samox73/claude-code-latex | MathJax 3 in-mod, own rasterizer, 4-bit PNG | 12.5 | ~160 ms | none | yes |
| kbrianps/claude-latex-math | `latex` + `dvipng` per formula | 74 | 444 ms | TeX | **broken** (`base64` file operand) |
| arthgirard/claude-latex-render | `latex` + `dvipng` + `magick` | 101 | 731 ms | TeX, ImageMagick | yes |
| viraj-s15/latex-inline | MathJax 4 + resvg-js in a node child | 108 | 579 ms | node | yes |
| atomashevic/claude-latex-math | `latex` + `dvipng` + `magick` | 148 | 942 ms | TeX, ImageMagick | yes |
| maticplut/term-tex | `bwrap` + `latex` + `dvipng` | 101 | 1561 ms | TeX, Linux `bwrap` | **broken** (no `bwrap`) |
| ajr-khll/latex-claude-code | MathJax 3 + resvg-js (scans system fonts per call) | 396 | ~7 s | node | slow |
| Hbg1010/ClaudeTeX | MathJax → SVG (desktop) / Unicode (terminal) | n/a | n/a | none | text only |

Lessons taken (ideas only; no code is copied):

- Every mod guesses the terminal cell size (natsukium 8 px × 2.1,
  samox73 20 px × 2.15 with a manual calibration pane, TeX mods 20×40 px).
  The terminal then rescales the PNG into the cell box, which softens it.
  samox73 states that "its processes have no tty", so it cannot measure.
- Most mods refuse to draw inside tmux (samox73, latex-inline,
  atomashevic). `Image` works in tmux for byte sources with
  `allow-passthrough` and `focus-events` on.
- Fast mods render a message's formulas concurrently (natsukium,
  TeX mods via `Promise.all`).
- TeX mods have the most authentic glyphs but cost ~100 ms/formula and a
  TeX install; two of them do not work on stock macOS.
- Caching rendered PNGs on disk (`~/.cache/...`) is common. tmath must not
  do that (AGENTS.md privacy invariants): memory cache only.

Verified for this plan on 2026-11-29: a child process of Claude Code has
no controlling tty, but it can open the Claude Code process's tty device
and read `TIOCGWINSZ` pixel size without reading input (measured 260×83
cells, 1820×1245 px inside tmux). This is the basis of pixel-exact sizing.

## Goals and measurable targets

| Area | Target | Beats |
|---|---|---|
| Speed | 24-formula message: ≤ 40 ms wall, warm cache-miss, including process spawn | natsukium 72 ms |
| Speed | First formula visible ≤ 50 ms after its closing delimiter streams in | all |
| Parallelism | Formulas of one request render on a worker pool (`min(cores, 8)`) | serial tmath |
| Quality | PNG pixel size equals `columns × cell_w × dpr` by `rows × cell_h × dpr`: zero terminal resampling | all (all guess the cell) |
| Quality | Ink color follows the terminal/Claude theme foreground; stem weight matched to terminal text by measured luminance, not a fixed boost | TeX mods, natsukium |
| Quality | Blind side-by-side sheet (same formulas, same pane): the user prefers tmath over natsukium and the best TeX mod | — |
| Platforms | macOS arm64, Linux x86_64 and aarch64; Ghostty and kitty; inside and outside tmux | TeX mods (2 broken on macOS), latex-inline (no tmux) |
| Dependencies | Only the `tmath` binary; no TeX, node, resvg CLI, ImageMagick | all but samox73 |
| Scrolling | No stale, duplicated, or missing images after wheel/page scrolling, resize, and `/clear`; partially visible images clip correctly; criteria fixed in Phase 0 from observed behavior | measured against natsukium and samox73 |
| Privacy | No formula text, PNG bytes, or paths persisted; memory cache only | most mods (disk caches) |

## Architecture

```text
Claude Code
  └─ tmath mod (TypeScript, integrations/claude-code/)
       ui.render AssistantMessage ─ split reply into text / math segments
       ├─ cache hit  → <Image source={{png}} columns rows alt=tex/>
       └─ cache miss → one $.process.run(["tmath","mod-render"], {stdin: JSON})
                          per drawn message, batching every missing formula
  └─ tmath binary (Rust)
       mod-render: read JSON request → resolve cell geometry → render items
       on a worker pool (math fast path) → JSON response with base64 PNGs
```

### 1. Engine: parallel math fast path (`tmath-render`)

- Today `render_block_limited` takes the global `render_guard` mutex, so
  everything is serial, and display math goes RaTeX → SVG → Typst → PNG.
- Add a math-only path: RaTeX layout → standalone SVG (already produced
  with embedded glyph outlines) → `resvg`/`tiny-skia` raster at the target
  pixel size. `resvg` and `tiny-skia` are already in `Cargo.lock` through
  `typst-render`; no new third-party code is pulled in beyond promoting
  them to direct dependencies (license review in T-M-1xx).
- This path holds no shared engine state, so it does not take
  `render_guard`; the Typst prose path keeps the guard.
- Per-formula limits (source bytes, deadline, pixel dimensions, PNG bytes)
  stay enforced inside the crate, per item; one failing item never fails
  the batch (fail-closed per item).
- Output stays deterministic for a given (source, geometry, color,
  weight) so the mod's cache key is sound.

### 2. CLI: `tmath mod-render`

- Request (stdin, JSON, versioned): `{ v: 1, items: [{ id, tex, display }],
  cell?: { w, h }, dpr?, fg, max_columns, weight? }`.
- Response (stdout, JSON): `{ v: 1, geometry: { cell_w, cell_h, dpr,
  source }, items: [{ id, ok, png?, columns?, rows?, baseline_row?,
  code? }] }`; `code` is a stable error code, never formula text.
- Geometry resolution order: explicit request `cell` → the parent
  process's tty `TIOCGWINSZ` (macOS: `sysctl KERN_PROC` `e_tdev`; Linux:
  `/proc/<ppid>/stat` `tty_nr`) → `TMATH_DPR` correction inside tmux →
  configured fallback. Opening the tty is read-only, non-blocking, and no
  bytes are read or written.
- Bounded: at most 64 items and 256 KiB of TeX per request; response kept
  under the 4 MiB `$.process.run` stdout cap and each PNG under the 2 MiB
  `Image` source cap (scale down, then refuse the item with a code).
- No logs of content; `--version` handshake for the mod.

### 3. The mod (`integrations/claude-code/`)

- Files: `.claude-plugin/plugin.json`, `hooks/hooks.json`,
  `hooks/register.tsx`, `types/index.d.ts`, tests (`claude plugin test`).
- Repository root gets `.claude-plugin/marketplace.json`, so users install
  with `/plugin install tmath --marketplace sodeyama/terminal-math`.
- Segmenting: fence-aware; `$$…$$`, `\[…\]`, and bare
  `\begin{equation|align|gather|…}` blocks are display math. While a reply
  streams, only closed blocks are rendered; an open tail stays text (the
  same rule as `stream-open-tail-v1`).
- Batching: every uncached formula of a drawn message goes into one
  `mod-render` call; one call in flight per message; results land in an
  in-memory LRU cache keyed by (tex, display, geometry, fg, weight).
- Fallbacks: unsupported terminal, missing binary, error code, or timeout
  → the original TeX text, never a blank. `session.start` checks
  `tmath --version` once and shows one toast if it is missing.
- Inline `$…$`: Unicode approximation in V1 (decision D3).
- Settings (`userConfig`): binary path, scale, weight, color override.

### 4. Coexistence with the shell integration

When the mod is installed, the `claude` alias in `tmath-agent.sh` must not
also start the tmux watcher (double rendering). Proposed: a config key
`[agent] claude_code = "mod" | "watcher"`; the wrapper passes `claude`
through untouched when it is `mod` (decision D4). Other agents keep the
watcher.

## Phases

### Phase 0 — Spikes and baseline evidence (no product code)

1. Save the survey harnesses and raw logs as sanitized evidence; re-run on
   a quiet machine, 3 repetitions, for the baseline table.
2. Confirm `Image` behavior: fullscreen vs main-screen layout, Ghostty and
   kitty, in and out of tmux (`allow-passthrough`, `focus-events`).
3. Confirm tty geometry on macOS and Linux, inside tmux (DPR mismatch).
4. Measure `$.process.run` overhead and the per-message `Image` byte budget.
5. Record scrolling behavior of natsukium, samox73, and one TeX mod with
   the scroll-lab capture method; turn it into concrete scroll acceptance
   cases for `../tests/main.md`.

### Phase 1 — Engine

- Math fast path (RaTeX → resvg), worker pool, per-item limits; unit and
  pixel-snapshot tests; bench gate for the speed targets.

### Phase 2 — `mod-render` and geometry

- JSON protocol, tty geometry resolver (macOS, Linux), limits, contract
  tests through a fake-tty harness.

### Phase 3 — Quality

- Pixel-exact sizing and baseline placement; theme-following ink color;
  weight calibration against terminal text luminance (replacing the fixed
  0.72 edge-alpha gamma for this path); blind comparison sheet.

### Phase 4 — The mod

- Mod implementation, streaming rules, cache, fallbacks; `claude plugin
  validate` and `claude plugin test`; marketplace manifest; D4 wrapper
  change.

### Phase 5 — Linux and release evidence

- Release builds for Linux x86_64 and aarch64; `install.sh` Linux path; smokes
  on the Linux host (no hosted CI since D6); real-terminal evidence on Linux (Ghostty or kitty) and
  macOS (Ghostty); docs (README, `docs/coding-agents.md`, security notes).

## Decisions (accepted 2026-11-29)

- **D1 Product boundary.** AGENTS.md says "not a plugin". Proposed
  wording: tmath stays a standalone renderer; an optional Claude Code mod
  may call it as a subprocess, with the same privacy and no-network rules.
  Accepted; AGENTS.md Product Boundaries carries the exception.
- **D2 Where math is drawn.** Inline in the transcript (like every
  surveyed mod). Amended 2026-11-29 at the maintainer's request: a math
  pane docked beside the transcript also shows each finished reply's prose
  and formulas interleaved; the `display` setting picks `both` (default),
  `inline`, or `pane`.
- **D3 Inline `$…$`.** Proposed: Unicode text in V1; inline images are a
  later phase.
- **D4 Shell integration.** Proposed: `claude_code = "mod"` makes the
  wrapper pass `claude` through; default stays `watcher` until the mod
  ships.

- **D5 Product refocus (2026-11-29, maintainer's request).** The product is
  now two things only: the terminal commands (`tmath render`, `tmath watch`,
  `tmath diagnose`) and this Claude Code mod with its `tmath mod-render`
  entry. Everything else is removed: `tmath agent`, `tmath agent-viewer`,
  `tmath agent-enable` / `agent-disable` / `agent-allowed`, the tmux pane
  scraper and transcript adapter, the agent IPC codec, the shell
  integration (`scripts/shell/tmath-agent.sh`), the coding-agent skill, the
  viewer scroll lab, the native-engine experiment, superseded specs
  (`herdr-math-v1`, `terminal-math-v2`), and evidence that only documents
  removed features. README and docs are rewritten for the two faces. D4 is
  superseded: with no shell integration there is nothing to pass through.
  Linux is verified on the maintainer's Linux host (evo).
- **D6 No hosted CI (2026-11-29, maintainer's request).** The GitHub
  Actions workflow is removed. The validation surface (`cargo test`,
  `cargo clippy`, `npm run security:check`, the smokes, and `claude plugin
  validate` / `test`) runs locally before merge, and Linux checks run on
  the maintainer's Linux host.

## Risks

- The mod API is early access and moves between Claude Code releases;
  pin the tested version range and keep the mod thin.
- `Image` support differs by terminal and layout; Phase 0 decides the
  supported matrix before code is written.
- Reading the parent tty relies on the mod's child being a descendant of
  the Claude Code process; fall back to configuration when it is not.
- Quality claims are partly subjective; the blind comparison sheet and
  luminance measurements are the evidence, not opinion.
