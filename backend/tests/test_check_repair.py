"""Opening a repair (a maintenance record) from a failed equipment check."""

import uuid
from datetime import datetime, timedelta, timezone
from unittest.mock import AsyncMock, patch

import pytest
from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies import get_current_user
from app.api.v1.endpoints import apparatus as apparatus_endpoint
from app.api.v1.endpoints import equipment_check as endpoint
from app.core.config import settings as app_settings
from app.core.database import get_db
from app.models.apparatus import (
    Apparatus,
    ApparatusMaintenance,
    ApparatusMaintenanceType,
    ApparatusStatus,
    ApparatusType,
    EquipmentCheckTemplate,
)
from app.models.notification import NotificationLog
from app.models.training import (
    BasicApparatus,
    Shift,
    ShiftEquipmentCheck,
    ShiftEquipmentCheckItem,
)
from app.models.user import Organization, User
from app.services.email_service import EmailService
from app.services.equipment_check_service import EquipmentCheckService
from app.services.organization_service import OrganizationService
from tests.test_finance_budget_owners import _position, _user

pytestmark = pytest.mark.integration


# A fixed instant: nothing here needs a recent check, and a single-digit day
# is what tells "Dec 5" from a zero-padded "Dec 05". 15:00 UTC is the same
# calendar day in America/Chicago.
CHECKED_AT = datetime(2026, 12, 5, 15, 0, tzinfo=timezone.utc)


def _uid() -> str:
    return str(uuid.uuid4())


class Dept:
    """A department with one rig, a repair type and a failed check on the rig."""

    def __init__(self, db: AsyncSession):
        self.db = db

    async def build(self, settings: dict | None = None) -> "Dept":
        self.org_id = _uid()
        self.db.add(
            Organization(
                id=self.org_id,
                name="Repair FD",
                slug=f"repair-{self.org_id[:8]}",
                timezone="America/Chicago",
                settings=settings or {},
            )
        )
        await self.db.flush()
        apparatus_type = ApparatusType(
            id=_uid(), organization_id=self.org_id, name="Engine", code="ENG"
        )
        status = ApparatusStatus(
            id=_uid(),
            organization_id=self.org_id,
            name="In Service",
            code=f"S{_uid()[:8]}",
            is_available=True,
        )
        self.db.add_all([apparatus_type, status])
        await self.db.flush()
        self.rig = Apparatus(
            id=_uid(),
            organization_id=self.org_id,
            unit_number="E1",
            apparatus_type_id=apparatus_type.id,
            status_id=status.id,
        )
        self.repair_type = self.maintenance_type("Repair")
        self.other_type = self.maintenance_type("Body work")
        self.template = EquipmentCheckTemplate(
            id=_uid(),
            organization_id=self.org_id,
            name="Engine Daily",
            check_timing="start_of_shift",
            is_active=True,
            sort_order=0,
        )
        self.db.add_all([self.rig, self.template])
        await self.db.flush()
        mechanic = await _position(
            self.db, self.org_id, "Mechanic", ["apparatus.maintenance"]
        )
        self.mechanic = await _user(self.db, self.org_id, "mechanic", [mechanic])
        self.member = await _user(self.db, self.org_id, "member", [])
        await self.db.commit()
        return self

    def maintenance_type(
        self, name: str, org_id: str | None = ""
    ) -> ApparatusMaintenanceType:
        row = ApparatusMaintenanceType(
            id=_uid(),
            organization_id=self.org_id if org_id == "" else org_id,
            name=name,
            code=f"M{_uid()[:8]}",
        )
        self.db.add(row)
        return row

    async def check(self, statuses, apparatus_id: str | None = None) -> str:
        check = ShiftEquipmentCheck(
            id=_uid(),
            organization_id=self.org_id,
            template_id=self.template.id,
            apparatus_id=apparatus_id or self.rig.id,
            checked_by=self.member.id,
            checked_at=CHECKED_AT,
            check_timing="start_of_shift",
            check_context="standalone",
            overall_status=(
                "fail" if any(s != "pass" for _n, s in statuses) else "pass"
            ),
            total_items=len(statuses),
            completed_items=len(statuses),
            failed_items=sum(1 for _n, s in statuses if s != "pass"),
        )
        self.db.add(check)
        await self.db.flush()
        for name, item_status in statuses:
            self.db.add(
                ShiftEquipmentCheckItem(
                    id=_uid(),
                    check_id=check.id,
                    compartment_name="Cab",
                    item_name=name,
                    status=item_status,
                )
            )
        await self.db.commit()
        return check.id

    async def set_repair_type(self, type_id: str | None) -> None:
        org = await self.db.get(Organization, self.org_id)
        org.settings = {
            "equipment_check_alerts": {"repair_maintenance_type_id": type_id}
        }
        await self.db.commit()

    async def records(self, check_id: str) -> list[ApparatusMaintenance]:
        rows = await self.db.scalars(
            select(ApparatusMaintenance).where(
                ApparatusMaintenance.equipment_check_id == check_id
            )
        )
        return list(rows.all())

    async def post(self, actor: User, check_id: str, body: dict | None = None):
        await self.db.refresh(actor, ["positions"])
        app = FastAPI()
        app.include_router(endpoint.router, prefix="/equipment-checks")
        app.dependency_overrides[get_current_user] = lambda: actor
        app.dependency_overrides[get_db] = lambda: self.db
        async with AsyncClient(
            transport=ASGITransport(app=app), base_url="http://test"
        ) as client:
            return await client.post(
                f"/equipment-checks/checks/{check_id}/repair", json=body or {}
            )


@pytest.fixture
async def dept(db_session: AsyncSession) -> Dept:
    built = await Dept(db_session).build()
    await built.set_repair_type(built.repair_type.id)
    return built


FAILED = [("Headlight", "fail"), ("Radio", "pass"), ("Pump panel", "out_of_service")]


class TestOpenRepair:
    async def test_opens_repair_listing_failed_items(self, dept):
        check_id = await dept.check(FAILED)

        response = await dept.post(dept.mechanic, check_id)

        assert response.status_code == 201, response.text
        body = response.json()
        assert body["created"] is True
        assert body["apparatusId"] == dept.rig.id
        [record] = await dept.records(check_id)
        assert body["maintenanceId"] == record.id
        assert record.organization_id == dept.org_id
        assert record.apparatus_id == dept.rig.id
        assert record.maintenance_type_id == dept.repair_type.id
        assert record.is_completed is False
        assert record.created_by == dept.mechanic.id
        day = "Dec 5, 2026"
        assert record.description == (
            f"Found on the Engine Daily check, {day}:\n"
            "- Headlight\n"
            "- Pump panel (out of service)"
        )

    async def test_second_request_returns_the_same_repair(self, dept):
        check_id = await dept.check(FAILED)

        first = (await dept.post(dept.mechanic, check_id)).json()
        second = await dept.post(dept.mechanic, check_id)

        assert second.status_code == 200, second.text
        assert second.json()["maintenanceId"] == first["maintenanceId"]
        assert second.json()["created"] is False
        assert len(await dept.records(check_id)) == 1

        # A completed repair is no longer open: the next tap opens a new one.
        record = await dept.db.get(ApparatusMaintenance, first["maintenanceId"])
        record.is_completed = True
        await dept.db.commit()
        third = (await dept.post(dept.mechanic, check_id)).json()

        assert third["created"] is True
        assert third["maintenanceId"] != first["maintenanceId"]
        assert len(await dept.records(check_id)) == 2

    async def test_body_type_overrides_setting(self, dept):
        check_id = await dept.check(FAILED)

        response = await dept.post(
            dept.mechanic, check_id, {"maintenanceTypeId": dept.other_type.id}
        )

        assert response.status_code == 201, response.text
        [record] = await dept.records(check_id)
        assert record.maintenance_type_id == dept.other_type.id

    async def test_a_system_type_is_accepted(self, dept):
        system = dept.maintenance_type("System repair", org_id=None)
        await dept.db.commit()
        check_id = await dept.check(FAILED)

        response = await dept.post(
            dept.mechanic, check_id, {"maintenanceTypeId": system.id}
        )

        assert response.status_code == 201, response.text
        [record] = await dept.records(check_id)
        assert record.maintenance_type_id == system.id

    async def test_no_type_anywhere_is_400(self, dept):
        await dept.set_repair_type(None)
        check_id = await dept.check(FAILED)

        response = await dept.post(dept.mechanic, check_id)

        assert response.status_code == 400
        assert response.json()["detail"] == "Choose a repair type."
        assert await dept.records(check_id) == []

    async def test_a_deleted_default_type_asks_for_one(self, dept):
        # The setting still names a type that has since been deleted. Refusing
        # it as unavailable would answer every tap the same way and never
        # open the picker.
        await dept.set_repair_type(_uid())
        check_id = await dept.check(FAILED)

        response = await dept.post(dept.mechanic, check_id)

        assert response.status_code == 400
        assert response.json()["detail"] == "Choose a repair type."
        assert await dept.records(check_id) == []

    async def test_a_picked_type_still_overrides_a_deleted_default(self, dept):
        await dept.set_repair_type(_uid())
        check_id = await dept.check(FAILED)

        response = await dept.post(
            dept.mechanic, check_id, {"maintenanceTypeId": dept.other_type.id}
        )

        assert response.status_code == 201, response.text
        [record] = await dept.records(check_id)
        assert record.maintenance_type_id == dept.other_type.id

    async def test_passing_check_is_400(self, dept):
        check_id = await dept.check([("Radio", "pass")])

        response = await dept.post(dept.mechanic, check_id)

        assert response.status_code == 400
        assert response.json()["detail"] == "This check found nothing to repair."
        assert await dept.records(check_id) == []

    async def test_basic_apparatus_check_is_400(self, dept):
        basic = BasicApparatus(
            id=_uid(), organization_id=dept.org_id, unit_number="B1", name="Brush 1"
        )
        dept.db.add(basic)
        await dept.db.commit()
        check_id = await dept.check(FAILED, apparatus_id=basic.id)

        response = await dept.post(dept.mechanic, check_id)

        assert response.status_code == 400
        assert response.json()["detail"] == (
            "Repairs are recorded on apparatus in the Apparatus module."
        )
        assert await dept.records(check_id) == []

    async def test_other_org_check_is_404(self, dept, db_session):
        other = await Dept(db_session).build()
        await other.set_repair_type(other.repair_type.id)
        check_id = await other.check(FAILED)

        response = await dept.post(dept.mechanic, check_id)

        assert response.status_code == 404
        assert await dept.records(check_id) == []

    async def test_other_org_type_is_400(self, dept, db_session):
        other = await Dept(db_session).build()
        check_id = await dept.check(FAILED)

        response = await dept.post(
            dept.mechanic, check_id, {"maintenanceTypeId": other.repair_type.id}
        )

        assert response.status_code == 400
        assert response.json()["detail"] == "That maintenance type is not available."
        assert await dept.records(check_id) == []

    async def test_member_without_permission_is_403(self, dept):
        check_id = await dept.check(FAILED)

        response = await dept.post(dept.member, check_id)

        assert response.status_code == 403
        assert await dept.records(check_id) == []

    @pytest.mark.parametrize("permission", ["apparatus.edit", "apparatus.manage"])
    async def test_edit_and_manage_may_open_a_repair(self, dept, permission):
        position = await _position(dept.db, dept.org_id, "Fleet", [permission])
        actor = await _user(dept.db, dept.org_id, "fleet", [position])
        check_id = await dept.check(FAILED)

        response = await dept.post(actor, check_id)

        assert response.status_code == 201, response.text

    async def test_opening_a_repair_is_audited_by_id(self, dept):
        from app.models.audit import AuditLog

        check_id = await dept.check(FAILED)

        body = (await dept.post(dept.mechanic, check_id)).json()

        entries = (
            await dept.db.scalars(
                select(AuditLog).where(
                    AuditLog.event_type == "apparatus.repair_opened_from_check",
                    AuditLog.user_id == dept.mechanic.id,
                )
            )
        ).all()
        assert [e.event_data for e in entries] == [
            {
                "check_id": check_id,
                "maintenance_id": body["maintenanceId"],
                "apparatus_id": dept.rig.id,
                "maintenance_type_id": dept.repair_type.id,
            }
        ]


class TestOneTransaction:
    async def test_a_failed_audit_write_leaves_no_repair(self, dept):
        check_id = await dept.check(FAILED)

        with patch.object(
            endpoint, "log_audit_event", AsyncMock(side_effect=RuntimeError("lost"))
        ):
            with pytest.raises(RuntimeError):
                await dept.post(dept.mechanic, check_id)
        await dept.db.rollback()

        assert await dept.records(check_id) == []


FINDINGS_LINE = "Open a repair or take the rig out of service from its Findings tab."


class TestTheFailureAlert:
    async def _alert(self, dept, apparatus_id, *, standalone: bool = False):
        org = await dept.db.get(Organization, dept.org_id)
        org.settings = {"equipment_check_alerts": {"send_email": True}}
        captain_position = await _position(dept.db, dept.org_id, "Captain", [])
        captain = await _user(dept.db, dept.org_id, "captain", [captain_position])
        if standalone:
            # Its recipients come from the configured positions, as there is
            # no shift officer.
            slug = await dept.db.scalar(
                text("SELECT slug FROM positions WHERE id = :id"),
                {"id": captain_position},
            )
            org.settings = {
                "equipment_check_alerts": {"send_email": True, "notify_roles": [slug]}
            }
            shift = EquipmentCheckService._alert_context(
                None, apparatus_id, CHECKED_AT.date()
            )
        else:
            shift = Shift(
                id=_uid(),
                organization_id=dept.org_id,
                shift_date=CHECKED_AT.date(),
                start_time=CHECKED_AT,
                end_time=CHECKED_AT + timedelta(hours=12),
                apparatus_id=apparatus_id,
                shift_officer_id=captain.id,
            )
            dept.db.add(shift)
        await dept.db.flush()

        with patch.object(
            EmailService, "send_email", AsyncMock(return_value=(1, 0))
        ) as send:
            await EquipmentCheckService(dept.db)._send_check_failure_notification(
                organization_id=dept.org_id,
                shift=shift,
                checked_by=dept.member.id,
                template_id=dept.template.id,
                failed_count=1,
                total_count=3,
                warning_items=[{"name": "Headlight"}],
            )

        [alert] = (
            await dept.db.scalars(
                select(NotificationLog).where(
                    NotificationLog.organization_id == dept.org_id,
                    NotificationLog.category == "equipment_check",
                )
            )
        ).all()
        send.assert_awaited_once()
        return alert, send.await_args.kwargs["html_body"]

    async def test_failure_alert_links_to_findings_tab(self, dept):
        alert, _html = await self._alert(dept, dept.rig.id)

        assert alert.action_url == (
            f"/inventory/checklists/apparatus/{dept.rig.id}?tab=findings"
        )
        assert alert.message.splitlines()[-1] == FINDINGS_LINE

    async def test_failure_email_links_to_findings_tab(self, dept):
        _alert, html = await self._alert(dept, dept.rig.id)

        url = (
            f"{app_settings.FRONTEND_URL}/inventory/checklists/apparatus/"
            f"{dept.rig.id}?tab=findings"
        )
        assert FINDINGS_LINE in html
        assert f'href="{url}"' in html
        assert "Please log in to review" not in html

    async def test_a_basic_apparatus_alert_offers_no_buttons(self, dept):
        basic = BasicApparatus(
            id=_uid(), organization_id=dept.org_id, unit_number="B1", name="Brush 1"
        )
        dept.db.add(basic)
        await dept.db.flush()

        alert, html = await self._alert(dept, basic.id)

        # The Findings tab still lists the check; it has no repair or
        # out-of-service button for a unit outside the Apparatus module.
        assert alert.action_url == (
            f"/inventory/checklists/apparatus/{basic.id}?tab=findings"
        )
        assert FINDINGS_LINE not in alert.message
        assert FINDINGS_LINE not in html
        url = (
            f"{app_settings.FRONTEND_URL}/inventory/checklists/apparatus/"
            f"{basic.id}?tab=findings"
        )
        assert f'href="{url}"' in html

    async def test_a_standalone_check_alert_offers_no_buttons(self, dept):
        alert, html = await self._alert(dept, dept.rig.id, standalone=True)

        # A check run on demand is not in the Findings tab's check log, so the
        # tab has nothing to open a repair from.
        assert alert.action_url == (
            f"/inventory/checklists/apparatus/{dept.rig.id}?tab=findings"
        )
        assert FINDINGS_LINE not in alert.message
        assert FINDINGS_LINE not in html
        url = (
            f"{app_settings.FRONTEND_URL}/inventory/checklists/apparatus/"
            f"{dept.rig.id}?tab=findings"
        )
        assert f'href="{url}"' in html

    async def test_a_check_on_no_rig_keeps_the_log_link(self, dept):
        alert, html = await self._alert(dept, None)

        assert alert.action_url == "/inventory/checklists/log"
        assert FINDINGS_LINE not in alert.message
        assert FINDINGS_LINE not in html
        assert "Please log in to review the failed items" in html


class TestTheRepairTypeSetting:
    async def _save(self, dept, type_id):
        return await OrganizationService(dept.db).update_organization_settings(
            dept.org_id,
            {"equipment_check_alerts": {"repair_maintenance_type_id": type_id}},
        )

    async def test_repair_type_setting_rejects_foreign_type(self, dept, db_session):
        other = await Dept(db_session).build()

        with pytest.raises(ValueError, match="That maintenance type is not available."):
            await self._save(dept, other.repair_type.id)

    async def test_repair_type_setting_keeps_an_own_or_system_type(self, dept):
        system = dept.maintenance_type("System repair", org_id=None)
        await dept.db.commit()

        for type_id in (dept.other_type.id, system.id):
            saved = await self._save(dept, type_id)
            assert saved.equipment_check_alerts.repair_maintenance_type_id == type_id

    async def test_repair_type_setting_can_be_cleared(self, dept):
        saved = await self._save(dept, None)

        assert saved.equipment_check_alerts.repair_maintenance_type_id is None

    async def test_an_unchanged_stale_type_does_not_block_a_save(self, dept):
        # The scheduling panel sends the whole section back, including a type
        # that may have been deleted since it was chosen.
        stale = _uid()
        org = await dept.db.get(Organization, dept.org_id)
        org.settings = {"equipment_check_alerts": {"repair_maintenance_type_id": stale}}
        await dept.db.commit()

        saved = await OrganizationService(dept.db).update_organization_settings(
            dept.org_id,
            {
                "equipment_check_alerts": {
                    "send_email": True,
                    "repair_maintenance_type_id": stale,
                }
            },
        )

        assert saved.equipment_check_alerts.send_email is True


class TestRepairTypeList:
    """Listing repair types stays an apparatus permission. The scheduling
    notification settings that offer the select save only with settings.manage
    or organization.update_settings, so scheduling.manage gains nothing here.
    """

    async def _list(self, dept: Dept, actor: User):
        await dept.db.refresh(actor, ["positions"])
        app = FastAPI()
        app.include_router(apparatus_endpoint.router, prefix="/apparatus")
        app.dependency_overrides[get_current_user] = lambda: actor
        app.dependency_overrides[get_db] = lambda: dept.db
        async with AsyncClient(
            transport=ASGITransport(app=app), base_url="http://test"
        ) as client:
            return await client.get("/apparatus/maintenance-types")

    async def test_scheduling_manager_alone_may_not_list_maintenance_types(self, dept):
        position = await _position(
            dept.db, dept.org_id, "Scheduler", ["scheduling.manage"]
        )
        actor = await _user(dept.db, dept.org_id, "scheduler", [position])

        response = await self._list(dept, actor)

        assert response.status_code == 403

    async def test_plain_member_may_not_list_maintenance_types(self, dept):
        response = await self._list(dept, dept.member)

        assert response.status_code == 403
