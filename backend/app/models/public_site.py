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
    Integer,
    LargeBinary,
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
    STATION = "station"


class PublicSitePhotoSlot(str, Enum):
    """The places on the website a department may put a photo of its own."""

    MAIN = "main"
    JOIN = "join"
    VISIT = "visit"
    SUPPORT = "support"
    ABOUT = "about"


class PublicSitePhotoFocus(str, Enum):
    """The part of a photo to keep where a page crops it to fit."""

    CENTER = "center"
    TOP = "top"
    BOTTOM = "bottom"
    LEFT = "left"
    RIGHT = "right"


TAGLINE_MAX_LENGTH = 200
EMERGENCY_NOTICE_MAX_LENGTH = 200
THEME_MAX_LENGTH = 20
PUBLIC_URL_MAX_LENGTH = 255
DONATION_URL_MAX_LENGTH = 255
POST_TITLE_MAX_LENGTH = 200
# A slug is cut from the title and may gain a "-12" to stay unique.
POST_SLUG_MAX_LENGTH = 100
POST_STATUS_MAX_LENGTH = 20
# "#rrggbb".
COLOR_LENGTH = 7
# What fits across the front of the drawn engine and can still be read.
LETTERING_MAX_LENGTH = 16
PHOTO_ALT_MAX_LENGTH = 200
PHOTO_SLOT_MAX_LENGTH = 20
PHOTO_FOCUS_MAX_LENGTH = 10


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
    paragraphs; no markup an administrator types reaches a public page. A page's
    text may place forms and buttons among its paragraphs, in the exact shapes
    ``app/services/public_site_elements.py`` reads.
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
    # Above the contact details, and the one place on that page for a form.
    contact_text: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    # The public forms the website links to: one to join the department, one
    # to ask it for a visit or a program. A form that is deleted, unpublished
    # or made private simply stops being linked; nothing here is tightened.
    join_form_id: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("forms.id", ondelete="SET NULL"), nullable=True
    )
    program_request_form_id: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("forms.id", ondelete="SET NULL"), nullable=True
    )
    # Where the public reaches the website, e.g. https://www.example.org.
    # The application cannot learn this from a request (the proxy in front
    # may rewrite the host), so the canonical link and the sitemap are
    # written only once somebody has stated it.
    public_url: Mapped[Optional[str]] = mapped_column(
        String(PUBLIC_URL_MAX_LENGTH), nullable=True
    )

    # The fire station look draws the department's own engine in these colors.
    # NULL is that look's default for the part; every other look ignores them.
    door_color: Mapped[Optional[str]] = mapped_column(
        String(COLOR_LENGTH), nullable=True
    )
    apparatus_color: Mapped[Optional[str]] = mapped_column(
        String(COLOR_LENGTH), nullable=True
    )
    apparatus_cab_color: Mapped[Optional[str]] = mapped_column(
        String(COLOR_LENGTH), nullable=True
    )
    apparatus_stripe_color: Mapped[Optional[str]] = mapped_column(
        String(COLOR_LENGTH), nullable=True
    )
    apparatus_lettering: Mapped[Optional[str]] = mapped_column(
        String(LETTERING_MAX_LENGTH), nullable=True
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


class PublicSitePhoto(Base):
    """A photo a department put on its public website.

    In one of three places. A ``slot`` (one photo per place on the website) or
    a news post, which the two unique constraints hold to one photo each; or,
    with neither ``slot`` nor ``post_id`` set, among the paragraphs of any text
    that names its id (``app/services/public_site_elements.py``).

    The pictures are kept in the database, as the store's product photos are,
    and re-encoded on the way in, so neither copy carries the location a phone
    writes into a photo. ``data`` is for a wide screen; ``small_data`` is what
    a phone or a thumbnail is sent.
    """

    __tablename__ = "public_site_photos"
    __table_args__ = (
        UniqueConstraint(
            "organization_id", "slot", name="uq_public_site_photos_org_slot"
        ),
        UniqueConstraint("post_id", name="uq_public_site_photos_post"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
    )
    # A string validated against PublicSitePhotoSlot, not a SQL enum, for the
    # reason the theme is: a new place is then a code change, not an ALTER.
    slot: Mapped[Optional[str]] = mapped_column(
        String(PHOTO_SLOT_MAX_LENGTH), nullable=True
    )
    post_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("public_site_posts.id", ondelete="CASCADE"),
        nullable=True,
    )
    # What the photo shows, for somebody who cannot see it. Always required,
    # except that a photo in a text is described there, and this is empty.
    alt_text: Mapped[str] = mapped_column(String(PHOTO_ALT_MAX_LENGTH), nullable=False)
    focus: Mapped[str] = mapped_column(
        String(PHOTO_FOCUS_MAX_LENGTH),
        nullable=False,
        default=PublicSitePhotoFocus.CENTER.value,
        server_default=PublicSitePhotoFocus.CENTER.value,
    )
    width: Mapped[int] = mapped_column(Integer, nullable=False)
    height: Mapped[int] = mapped_column(Integer, nullable=False)
    small_width: Mapped[int] = mapped_column(Integer, nullable=False)
    # Names the content in the photo's address, so a replaced photo has a new
    # address and no cache keeps showing the old one.
    digest: Mapped[str] = mapped_column(String(64), nullable=False)
    # MEDIUMBLOB: MySQL's default BLOB stops at 64 KB. Deferred, because every
    # page reads these rows for an address and a description only.
    data: Mapped[bytes] = mapped_column(
        LargeBinary(length=16_777_215), nullable=False, deferred=True
    )
    small_data: Mapped[bytes] = mapped_column(
        LargeBinary(length=16_777_215), nullable=False, deferred=True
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

    def __repr__(self) -> str:
        return f"<PublicSitePhoto(id={self.id}, slot={self.slot})>"
