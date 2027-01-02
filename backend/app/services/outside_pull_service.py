"""What every pull from another application's database has in common: how it is
set up, who a nightly pull writes as, and which rows came over before."""

from datetime import datetime, timezone
from typing import Any, ClassVar, Optional
from zoneinfo import ZoneInfo

from pydantic import BaseModel
from sqlalchemy import and_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.utils import generate_uuid
from app.models.historical_import import ImportedSourceRecord
from app.models.outside_database import (
    OutsideDatabasePull,
    OutsidePullKind,
    OutsideSourceRow,
)
from app.models.user import ACTIVE_ACCOUNT_STATUSES, Organization, User
from app.services.integration_services.outside_database import (
    ConnectionSettings,
    OutsideDatabaseError,
)
from app.services.role_service import role_service
from app.utils.org_timezone import scheduling_timezone

PULL_PERMISSION = "integrations.historical_import"


class OutsidePullService:
    kind: ClassVar[OutsidePullKind]

    def __init__(self, db: AsyncSession) -> None:
        self.db = db

    async def get(
        self, organization_id: str, *, for_update: bool = False
    ) -> Optional[OutsideDatabasePull]:
        query = select(OutsideDatabasePull).where(
            OutsideDatabasePull.organization_id == str(organization_id),
            OutsideDatabasePull.kind == self.kind.value,
        )
        if for_update:
            query = query.with_for_update().execution_options(populate_existing=True)
        pull: Optional[OutsideDatabasePull] = (
            await self.db.execute(query)
        ).scalar_one_or_none()
        return pull

    async def save(
        self, organization_id: str, source_system: str, mapping: BaseModel
    ) -> OutsideDatabasePull:
        """Store how the rows are read. Turns nightly pulls off if it changed,
        so that nobody's new mapping is written before a person has seen it."""
        name = " ".join(source_system.split())
        if not name:
            raise ValueError("Name the application these records come from")
        stored = mapping.model_dump(mode="json")
        pull = await self.get(organization_id, for_update=True)
        if pull is None:
            pull = OutsideDatabasePull(
                id=generate_uuid(),
                organization_id=str(organization_id),
                kind=self.kind.value,
                source_system=name,
                mapping=stored,
                nightly=False,
            )
            self.db.add(pull)
        elif pull.source_system != name or pull.mapping != stored:
            before = (
                pull.source_system,
                pull.mapping.get("table"),
                pull.mapping.get("id_column"),
            )
            after = (name, stored.get("table"), stored.get("id_column"))
            if before != after and await self.is_locked(pull):
                raise ValueError(
                    "Records have already been brought over under this name, table "
                    "and ID column. Changing any of them would bring the same "
                    "ones over a second time."
                )
            pull.source_system = name
            pull.mapping = stored
            pull.nightly = False
            pull.nightly_by = None
        await self.db.commit()
        await self.db.refresh(pull)
        return pull

    async def may_go_nightly(self, pull: OutsideDatabasePull) -> None:
        """Raise ``ValueError`` while a person has yet to check a first pull."""
        raise NotImplementedError

    async def run_nightly(
        self, organization_id: str, conn: ConnectionSettings, timeout: int
    ) -> Optional[dict[str, int]]:
        """Tonight's pull, or None when nightly pulls are off. ``written`` is how
        many records it added; the rest goes in the connection's log."""
        raise NotImplementedError

    async def set_nightly(
        self, organization_id: str, user_id: str, nightly: bool
    ) -> OutsideDatabasePull:
        pull = await self.get(organization_id, for_update=True)
        if pull is None:
            raise ValueError("Set this up first")
        if nightly:
            await self.may_go_nightly(pull)
        pull.nightly = nightly
        pull.nightly_by = str(user_id) if nightly else None
        await self.db.commit()
        await self.db.refresh(pull)
        return pull

    def ledger_join(self, pull: OutsideDatabasePull) -> Any:
        """Matches ``OutsideSourceRow`` to its ``ImportedSourceRecord``."""
        return and_(
            ImportedSourceRecord.organization_id == pull.organization_id,
            ImportedSourceRecord.source_system == pull.source_system,
            ImportedSourceRecord.source_id == OutsideSourceRow.source_id,
        )

    async def is_locked(self, pull: OutsideDatabasePull) -> bool:
        found = await self.db.execute(
            select(OutsideSourceRow.id)
            .outerjoin(ImportedSourceRecord, self.ledger_join(pull))
            .where(
                OutsideSourceRow.pull_id == pull.id,
                OutsideSourceRow.historical_import_id.isnot(None)
                | ImportedSourceRecord.id.isnot(None),
            )
            .limit(1)
        )
        return found.first() is not None

    async def timezone(self, organization_id: str) -> ZoneInfo:
        org = (
            await self.db.execute(
                select(Organization).where(Organization.id == str(organization_id))
            )
        ).scalar_one_or_none()
        return scheduling_timezone(org)

    async def writer(self, pull: OutsideDatabasePull) -> str:
        """The person nightly pulls write as, while they still may."""
        active = (
            pull.nightly_by
            and (
                await self.db.execute(
                    select(User.id).where(
                        User.id == pull.nightly_by,
                        User.organization_id == pull.organization_id,
                        User.status.in_(ACTIVE_ACCOUNT_STATUSES),
                        User.deleted_at.is_(None),
                    )
                )
            ).scalar_one_or_none()
        )
        if active and await role_service.user_has_permission(
            self.db, str(active), PULL_PERMISSION
        ):
            return str(active)
        raise OutsideDatabaseError(
            "The person who turned nightly pulls on can no longer import records. "
            "Someone who can needs to turn them off and on again."
        )

    async def record_failure(self, organization_id: str, message: str) -> None:
        pull = await self.get(organization_id, for_update=True)
        if pull is not None:
            pull.last_run_at = datetime.now(timezone.utc)
            pull.last_error = message
            await self.db.commit()
