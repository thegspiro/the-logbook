"""An erased member's notifications (owner decision 2026-12-02).

On anonymisation and permanent delete, the member's own notifications are
deleted, and their name in everyone else's subject and text reads "Former
member". Other people's names, a longer name that only starts with theirs,
and another department's notifications are left alone.
"""

import uuid
from datetime import UTC, datetime
from types import SimpleNamespace
from unittest.mock import AsyncMock
from uuid import UUID

import pytest
from sqlalchemy import select

from app.api.v1.endpoints import users as users_endpoint
from app.models.notification import NotificationChannel, NotificationLog
from app.models.user import Organization, User, UserStatus
from app.services.member_anonymization_service import MemberAnonymizationService
from app.services.notification_erasure import member_name_forms
from tests.fake_request import fake_request

pytestmark = pytest.mark.integration


async def _world(db):
    org = Organization(name="Notice FD", slug=f"notice-{uuid.uuid4().hex[:8]}")
    elsewhere = Organization(name="Other FD", slug=f"other-{uuid.uuid4().hex[:8]}")
    db.add_all([org, elsewhere])
    await db.flush()

    def member(first, last, org_id=org.id, **overrides):
        suffix = uuid.uuid4().hex[:8]
        fields = dict(
            id=str(uuid.uuid4()),
            organization_id=org_id,
            username=f"m-{suffix}",
            email=f"m-{suffix}@example.org",
            first_name=first,
            last_name=last,
            status=UserStatus.ACTIVE,
        )
        fields.update(overrides)
        return User(**fields)

    jane = member(
        "Jane",
        "Doe",
        preferred_name="Jamie",
        status=UserStatus.ARCHIVED,
        deleted_at=datetime.now(UTC),
    )
    officer = member("Sam", "Captain")
    other_officer = member("Ann", "Chief", org_id=elsewhere.id)
    db.add_all([jane, officer, other_officer])
    await db.flush()

    def notice(recipient, subject, message, org_id=org.id):
        row = NotificationLog(
            id=str(uuid.uuid4()),
            organization_id=org_id,
            recipient_id=recipient.id,
            channel=NotificationChannel.IN_APP,
            category="test",
            subject=subject,
            message=message,
            delivered=True,
        )
        db.add(row)
        return row

    rows = SimpleNamespace(
        own=notice(jane, "Your request was approved", "Approved by Sam Captain."),
        named=notice(
            officer,
            "Waiver request — Jane Doe, Company Drill",
            "jane doe asked to be excused. Roster: Doe, Jane.",
        ),
        preferred=notice(officer, "Jamie Doe signed up", "Jamie Doe took a seat."),
        someone_else=notice(
            officer, "Waiver request — Jane Doerr", "Jane Doerr asked."
        ),
        no_name=notice(officer, "Low stock", "Gloves are below par."),
        other_department=notice(
            other_officer, "Jane Doe visited", "Jane Doe was here.", elsewhere.id
        ),
    )
    await db.flush()
    return SimpleNamespace(org=org, jane=jane, officer=officer, rows=rows)


async def _fresh(db, row_id):
    return (
        await db.execute(
            select(NotificationLog)
            .where(NotificationLog.id == row_id)
            .execution_options(populate_existing=True)
        )
    ).scalar_one_or_none()


async def _assert_erased(db, w):
    assert await _fresh(db, w.rows.own.id) is None
    named = await _fresh(db, w.rows.named.id)
    assert named.subject == "Waiver request — Former member, Company Drill"
    assert named.message == (
        "Former member asked to be excused. Roster: Former member."
    )
    preferred = await _fresh(db, w.rows.preferred.id)
    assert (preferred.subject, preferred.message) == (
        "Former member signed up",
        "Former member took a seat.",
    )
    kept = {
        "someone_else": ("Waiver request — Jane Doerr", "Jane Doerr asked."),
        "no_name": ("Low stock", "Gloves are below par."),
        "other_department": ("Jane Doe visited", "Jane Doe was here."),
    }
    for name, expected in kept.items():
        row = await _fresh(db, getattr(w.rows, name).id)
        assert (row.subject, row.message) == expected, name


class TestTheNameForms:
    def test_a_member_is_matched_by_full_names_only(self):
        user = User(first_name="Jane", middle_name="Q", last_name="Doe")

        assert member_name_forms(user) == ["Jane Q Doe", "Doe, Jane", "Jane Doe"]

    def test_a_single_word_is_never_a_form(self):
        assert member_name_forms(User(first_name="Jane", last_name="")) == []
        assert "Doe" not in member_name_forms(
            User(first_name="", last_name="Doe", preferred_name="JD")
        )


class TestAnonymisation:
    async def test_own_notices_go_and_the_name_reads_former_member(self, db_session):
        w = await _world(db_session)

        summary = await MemberAnonymizationService(db_session).anonymize_member(w.jane)
        await db_session.flush()

        await _assert_erased(db_session, w)
        assert summary["notifications_deleted"] == 1
        assert summary["notifications_scrubbed"] == 2


class TestPermanentDelete:
    async def test_own_notices_go_and_the_name_reads_former_member(
        self, db_session, monkeypatch
    ):
        w = await _world(db_session)
        audit = AsyncMock()
        monkeypatch.setattr(users_endpoint, "log_audit_event", audit)
        monkeypatch.setattr(
            users_endpoint, "_enforce_account_reset_ceiling", AsyncMock()
        )
        monkeypatch.setattr(
            users_endpoint, "assert_not_last_administrator", AsyncMock()
        )

        await users_endpoint.delete_user(
            user_id=UUID(w.jane.id),
            hard=True,
            db=db_session,
            current_user=SimpleNamespace(
                id=w.officer.id, organization_id=w.org.id, username="sam"
            ),
            request=fake_request(),
        )

        await _assert_erased(db_session, w)
        deleted = next(
            call.kwargs["event_data"]
            for call in audit.await_args_list
            if call.kwargs["event_type"] == "user_hard_deleted"
        )
        assert (
            deleted["notifications_deleted"],
            deleted["notifications_scrubbed"],
        ) == (
            1,
            2,
        )


class TestASubjectAtTheColumnLimit:
    """Senders cut a subject at exactly the column's 500 characters, and
    "Former member" is longer than most names. Written back unshortened, the
    subject overflowed the column, strict mode refused the UPDATE, and the
    anonymisation or permanent delete failed with it (NOTIF2-33)."""

    async def test_the_scrubbed_subject_still_fits_the_column(self, db_session):
        w = await _world(db_session)
        limit = NotificationLog.__table__.c.subject.type.length
        subject = "x" * (limit - len(" Jane Doe")) + " Jane Doe"
        full = NotificationLog(
            id=str(uuid.uuid4()),
            organization_id=w.org.id,
            recipient_id=w.officer.id,
            channel=NotificationChannel.IN_APP,
            category="test",
            subject=subject,
            message="Filed for Jane Doe.",
            delivered=True,
        )
        db_session.add(full)
        await db_session.flush()

        await MemberAnonymizationService(db_session).anonymize_member(w.jane)
        await db_session.flush()

        row = await _fresh(db_session, full.id)
        assert len(row.subject) == limit
        assert (
            row.subject == ("x" * (limit - len(" Jane Doe")) + " Former member")[:limit]
        )
        assert row.message == "Filed for Former member."
