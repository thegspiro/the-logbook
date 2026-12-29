"""Join the ad's frames and music into the finished videos.

Usage: python finish.py <build-dir> wide|tall

Reads frames-<format>/ and music.wav; writes ad-60-seconds.mp4 (wide) or
ad-60-seconds-tall.mp4. Nobody speaks in it and every word is on screen, so there
is no caption file.
"""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "lib"))
from join_ad import join

NAMES = {"wide": "ad-60-seconds.mp4", "tall": "ad-60-seconds-tall.mp4"}

if __name__ == "__main__":
    if len(sys.argv) != 3 or sys.argv[2] not in NAMES:
        sys.exit(__doc__)
    folder, shape = Path(sys.argv[1]), sys.argv[2]
    join(folder / f"frames-{shape}", folder / "music.wav", folder / NAMES[shape])
