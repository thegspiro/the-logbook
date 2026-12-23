"""Write and play the ad's music and its sound effects.

Usage: python music.py <build-dir> [soundfont.sf2]

Reads shots.json for the tempo and the cuts and writes <build-dir>/music.wav. A
lone piano plays The Binder's story on the slow version of the 30-second ad's
drumline tune (../ad-30-seconds/music_drumline.py), which the band then takes up
for the app. Every sound is a recorded instrument, the jokes' included.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE.parents[1] / "lib"), str(HERE.parent / "ad-30-seconds")]
import music_drumline as line
from band import RATE, SOUNDFONT, Score, mixed, save

WOOD_HIGH, WOOD_LOW, TRIANGLE, SHAKER = 76, 77, 81, 70

# See lib/band.py. The story's players, then the drumline's.
BAND = {
    "solo piano": (0, 3.60, 0.0, 70),
    "cello": (42, 1.45, 0.15, 75),
    "plucked": (45, 1.60, -0.2, 50),
    "marimba": (12, 1.30, 0.2, 40),
    "shaking strings": (44, 0.70, 0.0, 70),
    "sad trombone": (57, 0.90, 0.1, 50),
    "steel drums": (114, 1.10, 0.2, 45),
    "ukulele": (24, 1.10, -0.3, 30),
    "sea": (122, 0.35, 0.0, 30),
    "drums jokes": (0, 1.80, 0.0, 45),
    **line.BAND,
}

# The chord under each scene of the story.
STORY = {
    "shelf": "D",
    "hero": "G",
    "class": "Bm",
    "coffee": "A",
    "seat": "Bm",
    "page": "G",
    "notes": "Bm",
    "postcard": "G",
    "party": "A",
}
# One chord a bar, from the logo to the beach.
TUNE = ("D", "G", "Bm", "A", "D", "G", "Bm", "G", "A")


def slowly(score: Score, start: float, beats: int, chord: str, until: float) -> None:
    """The tune at half speed or so, with the chord rolled under it."""
    root, notes = line.CHORDS[chord]
    stretch = beats / 4
    for at, length, note in line.HOOK[chord]:
        if at * stretch < until:
            score.play(
                "solo piano", 0, start + at * stretch, length * stretch, note, 84
            )
    rolled = (root + 12, notes[0], notes[1], notes[2], notes[1], notes[0])
    for n in range(beats):
        if n < until:
            note = rolled[n % len(rolled)]
            score.play("solo piano", 0, start + n, 1.6, note, 58)
    held = min(beats, until)
    score.play("cello", 0, start, held, root + 12, 62)
    score.play("cello", 0, start, held, notes[1], 54)


def joke(score: Score, at: float, *hits: tuple[float, int, int]) -> None:
    for later, note, velocity in hits:
        score.play("drums jokes", 0, at + later, 0.3, note, velocity)


def story(score: Score, shots: list[dict]) -> None:
    """The first half. The offsets are story.js's: what is heard is what is seen."""
    start = {shot["kind"]: shot["beat"] for shot in shots}
    for shot in shots:
        chord = STORY.get(shot["kind"])
        if chord and shot["kind"] not in ("seat", "party"):
            # The coffee stops the music.
            until = 3 if shot["kind"] == "coffee" else shot["beats"]
            slowly(score, shot["beat"], shot["beats"], chord, until)

    joke(score, start["shelf"], (2, TRIANGLE, 96))
    joke(score, start["hero"], (0, line.SPLASH, 76), (0, line.LOW_TOM, 84))
    score.play("timpani", 0, start["hero"], 2, 43, 88)

    # Chalk, chalk, and the oldest joke in drumming.
    joke(
        score,
        start["class"],
        *((1.5, WOOD_LOW, 92), (3, WOOD_LOW, 92), (4.5, WOOD_HIGH, 104)),
        *((5.5, line.SNARE, 100), (5.75, line.LOW_TOM, 104)),
        *((6.25, line.SPLASH, 104), (6.25, line.KICK, 104)),
    )
    joke(
        score,
        start["coffee"],
        *((3.5, line.LOW_TOM, 116), (3.5, line.SPLASH, 112), (3.75, line.KICK, 100)),
        *((5.3, WOOD_HIGH, 84), (6.6, WOOD_LOW, 90)),
    )

    # Under the seat: tiptoes, a torch, hope, and then not.
    for n, note in enumerate((47, 54, 50, 54, 47, 54, 49, 46, 47, 54, 50, 54)):
        score.play("plucked", 0, start["seat"] + n / 2, 0.3, note, 92)
    for note in (59, 62, 66):
        for n in range(4):
            at = start["seat"] + 2.5 + n
            score.play("shaking strings", 0, at, 1, note + 12, 48 + n * 18)
    for later, length, note in ((6.5, 0.5, 54), (7, 0.9, 53)):
        score.play("sad trombone", 0, start["seat"] + later, length, note, 100)

    for later in (1, 2, 3.5, 4.25, 4.75, 5.25):
        joke(score, start["page"], (later, line.HAT, 104), (later + 0.25, SHAKER, 110))
    joke(score, start["page"], (5.6, WOOD_HIGH, 108), (6.1, WOOD_LOW, 108))

    # A note for each note stuck up, a quarter of a beat and a bit apart.
    for n in range(12):
        pitch = 59 + (0, 2, 3, 5, 7, 8, 10, 12, 14, 15, 17, 19)[n]
        score.play("marimba", 0, start["notes"] + 0.26 + n * 0.277, 0.3, pitch, 104)

    joke(score, start["postcard"], (0, line.LOW_TOM, 110), (0, line.TAMBOURINE, 104))
    for later, note in ((0.5, 74), (1, 79), (1.25, 83), (1.5, 86), (2, 83)):
        score.play("steel drums", 0, start["postcard"] + later, 0.5, note, 96)

    # The send-off: held chords, a salute, and the line starting up behind him.
    party = start["party"]
    for later, chord in ((0, "G"), (2, "D"), (4, "A")):
        for note in line.CHORDS[chord][1]:
            score.play("strings", 0, party + later, 2, note, 88 + later * 5)
            score.play("horns", 0, party + later, 2, note - 12, 80 + later * 6)
            score.play("solo piano", 0, party + later, 2, note, 76)
    for note in line.CHORDS["A"][1]:
        score.play("strings", 0, party + 6, 2, note + 12, 112)
        score.play("trumpets", 0, party + 6, 1.9, note, 92)
    joke(score, party, (2, line.SPLASH, 110), (2, WOOD_HIGH, 110), (2.25, 74, 100))
    line.roll(score, (party + 4) // 4, 0)


def beach(score: Score, start: int) -> None:
    """Two bars on the sand."""
    score.play("sea", 0, start, 8, 60, 100)
    for bar, chord in enumerate(("D", "G")):
        root, notes = line.CHORDS[chord]
        at = start + bar * 4
        for beat in (0, 1.5, 2, 3.5):
            for string, note in enumerate(notes):
                score.play("ukulele", 0, at + beat + string * 0.03, 0.5, note, 96)
        for beat in (0, 1.5, 3):
            score.play("bass", 0, at + beat, 0.8, root + 12, 96)
        for later, length, note in line.HOOK[chord]:
            score.play("steel drums", 0, at + later, length, note, 108)
        for n in range(8):
            joke(score, at, (n / 2, SHAKER, 92 if n % 2 else 72))
        joke(score, at, (1, WOOD_HIGH, 84), (3, WOOD_LOW, 84))


def compose(shots: list[dict]) -> Score:
    score = Score(BAND)
    start = {shot["kind"]: shot["beat"] for shot in shots}
    story(score, shots)

    first = start["logo"] // 4
    line.struck(score, first, 0, "D", 0.8)
    for n, chord in enumerate(TUNE):
        bar = first + n
        # Everybody for the logo and the wall, room for the screens between.
        full = n < 2 or n >= 5
        line.rhythm(score, bar, chord)
        line.drumline(score, bar, full)
        line.tune(score, bar, chord, full)
        for note in line.CHORDS[chord][1]:
            score.play("strings", bar, 0, 3.9, note + 12, 72 + n * 4)
        if n % 2 == 0:
            score.play("drums", bar, 0, 1, line.CRASH, 108)
    line.roll(score, first + 1, 3)
    line.roll(score, first + 4, 2)
    line.roll(score, first + len(TUNE) - 1, 2)

    beach(score, start["beach"])
    close = start["close"] // 4
    line.roll(score, close - 1, 3)
    line.struck(score, close, 0, "D", 1)
    for bar, chord in ((close, "D"), (close + 1, "A")):
        line.rhythm(score, bar, chord)
        line.drumline(score, bar, True)
        line.tune(score, bar, chord, True)
    line.roll(score, close + 1, 2)

    # One last hit, and what is left in the dark after it.
    lost = start["lost"]
    line.struck(score, lost // 4, 0, "D", 0.6)
    joke(score, lost, (2, TRIANGLE, 92), (3, WOOD_HIGH, 84), (3.25, WOOD_HIGH, 84))
    for later, note in ((3.5, 50), (4, 54), (4.5, 57), (5, 62)):
        score.play("plucked", 0, lost + later, 0.4, note, 96)
    joke(score, lost, (7.35, WOOD_LOW, 112))
    return score


def main(build: Path, soundfont: str) -> None:
    script = json.loads((HERE / "shots.json").read_text(encoding="utf-8"))
    beat_seconds = 60 / script["bpm"]
    frames = round(script["bars"] * 4 * beat_seconds * RATE)
    shots = script["shots"]
    mix = mixed(compose(shots), beat_seconds * 4, soundfont, frames)
    mix /= max(float(np.abs(mix).max()), 1e-6)
    mix += line.swells(shots, beat_seconds, soundfont, frames)
    # Rounds the loudest hits off, so the whole can be loud without clipping.
    save(np.tanh(mix * 2.5), build / "music.wav", fade_out=0.15)


if __name__ == "__main__":
    if len(sys.argv) not in (2, 3):
        sys.exit(__doc__)
    main(Path(sys.argv[1]), sys.argv[2] if len(sys.argv) == 3 else SOUNDFONT)
