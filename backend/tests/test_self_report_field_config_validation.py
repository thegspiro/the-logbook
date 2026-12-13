"""``PUT /training/submissions/config`` types each ``field_config`` entry.

``field_config`` was an untyped ``dict``, so any value was stored as sent.
``attachment_required`` reads ``field_config["attachments"]["required"]`` for
truthiness, so ``"no"`` was stored and then enforced as required; a non-dict
entry, or a label of any length, was stored too. ``FieldConfig`` described the
shape all along and nothing used it.
"""

import pytest
from pydantic import ValidationError

from app.schemas.training_submission import SelfReportConfigUpdate

pytestmark = pytest.mark.unit


def test_a_full_entry_round_trips():
    update = SelfReportConfigUpdate(
        field_config={
            "attachments": {
                "visible": True,
                "required": True,
                "label": "Supporting Documents",
            }
        }
    )

    assert update.model_dump(exclude_unset=True) == {
        "field_config": {
            "attachments": {
                "visible": True,
                "required": True,
                "label": "Supporting Documents",
            }
        }
    }


def test_a_partial_entry_stores_only_what_was_sent():
    update = SelfReportConfigUpdate(field_config={"attachments": {"required": False}})

    assert update.model_dump(exclude_unset=True) == {
        "field_config": {"attachments": {"required": False}}
    }


@pytest.mark.parametrize(
    "entry",
    [
        {"required": "maybe"},
        {"visible": []},
        "required",
        {"label": "x" * 256},
    ],
)
def test_a_malformed_entry_is_refused(entry):
    with pytest.raises(ValidationError):
        SelfReportConfigUpdate(field_config={"attachments": entry})


def test_leaving_field_config_out_leaves_it_alone():
    assert "field_config" not in SelfReportConfigUpdate().model_dump(exclude_unset=True)
