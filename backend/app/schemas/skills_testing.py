"""
Skills Testing Pydantic Schemas

Request and response schemas for skills testing endpoints.
"""

from datetime import datetime
from typing import List, Optional
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from app.models.skills_testing import (
    ResultDisclosure,
    ResultRelease,
    SkillTemplateVisibility,
)
from app.schemas.base import RefusesNull, UTCResponseBase
from app.schemas.column_bounds import FLOAT32_MAX, INT32_MAX, INT32_MIN
from app.schemas.enum_validation import validate_enum_value
from app.services.skills_testing_service import SCORE_MODES

# ============================================
# Criterion & Section Schemas (template structure)
# ============================================

# The criterion types the scorer and the examiner screen both understand.
# Anything outside this set is scored as nothing and rendered by the fallback
# branch, so a template built with (say) "checkbox" looks plausible in the
# builder and then contributes zero points to every percentage it appears in.
CRITERION_TYPES = ("pass_fail", "score", "checklist", "time_limit", "statement")

# Re-exported from the scoring service so the wire contract and the arithmetic
# can never drift apart on what a mode is called.
CRITERION_SCORE_MODES = SCORE_MODES

_RESULT_DISCLOSURE_VALUES = {e.value for e in ResultDisclosure}
_RESULT_RELEASE_VALUES = {e.value for e in ResultRelease}


def _validate_result_disclosure_value(v: Optional[str]) -> Optional[str]:
    """Reject an unrecognised disclosure tier rather than let it fall through.

    ``redact_test_for_view`` only special-cases "pending" and "scores"; any
    other string — "full", or a typo — returns the payload unredacted. A
    typo here must not silently grant full disclosure (SKT4-5).
    """
    if v is not None and v not in _RESULT_DISCLOSURE_VALUES:
        raise ValueError(
            f"Unknown result disclosure '{v}'. Expected one of: "
            + ", ".join(sorted(_RESULT_DISCLOSURE_VALUES))
        )
    return v


def _validate_result_release_value(v: Optional[str]) -> Optional[str]:
    """Reject an unrecognised release mode.

    ``resolve_result_view`` only holds a result back when this value equals
    ``ResultRelease.ON_RELEASE.value`` exactly; anything else — including a
    typo — behaves as immediate release (SKT4-5).
    """
    if v is not None and v not in _RESULT_RELEASE_VALUES:
        raise ValueError(
            f"Unknown result release mode '{v}'. Expected one of: "
            + ", ".join(sorted(_RESULT_RELEASE_VALUES))
        )
    return v


# Item caps on skill sheets and their results (owner decisions SKT4-1 and
# SKT4-2). The request-body byte ceiling alone admits roughly a million small
# items, each materialized, stored and later iterated for scoring and export.
# Generous: the largest sheet in the shipped library has 4 sections, 6
# criteria in a section and 5 checklist items. Result lists use the same caps
# as the template lists they mirror, so a valid sheet always fits its results.
MAX_TEMPLATE_SECTIONS = 100

# Longest validity a skill template may declare: ten years, in months.
MAX_VALID_FOR_MONTHS = 120
MAX_SECTION_CRITERIA = 200
MAX_CHECKLIST_ITEMS = 100
MAX_RESULT_VIEWER_POSITIONS = 100


class SkillCriterionSchema(BaseModel):
    """Schema for a single evaluation criterion within a template section"""

    label: str = Field(..., min_length=1, max_length=255)
    description: Optional[str] = None
    type: str = Field("pass_fail", max_length=50)
    required: bool = False
    sort_order: int = Field(0, ge=INT32_MIN, le=INT32_MAX)
    passing_score: Optional[float] = Field(None, ge=0, le=FLOAT32_MAX)
    max_score: Optional[float] = Field(None, ge=0, le=FLOAT32_MAX)
    time_limit_seconds: Optional[int] = Field(None, ge=0, le=INT32_MAX)
    checklist_items: Optional[List[str]] = Field(None, max_length=MAX_CHECKLIST_ITEMS)
    statement_text: Optional[str] = None
    # How a pass/fail-judged step touches the overall percentage:
    #   "none"   — recorded only; the mark appears on the scorecard and moves
    #              no number. What every such step did before this existed.
    #   "points" — worth max_score (or 1) points, earned by passing.
    #   "deduct" — costs deduction_points (or 1) off the total when failed.
    #
    # Null means "unset", which is not the same as "none": an unset pass/fail
    # step still follows the template-wide score_pass_fail_criteria toggle, so
    # templates written before per-step modes keep scoring identically.
    #
    # Ignored on score criteria (already point-carrying) and on statements
    # (read aloud, never judged) rather than rejected — an author toggling a
    # criterion's type should not have a save fail over a field that stopped
    # applying.
    score_mode: Optional[str] = None
    # Points taken off the total when a deduct-mode step is failed. Separate
    # from max_score deliberately: "maximum score" reads as the most a step can
    # earn, and a penalty is never earned, so overloading it would leave a
    # number whose meaning changed silently when the author switched modes.
    deduction_points: Optional[float] = Field(None, gt=0, le=FLOAT32_MAX)
    # Statements only. Whether reading this one aloud is inside the timed
    # evolution. Sheets differ: an opening statement that briefs the candidate
    # before they are in position is read off the clock, while a mid-evolution
    # prompt ("the patient is now in the elevator") happens within the time
    # limit and must be timed. Defaults off, which is how statements have always
    # behaved — they mark themselves as a section renders, and that is nobody's
    # action, so it must not start a clock on its own.
    starts_timer: bool = False

    @field_validator("type")
    @classmethod
    def validate_type(cls, v: str) -> str:
        if v not in CRITERION_TYPES:
            raise ValueError(
                f"Unknown criterion type '{v}'. Expected one of: "
                + ", ".join(CRITERION_TYPES)
            )
        return v

    @field_validator("score_mode")
    @classmethod
    def validate_score_mode(cls, v: Optional[str]) -> Optional[str]:
        # An unrecognised mode is rejected rather than ignored: the scorer
        # treats anything it does not know as "no effect", so a typo would
        # otherwise save cleanly and quietly score nothing — the same shape of
        # failure as an unknown criterion type.
        if v is not None and v not in CRITERION_SCORE_MODES:
            raise ValueError(
                f"Unknown score mode '{v}'. Expected one of: "
                + ", ".join(CRITERION_SCORE_MODES)
            )
        return v

    @model_validator(mode="after")
    def validate_scoring_bounds(self) -> "SkillCriterionSchema":
        """Reject a criterion whose numbers cannot produce a meaningful mark.

        The template builder already refuses both of these, but only in the
        browser — so a sheet posted by a script, an import or a future client
        could save a step that looks scorable and is not. Both failures are
        silent at scoring time, which is why they are rejected at the write
        rather than corrected at the read.
        """
        # A critical scored step passes at ``passing_score`` or above, so a
        # threshold above the ceiling is a step nobody can pass.
        if (
            self.passing_score is not None
            and self.max_score is not None
            and self.passing_score > self.max_score
        ):
            raise ValueError(
                f"Criterion '{self.label}': the passing score "
                f"({self.passing_score}) cannot be higher than the maximum "
                f"score ({self.max_score})."
            )

        # _criterion_point_value reads a scored step's worth entirely off
        # max_score, so one without it carries no points and contributes
        # nothing to the percentage it appears to be scored out of.
        if self.type == "score" and (self.max_score is None or self.max_score <= 0):
            raise ValueError(
                f"Criterion '{self.label}': a scored step needs a maximum "
                "score above 0, or it carries no points."
            )

        return self


class SkillTemplateSectionSchema(BaseModel):
    """Schema for a section within a skill template"""

    name: str = Field(..., min_length=1, max_length=255)
    description: Optional[str] = None
    sort_order: int = Field(0, ge=INT32_MIN, le=INT32_MAX)
    criteria: List[SkillCriterionSchema] = Field(
        default_factory=list, max_length=MAX_SECTION_CRITERIA
    )


# ============================================
# Skill Template Schemas
# ============================================


class SkillTemplateCreate(BaseModel):
    """Schema for creating a new skill template"""

    name: str = Field(..., min_length=1, max_length=255)
    description: Optional[str] = None
    category: Optional[str] = Field(None, max_length=100)
    sections: List[SkillTemplateSectionSchema] = Field(
        ..., min_length=1, max_length=MAX_TEMPLATE_SECTIONS
    )
    time_limit_seconds: Optional[int] = Field(None, ge=0, le=INT32_MAX)
    passing_percentage: Optional[float] = Field(None, ge=0, le=100)
    require_all_critical: bool = True
    # Off by default so a template's percentage keeps the meaning it has
    # everywhere else: points from score-type criteria only.
    score_pass_fail_criteria: bool = False
    tags: Optional[List[str]] = None
    visibility: str = "all_members"
    # Optional pipeline requirement this template's tests satisfy (hybrid link:
    # tests inherit it, overridable per test).
    requirement_id: Optional[UUID] = None
    # Months a passing official test stays valid; omit for a skill that does not
    # lapse. Upper bound is ten years, past which a typo is likelier than a rule.
    valid_for_months: Optional[int] = Field(None, ge=1, le=MAX_VALID_FOR_MONTHS)
    # Result disclosure — omit to inherit the organization default. See
    # ResultDisclosure / ResultRelease.
    result_disclosure: Optional[str] = Field(None, max_length=50)
    result_release: Optional[str] = Field(None, max_length=50)
    # Corporate position slugs whose holders may view results of these tests.
    result_viewer_positions: Optional[List[str]] = Field(
        None, max_length=MAX_RESULT_VIEWER_POSITIONS
    )

    @field_validator("result_disclosure")
    @classmethod
    def validate_result_disclosure(cls, v: Optional[str]) -> Optional[str]:
        return _validate_result_disclosure_value(v)

    @field_validator("result_release")
    @classmethod
    def validate_result_release(cls, v: Optional[str]) -> Optional[str]:
        return _validate_result_release_value(v)

    # The list endpoint shows members only rows whose visibility is exactly
    # "all_members", so an unrecognised value (a typo, different casing) would
    # hide the template from every member without saying why, and anything
    # past the column's 20 characters failed at flush as a 500.
    @field_validator("visibility")
    @classmethod
    def validate_visibility(cls, v: str) -> str:
        return validate_enum_value(v, SkillTemplateVisibility, "visibility")


class SkillSheetLibraryItem(BaseModel):
    """One sheet in the starter library, as the picker lists it.

    Summary only — an officer choosing between ten sheets needs the discipline
    and the shape, not 100 criteria on screen. The full structure arrives when
    they import it, and from then on it is their template to edit.
    """

    slug: str
    name: str
    description: Optional[str] = None
    category: Optional[str] = None
    tags: List[str] = Field(default_factory=list)
    section_count: int = 0
    criteria_count: int = 0
    critical_count: int = 0
    passing_percentage: Optional[float] = None
    time_limit_seconds: Optional[int] = None
    # Set when the department already holds a template with this name, so the
    # picker can say "already added" instead of quietly making a second copy.
    already_imported: bool = False


class SkillTemplateUpdate(RefusesNull):
    """Schema for updating a skill template"""

    name: Optional[str] = Field(None, min_length=1, max_length=255)
    description: Optional[str] = None
    category: Optional[str] = Field(None, max_length=100)
    sections: Optional[List[SkillTemplateSectionSchema]] = Field(
        None, max_length=MAX_TEMPLATE_SECTIONS
    )
    time_limit_seconds: Optional[int] = Field(None, ge=0, le=INT32_MAX)
    passing_percentage: Optional[float] = Field(None, ge=0, le=100)
    require_all_critical: Optional[bool] = None
    score_pass_fail_criteria: Optional[bool] = None
    tags: Optional[List[str]] = None
    visibility: Optional[str] = None
    requirement_id: Optional[UUID] = None
    # Months a passing official test stays valid; omit for a skill that does not
    # lapse. Upper bound is ten years, past which a typo is likelier than a rule.
    valid_for_months: Optional[int] = Field(None, ge=1, le=MAX_VALID_FOR_MONTHS)
    # Result disclosure — omit to inherit the organization default. See
    # ResultDisclosure / ResultRelease.
    result_disclosure: Optional[str] = Field(None, max_length=50)
    result_release: Optional[str] = Field(None, max_length=50)
    # Corporate position slugs whose holders may view results of these tests.
    result_viewer_positions: Optional[List[str]] = Field(
        None, max_length=MAX_RESULT_VIEWER_POSITIONS
    )

    # Nullable columns behind response fields that are plain bool / str: a stored
    # NULL is written and then fails to serialize on every read of the template.
    null_refused = frozenset({"visibility", "require_all_critical"})

    @field_validator("result_disclosure")
    @classmethod
    def validate_result_disclosure(cls, v: Optional[str]) -> Optional[str]:
        return _validate_result_disclosure_value(v)

    @field_validator("result_release")
    @classmethod
    def validate_result_release(cls, v: Optional[str]) -> Optional[str]:
        return _validate_result_release_value(v)

    # See SkillTemplateCreate.validate_visibility.
    @field_validator("visibility")
    @classmethod
    def validate_visibility(cls, v: Optional[str]) -> Optional[str]:
        return validate_enum_value(v, SkillTemplateVisibility, "visibility")


class SkillTemplateResponse(UTCResponseBase):
    """Schema for full skill template response"""

    id: UUID
    organization_id: UUID
    name: str
    description: Optional[str] = None
    category: Optional[str] = None
    version: int
    status: str
    visibility: str = "all_members"
    sections: list  # JSON — list of SkillTemplateSectionSchema dicts
    time_limit_seconds: Optional[int] = None
    passing_percentage: Optional[float] = None
    require_all_critical: bool
    score_pass_fail_criteria: bool = False
    requirement_id: Optional[UUID] = None
    valid_for_months: Optional[int] = None
    result_disclosure: Optional[str] = None
    result_release: Optional[str] = None
    result_viewer_positions: Optional[list] = None
    tags: Optional[list] = None
    created_at: datetime
    updated_at: datetime
    created_by: Optional[UUID] = None

    model_config = ConfigDict(from_attributes=True)


class SkillTemplateListResponse(UTCResponseBase):
    """Schema for skill template list items (summary view)"""

    id: UUID
    name: str
    description: Optional[str] = None
    category: Optional[str] = None
    status: str
    visibility: str = "all_members"
    version: int
    section_count: int = 0
    criteria_count: int = 0
    requirement_id: Optional[UUID] = None
    tags: Optional[list] = None
    created_at: datetime
    updated_at: datetime

    model_config = ConfigDict(from_attributes=True)


# ============================================
# Criterion & Section Result Schemas (test results)
# ============================================


class CriterionResultSchema(BaseModel):
    """Schema for a single criterion evaluation result"""

    criterion_id: Optional[str] = None
    criterion_label: Optional[str] = None
    passed: Optional[bool] = None
    score: Optional[float] = Field(None, ge=0, le=FLOAT32_MAX)
    time_seconds: Optional[int] = Field(None, ge=0, le=INT32_MAX)
    checklist_completed: Optional[List[bool]] = Field(
        None, max_length=MAX_CHECKLIST_ITEMS
    )
    notes: Optional[str] = None
    # The examiner could not observe this step, and said so. Distinct from a
    # blank (which now blocks completion) and from a failure: the candidate is
    # neither credited nor penalised, and the step leaves the point pool
    # entirely — the same treatment an unscored deduct step has always had.
    waived: Optional[bool] = None
    # Required whenever waived is true. A step dropped from a scorecard without
    # a stated reason is indistinguishable from one the examiner skipped to
    # save time, and the officer validating the result has no way to judge it.
    waive_reason: Optional[str] = Field(None, max_length=500)

    @model_validator(mode="after")
    def validate_waiver(self) -> "CriterionResultSchema":
        if self.waived and not (self.waive_reason or "").strip():
            raise ValueError(
                "A waived step needs a reason describing why it could not be "
                "observed."
            )
        return self


class SectionResultSchema(BaseModel):
    """Schema for a section evaluation result"""

    section_id: Optional[str] = None
    section_name: Optional[str] = None
    criteria_results: List[CriterionResultSchema] = Field(
        default_factory=list, max_length=MAX_SECTION_CRITERIA
    )
    section_score: Optional[float] = Field(None, ge=-FLOAT32_MAX, le=FLOAT32_MAX)
    section_passed: Optional[bool] = None
    notes: Optional[str] = None


# ============================================
# Skill Test Schemas
# ============================================


class SkillTestCreate(BaseModel):
    """Schema for creating (starting) a new skill test session"""

    # Client-minted id (owner decision: offline cold start). A device with no
    # signal creates the test locally under this id and sends it on reconnect;
    # a replay of the same create is answered with the existing test.
    id: Optional[UUID] = None
    # The template version a test started offline was scored against. The
    # server refuses the create if the sheet has changed since, rather than
    # freezing a snapshot that does not match the scorecard.
    expected_template_version: Optional[int] = Field(None, ge=1, le=INT32_MAX)
    template_id: UUID
    candidate_id: UUID
    notes: Optional[str] = None
    is_practice: bool = False
    # Override the requirement this specific test satisfies; defaults to the
    # template's requirement when omitted.
    requirement_id: Optional[UUID] = None
    # Per-test disclosure overrides; omit to inherit the template's.
    result_disclosure: Optional[str] = Field(None, max_length=50)
    result_release: Optional[str] = Field(None, max_length=50)
    result_viewer_positions: Optional[List[str]] = Field(
        None, max_length=MAX_RESULT_VIEWER_POSITIONS
    )

    @field_validator("result_disclosure")
    @classmethod
    def validate_result_disclosure(cls, v: Optional[str]) -> Optional[str]:
        return _validate_result_disclosure_value(v)

    @field_validator("result_release")
    @classmethod
    def validate_result_release(cls, v: Optional[str]) -> Optional[str]:
        return _validate_result_release_value(v)


class SkillTestUpdate(BaseModel):
    """Schema for updating a skill test (saving progress or results)"""

    status: Optional[str] = None
    section_results: Optional[List[SectionResultSchema]] = Field(
        None, max_length=MAX_TEMPLATE_SECTIONS
    )
    overall_score: Optional[float] = Field(None, ge=0, le=100)
    elapsed_seconds: Optional[int] = Field(None, ge=0, le=INT32_MAX)
    notes: Optional[str] = None
    result: Optional[str] = None
    requirement_id: Optional[UUID] = None
    result_disclosure: Optional[str] = Field(None, max_length=50)
    result_release: Optional[str] = Field(None, max_length=50)
    result_viewer_positions: Optional[List[str]] = Field(
        None, max_length=MAX_RESULT_VIEWER_POSITIONS
    )

    @field_validator("result_disclosure")
    @classmethod
    def validate_result_disclosure(cls, v: Optional[str]) -> Optional[str]:
        return _validate_result_disclosure_value(v)

    @field_validator("result_release")
    @classmethod
    def validate_result_release(cls, v: Optional[str]) -> Optional[str]:
        return _validate_result_release_value(v)

    # Optimistic concurrency: the version the client last saw. Omit to keep the
    # previous last-write-wins behavior; send it to be refused with 409 rather
    # than silently overwriting a concurrent edit.
    expected_version: Optional[int] = Field(None, ge=1, le=INT32_MAX)
    # Set once by the examiner screen when scoring is picked up again on a test
    # that already had time on the clock. Increments resume_count server-side;
    # the client cannot set the count directly, so a replayed save cannot
    # inflate it beyond one per pickup.
    resumed: Optional[bool] = None


class SkillTestCandidateResponse(BaseModel):
    """One selectable candidate for the start-test picker.

    All members get an id and a display name. Training officers also get
    the membership number when one is assigned.
    """

    id: UUID
    name: str
    member_reference: Optional[str] = None


class SkillTestViewerCreate(BaseModel):
    """Grant one member sight of a single test's result."""

    user_id: UUID


class SkillTestViewerResponse(UTCResponseBase):
    """A standing grant on one test."""

    id: UUID
    test_id: UUID
    user_id: UUID
    user_name: Optional[str] = None
    granted_by: Optional[UUID] = None
    granted_by_name: Optional[str] = None
    granted_at: Optional[datetime] = None

    model_config = ConfigDict(from_attributes=True)


class SkillTestCancelRequest(BaseModel):
    """Schema for cancelling a test abandoned before it was scored.

    The reason is optional — unlike a void, a cancellation withdraws no result
    and makes no claim about the candidate, so there is nothing a reader needs
    explained. It is appended to the test's notes when given.
    """

    reason: Optional[str] = Field(None, max_length=1000)


class SkillTestBulkValidateRequest(BaseModel):
    """Accept several submissions in one action.

    Capped rather than unbounded: each validation credits a pipeline
    requirement, spends an attempt and notifies a candidate, so a request is a
    burst of side effects and not just a write. The cap keeps one click's worth
    of consequences reviewable — and a queue longer than this is a sign the
    officer should be filtering, not selecting all.
    """

    test_ids: List[UUID] = Field(..., min_length=1, max_length=50)


class SkillTestBulkValidateResponse(BaseModel):
    """What actually happened, per test.

    Partial success is the normal case — a colleague may have validated or
    voided one of the selection between the officer loading the queue and
    acting on it — so this reports each outcome rather than failing the whole
    batch on the first refusal.
    """

    validated: List[UUID] = Field(default_factory=list)
    skipped: List[dict] = Field(default_factory=list)


class SkillTestReturnRequest(BaseModel):
    """Send a submitted result back to its examiner instead of accepting it.

    The reason is mandatory and non-trivial for the same purpose as a void's,
    but a different audience: a void explains a withdrawal to whoever reads the
    candidate's record later, while this tells the examiner what to fix. An
    examiner who reopens a test to "please correct" has learned nothing.
    """

    reason: str = Field(..., min_length=10, max_length=1000)


class SkillTestVoidRequest(BaseModel):
    """Schema for voiding an official test result.

    The reason is mandatory and non-trivial: a voided result stays visible in
    the candidate's history, so the record has to say why it was withdrawn.
    """

    reason: str = Field(..., min_length=10, max_length=1000)


class SkillTestResponse(UTCResponseBase):
    """Schema for full skill test response"""

    id: UUID
    organization_id: UUID
    template_id: UUID
    candidate_id: UUID
    # None once the examiner's account has been permanently deleted.
    examiner_id: Optional[UUID] = None
    requirement_id: Optional[UUID] = None
    status: str
    result: str
    is_practice: bool = False
    # Optimistic-concurrency counter; send it back as expected_version on write.
    version: int = 1
    section_results: Optional[list] = None
    overall_score: Optional[float] = None
    elapsed_seconds: Optional[int] = None
    notes: Optional[str] = None
    started_at: Optional[datetime] = None
    completed_at: Optional[datetime] = None
    created_at: datetime
    updated_at: datetime

    # Overrides set on this test itself. Usually null — the setting normally
    # lives on the template or the department default — so a UI that wants to
    # tell an officer what the candidate will see must read the effective_*
    # fields below, not these.
    result_disclosure: Optional[str] = None
    result_release: Optional[str] = None
    result_viewer_positions: Optional[list] = None
    released_at: Optional[datetime] = None
    released_by: Optional[UUID] = None

    # The policy actually in force, resolved down the test → template →
    # department chain. Sent so the officer-facing UI can state, before they
    # accept or void a result, exactly what the member will end up seeing —
    # without reimplementing the inheritance rules in TypeScript.
    effective_result_disclosure: Optional[str] = None
    effective_result_release: Optional[str] = None

    # Void trail — populated only when an official result has been withdrawn.
    voided_at: Optional[datetime] = None
    voided_by: Optional[UUID] = None
    void_reason: Optional[str] = None

    # Return trail — populated while a submission is back with its examiner for
    # correction, and cleared on the next completion. The examiner screen reads
    # these to show what the officer asked to be fixed.
    returned_at: Optional[datetime] = None
    returned_by: Optional[UUID] = None
    returned_by_name: Optional[str] = None
    return_reason: Optional[str] = None
    return_count: int = 0

    # How many times scoring was picked up again after the screen was left.
    resume_count: int = 0
    # Derived: whether the recorded duration is a trustworthy stopwatch reading.
    # False once a test has been resumed — the clock counts on from the last
    # save, so time before the interruption is missing and time spent getting
    # back in is not. Sent rather than left to each client to infer, so the
    # scorecard, the printed record and the export cannot disagree about it.
    timing_verified: bool = True

    # Validation trail — an official result counts only once a training officer
    # signs it off. Unset while a member-run test awaits review; set in the same
    # step when an officer completes the test themselves.
    validated_at: Optional[datetime] = None
    validated_by: Optional[UUID] = None
    # Derived: a completed official test with no sign-off yet. Sent so the UI
    # does not have to re-derive the rule from three separate fields.
    pending_validation: bool = False

    # Denormalized display names (populated in endpoint)
    template_name: Optional[str] = None
    candidate_name: Optional[str] = None
    examiner_name: Optional[str] = None
    voided_by_name: Optional[str] = None
    validated_by_name: Optional[str] = None

    # Template structure for active test rendering
    template_sections: Optional[list] = None
    template_time_limit_seconds: Optional[int] = None
    # Scoring rule the examiner screen has to state out loud: when this is on,
    # a critical criterion left unscored counts as a failure (see
    # calculate_test_result), so the UI warns before the test is submitted.
    template_require_all_critical: Optional[bool] = None
    # Whether pass/fail steps carry points on this test's template. Drives the
    # section tallies the examiner sees while scoring, which have to agree with
    # the ones the finished record reports.
    template_score_pass_fail_criteria: Optional[bool] = None

    # How the overall percentage was arrived at — point totals per section, the
    # threshold applied, and any critical step that decided the outcome. Sent
    # rather than derived client-side so the figures a scorecard shows as its
    # working cannot drift from the ones that actually scored the test. Shape
    # is build_score_breakdown()'s return value; None while a test is in
    # progress or its outcome is withheld.
    score_breakdown: Optional[dict] = None

    model_config = ConfigDict(from_attributes=True)


class SkillTestListResponse(UTCResponseBase):
    """Schema for skill test list items (summary view)"""

    id: UUID
    template_id: UUID
    template_name: Optional[str] = None
    candidate_id: UUID
    candidate_name: Optional[str] = None
    # None once the examiner's account has been permanently deleted.
    examiner_id: Optional[UUID] = None
    examiner_name: Optional[str] = None
    status: str
    result: str
    is_practice: bool = False
    overall_score: Optional[float] = None
    started_at: Optional[datetime] = None
    completed_at: Optional[datetime] = None
    created_at: datetime
    voided_at: Optional[datetime] = None
    validated_at: Optional[datetime] = None
    pending_validation: bool = False

    model_config = ConfigDict(from_attributes=True)


class SkillTestListPage(BaseModel):
    """One page of ``GET /tests``.

    ``total`` counts every row the filters match *and* the reader may see, not
    just the rows on this page, so a client can size its pager without fetching
    the rest.
    """

    items: List[SkillTestListResponse] = []
    total: int = 0


# ============================================
# Summary / Stats
# ============================================


class SkillTestingSummaryResponse(BaseModel):
    """Overall skills testing summary statistics"""

    total_templates: int = 0
    published_templates: int = 0
    total_tests: int = 0
    tests_this_month: int = 0
    pass_rate: Optional[float] = None
    average_score: Optional[float] = None
    # Member-run official results waiting on an officer's sign-off. Drives the
    # review queue badge; 0 for readers who cannot validate.
    pending_validation: int = 0
