"""The hard release of a final "d" is turned down, and nothing else is."""

from __future__ import annotations

import importlib.util
from pathlib import Path
from types import SimpleNamespace

import pytest

np = pytest.importorskip("numpy")

_SPEC = importlib.util.spec_from_file_location(
    "soften", Path(__file__).resolve().parent.parent / "lib" / "soften.py"
)
assert _SPEC
assert _SPEC.loader
soften = importlib.util.module_from_spec(_SPEC)
_SPEC.loader.exec_module(soften)

RATE = 24000


def tone(seconds, start, stop=None):
    """A 200 Hz tone whose level runs from `start` to `stop` dB."""
    n = int(seconds * RATE)
    db = np.linspace(start, start if stop is None else stop, n)
    return (np.sin(2 * np.pi * 200 * np.arange(n) / RATE) * 10 ** (db / 20)).astype(
        "f4"
    )


def token(text, phonemes, end):
    return SimpleNamespace(text=text, phonemes=phonemes, end_ts=end)


# A vowel, the closed "d", its pop fading out, then a pause: 0.40 s, 0.46 s.
WORD = np.concatenate([tone(0.4, -10), tone(0.06, -40), tone(0.1, -9, -50)])
PAUSE = np.zeros(int(0.3 * RATE), "f4")
POP = slice(int(0.465 * RATE), int(0.475 * RATE))


def drop_db(before, after, where):
    rms = [np.sqrt((x[where] ** 2).mean()) for x in (before, after)]
    return 20 * np.log10(rms[0] / rms[1])


# Kokoro's word times are out by up to a fifth of a second either way.
@pytest.mark.parametrize("end", [0.4, 0.55, 0.75])
def test_the_pop_is_turned_down_and_the_rest_is_untouched(end):
    audio = np.concatenate([WORD, PAUSE, WORD, PAUSE])
    tokens = [
        token("Unraid", "ˈʌnɹˌAd", end),
        token(",", ",", end),
        token("go", "ɡˌO", 1.4),
        token(".", ".", 1.4),
    ]
    out = soften.soften_final_d(audio, tokens, RATE)

    assert len(out) == len(audio)
    assert out.dtype == audio.dtype
    assert drop_db(audio, out, POP) == pytest.approx(8, abs=1)
    before = slice(0, int(0.45 * RATE))
    after = slice(int(0.57 * RATE), None)
    np.testing.assert_allclose(out[before], audio[before], atol=1e-6)
    np.testing.assert_allclose(out[after], audio[after], atol=1e-6)


@pytest.mark.parametrize(
    "tokens",
    [
        [token("record", "ɹˈɛkəɹd", 0.55), token("keeps", "kˈips", 1.4)],
        [token("asked", "ˈæskt", 0.55), token(".", ".", 0.55)],
        [token("record", "ɹˈɛkəɹd", None), token(".", ".", None)],
        [],
    ],
    ids=["no pause mark", "ends in a t sound", "no time given", "no words"],
)
def test_other_endings_are_left_alone(tokens):
    audio = np.concatenate([WORD, PAUSE])
    np.testing.assert_array_equal(soften.soften_final_d(audio, tokens, RATE), audio)


def test_a_comma_read_straight_through_is_left_alone():
    audio = np.concatenate([WORD[: int(0.4 * RATE)], tone(1.0, -10), PAUSE])
    tokens = [token("card", "kˈɑɹd", 0.4), token(",", ",", 0.4)]
    np.testing.assert_allclose(
        soften.soften_final_d(audio, tokens, RATE), audio, atol=1e-6
    )


def test_a_word_that_ends_the_piece_is_softened():
    audio = np.concatenate([WORD, PAUSE])
    out = soften.soften_final_d(audio, [token("said", "sˈɛd", 0.5)], RATE)
    assert drop_db(audio, out, POP) == pytest.approx(8, abs=1)


def test_a_silent_close_is_not_taken_for_the_pause():
    word = WORD.copy()
    word[int(0.4 * RATE) : int(0.46 * RATE)] = 0
    audio = np.concatenate([word, PAUSE])
    tokens = [token("card", "kˈɑɹd", 0.4), token(".", ".", 0.4)]
    out = soften.soften_final_d(audio, tokens, RATE)
    assert drop_db(audio, out, POP) == pytest.approx(8, abs=1)


def test_a_d_inside_the_word_is_left_alone():
    # "included": the middle "d" opens into a vowel, and the last one is soft.
    audio = np.concatenate(
        [tone(0.3, -10), tone(0.04, -35), tone(0.12, -10), tone(0.04, -20, -50), PAUSE]
    )
    tokens = [token("included", "ɪnklˈudᵻd", 0.5), token(".", ".", 0.5)]
    np.testing.assert_allclose(
        soften.soften_final_d(audio, tokens, RATE), audio, atol=1e-6
    )
