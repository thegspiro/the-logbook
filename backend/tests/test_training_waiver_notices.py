"""A member is told when an officer grants, changes or ends their waiver.

Owner decision 2026-11-30: in the app and by email, under the required
training-record kind, with the dates and requirements and never the reason or
type. Decided from the waiver before and after each request, so a repeated
edit sends nothing (pitfall #36). A waiver a leave created is read-only: it
follows its leave, which sends its own notice.
"""

import uuid
from datetime import date
from types import SimpleNamespace

import pytest
from fastapi import BackgroundTasks, HTTPException
from sqlalchemy import select

from app.api.v1.endpoints.training_waivers import (
    TrainingWaiverCreate,
    TrainingWaiverUpdate,
    create_training_waiver,
    delete_training_waiver,
    update_training_waiver,
)
from app.models.notification import NotificationLog
from app.models.training import (
    RequirementFrequency,
    RequirementType,
    TrainingRequirement,
    TrainingWaiver,
    TrainingWaiverType,
)
from app.models.user import MemberLeaveOfAbsence, Organization, User, UserStatus
from app.services.training_waiver_notices import (
    CHANGED,
    ENDED,
    GRANTED,
    NOTICE_CATEGORY,
    deliver_training_waiver_notice,
    notice_kind,
    notice_sentences,
    send_training_waiver_notice,
)

REASON = "Knee surgery, cleared to return in March"


class TestWhichNotice:
    pytestmark = pytest.mark.unit

    base = {
        "start_date": date(2026, 1, 1),
        "end_date": date(2026, 3, 31),
        "requirement_ids": None,
        "active": True,
    }

    def test_a_new_active_waiver_is_granted(self):
        assert notice_kind(None, self.base) == GRANTED

    def test_a_change_to_dates_or_scope_is_changed(self):
        assert notice_kind(self.base, {**self.base, "end_date": None}) == CHANGED
        assert (
            notice_kind(self.base, {**self.base, "requirement_ids": ["r1"]}) == CHANGED
        )

    def test_deactivating_is_ended_and_reactivating_is_granted(self):
        off = {**self.base, "active": False}
        assert notice_kind(self.base, off) == ENDED
        assert notice_kind(off, self.base) == GRANTED

    def test_nothing_changed_or_still_inactive_sends_nothing(self):
        off = {**self.base, "active": False}
        assert notice_kind(self.base, dict(self.base)) is None
        assert notice_kind(off, {**off, "end_date": None}) is None

    def test_the_words_name_dates_and_requirements(self):
        words = notice_sentences(
            GRANTED, "Tina Officer", date(2026, 1, 1), None, ["Drill hours"]
        )
        assert words[0] == "Tina Officer granted you a training waiver."
        assert "Drill hours, from January 1, 2026, with no end date" in words[1]
        every = notice_sentences(
            ENDED, "Tina Officer", date(2026, 1, 1), date(2026, 3, 31), None
        )
        assert "all of your training requirements" in every[1]

    def test_requirements_since_deleted_are_not_a_blank(self):
        # Review finding on #4850: "It covers , from ..." when none resolved.
        words = notice_sentences(
            CHANGED, "Tina Officer", date(2026, 1, 1), date(2026, 3, 31), []
        )
        assert "It covers training requirements that have since been removed," in (
            words[1]
        )


async def _setup(db):
    org = Organization(
        id=str(uuid.uuid4()),
        name="Waiver Notice FD",
        slug=f"waiver-notice-{uuid.uuid4().hex[:8]}",
        timezone="UTC",
    )
    db.add(org)
    await db.flush()
    users = []
    for handle in ("officer", "member"):
        user = User(
            id=str(uuid.uuid4()),
            organization_id=org.id,
            username=f"notice-{handle}-{uuid.uuid4().hex[:6]}",
            email=f"{handle}-{uuid.uuid4().hex[:6]}@notice.test",
            first_name=handle.title(),
            last_name="Member",
            password_hash="x",
            status=UserStatus.ACTIVE,
        )
        db.add(user)
        users.append(user)
    requirement = TrainingRequirement(
        id=str(uuid.uuid4()),
        organization_id=org.id,
        name="Drill hours",
        requirement_type=RequirementType.HOURS,
        frequency=RequirementFrequency.ANNUAL,
        required_hours=12,
        applies_to_all=True,
    )
    db.add(requirement)
    await db.flush()
    officer, member = users
    actor = SimpleNamespace(
        id=officer.id, organization_id=org.id, username=officer.username
    )
    return SimpleNamespace(org=org, actor=actor, member=member, req=requirement)


def _queued(tasks: BackgroundTasks):
    return [t.args[3] for t in tasks.tasks if t.func is send_training_waiver_notice]


@pytest.fixture
def outbox(monkeypatch):
    sent = []

    class FakeEmailService:
        def __init__(self, organization=None):
            self.organization = organization

        async def send_email(self, **kwargs):
            sent.append(SimpleNamespace(**kwargs))
            return (1, 0)

    import app.services.email_service as email_service

    monkeypatch.setattr(email_service, "EmailService", FakeEmailService)
    return sent


@pytest.mark.integration
class TestTheEndpointsQueueOne:
    async def _create(self, db, dept):
        tasks = BackgroundTasks()
        created = await create_training_waiver(
            TrainingWaiverCreate(
                user_id=str(dept.member.id),
                waiver_type="medical",
                reason=REASON,
                start_date=date(2026, 1, 1),
                end_date=date(2026, 3, 31),
                requirement_ids=[str(dept.req.id)],
            ),
            tasks,
            db=db,
            current_user=dept.actor,
        )
        return created, tasks

    async def test_grant_change_and_end_each_queue_their_notice(self, db_session):
        dept = await _setup(db_session)
        created, tasks = await self._create(db_session, dept)
        assert _queued(tasks) == [GRANTED]

        tasks = BackgroundTasks()
        await update_training_waiver(
            created.id,
            TrainingWaiverUpdate(end_date=date(2026, 4, 30)),
            tasks,
            db=db_session,
            current_user=dept.actor,
        )
        assert _queued(tasks) == [CHANGED]

        tasks = BackgroundTasks()
        await delete_training_waiver(
            created.id, tasks, db=db_session, current_user=dept.actor
        )
        assert _queued(tasks) == [ENDED]

    async def test_a_repeat_queues_nothing(self, db_session):
        dept = await _setup(db_session)
        created, _ = await self._create(db_session, dept)

        tasks = BackgroundTasks()
        await update_training_waiver(
            created.id,
            TrainingWaiverUpdate(end_date=date(2026, 3, 31), reason="Updated note"),
            tasks,
            db=db_session,
            current_user=dept.actor,
        )
        assert _queued(tasks) == []

        await delete_training_waiver(
            created.id, BackgroundTasks(), db=db_session, current_user=dept.actor
        )
        tasks = BackgroundTasks()
        await delete_training_waiver(
            created.id, tasks, db=db_session, current_user=dept.actor
        )
        assert _queued(tasks) == []


@pytest.mark.integration
class TestTheNotice:
    async def _waiver(self, db, dept, requirement_ids):
        waiver = TrainingWaiver(
            id=str(uuid.uuid4()),
            organization_id=dept.org.id,
            user_id=str(dept.member.id),
            waiver_type=TrainingWaiverType.MEDICAL,
            reason=REASON,
            start_date=date(2026, 1, 1),
            end_date=date(2026, 3, 31),
            requirement_ids=requirement_ids,
            active=True,
        )
        db.add(waiver)
        await db.flush()
        return waiver

    async def test_the_member_is_told_in_the_app_and_by_email(self, db_session, outbox):
        dept = await _setup(db_session)
        waiver = await self._waiver(db_session, dept, [str(dept.req.id)])

        told = await deliver_training_waiver_notice(
            db_session, dept.org.id, str(waiver.id), str(dept.actor.id), GRANTED
        )

        assert told is True
        (row,) = (
            (
                await db_session.execute(
                    select(NotificationLog).where(
                        NotificationLog.recipient_id == str(dept.member.id),
                        NotificationLog.category == NOTICE_CATEGORY,
                    )
                )
            )
            .scalars()
            .all()
        )
        assert row.subject == "Training waiver granted"
        assert "Drill hours" in row.message
        assert row.action_url == "/training/my-training"
        (mail,) = outbox
        assert mail.to_emails == [dept.member.email]
        for text in (row.message, mail.subject, mail.html_body, mail.text_body):
            assert REASON not in text
            assert "medical" not in text.lower()

    async def test_the_email_reaches_a_member_who_turned_record_emails_off(
        self, db_session, outbox
    ):
        # Training record changes are a required kind: switching it off in
        # preferences does not stop a change to the member's record.
        dept = await _setup(db_session)
        dept.member.notification_preferences = {
            "email_kinds": {"training_record_changes": False}
        }
        waiver = await self._waiver(db_session, dept, None)

        await deliver_training_waiver_notice(
            db_session, dept.org.id, str(waiver.id), str(dept.actor.id), ENDED
        )

        assert [m.to_emails for m in outbox] == [[dept.member.email]]

    async def test_an_officers_own_waiver_sends_nothing(self, db_session, outbox):
        dept = await _setup(db_session)
        waiver = await self._waiver(db_session, dept, None)

        told = await deliver_training_waiver_notice(
            db_session, dept.org.id, str(waiver.id), str(dept.member.id), ENDED
        )

        assert told is False
        assert outbox == []


@pytest.mark.integration
class TestALeavesWaiverIsReadOnly:
    async def test_edit_and_deactivate_are_refused(self, db_session):
        dept = await _setup(db_session)
        waiver = TrainingWaiver(
            id=str(uuid.uuid4()),
            organization_id=dept.org.id,
            user_id=str(dept.member.id),
            waiver_type=TrainingWaiverType.LEAVE_OF_ABSENCE,
            start_date=date(2026, 1, 1),
            end_date=date(2026, 3, 31),
            active=True,
        )
        db_session.add(waiver)
        await db_session.flush()
        db_session.add(
            MemberLeaveOfAbsence(
                id=str(uuid.uuid4()),
                organization_id=dept.org.id,
                user_id=str(dept.member.id),
                start_date=date(2026, 1, 1),
                end_date=date(2026, 3, 31),
                active=True,
                linked_training_waiver_id=str(waiver.id),
            )
        )
        await db_session.flush()

        with pytest.raises(HTTPException) as edit:
            await update_training_waiver(
                str(waiver.id),
                TrainingWaiverUpdate(end_date=date(2026, 2, 28)),
                BackgroundTasks(),
                db=db_session,
                current_user=dept.actor,
            )
        with pytest.raises(HTTPException) as end:
            await delete_training_waiver(
                str(waiver.id),
                BackgroundTasks(),
                db=db_session,
                current_user=dept.actor,
            )

        assert edit.value.status_code == end.value.status_code == 409
        assert "leave of absence" in edit.value.detail
        await db_session.refresh(waiver)
        assert (waiver.end_date, waiver.active) == (date(2026, 3, 31), True)
