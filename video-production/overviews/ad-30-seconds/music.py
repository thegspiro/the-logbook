"""Write and play the ad's music, and the whooshes and hits that go with its cuts.

Usage: python music.py <build-dir> [soundfont.sf2]

Reads shots.json for the tempo and the cuts and writes <build-dir>/music.wav. The
tune and the sound effects are this project's own; see lib/band.py.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parents[1] / "lib"))
from band import RATE, SOUNDFONT, Score, mixed, save

KICK, SNARE, CLAP, HAT, OPEN_HAT = 36, 40, 39, 42, 46
CRASH, CHINA, LOW_TOM, MID_TOM, HIGH_TOM = 49, 52, 41, 45, 48

# See lib/band.py. The two guitars play the same part, one on each side; no two
# takes land alike, which is what makes them sound wide.
BAND = {
    "drums": (16, 1.30, 0.0, 30),
    "taiko": (116, 0.75, 0.0, 60),
    "bass": (34, 0.85, 0.0, 0),
    "guitar left": (30, 0.40, -0.85, 25),
    "guitar right": (29, 0.42, 0.85, 25),
    "brass": (61, 0.70, 0.15, 60),
    "lead": (81, 0.34, -0.10, 55),
    "strings": (48, 0.60, 0.0, 80),
    "orchestra": (55, 0.55, 0.0, 70),
    "piano": (0, 0.60, 0.0, 50),
}

# D major, started from B minor. Bass note, power chord, full chord.
CHORDS = {
    "Bm": (35, (47, 54, 59), (59, 62, 66, 71)),
    "G": (31, (43, 50, 55), (59, 62, 67, 71)),
    "D": (38, (50, 57, 62), (57, 62, 66, 69)),
    "A": (33, (45, 52, 57), (57, 61, 64, 69)),
}
# One chord a bar from the logo to the claims.
TUNE = ("D", "A", "Bm", "G", "D", "A", "Bm", "G", "D", "A")
# The hook over each chord: (beat, length, note).
HOOK = {
    "D": ((0, 0.75, 74), (0.75, 0.75, 78), (1.5, 0.5, 81), (2.5, 0.5, 78), (3, 1, 76)),
    "A": ((0, 0.75, 76), (0.75, 0.75, 73), (1.5, 0.5, 76), (2.5, 1.5, 69)),
    "Bm": ((0, 0.75, 74), (0.75, 0.75, 78), (1.5, 0.5, 83), (2.5, 0.5, 81), (3, 1, 78)),
    "G": ((0, 0.75, 79), (0.75, 0.75, 78), (1.5, 0.5, 74), (2.5, 1.5, 76)),
}


def struck(score: Score, bar: int, beat: float, chord: str, length: float) -> None:
    """Everybody at once."""
    root, power, full = CHORDS[chord]
    for note in power:
        score.play("guitar left", bar, beat, length, note, 112)
        score.play("guitar right", bar, beat, length, note, 112)
    for note in full:
        score.play("brass", bar, beat, length * 0.8, note, 108)
        score.play("strings", bar, beat, length, note + 12, 90)
        score.play("piano", bar, beat, length, note, 104)
    score.play("bass", bar, beat, length, root, 112)
    score.play("orchestra", bar, beat, 0.5, root + 24, 104)
    for note in (38, 45):
        score.play("taiko", bar, beat, 1, note, 118)
    for note in (KICK, CRASH, SNARE):
        score.play("drums", bar, beat, 1, note, 116)


def riff(score: Score, bar: int, chord: str) -> None:
    """Guitars and bass: driving eighths that push into the third beat."""
    root, power, _ = CHORDS[chord]
    for n in range(8):
        open_string = n in (0, 3, 6)
        for part in ("guitar left", "guitar right"):
            for note in power if open_string else power[:2]:
                length = 0.48 if open_string else 0.2
                score.play(part, bar, n / 2, length, note, 104 if open_string else 80)
        score.play("bass", bar, n / 2, 0.45, root + (12 if n == 7 else 0), 104)


def beat(score: Score, bar: int) -> None:
    for at in (0, 1, 1.5, 2, 3):
        score.play("drums", bar, at, 0.2, KICK, 116 if at != 1.5 else 96)
    for at in (1, 3):
        score.play("drums", bar, at, 0.2, SNARE, 112)
        score.play("drums", bar, at, 0.2, CLAP, 110)
        score.play("taiko", bar, at, 0.5, 50, 88)
    for n in range(8):
        score.play("drums", bar, n / 2, 0.2, OPEN_HAT if n % 2 else HAT, 74)


def roll(score: Score, bar: int, start: float) -> None:
    """Snare sixteenths that grow, then toms down into the next bar."""
    count = round((4 - start) * 4)
    for n in range(count):
        score.play("drums", bar, start + n / 4, 0.1, SNARE, 60 + 55 * n / count)
        if n >= count - 4:
            tom = (HIGH_TOM, MID_TOM, LOW_TOM, LOW_TOM)[n - count + 4]
            score.play("drums", bar, start + n / 4, 0.2, tom, 116)


def compose(shots: list[dict]) -> Score:
    score = Score(BAND)
    # The problem: one blow for each word, a clock ticking between them.
    for shot in shots:
        bar, at = divmod(shot["beat"], 4)
        if shot["kind"] == "problem":
            struck(score, bar, at, "Bm" if shot["beat"] % 4 == 0 else "G", 0.45)
            for n in range(1, 8):
                score.play("drums", bar, at + n / 4, 0.1, HAT, 60 + n * 3)
        elif shot["kind"] == "enough":
            struck(score, bar, at, "Bm", 0.4)

    first = next(s["beat"] for s in shots if s["kind"] == "logo") // 4
    claims = [s for s in shots if s["kind"] == "claim"]
    for n, chord in enumerate(TUNE):
        bar = first + n
        riff(score, bar, chord)
        beat(score, bar)
        for at, length, note in HOOK[chord]:
            score.play("lead", bar, at, length, note, 100)
            if n < 2 or n >= 6:
                score.play("brass", bar, at, length, note - 12, 104)
        for note in CHORDS[chord][2]:
            score.play("strings", bar, 0, 3.9, note + 12, 74 + n * 3)
        score.play("drums", bar, 0, 1, CRASH if n % 2 == 0 else CHINA, 100)
    roll(score, first + 1, 3)
    roll(score, first + len(TUNE) - 1, 0)

    # The claims: a blow for each, with room around it.
    for shot, chord in zip(claims, ("Bm", "G", "A")):
        bar, at = divmod(shot["beat"], 4)
        struck(score, bar, at, chord, 1.8)
    roll(score, claims[-1]["beat"] // 4, 1)

    # The address: one last bar of the tune, then a chord left to ring.
    last = next(s["beat"] for s in shots if s["kind"] == "close") // 4
    struck(score, last, 0, "D", 1)
    riff(score, last, "D")
    beat(score, last)
    for at, length, note in HOOK["D"]:
        score.play("lead", last, at, length, note, 104)
        score.play("brass", last, at, length, note - 12, 106)
    roll(score, last, 3)
    struck(score, last + 1, 0, "D", 5)
    return score


def swept(length: float, rising: bool, noise: np.random.Generator) -> np.ndarray:
    """Noise through a filter that opens (a riser) or passes by (a whoosh)."""
    count = round(length * RATE)
    block = 1024
    raw = noise.standard_normal((count + 2 * block, 2)).astype(np.float32)
    window = np.hanning(block)[:, None]
    freqs = np.fft.rfftfreq(block, 1 / RATE)[:, None]
    out = np.zeros_like(raw)
    for start in range(0, count + block, block // 2):
        along = min(1.0, start / count)
        shape = along**2 if rising else np.sin(np.pi * along) ** 2
        centre = 300 + (7000 if rising else 3500) * (along if rising else shape)
        band = np.exp(-((np.log2((freqs + 1) / centre)) ** 2) / 0.9)
        piece = np.fft.irfft(
            np.fft.rfft(raw[start : start + block] * window, axis=0) * band,
            block,
            axis=0,
        )
        out[start : start + block] += piece * shape
    out = out[:count]
    return out / max(float(np.abs(out).max()), 1e-6)


def boom() -> np.ndarray:
    """A low drop, felt more than heard."""
    t = np.arange(round(1.6 * RATE)) / RATE
    pitch = 38 + 70 * np.exp(-t * 9)
    wave = np.sin(2 * np.pi * np.cumsum(pitch) / RATE) * np.exp(-t * 3)
    return np.repeat(wave[:, None], 2, axis=1).astype(np.float32)


def effects(shots: list[dict], beat_seconds: float, frames: int) -> np.ndarray:
    out = np.zeros((frames, 2), np.float32)
    noise = np.random.default_rng(1871)

    def add(sound: np.ndarray, at: float, gain: float) -> None:
        start = max(0, round(at * RATE))
        piece = sound[: max(0, frames - start)]
        out[start : start + len(piece)] += piece * gain

    for shot in shots:
        at = shot["beat"] * beat_seconds
        if shot["kind"] in ("problem", "enough", "logo", "claim", "close"):
            add(boom(), at, 0.20)
        if shot["kind"] in ("phone", "screen", "wall"):
            add(swept(0.5, False, noise), at - 0.28, 0.16)
        if shot["kind"] in ("enough", "wall"):
            # Rises for the length of the shot and stops dead on the next.
            length = (shot["beats"] - 0.25) * beat_seconds
            add(swept(length, True, noise), at + 0.12, 0.26)
    return out


def main(build: Path, soundfont: str) -> None:
    script = json.loads((HERE / "shots.json").read_text(encoding="utf-8"))
    beat_seconds = 60 / script["bpm"]
    frames = round(script["bars"] * 4 * beat_seconds * RATE)
    shots = script["shots"]
    mix = mixed(compose(shots), beat_seconds * 4, soundfont, frames)
    mix /= max(float(np.abs(mix).max()), 1e-6)
    mix += effects(shots, beat_seconds, frames)
    # Rounds the loudest hits off, so the whole can be loud without clipping.
    save(np.tanh(mix * 2.6), build / "music.wav", fade_out=0.8)


if __name__ == "__main__":
    if len(sys.argv) not in (2, 3):
        sys.exit(__doc__)
    main(Path(sys.argv[1]), sys.argv[2] if len(sys.argv) == 3 else SOUNDFONT)
