# Claude Code Math Mod Survey (2026-11-29)

Evidence for `specs/claude-code-mod-v1` (T-M-001). Prior art for drawing
LaTeX in Claude Code replies as terminal images, measured on one machine
with one corpus. This is evidence, not a contract.

## Method

- Corpus: `tests/fixtures/math-corpus-24.json` (24 display formulas:
  fractions, roots, big operators, matrices, `cases`, `aligned`, `\left`
  `\right`, `\mathbf`, `\mathbb`, `\mathcal`, `\operatorname`, `\text`).
- Each surveyed mod was cloned at the commit below. A harness drove the
  mod's own rendering code (its own `ui.render` hook or render script) with
  a stand-in for Claude Code's `$` interface; the mod's caches were
  bypassed so the numbers are render cost, not cache hits.
- "Median" is per formula, one formula at a time. "Batch" renders all 24
  the way the mod does for one message (concurrently where the mod does).
- Machine: Apple M4, 10 cores, macOS 27.0. TeX: TinyTeX (daily build,
  2026-11-29) with `dvipng`, `mathtools`, `preview`. `resvg` 0.43 CLI.
- Three repetitions; median of medians is reported. **The machine was not
  quiet** (1-minute load average 6.5-12.9 during the runs), so differences
  under 2x are not significant. Order of magnitude differences are.

| Mod | Commit | Date |
|---|---|---|
| natsukium/claude-code-figures-plugin | `01c09d9` | 2026-11-25 |
| samox73/claude-code-latex | `b4512ee` | 2026-11-24 |
| viraj-s15/latex-inline | `a03b794` | 2026-11-22 |
| ajr-khll/latex-claude-code | `50f418f` | 2026-10-12 |
| kbrianps/claude-latex-math | `99528f3` | 2026-10-28 |
| arthgirard/claude-latex-render | `cdae046` | 2026-10-29 |
| atomashevic/claude-latex-math | `36cdeb3` | 2026-10-24 |
| maticplut/term-tex | `09f35ff` | 2026-11-11 |
| Hbg1010/ClaudeTeX | `1c2dc0f` | 2026-11-10 |

## Results

| Renderer | Pipeline | Median ms | p95 ms | Batch of 24 | 24/24 |
|---|---|---|---|---|---|
| tmath block path (`render_block`, serial) | RaTeX → SVG → Typst → PNG | 3.5 | 4.3 | ~94 ms | yes |
| natsukium | MathJax 4 in-mod → `resvg` CLI per formula, parallel | 6.7 | 10.8 | 55 ms | yes |
| samox73 | MathJax 3 in-mod, own rasterizer and PNG encoder | 7.5 | 13.6 | ~144 ms | yes |
| viraj-s15 | MathJax 4 + resvg-js in one node child | 96 | 121 | 348 ms | yes |
| kbrianps | `latex` + `dvipng` per formula, parallel | 73 | 81 | 386 ms | macOS workaround needed |
| arthgirard | `latex` + `dvipng` + `magick`, parallel | 109 | 125 | 700 ms | yes |
| atomashevic | `render.sh`: `latex` + `dvipng` + `magick`, parallel | 122 | 149 | 814 ms | yes |
| maticplut | `bwrap` + `latex` + `dvipng` + `magick`, 3 at a time | 105 | 167 | 1662 ms | macOS workaround needed |
| ajr-khll | MathJax 3 + resvg-js, system font scan per call | 402 | 527 | ~7 s | yes |

Hbg1010/ClaudeTeX produces SVG for the desktop app and Unicode text in the
terminal; it makes no terminal image and is not in the table.

## Findings

- **kbrianps does not draw on macOS.** Its render script ends with
  `base64 -w0 f.png`; macOS `base64` rejects the file operand (exit 64), so
  every formula falls back to TeX source. The harness rewrote only that
  line to `base64 -w0 < f.png` to measure the rest.
- **maticplut does not draw on macOS.** It requires `bwrap` (Linux only)
  and reads `/proc` for the cell size. The harness ran the inner commands
  without the sandbox to measure the rest.
- **Every mod guesses the cell size** (natsukium 8 px × 2.1, samox73
  20 px × 2.15 plus a manual calibration pane, TeX mods 19-20 × 40 px), so
  the terminal rescales each PNG into its cell box.
- **Most mods refuse to draw inside tmux** (samox73, latex-inline,
  atomashevic) although `Image` supports byte sources there.
- Several mods cache rendered PNGs under `~/.cache`; tmath must not
  (AGENTS.md privacy invariants).

## tmath math fast path (T-M-101, same corpus)

RaTeX → SVG → resvg, sized to whole cells (14 × 30 px cell, 30 px em),
measured in-process on the same machine at load average 18:

| Workers | Batch of 24, first | Batch of 24, warm |
|---|---|---|
| 1 | 19.0 ms | 15.5-18.2 ms |
| 8 | 4.8 ms | 3.4-3.9 ms |

Process spawn and the JSON protocol are not included; AT-M-103 gates the
end-to-end number.

## End to end through `tmath mod-render` (AT-M-103)

Release build, `cell` given in the request, 11 runs, process spawn and the
JSON protocol included:

| Host | Load | All 24 formulas | One formula |
|---|---|---|---|
| Apple M4, macOS 27.0 | 5.6 | 11.2 ms median (10.6 min) | 5.0 ms |
| Linux x86_64, 32 cores | 3.0-9.6 | 8.1 ms median | 2.2 ms |

Both are under the AT-M-103 gates (40 ms for 24, 30 ms for one).

