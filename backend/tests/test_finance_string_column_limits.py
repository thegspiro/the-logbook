"""Finance request strings are held to the width of the column they fill.

A dues payment's method and transaction reference and an export mapping's
QuickBooks account number had no max_length, so an over-long value reached the
database and failed there as a 500 instead of being refused as a 422 the form
can put on its field (forms review F-2; batch 17 took the form's maxLength from
the column width for want of one in the schema).
"""

import pytest
from pydantic import ValidationError

from app.schemas.finance import (
    ApprovalChainStepCreate,
    ApprovalChainStepUpdate,
    CheckRequestCreate,
    CheckRequestUpdate,
    ExpenseLineItemCreate,
    ExportMappingCreate,
    ExportMappingUpdate,
    MemberDuesPayment,
    PurchaseRequestCreate,
    PurchaseRequestUpdate,
)

pytestmark = pytest.mark.unit

_MAPPING = {
    "mapping_type": "expense",
    "internal_category": "Apparatus",
    "qb_account_name": "Vehicles",
}

_STEP = {"name": "Chief", "step_order": 1, "step_type": "approval"}
_PURCHASE = {"fiscal_year_id": "fy", "title": "Hose", "estimated_amount": "10.00"}
_LINE = {
    "description": "Hose",
    "amount": "10.00",
    "date_incurred": "2026-03-01T12:00:00Z",
}
_CHECK = {"fiscal_year_id": "fy", "payee_name": "Supply Co", "amount": "10.00"}

CASES = [
    (MemberDuesPayment, {"amount_paid": "10.00"}, "payment_method", 50),
    (MemberDuesPayment, {"amount_paid": "10.00"}, "transaction_reference", 200),
    (ExportMappingCreate, _MAPPING, "qb_account_number", 50),
    (ExportMappingUpdate, {}, "qb_account_number", 50),
    (ApprovalChainStepCreate, _STEP, "approver_value", 500),
    (ApprovalChainStepUpdate, {}, "approver_value", 500),
    (PurchaseRequestCreate, _PURCHASE, "vendor", 300),
    (PurchaseRequestUpdate, {}, "vendor", 300),
    (ExpenseLineItemCreate, _LINE, "merchant", 300),
    (CheckRequestCreate, _CHECK, "memo", 500),
    (CheckRequestUpdate, {}, "memo", 500),
    (CheckRequestUpdate, {}, "check_number", 50),
]


@pytest.mark.parametrize(("schema", "base", "field", "width"), CASES)
def test_a_value_at_the_column_width_is_accepted(schema, base, field, width):
    model = schema.model_validate({**base, field: "x" * width})
    assert getattr(model, field) == "x" * width


@pytest.mark.parametrize(("schema", "base", "field", "width"), CASES)
def test_a_value_past_the_column_width_is_refused(schema, base, field, width):
    with pytest.raises(ValidationError) as caught:
        schema.model_validate({**base, field: "x" * (width + 1)})
    assert [e["loc"] for e in caught.value.errors()] == [(field,)]
