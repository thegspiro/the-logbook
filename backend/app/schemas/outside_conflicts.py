"""Records that differ between the other application and The Logbook."""

from datetime import date, datetime
from typing import Dict, List, Literal, Optional

from pydantic import BaseModel


class ConflictView(BaseModel):
    id: str
    kind: Literal["hours", "signups"]
    # Theirs changed after it came over, went away after it came over, or was
    # already answered differently here.
    reason: Literal["changed", "gone", "answer_differs"]
    person: str
    title: str
    on_date: Optional[date] = None
    # Only what differs, by its label. Empty when theirs is gone.
    theirs: Dict[str, str]
    ours: Dict[str, str]
    # A sign-up's answer can be recorded from here. Hours are corrected on the
    # member's own record.
    can_use_theirs: bool
    found_at: datetime


class ConflictList(BaseModel):
    total: int
    # The first of them; ``total`` says how many there are.
    conflicts: List[ConflictView]


class ConflictDecision(BaseModel):
    use_theirs: bool
