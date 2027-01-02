"""Event sign-ups read from another application's database."""

from datetime import datetime
from typing import Dict, List, Literal, Optional

from pydantic import BaseModel, ConfigDict, Field, model_validator

from app.schemas.outside_database import (
    ColumnValue,
    MemberColumns,
    OptionalColumn,
    SourceName,
)

SignupAnswer = Literal["going", "maybe", "not_going", "ignore"]


class SignupsMapping(MemberColumns):
    """Which columns say who signed up for what.

    Stored as dumped in ``outside_database_pulls.mapping``.
    """

    model_config = ConfigDict(extra="forbid")

    table: SourceName
    # Many applications key a sign-up by its event and member instead of an ID
    # of its own; without this column, those two identify it.
    id_column: OptionalColumn = None

    event_column: SourceName
    event_table: SourceName
    event_key: SourceName
    event_title_column: SourceName
    event_start_column: SourceName
    # For a start column that holds only a time of day.
    event_date_column: OptionalColumn = None
    times_in: Literal["department", "utc"] = "department"

    # Without one, a sign-up means the member is going.
    answer_column: OptionalColumn = None
    answers: Dict[ColumnValue, SignupAnswer] = Field(
        default_factory=dict, max_length=50
    )

    @model_validator(mode="after")
    def _enough_to_read_a_signup(self) -> "SignupsMapping":
        if not (self.id_column or self.link_column or self.membership_number):
            raise ValueError(
                "Choose the sign-up's own ID, or the column that says which "
                "member it is"
            )
        if self.answer_column and all(a == "ignore" for a in self.answers.values()):
            raise ValueError("Choose what at least one answer means")
        return self


class SignupsPullSave(BaseModel):
    source_system: str = Field(min_length=1, max_length=100)
    mapping: SignupsMapping


class SignupsPullCounts(BaseModel):
    """What one reading of the other application's sign-ups found."""

    # Upcoming events there, and how many stand for a Logbook event.
    events: int
    events_linked: int
    # Left for a person: no clear match.
    events_undecided: int
    # Sign-ups for linked events not recorded before.
    new_signups: int
    known_signups: int
    # The member had already given the same answer here.
    already_here: int
    # The member answered differently here. The Logbook's answer is unchanged.
    answer_differs: int
    # Recorded before, and different or gone there now.
    changed: int
    missing: int
    ignored: int
    # Names as the other application writes them, for members not recognized.
    unknown_members: List[str]
    unknown_member_count: int
    # Answers the mapping has no meaning for.
    new_answers: Dict[str, int]
    # Why The Logbook would not take a sign-up, such as a passed deadline.
    refused: Dict[str, int]


class EventChoice(BaseModel):
    id: str
    title: str
    starts_at: datetime


class OutsideEventView(BaseModel):
    """One of their upcoming events, and the Logbook event it stands for."""

    source_event_id: str
    title: str
    starts_at: datetime
    signups: int
    status: Literal["linked", "undecided", "left_out"]
    # A person chose this, so a pull does not change it.
    decided: bool
    event: Optional[EventChoice] = None
    suggestions: List[EventChoice] = Field(default_factory=list)


class SignupsReading(BaseModel):
    """A preview, or the outcome of a pull."""

    counts: SignupsPullCounts
    events: List[OutsideEventView]


class SignupsPullView(BaseModel):
    source_system: str
    mapping: SignupsMapping
    locked: bool
    nightly: bool
    # A person has to have pulled once before it can go nightly.
    pulled_once: bool
    last_run_at: Optional[datetime] = None
    last_error: Optional[str] = None
    last_counts: Optional[SignupsPullCounts] = None
    events: List[OutsideEventView]
    # The department's upcoming events, for choosing by hand.
    event_choices: List[EventChoice]


class SignupsPullState(BaseModel):
    pull: Optional[SignupsPullView] = None


class EventDecision(BaseModel):
    """Which Logbook event theirs is. Neither: ask again at the next pull."""

    source_event_id: str = Field(min_length=1, max_length=100)
    event_id: Optional[str] = Field(default=None, max_length=36)
    left_out: bool = False

    @model_validator(mode="after")
    def _one_answer(self) -> "EventDecision":
        if self.event_id and self.left_out:
            raise ValueError("Choose an event or leave it out, not both")
        return self
