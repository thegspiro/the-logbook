"""Officer email goes to the people who own the duty, not to the IT wildcard.

Owner decision, 2026-12-15: the IT Manager holds ``"*"`` so nothing is out of
their reach, which put them on every officer alert in the department. Duty
email now counts only a grant held by name, falling back to the wildcard when
nobody else holds the duty; stock alerts go to the Quartermaster and the EMS
Supply Officer.
"""

from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock

import pytest

from app.core.permissions import holds_duty, pick_duty_holders
from app.services import scheduled_tasks

pytestmark = pytest.mark.unit


def _member(name: str, *positions: tuple[str, list[str]]) -> SimpleNamespace:
    return SimpleNamespace(
        name=name,
        email=f"{name}@example.org",
        notification_preferences={},
        roles=[
            SimpleNamespace(slug=slug, permissions=perms) for slug, perms in positions
        ],
        positions=[
            SimpleNamespace(slug=slug, permissions=perms) for slug, perms in positions
        ],
        rank=None,
    )


IT = ("it_manager", ["*"])
CHIEF = ("fire_chief", ["inventory.manage", "training.manage"])
QM = ("quartermaster", ["inventory.manage"])
EMS = ("ems_supply_officer", ["inventory.manage_medical"])


def _grants(member: SimpleNamespace) -> set[str]:
    return {p for role in member.roles for p in role.permissions}


class TestHoldsDuty:
    def test_the_wildcard_alone_is_not_a_duty(self):
        assert holds_duty(["inventory.manage"], {"*"}) is False

    def test_a_named_grant_is(self):
        assert holds_duty(["inventory.manage"], {"*", "inventory.manage"}) is True

    def test_a_module_wildcard_is(self):
        assert holds_duty(["inventory.manage"], {"inventory.*"}) is True

    def test_any_one_of_several_is(self):
        assert holds_duty(
            ["inventory.manage", "inventory.manage_medical"],
            {"inventory.manage_medical"},
        )


class TestPickDutyHolders:
    def test_the_it_manager_is_left_off_when_someone_owns_the_duty(self):
        it, chief = _member("it", IT), _member("chief", CHIEF)
        picked = pick_duty_holders([it, chief], ["inventory.manage"], _grants)
        assert [m.name for m in picked] == ["chief"]

    def test_the_it_manager_is_told_when_nobody_else_owns_it(self):
        it, chief = _member("it", IT), _member("chief", CHIEF)
        picked = pick_duty_holders([it, chief], ["finance.manage"], _grants)
        assert [m.name for m in picked] == ["it"]

    def test_nobody_is_picked_when_nobody_can_do_it(self):
        chief = _member("chief", CHIEF)
        assert pick_duty_holders([chief], ["finance.manage"], _grants) == []

    def test_dependencies_helper_reads_positions_and_rank(self):
        from app.api.dependencies import duty_holders

        it, chief = _member("it", IT), _member("chief", CHIEF)
        assert duty_holders([it, chief], "inventory.manage") == [chief]


def _db_returning(members: list[SimpleNamespace]) -> MagicMock:
    result = MagicMock()
    result.scalars.return_value.all.return_value = members
    db = MagicMock()
    db.execute = AsyncMock(return_value=result)
    return db


def _names(groups: dict) -> dict:
    return {
        tuple(sorted(domains)): sorted(m.name for m in members)
        for domains, members in groups.items()
    }


class TestStockAlertAudiences:
    async def test_the_quartermaster_and_ems_supply_officer_alone(self):
        members = [
            _member("it", IT),
            _member("chief", CHIEF),
            _member("qm", QM),
            _member("ems", EMS),
        ]
        groups = await scheduled_tasks._stock_alert_audiences(
            _db_returning(members), "org1"
        )
        assert _names(groups) == {
            ("gear", "medical"): ["qm"],
            ("medical",): ["ems"],
        }

    async def test_an_ems_supply_officer_alone_does_not_lose_the_gear_alert(self):
        members = [_member("it", IT), _member("chief", CHIEF), _member("ems", EMS)]
        groups = await scheduled_tasks._stock_alert_audiences(
            _db_returning(members), "org1"
        )
        # Nobody in a stock position owns gear, so its owner by grant hears.
        assert _names(groups) == {
            ("gear", "medical"): ["chief"],
            ("medical",): ["ems"],
        }

    async def test_with_nobody_else_the_it_manager_still_hears(self):
        groups = await scheduled_tasks._stock_alert_audiences(
            _db_returning([_member("it", IT)]), "org1"
        )
        assert _names(groups) == {("gear", "medical"): ["it"]}

    async def test_expiring_lots_go_to_the_medical_owners(self):
        members = [_member("it", IT), _member("chief", CHIEF), _member("qm", QM)]
        members.append(_member("ems", EMS))
        owners = await scheduled_tasks._stock_alert_recipients(
            _db_returning(members),
            "org1",
            scheduled_tasks.MEDICAL_STOCK_PERMISSIONS,
        )
        assert sorted(m.name for m in owners) == ["ems", "qm"]

    async def test_it_covering_vacant_gear_does_not_get_medical_alerts(self):
        # No Quartermaster: the IT Manager hears about gear because nobody
        # else owns it, but medical has its own owner.
        members = [_member("it", IT), _member("ems", EMS)]
        groups = await scheduled_tasks._stock_alert_audiences(
            _db_returning(members), "org1"
        )
        assert _names(groups) == {("gear",): ["it"], ("medical",): ["ems"]}


class TestEvaluationNoticeHolders:
    async def test_the_wildcard_holder_is_told_when_the_named_one_is_barred(self):
        from app.services.evaluation_notice_service import EvaluationNoticeService

        alex = _member("alex", ("training_officer", ["evaluations.view_all"]))
        alex.id = "alex"
        jordan = _member("jordan", IT)
        jordan.id = "jordan"
        service = EvaluationNoticeService.__new__(EvaluationNoticeService)
        service._current = AsyncMock(return_value=[alex, jordan])

        picked = await service._holding(
            "org1", "evaluations.view_all", exclude=("alex", "sam")
        )
        assert [m.name for m in picked] == ["jordan"]
        assert [
            m.name for m in await service._holding("org1", "evaluations.view_all")
        ] == ["alex"]
