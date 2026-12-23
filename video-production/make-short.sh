#!/bin/sh
# Render one video: narration -> screen capture -> overlays -> MP4.
#
# Usage: video-production/make-short.sh <name> [--check]
#   <name>     a folder under video-production/shorts/ (e.g. 8a-rsvp) or
#              video-production/guides/ (e.g. 6-member-03-events)
#   --check    also transcribe the render, to confirm the narration
#
# A short renders 9:16 and 16:9. A guide ("kind": "guide" in shots.json)
# renders 16:9 only, with a YouTube chapter list and an .srt beside it.
#
# Environment:
#   VOICE                     Piper voice from voices.txt (default en_US-ljspeech-high)
#   PLAYWRIGHT_CHROMIUM_PATH  a Chromium to use instead of Playwright's own download
#   PLAYWRIGHT_BASE_URL       a running frontend (default http://localhost:3000,
#                             started for you if nothing is listening)
#
# Output: video-production/build/<name>/render/ — <name>-{vertical,horizontal}.mp4
#         for a short; <name>.mp4, <name>.chapters.txt and <name>.srt for a guide,
#         whose YouTube thumbnail goes to video-production/build/cards/thumbnails/
set -eu

HERE=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
REPO=$(dirname -- "$HERE")
PIPER_REVISION=e9ab671f2a0e50a701b34361136ba3e6a3a9eb0c

die() {
    printf 'make-short: %s\n' "$*" >&2
    exit 1
}

SHORT=${1:-}
CHECK=${2:-}
case $SHORT in
    '' | -*) die "usage: $0 <short> [--check]" ;;
    *[!a-z0-9-]*) die "short names are lowercase letters, digits and hyphens: $SHORT" ;;
esac
case $CHECK in
    '' | --check) ;;
    *) die "unknown option: $CHECK" ;;
esac

if [ -d "$HERE/shorts/$SHORT" ]; then
    KIND_DIR=shorts
elif [ -d "$HERE/guides/$SHORT" ]; then
    KIND_DIR=guides
else
    die "no folder named $SHORT under shorts/ or guides/"
fi
SHORT_DIR="$HERE/$KIND_DIR/$SHORT"
BUILD="$HERE/build/$SHORT"
[ -f "$SHORT_DIR/shots.json" ] || die "no shots.json in $SHORT_DIR"
[ -f "$SHORT_DIR/capture.spec.ts" ] || die "no capture.spec.ts in $SHORT_DIR"

# A dry run films without waiting for the narration, so a video made from it
# would talk over itself.
[ "${VIDEO_DRY_RUN:-}" != 1 ] || die "VIDEO_DRY_RUN=1 is for recording a capture alone; unset it to render"

for tool in ffmpeg python3 node npx curl; do
    command -v "$tool" >/dev/null 2>&1 || die "$tool is required"
done
if command -v sha256sum >/dev/null 2>&1; then
    sha256() { sha256sum "$1" | cut -d' ' -f1; }
elif command -v shasum >/dev/null 2>&1; then
    sha256() { shasum -a 256 "$1" | cut -d' ' -f1; }
else
    die "sha256sum or shasum is required"
fi

# A capture whose helper imports the backend's own modules (a grader, a page
# renderer) needs a Python with the backend's packages. Checked here, before
# narration is synthesized, so a missing interpreter costs a second rather than
# a failed capture minutes later with a bare ModuleNotFoundError. The test is
# the import itself: a capture that only loads a standard-library file by path,
# as 8bz-dark-mode-email does, needs no packages and is not held to this.
if [ -n "${VIDEO_BACKEND_PYTHON:-}" ]; then
    # Captures spawn this interpreter from frontend/ or the repository root,
    # not from here, so a relative path is fixed to an absolute one now; the
    # probe below and the capture then run the same file.
    case $VIDEO_BACKEND_PYTHON in
    /*) ;;
    */*)
        BACKEND_PY_DIR=$(cd "$(dirname "$VIDEO_BACKEND_PYTHON")" 2>/dev/null && pwd) ||
            die "VIDEO_BACKEND_PYTHON names a directory that does not exist: $VIDEO_BACKEND_PYTHON"
        VIDEO_BACKEND_PYTHON="$BACKEND_PY_DIR/$(basename "$VIDEO_BACKEND_PYTHON")"
        ;;
    esac
    export VIDEO_BACKEND_PYTHON
fi
if grep -Eqs '^[[:space:]]*(from app[. ]|import app[. ])' "$SHORT_DIR"/*.py; then
    BACKEND_PY=${VIDEO_BACKEND_PYTHON:-python3}
    "$BACKEND_PY" -c 'import fastapi, pydantic, sqlalchemy' >/dev/null 2>&1 ||
        die "$SHORT runs backend code and needs a Python with backend/requirements.txt installed: set VIDEO_BACKEND_PYTHON to one (now: $BACKEND_PY)"
    # The upload checks identify a file with python-magic, which wraps the
    # native libmagic library that pip does not install. Without it the
    # backend refuses every upload as unverifiable, so a capture that runs
    # them would fail only after narration had been made.
    if grep -qs 'file_storage_service' "$SHORT_DIR"/*.py; then
        "$BACKEND_PY" -c 'import magic; magic.from_buffer(b"%PDF-1.4", mime=True)' >/dev/null 2>&1 ||
            die "$SHORT checks uploads with the backend's file-type detection, which needs the native libmagic library (Debian/Ubuntu: apt-get install libmagic1; macOS: brew install libmagic)"
    fi
fi

# --- Python environment (narration and the transcription check) -----------
VENV="$HERE/build/.venv"
STAMP="$VENV/.requirements.sha256"
WANT=$(sha256 "$HERE/requirements.txt")
if [ ! -x "$VENV/bin/python" ] || [ "$(cat "$STAMP" 2>/dev/null || true)" != "$WANT" ]; then
    printf '==> Installing Python requirements into %s\n' "$VENV"
    python3 -m venv "$VENV"
    "$VENV/bin/python" -m pip install --quiet --upgrade pip
    "$VENV/bin/python" -m pip install --quiet -r "$HERE/requirements.txt"
    printf '%s\n' "$WANT" >"$STAMP"
fi
PY="$VENV/bin/python"

# --- Voice ----------------------------------------------------------------
VOICE=${VOICE:-en_US-ljspeech-high}
ENTRY=$(grep -v '^#' "$HERE/voices.txt" | awk -v v="$VOICE" '$1 == v { print $2, $3, $4 }')
[ -n "$ENTRY" ] || die "voice $VOICE is not in voices.txt"
# shellcheck disable=SC2086  # deliberate split into the three fields
set -- $ENTRY
VOICE_PATH=$1
VOICE_SHA=$2
CONFIG_SHA=$3
VOICES="$HERE/build/voices"
mkdir -p "$VOICES"
fetch() {
    file=$1
    expected=$2
    dest="$VOICES/$file"
    if [ ! -f "$dest" ] || [ "$(sha256 "$dest")" != "$expected" ]; then
        printf '==> Downloading %s\n' "$file"
        curl -fsSL -o "$dest.part" \
            "https://huggingface.co/rhasspy/piper-voices/resolve/$PIPER_REVISION/$VOICE_PATH/$file"
        actual=$(sha256 "$dest.part")
        if [ "$actual" != "$expected" ]; then
            rm -f "$dest.part"
            die "$file failed its checksum (got $actual)"
        fi
        mv "$dest.part" "$dest"
    fi
}
fetch "$VOICE.onnx" "$VOICE_SHA"
fetch "$VOICE.onnx.json" "$CONFIG_SHA"

# --- Stages ---------------------------------------------------------------
mkdir -p "$BUILD"

printf '==> Narration\n'
"$PY" -I "$HERE/lib/narrate.py" "$SHORT_DIR" "$BUILD" "$VOICES/$VOICE.onnx"

printf '==> Screen capture\n'
(cd "$REPO/frontend" && npx --no-install playwright test \
    --config "$HERE/playwright.config.ts" "$KIND_DIR/$SHORT/capture.spec.ts")

printf '==> Overlays\n'
node "$HERE/lib/overlays.cjs" "$SHORT_DIR" "$BUILD"

printf '==> Compositing\n'
if [ "$KIND_DIR" = guides ]; then
    RENDERED="$BUILD/render/$SHORT.mp4"
    "$PY" -I "$HERE/lib/compose.py" "$SHORT_DIR" "$BUILD" h "$RENDERED"
else
    RENDERED="$BUILD/render/$SHORT-vertical.mp4"
    "$PY" -I "$HERE/lib/compose.py" "$SHORT_DIR" "$BUILD" v "$RENDERED"
    "$PY" -I "$HERE/lib/compose.py" "$SHORT_DIR" "$BUILD" h "$BUILD/render/$SHORT-horizontal.mp4"
fi

if [ "$KIND_DIR" = guides ]; then
    printf '==> Thumbnail\n'
    node "$HERE/lib/cards.cjs" "$SHORT"
fi

if [ "$CHECK" = --check ]; then
    printf '==> Transcript of %s\n' "$(basename -- "$RENDERED")"
    "$PY" -I "$HERE/lib/transcribe.py" "$RENDERED"
fi

printf '==> Done: %s\n' "$BUILD/render"
