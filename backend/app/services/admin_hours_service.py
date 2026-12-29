"""
Admin Hours Service

Business logic for admin hours tracking, including QR-based clock-in/clock-out,
manual entry, and approval workflows.
"""

from datetime import date, datetime, timedelta, timezone
from typing import Any, AsyncIterator, Dict, List, Optional, Sequence, Tuple

from loguru import logger
from sqlalchemy import Select, and_, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import aliased, selectinload

from app.core.audit import log_audit_event
from app.core.event_audience import (
    INCLUDE_RESTRICTED,
    PRIVATE_MEETING_TITLE,
    hidden_from_viewer,
    limited_viewer_id,
)
from app.models.admin_hours import (
    EVENT_TYPE_WITHOUT_ADMIN_HOURS_REASON,
    EVENT_TYPES_WITHOUT_ADMIN_HOURS,
    AdminHoursCategory,
    AdminHoursEntry,
    AdminHoursEntryMethod,
    AdminHoursEntryStatus,
    EventHourMapping,
)
from app.models.apparatus_event import EventApparatusPlan, EventApparatusSeat
from app.models.event import Event
from app.models.user import Organization, User
from app.services.event_audience_service import hidden_event_ids
from app.services.import_provenance import admin_hours_imported, label_for
from app.services.imported_signup_service import ImportedSignupService
from app.services.separation_of_duties import assert_different_person
from app.services.training_compliance import admin_hours_profile
from app.services.training_waiver_service import (
    SOURCE_LEAVE,
    adjust_required,
    fetch_user_waivers,
    fully_excused,
)
from app.utils.admin_hours_settings import (
    load_admin_hours_review_settings,
    resync_growth_needs_review,
)
from app.utils.csv_export import SafeCsvChunks, collect_csv
from app.utils.held_positions import rank_position_ids
from app.utils.hours import (
    hours_from_minutes,
    meets_required_hours,
    split_minutes_by_percentage,
)
from app.utils.member_names import format_display_name
from app.utils.model_updates import apply_updates
from app.utils.org_locks import SIGNUP_MATCHING, lock_organization_scope
from app.utils.org_timezone import (
    local_day_start_utc,
    resolve_scheduling_timezone,
    today_in,
)
from app.utils.streamed_query import iter_row_batches

# A single manual admin-hours entry cannot span more than a day — bounds the
# absurd-duration self-credit vector on client-supplied times.
MAX_MANUAL_ENTRY_MINUTES = 24 * 60

# Statuses a member may still edit or withdraw on their own entry.
MEMBER_EDITABLE_STATUSES = (
    AdminHoursEntryStatus.PENDING,
    AdminHoursEntryStatus.REJECTED,
)


# Opens the description of an approved entry its event stopped earning, which
# goes back for review (EV2-7). Matched on, so an entry is sent back only once.
UNEARNED_NOTE = (
    "Sent back for review: the event's attendance no longer earns these hours."
)


def _sent_back(entry: AdminHoursEntry) -> bool:
    return bool(entry.description and entry.description.startswith(UNEARNED_NOTE))


def _private_description(entry: AdminHoursEntry) -> str:
    """What stands in for the title of a private meeting the reader is not in.

    The note that an entry was sent back names no meeting, and without it the
    approver would see ordinary pending hours and approve them again.
    """
    if _sent_back(entry):
        return f"{UNEARNED_NOTE} {PRIVATE_MEETING_TITLE}"
    return PRIVATE_MEETING_TITLE


def _ensure_utc(dt: datetime) -> datetime:
    """Ensure a datetime is timezone-aware (UTC).

    MySQL/aiomysql may return naive datetimes even for DateTime(timezone=True)
    columns. This helper assumes naive values are UTC and attaches tzinfo.
    Only for DB-loaded values — client input goes through _require_utc.
    """
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt


def _require_utc(dt: datetime, field: str) -> datetime:
    """Validate a client-supplied timestamp is timezone-aware; normalize to UTC.

    A naive value is ambiguous: the pre-2026-08 frontend sent local wall-clock
    strings, and assuming UTC would store them shifted by the org's UTC offset
    behind a success response. Reject instead of guessing (ValueError -> 400)
    so a stale client gets a clear error rather than corrupt hour records.
    """
    if dt.tzinfo is None:
        raise ValueError(
            f"{field} must include a timezone offset "
            "(UTC, e.g. 2026-08-12T14:00:00Z)"
        )
    return dt.astimezone(timezone.utc)


def _utc_or_none(dt: Optional[datetime]) -> Optional[datetime]:
    return _ensure_utc(dt) if dt is not None else None


def mapping_effect(event_type: Optional[str]) -> Dict[str, Any]:
    """Whether a mapping can credit anything, for the settings screen.

    A mapping for a type in EVENT_TYPES_WITHOUT_ADMIN_HOURS is stored but inert
    (CLAUDE.md pitfall #19): the screen labels it rather than showing it as
    live.
    """
    if event_type in EVENT_TYPES_WITHOUT_ADMIN_HOURS:
        return {
            "in_effect": False,
            "not_in_effect_reason": EVENT_TYPE_WITHOUT_ADMIN_HOURS_REASON,
        }
    return {"in_effect": True, "not_in_effect_reason": None}


def category_mapping_effect(
    event_type: Optional[str], category_active: bool
) -> Dict[str, Any]:
    """``mapping_effect``, and whether the mapping's category is in use."""
    effect = mapping_effect(event_type)
    if effect["in_effect"] and not category_active:
        return {
            "in_effect": False,
            "not_in_effect_reason": (
                "Its Admin Hours category is switched off, so it credits nothing."
            ),
        }
    return effect


def _cap_over_limit(
    entry: "AdminHoursEntry", max_hours: Optional[float], now: datetime
) -> bool:
    """Cap an open session that has run past its category's limit.

    The one rule for both the stale-session sweep and a member's own clock-out,
    so the two cannot drift (pitfall #29): the session ends at clock-in plus the
    limit, is credited the limit, carries the note, and goes to review. Returns
    whether it was capped.

    A limit too large for a timedelta (the column takes any float) is no limit:
    raising here took down the sweep for every department, every run.
    """
    if not max_hours:
        return False
    try:
        max_duration = timedelta(hours=max_hours)
    except OverflowError:
        return False
    clock_in = _ensure_utc(entry.clock_in_at)
    if now - clock_in <= max_duration:
        return False
    entry.clock_out_at = clock_in + max_duration
    entry.duration_minutes = int(max_hours * 60)
    entry.system_note = f"Auto-closed: exceeded {max_hours}h session limit"
    entry.status = AdminHoursEntryStatus.PENDING
    return True


class AdminHoursService:
    """Service for managing admin hours categories and entries."""

    def __init__(self, db: AsyncSession):
        self.db = db

    # =========================================================================
    # Categories
    # =========================================================================

    async def list_categories(
        self,
        organization_id: str,
        include_inactive: bool = False,
    ) -> List[AdminHoursCategory]:
        """List all admin hours categories for an organization."""
        query = select(AdminHoursCategory).where(
            AdminHoursCategory.organization_id == organization_id
        )
        if not include_inactive:
            query = query.where(AdminHoursCategory.is_active.is_(True))
        query = query.order_by(AdminHoursCategory.sort_order, AdminHoursCategory.name)
        result = await self.db.execute(query)
        return list(result.scalars().all())

    async def get_category(
        self, category_id: str, organization_id: str
    ) -> Optional[AdminHoursCategory]:
        """Get a single category by ID."""
        result = await self.db.execute(
            select(AdminHoursCategory).where(
                AdminHoursCategory.id == category_id,
                AdminHoursCategory.organization_id == organization_id,
            )
        )
        admin_hours_category: Optional[AdminHoursCategory] = result.scalar_one_or_none()
        return admin_hours_category

    async def _assert_name_free(
        self,
        organization_id: str,
        name: object,
        exclude_id: Optional[str] = None,
    ) -> None:
        """Refuse a second active category with the same name (W70).

        Two "Station Maintenance" categories leave a member choosing between
        identical names at clock-in and split the summary's hours across two
        rows nobody can tell apart. Compared case-insensitively and trimmed;
        an inactive category does not count, so a retired name can be reused.
        """
        if not isinstance(name, str) or not name.strip():
            return
        # Two officers adding the same name at once both read "free" and both
        # insert, and no unique index can stop them: the rule ignores case and
        # retired rows. Lock the organization row so the second waits, and make
        # the check itself a locking read, because under REPEATABLE READ a plain
        # SELECT answers from the transaction's first snapshot, which predates
        # the lock (CLAUDE.md pitfall #27). Nothing else here locks category
        # rows, and no code that holds this lock waits on them, so there is no
        # lock-order inversion to guard against.
        await self.db.execute(
            select(Organization.id)
            .where(Organization.id == organization_id)
            .with_for_update()
        )
        query = (
            select(AdminHoursCategory.id)
            .where(
                AdminHoursCategory.organization_id == organization_id,
                AdminHoursCategory.is_active.is_(True),
                func.lower(func.trim(AdminHoursCategory.name)) == name.strip().lower(),
            )
            .with_for_update()
        )
        if exclude_id is not None:
            query = query.where(AdminHoursCategory.id != exclude_id)
        if (await self.db.execute(query.limit(1))).scalar_one_or_none() is not None:
            raise ValueError(
                f'There is already an active category named "{name.strip()}".'
            )

    async def create_category(
        self,
        organization_id: str,
        created_by: str,
        **kwargs: object,
    ) -> AdminHoursCategory:
        """Create a new admin hours category."""
        await self._assert_name_free(organization_id, kwargs.get("name"))
        category = AdminHoursCategory(
            organization_id=organization_id,
            created_by=created_by,
            **kwargs,
        )
        self.db.add(category)
        await self.db.flush()
        await self.db.refresh(category, ["created_at", "updated_at"])
        return category

    async def update_category(
        self,
        category_id: str,
        organization_id: str,
        updated_by: str,
        **kwargs: object,
    ) -> AdminHoursCategory:
        """Update an existing category.

        All provided kwargs are set on the model via `apply_updates`,
        including explicit None values against a nullable column (e.g.
        setting description=None clears it) — a None against a NOT NULL
        column (name, require_approval, is_active, sort_order) raises a
        clean ValueError instead of a flush-time IntegrityError. Only pass
        fields that were actually provided by the caller (use exclude_unset
        on the schema).
        """
        category = await self.get_category(category_id, organization_id)
        if not category:
            raise ValueError("Category not found")

        # Retiring through an update is the same act as DELETE, so it is held
        # to the same rule: not while a member is still clocked in to it.
        if kwargs.get("is_active") is False and category.is_active:
            await self._assert_no_active_sessions(category_id, organization_id)

        # A rename, or reactivating a category whose name has since been taken.
        if kwargs.get("is_active", category.is_active):
            await self._assert_name_free(
                organization_id,
                kwargs.get("name", category.name),
                exclude_id=category.id,
            )

        apply_updates(category, kwargs, skip={"organization_id", "id"})
        category.updated_by = updated_by
        await self.db.flush()
        await self.db.refresh(category, ["created_at", "updated_at"])
        return category

    async def delete_category(self, category_id: str, organization_id: str) -> None:
        """Soft-delete a category by deactivating it."""
        category = await self.get_category(category_id, organization_id)
        if not category:
            raise ValueError("Category not found")

        await self._assert_no_active_sessions(category_id, organization_id)

        category.is_active = False
        await self.db.flush()

    async def _assert_no_active_sessions(
        self, category_id: str, organization_id: str
    ) -> None:
        """Refuse to retire a category a member is still clocked in to."""
        # Check for active sessions using this category (AH-5: org-scoped)
        active_count_result = await self.db.execute(
            select(func.count()).where(
                AdminHoursEntry.category_id == category_id,
                AdminHoursEntry.organization_id == organization_id,
                AdminHoursEntry.status == AdminHoursEntryStatus.ACTIVE,
            )
        )
        active_count = active_count_result.scalar() or 0
        if active_count > 0:
            raise ValueError(
                "Cannot delete category with active clock-in sessions. "
                "Please ensure all members have clocked out first."
            )

    # =========================================================================
    # QR Code Data
    # =========================================================================

    async def get_qr_data(self, category_id: str, organization_id: str) -> Dict:
        """Get data for QR code display page."""
        category = await self.get_category(category_id, organization_id)
        if not category:
            raise ValueError("Category not found")
        if not category.is_active:
            raise ValueError("This category is no longer active")

        # Get organization name
        org_result = await self.db.execute(
            select(Organization).where(Organization.id == organization_id)
        )
        org = org_result.scalar_one_or_none()

        return {
            "category_id": category.id,
            "category_name": category.name,
            "category_description": category.description,
            "category_color": category.color,
            "organization_name": org.name if org else None,
        }

    # =========================================================================
    # Clock In / Clock Out
    # =========================================================================

    async def clock_in(
        self,
        category_id: str,
        user_id: str,
        organization_id: str,
        entry_method: AdminHoursEntryMethod = AdminHoursEntryMethod.QR_SCAN,
    ) -> AdminHoursEntry:
        """Clock a user in to an admin hours category.

        ``entry_method`` records how the session was started. It defaults to
        the QR path this was written for; a caller that is something else — the
        ID card station — must say so, or the entry claims a member scanned a
        code when an officer tapped their card.
        """
        category = await self.get_category(category_id, organization_id)
        if not category:
            raise ValueError("Category not found")
        if not category.is_active:
            raise ValueError("This category is no longer active")

        # Lock the caller's own User row (guaranteed to exist, one per user)
        # to serialize concurrent clock-ins for the same user — a double-tap
        # or two open tabs racing here could otherwise both pass the
        # active-session check and both insert an ACTIVE entry, corrupting
        # the "one active session at a time" invariant `clock_out`/
        # `get_active_session` depend on (Pitfall #27).
        await self.db.execute(
            select(User.id).where(User.id == user_id).with_for_update()
        )

        # Check for existing active session (any category) — a locking read,
        # not a plain SELECT: the User lock above doesn't by itself refresh
        # this transaction's snapshot for a different table.
        active = await self._get_active_session(
            user_id, organization_id, for_update=True
        )
        if active:
            if active.category_id == category_id:
                raise ValueError("ALREADY_CLOCKED_IN")
            raise ValueError(
                "You already have an active session. "
                "Please clock out of your current session first."
            )

        entry = AdminHoursEntry(
            organization_id=organization_id,
            user_id=user_id,
            category_id=category_id,
            clock_in_at=datetime.now(timezone.utc),
            entry_method=entry_method,
            status=AdminHoursEntryStatus.ACTIVE,
        )
        self.db.add(entry)
        await self.db.flush()
        await self.db.refresh(entry, ["created_at", "updated_at"])

        logger.info("User {} clocked in to category {}", user_id, category_id)
        return entry

    async def clock_out(
        self, entry_id: str, user_id: str, organization_id: str
    ) -> AdminHoursEntry:
        """Clock out a user from an active admin hours session.

        `user_id`-scoping alone happens to make this safe today (one org per
        user), but the query itself carried no org anchor — the same
        CLAUDE.md Pitfall #14a gap `clock_out_by_category` closed on its own
        query. Filtering explicitly costs nothing for a valid call and closes
        the gap on this query too, rather than leaving it as an implicit
        cross-method invariant.
        """
        # Locked, and re-read: the stale-session sweep and an officer's force
        # clock-out close the same row, and without the lock a clock-out that
        # read it before their commit wrote the uncapped time and APPROVED
        # back over the capped, pending result (pitfall #27).
        result = await self.db.execute(
            select(AdminHoursEntry)
            .where(
                AdminHoursEntry.id == entry_id,
                AdminHoursEntry.user_id == user_id,
                AdminHoursEntry.organization_id == str(organization_id),
                AdminHoursEntry.status == AdminHoursEntryStatus.ACTIVE,
            )
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        entry: Optional[AdminHoursEntry] = result.scalar_one_or_none()
        if not entry:
            raise ValueError("No active session found")

        now = datetime.now(timezone.utc)
        category = await self.get_category(entry.category_id, entry.organization_id)
        max_hours = category.max_hours_per_session if category else None

        # A session past its category's limit gets exactly what the sweep would
        # have given it, whichever reaches it first: capped at the limit and
        # sent for review. Clocking out between the limit and the next sweep
        # used to keep the whole session and, on a category that needs no
        # approval, approve it.
        if _cap_over_limit(entry, max_hours, now):
            await self.db.flush()
            await self._audit_auto_closed(
                [(entry, float(max_hours or 0))], user_id, None, trigger="clock_out"
            )
            await self.db.refresh(entry, ["created_at", "updated_at"])
            logger.info(
                "User {} clocked out past the session limit: capped at {} minutes",
                user_id,
                entry.duration_minutes,
            )
            return entry

        entry.clock_out_at = now
        duration = now - _ensure_utc(entry.clock_in_at)
        entry.duration_minutes = int(duration.total_seconds() / 60)

        # Determine status based on category approval settings
        entry.status = self._determine_post_clockout_status(
            category, entry.duration_minutes
        )
        # A category with no session limit has nothing to cap a forgotten
        # clock-in at, and one that needs no approval then approved three
        # days in full. A session longer than a manual entry may be goes to
        # an officer instead (owner decision 2026-12-16, AH2-3).
        if not max_hours and entry.duration_minutes > MAX_MANUAL_ENTRY_MINUTES:
            entry.status = AdminHoursEntryStatus.PENDING
        # Stamp an approval timestamp on auto-approval so the audit trail isn't
        # left with an APPROVED entry that has no approved_at (approved_by stays
        # None to denote a system/auto approval).
        if entry.status == AdminHoursEntryStatus.APPROVED:
            entry.approved_at = now

        await self.db.flush()
        await self.db.refresh(entry, ["created_at", "updated_at"])
        logger.info("User {} clocked out: {} minutes", user_id, entry.duration_minutes)
        return entry

    async def clock_out_by_category(
        self, category_id: str, user_id: str, organization_id: str
    ) -> AdminHoursEntry:
        """Clock out from a specific category (used when scanning same QR again).

        `user_id`-scoping alone happens to make this safe today (an entry's
        `category_id` is always org-consistent, since `clock_in` validates the
        category is in-org before creating it) — but the query itself carried
        no org anchor, which is the letter of CLAUDE.md Pitfall #14a regardless
        of whether today's callers exploit it. Filtering explicitly costs
        nothing for a valid call and closes the gap on the query itself.
        """
        result = await self.db.execute(
            select(AdminHoursEntry).where(
                AdminHoursEntry.category_id == category_id,
                AdminHoursEntry.user_id == user_id,
                AdminHoursEntry.organization_id == str(organization_id),
                AdminHoursEntry.status == AdminHoursEntryStatus.ACTIVE,
            )
        )
        entry = result.scalar_one_or_none()
        if not entry:
            raise ValueError("No active session found for this category")

        return await self.clock_out(entry.id, user_id, organization_id)

    async def get_active_session(
        self, user_id: str, organization_id: str
    ) -> Optional[Dict]:
        """Get the user's current active session with category info."""
        entry = await self._get_active_session(user_id, organization_id)
        if not entry:
            return None

        category = await self.db.execute(
            select(AdminHoursCategory).where(
                AdminHoursCategory.id == entry.category_id,
                AdminHoursCategory.organization_id == organization_id,
            )
        )
        cat = category.scalar_one_or_none()

        now = datetime.now(timezone.utc)
        elapsed = now - _ensure_utc(entry.clock_in_at)
        elapsed_minutes = int(elapsed.total_seconds() / 60)

        max_minutes: Optional[int] = None
        if cat and cat.max_hours_per_session:
            max_minutes = int(cat.max_hours_per_session * 60)

        return {
            "id": entry.id,
            "category_id": entry.category_id,
            "category_name": cat.name if cat else "Unknown",
            "category_color": cat.color if cat else None,
            "clock_in_at": entry.clock_in_at,
            "elapsed_minutes": elapsed_minutes,
            "max_session_minutes": max_minutes,
        }

    async def _get_active_session(
        self, user_id: str, organization_id: str, for_update: bool = False
    ) -> Optional[AdminHoursEntry]:
        """Internal: get the active entry for a user (AH-5: org-scoped).

        ``for_update``: a locking read, for `clock_in`'s race guard below —
        under REPEATABLE READ, a plain SELECT could still answer from a
        stale snapshot even with the caller's User row locked separately
        (Pitfall #27), so the check itself has to be a locking read too. The
        read path (`get_active_session`) never needs this.
        """
        query = select(AdminHoursEntry).where(
            AdminHoursEntry.user_id == user_id,
            AdminHoursEntry.organization_id == organization_id,
            AdminHoursEntry.status == AdminHoursEntryStatus.ACTIVE,
        )
        if for_update:
            query = query.with_for_update(of=AdminHoursEntry)
        result = await self.db.execute(query)
        admin_hours_entry: Optional[AdminHoursEntry] = result.scalar_one_or_none()
        return admin_hours_entry

    # =========================================================================
    # Active Sessions (Admin)
    # =========================================================================

    async def list_active_sessions(
        self,
        organization_id: str,
    ) -> List[Dict]:
        """List all currently active sessions across the organization (admin view).

        Returns session info with user name, category details, and elapsed time.
        """
        now = datetime.now(timezone.utc)

        result = await self.db.execute(
            select(
                AdminHoursEntry,
                AdminHoursCategory.name,
                AdminHoursCategory.color,
                AdminHoursCategory.max_hours_per_session,
                User.first_name,
                User.last_name,
                User.preferred_name,
            )
            .join(
                AdminHoursCategory,
                AdminHoursEntry.category_id == AdminHoursCategory.id,
            )
            .join(User, AdminHoursEntry.user_id == User.id)
            .where(
                AdminHoursEntry.organization_id == organization_id,
                AdminHoursEntry.status == AdminHoursEntryStatus.ACTIVE,
            )
            .order_by(AdminHoursEntry.clock_in_at.asc())
        )
        rows = result.all()

        sessions = []
        for (
            entry,
            cat_name,
            cat_color,
            max_hours,
            first_name,
            last_name,
            preferred_name,
        ) in rows:
            elapsed = now - _ensure_utc(entry.clock_in_at)
            elapsed_minutes = int(elapsed.total_seconds() / 60)

            max_minutes: Optional[int] = None
            if max_hours is not None:
                max_minutes = int(max_hours * 60)

            sessions.append(
                {
                    "id": entry.id,
                    "category_id": entry.category_id,
                    "category_name": cat_name,
                    "category_color": cat_color,
                    "user_id": entry.user_id,
                    "user_name": format_display_name(
                        first_name, last_name, preferred_name
                    ),
                    "clock_in_at": entry.clock_in_at,
                    "elapsed_minutes": elapsed_minutes,
                    "max_session_minutes": max_minutes,
                    "description": entry.description,
                }
            )
        return sessions

    async def admin_force_clock_out(
        self,
        entry_id: str,
        organization_id: str,
        admin_id: str,
    ) -> AdminHoursEntry:
        """Force-end an active session on behalf of a user (admin action).

        The session is clocked out at the current time. The resulting entry
        goes to pending status for review since it was force-ended.
        """
        result = await self.db.execute(
            select(AdminHoursEntry)
            .where(
                AdminHoursEntry.id == entry_id,
                AdminHoursEntry.organization_id == organization_id,
                AdminHoursEntry.status == AdminHoursEntryStatus.ACTIVE,
            )
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        entry: Optional[AdminHoursEntry] = result.scalar_one_or_none()
        if not entry:
            raise ValueError("Active session not found")

        now = datetime.now(timezone.utc)

        # The session limit is one rule whoever ends the session (pitfall #29):
        # a session past it gets what the sweep or the member's own clock-out
        # would have given it, not every hour since the forgotten clock-in.
        category = await self.get_category(entry.category_id, organization_id)
        max_hours = category.max_hours_per_session if category else None
        if _cap_over_limit(entry, max_hours, now):
            await self.db.flush()
            await self._audit_auto_closed(
                [(entry, float(max_hours or 0))],
                admin_id,
                None,
                trigger="force_clock_out",
            )
            await self.db.refresh(entry, ["created_at", "updated_at"])
            logger.info(
                "Admin {} force-clocked-out session {} past its limit: capped at "
                "{} min",
                admin_id,
                entry_id,
                entry.duration_minutes,
            )
            return entry

        entry.clock_out_at = now
        duration = now - _ensure_utc(entry.clock_in_at)
        entry.duration_minutes = int(duration.total_seconds() / 60)

        # Force-ended sessions go to pending for review
        entry.system_note = "Session ended by admin"
        entry.status = AdminHoursEntryStatus.PENDING
        await self.db.flush()
        await self.db.refresh(entry, ["created_at", "updated_at"])

        logger.info(
            "Admin {} force-clocked-out session {} for user {} ({} min)",
            admin_id,
            entry_id,
            entry.user_id,
            entry.duration_minutes,
        )
        return entry

    # =========================================================================
    # Manual Entry
    # =========================================================================

    async def create_manual_entry(
        self,
        organization_id: str,
        user_id: str,
        category_id: str,
        clock_in_at: datetime,
        clock_out_at: datetime,
        description: Optional[str] = None,
    ) -> AdminHoursEntry:
        """Create a manual admin hours entry."""
        clock_in_at = _require_utc(clock_in_at, "clock_in_at")
        clock_out_at = _require_utc(clock_out_at, "clock_out_at")

        category = await self.get_category(category_id, organization_id)
        if not category:
            raise ValueError("Category not found")
        if not category.is_active:
            raise ValueError("This category is no longer active")

        if clock_out_at <= clock_in_at:
            raise ValueError("Clock-out time must be after clock-in time")

        # Prevent future entries — both ends must be at or before now (the times
        # are client-supplied, unlike a server-timed clock-out).
        now = datetime.now(timezone.utc)
        if clock_in_at > now:
            raise ValueError("Clock-in time cannot be in the future")
        if clock_out_at > now:
            raise ValueError("Clock-out time cannot be in the future")

        duration = clock_out_at - clock_in_at
        duration_minutes = int(duration.total_seconds() / 60)

        if duration_minutes < 1:
            raise ValueError("Duration must be at least 1 minute")
        # Sanity cap: a single admin-hours entry can't span more than a day.
        if duration_minutes > MAX_MANUAL_ENTRY_MINUTES:
            raise ValueError("A single entry cannot exceed 24 hours")

        # Lock the member's own User row (Pitfall #27) before the overlap
        # check: this is a read-then-write race without it — two simultaneous
        # manual-entry submissions for the same member could otherwise both
        # see zero overlap and both insert, producing two overlapping PENDING
        # entries. Same "lock the guaranteed parent row" pattern as clock_in.
        await self.db.execute(
            select(User.id).where(User.id == user_id).with_for_update()
        )

        # Check for overlapping entries
        overlap = await self._check_overlap(
            user_id, organization_id, clock_in_at, clock_out_at, for_update=True
        )
        if overlap:
            raise ValueError(
                "This time range overlaps with an existing entry. "
                "Please adjust the times."
            )

        # Manual entries carry fully client-supplied times, so they always
        # require officer review — never auto-approve them (that would let a
        # member self-credit fabricated/backdated time). Auto-approval remains
        # only for server-timed clock-outs.
        status = AdminHoursEntryStatus.PENDING

        entry = AdminHoursEntry(
            organization_id=organization_id,
            user_id=user_id,
            category_id=category_id,
            clock_in_at=clock_in_at,
            clock_out_at=clock_out_at,
            duration_minutes=duration_minutes,
            description=description,
            entry_method=AdminHoursEntryMethod.MANUAL,
            status=status,
        )
        self.db.add(entry)
        await self.db.flush()
        await self.db.refresh(entry, ["created_at", "updated_at"])
        return entry

    # =========================================================================
    # Entries Listing
    # =========================================================================

    async def list_my_entries(
        self,
        user_id: str,
        organization_id: str,
        status_filter: Optional[str] = None,
        category_id: Optional[str] = None,
        start_date: Optional[datetime] = None,
        end_date: Optional[datetime] = None,
        skip: int = 0,
        limit: int = 50,
    ) -> Tuple[List[Dict], int]:
        """List entries for the current user with category info.

        Returns (entries, total_count) to support pagination.
        """
        Approver = aliased(User)
        base_where = and_(
            AdminHoursEntry.user_id == user_id,
            AdminHoursEntry.organization_id == organization_id,
        )
        query = (
            select(
                AdminHoursEntry,
                AdminHoursCategory.name,
                AdminHoursCategory.color,
                Approver.first_name,
                Approver.last_name,
                Approver.preferred_name,
                Event.title,
                hidden_from_viewer(
                    AdminHoursEntry.source_event_id, AdminHoursEntry.user_id
                ),
            )
            .join(
                AdminHoursCategory,
                AdminHoursEntry.category_id == AdminHoursCategory.id,
            )
            .outerjoin(Approver, AdminHoursEntry.approved_by == Approver.id)
            .outerjoin(Event, AdminHoursEntry.source_event_id == Event.id)
            .where(base_where)
        )
        count_query = select(func.count(AdminHoursEntry.id)).where(base_where)

        if status_filter:
            query = query.where(AdminHoursEntry.status == status_filter)
            count_query = count_query.where(AdminHoursEntry.status == status_filter)
        if category_id:
            query = query.where(AdminHoursEntry.category_id == category_id)
            count_query = count_query.where(AdminHoursEntry.category_id == category_id)
        if start_date:
            query = query.where(AdminHoursEntry.clock_in_at >= start_date)
            count_query = count_query.where(AdminHoursEntry.clock_in_at >= start_date)
        if end_date:
            query = query.where(AdminHoursEntry.clock_in_at <= end_date)
            count_query = count_query.where(AdminHoursEntry.clock_in_at <= end_date)

        total_result = await self.db.execute(count_query)
        total = total_result.scalar() or 0

        query = query.order_by(
            # An event credits every attendee at one time, so the id settles which
            # page a row falls on.
            AdminHoursEntry.clock_in_at.desc(),
            AdminHoursEntry.id,
        )
        query = query.offset(skip).limit(limit)

        # The event's title is read past the audience rule: a row the reader
        # may not see is masked below by its hidden flag, and a member's own
        # row keeps the title of a meeting they have since left.
        result = await self.db.execute(
            query.execution_options(**{INCLUDE_RESTRICTED: True})
        )
        rows = result.all()

        entries = []
        for row in rows:
            entry, cat_name, cat_color = row[0], row[1], row[2]
            approver_first, approver_last, approver_preferred = row[3], row[4], row[5]
            event_title = row[6]
            d = self._entry_to_dict(
                entry, cat_name, cat_color, source_event_name=event_title
            )
            if row[7]:
                # Hours from a restricted meeting the reader may not see, on
                # someone else's record: the title, copied in, does not show.
                d["description"] = _private_description(entry)
                d["source_event_name"] = PRIVATE_MEETING_TITLE
            if approver_first and approver_last:
                d["approver_name"] = format_display_name(
                    approver_first, approver_last, approver_preferred
                )
            entries.append(d)
        return entries, total

    async def list_all_entries(
        self,
        organization_id: str,
        status_filter: Optional[str] = None,
        category_id: Optional[str] = None,
        user_id: Optional[str] = None,
        start_date: Optional[datetime] = None,
        end_date: Optional[datetime] = None,
        skip: int = 0,
        limit: int = 50,
    ) -> Tuple[List[Dict], int]:
        """List all entries for an organization (admin view).

        Returns (entries, total_count) to support pagination.
        """
        EntryUser = aliased(User)
        Approver = aliased(User)
        base_where = AdminHoursEntry.organization_id == organization_id

        query = (
            select(
                AdminHoursEntry,
                AdminHoursCategory.name,
                AdminHoursCategory.color,
                EntryUser.first_name,
                EntryUser.last_name,
                EntryUser.preferred_name,
                Approver.first_name,
                Approver.last_name,
                Approver.preferred_name,
                Event.title,
                hidden_from_viewer(
                    AdminHoursEntry.source_event_id, AdminHoursEntry.user_id
                ),
            )
            .join(
                AdminHoursCategory,
                AdminHoursEntry.category_id == AdminHoursCategory.id,
            )
            .join(EntryUser, AdminHoursEntry.user_id == EntryUser.id)
            .outerjoin(Approver, AdminHoursEntry.approved_by == Approver.id)
            .outerjoin(Event, AdminHoursEntry.source_event_id == Event.id)
            .where(base_where)
        )
        count_query = select(func.count(AdminHoursEntry.id)).where(base_where)

        if status_filter:
            query = query.where(AdminHoursEntry.status == status_filter)
            count_query = count_query.where(AdminHoursEntry.status == status_filter)
        if category_id:
            query = query.where(AdminHoursEntry.category_id == category_id)
            count_query = count_query.where(AdminHoursEntry.category_id == category_id)
        if user_id:
            query = query.where(AdminHoursEntry.user_id == user_id)
            count_query = count_query.where(AdminHoursEntry.user_id == user_id)
        if start_date:
            query = query.where(AdminHoursEntry.clock_in_at >= start_date)
            count_query = count_query.where(AdminHoursEntry.clock_in_at >= start_date)
        if end_date:
            query = query.where(AdminHoursEntry.clock_in_at <= end_date)
            count_query = count_query.where(AdminHoursEntry.clock_in_at <= end_date)

        total_result = await self.db.execute(count_query)
        total = total_result.scalar() or 0

        query = query.order_by(
            # An event credits every attendee at one time, so the id settles which
            # page a row falls on.
            AdminHoursEntry.clock_in_at.desc(),
            AdminHoursEntry.id,
        )
        query = query.offset(skip).limit(limit)

        # The event's title is read past the audience rule: a row the reader
        # may not see is masked below by its hidden flag, and a member's own
        # row keeps the title of a meeting they have since left.
        result = await self.db.execute(
            query.execution_options(**{INCLUDE_RESTRICTED: True})
        )
        rows = result.all()

        entries = []
        for row in rows:
            entry = row[0]
            cat_name = row[1]
            cat_color = row[2]
            first_name = row[3]
            last_name = row[4]
            preferred_name = row[5]
            approver_first = row[6]
            approver_last = row[7]
            approver_preferred = row[8]
            event_title = row[9]
            d = self._entry_to_dict(
                entry, cat_name, cat_color, source_event_name=event_title
            )
            if row[10]:
                # Hours from a restricted meeting the reader may not see
                # still count; its title, copied into the entry, does not show.
                d["description"] = _private_description(entry)
                d["source_event_name"] = PRIVATE_MEETING_TITLE
            d["user_name"] = format_display_name(first_name, last_name, preferred_name)
            if approver_first and approver_last:
                d["approver_name"] = format_display_name(
                    approver_first, approver_last, approver_preferred
                )
            entries.append(d)
        return entries, total

    # =========================================================================
    # Edit Pending Entry (Admin)
    # =========================================================================

    async def edit_pending_entry(
        self,
        entry_id: str,
        organization_id: str,
        admin_id: str,
        clock_in_at: Optional[datetime] = None,
        clock_out_at: Optional[datetime] = None,
        description: Optional[str] = None,
        category_id: Optional[str] = None,
    ) -> AdminHoursEntry:
        """Edit a pending entry's times, description, or category.

        Only pending entries can be edited. Duration is recalculated
        from the (possibly updated) clock-in and clock-out times.
        """
        if not await self._lock_owner_row(entry_id, organization_id):
            raise ValueError("Pending entry not found")

        # Re-fetch (and lock) the entry itself, re-validating PENDING against
        # the committed row. Without `with_for_update()` here, a concurrent
        # approve/reject or bulk-approve on this same entry could read PENDING
        # at the same moment this method does, and both operations' updates
        # would then combine into an approved entry whose hours the approver
        # never actually reviewed.
        result = await self.db.execute(
            select(AdminHoursEntry)
            .where(
                AdminHoursEntry.id == entry_id,
                AdminHoursEntry.organization_id == organization_id,
                AdminHoursEntry.status == AdminHoursEntryStatus.PENDING,
            )
            .with_for_update()
        )
        entry: Optional[AdminHoursEntry] = result.scalar_one_or_none()
        if not entry:
            raise ValueError("Pending entry not found")
        if await self.masks_description(entry):
            # The officer was shown "Private meeting" in place of the title,
            # so whatever comes back is not an edit of the real description.
            description = None

        await self._apply_entry_edits(
            entry,
            organization_id,
            clock_in_at=clock_in_at,
            clock_out_at=clock_out_at,
            description=description,
            category_id=category_id,
        )

        await self.db.flush()
        await self.db.refresh(entry, ["created_at", "updated_at"])

        logger.info(
            "Admin {} edited pending entry {} (user {})",
            admin_id,
            entry_id,
            entry.user_id,
        )
        return entry

    async def _apply_entry_edits(
        self,
        entry: AdminHoursEntry,
        organization_id: str,
        clock_in_at: Optional[datetime] = None,
        clock_out_at: Optional[datetime] = None,
        description: Optional[str] = None,
        category_id: Optional[str] = None,
    ) -> None:
        """Apply an edit to an entry already locked by the caller.

        Shared by the officer and member edit paths so both enforce the guards
        `create_manual_entry` applies. The caller must already hold the owner's
        `User` row lock, which `_check_overlap(for_update=True)` relies on.
        """
        if category_id is not None:
            category = await self.get_category(category_id, organization_id)
            if not category:
                raise ValueError("Category not found")
            if not category.is_active:
                raise ValueError("Category is no longer active")
            entry.category_id = category_id

        times_before = (
            _utc_or_none(entry.clock_in_at),
            _utc_or_none(entry.clock_out_at),
        )
        if clock_in_at is not None:
            entry.clock_in_at = _require_utc(clock_in_at, "clock_in_at")

        if clock_out_at is not None:
            entry.clock_out_at = _require_utc(clock_out_at, "clock_out_at")

        if times_before != (
            _utc_or_none(entry.clock_in_at),
            _utc_or_none(entry.clock_out_at),
        ):
            # Somebody has now said when it was.
            entry.times_assumed = False

        # None leaves the description alone; a blank string clears it.
        if description is not None:
            entry.description = description.strip() or None

        # Validate and recalculate duration — the same guards
        # create_manual_entry applies, since an edit can move these times
        # just as freely as the original manual entry could (future-dating,
        # an unbounded span, or a new overlap with another entry).
        if entry.clock_out_at and entry.clock_in_at:
            start = _ensure_utc(entry.clock_in_at)
            end = _ensure_utc(entry.clock_out_at)
            if end <= start:
                raise ValueError("Clock-out time must be after clock-in time")

            now = datetime.now(timezone.utc)
            if start > now:
                raise ValueError("Clock-in time cannot be in the future")
            if end > now:
                raise ValueError("Clock-out time cannot be in the future")

            duration = end - start
            entry.duration_minutes = int(duration.total_seconds() / 60)
            if entry.duration_minutes < 1:
                raise ValueError("Duration must be at least 1 minute")
            if entry.duration_minutes > MAX_MANUAL_ENTRY_MINUTES:
                raise ValueError("A single entry cannot exceed 24 hours")

            overlap = await self._check_overlap(
                entry.user_id,
                organization_id,
                start,
                end,
                exclude_entry_id=entry.id,
                for_update=True,
            )
            if overlap:
                raise ValueError(
                    "This time range overlaps with an existing entry. "
                    "Please adjust the times."
                )

    async def _lock_owner_row(
        self, entry_id: str, organization_id: str, user_id: Optional[str] = None
    ) -> Optional[str]:
        """Lock the owning member's `User` row ahead of the entry row.

        The User row is the shared parent for the overlap invariant (Pitfall
        #27) and must be locked before the entry, in the order
        `create_manual_entry` uses, or a create and an edit for the same member
        could take the two locks in opposite orders and deadlock. Passing
        `user_id` restricts the lookup to that member's own entries.
        """
        query = select(AdminHoursEntry.user_id).where(
            AdminHoursEntry.id == entry_id,
            AdminHoursEntry.organization_id == organization_id,
        )
        if user_id is not None:
            query = query.where(AdminHoursEntry.user_id == user_id)
        owner_id: Optional[str] = (await self.db.execute(query)).scalar_one_or_none()
        if not owner_id:
            return None
        await self.db.execute(
            select(User.id)
            .where(User.id == owner_id, User.organization_id == organization_id)
            .with_for_update()
        )
        return owner_id

    async def _get_own_open_entry(
        self, entry_id: str, organization_id: str, user_id: str
    ) -> AdminHoursEntry:
        """Lock and return a member's own entry that is still theirs to change.

        Pending entries have not been decided, and a rejected entry is how an
        officer sends a claim back for correction, so both stay open to the
        member. Approved hours are credited and are an officer's to change.
        """
        if not await self._lock_owner_row(entry_id, organization_id, user_id):
            raise ValueError("Entry not found")
        result = await self.db.execute(
            select(AdminHoursEntry)
            .where(
                AdminHoursEntry.id == entry_id,
                AdminHoursEntry.organization_id == organization_id,
                AdminHoursEntry.user_id == user_id,
            )
            .with_for_update()
        )
        entry: Optional[AdminHoursEntry] = result.scalar_one_or_none()
        if not entry:
            raise ValueError("Entry not found")
        if entry.status not in MEMBER_EDITABLE_STATUSES:
            raise ValueError("Only entries awaiting review or rejected can be changed")
        return entry

    async def edit_own_entry(
        self,
        entry_id: str,
        organization_id: str,
        user_id: str,
        clock_in_at: Optional[datetime] = None,
        clock_out_at: Optional[datetime] = None,
        description: Optional[str] = None,
        category_id: Optional[str] = None,
    ) -> Tuple[AdminHoursEntry, bool]:
        """Let a member correct their own pending or rejected entry.

        Editing a rejected entry resubmits it: it returns to pending and the
        previous decision is cleared, because the officer's rejection applied
        to hours that no longer exist. Returns the entry and whether it was
        resubmitted.

        Changing the times of a session the member did not type in by hand
        marks it, so the reviewer does not read the new times as the clock's
        (owner decision AH2-2). The mark stays, even if the times are put back.
        """
        entry = await self._get_own_open_entry(entry_id, organization_id, user_id)

        # Event-attendance hours are derived from the event's check-in record,
        # and a resync of that event rewrites them in place — a member's edit
        # would be silently overwritten. The attendance record is what to fix.
        if entry.entry_method == AdminHoursEntryMethod.EVENT_ATTENDANCE:
            raise ValueError(
                "Hours credited from event attendance follow the event record. "
                "Ask an officer to correct the attendance instead."
            )

        times_before = (
            _utc_or_none(entry.clock_in_at),
            _utc_or_none(entry.clock_out_at),
        )
        await self._apply_entry_edits(
            entry,
            organization_id,
            clock_in_at=clock_in_at,
            clock_out_at=clock_out_at,
            description=description,
            category_id=category_id,
        )
        times_after = (
            _utc_or_none(entry.clock_in_at),
            _utc_or_none(entry.clock_out_at),
        )
        if (
            entry.entry_method != AdminHoursEntryMethod.MANUAL
            and times_after != times_before
        ):
            entry.times_changed_by_member = True

        resubmitted = entry.status == AdminHoursEntryStatus.REJECTED
        if resubmitted:
            entry.status = AdminHoursEntryStatus.PENDING
            entry.approved_by = None
            entry.approved_at = None
            entry.rejection_reason = None

        await self.db.flush()
        await self.db.refresh(entry, ["created_at", "updated_at"])
        logger.info(
            "User {} edited own entry {}{}",
            user_id,
            entry_id,
            " (resubmitted)" if resubmitted else "",
        )
        return entry, resubmitted

    async def withdraw_own_entry(
        self, entry_id: str, organization_id: str, user_id: str
    ) -> AdminHoursEntry:
        """Let a member retract their own pending or rejected entry.

        The row is kept as `withdrawn` rather than deleted so the record of
        what was claimed survives; withdrawn entries count toward nothing and
        do not block the member re-logging the same time.

        Hours an officer had approved, sent back because the event no longer
        earns them, are the officer's to settle (EV2-7): withdrawing them would
        take them out of review with nobody having decided.
        """
        entry = await self._get_own_open_entry(entry_id, organization_id, user_id)
        if _sent_back(entry):
            raise ValueError(
                "An officer is reviewing these hours again after the event's "
                "attendance changed, so they can't be withdrawn."
            )
        entry.status = AdminHoursEntryStatus.WITHDRAWN
        await self.db.flush()
        await self.db.refresh(entry, ["created_at", "updated_at"])
        logger.info("User {} withdrew own entry {}", user_id, entry_id)
        return entry

    # =========================================================================
    # Approval
    # =========================================================================

    async def approve_or_reject(
        self,
        entry_id: str,
        organization_id: str,
        approver_id: str,
        action: str,
        rejection_reason: Optional[str] = None,
    ) -> AdminHoursEntry:
        """Approve or reject a pending admin hours entry."""
        await lock_organization_scope(self.db, organization_id, SIGNUP_MATCHING)
        # The member before the entry, as an edit locks them: matching the
        # approved hours to an imported sign-up needs the member too.
        if not await self._lock_owner_row(entry_id, organization_id):
            raise ValueError("Pending entry not found")
        # Locking read (Pitfall #27): without it, this and a concurrent
        # `edit_pending_entry`/another approval on the same entry could both
        # read PENDING before either writes, and the two updates would
        # combine into an approved entry containing hours (or a category)
        # nobody actually reviewed together.
        result = await self.db.execute(
            select(AdminHoursEntry)
            .where(
                AdminHoursEntry.id == entry_id,
                AdminHoursEntry.organization_id == organization_id,
                AdminHoursEntry.status == AdminHoursEntryStatus.PENDING,
            )
            .with_for_update()
        )
        entry: Optional[AdminHoursEntry] = result.scalar_one_or_none()
        if not entry:
            raise ValueError("Pending entry not found")

        # SEC (AH-4): admin hours are credited service time, and officers hold
        # the approval permission for the same pool they log into. Approving
        # your own entry is the entire control. Rejection stays open — an
        # officer withdrawing their own claim is not a conflict. A department
        # with one officer can relax it (``admin_hours.allow_self_approval``,
        # settable only under settings.manage); the approval still records
        # approved_by == user_id, so it is visible as a self-approval.
        if (
            action == "approve"
            and str(entry.user_id) == str(approver_id)
            and not (
                await load_admin_hours_review_settings(self.db, organization_id)
            ).allow_self_approval
        ):
            assert_different_person(
                approver_id,
                entry.user_id,
                action="approve",
                record="administrative hours entry",
            )

        now = datetime.now(timezone.utc)

        if action == "approve":
            entry.status = AdminHoursEntryStatus.APPROVED
            entry.approved_by = approver_id
            entry.approved_at = now
        elif action == "reject":
            # A reason of spaces is no reason: the member reads it to know
            # what to correct.
            reason = (rejection_reason or "").strip()
            if not reason:
                raise ValueError("Rejection reason is required")
            entry.status = AdminHoursEntryStatus.REJECTED
            entry.approved_by = approver_id
            entry.approved_at = now
            entry.rejection_reason = reason
        else:
            raise ValueError("Action must be 'approve' or 'reject'")

        await self.db.flush()
        if action == "approve":
            # They count now, so they can answer an imported sign-up.
            await ImportedSignupService(self.db).recheck_records(
                organization_id, {str(entry.id): str(entry.user_id)}
            )
        await self.db.refresh(entry, ["created_at", "updated_at"])
        logger.info("Entry {} reviewed ({}) by {}", entry_id, action, approver_id)
        return entry

    # =========================================================================
    # Summary / Reporting
    # =========================================================================

    async def get_summary(
        self,
        organization_id: str,
        user_id: Optional[str] = None,
        start_date: Optional[datetime] = None,
        end_date: Optional[datetime] = None,
    ) -> Dict:
        """Get hours summary, optionally filtered by user and date range.

        Returns totals broken out by approved vs pending so the UI can
        show the distinction.
        """
        base_filter = and_(
            AdminHoursEntry.organization_id == organization_id,
            AdminHoursEntry.status.in_(
                [
                    AdminHoursEntryStatus.APPROVED,
                    AdminHoursEntryStatus.PENDING,
                ]
            ),
            AdminHoursEntry.duration_minutes.isnot(None),
        )

        if user_id:
            base_filter = and_(base_filter, AdminHoursEntry.user_id == user_id)
        if start_date:
            base_filter = and_(base_filter, AdminHoursEntry.clock_in_at >= start_date)
        if end_date:
            base_filter = and_(base_filter, AdminHoursEntry.clock_in_at <= end_date)

        total_result = await self.db.execute(
            select(func.count(AdminHoursEntry.id)).where(base_filter)
        )
        total_entries = total_result.scalar() or 0

        # Approved-only totals
        approved_filter = and_(
            base_filter,
            AdminHoursEntry.status == AdminHoursEntryStatus.APPROVED,
        )
        approved_result = await self.db.execute(
            select(func.count(AdminHoursEntry.id)).where(approved_filter)
        )
        approved_entries = approved_result.scalar() or 0

        pending_entries = total_entries - approved_entries

        # By category and status. Every hours figure on the summary is built
        # from these cells, each rounded to the quarter once: a category row
        # is its approved cell plus its pending one, Approved and Needs
        # review are their columns, and the total is all of them. Rounding
        # each figure from its own raw minutes let them disagree, either the
        # total with the rows under it (8, 8 and 8 minutes read 0.25 each
        # and totalled 0.5) or Approved with the total it is part of.
        category_result = await self.db.execute(
            select(
                AdminHoursCategory.id,
                AdminHoursCategory.name,
                AdminHoursCategory.color,
                AdminHoursEntry.status,
                func.coalesce(func.sum(AdminHoursEntry.duration_minutes), 0),
                func.count(AdminHoursEntry.id),
            )
            .join(
                AdminHoursCategory,
                AdminHoursEntry.category_id == AdminHoursCategory.id,
            )
            .where(base_filter)
            .group_by(
                AdminHoursCategory.id,
                AdminHoursCategory.name,
                AdminHoursCategory.color,
                AdminHoursEntry.status,
            )
        )
        categories: Dict[str, Dict[str, Any]] = {}
        approved_hours = 0.0
        pending_hours = 0.0
        for (
            cat_id,
            cat_name,
            cat_color,
            entry_status,
            cell_minutes,
            cell_count,
        ) in category_result.all():
            cell_hours = hours_from_minutes(cell_minutes)
            if entry_status == AdminHoursEntryStatus.APPROVED:
                approved_hours += cell_hours
            else:
                pending_hours += cell_hours
            row = categories.setdefault(
                cat_id,
                {
                    "category_id": cat_id,
                    "category_name": cat_name,
                    "category_color": cat_color,
                    "total_minutes": 0,
                    "total_hours": 0.0,
                    "entry_count": 0,
                },
            )
            row["total_minutes"] += int(cell_minutes or 0)
            row["total_hours"] += cell_hours
            row["entry_count"] += cell_count
        by_category = list(categories.values())

        return {
            "total_hours": approved_hours + pending_hours,
            "total_entries": total_entries,
            "approved_hours": approved_hours,
            "approved_entries": approved_entries,
            "pending_hours": pending_hours,
            "pending_entries": pending_entries,
            "by_category": by_category,
            "period_start": start_date,
            "period_end": end_date,
        }

    # =========================================================================
    # Bulk Approval
    # =========================================================================

    async def bulk_approve(
        self,
        entry_ids: List[str],
        organization_id: str,
        approver_id: str,
    ) -> Tuple[int, int]:
        """Approve multiple pending entries at once.

        Returns ``(approved_count, skipped_self)`` — the caller needs both:
        before this, a self-owned entry silently dropped out of the batch
        (AH2-4) with no way for the UI to say why the approved count was
        lower than the selection (the API discarded this same number).
        """
        now = datetime.now(timezone.utc)
        approved_count = 0
        approved: Dict[str, str] = {}
        skipped_self = 0
        # Read only once a self-owned entry turns up, so a batch of other
        # members' entries costs no extra query.
        allow_self: Optional[bool] = None

        await lock_organization_scope(self.db, organization_id, SIGNUP_MATCHING)
        # Lock the affected members' User rows *before* any entry row
        # (Pitfall #27), in sorted member-id order — the same "member rows
        # first, then entry rows, both in a stable order" protocol
        # `create_manual_entry`/`edit_pending_entry` already follow. Sorting
        # only this method's own batch of entry ids (below) is not enough on
        # its own: `edit_pending_entry` locks the owning User row and then,
        # via `_check_overlap(for_update=True)`, can lock *other* entries
        # belonging to that same member — including one elsewhere in this
        # batch. Without a User-row lock here too, this method and
        # `edit_pending_entry` can still acquire the two tables' rows in
        # opposite global orders (e.g. this method holds entry A and waits
        # on entry B, while a concurrent edit holds member M's User row and
        # entry B and waits on entry A) and deadlock. Locking every affected
        # member row first closes that: whichever transaction gets there
        # first serializes the other on the member lock itself, never on a
        # cross-held entry pair.
        owner_result = await self.db.execute(
            select(AdminHoursEntry.user_id)
            .where(
                AdminHoursEntry.id.in_(entry_ids),
                AdminHoursEntry.organization_id == organization_id,
            )
            .distinct()
        )
        member_ids = sorted({row[0] for row in owner_result.all()})
        for member_id in member_ids:
            await self.db.execute(
                select(User.id).where(User.id == member_id).with_for_update()
            )

        # Sorted, not client-supplied order: two concurrent bulk-approve
        # calls over overlapping id sets, each locking rows in the order the
        # caller happened to list them, could lock in opposite sequences and
        # deadlock — the same lock-order-inversion shape AH-11 hit on
        # event-hour-mapping percentage locking. A fixed ascending order means
        # every caller acquires the same rows in the same sequence. De-duplicated
        # because a self-owned entry stays PENDING: a repeated id was found
        # again and counted again, and the counts are what the screen reports.
        for entry_id in sorted(set(entry_ids)):
            # Locking read (Pitfall #27): without it, this can race a single
            # approve/reject or an edit on the same entry the same way
            # `approve_or_reject` does.
            result = await self.db.execute(
                select(AdminHoursEntry)
                .where(
                    AdminHoursEntry.id == entry_id,
                    AdminHoursEntry.organization_id == organization_id,
                    AdminHoursEntry.status == AdminHoursEntryStatus.PENDING,
                )
                .with_for_update()
            )
            entry = result.scalar_one_or_none()
            if not entry:
                continue
            # SEC (AH-4): the single-entry approve path forbids self-approval as
            # "the entire control" — the bulk path must honor the same
            # separation of duties, or an officer could self-credit at scale.
            # Skip self-owned entries (they stay PENDING for another approver)
            # rather than aborting the whole batch on one included id — unless
            # the department has allowed self-approval, as approve_or_reject.
            if entry.user_id == approver_id and allow_self is None:
                allow_self = (
                    await load_admin_hours_review_settings(self.db, organization_id)
                ).allow_self_approval
            if entry.user_id == approver_id and not allow_self:
                skipped_self += 1
                continue
            entry.status = AdminHoursEntryStatus.APPROVED
            entry.approved_by = approver_id
            entry.approved_at = now
            approved_count += 1
            approved[str(entry.id)] = str(entry.user_id)

        await self.db.flush()
        await ImportedSignupService(self.db).recheck_records(organization_id, approved)
        logger.info(
            "Bulk approved {} entries by {} ({} self-owned entries skipped)",
            approved_count,
            approver_id,
            skipped_self,
        )
        return approved_count, skipped_self

    # =========================================================================
    # Pending Count
    # =========================================================================

    async def get_pending_count(self, organization_id: str) -> int:
        """Get the number of entries awaiting review."""
        result = await self.db.execute(
            select(func.count(AdminHoursEntry.id)).where(
                AdminHoursEntry.organization_id == organization_id,
                AdminHoursEntry.status == AdminHoursEntryStatus.PENDING,
            )
        )
        return result.scalar() or 0

    # =========================================================================
    # CSV Export
    # =========================================================================

    async def export_entries_csv(
        self,
        organization_id: str,
        status_filter: Optional[str] = None,
        category_id: Optional[str] = None,
        user_id: Optional[str] = None,
        start_date: Optional[datetime] = None,
        end_date: Optional[datetime] = None,
    ) -> str:
        """Export entries as one CSV string (see ``stream_entries_csv``)."""
        return await collect_csv(
            await self.stream_entries_csv(
                organization_id,
                status_filter=status_filter,
                category_id=category_id,
                user_id=user_id,
                start_date=start_date,
                end_date=end_date,
            )
        )

    async def stream_entries_csv(
        self,
        organization_id: str,
        status_filter: Optional[str] = None,
        category_id: Optional[str] = None,
        user_id: Optional[str] = None,
        start_date: Optional[datetime] = None,
        end_date: Optional[datetime] = None,
    ) -> AsyncIterator[str]:
        """Export entries as CSV, a batch of rows at a time (AH-16).

        Uncapped -- the owner chose streaming over a row limit, so a complete
        history is still one file -- but memory is bounded by the batch. The
        timezone is resolved here, before the cursor opens, because the
        connection cannot run a second query while it is being read.
        """
        EntryUser = aliased(User)
        Approver = aliased(User)

        query = (
            select(
                AdminHoursEntry,
                AdminHoursCategory.name,
                EntryUser.first_name,
                EntryUser.last_name,
                Approver.first_name,
                Approver.last_name,
                hidden_from_viewer(
                    AdminHoursEntry.source_event_id, AdminHoursEntry.user_id
                ),
            )
            .join(
                AdminHoursCategory,
                AdminHoursEntry.category_id == AdminHoursCategory.id,
            )
            .join(EntryUser, AdminHoursEntry.user_id == EntryUser.id)
            .outerjoin(Approver, AdminHoursEntry.approved_by == Approver.id)
            .where(AdminHoursEntry.organization_id == organization_id)
        )

        if status_filter:
            query = query.where(AdminHoursEntry.status == status_filter)
        if category_id:
            query = query.where(AdminHoursEntry.category_id == category_id)
        if user_id:
            query = query.where(AdminHoursEntry.user_id == user_id)
        if start_date:
            query = query.where(AdminHoursEntry.clock_in_at >= start_date)
        if end_date:
            query = query.where(AdminHoursEntry.clock_in_at <= end_date)

        query = query.order_by(
            AdminHoursEntry.clock_in_at.desc(), AdminHoursEntry.id.desc()
        )

        # Clock times are stored UTC; the export is read as the department's
        # wall clock, and an evening shift must not land on the next day.
        org_tz = await resolve_scheduling_timezone(self.db, organization_id)
        return self._entry_csv_chunks(query, org_tz)

    async def _entry_csv_chunks(self, query, org_tz) -> AsyncIterator[str]:
        def local(value: datetime, fmt: str) -> str:
            aware = value if value.tzinfo else value.replace(tzinfo=timezone.utc)
            return aware.astimezone(org_tz).strftime(fmt)

        # SafeCsvChunks writes through SafeCsvWriter, which neutralizes
        # spreadsheet formula injection in free-text cells (names, notes).
        writer = SafeCsvChunks()
        writer.writerow(
            [
                "Member",
                "Category",
                "Date",
                "Clock In",
                "Clock Out",
                "Duration (hours)",
                "Method",
                "Status",
                "Approved By",
                "Description",
                # Added at the end, as anything new is, so a sheet that reads the columns by position keeps
                # working. "Method" says how it was entered; this says whether
                # it came from an import or from The Logbook itself.
                "Source",
                "System Note",
                "Times Changed By Member",
            ]
        )
        yield writer.drain()

        async for batch in iter_row_batches(self.db, query):
            for row in batch:
                entry = row[0]
                cat_name = row[1]
                user_first = row[2]
                user_last = row[3]
                approver_first = row[4]
                approver_last = row[5]

                # The export states the same figure the member read on the
                # screen it came from, so a hand-off does not have to explain
                # why one says 2.9 and the other 3.
                # A 0-minute entry (the same QR scanned twice) is 0 hours, not
                # a blank the reader takes for missing data.
                duration_hours = (
                    hours_from_minutes(entry.duration_minutes)
                    if entry.duration_minutes is not None
                    else ""
                )
                clock_in = (
                    local(entry.clock_in_at, "%Y-%m-%d %H:%M")
                    if entry.clock_in_at
                    else ""
                )
                clock_out = (
                    local(entry.clock_out_at, "%Y-%m-%d %H:%M")
                    if entry.clock_out_at
                    else ""
                )
                date_str = (
                    local(entry.clock_in_at, "%Y-%m-%d") if entry.clock_in_at else ""
                )
                approver_name = (
                    f"{approver_first} {approver_last}"
                    if approver_first and approver_last
                    else ""
                )

                writer.writerow(
                    [
                        f"{user_first} {user_last}",
                        cat_name,
                        date_str,
                        clock_in,
                        clock_out,
                        duration_hours,
                        entry.entry_method.value if entry.entry_method else "manual",
                        entry.status.value if entry.status else "",
                        approver_name,
                        (
                            _private_description(entry)
                            if row[6]
                            else entry.description or ""
                        ),
                        label_for(admin_hours_imported(entry.entry_method)),
                        entry.system_note or "",
                        "Yes" if entry.times_changed_by_member else "",
                    ]
                )
            yield writer.drain()

    # =========================================================================
    # Stale Session Enforcement
    # =========================================================================

    async def auto_close_stale_sessions(
        self,
        organization_id: Optional[str] = None,
        actor_user_id: Optional[str] = None,
        actor_username: Optional[str] = None,
    ) -> int:
        """Auto-close sessions that exceeded their category's max_hours_per_session.

        Pass ``organization_id`` to scope to a single tenant (the per-org
        endpoint does this so an officer can't close/mutate other tenants'
        active sessions); the global scheduled task omits it to sweep all orgs.
        Returns the number of sessions auto-closed.

        Each close rewrites a member's paid time, so each one writes its own
        audit event (owner decision CRON2-31-13: one event per session, not one
        summary per run) — a member disputing a capped session must be able to
        find the record for that session alone. ``actor_user_id`` names the
        officer when the manual endpoint triggers the sweep; the scheduled run
        leaves it unset and the event records ``trigger="scheduled"``.
        """
        now = datetime.now(timezone.utc)
        query = (
            select(AdminHoursEntry, AdminHoursCategory.max_hours_per_session)
            .join(
                AdminHoursCategory,
                AdminHoursEntry.category_id == AdminHoursCategory.id,
            )
            .where(
                AdminHoursEntry.status == AdminHoursEntryStatus.ACTIVE,
                AdminHoursCategory.max_hours_per_session.isnot(None),
            )
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        if organization_id is not None:
            query = query.where(AdminHoursEntry.organization_id == organization_id)
        result = await self.db.execute(query)
        rows = result.all()
        closed_entries: List[Tuple[AdminHoursEntry, float]] = []

        for entry, max_hours in rows:
            if max_hours is None:
                # Excluded by the query; the column itself is nullable.
                continue
            if _cap_over_limit(entry, max_hours, now):
                closed_entries.append((entry, max_hours))
                logger.info(
                    "Auto-closed stale session {} for user {} ({}h limit)",
                    entry.id,
                    entry.user_id,
                    max_hours,
                )

        if closed_entries:
            await self.db.flush()
            await self._audit_auto_closed(closed_entries, actor_user_id, actor_username)
        return len(closed_entries)

    async def _audit_auto_closed(
        self,
        closed_entries: List[Tuple[AdminHoursEntry, float]],
        actor_user_id: Optional[str],
        actor_username: Optional[str],
        trigger: Optional[str] = None,
    ) -> None:
        trigger = trigger or ("manual" if actor_user_id else "scheduled")
        for entry, max_hours in closed_entries:
            await log_audit_event(
                db=self.db,
                event_type="admin_hours.session_auto_closed",
                event_category="administration",
                severity="warning",
                event_data={
                    "entry_id": str(entry.id),
                    "member_user_id": str(entry.user_id),
                    "category_id": str(entry.category_id),
                    "clock_in_at": _ensure_utc(entry.clock_in_at).isoformat(),
                    "clock_out_at": (
                        _ensure_utc(entry.clock_out_at).isoformat()
                        if entry.clock_out_at
                        else None
                    ),
                    "duration_minutes": entry.duration_minutes,
                    "max_hours_per_session": max_hours,
                    "new_status": AdminHoursEntryStatus.PENDING.value,
                    "trigger": trigger,
                },
                user_id=actor_user_id,
                username=actor_username,
                organization_id=str(entry.organization_id),
            )

    # =========================================================================
    # Helpers
    # =========================================================================

    async def _check_overlap(
        self,
        user_id: str,
        organization_id: str,
        clock_in_at: datetime,
        clock_out_at: datetime,
        exclude_entry_id: Optional[str] = None,
        for_update: bool = False,
    ) -> bool:
        """Check if a time range overlaps with an entry still being claimed.

        Rejected and withdrawn entries claim no time, so a member can re-log
        hours over one of them.

        `for_update` (Pitfall #27) makes this a locking read. The caller must
        already hold a `with_for_update()` lock on this user's own `User` row
        before passing `for_update=True` — that row is this invariant's
        shared parent, guaranteed to exist and to be the same one row for
        every concurrent create/edit against this member's entries. Without
        both halves (the parent lock *and* this read locking), two
        simultaneous manual-entry submissions (or an edit racing a create)
        for the same member could each see zero overlap from the same stale
        snapshot and both insert/save an overlapping entry.
        """
        query = select(func.count(AdminHoursEntry.id)).where(
            AdminHoursEntry.user_id == user_id,
            AdminHoursEntry.organization_id == organization_id,
            AdminHoursEntry.status.notin_(
                [AdminHoursEntryStatus.REJECTED, AdminHoursEntryStatus.WITHDRAWN]
            ),
            # Overlap: existing.start < new.end AND existing.end > new.start.
            # An open session has no end yet and claims everything from its
            # start: skipping it let a member clocked in at 09:00 file 10-11
            # by hand and then be credited the hour twice at clock-out.
            AdminHoursEntry.clock_in_at < clock_out_at,
            or_(
                AdminHoursEntry.clock_out_at > clock_in_at,
                AdminHoursEntry.clock_out_at.is_(None),
            ),
        )
        if exclude_entry_id:
            query = query.where(AdminHoursEntry.id != exclude_entry_id)
        if for_update:
            query = query.with_for_update()
        result = await self.db.execute(query)
        return (result.scalar() or 0) > 0

    @staticmethod
    def _determine_post_clockout_status(
        category: Optional[AdminHoursCategory],
        duration_minutes: int,
    ) -> AdminHoursEntryStatus:
        """Determine the entry status after clock-out based on category settings."""
        if not category or not category.require_approval:
            return AdminHoursEntryStatus.APPROVED

        duration_hours = duration_minutes / 60
        if (
            category.auto_approve_under_hours is not None
            and duration_hours < category.auto_approve_under_hours
        ):
            return AdminHoursEntryStatus.APPROVED

        return AdminHoursEntryStatus.PENDING

    async def masks_description(self, entry: AdminHoursEntry) -> bool:
        """Whether ``entry`` came from a restricted event the current viewer
        may not see, so its description (the event's title) is shown to them
        as "Private meeting"."""
        if not entry.source_event_id:
            return False
        # A member's own entry is part of their own history.
        if str(entry.user_id) == limited_viewer_id():
            return False
        return bool(await hidden_event_ids(self.db, [entry.source_event_id]))

    @staticmethod
    def _entry_to_dict(
        entry: AdminHoursEntry,
        category_name: str,
        category_color: Optional[str],
        user_name: Optional[str] = None,
        source_event_name: Optional[str] = None,
    ) -> Dict:
        """Convert an entry + joined fields to a dict."""
        d: Dict = {
            "id": entry.id,
            "organization_id": entry.organization_id,
            "user_id": entry.user_id,
            "category_id": entry.category_id,
            "clock_in_at": entry.clock_in_at,
            "clock_out_at": entry.clock_out_at,
            "duration_minutes": entry.duration_minutes,
            "description": entry.description,
            "system_note": entry.system_note,
            "times_changed_by_member": entry.times_changed_by_member,
            "entry_method": (
                entry.entry_method.value if entry.entry_method else "manual"
            ),
            "status": entry.status.value if entry.status else "pending",
            "approved_by": entry.approved_by,
            "approved_at": entry.approved_at,
            "rejection_reason": entry.rejection_reason,
            "created_at": entry.created_at,
            "updated_at": entry.updated_at,
            "source_event_id": entry.source_event_id,
            "source_rsvp_id": entry.source_rsvp_id,
            "category_name": category_name,
            "category_color": category_color,
            "user_name": user_name,
            "approver_name": None,
            "source_event_name": source_event_name,
        }
        return d

    # =========================================================================
    # Event Hour Mappings
    # =========================================================================

    async def list_event_hour_mappings(
        self,
        organization_id: str,
        include_inactive: bool = False,
    ) -> List[Dict]:
        """List all event hour mappings for an organization."""
        query = (
            select(EventHourMapping, AdminHoursCategory)
            .join(
                AdminHoursCategory,
                EventHourMapping.admin_hours_category_id == AdminHoursCategory.id,
            )
            .where(EventHourMapping.organization_id == organization_id)
        )
        if not include_inactive:
            query = query.where(EventHourMapping.is_active.is_(True))
        query = query.order_by(
            EventHourMapping.event_type,
            EventHourMapping.custom_category,
        )
        result = await self.db.execute(query)
        rows = result.all()
        return [
            {
                "id": mapping.id,
                "organization_id": mapping.organization_id,
                "event_type": mapping.event_type,
                "custom_category": mapping.custom_category,
                "admin_hours_category_id": mapping.admin_hours_category_id,
                "admin_hours_category_name": cat.name,
                "admin_hours_category_color": cat.color,
                "percentage": mapping.percentage,
                "is_active": mapping.is_active,
                "created_at": mapping.created_at,
                **category_mapping_effect(mapping.event_type, bool(cat.is_active)),
            }
            for mapping, cat in rows
        ]

    async def create_event_hour_mapping(
        self,
        organization_id: str,
        created_by: str,
        event_type: Optional[str],
        custom_category: Optional[str],
        admin_hours_category_id: str,
        percentage: int = 100,
    ) -> EventHourMapping:
        """Create an event-to-admin-hours mapping.

        Validates that the target category exists and that total percentage
        for the same source doesn't exceed 100%.
        """
        if not event_type and not custom_category:
            raise ValueError("Either event_type or custom_category is required")
        if event_type and custom_category:
            raise ValueError("Only one of event_type or custom_category can be set")
        if event_type in EVENT_TYPES_WITHOUT_ADMIN_HOURS:
            raise ValueError(EVENT_TYPE_WITHOUT_ADMIN_HOURS_REASON)

        # Verify target category exists in this org
        cat = await self.get_category(admin_hours_category_id, organization_id)
        if not cat:
            raise ValueError("Admin hours category not found")

        # Check total percentage for this source won't exceed 100. A locking
        # read: two concurrent creates for the same source could otherwise
        # both read a total under 100 and jointly exceed it (Pitfall #27).
        # There's no single parent row for a "source" (event_type is a
        # string, not an FK) to lock ahead of this, so a race between two
        # concurrent *first* mappings for a brand-new source is not fully
        # closed by this alone — but every case where at least one mapping
        # for the source already exists is, which is the common case once a
        # source has any allocation at all.
        existing_query = (
            select(func.coalesce(func.sum(EventHourMapping.percentage), 0))
            .where(
                EventHourMapping.organization_id == organization_id,
                EventHourMapping.is_active.is_(True),
            )
            .with_for_update(of=EventHourMapping)
        )
        if event_type:
            existing_query = existing_query.where(
                EventHourMapping.event_type == event_type
            )
        else:
            existing_query = existing_query.where(
                EventHourMapping.custom_category == custom_category
            )
        result = await self.db.execute(existing_query)
        current_total = result.scalar() or 0

        if current_total + percentage > 100:
            raise ValueError(
                f"Total percentage would be {current_total + percentage}%. "
                f"Maximum is 100% (currently {current_total}% allocated)."
            )

        # A second mapping from one source to the same category would be
        # credited as one: the ledger keeps one entry per attendee and
        # category, so the later share overwrites the earlier one while the
        # event card adds them. uq_event_hour_mappings_source_target cannot
        # catch it, because one of its source columns is always NULL and
        # MySQL treats NULLs as distinct. Checked here, inactive rows included,
        # since reactivating one would bring the duplicate back.
        duplicate_query = select(EventHourMapping.id).where(
            EventHourMapping.organization_id == organization_id,
            EventHourMapping.admin_hours_category_id == admin_hours_category_id,
        )
        if event_type:
            duplicate_query = duplicate_query.where(
                EventHourMapping.event_type == event_type
            )
        else:
            duplicate_query = duplicate_query.where(
                EventHourMapping.custom_category == custom_category
            )
        if await self.db.scalar(duplicate_query.limit(1)) is not None:
            raise ValueError(
                "This source already maps to that category. Change the existing "
                "mapping's percentage instead."
            )

        mapping = EventHourMapping(
            organization_id=organization_id,
            event_type=event_type,
            custom_category=custom_category,
            admin_hours_category_id=admin_hours_category_id,
            percentage=percentage,
            created_by=created_by,
        )
        self.db.add(mapping)
        await self.db.flush()
        await self.db.refresh(mapping, ["created_at", "updated_at"])
        return mapping

    async def update_event_hour_mapping(
        self,
        mapping_id: str,
        organization_id: str,
        percentage: Optional[int] = None,
        is_active: Optional[bool] = None,
    ) -> EventHourMapping:
        """Update an event hour mapping's percentage or active status."""
        result = await self.db.execute(
            select(EventHourMapping).where(
                EventHourMapping.id == mapping_id,
                EventHourMapping.organization_id == organization_id,
            )
        )
        mapping: Optional[EventHourMapping] = result.scalar_one_or_none()
        if not mapping:
            raise ValueError("Mapping not found")
        if is_active is True and mapping.event_type in EVENT_TYPES_WITHOUT_ADMIN_HOURS:
            raise ValueError(EVENT_TYPE_WITHOUT_ADMIN_HOURS_REASON)

        # An inactive-to-active transition must be validated exactly like
        # adding a new active percentage: it adds this mapping's percentage
        # back onto the source's active total, the same as a fresh
        # `percentage=` write would. Skipping validation whenever the caller
        # omits `percentage` — including on a bare `{"is_active": true}` —
        # would let the source's active total exceed 100%, over-crediting an
        # attendee's duration at event finalization.
        reactivating = is_active is True and not mapping.is_active
        if percentage is not None or reactivating:
            # Lock the complete set of mappings for this source — including
            # the target row itself — in one query, ordered consistently by
            # id, before reading or writing any of them. Locking only the
            # *other* mappings (excluding the target, as an earlier version
            # of this fix did) lets two concurrent updates for two different
            # mappings under the same source each lock the row the other is
            # about to write to, then each block writing their own row at
            # flush — a lock-order inversion InnoDB resolves by killing one
            # side as a deadlock (Codex review, PR #1903). Locking the same
            # full set in the same order on every call means the second
            # transaction to reach it simply queues behind the first, rather
            # than each holding what the other needs.
            #
            # `populate_existing()` matters here specifically because
            # `mapping` is already in this Session's identity map from the
            # fetch above: without it, SQLAlchemy returns the same Python
            # object with its pre-lock attributes rather than refreshing
            # them from the row this query just waited to lock, so a
            # reactivation's `effective_percentage` (below) could still read
            # a value another transaction changed and committed while this
            # one was blocked on the lock.
            source_query = (
                select(EventHourMapping)
                .where(
                    EventHourMapping.organization_id == organization_id,
                )
                .execution_options(populate_existing=True)
            )
            if mapping.event_type:
                source_query = source_query.where(
                    EventHourMapping.event_type == mapping.event_type
                )
            else:
                source_query = source_query.where(
                    EventHourMapping.custom_category == mapping.custom_category
                )
            source_query = source_query.order_by(EventHourMapping.id).with_for_update(
                of=EventHourMapping
            )
            source_result = await self.db.execute(source_query)
            source_mappings = source_result.scalars().all()

            # The target's own row out of the just-locked, just-refreshed
            # set — not the `mapping` reference captured before the lock —
            # is what `effective_percentage` must read for a reactivation.
            locked_mapping = next(m for m in source_mappings if m.id == mapping_id)
            effective_percentage = (
                percentage if percentage is not None else locked_mapping.percentage
            )

            other_total = sum(
                m.percentage
                for m in source_mappings
                if m.id != mapping_id and m.is_active
            )
            if other_total + effective_percentage > 100:
                raise ValueError(
                    f"Total percentage would be {other_total + effective_percentage}%. "
                    f"Maximum is 100% (currently {other_total}% allocated "
                    f"by other mappings)."
                )
            if percentage is not None:
                mapping.percentage = percentage

        if is_active is not None:
            mapping.is_active = is_active

        await self.db.flush()
        return mapping

    async def delete_event_hour_mapping(
        self,
        mapping_id: str,
        organization_id: str,
    ) -> None:
        """Delete an event hour mapping."""
        result = await self.db.execute(
            select(EventHourMapping).where(
                EventHourMapping.id == mapping_id,
                EventHourMapping.organization_id == organization_id,
            )
        )
        mapping = result.scalar_one_or_none()
        if not mapping:
            raise ValueError("Mapping not found")
        await self.db.delete(mapping)
        await self.db.flush()

    @staticmethod
    def _active_mappings(
        organization_id: str, *columns: Any
    ) -> Select[*Tuple[Any, ...]]:
        """Mappings that credit hours: active, onto an active category.

        The one definition of "this event type is mapped", shared by
        ``get_mappings_for_event`` (which credits) and ``mapped_event_types``
        (which the apparatus template editor reads to warn when a crew's hours
        would go nowhere), so the warning cannot disagree with the credit.
        """
        return (
            select(*columns)
            .join(
                AdminHoursCategory,
                EventHourMapping.admin_hours_category_id == AdminHoursCategory.id,
            )
            .where(
                EventHourMapping.organization_id == organization_id,
                EventHourMapping.is_active.is_(True),
                AdminHoursCategory.is_active.is_(True),
            )
        )

    async def mapped_event_types(self, organization_id: str) -> List[str]:
        """Event types with at least one mapping that credits hours."""
        result = await self.db.execute(
            self._active_mappings(organization_id, EventHourMapping.event_type)
            .where(EventHourMapping.event_type.isnot(None))
            .distinct()
        )
        return sorted(str(t) for t in result.scalars().all())

    async def get_mappings_for_event(
        self,
        organization_id: str,
        event_type: Optional[str],
        custom_category: Optional[str],
    ) -> List[Tuple[str, int, Optional["AdminHoursCategory"]]]:
        """Get active mappings for a given event type or custom category.

        A custom category's mappings, when it has any, replace its event
        type's; otherwise the type's apply. Every event has a type (the column
        is NOT NULL, default ``other``), so the earlier rule, type first and
        the custom category only for an event with no type, never reached a
        custom category's mapping, though the settings screen offers them. The
        custom category is the narrower description of the event, and
        replacing rather than adding keeps one hour from being credited twice,
        as an apparatus night's own category does.

        :meth:`EventService._resolve_credited_hours` resolves the estimate the
        event card shows by the same order (pitfall #29).

        Returns list of (category_id, percentage, category) tuples.
        """
        sources = []
        if custom_category:
            sources.append(EventHourMapping.custom_category == custom_category)
        if event_type:
            sources.append(EventHourMapping.event_type == event_type)
        for source in sources:
            result = await self.db.execute(
                self._active_mappings(
                    organization_id, EventHourMapping, AdminHoursCategory
                ).where(source)
            )
            found = [
                (mapping.admin_hours_category_id, mapping.percentage, cat)
                for mapping, cat in result.all()
            ]
            if found:
                return found
        return []

    async def get_active_mappings_by_source(
        self, organization_id: str
    ) -> Dict[Tuple[str, str], List[Tuple[int, str]]]:
        """Bulk-load active event-hour mappings, keyed by their source.

        The per-event :meth:`get_mappings_for_event` is one query per event,
        which the events list cannot afford. Keys are ``("event_type", value)``
        or ``("custom_category", value)``; values are ``(percentage, category
        name)`` pairs. Callers must resolve with the same precedence
        :meth:`get_mappings_for_event` uses — a mapped custom_category first,
        then event_type — so a displayed credit matches what
        :meth:`credit_event_attendance` will actually award.
        """
        result = await self.db.execute(
            select(EventHourMapping, AdminHoursCategory)
            .join(
                AdminHoursCategory,
                EventHourMapping.admin_hours_category_id == AdminHoursCategory.id,
            )
            .where(
                EventHourMapping.organization_id == organization_id,
                EventHourMapping.is_active.is_(True),
                AdminHoursCategory.is_active.is_(True),
            )
        )
        by_source: Dict[Tuple[str, str], List[Tuple[int, str]]] = {}
        for mapping, cat in result.all():
            if mapping.event_type:
                key = ("event_type", mapping.event_type)
            elif mapping.custom_category:
                key = ("custom_category", mapping.custom_category)
            else:
                continue
            by_source.setdefault(key, []).append((mapping.percentage, cat.name))
        return by_source

    async def crew_hour_category_overrides(
        self,
        organization_id: str,
        event_ids: Sequence[str],
        user_id: Optional[str],
        *,
        lock: bool = False,
    ) -> Dict[str, AdminHoursCategory]:
        """The Admin Hours category an apparatus night credits one member, by
        event id.

        An apparatus event names its own category, and that category replaces
        the event-type mapping for the night — it is never credited *as well*,
        which would pay a crew twice wherever the department also maps the
        event's type (Public Education, say). One definition, read by
        :meth:`credit_event_attendance` and by the events list and detail
        estimate, so the card and the ledger cannot disagree (pitfall #29).

        It applies only to a member holding a seat on the night's crew (owner
        decision, 2026-12-16). Anyone else at the event, such as a volunteer
        from the request's signup sheet or a walk-up attendee, is credited by
        the event's own mapping, as at an event with no crew. ``user_id`` None
        is nobody's seat, so it returns nothing.

        ``lock`` is for the credit path, whose caller holds the event's row
        lock. The seats are then read with a locking read: under REPEATABLE
        READ a plain read answers from the snapshot taken at the
        transaction's first read, so a seat assigned and committed while the
        finalizer waited for the event lock would be missed and the member
        credited to the wrong category (pitfall #27). The list and detail
        estimates read without it.

        A night whose category is unset or no longer active is absent, and so
        falls back to the ordinary mapping exactly as any other event does.
        """
        ids = [str(event_id) for event_id in event_ids if event_id]
        if not ids or not user_id:
            return {}
        seat_query = select(EventApparatusSeat.event_id).where(
            EventApparatusSeat.organization_id == str(organization_id),
            EventApparatusSeat.event_id.in_(ids),
            EventApparatusSeat.user_id == str(user_id),
        )
        if lock:
            # A shared locking read (pitfall #27): it reads current and holds
            # the seats until commit. Not FOR UPDATE: see the category read.
            seat_query = seat_query.with_for_update(read=True)
        seated = {
            str(event_id)
            for event_id in (await self.db.execute(seat_query)).scalars().all()
        }
        if not seated:
            return {}
        category_query = (
            select(EventApparatusPlan.event_id, AdminHoursCategory)
            .join(
                AdminHoursCategory,
                EventApparatusPlan.admin_hours_category_id == AdminHoursCategory.id,
            )
            .where(
                EventApparatusPlan.organization_id == str(organization_id),
                EventApparatusPlan.event_id.in_(sorted(seated)),
                AdminHoursCategory.organization_id == str(organization_id),
                AdminHoursCategory.is_active.is_(True),
            )
        )
        if lock:
            # The plan's category and whether it is still active are read
            # current too, for the same reason as the seats: a category
            # retired while finalize waited must not be credited.
            #
            # Shared, never exclusive. Inserting an admin hours entry takes a
            # shared lock on its category through the foreign key, so two
            # finalizes that each credited a volunteer to this category would
            # deadlock upgrading to FOR UPDATE. A shared read still blocks the
            # category being edited until commit.
            category_query = category_query.with_for_update(
                read=True
            ).execution_options(populate_existing=True)
        result = await self.db.execute(category_query)
        return {str(event_id): category for event_id, category in result.all()}

    async def credit_event_attendance(
        self,
        organization_id: str,
        user_id: str,
        event_id: str,
        rsvp_id: str,
        event_title: str,
        check_in_at: datetime,
        check_out_at: datetime,
        duration_minutes: int,
        event_type: Optional[str],
        custom_category: Optional[str],
        resync: bool = False,
    ) -> int:
        """Create admin hours entries from event attendance.

        Looks up active mappings for the event type/custom category and
        creates one entry per mapping with proportional duration.
        Returns the number of entries created or updated.

        ``resync`` re-runs the credit for an attendance record that was already
        credited, which is what a reopened event needs: the correction a leader
        made has to reach the ledger, and skipping an existing entry is exactly
        how the event screen and the hours ledger came to disagree. The entry is
        updated in place rather than deleted and recreated so its id, its
        approval and its audit trail survive the correction — only the numbers
        move. The exception is an approved entry the correction grew past the
        department's ``resync_requeue_growth_percent`` into a length its
        category would not auto-approve: that one returns to Pending Review.
        An entry whose method is no longer EVENT_ATTENDANCE was taken over by
        hand and is left alone.
        """
        # A Training event credits training records instead. Checked before
        # the mappings so a mapping stored before the rule existed does nothing.
        if event_type in EVENT_TYPES_WITHOUT_ADMIN_HOURS:
            return 0

        crew_category = (
            await self.crew_hour_category_overrides(
                organization_id, [event_id], user_id, lock=True
            )
        ).get(str(event_id))
        mappings: List[Tuple[str, int, Optional[AdminHoursCategory]]]
        if crew_category is not None:
            mappings = [(crew_category.id, 100, crew_category)]
        else:
            mappings = await self.get_mappings_for_event(
                organization_id, event_type, custom_category
            )

        # On a resync the event's type or custom category may have been
        # corrected while it was reopened, which points it at a different set
        # of categories (possibly none). Entries under the categories it no longer maps to are
        # stale derivatives of this RSVP, so they go — otherwise a correction
        # from category A to B leaves the member credited under both and their
        # total silently doubles.
        if resync:
            keep = {category_id for category_id, _pct, _cat in mappings}
            stale_result = await self.db.execute(
                select(AdminHoursEntry).where(
                    AdminHoursEntry.organization_id == organization_id,
                    AdminHoursEntry.source_rsvp_id == rsvp_id,
                    AdminHoursEntry.entry_method
                    == AdminHoursEntryMethod.EVENT_ATTENDANCE,
                    AdminHoursEntry.category_id.notin_(keep),
                )
            )
            for stale in stale_result.scalars().all():
                await self._withdraw_unearned(stale)

        # Checked after the cleanup, not before: an event corrected to a type
        # that maps to nothing maps the member to no category at all, so every
        # credit it made is stale, not kept.
        if not mappings:
            return 0

        # Read only when an approved entry actually grows, for the same reason.
        growth_percent: Optional[int] = None

        shares = split_minutes_by_percentage(
            duration_minutes, [percentage for _cid, percentage, _cat in mappings]
        )

        created_count = 0
        for (category_id, _percentage, category), share in zip(mappings, shares):
            # Skip if entry already exists for this RSVP + category (idempotent)
            existing = await self.db.execute(
                select(AdminHoursEntry).where(
                    AdminHoursEntry.organization_id == organization_id,
                    AdminHoursEntry.source_rsvp_id == rsvp_id,
                    AdminHoursEntry.category_id == category_id,
                )
            )
            existing_entry = existing.scalar_one_or_none()
            if existing_entry is not None:
                if not resync:
                    continue
                if (
                    existing_entry.entry_method
                    != AdminHoursEntryMethod.EVENT_ATTENDANCE
                ):
                    continue
                new_minutes = share
                # That rejection was of hours the attendance no longer earned.
                # It earns some again, and those nobody has decided on.
                if (
                    _sent_back(existing_entry)
                    and existing_entry.status == AdminHoursEntryStatus.REJECTED
                ):
                    existing_entry.status = AdminHoursEntryStatus.PENDING
                    existing_entry.approved_by = None
                    existing_entry.approved_at = None
                    existing_entry.rejection_reason = None
                # A correction keeps the officer's decision (that is why the
                # entry is updated in place), unless it grew the session past
                # the department's threshold into a length the category would
                # not have auto-approved: then the approval covered hours it
                # never saw, and the entry goes back for review (AH-21).
                approved_minutes = existing_entry.duration_minutes or 0
                if (
                    existing_entry.status == AdminHoursEntryStatus.APPROVED
                    and new_minutes > approved_minutes
                    and growth_percent is None
                ):
                    growth_percent = (
                        await load_admin_hours_review_settings(self.db, organization_id)
                    ).resync_requeue_growth_percent
                if (
                    existing_entry.status == AdminHoursEntryStatus.APPROVED
                    and growth_percent is not None
                    and resync_growth_needs_review(
                        approved_minutes, new_minutes, growth_percent
                    )
                    and self._determine_post_clockout_status(category, new_minutes)
                    == AdminHoursEntryStatus.PENDING
                ):
                    logger.info(
                        "Re-queued admin hours entry {} for review: resync grew "
                        "it from {} to {} minutes",
                        existing_entry.id,
                        existing_entry.duration_minutes,
                        new_minutes,
                    )
                    existing_entry.status = AdminHoursEntryStatus.PENDING
                    existing_entry.approved_by = None
                    existing_entry.approved_at = None
                existing_entry.clock_in_at = _ensure_utc(check_in_at)
                existing_entry.clock_out_at = _ensure_utc(check_out_at)
                existing_entry.duration_minutes = new_minutes
                existing_entry.description = f"Event attendance: {event_title}"
                created_count += 1
                continue

            proportional_minutes = share

            status = self._determine_post_clockout_status(
                category, proportional_minutes
            )

            entry = AdminHoursEntry(
                organization_id=organization_id,
                user_id=user_id,
                category_id=category_id,
                clock_in_at=_ensure_utc(check_in_at),
                clock_out_at=_ensure_utc(check_out_at),
                duration_minutes=proportional_minutes,
                description=f"Event attendance: {event_title}",
                entry_method=AdminHoursEntryMethod.EVENT_ATTENDANCE,
                status=status,
                source_event_id=event_id,
                source_rsvp_id=rsvp_id,
            )
            if status == AdminHoursEntryStatus.APPROVED:
                entry.approved_at = _ensure_utc(check_out_at)
            self.db.add(entry)
            created_count += 1

        if created_count:
            await self.db.flush()

        return created_count

    async def _withdraw_unearned(self, entry: AdminHoursEntry) -> bool:
        """Take back one entry its event's attendance no longer earns.

        Owner decision 2026-12-16 (EV2-7): an entry nobody approved by hand is
        removed; one a supervisor approved goes back to Pending with a note,
        because the decision to undo is theirs. One already waiting on that
        review is left for it, however often the event is finalized again.
        Returns True when the entry was removed.
        """
        if _sent_back(entry):
            return False
        if (
            entry.status == AdminHoursEntryStatus.APPROVED
            and entry.approved_by is not None
        ):
            entry.status = AdminHoursEntryStatus.PENDING
            entry.approved_by = None
            entry.approved_at = None
            entry.description = f"{UNEARNED_NOTE} {entry.description or ''}".strip()
            return False
        await self.db.delete(entry)
        return True

    async def withdraw_unearned_event_entries(
        self,
        organization_id: str,
        *,
        rsvp_id: Optional[str] = None,
        event_id: Optional[str] = None,
    ) -> int:
        """``_withdraw_unearned`` for every attendance-derived entry of one
        attendee, or of a whole event, when it is finalized again.

        A Training event's finalize calls this too: it credits training records
        instead, and an entry from before it was re-typed would count the same
        hours twice. Returns how many were removed, not those sent back."""
        query = select(AdminHoursEntry).where(
            AdminHoursEntry.organization_id == organization_id,
            AdminHoursEntry.entry_method == AdminHoursEntryMethod.EVENT_ATTENDANCE,
        )
        if rsvp_id is not None:
            query = query.where(AdminHoursEntry.source_rsvp_id == rsvp_id)
        elif event_id is not None:
            query = query.where(AdminHoursEntry.source_event_id == event_id)
        else:
            raise ValueError("Name the attendee or the event")
        entries = list((await self.db.execute(query)).scalars().all())
        removed = [await self._withdraw_unearned(entry) for entry in entries]
        return sum(removed)

    async def delete_event_attendance_entries(
        self, rsvp_id: str, organization_id: str
    ) -> int:
        """Remove the hours credited from one attendance record.

        Called when an attendee is taken off an event. Without it the entry
        outlives the RSVP it was derived from: ``source_rsvp_id`` is an
        ``ondelete="SET NULL"`` foreign key, so the row survives with nothing
        pointing back at the attendance that justified it, and the member keeps
        credit for an event they are no longer recorded at.

        Only rows this service created from attendance are removed — an entry a
        member or officer has since taken over by hand is theirs, not a
        derivative of the RSVP.
        """
        result = await self.db.execute(
            select(AdminHoursEntry).where(
                AdminHoursEntry.organization_id == organization_id,
                AdminHoursEntry.source_rsvp_id == rsvp_id,
                AdminHoursEntry.entry_method == AdminHoursEntryMethod.EVENT_ATTENDANCE,
            )
        )
        entries = list(result.scalars().all())
        for entry in entries:
            await self.db.delete(entry)
        return len(entries)

    async def delete_event_attendance_entries_for_events(
        self, event_ids: List[str], organization_id: str
    ) -> int:
        """Remove every entry the attendance of any of *event_ids* credited,
        for occurrences cancelled or deleted together, in one read. Only
        attendance-derived entries go; one a member or officer took over by
        hand is theirs."""
        if not event_ids:
            return 0
        result = await self.db.execute(
            select(AdminHoursEntry).where(
                AdminHoursEntry.organization_id == organization_id,
                AdminHoursEntry.source_event_id.in_(event_ids),
                AdminHoursEntry.entry_method == AdminHoursEntryMethod.EVENT_ATTENDANCE,
            )
        )
        entries = list(result.scalars().all())
        for entry in entries:
            await self.db.delete(entry)
        return len(entries)

    # =========================================================================
    # Admin Hours Compliance
    # =========================================================================

    async def get_user_hours_compliance(
        self,
        organization_id: str,
        user_id: str,
        year: int,
    ) -> List[Dict]:
        """Get a user's admin hours progress against compliance requirements.

        Returns a list of requirement progress items with hours logged vs required.
        """
        from app.models.compliance_config import ComplianceConfig
        from app.models.user import User as UserModel

        # Get user to check membership type and roles.
        #
        # Org-scoped: the endpoint only restricts non-admin callers to their
        # own id, so an admin_hours.manage/compliance.view holder could
        # otherwise pass any user_id — including one from another organization
        # — and have this method resolve that user's membership_type/positions
        # and match them against the caller's own org's compliance profiles.
        #
        # `positions` is eager-loaded because it is read below, and a lazy load
        # inside an async session raises MissingGreenlet rather than emitting
        # the query. That failure hid behind SQLAlchemy's identity map: asking
        # for your own compliance returns the already-loaded `current_user`
        # instance, whose positions the auth dependency populated, so it only
        # ever 500ed when an officer looked at somebody else.
        user_result = await self.db.execute(
            select(UserModel)
            .options(selectinload(UserModel.positions))
            .where(
                UserModel.id == user_id,
                UserModel.organization_id == organization_id,
            )
        )
        user = user_result.scalar_one_or_none()
        # An exempt member is left out of compliance everywhere else.
        if not user or user.compliance_exempt:
            return []

        # Get compliance config with profiles
        config_result = await self.db.execute(
            select(ComplianceConfig)
            .options(selectinload(ComplianceConfig.profiles))
            .where(ComplianceConfig.organization_id == organization_id)
        )
        config = config_result.scalars().first()
        if not config:
            return []

        # The profile that grades the member's training, or the next matching
        # one with admin hours when it sets none (owner decision 2026-11-23).
        # One resolver with grading: the same tie-break and "junior" chip.
        rank_positions = (
            await rank_position_ids(self.db, organization_id)
            if any(profile.role_ids for profile in config.profiles)
            else {}
        )
        best_profile = admin_hours_profile(user, config.profiles, rank_positions)
        if best_profile is None:
            return []
        requirements = best_profile.admin_hours_requirements or []

        # A quarterly requirement only has a meaningful "current quarter" —
        # there is no client-supplied quarter number, so a request for a
        # year other than the current one has no quarter to grade against.
        # An earlier version of this method built the bounds from
        # `date.today().year` unconditionally, which didn't just fail to
        # answer that request: it silently answered a *different* one,
        # mixing the live quarter into a response whose annual requirements
        # were correctly graded against the requested `year` (e.g.
        # `?year=2024` while the real date is in 2026). A later fix changed
        # that to a silent `continue`, which traded a wrong answer for a
        # missing one — the caller could no longer tell "no quarterly
        # requirement" from "quarterly requirement, not graded for this
        # year" (Codex review). Reject the whole request up front instead:
        # the caller gets an explicit error rather than a response that
        # looks complete (annual items present) but silently drops the
        # quarterly ones.
        # The department's calendar: its year and quarters start at its own
        # midnight, and "this quarter" is the one it is in now.
        org_tz = await resolve_scheduling_timezone(self.db, organization_id)
        today = today_in(org_tz)
        if year != today.year and any(
            req.get("frequency", "annual") == "quarterly" for req in requirements
        ):
            raise ValueError(
                "Quarterly admin-hours requirements can only be evaluated "
                "for the current year. Omit `year` or pass the current "
                "year to view compliance for a profile with a quarterly "
                "requirement."
            )

        # Calculate date range for the year
        year_start = local_day_start_utc(date(year, 1, 1), org_tz)
        year_end = local_day_start_utc(date(year + 1, 1, 1), org_tz)

        # Leave lowers an admin hours target the way it lowers a training one
        # (owner decision 2026-12-24), through the same month rule and the
        # same proration. Only a leave of absence does: a training waiver is
        # an officer's decision about training, and one naming requirements
        # names training requirements.
        leave_periods = [
            period
            for period in await fetch_user_waivers(self.db, organization_id, user_id)
            if period.source == SOURCE_LEAVE and not period.requirement_ids
        ]

        results = []
        for req in requirements:
            cat_id = req.get("category_id", "")
            base_required_hours = req.get("required_hours", 0)
            frequency = req.get("frequency", "annual")

            # Get category info
            cat = await self.get_category(cat_id, organization_id)
            if not cat:
                continue

            # Determine period based on frequency
            if frequency == "quarterly":
                # Guaranteed `year == today.year` by the upfront check above.
                q_start_month = ((today.month - 1) // 3) * 3 + 1
                first_day = date(year, q_start_month, 1)
                period_start = local_day_start_utc(first_day, org_tz)
                if q_start_month + 3 > 12:
                    next_first_day = date(year + 1, 1, 1)
                    period_end = year_end
                else:
                    next_first_day = date(year, q_start_month + 3, 1)
                    period_end = local_day_start_utc(next_first_day, org_tz)
            else:
                first_day = date(year, 1, 1)
                next_first_day = date(year + 1, 1, 1)
                period_start = year_start
                period_end = year_end
            last_day = next_first_day - timedelta(days=1)

            required_hours, waived_months, _ = adjust_required(
                base_required_hours, first_day, last_day, leave_periods
            )
            if not waived_months:
                # Without leave the target is the profile's figure as
                # entered, not that figure rounded to two decimals.
                required_hours = base_required_hours
            excused = bool(waived_months) and fully_excused(
                first_day, last_day, leave_periods
            )

            # Sum approved hours for this user + category + period
            hours_result = await self.db.execute(
                select(
                    func.coalesce(func.sum(AdminHoursEntry.duration_minutes), 0)
                ).where(
                    AdminHoursEntry.organization_id == organization_id,
                    AdminHoursEntry.user_id == user_id,
                    AdminHoursEntry.category_id == cat_id,
                    AdminHoursEntry.status == AdminHoursEntryStatus.APPROVED,
                    AdminHoursEntry.clock_in_at >= period_start,
                    AdminHoursEntry.clock_in_at < period_end,
                )
            )
            total_minutes = hours_result.scalar() or 0
            # `func.sum` hands back a Decimal on MySQL, and `required_hours`
            # comes out of the profile's JSON as a float, so dividing one by
            # the other raised TypeError -- but only once the member had
            # actually logged approved hours against the category. With none,
            # `or 0` substitutes an int and everything below is float, so the
            # endpoint answered perfectly for anybody it had nothing to report
            # about and 500ed for everybody it did.
            #
            # `hours_from_minutes` is what the five other call sites in this
            # service use; this one hand-rolled it. Grading reads the same
            # quarter-hour figure the member is shown (owner decision,
            # 2026-12-12), through the shared rule training hours use.
            raw_hours = float(total_minutes) / 60.0
            logged_hours = hours_from_minutes(total_minutes)

            status = "compliant"
            # A period on leave from end to end owes nothing and counts as
            # met, as a training requirement does (owner decision 2026-11-30).
            if not excused and not meets_required_hours(raw_hours, required_hours):
                # Of the figure shown, like the bar itself: 7 h 22 m against
                # 10 reads 7.25 on the card and is graded as 72.5%, not 73.7%.
                pct = (logged_hours / required_hours * 100) if required_hours else 0
                # `or` treats a deliberate override of 0 the same as "no
                # override" and silently falls through to the org default —
                # the schema explicitly allows 0 (see
                # `training_compliance.py`'s identical field, which already
                # gets this right). A department that wants every shortfall
                # under this profile graded non-compliant with no at-risk
                # buffer could set the override to 0 and have it discarded.
                at_risk_threshold = (
                    best_profile.at_risk_threshold_override
                    if best_profile.at_risk_threshold_override is not None
                    else config.at_risk_threshold
                )
                # A share exactly on the threshold is at risk, not below it:
                # 7.25 of 25 is 29%, and as a float 28.999999999999996.
                if pct < at_risk_threshold - 1e-9:
                    status = "non_compliant"
                else:
                    status = "at_risk"

            results.append(
                {
                    "category_id": cat_id,
                    "category_name": cat.name,
                    "category_color": cat.color,
                    "required_hours": required_hours,
                    "base_required_hours": base_required_hours,
                    "waived_months": waived_months,
                    "excused": excused,
                    "logged_hours": logged_hours,
                    "frequency": frequency,
                    "status": status,
                    "period_start": period_start.isoformat(),
                    "period_end": period_end.isoformat(),
                }
            )

        return results
