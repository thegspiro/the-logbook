"""EC2-21: two people finish one started check at the same moment.

On real connections, each in its own transaction (CLAUDE.md pitfall #27): the
first holds its transaction open past the moment the second reads. Both used to
file a result for every line, so the check carried two answers per item.
"""

import asyncio
import uuid
from datetime import datetime, timezone
from types import SimpleNamespace

import pytest
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession

from app.core.database import database_manager
from app.models.apparatus import (
    CheckTemplateCompartment,
    CheckTemplateItem,
    EquipmentCheckTemplate,
)
from app.models.training import ShiftEquipmentCheck
from app.models.user import Organization, User
from app.services.equipment_check_service import EquipmentCheckService
from tests.audit_cleanup import discard_committed_audit_rows

pytestmark = [pytest.mark.integration, pytest.mark.usefixtures("_initialize_database")]

_HOLD_SECONDS = 0.4


def _engine() -> AsyncEngine:
    engine = database_manager.engine
    assert engine is not None, "the database is not connected"
    return engine


@pytest.fixture
async def started():
    """A committed check that was started and has no answers yet."""
    ids = SimpleNamespace(
        **{
            name: str(uuid.uuid4())
            for name in ("org", "user", "template", "bag", "item", "check")
        }
    )
    tag = ids.org[:8]
    async with AsyncSession(_engine()) as db:
        for row in (
            Organization(id=ids.org, name="Race FD", slug=f"check-race-{tag}"),
            User(
                id=ids.user,
                organization_id=ids.org,
                username=f"crew-{tag}",
                email=f"crew-{tag}@example.org",
                first_name="Casey",
                last_name="Crew",
            ),
            EquipmentCheckTemplate(
                id=ids.template,
                organization_id=ids.org,
                name="Engine Daily",
                check_timing="start_of_shift",
            ),
            CheckTemplateCompartment(
                id=ids.bag, template_id=ids.template, name="Drug Bag"
            ),
            CheckTemplateItem(
                id=ids.item,
                compartment_id=ids.bag,
                name="Suction",
                check_type="pass_fail",
            ),
            ShiftEquipmentCheck(
                id=ids.check,
                organization_id=ids.org,
                template_id=ids.template,
                checked_by=ids.user,
                check_timing="start_of_shift",
                check_context="standalone",
                overall_status="incomplete",
                total_items=1,
                completed_items=0,
                checked_at=datetime.now(timezone.utc),
            ),
        ):
            db.add(row)
            await db.flush()
        await db.commit()
    yield ids
    await discard_committed_audit_rows("organization_id = :o", {"o": ids.org})
    async with _engine().begin() as conn:
        for statement in (
            "DELETE FROM shift_equipment_checks WHERE organization_id = :o",
            "DELETE FROM equipment_check_templates WHERE organization_id = :o",
            "DELETE FROM notification_logs WHERE organization_id = :o",
            "DELETE FROM users WHERE organization_id = :o",
            "DELETE FROM organizations WHERE id = :o",
        ):
            await conn.execute(text(statement), {"o": ids.org})


async def _complete(ids, submission_id, after=None):
    if after is not None:
        await after.wait()
    async with AsyncSession(_engine(), expire_on_commit=False) as db:
        # What the request's sign-in does: the transaction's snapshot is taken
        # before the check is reached.
        await db.get(User, ids.user)
        try:
            check = await EquipmentCheckService(db).complete_incomplete_check(
                ids.check,
                ids.org,
                ids.user,
                {
                    "items": [{"template_item_id": ids.item, "status": "pass"}],
                    "client_submission_id": submission_id,
                },
            )
            await db.commit()
            return check.id
        except ValueError as refused:
            await db.rollback()
            return str(refused)


async def _stored_results(ids) -> int:
    async with _engine().connect() as conn:
        found = await conn.execute(
            text(
                "SELECT COUNT(*) FROM shift_equipment_check_items WHERE check_id = :c"
            ),
            {"c": ids.check},
        )
        return int(found.scalar_one())


@pytest.fixture
def first_is_held(monkeypatch):
    """The first completion waits, transaction open, once it has the check."""
    reached = asyncio.Event()
    original = EquipmentCheckService._load_checkable_template_items

    async def held(self, *args, **kwargs):
        if not reached.is_set():
            reached.set()
            await asyncio.sleep(_HOLD_SECONDS)
        return await original(self, *args, **kwargs)

    monkeypatch.setattr(EquipmentCheckService, "_load_checkable_template_items", held)
    return reached


async def test_two_completions_at_once_file_one_result(started, first_is_held):
    first, second = await asyncio.gather(
        _complete(started, "crew-tablet"),
        _complete(started, "officer-phone", after=first_is_held),
    )

    assert first == started.check
    assert second == "Only incomplete checks can be updated"
    assert await _stored_results(started) == 1


async def test_the_same_completion_sent_twice_is_answered_with_the_check(
    started, first_is_held
):
    first, second = await asyncio.gather(
        _complete(started, "crew-tablet"),
        _complete(started, "crew-tablet", after=first_is_held),
    )

    assert (first, second) == (started.check, started.check)
    assert await _stored_results(started) == 1
