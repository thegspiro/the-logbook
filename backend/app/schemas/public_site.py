"""Schemas for the department's public website settings.

Field names are snake_case on the wire, as the model names them.
"""

import ipaddress
import re
from datetime import datetime
from typing import Literal, Optional
from urllib.parse import urlsplit

from pydantic import BaseModel, Field, field_validator

from app.models.public_site import (
    EMERGENCY_NOTICE_MAX_LENGTH,
    POST_TITLE_MAX_LENGTH,
    PUBLIC_URL_MAX_LENGTH,
    TAGLINE_MAX_LENGTH,
)
from app.schemas.base import UTCResponseBase

WELCOME_TEXT_MAX_LENGTH = 2_000
ABOUT_TEXT_MAX_LENGTH = 20_000
JOIN_TEXT_MAX_LENGTH = 5_000


_LABEL = r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?"
_HOSTNAME = re.compile(rf"{_LABEL}(?:\.{_LABEL})*")
_NOT_A_HOST = "The website's address has a domain name that is not valid"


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
            "for example https://www.example-fd.org"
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


ThemeName = Literal["classic", "modern", "heritage"]


class PublicSiteThemeOption(BaseModel):
    value: str
    label: str
    description: str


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
    join_text: Optional[str] = None
    join_form_id: Optional[str] = None
    program_request_form_id: Optional[str] = None
    public_url: Optional[str] = None
    themes: list[PublicSiteThemeOption]
    form_options: list[PublicSiteFormOption]
    #: False while the website cannot link to a form at all: the Forms module
    #: is off, or the members' address is not one the public can reach.
    form_links_available: bool
    contact_on_record: PublicSiteContactOnRecord
    #: False when this installation holds more than one department: the
    #: website answers only where there is exactly one to answer for.
    servable: bool


class PublicSiteSettingsUpdate(BaseModel):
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
    join_text: Optional[str] = Field(None, max_length=JOIN_TEXT_MAX_LENGTH)
    join_form_id: Optional[str] = Field(None, max_length=36)
    program_request_form_id: Optional[str] = Field(None, max_length=36)
    public_url: Optional[str] = Field(None, max_length=PUBLIC_URL_MAX_LENGTH)

    @field_validator("public_url")
    @classmethod
    def _public_url_is_an_origin(cls, value: Optional[str]) -> Optional[str]:
        return normalize_public_url(value)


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

    @field_validator("title", "body")
    @classmethod
    def _has_text(cls, value: str) -> Optional[str]:
        return _not_blank(value)


class PublicSitePostUpdate(BaseModel):
    """Only the fields sent change. None of them can be cleared."""

    title: Optional[str] = Field(None, max_length=POST_TITLE_MAX_LENGTH)
    body: Optional[str] = Field(None, max_length=POST_BODY_MAX_LENGTH)
    status: Optional[PostStatusName] = None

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
    created_at: datetime
    updated_at: datetime


class PublicSitePostList(BaseModel):
    posts: list[PublicSitePostView]
    total: int
    skip: int
    limit: int
