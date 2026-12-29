"""
Training Pydantic Schemas

Request and response schemas for training-related endpoints.
"""

import calendar
import re
from datetime import date, datetime
from enum import Enum
from typing import List, Literal, NoReturn, Optional, Sequence, Union
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from app.core.logging import redact_url_secrets
from app.models.training import RequirementFrequency as ModelRequirementFrequency
from app.models.training import TrainingStatus as ModelTrainingStatus
from app.models.training import TrainingType as ModelTrainingType
from app.schemas.base import RefusesNull, UTCResponseBase, refuse_attachment_writes
from app.schemas.checklist import ChecklistItem, coerce_checklist_items
from app.schemas.column_bounds import (
    FLOAT32_MAX,
    INT32_MAX,
    INT32_MIN,
    MAX_VALIDITY_MONTHS,
)
from app.schemas.enum_validation import validate_enum_value
from app.services.qualification_service import QUALIFICATIONS, is_department_code
from app.utils.email_providers import REDACTED_SECRET
from app.utils.ssrf_transport import relative_endpoint

_response_config = ConfigDict(from_attributes=True)


class DueDateType(str, Enum):
    """How the due date for a requirement is calculated"""

    CALENDAR_PERIOD = (
        "calendar_period"  # Due by end of calendar period (e.g., Dec 31st)
    )
    ROLLING = "rolling"  # Due X months from last completion
    CERTIFICATION_PERIOD = "certification_period"  # Due when certification expires
    FIXED_DATE = "fixed_date"  # Due by a specific fixed date


class RequirementSource(str, Enum):
    """Source of the requirement"""

    DEPARTMENT = "department"
    STATE = "state"
    NATIONAL = "national"


class RequirementType(str, Enum):
    """Type of training requirement"""

    HOURS = "hours"
    COURSES = "courses"
    CERTIFICATION = "certification"
    SHIFTS = "shifts"
    CALLS = "calls"
    SKILLS_EVALUATION = "skills_evaluation"
    CHECKLIST = "checklist"
    KNOWLEDGE_TEST = "knowledge_test"
    EVALUATED_SHIFTS = "evaluated_shifts"
    TRANSPORTS = "transports"
    REFUSALS = "refusals"
    SESSION_ATTENDANCE = "session_attendance"
    EVALUATED_CALLS = "evaluated_calls"


# Training Category Schemas


class TrainingCategoryBase(BaseModel):
    """Base training category schema"""

    name: str = Field(..., min_length=1, max_length=255)
    code: Optional[str] = Field(None, max_length=50)
    description: Optional[str] = None
    color: Optional[str] = Field(None, max_length=7, pattern=r"^#[0-9A-Fa-f]{6}$")
    parent_category_id: Optional[UUID] = None
    sort_order: int = Field(0, ge=INT32_MIN, le=INT32_MAX)
    icon: Optional[str] = Field(None, max_length=50)


class TrainingCategoryCreate(TrainingCategoryBase):
    """Schema for creating a new training category"""


class TrainingCategoryUpdate(RefusesNull):
    """Schema for updating a training category"""

    name: Optional[str] = Field(None, min_length=1, max_length=255)
    code: Optional[str] = Field(None, max_length=50)
    description: Optional[str] = None
    color: Optional[str] = Field(None, max_length=7, pattern=r"^#[0-9A-Fa-f]{6}$")
    parent_category_id: Optional[UUID] = None
    sort_order: Optional[int] = Field(None, ge=INT32_MIN, le=INT32_MAX)
    icon: Optional[str] = Field(None, max_length=50)
    active: Optional[bool] = None

    null_refused = frozenset({"active", "name", "sort_order"})


class TrainingCategoryResponse(TrainingCategoryBase, UTCResponseBase):
    """Schema for training category response"""

    id: UUID
    organization_id: UUID
    active: bool
    created_at: datetime
    updated_at: datetime
    created_by: Optional[UUID] = None

    model_config = _response_config


# Training Course Schemas


def _validate_grants_qualification(v: Optional[str]) -> Optional[str]:
    """Reject a qualification code nobody could have defined.

    A code with the shape of a department's own (``dept_...``) is let through
    for the course endpoints to check, because "this department defined it"
    needs the database.

    An unrecognised value is not a harmless typo: it is stored, shown back on
    the course as though it were configured, and grants nothing -- because
    ``positions_for_qualifications`` clears no seats for a code it has no entry
    for. That is worse than no field at all, since the training officer
    believes completing the course confers something. Blank is coerced to None
    so an emptied form field clears the grant rather than storing "".
    """
    if v is None:
        return None
    cleaned = v.strip().lower()
    if not cleaned:
        return None
    if cleaned not in QUALIFICATIONS and not is_department_code(cleaned):
        allowed = ", ".join(sorted(QUALIFICATIONS))
        raise ValueError(
            f"grants_qualification must be one of: {allowed}, or a "
            "qualification this department has defined"
        )
    return cleaned


class TrainingCourseBase(BaseModel):
    """Base training course schema"""

    name: str = Field(..., min_length=1, max_length=255)
    code: Optional[str] = Field(None, max_length=50)
    description: Optional[str] = None
    training_type: str
    duration_hours: Optional[float] = Field(None, ge=0, le=FLOAT32_MAX)
    credit_hours: Optional[float] = Field(None, ge=0, le=FLOAT32_MAX)
    prerequisites: Optional[List[str]] = None
    expiration_months: Optional[int] = Field(None, ge=0, le=MAX_VALIDITY_MONTHS)
    instructor: Optional[str] = Field(None, max_length=255)
    max_participants: Optional[int] = Field(None, ge=1, le=INT32_MAX)
    materials_required: Optional[List[str]] = None
    category_ids: Optional[List[str]] = None  # Categories this course belongs to
    # The qualification code completing this course grants. Null for a course
    # that confers none.
    grants_qualification: Optional[str] = Field(None, max_length=50)

    @field_validator("training_type")
    @classmethod
    def _validate_training_type(cls, v: str) -> str:
        return validate_enum_value(v, ModelTrainingType, "training_type")

    @field_validator("grants_qualification")
    @classmethod
    def _validate_grants_qualification(cls, v: Optional[str]) -> Optional[str]:
        return _validate_grants_qualification(v)


class TrainingCourseCreate(TrainingCourseBase):
    """Schema for creating a new training course"""


class TrainingCourseUpdate(RefusesNull):
    """Schema for updating a training course"""

    name: Optional[str] = Field(None, min_length=1, max_length=255)
    code: Optional[str] = Field(None, max_length=50)
    description: Optional[str] = None
    training_type: Optional[str] = None
    duration_hours: Optional[float] = Field(None, ge=0, le=FLOAT32_MAX)
    credit_hours: Optional[float] = Field(None, ge=0, le=FLOAT32_MAX)
    prerequisites: Optional[List[str]] = None
    expiration_months: Optional[int] = Field(None, ge=0, le=MAX_VALIDITY_MONTHS)
    instructor: Optional[str] = Field(None, max_length=255)
    max_participants: Optional[int] = Field(None, ge=1, le=INT32_MAX)
    materials_required: Optional[List[str]] = None
    category_ids: Optional[List[str]] = None
    grants_qualification: Optional[str] = Field(None, max_length=50)
    active: Optional[bool] = None

    @field_validator("training_type")
    @classmethod
    def _validate_training_type(cls, v: Optional[str]) -> Optional[str]:
        return validate_enum_value(v, ModelTrainingType, "training_type")

    @field_validator("grants_qualification")
    @classmethod
    def _validate_grants_qualification(cls, v: Optional[str]) -> Optional[str]:
        return _validate_grants_qualification(v)

    null_refused = frozenset({"active", "name", "training_type"})


class TrainingCourseResponse(TrainingCourseBase, UTCResponseBase):
    """Schema for training course response"""

    id: UUID
    organization_id: UUID
    active: bool
    created_at: datetime
    updated_at: datetime
    created_by: Optional[UUID] = None
    # Note: category_ids is inherited from TrainingCourseBase

    model_config = _response_config


# Training Record Schemas

RECORD_UPLOAD_ROUTE = "POST /training/records/{id}/attachments"


class TrainingAttachment(BaseModel):
    """One file on a training record, as clients are allowed to see it.

    The stored attachment also carries `file_path` — an absolute path on the
    server's disk — and `uploaded_by`. Neither belongs in a response, so this
    schema lists what does and a validator drops the rest. `id` is the
    entry's stable id, which the routes take; `index` is its position, kept
    for clients written against the older index-addressed routes.
    """

    index: Optional[int] = None
    id: Optional[str] = None
    file_name: Optional[str] = None
    file_type: Optional[str] = None
    file_size: Optional[int] = None
    uploaded_at: Optional[str] = None


class TrainingRecordBase(BaseModel):
    """Base training record schema"""

    course_name: str = Field(..., min_length=1, max_length=255)
    course_code: Optional[str] = Field(None, max_length=50)
    training_type: str
    category_id: Optional[UUID] = None
    scheduled_date: Optional[date] = None
    completion_date: Optional[date] = None
    expiration_date: Optional[date] = None
    hours_completed: float = Field(..., ge=0, le=FLOAT32_MAX)
    credit_hours: Optional[float] = Field(None, ge=0, le=FLOAT32_MAX)
    certification_number: Optional[str] = Field(None, max_length=100)
    issuing_agency: Optional[str] = Field(None, max_length=255)
    status: str = "scheduled"
    # No upper bound: a training record's score may be a percentage OR a
    # raw point total (e.g. 120/150 on a written exam), per the model
    # column's documented intent. Capping at 100 rejected legitimate
    # point-based scores with a 422. passing_score is the record-level
    # threshold and follows the same unit as score.
    score: Optional[float] = Field(None, ge=0, le=FLOAT32_MAX)
    passing_score: Optional[float] = Field(None, ge=0, le=FLOAT32_MAX)
    passed: Optional[bool] = None
    instructor: Optional[str] = Field(None, max_length=255)
    location: Optional[str] = Field(None, max_length=255)
    notes: Optional[str] = None
    # Declared here so the field keeps its place in both schemas. A response
    # returns the stored attachment records; a create refuses the field
    # (refuse_attachment_writes), so it is declared there only to locate the
    # 422. Each subclass narrows it to its own.
    attachments: Optional[Sequence[Union[str, TrainingAttachment]]] = None
    rank_at_completion: Optional[str] = Field(None, max_length=100)
    station_at_completion: Optional[str] = Field(None, max_length=100)

    @field_validator("training_type")
    @classmethod
    def _validate_training_type(cls, v: str) -> str:
        return validate_enum_value(v, ModelTrainingType, "training_type")

    @field_validator("status")
    @classmethod
    def _validate_status(cls, v: str) -> str:
        return validate_enum_value(v, ModelTrainingStatus, "status")


class TrainingRecordCreate(TrainingRecordBase):
    """Schema for creating a new training record"""

    user_id: UUID
    course_id: Optional[UUID] = None
    # Declared only so a body that sends it is refused at body.attachments:
    # files are added through the upload route, which writes the stored shape.
    attachments: Optional[List[str]] = None

    @field_validator("attachments", mode="before")
    @classmethod
    def _refuse_attachments(cls, value: object) -> NoReturn:
        refuse_attachment_writes(RECORD_UPLOAD_ROUTE)


class TrainingRecordUpdate(RefusesNull):
    """Schema for updating a training record"""

    course_name: Optional[str] = Field(None, min_length=1, max_length=255)
    course_code: Optional[str] = Field(None, max_length=50)
    training_type: Optional[str] = None
    category_id: Optional[UUID] = None
    scheduled_date: Optional[date] = None
    completion_date: Optional[date] = None
    expiration_date: Optional[date] = None
    hours_completed: Optional[float] = Field(None, ge=0, le=FLOAT32_MAX)
    credit_hours: Optional[float] = Field(None, ge=0, le=FLOAT32_MAX)
    certification_number: Optional[str] = Field(None, max_length=100)
    issuing_agency: Optional[str] = Field(None, max_length=255)
    status: Optional[str] = None
    # See TrainingRecordBase.score: percentage or raw points, no upper cap.
    score: Optional[float] = Field(None, ge=0, le=FLOAT32_MAX)
    passing_score: Optional[float] = Field(None, ge=0, le=FLOAT32_MAX)
    passed: Optional[bool] = None
    instructor: Optional[str] = Field(None, max_length=255)
    location: Optional[str] = Field(None, max_length=255)
    notes: Optional[str] = None
    rank_at_completion: Optional[str] = Field(None, max_length=100)
    station_at_completion: Optional[str] = Field(None, max_length=100)

    # Declared only so a body that sends it is refused at body.attachments:
    # files are added through the upload route, which writes the stored shape.
    attachments: Optional[List[str]] = None

    @field_validator("attachments", mode="before")
    @classmethod
    def _refuse_attachments(cls, value: object) -> NoReturn:
        refuse_attachment_writes(RECORD_UPLOAD_ROUTE)

    @field_validator("training_type")
    @classmethod
    def _validate_training_type(cls, v: Optional[str]) -> Optional[str]:
        return validate_enum_value(v, ModelTrainingType, "training_type")

    @field_validator("status")
    @classmethod
    def _validate_status(cls, v: Optional[str]) -> Optional[str]:
        return validate_enum_value(v, ModelTrainingStatus, "status")

    null_refused = frozenset(
        {"course_name", "hours_completed", "status", "training_type"}
    )


class CertAlertSettings(BaseModel):
    """What the department's certification expiry alerts are set to do."""

    enabled: bool
    cc_chief_on_escalation: bool
    include_personal_email_on_final: bool


class CertAlertSettingsUpdate(BaseModel):
    """Change any of the three alert switches; an omitted one is left alone.

    A switch has no "cleared" state, so an explicit null is refused rather
    than read as off.
    """

    model_config = ConfigDict(extra="forbid")

    enabled: Optional[bool] = None
    cc_chief_on_escalation: Optional[bool] = None
    include_personal_email_on_final: Optional[bool] = None

    @model_validator(mode="after")
    def _no_null_switches(self) -> "CertAlertSettingsUpdate":
        for name in self.model_fields_set:
            if getattr(self, name) is None:
                raise ValueError(f"{name} must be true or false")
        return self


class TrainingRecordResponse(TrainingRecordBase, UTCResponseBase):
    """Schema for training record response"""

    # Narrows the base's field to the stored shape. The upload endpoint stores a dict per
    # attachment, so a record with one file made this endpoint fail response
    # validation and return a 500 — for the whole list, not just that record.
    attachments: Optional[List[TrainingAttachment]] = None

    @field_validator("attachments", mode="before")
    @classmethod
    def number_the_attachments(cls, v):
        """Stamp each attachment with its position.

        The stored entry's own id is carried through as it is; the position is
        added beside it for clients that still address entries by index. Legacy
        rows hold bare strings (the column's original shape) and are carried
        through as a file name.
        """
        if not isinstance(v, list):
            return v
        numbered = []
        for i, a in enumerate(v):
            if isinstance(a, dict):
                numbered.append({**a, "index": i})
            else:
                numbered.append({"index": i, "file_name": a})
        return numbered

    id: UUID
    organization_id: UUID
    user_id: UUID
    course_id: Optional[UUID] = None
    location_id: Optional[UUID] = None
    apparatus_id: Optional[UUID] = None
    external_provider_id: Optional[UUID] = None
    external_record_id: Optional[str] = None
    # Response only: the source is stamped by attendance finalize and is not
    # accepted on create or update, where a client could point a record at an
    # event it did not come from.
    source_event_id: Optional[UUID] = None
    # Response only, set by the void endpoint. The reason is the member's to
    # read: they are told of the void and see it on the record.
    voided_at: Optional[datetime] = None
    voided_by: Optional[UUID] = None
    void_reason: Optional[str] = None
    created_at: datetime
    updated_at: datetime
    created_by: Optional[UUID] = None
    # Response only, filled by the record lists (see
    # app/services/training_record_source.py): "provider", "imported" or
    # "logbook", and the label to show for it. None where a response does not
    # work it out, such as the reply to a create or an edit.
    source: Optional[str] = None
    source_label: Optional[str] = None

    model_config = _response_config


# Training Requirement Schemas


def _period_day_error(
    month: Optional[int], day: Optional[int], which: str
) -> Optional[str]:
    """Why ``month``/``day`` is not a day of the year, or None (TR2-32).

    Measured against a leap year, so February 29 is allowed: it is a real
    anchor, which the grader holds to the 28th in a year without one
    (``_clamped_date``). June 31 is no day at all, and the grader can only
    guess which day was meant.
    """
    if month is None or day is None:
        return None
    last = calendar.monthrange(2000, month)[1]
    if day > last:
        return f"{calendar.month_name[month]} has no day {day} ({which} of the period)"
    return None


_PERIOD_BOUNDARIES = (
    ("period_start_month", "period_start_day", "start"),
    ("period_end_month", "period_end_day", "end"),
)


def _check_period_days(model) -> None:
    for month_field, day_field, which in _PERIOD_BOUNDARIES:
        error = _period_day_error(
            getattr(model, month_field), getattr(model, day_field), which
        )
        if error:
            raise ValueError(error)


def moved_period_day_errors(stored, updates: dict) -> dict[str, str]:
    """Request key -> why, for each period boundary an edit moves onto a day
    its month does not have (TR2-32).

    Checked against the stored requirement rather than in the update schema:
    the editor resends every period value on each save, and a requirement
    stored before TR2-32 may still end "June 31". A boundary the edit leaves
    where it was is not refused, or such a requirement could never be renamed;
    the grader clamps it as it always has. A moved one is refused on the half
    that moved, the day when the day changed and otherwise the month, so the
    editor can flag that box and save the rest of the edit.
    """
    errors: dict[str, str] = {}
    for month_field, day_field, which in _PERIOD_BOUNDARIES:
        old_month = getattr(stored, month_field)
        old_day = getattr(stored, day_field)
        month = updates.get(month_field, old_month)
        day = updates.get(day_field, old_day)
        if (month, day) == (old_month, old_day):
            continue
        error = _period_day_error(month, day, which)
        if error:
            errors[day_field if day != old_day else month_field] = error
    return errors


class TrainingRequirementBase(BaseModel):
    """Base training requirement schema"""

    name: str = Field(..., min_length=1, max_length=255)
    description: Optional[str] = None
    requirement_type: RequirementType
    source: RequirementSource = RequirementSource.DEPARTMENT
    registry_name: Optional[str] = Field(None, max_length=100)
    registry_code: Optional[str] = Field(None, max_length=50)
    is_editable: bool = True
    # Opt-in: may imported/external training (e.g. Vector Solutions) auto-credit
    # this requirement by category? Off by default — in-house delivery only.
    allows_external_credit: bool = False
    # SESSION_ATTENDANCE: may a Chief override it for a member?
    allows_chief_override: bool = False
    # May shift attendance satisfy it on the Shift Compliance report? Omitted
    # on create, the model decides: on for a SHIFTS requirement, off otherwise.
    shift_credited: Optional[bool] = None
    # A shift-credited Hours or Shifts requirement may count time in one seat
    # only (owner decisions, 2026-11-26); None counts every shift.
    credited_seat: Optional[str] = Field(None, max_length=100)
    training_type: Optional[str] = None
    # Requirement quantities (field used depends on requirement_type)
    required_hours: Optional[float] = Field(None, ge=0, le=FLOAT32_MAX)
    required_courses: Optional[List[str]] = None
    required_shifts: Optional[int] = Field(None, ge=0, le=INT32_MAX)
    required_calls: Optional[int] = Field(None, ge=0, le=INT32_MAX)
    required_transports: Optional[int] = Field(None, ge=0, le=INT32_MAX)
    required_refusals: Optional[int] = Field(None, ge=0, le=INT32_MAX)
    # SESSION_ATTENDANCE: the share of the linked sessions to attend. Zero
    # would be met by attending nothing, so the floor is above it.
    required_attendance_pct: Optional[float] = Field(None, gt=0, le=100)
    evaluation_excludes_lowest_rating: bool = False
    required_call_types: Optional[List[str]] = None
    required_skills: Optional[List[str]] = None
    checklist_items: Optional[List[ChecklistItem]] = None

    @field_validator("checklist_items", mode="before")
    @classmethod
    def _coerce_checklist_items(cls, v):
        # Accepts the legacy bare-string form as well as objects, so older
        # clients and the built-in sample templates keep working.
        return coerce_checklist_items(v)

    passing_score: Optional[float] = Field(None, ge=0, le=100)
    max_attempts: Optional[int] = Field(None, ge=1, le=INT32_MAX)
    frequency: str
    year: Optional[int] = Field(None, ge=2020, le=2100)
    applies_to_all: bool = True
    required_roles: Optional[List[str]] = None
    required_positions: Optional[List[str]] = None
    required_membership_types: Optional[List[str]] = None
    # Grandfathering — see the model. No cutoff: applies to everyone. Cutoff
    # without a deadline: members who joined before it are exempt. Cutoff with
    # a deadline: they have until the deadline.
    new_member_cutoff_date: Optional[date] = None
    existing_member_deadline: Optional[date] = None
    start_date: Optional[date] = None
    due_date: Optional[date] = None
    time_limit_days: Optional[int] = Field(None, ge=1, le=INT32_MAX)
    # Due date calculation fields
    due_date_type: DueDateType = DueDateType.CALENDAR_PERIOD
    rolling_period_months: Optional[int] = Field(None, ge=1, le=120)  # 1-10 years
    period_start_month: int = Field(1, ge=1, le=12)  # Month period starts (1=January)
    period_start_day: int = Field(1, ge=1, le=31)  # Day period starts
    period_end_month: Optional[int] = Field(None, ge=1, le=12)  # Month period ends
    period_end_day: Optional[int] = Field(None, ge=1, le=31)  # Day period ends
    # Evaluation period boundary override (None = inherit org compliance setting;
    # True = count current month; False = stop at end of previous month)
    include_current_month: Optional[bool] = None
    # Freshness window: a completion older than this many days doesn't count
    recency_days: Optional[int] = Field(None, ge=1, le=3650)
    # Days out of compliance before the chief's monthly email names a member.
    # None never escalates; 0 escalates at the next month-end.
    escalate_after_days: Optional[int] = Field(None, ge=0, le=365)
    # Category requirements - training in these categories satisfies this requirement
    category_ids: Optional[List[str]] = None

    @field_validator("frequency")
    @classmethod
    def _validate_frequency(cls, v: str) -> str:
        return validate_enum_value(v, ModelRequirementFrequency, "frequency")

    @field_validator("training_type")
    @classmethod
    def _validate_training_type(cls, v: Optional[str]) -> Optional[str]:
        return validate_enum_value(v, ModelTrainingType, "training_type")


# The quantity field each requirement type needs to be satisfiable, plus a
# human-facing label for the warning shown on an under-configured requirement.
# A requirement whose type has no target (e.g. a Course requirement with no
# course linked) can never be genuinely completed — and before it was fixed it
# even read as 100%/compliant — so it must be caught at creation and flagged
# afterward.
_REQUIREMENT_QUANTITY_FIELDS = {
    RequirementType.HOURS: ("required_hours", "no hours target is set"),
    RequirementType.COURSES: ("required_courses", "no course is linked to it"),
    RequirementType.SHIFTS: ("required_shifts", "no shift count is set"),
    RequirementType.CALLS: ("required_calls", "no call count is set"),
    RequirementType.KNOWLEDGE_TEST: ("passing_score", "no passing score is set"),
    RequirementType.EVALUATED_SHIFTS: (
        "required_shifts",
        "no number of evaluated shifts is set",
    ),
    RequirementType.TRANSPORTS: ("required_transports", "no transport count is set"),
    RequirementType.REFUSALS: ("required_refusals", "no refusal count is set"),
    RequirementType.EVALUATED_CALLS: (
        "required_calls",
        "no number of evaluated calls is set",
    ),
    RequirementType.SESSION_ATTENDANCE: (
        "required_attendance_pct",
        "no attendance percentage is set",
    ),
}


def requirement_config_warning(obj: object) -> Optional[str]:
    """Return a warning when a requirement's type has no target to measure
    against (so it can never be completed), else ``None``.

    ``obj`` may be a Pydantic model or an ORM requirement — anything exposing
    ``requirement_type`` and the quantity fields. Shared by the response schema
    (to surface the warning to officers) and the create-time validator.
    """
    rtype = getattr(obj, "requirement_type", None)
    if rtype is None:
        return None
    spec = _REQUIREMENT_QUANTITY_FIELDS.get(rtype)
    if not spec:
        return None
    field_name, clause = spec
    if not getattr(obj, field_name, None):
        type_label = rtype.value if hasattr(rtype, "value") else str(rtype)
        return (
            f"This {type_label} requirement can't be completed — {clause}. "
            "Members won't earn credit until it's fixed."
        )
    return _unscoped_topic_warning(obj, rtype)


# Regulations that mandate training on one topic, keyed by the registry code
# the built-in requirement templates stamp. Those templates once created these
# as hours requirements of a bare training type, which an hour of anything of
# that type satisfies: two CAPCE medical courses imported as continuing
# education met "HIPAA Privacy & Security Awareness". The templates now create
# Courses requirements; requirements already created from the old ones are
# flagged rather than rewritten, because which library course is the HIPAA
# course is the department's call.
_SINGLE_TOPIC_REGISTRY_CODES = {
    "45 CFR 164.530(b)": "HIPAA",
    "29 CFR 1910.1030": "bloodborne pathogens",
    "29 CFR 1910.120": "hazmat",
}


def _unscoped_topic_warning(obj: object, rtype: object) -> Optional[str]:
    if rtype != RequirementType.HOURS:
        return None
    registry_code = getattr(obj, "registry_code", None)
    if registry_code is None:
        return None
    topic = _SINGLE_TOPIC_REGISTRY_CODES.get(registry_code)
    if topic is None:
        return None
    # Either filter narrows what counts (hours_record_counts), so a requirement
    # an officer already scoped to a category or course is left alone.
    if getattr(obj, "category_ids", None) or getattr(obj, "required_courses", None):
        return None
    return (
        f"Any training hour of the selected type counts toward this "
        f"requirement, not only {topic} training. Edit it into a Courses "
        f"requirement linked to your {topic} course."
    )


def grandfathering_error(
    new_member_cutoff_date: Optional[date],
    existing_member_deadline: Optional[date],
) -> Optional[str]:
    """Why a cutoff/deadline pair is invalid, or None.

    A deadline without a cutoff names no group of "existing members" for it to
    protect, so it would silently do nothing. Shared by the create schema and
    the update endpoint, which validates the merged row rather than the patch.
    """
    if existing_member_deadline and not new_member_cutoff_date:
        return (
            "existing_member_deadline needs new_member_cutoff_date: set the date "
            "that separates existing members from new ones"
        )
    return None


class TrainingRequirementCreate(TrainingRequirementBase):
    """Schema for creating a new training requirement"""

    # On create and update only, never the base: a response must still
    # serialize a requirement stored with such a day before this check.
    @model_validator(mode="after")
    def validate_period_days(self) -> "TrainingRequirementCreate":
        _check_period_days(self)
        return self

    @model_validator(mode="after")
    def validate_grandfathering(self) -> "TrainingRequirementCreate":
        error = grandfathering_error(
            self.new_member_cutoff_date, self.existing_member_deadline
        )
        if error:
            raise ValueError(error)
        return self

    @model_validator(mode="after")
    def validate_quantity_for_type(self) -> "TrainingRequirementCreate":
        """Ensure the relevant quantity field is set for the requirement type."""
        spec = _REQUIREMENT_QUANTITY_FIELDS.get(self.requirement_type)
        if spec:
            field_name, _ = spec
            if not getattr(self, field_name, None):
                raise ValueError(
                    f"{field_name} is required for requirement_type "
                    f"'{self.requirement_type.value}'"
                )
        return self


class RequirementChangeScope(str, Enum):
    """Who an edit to a requirement applies to."""

    # Edit the requirement in place — everyone it grades sees the change.
    EVERYONE = "everyone"
    # Keep the original for members who joined before ``effective_date`` and
    # create a copy carrying the edit for everyone who joined on or after it.
    NEW_MEMBERS_ONLY = "new_members_only"


class TrainingRequirementUpdate(RefusesNull):
    """Schema for updating a training requirement"""

    # Not stored: tells the endpoint whether to edit in place or split. The
    # default keeps the behavior every existing client was written against.
    apply_to: RequirementChangeScope = RequirementChangeScope.EVERYONE
    # With NEW_MEMBERS_ONLY: members who joined on or after this date get the
    # edited standard. Defaults to the department's today.
    effective_date: Optional[date] = None

    name: Optional[str] = Field(None, min_length=1, max_length=255)
    description: Optional[str] = None
    requirement_type: Optional[RequirementType] = None
    source: Optional[RequirementSource] = None
    registry_name: Optional[str] = Field(None, max_length=100)
    registry_code: Optional[str] = Field(None, max_length=50)
    is_editable: Optional[bool] = None
    allows_external_credit: Optional[bool] = None
    allows_chief_override: Optional[bool] = None
    shift_credited: Optional[bool] = None
    # null clears the seat, so the requirement counts every shift again.
    credited_seat: Optional[str] = Field(None, max_length=100)
    training_type: Optional[str] = None
    required_hours: Optional[float] = Field(None, ge=0, le=FLOAT32_MAX)
    required_courses: Optional[List[str]] = None
    required_shifts: Optional[int] = Field(None, ge=0, le=INT32_MAX)
    required_calls: Optional[int] = Field(None, ge=0, le=INT32_MAX)
    required_transports: Optional[int] = Field(None, ge=0, le=INT32_MAX)
    required_refusals: Optional[int] = Field(None, ge=0, le=INT32_MAX)
    # SESSION_ATTENDANCE: the share of the linked sessions to attend. Zero
    # would be met by attending nothing, so the floor is above it.
    required_attendance_pct: Optional[float] = Field(None, gt=0, le=100)
    evaluation_excludes_lowest_rating: Optional[bool] = None
    required_call_types: Optional[List[str]] = None
    required_skills: Optional[List[str]] = None
    checklist_items: Optional[List[ChecklistItem]] = None

    @field_validator("checklist_items", mode="before")
    @classmethod
    def _coerce_checklist_items(cls, v):
        # Accepts the legacy bare-string form as well as objects, so older
        # clients and the built-in sample templates keep working.
        return coerce_checklist_items(v)

    passing_score: Optional[float] = Field(None, ge=0, le=100)
    max_attempts: Optional[int] = Field(None, ge=1, le=INT32_MAX)
    frequency: Optional[str] = None
    year: Optional[int] = Field(None, ge=2020, le=2100)
    applies_to_all: Optional[bool] = None
    required_roles: Optional[List[str]] = None
    required_positions: Optional[List[str]] = None
    required_membership_types: Optional[List[str]] = None
    new_member_cutoff_date: Optional[date] = None
    existing_member_deadline: Optional[date] = None
    start_date: Optional[date] = None
    due_date: Optional[date] = None
    time_limit_days: Optional[int] = Field(None, ge=1, le=INT32_MAX)
    # Due date calculation fields
    due_date_type: Optional[DueDateType] = None
    rolling_period_months: Optional[int] = Field(None, ge=1, le=120)
    period_start_month: Optional[int] = Field(None, ge=1, le=12)
    period_start_day: Optional[int] = Field(None, ge=1, le=31)
    period_end_month: Optional[int] = Field(None, ge=1, le=12)
    period_end_day: Optional[int] = Field(None, ge=1, le=31)
    include_current_month: Optional[bool] = None
    recency_days: Optional[int] = Field(None, ge=1, le=3650)
    escalate_after_days: Optional[int] = Field(None, ge=0, le=365)
    category_ids: Optional[List[str]] = None
    active: Optional[bool] = None

    @field_validator("frequency")
    @classmethod
    def _validate_frequency(cls, v: Optional[str]) -> Optional[str]:
        return validate_enum_value(v, ModelRequirementFrequency, "frequency")

    @field_validator("shift_credited")
    @classmethod
    def _shift_credited_not_null(cls, v: Optional[bool]) -> Optional[bool]:
        # Runs only when the key is sent. The column is NOT NULL, and there is
        # no "cleared" state for a yes/no flag to fall back to.
        if v is None:
            raise ValueError("shift_credited must be true or false")
        return v

    @field_validator("training_type")
    @classmethod
    def _validate_training_type(cls, v: Optional[str]) -> Optional[str]:
        return validate_enum_value(v, ModelTrainingType, "training_type")

    null_refused = frozenset(
        {
            "active",
            "allows_chief_override",
            "allows_external_credit",
            "applies_to_all",
            "due_date_type",
            "evaluation_excludes_lowest_rating",
            "frequency",
            "is_editable",
            "name",
            "period_start_day",
            "period_start_month",
            "requirement_type",
            "source",
        }
    )


class RequirementOverrideCreate(BaseModel):
    """A Chief's override of a session-attendance requirement for one member.

    The member counts as meeting the requirement whenever it is graded as of
    a date from ``start_date`` to ``end_date``.
    """

    user_id: UUID
    start_date: date
    end_date: date
    reason: str = Field(..., min_length=1, max_length=2000)

    @field_validator("reason")
    @classmethod
    def _reason_not_blank(cls, v: str) -> str:
        if not v.strip():
            raise ValueError("A reason is required")
        return v.strip()

    @model_validator(mode="after")
    def _dates_in_order(self) -> "RequirementOverrideCreate":
        if self.end_date < self.start_date:
            raise ValueError("The end date must be on or after the start date")
        return self


class RequirementOverrideResponse(UTCResponseBase):
    id: str
    requirement_id: str
    user_id: str
    member_name: str
    start_date: date
    end_date: date
    reason: str
    granted_by_name: Optional[str] = None
    granted_at: datetime
    revoked_at: Optional[datetime] = None
    revoked_by_name: Optional[str] = None


class TrainingRequirementReference(BaseModel):
    """One kind of record naming a requirement, as a delete dialog lists it."""

    kind: str
    label: str
    count: int
    # What a permanent delete does to these rows: "removed" (deleted with the
    # requirement) or "unlinked" (kept, without the reference).
    on_delete: Literal["removed", "unlinked"]


class TrainingRequirementDeletionImpact(BaseModel):
    """What uses a requirement, so an officer can choose how to delete it.

    ``total`` of zero means an ordinary delete removes it outright; anything
    else means an ordinary delete deactivates it, and only a permanent delete
    removes it.
    """

    requirement_id: UUID
    name: str
    active: bool
    total: int
    references: List[TrainingRequirementReference]


class TrainingRequirementResponse(TrainingRequirementBase, UTCResponseBase):
    """Schema for training requirement response"""

    id: UUID
    organization_id: UUID
    active: bool
    shift_credited: bool = False
    created_at: datetime
    updated_at: datetime
    created_by: Optional[UUID] = None
    # Read-only: set by a "new members only" edit on the original, which then
    # grades only members who joined before this date.
    applies_to_joined_before: Optional[date] = None
    # Non-blocking flag: set when the requirement has no target for its type
    # (e.g. a Course requirement with no course linked). Surfaced in the officer
    # UI so a requirement that can never be completed is caught, even though
    # editing into that state isn't blocked.
    config_warning: Optional[str] = None

    model_config = _response_config

    @model_validator(mode="after")
    def _compute_config_warning(self) -> "TrainingRequirementResponse":
        if self.config_warning is None:
            self.config_warning = requirement_config_warning(self)
        return self


# Training Statistics and Reports


class ExpiringCertificate(BaseModel):
    """A member's current certificate that runs out within 90 days"""

    id: UUID
    course_name: str
    expiration_date: date


class UserTrainingStats(BaseModel):
    """Training statistics for a user"""

    user_id: UUID
    total_hours: float
    hours_this_year: float
    total_certifications: int
    active_certifications: int
    expiring_soon: int  # Within 90 days
    # The certificates ``expiring_soon`` counts, soonest first.
    expiring_certificates: list[ExpiringCertificate]
    expired: int
    completed_courses: int


class TrainingHoursSummary(BaseModel):
    """Summary of training hours by type"""

    training_type: str
    total_hours: float
    record_count: int


class TrainingReport(BaseModel):
    """Comprehensive training report"""

    user_id: Optional[UUID] = None
    start_date: date
    end_date: date
    total_hours: float
    hours_by_type: List[TrainingHoursSummary]
    records: List[TrainingRecordResponse]
    requirements_met: List[UUID]
    requirements_pending: List[UUID]
    # The department's membership tiers were malformed, so this report graded
    # the member without any tier's training exemption.
    tier_exemptions_unreadable: bool = False


class RequirementProgress(BaseModel):
    """Progress towards a training requirement"""

    requirement_id: UUID
    requirement_name: str
    required_hours: Optional[float]
    completed_hours: float
    percentage_complete: float
    is_complete: bool
    due_date: Optional[date]
    due_date_type: Optional[DueDateType] = None
    days_until_due: Optional[int] = None  # Negative if overdue
    # Set when an existing member is inside the requirement's catch-up period
    # and has not met it yet; due_date then carries the same date.
    catch_up_deadline: Optional[date] = None
    # A session-attendance requirement no session of which has been held yet:
    # neither complete nor incomplete (workflow review W80-9).
    not_applicable: bool = False


class ComplianceSummary(BaseModel):
    """Compliance summary for a member's profile card"""

    user_id: UUID
    requirements_met: int
    requirements_total: int
    # Shown for information; they do not drive compliance_status. They count
    # every certificate record, including ones a renewal has superseded.
    certs_expiring_soon: int  # Within 90 days
    # The certificates ``certs_expiring_soon`` counts, soonest first.
    expiring_certificates: list[ExpiringCertificate]
    certs_expired: int
    # The member's compliance matrix standing in traffic-light form:
    # compliant "green", at_risk "yellow", non_compliant "red",
    # "not_applicable"; "exempt" for a compliance-exempt member, graded all
    # the same; or "not_current_member" for one who has left, graded as of
    # ``graded_as_of``.
    compliance_status: str
    # "Compliant", "At Risk", "Non-Compliant", "Exempt", "Not Applicable",
    # "Not a Current Member"
    compliance_label: str
    hours_this_year: float
    active_certifications: int
    is_exempt: bool = False
    # Set for a member who has left: the last day they served, through which
    # requirements_met / requirements_total were graded. None for a current
    # member, graded as of today.
    graded_as_of: Optional[date] = None


# ============================================
# External Training Integration Schemas
# ============================================


class ExternalProviderType(str, Enum):
    """Supported external training providers"""

    VECTOR_SOLUTIONS = "vector_solutions"
    TARGET_SOLUTIONS = "target_solutions"
    LEXIPOL = "lexipol"
    I_AM_RESPONDING = "i_am_responding"
    CUSTOM_API = "custom_api"


class SyncStatus(str, Enum):
    """Status of sync operations"""

    PENDING = "pending"
    IN_PROGRESS = "in_progress"
    COMPLETED = "completed"
    FAILED = "failed"
    PARTIAL = "partial"


# External Training Provider Schemas


# Daily review time for external training auto-sync: 24-hour HH:MM.
_REVIEW_TIME_PATTERN = re.compile(r"([01]?\d|2[0-3]):([0-5]\d)")


class ExternalProviderConfig(BaseModel):
    """Provider-specific configuration"""

    # Vector Solutions / TargetSolutions specific
    site_id: Optional[str] = (
        None  # Required for Vector Solutions - the TS site identifier
    )
    page_size: Optional[int] = Field(
        None, ge=1, le=1000
    )  # Max records per page (VS max: 1000)
    date_filter_param: Optional[str] = None  # Custom date filter parameter name

    # General endpoint overrides
    records_endpoint: Optional[str] = None  # Override default records endpoint path
    categories_endpoint: Optional[str] = (
        None  # Override default categories endpoint path
    )
    test_endpoint: Optional[str] = None  # Override default connection test endpoint

    # Custom API support
    param_mapping: Optional[dict] = (
        None  # Map standard param names to provider-specific names
    )
    field_mapping: Optional[dict] = (
        None  # Map standard field names to provider-specific names
    )
    records_path: Optional[str] = (
        None  # JSON path to records array in response (e.g. "data.records")
    )
    additional_headers: Optional[dict] = None

    # Daily long-range review time ("HH:MM", org timezone). Frequent pulls
    # run every sync_interval_hours; read by review_time_for.
    review_time: Optional[str] = None

    @field_validator("review_time")
    @classmethod
    def validate_review_time(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        match = _REVIEW_TIME_PATTERN.fullmatch(value.strip())
        if not match:
            raise ValueError(
                "Review time must be a 24-hour HH:MM value, e.g. 02:00 or 18:30"
            )
        return f"{int(match.group(1)):02d}:{match.group(2)}"

    @field_validator("records_endpoint", "categories_endpoint", "test_endpoint")
    @classmethod
    def validate_endpoint_path(cls, value: Optional[str]) -> Optional[str]:
        if value is not None:
            relative_endpoint(value)
        return value


def _reject_credentials_in_url(value: Optional[str]) -> Optional[str]:
    """Refuse a provider URL that carries a credential in its query string.

    TargetSolutions issues its Training Records API as one URL with ``key=`` and
    ``secret=`` in it, so pasting that whole URL is the natural mistake. The
    base URL is stored in plain text and returned by the API, unlike the
    encrypted api_key/api_secret fields the values belong in.
    """
    if value is not None and redact_url_secrets(value) != value:
        raise ValueError(
            "The API base URL must not contain a key, secret or token. Enter "
            "the address without its query string and put each credential in "
            "its own field."
        )
    return value


class ExternalTrainingProviderBase(BaseModel):
    """Base external training provider schema"""

    name: str = Field(..., min_length=1, max_length=255)
    provider_type: ExternalProviderType
    description: Optional[str] = None
    api_base_url: Optional[str] = Field(None, max_length=500)
    auth_type: str = Field("api_key", pattern=r"^(api_key|oauth2|basic)$")
    config: Optional[ExternalProviderConfig] = None
    auto_sync_enabled: bool = False
    sync_interval_hours: int = Field(24, ge=1, le=168)  # 1 hour to 1 week
    default_category_id: Optional[UUID] = None

    @field_validator("api_base_url")
    @classmethod
    def validate_api_base_url(cls, value: Optional[str]) -> Optional[str]:
        return _reject_credentials_in_url(value)


class ExternalTrainingProviderCreate(ExternalTrainingProviderBase):
    """Schema for creating a new external training provider"""

    api_key: Optional[str] = None
    api_secret: Optional[str] = None
    client_id: Optional[str] = Field(None, max_length=255)
    client_secret: Optional[str] = None


class ExternalTrainingProviderUpdate(RefusesNull):
    """Schema for updating an external training provider"""

    name: Optional[str] = Field(None, min_length=1, max_length=255)
    description: Optional[str] = None
    api_base_url: Optional[str] = Field(None, max_length=500)
    api_key: Optional[str] = None
    api_secret: Optional[str] = None
    client_id: Optional[str] = Field(None, max_length=255)
    client_secret: Optional[str] = None
    auth_type: Optional[str] = Field(None, pattern=r"^(api_key|oauth2|basic)$")
    config: Optional[ExternalProviderConfig] = None
    auto_sync_enabled: Optional[bool] = None
    sync_interval_hours: Optional[int] = Field(None, ge=1, le=168)
    default_category_id: Optional[UUID] = None
    active: Optional[bool] = None

    @field_validator("api_base_url")
    @classmethod
    def validate_api_base_url(cls, value: Optional[str]) -> Optional[str]:
        return _reject_credentials_in_url(value)

    null_refused = frozenset(
        {"active", "auth_type", "auto_sync_enabled", "sync_interval_hours"}
    )


class ExternalTrainingProviderResponse(ExternalTrainingProviderBase, UTCResponseBase):
    """Schema for external training provider response"""

    id: UUID
    organization_id: UUID
    active: bool
    connection_verified: bool
    last_connection_test: Optional[datetime] = None
    connection_error: Optional[str] = None
    last_sync_at: Optional[datetime] = None
    next_sync_at: Optional[datetime] = None
    created_at: datetime
    updated_at: datetime
    created_by: Optional[UUID] = None
    # Note: api_key, api_secret, client_secret are never returned for security

    @field_validator("config", mode="after")
    @classmethod
    def _redact_additional_headers(
        cls, value: Optional[ExternalProviderConfig]
    ) -> Optional[ExternalProviderConfig]:
        """``additional_headers`` is an admin-defined header map that can
        carry a credential (e.g. a custom auth header some LMS integrations
        require outside the dedicated api_key/api_secret fields) — the same
        "never echoed back" convention this schema already applies to those
        fields, extended to an arbitrary-keyed dict where a fixed field list
        can't cover it. Keys are kept so the admin UI can still show which
        headers are configured; values are replaced with a fixed marker."""
        if value is not None and value.additional_headers:
            value = value.model_copy(
                update={
                    "additional_headers": {
                        key: REDACTED_SECRET for key in value.additional_headers
                    }
                }
            )
        return value

    model_config = _response_config


# External Category Mapping Schemas


class ExternalCategoryMappingBase(BaseModel):
    """Base external category mapping schema"""

    external_category_id: str = Field(..., max_length=255)
    external_category_name: str = Field(..., max_length=255)
    external_category_code: Optional[str] = Field(None, max_length=100)
    internal_category_id: Optional[UUID] = None


class ExternalCategoryMappingUpdate(BaseModel):
    """Schema for updating an external category mapping"""

    internal_category_id: Optional[UUID] = None
    is_mapped: Optional[bool] = None


class ExternalCategoryMappingResponse(ExternalCategoryMappingBase, UTCResponseBase):
    """Schema for external category mapping response"""

    id: UUID
    provider_id: UUID
    organization_id: UUID
    is_mapped: bool
    auto_mapped: bool
    created_at: datetime
    updated_at: datetime
    mapped_by: Optional[UUID] = None
    # Include internal category details for convenience
    internal_category_name: Optional[str] = None

    model_config = _response_config


# External User Mapping Schemas


class ExternalUserMappingBase(BaseModel):
    """Base external user mapping schema"""

    external_user_id: str = Field(..., max_length=255)
    external_username: Optional[str] = Field(None, max_length=255)
    external_email: Optional[str] = Field(None, max_length=255)
    external_name: Optional[str] = Field(None, max_length=255)
    internal_user_id: Optional[UUID] = None


class ExternalUserMappingUpdate(BaseModel):
    """Schema for updating an external user mapping"""

    internal_user_id: Optional[UUID] = None
    is_mapped: Optional[bool] = None


class ExternalUserMappingResponse(ExternalUserMappingBase, UTCResponseBase):
    """Schema for external user mapping response"""

    id: UUID
    provider_id: UUID
    organization_id: UUID
    is_mapped: bool
    auto_mapped: bool
    created_at: datetime
    updated_at: datetime
    mapped_by: Optional[UUID] = None
    # Include internal user details for convenience
    internal_user_name: Optional[str] = None
    internal_user_email: Optional[str] = None

    model_config = _response_config


# Sync Log Schemas


class ExternalTrainingSyncLogResponse(UTCResponseBase):
    """Schema for external training sync log response"""

    id: UUID
    provider_id: UUID
    organization_id: UUID
    sync_type: str
    status: SyncStatus
    started_at: datetime
    completed_at: Optional[datetime] = None
    records_fetched: int
    records_imported: int
    records_updated: int
    records_skipped: int
    records_failed: int
    error_message: Optional[str] = None
    sync_from_date: Optional[date] = None
    sync_to_date: Optional[date] = None
    created_at: datetime
    initiated_by: Optional[UUID] = None

    model_config = _response_config


# External Training Import Schemas


class ExternalTrainingImportResponse(UTCResponseBase):
    """Schema for external training import response"""

    id: UUID
    provider_id: UUID
    organization_id: UUID
    sync_log_id: Optional[UUID] = None
    external_record_id: str
    external_user_id: Optional[str] = None
    course_title: str
    course_code: Optional[str] = None
    description: Optional[str] = None
    duration_minutes: Optional[int] = None
    credit_hours: Optional[float] = None
    completion_date: Optional[datetime] = None
    score: Optional[float] = None
    passed: Optional[bool] = None
    external_category_name: Optional[str] = None
    training_record_id: Optional[UUID] = None
    user_id: Optional[UUID] = None
    import_status: str
    import_error: Optional[str] = None
    imported_at: Optional[datetime] = None
    created_at: datetime
    updated_at: datetime

    model_config = _response_config


# Sync Request/Response Schemas


class SyncRequest(BaseModel):
    """Request to trigger a sync operation"""

    sync_type: str = Field("incremental", pattern=r"^(full|incremental)$")
    from_date: Optional[date] = None  # For incremental sync
    to_date: Optional[date] = None


class SyncResponse(BaseModel):
    """Response after initiating a sync"""

    sync_log_id: Optional[UUID] = None  # May be None for background tasks
    status: SyncStatus
    message: str
    records_fetched: int = 0
    records_imported: int = 0
    records_failed: int = 0


class ExternalCourseMappingUpdate(BaseModel):
    """Map a provider course to a library course; an explicit null unmaps."""

    internal_course_id: Optional[UUID] = None


class ExternalCourseMappingResponse(BaseModel):
    """A provider course id, the library course it maps to, and a suggestion"""

    id: UUID
    provider_id: UUID
    organization_id: UUID
    external_course_id: str
    external_course_name: str
    internal_course_id: Optional[UUID] = None
    internal_course_name: Optional[str] = None
    is_mapped: bool
    suggested_course_id: Optional[UUID] = None
    suggested_course_name: Optional[str] = None
    members_completed: int = 0
    records_updated: Optional[int] = None


class ReportUploadResponse(BaseModel):
    """Result of uploading a provider's completions report by hand"""

    sync_log_id: UUID
    status: SyncStatus
    message: str
    rows_in_report: int
    new_rows: int
    updated_rows: int
    failed_rows: int
    training_records_created: int
    awaiting_member: int


class TestConnectionResponse(BaseModel):
    """Response after testing provider connection"""

    success: bool
    message: str
    details: Optional[dict] = None


class ImportRecordRequest(BaseModel):
    """Request to import a specific external record"""

    external_import_id: UUID
    user_id: UUID  # Internal user to assign record to
    category_id: Optional[UUID] = None  # Override category


class BulkImportRequest(BaseModel):
    """Request to bulk import external records"""

    external_import_ids: List[UUID] = Field(..., max_length=500)
    auto_map_users: bool = True  # Try to match users by email
    default_category_id: Optional[UUID] = None


class ImportMatchedResponse(BaseModel):
    """Result of importing every pending record whose member is known"""

    imported: int
    failed: int


class BulkImportResponse(BaseModel):
    """Response after bulk import"""

    total: int
    imported: int
    skipped: int
    failed: int
    errors: List[str]
    # Rows skipped as already recorded or held for review, with the reason.
    notices: List[str] = []


# ============================================
# Historical Training Import Schemas
# ============================================

# The most rows one training CSV may hold (owner decision 2026-12-20). Every
# row is matched, checked for repeats and read for hours inside the request,
# so the count bounds that work; a department splits a larger history into
# several files. The preview's rows sent back to /import/recheck and
# /import/confirm are held to the same number.
MAX_TRAINING_CSV_ROWS = 5000


class HistoricalImportParsedRow(BaseModel):
    """A single parsed row from the CSV with match status"""

    row_number: int = Field(..., ge=1, le=INT32_MAX)
    email: Optional[str] = None
    membership_number: Optional[str] = None
    member_name: Optional[str] = None  # Display name from CSV (if available)
    user_id: Optional[str] = None  # Matched internal user ID
    matched_member_name: Optional[str] = None  # Name from system for matched user
    member_matched: bool = False
    course_name: str
    course_code: Optional[str] = None
    course_matched: bool = False
    matched_course_id: Optional[str] = None
    training_type: Optional[str] = None
    completion_date: Optional[date] = None
    expiration_date: Optional[date] = None
    hours_completed: Optional[float] = Field(None, ge=0, le=FLOAT32_MAX)
    credit_hours: Optional[float] = Field(None, ge=0, le=FLOAT32_MAX)
    certification_number: Optional[str] = None
    issuing_agency: Optional[str] = None
    instructor: Optional[str] = None
    location: Optional[str] = None
    score: Optional[float] = Field(None, ge=-FLOAT32_MAX, le=FLOAT32_MAX)
    passed: Optional[bool] = None
    notes: Optional[str] = None
    errors: List[str] = []
    # Matches a record already accepted (or an earlier row of the same file)
    # with the same hours: not imported, and this says why.
    duplicate_reason: Optional[str] = Field(None, max_length=500)
    # Matches one by member, course and date but with different hours: held
    # until the officer sets import_anyway (owner decision 2026-12-15).
    review_reason: Optional[str] = Field(None, max_length=500)
    # The catalog course the review reason was found under (None when it was
    # matched by name alone). The reason's text does not name the course, so
    # re-checking after a remap compares this too before keeping an approval.
    review_course_id: Optional[str] = Field(None, max_length=36)
    import_anyway: bool = False


class UnmatchedCourse(BaseModel):
    """A course from the CSV that doesn't match any existing course"""

    csv_course_name: str
    csv_course_code: Optional[str] = None
    occurrences: int = 1


class HistoricalImportParseResponse(BaseModel):
    """Response from parsing a historical training CSV"""

    total_rows: int
    valid_rows: int
    members_matched: int
    members_unmatched: int
    courses_matched: int
    unmatched_courses: List[UnmatchedCourse]
    column_headers: List[str]
    rows: List[HistoricalImportParsedRow]
    parse_errors: List[str] = []


class CourseMappingEntry(BaseModel):
    """Maps a CSV course to an existing course or creates a new one"""

    csv_course_name: str
    action: str = Field(..., pattern=r"^(map_existing|create_new|skip)$")
    existing_course_id: Optional[str] = None  # If action == map_existing
    new_training_type: Optional[str] = None  # If action == create_new


class HistoricalImportConfirmRequest(BaseModel):
    """Request to confirm and execute a historical import"""

    rows: List[HistoricalImportParsedRow] = Field(..., max_length=MAX_TRAINING_CSV_ROWS)
    course_mappings: List[CourseMappingEntry] = []
    default_training_type: str = "continuing_education"
    default_status: str = "completed"

    # The two defaults belong to the request, not to a row, and every row
    # falls back to them; a bad one can only fail the whole import, so it is
    # refused up front. Row-level values are checked per row (TR-17).
    @field_validator("default_training_type")
    @classmethod
    def _validate_default_training_type(cls, v: str) -> str:
        return validate_enum_value(v, ModelTrainingType, "default_training_type") or v

    @field_validator("default_status")
    @classmethod
    def _validate_default_status(cls, v: str) -> str:
        return validate_enum_value(v, ModelTrainingStatus, "default_status") or v


class HistoricalImportRecheckResponse(BaseModel):
    """The rows again, checked against the courses they were mapped to."""

    rows: List[HistoricalImportParsedRow]


class HistoricalImportResult(BaseModel):
    """Result of a confirmed historical import"""

    total: int
    imported: int
    skipped: int
    failed: int
    errors: List[str]
    # Rows skipped as already recorded or held for review, with the reason.
    notices: List[str] = []


# ============================================
# Bulk Training Record Creation
# ============================================


class BulkTrainingRecordEntry(BaseModel):
    """A single entry in a bulk training record creation request"""

    user_id: UUID
    course_name: str = Field(..., min_length=1, max_length=255)
    course_code: Optional[str] = Field(None, max_length=50)
    course_id: Optional[UUID] = None
    category_id: Optional[UUID] = None
    training_type: str = "continuing_education"
    completion_date: Optional[date] = None
    expiration_date: Optional[date] = None
    hours_completed: float = Field(..., ge=0, le=FLOAT32_MAX)
    credit_hours: Optional[float] = Field(None, ge=0, le=FLOAT32_MAX)
    certification_number: Optional[str] = Field(None, max_length=100)
    issuing_agency: Optional[str] = Field(None, max_length=255)
    status: str = "completed"
    # A percentage or a raw point total, as on TrainingRecordBase.
    score: Optional[float] = Field(None, ge=0, le=FLOAT32_MAX)
    passing_score: Optional[float] = Field(None, ge=0, le=FLOAT32_MAX)
    passed: Optional[bool] = None
    instructor: Optional[str] = Field(None, max_length=255)
    location: Optional[str] = Field(None, max_length=255)
    notes: Optional[str] = None


class BulkTrainingRecordCreate(BaseModel):
    """Request to create training records for multiple members at once"""

    records: List[BulkTrainingRecordEntry] = Field(..., min_length=1, max_length=500)
    skip_duplicates: bool = (
        False  # If True, silently skip duplicates instead of flagging
    )
    override_duplicates: bool = False  # If True, create even if duplicates detected


class DuplicateWarning(BaseModel):
    """Warning about a potential duplicate training record"""

    user_id: UUID
    course_name: str
    completion_date: Optional[date] = None
    existing_record_id: UUID
    existing_completion_date: Optional[date] = None
    message: str


class BulkTrainingRecordResult(BaseModel):
    """Result of a bulk training record creation"""

    total: int
    created: int
    skipped: int
    failed: int
    duplicate_warnings: List[DuplicateWarning] = []
    errors: List[str] = []
    created_record_ids: List[str] = []


# Course links: unlinked records' names, linked to library courses


class CourseLinkCourse(BaseModel):
    id: UUID
    name: str
    code: Optional[str] = None

    model_config = _response_config


class CourseLinkSpelling(BaseModel):
    name: str
    records: int


class CourseLinkName(BaseModel):
    """One name unlinked records carry, its spellings grouped together."""

    key: str
    label: str
    spellings: List[CourseLinkSpelling]
    records: int
    members: int
    first_date: Optional[date] = None
    last_date: Optional[date] = None
    suggested_course: Optional[CourseLinkCourse] = None


class CourseLinksView(BaseModel):
    items: List[CourseLinkName]
    total: int
    offset: int
    limit: int
    # Across every name, not just this page: what "Link all suggested" does.
    suggested_names: int
    suggested_records: int
    courses: List[CourseLinkCourse]


class DoubleCreditRecord(BaseModel):
    """One side of a possible double credit."""

    id: str
    course_name: str
    course_id: Optional[str] = None
    completion_date: Optional[date] = None
    hours_completed: float
    source_event_id: Optional[str] = None


class DoubleCreditPair(BaseModel):
    """A finalize's record and the member's own record it may repeat."""

    id: str
    user_id: str
    member_name: str
    # "same_course" or "same_name" (equal match keys).
    match_reason: str
    detected_at: datetime
    event_record: DoubleCreditRecord
    other_record: DoubleCreditRecord
    # The other record came from an approved self-report, or an import wrote it;
    # neither means an officer entered it.
    other_from_self_report: bool
    other_imported: bool = False


class DoubleCreditView(BaseModel):
    items: List[DoubleCreditPair]
    total: int


class CourseLinkRequest(BaseModel):
    key: str = Field(..., min_length=1, max_length=255)
    course_id: UUID


class CourseLinkResult(BaseModel):
    names: int
    records: int


class CourseLinkHistoryItem(BaseModel):
    """One past link, for the Course Links screen's history."""

    id: UUID
    course_id: Optional[UUID] = None
    course_name: str
    label: str
    record_count: int
    linked_by_name: Optional[str] = None
    linked_at: datetime
    undone_at: Optional[datetime] = None
    undone_by_name: Optional[str] = None


class CourseLinkHistory(BaseModel):
    items: List[CourseLinkHistoryItem]
    total: int
    offset: int
    limit: int


class CourseUnlinkResult(BaseModel):
    reverted: int
    # Records changed since the link, or linked to another course by hand:
    # they keep their course.
    kept: int
