"""Reading a roll pasted from meeting minutes: only a certain name is matched."""

import pytest

from app.utils.minutes_names import MAX_NAMES, NamedMember, match_names

pytestmark = pytest.mark.unit

MEMBERS = [
    NamedMember("john", "John", "Adams"),
    NamedMember("tom", "Thomas", "Baker", "Tom"),
    NamedMember("rosa", "Rosa", "Van Dyke"),
    NamedMember("mary", "Mary Ann", "Smith"),
    NamedMember("joe1", "Joe", "Smith"),
    NamedMember("jose", "José", "Núñez-Ortiz"),
    NamedMember("pat1", "Pat", "Reed"),
    NamedMember("pat2", "Patricia", "Reed", "Pat"),
    NamedMember("obrien", "Kelly", "O'Brien Jr."),
]


def _read(text):
    return [(m.user_id, sorted(m.candidate_ids)) for m in match_names(text, MEMBERS)]


@pytest.mark.parametrize(
    ("text", "user_id"),
    [
        ("John Adams", "john"),
        ("ADAMS, JOHN", "john"),
        ("1. John Q. Adams", "john"),
        ("- Capt. John Adams (Station 2)", "john"),
        ("John Adams - President", "john"),
        ("Deputy Chief Tom Baker", "tom"),
        ("Thomas Baker", "tom"),
        ("Rosa Van Dyke", "rosa"),
        ("Van Dyke, Rosa", "rosa"),
        ("Mary Ann Smith", "mary"),
        ("Jose Nunez-Ortiz", "jose"),
        ("Kelly O\u2019Brien", "obrien"),
        ("Kelly O'Brien, Jr.", "obrien"),
    ],
)
def test_a_whole_name_matches(text, user_id):
    assert _read(text) == [(user_id, [])]


@pytest.mark.parametrize(
    ("text", "candidates"),
    [
        ("Baker", ["tom"]),
        ("J. Adams", ["john"]),
        ("Adams, J.", ["john"]),
        ("Smith", ["joe1", "mary"]),
        ("Pat Reed", ["pat1", "pat2"]),
        ("Adams John", ["john"]),
        ("Johnny Adams", ["john"]),
        ("Priya Shah", []),
        ("Kevin Baker", []),
    ],
)
def test_anything_less_is_a_question(text, candidates):
    assert _read(text) == [(None, candidates)]


@pytest.mark.parametrize(
    "text",
    [
        "Members present: John Adams, Tom Baker and Rosa Van Dyke",
        "John Adams; Tom Baker\nRosa Van Dyke",
        "Adams, John, Baker, Tom, Van Dyke, Rosa",
        "Adams, John\nBaker, Tom\nVan Dyke, Rosa\n\nJohn Adams",
        "John Adams\tTom Baker\tRosa Van Dyke",
    ],
)
def test_a_list_in_any_shape_names_each_member_once(text):
    assert _read(text) == [("john", []), ("tom", []), ("rosa", [])]


def test_a_list_of_surnames_is_not_read_as_last_first_pairs():
    assert _read("Adams, Baker, Van Dyke") == [
        (None, ["john"]),
        (None, ["tom"]),
        (None, ["rosa"]),
    ]


def test_a_heading_alone_names_nobody():
    assert _read("Members present:\n\n") == []


def test_a_long_paste_is_bounded():
    text = "\n".join(f"Person{i} Nobody{i}" for i in range(MAX_NAMES + 50))
    assert len(match_names(text, MEMBERS)) <= MAX_NAMES
