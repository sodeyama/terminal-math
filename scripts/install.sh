#!/usr/bin/env bash
#
# tmath — local installer (mirrors terminal-browser's install model).
#
# Builds the release binary and installs it under
# ~/.local/share/tmath/app (or $TMATH_INSTALL_ROOT) and creates a `tmath`
# launcher in ~/.local/bin. It never edits shell rc files and never links
# skills or plugins into other tools. The Claude Code mod is installed
# separately from Claude Code (see docs/claude-code-mod.md).
#
# Usage:
#   bash scripts/install.sh                 # from a repository checkout
#   curl -fsSL <raw .../scripts/install.sh> | bash   # anywhere (auto-clones)
#
# Options:
#   TMATH_INSTALL_ROOT   install prefix (default ~/.local/share/tmath)
#   TMATH_SKIP_TESTS=1   skip the post-install `tmath diagnose` gate
#   TMATH_FORCE_REBUILD=1 always rebuild instead of reusing artifacts

set -euo pipefail

if [ "$#" -gt 0 ]; then
  echo "tmath: unknown option $1" >&2
  exit 1
fi

# ----------------------------------------------------------------------------
# Locate the repository (checkout, parent of this script, cwd, or a fresh
# shallow clone) so the one-liner form works without a local checkout.
# ----------------------------------------------------------------------------
find_repo() {
  local root
  for root in "${TMATH_BUILD_ROOT:-}" "$PWD" "$(dirname "${BASH_SOURCE[0]:-$0}")/.."; do
    [ -n "$root" ] || continue
    if [ -f "$root/Cargo.toml" ] && [ -d "$root/engine/crates/tmath" ]; then
      echo "$(cd "$root" && pwd)"
      return 0
    fi
  done
  local tmp
  tmp="$(mktemp -d)"
  echo "tmath: cloning the repository into $tmp" >&2
  git clone --depth 1 https://github.com/sodeyama/terminal-math.git "$tmp" >/dev/null
  echo "$tmp"
}

REPO="$(find_repo)"

# ----------------------------------------------------------------------------
# Targets
# ----------------------------------------------------------------------------
APP="${TMATH_INSTALL_ROOT:-${XDG_DATA_HOME:-$HOME/.local/share}/tmath}/app"

# ----------------------------------------------------------------------------
# Launcher location
# ----------------------------------------------------------------------------
# choose_bin_home: pick where the launcher goes, most specific intent first.
#   1. $XDG_BIN_HOME — explicit user configuration always wins.
#   2. The directory of an existing tmath LAUNCHER on PATH (a `#!` script
#      under $HOME, user-owned, in a writable directory): updating in place
#      prevents this install leaving a second copy that an earlier PATH entry
#      then shadows — the version-skew failure `tmath diagnose` warns about.
#   3. The first known user-bin candidate (~/.local/bin, then ~/bin) that
#      already exists and is on PATH.
#   4. ~/.local/bin, created if needed (PATH guidance is printed at the end).
# Deliberately narrow: never scans PATH for arbitrary writable directories
# (another toolchain's bin directory is not ours to write into) and never
# chooses a location outside $HOME.
choose_bin_home() {
  if [ -n "${XDG_BIN_HOME:-}" ]; then
    echo "$XDG_BIN_HOME"
    return
  fi
  local existing dir cand
  existing="$(command -v tmath 2>/dev/null || true)"
  if [ -n "$existing" ] && [ "$(head -c 2 "$existing" 2>/dev/null || true)" = "#!" ]; then
    dir="$(cd "$(dirname "$existing")" && pwd)"
    case "$dir" in
      "$HOME"/*)
        if [ -w "$dir" ] && [ -O "$existing" ]; then
          echo "$dir"
          return
        fi
        ;;
    esac
  fi
  for cand in "$HOME/.local/bin" "$HOME/bin"; do
    [ -d "$cand" ] || continue
    case ":$PATH:" in
      *":$cand:"*)
        echo "$cand"
        return
        ;;
    esac
  done
  echo "$HOME/.local/bin"
}
BIN_HOME="$(choose_bin_home)"

# ----------------------------------------------------------------------------
# Prerequisites (macOS / Linux are the tested bases)
# ----------------------------------------------------------------------------
case "$(uname -s)-$(uname -m)" in
  Darwin-arm64 | Darwin-x86_64 | Linux-x86_64 | Linux-aarch64) ;;
  *) echo "tmath: unsupported platform $(uname -s)-$(uname -m)" >&2; exit 1 ;;
esac
command -v cargo >/dev/null || { echo "tmath: the Rust toolchain (cargo) is required" >&2; exit 1; }

# ----------------------------------------------------------------------------
# Build: release Rust binary
# ----------------------------------------------------------------------------
VERSION="$(grep '^version' "$REPO/Cargo.toml" | head -1 | sed 's/.*"\(.*\)".*/\1/')"

if [ "${TMATH_FORCE_REBUILD:-0}" != "1" ] && [ -x "$REPO/target/release/tmath" ]; then
  echo "tmath $VERSION: using existing release binary"
else
  echo "tmath $VERSION: building the release binary (cargo build --release)…"
  (cd "$REPO" && cargo build --release)
fi

# ----------------------------------------------------------------------------
# Assemble the app tree (idempotent: swaps in a fresh .new, no partial state)
# ----------------------------------------------------------------------------
echo "tmath: installing to $APP"
rm -rf "$APP.new"
mkdir -p "$APP.new/bin"
cp "$REPO/target/release/tmath" "$APP.new/bin/tmath"
printf '%s\n' "$VERSION" > "$APP.new/VERSION"

rm -rf "$APP"
mv "$APP.new" "$APP"

# ----------------------------------------------------------------------------
# Launcher on PATH
# ----------------------------------------------------------------------------
echo "tmath: launcher directory $BIN_HOME"
mkdir -p "$BIN_HOME"
if [ -f "$BIN_HOME/tmath" ] && [ "$(head -c 2 "$BIN_HOME/tmath")" != "#!" ]; then
  echo "tmath: replacing non-launcher file at $BIN_HOME/tmath" >&2
fi
# Atomic install: overwriting an already-executed file in place poisons the
# macOS kernel code-signature cache for that inode and later executions die
# with SIGKILL.
LAUNCHER_TMP="$BIN_HOME/.tmath.launcher.$$"
cat > "$LAUNCHER_TMP" <<EOF
#!/bin/sh
# tmath launcher (install: $APP)
exec "$APP/bin/tmath" "\$@"
EOF
chmod +x "$LAUNCHER_TMP"
mv -f "$LAUNCHER_TMP" "$BIN_HOME/tmath"

# ----------------------------------------------------------------------------
# Leftovers from older releases. They installed a skill for coding agents and an
# opt-in shell snippet under $APP, which the swap above has removed. Only a
# symlink that points exactly at the old skill directory is deleted; rc files
# are never edited, only reported.
# ----------------------------------------------------------------------------
for LINK in "$HOME/.agents/skills/tmath" "$HOME/.claude/skills/tmath" "$HOME/.codex/skills/tmath" \
            "$HOME/.cursor/skills/tmath" "$HOME/.config/opencode/skills/tmath" "$HOME/.pi/agent/skills/tmath"; do
  if [ -L "$LINK" ] && [ "$(readlink "$LINK")" = "$APP/skill" ]; then
    rm -f "$LINK"
    echo "tmath: removed the old skill link $LINK"
  fi
done
for RC in "$HOME/.zshrc" "$HOME/.bashrc"; do
  if grep -qF '# >>> tmath shell integration >>>' "$RC" 2>/dev/null; then
    echo "tmath: $RC still has a '# >>> tmath shell integration >>>' block from an older release;"
    echo "tmath: it is now inert and can be deleted by hand"
  fi
done

# ----------------------------------------------------------------------------
# Verify
# ----------------------------------------------------------------------------
echo "tmath: installed $VERSION to $APP"
echo "tmath: launcher $BIN_HOME/tmath (on PATH? see below)"

if [ "${TMATH_SKIP_TESTS:-0}" != "1" ]; then
  "$APP/bin/tmath" --version
  "$APP/bin/tmath" diagnose || {
    echo "tmath: diagnose reported a missing capability; fix it and re-run install. (TMATH_SKIP_TESTS=1 bypasses this.)" >&2
    exit 1
  }
fi

case ":$PATH:" in
  *":$BIN_HOME:"*) ;;
  *)
    echo
    echo "add $BIN_HOME to your PATH first:"
    echo "  echo 'export PATH=\"$BIN_HOME:\$PATH\"' >> ~/.zshrc && exec zsh"
    ;;
esac
echo
echo "  tmath render notes.md"
echo "  tmath watch notes.md"
echo "  # optional settings: ~/.config/tmath/config.toml (see docs/configuration.md)"
echo "  # Claude Code mod: /plugin install tmath --marketplace sodeyama/terminal-math"
