"""The words the training screens use for stored training codes."""

from typing import Optional


def training_type_label(value: object) -> str:
    """A training type as the training screens name it
    (``TRAINING_TYPE_LABELS`` in the frontend's ``constants/enums.ts``).

    Blank for a record with no type.
    """
    raw = str(getattr(value, "value", value) or "")
    return raw.replace("_", " ").title()


def export_score(score: Optional[float]) -> str:
    """A score for an export cell. Blank means none was recorded, so a score
    of zero is written out: a blank would hide a failed test."""
    return "" if score is None else f"{score:.1f}"
