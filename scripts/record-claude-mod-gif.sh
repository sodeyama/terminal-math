#!/usr/bin/env bash
# Record a sanitized demo GIF of the Claude Code mod for the README.
#
# Opens a fresh Ghostty window (no tmux), starts Claude Code there with only
# this repository's mod loaded and no user settings, asks a fixed question,
# captures the window while the reply streams, scrolls up and back once, and
# encodes the frames into docs/media/claude-code-mod-<lang>.gif.
#
# Usage: scripts/record-claude-mod-gif.sh <en|ja>
#
# Requires: macOS, Ghostty with AppleScript support, `claude` on PATH and
# signed in, ffmpeg, python3 with Quartz, and a release build of tmath
# (cargo build --release) or TMATH_BIN.
#
# Check the last frames before committing: the window shows only the demo
# directory, the question, and the reply.

set -euo pipefail

LANG_ID="${1:-}"
case "$LANG_ID" in
  en) QUESTION='Explain the Gaussian integral briefly: evaluate it with polar coordinates and show how it normalizes the normal distribution. Put each key equation on its own line in $$...$$. Do not use any tools.' ;;
  ja) QUESTION='シュレディンガー方程式を短く説明して。確率解釈と、箱の中の粒子のエネルギー準位も入れて。主要な式は $$...$$ で独立した行に書いて。ツールは使わないで。' ;;
  *) echo "usage: $0 <en|ja>" >&2; exit 2 ;;
esac

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
TMATH_SRC="${TMATH_BIN:-$ROOT/target/release/tmath}"
CLAUDE_BIN="$(command -v claude)"
MODEL="${MODEL:-haiku}"
DURATION="${DURATION:-45}"
SCROLL_AT="${SCROLL_AT:-34}"
FONT_SIZE="${FONT_SIZE:-17}"
GIF_WIDTH="${GIF_WIDTH:-1100}"
OUT_GIF="${OUT_GIF:-$ROOT/docs/media/claude-code-mod-$LANG_ID.gif}"

[ -x "$TMATH_SRC" ] || { echo "tmath not found at $TMATH_SRC; run cargo build --release" >&2; exit 1; }

# A neutral working directory, so the header shows no personal path.
DEMO_CWD=/tmp/tmath-mod-demo
WORK="$(mktemp -d /tmp/tmath-mod-gif.XXXXXX)"
mkdir -p "$DEMO_CWD" "$WORK/bin" "$WORK/frames"
cp "$TMATH_SRC" "$WORK/bin/tmath"
printf '%s' "$QUESTION" >"$WORK/question.txt"

GHOSTTY_ID=""
cleanup() {
  if [ -n "$GHOSTTY_ID" ]; then
    osascript -e "tell application \"Ghostty\" to close window (first window whose id is \"$GHOSTTY_ID\")" >/dev/null 2>&1 || true
  fi
  rm -rf "$WORK"
}
trap cleanup EXIT

# The new window does not inherit this shell's environment, so the launcher
# carries what Claude Code needs: the account folder, PATH, and locale.
{
  echo '#!/bin/bash'
  [ -n "${CLAUDE_CONFIG_DIR:-}" ] && printf 'export CLAUDE_CONFIG_DIR=%q\n' "$CLAUDE_CONFIG_DIR"
  printf 'export PATH=%q:/usr/bin:/bin:/usr/sbin:/sbin LANG=en_US.UTF-8\n' "$WORK/bin"
  printf 'cd %q\n' "$DEMO_CWD"
  printf 'exec %q --setting-sources project' "$CLAUDE_BIN"
  printf ' --settings %q' '{"tui":"fullscreen","statusLine":{"type":"command","command":"true"},"spinnerTipsEnabled":false}'
  printf ' --plugin-dir %q --model %q "$(cat %q)"\n' "$ROOT/integrations/claude-code" "$MODEL" "$WORK/question.txt"
} >"$WORK/launch.sh"
chmod +x "$WORK/launch.sh"

ghostty_windows() {
  /usr/bin/python3 - <<'PY'
import Quartz
for w in Quartz.CGWindowListCopyWindowInfo(Quartz.kCGWindowListOptionOnScreenOnly, Quartz.kCGNullWindowID):
    if w.get('kCGWindowOwnerName') == 'Ghostty' and w.get('kCGWindowLayer') == 0:
        print(w['kCGWindowNumber'])
PY
}

before="$(ghostty_windows | sort)"
GHOSTTY_ID="$(osascript <<OSA
tell application "Ghostty"
  set w to new window with configuration {command:"$WORK/launch.sh", font size:$FONT_SIZE}
  return id of w
end tell
OSA
)"
sleep 1.5
CG_ID="$(comm -13 <(echo "$before") <(ghostty_windows | sort) | tail -1)"
[ -n "$CG_ID" ] || { echo "could not find the new Ghostty window" >&2; exit 1; }

capture() { screencapture -x -o -l "$CG_ID" "$WORK/frames/$(printf %04d "$i").png"; i=$((i + 1)); }
scroll() {
  osascript -e "tell application \"Ghostty\" to send mouse scroll x 0 y $1 to (focused terminal of selected tab of (first window whose id is \"$GHOSTTY_ID\"))" >/dev/null 2>&1
}

i=0
scrolled=0
start=$(date +%s)
while [ $(($(date +%s) - start)) -lt "$DURATION" ]; do
  capture
  if [ "$scrolled" -eq 0 ] && [ $(($(date +%s) - start)) -ge "$SCROLL_AT" ]; then
    for _ in 1 2 3 4 5 6; do scroll 3; capture; done
    for _ in 1 2 3 4 5 6; do scroll -3; capture; done
    scrolled=1
  fi
  sleep 0.12
done

# Drop repeated frames, keep the window's top part, and hold the last frame.
ffmpeg -loglevel error -y -framerate 4 -i "$WORK/frames/%04d.png" \
  -vf "mpdecimate,setpts=N/4/TB,crop=iw:min(ih\,1240):0:0,scale=$GIF_WIDTH:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=96:stats_mode=diff[p];[b][p]paletteuse=dither=none:diff_mode=rectangle" \
  -final_delay 400 "$OUT_GIF"
echo "wrote $OUT_GIF ($(wc -c <"$OUT_GIF" | tr -d ' ') bytes, $i frames captured)"
