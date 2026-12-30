"""A member's own physicals: book the appointment, then mark it done.

Owner decision, 2026-12-07. On the physicals page a member may, for each
screening requirement that applies to them:

* **set or move the appointment** — the date, and the time when they have
  one. The record is theirs, so the confirmation email and its calendar
  invite, and the day-before reminder, go out exactly as for an appointment
  an officer booked;
* **mark it done** — the visit waits on the doctor (owner decision,
  2026-12-22): an on-time one keeps the member compliant, and nothing is
  cleared until the result is saved. It is marked ``self_recorded`` (MS-7) so
  the compliance views show who entered it. When the department has named an admin-hours category
  for physicals on its physicals page, the member may claim the time spent:
  a pending admin-hours entry, approved like any typed-in hours.

What the admin-hours entry says: the category the department chose and
"Department physical". Never the requirement, the screening type or a
result — those are ciphertext on the record (MS-18), and an admin-hours
entry is read by whoever approves hours, outside the medical-screening
permissions.

Runs twice, writes once (pitfall #36): every write locks the member's own
user row first — the same row ``AdminHoursService.create_manual_entry``
locks — and reads the member's records with a locking read (pitfall #27).
A second "mark done" for the same requirement and date is refused, and a
second appointment for a requirement moves the open one instead of adding
another.
"""

from dataclasses import dataclass
from datetime import date, datetime, time
from typing import List, Optional

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.utils import generate_uuid
from app.models.admin_hours import AdminHoursCategory, AdminHoursEntry
from app.models.medical_screening import (
    ScreeningRecord,
    ScreeningRequirement,
    ScreeningStatus,
)
from app.models.user import User
from app.schemas.medical_screening import (
    MyScreeningAppointment,
    MyScreeningItem,
    MyScreenings,
)
from app.services.admin_hours_service import AdminHoursService
from app.services.medical_screening_service import (
    DUTY_NOT_APPLICABLE,
    MedicalScreeningService,
)
from app.services.screening_info_page_service import ScreeningInfoPageService
from app.services.screening_member_view import get_member_view
from app.services.screening_schedule_notice_service import ScheduleState
from app.utils.org_timezone import (
    local_date,
    resolve_org_today,
    resolve_scheduling_timezone,
)

#: What the admin-hours entry says. Deliberately names no screening type.
HOURS_DESCRIPTION = "Department physical"

_SCHEDULED = ScreeningStatus.SCHEDULED.value
_DONE = (
    ScreeningStatus.PASSED.value,
    ScreeningStatus.COMPLETED.value,
    ScreeningStatus.WAIVED.value,
    ScreeningStatus.PENDING_REVIEW.value,
)


def _status(record: ScreeningRecord) -> str:
    return str(getattr(record.status, "value", record.status))


def _open_appointment(
    records: List[ScreeningRecord],
    requirement_id: str,
    on_or_before: Optional[date] = None,
) -> Optional[ScreeningRecord]:
    """The member's booked appointment for a requirement: the latest one.

    An appointment whose date has passed is still open until it is marked
    done, so the member can mark it done from the page. With
    ``on_or_before``, only a booking dated no later than that day counts: a
    visit cannot be the appointment booked for after it.
    """
    booked = [
        r
        for r in records
        if r.requirement_id is not None
        and str(r.requirement_id) == str(requirement_id)
        and _status(r) == _SCHEDULED
        and r.scheduled_date is not None
        and (on_or_before is None or r.scheduled_date <= on_or_before)
    ]
    if not booked:
        return None
    return max(booked, key=lambda r: (r.scheduled_date, str(r.id)))


@dataclass(frozen=True)
class AppointmentSaved:
    record: ScreeningRecord
    #: The record as it stood before, for the confirmation email; None when
    #: the appointment was created.
    before: Optional[ScheduleState]


@dataclass(frozen=True)
class MarkedDone:
    record: ScreeningRecord
    created: bool
    hours_entry: Optional[AdminHoursEntry]


class ScreeningSelfService:
    """A member's own screening appointments and completions."""

    def __init__(self, db: AsyncSession):
        self.db = db
        self.screening = MedicalScreeningService(db)

    # -- Reading ------------------------------------------------------------

    async def hours_category(
        self, organization_id: str
    ) -> Optional[AdminHoursCategory]:
        """The department's admin-hours category for physicals, while active."""
        page = await ScreeningInfoPageService(self.db).get_page(organization_id)
        if page is None or not page.admin_hours_category_id:
            return None
        category = await AdminHoursService(self.db).get_category(
            page.admin_hours_category_id, organization_id
        )
        if category is None or not category.is_active:
            return None
        return category

    async def list_mine(self, organization_id: str, user_id: str) -> MyScreenings:
        """The member's requirements, standing and booked appointments.

        Shaped by the department's member view: under ``determination`` the
        member is told only whether they are cleared for duty, so no
        requirement is listed.
        """
        view = await get_member_view(self.db, organization_id)
        clearance = (
            await self.screening.duty_clearance(organization_id, [user_id])
        ).get(str(user_id), DUTY_NOT_APPLICABLE)
        hours = await self.hours_category(organization_id) is not None
        if view == "determination":
            return MyScreenings(
                member_view=view,
                duty_clearance=clearance,
                items=[],
                claims_admin_hours=hours,
            )
        summary = await self.screening.get_compliance_status(
            organization_id=organization_id, user_id=user_id
        )
        records = await self.screening.list_records(organization_id, user_id=user_id)
        by_id = {str(record.id): record for record in records}
        items: List[MyScreeningItem] = []
        for item in summary.items:
            booked = _open_appointment(records, item.requirement_id)
            follow_up = by_id.get(item.follow_up_record_id or "")
            items.append(
                MyScreeningItem(
                    requirement_id=item.requirement_id,
                    requirement_name=item.requirement_name,
                    is_compliant=item.is_compliant,
                    expiring_soon=item.expiring_soon,
                    due_date=item.expiration_date,
                    in_grace_period=item.in_grace_period,
                    last_done=item.last_screening_date if item.is_compliant else None,
                    awaiting_result_since=item.awaiting_result_since,
                    hard_limit_on=item.hard_limit_on,
                    # Written for the member, unlike the result and the notes.
                    follow_up_needed=(
                        follow_up.follow_up_needed if follow_up else None
                    ),
                    follow_up_due=item.follow_up_due,
                    self_recorded=item.self_recorded,
                    appointment=(
                        MyScreeningAppointment(
                            record_id=str(booked.id),
                            scheduled_date=booked.scheduled_date,
                            scheduled_time=booked.scheduled_time,
                        )
                        if booked is not None and booked.scheduled_date is not None
                        else None
                    ),
                )
            )
        return MyScreenings(
            member_view=view,
            duty_clearance=clearance,
            items=items,
            claims_admin_hours=hours,
        )

    # -- Writing ------------------------------------------------------------

    async def _requirement(
        self, organization_id: str, user_id: str, requirement_id: str
    ) -> ScreeningRequirement:
        """The requirement, only if it is active and applies to this member.

        Resolving it through the member's own applicable set is the in-org
        check too (pitfall #14c): another department's requirement is never
        in it.
        """
        for requirement in await self.screening.applicable_requirements(
            organization_id, user_id
        ):
            if str(requirement.id) == str(requirement_id):
                return requirement
        raise LookupError("Screening requirement not found")

    async def _locked_records(
        self, organization_id: str, user_id: str
    ) -> List[ScreeningRecord]:
        """Lock the member, then read their records with a locking read.

        The member's user row serializes every write here and every manual
        admin-hours entry; the records' own locking read refreshes InnoDB's
        snapshot, which taking the user lock alone would not (pitfall #27).
        """
        await self.db.execute(
            select(User.id)
            .where(User.id == user_id, User.organization_id == organization_id)
            .with_for_update()
        )
        rows = await self.db.execute(
            select(ScreeningRecord)
            .where(
                ScreeningRecord.organization_id == organization_id,
                ScreeningRecord.user_id == user_id,
            )
            .with_for_update()
        )
        return list(rows.scalars().all())

    async def set_appointment(
        self,
        organization_id: str,
        user_id: str,
        requirement_id: str,
        scheduled_date: date,
        scheduled_time: Optional[time],
    ) -> AppointmentSaved:
        """Book the member's appointment, or move the one already booked.

        Raises ``LookupError`` for a requirement that does not apply to them
        and ``ValueError`` for a date already past.
        """
        requirement = await self._requirement(organization_id, user_id, requirement_id)
        today = await resolve_org_today(self.db, organization_id)
        if scheduled_date < today:
            raise ValueError(
                "Pick today or a later date. If the physical already happened, "
                "mark it done instead."
            )
        records = await self._locked_records(organization_id, user_id)
        booked = _open_appointment(records, str(requirement.id))
        if booked is not None:
            before = ScheduleState.of(booked)
            booked.scheduled_date = scheduled_date
            booked.scheduled_time = scheduled_time
            await self.db.flush()
            await self.db.refresh(booked)
            return AppointmentSaved(record=booked, before=before)
        record = ScreeningRecord(
            id=generate_uuid(),
            organization_id=organization_id,
            requirement_id=str(requirement.id),
            user_id=user_id,
            screening_type=requirement.screening_type,
            status=ScreeningStatus.SCHEDULED,
            scheduled_date=scheduled_date,
            scheduled_time=scheduled_time,
            # The member set the status of their own record (MS-7).
            self_recorded=True,
        )
        self.db.add(record)
        await self.db.flush()
        await self.db.refresh(record)
        return AppointmentSaved(record=record, before=None)

    async def mark_done(
        self,
        organization_id: str,
        user_id: str,
        requirement_id: str,
        completed_date: date,
        hours_start: Optional[datetime] = None,
        hours_end: Optional[datetime] = None,
    ) -> MarkedDone:
        """Mark the requirement done, completing the booked appointment if any.

        Only a booking dated on or before ``completed_date`` is completed; a
        later one stays booked beside the new record.

        The visit then waits on the doctor's result, marked self-recorded
        (owner, 2026-12-22). With hours, a pending admin-hours entry is created in the
        department's category, in the same transaction, so a refused entry
        (an overlap, a time in the future) leaves the record unchanged.

        Raises ``LookupError`` for a requirement that does not apply to them,
        ``ValueError`` for a date in the future, a second completion on the
        same date, or hours with no category to credit them to.
        """
        requirement = await self._requirement(organization_id, user_id, requirement_id)
        today = await resolve_org_today(self.db, organization_id)
        if completed_date > today:
            raise ValueError("The date it was done can't be in the future.")
        category: Optional[AdminHoursCategory] = None
        if hours_start is not None and hours_end is not None:
            category = await self.hours_category(organization_id)
            if category is None:
                raise ValueError(
                    "Your department does not credit physicals to admin hours. "
                    "Mark it done without the time."
                )
            # Owner decision MS2-33 (2026-12-09): the hours are the visit
            # itself, so both ends fall on the completion date as the
            # department's calendar reads it, not the UTC day.
            tz = await resolve_scheduling_timezone(self.db, organization_id)
            if (
                local_date(hours_start, tz) != completed_date
                or local_date(hours_end, tz) != completed_date
            ):
                raise ValueError("The hours you claim must be on the day it was done.")

        records = await self._locked_records(organization_id, user_id)
        if any(
            r.requirement_id is not None
            and str(r.requirement_id) == str(requirement.id)
            and _status(r) in _DONE
            and r.completed_date == completed_date
            for r in records
        ):
            raise ValueError("This is already marked done for that date.")

        # A visit before the booked date is a walk-in of its own; completing
        # the later booking would drop it from the page and its reminder.
        booked = _open_appointment(
            records, str(requirement.id), on_or_before=completed_date
        )
        created = booked is None
        record = booked or ScreeningRecord(
            id=generate_uuid(),
            organization_id=organization_id,
            requirement_id=str(requirement.id),
            user_id=user_id,
            screening_type=requirement.screening_type,
        )
        record.status = ScreeningStatus.PENDING_REVIEW
        record.completed_date = completed_date
        record.self_recorded = True
        if created:
            self.db.add(record)
        await self.db.flush()
        await self.screening.sync_charge(record)

        entry: Optional[AdminHoursEntry] = None
        if category is not None and hours_start is not None and hours_end is not None:
            entry = await AdminHoursService(self.db).create_manual_entry(
                organization_id=organization_id,
                user_id=user_id,
                category_id=str(category.id),
                clock_in_at=hours_start,
                clock_out_at=hours_end,
                description=HOURS_DESCRIPTION,
            )
        await self.db.refresh(record)
        return MarkedDone(record=record, created=created, hours_entry=entry)
