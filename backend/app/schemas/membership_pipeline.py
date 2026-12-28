"""
Membership Pipeline Pydantic Schemas

Request and response schemas for the prospective member pipeline endpoints.
"""

from datetime import date, datetime
from typing import Any, Dict, List, Literal, Optional, Tuple
from uuid import UUID

from pydantic import (
    BaseModel,
    ConfigDict,
    EmailStr,
    Field,
    computed_field,
    field_validator,
    model_validator,
)

from app.core.constants import office_label
from app.models.membership_pipeline import (
    ActionType,
    PipelineStepType,
    ProspectStatus,
    ReferenceOutcome,
)
from app.schemas.base import UTCDateTime, UTCResponseBase
from app.schemas.column_bounds import INT32_MAX
from app.utils.phone_numbers import validate_contact_phone

# step_type / action_type / status map to strict MySQL ENUM columns, but were
# typed as free str and inserted raw (create_step/update_step, update_prospect's
# setattr loop) — an out-of-set value passed Pydantic, reached MySQL, and 500'd
# (MP2-3, the B1 latent-500 class). Validate at the request schema so a bad value
# is a clean 422. (Interview `recommendation` is not here — it goes through an
# InterviewRecommendation(...) coercion the endpoints already convert to 400; and
# ProspectElectionPackage.status is a plain String column, not an ENUM.)
_STEP_TYPES = {e.value for e in PipelineStepType}
_ACTION_TYPES = {e.value for e in ActionType}
_PROSPECT_STATUSES = {e.value for e in ProspectStatus}


def _enum_validator(valid: set, field: str):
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


_response_config = ConfigDict(from_attributes=True)

# --- Report Stage Groups ---


class ReportStageGroup(BaseModel):
    """A named group of pipeline steps for report consolidation"""

    name: str = Field(..., min_length=1, max_length=255)
    step_ids: List[str] = Field(
        ..., description="List of step IDs to merge in this group"
    )


class ReportStageGroupsUpdate(BaseModel):
    """Schema for updating report stage groups on a pipeline"""

    report_stage_groups: List[ReportStageGroup] = Field(
        default_factory=list,
        description="Stage groups for consolidated reporting",
    )


# --- Pipeline Schemas ---


class PipelineStepBase(BaseModel):
    """Base schema for a pipeline step"""

    name: str = Field(..., min_length=1, max_length=255)
    description: Optional[str] = None
    step_type: str = Field(
        default="checkbox", description="Step type: action, checkbox, note"
    )
    action_type: Optional[str] = Field(
        None,
        description="Action type: send_email, schedule_meeting, collect_document, custom",
    )
    is_first_step: bool = False
    is_final_step: bool = False
    sort_order: int = Field(default=0, ge=0, le=INT32_MAX)
    email_template_id: Optional[UUID] = None
    required: bool = True
    config: Optional[Dict[str, Any]] = Field(
        None,
        description="Stage-specific configuration (form settings, election config, etc.)",
    )
    inactivity_timeout_days: Optional[int] = Field(
        None,
        description="Per-step inactivity timeout override in days",
        ge=1,
        le=INT32_MAX,
    )
    notify_prospect_on_completion: bool = Field(
        default=False,
        description="Send notification to prospect when this step is completed",
    )
    public_visible: bool = Field(
        default=True, description="Show this step on the public application status page"
    )


class PipelineStepCreate(PipelineStepBase):
    """Schema for creating a pipeline step"""

    _check_step_type = field_validator("step_type")(
        _enum_validator(_STEP_TYPES, "step_type")
    )
    _check_action_type = field_validator("action_type")(
        _enum_validator(_ACTION_TYPES, "action_type")
    )


class PipelineStepUpdate(BaseModel):
    """Schema for updating a pipeline step"""

    name: Optional[str] = Field(None, min_length=1, max_length=255)
    description: Optional[str] = None
    step_type: Optional[str] = None
    action_type: Optional[str] = None
    is_first_step: Optional[bool] = None

    _check_step_type = field_validator("step_type")(
        _enum_validator(_STEP_TYPES, "step_type")
    )
    _check_action_type = field_validator("action_type")(
        _enum_validator(_ACTION_TYPES, "action_type")
    )
    is_final_step: Optional[bool] = None
    sort_order: Optional[int] = Field(None, ge=0, le=INT32_MAX)
    email_template_id: Optional[UUID] = None
    required: Optional[bool] = None
    config: Optional[Dict[str, Any]] = None
    inactivity_timeout_days: Optional[int] = Field(None, ge=1, le=INT32_MAX)
    notify_prospect_on_completion: Optional[bool] = None
    public_visible: Optional[bool] = None


class PipelineStepResponse(PipelineStepBase):
    """Schema for pipeline step response"""

    # Bounded on the way in only: a stored value must never make a pipeline
    # unreadable.
    inactivity_timeout_days: Optional[int] = None

    id: UUID
    pipeline_id: UUID
    created_at: datetime
    updated_at: datetime

    model_config = _response_config

    @computed_field  # type: ignore[prop-decorator]
    @property
    def approver_labels(self) -> Dict[str, str]:
        """Display label for each stored ``required_approvers`` value.

        Keyed by the value exactly as stored, so a screen can look a role up
        without normalizing it first. Labels come from ``OFFICE_CATALOG`` —
        the same catalog that decides who may sign — so the frontend does not
        keep a second copy of it.
        """
        roles = (self.config or {}).get("required_approvers")
        if not isinstance(roles, list):
            return {}
        return {str(role): office_label(str(role)) for role in roles}


ConversionClass = Literal["operational", "administrative", "social"]
ConversionStatus = Literal["probationary", "regular"]


class ConversionOutcome(BaseModel):
    """The class and starting status an applicant becomes as a member."""

    member_class: ConversionClass
    member_status: ConversionStatus


# The outcomes conversion produced before pipelines could choose, and still
# produces for a pipeline that has not: the Convert dialog's "Regular Member
# (starts as probationary)" and "Administrative" buttons.
DEFAULT_CONVERSION_OUTCOMES: Dict[str, Tuple[str, str]] = {
    "operational": ("operational", "probationary"),
    "administrative": ("administrative", "regular"),
}


class PipelineConversionConfig(BaseModel):
    """What each applicant track becomes when the pipeline converts them.

    The track is the applicant's ``desired_membership_type``: "administrative"
    is the administrative track and anything else the operational one.
    """

    operational: ConversionOutcome = Field(
        default_factory=lambda: ConversionOutcome(
            member_class="operational", member_status="probationary"
        )
    )
    administrative: ConversionOutcome = Field(
        default_factory=lambda: ConversionOutcome(
            member_class="administrative", member_status="regular"
        )
    )


def conversion_track(desired_membership_type: Optional[str]) -> str:
    """The applicant track a desired membership type falls on."""
    return (
        "administrative"
        if (desired_membership_type or "").strip().lower() == "administrative"
        else "operational"
    )


def resolve_conversion_outcome(
    conversion_config: Optional[Dict[str, Any]],
    desired_membership_type: Optional[str],
) -> Tuple[str, str]:
    """``(member_class, member_status)`` a converted applicant receives.

    The single rule for it: automatic conversion applies it, and the Convert
    dialog pre-fills from the pipeline's stored outcomes it serves.
    """
    track = conversion_track(desired_membership_type)
    stored = (conversion_config or {}).get(track)
    if isinstance(stored, dict):
        try:
            outcome = ConversionOutcome.model_validate(stored)
            return outcome.member_class, outcome.member_status
        except ValueError:
            # Only ever written through PipelineConversionConfig; a row that
            # somehow is not falls back rather than failing a conversion.
            pass
    return DEFAULT_CONVERSION_OUTCOMES[track]


class PipelineBase(BaseModel):
    """Base schema for a membership pipeline"""

    name: str = Field(..., min_length=1, max_length=255)
    description: Optional[str] = None
    is_template: bool = False
    is_default: bool = False
    is_active: bool = True
    auto_transfer_on_approval: bool = False
    inactivity_config: Optional[Dict[str, Any]] = Field(
        None, description="Inactivity timeout and notification settings"
    )
    public_status_enabled: bool = Field(
        default=False,
        description="Allow prospects to check their status via a public link",
    )
    public_show_future_stages: bool = Field(
        default=True,
        description=(
            "Show stages the prospect has not reached yet on the public status "
            "page. When false, only completed stages are listed."
        ),
    )


class PipelineCreate(PipelineBase):
    """Schema for creating a pipeline"""

    conversion_config: Optional[PipelineConversionConfig] = Field(
        None,
        description=(
            "What each applicant track becomes on conversion; null uses the "
            "defaults (operational -> probationary operational, administrative "
            "-> regular administrative)"
        ),
    )

    steps: Optional[List[PipelineStepCreate]] = Field(
        None, description="Optional initial steps"
    )


class PipelineUpdate(BaseModel):
    """Schema for updating a pipeline"""

    name: Optional[str] = Field(None, min_length=1, max_length=255)
    description: Optional[str] = None
    is_default: Optional[bool] = None
    is_active: Optional[bool] = None
    auto_transfer_on_approval: Optional[bool] = None
    inactivity_config: Optional[Dict[str, Any]] = None
    conversion_config: Optional[PipelineConversionConfig] = None
    public_status_enabled: Optional[bool] = None
    public_show_future_stages: Optional[bool] = None


class PipelineResponse(PipelineBase):
    """Schema for pipeline response"""

    # Always the effective outcomes, defaults filled in, so the Convert dialog
    # pre-fills from what conversion will actually do instead of keeping its
    # own copy of the defaults (CLAUDE.md pitfall #29). Saving them back makes
    # the defaults explicit, which changes nothing.
    conversion_config: PipelineConversionConfig = Field(
        default_factory=PipelineConversionConfig
    )

    @field_validator("conversion_config", mode="before")
    @classmethod
    def _defaults_when_unset(cls, value: Any) -> Any:
        return value if value else PipelineConversionConfig()

    id: UUID
    organization_id: UUID
    created_by: Optional[UUID] = None
    created_at: datetime
    updated_at: datetime
    steps: List[PipelineStepResponse] = []
    prospect_count: Optional[int] = None
    open_prospect_count: Optional[int] = None
    report_stage_groups: Optional[List[ReportStageGroup]] = None
    # Recruitment pause, read-only here: set through the recruitment-pause
    # and recruitment-reopen endpoints.
    recruitment_paused: bool = False
    recruitment_pause_mode: str = "hold"
    recruitment_pause_freezes_applicants: bool = False
    recruitment_pause_message: Optional[str] = None
    recruitment_paused_at: Optional[UTCDateTime] = None
    recruitment_reopens_at: Optional[UTCDateTime] = None
    recruitment_hold_retention_days: Optional[int] = None

    model_config = _response_config


class RecruitmentPauseRequest(BaseModel):
    """Pause recruitment, or change the settings of a pause in force."""

    mode: Literal["hold", "closed"] = Field(
        "hold",
        description=(
            "hold: keep new applications on file until recruitment re-opens. "
            "closed: take no applications."
        ),
    )
    freeze_applicants: bool = Field(
        False,
        description=(
            "Also put applicants already in the pipeline on hold until "
            "recruitment re-opens. Cannot be changed during a pause."
        ),
    )
    message: Optional[str] = Field(
        None,
        max_length=1000,
        description=(
            "Shown on the public application form while paused; blank uses "
            "the built-in wording"
        ),
    )
    reopens_at: Optional[datetime] = Field(
        None,
        description="When recruitment re-opens by itself; null waits for an officer",
    )
    retention_days: Optional[int] = Field(
        None,
        ge=30,
        le=730,
        description=(
            "Days an application is kept on file during the pause before it "
            "is made inactive; null keeps it until recruitment re-opens"
        ),
    )
    expect_paused: Optional[bool] = Field(
        None,
        description=(
            "Whether the caller last saw recruitment paused. When that is no "
            "longer so, the request is refused with 409 and changes nothing"
        ),
    )


class RecruitmentStatusResponse(UTCResponseBase):
    """A pipeline's recruitment pause and the applicants it touches."""

    pipeline_id: UUID
    paused: bool
    mode: str
    freeze_applicants: bool
    message: Optional[str] = None
    effective_message: str
    paused_at: Optional[datetime] = None
    reopens_at: Optional[datetime] = None
    # Days an application is kept on file before it is made inactive.
    retention_days: Optional[int] = None
    # Applications that arrived during the pause and wait to enter the pipeline.
    held_new_count: int = 0
    # Applicants the pause froze part-way through.
    held_in_progress_count: int = 0
    # Active applicants, which a pause that freezes would put on hold.
    active_count: int = 0


class PipelineListResponse(UTCResponseBase):
    """Schema for pipeline list item"""

    id: UUID
    name: str
    description: Optional[str] = None
    is_template: bool
    is_default: bool
    is_active: bool = True
    recruitment_paused: bool = False
    auto_transfer_on_approval: bool
    step_count: Optional[int] = None
    prospect_count: Optional[int] = None
    created_at: datetime

    model_config = _response_config


class StepReorderRequest(BaseModel):
    """Schema for reordering steps"""

    step_ids: List[UUID] = Field(..., description="Ordered list of step IDs")


# --- Pipeline Stats Schema ---


class PipelineStageStats(BaseModel):
    """Stats for a single pipeline stage"""

    stage_id: UUID
    stage_name: str
    count: int = 0


class PipelineStatsResponse(BaseModel):
    """Pipeline statistics"""

    pipeline_id: UUID
    total_prospects: int = 0
    active_count: int = 0
    on_hold_count: int = 0
    inactive_count: int = 0
    approved_count: int = 0
    rejected_count: int = 0
    withdrawn_count: int = 0
    transferred_count: int = 0
    # Active applications inside the inactivity warning window, or past it.
    warning_count: int = 0
    by_step: List[PipelineStageStats] = []
    avg_days_to_transfer: Optional[float] = None
    conversion_rate: Optional[float] = None


class PurgeInactiveRequest(BaseModel):
    """Schema for purging inactive prospects"""

    prospect_ids: Optional[List[UUID]] = Field(
        None, description="Specific prospect IDs to purge, or all inactive if empty"
    )
    confirm: bool = Field(default=False, description="Must be true to execute purge")


class PurgeInactiveResponse(BaseModel):
    """Response after purging inactive prospects"""

    purged_count: int
    message: str


# --- Prospective Member Schemas ---


class ProspectBase(BaseModel):
    """Base schema for a prospective member"""

    first_name: str = Field(..., min_length=1, max_length=100)
    last_name: str = Field(..., min_length=1, max_length=100)
    email: str = Field(..., min_length=1, max_length=255)
    phone: Optional[str] = Field(None, max_length=20)
    mobile: Optional[str] = Field(None, max_length=20)
    date_of_birth: Optional[date] = None
    address_street: Optional[str] = Field(None, max_length=255)
    address_city: Optional[str] = Field(None, max_length=100)
    address_state: Optional[str] = Field(None, max_length=50)
    address_zip: Optional[str] = Field(None, max_length=20)
    interest_reason: Optional[str] = None
    referral_source: Optional[str] = Field(None, max_length=255)
    referred_by: Optional[UUID] = None
    desired_membership_type: Optional[str] = Field(
        None,
        max_length=50,
        description="Desired membership type: probationary or administrative",
    )
    target_role_id: Optional[UUID] = Field(
        None,
        description=(
            "Position the applicant is being brought in to hold. Applied to "
            "the new member by the transfer when no role_ids are given."
        ),
    )
    notes: Optional[str] = None


class ProspectCreate(ProspectBase):
    """Schema for creating a prospective member"""

    model_config = ConfigDict(populate_by_name=True)

    # Every notice about the application goes here, so a typo is refused while
    # the officer is still looking at it. The base stays a plain string: the
    # responses share it, and must read back whatever is stored.
    email: EmailStr = Field(..., max_length=255)
    pipeline_id: Optional[UUID] = Field(
        None, description="Pipeline to assign, uses org default if not specified"
    )
    metadata_: Optional[Dict[str, Any]] = Field(None, alias="metadata")


class ProspectUpdate(BaseModel):
    """Schema for updating a prospective member"""

    first_name: Optional[str] = Field(None, min_length=1, max_length=100)
    last_name: Optional[str] = Field(None, min_length=1, max_length=100)
    email: Optional[EmailStr] = Field(None, max_length=255)
    phone: Optional[str] = Field(None, max_length=20)
    mobile: Optional[str] = Field(None, max_length=20)
    date_of_birth: Optional[date] = None
    address_street: Optional[str] = Field(None, max_length=255)
    address_city: Optional[str] = Field(None, max_length=100)
    address_state: Optional[str] = Field(None, max_length=50)
    address_zip: Optional[str] = Field(None, max_length=20)
    interest_reason: Optional[str] = None
    referral_source: Optional[str] = Field(None, max_length=255)
    referred_by: Optional[UUID] = None
    desired_membership_type: Optional[str] = Field(
        None,
        max_length=50,
        description="Desired membership type: probationary or administrative",
    )
    target_role_id: Optional[UUID] = Field(
        None,
        description=(
            "Position the applicant is being brought in to hold. Applied to "
            "the new member by the transfer when no role_ids are given."
        ),
    )
    notes: Optional[str] = None
    status: Optional[str] = Field(
        None,
        description="Status: active, on_hold, approved, rejected, withdrawn, "
        "inactive, transferred",
    )

    _check_status = field_validator("status")(
        _enum_validator(_PROSPECT_STATUSES, "status")
    )


class StepProgressResponse(UTCResponseBase):
    """Schema for step progress record"""

    id: UUID
    prospect_id: UUID
    step_id: UUID
    status: str
    entered_at: Optional[datetime] = None
    completed_at: Optional[datetime] = None
    completed_by: Optional[UUID] = None
    completed_by_name: Optional[str] = None
    notes: Optional[str] = None
    action_result: Optional[Dict[str, Any]] = None
    step: Optional[PipelineStepResponse] = None
    created_at: datetime
    updated_at: datetime

    model_config = _response_config


class ProspectResponse(ProspectBase):
    """Schema for prospective member response"""

    id: UUID
    organization_id: UUID
    pipeline_id: Optional[UUID] = None
    current_step_id: Optional[UUID] = None
    status: str
    metadata_: Optional[Dict[str, Any]] = Field(None, serialization_alias="metadata")
    form_submission_id: Optional[UUID] = None
    transferred_user_id: Optional[UUID] = None
    transferred_at: Optional[datetime] = None
    target_role_id: Optional[UUID] = None
    target_role_name: Optional[str] = None
    # Display name of the in-org member in referred_by; resolved, not stored.
    referred_by_name: Optional[str] = None
    deactivated_at: Optional[datetime] = None
    deactivated_reason: Optional[str] = None
    reactivated_at: Optional[datetime] = None
    withdrawn_at: Optional[datetime] = None
    withdrawal_reason: Optional[str] = None
    # "new" or "in_progress" while a recruitment pause holds the application.
    recruitment_hold: Optional[str] = None
    created_at: datetime
    updated_at: datetime

    # Enriched fields
    current_step: Optional[PipelineStepResponse] = None
    step_progress: Optional[List[StepProgressResponse]] = None
    pipeline_name: Optional[str] = None

    model_config = ConfigDict(
        from_attributes=True, populate_by_name=True, serialize_by_alias=True
    )


class ProspectListResponse(UTCResponseBase):
    """Schema for prospect list item"""

    id: UUID
    first_name: str
    last_name: str
    email: str
    phone: Optional[str] = None
    status: str
    pipeline_id: Optional[UUID] = None
    pipeline_name: Optional[str] = None
    current_step_id: Optional[UUID] = None
    current_step_name: Optional[str] = None
    desired_membership_type: Optional[str] = None
    created_at: datetime
    updated_at: Optional[datetime] = None
    stage_entered_at: Optional[datetime] = None
    days_in_stage: int = 0
    days_in_pipeline: int = 0
    days_since_activity: int = 0
    inactivity_alert_level: str = "normal"
    inactivity_timeout_days: Optional[int] = None
    target_role_name: Optional[str] = None
    deactivated_at: Optional[datetime] = None
    withdrawn_at: Optional[datetime] = None
    withdrawal_reason: Optional[str] = None
    # "new" or "in_progress" while a recruitment pause holds the application.
    recruitment_hold: Optional[str] = None
    # A follow-up form changed this applicant's email or phone and no
    # coordinator has marked it reviewed yet.
    contact_change_pending: bool = False
    # The caller's roles on this applicant; filled only by /my-applicants.
    my_roles: List[str] = []

    model_config = _response_config


class ProspectSourceEventResponse(UTCResponseBase):
    """One event that applicants are linked to, with how many.

    ``prospect_count`` is a distinct count of applicants, not of links: the
    unique index on ``prospect_event_links`` already prevents a duplicate pair,
    but the count is what a coordinator reads as "this open house brought in
    nine people", so it must not drift if that ever changes.
    """

    event_id: str
    title: str
    event_type: str
    start_datetime: datetime
    prospect_count: int

    model_config = _response_config


class PaginatedProspectListResponse(BaseModel):
    """Paginated response wrapping a list of prospects with total count."""

    items: List[ProspectListResponse]
    total: int
    limit: int
    offset: int


# --- Step Completion Schemas ---


class CompleteStepRequest(BaseModel):
    """Schema for completing a pipeline step for a prospect"""

    step_id: UUID
    notes: Optional[str] = None
    action_result: Optional[Dict[str, Any]] = None


class StepApprovalRequest(BaseModel):
    """Schema for a signer recording their own multi-approval sign-off"""

    step_id: UUID
    role: str = Field(..., min_length=1, max_length=255)
    notes: Optional[str] = None


class SignOffRole(BaseModel):
    """An approver role a Multi-Signer Approval stage asks for."""

    role: str
    label: str


class RequiredSignOffRole(SignOffRole):
    signed: bool


class PendingSignOffResponse(BaseModel):
    """A stage waiting on the caller's signature — deliberately minimal.

    Same reasoning as StepApprovalResponse: the caller is authorized by the
    role they hold, so the applicant's name and stage are all it carries.
    """

    prospect_id: UUID
    first_name: str
    last_name: str
    pipeline_name: Optional[str] = None
    step_id: UUID
    step_name: str
    step_description: Optional[str] = None
    requires_note: bool = False
    roles_to_sign: List[SignOffRole]
    required_roles: List[RequiredSignOffRole]


class StepApprovalResponse(BaseModel):
    """Result of a signer's sign-off — deliberately not the full prospect.

    /approve-step authorizes a caller by the role they hold, not by
    prospective_members.view: a stage's configured approver roles are rarely
    held by anyone with view access. Returning the full ProspectResponse
    would hand that signer the applicant's DOB, address and coordinator
    notes as a side effect of recording one sign-off.
    """

    prospect_id: UUID
    step_id: UUID
    step_completed: bool


class AdvanceProspectRequest(BaseModel):
    """Schema for advancing a prospect to the next step"""

    notes: Optional[str] = Field(None, description="Optional notes for the advancement")
    # A checklist stage refuses to complete until its items are ticked, and
    # the ticks arrive with the advance that completes it — there is no
    # separate partial-progress write. Graded by _validate_step_completion.
    completed_items: Optional[List[str]] = Field(
        None,
        max_length=200,
        description="Checklist items ticked when completing a checklist stage",
    )

    @field_validator("completed_items")
    @classmethod
    def _bound_items(cls, v: Optional[List[str]]) -> Optional[List[str]]:
        if v is None:
            return None
        if any(len(item) > 255 for item in v):
            raise ValueError("A checklist item is at most 255 characters")
        return v


class AssignStageRequest(BaseModel):
    """Schema for placing a prospect who is on no stage onto one.

    Recovery only — the service refuses an applicant who already has a stage,
    so this cannot be used to move one past a gate.
    """

    step_id: str = Field(
        ..., description="Stage to place the applicant on; must be in their pipeline"
    )
    notes: Optional[str] = Field(
        None, description="Optional notes for the activity log"
    )


# --- Kanban Board Schemas ---


class KanbanColumnResponse(BaseModel):
    """One stage column of the kanban board"""

    model_config = _response_config

    step: Optional[PipelineStepResponse] = None
    prospects: List[ProspectListResponse] = []
    count: int = Field(
        0,
        description=(
            "True number of prospects in this column, which can exceed the "
            "number of cards returned when the board is truncated."
        ),
    )


class KanbanBoardResponse(BaseModel):
    """Kanban board for a pipeline.

    Declared explicitly rather than returned as a bare dict: without a
    response model the endpoint serialized every ``ProspectiveMember``
    column, which put ``status_token`` — the credential behind the public
    application-status page — plus coordinator notes, date of birth and home
    address into a board view. Cards carry the same fields as the prospect
    list and nothing more.
    """

    model_config = _response_config

    pipeline: PipelineResponse
    columns: List[KanbanColumnResponse] = []
    total_prospects: int = 0
    returned_prospects: int = 0
    truncated: bool = False


# --- Bulk Action Schemas ---

# A coordinator selecting 30 applicants should cost one request, not 30. The
# cap is a guardrail against an unbounded request body, not a UI page size.
_MAX_BULK_PROSPECTS = 200


class BulkAdvanceRequest(BaseModel):
    """Schema for advancing several prospects in one request"""

    prospect_ids: List[UUID] = Field(..., min_length=1, max_length=_MAX_BULK_PROSPECTS)
    notes: Optional[str] = Field(None, description="Optional notes for the advancement")


class ProspectStatusChangeRequest(BaseModel):
    """Schema for changing one prospect's status"""

    status: str = Field(
        ...,
        description=(
            "Target status: active, on_hold, approved, rejected, withdrawn "
            "or inactive. 'transferred' is refused — it is set by converting "
            "the applicant to a member, not by a status change."
        ),
    )
    reason: Optional[str] = Field(
        None,
        max_length=1000,
        description=(
            "Why the status changed. Recorded in the prospect's activity log — "
            "it deliberately does not overwrite the coordinator notes field."
        ),
    )

    _check_status = field_validator("status")(
        _enum_validator(_PROSPECT_STATUSES, "status")
    )


class BulkStatusRequest(BaseModel):
    """Schema for changing the status of several prospects in one request"""

    prospect_ids: List[UUID] = Field(..., min_length=1, max_length=_MAX_BULK_PROSPECTS)
    status: str = Field(
        ...,
        description=(
            "Target status: active, on_hold, approved, rejected, withdrawn "
            "or inactive. 'transferred' is refused — see "
            "ProspectStatusChangeRequest."
        ),
    )
    reason: Optional[str] = Field(
        None,
        max_length=1000,
        description=(
            "Why the status changed. Recorded in the prospect's activity log — "
            "it deliberately does not overwrite the coordinator notes field."
        ),
    )


class BulkActionItemResult(BaseModel):
    """Per-prospect outcome of a bulk action"""

    model_config = _response_config

    prospect_id: str
    name: Optional[str] = None
    succeeded: bool
    error: Optional[str] = Field(
        None, description="Why this prospect was skipped, when succeeded is false"
    )


class BulkActionResponse(BaseModel):
    """Outcome of a bulk action, itemized so the caller can name the failures"""

    model_config = _response_config

    succeeded_count: int
    failed_count: int
    results: List[BulkActionItemResult]


# --- Transfer Schema ---


class TransferProspectRequest(BaseModel):
    """Schema for transferring a prospect to full membership"""

    username: Optional[str] = Field(
        None,
        description="Username for the new member account, auto-generated if not provided",
    )
    membership_id: Optional[str] = Field(
        None,
        description="Membership ID to assign; auto-assigned if not provided and membership ID is enabled",
    )
    rank: Optional[str] = Field(None, description="Initial rank to assign")
    station: Optional[str] = Field(None, description="Station to assign")
    role_ids: Optional[List[UUID]] = Field(
        None, description="Role IDs to assign to the new member"
    )
    department_email: Optional[str] = Field(
        None,
        max_length=255,
        description="Override auto-generated department email with a custom value",
    )
    send_welcome_email: bool = Field(
        default=False, description="Send welcome email with credentials"
    )
    password: Optional[str] = Field(
        None,
        min_length=12,
        max_length=128,
        description=(
            "Optional initial password. If omitted a temporary password is "
            "generated, which only the welcome email ever carries."
        ),
    )
    # Two-step wizard fields
    middle_name: Optional[str] = Field(
        None, max_length=100, description="Middle name for the new member"
    )
    hire_date: Optional[date] = Field(
        None, description="Hire/join date for the new member"
    )
    emergency_contacts: Optional[List[Dict[str, Any]]] = Field(
        None, description="Emergency contacts for the new member"
    )

    @field_validator("emergency_contacts")
    @classmethod
    def _valid_contact_phones(
        cls, v: Optional[List[Dict[str, Any]]]
    ) -> Optional[List[Dict[str, Any]]]:
        for contact in v or []:
            contact["phone"] = validate_contact_phone(str(contact.get("phone") or ""))
        return v

    membership_type: Optional[str] = Field(
        None,
        description=(
            "Legacy membership type: probationary or administrative. Ignored "
            "when member_class and member_status are sent"
        ),
    )
    member_class: Optional[ConversionClass] = Field(
        None,
        description=(
            "Class for the new member; with member_status, overrides the "
            "pipeline's conversion outcome for this applicant"
        ),
    )
    # A plain string rather than ``ConversionStatus``: besides the two built-in
    # starting statuses the Convert dialog offers the department's own tiers
    # (owner decision 2026-11-01), and only the organization knows those, so
    # the service checks the value against its ladder before storing it.
    member_status: Optional[str] = Field(
        None,
        min_length=1,
        max_length=50,
        description=(
            "Starting status for the new member: probationary, regular, or "
            "one of the organization's membership tier ids"
        ),
    )
    notes: Optional[str] = Field(
        None,
        max_length=2000,
        description="Coordinator's notes on the conversion, kept in the activity log",
    )
    confirm_name_match: bool = Field(
        default=False,
        description=(
            "The officer has checked that a member with the same name is a "
            "different person. A matching email is refused regardless"
        ),
    )

    @model_validator(mode="after")
    def _class_and_status_together(self) -> "TransferProspectRequest":
        # One without the other would leave half the outcome to the pipeline
        # rule and half to the caller -- a combination nobody chose.
        if (self.member_class is None) != (self.member_status is None):
            raise ValueError("Send member_class and member_status together")
        return self


class TransferGoogleAccountSummary(BaseModel):
    """The Google Workspace account outcome of a conversion, when one applied."""

    status: str
    email: str
    credentials_sent: bool = False
    last_error: Optional[str] = None


class TransferProspectResponse(BaseModel):
    """Response after transferring a prospect"""

    success: bool
    prospect_id: UUID
    user_id: UUID
    membership_number: Optional[str] = None
    email: str
    personal_email: Optional[str] = None
    department_email_generated: bool = False
    message: str
    welcome_email_sent: bool = False
    google_account: Optional[TransferGoogleAccountSummary] = None


# --- Activity Log Schema ---


class ActivityLogResponse(UTCResponseBase):
    """Schema for activity log entry"""

    id: UUID
    prospect_id: UUID
    action: str
    details: Optional[Dict[str, Any]] = None
    performed_by: Optional[UUID] = None
    performer_name: Optional[str] = None
    created_at: datetime

    model_config = _response_config


# --- Document Schemas ---


class ProspectDocumentResponse(UTCResponseBase):
    """Schema for a prospect document.

    Note: ``file_path`` is intentionally excluded from the response to
    avoid leaking internal server storage paths to API consumers.
    """

    id: UUID
    prospect_id: UUID
    step_id: Optional[UUID] = None
    document_type: str
    file_name: str
    file_size: int = 0
    mime_type: Optional[str] = None
    uploaded_by: Optional[UUID] = None
    uploaded_by_applicant: bool = False
    created_at: datetime

    model_config = _response_config


# --- Election Package Schemas ---


class ElectionPackageCreate(BaseModel):
    """Schema for creating an election package"""

    prospect_id: UUID
    pipeline_id: Optional[UUID] = None
    step_id: Optional[UUID] = None
    coordinator_notes: Optional[str] = None
    package_config: Optional[Dict[str, Any]] = None


class ElectionPackageUpdate(BaseModel):
    """Schema for updating an election package"""

    status: Optional[str] = None
    coordinator_notes: Optional[str] = None
    package_config: Optional[Dict[str, Any]] = None
    applicant_snapshot: Optional[Dict[str, Any]] = None


class AssignPackageToElectionRequest(BaseModel):
    """Schema for assigning a ready election package to a draft election"""

    election_id: UUID = Field(
        ..., description="The ID of the draft election to add this package to"
    )


class ElectionPackageResponse(UTCResponseBase):
    """Schema for an election package"""

    id: UUID
    prospect_id: UUID
    pipeline_id: Optional[UUID] = None
    step_id: Optional[UUID] = None
    election_id: Optional[UUID] = None
    election_title: Optional[str] = None
    election_end_date: Optional[datetime] = None
    election_status: Optional[str] = None
    status: str
    applicant_snapshot: Optional[Dict[str, Any]] = None
    coordinator_notes: Optional[str] = None
    package_config: Optional[Dict[str, Any]] = None
    created_at: datetime
    updated_at: datetime

    model_config = _response_config


# --- Public Status Check Schema ---


# --- Inactivity Check Schemas ---


# --- Interview Schemas ---


# --- Event Link Schemas ---


class ProspectEventLinkCreate(BaseModel):
    """Schema for linking a prospect to an event"""

    event_id: UUID


class ProspectEventLinkResponse(UTCResponseBase):
    """Schema for a prospect-event link"""

    id: UUID
    prospect_id: UUID
    event_id: UUID
    event_title: Optional[str] = None
    event_type: Optional[str] = None
    custom_category: Optional[str] = None
    event_start: Optional[datetime] = None
    event_end: Optional[datetime] = None
    event_location: Optional[str] = None
    is_cancelled: bool = False
    notes: Optional[str] = None
    linked_by: Optional[UUID] = None
    linked_by_name: Optional[str] = None
    created_at: datetime

    model_config = _response_config


# --- Interview Schemas ---


class InterviewCreate(BaseModel):
    """Schema for creating an interview record"""

    notes: Optional[str] = None
    recommendation: Optional[str] = Field(
        None,
        description="recommend, recommend_with_reservations, do_not_recommend, undecided",
    )
    recommendation_notes: Optional[str] = None
    interviewer_role: Optional[str] = Field(
        None,
        max_length=100,
        description="Role of the interviewer, e.g. Membership Coordinator, Chief",
    )
    interview_date: Optional[UTCDateTime] = None
    step_id: Optional[UUID] = None


class InterviewUpdate(BaseModel):
    """Schema for updating an interview record"""

    notes: Optional[str] = None
    recommendation: Optional[str] = Field(
        None,
        description="recommend, recommend_with_reservations, do_not_recommend, undecided",
    )
    recommendation_notes: Optional[str] = None
    interviewer_role: Optional[str] = Field(None, max_length=100)
    interview_date: Optional[UTCDateTime] = None


class InterviewResponse(UTCResponseBase):
    """Schema for interview response"""

    id: UUID
    prospect_id: UUID
    pipeline_id: Optional[UUID] = None
    step_id: Optional[UUID] = None
    interviewer_id: Optional[UUID] = None
    interviewer_name: Optional[str] = None
    interviewer_role: Optional[str] = None
    notes: Optional[str] = None
    recommendation: Optional[str] = None
    recommendation_notes: Optional[str] = None
    interview_date: Optional[datetime] = None
    created_at: datetime
    updated_at: datetime

    model_config = _response_config


# --- Reference Schemas ---


class ReferenceCreate(BaseModel):
    """A person asked about the applicant.

    ``outcome`` and ``contacted_on`` stay empty until they are contacted.
    """

    name: str = Field(..., min_length=1, max_length=200)
    reference_type: Optional[str] = Field(None, max_length=100)
    contact_info: Optional[str] = Field(None, max_length=500)
    contacted_on: Optional[date] = None
    outcome: Optional[ReferenceOutcome] = None
    notes: Optional[str] = Field(None, max_length=5000)

    @field_validator("name")
    @classmethod
    def _name_is_not_blank(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("Enter the reference's name")
        return value.strip()


class ReferenceUpdate(BaseModel):
    """A partial update: an absent field is left alone, null clears it."""

    name: Optional[str] = Field(None, min_length=1, max_length=200)
    reference_type: Optional[str] = Field(None, max_length=100)
    contact_info: Optional[str] = Field(None, max_length=500)
    contacted_on: Optional[date] = None
    outcome: Optional[ReferenceOutcome] = None
    notes: Optional[str] = Field(None, max_length=5000)

    @field_validator("name")
    @classmethod
    def _name_is_not_blank(cls, value: Optional[str]) -> Optional[str]:
        if value is not None and not value.strip():
            raise ValueError("Enter the reference's name")
        return value.strip() if value is not None else None


class ReferenceResponse(UTCResponseBase):
    """A recorded reference"""

    id: UUID
    prospect_id: UUID
    step_id: Optional[UUID] = None
    name: str
    reference_type: Optional[str] = None
    contact_info: Optional[str] = None
    contacted_on: Optional[date] = None
    outcome: Optional[ReferenceOutcome] = None
    notes: Optional[str] = None
    recorded_by_name: Optional[str] = None
    created_at: datetime
    updated_at: datetime

    model_config = _response_config


class ReferenceCheckProgress(BaseModel):
    """Where the applicant's current Reference Check stage stands.

    ``complete`` is the server's own grading: it counts references with an
    outcome, leaving out anyone who could not be reached.
    """

    step_id: str
    required_count: int
    answered_count: int
    unfavorable_count: int
    required_before_advance: bool
    complete: bool


class ProspectReferencesResponse(BaseModel):
    """An applicant's references, and the current stage's progress if it is one."""

    references: List[ReferenceResponse] = []
    stage: Optional[ReferenceCheckProgress] = None


# --- Follow-up Form Schemas ---

# Bounds for what a public follow-up request may carry. The field-by-field
# limits are FormsService's; these stop a request large enough to cost memory
# before those checks run.
_FOLLOW_UP_MAX_ANSWERS = 500


def _bounded_answers(value: Dict[str, Any]) -> Dict[str, Any]:
    if len(value) > _FOLLOW_UP_MAX_ANSWERS:
        raise ValueError(f"A form has at most {_FOLLOW_UP_MAX_ANSWERS} answers")
    return value


class FollowUpChange(BaseModel):
    """One applicant-record value a follow-up submission changed."""

    field: str
    label: str
    old: Optional[str] = None
    new: Optional[str] = None
    # False when the record was left as it was: an email address another open
    # application already uses is recorded here for a coordinator instead.
    applied: bool = True


class FollowUpFormRequestResponse(UTCResponseBase):
    """A follow-up form sent to an applicant, as the pipeline screens show it.

    ``status`` is derived: ``not_sent`` while no email has gone out (mail is
    off, or the send failed), ``sent`` until a draft is saved, ``draft`` after,
    ``submitted`` once the applicant submits.
    """

    id: UUID
    prospect_id: UUID
    step_id: Optional[UUID] = None
    step_name: Optional[str] = None
    form_id: Optional[UUID] = None
    form_name: Optional[str] = None
    status: Literal["not_sent", "sent", "draft", "submitted"]
    first_sent_at: Optional[datetime] = None
    last_sent_at: Optional[datetime] = None
    draft_saved_at: Optional[datetime] = None
    submitted_at: Optional[datetime] = None
    submission_id: Optional[UUID] = None
    reminder_count: int = 0
    last_reminder_at: Optional[datetime] = None
    changes: List[FollowUpChange] = []
    contact_changed: bool = False
    contact_change_reviewed_at: Optional[datetime] = None
    contact_change_reviewed_by_name: Optional[str] = None


class ProspectAssignmentCreate(BaseModel):
    """Assign a member to an applicant."""

    user_id: UUID
    role: Literal["case_manager", "interviewer"]


class ProspectAssignmentResponse(UTCResponseBase):
    """A member assigned to an applicant."""

    id: UUID
    prospect_id: UUID
    user_id: UUID
    user_name: Optional[str] = None
    role: str
    assigned_by_name: Optional[str] = None
    created_at: Optional[datetime] = None


class ProspectAccessResponse(BaseModel):
    """What the caller may do with one applicant (app/services/prospect_access.py),
    so the screen offers exactly the actions the backend will accept."""

    roles: List[str] = []
    view_all: bool = False
    can_work: bool = False
    can_manage: bool = False
    can_see_full: bool = False
    can_log_interview: bool = False
    # The caller's most senior position, offered as the title an interview
    # they log is signed with. A suggestion only; the form keeps it editable.
    interviewer_title: Optional[str] = None


class InterviewPositionProgress(BaseModel):
    """One required interviewer position of an Interview Requirement stage."""

    position: str
    label: str
    satisfied: bool


class InterviewRequirementProgress(BaseModel):
    """Where the applicant's current Interview Requirement stage stands.

    ``recorded_count`` is how many different members have interviewed, and
    ``recommended_count`` how many of them gave the recommendation the stage
    asks for. ``recommended_count`` and ``recommendation_met`` are None when
    the stage asks for no recommendation, and also for a caller who sees only
    their own interview: whether another interviewer recommended the applicant
    is part of their assessment.
    """

    step_id: str
    required_count: int
    recorded_count: int
    required_recommendation: Optional[str] = None
    recommended_count: Optional[int] = None
    recommendation_met: Optional[bool] = None
    positions: List[InterviewPositionProgress] = []
    complete: bool


class MedicalScreeningProgress(BaseModel):
    """One required screening of a Medical Screening stage."""

    screening_type: str
    passed: bool


class MedicalRequirementProgress(BaseModel):
    """Where the applicant's current Medical Screening stage stands.

    ``enforced`` is False on a stage that lists screenings without insisting
    they are passed.
    """

    step_id: str
    enforced: bool
    screenings: List[MedicalScreeningProgress] = []
    complete: bool


class FollowUpAnswer(BaseModel):
    """One answer of a submitted follow-up form.

    A sensitive answer reaches a client only for a viewer holding
    ``sensitive_answers.view``, or for an assigned interviewer reading it
    through the Interview page's route; for anyone else ``answer`` is None and
    ``withheld`` is set.
    """

    field_id: str
    label: str
    answer: Optional[str] = None
    # The answer is a file or signature, downloaded through the interview
    # route's ``/answers/{field_id}/file``.
    has_file: bool = False
    is_sensitive: bool = False
    withheld: bool = False


class FollowUpAnswersResponse(UTCResponseBase):
    """A submitted follow-up form's answers, as the Interview page shows them."""

    request_id: UUID
    step_name: Optional[str] = None
    form_id: Optional[UUID] = None
    form_name: Optional[str] = None
    submitted_at: Optional[datetime] = None
    answers: List[FollowUpAnswer] = []


class PublicFollowUpFormField(BaseModel):
    """A field of a follow-up form, as the applicant's page renders it."""

    id: UUID
    label: str
    field_type: str
    placeholder: Optional[str] = None
    help_text: Optional[str] = None
    required: bool = False
    min_length: Optional[int] = None
    max_length: Optional[int] = None
    min_value: Optional[int] = None
    max_value: Optional[int] = None
    validation_pattern: Optional[str] = None
    options: Optional[List[Dict[str, str]]] = None
    condition_field_id: Optional[str] = None
    condition_operator: Optional[str] = None
    condition_value: Optional[str] = None
    sort_order: int = 0
    width: str = "full"
    is_sensitive: bool = False

    model_config = _response_config


class PublicFollowUpFormResponse(UTCResponseBase):
    """What the applicant's link opens: the form, filled with what is known.

    ``values`` is the saved draft where there is one, and otherwise what the
    applicant record holds for each pre-filled field.
    """

    form_name: str
    form_description: Optional[str] = None
    organization_name: Optional[str] = None
    applicant_first_name: str
    fields: List[PublicFollowUpFormField]
    values: Dict[str, Any]
    draft_saved_at: Optional[datetime] = None


class PublicFollowUpAnswers(BaseModel):
    """Answers sent from the applicant's page, as a draft or to submit."""

    data: Dict[str, Any]

    _check_data = field_validator("data")(_bounded_answers)


class PublicFollowUpDraftResponse(UTCResponseBase):
    draft_saved_at: datetime


class PublicFollowUpSubmitResponse(UTCResponseBase):
    submitted_at: datetime
    message: str = "Thank you. Your answers have been sent to the department."
