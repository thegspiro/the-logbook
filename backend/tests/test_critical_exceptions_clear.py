"""When a failure leaves the dashboard's Critical exceptions.

Owner decision 2026-12-23: a failed check leaves once a later check of the same
unit and checklist passes, and a failed notification leaves after 30 days. Each
figure links to a list, and the list has to hold exactly what was counted.
"""

import uuid
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from typing import Any
from unittest.mock import AsyncMock, patch

import pytest

from app.api.v1.endpoints.dashboard import get_operations_dashboard
from app.api.v1.endpoints.equipment_check import get_check_log
from app.models.notification import NotificationLog
from app.schemas.equipment_check import CheckLogResponse
from app.services.equipment_readiness_service import EquipmentReadinessService
from app.services.notifications_service import NotificationsService
from tests.clock_support import reread_each_test
from tests.test_apparatus_deficiency_flag import _check, _checklist, _shift
from tests.test_apparatus_operator_current_member import _apparatus, _org

pytestmark = [pytest.mark.integration]


def _clock() -> dict[str, Any]:
    return {"NOW": datetime.now(timezone.utc)}


(NOW,) = _clock().values()
_reread_clock = reread_each_test(__name__, _clock)


async def _card(db_session, org, module, permission, key):
    user = SimpleNamespace(id="chief", organization_id=org.id)
    with (
        patch(
            "app.api.v1.endpoints.dashboard.OrganizationService.get_enabled_modules",
            new=AsyncMock(return_value=SimpleNamespace(enabled_modules=[module])),
        ),
        patch(
            "app.api.v1.endpoints.dashboard.user_has_permission",
            side_effect=lambda _user, asked: asked == permission,
        ),
    ):
        response = await get_operations_dashboard(db_session, user)
    items = {i.key: i for s in response.sections for i in s.items}
    return items[key]


async def _checks_card(db_session, org):
    return await _card(
        db_session, org, "inventory", "inventory.check_manage", "equipment_checks"
    )


async def _listed(db_session, org, **kwargs):
    payload = await EquipmentReadinessService(db_session).get_unresolved_checks(
        org.id, **kwargs
    )
    return CheckLogResponse.model_validate(payload).entries


class TestFailedChecks:
    async def _setup(self, db_session):
        org = await _org(db_session)
        truck = await _apparatus(db_session, org)
        return org, truck, await _checklist(db_session, org, "Driver")

    async def _expect(self, db_session, org, count):
        card = await _checks_card(db_session, org)
        assert card.count == count
        assert len(await _listed(db_session, org)) == count
        return card

    async def test_a_later_pass_clears_it(self, db_session):
        org, truck, driver = await self._setup(db_session)
        await _check(db_session, org, truck, driver, "fail", hours_ago=30)
        await self._expect(db_session, org, 1)
        await _check(db_session, org, truck, driver, "pass", hours_ago=2)
        card = await self._expect(db_session, org, 0)
        assert card.severity == "ok"

    async def test_an_earlier_pass_does_not(self, db_session):
        org, truck, driver = await self._setup(db_session)
        await _check(db_session, org, truck, driver, "pass", hours_ago=60)
        await _check(db_session, org, truck, driver, "fail", hours_ago=30)
        await self._expect(db_session, org, 1)

    async def test_another_checklist_or_unit_passing_does_not(self, db_session):
        org, truck, driver = await self._setup(db_session)
        other = await _apparatus(db_session, org)
        ems = await _checklist(db_session, org, "EMS")
        await _check(db_session, org, truck, driver, "fail", hours_ago=30)
        await _check(db_session, org, truck, ems, "pass", hours_ago=2)
        await _check(db_session, org, other, driver, "pass", hours_ago=2)
        await self._expect(db_session, org, 1)

    async def test_an_unfinished_check_neither_clears_nor_stays_after_a_pass(
        self, db_session
    ):
        org, truck, driver = await self._setup(db_session)
        await _check(db_session, org, truck, driver, "fail", hours_ago=30)
        await _check(
            db_session, org, truck, driver, "pass", hours_ago=9, overall="incomplete"
        )
        await self._expect(db_session, org, 2)
        await _check(db_session, org, truck, driver, "pass", hours_ago=2)
        await self._expect(db_session, org, 0)

    async def test_an_old_unfixed_fault_stays_and_is_listed(self, db_session):
        """Older than any window the check log offers."""
        org, truck, driver = await self._setup(db_session)
        shift = await _shift(db_session, org, truck, days_ago=200)
        await _check(
            db_session, org, truck, driver, "fail", hours_ago=200 * 24, shift=shift
        )
        card = await self._expect(db_session, org, 1)
        assert card.oldest_age_days >= 199
        (entry,) = await _listed(db_session, org)
        assert entry.shift_date == shift.shift_date.isoformat()
        assert entry.template_name == "Driver"
        assert entry.unit_label == truck.unit_number
        assert entry.findings == ["Radio"]
        assert entry.status == "failed"

    async def test_shift_checks_are_ordered_by_duty_date(self, db_session):
        """Yesterday's pass filed late says nothing about today's fault."""
        org, truck, driver = await self._setup(db_session)
        yesterday = await _shift(db_session, org, truck, days_ago=1)
        today = await _shift(db_session, org, truck)
        await _check(db_session, org, truck, driver, "fail", hours_ago=3, shift=today)
        await _check(
            db_session, org, truck, driver, "pass", hours_ago=1, shift=yesterday
        )
        await self._expect(db_session, org, 1)

    async def test_the_unit_comes_from_the_shift(self, db_session):
        """A department on the basic apparatus list stores no unit on a check."""
        org, truck, driver = await self._setup(db_session)
        other = await _apparatus(db_session, org)
        unnamed = SimpleNamespace(id=None)
        failed_on = await _shift(db_session, org, truck, days_ago=3)
        passed_on = await _shift(db_session, org, other, days_ago=2)
        await _check(db_session, org, unnamed, driver, "fail", 72, shift=failed_on)
        await _check(db_session, org, unnamed, driver, "pass", 48, shift=passed_on)
        await self._expect(db_session, org, 1)
        fixed_on = await _shift(db_session, org, truck, days_ago=1)
        await _check(db_session, org, unnamed, driver, "pass", 24, shift=fixed_on)
        await self._expect(db_session, org, 0)

    async def test_what_can_never_pass_again_is_not_held(self, db_session):
        org, truck, driver = await self._setup(db_session)
        withdrawn = await _checklist(db_session, org, "Old", is_active=False)
        sold = await _apparatus(db_session, org)
        await _check(db_session, org, truck, withdrawn, "fail", hours_ago=30)
        await _check(db_session, org, sold, driver, "fail", hours_ago=30)
        await self._expect(db_session, org, 1)
        sold.is_archived = True
        await db_session.flush()
        await self._expect(db_session, org, 0)

    async def test_a_checklist_being_edited_still_holds_its_fault(self, db_session):
        org, truck, _ = await self._setup(db_session)
        editing = await _checklist(
            db_session, org, "Editing", is_active=False, published_items={}
        )
        await _check(db_session, org, truck, editing, "fail", hours_ago=30)
        await self._expect(db_session, org, 1)

    async def test_another_departments_check_is_not_counted(self, db_session):
        org, _, _ = await self._setup(db_session)
        theirs, truck, driver = await self._setup(db_session)
        await _check(db_session, theirs, truck, driver, "fail", hours_ago=30)
        await self._expect(db_session, org, 0)

    async def test_the_list_narrows_to_one_unit_and_one_member(self, db_session):
        org, truck, driver = await self._setup(db_session)
        await _check(db_session, org, truck, driver, "fail", hours_ago=30)
        assert len(await _listed(db_session, org, apparatus_id=truck.id)) == 1
        assert await _listed(db_session, org, apparatus_id="elsewhere") == []
        assert await _listed(db_session, org, only_user_id="someone") == []

    @pytest.mark.parametrize(
        ("held", "expected"),
        [("inventory.check_manage", 1), ("inventory.check_submit", 0)],
    )
    async def test_the_card_holder_sees_every_members_checks(
        self, db_session, held, expected
    ):
        org, truck, driver = await self._setup(db_session)
        await _check(db_session, org, truck, driver, "fail", hours_ago=30)
        user = SimpleNamespace(id="officer", organization_id=org.id)
        with patch(
            "app.api.v1.endpoints.equipment_check.user_has_permission",
            side_effect=lambda _user, asked: asked == held,
        ):
            payload = await get_check_log(
                14, apparatus_id=None, unresolved=True, db=db_session, current_user=user
            )
        assert len(payload["entries"]) == expected

    async def test_the_card_links_to_the_unresolved_list(self, db_session):
        org = await _org(db_session)
        card = await _checks_card(db_session, org)
        assert card.href == "/inventory/checklists/log?unresolved=1"


class TestFailedNotifications:
    async def test_a_failure_leaves_after_thirty_days(self, db_session):
        org = await _org(db_session)
        for days, error in ((1, "550 full"), (29, "550 full"), (31, "550"), (1, None)):
            db_session.add(
                NotificationLog(
                    id=str(uuid.uuid4()),
                    organization_id=org.id,
                    channel="email",
                    subject=f"{days} days old",
                    message="Drill",
                    delivered=error is None,
                    error=error,
                    sent_at=NOW - timedelta(days=days),
                )
            )
        await db_session.flush()

        card = await _card(
            db_session,
            org,
            "notifications",
            "notifications.manage",
            "notification_failures",
        )
        assert card.count == 2
        assert card.oldest_age_days in (29, 30)
        assert card.href == "/notifications?status=failed&days=30"

        service = NotificationsService(db_session)
        logs, total, _ = await service.get_logs(org.id, failed_only=True, days=30)
        assert total == 2
        assert {log.subject for log in logs} == {"1 days old", "29 days old"}
        # Older failures stay in the log itself.
        _, every_failure, _ = await service.get_logs(org.id, failed_only=True)
        assert every_failure == 3
