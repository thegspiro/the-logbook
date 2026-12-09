"""The three monthly training emails in the member email policy.

Each is optional by default, so the department's own required list decides
whether a recipient can turn it off. The settings screen ticks "Required" for
one kind at a time, through an endpoint that cannot disturb the department's
choices for any other email (the full PUT replaces the whole list).
"""

from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock

import pytest
from fastapi import HTTPException

from app.api.dependencies import PermissionChecker
from app.api.v1.endpoints import email_templates
from app.schemas.email_template import EmailKindRequiredUpdate
from app.services.email_policy import (
    EMAIL_POLICIES,
    EmailAudience,
    EmailKind,
    department_required_kinds,
    member_receives_email,
)

pytestmark = pytest.mark.unit

MONTHLY = (
    (EmailKind.MONTHLY_TRAINING_SUMMARY, "monthly_training_summary", "members"),
    (
        EmailKind.TRAINING_OFFICER_MONTHLY_REPORT,
        "training_officer_monthly_report",
        "officers",
    ),
    (EmailKind.CHIEF_TRAINING_ESCALATION, "chief_training_escalation", "officers"),
)


class TestTheKinds:
    @pytest.mark.parametrize(("kind", "value", "audience"), MONTHLY)
    def test_new_kinds_are_optional_and_default_on(self, kind, value, audience):
        policy = EMAIL_POLICIES[kind]
        assert kind.value == value
        assert policy.required is False
        assert policy.default_on is True
        assert policy.audience == EmailAudience(audience)

    def test_required_by_department_overrides_opt_out(self):
        prefs = {"email_kinds": {"monthly_training_summary": False}}
        kind = EmailKind.MONTHLY_TRAINING_SUMMARY
        assert member_receives_email(prefs, kind, frozenset()) is False
        assert member_receives_email(prefs, kind, frozenset({kind})) is True


def _db_with_org(org):
    db = MagicMock()
    db.get = AsyncMock(return_value=org)
    result = MagicMock()
    result.scalar_one_or_none.return_value = org
    db.execute = AsyncMock(return_value=result)
    db.commit = AsyncMock()
    return db


def _locked(db) -> bool:
    """Whether the organization row was read with a locking read."""
    from sqlalchemy.dialects import mysql

    return any(
        "FOR UPDATE" in str(call.args[0].compile(dialect=mysql.dialect()))
        for call in db.execute.await_args_list
        if call.args and hasattr(call.args[0], "compile")
    )


def _user():
    return SimpleNamespace(
        id="user-1",
        username="admin",
        organization_id="org-1",
        positions=[SimpleNamespace(permissions=["settings.manage"])],
        rank=None,
        notification_preferences={},
    )


@pytest.fixture(autouse=True)
def _no_audit(monkeypatch):
    monkeypatch.setattr(email_templates, "log_audit_event", AsyncMock())


async def _set(org, kind, required):
    db = _db_with_org(org)
    response = await email_templates.set_email_kind_required(
        kind=kind,
        payload=EmailKindRequiredUpdate(required=required),
        db=db,
        current_user=_user(),
    )
    return db, response


class TestTheOneKindEndpoint:
    async def test_setting_one_kind_keeps_the_others(self):
        nested = {"visible": True}
        org = SimpleNamespace(
            settings={
                "events": nested,
                "email_policy": {"required_kinds": ["shift_notices"]},
            }
        )
        db, response = await _set(org, "chief_training_escalation", True)
        assert org.settings["email_policy"]["required_kinds"] == [
            "chief_training_escalation",
            "shift_notices",
        ]
        assert org.settings["events"] == {"visible": True}
        db.commit.assert_awaited_once()
        email_templates.log_audit_event.assert_awaited_once()
        event = email_templates.log_audit_event.await_args.kwargs
        assert event["event_type"] == "member_email_policy_updated"
        assert event["event_data"] == {
            "required_kinds_before": ["shift_notices"],
            "required_kinds_after": ["chief_training_escalation", "shift_notices"],
        }
        assert {e.key for e in response.emails if e.department_required} == {
            "chief_training_escalation",
            "shift_notices",
        }

    async def test_unsetting_removes_only_that_kind(self):
        org = SimpleNamespace(
            settings={
                "email_policy": {
                    "required_kinds": ["shift_notices", "monthly_training_summary"]
                }
            }
        )
        await _set(org, "monthly_training_summary", False)
        assert department_required_kinds(org) == {EmailKind.SHIFT_NOTICES}

    async def test_the_stored_settings_object_is_not_mutated_in_place(self):
        section = {"required_kinds": []}
        settings = {"email_policy": section}
        org = SimpleNamespace(settings=settings)
        await _set(org, "training_officer_monthly_report", True)
        # A nested in-place edit is invisible to SQLAlchemy (pitfall #12).
        assert section == {"required_kinds": []}
        assert org.settings is not settings

    @pytest.mark.parametrize("kind", ["election_ballots", "shift_notices", "made_up"])
    async def test_refuses_any_kind_but_the_three(self, kind):
        org = SimpleNamespace(settings={})
        with pytest.raises(HTTPException) as caught:
            await _set(org, kind, True)
        assert caught.value.status_code == 400
        assert org.settings == {}

    def test_only_policy_editors_may_call_it(self):
        route = next(
            r
            for r in email_templates.router.routes
            if getattr(r, "path", "") == "/member-email-policy/kinds/{kind}"
            and "PUT" in r.methods
        )
        checkers = [
            d.call
            for d in route.dependant.dependencies
            if isinstance(d.call, PermissionChecker)
        ]
        assert [c.required_permissions for c in checkers] == [
            ["settings.manage", "organization.update_settings"]
        ]


class TestOverlappingRequiredChanges:
    """Two Required ticks saved together each rewrite the settings JSON from
    what they read; without a lock the second write drops the first kind."""

    async def test_the_one_kind_change_reads_the_org_under_a_lock(self):
        org = SimpleNamespace(settings={})
        db, _response = await _set(org, "monthly_training_summary", True)
        assert _locked(db)

    async def test_the_full_replacement_reads_the_org_under_a_lock(self):
        from app.schemas.email_template import MemberEmailPolicyUpdate

        org = SimpleNamespace(settings={})
        db = _db_with_org(org)
        await email_templates.update_member_email_policy(
            payload=MemberEmailPolicyUpdate(required_kinds=[]),
            db=db,
            current_user=_user(),
        )
        assert _locked(db)
