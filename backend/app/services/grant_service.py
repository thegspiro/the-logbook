"""
Grant Service

Business logic for grant opportunity management, application tracking,
budget management, expenditure logging, compliance task tracking,
and grant reporting.
"""

import re
from datetime import date, timedelta
from decimal import Decimal
from typing import Any, Dict, List, Optional

from dateutil.relativedelta import relativedelta
from sqlalchemy import case, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.audit import log_audit_event
from app.models.grant import (
    APPLICATION_STATUS_GROUPS,
    ApplicationStatus,
    ComplianceTaskStatus,
    FundraisingCampaign,
    GrantApplication,
    GrantBudgetItem,
    GrantComplianceTask,
    GrantExpenditure,
    GrantExpenditureSource,
    GrantNote,
    GrantNoteType,
    GrantOpportunity,
    GrantPriority,
    assert_status_transition,
)
from app.models.user import User
from app.services.grant_charges import (
    FinanceExpenditureReadOnlyError,
    assert_lines_uncharged,
    finance_document_refs,
    get_line_in_org,
    lock_lines,
    recompute_line_totals,
)
from app.services.money_edit_audit import audit_money_edit, snapshot
from app.utils.grant_spending import spending_warnings
from app.utils.model_updates import apply_updates, reload_updated_at
from app.utils.org_scoping import assert_current_members, assert_in_org
from app.utils.org_timezone import (
    resolve_local_range_utc,
    resolve_org_today,
)
from app.utils.sql_ordering import nulls_last_asc, nulls_last_desc
from app.utils.sql_search import LIKE_ESCAPE_CHAR, like_pattern


def _check_grant_period(start: Optional[date], end: Optional[date]) -> None:
    if start and end and end < start:
        raise ValueError("The grant's end date cannot be before its start date.")


def _check_award_range(lowest: Optional[Decimal], highest: Optional[Decimal]) -> None:
    if lowest is not None and highest is not None and highest < lowest:
        raise ValueError("The largest typical award cannot be below the smallest.")


def _status_value(value: Any) -> str:
    """Read an enum-backed column as its wire value.

    The application-status and reporting-frequency schema fields are
    ``Literal[...]`` unions of plain strings, so ``model_dump()`` hands the
    service a ``str``. Assigning that to the SQLAlchemy ``Enum`` column leaves
    the *attribute* a ``str`` until the row is refreshed from the database — the
    coercion happens on the way out, not on assignment. Reading ``.value`` off
    it therefore raises ``AttributeError`` and turns the whole request into a
    500, but only when the client actually sends the field (omitting it leaves
    the column default, a real enum member) — which is why it survived review.
    Handle both shapes rather than assuming which one is in hand.

    Duck-typed on ``.value`` rather than ``isinstance(value, Enum)`` so any
    enum-like stand-in (such as the lightweight fakes the service tests build)
    reads the same way a real member does.
    """
    return str(getattr(value, "value", value))


# Columns the applications table may be sorted by server-side (GF-33), keyed
# by the camelCase field the frontend sorts on. Priority is handled apart, by
# urgency rather than by its stored string.
APPLICATION_SORT_COLUMNS: Dict[str, Any] = {
    "grantProgramName": GrantApplication.grant_program_name,
    "grantAgency": GrantApplication.grant_agency,
    "applicationStatus": GrantApplication.application_status,
    "amountRequested": GrantApplication.amount_requested,
    "amountAwarded": GrantApplication.amount_awarded,
    "applicationDeadline": GrantApplication.application_deadline,
    "assignedTo": GrantApplication.assigned_to,
    "createdAt": GrantApplication.created_at,
}

# Days after the period of performance ends by which the closeout report is due
# when the award names no date of its own (2 CFR 200.344).
CLOSEOUT_DAYS = 120
PERFORMANCE_TASK_TYPE = "performance_report"
_PERFORMANCE_TITLE = "Performance Report #{}"
_PERFORMANCE_TEMPLATE = (
    "Include: progress toward objectives, expenditure summary, challenges "
    "encountered, equipment/services acquired, community impact."
)
CLOSEOUT_TASK_TYPE = "closeout_report"
CLOSEOUT_TASK_TITLE = "Grant Closeout Report"

_REPORT_INTERVALS: Dict[str, relativedelta] = {
    "monthly": relativedelta(months=1),
    "quarterly": relativedelta(months=3),
    "semi_annual": relativedelta(months=6),
    "annual": relativedelta(years=1),
}

# A won grant that is not finished: the statuses in which newly entered dates
# still add compliance tasks.
_TASK_BEARING_STATUSES = (
    ApplicationStatus.AWARDED,
    ApplicationStatus.ACTIVE,
    ApplicationStatus.REPORTING,
)

_OPEN_TASK_STATUSES = (
    ComplianceTaskStatus.PENDING,
    ComplianceTaskStatus.IN_PROGRESS,
    ComplianceTaskStatus.OVERDUE,
)


def _is_scheduled_performance_report(task: GrantComplianceTask) -> bool:
    """Whether the Logbook added this report, even if an officer retitled it."""
    return (
        re.fullmatch(_PERFORMANCE_TITLE.format(r"\d+"), task.title or "") is not None
        or task.report_template == _PERFORMANCE_TEMPLATE
    )


class GrantService:
    """Service for grant management"""

    def __init__(self, db: AsyncSession):
        self.db = db

    # ------------------------------------------------------------------
    # Audit helper
    # ------------------------------------------------------------------

    async def _audit(
        self,
        event_type: str,
        event_data: Dict,
        severity: str = "info",
        user_id: Optional[str] = None,
    ) -> None:
        await log_audit_event(
            db=self.db,
            event_type=event_type,
            event_category="grants",
            severity=severity,
            event_data=event_data,
            user_id=user_id,
        )

    # ------------------------------------------------------------------
    # Grant Opportunities
    # ------------------------------------------------------------------

    async def list_opportunities(
        self,
        organization_id: str,
        category: Optional[str] = None,
        active_only: bool = True,
        search: Optional[str] = None,
        skip: int = 0,
        limit: int = 100,
    ) -> List[GrantOpportunity]:
        query = select(GrantOpportunity).where(
            GrantOpportunity.organization_id == organization_id
        )
        if active_only:
            query = query.where(GrantOpportunity.is_active.is_(True))
        if category:
            query = query.where(GrantOpportunity.category == category)
        if search:
            pattern = like_pattern(search)
            query = query.where(
                (GrantOpportunity.name.ilike(pattern, escape=LIKE_ESCAPE_CHAR))
                | (GrantOpportunity.agency.ilike(pattern, escape=LIKE_ESCAPE_CHAR))
                | (GrantOpportunity.description.ilike(pattern, escape=LIKE_ESCAPE_CHAR))
            )
        # Tie-broken by id: deadline_date is frequently NULL or shared across
        # opportunities, and an unbroken ORDER BY over a paginated query has
        # no guaranteed tie order in MySQL — different pages of the same
        # query can then return duplicate or missing rows across ties.
        query = query.order_by(
            *nulls_last_asc(GrantOpportunity.deadline_date), GrantOpportunity.id.asc()
        )
        # GF-35: apply skip/limit in SQL rather than fetching the whole
        # org-wide table and slicing in Python (Pitfall/Checklist #6 — an
        # unbounded list endpoint). Ordering already happens above, so this
        # is a behavior-preserving optimization, not a semantic change.
        query = query.offset(skip).limit(limit)
        result = await self.db.execute(query)
        return list(result.scalars().all())

    async def get_opportunity(
        self, opportunity_id: str, organization_id: str, for_update: bool = False
    ) -> Optional[GrantOpportunity]:
        query = select(GrantOpportunity).where(
            GrantOpportunity.id == opportunity_id,
            GrantOpportunity.organization_id == organization_id,
        )
        if for_update:
            query = query.with_for_update().execution_options(populate_existing=True)
        result = await self.db.execute(query)
        grant_opportunity: Optional[GrantOpportunity] = result.scalar_one_or_none()
        return grant_opportunity

    @staticmethod
    def _check_opportunity(opportunity: GrantOpportunity) -> None:
        # The opportunity form refuses both of these (validateOpportunity in
        # GrantOpportunityFormPage.tsx, same wording); checked here against the
        # whole row so a direct POST, or a PUT that sends one side, cannot
        # store a backwards range or a "fixed" deadline with no date.
        low, high = opportunity.typical_award_min, opportunity.typical_award_max
        if low is not None and high is not None and high < low:
            raise ValueError("The largest award cannot be below the smallest.")
        if opportunity.deadline_type == "fixed" and opportunity.deadline_date is None:
            raise ValueError("A fixed deadline needs its date.")

    async def create_opportunity(
        self, organization_id: str, data: Dict[str, Any], user_id: str
    ) -> GrantOpportunity:
        _check_award_range(data.get("typical_award_min"), data.get("typical_award_max"))
        opportunity = GrantOpportunity(
            organization_id=organization_id,
            created_by=user_id,
            **data,
        )
        self._check_opportunity(opportunity)
        self.db.add(opportunity)
        await self.db.flush()
        await self._audit(
            "grant_opportunity_created",
            {"opportunity_id": opportunity.id, "name": opportunity.name},
            user_id=user_id,
        )
        # Server-side `created_at` / `updated_at` stay expired after the flush,
        # and the response_model requires both. Pydantic reads attributes
        # synchronously, so the lazy reload raises MissingGreenlet and the POST
        # 500s on a row it did create.
        await self.db.refresh(opportunity)
        return opportunity

    async def update_opportunity(
        self,
        opportunity_id: str,
        organization_id: str,
        data: Dict[str, Any],
    ) -> Optional[GrantOpportunity]:
        # Locked so two partial saves cannot each pass _check_opportunity
        # against the same stale row and together store a backwards range or
        # an undated fixed deadline; the second waits and checks the first's.
        opportunity = await self.get_opportunity(
            opportunity_id, organization_id, for_update=True
        )
        if not opportunity:
            return None
        if "typical_award_min" in data or "typical_award_max" in data:
            _check_award_range(
                data.get("typical_award_min", opportunity.typical_award_min),
                data.get("typical_award_max", opportunity.typical_award_max),
            )
        apply_updates(opportunity, data, skip={"organization_id", "id"})
        self._check_opportunity(opportunity)
        await self.db.flush()
        await reload_updated_at(self.db, opportunity)
        return opportunity

    # ------------------------------------------------------------------
    # Grant Applications
    # ------------------------------------------------------------------

    def _application_filters(
        self,
        organization_id: str,
        status: Optional[str] = None,
        status_group: Optional[str] = None,
        priority: Optional[str] = None,
        assigned_to: Optional[str] = None,
        search: Optional[str] = None,
    ) -> list[Any]:
        filters: list[Any] = [GrantApplication.organization_id == organization_id]
        if status:
            filters.append(GrantApplication.application_status == status)
        if status_group:
            statuses = APPLICATION_STATUS_GROUPS.get(status_group)
            if statuses is None:
                raise ValueError(
                    f"Unknown status group '{status_group}'. Expected one of: "
                    + ", ".join(sorted(APPLICATION_STATUS_GROUPS))
                )
            filters.append(
                GrantApplication.application_status.in_([s.value for s in statuses])
            )
        if priority:
            filters.append(GrantApplication.priority == priority)
        if assigned_to:
            filters.append(GrantApplication.assigned_to == assigned_to)
        if search and search.strip():
            pattern = like_pattern(search.strip())
            filters.append(
                or_(
                    GrantApplication.grant_program_name.ilike(
                        pattern, escape=LIKE_ESCAPE_CHAR
                    ),
                    GrantApplication.grant_agency.ilike(
                        pattern, escape=LIKE_ESCAPE_CHAR
                    ),
                )
            )
        return filters

    @staticmethod
    def _application_order(sort: Optional[str], order: str) -> list[Any]:
        if sort is None:
            return [GrantApplication.created_at.desc()]
        descending = order == "desc"
        if sort == "priority":
            # Most urgent first on an ascending sort, the way the table has
            # always read -- the stored string's alphabetical order would not.
            rank = case(
                (GrantApplication.priority == GrantPriority.CRITICAL, 0),
                (GrantApplication.priority == GrantPriority.HIGH, 1),
                (GrantApplication.priority == GrantPriority.MEDIUM, 2),
                else_=3,
            )
            return [rank.desc() if descending else rank.asc()]
        column = APPLICATION_SORT_COLUMNS.get(sort)
        if column is None:
            raise ValueError(
                f"Unknown sort '{sort}'. Expected one of: "
                + ", ".join(sorted([*APPLICATION_SORT_COLUMNS, "priority"]))
            )
        # Missing deadlines and amounts sort last in both directions.
        return list(nulls_last_desc(column) if descending else nulls_last_asc(column))

    async def list_applications(
        self,
        organization_id: str,
        status: Optional[str] = None,
        priority: Optional[str] = None,
        assigned_to: Optional[str] = None,
        skip: int = 0,
        limit: int = 100,
        status_group: Optional[str] = None,
        search: Optional[str] = None,
        sort: Optional[str] = None,
        order: str = "asc",
    ) -> List[GrantApplication]:
        # No eager loads here: GrantApplicationListResponse (the response
        # model for this route) serializes none of the child collections —
        # a selectinload would still issue its own follow-up query fetching
        # every budget item / compliance task for every application on the
        # page, scaling page memory with child history for data the
        # response never uses. get_application() (a single-record fetch)
        # is the one that needs them, for GrantApplicationResponse.
        query = select(GrantApplication).where(
            *self._application_filters(
                organization_id, status, status_group, priority, assigned_to, search
            )
        )
        # Tie-broken by id: created_at can collide (bulk-created applications,
        # low timestamp resolution), and an unbroken ORDER BY over a
        # paginated query has no guaranteed tie order in MySQL — different
        # pages of the same query can then return duplicate or missing rows.
        query = query.order_by(
            *self._application_order(sort, order), GrantApplication.id.asc()
        )
        # GF-35: same offset/limit fix as list_opportunities.
        query = query.offset(skip).limit(limit)
        result = await self.db.execute(query)
        return list(result.scalars().unique().all())

    async def count_applications(
        self,
        organization_id: str,
        status: Optional[str] = None,
        priority: Optional[str] = None,
        assigned_to: Optional[str] = None,
        status_group: Optional[str] = None,
        search: Optional[str] = None,
    ) -> int:
        """How many applications ``list_applications`` pages through with the
        same filters (GF-33: the page cannot page without it)."""
        result = await self.db.execute(
            select(func.count(GrantApplication.id)).where(
                *self._application_filters(
                    organization_id, status, status_group, priority, assigned_to, search
                )
            )
        )
        return int(result.scalar() or 0)

    async def get_application(
        self, application_id: str, organization_id: str, *, for_update: bool = False
    ) -> Optional[GrantApplication]:
        """Fetch a single application with every child collection eager-loaded.

        ``populate_existing=True`` is required, not cosmetic: ``update_application``
        calls this once to load the application, mutates it (adding a status-change
        note and, on award, generating compliance tasks via a bare ``application_id=``
        assignment rather than a relationship append), then the endpoint calls this
        again to "reload with fresh relationships." Without ``populate_existing``,
        the identity map hands back the same Python object with its ``grant_notes``/
        ``compliance_tasks`` collections already marked loaded from the *first* call
        — ``selectinload`` does not re-run for a collection already populated on an
        identity-mapped object — so the response would silently omit the note/tasks
        this same request just created.

        ``for_update`` locks the application's row only; the collections are
        loaded by their own statements and are not locked.
        """
        query = (
            select(GrantApplication)
            .where(
                GrantApplication.id == application_id,
                GrantApplication.organization_id == organization_id,
            )
            .options(
                selectinload(GrantApplication.budget_items),
                selectinload(GrantApplication.expenditures),
                selectinload(GrantApplication.compliance_tasks),
                selectinload(GrantApplication.grant_notes),
                selectinload(GrantApplication.opportunity),
            )
            .execution_options(populate_existing=True)
        )
        if for_update:
            query = query.with_for_update()
        result = await self.db.execute(query)
        grant_application: Optional[GrantApplication] = result.scalar_one_or_none()
        return grant_application

    async def _application_in_org(
        self, application_id: Any, organization_id: str
    ) -> bool:
        """Lightweight org-scoped existence check for a grant application.

        Used by `list_budget_items`/`list_expenditures`/`list_notes`, which
        only need to confirm the parent application belongs to the caller's
        org before running their own already-paginated child query. Calling
        `get_application()` for that check would eager-load every budget
        item, expenditure, compliance task and note on the application
        regardless of the page size requested — defeating GF-35's pagination
        fix for exactly these three routes.
        """
        result = await self.db.execute(
            select(GrantApplication.id).where(
                GrantApplication.id == application_id,
                GrantApplication.organization_id == organization_id,
            )
        )
        return result.scalar_one_or_none() is not None

    async def _opportunity_in_org(
        self, opportunity_id: Any, organization_id: str
    ) -> bool:
        """Whether a grant opportunity is in the org.

        `opportunity_id` is client-supplied and is eager-loaded into the
        application response and read by `_generate_compliance_tasks`
        (`opportunity.category`) — a foreign id would leak another org's
        opportunity fields and drive task generation, so validate it in-org.
        """
        if not opportunity_id:
            return False
        result = await self.db.execute(
            select(GrantOpportunity.id).where(
                GrantOpportunity.id == str(opportunity_id),
                GrantOpportunity.organization_id == str(organization_id),
            )
        )
        return result.scalar_one_or_none() is not None

    async def _validate_application_fks(
        self,
        data: Dict[str, Any],
        organization_id: str,
        stored_assignee: Optional[str] = None,
    ) -> None:
        """GF-6: client-supplied FK ids on an application must be in the org.

        ``opportunity_id`` was already validated (GF-4, read-leak); these two
        are stored-only FKs — a foreign ``linked_campaign_id`` / ``assigned_to``
        would persist a dangling/mis-attributed reference. ``allow_none`` so
        clearing or omitting a field is fine. (``GrantApplication`` has no
        ``approved_by`` column — that field exists only on
        ``GrantExpenditure``, and is response-only there — so it is not
        checked here.)
        """
        await assert_in_org(
            self.db,
            FundraisingCampaign,
            data.get("linked_campaign_id"),
            organization_id,
            allow_none=True,
            label="Linked campaign",
        )
        await assert_in_org(
            self.db,
            User,
            data.get("assigned_to"),
            organization_id,
            allow_none=True,
            label="Assigned user",
        )
        # The assignee must also be a current member. One already stored on
        # the application may stay after leaving, so an edit that does not
        # change the assignee still saves.
        await assert_current_members(
            self.db,
            [data.get("assigned_to")],
            organization_id,
            keep=[stored_assignee],
            label="the assignee",
        )

    async def create_application(
        self, organization_id: str, data: Dict[str, Any], user_id: str
    ) -> GrantApplication:
        if data.get("opportunity_id") and not await self._opportunity_in_org(
            data["opportunity_id"], organization_id
        ):
            raise ValueError("Grant opportunity not found")
        await self._validate_application_fks(data, organization_id)
        _check_grant_period(data.get("grant_start_date"), data.get("grant_end_date"))
        application = GrantApplication(
            organization_id=organization_id,
            created_by=user_id,
            **data,
        )
        self.db.add(application)
        await self.db.flush()

        # Create initial status note
        note = GrantNote(
            application_id=application.id,
            note_type=GrantNoteType.STATUS_CHANGE,
            content=(
                "Application created with status: "
                f"{_status_value(application.application_status)}"
            ),
            note_metadata={"new_status": _status_value(application.application_status)},
            created_by=user_id,
        )
        self.db.add(note)

        # A grant already won is entered as Awarded, Active or Reporting, and
        # nothing later moves it into Awarded, so this is its only chance to
        # get its tasks. Without dates it gets none yet, and an edit that adds
        # them finds the flag set and fills them in.
        if application.application_status in _TASK_BEARING_STATUSES:
            await self._generate_compliance_tasks(application, user_id)

        await self._audit(
            "grant_application_created",
            {
                "application_id": application.id,
                "program": application.grant_program_name,
            },
            user_id=user_id,
        )
        await self.db.flush()
        return application

    async def update_application(
        self,
        application_id: str,
        organization_id: str,
        data: Dict[str, Any],
        user_id: str,
    ) -> Optional[GrantApplication]:
        # Locked: the status, the generated-tasks flag and the dates are all read
        # here and written below, and two "awarded" updates arriving together
        # must not each generate a set of compliance tasks.
        application = await self.get_application(
            application_id, organization_id, for_update=True
        )
        if not application:
            return None

        if data.get("opportunity_id") and not await self._opportunity_in_org(
            data["opportunity_id"], organization_id
        ):
            raise ValueError("Grant opportunity not found")
        await self._validate_application_fks(
            data, organization_id, stored_assignee=application.assigned_to
        )
        if "grant_start_date" in data or "grant_end_date" in data:
            _check_grant_period(
                data.get("grant_start_date", application.grant_start_date),
                data.get("grant_end_date", application.grant_end_date),
            )

        old_status = application.application_status
        # GF-7: a status change must be a step the grant lifecycle allows
        # (APPLICATION_STATUS_TRANSITIONS) -- e.g. a closed grant cannot drop
        # back to researching. Checked before anything is written.
        if data.get("application_status") is not None:
            assert_status_transition(old_status, data["application_status"])

        # What the grant's dates called for before this edit; see
        # _add_missing_compliance_tasks.
        adds_tasks = (
            bool(application.compliance_tasks_generated)
            and old_status in _TASK_BEARING_STATUSES
        )
        called_for: List[GrantComplianceTask] = []
        old_frequency = application.reporting_frequency
        old_closeout_due: Optional[date] = None
        if adds_tasks:
            called_for = await self._standard_compliance_tasks(application, user_id)
            old_closeout_due = self._closeout_due(application)

        apply_updates(application, data, skip={"organization_id", "id"})

        if adds_tasks and application.application_status in _TASK_BEARING_STATUSES:
            await self._add_missing_compliance_tasks(
                application,
                called_for,
                old_closeout_due,
                user_id,
                cadence_changed=application.reporting_frequency != old_frequency,
            )

        # Log status change
        new_status = application.application_status
        if old_status != new_status:
            note = GrantNote(
                application_id=application.id,
                note_type=GrantNoteType.STATUS_CHANGE,
                content=(
                    f"Status changed from {_status_value(old_status)} "
                    f"to {_status_value(new_status)}"
                ),
                note_metadata={
                    "old_status": _status_value(old_status),
                    "new_status": _status_value(new_status),
                },
                created_by=user_id,
            )
            self.db.add(note)

            # Auto-generate compliance tasks when status changes to "awarded"
            if new_status == ApplicationStatus.AWARDED:
                await self._generate_compliance_tasks(application, user_id)

            await self._audit(
                "grant_application_status_changed",
                {
                    "application_id": application.id,
                    "old_status": _status_value(old_status),
                    "new_status": _status_value(new_status),
                },
                user_id=user_id,
            )

        await self.db.flush()
        return application

    @staticmethod
    def _closeout_due(application: GrantApplication) -> Optional[date]:
        """When the closeout report is due: the date entered, else the rule.

        The award's own "Final Report Due" date wins; without one, 2 CFR
        200.344 gives a recipient 120 days after the period of performance
        ends (owner decision, 2026-12-16).
        """
        if application.final_report_due:
            return application.final_report_due
        if application.grant_end_date:
            return application.grant_end_date + timedelta(days=CLOSEOUT_DAYS)
        return None

    async def _standard_compliance_tasks(
        self, application: GrantApplication, user_id: str
    ) -> List[GrantComplianceTask]:
        """The standard tasks this grant's dates and frequency call for now.

        Built, not saved: the caller decides which of them to add.
        """
        tasks: List[GrantComplianceTask] = []

        delta = _REPORT_INTERVALS.get(
            _status_value(application.reporting_frequency)
            if application.reporting_frequency
            else ""
        )
        if delta and application.grant_start_date and application.grant_end_date:
            # Each due date is counted from the start date, not from the
            # previous one: stepping from a date already clamped to a short
            # month (Jan 31 -> Feb 28) kept every later report on the 28th.
            report_num = 1
            report_date = application.grant_start_date + delta
            while report_date <= application.grant_end_date:
                tasks.append(
                    GrantComplianceTask(
                        application_id=application.id,
                        task_type=PERFORMANCE_TASK_TYPE,
                        title=_PERFORMANCE_TITLE.format(report_num),
                        description=(
                            f"Submit {_status_value(application.reporting_frequency)} "
                            f"performance report to grantor."
                        ),
                        due_date=report_date,
                        status=ComplianceTaskStatus.PENDING,
                        priority="medium",
                        reminder_days_before=14,
                        report_template=_PERFORMANCE_TEMPLATE,
                        created_by=user_id,
                    )
                )
                report_num += 1
                report_date = application.grant_start_date + delta * report_num

        closeout_due = self._closeout_due(application)
        if closeout_due:
            tasks.append(
                GrantComplianceTask(
                    application_id=application.id,
                    task_type=CLOSEOUT_TASK_TYPE,
                    title=CLOSEOUT_TASK_TITLE,
                    description=(
                        "Submit final closeout report with complete financial "
                        "accounting and project outcomes."
                    ),
                    due_date=closeout_due,
                    status=ComplianceTaskStatus.PENDING,
                    priority="high",
                    reminder_days_before=30,
                    report_template=(
                        "Include: final financial report, equipment inventory, "
                        "project outcomes, lessons learned, remaining funds "
                        "disposition."
                    ),
                    created_by=user_id,
                )
            )

        # Read by query rather than through ``application.opportunity``: on a
        # new application that relationship was never loaded, and on an edit
        # that changes the opportunity it still holds the old one.
        category = None
        if application.opportunity_id:
            category = await self.db.scalar(
                select(GrantOpportunity.category).where(
                    GrantOpportunity.id == application.opportunity_id,
                    GrantOpportunity.organization_id == application.organization_id,
                )
            )
        if category is not None and _status_value(category) in (
            "equipment",
            "vehicles",
        ):
            tasks.append(
                GrantComplianceTask(
                    application_id=application.id,
                    task_type="equipment_inventory",
                    title="Grant-Funded Equipment Inventory",
                    description=(
                        "Complete inventory of all equipment purchased with "
                        "grant funds. Include serial numbers, location, and "
                        "condition."
                    ),
                    due_date=(
                        application.grant_end_date
                        or await resolve_org_today(self.db, application.organization_id)
                    ),
                    status=ComplianceTaskStatus.PENDING,
                    priority="medium",
                    reminder_days_before=30,
                    created_by=user_id,
                )
            )
        return tasks

    def _save_generated_tasks(
        self,
        application: GrantApplication,
        tasks: List[GrantComplianceTask],
        user_id: str,
        reason: str,
    ) -> None:
        if not tasks:
            return
        for task in tasks:
            self.db.add(task)
        self.db.add(
            GrantNote(
                application_id=application.id,
                note_type=GrantNoteType.COMPLIANCE,
                content=(
                    f"Auto-generated {len(tasks)} compliance "
                    f"task{'' if len(tasks) == 1 else 's'} {reason}."
                ),
                created_by=user_id,
            )
        )

    async def _generate_compliance_tasks(
        self, application: GrantApplication, user_id: str
    ) -> None:
        """Generate the standard compliance tasks, once, on award.

        Guarded by ``compliance_tasks_generated`` on the application itself,
        not by inspecting the tasks table: an earlier version of this guard
        matched on ``task_type``, but that field is fully client-chosen on
        manual task creation (no application-status restriction), so an
        officer's own pre-award "performance_report" task would have made the
        guard believe generation already happened and suppress the real thing.

        The flag is only trustworthy under the application's row lock, which
        ``update_application`` holds: two updates arriving together would
        otherwise both read it as unset and each add a full set.
        """
        if application.compliance_tasks_generated:
            return
        application.compliance_tasks_generated = True
        self._save_generated_tasks(
            application,
            await self._standard_compliance_tasks(application, user_id),
            user_id,
            "based on grant award",
        )

    async def _add_missing_compliance_tasks(
        self,
        application: GrantApplication,
        already_called_for: List[GrantComplianceTask],
        old_closeout_due: Optional[date],
        user_id: str,
        *,
        cadence_changed: bool,
    ) -> None:
        """Add the tasks a grant's newly entered dates or frequency call for.

        Only tasks the previous dates did not already call for are added, so
        a task an officer deleted does not come back on the next edit. The
        generated closeout task follows its due date while it is still open
        and still on the date the Logbook gave it; one an officer moved by
        hand stays where they put it.

        A performance report the old dates called for is known by its number
        while the frequency stays the same: moving the start date moves every
        report, and each is still the same report. Once the frequency changes,
        report #2 means another period, so the due date is compared instead.
        A saved report is always compared by due date, since one left from an
        earlier frequency holds a number that now means another period, and an
        added report whose number is taken gets the next free one. A
        performance report an officer added themselves is another obligation
        that may share the date, so it does not stand in for the grantor's.
        """
        existing = list(
            (
                await self.db.execute(
                    select(GrantComplianceTask)
                    .where(GrantComplianceTask.application_id == application.id)
                    # A locking read: a task added while this update waited for
                    # the application's lock is not in its earlier snapshot.
                    .with_for_update()
                    .execution_options(populate_existing=True)
                )
            )
            .scalars()
            .all()
        )

        def called_for(task: GrantComplianceTask) -> Any:
            if cadence_changed and task.task_type == PERFORMANCE_TASK_TYPE:
                return task.task_type, task.due_date
            return task.task_type, task.title

        def saved(task: GrantComplianceTask) -> Any:
            if task.task_type == PERFORMANCE_TASK_TYPE:
                return task.task_type, task.due_date
            return task.task_type, task.title

        before = {called_for(task) for task in already_called_for}
        have = {
            saved(task)
            for task in existing
            if task.task_type != PERFORMANCE_TASK_TYPE
            or _is_scheduled_performance_report(task)
        }
        added = [
            task
            for task in await self._standard_compliance_tasks(application, user_id)
            if called_for(task) not in before and saved(task) not in have
        ]
        used = {task.title for task in existing}
        number = 1
        for task in added:
            if task.task_type == PERFORMANCE_TASK_TYPE and task.title in used:
                while (title := _PERFORMANCE_TITLE.format(number)) in used:
                    number += 1
                task.title = title
            used.add(task.title)
        self._save_generated_tasks(
            application,
            added,
            user_id,
            "after the grant's dates or reporting frequency changed",
        )

        closeout_due = self._closeout_due(application)
        if closeout_due and old_closeout_due and closeout_due != old_closeout_due:
            for task in existing:
                if (
                    task.task_type == CLOSEOUT_TASK_TYPE
                    and task.title == CLOSEOUT_TASK_TITLE
                    and task.due_date == old_closeout_due
                    and task.status in _OPEN_TASK_STATUSES
                ):
                    task.due_date = closeout_due

    # ------------------------------------------------------------------
    # Budget Items
    # ------------------------------------------------------------------

    async def list_budget_items(
        self,
        application_id: str,
        organization_id: str,
        skip: int = 0,
        limit: int = 100,
    ) -> List[GrantBudgetItem]:
        # Verify application belongs to org (lightweight — see
        # _application_in_org for why this must not be get_application()).
        if not await self._application_in_org(application_id, organization_id):
            raise ValueError("Application not found")
        result = await self.db.execute(
            select(GrantBudgetItem)
            .where(GrantBudgetItem.application_id == application_id)
            .order_by(GrantBudgetItem.sort_order.asc(), GrantBudgetItem.id.asc())
            .offset(skip)
            .limit(limit)
        )
        return list(result.scalars().all())

    async def create_budget_item(
        self,
        application_id: str,
        organization_id: str,
        data: Dict[str, Any],
        by: Optional[User] = None,
    ) -> GrantBudgetItem:
        app = await self.get_application(application_id, organization_id)
        if not app:
            raise ValueError("Application not found")
        if data.get("sort_order") is None:
            # The Add Budget Item dialog sends no order, and lines are listed
            # by (sort_order, id) with random ids, so a line stored at the
            # default 0 landed anywhere in the table. It goes last instead.
            highest = await self.db.scalar(
                select(func.max(GrantBudgetItem.sort_order)).where(
                    GrantBudgetItem.application_id == application_id
                )
            )
            data = {**data, "sort_order": 0 if highest is None else highest + 1}
        item = GrantBudgetItem(application_id=application_id, **data)
        # Remaining is otherwise set only when an expenditure is recorded, so
        # a new line answered null and an edited budget a stale figure.
        item.amount_remaining = Decimal(item.amount_budgeted) - Decimal(
            item.amount_spent or 0
        )
        self.db.add(item)
        await self.db.flush()
        # A full refresh, not just the timestamps: these models carry other
        # server-side defaults too (Donor alone has country, total_donated,
        # donation_count, is_anonymous and active), and every unloaded one
        # raises MissingGreenlet when the response model reads it.
        await self.db.refresh(item)
        await audit_money_edit(self.db, item, "created", by)
        return item

    async def update_budget_item(
        self,
        item_id: str,
        data: Dict[str, Any],
        organization_id: str,
        by: Optional[User] = None,
    ) -> Optional[GrantBudgetItem]:
        # Scoped by org through the parent application (a cross-org id is not
        # found), and locked: Finance approvals and payments write this line's
        # committed and spent amounts concurrently, so remaining is computed
        # from the locked row, not a snapshot from before they committed
        # (Pitfall #27).
        item = await get_line_in_org(self.db, organization_id, item_id, for_update=True)
        if not item:
            return None
        before = snapshot(item, data)
        apply_updates(item, data, skip={"application_id", "id"})
        await self.db.flush()
        await audit_money_edit(self.db, item, "updated", by, before)
        await recompute_line_totals(self.db, organization_id, item.id)
        await self.db.flush()
        await reload_updated_at(self.db, item)
        return item

    async def delete_budget_item(
        self, item_id: str, organization_id: str, by: Optional[User] = None
    ) -> bool:
        """Delete a line no Finance document charges.

        Raises ``GrantLineChargedError`` when one does. The line is locked
        first: a document being charged to it holds a shared lock on it
        through the foreign key, so the check and the delete cannot interleave
        with that insert.
        """
        item = await get_line_in_org(self.db, organization_id, item_id, for_update=True)
        if not item:
            return False
        await assert_lines_uncharged(self.db, [item.id])
        await audit_money_edit(self.db, item, "deleted", by)
        await self.db.delete(item)
        await self.db.flush()
        return True

    # ------------------------------------------------------------------
    # Expenditures
    # ------------------------------------------------------------------

    async def list_expenditures(
        self,
        application_id: str,
        organization_id: str,
        budget_item_id: Optional[str] = None,
        skip: int = 0,
        limit: int = 100,
    ) -> List[GrantExpenditure]:
        # Lightweight — see _application_in_org for why this must not be
        # get_application().
        if not await self._application_in_org(application_id, organization_id):
            raise ValueError("Application not found")
        query = select(GrantExpenditure).where(
            GrantExpenditure.application_id == application_id
        )
        if budget_item_id:
            query = query.where(GrantExpenditure.budget_item_id == budget_item_id)
        query = query.order_by(
            GrantExpenditure.expenditure_date.desc(), GrantExpenditure.id.asc()
        )
        query = query.offset(skip).limit(limit)
        result = await self.db.execute(query)
        return list(result.scalars().all())

    async def _budget_item_in_application(
        self, budget_item_id: Any, application_id: str
    ) -> bool:
        """Whether a budget item belongs to the given (org-verified) application.

        `budget_item_id` is client-supplied and feeds `_update_budget_item_spent`
        (which fetches and writes the budget item by id) — tying it to the
        already-org-scoped application prevents an expenditure from corrupting
        another org's budget line.
        """
        if not budget_item_id:
            return False
        result = await self.db.execute(
            select(GrantBudgetItem.id).where(
                GrantBudgetItem.id == str(budget_item_id),
                GrantBudgetItem.application_id == str(application_id),
            )
        )
        return result.scalar_one_or_none() is not None

    async def create_expenditure(
        self,
        application_id: str,
        organization_id: str,
        data: Dict[str, Any],
        user_id: str,
        by: Optional[User] = None,
    ) -> GrantExpenditure:
        app = await self.get_application(application_id, organization_id)
        if not app:
            raise ValueError("Application not found")
        if data.get("budget_item_id") and not await self._budget_item_in_application(
            data["budget_item_id"], application_id
        ):
            raise ValueError("Budget item not found")

        # Lock the budget item *before* inserting the expenditure below.
        # GrantExpenditure.budget_item_id is a FK — InnoDB's own FK check on
        # the INSERT takes a shared lock on the referenced budget item row,
        # held until this transaction ends. If that happened first, two
        # concurrent expenditures against the same budget item would each
        # hold a shared lock from their own FK check, then both try to
        # upgrade to the exclusive FOR UPDATE lock `_update_budget_item_spent`
        # takes below — a lock-upgrade deadlock InnoDB resolves by killing
        # one transaction (an unhandled 500, not retried). Locking first
        # gives every transaction the same acquisition order, the grant's
        # row before the line, as every Finance path takes them.
        if data.get("budget_item_id"):
            await lock_lines(self.db, organization_id, [data["budget_item_id"]])

        expenditure = GrantExpenditure(
            application_id=application_id,
            created_by=user_id,
            **data,
            # Hand entry is always manual; a Finance row is written only by
            # grant_charges, from a paid document.
            source=GrantExpenditureSource.MANUAL,
        )
        self.db.add(expenditure)
        await self.db.flush()

        # Update budget item amount_spent if linked
        if expenditure.budget_item_id:
            await self._update_budget_item_spent(
                expenditure.budget_item_id, organization_id
            )

        # Refreshed last, after the spend rollup above, which flushes again.
        # created_at / updated_at are server-side defaults, and the response
        # model requires both.
        await self.db.refresh(expenditure)
        await audit_money_edit(self.db, expenditure, "created", by)
        return expenditure

    async def spending_warnings(
        self,
        application_id: str,
        organization_id: str,
        user_id: Optional[str] = None,
        budget_item_id: Optional[str] = None,
    ) -> List[str]:
        """Warnings for a write that left the grant or a budget line overspent.

        GF-7: overspend warns and never blocks -- the money has already been
        spent when it is recorded. The warning is also written to the audit
        log, so an overspend nobody acted on is still on record.
        """
        application = await self.get_application(application_id, organization_id)
        if not application:
            return []
        warnings = spending_warnings(application, budget_item_id)
        if warnings:
            await self._audit(
                "grant_overspend_recorded",
                {
                    "application_id": application.id,
                    "budget_item_id": budget_item_id,
                    "warnings": warnings,
                },
                severity="warning",
                user_id=user_id,
            )
        return warnings

    async def update_expenditure(
        self,
        expenditure_id: str,
        data: Dict[str, Any],
        organization_id: str,
        by: Optional[User] = None,
    ) -> Optional[GrantExpenditure]:
        result = await self.db.execute(
            select(GrantExpenditure)
            .join(
                GrantApplication,
                GrantExpenditure.application_id == GrantApplication.id,
            )
            .where(
                GrantExpenditure.id == expenditure_id,
                GrantApplication.organization_id == organization_id,
            )
        )
        expenditure: Optional[GrantExpenditure] = result.scalar_one_or_none()
        if not expenditure:
            return None
        await self._refuse_finance_row(expenditure, organization_id)
        # A reassigned budget_item_id must belong to this expenditure's
        # (org-scoped) application before it feeds the recompute-write.
        if data.get("budget_item_id") and not await self._budget_item_in_application(
            data["budget_item_id"], expenditure.application_id
        ):
            raise ValueError("Budget item not found")
        old_budget_item_id = expenditure.budget_item_id
        new_budget_item_id = data.get("budget_item_id", old_budget_item_id)
        # Lock both the old and (if reassigned) new budget item before the
        # update flush below — see create_expenditure for why: an UPDATE
        # that changes budget_item_id takes the same FK-check shared lock an
        # INSERT does, ahead of the exclusive FOR UPDATE lock the recompute
        # takes below.
        await lock_lines(
            self.db,
            organization_id,
            [bid for bid in (old_budget_item_id, new_budget_item_id) if bid],
        )
        await self._refuse_moved_expenditure(expenditure, old_budget_item_id)
        before = snapshot(expenditure, data)
        apply_updates(expenditure, data, skip={"application_id", "id"})
        await self.db.flush()
        await audit_money_edit(self.db, expenditure, "updated", by, before)

        # Recalculate budget item totals
        if old_budget_item_id:
            await self._update_budget_item_spent(old_budget_item_id, organization_id)
        if (
            expenditure.budget_item_id
            and expenditure.budget_item_id != old_budget_item_id
        ):
            await self._update_budget_item_spent(
                expenditure.budget_item_id, organization_id
            )

        return expenditure

    async def _refuse_moved_expenditure(
        self, expenditure: GrantExpenditure, locked_item_id: Optional[str]
    ) -> None:
        """Refuse a write whose expenditure left the line it locked.

        Another edit can move it to a second line while this one waits for the
        first; that line would then be neither locked nor recounted.
        """
        await self.db.refresh(expenditure, ["budget_item_id"], with_for_update=True)
        if expenditure.budget_item_id != locked_item_id:
            raise ValueError(
                "This expenditure was changed while you were saving it. Reload "
                "the grant and try again."
            )

    async def _refuse_finance_row(
        self, expenditure: GrantExpenditure, organization_id: str
    ) -> None:
        if expenditure.source != GrantExpenditureSource.FINANCE:
            return
        refs = await finance_document_refs(self.db, organization_id, [expenditure])
        raise FinanceExpenditureReadOnlyError(refs.get(expenditure.id))

    async def delete_expenditure(
        self, expenditure_id: str, organization_id: str, by: Optional[User] = None
    ) -> bool:
        result = await self.db.execute(
            select(GrantExpenditure)
            .join(
                GrantApplication,
                GrantExpenditure.application_id == GrantApplication.id,
            )
            .where(
                GrantExpenditure.id == expenditure_id,
                GrantApplication.organization_id == organization_id,
            )
        )
        expenditure = result.scalar_one_or_none()
        if not expenditure:
            return False
        await self._refuse_finance_row(expenditure, organization_id)
        budget_item_id = expenditure.budget_item_id
        # The grant's row and the line before the DELETE, as create and
        # update take them: the DELETE locks the expenditure row, and a
        # covered approval on the same grant holds the grant's row while it
        # reads the grant's expenditures, so locking the grant after the
        # flush would take the two in opposite orders and deadlock.
        if budget_item_id:
            await lock_lines(self.db, organization_id, [budget_item_id])
        await self._refuse_moved_expenditure(expenditure, budget_item_id)
        await audit_money_edit(self.db, expenditure, "deleted", by)
        await self.db.delete(expenditure)
        await self.db.flush()
        if budget_item_id:
            await self._update_budget_item_spent(budget_item_id, organization_id)
        return True

    async def _update_budget_item_spent(
        self, budget_item_id: str, organization_id: str
    ) -> None:
        """Recalculate spent and remaining for a budget item.

        The locking read-then-write (Pitfall #27) now lives in
        `grant_charges.recompute_line_totals`, shared with Finance's writes.
        """
        await recompute_line_totals(self.db, organization_id, budget_item_id)

    # ------------------------------------------------------------------
    # Compliance Tasks
    # ------------------------------------------------------------------

    async def list_compliance_tasks(
        self,
        organization_id: str,
        application_id: Optional[str] = None,
        status: Optional[str] = None,
        due_before: Optional[date] = None,
        skip: int = 0,
        limit: int = 100,
    ) -> List[GrantComplianceTask]:
        query = select(GrantComplianceTask).join(GrantApplication)
        query = query.where(GrantApplication.organization_id == organization_id)
        if application_id:
            query = query.where(GrantComplianceTask.application_id == application_id)
        if status:
            query = query.where(GrantComplianceTask.status == status)
        if due_before:
            query = query.where(GrantComplianceTask.due_date <= due_before)
        # Tie-broken by id: due_date is nullable and often shared across
        # tasks generated in the same batch — see list_opportunities for why
        # an unbroken ORDER BY breaks pagination.
        query = query.order_by(
            GrantComplianceTask.due_date.asc(), GrantComplianceTask.id.asc()
        )
        query = query.offset(skip).limit(limit)
        result = await self.db.execute(query)
        return list(result.scalars().all())

    async def create_compliance_task(
        self,
        application_id: str,
        organization_id: str,
        data: Dict[str, Any],
        user_id: str,
    ) -> GrantComplianceTask:
        app = await self.get_application(application_id, organization_id)
        if not app:
            raise ValueError("Application not found")
        # XC-1: the assignee is the client's; it must be one of this
        # department's members before it is stored, as on update.
        await assert_in_org(
            self.db,
            User,
            data.get("assigned_to"),
            organization_id,
            allow_none=True,
            label="Assigned user",
        )
        # Mirrors GrantApplication.assigned_to (GF-6): a newly chosen
        # assignee must be a current member, not merely in-org.
        await assert_current_members(
            self.db,
            [data.get("assigned_to")],
            organization_id,
            label="the assignee",
        )
        if data.get("assigned_to") is not None:
            data = {**data, "assigned_to": str(data["assigned_to"])}
        task = GrantComplianceTask(
            application_id=application_id,
            created_by=user_id,
            **data,
        )
        self.db.add(task)
        await self.db.flush()
        # A full refresh, not just the timestamps: these models carry other
        # server-side defaults too (Donor alone has country, total_donated,
        # donation_count, is_anonymous and active), and every unloaded one
        # raises MissingGreenlet when the response model reads it.
        await self.db.refresh(task)
        return task

    async def update_compliance_task(
        self,
        task_id: str,
        data: Dict[str, Any],
        user_id: str,
        organization_id: str,
    ) -> Optional[GrantComplianceTask]:
        result = await self.db.execute(
            select(GrantComplianceTask)
            .join(
                GrantApplication,
                GrantComplianceTask.application_id == GrantApplication.id,
            )
            .where(
                GrantComplianceTask.id == task_id,
                GrantApplication.organization_id == organization_id,
            )
        )
        task: Optional[GrantComplianceTask] = result.scalar_one_or_none()
        if not task:
            return None

        # XC-1: a client-supplied assignee must belong to the caller's org
        # before it is persisted, on create and on update alike.
        await assert_in_org(
            self.db,
            User,
            data.get("assigned_to"),
            organization_id,
            allow_none=True,
            label="Assigned user",
        )
        # Mirrors GrantApplication.assigned_to (GF-6): a newly chosen
        # assignee must be a current member. One already on the task may
        # stay after leaving, so an edit that does not touch the assignee
        # still saves.
        await assert_current_members(
            self.db,
            [data.get("assigned_to")],
            organization_id,
            keep=[task.assigned_to],
            label="the assignee",
        )

        old_status = task.status
        apply_updates(task, data, skip={"application_id", "id"})

        # Auto-set completed_date when marking as completed
        if (
            task.status == ComplianceTaskStatus.COMPLETED
            and old_status != ComplianceTaskStatus.COMPLETED
            and not task.completed_date
        ):
            task.completed_date = await resolve_org_today(self.db, organization_id)
        elif (
            old_status == ComplianceTaskStatus.COMPLETED
            and task.status != ComplianceTaskStatus.COMPLETED
        ):
            # Reopened: finishing it again records the day that happens.
            task.completed_date = None

        # Log completion as a grant note
        if (
            task.status == ComplianceTaskStatus.COMPLETED
            and old_status != ComplianceTaskStatus.COMPLETED
        ):
            note = GrantNote(
                application_id=task.application_id,
                note_type=GrantNoteType.COMPLIANCE,
                content=f"Compliance task completed: {task.title}",
                note_metadata={
                    "task_id": task.id,
                    "task_type": _status_value(task.task_type),
                },
                created_by=user_id,
            )
            self.db.add(note)

        await self.db.flush()
        await reload_updated_at(self.db, task)
        return task

    async def delete_compliance_task(self, task_id: str, organization_id: str) -> bool:
        result = await self.db.execute(
            select(GrantComplianceTask)
            .join(
                GrantApplication,
                GrantComplianceTask.application_id == GrantApplication.id,
            )
            .where(
                GrantComplianceTask.id == task_id,
                GrantApplication.organization_id == organization_id,
            )
        )
        task = result.scalar_one_or_none()
        if not task:
            return False
        await self.db.delete(task)
        await self.db.flush()
        return True

    # ------------------------------------------------------------------
    # Grant Notes
    # ------------------------------------------------------------------

    async def list_notes(
        self,
        application_id: str,
        organization_id: str,
        skip: int = 0,
        limit: int = 100,
    ) -> List[GrantNote]:
        # Scope through the parent application so notes from another org's
        # application can't be read by guessing its id. Lightweight — see
        # _application_in_org for why this must not be get_application().
        if not await self._application_in_org(application_id, organization_id):
            raise ValueError("Application not found")
        result = await self.db.execute(
            select(GrantNote)
            .where(GrantNote.application_id == application_id)
            .order_by(GrantNote.created_at.desc(), GrantNote.id.asc())
            .offset(skip)
            .limit(limit)
        )
        return list(result.scalars().all())

    async def create_note(
        self,
        application_id: str,
        data: Dict[str, Any],
        user_id: str,
        organization_id: str,
    ) -> GrantNote:
        # Verify the application belongs to the caller's org before attaching
        # a note, otherwise a note can be written onto another org's grant.
        app = await self.get_application(application_id, organization_id)
        if not app:
            raise ValueError("Application not found")
        note = GrantNote(
            application_id=application_id,
            created_by=user_id,
            **data,
        )
        self.db.add(note)
        await self.db.flush()
        # A full refresh, not just the timestamps: these models carry other
        # server-side defaults too (Donor alone has country, total_donated,
        # donation_count, is_anonymous and active), and every unloaded one
        # raises MissingGreenlet when the response model reads it.
        await self.db.refresh(note)
        return note

    # ------------------------------------------------------------------
    # Dashboard & Reporting
    # ------------------------------------------------------------------

    async def get_dashboard_data(self, organization_id: str) -> Dict[str, Any]:
        """Aggregate data for the grants dashboard."""
        today = await resolve_org_today(self.db, organization_id)

        # Active grants (status = active or reporting)
        # The groups are shared with the applications list's status_group
        # filter, so a card's link shows the set the card counted (GF-27a).
        active_statuses = APPLICATION_STATUS_GROUPS["active"]
        active_grants_result = await self.db.execute(
            select(func.count(GrantApplication.id)).where(
                GrantApplication.organization_id == organization_id,
                GrantApplication.application_status.in_(
                    [s.value for s in active_statuses]
                ),
            )
        )
        active_grants = active_grants_result.scalar() or 0

        # Pending applications
        pending_statuses = APPLICATION_STATUS_GROUPS["pending"]
        pending_result = await self.db.execute(
            select(func.count(GrantApplication.id)).where(
                GrantApplication.organization_id == organization_id,
                GrantApplication.application_status.in_(
                    [s.value for s in pending_statuses]
                ),
            )
        )
        pending_applications = pending_result.scalar() or 0

        # Total grant funding (awarded)
        funding_result = await self.db.execute(
            select(func.coalesce(func.sum(GrantApplication.amount_awarded), 0)).where(
                GrantApplication.organization_id == organization_id,
                GrantApplication.application_status.in_(
                    [s.value for s in APPLICATION_STATUS_GROUPS["funded"]]
                ),
            )
        )
        total_grant_funding = funding_result.scalar() or Decimal("0")

        # Upcoming deadlines (opportunities within 90 days)
        from datetime import timedelta

        deadline_cutoff = today + timedelta(days=90)
        upcoming_result = await self.db.execute(
            select(GrantOpportunity)
            .where(
                GrantOpportunity.organization_id == organization_id,
                GrantOpportunity.is_active.is_(True),
                GrantOpportunity.deadline_date.isnot(None),
                GrantOpportunity.deadline_date >= today,
                GrantOpportunity.deadline_date <= deadline_cutoff,
            )
            .order_by(GrantOpportunity.deadline_date.asc())
            .limit(10)
        )
        upcoming_deadlines = list(upcoming_result.scalars().all())

        # Compliance tasks due in next 30 days, and every open one already
        # past due. A task an officer marked Overdue is still open work (the
        # reminders still email it); filtering it out hid exactly the tasks
        # most behind. No other screen lists every grant's tasks, so none is
        # left off this one.
        compliance_cutoff = today + timedelta(days=30)
        compliance_result = await self.db.execute(
            select(GrantComplianceTask)
            .join(GrantApplication)
            .where(
                GrantApplication.organization_id == organization_id,
                GrantComplianceTask.status.in_(
                    [
                        ComplianceTaskStatus.PENDING.value,
                        ComplianceTaskStatus.IN_PROGRESS.value,
                        ComplianceTaskStatus.OVERDUE.value,
                    ]
                ),
                GrantComplianceTask.due_date <= compliance_cutoff,
            )
            .order_by(GrantComplianceTask.due_date.asc(), GrantComplianceTask.id.asc())
        )
        compliance_tasks_due = list(compliance_result.scalars().all())

        # Grant pipeline summary by status
        pipeline_result = await self.db.execute(
            select(
                GrantApplication.application_status,
                func.count(GrantApplication.id),
                func.coalesce(func.sum(GrantApplication.amount_requested), 0),
            )
            .where(GrantApplication.organization_id == organization_id)
            .group_by(GrantApplication.application_status)
        )
        pipeline_summary = [
            {
                "status": row[0].value if hasattr(row[0], "value") else row[0],
                "count": row[1],
                "total_requested": float(row[2] or 0),
            }
            for row in pipeline_result.all()
        ]

        return {
            "active_grants": active_grants,
            "pending_applications": pending_applications,
            "total_grant_funding": float(total_grant_funding),
            "upcoming_deadlines": upcoming_deadlines,
            "compliance_tasks_due": compliance_tasks_due,
            "pipeline_summary": pipeline_summary,
        }

    async def get_grant_report(
        self,
        organization_id: str,
        start_date: Optional[date] = None,
        end_date: Optional[date] = None,
    ) -> Dict[str, Any]:
        """Generate a comprehensive grant report."""
        query = select(GrantApplication).where(
            GrantApplication.organization_id == organization_id
        )
        # created_at is a timestamp: bound it at the department's midnights,
        # through the whole end date (GF-24, GF-24a).
        range_start, range_end = await resolve_local_range_utc(
            self.db, organization_id, start_date, end_date
        )
        if range_start:
            query = query.where(GrantApplication.created_at >= range_start)
        if range_end:
            query = query.where(GrantApplication.created_at < range_end)

        result = await self.db.execute(
            query.options(
                selectinload(GrantApplication.budget_items),
                selectinload(GrantApplication.expenditures),
                selectinload(GrantApplication.compliance_tasks),
            )
        )
        applications = list(result.scalars().unique().all())

        # Money is summed as Decimal and converted once, at the end: a float
        # running total drifts by fractions of a cent over many rows (GF-9).
        total_requested = sum(
            (Decimal(a.amount_requested or 0) for a in applications), Decimal(0)
        )
        total_awarded = sum(
            (
                Decimal(a.amount_awarded or 0)
                for a in applications
                if a.application_status
                in (
                    ApplicationStatus.AWARDED,
                    ApplicationStatus.ACTIVE,
                    ApplicationStatus.REPORTING,
                    ApplicationStatus.CLOSED,
                )
            ),
            Decimal(0),
        )
        total_spent = sum(
            (Decimal(e.amount or 0) for a in applications for e in a.expenditures),
            Decimal(0),
        )

        awarded_count = sum(
            1
            for a in applications
            if a.application_status
            in (
                ApplicationStatus.AWARDED,
                ApplicationStatus.ACTIVE,
                ApplicationStatus.REPORTING,
                ApplicationStatus.CLOSED,
            )
        )
        denied_count = sum(
            1 for a in applications if a.application_status == ApplicationStatus.DENIED
        )
        total_decided = awarded_count + denied_count
        success_rate = (awarded_count / total_decided * 100) if total_decided > 0 else 0

        # Compliance task summary
        all_tasks = []
        for a in applications:
            all_tasks.extend(a.compliance_tasks)
        tasks_completed = sum(
            1 for t in all_tasks if t.status == ComplianceTaskStatus.COMPLETED
        )
        tasks_waived = sum(
            1 for t in all_tasks if t.status == ComplianceTaskStatus.WAIVED
        )
        # Nothing moves a task to Overdue when its due date passes; only an
        # officer does. So an open task past its due date is counted overdue
        # here, beside the ones marked so, or Overdue would read 0 while the
        # Pending figure held work a month late. Due today is not yet late.
        today = await resolve_org_today(self.db, organization_id)
        open_statuses = (ComplianceTaskStatus.PENDING, ComplianceTaskStatus.IN_PROGRESS)
        tasks_overdue = sum(
            1
            for t in all_tasks
            if t.status == ComplianceTaskStatus.OVERDUE
            or (t.status in open_statuses and t.due_date < today)
        )
        tasks_pending = sum(
            1 for t in all_tasks if t.status in open_statuses and not t.due_date < today
        )

        # Spending by budget category
        spending_by_category: Dict[str, Decimal] = {}
        for a in applications:
            for item in a.budget_items:
                cat = (
                    item.category.value
                    if hasattr(item.category, "value")
                    else item.category
                )
                spending_by_category[cat] = spending_by_category.get(
                    cat, Decimal(0)
                ) + Decimal(item.amount_spent or 0)
        # An expenditure charged to no budget line is in the total and in no
        # category, so it is named, or the bars would not add up to it.
        unassigned = total_spent - sum(spending_by_category.values(), Decimal(0))
        if unassigned:
            spending_by_category["unassigned"] = unassigned

        return {
            "total_applications": len(applications),
            "total_requested": float(total_requested),
            "total_awarded": float(total_awarded),
            "total_spent": float(total_spent),
            "success_rate": round(success_rate, 1),
            "awarded_count": awarded_count,
            "denied_count": denied_count,
            "compliance_summary": {
                "total_tasks": len(all_tasks),
                "completed": tasks_completed,
                "overdue": tasks_overdue,
                "pending": tasks_pending,
                "waived": tasks_waived,
            },
            "spending_by_category": {
                cat: float(amount) for cat, amount in spending_by_category.items()
            },
        }
