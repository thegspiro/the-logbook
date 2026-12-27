"""The knowledge-test engine without a database: every question type's
validation, delivery and grading, the formula evaluator, the draw, and the
retake rules.

The secrecy checks matter most: whatever a member is sent before submitting
must not carry the answer, for any of the 19 types.
"""

import json
import random
import uuid
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace

import pytest
from pydantic import ValidationError

from app.api.v1.endpoints.knowledge_tests import (
    _attempt_response,
    evidence_rules,
    retake_status,
)
from app.schemas.knowledge_test import CONFIG_MODELS, QuestionWrite
from app.services.knowledge_test_draw import (
    DrawError,
    Rule,
    Unit,
    build_units,
    check_drawable,
    draw_units,
)
from app.services.knowledge_test_grading import (
    apply_officer_grade,
    grade_attempt,
    grade_question,
    pending_count,
    score_percent,
    totals,
)
from app.services.knowledge_test_questions import (
    AnswerError,
    answer_key,
    clean_answer,
    delivered,
    question_fields,
    snapshot_entry,
)
from app.utils.safe_formula import FormulaError, evaluate_formula, parse_formula

IMG = "https://img.example/panel.png"

# One valid question of each type, its full-marks answer, and an answer that
# is half right (None where the type has no partial answer).
CASES: dict[str, dict] = {
    "single_choice": {
        "payload": {
            "prompt": "Colour?",
            "question_type": "single_choice",
            "options": [
                {"id": "r", "text": "Red", "correct": True},
                {"id": "g", "text": "Green"},
            ],
        },
        "right": ["r"],
        "half": None,
    },
    "multiple_choice": {
        "payload": {
            "prompt": "PPE levels?",
            "question_type": "multiple_choice",
            "options": [
                {"id": "a", "text": "A", "correct": True},
                {"id": "b", "text": "B", "correct": True},
                {"id": "z", "text": "Z"},
            ],
        },
        "right": ["a", "b"],
        "half": ["a"],
    },
    "true_false": {
        "payload": {
            "prompt": "ERG every 4 years.",
            "question_type": "true_false",
            "options": [
                {"id": "t", "text": "True", "correct": True},
                {"id": "f", "text": "False"},
            ],
        },
        "right": ["t"],
        "half": None,
    },
    "image_based": {
        "payload": {
            "prompt": "Which rhythm is this?",
            "question_type": "image_based",
            "image_url": IMG,
            "options": [
                {"id": "vf", "text": "VF", "correct": True},
                {"id": "vt", "text": "VT"},
            ],
        },
        "right": ["vf"],
        "half": None,
    },
    "rating_scale": {
        "payload": {
            "prompt": "Recommended rate (1-10)?",
            "question_type": "rating_scale",
            "config": {
                "min": 1,
                "max": 10,
                "graded": True,
                "accept_min": 6,
                "accept_max": 8,
            },
        },
        "right": 7,
        "half": None,
    },
    "short_text": {
        "payload": {
            "prompt": "Agency for hazmat placards?",
            "question_type": "short_text",
            "config": {"accepted_answers": ["DOT", "Department of Transportation"]},
        },
        "right": "  dot ",
        "half": None,
    },
    "matching": {
        "payload": {
            "prompt": "Match class to hazard",
            "question_type": "matching",
            "config": {
                "premises": [
                    {"id": "c1", "text": "Class 1"},
                    {"id": "c3", "text": "Class 3"},
                ],
                "responses": [
                    {"id": "exp", "text": "Explosives"},
                    {"id": "flam", "text": "Flammable liquids"},
                    {"id": "gas", "text": "Gases"},
                ],
                "pairs": {"c1": "exp", "c3": "flam"},
            },
        },
        "right": {"c1": "exp", "c3": "flam"},
        "half": {"c1": "exp", "c3": "gas"},
    },
    "ordering": {
        "payload": {
            "prompt": "Order the steps",
            "question_type": "ordering",
            "config": {
                "items": [
                    {"id": "s1", "text": "Size up"},
                    {"id": "s2", "text": "Isolate"},
                    {"id": "s3", "text": "Notify"},
                    {"id": "s4", "text": "Decon"},
                ]
            },
        },
        "right": ["s1", "s2", "s3", "s4"],
        "half": ["s1", "s2", "s4", "s3"],
    },
    "fill_in_blank": {
        "payload": {
            "prompt": "Stop, {{b1}}, and {{b2}}.",
            "question_type": "fill_in_blank",
            "config": {
                "blanks": [
                    {"id": "b1", "accepted_answers": ["drop"]},
                    {"id": "b2", "accepted_answers": ["roll"]},
                ]
            },
        },
        "right": {"b1": "Drop", "b2": "roll"},
        "half": {"b1": "drop", "b2": "run"},
    },
    "numeric": {
        "payload": {
            "prompt": "Pump pressure (psi)?",
            "question_type": "numeric",
            "config": {"answer": 150, "tolerance": 5, "unit": "psi"},
        },
        "right": 153,
        "half": None,
    },
    "hotspot": {
        "payload": {
            "prompt": "Click the discharge and the intake",
            "question_type": "hotspot",
            "image_url": IMG,
            "config": {
                "regions": [
                    {
                        "id": "dis",
                        "shape": "rect",
                        "x": 0.1,
                        "y": 0.1,
                        "width": 0.2,
                        "height": 0.2,
                    },
                    {"id": "in", "shape": "circle", "x": 0.7, "y": 0.7, "radius": 0.1},
                ]
            },
        },
        "right": [{"x": 0.15, "y": 0.15}, {"x": 0.72, "y": 0.68}],
        "half": [{"x": 0.15, "y": 0.15}],
    },
    "categorization": {
        "payload": {
            "prompt": "Triage these patients",
            "question_type": "categorization",
            "config": {
                "categories": [
                    {"id": "red", "text": "Immediate"},
                    {"id": "green", "text": "Minor"},
                ],
                "items": [
                    {
                        "id": "p1",
                        "text": "Not breathing after airway",
                        "category_id": "red",
                    },
                    {"id": "p2", "text": "Walking wounded", "category_id": "green"},
                ],
            },
        },
        "right": {"p1": "red", "p2": "green"},
        "half": {"p1": "red", "p2": "red"},
    },
    "options_grid": {
        "payload": {
            "prompt": "Indicated or contraindicated?",
            "question_type": "options_grid",
            "config": {
                "rows": [
                    {"id": "asa", "text": "Aspirin, chest pain", "column_id": "ind"},
                    {"id": "ntg", "text": "NTG, hypotension", "column_id": "contra"},
                ],
                "columns": [
                    {"id": "ind", "text": "Indicated"},
                    {"id": "contra", "text": "Contraindicated"},
                ],
            },
        },
        "right": {"asa": "ind", "ntg": "contra"},
        "half": {"asa": "ind", "ntg": "ind"},
    },
    "calculated_numeric": {
        "payload": {
            "prompt": "{{w}} kg patient at 0.01 mg/kg: dose in mg?",
            "question_type": "calculated_numeric",
            "config": {
                "formula": "w * 0.01",
                "variables": [{"name": "w", "min": 10, "max": 100}],
                "tolerance": 0.01,
            },
        },
        "right": "computed",
        "half": None,
    },
    "image_labeling": {
        "payload": {
            "prompt": "Label the ladder",
            "question_type": "image_labeling",
            "image_url": IMG,
            "config": {
                "zones": [
                    {
                        "id": "z1",
                        "x": 0,
                        "y": 0,
                        "width": 0.1,
                        "height": 0.1,
                        "label_id": "tip",
                    },
                    {
                        "id": "z2",
                        "x": 0.5,
                        "y": 0.5,
                        "width": 0.1,
                        "height": 0.1,
                        "label_id": "butt",
                    },
                ],
                "labels": [
                    {"id": "tip", "text": "Tip"},
                    {"id": "butt", "text": "Butt"},
                    {"id": "fly", "text": "Fly"},
                ],
            },
        },
        "right": {"z1": "tip", "z2": "butt"},
        "half": {"z1": "tip", "z2": "fly"},
    },
    "inline_dropdown": {
        "payload": {
            "prompt": "Engine 1 on scene, {{d1}} story, {{d2}} showing.",
            "question_type": "inline_dropdown",
            "config": {
                "dropdowns": [
                    {
                        "id": "d1",
                        "options": [
                            {"id": "one", "text": "one"},
                            {"id": "two", "text": "two"},
                        ],
                        "correct_option_id": "two",
                    },
                    {
                        "id": "d2",
                        "options": [
                            {"id": "smoke", "text": "smoke"},
                            {"id": "nothing", "text": "nothing"},
                        ],
                        "correct_option_id": "smoke",
                    },
                ]
            },
        },
        "right": {"d1": "two", "d2": "smoke"},
        "half": {"d1": "two", "d2": "nothing"},
    },
    "highlight_text": {
        "payload": {
            "prompt": "Highlight the errors",
            "question_type": "highlight_text",
            "config": {
                "passage": "Patient is [[alert]] and [[pulseless]] today",
                "unit": "word",
            },
        },
        "right": "targets",
        "half": "one-target",
    },
    "open_ended": {
        "payload": {
            "prompt": "Describe your size-up",
            "question_type": "open_ended",
            "config": {"rubric": "Mentions construction, occupancy, smoke"},
        },
        "right": None,
        "half": None,
    },
    "file_upload": {
        "payload": {
            "prompt": "Upload your SCBA donning video",
            "question_type": "file_upload",
            "config": {"rubric": "Under 60 seconds", "accepted_kinds": ["video"]},
        },
        "right": None,
        "half": None,
    },
}

# Strings no member-facing payload may contain before submission.
SECRETS = (
    '"correct"',
    "correct_option",
    "pairs",
    "category_id",
    "column_id",
    "label_id",
    "accepted_answers",
    '"answer"',
    "expected",
    "formula",
    "[[",
    "target",
    "regions",
    "rubric",
    "accept_min",
)


def _entry(case: str, *, scoring: str = "all_or_nothing", seed: int = 1, **over):
    payload = {**CASES[case]["payload"], **over}
    fields = question_fields(QuestionWrite(**payload))
    q = SimpleNamespace(id=str(uuid.uuid4()), category_id=None, **fields)
    return snapshot_entry(
        q, default_scoring_mode=scoring, rng=random.Random(seed), shuffle=True
    )


def _answer(entry: dict, which: str):
    value = CASES[entry["question_type"]][which]
    if value == "computed":
        return entry["config"]["expected"]
    if value == "targets":
        return list(entry["config"]["target_unit_ids"])
    if value == "one-target":
        return list(entry["config"]["target_unit_ids"])[:1]
    return value


def test_every_type_has_a_case_and_a_config_model():
    assert set(CASES) == set(CONFIG_MODELS)
    assert len(CASES) == 19


@pytest.mark.parametrize("qtype", sorted(CASES))
def test_nothing_secret_is_delivered(qtype):
    entry = _entry(qtype)
    body = json.dumps(delivered(entry))
    for secret in SECRETS:
        assert secret not in body, f"{qtype} leaks {secret}: {body}"


def test_delivers_individual_lock_policy_before_first_answer():
    from app.schemas.knowledge_test import QuestionDelivered

    entry = {**_entry("open_ended"), "locked_progression": True}
    question = QuestionDelivered(**delivered(entry))
    assert question.locked_progression is True
    assert question.locked is False
    assert question.scenario is None


@pytest.mark.parametrize(
    "qtype", sorted(t for t in CASES if t not in ("open_ended", "file_upload"))
)
def test_full_marks_and_zero(qtype):
    entry = _entry(qtype)
    right = clean_answer(entry, _answer(entry, "right"))
    result = grade_question(entry, right)
    assert result["status"] == "auto"
    assert result["correct"] is True
    assert result["points_awarded"] == 1.0
    assert grade_question(entry, None)["points_awarded"] == 0.0


@pytest.mark.parametrize(
    "qtype", sorted(t for t, c in CASES.items() if c["half"] is not None)
)
def test_partial_credit_and_all_or_nothing(qtype):
    partial = _entry(qtype, scoring="partial")
    strict = _entry(qtype, scoring="all_or_nothing")
    half_p = clean_answer(partial, _answer(partial, "half"))
    half_s = clean_answer(strict, _answer(strict, "half"))
    p = grade_question(partial, half_p)
    s = grade_question(strict, half_s)
    assert 0 < p["points_awarded"] < 1
    assert p["correct"] is False
    assert s["points_awarded"] == 0.0


def test_question_scoring_mode_overrides_the_test_default():
    entry = _entry("matching", scoring="all_or_nothing", scoring_mode="partial")
    result = grade_question(entry, CASES["matching"]["half"])
    assert result["points_awarded"] == 0.5


def test_multiple_choice_partial_credit_takes_off_for_wrong_picks():
    entry = _entry("multiple_choice", scoring="partial")
    assert grade_question(entry, ["a", "z"])["points_awarded"] == 0.0
    assert grade_question(entry, ["a", "b", "z"])["points_awarded"] == 0.5


@pytest.mark.parametrize("qtype", ["open_ended", "file_upload"])
def test_manual_types_wait_for_an_officer(qtype):
    entry = _entry(qtype)
    answer = "My size-up" if qtype == "open_ended" else ["evidence-id"]
    result = grade_question(entry, answer)
    assert result["status"] == "pending"
    assert result["points_awarded"] is None
    assert answer_key(entry)["rubric"]
    # Left blank there is nothing to grade: zero, automatically.
    assert grade_question(entry, None)["status"] == "auto"


def test_short_text_and_numeric_can_ask_for_officer_review():
    entry = _entry(
        "short_text",
        config={"accepted_answers": ["DOT"], "manual_review": True},
    )
    result = grade_question(entry, "dot")
    assert result["status"] == "pending"
    assert result["suggested_points"] == 1.0
    graded = apply_officer_grade(result, 0.5, "Close enough", "officer-1")
    assert graded["status"] == "officer"
    assert graded["points_awarded"] == 0.5
    assert graded["correct"] is False


def test_short_text_contains_and_case():
    entry = _entry(
        "short_text",
        config={
            "accepted_answers": ["Level A"],
            "match": "contains",
            "case_sensitive": True,
        },
    )
    assert grade_question(entry, "It is Level A suit")["correct"] is True
    assert grade_question(entry, "level a")["correct"] is False


def test_numeric_percent_tolerance():
    entry = _entry(
        "numeric",
        config={"answer": 200, "tolerance": 10, "tolerance_type": "percent"},
    )
    assert grade_question(entry, 219)["correct"] is True
    assert grade_question(entry, 221)["correct"] is False


def test_ungraded_rating_scale_is_worth_nothing():
    entry = _entry("rating_scale", config={"min": 1, "max": 5})
    result = grade_question(entry, 2)
    assert result["status"] == "ungraded"
    assert result["points_possible"] == 0.0
    with pytest.raises(ValueError, match="not graded"):
        apply_officer_grade(result, 0, None, "o")


def test_rating_target_mode():
    entry = _entry(
        "rating_scale", config={"min": 1, "max": 5, "graded": True, "target": 4}
    )
    assert grade_question(entry, 4)["correct"] is True
    assert grade_question(entry, 3)["correct"] is False
    with pytest.raises(AnswerError):
        clean_answer(entry, 9)


def test_officer_grade_is_bounded_and_keeps_the_automatic_one():
    entry = _entry("single_choice")
    result = grade_question(entry, ["g"])
    with pytest.raises(ValueError, match="cannot exceed"):
        apply_officer_grade(result, 2, None, "o")
    overridden = apply_officer_grade(result, 1, "Accepted", "o")
    assert overridden["auto_points"] == 0.0
    assert overridden["correct"] is True


@pytest.mark.parametrize("officer", [False, True])
def test_attempt_review_only_serializes_original_automatic_points_for_officers(officer):
    overridden = _entry("single_choice")
    untouched = _entry("single_choice")
    answers = {entry["id"]: ["g"] for entry in (overridden, untouched)}
    results = grade_attempt([overridden, untouched], answers)
    results[overridden["id"]] = apply_officer_grade(
        results[overridden["id"]], 1, "Accepted", "officer"
    )
    when = datetime.now(timezone.utc)
    attempt = SimpleNamespace(
        id=uuid.uuid4(),
        test_id=uuid.uuid4(),
        user_id=uuid.uuid4(),
        status="submitted",
        attempt_number=1,
        started_at=when,
        submitted_at=when,
        reviewed_at=when,
        expires_at=None,
        score=50,
        passed=False,
        credited=False,
        credit_note=None,
        passing_score=70,
        points_earned=1,
        points_possible=2,
        show_correct_answers=True,
        questions_snapshot=[overridden, untouched],
        answers=answers,
        question_results=results,
        leave_limit=3,
        leaves=[],
        ended_by_leaving=False,
    )
    test = SimpleNamespace(name="Test", instructions=None)
    viewer = SimpleNamespace(
        positions=[SimpleNamespace(permissions=["training.manage"])] if officer else [],
        rank=None,
    )

    reviewed = _attempt_response(attempt, test, viewer, "Member").model_dump()["review"]
    assert reviewed[0]["points_awarded"] == 1
    assert reviewed[0]["feedback"] == "Accepted"
    if officer:
        assert reviewed[0]["auto_points"] == 0
    else:
        assert "auto_points" not in reviewed[0]
    assert "auto_points" not in reviewed[1]


def test_attempt_totals_and_pending():
    entries = [
        _entry("single_choice"),
        _entry("open_ended"),
        _entry("rating_scale", config={"min": 1, "max": 5}),
    ]
    answers = {entries[0]["id"]: ["r"], entries[1]["id"]: "text", entries[2]["id"]: 3}
    results = grade_attempt(entries, answers)
    assert pending_count(results) == 1
    assert totals(results) == (1.0, 2.0)
    assert score_percent(1, 2) == 50.0
    assert score_percent(0, 0) == 0.0


def test_calculated_values_are_drawn_per_attempt_and_shown_in_the_prompt():
    a = _entry("calculated_numeric", seed=1)
    b = _entry("calculated_numeric", seed=99)
    for e in (a, b):
        w = e["config"]["values"]["w"]
        assert 10 <= w <= 100
        assert e["config"]["expected"] == pytest.approx(w * 0.01)
        assert f"{int(w)} kg" in e["prompt"]
        assert delivered(e)["config"]["values"] == {"w": w}
    assert a["config"]["values"] != b["config"]["values"]


def test_calculated_answer_rounded_to_the_asked_decimals_is_right():
    entry = _entry(
        "calculated_numeric",
        prompt="What is a third of {{a}}?",
        config={
            "formula": "a / 3",
            "variables": [{"name": "a", "min": 10, "max": 10}],
            "answer_decimals": 2,
        },
    )
    assert grade_question(entry, 3.33)["correct"] is True
    assert grade_question(entry, 3.3)["correct"] is False


def test_highlight_units_hide_the_marks():
    entry = _entry("highlight_text")
    public = delivered(entry)["config"]
    assert public["passage"] == "Patient is alert and pulseless today"
    words = {u["id"]: u["text"] for u in public["units"]}
    targets = entry["config"]["target_unit_ids"]
    assert sorted(words[t] for t in targets) == ["alert", "pulseless"]
    wrong = [u for u in words if u not in targets][:1]
    assert grade_question(entry, targets + wrong)["correct"] is False


def test_two_step_ordering_does_not_give_the_answer_away():
    items = [{"id": "a", "text": "First"}, {"id": "b", "text": "Second"}]
    shown = {
        tuple(
            i["id"]
            for i in delivered(_entry("ordering", seed=seed, config={"items": items}))[
                "config"
            ]["items"]
        )
        for seed in range(30)
    }
    assert shown == {("a", "b"), ("b", "a")}


def test_whole_number_variable_needs_a_whole_number_in_range():
    payload = {
        **CASES["calculated_numeric"]["payload"],
        "config": {
            "formula": "w * 2",
            "variables": [{"name": "w", "min": 1.2, "max": 1.8}],
        },
    }
    with pytest.raises(ValidationError, match="no whole number"):
        QuestionWrite(**payload)
    payload["config"]["variables"][0]["decimals"] = 1
    QuestionWrite(**payload)


def test_ordering_is_never_delivered_in_order():
    for seed in range(20):
        entry = _entry("ordering", seed=seed)
        shown = [i["id"] for i in delivered(entry)["config"]["items"]]
        assert shown != ["s1", "s2", "s3", "s4"]


@pytest.mark.parametrize(
    ("qtype", "bad"),
    [
        ("single_choice", ["nope"]),
        ("single_choice", ["r", "g"]),
        ("matching", {"c1": "nope"}),
        ("ordering", ["s1", "s1"]),
        ("fill_in_blank", {"b9": "x"}),
        ("numeric", "abc"),
        ("hotspot", [{"x": 2, "y": 0}]),
        ("categorization", {"p1": "blue"}),
        ("image_labeling", {"z1": "tip", "z2": "tip"}),
        ("inline_dropdown", {"d1": "smoke"}),
        ("highlight_text", ["u999"]),
        ("file_upload", ["x"]),
    ],
)
def test_answers_that_do_not_fit_are_refused(qtype, bad):
    with pytest.raises(AnswerError):
        clean_answer(_entry(qtype), bad)


@pytest.mark.parametrize(
    "payload",
    [
        {"question_type": "single_choice", "options": [{"text": "a", "correct": True}]},
        {
            "question_type": "image_based",
            "options": [{"text": "a", "correct": True}, {"text": "b"}],
        },
        {"question_type": "short_text", "config": {}},
        {
            "question_type": "matching",
            "config": {
                "premises": [{"id": "a", "text": "a"}, {"id": "b", "text": "b"}],
                "responses": [{"id": "x", "text": "x"}, {"id": "y", "text": "y"}],
                "pairs": {"a": "x"},
            },
        },
        {
            "question_type": "fill_in_blank",
            "config": {"blanks": [{"id": "zz", "accepted_answers": ["a"]}]},
        },
        {
            "question_type": "hotspot",
            "image_url": IMG,
            "config": {
                "regions": [
                    {
                        "id": "r",
                        "shape": "rect",
                        "x": 0.9,
                        "y": 0.9,
                        "width": 0.5,
                        "height": 0.5,
                    }
                ]
            },
        },
        {
            "question_type": "calculated_numeric",
            "config": {
                "formula": "__import__('os')",
                "variables": [{"name": "x", "min": 1, "max": 2}],
            },
        },
        {
            "question_type": "calculated_numeric",
            "config": {
                "formula": "x / (x - 1)",
                "variables": [{"name": "x", "min": 1, "max": 2}],
            },
        },
        {"question_type": "highlight_text", "config": {"passage": "no marks"}},
        {
            "question_type": "hotspot",
            "image_url": "javascript:alert(1)",
            "config": {
                "regions": [
                    {"id": "r", "shape": "circle", "x": 0.5, "y": 0.5, "radius": 0.1}
                ]
            },
        },
        {
            "question_type": "rating_scale",
            "config": {"graded": True, "min": 1, "max": 5},
        },
        {
            "question_type": "single_choice",
            "options": [{"text": "a", "correct": True}, {"text": "b"}],
            "config": {"unexpected": 1},
        },
    ],
)
def test_invalid_questions_are_refused(payload):
    with pytest.raises(ValidationError):
        QuestionWrite(prompt="Q", **payload)


# ------------------------------------------------------------ formulas


@pytest.mark.parametrize(
    ("formula", "values", "expected"),
    [
        ("2 * q ** 2 * l", {"q": 2.5, "l": 1}, 12.5),
        ("max(a, b) + abs(-c)", {"a": 1, "b": 4, "c": 2}, 6),
        ("round(sqrt(x), 1)", {"x": 2}, 1.4),
        ("-x + 10 % 3", {"x": 1}, 0),
    ],
)
def test_formulas_evaluate(formula, values, expected):
    assert evaluate_formula(formula, values) == pytest.approx(expected)


@pytest.mark.parametrize(
    "formula",
    [
        "__import__('os').system('id')",
        "x.__class__",
        "[x for x in ()]",
        "lambda: 1",
        "open('f')",
        "x if x else 1",
        "'a' * 3",
        "x ** 1000",
        "9 ** 9 ** 9",
        "y + 1",
        "1 / 0",
        "x" * 600,
        "True + 1",
    ],
)
def test_unsafe_or_broken_formulas_are_refused(formula):
    def parse_and_evaluate() -> float:
        parse_formula(formula, {"x"})
        return evaluate_formula(formula, {"x": 2.0})

    with pytest.raises(FormulaError):
        parse_and_evaluate()


# ------------------------------------------------------------ draw


def _q(i, *, cat=None, qtype="single_choice", scenario=None, pos=0, bank=None):
    return SimpleNamespace(
        id=f"q{i}",
        category_id=cat,
        question_type=qtype,
        scenario_id=scenario,
        scenario_position=pos,
        sort_order=i,
        bank_id=bank,
        test_id=None if bank else "t",
    )


def _scenario(sid, cat=None):
    return SimpleNamespace(
        id=sid, category_id=cat, locked_progression=True, bank_id=None, test_id="t"
    )


def test_scenario_questions_are_one_block_in_order():
    questions = [_q(i) for i in range(6)] + [
        _q(10, scenario="s", pos=2),
        _q(11, scenario="s", pos=1),
        _q(12, scenario="s", pos=3),
    ]
    units = build_units(questions, {"s": _scenario("s")})
    assert len(units) == 7
    for seed in range(30):
        drawn = draw_units(
            units, rules=[], question_count=None, shuffle=True, rng=random.Random(seed)
        )
        ids = [q.id for u in drawn for q in u.questions]
        start = ids.index("q11")
        assert ids[start : start + 3] == ["q11", "q10", "q12"]


def test_shuffle_changes_the_order_between_sittings():
    units = build_units([_q(i) for i in range(10)], {})
    orders = {
        tuple(
            u.key
            for u in draw_units(
                units, rules=[], question_count=None, shuffle=True, rng=random.Random(s)
            )
        )
        for s in range(5)
    }
    assert len(orders) > 1


def test_draw_n_of_a_bigger_bank():
    units = build_units([_q(i) for i in range(50)], {})
    drawn = draw_units(
        units, rules=[], question_count=25, shuffle=True, rng=random.Random(3)
    )
    assert len(drawn) == 25
    assert len({u.key for u in drawn}) == 25


def test_quotas_by_topic_and_by_type():
    questions = (
        [_q(i, cat="hazmat") for i in range(10)]
        + [_q(20 + i, cat="ems") for i in range(10)]
        + [_q(40 + i, qtype="numeric") for i in range(10)]
    )
    units = build_units(questions, {})
    rules = [
        Rule(count=3, category_id="hazmat"),
        Rule(count=2, category_id="ems"),
        Rule(count=3, question_type="numeric"),
    ]
    for seed in range(20):
        drawn = draw_units(
            units, rules=rules, question_count=10, shuffle=True, rng=random.Random(seed)
        )
        qs = [q for u in drawn for q in u.questions]
        assert len(qs) == 10
        assert sum(q.category_id == "hazmat" for q in qs) >= 3
        assert sum(q.category_id == "ems" for q in qs) >= 2
        assert sum(q.question_type == "numeric" for q in qs) >= 3


def test_overlapping_rules_retry_instead_of_failing():
    # Two numeric HazMat questions: the type rule can only be met if the
    # topic rule does not take both, which a retry finds.
    questions = [
        _q(1, cat="hazmat", qtype="numeric"),
        _q(2, cat="hazmat", qtype="numeric"),
        _q(3, cat="hazmat"),
    ]
    units = build_units(questions, {})
    rules = [
        Rule(count=1, category_id="hazmat"),
        Rule(count=1, question_type="numeric"),
    ]
    for seed in range(30):
        drawn = draw_units(
            units,
            rules=rules,
            question_count=None,
            shuffle=False,
            rng=random.Random(seed),
        )
        assert len(drawn) == 2


def test_overlapping_rules_find_the_only_allocation():
    # 18 of 20 HazMat questions, and both numeric ones are HazMat: the topic
    # rule must leave exactly those two for the type rule.
    questions = [_q(i, cat="hazmat", qtype="numeric") for i in range(2)] + [
        _q(10 + i, cat="hazmat") for i in range(18)
    ]
    units = build_units(questions, {})
    rules = [
        Rule(count=18, category_id="hazmat"),
        Rule(count=2, question_type="numeric"),
    ]
    check_drawable(units, rules, None)
    for seed in range(10):
        drawn = draw_units(
            units,
            rules=rules,
            question_count=None,
            shuffle=True,
            rng=random.Random(seed),
        )
        assert len(drawn) == 20


def test_rules_no_paper_can_meet_are_refused():
    questions = [_q(1, cat="hazmat", qtype="numeric"), _q(2, cat="ems")]
    units = build_units(questions, {})
    with pytest.raises(DrawError, match="overlap"):
        check_drawable(
            units,
            [
                Rule(count=1, category_id="hazmat"),
                Rule(count=1, question_type="numeric"),
            ],
            None,
        )


def test_papers_larger_than_an_attempt_are_refused():
    questions = [_q(i, scenario="s", pos=i) for i in range(4)] + [_q(10), _q(11)]
    units = build_units(questions, {"s": _scenario("s")})
    check_drawable(units, [], None, max_questions=6)
    with pytest.raises(DrawError, match="at most 5"):
        check_drawable(units, [], None, max_questions=5)
    # One unit drawn, and it could be the four-question scenario.
    with pytest.raises(DrawError, match="could hold 4"):
        check_drawable(units, [], 1, max_questions=3)
    check_drawable(units, [], 1, max_questions=4)


def test_impossible_rules_are_refused_up_front():
    units = build_units([_q(i, cat="ems") for i in range(2)], {})
    with pytest.raises(DrawError):
        check_drawable(units, [Rule(count=3, category_id="ems")], None)
    with pytest.raises(DrawError):
        check_drawable(units, [], 5)
    check_drawable(units, [Rule(count=2, category_id="ems")], 2)


# ------------------------------------------------------------ retakes


def _test(**kw):
    defaults = dict(retake_requires_unlock=False, retake_cooldown_hours=None)
    return SimpleNamespace(**{**defaults, **kw})


def _attempt(status, hours_ago=1.0):
    when = datetime.now(timezone.utc) - timedelta(hours=hours_ago)
    return SimpleNamespace(status=status, submitted_at=when, started_at=when)


def test_first_attempt_and_open_attempt_can_start():
    assert retake_status(_test(retake_requires_unlock=True), [], 0).can_start
    assert retake_status(
        _test(retake_requires_unlock=True), [_attempt("in_progress")], 0
    ).can_start


def test_pending_review_blocks_a_retake_even_with_an_unlock():
    status = retake_status(_test(), [_attempt("pending_review")], 1)
    assert not status.can_start
    assert "review" in status.reason


def test_cooldown_and_unlock():
    test = _test(retake_cooldown_hours=24)
    blocked = retake_status(test, [_attempt("submitted", hours_ago=2)], 0)
    assert not blocked.can_start
    assert blocked.available_at is not None
    assert retake_status(test, [_attempt("submitted", hours_ago=25)], 0).can_start
    assert retake_status(test, [_attempt("submitted", hours_ago=2)], 1).can_start


def test_officer_unlock_required():
    test = _test(retake_requires_unlock=True)
    status = retake_status(test, [_attempt("submitted")], 0)
    assert not status.can_start
    assert status.needs_unlock
    assert retake_status(test, [_attempt("submitted")], 1).can_start


def test_evidence_rules_follow_the_accepted_kinds():
    rules = evidence_rules(["video"])
    assert "video/mp4" in rules.allowed_types
    assert "image/jpeg" not in rules.allowed_types
    assert "application/pdf" in evidence_rules(["document"]).allowed_types


@pytest.mark.parametrize("formula", ["1e300", "-1e300", "-(1e16)", "+1e16"])
def test_literal_results_are_range_checked(formula):
    with pytest.raises(FormulaError, match="out of range"):
        evaluate_formula(formula, {})


def test_paper_size_counts_only_draws_the_rules_allow():
    """Two big scenarios share one topic slot: a paper holds one of them."""
    big = [Unit(key=f"s{n}", questions=[{}] * 5, categories={"hazmat"}) for n in (1, 2)]
    singles = [Unit(key=f"q{n}", questions=[{}], categories={"ems"}) for n in range(3)]
    rules = [Rule(count=1, category_id="hazmat"), Rule(count=2, category_id="ems")]
    check_drawable(big + singles, rules, None, max_questions=7)
    with pytest.raises(DrawError, match="could hold 7"):
        check_drawable(big + singles, rules, None, max_questions=6)
    # A free slot beyond the rules can take the other scenario.
    with pytest.raises(DrawError, match="could hold 12"):
        check_drawable(big + singles, rules, 4, max_questions=11)


def test_more_slots_than_an_attempt_holds_are_refused_before_matching():
    units = [Unit(key=f"q{n}", questions=[{}], types={"numeric"}) for n in range(1000)]
    rules = [Rule(count=500, question_type="numeric"), Rule(count=500)]
    with pytest.raises(DrawError, match="could hold 1000"):
        check_drawable(units, rules, None, max_questions=500)
