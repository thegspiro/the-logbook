"""Schemas for the department's public website settings.

Field names are snake_case on the wire, as the model names them.
"""

import ipaddress
import re
from datetime import datetime
from typing import Literal, Optional
from urllib.parse import urlsplit

from pydantic import (
    BaseModel,
    Field,
    ValidationInfo,
    field_validator,
    model_validator,
)

from app.models.public_site import (
    DONATION_URL_MAX_LENGTH,
    EMERGENCY_NOTICE_MAX_LENGTH,
    LETTERING_MAX_LENGTH,
    POST_TITLE_MAX_LENGTH,
    PUBLIC_URL_MAX_LENGTH,
    TAGLINE_MAX_LENGTH,
)
from app.schemas.base import UTCDateTime, UTCResponseBase
from app.services.public_site_station import COLOR

WELCOME_TEXT_MAX_LENGTH = 2_000
ABOUT_TEXT_MAX_LENGTH = 20_000
JOIN_TEXT_MAX_LENGTH = 5_000
SUPPORT_TEXT_MAX_LENGTH = 5_000
CONTACT_TEXT_MAX_LENGTH = 5_000


_LABEL = r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?"
_HOSTNAME = re.compile(rf"{_LABEL}(?:\.{_LABEL})*")
_NOT_A_HOST = "The website's address has a domain name that is not valid"


#: The domains each donation link may point at, by settings column. A link
#: is accepted on the domain itself or any name beneath it (www.paypal.com,
#: account.venmo.com), and nowhere else: the Support page labels each button
#: with its provider's name, so a link that led somewhere else would be
#: lending that name to it.
DONATION_DOMAINS: dict[str, tuple[str, ...]] = {
    "paypal_url": ("paypal.com", "paypal.me"),
    "venmo_url": ("venmo.com",),
    "zeffy_url": ("zeffy.com",),
}

_DONATION_NAMES = {"paypal_url": "PayPal", "venmo_url": "Venmo", "zeffy_url": "Zeffy"}


def normalize_donation_url(column: str, value: Optional[str]) -> Optional[str]:
    """A donation page's address, or ``None`` when blank.

    Held to ``https`` on one of the provider's own domains, with no sign-in
    details and no port. The path and query are kept as typed: they are what
    names the department's page.
    """
    if value is None or not value.strip():
        return None
    text = value.strip()
    name = _DONATION_NAMES[column]
    if any(ch.isspace() or ord(ch) < 0x20 or ord(ch) == 0x7F for ch in text):
        raise ValueError(f"The {name} link cannot contain spaces or line breaks")
    wrong = (
        f"Enter the address of your {name} page, starting with https://"
        f"{DONATION_DOMAINS[column][0]}"
    )
    try:
        parts = urlsplit(text)
        port = parts.port
    except ValueError as exc:
        raise ValueError(wrong) from exc
    host = (parts.hostname or "").lower()
    on_provider = any(
        host == domain or host.endswith(f".{domain}")
        for domain in DONATION_DOMAINS[column]
    )
    if parts.scheme != "https" or not on_provider or not _HOSTNAME.fullmatch(host):
        raise ValueError(wrong)
    if parts.username or parts.password or port is not None:
        raise ValueError(
            f"The {name} link cannot include sign-in details or a port number"
        )
    return text


def normalize_public_url(value: Optional[str]) -> Optional[str]:
    """A website address as ``scheme://host[:port]``, or ``None`` when blank.

    The value is written into every page's canonical link and into the
    sitemap, so it is held to exactly an origin: no path, query, fragment or
    sign-in details, which those would silently inherit.
    """
    if value is None or not value.strip():
        return None
    parts = urlsplit(value.strip())
    if parts.scheme not in ("https", "http") or not parts.hostname:
        raise ValueError(
            "Enter the website's address starting with https://, "
            "for example https://www.example.org"
        )
    if parts.username or parts.password:
        raise ValueError("The website's address cannot include sign-in details")
    if parts.path not in ("", "/") or parts.query or parts.fragment:
        raise ValueError(
            "Enter only the website's address, with nothing after the domain name"
        )
    try:
        port = parts.port
    except ValueError as exc:
        raise ValueError("The website's address has a port that is not valid") from exc
    host = parts.hostname.lower()
    if ":" in host:
        try:
            ipaddress.IPv6Address(host)
        except ValueError as exc:
            raise ValueError(_NOT_A_HOST) from exc
        host = f"[{host}]"
    elif not _HOSTNAME.fullmatch(host):
        # urlsplit accepts any characters up to the first slash as a host, and
        # this value is written into pages, robots.txt and the sitemap.
        raise ValueError(_NOT_A_HOST)
    return f"{parts.scheme}://{host}{f':{port}' if port else ''}"


def normalize_color(value: Optional[str]) -> Optional[str]:
    """A color as ``#rrggbb`` in lower case, or ``None`` when blank.

    Held to exactly that form because it is written into a stylesheet.
    """
    if value is None or not value.strip():
        return None
    color = value.strip().lower()
    if not COLOR.fullmatch(color):
        raise ValueError("Enter a color as # and six digits, for example #b3151d")
    return color


ThemeName = Literal["classic", "modern", "heritage", "station"]


class PublicSiteThemeOption(BaseModel):
    value: str
    label: str
    description: str


class PublicSiteApparatusPreset(BaseModel):
    """A set of colors to start from. The first one offered is what a
    department that has chosen no colors is shown."""

    value: str
    label: str
    door_color: str
    apparatus_color: str
    apparatus_cab_color: str
    apparatus_stripe_color: str


class PublicSitePhotoView(BaseModel):
    id: str
    alt_text: str
    focus: str
    width: int
    height: int
    #: Changes when the picture does; the address of the picture carries it.
    version: str


class PublicSiteTextPhotoView(BaseModel):
    """A photo uploaded for a text, which names it by this id."""

    id: str


class PublicSitePhotoList(BaseModel):
    """The photo in each place on the website that has one, by place."""

    photos: dict[str, PublicSitePhotoView]


class PublicSiteContactOnRecord(BaseModel):
    """The department's own contact details, which the website shows when
    their switches are on. Edited in Organization Settings, not here."""

    phone: Optional[str] = None
    email: Optional[str] = None
    address_lines: list[str] = Field(default_factory=list)


class PublicSiteFormOption(BaseModel):
    """A published, public form the website may link to."""

    id: str
    name: str
    #: Only a signed-in member may send it in, which cannot be done inside a
    #: page of the website: placed there, it is a button to its own page.
    needs_sign_in: bool


class PublicSiteSettingsView(BaseModel):
    enabled: bool
    theme: str
    tagline: Optional[str] = None
    welcome_text: Optional[str] = None
    about_text: Optional[str] = None
    emergency_notice: Optional[str] = None
    show_about: bool
    show_contact: bool
    show_phone: bool
    show_email: bool
    show_address: bool
    show_member_login: bool
    show_events: bool
    show_join: bool
    show_news: bool
    show_minutes: bool
    show_support: bool
    show_history: bool
    show_fundraising: bool
    support_text: Optional[str] = None
    paypal_url: Optional[str] = None
    venmo_url: Optional[str] = None
    zeffy_url: Optional[str] = None
    join_text: Optional[str] = None
    contact_text: Optional[str] = None
    join_form_id: Optional[str] = None
    program_request_form_id: Optional[str] = None
    public_url: Optional[str] = None
    door_color: Optional[str] = None
    apparatus_color: Optional[str] = None
    apparatus_cab_color: Optional[str] = None
    apparatus_stripe_color: Optional[str] = None
    apparatus_lettering: Optional[str] = None
    themes: list[PublicSiteThemeOption]
    apparatus_presets: list[PublicSiteApparatusPreset]
    form_options: list[PublicSiteFormOption]
    #: False while the website cannot link to a form at all: the Forms module
    #: is off, or the members' address is not one the public can reach.
    form_links_available: bool
    #: False while the members' address is not https, or has something after
    #: its domain name. A form then cannot be shown inside a page.
    forms_can_be_framed: bool
    #: Whether the department posts its minutes publicly at all (the Minutes
    #: module is on and its public posting setting is on). While this is
    #: false the website's Minutes page shows nothing, whatever its switch.
    minutes_posted_publicly: bool
    #: Whether History has anything the website can show: its module is on
    #: and at least one of the parts the website has pages for is switched on
    #: in History's own public settings. While this is false there is no
    #: History page, whatever the website's switch says.
    history_parts_public: bool
    #: Whether Fundraising has anything the website can list: its module is
    #: on and at least one active campaign is marked for the public website.
    #: While this is false the Support page lists no campaign, whatever the
    #: website's switch says.
    fundraising_goals_public: bool
    contact_on_record: PublicSiteContactOnRecord
    #: False when this installation holds more than one department: the
    #: website answers only where there is exactly one to answer for.
    servable: bool


class PublicSiteApparatus(BaseModel):
    """The colors and lettering the fire station look draws an engine in."""

    door_color: Optional[str] = None
    apparatus_color: Optional[str] = None
    apparatus_cab_color: Optional[str] = None
    apparatus_stripe_color: Optional[str] = None
    apparatus_lettering: Optional[str] = Field(None, max_length=LETTERING_MAX_LENGTH)

    @field_validator(
        "door_color",
        "apparatus_color",
        "apparatus_cab_color",
        "apparatus_stripe_color",
    )
    @classmethod
    def _is_a_color(cls, value: Optional[str]) -> Optional[str]:
        return normalize_color(value)

    @field_validator("apparatus_lettering", mode="before")
    @classmethod
    def _lettering_is_one_printable_line(cls, value: object) -> object:
        """Tidied rather than refused: pasted text brings non-breaking spaces
        and invisible marks nobody can see to correct, and refusing them would
        refuse every other setting saved with them."""
        if not isinstance(value, str):
            return value
        line = " ".join(value.split())
        return "".join(c for c in line if c.isprintable()) or None


class PublicSiteSettingsUpdate(PublicSiteApparatus):
    """Only the fields sent change. A text field sent as null is cleared."""

    enabled: Optional[bool] = None
    theme: Optional[ThemeName] = None
    tagline: Optional[str] = Field(None, max_length=TAGLINE_MAX_LENGTH)
    welcome_text: Optional[str] = Field(None, max_length=WELCOME_TEXT_MAX_LENGTH)
    about_text: Optional[str] = Field(None, max_length=ABOUT_TEXT_MAX_LENGTH)
    emergency_notice: Optional[str] = Field(
        None, max_length=EMERGENCY_NOTICE_MAX_LENGTH
    )
    show_about: Optional[bool] = None
    show_contact: Optional[bool] = None
    show_phone: Optional[bool] = None
    show_email: Optional[bool] = None
    show_address: Optional[bool] = None
    show_member_login: Optional[bool] = None
    show_events: Optional[bool] = None
    show_join: Optional[bool] = None
    show_news: Optional[bool] = None
    show_minutes: Optional[bool] = None
    show_support: Optional[bool] = None
    show_history: Optional[bool] = None
    show_fundraising: Optional[bool] = None
    support_text: Optional[str] = Field(None, max_length=SUPPORT_TEXT_MAX_LENGTH)
    paypal_url: Optional[str] = Field(None, max_length=DONATION_URL_MAX_LENGTH)
    venmo_url: Optional[str] = Field(None, max_length=DONATION_URL_MAX_LENGTH)
    zeffy_url: Optional[str] = Field(None, max_length=DONATION_URL_MAX_LENGTH)
    join_text: Optional[str] = Field(None, max_length=JOIN_TEXT_MAX_LENGTH)
    contact_text: Optional[str] = Field(None, max_length=CONTACT_TEXT_MAX_LENGTH)
    join_form_id: Optional[str] = Field(None, max_length=36)
    program_request_form_id: Optional[str] = Field(None, max_length=36)
    public_url: Optional[str] = Field(None, max_length=PUBLIC_URL_MAX_LENGTH)

    @field_validator("public_url")
    @classmethod
    def _public_url_is_an_origin(cls, value: Optional[str]) -> Optional[str]:
        return normalize_public_url(value)

    @field_validator("paypal_url", "venmo_url", "zeffy_url")
    @classmethod
    def _donation_link_is_its_providers(
        cls, value: Optional[str], info: ValidationInfo
    ) -> Optional[str]:
        return normalize_donation_url(str(info.field_name), value)


class PublicSiteDraft(BaseModel):
    """One page to draw with settings that have not been saved."""

    page: Literal[
        "home",
        "about",
        "history",
        "events",
        "news",
        "minutes",
        "join",
        "support",
        "contact",
    ]
    settings: PublicSiteSettingsUpdate


POST_BODY_MAX_LENGTH = 20_000

PostStatusName = Literal["draft", "published"]


def _not_blank(value: Optional[str]) -> Optional[str]:
    if value is not None and not value.strip():
        raise ValueError("This cannot be blank")
    return value.strip() if value is not None else None


class PublicSitePostCreate(BaseModel):
    title: str = Field(..., max_length=POST_TITLE_MAX_LENGTH)
    body: str = Field(..., max_length=POST_BODY_MAX_LENGTH)
    status: PostStatusName = "draft"
    # With status "published": a time to come keeps the post off the website
    # until then. Left out, null or already past, it is published now.
    publish_at: Optional[UTCDateTime] = None

    @field_validator("title", "body")
    @classmethod
    def _has_text(cls, value: str) -> Optional[str]:
        return _not_blank(value)

    @model_validator(mode="after")
    def _only_a_published_post_has_a_time(self) -> "PublicSitePostCreate":
        if self.publish_at is not None and self.status != "published":
            raise ValueError("Only a published post can be given a time to appear")
        return self


class PublicSitePostUpdate(BaseModel):
    """Only the fields sent change. None of them can be cleared."""

    title: Optional[str] = Field(None, max_length=POST_TITLE_MAX_LENGTH)
    body: Optional[str] = Field(None, max_length=POST_BODY_MAX_LENGTH)
    status: Optional[PostStatusName] = None
    # Left out, a waiting post keeps its time. null publishes it now.
    publish_at: Optional[UTCDateTime] = None

    @field_validator("title", "body")
    @classmethod
    def _has_text(cls, value: Optional[str]) -> Optional[str]:
        return _not_blank(value)


class PublicSitePostView(UTCResponseBase):
    id: str
    title: str
    slug: str
    body: str
    status: str
    published_at: Optional[datetime] = None
    # Published for a time still to come, so not on the website yet.
    scheduled: bool = False
    photo: Optional[PublicSitePhotoView] = None
    created_at: datetime
    updated_at: datetime


class PublicSitePostList(BaseModel):
    posts: list[PublicSitePostView]
    total: int
    skip: int
    limit: int
