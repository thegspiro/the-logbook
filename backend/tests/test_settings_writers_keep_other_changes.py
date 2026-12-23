"""A settings save keeps what another save wrote while it was working.

``organizations.settings`` is one JSON document that every settings screen,
counter and digest stamp rewrites whole. A writer that starts from a copy it
read earlier puts back everything saved since. Two things are needed to start
from the current copy, and either one alone is not enough:

- lock the row, so a second writer waits for the first to commit; and
- ``populate_existing``, because the request's session usually loaded the row
  already and a locking SELECT hands that older object back unchanged.

Found reading the settings writers one by one (application review, 2026-12).
"""

import ast
import re
import uuid
from datetime import date, datetime, timezone
from functools import lru_cache
from pathlib import Path
from types import SimpleNamespace
from typing import Any, Awaitable, Callable
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from sqlalchemy import select, text

from app.models.finance import BudgetCategory
from app.models.user import Organization, User
from app.services import email_link_domain_service as link_domain
from app.services import google_workspace_attention_digest as directory_digest
from app.services import security_weekly_report as weekly_report
from app.services.cert_alert_service import CertAlertService
from app.services.crr_activity_service import CrrActivityService
from app.services.finance_budget_request_notifications import set_reminder_settings
from app.services.finance_service import FinanceService
from app.services.inventory_service import InventoryService
from app.services.label_service import LabelService
from app.services.member_badge_service import MemberBadgeService
from app.services.member_id_card_service import MemberIdCardService
from app.services.minutes_reminder_service import MinutesReminderService
from app.services.nfc_card_admin_service import NfcCardAdminService
from app.services.organization_service import OrganizationService
from app.services.outreach_feedback_service import OutreachFeedbackService
from app.services.screening_cost_forecast import set_chosen_category
from app.services.screening_member_view import set_member_view
from app.services.shift_eligibility_service import ShiftEligibilityService
from app.services.youth_firesetter_service import YouthFiresetterService

APP = Path(__file__).resolve().parents[1] / "app"

Writer = Callable[[Any, Organization], Awaitable[Any]]


async def _event_settings(db: Any, org: Organization) -> None:
    from app.api.v1.endpoints.events import update_event_settings
    from app.schemas.event import EventSettingsUpdate

    await update_event_settings(
        EventSettingsUpdate.model_validate({"default_reminder_time": 24}),
        db=db,
        current_user=_caller(org),
    )


async def _election_settings(db: Any, org: Organization) -> None:
    from app.api.v1.endpoints.elections import (
        ElectionSettingsUpdate,
        update_election_settings,
    )

    await update_election_settings(
        ElectionSettingsUpdate(default_anonymous_voting=False),
        db=db,
        current_user=_caller(org),
    )


async def _weekly_schedule(db: Any, org: Organization) -> None:
    from app.api.v1.endpoints import security_monitoring as ep

    with (
        patch.object(ep, "log_audit_event", new=AsyncMock()),
        patch.object(ep, "_weekly_report_view", new=AsyncMock()),
    ):
        await ep.update_weekly_report_settings(
            ep.WeeklyReportSettings(enabled=False, weekday=2, hour=9),
            request=MagicMock(),
            db=db,
            current_user=_caller(org),
        )


async def _onboarding_answers(db: Any, org: Organization) -> None:
    from app.api.v1.onboarding import _persist_session_data_to_org

    await _persist_session_data_to_org(
        SimpleNamespace(data={"modules": {"enabled": ["training"]}}), db  # type: ignore[arg-type]
    )


async def _weekly_sent(db: Any, org: Organization) -> None:
    await weekly_report._record_sent(db, org, datetime.now(timezone.utc))


async def _directory_digest(db: Any, org: Organization) -> None:
    await directory_digest._record_digest(db, org, date(2026, 12, 1), None)


async def _category(db: Any, org: Organization) -> None:
    category = BudgetCategory(
        id=str(uuid.uuid4()), organization_id=org.id, name="Physicals"
    )
    db.add(category)
    await db.flush()
    await set_chosen_category(db, str(org.id), str(category.id))


async def _starter_form(db: Any, org: Organization) -> None:
    await OutreachFeedbackService(db).create_starter_form(org, None)


def _caller(org: Organization) -> User:
    return User(
        id=str(uuid.uuid4()), organization_id=str(org.id), username="settings-writer"
    )


WRITERS: dict[str, Writer] = {
    "weekly report schedule": _weekly_schedule,
    "weekly report stamp": _weekly_sent,
    "directory digest stamp": _directory_digest,
    "event settings": _event_settings,
    "election settings": _election_settings,
    "onboarding answers": _onboarding_answers,
    "screening cost category": _category,
    "outreach starter form": _starter_form,
    "minutes digest stamp": lambda db, org: MinutesReminderService(db)._record_digest(
        org, date(2026, 12, 1)
    ),
    "email link address": lambda db, org: link_domain.set_link_domain(
        db, str(org.id), "https://logbook.example.org", "user"
    ),
    "email link address reset": lambda db, org: link_domain.clear_link_domain(
        db, str(org.id)
    ),
    "certification alerts": lambda db, org: CertAlertService(db).update_alert_settings(
        str(org.id), {}
    ),
    "scheduling": lambda db, org: ShiftEligibilityService(
        db
    ).update_scheduling_settings(str(org.id), platoons_enabled=True),
    "community contact retention": lambda db, org: CrrActivityService(
        db
    ).set_retention_months(str(org.id), 24),
    "youth firesetter retention": lambda db, org: YouthFiresetterService(
        db
    ).set_retention_months(str(org.id), 24),
    "card tap retention": lambda db, org: NfcCardAdminService(db).update_settings(
        str(org.id), tap_retention_months=12
    ),
    "budget reminders": lambda db, org: set_reminder_settings(
        db, str(org.id), [7], True
    ),
    "dues accounts": lambda db, org: FinanceService(db).set_dues_default_accounts(
        str(org.id), "Dues Income", None
    ),
    "advance accounts": lambda db, org: FinanceService(db).set_advance_accounts(
        str(org.id), "Advances", None
    ),
    "item barcode counter": lambda db, org: InventoryService(
        db
    )._next_sequential_barcode(str(org.id)),
    "label setup": lambda db, org: LabelService(db).save_setup(
        str(org.id),
        "inventory",
        {"name": "Bay", "preset": "rollo_2x1", "symbology": "qr"},
    ),
    "badge numbers": lambda db, org: MemberBadgeService(db).set_accept_legacy(
        str(org.id), False
    ),
    "ID card layout": lambda db, org: MemberIdCardService(db).save_layout(
        str(org.id), "portrait", "both", "qr"
    ),
    "screening member view": lambda db, org: set_member_view(db, str(org.id), "full"),
}


@pytest.mark.integration
class TestASaveKeepsWhatAnotherSaveWrote:
    @pytest.fixture
    async def org(self, db_session):
        # Onboarding and the link address act on the oldest organization.
        row = Organization(
            id=str(uuid.uuid4()),
            name="Settings Race Department",
            slug=f"settings-race-{uuid.uuid4().hex[:8]}",
            timezone="UTC",
            settings={"email_link_domain": {"url": "https://old.example.org"}},
            created_at=datetime(2001, 1, 1, tzinfo=timezone.utc),
        )
        db_session.add(row)
        await db_session.commit()
        return row

    @pytest.mark.parametrize("name", sorted(WRITERS))
    async def test_the_other_change_survives(self, db_session, org, name):
        # Core SQL, so the session still holds the organization as it loaded it.
        await db_session.execute(
            text(
                "UPDATE organizations SET settings ="
                " JSON_SET(settings, '$.saved_meanwhile', 'keep me') WHERE id = :id"
            ),
            {"id": org.id},
        )
        assert "saved_meanwhile" not in org.settings

        with patch.object(
            type(link_domain.settings),
            "validate_link_domain",
            lambda self, url: url,
        ):
            try:
                await WRITERS[name](db_session, org)
            finally:
                link_domain.settings.apply_link_domain_override(None)
        await db_session.flush()

        stored = await db_session.scalar(
            select(Organization.settings)
            .where(Organization.id == org.id)
            .execution_options(populate_existing=True)
        )
        assert stored.get("saved_meanwhile") == "keep me"
        before = {
            "email_link_domain": {"url": "https://old.example.org"},
            "saved_meanwhile": "keep me",
        }
        assert stored != before, "the writer wrote nothing, so this proves nothing"

    async def test_a_membership_number_keeps_it_too(self, db_session, org):
        org.settings = {
            "membership_id": {"enabled": True, "auto_generate": True, "next_number": 5}
        }
        await db_session.commit()
        await db_session.execute(
            text(
                "UPDATE organizations SET settings ="
                " JSON_SET(settings, '$.membership_id.next_number', 9) WHERE id = :id"
            ),
            {"id": org.id},
        )

        number = await OrganizationService(db_session).generate_next_membership_id(
            org.id
        )

        assert number is not None
        assert number.endswith("9")


# Functions handed a row their caller has already locked and refreshed.
CALLER_LOCKS = {
    ("app/api/v1/endpoints/email_templates.py", "_store_required_kinds"),
    ("app/services/legal_service.py", "_write_settings"),
    ("app/services/retention_service.py", "set_policy"),
    ("app/services/security_weekly_report.py", "write_schedule"),
}

# Not an organization: the public portal's own configuration row, and a
# position's label presets.
OTHER_MODELS = {
    ("app/api/v1/public_portal_admin.py", "create_portal_config"),
    ("app/api/v1/public_portal_admin.py", "update_portal_config"),
    ("app/services/label_service.py", "set_preset"),
}

# What gives a function a locked, refreshed organization row. The private ones
# are each asserted below to be built on the shared helper or on
# ``populate_existing``.
LOCKING = {
    "lock_organization_row",
    "_locked_org",
    "_lock_organization",
    "_writable_primary",
    "_get_organization_for_update",
}


def _called(node: ast.AST) -> str:
    if not isinstance(node, ast.Call):
        return ""
    if isinstance(node.func, ast.Attribute):
        return node.func.attr
    return getattr(node.func, "id", "")


def _locks(function: ast.AST) -> bool:
    for node in ast.walk(function):
        if _called(node) in LOCKING:
            return True
        if isinstance(node, ast.keyword):
            is_true = isinstance(node.value, ast.Constant) and node.value.value is True
            if is_true and node.arg in {"for_update", "populate_existing"}:
                return True
    return False


# What the checks below look for, as text. Parsing the few files that have it,
# once, rather than all of them for each test: that took longer than a test is
# allowed on GitHub.
_CANDIDATE = re.compile(r"\.settings\s*=(?!=)|select\(\s*Organization\s*\)")


@lru_cache(maxsize=1)
def _functions() -> list[tuple[str, Any]]:
    found = []
    for path in sorted(APP.rglob("*.py")):
        source = path.read_text(encoding="utf-8")
        if not _CANDIDATE.search(source):
            continue
        relative = path.relative_to(APP.parent).as_posix()
        for node in ast.walk(ast.parse(source)):
            if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
                found.append((relative, node))
    return found


def _writes_settings(function: ast.AST) -> bool:
    return any(
        isinstance(target, ast.Attribute)
        and target.attr == "settings"
        and not (isinstance(target.value, ast.Name) and target.value.id == "self")
        for node in ast.walk(function)
        if isinstance(node, ast.Assign)
        for target in node.targets
    )


@pytest.mark.unit
class TestEveryWriterStartsFromTheCurrentRow:
    def test_no_writer_reads_the_row_without_locking_and_refreshing_it(self):
        writers = [(p, f) for p, f in _functions() if _writes_settings(f)]
        assert len(writers) > 30, "the sweep no longer finds the writers"
        allowed = CALLER_LOCKS | OTHER_MODELS
        unlocked = [
            f"{path}:{function.lineno} {function.name}"
            for path, function in writers
            if (path, function.name) not in allowed and not _locks(function)
        ]
        assert unlocked == [], (
            "These rewrite organizations.settings from a copy that may be out "
            "of date. Load the row with lock_organization_row(): " + str(unlocked)
        )

    def test_every_allowance_still_names_a_writer(self):
        writers = {(p, f.name) for p, f in _functions() if _writes_settings(f)}
        assert (CALLER_LOCKS | OTHER_MODELS) - writers == set()

    def test_the_loaders_the_writers_use_refresh_what_they_lock(self):
        """``FOR UPDATE`` alone returns the copy the session already holds."""
        stale = [
            f"{path}:{function.lineno} {function.name}"
            for path, function in _functions()
            if _loads_an_organization(function)
            and (function.name in LOCKING or _takes_for_update(function))
            and not _locks(function)
        ]
        assert stale == []


def _loads_an_organization(function: ast.AST) -> bool:
    return any(
        _called(node) == "select"
        and [getattr(arg, "id", "") for arg in node.args] == ["Organization"]
        for node in ast.walk(function)
        if isinstance(node, ast.Call)
    )


def _takes_for_update(function: Any) -> bool:
    arguments = function.args.args + function.args.kwonlyargs
    return any(argument.arg == "for_update" for argument in arguments)
