"""
Shared stations: department-owned screens members sign in to with their phone,
or with their ID card and a PIN.

A station is one device in one room. It is not a user and holds no permission:
it holds a device secret (only the hash is here) that lets it show a sign-in
code, and a list of areas that narrows whatever the member who signs in may do.
"""

from datetime import datetime
from typing import Optional

from sqlalchemy import (
    JSON,
    Boolean,
    DateTime,
    ForeignKey,
    Integer,
    String,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column
from sqlalchemy.sql import func

from app.core.database import Base
from app.core.utils import generate_uuid


class Station(Base):
    __tablename__ = "stations"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    name: Mapped[str] = mapped_column(String(100), nullable=False)
    # Always a list of keys from app.core.station_areas, in that module's order.
    areas: Mapped[list[str]] = mapped_column(JSON, nullable=False)
    location_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("locations.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    # SHA-256 of the secret in the device's cookie. NULL between a setup code
    # being accepted and the device collecting its secret.
    device_secret_hash: Mapped[Optional[str]] = mapped_column(
        String(64), nullable=True, unique=True
    )
    is_active: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True, server_default="1"
    )
    # Whether a member may open it with their ID card and PIN, and not only with
    # their phone.
    card_sign_in: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True, server_default="1"
    )
    # Whether the waiting screen also shows the check-in code of whatever event
    # is on in the station's room.
    show_check_in: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="0"
    )
    created_by: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("users.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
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
    # When the device last asked for a sign-in code, and when a member last
    # signed in at it.
    last_seen_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    last_used_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )

    # The name is what a member checks on their phone before approving a
    # sign-in, so two stations cannot share one.
    __table_args__ = (
        UniqueConstraint("organization_id", "name", name="uq_stations_org_name"),
    )


class StationCode(Base):
    """A code on a station's screen, from being shown to being used once.

    In the database rather than Redis for the reason ``WebAuthnChallenge`` is:
    a code must be single-use across every worker.
    """

    __tablename__ = "station_codes"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    # "setup" or "sign_in".
    kind: Mapped[str] = mapped_column(String(20), nullable=False)
    code_hash: Mapped[str] = mapped_column(String(64), nullable=False, unique=True)
    # "shown", then "claimed" (sign-in only), then "approved". A code that has
    # been used is deleted.
    status: Mapped[str] = mapped_column(String(20), nullable=False)
    # NULL for a setup code until somebody accepts it.
    station_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("stations.id", ondelete="CASCADE"),
        nullable=True,
        index=True,
    )
    # Hash of the cookie the code answers to: the unregistered screen's for a
    # setup code, the phone's for a claimed sign-in code.
    holder_hash: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    # Hash of the key the screen that showed a sign-in code must hand back to
    # open with it. The device cookie alone is not enough: it lasts for months,
    # so a copy of it must not be able to collect what a member approved.
    collector_hash: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    # The member who approved a sign-in, and what they proved it with.
    user_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=True,
        index=True,
    )
    proof_method: Mapped[Optional[str]] = mapped_column(String(20), nullable=True)
    # How the approving phone's own session signed in, for the session the
    # station then collects (see ``Session.sign_in_provider``).
    sign_in_provider: Mapped[Optional[str]] = mapped_column(String(50), nullable=True)
    expires_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, index=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )


class StationPin(Base):
    """The PIN a member enters after their ID card. It works only at stations."""

    __tablename__ = "station_pins"

    user_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
    )
    # Argon2 over a keyed digest (station_pin_service), never the PIN.
    pin_hash: Mapped[str] = mapped_column(String(255), nullable=False)
    # Since the last right one. At the limit, turned_off_at is set and the PIN
    # stops working until the member sets another.
    wrong_tries: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )
    turned_off_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    # How the session that set it signed in, for the sessions it opens (see
    # ``Session.sign_in_provider``).
    sign_in_provider: Mapped[Optional[str]] = mapped_column(String(50), nullable=True)
    set_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)


class StationReturnPoint(Base):
    """The page a member was on when a station signed them out for being idle."""

    __tablename__ = "station_return_points"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    station_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("stations.id", ondelete="CASCADE"), nullable=False
    )
    user_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    path: Mapped[str] = mapped_column(String(500), nullable=False)
    expires_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False
    )

    __table_args__ = (
        UniqueConstraint(
            "station_id", "user_id", name="uq_station_return_point_station_user"
        ),
    )
