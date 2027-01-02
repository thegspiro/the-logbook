"""Where the other application and The Logbook disagree, for a person to settle.

A pull reports what it found; The Logbook's record stays as it is until
somebody decides. One row per record of theirs: it opens when they differ,
closes by itself when they no longer do, and once settled opens again only if
theirs changes again.
"""

from collections.abc import Collection, Sequence
from dataclasses import dataclass, field
from datetime import date, datetime, timezone
from typing import Any, Optional

from sqlalchemy import delete, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.utils import generate_uuid
from app.models.outside_database import (
    OutsideConflict,
    OutsideConflictReason,
    OutsideConflictStatus,
    OutsideDatabasePull,
)
from app.schemas.event import RSVPCreate
from app.services.event_service import EventService

OPEN = OutsideConflictStatus.OPEN.value
MAX_LISTED = 200

_CHUNK = 500


@dataclass(frozen=True)
class Conflict:
    source_id: str
    reason: OutsideConflictReason
    # What theirs holds now, so a settled one reopens only when it changes.
    content_hash: str
    person: str
    title: str
    on_date: Optional[date]
    # ``{label: value}`` for what differs.
    theirs: dict[str, str]
    ours: dict[str, str]
    # For a sign-up: the answer to record here if theirs is used.
    answer: dict[str, str] = field(default_factory=dict)


class OutsideConflictService:
    def __init__(self, db: AsyncSession) -> None:
        self.db = db

    async def stored(self, pull: OutsideDatabasePull) -> dict[str, OutsideConflict]:
        found = await self.db.execute(
            select(OutsideConflict).where(
                OutsideConflict.pull_id == pull.id,
                OutsideConflict.organization_id == pull.organization_id,
            )
        )
        return {row.source_id: row for row in found.scalars().all()}

    async def sync(
        self,
        pull: OutsideDatabasePull,
        found: Sequence[Conflict],
        *,
        unclear: Collection[str] = (),
    ) -> None:
        """Bring the stored ones in line with what a pull found. Does not commit.

        ``unclear`` are records this pull could not compare, which stay as
        they are.
        """
        stored = await self.stored(pull)
        now = datetime.now(timezone.utc)
        for conflict in found:
            row = stored.get(conflict.source_id)
            if row is None:
                row = OutsideConflict(
                    id=generate_uuid(),
                    organization_id=pull.organization_id,
                    pull_id=pull.id,
                    source_id=conflict.source_id,
                    status=OPEN,
                    found_at=now,
                )
                self.db.add(row)
            elif row.status != OPEN:
                if row.content_hash == conflict.content_hash:
                    continue
                row.status = OPEN
                row.found_at = now
                row.settled_at = None
                row.settled_by = None
                row.emailed_on = None
            row.reason = conflict.reason.value
            row.content_hash = conflict.content_hash
            row.person = conflict.person[:255] or "(no name)"
            row.title = conflict.title[:255]
            row.on_date = conflict.on_date
            row.theirs = conflict.theirs
            row.ours = conflict.ours
            row.answer = conflict.answer or None
        still = {c.source_id for c in found} | set(unclear)
        over = [
            row.id
            for source_id, row in stored.items()
            if row.status == OPEN and source_id not in still
        ]
        for start in range(0, len(over), _CHUNK):
            await self.db.execute(
                delete(OutsideConflict).where(
                    OutsideConflict.organization_id == pull.organization_id,
                    OutsideConflict.id.in_(over[start : start + _CHUNK]),
                )
            )

    async def open_ones(
        self, organization_id: str, limit: int = MAX_LISTED
    ) -> tuple[int, list[dict[str, Any]]]:
        """How many wait for a decision, and the first as ``ConflictView``."""
        where = (
            OutsideConflict.organization_id == str(organization_id),
            OutsideConflict.status == OPEN,
        )
        total = (
            await self.db.execute(select(func.count(OutsideConflict.id)).where(*where))
        ).scalar() or 0
        found = await self.db.execute(
            select(OutsideConflict, OutsideDatabasePull.kind)
            .join(
                OutsideDatabasePull, OutsideDatabasePull.id == OutsideConflict.pull_id
            )
            .where(*where)
            .order_by(
                OutsideDatabasePull.kind,
                OutsideConflict.on_date.desc(),
                OutsideConflict.person,
                OutsideConflict.id,
            )
            .limit(limit)
        )
        return int(total), [
            {
                "id": row.id,
                "kind": kind,
                "reason": row.reason,
                "person": row.person,
                "title": row.title,
                "on_date": row.on_date,
                "theirs": row.theirs or {},
                "ours": row.ours or {},
                "can_use_theirs": bool(row.answer),
                "found_at": row.found_at,
            }
            for row, kind in found.all()
        ]

    async def settle(
        self, organization_id: str, user_id: str, conflict_id: str, use_theirs: bool
    ) -> OutsideConflict:
        """Keep The Logbook's record, or record the other application's answer."""
        row = await self._open_one(organization_id, conflict_id)
        answer = row.answer or {}
        if use_theirs:
            if not answer:
                raise ValueError(
                    "Correct this one on the member's own record, then keep The "
                    "Logbook's here"
                )
            rsvp, refusal = await EventService(self.db).create_or_update_rsvp(
                answer["event_id"],
                answer["member_id"],
                RSVPCreate(status=answer["status"]),
                str(organization_id),
            )
            if rsvp is None:
                await self.db.rollback()
                raise ValueError(refusal or "The event does not accept that answer")
            # Recording the answer committed, which let go of the lock.
            row = await self._open_one(organization_id, conflict_id)
        row.status = (
            OutsideConflictStatus.USED_THEIRS
            if use_theirs
            else OutsideConflictStatus.KEPT_OURS
        ).value
        row.settled_at = datetime.now(timezone.utc)
        row.settled_by = str(user_id)
        await self.db.commit()
        return row

    async def _open_one(
        self, organization_id: str, conflict_id: str
    ) -> OutsideConflict:
        row: Optional[OutsideConflict] = (
            await self.db.execute(
                select(OutsideConflict)
                .where(
                    OutsideConflict.id == str(conflict_id),
                    OutsideConflict.organization_id == str(organization_id),
                    OutsideConflict.status == OPEN,
                )
                .with_for_update()
                .execution_options(populate_existing=True)
            )
        ).scalar_one_or_none()
        if row is None:
            raise ValueError("That one is already settled. Reload the page.")
        return row
