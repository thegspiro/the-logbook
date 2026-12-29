"""The videos say what these lists hold, so the lists have to stay true to them."""

import json
import sys
from pathlib import Path

import pytest

HERE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(HERE / "demo"))

import seed_testing as seed  # noqa: E402

REQUIREMENTS = {need["name"]: need for _phase, needs in seed.PHASES for need in needs}


def _answers(question: dict) -> list[str]:
    return [o["text"] for o in question.get("options", []) if o["correct"]]


def test_every_test_and_sheet_has_the_requirement_it_is_linked_to():
    for name in (seed.WRITTEN_LADDERS, seed.WRITTEN_SCBA):
        assert REQUIREMENTS[name]["requirement_type"] == "knowledge_test"
        assert REQUIREMENTS[name]["passing_score"] == 80
    for name in (seed.LADDER_RAISE, seed.SCBA_DONNING):
        assert REQUIREMENTS[name]["requirement_type"] == "skills_evaluation"


@pytest.mark.parametrize(
    "question",
    [*seed.LADDER_QUESTIONS, *seed.SCBA_QUESTIONS],
    ids=lambda question: question["prompt"],
)
def test_every_choice_question_can_be_answered(question: dict):
    if "options" not in question:
        assert question["config"]
        return
    right = _answers(question)
    assert len(right) == (2 if question["question_type"] == "multiple_choice" else 1)
    assert len(right) < len(question["options"])


def test_the_bank_holds_more_than_one_test_draws():
    """Episode 1 says two recruits can get different questions."""
    assert len(seed.LADDER_QUESTIONS) > 4


def test_the_first_test_needs_an_officer_and_the_second_does_not():
    """Episode 2 waits for a grade; Episode 5 shows the result at once."""
    assert seed.LADDER_WRITTEN_ANSWER["question_type"] == "open_ended"
    assert "open_ended" not in {q["question_type"] for q in seed.SCBA_QUESTIONS}


def test_the_recruit_the_officer_and_the_examiner_are_on_the_roster():
    positions = {username: position for _, _, username, _, position, _ in seed.MEMBERS}

    assert positions[seed.OFFICER] == "training_officer"
    # Episode 4 is about an examiner whose result an officer has to accept.
    assert positions[seed.EXAMINER] is None
    assert positions[seed.RECRUIT] is None


@pytest.mark.parametrize(
    "guide", sorted(p.name for p in (HERE / "guides").glob("27-testing-*"))
)
def test_the_overlays_frame_the_screen_the_guide_is_filmed_on(guide: str):
    screen = json.loads((HERE / "guides" / guide / "shots.json").read_text("utf-8"))[
        "screen"
    ]
    on_a_phone = "PHONE" in (HERE / "guides" / guide / "capture.spec.ts").read_text(
        "utf-8"
    )

    assert (screen["width"] < 600) == on_a_phone


def test_missing_database_settings_stop_it_before_anything_is_created(monkeypatch):
    """The API writes come first, and a second run would trip over them."""
    for name in ("DB_HOST", "DB_USER", "DB_PASSWORD", "DB_NAME"):
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setattr(sys, "argv", ["seed_testing.py", "--stage", "people"])
    signed_in = []
    monkeypatch.setattr(seed, "Seeder", lambda url: signed_in.append(url))

    with pytest.raises(SystemExit, match="DB_HOST, DB_USER, DB_PASSWORD, DB_NAME"):
        seed.main()

    assert signed_in == []
