"""Every facility write leaves an audit row (owner decision 2026-12-16, FAC2-49).

The router has about sixty write routes. The first test reads them off the
source, so a new one that records nothing fails here the day it is added.
"""

import ast
import json
from decimal import Decimal
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch
from uuid import uuid4

import pytest
from sqlalchemy import select, update

from app.api.v1.endpoints import facilities
from app.models.audit import AuditLog
from app.models.facilities import (
    ComplianceType,
    Facility,
    FacilityCapitalProject,
    FacilityComplianceChecklist,
    FacilityComplianceItem,
    FacilityStatus,
    FacilityType,
    FacilityUtilityAccount,
    UtilityType,
)
from app.models.user import Organization
from app.schemas.facilities import (
    FacilityCapitalProjectUpdate,
    FacilityComplianceItemUpdate,
    FacilityUtilityAccountUpdate,
)
from app.services.facilities_service import FacilitiesService

WRITES = {"post", "put", "patch", "delete"}
AUDITS = {"log_audit_event", "_audit_write"}


def _write_handlers() -> list[ast.AsyncFunctionDef]:
    tree = ast.parse(Path(facilities.__file__).read_text())
    return [
        node
        for node in tree.body
        if isinstance(node, ast.AsyncFunctionDef)
        and any(
            isinstance(d, ast.Call)
            and isinstance(d.func, ast.Attribute)
            and d.func.attr in WRITES
            for d in node.decorator_list
        )
    ]


def _calls(node: ast.AST) -> set[str]:
    return {
        n.func.id
        for n in ast.walk(node)
        if isinstance(n, ast.Call) and isinstance(n.func, ast.Name)
    }


@pytest.mark.unit
def test_every_write_route_records_an_audit_row():
    handlers = _write_handlers()
    assert len(handlers) > 50
    silent = [h.name for h in handlers if not _calls(h) & AUDITS]
    assert silent == []


def _id() -> str:
    return str(uuid4())


@pytest.fixture
async def account(db_session) -> FacilityUtilityAccount:
    org = Organization(id=_id(), name="Dept", slug=f"dept-{uuid4().hex[:8]}")
    db_session.add(org)
    await db_session.flush()
    kind = FacilityType(id=_id(), organization_id=org.id, name="Station")
    state = FacilityStatus(id=_id(), organization_id=org.id, name="Operational")
    db_session.add_all([kind, state])
    await db_session.flush()
    facility = Facility(
        id=_id(),
        organization_id=org.id,
        name="Station 1",
        facility_type_id=kind.id,
        status_id=state.id,
    )
    db_session.add(facility)
    await db_session.flush()
    row = FacilityUtilityAccount(
        id=_id(),
        organization_id=org.id,
        facility_id=facility.id,
        utility_type=UtilityType.ELECTRIC,
        provider_name="Power Co",
        account_number="ACCT-1",
    )
    db_session.add(row)
    await db_session.commit()
    return row


def _user(row) -> SimpleNamespace:
    return SimpleNamespace(
        id=_id(),
        username="chief",
        organization_id=str(row.organization_id),
        positions=[],
    )


@pytest.mark.integration
async def test_an_edit_names_what_changed_and_never_the_values(db_session, account):
    audit = AsyncMock()
    with patch.object(facilities, "log_audit_event", audit):
        await facilities.update_facility_utility_account(
            account.id,
            # The form resends the provider, which has not changed.
            FacilityUtilityAccountUpdate(
                provider_name="Power Co", account_number="ACCT-998877"
            ),
            db=db_session,
            current_user=_user(account),
        )

    kwargs = audit.await_args.kwargs
    assert kwargs["event_type"] == "facilities.utility_account_updated"
    assert kwargs["event_data"]["record_id"] == account.id
    assert kwargs["event_data"]["fields_changed"] == ["account_number"]
    assert "998877" not in json.dumps(kwargs["event_data"])


@pytest.mark.integration
async def test_another_officers_change_is_not_credited_to_this_one(
    db_session, account, monkeypatch
):
    """Both forms resend the provider; only the other officer changed it."""
    update_account = FacilitiesService.update_utility_account

    async def another_saves_right_after(self, *args, **kwargs):
        saved = await update_account(self, *args, **kwargs)
        await db_session.execute(
            update(FacilityUtilityAccount)
            .where(FacilityUtilityAccount.id == account.id)
            .values(provider_name="Other Power")
            .execution_options(synchronize_session=False)
        )
        return saved

    monkeypatch.setattr(
        FacilitiesService, "update_utility_account", another_saves_right_after
    )
    audit = AsyncMock()
    with patch.object(facilities, "log_audit_event", audit):
        await facilities.update_facility_utility_account(
            account.id,
            FacilityUtilityAccountUpdate(
                provider_name="Power Co", account_number="ACCT-2"
            ),
            db=db_session,
            current_user=_user(account),
        )

    changed = audit.await_args.kwargs["event_data"]["fields_changed"]
    assert changed == ["account_number"]


@pytest.mark.integration
async def test_resending_the_same_amounts_and_parent_changes_nothing(
    db_session, account
):
    row = FacilityCapitalProject(
        id=_id(),
        organization_id=account.organization_id,
        facility_id=account.facility_id,
        project_name="Roof",
        estimated_cost=Decimal("10.10"),
    )
    db_session.add(row)
    await db_session.commit()
    await db_session.refresh(row)

    audit = AsyncMock()
    with patch.object(facilities, "log_audit_event", audit):
        await facilities.update_facility_capital_project(
            row.id,
            FacilityCapitalProjectUpdate(
                facility_id=account.facility_id,
                project_name="Roof and gutters",
                estimated_cost="10.1",
            ),
            db=db_session,
            current_user=_user(account),
        )

    changed = audit.await_args.kwargs["event_data"]["fields_changed"]
    assert changed == ["project_name"]


@pytest.mark.integration
async def test_a_moved_checklist_item_names_its_order(db_session, account):
    checklist = FacilityComplianceChecklist(
        id=_id(),
        organization_id=account.organization_id,
        facility_id=account.facility_id,
        compliance_type=ComplianceType.FIRE_CODE,
        checklist_name="NFPA 1500",
    )
    db_session.add(checklist)
    await db_session.flush()
    item = FacilityComplianceItem(
        id=_id(),
        organization_id=account.organization_id,
        checklist_id=checklist.id,
        description="Exits are clear",
        item_number=1,
    )
    db_session.add(item)
    await db_session.commit()

    audit = AsyncMock()
    with patch.object(facilities, "log_audit_event", audit):
        await facilities.update_facility_compliance_item(
            item.id,
            FacilityComplianceItemUpdate(description="Exits are clear", sort_order=2),
            db=db_session,
            current_user=_user(account),
        )

    assert audit.await_args.kwargs["event_data"]["fields_changed"] == ["item_number"]


@pytest.mark.integration
class TestADeleteAndItsRecordAreSavedTogether:
    async def test_the_row_goes_and_the_record_stays(self, db_session, account):
        await facilities.delete_facility_utility_account(
            account.id, db=db_session, current_user=_user(account)
        )
        # Anything the endpoint had left uncommitted would be undone here.
        await db_session.rollback()

        model = FacilityUtilityAccount
        assert await db_session.scalar(select(model).where(model.id == account.id)) is (
            None
        )
        rows = await db_session.scalars(
            select(AuditLog).where(
                AuditLog.event_type == "facilities.utility_account_deleted"
            )
        )
        assert account.id in [r.event_data["record_id"] for r in rows]

    async def test_a_delete_that_was_not_recorded_is_not_saved(
        self, db_session, account
    ):
        account_id = account.id
        with (
            patch.object(
                facilities, "log_audit_event", AsyncMock(side_effect=RuntimeError)
            ),
            pytest.raises(RuntimeError),
        ):
            await facilities.delete_facility_utility_account(
                account_id, db=db_session, current_user=_user(account)
            )
        await db_session.rollback()

        model = FacilityUtilityAccount
        assert await db_session.scalar(select(model.id).where(model.id == account_id))
