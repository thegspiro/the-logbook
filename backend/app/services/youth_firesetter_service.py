"""Juvenile firesetter intervention cases (owner decisions, 2026-11-29).

Every caller holds ``youth_firesetter.manage``; the endpoints check it. The
records concern minors, so this service keeps them apart from CRR activities
and enforces three rules beyond the usual org scoping:

* a case holds a child's first name and age only, never a surname or birth date;
* its identifying details are cleared a department-set period after it closes
  (24 months by default), and nothing is written to it after that;
* what leaves it for reporting is counts, never a detail.
"""

import copy
from datetime import date, datetime, timedelta, timezone
from typing import Any, Optional

from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.models.user import ACTIVE_ACCOUNT_STATUSES, Organization, User
from app.models.youth_firesetter import (
    CASE_OUTCOMES,
    IDENTIFYING_FIELDS,
    REFERRAL_SOURCES,
    REFERRED_ON_TO,
    YouthFiresetterCase,
    YouthFiresetterSession,
)
from app.services.crr_activity_service import months_before
from app.utils.model_updates import apply_updates
from app.utils.org_locks import lock_organization_row
from app.utils.org_timezone import scheduling_timezone

DEFAULT_RETENTION_MONTHS = 24
MIN_RETENTION_MONTHS = 1
MAX_RETENTION_MONTHS = 120

REFERRAL_SOURCE_LABELS = {
    "parent_guardian": "Parent or guardian",
    "school": "School",
    "law_enforcement": "Law enforcement",
    "juvenile_court": "Juvenile court",
    "fire_investigation": "Fire investigation",
    "social_services": "Social services",
    "healthcare": "Healthcare provider",
    "self": "The child",
    "other": "Other",
}
REFERRED_ON_TO_LABELS = {
    "none": "Not referred on",
    "mental_health": "Mental health services",
    "social_services": "Social services",
    "juvenile_justice": "Juvenile justice",
    "other": "Other",
}
OUTCOME_LABELS = {
    "completed": "Completed the programme",
    "declined": "Declined",
    "unable_to_contact": "Could not be contacted",
    "referred_on": "Referred on",
    "moved_away": "Moved away",
    "other": "Other",
}

#: Text fields a case takes from a person; trimmed, and blank stored as null.
_TEXT_FIELDS = (
    "child_first_name",
    "guardian_name",
    "guardian_phone",
    "guardian_email",
    "notes",
)


def retention_months(org: Optional[Organization]) -> int:
    """How long after closing a case keeps its details, read defensively: a
    missing or malformed setting means the default (pitfall #19)."""
    raw = ((org.settings or {}).get("youth_firesetter") or {}) if org else {}
    value = raw.get("retention_months") if isinstance(raw, dict) else None
    if isinstance(value, bool) or not isinstance(value, int):
        return DEFAULT_RETENTION_MONTHS
    return min(max(value, MIN_RETENTION_MONTHS), MAX_RETENTION_MONTHS)


def _clean(value: Any) -> Optional[str]:
    text = (value or "").strip() if isinstance(value, str) else value
    return text or None


def _check_code(value: Any, allowed: tuple[str, ...], what: str) -> None:
    if value not in allowed:
        raise ValueError(f"Unknown {what}")


class YouthFiresetterService:
    def __init__(self, db: AsyncSession):
        self.db = db

    async def _organization(self, org_id: str) -> Organization:
        org = await self.db.scalar(
            select(Organization).where(Organization.id == org_id)
        )
        if org is None:
            raise LookupError("Organization not found")
        return org

    async def today(self, organization_id: str) -> date:
        """Today on the department's own calendar."""
        org = await self._organization(str(organization_id))
        return datetime.now(timezone.utc).astimezone(scheduling_timezone(org)).date()

    # ------------------------------------------------------------------
    # Reads

    def _base_query(self, org_id: str):
        return (
            select(YouthFiresetterCase)
            .where(YouthFiresetterCase.organization_id == org_id)
            .options(selectinload(YouthFiresetterCase.sessions))
        )

    async def list_cases(
        self,
        organization_id: str,
        *,
        status: Optional[str] = None,
        limit: int = 50,
        offset: int = 0,
    ) -> tuple[list[YouthFiresetterCase], int]:
        org_id = str(organization_id)
        query = self._base_query(org_id)
        count = select(func.count(YouthFiresetterCase.id)).where(
            YouthFiresetterCase.organization_id == org_id
        )
        if status is not None:
            _check_code(status, ("open", "closed"), "status")
            query = query.where(YouthFiresetterCase.status == status)
            count = count.where(YouthFiresetterCase.status == status)
        total = int(await self.db.scalar(count) or 0)
        rows = (
            await self.db.execute(
                query.order_by(
                    YouthFiresetterCase.referred_on.desc(), YouthFiresetterCase.id
                )
                .limit(limit)
                .offset(offset)
            )
        ).scalars()
        return list(rows), total

    async def get(self, organization_id: str, case_id: str) -> YouthFiresetterCase:
        found: Optional[YouthFiresetterCase] = await self.db.scalar(
            self._base_query(str(organization_id))
            .where(YouthFiresetterCase.id == str(case_id))
            .execution_options(populate_existing=True)
        )
        if found is None:
            raise LookupError("Case not found")
        return found

    async def member_names(
        self, organization_id: str, cases: list[YouthFiresetterCase]
    ) -> dict[str, str]:
        ids = {s.delivered_by for c in cases for s in c.sessions if s.delivered_by}
        if not ids:
            return {}
        rows = await self.db.execute(
            select(User.id, User.first_name, User.last_name).where(
                User.organization_id == str(organization_id), User.id.in_(ids)
            )
        )
        return {
            str(uid): " ".join(p for p in (first, last) if p) or "Member"
            for uid, first, last in rows.all()
        }

    async def form_options(self, organization_id: str) -> dict[str, Any]:
        org_id = str(organization_id)
        org = await self._organization(org_id)
        members = await self.db.execute(
            select(User.id, User.first_name, User.last_name)
            .where(
                User.organization_id == org_id,
                User.status.in_(ACTIVE_ACCOUNT_STATUSES),
                User.deleted_at.is_(None),
            )
            .order_by(User.last_name, User.first_name)
        )
        return {
            "referral_sources": [
                {"value": v, "label": REFERRAL_SOURCE_LABELS[v]}
                for v in REFERRAL_SOURCES
            ],
            "referred_on_to": [
                {"value": v, "label": REFERRED_ON_TO_LABELS[v]} for v in REFERRED_ON_TO
            ],
            "outcomes": [
                {"value": v, "label": OUTCOME_LABELS[v]} for v in CASE_OUTCOMES
            ],
            "members": [
                {"id": str(uid), "name": " ".join(p for p in (f, la) if p) or "Member"}
                for uid, f, la in members.all()
            ],
            "retention_months": retention_months(org),
        }

    # ------------------------------------------------------------------
    # Writes

    def _validate(self, data: dict[str, Any]) -> dict[str, Any]:
        changes = dict(data)
        if "referral_source" in changes:
            _check_code(changes["referral_source"], REFERRAL_SOURCES, "referral source")
        if "referred_on_to" in changes:
            _check_code(changes["referred_on_to"], REFERRED_ON_TO, "referral")
        if changes.get("outcome") is not None:
            _check_code(changes["outcome"], CASE_OUTCOMES, "outcome")
        if "child_age" in changes and changes["child_age"] is not None:
            age = changes["child_age"]
            if isinstance(age, bool) or not isinstance(age, int) or not 0 <= age <= 17:
                raise ValueError("The child's age must be between 0 and 17")
        for field in _TEXT_FIELDS:
            if field in changes:
                changes[field] = _clean(changes[field])
        return changes

    async def _check_referral(
        self, org_id: str, referred_on: Optional[date], held_on: list[date]
    ) -> None:
        """A referral has a date, not a future one, and comes before the
        sessions it led to."""
        if referred_on is None:
            raise ValueError("Enter the date of the referral")
        if referred_on > await self.today(org_id):
            raise ValueError("A referral cannot be dated in the future")
        if held_on and referred_on > min(held_on):
            raise ValueError("A referral cannot come after a recorded session")

    async def _settle_status(self, org_id: str, case: YouthFiresetterCase) -> None:
        """A closed case has a close date and an outcome; an open one has
        neither, so reopening a case clears them."""
        if case.status == "closed":
            if case.closed_on is None or case.outcome is None:
                raise ValueError("A closed case needs its close date and outcome")
            if case.closed_on < case.referred_on:
                raise ValueError("A case cannot close before it was referred")
            # The details are cleared a set period after this date.
            if case.closed_on > await self.today(org_id):
                raise ValueError("A case cannot close in the future")
        else:
            case.closed_on = None
            case.outcome = None

    async def create(
        self, organization_id: str, user_id: str, data: dict[str, Any]
    ) -> YouthFiresetterCase:
        org_id = str(organization_id)
        changes = self._validate(data)
        changes.setdefault("referred_on_to", "none")
        changes.setdefault("status", "open")
        _check_code(changes["status"], ("open", "closed"), "status")
        await self._check_referral(org_id, changes["referred_on"], [])
        case = YouthFiresetterCase(
            organization_id=org_id, created_by=str(user_id), **changes
        )
        await self._settle_status(org_id, case)
        self.db.add(case)
        await self.db.flush()
        return await self.get(org_id, case.id)

    async def update(
        self, organization_id: str, case_id: str, data: dict[str, Any]
    ) -> YouthFiresetterCase:
        org_id = str(organization_id)
        case = await self.get(org_id, case_id)
        if case.details_cleared_at is not None:
            raise ValueError(
                "This case's details were cleared after the retention period; "
                "it can no longer be changed"
            )
        changes = self._validate(data)
        if "status" in changes:
            _check_code(changes["status"], ("open", "closed"), "status")
        if "referred_on" in changes:
            await self._check_referral(
                org_id, changes["referred_on"], [s.held_on for s in case.sessions]
            )
        apply_updates(
            case,
            changes,
            skip={"id", "organization_id", "created_by", "details_cleared_at"},
        )
        await self._settle_status(org_id, case)
        await self.db.flush()
        return await self.get(org_id, case.id)

    async def delete(self, organization_id: str, case_id: str) -> None:
        case = await self.get(str(organization_id), case_id)
        await self.db.delete(case)
        await self.db.flush()

    async def add_session(
        self, organization_id: str, case_id: str, data: dict[str, Any]
    ) -> YouthFiresetterCase:
        org_id = str(organization_id)
        case = await self.get(org_id, case_id)
        if case.details_cleared_at is not None:
            raise ValueError("This case's details were cleared; it is closed for good")
        if data["held_on"] < case.referred_on:
            raise ValueError("A session cannot come before the referral")
        if data["held_on"] > await self.today(org_id):
            raise ValueError("A session cannot be dated in the future")
        minutes = data.get("minutes")
        if minutes is not None and not 0 <= minutes <= 1440:
            raise ValueError("A session's length must be between 0 and 24 hours")
        delivered_by = data.get("delivered_by")
        if delivered_by:
            # A client-supplied member id must be a current member of this
            # department (pitfall #14c).
            found = await self.db.scalar(
                select(User.id).where(
                    User.id == str(delivered_by),
                    User.organization_id == org_id,
                    User.status.in_(ACTIVE_ACCOUNT_STATUSES),
                    User.deleted_at.is_(None),
                )
            )
            if found is None:
                raise ValueError("That member was not found")
        self.db.add(
            YouthFiresetterSession(
                organization_id=org_id,
                case_id=case.id,
                held_on=data["held_on"],
                minutes=minutes,
                delivered_by=str(delivered_by) if delivered_by else None,
            )
        )
        await self.db.flush()
        return await self.get(org_id, case.id)

    async def delete_session(
        self, organization_id: str, case_id: str, session_id: str
    ) -> YouthFiresetterCase:
        org_id = str(organization_id)
        case = await self.get(org_id, case_id)
        # A cleared case is closed for good, as update and add_session hold;
        # removing a session would still rewrite the counts it reports.
        if case.details_cleared_at is not None:
            raise ValueError("This case's details were cleared; it is closed for good")
        session = next((s for s in case.sessions if s.id == str(session_id)), None)
        if session is None:
            raise LookupError("Session not found")
        case.sessions.remove(session)
        await self.db.flush()
        return await self.get(org_id, case.id)

    # ------------------------------------------------------------------
    # Retention

    async def set_retention_months(self, organization_id: str, months: int) -> int:
        if not MIN_RETENTION_MONTHS <= months <= MAX_RETENTION_MONTHS:
            raise ValueError(
                f"Keep case details between {MIN_RETENTION_MONTHS} and "
                f"{MAX_RETENTION_MONTHS} months after closing"
            )
        org = await lock_organization_row(self.db, organization_id)
        if org is None:
            raise LookupError("Organization not found")
        settings = copy.deepcopy(org.settings or {})  # pitfall #12
        existing = settings.get("youth_firesetter")
        section: dict[str, Any] = dict(existing) if isinstance(existing, dict) else {}
        section["retention_months"] = months
        settings["youth_firesetter"] = section
        org.settings = settings
        await self.db.flush()
        return months

    async def clear_expired_details(
        self, organization: Organization, now: Optional[datetime] = None
    ) -> int:
        """Clear the identifying details of cases closed longer ago than the
        retention period; the caller commits.

        Safe to run any number of times (pitfall #36): a case is stamped the
        first time and keeps that stamp; a stamped case is picked up again only
        if it somehow holds a detail again, which update refuses. Open cases
        are never cleared, however old.
        """
        moment = (now or datetime.now(timezone.utc)).astimezone(
            scheduling_timezone(organization)
        )
        cutoff = months_before(moment, retention_months(organization)).date()
        cases = (
            await self.db.execute(
                select(YouthFiresetterCase).where(
                    YouthFiresetterCase.organization_id == str(organization.id),
                    YouthFiresetterCase.status == "closed",
                    YouthFiresetterCase.closed_on < cutoff,
                    or_(
                        *(
                            getattr(YouthFiresetterCase, field).isnot(None)
                            for field in IDENTIFYING_FIELDS
                        )
                    ),
                )
            )
        ).scalars()
        cleared = 0
        stamp = moment.astimezone(timezone.utc)
        for case in cases:
            for field in IDENTIFYING_FIELDS:
                setattr(case, field, None)
            if case.details_cleared_at is None:
                case.details_cleared_at = stamp
            cleared += 1
        if cleared:
            await self.db.flush()
        return cleared

    # ------------------------------------------------------------------
    # Reporting

    async def counts(
        self, organization_id: str, start: Optional[date], end: date
    ) -> dict[str, int]:
        """Referrals, sessions and closed cases for a span of the department's
        calendar ([start, end), start None for all time). Counts only: nothing
        identifying leaves this method."""
        org_id = str(organization_id)

        def window(column):
            clauses = [column < end]
            if start is not None:
                clauses.append(column >= start)
            return clauses

        referrals = await self.db.scalar(
            select(func.count(YouthFiresetterCase.id)).where(
                YouthFiresetterCase.organization_id == org_id,
                *window(YouthFiresetterCase.referred_on),
            )
        )
        sessions = await self.db.scalar(
            select(func.count(YouthFiresetterSession.id)).where(
                YouthFiresetterSession.organization_id == org_id,
                *window(YouthFiresetterSession.held_on),
            )
        )
        closed = await self.db.scalar(
            select(func.count(YouthFiresetterCase.id)).where(
                YouthFiresetterCase.organization_id == org_id,
                YouthFiresetterCase.status == "closed",
                *window(YouthFiresetterCase.closed_on),
            )
        )
        return {
            "referrals": int(referrals or 0),
            "sessions": int(sessions or 0),
            "closed": int(closed or 0),
        }


def local_date(moment: datetime, organization: Optional[Organization]) -> date:
    """An instant as a date on the department's calendar."""
    return moment.astimezone(scheduling_timezone(organization)).date()


def next_local_date(moment: datetime, organization: Optional[Organization]) -> date:
    """The day after an instant's local date: an exclusive end that keeps the
    instant's own day inside the window."""
    return local_date(moment, organization) + timedelta(days=1)
