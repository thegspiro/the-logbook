"""Serialize a read-then-write decision per department.

See ``app.models.organization_lock.OrganizationLock`` for why these rows
exist and why the lock is per department rather than per parent row.
"""

from typing import Any, Optional

from sqlalchemy import select
from sqlalchemy.dialects.mysql import insert as mysql_insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.organization_lock import OrganizationLock
from app.models.user import Organization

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
# Which recorded time answers which imported sign-up: each entry answers one,
# and rosters from different systems, and the hours that settle them, pick from
# the same entries. Finalizing an event holds it and then takes the training
# records and admin hours it credits, so a write that changes either and weighs
# sign-ups again takes this first, before the record or its member.
SIGNUP_MATCHING = "signup_matching"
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


async def lock_organization_row(
    db: AsyncSession, organization_id: Any
) -> Optional[Organization]:
    """The organization, locked until the transaction ends and as last saved.

    For anything about to write ``Organization.settings``: the column is one
    JSON document written back whole, so a writer that starts from an older
    copy undoes every save made since. The lock makes a second writer wait;
    ``populate_existing`` is what then gives it the first one's change, because
    the session has usually loaded the row already and a locking SELECT on its
    own hands that older object back unchanged. Pending changes on the object
    are flushed before it is refreshed.

    None when there is no such organization.
    """
    result = await db.execute(
        select(Organization)
        .where(Organization.id == str(organization_id))
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    organization: Optional[Organization] = result.scalar_one_or_none()
    return organization
