"""
Forms Pydantic Schemas

Request and response schemas for forms-related endpoints,
including public forms and cross-module integrations.
"""

import re
from datetime import datetime
from typing import Any, Dict, List, Optional
from uuid import UUID

from pydantic import (
    BaseModel,
    ConfigDict,
    EmailStr,
    Field,
    ValidationInfo,
    field_validator,
)

from app.models.forms import (
    APPLICANT_FIELDS,
    FieldType,
    FormCategory,
    FormStatus,
    IntegrationTarget,
    IntegrationType,
)
from app.schemas.base import SUBMISSION_KEY_PATTERN, UTCResponseBase
from app.schemas.column_bounds import INT32_MAX, INT32_MIN

_response_config = ConfigDict(from_attributes=True)

# Each address gets its own copy of every submission's email.
MAX_NOTIFICATION_EMAILS = 20

# category / status / field_type / target_module / integration_type map to strict
# MySQL ENUM columns, but were typed as free str and inserted raw (create_form/
# create_field's **data, update_* setattr loops) — an out-of-set value passed
# Pydantic, reached MySQL, and 500'd (FORM2-1, the B1 latent-500 class). The prior
# `category` validator normalized case but did NOT reject unknowns, so it didn't
# actually prevent the 500. These helpers normalize AND validate → clean 422.
_FORM_CATEGORIES = {e.value for e in FormCategory}
_FORM_STATUSES = {e.value for e in FormStatus}
_FIELD_TYPES = {e.value for e in FieldType}
_INTEGRATION_TARGETS = {e.value for e in IntegrationTarget}
_INTEGRATION_TYPES = {e.value for e in IntegrationType}
_APPLICANT_FIELDS = set(APPLICANT_FIELDS)


def _enum_check(valid: set, field: str):
    def _check(value):
        if value is None:
            return value
        normalized = value.lower() if isinstance(value, str) else value
        if normalized not in valid:
            raise ValueError(
                f"Invalid {field} '{value}'. Must be one of: "
                f"{', '.join(sorted(valid))}"
            )
        return normalized

    return _check


def _reject_null(value: Any, info: ValidationInfo) -> Any:
    """Refuse an explicit ``null`` for a flag whose column is nullable.

    These columns allow NULL but their response fields are plain ``bool``, so
    ``apply_updates`` stores the NULL, the commit succeeds, and serializing the
    row then fails: the form's detail view and list answer 500 until the row is
    repaired by hand. A NULL ``require_authentication`` is also read as falsy by
    the submit path. An omitted key still means "leave it alone"; validators do
    not run for a key that was not sent.
    """

    if value is None:
        raise ValueError(
            f"{info.field_name} cannot be null; leave the field out to keep "
            "its current value"
        )
    return value


# ============================================
# Form Field Schemas
# ============================================


class FormFieldOption(BaseModel):
    """Option for select/radio/checkbox fields"""

    value: str
    label: str


class FormFieldBase(BaseModel):
    """Base form field schema"""

    label: str = Field(..., min_length=1, max_length=255)
    field_type: str
    placeholder: Optional[str] = Field(None, max_length=255)
    help_text: Optional[str] = None
    default_value: Optional[str] = None
    required: bool = False
    min_length: Optional[int] = Field(None, ge=0, le=INT32_MAX)
    max_length: Optional[int] = Field(None, ge=1, le=INT32_MAX)
    min_value: Optional[int] = Field(None, ge=INT32_MIN, le=INT32_MAX)
    max_value: Optional[int] = Field(None, ge=INT32_MIN, le=INT32_MAX)
    validation_pattern: Optional[str] = Field(None, max_length=500)
    options: Optional[List[FormFieldOption]] = None
    # Conditional visibility — show this field only when a condition is met
    condition_field_id: Optional[str] = None
    condition_operator: Optional[str] = Field(
        None,
        pattern="^(equals|not_equals|contains|not_empty|is_empty|at_least|at_most)$",
    )
    condition_value: Optional[str] = Field(None, max_length=500)
    sort_order: int = Field(default=0, ge=0, le=INT32_MAX)
    width: str = Field(default="full", pattern="^(full|half|third)$")
    is_sensitive: bool = False
    # Follow-up forms: the applicant-record field this one pre-fills from.
    applicant_field: Optional[str] = None


def _check_pattern(value: Optional[str]) -> Optional[str]:
    """A validation pattern must compile. One that did not was saved and
    then skipped at submission without a word, so the rule the officer wrote
    was never applied."""
    if value:
        try:
            re.compile(value)
        # OverflowError, not re.error, for a repetition count such as
        # a{4294967296}; it would otherwise escape as a 500.
        except (re.error, OverflowError) as exc:
            raise ValueError(f"validation_pattern is not a valid pattern: {exc}")
    return value


class FormFieldCreate(FormFieldBase):
    """Schema for creating a form field"""

    # Validator on the request subclass only, so FormFieldResponse (built from the
    # ORM enum) is untouched.
    _check_field_type = field_validator("field_type")(
        _enum_check(_FIELD_TYPES, "field_type")
    )
    _check_applicant_field = field_validator("applicant_field")(
        _enum_check(_APPLICANT_FIELDS, "applicant_field")
    )
    _check_validation_pattern = field_validator("validation_pattern")(_check_pattern)


class FormFieldUpdate(BaseModel):
    """Schema for updating a form field"""

    label: Optional[str] = Field(None, min_length=1, max_length=255)
    field_type: Optional[str] = None

    _check_field_type = field_validator("field_type")(
        _enum_check(_FIELD_TYPES, "field_type")
    )
    placeholder: Optional[str] = Field(None, max_length=255)
    help_text: Optional[str] = None
    default_value: Optional[str] = None
    required: Optional[bool] = None
    min_length: Optional[int] = Field(None, ge=0, le=INT32_MAX)
    max_length: Optional[int] = Field(None, ge=1, le=INT32_MAX)
    min_value: Optional[int] = Field(None, ge=INT32_MIN, le=INT32_MAX)
    max_value: Optional[int] = Field(None, ge=INT32_MIN, le=INT32_MAX)
    validation_pattern: Optional[str] = Field(None, max_length=500)
    options: Optional[List[FormFieldOption]] = None
    condition_field_id: Optional[str] = None
    condition_operator: Optional[str] = Field(
        None,
        pattern="^(equals|not_equals|contains|not_empty|is_empty|at_least|at_most)$",
    )
    condition_value: Optional[str] = Field(None, max_length=500)
    sort_order: Optional[int] = Field(None, ge=0, le=INT32_MAX)
    width: Optional[str] = Field(None, pattern="^(full|half|third)$")
    is_sensitive: Optional[bool] = None
    # Nullable on purpose: an explicit null stops pre-filling the field.
    applicant_field: Optional[str] = None

    _check_applicant_field = field_validator("applicant_field")(
        _enum_check(_APPLICANT_FIELDS, "applicant_field")
    )

    _check_required = field_validator("required")(_reject_null)
    _check_width = field_validator("width")(_reject_null)
    _check_is_sensitive = field_validator("is_sensitive")(_reject_null)
    _check_validation_pattern = field_validator("validation_pattern")(_check_pattern)


class FormFieldResponse(FormFieldBase):
    """Schema for form field response"""

    id: UUID
    form_id: UUID
    created_at: datetime
    updated_at: datetime

    model_config = _response_config


# ============================================
# Form Integration Schemas
# ============================================


class FormIntegrationCreate(BaseModel):
    """Schema for creating a form integration"""

    target_module: str  # "membership" or "inventory"
    integration_type: str  # "membership_interest" or "equipment_assignment"
    field_mappings: Dict[str, str]  # {form_field_id: target_field_name}
    is_active: bool = True

    _check_target = field_validator("target_module")(
        _enum_check(_INTEGRATION_TARGETS, "target_module")
    )
    _check_integration_type = field_validator("integration_type")(
        _enum_check(_INTEGRATION_TYPES, "integration_type")
    )


class FormIntegrationUpdate(BaseModel):
    """Schema for updating a form integration"""

    field_mappings: Optional[Dict[str, str]] = None
    is_active: Optional[bool] = None

    _check_is_active = field_validator("is_active")(_reject_null)


class FormIntegrationResponse(UTCResponseBase):
    """Schema for form integration response"""

    id: UUID
    form_id: UUID
    organization_id: UUID
    target_module: str
    integration_type: str
    field_mappings: Dict[str, str]
    is_active: bool
    created_at: datetime
    updated_at: datetime

    model_config = _response_config


# ============================================
# Form Schemas
# ============================================


class FormBase(BaseModel):
    """Base form schema"""

    name: str = Field(..., min_length=1, max_length=255)
    description: Optional[str] = None
    category: str = "operations"
    allow_multiple_submissions: bool = True
    require_authentication: bool = True
    notify_on_submission: bool = False
    is_public: bool = False
    allow_embed: bool = False

    # Normalize case (tolerate legacy "Operations") AND reject unknowns — the old
    # normalize-only validator still let a bad category 500 at the ENUM column.
    _check_category = field_validator("category")(
        _enum_check(_FORM_CATEGORIES, "category")
    )


class FormCreate(FormBase):
    """Schema for creating a new form.

    When ``integration_type`` is provided the form is marked as a
    cross-module integration form (e.g. ``membership_interest``).
    Submission processing will use label-based mapping directly
    instead of requiring a separate FormIntegration record.
    """

    notification_emails: Optional[List[EmailStr]] = Field(
        None, max_length=MAX_NOTIFICATION_EMAILS
    )
    fields: Optional[List[FormFieldCreate]] = None
    integration_type: Optional[str] = None

    _check_integration_type = field_validator("integration_type")(
        _enum_check(_INTEGRATION_TYPES, "integration_type")
    )


class FormUpdate(BaseModel):
    """Schema for updating a form"""

    name: Optional[str] = Field(None, min_length=1, max_length=255)
    description: Optional[str] = None
    category: Optional[str] = None
    status: Optional[str] = None
    allow_multiple_submissions: Optional[bool] = None
    require_authentication: Optional[bool] = None
    notify_on_submission: Optional[bool] = None
    notification_emails: Optional[List[EmailStr]] = Field(
        None, max_length=MAX_NOTIFICATION_EMAILS
    )
    is_public: Optional[bool] = None
    allow_embed: Optional[bool] = None
    integration_type: Optional[str] = None

    _check_flags = field_validator(
        "allow_multiple_submissions",
        "require_authentication",
        "notify_on_submission",
        "is_public",
        "allow_embed",
    )(_reject_null)
    _check_category = field_validator("category")(
        _enum_check(_FORM_CATEGORIES, "category")
    )
    _check_status = field_validator("status")(_enum_check(_FORM_STATUSES, "status"))
    _check_integration_type = field_validator("integration_type")(
        _enum_check(_INTEGRATION_TYPES, "integration_type")
    )


class FormResponse(FormBase):
    """Schema for form response"""

    notification_emails: Optional[List[str]] = None

    id: UUID
    organization_id: UUID
    status: str
    version: int
    is_template: bool
    public_slug: Optional[str] = None
    integration_type: Optional[str] = None
    created_at: datetime
    updated_at: datetime
    published_at: Optional[datetime] = None
    created_by: Optional[UUID] = None
    field_count: Optional[int] = None
    submission_count: Optional[int] = None

    model_config = _response_config


class FormDetailResponse(FormResponse):
    """Extended form response with fields and integrations"""

    fields: List[FormFieldResponse] = []
    integrations: List[FormIntegrationResponse] = []

    model_config = _response_config


class FormPublishWarning(BaseModel):
    """Something publishing a form will not do, shown before it is published."""

    code: str
    message: str


class FormPublishWarnings(BaseModel):
    warnings: List[FormPublishWarning]


class FormsListResponse(BaseModel):
    """Schema for paginated forms list"""

    forms: List[FormResponse]
    total: int
    skip: int
    limit: int


# ============================================
# Submission Schemas
# ============================================


class FormSubmissionCreate(BaseModel):
    """Schema for submitting a form"""

    data: Dict[str, Any]  # {field_id: value}


class PublicFormSubmissionCreate(BaseModel):
    """Schema for submitting a public form (no auth required)"""

    data: Dict[str, Any]  # {field_id: value}
    submitter_name: Optional[str] = Field(None, max_length=255)
    submitter_email: Optional[str] = Field(None, max_length=255)
    # Honeypot field - hidden from real users, bots will fill it in
    hp_website: Optional[str] = Field(None, alias="website")
    # Identifies one filled-in response, so a repeat of it (a double tap, a
    # retry after a lost reply) is answered with the first, not stored again.
    submission_key: Optional[str] = Field(None, pattern=SUBMISSION_KEY_PATTERN)


class FormSubmissionResponse(UTCResponseBase):
    """Schema for submission response"""

    id: UUID
    organization_id: UUID
    form_id: UUID
    submitted_by: Optional[UUID] = None
    submitted_at: datetime
    data: Dict[str, Any]
    submitter_name: Optional[str] = None
    submitter_email: Optional[str] = None
    is_public_submission: bool = False
    integration_processed: bool = False
    integration_result: Optional[Dict[str, Any]] = None
    created_at: datetime
    # Answers to Sensitive fields. Named differently from the ORM's
    # `sensitive_data` on purpose: this schema is built with from_attributes,
    # so a same-named field would be filled from the row on every response.
    # It stays None unless an endpoint has checked `sensitive_answers.view`
    # and set it.
    sensitive_answers: Optional[Dict[str, Any]] = None
    # True when the submission holds sensitive answers this response left out.
    sensitive_withheld: bool = False
    # Names for the member ids in the answers above. A Member Lookup answer is
    # stored as the member's id.
    member_names: Dict[str, str] = Field(default_factory=dict)

    model_config = _response_config


class SubmissionsListResponse(BaseModel):
    """Schema for paginated submissions list"""

    submissions: List[FormSubmissionResponse]
    total: int
    skip: int
    limit: int


# ============================================
# Public Form Schemas
# ============================================


class PublicFormFieldResponse(BaseModel):
    """Public form field response (limited info for public display)"""

    id: UUID
    label: str
    field_type: str
    placeholder: Optional[str] = None
    help_text: Optional[str] = None
    default_value: Optional[str] = None
    required: bool = False
    min_length: Optional[int] = None
    max_length: Optional[int] = None
    min_value: Optional[int] = None
    max_value: Optional[int] = None
    validation_pattern: Optional[str] = None
    options: Optional[List[FormFieldOption]] = None
    condition_field_id: Optional[str] = None
    condition_operator: Optional[str] = None
    condition_value: Optional[str] = None
    sort_order: int = 0
    width: str = "full"
    is_sensitive: bool = False

    model_config = _response_config


class PublicRecruitmentPause(UTCResponseBase):
    """Shown on an application form whose pipeline has paused recruitment."""

    # "hold": applications are taken and kept on file. "closed": none are taken.
    mode: str
    message: str
    reopens_at: Optional[datetime] = None


class PublicFormResponse(BaseModel):
    """Public form response (limited info for public display)"""

    id: UUID
    name: str
    description: Optional[str] = None
    category: str
    allow_multiple_submissions: bool = True
    require_authentication: bool = True
    fields: List[PublicFormFieldResponse] = []
    organization_name: Optional[str] = None
    # Set only on a membership application form while recruitment is paused.
    recruitment_pause: Optional[PublicRecruitmentPause] = None

    model_config = _response_config


class EmbedPolicyResponse(BaseModel):
    """The frame-ancestors source list for a form's embed page."""

    frame_ancestors: str = Field(
        description="Space-separated https origins, or 'none' when embedding is off"
    )


class PublicFormSubmissionResponse(UTCResponseBase):
    """Response after submitting a public form"""

    id: UUID
    form_name: str
    submitted_at: datetime
    message: str = "Thank you for your submission!"


# ============================================
# Member Lookup Schemas
# ============================================


class MemberLookupResult(BaseModel):
    """Member search result for member_lookup fields"""

    id: str
    first_name: str
    last_name: str
    # Legal first + last. display_name is the name the member goes by.
    full_name: str
    preferred_name: Optional[str] = None
    display_name: Optional[str] = None
    membership_number: Optional[str] = None
    rank: Optional[str] = None
    station: Optional[str] = None
    email: Optional[str] = None


class MemberLookupResponse(BaseModel):
    """Response for member lookup search"""

    members: List[MemberLookupResult]
    total: int


# ============================================
# Summary Schemas
# ============================================


class FormsSummary(BaseModel):
    """Schema for forms module summary"""

    total_forms: int
    published_forms: int
    draft_forms: int
    total_submissions: int
    submissions_this_month: int
    public_forms: int = 0
