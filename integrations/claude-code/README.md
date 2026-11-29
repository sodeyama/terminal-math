# tmath mod for Claude Code

Typesets the display math in Claude's replies with the local `tmath` binary and draws it as
images in the transcript, interleaved with the prose. Inline `$...$` math is shown as Unicode
text. `/tmath` opens a math pane beside the transcript.

## Requirements

- The `tmath` binary on `PATH` (or set `tmath_path`), with the `mod-render` command. Install it
  from <https://github.com/sodeyama/terminal-math>.
- A terminal where Claude Code draws images: kitty 0.28+, Ghostty, or iTerm2 3.5+. Inside tmux,
  set `allow-passthrough on` and `focus-events on`. Elsewhere, formulas are shown as Unicode
  text.
- macOS or Linux.

## Install

```sh
claude plugin install tmath --marketplace sodeyama/terminal-math
```

Inside Claude Code: `/plugin install tmath --marketplace sodeyama/terminal-math`. Start a new
session afterwards. Full steps: [install guide](https://github.com/sodeyama/terminal-math/blob/main/docs/claude-code-mod.md#install).

## Settings

`display` (`inline`, `pane`, or `both`), `color`, `weight`, `scale`, `cell_width` and
`cell_height`, `inline_unicode`, `inline_images` (experimental: inline math as images), and
`tmath_path`. Their meanings, the tmux notes, and the
privacy guarantees are in the
[Claude Code mod guide](https://github.com/sodeyama/terminal-math/blob/main/docs/claude-code-mod.md).

The mod runs only the `tmath` binary, writes no files, and uses no network.

## Development

```sh
claude plugin validate .
claude plugin test .
```
