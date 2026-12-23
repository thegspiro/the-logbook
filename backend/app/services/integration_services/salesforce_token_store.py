"""
Where a Salesforce sync reads and keeps the department's refresh token.

A Connected App with refresh-token rotation on answers each refresh with a new
refresh token and stops accepting the one just used. The new token therefore
has to be stored the moment it arrives. A sync runs in a transaction its
caller may roll back or not commit for minutes, so the store uses a session of
its own.
"""

from collections.abc import Callable

from loguru import logger
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import async_session_factory
from app.models.integration import Integration


class SalesforceTokenStore:
    """The stored refresh token of one department's Salesforce connection."""

    def __init__(
        self,
        organization_id: str,
        integration_id: str,
        session_factory: Callable[[], AsyncSession] = async_session_factory,
    ):
        self._organization_id = organization_id
        self._integration_id = integration_id
        self._session_factory = session_factory

    @classmethod
    def for_integration(cls, integration: Integration) -> "SalesforceTokenStore":
        return cls(str(integration.organization_id), str(integration.id))

    async def _load(self, db: AsyncSession, *, lock: bool) -> Integration | None:
        stmt = select(Integration).where(
            Integration.id == self._integration_id,
            Integration.organization_id == self._organization_id,
            Integration.integration_type == "salesforce",
        )
        if lock:
            stmt = stmt.with_for_update()
        integration: Integration | None = (await db.execute(stmt)).scalar_one_or_none()
        return integration

    async def current(self) -> str | None:
        """The refresh token stored now, which another run may have replaced."""
        async with self._session_factory() as db:
            integration = await self._load(db, lock=False)
            return integration.get_secret("refresh_token") if integration else None

    async def replace(self, used: str, new: str) -> bool:
        """Store ``new`` in place of ``used``; False if ``used`` is not stored.

        An administrator may have disconnected Salesforce or signed in to
        another account while the refresh was in flight. That change stands:
        writing this token over it would undo it.
        """
        async with self._session_factory() as db:
            integration = await self._load(db, lock=True)
            if integration is None or integration.get_secret("refresh_token") != used:
                await db.rollback()
                logger.info(
                    "Salesforce refresh token for integration {} not stored: the "
                    "connection changed during the refresh",
                    self._integration_id,
                )
                return False
            integration.set_secret("refresh_token", new)
            await db.commit()
            return True
