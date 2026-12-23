"""
IP Security Database Models

SQLAlchemy models for IP-based security controls including:
- IP allowlist/exceptions for geo-blocking (requires IT admin approval)
- IP blocklist for known malicious IPs
- Access attempt logging

Zero-Trust Security Model:
- All IP exceptions are user-specific
- Require IT administrator approval
- Must have a defined time period (no permanent exceptions)
"""

import enum
from datetime import datetime, timedelta, timezone
from typing import Optional

from sqlalchemy import Boolean, DateTime, Enum, ForeignKey, Index, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column
from sqlalchemy.sql import func

from app.core.database import Base
from app.core.utils import generate_uuid


class IPExceptionType(str, enum.Enum):
    """Type of IP exception"""

    ALLOWLIST = "allowlist"  # Explicitly allowed (bypasses geo-blocking)
    # Reserved for a future "explicitly blocked IP" feature. No code path
    # creates or enforces a BLOCKLIST exception yet; kept as a stable enum/DB
    # value so the eventual feature does not require an enum-column migration.
    BLOCKLIST = "blocklist"


class IPExceptionApprovalStatus(str, enum.Enum):
    """Approval status for IP exceptions - requires IT admin approval"""

    PENDING = "pending"  # Awaiting IT admin review
    APPROVED = "approved"  # Approved by IT admin
    REJECTED = "rejected"  # Rejected by IT admin
    EXPIRED = "expired"  # Time period has ended
    REVOKED = "revoked"  # Manually revoked before expiration


class IPException(Base):
    """
    IP Exception model for user-specific allowlist/blocklist entries.

    ZERO-TRUST REQUIREMENTS:
    - Every exception MUST be tied to a specific user
    - Every exception MUST be approved by an IT administrator
    - Every exception MUST have a defined time period (no permanent exceptions)
    - All actions are logged for audit purposes
    """

    __tablename__ = "ip_exceptions"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)

    # ============================================
    # Request Information
    # ============================================

    # IP address (single address; CIDR-range support was never implemented)
    ip_address: Mapped[str] = mapped_column(String(45), nullable=False)

    # Exception type
    exception_type: Mapped[IPExceptionType] = mapped_column(
        Enum(IPExceptionType, values_callable=lambda x: [e.value for e in x]),
        nullable=False,
    )

    # Reason and documentation (required - user must justify the request)
    reason: Mapped[str] = mapped_column(Text, nullable=False)
    description: Mapped[Optional[str]] = mapped_column(Text)  # Additional details

    # ============================================
    # User Association (REQUIRED)
    # ============================================

    # The user this exception is for - REQUIRED for zero-trust
    user_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
    )
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
    )

    # ============================================
    # Time Period (REQUIRED - no permanent exceptions)
    # ============================================

    # Requested duration in days (user specifies how long they need access)
    requested_duration_days: Mapped[int] = mapped_column(Integer, nullable=False)

    # Actual validity period (set by IT admin upon approval)
    valid_from: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True)
    )  # Set when approved
    valid_until: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False
    )  # REQUIRED - no permanent exceptions

    # Maximum allowed duration (configurable, e.g., 90 days)
    # IT admin can approve for less than requested but not more than max

    # ============================================
    # Approval Workflow
    # ============================================

    # Current approval status
    approval_status: Mapped[IPExceptionApprovalStatus] = mapped_column(
        Enum(IPExceptionApprovalStatus, values_callable=lambda x: [e.value for e in x]),
        default=IPExceptionApprovalStatus.PENDING,
        nullable=False,
    )

    # Request submitted
    requested_by: Mapped[str] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="RESTRICT"), nullable=False
    )  # User who submitted request
    requested_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )

    # Approval by IT Administrator
    approved_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="RESTRICT")
    )  # IT admin who approved
    approved_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))
    approval_notes: Mapped[Optional[str]] = mapped_column(
        Text
    )  # IT admin notes on approval
    approved_duration_days: Mapped[Optional[int]] = mapped_column(
        Integer
    )  # Actual approved duration (may differ from requested)

    # Rejection (if applicable)
    rejected_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="RESTRICT")
    )  # IT admin who rejected
    rejected_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))
    rejection_reason: Mapped[Optional[str]] = mapped_column(
        Text
    )  # Required when rejecting

    # Revocation (if exception needs to be ended early)
    revoked_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="RESTRICT")
    )
    revoked_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))
    revoke_reason: Mapped[Optional[str]] = mapped_column(Text)

    # ============================================
    # Context Information
    # ============================================

    # Country information (auto-populated from IP lookup)
    country_code: Mapped[Optional[str]] = mapped_column(String(2))
    country_name: Mapped[Optional[str]] = mapped_column(String(100))

    # Use case description
    use_case: Mapped[Optional[str]] = mapped_column(
        String(100)
    )  # e.g., "travel", "remote_work", "vpn", "partner_access"

    # ============================================
    # Usage Tracking
    # ============================================

    last_used_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))
    use_count: Mapped[Optional[int]] = mapped_column(Integer, default=0)

    # ============================================
    # Timestamps
    # ============================================

    created_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )

    # ============================================
    # Indexes
    # ============================================

    __table_args__ = (
        Index("idx_ip_exception_ip", "ip_address"),
        Index("idx_ip_exception_user", "user_id"),
        Index("idx_ip_exception_org", "organization_id"),
        Index("idx_ip_exception_approval", "approval_status"),
        Index("idx_ip_exception_type_status", "exception_type", "approval_status"),
        Index("idx_ip_exception_valid_until", "valid_until"),
    )

    def __repr__(self):
        return f"<IPException(ip={self.ip_address}, user={self.user_id}, status={self.approval_status})>"

    def is_active(self) -> bool:
        """Check if exception is currently active and valid."""
        if self.approval_status != IPExceptionApprovalStatus.APPROVED:
            return False
        now = datetime.now(timezone.utc)
        valid_from = (
            self.valid_from.replace(tzinfo=timezone.utc)
            if self.valid_from and self.valid_from.tzinfo is None
            else self.valid_from
        )
        valid_until = (
            self.valid_until.replace(tzinfo=timezone.utc)
            if self.valid_until and self.valid_until.tzinfo is None
            else self.valid_until
        )
        if valid_from and now < valid_from:
            return False
        if valid_until and now > valid_until:
            return False
        return True

    def is_expired(self) -> bool:
        """Check if exception has expired."""
        if not self.valid_until:
            return False
        valid_until = (
            self.valid_until.replace(tzinfo=timezone.utc)
            if self.valid_until.tzinfo is None
            else self.valid_until
        )
        return bool(datetime.now(timezone.utc) > valid_until)

    def days_remaining(self) -> int:
        """Get number of days remaining until expiration."""
        if not self.valid_until:
            return 0
        valid_until = (
            self.valid_until.replace(tzinfo=timezone.utc)
            if self.valid_until.tzinfo is None
            else self.valid_until
        )
        delta: timedelta = valid_until - datetime.now(timezone.utc)
        return max(0, delta.days)


class BlockedAccessAttempt(Base):
    """
    Blocked Access Attempt model for logging denied requests.

    Records all requests that were blocked due to geo-blocking or IP blocklist.
    Critical for security auditing and identifying attack patterns.
    """

    __tablename__ = "blocked_access_attempts"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)

    # Request information
    ip_address: Mapped[str] = mapped_column(String(45), nullable=False)
    country_code: Mapped[Optional[str]] = mapped_column(String(2))
    country_name: Mapped[Optional[str]] = mapped_column(String(100))

    # Associated user (if authenticated)
    user_id: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="RESTRICT")
    )

    # Block reason
    block_reason: Mapped[str] = mapped_column(String(100), nullable=False, index=True)
    block_details: Mapped[Optional[str]] = mapped_column(Text)

    # Request details
    request_path: Mapped[Optional[str]] = mapped_column(String(500))
    request_method: Mapped[Optional[str]] = mapped_column(String(10))
    user_agent: Mapped[Optional[str]] = mapped_column(Text)

    # Timestamp
    blocked_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), index=True
    )

    __table_args__ = (
        Index("idx_blocked_ip_time", "ip_address", "blocked_at"),
        Index("idx_blocked_country_time", "country_code", "blocked_at"),
        Index("idx_blocked_user", "user_id"),
    )

    def __repr__(self):
        return f"<BlockedAccessAttempt(ip={self.ip_address}, country={self.country_code}, reason={self.block_reason})>"


class CountryBlockRule(Base):
    """
    Country Block Rule model for managing blocked countries.

    Allows dynamic management of blocked countries without code changes.
    """

    __tablename__ = "country_block_rules"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)

    # Country information
    country_code: Mapped[str] = mapped_column(String(2), nullable=False, unique=True)
    country_name: Mapped[Optional[str]] = mapped_column(String(100))

    # Rule status
    is_blocked: Mapped[Optional[bool]] = mapped_column(Boolean, default=True)

    # Reason and documentation
    reason: Mapped[str] = mapped_column(Text, nullable=False)
    risk_level: Mapped[Optional[str]] = mapped_column(
        String(20)
    )  # low, medium, high, critical

    # Audit trail
    created_by: Mapped[str] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="RESTRICT"), nullable=False
    )
    created_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )
    updated_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="RESTRICT")
    )

    # Statistics
    blocked_attempts_count: Mapped[Optional[int]] = mapped_column(Integer, default=0)
    last_blocked_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))

    __table_args__ = (Index("idx_country_rule_blocked", "is_blocked"),)

    def __repr__(self):
        return f"<CountryBlockRule(country={self.country_code}, blocked={self.is_blocked})>"


class IPExceptionAuditLog(Base):
    """
    Audit log for all IP exception actions.

    Tracks every action taken on IP exceptions for compliance and security.
    """

    __tablename__ = "ip_exception_audit_log"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)

    # Reference to the exception
    exception_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("ip_exceptions.id", ondelete="CASCADE"),
        nullable=False,
    )

    # Action taken
    action: Mapped[str] = mapped_column(
        String(50), nullable=False
    )  # requested, approved, rejected, revoked, expired, used

    # Who performed the action. NULL is the daily expiry sweep, which acts for
    # nobody.
    performed_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="RESTRICT"), nullable=True
    )

    # When
    performed_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )

    # Details
    details: Mapped[Optional[str]] = mapped_column(
        Text
    )  # JSON with action-specific details
    ip_address: Mapped[Optional[str]] = mapped_column(
        String(45)
    )  # IP from which action was performed

    __table_args__ = (
        Index("idx_exception_audit_exception", "exception_id"),
        Index("idx_exception_audit_action", "action"),
        Index("idx_exception_audit_time", "performed_at"),
    )

    def __repr__(self):
        return f"<IPExceptionAuditLog(exception={self.exception_id}, action={self.action})>"
