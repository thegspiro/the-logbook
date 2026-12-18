"""Schemas for the hours board.

A department switches the board on and sets it up under
``organization.settings["hours_board"]``; ``app/services/hours_board_service.py``
explains where each figure comes from. Snake_case on the wire, like the
member-audience picker whose filters each list borrows.
"""

from datetime import date
from typing import Annotated, List, Literal, Optional

from pydantic import BaseModel, Field, StringConstraints, field_validator

HoursBoardColumn = Literal[
    "shift_hours",
    "training_hours",
    "admin_hours",
    "total_hours",
    "calls",
    "events_attended",
    "meetings_attended",
    "external_hours",
]

#: Every column, in the order the board shows them.
ALL_COLUMNS: tuple[HoursBoardColumn, ...] = (
    "shift_hours",
    "training_hours",
    "admin_hours",
    "total_hours",
    "calls",
    "events_attended",
    "meetings_attended",
    "external_hours",
)

#: What a new board shows: the figures the owner asked for first (2026-12-16).
DEFAULT_COLUMNS: tuple[HoursBoardColumn, ...] = (
    "shift_hours",
    "training_hours",
    "admin_hours",
    "total_hours",
    "calls",
)

#: The hour columns ``total_hours`` adds up, when the department shows them.
#: External hours stay out: hours worked for another agency are kept beside
#: the department's own figure, never added to it (owner decision 2026-11-01).
TOTALLED_COLUMNS: tuple[HoursBoardColumn, ...] = (
    "shift_hours",
    "training_hours",
    "admin_hours",
)

#: How long one board covers. Every length divides a year, so the periods of
#: one award year always start on the department's chosen start date.
HoursBoardPeriod = Literal["year", "half_year", "quarter", "month"]
PERIOD_MONTHS: dict[str, int] = {"year": 12, "half_year": 6, "quarter": 3, "month": 1}

#: ``ranked`` puts the highest figure in ``rank_by`` first; ``alphabetical``
#: lists by last name for a department that does not want a contest.
HoursBoardOrder = Literal["ranked", "alphabetical"]

#: How a ranked board marks places: gold/silver/bronze for the top three,
#: a plain number for every member, or no place at all.
HoursBoardRankingStyle = Literal["medals", "numbers", "table"]

#: ``members``: every current member sees the list. ``leadership``: only
#: members who may manage the board or run reports, for a list the department
#: keeps to itself.
HoursBoardVisibility = Literal["members", "leadership"]

#: A department with more lists than this is better served by a report.
# Where the section lives in ``organization.settings``.
SETTINGS_KEY = "hours_board"

MAX_LISTS = 20

_Value = Annotated[str, StringConstraints(strip_whitespace=True, max_length=100)]
_Id = Annotated[str, StringConstraints(strip_whitespace=True, max_length=36)]


def _unique(values: List[str]) -> List[str]:
    seen: list[str] = []
    for value in values:
        if value and value not in seen:
            seen.append(value)
    return seen


class HoursBoardList(BaseModel):
    """One list on the board, and who appears on it.

    The filters work as the member-audience picker's do: within one filter any
    match counts, across filters every one must match, and an empty filter
    does not narrow.
    """

    id: _Id = Field(min_length=1)
    name: Annotated[
        str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)
    ]
    visibility: HoursBoardVisibility = "members"
    member_classes: List[_Value] = Field(default_factory=list, max_length=10)
    ranks: List[_Value] = Field(default_factory=list, max_length=100)
    position_ids: List[_Id] = Field(default_factory=list, max_length=200)

    @field_validator("member_classes", "ranks", "position_ids")
    @classmethod
    def _dedupe(cls, values: List[str]) -> List[str]:
        return _unique(values)


class HoursBoardSettings(BaseModel):
    """The department's board.

    Off with no lists is what a department that never opened the screen has,
    and is what the board reads when the stored section is missing. A board
    switched on with no lists shows one list of every member.
    """

    enabled: bool = False
    # The day an award year begins. Day is capped at 28 so every month has it.
    period_start_month: int = Field(default=1, ge=1, le=12)
    period_start_day: int = Field(default=1, ge=1, le=28)
    period: HoursBoardPeriod = "year"
    columns: List[HoursBoardColumn] = Field(
        default_factory=lambda: list(DEFAULT_COLUMNS),
        min_length=1,
        max_length=len(ALL_COLUMNS),
    )
    order: HoursBoardOrder = "ranked"
    rank_by: HoursBoardColumn = "total_hours"
    ranking_style: HoursBoardRankingStyle = "medals"
    #: Show members who left during the period, marked as former members,
    #: when they have something to show for it.
    include_former_members: bool = False
    lists: List[HoursBoardList] = Field(default_factory=list, max_length=MAX_LISTS)

    @field_validator("columns")
    @classmethod
    def _order_columns(cls, values: List[str]) -> List[str]:
        # Stored in the board's own order whatever order they were ticked in,
        # so two saves of the same choice store the same value.
        chosen = set(values)
        return [column for column in ALL_COLUMNS if column in chosen]

    @field_validator("lists")
    @classmethod
    def _unique_ids(cls, values: List[HoursBoardList]) -> List[HoursBoardList]:
        ids = [entry.id for entry in values]
        if len(set(ids)) != len(ids):
            raise ValueError("Each list needs its own id.")
        return values

    def ranking_column(self) -> HoursBoardColumn:
        """The column a ranked board orders by.

        ``rank_by`` names a column the department may since have hidden; the
        board then ranks by the first column it does show rather than by a
        figure nobody can see.
        """
        if self.rank_by in self.columns:
            return self.rank_by
        return self.columns[0]


class RankOption(BaseModel):
    code: str
    name: str


class PositionOption(BaseModel):
    id: str
    name: str


class HoursBoardOptions(BaseModel):
    """What the settings screen offers each list's filters."""

    member_classes: List[str]
    ranks: List[RankOption]
    positions: List[PositionOption]


class HoursBoardStatus(BaseModel):
    """Whether the menu should offer the board to the caller."""

    enabled: bool


class HoursBoardRow(BaseModel):
    """One member's period. A column the department did not choose is null."""

    user_id: str
    name: str
    rank: Optional[str] = None
    former_member: bool = False
    #: Place on a ranked board; equal figures share a place. Null when the
    #: board is alphabetical or shows no places.
    place: Optional[int] = None
    shift_hours: Optional[float] = None
    training_hours: Optional[float] = None
    admin_hours: Optional[float] = None
    total_hours: Optional[float] = None
    calls: Optional[int] = None
    events_attended: Optional[int] = None
    meetings_attended: Optional[int] = None
    external_hours: Optional[float] = None


class HoursBoardListResult(BaseModel):
    id: str
    name: str
    visibility: HoursBoardVisibility
    rows: List[HoursBoardRow]


class HoursBoard(BaseModel):
    """The board for one period, as the caller may see it."""

    enabled: bool
    period: HoursBoardPeriod
    period_start: date
    period_end: date
    #: The start of the period before and after this one; ``next_start`` is
    #: null for the current period, which has no later one to show yet.
    previous_start: date
    next_start: Optional[date] = None
    columns: List[HoursBoardColumn]
    order: HoursBoardOrder
    rank_by: HoursBoardColumn
    ranking_style: HoursBoardRankingStyle
    lists: List[HoursBoardListResult]
    #: The caller may change the board's settings, so the page can link there.
    can_manage: bool
