"""Names of only spaces are refused, and a charge decision is a decision."""

import pytest
from pydantic import ValidationError

from app.schemas import inventory as s

pytestmark = pytest.mark.unit

NAMED = [
    (s.EquipmentKitCreate, "name", {"line_items": [{"item_name": "Coat"}]}),
    (s.EquipmentKitUpdate, "name", {}),
    (s.ItemVariantGroupCreate, "name", {}),
    (s.ItemVariantGroupUpdate, "name", {}),
    (s.StorageAreaCreate, "name", {"storage_type": "shelf"}),
    (s.StorageAreaUpdate, "name", {}),
    (s.EquipmentRequestCreate, "item_name", {"requested_duration": "ongoing"}),
    (s.ReorderRequestCreate, "item_name", {"quantity_requested": 1}),
    (s.ReorderRequestUpdate, "item_name", {}),
]


@pytest.mark.parametrize(("schema", "field", "rest"), NAMED)
def test_a_name_of_only_spaces_is_refused(schema, field, rest):
    with pytest.raises(ValidationError) as refused:
        schema(**{field: "   ", **rest})
    assert [e["loc"] for e in refused.value.errors()] == [(field,)]


@pytest.mark.parametrize(("schema", "field", "rest"), NAMED)
def test_a_real_name_is_stored_trimmed(schema, field, rest):
    assert getattr(schema(**{field: " Turnout kit ", **rest}), field) == "Turnout kit"


@pytest.mark.parametrize("status", ["none", "pending"])
def test_a_charge_cannot_be_decided_as_undecided(status):
    with pytest.raises(ValidationError):
        s.IssuanceChargeRequest(charge_status=status)


@pytest.mark.parametrize("status", ["charged", "waived"])
def test_the_two_charge_decisions_are_accepted(status):
    data = s.IssuanceChargeRequest(charge_status=status, charge_amount="5.00")
    assert data.charge_status == status
