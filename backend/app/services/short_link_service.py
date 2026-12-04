"""The department's link shortener: links, the redirect lookup and click counts.

What is deliberately not here:

* **No IP address is stored.** A click keeps a keyed hash that changes every
  day (:meth:`ShortLinkService.visitor_hash`), enough to count a day's distinct
  visitors on one link and useless for following anyone across days or links.
* **No full referrer.** Only the referring site's host is kept; a path or a
  query string can carry a person's search or a private page's address.
* **No open redirect.** A destination is checked when it is saved, by a member
  holding ``links.manage``, and the redirect only ever sends a visitor to a
  stored one.
"""

import hashlib
import hmac
import io
import re
import secrets
from collections import Counter
from datetime import date, datetime, timedelta, timezone
from typing import Any, Optional
from urllib.parse import urlsplit

from loguru import logger
from sqlalchemy import delete, func, or_, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.models.short_link import (
    DEVICE_BOT,
    SHORT_LINK_PATH_PREFIX,
    ShortLink,
    ShortLinkClick,
)
from app.models.user import Organization
from app.utils.csv_export import SafeCsvWriter
from app.utils.model_updates import apply_updates
from app.utils.org_timezone import (
    local_date,
    local_day_start_utc,
    scheduling_timezone,
    today_in,
)
from app.utils.sql_search import LIKE_ESCAPE_CHAR, like_pattern
from app.utils.user_agent import classify_user_agent

#: A code a member chooses: lowercase letters, digits and hyphens, starting
#: and ending with a letter or digit. Short enough to read off a flyer.
CODE_PATTERN = re.compile(r"^[a-z0-9](?:[a-z0-9-]{1,62})[a-z0-9]$")
MIN_CODE_LENGTH, MAX_CODE_LENGTH = 3, 64

#: Generated codes leave out the characters people misread on paper
#: (0/o, 1/i/l), since a code is as often typed from a flyer as tapped.
GENERATED_CODE_ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789"
GENERATED_CODE_LENGTH = 6
_GENERATE_ATTEMPTS = 8

MAX_DESTINATION_LENGTH = 2048
MAX_TITLE_LENGTH = 200

#: How long a click's detail row is kept. The link's own ``click_count``
#: outlives it, so the lifetime total never drops.
CLICK_RETENTION_DAYS = 365

#: The longest window the click report covers; nothing older is stored.
MAX_STATS_DAYS = CLICK_RETENTION_DAYS
#: How many referring sites the report names before the rest are summed.
TOP_REFERRERS = 10

_ALLOWED_SCHEMES = ("http", "https")
_UNSAFE_URL_CHARACTERS = re.compile(r"[\x00-\x20\x7f\\]")
_UPDATABLE_FIELDS = ("destination_url", "title", "is_active", "expires_at")

_PRUNE_BATCH = 1000


def short_path(code: str) -> str:
    """The path a code is served at, e.g. ``/go/open-house``."""
    return f"{SHORT_LINK_PATH_PREFIX}/{code}"


def normalize_code(code: str) -> str:
    """A member's chosen code as it is stored, or ``ValueError``."""
    cleaned = code.strip().lower()
    if not MIN_CODE_LENGTH <= len(cleaned) <= MAX_CODE_LENGTH:
        raise ValueError(
            f"A short name must be {MIN_CODE_LENGTH} to {MAX_CODE_LENGTH} "
            "characters long"
        )
    if not CODE_PATTERN.match(cleaned):
        raise ValueError(
            "A short name may use letters, numbers and hyphens, and must start "
            "and end with a letter or number"
        )
    return cleaned


def validate_destination(url: str) -> str:
    """A destination as it is stored, or ``ValueError``.

    Only ``http`` and ``https`` are accepted: a ``javascript:`` or ``data:``
    address behind a link on the department's own domain is how a shortener
    becomes a phishing tool. An address carrying a username is refused for the
    same reason, since ``https://yourbank.com@evil.example`` reads as the bank.
    """
    cleaned = url.strip()
    if not cleaned:
        raise ValueError("Enter the address this link goes to")
    if len(cleaned) > MAX_DESTINATION_LENGTH:
        raise ValueError(
            f"The address is too long (limit {MAX_DESTINATION_LENGTH} characters)"
        )
    if _UNSAFE_URL_CHARACTERS.search(cleaned):
        raise ValueError("The address contains a space or a character a link cannot")
    try:
        parts = urlsplit(cleaned)
        host = parts.hostname
    except ValueError:
        raise ValueError("That address is not a valid link")
    if parts.scheme.lower() not in _ALLOWED_SCHEMES:
        raise ValueError("The address must start with http:// or https://")
    if not host:
        raise ValueError("That address is not a valid link")
    if parts.username is not None or parts.password is not None:
        raise ValueError("The address must not contain a username or password")
    return cleaned


def referrer_host(referrer: Optional[str]) -> Optional[str]:
    """The host of a ``Referer`` header, without ``www.``; ``None`` if unusable."""
    if not referrer:
        return None
    try:
        host = urlsplit(referrer.strip()).hostname
    except ValueError:
        return None
    if not host:
        return None
    host = host.lower()
    if host.startswith("www."):
        host = host[4:]
    return host[:255] or None


def _as_utc(value: datetime) -> datetime:
    """MySQL hands back naive datetimes; they are stored as UTC."""
    return value if value.tzinfo else value.replace(tzinfo=timezone.utc)


def is_expired(link: ShortLink, now: datetime) -> bool:
    return link.expires_at is not None and _as_utc(link.expires_at) <= now


def _clean_title(title: Optional[str]) -> Optional[str]:
    cleaned = (title or "").strip()
    if len(cleaned) > MAX_TITLE_LENGTH:
        raise ValueError(f"The name is too long (limit {MAX_TITLE_LENGTH} characters)")
    return cleaned or None


class ShortLinkService:
    def __init__(self, db: AsyncSession):
        self.db = db

    # ------------------------------------------------------------------
    # Managing links (always inside the caller's organization)
    # ------------------------------------------------------------------

    async def get(self, organization_id: str, link_id: str) -> Optional[ShortLink]:
        return (
            await self.db.execute(
                select(ShortLink).where(
                    ShortLink.id == str(link_id),
                    ShortLink.organization_id == str(organization_id),
                )
            )
        ).scalar_one_or_none()

    async def _require(self, organization_id: str, link_id: str) -> ShortLink:
        link = await self.get(organization_id, link_id)
        if link is None:
            raise LookupError("Link not found")
        return link

    async def list_links(
        self,
        organization_id: str,
        *,
        search: Optional[str] = None,
        skip: int = 0,
        limit: int = 100,
    ) -> tuple[list[ShortLink], int]:
        conditions = [ShortLink.organization_id == str(organization_id)]
        term = (search or "").strip()
        if term:
            pattern = like_pattern(term)
            conditions.append(
                or_(
                    ShortLink.code.ilike(pattern, escape=LIKE_ESCAPE_CHAR),
                    ShortLink.title.ilike(pattern, escape=LIKE_ESCAPE_CHAR),
                    ShortLink.destination_url.ilike(pattern, escape=LIKE_ESCAPE_CHAR),
                )
            )
        total = (
            await self.db.execute(
                select(func.count()).select_from(ShortLink).where(*conditions)
            )
        ).scalar_one()
        rows = (
            (
                await self.db.execute(
                    select(ShortLink)
                    .where(*conditions)
                    .order_by(ShortLink.created_at.desc(), ShortLink.id)
                    .offset(skip)
                    .limit(limit)
                )
            )
            .scalars()
            .all()
        )
        return list(rows), int(total)

    async def _code_taken(self, code: str) -> bool:
        # Across every organization on purpose: the redirect looks a link up
        # by its code alone (see app/models/short_link.py).
        found = await self.db.execute(
            select(ShortLink.id).where(ShortLink.code == code)
        )
        return found.first() is not None

    async def _insert(self, link: ShortLink) -> bool:
        """Add the link; False when its code was taken in the meantime.

        The unique key is what settles two members saving the same code at
        once. A savepoint, so losing that race undoes this insert alone and
        leaves the caller's session, and the signed-in user on it, usable.
        """
        try:
            async with self.db.begin_nested():
                self.db.add(link)
                await self.db.flush()
        except IntegrityError:
            return False
        return True

    async def create(
        self,
        organization_id: str,
        user_id: Optional[str],
        *,
        destination_url: str,
        title: Optional[str] = None,
        code: Optional[str] = None,
        expires_at: Optional[datetime] = None,
    ) -> ShortLink:
        destination = validate_destination(destination_url)
        clean_title = _clean_title(title)
        if expires_at is not None and _as_utc(expires_at) <= datetime.now(timezone.utc):
            raise ValueError("The expiry date must be in the future")

        def build(link_code: str) -> ShortLink:
            return ShortLink(
                organization_id=str(organization_id),
                code=link_code,
                destination_url=destination,
                title=clean_title,
                expires_at=expires_at,
                created_by=str(user_id) if user_id else None,
            )

        if code is not None and code.strip():
            chosen = normalize_code(code)
            link = build(chosen)
            if await self._code_taken(chosen) or not await self._insert(link):
                raise ValueError("That short name is already in use")
            return link

        for _ in range(_GENERATE_ATTEMPTS):
            generated = "".join(
                secrets.choice(GENERATED_CODE_ALPHABET)
                for _ in range(GENERATED_CODE_LENGTH)
            )
            if await self._code_taken(generated):
                continue
            link = build(generated)
            if await self._insert(link):
                return link
        raise ValueError("Could not generate a short link. Please try again.")

    async def update_link(
        self, organization_id: str, link_id: str, updates: dict[str, Any]
    ) -> ShortLink:
        """Apply a partial update. An absent key is left alone; an explicit
        null clears the field (CLAUDE.md pitfall #1)."""
        link = await self._require(organization_id, link_id)
        changes = {k: v for k, v in updates.items() if k in _UPDATABLE_FIELDS}
        if changes.get("destination_url") is not None:
            changes["destination_url"] = validate_destination(
                changes["destination_url"]
            )
        if "title" in changes:
            changes["title"] = _clean_title(changes["title"])
        apply_updates(link, changes)
        await self.db.flush()
        return link

    async def delete_link(self, organization_id: str, link_id: str) -> ShortLink:
        link = await self._require(organization_id, link_id)
        await self.db.delete(link)
        await self.db.flush()
        return link

    # ------------------------------------------------------------------
    # The redirect
    # ------------------------------------------------------------------

    async def resolve(self, code: str, now: datetime) -> Optional[ShortLink]:
        """The link a visitor's code leads to, if it is live right now.

        ``None`` for an unknown code, a link switched off and an expired one
        alike, so the redirect answers all three the same way.
        """
        cleaned = code.strip().lower()
        if not CODE_PATTERN.match(cleaned):
            return None
        link = (
            await self.db.execute(select(ShortLink).where(ShortLink.code == cleaned))
        ).scalar_one_or_none()
        if link is None or not link.is_active or is_expired(link, now):
            return None
        return link

    @staticmethod
    def visitor_hash(
        link_id: str, client_ip: str, user_agent: Optional[str], day: date
    ) -> str:
        """A day's stand-in for one visitor to one link.

        Keyed with the installation's secret so the hash cannot be rebuilt
        from a guessed address without it, and bound to the day and the link
        so the same person is a different value tomorrow and on another link.
        """
        message = f"{day.isoformat()}|{link_id}|{client_ip}|{user_agent or ''}"
        return hmac.new(
            settings.SECRET_KEY.encode("utf-8"),
            message.encode("utf-8"),
            hashlib.sha256,
        ).hexdigest()

    async def record_click(
        self,
        link: ShortLink,
        *,
        client_ip: str,
        user_agent: Optional[str],
        referrer: Optional[str],
        now: datetime,
    ) -> ShortLinkClick:
        """File one visit and, for a person's visit, count it on the link."""
        family = classify_user_agent(user_agent)
        link_id = str(link.id)
        click = ShortLinkClick(
            organization_id=str(link.organization_id),
            link_id=link_id,
            clicked_at=now,
            referrer_host=referrer_host(referrer),
            device_type=family.device_type,
            browser=family.browser,
            os=family.os,
            visitor_hash=self.visitor_hash(link_id, client_ip, user_agent, now.date()),
        )
        self.db.add(click)
        if family.device_type != DEVICE_BOT:
            # One statement, so two visitors at once both count: the database
            # adds to the stored value rather than to a value read earlier.
            # updated_at is set to itself because a visit is not an edit, and
            # the column's onupdate would otherwise stamp it.
            await self.db.execute(
                update(ShortLink)
                .where(ShortLink.id == link_id)
                .values(
                    click_count=ShortLink.click_count + 1,
                    last_clicked_at=now,
                    updated_at=ShortLink.updated_at,
                )
                .execution_options(synchronize_session=False)
            )
        await self.db.flush()
        return click

    # ------------------------------------------------------------------
    # The click report
    # ------------------------------------------------------------------

    async def _organization(self, organization_id: str) -> Optional[Organization]:
        return (
            await self.db.execute(
                select(Organization).where(Organization.id == str(organization_id))
            )
        ).scalar_one_or_none()

    async def _breakdown(self, link_id: str, column, since: datetime) -> Counter:
        rows = await self.db.execute(
            select(column, func.count())
            .where(
                ShortLinkClick.link_id == link_id,
                ShortLinkClick.clicked_at >= since,
                ShortLinkClick.device_type != DEVICE_BOT,
            )
            .group_by(column)
        )
        return Counter({value: int(count) for value, count in rows.all()})

    @staticmethod
    def _ranked(counts: Counter, unknown: str) -> list[dict[str, Any]]:
        named: Counter[str] = Counter()
        for value, count in counts.items():
            named[value or unknown] += count
        return [
            {"label": label, "clicks": count}
            for label, count in sorted(named.items(), key=lambda kv: (-kv[1], kv[0]))
        ]

    async def stats(
        self, organization_id: str, link_id: str, days: int
    ) -> dict[str, Any]:
        """Clicks on one link over the last ``days`` days, today included.

        Days are the department's own calendar days, so "today" on the chart
        is the day the member looking at it is in.
        """
        link = await self._require(organization_id, link_id)
        tz = scheduling_timezone(await self._organization(organization_id))
        today = today_in(tz)
        first_day = today - timedelta(days=days - 1)
        since = local_day_start_utc(first_day, tz)
        link_key = str(link.id)

        in_window = (
            ShortLinkClick.link_id == link_key,
            ShortLinkClick.clicked_at >= since,
        )
        people = (*in_window, ShortLinkClick.device_type != DEVICE_BOT)

        per_day: Counter = Counter()
        clicked_times = await self.db.execute(
            select(ShortLinkClick.clicked_at).where(*people)
        )
        for (clicked_at,) in clicked_times.all():
            per_day[local_date(_as_utc(clicked_at), tz)] += 1

        unique_visitors = (
            await self.db.execute(
                select(func.count(func.distinct(ShortLinkClick.visitor_hash))).where(
                    *people
                )
            )
        ).scalar_one()
        bot_hits = (
            await self.db.execute(
                select(func.count())
                .select_from(ShortLinkClick)
                .where(*in_window, ShortLinkClick.device_type == DEVICE_BOT)
            )
        ).scalar_one()

        referrers = self._ranked(
            await self._breakdown(link_key, ShortLinkClick.referrer_host, since),
            "Direct or unknown",
        )
        if len(referrers) > TOP_REFERRERS:
            rest = sum(row["clicks"] for row in referrers[TOP_REFERRERS:])
            referrers = [
                *referrers[:TOP_REFERRERS],
                {"label": "Other sites", "clicks": rest},
            ]

        series = [
            {
                "date": first_day + timedelta(days=offset),
                "clicks": per_day[first_day + timedelta(days=offset)],
            }
            for offset in range(days)
        ]
        return {
            "link": link,
            "days": days,
            "retention_days": CLICK_RETENTION_DAYS,
            "total_clicks": sum(per_day.values()),
            "unique_visitors": int(unique_visitors),
            "bot_hits": int(bot_hits),
            "series": series,
            "referrers": referrers,
            "devices": self._ranked(
                await self._breakdown(link_key, ShortLinkClick.device_type, since),
                "other",
            ),
            "browsers": self._ranked(
                await self._breakdown(link_key, ShortLinkClick.browser, since),
                "Other",
            ),
            "operating_systems": self._ranked(
                await self._breakdown(link_key, ShortLinkClick.os, since), "Other"
            ),
        }

    async def export_clicks_csv(self, organization_id: str, link_id: str) -> str:
        """Every stored click on one link, oldest first, as CSV text."""
        link = await self._require(organization_id, link_id)
        rows = await self.db.execute(
            select(
                ShortLinkClick.clicked_at,
                ShortLinkClick.referrer_host,
                ShortLinkClick.device_type,
                ShortLinkClick.browser,
                ShortLinkClick.os,
            )
            .where(ShortLinkClick.link_id == str(link.id))
            .order_by(ShortLinkClick.clicked_at, ShortLinkClick.id)
        )
        output = io.StringIO()
        writer = SafeCsvWriter(output)
        writer.writerow(
            ["Clicked at (UTC)", "Referring site", "Device", "Browser", "System"]
        )
        for clicked_at, host, device, browser, os_name in rows.all():
            writer.writerow(
                [
                    _as_utc(clicked_at).strftime("%Y-%m-%d %H:%M:%S"),
                    host or "",
                    device,
                    browser or "",
                    os_name or "",
                ]
            )
        return output.getvalue()

    # ------------------------------------------------------------------
    # Retention
    # ------------------------------------------------------------------

    async def prune_old_clicks(
        self, now: datetime, batch_size: int = _PRUNE_BATCH
    ) -> int:
        """Delete click rows past the retention period, in batches.

        Commits each batch: a first run can find a year of rows, and one
        transaction over all of them would hold locks on a table every visit
        writes to. A second run finds nothing left, so a re-run is harmless.
        """
        cutoff = now - timedelta(days=CLICK_RETENTION_DAYS)
        deleted = 0
        while True:
            ids = (
                (
                    await self.db.execute(
                        select(ShortLinkClick.id)
                        .where(ShortLinkClick.clicked_at < cutoff)
                        .limit(batch_size)
                    )
                )
                .scalars()
                .all()
            )
            if not ids:
                break
            await self.db.execute(
                delete(ShortLinkClick).where(ShortLinkClick.id.in_(ids))
            )
            await self.db.commit()
            deleted += len(ids)
            if len(ids) < batch_size:
                break
        if deleted:
            logger.info("Pruned {} short-link click row(s)", deleted)
        return deleted
