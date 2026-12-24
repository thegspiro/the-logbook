"""
Email Template Schemas

Pydantic schemas for email template API requests and responses.
"""

from datetime import datetime, timezone
from typing import Any, Dict, List, Literal, Optional, Union

from pydantic import BaseModel, EmailStr, Field, field_validator, model_validator

from app.schemas.base import UTCResponseBase


class TemplateVariable(BaseModel):
    """Describes an available template variable"""

    name: str
    description: str


class EmailAttachmentResponse(UTCResponseBase):
    """Response schema for an email attachment"""

    id: str
    filename: str
    content_type: str
    file_size: Optional[str] = None
    created_at: datetime

    model_config = {"from_attributes": True}


class EmailTemplateBackupResponse(UTCResponseBase):
    """A template as it stood before a release reset it, and its restore draft.

    The ``subject`` / ``html_body`` / ``text_body`` fields are the backup as
    saved. The ``restored_*`` fields are what Restore loads into the editor:
    the department's own subject and plain text, and its title and message
    placed inside the current design. Nothing is written until the admin
    saves the draft.
    """

    id: str
    template_id: Optional[str] = None
    reason: str
    created_at: datetime
    subject: Optional[str] = None
    html_body: Optional[str] = None
    text_body: Optional[str] = None
    restored_subject: str
    restored_html_body: str
    restored_text_body: Optional[str] = None


class EmailTemplateResponse(UTCResponseBase):
    """Response schema for an email template"""

    id: str
    organization_id: str
    template_type: str
    name: str
    description: Optional[str] = None
    subject: str
    html_body: str
    text_body: Optional[str] = None
    # Always null now: every email renders with the built-in stylesheet.
    # Kept in the response so clients reading the field still find it.
    css_styles: Optional[str] = None
    footer_key: Optional[str] = None
    header_accent: Optional[str] = None
    status_chip: Optional[str] = None
    layout: Optional[str] = None
    is_active: bool
    allow_attachments: bool
    default_cc: Optional[List[str]] = None
    default_bcc: Optional[List[str]] = None
    default_cc_position_ids: Optional[List[str]] = None
    available_variables: List[TemplateVariable] = []
    attachments: List[EmailAttachmentResponse] = []
    # Both are computed per request rather than stored, and both answer a
    # question the list view could not previously answer without opening
    # every notice in turn: which of these have we actually changed, and
    # which of them does the department actually send?
    #
    # Defaulted rather than required because they are only populated by the
    # list endpoint. A single-template GET has no reason to run the count,
    # and a caller reading `sent_count == 0` off one would be reading a
    # figure nobody computed.
    is_customized: bool = False
    sent_count: int = 0
    # True for the types a department cannot switch off (ALWAYS_SENT_TYPES),
    # so the editor disables the switch rather than offering one the API
    # refuses.
    always_sent: bool = False
    # True where the editor offers no CC/BCC: the credential templates and the
    # ones naming a member's medical screening (is_never_copied).
    never_copied: bool = False
    # Built by the action or task that sends it (a private status link, the
    # medical clearance digest's member list), so it cannot be scheduled
    # (is_never_scheduled).
    never_scheduled: bool = False
    created_at: datetime
    updated_at: datetime
    created_by: Optional[str] = None
    updated_by: Optional[str] = None

    model_config = {"from_attributes": True}


def _known_colourway(value: Optional[str]) -> Optional[str]:
    """Reject a hex nobody has checked the contrast of.

    The accent carries white button text and tints the chip behind text of
    its own colour. Both are the sort of thing that looks fine to whoever
    picks it and fails WCAG for the member squinting at a phone in
    daylight, so the choice is limited to the seven that are tested.
    """
    if value is None:
        return None
    from app.services.email_theme import CHIP_TINTS

    normalised = value.strip().lower()
    if normalised not in CHIP_TINTS:
        raise ValueError(
            f"{value!r} is not one of the available accents: "
            + ", ".join(sorted(CHIP_TINTS))
        )
    return normalised


def _renderable_layout(value: Optional[str]) -> Optional[str]:
    """A layout with no matching content class renders unstyled.

    The stylesheet carries one ``.content`` class per layout, so an
    unrecognised value would put a class on the card that nothing
    defines — and the inliner drops what it cannot match without a word.
    """
    if value is None:
        return None
    from app.services.email_theme import LAYOUTS

    normalised = value.strip().lower()
    if normalised not in LAYOUTS:
        raise ValueError(f"{value!r} is not a layout: " + ", ".join(LAYOUTS))
    return normalised


#: The largest value a MySQL ``TEXT`` column holds, in bytes.
_MYSQL_TEXT_BYTES = 65_535


class EmailTemplateUpdate(BaseModel):
    """Schema for updating an email template"""

    name: Optional[str] = Field(None, min_length=1, max_length=255)
    subject: Optional[str] = Field(None, min_length=1, max_length=500)
    html_body: Optional[str] = Field(None, min_length=1)
    text_body: Optional[str] = None
    # Accepted so older clients are not refused, but never stored or used:
    # every email renders with the built-in stylesheet.
    css_styles: Optional[str] = None
    footer_key: Optional[str] = Field(
        None,
        max_length=32,
        description=(
            "Key of the footer this template closes with. Empty string means "
            "the department's default footer."
        ),
    )
    header_accent: Optional[str] = Field(
        None,
        description=(
            "Accent hex. Must be one of the seven ACCENT_* constants — the "
            "only colours whose chip tint and white button text have been "
            "checked for contrast."
        ),
    )
    status_chip: Optional[str] = Field(None, max_length=40)
    layout: Optional[str] = Field(None, description="notice | receipt | digest")
    description: Optional[str] = None
    is_active: Optional[bool] = None
    allow_attachments: Optional[bool] = None
    default_cc: Optional[List[EmailStr]] = None
    default_bcc: Optional[List[EmailStr]] = None
    # Positions whose current holders are copied. Checked against the
    # department's own positions when saved; null or [] copies nobody.
    default_cc_position_ids: Optional[List[str]] = Field(None, max_length=50)

    @field_validator("default_cc_position_ids")
    @classmethod
    def _position_ids_are_ids(cls, value: Optional[List[str]]) -> Optional[List[str]]:
        if value is None:
            return None
        cleaned = list(dict.fromkeys(v.strip() for v in value if v and v.strip()))
        if any(len(v) > 36 for v in cleaned):
            raise ValueError("Each CC position must be a position id.")
        return cleaned

    @field_validator("html_body", "text_body")
    @classmethod
    def _body_fits_its_column(cls, value: Optional[str]) -> Optional[str]:
        # Counted in bytes, as the column does. Past the limit MySQL refuses
        # the row, which reached the editor as an unexplained server error.
        if value is not None and len(value.encode("utf-8")) > _MYSQL_TEXT_BYTES:
            raise ValueError(
                "This is too long to save. Shorten it, or link to pictures "
                "instead of pasting them in."
            )
        return value

    @field_validator("header_accent")
    @classmethod
    def _accent_must_be_a_known_colourway(cls, value: Optional[str]) -> Optional[str]:
        return _known_colourway(value)

    @field_validator("layout")
    @classmethod
    def _layout_must_be_one_we_render(cls, value: Optional[str]) -> Optional[str]:
        return _renderable_layout(value)


class EmailTemplatePreviewRequest(BaseModel):
    """Request schema for previewing a rendered email template.

    If ``context`` is not provided (or is empty), the preview endpoint
    will automatically populate it with type-appropriate sample data
    from ``SAMPLE_CONTEXT`` in the email template service.

    If ``member_id`` is provided, the preview will use real member data
    (name, email, etc.) instead of static sample values.
    """

    subject: Optional[str] = None
    html_body: Optional[str] = None
    text_body: Optional[str] = None
    # Accepted so older clients are not refused, but never stored or used:
    # every email renders with the built-in stylesheet.
    css_styles: Optional[str] = None
    footer_key: Optional[str] = Field(
        None,
        max_length=32,
        description="Preview with this footer instead of the template's saved one",
    )
    # So the accent swatches and the chip field show their effect before the
    # admin commits to it — the same reason the body is an override.
    header_accent: Optional[str] = None
    status_chip: Optional[str] = Field(None, max_length=40)
    layout: Optional[str] = None
    context: Dict[str, Any] = Field(default_factory=dict)

    @field_validator("header_accent", "layout", mode="before")
    @classmethod
    def _blank_means_not_supplied(cls, value: Any) -> Any:
        """A blank accent or layout is an absent one, not an invalid one.

        Both columns are nullable, and a template that has neither renders
        with the colourway and layout shipped for its type — so "unset" is a
        supported state, and the editor holds it as an empty string like any
        other unfilled field. The endpoint below already falls back to the
        saved value for a falsy override; without this the request never got
        that far, and a template with no stored accent 422'd every preview.

        Only on the preview request: an update carrying a blank accent is a
        different thing entirely, a write that would clear a column the UI
        offers no way to clear, and it stays rejected.
        """
        if isinstance(value, str) and not value.strip():
            return None
        return value

    _check_accent = field_validator("header_accent")(_known_colourway)
    _check_layout = field_validator("layout")(_renderable_layout)
    member_id: Optional[str] = Field(
        None, description="Optional member ID to populate preview with real member data"
    )


class EmailTemplatePreviewResponse(BaseModel):
    """Response schema for a rendered email preview"""

    subject: str
    html_body: str
    text_body: Optional[str] = None


# --- Email footer schemas ---


class EmailFooter(BaseModel):
    """One named footer in a department's library."""

    key: str = Field(
        ...,
        min_length=1,
        max_length=32,
        pattern=r"^[a-z0-9][a-z0-9_-]{0,31}$",
        description="Stable identifier templates refer to; not shown to recipients",
    )
    name: str = Field(..., min_length=1, max_length=100)
    description: Optional[str] = Field(None, max_length=300)
    lines: List[str] = Field(
        default_factory=list,
        max_length=6,
        description=(
            "The footer's own sentences, in order. May use the organization "
            "variables, e.g. {{organization_name}}."
        ),
    )
    show_contact: bool = Field(
        True,
        description=(
            "Legacy single switch for the whole contact line. Any per-part "
            "flag left unset inherits it; on the way out it reports whether "
            "any part is shown"
        ),
    )
    show_phone: Optional[bool] = Field(
        None, description="Show the department phone in the contact line"
    )
    show_email: Optional[bool] = Field(
        None, description="Show the department email in the contact line"
    )
    show_website: Optional[bool] = Field(
        None, description="Show the department website in the contact line"
    )
    show_mailing_address: bool = Field(
        False,
        description=(
            "Append the department's mailing address — expected on mail to "
            "people outside the department"
        ),
    )

    @field_validator("lines")
    @classmethod
    def _lines_are_reasonable(cls, value: List[str]) -> List[str]:
        for line in value:
            if len(line) > 300:
                raise ValueError("A footer line may not exceed 300 characters")
        return [line for line in value if line.strip()]

    @model_validator(mode="after")
    def _settle_contact_flags(self) -> "EmailFooter":
        # A client written before the contact line was split sends only
        # show_contact; it meant all three parts, so that is what an unset
        # part inherits. Storing every flag explicitly means the renderer
        # never has to guess for a library saved from here on.
        for flag in ("show_phone", "show_email", "show_website"):
            if getattr(self, flag) is None:
                setattr(self, flag, self.show_contact)
        self.show_contact = bool(
            self.show_phone or self.show_email or self.show_website
        )
        return self


class EmailFooterContactDetails(BaseModel):
    """The organization values a footer's switches would print.

    Shown beside each switch so an admin choosing "phone" can see which
    phone, and can tell that a part the organization left blank will not
    appear however the switch is set.
    """

    phone: str = ""
    email: str = ""
    website: str = ""
    mailing_address: str = ""


class EmailFooterLibrary(BaseModel):
    """A department's whole footer library, saved in one go.

    Saved whole rather than per-footer because the default and the list have
    to stay consistent: a partial save could leave ``default_key`` naming a
    footer that the same request deleted.
    """

    default_key: str = Field(..., min_length=1, max_length=32)
    footers: List[EmailFooter] = Field(..., min_length=1, max_length=12)

    @model_validator(mode="after")
    def _default_exists_and_keys_are_unique(self) -> "EmailFooterLibrary":
        keys = [footer.key for footer in self.footers]
        if len(keys) != len(set(keys)):
            raise ValueError("Two footers cannot share a key")
        if self.default_key not in keys:
            raise ValueError("The default footer must be one of the footers listed")
        return self


class EmailFooterLibraryUpdate(EmailFooterLibrary):
    """A library save, naming the version of the library it was edited from."""

    version: str = Field(
        ...,
        min_length=1,
        max_length=64,
        description=(
            "The `version` the library had when it was read. The save is "
            "refused with a 409 if the library has changed since"
        ),
    )


class EmailFooterLibraryResponse(BaseModel):
    """The library plus what a template may put in a footer line."""

    version: str = Field(..., description="Send this back when saving the library")
    default_key: str
    footers: List[EmailFooter]
    variables: List[TemplateVariable] = []
    usage: Dict[str, int] = Field(
        default_factory=dict,
        description="How many templates currently use each footer key",
    )
    contact_details: EmailFooterContactDetails = Field(
        default_factory=EmailFooterContactDetails
    )


class EmailAppearance(BaseModel):
    """How the department's mail picks between light and dark.

    ``auto`` follows each reader's device or mail app; ``light`` sends the
    light rendering only.
    """

    appearance: Literal["auto", "light"]


# --- Scheduled Email schemas ---


class ScheduledEmailCreate(BaseModel):
    """Request schema for scheduling an email"""

    template_type: str = Field(..., description="Email template type to use")
    template_id: Optional[str] = Field(
        None, description="Specific template ID (optional)"
    )
    to_emails: List[EmailStr] = Field(..., min_length=1)
    cc_emails: Optional[List[EmailStr]] = None
    bcc_emails: Optional[List[EmailStr]] = None
    context: Dict[str, Any] = Field(default_factory=dict)
    scheduled_at: datetime = Field(
        ..., description="When to send the email (UTC datetime)"
    )

    @field_validator("to_emails", "cc_emails", "bcc_emails")
    @classmethod
    def _fits_its_column(cls, value: Optional[List[str]]) -> Optional[List[str]]:
        """Refuse a list longer than its column can store.

        Each list is kept encrypted in a MySQL TEXT column, which holds
        65,535 bytes; strict mode refuses a longer value, so the request
        failed at the commit with a 500. Measured on the stored form itself,
        so nothing the column would have held is refused.
        """
        if value is None:
            return value
        from app.core.encrypted_types import EncryptedJSON

        stored = EncryptedJSON().process_bind_param(list(value), None)
        if len(stored) > _MYSQL_TEXT_BYTES:
            raise ValueError(
                "Too many addresses for one scheduled email. Split the "
                "recipients across more than one."
            )
        return value


class ScheduledEmailUpdate(BaseModel):
    """Request schema for updating a scheduled email"""

    scheduled_at: Optional[datetime] = None
    status: Optional[str] = Field(None, description="Set to 'cancelled' to cancel")


class ScheduledEmailResponse(UTCResponseBase):
    """Response schema for a scheduled email"""

    id: str
    organization_id: str
    template_id: Optional[str] = None
    template_type: str
    to_emails: List[str]
    cc_emails: Optional[List[str]] = None
    bcc_emails: Optional[List[str]] = None
    context: Dict[str, Any] = {}
    scheduled_at: datetime
    status: str
    sent_at: Optional[datetime] = None
    error_message: Optional[str] = None
    created_by: Optional[str] = None
    created_at: datetime
    updated_at: datetime

    model_config = {"from_attributes": True}

    @field_validator(
        "scheduled_at", "sent_at", "created_at", "updated_at", mode="before"
    )
    @classmethod
    def ensure_utc_timezone(cls, v: datetime | None) -> datetime | None:
        """Attach UTC tzinfo to naive datetimes returned by MySQL."""
        if v is None:
            return v
        if isinstance(v, datetime) and v.tzinfo is None:
            return v.replace(tzinfo=timezone.utc)
        return v


# --- Message History schemas ---


class MessageHistoryResponse(UTCResponseBase):
    """Response schema for a sent message log entry"""

    id: str
    organization_id: Optional[str] = None
    to_email: str
    cc_emails: Optional[List[str]] = None
    bcc_emails: Optional[List[str]] = None
    subject: str
    template_type: Optional[str] = None
    status: str
    error_message: Optional[str] = None
    recipient_count: int = 1
    sent_at: datetime
    sent_by: Optional[str] = None

    model_config = {"from_attributes": True}


class MessageHistoryListResponse(BaseModel):
    """Paginated response for message history"""

    items: List[MessageHistoryResponse]
    total: int
    skip: int
    limit: int


# --- Recipient report schemas ---


class RecipientReportMember(UTCResponseBase):
    """One member who received a message, and how often."""

    user_id: str
    name: str
    # Positions the member holds today, for recognising them in the list.
    positions: List[str] = []
    count: int
    last_sent_at: Optional[datetime] = None


class RecipientReportPositionCount(BaseModel):
    position_id: Optional[str] = None
    name: str
    count: int


class RecipientReportSubject(BaseModel):
    subject: str
    count: int


class RecipientReportMessage(UTCResponseBase):
    """One message type (email) or category (in-app) sent in the period."""

    key: str
    label: str
    # True for evaluation, medical screening and leave messages: counted, with
    # no recipients, positions or subjects.
    sensitive: bool
    # True for an in-app category whose subject lines may name a member or
    # quote a record: recipients and positions are listed, subjects are not.
    subjects_hidden: bool = False
    # Subject lines left out of a category that lists them: the event is
    # restricted, or the department message was not sent to everyone.
    withheld_subject_count: int = 0
    total: int
    member_count: int
    non_member_count: int
    last_sent_at: Optional[datetime] = None
    recipients: List[RecipientReportMember] = []
    positions: List[RecipientReportPositionCount] = []
    subjects: List[RecipientReportSubject] = []


class RecipientReportHolder(BaseModel):
    user_id: str
    name: str


class RecipientReportPositionMessage(UTCResponseBase):
    key: str
    label: str
    count: int
    last_sent_at: Optional[datetime] = None


class RecipientReportPositionMember(BaseModel):
    user_id: str
    name: str
    count: int
    # False for a member who held the position when the message was sent and
    # no longer does.
    current: bool


class RecipientReportPosition(UTCResponseBase):
    """What the holders of one position received while they held it."""

    # None for a position that has since been deleted.
    position_id: Optional[str] = None
    name: str
    holders: List[RecipientReportHolder] = []
    total: int
    messages: List[RecipientReportPositionMessage] = []
    members: List[RecipientReportPositionMember] = []


class RecipientReportResponse(UTCResponseBase):
    """Who received each message in a period, by message and by position."""

    channel: str
    # The period reported, which is the one asked for unless it was longer
    # than ``max_days``.
    days: int
    # How far back the delivery log reaches (its retention period).
    max_days: int
    since: datetime
    until: datetime
    total: int
    member_count: int
    non_member_count: int
    # Deliveries of sensitive messages to members: in ``total``, attributed
    # to nobody.
    hidden_count: int
    messages: List[RecipientReportMessage] = []
    positions: List[RecipientReportPosition] = []


class SendTestEmailRequest(BaseModel):
    """Request schema for sending a test email"""

    to_email: Union[Literal[""], EmailStr] = Field(
        "",
        description=(
            "One recipient email address. Blank sends to the requesting user — "
            "the 'send a test to me' button has no other address to offer."
        ),
    )
    template_id: Optional[str] = Field(
        None, description="Optional template ID to use for the test"
    )

    @field_validator("to_email", mode="before")
    @classmethod
    def _trim_address(cls, value: Any) -> Any:
        return value.strip() if isinstance(value, str) else value


class MemberEmailKindResponse(BaseModel):
    """One kind of member email, as classified in services/email_policy."""

    key: str
    label: str
    required: bool
    default_on: bool
    audience: str
    includes: List[str]
    rationale: str
    # The older per-topic setting still honoured for this kind, if any.
    legacy_preference: Optional[str] = None
    # An optional kind this department's leadership has made required.
    department_required: bool = False


class MemberTextAlertResponse(BaseModel):
    """One alert permitted to escalate to a text (notification_channels)."""

    key: str
    label: str
    description: str
    email_kind: str


class MemberEmailPolicyResponse(BaseModel):
    """Every member email and text, and whether members can opt out."""

    emails: List[MemberEmailKindResponse]
    texts: List[MemberTextAlertResponse]
    text_conditions: List[str]
    # Whether the caller may change which optional kinds are required.
    can_edit: bool = False


class MemberEmailPolicyUpdate(BaseModel):
    """The optional kinds this department makes required, replacing the list."""

    required_kinds: List[str] = Field(default_factory=list, max_length=50)


class EmailKindRequiredUpdate(BaseModel):
    """Whether one kind is required by the department, leaving the rest alone."""

    required: bool


class MemberEmailOptOutRow(BaseModel):
    """One current member and the optional emails they have turned off.

    Carries no contact fields: the view answers "who will not hear about
    this", not "how do I reach them", and the directory already governs
    who may see a member's address.
    """

    user_id: str
    name: str
    membership_number: Optional[str] = None
    # Email Notifications is off: every optional kind the department has not
    # made required is stopped, whatever turned_off says.
    email_notifications_off: bool
    # Keys of the optional kinds the member's own setting turns off.
    turned_off: List[str]


class MemberEmailOptOutsResponse(BaseModel):
    """A page of members with opt-outs, read-only."""

    members: List[MemberEmailOptOutRow]
    # Members matching the filter, across every page.
    total: int
    skip: int
    limit: int
    # Current members of the department, opted out or not.
    members_considered: int
    # For each optional kind, how many current members are not emailed it.
    # Zero for a kind the department has made required.
    not_emailed: Dict[str, int]
    # Optional kinds this department has made required, so the screen can say
    # an opt-out from one of them no longer stops it.
    department_required: List[str]
