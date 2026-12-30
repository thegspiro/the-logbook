"""Write and play a short's music and its sound effects.

Usage: python music_shorts.py <short> <build-dir> [soundfont.sf2]

Reads <short>/shots.json for the tempo and the cuts and writes <build-dir>/music.wav.
Plucked strings and a few props carry the joke, then the 30-second ad's drumline
(../ad-30-seconds/music_drumline.py) takes over for the app. The band and the props
are the 60-second ad's (../ad-60-seconds/music.py). Every sound is a recorded
instrument.
"""

from __future__ import annotations

import json
import sys
from collections.abc import Callable
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
# The 60-second ad first: the 30-second one has a music.py too, for its other tune.
sys.path[:0] = [
    str(HERE.parents[1] / "lib"),
    str(HERE.parent / "ad-60-seconds"),
    str(HERE.parent / "ad-30-seconds"),
]
import music as sixty
import music_drumline as line
from band import RATE, SOUNDFONT, Score, mixed, save

joke = sixty.joke
WOOD_HIGH, WOOD_LOW = sixty.WOOD_HIGH, sixty.WOOD_LOW
TRIANGLE, SHAKER = sixty.TRIANGLE, sixty.SHAKER
SCALE = (62, 64, 66, 67, 69, 71, 73, 74, 76, 78, 79, 81, 83, 85, 86, 88)

BAND = {
    **sixty.BAND,
    "whistle": (78, 0.90, 0.2, 60),
    "telephone": (9, 0.80, -0.3, 40),
}


def tiptoe(score: Score, start: float, beats: float, chord: str) -> None:
    """Plucked strings under a scene: bass on the beat, the chord off it."""
    root, notes = line.CHORDS[chord]
    for n in range(int(beats)):
        low = root + 12 if n % 2 == 0 else notes[0] - 5
        score.play("plucked", 0, start + n, 0.4, low, 100)
        for note in notes[1:3]:
            score.play("plucked", 0, start + n + 0.5, 0.25, note, 76)


def phrase(score: Score, part: str, start: float, notes, velocity: int = 98) -> None:
    """Notes of one instrument, each (beats later, length, note)."""
    for later, length, note in notes:
        score.play(part, 0, start + later, length, note, velocity)


def wah(score: Score, start: float) -> None:
    """Two falling notes on a trombone: it did not go well."""
    phrase(score, "sad trombone", start, ((0, 0.5, 54), (0.5, 1.3, 53)), 100)


def slam(score: Score, at: float) -> None:
    joke(score, at, (0, line.LOW_TOM, 116), (0, line.KICK, 108))


def hours(score: Score) -> None:
    tiptoe(score, 0, 6, "D")
    joke(score, 0, *((at, WOOD_LOW, 112) for at in (0.6, 1.6, 2.6)))
    # Pages, faster and faster.
    for n in range(34):
        at = 6 + 8 * (1 - (1 - n / 34) ** 0.62)
        joke(score, at, (0, SHAKER, 112), (0.05, line.HAT, 92))
        score.play("marimba", 0, at, 0.2, SCALE[n % len(SCALE)], 80 + n)
    tiptoe(score, 14, 2, "A")
    wah(score, 15)


def driver(score: Score) -> None:
    tiptoe(score, 0, 6, "Bm")
    # The phone, buzzing on the table.
    for at in (0, 1.6, 3.2):
        for n in range(7):
            score.play("marimba", 0, at + n / 12, 0.06, 45, 116)
    tiptoe(score, 6, 9, "G")
    for n in range(15):
        at = 6 + n * 9 / 16.5
        score.play("marimba", 0, at, 0.2, SCALE[n], 112)
        joke(score, at, (0, WOOD_HIGH, 80))
    wah(score, 15.5)


def linda(score: Score) -> None:
    tiptoe(score, 0, 6, "Bm")
    joke(score, 0, (0.1, TRIANGLE, 100), (1.7, TRIANGLE, 70), (3.3, TRIANGLE, 48))
    # The list comes out: a page, then one eye down the names, and the smudge.
    joke(score, 6, (0, line.HAT, 110), (0.12, SHAKER, 118))
    tiptoe(score, 6, 6, "G")
    for n in range(4):
        score.play("marimba", 0, 8 + n * 0.75, 0.2, SCALE[4 + n * 2], 104)
    wah(score, 12)
    tiptoe(score, 14, 4, "Bm")
    joke(score, 14.5, (0, WOOD_HIGH, 116))
    tiptoe(score, 18, 8, "A")
    for n, note in enumerate((57, 61, 64, 69)):
        score.play("plucked", 0, 18.7 + n / 12, 0.3, note, 112)
    score.play("sea", 0, 26, 6, 60, 100)
    for at in (26, 28, 30):
        for n in range(9):
            score.play("telephone", 0, at + n / 8, 0.1, 88 if n % 2 else 91, 84)
    for at in (26, 27.5, 28):
        for string, note in enumerate(line.CHORDS["D"][1]):
            score.play("ukulele", 0, at + string * 0.03, 0.5, note, 104)
    phrase(score, "steel drums", 26, ((0, 0.5, 74), (0.5, 0.5, 78), (1, 1, 81)), 108)


def sheet(score: Score) -> None:
    tiptoe(score, 0, 6, "Bm")
    clicks = (0.5, 1.5, 2.25, 2.75, 3.25, 4.5)
    joke(score, 0, *((at, WOOD_HIGH, 120) for at in clicks))
    # Each month a page turns and the cello sinks a step.
    for at, note in ((6, 50), (8.5, 49), (11, 47), (13.5, 45)):
        joke(score, at, (0, line.HAT, 110), (0.12, SHAKER, 118))
        score.play("cello", 0, at, 2.3, note, 96)
        score.play("plucked", 0, at + 0.5, 0.4, note + 12, 104)
        joke(score, at, (1.25, WOOD_LOW, 100))
    phrase(
        score,
        "whistle",
        16.9,
        ((0, 0.35, 81), (0.4, 0.35, 78), (0.8, 0.3, 79), (1.1, 0.9, 76)),
        104,
    )


def catch(score: Score) -> None:
    tiptoe(score, 0, 6, "D")
    line.struck(score, 1, 2, "G", 1.2)
    # Nobody believes it.
    joke(score, 8.5, (0, WOOD_HIGH, 84), (1, WOOD_HIGH, 84), (2, WOOD_LOW, 92))
    for note in (59, 62, 66):
        for n in range(6):
            score.play("shaking strings", 0, 12 + n, 1, note, 60 + n * 10)
    phrase(score, "cello", 12.3, ((0, 0.7, 47), (0.7, 1.4, 46)), 104)


def budget(score: Score) -> None:
    tiptoe(score, 0, 6, "D")
    for at in (4.5, 5):
        joke(score, at, (0, WOOD_LOW, 78))
    tiptoe(score, 6, 9, "Bm")
    for at in (1.4, 4, 6.6):
        for n, note in enumerate((78, 74, 71, 66, 62, 59)):
            score.play("marimba", 0, 6 + at + n / 12, 0.1, note, 116)
        slam(score, 6 + at + 0.75)
    phrase(score, "steel drums", 15, ((0, 0.4, 74), (0.5, 0.4, 78), (1, 0.8, 81)), 90)
    joke(score, 16.2, (0, TRIANGLE, 104))


def school(score: Score) -> None:
    phrase(
        score,
        "telephone",
        0,
        ((0, 0.5, 74), (0.5, 0.5, 78), (1, 0.5, 81), (1.5, 0.5, 78), (2, 0.5, 79))
        + ((2.5, 0.5, 83), (3, 1, 81), (4, 0.5, 79), (4.5, 0.5, 76), (5, 1, 74)),
        104,
    )
    tiptoe(score, 0, 6, "D")
    tiptoe(score, 6, 7, "G")
    for n in range(11):
        at = 6.32 + n * 0.6436
        score.play("marimba", 0, at, 0.2, SCALE[n], 112)
        joke(score, at, (0, WOOD_LOW if n % 2 else WOOD_HIGH, 96))
    slam(score, 13.5)
    joke(score, 13.5, (0, line.SPLASH, 104))
    for at in (15, 16, 16.5):
        for string, note in enumerate(line.CHORDS["G"][1]):
            score.play("ukulele", 0, at + string * 0.03, 0.5, note, 108)
    joke(score, 16.6, (0, line.TAMBOURINE, 100))
    phrase(score, "steel drums", 15, ((1.6, 0.4, 79), (2, 0.4, 83), (2.4, 0.6, 86)))


def alarms(score: Score) -> None:
    # The chirp every firehouse knows, on a triangle and a bell.
    for at in (0, 2, 4):
        joke(score, at, (0, TRIANGLE, 112))
        score.play("telephone", 0, at, 0.12, 103, 120)
    phrase(score, "cello", 0.5, ((0, 1, 50), (2, 1, 49), (4, 1, 47)), 80)
    for n in range(23):
        joke(score, 6 + n * 0.2, (0, line.STICK, 88 + n))
        score.play("marimba", 0, 6 + n * 0.2, 0.1, SCALE[n * 15 // 22], 84)
    # He loses his place, and starts again.
    phrase(score, "sad trombone", 10.7, ((0, 0.6, 47),), 108)
    for n in range(33):
        joke(score, 11.6 + n / 10, (0, line.STICK, 96))
    joke(score, 16.5, *((n / 5, WOOD_HIGH, 84) for n in range(5)))
    slam(score, 17.75)


SETUPS: dict[str, Callable[[Score], None]] = {
    "binder-1-hours": hours,
    "binder-2-driver": driver,
    "binder-3-coat": linda,
    "binder-4-sheet": sheet,
    "binder-5-catch": catch,
    "binder-6-budget": budget,
    "binder-7-school": school,
    "binder-8-alarms": alarms,
}


def band(score: Score, first: int, chords: tuple[str, ...], quiet: range) -> None:
    """The drumline and the tune, a chord a bar; the horns sit out `quiet` bars."""
    for n, chord in enumerate(chords):
        bar = first + n
        full = n not in quiet
        line.rhythm(score, bar, chord)
        line.drumline(score, bar, full)
        line.tune(score, bar, chord, full)
        for note in line.CHORDS[chord][1]:
            score.play("strings", bar, 0, 3.9, note + 12, 76 + n * 6)
        if n % 2 == 0:
            score.play("drums", bar, 0, 1, line.CRASH, 108)


def address(score: Score, bar: int) -> None:
    """One last bar of the tune, then a chord left to ring."""
    line.struck(score, bar, 0, "D", 1)
    band(score, bar, ("D",), range(0))
    line.roll(score, bar, 3)
    line.struck(score, bar + 1, 0, "D", 3.6)


def short(name: str, shots: list[dict]) -> Score:
    score = Score(BAND)
    app = next(s["beat"] for s in shots if s["kind"] in ("phone", "screen", "claim"))
    if name == "binder-5-catch":  # its first claim is part of the joke
        app = next(s["beat"] for s in shots if s.get("behind"))
    close = shots[-1]["beat"] // 4
    SETUPS[name](score)
    line.roll(score, app // 4 - 1, 2)
    line.struck(score, app // 4, 0, "D", 0.8)
    band(score, app // 4, ("D", "G", "Bm", "A"), range(1, 3))
    for shot in shots:
        if shot["kind"] == "claim" and shot["beat"] > app:
            line.struck(
                score, shot["beat"] // 4, 0, "G" if shot["beat"] % 8 else "Bm", 1
            )
    line.roll(score, close - 1, 2)
    address(score, close)
    return score


def cut(shots: list[dict]) -> Score:
    """The 60-second ad's sounds, for the scenes the 30-second cut keeps."""
    score = Score(BAND)
    start = {shot["kind"]: shot["beat"] for shot in shots}
    sixty.slowly(score, start["shelf"], 6, "D", 6)
    joke(score, start["shelf"], (2, TRIANGLE, 96))
    sixty.slowly(score, start["hero"], 4, "G", 4)
    joke(score, start["hero"], (0, line.SPLASH, 76), (0, line.LOW_TOM, 84))
    score.play("timpani", 0, start["hero"], 2, 43, 88)
    # The coffee stops the music.
    sixty.slowly(score, start["coffee"], 6, "A", 3)
    joke(
        score,
        start["coffee"],
        *((3.5, line.LOW_TOM, 116), (3.5, line.SPLASH, 112), (3.75, line.KICK, 100)),
        (5.3, WOOD_HIGH, 84),
    )
    sixty.slowly(score, start["page"], 6, "G", 5)
    for later in (1, 2, 3.5, 4.25, 4.75, 5.25):
        joke(score, start["page"], (later, line.HAT, 104), (later + 0.25, SHAKER, 110))
    joke(score, start["page"], (5.6, WOOD_HIGH, 108))
    party = start["party"]
    for later, chord in ((0, "G"), (2, "D"), (4, "A")):
        for note in line.CHORDS[chord][1]:
            score.play("strings", 0, party + later, 2, note, 88 + later * 5)
            score.play("horns", 0, party + later, 2, note - 12, 80 + later * 6)
            score.play("solo piano", 0, party + later, 2, note, 76)
    joke(score, party, (2, line.SPLASH, 110), (2, WOOD_HIGH, 110))
    logo = start["logo"] // 4
    line.roll(score, logo - 1, 0)

    line.struck(score, logo, 0, "D", 0.8)
    band(score, logo, ("D", "G", "Bm", "G", "A"), range(1, 3))
    line.roll(score, logo + 2, 2)
    line.roll(score, start["beach"] // 4 - 1, 2)
    sixty.beach(score, start["beach"])
    line.roll(score, start["close"] // 4 - 1, 3)
    address(score, start["close"] // 4)
    return score


def main(name: str, build: Path, soundfont: str) -> None:
    script = json.loads((HERE / name / "shots.json").read_text(encoding="utf-8"))
    beat_seconds = 60 / script["bpm"]
    frames = round(script["bars"] * 4 * beat_seconds * RATE)
    shots = script["shots"]
    score = short(name, shots) if name in SETUPS else cut(shots)
    mix = mixed(score, beat_seconds * 4, soundfont, frames)
    mix /= max(float(np.abs(mix).max()), 1e-6)
    mix += line.swells(shots, beat_seconds, soundfont, frames)
    # Rounds the loudest hits off, so the whole can be loud without clipping.
    save(np.tanh(mix * 2.5), build / "music.wav", fade_out=0.5)


if __name__ == "__main__":
    if len(sys.argv) not in (3, 4):
        sys.exit(__doc__)
    main(
        sys.argv[1].rstrip("/"),
        Path(sys.argv[2]),
        sys.argv[3] if len(sys.argv) == 4 else SOUNDFONT,
    )
