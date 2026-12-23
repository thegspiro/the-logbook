"""Saving the email footer library (app review B10 pass 9).

``PUT /email-templates/footers`` rewrites the organization's settings JSON
from what it read, as the member email policy writers do. It must take the
same row lock they take, or an overlapping policy save is silently undone;
and, like them, it leaves an audit event, since a footer is what every
templated email ends with.
"""

from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock

import pytest
from fastapi import HTTPException

from app.api.v1.endpoints import email_templates
from app.schemas.email_template import EmailFooterLibraryUpdate
from app.services import email_footers

pytestmark = pytest.mark.unit


def _db_with_org(org):
    db = MagicMock()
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
    return SimpleNamespace(id="user-1", username="admin", organization_id="org-1")


def _library(*keys: str, default: str) -> EmailFooterLibraryUpdate:
    return EmailFooterLibraryUpdate(
        version="set-by-save",
        default_key=default,
        footers=[{"key": key, "name": key.title()} for key in keys],
    )


@pytest.fixture(autouse=True)
def _stub_side_reads(monkeypatch):
    monkeypatch.setattr(email_templates, "log_audit_event", AsyncMock())
    monkeypatch.setattr(
        email_templates, "_footer_library_response", AsyncMock(return_value=None)
    )


async def _save(org, payload):
    """Save as somebody who has just read the library."""
    current = email_footers.library_version(email_footers.read_library(org))
    return await _save_from(org, payload.model_copy(update={"version": current}))


async def _save_from(org, payload):
    db = _db_with_org(org)
    await email_templates.update_email_footers(
        payload=payload, db=db, current_user=_user()
    )
    return db


class TestSavingTheFooters:
    async def test_the_organization_is_read_under_a_row_lock(self):
        org = SimpleNamespace(settings={})
        db = await _save(org, _library("standard", default="standard"))
        assert _locked(db)

    async def test_the_save_is_audited_with_the_keys_before_and_after(self):
        org = SimpleNamespace(
            settings={
                "email_footers": {
                    "default_key": "standard",
                    "footers": [{"key": "standard", "name": "Standard", "lines": []}],
                }
            }
        )
        await _save(org, _library("formal", "standard", default="formal"))

        email_templates.log_audit_event.assert_awaited_once()
        event = email_templates.log_audit_event.await_args.kwargs
        assert event["event_type"] == "email_footers_updated"
        assert event["event_category"] == "settings"
        assert event["user_id"] == "user-1"
        assert event["event_data"] == {
            "default_key_before": "standard",
            "default_key_after": "formal",
            "footer_keys_before": ["standard"],
            "footer_keys_after": ["formal", "standard"],
        }

    async def test_the_save_keeps_other_settings(self):
        org = SimpleNamespace(
            settings={"email_policy": {"required_kinds": ["shift_notices"]}}
        )
        await _save(org, _library("standard", default="standard"))
        assert org.settings["email_policy"] == {"required_kinds": ["shift_notices"]}
        assert org.settings["email_footers"]["default_key"] == "standard"

    @pytest.mark.parametrize(
        "stored",
        [
            {"footers": None},
            {
                "default_key": ["standard"],
                "footers": [{"key": "standard", "name": "Standard", "lines": []}],
            },
        ],
    )
    async def test_a_malformed_stored_library_is_replaced_not_refused(self, stored):
        """The audit snapshot reads the old library first; it must not raise."""
        org = SimpleNamespace(settings={"email_footers": stored})
        await _save(org, _library("standard", default="standard"))
        assert org.settings["email_footers"]["default_key"] == "standard"
        event = email_templates.log_audit_event.await_args.kwargs
        assert event["event_data"]["footer_keys_after"] == ["standard"]


class TestTwoPeopleEditingAtOnce:
    """MSG2-25: the library saves whole, so a save names what it started from."""

    async def test_the_second_save_is_refused_and_changes_nothing(self):
        org = SimpleNamespace(settings={})
        opened = email_footers.library_version(email_footers.read_library(org))
        first = _library("standard", default="standard")
        second = _library("formal", default="formal")

        await _save_from(org, first.model_copy(update={"version": opened}))
        with pytest.raises(HTTPException) as refused:
            await _save_from(org, second.model_copy(update={"version": opened}))

        assert refused.value.status_code == 409
        assert org.settings["email_footers"]["default_key"] == "standard"

    async def test_the_version_is_not_stored_with_the_library(self):
        org = SimpleNamespace(settings={})
        await _save(org, _library("standard", default="standard"))
        assert set(org.settings["email_footers"]) == {"default_key", "footers"}

    def test_the_version_ignores_key_order_and_follows_content(self):
        """MySQL returns a JSON object's keys in its own order."""
        library = email_footers.default_library()
        reordered = {
            "footers": [
                dict(reversed(list(footer.items()))) for footer in library["footers"]
            ],
            "default_key": library["default_key"],
        }
        assert email_footers.library_version(
            reordered
        ) == email_footers.library_version(library)

        library["footers"][0]["lines"] = ["Changed."]
        assert email_footers.library_version(
            reordered
        ) != email_footers.library_version(library)
