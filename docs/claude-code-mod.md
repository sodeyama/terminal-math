# Claude Code Mod

The `tmath` mod for Claude Code typesets the math in Claude's replies with the local `tmath`
binary and draws it as images through Claude Code's own `Image` element. It lives in
[`integrations/claude-code/`](../integrations/claude-code/) and is specified in
[`specs/claude-code-mod-v1/`](../specs/claude-code-mod-v1/).

## Install

The mod has two parts: the `tmath` binary, which renders the formulas, and the mod itself, which
Claude Code loads. Install the binary first.

### 1. Install the `tmath` binary

Requirements: macOS (arm64) or Linux (x86_64), and a Rust toolchain
(<https://rustup.rs>), because the installer builds from source. No TeX, Node, or browser is
needed.

```sh
curl -fsSL https://raw.githubusercontent.com/sodeyama/terminal-math/main/scripts/install.sh | bash
```

The installer clones the repository, builds the release binary (a few minutes the first time),
installs it under `~/.local/share/tmath`, and writes a `tmath` launcher into `~/.local/bin`. It
does not edit `PATH`; if `~/.local/bin` is not on your `PATH`, it prints the line to add. Details
and installer options: [Getting started](getting-started.md).

The installer ends with `tmath diagnose`, which checks the current terminal for the `render`
and `watch` commands. If it reports a missing graphics capability (for example when run outside
a Kitty-graphics terminal), the binary is still installed and the mod is unaffected; set
`TMATH_SKIP_TESTS=1` to skip the check.

Check that the mod's entry point runs:

```sh
echo '{"v":1,"items":[]}' | tmath mod-render
# {"v":1,"geometry":{"cell_w":…,"cell_h":…,"source":"tty"},"items":[]}
```

### 2. Install the mod in Claude Code

From a shell:

```sh
claude plugin install tmath --marketplace sodeyama/terminal-math
```

This adds the repository as the `terminal-math` marketplace and installs the mod for your user.
Inside Claude Code the same command is `/plugin install tmath --marketplace
sodeyama/terminal-math`. Start a new Claude Code session afterwards.

Every [setting](#settings) has a default, so nothing needs configuring. To change one, run
`/plugin configure tmath@terminal-math` inside Claude Code, or pipe a JSON object such as
`{"display":"both"}` to `claude plugin configure tmath@terminal-math --values-stdin`. If `tmath`
is not on the `PATH` Claude Code sees, set `tmath_path` to the binary's absolute path.

### 3. Let images through tmux (only if you use tmux)

Add to `~/.tmux.conf` and reload it (`tmux source-file ~/.tmux.conf`):

```tmux
set -g allow-passthrough on
set -g focus-events on
```

If the terminal outside tmux is not reported as kitty or Ghostty (for example herdr, which
reports `libghostty`), also export `CLAUDE_CODE_FORCE_TERMINAL_IMAGES=1` in the shell that
starts Claude Code. See [Terminal requirements](#terminal-requirements).

### 4. Try it

Ask Claude for something with display math, such as "Derive the quadratic formula, with each
step on its own line in `$$...$$`". The formulas appear as typeset images between the
paragraphs; `/tmath` opens the math pane.

When a session starts and `tmath mod-render` cannot run, the mod shows one toast and shows the
math as Unicode text (or as TeX when `inline_unicode` is off).

### Update and remove

```sh
claude plugin marketplace update terminal-math && claude plugin update tmath@terminal-math
claude plugin uninstall tmath@terminal-math
```

Update the binary by re-running the install command.

## What it draws

- **Display math** (`$$...$$`, `\[...\]`, and bare `\begin{equation}`-style blocks) is rendered
  by `tmath mod-render` and drawn as an image sized to whole terminal cells. While a reply
  streams, only closed blocks are rendered; an open tail stays text.
- **Inline math** (`$...$`) is shown as Unicode text (for example `$\alpha \le \beta$` becomes
  `α ≤ β`). Turn this off with `inline_unicode` to keep the TeX source.
- **Inline math as images** (`inline_images`, experimental): each paragraph, list item, or
  heading that holds inline math is laid out as wrapping words with every formula drawn as a
  one-row image at the text's size, on the text's baseline. Japanese text wraps by character.
  In those blocks, bold, code spans, and link labels keep their text, but other Markdown styling
  is dropped; blocks without inline math, tables, and code blocks stay ordinary Markdown.
- Where an image cannot be drawn (missing binary, an error code, a timeout, or an unsupported
  terminal), the formula is shown as a Unicode line such as `x = (-b ± √(b² - 4ac))/(2a)`, never
  a blank. Invalid LaTeX keeps its source, and with `inline_unicode` off every undrawn formula
  keeps its source.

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
| `inline_images` | `false` | Draw inline `$...$` math as one-row images between the words (experimental) |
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
