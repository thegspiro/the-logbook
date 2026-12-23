"""
Role Pydantic Schemas

Request and response schemas for role-related endpoints.
"""

from datetime import datetime
from typing import List, Literal, Optional
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.schemas.base import RefusesNull, UTCResponseBase


class RoleBase(BaseModel):
    """Base role schema"""

    name: str = Field(..., min_length=1, max_length=100)
    description: Optional[str] = None


class RoleCreate(RoleBase):
    """Schema for creating a new role.

    The slug is auto-generated from the name on the backend and should
    not be provided by the client.
    """

    permissions: List[str] = Field(default_factory=list)
    priority: int = Field(default=0, ge=0, le=100)
    # An office carries permissions; a committee is a group a member serves on
    # and is shown apart from the offices. "system" is the platform's own and
    # cannot be minted by a client.
    kind: Literal["office", "committee"] = "office"

    model_config = ConfigDict(extra="forbid")


class RoleUpdate(RefusesNull):
    """Schema for updating a role"""

    name: Optional[str] = Field(None, min_length=1, max_length=100)
    description: Optional[str] = None
    permissions: Optional[List[str]] = None
    priority: Optional[int] = Field(None, ge=0, le=100)
    kind: Optional[Literal["office", "committee"]] = None

    # The service reads None as "not provided", so a null here would answer 200
    # and change nothing. An emptied description is sent as an empty string.
    null_refused = frozenset({"name", "description", "permissions", "priority", "kind"})

    model_config = ConfigDict(extra="forbid")


class RoleResponse(UTCResponseBase):
    """Schema for role response"""

    id: UUID
    organization_id: UUID
    name: str
    slug: str
    description: Optional[str] = None
    permissions: List[str] = []
    is_system: bool
    priority: int
    # The seeded mirror of an operational rank (Chief, Captain, Firefighter,
    # ...). Member pickers and roster chips leave these out; the Rank field
    # is where a rank is set. Defaults False so a dict built without it is
    # still a valid response.
    mirrors_rank: bool = False
    # office | committee | system. Defaults to office so a dict built without
    # it is still a valid response.
    kind: str = "office"
    created_at: datetime
    updated_at: datetime

    @field_validator("permissions", mode="before")
    @classmethod
    def coerce_null_permissions(cls, v: object) -> object:
        """Coerce NULL (from DB) to empty list so Pydantic doesn't reject it."""
        return v if v is not None else []

    @field_validator("kind", mode="before")
    @classmethod
    def coerce_null_kind(cls, v: object) -> object:
        """An unflushed ORM object carries None until the column default runs."""
        return v if v else "office"

    model_config = ConfigDict(from_attributes=True)


class PermissionDetail(BaseModel):
    """Schema for permission details"""

    name: str
    description: str
    category: str


class PermissionCategory(BaseModel):
    """Schema for permission category with permissions"""

    category: str
    permissions: List[PermissionDetail]


class UserRoleAssignment(BaseModel):
    """Schema for assigning roles to a user"""

    role_ids: List[UUID] = Field(
        ..., description="List of role IDs to assign to the user"
    )


class UserRoleResponse(BaseModel):
    """Schema for user with their assigned roles"""

    user_id: UUID
    username: str
    # Legal name of record; ``display_name`` is what everyday screens show.
    full_name: Optional[str] = None
    display_name: Optional[str] = None
    roles: List[RoleResponse]

    model_config = ConfigDict(from_attributes=True)


class RoleCloneRequest(BaseModel):
    """Schema for cloning a role.

    The slug is auto-generated from the name on the backend.
    """

    name: str = Field(
        ..., min_length=1, max_length=100, description="Name for the new role"
    )
    description: Optional[str] = Field(
        None, description="Optional description for the new role"
    )

    model_config = ConfigDict(extra="forbid")


class RoleWithUserCount(RoleResponse):
    """Role response with user count"""

    user_count: int = 0
    can_assign: bool = Field(
        default=True,
        description="Whether the caller may give this role to a member",
    )


class RoleUserItem(BaseModel):
    """Basic user info for role user lists"""

    id: UUID
    username: str
    email: str
    first_name: Optional[str] = None
    last_name: Optional[str] = None
    preferred_name: Optional[str] = None
    # Legal name of record; ``display_name`` is what everyday screens show.
    full_name: Optional[str] = None
    display_name: Optional[str] = None
    is_active: bool

    model_config = ConfigDict(from_attributes=True)


class RoleUsersResponse(BaseModel):
    """Response for role users list"""

    role_id: UUID
    role_name: str
    users: List[RoleUserItem]
    total_count: int


class UserPermissionsResponse(BaseModel):
    """Response for user permissions"""

    user_id: UUID
    permissions: List[str]
    roles: List[str]  # Role names that grant these permissions
