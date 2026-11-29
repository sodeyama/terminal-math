# Documentation

## User guides

- [Getting started](getting-started.md): install, `tmath render`, `tmath watch`, tmux
  graphics, diagnostics, and known limits.
- [Configuration](configuration.md): the optional `config.toml` for the terminal commands.
- [Claude Code mod](claude-code-mod.md): install, settings, and terminal requirements for the
  mod.
- [Compatibility](compatibility.md): verified and unverified platforms and terminals.

## Design and evidence

- [Architecture](architecture.md): the crates, the terminal commands, `tmath mod-render`, and
  the mod.
- [Evidence](evidence/): recorded measurements and runtime results. Evidence is a record, not
  an API contract.

## Specifications

The implementation contract lives outside this directory:

- [`specs/claude-code-mod-v1/`](../specs/claude-code-mod-v1/): the Claude Code mod and
  `tmath mod-render`, including decision D5 (the product refocus).
- [`specs/terminal-math-v3/`](../specs/terminal-math-v3/): the native renderer, `tmath render`,
  and `tmath watch`.
- [`specs/stream-open-tail-v1/`](../specs/stream-open-tail-v1/) and
  [`specs/runtime-reliability-v1/`](../specs/runtime-reliability-v1/): streaming and install
  reliability fixes.

When these documents disagree, follow the precedence in [AGENTS.md](../AGENTS.md).

## Evidence labels

- **Verified**: observed in a recorded run.
- **Target**: required behavior for the public implementation.
- **Planned**: accepted into a plan but not yet implemented.
- **Open**: a decision or compatibility claim that still requires evidence.

Do not turn a planned or open claim into a release statement without updating the acceptance
tests and attaching evidence.
