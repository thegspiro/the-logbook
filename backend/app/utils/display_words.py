"""Stored codes as the words the screens show."""

from typing import Optional

# Mirrors ACRONYMS in the frontend's utils/displayValue.ts, so an exported
# file and the page it came from read the same.
_ACRONYMS = {"ada", "hvac", "id", "ppe", "nfpa", "osha", "ems", "scba"}


def enum_label(value: Optional[str]) -> str:
    """``"out_of_service"`` as ``"Out Of Service"``; blank for nothing."""
    return " ".join(
        word.upper() if word.lower() in _ACRONYMS else word[:1].upper() + word[1:]
        for word in str(value or "").replace("_", " ").split()
    )
