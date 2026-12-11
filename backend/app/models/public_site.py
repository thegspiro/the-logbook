"""
Public Website Models

The website a department publishes for its own community, rendered by this
installation and served on its own port (``app/api/public/site.py``). Distinct
from the Public Portal (``public_portal.py``), which is a keyed JSON API for a
website the department hosts somewhere else.
"""

from datetime import datetime, timezone
from enum import Enum
from typing import TYPE_CHECKING, Optional

from sqlalchemy import (
    Boolean,
    DateTime,
    ForeignKey,
    Index,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship
from sqlalchemy.sql import func

from app.core.database import Base
from app.core.utils import generate_uuid

if TYPE_CHECKING:
    from app.models.user import Organization


class PublicSiteTheme(str, Enum):
    """The looks a department may choose between."""

    CLASSIC = "classic"
    MODERN = "modern"
    HERITAGE = "heritage"


TAGLINE_MAX_LENGTH = 200
EMERGENCY_NOTICE_MAX_LENGTH = 200
THEME_MAX_LENGTH = 20
PUBLIC_URL_MAX_LENGTH = 255
DONATION_URL_MAX_LENGTH = 255
POST_TITLE_MAX_LENGTH = 200
# A slug is cut from the title and may gain a "-12" to stay unique.
POST_SLUG_MAX_LENGTH = 100
POST_STATUS_MAX_LENGTH = 20


class PublicSitePostStatus(str, Enum):
    """Whether a news post is on the website."""

    DRAFT = "draft"
    PUBLISHED = "published"


class PublicSiteSettings(Base):
    """What a department's public website shows, one row per department.

    Everything starts off: the site answers 404 until ``enabled`` is set, and
    each page and each contact detail has its own switch. The contact details
    themselves are not stored here. They are the department's own record
    (``Organization.phone``, ``email`` and address), so the website cannot
    drift from what the rest of the application holds.

    All text is plain text. The templates escape it and split it into
    paragraphs; no markup an administrator types reaches a public page.
    """

    __tablename__ = "public_site_settings"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
        unique=True,
    )
    enabled: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="0"
    )
    # A string, not a SQL enum, so adding a theme is a code change and not an
    # ALTER on every installation. PublicSiteTheme is the authority; a stored
    # value it no longer names renders as the default theme.
    theme: Mapped[str] = mapped_column(
        String(THEME_MAX_LENGTH),
        nullable=False,
        default=PublicSiteTheme.CLASSIC.value,
        server_default=PublicSiteTheme.CLASSIC.value,
    )
    tagline: Mapped[Optional[str]] = mapped_column(
        String(TAGLINE_MAX_LENGTH), nullable=True
    )
    welcome_text: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    about_text: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    emergency_notice: Mapped[Optional[str]] = mapped_column(
        String(EMERGENCY_NOTICE_MAX_LENGTH), nullable=True
    )

    show_about: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="0"
    )
    show_contact: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="0"
    )
    show_phone: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="0"
    )
    show_email: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="0"
    )
    show_address: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="0"
    )
    show_member_login: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="0"
    )
    show_events: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="0"
    )
    show_join: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="0"
    )
    show_news: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="0"
    )
    # A second switch on top of the department's own "post minutes publicly"
    # setting, never a substitute for it: the page shows only the public
    # copies that setting has let be posted, and nothing while it is off.
    show_minutes: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="0"
    )
    show_support: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="0"
    )
    support_text: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    # Opens the History pages, and decides nothing else: what they show is
    # what History's own "public website" switches allow, from each record's
    # cleared public copy. With all of those off there is no History page.
    show_history: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="0"
    )
    # Lists, on the Support page, the campaigns Fundraising has marked for
    # the public website. Which campaigns, and which of their figures, is
    # decided on each campaign; this switch can only hide them all.
    show_fundraising: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="0"
    )
    # Where a visitor gives: the department's own pages at each provider. The
    # website only links to them; it takes no money and holds no payment
    # detail. Each is held to its provider's own addresses when it is saved.
    paypal_url: Mapped[Optional[str]] = mapped_column(
        String(DONATION_URL_MAX_LENGTH), nullable=True
    )
    venmo_url: Mapped[Optional[str]] = mapped_column(
        String(DONATION_URL_MAX_LENGTH), nullable=True
    )
    zeffy_url: Mapped[Optional[str]] = mapped_column(
        String(DONATION_URL_MAX_LENGTH), nullable=True
    )
    join_text: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    # The public forms the website links to: one to join the department, one
    # to ask it for a visit or a program. A form that is deleted, unpublished
    # or made private simply stops being linked; nothing here is tightened.
    join_form_id: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("forms.id", ondelete="SET NULL"), nullable=True
    )
    program_request_form_id: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("forms.id", ondelete="SET NULL"), nullable=True
    )
    # Where the public reaches the website, e.g. https://www.example-fd.org.
    # The application cannot learn this from a request (the proxy in front
    # may rewrite the host), so the canonical link and the sitemap are
    # written only once somebody has stated it.
    public_url: Mapped[Optional[str]] = mapped_column(
        String(PUBLIC_URL_MAX_LENGTH), nullable=True
    )

    updated_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
        onupdate=func.now(),
    )

    organization: Mapped["Organization"] = relationship("Organization")

    def __repr__(self) -> str:
        return (
            f"<PublicSiteSettings(org_id={self.organization_id}, "
            f"enabled={self.enabled})>"
        )


class PublicSitePost(Base):
    """A news post a department writes for its public website.

    A post is on the website only while it is ``published`` and the News page
    is switched on. Its ``slug`` is its address (``/news/<slug>``): cut from
    the title when the post is made and never changed after, so a link shared
    once keeps working when the title is corrected.

    The body is plain text, like every other text on the website.
    """

    __tablename__ = "public_site_posts"
    __table_args__ = (
        UniqueConstraint(
            "organization_id", "slug", name="uq_public_site_posts_org_slug"
        ),
        Index(
            "ix_public_site_posts_org_status_published",
            "organization_id",
            "status",
            "published_at",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
    )
    title: Mapped[str] = mapped_column(String(POST_TITLE_MAX_LENGTH), nullable=False)
    slug: Mapped[str] = mapped_column(String(POST_SLUG_MAX_LENGTH), nullable=False)
    body: Mapped[str] = mapped_column(Text, nullable=False)
    # A string validated against PublicSitePostStatus, not a SQL enum, for the
    # reason the theme is: a new state is then a code change, not an ALTER.
    status: Mapped[str] = mapped_column(
        String(POST_STATUS_MAX_LENGTH),
        nullable=False,
        default=PublicSitePostStatus.DRAFT.value,
        server_default=PublicSitePostStatus.DRAFT.value,
    )
    # When the post first went on the website. Kept when a post is taken back
    # to draft, so publishing it again does not move it to the top. On a
    # published post it may be a time still to come: the post is then off the
    # website until that time (PublicSiteNewsService).
    published_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    created_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    updated_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
        onupdate=func.now(),
    )

    @property
    def scheduled(self) -> bool:
        """Published, for a time that has not come yet."""
        if self.status != PublicSitePostStatus.PUBLISHED.value:
            return False
        if self.published_at is None:
            return False
        at = self.published_at
        if at.tzinfo is None:
            at = at.replace(tzinfo=timezone.utc)
        return at > datetime.now(timezone.utc)

    def __repr__(self) -> str:
        return f"<PublicSitePost(id={self.id}, status={self.status})>"
