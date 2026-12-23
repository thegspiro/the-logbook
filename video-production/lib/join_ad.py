"""Joins an ad's frames and its music into a finished video."""

import json
import re
import subprocess
import sys
from pathlib import Path

FPS = 60
LOUDNESS = -14.0  # LUFS, as YouTube plays everything
HIGHEST = -1.0  # dBTP, so that nothing clips once it is compressed


def ffmpeg(*args: str) -> str:
    run = subprocess.run(
        ["ffmpeg", "-hide_banner", "-y", *args], capture_output=True, text=True
    )
    if run.returncode != 0:
        sys.exit(run.stderr[-2000:])
    return run.stderr


def join(frames: Path, music: Path, video: Path) -> None:
    report = ffmpeg(
        "-i", str(music), "-af", "loudnorm=print_format=json", "-f", "null", "-"
    )  # fmt: skip
    heard = json.loads(re.findall(r"\{[^{}]+\}", report)[-1])
    # One change of level for the whole track, so the quiet before the logo stays.
    gain = min(LOUDNESS - float(heard["input_i"]), HIGHEST - float(heard["input_tp"]))
    ffmpeg(
        "-framerate", str(FPS), "-i", str(frames / "%05d.jpg"),
        "-i", str(music),
        "-vf", "scale=out_color_matrix=bt709:out_range=tv,format=yuv420p",
        "-af", f"volume={gain:.2f}dB",
        "-c:v", "libx264", "-preset", "medium", "-crf", "18",
        "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709",
        "-c:a", "aac", "-b:a", "192k", "-shortest", "-movflags", "+faststart",
        str(video),
    )  # fmt: skip
