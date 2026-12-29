"""The dashboard's "Your work" section (``GET /dashboard/work``).

Owner decisions of 2026-12-26: a member sees what is waiting on them because of
the positions they hold, each member chooses the order of the areas and which to
hide, a module that is switched off shows nothing, and every number is something
to act on or progress against a target.
"""

import uuid
from datetime import date, datetime, time, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

import pydantic
import pytest
from sqlalchemy import select
from sqlalchemy.orm import selectinload

from app.api.v1.endpoints.dashboard import (
    ASSET_WORK,
    OPERATIONS_WORK,
    get_dashboard_work,
    reset_my_work_layout,
    set_my_work_layout,
)
from app.core.permissions import DEFAULT_POSITIONS
from app.models.grant import GrantOpportunity
from app.models.inventory import (
    MEDICAL_ITEM_TYPES,
    InventoryCategory,
    InventoryItem,
    ItemType,
    NFPAItemCompliance,
)
from app.models.medical_screening import ScreeningRequirement, ScreeningType
from app.models.membership_pipeline import ProspectiveMember, ProspectStatus
from app.models.training import Shift, ShiftStatus
from app.models.user import Organization, Position, User, UserStatus
from app.schemas.dashboard_work import (
    WORK_AREA_IDS,
    DashboardWorkLayout,
    WorkItem,
    merged_work_layout,
    normalize_work_layout,
    resolve_work_areas,
)
from app.services.admin_hub_service import MODULE_REGISTRY
from app.services.dashboard_work_service import (
    AREA_FIGURES,
    AREA_HUBS,
    AREA_RULES,
    POSITION_AREAS,
    available_areas,
    default_area_order,
    rank_items,
)
from app.services.finance_service import FinanceService
from tests.test_finance_approver_enforcement import (
    _approval,
    _make_member,
    _pending_pr,
)

DASHBOARD = "app.api.v1.endpoints.dashboard"


def _item(key: str, area: str, severity: str = "warning", count: int = 1) -> WorkItem:
    return WorkItem(
        key=key,
        area=area,
        title=key,
        action_label="Open",
        href="/",
        severity=severity,
        count=count,
    )


@pytest.mark.unit
class TestOrder:
    def test_two_positions_take_turns(self):
        assert default_area_order(["lieutenant", "apparatus_officer"])[:4] == [
            "scheduling",
            "apparatus",
            "training",
            "gear",
        ]

    def test_an_unlisted_position_uses_the_built_in_order(self):
        assert default_area_order(["custom_role"]) == list(WORK_AREA_IDS)

    def test_urgent_items_come_first_then_areas_take_turns(self):
        ranked = rank_items(
            [
                _item("shift-a", "scheduling", count=9),
                _item("shift-b", "scheduling", count=8),
                _item("training-a", "training"),
                _item("gear-urgent", "gear", "critical"),
            ],
            ["scheduling", "training", "gear"],
        )
        assert [item.key for item in ranked] == [
            "gear-urgent",
            "shift-a",
            "training-a",
            "shift-b",
        ]


@pytest.mark.unit
def test_grants_needs_the_permission_its_page_asks_for():
    held = SimpleNamespace(rank=None, positions=[])
    allowed = {"fundraising.manage"}
    with patch(
        "app.services.dashboard_work_service.user_has_permission",
        lambda _user, permission: permission in allowed,
    ):
        assert available_areas(held, {"grants"}) == set()
        allowed.add("fundraising.view")
        assert available_areas(held, {"grants"}) == {"grants"}


@pytest.mark.unit
class TestLayout:
    def test_refuses_a_duplicate_or_unknown_area(self):
        with pytest.raises(pydantic.ValidationError):
            DashboardWorkLayout(areas=[{"id": "gear"}, {"id": "gear"}])
        with pytest.raises(pydantic.ValidationError):
            DashboardWorkLayout(areas=[{"id": "nope"}])

    @pytest.mark.parametrize("stored", [None, [], "x", {}, {"areas": "gear"}])
    def test_unusable_values_read_as_not_set(self, stored):
        assert normalize_work_layout(stored) is None

    def test_bad_entries_are_dropped_not_fatal(self):
        layout = normalize_work_layout(
            {"areas": ["gear", {"id": "nope"}, {"id": "gear", "visible": 0}]}
        )
        assert layout is not None
        assert [(a.id, a.visible) for a in layout.areas] == [("gear", True)]

    def test_an_area_gained_later_is_appended_visible(self):
        areas = resolve_work_areas(
            {"gear", "training"},
            ["training", "gear"],
            {"areas": [{"id": "gear", "visible": False}]},
        )
        assert [(a.id, a.visible) for a in areas] == [
            ("gear", False),
            ("training", True),
        ]

    def test_saving_keeps_the_choice_for_an_area_not_on_screen(self):
        saved = merged_work_layout(
            DashboardWorkLayout(areas=[{"id": "gear"}]),
            {"areas": [{"id": "finance", "visible": False}, {"id": "gear"}]},
        )
        assert saved == {
            "areas": [
                {"id": "gear", "visible": True},
                {"id": "finance", "visible": False},
            ]
        }


@pytest.mark.unit
class TestTables:
    """A typo in one of these would silently drop an area or a count."""

    def test_positions_and_areas_exist(self):
        assert set(POSITION_AREAS) <= set(DEFAULT_POSITIONS)
        assert set(AREA_RULES) == set(WORK_AREA_IDS)

    def test_hubs_and_figures_are_registered(self):
        assert {hub for hubs in AREA_HUBS.values() for hub in hubs} <= set(
            MODULE_REGISTRY
        )
        for figures in AREA_FIGURES.values():
            for hub, key in figures:
                assert key in {m.key for m in MODULE_REGISTRY[hub].metrics}

    def test_only_follow_ups_and_targets_are_figures(self):
        """Adding a figure is a decision, not a drift: a total does not belong."""
        assert {key for figs in AREA_FIGURES.values() for _, key in figs} == {
            "shifts_needing_closeout",
            "compliance_rate",
            "ready_for_pickup",
            "total_remaining",
            "dues_collection",
        }

    def test_a_position_leads_only_with_areas_it_can_have(self):
        for slug, areas in POSITION_AREAS.items():
            held = SimpleNamespace(
                id="u",
                rank=None,
                positions=[
                    SimpleNamespace(permissions=DEFAULT_POSITIONS[slug]["permissions"])
                ],
            )
            with patch(
                "app.services.dashboard_work_service.user_has_permission",
                side_effect=lambda user, permission: _holds(
                    user.positions[0].permissions, permission
                ),
            ):
                every_module = {
                    module
                    for rules in AREA_RULES.values()
                    for module, _ in rules
                    if module
                }
                assert set(areas) <= available_areas(held, every_module), slug


def _holds(permissions: list[str], wanted: str) -> bool:
    module = wanted.split(".")[0]
    return bool({wanted, f"{module}.*", "*"} & set(permissions))


async def _member(db, *slugs: str, modules: dict[str, bool] | None = None) -> User:
    """A member holding the shipped positions, in a department of their own."""
    handle = uuid.uuid4().hex[:8]
    org = Organization(
        name="Work FD",
        slug=f"work-{handle}",
        timezone="America/New_York",
        settings={"modules": {"scheduling": True, **(modules or {})}},
    )
    db.add(org)
    await db.flush()
    positions = [
        Position(
            organization_id=org.id,
            name=DEFAULT_POSITIONS[slug]["name"],
            slug=slug,
            priority=DEFAULT_POSITIONS[slug]["priority"],
            permissions=list(DEFAULT_POSITIONS[slug]["permissions"]),
        )
        for slug in ("member", *slugs)
    ]
    user = User(
        organization_id=org.id,
        username=f"m-{handle}",
        email=f"m-{handle}@example.org",
        first_name="Work",
        last_name="Member",
        status=UserStatus.ACTIVE,
    )
    user.positions = positions
    db.add(user)
    await db.flush()
    return user


async def _shift_without_officer(db, user: User) -> None:
    day = date.today() + timedelta(days=3)
    db.add(
        Shift(
            organization_id=user.organization_id,
            shift_date=day,
            start_time=datetime.combine(day, time(12), timezone.utc),
            status=ShiftStatus.SCHEDULED,
        )
    )
    await db.flush()


async def _grant_deadline(db, user: User) -> None:
    db.add(
        GrantOpportunity(
            organization_id=user.organization_id,
            name="Assistance to Firefighters",
            agency="FEMA",
            deadline_date=date.today() + timedelta(days=10),
            is_active=True,
        )
    )
    await db.flush()


def _area_ids(work) -> list[str]:
    return [area.id for area in work.areas]


@pytest.mark.integration
class TestModulesAndPositions:
    async def test_a_treasurer_with_finance_on_sees_finance(self, db_session):
        user = await _member(
            db_session, "treasurer", modules={"finance": True, "grants": True}
        )
        work = await get_dashboard_work(db_session, user)
        assert work.titles == ["Treasurer"]
        assert _area_ids(work) == ["finance", "grants"]
        assert work.unavailable == []

    async def test_finance_off_leaves_a_treasurer_only_grants(self, db_session):
        """The department keeps its books in QuickBooks."""
        user = await _member(
            db_session, "treasurer", modules={"finance": False, "grants": True}
        )
        await _grant_deadline(db_session, user)
        work = await get_dashboard_work(db_session, user)
        assert work.titles == ["Treasurer"]
        assert _area_ids(work) == ["grants"]
        assert [item.key for item in work.items] == ["grant-deadlines"]
        assert work.figures == []

    async def test_nothing_they_handle_is_on_means_no_section(self, db_session):
        user = await _member(
            db_session, "treasurer", modules={"finance": False, "grants": False}
        )
        work = await get_dashboard_work(db_session, user)
        assert (work.titles, work.areas, work.items, work.figures) == ([], [], [], [])

    async def test_a_captain_treasurer_with_finance_off_is_a_captain(self, db_session):
        user = await _member(
            db_session,
            "captain",
            "treasurer",
            modules={"finance": False, "grants": False},
        )
        await _shift_without_officer(db_session, user)
        work = await get_dashboard_work(db_session, user)
        assert work.titles == [DEFAULT_POSITIONS["captain"]["name"]]
        assert _area_ids(work)[:3] == ["scheduling", "training", "members"]
        assert not {"finance", "grants"} & set(_area_ids(work))
        assert "unassigned_shift_officers" in {item.key for item in work.items}

    async def test_the_baseline_member_position_has_no_section(self, db_session):
        work = await get_dashboard_work(db_session, await _member(db_session))
        assert (work.titles, work.areas) == ([], [])

    async def test_every_shipped_position_loads_without_a_failed_source(
        self, db_session
    ):
        """Every query in the section runs, for the widest set of areas."""
        everything = {
            module: True
            for rules in AREA_RULES.values()
            for module, _ in rules
            if module and module not in ("members", "events")
        }
        user = await _member(db_session, "fire_chief", "treasurer", modules=everything)
        await _shift_without_officer(db_session, user)
        work = await get_dashboard_work(db_session, user)
        assert set(_area_ids(work)) == set(WORK_AREA_IDS)
        assert work.unavailable == []
        assert all(item.count > 0 for item in work.items)
        assert all(figure.value not in ("0", "—") for figure in work.figures)


@pytest.mark.integration
class TestReadOnlyCounts:
    async def test_an_apparatus_officer_gets_the_fleets_counts(self, db_session):
        user = await _member(
            db_session, "apparatus_officer", modules={"apparatus": True}
        )
        widgets = [
            SimpleNamespace(
                id="apparatus-service-status",
                module="apparatus",
                title="Out of service",
                count=1,
                href="/apparatus?serviceStatus=unavailable",
                severity="neutral",
            )
        ]
        with patch(f"{DASHBOARD}._apparatus_widgets", AsyncMock(return_value=widgets)):
            work = await get_dashboard_work(db_session, user)
        assert work.titles[0] == DEFAULT_POSITIONS["apparatus_officer"]["name"]
        first = work.items[0]
        assert (first.title, first.severity) == (
            "1 apparatus out of service",
            "critical",
        )

    async def test_an_ems_supply_officer_gets_medical_lots(self, db_session):
        user = await _member(
            db_session,
            "ems_supply_officer",
            modules={"inventory": True, "medical_supplies": True},
        )
        with patch(
            f"{DASHBOARD}.InventoryService.get_expiring_lots",
            AsyncMock(return_value=[("lot", "Gauze"), ("lot", "Tape")]),
        ):
            work = await get_dashboard_work(db_session, user)
        lots = next(i for i in work.items if i.key == "medical-expiring-lots")
        assert (lots.count, lots.href) == (2, "/medical-supplies")

    @pytest.mark.parametrize("position", ["ems_supply_officer", "quartermaster"])
    async def test_medical_shortages_and_truck_stock_are_listed(
        self, db_session, position
    ):
        # The Inventory queue leaves medical items out, and the lot rows count
        # the stock room alone, so nothing else on the dashboard says either.
        user = await _member(
            db_session,
            position,
            modules={"inventory": True, "medical_supplies": True},
        )
        category = InventoryCategory(
            organization_id=user.organization_id,
            name="Bandaging",
            item_type=ItemType.MEDICAL,
        )
        db_session.add(category)
        await db_session.flush()
        db_session.add(
            InventoryItem(
                organization_id=user.organization_id,
                category_id=category.id,
                name="Gauze",
                quantity=2,
                reorder_point=5,
            )
        )
        await db_session.flush()
        aboard = [{"recalled": False}, {"recalled": False}, {"recalled": True}]
        with patch(
            "app.services.equipment_check_service.EquipmentCheckService"
            ".apparatus_expiring_stock",
            AsyncMock(return_value=aboard),
        ):
            work = await get_dashboard_work(db_session, user)
        assert {i.key: (i.count, i.href, i.severity) for i in work.items} == {
            "medical-low-stock": (1, "/medical-supplies?tab=low", "warning"),
            "medical-expiring-aboard": (2, "/medical-supplies", "warning"),
            "medical-recalled-aboard": (1, "/medical-supplies", "critical"),
        }

    async def test_lots_follow_the_list_their_officer_may_open(self, db_session):
        # The stock room list needs `inventory.view`, which managing Inventory
        # does not include. Without it, medical stock is still theirs to see.
        user = await _member(
            db_session,
            "ems_supply_officer",
            modules={"inventory": True, "medical_supplies": True},
        )
        user.positions = [
            Position(
                organization_id=user.organization_id,
                name="Supply",
                slug="supply",
                permissions=[
                    "inventory.manage",
                    "inventory.manage_medical",
                    "inventory.view_medical",
                ],
            )
        ]
        await db_session.flush()
        lots = AsyncMock(return_value=[("lot", "Gauze")])
        with (
            patch(f"{DASHBOARD}.InventoryService.get_expiring_lots", lots),
            patch(f"{DASHBOARD}.InventoryService.get_recalled_shelf_lots", lots),
        ):
            work = await get_dashboard_work(db_session, user)
        assert {i.key: i.href for i in work.items} == {
            "medical-expiring-lots": "/medical-supplies",
            "medical-recalled-lots": "/medical-supplies",
        }

    async def test_a_category_under_its_threshold_is_listed(self, db_session):
        # A category's threshold and an item's reorder point are set apart, so
        # the Inventory queue's "below par" items need not include it.
        user = await _member(db_session, "quartermaster", modules={"inventory": True})
        category = InventoryCategory(
            organization_id=user.organization_id,
            name="Gloves",
            item_type=ItemType.PPE,
            low_stock_threshold=5,
        )
        db_session.add(category)
        await db_session.flush()
        db_session.add(
            InventoryItem(
                organization_id=user.organization_id,
                category_id=category.id,
                name="Structural gloves",
                quantity=2,
            )
        )
        await db_session.flush()
        work = await get_dashboard_work(db_session, user)
        assert [(i.title, i.href) for i in work.items] == [
            ("1 category low on stock", "/inventory?stock=low")
        ]

    async def test_stock_rows_need_the_grant_their_lists_need(self, db_session):
        # The lists behind these rows load only with `inventory.view`.
        user = await _member(db_session, "quartermaster", modules={"inventory": True})
        category = InventoryCategory(
            organization_id=user.organization_id,
            name="Gloves",
            item_type=ItemType.PPE,
            low_stock_threshold=5,
        )
        db_session.add(category)
        await db_session.flush()
        item = InventoryItem(
            organization_id=user.organization_id,
            category_id=category.id,
            name="Structural gloves",
            quantity=2,
            reorder_point=5,
        )
        db_session.add(item)
        await db_session.flush()
        db_session.add(
            NFPAItemCompliance(
                organization_id=user.organization_id,
                item_id=item.id,
                expected_retirement_date=date.today() - timedelta(days=30),
            )
        )
        await db_session.flush()
        work = await get_dashboard_work(db_session, user)
        assert {i.key for i in work.items} == {
            "inventory:below_par",
            "inventory:past_service_life",
            "inventory-low-stock",
        }

        user.positions = [
            Position(
                organization_id=user.organization_id,
                name="Stock",
                slug="stock",
                permissions=["inventory.manage"],
            )
        ]
        await db_session.flush()
        assert (await get_dashboard_work(db_session, user)).items == []

    async def test_medical_lots_survive_inventory_being_switched_off(self, db_session):
        user = await _member(
            db_session,
            "quartermaster",
            "ems_supply_officer",
            modules={"inventory": False, "medical_supplies": True},
        )
        with patch(
            f"{DASHBOARD}.InventoryService.get_expiring_lots",
            AsyncMock(return_value=[("lot", "Gauze")]),
        ):
            work = await get_dashboard_work(db_session, user)
        assert [i.key for i in work.items] == ["medical-expiring-lots"]

    async def test_a_quartermasters_lots_open_the_list_that_holds_every_item(
        self, db_session
    ):
        # The stock room list, which needs only Inventory. Medical Supplies
        # leaves out other items and may be switched off (INV2-15).
        user = await _member(db_session, "quartermaster", modules={"inventory": True})
        lots = AsyncMock(return_value=[("lot", "SCBA cylinder")])
        with (
            patch(f"{DASHBOARD}.InventoryService.get_expiring_lots", lots),
            patch(f"{DASHBOARD}.InventoryService.get_recalled_shelf_lots", lots),
        ):
            work = await get_dashboard_work(db_session, user)
        assert {i.key: i.href for i in work.items} == {
            "inventory-expiring-lots": "/inventory/admin/checklists/supply",
            "inventory-recalled-lots": "/inventory/admin/checklists/supply",
        }

    async def test_recalled_medical_stock_is_urgent_for_its_officer(self, db_session):
        user = await _member(
            db_session,
            "ems_supply_officer",
            modules={"inventory": True, "medical_supplies": True},
        )
        with patch(
            f"{DASHBOARD}.InventoryService.get_recalled_shelf_lots",
            AsyncMock(return_value=[("lot", "Gauze")]),
        ) as recalled:
            work = await get_dashboard_work(db_session, user)
        lot = next(i for i in work.items if i.key == "medical-recalled-lots")
        assert (lot.title, lot.severity, lot.href) == (
            "1 recalled medical lot in the stock room",
            "critical",
            "/medical-supplies",
        )
        assert recalled.await_args.kwargs["item_types"] == MEDICAL_ITEM_TYPES

    @pytest.mark.parametrize("members_on", [True, False])
    async def test_a_pipeline_manager_gets_applications_without_member_access(
        self, db_session, members_on
    ):
        user = await _member(
            db_session,
            "assistant_membership_coordinator",
            modules={"prospective_members": True, "members": members_on},
        )
        db_session.add(
            ProspectiveMember(
                organization_id=user.organization_id,
                first_name="Pat",
                last_name="Doe",
                email="pat@example.com",
                status=ProspectStatus.ACTIVE,
                created_at=datetime.now(timezone.utc) - timedelta(days=60),
            )
        )
        await db_session.flush()
        work = await get_dashboard_work(db_session, user)
        assert [i.count for i in work.items if "stalled_prospects" in i.key] == [1]

    @pytest.mark.parametrize("screening_on", [True, False])
    async def test_a_physicals_coordinator_gets_screenings_without_member_access(
        self, db_session, screening_on
    ):
        user = await _member(
            db_session,
            "physicals_coordinator",
            modules={"medical_screening": screening_on},
        )
        db_session.add(
            ScreeningRequirement(
                organization_id=user.organization_id,
                name="Annual physical",
                screening_type=ScreeningType.PHYSICAL_EXAM,
                frequency_months=12,
                is_active=True,
            )
        )
        await db_session.flush()
        work = await get_dashboard_work(db_session, user)
        if not screening_on:
            assert (work.areas, work.items) == ([], [])
            return
        assert work.titles == ["Physicals Coordinator"]
        assert _area_ids(work) == ["members"]
        assert [(i.key, i.count, i.href) for i in work.items] == [
            ("members:screenings_not_compliant", 1, "/medical-screening?tab=compliance")
        ]

    async def test_a_failed_screening_read_is_said(self, db_session):
        user = await _member(
            db_session, "physicals_coordinator", modules={"medical_screening": True}
        )
        with patch(
            "app.services.admin_hub_service._member_screening_rows",
            AsyncMock(side_effect=RuntimeError),
        ):
            work = await get_dashboard_work(db_session, user)
        assert work.unavailable == ["members"]


@pytest.mark.integration
class TestTheMembersChoice:
    async def test_order_and_hidden_areas_follow_the_saved_choice(self, db_session):
        user = await _member(db_session, "captain")
        await _shift_without_officer(db_session, user)
        user_id = user.id
        before = await get_dashboard_work(db_session, user)
        assert before.personal is False

        await set_my_work_layout(
            DashboardWorkLayout(
                areas=[{"id": "training"}, {"id": "scheduling", "visible": False}]
            ),
            db_session,
            user,
        )
        db_session.expire_all()
        stored = (
            await db_session.execute(
                select(User)
                .where(User.id == user_id)
                .options(selectinload(User.positions))
            )
        ).scalar_one()
        after = await get_dashboard_work(db_session, stored)
        assert after.personal is True
        assert _area_ids(after)[:2] == ["training", "scheduling"]
        assert "scheduling" not in {item.area for item in after.items}
        assert "scheduling" not in {figure.area for figure in after.figures}

        await reset_my_work_layout(db_session, stored)
        again = await get_dashboard_work(db_session, stored)
        assert again.personal is False
        assert _area_ids(again)[0] == "scheduling"

    async def test_naming_an_area_they_may_not_have_shows_nothing(self, db_session):
        user = await _member(db_session, "treasurer", modules={"finance": False})
        await set_my_work_layout(
            DashboardWorkLayout(areas=[{"id": "finance"}]), db_session, user
        )
        assert _area_ids(await get_dashboard_work(db_session, user)) == []


@pytest.mark.integration
class TestAFailedSource:
    async def test_it_names_its_areas_and_leaves_the_rest(self, db_session):
        user = await _member(
            db_session, "captain", "treasurer", modules={"grants": True}
        )
        await _shift_without_officer(db_session, user)
        with patch(
            f"{DASHBOARD}.DashboardWidgetService.fundraising",
            AsyncMock(side_effect=RuntimeError("query failed")),
        ):
            work = await get_dashboard_work(db_session, user)
        assert work.unavailable == ["grants"]
        assert "scheduling" in {item.area for item in work.items}


@pytest.mark.unit
def test_every_line_of_work_names_an_area_and_an_action():
    for area, one, many, action in (*OPERATIONS_WORK.values(), *ASSET_WORK.values()):
        assert area in WORK_AREA_IDS
        assert "" not in (one, many, action)


@pytest.mark.integration
class TestFinanceDecisions:
    """Deciding a request does not take administering Finance."""

    APPROVALS = "app.services.admin_hub_service._finance_approvals_for"

    async def _holder(self, db, *permissions: str, finance: bool = True) -> User:
        user = await _member(db, modules={"finance": finance})
        user.positions = [
            Position(
                organization_id=user.organization_id,
                name="Reviewer",
                slug="reviewer",
                permissions=list(permissions),
            )
        ]
        await db.flush()
        return user

    @pytest.mark.parametrize("permission", ["finance.approve", "finance.request"])
    async def test_a_waiting_decision_is_listed(self, db_session, permission):
        user = await self._holder(db_session, permission)
        with patch(self.APPROVALS, AsyncMock(return_value=(2, None))):
            work = await get_dashboard_work(db_session, user)
        assert _area_ids(work) == ["finance"]
        assert [(i.title, i.href) for i in work.items] == [
            ("2 requests awaiting approval", "/finance/approvals")
        ]
        # The budget figures stay with the finance manager.
        assert work.figures == []

    async def test_a_budget_reviewer_gets_amendments(self, db_session):
        user = await self._holder(db_session, "finance.budget_review")
        with patch(
            "app.services.admin_hub_service._count_and_oldest",
            AsyncMock(return_value=(1, None)),
        ):
            work = await get_dashboard_work(db_session, user)
        assert [i.href for i in work.items] == ["/finance/budget-amendments"]

    async def test_a_member_with_nothing_to_decide_has_no_finance_area(
        self, db_session
    ):
        # Every member may make a request, so that grant alone opens nothing.
        user = await _member(db_session, modules={"finance": True})
        work = await get_dashboard_work(db_session, user)
        assert (work.areas, work.items) == ([], [])

    async def test_finance_switched_off_asks_nothing(self, db_session):
        user = await self._holder(db_session, "finance.approve", finance=False)
        with patch(self.APPROVALS, AsyncMock(return_value=(2, None))) as read:
            work = await get_dashboard_work(db_session, user)
        assert (work.areas, work.items) == ([], [])
        read.assert_not_awaited()

    @pytest.mark.parametrize("permission", ["finance.approve", "finance.request"])
    async def test_a_failed_read_is_said_to_the_approver(self, db_session, permission):
        # A budget line's owner holds only finance.request, as every member does.
        user = await self._holder(db_session, permission)
        with patch(self.APPROVALS, AsyncMock(side_effect=RuntimeError)):
            work = await get_dashboard_work(db_session, user)
        assert work.unavailable == ["finance"]

    async def test_a_named_approver_without_the_grant_is_sent_to_the_request(
        self, db_session
    ):
        # Being named on a step is enough to decide it.
        requester = await self._holder(db_session, "finance.request")
        chief = await _make_member(
            db_session, requester.organization_id, "finance.request", slug="chief"
        )
        bystander = await _make_member(
            db_session, requester.organization_id, "finance.request"
        )
        request, _chain, _records = await _pending_pr(
            FinanceService(db_session),
            requester.organization_id,
            requester.id,
            [_approval(1, "position", "chief", name="Chief")],
        )
        work = await get_dashboard_work(db_session, chief)
        assert [(i.title, i.href) for i in work.items] == [
            (
                "1 request waiting for your approval",
                f"/finance/purchase-requests/{request.id}",
            )
        ]
        assert (await get_dashboard_work(db_session, bystander)).items == []

    async def test_a_second_approval_does_not_wait_on_the_first_approver(
        self, db_session
    ):
        requester = await self._holder(db_session, "finance.request")
        org_id = requester.organization_id
        first = await _make_member(db_session, org_id, "finance.approve")
        second = await _make_member(db_session, org_id, "finance.approve")
        request, _chain, _records = await _pending_pr(
            FinanceService(db_session), org_id, requester.id, []
        )
        assert len((await get_dashboard_work(db_session, first)).items) == 1

        request.first_approved_by = str(first.id)
        await db_session.flush()
        assert (await get_dashboard_work(db_session, first)).items == []
        assert len((await get_dashboard_work(db_session, second)).items) == 1

    async def test_nobody_is_asked_to_approve_their_own_request(self, db_session):
        approver = await self._holder(db_session, "finance.approve")
        await _pending_pr(
            FinanceService(db_session), approver.organization_id, approver.id, []
        )
        assert (await get_dashboard_work(db_session, approver)).items == []
