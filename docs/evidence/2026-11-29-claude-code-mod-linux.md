# Claude Code mod — Linux x86_64 verification

Date: 2026-11-29
Task: T-M-604
Acceptance: AT-M-605 (AT-M-604 commands repeated on Linux)

## Host

A Linux x86_64 host (32 cores), Rust 1.92.0, the branch after the Phase 6 cleanup. The tree was
copied without `target/`, `node_modules/`, or `.git`. One-minute load average 3.0 during
timing.

## Results

| Check | Command | Result |
|---|---|---|
| Release build | `cargo build --release` | ok |
| Workspace tests | `cargo test --workspace` | all suites ok, 0 failed (2 ignored, as on macOS) |
| Lints | `cargo clippy --workspace --all-targets -- -D warnings` | no warnings |
| Security gate | `npm ci --ignore-scripts && npm run security:check` | passed |
| Mod validation | `claude plugin validate integrations/claude-code` | passed |
| Mod tests | `claude plugin test integrations/claude-code` | 8 pass, 0 fail |
| Removed commands | `tmath agent`, `agent-viewer`, `agent-enable`, `agent-disable`, `agent-allowed` | each exits 2 |
| Corpus render | `tmath mod-render` with the 24 formulas of `tests/fixtures/math-corpus-24.json` | 24 of 24 ok |
| Corpus timing | same request, 7 runs, process spawn included | median 8.1 ms, min 8.0 ms |

## Cell size from the parent tty

A Python harness opened a pty, set its window size with `TIOCSWINSZ`, made it the controlling
terminal of a `sh` whose descriptors 0-2 are the pty (as a terminal-launched Claude Code has),
and ran `tmath mod-render` from that shell with stdin and stdout redirected to files.

| Window (cols x rows, px) | Environment | Geometry | Source |
|---|---|---|---|
| 100 x 40, 1800 x 1700 | none | 18 x 43 | `tty` |
| 100 x 40, 700 x 600 | `TMUX` set, `TMATH_DPR=2` | 14 x 30 | `tty` |
| 100 x 40, 700 x 600 | `TMATH_DPR=2`, no `TMUX` | 7 x 15 | `tty` (ratio ignored outside tmux) |
| 120 x 50, 0 x 0 | none | 16 x 32 | `fallback` (no pixel size reported) |
| no tty | none | 16 x 32 | `fallback` |

On Linux the resolver finds the tty through `/proc/<pid>/fd/{0,1,2}` of the ancestors, so a
parent whose standard descriptors are all pipes yields `fallback`; the first harness run made
that mistake and was corrected as above.

## Not covered

Drawing in a real Linux terminal (Ghostty or kitty) through Claude Code is not recorded here;
that remains part of AT-M-505.
