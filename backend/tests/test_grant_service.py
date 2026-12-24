"""
Tests for the grant service (app/services/grant_service.py).

Focus on the date-driven compliance-task generation (_generate_compliance_tasks)
— how many periodic performance reports are created for each reporting
frequency, the closeout report (the entered final-report
date, else 120 days after the grant ends), and the equipment-inventory task —
plus the budget-item spent/remaining recompute. DB mocked; no MySQL.
"""

from datetime import date
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock

import pytest

from app.models.grant import GrantExpenditure, GrantExpenditureSource
from app.services.grant_service import GrantService


@pytest.fixture(autouse=True)
def _department_today(monkeypatch):
    """The service asks the org for its date; answer with the same
    ``date.today()`` the fixtures here are built from."""
    monkeypatch.setattr(
        "app.services.grant_service.resolve_org_today",
        AsyncMock(return_value=date.today()),
    )


def _scalar(value):
    return MagicMock(scalar=MagicMock(return_value=value))


def _one(obj):
    return MagicMock(scalar_one_or_none=MagicMock(return_value=obj))


def _application(
    freq="quarterly",
    start=date(2026, 1, 1),
    end=date(2026, 12, 31),
    category=None,
    already_generated=False,
    final_report_due=None,
):
    return SimpleNamespace(
        id="app-1",
        organization_id="org-1",
        opportunity_id="opp-1" if category else None,
        final_report_due=final_report_due,
        reporting_frequency=SimpleNamespace(value=freq) if freq else None,
        grant_start_date=start,
        grant_end_date=end,
        # The generator looks the category up by opportunity_id; this is what
        # that lookup answers.
        opportunity_category=category,
        compliance_tasks_generated=already_generated,
    )


async def _generate(application):
    """Run the generator and return the objects added to the session."""
    db = MagicMock()
    db.add = MagicMock()
    # The one query it makes: the linked opportunity's category.
    db.scalar = AsyncMock(return_value=application.opportunity_category)
    await GrantService(db)._generate_compliance_tasks(application, "user-1")
    return [c.args[0] for c in db.add.call_args_list]


def _by_type(added, task_type):
    return [t for t in added if getattr(t, "task_type", None) == task_type]


class TestComplianceTaskGeneration:
    async def test_quarterly_creates_three_reports_plus_closeout(self):
        added = await _generate(_application(freq="quarterly"))
        reports = _by_type(added, "performance_report")
        assert [r.due_date for r in reports] == [
            date(2026, 4, 1),
            date(2026, 7, 1),
            date(2026, 10, 1),
        ]
        closeout = _by_type(added, "closeout_report")
        assert len(closeout) == 1
        # 2 CFR 200.344: 120 days after the period of performance ends.
        assert closeout[0].due_date == date(2027, 4, 30)

    async def test_an_entered_final_report_date_is_when_closeout_is_due(self):
        added = await _generate(_application(final_report_due=date(2027, 2, 15)))
        (closeout,) = _by_type(added, "closeout_report")
        assert closeout.due_date == date(2027, 2, 15)

    async def test_a_final_report_date_alone_is_enough_for_closeout(self):
        added = await _generate(
            _application(end=None, final_report_due=date(2027, 2, 15))
        )
        (closeout,) = _by_type(added, "closeout_report")
        assert closeout.due_date == date(2027, 2, 15)

    async def test_monthly_creates_eleven_reports(self):
        added = await _generate(_application(freq="monthly"))
        assert len(_by_type(added, "performance_report")) == 11

    async def test_annual_creates_no_interior_reports(self):
        # start+1yr == 2027-01-01 which is past the 2026-12-31 end -> none.
        added = await _generate(_application(freq="annual"))
        assert len(_by_type(added, "performance_report")) == 0
        assert len(_by_type(added, "closeout_report")) == 1

    async def test_no_frequency_only_closeout(self):
        added = await _generate(_application(freq=None))
        assert len(_by_type(added, "performance_report")) == 0
        assert len(_by_type(added, "closeout_report")) == 1

    async def test_no_end_date_skips_reports_and_closeout(self):
        added = await _generate(_application(freq="quarterly", end=None))
        assert _by_type(added, "performance_report") == []
        assert _by_type(added, "closeout_report") == []

    async def test_equipment_grant_adds_inventory_task(self):
        added = await _generate(_application(category="equipment"))
        assert len(_by_type(added, "equipment_inventory")) == 1

    async def test_non_equipment_grant_has_no_inventory_task(self):
        added = await _generate(_application(category="training"))
        assert _by_type(added, "equipment_inventory") == []

    async def test_compliance_note_added_when_tasks_created(self):
        added = await _generate(_application(freq="quarterly"))
        notes = [t for t in added if getattr(t, "note_type", None) is not None]
        assert len(notes) == 1

    async def test_plain_string_frequency_renders_without_crash(self):
        # After a PUT sets reporting_frequency, the attribute is a plain str
        # (Literal schema field) until the row is refreshed from the DB —
        # reading `.value` off it used to raise AttributeError -> 500. The
        # report description must render the frequency via _status_value.
        app = _application(freq="quarterly")
        app.reporting_frequency = "quarterly"  # plain str, not enum-like
        added = await _generate(app)
        reports = _by_type(added, "performance_report")
        assert len(reports) == 3
        assert "quarterly" in reports[0].description

    async def test_skips_regeneration_on_a_second_award(self):
        # An awarded -> active -> awarded round-trip re-enters this method.
        # If it already ran for this application, it must add nothing
        # rather than appending a duplicate set.
        added = await _generate(
            _application(freq="quarterly", category="equipment", already_generated=True)
        )
        assert added == []

    async def test_manually_created_task_of_the_same_type_does_not_suppress_generation(
        self,
    ):
        # Codex (PR #1904 review): task_type is fully client-chosen on manual
        # creation, with no application-status restriction — an officer's
        # own pre-award "performance_report" task must not be mistaken for
        # a prior run of this method. Only the dedicated flag gates it.
        app = _application(freq="quarterly")
        added = await _generate(app)
        assert len(_by_type(added, "performance_report")) == 3

    async def test_sets_the_flag_after_generating(self):
        app = _application(freq="quarterly")
        await _generate(app)
        assert app.compliance_tasks_generated is True


class TestUpdateBudgetItemSpent:
    async def test_sets_spent_and_remaining(self):
        item = SimpleNamespace(
            id="b1",
            amount_budgeted=1000,
            amount_spent=0,
            amount_committed=100,
            amount_remaining=0,
        )
        db = MagicMock()
        # The grant's row is locked first, then the item, then the (also
        # locking) SUM read.
        db.execute = AsyncMock(side_effect=[MagicMock(), _one(item), _scalar(300)])
        await GrantService(db)._update_budget_item_spent("b1", "org-1")
        assert item.amount_spent == 300
        assert item.amount_remaining == 600

    async def test_missing_or_out_of_org_item_is_noop(self):
        db = MagicMock()
        db.execute = AsyncMock(return_value=_one(None))
        # Should not raise, and must not attempt the SUM query: the grant's
        # row and the item are the only reads.
        await GrantService(db)._update_budget_item_spent("b1", "org-1")
        assert db.execute.await_count == 2


class TestExpenditureBudgetItemLockOrdering:
    """Codex (PR #1904 review): GrantExpenditure.budget_item_id is a FK
    column, so inserting/updating an expenditure before locking its budget
    item takes an implicit shared FK-check lock on the parent ahead of the
    exclusive FOR UPDATE lock the recompute takes — two concurrent
    expenditures against the same budget item deadlock. The budget item
    lock must happen before the expenditure is added to the session."""

    async def test_create_locks_budget_item_before_adding_expenditure(self):
        order = []

        async def execute(stmt, *_a, **_kw):
            order.append(("execute", str(stmt)))
            result = MagicMock()
            result.scalar_one_or_none.return_value = "ok"
            return result

        db = MagicMock()
        db.execute = execute
        db.add = MagicMock(side_effect=lambda obj: order.append(("add", obj)))
        db.flush = AsyncMock(side_effect=lambda: order.append(("flush", None)))
        db.refresh = AsyncMock()

        svc = GrantService(db)
        svc.get_application = AsyncMock(return_value=SimpleNamespace(id="app-1"))
        svc._budget_item_in_application = AsyncMock(return_value=True)
        svc._update_budget_item_spent = AsyncMock()

        await svc.create_expenditure(
            "app-1", "org-1", {"budget_item_id": "b1", "amount": 100}, "user-1"
        )

        add_index = next(i for i, (kind, _) in enumerate(order) if kind == "add")
        lock_calls = [stmt for kind, stmt in order[:add_index] if kind == "execute"]
        # The grant's row, then the item: the order every grant-money path
        # takes (grant_charges.lock_grants_of_lines).
        assert len(lock_calls) == 2
        assert all("FOR UPDATE" in stmt for stmt in lock_calls)
        assert lock_calls[0].lower().startswith("select grant_applications.id")
        assert lock_calls[1].lower().startswith("select grant_budget_items.id")

    async def test_update_locks_old_and_new_budget_items_before_flush(self):
        expenditure = GrantExpenditure(
            id="e1",
            application_id="app-1",
            budget_item_id="bOLD",
            amount=50,
            source=GrantExpenditureSource.MANUAL,
        )
        order = []

        async def execute(stmt, *_a, **_kw):
            order.append(str(stmt))
            result = MagicMock()
            result.scalar_one_or_none.return_value = expenditure
            return result

        db = MagicMock()
        db.execute = execute
        db.refresh = AsyncMock()
        db.flush = AsyncMock(side_effect=lambda: order.append("FLUSH"))
        svc = GrantService(db)
        svc._budget_item_in_application = AsyncMock(return_value=True)
        svc._update_budget_item_spent = AsyncMock()

        await svc.update_expenditure("e1", {"budget_item_id": "bNEW"}, "org-1")

        flush_index = order.index("FLUSH")
        pre_flush = order[:flush_index]
        lock_stmts = [s for s in pre_flush if "FOR UPDATE" in s]
        # The grant's row, then both items in one sorted lock.
        assert len(lock_stmts) == 2
        assert lock_stmts[0].lower().startswith("select grant_applications.id")
        assert lock_stmts[1].lower().startswith("select grant_budget_items.id")

    async def test_delete_locks_the_grant_and_item_before_the_delete(self):
        # The DELETE locks the expenditure row; a covered approval on the same
        # grant holds the grant's row and waits for that one. Taking the grant
        # and the item first keeps every path in the one order.
        expenditure = SimpleNamespace(
            id="e1",
            application_id="app-1",
            budget_item_id="b1",
            amount=50,
            source=GrantExpenditureSource.MANUAL,
        )
        order = []

        async def execute(stmt, *_a, **_kw):
            order.append(str(stmt))
            result = MagicMock()
            result.scalar_one_or_none.return_value = expenditure
            return result

        db = MagicMock()
        db.execute = execute
        db.refresh = AsyncMock()
        db.delete = AsyncMock(side_effect=lambda obj: order.append("DELETE"))
        db.flush = AsyncMock(side_effect=lambda: order.append("FLUSH"))
        svc = GrantService(db)
        svc._update_budget_item_spent = AsyncMock()

        assert await svc.delete_expenditure("e1", "org-1")

        delete_index = order.index("DELETE")
        lock_stmts = [s for s in order[:delete_index] if "FOR UPDATE" in s]
        assert len(lock_stmts) == 2
        assert lock_stmts[0].lower().startswith("select grant_applications.id")
        assert lock_stmts[1].lower().startswith("select grant_budget_items.id")
        svc._update_budget_item_spent.assert_awaited_once_with("b1", "org-1")


class TestSubresourceOrgScoping:
    """Budget items, expenditures, and compliance tasks are sub-resources of a
    grant application. The fundraising.manage permission is not org-specific,
    so their update/delete-by-id methods must scope to the caller's org via the
    parent application — otherwise a manager in org A can mutate org B's
    financial records by guessing a UUID (cross-org IDOR)."""

    @pytest.mark.parametrize(
        "make_call",
        [
            lambda s: s.update_budget_item("x", {"amount_budgeted": 1}, "org-A"),
            lambda s: s.delete_budget_item("x", "org-A"),
            lambda s: s.update_expenditure("x", {"amount": 1}, "org-A"),
            lambda s: s.delete_expenditure("x", "org-A"),
            lambda s: s.update_compliance_task("x", {"title": "t"}, "u1", "org-A"),
            lambda s: s.delete_compliance_task("x", "org-A"),
        ],
    )
    async def test_mutator_query_joins_application_and_filters_org(self, make_call):
        from sqlalchemy.dialects import mysql

        captured = []

        async def cap(stmt, *a, **k):
            captured.append(stmt)
            result = MagicMock()
            # No row matches once the org filter is applied → safe no-op.
            result.scalar_one_or_none.return_value = None
            return result

        db = MagicMock()
        db.execute = AsyncMock(side_effect=cap)
        db.flush = AsyncMock()
        db.delete = AsyncMock()

        out = await make_call(GrantService(db))
        assert out is None or out is False

        sql = str(captured[0].compile(dialect=mysql.dialect())).lower()
        assert "grant_applications" in sql  # scoped through the parent
        assert "organization_id" in sql

    async def test_list_notes_rejects_foreign_application(self):
        # _application_in_org resolves nothing for this org -> reject, don't leak.
        db = MagicMock()
        db.execute = AsyncMock(return_value=_one(None))
        with pytest.raises(ValueError, match="Application not found"):
            await GrantService(db).list_notes("app-x", "org-A")

    async def test_list_budget_items_rejects_foreign_application(self):
        db = MagicMock()
        db.execute = AsyncMock(return_value=_one(None))
        with pytest.raises(ValueError, match="Application not found"):
            await GrantService(db).list_budget_items("app-x", "org-A")

    async def test_list_expenditures_rejects_foreign_application(self):
        db = MagicMock()
        db.execute = AsyncMock(return_value=_one(None))
        with pytest.raises(ValueError, match="Application not found"):
            await GrantService(db).list_expenditures("app-x", "org-A")

    async def test_create_note_rejects_foreign_application(self):
        db = MagicMock()
        db.execute = AsyncMock(return_value=_one(None))
        db.add = MagicMock()
        db.flush = AsyncMock()
        with pytest.raises(ValueError, match="Application not found"):
            await GrantService(db).create_note("app-x", {"content": "x"}, "u1", "org-A")


class TestApplicationFkValidation:
    """GF-6: linked_campaign_id / assigned_to on an application must be in
    the caller's org (stored-only FKs — dangling/mis-attributed).
    ``approved_by`` is not an application field (only ``GrantExpenditure``
    has one, and it's response-only there), so it is not validated here."""

    async def test_create_rejects_foreign_assigned_to(self):
        # opportunity_id + linked_campaign_id absent (skipped); assigned_to
        # present -> its in-org lookup returns nothing -> reject.
        db = MagicMock()
        db.execute = AsyncMock(side_effect=[_one(None)])
        db.add = MagicMock()
        db.flush = AsyncMock()
        with pytest.raises(ValueError, match="Invalid Assigned user"):
            await GrantService(db).create_application(
                "org-1", {"assigned_to": "uFOREIGN"}, "u1"
            )

    async def test_create_rejects_foreign_linked_campaign(self):
        db = MagicMock()
        db.execute = AsyncMock(side_effect=[_one(None)])
        db.add = MagicMock()
        db.flush = AsyncMock()
        with pytest.raises(ValueError, match="Invalid Linked campaign"):
            await GrantService(db).create_application(
                "org-1", {"linked_campaign_id": "cFOREIGN"}, "u1"
            )


class TestUpdateComplianceTaskHardening:
    """B14 pass-2: update_compliance_task must validate a client-supplied
    assigned_to in-org (XC-1 — the create schema can't set it, but the update
    schema can), and must read task_type via _status_value so a plain-str
    Literal value doesn't 500 when a task is completed."""

    @staticmethod
    def _task():
        return SimpleNamespace(
            id="t1",
            application_id="app-1",
            title="Audit",
            task_type="audit",  # plain str (Literal schema field), not enum
            status="pending",
            completed_date=None,
            assigned_to=None,
        )

    async def test_rejects_foreign_assigned_to(self):
        task = self._task()
        db = MagicMock()
        # 1st execute: in-org task fetch. 2nd: assert_in_org lookup -> None.
        db.execute = AsyncMock(side_effect=[_one(task), _one(None)])
        db.add = MagicMock()
        db.flush = AsyncMock()
        with pytest.raises(ValueError, match="Invalid Assigned user"):
            await GrantService(db).update_compliance_task(
                "t1", {"assigned_to": "uFOREIGN"}, "u1", "org-A"
            )

    async def test_complete_with_plain_str_task_type_does_not_crash(self):
        task = self._task()
        db = MagicMock()
        db.execute = AsyncMock(side_effect=[_one(task)])  # assigned_to omitted
        db.add = MagicMock()
        db.flush = AsyncMock()
        db.refresh = AsyncMock()
        out = await GrantService(db).update_compliance_task(
            "t1", {"status": "completed"}, "u1", "org-A"
        )
        assert out is task
        assert task.status == "completed"
        # Completion note added, task_type read safely off the plain str.
        notes = [c.args[0] for c in db.add.call_args_list]
        assert len(notes) == 1
        assert notes[0].note_metadata["task_type"] == "audit"


class TestListPagination:
    """GF-35: every list_* method applies skip/limit in SQL rather than
    fetching the whole org-wide table and slicing in Python (Checklist #6 —
    an unbounded list endpoint). A mocked session can't prove the *row
    count* is bounded, but it can prove the LIMIT/OFFSET clause the
    endpoint's `pagination.skip`/`pagination.limit` feed actually reaches
    the compiled statement, which is the part a regression would silently
    drop (e.g. reverting to `results[skip:skip+limit]` in Python)."""

    @staticmethod
    def _scalars(items):
        r = MagicMock()
        r.scalars.return_value.all.return_value = items
        r.scalars.return_value.unique.return_value.all.return_value = items
        return r

    @classmethod
    async def _compiled_sql(cls, coro):
        from sqlalchemy.dialects import mysql

        captured = []

        async def execute(stmt, *_a, **_kw):
            captured.append(stmt)
            return cls._scalars([])

        db = MagicMock()
        db.execute = execute
        await coro(db)
        assert captured, "list method never executed a query"
        return str(
            captured[-1].compile(
                dialect=mysql.dialect(), compile_kwargs={"literal_binds": True}
            )
        ).lower()

    # MySQL's dialect renders LIMIT/OFFSET as a single clause,
    # `LIMIT <offset>, <count>` — there is no separate "offset" keyword to
    # assert on.

    async def test_list_opportunities_applies_skip_and_limit(self):
        sql = await self._compiled_sql(
            lambda db: GrantService(db).list_opportunities("org-1", skip=10, limit=5)
        )
        assert "limit 10, 5" in sql

    async def test_list_applications_applies_skip_and_limit(self):
        sql = await self._compiled_sql(
            lambda db: GrantService(db).list_applications("org-1", skip=20, limit=7)
        )
        assert "limit 20, 7" in sql

    async def test_list_compliance_tasks_applies_skip_and_limit(self):
        sql = await self._compiled_sql(
            lambda db: GrantService(db).list_compliance_tasks("org-1", skip=3, limit=6)
        )
        assert "limit 3, 6" in sql

    async def test_list_opportunities_defaults_are_bounded(self):
        # No caller passes skip/limit explicitly except the endpoint layer —
        # the defaults themselves must still bound the query, not fetch
        # everything (an unbounded query would compile with no LIMIT clause
        # at all).
        sql = await self._compiled_sql(
            lambda db: GrantService(db).list_opportunities("org-1")
        )
        assert "limit 0, 100" in sql

    async def test_list_budget_items_applies_skip_and_limit(self):
        async def execute(stmt, *_a, **_kw):
            if not hasattr(execute, "calls"):
                execute.calls = 0
            execute.calls += 1
            if execute.calls == 1:
                # Lightweight existence check, resolving the parent
                # application id in-org.
                return _one("app-1")
            execute.captured = stmt
            return self._scalars([])

        db = MagicMock()
        db.execute = execute
        await GrantService(db).list_budget_items("app-1", "org-1", skip=2, limit=4)
        from sqlalchemy.dialects import mysql

        sql = str(
            execute.captured.compile(
                dialect=mysql.dialect(), compile_kwargs={"literal_binds": True}
            )
        ).lower()
        assert "limit 2, 4" in sql

    # --- Codex finding 1 (GF-35 follow-up): every ORDER BY above must end
    # with the model's id as a tie-breaker, or two executions of the same
    # paginated query can order tied rows differently and a page can
    # duplicate or drop rows. ---

    @staticmethod
    def _order_by_clause(sql: str) -> str:
        return sql.split("order by", 1)[1].split("limit", 1)[0].strip()

    async def test_list_opportunities_orders_by_id_last(self):
        sql = await self._compiled_sql(
            lambda db: GrantService(db).list_opportunities("org-1")
        )
        assert self._order_by_clause(sql).endswith("grant_opportunities.id asc")

    async def test_list_applications_orders_by_id_last(self):
        sql = await self._compiled_sql(
            lambda db: GrantService(db).list_applications("org-1")
        )
        assert self._order_by_clause(sql).endswith("grant_applications.id asc")

    async def test_list_compliance_tasks_orders_by_id_last(self):
        sql = await self._compiled_sql(
            lambda db: GrantService(db).list_compliance_tasks("org-1")
        )
        assert self._order_by_clause(sql).endswith("grant_compliance_tasks.id asc")

    async def test_list_budget_items_orders_by_id_last(self):
        async def execute(stmt, *_a, **_kw):
            if not hasattr(execute, "calls"):
                execute.calls = 0
            execute.calls += 1
            if execute.calls == 1:
                return _one("app-1")
            execute.captured = stmt
            return self._scalars([])

        db = MagicMock()
        db.execute = execute
        await GrantService(db).list_budget_items("app-1", "org-1")
        from sqlalchemy.dialects import mysql

        sql = str(
            execute.captured.compile(
                dialect=mysql.dialect(), compile_kwargs={"literal_binds": True}
            )
        ).lower()
        assert self._order_by_clause(sql).endswith("grant_budget_items.id asc")

    async def test_list_expenditures_orders_by_id_last(self):
        async def execute(stmt, *_a, **_kw):
            if not hasattr(execute, "calls"):
                execute.calls = 0
            execute.calls += 1
            if execute.calls == 1:
                return _one("app-1")
            execute.captured = stmt
            return self._scalars([])

        db = MagicMock()
        db.execute = execute
        await GrantService(db).list_expenditures("app-1", "org-1")
        from sqlalchemy.dialects import mysql

        sql = str(
            execute.captured.compile(
                dialect=mysql.dialect(), compile_kwargs={"literal_binds": True}
            )
        ).lower()
        assert self._order_by_clause(sql).endswith("grant_expenditures.id asc")

    async def test_list_notes_orders_by_id_last(self):
        async def execute(stmt, *_a, **_kw):
            if not hasattr(execute, "calls"):
                execute.calls = 0
            execute.calls += 1
            if execute.calls == 1:
                return _one("app-1")
            execute.captured = stmt
            return self._scalars([])

        db = MagicMock()
        db.execute = execute
        await GrantService(db).list_notes("app-1", "org-1")
        from sqlalchemy.dialects import mysql

        sql = str(
            execute.captured.compile(
                dialect=mysql.dialect(), compile_kwargs={"literal_binds": True}
            )
        ).lower()
        assert self._order_by_clause(sql).endswith("grant_notes.id asc")


class TestListDoesNotEagerLoadParent:
    """Codex finding 2 (GF-35 follow-up): list_budget_items/list_expenditures/
    list_notes must not resolve their parent application via
    get_application(), whose loader options eager-load every budget item,
    expenditure, compliance task and note on the application regardless of
    the page size requested — defeating the pagination fix for exactly
    these three routes. A lightweight existence-only check
    (_application_in_org) replaces it."""

    @staticmethod
    def _exists_then_empty_page():
        async def execute(stmt, *_a, **_kw):
            if not hasattr(execute, "calls"):
                execute.calls = 0
            execute.calls += 1
            if execute.calls == 1:
                return _one("app-1")
            r = MagicMock()
            r.scalars.return_value.all.return_value = []
            return r

        return execute

    async def test_list_budget_items_does_not_call_get_application(self):
        db = MagicMock()
        db.execute = self._exists_then_empty_page()
        svc = GrantService(db)
        svc.get_application = AsyncMock(
            side_effect=AssertionError("get_application should not be called")
        )
        await svc.list_budget_items("app-1", "org-1")
        svc.get_application.assert_not_called()

    async def test_list_expenditures_does_not_call_get_application(self):
        db = MagicMock()
        db.execute = self._exists_then_empty_page()
        svc = GrantService(db)
        svc.get_application = AsyncMock(
            side_effect=AssertionError("get_application should not be called")
        )
        await svc.list_expenditures("app-1", "org-1")
        svc.get_application.assert_not_called()

    async def test_list_notes_does_not_call_get_application(self):
        db = MagicMock()
        db.execute = self._exists_then_empty_page()
        svc = GrantService(db)
        svc.get_application = AsyncMock(
            side_effect=AssertionError("get_application should not be called")
        )
        await svc.list_notes("app-1", "org-1")
        svc.get_application.assert_not_called()

    async def test_list_budget_items_existence_check_has_no_child_eager_load(self):
        # The parent-check query must be a bare id/org lookup on
        # grant_applications, not a query that joins or otherwise pulls in
        # any of the application's child collections.
        captured = []

        async def execute(stmt, *_a, **_kw):
            captured.append(stmt)
            if len(captured) == 1:
                return _one("app-1")
            r = MagicMock()
            r.scalars.return_value.all.return_value = []
            return r

        db = MagicMock()
        db.execute = execute
        await GrantService(db).list_budget_items("app-1", "org-1")

        from sqlalchemy.dialects import mysql

        sql = str(
            captured[0].compile(
                dialect=mysql.dialect(), compile_kwargs={"literal_binds": True}
            )
        ).lower()
        assert "grant_applications.id" in sql
        assert "organization_id" in sql
        for child_table in (
            "grant_budget_items",
            "grant_expenditures",
            "grant_compliance_tasks",
            "grant_notes",
        ):
            assert child_table not in sql


class TestListApplicationsDoesNotEagerLoadChildren:
    """Codex finding 3 (GF-35 follow-up): list_applications() must not carry
    selectinload options for budget_items/compliance_tasks. Those loaders
    each issue their own follow-up query fetching every child row for every
    application on the page — unbounded by the page's LIMIT — and
    GrantApplicationListResponse (the response model for this route)
    serializes neither collection, so the extra queries buy nothing but
    memory that scales with child history."""

    async def test_query_carries_no_child_loader_options(self):
        captured = []

        async def execute(stmt, *_a, **_kw):
            captured.append(stmt)
            r = MagicMock()
            r.scalars.return_value.unique.return_value.all.return_value = []
            return r

        db = MagicMock()
        db.execute = execute
        await GrantService(db).list_applications("org-1")

        assert captured, "list_applications never executed a query"
        stmt = captured[-1]
        loaded_paths = " ".join(str(opt.path) for opt in stmt._with_options)
        for child_relationship in ("budget_items", "compliance_tasks"):
            assert child_relationship not in loaded_paths


if __name__ == "__main__":  # pragma: no cover
    raise SystemExit(pytest.main([__file__, "-v"]))


class TestGrantReportIsExact:
    """GF-9: grant money is summed as Decimal, so cents add up exactly."""

    async def test_cents_sum_exactly(self):
        from decimal import Decimal

        from app.models.grant import ApplicationStatus

        def _app(requested, awarded, spent, category_spent):
            return SimpleNamespace(
                amount_requested=Decimal(requested),
                amount_awarded=Decimal(awarded),
                application_status=ApplicationStatus.AWARDED,
                expenditures=[SimpleNamespace(amount=Decimal(spent))],
                budget_items=[
                    SimpleNamespace(
                        category="equipment", amount_spent=Decimal(category_spent)
                    )
                ],
                compliance_tasks=[],
            )

        # Each column as floats sums to 0.30000000000000004.
        applications = [
            _app("0.10", "0.10", "0.10", "0.10"),
            _app("0.20", "0.20", "0.20", "0.20"),
        ]
        result = MagicMock()
        result.scalars.return_value.unique.return_value.all.return_value = applications
        db = MagicMock()
        db.execute = AsyncMock(return_value=result)

        out = await GrantService(db).get_grant_report("org-1")

        assert out["total_requested"] == 0.3
        assert out["total_awarded"] == 0.3
        assert out["total_spent"] == 0.3
        assert out["spending_by_category"] == {"equipment": 0.3}

    async def test_spending_on_no_line_is_its_own_category(self):
        from decimal import Decimal

        from app.models.grant import ApplicationStatus

        application = SimpleNamespace(
            amount_requested=Decimal("100"),
            amount_awarded=Decimal("100"),
            application_status=ApplicationStatus.AWARDED,
            expenditures=[
                SimpleNamespace(amount=Decimal("30.25")),
                SimpleNamespace(amount=Decimal("12.50")),
            ],
            budget_items=[
                SimpleNamespace(category="equipment", amount_spent=Decimal("30.25"))
            ],
            compliance_tasks=[],
        )
        result = MagicMock()
        result.scalars.return_value.unique.return_value.all.return_value = [application]
        db = MagicMock()
        db.execute = AsyncMock(return_value=result)

        out = await GrantService(db).get_grant_report("org-1")

        assert out["spending_by_category"] == {"equipment": 30.25, "unassigned": 12.5}
        assert sum(out["spending_by_category"].values()) == out["total_spent"]
