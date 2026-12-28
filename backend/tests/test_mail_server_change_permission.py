"""Who may change the server or account that sends the department's email.

Password-reset and ballot links travel through it, so an officer who could
point it at a server of their own could collect the IT Manager's reset link
and take over that account (security review ADV3-2). Owner decision,
2026-12-27: only the IT Manager may change it; the Chief and President keep
the sender name and the on/off switch.
"""

from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from fastapi import HTTPException

from app.api.v1.endpoints import organizations as endpoint
from app.core.permissions import DEFAULT_POSITIONS
from app.schemas.organization import EmailServiceSettings, OrganizationSettingsUpdate
from app.services.organization_service import OrganizationService
from app.utils.email_providers import REDACTED_SECRET

pytestmark = pytest.mark.unit

PERMISSION = "system.manage_mail_server"


def _section(**overrides) -> dict:
    return {
        "enabled": True,
        "platform": "selfhosted",
        "smtp_host": "mail.dept.example",
        "smtp_port": 587,
        "smtp_user": "fd",
        "smtp_password": REDACTED_SECRET,
        "smtp_encryption": "tls",
        "from_email": "fd@dept.example",
        "from_name": "Dept",
        **overrides,
    }


def _org(**overrides) -> SimpleNamespace:
    return SimpleNamespace(
        settings={"email_service": _section(smtp_password="enc:saved", **overrides)}
    )


async def _save(org, section, *, allowed: bool = False):
    db = MagicMock()
    db.commit = AsyncMock()
    db.refresh = AsyncMock()
    service = OrganizationService(db)
    with (
        patch.object(service, "get_organization", AsyncMock(return_value=org)),
        patch.object(
            service, "get_organization_settings", AsyncMock(return_value=None)
        ),
    ):
        await service.update_organization_settings(
            "org-id", {"email_service": section}, may_change_mail_account=allowed
        )
    return org.settings["email_service"]


class TestTheServerIsTheITManagers:
    @pytest.mark.parametrize(
        "change",
        [
            {"smtp_host": "evil.example", "smtp_password": "x"},
            {"smtp_port": 2525, "smtp_password": "x"},
            {"smtp_user": "me", "smtp_password": "x"},
            {"from_email": "me@evil.example"},
            {"platform": "gmail", "google_app_password": "abcdefghijklmnop"},
            # Saved while email is off, it would take effect when switched on.
            {"enabled": False, "smtp_host": "evil.example"},
        ],
    )
    async def test_an_officer_cannot_change_it(self, change):
        org = _org()

        with pytest.raises(PermissionError, match="IT Manager"):
            await _save(org, _section(**change))

        assert org.settings["email_service"]["smtp_host"] == "mail.dept.example"

    async def test_an_officer_cannot_clear_it(self):
        org = _org()

        with pytest.raises(PermissionError, match="IT Manager"):
            await _save(org, None)

        assert org.settings["email_service"]["smtp_host"] == "mail.dept.example"

    async def test_an_officer_can_save_a_new_password_for_the_same_account(self):
        stored = await _save(_org(), _section(smtp_password="rotated"))

        assert stored["smtp_password"] not in (None, "enc:saved")

    async def test_a_partial_save_naming_only_the_host_is_refused_too(self):
        with pytest.raises(PermissionError):
            await _save(_org(), {"smtp_host": "evil.example"})

    async def test_an_officer_keeps_the_name_and_the_switch(self):
        stored = await _save(_org(), _section(from_name="New Name", enabled=False))

        assert stored["from_name"] == "New Name"
        assert stored["enabled"] is False
        assert stored["smtp_password"] == "enc:saved"

    async def test_the_it_manager_can_change_it(self):
        stored = await _save(
            _org(),
            _section(smtp_host="new.dept.example", smtp_password="x"),
            allowed=True,
        )

        assert stored["smtp_host"] == "new.dept.example"

    def test_no_default_position_holds_it_except_through_the_wildcard(self):
        holders = {
            slug
            for slug, position in DEFAULT_POSITIONS.items()
            if {PERMISSION, "system.*"} & set(position.get("permissions", []))
        }

        assert holders == set()
        assert "*" in DEFAULT_POSITIONS["it_manager"]["permissions"]


class TestBothRoutesAskForThePermission:
    @pytest.mark.parametrize("route", ["email", "full"])
    @pytest.mark.parametrize("held", [True, False])
    async def test_the_callers_permission_is_passed_through(self, route, held):
        update = AsyncMock(side_effect=PermissionError("stop here"))
        user = SimpleNamespace(id="u1", username="chief", organization_id="org-1")
        if route == "email":
            call = endpoint.update_email_settings(
                email_settings=EmailServiceSettings(**_section()),
                db=AsyncMock(),
                current_user=user,
                authorization=None,
                access_token="t",
            )
        else:
            call = endpoint.update_organization_settings(
                settings_update=OrganizationSettingsUpdate(
                    email_service=EmailServiceSettings(**_section())
                ),
                request=MagicMock(),
                db=AsyncMock(),
                current_user=user,
                access_token="t",
            )
        with (
            patch.object(
                endpoint,
                "OrganizationService",
                return_value=MagicMock(update_organization_settings=update),
            ),
            patch.object(
                endpoint,
                "user_has_permission",
                side_effect=lambda _user, perm: held and perm == PERMISSION,
            ),
            pytest.raises(HTTPException, match="stop here") as refused,
        ):
            await call

        assert refused.value.status_code == 403
        assert update.call_args.kwargs["may_change_mail_account"] is held
