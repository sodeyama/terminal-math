# terminal-math

Render Markdown and LaTeX as scrollable terminal images.

Terminal Math (`tmath`) renders `$...$` and `$$...$$` equations plus a strict Markdown subset to
transparent images and shows them in a Kitty-graphics terminal. Rendering runs in-process in a
single Rust binary: embedded fonts, no browser, no TeX, no network.

It has two faces:

- **Terminal commands**: `tmath render` and `tmath watch` place a document's blocks in the main
  terminal buffer, so they scroll with the shell scrollback like ordinary output.
- **Claude Code mod**: typesets the math in Claude's replies inside Claude Code, through the
  `tmath mod-render` command.

![The Claude Code mod: prose and typeset display math interleaved in a reply](docs/media/claude-code-mod-en.gif)

<details>
<summary>The same mod with a Japanese reply</summary>

![The Claude Code mod with a Japanese reply about the Schrödinger equation](docs/media/claude-code-mod-ja.gif)

</details>

*Claude Code in Ghostty with only this mod loaded and no user settings. Recorded with
`scripts/record-claude-mod-gif.sh`.*

Current release: **v0.3.0**
([release notes](https://github.com/sodeyama/terminal-math/releases/tag/v0.3.0)). Verified on
macOS arm64 with Ghostty, inside and outside tmux. See [Compatibility](docs/compatibility.md).

## Speed

The mod renders all the display formulas of a message in one `tmath mod-render` call: RaTeX
lays each formula out, resvg rasterizes it in parallel worker threads straight to a PNG sized
to whole terminal cells, and nothing else runs (no TeX, no browser, no JavaScript engine).

| 24-formula corpus ([fixture](tests/fixtures/math-corpus-24.json)) | macOS, Apple M4 | Linux x86_64 |
|---|---|---|
| All 24 formulas in one call, process start included | 11 ms | 8 ms |
| One formula, process start included | 5 ms | 2 ms |
| A formula already drawn in this session | no process call (in-memory cache) | same |

Against the other public Claude Code math mods, on the same machine and corpus
([survey, 2026-11-29](docs/evidence/claude-code-mod-survey.md)):

| Mod | How it renders | All 24 formulas |
|---|---|---|
| **tmath** | RaTeX → resvg, in-process, parallel | **11 ms** |
| natsukium/claude-code-figures-plugin | MathJax → `resvg` CLI per formula | 55 ms |
| samox73/claude-code-latex | MathJax, own rasterizer | ~144 ms |
| viraj-s15/latex-inline | MathJax + resvg-js in a Node child | 348 ms |
| Four `latex` + `dvipng` mods | TeX per formula | 0.4–1.7 s |
| ajr-khll/latex-claude-code | MathJax + resvg-js, font scan per call | ~7 s |

The machine was busy during the survey (load average 5–13), so differences under 2x are noise;
the order of magnitude is not. tmath's numbers include starting the process; the others' are
their render code alone. tmath also reads the terminal's real cell size on macOS and Linux,
so its images are drawn at 1:1; most of the others guess the size and the terminal rescales
their images.

## Install

Two parts: the `tmath` binary, then (for Claude Code) the mod. Step-by-step instructions,
including tmux settings and checks: [Claude Code mod › Install](docs/claude-code-mod.md#install).

**1. The `tmath` binary** (macOS arm64 or Linux x86_64; needs a Rust toolchain from
<https://rustup.rs>, no TeX or Node):

```sh
curl -fsSL https://raw.githubusercontent.com/sodeyama/terminal-math/main/scripts/install.sh | bash
tmath diagnose
```

The installer builds the release binary, installs it under `~/.local/share/tmath`, and writes a
`tmath` launcher into `~/.local/bin`. It never edits shell rc files or `PATH`. Details:
[Getting started](docs/getting-started.md).

**2. The Claude Code mod:**

```sh
claude plugin install tmath --marketplace sodeyama/terminal-math
```

Then start a new Claude Code session. Inside tmux, also set `allow-passthrough on` and
`focus-events on` (see the [mod guide](docs/claude-code-mod.md#3-let-images-through-tmux-only-if-you-use-tmux)).

## Terminal commands

```sh
tmath render ./notes.md          # render a file; scroll it, q or Ctrl-C to leave
cat notes.md | tmath render -    # render stdin and return to the shell
tmath watch ./notes.md           # re-render only the changed blocks on each save
tmath diagnose                   # report terminal, launcher, and tmux graphics status
```

![tmath render — piped Markdown/LaTeX typeset in the terminal](docs/media/render-pipe-demo.gif)

*`cat demo.md | tmath render -` inside Ghostty and tmux. Recorded with
`scripts/record-render-pipe-gif.sh`; synthetic content only.*

Inside tmux, enable passthrough once: `tmux set-option -g allow-passthrough on`. Optional
settings (font size, CJK font, width cap) live in `~/.config/tmath/config.toml`; see
[Configuration](docs/configuration.md).

## Claude Code mod

Display math is drawn as images in the transcript, between the paragraphs; inline math is shown
as Unicode text; `/tmath` opens a math pane beside the transcript. Images need a terminal where
Claude Code draws Kitty graphics (kitty 0.28+, Ghostty, iTerm2 3.5+). Elsewhere, or without the
`tmath` binary, formulas are shown as Unicode text. Settings, tmux notes, and requirements:
[Claude Code mod](docs/claude-code-mod.md).

## What it renders

- Math: `$...$`, `$$...$$`, `\(...\)`, and `\[...\]`.
- Markdown subset: headings, emphasis, lists, quotes, tables, code blocks, and inert links. No
  raw HTML, images, remote resources, scripts, or user CSS and color directives.
- Limits on formula count, input size, image size, payload bytes, and render time are always
  enforced; invalid input fails closed and earlier images stay intact.

## Security and privacy

- `tmath` treats document text and LaTeX as untrusted. It never executes TeX, shell commands,
  user JavaScript, or remote resources, and it makes no network request.
- It never writes document text, formula source, or rendered images to disk or logs. Logs and
  diagnostics contain only event names, counts, sizes, timing, and stable error codes. There is
  no telemetry.
- The Claude Code mod spawns only the `tmath` binary, writes no files, and uses no network.
- Report a vulnerability privately through the
  [GitHub Security Advisory form](https://github.com/sodeyama/terminal-math/security/advisories/new),
  not in a public issue. Use synthetic documents and stable error codes in reports; never attach
  private documents, credentials, or home paths.

Bugs and feature requests go to [GitHub Issues](https://github.com/sodeyama/terminal-math/issues).
Include the `tmath diagnose` output, the `tmath` version, and your terminal.

## Documentation

- [Getting started and troubleshooting](docs/getting-started.md)
- [Configuration](docs/configuration.md)
- [Claude Code mod](docs/claude-code-mod.md)
- [Architecture](docs/architecture.md)
- [Compatibility](docs/compatibility.md)
- [Changelog](CHANGELOG.md)

## Development

```sh
cargo build --release          # target/release/tmath
cargo test --workspace
cargo clippy --workspace --all-targets -- -D warnings
npm ci --ignore-scripts && npm run security:check   # repository privacy/security scan
scripts/smoke-footprint.sh
scripts/smoke-render-pipe.sh
claude plugin validate integrations/claude-code   # the mod
claude plugin test integrations/claude-code
```

Read [AGENTS.md](AGENTS.md) before contributing: it holds the product boundaries, the privacy
rules, and the commit rules (English Conventional Commits, one logical change per commit). Use
synthetic fixtures only.

terminal-math is licensed under the [MIT License](LICENSE). Third-party notices are in
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
