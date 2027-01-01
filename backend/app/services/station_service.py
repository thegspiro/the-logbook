"""
Shared stations: registering a screen, and opening it from a member's phone
or with their ID card and a PIN.

Two codes appear on a station's screen, and both are proofs of being in the
room rather than of being anybody:

* a **setup code**, on a screen nobody has registered. Somebody who manages
  stations enters it, and the screen collects a device secret.
* a **sign-in code**, on a registered screen. The first phone to open it holds
  it from then on; the member proves who they are on that phone; the screen
  that showed the code collects the session, with a key it got with the code.

Every secret (device cookie, setup cookie, phone cookie, screen keys, the codes) is stored
as a SHA-256 digest. All but the setup code are 128 random bits or more, so a
plain digest is enough; the setup code is short enough to type, lives ten
minutes, and is worth nothing without the permission to register a station.
"""

import secrets
from collections.abc import Awaitable, Callable, Iterable, Sequence
from datetime import datetime, timedelta, timezone
from typing import NamedTuple, Optional

from sqlalchemy import ColumnElement, delete, select, update
from sqlalchemy.dialects.mysql import insert as mysql_insert
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.config import settings
from app.core.security import hash_data_sha256
from app.core.station_areas import normalize_areas
from app.models.location import Location
from app.models.station import Station, StationCode, StationReturnPoint
from app.models.user import Organization
from app.models.user import Session as UserSession
from app.models.user import User
from app.services.auth_service import AuthService
from app.services.nfc_tag_service import NfcTagService
from app.services.station_pin_service import StationPinService, burn_pin_check
from app.services.suspension_policy import may_sign_in
from app.utils.member_badge import is_badge_code, normalize_scanned_code
from app.utils.nfc_integration import nfc_id_cards_enabled
from app.utils.org_scoping import assert_in_org

KIND_SETUP = "setup"
KIND_SIGN_IN = "sign_in"

SHOWN = "shown"
CLAIMED = "claimed"
APPROVED = "approved"

# What a card sign-in is recorded as having been proved with.
PROOF_ID_CARD = "id_card_and_pin"
PROOF_NFC_CARD = "nfc_card_and_pin"

# The cookie that makes a browser a station's screen; it holds the secret.
STATION_DEVICE_COOKIE = "station_device"

SETUP_CODE_MINUTES = 10
# The screen asks for a new code this often, and each works a little longer
# than it is shown so that one scanned as it changes still opens.
SIGN_IN_CODE_REFRESH_SECONDS = 30
SIGN_IN_CODE_SECONDS = 60
# Once a phone holds the code, time enough to sign in on that phone first.
CLAIM_MINUTES = 5
# Once approved, time enough for a screen on slow Wi-Fi to collect it.
COLLECT_SECONDS = 60
RETURN_POINT_MINUTES = 30

# No 0/O or 1/I/L: the code is read off a screen and may be typed.
_SETUP_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"
_SETUP_CODE_LENGTH = 8
# Setup codes are handed to anyone who opens /station, so the number waiting at
# once is capped; a department sets up a handful in its life.
MAX_PENDING_SETUPS = 200

MAX_PATH_LENGTH = 500

CODE_EXPIRED = "That code has expired. Scan the code on the station again."


class StationError(ValueError):
    """A refusal whose message is written for the person at the screen."""


class ReadyStation(NamedTuple):
    name: str
    device_secret: str


class NewSignInCode(NamedTuple):
    code: str
    # Goes back to the screen that asked, and to nobody else.
    collector: str


class OpenedStation(NamedTuple):
    access_token: str
    refresh_token: str
    user: User
    station: Station
    proof_method: Optional[str]
    sign_in_provider: Optional[str]
    return_path: Optional[str]


class RefusedCard(NamedTuple):
    # Whose card it was, for the audit log. Never told to the screen.
    user: Optional[User] = None
    # Whether this try was the one that turned their card sign-in off.
    turned_off: bool = False
    # The PIN was right, but their account needs this from them first.
    owes: Optional[str] = None


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _aware(value: datetime) -> datetime:
    return value.replace(tzinfo=timezone.utc) if value.tzinfo is None else value


def _opened_at(created_at: Optional[datetime]) -> datetime:
    # The database fills created_at in, so only the type allows it to be missing.
    return _aware(created_at or _now())


def normalize_setup_code(code: str) -> str:
    """The code as stored, however it was typed: ``abcd 2345`` or ``ABCD-2345``."""
    return "".join(ch for ch in code.upper() if ch.isalnum())


def clean_return_path(path: str) -> Optional[str]:
    """``path`` if it is a page of this app, else ``None``.

    It is handed back to the browser to open, so anything that could leave the
    site is refused: ``//host``, ``/\\host`` (which browsers read the same way)
    and control characters.
    """
    if len(path) > MAX_PATH_LENGTH or not path.startswith("/"):
        return None
    if path.startswith("//") or "\\" in path:
        return None
    if any(ord(ch) < 0x20 or ord(ch) == 0x7F for ch in path):
        return None
    return path


async def forget_return_point(db: AsyncSession, station_id: str, user_id: str) -> None:
    # Looked up first: a DELETE that finds no row still locks the gap where it
    # would be, against another station's insert.
    found = await db.scalar(
        select(StationReturnPoint.id).where(
            StationReturnPoint.station_id == str(station_id),
            StationReturnPoint.user_id == str(user_id),
        )
    )
    if found:
        await db.execute(
            delete(StationReturnPoint).where(StationReturnPoint.id == found)
        )


class StationService:
    def __init__(self, db: AsyncSession):
        self.db = db

    # -- Managing stations -------------------------------------------------

    async def get(self, station_id: str, organization_id: str) -> Optional[Station]:
        result = await self.db.execute(
            select(Station).where(
                Station.id == str(station_id),
                Station.organization_id == str(organization_id),
            )
        )
        return result.scalar_one_or_none()

    async def list_for(self, organization_id: str) -> Sequence[Station]:
        result = await self.db.execute(
            select(Station)
            .where(Station.organization_id == str(organization_id))
            .order_by(Station.name)
        )
        return result.scalars().all()

    async def location_names(self, stations: Iterable[Station]) -> dict[str, str]:
        ids = {s.location_id for s in stations if s.location_id}
        if not ids:
            return {}
        rows = await self.db.execute(
            select(Location.id, Location.name).where(Location.id.in_(ids))
        )
        return {str(row.id): row.name for row in rows}

    async def open_sessions(
        self, stations: Iterable[Station]
    ) -> dict[str, tuple[User, datetime]]:
        """Who is at each station now, and since when."""
        ids = [str(s.id) for s in stations]
        if not ids:
            return {}
        idle_since = _now() - timedelta(
            minutes=settings.SESSION_STATION_IDLE_TIMEOUT_MINUTES
        )
        rows = await self.db.execute(
            select(UserSession, User)
            .join(User, User.id == UserSession.user_id)
            .where(
                UserSession.station_id.in_(ids),
                UserSession.last_activity > idle_since,
            )
            .order_by(UserSession.created_at)
        )
        return {
            str(session.station_id): (user, _opened_at(session.created_at))
            for session, user in rows
        }

    async def register(
        self,
        *,
        organization_id: str,
        created_by: str,
        setup_code: str,
        name: str,
        areas: Iterable[str],
        location_id: Optional[str],
        card_sign_in: bool = True,
        show_check_in: bool = False,
    ) -> Station:
        """Make the screen showing ``setup_code`` a station."""
        code = await self._lock_setup_code(setup_code)
        await assert_in_org(
            self.db,
            Location,
            location_id,
            organization_id,
            allow_none=True,
            label="Room",
        )
        station = Station(
            organization_id=str(organization_id),
            name=name.strip(),
            areas=normalize_areas(areas),
            location_id=location_id,
            card_sign_in=card_sign_in,
            show_check_in=show_check_in,
            created_by=str(created_by),
        )
        self.db.add(station)
        await self._flush_name()
        self._hand_over(code, station)
        await self.db.flush()
        return station

    async def connect_device(self, station: Station, setup_code: str) -> None:
        """Move ``station`` to the screen showing ``setup_code``.

        For a replaced Pi or a wiped browser. The old device stops working at
        once, before the new one has collected its secret.
        """
        await self._lock_station(Station.id == station.id)
        code = await self._lock_setup_code(setup_code)
        station.device_secret_hash = None
        await self.end_sessions(station)
        # An approval given to the old screen must not open the new one.
        await self._drop_codes(station)
        self._hand_over(code, station)
        await self.db.flush()

    async def update(self, station: Station, changes: dict) -> None:
        if "location_id" in changes:
            await assert_in_org(
                self.db,
                Location,
                changes["location_id"],
                station.organization_id,
                allow_none=True,
                label="Room",
            )
            station.location_id = changes["location_id"]
        if "areas" in changes:
            station.areas = normalize_areas(changes["areas"])
        if "card_sign_in" in changes:
            station.card_sign_in = changes["card_sign_in"]
        if "show_check_in" in changes:
            station.show_check_in = changes["show_check_in"]
        if "name" in changes:
            station.name = changes["name"].strip()
        await self._flush_name()

    async def set_active(self, station: Station, active: bool) -> None:
        station.is_active = active
        if not active:
            await self.end_sessions(station)
            await self._drop_codes(station)
        await self.db.flush()

    async def remove(self, station: Station) -> None:
        # Its sessions, codes and return points go with it (ON DELETE CASCADE).
        await self.db.delete(station)
        await self.db.flush()

    async def end_sessions(self, station: Station) -> None:
        await self.db.execute(
            delete(UserSession).where(UserSession.station_id == str(station.id))
        )

    # -- An unregistered screen --------------------------------------------

    async def new_setup_code(self) -> tuple[str, str, datetime]:
        """A setup code, the secret of the screen showing it, and its expiry."""
        code = "".join(
            secrets.choice(_SETUP_ALPHABET) for _ in range(_SETUP_CODE_LENGTH)
        )
        holder = secrets.token_urlsafe(32)
        expires_at = _now() + timedelta(minutes=SETUP_CODE_MINUTES)
        self.db.add(
            StationCode(
                kind=KIND_SETUP,
                code_hash=hash_data_sha256(code),
                status=SHOWN,
                holder_hash=hash_data_sha256(holder),
                expires_at=expires_at,
            )
        )
        await self.db.flush()
        return code, holder, expires_at

    async def setup_status(self, holder: Optional[str]) -> Optional[str]:
        """``"shown"``, ``"approved"``, or ``None`` when the code is over."""
        code = await self._setup_code_held_by(holder)
        return code.status if code else None

    async def finish_setup(self, holder: Optional[str]) -> Optional[ReadyStation]:
        """Give the screen its device secret, once, after its code was accepted."""
        waiting = await self._setup_code_held_by(holder)
        if waiting is None:
            return None
        station = await self._lock_station(Station.id == waiting.station_id)
        code = await self._setup_code_held_by(holder, lock=True)
        if station is None or code is None or code.status != APPROVED:
            return None
        secret = secrets.token_urlsafe(32)
        station.device_secret_hash = hash_data_sha256(secret)
        await self.db.delete(code)
        await self.db.flush()
        return ReadyStation(station.name, secret)

    async def end_browser_session(self, access_token: Optional[str]) -> Optional[User]:
        """End the ordinary session of the browser that became a station."""
        if not access_token:
            return None
        session = await AuthService(self.db).get_session_for_token(access_token)
        if session is None:
            return None
        user = await self.db.get(User, session.user_id)
        await self.db.delete(session)
        await self.db.flush()
        return user

    # -- A registered screen -----------------------------------------------

    async def for_device(self, secret: Optional[str]) -> Optional[Station]:
        if not secret:
            return None
        result = await self.db.execute(
            select(Station).where(
                Station.device_secret_hash == hash_data_sha256(secret)
            )
        )
        return result.scalar_one_or_none()

    async def sign_in_status(self, station: Station) -> str:
        """How far the sign-in at ``station`` has got: shown, claimed, approved."""
        statuses = set(
            await self.db.scalars(
                select(StationCode.status).where(
                    StationCode.station_id == station.id,
                    StationCode.kind == KIND_SIGN_IN,
                    StationCode.expires_at > _now(),
                )
            )
        )
        for status in (APPROVED, CLAIMED):
            if status in statuses:
                return status
        return SHOWN

    async def new_sign_in_code(self, station: Station) -> Optional[NewSignInCode]:
        """A new code for the screen. The one it replaces works until it expires.

        ``None`` when the screen should be showing something else: a phone has
        taken the last code, or the station was switched off or moved. Commits
        what came before, so that the lock comes first and the check after it
        sees a phone that got there while this waited.
        """
        device = station.device_secret_hash
        await self.db.commit()
        current = await self._lock_station(Station.id == station.id)
        if (
            current is None
            or not current.is_active
            or current.device_secret_hash != device
            or await self.sign_in_status(current) != SHOWN
        ):
            return None
        await self.db.execute(
            update(Station)
            .where(Station.id == station.id)
            # Kept, because leaving it out would let its onupdate stamp it.
            .values(last_seen_at=_now(), updated_at=Station.updated_at)
            .execution_options(synchronize_session=False)
        )
        code = secrets.token_urlsafe(16)
        collector = secrets.token_urlsafe(32)
        self.db.add(
            StationCode(
                kind=KIND_SIGN_IN,
                code_hash=hash_data_sha256(code),
                collector_hash=hash_data_sha256(collector),
                status=SHOWN,
                station_id=station.id,
                expires_at=_now() + timedelta(seconds=SIGN_IN_CODE_SECONDS),
            )
        )
        await self.db.flush()
        return NewSignInCode(code, collector)

    async def cancel_sign_in(self, station: Station) -> None:
        await self._drop_codes(station)

    async def collect_session(
        self,
        station: Station,
        collectors: Sequence[str],
        ip_address: Optional[str],
        user_agent: Optional[str],
    ) -> Optional[OpenedStation]:
        """Open the session a member approved, once. Commits.

        ``collectors`` are the keys of the codes this screen has shown lately.
        One must belong to the code that was scanned, or the caller holds the
        device cookie without being the screen the member is standing at.

        The account is checked again here rather than trusted from the
        approval: it is this moment that creates the session. So is the
        screen, which may have been replaced or switched off since it asked.
        """
        device = station.device_secret_hash
        current = await self._lock_station(Station.id == station.id)
        if (
            current is None
            or not current.is_active
            or current.device_secret_hash != device
        ):
            return None
        code = (
            await self.db.execute(
                select(StationCode)
                .where(
                    StationCode.station_id == station.id,
                    StationCode.kind == KIND_SIGN_IN,
                    StationCode.status == APPROVED,
                    StationCode.collector_hash.in_(
                        [hash_data_sha256(key) for key in collectors]
                    ),
                    StationCode.expires_at > _now(),
                )
                .with_for_update()
            )
        ).scalar_one_or_none()
        if code is None:
            return None
        user = await self._member(station, code.user_id)
        method, provider = code.proof_method, code.sign_in_provider
        await self._drop_codes(station)
        if user is None:
            await self.db.commit()
            return None
        return await self._open(station, user, method, provider, ip_address, user_agent)

    async def sign_in_with_card(
        self,
        station: Station,
        card: str,
        pin: str,
        ip_address: Optional[str],
        user_agent: Optional[str],
        owed: Callable[[User, Optional[str]], Awaitable[Optional[str]]],
    ) -> OpenedStation | RefusedCard:
        """Open the station for the member whose card and PIN these are. Commits.

        A refusal does not say why: whoever holds a card they found should not
        learn whether it is still anybody's, or whether they have a PIN. After
        the right PIN it does. ``owed`` answers what the member must do on
        their own device first, given how their PIN's session signed in.
        """
        device = station.device_secret_hash
        current = await self._lock_station(Station.id == station.id)
        if (
            current is None
            or not current.is_active
            or not current.card_sign_in
            or current.device_secret_hash != device
        ):
            await self.db.commit()
            return RefusedCard()
        user_id, proof = await self._card_holder(station, card)
        # Locked before the PIN, in the order a change to how they sign in takes.
        user = await self._member(station, user_id, lock=True) if user_id else None
        if user is None:
            burn_pin_check()
            await self.db.commit()
            return RefusedCard()
        row, turned_off = await StationPinService(self.db).check(str(user.id), pin)
        if row is None:
            await self.db.commit()
            return RefusedCard(user, turned_off)
        provider = row.sign_in_provider
        owes = await owed(user, provider)
        if owes is not None:
            await self.db.commit()
            return RefusedCard(user, owes=owes)
        # A phone that had taken the code on screen is too late.
        await self._drop_codes(station)
        return await self._open(station, user, proof, provider, ip_address, user_agent)

    async def _card_holder(
        self, station: Station, card: str
    ) -> tuple[Optional[str], str]:
        """Whose card this is, by the random code on it or its chip's number.

        Only those. An older card carries a membership number or part of the
        member's id, which the directory shows to everybody.
        """
        organization_id = str(station.organization_id)
        code = normalize_scanned_code(card)
        if is_badge_code(code):
            holder = await self.db.scalar(
                select(User.id).where(
                    User.organization_id == organization_id,
                    User.badge_code == code,
                    User.deleted_at.is_(None),
                )
            )
            return holder, PROOF_ID_CARD
        if not await nfc_id_cards_enabled(self.db, organization_id):
            return None, PROOF_NFC_CARD
        _tag, member, refusal = await NfcTagService(self.db).resolve_tag(
            organization_id, [card]
        )
        usable = member is not None and refusal is None
        return (str(member.id) if member and usable else None), PROOF_NFC_CARD

    async def _member(
        self, station: Station, user_id: Optional[str], lock: bool = False
    ) -> Optional[User]:
        """The member, if they may sign in here now."""
        query = (
            select(User)
            .join(Organization, User.organization_id == Organization.id)
            .where(
                User.id == user_id,
                User.organization_id == station.organization_id,
                User.deleted_at.is_(None),
                Organization.active.is_(True),
            )
            .options(selectinload(User.roles))
        )
        if lock:
            query = query.with_for_update(of=User).execution_options(
                populate_existing=True
            )
        user = (await self.db.execute(query)).scalar_one_or_none()
        if user is None or not await may_sign_in(self.db, user):
            return None
        return user

    async def _open(
        self,
        station: Station,
        user: User,
        method: Optional[str],
        provider: Optional[str],
        ip_address: Optional[str],
        user_agent: Optional[str],
    ) -> OpenedStation:
        """Sign the locked station in as ``user``. Commits."""
        return_path = await self.db.scalar(
            select(StationReturnPoint.path).where(
                StationReturnPoint.station_id == station.id,
                StationReturnPoint.user_id == user.id,
                StationReturnPoint.expires_at > _now(),
            )
        )
        await forget_return_point(self.db, station.id, user.id)
        # One screen, one member.
        await self.end_sessions(station)
        station.last_used_at = _now()
        access, refresh = await AuthService(self.db).create_user_tokens(
            user,
            ip_address,
            user_agent,
            station_id=station.id,
            sign_in_provider=provider,
        )
        return OpenedStation(
            access, refresh, user, station, method, provider, return_path
        )

    async def room(self, station: Station) -> Optional[Location]:
        """The room whose check-in this station shows, if it shows one."""
        if not station.show_check_in or station.location_id is None:
            return None
        return await self.db.scalar(
            select(Location)
            .join(Organization, Organization.id == Location.organization_id)
            .where(
                Location.id == station.location_id,
                Location.organization_id == station.organization_id,
                Location.is_active.is_(True),
                Organization.active.is_(True),
            )
        )

    async def takes_cards(self, organization_id: str) -> bool:
        """Whether a PIN is any use: some station here opens with a card."""
        found = await self.db.scalar(
            select(Station.id)
            .where(
                Station.organization_id == str(organization_id),
                Station.is_active.is_(True),
                Station.card_sign_in.is_(True),
            )
            .limit(1)
        )
        return found is not None

    # -- The member's phone ------------------------------------------------

    async def claim(
        self, code: str, holder: Optional[str]
    ) -> tuple[Station, Optional[str]]:
        """Take the code for this phone. Returns the station and a new secret.

        The secret is ``None`` when this phone already holds the code, which is
        what reopening the link or reloading the page does.
        """
        shown_at = await self.db.scalar(
            select(StationCode.station_id).where(
                StationCode.code_hash == hash_data_sha256(code),
                StationCode.kind == KIND_SIGN_IN,
            )
        )
        await self._lock_station(Station.id == shown_at)
        row = (
            await self.db.execute(
                select(StationCode)
                .where(
                    StationCode.code_hash == hash_data_sha256(code),
                    StationCode.kind == KIND_SIGN_IN,
                    StationCode.expires_at > _now(),
                )
                .with_for_update()
            )
        ).scalar_one_or_none()
        station = await self._active_station(row)
        if row is None or station is None:
            raise StationError(CODE_EXPIRED)
        if row.status != SHOWN:
            if holder and row.holder_hash == hash_data_sha256(holder):
                return station, None
            raise StationError(CODE_EXPIRED)
        secret = secrets.token_urlsafe(32)
        row.status = CLAIMED
        row.holder_hash = hash_data_sha256(secret)
        row.expires_at = _now() + timedelta(minutes=CLAIM_MINUTES)
        # The other codes this screen has shown are over: it now waits for
        # this phone.
        await self.db.execute(
            delete(StationCode).where(
                StationCode.station_id == station.id,
                StationCode.id != row.id,
            )
        )
        await self.db.flush()
        return station, secret

    async def claimed_station(self, holder: Optional[str]) -> Optional[Station]:
        """The station this phone holds a code for, while it still can approve."""
        return await self._active_station(await self._claim_held_by(holder))

    async def approve(
        self,
        holder: Optional[str],
        user: User,
        method: str,
        sign_in_provider: Optional[str] = None,
    ) -> Station:
        """Let the station collect a session for ``user``.

        ``sign_in_provider`` is the approving session's. The station's session
        stands in for it, so a member who signs in with Google is not asked at
        the station for a new Logbook password.
        """
        row = await self._claim_held_by(holder, lock=True)
        station = await self._active_station(row)
        if row is None or station is None:
            raise StationError(CODE_EXPIRED)
        if str(station.organization_id) != str(user.organization_id):
            raise StationError(CODE_EXPIRED)
        row.status = APPROVED
        row.user_id = str(user.id)
        row.proof_method = method
        row.sign_in_provider = sign_in_provider
        row.expires_at = _now() + timedelta(seconds=COLLECT_SECONDS)
        await self.db.flush()
        return station

    async def sessions_of(self, user_id: str) -> list[tuple[str, str, datetime]]:
        """``(session id, station name, since)`` for the member's open stations."""
        idle_since = _now() - timedelta(
            minutes=settings.SESSION_STATION_IDLE_TIMEOUT_MINUTES
        )
        rows = await self.db.execute(
            select(UserSession.id, Station.name, UserSession.created_at)
            .join(Station, Station.id == UserSession.station_id)
            .where(
                UserSession.user_id == str(user_id),
                UserSession.last_activity > idle_since,
            )
            .order_by(UserSession.created_at)
        )
        return [(str(sid), name, _opened_at(since)) for sid, name, since in rows]

    async def end_own_session(self, session_id: str, user_id: str) -> Optional[str]:
        """End one of the member's station sessions; returns the station's name."""
        row = (
            await self.db.execute(
                select(UserSession, Station.name)
                .join(Station, Station.id == UserSession.station_id)
                .where(
                    UserSession.id == str(session_id),
                    UserSession.user_id == str(user_id),
                )
            )
        ).one_or_none()
        if row is None:
            return None
        session, name = row
        await self.db.delete(session)
        await self.db.flush()
        return str(name)

    # -- Coming back -------------------------------------------------------

    async def remember_page(self, station_id: str, user_id: str, path: str) -> None:
        cleaned = clean_return_path(path)
        if cleaned is None:
            await forget_return_point(self.db, station_id, user_id)
            return
        values = {
            "path": cleaned,
            "expires_at": _now() + timedelta(minutes=RETURN_POINT_MINUTES),
        }
        await self.db.execute(
            mysql_insert(StationReturnPoint)
            .values(station_id=str(station_id), user_id=str(user_id), **values)
            .on_duplicate_key_update(**values)
        )

    # -- Helpers -----------------------------------------------------------

    async def _flush_name(self) -> None:
        try:
            async with self.db.begin_nested():
                await self.db.flush()
        except IntegrityError as error:
            raise StationError("Another station already has that name.") from error

    @staticmethod
    def _hand_over(code: StationCode, station: Station) -> None:
        code.status = APPROVED
        code.station_id = station.id

    async def _lock_station(self, which: ColumnElement[bool]) -> Optional[Station]:
        """Lock and re-read a station.

        Always before any of its codes or sessions. The screen, a phone and an
        IT Manager can act on one station together, and one order is what keeps
        them waiting for each other rather than deadlocking. Pass the id of a
        station already resolved, never one a client sent.
        """
        result = await self.db.execute(
            select(Station)
            .where(which)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        return result.scalar_one_or_none()

    async def _lock_setup_code(self, typed: str) -> StationCode:
        code = (
            await self.db.execute(
                select(StationCode)
                .where(
                    StationCode.code_hash
                    == hash_data_sha256(normalize_setup_code(typed)),
                    StationCode.kind == KIND_SETUP,
                    StationCode.status == SHOWN,
                    StationCode.expires_at > _now(),
                )
                .with_for_update()
            )
        ).scalar_one_or_none()
        if code is None:
            raise StationError(
                "That setup code is not on a screen now. Check the code the "
                "station is showing."
            )
        return code

    async def _setup_code_held_by(
        self, holder: Optional[str], lock: bool = False
    ) -> Optional[StationCode]:
        return await self._held(holder, KIND_SETUP, (SHOWN, APPROVED), lock)

    async def _claim_held_by(
        self, holder: Optional[str], lock: bool = False
    ) -> Optional[StationCode]:
        return await self._held(holder, KIND_SIGN_IN, (CLAIMED,), lock)

    async def _held(
        self,
        holder: Optional[str],
        kind: str,
        statuses: tuple[str, ...],
        lock: bool,
    ) -> Optional[StationCode]:
        if not holder:
            return None
        query = select(StationCode).where(
            StationCode.holder_hash == hash_data_sha256(holder),
            StationCode.kind == kind,
            StationCode.status.in_(statuses),
            StationCode.expires_at > _now(),
        )
        if lock:
            query = query.with_for_update().execution_options(populate_existing=True)
        return (await self.db.execute(query)).scalar_one_or_none()

    async def _active_station(self, code: Optional[StationCode]) -> Optional[Station]:
        if code is None or code.station_id is None:
            return None
        station = await self.db.get(Station, code.station_id)
        return station if station is not None and station.is_active else None

    async def _drop_codes(self, station: Station) -> None:
        await self.db.execute(
            delete(StationCode).where(StationCode.station_id == station.id)
        )

    async def clear_old_codes(self) -> None:
        """Clear out codes that ran out, and setup codes past the cap. Commits.

        Anybody can ask for a setup code, so past the cap the oldest go rather
        than a new screen being turned away.

        On its own, after the caller has committed: a DELETE by date locks the
        gaps it searched, and two screens asking for a code together would then
        deadlock on each other's insert. Deleting known rows, in one order,
        leaves nothing to wait on.
        """
        ran_out = StationCode.expires_at <= _now()
        expired = await self.db.scalars(select(StationCode.id).where(ran_out))
        # Checked again as it goes: a phone may have taken it in the meantime,
        # which gives it longer.
        await self._delete_codes(expired.all(), ran_out)
        excess = await self.db.scalars(
            select(StationCode.id)
            .where(StationCode.kind == KIND_SETUP, StationCode.status == SHOWN)
            .order_by(StationCode.expires_at.desc())
            .offset(MAX_PENDING_SETUPS)
            .limit(MAX_PENDING_SETUPS)
        )
        # Still waiting, that is: one may have been accepted since it was picked.
        await self._delete_codes(excess.all(), StationCode.status == SHOWN)

    async def _delete_codes(
        self, ids: Sequence[str], *conditions: ColumnElement[bool]
    ) -> None:
        if ids:
            await self.db.execute(
                delete(StationCode).where(StationCode.id.in_(sorted(ids)), *conditions)
            )
            await self.db.commit()
