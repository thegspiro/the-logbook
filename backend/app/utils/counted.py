"""A count and the thing counted, in agreement: ``1 vote``, ``2 votes``."""

from typing import Optional


def counted(count: int, singular: str, plural: Optional[str] = None) -> str:
    """``count`` with its noun, so no message has to print ``vote(s)``."""
    noun = singular if count == 1 else (plural or f"{singular}s")
    return f"{count} {noun}"
