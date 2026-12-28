"""Loans, returns, inspections and allowances tell one story everywhere.

From the line-by-line review of inventory: each test is a case where a count,
a date or a message said something the records did not.
"""

import uuid
from datetime import date, datetime, timedelta, timezone
from unittest.mock import AsyncMock, patch
from zoneinfo import ZoneInfo

import pytest
from sqlalchemy import select

from app.api.v1.endpoints.inventory import (
    extend_checkout,
    get_active_checkouts,
    get_overdue_checkouts,
)
from app.models.inventory import (
    CheckOutRecord,
    InventoryActionType,
    InventoryCategory,
    InventoryItem,
    InventoryNotificationQueue,
    IssuanceAllowance,
    ItemCondition,
    ItemIssuance,
    ItemStatus,
    ItemType,
    TrackingType,
)
from app.models.user import Organization, Position, User, user_positions
from app.schemas.inventory import (
    BatchScanItem,
    CheckoutExtendRequest,
    ItemAssignmentCreate,
    MembersInventoryListResponse,
)
from app.services.inventory_service import InventoryService

pytestmark = pytest.mark.integration


async def _org(db, tz="America/New_York"):
    org = Organization(
        name="Loans FD", slug=f"loans-{uuid.uuid4().hex[:8]}", timezone=tz
    )
    db.add(org)
    await db.flush()
    return org


async def _user(db, org, first="Jordan", last="Avery"):
    user = User(
        id=str(uuid.uuid4()),
        organization_id=org.id,
        username=f"m-{uuid.uuid4().hex[:8]}",
        email=f"{uuid.uuid4().hex[:8]}@example.test",
        first_name=first,
        last_name=last,
        password_hash="x",
    )
    db.add(user)
    await db.flush()
    return user


async def _item(db, org, tracking=TrackingType.INDIVIDUAL, **columns):
    item = InventoryItem(
        id=str(uuid.uuid4()),
        organization_id=org.id,
        name="Portable Radio",
        tracking_type=tracking,
        active=True,
        **{"quantity": 1, "barcode": f"bc-{uuid.uuid4().hex[:10]}", **columns},
    )
    db.add(item)
    await db.flush()
    return item


async def _loan(db, org, member, item, *, due, flagged=False):
    loan = CheckOutRecord(
        id=str(uuid.uuid4()),
        organization_id=org.id,
        item_id=item.id,
        user_id=member.id,
        checked_out_at=datetime.now(timezone.utc) - timedelta(days=9),
        expected_return_at=due,
        is_overdue=flagged,
        is_returned=False,
    )
    db.add(loan)
    await db.flush()
    return loan


def _ago(days):
    return datetime.now(timezone.utc) - timedelta(days=days)


async def test_a_refusal_names_the_status_in_words(db_session):
    org = await _org(db_session)
    member = await _user(db_session, org)
    item = await _item(db_session, org, status=ItemStatus.CHECKED_OUT)
    service = InventoryService(db_session)

    _, assign_error = await service.assign_item_to_user(
        item.id, member.id, org.id, member.id
    )
    _, loan_error = await service.checkout_item(item.id, member.id, org.id, member.id)

    assert assign_error == "Item is not available (checked out)"
    assert loan_error == "Item is not available for checkout (checked out)"


async def test_an_item_out_on_loan_keeps_its_tracking_type(db_session):
    org = await _org(db_session)
    item = await _item(db_session, org, status=ItemStatus.CHECKED_OUT)

    updated, error = await InventoryService(db_session).update_item(
        uuid.UUID(item.id), org.id, {"tracking_type": "pool"}
    )

    assert updated is None
    assert str(error).startswith("Tracking type cannot be changed")


async def _inspected(service, org, item, member, day, **extra):
    record, error = await service.create_maintenance_record(
        uuid.UUID(item.id),
        org.id,
        {
            "maintenance_type": "inspection",
            "is_completed": True,
            "completed_date": day,
            "passed": True,
            **extra,
        },
        member.id,
    )
    assert error is None
    return record


async def test_an_older_inspection_logged_late_does_not_move_the_due_date_back(
    db_session,
):
    org = await _org(db_session)
    member = await _user(db_session, org)
    item = await _item(db_session, org, inspection_interval_days=365)
    service = InventoryService(db_session)

    await _inspected(service, org, item, member, date(2026, 6, 1))
    await _inspected(service, org, item, member, date(2025, 6, 1))
    await db_session.refresh(item)

    assert item.last_inspection_date == date(2026, 6, 1)
    assert item.next_inspection_due == date(2027, 6, 1)


async def test_correcting_an_inspection_moves_the_item_dates_with_it(db_session):
    org = await _org(db_session)
    member = await _user(db_session, org)
    item = await _item(db_session, org, inspection_interval_days=365)
    service = InventoryService(db_session)
    await _inspected(service, org, item, member, date(2025, 6, 1))
    record = await _inspected(service, org, item, member, date(2026, 6, 1))

    async def correct(**changes):
        _, error = await service.update_maintenance_record(
            uuid.UUID(record.id), uuid.UUID(item.id), org.id, changes
        )
        assert error is None
        await db_session.refresh(item)
        return item.last_inspection_date, item.next_inspection_due

    assert await correct(completed_date=date(2026, 3, 1)) == (
        date(2026, 3, 1),
        date(2027, 3, 1),
    )
    # It was a cleaning after all: the inspection before it counts again.
    assert await correct(maintenance_type="cleaning") == (
        date(2025, 6, 1),
        date(2026, 6, 1),
    )


async def test_correcting_the_only_inspection_leaves_none_on_file(db_session):
    org = await _org(db_session)
    member = await _user(db_session, org)
    item = await _item(db_session, org, inspection_interval_days=365)
    service = InventoryService(db_session)
    record = await _inspected(service, org, item, member, date(2026, 6, 1))

    await service.update_maintenance_record(
        uuid.UUID(record.id),
        uuid.UUID(item.id),
        org.id,
        {"maintenance_type": "cleaning"},
    )
    await db_session.refresh(item)

    assert item.last_inspection_date is None
    assert item.next_inspection_due is None


async def test_every_overdue_count_matches_the_overdue_list(db_session):
    org = await _org(db_session)
    member = await _user(db_session, org)
    late = await _loan(
        db_session, org, member, await _item(db_session, org), due=_ago(1)
    )
    undated = await _loan(
        db_session,
        org,
        member,
        await _item(db_session, org),
        due=None,
        flagged=True,
    )
    # Flagged by the daily task, then extended.
    await _loan(
        db_session,
        org,
        member,
        await _item(db_session, org),
        due=_ago(-3),
        flagged=True,
    )
    service = InventoryService(db_session)

    listed = {str(r.id) for r in await service.get_overdue_checkouts(org.id)}
    department = await service.get_inventory_summary(org.id)
    own = await service.get_user_inventory_summary(org.id, str(member.id))

    assert listed == {late.id, undated.id}
    assert department["overdue_checkouts"] == 2
    assert own["overdue_checkouts"] == 2


async def test_a_page_of_loans_reports_the_whole_total(db_session):
    org = await _org(db_session)
    member = await _user(db_session, org)
    other = await _user(db_session, org)
    for due in (_ago(1), _ago(2), _ago(-2)):
        await _loan(db_session, org, member, await _item(db_session, org), due=due)
    await _loan(db_session, org, other, await _item(db_session, org), due=_ago(-2))

    async def page(endpoint, **filters):
        body = await endpoint(
            skip=0, limit=1, db=db_session, current_user=member, **filters
        )
        return len(body["checkouts"]), body["total"]

    assert await page(get_active_checkouts, user_id=None) == (1, 4)
    assert await page(get_active_checkouts, user_id=uuid.UUID(member.id)) == (1, 3)
    assert await page(get_overdue_checkouts) == (1, 2)


async def test_extending_a_loan_clears_its_overdue_flag(db_session):
    org = await _org(db_session)
    member = await _user(db_session, org)
    item = await _item(db_session, org)
    loan = await _loan(db_session, org, member, item, due=_ago(1), flagged=True)

    await db_session.refresh(member, ["positions"])
    with (
        patch("app.api.v1.endpoints.inventory.log_audit_event", AsyncMock()),
        patch("app.api.v1.endpoints.inventory._publish_inventory_event", AsyncMock()),
    ):
        await extend_checkout(
            uuid.UUID(loan.id),
            CheckoutExtendRequest(expected_return_at=_ago(-5)),
            db=db_session,
            current_user=member,
        )
    await db_session.refresh(loan)

    assert loan.is_overdue is False


async def test_the_members_list_finds_a_whole_name(db_session):
    org = await _org(db_session)
    member = await _user(db_session, org, "Jordan", "Avery")
    await _user(db_session, org, "Jordan", "Blake")
    member.preferred_name = "Jo"
    await db_session.flush()
    service = InventoryService(db_session)

    for typed in ("Jordan Avery", "jo avery"):
        found = await service.get_members_inventory_summary(org.id, search=typed)
        assert [row["user_id"] for row in found] == [member.id], typed


async def test_the_members_list_gives_each_members_rank_and_station(db_session):
    org = await _org(db_session)
    member = await _user(db_session, org, "Jordan", "Avery")
    member.rank = "captain"
    member.station = "Station 2"
    await db_session.flush()

    rows = await InventoryService(db_session).get_members_inventory_summary(org.id)
    listed = MembersInventoryListResponse(members=rows, total=len(rows)).members

    assert [(row.rank, row.station) for row in listed] == [("captain", "Station 2")]


async def test_an_annual_allowance_starts_on_the_departments_new_year(db_session):
    org = await _org(db_session)
    member = await _user(db_session, org)
    category = InventoryCategory(
        id=str(uuid.uuid4()),
        organization_id=org.id,
        name="Job Shirts",
        item_type=ItemType.UNIFORM,
    )
    db_session.add(category)
    await db_session.flush()
    item = await _item(
        db_session, org, TrackingType.POOL, quantity=9, category_id=category.id
    )
    db_session.add(
        IssuanceAllowance(
            organization_id=org.id,
            category_id=category.id,
            max_quantity=2,
            period_type="annual",
        )
    )
    year = datetime.now(ZoneInfo("America/New_York")).year
    # 2:00 UTC on 1 January is still New Year's Eve in New York.
    db_session.add(
        ItemIssuance(
            id=str(uuid.uuid4()),
            organization_id=org.id,
            item_id=item.id,
            user_id=member.id,
            quantity_issued=2,
            issued_at=datetime(year, 1, 1, 2, tzinfo=timezone.utc),
            is_returned=False,
        )
    )
    await db_session.flush()
    service = InventoryService(db_session)

    allowance = await service.check_allowance(member.id, category.id, org.id)
    over = await service._get_over_allowance_uids(org.id, category.id, [member.id])

    assert (allowance["issued_this_period"], allowance["remaining"]) == (0, 2)
    assert over == set()


async def test_each_holding_of_one_item_can_be_notified_once(db_session):
    org = await _org(db_session)
    member = await _user(db_session, org)
    item = await _item(db_session, org, TrackingType.POOL, quantity=9)
    issuances = [
        ItemIssuance(
            id=str(uuid.uuid4()),
            organization_id=org.id,
            item_id=item.id,
            user_id=member.id,
            quantity_issued=1,
            is_returned=False,
        )
        for _ in range(2)
    ]
    db_session.add_all(issuances)
    await db_session.flush()
    service = InventoryService(db_session)

    async def notify(issuance):
        _, error = await service.create_return_request(
            org.id,
            member.id,
            "issuance",
            uuid.UUID(item.id),
            issuance_id=uuid.UUID(issuance.id),
        )
        return error

    assert await notify(issuances[0]) is None
    assert await notify(issuances[1]) is None
    again = await notify(issuances[1])
    assert again == "You already notified the quartermaster about this item"


async def test_a_notice_receipt_tells_the_member_and_checks_the_archive(db_session):
    org = await _org(db_session)
    member = await _user(db_session, org)
    officer = await _user(db_session, org, "Quinn")
    item = await _item(db_session, org, barcode=f"Rad-{uuid.uuid4().hex[:8]}")
    service = InventoryService(db_session)
    assignment, error = await service.assign_item_to_user(
        uuid.UUID(item.id), uuid.UUID(member.id), org.id, officer.id
    )
    assert error is None
    notice, error = await service.create_return_request(
        org.id,
        member.id,
        "assignment",
        uuid.UUID(item.id),
        assignment_id=uuid.UUID(assignment.id),
    )
    assert error is None

    with patch(
        "app.services.member_archive_service.check_and_auto_archive", AsyncMock()
    ) as archive:
        ok, error = await service.review_return_request(
            uuid.UUID(notice.id),
            org.id,
            officer.id,
            "received",
            observed_condition="good",
            # Typed by hand, in another case than the label's.
            verified_identifier=item.barcode.upper(),
        )

    assert (ok, error) == (True, None)
    assert item.condition == ItemCondition.GOOD
    archive.assert_awaited_once_with(db_session, member.id, org.id)
    actions = (
        await db_session.scalars(
            select(InventoryNotificationQueue.action_type).where(
                InventoryNotificationQueue.user_id == member.id
            )
        )
    ).all()
    assert InventoryActionType.UNASSIGNED in actions


def test_a_return_date_with_an_offset_is_stored_as_utc():
    eastern = timezone(timedelta(hours=-5))
    due = datetime.now(eastern).replace(microsecond=0) + timedelta(days=3)

    assigned = ItemAssignmentCreate(
        item_id=uuid.uuid4(),
        user_id=uuid.uuid4(),
        assignment_type="temporary",
        expected_return_date=due,
    )
    scanned = BatchScanItem(
        code="x", operation="temporary_loan", expected_return_at=due
    )

    assert assigned.expected_return_date.utcoffset() == timedelta(0)
    assert scanned.expected_return_at.utcoffset() == timedelta(0)


@pytest.mark.parametrize("period", ["annual", "career", "one_time"])
async def test_returned_units_give_their_allowance_back(db_session, period):
    org = await _org(db_session)
    member = await _user(db_session, org)
    officer = await _user(db_session, org, "Sam", "Reyes")
    category = InventoryCategory(
        id=str(uuid.uuid4()),
        organization_id=org.id,
        name="Job Shirts",
        item_type=ItemType.UNIFORM,
    )
    db_session.add(category)
    await db_session.flush()
    item = await _item(
        db_session, org, TrackingType.POOL, quantity=9, category_id=category.id
    )
    db_session.add(
        IssuanceAllowance(
            organization_id=org.id,
            category_id=category.id,
            max_quantity=3,
            period_type=period,
        )
    )
    await db_session.flush()
    service = InventoryService(db_session)

    async def issue(quantity):
        return await service.issue_from_pool(
            item_id=item.id,
            user_id=member.id,
            organization_id=org.id,
            issued_by=officer.id,
            quantity=quantity,
        )

    async def used():
        check = await service.check_allowance(member.id, category.id, org.id)
        over = await service._get_over_allowance_uids(org.id, category.id, [member.id])
        return check["issued_this_period"], check["remaining"], over

    pair, error = await issue(2)
    assert error is None
    single, error = await issue(1)
    assert error is None
    assert await used() == (3, 0, {member.id})
    _, error = await issue(1)
    assert "exceeds allowance" in error

    returned, error = await service.return_to_pool(
        issuance_id=single.id, organization_id=org.id, returned_by=officer.id
    )
    assert (returned, error) == (True, None)
    assert await used() == (2, 1, set())

    returned, error = await service.return_to_pool(
        issuance_id=pair.id,
        organization_id=org.id,
        returned_by=officer.id,
        quantity_returned=1,
    )
    assert (returned, error) == (True, None)
    assert await used() == (1, 2, set())

    _, error = await issue(2)
    assert error is None
    assert await used() == (3, 0, {member.id})


async def test_a_rank_counts_as_its_position_for_gear_rules(db_session):
    org = await _org(db_session)
    member = await _user(db_session, org)
    member.rank = "lieutenant"
    lieutenant = Position(
        organization_id=org.id,
        name="Lieutenant",
        slug="lieutenant",
        permissions=[],
        is_system=True,
        priority=60,
    )
    helper = Position(
        organization_id=org.id,
        name="Quartermaster Helper",
        slug="quartermaster_helper",
        permissions=[],
        priority=20,
    )
    category = InventoryCategory(
        id=str(uuid.uuid4()),
        organization_id=org.id,
        name="Job Shirts",
        item_type=ItemType.UNIFORM,
    )
    db_session.add_all([lieutenant, helper, category])
    await db_session.flush()
    await db_session.execute(
        user_positions.insert().values(user_id=member.id, position_id=helper.id)
    )
    db_session.add_all(
        [
            IssuanceAllowance(
                organization_id=org.id,
                category_id=category.id,
                role_id=role_id,
                max_quantity=limit,
                period_type="annual",
            )
            for role_id, limit in [(None, 1), (helper.id, 2), (lieutenant.id, 5)]
        ]
    )
    item = await _item(
        db_session,
        org,
        TrackingType.POOL,
        quantity=9,
        category_id=category.id,
        restricted_to_positions=["lieutenant"],
    )
    service = InventoryService(db_session)

    issued, error = await service.issue_from_pool(
        item_id=item.id,
        user_id=member.id,
        organization_id=org.id,
        issued_by=member.id,
        quantity=4,
    )
    role_id = await service._get_primary_role_id(member.id, org.id)
    check = await service.check_allowance(member.id, category.id, org.id, role_id)

    assert error is None
    assert issued.quantity_issued == 4
    assert str(role_id) == lieutenant.id
    assert (check["max_quantity"], check["remaining"]) == (5, 1)
    over = await service._get_over_allowance_uids(org.id, category.id, [member.id])
    assert over == set()
    assert await service.member_clears_restrictions(item, org.id, member)
