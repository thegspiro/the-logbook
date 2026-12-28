"""How the shared pronunciation list is applied to a narrated line."""

from __future__ import annotations

import importlib.util
from pathlib import Path

import pytest

_SPEC = importlib.util.spec_from_file_location(
    "pronounce", Path(__file__).resolve().parent.parent / "lib" / "pronounce.py"
)
assert _SPEC
assert _SPEC.loader
pronounce = importlib.util.module_from_spec(_SPEC)
_SPEC.loader.exec_module(pronounce)

WORDS = {"reyes": "ɹˈAəs", "nadia": "nˈɑdiə", "mark": "mˈɑɹk"}


@pytest.mark.parametrize(
    ("line", "marked"),
    [
        ("Captain Reyes signed.", "Captain [Reyes](/ɹˈAəs/) signed."),
        ("nadia, NADIA", "[nadia](/nˈɑdiə/), [NADIA](/nˈɑdiə/)"),
        # The possessive ending follows the sound before it.
        ("Nadia's shift", "[Nadia's](/nˈɑdiəz/) shift"),
        ("Reyes's shift", "[Reyes's](/ɹˈAəsᵻz/) shift"),
        ("Mark’s shift", "[Mark’s](/mˈɑɹks/) shift"),
        # Only whole words.
        ("Bookmark it, Marks", "Bookmark it, Marks"),
        ("Tap Submit.", "Tap Submit."),
    ],
)
def test_marks_listed_words(line: str, marked: str) -> None:
    assert pronounce.mark_up(line, WORDS) == marked


def test_a_phrase_wins_over_a_word_inside_it() -> None:
    words = {"valley": "vˈæli", "harlow valley": "hˈɑɹlO vˈæli"}
    assert pronounce.mark_up("Harlow Valley", words) == (
        "[Harlow Valley](/hˈɑɹlO vˈæli/)"
    )


def test_an_empty_list_changes_nothing() -> None:
    assert pronounce.mark_up("Captain Reyes", {}) == "Captain Reyes"


def test_the_shared_list_uses_only_letters_the_voice_knows() -> None:
    """A letter outside this set is dropped by Kokoro without a warning."""
    known = set("AIOWYbdfhijklmnpstuvwzæðŋɑɔəɛɜɡɪɹʃʊʌʒʤʧˈˌθᵊᵻTɾ ")
    for word, phonemes in pronounce.load().items():
        assert phonemes, word
        assert set(phonemes) <= known, word
