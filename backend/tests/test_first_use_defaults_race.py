"""
Opening a screen from several browsers at once creates its defaults once.

Several screens create their starting rows the first time anyone reads them:
look for the rows, and insert them if there are none. Two requests arriving
together both found nothing and both inserted. Email templates have no unique
key, so every template was stored and listed twice; the tables that do have
one answered the slower request with a 500 instead.

Every request here has already read the database, as a real one has by the
time it has loaded the signed-in user. Under REPEATABLE READ that fixes what
its plain reads can see, so a check repeated under a lock but without a locking
read still finds nothing (CLAUDE.md pitfall #27), and a list read after losing
the race still comes back empty.

Real connections, not ``db_session``: the race needs separate transactions.
"""

import asyncio
import uuid
from collections import Counter
from collections.abc import AsyncGenerator, Awaitable, Callable
from typing import Any
from unittest.mock import AsyncMock, MagicMock

import pytest
from sqlalchemy import select, text
from sqlalchemy.dialects import mysql
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload
from starlette.requests import Request

from app.api.dependencies import PaginationParams
from app.api.v1 import public_portal_admin
from app.api.v1.endpoints import (
    apparatus,
    crr,
    email_templates,
    history,
    history_documents,
    history_events,
    integrations,
    operational_ranks,
    training_module_config,
    training_submissions,
)
from app.api.v1.endpoints.email_templates import _type_value
from app.core.database import database_manager
from app.core.public_portal_fields import PUBLIC_PORTAL_FIELDS
from app.models.user import User
from app.schemas.public_portal import PublicPortalConfigCreate
from app.schemas.scheduling_module_config import ShiftSettingsSchema
from app.services.email_template_service import EmailTemplateService
from app.services.facilities_service import FacilitiesService
from app.services.scheduling_module_config_service import (
    DEFAULT_SHIFT_SETTINGS,
    SchedulingModuleConfigService,
)
from tests.audit_cleanup import discard_committed_audit_rows

pytestmark = [
    pytest.mark.integration,
    pytest.mark.usefixtures("_initialize_database"),
]

_BROWSERS = 4

Read = Callable[[AsyncSession, User], Awaitable[Any]]


@pytest.fixture
async def department() -> AsyncGenerator[tuple[str, str]]:
    org_id, user_id = str(uuid.uuid4()), str(uuid.uuid4())
    async with database_manager.engine.begin() as conn:
        await conn.execute(
            text(
                "INSERT INTO organizations "
                "(id, name, organization_type, slug, timezone, active) "
                "VALUES (:id, 'First Use Dept', 'fire_department', :slug, 'UTC', 1)"
            ),
            {"id": org_id, "slug": f"first-use-{org_id[:8]}"},
        )
        await conn.execute(
            text(
                "INSERT INTO users (id, organization_id, username, first_name, "
                "last_name, email, password_hash, status) VALUES (:id, :org, :un, "
                "'First', 'Visitor', :em, 'x', 'active')"
            ),
            {
                "id": user_id,
                "org": org_id,
                "un": f"first-{user_id[:8]}",
                "em": f"first-{user_id[:8]}@test.com",
            },
        )
        # History titles are filled from the department's own positions.
        await conn.execute(
            text(
                "INSERT INTO positions (id, organization_id, name, slug, permissions)"
                " VALUES (:id, :org, 'Fire Chief', 'fire_chief', '[]')"
            ),
            {"id": str(uuid.uuid4()), "org": org_id},
        )
    yield org_id, user_id
    # Creating the portal configuration is audited, and it commits.
    await discard_committed_audit_rows("organization_id = :o", {"o": org_id})
    async with database_manager.engine.begin() as conn:
        await conn.execute(
            text("DELETE FROM users WHERE organization_id = :o"), {"o": org_id}
        )
        await conn.execute(
            text("DELETE FROM organizations WHERE id = :o"), {"o": org_id}
        )


async def _open_in_every_browser(user_id: str, read: Read) -> list[Any]:
    everyone_has_read = asyncio.Barrier(_BROWSERS)

    async def browser() -> Any:
        async with AsyncSession(
            bind=database_manager.engine, expire_on_commit=False
        ) as session:
            # Positions come loaded, as they do from get_current_user.
            user = (
                await session.execute(
                    select(User)
                    .where(User.id == user_id)
                    .options(selectinload(User.positions))
                )
            ).scalar_one()
            await everyone_has_read.wait()
            return await read(session, user)

    return await asyncio.gather(*(browser() for _ in range(_BROWSERS)))


async def _count(statement: str, org_id: str) -> int:
    async with database_manager.engine.connect() as conn:
        return int((await conn.execute(text(statement), {"o": org_id})).scalar() or 0)


async def test_every_default_email_template_is_created_once(department):
    org_id, user_id = department

    pages = await _open_in_every_browser(
        user_id,
        lambda db, user: email_templates.list_email_templates(db=db, current_user=user),
    )

    expected = {
        _type_value(d["type"]) for d in EmailTemplateService._DEFAULT_TEMPLATE_DEFS
    }
    for page in pages:
        listed = Counter(_type_value(t.template_type) for t in page)
        assert set(listed) == expected
        assert {kind: n for kind, n in listed.items() if n != 1} == {}
    assert await _count(
        "SELECT COUNT(*) FROM email_templates WHERE organization_id = :o", org_id
    ) == len(expected)


async def test_the_portal_configuration_is_created_once(department):
    org_id, user_id = department

    configs = await _open_in_every_browser(
        user_id,
        lambda db, user: public_portal_admin.get_portal_config(
            current_user=user, db=db
        ),
    )

    assert len({c.id for c in configs}) == 1
    assert (
        await _count(
            "SELECT COUNT(*) FROM public_portal_config WHERE organization_id = :o",
            org_id,
        )
        == 1
    )


async def test_saving_the_portal_configuration_first_keeps_what_was_saved(department):
    _, user_id = department
    body = PublicPortalConfigCreate(enabled=True, default_rate_limit=250)

    configs = await _open_in_every_browser(
        user_id,
        lambda db, user: public_portal_admin.create_portal_config(
            config_data=body,
            request=Request({"type": "http", "headers": [], "client": None}),
            current_user=user,
            db=db,
        ),
    )

    assert len({c.id for c in configs}) == 1
    assert {(c.enabled, c.default_rate_limit) for c in configs} == {(True, 250)}


async def test_the_portal_whitelist_is_created_once(department):
    org_id, user_id = department
    async with database_manager.engine.begin() as conn:
        await conn.execute(
            text(
                "INSERT INTO public_portal_config (id, organization_id, enabled, "
                "allowed_origins, default_rate_limit, cache_ttl_seconds, settings) "
                "VALUES (:id, :o, 0, '[]', 1000, 300, '{}')"
            ),
            {"id": str(uuid.uuid4()), "o": org_id},
        )

    pages = await _open_in_every_browser(
        user_id,
        lambda db, user: public_portal_admin.get_data_whitelist(
            current_user=user, db=db, category=None
        ),
    )

    assert [len(page) for page in pages] == [len(PUBLIC_PORTAL_FIELDS)] * _BROWSERS


async def test_the_self_report_settings_are_created_once(department):
    _, user_id = department

    configs = await _open_in_every_browser(
        user_id,
        lambda db, user: training_submissions.get_self_report_config(
            db=db, current_user=user
        ),
    )

    assert len({c.id for c in configs}) == 1


async def test_the_training_module_settings_are_created_once(department):
    _, user_id = department

    configs = await _open_in_every_browser(
        user_id,
        lambda db, user: training_module_config.TrainingModuleConfigService(
            db
        ).get_config(user.organization_id),
    )

    assert len({c.id for c in configs}) == 1


async def test_the_first_save_of_the_shift_settings_creates_one_row(department):
    org_id, user_id = department
    body = ShiftSettingsSchema(
        **{**DEFAULT_SHIFT_SETTINGS, "default_duration_hours": 24}
    )

    saved = await _open_in_every_browser(
        user_id,
        lambda db, user: SchedulingModuleConfigService(db).update_settings(
            user.organization_id, body, updated_by=user.id
        ),
    )

    assert [s["default_duration_hours"] for s in saved] == [24] * _BROWSERS
    assert (
        await _count(
            "SELECT COUNT(*) FROM scheduling_module_configs"
            " WHERE organization_id = :o",
            org_id,
        )
        == 1
    )


def _names(rows: list[Any], *fields: str) -> list[Any]:
    return sorted(
        tuple(r[f] if isinstance(r, dict) else getattr(r, f) for f in fields)
        for r in rows
    )


@pytest.mark.parametrize(
    ("read", "field"),
    [
        pytest.param(
            lambda db, user: history.list_titles(
                include_retired=False, db=db, current_user=user
            ),
            "name",
            id="history-titles",
        ),
        pytest.param(
            lambda db, user: history_documents.list_document_types(
                include_retired=False, db=db, current_user=user
            ),
            "name",
            id="history-document-types",
        ),
        pytest.param(
            lambda db, user: history_events.list_event_types(
                include_retired=False, db=db, current_user=user
            ),
            "name",
            id="history-event-types",
        ),
        pytest.param(
            lambda db, user: apparatus.list_evoc_levels(
                active_only=True, db=db, current_user=user
            ),
            "level_number",
            id="evoc-levels",
        ),
        pytest.param(
            lambda db, user: operational_ranks.list_ranks(
                is_active=None,
                pagination=PaginationParams(skip=0, limit=100),
                db=db,
                current_user=user,
            ),
            "rank_code",
            id="ranks",
        ),
        pytest.param(
            lambda db, user: integrations.list_integrations(db=db, current_user=user),
            "integration_type",
            id="integrations",
        ),
        pytest.param(
            lambda db, user: integrations.list_connected_integration_status(
                db=db, current_user=user
            ),
            "integration_type",
            id="connected-integrations",
        ),
    ],
)
async def test_a_starting_list_is_created_once_and_shown_to_everyone(
    department, read, field
):
    _, user_id = department

    pages = await _open_in_every_browser(user_id, read)

    names = [_names(page, field) for page in pages]
    assert names[0], "the first visit showed an empty list"
    assert names == [names[0]] * _BROWSERS
    assert len(set(names[0])) == len(names[0])


@pytest.mark.parametrize(
    ("read", "field"),
    [
        pytest.param(
            lambda db, user: crr.get_catalogue(db=db, current_user=user),
            "activity_types",
            id="catalogue",
        ),
        pytest.param(
            lambda db, user: crr.get_form_options(db=db, current_user=user),
            "activity_types",
            id="form-options",
        ),
    ],
)
async def test_the_risk_reduction_catalogue_is_created_once(department, read, field):
    _, user_id = department

    pages = await _open_in_every_browser(user_id, read)

    names = [_names(getattr(page, field), "name") for page in pages]
    assert names[0], "the first visit showed an empty catalogue"
    assert names == [names[0]] * _BROWSERS


async def test_repairing_the_built_in_facility_types_waits_then_looks_again():
    """The built-in types and statuses belong to no department, so the unique
    key on (organization, name) does not stop a second set. They are shared by
    every test in this database, so this checks the statements rather than
    emptying the tables and racing two real repairs."""
    session = MagicMock(
        execute=AsyncMock(return_value=MagicMock(scalar=lambda: 1)), flush=AsyncMock()
    )

    await FacilitiesService(session)._ensure_system_defaults("org-1")

    lock, *counts = [
        str(call.args[0].compile(dialect=mysql.dialect()))
        for call in session.execute.await_args_list
    ]
    assert lock.startswith("INSERT INTO organization_locks")
    assert len(counts) == 2
    assert all(statement.endswith("FOR UPDATE") for statement in counts)
    session.add.assert_not_called()
