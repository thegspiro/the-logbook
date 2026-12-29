"""
Operational Rank Pydantic Schemas

Request and response schemas for the operational-ranks endpoints.
"""

from datetime import datetime
from typing import Annotated, List, Optional
from uuid import UUID

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    StringConstraints,
    computed_field,
    model_validator,
)

from app.core.permissions import get_rank_default_permissions, is_built_in_rank_code
from app.schemas.base import RefusesNull, UTCResponseBase
from app.schemas.column_bounds import INT32_MAX, INT32_MIN

# Trimmed before the length check, so a value of only spaces is refused.
_RankCode = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)
]
_RankName = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)
]


class RankCreate(BaseModel):
    """Schema for creating a new operational rank."""

    rank_code: _RankCode = Field(
        ...,
        description="Machine-friendly code (e.g. 'captain')",
    )
    display_name: _RankName = Field(
        ...,
        description="Human-readable label (e.g. 'Captain')",
    )
    description: Optional[str] = Field(
        None, description="Optional description of this rank"
    )
    sort_order: int = Field(
        default=0,
        description="Display ordering (lower = higher rank)",
        ge=INT32_MIN,
        le=INT32_MAX,
    )
    is_active: bool = Field(default=True)
    eligible_positions: Optional[List[str]] = Field(
        default=None,
        description="Shift positions this rank is eligible to sign up for",
    )


class RankUpdate(RefusesNull):
    """Schema for updating an operational rank."""

    null_refused = frozenset({"rank_code", "display_name", "sort_order", "is_active"})

    rank_code: Optional[_RankCode] = None
    display_name: Optional[_RankName] = None
    description: Optional[str] = None
    sort_order: Optional[int] = Field(None, ge=INT32_MIN, le=INT32_MAX)
    is_active: Optional[bool] = None
    eligible_positions: Optional[List[str]] = None


class RankResponse(UTCResponseBase):
    """Full rank response."""

    model_config = ConfigDict(from_attributes=True)

    id: UUID
    organization_id: UUID
    rank_code: str
    display_name: str
    description: Optional[str] = None
    sort_order: int
    is_active: bool
    eligible_positions: Optional[List[str]] = None
    created_at: datetime
    updated_at: datetime

    # The rank's stored mirror position, where the organization has one.
    granted_permissions: Optional[List[str]] = Field(default=None, exclude=True)

    @computed_field  # type: ignore[prop-decorator]
    @property
    def default_permission_count(self) -> int:
        """How many permissions this rank confers on its own, or 0.

        A rank's grants come from the system position mirroring it, or from
        the code-level registry when there is none, so a rank a department
        invents for itself — Battalion Chief, Firefighter II — confers
        nothing. That is
        the documented design (positions are the primary source of
        permissions), but it was invisible: the editor rendered a custom rank
        identically to a seeded one. Reported so the screen can say which is
        which rather than leaving an admin to discover it from a member who
        cannot see anything.
        """
        if self.granted_permissions is not None:
            return len(self.granted_permissions)
        return len(get_rank_default_permissions(self.rank_code))

    # A registry rank: its display name may change, its code may not. Always
    # derived from rank_code; whatever a caller passes is overwritten.
    is_built_in: bool = False

    can_assign: bool = Field(
        default=True,
        description="Whether the caller may give this rank to a member",
    )

    @model_validator(mode="after")
    def _derive_is_built_in(self) -> "RankResponse":
        self.is_built_in = is_built_in_rank_code(self.rank_code)
        return self


class RankReorderItem(BaseModel):
    """Single item in a reorder request."""

    id: UUID
    sort_order: int = Field(..., ge=INT32_MIN, le=INT32_MAX)


#: Upper bound on one reorder request.
#:
#: ``OperationalRankService.reorder_ranks`` resolves each item with its own
#: org-scoped ``get_rank`` query, so the list length is a query count. Without
#: a cap the only bound was ``MAX_REQUEST_BODY_SIZE`` (60 MB) against ~60 bytes
#: per item — roughly a million sequential round-trips holding one worker and
#: one database connection for the duration. A department's rank ladder is a
#: dozen rows; this is set far above any real one purely so the number is not
#: the thing that has to be revisited.
MAX_RANKS_PER_REORDER = 500


class RankReorderRequest(BaseModel):
    """Batch-reorder ranks."""

    ranks: List[RankReorderItem] = Field(
        ..., min_length=1, max_length=MAX_RANKS_PER_REORDER
    )


class RankValidationIssue(BaseModel):
    """A single rank-validation issue (member with unrecognised rank)."""

    member_id: str
    member_name: str
    rank_code: str


class RankValidationResponse(BaseModel):
    """Result of rank validation across active members."""

    issues: List[RankValidationIssue]
    total: int
