"""Write and play the overview's background music.

Usage: python music.py <build-dir> [soundfont.sf2]

Reads plan.json and writes <build-dir>/music.wav, as long as the video. The tune
is this project's own, so there is no license to keep and no one to credit; see
lib/band.py for what plays it.

The tempo comes from the video: the full band comes in exactly when the logo
does, four bars in, and the last chord is struck so that it rings out as the
picture ends.
"""

import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "lib"))
from band import RATE, SOUNDFONT, Score, mixed, save

OPENING_BARS = 4
RING_OUT = 2.6  # seconds from the last chord to the end of the video
KICK, SNARE, CLAP, HAT, OPEN_HAT = 36, 38, 39, 42, 46
CRASH, TAMBOURINE, SHAKER, LOW_TOM, MID_TOM = 49, 54, 82, 45, 47

# Each instrument is played on its own, so that it can be placed in the mix:
# General MIDI program, gain, left-right position, reverb send (0-127).
BAND = {
    "piano": (0, 0.60, -0.15, 50),
    "strum": (25, 0.60, 0.45, 40),
    "pick": (28, 0.70, -0.50, 45),
    "marimba": (12, 0.80, 0.30, 55),
    "bells": (9, 0.75, 0.10, 80),
    "strings": (48, 0.50, 0.0, 80),
    "bass": (33, 0.62, 0.0, 0),
    "drums": (0, 1.15, 0.0, 25),
}

# D major. Root, then the notes of the chord as played on the guitar.
CHORDS = {
    "D": (38, (50, 57, 62, 66, 69)),
    "A": (33, (52, 57, 61, 64, 69)),
    "Bm": (35, (54, 59, 62, 66, 71)),
    "G": (31, (50, 55, 59, 62, 67)),
    "Em": (40, (52, 55, 59, 64, 67)),
}
VERSE = ("Bm", "G", "D", "A")
CHORUS = ("D", "A", "Bm", "G")
OPENING = ("Bm", "G", "Bm", "G")
LIFT = ("G", "A", "Bm", "A")

# The hook, one bar per chord of the chorus: (beat, length, note).
HOOK = (
    ((0, 0.5, 78), (0.5, 0.5, 81), (1.5, 1, 78), (2.5, 0.5, 76), (3, 1, 74)),
    ((0, 0.5, 76), (0.5, 0.5, 78), (1.5, 1, 76), (2.5, 1.5, 73)),
    ((0, 0.5, 74), (0.5, 0.5, 78), (1.5, 1, 74), (2.5, 0.5, 73), (3, 1, 71)),
    ((0, 0.5, 74), (0.5, 0.5, 76), (1.5, 0.5, 78), (2, 2, 74)),
)


def picked(score: Score, bar: int, chord: str, velocity: int) -> None:
    """Muted guitar, a restless eighth-note figure."""
    notes = CHORDS[chord][1]
    for n, step in enumerate((0, 2, 1, 2, 3, 2, 1, 2)):
        accent = 12 if n % 4 == 0 else 0
        score.play("pick", bar, n / 2, 0.4, notes[step] + 12, velocity + accent)


def strummed(score: Score, bar: int, chord: str, velocity: int) -> None:
    """Acoustic guitar: down, down-up, up-down-up."""
    for beat, down in ((0, 1), (1, 1), (1.5, 0), (2.5, 0), (3, 1), (3.5, 0)):
        notes = CHORDS[chord][1]
        for n, note in enumerate(notes if down else notes[:1:-1]):
            hit = velocity if down else velocity - 14
            score.play("strum", bar, beat + n * 0.018, 0.55, note, hit)


def stabbed(score: Score, bar: int, chord: str, velocity: int) -> None:
    """Piano, pushed ahead of the third beat."""
    root, notes = CHORDS[chord]
    for beat, length in ((0, 1.4), (1.5, 0.9), (2.5, 1.4)):
        for note in notes[2:]:
            score.play("piano", bar, beat, length, note, velocity)
        score.play("piano", bar, beat, length, root + 12, velocity - 6)


def bass(score: Score, bar: int, chord: str, busy: bool) -> None:
    root = CHORDS[chord][0]
    if not busy:
        score.play("bass", bar, 0, 2.3, root, 84)
        score.play("bass", bar, 2.5, 1.3, root, 78)
        return
    for beat, up in ((0, 0), (0.75, 0), (1.5, 0), (2.5, 0), (3, 12), (3.5, 0)):
        score.play("bass", bar, beat, 0.45, root + up, 94 - up)


def beat(score: Score, bar: int, level: int) -> None:
    """Level 1 is a pulse with claps, 2 adds the hats, 3 the whole kit."""

    def hit(note, at, velocity):
        score.play("drums", bar, at, 0.2, note, velocity)

    kicks = {1: (0, 2), 2: (0, 1.5, 2.5), 3: (0, 1, 2, 3)}[level]
    for at in kicks:
        hit(KICK, at, 100)
    for at in (1, 3):
        hit(CLAP, at, 78 + 6 * level)
        if level == 3:
            hit(SNARE, at, 84)
            hit(TAMBOURINE, at, 66)
    for n in range(8):
        if level == 1:
            hit(SHAKER, n / 2, 58 if n % 2 else 42)
        elif level == 3 and n % 2:
            hit(OPEN_HAT, n / 2, 52)
        else:
            hit(HAT, n / 2, 62 if n % 2 else 48)


def fill(score: Score, bar: int) -> None:
    """The last two beats before a new section."""
    for n, note in enumerate((SNARE, SNARE, MID_TOM, MID_TOM, LOW_TOM, LOW_TOM)):
        score.play("drums", bar, 2.5 + n * 0.25, 0.2, note, 66 + n * 7)


def hook(score: Score, bar: int, step: int, part: str, up: int, velocity: int) -> None:
    for at, length, note in HOOK[step]:
        score.play(part, bar, at, length, note + up, velocity)


def held(score: Score, bar: int, chord: str, velocity: int) -> None:
    for note in CHORDS[chord][1][1:4]:
        score.play("strings", bar, 0, 3.95, note + 12, velocity)


def compose(starts: dict[str, int], last_bar: int) -> Score:
    """The whole tune. `starts` gives the bar each scene begins in."""
    score = Score(BAND)

    # The problem: a pulse, unsettled, waiting for the answer.
    for bar in range(OPENING_BARS):
        picked(score, bar, OPENING[bar], 84 + bar * 5)
        score.play("bass", bar, 0, 3.8, CHORDS[OPENING[bar]][0], 88)
        for at in (0, 2) if bar < 2 else (0, 1, 2, 3):
            score.play("drums", bar, at, 0.2, KICK, 84 + bar * 5)
        for at in (1, 3) if bar >= 2 else (3,):
            score.play("drums", bar, at, 0.2, CLAP, 76)
        hook(score, bar, 2 + bar % 2, "marimba", -12, 70 + bar * 4)
        for n in range(4 if bar < 2 else 8):
            score.play(
                "drums", bar, n * (1 if bar < 2 else 0.5), 0.2, HAT, 44 + bar * 6
            )
    fill(score, OPENING_BARS - 1)

    sections = [
        # first bar, chords, energy
        (OPENING_BARS, CHORUS, 3),  # the logo
        (starts["s03"], VERSE, 1),  # one drill night
        (starts["s06"], VERSE, 2),  # the hours count
        (starts["s08"], CHORUS, 2),  # the rest of the department
        (starts["s11"], LIFT, 1),  # when a chief asks
        (starts["s12"], CHORUS, 3),  # your department owns it
        (starts["s14"], CHORUS, 3),  # install it free
    ]
    for n, (first, chords, energy) in enumerate(sections):
        end = sections[n + 1][0] if n + 1 < len(sections) else last_bar
        score.play("drums", first, 0, 1, CRASH, 92 if energy == 3 else 60)
        for bar in range(first, end):
            step = (bar - first) % 4
            chord = chords[step]
            beat(score, bar, energy)
            bass(score, bar, chord, busy=energy == 3)
            if energy < 3:
                picked(score, bar, chord, 66)
            if energy > 1:
                strummed(score, bar, chord, 58 + 8 * energy)
            if energy == 3:
                stabbed(score, bar, chord, 82)
                held(score, bar, chord, 62)
                hook(score, bar, step, "bells", 0, 74)
                hook(score, bar, step, "marimba", -12, 78)
            elif chords is CHORUS:
                hook(score, bar, step, "marimba", -12, 66)
            elif chords is LIFT:
                held(score, bar, chord, 48 + 3 * (bar - first))
        if n + 1 < len(sections):
            fill(score, end - 1)

    # One struck chord, left to ring.
    root, notes = CHORDS["D"]
    for note in notes:
        score.play("strum", last_bar, 0, 6, note, 92)
        score.play("piano", last_bar, 0, 6, note, 90)
        score.play("strings", last_bar, 0, 3, note + 12, 60)
    score.play("piano", last_bar, 0, 6, root, 88)
    score.play("bass", last_bar, 0, 5, root, 98)
    score.play("bells", last_bar, 0, 4, 86, 78)
    for drum in (KICK, CRASH, CLAP):
        score.play("drums", last_bar, 0, 1, drum, 100)
    return score


def tempo(plan: dict) -> tuple[float, dict[str, int], int]:
    """Seconds per bar, the bar each scene starts in, and the last chord's bar."""
    begins = {}
    for scene in plan["scenes"]:
        begins.setdefault(scene["id"], scene["start"])
    bar = begins["s02"] / OPENING_BARS
    starts = {name: round(at / bar) for name, at in begins.items()}
    return bar, starts, int((plan["duration"] - RING_OUT) / bar)


def main(build: Path, soundfont: str) -> None:
    plan = json.loads((build / "plan.json").read_text(encoding="utf-8"))
    frames = round(plan["duration"] * RATE)
    bar, starts, last_bar = tempo(plan)
    mix = mixed(compose(starts, last_bar), bar, soundfont, frames)
    # The picture fades out at the end, and the last chord with it.
    save(mix, build / "music.wav", fade_out=1.2)
    print(f"{240 / bar:.1f} bpm, last chord at {last_bar * bar:.1f} s")


if __name__ == "__main__":
    if len(sys.argv) not in (2, 3):
        sys.exit(__doc__)
    main(Path(sys.argv[1]), sys.argv[2] if len(sys.argv) == 3 else SOUNDFONT)
