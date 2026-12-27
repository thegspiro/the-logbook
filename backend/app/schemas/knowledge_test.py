"""
Knowledge test request/response schemas.

Responses are snake_case (no alias generator), like the rest of the training
module's newer routes.

Two response shapes exist for a question on purpose: ``QuestionAdmin`` carries
the correct answers and is only ever built for ``training.manage``;
``QuestionDelivered`` is what a member sitting the test receives, built from
the public copy of each question (``knowledge_test_questions.delivered``), and
has no field that could carry an answer key.

Each question type keeps its own settings and answer key in ``config``,
validated here by the type's config model (``CONFIG_MODELS``). Ids inside a
config (pairs, items, zones, blanks, ...) are chosen by the author's client so
the key can refer to them; they must be unique within the question.
"""

import json
import math
import re
from datetime import datetime
from typing import Any, Dict, List, Literal, Optional
from uuid import UUID

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    ValidationError,
    field_validator,
    model_validator,
)

from app.schemas.base import UTCResponseBase
from app.schemas.column_bounds import INT32_MAX
from app.utils.external_url import validate_external_http_url
from app.utils.safe_formula import FormulaError, evaluate_formula, parse_formula

MAX_OPTIONS = 10
MAX_QUESTIONS_PER_TEST = 500
MAX_LINKS = 25
MAX_DRAW_RULES = 50
MAX_ANSWER_JSON = 20_000
# Leaving a sitting this many times submits it, unless the author changes it.
DEFAULT_LEAVE_LIMIT = 3
MAX_LEAVE_LIMIT = 20

QuestionTypeStr = Literal[
    "single_choice",
    "multiple_choice",
    "true_false",
    "rating_scale",
    "open_ended",
    "short_text",
    "matching",
    "ordering",
    "fill_in_blank",
    "numeric",
    "image_based",
    "hotspot",
    "categorization",
    "options_grid",
    "calculated_numeric",
    "image_labeling",
    "inline_dropdown",
    "highlight_text",
    "file_upload",
]
TestStatusStr = Literal["draft", "published", "archived"]
ScoringModeStr = Literal["all_or_nothing", "partial"]
ToleranceTypeStr = Literal["absolute", "percent"]

# Types whose answer is a pick among ``options`` (the original three, plus an
# image the options refer to).
CHOICE_TYPES = frozenset(
    {"single_choice", "multiple_choice", "true_false", "image_based"}
)
# Types that cannot be asked without an image.
IMAGE_REQUIRED_TYPES = frozenset({"image_based", "hotspot", "image_labeling"})

_ID_PATTERN = r"^[A-Za-z0-9_-]{1,36}$"
_TOKEN = re.compile(r"\{\{\s*([A-Za-z0-9_-]{1,36})\s*\}\}")
_VARIABLE = r"^[A-Za-z_][A-Za-z0-9_]{0,29}$"
# [[like this]] marks a span a member should highlight.
HIGHLIGHT_MARK = re.compile(r"\[\[(.+?)\]\]", re.DOTALL)


def _https_image(value: Any) -> Any:
    """An image is an absolute http(s) URL; nothing else reaches an <img>."""
    return validate_external_http_url(value)


def _unique_ids(items: List[Any], what: str) -> None:
    ids = [i.id for i in items]
    if len(set(ids)) != len(ids):
        raise ValueError(f"Two {what} have the same id")


def prompt_tokens(prompt: str) -> List[str]:
    """The ``{{id}}`` placeholders in a prompt, in order."""
    return _TOKEN.findall(prompt or "")


# ------------------------------------------------------------ type configs


class _Config(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Item(_Config):
    id: str = Field(..., pattern=_ID_PATTERN)
    text: str = Field(..., min_length=1, max_length=1000)


class ImageChoiceConfig(_Config):
    """``image_based``: options about the question's image."""

    multiple: bool = False


class RatingConfig(_Config):
    min: int = Field(1, ge=-100, le=100)
    max: int = Field(5, ge=-100, le=100)
    step: float = Field(1, gt=0, le=100)
    min_label: Optional[str] = Field(None, max_length=100)
    max_label: Optional[str] = Field(None, max_length=100)
    # Ungraded: a confidence or self-assessment, worth no points.
    graded: bool = False
    target: Optional[float] = None
    accept_min: Optional[float] = None
    accept_max: Optional[float] = None

    @model_validator(mode="after")
    def _check(self) -> "RatingConfig":
        if self.min >= self.max:
            raise ValueError("A rating scale's minimum must be below its maximum")
        if (self.max - self.min) / self.step > 100:
            raise ValueError("A rating scale has at most 100 steps")
        if not self.graded:
            return self
        if self.target is None and (self.accept_min is None or self.accept_max is None):
            raise ValueError(
                "A graded rating scale needs a target value or an acceptable range"
            )
        for value in (self.target, self.accept_min, self.accept_max):
            if value is not None and not self.min <= value <= self.max:
                raise ValueError("A rating scale's answer must lie on the scale")
        if (
            self.accept_min is not None
            and self.accept_max is not None
            and self.accept_min > self.accept_max
        ):
            raise ValueError("The acceptable range's minimum is above its maximum")
        # Members pick from the steps, so an answer between two of them could
        # never be given.
        steps = int((self.max - self.min) / self.step + 1e-9)
        choices = [self.min + i * self.step for i in range(steps + 1)]
        if self.target is not None and not any(
            abs(choice - self.target) <= 1e-9 for choice in choices
        ):
            raise ValueError(
                "A rating scale's target must be one of the ratings members can pick"
            )
        if (
            self.accept_min is not None
            and self.accept_max is not None
            and not any(
                self.accept_min - 1e-9 <= choice <= self.accept_max + 1e-9
                for choice in choices
            )
        ):
            raise ValueError("The acceptable range must hold a rating members can pick")
        return self


class OpenEndedConfig(_Config):
    max_length: int = Field(5000, ge=1, le=20000)
    # Officers only: what a full-marks answer covers.
    rubric: Optional[str] = Field(None, max_length=5000)


class ShortTextConfig(_Config):
    accepted_answers: List[str] = Field(..., min_length=1, max_length=50)
    match: Literal["exact", "contains"] = "exact"
    case_sensitive: bool = False
    # Hold the attempt for an officer even when an answer matched.
    manual_review: bool = False
    max_length: int = Field(500, ge=1, le=2000)

    @field_validator("accepted_answers")
    @classmethod
    def _answers(cls, v: List[str]) -> List[str]:
        cleaned = [" ".join(a.split()) for a in v]
        if any(not a or len(a) > 500 for a in cleaned):
            raise ValueError("An accepted answer is 1 to 500 characters")
        return cleaned


class MatchingConfig(_Config):
    premises: List[Item] = Field(..., min_length=2, max_length=20)
    # May hold more than the premises: the extras are distractors.
    responses: List[Item] = Field(..., min_length=2, max_length=30)
    # premise id -> response id
    pairs: Dict[str, str]

    @model_validator(mode="after")
    def _check(self) -> "MatchingConfig":
        _unique_ids(self.premises + self.responses, "items")
        premise_ids = {p.id for p in self.premises}
        response_ids = {r.id for r in self.responses}
        if set(self.pairs) != premise_ids:
            raise ValueError("Every premise needs exactly one matching response")
        if any(r not in response_ids for r in self.pairs.values()):
            raise ValueError("A pair names a response that does not exist")
        return self


class OrderingConfig(_Config):
    # In the correct order; delivered shuffled.
    items: List[Item] = Field(..., min_length=2, max_length=20)

    @model_validator(mode="after")
    def _check(self) -> "OrderingConfig":
        _unique_ids(self.items, "steps")
        return self


class Blank(_Config):
    id: str = Field(..., pattern=_ID_PATTERN)
    accepted_answers: List[str] = Field(..., min_length=1, max_length=20)
    case_sensitive: bool = False

    @field_validator("accepted_answers")
    @classmethod
    def _answers(cls, v: List[str]) -> List[str]:
        cleaned = [" ".join(a.split()) for a in v]
        if any(not a or len(a) > 200 for a in cleaned):
            raise ValueError("An accepted answer is 1 to 200 characters")
        return cleaned


class FillInBlankConfig(_Config):
    # Each blank appears in the prompt as {{id}}.
    blanks: List[Blank] = Field(..., min_length=1, max_length=20)
    manual_review: bool = False

    @model_validator(mode="after")
    def _check(self) -> "FillInBlankConfig":
        _unique_ids(self.blanks, "blanks")
        return self


class NumericConfig(_Config):
    answer: float = Field(..., ge=-1e12, le=1e12)
    tolerance: float = Field(0, ge=0, le=1e12)
    tolerance_type: ToleranceTypeStr = "absolute"
    unit: Optional[str] = Field(None, max_length=30)
    manual_review: bool = False


class Region(_Config):
    """A target area on an image, in fractions of its width and height (0-1),
    so it lines up however large the image is drawn."""

    id: str = Field(..., pattern=_ID_PATTERN)
    shape: Literal["rect", "circle", "polygon"]
    x: Optional[float] = Field(None, ge=0, le=1)
    y: Optional[float] = Field(None, ge=0, le=1)
    width: Optional[float] = Field(None, gt=0, le=1)
    height: Optional[float] = Field(None, gt=0, le=1)
    radius: Optional[float] = Field(None, gt=0, le=1)
    points: Optional[List[List[float]]] = Field(None, max_length=50)
    label: Optional[str] = Field(None, max_length=200)

    @model_validator(mode="after")
    def _check(self) -> "Region":
        if self.shape == "rect":
            if (
                self.x is None
                or self.y is None
                or self.width is None
                or self.height is None
            ):
                raise ValueError("A rectangle needs x, y, width and height")
            if self.x + self.width > 1 + 1e-9 or self.y + self.height > 1 + 1e-9:
                raise ValueError("A rectangle must lie inside the image")
        elif self.shape == "circle":
            if None in (self.x, self.y, self.radius):
                raise ValueError("A circle needs x, y (its centre) and radius")
        else:
            pts = self.points or []
            if len(pts) < 3 or any(
                len(p) != 2 or not all(0 <= c <= 1 for c in p) for p in pts
            ):
                raise ValueError("A polygon needs at least three [x, y] points in 0-1")
        return self


class HotspotConfig(_Config):
    # Every region is a target the member should click.
    regions: List[Region] = Field(..., min_length=1, max_length=20)
    # How many clicks a member may place; defaults to one per region.
    max_clicks: Optional[int] = Field(None, ge=1, le=40)

    @model_validator(mode="after")
    def _check(self) -> "HotspotConfig":
        _unique_ids(self.regions, "regions")
        if self.max_clicks is not None and self.max_clicks < len(self.regions):
            raise ValueError("Allow at least one click per target region")
        return self


class CategorizedItem(Item):
    category_id: str = Field(..., pattern=_ID_PATTERN)


class CategorizationConfig(_Config):
    categories: List[Item] = Field(..., min_length=2, max_length=10)
    items: List[CategorizedItem] = Field(..., min_length=2, max_length=40)

    @model_validator(mode="after")
    def _check(self) -> "CategorizationConfig":
        _unique_ids(self.categories, "categories")
        _unique_ids(self.items, "items")
        ids = {c.id for c in self.categories}
        if any(i.category_id not in ids for i in self.items):
            raise ValueError("An item is sorted into a category that does not exist")
        return self


class GridRow(Item):
    column_id: str = Field(..., pattern=_ID_PATTERN)


class OptionsGridConfig(_Config):
    rows: List[GridRow] = Field(..., min_length=1, max_length=30)
    columns: List[Item] = Field(..., min_length=2, max_length=10)

    @model_validator(mode="after")
    def _check(self) -> "OptionsGridConfig":
        _unique_ids(self.rows, "rows")
        _unique_ids(self.columns, "columns")
        ids = {c.id for c in self.columns}
        if any(r.column_id not in ids for r in self.rows):
            raise ValueError("A row's answer names a column that does not exist")
        return self


class Variable(_Config):
    name: str = Field(..., pattern=_VARIABLE)
    min: float = Field(..., ge=-1e9, le=1e9)
    max: float = Field(..., ge=-1e9, le=1e9)
    # Decimal places the drawn value keeps (0 = whole numbers).
    decimals: int = Field(0, ge=0, le=4)

    @model_validator(mode="after")
    def _check(self) -> "Variable":
        if self.min > self.max:
            raise ValueError(f"Variable {self.name}: minimum is above maximum")
        if self.decimals == 0 and math.ceil(self.min) > math.floor(self.max):
            raise ValueError(f"Variable {self.name}: no whole number lies in its range")
        return self


class CalculatedNumericConfig(_Config):
    """Variables appear in the prompt as {{name}}; each attempt draws its own
    values and grades against the formula's result for them."""

    formula: str = Field(..., min_length=1, max_length=500)
    variables: List[Variable] = Field(..., min_length=1, max_length=10)
    tolerance: float = Field(0, ge=0, le=1e12)
    tolerance_type: ToleranceTypeStr = "absolute"
    unit: Optional[str] = Field(None, max_length=30)
    answer_decimals: int = Field(2, ge=0, le=6)

    @model_validator(mode="after")
    def _check(self) -> "CalculatedNumericConfig":
        names = [v.name for v in self.variables]
        if len(set(names)) != len(names):
            raise ValueError("Two variables have the same name")
        try:
            parse_formula(self.formula, set(names))
            # Prove it evaluates across the range, not only at one point.
            for pick in ("min", "max"):
                evaluate_formula(
                    self.formula, {v.name: getattr(v, pick) for v in self.variables}
                )
            evaluate_formula(
                self.formula, {v.name: (v.min + v.max) / 2 for v in self.variables}
            )
        except FormulaError as e:
            raise ValueError(str(e)) from e
        return self


class Zone(_Config):
    id: str = Field(..., pattern=_ID_PATTERN)
    x: float = Field(..., ge=0, le=1)
    y: float = Field(..., ge=0, le=1)
    width: float = Field(..., gt=0, le=1)
    height: float = Field(..., gt=0, le=1)
    # The label that belongs here.
    label_id: str = Field(..., pattern=_ID_PATTERN)

    @model_validator(mode="after")
    def _inside(self) -> "Zone":
        if self.x + self.width > 1 + 1e-9 or self.y + self.height > 1 + 1e-9:
            raise ValueError("A drop zone must lie inside the image")
        return self


class ImageLabelingConfig(_Config):
    zones: List[Zone] = Field(..., min_length=1, max_length=30)
    # May hold more than the zones: the extras are distractors.
    labels: List[Item] = Field(..., min_length=1, max_length=40)

    @model_validator(mode="after")
    def _check(self) -> "ImageLabelingConfig":
        _unique_ids(self.zones, "zones")
        _unique_ids(self.labels, "labels")
        ids = {lbl.id for lbl in self.labels}
        if any(z.label_id not in ids for z in self.zones):
            raise ValueError("A zone's answer names a label that does not exist")
        # A member can place each label once.
        if len({z.label_id for z in self.zones}) != len(self.zones):
            raise ValueError("Two zones have the same label as their answer")
        return self


class Dropdown(_Config):
    id: str = Field(..., pattern=_ID_PATTERN)
    options: List[Item] = Field(..., min_length=2, max_length=MAX_OPTIONS)
    correct_option_id: str = Field(..., pattern=_ID_PATTERN)

    @model_validator(mode="after")
    def _check(self) -> "Dropdown":
        _unique_ids(self.options, "dropdown options")
        if self.correct_option_id not in {o.id for o in self.options}:
            raise ValueError("A dropdown's answer is not one of its options")
        return self


class InlineDropdownConfig(_Config):
    # Each dropdown appears in the prompt (the passage) as {{id}}.
    dropdowns: List[Dropdown] = Field(..., min_length=1, max_length=20)

    @model_validator(mode="after")
    def _check(self) -> "InlineDropdownConfig":
        _unique_ids(self.dropdowns, "dropdowns")
        return self


class HighlightTextConfig(_Config):
    """The passage marks what should be highlighted with [[double brackets]].
    The member sees it without the marks, split into words or sentences, and
    selects units; a unit is right when it overlaps a marked span."""

    passage: str = Field(..., min_length=1, max_length=10000)
    unit: Literal["word", "sentence"] = "word"

    @model_validator(mode="after")
    def _check(self) -> "HighlightTextConfig":
        if not HIGHLIGHT_MARK.search(self.passage):
            raise ValueError("Mark at least one span to highlight with [[ ]]")
        return self


EvidenceKind = Literal["image", "video", "document"]
DEFAULT_EVIDENCE_KINDS: tuple[EvidenceKind, ...] = ("image", "video")


class FileUploadConfig(_Config):
    rubric: Optional[str] = Field(None, max_length=5000)
    accepted_kinds: List[EvidenceKind] = Field(
        default_factory=lambda: list(DEFAULT_EVIDENCE_KINDS), min_length=1
    )
    max_files: int = Field(1, ge=1, le=5)


class _NoConfig(_Config):
    pass


CONFIG_MODELS: Dict[str, type[_Config]] = {
    "single_choice": _NoConfig,
    "multiple_choice": _NoConfig,
    "true_false": _NoConfig,
    "image_based": ImageChoiceConfig,
    "rating_scale": RatingConfig,
    "open_ended": OpenEndedConfig,
    "short_text": ShortTextConfig,
    "matching": MatchingConfig,
    "ordering": OrderingConfig,
    "fill_in_blank": FillInBlankConfig,
    "numeric": NumericConfig,
    "hotspot": HotspotConfig,
    "categorization": CategorizationConfig,
    "options_grid": OptionsGridConfig,
    "calculated_numeric": CalculatedNumericConfig,
    "image_labeling": ImageLabelingConfig,
    "inline_dropdown": InlineDropdownConfig,
    "highlight_text": HighlightTextConfig,
    "file_upload": FileUploadConfig,
}


# ------------------------------------------------------------ tests


class DrawRuleWrite(BaseModel):
    """Draw ``count`` random units matching every filter given."""

    bank_id: Optional[UUID] = None
    category_id: Optional[UUID] = None
    question_type: Optional[QuestionTypeStr] = None
    count: int = Field(..., ge=1, le=MAX_QUESTIONS_PER_TEST)


class DrawRuleResponse(DrawRuleWrite):
    id: UUID
    sort_order: int


class _TestSettings(BaseModel):
    @field_validator("name", check_fields=False)
    @classmethod
    def _strip_name(cls, v: Optional[str]) -> Optional[str]:
        if v is None:
            return None
        v = v.strip()
        if not v:
            raise ValueError("Name is required")
        return v

    @model_validator(mode="after")
    def _one_requirement_field(self) -> "_TestSettings":
        fields = self.model_fields_set
        if "requirement_id" in fields and "requirement_ids" in fields:
            raise ValueError("Send requirement_ids or requirement_id, not both")
        return self


class KnowledgeTestBase(_TestSettings):
    name: str = Field(..., min_length=1, max_length=255)
    description: Optional[str] = Field(None, max_length=5000)
    instructions: Optional[str] = Field(None, max_length=5000)
    # The knowledge_test requirements a pass credits. ``requirement_id`` is the
    # single-link form the first release took, kept so its clients still work.
    requirement_ids: Optional[List[UUID]] = Field(None, max_length=MAX_LINKS)
    requirement_id: Optional[UUID] = None
    bank_ids: List[UUID] = Field(default_factory=list, max_length=MAX_LINKS)
    draw_rules: List[DrawRuleWrite] = Field(
        default_factory=list, max_length=MAX_DRAW_RULES
    )
    passing_score: Optional[float] = Field(None, ge=0, le=100)
    time_limit_minutes: Optional[int] = Field(None, ge=1, le=600)
    question_count: Optional[int] = Field(None, ge=1, le=MAX_QUESTIONS_PER_TEST)
    shuffle_questions: bool = True
    show_correct_answers: bool = False
    scoring_mode: ScoringModeStr = "all_or_nothing"
    retake_fresh_draw: bool = True
    retake_cooldown_hours: Optional[int] = Field(None, ge=1, le=8760)
    retake_requires_unlock: bool = False
    leave_limit: Optional[int] = Field(DEFAULT_LEAVE_LIMIT, ge=1, le=MAX_LEAVE_LIMIT)


class KnowledgeTestCreate(KnowledgeTestBase):
    pass


class KnowledgeTestUpdate(_TestSettings):
    """Omitted fields are left alone; an explicit null clears the field.

    ``requirement_ids``, ``bank_ids`` and ``draw_rules`` replace the whole set.
    """

    name: Optional[str] = Field(None, min_length=1, max_length=255)
    description: Optional[str] = Field(None, max_length=5000)
    instructions: Optional[str] = Field(None, max_length=5000)
    requirement_ids: Optional[List[UUID]] = Field(None, max_length=MAX_LINKS)
    requirement_id: Optional[UUID] = None
    bank_ids: Optional[List[UUID]] = Field(None, max_length=MAX_LINKS)
    draw_rules: Optional[List[DrawRuleWrite]] = Field(None, max_length=MAX_DRAW_RULES)
    passing_score: Optional[float] = Field(None, ge=0, le=100)
    time_limit_minutes: Optional[int] = Field(None, ge=1, le=600)
    question_count: Optional[int] = Field(None, ge=1, le=MAX_QUESTIONS_PER_TEST)
    shuffle_questions: Optional[bool] = None
    show_correct_answers: Optional[bool] = None
    scoring_mode: Optional[ScoringModeStr] = None
    retake_fresh_draw: Optional[bool] = None
    retake_cooldown_hours: Optional[int] = Field(None, ge=1, le=8760)
    retake_requires_unlock: Optional[bool] = None
    leave_limit: Optional[int] = Field(None, ge=1, le=MAX_LEAVE_LIMIT)
    status: Optional[TestStatusStr] = None

    @model_validator(mode="after")
    def _no_null_flags(self) -> "KnowledgeTestUpdate":
        for name in (
            "shuffle_questions",
            "show_correct_answers",
            "scoring_mode",
            "retake_fresh_draw",
            "retake_requires_unlock",
            "status",
        ):
            if name in self.model_fields_set and getattr(self, name) is None:
                raise ValueError(f"{name} cannot be null")
        return self


# ------------------------------------------------------------ questions


class OptionWrite(BaseModel):
    # Present when editing an existing option, so answers given against it in
    # earlier attempts still line up in review. New options get one assigned.
    id: Optional[str] = Field(None, max_length=36)
    text: str = Field(..., min_length=1, max_length=1000)
    correct: bool = False
    image_url: Optional[str] = Field(None, max_length=2000)

    _image = field_validator("image_url", mode="before")(_https_image)


class QuestionWrite(BaseModel):
    prompt: str = Field(..., min_length=1, max_length=10000)
    question_type: QuestionTypeStr
    # Choice types only.
    options: List[OptionWrite] = Field(default_factory=list, max_length=MAX_OPTIONS)
    # Every other type's settings and answer key; see CONFIG_MODELS.
    config: Dict[str, Any] = Field(default_factory=dict)
    explanation: Optional[str] = Field(None, max_length=5000)
    points: float = Field(1.0, gt=0, le=100)
    sort_order: Optional[int] = Field(None, ge=0, le=INT32_MAX)
    active: bool = True
    category_id: Optional[UUID] = None
    scenario_id: Optional[UUID] = None
    scenario_position: int = Field(0, ge=0, le=1000)
    # Null: the test's scoring mode.
    scoring_mode: Optional[ScoringModeStr] = None
    locked_progression: bool = False
    image_url: Optional[str] = Field(None, max_length=2000)

    _image = field_validator("image_url", mode="before")(_https_image)

    @model_validator(mode="after")
    def _check_answers(self) -> "QuestionWrite":
        qtype = self.question_type
        model = CONFIG_MODELS[qtype]
        try:
            parsed = model.model_validate(self.config or {})
        except ValidationError as e:
            first = e.errors()[0]
            where = ".".join(str(p) for p in first.get("loc", ()))
            raise ValueError(
                f"config{('.' + where) if where else ''}: {first.get('msg')}"
            ) from None
        self.config = parsed.model_dump()
        if qtype in IMAGE_REQUIRED_TYPES and not self.image_url:
            raise ValueError("This question type needs an image")
        if qtype in CHOICE_TYPES:
            self._check_options()
        elif self.options:
            raise ValueError("Only choice questions have options")
        if qtype in ("fill_in_blank", "inline_dropdown"):
            key = "blanks" if qtype == "fill_in_blank" else "dropdowns"
            ids = [b["id"] for b in self.config[key]]
            tokens = prompt_tokens(self.prompt)
            if sorted(tokens) != sorted(ids):
                raise ValueError(
                    "Each blank must appear exactly once in the prompt as {{id}}"
                )
        if qtype == "calculated_numeric":
            names = {v["name"] for v in self.config["variables"]}
            shown = set(prompt_tokens(self.prompt))
            unknown = sorted(shown - names)
            if unknown:
                raise ValueError(
                    f"The prompt uses {{{{{unknown[0]}}}}}, which is not a variable"
                )
            hidden = sorted(names - shown)
            if hidden:
                raise ValueError(
                    f"Put {{{{{hidden[0]}}}}} in the prompt, or members cannot "
                    "see its value"
                )
        return self

    def _check_options(self) -> None:
        if len(self.options) < 2:
            raise ValueError("A choice question has at least two options")
        correct = sum(1 for o in self.options if o.correct)
        qtype = self.question_type
        single = qtype in ("single_choice", "true_false") or (
            qtype == "image_based" and not self.config.get("multiple")
        )
        if qtype == "true_false" and len(self.options) != 2:
            raise ValueError("A true/false question has exactly two options")
        if single and correct != 1:
            raise ValueError("Mark exactly one option as correct")
        if not single and correct < 1:
            raise ValueError("Mark at least one option as correct")
        texts = [o.text.strip().lower() for o in self.options]
        if len(set(texts)) != len(texts):
            raise ValueError("Two options have the same text")
        ids = [o.id for o in self.options if o.id]
        if len(set(ids)) != len(ids):
            raise ValueError("Two options have the same id")


class OptionAdmin(BaseModel):
    id: str
    text: str
    correct: bool
    image_url: Optional[str] = None


class QuestionAdmin(UTCResponseBase):
    id: UUID
    test_id: Optional[UUID] = None
    bank_id: Optional[UUID] = None
    prompt: str
    question_type: str
    options: List[OptionAdmin]
    config: Dict[str, Any] = Field(default_factory=dict)
    explanation: Optional[str] = None
    points: float
    sort_order: int
    active: bool
    category_id: Optional[UUID] = None
    scenario_id: Optional[UUID] = None
    scenario_position: int = 0
    scoring_mode: Optional[str] = None
    locked_progression: bool = False
    image_url: Optional[str] = None


class ScenarioWrite(BaseModel):
    title: str = Field(..., min_length=1, max_length=255)
    narrative: Optional[str] = Field(None, max_length=10000)
    image_url: Optional[str] = Field(None, max_length=2000)
    category_id: Optional[UUID] = None
    # Questions are revealed one at a time and cannot be revisited.
    locked_progression: bool = False
    sort_order: Optional[int] = Field(None, ge=0, le=INT32_MAX)
    active: bool = True

    _image = field_validator("image_url", mode="before")(_https_image)


class ScenarioAdmin(UTCResponseBase):
    id: UUID
    test_id: Optional[UUID] = None
    bank_id: Optional[UUID] = None
    title: str
    narrative: Optional[str] = None
    image_url: Optional[str] = None
    category_id: Optional[UUID] = None
    locked_progression: bool
    sort_order: int
    active: bool
    question_ids: List[UUID] = Field(default_factory=list)


# ------------------------------------------------------------ library


class CategoryWrite(BaseModel):
    name: str = Field(..., min_length=1, max_length=100)
    description: Optional[str] = Field(None, max_length=2000)
    active: bool = True

    @field_validator("name")
    @classmethod
    def _strip(cls, v: str) -> str:
        v = v.strip()
        if not v:
            raise ValueError("Name is required")
        return v


class CategoryResponse(UTCResponseBase):
    id: UUID
    name: str
    description: Optional[str] = None
    active: bool
    question_count: int = 0

    model_config = ConfigDict(from_attributes=True)


class BankWrite(BaseModel):
    name: str = Field(..., min_length=1, max_length=255)
    description: Optional[str] = Field(None, max_length=5000)
    active: bool = True

    @field_validator("name")
    @classmethod
    def _strip(cls, v: str) -> str:
        v = v.strip()
        if not v:
            raise ValueError("Name is required")
        return v


class BankUpdate(BaseModel):
    name: Optional[str] = Field(None, min_length=1, max_length=255)
    description: Optional[str] = Field(None, max_length=5000)
    active: Optional[bool] = None

    @field_validator("name")
    @classmethod
    def _strip(cls, v: Optional[str]) -> Optional[str]:
        if v is None:
            raise ValueError("Name is required")
        v = v.strip()
        if not v:
            raise ValueError("Name is required")
        return v


class LinkedRef(BaseModel):
    id: UUID
    name: str


class BankResponse(UTCResponseBase):
    id: UUID
    name: str
    description: Optional[str] = None
    active: bool
    question_count: int = 0
    active_question_count: int = 0
    # The tests that draw from this bank.
    tests: List[LinkedRef] = Field(default_factory=list)
    created_at: Optional[datetime] = None
    updated_at: Optional[datetime] = None


class BankDetail(BankResponse):
    questions: List[QuestionAdmin] = Field(default_factory=list)
    scenarios: List[ScenarioAdmin] = Field(default_factory=list)


# ------------------------------------------------------------ test responses


class RetakeStatus(BaseModel):
    """Whether the caller may start an attempt now, and if not, why."""

    can_start: bool
    reason: Optional[str] = None
    available_at: Optional[datetime] = None
    needs_unlock: bool = False


class KnowledgeTestResponse(UTCResponseBase):
    id: UUID
    name: str
    description: Optional[str] = None
    instructions: Optional[str] = None
    requirement_ids: List[UUID] = Field(default_factory=list)
    requirements: List[LinkedRef] = Field(default_factory=list)
    # The first linked requirement, for clients of the single-link release.
    requirement_id: Optional[UUID] = None
    requirement_name: Optional[str] = None
    passing_score: Optional[float] = None
    # What a sitting will actually be graded against, after the fallbacks.
    effective_passing_score: float
    time_limit_minutes: Optional[int] = None
    question_count: Optional[int] = None
    shuffle_questions: bool
    show_correct_answers: bool
    scoring_mode: str = "all_or_nothing"
    retake_fresh_draw: bool = True
    retake_cooldown_hours: Optional[int] = None
    retake_requires_unlock: bool = False
    leave_limit: Optional[int] = None
    status: str
    active_question_count: int = 0
    attempt_count: int = 0
    pending_review_count: int = 0
    # The caller's own most recent attempt, for the member list.
    my_latest_attempt: Optional["AttemptSummary"] = None
    my_retake: Optional[RetakeStatus] = None
    created_at: Optional[datetime] = None
    updated_at: Optional[datetime] = None

    model_config = ConfigDict(from_attributes=True)


class KnowledgeTestDetail(KnowledgeTestResponse):
    """Officer view: the test with its own questions, scenarios and sources."""

    bank_ids: List[UUID] = Field(default_factory=list)
    banks: List[LinkedRef] = Field(default_factory=list)
    draw_rules: List[DrawRuleResponse] = Field(default_factory=list)
    questions: List[QuestionAdmin] = Field(default_factory=list)
    scenarios: List[ScenarioAdmin] = Field(default_factory=list)
    # Units available to draw from across the test and its banks (a scenario
    # is one unit).
    drawable_unit_count: int = 0


class UsageProgram(BaseModel):
    id: UUID
    name: str
    requirement_id: Optional[UUID] = None
    via: Literal["requirement", "milestone"]


class KnowledgeTestUsage(BaseModel):
    """Where a test is used: its requirements and, through them or through a
    milestone, the pipelines (training programs)."""

    requirements: List[LinkedRef] = Field(default_factory=list)
    programs: List[UsageProgram] = Field(default_factory=list)


# ------------------------------------------------------------ attempts


class AttemptSummary(UTCResponseBase):
    id: UUID
    test_id: UUID
    user_id: UUID
    user_name: Optional[str] = None
    status: str
    attempt_number: int = 1
    started_at: datetime
    expires_at: Optional[datetime] = None
    submitted_at: Optional[datetime] = None
    score: Optional[float] = None
    passed: Optional[bool] = None
    credited: bool = False
    credit_note: Optional[str] = None
    reviewed_at: Optional[datetime] = None
    # Times the member left the test while it was open, and for how long.
    leave_count: int = 0
    away_seconds: int = 0
    leave_limit: Optional[int] = None
    ended_by_leaving: bool = False


class ScenarioDelivered(BaseModel):
    id: str
    title: str
    narrative: Optional[str] = None
    image_url: Optional[str] = None
    locked: bool = False


class QuestionDelivered(BaseModel):
    id: str
    prompt: str
    question_type: str
    options: List[Dict[str, Any]] = Field(default_factory=list)
    points: float
    # The type's public settings: never an answer key.
    config: Dict[str, Any] = Field(default_factory=dict)
    image_url: Optional[str] = None
    scenario: Optional[ScenarioDelivered] = None
    locked_progression: bool = False
    # Once answered, the answer cannot be changed.
    locked: bool = False


class QuestionReviewed(QuestionDelivered):
    """A question after submission, when answers may be shown."""

    # None while the answer waits on an officer, or for an ungraded rating.
    correct: Optional[bool] = None
    points_awarded: Optional[float] = None
    auto_points: Optional[float] = Field(None, exclude_if=lambda value: value is None)
    grading_status: Optional[str] = None
    feedback: Optional[str] = None
    correct_option_ids: List[str] = Field(default_factory=list)
    # The type's answer key (pairs, order, accepted answers, regions, ...).
    answer_key: Dict[str, Any] = Field(default_factory=dict)
    explanation: Optional[str] = None


class EvidenceFile(UTCResponseBase):
    """A file a member uploaded to answer a file-upload question."""

    id: UUID
    question_id: str
    file_name: str
    content_type: str
    file_size: int
    created_at: Optional[datetime] = None


class AttemptResponse(AttemptSummary):
    test_name: str
    instructions: Optional[str] = None
    passing_score: float
    points_earned: Optional[float] = None
    points_possible: Optional[float] = None
    answers: Dict[str, Any] = Field(default_factory=dict)
    # Exactly one of these is filled: delivered questions while the attempt is
    # open, or (after submission, when allowed) reviewed ones.
    questions: List[QuestionDelivered] = Field(default_factory=list)
    review: Optional[List[QuestionReviewed]] = None
    # Questions of a locked scenario not yet revealed.
    hidden_question_count: int = 0
    pending_question_count: int = 0
    evidence: List[EvidenceFile] = Field(default_factory=list)
    # Seconds left on a timed attempt, from the server's clock.
    seconds_remaining: Optional[int] = None
    # Set while the member is away: the leave their return will end.
    open_leave_id: Optional[str] = None


def _bounded_answers(v: Dict[str, Any]) -> Dict[str, Any]:
    for key, value in v.items():
        if len(key) > 36:
            raise ValueError("Answer is malformed")
        try:
            size = len(json.dumps(value))
        except (TypeError, ValueError):
            raise ValueError("Answer is malformed") from None
        if size > MAX_ANSWER_JSON:
            raise ValueError("Answer is too long")
    return v


class AnswersUpdate(BaseModel):
    """{question_id: answer}; each answer's shape is checked against its
    question's type when saved. A file-upload question is answered through the
    evidence upload route, so any value sent for one here is ignored."""

    answers: Dict[str, Any] = Field(..., max_length=MAX_QUESTIONS_PER_TEST)

    _bounded = field_validator("answers")(_bounded_answers)


class AttemptLeave(BaseModel):
    """The member left an open test. The browser makes the id, and sends the
    same one again on return in case the first report never arrived."""

    leave_id: UUID
    # How long ago they left, for a report that could only be sent afterwards.
    seconds_ago: int = Field(0, ge=0, le=86400)
    # Answers not saved yet, so the leave that submits the test grades them.
    answers: Optional[Dict[str, Any]] = Field(None, max_length=MAX_QUESTIONS_PER_TEST)

    @field_validator("answers")
    @classmethod
    def _bounded(cls, v: Optional[Dict[str, Any]]) -> Optional[Dict[str, Any]]:
        return None if v is None else _bounded_answers(v)


class AttemptReturn(BaseModel):
    leave_id: UUID


class ReviewGrade(BaseModel):
    points_awarded: float = Field(..., ge=0, le=100)
    feedback: Optional[str] = Field(None, max_length=2000)


class AttemptReview(BaseModel):
    """An officer's grades on an attempt's answers, by question id. Grades an
    answer awaiting review, or overrides an automatic grade. ``finalize``
    closes the review: score, pass/fail and requirement credit."""

    grades: Dict[str, ReviewGrade] = Field(
        default_factory=dict, max_length=MAX_QUESTIONS_PER_TEST
    )
    finalize: bool = False

    @field_validator("grades")
    @classmethod
    def _keys(cls, v: Dict[str, ReviewGrade]) -> Dict[str, ReviewGrade]:
        if any(len(k) > 36 for k in v):
            raise ValueError("Question id is malformed")
        return v


class ReviewQueueItem(AttemptSummary):
    test_name: str
    pending_question_count: int = 0


class RetakeUnlockCreate(BaseModel):
    user_id: UUID
    note: Optional[str] = Field(None, max_length=500)


class RetakeUnlockResponse(UTCResponseBase):
    id: UUID
    test_id: UUID
    user_id: UUID
    # Filled by the list only, where an officer picks whose unlock to withdraw.
    user_name: Optional[str] = None
    unlocked_by: Optional[UUID] = None
    note: Optional[str] = None
    used_by_attempt_id: Optional[UUID] = None
    created_at: Optional[datetime] = None


KnowledgeTestResponse.model_rebuild()
KnowledgeTestDetail.model_rebuild()
