"""Serialize a read-then-write decision per department.

See ``app.models.organization_lock.OrganizationLock`` for why these rows
exist and why the lock is per department rather than per parent row.
"""

from typing import Any

from sqlalchemy.dialects.mysql import insert as mysql_insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.organization_lock import OrganizationLock

# One scope per decision, so unrelated decisions do not wait on each other.
ROOM_BOOKING = "room_booking"
PROGRAM_ENROLLMENT = "program_enrollment"
ADMIN_CONTINUITY = "admin_continuity"
QUICKBOOKS_EXPORT = "quickbooks_export"
FISCAL_YEAR_DATES = "fiscal_year_dates"
EVALUATION_TEMPLATE_MATCHING = "evaluation_template_matching"
INVENTORY_CATEGORY_NAMES = "inventory_category_names"
CERT_ALERT_RUN = "cert_alert_run"
KNOWLEDGE_TEST_EVIDENCE = "knowledge_test_evidence"
MCP_CLIENTS = "mcp_clients"
# Creating the rows a screen starts with the first time anyone reads it. After
# taking it, look for the rows again with a locking read: a plain one answers
# from the snapshot the request took before it waited (CLAUDE.md pitfall #27).
FIRST_USE_DEFAULTS = "first_use_defaults"


async def lock_organization_scope(
    db: AsyncSession, organization_id: Any, scope: str
) -> None:
    """Hold the (organization, scope) lock until the transaction ends.

    An upsert rather than SELECT ... FOR UPDATE, so the first decision a
    department ever makes creates the row it locks: ON DUPLICATE KEY UPDATE
    takes an exclusive lock on the row whether it inserted it or found it.

    Take it before any row lock the same decision will also take, so every
    path locks in one order.
    """
    statement = mysql_insert(OrganizationLock).values(
        organization_id=str(organization_id), scope=scope
    )
    await db.execute(statement.on_duplicate_key_update(scope=statement.inserted.scope))
