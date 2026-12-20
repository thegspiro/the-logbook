"""Quarterly reminders for event count requirements.

Owner decisions, 2026-12-19: the department chooses whether a requirement
sends reminders, and they go out quarterly. Each reminder is claimed in
``event_count_reminder_sends`` before it is sent, so a second run sends
nothing and a reported failure is retried the next day.
"""

import uuid
from datetime import date, datetime, timedelta, timezone

import pytest
from sqlalchemy import select

from app.models.compliance_config import (
    ComplianceConfig,
    ComplianceProfile,
    EventCountReminderSend,
)
from app.models.event import Event, EventRSVP
from app.models.user import Organization, User, UserStatus
from app.schemas.compliance_config import EventCountRequirementItem
from app.schemas.event_count_requirement import EventCountProgress
from app.services import event_count_reminders as reminders
from app.services.email_policy import EMAIL_POLICIES, OPTIONAL_KINDS, EmailKind
from app.services.scheduled_tasks import SCHEDULE, TASK_INTERVALS_SECONDS
from app.utils.event_count_requirements import (
    normalize_event_count_requirements,
    reminder_quarter,
)


def _progress(status="in_progress", attended=1, target=3) -> EventCountProgress:
    return EventCountProgress(
        requirement_id="outreach",
        name="Community outreach",
        event_types=["public_education"],
        custom_categories=[],
        period="year",
        period_start=date(2026, 1, 1),
        period_end=date(2026, 12, 31),
        required_count=3,
        target=target,
        prorated=False,
        attended_count=attended,
        status=status,
        profile_name="Everyone",
        events=[],
    )


YEARLY = {
    "id": "outreach",
    "period": "year",
    "period_start_month": 1,
    "period_start_day": 1,
    "quarterly_reminders": True,
}


@pytest.mark.unit
class TestWhenAReminderIsDue:
    def test_quarters_follow_the_requirements_own_year(self):
        july = {**YEARLY, "period_start_month": 7}
        assert reminder_quarter(july, date(2026, 8, 15)) == (
            date(2026, 7, 1),
            date(2026, 9, 30),
        )
        assert reminder_quarter(july, date(2027, 2, 3))[0] == date(2027, 1, 1)

    def test_a_monthly_requirement_is_reminded_quarterly(self):
        monthly = {**YEARLY, "period": "month"}
        assert reminder_quarter(monthly, date(2026, 5, 20))[0] == date(2026, 4, 1)

    def test_due_in_the_first_week_of_a_quarter(self):
        for day in range(1, 8):
            assert reminders.due_quarter(
                YEARLY, _progress(), date(2026, 4, day)
            ) == date(2026, 4, 1)

    def test_not_due_after_the_first_week(self):
        assert reminders.due_quarter(YEARLY, _progress(), date(2026, 4, 8)) is None
        assert reminders.due_quarter(YEARLY, _progress(), date(2026, 5, 2)) is None

    def test_not_due_when_the_department_did_not_ask(self):
        off = {**YEARLY, "quarterly_reminders": False}
        assert reminders.due_quarter(off, _progress(), date(2026, 4, 1)) is None
        absent = {k: v for k, v in YEARLY.items() if k != "quarterly_reminders"}
        assert reminders.due_quarter(absent, _progress(), date(2026, 4, 1)) is None

    @pytest.mark.parametrize("status", ["met", "not_met", "not_applicable"])
    def test_only_a_requirement_in_progress_is_reminded(self, status):
        assert (
            reminders.due_quarter(YEARLY, _progress(status=status), date(2026, 4, 1))
            is None
        )


@pytest.mark.unit
class TestTheSetting:
    def test_reminders_are_off_unless_asked_for(self):
        item = EventCountRequirementItem(
            name="Outreach", event_types=["public_education"], required_count=3
        )
        assert item.quarterly_reminders is False

    def test_the_stored_shape_carries_the_switch(self):
        stored = normalize_event_count_requirements(
            [
                {"name": "A", "event_types": ["public_education"], "required_count": 1},
                {
                    "name": "B",
                    "event_types": ["public_education"],
                    "required_count": 1,
                    "quarterly_reminders": True,
                },
            ]
        )
        assert [s["quarterly_reminders"] for s in stored] == [False, True]

    def test_the_email_is_an_optional_member_kind(self):
        kind = EmailKind.EVENT_REQUIREMENT_REMINDERS
        assert kind in OPTIONAL_KINDS
        assert EMAIL_POLICIES[kind].audience.value == "members"

    def test_the_task_runs_daily(self):
        assert "event_count_reminders" in SCHEDULE
        assert TASK_INTERVALS_SECONDS["event_count_reminders"] == 86400


class _Mailer:
    def __init__(self):
        self.sends: list[dict] = []
        self.fail_next = 0

    def factory(self, organization=None):
        mailer = self

        class _Service:
            async def send_email(self, to_emails, subject, html_body, **kwargs):
                if mailer.fail_next:
                    mailer.fail_next -= 1
                    return 0, len(to_emails)
                mailer.sends.append(
                    {
                        "to": list(to_emails),
                        "subject": subject,
                        "html": html_body,
                        "text": kwargs.get("text_body") or "",
                        "template_type": kwargs.get("template_type"),
                    }
                )
                return len(to_emails), 0

        return _Service()


@pytest.fixture
def mailer(monkeypatch):
    recorder = _Mailer()
    monkeypatch.setattr("app.services.email_service.EmailService", recorder.factory)
    return recorder


def _today() -> date:
    return datetime.now(timezone.utc).date()


def _starting_today(**fields) -> dict:
    """A yearly requirement whose quarter began today (or, on the 29th to
    the 31st, on the 28th), so today is inside its send window."""
    today = _today()
    return {
        "id": "outreach",
        "name": "Community outreach",
        "event_types": ["public_education"],
        "required_count": 3,
        "period_start_month": today.month,
        "period_start_day": min(today.day, 28),
        "proration": "none",
        "quarterly_reminders": True,
        **fields,
    }


async def _org(db_session) -> Organization:
    org = Organization(
        id=str(uuid.uuid4()),
        name="Reminder Department",
        slug=f"reminders-{uuid.uuid4().hex[:8]}",
        timezone="UTC",
    )
    db_session.add(org)
    await db_session.flush()
    return org


async def _member(
    db_session, org, last="Member", hire_date=date(2020, 1, 1), **fields
) -> User:
    handle = uuid.uuid4().hex[:10]
    user = User(
        id=str(uuid.uuid4()),
        organization_id=org.id,
        username=f"r-{handle}",
        email=f"{handle}@reminders.test",
        first_name="Test",
        last_name=last,
        password_hash="x",
        hire_date=hire_date,
        status=UserStatus.ACTIVE,
        **fields,
    )
    db_session.add(user)
    await db_session.flush()
    return user


async def _profile(db_session, org, requirements) -> ComplianceProfile:
    config = ComplianceConfig(id=str(uuid.uuid4()), organization_id=org.id)
    db_session.add(config)
    await db_session.flush()
    profile = ComplianceProfile(
        id=str(uuid.uuid4()),
        config_id=config.id,
        name="Everyone",
        is_active=True,
        priority=0,
        event_count_requirements=normalize_event_count_requirements(requirements),
    )
    db_session.add(profile)
    await db_session.flush()
    return profile


async def _checked_in_today(db_session, org, user, title) -> None:
    starts = datetime.combine(_today(), datetime.min.time(), tzinfo=timezone.utc)
    event = Event(
        id=str(uuid.uuid4()),
        organization_id=org.id,
        title=title,
        event_type="public_education",
        start_datetime=starts,
        end_datetime=starts + timedelta(hours=2),
    )
    db_session.add(event)
    await db_session.flush()
    db_session.add(
        EventRSVP(
            id=str(uuid.uuid4()),
            organization_id=org.id,
            event_id=event.id,
            user_id=user.id,
            checked_in=True,
        )
    )
    await db_session.flush()


async def _claims(db_session, org) -> list:
    rows = await db_session.execute(
        select(EventCountReminderSend).where(
            EventCountReminderSend.organization_id == org.id
        )
    )
    return list(rows.scalars().all())


@pytest.mark.integration
class TestSending:
    async def test_a_member_behind_is_emailed_once(self, db_session, mailer):
        org = await _org(db_session)
        member = await _member(db_session, org)
        await _profile(db_session, org, [_starting_today()])
        await _checked_in_today(db_session, org, member, "Fire safety day")

        assert await reminders.send_event_count_reminders(db_session, org) == 1
        assert await reminders.send_event_count_reminders(db_session, org) == 0

        assert len(mailer.sends) == 1
        sent = mailer.sends[0]
        assert sent["to"] == [member.email]
        assert sent["subject"] == "Event attendance: 1 of 3 for Community outreach"
        assert sent["template_type"] == "event_requirement_reminders"
        assert "Fire safety day" in sent["html"]
        assert "2 more to attend" in sent["text"]
        assert f"/members/{member.id}" in sent["text"]
        claims = await _claims(db_session, org)
        assert [(c.recipient_key, c.status) for c in claims] == [
            (str(member.id), "sent")
        ]

    async def test_one_email_carries_every_requirement_due(self, db_session, mailer):
        org = await _org(db_session)
        await _member(db_session, org)
        await _profile(
            db_session,
            org,
            [
                _starting_today(),
                _starting_today(id="meetings", name="Meetings", required_count=2),
            ],
        )

        assert await reminders.send_event_count_reminders(db_session, org) == 1
        assert mailer.sends[0]["subject"] == (
            "Event attendance: 2 requirements still to meet"
        )
        assert len(await _claims(db_session, org)) == 2

    async def test_nobody_is_emailed_when_reminders_are_off(self, db_session, mailer):
        org = await _org(db_session)
        await _member(db_session, org)
        await _profile(db_session, org, [_starting_today(quarterly_reminders=False)])

        assert await reminders.send_event_count_reminders(db_session, org) == 0
        assert mailer.sends == []

    async def test_a_member_who_met_it_is_not_emailed(self, db_session, mailer):
        org = await _org(db_session)
        member = await _member(db_session, org)
        await _profile(db_session, org, [_starting_today(required_count=1)])
        await _checked_in_today(db_session, org, member, "Open house")

        assert await reminders.send_event_count_reminders(db_session, org) == 0
        assert mailer.sends == []

    async def test_a_member_who_turned_the_email_off_is_skipped(
        self, db_session, mailer
    ):
        org = await _org(db_session)
        await _member(
            db_session,
            org,
            notification_preferences={
                "email_kinds": {"event_requirement_reminders": False}
            },
        )
        await _profile(db_session, org, [_starting_today()])

        assert await reminders.send_event_count_reminders(db_session, org) == 0
        assert await _claims(db_session, org) == []

    async def test_a_member_who_has_not_joined_yet_waits_until_they_do(
        self, db_session, mailer
    ):
        org = await _org(db_session)
        joins = _today() + timedelta(days=3)
        await _member(db_session, org, hire_date=joins)
        await _profile(db_session, org, [_starting_today()])

        assert await reminders.send_event_count_reminders(db_session, org) == 0
        assert await _claims(db_session, org) == []

        sent = await reminders.send_event_count_reminders(db_session, org, today=joins)
        assert sent == 1

    async def test_after_the_first_week_nothing_is_sent(self, db_session, mailer):
        org = await _org(db_session)
        await _member(db_session, org)
        await _profile(db_session, org, [_starting_today()])
        late = date(_today().year, _today().month, min(_today().day, 28))
        late += timedelta(days=reminders.SEND_WINDOW_DAYS)

        assert (
            await reminders.send_event_count_reminders(db_session, org, today=late) == 0
        )
        assert mailer.sends == []

    async def test_a_failed_send_is_tried_again(self, db_session, mailer):
        org = await _org(db_session)
        await _member(db_session, org)
        await _profile(db_session, org, [_starting_today()])
        mailer.fail_next = 1

        assert await reminders.send_event_count_reminders(db_session, org) == 0
        assert await _claims(db_session, org) == []
        assert await reminders.send_event_count_reminders(db_session, org) == 1
        assert len(mailer.sends) == 1

    async def test_a_claim_held_elsewhere_sends_nothing(self, db_session, mailer):
        org = await _org(db_session)
        member = await _member(db_session, org)
        requirement = _starting_today()
        await _profile(db_session, org, [requirement])
        quarter = reminder_quarter(requirement, _today())[0]
        db_session.add(
            EventCountReminderSend(
                organization_id=org.id,
                requirement_id="outreach",
                quarter_start=quarter,
                recipient_key=str(member.id),
            )
        )
        await db_session.flush()

        assert await reminders.send_event_count_reminders(db_session, org) == 0
        assert mailer.sends == []
