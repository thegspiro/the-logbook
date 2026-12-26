"""
Dashboard Endpoints

Provides aggregated statistics for the main dashboard,
including an admin-level summary for Chiefs and department leaders.
"""

import heapq
from datetime import date, datetime, time, timedelta, timezone
from typing import Annotated, Literal, Optional
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, Query, Request
from loguru import logger
from pydantic import BaseModel
from sqlalchemy import and_, case, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies import (
    get_current_active_user,
    require_permission,
    user_has_permission,
)
from app.core.audit import log_audit_event
from app.core.database import get_db
from app.core.security_middleware import get_client_ip
from app.models.admin_hours import AdminHoursEntry, AdminHoursEntryStatus
from app.models.apparatus import Apparatus
from app.models.event import Event, EventExternalAttendee, EventRSVP
from app.models.facilities import (
    FacilityComplianceChecklist,
    FacilityInspection,
    FacilityMaintenance,
)
from app.models.inventory import (
    MEDICAL_ITEM_TYPES,
    CheckOutRecord,
    EquipmentRequest,
    RequestStatus,
)
from app.models.meeting import ActionItemStatus, Meeting, MeetingActionItem
from app.models.minute import (
    ActionItem,
    MeetingMinutes,
    MinutesMeetingType,
    MinutesStatus,
)
from app.models.notification import NotificationLog
from app.models.training import (
    Shift,
    ShiftStatus,
    TrainingRecord,
    TrainingStatus,
)
from app.models.user import (
    ACTIVE_ACCOUNT_STATUSES,
    CURRENT_MEMBER_STATUSES,
    Organization,
    User,
)
from app.schemas.admin_hub import AdminAttentionItem
from app.schemas.dashboard_pulse import (
    DashboardPulseLayout,
    DashboardPulseResponse,
    resolve_pulse_layout,
    stored_layout,
)
from app.schemas.dashboard_work import (
    DashboardWork,
    DashboardWorkLayout,
    WorkAreaId,
    WorkFigure,
    WorkItem,
    merged_work_layout,
    normalize_work_layout,
    resolve_work_areas,
)
from app.schemas.outreach_goal import OutreachGoalProgress
from app.services.admin_hub_service import UNKNOWN_VALUE, AdminHubService
from app.services.apparatus_service import ApparatusService
from app.services.community_engagement_service import CommunityEngagementService
from app.services.dashboard_widget_service import (
    PERIOD_LABELS,
    DashboardWidgetService,
    counted_outreach_clause,
)
from app.services.dashboard_work_service import (
    APPARATUS_RULE,
    AREA_FIGURES,
    AREA_HUBS,
    FINANCE_DECISION_RULE,
    MAX_FIGURES,
    MEDICAL_LOTS_RULE,
    PIPELINE_RULE,
    SCREENING_GAP_RULE,
    SCREENING_RULE,
    available_areas,
    default_area_order,
    held_duties,
    rank_items,
    rule_met,
)
from app.services.equipment_check_service import EquipmentCheckService
from app.services.equipment_readiness_service import EquipmentReadinessService
from app.services.facilities_service import (
    FACILITY_COMPLIANCE_DUE_DAYS,
    FACILITY_INSPECTION_DUE_DAYS,
    FACILITY_MAINTENANCE_DUE_DAYS,
    FacilitiesService,
)
from app.services.inventory_service import InventoryService, overdue_checkout_clause
from app.services.meetings_service import member_visible_meeting
from app.services.minutes_record_service import OPEN_ITEM_STATUSES
from app.services.notifications_service import FAILED_DELIVERY_DAYS, recent_failures
from app.services.organization_service import OrganizationService
from app.services.training_compliance import (
    compute_org_compliance_pct,
    count_active_requirements,
)
from app.utils.event_queries import published_event_clause
from app.utils.hours import hours_from_minutes
from app.utils.member_names import format_display_name
from app.utils.org_timezone import local_date, resolve_org_today, scheduling_timezone

router = APIRouter()


def minutes_visibility_filter(current_user: User):
    """WHERE clause confining minutes action items to what *user* may see.

    Returns ``None`` for a ``minutes.manage`` holder (no restriction).

    MM-3 restricted draft and executive-session minutes to `minutes.manage`
    holders in the minutes module's own reads, but an action item carries that
    minutes record's free text in its ``description`` — an executive-session
    item can name a member alongside a disciplinary or legal matter. Any
    endpoint that reads `ActionItem` across the organization has to apply the
    same gate or it re-opens what MM-3 closed.

    The assignee carve-out is deliberate: an item assigned *to* the caller is
    work they are expected to do, and without it ``assigned_to_me`` would hide
    a member's own tasks from them.
    """
    if user_has_permission(current_user, "minutes.manage"):
        return None
    return or_(
        and_(
            MeetingMinutes.status == MinutesStatus.APPROVED.value,
            MeetingMinutes.meeting_type != MinutesMeetingType.EXECUTIVE.value,
        ),
        ActionItem.assignee_id == current_user.id,
    )


def meeting_visibility_filter(current_user: User):
    """WHERE clause confining meeting action items to what *user* may see.

    The meeting-side counterpart of ``minutes_visibility_filter`` above, for
    ``member_visible_meeting()`` (``meetings.py`` / ``meetings_service.py``):
    a draft meeting's notes are unratified and an executive session's are the
    disciplinary and personnel deliberations it was closed to hold, and a
    meeting action item carries that meeting's own ``description``. Returns
    ``None`` for a ``meetings.manage`` or ``minutes.manage`` holder (no
    restriction) — the same pair ``meetings.py``'s own ``_member_view_only``
    checks, so this unified feed can't read more than the Meetings API itself
    serves the same caller.

    The assignee carve-out mirrors ``minutes_visibility_filter``'s: an item
    assigned *to* the caller is work they are expected to do, and without it
    ``assigned_to_me`` would hide a member's own tasks from them.
    """
    if user_has_permission(current_user, "meetings.manage") or user_has_permission(
        current_user, "minutes.manage"
    ):
        return None
    return or_(
        member_visible_meeting(), MeetingActionItem.assigned_to == current_user.id
    )


# One definition of "open" and of "overdue" per action-item source, shared by
# the dashboard tiles that count them and by the unified feed those tiles link
# to, so the list a tile opens holds exactly the rows the tile counted
# (DASH-37, DASH-40).
def meeting_action_item_open():
    """A meeting item still to be done: ``open`` or ``in_progress``."""
    return MeetingActionItem.status.in_(
        [ActionItemStatus.OPEN.value, ActionItemStatus.IN_PROGRESS.value]
    )


def minutes_action_item_open():
    """A minutes item still to be done, as the Minutes module counts it.

    ``OPEN_ITEM_STATUSES`` includes a hand-set ``overdue``, and an item carried
    into later minutes is open there, not here — the same rule the Minutes
    page's open tile and "My action items" apply, so the dashboard tile and
    the Action Items page agree with them rather than counting a carried item
    twice.
    """
    return and_(
        ActionItem.status.in_(OPEN_ITEM_STATUSES),
        ActionItem.carried_forward_at.is_(None),
    )


def meeting_action_item_overdue(local_today: date):
    """Open meeting items due before today on the department calendar.
    ``due_date`` is a DATE."""
    return and_(
        meeting_action_item_open(),
        MeetingActionItem.due_date < local_today,
    )


def minutes_action_item_overdue(local_today: date):
    """Open minutes items due before today on the department calendar.

    A minutes ``due_date`` is the UTC midnight of the calendar day it was
    entered for, so the cut-off is the UTC midnight of the department's today.
    Comparing it with the clock instead counted an item overdue from the
    evening before it was due anywhere west of UTC — the same mistake W52-2
    fixed on the action-items page, whose Overdue card already counts this way.
    """
    return and_(
        minutes_action_item_open(),
        ActionItem.due_date < datetime.combine(local_today, time.min, timezone.utc),
    )


class AssetWidget(BaseModel):
    """A deliberately small dashboard card; never a projection of asset rows."""

    id: str
    module: str
    title: str
    count: int
    href: str
    empty_state: str
    severity: str = "neutral"


class AssetWidgetDashboard(BaseModel):
    """Permission-filtered registry of organization asset widgets."""

    widgets: list[AssetWidget]


async def _apparatus_widgets(
    db: AsyncSession, org_id: str, today: date
) -> list[AssetWidget]:
    """The fleet's readiness counts. The caller has settled who may see them."""
    fleet = await ApparatusService(db).get_fleet_summary(org_id)
    defects = await db.scalar(
        select(func.count(Apparatus.id)).where(
            Apparatus.organization_id == org_id,
            Apparatus.is_archived.is_(False),
            Apparatus.has_deficiency.is_(True),
        )
    )
    overdue_checks = await db.scalar(
        select(func.count(Apparatus.id)).where(
            Apparatus.organization_id == org_id,
            Apparatus.is_archived.is_(False),
            Apparatus.inspection_expiration < today,
        )
    )
    return [
        AssetWidget(
            id="apparatus-service-status",
            module="apparatus",
            title="Out of service",
            count=int(fleet["out_of_service_count"] + fleet["in_maintenance_count"]),
            href="/apparatus?serviceStatus=unavailable",
            empty_state="Every active apparatus is available for service.",
        ),
        AssetWidget(
            id="apparatus-defects",
            module="apparatus",
            title="Unresolved defects",
            count=int(defects or 0),
            href="/apparatus?hasDeficiency=true",
            empty_state="No active apparatus has an unresolved defect.",
            severity="danger",
        ),
        AssetWidget(
            id="apparatus-overdue-checks",
            module="apparatus",
            title="Overdue checks",
            count=int(overdue_checks or 0),
            href="/apparatus?inspection=overdue",
            empty_state="No apparatus checks are overdue.",
        ),
        AssetWidget(
            id="apparatus-maintenance",
            module="apparatus",
            title="Maintenance due",
            count=int(fleet["maintenance_due_soon"]),
            # No apparatus maintenance page is built (DASH-38, owner
            # decision 2026-11-01): the fleet board carries the figure.
            # `?maintenance=due` opens its due-maintenance list, read
            # from `get_maintenance_due` with the same 30-day window
            # as this summary count, overdue work included.
            href="/apparatus?maintenance=due",
            empty_state="No apparatus maintenance is due in the next 30 days.",
            severity="warning",
        ),
    ]


@router.get("/asset-widgets", response_model=AssetWidgetDashboard)
async def get_asset_widgets(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_active_user),
) -> AssetWidgetDashboard:
    """Return bounded asset-module counts for the Organization dashboard.

    Modules are authorized independently.  In particular, managing inventory
    does not reveal apparatus or facilities.  This response contains only
    counts and fixed links/messages, so sensitive facility fields (codes,
    accounts, budgets, leases, and similar protected data) cannot leak through
    this general dashboard endpoint.

    Each block also requires its module to be switched on for the
    organization, matching ``/operations`` and ``/widgets``.  A permission
    says the caller may see a module's figures; it does not say the
    department runs that module.  Without this gate a department that turned
    Facilities off still got compliance-deadline and work-order counts on
    everybody's dashboard, linking into pages it had chosen to retire.
    """
    org_id = str(current_user.organization_id)
    # Looked up on first use: a caller who sees no asset block costs no query.
    resolved_today: list[date] = []

    async def department_today() -> date:
        if not resolved_today:
            resolved_today.append(await resolve_org_today(db, org_id))
        return resolved_today[0]

    enabled = set(
        (
            await OrganizationService(db).get_enabled_modules(
                current_user.organization_id
            )
        ).enabled_modules
    )
    widgets: list[AssetWidget] = []

    # Two questions, the same pairing the apparatus block below documents at
    # length. Authority for these figures is `inventory.manage` or
    # `settings.manage`. But every widget here links into `/inventory*`, and
    # those routes gate on `inventory.manage` *alone*, so a delegated
    # `settings.manage` role holding no inventory grant was handed five tiles
    # whose only action is Access Denied.
    #
    # Here the destination gate is the stricter of the two and subsumes the
    # authority one, which is why this reads as a single condition rather than
    # the two the sibling blocks need. If `/inventory*` ever widens to accept
    # `settings.manage`, the `or` has to come back with it.
    if "inventory" in enabled and user_has_permission(current_user, "inventory.manage"):
        inventory = InventoryService(db)
        # Medical categories are left out to match the `/inventory?stock=low`
        # list this tile opens, which carves the medical domain out of every
        # inventory listing; Medical Supplies reports its own low stock from
        # item reorder points (W47-6).
        low_stock = await inventory.get_low_stock_items(
            org_id, exclude_item_types=MEDICAL_ITEM_TYPES
        )
        today = await department_today()
        expiring = await inventory.get_expiring_lots(
            org_id, 30, today=today, include_recalled=False
        )
        recalled = await inventory.get_recalled_shelf_lots(org_id)
        requests = await db.scalar(
            select(func.count(EquipmentRequest.id)).where(
                EquipmentRequest.organization_id == org_id,
                EquipmentRequest.status == RequestStatus.PENDING,
            )
        )
        overdue = await db.scalar(
            select(func.count(CheckOutRecord.id)).where(
                CheckOutRecord.organization_id == org_id,
                overdue_checkout_clause(datetime.now(timezone.utc)),
            )
        )
        stock_widgets: list[AssetWidget] = []
        # The item and stock room lists they open are `inventory.view`'s, which
        # managing Inventory does not include.
        if user_has_permission(current_user, "inventory.view"):
            stock_widgets = [
                AssetWidget(
                    id="inventory-low-stock",
                    module="inventory",
                    title="Low stock",
                    count=len(low_stock),
                    href="/inventory?stock=low",
                    empty_state="All stocked categories are above their reorder thresholds.",
                    severity="warning",
                ),
                AssetWidget(
                    id="inventory-expiring-lots",
                    module="inventory",
                    title="Expiring lots",
                    count=len(expiring),
                    # `/inventory/lots` has never been a route: the catch-all in
                    # App.tsx swallowed it and bounced the click back to the
                    # dashboard, so the tile read as inert. The expiring-supply
                    # page is the real destination and already defaults to a
                    # 30-day horizon, matching this count's window.
                    href="/inventory/admin/checklists/supply",
                    empty_state="No stocked lots are expired or expire in the next 30 days.",
                    severity="warning",
                ),
                AssetWidget(
                    id="inventory-recalled-lots",
                    module="inventory",
                    title="Recalled lots",
                    count=len(recalled),
                    href="/inventory/admin/checklists/supply",
                    empty_state="No recalled lots are in the stock room.",
                    severity="danger",
                ),
            ]
        widgets.extend(
            [
                *stock_widgets,
                AssetWidget(
                    id="inventory-equipment-requests",
                    module="inventory",
                    title="Equipment requests",
                    count=int(requests or 0),
                    # `/inventory/requests` is an API path, not a route; the
                    # page lives under `/inventory/admin/requests`.
                    href="/inventory/admin/requests",
                    empty_state="No equipment requests are waiting for review.",
                ),
                AssetWidget(
                    id="inventory-overdue-returns",
                    module="inventory",
                    title="Overdue returns",
                    count=int(overdue or 0),
                    href="/inventory/checkouts?status=overdue",
                    empty_state="No checkouts or property returns are overdue.",
                    severity="danger",
                ),
            ]
        )

    # Fleet readiness reporting, not the apparatus roster: every widget below
    # links into a management view, so viewing is not authority to see the
    # department's deficiency and overdue-check tallies. `apparatus.view` was a
    # baseline member grant when this gate was written and was revoked on
    # 2026-09-05, but the gate stands on what the widgets aggregate rather than
    # on who happens to hold the view grant — a department can put it back on
    # its Member position at any time.  Mirrors the inventory gate above.
    #
    # Two separate questions, and both have to hold. Authority for the tallies
    # is `apparatus.manage` or `settings.manage`, as above. But every widget
    # below links to `/apparatus`, which the route and the endpoints behind it
    # gate on `apparatus.view` OR `apparatus.manage` — so a delegated
    # `settings.manage` role holding neither is handed a tile whose only action
    # is Access Denied. The baseline `apparatus.view` masked that until
    # 2026-09-05; it no longer does.
    _may_open_apparatus = user_has_permission(
        current_user, "apparatus.view"
    ) or user_has_permission(current_user, "apparatus.manage")
    if (
        "apparatus" in enabled
        and _may_open_apparatus
        and (
            user_has_permission(current_user, "apparatus.manage")
            or user_has_permission(current_user, "settings.manage")
        )
    ):
        widgets.extend(await _apparatus_widgets(db, org_id, await department_today()))

    # Same reasoning as apparatus: `facilities.view` is a baseline member
    # grant, while overdue work orders and compliance deadlines are facility
    # management reporting.
    #
    # And the same destination-reachability pairing as the two blocks above:
    # every widget here links into `/facilities*`, which the routes gate on
    # `facilities.view` OR `facilities.manage`, so a delegated
    # `settings.manage` role holding neither was handed four tiles that answer
    # Access Denied.
    _may_open_facilities = user_has_permission(
        current_user, "facilities.view"
    ) or user_has_permission(current_user, "facilities.manage")
    if (
        "facilities" in enabled
        and _may_open_facilities
        and (
            user_has_permission(current_user, "facilities.manage")
            or user_has_permission(current_user, "settings.manage")
        )
    ):
        today = await department_today()
        # Shared with the `?status=overdue` list this tile links to.
        maintenance = await db.scalar(
            select(func.count(FacilityMaintenance.id)).where(
                *FacilitiesService.maintenance_overdue_conditions(org_id)
            )
        )
        compliance = await db.scalar(
            select(func.count(FacilityComplianceChecklist.id)).where(
                *FacilitiesService.compliance_due_conditions(
                    org_id, today, FACILITY_COMPLIANCE_DUE_DAYS
                )
            )
        )
        maintenance_due = await db.scalar(
            select(func.count(FacilityMaintenance.id)).where(
                *FacilitiesService.maintenance_due_soon_conditions(
                    org_id, today, FACILITY_MAINTENANCE_DUE_DAYS
                )
            )
        )
        inspections = await db.scalar(
            select(func.count(FacilityInspection.id)).where(
                *FacilitiesService.inspection_due_conditions(
                    org_id, today, FACILITY_INSPECTION_DUE_DAYS
                )
            )
        )
        widgets.extend(
            [
                AssetWidget(
                    id="facilities-urgent-work-orders",
                    module="facilities",
                    title="Urgent work orders",
                    count=int(maintenance or 0),
                    href="/facilities/maintenance?status=overdue",
                    empty_state="No urgent facility work orders need attention.",
                    severity="danger",
                ),
                AssetWidget(
                    id="facilities-inspections",
                    module="facilities",
                    title="Inspections due",
                    count=int(inspections or 0),
                    href="/facilities/inspections?dueWithin=30",
                    empty_state="No facility inspections are overdue or due in the next 30 days.",
                ),
                AssetWidget(
                    id="facilities-compliance",
                    module="facilities",
                    title="Compliance deadlines",
                    count=int(compliance or 0),
                    href="/facilities?compliance=due",
                    empty_state="No facility compliance deadlines are overdue or due soon.",
                    severity="warning",
                ),
                # Upcoming, not overdue: `maintenance_due_soon_conditions`
                # takes the open work "Urgent work orders" does not, so a
                # record is counted by exactly one of the two (DASH-31,
                # DASH-39). The list's `due` filter applies the same conditions.
                AssetWidget(
                    id="facilities-maintenance-due",
                    module="facilities",
                    title="Maintenance due",
                    count=int(maintenance_due or 0),
                    href="/facilities/maintenance?status=due",
                    empty_state="No facility maintenance is due in the next 30 days.",
                    severity="warning",
                ),
            ]
        )

    return AssetWidgetDashboard(widgets=widgets)


class DashboardStats(BaseModel):
    total_members: int
    active_members: int
    total_documents: int
    setup_percentage: int
    recent_events_count: int
    pending_tasks_count: int


class MainDashboardWidgets(BaseModel):
    period: str
    period_label: str
    finance: dict | None = None
    fundraising: dict | None = None
    community: dict | None = None


class AdminSummary(BaseModel):
    """Department-wide summary for Chiefs and admins.

    The module-owned figures are ``None`` rather than ``0`` when the
    department does not run the module that produces them, and the dashboard
    omits the card entirely for a ``None``. Zero is a real answer here — a
    department genuinely at 0% training compliance reads the same card — so
    returning it for "we do not run Training" would put a compliance emergency
    on the chief's dashboard for a module they switched off.
    """

    active_members: int
    inactive_members: int
    total_members: int
    # Training module
    training_completion_pct: float | None = None
    recent_training_hours: float | None = None
    upcoming_events_count: int
    # Minutes module (meeting + minutes action items, merged)
    overdue_action_items: int | None = None
    open_action_items: int | None = None
    recent_admin_hours: float
    pending_admin_hours_approvals: int


class ActionItemSummary(BaseModel):
    """Unified action item from either meetings or minutes."""

    id: str
    source: str  # "meeting" or "minutes"
    source_id: str
    description: str
    assignee_id: str | None = None
    assignee_name: str | None = None
    due_date: str | None = None
    status: str
    priority: str | None = None
    completion_notes: str | None = None
    # The meeting's title, for a meeting item. A minutes item's record is not
    # named: an assignee may see an item on minutes they cannot read (W52-7).
    source_title: str | None = None
    # A minutes item carried into later minutes is closed here and open there.
    carried_forward: bool = False
    created_at: str


class ActionItemPage(BaseModel):
    """One page of the unified feed, with totals over every matching row."""

    items: list[ActionItemSummary]
    total: int
    open_total: int
    overdue_total: int
    limit: int
    offset: int


class CommunityReachTotals(BaseModel):
    """One period's outreach totals. See community_engagement_service for the rules."""

    events_held: int
    people_reached: int
    # Guests counted: a recorded headcount, else sign-ins.
    counted: int
    # Guest sign-ins alone, whether or not a headcount replaced them.
    signed_in: int
    estimated: int
    member_hours: float
    members_involved: int
    requests_received: int
    requests_completed: int
    # Requester feedback received in the period, and its average rating.
    feedback_responses: int = 0
    average_rating: Optional[float] = None


class CommunityTurnout(BaseModel):
    """Events with both a requester's expected audience and a count of guests."""

    events: int
    counted: int
    signed_in: int
    expected: int


class CommunityReachBucket(BaseModel):
    period: str
    events: int
    counted: int
    signed_in: int
    estimated: int


class CommunityTypeBucket(BaseModel):
    # "request": a public request's outreach type; "department": an event type.
    group: Literal["request", "department"]
    label: str
    events: int
    people_reached: int


class CommunityMaterial(BaseModel):
    """Something handed out at outreach events, and how many."""

    item: str
    quantity: int


class CommunityEventReach(BaseModel):
    event_id: str
    title: str
    start_datetime: datetime
    type_label: str
    organization_name: str | None = None
    request_id: str | None = None
    signed_in: int
    headcount: int | None = None
    counted: int | None = None
    expected: int | None = None
    people_reached: int
    reach_is_estimate: bool
    crew: int
    member_hours: float
    # What happened, recorded when the event closed (owner decision, 2026-11-20).
    outcome_note: str | None = None
    materials: list[CommunityMaterial] = []
    photos: str | None = None
    # The requester's feedback, on the export's rows only (the report's recent
    # list leaves both at their defaults): whether they answered, and the
    # rating they gave, None when the form had no rating or it was left out.
    feedback_sent: bool = False
    feedback_rating: int | None = None


class CrrImpactTypeCount(BaseModel):
    measure_id: str
    label: str
    quantity: int
    previous_quantity: int | None = None


class CrrImpactType(BaseModel):
    """One activity type's work in the period, against the previous one."""

    activity_type_id: str
    name: str
    activities: int
    previous_activities: int | None = None
    counts: list[CrrImpactTypeCount]


class CrrImpactCount(BaseModel):
    """A measure's total within a tag or ZIP code, named with its type."""

    measure_id: str
    activity_type_name: str
    label: str
    quantity: int


class CrrImpactTag(BaseModel):
    tag_id: str
    kind: Literal["risk", "population"]
    label: str
    activities: int
    counts: list[CrrImpactCount]


class CrrImpactZip(BaseModel):
    zip_code: str
    city: str | None = None
    state: str | None = None
    # The ZIP's centre from the bundled GeoNames data, for the map.
    latitude: float | None = None
    longitude: float | None = None
    activities: int
    counts: list[CrrImpactCount]


class CrrImpact(BaseModel):
    """Community risk reduction work in the report's period.

    ``by_tag`` counts an activity under every tag it carries, so its rows do
    not sum to ``activities``; ``unplaced_activities`` had no ZIP code.
    """

    activities: int
    previous_activities: int | None = None
    by_type: list[CrrImpactType]
    by_tag: list[CrrImpactTag]
    by_zip: list[CrrImpactZip]
    unplaced_activities: int


class OutreachGoalYear(BaseModel):
    """A year's goals as Outreach Impact shows them (OutreachGoalService)."""

    year: int
    year_fraction: float
    year_complete: bool
    goals: list[OutreachGoalProgress]


class CommunityFeedbackType(BaseModel):
    """Requester feedback received in the period for one outreach type."""

    label: str
    responses: int
    # None when no response of this type carried a rating.
    average_rating: float | None = None


class YouthFiresetterCounts(BaseModel):
    referrals: int
    sessions: int
    closed: int


class YouthFiresetterImpact(BaseModel):
    """Juvenile firesetter intervention for the period: counts only (owner
    decision, 2026-11-29), with the same span of the previous period."""

    current: YouthFiresetterCounts
    previous: Optional[YouthFiresetterCounts] = None


class CommunityEngagement(BaseModel):
    """Outreach Impact metrics for the Community Outreach Manager.

    The first four fields are all-time and unchanged from before the report
    was added; everything after them follows ``period``.
    """

    total_public_events: int
    total_member_attendees: int
    total_external_attendees: int
    upcoming_public_events: int
    period: str
    period_start: datetime | None = None
    period_end: datetime
    current: CommunityReachTotals
    previous: CommunityReachTotals | None = None
    upcoming_events: int
    turnout: CommunityTurnout
    granularity: Literal["month", "year"]
    # The top of the rating question's scale (5 for the starter form), for
    # "out of 5"; None when no rating question is set.
    rating_scale_max: Optional[int] = None
    # The period's responses by the request's outreach type, most first; the
    # responses add up to current.feedback_responses.
    feedback_by_type: list[CommunityFeedbackType] = []
    by_period: list[CommunityReachBucket]
    by_type: list[CommunityTypeBucket]
    # Everything handed out across the period, one line per item, most first.
    materials: list[CommunityMaterial] = []
    recent_events: list[CommunityEventReach]
    crr: CrrImpact
    # This calendar year's outreach goals, whatever the period.
    goals: OutreachGoalYear
    youth_firesetter: Optional[YouthFiresetterImpact] = None


class OperationsItem(BaseModel):
    """A compact, non-sensitive operational exception or approval summary."""

    key: str
    label: str
    severity: str
    count: int
    oldest_age_days: int | None = None
    most_urgent: str | None = None
    href: str


class OperationsSection(BaseModel):
    key: str
    title: str
    items: list[OperationsItem]


class OperationsDashboard(BaseModel):
    generated_at: datetime
    timezone: str
    sections: list[OperationsSection]


# This is deliberately a data-source permission map, not a chief-role or
# settings.manage gate.  It is also mirrored by the frontend widget registry.
OPERATIONS_SECTION_PERMISSIONS: dict[str, tuple[str, ...]] = {
    # Every count here is something waiting on somebody (owner rule,
    # 2026-12-26). Today's shifts, active members, events ahead and training
    # records entered were totals nobody could act on, so they are not here.
    #
    # Documentation only — `_has_any` is never called with this entry. The
    # section is assembled item by item, each behind the one permission that
    # owns its data source, and then emitted only if any item survived. That is
    # strictly finer than the union below, so the union is the published
    # contract (wiki/API-Reference.md) rather than the control. Keep the two in
    # step when adding an exception item.
    "critical_exceptions": (
        "meetings.manage",
        "minutes.manage",
        "scheduling.manage",
        "inventory.check_manage",
        "notifications.manage",
    ),
    "pending_approvals": ("admin_hours.manage",),
}


def _has_any(current_user: User, permissions: tuple[str, ...]) -> bool:
    return any(
        user_has_permission(current_user, permission) for permission in permissions
    )


def _age_days(
    value: date | datetime | None, today: date, org_tz: ZoneInfo
) -> int | None:
    """Age in whole days on the department's calendar.

    A timestamp is read as the department's day before subtracting: its UTC
    date is already tomorrow for an evening row, which aged it a day short
    against a local ``today``.
    """
    if value is None:
        return None
    day = local_date(value, org_tz) if isinstance(value, datetime) else value
    return max(0, (today - day).days)


async def _count_and_oldest(db: AsyncSession, model, *criteria, date_column):
    result = await db.execute(
        select(func.count(model.id), func.min(date_column)).where(*criteria)
    )
    row = result.one()
    return int(row[0] or 0), row[1]


@router.get("/operations", response_model=OperationsDashboard)
async def get_operations_dashboard(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_active_user),
) -> OperationsDashboard:
    """Return only the operational sections the caller is allowed to know.

    A missing section is intentional: callers cannot distinguish an empty data
    source from one they cannot access. Every statement includes the tenant id.
    """
    org_id = current_user.organization_id
    org = (
        await db.execute(select(Organization).where(Organization.id == org_id))
    ).scalar_one_or_none()
    # The scheduling default, not UTC, for an unset or invalid timezone: the
    # same zone the compliance percentage and every other view resolve.
    org_tz = scheduling_timezone(org)
    timezone_name = org_tz.key
    now = datetime.now(timezone.utc)
    local_today = now.astimezone(org_tz).date()
    enabled = set(
        (await OrganizationService(db).get_enabled_modules(org_id)).enabled_modules
    )
    sections: list[OperationsSection] = []

    exception_items: list[OperationsItem] = []
    if "scheduling" in enabled and user_has_permission(
        current_user, "scheduling.manage"
    ):
        count, _ = await _count_and_oldest(
            db,
            Shift,
            Shift.organization_id == org_id,
            Shift.shift_date >= local_today,
            Shift.shift_officer_id.is_(None),
            Shift.status != ShiftStatus.CANCELLED,
            date_column=Shift.shift_date,
        )
        exception_items.append(
            OperationsItem(
                key="unassigned_shift_officers",
                label="Shifts without an officer",
                severity="critical" if count else "ok",
                count=count,
                most_urgent="Next shift without an officer" if count else None,
                href="/scheduling",
            )
        )
    if "minutes" in enabled and user_has_permission(current_user, "meetings.manage"):
        count, oldest = await _count_and_oldest(
            db,
            MeetingActionItem,
            MeetingActionItem.organization_id == org_id,
            meeting_action_item_overdue(local_today),
            date_column=MeetingActionItem.due_date,
        )
        exception_items.append(
            OperationsItem(
                key="overdue_action_items",
                label="Overdue action items",
                severity="critical" if count else "ok",
                count=count,
                oldest_age_days=_age_days(oldest, local_today, org_tz),
                most_urgent="Oldest overdue action item" if count else None,
                # Meeting items only, as counted: without ``source`` the page
                # would add the overdue minutes items the next card counts.
                href="/action-items?source=meeting&status=overdue",
            )
        )
    # Minutes descriptions are never queried here. A minutes count is disclosed
    # only to minutes.manage holders, preserving executive/draft confidentiality.
    if "minutes" in enabled and user_has_permission(current_user, "minutes.manage"):
        # Explicit join is required because ActionItem has no organization_id.
        result = await db.execute(
            select(func.count(ActionItem.id), func.min(ActionItem.due_date))
            .join(MeetingMinutes, ActionItem.minutes_id == MeetingMinutes.id)
            .where(
                MeetingMinutes.organization_id == org_id,
                minutes_action_item_overdue(local_today),
            )
        )
        count, oldest = result.one()
        exception_items.append(
            OperationsItem(
                key="minutes_action_items",
                label="Minutes action items",
                severity="critical" if count else "ok",
                count=count or 0,
                oldest_age_days=_age_days(oldest, local_today, org_tz),
                most_urgent="Oldest overdue minutes action item" if count else None,
                href="/action-items?source=minutes&status=overdue",
            )
        )
    # Inventory, not Scheduling: failed checks are Inventory's data now, so a
    # department running Inventory without Scheduling should still see the card.
    if "inventory" in enabled and user_has_permission(
        current_user, "inventory.check_manage"
    ):
        count, oldest = await EquipmentReadinessService(db).count_unresolved_checks(
            str(org_id)
        )
        exception_items.append(
            OperationsItem(
                key="equipment_checks",
                label="Failed equipment checks",
                severity="critical" if count else "ok",
                count=count,
                oldest_age_days=_age_days(oldest, local_today, org_tz),
                most_urgent="Oldest unresolved equipment check" if count else None,
                # The check log's own window is a few duty days, so an old
                # fault nobody has fixed needs this list, which has none and
                # is built from the rule this counts by.
                href="/inventory/checklists/log?unresolved=1",
            )
        )
    if "notifications" in enabled and user_has_permission(
        current_user, "notifications.manage"
    ):
        count, oldest = await _count_and_oldest(
            db,
            NotificationLog,
            NotificationLog.organization_id == org_id,
            *recent_failures(),
            date_column=NotificationLog.sent_at,
        )
        exception_items.append(
            OperationsItem(
                key="notification_failures",
                label="Notification failures",
                severity="critical" if count else "ok",
                count=count,
                oldest_age_days=_age_days(oldest, local_today, org_tz),
                most_urgent="Oldest delivery failure" if count else None,
                # `/notifications/manage` is not a route — the notifications
                # module declares `/notifications` only, so this bounced off
                # the catch-all.
                href=f"/notifications?status=failed&days={FAILED_DELIVERY_DAYS}",
            )
        )
    if exception_items:
        sections.append(
            OperationsSection(
                key="critical_exceptions",
                title="Critical exceptions",
                items=exception_items,
            )
        )

    if _has_any(current_user, OPERATIONS_SECTION_PERMISSIONS["pending_approvals"]):
        count, oldest = await _count_and_oldest(
            db,
            AdminHoursEntry,
            AdminHoursEntry.organization_id == org_id,
            AdminHoursEntry.status == AdminHoursEntryStatus.PENDING,
            date_column=AdminHoursEntry.created_at,
        )
        sections.append(
            OperationsSection(
                key="pending_approvals",
                title="Pending approvals",
                items=[
                    OperationsItem(
                        key="admin_hours",
                        label="Admin hours",
                        severity="warning" if count else "ok",
                        count=count,
                        oldest_age_days=_age_days(oldest, local_today, org_tz),
                        most_urgent="Oldest pending submission" if count else None,
                        href="/admin-hours/manage?status=pending",
                    )
                ],
            )
        )

    return OperationsDashboard(
        generated_at=now, timezone=timezone_name, sections=sections
    )


@router.get("/widgets", response_model=MainDashboardWidgets)
async def get_main_dashboard_widgets(
    period: str = Query("month", pattern="^(month|quarter|year|rolling_30)$"),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_active_user),
) -> MainDashboardWidgets:
    """Return privacy-preserving aggregates authorized per module.

    Every block is gated twice, and the two gates answer different questions.
    The permission asks whether *this* caller may see the figures:
    ``settings.manage`` is intentionally not financial access, so organization
    monetary totals require ``finance.manage``, fundraising totals require
    ``fundraising.view``, and outreach totals require ``events.manage``. The
    module flag asks whether the *organization* runs that part of the app at
    all — a department that has switched Finance off should not be shown its
    dues and cash-flow on the dashboard, however senior the viewer is, and
    these cards are the only link into ``/finance`` anywhere in the UI.
    """
    org_id = str(current_user.organization_id)
    enabled = set(
        (
            await OrganizationService(db).get_enabled_modules(
                current_user.organization_id
            )
        ).enabled_modules
    )
    service = DashboardWidgetService(db)
    finance = (
        await service.finance(org_id, period)
        if "finance" in enabled and user_has_permission(current_user, "finance.manage")
        else None
    )
    fundraising = (
        await service.fundraising(org_id, period)
        if "grants" in enabled and user_has_permission(current_user, "fundraising.view")
        else None
    )
    community = (
        await service.community(org_id, period)
        if "events" in enabled and user_has_permission(current_user, "events.manage")
        else None
    )
    return MainDashboardWidgets(
        period=period,
        period_label=PERIOD_LABELS[period],
        finance=finance,
        fundraising=fundraising,
        community=community,
    )


# How each count from the operations and asset summaries reads as a line of
# work: (area, one, many, action). A count with no entry here is a figure, not
# something waiting, and stays off the section.
OPERATIONS_WORK: dict[str, tuple[WorkAreaId, str, str, str]] = {
    "unassigned_shift_officers": (
        "scheduling",
        "shift without an officer",
        "shifts without an officer",
        "Assign officer",
    ),
    "overdue_action_items": (
        "events",
        "meeting action item overdue",
        "meeting action items overdue",
        "Review items",
    ),
    "minutes_action_items": (
        "events",
        "minutes action item overdue",
        "minutes action items overdue",
        "Review items",
    ),
    "equipment_checks": (
        "apparatus",
        "failed equipment check unresolved",
        "failed equipment checks unresolved",
        "Open check log",
    ),
    "notification_failures": (
        "communications",
        "message failed to send",
        "messages failed to send",
        "Review failures",
    ),
    "admin_hours": (
        "members",
        "admin hours entry to approve",
        "admin hours entries to approve",
        "Approve hours",
    ),
}
# Pages open to `inventory.manage` whose records only load with `inventory.view`.
INVENTORY_VIEW_PAGES = frozenset(
    {"/inventory/admin/items", "/inventory/admin/maintenance"}
)

# Equipment requests are absent because the Inventory queue already lists them,
# with their age. Low stock here is by category; that queue's is by item, from a
# reorder point set apart from the category's threshold.
ASSET_WORK: dict[str, tuple[WorkAreaId, str, str, str]] = {
    "inventory-low-stock": (
        "gear",
        "category low on stock",
        "categories low on stock",
        "Review stock",
    ),
    "inventory-expiring-lots": (
        "gear",
        "lot expired or expiring within 30 days",
        "lots expired or expiring within 30 days",
        "Review lots",
    ),
    "inventory-recalled-lots": (
        "gear",
        "recalled lot in the stock room",
        "recalled lots in the stock room",
        "Pull lots",
    ),
    "inventory-overdue-returns": (
        "gear",
        "return overdue",
        "returns overdue",
        "Review returns",
    ),
    "apparatus-service-status": (
        "apparatus",
        "apparatus out of service",
        "apparatus out of service",
        "View apparatus",
    ),
    "apparatus-defects": (
        "apparatus",
        "apparatus with an unresolved defect",
        "apparatus with unresolved defects",
        "View defects",
    ),
    "apparatus-overdue-checks": (
        "apparatus",
        "apparatus inspection expired",
        "apparatus inspections expired",
        "View inspections",
    ),
    "apparatus-maintenance": (
        "apparatus",
        "apparatus due for maintenance",
        "apparatus due for maintenance",
        "View maintenance",
    ),
    "facilities-urgent-work-orders": (
        "facilities",
        "work order overdue",
        "work orders overdue",
        "Open work orders",
    ),
    "facilities-inspections": (
        "facilities",
        "facility inspection due",
        "facility inspections due",
        "Open inspections",
    ),
    "facilities-compliance": (
        "facilities",
        "compliance deadline due",
        "compliance deadlines due",
        "Open facilities",
    ),
    "facilities-maintenance-due": (
        "facilities",
        "maintenance job due within 30 days",
        "maintenance jobs due within 30 days",
        "Open maintenance",
    ),
}
# An apparatus that cannot respond is the first thing its officer needs, and
# the asset tile leaves it neutral because its own page is a roster.
URGENT_ASSETS = {"apparatus-service-status"}


def _attention_item(area: WorkAreaId, entry: AdminAttentionItem) -> WorkItem:
    return WorkItem(
        key=f"{area}:{entry.key}",
        area=area,
        title=entry.title,
        detail=entry.detail,
        action_label=entry.action_label,
        href=entry.href,
        severity="critical" if entry.severity == "critical" else "warning",
        count=entry.count,
    )


MEDICAL_WORK: dict[str, tuple[tuple[WorkAreaId, str, str, str], str]] = {
    "medical-low-stock": (
        (
            "gear",
            "medical supply at or below its reorder point",
            "medical supplies at or below their reorder point",
            "Review supplies",
        ),
        "/medical-supplies?tab=low",
    ),
    "medical-expiring-lots": (
        (
            "gear",
            "medical lot expired or expiring within 30 days",
            "medical lots expired or expiring within 30 days",
            "Review lots",
        ),
        "/medical-supplies",
    ),
    "medical-recalled-lots": (
        (
            "gear",
            "recalled medical lot in the stock room",
            "recalled medical lots in the stock room",
            "Pull lots",
        ),
        "/medical-supplies",
    ),
    "medical-expiring-aboard": (
        (
            "gear",
            "medical supply on apparatus expired or expiring within 30 days",
            "medical supplies on apparatus expired or expiring within 30 days",
            "Review supplies",
        ),
        "/medical-supplies",
    ),
    "medical-recalled-aboard": (
        (
            "gear",
            "recalled medical supply on apparatus",
            "recalled medical supplies on apparatus",
            "Pull supplies",
        ),
        "/medical-supplies",
    ),
}
URGENT_MEDICAL = {"medical-recalled-lots", "medical-recalled-aboard"}


async def _medical_work_counts(
    db: AsyncSession, org_id: str, include_shelf_lots: bool
) -> dict[str, int]:
    """What Medical Supplies has waiting, from the scans its own page reads."""
    inventory = InventoryService(db)
    today = await resolve_org_today(db, org_id)
    aboard = await EquipmentCheckService(db).apparatus_expiring_stock(
        org_id,
        list(MEDICAL_ITEM_TYPES),
        days_ahead=30,
        today=today,
        include_recalled=True,
    )
    recalled_aboard = sum(1 for row in aboard if row["recalled"])
    counts = {
        "medical-low-stock": len(
            await inventory.get_low_stock_items_for_alerts(
                org_id, item_types=MEDICAL_ITEM_TYPES
            )
        ),
        "medical-expiring-aboard": len(aboard) - recalled_aboard,
        "medical-recalled-aboard": recalled_aboard,
    }
    if include_shelf_lots:
        counts["medical-expiring-lots"] = len(
            await inventory.get_expiring_lots(
                org_id,
                30,
                item_types=MEDICAL_ITEM_TYPES,
                today=today,
                include_recalled=False,
            )
        )
        counts["medical-recalled-lots"] = len(
            await inventory.get_recalled_shelf_lots(
                org_id, item_types=MEDICAL_ITEM_TYPES
            )
        )
    return counts


def _work_item(
    key: str,
    copy: tuple[WorkAreaId, str, str, str],
    count: int,
    href: str,
    critical: bool,
    age: int | None = None,
) -> WorkItem:
    area, one, many, action = copy
    return WorkItem(
        key=key,
        area=area,
        title=f"{count} {one if count == 1 else many}",
        detail=(
            f"Oldest has waited {age} {'day' if age == 1 else 'days'}" if age else ""
        ),
        action_label=action,
        href=href,
        severity="critical" if critical else "warning",
        count=count,
    )


@router.get("/work", response_model=DashboardWork)
async def get_dashboard_work(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_active_user),
) -> DashboardWork:
    """What is waiting on the calling member because of the positions they hold.

    Each source keeps its own permission and module checks; this only gathers
    them. An area the member hid is left out. A source that fails names its
    area in ``unavailable`` and leaves the others standing.
    """
    org_id = str(current_user.organization_id)
    enabled = set(
        (await OrganizationService(db).get_enabled_modules(org_id)).enabled_modules
    )
    available = available_areas(current_user, enabled)
    stored = current_user.dashboard_work
    unavailable: set[WorkAreaId] = set()
    decisions: list[AdminAttentionItem] = []
    # A finance manager's come with the Finance queue below.
    if rule_met(
        current_user, enabled, FINANCE_DECISION_RULE
    ) and not user_has_permission(current_user, "finance.manage"):
        try:
            decisions = await AdminHubService(db).get_finance_decisions(current_user)
        except Exception as exc:
            logger.warning("dashboard work: finance decisions failed: {}", exc)
            # Whether they decide anything is what could not be read, so the
            # failure is said even to a member who may turn out to have none.
            available.add("finance")
            unavailable.add("finance")
        if decisions:
            available.add("finance")
    personal = normalize_work_layout(stored) is not None
    if not available:
        return DashboardWork(
            titles=[],
            areas=[],
            personal=personal,
            items=[],
            figures=[],
            unavailable=[],
        )

    duties = await held_duties(db, current_user, enabled)
    areas = resolve_work_areas(
        available, default_area_order([slug for slug, _ in duties]), stored
    )
    shown: list[WorkAreaId] = [area.id for area in areas if area.visible]
    items: list[WorkItem] = []

    hub_areas: dict[str, WorkAreaId] = {
        hub: area for area in shown for hub in AREA_HUBS.get(area, ())
    }
    queues, metrics = await AdminHubService(db).get_dashboard_feed(
        current_user,
        list(hub_areas),
        [figure for area in shown for figure in AREA_FIGURES.get(area, ())],
    )
    for hub, queue in queues.items():
        if queue is None:
            unavailable.add(hub_areas[hub])
            continue
        items.extend(
            WorkItem(
                key=f"{hub}:{entry.key}",
                area=hub_areas[hub],
                title=entry.title,
                detail=entry.detail,
                action_label=entry.action_label,
                href=entry.href,
                severity="critical" if entry.severity == "critical" else "warning",
                count=entry.count,
            )
            for entry in queue
            # Read below instead: the pipeline has a module and a permission of
            # its own, and managing members neither includes nor is needed for it.
            if entry.key != "stalled_prospects"
            and (
                entry.href.partition("?")[0] not in INVENTORY_VIEW_PAGES
                or user_has_permission(current_user, "inventory.view")
            )
        )

    if "finance" in shown:
        items.extend(_attention_item("finance", entry) for entry in decisions)

    if "members" in shown and rule_met(current_user, enabled, PIPELINE_RULE):
        try:
            pipeline = await AdminHubService(db).get_pipeline_queue(current_user)
        except Exception as exc:
            logger.warning("dashboard work: pipeline queue failed: {}", exc)
            unavailable.add("members")
        else:
            items.extend(_attention_item("members", entry) for entry in pipeline)

    # The Members queue above already carries these for whoever administers it.
    if (
        "members" in shown
        and "members" not in queues
        and any(
            rule_met(current_user, enabled, rule)
            for rule in (SCREENING_RULE, SCREENING_GAP_RULE)
        )
    ):
        try:
            screenings = await AdminHubService(db).get_screening_queue(current_user)
        except Exception as exc:
            logger.warning("dashboard work: screening queue failed: {}", exc)
            unavailable.add("members")
        else:
            items.extend(_attention_item("members", entry) for entry in screenings)

    if any(area in shown for area, *_ in OPERATIONS_WORK.values()):
        try:
            operations = await get_operations_dashboard(db, current_user)
        except Exception as exc:
            logger.warning("dashboard work: operations summary failed: {}", exc)
            unavailable.update(
                area for area, *_ in OPERATIONS_WORK.values() if area in shown
            )
        else:
            items.extend(
                _work_item(
                    entry.key,
                    copy,
                    entry.count,
                    entry.href,
                    entry.severity == "critical",
                    entry.oldest_age_days,
                )
                for section in operations.sections
                for entry in section.items
                if entry.count
                and (copy := OPERATIONS_WORK.get(entry.key)) is not None
                and copy[0] in shown
            )

    if any(area in shown for area, *_ in ASSET_WORK.values()):
        try:
            tiles = (await get_asset_widgets(db, current_user)).widgets
            if (
                "apparatus" in shown
                and rule_met(current_user, enabled, APPARATUS_RULE)
                and not any(tile.module == "apparatus" for tile in tiles)
            ):
                tiles = tiles + await _apparatus_widgets(
                    db, org_id, await resolve_org_today(db, org_id)
                )
        except Exception as exc:
            logger.warning("dashboard work: asset summary failed: {}", exc)
            unavailable.update(
                area for area, *_ in ASSET_WORK.values() if area in shown
            )
        else:
            items.extend(
                _work_item(
                    tile.id,
                    copy,
                    tile.count,
                    tile.href,
                    tile.severity == "danger" or tile.id in URGENT_ASSETS,
                )
                for tile in tiles
                if tile.count
                and (copy := ASSET_WORK.get(tile.id)) is not None
                and copy[0] in shown
            )

    # Shortages and truck stock are nobody else's rows: the Inventory queue leaves
    # medical items out, and the lots above are the stock room's alone.
    if "gear" in shown and rule_met(current_user, enabled, MEDICAL_LOTS_RULE):
        # Those lots already include the medical ones for an inventory manager;
        # they are counted here for the officer who keeps only medical stock.
        shelf_counted = (
            "inventory" in enabled
            and user_has_permission(current_user, "inventory.manage")
            and user_has_permission(current_user, "inventory.view")
        )
        try:
            counts = await _medical_work_counts(db, org_id, not shelf_counted)
        except Exception as exc:
            logger.warning("dashboard work: medical supplies failed: {}", exc)
            unavailable.add("gear")
        else:
            items.extend(
                _work_item(
                    key,
                    copy,
                    counts[key],
                    href,
                    key in URGENT_MEDICAL,
                )
                for key, (copy, href) in MEDICAL_WORK.items()
                if counts.get(key)
            )

    if "grants" in shown:
        try:
            deadlines = (await DashboardWidgetService(db).fundraising(org_id, "month"))[
                "grant_deadlines_30_days"
            ]
        except Exception as exc:
            logger.warning("dashboard work: grant deadlines failed: {}", exc)
            unavailable.add("grants")
        else:
            if deadlines:
                items.append(
                    _work_item(
                        "grant-deadlines",
                        (
                            "grants",
                            "grant deadline within 30 days",
                            "grant deadlines within 30 days",
                            "Open grants",
                        ),
                        deadlines,
                        "/grants?period=month#deadlines",
                        False,
                    )
                )

    figure_areas: dict[str, WorkAreaId] = {
        key: area for area, figures in AREA_FIGURES.items() for _, key in figures
    }
    return DashboardWork(
        titles=[name for _, name in duties],
        areas=areas,
        personal=personal,
        items=rank_items(items, [area.id for area in areas]),
        figures=[
            WorkFigure(
                key=metric.key,
                area=figure_areas[metric.key],
                label=metric.label,
                value=metric.value,
                context=metric.context,
            )
            for metric in metrics
            # Nothing to follow up, or nothing known: neither is worth a tile.
            if metric.value not in ("0", UNKNOWN_VALUE)
        ][:MAX_FIGURES],
        unavailable=[area for area in shown if area in unavailable],
    )


@router.put("/work-layout", response_model=DashboardWorkLayout)
async def set_my_work_layout(
    body: DashboardWorkLayout,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_active_user),
) -> DashboardWorkLayout:
    """Save the calling member's own order and hidden areas.

    A preference only: naming an area the member may not have stores it and
    shows them nothing.
    """
    saved = merged_work_layout(body, current_user.dashboard_work)
    current_user.dashboard_work = saved
    await db.commit()
    return DashboardWorkLayout.model_validate(saved)


@router.delete("/work-layout", response_model=DashboardWorkLayout)
async def reset_my_work_layout(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_active_user),
) -> DashboardWorkLayout:
    """Drop the member's choice, so their positions decide the order again."""
    current_user.dashboard_work = None
    await db.commit()
    return DashboardWorkLayout()


async def _pulse_response(
    db: AsyncSession, organization_id: str, personal: object
) -> DashboardPulseResponse:
    """The layout a member's dashboard uses, resolved from both stores.

    Takes plain values rather than the ``User``: the write handlers commit
    first, and reading an attribute off an expired instance afterwards would
    need a lazy load the async session cannot do.
    """
    organization = (
        await db.execute(select(Organization).where(Organization.id == organization_id))
    ).scalar_one_or_none()
    stored = (
        (organization.settings or {}).get("dashboard_pulse") if organization else None
    )
    return resolve_pulse_layout(stored, personal)


@router.get("/pulse-layout", response_model=DashboardPulseResponse)
async def get_pulse_layout(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_active_user),
) -> DashboardPulseResponse:
    """The Department pulse layout for the calling member.

    Self-scoped: the organization comes from the caller and there is no id in
    the path. The layout is preference only — ``GET /dashboard/widgets`` still
    decides which cards the caller may see.
    """
    return await _pulse_response(
        db, str(current_user.organization_id), current_user.dashboard_pulse
    )


@router.put("/pulse-layout", response_model=DashboardPulseResponse)
async def set_my_pulse_layout(
    body: DashboardPulseLayout,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_active_user),
) -> DashboardPulseResponse:
    """Save the calling member's own layout, replacing any earlier one."""
    organization_id = str(current_user.organization_id)
    saved = stored_layout(body)
    # A fresh dict on every write, never an in-place mutation, so SQLAlchemy
    # sees the change on a plain JSON column (pitfall #12).
    current_user.dashboard_pulse = saved
    await db.commit()
    return await _pulse_response(db, organization_id, saved)


@router.delete("/pulse-layout", response_model=DashboardPulseResponse)
async def reset_my_pulse_layout(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_active_user),
) -> DashboardPulseResponse:
    """Drop the member's own layout so the department default applies again."""
    organization_id = str(current_user.organization_id)
    current_user.dashboard_pulse = None
    await db.commit()
    return await _pulse_response(db, organization_id, None)


@router.put("/pulse-layout/default", response_model=DashboardPulseResponse)
async def set_department_pulse_layout(
    body: DashboardPulseLayout,
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("settings.manage", "organization.update_settings")
    ),
) -> DashboardPulseResponse:
    """Save the department default layout for every member without their own."""
    organization_id = str(current_user.organization_id)
    personal = current_user.dashboard_pulse
    await OrganizationService(db).update_organization_settings(
        organization_id, {"dashboard_pulse": stored_layout(body)}
    )
    await log_audit_event(
        db=db,
        event_type="organization_settings_updated",
        event_category="administration",
        severity="info",
        event_data={"settings_changed": ["dashboard_pulse"]},
        user_id=str(current_user.id),
        username=current_user.username,
        ip_address=get_client_ip(request),
        user_agent=request.headers.get("user-agent"),
    )
    return await _pulse_response(db, organization_id, personal)


@router.delete("/pulse-layout/default", response_model=DashboardPulseResponse)
async def reset_department_pulse_layout(
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("settings.manage", "organization.update_settings")
    ),
) -> DashboardPulseResponse:
    """Remove the department default so the built-in layout applies again."""
    organization_id = str(current_user.organization_id)
    personal = current_user.dashboard_pulse
    await OrganizationService(db).update_organization_settings(
        organization_id, {"dashboard_pulse": None}
    )
    await log_audit_event(
        db=db,
        event_type="organization_settings_updated",
        event_category="administration",
        severity="info",
        event_data={"settings_changed": ["dashboard_pulse"], "reset": True},
        user_id=str(current_user.id),
        username=current_user.username,
        ip_address=get_client_ip(request),
        user_agent=request.headers.get("user-agent"),
    )
    return await _pulse_response(db, organization_id, personal)


@router.get("/stats", response_model=DashboardStats)
async def get_dashboard_stats(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_active_user),
) -> DashboardStats:
    """
    Get aggregated dashboard statistics for the current user's organization.
    """
    org_id = current_user.organization_id

    # Total members: everyone still in the department, the same count the
    # Members page shows (CURRENT_MEMBER_STATUSES leaves out dropped, retired
    # and archived members).
    result = await db.execute(
        select(func.count(User.id)).where(
            User.organization_id == org_id,
            User.status.in_(CURRENT_MEMBER_STATUSES),
            User.deleted_at.is_(None),
        )
    )
    total_members = result.scalar() or 0

    # Active members
    result = await db.execute(
        select(func.count(User.id)).where(
            User.organization_id == org_id,
            User.status.in_(ACTIVE_ACCOUNT_STATUSES),
            User.deleted_at.is_(None),
        )
    )
    active_members = result.scalar() or 0

    # Recent events (last 30 days)
    cutoff = datetime.now(timezone.utc) - timedelta(days=30)
    result = await db.execute(
        select(func.count(Event.id)).where(
            Event.organization_id == org_id,
            Event.created_at >= cutoff,
            published_event_clause(),
        )
    )
    recent_events_count = result.scalar() or 0

    return DashboardStats(
        total_members=total_members,
        active_members=active_members,
        total_documents=0,
        setup_percentage=100,
        recent_events_count=recent_events_count,
        pending_tasks_count=0,
    )


@router.get("/admin-summary", response_model=AdminSummary)
async def get_admin_summary(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("settings.manage")),
) -> AdminSummary:
    """
    Department-wide admin summary for Chiefs and leaders.
    Aggregates key metrics across all modules.

    Each query section is isolated so a failure in one module
    (e.g. training, events) does not prevent member counts from
    being returned.

    A module the department does not run contributes nothing: its section is
    skipped and its fields stay ``None``, so the dashboard drops the card
    rather than showing a figure for a feature nobody here uses. This matters
    more than it looks — ``settings.manage`` is the only gate on this
    endpoint, so before it, every chief of every department saw a Training
    Compliance percentage and an Action Items count whether or not Training
    and Minutes were switched on, and both cards link into pages the module
    gate now refuses.
    """
    org_id = current_user.organization_id
    enabled = set(
        (await OrganizationService(db).get_enabled_modules(org_id)).enabled_modules
    )

    # ── Member counts (core — always required) ──
    # Total is everyone still in the department (see CURRENT_MEMBER_STATUSES),
    # so "inactive" below is the current members who are not active today:
    # on leave, inactive or suspended, never a dropped or retired one.
    result = await db.execute(
        select(func.count(User.id)).where(
            User.organization_id == org_id,
            User.status.in_(CURRENT_MEMBER_STATUSES),
            User.deleted_at.is_(None),
        )
    )
    total_members = result.scalar() or 0

    result = await db.execute(
        select(func.count(User.id)).where(
            User.organization_id == org_id,
            User.status.in_(ACTIVE_ACCOUNT_STATUSES),
            User.deleted_at.is_(None),
        )
    )
    active_members = result.scalar() or 0
    inactive_members = total_members - active_members

    # ── Training compliance % ──
    # Uses the same logic as the compliance-matrix endpoint: for each active
    # member, evaluate every active training requirement and compute the
    # percentage of members who are fully compliant.
    # None (the tile is hidden) when nothing is required, or when nothing that
    # is required applies to any member: a vacuous 100% would tell the
    # administrator the department is fully current.
    training_pct: float | None = None
    if "training" in enabled:
        try:
            if await count_active_requirements(db, org_id):
                training_pct = await compute_org_compliance_pct(db, org_id)
        except Exception as exc:
            logger.warning("admin-summary: training compliance query failed: {}", exc)

    # ── Upcoming events (rolling 30-day window) ──
    upcoming_events = 0
    try:
        now_utc = datetime.now(timezone.utc)
        result = await db.execute(
            select(func.count(Event.id)).where(
                Event.organization_id == org_id,
                Event.start_datetime >= now_utc,
                Event.start_datetime < now_utc + timedelta(days=30),
                published_event_clause(),
            )
        )
        upcoming_events = result.scalar() or 0
    except Exception as exc:
        logger.warning("admin-summary: upcoming events query failed: {}", exc)

    # ── Action items (overdue + open) from meetings and minutes ──
    # Both halves belong to the Minutes module, which owns /meetings and
    # /minutes-records alike, so the merged total is None when it is off —
    # not 0, which reads as "nothing outstanding" rather than "we do not
    # track motions here", and links into a page the module gate refuses.
    overdue_action_items: int | None = None
    open_action_items: int | None = None
    if "minutes" in enabled:
        # RPT6-29-6: `settings.manage` does not imply `meetings.manage` or
        # `minutes.manage`, so this tile's counts need the same restriction
        # the unified feed applies (MM-21) — otherwise a settings.manage
        # holder with neither sees a draft or executive-session item counted
        # here even though the Meetings/Minutes APIs withhold it from them.
        meeting_restriction = meeting_visibility_filter(current_user)
        meeting_conditions: list = [MeetingActionItem.organization_id == org_id]
        if meeting_restriction is not None:
            meeting_conditions.append(meeting_restriction)
        minutes_restriction = minutes_visibility_filter(current_user)
        minutes_conditions: list = [MeetingMinutes.organization_id == org_id]
        if minutes_restriction is not None:
            minutes_conditions.append(minutes_restriction)

        overdue_meeting = 0
        open_meeting = 0
        org_today: date | None = None
        try:
            org_today = await resolve_org_today(db, org_id)
            result = await db.execute(
                select(func.count(MeetingActionItem.id))
                .join(Meeting, Meeting.id == MeetingActionItem.meeting_id)
                .where(*meeting_conditions, meeting_action_item_overdue(org_today))
            )
            overdue_meeting = result.scalar() or 0

            result = await db.execute(
                select(func.count(MeetingActionItem.id))
                .join(Meeting, Meeting.id == MeetingActionItem.meeting_id)
                .where(*meeting_conditions, meeting_action_item_open())
            )
            open_meeting = result.scalar() or 0
        except Exception as exc:
            logger.warning("admin-summary: meeting action items query failed: {}", exc)

        # ── Action items from minutes (scoped to organization via MeetingMinutes) ──
        overdue_minutes = 0
        open_minutes = 0
        try:
            result = await db.execute(
                select(func.count(ActionItem.id))
                .join(MeetingMinutes, ActionItem.minutes_id == MeetingMinutes.id)
                .where(
                    *minutes_conditions,
                    minutes_action_item_overdue(
                        org_today or await resolve_org_today(db, org_id)
                    ),
                )
            )
            overdue_minutes = result.scalar() or 0

            result = await db.execute(
                select(func.count(ActionItem.id))
                .join(MeetingMinutes, ActionItem.minutes_id == MeetingMinutes.id)
                .where(*minutes_conditions, minutes_action_item_open())
            )
            open_minutes = result.scalar() or 0
        except Exception as exc:
            logger.warning("admin-summary: minutes action items query failed: {}", exc)

        overdue_action_items = overdue_meeting + overdue_minutes
        open_action_items = open_meeting + open_minutes

    # ── Recent training hours (last 30 days) ──
    recent_hours: float | None = None
    if "training" in enabled:
        try:
            # A completion date is a day on the department's calendar, so
            # the window is cut from the department's date, not UTC's.
            window_end = await resolve_org_today(db, org_id)
            result = await db.execute(
                select(
                    func.coalesce(func.sum(TrainingRecord.hours_completed), 0)
                ).where(
                    TrainingRecord.organization_id == org_id,
                    TrainingRecord.status == TrainingStatus.COMPLETED,
                    # Today and the 29 days before it: thirty dates.
                    TrainingRecord.completion_date >= window_end - timedelta(days=29),
                    TrainingRecord.completion_date <= window_end,
                )
            )
            recent_hours = float(result.scalar() or 0)
        except Exception as exc:
            logger.warning("admin-summary: recent training hours query failed: {}", exc)

    # ── Admin hours (last 30 days) ──
    recent_admin_hours = 0.0
    pending_admin_approvals = 0
    try:
        thirty_days_ago_admin = datetime.now(timezone.utc) - timedelta(days=30)
        result = await db.execute(
            select(func.coalesce(func.sum(AdminHoursEntry.duration_minutes), 0)).where(
                AdminHoursEntry.organization_id == org_id,
                AdminHoursEntry.status == AdminHoursEntryStatus.APPROVED,
                AdminHoursEntry.clock_in_at >= thirty_days_ago_admin,
                AdminHoursEntry.duration_minutes.isnot(None),
            )
        )
        total_minutes = float(result.scalar() or 0)
        recent_admin_hours = hours_from_minutes(total_minutes)

        result = await db.execute(
            select(func.count(AdminHoursEntry.id)).where(
                AdminHoursEntry.organization_id == org_id,
                AdminHoursEntry.status == AdminHoursEntryStatus.PENDING,
            )
        )
        pending_admin_approvals = result.scalar() or 0
    except Exception as exc:
        logger.warning("admin-summary: admin hours query failed: {}", exc)

    return AdminSummary(
        active_members=active_members,
        inactive_members=inactive_members,
        total_members=total_members,
        training_completion_pct=(
            round(training_pct, 1) if training_pct is not None else None
        ),
        upcoming_events_count=upcoming_events,
        overdue_action_items=overdue_action_items,
        open_action_items=open_action_items,
        recent_training_hours=recent_hours,
        recent_admin_hours=recent_admin_hours,
        pending_admin_hours_approvals=pending_admin_approvals,
    )


# DASH-40 ("page or cap"): neither route answers unbounded, so a department
# with years of minutes does not send every description on every visit. The
# bare-list route keeps its original shape and is capped; ``/page`` pages.
ACTION_ITEMS_PAGE_DEFAULT = 50
ACTION_ITEMS_PAGE_MAX = 200
ACTION_ITEMS_LIST_CAP = ACTION_ITEMS_PAGE_MAX


def _calendar_day(value: date | datetime | None) -> str | None:
    """The calendar day a due date names, as ``YYYY-MM-DD``.

    A meeting item stores a DATE and a minutes item the UTC midnight of its
    day; the two sources are merged on this day so neither sorts ahead of the
    other merely because one carries a time.
    """
    if value is None:
        return None
    return value.isoformat()[:10]


def _merge_key(item: ActionItemSummary) -> tuple:
    # Mirrors the ORDER BY each half is read with: undated items last, then
    # by day, then oldest first. Ties keep each half's own order, because
    # ``heapq.merge`` is stable, so the merged order never contradicts the
    # order the rows were read in — which is what makes "read offset + limit
    # from each half, merge, slice" return the same rows as merging all of
    # them would.
    return (item.due_date is None, item.due_date or "", item.created_at[:19])


@router.get("/action-items", response_model=list[ActionItemSummary])
async def get_unified_action_items(
    status_filter: str | None = None,
    assigned_to_me: bool = False,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_active_user),
    overdue: bool = False,
    source: Literal["meeting", "minutes"] | None = None,
    open_only: bool = False,
    assignee_id: str | None = None,
    source_id: str | None = None,
    limit: Annotated[
        int, Query(ge=1, le=ACTION_ITEMS_PAGE_MAX)
    ] = ACTION_ITEMS_LIST_CAP,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> list[ActionItemSummary]:
    """
    Unified view of action items from both Meeting and Minutes modules, as a
    bare list sorted by due date — the shape this route has always answered.

    **Capped at 200 items** (``ACTION_ITEMS_LIST_CAP``; DASH-40, owner
    decision 2026-11-01 "page or cap"). It used to return every matching item.
    ``limit`` (at most 200) and ``offset`` move through the list, but this
    route carries no totals: ``GET /dashboard/action-items/page`` answers the
    same rows with ``total``, ``open_total`` and ``overdue_total``.

    ``overdue`` and ``source`` are what the operations dashboard's overdue
    cards link with: ``overdue`` applies the very predicate those cards count
    by, so the page opens on the rows the card counted (DASH-37). ``open_only``
    applies the predicate the admin summary's open tile counts by.
    ``assignee_id`` and ``source_id`` (a meeting or minutes id) narrow the list
    for the Action Items screen's filters.

    Both halves are owned by the Minutes module (``/meetings`` and
    ``/minutes-records`` are gated on it), so a department that has switched
    Minutes off gets an empty feed here rather than the same rows its own
    module API now declines to serve. Without this the gate was a half-truth:
    ``/api/v1/minutes-records`` answered 403 while this endpoint handed the
    identical descriptions back through the dashboard.
    """
    page = await _read_action_items(
        db,
        current_user,
        status_filter=status_filter,
        assigned_to_me=assigned_to_me,
        overdue=overdue,
        source=source,
        open_only=open_only,
        assignee_id=assignee_id,
        source_id=source_id,
        limit=limit,
        offset=offset,
        with_totals=False,
    )
    return page.items


@router.get("/action-items/page", response_model=ActionItemPage)
async def get_action_items_page(
    status_filter: str | None = None,
    assigned_to_me: bool = False,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_active_user),
    overdue: bool = False,
    source: Literal["meeting", "minutes"] | None = None,
    open_only: bool = False,
    assignee_id: str | None = None,
    source_id: str | None = None,
    limit: Annotated[
        int, Query(ge=1, le=ACTION_ITEMS_PAGE_MAX)
    ] = ACTION_ITEMS_PAGE_DEFAULT,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> ActionItemPage:
    """
    One page of the unified action-item feed, soonest due first, with totals
    (DASH-40). The Action Items screen reads this; the bare-list route stays
    for existing clients.

    ``total``, ``open_total`` and ``overdue_total`` describe every row the
    filters match, not the page, so the screen's tiles do not shrink to the
    page size. Filters, gating and the module switch are the bare-list
    route's.
    """
    return await _read_action_items(
        db,
        current_user,
        status_filter=status_filter,
        assigned_to_me=assigned_to_me,
        overdue=overdue,
        source=source,
        open_only=open_only,
        assignee_id=assignee_id,
        source_id=source_id,
        limit=limit,
        offset=offset,
        with_totals=True,
    )


async def _read_action_items(
    db: AsyncSession,
    current_user: User,
    *,
    status_filter: str | None,
    assigned_to_me: bool,
    overdue: bool,
    source: str | None,
    open_only: bool,
    assignee_id: str | None,
    source_id: str | None,
    limit: int,
    offset: int,
    with_totals: bool,
) -> ActionItemPage:
    """Both routes' rows: each half read in the merged order only as far as
    ``offset + limit``, merged, then sliced. ``with_totals`` adds the count
    queries only ``/page`` reports."""
    org_id = current_user.organization_id
    page = ActionItemPage(
        items=[], total=0, open_total=0, overdue_total=0, limit=limit, offset=offset
    )

    enabled = set(
        (await OrganizationService(db).get_enabled_modules(org_id)).enabled_modules
    )
    if "minutes" not in enabled:
        return page

    local_today = (
        await resolve_org_today(db, org_id) if (overdue or with_totals) else None
    )
    # Each half is read only as far as this page could reach into it.
    window = offset + limit

    # This unified feed merges two modules and is NOT permission-gated at the
    # route, so gate each half in-code exactly as its owning module does —
    # otherwise a member with neither permission reads every action item's
    # description org-wide (the XC-2 re-exposure; DASH-1 only closed the inner
    # minutes restricted-split, which presupposes the caller already holds
    # minutes.view). Meetings' own action-item read allows meetings.view OR
    # minutes.view; minutes reads require minutes.view.
    can_view_meetings = user_has_permission(
        current_user, "meetings.view"
    ) or user_has_permission(current_user, "minutes.view")
    can_view_minutes = user_has_permission(current_user, "minutes.view")

    meeting_items: list[ActionItemSummary] = []
    minutes_items: list[ActionItemSummary] = []

    # ── Meeting action items ──
    if can_view_meetings and source != "minutes":
        conditions = [MeetingActionItem.organization_id == org_id]
        if status_filter:
            conditions.append(MeetingActionItem.status == status_filter)
        if open_only:
            conditions.append(meeting_action_item_open())
        if assigned_to_me:
            conditions.append(MeetingActionItem.assigned_to == current_user.id)
        if assignee_id:
            conditions.append(MeetingActionItem.assigned_to == assignee_id)
        if source_id:
            conditions.append(MeetingActionItem.meeting_id == source_id)
        if local_today is not None and overdue:
            conditions.append(meeting_action_item_overdue(local_today))
        meeting_restriction = meeting_visibility_filter(current_user)
        if meeting_restriction is not None:
            conditions.append(meeting_restriction)

        result = await db.execute(
            select(MeetingActionItem)
            .join(Meeting, Meeting.id == MeetingActionItem.meeting_id)
            .where(*conditions)
            .order_by(
                MeetingActionItem.due_date.is_(None),
                MeetingActionItem.due_date,
                MeetingActionItem.created_at,
                MeetingActionItem.id,
            )
            .limit(window)
        )
        rows = list(result.scalars().all())
        if local_today is not None and with_totals:
            await _count_into(
                db,
                page,
                MeetingActionItem.id,
                conditions,
                meeting_action_item_open(),
                meeting_action_item_overdue(local_today),
                join=(Meeting, Meeting.id == MeetingActionItem.meeting_id),
            )
        names, titles = await _meeting_item_labels(db, org_id, rows)
        for item in rows:
            meeting_items.append(
                ActionItemSummary(
                    id=item.id,
                    source="meeting",
                    source_id=item.meeting_id,
                    source_title=titles.get(item.meeting_id),
                    description=item.description,
                    assignee_id=item.assigned_to,
                    assignee_name=(
                        names.get(item.assigned_to) if item.assigned_to else None
                    ),
                    due_date=_calendar_day(item.due_date),
                    status=(
                        item.status.value
                        if hasattr(item.status, "value")
                        else str(item.status)
                    ),
                    priority=str(item.priority) if item.priority else None,
                    completion_notes=item.completion_notes,
                    created_at=(item.created_at.isoformat() if item.created_at else ""),
                )
            )

    if source != "meeting":
        # ── Minutes action items (scoped to organization via MeetingMinutes) ──
        # An item assigned to the caller by member is always theirs to see,
        # whatever the minutes' state or the caller's minutes.view: they may
        # update its status (W52-7), and "Assigned to me" must find it (W52-6).
        # Only the item is disclosed, never the minutes it was recorded in.
        assigned_to_caller = ActionItem.assignee_id == current_user.id
        conditions = [MeetingMinutes.organization_id == org_id]
        if can_view_minutes:
            restriction = minutes_visibility_filter(current_user)
            if restriction is not None:
                conditions.append(or_(restriction, assigned_to_caller))
        else:
            conditions.append(assigned_to_caller)

        if status_filter:
            conditions.append(ActionItem.status == status_filter)
        if open_only:
            conditions.append(minutes_action_item_open())
        if assigned_to_me:
            conditions.append(assigned_to_caller)
        if assignee_id:
            conditions.append(ActionItem.assignee_id == assignee_id)
        if source_id:
            conditions.append(ActionItem.minutes_id == source_id)
        if local_today is not None and overdue:
            conditions.append(minutes_action_item_overdue(local_today))

        result2 = await db.execute(
            select(ActionItem)
            .join(MeetingMinutes, ActionItem.minutes_id == MeetingMinutes.id)
            .where(*conditions)
            .order_by(
                ActionItem.due_date.is_(None),
                func.date(ActionItem.due_date),
                ActionItem.created_at,
                ActionItem.id,
            )
            .limit(window)
        )
        minutes_rows = list(result2.scalars().all())
        if local_today is not None and with_totals:
            await _count_into(
                db,
                page,
                ActionItem.id,
                conditions,
                minutes_action_item_open(),
                minutes_action_item_overdue(local_today),
                join=(MeetingMinutes, ActionItem.minutes_id == MeetingMinutes.id),
            )
        for minutes_item in minutes_rows:
            minutes_items.append(
                ActionItemSummary(
                    id=minutes_item.id,
                    source="minutes",
                    source_id=minutes_item.minutes_id,
                    description=minutes_item.description,
                    assignee_id=minutes_item.assignee_id,
                    assignee_name=minutes_item.assignee_name,
                    due_date=_calendar_day(minutes_item.due_date),
                    status=(
                        minutes_item.status.value
                        if hasattr(minutes_item.status, "value")
                        else str(minutes_item.status)
                    ),
                    priority=(
                        (
                            minutes_item.priority.value
                            if hasattr(minutes_item.priority, "value")
                            else str(minutes_item.priority)
                        )
                        if minutes_item.priority
                        else None
                    ),
                    completion_notes=minutes_item.completion_notes,
                    carried_forward=minutes_item.carried_forward_at is not None,
                    created_at=(
                        minutes_item.created_at.isoformat()
                        if minutes_item.created_at
                        else ""
                    ),
                )
            )

    # Sorted across both halves before the page is cut, so page two starts
    # where page one ended whichever half its rows come from.
    merged = list(heapq.merge(meeting_items, minutes_items, key=_merge_key))
    page.items = merged[offset:window]
    return page


async def _count_into(
    db: AsyncSession,
    page: ActionItemPage,
    id_column,
    conditions: list,
    open_clause,
    overdue_clause,
    join: tuple | None = None,
) -> None:
    """Add one half's totals, under the same filters as its rows, to *page*."""
    query = select(
        func.count(id_column),
        func.coalesce(func.sum(case((open_clause, 1), else_=0)), 0),
        func.coalesce(func.sum(case((overdue_clause, 1), else_=0)), 0),
    )
    if join is not None:
        query = query.join(*join)
    total, open_total, overdue_total = (
        await db.execute(query.where(*conditions))
    ).one()
    page.total += int(total or 0)
    page.open_total += int(open_total or 0)
    page.overdue_total += int(overdue_total or 0)


async def _meeting_item_labels(
    db: AsyncSession, org_id: str, rows: list[MeetingActionItem]
) -> tuple[dict[str, str], dict[str, str]]:
    """Assignee names and meeting titles for one page of meeting items.

    A meeting item stores only the assignee's id, so without this the screen
    showed a meeting item with nobody against it. Both lookups are confined to
    the caller's department.
    """
    user_ids = {r.assigned_to for r in rows if r.assigned_to}
    meeting_ids = {r.meeting_id for r in rows}
    names: dict[str, str] = {}
    titles: dict[str, str] = {}
    if user_ids:
        result = await db.execute(
            select(User.id, User.first_name, User.last_name, User.preferred_name).where(
                User.id.in_(user_ids), User.organization_id == org_id
            )
        )
        names = {
            uid: format_display_name(first, last, preferred)
            for uid, first, last, preferred in result.all()
        }
    if meeting_ids:
        meeting_rows = await db.execute(
            select(Meeting.id, Meeting.title).where(
                Meeting.id.in_(meeting_ids), Meeting.organization_id == org_id
            )
        )
        titles = {mid: title for mid, title in meeting_rows.all()}
    return names, titles


@router.get("/community-engagement/events", response_model=list[CommunityEventReach])
async def get_community_engagement_events(
    period: Literal["month", "quarter", "year", "rolling_12", "all"] = Query("all"),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("events.manage")),
) -> list[CommunityEventReach]:
    """Every outreach event held in the period, for the report's export.

    The report itself lists only the most recent; this is the full set its
    totals are computed over.
    """
    rows = await CommunityEngagementService(db).events(
        str(current_user.organization_id), period
    )
    return [CommunityEventReach(**row) for row in rows]


@router.get("/community-engagement", response_model=CommunityEngagement)
async def get_community_engagement(
    period: Literal["month", "quarter", "year", "rolling_12", "all"] = Query("all"),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("events.manage")),
) -> CommunityEngagement:
    """
    Outreach Impact metrics for the Community Outreach Manager.
    Aggregates public event data and attendee counts.
    """
    org_id = current_user.organization_id
    # The shared outreach rule (pitfall #29): the period report beside these
    # all-time figures, the dashboard pulse card and the Overview all read it,
    # so a request scheduled onto a drill counts here as it does there. It
    # also excludes cancelled and draft events, which the tallies must too.
    outreach = counted_outreach_clause(str(org_id))
    outreach_ids = select(Event.id).where(outreach)

    total_public = (
        await db.execute(select(func.count(Event.id)).where(outreach))
    ).scalar() or 0

    # Checked-in members and guests at those same events.
    total_member_attendees = (
        await db.execute(
            select(func.count(EventRSVP.id)).where(
                EventRSVP.organization_id == org_id,
                EventRSVP.checked_in.is_(True),
                EventRSVP.event_id.in_(outreach_ids),
            )
        )
    ).scalar() or 0
    total_external = (
        await db.execute(
            select(func.count(EventExternalAttendee.id)).where(
                EventExternalAttendee.organization_id == org_id,
                EventExternalAttendee.checked_in.is_(True),
                EventExternalAttendee.event_id.in_(outreach_ids),
            )
        )
    ).scalar() or 0

    upcoming_public = (
        await db.execute(
            select(func.count(Event.id)).where(
                outreach, Event.start_datetime >= datetime.now(timezone.utc)
            )
        )
    ).scalar() or 0

    report = await CommunityEngagementService(db).report(str(org_id), period)
    return CommunityEngagement(
        total_public_events=total_public,
        total_member_attendees=total_member_attendees,
        total_external_attendees=total_external,
        upcoming_public_events=upcoming_public,
        **report,
    )
