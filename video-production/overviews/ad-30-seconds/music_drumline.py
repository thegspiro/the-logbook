"""Write and play the ad's other music: a drumline, piano and horns, no synth.

Usage: python music_drumline.py <build-dir> [soundfont.sf2]

Reads shots.json, as music.py does, and writes <build-dir>/music-drumline.wav.
Every sound is a recorded instrument; the swells into the cuts are cymbals played
backwards. The tune is this project's own; see lib/band.py.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parents[1] / "lib"))
from band import RATE, SOUNDFONT, Score, mixed, save

KICK, STICK, SNARE, CLAP, HAT = 36, 37, 38, 39, 42
LOW_TOM, MID_TOM, HIGH_TOM, CRASH, RIDE_BELL = 41, 45, 48, 49, 53
TAMBOURINE, SPLASH = 54, 55

# See lib/band.py. Two snares, one on each side, make a line rather than a drummer.
BAND = {
    "drums": (0, 1.70, 0.0, 25),
    "drums snare left": (0, 1.20, -0.6, 35),
    "drums snare right": (48, 1.50, 0.6, 45),
    "taiko": (116, 0.70, 0.0, 60),
    "timpani": (47, 1.00, 0.0, 60),
    "bass": (33, 0.75, 0.0, 0),
    "piano": (0, 0.75, -0.2, 35),
    "piano tune": (0, 1.60, 0.1, 40),
    "guitar": (25, 0.45, 0.45, 25),
    "trumpets": (56, 0.80, 0.25, 55),
    "trombones": (57, 0.45, -0.25, 55),
    "horns": (60, 0.60, 0.0, 65),
    "strings": (48, 0.40, 0.0, 75),
    "bells": (9, 0.90, 0.3, 60),
}
CYMBALS = {"drums": (0, 1.0, 0.0, 40)}

# D major. Bass note, then the chord as the piano and the horns hold it.
CHORDS = {
    "D": (38, (57, 62, 66, 69)),
    "G": (31, (59, 62, 67, 71)),
    "Bm": (35, (59, 62, 66, 71)),
    "A": (33, (57, 61, 64, 69)),
}
# One chord a bar from the logo to the claims.
TUNE = ("D", "G", "Bm", "A", "D", "G", "Bm", "A", "G", "A")
# The tune over each chord: (beat, length, note). Mostly steps, so it can be hummed.
HOOK = {
    "D": ((0, 1, 74), (1, 0.5, 76), (1.5, 1, 78), (2.5, 0.5, 76), (3, 1, 74)),
    "G": ((0, 1, 79), (1, 0.5, 78), (1.5, 1, 76), (2.5, 1.5, 74)),
    "Bm": ((0, 1, 78), (1, 0.5, 76), (1.5, 1, 74), (2.5, 0.5, 71), (3, 1, 74)),
    "A": ((0, 1, 76), (1, 0.5, 74), (1.5, 1, 73), (2.5, 1.5, 76)),
}
# A bar of the snare line in sixteenths: accents are what the ear follows.
CADENCE = (1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 1, 0)


def struck(score: Score, bar: int, beat: float, chord: str, length: float) -> None:
    """Everybody at once."""
    root, notes = CHORDS[chord]
    for note in notes:
        score.play("piano", bar, beat, length, note, 112)
        score.play("trombones", bar, beat, length * 0.8, note - 12, 106)
        score.play("trumpets", bar, beat, length * 0.8, note + 12, 104)
        score.play("strings", bar, beat, length, note + 12, 92)
    for note in (root, root + 12):
        score.play("piano", bar, beat, length, note, 116)
    score.play("bass", bar, beat, length, root, 114)
    score.play("timpani", bar, beat, 1, root + 12, 116)
    for note in (38, 45):
        score.play("taiko", bar, beat, 1, note, 120)
    for note in (KICK, CRASH, LOW_TOM):
        score.play("drums", bar, beat, 1, note, 118)
    for side in ("left", "right"):
        score.play(f"drums snare {side}", bar, beat, 0.2, SNARE, 118)


def drumline(score: Score, bar: int, full: bool) -> None:
    """Stomp, stomp, clap under a snare cadence."""
    for at in (0, 0.5, 2, 2.5):
        score.play("drums", bar, at, 0.3, KICK, 116)
        score.play("taiko", bar, at, 0.5, 40, 104)
    for at in (1, 3):
        for note in (CLAP, SNARE):
            score.play("drums", bar, at, 0.2, note, 116)
        score.play("drums", bar, at, 0.2, TAMBOURINE, 96)
    for n, accent in enumerate(CADENCE):
        for side in ("left", "right"):
            level = 108 if accent else (58 if full else 44)
            score.play(f"drums snare {side}", bar, n / 4, 0.1, SNARE, level)
    if full:
        for n in range(4):
            score.play("drums", bar, n + 0.5, 0.2, RIDE_BELL, 78)
    else:
        for n in range(8):
            score.play("drums", bar, n / 2, 0.1, HAT, 72)


def rhythm(score: Score, bar: int, chord: str) -> None:
    """Piano, guitar and bass."""
    root, notes = CHORDS[chord]
    for n in range(8):
        pushed = n in (0, 3, 6)
        for note in notes[:3]:
            score.play("piano", bar, n / 2, 0.4, note, 100 if pushed else 76)
        for string, note in enumerate((*notes, notes[0] + 12)):
            # A strum crosses the strings one after another.
            score.play("guitar", bar, n / 2 + string * 0.02, 0.4, note, 92)
        score.play("bass", bar, n / 2, 0.45, root + (12 if n == 7 else 0), 106)
    for at in (0, 1.5, 3):
        score.play("piano", bar, at, 0.9, root, 104)


def tune(score: Score, bar: int, chord: str, horns: bool) -> None:
    for at, length, note in HOOK[chord]:
        for octave in (0, 12):
            score.play("piano tune", bar, at, length, note + octave, 114)
        score.play("bells", bar, at, length, note + 12, 88)
        if horns:
            score.play("trumpets", bar, at, length * 0.9, note, 112)
            score.play("horns", bar, at, length * 0.9, note - 12, 108)
    if horns:
        for note in CHORDS[chord][1]:
            for at in (0, 1.5, 2.5):
                score.play("trombones", bar, at, 0.4, note - 12, 104)


def roll(score: Score, bar: int, start: float) -> None:
    """The snare line grows, then toms run down into the next bar."""
    count = round((4 - start) * 8)
    for n in range(count):
        # Left and right hands by turns, the way a roll is played.
        side = "left" if n % 2 else "right"
        level = 52 + 66 * n / count
        score.play(f"drums snare {side}", bar, start + n / 8, 0.1, SNARE, level)
    for n, tom in enumerate((HIGH_TOM, MID_TOM, LOW_TOM, LOW_TOM)):
        score.play("drums", bar, 3 + n / 4, 0.2, tom, 116)


def compose(shots: list[dict]) -> Score:
    score = Score(BAND)
    # The problem: one blow for each word, drumsticks counting between them.
    for shot in shots:
        bar, at = divmod(shot["beat"], 4)
        if shot["kind"] == "problem":
            struck(score, bar, at, "Bm" if shot["beat"] % 4 == 0 else "G", 0.45)
            for n in range(1, 2 * shot["beats"]):
                score.play("drums", bar, at + n / 2, 0.1, STICK, 92 + n * 4)
        elif shot["kind"] == "enough":
            struck(score, bar, at, "A", 0.45)
            roll(score, bar, at + 1)

    first = next(s["beat"] for s in shots if s["kind"] == "logo") // 4
    claims = [s for s in shots if s["kind"] == "claim"]
    for n, chord in enumerate(TUNE):
        bar = first + n
        # Horns for the logo, room for the first screens, then everybody.
        full = n < 2 or n >= 6
        rhythm(score, bar, chord)
        drumline(score, bar, full)
        tune(score, bar, chord, full)
        for note in CHORDS[chord][1]:
            score.play("strings", bar, 0, 3.9, note + 12, 70 + n * 4)
        if n % 2 == 0:
            score.play("drums", bar, 0, 1, CRASH, 108)
            score.play("timpani", bar, 0, 1, CHORDS[chord][0] + 12, 104)
    roll(score, first + 1, 3)
    roll(score, first + 5, 2)
    roll(score, first + len(TUNE) - 1, 0)

    # The claims: a blow for each, with room around it.
    for shot, chord in zip(claims, ("Bm", "G", "A")):
        bar, at = divmod(shot["beat"], 4)
        struck(score, bar, at, chord, 1.8)
    roll(score, claims[-1]["beat"] // 4, 1)

    # The address: one last bar of the tune, then a chord left to ring.
    last = next(s["beat"] for s in shots if s["kind"] == "close") // 4
    struck(score, last, 0, "D", 1)
    rhythm(score, last, "D")
    drumline(score, last, True)
    tune(score, last, "D", True)
    roll(score, last, 3)
    struck(score, last + 1, 0, "D", 5)
    return score


def backwards(note: int, length: float, soundfont: str) -> np.ndarray:
    """A cymbal played backwards: it swells and stops dead."""
    score = Score(CYMBALS)
    score.play("drums", 0, 0, 4, note, 120)
    frames = round(length * RATE)
    sound = mixed(score, 4.0, soundfont, frames)[::-1]
    sound = sound * np.linspace(0, 1, frames, dtype=np.float32)[:, None]
    return sound / max(float(np.abs(sound).max()), 1e-6)


def swells(
    shots: list[dict], beat_seconds: float, soundfont: str, frames: int
) -> np.ndarray:
    """Into every new screen, and a longer one into the logo and the claims."""
    out = np.zeros((frames, 2), np.float32)
    short = backwards(SPLASH, 0.45, soundfont) * 0.22

    def add(sound: np.ndarray, end: float) -> None:
        stop = round(end * beat_seconds * RATE)
        out[stop - len(sound) : stop] += sound

    for shot in shots:
        if shot["kind"] in ("phone", "screen", "wall"):
            add(short, shot["beat"])
        if shot["kind"] in ("enough", "wall"):
            length = (shot["beats"] - 0.5) * beat_seconds
            crash = backwards(CRASH, length, soundfont) * 0.35
            add(crash, shot["beat"] + shot["beats"])
    return out


def main(build: Path, soundfont: str) -> None:
    script = json.loads((HERE / "shots.json").read_text(encoding="utf-8"))
    beat_seconds = 60 / script["bpm"]
    frames = round(script["bars"] * 4 * beat_seconds * RATE)
    shots = script["shots"]
    mix = mixed(compose(shots), beat_seconds * 4, soundfont, frames)
    mix /= max(float(np.abs(mix).max()), 1e-6)
    mix += swells(shots, beat_seconds, soundfont, frames)
    # Rounds the loudest hits off, so the whole can be loud without clipping.
    save(np.tanh(mix * 2.0), build / "music-drumline.wav", fade_out=0.8)


if __name__ == "__main__":
    if len(sys.argv) not in (2, 3):
        sys.exit(__doc__)
    main(Path(sys.argv[1]), sys.argv[2] if len(sys.argv) == 3 else SOUNDFONT)
