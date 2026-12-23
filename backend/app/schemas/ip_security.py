"""
IP Security Pydantic Schemas

Request and response schemas for IP security endpoints:
- IP exception requests and approval workflow
- Blocked access attempts
- Country block rules
"""

from datetime import datetime, timezone
from typing import Optional

from pydantic import BaseModel, ConfigDict, Field, computed_field, field_validator
from pydantic.alias_generators import to_camel

from app.models.ip_security import IPExceptionApprovalStatus
from app.schemas.base import UTCResponseBase
from app.utils.country_codes import country_codes

# Shared config for response schemas
_response_config = ConfigDict(
    from_attributes=True, alias_generator=to_camel, populate_by_name=True
)


# =============================================================================
# IP Exception Schemas
# =============================================================================


# The free-text fields below are TEXT columns (65,535 bytes). Bounded in
# four-byte characters, so anything the column can hold is accepted and a
# longer value is a 422 here rather than a DataError 1406 at the insert.
TEXT_COLUMN_MAX_CHARS = 16383


class IPExceptionRequestCreate(BaseModel):
    """Schema for creating an IP exception request (user action)."""

    ip_address: str = Field(..., min_length=1, max_length=45)
    reason: str = Field(..., min_length=1, max_length=TEXT_COLUMN_MAX_CHARS)
    requested_duration_days: int = Field(..., ge=1, le=90)
    use_case: str = Field(..., min_length=1, max_length=100)
    description: Optional[str] = Field(None, max_length=TEXT_COLUMN_MAX_CHARS)


class IPExceptionApprove(BaseModel):
    """Schema for approving an IP exception (IT admin action)."""

    approved_duration_days: Optional[int] = Field(None, ge=1, le=90)
    approval_notes: Optional[str] = Field(None, max_length=TEXT_COLUMN_MAX_CHARS)


class IPExceptionReject(BaseModel):
    """Schema for rejecting an IP exception (IT admin action)."""

    rejection_reason: str = Field(..., min_length=1, max_length=TEXT_COLUMN_MAX_CHARS)


class IPExceptionRevoke(BaseModel):
    """Schema for revoking an active IP exception (IT admin action)."""

    revoke_reason: str = Field(..., min_length=1, max_length=TEXT_COLUMN_MAX_CHARS)


class IPExceptionResponse(UTCResponseBase):
    """Response schema for an IP exception."""

    model_config = _response_config

    id: str
    ip_address: str
    exception_type: str
    reason: str
    description: Optional[str] = None
    user_id: str
    organization_id: str
    requested_duration_days: int
    valid_from: Optional[datetime] = None
    valid_until: datetime
    approval_status: str
    requested_by: str
    requested_at: Optional[datetime] = None
    approved_by: Optional[str] = None
    approved_at: Optional[datetime] = None
    approval_notes: Optional[str] = None
    approved_duration_days: Optional[int] = None
    rejected_by: Optional[str] = None
    rejected_at: Optional[datetime] = None
    rejection_reason: Optional[str] = None
    revoked_by: Optional[str] = None
    revoked_at: Optional[datetime] = None
    revoke_reason: Optional[str] = None
    country_code: Optional[str] = None
    country_name: Optional[str] = None
    use_case: Optional[str] = None
    last_used_at: Optional[datetime] = None
    use_count: Optional[int] = None
    created_at: Optional[datetime] = None
    updated_at: Optional[datetime] = None
    # W74: the admin queue showed an address with no name beside it, so the
    # approver could not tell whose access they were granting. Filled by the
    # admin list endpoints; absent from a member's own list.
    user_name: Optional[str] = None

    @computed_field  # type: ignore[prop-decorator]
    @property
    def effective_status(self) -> str:
        """``approval_status`` as it stands now: a lapsed approval is expired.

        The daily sweep is what stores EXPIRED, so for up to a day after
        ``valid_until`` an approval still reads APPROVED, and the lists showed
        it as current with Revoke offered. This is the Python form of the rule
        ``_live_or_pending`` in ``app/services/ip_security_service.py`` applies
        in SQL — an approval is live while ``valid_until > now`` — so the two
        must move together.
        """
        status = str(getattr(self.approval_status, "value", self.approval_status))
        if status != IPExceptionApprovalStatus.APPROVED.value:
            return status
        valid_until = self.valid_until
        if valid_until.tzinfo is None:
            valid_until = valid_until.replace(tzinfo=timezone.utc)
        if valid_until > datetime.now(timezone.utc):
            return status
        return IPExceptionApprovalStatus.EXPIRED.value


# =============================================================================
# Blocked Access Attempt Schemas
# =============================================================================


class BlockedAccessAttemptResponse(UTCResponseBase):
    """Response schema for a blocked access attempt."""

    model_config = _response_config

    id: str
    ip_address: str
    country_code: Optional[str] = None
    country_name: Optional[str] = None
    user_id: Optional[str] = None
    block_reason: str
    block_details: Optional[str] = None
    request_path: Optional[str] = None
    request_method: Optional[str] = None
    user_agent: Optional[str] = None
    blocked_at: Optional[datetime] = None


# =============================================================================
# Country Block Rule Schemas
# =============================================================================


class CountryBlockRuleCreate(BaseModel):
    """Schema for adding a blocked country."""

    country_code: str = Field(..., min_length=2, max_length=2)
    country_name: Optional[str] = Field(None, max_length=100)
    reason: str = Field(..., min_length=1, max_length=TEXT_COLUMN_MAX_CHARS)
    risk_level: str = Field("high", pattern=r"^(low|medium|high|critical)$")

    @field_validator("country_code")
    @classmethod
    def _names_a_country(cls, value: str) -> str:
        """Refuse a code no address can match: the rule would block nobody."""
        code = value.upper()
        if code == "UK":
            raise ValueError("The country code for the United Kingdom is GB")
        if code not in country_codes():
            raise ValueError(f"{code} is not a country code")
        return code


class CountryRuleManagementResponse(BaseModel):
    """Whether the blocked-country list can be changed from the screen."""

    enabled: bool


class CountryBlockRuleResponse(UTCResponseBase):
    """Response schema for a country block rule."""

    model_config = _response_config

    id: str
    country_code: str
    country_name: Optional[str] = None
    is_blocked: bool
    reason: str
    risk_level: Optional[str] = None
    created_by: str
    created_at: Optional[datetime] = None
    updated_at: Optional[datetime] = None
    blocked_attempts_count: Optional[int] = None
    last_blocked_at: Optional[datetime] = None


# =============================================================================
# Audit Log Schemas
# =============================================================================


class IPExceptionAuditLogResponse(UTCResponseBase):
    """Response schema for an IP exception audit log entry."""

    model_config = _response_config

    id: str
    exception_id: str
    action: str
    # Null when the daily expiry sweep acted rather than a person.
    performed_by: Optional[str] = None
    performed_at: Optional[datetime] = None
    details: Optional[str] = None
    ip_address: Optional[str] = None


# =============================================================================
# List Response Wrappers
# =============================================================================


class IPExceptionListResponse(BaseModel):
    """Paginated list of IP exceptions."""

    model_config = _response_config

    items: list[IPExceptionResponse]
    total: int


class BlockedAttemptsListResponse(BaseModel):
    """Paginated list of blocked access attempts."""

    model_config = _response_config

    items: list[BlockedAccessAttemptResponse]
    total: int
