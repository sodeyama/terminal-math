# Claude Code Mod V1 Tasks

## Status

- Checklist state: **In progress** — T-M-101..T-M-103 complete (6c7a5d3),
  T-M-201 (c571a03), T-M-202 (396271b), T-M-401..T-M-403 (07e17ca,
  62a9825; real-terminal evidence pending);
  T-M-001 recorded (c79c33e) but its quiet-machine re-run is still open
- Plan: `../plans/main.md`
- Acceptance contract: `../tests/main.md`

Each implementation task lands as one commit; progress updates to this file
land as separate docs commits, per AGENTS.md.

## Phase 0 — Spikes and baseline evidence

- [ ] **T-M-001** (survey recorded in c79c33e at load average 6.5-12.9;
  re-run on a quiet machine still open) Record the prior-art survey (method, versions, the
  baseline table, quiet-machine re-run with 3 repetitions) in
  `docs/evidence/claude-code-mod-survey.md`; add the 24-formula corpus as
  `tests/fixtures/math-corpus-24.json`.
- [ ] **T-M-002** Spike: `Image` behavior in Claude Code fullscreen and
  main-screen layouts, Ghostty and kitty, in and out of tmux. Record the
  supported matrix.
- [ ] **T-M-003** Spike: parent-tty geometry on macOS and Linux, inside
  and outside tmux; record logical vs device pixel reports.
- [ ] **T-M-004** Spike: `$.process.run` overhead and the per-message
  `Image` byte budget.
- [ ] **T-M-005** Observe scrolling of natsukium, samox73, and one TeX mod
  with the scroll-lab capture method; append concrete cases to AT-M-503.

## Phase 1 — Engine math fast path

- [x] **T-M-101** Math fast path: RaTeX SVG → resvg raster at a requested
  pixel box, outside `render_guard`; promote `resvg`/`tiny-skia` to direct
  dependencies with a license note. (AT-M-101, AT-M-105)
- [x] **T-M-102** Per-item limits and stable error codes on the fast path.
  (AT-M-104)
- [x] **T-M-103** Worker pool (`min(cores, 8)`) for a batch of items;
  determinism tests across worker counts. (AT-M-102)
- [ ] **T-M-104** Glyph parity and snapshot tests against the Typst path.
  (AT-M-106)

## Phase 2 — `mod-render` and geometry

- [x] **T-M-201** `tmath mod-render` JSON protocol v1 with request and
  response limits. (AT-M-201, AT-M-202, AT-M-205)
- [x] **T-M-202** Parent-tty geometry resolver for macOS and Linux behind
  an I/O abstraction; fake-tty tests. (AT-M-203, AT-M-204)
- [ ] **T-M-203** Release bench gate for the speed targets. (AT-M-103)

## Phase 3 — Quality

- [ ] **T-M-301** Pixel-exact cell fit and vertical centering.
  (AT-M-301, AT-M-303)
- [ ] **T-M-302** Foreground color from the request; weight parameter
  replacing the fixed edge-alpha gamma on this path. (AT-M-302)
- [ ] **T-M-303** Weight calibration in real Ghostty; blind comparison
  sheet. (AT-M-304, AT-M-305)

## Phase 4 — The mod

- [x] **T-M-401** Mod skeleton, manifest, `marketplace.json`, version
  handshake, missing-binary toast. (AT-M-401, AT-M-405)
- [x] **T-M-402** Segmenter with streaming open-tail rule and Unicode
  inline math. (AT-M-402, AT-M-407)
- [x] **T-M-403** Batching, in-flight guard, bounded memory cache.
  (AT-M-403, AT-M-404, AT-M-406)
- [x] **T-M-404** ~~Shell wrapper `[agent] claude_code = "mod"`.~~
  Superseded by D5: the shell integration is removed. (AT-M-408 void)

## Phase 5 — Linux and release evidence

- [ ] **T-M-501** Linux x86_64 and aarch64 release builds and smokes on a Linux host;
  `install.sh` Linux path. (AT-M-505)
- [ ] **T-M-502** Real-terminal evidence: macOS Ghostty in and out of
  tmux, scrolling, resize, `/clear`, kitty. (AT-M-501 .. AT-M-504,
  AT-M-506)
- [ ] **T-M-503** Docs: README, `docs/coding-agents.md`, security and
  privacy notes for the mod.

## Phase 6 — Product refocus (D5)

- [x] **T-M-601** Remove the agent commands and modules from the CLI and
  `tmath-core` (watcher, viewer, allowlist, transcript adapter, agent
  codec, IPC). (AT-M-601)
- [x] **T-M-602** Remove the shell integration, the coding-agent skill,
  agent smokes and demos, the scroll lab, and the native-engine experiment;
  slim `install.sh`, `package.json`, and CI. (AT-M-602, AT-M-603)
- [x] **T-M-603** Remove superseded specs and evidence; rewrite README,
  docs, and AGENTS.md sources of truth for the two faces. (AT-M-602)
- [x] **T-M-604** Linux verification on evo. (AT-M-605; evidence:
  `docs/evidence/2026-11-29-claude-code-mod-linux.md`)
