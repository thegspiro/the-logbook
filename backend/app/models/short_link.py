"""The department's own link shortener.

A short link is a code the department chose or was given (``/go/open-house``)
and the address it sends a visitor to. A click is one visit to that code.

Two decisions shape these tables:

* **A code is unique across the installation, not per department.** The
  redirect is anonymous, so a visitor carries no organization, and the code is
  the only thing there is to look a link up by.
* **A click never stores an address a person could be found by.** No IP
  address and no full referring URL: the referrer is cut to its host, the
  browser to a family name, and the visitor to a keyed hash that changes every
  day (``ShortLinkService.visitor_hash``), which is enough to count distinct
  visitors in a day and nothing more.
"""

from datetime import datetime
from typing import Optional

from sqlalchemy import (
    Boolean,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column
from sqlalchemy.sql import func

from app.core.database import Base
from app.core.utils import generate_uuid

#: The public path a short link is served under: ``/go/<code>``.
SHORT_LINK_PATH_PREFIX = "/go"

#: What a click is filed as. ``bot`` is a crawler or a link-preview fetch, kept
#: apart so a flyer's numbers are the people who followed it.
DEVICE_TYPES = ("desktop", "mobile", "tablet", "bot", "other")
DEVICE_BOT = "bot"


class ShortLink(Base):
    __tablename__ = "short_links"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False
    )
    # Always stored lowercase. The column's collation is case-insensitive, so
    # two codes differing only in case would collide on the unique key anyway;
    # storing one case makes that a rule rather than a database accident.
    code: Mapped[str] = mapped_column(String(64), nullable=False)
    destination_url: Mapped[str] = mapped_column(Text, nullable=False)
    title: Mapped[Optional[str]] = mapped_column(String(200), nullable=True)
    is_active: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True, server_default="1"
    )
    expires_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    # Lifetime clicks by people. Kept on the link because click rows are
    # deleted after the retention period and this total must outlive them.
    click_count: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )
    last_clicked_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    created_by: Mapped[Optional[str]] = mapped_column(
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

    __table_args__ = (
        UniqueConstraint("code", name="uq_short_links_code"),
        Index("ix_short_links_org_created", "organization_id", "created_at"),
    )


class ShortLinkClick(Base):
    __tablename__ = "short_link_clicks"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False
    )
    link_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("short_links.id", ondelete="CASCADE"), nullable=False
    )
    clicked_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    # The referring site's host only ("facebook.com"), never its path or query.
    referrer_host: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)
    device_type: Mapped[str] = mapped_column(
        String(16), nullable=False, default="other", server_default="other"
    )
    browser: Mapped[Optional[str]] = mapped_column(String(32), nullable=True)
    os: Mapped[Optional[str]] = mapped_column(String(32), nullable=True)
    visitor_hash: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)

    __table_args__ = (
        Index("ix_short_link_clicks_link_time", "link_id", "clicked_at"),
        # The retention sweep deletes by age across every link.
        Index("ix_short_link_clicks_time", "clicked_at"),
        Index("ix_short_link_clicks_org", "organization_id"),
    )
