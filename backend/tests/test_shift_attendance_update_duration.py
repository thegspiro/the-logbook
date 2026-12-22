"""An attendance edit keeps the duration in step with the times it came from.

``update_attendance`` worked the duration out only when both ends of the
check-in/check-out pair were set. Clearing one end left the duration the old
pair had produced, so a record with no check-out still counted 12 hours in
every hours total. It also read the shift's finalized flag unlocked, so an
edit racing a close-out could write into the hours close-out had just
snapshotted.
"""

import json
import uuid
from datetime import datetime, timedelta, timezone
from unittest.mock import patch

import pytest
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.services.scheduling_service import SchedulingService

pytestmark = [pytest.mark.integration, pytest.mark.asyncio]


def _uid() -> str:
    return str(uuid.uuid4())


@pytest.fixture
async def attended(db_session: AsyncSession):
    org_id, officer_id, member_id = _uid(), _uid(), _uid()
    await db_session.execute(
        text(
            "INSERT INTO organizations "
            "(id, name, organization_type, slug, timezone, settings) "
            "VALUES (:id, 'Test FD', 'fire_department', :slug, 'UTC', :settings)"
        ),
        {"id": org_id, "slug": f"test-{org_id[:8]}", "settings": json.dumps({})},
    )
    for uid, uname in [(officer_id, "officer1"), (member_id, "ff1")]:
        await db_session.execute(
            text(
                "INSERT INTO users (id, organization_id, username, first_name, "
                "last_name, email, password_hash, status) VALUES "
                "(:id, :org, :un, 'A', 'B', :em, 'hashed', 'active')"
            ),
            {"id": uid, "org": org_id, "un": uname, "em": f"{uname}-{uid[:6]}@t.com"},
        )
    await db_session.flush()

    svc = SchedulingService(db_session)
    start = (datetime.now(timezone.utc) - timedelta(days=1)).replace(
        hour=7, minute=0, second=0, microsecond=0
    )
    shift, err = await svc.create_shift(
        uuid.UUID(org_id),
        {
            "shift_date": start.date(),
            "start_time": start,
            "end_time": start + timedelta(hours=12),
        },
        uuid.UUID(officer_id),
    )
    assert err is None, err
    att, err = await svc.add_attendance(
        uuid.UUID(shift.id),
        uuid.UUID(org_id),
        {
            "user_id": member_id,
            "checked_in_at": start,
            "checked_out_at": start + timedelta(hours=12),
        },
    )
    assert err is None, err
    assert att.duration_minutes == 720
    return svc, org_id, att.id, start


class TestClearingOneEnd:
    async def test_clearing_the_check_out_clears_the_duration(self, attended):
        svc, org_id, att_id, _ = attended

        updated, err = await svc.update_attendance(
            uuid.UUID(att_id), uuid.UUID(org_id), {"checked_out_at": None}
        )

        assert err is None
        assert updated.checked_out_at is None
        assert updated.duration_minutes is None

    async def test_clearing_the_check_in_clears_the_duration(self, attended):
        svc, org_id, att_id, _ = attended

        updated, err = await svc.update_attendance(
            uuid.UUID(att_id), uuid.UUID(org_id), {"checked_in_at": None}
        )

        assert err is None
        assert updated.duration_minutes is None

    async def test_a_duration_sent_with_the_clear_is_kept(self, attended):
        svc, org_id, att_id, _ = attended

        updated, err = await svc.update_attendance(
            uuid.UUID(att_id),
            uuid.UUID(org_id),
            {"checked_out_at": None, "duration_minutes": 300},
        )

        assert err is None
        assert updated.duration_minutes == 300

    async def test_moving_one_end_still_recomputes(self, attended):
        svc, org_id, att_id, start = attended

        updated, err = await svc.update_attendance(
            uuid.UUID(att_id),
            uuid.UUID(org_id),
            {"checked_out_at": start + timedelta(hours=10)},
        )

        assert err is None
        assert updated.duration_minutes == 600


class TestManualCloseOutHours:
    """Close-out credits hours to a member with no attendance row, and stores
    them beside the shift's scheduled start and end. That pair did not produce
    the figure, so breaking it after a reopen must not erase it."""

    async def _credited_then_reopened(self, attended, hours: float):
        svc, org_id, existing_att_id, _ = attended
        shift_id = (
            await svc.db.execute(
                text("SELECT shift_id FROM shift_attendance WHERE id = :id"),
                {"id": existing_att_id},
            )
        ).scalar_one()
        credited_id = _uid()
        await svc.db.execute(
            text(
                "INSERT INTO users (id, organization_id, username, first_name, "
                "last_name, email, password_hash, status) VALUES "
                "(:id, :org, 'ff2', 'C', 'D', :em, 'hashed', 'active')"
            ),
            {"id": credited_id, "org": org_id, "em": f"ff2-{credited_id[:6]}@t.com"},
        )
        await svc.db.flush()

        officer_id = (
            await svc.db.execute(
                text(
                    "SELECT id FROM users "
                    "WHERE organization_id = :org AND username = 'officer1'"
                ),
                {"org": org_id},
            )
        ).scalar_one()

        _, err = await svc.finalize_shift(
            uuid.UUID(shift_id),
            uuid.UUID(org_id),
            finalized_by_user_id=officer_id,
            manual_hours=[{"user_id": credited_id, "hours": hours}],
        )
        assert err is None, err
        _, err = await svc.reopen_shift(uuid.UUID(shift_id), uuid.UUID(org_id))
        assert err is None, err

        att_id = (
            await svc.db.execute(
                text(
                    "SELECT id FROM shift_attendance "
                    "WHERE shift_id = :s AND user_id = :u"
                ),
                {"s": shift_id, "u": credited_id},
            )
        ).scalar_one()
        return svc, org_id, att_id

    async def test_clearing_the_check_out_keeps_credited_hours(self, attended):
        svc, org_id, att_id = await self._credited_then_reopened(attended, 8)

        updated, err = await svc.update_attendance(
            uuid.UUID(att_id), uuid.UUID(org_id), {"checked_out_at": None}
        )

        assert err is None
        assert updated.checked_out_at is None
        assert updated.duration_minutes == 480

    async def test_clearing_the_check_in_keeps_credited_hours(self, attended):
        svc, org_id, att_id = await self._credited_then_reopened(attended, 8)

        updated, err = await svc.update_attendance(
            uuid.UUID(att_id), uuid.UUID(org_id), {"checked_in_at": None}
        )

        assert err is None
        assert updated.duration_minutes == 480

    async def _credited_member_in_wizard(self, svc, org_id, att_id):
        shift_id, user_id = (
            await svc.db.execute(
                text("SELECT shift_id, user_id FROM shift_attendance WHERE id = :id"),
                {"id": att_id},
            )
        ).one()
        state, err = await svc.get_closeout_state(
            uuid.UUID(shift_id), uuid.UUID(org_id)
        )
        assert err is None, err
        member = next(m for m in state["members"] if m["user_id"] == user_id)
        return shift_id, state, member

    async def test_the_wizard_is_shown_the_credited_hours(self, attended):
        """The wizard works hours out from the two times it is given. Given
        the scheduled start and end, it showed a member credited 8 hours as
        having worked all 12."""
        svc, org_id, att_id = await self._credited_then_reopened(attended, 8)

        _, _, member = await self._credited_member_in_wizard(svc, org_id, att_id)

        assert member["hours"] == 8
        assert member["checked_out_at"] - member["checked_in_at"] == timedelta(hours=8)

    async def test_saving_the_wizard_step_untouched_keeps_the_credit(self, attended):
        svc, org_id, att_id = await self._credited_then_reopened(attended, 8)
        shift_id, state, _ = await self._credited_member_in_wizard(svc, org_id, att_id)

        _, err = await svc.save_closeout_attendance(
            uuid.UUID(shift_id),
            uuid.UUID(org_id),
            [
                {
                    "user_id": m["user_id"],
                    "checked_in_at": m["checked_in_at"],
                    "checked_out_at": m["checked_out_at"],
                }
                for m in state["members"]
            ],
        )

        assert err is None, err
        minutes = (
            await svc.db.execute(
                text("SELECT duration_minutes FROM shift_attendance WHERE id = :id"),
                {"id": att_id},
            )
        ).scalar_one()
        assert minutes == 480

    async def test_saving_the_wizard_step_untouched_keeps_the_stored_end(
        self, attended
    ):
        """The end time the wizard is shown for a credited row is worked out
        for display. A history import stores a real end beside stated hours
        the same way, so an untouched Next must not write the display value
        over it."""
        svc, org_id, att_id = await self._credited_then_reopened(attended, 8)
        shift_id, state, _ = await self._credited_member_in_wizard(svc, org_id, att_id)
        stored_before = (
            await svc.db.execute(
                text("SELECT checked_out_at FROM shift_attendance WHERE id = :id"),
                {"id": att_id},
            )
        ).scalar_one()

        _, err = await svc.save_closeout_attendance(
            uuid.UUID(shift_id),
            uuid.UUID(org_id),
            [
                {
                    "user_id": m["user_id"],
                    "checked_in_at": m["checked_in_at"],
                    "checked_out_at": m["checked_out_at"],
                }
                for m in state["members"]
            ],
        )

        assert err is None, err
        stored_after, minutes = (
            await svc.db.execute(
                text(
                    "SELECT checked_out_at, duration_minutes "
                    "FROM shift_attendance WHERE id = :id"
                ),
                {"id": att_id},
            )
        ).one()
        assert stored_after == stored_before
        assert minutes == 480

    async def test_an_end_the_officer_moved_is_saved(self, attended):
        svc, org_id, att_id = await self._credited_then_reopened(attended, 8)
        shift_id, state, member = await self._credited_member_in_wizard(
            svc, org_id, att_id
        )
        moved = member["checked_in_at"] + timedelta(hours=10)

        _, err = await svc.save_closeout_attendance(
            uuid.UUID(shift_id),
            uuid.UUID(org_id),
            [
                {
                    "user_id": m["user_id"],
                    "checked_in_at": m["checked_in_at"],
                    "checked_out_at": (
                        moved
                        if m["user_id"] == member["user_id"]
                        else m["checked_out_at"]
                    ),
                }
                for m in state["members"]
            ],
        )

        assert err is None, err
        minutes = (
            await svc.db.execute(
                text("SELECT duration_minutes FROM shift_attendance WHERE id = :id"),
                {"id": att_id},
            )
        ).scalar_one()
        assert minutes == 600


class TestWizardSaveOfARecordedRow:
    async def test_an_untouched_row_is_saved_as_the_wizard_showed_it(self, attended):
        """The wizard's fields hold whole minutes and it works the hours it
        shows out from them. A check-in and check-out with seconds can sit a
        minute apart from that, so the row is saved as shown: left alone, the
        confirmation step could show a quarter hour the member was not given.
        """
        svc, org_id, att_id, start = attended
        shift_id, user_id = (
            await svc.db.execute(
                text("SELECT shift_id, user_id FROM shift_attendance WHERE id = :id"),
                {"id": att_id},
            )
        ).one()
        await svc.db.execute(
            text(
                "UPDATE shift_attendance SET checked_in_at = :i, "
                "checked_out_at = :o, duration_minutes = 742 WHERE id = :id"
            ),
            {
                "i": start + timedelta(seconds=45),
                "o": start + timedelta(hours=12, minutes=23, seconds=15),
                "id": att_id,
            },
        )
        await svc.db.commit()

        _, err = await svc.save_closeout_attendance(
            uuid.UUID(shift_id),
            uuid.UUID(org_id),
            [
                {
                    "user_id": user_id,
                    "checked_in_at": start,
                    "checked_out_at": start + timedelta(hours=12, minutes=23),
                }
            ],
        )

        assert err is None, err
        minutes = (
            await svc.db.execute(
                text("SELECT duration_minutes FROM shift_attendance WHERE id = :id"),
                {"id": att_id},
            )
        ).scalar_one()
        assert minutes == 743


class TestTheShiftIsLocked:
    async def test_the_finalized_check_reads_a_locked_shift(self, attended):
        svc, org_id, att_id, start = attended
        calls = []
        real = svc.get_shift_by_id

        async def spy(shift_id, organization_id, for_update=False):
            calls.append(for_update)
            return await real(shift_id, organization_id, for_update=for_update)

        with patch.object(svc, "get_shift_by_id", spy):
            _, err = await svc.update_attendance(
                uuid.UUID(att_id),
                uuid.UUID(org_id),
                {"checked_out_at": start + timedelta(hours=11)},
            )

        assert err is None
        assert calls, "the shift was never read"
        assert calls[0] is True, calls
