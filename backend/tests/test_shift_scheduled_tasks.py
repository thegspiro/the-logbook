"""
Integration tests for shift-scheduling scheduled tasks.

Covers the four code paths added/changed when the shift-scheduling
review fixes were implemented:

  - run_shift_reminders: enriched pre-shift report; verifies inactive
    users are excluded from the roster + notifications.
  - run_end_of_shift_summary: per-member summary; verifies the
    require_finalized gate (default True) and the preliminary opt-in.
  - run_trainee_report_escalation: N-day acknowledgment escalation;
    verifies it skips fresh reports and rate-limits via
    review_history.
  - ShiftCompletionService._maybe_alert_training_officers: low-rating
    / improvement-text alert; verifies the configurable threshold.
"""

import json
import uuid
from datetime import date, datetime, timedelta, timezone
from unittest.mock import AsyncMock

import pytest
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.constants import ROLE_TRAINING_OFFICER
from app.models.notification import NotificationLog
from app.models.training import Shift, ShiftCompletionReport
from app.services.call_tracking_service import CallTrackingService
from app.services.scheduled_tasks import (
    run_end_of_shift_summary,
    run_shift_reminders,
    run_trainee_report_escalation,
)
from app.services.shift_completion_service import ShiftCompletionService

pytestmark = [pytest.mark.integration]


# ── Helpers ──────────────────────────────────────────────────────────


def _uid() -> str:
    return str(uuid.uuid4())


async def _insert_org(
    db: AsyncSession,
    *,
    settings_json: str = "{}",
) -> str:
    org_id = _uid()
    await db.execute(
        text(
            "INSERT INTO organizations "
            "(id, name, organization_type, slug, timezone, settings) "
            "VALUES (:id, :name, :otype, :slug, :tz, :settings)"
        ),
        {
            "id": org_id,
            "name": "Test FD",
            "otype": "fire_department",
            "slug": f"test-{org_id[:8]}",
            "tz": "America/New_York",
            "settings": settings_json,
        },
    )
    return org_id


async def _insert_user(
    db: AsyncSession,
    *,
    org_id: str,
    status: str = "active",
    first_name: str = "Test",
    last_name: str = "User",
    username_prefix: str = "u",
) -> str:
    uid = _uid()
    await db.execute(
        text(
            "INSERT INTO users "
            "(id, organization_id, username, first_name, last_name, "
            "email, password_hash, status) "
            "VALUES (:id, :org, :un, :fn, :ln, :em, 'pw', :status)"
        ),
        {
            "id": uid,
            "org": org_id,
            "un": f"{username_prefix}-{uid[:8]}",
            "fn": first_name,
            "ln": last_name,
            "em": f"{username_prefix}-{uid[:8]}@test.com",
            "status": status,
        },
    )
    return uid


async def _insert_shift(
    db: AsyncSession,
    *,
    org_id: str,
    start_offset_minutes: int,
    duration_minutes: int = 12 * 60,
    is_finalized: bool = False,
    apparatus_id: str | None = None,
) -> tuple[str, datetime, datetime]:
    shift_id = _uid()
    start = datetime.now(timezone.utc) + timedelta(minutes=start_offset_minutes)
    end = start + timedelta(minutes=duration_minutes)
    await db.execute(
        text(
            "INSERT INTO shifts "
            "(id, organization_id, shift_date, start_time, end_time, "
            "apparatus_id, is_finalized) "
            "VALUES (:id, :org, :d, :st, :et, :ap, :fin)"
        ),
        {
            "id": shift_id,
            "org": org_id,
            "d": start.date(),
            "st": start,
            "et": end,
            "ap": apparatus_id,
            "fin": 1 if is_finalized else 0,
        },
    )
    return shift_id, start, end


async def _insert_assignment(
    db: AsyncSession,
    *,
    org_id: str,
    shift_id: str,
    user_id: str,
    position: str = "firefighter",
    status_str: str = "assigned",
) -> str:
    aid = _uid()
    await db.execute(
        text(
            "INSERT INTO shift_assignments "
            "(id, organization_id, shift_id, user_id, position, "
            "assignment_status) "
            "VALUES (:id, :org, :sid, :uid, :pos, :status)"
        ),
        {
            "id": aid,
            "org": org_id,
            "sid": shift_id,
            "uid": user_id,
            "pos": position,
            "status": status_str,
        },
    )
    return aid


async def _insert_attendance(
    db: AsyncSession,
    *,
    shift_id: str,
    user_id: str,
    duration_minutes: int | None = 720,
    call_count: int | None = None,
) -> str:
    aid = _uid()
    await db.execute(
        text(
            "INSERT INTO shift_attendance "
            "(id, shift_id, user_id, duration_minutes, call_count) "
            "VALUES (:id, :sid, :uid, :dur, :calls)"
        ),
        {
            "id": aid,
            "sid": shift_id,
            "uid": user_id,
            "dur": duration_minutes,
            "calls": call_count,
        },
    )
    return aid


# ── run_shift_reminders ──────────────────────────────────────────────


class TestShiftRemindersRosterFilter:
    """Verifies fix #1: deactivated members no longer get pre-shift
    reminders or appear in the broadcast roster."""

    async def test_a_no_show_is_excluded_from_the_pre_shift_reminder(
        self,
        db_session: AsyncSession,
    ):
        """EC2-40, for a shift whose no-show was recorded before it began."""
        org_id = await _insert_org(db_session)
        aboard = await _insert_user(db_session, org_id=org_id, first_name="Alice")
        absent = await _insert_user(db_session, org_id=org_id, first_name="Bob")
        shift_id, _, _ = await _insert_shift(
            db_session, org_id=org_id, start_offset_minutes=30
        )
        for user_id, status in ((aboard, "assigned"), (absent, "no_show")):
            await _insert_assignment(
                db_session,
                org_id=org_id,
                shift_id=shift_id,
                user_id=user_id,
                status_str=status,
            )
        await db_session.flush()

        await run_shift_reminders(db_session)

        told = (
            await db_session.execute(
                select(NotificationLog.recipient_id).where(
                    NotificationLog.organization_id == org_id,
                    NotificationLog.category == "shift_reminder",
                )
            )
        ).scalars()
        assert set(told) == {aboard}

    async def test_inactive_users_excluded_from_pre_shift_reminder(
        self,
        db_session: AsyncSession,
    ):
        org_id = await _insert_org(db_session)
        active_a = await _insert_user(db_session, org_id=org_id, first_name="Alice")
        active_b = await _insert_user(db_session, org_id=org_id, first_name="Bob")
        deactivated = await _insert_user(
            db_session,
            org_id=org_id,
            status="dropped_voluntary",
            first_name="Carol",
        )

        shift_id, _, _ = await _insert_shift(
            db_session,
            org_id=org_id,
            start_offset_minutes=30,
        )
        for uid in (active_a, active_b, deactivated):
            await _insert_assignment(
                db_session,
                org_id=org_id,
                shift_id=shift_id,
                user_id=uid,
            )
        await db_session.flush()

        await run_shift_reminders(db_session)

        notifs = (
            (
                await db_session.execute(
                    select(NotificationLog).where(
                        NotificationLog.organization_id == org_id,
                        NotificationLog.category == "shift_reminder",
                    )
                )
            )
            .scalars()
            .all()
        )
        recipients = {n.recipient_id for n in notifs}
        assert active_a in recipients
        assert active_b in recipients
        assert deactivated not in recipients

        all_roster_names: set[str] = set()
        for n in notifs:
            for entry in (n.notification_metadata or {}).get("roster") or []:
                if entry.get("name"):
                    all_roster_names.add(entry["name"])
        assert "Carol User" not in all_roster_names
        assert "Alice User" in all_roster_names
        assert "Bob User" in all_roster_names

    @pytest.mark.parametrize("may_work", [False, True])
    async def test_a_suspended_member_is_crew_only_where_the_department_allows(
        self,
        db_session: AsyncSession,
        may_work: bool,
    ):
        settings = {"suspension": {"may_work_shifts": may_work}}
        org_id = await _insert_org(db_session, settings_json=json.dumps(settings))
        suspended = await _insert_user(
            db_session, org_id=org_id, status="suspended", first_name="Sam"
        )
        shift_id, _, _ = await _insert_shift(
            db_session, org_id=org_id, start_offset_minutes=30
        )
        await _insert_assignment(
            db_session, org_id=org_id, shift_id=shift_id, user_id=suspended
        )
        await db_session.flush()

        await run_shift_reminders(db_session)

        recipients = set(
            (
                await db_session.execute(
                    select(NotificationLog.recipient_id).where(
                        NotificationLog.organization_id == org_id,
                        NotificationLog.category == "shift_reminder",
                    )
                )
            ).scalars()
        )
        assert (suspended in recipients) is may_work

    @pytest.mark.parametrize("switched_off", [False, True])
    async def test_a_switched_off_template_stops_only_the_email(
        self, db_session: AsyncSession, switched_off: bool
    ):
        from unittest.mock import patch

        from app.models.email_template import EmailTemplate, EmailTemplateType
        from app.services.email_service import EmailService

        org_id = await _insert_org(db_session)
        user_id = await _insert_user(db_session, org_id=org_id)
        shift_id, _, _ = await _insert_shift(
            db_session, org_id=org_id, start_offset_minutes=30
        )
        await _insert_assignment(
            db_session, org_id=org_id, shift_id=shift_id, user_id=user_id
        )
        if switched_off:
            db_session.add(
                EmailTemplate(
                    organization_id=org_id,
                    template_type=EmailTemplateType.SHIFT_REMINDER,
                    name="Shift Reminder",
                    subject="s",
                    html_body="<p>b</p>",
                    is_active=False,
                )
            )
        await db_session.flush()

        send = AsyncMock(return_value=(1, 0))
        with patch.object(EmailService, "send_email", send):
            await run_shift_reminders(db_session)

        assert send.await_count == (0 if switched_off else 1)
        notifs = (
            (
                await db_session.execute(
                    select(NotificationLog).where(
                        NotificationLog.organization_id == org_id,
                        NotificationLog.category == "shift_reminder",
                    )
                )
            )
            .scalars()
            .all()
        )
        assert {n.recipient_id for n in notifs} == {user_id}

    async def test_reminder_idempotent_per_shift(
        self,
        db_session: AsyncSession,
    ):
        org_id = await _insert_org(db_session)
        user_id = await _insert_user(db_session, org_id=org_id)
        shift_id, _, _ = await _insert_shift(
            db_session,
            org_id=org_id,
            start_offset_minutes=30,
        )
        await _insert_assignment(
            db_session,
            org_id=org_id,
            shift_id=shift_id,
            user_id=user_id,
        )
        await db_session.flush()

        await run_shift_reminders(db_session)
        first_count = (
            (
                await db_session.execute(
                    select(NotificationLog).where(
                        NotificationLog.organization_id == org_id,
                        NotificationLog.category == "shift_reminder",
                    )
                )
            )
            .scalars()
            .all()
        )

        await run_shift_reminders(db_session)
        second_count = (
            (
                await db_session.execute(
                    select(NotificationLog).where(
                        NotificationLog.organization_id == org_id,
                        NotificationLog.category == "shift_reminder",
                    )
                )
            )
            .scalars()
            .all()
        )

        assert len(first_count) == 1
        assert len(second_count) == 1


class TestShiftRemindersDedupFlagNotStampedWhenRosterEmpty:
    """Same shape as CRON2-31-3/4's fix to
    run_end_of_shift_checklist_reminders's member_ids guard, missed here on
    the sibling function: excluding inactive users from the roster (fix
    above) can leave a shift with assignments but zero *active* recipients.
    The dedup flag must only be stamped when a reminder was actually sent,
    or a member added/reactivated later in the window never gets one."""

    async def test_flag_not_set_when_every_assigned_user_is_inactive(
        self,
        db_session: AsyncSession,
    ):
        org_id = await _insert_org(db_session)
        inactive_user = await _insert_user(
            db_session, org_id=org_id, status="dropped_voluntary"
        )
        shift_id, _, _ = await _insert_shift(
            db_session,
            org_id=org_id,
            start_offset_minutes=30,
        )
        await _insert_assignment(
            db_session, org_id=org_id, shift_id=shift_id, user_id=inactive_user
        )
        await db_session.flush()

        await run_shift_reminders(db_session)

        notifs = (
            (
                await db_session.execute(
                    select(NotificationLog).where(
                        NotificationLog.organization_id == org_id,
                        NotificationLog.recipient_id == inactive_user,
                    )
                )
            )
            .scalars()
            .all()
        )
        assert notifs == []

        shift = (
            await db_session.execute(select(Shift).where(Shift.id == shift_id))
        ).scalar_one()
        assert not (shift.activities or {}).get("start_reminder_sent")

    async def test_flag_set_and_reminder_sent_for_active_users(
        self,
        db_session: AsyncSession,
    ):
        org_id = await _insert_org(db_session)
        active_user = await _insert_user(db_session, org_id=org_id)
        shift_id, _, _ = await _insert_shift(
            db_session,
            org_id=org_id,
            start_offset_minutes=30,
        )
        await _insert_assignment(
            db_session, org_id=org_id, shift_id=shift_id, user_id=active_user
        )
        await db_session.flush()

        await run_shift_reminders(db_session)

        notifs = (
            (
                await db_session.execute(
                    select(NotificationLog).where(
                        NotificationLog.organization_id == org_id,
                        NotificationLog.recipient_id == active_user,
                    )
                )
            )
            .scalars()
            .all()
        )
        assert len(notifs) == 1

        shift = (
            await db_session.execute(select(Shift).where(Shift.id == shift_id))
        ).scalar_one()
        assert (shift.activities or {}).get("start_reminder_sent") is True


# ── run_end_of_shift_summary ─────────────────────────────────────────


class TestEndOfShiftSummaryFinalizationGate:
    """Verifies fix #2: by default the summary waits for officer
    finalization so duration_minutes is reliable."""

    async def test_unfinalized_shift_skipped_by_default(
        self,
        db_session: AsyncSession,
    ):
        org_id = await _insert_org(db_session)
        user_id = await _insert_user(db_session, org_id=org_id)
        shift_id, _, _ = await _insert_shift(
            db_session,
            org_id=org_id,
            start_offset_minutes=-13 * 60,
            is_finalized=False,
        )
        await _insert_attendance(
            db_session,
            shift_id=shift_id,
            user_id=user_id,
            duration_minutes=720,
        )
        await db_session.flush()

        await run_end_of_shift_summary(db_session)

        notifs = (
            (
                await db_session.execute(
                    select(NotificationLog).where(
                        NotificationLog.organization_id == org_id,
                        NotificationLog.category == "shift_summary",
                    )
                )
            )
            .scalars()
            .all()
        )
        assert notifs == []

    async def test_finalized_shift_sends_full_summary(
        self,
        db_session: AsyncSession,
    ):
        org_id = await _insert_org(db_session)
        user_id = await _insert_user(db_session, org_id=org_id)
        shift_id, _, _ = await _insert_shift(
            db_session,
            org_id=org_id,
            start_offset_minutes=-13 * 60,
            is_finalized=True,
        )
        await _insert_attendance(
            db_session,
            shift_id=shift_id,
            user_id=user_id,
            duration_minutes=720,
        )
        await db_session.flush()

        await run_end_of_shift_summary(db_session)

        notifs = (
            (
                await db_session.execute(
                    select(NotificationLog).where(
                        NotificationLog.organization_id == org_id,
                        NotificationLog.recipient_id == user_id,
                        NotificationLog.category == "shift_summary",
                    )
                )
            )
            .scalars()
            .all()
        )
        assert len(notifs) == 1
        notif = notifs[0]
        assert notif.subject is not None
        assert "Preliminary" not in notif.subject
        meta = notif.notification_metadata or {}
        assert meta.get("hours_recorded") == 12.0
        assert meta.get("is_preliminary") is False

    async def test_a_shift_finalized_the_next_day_still_sends_the_summary(
        self,
        db_session: AsyncSession,
    ):
        """SCH2-100. The summary waits for finalization by default, but the
        window was measured from the shift's end alone. A shift its officer
        finalized more than four hours after it ended never matched, so its
        crew never got a summary."""
        org_id = await _insert_org(db_session)
        user_id = await _insert_user(db_session, org_id=org_id)
        # Ended a day ago, finalized half an hour ago.
        shift_id, _, _ = await _insert_shift(
            db_session,
            org_id=org_id,
            start_offset_minutes=-36 * 60,
            is_finalized=True,
        )
        # On the schedule before it was worked, as a real shift is.
        await db_session.execute(
            text(
                "UPDATE shifts SET finalized_at = :at, created_at = :made "
                "WHERE id = :id"
            ),
            {
                "at": datetime.now(timezone.utc) - timedelta(minutes=30),
                "made": datetime.now(timezone.utc) - timedelta(days=7),
                "id": shift_id,
            },
        )
        await _insert_attendance(
            db_session,
            shift_id=shift_id,
            user_id=user_id,
            duration_minutes=720,
        )
        await db_session.flush()

        await run_end_of_shift_summary(db_session)
        await run_end_of_shift_summary(db_session)

        notifs = (
            (
                await db_session.execute(
                    select(NotificationLog).where(
                        NotificationLog.organization_id == org_id,
                        NotificationLog.recipient_id == user_id,
                        NotificationLog.category == "shift_summary",
                    )
                )
            )
            .scalars()
            .all()
        )
        assert len(notifs) == 1
        assert (notifs[0].notification_metadata or {}).get("hours_recorded") == 12.0

    async def test_a_shift_entered_after_the_fact_sends_no_summary(
        self,
        db_session: AsyncSession,
    ):
        """A history import writes finalized shifts for dates long past, with
        ``finalized_at`` set to the moment of the import. They were never on
        the schedule, and their crews must not each get a summary for every
        imported shift. Such a shift is created after it ended."""
        org_id = await _insert_org(db_session)
        user_id = await _insert_user(db_session, org_id=org_id)
        shift_id, _, _ = await _insert_shift(
            db_session,
            org_id=org_id,
            start_offset_minutes=-400 * 24 * 60,
            is_finalized=True,
        )
        await db_session.execute(
            text("UPDATE shifts SET finalized_at = :at WHERE id = :id"),
            {"at": datetime.now(timezone.utc), "id": shift_id},
        )
        await _insert_attendance(
            db_session,
            shift_id=shift_id,
            user_id=user_id,
            duration_minutes=720,
        )
        await db_session.flush()

        await run_end_of_shift_summary(db_session)

        notifs = (
            (
                await db_session.execute(
                    select(NotificationLog).where(
                        NotificationLog.organization_id == org_id,
                        NotificationLog.category == "shift_summary",
                    )
                )
            )
            .scalars()
            .all()
        )
        assert notifs == []

    async def test_preliminary_opt_in_sends_with_banner(
        self,
        db_session: AsyncSession,
    ):
        # Org explicitly opts in to preliminary summaries
        import json

        org_settings = json.dumps(
            {
                "shift_reports": {
                    "member_summary": {
                        "enabled": True,
                        "require_finalized": False,
                    }
                }
            }
        )
        org_id = await _insert_org(db_session, settings_json=org_settings)
        user_id = await _insert_user(db_session, org_id=org_id)
        shift_id, _, _ = await _insert_shift(
            db_session,
            org_id=org_id,
            start_offset_minutes=-13 * 60,
            is_finalized=False,
        )
        await _insert_attendance(
            db_session,
            shift_id=shift_id,
            user_id=user_id,
            duration_minutes=720,
        )
        await db_session.flush()

        await run_end_of_shift_summary(db_session)

        notif = (
            await db_session.execute(
                select(NotificationLog).where(
                    NotificationLog.organization_id == org_id,
                    NotificationLog.recipient_id == user_id,
                    NotificationLog.category == "shift_summary",
                )
            )
        ).scalar_one()
        assert "Preliminary" in (notif.subject or "")
        assert (notif.notification_metadata or {}).get("is_preliminary") is True
        assert "preliminary" in (notif.message or "").lower()

    async def test_summary_idempotent_per_member(
        self,
        db_session: AsyncSession,
    ):
        org_id = await _insert_org(db_session)
        user_id = await _insert_user(db_session, org_id=org_id)
        shift_id, _, _ = await _insert_shift(
            db_session,
            org_id=org_id,
            start_offset_minutes=-13 * 60,
            is_finalized=True,
        )
        await _insert_attendance(
            db_session,
            shift_id=shift_id,
            user_id=user_id,
            duration_minutes=720,
        )
        await db_session.flush()

        await run_end_of_shift_summary(db_session)
        await run_end_of_shift_summary(db_session)

        notifs = (
            (
                await db_session.execute(
                    select(NotificationLog).where(
                        NotificationLog.organization_id == org_id,
                        NotificationLog.recipient_id == user_id,
                        NotificationLog.category == "shift_summary",
                    )
                )
            )
            .scalars()
            .all()
        )
        assert len(notifs) == 1


class TestEndOfShiftSummaryCountsDeliveryByEmail:
    """CRON-31-7: a member is stamped sent only once the email went.

    Email is the channel of record, so a failed email is retried on the next
    run inside the lookback window, even though that repeats the in-app
    notice. Where email cannot go at all, the in-app notice is the delivery.
    """

    async def _summaries(self, db_session, org_id, user_id):
        return (
            (
                await db_session.execute(
                    select(NotificationLog).where(
                        NotificationLog.organization_id == org_id,
                        NotificationLog.recipient_id == user_id,
                        NotificationLog.category == "shift_summary",
                    )
                )
            )
            .scalars()
            .all()
        )

    async def _setup(self, db_session):
        org_id = await _insert_org(db_session)
        user_id = await _insert_user(db_session, org_id=org_id)
        shift_id, _, _ = await _insert_shift(
            db_session,
            org_id=org_id,
            start_offset_minutes=-13 * 60,
            is_finalized=True,
        )
        await _insert_attendance(
            db_session, shift_id=shift_id, user_id=user_id, duration_minutes=720
        )
        await db_session.flush()
        return org_id, user_id

    def _email(self, monkeypatch, send_email):
        from app.services.email_service import EmailService

        monkeypatch.setattr(EmailService, "can_send", property(lambda self: True))
        monkeypatch.setattr(EmailService, "send_email", send_email)

    async def test_a_failed_email_is_retried_on_the_next_run(
        self, db_session: AsyncSession, monkeypatch
    ):
        send = AsyncMock(return_value=(0, 1))
        self._email(monkeypatch, send)
        org_id, user_id = await self._setup(db_session)

        await run_end_of_shift_summary(db_session)
        await run_end_of_shift_summary(db_session)

        assert send.await_count == 2
        assert len(await self._summaries(db_session, org_id, user_id)) == 2

    async def test_a_raising_email_is_retried_too(
        self, db_session: AsyncSession, monkeypatch
    ):
        send = AsyncMock(side_effect=RuntimeError("smtp down"))
        self._email(monkeypatch, send)
        await self._setup(db_session)

        await run_end_of_shift_summary(db_session)
        await run_end_of_shift_summary(db_session)

        assert send.await_count == 2

    async def test_a_sent_email_is_not_sent_again(
        self, db_session: AsyncSession, monkeypatch
    ):
        send = AsyncMock(return_value=(1, 0))
        self._email(monkeypatch, send)
        org_id, user_id = await self._setup(db_session)

        await run_end_of_shift_summary(db_session)
        await run_end_of_shift_summary(db_session)

        assert send.await_count == 1
        assert len(await self._summaries(db_session, org_id, user_id)) == 1


# ── run_end_of_shift_checklist_reminders ─────────────────────────────


class TestEndOfShiftChecklistReminderDedupFlag:
    """CRON2-31-5 excluded inactive users from the assignment query; that
    filter can leave a shift with assignments but zero *active* recipients.
    The dedup flag must only be stamped when a reminder was actually sent,
    or a member added/reactivated later in the window never gets one
    (Codex, PR #1915)."""

    async def _make_eos_template(
        self, db_session, org_id: str, apparatus_id: str | None = None
    ) -> None:
        """An engine end-of-shift checklist, and the engine it belongs to.

        The reminder names what the crew is offered, and the crew is offered a
        type-level checklist only for an apparatus of that type (app review B7
        pass 7, EC2-35). These tests used a type-less checklist on an apparatus
        id that resolves to nothing, which only the old, wider fallback named.
        """
        from app.models.apparatus import EquipmentCheckTemplate
        from app.models.training import BasicApparatus

        if apparatus_id is not None:
            db_session.add(
                BasicApparatus(
                    id=apparatus_id,
                    organization_id=org_id,
                    unit_number="E-1",
                    name="Engine 1",
                    apparatus_type="engine",
                )
            )
        db_session.add(
            EquipmentCheckTemplate(
                id=_uid(),
                organization_id=org_id,
                apparatus_id=None,
                apparatus_type="engine",
                check_timing="end_of_shift",
                name="End of Shift Check",
                is_active=True,
            )
        )
        await db_session.flush()

    async def test_flag_not_set_when_every_assigned_user_is_inactive(
        self,
        db_session: AsyncSession,
    ):
        from app.services.scheduled_tasks import run_end_of_shift_checklist_reminders

        org_id = await _insert_org(db_session)
        inactive_user = await _insert_user(
            db_session, org_id=org_id, status="dropped_voluntary"
        )
        shift_id, _, _ = await _insert_shift(
            db_session,
            org_id=org_id,
            start_offset_minutes=-650,
            duration_minutes=680,  # ends in ~30 minutes
            apparatus_id="apparatus-fixture-1",
        )
        await _insert_assignment(
            db_session, org_id=org_id, shift_id=shift_id, user_id=inactive_user
        )
        await self._make_eos_template(db_session, org_id, "apparatus-fixture-1")
        await db_session.flush()

        await run_end_of_shift_checklist_reminders(db_session)

        notifs = (
            (
                await db_session.execute(
                    select(NotificationLog).where(
                        NotificationLog.organization_id == org_id,
                        NotificationLog.recipient_id == inactive_user,
                    )
                )
            )
            .scalars()
            .all()
        )
        assert notifs == []

        shift = (
            await db_session.execute(select(Shift).where(Shift.id == shift_id))
        ).scalar_one()
        assert not (shift.activities or {}).get("eos_checklist_reminder_sent")

    async def test_a_member_marked_no_show_is_not_reminded(
        self,
        db_session: AsyncSession,
    ):
        """EC2-40: they are not on the truck, so the check is not theirs."""
        from app.services.scheduled_tasks import run_end_of_shift_checklist_reminders

        org_id = await _insert_org(db_session)
        aboard = await _insert_user(db_session, org_id=org_id, first_name="Alice")
        absent = await _insert_user(db_session, org_id=org_id, first_name="Bob")
        shift_id, _, _ = await _insert_shift(
            db_session,
            org_id=org_id,
            start_offset_minutes=-650,
            duration_minutes=680,
            apparatus_id="apparatus-fixture-9",
        )
        for user_id, status in ((aboard, "confirmed"), (absent, "no_show")):
            await _insert_assignment(
                db_session,
                org_id=org_id,
                shift_id=shift_id,
                user_id=user_id,
                status_str=status,
            )
        await self._make_eos_template(db_session, org_id, "apparatus-fixture-9")
        await db_session.flush()

        await run_end_of_shift_checklist_reminders(db_session)

        told = (
            await db_session.execute(
                select(NotificationLog.recipient_id).where(
                    NotificationLog.organization_id == org_id
                )
            )
        ).scalars()
        assert set(told) == {aboard}

    async def test_flag_set_and_reminder_sent_for_active_users(
        self,
        db_session: AsyncSession,
    ):
        from app.services.scheduled_tasks import run_end_of_shift_checklist_reminders

        org_id = await _insert_org(db_session)
        active_user = await _insert_user(db_session, org_id=org_id)
        shift_id, _, _ = await _insert_shift(
            db_session,
            org_id=org_id,
            start_offset_minutes=-650,
            duration_minutes=680,
            apparatus_id="apparatus-fixture-2",
        )
        await _insert_assignment(
            db_session, org_id=org_id, shift_id=shift_id, user_id=active_user
        )
        await self._make_eos_template(db_session, org_id, "apparatus-fixture-2")
        await db_session.flush()

        await run_end_of_shift_checklist_reminders(db_session)

        notifs = (
            (
                await db_session.execute(
                    select(NotificationLog).where(
                        NotificationLog.organization_id == org_id,
                        NotificationLog.recipient_id == active_user,
                    )
                )
            )
            .scalars()
            .all()
        )
        assert len(notifs) == 1
        assert (notifs[0].notification_metadata or {}).get(
            "reminder_type"
        ) == "end_of_shift_checklist"

        shift = (
            await db_session.execute(select(Shift).where(Shift.id == shift_id))
        ).scalar_one()
        assert (shift.activities or {}).get("eos_checklist_reminder_sent") is True

    async def test_a_suspended_crew_member_is_not_asked_for_a_checklist(
        self,
        db_session: AsyncSession,
    ):
        """A department may let a suspended member work a shift, but their
        sign-in is read-only and cannot submit a checklist, so only the
        current member of a mixed crew is reminded (PR #5328 review)."""
        from app.services.scheduled_tasks import run_end_of_shift_checklist_reminders

        settings = {"suspension": {"may_sign_in": True, "may_work_shifts": True}}
        org_id = await _insert_org(db_session, settings_json=json.dumps(settings))
        active_user = await _insert_user(db_session, org_id=org_id)
        suspended = await _insert_user(
            db_session, org_id=org_id, status="suspended", first_name="Sam"
        )
        shift_id, _, _ = await _insert_shift(
            db_session,
            org_id=org_id,
            start_offset_minutes=-650,
            duration_minutes=680,
            apparatus_id="apparatus-fixture-mixed",
        )
        for uid in (active_user, suspended):
            await _insert_assignment(
                db_session, org_id=org_id, shift_id=shift_id, user_id=uid
            )
        await self._make_eos_template(db_session, org_id, "apparatus-fixture-mixed")
        await db_session.flush()

        await run_end_of_shift_checklist_reminders(db_session)

        recipients = set(
            (
                await db_session.execute(
                    select(NotificationLog.recipient_id).where(
                        NotificationLog.organization_id == org_id,
                    )
                )
            ).scalars()
        )
        assert recipients == {active_user}

    async def test_a_saved_draft_still_gets_its_reminder(
        self,
        db_session: AsyncSession,
    ):
        """EC2-18: any check row counted as done, so a crew that saved the
        end-of-shift check part-way was never reminded to finish it — while
        is_check_completed, which the shift screens use, calls a draft still
        outstanding."""
        from app.models.apparatus import EquipmentCheckTemplate
        from app.models.training import BasicApparatus, ShiftEquipmentCheck
        from app.services.scheduled_tasks import run_end_of_shift_checklist_reminders

        org_id = await _insert_org(db_session)
        active_user = await _insert_user(db_session, org_id=org_id)
        shift_id, _, _ = await _insert_shift(
            db_session,
            org_id=org_id,
            start_offset_minutes=-650,
            duration_minutes=680,
            apparatus_id="apparatus-fixture-3",
        )
        await _insert_assignment(
            db_session, org_id=org_id, shift_id=shift_id, user_id=active_user
        )
        template_id = _uid()
        # A typed checklist on a typed engine: see _make_eos_template.
        db_session.add(
            BasicApparatus(
                id="apparatus-fixture-3",
                organization_id=org_id,
                unit_number="E-3",
                name="Engine 3",
                apparatus_type="engine",
            )
        )
        db_session.add(
            EquipmentCheckTemplate(
                id=template_id,
                organization_id=org_id,
                apparatus_id=None,
                apparatus_type="engine",
                check_timing="end_of_shift",
                name="End of Shift Check",
                is_active=True,
            )
        )
        db_session.add(
            ShiftEquipmentCheck(
                id=_uid(),
                organization_id=org_id,
                shift_id=shift_id,
                template_id=template_id,
                check_timing="end_of_shift",
                overall_status="incomplete",
            )
        )
        await db_session.flush()

        await run_end_of_shift_checklist_reminders(db_session)

        notifs = (
            (
                await db_session.execute(
                    select(NotificationLog).where(
                        NotificationLog.organization_id == org_id,
                        NotificationLog.recipient_id == active_user,
                    )
                )
            )
            .scalars()
            .all()
        )
        assert len(notifs) == 1


# ── _maybe_alert_training_officers ───────────────────────────────────


class TestLowRatingTrainingOfficerAlert:
    """Verifies fix #3 + the underlying alert path."""

    @staticmethod
    async def _setup_org_with_training_officer(
        db: AsyncSession,
        *,
        org_settings_json: str | None = None,
    ) -> tuple[str, str, str, str]:
        """Returns (org_id, officer_id, trainee_id, t_officer_id)."""
        if org_settings_json is None:
            org_id = await _insert_org(db)
        else:
            org_id = await _insert_org(db, settings_json=org_settings_json)
        officer_id = await _insert_user(db, org_id=org_id, first_name="Mike")
        trainee_id = await _insert_user(db, org_id=org_id, first_name="Probie")
        t_officer_id = await _insert_user(db, org_id=org_id, first_name="Trainer")

        position_id = _uid()
        await db.execute(
            text(
                "INSERT INTO positions "
                "(id, organization_id, name, slug, permissions) "
                "VALUES (:id, :org, :name, :slug, '[]')"
            ),
            {
                "id": position_id,
                "org": org_id,
                "name": "Training Officer",
                "slug": ROLE_TRAINING_OFFICER,
            },
        )
        await db.execute(
            text(
                "INSERT INTO user_positions (user_id, position_id) "
                "VALUES (:uid, :pid)"
            ),
            {"uid": t_officer_id, "pid": position_id},
        )
        await db.flush()
        return org_id, officer_id, trainee_id, t_officer_id

    async def test_low_rating_alerts_training_officer(
        self,
        db_session: AsyncSession,
    ):
        (
            org_id,
            officer_id,
            trainee_id,
            t_officer_id,
        ) = await self._setup_org_with_training_officer(db_session)

        svc = ShiftCompletionService(db_session)
        await svc.create_report(
            organization_id=uuid.UUID(org_id),
            officer_id=uuid.UUID(officer_id),
            trainee_id=trainee_id,
            shift_date=date.today(),
            hours_on_shift=12.0,
            performance_rating=2,
            review_status="approved",
        )

        notifs = (
            (
                await db_session.execute(
                    select(NotificationLog).where(
                        NotificationLog.organization_id == org_id,
                        NotificationLog.recipient_id == t_officer_id,
                    )
                )
            )
            .scalars()
            .all()
        )
        followup = [n for n in notifs if "follow-up" in (n.subject or "").lower()]
        assert len(followup) == 1
        assert (followup[0].notification_metadata or {}).get("low_rating") is True

    async def test_high_rating_no_improvement_does_not_alert(
        self,
        db_session: AsyncSession,
    ):
        (
            org_id,
            officer_id,
            trainee_id,
            t_officer_id,
        ) = await self._setup_org_with_training_officer(db_session)

        svc = ShiftCompletionService(db_session)
        await svc.create_report(
            organization_id=uuid.UUID(org_id),
            officer_id=uuid.UUID(officer_id),
            trainee_id=trainee_id,
            shift_date=date.today(),
            hours_on_shift=12.0,
            performance_rating=5,
            review_status="approved",
        )

        notifs = (
            (
                await db_session.execute(
                    select(NotificationLog).where(
                        NotificationLog.organization_id == org_id,
                        NotificationLog.recipient_id == t_officer_id,
                    )
                )
            )
            .scalars()
            .all()
        )
        followup = [n for n in notifs if "follow-up" in (n.subject or "").lower()]
        assert followup == []

    async def test_areas_for_improvement_alone_triggers_alert(
        self,
        db_session: AsyncSession,
    ):
        (
            org_id,
            officer_id,
            trainee_id,
            t_officer_id,
        ) = await self._setup_org_with_training_officer(db_session)

        svc = ShiftCompletionService(db_session)
        await svc.create_report(
            organization_id=uuid.UUID(org_id),
            officer_id=uuid.UUID(officer_id),
            trainee_id=trainee_id,
            shift_date=date.today(),
            hours_on_shift=12.0,
            performance_rating=4,
            areas_for_improvement="Needs more radio practice",
            review_status="approved",
        )

        notifs = (
            (
                await db_session.execute(
                    select(NotificationLog).where(
                        NotificationLog.organization_id == org_id,
                        NotificationLog.recipient_id == t_officer_id,
                    )
                )
            )
            .scalars()
            .all()
        )
        followup = [n for n in notifs if "follow-up" in (n.subject or "").lower()]
        assert len(followup) == 1

    async def test_configurable_threshold_raises_trigger_bar(
        self,
        db_session: AsyncSession,
    ):
        # Org configures threshold of 4 — a 3-rating now alerts
        import json

        settings_json = json.dumps(
            {"shift_reports": {"follow_up": {"low_rating_threshold": 4}}}
        )
        (
            org_id,
            officer_id,
            trainee_id,
            t_officer_id,
        ) = await self._setup_org_with_training_officer(
            db_session, org_settings_json=settings_json
        )

        svc = ShiftCompletionService(db_session)
        await svc.create_report(
            organization_id=uuid.UUID(org_id),
            officer_id=uuid.UUID(officer_id),
            trainee_id=trainee_id,
            shift_date=date.today(),
            hours_on_shift=12.0,
            performance_rating=3,
            review_status="approved",
        )

        followup = [
            n
            for n in (
                (
                    await db_session.execute(
                        select(NotificationLog).where(
                            NotificationLog.organization_id == org_id,
                            NotificationLog.recipient_id == t_officer_id,
                        )
                    )
                )
                .scalars()
                .all()
            )
            if "follow-up" in (n.subject or "").lower()
        ]
        assert len(followup) == 1

    async def test_threshold_zero_disables_low_rating_trigger(
        self,
        db_session: AsyncSession,
    ):
        import json

        settings_json = json.dumps(
            {"shift_reports": {"follow_up": {"low_rating_threshold": 0}}}
        )
        (
            org_id,
            officer_id,
            trainee_id,
            t_officer_id,
        ) = await self._setup_org_with_training_officer(
            db_session, org_settings_json=settings_json
        )

        svc = ShiftCompletionService(db_session)
        await svc.create_report(
            organization_id=uuid.UUID(org_id),
            officer_id=uuid.UUID(officer_id),
            trainee_id=trainee_id,
            shift_date=date.today(),
            hours_on_shift=12.0,
            performance_rating=1,
            review_status="approved",
        )

        followup = [
            n
            for n in (
                (
                    await db_session.execute(
                        select(NotificationLog).where(
                            NotificationLog.organization_id == org_id,
                            NotificationLog.recipient_id == t_officer_id,
                        )
                    )
                )
                .scalars()
                .all()
            )
            if "follow-up" in (n.subject or "").lower()
        ]
        # rating=1 with threshold=0 disables the rating trigger and
        # there's no improvement text, so no alert should fire.
        assert followup == []

    async def test_filing_officer_excluded_from_self_alert(
        self,
        db_session: AsyncSession,
    ):
        """If the officer who filed the report ALSO holds the training
        officer role, they shouldn't get an alert about their own
        report."""
        org_id = await _insert_org(db_session)
        officer_id = await _insert_user(db_session, org_id=org_id, first_name="Mike")
        trainee_id = await _insert_user(db_session, org_id=org_id, first_name="Probie")
        position_id = _uid()
        await db_session.execute(
            text(
                "INSERT INTO positions "
                "(id, organization_id, name, slug, permissions) "
                "VALUES (:id, :org, :name, :slug, '[]')"
            ),
            {
                "id": position_id,
                "org": org_id,
                "name": "Training Officer",
                "slug": ROLE_TRAINING_OFFICER,
            },
        )
        await db_session.execute(
            text(
                "INSERT INTO user_positions (user_id, position_id) "
                "VALUES (:uid, :pid)"
            ),
            {"uid": officer_id, "pid": position_id},
        )
        await db_session.flush()

        svc = ShiftCompletionService(db_session)
        await svc.create_report(
            organization_id=uuid.UUID(org_id),
            officer_id=uuid.UUID(officer_id),
            trainee_id=trainee_id,
            shift_date=date.today(),
            hours_on_shift=12.0,
            performance_rating=1,
            review_status="approved",
        )

        followup = [
            n
            for n in (
                (
                    await db_session.execute(
                        select(NotificationLog).where(
                            NotificationLog.organization_id == org_id,
                            NotificationLog.recipient_id == officer_id,
                        )
                    )
                )
                .scalars()
                .all()
            )
            if "follow-up" in (n.subject or "").lower()
        ]
        assert followup == []


# ── run_trainee_report_escalation ───────────────────────────────────


class TestTraineeReportEscalation:
    """Verifies the daily escalation skips fresh reports, fires for
    overdue ones, and rate-limits via review_history."""

    async def test_fresh_report_not_escalated(
        self,
        db_session: AsyncSession,
    ):
        org_id = await _insert_org(db_session)
        officer_id = await _insert_user(db_session, org_id=org_id)
        trainee_id = await _insert_user(db_session, org_id=org_id)

        svc = ShiftCompletionService(db_session)
        await svc.create_report(
            organization_id=uuid.UUID(org_id),
            officer_id=uuid.UUID(officer_id),
            trainee_id=trainee_id,
            shift_date=date.today(),
            hours_on_shift=12.0,
            review_status="approved",
        )

        await run_trainee_report_escalation(db_session)

        notifs = (
            (
                await db_session.execute(
                    select(NotificationLog).where(
                        NotificationLog.organization_id == org_id,
                        NotificationLog.category == "shift_report_followup",
                    )
                )
            )
            .scalars()
            .all()
        )
        assert notifs == []

    async def test_overdue_unack_report_escalates_and_caps(
        self,
        db_session: AsyncSession,
    ):
        org_id = await _insert_org(db_session)
        officer_id = await _insert_user(db_session, org_id=org_id)
        trainee_id = await _insert_user(db_session, org_id=org_id)

        svc = ShiftCompletionService(db_session)
        report = await svc.create_report(
            organization_id=uuid.UUID(org_id),
            officer_id=uuid.UUID(officer_id),
            trainee_id=trainee_id,
            shift_date=date.today() - timedelta(days=10),
            hours_on_shift=12.0,
            review_status="approved",
        )
        # Backdate created_at to land before the 7-day cutoff
        await db_session.execute(
            text(
                "UPDATE shift_completion_reports " "SET created_at = :ts WHERE id = :id"
            ),
            {
                "ts": datetime.now(timezone.utc) - timedelta(days=10),
                "id": report.id,
            },
        )
        await db_session.flush()

        # Three runs should each add one reminder, then stop
        for _ in range(5):
            await run_trainee_report_escalation(db_session)

        trainee_notifs = (
            (
                await db_session.execute(
                    select(NotificationLog).where(
                        NotificationLog.organization_id == org_id,
                        NotificationLog.recipient_id == trainee_id,
                        NotificationLog.category == "shift_report_followup",
                    )
                )
            )
            .scalars()
            .all()
        )
        assert len(trainee_notifs) == 3

        refreshed = (
            await db_session.execute(
                select(ShiftCompletionReport).where(
                    ShiftCompletionReport.id == report.id
                )
            )
        ).scalar_one()
        ack_entries = [
            e
            for e in (refreshed.review_history or [])
            if e.get("status") == "ack_reminder"
        ]
        assert len(ack_entries) == 3

    async def test_acknowledged_report_not_escalated(
        self,
        db_session: AsyncSession,
    ):
        org_id = await _insert_org(db_session)
        officer_id = await _insert_user(db_session, org_id=org_id)
        trainee_id = await _insert_user(db_session, org_id=org_id)

        svc = ShiftCompletionService(db_session)
        report = await svc.create_report(
            organization_id=uuid.UUID(org_id),
            officer_id=uuid.UUID(officer_id),
            trainee_id=trainee_id,
            shift_date=date.today() - timedelta(days=10),
            hours_on_shift=12.0,
            review_status="approved",
        )
        await db_session.execute(
            text(
                "UPDATE shift_completion_reports "
                "SET created_at = :ts, trainee_acknowledged = 1 "
                "WHERE id = :id"
            ),
            {
                "ts": datetime.now(timezone.utc) - timedelta(days=10),
                "id": report.id,
            },
        )
        await db_session.flush()

        await run_trainee_report_escalation(db_session)

        notifs = (
            (
                await db_session.execute(
                    select(NotificationLog).where(
                        NotificationLog.organization_id == org_id,
                        NotificationLog.category == "shift_report_followup",
                    )
                )
            )
            .scalars()
            .all()
        )
        assert notifs == []


# ── Misc: shift.activities flag is stored, not lost ─────────────────


class TestActivitiesFlagPersistence:
    """Smoke test that confirms the JSON column writes survive — guards
    against the pitfall #12 mutation issue."""

    async def test_start_reminder_flag_persisted(
        self,
        db_session: AsyncSession,
    ):
        org_id = await _insert_org(db_session)
        user_id = await _insert_user(db_session, org_id=org_id)
        shift_id, _, _ = await _insert_shift(
            db_session,
            org_id=org_id,
            start_offset_minutes=30,
        )
        await _insert_assignment(
            db_session,
            org_id=org_id,
            shift_id=shift_id,
            user_id=user_id,
        )
        await db_session.flush()

        await run_shift_reminders(db_session)

        refreshed = (
            await db_session.execute(select(Shift).where(Shift.id == shift_id))
        ).scalar_one()
        assert (refreshed.activities or {}).get("start_reminder_sent") is True


class TestShiftReminderSubject:
    """The pre-shift reminder must not present itself as a shift report.

    The department has a genuinely separate shift-reports feature, with its
    own notifications ("Shift report flagged for revision") pointing at
    ``/scheduling?tab=shift-reports``. This notification is the briefing sent
    inside the lookahead window before a shift starts, and it points at
    check-in — a member who reads its subject as a request to file a report
    goes to the wrong screen and thinks they owe paperwork.
    """

    async def test_reminder_is_titled_a_reminder_not_a_report(
        self,
        db_session: AsyncSession,
    ):
        org_id = await _insert_org(db_session)
        user_id = await _insert_user(db_session, org_id=org_id, first_name="Dana")
        shift_id, _, _ = await _insert_shift(
            db_session,
            org_id=org_id,
            start_offset_minutes=30,
        )
        await _insert_assignment(
            db_session,
            org_id=org_id,
            shift_id=shift_id,
            user_id=user_id,
        )
        await db_session.flush()

        await run_shift_reminders(db_session)

        notif = (
            (
                await db_session.execute(
                    select(NotificationLog).where(
                        NotificationLog.organization_id == org_id,
                        NotificationLog.category == "shift_reminder",
                    )
                )
            )
            .scalars()
            .first()
        )
        assert notif is not None
        assert notif.subject.startswith("Shift Reminder")
        assert "Shift Report" not in notif.subject
        # The destination is check-in, which is what makes "report" misleading.
        assert "/scheduling/checkin" in (notif.action_url or "")


class TestEndOfShiftSummaryCallTypeLabels:
    """A call type is stored as a permanent slug so it can be renamed without
    orphaning last year's calls. The summary a member reads is one of the
    places that has to turn it back into the department's own words."""

    @staticmethod
    def _settings(call_types: list[dict]) -> str:
        return json.dumps(
            {
                "scheduling": {
                    "call_tracking": {"mode": "count_only", "call_types": call_types}
                }
            }
        )

    async def _run(
        self,
        db_session: AsyncSession,
        call_types: list[dict],
        types_after: list[dict] | None = None,
        type_counts: dict[str, int] | None = None,
    ) -> dict:
        """Record two mutual-aid calls (or ``type_counts``), optionally rewrite
        the type list the way an admin would afterwards, then send the
        summary."""
        type_counts = type_counts or {"mutual_aid": 2}
        total_calls = sum(type_counts.values())
        org_id = await _insert_org(db_session, settings_json=self._settings(call_types))
        user_id = await _insert_user(db_session, org_id=org_id)
        shift_id, _, _ = await _insert_shift(
            db_session,
            org_id=org_id,
            start_offset_minutes=-13 * 60,
            is_finalized=True,
        )
        await _insert_attendance(
            db_session,
            shift_id=shift_id,
            user_id=user_id,
            duration_minutes=720,
            call_count=total_calls,
        )
        await db_session.flush()

        shift = (
            await db_session.execute(select(Shift).where(Shift.id == shift_id))
        ).scalar_one()
        _, err = await CallTrackingService(db_session).record_shift_calls(
            shift, org_id, total_calls=total_calls, type_counts=type_counts
        )
        assert err is None
        await db_session.flush()

        if types_after is not None:
            await db_session.execute(
                text("UPDATE organizations SET settings = :s WHERE id = :id"),
                {"s": self._settings(types_after), "id": org_id},
            )
            await db_session.flush()

        await run_end_of_shift_summary(db_session)

        notif = (
            (
                await db_session.execute(
                    select(NotificationLog).where(
                        NotificationLog.organization_id == org_id,
                        NotificationLog.recipient_id == user_id,
                        NotificationLog.category == "shift_summary",
                    )
                )
            )
            .scalars()
            .one()
        )
        return {
            "metadata": notif.notification_metadata or {},
            "message": notif.message or "",
        }

    async def test_the_department_s_label_reaches_the_member(
        self, db_session: AsyncSession
    ):
        out = await self._run(
            db_session, [{"slug": "mutual_aid", "label": "Mutual Aid"}]
        )
        assert out["metadata"].get("call_types") == ["Mutual Aid", "Mutual Aid"]
        assert "Mutual Aid" in out["message"]
        assert "mutual_aid" not in out["message"]

    async def test_a_retired_type_is_still_named(self, db_session: AsyncSession):
        """The shift ran before the type was retired. Dropping retired entries
        from the label map would put the raw slug in the member's inbox."""
        out = await self._run(
            db_session,
            [{"slug": "mutual_aid", "label": "Mutual Aid", "active": False}],
        )
        assert out["metadata"].get("call_types") == ["Mutual Aid", "Mutual Aid"]

    async def test_an_unknown_slug_falls_back_to_itself(self, db_session: AsyncSession):
        """A type deleted outright has no label left. Showing the stored value
        is worse than a label and far better than an empty field — which is
        the other thing a `[slug]` lookup could have produced."""
        out = await self._run(
            db_session,
            [{"slug": "mutual_aid", "label": "Mutual Aid"}],
            types_after=[{"slug": "fire", "label": "Fire"}],
        )
        assert out["metadata"].get("call_types") == ["mutual_aid", "mutual_aid"]

    async def test_repeated_types_are_rolled_up_with_a_count(
        self, db_session: AsyncSession, monkeypatch
    ):
        """Ten EMS runs read as "10 EMS", not the word EMS ten times — in the
        bell, the HTML email and the plain-text email alike. The metadata
        keeps one entry per call for anything that counts them."""
        from app.services.email_service import EmailService

        send = AsyncMock(return_value=(1, 0))
        monkeypatch.setattr(EmailService, "can_send", property(lambda self: True))
        monkeypatch.setattr(EmailService, "send_email", send)

        out = await self._run(
            db_session,
            [
                {"slug": "ems", "label": "EMS"},
                {"slug": "fire", "label": "Fire"},
            ],
            type_counts={"ems": 10, "fire": 2},
        )

        assert out["metadata"].get("call_types") == ["EMS"] * 10 + ["Fire"] * 2
        assert "Call types: 10 EMS, 2 Fire" in out["message"]

        send.assert_awaited_once()
        html_body = send.await_args.kwargs["html_body"]
        text_body = send.await_args.kwargs["text_body"]
        assert html_body.count(">EMS<") == 1
        assert html_body.count(">Fire<") == 1
        assert html_body.index("<strong>10</strong>") < html_body.index(">EMS<")
        assert html_body.index("<strong>2</strong>") < html_body.index(">Fire<")
        assert "<li>" not in html_body
        assert "Call types: 10 EMS, 2 Fire\n" in text_body


# ── run_post_shift_validation ─────────────────────────────────────────


class TestPostShiftValidationTemplate:
    """The officer's "validate attendance" prompt is the Post-Shift
    Validation template, and stops when the department switches it off."""

    @staticmethod
    async def _ended_shift(db: AsyncSession, org_id: str, officer_id: str) -> str:
        # Ended an hour ago, inside the default two-hour window.
        shift_id, _, _ = await _insert_shift(
            db, org_id=org_id, start_offset_minutes=-180, duration_minutes=120
        )
        await db.execute(
            text(
                "UPDATE shifts SET shift_officer_id = :officer, platoon = 'B' "
                "WHERE id = :id"
            ),
            {"officer": officer_id, "id": shift_id},
        )
        return shift_id

    @staticmethod
    async def _run(db: AsyncSession):
        from unittest.mock import patch

        from app.services.email_service import EmailService
        from app.services.scheduled_tasks import run_post_shift_validation

        send = AsyncMock(return_value=(1, 0))
        with patch.object(EmailService, "send_email", send):
            await run_post_shift_validation(db)
        return send

    async def test_the_prompt_is_the_template(self, db_session: AsyncSession):
        org_id = await _insert_org(db_session)
        officer = await _insert_user(db_session, org_id=org_id, first_name="Olga")
        await self._ended_shift(db_session, org_id, officer)
        await db_session.flush()

        send = await self._run(db_session)

        message = send.await_args.kwargs
        assert message["subject"].startswith("Shift Validation Needed: B — ")
        assert "Hello Olga" in message["html_body"]
        assert "Validate Shift" in message["html_body"]
        assert message["template_type"] == "post_shift_validation"

    async def test_a_switched_off_template_keeps_only_the_bell(
        self, db_session: AsyncSession
    ):
        from app.models.email_template import EmailTemplate, EmailTemplateType

        org_id = await _insert_org(db_session)
        officer = await _insert_user(db_session, org_id=org_id)
        await self._ended_shift(db_session, org_id, officer)
        db_session.add(
            EmailTemplate(
                organization_id=org_id,
                template_type=EmailTemplateType.POST_SHIFT_VALIDATION,
                name="Post-Shift Validation",
                subject="s",
                html_body="<p>b</p>",
                is_active=False,
            )
        )
        await db_session.flush()

        send = await self._run(db_session)

        send.assert_not_awaited()
        notifs = (
            (
                await db_session.execute(
                    select(NotificationLog).where(
                        NotificationLog.organization_id == org_id,
                        NotificationLog.category == "shift_validation",
                    )
                )
            )
            .scalars()
            .all()
        )
        assert [n.recipient_id for n in notifs] == [officer]


class TestPostShiftValidationCountsTraineeReports:
    """The prompt counts the reports close-out will ask for, and no others.

    SCH2-97. Close-out asks for a report on each member in a training seat
    (``SchedulingService.missing_trainee_reports``). The prompt counted every
    crew member the officer had not written about, so an officer with four
    firefighters and no trainee was told four reports were still needed.
    """

    @staticmethod
    async def _prompt(db: AsyncSession, org_id: str) -> str:
        await TestPostShiftValidationTemplate._run(db)
        notif = (
            await db.execute(
                select(NotificationLog).where(
                    NotificationLog.organization_id == org_id,
                    NotificationLog.category == "shift_validation",
                )
            )
        ).scalar_one()
        return str(notif.message)

    async def test_a_crew_with_no_trainee_needs_no_reports(
        self, db_session: AsyncSession
    ):
        org_id = await _insert_org(db_session)
        officer = await _insert_user(db_session, org_id=org_id)
        shift_id = await TestPostShiftValidationTemplate._ended_shift(
            db_session, org_id, officer
        )
        for _ in range(2):
            member = await _insert_user(db_session, org_id=org_id)
            await _insert_assignment(
                db_session, org_id=org_id, shift_id=shift_id, user_id=member
            )
        await db_session.flush()

        assert "still needed" not in await self._prompt(db_session, org_id)

    async def test_only_a_member_in_a_training_seat_is_counted(
        self, db_session: AsyncSession
    ):
        org_id = await _insert_org(db_session)
        officer = await _insert_user(db_session, org_id=org_id)
        shift_id = await TestPostShiftValidationTemplate._ended_shift(
            db_session, org_id, officer
        )
        member = await _insert_user(db_session, org_id=org_id)
        await _insert_assignment(
            db_session, org_id=org_id, shift_id=shift_id, user_id=member
        )
        trainee = await _insert_user(db_session, org_id=org_id)
        trainee_seat = await _insert_assignment(
            db_session, org_id=org_id, shift_id=shift_id, user_id=trainee
        )
        await db_session.execute(
            text("UPDATE shift_assignments SET is_training = 1 WHERE id = :id"),
            {"id": trainee_seat},
        )
        await db_session.flush()

        message = await self._prompt(db_session, org_id)

        assert " 1 shift completion report still needed." in message


class TestPostShiftValidationTreatsADraftCheckAsOutstanding:
    """A saved draft of an end-of-shift checklist has not been done.

    SCH2-98. ``EquipmentCheckService.is_check_completed`` says a draft is
    still outstanding, and the crew's own end-of-shift reminder follows it.
    The officer's prompt counted any check row, so a checklist somebody had
    opened and saved unfinished was left off the list of outstanding ones.
    """

    async def test_a_draft_is_named_as_outstanding(self, db_session: AsyncSession):
        from app.models.apparatus import EquipmentCheckTemplate
        from app.models.training import ShiftEquipmentCheck

        org_id = await _insert_org(db_session)
        officer = await _insert_user(db_session, org_id=org_id)
        shift_id, _, _ = await _insert_shift(
            db_session,
            org_id=org_id,
            start_offset_minutes=-180,
            duration_minutes=120,
            apparatus_id="apparatus-fixture-draft",
        )
        await db_session.execute(
            text("UPDATE shifts SET shift_officer_id = :officer WHERE id = :id"),
            {"officer": officer, "id": shift_id},
        )
        await TestEndOfShiftChecklistReminderDedupFlag()._make_eos_template(
            db_session, org_id, "apparatus-fixture-draft"
        )
        await db_session.flush()
        template_id = (
            await db_session.execute(
                select(EquipmentCheckTemplate.id).where(
                    EquipmentCheckTemplate.organization_id == org_id
                )
            )
        ).scalar_one()
        db_session.add(
            ShiftEquipmentCheck(
                id=_uid(),
                organization_id=org_id,
                shift_id=shift_id,
                template_id=template_id,
                checked_by=officer,
                check_timing="end_of_shift",
                check_context="shift_based",
                overall_status="incomplete",
                total_items=1,
                completed_items=0,
            )
        )
        await db_session.flush()

        await TestPostShiftValidationTemplate._run(db_session)

        notif = (
            await db_session.execute(
                select(NotificationLog).where(
                    NotificationLog.organization_id == org_id,
                    NotificationLog.category == "shift_validation",
                )
            )
        ).scalar_one()
        assert (
            "Outstanding end-of-shift checklists: End of Shift Check." in notif.message
        )
