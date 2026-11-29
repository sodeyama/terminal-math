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

## Install

```sh
curl -fsSL https://raw.githubusercontent.com/sodeyama/terminal-math/main/scripts/install.sh | bash
# from a checkout: bash scripts/install.sh
```

The installer needs a Rust toolchain. It builds the release binary, installs it under
`~/.local/share/tmath`, and writes a `tmath` launcher into a user bin directory
(`~/.local/bin` by default). It never edits shell rc files or `PATH`. Run `tmath diagnose` to
check the result. Details: [Getting started](docs/getting-started.md).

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

```text
/plugin install tmath --marketplace sodeyama/terminal-math
```

The mod needs the `tmath` binary (with `mod-render`) on `PATH`. Display math is drawn as images
in the transcript; inline math is shown as Unicode text; `/tmath` opens a math pane beside the
transcript. Images need a terminal where Claude Code draws Kitty graphics (kitty 0.28+, Ghostty,
iTerm2 3.5+); elsewhere formulas fall back to Unicode. Settings, tmux notes, and requirements:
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
