"""Join the frames, the narration and the captions into the finished video.

Usage: python finish.py <build-dir>

Reads plan.json, audio/ and frames/; writes overview-home-page.mp4 and overview-home-page.srt.
"""

import json
import re
import subprocess
import sys
from pathlib import Path

FPS = 30
# YouTube plays everything at -14 LUFS; quieter uploads are left quiet.
LOUDNESS = "I=-14:TP=-1.5:LRA=11"


def stamp(seconds: float) -> str:
    ms = round(seconds * 1000)
    return (
        f"{ms // 3600000:02}:{ms // 60000 % 60:02}:{ms // 1000 % 60:02},{ms % 1000:03}"
    )


def srt(captions: list[dict]) -> str:
    return "\n".join(
        f"{n}\n{stamp(c['start'])} --> {stamp(c['end'])}\n{c['text']}\n"
        for n, c in enumerate(captions, 1)
    )


def ffmpeg(*args: str) -> str:
    run = subprocess.run(
        ["ffmpeg", "-hide_banner", "-y", *args], capture_output=True, text=True
    )
    if run.returncode != 0:
        sys.exit(run.stderr[-2000:])
    return run.stderr


def main(build: Path) -> None:
    plan = json.loads((build / "plan.json").read_text(encoding="utf-8"))
    length = f"{plan['duration']:.3f}"
    (build / "overview-home-page.srt").write_text(
        srt(plan["captions"]), encoding="utf-8"
    )

    inputs, chains = [], []
    for n, line in enumerate(plan["audio"]):
        inputs += ["-i", str(build / "audio" / f"{line['id']}.wav")]
        delay = round(line["at"] * 1000)
        chains.append(f"[{n}]aresample=48000,adelay={delay}:all=1[a{n}]")
    labels = "".join(f"[a{n}]" for n in range(len(chains)))
    mix = f"{';'.join(chains)};{labels}amix={len(chains)}:normalize=0,apad"
    track = build / "narration.wav"
    ffmpeg(*inputs, "-filter_complex", mix, "-t", length, str(track))

    # Measured first, so the second pass is one gain change and not a
    # compressor riding the pauses.
    report = ffmpeg(
        "-i", str(track), "-af", f"loudnorm={LOUDNESS}:print_format=json", "-f", "null", "-"
    )  # fmt: skip
    heard = json.loads(re.findall(r"\{[^{}]+\}", report)[-1])
    level = (
        f"loudnorm={LOUDNESS}:linear=true:measured_I={heard['input_i']}"
        f":measured_TP={heard['input_tp']}:measured_LRA={heard['input_lra']}"
        f":measured_thresh={heard['input_thresh']}:offset={heard['target_offset']}"
    )
    ffmpeg(
        "-framerate", str(FPS), "-i", str(build / "frames" / "%05d.jpg"),
        "-i", str(track),
        "-vf", "scale=out_color_matrix=bt709:out_range=tv,format=yuv420p",
        "-af", f"{level},aresample=48000",
        "-c:v", "libx264", "-preset", "medium", "-crf", "17",
        "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709",
        "-c:a", "aac", "-b:a", "192k", "-t", length, "-movflags", "+faststart",
        str(build / "overview-home-page.mp4"),
    )  # fmt: skip


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    main(Path(sys.argv[1]))
