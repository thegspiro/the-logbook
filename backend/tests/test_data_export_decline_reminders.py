"""A member's export includes the reminders sent after they declined.

The reminder rows (added 2026-11-30) record which sessions the member
declined and was reminded about: their own data, which the export left out
(waiver review 2026-11-30).
"""

import pytest

from app.core.utils import generate_uuid
from app.models.attendance_waiver import (
    AttendanceWaiverDeclineReminder,
    AttendanceWaiverWorkflow,
)
from app.services.data_export_service import DataExportService
from tests.waiver_request_support import (
    load,
    make_member,
    make_org,
    make_requirement,
    make_session,
    utc,
)

pytestmark = pytest.mark.integration


async def test_the_export_lists_the_members_reminders_only(db_session):
    org_id = await make_org(db_session)
    member = await make_member(db_session, org_id, "Sam")
    other = await make_member(db_session, org_id, "Olu")
    requirement = await make_requirement(db_session, org_id)
    drill = await make_session(
        db_session, org_id, utc(2026, 12, 5, 23), link=[requirement]
    )
    for user_id in (member, other):
        db_session.add(
            AttendanceWaiverDeclineReminder(
                id=generate_uuid(),
                organization_id=org_id,
                workflow=AttendanceWaiverWorkflow.TRAINING_SESSION,
                event_id=drill,
                user_id=user_id,
                deadline_at=utc(2026, 12, 5, 23),
            )
        )
    await db_session.flush()

    export = await DataExportService(db_session).export_user_data(
        await load(db_session, member)
    )

    (row,) = export["attendance_waiver_decline_reminders"]
    assert row["event_id"] == drill
    assert row["user_id"] == member
