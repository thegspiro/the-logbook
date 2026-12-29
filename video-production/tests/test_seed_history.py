"""The videos say who is in the archive, so the archive has to stay true to them."""

import csv
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(HERE / "demo"))

import seed_history as seed  # noqa: E402

GUIDES = HERE / "guides"
PAST = {name: (badge, *served) for name, badge, *served in seed.PEOPLE}


def _roster_file() -> list[list[str]]:
    path = GUIDES / "18-historian-04-import" / "old-roster.csv"
    with path.open(newline="") as file:
        return list(csv.reader(file))


def test_the_roster_uploaded_on_camera_is_the_one_described_here():
    """Episode 4 says a hundred and twenty names."""
    header, *rows = _roster_file()

    assert rows == seed.roster()
    assert len(rows) == 120
    assert header[:3] == ["First Name", "Middle Name", "Last Name"]
    assert all(len(row) == len(header) for row in rows)


def test_the_roster_has_a_row_for_each_answer_the_review_offers():
    raymond, current, unsure, spelled = seed.roster()[:4]
    accounts = {(first, last) for first, last, *_ in seed.MEMBERS}

    # "Add to" somebody in the archive, and "Link to" somebody with an account.
    assert (raymond[0], raymond[2]) == ("Raymond", "Hollis")
    assert (current[0], current[2]) in accounts
    assert current[7] == "present"
    assert (unsure[0], unsure[2]) == ("D", "Hollis")
    assert spelled[8] == "Asst. Chief"


def test_nobody_else_on_the_roster_is_already_in_the_archive():
    """One of them would get a suggestion the narration does not explain."""
    known = {*PAST, *(name for name, *_ in seed.FALLEN)}
    known |= {f"{first} {last}" for first, last, *_ in seed.MEMBERS}

    assert not known & {f"{row[0]} {row[2]}" for row in seed.roster()[4:]}


def test_the_badge_typed_for_raymond_was_somebody_elses():
    """Episode 3 waits for the note that says so."""
    assert PAST["Everett Lang"][0] == "14"


def test_the_two_on_the_clearance_list_hold_its_positions():
    positions = {
        username: position for _, _, username, _, _, position, _ in seed.MEMBERS
    }

    assert [position for _, position in seed.CLEARANCE] == [
        positions[seed.CHIEF],
        positions[seed.PRESIDENT],
    ]
    assert positions[seed.MEMBER] is None


def test_the_subject_of_the_honor_roll_episode_is_a_draft():
    assert PAST["Edwin Sorrell"][-1] == "draft"
