"""The address key CRR repeat visits match on (owner decision, 2026-11-29)."""

import pytest

from app.utils.address_match import address_key, normalize_street, zip5

pytestmark = pytest.mark.unit


@pytest.mark.parametrize(
    ("typed", "other"),
    [
        ("12 Oak Street", "12 oak st"),
        ("12 Oak St.", "12  OAK   ST"),
        ("400 North Main Avenue", "400 N Main Ave"),
        ("9 Pine Rd, Apt 2", "9 Pine Road #2"),
        ("9 Pine Rd Unit 2", "9 Pine Rd Suite 2"),
        ("9 Pine Rd Apt #2", "9 Pine Rd Apartment 2"),
    ],
)
def test_the_same_home_typed_two_ways_matches(typed, other):
    assert normalize_street(typed) == normalize_street(other)


@pytest.mark.parametrize(
    ("typed", "other"),
    [
        ("12 Oak St", "14 Oak St"),
        ("12 Oak St", "12 Oak Ave"),
        ("9 Pine Rd Apt 2", "9 Pine Rd Apt 3"),
        ("12 N Oak St", "12 S Oak St"),
    ],
)
def test_a_different_home_does_not(typed, other):
    assert normalize_street(typed) != normalize_street(other)


def test_nothing_typed_has_no_key():
    assert normalize_street(None) is None
    assert normalize_street("  ,. ") is None


def test_a_key_needs_both_a_street_and_a_five_digit_zip():
    assert address_key("12 Oak St", "22046-1234") == ("22046", "12 oak st")
    assert address_key("12 Oak St", None) is None
    assert address_key("12 Oak St", "220") is None
    assert address_key(None, "22046") is None
    assert zip5(" 22046 ") == "22046"
