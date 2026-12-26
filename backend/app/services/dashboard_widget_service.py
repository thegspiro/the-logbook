"""Privacy-preserving aggregates for the main dashboard widgets."""

from datetime import date, datetime, time, timedelta, timezone, tzinfo
from decimal import Decimal

from sqlalchemy import ColumnElement, and_, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.event import Event, EventExternalAttendee, EventRSVP, EventType
from app.models.event_request import EventRequest, EventRequestStatus
from app.models.finance import (
    Budget,
    DuesPayment,
    ExpenseReport,
    ExpenseReportStatus,
    FiscalYear,
    FiscalYearStatus,
    MemberDues,
)
from app.models.grant import (
    CampaignStatus,
    Donation,
    FundraisingCampaign,
    FundraisingEvent,
    GrantApplication,
    GrantOpportunity,
    PaymentStatus,
)
from app.services.campaign_money import event_net
from app.services.dues_terms import dues_cutoff
from app.services.finance_service import dues_overdue_clause, expected_dues_amount
from app.utils.org_timezone import resolve_scheduling_timezone, today_in

PERIOD_LABELS = {
    "month": "This month",
    "quarter": "This quarter",
    "year": "This year",
    "rolling_30": "Rolling 30 days",
}
PUBLIC_EVENT_TYPES = [
    EventType.PUBLIC_EDUCATION.value,
    EventType.FUNDRAISER.value,
    EventType.CEREMONY.value,
    EventType.SOCIAL.value,
]
#: The event types that can open a volunteer signup sheet. Every outreach type,
#: and Recruitment (owner decision, 2026-12-12): members who work a recruitment
#: night sign up for a job the same way and are credited the hours through the
#: sheet. Recruitment is deliberately not in ``PUBLIC_EVENT_TYPES``: that list
#: decides what the Outreach Impact report, the dashboard, the guest headcount
#: reminder and CRR count as outreach, and a recruitment night is none of those.
STAFFABLE_EVENT_TYPES = [*PUBLIC_EVENT_TYPES, EventType.RECRUITMENT.value]
SHEET_TYPES_REFUSAL = (
    "Only an outreach or recruitment event can open volunteer signups: a "
    "public education, fundraiser, ceremony, social or recruitment event."
)


def outreach_event_clause(organization_id: str) -> ColumnElement[bool]:
    """The events that count as community outreach, for every screen that counts them.

    A public-facing event type, or any event a public request was scheduled
    onto — a coordinator can link a request to an existing event of any type,
    and that event is still the department answering the public. Cancelled
    events are out. The dashboard pulse card and the Outreach Impact tab
    it links to both read this, so the two cannot count different events
    (pitfall #29).
    """
    linked = select(EventRequest.event_id).where(
        EventRequest.organization_id == organization_id,
        EventRequest.event_id.is_not(None),
    )
    return and_(
        Event.organization_id == organization_id,
        Event.is_cancelled.is_(False),
        or_(Event.event_type.in_(PUBLIC_EVENT_TYPES), Event.id.in_(linked)),
    )


def counted_outreach_clause(organization_id: str) -> ColumnElement[bool]:
    """The outreach events a figure counts: ``outreach_event_clause``, published.

    Separate from the rule above because a draft outreach event is still an
    outreach event to the coordinator preparing it, who sets up its signup
    sheet and sees it on the outreach calendar. It has not been held or
    announced, so no total counts it.
    """
    return and_(outreach_event_clause(organization_id), Event.is_draft.is_not(True))


async def is_outreach_event(
    db: AsyncSession, organization_id: str, event_id: str
) -> bool:
    """Whether one event counts as outreach, by the same rule as the counts."""
    found = await db.scalar(
        select(Event.id).where(
            # Also inside outreach_event_clause; repeated here so the by-id
            # filter is visible where the id is used (CLAUDE.md pitfall #14).
            Event.organization_id == str(organization_id),
            Event.id == str(event_id),
            outreach_event_clause(str(organization_id)),
        )
    )
    return found is not None


async def can_open_signup_sheet(
    db: AsyncSession, organization_id: str, event_id: str
) -> bool:
    """Whether one event may carry a volunteer signup sheet.

    An outreach event by the rule everything else counts by, or a Recruitment
    event that is not cancelled. The one answer for the sheet's own gate and
    for what the event page offers (pitfall #29).
    """
    if await is_outreach_event(db, organization_id, event_id):
        return True
    found = await db.scalar(
        select(Event.id).where(
            Event.organization_id == str(organization_id),
            Event.id == str(event_id),
            Event.is_cancelled.is_(False),
            Event.event_type == EventType.RECRUITMENT.value,
        )
    )
    return found is not None


def period_dates(period: str, today: date) -> tuple[date, date]:
    """Inclusive-start, exclusive-end calendar dates for a safe period."""
    if period == "rolling_30":
        start = today - timedelta(days=29)
    elif period == "year":
        start = date(today.year, 1, 1)
    elif period == "quarter":
        start = date(today.year, ((today.month - 1) // 3) * 3 + 1, 1)
    else:
        start = date(today.year, today.month, 1)
    return start, today + timedelta(days=1)


def period_bounds(
    period: str, today: date, tz: tzinfo = timezone.utc
) -> tuple[datetime, datetime]:
    """The period as a UTC instant range, cut at midnight in ``tz``.

    ``today`` and ``tz`` are the department's: a month that starts at UTC
    midnight files the first evening's activity under the previous month.
    """
    start, end = period_dates(period, today)
    return (
        datetime.combine(start, time.min, tz).astimezone(timezone.utc),
        datetime.combine(end, time.min, tz).astimezone(timezone.utc),
    )


class DashboardWidgetService:
    def __init__(self, db: AsyncSession):
        self.db = db

    async def _period(
        self, organization_id: str, period: str
    ) -> tuple[date, datetime, datetime]:
        """The department's today and the period's UTC instant bounds."""
        tz = await resolve_scheduling_timezone(self.db, organization_id)
        today = today_in(tz)
        start, end = period_bounds(period, today, tz)
        return today, start, end

    async def finance(self, organization_id: str, period: str) -> dict:
        _, start, end = await self._period(organization_id, period)
        paid = await self.db.scalar(
            select(func.coalesce(func.sum(DuesPayment.amount), 0)).where(
                DuesPayment.organization_id == organization_id,
                DuesPayment.received_at >= start,
                DuesPayment.received_at < end,
                DuesPayment.reversed_at.is_(None),
            )
        )
        expenses = await self.db.scalar(
            select(func.coalesce(func.sum(ExpenseReport.total_amount), 0)).where(
                ExpenseReport.organization_id == organization_id,
                ExpenseReport.status == ExpenseReportStatus.PAID.value,
                ExpenseReport.paid_at >= start,
                ExpenseReport.paid_at < end,
            )
        )
        dues = (
            await self.db.execute(
                select(
                    func.coalesce(func.sum(expected_dues_amount()), 0),
                    func.coalesce(func.sum(MemberDues.amount_paid), 0),
                ).where(
                    MemberDues.organization_id == organization_id,
                    MemberDues.due_date >= start,
                    MemberDues.due_date < end,
                )
            )
        ).one()
        # The dues screen's rule, not the due date alone: a part-paid record
        # past its date stays PARTIAL there, so it is not counted here either.
        overdue = await self.db.scalar(
            select(func.count(MemberDues.id)).where(
                MemberDues.organization_id == organization_id,
                dues_overdue_clause(await dues_cutoff(self.db, organization_id)),
            )
        )
        budget = (
            await self.db.execute(
                select(
                    func.coalesce(func.sum(Budget.amount_budgeted), 0),
                    func.coalesce(func.sum(Budget.amount_spent), 0),
                    func.coalesce(func.sum(Budget.amount_encumbered), 0),
                )
                .join(FiscalYear, FiscalYear.id == Budget.fiscal_year_id)
                .where(
                    Budget.organization_id == organization_id,
                    FiscalYear.organization_id == organization_id,
                    FiscalYear.status == FiscalYearStatus.ACTIVE.value,
                )
            )
        ).one()
        return {
            "dues_due": dues[0],
            "dues_paid": dues[1],
            "overdue_dues": overdue or 0,
            "cash_in": paid,
            "cash_out": expenses,
            "net_cash_flow": Decimal(paid or 0) - Decimal(expenses or 0),
            "budgeted": budget[0],
            "spent": budget[1],
            "encumbered": budget[2],
        }

    async def fundraising(self, organization_id: str, period: str) -> dict:
        today, start, end = await self._period(organization_id, period)
        # Always the next thirty days, whatever period is chosen: every period
        # ends today, so a deadline still to come is never inside one.
        # Calendar-date columns compare against the period's dates, not the
        # UTC instants: those are the department's midnights, whose UTC
        # date is not the day they begin.
        first_day, day_after = period_dates(period, today)
        deadlines = await self.db.scalar(
            select(func.count(GrantOpportunity.id)).where(
                GrantOpportunity.organization_id == organization_id,
                GrantOpportunity.is_active.is_(True),
                GrantOpportunity.deadline_date >= today,
                GrantOpportunity.deadline_date <= today + timedelta(days=30),
            )
        )
        stages = dict(
            (
                await self.db.execute(
                    select(
                        GrantApplication.application_status,
                        func.count(GrantApplication.id),
                    )
                    .where(
                        GrantApplication.organization_id == organization_id,
                        GrantApplication.created_at >= start,
                        GrantApplication.created_at < end,
                    )
                    .group_by(GrantApplication.application_status)
                )
            ).all()
        )
        # The money and the goals come from the same campaigns, or a closed
        # campaign's money would read as progress toward an open one's goal.
        running = (
            FundraisingCampaign.organization_id == organization_id,
            FundraisingCampaign.status == CampaignStatus.ACTIVE.value,
            FundraisingCampaign.active.is_(True),
            FundraisingCampaign.start_date < day_after,
            (
                FundraisingCampaign.end_date.is_(None)
                | (FundraisingCampaign.end_date >= first_day)
            ),
        )
        campaign_goal = await self.db.scalar(
            select(func.coalesce(func.sum(FundraisingCampaign.goal_amount), 0)).where(
                *running
            )
        )
        campaign_raised = await self.db.scalar(
            select(func.coalesce(func.sum(Donation.amount), 0))
            .join(FundraisingCampaign, FundraisingCampaign.id == Donation.campaign_id)
            .where(
                Donation.organization_id == organization_id,
                *running,
                Donation.payment_status == PaymentStatus.COMPLETED.value,
                Donation.donation_date >= start,
                Donation.donation_date < end,
            )
        )
        # An event's money has no date of its own, so it counts on the event's.
        events_raised = await self.db.scalar(
            select(func.coalesce(func.sum(event_net()), 0))
            .join(
                FundraisingCampaign,
                FundraisingCampaign.id == FundraisingEvent.campaign_id,
            )
            .where(
                FundraisingEvent.organization_id == organization_id,
                *running,
                FundraisingEvent.event_date >= start,
                FundraisingEvent.event_date < end,
            )
        )
        return {
            "grant_deadlines_30_days": deadlines or 0,
            "application_stages": {
                str(getattr(k, "value", k)): v for k, v in stages.items()
            },
            "campaign_raised": (campaign_raised or 0) + (events_raised or 0),
            "campaign_goal": campaign_goal or 0,
        }

    async def community(self, organization_id: str, period: str) -> dict:
        _, start, end = await self._period(organization_id, period)
        public_ids = select(Event.id).where(
            counted_outreach_clause(organization_id),
            Event.start_datetime >= start,
            Event.start_datetime < end,
        )
        events = await self.db.scalar(
            select(func.count()).select_from(public_ids.subquery())
        )
        members = await self.db.scalar(
            select(func.count(EventRSVP.id)).where(
                EventRSVP.organization_id == organization_id,
                EventRSVP.checked_in.is_(True),
                EventRSVP.event_id.in_(public_ids),
            )
        )
        external = await self.db.scalar(
            select(func.count(EventExternalAttendee.id)).where(
                EventExternalAttendee.organization_id == organization_id,
                EventExternalAttendee.checked_in.is_(True),
                EventExternalAttendee.event_id.in_(public_ids),
            )
        )
        pending = await self.db.scalar(
            select(func.count(EventRequest.id)).where(
                EventRequest.organization_id == organization_id,
                EventRequest.status.in_(
                    [
                        EventRequestStatus.SUBMITTED.value,
                        EventRequestStatus.IN_PROGRESS.value,
                        EventRequestStatus.POSTPONED.value,
                    ]
                ),
            )
        )
        return {
            "public_events": events or 0,
            "member_attendees": members or 0,
            "external_attendees": external or 0,
            "pending_public_requests": pending or 0,
        }
