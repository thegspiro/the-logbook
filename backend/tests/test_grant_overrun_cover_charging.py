"""Grant overrun cover: availability, the short check, the cover picker and
the checks on the account named to cover a grant line."""

import uuid
from decimal import Decimal

import pytest
from sqlalchemy import select

from app.models.audit import AuditLog
from app.models.finance import (
    Budget,
    BudgetCategory,
    ChargeAccess,
    CheckRequest,
    CheckRequestStatus,
    FiscalYearStatus,
    PurchaseRequest,
    PurchaseRequestStatus,
)
from app.schemas.finance import CheckRequestUpdate, PurchaseRequestUpdate
from app.services import grant_charges
from app.services.finance_service import FinanceService
from tests.test_finance_budget_owners import _client
from tests.test_finance_budget_owners import _org as _dept_org
from tests.test_finance_budget_owners import _position, _user, _year
from tests.test_grant_finance_charges import _grant

D = Decimal

NOT_FOUND = "That budget line was not found."
NO_OWNER = "That budget line has no owner to approve covering this request."
OWN_LINE = "You answer for that budget line, so it cannot cover your own request."
GRANT_ONLY = "A second account only covers a grant line."
RESTRICTED = "This budget line is restricted."


async def _line(
    db, org_id, year_id, category_id, created_by, owner_position_id=None, amount="500"
):
    budget = Budget(
        organization_id=org_id,
        fiscal_year_id=year_id,
        category_id=category_id,
        created_by=created_by,
        amount_budgeted=D(amount),
        owner_position_id=owner_position_id,
    )
    db.add(budget)
    await db.flush()
    return budget


@pytest.fixture
async def env(db_session):
    db = db_session
    org_id = await _dept_org(db, "covercharge")
    other_org = await _dept_org(db, "coverother")
    treasurer_pos = await _position(
        db, org_id, "Treasurer", ["finance.view", "finance.manage"]
    )
    member_pos = await _position(db, org_id, "Member", ["finance.request"])
    qm_pos = await _position(db, org_id, "Quartermaster", ["finance.request"])
    chief_pos = await _position(db, org_id, "Chief", [])
    foreign_pos = await _position(db, other_org, "Their Chief", [])
    treasurer = await _user(db, org_id, "treasurer", [treasurer_pos])
    member = await _user(db, org_id, "member", [member_pos])
    quartermaster = await _user(db, org_id, "quartermaster", [member_pos, qm_pos])

    year = _year(org_id, "FY2026", FiscalYearStatus.ACTIVE, treasurer.id, 2026)
    their_year = _year(other_org, "FY2026", FiscalYearStatus.ACTIVE, treasurer.id, 2026)
    open_cat = BudgetCategory(organization_id=org_id, name="Gear")
    restricted_cat = BudgetCategory(
        organization_id=org_id,
        name="Brass",
        charge_access=ChargeAccess.RESTRICTED,
        owner_position_id=chief_pos,
    )
    plain_cat = BudgetCategory(organization_id=org_id, name="Misc")
    their_cat = BudgetCategory(organization_id=other_org, name="Theirs")
    db.add_all([year, their_year, open_cat, restricted_cat, plain_cat, their_cat])
    await db.flush()

    owned = await _line(db, org_id, year.id, open_cat.id, treasurer.id, chief_pos)
    qm_owned = await _line(db, org_id, year.id, open_cat.id, treasurer.id, qm_pos)
    ownerless = await _line(db, org_id, year.id, plain_cat.id, treasurer.id)
    restricted = await _line(db, org_id, year.id, restricted_cat.id, treasurer.id)
    their_line = await _line(
        db, other_org, their_year.id, their_cat.id, treasurer.id, foreign_pos
    )
    _, (grant_line, short_line) = await _grant(
        db, org_id, awarded="1000", budgets=("300", "400")
    )
    await db.flush()
    return {
        "org_id": org_id,
        "year": year.id,
        "treasurer": treasurer,
        "member": member,
        "quartermaster": quartermaster,
        "owned": owned.id,
        "qm_owned": qm_owned.id,
        "ownerless": ownerless.id,
        "restricted": restricted.id,
        "theirs": their_line.id,
        "grant_line": grant_line.id,
        "short_line": short_line.id,
    }


@pytest.mark.integration
class TestAvailableFor:
    async def test_available_is_the_lesser_of_line_and_award(self, db_session):
        application, (line, other) = await _grant(
            db_session,
            await _dept_org(db_session, "avail"),
            awarded="500",
            budgets=("300", "400"),
        )
        other.amount_committed = D("380")
        other.amount_remaining = D("20")
        await db_session.flush()
        # Award left is 500 - 380 = 120; the line alone has 300.
        got = await grant_charges.available_for(
            db_session, application.organization_id, line.id
        )
        assert got == D("120")

    async def test_the_line_decides_when_it_is_the_lesser(self, db_session):
        application, (line,) = await _grant(
            db_session,
            await _dept_org(db_session, "avail2"),
            awarded="5000",
            budgets=("300",),
        )
        got = await grant_charges.available_for(
            db_session, application.organization_id, line.id
        )
        assert got == D("300")

    async def test_no_award_means_the_line_alone_decides(self, db_session):
        application, (line,) = await _grant(
            db_session, await _dept_org(db_session, "avail3"), budgets=("300",)
        )
        application.amount_awarded = None
        await db_session.flush()
        got = await grant_charges.available_for(
            db_session, application.organization_id, line.id
        )
        assert got == D("300")

    async def test_available_never_negative(self, db_session):
        application, (line,) = await _grant(
            db_session,
            await _dept_org(db_session, "avail4"),
            awarded="100",
            budgets=("300",),
        )
        line.amount_committed = D("400")
        line.amount_remaining = D("-100")
        await db_session.flush()
        got = await grant_charges.available_for(
            db_session, application.organization_id, line.id
        )
        assert got == D("0")

    async def test_a_line_in_another_org_is_not_found(self, db_session, env):
        with pytest.raises(ValueError, match="Grant line not found"):
            await grant_charges.available_for(
                db_session, str(uuid.uuid4()), env["grant_line"]
            )


@pytest.mark.integration
class TestShortfallCheck:
    async def test_says_short_without_figures(self, db_session, env):
        async with _client(db_session, env["member"]) as client:
            resp = await client.post(
                f"/finance/grant-lines/{env['grant_line']}/shortfall-check",
                json={"amount": "301.00"},
            )
        assert resp.status_code == 200, resp.text
        assert resp.json() == {"short": True}
        assert set(resp.json()) == {"short"}

    async def test_exactly_the_available_is_not_short(self, db_session, env):
        async with _client(db_session, env["member"]) as client:
            resp = await client.post(
                f"/finance/grant-lines/{env['grant_line']}/shortfall-check",
                json={"amount": "300.00"},
            )
        assert resp.json() == {"short": False}

    async def test_an_unknown_line_is_404(self, db_session, env):
        async with _client(db_session, env["member"]) as client:
            resp = await client.post(
                f"/finance/grant-lines/{uuid.uuid4()}/shortfall-check",
                json={"amount": "1"},
            )
        assert resp.status_code == 404

    async def test_a_member_without_the_request_grant_is_refused(self, db_session, env):
        bystander_pos = await _position(db_session, env["org_id"], "Nobody", [])
        bystander = await _user(db_session, env["org_id"], "nobody", [bystander_pos])
        async with _client(db_session, bystander) as client:
            resp = await client.post(
                f"/finance/grant-lines/{env['grant_line']}/shortfall-check",
                json={"amount": "1"},
            )
        assert resp.status_code == 403


async def _checks(client, line_id, times, amount="1.00"):
    return [
        (
            await client.post(
                f"/finance/grant-lines/{line_id}/shortfall-check",
                json={"amount": amount},
            )
        ).status_code
        for _ in range(times)
    ]


@pytest.mark.integration
class TestShortfallCheckAllowance:
    """Owner decision of 2026-12-21: a yes/no answer still lets a requester
    narrow down a line's balance by asking again and again, so a member gets
    ten checks a line a day and every check is audit-logged."""

    async def test_the_eleventh_check_on_a_line_is_refused(self, db_session, env):
        async with _client(db_session, env["member"]) as client:
            codes = await _checks(client, env["grant_line"], 10)
            refused = await client.post(
                f"/finance/grant-lines/{env['grant_line']}/shortfall-check",
                json={"amount": "1.00"},
            )
        assert codes == [200] * 10
        assert refused.status_code == 429
        assert refused.json()["detail"] == (
            "Too many checks on this grant line today. Save the request and "
            "Finance will review the amount."
        )

    async def test_another_spelling_of_the_lines_id_shares_its_allowance(
        self, db_session, env
    ):
        # MySQL matches ids case-insensitively, so an upper-cased id finds the
        # same line; it must not find a fresh allowance with it.
        async with _client(db_session, env["member"]) as client:
            codes = await _checks(client, env["grant_line"], 10)
            refused = await client.post(
                f"/finance/grant-lines/{env['grant_line'].upper()}/shortfall-check",
                json={"amount": "1.00"},
            )
        assert codes == [200] * 10
        assert refused.status_code == 429

    async def test_the_audit_names_the_lines_stored_id(self, db_session, env):
        async with _client(db_session, env["member"]) as client:
            await _checks(client, env["grant_line"].upper(), 1)
        row = (
            await db_session.execute(
                select(AuditLog).where(
                    AuditLog.event_type == "finance.grant_line_shortfall_checked",
                    AuditLog.user_id == str(env["member"].id),
                )
            )
        ).scalar_one()
        assert row.event_data["grant_line_id"] == env["grant_line"]

    async def test_another_line_or_member_keeps_its_own_allowance(
        self, db_session, env
    ):
        async with _client(db_session, env["member"]) as client:
            await _checks(client, env["grant_line"], 11)
            other_line = await _checks(client, env["short_line"], 1)
        async with _client(db_session, env["quartermaster"]) as client:
            other_member = await _checks(client, env["grant_line"], 1)
        assert other_line == [200]
        assert other_member == [200]

    async def test_a_viewer_of_grant_figures_is_not_limited(self, db_session, env):
        async with _client(db_session, env["treasurer"]) as client:
            codes = await _checks(client, env["grant_line"], 12)
        assert codes == [200] * 12

    async def test_each_check_is_audited_by_ids(self, db_session, env):
        async with _client(db_session, env["member"]) as client:
            await _checks(client, env["grant_line"], 1, amount="301.00")
            await _checks(client, env["grant_line"], 1, amount="20.00")
        rows = (
            (
                await db_session.execute(
                    select(AuditLog)
                    .where(
                        AuditLog.event_type == "finance.grant_line_shortfall_checked",
                        AuditLog.user_id == str(env["member"].id),
                    )
                    .order_by(AuditLog.id)
                )
            )
            .scalars()
            .all()
        )
        assert [row.event_data for row in rows] == [
            {"grant_line_id": env["grant_line"], "amount": "301.00", "short": True},
            {"grant_line_id": env["grant_line"], "amount": "20.00", "short": False},
        ]


@pytest.mark.integration
class TestCoverLines:
    async def test_cover_lines_leave_out_ownerless_and_own_lines(self, db_session, env):
        async with _client(db_session, env["quartermaster"]) as client:
            resp = await client.get(
                "/finance/cover-lines", params={"fiscal_year_id": env["year"]}
            )
        assert resp.status_code == 200, resp.text
        rows = resp.json()
        ids = {row["id"] for row in rows}
        assert env["owned"] in ids
        assert env["ownerless"] not in ids
        # The quartermaster owns this one, so it cannot cover their own request.
        assert env["qm_owned"] not in ids
        # Restricted to the Chief for a member who is not one.
        assert env["restricted"] not in ids
        assert env["theirs"] not in ids
        assert set(rows[0]) == {"id", "name", "categoryName"}

    async def test_a_manager_sees_a_restricted_line(self, db_session, env):
        async with _client(db_session, env["treasurer"]) as client:
            resp = await client.get(
                "/finance/cover-lines", params={"fiscal_year_id": env["year"]}
            )
        ids = {row["id"] for row in resp.json()}
        assert env["owned"] in ids
        assert env["qm_owned"] in ids


@pytest.mark.integration
class TestCoverLineRefusals:
    async def _check(self, db, env, cover_id, user=None, **kwargs):
        user = user or env["member"]
        await FinanceService(db)._assert_cover_line_allowed(
            env["org_id"], user.id, cover_id, **kwargs
        )

    async def test_an_allowed_line_passes(self, db_session, env):
        await self._check(db_session, env, env["owned"])

    async def test_cover_line_refusals(self, db_session, env):
        with pytest.raises(ValueError, match=NOT_FOUND):
            await self._check(db_session, env, env["theirs"])
        with pytest.raises(ValueError, match=NOT_FOUND):
            await self._check(db_session, env, str(uuid.uuid4()))
        with pytest.raises(ValueError, match=NO_OWNER):
            await self._check(db_session, env, env["ownerless"])
        with pytest.raises(ValueError, match=OWN_LINE):
            await self._check(
                db_session, env, env["qm_owned"], user=env["quartermaster"]
            )
        with pytest.raises(ValueError, match=RESTRICTED):
            await self._check(db_session, env, env["restricted"])

    async def test_a_manager_is_not_held_to_the_charge_rule(self, db_session, env):
        await self._check(
            db_session,
            env,
            env["restricted"],
            user=env["treasurer"],
            subject_to_access=False,
        )


async def _draft(db, env, model, requester="member", **extra):
    common = dict(
        organization_id=env["org_id"],
        fiscal_year_id=env["year"],
        request_number=f"X-{uuid.uuid4().hex[:6]}",
        requested_by=env[requester].id,
    )
    extra.setdefault("grant_budget_item_id", env["grant_line"])
    if model is PurchaseRequest:
        row = PurchaseRequest(
            **common,
            title="Gloves",
            estimated_amount=D("400"),
            status=PurchaseRequestStatus.DRAFT,
            **extra,
        )
    else:
        row = CheckRequest(
            **common,
            payee_name="Acme",
            amount=D("400"),
            status=CheckRequestStatus.DRAFT,
            **extra,
        )
    db.add(row)
    await db.flush()
    return row


@pytest.mark.integration
class TestCoverOnTheDocuments:
    async def test_create_refuses_a_bad_cover(self, db_session, env):
        service = FinanceService(db_session)
        with pytest.raises(ValueError, match=NO_OWNER):
            await service.create_purchase_request(
                env["org_id"],
                env["member"].id,
                charger_id=env["member"].id,
                fiscal_year_id=env["year"],
                title="Gloves",
                estimated_amount=D("400"),
                grant_budget_item_id=env["grant_line"],
                cover_budget_id=env["ownerless"],
            )
        with pytest.raises(ValueError, match=NO_OWNER):
            await service.create_check_request(
                env["org_id"],
                env["member"].id,
                charger_id=env["member"].id,
                fiscal_year_id=env["year"],
                payee_name="Acme",
                amount=D("400"),
                grant_budget_item_id=env["grant_line"],
                cover_budget_id=env["ownerless"],
            )

    async def test_create_keeps_a_good_cover(self, db_session, env):
        pr = await FinanceService(db_session).create_purchase_request(
            env["org_id"],
            env["member"].id,
            charger_id=env["member"].id,
            fiscal_year_id=env["year"],
            title="Gloves",
            estimated_amount=D("400"),
            grant_budget_item_id=env["grant_line"],
            cover_budget_id=env["owned"],
        )
        assert pr.cover_budget_id == env["owned"]

    @pytest.mark.parametrize("model", [PurchaseRequest, CheckRequest])
    async def test_update_checks_the_merged_row(self, db_session, env, model):
        """A cover alone on the payload is fine when the stored row has the
        grant line (M1), and a bad one is refused."""
        row = await _draft(db_session, env, model)
        service = FinanceService(db_session)
        update = (
            service.update_purchase_request
            if model is PurchaseRequest
            else service.update_check_request
        )
        updated = await update(
            row.id,
            env["org_id"],
            env["member"].id,
            cover_budget_id=env["owned"],
        )
        assert updated.cover_budget_id == env["owned"]
        mine = await _draft(db_session, env, model, requester="quartermaster")
        with pytest.raises(ValueError, match=OWN_LINE):
            await update(
                mine.id,
                env["org_id"],
                env["quartermaster"].id,
                cover_budget_id=env["qm_owned"],
            )

    @pytest.mark.parametrize("model", [PurchaseRequest, CheckRequest])
    async def test_clearing_the_grant_line_beside_a_cover_is_refused(
        self, db_session, env, model
    ):
        row = await _draft(db_session, env, model, cover_budget_id=env["owned"])
        service = FinanceService(db_session)
        update = (
            service.update_purchase_request
            if model is PurchaseRequest
            else service.update_check_request
        )
        with pytest.raises(ValueError, match=GRANT_ONLY):
            await update(
                row.id,
                env["org_id"],
                env["member"].id,
                grant_budget_item_id=None,
            )

    @pytest.mark.parametrize("model", [PurchaseRequest, CheckRequest])
    async def test_a_cover_on_a_row_without_a_grant_line_is_refused(
        self, db_session, env, model
    ):
        row = await _draft(db_session, env, model, grant_budget_item_id=None)
        service = FinanceService(db_session)
        update = (
            service.update_purchase_request
            if model is PurchaseRequest
            else service.update_check_request
        )
        with pytest.raises(ValueError, match=GRANT_ONLY):
            await update(
                row.id, env["org_id"], env["member"].id, cover_budget_id=env["owned"]
            )

    async def test_submit_rechecks_after_ownership_changed(self, db_session, env):
        pr = await _draft(
            db_session, env, PurchaseRequest, cover_budget_id=env["owned"]
        )
        budget = await db_session.get(Budget, env["owned"])
        # The requester came to answer for the line after the draft was saved.
        member_pos = env["member"].positions[0].id
        budget.owner_position_id = member_pos
        await db_session.flush()
        with pytest.raises(ValueError, match=OWN_LINE):
            await FinanceService(db_session).submit_purchase_request(
                pr.id, env["org_id"], env["member"].id
            )

    async def test_check_submit_rechecks_after_ownership_changed(self, db_session, env):
        cr = await _draft(db_session, env, CheckRequest, cover_budget_id=env["owned"])
        budget = await db_session.get(Budget, env["owned"])
        budget.owner_position_id = None
        category = await db_session.get(BudgetCategory, budget.category_id)
        category.owner_position_id = None
        await db_session.flush()
        with pytest.raises(ValueError, match=NO_OWNER):
            await FinanceService(db_session).submit_check_request(
                cr.id, env["org_id"], env["member"].id
            )

    async def test_submit_uses_the_creator_when_a_manager_submits(
        self, db_session, env
    ):
        pr = await _draft(
            db_session, env, PurchaseRequest, cover_budget_id=env["owned"]
        )
        budget = await db_session.get(Budget, env["owned"])
        budget.owner_position_id = env["member"].positions[0].id
        await db_session.flush()
        with pytest.raises(ValueError, match=OWN_LINE):
            await FinanceService(db_session).submit_purchase_request(
                pr.id, env["org_id"], None
            )


@pytest.mark.unit
class TestUpdateSchemasRejectOnlyPayloadConflicts:
    @pytest.mark.parametrize("schema", [PurchaseRequestUpdate, CheckRequestUpdate])
    def test_cover_alone_is_accepted(self, schema):
        assert schema(coverBudgetId="b-1").cover_budget_id == "b-1"

    @pytest.mark.parametrize("schema", [PurchaseRequestUpdate, CheckRequestUpdate])
    @pytest.mark.parametrize("other", ["budgetId", "fundCampaignId"])
    def test_cover_beside_another_target_is_refused(self, schema, other):
        from pydantic import ValidationError

        with pytest.raises(ValidationError):
            schema(coverBudgetId="b-1", **{other: "x"})


async def _make_line_in(db, env, category, year_id=None):
    treasurer = env["treasurer"]
    owner = await _position(db, env["org_id"], f"Owner {uuid.uuid4().hex[:4]}", [])
    return await _line(
        db, env["org_id"], year_id or env["year"], category.id, treasurer.id, owner
    )


@pytest.mark.integration
class TestCoverLineCategoryAndYear:
    """Pitfall #37: each refusal below goes red if its check is removed."""

    @pytest.fixture
    async def parts(self, db_session, env):
        parent = BudgetCategory(organization_id=env["org_id"], name="Parent")
        db_session.add(parent)
        await db_session.flush()
        child = BudgetCategory(
            organization_id=env["org_id"], name="Child", parent_category_id=parent.id
        )
        db_session.add(child)
        await db_session.flush()
        return {"parent": parent, "child": child}

    @pytest.mark.parametrize("inactive", ["self", "ancestor"])
    async def test_an_inactive_category_refuses_create_and_submit(
        self, db_session, env, parts, inactive
    ):
        line = await _make_line_in(db_session, env, parts["child"])
        draft = await _draft(db_session, env, PurchaseRequest, cover_budget_id=line.id)
        draft_cr = await _draft(db_session, env, CheckRequest, cover_budget_id=line.id)
        parts["child" if inactive == "self" else "parent"].is_active = False
        await db_session.flush()
        service = FinanceService(db_session)
        with pytest.raises(ValueError, match="Parent|Child"):
            await service.create_purchase_request(
                env["org_id"],
                env["member"].id,
                charger_id=env["member"].id,
                fiscal_year_id=env["year"],
                title="Gloves",
                estimated_amount=D("400"),
                grant_budget_item_id=env["grant_line"],
                cover_budget_id=line.id,
            )
        with pytest.raises(ValueError, match="Parent|Child"):
            await service.submit_purchase_request(
                draft.id, env["org_id"], env["member"].id
            )
        with pytest.raises(ValueError, match="Parent|Child"):
            await service.submit_check_request(
                draft_cr.id, env["org_id"], env["member"].id
            )

    async def test_the_picker_leaves_out_an_inactive_line(self, db_session, env, parts):
        line = await _make_line_in(db_session, env, parts["child"])
        service = FinanceService(db_session)
        before = await service.list_cover_lines(
            env["org_id"], env["member"].id, env["year"]
        )
        assert line.id in {row["id"] for row in before}
        parts["parent"].is_active = False
        await db_session.flush()
        after = await service.list_cover_lines(
            env["org_id"], env["member"].id, env["year"]
        )
        assert line.id not in {row["id"] for row in after}

    async def test_a_different_fiscal_year_is_refused(self, db_session, env, parts):
        other_year = _year(
            env["org_id"], "FY2027", FiscalYearStatus.ACTIVE, env["treasurer"].id, 2027
        )
        db_session.add(other_year)
        await db_session.flush()
        line = await _make_line_in(db_session, env, parts["child"], other_year.id)
        service = FinanceService(db_session)
        message = "That budget line belongs to a different fiscal year."
        with pytest.raises(ValueError, match=message):
            await service.create_check_request(
                env["org_id"],
                env["member"].id,
                charger_id=env["member"].id,
                fiscal_year_id=env["year"],
                payee_name="Acme",
                amount=D("400"),
                grant_budget_item_id=env["grant_line"],
                cover_budget_id=line.id,
            )
        draft = await _draft(db_session, env, PurchaseRequest, cover_budget_id=line.id)
        with pytest.raises(ValueError, match=message):
            await service.submit_purchase_request(
                draft.id, env["org_id"], env["member"].id
            )
        ok = await _draft(db_session, env, PurchaseRequest)
        with pytest.raises(ValueError, match=message):
            await service.update_purchase_request(
                ok.id, env["org_id"], env["member"].id, cover_budget_id=line.id
            )

    async def test_a_closed_fiscal_year_is_refused(self, db_session, env, parts):
        closed = _year(
            env["org_id"], "FY2025", FiscalYearStatus.CLOSED, env["treasurer"].id, 2025
        )
        db_session.add(closed)
        await db_session.flush()
        line = await _make_line_in(db_session, env, parts["child"], closed.id)
        with pytest.raises(ValueError, match="fiscal year is closed"):
            await FinanceService(db_session)._assert_cover_line_allowed(
                env["org_id"], env["member"].id, line.id
            )
        draft = await _draft(db_session, env, CheckRequest, cover_budget_id=line.id)
        with pytest.raises(ValueError, match="fiscal year is closed|different fiscal"):
            await FinanceService(db_session).submit_check_request(
                draft.id, env["org_id"], env["member"].id
            )
