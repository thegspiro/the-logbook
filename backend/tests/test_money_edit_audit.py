"""Hand edits to donations, pledges, grant budget lines and expenditures are
audited with ids, amounts and status (owner decision 2026-12-16, GF2-29), and a
fundraising event's money and campaign with them."""

import json
import uuid

import pytest
from sqlalchemy import select

from app.models.audit import AuditLog
from app.models.grant import Donation, Donor, GrantBudgetItem
from app.services.fundraising_service import FundraisingService
from tests import test_grants_update_endpoints_integration as grants_http
from tests.test_grants_update_endpoints_integration import _KINDS, _Bench, _build

pytestmark = pytest.mark.integration

bench = grants_http.bench

AMOUNT = {
    "budget_item": ("grant_budget_line", "amount_budgeted"),
    "expenditure": ("grant_expenditure", "amount"),
    "donation": ("donation", "amount"),
    "pledge": ("pledge", "pledged_amount"),
}


async def _rows(b: _Bench, record_id: str) -> list[AuditLog]:
    await b.reset()
    rows = await b.db.scalars(
        select(AuditLog)
        .where(AuditLog.event_category == "grants")
        .order_by(AuditLog.id)
    )
    return [r for r in rows if r.event_data.get("record_id") == record_id]


@pytest.mark.parametrize("kind", sorted(AMOUNT))
class TestEachKind:
    async def test_an_edit_keeps_the_old_and_new_amount(self, bench: _Bench, kind: str):
        name, amount = AMOUNT[kind]
        row_id = await bench.make(kind)

        answer = await bench.client.put(
            _KINDS[kind][2].format(id=row_id), json={amount: "42.50"}
        )
        assert answer.status_code == 200, answer.text

        (row,) = await _rows(bench, row_id)
        assert row.event_type == f"{name}_updated"
        assert str(row.user_id) == str(bench.user.id)
        assert amount in row.event_data["fields_changed"]
        assert row.event_data[f"old_{amount}"] == "10.00"
        assert row.event_data[f"new_{amount}"] == "42.50"

    async def test_saving_with_nothing_changed_records_nothing(
        self, bench: _Bench, kind: str
    ):
        _name, amount = AMOUNT[kind]
        row_id = await bench.make(kind)

        answer = await bench.client.put(
            _KINDS[kind][2].format(id=row_id), json={amount: "10.00"}
        )
        assert answer.status_code == 200, answer.text

        assert await _rows(bench, row_id) == []


@pytest.mark.parametrize("kind", ["donation", "pledge"])
async def test_the_campaign_is_named_when_switched_and_not_when_kept(
    bench: _Bench, kind: str
):
    row_id = await bench.make(kind)
    first, second = await bench.make("campaign"), await bench.make("campaign")
    path = _KINDS[kind][2].format(id=row_id)

    for campaign in (first, second, second):
        answer = await bench.client.put(path, json={"campaign_id": campaign})
        assert answer.status_code == 200, answer.text
        await bench.reset()

    rows = await _rows(bench, row_id)
    assert [r.event_data["new_campaign_id"] for r in rows] == [first, second]
    assert rows[1].event_data["old_campaign_id"] == first


async def test_event_money_and_its_campaign_are_recorded(bench: _Bench):
    """An event's money counts toward its campaign, restricted funds included."""
    row_id = await bench.make("fundraising_event")
    campaign = await bench.make("campaign")
    path = _KINDS["fundraising_event"][2].format(id=row_id)

    for body in (
        {"actual_revenue": "900.00", "expenses": "150.00", "campaign_id": campaign},
        {"actual_revenue": "900.00", "name": "Spring gala"},
    ):
        answer = await bench.client.put(path, json=body)
        assert answer.status_code == 200, answer.text
        await bench.reset()

    (row,) = await _rows(bench, row_id)
    assert row.event_type == "fundraising_event_updated"
    assert str(row.user_id) == str(bench.user.id)
    assert row.event_data == {
        "record_id": row_id,
        "campaign_id": campaign,
        "fields_changed": ["actual_revenue", "campaign_id", "expenses"],
        "old_actual_revenue": "0.00",
        "new_actual_revenue": "900.00",
        "old_expenses": "0.00",
        "new_expenses": "150.00",
        "old_campaign_id": None,
        "new_campaign_id": campaign,
    }


async def test_an_expenditure_moved_to_another_budget_line_is_recorded(bench: _Bench):
    row_id = await bench.make("expenditure")
    application_id = await bench.stored("expenditure", row_id, "application_id")
    line = _build(GrantBudgetItem, bench.organization_id, application_id=application_id)
    bench.db.add(line)
    await bench.db.flush()
    line_id = str(line.id)
    await bench.db.commit()
    await bench.reset()

    answer = await bench.client.put(
        _KINDS["expenditure"][2].format(id=row_id), json={"budget_item_id": line_id}
    )
    assert answer.status_code == 200, answer.text

    (row,) = await _rows(bench, row_id)
    assert row.event_data["fields_changed"] == ["budget_item_id"]
    assert row.event_data["new_budget_item_id"] == line_id


# Donations and pledges have no delete route.
@pytest.mark.parametrize("kind", ["budget_item", "expenditure"])
async def test_a_delete_keeps_the_amount(bench: _Bench, kind: str):
    name, amount = AMOUNT[kind]
    row_id = await bench.make(kind)

    answer = await bench.client.delete(_KINDS[kind][2].format(id=row_id))
    assert answer.status_code < 300, answer.text

    (row,) = await _rows(bench, row_id)
    assert row.event_type == f"{name}_deleted"
    assert row.event_data[amount] == "10.00"


async def test_a_free_text_edit_is_named_and_not_quoted(bench: _Bench):
    row_id = await bench.make("donation")

    answer = await bench.client.put(
        f"/grants/donations/{row_id}", json={"notes": "From Pat's estate"}
    )
    assert answer.status_code == 200, answer.text

    (row,) = await _rows(bench, row_id)
    assert row.event_data["fields_changed"] == ["notes"]
    assert "estate" not in json.dumps(row.event_data)


async def test_who_gave_is_never_in_the_row(bench: _Bench):
    donor = Donor(
        id=str(uuid.uuid4()),
        organization_id=bench.organization_id,
        first_name="Pat",
        last_name="Quiet",
    )
    bench.db.add(donor)
    await bench.db.commit()
    donor_id = str(donor.id)
    await bench.reset()

    answer = await bench.client.post(
        "/grants/donations",
        json={
            "donor_id": donor_id,
            "amount": "25.00",
            "donation_date": "2026-01-01",
            "payment_method": "check",
            "is_anonymous": True,
        },
    )
    assert answer.status_code == 201, answer.text

    (row,) = await _rows(bench, answer.json()["id"])
    assert row.event_type == "donation_created"
    assert row.event_data["amount"] == "25.00"
    assert donor_id not in json.dumps(row.event_data)


async def test_a_write_with_no_officer_records_nothing(bench: _Bench):
    """Zeffy's imports use the same service and keep their own rows."""
    row_id = await bench.make("donation")

    await FundraisingService(bench.db).update_donation(
        row_id, bench.organization_id, {"amount": 99}
    )
    await bench.db.commit()

    assert await _rows(bench, row_id) == []
    stored = await bench.db.scalar(select(Donation.amount).where(Donation.id == row_id))
    assert float(stored) == 99
