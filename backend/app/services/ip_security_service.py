"""
IP Security Service

Manages IP exceptions with IT administrator approval workflow.

Zero-Trust Model:
- Users request IP exceptions for themselves
- IT administrators review and approve/reject requests
- All exceptions have mandatory time limits
- All actions are logged for audit
"""

import ipaddress
import json
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional, Sequence, Set

from loguru import logger
from sqlalchemy import and_, func, not_, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.geoip import get_geoip_service
from app.models.ip_security import (
    BlockedAccessAttempt,
    CountryBlockRule,
    IPException,
    IPExceptionApprovalStatus,
    IPExceptionAuditLog,
    IPExceptionType,
)
from app.models.user import ACTIVE_ACCOUNT_STATUSES, User
from app.services.separation_of_duties import assert_different_person

# Maximum allowed exception duration (in days)
MAX_EXCEPTION_DURATION_DAYS = 90


def host_identity(ip_address: str) -> str:
    """One string per host, whatever spelling of its address is given.

    A dual-stack listener reports an IPv4 peer as ``::ffff:a.b.c.d``, and
    before W74 an exception was stored exactly as typed, so a stored approval
    can hold any of the many spellings of one address: ``::ffff:c633:64d1``,
    ``0:0:0:0:0:ffff:c633:64d1``, upper case, leading zeros. They are reduced
    to the canonical form, with an IPv4-mapped IPv6 address (RFC 4291 section
    2.5.5.2) reduced to the IPv4 address it is. Other IPv6 prefixes that
    embed IPv4 bits (``::a.b.c.d``, NAT64's ``64:ff9b::/96``) are other hosts
    and keep their IPv6 form. Unparseable input is its own identity.
    """
    try:
        parsed = ipaddress.ip_address(ip_address.strip())
    except ValueError:
        return ip_address
    if isinstance(parsed, ipaddress.IPv6Address) and parsed.ipv4_mapped is not None:
        return str(parsed.ipv4_mapped)
    return str(parsed)


def _live_or_pending() -> Any:
    """A request still waiting, or an approval whose window has not ended.

    The daily sweep is what marks an approval EXPIRED, so for up to a day
    after ``valid_until`` an approval still reads APPROVED. Treating that as
    live refused a member's renewal for the same address ("an active or
    pending exception already exists") and listed the lapsed one as current.
    The allow decision itself already compares ``valid_until``.
    """
    return or_(
        IPException.approval_status == IPExceptionApprovalStatus.PENDING,
        and_(
            IPException.approval_status == IPExceptionApprovalStatus.APPROVED,
            IPException.valid_until > datetime.now(timezone.utc),
        ),
    )


def has_effective_status(status: IPExceptionApprovalStatus) -> Any:
    """The rows whose badge reads *status*: a lapsed approval is expired.

    The SQL form of ``IPExceptionResponse.effective_status``; the two, and
    ``_live_or_pending`` above, must move together.
    """
    lapsed = and_(
        IPException.approval_status == IPExceptionApprovalStatus.APPROVED,
        IPException.valid_until <= datetime.now(timezone.utc),
    )
    if status == IPExceptionApprovalStatus.EXPIRED:
        return or_(IPException.approval_status == status, lapsed)
    if status == IPExceptionApprovalStatus.APPROVED:
        return and_(IPException.approval_status == status, not_(lapsed))
    return IPException.approval_status == status


class IPSecurityService:
    """
    Service for managing IP-based security controls with approval workflow.

    All IP exceptions require:
    1. User-specific association
    2. IT administrator approval
    3. Defined time period (no permanent exceptions)
    """

    # ============================================
    # User: Request IP Exception
    # ============================================

    async def request_ip_exception(
        self,
        db: AsyncSession,
        user_id: str,
        organization_id: str,
        ip_address: str,
        reason: str,
        requested_duration_days: int,
        use_case: str,
        description: Optional[str] = None,
        requester_ip: Optional[str] = None,
    ) -> IPException:
        """
        Submit a request for an IP exception (user action).

        The request will be pending until approved by an IT administrator.

        Args:
            user_id: ID of the user this exception is for
            organization_id: Organization ID
            ip_address: IP address to allow
            reason: Justification for the exception (required)
            requested_duration_days: How many days access is needed
            use_case: Type of use case (travel, remote_work, vpn, etc.)
            description: Additional details
            requester_ip: IP address of the requester (for audit)

        Returns:
            Created IPException with PENDING status

        Raises:
            ValueError: If validation fails
        """
        # W74: any string was accepted ("999.1.1.1", "not-an-ip"), and an
        # approved one could never match: exceptions are found by the host
        # the request's client address names
        # (ip_has_active_allowlist_exception), so only a single address can
        # work. It is stored in its canonical spelling.
        try:
            ip_address = str(ipaddress.ip_address(ip_address.strip()))
        except ValueError:
            raise ValueError(
                "Enter a single IPv4 or IPv6 address, such as 203.0.113.50"
            ) from None

        # Validate duration
        if requested_duration_days <= 0:
            raise ValueError("Duration must be at least 1 day")
        if requested_duration_days > MAX_EXCEPTION_DURATION_DAYS:
            raise ValueError(
                f"Duration cannot exceed {MAX_EXCEPTION_DURATION_DAYS} days"
            )

        # A live or pending exception for the same host and member. Compared by
        # host identity, as the allow decision is (SEC8-5): "::ffff:a.b.c.d"
        # is the host "a.b.c.d", and a row stored before W74 keeps whatever
        # spelling was typed, so no SQL equality on the string covers both.
        existing = await db.execute(
            select(IPException.ip_address)
            .where(IPException.user_id == str(user_id))
            .where(_live_or_pending())
        )
        requested_host = host_identity(ip_address)
        if any(
            host_identity(stored) == requested_host for stored in existing.scalars()
        ):
            raise ValueError(
                "An active or pending exception already exists for this IP"
            )

        # Look up country info
        geoip = get_geoip_service()
        country_code = None
        country_name = None
        if geoip:
            geo_info = geoip.lookup_ip(ip_address)
            if geo_info.get("is_private"):
                raise ValueError(
                    "This is a private network address, which is never blocked. "
                    "Enter the public address the connection comes from."
                )
            country_code = geo_info.get("country_code")
            country_name = geo_info.get("country_name")

        # Calculate tentative valid_until (will be confirmed on approval)
        tentative_valid_until = datetime.now(timezone.utc) + timedelta(
            days=requested_duration_days
        )

        # Create the exception request
        exception = IPException(
            ip_address=ip_address,
            exception_type=IPExceptionType.ALLOWLIST,
            reason=reason,
            description=description,
            user_id=user_id,
            organization_id=organization_id,
            requested_duration_days=requested_duration_days,
            valid_until=tentative_valid_until,  # Will be updated on approval
            approval_status=IPExceptionApprovalStatus.PENDING,
            requested_by=user_id,
            country_code=country_code,
            country_name=country_name,
            use_case=use_case,
        )

        db.add(exception)
        await db.commit()
        await db.refresh(exception)

        # Log the request
        await self._log_audit_action(
            db=db,
            exception_id=exception.id,
            action="requested",
            performed_by=user_id,
            ip_address=requester_ip,
            details={
                "ip_address": ip_address,
                "requested_duration_days": requested_duration_days,
                "use_case": use_case,
                "country_code": country_code,
            },
        )

        logger.info(
            f"IP exception requested: {ip_address} for user {user_id}, "
            f"duration: {requested_duration_days} days, use_case: {use_case}"
        )

        return exception

    # ============================================
    # IT Admin: Approve Exception
    # ============================================

    async def approve_exception(
        self,
        db: AsyncSession,
        exception_id: str,
        admin_id: str,
        organization_id: str,
        approved_duration_days: Optional[int] = None,
        approval_notes: Optional[str] = None,
        admin_ip: Optional[str] = None,
    ) -> IPException:
        """
        Approve an IP exception request (IT administrator action).

        Args:
            exception_id: ID of the exception to approve
            admin_id: ID of the IT administrator approving
            organization_id: Admin's org; scopes the lookup to prevent cross-org IDOR
            approved_duration_days: Actual approved duration (defaults to requested)
            approval_notes: Optional notes from the administrator
            admin_ip: IP address of the admin (for audit)

        Returns:
            Updated IPException with APPROVED status

        Raises:
            ValueError: If exception not found or not pending
        """
        # Every read is scoped to the admin's org to prevent cross-org IDOR.
        #
        # The member first, then the request: recording a departure locks the
        # member and then closes their requests, and the other order here would
        # deadlock with it.
        member_id = (
            await db.execute(
                select(IPException.user_id).where(
                    IPException.id == exception_id,
                    IPException.organization_id == str(organization_id),
                )
            )
        ).scalar_one_or_none()
        if member_id is None:
            raise ValueError("Exception not found")
        member_status = (
            await db.execute(
                select(User.status)
                .where(
                    User.id == str(member_id),
                    User.organization_id == str(organization_id),
                    User.deleted_at.is_(None),
                )
                .with_for_update()
            )
        ).scalar_one_or_none()

        # Locked: this is a check-then-write on a security allowlist, and two
        # administrators acting on one request at once would both pass the
        # status check, so an approval and a rejection could each land and leave
        # the row approved with a rejection's attribution beside it.
        result = await db.execute(
            select(IPException)
            .where(
                IPException.id == exception_id,
                IPException.organization_id == str(organization_id),
            )
            .with_for_update()
        )
        exception: IPException | None = result.scalar_one_or_none()

        if not exception:
            raise ValueError("Exception not found")

        if exception.approval_status != IPExceptionApprovalStatus.PENDING:
            raise ValueError(
                f"Exception is not pending (status: {exception.approval_status.value})"
            )

        # W74-5: an administrator could approve an exception for themselves, or
        # one they filed, at once. Owner decision: a second person approves, as
        # for money approvals, with no exception for a one-admin department; it
        # grants the permission to a second member.
        assert_different_person(
            admin_id, exception.user_id, action="approve", record="IP exception"
        )
        assert_different_person(
            admin_id, exception.requested_by, action="approve", record="IP exception"
        )

        # SEC7-7 (owner decision 2026-12-15): only a current member's address
        # may pass the country block. The member is still locked, so an
        # approval and a separation serialize: whichever commits second sees
        # the other.
        if member_status not in ACTIVE_ACCOUNT_STATUSES:
            raise ValueError(
                "This request is for a member who is not active, so it cannot be "
                "approved. Reject it instead."
            )

        # Determine approved duration
        duration = approved_duration_days or exception.requested_duration_days
        if duration > MAX_EXCEPTION_DURATION_DAYS:
            duration = MAX_EXCEPTION_DURATION_DAYS

        # Set validity period
        now = datetime.now(timezone.utc)
        valid_until = now + timedelta(days=duration)

        # Update exception
        exception.approval_status = IPExceptionApprovalStatus.APPROVED
        exception.approved_by = admin_id
        exception.approved_at = now
        exception.approval_notes = approval_notes
        exception.approved_duration_days = duration
        exception.valid_from = now
        exception.valid_until = valid_until

        await db.commit()
        await db.refresh(exception)

        # Log the approval
        await self._log_audit_action(
            db=db,
            exception_id=exception.id,
            action="approved",
            performed_by=admin_id,
            ip_address=admin_ip,
            details={
                "approved_duration_days": duration,
                "valid_from": now.isoformat(),
                "valid_until": valid_until.isoformat(),
                "approval_notes": approval_notes,
            },
        )

        logger.info(
            f"IP exception approved: {exception.ip_address} for user {exception.user_id}, "
            f"approved by {admin_id}, duration: {duration} days"
        )

        return exception

    # ============================================
    # IT Admin: Reject Exception
    # ============================================

    async def reject_exception(
        self,
        db: AsyncSession,
        exception_id: str,
        admin_id: str,
        organization_id: str,
        rejection_reason: str,
        admin_ip: Optional[str] = None,
    ) -> IPException:
        """
        Reject an IP exception request (IT administrator action).

        Args:
            exception_id: ID of the exception to reject
            admin_id: ID of the IT administrator rejecting
            organization_id: Admin's org; scopes the lookup to prevent cross-org IDOR
            rejection_reason: Required reason for rejection
            admin_ip: IP address of the admin (for audit)

        Returns:
            Updated IPException with REJECTED status

        Raises:
            ValueError: If exception not found or not pending
        """
        if not rejection_reason:
            raise ValueError("Rejection reason is required")

        # Get the exception (scoped to the admin's org to prevent cross-org IDOR).
        # Locked: this is a check-then-write on a security allowlist, and two
        # administrators acting on one request at once would both pass the
        # status check, so an approval and a rejection could each land and leave
        # the row approved with a rejection's attribution beside it.
        result = await db.execute(
            select(IPException)
            .where(
                IPException.id == exception_id,
                IPException.organization_id == str(organization_id),
            )
            .with_for_update()
        )
        exception: IPException | None = result.scalar_one_or_none()

        if not exception:
            raise ValueError("Exception not found")

        if exception.approval_status != IPExceptionApprovalStatus.PENDING:
            raise ValueError(
                f"Exception is not pending (status: {exception.approval_status.value})"
            )

        # Update exception
        exception.approval_status = IPExceptionApprovalStatus.REJECTED
        exception.rejected_by = admin_id
        exception.rejected_at = datetime.now(timezone.utc)
        exception.rejection_reason = rejection_reason

        await db.commit()
        await db.refresh(exception)

        # Log the rejection
        await self._log_audit_action(
            db=db,
            exception_id=exception.id,
            action="rejected",
            performed_by=admin_id,
            ip_address=admin_ip,
            details={
                "rejection_reason": rejection_reason,
            },
        )

        logger.info(
            f"IP exception rejected: {exception.ip_address} for user {exception.user_id}, "
            f"rejected by {admin_id}, reason: {rejection_reason}"
        )

        return exception

    # ============================================
    # IT Admin: Revoke Exception
    # ============================================

    async def revoke_exception(
        self,
        db: AsyncSession,
        exception_id: str,
        admin_id: str,
        organization_id: str,
        revoke_reason: str,
        admin_ip: Optional[str] = None,
    ) -> IPException:
        """
        Revoke an approved IP exception (IT administrator action).

        Use this to end an exception before its scheduled expiration.

        Args:
            exception_id: ID of the exception to revoke
            admin_id: ID of the IT administrator revoking
            organization_id: Admin's org; scopes the lookup to prevent cross-org IDOR
            revoke_reason: Required reason for revocation
            admin_ip: IP address of the admin (for audit)

        Returns:
            Updated IPException with REVOKED status
        """
        if not revoke_reason:
            raise ValueError("Revoke reason is required")

        # Get the exception (scoped to the admin's org to prevent cross-org IDOR).
        # Locked: this is a check-then-write on a security allowlist, and two
        # administrators acting on one request at once would both pass the
        # status check, so an approval and a rejection could each land and leave
        # the row approved with a rejection's attribution beside it.
        result = await db.execute(
            select(IPException)
            .where(
                IPException.id == exception_id,
                IPException.organization_id == str(organization_id),
            )
            .with_for_update()
        )
        exception: IPException | None = result.scalar_one_or_none()

        if not exception:
            raise ValueError("Exception not found")

        if exception.approval_status != IPExceptionApprovalStatus.APPROVED:
            raise ValueError(
                f"Can only revoke approved exceptions (status: {exception.approval_status.value})"
            )

        # Update exception
        exception.approval_status = IPExceptionApprovalStatus.REVOKED
        exception.revoked_by = admin_id
        exception.revoked_at = datetime.now(timezone.utc)
        exception.revoke_reason = revoke_reason

        await db.commit()
        await db.refresh(exception)

        await self.clear_exception_caches()

        # Log the revocation
        await self._log_audit_action(
            db=db,
            exception_id=exception.id,
            action="revoked",
            performed_by=admin_id,
            ip_address=admin_ip,
            details={
                "revoke_reason": revoke_reason,
                "days_remaining": exception.days_remaining(),
            },
        )

        logger.info(
            f"IP exception revoked: {exception.ip_address} for user {exception.user_id}, "
            f"revoked by {admin_id}, reason: {revoke_reason}"
        )

        return exception

    async def clear_exception_caches(self) -> None:
        """Make every worker look an address up again.

        The edge middleware memoizes "this address holds an exception" per
        worker; without this a revoked address keeps passing the country
        block until that entry's TTL runs out. Call it after the commit.
        """
        from app.core.geoip_sync import publish_ip_exception_invalidation
        from app.core.security_middleware import invalidate_ip_exception_cache

        invalidate_ip_exception_cache()
        await publish_ip_exception_invalidation()

    # ============================================
    # A Member Leaves
    # ============================================

    async def close_exceptions_for_departed_member(
        self,
        db: AsyncSession,
        *,
        user_id: str,
        organization_id: str,
        performed_by: Optional[str] = None,
    ) -> int:
        """End what a member who has left still holds (SEC7-7).

        Approved exceptions are revoked and waiting requests are rejected.
        Runs in the caller's transaction and does not commit, so the member
        cannot be separated while their address keeps its pass. The caller
        calls ``clear_exception_caches`` after its commit when this returns
        more than zero.

        ``performed_by`` is the officer who recorded the departure. An
        automatic archive has none; the audit row's column requires a member,
        so it names the one who left and says the change was automatic.
        """
        result = await db.execute(
            select(IPException)
            .where(
                IPException.user_id == str(user_id),
                IPException.organization_id == str(organization_id),
                IPException.approval_status.in_(
                    (
                        IPExceptionApprovalStatus.APPROVED,
                        IPExceptionApprovalStatus.PENDING,
                    )
                ),
            )
            .with_for_update()
        )
        exceptions = list(result.scalars().all())
        now = datetime.now(timezone.utc)
        reason = "The member left the department"
        for exception in exceptions:
            if exception.approval_status == IPExceptionApprovalStatus.APPROVED:
                action = "revoked"
                exception.approval_status = IPExceptionApprovalStatus.REVOKED
                exception.revoked_by = performed_by
                exception.revoked_at = now
                exception.revoke_reason = reason
            else:
                action = "rejected"
                exception.approval_status = IPExceptionApprovalStatus.REJECTED
                exception.rejected_by = performed_by
                exception.rejected_at = now
                exception.rejection_reason = reason
            db.add(
                IPExceptionAuditLog(
                    exception_id=exception.id,
                    action=action,
                    performed_by=performed_by or str(user_id),
                    details=json.dumps(
                        {"reason": reason, "automatic": performed_by is None}
                    ),
                )
            )
        if exceptions:
            logger.info(
                "Closed {} IP exceptions for departed member {}",
                len(exceptions),
                user_id,
            )
        return len(exceptions)

    # ============================================
    # Query: Get Pending Requests (for IT Admin)
    # ============================================

    async def get_pending_requests(
        self,
        db: AsyncSession,
        organization_id: str,
        limit: int = 50,
        offset: int = 0,
    ) -> List[IPException]:
        """
        Get all pending IP exception requests for IT admin review.

        Always scoped to ``organization_id`` so an admin only ever sees
        their own org's queue (org-scoping is a required contract, not an
        optional filter).
        """
        query = (
            select(IPException)
            .where(
                IPException.approval_status == IPExceptionApprovalStatus.PENDING,
                IPException.organization_id == str(organization_id),
            )
            # Oldest first. The id settles requests made in the same second, so
            # each is on exactly one page.
            .order_by(IPException.requested_at.asc(), IPException.id.asc())
            .limit(limit)
            .offset(offset)
        )

        result = await db.execute(query)
        return list(result.scalars().all())

    # ============================================
    # Query: Get User's Exceptions
    # ============================================

    async def get_user_exceptions(
        self,
        db: AsyncSession,
        user_id: str,
        include_expired: bool = False,
        limit: int = 50,
    ) -> List[IPException]:
        """
        Get all IP exceptions for a specific user.
        """
        query = select(IPException).where(IPException.user_id == str(user_id))

        if not include_expired:
            query = query.where(_live_or_pending())

        query = query.order_by(
            IPException.created_at.desc(), IPException.id.desc()
        ).limit(limit)

        result = await db.execute(query)
        return list(result.scalars().all())

    # ============================================
    # Query: Get Active Allowed IPs for Organization
    # ============================================

    async def get_all_active_allowed_ips(
        self,
        db: AsyncSession,
        organization_id: str,
    ) -> Set[str]:
        """
        Get all currently active approved allowlist IPs for an organization.

        The organization filter is required: an exception belonging to one
        tenant must never relax network controls for another tenant.
        """
        now = datetime.now(timezone.utc)

        query = (
            select(IPException.ip_address)
            .where(IPException.exception_type == IPExceptionType.ALLOWLIST)
            .where(IPException.approval_status == IPExceptionApprovalStatus.APPROVED)
            .where(IPException.organization_id == str(organization_id))
            .where(IPException.valid_from <= now)
            .where(IPException.valid_until > now)
        )

        result = await db.execute(query)
        return set(result.scalars().all())

    async def ip_has_active_allowlist_exception(
        self, db: AsyncSession, ip_address: str
    ) -> bool:
        """Whether this exact IP holds an approved, in-date allowlist exception.

        For the pre-auth geo-blocking middleware, which has no tenant context
        (owner decision INT2-28). Keyed on the single address only: an
        exception can never widen to a range, and nothing here is unioned into
        a list another request could match. The cost is the one the owner
        accepted: an exception approved in one department lets that address
        past the shared country block for any request, not only that
        department's.
        """
        now = datetime.now(timezone.utc)
        # Compared by host identity rather than in SQL: the stored spelling is
        # whatever was typed before W74, and no finite set of spellings covers
        # them all. Approvals in date are few -- each lasts at most
        # MAX_EXCEPTION_DURATION_DAYS -- and this runs only for a request a
        # country block has already stopped.
        result = await db.execute(
            select(IPException.ip_address)
            .where(IPException.exception_type == IPExceptionType.ALLOWLIST)
            .where(IPException.approval_status == IPExceptionApprovalStatus.APPROVED)
            .where(IPException.valid_from <= now)
            .where(IPException.valid_until > now)
        )
        peer = host_identity(ip_address)
        return any(host_identity(stored) == peer for stored in result.scalars())

    # ============================================
    # Maintenance: Expire Old Exceptions
    # ============================================

    async def expire_old_exceptions(self, db: AsyncSession) -> int:
        """
        Mark expired exceptions as EXPIRED.

        Should be run periodically (e.g., daily cron job).

        Returns:
            Number of exceptions expired
        """
        now = datetime.now(timezone.utc)

        # Find approved exceptions past their valid_until
        result = await db.execute(
            select(IPException)
            .where(IPException.approval_status == IPExceptionApprovalStatus.APPROVED)
            .where(IPException.valid_until < now)
        )
        exceptions = result.scalars().all()

        count = 0
        for exception in exceptions:
            exception.approval_status = IPExceptionApprovalStatus.EXPIRED
            count += 1

            # Log expiration
            await self._log_audit_action(
                db=db,
                exception_id=exception.id,
                action="expired",
                performed_by=None,
                details={"valid_until": exception.valid_until.isoformat()},
            )

        await db.commit()

        if count > 0:
            logger.info(f"Expired {count} IP exceptions")

        return count

    # ============================================
    # Audit Logging
    # ============================================

    async def _log_audit_action(
        self,
        db: AsyncSession,
        exception_id: str,
        action: str,
        performed_by: Optional[str],
        ip_address: Optional[str] = None,
        details: Optional[Dict[str, Any]] = None,
    ) -> IPExceptionAuditLog:
        """Log an action on an IP exception."""
        audit_log = IPExceptionAuditLog(
            exception_id=exception_id,
            action=action,
            performed_by=performed_by,
            ip_address=ip_address,
            details=json.dumps(details) if details else None,
        )

        db.add(audit_log)
        await db.commit()
        await db.refresh(audit_log)

        return audit_log

    async def get_exception_by_id(
        self,
        db: AsyncSession,
        exception_id: str,
        organization_id: str,
    ) -> Optional[IPException]:
        """
        Fetch a single exception scoped to the caller's org, or None.

        Lets endpoints distinguish "no such exception in your org" (404)
        from a valid exception that simply has no audit history yet.
        """
        result = await db.execute(
            select(IPException).where(
                IPException.id == exception_id,
                IPException.organization_id == str(organization_id),
            )
        )
        ip_exception: Optional[IPException] = result.scalar_one_or_none()
        return ip_exception

    async def get_exception_audit_log(
        self,
        db: AsyncSession,
        exception_id: str,
        organization_id: str,
    ) -> List[IPExceptionAuditLog]:
        """
        Get audit log for a specific exception.

        Scoped to the caller's org (via the parent exception) so an admin
        cannot read another organization's exception history by guessing IDs.
        """
        result = await db.execute(
            select(IPExceptionAuditLog)
            .join(
                IPException,
                IPException.id == IPExceptionAuditLog.exception_id,
            )
            .where(
                IPExceptionAuditLog.exception_id == exception_id,
                IPException.organization_id == str(organization_id),
            )
            .order_by(
                IPExceptionAuditLog.performed_at.asc(), IPExceptionAuditLog.id.asc()
            )
        )
        return list(result.scalars().all())

    # ============================================
    # Country Block Rules
    # ============================================

    async def get_blocked_countries(self, db: AsyncSession) -> List[CountryBlockRule]:
        """Get all blocked country rules."""
        result = await db.execute(
            select(CountryBlockRule)
            .where(CountryBlockRule.is_blocked.is_(True))
            .order_by(CountryBlockRule.country_code)
        )
        return list(result.scalars().all())

    async def blocked_attempts_by_country(
        self, db: AsyncSession, country_codes: Sequence[str]
    ) -> Dict[str, tuple[int, Optional[datetime]]]:
        """How many requests each country's block has stopped, and the latest."""
        if not country_codes:
            return {}
        rows = await db.execute(
            select(
                BlockedAccessAttempt.country_code,
                func.count(BlockedAccessAttempt.id),
                func.max(BlockedAccessAttempt.blocked_at),
            )
            .where(BlockedAccessAttempt.country_code.in_(country_codes))
            .group_by(BlockedAccessAttempt.country_code)
        )
        return {code: (count, latest) for code, count, latest in rows.all() if code}

    async def add_blocked_country(
        self,
        db: AsyncSession,
        country_code: str,
        reason: str,
        admin_id: str,
        country_name: Optional[str] = None,
        risk_level: str = "high",
    ) -> CountryBlockRule:
        """Add a country to the blocked list.

        ``country_code`` is unique, and unblocking a country is a soft delete
        (``remove_blocked_country`` sets ``is_blocked = False`` and never
        deletes the row) — so a country that was blocked, then unblocked,
        already has a row. Update it in place rather than always inserting,
        or a re-block hits the unique constraint and 500s instead of
        succeeding.
        """
        country_code = country_code.upper()
        existing = await db.execute(
            select(CountryBlockRule).where(
                CountryBlockRule.country_code == country_code
            )
        )
        rule: CountryBlockRule | None = existing.scalar_one_or_none()
        if rule is not None:
            rule.is_blocked = True
            rule.reason = reason
            rule.risk_level = risk_level
            rule.updated_by = admin_id
            if country_name is not None:
                rule.country_name = country_name
        else:
            rule = CountryBlockRule(
                country_code=country_code,
                country_name=country_name,
                is_blocked=True,
                reason=reason,
                risk_level=risk_level,
                created_by=admin_id,
            )
            db.add(rule)

        await db.commit()
        await db.refresh(rule)

        # Update GeoIP service (this worker) and notify the others.
        geoip = get_geoip_service()
        if geoip:
            geoip.add_blocked_country(country_code)

        from app.core.geoip_sync import publish_geoip_invalidation

        await publish_geoip_invalidation()

        logger.info(f"Added blocked country: {country_code} by admin {admin_id}")

        return rule

    async def sync_blocked_countries_to_geoip(self, db: AsyncSession) -> Set[str]:
        """
        Apply persisted CountryBlockRule rows to the running GeoIP service.

        The GeoIP service seeds its in-memory blocked-country set from the
        ``BLOCKED_COUNTRIES`` config at startup, but admins manage countries
        dynamically through the API (CountryBlockRule). Without this sync those
        DB changes are lost on restart — added countries stop being enforced and
        config-default countries that were unblocked come back. Call this once
        at startup (after the GeoIP service is initialized) so the DB is the
        source of truth over the config defaults.

        Returns the effective set of blocked country codes.
        """
        geoip = get_geoip_service()
        if not geoip:
            return set()

        result = await db.execute(select(CountryBlockRule))
        for rule in result.scalars().all():
            if rule.is_blocked:
                geoip.add_blocked_country(rule.country_code)
            else:
                # An explicit unblock rule overrides a config default.
                geoip.remove_blocked_country(rule.country_code)

        return geoip.get_blocked_countries()


# Global service instance
ip_security_service = IPSecurityService()
