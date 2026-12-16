"""
The start-of-shift reminder's apparatus line and its per-shift dedup stamp.

``shifts.apparatus_id`` is polymorphic (see ``app/utils/apparatus_ref.py``): it
holds a full ``Apparatus`` id for a department on the Apparatus module and a
``BasicApparatus`` id for one that only completed onboarding. The reminder read
the basic table alone, with no organization filter, so a department on the full
module never saw an apparatus line, and an id naming another department's
basic apparatus printed that department's unit.

The stamp half is pitfall #36: the reminder is send-then-stamp, and stamps were
committed once per organization, so one shift that failed rolled back the stamps
of the shifts whose emails had already gone out — and the next run sent them
again.
"""

import json
import uuid
from typing import Any
from unittest.mock import AsyncMock, patch

import pytest
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession

import app.services.scheduled_tasks as st
from app.models.apparatus import Apparatus, ApparatusStatus, ApparatusType
from app.models.notification import NotificationLog
from app.models.training import BasicApparatus, Shift
from app.services.email_service import EmailService
from app.services.scheduled_tasks import run_end_of_shift_summary, run_shift_reminders
from tests.test_shift_scheduled_tasks import (
    _insert_assignment,
    _insert_attendance,
    _insert_org,
    _insert_shift,
    _insert_user,
)

pytestmark = [pytest.mark.integration]


async def _reminders_for(db: AsyncSession, org_id: str) -> list[NotificationLog]:
    rows = await db.execute(
        select(NotificationLog).where(
            NotificationLog.organization_id == org_id,
            NotificationLog.category == "shift_reminder",
        )
    )
    return list(rows.scalars().all())


async def _crewed_shift(db: AsyncSession, org_id: str, apparatus_id: str) -> str:
    user_id = await _insert_user(db, org_id=org_id)
    shift_id, _, _ = await _insert_shift(
        db, org_id=org_id, start_offset_minutes=30, apparatus_id=apparatus_id
    )
    await _insert_assignment(db, org_id=org_id, shift_id=shift_id, user_id=user_id)
    await db.flush()
    return shift_id


async def _full_engine(db: AsyncSession, org_id: str) -> Apparatus:
    suffix = uuid.uuid4().hex[:8]
    unit_type = ApparatusType(
        id=str(uuid.uuid4()), organization_id=org_id, name="Engine", code=suffix
    )
    status = ApparatusStatus(
        id=str(uuid.uuid4()), organization_id=org_id, name="In", code=suffix
    )
    db.add_all([unit_type, status])
    await db.flush()
    engine = Apparatus(
        id=str(uuid.uuid4()),
        organization_id=org_id,
        unit_number="E7",
        name="Engine Seven",
        apparatus_type_id=unit_type.id,
        status_id=status.id,
    )
    db.add(engine)
    await db.flush()
    return engine


async def _their_ladder(db: AsyncSession) -> BasicApparatus:
    theirs = await _insert_org(db)
    their_unit = BasicApparatus(
        id=str(uuid.uuid4()),
        organization_id=theirs,
        unit_number="L9",
        name="Their Ladder",
        apparatus_type="ladder",
    )
    db.add(their_unit)
    await db.flush()
    return their_unit


class TestShiftReminderApparatusLine:
    async def test_names_a_full_apparatus_module_unit(self, db_session: AsyncSession):
        org_id = await _insert_org(db_session)
        engine = await _full_engine(db_session, org_id)
        await _crewed_shift(db_session, org_id, engine.id)

        await run_shift_reminders(db_session)

        (reminder,) = await _reminders_for(db_session, org_id)
        assert reminder.notification_metadata["apparatus_name"] == ("E7 — Engine Seven")
        assert "Apparatus: E7 — Engine Seven" in reminder.message

    async def test_still_names_an_in_org_basic_apparatus(
        self, db_session: AsyncSession
    ):
        org_id = await _insert_org(db_session)
        basic = BasicApparatus(
            id=str(uuid.uuid4()),
            organization_id=org_id,
            unit_number="M2",
            name="Medic Two",
            apparatus_type="ambulance",
        )
        db_session.add(basic)
        await db_session.flush()
        await _crewed_shift(db_session, org_id, basic.id)

        await run_shift_reminders(db_session)

        (reminder,) = await _reminders_for(db_session, org_id)
        assert reminder.notification_metadata["apparatus_name"] == ("M2 — Medic Two")

    async def test_does_not_name_another_departments_apparatus(
        self, db_session: AsyncSession
    ):
        ours = await _insert_org(db_session)
        their_unit = await _their_ladder(db_session)
        await _crewed_shift(db_session, ours, their_unit.id)

        await run_shift_reminders(db_session)

        (reminder,) = await _reminders_for(db_session, ours)
        assert reminder.notification_metadata["apparatus_name"] is None
        assert "Their Ladder" not in reminder.message


class TestEndOfShiftSummaryApparatusLine:
    """The member summary resolved its apparatus line the same way."""

    async def _summary_apparatus(
        self, db: AsyncSession, org_id: str, apparatus_id: str
    ) -> Any:
        user_id = await _insert_user(db, org_id=org_id)
        shift_id, _, _ = await _insert_shift(
            db,
            org_id=org_id,
            start_offset_minutes=-13 * 60,
            is_finalized=True,
            apparatus_id=apparatus_id,
        )
        await _insert_attendance(db, shift_id=shift_id, user_id=user_id)
        await db.flush()

        await run_end_of_shift_summary(db)

        (summary,) = (
            (
                await db.execute(
                    select(NotificationLog).where(
                        NotificationLog.organization_id == org_id,
                        NotificationLog.category == "shift_summary",
                    )
                )
            )
            .scalars()
            .all()
        )
        return summary.notification_metadata.get("apparatus_name")

    async def test_names_a_full_apparatus_module_unit(self, db_session: AsyncSession):
        org_id = await _insert_org(db_session)
        engine = await _full_engine(db_session, org_id)

        name = await self._summary_apparatus(db_session, org_id, engine.id)

        assert name == "E7 \u2014 Engine Seven"

    async def test_does_not_name_another_departments_apparatus(
        self, db_session: AsyncSession
    ):
        ours = await _insert_org(db_session)
        their_unit = await _their_ladder(db_session)

        name = await self._summary_apparatus(db_session, ours, their_unit.id)

        assert name is None


class TestShiftReminderStampIsPerShift:
    async def test_a_failing_shift_does_not_resend_another_shifts_reminder(
        self, db_session: AsyncSession, monkeypatch
    ):
        org_id = await _insert_org(db_session)
        sent_user = await _insert_user(db_session, org_id=org_id, first_name="Sent")
        failing_user = await _insert_user(db_session, org_id=org_id, first_name="Fail")
        sent_shift, _, _ = await _insert_shift(
            db_session, org_id=org_id, start_offset_minutes=30
        )
        failing_shift, _, _ = await _insert_shift(
            db_session, org_id=org_id, start_offset_minutes=40
        )
        await _insert_assignment(
            db_session,
            org_id=org_id,
            shift_id=sent_shift,
            user_id=sent_user,
            position="firefighter",
        )
        await _insert_assignment(
            db_session,
            org_id=org_id,
            shift_id=failing_shift,
            user_id=failing_user,
            position="driver",
        )
        # Released as a savepoint by the fixture, so the runner's rollback
        # cannot take the setup rows with it.
        await db_session.commit()

        async def no_persist(*_a: Any, **_kw: Any) -> bool:
            return True

        monkeypatch.setattr(st, "persist_task_error_log", no_persist)

        real_label = st.position_label

        # Stands in for any failure while one shift's reminder is being built:
        # it raises for the second shift's seat only, every run.
        def label(value: str, labels: Any) -> str:
            if value == "driver":
                raise RuntimeError("simulated failure")
            return real_label(value, labels)

        monkeypatch.setattr(st, "position_label", label)

        sent_email = (
            await db_session.execute(
                select(st.User.email).where(st.User.id == sent_user)
            )
        ).scalar_one()

        send = AsyncMock(return_value=(1, 0))
        with patch.object(EmailService, "send_email", send):
            await run_shift_reminders(db_session)
            await run_shift_reminders(db_session)

        emails_to_sent_user = [
            c for c in send.await_args_list if c.kwargs["to_emails"] == [sent_email]
        ]
        assert len(emails_to_sent_user) == 1

        stamped = (
            await db_session.execute(select(Shift).where(Shift.id == sent_shift))
        ).scalar_one()
        await db_session.refresh(stamped)
        assert (stamped.activities or {}).get("start_reminder_sent") is True
        failed = (
            await db_session.execute(select(Shift).where(Shift.id == failing_shift))
        ).scalar_one()
        await db_session.refresh(failed)
        assert not (failed.activities or {}).get("start_reminder_sent")


class TestShiftReminderCopy:
    """The copied address gets one roster for the shift, not every member's mail.

    SCH2-99, owner decision 2026-12-16: "the CC gets one separate summary of
    the shift and its roster per shift; members' reminders carry no CC." The
    department's ``cc_emails`` used to ride on every crew member's reminder,
    so a copied chief received one email per member for each shift.
    """

    async def test_the_copy_is_one_roster_and_members_carry_no_cc(
        self, db_session: AsyncSession
    ):
        org_id = await _insert_org(db_session)
        await db_session.execute(
            text("UPDATE organizations SET settings = :settings WHERE id = :id"),
            {
                "id": org_id,
                "settings": json.dumps(
                    {"shift_reminders": {"cc_emails": ["chief@example.org"]}}
                ),
            },
        )
        shift_id, _, _ = await _insert_shift(
            db_session, org_id=org_id, start_offset_minutes=30
        )
        crew = []
        for _ in range(3):
            user_id = await _insert_user(db_session, org_id=org_id)
            await _insert_assignment(
                db_session, org_id=org_id, shift_id=shift_id, user_id=user_id
            )
            crew.append(user_id)
        await db_session.flush()
        last_names = (
            (
                await db_session.execute(
                    select(st.User.last_name).where(st.User.id.in_(crew))
                )
            )
            .scalars()
            .all()
        )

        send = AsyncMock(return_value=(1, 0))
        with patch.object(EmailService, "send_email", send):
            await run_shift_reminders(db_session)

        calls = [c.kwargs for c in send.await_args_list]
        to_members = [c for c in calls if c["to_emails"] != ["chief@example.org"]]
        to_copy = [c for c in calls if c["to_emails"] == ["chief@example.org"]]
        assert len(to_members) == 3
        assert all(not c.get("cc_emails") for c in to_members)
        assert len(to_copy) == 1
        assert not to_copy[0].get("cc_emails")
        for last_name in last_names:
            assert last_name in to_copy[0]["html_body"]
            assert last_name in to_copy[0]["text_body"]
        assert "Your position" not in to_copy[0]["html_body"]

    async def test_one_mailbox_spelled_two_ways_gets_one_roster(
        self, db_session: AsyncSession
    ):
        """The settings screen refuses an exact repeat only, so the same
        address in a different case is saved twice. As a CC that was one
        message; sent separately it would be two."""
        org_id = await _insert_org(db_session)
        await db_session.execute(
            text("UPDATE organizations SET settings = :settings WHERE id = :id"),
            {
                "id": org_id,
                "settings": json.dumps(
                    {
                        "shift_reminders": {
                            "cc_emails": ["chief@example.org", "Chief@EXAMPLE.org"]
                        }
                    }
                ),
            },
        )
        engine = await _full_engine(db_session, org_id)
        await _crewed_shift(db_session, org_id, engine.id)

        send = AsyncMock(return_value=(1, 0))
        with patch.object(EmailService, "send_email", send):
            await run_shift_reminders(db_session)

        to_copy = [
            c.kwargs["to_emails"]
            for c in send.await_args_list
            if c.kwargs["to_emails"][0].lower() == "chief@example.org"
        ]
        assert to_copy == [["chief@example.org"]]

    async def test_the_roster_does_not_say_who_was_emailed(
        self, db_session: AsyncSession
    ):
        """A member who turned shift emails off is on the roster and was not
        emailed, so the roster makes no claim about the crew's reminders."""
        org_id = await _insert_org(db_session)
        await db_session.execute(
            text("UPDATE organizations SET settings = :settings WHERE id = :id"),
            {
                "id": org_id,
                "settings": json.dumps(
                    {"shift_reminders": {"cc_emails": ["chief@example.org"]}}
                ),
            },
        )
        engine = await _full_engine(db_session, org_id)
        await _crewed_shift(db_session, org_id, engine.id)

        send = AsyncMock(return_value=(1, 0))
        with patch.object(EmailService, "send_email", send):
            await run_shift_reminders(db_session)

        (roster,) = [
            c.kwargs
            for c in send.await_args_list
            if c.kwargs["to_emails"] == ["chief@example.org"]
        ]
        assert "has been sent" not in roster["html_body"]
        assert "has been sent" not in roster["text_body"]

    async def test_no_copy_address_sends_no_roster(self, db_session: AsyncSession):
        org_id = await _insert_org(db_session)
        engine = await _full_engine(db_session, org_id)
        await _crewed_shift(db_session, org_id, engine.id)

        send = AsyncMock(return_value=(1, 0))
        with patch.object(EmailService, "send_email", send):
            await run_shift_reminders(db_session)

        assert len(send.await_args_list) == 1
