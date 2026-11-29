# Compatibility

This document separates verified combinations from those that are unverified or unsupported.

## Verified

| Dimension | Value |
|---|---|
| Operating system | macOS (primary target) |
| Architecture | arm64 |
| Outer terminal | Ghostty 1.3.1 stable |
| tmux | 3.5a, passthrough route (`allow-passthrough on`) |
| Rust | 1.92.0 or newer stable |

## Required runtime capability

- A Kitty-graphics-capable terminal. `tmath diagnose` probes support, and `tmath render` exits
  non-zero with a clear message when it is missing.
- A real terminal on stdout to receive images; piped stdout prints a bounded text summary
  instead.
- Inside tmux, `allow-passthrough on` for the default passthrough route.
  `TMATH_TMUX_TRANSPORT=client-tty` is an explicit opt-in for terminals whose passthrough relay
  is broken. Resize, detach/attach, and multiple attached clients remain unverified.

## Claude Code mod

The mod draws images only where Claude Code itself draws Kitty graphics: kitty 0.28 or newer,
Ghostty, or iTerm2 3.5 or newer. Inside tmux it needs `allow-passthrough on` and
`focus-events on`, and Claude Code trusts the outer terminal only when the tmux
`client_termtype` starts with `kitty` or `ghostty`; multiplexers that report another name (for
example herdr, which reports `libghostty`) need `CLAUDE_CODE_FORCE_TERMINAL_IMAGES=1`. Elsewhere
formulas fall back to a Unicode rendering. See [Claude Code mod](claude-code-mod.md).

## Linux

GitHub Actions runs a **Linux x86_64** job that builds the release binary, passes the 60 MiB
footprint gate, and completes a pipe render smoke (`scripts/smoke-render-pipe.sh`); see
[Linux build smoke evidence](evidence/2026-08-06-v3-linux-build-smoke.md). Runtime verification
on a real Kitty-graphics terminal and of the Claude Code mod is in progress on a maintainer
Linux x86_64 host. Until that evidence is recorded, Linux is build-verified, not supported.

## Windows

Windows is not supported. The binary uses Unix terminal APIs (termios raw mode, `TIOCGWINSZ`,
the controlling tty), and Claude Code does not draw Kitty graphics in Windows terminals, so the
mod would only show the Unicode fallback.

## Unverified

The following must not be described as supported:

- macOS x86_64;
- kitty, WezTerm, and other outer terminals for `tmath render` and `tmath watch` (they speak the
  same protocol and are expected to work);
- remote sessions or non-graphics transports.

A future compatibility claim must include clean installation, rendering, placement, scrollback
scroll, mouse and keyboard scrolling, failure preservation, and clean-exit evidence.

## Evidence

- [tmux graphics transport (2026-08-03)](evidence/2026-08-03-tmath-tmux-graphics.md)
- [Performance suite (2026-08-05)](evidence/2026-08-05-v3-performance-suite.md)
- [Hardening (2026-08-05)](evidence/2026-08-05-v3-phase6-hardening.md)
- [Release footprint (2026-08-06)](evidence/2026-08-06-v3-footprint-gate.md)
- [Linux build smoke (2026-08-06)](evidence/2026-08-06-v3-linux-build-smoke.md)
- [Claude Code mod survey (2026-11-29)](evidence/claude-code-mod-survey.md)
