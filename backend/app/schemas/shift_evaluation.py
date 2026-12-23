"""
Shift evaluation template schemas

These are the write-side authority for the template's JSON columns
(Pitfall #20): every create and update passes through
``ShiftEvaluationTemplateWrite``, which settles each column onto one canonical
shape, so readers never have to tell variants apart.

Keys on sections, items and header fields are what a filled-out evaluation
will reference, so they are kept when the client sends them back and minted
only for a new entry. Renaming an item's label therefore does not orphan the
ratings already given against it.
"""

import re
import uuid
from datetime import date, datetime
from typing import Annotated, List, Literal, Optional

from pydantic import BaseModel, EmailStr, Field, field_validator, model_validator

from app.models.shift_evaluation import (
    DEFAULT_PRECEPTOR_LINK_DAYS,
    MAX_PRECEPTOR_LINK_DAYS,
)
from app.schemas.base import UTCResponseBase
from app.utils.positions import canonical_position

_KEY_PATTERN = re.compile(r"^[a-z0-9_-]{1,40}$")

# Bounds on a JSON column every shift-report read will deserialize. A paper
# form has a dozen or two items; these leave generous room without letting a
# runaway editor store thousands.
MAX_SCALE_LEVELS = 10
MAX_HEADER_FIELDS = 10
MAX_CHOICE_OPTIONS = 20
MAX_SECTIONS = 20
MAX_ITEMS_PER_SECTION = 50
MAX_ITEMS_TOTAL = 150
MAX_EVALUATED_SEATS = 30

EvaluatorRule = Literal["shift_officer"]
GeneralShiftEvaluationMode = Literal["off", "optional", "required"]
StatisticKey = Literal["calls", "transports", "refusals"]

# tests/test_shift_evaluation_templates.py holds these Literals equal to the
# model's tuples, which later readers use.


def _mint_key() -> str:
    return uuid.uuid4().hex[:12]


def _settle_key(value: Optional[str]) -> str:
    if value is None or value == "":
        return _mint_key()
    if not _KEY_PATTERN.match(value):
        raise ValueError(
            "Keys may use only lowercase letters, digits, '-' and '_' "
            "(at most 40 characters)"
        )
    return value


# Matches shift_evaluations.preceptor_name.
MAX_PRECEPTOR_NAME_LENGTH = 200


def _clean_text(value: Optional[str]) -> Optional[str]:
    if value is None:
        return None
    cleaned = value.strip()
    return cleaned or None


class ScaleLevel(BaseModel):
    value: int = Field(..., ge=0, le=100)
    label: str = Field(..., min_length=1, max_length=100)

    @field_validator("label")
    @classmethod
    def _strip_label(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Each rating needs a label")
        return cleaned


class HeaderField(BaseModel):
    key: Optional[str] = None
    label: str = Field(..., min_length=1, max_length=100)
    type: Literal["text", "choice"] = "text"
    options: List[str] = Field(default_factory=list, max_length=MAX_CHOICE_OPTIONS)
    required: bool = False

    @model_validator(mode="after")
    def _settle(self) -> "HeaderField":
        self.key = _settle_key(self.key)
        self.label = self.label.strip()
        if not self.label:
            raise ValueError("Each header field needs a label")
        options: List[str] = []
        for option in self.options:
            cleaned = option.strip()
            if not cleaned:
                continue
            if len(cleaned) > 50:
                raise ValueError("Choice options are limited to 50 characters")
            if cleaned not in options:
                options.append(cleaned)
        if self.type == "choice" and len(options) < 2:
            raise ValueError(
                f"'{self.label}' needs at least two options to choose from"
            )
        # A text field carries no options; storing stale ones from a field
        # that was switched from choice would leave a second shape behind.
        self.options = options if self.type == "choice" else []
        return self


class TemplateItem(BaseModel):
    key: Optional[str] = None
    label: str = Field(..., min_length=1, max_length=200)
    description: Optional[str] = Field(None, max_length=300)
    comment_always_required: bool = False

    @model_validator(mode="after")
    def _settle(self) -> "TemplateItem":
        self.key = _settle_key(self.key)
        self.label = self.label.strip()
        if not self.label:
            raise ValueError("Each item needs a name")
        self.description = _clean_text(self.description)
        return self


class TemplateSection(BaseModel):
    key: Optional[str] = None
    title: str = Field(..., min_length=1, max_length=150)
    column_heading: str = Field("Skill", min_length=1, max_length=60)
    items: List[TemplateItem] = Field(
        ..., min_length=1, max_length=MAX_ITEMS_PER_SECTION
    )

    @model_validator(mode="after")
    def _settle(self) -> "TemplateSection":
        self.key = _settle_key(self.key)
        self.title = self.title.strip()
        self.column_heading = self.column_heading.strip() or "Skill"
        if not self.title:
            raise ValueError("Each section needs a title")
        return self


class ShiftEvaluationTemplateWrite(BaseModel):
    """A whole template, as the editor saves it.

    Create and update take the same body: the editor always sends the full
    form, and a partial update of nested JSON would need merge rules nobody
    could predict.
    """

    name: str = Field(..., min_length=1, max_length=200)
    description: Optional[str] = Field(None, max_length=2000)
    is_active: bool = True

    scale: List[ScaleLevel] = Field(..., min_length=2, max_length=MAX_SCALE_LEVELS)
    allow_not_applicable: bool = True
    not_applicable_label: str = Field("Not Observed", min_length=1, max_length=100)
    comment_required_at_or_below: Optional[int] = Field(None, ge=0, le=100)

    header_fields: List[HeaderField] = Field(
        default_factory=list, max_length=MAX_HEADER_FIELDS
    )
    statistics: List[StatisticKey] = Field(default_factory=list)
    sections: List[TemplateSection] = Field(..., min_length=1, max_length=MAX_SECTIONS)
    closing_comments_label: Optional[str] = Field(None, max_length=200)
    closing_comments_hint: Optional[str] = Field(None, max_length=500)

    evaluator_rule: EvaluatorRule = "shift_officer"
    evaluated_seats: List[str] = Field(
        default_factory=list, max_length=MAX_EVALUATED_SEATS
    )

    @model_validator(mode="after")
    def _settle(self) -> "ShiftEvaluationTemplateWrite":
        self.name = self.name.strip()
        if not self.name:
            raise ValueError("The template needs a name")
        self.description = _clean_text(self.description)
        self.not_applicable_label = self.not_applicable_label.strip() or "Not Observed"
        self.closing_comments_label = _clean_text(self.closing_comments_label)
        self.closing_comments_hint = _clean_text(self.closing_comments_hint)
        if self.closing_comments_label is None:
            # A hint under a section that is not shown is a stale value.
            self.closing_comments_hint = None

        values = [level.value for level in self.scale]
        if len(set(values)) != len(values):
            raise ValueError("Each rating value may appear only once")
        self.scale = sorted(self.scale, key=lambda level: level.value)
        if (
            self.comment_required_at_or_below is not None
            and self.comment_required_at_or_below not in values
        ):
            raise ValueError(
                "'Comment required at or below' must be one of the rating values"
            )

        seen_stats: List[StatisticKey] = []
        for stat in self.statistics:
            if stat not in seen_stats:
                seen_stats.append(stat)
        self.statistics = seen_stats

        seats: List[str] = []
        for seat in self.evaluated_seats:
            if len(seat) > 100:
                raise ValueError("Seat names are limited to 100 characters")
            token = canonical_position(seat)
            if token and token not in seats:
                seats.append(token)
        self.evaluated_seats = seats

        _assert_unique([f.key for f in self.header_fields], "header field")
        _assert_unique([s.key for s in self.sections], "section")
        item_keys = [item.key for s in self.sections for item in s.items]
        if len(item_keys) > MAX_ITEMS_TOTAL:
            raise ValueError(f"A template may have at most {MAX_ITEMS_TOTAL} items")
        _assert_unique(item_keys, "item")
        return self

    def column_values(self) -> dict:
        """The model columns this body writes, in their stored shape."""
        return {
            "name": self.name,
            "description": self.description,
            "is_active": self.is_active,
            "scale": [level.model_dump() for level in self.scale],
            "allow_not_applicable": self.allow_not_applicable,
            "not_applicable_label": self.not_applicable_label,
            "comment_required_at_or_below": self.comment_required_at_or_below,
            "header_fields": [field.model_dump() for field in self.header_fields],
            "statistics": list(self.statistics),
            "sections": [section.model_dump() for section in self.sections],
            "closing_comments_label": self.closing_comments_label,
            "closing_comments_hint": self.closing_comments_hint,
            "evaluator_rule": self.evaluator_rule,
            "evaluated_seats": list(self.evaluated_seats),
        }


def _assert_unique(keys: List[Optional[str]], label: str) -> None:
    if len(set(keys)) != len(keys):
        raise ValueError(f"Two entries share the same {label} key")


class ShiftEvaluationTemplateResponse(UTCResponseBase):
    id: str
    organization_id: str
    name: str
    description: Optional[str] = None
    is_active: bool
    version: int

    scale: List[ScaleLevel]
    allow_not_applicable: bool
    not_applicable_label: str
    comment_required_at_or_below: Optional[int] = None
    header_fields: List[HeaderField]
    statistics: List[str]
    sections: List[TemplateSection]
    closing_comments_label: Optional[str] = None
    closing_comments_hint: Optional[str] = None
    evaluator_rule: str
    evaluated_seats: List[str]

    # Programs that name this template, for the list and for warning before a
    # delete clears their form.
    program_names: List[str] = Field(default_factory=list)
    is_general_form: bool = False

    created_at: datetime
    updated_at: datetime

    model_config = {"from_attributes": True}


class ShiftEvaluationSettingsResponse(BaseModel):
    general_shift_evaluation_template_id: Optional[str] = None
    general_shift_evaluation_mode: GeneralShiftEvaluationMode = "off"
    one_shift_evaluation_for_multiple_programs: bool = False
    shift_evaluation_link_days: int = DEFAULT_PRECEPTOR_LINK_DAYS


class ShiftEvaluationSettingsUpdate(BaseModel):
    """Omitted fields are left alone; a null template clears the general form."""

    general_shift_evaluation_template_id: Optional[uuid.UUID] = None
    general_shift_evaluation_mode: Optional[GeneralShiftEvaluationMode] = None
    one_shift_evaluation_for_multiple_programs: Optional[bool] = None
    # Days after an outside shift ends that a preceptor link stays open.
    shift_evaluation_link_days: Optional[int] = Field(
        None, ge=1, le=MAX_PRECEPTOR_LINK_DAYS
    )


# ---------------------------------------------------------------------------
# Filled-out evaluations
# ---------------------------------------------------------------------------

MAX_COMMENT_LENGTH = 2000
MAX_CLOSING_COMMENTS_LENGTH = 5000
MAX_HEADER_VALUE_LENGTH = 200
MAX_STATISTIC_VALUE = 1000


class _EvaluationItemFields(BaseModel):
    rating: Optional[int] = Field(None, ge=0, le=100)
    not_applicable: bool = False
    comment: Optional[str] = Field(None, max_length=MAX_COMMENT_LENGTH)


class EvaluationItemResponse(_EvaluationItemFields):
    """One item's answer: a rating, or N/A, and an optional comment."""

    @model_validator(mode="after")
    def _settle(self) -> "EvaluationItemResponse":
        self.comment = _clean_text(self.comment)
        if self.not_applicable and self.rating is not None:
            raise ValueError("An item is either rated or N/A, not both")
        return self


class ShiftEvaluationSave(BaseModel):
    """What the evaluation page sends on every save.

    ``submit`` false keeps it a draft, which may be incomplete; true checks
    that every item is answered and every required comment is written.
    The template's own rules are applied by the service, which knows them.
    """

    template_id: Optional[uuid.UUID] = None
    header_values: dict[str, str] = Field(
        default_factory=dict, max_length=MAX_HEADER_FIELDS
    )
    statistics: dict[str, Annotated[int, Field(ge=0, le=MAX_STATISTIC_VALUE)]] = Field(
        default_factory=dict, max_length=3
    )
    responses: dict[str, EvaluationItemResponse] = Field(
        default_factory=dict, max_length=MAX_ITEMS_TOTAL
    )
    closing_comments: Optional[str] = Field(
        None, max_length=MAX_CLOSING_COMMENTS_LENGTH
    )
    # The outside preceptor's name, as written on their form. Read only for an
    # evaluation of a shift on an outside agency's unit.
    preceptor_name: Optional[str] = Field(None, max_length=MAX_PRECEPTOR_NAME_LENGTH)
    submit: bool = False

    @model_validator(mode="after")
    def _settle(self) -> "ShiftEvaluationSave":
        self.closing_comments = _clean_text(self.closing_comments)
        self.preceptor_name = _clean_text(self.preceptor_name)
        return self


class PreceptorItemAnswer(_EvaluationItemFields):
    """One item's answer as a preceptor link sends it.

    The same fields and limits as EvaluationItemResponse, without its
    cross-field rule: that rule is applied once the link is known to be
    usable (see PreceptorEvaluationSubmit).
    """


class PreceptorEvaluationSubmit(BaseModel):
    """What a preceptor link's page sends to submit the evaluation.

    Only what the preceptor fills in: the form is the one the link names, and
    a link only ever submits. Every rule the published schema cannot state
    is applied after the link is resolved, so an unusable link reads as not
    found or used, never as an answer to correct; the service builds a
    ShiftEvaluationSave from this then.
    """

    header_values: dict[str, str] = Field(
        default_factory=dict, max_length=MAX_HEADER_FIELDS
    )
    statistics: dict[str, Annotated[int, Field(ge=0, le=MAX_STATISTIC_VALUE)]] = Field(
        default_factory=dict, max_length=3
    )
    responses: dict[str, PreceptorItemAnswer] = Field(
        default_factory=dict, max_length=MAX_ITEMS_TOTAL
    )
    closing_comments: Optional[str] = Field(
        None, max_length=MAX_CLOSING_COMMENTS_LENGTH
    )
    preceptor_name: Optional[str] = Field(None, max_length=MAX_PRECEPTOR_NAME_LENGTH)


class TemplateOption(BaseModel):
    id: str
    name: str


class ShiftEvaluationSummary(UTCResponseBase):
    id: str
    status: str
    average_rating: Optional[float] = None
    rated_count: int = 0
    low_rating_count: int = 0
    evaluator_name: Optional[str] = None
    submitted_at: Optional[datetime] = None
    updated_at: Optional[datetime] = None


class ShiftEvaluationRequirement(BaseModel):
    member_id: str
    member_name: str
    seat: Optional[str] = None
    scope_key: str
    program_names: List[str] = Field(default_factory=list)
    # False for an optional general form, and for an evaluation already on file
    # that no rule calls for any more (kept so it is not orphaned).
    required: bool
    template_options: List[TemplateOption] = Field(default_factory=list)
    evaluation: Optional[ShiftEvaluationSummary] = None


class ShiftEvaluationRoster(UTCResponseBase):
    # "shift" (shift_id set) or "external" (external_shift_id set).
    occasion: str = "shift"
    shift_id: Optional[str] = None
    external_shift_id: Optional[str] = None
    shift_date: date
    shift_start: Optional[datetime] = None
    shift_end: Optional[datetime] = None
    unit_label: Optional[str] = None
    platoon: Optional[str] = None
    requirements: List[ShiftEvaluationRequirement]


class ShiftEvaluationDifference(BaseModel):
    """One answer a change replaced, as the reader sees it."""

    label: str
    before: str
    after: str


class ShiftEvaluationChange(UTCResponseBase):
    """One change to an evaluation after it was submitted."""

    changed_at: datetime
    changed_by_name: Optional[str] = None
    differences: List[ShiftEvaluationDifference] = Field(default_factory=list)


class ShiftEvaluationDetail(UTCResponseBase):
    id: str
    member_id: str
    member_name: Optional[str] = None
    evaluator_id: Optional[str] = None
    evaluator_name: Optional[str] = None
    occasion: str = "shift"
    shift_id: Optional[str] = None
    external_shift_id: Optional[str] = None
    preceptor_name: Optional[str] = None
    # Submitted by the preceptor through a no-login link, and whether the
    # evaluated member made that link themselves.
    via_preceptor_link: bool = False
    link_created_by_member: bool = False
    shift_date: date
    shift_start: Optional[datetime] = None
    shift_end: Optional[datetime] = None
    unit_label: Optional[str] = None
    scope_key: str
    program_names: List[str] = Field(default_factory=list)
    template_id: Optional[str] = None
    template_version: int
    template: dict
    status: str
    header_values: dict[str, str]
    statistics: dict[str, int]
    responses: dict[str, EvaluationItemResponse]
    closing_comments: Optional[str] = None
    average_rating: Optional[float] = None
    rated_count: int = 0
    low_rating_count: int = 0
    submitted_at: Optional[datetime] = None
    updated_at: Optional[datetime] = None
    # Every change since it was submitted, newest first.
    changes: List[ShiftEvaluationChange] = Field(default_factory=list)


class ShiftEvaluationForm(UTCResponseBase):
    """Everything the evaluation page needs to open."""

    requirement: ShiftEvaluationRequirement
    occasion: str = "shift"
    shift_id: Optional[str] = None
    external_shift_id: Optional[str] = None
    shift_date: date
    shift_start: Optional[datetime] = None
    shift_end: Optional[datetime] = None
    unit_label: Optional[str] = None
    platoon: Optional[str] = None
    # The form to fill out: the evaluation's own copy once one exists,
    # otherwise the chosen template as it is now.
    template: dict
    template_id: Optional[str] = None
    evaluation: Optional[ShiftEvaluationDetail] = None
    # Suggested values for a new evaluation, from the shift's records.
    prefill_statistics: dict[str, int] = Field(default_factory=dict)


class OutsideShiftAwaitingEvaluation(UTCResponseBase):
    """A logged outside shift still waiting on its evaluation."""

    entry_id: str
    member_id: str
    member_name: Optional[str] = None
    shift_date: date
    start_at: Optional[datetime] = None
    end_at: Optional[datetime] = None
    agency_name: str
    apparatus_name: str
    # "needed" (none started) or "draft" (started, not submitted).
    evaluation_status: str
    # The evaluation to open first: the first one not yet submitted.
    scope_key: str


# ---------------------------------------------------------------------------
# Preceptor links
# ---------------------------------------------------------------------------


class PreceptorLinkCreate(BaseModel):
    """Make a link for one of a logged outside shift's evaluations.

    ``scope_key`` omitted: the first evaluation the shift still needs. An
    email sends the link to the preceptor as well.
    """

    scope_key: Optional[str] = Field(None, max_length=40)
    preceptor_email: Optional[EmailStr] = None


class PreceptorLinkSend(BaseModel):
    preceptor_email: EmailStr


class PreceptorLinkResponse(UTCResponseBase):
    id: str
    scope_key: str
    # The link itself: shown as a QR code and copied. A bearer credential.
    url: str
    expires_at: datetime
    created_at: datetime
    created_by_member: bool = False
    preceptor_email: Optional[str] = None
    last_sent_at: Optional[datetime] = None
    # Whether this request's email went out.
    email_sent: bool = False


class PublicShiftEvaluationView(UTCResponseBase):
    """What the preceptor's page shows: the member, the shift and the form."""

    organization_name: str
    member_name: str
    shift_date: date
    shift_start: Optional[datetime] = None
    shift_end: Optional[datetime] = None
    unit_label: Optional[str] = None
    template: dict
    expires_at: datetime


class PublicShiftEvaluationSubmitted(UTCResponseBase):
    submitted_at: datetime
