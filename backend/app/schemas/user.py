"""
User Pydantic Schemas

Request and response schemas for user-related endpoints.
"""

import re
from datetime import date, datetime
from typing import Dict, List, Optional
from uuid import UUID

from pydantic import (
    BaseModel,
    ConfigDict,
    EmailStr,
    Field,
    ValidationInfo,
    field_validator,
)

from app.models.history import DatePrecision
from app.schemas.auth import SIGN_IN_USERNAME_PATTERN
from app.schemas.base import RefusesNull, UTCResponseBase
from app.utils.membership import MemberClass, MemberStatus, canonical_member_status
from app.utils.phone_numbers import validate_contact_phone, validate_member_phone

_response_config = ConfigDict(from_attributes=True)


# --- Member-chosen profile visibility ---------------------------------------
#
# What of a member's own contact block other members may see. Two things decide
# whether a colleague sees a field: the organisation's ``contact_info_visibility``
# ceiling (work email, phone, mobile only) and the member's own choice here.
# Personal email and the home address have no organisation flag — they were
# leadership-only unconditionally until 2026-09, and are now the member's call.
#
# Defaults preserve exactly the pre-2026-09 behaviour, so a NULL column on an
# existing installation changes nothing: email/phone/mobile shown where the
# department allows, personal email and address hidden until the member opts in.
PROFILE_VISIBILITY_FIELDS: tuple[str, ...] = (
    "email",
    "personal_email",
    "phone",
    "mobile",
    "address",
)
PROFILE_VISIBILITY_DEFAULTS: dict[str, bool] = {
    "email": True,
    "personal_email": False,
    "phone": True,
    "mobile": True,
    "address": False,
}


class ProfileVisibility(BaseModel):
    """Which of a member's own contact fields other members may see.

    Written only as a whole object (``PUT /users/me/profile-visibility``), so
    every key is required and unknown keys are refused: a partial write would
    leave the stored shape ambiguous, and a misspelt key would silently do
    nothing while the member believed they had hidden something.
    """

    email: bool
    personal_email: bool
    phone: bool
    mobile: bool
    address: bool

    # strict: a JSON "true" or 1 is refused rather than coerced, matching
    # `normalize_profile_visibility`, which honours only genuine booleans.
    model_config = ConfigDict(extra="forbid", strict=True)


def normalize_profile_visibility(stored: object) -> dict[str, bool]:
    """Turn whatever the JSON column holds into the complete canonical dict.

    ``None`` (never chosen) and any malformed value resolve to the defaults,
    key by key: only a genuine ``bool`` is honoured — ``type(v) is bool``
    rather than ``isinstance``, because ``isinstance(1, bool)`` is False but
    ``isinstance(True, int)`` is True, and a ``1`` written by some future
    client must not read as "show". A bad value inside free-form JSON must
    degrade to the safe default rather than raise (pitfall #19).
    """
    result = dict(PROFILE_VISIBILITY_DEFAULTS)
    if isinstance(stored, dict):
        for key in PROFILE_VISIBILITY_FIELDS:
            value = stored.get(key)
            if type(value) is bool:
                result[key] = value
    return result


def resolve_profile_visibility(user: object) -> ProfileVisibility:
    """The member's effective choice, defaults applied.

    ``getattr`` rather than attribute access so the lightweight stand-ins the
    endpoint tests pass as ``current_user`` resolve to the defaults instead of
    raising.
    """
    return ProfileVisibility(
        **normalize_profile_visibility(getattr(user, "profile_visibility", None))
    )


# --- Member-chosen phone bottom-bar tabs ------------------------------------
#
# The bottom bar has two configurable tabs either side of Quick Add. The bar
# itself decides which paths are real tabs and which the member may open, and
# falls back for anything it does not recognise, so the backend validates only
# the shape: a stored path is never rendered, only compared against the bar's
# own list. Keeping the tab list out of the backend means adding a tab is a
# frontend change alone.
BOTTOM_NAV_CONFIGURABLE_SLOTS = 2
_BOTTOM_NAV_PATH = re.compile(r"^/[a-z0-9][a-z0-9/-]{0,63}$")


def normalize_bottom_nav_slots(stored: object) -> Optional[list[str]]:
    """The member's stored choice, or ``None`` when they have not made one.

    Anything malformed in the JSON column — a non-list, a non-string entry, a
    path of the wrong shape — degrades to "never chosen" (or drops the bad
    entry) rather than raising: this is read on every ``/auth/me``, and a bad
    value must cost the member their customisation, not their session
    (pitfall #19).
    """
    if not isinstance(stored, list):
        return None
    slots: list[str] = []
    for value in stored:
        if (
            isinstance(value, str)
            and _BOTTOM_NAV_PATH.match(value)
            and value not in slots
        ):
            slots.append(value)
        if len(slots) == BOTTOM_NAV_CONFIGURABLE_SLOTS:
            break
    return slots or None


class EventNeeds(BaseModel):
    """What the calling member wants every event that asks to know.

    Owner decision 2026-12-02: kept on the profile so an RSVP starts filled
    in. Written as a whole; a blank or ``null`` clears the value. 500
    characters, the same limit as the RSVP's own fields they are copied into.
    """

    dietary_restrictions: Optional[str] = Field(default=None, max_length=500)
    accessibility_needs: Optional[str] = Field(default=None, max_length=500)

    model_config = ConfigDict(extra="forbid")


class BottomNavigationPreference(BaseModel):
    """The calling member's bottom-bar tabs, written as a whole.

    ``slots`` is the left and right tab in order; ``null`` clears the choice
    and returns the bar to its role-based defaults.
    """

    slots: Optional[list[str]] = Field(
        default=None, min_length=1, max_length=BOTTOM_NAV_CONFIGURABLE_SLOTS
    )

    model_config = ConfigDict(extra="forbid")

    @field_validator("slots")
    @classmethod
    def _validate_slots(cls, v: Optional[list[str]]) -> Optional[list[str]]:
        if v is None:
            return v
        for path in v:
            if not _BOTTOM_NAV_PATH.match(path):
                raise ValueError(f"Not a navigation path: {path!r}")
        if len(set(v)) != len(v):
            raise ValueError("The same tab cannot fill both slots")
        return v


def _clean_preferred_name(value: Optional[str]) -> Optional[str]:
    """Trim, and treat a blank as "no preferred name" so clearing the box
    stores NULL rather than an empty string that would render as no name."""
    if value is None:
        return None
    value = value.strip()
    return value or None


class EmergencyContact(BaseModel):
    """Emergency contact schema"""

    name: str = Field(..., min_length=1, max_length=100)
    relationship: str = Field(..., min_length=1, max_length=50)
    phone: str = Field(..., max_length=20)
    email: Optional[EmailStr] = None
    is_primary: bool = False


class NewEmergencyContact(EmergencyContact):
    """A contact on a member being created: its phone is always a new write.

    Apart from ``EmergencyContact`` because responses use that one, and a
    member whose stored number predates the rule must still load.
    """

    @field_validator("phone")
    @classmethod
    def _valid_phone(cls, v: str) -> str:
        return validate_contact_phone(v)


class _UserBaseFields(BaseModel):
    """Every `UserBase` field except `email`.

    Split out because the request and response schemas disagree about `email`:
    a create requires it, while a response withholds it (`null`) from a caller
    the organization's contact-visibility rules do not allow to see it. A
    response that inherited the required `email` from `UserBase` declared a
    contract the endpoint already broke.
    """

    username: str = Field(..., min_length=3, max_length=100)
    first_name: Optional[str] = Field(None, max_length=100)
    middle_name: Optional[str] = Field(None, max_length=100)
    last_name: Optional[str] = Field(None, max_length=100)
    membership_number: Optional[str] = Field(None, max_length=50)
    date_of_birth: Optional[date] = None
    hire_date: Optional[date] = None
    preferred_name: Optional[str] = Field(
        None,
        max_length=100,
        description=(
            "Name the member goes by on everyday screens, in place of "
            "first_name. Reports and legal records keep first_name."
        ),
    )

    @field_validator("preferred_name")
    @classmethod
    def _clean_preferred_name(cls, v: Optional[str]) -> Optional[str]:
        return _clean_preferred_name(v)


class UserBase(_UserBaseFields):
    """Base user schema with common fields"""

    email: EmailStr


class UserCreate(UserBase):
    """Schema for creating a new user"""

    password: str = Field(..., min_length=12)
    phone: Optional[str] = Field(None, max_length=20)
    mobile: Optional[str] = Field(None, max_length=20)

    @field_validator("phone", "mobile")
    @classmethod
    def _valid_member_phone(cls, v: Optional[str]) -> Optional[str]:
        # A create is always a new write (W04-7); see app/utils/phone_numbers.py.
        return validate_member_phone(v)


#: What a ``member_status`` may look like before the organization's tier list
#: is consulted: the shape ``MembershipTier.id`` is validated to, lowercased.
MEMBER_STATUS_SLUG = re.compile(r"[a-z0-9][a-z0-9_-]{0,49}")


#: Retired stopped being a standing of its own on 2026-12-27: it is a mark on a
#: Life member, who keeps Life.
RETIRED_IS_A_MARK = (
    "Retired is not a membership status. Give the member Life, then mark them "
    "Retired on the Membership tab of Edit Member."
)


class MembershipClassificationFields(BaseModel):
    """The two independent facts ``membership_type`` used to fuse.

    Mixed into both the create and update schemas rather than repeated,
    because the validators have to agree: a value one endpoint accepts and the
    other rejects would be worse than neither accepting it.

    Accepting these at all is what makes the motivating cases reachable — an
    administrative probationer, an operational life member — since the
    reconciliation listener on ``User`` can only preserve a pair some caller is
    able to set. Omit both and the listener derives them from
    ``membership_type`` exactly as before, so existing clients are unaffected.
    """

    member_class: Optional[str] = Field(
        None, description="operational | administrative | social"
    )
    member_status: Optional[str] = Field(
        None,
        description=(
            "prospective | probationary | regular | life | honorary | junior, "
            "or one of the department's tier ids"
        ),
    )

    @field_validator("member_class")
    @classmethod
    def _known_member_class(cls, value: Optional[str]) -> Optional[str]:
        """Reject an unknown class rather than storing it.

        Unlike ``membership_type`` — which doubles as a free-form membership
        *tier* id and so cannot be constrained — these two are a closed
        vocabulary. A typo would put a member in no class at all, which reads
        as "not operational" and quietly removes them from ballots.
        """
        if value is None:
            return None
        normalised = value.strip().lower()
        if normalised not in MemberClass.ALL:
            raise ValueError(
                f"Unknown member_class '{value}'. "
                f"Expected one of: {', '.join(MemberClass.ALL)}."
            )
        return normalised

    @field_validator("member_status")
    @classmethod
    def _known_member_status(cls, value: Optional[str]) -> Optional[str]:
        """Shape only. The full check is the organization's.

        ``member_status`` holds a built-in status *or* one of the department's
        own membership tier ids (``senior``), and the schema cannot see the
        organization. It settles the spelling and refuses anything that is
        not a slug; the endpoint checks the value against
        ``accepted_member_statuses`` for the caller's organization.
        """
        if value is None:
            return None
        normalised = canonical_member_status(value)
        if normalised is None:
            return None
        if normalised == MemberStatus.RETIRED:
            raise ValueError(RETIRED_IS_A_MARK)
        if not MEMBER_STATUS_SLUG.fullmatch(normalised):
            raise ValueError(
                f"Unknown member_status '{value}'. Expected one of "
                f"{', '.join(MemberStatus.ALL)} or one of the organization's "
                "membership tier ids."
            )
        return normalised


CREATABLE_MEMBER_STATUSES = frozenset({"active", "inactive", "leave"})


class AdminUserCreate(MembershipClassificationFields):
    """Schema for admin/secretary creating a new member"""

    username: str = Field(..., min_length=3, max_length=100)

    @field_validator("username")
    @classmethod
    def _username_can_sign_in(cls, v: str) -> str:
        # Sign-in refuses anything else, and reads a name holding "@" as an
        # email address, which another member may have.
        if not SIGN_IN_USERNAME_PATTERN.fullmatch(v):
            raise ValueError(
                "Username can only contain letters, numbers, dots, hyphens, "
                "and underscores"
            )
        return v

    email: EmailStr
    first_name: str = Field(..., min_length=1, max_length=100)
    middle_name: Optional[str] = Field(None, max_length=100)
    last_name: str = Field(..., min_length=1, max_length=100)
    preferred_name: Optional[str] = Field(
        None,
        max_length=100,
        description=(
            "Name the member goes by on everyday screens, in place of "
            "first_name. Reports and legal records keep first_name."
        ),
    )

    @field_validator("preferred_name")
    @classmethod
    def _clean_preferred_name(cls, v: Optional[str]) -> Optional[str]:
        return _clean_preferred_name(v)

    membership_number: Optional[str] = Field(
        None,
        max_length=50,
        description="Membership number; auto-assigned if not provided and membership ID is enabled",
    )
    phone: Optional[str] = Field(None, max_length=20)
    mobile: Optional[str] = Field(None, max_length=20)

    @field_validator("phone", "mobile")
    @classmethod
    def _valid_member_phone(cls, v: Optional[str]) -> Optional[str]:
        # A create is always a new write (W04-7); see app/utils/phone_numbers.py.
        return validate_member_phone(v)

    date_of_birth: Optional[date] = None
    hire_date: Optional[date] = None

    member_status: Optional[str] = Field(
        None,
        description=(
            "prospective | probationary | regular | life | honorary | junior, "
            "or one of the department's tier ids"
        ),
    )

    # Department info
    rank: Optional[str] = Field(None, max_length=100)
    station: Optional[str] = Field(None, max_length=100)
    platoon: Optional[str] = Field(None, max_length=20)

    # Address
    address_street: Optional[str] = Field(None, max_length=255)
    address_city: Optional[str] = Field(None, max_length=100)
    address_state: Optional[str] = Field(None, max_length=50)
    address_zip: Optional[str] = Field(None, max_length=20)
    address_country: Optional[str] = Field(default="USA", max_length=100)

    # Emergency contacts
    emergency_contacts: List[NewEmergencyContact] = Field(default_factory=list)

    # Admin options
    password: Optional[str] = Field(
        None,
        min_length=12,
        description="Optional initial password. If omitted a temporary password is auto-generated.",
    )
    role_ids: List[UUID] = Field(
        default_factory=list, description="Initial roles to assign"
    )
    already_serving: bool = Field(
        default=False,
        description=(
            "The member comes from an existing roster, so they start cleared "
            "to staff even when the department starts new probationary members "
            "not cleared"
        ),
    )
    status: Optional[str] = Field(
        None,
        description=(
            "Initial account status: active (the default), inactive or leave. "
            "Statuses that end or suspend membership are reached through the "
            "status change, which records the separation."
        ),
    )

    @field_validator("status")
    @classmethod
    def _creatable_status(cls, v: Optional[str]) -> Optional[str]:
        # W08-1: a member may be added inactive or on leave. Dropped, retired,
        # archived and suspended are not starting states: each closes or
        # suspends service, which the status change records (service history,
        # property return) and a create would silently skip.
        if v is None:
            return v
        v = v.strip().lower()
        if v not in CREATABLE_MEMBER_STATUSES:
            allowed = ", ".join(sorted(CREATABLE_MEMBER_STATUSES))
            raise ValueError(f"A new member's status must be one of: {allowed}")
        return v

    send_welcome_email: bool = Field(
        default=True, description="Send welcome email with password setup link"
    )
    # Also create the member an account in the connected directory (Google
    # Workspace or Microsoft 365). The member's Logbook email then becomes a
    # generated department address -- the account's -- and the email given
    # above is kept as their personal address, where passwords are sent.
    create_directory_account: bool = Field(
        default=False,
        description=(
            "Create an account in the connected Google Workspace or Microsoft "
            "365 directory at a generated department address"
        ),
    )


class UserUpdate(MembershipClassificationFields, RefusesNull):
    """Schema for updating a user"""

    # Member class and status are the two independent facts `membership_type`
    # used to fuse. Accepting them here is what makes an administrative
    # probationer expressible at all — the reconciliation listener on `User`
    # can only preserve a pair some caller is able to set. Omit both and the
    # listener derives them from `membership_type` as before, so existing
    # clients are unaffected.
    member_class: Optional[str] = Field(
        None, description="operational | administrative | social"
    )
    member_status: Optional[str] = Field(
        None,
        description=(
            "prospective | probationary | regular | life | honorary | junior, "
            "or one of the department's tier ids"
        ),
    )

    first_name: Optional[str] = Field(None, max_length=100)
    middle_name: Optional[str] = Field(None, max_length=100)
    last_name: Optional[str] = Field(None, max_length=100)
    preferred_name: Optional[str] = Field(
        None,
        max_length=100,
        description=(
            "Name the member goes by on everyday screens, in place of "
            "first_name. Reports and legal records keep first_name."
        ),
    )
    phone: Optional[str] = Field(None, max_length=20)
    mobile: Optional[str] = Field(None, max_length=20)
    personal_email: Optional[str] = Field(None, max_length=255)
    membership_number: Optional[str] = Field(None, max_length=50)
    date_of_birth: Optional[date] = None
    hire_date: Optional[date] = None

    # Department info
    rank: Optional[str] = Field(None, max_length=100)
    station: Optional[str] = Field(None, max_length=100)
    platoon: Optional[str] = Field(None, max_length=20)

    # Address
    address_street: Optional[str] = Field(None, max_length=255)
    address_city: Optional[str] = Field(None, max_length=100)
    address_state: Optional[str] = Field(None, max_length=50)
    address_zip: Optional[str] = Field(None, max_length=20)
    address_country: Optional[str] = Field(None, max_length=100)

    # Emergency contacts
    emergency_contacts: Optional[List[EmergencyContact]] = None

    no_longer_rides: Optional[bool] = Field(
        None,
        description=(
            "An operational member who has stopped riding: left out of shift "
            "signup, and covered by a training exemption for non-riding members"
        ),
    )

    # The profile handler skips a null on emergency_contacts (an empty list is
    # how contacts are removed), so a null would answer 200 and change nothing.
    # A null name would clear the member's legal name, which AdminUserCreate
    # never allows to be absent.
    null_refused = frozenset(
        {"emergency_contacts", "first_name", "last_name", "no_longer_rides"}
    )

    @field_validator("preferred_name")
    @classmethod
    def _clean_preferred_name(cls, v: Optional[str]) -> Optional[str]:
        return _clean_preferred_name(v)

    @field_validator("first_name", "last_name")
    @classmethod
    def _require_name(cls, v: Optional[str], info: ValidationInfo) -> Optional[str]:
        # Reports and legal records print first_name and last_name, so an
        # emptied box must be refused, not stored as "" behind a success toast.
        if v is None:
            return v
        cleaned = v.strip()
        if not cleaned:
            label = "First name" if info.field_name == "first_name" else "Last name"
            raise ValueError(f"{label} cannot be blank.")
        return cleaned


class _UserResponseFields(_UserBaseFields, UTCResponseBase):
    """The fields every user response shares.

    The record timestamps are optional here because ``UserProfileResponse``
    withholds them from directory-only callers; ``UserResponse`` narrows them
    back to required. Both derive from this rather than one from the other, so
    the profile schema does not widen a type its parent promises is set.
    """

    id: UUID
    organization_id: UUID
    # Optional because it is withheld from a caller the contact-visibility
    # rules exclude (see `_clear_hidden_contact_fields` in the users endpoint).
    # A plain str, not EmailStr: the app itself stores reserved `.invalid`
    # placeholders (the shift history import's former members, anonymized
    # members), which EmailStr refuses, and one such row failed the whole
    # roster with a 500. Addresses are validated where they are written.
    email: Optional[str] = None
    photo_url: Optional[str] = None
    personal_email: Optional[str] = None
    status: str
    membership_type: Optional[str] = None
    member_class: Optional[str] = None
    member_status: Optional[str] = None
    compliance_exempt: bool = False
    no_longer_rides: bool = False
    retired_on: Optional[date] = None
    # Optional so profile redaction can withhold them from directory-only
    # callers (see `_clear_directory_only_profile_metadata` in the users
    # endpoint). None means "not disclosed to this caller" — a neutral False
    # would misreport an MFA-enabled account as unprotected, so absence must
    # stay distinguishable from a real value. Always populated from the ORM
    # for self/leadership.
    email_verified: Optional[bool] = None
    mfa_enabled: Optional[bool] = None
    last_login_at: Optional[datetime] = None
    created_at: Optional[datetime] = None
    updated_at: Optional[datetime] = None

    # Contact info - conditionally included
    phone: Optional[str] = None
    mobile: Optional[str] = None

    # Department info
    rank: Optional[str] = None
    station: Optional[str] = None
    platoon: Optional[str] = None

    # Address info
    address_street: Optional[str] = None
    address_city: Optional[str] = None
    address_state: Optional[str] = None
    address_zip: Optional[str] = None
    address_country: Optional[str] = None

    # Emergency contacts
    emergency_contacts: List[EmergencyContact] = Field(default_factory=list)

    # Computed fields. full_name is the legal name (first + last);
    # display_name substitutes the preferred name for everyday screens.
    full_name: Optional[str] = None
    display_name: Optional[str] = None

    @field_validator("emergency_contacts", mode="before")
    @classmethod
    def coerce_null_emergency_contacts(cls, v: object) -> object:
        """Coerce NULL (from DB) to empty list so Pydantic doesn't reject it."""
        return v if v is not None else []

    model_config = _response_config


class UserResponse(_UserResponseFields):
    """
    Schema for user response (without sensitive data like password)

    Contact information (phone, email, mobile) will be conditionally
    included based on organization settings.
    """

    created_at: datetime
    updated_at: datetime

    model_config = _response_config


class UserListResponse(BaseModel):
    """Schema for listing users with optional contact information"""

    id: UUID
    organization_id: UUID
    username: str
    email: Optional[str] = None  # Conditionally included
    first_name: Optional[str] = None
    middle_name: Optional[str] = None
    last_name: Optional[str] = None
    preferred_name: Optional[str] = None
    full_name: Optional[str] = None
    display_name: Optional[str] = None
    membership_number: Optional[str] = None
    phone: Optional[str] = None  # Conditionally included
    mobile: Optional[str] = None  # Conditionally included
    photo_url: Optional[str] = None
    status: str
    membership_type: Optional[str] = None
    member_class: Optional[str] = None
    member_status: Optional[str] = None
    compliance_exempt: bool = False
    no_longer_rides: bool = False
    retired_on: Optional[date] = None
    hire_date: Optional[date] = None

    # Department info
    rank: Optional[str] = None
    station: Optional[str] = None
    platoon: Optional[str] = None
    # Whether they are cleared to staff today; null when it does not apply.
    # Never why: that is for the member, confirmers and members-managers.
    cleared_to_staff: Optional[bool] = None

    model_config = _response_config


class MemberDirectoryEntry(BaseModel):
    """One row of the member directory (``GET /users/directory``).

    USR-8: what a member *without* ``members.manage`` sees of a colleague —
    the fields the Members page's directory view shows, and nothing it hides.
    ``username``, ``hire_date``, ``station``, ``platoon``, ``membership_type``
    and the classification fields stay on ``UserListResponse`` for the roster's
    other callers; they are deliberately absent here, not merely unset, so a
    later change cannot widen the directory by populating them.
    """

    id: UUID
    first_name: Optional[str] = None
    middle_name: Optional[str] = None
    last_name: Optional[str] = None
    preferred_name: Optional[str] = None
    full_name: Optional[str] = None
    display_name: Optional[str] = None
    membership_number: Optional[str] = None
    photo_url: Optional[str] = None
    status: str
    rank: Optional[str] = None
    email: Optional[str] = None  # Conditionally included
    phone: Optional[str] = None  # Conditionally included
    mobile: Optional[str] = None  # Conditionally included
    # Whether they are cleared to staff today; null when it does not apply.
    # Never why: that is for the member, confirmers and members-managers.
    cleared_to_staff: Optional[bool] = None

    model_config = _response_config


class RoleResponse(BaseModel):
    """Schema for role response"""

    id: UUID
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
    # office | committee | system; the profile groups a member's positions by it.
    kind: str = "office"

    @field_validator("kind", mode="before")
    @classmethod
    def _coerce_null_kind(cls, v: object) -> object:
        return v if v else "office"

    @field_validator("permissions", mode="before")
    @classmethod
    def coerce_null_permissions(cls, v: object) -> object:
        """Coerce NULL (from DB) to empty list so Pydantic doesn't reject it."""
        return v if v is not None else []

    model_config = _response_config


class UserWithRolesResponse(UserResponse):
    """User response with roles included"""

    roles: List[RoleResponse] = []
    # When a sign-in lockout is in force, until when (W02-4). Disclosed to
    # members.manage holders only, who can lift it; None for everyone else
    # and once the lock has expired.
    locked_until: Optional[datetime] = None
    # Whether the member has a registered passkey, so the admin screen can
    # offer to remove one from a lost phone. Disclosed to members.manage
    # holders only; None for everyone else.
    has_passkey: Optional[bool] = None
    # The provider the member's record is tied to ("google", "microsoft",
    # "authentik"), so the admin screen can offer to clear it. Disclosed to
    # members.manage holders only; None for everyone else.
    oauth_provider: Optional[str] = None
    temporary_password: Optional[str] = Field(
        None, description="Auto-generated temporary password (only present on creation)"
    )

    model_config = _response_config


class MemberDirectoryAccountSummary(BaseModel):
    """The directory account outcome of adding a member, when one applied."""

    provider: str
    provider_name: str
    status: str
    email: str
    credentials_sent: bool = False
    last_error: Optional[str] = None


class MemberCreateResponse(UserWithRolesResponse):
    """A created member, with what happened in the connected directory."""

    directory_account: Optional[MemberDirectoryAccountSummary] = None
    #: A new probationary member the department starts not cleared to staff.
    starts_not_cleared: bool = False


class MemberEmailChoice(BaseModel):
    """One optional kind of email and the calling member's setting for it."""

    key: str
    label: str
    audience: str
    includes: List[str]
    # The member's own choice for this kind, ignoring the Email notifications
    # switch, so switching that back on restores each choice as it was.
    enabled: bool


class MemberEmailChoicesResponse(BaseModel):
    """The optional emails the calling member can turn off, and the always-sent
    ones, by label only, so the settings screen can say what cannot be."""

    email_notifications: bool
    choices: List[MemberEmailChoice]
    always_sent: List[str]


class NotificationPreferences(BaseModel):
    """Notification preferences schema.

    Email is the primary channel; the flags here govern which notifications a
    member receives on top of the announcements they always get by email.
    """

    # The single master email switch. A second `email` key used to sit beside
    # this one meaning the same thing, read by one sender and written by a
    # different screen; migration 20260816_0007 folded it in here.
    email_notifications: bool = True
    # Mutes the SMS *addition* to the emails a member already receives, and
    # only for the urgent alerts in notification_channels.SmsAlert. Defaults
    # to True because the effective opt-in is the recorded TCPA consent, which
    # fails closed — turning this off is how a consenting member silences
    # texts without losing the email.
    sms_notifications: bool = True
    event_reminders: bool = True
    training_reminders: bool = True
    # Per-kind email choices, {"shift_notices": false}, keyed by
    # app.services.email_policy.EmailKind. The update endpoint drops unknown
    # and required kinds and merges the rest into what is stored, so sending
    # one kind leaves the member's other choices alone.
    email_kinds: Optional[Dict[str, bool]] = None

    model_config = _response_config


class ContactInfoUpdate(RefusesNull):
    """Schema for updating contact information and notification preferences"""

    email: Optional[EmailStr] = None
    phone: Optional[str] = Field(None, max_length=20)
    mobile: Optional[str] = Field(None, max_length=20)
    notification_preferences: Optional[NotificationPreferences] = None

    # The handler skips both when they are None, so a null would answer 200 and
    # change nothing; the email column is NOT NULL and preferences are merged,
    # never cleared. Phone and mobile are different: null clears them.
    null_refused = frozenset({"email", "notification_preferences"})


class UserProfileResponse(_UserResponseFields):
    """Extended user response with roles and notification preferences"""

    # These account-management fields are cleared when this schema is used as
    # a directory profile for a caller who has only ``members.view``.
    email_verified: Optional[bool] = None
    mfa_enabled: Optional[bool] = None
    last_login_at: Optional[datetime] = None
    created_at: Optional[datetime] = None
    updated_at: Optional[datetime] = None
    roles: List[RoleResponse] = []
    notification_preferences: Optional[dict] = None
    # Resolved (defaults applied) for the member themselves and for
    # members.manage holders; cleared to None for anyone else — what a
    # colleague chose to hide is itself private. See `get_user_with_roles`.
    profile_visibility: Optional[ProfileVisibility] = None

    @field_validator("profile_visibility", mode="before")
    @classmethod
    def _resolve_profile_visibility(cls, v: object) -> object:
        """A NULL column is "never chosen", not "no visibility object".

        Resolving here means every payload built from the ORM carries the
        complete five-key object, so no reader has to know the defaults. An
        already-built ``ProfileVisibility`` passes through untouched.
        """
        if isinstance(v, ProfileVisibility):
            return v
        return normalize_profile_visibility(v)

    model_config = _response_config


class PastPositionResponse(BaseModel):
    """An office or committee seat the member held and has since given up.

    ``name`` is the position's current name, or the name it had when held if
    the position has since been deleted (then ``position_id`` is null).
    """

    id: str
    position_id: Optional[str] = None
    name: str
    kind: Optional[str] = None
    # The department's calendar days. With a month or year precision, only
    # that much of the date is known.
    started_on: date
    started_precision: DatePrecision
    started_circa: bool
    ended_on: date
    ended_precision: DatePrecision
    ended_circa: bool


class MemberProfileResponse(UserProfileResponse):
    """``GET /users/{id}/with-roles``: the profile and digital ID card's read.

    Carries figures computed for display that the profile's write endpoints,
    which return ``UserProfileResponse``, do not recompute.
    """

    # The date credited service runs from, for "Member since": the hire date
    # for a member who never left, later for one who returned after a break.
    # See ``member_service_history_service.service_since``.
    service_since: Optional[date] = None
    # Offices and committee seats held earlier, newest first (owner decision
    # 2026-11-06). Shown wherever the profile shows the positions held now, so
    # it carries the same audience; the baseline Member position and the rank
    # mirrors are left out, as they are from the current list.
    past_positions: list[PastPositionResponse] = Field(default_factory=list)


class AdminPasswordReset(BaseModel):
    """Schema for admin resetting a user's password"""

    new_password: str = Field(
        ..., min_length=12, max_length=128, description="New password for the user"
    )
    force_change: bool = Field(
        default=True,
        description="Require the user to change the password on next login",
    )


class MemberAuditLogEntry(UTCResponseBase):
    """Schema for member audit history entries"""

    id: int
    timestamp: datetime
    event_type: str
    severity: str
    description: str
    changed_by_username: Optional[str] = None
    changed_by_user_id: Optional[str] = None
    event_data: Optional[dict] = None

    model_config = _response_config


class DeletionImpactRecord(BaseModel):
    """Rows in one table that a permanent delete removes with the member."""

    table: str
    label: str
    count: int


class DeletionImpactResponse(BaseModel):
    """Schema for member deletion impact assessment"""

    user_id: str
    full_name: Optional[str] = None
    display_name: Optional[str] = None
    status: str
    training_records: int = 0
    # Individually assigned items plus open pool issuances the member holds.
    # A permanent delete returns these to stock rather than destroying them.
    inventory_items: int = 0
    # Items checked out to the member; checked back in on a permanent delete.
    checked_out_items: int = 0
    # Documents the member uploaded; kept, with the uploader cleared.
    documents: int = 0
    # Every table whose rows are deleted with the member, derived from the
    # models' ON DELETE CASCADE references, largest first.
    removed_records: List[DeletionImpactRecord] = Field(default_factory=list)
    # Rows a permanent delete removes outright: the sum of removed_records.
    total_records: int = 0
