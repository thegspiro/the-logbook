"""Grants & Fundraising: what the full review of 2026-12-23 found on the server.

* An edit works from the record as it stands once its locks are held, so two
  edits of one gift cannot take its old amount off a pledge twice, and two
  moves of one expenditure cannot leave a budget line's spent figure stale.
* ``GET /grants/pledges`` honours the donor the donation form asks for.
* A compliance task reopened after completion loses its completion date.
* An application's save returns what its read returns, and a new note names
  its author.
* The report counts waived tasks, so its figures add up to its total.
* A campaign or grant cannot end before it starts, whoever sends the dates.
"""

import uuid
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal

import pytest
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies import PaginationParams
from app.api.v1.endpoints import grants as endpoints
from app.models.grant import GrantExpenditure, GrantExpenditureSource
from app.models.user import Organization, Position, User
from app.schemas.grant import GrantApplicationUpdate, GrantNoteCreate
from app.services.fundraising_service import FundraisingService
from app.services.grant_service import GrantService

pytestmark = pytest.mark.integration


@pytest.fixture
async def dept(db_session: AsyncSession):
    org = Organization(
        id=str(uuid.uuid4()),
        name="Grants Review VFD",
        slug=f"grants-review-{uuid.uuid4().hex[:8]}",
        timezone="UTC",
    )
    db_session.add(org)
    await db_session.flush()
    name = f"treasurer-{uuid.uuid4().hex[:8]}"
    user = User(
        organization_id=org.id,
        username=name,
        first_name="Tess",
        last_name="Park",
        email=f"{name}@example.com",
    )
    user.positions = [
        Position(
            organization_id=org.id,
            name="Treasurer",
            slug=f"treasurer-{uuid.uuid4().hex[:8]}",
            permissions=["fundraising.view", "fundraising.manage"],
        )
    ]
    db_session.add(user)
    await db_session.flush()
    return {"db": db_session, "org_id": org.id, "user": user}


async def _pledged_gift(dept):
    service = FundraisingService(dept["db"])
    donor = await service.create_donor(
        dept["org_id"], {"first_name": "Maria", "last_name": "Lopez"}
    )
    pledge = await service.create_pledge(
        dept["org_id"],
        {
            "pledged_amount": Decimal("500"),
            "pledge_date": date(2026, 10, 1),
            "donor_id": donor.id,
        },
        dept["user"].id,
    )
    gift = await service.create_donation(
        dept["org_id"],
        {
            "amount": Decimal("100"),
            "donation_date": datetime(2026, 11, 6, tzinfo=timezone.utc),
            "payment_method": "check",
            "payment_status": "completed",
            "donor_id": donor.id,
            "pledge_id": pledge.id,
        },
        dept["user"].id,
    )
    return service, donor, pledge, gift


def _while_waiting(monkeypatch, service, method: str, *statements):
    """Another edit commits while ``method`` waits for its lock."""
    real = getattr(service, method)

    async def locked(*args, **kwargs):
        for sql, params in statements:
            await service.db.execute(text(sql), params)
        return await real(*args, **kwargs)

    monkeypatch.setattr(service, method, locked)


class TestTwoEditsOfOneGift:
    async def test_the_old_amount_comes_off_the_pledge_once(self, dept, monkeypatch):
        service, _, pledge, gift = await _pledged_gift(dept)
        gift_id, pledge_id = gift.id, pledge.id
        # A request reads the pledge for the first time under its lock.
        dept["db"].expire(pledge)
        _while_waiting(
            monkeypatch,
            service,
            "_lock_pledges",
            ("UPDATE donations SET amount = 200 WHERE id = :id", {"id": gift_id}),
            (
                "UPDATE pledges SET fulfilled_amount = 200 WHERE id = :id",
                {"id": pledge_id},
            ),
        )

        await service.update_donation(
            gift_id, dept["org_id"], {"amount": Decimal("150")}
        )

        await dept["db"].refresh(pledge)
        assert pledge.fulfilled_amount == Decimal("150")

    async def test_a_gift_moved_meanwhile_is_refused(self, dept, monkeypatch):
        service, _, _, gift = await _pledged_gift(dept)
        other = await service.create_donor(
            dept["org_id"], {"first_name": "Sam", "last_name": "Ito"}
        )
        _while_waiting(
            monkeypatch,
            service,
            "_lock_pledges",
            (
                "UPDATE donations SET donor_id = :donor, pledge_id = NULL"
                " WHERE id = :id",
                {"donor": other.id, "id": gift.id},
            ),
        )

        with pytest.raises(ValueError, match="changed while you were saving"):
            await service.update_donation(
                gift.id, dept["org_id"], {"amount": Decimal("150")}
            )
        await dept["db"].refresh(gift)
        assert gift.amount == Decimal("100")


async def _application(dept, **fields):
    service = GrantService(dept["db"])
    application = await service.create_application(
        dept["org_id"],
        {"grant_program_name": "AFG", "grant_agency": "FEMA", **fields},
        dept["user"].id,
    )
    return service, application


async def _line(dept, service, application, description):
    return await service.create_budget_item(
        application.id,
        dept["org_id"],
        {
            "category": "equipment",
            "description": description,
            "amount_budgeted": Decimal("1000"),
        },
    )


class TestTwoMovesOfOneExpenditure:
    async def _moved(self, dept, monkeypatch):
        service, application = await _application(dept)
        first = await _line(dept, service, application, "Masks")
        second = await _line(dept, service, application, "Radios")
        spent = await service.create_expenditure(
            application.id,
            dept["org_id"],
            {
                "description": "Mask",
                "amount": Decimal("40"),
                "expenditure_date": date(2026, 11, 6),
                "budget_item_id": first.id,
            },
            dept["user"].id,
        )
        import app.services.grant_service as module

        real = module.lock_lines

        async def locked(db, *args, **kwargs):
            await db.execute(
                text("UPDATE grant_expenditures SET budget_item_id = :b WHERE id = :i"),
                {"b": second.id, "i": spent.id},
            )
            return await real(db, *args, **kwargs)

        monkeypatch.setattr(module, "lock_lines", locked)
        return service, spent

    async def test_an_edit_is_refused(self, dept, monkeypatch):
        service, spent = await self._moved(dept, monkeypatch)
        with pytest.raises(ValueError, match="changed while you were saving"):
            await service.update_expenditure(
                spent.id, {"amount": Decimal("50")}, dept["org_id"]
            )

    async def test_a_delete_is_refused(self, dept, monkeypatch):
        service, spent = await self._moved(dept, monkeypatch)
        with pytest.raises(ValueError, match="changed while you were saving"):
            await service.delete_expenditure(spent.id, dept["org_id"])


class TestPledgesOfOneDonor:
    async def test_the_endpoint_lists_only_theirs(self, dept):
        service, donor, pledge, _ = await _pledged_gift(dept)
        other = await service.create_donor(
            dept["org_id"], {"first_name": "Sam", "last_name": "Ito"}
        )
        await service.create_pledge(
            dept["org_id"],
            {
                "pledged_amount": Decimal("20"),
                "pledge_date": date(2026, 10, 1),
                "donor_id": other.id,
            },
            dept["user"].id,
        )

        rows = await endpoints.list_pledges(
            status_filter=None,
            campaign_id=None,
            donor_id=uuid.UUID(donor.id),
            pagination=PaginationParams(skip=0, limit=100),
            db=dept["db"],
            current_user=dept["user"],
        )
        assert [str(row.id) for row in rows] == [pledge.id]


class TestReopenedTask:
    async def _completed(self, dept):
        service, application = await _application(dept)
        task = await service.create_compliance_task(
            application.id,
            dept["org_id"],
            {
                "task_type": "performance_report",
                "title": "Q4 report",
                "due_date": date(2027, 1, 15),
            },
            dept["user"].id,
        )
        task = await service.update_compliance_task(
            task.id, {"status": "completed"}, dept["user"].id, dept["org_id"]
        )
        assert task.completed_date is not None
        return service, task

    async def test_loses_its_completion_date(self, dept):
        service, task = await self._completed(dept)
        task = await service.update_compliance_task(
            task.id, {"status": "in_progress"}, dept["user"].id, dept["org_id"]
        )
        assert task.completed_date is None

    async def test_an_edit_that_leaves_it_completed_keeps_the_date(self, dept):
        service, task = await self._completed(dept)
        done = task.completed_date
        task = await service.update_compliance_task(
            task.id, {"title": "Q4 progress report"}, dept["user"].id, dept["org_id"]
        )
        assert task.completed_date == done


class TestWhatASaveReturns:
    async def test_an_application_save_keeps_the_finance_document(
        self, dept, monkeypatch
    ):
        service, application = await _application(dept)
        dept["db"].add(
            GrantExpenditure(
                application_id=application.id,
                description="PR-2026-0001",
                amount=Decimal("40"),
                expenditure_date=date(2026, 11, 6),
                source=GrantExpenditureSource.FINANCE,
                created_by=dept["user"].id,
            )
        )
        await dept["db"].flush()

        async def refs(db, org_id, rows):
            from types import SimpleNamespace

            return {
                row.id: SimpleNamespace(number="PR-2026-0001", id=str(uuid.uuid4()))
                for row in rows
            }

        monkeypatch.setattr(endpoints, "finance_document_refs", refs)
        saved = await endpoints.update_application(
            application_id=uuid.UUID(application.id),
            data=GrantApplicationUpdate(priority="high"),
            db=dept["db"],
            current_user=dept["user"],
        )
        assert [e.finance_document_number for e in saved.expenditures] == [
            "PR-2026-0001"
        ]

    async def test_a_new_note_names_its_author(self, dept):
        _, application = await _application(dept)
        note = await endpoints.create_note(
            app_id=uuid.UUID(application.id),
            data=GrantNoteCreate(content="Called the program officer."),
            db=dept["db"],
            current_user=dept["user"],
        )
        assert note.created_by_name == "Tess Park"


class TestReportFigures:
    async def test_waived_tasks_are_counted(self, dept):
        service, application = await _application(dept)
        for status in ("waived", "completed", "pending"):
            task = await service.create_compliance_task(
                application.id,
                dept["org_id"],
                {
                    "task_type": "other",
                    "title": status,
                    "due_date": date.today() + timedelta(days=30),
                },
                dept["user"].id,
            )
            if status != "pending":
                await service.update_compliance_task(
                    task.id, {"status": status}, dept["user"].id, dept["org_id"]
                )

        dept["db"].expire(application)
        summary = (await service.get_grant_report(dept["org_id"]))["compliance_summary"]
        assert summary["waived"] == 1
        assert (
            summary["total_tasks"]
            == 3
            == sum(summary[k] for k in ("completed", "overdue", "pending", "waived"))
        )


class TestDatesInOrder:
    async def test_a_campaign_cannot_end_before_it_starts(self, dept):
        service = FundraisingService(dept["db"])
        dates = {"start_date": date(2026, 6, 1), "end_date": date(2026, 5, 1)}
        base = {
            "name": "Boot drive",
            "campaign_type": "general",
            "goal_amount": Decimal("100"),
        }
        with pytest.raises(ValueError, match="end date cannot be before"):
            await service.create_campaign(
                dept["org_id"], {**base, **dates}, dept["user"].id
            )
        campaign = await service.create_campaign(
            dept["org_id"],
            {**base, "start_date": date(2026, 6, 1)},
            dept["user"].id,
        )
        with pytest.raises(ValueError, match="end date cannot be before"):
            await service.update_campaign(
                campaign.id, dept["org_id"], {"end_date": date(2026, 5, 1)}
            )

    async def test_a_grant_cannot_end_before_it_starts(self, dept):
        with pytest.raises(ValueError, match="end date cannot be before"):
            await _application(
                dept,
                grant_start_date=date(2026, 6, 1),
                grant_end_date=date(2026, 5, 1),
            )
        service, application = await _application(
            dept, grant_start_date=date(2026, 6, 1)
        )
        with pytest.raises(ValueError, match="end date cannot be before"):
            await service.update_application(
                application.id,
                dept["org_id"],
                {"grant_end_date": date(2026, 5, 1)},
                dept["user"].id,
            )


class TestAwardRange:
    async def test_the_largest_award_cannot_be_below_the_smallest(self, dept):
        service = GrantService(dept["db"])
        base = {"name": "AFG", "agency": "FEMA", "category": "equipment"}
        with pytest.raises(ValueError, match="largest award cannot be below"):
            await service.create_opportunity(
                dept["org_id"],
                {
                    **base,
                    "typical_award_min": Decimal("500"),
                    "typical_award_max": Decimal("100"),
                },
                dept["user"].id,
            )
        opportunity = await service.create_opportunity(
            dept["org_id"],
            {**base, "typical_award_min": Decimal("500")},
            dept["user"].id,
        )
        with pytest.raises(ValueError, match="largest award cannot be below"):
            await service.update_opportunity(
                opportunity.id, dept["org_id"], {"typical_award_max": Decimal("100")}
            )


class TestDashboardTasks:
    async def test_every_task_due_is_listed(self, dept):
        service, application = await _application(dept)
        for number in range(12):
            await service.create_compliance_task(
                application.id,
                dept["org_id"],
                {
                    "task_type": "other",
                    "title": f"Report {number}",
                    "due_date": date.today() + timedelta(days=number),
                },
                dept["user"].id,
            )
        dashboard = await service.get_dashboard_data(dept["org_id"])
        assert len(dashboard["compliance_tasks_due"]) == 12
