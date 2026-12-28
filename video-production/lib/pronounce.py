"""Pronunciations every video shares, for the Kokoro voices.

pronunciations.json maps a word to the phonemes it is said with, in Kokoro's
own phonetic letters, and to a plain-English "soundsLike" for whoever edits it.
Piper reads a different alphabet, so these are never given to a Piper voice.
"""

import json
import re
from pathlib import Path

LIST = Path(__file__).resolve().parent / "pronunciations.json"


def load(path: Path = LIST) -> dict[str, str]:
    entries = json.loads(path.read_text(encoding="utf-8"))
    return {word.lower(): entry["phonemes"] for word, entry in entries.items()}


def _possessive(phonemes: str) -> str:
    """The ending English gives a possessive after this sound."""
    if phonemes[-1] in "szʃʒʧʤ":
        return phonemes + "ᵻz"
    return phonemes + ("s" if phonemes[-1] in "ptkfθ" else "z")


def mark_up(text: str, words: dict[str, str]) -> str:
    """Wrap each listed word as [word](/phonemes/), which Kokoro reads as given."""
    if not words:
        return text
    # Longest first, so a listed phrase wins over a word inside it.
    listed = "|".join(re.escape(w) for w in sorted(words, key=len, reverse=True))

    def spell(m: re.Match[str]) -> str:
        phonemes = words[m[1].lower()]
        return f"[{m[0]}](/{_possessive(phonemes) if m[2] else phonemes}/)"

    return re.sub(rf"(?<!\w)({listed})(['’]s)?(?!\w)", spell, text, flags=re.I)
