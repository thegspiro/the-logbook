"""Writes a tune as MIDI and has FluidSynth play it: for videos with music.

A video's own music.py says what is played. FluidSynth plays it on the FluidR3
instruments, which are MIT licensed (`apt install fluidsynth fluid-soundfont-gm`),
so a tune written here is the project's own: no license to keep, no one to credit.
"""

from __future__ import annotations

import random
import struct
import subprocess
import sys
import tempfile
import wave
from pathlib import Path

import numpy as np

SOUNDFONT = "/usr/share/sounds/sf2/FluidR3_GM.sf2"
RATE = 48000
TICKS = 480  # per beat
DRUM_CHANNEL = 9
# A band is {name: (General MIDI program, gain, left-right position, reverb 0-127)}.
# A part whose name starts with "drums" is a drum kit.
Band = dict[str, tuple[int, float, float, int]]


class Score:
    """Notes by instrument, placed by bar and beat."""

    def __init__(self, band: Band) -> None:
        self.band = band
        self.notes: dict[str, list] = {name: [] for name in band}
        self.random = random.Random(1871)

    def play(self, part, bar, beat, length, note, velocity) -> None:
        # No player lands exactly on the beat or strikes twice alike.
        at = (bar * 4 + beat) * TICKS + self.random.gauss(0, 4)
        velocity += self.random.gauss(0, 4)
        self.notes[part].append(
            (
                max(0, round(at)),
                max(1, round(length * TICKS)),
                note,
                min(127, max(1, round(velocity))),
            )
        )


def varint(value: int) -> bytes:
    out = [value & 0x7F]
    while value := value >> 7:
        out.append(value & 0x7F | 0x80)
    return bytes(reversed(out))


def midi(score: Score, part: str, bar_seconds: float) -> bytes:
    """One instrument as a standard MIDI file."""
    program, _, _, reverb = score.band[part]
    channel = DRUM_CHANNEL if part.startswith("drums") else 0
    events = []
    for at, length, note, velocity in score.notes[part]:
        events.append((at, 1, bytes((0x90 | channel, note, velocity))))
        events.append((at + length, 0, bytes((0x80 | channel, note, 0))))
    body = b"\x00\xff\x51\x03" + round(bar_seconds / 4 * 1e6).to_bytes(3, "big")
    body += bytes((0, 0xC0 | channel, program, 0, 0xB0 | channel, 91, reverb))
    now = 0
    for at, _, event in sorted(events):
        body += varint(at - now) + event
        now = at
    body += b"\x00\xff\x2f\x00"
    header = b"MThd" + struct.pack(">IHHH", 6, 0, 1, TICKS)
    return header + b"MTrk" + struct.pack(">I", len(body)) + body


def played(data: bytes, soundfont: str, frames: int) -> np.ndarray:
    """What FluidSynth makes of a MIDI file, as stereo floats."""
    with tempfile.TemporaryDirectory() as folder:
        score, sound = Path(folder, "part.mid"), Path(folder, "part.wav")
        score.write_bytes(data)
        run = subprocess.run(
            ["fluidsynth", "-ni", "-q", "-g", "0.5", "-r", str(RATE)]
            + ["-F", str(sound), soundfont, str(score)],
            capture_output=True,
            text=True,
        )
        if run.returncode != 0 or not sound.exists():
            sys.exit(f"fluidsynth failed: {run.stderr[-1000:]}")
        with wave.open(str(sound)) as w:
            pcm = np.frombuffer(w.readframes(w.getnframes()), "<i2").reshape(-1, 2)
    out = np.zeros((frames, 2), np.float32)
    count = min(frames, len(pcm))
    out[:count] = pcm[:count] / 32768
    return out


def mixed(score: Score, bar: float, soundfont: str, frames: int) -> np.ndarray:
    """Every instrument, each at its own level and place."""
    mix = np.zeros((frames, 2), np.float32)
    for part, (_, gain, pan, _) in score.band.items():
        sound = played(midi(score, part, bar), soundfont, frames)
        mix += sound * gain * np.array([1 - max(0, pan), 1 + min(0, pan)], np.float32)
    return mix


def save(mix: np.ndarray, path: Path, fade_out: float) -> None:
    """Fades the end, sets the peak and writes a WAV."""
    fade = round(fade_out * RATE)
    mix[-fade:] *= np.linspace(1, 0, fade, dtype=np.float32)[:, None] ** 1.5
    mix *= 0.7 / max(float(np.abs(mix).max()), 1e-6)
    with wave.open(str(path), "wb") as w:
        w.setnchannels(2)
        w.setsampwidth(2)
        w.setframerate(RATE)
        w.writeframes((mix * 32767).astype("<i2").tobytes())
