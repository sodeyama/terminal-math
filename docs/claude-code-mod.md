# Claude Code Mod

The `tmath` mod for Claude Code typesets the math in Claude's replies with the local `tmath`
binary and draws it as images through Claude Code's own `Image` element. It lives in
[`integrations/claude-code/`](../integrations/claude-code/) and is specified in
[`specs/claude-code-mod-v1/`](../specs/claude-code-mod-v1/).

## Install

1. Install the `tmath` binary so that `tmath mod-render` runs from your `PATH` (see
   [Getting started](getting-started.md)). Check it with `tmath --help`, which lists
   `mod-render`.
2. In Claude Code, install the mod from this repository's marketplace:

   ```text
   /plugin install tmath --marketplace sodeyama/terminal-math
   ```

When Claude Code starts a session and `tmath mod-render` cannot run, the mod shows one toast and
leaves the math as TeX text.

## What it draws

- **Display math** (`$$...$$`, `\[...\]`, and bare `\begin{equation}`-style blocks) is rendered
  by `tmath mod-render` and drawn as an image sized to whole terminal cells. While a reply
  streams, only closed blocks are rendered; an open tail stays text.
- **Inline math** (`$...$`) is shown as Unicode text (for example `$\alpha \le \beta$` becomes
  `α ≤ β`). Turn this off with `inline_unicode` to keep the TeX source.
- Where an image cannot be drawn (unsupported terminal, missing binary, an error code, or a
  timeout), the formula falls back to a Unicode rendering or the original TeX, never a blank.

`/tmath` opens the math pane: a pane beside the transcript that shows recent replies with their
prose and typeset formulas. It works in every `display` mode.

## Settings

Set these in the mod's configuration in Claude Code.

| Setting | Default | Meaning |
|---|---|---|
| `display` | `inline` | Where math is drawn: `inline` (in the transcript), `pane` (in the math pane), or `both` |
| `color` | `#f5f9fd` | Formula ink color as `#rrggbb` |
| `weight` | `0.72` | Stroke weight as an edge gamma: lower is bolder, `1` is unchanged, above `1` is lighter (0.5 to 2) |
| `scale` | `1` | Size of one em relative to a terminal row (0.5 to 3) |
| `cell_width` / `cell_height` | `0` | Device pixels per terminal column / row; `0` measures them from the terminal |
| `inline_unicode` | `true` | Show inline `$...$` math as Unicode text |
| `tmath_path` | `tmath` | Command name or absolute path of the `tmath` binary |

## Terminal requirements

Images appear only where Claude Code itself draws Kitty graphics:

- kitty 0.28 or newer, Ghostty, or iTerm2 3.5 or newer.
- Inside tmux, set `allow-passthrough on` and `focus-events on`:

  ```sh
  tmux set-option -g allow-passthrough on
  tmux set-option -g focus-events on
  ```

- Inside tmux, Claude Code trusts the outer terminal only when the tmux `client_termtype`
  starts with `kitty` or `ghostty`. A multiplexer that reports another name (for example herdr,
  which reports `libghostty`) needs `CLAUDE_CODE_FORCE_TERMINAL_IMAGES=1` in the environment that
  starts Claude Code.

Everywhere else, formulas fall back to the Unicode rendering.

## Cell size

`tmath mod-render` sizes each image to whole terminal cells so the terminal does not rescale
it. It resolves the cell size in this order: the `cell_width`/`cell_height` settings, then the
pixel size of the Claude Code process's terminal (read-only; no bytes are read or written), then
a `TMATH_DPR` correction inside tmux (1 to 4) when tmux reports logical pixels.

## Privacy and security

- The mod spawns only the configured `tmath` binary, with one bounded JSON request on stdin per
  drawn message.
- It writes no files and uses no network. Rendered images and pane replies are kept in memory
  only.
- `tmath mod-render` logs no formula text, image bytes, or paths, and every request is bounded
  (item count, TeX bytes, image size).
