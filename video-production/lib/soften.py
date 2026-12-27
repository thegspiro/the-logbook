"""Turn down the pop Kokoro makes when a word ends in "d" before a pause.

The voice closes on the "d", goes silent for a moment and then releases it
almost as loud as the vowel before, which is heard as a hard, cut-off ending.
Respelling the "d" changes the word ("Unraid" was heard as "OnRadar"), so the
release is lowered in the audio and eased back to full as it fades. Nothing is
cut or moved, so a line keeps its length.
"""

from __future__ import annotations

from collections.abc import Iterable
from typing import Any

import numpy as np

STEP_S = 0.005
CUT_DB = 9.0  # chosen by ear over 0 and 16 dB
EASE_S = 0.09
PAUSE_MARKS = set(".,;:!?…—\"')”")

QUIET_DB = -42.0  # below the loudest moment of the piece
PAUSE_S = 0.1  # longer than the voice stays closed on a "d"
# Kokoro's word times are only good to about a fifth of a second, so they say
# where to look and the levels say where the pop is.
SEARCH_S = 0.3
POP_RISE_DB = 8.0
POP_RISE_S = 0.04
POP_AUDIBLE_DB = -36.0
POP_FALL_DB = 5.0
POP_FALL_S = 0.03
POP_NEAREST_S = 0.03
POP_FARTHEST_S = 0.19


def _steps(seconds: float) -> int:
    return round(seconds / STEP_S)


def _levels(audio: np.ndarray, rate: int) -> np.ndarray:
    size = int(rate * STEP_S)
    frames = audio[: len(audio) // size * size].reshape(-1, size)
    db = 20 * np.log10(np.sqrt((frames.astype("f8") ** 2).mean(axis=1)) + 1e-6)
    return db - db.max() if len(db) else db


def final_d_ends(tokens: Iterable[Any]) -> list[float]:
    """When each word that ends in "d" before a pause mark is over, in seconds."""
    tokens = list(tokens)
    ends = []
    for i, token in enumerate(tokens):
        following = tokens[i + 1].text if i + 1 < len(tokens) else "."
        if (
            (token.phonemes or "").endswith("d")
            and token.end_ts is not None
            and following[:1] in PAUSE_MARKS
        ):
            ends.append(token.end_ts)
    return ends


def _find_pop(db: np.ndarray, end: float) -> int | None:
    """The step at which the "d" nearest `end` is released, if it pops."""
    quiet = db < QUIET_DB
    run = _steps(PAUSE_S)
    first = max(0, _steps(end - STEP_S * 10))
    last = min(len(db), _steps(end + SEARCH_S))
    # A mark the voice reads straight through has no pause and no pop.
    fade = next(
        (i for i in range(first, last) if quiet[i : i + run].all()),
        None,
    )
    if fade is None:
        return None
    limit = max(0, fade - _steps(SEARCH_S))
    while fade > limit and quiet[fade]:
        fade -= 1
    # Averaged over 15 ms, longer than one beat of the voice, so that the
    # beats inside a vowel do not read as pops.
    even = 10 * np.log10(np.convolve(10 ** (db / 10), np.ones(3) / 3, "same"))
    nearest = fade - _steps(POP_NEAREST_S)
    farthest = max(0, fade - _steps(POP_FARTHEST_S))
    for low in range(nearest, farthest - 1, -1):
        rise = even[low : low + _steps(POP_RISE_S) + 1]
        peak = low + int(np.argmax(rise))
        if even[peak] < POP_AUDIBLE_DB or even[peak] - even[low] < POP_RISE_DB:
            continue
        # A pop dies away at once. A rise that holds is a vowel, so the word
        # has no pop: "included" ends softly after its middle "d".
        after = min(peak + _steps(POP_FALL_S), len(even) - 1)
        if even[peak] - even[after] < POP_FALL_DB:
            return None
        return low + int(np.argmax(np.diff(db[low : peak + 1])))
    return None


def soften_final_d(audio: np.ndarray, tokens: Iterable[Any], rate: int) -> np.ndarray:
    ends = final_d_ends(tokens)
    if not ends:
        return audio
    db = _levels(audio, rate)
    gain = np.zeros(len(audio))
    for pop in {_find_pop(db, end) for end in ends} - {None}:
        start = pop * int(rate * STEP_S)
        ramp = np.linspace(-CUT_DB, 0, int(EASE_S * rate))[: len(audio) - start]
        gain[start : start + len(ramp)] = ramp
    # Smoothed over 4 ms so the change of level does not click.
    window = np.hanning(int(rate * 0.004) | 1)
    gain = np.convolve(gain, window / window.sum(), "same")
    return (audio * 10 ** (gain / 20)).astype(audio.dtype)
