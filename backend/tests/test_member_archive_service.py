"""
Tests for the member archive service (app/services/member_archive_service.py).

Covers the auto-archive gate (only dropped members, and only once every piece
of department property is returned and clearances are closed), the archive
transition itself, and reactivation — including the membership-number reclaim
rules. The DB session and side-effect collaborators (audit log, email) are
mocked, so the suite needs no MySQL.
"""

from datetime import date
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock
from uuid import uuid4

import pytest

from app.models.user import UserStatus
from app.schemas.organization import RejoinServiceCredit
from app.services import member_archive_service as svc


@pytest.fixture(autouse=True)
def _department_today(monkeypatch):
    """The service asks the org for its date; answer with the same
    ``date.today()`` the fixtures here are built from."""
    for module in (
        "app.services.member_service_history_service",
        "app.services.member_archive_service",
    ):
        monkeypatch.setattr(
            f"{module}.resolve_org_today", AsyncMock(return_value=date.today())
        )


def _result(scalar_one=None, scalar=None, scalars_all=None):
    r = MagicMock()
    r.scalar_one_or_none.return_value = scalar_one
    r.scalar.return_value = scalar
    r.scalars.return_value.all.return_value = scalars_all or []
    return r


def _db(*results):
    db = MagicMock()
    db.execute = AsyncMock(side_effect=list(results))
    db.commit = AsyncMock()
    return db


def _member(status, **kw):
    return SimpleNamespace(
        id=kw.get("id", str(uuid4())),
        status=status,
        full_name=kw.get("full_name", "Jane Smith"),
        display_name=kw.get("display_name", kw.get("full_name", "Jane Smith")),
        username=kw.get("username", "jsmith"),
        membership_number=kw.get("membership_number"),
        previous_membership_number=kw.get("previous_membership_number"),
        archived_at=None,
        member_status="regular",
        membership_type="active",
        status_changed_at=None,
        status_change_reason=None,
    )


@pytest.fixture(autouse=True)
def history_record_sync(monkeypatch):
    """The past-member record is updated from the database, which these tests
    script call by call; test_history_member_sync.py covers it for real."""
    returned = AsyncMock()
    monkeypatch.setattr(svc.HistoryMemberSync, "member_returned", returned)
    return returned


@pytest.fixture(autouse=True)
def _quiet_side_effects(monkeypatch):
    """Neutralise the audit-log and email collaborators for every test."""
    import app.core.audit as audit

    monkeypatch.setattr(audit, "log_audit_event", AsyncMock())

    import app.services.email_service as email_service

    monkeypatch.setattr(email_service, "EmailService", MagicMock())
    monkeypatch.setattr(
        email_service, "wrap_email_body", lambda org, title, body, **_kwargs: body
    )

    # The Member Archived switch is read between the scripted org and admin
    # lookups; answer it here so those keep their order.
    from app.services.email_template_service import EmailTemplateService

    monkeypatch.setattr(
        EmailTemplateService, "is_switched_off", AsyncMock(return_value=False)
    )


class TestAutoArchiveGate:
    async def test_skips_unknown_member(self):
        db = _db(_result(scalar_one=None))
        assert await svc.check_and_auto_archive(db, "u", "o") is None

    async def test_skips_active_member(self):
        db = _db(_result(scalar_one=_member(UserStatus.ACTIVE)))
        assert await svc.check_and_auto_archive(db, "u", "o") is None
        # Only the member lookup ran — no property scans for non-dropped members.
        assert db.execute.await_count == 1

    async def test_skips_when_assignment_remains(self):
        db = _db(
            _result(scalar_one=_member(UserStatus.DROPPED_VOLUNTARY)),
            _result(scalar_one="assignment-id"),
        )
        assert await svc.check_and_auto_archive(db, "u", "o") is None

    async def test_skips_when_checkout_remains(self):
        db = _db(
            _result(scalar_one=_member(UserStatus.DROPPED_VOLUNTARY)),
            _result(scalar_one=None),
            _result(scalar_one="checkout-id"),
        )
        assert await svc.check_and_auto_archive(db, "u", "o") is None

    async def test_skips_when_issuance_remains(self):
        db = _db(
            _result(scalar_one=_member(UserStatus.DROPPED_INVOLUNTARY)),
            _result(scalar_one=None),
            _result(scalar_one=None),
            _result(scalar_one="issuance-id"),
        )
        assert await svc.check_and_auto_archive(db, "u", "o") is None

    async def test_skips_when_clearance_open(self):
        db = _db(
            _result(scalar_one=_member(UserStatus.DROPPED_VOLUNTARY)),
            _result(scalar_one=None),
            _result(scalar_one=None),
            _result(scalar_one=None),
            _result(scalar_one="clearance-id"),
        )
        assert await svc.check_and_auto_archive(db, "u", "o") is None


class TestAutoArchiveTransition:
    async def test_archives_when_everything_is_returned(self):
        member = _member(UserStatus.DROPPED_VOLUNTARY)
        db = _db(
            _result(scalar_one=member),  # member lookup
            _result(scalar_one=None),  # assignments
            _result(scalar_one=None),  # checkouts
            _result(scalar_one=None),  # issuances
            _result(scalar_one=None),  # clearances
            _result(scalars_all=[]),  # NFC cards to sync: none
            _result(scalar_one=None),  # org lookup (email path)
            _result(scalars_all=[]),  # admins (none → no email)
        )
        info = await svc.check_and_auto_archive(db, member.id, "org")
        assert info is not None
        assert member.status == UserStatus.ARCHIVED
        assert member.archived_at is not None
        assert info["previous_status"] == UserStatus.DROPPED_VOLUNTARY.value
        assert info["new_status"] == UserStatus.ARCHIVED.value
        db.commit.assert_awaited()

    async def test_the_archived_member_is_not_named_as_the_one_who_did_it(
        self, monkeypatch
    ):
        """The history read "by <the member>" for an archive nobody made."""
        audit = AsyncMock()
        monkeypatch.setattr("app.core.audit.log_audit_event", audit)
        member = _member(UserStatus.DROPPED_VOLUNTARY)
        db = _db(
            _result(scalar_one=member),
            _result(scalar_one=None),
            _result(scalar_one=None),
            _result(scalar_one=None),
            _result(scalar_one=None),
            _result(scalars_all=[]),  # NFC cards to sync: none
            _result(scalar_one=None),  # org lookup
            _result(scalars_all=[]),
        )

        await svc.check_and_auto_archive(db, member.id, "org")

        assert audit.await_args is not None
        logged = audit.await_args.kwargs
        assert logged["event_data"]["target_user_id"] == member.id
        assert logged.get("user_id") is None
        assert logged["organization_id"] == "org"
        assert logged["username"] == "system"


class TestTheArchiveNoticeIsTheTemplate:
    async def _archive(self, monkeypatch, switched_off):
        import app.services.email_service as email_service
        from app.services.email_template_service import EmailTemplateService

        sends = []

        class Recorder:
            def __init__(self, _org):
                pass

            async def send_email(self, **kwargs):
                sends.append(kwargs)
                return 1, 0

        monkeypatch.setattr(email_service, "EmailService", Recorder)
        monkeypatch.setattr(
            EmailTemplateService,
            "is_switched_off",
            AsyncMock(return_value=switched_off),
        )
        monkeypatch.setattr(
            EmailTemplateService, "get_template", AsyncMock(return_value=None)
        )
        admin = SimpleNamespace(
            id="qm-1",
            email="qm@example.test",
            positions=[SimpleNamespace(slug="quartermaster")],
            notification_preferences=None,
        )
        member = _member(UserStatus.DROPPED_VOLUNTARY, display_name="Jane <Q>")
        db = _db(
            _result(scalar_one=member),
            _result(scalar_one=None),
            _result(scalar_one=None),
            _result(scalar_one=None),
            _result(scalar_one=None),
            _result(scalars_all=[]),  # NFC cards to sync: none
            _result(scalars_all=[]),  # IP exceptions to close: none
            _result(scalar_one=None),  # org lookup
            _result(scalars_all=[admin]),
        )
        info = await svc.check_and_auto_archive(db, member.id, "org")
        return info, sends

    async def test_the_admins_get_the_member_archived_template(self, monkeypatch):
        info, sends = await self._archive(monkeypatch, switched_off=False)

        assert info is not None
        assert [s["to_emails"] for s in sends] == [["qm@example.test"]]
        assert sends[0]["subject"].startswith("Member Archived: Jane <Q>")
        assert "Jane &lt;Q&gt;" in sends[0]["html_body"]
        assert "Dropped Voluntary" in sends[0]["html_body"]
        assert sends[0]["template_type"] == "member_archived"

    async def test_a_switched_off_template_archives_without_an_email(self, monkeypatch):
        info, sends = await self._archive(monkeypatch, switched_off=True)

        assert info is not None
        assert sends == []


class _FakeHistory:
    """Stands in for MemberServiceHistoryService; stints are tested on their own."""

    instances: list = []

    def __init__(self, db):
        self.get_rejoin_default = AsyncMock(return_value=RejoinServiceCredit.CONTINUE)
        self.record_rejoin = AsyncMock()
        _FakeHistory.instances.append(self)


@pytest.fixture(autouse=True)
def _fake_history(monkeypatch):
    _FakeHistory.instances = []
    monkeypatch.setattr(svc, "MemberServiceHistoryService", _FakeHistory)


class TestReactivate:
    async def test_member_not_found(self):
        db = _db(_result(scalar_one=None))
        with pytest.raises(ValueError, match="not found"):
            await svc.reactivate_member(db, "u", "o", "admin")

    async def test_rejects_non_archived_member(self):
        db = _db(_result(scalar_one=_member(UserStatus.ACTIVE)))
        with pytest.raises(ValueError, match="Only archived members"):
            await svc.reactivate_member(db, "u", "o", "admin")

    async def test_reactivates_and_restores_free_membership_number(self):
        member = _member(
            UserStatus.ARCHIVED,
            membership_number=None,
            previous_membership_number="M-042",
        )
        db = _db(
            _result(scalar_one=member),
            _result(scalar=0),  # no conflict — number is free
            _result(scalar_one=None),  # performer lookup (audit)
        )
        info = await svc.reactivate_member(db, member.id, "org", "admin")
        assert member.status == UserStatus.ACTIVE
        assert member.membership_number == "M-042"
        assert member.previous_membership_number is None
        assert info["new_status"] == UserStatus.ACTIVE.value

    async def test_keeps_previous_number_when_taken(self):
        # The old number now belongs to someone else: nothing is restored, and
        # the previous number is preserved as the record of what it was.
        member = _member(
            UserStatus.ARCHIVED,
            membership_number=None,
            previous_membership_number="M-042",
        )
        db = _db(
            _result(scalar_one=member),
            _result(scalar=1),  # conflict — number is taken
            _result(scalar_one=None),
        )
        await svc.reactivate_member(db, member.id, "org", "admin")
        assert member.status == UserStatus.ACTIVE
        assert member.membership_number is None
        assert member.previous_membership_number == "M-042"

    async def test_keeps_current_number_untouched(self):
        member = _member(UserStatus.ARCHIVED, membership_number="M-007")
        db = _db(
            _result(scalar_one=member),
            _result(scalar_one=None),  # performer lookup
        )
        await svc.reactivate_member(db, member.id, "org", "admin", reason="Returned")
        assert member.membership_number == "M-007"
        assert member.status_change_reason == "Returned"

    async def test_opens_a_stint_before_the_status_changes(self):
        # A member with no recorded stints has their earlier service inferred
        # from the status they are leaving, so the stint must be written while
        # they are still archived.
        member = _member(UserStatus.ARCHIVED, membership_number="M-007")
        db = _db(_result(scalar_one=member), _result(scalar_one=None))
        seen = []

        async def _record(m, *_args, **_kwargs):
            seen.append(m.status)

        class _Recording(_FakeHistory):
            def __init__(self, db):
                super().__init__(db)
                self.record_rejoin = AsyncMock(side_effect=_record)

        import app.services.member_archive_service as module

        with pytest.MonkeyPatch.context() as mp:
            mp.setattr(module, "MemberServiceHistoryService", _Recording)
            await svc.reactivate_member(db, member.id, "org", "admin")

        assert seen == [UserStatus.ARCHIVED]
        assert member.status == UserStatus.ACTIVE
        history = _FakeHistory.instances[-1]
        history.get_rejoin_default.assert_awaited_once_with("org")
        assert history.record_rejoin.await_args.args[2] == RejoinServiceCredit.CONTINUE

    async def test_an_explicit_restart_skips_the_department_default(self):
        from datetime import date

        member = _member(UserStatus.ARCHIVED, membership_number="M-007")
        db = _db(_result(scalar_one=member), _result(scalar_one=None))

        info = await svc.reactivate_member(
            db,
            member.id,
            "org",
            "admin",
            service_credit=RejoinServiceCredit.RESTART,
            rejoin_date=date(2026, 9, 1),
            previous_service_end=date(2021, 5, 31),
        )

        history = _FakeHistory.instances[-1]
        history.get_rejoin_default.assert_not_awaited()
        call = history.record_rejoin.await_args
        assert call.args[1] == date(2026, 9, 1)
        assert call.args[2] == RejoinServiceCredit.RESTART
        assert call.kwargs["previous_service_end"] == date(2021, 5, 31)
        assert info["service_credit"] == "restart"

    async def test_a_refused_stint_leaves_the_member_archived(self):
        member = _member(UserStatus.ARCHIVED, membership_number="M-007")
        db = _db(_result(scalar_one=member))

        class _Refusing(_FakeHistory):
            def __init__(self, db):
                super().__init__(db)
                self.record_rejoin = AsyncMock(side_effect=ValueError("bad date"))

        import app.services.member_archive_service as module

        with pytest.MonkeyPatch.context() as mp:
            mp.setattr(module, "MemberServiceHistoryService", _Refusing)
            with pytest.raises(ValueError, match="bad date"):
                await svc.reactivate_member(db, member.id, "org", "admin")
        assert member.status == UserStatus.ARCHIVED
        db.commit.assert_not_awaited()
