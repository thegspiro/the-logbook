"""The narration names these people and numbers, so the demo has to match it."""

import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "demo"))

import seed_communications as seed  # noqa: E402

USERNAMES = [row[2] for row in seed.MEMBERS]


def test_everybody_the_lists_name_is_a_member():
    named = {
        *seed.NO_SHIFT_NOTICES,
        *seed.NO_STORE_NEWS,
        *seed.TEXTS_OK,
        *seed.PHOTO_NO,
        *seed.PHOTO_UNASKED,
        *seed.UNOPENED,
        *seed.READ_ONLY,
    }

    assert named <= {*USERNAMES, seed.CHIEF}
    assert len(USERNAMES) == len(set(USERNAMES))


def test_a_photo_answer_is_either_no_or_missing():
    assert not set(seed.PHOTO_NO) & set(seed.PHOTO_UNASKED)


def test_three_people_have_not_acknowledged_the_message():
    """Episode 3 counts them: two never opened it and one only read it."""
    assert len(seed.UNOPENED) == 2
    assert len(seed.READ_ONLY) == 1
    assert seed.BAD_ADDRESS in seed.UNOPENED


def test_nine_in_ten_survey_answers_want_a_weeknight():
    """Episode 13 reads this off the chart."""
    weeknight = [night for night, _topic in seed.SURVEY if night == "weeknight"]

    assert len(weeknight) * 10 == len(seed.SURVEY) * 9


def test_sixteen_people_answered_the_membership_form():
    assert len(seed.APPLICANTS) == 16


def test_missing_database_settings_stop_it_before_anything_is_created(monkeypatch):
    """The API writes come first, and a second run would trip over them."""
    for name in ("DB_HOST", "DB_USER", "DB_PASSWORD", "DB_NAME"):
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setattr(sys, "argv", ["seed_communications.py"])
    signed_in = []
    monkeypatch.setattr(seed, "Seeder", lambda url: signed_in.append(url))

    with pytest.raises(SystemExit, match="DB_HOST, DB_USER, DB_PASSWORD, DB_NAME"):
        seed.main()

    assert signed_in == []
