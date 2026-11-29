# Getting Started

This guide covers installing Terminal Math 0.4.0 and rendering documents in the terminal.
For the Claude Code mod, see [Claude Code mod](claude-code-mod.md). The verified platform is
macOS with Ghostty, inside and outside tmux; see [Compatibility](compatibility.md) for the full
matrix.

## Install (one command)

From anywhere (the script clones the repository on first use), or from a checkout:

```sh
curl -fsSL https://raw.githubusercontent.com/sodeyama/terminal-math/main/scripts/install.sh | bash
# from a checkout: bash scripts/install.sh
```

The installer builds the release binary and installs two things:

- `tmath` binary: `~/.local/share/tmath/app/bin/tmath`
- launcher script (written atomically at a fresh inode) into a user bin directory,
  chosen from your environment in this order: `$XDG_BIN_HOME` if set; the directory of
  an existing `tmath` launcher on `PATH` (so an upgrade never leaves a second, shadowed
  copy); the first of `~/.local/bin`, `~/bin` that exists and is on `PATH`; otherwise
  `~/.local/bin`. It never writes into other toolchains' bin directories or anywhere
  outside `$HOME`, and it never edits `PATH` (it prints the command if needed).

It never edits shell rc files, never writes a config file, and never links skills or
plugins into other tools. When it upgrades an install from an older release, it removes
the skill symlinks that release created and reports (without editing) a leftover
`# >>> tmath shell integration >>>` block in `~/.zshrc` or `~/.bashrc`, which you can
delete by hand.

The installer finishes by running `tmath diagnose`. Useful installer knobs:
`TMATH_INSTALL_ROOT` changes the target, `TMATH_SKIP_TESTS=1` skips the post-install
check, and `TMATH_FORCE_REBUILD=1` rebuilds even when a release binary exists.

To update later, re-run the same install command. Never copy a freshly built binary over
`~/.local/bin/tmath` by hand — see [Diagnose](#diagnose) for why that breaks on macOS.

## Requirements

- macOS arm64 (the primary target); Linux x86_64 builds, and its runtime verification is in
  progress
- A Rust toolchain (the installer builds from source)
- A Kitty-graphics-capable terminal: Ghostty (verified), kitty or WezTerm (expected,
  unverified)
- Inside tmux: tmux 3.3+ with `allow-passthrough on` (the default graphics route;
  `tmath diagnose` checks it)

Rendering is fully local and in-process: RaTeX for math, Typst as a library for the
Markdown subset, fonts embedded in the binary. No network access, no browser, no TeX
installation.

## Render a document

```sh
# Render a Markdown/LaTeX file and place it in the terminal
tmath render ./notes.md

# Read the document from stdin
cat notes.md | tmath render -

# Composition options
tmath render --content-width 800 --font-size 18 ./notes.md
```

Terminal Math renders `$...$` and `$$...$$` equations (plus `\(...\)` / `\[...\]`) and
the strict allowlisted Markdown subset (headings, emphasis, lists, quotes, tables, code
blocks, inert links). Images are transparent PNGs placed into the main terminal buffer,
so they scroll with the shell scrollback like ordinary output.

- With a file argument in a terminal, the document stays interactive: mouse wheel and
  keyboard scroll it, and `q` or Ctrl-C returns to the shell.
- With a piped document (`tmath render -`), the image is placed and the command returns
  right away; scroll with the normal terminal scrollback.

## Watch a document

```sh
tmath watch ./notes.md
tmath watch --poll-ms 500 ./notes.md
```

`tmath watch` renders the file, then watches its parent directory and re-renders only the
blocks that changed on each save. Ctrl-C exits. When native file watching fails it falls
back to polling (`--poll-ms`, default 250).

## Graphics transport inside tmux

Inside tmux, `tmath` sends image data through **tmux passthrough** by default: each
Kitty graphics command is DCS-wrapped and flows through tmux's own output queue, so it
is serialized against everything else tmux writes. This requires
`allow-passthrough on` (tmux 3.3+); when the option is off, `tmath` refuses with an
actionable message instead of silently showing nothing.

`TMATH_TMUX_TRANSPORT=client-tty` selects the alternative route that writes graphics
directly to the attached client's tty. It exists for terminals whose passthrough relay
is broken, but its writes are not serialized against tmux's own output — under heavy
concurrent streaming a write can tear an escape sequence and corrupt the display — so
only set it when passthrough does not work in your terminal.

The outer-terminal gate fails closed: with no attached client, or an outer terminal
that does not advertise a Kitty-capable termname, `tmath` refuses (the message names
the reason) rather than emitting graphics that would appear as garbage. Setting
`TMATH_TMUX_TRANSPORT` explicitly overrides the gate — that is your assertion that the
outer terminal renders Kitty graphics.

## Diagnose

```sh
tmath diagnose
```

Diagnostics report only allowlisted versions, capabilities, statuses, counts, and
stable error codes — never document text, environment contents, or local paths. Inside
tmux it also prints the graphics-gate inputs: attached client count, the outer
terminal's termname, the `allow-passthrough` value, the transport env, and the selected
route (or the full refusal reason).

Common results:

- `path launcher: broken (exit <code>)`: the `tmath` found on `PATH` cannot run. On
  macOS, `exit 137` (SIGKILL with no output) usually means the file was overwritten in
  place — for example by copying a freshly built binary over `~/.local/bin/tmath` —
  which poisons the kernel's code-signature cache for that inode. Never `cp` a binary
  over the launcher; re-run `scripts/install.sh`, which replaces it atomically at a
  fresh inode.
- `path launcher: version skew (...)`: the `tmath` on `PATH` is a different version
  than the binary you are running; re-run `scripts/install.sh`.
- `tmux graphics route: unavailable (...)`: the outer-terminal gate refused; the
  message names the cause (no attached client, unverified termname, or
  `allow-passthrough` off) and the override.
- `stdout: not a terminal`: image transport needs a real terminal (piping output only
  prints a text summary).
- `kitty graphics: unsupported`: the attached terminal does not support the Kitty
  graphics protocol.

## Build from a checkout (development)

```sh
cargo build --release
cargo test --workspace
cargo clippy --workspace --all-targets -- -D warnings
npm run security:check
scripts/smoke-footprint.sh
scripts/smoke-render-pipe.sh
scripts/smoke-install-no-node.sh   # optional; needs cargo, no Node on PATH prefix
scripts/smoke-install-launcher.sh
```

## Known limits

- Only `$...$`, `$$...$$`, `\(...\)`, and `\[...\]` math delimiters are parsed, and only
  the allowlisted Markdown subset is rendered by a local parser. Raw HTML, images,
  scripts, custom CSS, and color directives are not supported.
- Formulas in code spans, fenced code, prices, shell variables, and ambiguous delimiter
  runs are rejected.
- Strict formula count, source length, image dimension, byte, placement, and time
  limits apply; on any failure, earlier placements remain intact.
- Document text and LaTeX source are never written to durable state or logs.
- macOS arm64 with Ghostty is the only verified terminal combination; kitty and WezTerm
  are expected but unverified. Linux x86_64 verification is in progress; Windows is not
  supported.

See [Compatibility](compatibility.md), [Architecture](architecture.md), and the official
[Kitty graphics protocol](https://sw.kovidgoyal.net/kitty/graphics-protocol/) for more
detail.
