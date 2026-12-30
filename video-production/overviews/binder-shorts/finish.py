"""Join a short's frames and music into the finished video.

Usage: python finish.py <build-dir>

Reads frames-tall/ and music.wav and writes <build-dir>/<build-dir's name>.mp4.
Nobody speaks in it and every word is on screen, so there is no caption file.
"""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "lib"))
from join_ad import join

if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    folder = Path(sys.argv[1]).resolve()
    join(folder / "frames-tall", folder / "music.wav", folder / f"{folder.name}.mp4")
