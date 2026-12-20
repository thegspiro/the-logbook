"""
Schemas for member performance evaluations.

``TemplateDefinition`` and ``TemplateWorkflow`` are the canonical stored shape
of ``evaluation_template_versions.definition`` / ``.workflow`` (CLAUDE.md
pitfall #20): every write goes through them, and what is stored is their
``model_dump()``, never the raw request body.

Validation is split in two on purpose. The shape — types, keys, ranges,
references to things that exist — is checked on every save, so a draft can
never hold something a later reader cannot parse. Completeness — at least one
rated item, weights adding up to 100, a workflow that ends in an
acknowledgement — is checked only when a draft is published
(``definition_publish_errors`` / ``workflow_publish_errors``), so a department
can save a half-built form and come back to it.

Responses are snake_case, like the rest of the reports module.
"""

import re
from datetime import date, datetime
from enum import Enum
from typing import Annotated, Any, List, Literal, Optional

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from app.models.evaluation import EvaluationStepType, EvaluationTemplateKind
from app.services.evaluation_data_sources import DATA_SOURCES_BY_KEY
from app.utils.membership import MemberClass, MemberStatus

_KEY = re.compile(r"^[a-z][a-z0-9_]{0,49}$")
_KEY_HINT = (
    "must start with a lowercase letter and use only lowercase letters, digits "
    "and underscores (at most 50 characters)"
)

MAX_SECTIONS = 30
MAX_ITEMS_PER_SECTION = 40
MAX_STEPS = 12


def _check_key(value: str, what: str) -> str:
    if not _KEY.match(value):
        raise ValueError(f"{what} key '{value}' {_KEY_HINT}")
    return value


class EvaluationTool(str, Enum):
    """How an item is answered."""

    LABELED_SCALE = "labeled_scale"
    NUMERIC_SCALE = "numeric_scale"
    MEETS = "meets"
    CHECKLIST = "checklist"
    NARRATIVE = "narrative"
    GOALS = "goals"
    # Rates each goal the member's previous review set. The goals are copied
    # into the evaluation when it is drafted, so the record carries them.
    GOAL_REVIEW = "goal_review"


#: Tools that produce a number, and so can be weighted and scored.
SCORED_TOOLS = frozenset(
    {EvaluationTool.LABELED_SCALE, EvaluationTool.NUMERIC_SCALE, EvaluationTool.MEETS}
)
SCALE_TOOLS = frozenset({EvaluationTool.LABELED_SCALE, EvaluationTool.NUMERIC_SCALE})


class ScaleLevel(BaseModel):
    value: int = Field(ge=0, le=10)
    label: str = Field(min_length=1, max_length=60)
    # The behavior that earns this level. Required on a labeled scale at
    # publish, since an unanchored scale is what the anchors exist to replace.
    anchor: Optional[str] = Field(default=None, max_length=500)

    @field_validator("label")
    @classmethod
    def _strip_label(cls, v: str) -> str:
        v = v.strip()
        if not v:
            raise ValueError("A scale level needs a label")
        return v

    @field_validator("anchor")
    @classmethod
    def _blank_anchor(cls, v: Optional[str]) -> Optional[str]:
        return v.strip() or None if v is not None else None


# The largest value a data source can report: hours and counts over a review
# period stay far below it, and a percentage below 100.
MAX_BAND_VALUE = 100_000


class ScoreBand(BaseModel):
    """``min`` inclusive, ``max`` exclusive; ``max`` None means "and above"."""

    min: float = Field(ge=0, le=MAX_BAND_VALUE)
    max: Optional[float] = Field(default=None, ge=0, le=MAX_BAND_VALUE)
    score: int = Field(ge=0, le=10)

    @model_validator(mode="after")
    def _ordered(self) -> "ScoreBand":
        if self.max is not None and self.max <= self.min:
            raise ValueError("A score band's upper bound must be above its lower bound")
        return self


class ScoringRule(BaseModel):
    bands: List[ScoreBand] = Field(min_length=1, max_length=10)

    @model_validator(mode="after")
    def _contiguous(self) -> "ScoringRule":
        bands = sorted(self.bands, key=lambda b: b.min)
        for lower, upper in zip(bands, bands[1:]):
            if lower.max is None:
                raise ValueError("Only the highest score band may be open-ended")
            if upper.min < lower.max:
                raise ValueError("Score bands overlap")
        self.bands = bands
        return self


class DataBlock(BaseModel):
    source: str
    scoring_rule: Optional[ScoringRule] = None

    @model_validator(mode="after")
    def _known_source(self) -> "DataBlock":
        source = DATA_SOURCES_BY_KEY.get(self.source)
        if source is None:
            raise ValueError(f"Unknown data source '{self.source}'")
        if self.scoring_rule is not None and not source.scoreable:
            raise ValueError(
                f"'{source.label}' is "
                + ("a list" if source.unit == "list" else "a record, not a grade")
                + " and cannot be scored"
            )
        return self


class TemplateItem(BaseModel):
    key: str
    label: str = Field(min_length=1, max_length=150)
    help_text: Optional[str] = Field(default=None, max_length=1000)
    tool: EvaluationTool
    levels: List[ScaleLevel] = Field(default_factory=list, max_length=11)
    allow_na: bool = False
    # Percentage of the weighted overall; 0 leaves a scored item out of it.
    weight: int = Field(default=0, ge=0, le=100)
    # Levels at which the evaluator must describe a specific instance.
    require_example_for: List[Annotated[int, Field(ge=0, le=10)]] = Field(
        default_factory=list, max_length=11
    )
    checklist_options: List[str] = Field(default_factory=list, max_length=30)
    comment: Literal["none", "optional", "required"] = "optional"
    # Whether the member answers this item in their self-evaluation.
    include_in_self_evaluation: bool = True
    data_block: Optional[DataBlock] = None

    @field_validator("key")
    @classmethod
    def _key(cls, v: str) -> str:
        return _check_key(v, "Item")

    @field_validator("checklist_options")
    @classmethod
    def _options(cls, v: List[str]) -> List[str]:
        cleaned = [o.strip() for o in v]
        if any(not o or len(o) > 150 for o in cleaned):
            raise ValueError("Checklist options must be 1 to 150 characters")
        if len(set(cleaned)) != len(cleaned):
            raise ValueError("Checklist options must be distinct")
        return cleaned

    @model_validator(mode="after")
    def _consistent(self) -> "TemplateItem":
        values = [level.value for level in self.levels]
        if self.tool in SCALE_TOOLS:
            if values and values != list(range(values[0], values[0] + len(values))):
                raise ValueError(
                    f"'{self.label}': scale levels must be consecutive whole numbers"
                )
        elif self.levels:
            raise ValueError(f"'{self.label}': only a scale has levels")
        if self.tool not in SCORED_TOOLS and self.weight:
            raise ValueError(f"'{self.label}': only a rated item can carry weight")
        if self.tool != EvaluationTool.CHECKLIST and self.checklist_options:
            raise ValueError(f"'{self.label}': only a checklist has options")
        if self.tool == EvaluationTool.GOAL_REVIEW:
            if self.data_block is not None:
                raise ValueError(
                    f"'{self.label}' rates last review's goals and takes no figures"
                )
            if self.allow_na:
                raise ValueError(
                    f"'{self.label}': each goal is marked not applicable on its own"
                )
        if not set(self.require_example_for) <= set(values):
            raise ValueError(
                f"'{self.label}': examples can only be required at levels the "
                "scale has"
            )
        rule = self.data_block.scoring_rule if self.data_block else None
        if rule is not None:
            if self.tool not in SCALE_TOOLS:
                raise ValueError(
                    f"'{self.label}': a scoring rule suggests a level, so it needs "
                    "a scale"
                )
            if values and any(b.score not in values for b in rule.bands):
                raise ValueError(
                    f"'{self.label}': every score band must name a level of the scale"
                )
        return self


class TemplateSection(BaseModel):
    key: str
    title: str = Field(min_length=1, max_length=150)
    description: Optional[str] = Field(default=None, max_length=1000)
    # Shown only to members holding one of the definition's officer ranks.
    officer_only: bool = False
    # The section's share of the overall when ``overall_mode`` is
    # ``sectioned``; its items' weights are then shares of the section.
    weight: int = Field(default=0, ge=0, le=100)
    items: List[TemplateItem] = Field(
        default_factory=list, max_length=MAX_ITEMS_PER_SECTION
    )

    @field_validator("key")
    @classmethod
    def _key(cls, v: str) -> str:
        return _check_key(v, "Section")


#: The five grades every section and overall score is reported in, lowest
#: first. Fixed for the same reason as ``OVERALL_LEVELS``, which uses the
#: same words: a grade is compared across members and years.
GRADE_LEVELS = (1, 2, 3, 4, 5)


class GradeBand(BaseModel):
    """The lowest score, on the 1-5 grade scale, that earns ``level``."""

    level: int = Field(ge=1, le=5)
    min: float = Field(ge=1, le=5)


def default_grade_bands() -> List["GradeBand"]:
    """Half-way between levels, so a score reads as the nearest grade."""
    return [
        GradeBand(level=1, min=1.0),
        GradeBand(level=2, min=1.5),
        GradeBand(level=3, min=2.5),
        GradeBand(level=4, min=3.5),
        GradeBand(level=5, min=4.5),
    ]


class TemplateDefinition(BaseModel):
    sections: List[TemplateSection] = Field(
        default_factory=list, max_length=MAX_SECTIONS
    )
    # ``sectioned`` grades each section from its own items and the overall
    # from the sections' weights; ``weighted`` is the older single
    # percentage, kept so forms built with it score as they always have.
    overall_mode: Literal["weighted", "sectioned", "evaluator", "none"] = "weighted"
    # The scores that count as each grade, used in ``sectioned`` mode for
    # every section and for the overall alike.
    grade_bands: List[GradeBand] = Field(default_factory=default_grade_bands)
    # Rank codes (``operational_ranks.rank_code``) that add officer-only
    # sections. Checked against the department's ranks by the service.
    officer_ranks: List[str] = Field(default_factory=list, max_length=50)

    @model_validator(mode="after")
    def _unique_keys(self) -> "TemplateDefinition":
        section_keys = [s.key for s in self.sections]
        if len(set(section_keys)) != len(section_keys):
            raise ValueError("Section keys must be unique")
        item_keys = [i.key for s in self.sections for i in s.items]
        if len(set(item_keys)) != len(item_keys):
            raise ValueError("Item keys must be unique across the template")
        goal_reviews = [
            i
            for s in self.sections
            for i in s.items
            if i.tool == EvaluationTool.GOAL_REVIEW
        ]
        if len(goal_reviews) > 1:
            raise ValueError("Only one item can rate the last review's goals")
        self.officer_ranks = list(dict.fromkeys(self.officer_ranks))
        bands = sorted(self.grade_bands, key=lambda b: b.level)
        if [b.level for b in bands] != list(GRADE_LEVELS):
            raise ValueError("Give one score range for each of the five grades")
        if bands[0].min != 1:
            raise ValueError("The lowest grade must start at 1")
        if any(lower.min >= upper.min for lower, upper in zip(bands, bands[1:])):
            raise ValueError("Each higher grade must start at a higher score")
        self.grade_bands = bands
        return self


def definition_publish_errors(definition: TemplateDefinition) -> List[str]:
    """What stops a saved draft from being published."""
    errors: List[str] = []
    items = [i for s in definition.sections for i in s.items]
    if not items:
        errors.append("Add at least one item.")
    for section in definition.sections:
        if not section.items:
            errors.append(f"Section '{section.title}' has no items.")
    for item in items:
        if item.tool in SCALE_TOOLS and len(item.levels) < 2:
            errors.append(f"'{item.label}' needs at least two scale levels.")
        if item.tool == EvaluationTool.LABELED_SCALE and any(
            not level.anchor for level in item.levels
        ):
            errors.append(f"'{item.label}': describe the behavior for every level.")
        if item.tool == EvaluationTool.CHECKLIST and not item.checklist_options:
            errors.append(f"'{item.label}' has no checklist options.")
    if definition.overall_mode == "weighted":
        weights = [i.weight for i in items if i.tool in SCORED_TOOLS]
        if not any(weights):
            errors.append("A weighted overall needs at least one weighted item.")
        elif sum(weights) != 100:
            errors.append(f"Item weights add up to {sum(weights)}%, not 100%.")
    elif definition.overall_mode == "sectioned":
        errors.extend(_sectioned_errors(definition))
    if any(s.officer_only for s in definition.sections) and not (
        definition.officer_ranks
    ):
        errors.append("Choose the ranks that receive the officer-only sections.")
    return errors


def _sectioned_errors(definition: TemplateDefinition) -> List[str]:
    """A by-section overall: each graded section's items share 100% of it,
    and the graded sections share 100% of the overall."""
    errors: List[str] = []
    graded = 0
    section_total = 0
    for section in definition.sections:
        item_weights = [
            i.weight for i in section.items if i.tool in SCORED_TOOLS and i.weight
        ]
        if section.weight and not item_weights:
            errors.append(
                f"Section '{section.title}' counts toward the overall but no item "
                "in it is weighted."
            )
        elif item_weights and not section.weight:
            errors.append(
                f"Section '{section.title}' has weighted items; give the section "
                "a weight too."
            )
        elif item_weights and sum(item_weights) != 100:
            errors.append(
                f"Item weights in '{section.title}' add up to "
                f"{sum(item_weights)}%, not 100%."
            )
        if section.weight:
            graded += 1
            section_total += section.weight
    if not graded:
        errors.append("Weight at least one section to calculate an overall grade.")
    elif section_total != 100:
        errors.append(f"Section weights add up to {section_total}%, not 100%.")
    return errors


class StepActor(BaseModel):
    """Who acts on a step.

    ``member`` and ``evaluator`` are the evaluation's own people; ``position``
    is anyone holding that department position; ``view_all`` is anyone who may
    read every evaluation, which is who calibrates.
    """

    kind: Literal["member", "evaluator", "position", "view_all"]
    position_id: Optional[str] = Field(default=None, max_length=36)

    @model_validator(mode="after")
    def _position(self) -> "StepActor":
        if (self.kind == "position") != (self.position_id is not None):
            raise ValueError("A position is named exactly when the actor is a position")
        return self


# The actor each step type may have. Fixed rather than configurable where the
# step is about a particular person: only the member writes their
# self-evaluation, only the assigned evaluator evaluates.
_ALLOWED_ACTORS: dict[str, frozenset[str]] = {
    EvaluationStepType.SELF_EVALUATION.value: frozenset({"member"}),
    EvaluationStepType.EVALUATOR.value: frozenset({"evaluator"}),
    EvaluationStepType.CALIBRATION.value: frozenset({"view_all"}),
    EvaluationStepType.APPROVAL.value: frozenset({"position"}),
    EvaluationStepType.MEMBER_ACKNOWLEDGEMENT.value: frozenset({"member"}),
}
_ONCE_ONLY = frozenset(
    {
        EvaluationStepType.SELF_EVALUATION.value,
        EvaluationStepType.EVALUATOR.value,
        EvaluationStepType.CALIBRATION.value,
        EvaluationStepType.MEMBER_ACKNOWLEDGEMENT.value,
    }
)
# Steps run in this order of type; approvals may repeat in the middle.
_TYPE_ORDER = {
    EvaluationStepType.SELF_EVALUATION.value: 0,
    EvaluationStepType.EVALUATOR.value: 1,
    EvaluationStepType.CALIBRATION.value: 2,
    EvaluationStepType.APPROVAL.value: 3,
    EvaluationStepType.MEMBER_ACKNOWLEDGEMENT.value: 4,
}


class WorkflowStep(BaseModel):
    key: str
    type: EvaluationStepType
    label: str = Field(min_length=1, max_length=100)
    actor: StepActor
    # Days after the review period ends.
    due_days: int = Field(ge=0, le=365)

    @field_validator("key")
    @classmethod
    def _key(cls, v: str) -> str:
        return _check_key(v, "Step")

    @model_validator(mode="after")
    def _actor_fits(self) -> "WorkflowStep":
        if self.actor.kind not in _ALLOWED_ACTORS[self.type.value]:
            raise ValueError(f"'{self.label}': that actor cannot act on this step")
        return self


class TemplateWorkflow(BaseModel):
    steps: List[WorkflowStep] = Field(default_factory=list, max_length=MAX_STEPS)
    reminder_days_before: int = Field(default=3, ge=0, le=30)
    # When the member misses the self-evaluation deadline, the evaluator may
    # go on without it, and the PDF records that it was not submitted.
    evaluator_may_proceed_without_self_evaluation: bool = True
    # Days after finalization in which the member may attach a written
    # response. Thirty follows Cal. Gov. Code 3256.
    response_window_days: int = Field(default=30, ge=0, le=365)

    @model_validator(mode="after")
    def _ordered(self) -> "TemplateWorkflow":
        keys = [s.key for s in self.steps]
        if len(set(keys)) != len(keys):
            raise ValueError("Step keys must be unique")
        types = [s.type.value for s in self.steps]
        for once in _ONCE_ONLY:
            if types.count(once) > 1:
                raise ValueError("A workflow has at most one step of each kind")
        ranks = [_TYPE_ORDER[t] for t in types]
        if ranks != sorted(ranks):
            raise ValueError(
                "Steps run in order: self-evaluation, evaluator, calibration, "
                "approvals, then the member's acknowledgement"
            )
        dues = [s.due_days for s in self.steps]
        if dues != sorted(dues):
            raise ValueError("A later step cannot be due before an earlier one")
        return self


def workflow_publish_errors(
    workflow: TemplateWorkflow, kind: EvaluationTemplateKind
) -> List[str]:
    errors: List[str] = []
    types = [s.type for s in workflow.steps]
    if EvaluationStepType.EVALUATOR not in types:
        errors.append("The workflow needs an evaluator step.")
    if kind == EvaluationTemplateKind.ANNUAL:
        if not types or types[-1] != EvaluationStepType.MEMBER_ACKNOWLEDGEMENT:
            errors.append(
                "An annual evaluation ends with the member's acknowledgement."
            )
    else:
        # An interim check-in carries no signatures (owner decision 2026-10-31).
        signed = {
            EvaluationStepType.APPROVAL,
            EvaluationStepType.MEMBER_ACKNOWLEDGEMENT,
            EvaluationStepType.CALIBRATION,
        }
        if any(t in signed for t in types):
            errors.append(
                "A check-in has only the self-evaluation and evaluator steps."
            )
    return errors


def default_definition() -> TemplateDefinition:
    return TemplateDefinition()


def default_workflow(kind: EvaluationTemplateKind) -> TemplateWorkflow:
    steps = [
        WorkflowStep(
            key="self_evaluation",
            type=EvaluationStepType.SELF_EVALUATION,
            label="Self-evaluation",
            actor=StepActor(kind="member"),
            due_days=14,
        ),
        WorkflowStep(
            key="evaluator",
            type=EvaluationStepType.EVALUATOR,
            label="Evaluator",
            actor=StepActor(kind="evaluator"),
            due_days=30,
        ),
    ]
    if kind == EvaluationTemplateKind.ANNUAL:
        steps.append(
            WorkflowStep(
                key="member_acknowledgement",
                type=EvaluationStepType.MEMBER_ACKNOWLEDGEMENT,
                label="Member acknowledgement",
                actor=StepActor(kind="member"),
                due_days=58,
            )
        )
    return TemplateWorkflow(steps=steps)


# ---------------------------------------------------------------- templates ---


class _Matching(BaseModel):
    member_class: Optional[str] = None
    member_status: Optional[str] = None

    @field_validator("member_class")
    @classmethod
    def _class(cls, v: Optional[str]) -> Optional[str]:
        v = (v or "").strip().lower() or None
        if v is not None and v not in MemberClass.ALL:
            raise ValueError(f"Unknown member class '{v}'")
        return v

    @field_validator("member_status")
    @classmethod
    def _status(cls, v: Optional[str]) -> Optional[str]:
        v = (v or "").strip().lower() or None
        allowed = {
            value
            for name, value in vars(MemberStatus).items()
            if name.isupper() and isinstance(value, str)
        }
        if v is not None and v not in allowed:
            raise ValueError(f"Unknown member status '{v}'")
        return v


class EvaluationTemplateCreate(_Matching):
    name: str = Field(min_length=1, max_length=150)
    description: Optional[str] = Field(default=None, max_length=2000)
    kind: EvaluationTemplateKind = EvaluationTemplateKind.ANNUAL
    # A key from ``GET /evaluations/templates/starters``: the first draft is
    # filled from it instead of left empty. Checked by the service, which
    # owns the catalog.
    starter: Optional[str] = Field(default=None, max_length=50)
    # Rank codes that receive a starter's officer-only sections. Required by,
    # and only accepted with, a starter that has them; checked against the
    # department's ranks by the service.
    officer_ranks: Optional[
        List[Annotated[str, Field(min_length=1, max_length=50)]]
    ] = Field(default=None, max_length=50)

    @field_validator("name")
    @classmethod
    def _name(cls, v: str) -> str:
        v = v.strip()
        if not v:
            raise ValueError("A template needs a name")
        return v


class EvaluationTemplateUpdate(_Matching):
    """Partial update; an omitted field is left alone, an explicit null on
    ``description`` / ``member_class`` / ``member_status`` clears it."""

    name: Optional[str] = Field(default=None, min_length=1, max_length=150)
    description: Optional[str] = Field(default=None, max_length=2000)
    is_active: Optional[bool] = None

    @field_validator("name")
    @classmethod
    def _name(cls, v: Optional[str]) -> Optional[str]:
        if v is None:
            return v
        v = v.strip()
        if not v:
            raise ValueError("A template needs a name")
        return v


class EvaluationStarterResponse(BaseModel):
    """A starter a new template can be created from, with what it covers."""

    key: str
    name: str
    description: str
    kind: EvaluationTemplateKind
    member_class: Optional[str] = None
    member_status: Optional[str] = None
    section_titles: List[str]
    # Creating from it needs ``officer_ranks``.
    needs_officer_ranks: bool = False


class TemplateDraftWrite(BaseModel):
    definition: TemplateDefinition
    workflow: TemplateWorkflow


class TemplateVersionSummary(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    version_number: int
    published_at: Optional[datetime] = None


class TemplateVersionResponse(TemplateVersionSummary):
    definition: TemplateDefinition
    workflow: TemplateWorkflow
    updated_at: Optional[datetime] = None


class EvaluationTemplateSummary(BaseModel):
    id: str
    name: str
    description: Optional[str] = None
    kind: EvaluationTemplateKind
    member_class: Optional[str] = None
    member_status: Optional[str] = None
    is_active: bool
    published_version: Optional[int] = None
    has_draft: bool
    evaluations_count: int
    updated_at: Optional[datetime] = None


class EvaluationTemplateDetail(EvaluationTemplateSummary):
    draft: Optional[TemplateVersionResponse] = None
    published: Optional[TemplateVersionResponse] = None
    versions: List[TemplateVersionSummary] = Field(default_factory=list)


class PublishResult(BaseModel):
    """``errors`` lists what stops publishing; empty when it succeeded."""

    published: bool
    errors: List[str] = Field(default_factory=list)
    template: Optional[EvaluationTemplateDetail] = None


class BuilderPosition(BaseModel):
    id: str
    name: str


class BuilderRank(BaseModel):
    rank_code: str
    display_name: str
    is_active: bool


class BuilderOptions(BaseModel):
    """The department's own names the builder offers in its pickers: who may
    approve, and which ranks receive officer sections."""

    positions: List[BuilderPosition]
    ranks: List[BuilderRank]


class ScoringBandLine(BaseModel):
    """One range of an item's scoring rule, as the snapshot words it."""

    score: int
    range: str
    matched: bool = False


class DataSourceResponse(BaseModel):
    key: str
    label: str
    unit: str
    module: str
    description: str
    scoreable: bool
    # Why the department cannot measure this source, when it cannot; set only
    # by the builder's catalog (``GET /evaluations/data-sources``).
    unavailable_reason: Optional[str] = None


# ------------------------------------------------------------------ periods ---


class EvaluationPeriodCreate(BaseModel):
    name: str = Field(min_length=1, max_length=150)
    start_date: date
    end_date: date

    @field_validator("name")
    @classmethod
    def _name(cls, v: str) -> str:
        v = v.strip()
        if not v:
            raise ValueError("A review period needs a name")
        return v

    @model_validator(mode="after")
    def _ordered(self) -> "EvaluationPeriodCreate":
        if self.end_date < self.start_date:
            raise ValueError("A review period cannot end before it starts")
        return self


class EvaluationPeriodUpdate(BaseModel):
    name: Optional[str] = Field(default=None, min_length=1, max_length=150)
    start_date: Optional[date] = None
    end_date: Optional[date] = None
    is_closed: Optional[bool] = None

    @field_validator("name")
    @classmethod
    def _name(cls, v: Optional[str]) -> Optional[str]:
        if v is None:
            return v
        v = v.strip()
        if not v:
            raise ValueError("A review period needs a name")
        return v


class EvaluationPeriodResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    name: str
    start_date: date
    end_date: date
    is_closed: bool
    evaluations_count: int = 0
    created_at: Optional[datetime] = None
    updated_at: Optional[datetime] = None


# -------------------------------------------------------------- evaluations ---

#: The scale an evaluator picks an overall rating from when a template's
#: ``overall_mode`` is ``evaluator``. Fixed rather than per-template: the
#: overall rating is compared across members and years, which a scale each
#: template could redefine would defeat.
OVERALL_LEVELS: List[ScaleLevel] = [
    ScaleLevel(value=1, label="Unsatisfactory"),
    ScaleLevel(value=2, label="Needs improvement"),
    ScaleLevel(value=3, label="Meets expectations"),
    ScaleLevel(value=4, label="Exceeds expectations"),
    ScaleLevel(value=5, label="Outstanding"),
]

MAX_ANSWER_TEXT = 5000


def _blank_to_none(v: Optional[str]) -> Optional[str]:
    if v is None:
        return None
    v = v.strip()
    return v or None


class GoalResult(str, Enum):
    """How far a goal from the previous review was met."""

    MET = "met"
    PARTLY_MET = "partly_met"
    NOT_MET = "not_met"
    # The goal no longer applies (an assignment changed, say), so it is not
    # counted as missed.
    NOT_APPLICABLE = "not_applicable"


class GoalRating(BaseModel):
    model_config = ConfigDict(extra="forbid")

    result: Optional[GoalResult] = None
    comment: Optional[str] = Field(default=None, max_length=MAX_ANSWER_TEXT)

    @field_validator("comment")
    @classmethod
    def _blank(cls, v: Optional[str]) -> Optional[str]:
        return _blank_to_none(v)


#: Goals one Goals item may hold.
MAX_GOALS_PER_ITEM = 20
_GOAL_ID = re.compile(r"^[A-Za-z0-9_-]{1,40}$")


class GoalEntry(BaseModel):
    """One goal on a Goals item. ``id`` is chosen by the form and stays with
    the goal, so next year's review can rate this goal by it."""

    model_config = ConfigDict(extra="forbid")

    id: str
    # Blank while the goal is still being written; a save drops it.
    text: str = Field(default="", max_length=MAX_ANSWER_TEXT)
    target_date: Optional[date] = None

    @field_validator("id")
    @classmethod
    def _id(cls, v: str) -> str:
        if not _GOAL_ID.match(v):
            raise ValueError("A goal's id is 1 to 40 letters, digits, - or _")
        return v

    @field_validator("text", mode="before")
    @classmethod
    def _strip(cls, v: Any) -> Any:
        return v.strip() if isinstance(v, str) else v


class ItemAnswer(BaseModel):
    """One item's answer in an evaluator's part or a self-evaluation.

    The canonical stored shape of an entry in ``evaluation_parts.content``
    (CLAUDE.md pitfall #20): ``rating`` is the scale level given (``1`` /
    ``0`` for meets / does not meet), ``text`` the answer to a narrative or
    goals item, ``comment`` the remark beside a rated one, ``example`` the
    specific instance a level requires, ``justification`` the evaluator's
    reason for departing from the score the data suggested, and
    ``goal_ratings`` a goal-review item's result for each goal the previous
    review set, keyed ``<goals item>:<goal id>`` (a bare goals-item key only
    on an answer saved before 2026-11-22), and ``goals`` a Goals
    item's goals.

    A Goals item's canonical shape is ``goals``; ``save_part`` turns a
    ``text`` answer into one goal. A part saved before goals were a list
    (2026-11-22) keeps its ``text``: a submitted part is in the record hash
    its signatures attest to, so it is read as it is, never rewritten.
    """

    model_config = ConfigDict(extra="forbid")

    rating: Optional[int] = Field(default=None, ge=0, le=10)
    na: bool = False
    checked: List[str] = Field(default_factory=list, max_length=30)
    text: Optional[str] = Field(default=None, max_length=MAX_ANSWER_TEXT)
    comment: Optional[str] = Field(default=None, max_length=MAX_ANSWER_TEXT)
    example: Optional[str] = Field(default=None, max_length=MAX_ANSWER_TEXT)
    justification: Optional[str] = Field(default=None, max_length=MAX_ANSWER_TEXT)
    goal_ratings: dict[str, GoalRating] = Field(
        default_factory=dict, max_length=MAX_SECTIONS * MAX_ITEMS_PER_SECTION
    )
    # A Goals item's goals, each with an optional target date. An answer
    # written before goals were a list holds its goals as ``text`` instead.
    goals: List[GoalEntry] = Field(default_factory=list, max_length=MAX_GOALS_PER_ITEM)

    @field_validator("text", "comment", "example", "justification")
    @classmethod
    def _blank(cls, v: Optional[str]) -> Optional[str]:
        return _blank_to_none(v)

    @model_validator(mode="after")
    def _na_is_unanswered(self) -> "ItemAnswer":
        if self.na and self.rating is not None:
            raise ValueError("An item marked N/A cannot also be rated")
        ids = [g.id for g in self.goals]
        if len(set(ids)) != len(ids):
            raise ValueError("Each goal needs its own id")
        return self


class GradeOverride(BaseModel):
    """An evaluator's grade for a section in place of the calculated one,
    with the reason, which is printed beside both."""

    model_config = ConfigDict(extra="forbid")

    level: int = Field(ge=1, le=5)
    reason: Optional[str] = Field(default=None, max_length=MAX_ANSWER_TEXT)

    @field_validator("reason")
    @classmethod
    def _blank(cls, v: Optional[str]) -> Optional[str]:
        return _blank_to_none(v)


class PartContent(BaseModel):
    model_config = ConfigDict(extra="forbid")

    answers: dict[str, ItemAnswer] = Field(
        default_factory=dict, max_length=MAX_SECTIONS * MAX_ITEMS_PER_SECTION
    )
    # In ``evaluator`` mode the overall the evaluator chooses; in
    # ``sectioned`` mode their grade in place of the calculated overall,
    # which then needs ``overall_override_reason``.
    overall_rating: Optional[int] = Field(default=None, ge=1, le=5)
    overall_override_reason: Optional[str] = Field(
        default=None, max_length=MAX_ANSWER_TEXT
    )
    overall_comment: Optional[str] = Field(default=None, max_length=MAX_ANSWER_TEXT)
    # Section key -> the evaluator's grade in place of the calculated one.
    section_grades: dict[str, GradeOverride] = Field(
        default_factory=dict, max_length=MAX_SECTIONS
    )

    @field_validator("overall_comment", "overall_override_reason")
    @classmethod
    def _blank(cls, v: Optional[str]) -> Optional[str]:
        return _blank_to_none(v)


class EvaluationCreate(BaseModel):
    member_id: str = Field(min_length=1, max_length=36)
    period_id: str = Field(min_length=1, max_length=36)
    # Omitted means the member's supervisor, when they may conduct
    # evaluations and a manager is drafting; otherwise the caller.
    evaluator_id: Optional[str] = Field(default=None, max_length=36)
    kind: EvaluationTemplateKind = EvaluationTemplateKind.ANNUAL
    # Omitted means the most specific active template that fits the member.
    template_id: Optional[str] = Field(default=None, max_length=36)


class PartWrite(BaseModel):
    content: PartContent


class PersonRef(BaseModel):
    id: str
    name: str


class EvaluationStepResponse(BaseModel):
    key: str
    type: EvaluationStepType
    label: str
    order: int
    status: str
    due_date: Optional[date] = None
    completed_at: Optional[datetime] = None
    # The person a manager named to act on an approval or calibration step,
    # in place of the workflow's actor. None when the workflow decides.
    assignee: Optional[PersonRef] = None


class EvaluationPartResponse(BaseModel):
    kind: str
    status: str
    content: PartContent
    submitted_at: Optional[datetime] = None
    updated_at: Optional[datetime] = None


class ExcludedRangeResponse(BaseModel):
    start: date
    end: date
    reason: Literal["leave", "separation"]


class AttentionCounts(BaseModel):
    """Badges for the evaluation pages' section strip, decided by the server.
    ``mine``: the caller's own evaluations waiting on them. ``overdue``: those
    they may list on the conduct page with a step past due."""

    mine: int
    overdue: int


class EvaluationSummary(BaseModel):
    id: str
    member: PersonRef
    evaluator: Optional[PersonRef] = None
    period_id: Optional[str] = None
    period_name: Optional[str] = None
    period_start: date
    period_end: date
    template_name: str
    kind: EvaluationTemplateKind
    status: str
    # The step waiting on someone, and when it is due.
    current_step: Optional[str] = None
    current_step_due: Optional[date] = None
    created_at: Optional[datetime] = None
    # The finalized review's overall grade, for a caller holding
    # ``evaluations.view_all`` on the conduct list only; None otherwise.
    overall_grade: Optional[str] = None


class SigningOption(BaseModel):
    """A signature the caller may give now: the step, and the dispositions
    open to them (an approver signs; the member acknowledges or refuses)."""

    step_key: str
    label: str
    dispositions: List[Literal["signed", "acknowledged", "refused"]]


class EvaluationViewer(BaseModel):
    """What the caller may do with this evaluation, decided by the server so
    the screens do not re-derive it (CLAUDE.md pitfall #29)."""

    is_member: bool
    is_evaluator: bool
    can_edit_self_evaluation: bool
    can_edit_evaluation: bool
    can_refresh_data: bool
    can_calibrate: bool
    can_sign: Optional[SigningOption] = None
    # A holder of evaluations.delete, never on their own evaluation.
    can_delete: bool = False
    # A holder of evaluations.manage, on a finalized evaluation not their own.
    can_amend: bool = False
    # A holder of evaluations.manage, on an evaluation in progress not their
    # own: may name who acts on an approval or calibration step not yet done.
    can_assign_steps: bool = False
    # The member, on their finalized evaluation, inside the response window,
    # before their response is submitted.
    can_respond: bool = False
    # False for a holder of evaluations.manage alone, who runs the steps, and a
    # supervisor before release: neither is sent the written parts, and the
    # screen says so rather than calling an empty page "nothing submitted".
    reads_content: bool = True


class AmendmentResponse(BaseModel):
    """A finalized evaluation reopened as a new revision, and why. Shown to
    everyone who may see the evaluation, the member included."""

    from_revision: int
    to_revision: int
    reason: str
    amended_by_name: str
    amended_at: datetime


class SignatureResponse(BaseModel):
    step_key: str
    label: str
    signed_name: str
    disposition: Literal["signed", "acknowledged", "refused"]
    comment: Optional[str] = None
    signed_at: datetime


class SignatureWrite(BaseModel):
    """A signature. The typed name must match the signer's own name; the
    session must have re-verified recently (step-up)."""

    signed_name: str = Field(min_length=1, max_length=200)
    disposition: Literal["signed", "acknowledged", "refused"]
    # Required when refusing: the member's reason, kept with the record.
    comment: Optional[str] = Field(default=None, max_length=2000)
    intent_confirmed: Literal[True]

    @field_validator("comment")
    @classmethod
    def _blank(cls, v: Optional[str]) -> Optional[str]:
        return _blank_to_none(v)

    @model_validator(mode="after")
    def _reason_for_refusal(self) -> "SignatureWrite":
        if self.disposition == "refused" and not self.comment:
            raise ValueError("Give a reason for refusing to sign")
        return self


class GradeResult(BaseModel):
    """A calculated grade and, where the evaluator gave a different one,
    theirs and why. ``level`` is the grade that stands."""

    score: Optional[float] = None
    calculated_level: Optional[int] = None
    calculated_label: Optional[str] = None
    override_level: Optional[int] = None
    override_label: Optional[str] = None
    reason: Optional[str] = None
    # The evaluator chose the calculated grade by name, so nothing changed.
    confirmed: bool = False
    level: Optional[int] = None
    label: Optional[str] = None


class SectionGradeResult(GradeResult):
    key: str
    title: str
    weight: int


class GradesResponse(BaseModel):
    """Section and overall grades for a ``sectioned`` form. Scores are on the
    1-5 grade scale, rounded to one decimal, and the grade is read from that
    rounded score."""

    sections: List[SectionGradeResult]
    overall: GradeResult


class GradeRequest(BaseModel):
    """A form and an evaluator's answers to grade, without saving either:
    what the evaluation screen and the builder's preview show as ratings
    change."""

    definition: TemplateDefinition
    content: PartContent


class PreviousSectionGrade(BaseModel):
    key: str
    title: str
    label: str


class PreviousGoal(BaseModel):
    key: str
    label: str
    text: str
    target_date: Optional[date] = None


class GoalsUnderReview(BaseModel):
    """The previous review's goals as they were copied into this evaluation
    when it was drafted, for its goal-review item to rate."""

    evaluation_id: str
    period_name: Optional[str] = None
    period_start: date
    period_end: date
    goals: List[PreviousGoal] = Field(default_factory=list)


class PreviousReview(BaseModel):
    """The member's last finalized review on the same form, as the caller may
    see it: the grade that stood, each section's grade, the goals it set."""

    evaluation_id: str
    period_name: Optional[str] = None
    period_start: date
    period_end: date
    overall: Optional[str] = None
    sections: List[PreviousSectionGrade] = Field(default_factory=list)
    goals: List[PreviousGoal] = Field(default_factory=list)


class ReviewHistoryEntry(BaseModel):
    """One of the member's finalized reviews, with the result that stood."""

    evaluation_id: str
    template_name: str
    period_name: Optional[str] = None
    period_start: date
    period_end: date
    overall: Optional[str] = None


class EvaluationDetail(EvaluationSummary):
    coverage_start: Optional[date] = None
    coverage_end: Optional[date] = None
    excluded_ranges: List[ExcludedRangeResponse] = Field(default_factory=list)
    includes_officer_sections: bool
    # The form, with officer-only sections removed when they do not apply.
    definition: TemplateDefinition
    overall_levels: List[ScaleLevel]
    steps: List[EvaluationStepResponse]
    # Each source's entry as stored ({"available", "value", ...}); None when
    # the caller may not see the figures yet.
    data: Optional[dict] = None
    # The catalog entries for the sources in ``data``, so the screens label
    # and format figures from the server's catalog rather than a copy of it.
    sources: List[DataSourceResponse] = Field(default_factory=list)
    suggested_scores: dict[str, int] = Field(default_factory=dict)
    # Item key -> the range of the form's scoring rule the figure fell in, in
    # words ("40 h or more"). Empty for a snapshot taken before it was kept.
    suggested_ranges: dict[str, str] = Field(default_factory=dict)
    # Item key -> every range of that rule, lowest first, with the score each
    # gives and the one the figure fell in. Empty for an older snapshot.
    scoring_bands: dict[str, List[ScoringBandLine]] = Field(default_factory=dict)
    data_taken_at: Optional[datetime] = None
    parts: List[EvaluationPartResponse]
    # The evaluator's weighted overall, as a percentage of each item's scale,
    # when the template calculates one and the caller may read the part.
    weighted_overall: Optional[float] = None
    grades: Optional[GradesResponse] = None
    signatures: List[SignatureResponse] = Field(default_factory=list)
    # The finalized PDF can be downloaded.
    document_available: bool = False
    revision: int = 1
    amendments: List[AmendmentResponse] = Field(default_factory=list)
    # The last day the member may attach a written response; None until the
    # evaluation is finalized.
    response_due: Optional[date] = None
    # A second PDF carrying the member's submitted response; the signed one
    # (``document_available``) is kept as it was.
    response_document_available: bool = False
    # Keys of the evaluator's items the calibrator flagged to revisit.
    calibration_flags: List[str] = Field(default_factory=list)
    # The member's last review on the same form, when the caller may read it.
    previous_review: Optional[PreviousReview] = None
    # The previous review's goals as copied into this one for its
    # goal-review item; part of this record, unlike ``previous_review``.
    goals_under_review: Optional[GoalsUnderReview] = None
    viewer: EvaluationViewer


class SignResult(BaseModel):
    outcome: Literal["signed", "finalized"]
    evaluation: "EvaluationDetail"


class SubmitResult(BaseModel):
    outcome: Literal["submitted", "sent_for_calibration", "finalized"]
    evaluation: EvaluationDetail


class LiveDataResponse(BaseModel):
    """A member's figures for the current review period, computed now."""

    period_id: Optional[str] = None
    period_name: Optional[str] = None
    coverage_start: Optional[date] = None
    coverage_end: Optional[date] = None
    excluded_ranges: List[ExcludedRangeResponse] = Field(default_factory=list)
    sources: List[DataSourceResponse]
    data: dict
    note: Optional[str] = None


class DraftPeriodOption(BaseModel):
    id: str
    name: str
    start_date: date
    end_date: date


class DraftTemplateOption(BaseModel):
    id: str
    name: str
    kind: EvaluationTemplateKind


class DraftOptions(BaseModel):
    members: List[PersonRef]
    evaluators: List[PersonRef]
    periods: List[DraftPeriodOption]
    # The forms a drafter may choose instead of the one matched from the
    # member's class and status. Drafting refuses a member no form fits, or two
    # fit equally, with "Choose a template", so the dialog must offer one.
    templates: List[DraftTemplateOption] = []


class TemplatePreviewRequest(BaseModel):
    """The builder's form as it stands, unsaved edits included, and whose
    figures to show in it. No ``member_id`` previews with sample figures.

    ``template_id`` is the form being edited. With a member, it is how the
    preview finds the goals their last review on this form set, for a
    goal-review item to show; without it there is no earlier review to find.
    """

    definition: TemplateDefinition
    template_id: Optional[str] = Field(default=None, max_length=36)
    member_id: Optional[str] = Field(default=None, max_length=36)
    period_id: Optional[str] = Field(default=None, max_length=36)


class TemplatePreviewPdfRequest(TemplatePreviewRequest):
    """The same form and figures, to be laid out as a PDF for review.

    ``workflow`` supplies the signatures the PDF lists, ``part`` is which of
    the two forms it shows, and ``name`` is the template's name, printed as
    the document's title."""

    workflow: TemplateWorkflow
    part: Literal["evaluator", "self_evaluation"] = "evaluator"
    name: str = Field(min_length=1, max_length=150)


class TemplatePreviewResponse(BaseModel):
    """What an evaluation drafted from this form would show, computed now and
    stored nowhere."""

    sample: bool
    member_name: Optional[str] = None
    period_name: Optional[str] = None
    period_start: date
    period_end: date
    coverage_start: Optional[date] = None
    coverage_end: Optional[date] = None
    includes_officer_sections: bool
    sources: List[DataSourceResponse]
    data: dict
    suggested_scores: dict
    suggested_ranges: dict[str, str] = Field(default_factory=dict)
    scoring_bands: dict[str, List[ScoringBandLine]] = Field(default_factory=dict)
    overall_levels: List[ScaleLevel]
    note: Optional[str] = None
    # The goals a goal-review item would rate for this member, or None when
    # their record has none: a first review on the form, or one that set no
    # goals. Always None with sample figures.
    goals_under_review: Optional[GoalsUnderReview] = None


class PreviewPeriodOption(DraftPeriodOption):
    is_closed: bool


class PreviewOptions(BaseModel):
    """Who and when a preview can be measured for. ``members`` is empty for a
    builder who may not read members' figures (``evaluations.view_all``)."""

    can_use_member_data: bool
    members: List[PersonRef]
    periods: List[PreviewPeriodOption]


# ------------------------------------------------------------- bulk drafting

# One request drafts at most this many; a department larger than that drafts
# in batches. Bounds the time one request holds the database.
MAX_BULK_DRAFTS = 500


class BulkDraftRow(BaseModel):
    """One current member as bulk drafting would treat them: the template and
    evaluator it would use, or why they are left out."""

    member: PersonRef
    template: Optional[PersonRef] = None
    # None with no skip_reason: nobody qualifies by default, so the manager
    # chooses one before this member can be drafted.
    evaluator: Optional[PersonRef] = None
    skip_reason: Optional[str] = None


class BulkDraftPreview(BaseModel):
    period: DraftPeriodOption
    kind: EvaluationTemplateKind
    rows: List[BulkDraftRow]
    evaluators: List[PersonRef]


class BulkDraftItem(BaseModel):
    member_id: str = Field(min_length=1, max_length=36)
    evaluator_id: Optional[str] = Field(default=None, max_length=36)


class BulkDraftRequest(BaseModel):
    period_id: str = Field(min_length=1, max_length=36)
    kind: EvaluationTemplateKind = EvaluationTemplateKind.ANNUAL
    items: List[BulkDraftItem] = Field(min_length=1, max_length=MAX_BULK_DRAFTS)

    @model_validator(mode="after")
    def _once_each(self) -> "BulkDraftRequest":
        ids = [item.member_id for item in self.items]
        if len(set(ids)) != len(ids):
            raise ValueError("A member is listed more than once")
        return self


class BulkDraftResult(BaseModel):
    member_id: str
    evaluation_id: Optional[str] = None
    error: Optional[str] = None


class BulkDraftResponse(BaseModel):
    drafted: int
    results: List[BulkDraftResult]


# ------------------------------------------------------------------ deletion


class EvaluationDelete(BaseModel):
    """Why the evaluation is removed. Kept on the member's history, where the
    member reads it."""

    reason: str = Field(min_length=1, max_length=2000)

    @field_validator("reason")
    @classmethod
    def _reason(cls, v: str) -> str:
        v = v.strip()
        if not v:
            raise ValueError("Give the reason for deleting this evaluation")
        return v


class EvaluationDeletionRecordResponse(BaseModel):
    id: str
    member: PersonRef
    period_name: Optional[str] = None
    period_start: date
    period_end: date
    template_name: str
    evaluator_name: Optional[str] = None
    was_finalized: bool
    reason: str
    deleted_by_name: str
    deleted_at: datetime


# ----------------------------------------------------------------- amending


class EvaluationAmend(BaseModel):
    """Why a finalized evaluation is reopened. Kept with the evaluation and
    printed on its PDF; the member reads it."""

    reason: str = Field(min_length=1, max_length=2000)

    @field_validator("reason")
    @classmethod
    def _reason(cls, v: str) -> str:
        v = v.strip()
        if not v:
            raise ValueError("Give the reason for amending this evaluation")
        return v


# ----------------------------------------------------------------- response


class ResponseWrite(BaseModel):
    """The member's written response to their finalized evaluation."""

    text: str = Field(min_length=1, max_length=MAX_ANSWER_TEXT)

    @field_validator("text")
    @classmethod
    def _text(cls, v: str) -> str:
        v = v.strip()
        if not v:
            raise ValueError("Write your response before saving it")
        return v


# ------------------------------------------------------- step assignment


class ReassignmentRequest(BaseModel):
    """Hand one person's open work in a review period to another.
    ``from_user_id`` is a user's id, or ``no-evaluator`` for the evaluator
    work a hard-deleted account left behind (see ``ReassignmentHolder``)."""

    from_user_id: str = Field(min_length=1, max_length=36)
    to_user_id: str = Field(min_length=1, max_length=36)


class ReassignmentHolder(BaseModel):
    """Someone holding open work in a period, and on how many evaluations.
    ``user_id`` ``no-evaluator``, named "Deleted account", stands for the
    evaluations whose evaluator's account was hard-deleted."""

    user_id: str
    name: str
    evaluations: int


class ReassignmentRow(BaseModel):
    """One evaluation a reassignment moves, or skips with the reason."""

    evaluation_id: str
    member_name: str
    moves_evaluator: bool
    steps: List[str] = Field(default_factory=list)
    skipped_reason: Optional[str] = None


class ReassignmentPlan(BaseModel):
    from_name: str
    to_name: str
    rows: List[ReassignmentRow] = Field(default_factory=list)


class GradeTally(BaseModel):
    """Finalized reviews counted by grade: ``counts`` follows ``levels``,
    ``other`` holds those with no place on the five grades."""

    counts: List[int]
    other: int
    total: int


class EvaluatorGradeTally(GradeTally):
    evaluator_id: Optional[str] = None
    name: str


class GradeSpread(BaseModel):
    levels: List[str]
    evaluators: List[EvaluatorGradeTally] = Field(default_factory=list)
    department: GradeTally


class StepAssignment(BaseModel):
    """Who acts on an approval or calibration step. None hands the step back
    to the workflow's actor: the position's holders, or the view_all holders
    for calibration."""

    assignee_id: Optional[str] = Field(default=None, min_length=1, max_length=36)


class AssigneeCandidates(BaseModel):
    """The current members who may be named on the step."""

    candidates: List[PersonRef]


# -------------------------------------------------------------- calibration


class CalibrationComplete(BaseModel):
    """Completing calibration, with the evaluator's items flagged for them to
    revisit. Item keys only, never a note (owner decision 2026-11-02)."""

    flagged_items: List[str] = Field(
        default_factory=list, max_length=MAX_SECTIONS * MAX_ITEMS_PER_SECTION
    )
