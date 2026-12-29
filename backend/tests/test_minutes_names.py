"""Reading a roll pasted from meeting minutes: only a certain name is matched."""

import pytest

from app.utils.minutes_names import MAX_NAMES, NamedMember, match_names
from tests.cpu_time_support import cpu_time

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
    NamedMember("alex", "Alex", "López", middle="Marie"),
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
        ("Alex M. Lopez", "alex"),
        ("Lopez, Alex Marie", "alex"),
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
        # A word nothing on the roster explains may be half of a surname, or
        # somebody else's middle name.
        ("Alex García López", ["alex"]),
        ("Alex B. Lopez", ["alex"]),
        ("John Quincy Adams", ["john"]),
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


def test_a_partial_name_does_not_swallow_the_next_one():
    """ "J. Adams, Tom Baker" is two people, whoever else is on the roster:
    joined up it would read as Tom Adams."""
    members = [
        NamedMember("john", "John", "Adams"),
        NamedMember("tomadams", "Tom", "Adams"),
        NamedMember("tom", "Tom", "Baker"),
    ]
    for text, second in (
        ("J. Adams, Tom Baker", ("tom", [])),
        ("Adams, Tom Baker", ("tom", [])),
        ("J. Adams, T. Baker", (None, ["tom"])),
    ):
        first, last = match_names(text, members)
        assert first.user_id is None
        assert "john" in first.candidate_ids
        assert (last.user_id, last.candidate_ids) == second


def test_a_middle_name_does_not_rule_out_a_member_with_none_on_file():
    members = [
        NamedMember("michael", "John", "Smith", middle="Michael"),
        NamedMember("blank", "John", "Smith"),
        NamedMember("paul", "John", "Smith", middle="Paul"),
    ]
    (match,) = match_names("John Michael Smith", members)
    assert (match.user_id, sorted(match.candidate_ids)) == (None, ["blank", "michael"])
    # A different middle name on file does rule its member out.
    (match,) = match_names("John Michael Smith", [members[0], members[2]])
    assert match.user_id == "michael"


def test_an_unsure_fit_does_not_hide_a_shortened_first_name():
    members = [
        NamedMember("lopez", "John", "Lopez"),
        NamedMember("garcia", "Johnathan", "Garcia Lopez"),
    ]
    (match,) = match_names("John Garcia Lopez", members)
    assert (match.user_id, sorted(match.candidate_ids)) == (None, ["garcia", "lopez"])


def test_last_first_that_also_reads_as_another_member_is_a_question():
    members = [
        NamedMember("full", "Mary Jane", "Smith"),
        NamedMember("other", "Mary", "Jane"),
    ]
    (match,) = match_names("Smith, Mary Jane", members)
    assert (match.user_id, sorted(match.candidate_ids)) == (None, ["full", "other"])


def test_a_heading_alone_names_nobody():
    assert _read("Members present:\n\n") == []


def test_a_long_paste_is_bounded():
    text = "\n".join(f"Person{i} Nobody{i}" for i in range(MAX_NAMES + 50))
    assert len(match_names(text, MEMBERS)) <= MAX_NAMES


def test_one_long_entry_is_not_read_as_a_name():
    """Text with no line breaks is not a roll, and trying every way to split
    it into a first and last name would hold up the server."""
    roster = [NamedMember(str(i), f"First{i}", f"Last{i}") for i in range(500)]
    with cpu_time() as taken:
        (match,) = match_names("ab " * 6_000, roster)
    assert (match.user_id, match.candidate_ids) == (None, [])
    assert taken.seconds < 2


def test_many_short_entries_are_read_quickly():
    roster = [NamedMember(str(i), f"First{i}", f"Last{i}") for i in range(2_000)]
    text = "\n".join(f"a{i:x} b" for i in range(2_800))
    with cpu_time() as taken:
        matches = match_names(text, roster)
    assert len(matches) == MAX_NAMES
    assert taken.seconds < 2
