"""What each reason for being not cleared to staff stops, as a department chose.

The settings are free-form JSON underneath, so a value nobody could have meant
keeps the default instead of opening or closing something (CLAUDE.md #19).
"""

import pytest
from pydantic import ValidationError

from app.schemas.organization import ClearanceSettings
from app.services.clearance_policy import (
    CHOICES,
    ClearanceActivity,
    ClearancePolicy,
    ClearanceReason,
)

pytestmark = pytest.mark.unit

A, R = ClearanceActivity, ClearanceReason


def _stops(policy: ClearancePolicy) -> set:
    return {(r, a) for r in R for a in A if policy.stops([r], a)}


DEFAULTS = {
    (R.ON_LEAVE, A.SHIFT_SIGNUP),
    (R.OUT_OF_COMPLIANCE, A.TRAINING_SEATS),
    (R.OFFICER_DECISION, A.TRAINING_SEATS),
}


@pytest.mark.parametrize(
    "stored",
    [
        None,
        {},
        {"clearance": "yes"},
        {"clearance": {"stops": []}},
        {"clearance": {"stops": {"on_leave": True}}},
        {"clearance": {"stops": {"on_leave": {"events": "true", "shift_signup": 0}}}},
        {"clearance": {"stops": {"retired": {"events": True}}}},
    ],
)
def test_anything_but_a_real_choice_keeps_the_defaults(stored):
    assert _stops(ClearancePolicy.from_settings(stored)) == DEFAULTS


def test_a_choice_changes_only_its_own_reason():
    policy = ClearancePolicy.from_settings(
        {
            "clearance": {
                "stops": {
                    "out_of_compliance": {"events": True, "training_seats": False},
                    "on_leave": {"shift_signup": False},
                }
            }
        }
    )
    assert _stops(policy) == {
        (R.OUT_OF_COMPLIANCE, A.EVENTS),
        (R.OFFICER_DECISION, A.TRAINING_SEATS),
    }
    # Of several reasons, one is enough.
    assert policy.stops([R.IN_TRAINING, R.OUT_OF_COMPLIANCE], A.EVENTS)


def test_what_is_sent_is_what_is_read_back():
    stored = ClearanceSettings.model_validate(
        {"stops": {"in_training": {"store_orders": True}}}
    ).model_dump(mode="json")
    policy = ClearancePolicy.from_settings({"clearance": stored})
    assert _stops(policy) == DEFAULTS | {(R.IN_TRAINING, A.STORE_ORDERS)}
    assert ClearanceSettings(stops=policy.as_stops()).stops == policy.as_stops()
    assert {r: set(c) for r, c in policy.as_stops().items()} == {
        r: set(c) for r, c in CHOICES.items()
    }


@pytest.mark.parametrize(
    "stops",
    [
        {"on_leave": {"training_seats": True}},
        {"in_training": {"shift_signup": True}},
        {"in_training": {"crew_seats": False}},
        {"retired": {"events": True}},
    ],
)
def test_a_choice_nothing_reads_is_refused(stops):
    with pytest.raises(ValidationError):
        ClearanceSettings.model_validate({"stops": stops})
