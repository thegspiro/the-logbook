"""Join the ad's frames and music into the finished videos.

Usage: python finish.py <build-dir> wide|tall

Reads frames-<format>/ and music.wav; writes ad-30-seconds.mp4 (wide) or
ad-30-seconds-tall.mp4. Nobody speaks in it and every word is on screen, so there
is no caption file.
"""

import subprocess
import sys
from pathlib import Path

FPS = 60
NAMES = {"wide": "ad-30-seconds.mp4", "tall": "ad-30-seconds-tall.mp4"}
# YouTube plays everything at -14 LUFS.
LOUDNESS = "loudnorm=I=-14:TP=-1.5:LRA=11,aresample=48000"


def main(build: Path, shape: str) -> None:
    run = subprocess.run(
        ["ffmpeg", "-hide_banner", "-y"]
        + ["-framerate", str(FPS), "-i", str(build / f"frames-{shape}" / "%05d.jpg")]
        + ["-i", str(build / "music.wav")]
        + ["-vf", "scale=out_color_matrix=bt709:out_range=tv,format=yuv420p"]
        + ["-af", LOUDNESS, "-c:v", "libx264", "-preset", "medium", "-crf", "18"]
        + ["-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709"]
        + ["-c:a", "aac", "-b:a", "192k", "-shortest", "-movflags", "+faststart"]
        + [str(build / NAMES[shape])],
        capture_output=True,
        text=True,
    )
    if run.returncode != 0:
        sys.exit(run.stderr[-2000:])


if __name__ == "__main__":
    if len(sys.argv) != 3 or sys.argv[2] not in NAMES:
        sys.exit(__doc__)
    main(Path(sys.argv[1]), sys.argv[2])
