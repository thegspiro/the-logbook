"""Join the ad's frames and music into the finished videos.

Usage: python finish.py <build-dir> wide|tall

Reads frames-<format>/ and music.wav; writes ad-30-seconds.mp4 (wide) or
ad-30-seconds-tall.mp4. Nobody speaks in it and every word is on screen, so there
is no caption file.
"""

import json
import re
import subprocess
import sys
from pathlib import Path

FPS = 60
NAMES = {"wide": "ad-30-seconds.mp4", "tall": "ad-30-seconds-tall.mp4"}
LOUDNESS = -14.0  # LUFS, as YouTube plays everything


def ffmpeg(*args: str) -> str:
    run = subprocess.run(
        ["ffmpeg", "-hide_banner", "-y", *args], capture_output=True, text=True
    )
    if run.returncode != 0:
        sys.exit(run.stderr[-2000:])
    return run.stderr


def main(build: Path, shape: str) -> None:
    music = str(build / "music.wav")
    report = ffmpeg(
        "-i", music, "-af", "loudnorm=print_format=json", "-f", "null", "-"
    )  # fmt: skip
    heard = json.loads(re.findall(r"\{[^{}]+\}", report)[-1])
    # One change of level for the whole track, so the quiet before the logo stays.
    gain = LOUDNESS - float(heard["input_i"])
    ffmpeg(
        "-framerate", str(FPS), "-i", str(build / f"frames-{shape}" / "%05d.jpg"),
        "-i", music,
        "-vf", "scale=out_color_matrix=bt709:out_range=tv,format=yuv420p",
        "-af", f"volume={gain:.2f}dB",
        "-c:v", "libx264", "-preset", "medium", "-crf", "18",
        "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709",
        "-c:a", "aac", "-b:a", "192k", "-shortest", "-movflags", "+faststart",
        str(build / NAMES[shape]),
    )  # fmt: skip


if __name__ == "__main__":
    if len(sys.argv) != 3 or sys.argv[2] not in NAMES:
        sys.exit(__doc__)
    main(Path(sys.argv[1]), sys.argv[2])
