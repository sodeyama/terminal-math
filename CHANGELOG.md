# Changelog

All notable changes to Terminal Math will be documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and releases use
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- Claude Code mod `inline_images` setting (experimental): inline `$...$` math drawn as one-row
  images between the words. `tmath mod-render` sizes `display: false` items for a line of
  prose (text size, one row, on the text baseline).

### Fixed

- The mod's Unicode fallback reads bare TeX arguments (`\boldsymbol a`, `\mathsf T`,
  `\frac1{n}`), shows bold vectors as bold letters, and no longer reaches into code spans.

## [0.4.0] - 2026-11-29

The product is refocused on two faces (decision D5 in `specs/claude-code-mod-v1`): the
terminal commands and the Claude Code mod.

### Removed

- `tmath agent`, `tmath agent-viewer`, `tmath agent-enable`, `tmath agent-disable`, and
  `tmath agent-allowed`, with the tmux pane watcher, the transcript adapter, the viewer pane
  (status bar, scrollbar, visibility window, momentum scrolling), the agent message codec,
  and the IPC limit module.
- The `[agent]` config table. An existing `[agent]` table is ignored without a warning.
- The shell integration (`scripts/shell/tmath-agent.sh`), the installer's
  `--with-shell-integration` flag and rc-file edits, the coding-agent skill and its linking,
  and the installer's default config file. `scripts/install.sh` installs the binary and the
  launcher only.
- The agent smokes, the agent viewer demo recorder and GIFs, the viewer scroll lab, the
  native-engine experiment, the superseded V1 and V2 specs, and documents and evidence that
  only described removed features (SECURITY.md, PRIVACY.md, SUPPORT.md, and CONTRIBUTING.md
  are folded into the README).
- The GitHub Actions workflow; checks run locally and on a Linux host (decision D6).
- The unused macOS native scroll helper (Swift) and its build script.
- The deprecated Node/KaTeX/Chromium renderer (`src/renderer/*`, `--engine node`,
  `TMATH_RENDER_WORKER`, Playwright postinstall). Rendering is native-only
  (RaTeX + Typst in-process). Install no longer requires Node.js or npm for
  runtime; `scripts/install.sh` builds the Rust binary only.

### Added

- Claude Code mod (`integrations/claude-code/`), installed with
  `claude plugin install tmath --marketplace sodeyama/terminal-math`. It draws display math in
  Claude's replies as images through Claude Code's `Image` element, shows inline math as
  Unicode, and opens a math pane with `/tmath`. Settings: `display`, `color`, `weight`,
  `scale`, `cell_width`, `cell_height`, `inline_unicode`, `tmath_path`.
- `tmath mod-render`: the mod's entry point. One bounded JSON request on stdin, cell-exact
  PNGs rendered on a worker pool through a RaTeX + resvg math fast path, and cell geometry
  read from the Claude Code process's terminal.
- Undrawn display formulas (no binary, an error, a timeout, or the image budget) are shown as
  Unicode text instead of TeX; `inline_unicode = false` keeps the TeX source.
- Portability smokes: release footprint gate (`scripts/smoke-footprint.sh`, ≤ 60 MiB, no
  Node/browser dynamic deps), pipe render smoke, and install-without-Node smoke.
- Install guide for the binary and the mod (`docs/claude-code-mod.md`), the rendering speed
  in the README, and demo GIFs recorded with `scripts/record-claude-mod-gif.sh`.

### Fixed

- `tmath --help` names passthrough as the default tmux graphics route.
- `scripts/install.sh` reads the workspace version from the root `Cargo.toml` again
  (the crate manifest uses `version.workspace = true`).

## [0.3.0] - 2026-08-06

First tagged release.

### Added

- Native engine as the default render path (`tmath render` without `--engine node`):
  RaTeX math + Typst prose, in-process, embedded fonts, no subprocess.
- Agent streaming hardening: transcript re-resolution, idle capture fallback, and
  streaming replay tests (T3-404/405).
- Runtime reliability (specs/runtime-reliability-v1, all phases): atomic PATH-launcher
  install with a foreign-file warning, `tmath diagnose` PATH-launcher and version-skew
  checks, wrapper failure visibility, the fail-closed tmux outer-terminal gate with
  distinct no-client/unverified refusals and gate inputs in `diagnose`, transport env
  propagation to tmux-spawned watchers and viewers, a transient no-client retry budget
  in the viewer, hermetic private-socket tmux smokes, and a CI job running the full
  smoke suite.
- Viewer polish from the live scroll-lab close-out: immediate status-bar updates when
  wheel scrolling disengages follow, text brightness parity with terminal fonts
  (near-white theme color + alpha-gamma edge lift), and a transient scrollbar.
- Phase 6 hardening: deterministic fuzz coverage for the stream splitter and delta
  codec, pathological limit tests (AT-3-703), and a `cargo test`-based performance
  suite (`engine/crates/tmath/tests/performance.rs`).
- Rust CI gates: `cargo test`, `cargo clippy`, and `cargo fmt --check` on macOS arm64.

### Changed

- The default tmux graphics route is now passthrough (serialized through tmux's output
  queue; requires `allow-passthrough on`, checked automatically). The previous
  client-tty default could tear escape sequences against concurrent tmux output under
  heavy streaming; client-tty remains as an explicit `TMATH_TMUX_TRANSPORT=client-tty`
  opt-in.
- V2 specification triad marked superseded; V3 is the current acceptance contract.
- `npm run test:performance` now runs the Rust performance suite instead of a missing
  Vitest spec.

### Fixed

- A block whose retained PNG could not be re-rendered no longer fails the whole
  visible-window sync on every pass (the field-observed recurring
  `sync_failed (RendererFailed)`); it fails closed per block.

### Notes

- V3 Phase 5 (T3-502) removed the Node browser renderer; single-binary packaging
  (T3-503) and Linux smoke evidence (T3-504) remain open.

## [0.2.0] - Unreleased

### Added

- Standalone `tmath` CLI: `render <file | ->` with bounded reads and composition options, and
  `diagnose` capability checks.
- Rust terminal frontend: raw mode, Kitty negotiation, SGR/pixel mouse parsing, bounded input
  decoding, smooth scroll state machine, and the macOS native scroll helper.
- Scrollback-anchored placements with virtual placement (`U=1,c,r`) and a placeholder grid so
  images scroll with the shell scrollback; replacement and scoped deletion.
- Versioned `tmath-render/1` JSON IPC between the Rust CLI and the one-shot TypeScript render
  subprocess.
- Local KaTeX, Chromium, and sharp PNG rendering with network denial and strict limits.
- Conservative `$...$`, `$$...$$`, `\(...\)`, and `\[...\]` scanning and strict allowlisted
  Markdown rendering.
- Bounded, privacy-preserving logs, stable error records, and fuzz/adversarial parser coverage.
- The Herdr plugin contract (`herdr-plugin.toml`, `src/herdr`, viewer, graphics, manifest,
  boundary, state, events, config, presentation, diagnostics) removed; V1 is superseded.
- `tmath agent` / `tmath agent-viewer`: watch a tmux pane running a coding
  agent and show each finished answer (prose + typeset math) in a viewer pane.
  The default validated client-tty graphics route supports Ghostty and cmux;
  `TMATH_TMUX_TRANSPORT=passthrough` selects stable tmux DCS passthrough.
- One-command install (`scripts/install.sh`, `npm run install:local`): builds and installs the
  binary + renderer to `~/.local/share/tmath`, a `~/.local/bin/tmath` launcher, renderer
  auto-discovery (no `TMATH_RENDER_WORKER` needed), and a `tmath` skill linked into coding-agent
  skill directories (Claude Code, Codex, Cursor, opencode, pi).
- Opt-in shell auto-watch: `tmath agent-enable`/`agent-disable`/`agent-allowed` manage a
  per-directory allowlist, and `scripts/install.sh` sources a shell wrapper from
  `~/.zshrc`/`~/.bashrc` (`TMATH_SKIP_SHELL_INTEGRATION=1` to skip) that starts a background
  `tmath agent` watcher automatically when `claude`, `codex`, `opencode`, `cursor-agent`, or `pi`
  runs in an allowlisted directory.

### Fixed

- One-shot render subprocess: the entry check now resolves symlinks (macOS `/tmp` → `/private/tmp`)
  so the worker runs when its path is under a symlinked directory, and the process drains stdout
  before exiting so larger responses are never truncated.
- `tmath render -` with a piped document no longer fails with
  `Inappropriate ioctl for device`: when stdin is not a terminal the original
  stdout descriptor is used for raw mode, probes, and input. (A freshly opened
  `/dev/tty` descriptor was tried first, but macOS `poll(2)` reports its
  readiness as `POLLPRI` rather than `POLLIN`, which made capability probes
  time out and leak the terminal's reply.) `tmath render` also assumes tmux
  passthrough inside tmux, matching `tmath agent-viewer`, and enables the
  window's `allow-passthrough` option automatically (best-effort) when running
  under tmux.
- `tmath render -` no longer holds the terminal after placing: when the
  document comes from a pipe, the image is placed and the command returns
  immediately (the image stays in the terminal scrollback), instead of
  blocking the shell in an input loop the pipeline cannot drive.
- `tmath render` places the image directly below the current command line
  (cursor-relative home row) instead of at the top row of the terminal.
- `tmath render` no longer adds a spurious blank line before the image when
  the shell has already moved the cursor to the start of a line (e.g. right
  after a piped `tmath render -`): the cursor column is queried via `CSI 6n`
  and the placement only advances a line when the cursor is not already at
  column 1.
- tmux graphics now double embedded `ESC` bytes and wrap each Kitty APC
  independently; terminal modes, cursor movement, and placeholder cells remain
  pane-local. Agent viewer scrolling crops and replaces the visible RGBA
  viewport, and replacement clears stale placeholder cells.
- Agent answer boundaries now cover pi contextual repaints, opencode sliding
  capture windows, and Cursor CLI tool-activity prefixes.

### Security

- Document text and LaTeX source are excluded from durable state and logs.
- Remote resources, trusted links, TeX execution, shell evaluation, and input-selected
  executable paths are denied in both the Rust and TypeScript layers.

The preceding Herdr plugin implementation is versioned as `0.1.0` (see the tag and the
superseded `specs/herdr-math-v1/`).
