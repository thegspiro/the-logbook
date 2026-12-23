"""Join the ad's frames and music into the finished videos.

Usage: python finish.py <build-dir> wide|tall [drumline]

Reads frames-<format>/ and music.wav; writes ad-30-seconds.mp4 (wide) or
ad-30-seconds-tall.mp4. With "drumline" it reads music-drumline.wav instead and
adds -drumline to the name. Nobody speaks in it and every word is on screen, so there
is no caption file.
"""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "lib"))
from join_ad import join

NAMES = {"wide": "ad-30-seconds", "tall": "ad-30-seconds-tall"}
TUNES = {"": "", "drumline": "-drumline"}


def main(build: Path, shape: str, tune: str) -> None:
    join(
        build / f"frames-{shape}",
        build / f"music{TUNES[tune]}.wav",
        build / f"{NAMES[shape]}{TUNES[tune]}.mp4",
    )


if __name__ == "__main__":
    if len(sys.argv) not in (3, 4) or sys.argv[2] not in NAMES:
        sys.exit(__doc__)
    chosen = sys.argv[3] if len(sys.argv) == 4 else ""
    if chosen not in TUNES:
        sys.exit(__doc__)
    main(Path(sys.argv[1]), sys.argv[2], chosen)
