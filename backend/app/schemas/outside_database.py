"""Schemas for looking inside another application's database."""

from datetime import date, datetime
from typing import Annotated, Any, Dict, List, Literal, Optional

from pydantic import (
    BaseModel,
    BeforeValidator,
    ConfigDict,
    Field,
    StringConstraints,
    model_validator,
)


class OutsideDatabaseStatus(BaseModel):
    """Whether a connection is set up, and to where. Never the password."""

    connected: bool
    host: Optional[str] = None
    port: Optional[int] = None
    database: Optional[str] = None
    username: Optional[str] = None
    tls_mode: Optional[Literal["verify", "verify_ca", "encrypt_only"]] = None


class OutsideColumnResponse(BaseModel):
    name: str
    column_type: str
    nullable: bool
    primary_key: bool
    comment: str
    # False for pictures and other binary contents, which are never read.
    readable: bool
    # True when the sample says only whether a value is there.
    sample_hidden: bool


class OutsideTableResponse(BaseModel):
    name: str
    is_view: bool
    # The other server's own estimate; absent for a view.
    estimated_rows: Optional[int] = None
    comment: str
    columns: List[OutsideColumnResponse]


class OutsideDatabaseOverview(BaseModel):
    server_version: str
    # The address the other server sees The Logbook connect from.
    seen_as: Optional[str] = None
    write_access: Literal["none", "can_write", "unknown"]
    tables: List[OutsideTableResponse]
    tables_truncated: bool
    # A first guess at ``HoursMapping``, for a person to correct. Partial: it
    # holds only what the names gave away. Absent when nothing looked likely.
    suggested_hours: Optional[Dict[str, Optional[str]]] = None
    # The same for ``SignupsMapping``.
    suggested_signups: Optional[Dict[str, Optional[str]]] = None


class OutsideTableSampleRequest(BaseModel):
    table: str = Field(min_length=1, max_length=64)


class OutsideTableSample(BaseModel):
    table: OutsideTableResponse
    row_count: int
    # True when there are more rows than were counted.
    row_count_capped: bool
    rows: List[Dict[str, Optional[str]]]


class OutsideColumnValuesRequest(OutsideTableSampleRequest):
    column: str = Field(min_length=1, max_length=64)


class OutsideColumnValue(BaseModel):
    value: str
    rows: int


class OutsideColumnValues(BaseModel):
    """What a column holds, most used first: the activities, or the statuses."""

    values: List[OutsideColumnValue]
    # True when there are more different values than are listed.
    truncated: bool


def _blank_is_none(value: Any) -> Any:
    return None if isinstance(value, str) and not value.strip() else value


SourceName = Annotated[str, StringConstraints(min_length=1, max_length=64)]
OptionalColumn = Annotated[Optional[SourceName], BeforeValidator(_blank_is_none)]
ColumnValue = Annotated[str, StringConstraints(max_length=255)]
HoursKind = Literal["shift", "on_call", "training", "admin"]


class MemberColumns(BaseModel):
    """Who a row is about, for any kind of record."""

    # With a link, the member's details are read from
    # ``member_table``; without one, from the row itself.
    link_column: OptionalColumn = None
    member_table: OptionalColumn = None
    member_key: OptionalColumn = None
    membership_number: OptionalColumn = None
    member_name: OptionalColumn = None
    first_name: OptionalColumn = None
    last_name: OptionalColumn = None
    email: OptionalColumn = None

    @model_validator(mode="after")
    def _enough_to_know_the_member(self) -> "MemberColumns":
        link = (self.link_column, self.member_table, self.member_key)
        if any(link) and not all(link):
            raise ValueError(
                "To look members up in another table, choose the column that "
                "points to it, the table, and the column it matches there"
            )
        if not (
            self.membership_number
            or self.member_name
            or self.email
            or (self.first_name and self.last_name)
        ):
            raise ValueError(
                "Choose a column that says who the member is: a membership "
                "number, an email, or a name"
            )
        return self


class HoursMapping(MemberColumns):
    """Which columns of the other database say who worked, when and at what.

    Stored as dumped in ``outside_database_pulls.mapping``.
    """

    model_config = ConfigDict(extra="forbid")

    table: SourceName
    # Identifies a row for good, so it is never brought over twice.
    id_column: SourceName

    date_column: OptionalColumn = None
    start_column: OptionalColumn = None
    end_column: OptionalColumn = None
    hours_column: OptionalColumn = None
    hours_unit: Literal["hours", "minutes"] = "hours"
    times_in: Literal["department", "utc"] = "department"

    # What kind of hours: one kind for every row, or by the value of a column.
    fixed_kind: Optional[HoursKind] = None
    kind_column: OptionalColumn = None
    kinds: Dict[
        ColumnValue, Literal["shift", "on_call", "training", "admin", "ignore"]
    ] = Field(default_factory=dict, max_length=200)

    unit_column: OptionalColumn = None
    # For shifts when the other application records no unit: every shift needs
    # one, and the review asks once what this name means.
    default_unit: Annotated[
        Optional[Annotated[str, StringConstraints(max_length=100)]],
        BeforeValidator(_blank_is_none),
    ] = None
    position_column: OptionalColumn = None
    subject_column: OptionalColumn = None
    description_column: OptionalColumn = None

    # Leave out rows unless this column holds one of these values, such as a
    # status of "approved".
    only_column: OptionalColumn = None
    only_values: List[ColumnValue] = Field(default_factory=list, max_length=50)
    # Rows before this date are never pulled.
    start_from: Optional[date] = None

    @model_validator(mode="after")
    def _enough_to_read_a_row(self) -> "HoursMapping":
        if not (self.start_column or self.date_column):
            raise ValueError("Choose the column that holds the date or the start time")
        if not (self.hours_column or (self.start_column and self.end_column)):
            raise ValueError(
                "Choose the column that holds the hours, or both the start and "
                "the end time"
            )
        if bool(self.fixed_kind) == bool(self.kind_column):
            raise ValueError(
                "Choose one kind of hours for every row, or the column that "
                "says which kind each row is"
            )
        if self.kind_column and all(k == "ignore" for k in self.kinds.values()):
            raise ValueError("Choose what at least one activity is")
        if self.only_column and not self.only_values:
            raise ValueError("Choose which values to bring over")
        return self


class HoursPullSave(BaseModel):
    source_system: str = Field(min_length=1, max_length=100)
    mapping: HoursMapping


class HoursKindCount(BaseModel):
    kind: HoursKind
    rows: int
    hours: float


class HoursPullCounts(BaseModel):
    """What one reading of the other database found."""

    rows_read: int
    new_rows: int
    # Pulled before, whether imported or still waiting for review.
    known_rows: int
    # Imported, and different there now. The Logbook's record is unchanged.
    changed_rows: int
    # Imported, and gone from there now.
    missing_rows: int
    ignored: int
    before_start: int
    unfinished: int
    unreadable: int
    unreadable_examples: List[str]
    # Activities the mapping has no answer for, with how many rows have each.
    new_activities: Dict[str, int]
    by_kind: List[HoursKindCount]


class HoursPreview(BaseModel):
    counts: HoursPullCounts
    # The first new rows, as they would be imported. Nothing is stored.
    examples: List[Dict[str, str]]


class HoursPullResult(BaseModel):
    counts: HoursPullCounts
    # The import made from the new rows; absent when there were none.
    import_id: Optional[str] = None


class HoursPullView(BaseModel):
    """How hours are read, and how the last pull went."""

    source_system: str
    mapping: HoursMapping
    # Once rows are imported, the table and the ID column cannot change: the
    # same hours would come over again under different IDs.
    locked: bool
    nightly: bool
    # The kinds of hours a person has approved from this database; nightly
    # pulls write these and leave any other for review.
    approved_kinds: List[Literal["shift", "training", "admin"]]
    last_run_at: Optional[datetime] = None
    last_error: Optional[str] = None
    last_counts: Optional[HoursPullCounts] = None
    # How many rows the last pull wrote by itself; absent for one a person made.
    last_imported: Optional[int] = None
    # Rows brought over, by any pull, that no one has imported yet, and the
    # newest import holding some of them.
    waiting: int = 0
    review_import_id: Optional[str] = None


class HoursPullState(BaseModel):
    pull: Optional[HoursPullView] = None


class NightlyUpdate(BaseModel):
    nightly: bool
