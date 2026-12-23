"""
Tests for the IP security approval workflow (app/services/ip_security_service.py).

Focus: the IT-admin actions (approve / reject / revoke) and the exception
audit-log read are scoped to the admin's own organization, so an admin in
org A cannot action or read another org's exception by guessing its ID
(cross-org IDOR regression). DB mocked; no MySQL.
"""

from datetime import datetime, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock

import pytest

from app.models.ip_security import IPExceptionApprovalStatus
from app.models.user import UserStatus
from app.services.ip_security_service import IPSecurityService
from app.services.separation_of_duties import SeparationOfDutiesError


def _exception(**kw):
    """A stand-in IPException the service mutates in place."""
    return SimpleNamespace(
        id=kw.get("id", "exc-1"),
        organization_id=kw.get("organization_id", "org-A"),
        user_id=kw.get("user_id", "user-1"),
        # NOT NULL on the model: whoever filed the request.
        requested_by=kw.get("requested_by", kw.get("user_id", "user-1")),
        ip_address="203.0.113.7",
        approval_status=kw.get("status", IPExceptionApprovalStatus.PENDING),
        requested_duration_days=kw.get("requested_duration_days", 30),
        approved_by=None,
        approved_at=None,
        approval_notes=None,
        approved_duration_days=None,
        valid_from=None,
        valid_until=None,
        rejected_by=None,
        rejected_at=None,
        rejection_reason=None,
        revoked_by=None,
        revoked_at=None,
        revoke_reason=None,
        days_remaining=lambda: 5,
    )


def _db(found, member_status=UserStatus.ACTIVE):
    """A mocked AsyncSession whose lookup returns `found` (or None)."""
    db = MagicMock()
    result = MagicMock()
    result.scalar_one_or_none.return_value = found
    status = MagicMock()
    status.scalar_one_or_none.return_value = member_status
    db.execute = AsyncMock(
        side_effect=lambda query: (
            status if "FROM users" in str(query) else result  # the member's status
        )
    )
    db.add = MagicMock()
    db.commit = AsyncMock()
    db.refresh = AsyncMock()
    return db


def _executed_sql(db):
    """Compile the SELECT passed to db.execute with literal bind values."""
    stmt = db.execute.call_args.args[0]
    return str(stmt.compile(compile_kwargs={"literal_binds": True}))


@pytest.fixture
def svc():
    return IPSecurityService()


class TestApproveExceptionOrgScoping:
    async def test_approves_own_org_exception(self, svc):
        exc = _exception(organization_id="org-A")
        db = _db(exc)
        out = await svc.approve_exception(
            db=db, exception_id="exc-1", admin_id="admin-A", organization_id="org-A"
        )
        assert out.approval_status == IPExceptionApprovalStatus.APPROVED
        assert out.approved_by == "admin-A"
        db.commit.assert_awaited()

    async def test_lookup_is_org_scoped(self, svc):
        db = _db(_exception(organization_id="org-A"))
        await svc.approve_exception(
            db=db, exception_id="exc-1", admin_id="admin-A", organization_id="org-A"
        )
        sql = _executed_sql(db)
        assert "organization_id" in sql
        assert "org-A" in sql

    async def test_cross_org_lookup_is_rejected(self, svc):
        # Org-scoped query finds nothing for a foreign exception → not found.
        db = _db(None)
        with pytest.raises(ValueError, match="Exception not found"):
            await svc.approve_exception(
                db=db,
                exception_id="exc-1",
                admin_id="admin-B",
                organization_id="org-B",
            )
        db.commit.assert_not_awaited()

    async def test_non_pending_cannot_be_approved(self, svc):
        exc = _exception(status=IPExceptionApprovalStatus.APPROVED)
        with pytest.raises(ValueError, match="not pending"):
            await svc.approve_exception(
                db=_db(exc),
                exception_id="exc-1",
                admin_id="admin-A",
                organization_id="org-A",
            )

    async def test_duration_is_capped(self, svc):
        exc = _exception(requested_duration_days=9999)
        out = await svc.approve_exception(
            db=_db(exc),
            exception_id="exc-1",
            admin_id="admin-A",
            organization_id="org-A",
        )
        assert out.approved_duration_days == 90


class TestApproveExceptionNeedsASecondPerson:
    """W74-5: an administrator could approve an exception for themselves, or
    one they filed, at once. Owner decision: a second person approves, with no
    exception for a one-admin department."""

    async def test_an_admin_cannot_approve_their_own_exception(self, svc):
        db = _db(_exception(user_id="admin-A"))
        with pytest.raises(SeparationOfDutiesError):
            await svc.approve_exception(
                db=db, exception_id="exc-1", admin_id="admin-A", organization_id="org-A"
            )
        db.commit.assert_not_awaited()

    async def test_an_admin_cannot_approve_one_they_filed_for_someone(self, svc):
        db = _db(_exception(user_id="user-1", requested_by="admin-A"))
        with pytest.raises(SeparationOfDutiesError):
            await svc.approve_exception(
                db=db, exception_id="exc-1", admin_id="admin-A", organization_id="org-A"
            )
        db.commit.assert_not_awaited()

    async def test_another_admin_approves_it(self, svc):
        out = await svc.approve_exception(
            db=_db(_exception(user_id="admin-A")),
            exception_id="exc-1",
            admin_id="admin-B",
            organization_id="org-A",
        )
        assert out.approved_by == "admin-B"


class TestRejectExceptionOrgScoping:
    async def test_rejects_own_org_exception(self, svc):
        exc = _exception()
        db = _db(exc)
        out = await svc.reject_exception(
            db=db,
            exception_id="exc-1",
            admin_id="admin-A",
            organization_id="org-A",
            rejection_reason="not justified",
        )
        assert out.approval_status == IPExceptionApprovalStatus.REJECTED
        assert "organization_id" in _executed_sql(db)

    async def test_cross_org_lookup_is_rejected(self, svc):
        with pytest.raises(ValueError, match="Exception not found"):
            await svc.reject_exception(
                db=_db(None),
                exception_id="exc-1",
                admin_id="admin-B",
                organization_id="org-B",
                rejection_reason="x",
            )

    async def test_reason_required(self, svc):
        with pytest.raises(ValueError, match="Rejection reason is required"):
            await svc.reject_exception(
                db=_db(_exception()),
                exception_id="exc-1",
                admin_id="admin-A",
                organization_id="org-A",
                rejection_reason="",
            )


class TestRevokeExceptionOrgScoping:
    async def test_revokes_own_org_exception(self, svc):
        exc = _exception(status=IPExceptionApprovalStatus.APPROVED)
        db = _db(exc)
        out = await svc.revoke_exception(
            db=db,
            exception_id="exc-1",
            admin_id="admin-A",
            organization_id="org-A",
            revoke_reason="travel ended",
        )
        assert out.approval_status == IPExceptionApprovalStatus.REVOKED
        assert "organization_id" in _executed_sql(db)

    async def test_cross_org_lookup_is_rejected(self, svc):
        with pytest.raises(ValueError, match="Exception not found"):
            await svc.revoke_exception(
                db=_db(None),
                exception_id="exc-1",
                admin_id="admin-B",
                organization_id="org-B",
                revoke_reason="x",
            )

    async def test_only_approved_can_be_revoked(self, svc):
        exc = _exception(status=IPExceptionApprovalStatus.PENDING)
        with pytest.raises(ValueError, match="Can only revoke approved"):
            await svc.revoke_exception(
                db=_db(exc),
                exception_id="exc-1",
                admin_id="admin-A",
                organization_id="org-A",
                revoke_reason="x",
            )


class TestQueryOrgScoping:
    """The admin list/query helpers must always filter by org."""

    def _db_returning(self, rows):
        db = MagicMock()
        result = MagicMock()
        result.scalars.return_value.all.return_value = rows
        db.execute = AsyncMock(return_value=result)
        return db

    async def test_pending_requests_is_org_scoped(self, svc):
        db = self._db_returning([])
        await svc.get_pending_requests(db=db, organization_id="org-A")
        sql = _executed_sql(db)
        assert "organization_id" in sql
        assert "org-A" in sql

    async def test_pending_requests_requires_org(self, svc):
        # organization_id is a required positional — omitting it is a TypeError,
        # not a silent all-orgs query.
        with pytest.raises(TypeError):
            await svc.get_pending_requests(db=self._db_returning([]))

    async def test_allowed_ips_is_org_scoped(self, svc):
        db = self._db_returning(["203.0.113.7", "198.51.100.9"])
        out = await svc.get_all_active_allowed_ips(db=db, organization_id="org-A")
        assert out == {"203.0.113.7", "198.51.100.9"}
        sql = _executed_sql(db)
        assert "organization_id" in sql
        assert "org-A" in sql
        # Still scoped to active, approved allowlist exceptions.
        assert "allowlist" in sql.lower() or "exception_type" in sql.lower()

    async def test_allowed_ips_requires_org(self, svc):
        with pytest.raises(TypeError):
            await svc.get_all_active_allowed_ips(db=self._db_returning([]))


class TestGetExceptionById:
    async def test_returns_exception_in_org(self, svc):
        exc = _exception(organization_id="org-A")
        db = _db(exc)
        out = await svc.get_exception_by_id(
            db=db, exception_id="exc-1", organization_id="org-A"
        )
        assert out is exc
        sql = _executed_sql(db)
        assert "organization_id" in sql
        assert "org-A" in sql

    async def test_returns_none_for_foreign_or_missing(self, svc):
        out = await svc.get_exception_by_id(
            db=_db(None), exception_id="exc-1", organization_id="org-B"
        )
        assert out is None


class TestExpireOldExceptions:
    async def test_marks_expired_and_counts(self, svc):
        past = datetime(2020, 1, 1, tzinfo=timezone.utc)
        exc1 = _exception(id="e1", status=IPExceptionApprovalStatus.APPROVED)
        exc2 = _exception(id="e2", status=IPExceptionApprovalStatus.APPROVED)
        exc1.valid_until = past
        exc2.valid_until = past

        db = MagicMock()
        result = MagicMock()
        result.scalars.return_value.all.return_value = [exc1, exc2]
        db.execute = AsyncMock(return_value=result)
        db.add = MagicMock()
        db.commit = AsyncMock()
        db.refresh = AsyncMock()

        count = await svc.expire_old_exceptions(db=db)
        assert count == 2
        assert exc1.approval_status == IPExceptionApprovalStatus.EXPIRED
        assert exc2.approval_status == IPExceptionApprovalStatus.EXPIRED
        db.commit.assert_awaited()

    async def test_no_expired_returns_zero(self, svc):
        db = MagicMock()
        result = MagicMock()
        result.scalars.return_value.all.return_value = []
        db.execute = AsyncMock(return_value=result)
        db.commit = AsyncMock()
        count = await svc.expire_old_exceptions(db=db)
        assert count == 0


class TestAuditLogOrgScoping:
    async def test_audit_log_query_is_org_scoped(self, svc):
        db = MagicMock()
        result = MagicMock()
        result.scalars.return_value.all.return_value = []
        db.execute = AsyncMock(return_value=result)
        await svc.get_exception_audit_log(
            db=db, exception_id="exc-1", organization_id="org-A"
        )
        sql = _executed_sql(db)
        # Joins to the parent exception and filters on its org.
        assert "organization_id" in sql
        assert "org-A" in sql


class TestAddBlockedCountry:
    """country_code is unique, and remove_blocked_country soft-deletes
    (sets is_blocked=False, never deletes the row) — a country blocked,
    then unblocked, then re-blocked must update the existing row rather
    than insert a second one and hit the unique constraint."""

    async def test_reblocking_an_unblocked_country_updates_in_place(self, svc):
        existing = SimpleNamespace(
            id="rule-1",
            country_code="RU",
            country_name="Russia",
            is_blocked=False,
            reason="old reason",
            risk_level="low",
            created_by="admin-1",
            updated_by=None,
        )
        db = _db(existing)

        rule = await svc.add_blocked_country(
            db=db,
            country_code="ru",
            reason="renewed threat intel",
            admin_id="admin-2",
            risk_level="critical",
        )

        db.add.assert_not_called()
        assert rule is existing
        assert existing.is_blocked is True
        assert existing.reason == "renewed threat intel"
        assert existing.risk_level == "critical"
        assert existing.updated_by == "admin-2"

    async def test_blocking_a_new_country_inserts(self, svc):
        db = _db(None)

        await svc.add_blocked_country(
            db=db,
            country_code="kp",
            reason="initial block",
            admin_id="admin-1",
            risk_level="high",
        )

        db.add.assert_called_once()
        inserted = db.add.call_args.args[0]
        assert inserted.country_code == "KP"
        assert inserted.is_blocked is True
