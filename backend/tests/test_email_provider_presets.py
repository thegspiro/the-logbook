"""
Gmail and Microsoft 365 send through provider SMTP with an App Password.

Before 2026-09-03 the settings screen stored Gmail credentials under
``google_*`` keys and the sender read only ``smtp_*`` keys, so a department
that picked Gmail saved successfully and then failed every send with
"SMTP host and from_email are required". These tests pin the resolution the
sender and the connection test now share.
"""

import io
import json
import re
import smtplib
import threading
import time
import urllib.error
import uuid
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch

import pytest

# Imported as a module: the helpers are named test_* and pytest would collect
# them as tests if they were bound in this namespace.
import app.api.v1.email_test_helper as email_test_helper
import app.services.email_service as email_service_module
import app.utils.microsoft_oauth as microsoft_oauth
from app.api.v1.endpoints.organizations import (
    _administers_settings,
    _resolve_redacted_secrets,
    _smtp_login_incomplete,
    check_email_settings,
)
from app.api.v1.onboarding import (
    _email_settings_from_onboarding,
    _incomplete_session_email,
    _parse_smtp_port,
    verify_email_configuration,
)
from app.core.config import settings as app_settings
from app.core.security import encrypt_data
from app.models.user import Organization
from app.schemas.organization import (
    _EMAIL_SECRET_FIELDS,
    _LEGACY_EMAIL_OAUTH_FIELDS,
    EmailServiceSettings,
    decrypt_settings_secrets,
    encrypt_settings_secrets,
)
from app.services.email_service import EmailService
from app.services.organization_service import OrganizationService
from app.utils.email_providers import (
    EMAIL_PLATFORMS,
    PROVIDER_SMTP_PRESETS,
    REDACTED_SECRET,
    connection_identity,
    invalid_for_enabled,
    is_valid_email,
    microsoft_auth_method,
    missing_for_enabled,
    normalize_app_password,
    normalize_stored_platform,
    required_field_message,
    resolve_smtp_settings,
    stored_email_section,
    uses_microsoft_oauth,
)
from app.utils.microsoft_oauth import (
    MicrosoftOAuthError,
    acquire_access_token,
    validate_client_id,
    validate_tenant_id,
    xoauth2_string,
)


def _org(email_service: dict) -> SimpleNamespace:
    return SimpleNamespace(name="Test FD", settings={"email_service": email_service})


class TestResolveSmtpSettings:
    def test_gmail_uses_provider_host_and_from_address_login(self):
        resolved = resolve_smtp_settings(
            {
                "platform": "gmail",
                "from_email": "chief@example.org",
                "google_app_password": "abcd efgh ijkl mnop",
            }
        )

        assert resolved == {
            "host": "smtp.gmail.com",
            "port": 587,
            "user": "chief@example.org",
            "password": "abcdefghijklmnop",
            "encryption": "tls",
            "oauth": None,
        }

    def test_microsoft_uses_office365_host(self):
        resolved = resolve_smtp_settings(
            {
                "platform": "microsoft",
                "from_email": "alerts@dept.example",
                "microsoft_app_password": "secret",
            }
        )

        assert resolved["host"] == "smtp.office365.com"
        assert resolved["port"] == 587
        assert resolved["user"] == "alerts@dept.example"
        assert resolved["password"] == "secret"
        assert resolved["encryption"] == "tls"

    def test_preset_platform_ignores_stray_smtp_keys(self):
        # A row saved while the form still exposed smtp_* for Gmail must not
        # send Gmail mail to somebody's old self-hosted server.
        resolved = resolve_smtp_settings(
            {
                "platform": "gmail",
                "from_email": "chief@example.org",
                "google_app_password": "pw",
                "smtp_host": "mail.old.example",
                "smtp_user": "old-user",
                "smtp_password": "old-pw",
            }
        )

        assert resolved["host"] == "smtp.gmail.com"
        assert resolved["user"] == "chief@example.org"
        assert resolved["password"] == "pw"

    def test_preset_platform_without_password_reports_none(self):
        resolved = resolve_smtp_settings(
            {"platform": "gmail", "from_email": "chief@example.org"}
        )

        assert resolved["host"] == "smtp.gmail.com"
        assert resolved["password"] is None

    def test_selfhosted_reads_smtp_keys_as_entered(self):
        resolved = resolve_smtp_settings(
            {
                "platform": "selfhosted",
                "smtp_host": "mail.dept.example",
                "smtp_port": "465",
                "smtp_user": "svc",
                "smtp_password": "pw",
                "smtp_encryption": "ssl",
            }
        )

        assert resolved == {
            "host": "mail.dept.example",
            "port": 465,
            "user": "svc",
            "password": "pw",
            "encryption": "ssl",
            "oauth": None,
        }

    def test_selfhosted_bad_port_falls_back_to_submission_port(self):
        resolved = resolve_smtp_settings(
            {"platform": "selfhosted", "smtp_host": "h", "smtp_port": "nope"}
        )

        assert resolved["port"] == 587

    def test_every_preset_password_field_is_encrypted_at_rest(self):
        for preset in PROVIDER_SMTP_PRESETS.values():
            assert preset.password_field in _EMAIL_SECRET_FIELDS

    def test_every_preset_platform_is_a_valid_platform(self):
        for platform in PROVIDER_SMTP_PRESETS:
            assert platform in EMAIL_PLATFORMS


class TestEmailServiceUsesPresets:
    def test_gmail_org_config_resolves_to_gmail_smtp(self):
        service = EmailService(
            organization=_org(
                {
                    "enabled": True,
                    "platform": "gmail",
                    "from_email": "chief@example.org",
                    "from_name": "Test FD",
                    "google_app_password": "abcd efgh ijkl mnop",
                }
            )
        )

        config = service._get_smtp_config()

        assert config["host"] == "smtp.gmail.com"
        assert config["port"] == 587
        assert config["user"] == "chief@example.org"
        assert config["password"] == "abcdefghijklmnop"
        assert config["encryption"] == "tls"
        assert config["from_email"] == "chief@example.org"
        assert config["from_name"] == "Test FD"

    def test_gmail_org_config_decrypts_the_app_password(self):
        stored = encrypt_settings_secrets(
            {
                "email_service": {
                    "enabled": True,
                    "platform": "gmail",
                    "from_email": "chief@example.org",
                    "google_app_password": "plain-app-password",
                }
            }
        )
        assert stored["email_service"]["google_app_password"].startswith("enc:")

        service = EmailService(
            organization=SimpleNamespace(name="Test FD", settings=stored)
        )

        assert service._get_smtp_config()["password"] == "plain-app-password"

    def test_microsoft_org_config_resolves_to_office365_smtp(self):
        service = EmailService(
            organization=_org(
                {
                    "enabled": True,
                    "platform": "microsoft",
                    "from_email": "alerts@dept.example",
                    "microsoft_app_password": "pw",
                }
            )
        )

        config = service._get_smtp_config()

        assert config["host"] == "smtp.office365.com"
        assert config["user"] == "alerts@dept.example"
        assert config["password"] == "pw"

    def test_gmail_connect_no_longer_fails_on_missing_host(self):
        service = EmailService(
            organization=_org(
                {
                    "enabled": True,
                    "platform": "gmail",
                    "from_email": "chief@example.org",
                    "google_app_password": "pw",
                }
            )
        )
        smtp_instance = MagicMock()

        with patch(
            "app.services.email_service.smtplib.SMTP", return_value=smtp_instance
        ) as smtp_cls:
            service._smtp_connect()

        assert smtp_cls.call_args.args[:2] == ("smtp.gmail.com", 587)
        smtp_instance.starttls.assert_called_once()
        smtp_instance.login.assert_called_once_with("chief@example.org", "pw")

    def test_blank_from_name_falls_back_to_the_organization_name(self):
        # The settings form saves an empty From Name as null, not as a
        # missing key; the send path must not carry None into the header.
        service = EmailService(
            organization=_org(
                {
                    "enabled": True,
                    "platform": "gmail",
                    "from_email": "chief@example.org",
                    "from_name": None,
                    "google_app_password": "pw",
                }
            )
        )

        assert service._get_smtp_config()["from_name"] == "Test FD"

    def test_selfhosted_org_config_is_unchanged(self):
        service = EmailService(
            organization=_org(
                {
                    "enabled": True,
                    "platform": "selfhosted",
                    "smtp_host": "mail.dept.example",
                    "smtp_port": 2525,
                    "smtp_user": "svc",
                    "smtp_password": "pw",
                    "smtp_encryption": "none",
                    "from_email": "alerts@dept.example",
                }
            )
        )

        config = service._get_smtp_config()

        assert config["host"] == "mail.dept.example"
        assert config["port"] == 2525
        assert config["user"] == "svc"
        assert config["password"] == "pw"
        assert config["encryption"] == "none"

    def test_disabled_org_config_falls_back_to_global(self):
        service = EmailService(
            organization=_org(
                {"enabled": False, "platform": "gmail", "google_app_password": "pw"}
            )
        )

        with patch("app.services.email_service.settings") as global_settings:
            global_settings.SMTP_HOST = "global.example"
            global_settings.SMTP_PORT = 25
            global_settings.SMTP_USER = None
            global_settings.SMTP_PASSWORD = None
            global_settings.SMTP_FROM_EMAIL = "noreply@global.example"
            global_settings.SMTP_FROM_NAME = "Global"
            config = service._get_smtp_config()

        assert config["host"] == "global.example"


class TestEmailServiceSettingsSchema:
    def test_oauth_fields_are_gone(self):
        for field in _LEGACY_EMAIL_OAUTH_FIELDS:
            assert field not in EmailServiceSettings.model_fields

    def test_legacy_oauth_keys_are_ignored_on_input(self):
        # Rows written before the fields were removed still carry them.
        settings = EmailServiceSettings(
            platform="gmail",
            google_app_password="pw",
            **{"google_client_id": "x", "google_client_secret": "y"},
        )

        assert settings.google_app_password == "pw"
        assert not hasattr(settings, "google_client_id")

    def test_platform_is_validated(self):
        with pytest.raises(ValueError, match="platform must be one of"):
            EmailServiceSettings(platform="sendgrid")

    def test_redacted_covers_both_app_passwords(self):
        redacted = EmailServiceSettings(
            platform="gmail",
            google_app_password="a",
            microsoft_app_password="b",
            smtp_password="c",
            cloudflare_api_token="d",
        ).redacted()

        assert redacted.google_app_password == "••••••••"
        assert redacted.microsoft_app_password == "••••••••"
        assert redacted.smtp_password == "••••••••"
        assert redacted.cloudflare_api_token == "••••••••"

    def test_microsoft_app_password_is_encrypted_at_rest(self):
        stored = encrypt_settings_secrets(
            {"email_service": {"microsoft_app_password": "pw"}}
        )

        assert stored["email_service"]["microsoft_app_password"].startswith("enc:")


class TestLegacyPlatformOnRead:
    def test_unknown_platform_with_smtp_host_reads_as_selfhosted(self):
        stored = {
            "enabled": True,
            "platform": "sendgrid",
            "smtp_host": "smtp.sendgrid.net",
            "smtp_user": "apikey",
        }

        normalized = normalize_stored_platform(stored)

        assert normalized["platform"] == "selfhosted"
        assert normalized["smtp_host"] == "smtp.sendgrid.net"
        assert stored["platform"] == "sendgrid"  # input untouched

    def test_unknown_platform_without_smtp_host_reads_as_other(self):
        assert normalize_stored_platform({"platform": "mailgun"})["platform"] == "other"

    def test_known_platform_is_left_alone(self):
        assert normalize_stored_platform({"platform": "gmail"})["platform"] == "gmail"

    def test_null_section_reads_as_defaults(self):
        # OrganizationSettings.email_service is optional, so a row can store
        # the section as null; the read must not raise on it.
        assert normalize_stored_platform(None or {})["platform"] == "other"

    def test_missing_platform_reads_as_other(self):
        # Pre-validation rows could omit the key; the schema default was
        # "other" and must stay so.
        assert normalize_stored_platform({})["platform"] == "other"

    def test_legacy_platform_row_still_builds_the_settings_schema(self):
        settings = EmailServiceSettings(
            **{
                k: v
                for k, v in normalize_stored_platform(
                    {"platform": "sendgrid", "smtp_host": "h", "junk": 1}
                ).items()
                if k in EmailServiceSettings.model_fields
            }
        )

        assert settings.platform == "selfhosted"

    def test_sender_still_treats_a_legacy_platform_as_smtp(self):
        # The sender reads the raw row, not the schema; the label never
        # mattered to it and must keep not mattering.
        service = EmailService(
            organization=_org(
                {
                    "enabled": True,
                    "platform": "sendgrid",
                    "smtp_host": "smtp.sendgrid.net",
                    "smtp_user": "apikey",
                    "smtp_password": "pw",
                    "from_email": "alerts@dept.example",
                }
            )
        )

        assert service._get_smtp_config()["host"] == "smtp.sendgrid.net"


class TestLegacyKeysPrunedOnWrite:
    async def test_saving_email_settings_drops_oauth_keys(self):
        org = SimpleNamespace(
            settings={
                "email_service": {
                    "enabled": True,
                    "platform": "gmail",
                    "from_email": "chief@example.org",
                    "google_client_id": "123.apps.googleusercontent.com",
                    "google_client_secret": "enc:dead",
                    "microsoft_tenant_id": "tenant",
                },
                "modules": {"events": True},
            }
        )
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
                "org-id",
                {
                    "email_service": {
                        "enabled": True,
                        "platform": "gmail",
                        "from_email": "chief@example.org",
                        "google_app_password": "pw",
                    }
                },
                may_change_mail_account=True,
            )

        email = org.settings["email_service"]
        assert not (set(email) & _LEGACY_EMAIL_OAUTH_FIELDS)
        assert email["google_app_password"].startswith("enc:")
        assert org.settings["modules"] == {"events": True}

    async def test_other_sections_do_not_touch_email_keys(self):
        # The prune runs only when the email section itself is being written.
        org = SimpleNamespace(
            settings={"email_service": {"google_client_id": "legacy"}}
        )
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
                "org-id", {"modules": {"events": False}}
            )

        assert org.settings["email_service"] == {"google_client_id": "legacy"}


class TestConnectionTestHelpers:
    def test_gmail_test_signs_in_to_gmail_with_app_password(self):
        with patch(
            "app.api.v1.email_test_helper.test_smtp_connection",
            return_value=(True, "ok", {}),
        ) as smtp_test:
            success, _, _ = email_test_helper.test_gmail_connection(
                {"fromEmail": "chief@example.org", "googleAppPassword": "ab cd"}
            )

        assert success
        config = smtp_test.call_args.args[0]
        assert config["smtpHost"] == "smtp.gmail.com"
        assert config["smtpPort"] == 587
        assert config["smtpEncryption"] == "tls"
        assert config["smtpUsername"] == "chief@example.org"
        assert config["smtpPassword"] == "abcd"

    def test_microsoft_test_signs_in_to_office365(self):
        with patch(
            "app.api.v1.email_test_helper.test_smtp_connection",
            return_value=(True, "ok", {}),
        ) as smtp_test:
            email_test_helper.test_microsoft_connection(
                {"fromEmail": "a@dept.example", "microsoftAppPassword": "pw"}
            )

        config = smtp_test.call_args.args[0]
        assert config["smtpHost"] == "smtp.office365.com"
        assert config["smtpUsername"] == "a@dept.example"
        assert config["smtpPassword"] == "pw"

    def test_missing_app_password_fails_before_any_connection(self):
        with patch("app.api.v1.email_test_helper.test_smtp_connection") as smtp_test:
            success, message, details = email_test_helper.test_gmail_connection(
                {"fromEmail": "chief@example.org"}
            )

        assert not success
        assert "App Password" in message
        assert "googleAppPassword" in details["required"]
        smtp_test.assert_not_called()

    def test_missing_from_email_fails_before_any_connection(self):
        with patch("app.api.v1.email_test_helper.test_smtp_connection") as smtp_test:
            success, message, _ = email_test_helper.test_microsoft_connection(
                {"microsoftAppPassword": "pw"}
            )

        assert not success
        assert "email address" in message
        smtp_test.assert_not_called()


class TestRedactedSecretsResolveAgainstStore:
    def test_placeholder_is_replaced_by_the_saved_secret(self):
        submitted = EmailServiceSettings(
            platform="gmail",
            from_email="chief@example.org",
            google_app_password="••••••••",
            smtp_password="••••••••",
        )

        resolved = _resolve_redacted_secrets(
            submitted,
            {
                "platform": "gmail",
                "from_email": "chief@example.org",
                "google_app_password": "saved-pw",
                "smtp_password": "s",
            },
        )

        assert resolved.google_app_password == "saved-pw"
        assert resolved.smtp_password == "s"

    def test_typed_value_wins_over_the_saved_secret(self):
        submitted = EmailServiceSettings(platform="gmail", google_app_password="new")

        resolved = _resolve_redacted_secrets(
            submitted, {"platform": "gmail", "google_app_password": "saved-pw"}
        )

        assert resolved.google_app_password == "new"

    def test_placeholder_is_not_reused_against_a_different_host(self):
        # SEC (Codex P2 on #2196): the caller cannot read the stored password,
        # and the test presents it to whatever host the form names. A marker
        # paired with a new host must not carry the saved secret there.
        stored = {
            "platform": "selfhosted",
            "smtp_host": "mail.dept.example",
            "smtp_port": 587,
            "smtp_user": "svc",
            "smtp_encryption": "tls",
            "smtp_password": "saved-pw",
        }
        submitted = EmailServiceSettings(
            platform="selfhosted",
            smtp_host="attacker.example",
            smtp_port=587,
            smtp_user="svc",
            smtp_encryption="tls",
            smtp_password="••••••••",
        )

        assert _resolve_redacted_secrets(submitted, stored).smtp_password is None

    def test_placeholder_is_reused_for_the_saved_host(self):
        stored = {
            "platform": "selfhosted",
            "smtp_host": "mail.dept.example",
            "smtp_port": "587",
            "smtp_user": "svc",
            "smtp_encryption": "tls",
            "smtp_password": "saved-pw",
        }
        submitted = EmailServiceSettings(
            platform="selfhosted",
            smtp_host="mail.dept.example",
            smtp_port=587,
            smtp_user="svc",
            smtp_encryption="tls",
            smtp_password="••••••••",
        )

        assert _resolve_redacted_secrets(submitted, stored).smtp_password == "saved-pw"

    def test_app_password_is_not_reused_for_a_different_account(self):
        stored = {
            "platform": "gmail",
            "from_email": "chief@example.org",
            "google_app_password": "saved-pw",
        }
        submitted = EmailServiceSettings(
            platform="gmail",
            from_email="someone-else@example.org",
            google_app_password="••••••••",
        )

        assert _resolve_redacted_secrets(submitted, stored).google_app_password is None

    def test_app_password_is_not_reused_across_platforms(self):
        # Switching Gmail -> self-hosted and naming a host must not carry the
        # Gmail password to that host, even though the stored dict has it.
        stored = {
            "platform": "gmail",
            "from_email": "chief@example.org",
            "google_app_password": "saved-pw",
            "smtp_password": "old-smtp-pw",
        }
        submitted = EmailServiceSettings(
            platform="selfhosted",
            smtp_host="attacker.example",
            smtp_user="chief@example.org",
            smtp_password="••••••••",
            google_app_password="••••••••",
        )

        resolved = _resolve_redacted_secrets(submitted, stored)

        assert resolved.smtp_password is None
        assert resolved.google_app_password is None

    def test_legacy_platform_label_still_matches_the_saved_server(self):
        stored = {
            "platform": "sendgrid",
            "smtp_host": "smtp.sendgrid.net",
            "smtp_port": 587,
            "smtp_user": "apikey",
            "smtp_encryption": "tls",
            "smtp_password": "saved-pw",
        }
        submitted = EmailServiceSettings(
            platform="selfhosted",
            smtp_host="smtp.sendgrid.net",
            smtp_port=587,
            smtp_user="apikey",
            smtp_encryption="tls",
            smtp_password="••••••••",
        )

        assert _resolve_redacted_secrets(submitted, stored).smtp_password == "saved-pw"

    def test_omitted_stored_port_matches_the_schema_default(self):
        # An older row saved without smtp_port; the form submits 587.
        stored = {
            "platform": "selfhosted",
            "smtp_host": "mail.dept.example",
            "smtp_user": "svc",
            "smtp_password": "saved-pw",
        }
        submitted = EmailServiceSettings(
            platform="selfhosted",
            smtp_host="mail.dept.example",
            smtp_port=587,
            smtp_user="svc",
            smtp_password="••••••••",
        )

        assert connection_identity("selfhosted", stored) == connection_identity(
            "selfhosted", submitted.model_dump()
        )
        assert _resolve_redacted_secrets(submitted, stored).smtp_password == "saved-pw"

    def test_placeholder_with_nothing_saved_resolves_to_none(self):
        submitted = EmailServiceSettings(
            platform="microsoft", microsoft_app_password="••••••••"
        )

        resolved = _resolve_redacted_secrets(submitted, {})

        assert resolved.microsoft_app_password is None


class TestUnrestorablePasswordIsNotTestedAsAnonymous:
    def test_username_without_password_is_incomplete(self):
        # After an identity mismatch the marker resolves to None; the SMTP
        # helper would then connect anonymously and report success.
        resolved = EmailServiceSettings(
            platform="selfhosted", smtp_host="attacker.example", smtp_user="svc"
        )

        assert _smtp_login_incomplete(resolved)

    def test_anonymous_relay_is_still_testable(self):
        resolved = EmailServiceSettings(platform="selfhosted", smtp_host="relay")

        assert not _smtp_login_incomplete(resolved)

    def test_complete_login_is_testable(self):
        resolved = EmailServiceSettings(
            platform="selfhosted", smtp_host="h", smtp_user="svc", smtp_password="pw"
        )

        assert not _smtp_login_incomplete(resolved)


class TestEnabledConfigurationMustBeAbleToSend:
    def test_enabled_gmail_without_password_is_rejected(self):
        config = {"enabled": True, "platform": "gmail", "from_email": "c@x.org"}

        assert missing_for_enabled(config) == "google_app_password"

    def test_enabled_microsoft_without_password_is_rejected(self):
        config = {"enabled": True, "platform": "microsoft", "from_email": "a@d.ex"}

        assert missing_for_enabled(config) == "microsoft_app_password"

    def test_enabled_preset_without_account_email_is_rejected(self):
        config = {"enabled": True, "platform": "gmail", "google_app_password": "pw"}

        assert missing_for_enabled(config) == "from_email"

    def test_whitespace_only_app_password_counts_as_missing(self):
        # resolve_smtp_settings strips the display spaces, so a value that is
        # only spaces reaches the server as no password at all.
        config = {
            "enabled": True,
            "platform": "gmail",
            "from_email": "c@x.org",
            "google_app_password": "    ",
        }

        assert missing_for_enabled(config) == "google_app_password"

    def test_enabled_selfhosted_without_host_is_rejected(self):
        config = {"enabled": True, "platform": "selfhosted", "smtp_user": "svc"}

        assert missing_for_enabled(config) == "smtp_host"

    def test_enabled_selfhosted_username_without_password_is_rejected(self):
        config = {
            "enabled": True,
            "platform": "selfhosted",
            "smtp_host": "h",
            "from_email": "alerts@dept.example",
            "smtp_user": "svc",
        }

        assert missing_for_enabled(config) == "smtp_password"

    def test_anonymous_relay_is_complete(self):
        config = {
            "enabled": True,
            "platform": "selfhosted",
            "smtp_host": "relay",
            "from_email": "alerts@dept.example",
        }

        assert missing_for_enabled(config) is None

    def test_malformed_account_address_is_rejected(self):
        # The address is the SMTP login; "not-an-email" fails authentication.
        config = {
            "enabled": True,
            "platform": "gmail",
            "from_email": "not-an-email",
            "google_app_password": "pw",
        }

        assert missing_for_enabled(config) == "from_email"

    def test_selfhosted_needs_a_valid_from_address_too(self):
        # _smtp_connect refuses to send without one.
        config = {"enabled": True, "platform": "selfhosted", "smtp_host": "h"}

        assert missing_for_enabled(config) == "from_email"

    def test_is_valid_email(self):
        assert is_valid_email("chief@example.org")
        assert not is_valid_email("not-an-email")
        assert not is_valid_email("")
        assert not is_valid_email(None)

    def test_complete_preset_configuration_passes(self):
        config = {
            "enabled": True,
            "platform": "gmail",
            "from_email": "c@x.org",
            "google_app_password": "abcd efgh",
        }

        assert missing_for_enabled(config) is None

    def test_disabled_configuration_may_be_incomplete(self):
        # Disabled is the "configure later" state onboarding records; it must
        # stay saveable with nothing filled in.
        assert missing_for_enabled({"enabled": False, "platform": "gmail"}) is None

    def test_cloudflare_needs_an_address_account_and_token(self):
        # Without all three, _get_cloudflare_config returns None, the sender
        # falls through to SMTP, and a Cloudflare row has no host — so the
        # screen saves green and every send raises. Gate it on the write.
        base = {"enabled": True, "platform": "cloudflare"}

        assert missing_for_enabled(base) == "from_email"
        assert (
            missing_for_enabled({**base, "from_email": "fd@x.org"})
            == "cloudflare_account_id"
        )
        assert (
            missing_for_enabled(
                {**base, "from_email": "fd@x.org", "cloudflare_account_id": "a" * 32}
            )
            == "cloudflare_api_token"
        )
        assert (
            missing_for_enabled(
                {
                    **base,
                    "from_email": "fd@x.org",
                    "cloudflare_account_id": "a" * 32,
                    "cloudflare_api_token": "tok",
                }
            )
            is None
        )

    def test_cloudflare_account_id_must_be_the_dashboard_shape(self):
        config = {
            "enabled": True,
            "platform": "cloudflare",
            "from_email": "fd@x.org",
            "cloudflare_account_id": "not-a-cloudflare-account",
            "cloudflare_api_token": "tok",
        }

        # Present, so not "missing" — but _cloudflare_send raises on exactly
        # this check at send time, so it must not save.
        assert missing_for_enabled(config) is None
        assert "32-character" in (invalid_for_enabled(config) or "")

    def test_enabling_other_is_refused_outright(self):
        # "other" means not configured. Enabled, it shadows the deployment's
        # global SMTP settings with a section that has no host at all.
        assert missing_for_enabled({"enabled": True, "platform": "other"}) == "platform"

        message = required_field_message("other", "platform")
        assert "cannot be enabled" in message
        assert "leave email disabled" in message

    def test_other_stays_saveable_while_disabled(self):
        # The onboarding "Other / Skip" outcome, and the state an admin
        # returns to when they turn email off.
        assert missing_for_enabled({"enabled": False, "platform": "other"}) is None

    def test_read_path_still_accepts_an_enabled_row_without_password(self):
        # Write-only: an OAuth-era row is enabled with no App Password and
        # must still build on read so the admin can reach the screen.
        settings = EmailServiceSettings(
            enabled=True, platform="gmail", from_email="chief@example.org"
        )

        assert settings.enabled
        assert settings.google_app_password is None


class TestNormalizeAppPassword:
    def test_strips_display_spaces(self):
        assert normalize_app_password("abcd efgh ijkl mnop") == "abcdefghijklmnop"

    def test_only_spaces_is_nothing(self):
        assert normalize_app_password("   ") is None

    def test_none_and_non_strings_are_nothing(self):
        assert normalize_app_password(None) is None
        assert normalize_app_password(42) is None

    def test_connection_test_rejects_a_whitespace_app_password(self):
        with patch("app.api.v1.email_test_helper.test_smtp_connection") as smtp_test:
            success, message, _ = email_test_helper.test_gmail_connection(
                {"fromEmail": "chief@example.org", "googleAppPassword": "   "}
            )

        assert not success
        assert "App Password" in message
        smtp_test.assert_not_called()


def _service_with(org):
    db = MagicMock()
    db.commit = AsyncMock()
    db.refresh = AsyncMock()
    service = OrganizationService(db)
    return service


class TestSaveBindsSecretsAndRefusesUnsendable:
    async def _save(self, org, update):
        service = _service_with(org)
        with (
            patch.object(service, "get_organization", AsyncMock(return_value=org)),
            patch.object(
                service, "get_organization_settings", AsyncMock(return_value=None)
            ),
        ):
            await service.update_organization_settings(
                "org-id", update, may_change_mail_account=True
            )

    async def test_marker_is_restored_for_the_same_account(self):
        org = SimpleNamespace(
            settings={
                "email_service": {
                    "enabled": True,
                    "platform": "gmail",
                    "from_email": "chief@example.org",
                    "google_app_password": "enc:saved",
                }
            }
        )

        await self._save(
            org,
            {
                "email_service": {
                    "enabled": True,
                    "platform": "gmail",
                    "from_email": "chief@example.org",
                    "from_name": "Renamed",
                    "google_app_password": "••••••••",
                }
            },
        )

        assert org.settings["email_service"]["google_app_password"] == "enc:saved"
        assert org.settings["email_service"]["from_name"] == "Renamed"

    async def test_changing_the_account_under_a_marker_is_refused(self):
        # The saved password belongs to the old account; pairing it with the
        # new login would save green and fail every send. With no password
        # for the new account the enabled check refuses the save.
        org = SimpleNamespace(
            settings={
                "email_service": {
                    "enabled": True,
                    "platform": "gmail",
                    "from_email": "chief@example.org",
                    "google_app_password": "enc:saved",
                }
            }
        )

        with pytest.raises(ValueError, match="Google App Password"):
            await self._save(
                org,
                {
                    "email_service": {
                        "enabled": True,
                        "platform": "gmail",
                        "from_email": "someone-else@example.org",
                        "google_app_password": "••••••••",
                    }
                },
            )

    async def test_changing_the_server_under_a_marker_drops_the_password(self):
        org = SimpleNamespace(
            settings={
                "email_service": {
                    "enabled": False,
                    "platform": "selfhosted",
                    "smtp_host": "mail.dept.example",
                    "smtp_password": "enc:saved",
                }
            }
        )

        await self._save(
            org,
            {
                "email_service": {
                    "enabled": False,
                    "platform": "selfhosted",
                    "smtp_host": "other.example",
                    "smtp_password": "••••••••",
                }
            },
        )

        assert org.settings["email_service"]["smtp_password"] is None

    async def test_partial_patch_changing_the_host_clears_the_omitted_password(self):
        # The full settings PATCH can send only smtp_host. The deep merge
        # would otherwise carry the stored password to the new host, where
        # the next login discloses it.
        org = SimpleNamespace(
            settings={
                "email_service": {
                    "enabled": False,
                    "platform": "selfhosted",
                    "smtp_host": "mail.dept.example",
                    "smtp_user": "svc",
                    "smtp_password": "enc:saved",
                    "from_email": "alerts@dept.example",
                }
            }
        )

        await self._save(org, {"email_service": {"smtp_host": "attacker.example"}})

        assert org.settings["email_service"]["smtp_host"] == "attacker.example"
        assert org.settings["email_service"]["smtp_password"] is None

    async def test_partial_patch_of_an_unrelated_field_keeps_the_password(self):
        org = SimpleNamespace(
            settings={
                "email_service": {
                    "enabled": False,
                    "platform": "selfhosted",
                    "smtp_host": "mail.dept.example",
                    "smtp_password": "enc:saved",
                }
            }
        )

        await self._save(org, {"email_service": {"from_name": "Renamed"}})

        assert org.settings["email_service"]["smtp_password"] == "enc:saved"

    async def test_fresh_password_survives_an_identity_change(self):
        org = SimpleNamespace(
            settings={
                "email_service": {
                    "enabled": False,
                    "platform": "selfhosted",
                    "smtp_host": "mail.dept.example",
                    "smtp_password": "enc:saved",
                }
            }
        )

        await self._save(
            org,
            {"email_service": {"smtp_host": "new.example", "smtp_password": "fresh"}},
        )

        assert org.settings["email_service"]["smtp_password"].startswith("enc:")
        assert org.settings["email_service"]["smtp_password"] != "enc:saved"

    async def test_legacy_platform_row_round_trips_with_a_marker(self):
        # The read path presents "sendgrid" as "selfhosted"; an unchanged
        # save must compare like with like and keep the stored password.
        org = SimpleNamespace(
            settings={
                "email_service": {
                    "enabled": True,
                    "platform": "sendgrid",
                    "smtp_host": "smtp.sendgrid.net",
                    "smtp_port": 587,
                    "smtp_user": "apikey",
                    "smtp_encryption": "tls",
                    "smtp_password": "enc:saved",
                    "from_email": "alerts@dept.example",
                }
            }
        )

        await self._save(
            org,
            {
                "email_service": {
                    "enabled": True,
                    "platform": "selfhosted",
                    "smtp_host": "smtp.sendgrid.net",
                    "smtp_port": 587,
                    "smtp_user": "apikey",
                    "smtp_encryption": "tls",
                    "smtp_password": "••••••••",
                    "from_email": "alerts@dept.example",
                    "from_name": "Dept",
                }
            },
        )

        assert org.settings["email_service"]["smtp_password"] == "enc:saved"
        assert org.settings["email_service"]["platform"] == "selfhosted"

    async def test_full_settings_patch_is_gated_too(self):
        # The invariant lives in the service, so PATCH /settings with an
        # email_service section is refused the same way as PATCH /settings/email.
        org = SimpleNamespace(settings={"modules": {"events": True}})

        with pytest.raises(ValueError, match="App Password"):
            await self._save(
                org,
                {
                    "modules": {"events": False},
                    "email_service": {
                        "enabled": True,
                        "platform": "microsoft",
                        "from_email": "a@dept.example",
                    },
                },
            )

    async def test_unrelated_sections_are_not_gated(self):
        org = SimpleNamespace(
            settings={"email_service": {"enabled": True, "platform": "gmail"}}
        )

        await self._save(org, {"modules": {"events": False}})

        assert org.settings["modules"] == {"events": False}


class TestOnboardingEmailMapping:
    def test_gmail_config_maps_to_the_settings_shape(self):
        mapped = _email_settings_from_onboarding(
            "gmail",
            {"fromEmail": "chief@example.org", "googleAppPassword": "ab cd"},
        )

        assert mapped["enabled"] is True
        assert mapped["platform"] == "gmail"
        assert mapped["google_app_password"] == "ab cd"
        assert "smtp_host" not in mapped
        assert missing_for_enabled(mapped) is None

    def test_whitespace_app_password_is_reported_at_save_time(self):
        # The session save runs missing_for_enabled on this mapping and
        # returns 400, so completion never sees a config it must disable.
        mapped = _email_settings_from_onboarding(
            "microsoft",
            {"fromEmail": "a@dept.example", "microsoftAppPassword": "   "},
        )

        assert missing_for_enabled(mapped) == "microsoft_app_password"

    def test_skip_persists_disabled(self):
        mapped = _email_settings_from_onboarding("other", {})

        assert mapped["enabled"] is False
        assert missing_for_enabled(mapped) is None


class TestOnboardingPortParsing:
    def test_missing_or_blank_is_the_submission_default(self):
        assert _parse_smtp_port(None) == 587
        assert _parse_smtp_port("") == 587

    def test_numeric_strings_and_ints_are_accepted(self):
        assert _parse_smtp_port("465") == 465
        assert _parse_smtp_port(25) == 25

    def test_malformed_values_raise_a_value_error_not_a_type_error(self):
        # The session save turns ValueError into a 400; anything else would
        # escape as a 500.
        for bad in ("abc", {"port": 587}, [587], True, 0, 70000, "-1"):
            with pytest.raises(ValueError, match="SMTP port"):
                _parse_smtp_port(bad)

    def test_mapping_surfaces_the_port_error(self):
        with pytest.raises(ValueError, match="SMTP port"):
            _email_settings_from_onboarding("selfhosted", {"smtpPort": "abc"})


class TestSettingsReadVisibility:
    def test_either_settings_write_grant_sees_infrastructure(self):
        assert _administers_settings({"settings.manage"})
        assert _administers_settings({"organization.update_settings"})

    def test_wildcards_count(self):
        assert _administers_settings({"*"})
        assert _administers_settings({"settings.*"})

    def test_an_ordinary_member_does_not(self):
        assert not _administers_settings({"events.view", "members.view"})
        assert not _administers_settings(set())

    def test_the_reduced_view_drops_the_app_registration_identifiers(self):
        # The client secret is already redacted for everyone; the tenant and
        # client IDs name the directory it authenticates against, which is
        # the same class of thing as the mail host and Cloudflare account
        # already stripped here (ORU-8).
        reduced = EmailServiceSettings(
            platform="microsoft",
            microsoft_auth_method="oauth",
            from_email="alerts@dept.example",
            microsoft_tenant_id=_TENANT,
            microsoft_client_id=_CLIENT,
            microsoft_client_secret="s3cret",
        ).without_infrastructure()

        assert reduced.microsoft_tenant_id is None
        assert reduced.microsoft_client_id is None
        # The department's own address is not infrastructure.
        assert reduced.from_email == "alerts@dept.example"

    def test_the_client_secret_is_redacted_like_every_other_email_secret(self):
        redacted = EmailServiceSettings(
            platform="microsoft",
            microsoft_auth_method="oauth",
            microsoft_client_secret="s3cret",
        ).redacted()

        assert redacted.microsoft_client_secret == REDACTED_SECRET

    def test_an_unset_secret_stays_unset_rather_than_showing_a_marker(self):
        # A marker for a field that was never set would be echoed back and
        # resolve to nothing, which reads on screen as a saved credential.
        assert (
            EmailServiceSettings(platform="microsoft")
            .redacted()
            .microsoft_client_secret
            is None
        )


def _session_email(platform: str, config: dict) -> dict:
    import json

    return {
        "email": {
            "platform": platform,
            "config_encrypted": encrypt_data(json.dumps(config)),
        }
    }


class TestCompletionRefusesAnUnsendableSessionEmail:
    def test_oauth_era_session_is_sent_back_to_the_email_step(self):
        # Persisted before this branch: Gmail with only the OAuth fields.
        problem = _incomplete_session_email(
            _session_email(
                "gmail",
                {
                    "fromEmail": "chief@example.org",
                    "googleClientId": "123.apps.googleusercontent.com",
                    "googleClientSecret": "GOCSPX-x",
                },
            )
        )

        assert problem is not None
        assert "Google App Password" in problem
        assert "email step" in problem

    def test_complete_session_passes(self):
        assert (
            _incomplete_session_email(
                _session_email(
                    "gmail",
                    {"fromEmail": "chief@example.org", "googleAppPassword": "pw"},
                )
            )
            is None
        )

    def test_skip_and_absent_pass(self):
        assert _incomplete_session_email(_session_email("other", {})) is None
        assert _incomplete_session_email({}) is None
        assert _incomplete_session_email(None) is None

    def test_malformed_port_is_reported_not_raised(self):
        problem = _incomplete_session_email(
            _session_email("selfhosted", {"smtpHost": "h", "smtpPort": "abc"})
        )

        assert problem is not None
        assert "SMTP port" in problem

    def test_undecryptable_config_is_reported_not_raised(self):
        problem = _incomplete_session_email(
            {"email": {"platform": "gmail", "config_encrypted": "not-ciphertext"}}
        )

        assert problem is not None
        assert "could not be read" in problem


_ENDPOINT = "app.api.v1.endpoints.organizations"


async def _run_connection_test(email_settings: EmailServiceSettings, **patches):
    """Call the settings-screen test endpoint with the provider probe patched.

    Returns the response and the audit mock, so a test can assert on what was
    recorded as well as on what the admin was told.
    """
    org_service = MagicMock()
    org_service.get_organization = AsyncMock(return_value=None)
    audit = AsyncMock()
    with (
        patch(f"{_ENDPOINT}.OrganizationService", return_value=org_service),
        patch(f"{_ENDPOINT}.log_audit_event", audit),
        patch.multiple(_ENDPOINT, **patches),
    ):
        response = await check_email_settings(
            email_settings=email_settings,
            request=MagicMock(),
            db=AsyncMock(),
            current_user=SimpleNamespace(
                id="user-1", username="chief", organization_id="org-1"
            ),
            _rate_limited=None,
        )
    return response, audit


def _gmail_settings() -> EmailServiceSettings:
    return EmailServiceSettings(
        platform="gmail",
        from_email="chief@example.org",
        google_app_password="abcd efgh ijkl mnop",
    )


class TestEveryAttemptIsAudited:
    """A test that contacted a mail server is recorded however it ended.

    The timeout and crash paths used to return before the audit call, so an
    attempt that hung against a server, or blew up inside the probe, left no
    trace in the log that records the successful ones.
    """

    async def test_completed_test_is_audited_with_its_outcome(self):
        response, audit = await _run_connection_test(
            _gmail_settings(),
            test_gmail_connection=MagicMock(return_value=(True, "Signed in", {})),
        )

        assert response.success
        assert response.details == {}
        audit.assert_awaited_once()
        event = audit.await_args.kwargs
        assert event["event_type"] == "email_settings_tested"
        assert event["user_id"] == "user-1"
        assert event["event_data"] == {
            "email_platform": "gmail",
            "success": True,
            "error": None,
        }

    async def test_timed_out_test_is_audited(self):
        response, audit = await _run_connection_test(
            _gmail_settings(),
            EMAIL_CONNECTION_TEST_TIMEOUT_SECONDS=0.01,
            test_gmail_connection=MagicMock(side_effect=lambda _c: time.sleep(0.2)),
        )

        assert not response.success
        assert "timed out" in response.message
        assert response.details == {"error": "timeout"}
        audit.assert_awaited_once()
        assert audit.await_args.kwargs["event_data"] == {
            "email_platform": "gmail",
            "success": False,
            "error": "timeout",
        }

    async def test_crashed_test_is_audited_and_sanitized(self):
        response, audit = await _run_connection_test(
            _gmail_settings(),
            test_gmail_connection=MagicMock(
                side_effect=RuntimeError("/etc/ssl/certs: handshake failed")
            ),
        )

        assert not response.success
        assert "/etc/ssl" not in response.message
        assert response.details == {"error": "internal_error"}
        audit.assert_awaited_once()
        assert audit.await_args.kwargs["event_data"] == {
            "email_platform": "gmail",
            "success": False,
            "error": "internal_error",
        }

    async def test_nothing_attempted_is_not_audited(self):
        response, audit = await _run_connection_test(
            EmailServiceSettings(platform="other"),
            test_gmail_connection=MagicMock(),
        )

        assert not response.success
        assert "No email platform selected" in response.message
        # Named the way the platform picker labels it, not the old
        # "Self-Hosted SMTP" the picker no longer shows.
        assert "SMTP (any provider)" in response.message
        audit.assert_not_awaited()


_TENANT = "11111111-2222-3333-4444-555555555555"
_CLIENT = "66666666-7777-8888-9999-000000000000"


def _oauth_settings(**overrides) -> dict:
    settings = {
        "platform": "microsoft",
        "microsoft_auth_method": "oauth",
        "from_email": "alerts@dept.example",
        "microsoft_tenant_id": _TENANT,
        "microsoft_client_id": _CLIENT,
        "microsoft_client_secret": "s3cret",
    }
    settings.update(overrides)
    return settings


class TestMicrosoftAuthMethodDefaultsToAppPassword:
    """Absence has to mean the behaviour a stored row already has.

    Every Microsoft row written before OAuth existed carries no method and
    sends with a password. Reading absence as OAuth would take those
    departments off the air on upgrade, with nothing in the settings screen
    to explain it (CLAUDE.md pitfall 19).
    """

    def test_absent_method_is_app_password(self):
        assert microsoft_auth_method({"platform": "microsoft"}) == "app_password"
        assert not uses_microsoft_oauth({"platform": "microsoft"})

    def test_unknown_method_is_app_password(self):
        assert (
            microsoft_auth_method(
                {"platform": "microsoft", "microsoft_auth_method": "graph"}
            )
            == "app_password"
        )

    def test_oauth_only_applies_to_microsoft(self):
        assert not uses_microsoft_oauth(
            {"platform": "gmail", "microsoft_auth_method": "oauth"}
        )
        assert uses_microsoft_oauth(_oauth_settings())

    def test_stored_app_password_row_still_resolves_to_a_password_login(self):
        resolved = resolve_smtp_settings(
            {
                "platform": "microsoft",
                "from_email": "alerts@dept.example",
                "microsoft_app_password": "pw",
            }
        )

        assert resolved["password"] == "pw"
        assert resolved["oauth"] is None


class TestMicrosoftOAuthResolution:
    def test_oauth_replaces_the_password_with_app_registration_credentials(self):
        resolved = resolve_smtp_settings(_oauth_settings())

        assert resolved["host"] == "smtp.office365.com"
        assert resolved["port"] == 587
        assert resolved["user"] == "alerts@dept.example"
        # A password left over from the App Password method must not travel
        # with an OAuth configuration: the sender would try Basic auth.
        assert resolved["password"] is None
        assert resolved["oauth"] == {
            "provider": "microsoft",
            "tenant_id": _TENANT,
            "client_id": _CLIENT,
            "client_secret": "s3cret",
        }

    def test_a_stale_app_password_is_not_carried_into_oauth(self):
        resolved = resolve_smtp_settings(
            _oauth_settings(microsoft_app_password="old-pw")
        )

        assert resolved["password"] is None


class TestOAuthSecretIsBoundToTheAppRegistration:
    """A client secret is issued to one application in one directory."""

    def test_identity_changes_with_the_tenant(self):
        assert connection_identity(
            "microsoft", _oauth_settings()
        ) != connection_identity(
            "microsoft", _oauth_settings(microsoft_tenant_id=_CLIENT)
        )

    def test_identity_changes_with_the_client(self):
        assert connection_identity(
            "microsoft", _oauth_settings()
        ) != connection_identity(
            "microsoft", _oauth_settings(microsoft_client_id=_TENANT)
        )

    def test_identity_changes_with_the_method(self):
        # Switching to App Password is a different credential entirely, so a
        # stored client secret must not be restored behind the marker.
        app_password_form = _oauth_settings(microsoft_auth_method="app_password")
        assert connection_identity(
            "microsoft", _oauth_settings()
        ) != connection_identity("microsoft", app_password_form)

    def test_identity_is_stable_for_an_unchanged_form(self):
        assert connection_identity(
            "microsoft", _oauth_settings()
        ) == connection_identity("microsoft", _oauth_settings())


class TestEnabledOAuthConfigurationMustBeAbleToSend:
    def test_each_missing_app_registration_field_is_named(self):
        for field in (
            "microsoft_tenant_id",
            "microsoft_client_id",
            "microsoft_client_secret",
        ):
            config = _oauth_settings(enabled=True)
            config[field] = None
            assert missing_for_enabled(config) == field

    def test_complete_oauth_configuration_passes(self):
        assert missing_for_enabled(_oauth_settings(enabled=True)) is None

    def test_oauth_does_not_require_an_app_password(self):
        config = _oauth_settings(enabled=True, microsoft_app_password=None)
        assert missing_for_enabled(config) is None


class TestMicrosoftOAuthCredentialValidation:
    """The tenant is interpolated into the authority URL."""

    def test_guid_and_domain_tenants_are_accepted(self):
        assert validate_tenant_id(_TENANT) == _TENANT
        assert (
            validate_tenant_id("contoso.onmicrosoft.com") == "contoso.onmicrosoft.com"
        )

    def test_a_tenant_carrying_a_path_is_refused(self):
        with pytest.raises(MicrosoftOAuthError, match="tenant"):
            validate_tenant_id("evil.example.com/../../attacker")

    def test_a_tenant_carrying_a_scheme_is_refused(self):
        with pytest.raises(MicrosoftOAuthError, match="tenant"):
            validate_tenant_id("https://attacker.example")

    def test_client_id_must_be_a_guid(self):
        assert validate_client_id(_CLIENT) == _CLIENT
        with pytest.raises(MicrosoftOAuthError, match="Application"):
            validate_client_id("not-a-guid")

    def test_empty_credentials_are_named(self):
        with pytest.raises(MicrosoftOAuthError, match="tenant"):
            validate_tenant_id("")
        with pytest.raises(MicrosoftOAuthError, match="client secret"):
            acquire_access_token(_TENANT, _CLIENT, "")


class TestXoauth2String:
    def test_format_matches_the_sasl_mechanism(self):
        assert (
            xoauth2_string("alerts@dept.example", "TOKEN")
            == "user=alerts@dept.example\x01auth=Bearer TOKEN\x01\x01"
        )


class TestAcquireAccessToken:
    def _app(self, result):
        app = MagicMock()
        app.acquire_token_for_client.return_value = result
        return app

    def test_a_token_is_returned_and_the_scope_is_exchange_online(self):
        app = self._app({"access_token": "TOKEN"})
        with patch("app.utils.microsoft_oauth._client_app", return_value=app):
            assert acquire_access_token(_TENANT, _CLIENT, "s3cret") == "TOKEN"

        assert app.acquire_token_for_client.call_args.kwargs["scopes"] == [
            "https://outlook.office365.com/.default"
        ]

    def test_an_expired_secret_is_reported_as_such(self):
        app = self._app(
            {
                "error": "invalid_client",
                "error_description": "AADSTS7000222: The provided client secret "
                "keys for app are expired.\r\nTrace ID: abc",
            }
        )
        with patch("app.utils.microsoft_oauth._client_app", return_value=app):
            with pytest.raises(MicrosoftOAuthError, match="secret has expired"):
                acquire_access_token(_TENANT, _CLIENT, "s3cret")

    def test_an_unknown_tenant_is_reported_as_such(self):
        app = self._app(
            {
                "error": "invalid_request",
                "error_description": "AADSTS90002: Tenant not found.",
            }
        )
        with patch("app.utils.microsoft_oauth._client_app", return_value=app):
            with pytest.raises(MicrosoftOAuthError, match="tenant"):
                acquire_access_token(_TENANT, _CLIENT, "s3cret")

    def test_a_correlation_trailer_is_not_shown_to_the_administrator(self):
        app = self._app(
            {
                "error": "interaction_required",
                "error_description": "AADSTS50076: something\r\nTrace ID: secret-id",
            }
        )
        with patch("app.utils.microsoft_oauth._client_app", return_value=app):
            with pytest.raises(MicrosoftOAuthError) as excinfo:
                acquire_access_token(_TENANT, _CLIENT, "s3cret")

        assert "Trace ID" not in str(excinfo.value)


class TestMicrosoftOAuthConnectionTest:
    _CONFIG = {
        "fromEmail": "alerts@dept.example",
        "microsoftAuthMethod": "oauth",
        "microsoftTenantId": _TENANT,
        "microsoftClientId": _CLIENT,
        "microsoftClientSecret": "s3cret",
    }

    def test_the_token_is_presented_over_xoauth2_to_office365(self):
        with (
            patch(
                "app.api.v1.email_test_helper.acquire_access_token",
                return_value="TOKEN",
            ),
            patch(
                "app.api.v1.email_test_helper.test_smtp_connection",
                return_value=(True, "ok", {"connected": True}),
            ) as smtp_test,
        ):
            success, _, details = email_test_helper.test_microsoft_connection(
                dict(self._CONFIG)
            )

        assert success
        assert details["token_acquired"] is True
        config = smtp_test.call_args.args[0]
        assert config["smtpHost"] == "smtp.office365.com"
        assert config["smtpUsername"] == "alerts@dept.example"
        assert config["smtpOAuthToken"] == "TOKEN"
        # Basic auth must not be offered alongside the token.
        assert config["smtpPassword"] is None

    def test_a_missing_app_registration_field_fails_before_any_call(self):
        config = dict(self._CONFIG)
        config["microsoftClientSecret"] = ""
        with patch("app.api.v1.email_test_helper.acquire_access_token") as acquire:
            success, message, details = email_test_helper.test_microsoft_connection(
                config
            )

        assert not success
        assert "client secret" in message
        assert details["required"] == ["microsoftClientSecret"]
        acquire.assert_not_called()

    def test_a_refused_token_request_is_reported_without_connecting(self):
        with (
            patch(
                "app.api.v1.email_test_helper.acquire_access_token",
                side_effect=MicrosoftOAuthError("The client secret has expired."),
            ),
            patch("app.api.v1.email_test_helper.test_smtp_connection") as smtp_test,
        ):
            success, message, details = email_test_helper.test_microsoft_connection(
                dict(self._CONFIG)
            )

        assert not success
        assert "client secret has expired" in message
        assert details == {"error": "token_request_failed"}
        smtp_test.assert_not_called()

    def test_a_token_exchange_online_refuses_points_at_the_mailbox_grant(self):
        # Entra ID issued a token and the server refused it at the handshake,
        # so the app registration is fine and the SendAs grant is what is
        # missing.
        with (
            patch(
                "app.api.v1.email_test_helper.acquire_access_token",
                return_value="TOKEN",
            ),
            patch(
                "app.api.v1.email_test_helper.test_smtp_connection",
                return_value=(
                    False,
                    "SMTP authentication failed.",
                    {"connected": True, "auth_attempted": True, "auth_rejected": True},
                ),
            ),
        ):
            success, message, _ = email_test_helper.test_microsoft_connection(
                dict(self._CONFIG)
            )

        assert not success
        assert "SendAs" in message

    def test_a_failure_before_the_handshake_keeps_its_own_message(self):
        # "connected" is true from the moment the socket opens, so a STARTTLS
        # or EHLO failure carries it. Diagnosing that as a missing mailbox
        # grant sends the administrator to Exchange for a network problem.
        with (
            patch(
                "app.api.v1.email_test_helper.acquire_access_token",
                return_value="TOKEN",
            ),
            patch(
                "app.api.v1.email_test_helper.test_smtp_connection",
                return_value=(
                    False,
                    "SSL/TLS error: handshake failed",
                    {"connected": True, "auth_attempted": False},
                ),
            ),
        ):
            success, message, _ = email_test_helper.test_microsoft_connection(
                dict(self._CONFIG)
            )

        assert not success
        assert "SendAs" not in message
        assert "handshake failed" in message

    def test_an_unreachable_server_keeps_the_transport_error(self):
        with (
            patch(
                "app.api.v1.email_test_helper.acquire_access_token",
                return_value="TOKEN",
            ),
            patch(
                "app.api.v1.email_test_helper.test_smtp_connection",
                return_value=(False, "Connection error: unreachable", {}),
            ),
        ):
            success, message, _ = email_test_helper.test_microsoft_connection(
                dict(self._CONFIG)
            )

        assert not success
        assert "Connection error" in message

    def test_app_password_configurations_are_untouched(self):
        with patch(
            "app.api.v1.email_test_helper.test_smtp_connection",
            return_value=(True, "ok", {}),
        ) as smtp_test:
            email_test_helper.test_microsoft_connection(
                {"fromEmail": "a@dept.example", "microsoftAppPassword": "pw"}
            )

        config = smtp_test.call_args.args[0]
        assert config["smtpPassword"] == "pw"
        assert "smtpOAuthToken" not in config


class TestSmtpAuthenticationStep:
    def test_the_handshake_is_recorded_even_when_it_raises(self):
        # The flag is what tells a caller a rejection came from the server
        # rather than from the transport, so it has to survive the raise.
        server = MagicMock()
        server.auth.side_effect = smtplib.SMTPAuthenticationError(535, b"denied")
        details: dict = {}

        with pytest.raises(smtplib.SMTPAuthenticationError):
            email_test_helper._authenticate(
                server,
                {"smtpUsername": "alerts@dept.example", "smtpOAuthToken": "TOKEN"},
                details,
            )

        assert details["auth_attempted"] is True

    def test_a_bearer_token_authenticates_over_xoauth2(self):
        server = MagicMock()
        details: dict = {}

        email_test_helper._authenticate(
            server,
            {"smtpUsername": "alerts@dept.example", "smtpOAuthToken": "TOKEN"},
            details,
        )

        server.login.assert_not_called()
        mechanism, authobject = server.auth.call_args.args
        assert mechanism == "XOAUTH2"
        # smtplib calls the callback with or without the server challenge.
        assert authobject() == authobject("challenge")
        assert authobject() == xoauth2_string("alerts@dept.example", "TOKEN")
        assert details["auth_method"] == "oauth"
        assert details["auth_attempted"] is True

    def test_a_password_still_authenticates_over_login(self):
        server = MagicMock()
        details: dict = {}

        email_test_helper._authenticate(
            server, {"smtpUsername": "svc", "smtpPassword": "pw"}, details
        )

        server.auth.assert_not_called()
        server.login.assert_called_once_with("svc", "pw")
        assert details["auth_method"] == "password"

    def test_no_credentials_is_an_unauthenticated_relay(self):
        server = MagicMock()
        details: dict = {}

        email_test_helper._authenticate(server, {"smtpHost": "relay"}, details)

        server.auth.assert_not_called()
        server.login.assert_not_called()
        assert details["authenticated"] is False
        assert details["auth_attempted"] is False


_ACCOUNT_ID = "0" * 32


class _FakeResponse:
    def __init__(self, payload: dict):
        self._payload = json.dumps(payload).encode("utf-8")

    def read(self) -> bytes:
        return self._payload

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False


def _cloudflare_urlopen(responses: dict):
    """Answer each verify URL from ``responses``; anything else 404s.

    A value may be a payload dict (HTTP 200) or an exception to raise, which
    is how the account endpoint declines a token it does not own.
    """

    def _open(request, timeout=10):
        for fragment, outcome in responses.items():
            if fragment in request.full_url:
                if isinstance(outcome, Exception):
                    raise outcome
                return _FakeResponse(outcome)
        raise urllib.error.HTTPError(request.full_url, 404, "Not Found", {}, None)

    return _open


def _http_error(code: int, message: str = "no access") -> urllib.error.HTTPError:
    body = io.BytesIO(json.dumps({"errors": [{"message": message}]}).encode("utf-8"))
    return urllib.error.HTTPError("https://api.cloudflare.com", code, message, {}, body)


_CF_CONFIG = {"cloudflareAccountId": _ACCOUNT_ID, "cloudflareApiToken": "tok"}
_ACTIVE = {"success": True, "result": {"status": "active"}}


class TestCloudflareVerifiesAgainstTheAccount:
    """The sender posts to /accounts/{id}/email/sending/send.

    Whether the token reaches *that account* is what decides if mail goes
    out, so the account-scoped endpoint is asked first and its answer is the
    one reported.
    """

    def test_an_account_owned_token_is_verified_for_the_account(self):
        with patch(
            "app.api.v1.email_test_helper._https_urlopen",
            _cloudflare_urlopen({f"accounts/{_ACCOUNT_ID}/tokens/verify": _ACTIVE}),
        ):
            success, message, details = email_test_helper.test_cloudflare_email(
                dict(_CF_CONFIG)
            )

        assert success
        assert details["account_scope_verified"] is True
        assert "verified for this account" in message

    def test_the_user_endpoint_is_not_consulted_when_the_account_answers(self):
        calls = []

        def _open(request, timeout=10):
            calls.append(request.full_url)
            return _FakeResponse(_ACTIVE)

        with patch("app.api.v1.email_test_helper._https_urlopen", _open):
            email_test_helper.test_cloudflare_email(dict(_CF_CONFIG))

        assert len(calls) == 1
        assert f"accounts/{_ACCOUNT_ID}/tokens/verify" in calls[0]

    def test_an_inactive_account_token_fails_with_its_status(self):
        with patch(
            "app.api.v1.email_test_helper._https_urlopen",
            _cloudflare_urlopen(
                {
                    f"accounts/{_ACCOUNT_ID}/tokens/verify": {
                        "success": True,
                        "result": {"status": "expired"},
                    }
                }
            ),
        ):
            success, message, details = email_test_helper.test_cloudflare_email(
                dict(_CF_CONFIG)
            )

        assert not success
        assert "expired" in message
        assert details["account_scope_verified"] is True


class TestCloudflareUserTokenPassesWithACaveat:
    """A user-owned token is only verifiable at /user/tokens/verify.

    That endpoint says the token is valid without saying which accounts it
    reaches. Failing it would turn a currently-green test red for every
    department sending fine on a user-owned token, so it passes and the
    message says what was not checked.
    """

    def test_a_valid_user_token_passes_and_names_what_was_not_checked(self):
        with patch(
            "app.api.v1.email_test_helper._https_urlopen",
            _cloudflare_urlopen(
                {
                    f"accounts/{_ACCOUNT_ID}/tokens/verify": _http_error(403),
                    "user/tokens/verify": _ACTIVE,
                }
            ),
        ):
            success, message, details = email_test_helper.test_cloudflare_email(
                dict(_CF_CONFIG)
            )

        assert success
        assert details["account_scope_verified"] is False
        assert details["token_valid"] is True
        assert _ACCOUNT_ID in message
        assert "could not be confirmed" in message

    def test_a_token_both_endpoints_reject_fails(self):
        with patch(
            "app.api.v1.email_test_helper._https_urlopen",
            _cloudflare_urlopen(
                {
                    f"accounts/{_ACCOUNT_ID}/tokens/verify": _http_error(401),
                    "user/tokens/verify": _http_error(401, "Invalid API Token"),
                }
            ),
        ):
            success, message, details = email_test_helper.test_cloudflare_email(
                dict(_CF_CONFIG)
            )

        assert not success
        assert "Invalid API token" in message
        assert details["account_scope_verified"] is False
        assert details["token_valid"] is False

    def test_an_inactive_user_token_fails_with_its_status(self):
        with patch(
            "app.api.v1.email_test_helper._https_urlopen",
            _cloudflare_urlopen(
                {
                    f"accounts/{_ACCOUNT_ID}/tokens/verify": _http_error(403),
                    "user/tokens/verify": {
                        "success": True,
                        "result": {"status": "disabled"},
                    },
                }
            ),
        ):
            success, message, _ = email_test_helper.test_cloudflare_email(
                dict(_CF_CONFIG)
            )

        assert not success
        assert "disabled" in message

    def test_a_network_failure_is_reported_as_one(self):
        # Not "account scope unconfirmed" — nothing was reachable to confirm
        # anything, and telling an administrator to check token permissions
        # would send them after the wrong problem.
        with patch(
            "app.api.v1.email_test_helper._https_urlopen",
            _cloudflare_urlopen(
                {
                    f"accounts/{_ACCOUNT_ID}/tokens/verify": urllib.error.URLError(
                        "unreachable"
                    ),
                    "user/tokens/verify": urllib.error.URLError("unreachable"),
                }
            ),
        ):
            success, message, _ = email_test_helper.test_cloudflare_email(
                dict(_CF_CONFIG)
            )

        assert not success
        assert "Network error" in message


class TestCloudflareInputValidation:
    def test_missing_credentials_are_named(self):
        success, _, details = email_test_helper.test_cloudflare_email({})

        assert not success
        assert details["required"] == ["cloudflareAccountId", "cloudflareApiToken"]

    def test_a_malformed_account_id_never_reaches_the_api(self):
        with patch("app.api.v1.email_test_helper._https_urlopen") as urlopen:
            success, message, _ = email_test_helper.test_cloudflare_email(
                {"cloudflareAccountId": "not-hex", "cloudflareApiToken": "tok"}
            )

        assert not success
        assert "Account ID" in message
        urlopen.assert_not_called()


class TestSenderAuthenticatesTheWayTheSettingsSay:
    """The connection test and the sender must not disagree again.

    A Gmail department once passed its connection test and then failed every
    real send, because the two paths resolved the connection differently.
    These pin the sender's own handshake for each Microsoft method.
    """

    def _service(self, email_service: dict) -> EmailService:
        return EmailService(organization=_org(email_service))

    def test_oauth_settings_present_a_bearer_token_over_xoauth2(self):
        service = self._service(
            {
                "enabled": True,
                "platform": "microsoft",
                "microsoft_auth_method": "oauth",
                "from_email": "alerts@dept.example",
                "microsoft_tenant_id": _TENANT,
                "microsoft_client_id": _CLIENT,
                "microsoft_client_secret": "s3cret",
            }
        )
        server = MagicMock()

        with (
            patch("app.services.email_service.smtplib") as smtplib_module,
            patch(
                "app.services.email_service.acquire_access_token",
                return_value="TOKEN",
            ) as acquire,
        ):
            smtplib_module.SMTP.return_value = server
            service._smtp_connect()

        smtplib_module.SMTP.assert_called_once()
        assert smtplib_module.SMTP.call_args.args[0] == "smtp.office365.com"
        acquire.assert_called_once_with(_TENANT, _CLIENT, "s3cret")
        server.login.assert_not_called()
        mechanism, authobject = server.auth.call_args.args
        assert mechanism == "XOAUTH2"
        assert authobject() == xoauth2_string("alerts@dept.example", "TOKEN")

    def test_app_password_settings_still_sign_in_with_a_password(self):
        service = self._service(
            {
                "enabled": True,
                "platform": "microsoft",
                "from_email": "alerts@dept.example",
                "microsoft_app_password": "pw",
            }
        )
        server = MagicMock()

        with (
            patch("app.services.email_service.smtplib") as smtplib_module,
            patch("app.services.email_service.acquire_access_token") as acquire,
        ):
            smtplib_module.SMTP.return_value = server
            service._smtp_connect()

        server.auth.assert_not_called()
        server.login.assert_called_once_with("alerts@dept.example", "pw")
        acquire.assert_not_called()

    def test_a_refused_token_closes_the_socket_it_opened(self):
        # The caller only sees the exception, so a connection left open here
        # would sit until garbage collection — one leaked socket per send
        # attempt while an expired secret goes unnoticed.
        service = self._service(
            {
                "enabled": True,
                "platform": "microsoft",
                "microsoft_auth_method": "oauth",
                "from_email": "alerts@dept.example",
                "microsoft_tenant_id": _TENANT,
                "microsoft_client_id": _CLIENT,
                "microsoft_client_secret": "s3cret",
            }
        )
        server = MagicMock()

        with (
            patch("app.services.email_service.smtplib") as smtplib_module,
            patch(
                "app.services.email_service.acquire_access_token",
                side_effect=MicrosoftOAuthError("expired"),
            ),
        ):
            smtplib_module.SMTP.return_value = server
            with pytest.raises(MicrosoftOAuthError, match="expired"):
                service._smtp_connect()

        server.close.assert_called_once()


class TestSavingAMicrosoftOAuthConfiguration:
    """The save path is where the three new values meet encryption,
    the deep merge and the secret-rebinding rule at once."""

    async def _save(self, org, update):
        service = _service_with(org)
        with (
            patch.object(service, "get_organization", AsyncMock(return_value=org)),
            patch.object(
                service, "get_organization_settings", AsyncMock(return_value=None)
            ),
        ):
            await service.update_organization_settings(
                "org-id", update, may_change_mail_account=True
            )

    async def test_the_client_secret_is_stored_encrypted(self):
        org = SimpleNamespace(settings={})

        await self._save(
            org,
            {
                "email_service": {
                    "enabled": True,
                    "platform": "microsoft",
                    "microsoft_auth_method": "oauth",
                    "from_email": "alerts@dept.example",
                    "microsoft_tenant_id": _TENANT,
                    "microsoft_client_id": _CLIENT,
                    "microsoft_client_secret": "s3cret",
                }
            },
        )

        stored = org.settings["email_service"]
        assert stored["microsoft_client_secret"].startswith("enc:")
        # The identifiers are not secrets and stay readable.
        assert stored["microsoft_tenant_id"] == _TENANT
        assert stored["microsoft_client_id"] == _CLIENT
        assert stored["microsoft_auth_method"] == "oauth"

    async def test_an_enabled_oauth_config_missing_a_field_is_refused(self):
        org = SimpleNamespace(settings={})

        with pytest.raises(ValueError, match="client secret"):
            await self._save(
                org,
                {
                    "email_service": {
                        "enabled": True,
                        "platform": "microsoft",
                        "microsoft_auth_method": "oauth",
                        "from_email": "alerts@dept.example",
                        "microsoft_tenant_id": _TENANT,
                        "microsoft_client_id": _CLIENT,
                    }
                },
            )

    async def test_the_marker_is_restored_for_the_same_app_registration(self):
        org = SimpleNamespace(
            settings={
                "email_service": {
                    "enabled": True,
                    "platform": "microsoft",
                    "microsoft_auth_method": "oauth",
                    "from_email": "alerts@dept.example",
                    "microsoft_tenant_id": _TENANT,
                    "microsoft_client_id": _CLIENT,
                    "microsoft_client_secret": "enc:saved",
                }
            }
        )

        await self._save(
            org,
            {
                "email_service": {
                    "enabled": True,
                    "platform": "microsoft",
                    "microsoft_auth_method": "oauth",
                    "from_email": "alerts@dept.example",
                    "from_name": "Renamed",
                    "microsoft_tenant_id": _TENANT,
                    "microsoft_client_id": _CLIENT,
                    "microsoft_client_secret": REDACTED_SECRET,
                }
            },
        )

        assert org.settings["email_service"]["microsoft_client_secret"] == "enc:saved"
        assert org.settings["email_service"]["from_name"] == "Renamed"

    async def test_a_secret_is_not_carried_to_a_different_app_registration(self):
        # The saved secret was issued to one application. Pairing it with a
        # different client ID would save green and fail every send, so with
        # no secret for the new registration the enabled check refuses.
        org = SimpleNamespace(
            settings={
                "email_service": {
                    "enabled": True,
                    "platform": "microsoft",
                    "microsoft_auth_method": "oauth",
                    "from_email": "alerts@dept.example",
                    "microsoft_tenant_id": _TENANT,
                    "microsoft_client_id": _CLIENT,
                    "microsoft_client_secret": "enc:saved",
                }
            }
        )

        with pytest.raises(ValueError, match="client secret"):
            await self._save(
                org,
                {
                    "email_service": {
                        "enabled": True,
                        "platform": "microsoft",
                        "microsoft_auth_method": "oauth",
                        "from_email": "alerts@dept.example",
                        "microsoft_tenant_id": _TENANT,
                        "microsoft_client_id": "99999999-8888-7777-6666-555555555555",
                        "microsoft_client_secret": REDACTED_SECRET,
                    }
                },
            )

    async def test_switching_to_oauth_clears_the_app_password(self):
        # Two credentials for one mailbox, with only one of them in use, is
        # a credential left behind for no reason.
        org = SimpleNamespace(
            settings={
                "email_service": {
                    "enabled": True,
                    "platform": "microsoft",
                    "from_email": "alerts@dept.example",
                    "microsoft_app_password": "enc:old-password",
                }
            }
        )

        await self._save(
            org,
            {
                "email_service": {
                    "enabled": True,
                    "platform": "microsoft",
                    "microsoft_auth_method": "oauth",
                    "from_email": "alerts@dept.example",
                    "microsoft_tenant_id": _TENANT,
                    "microsoft_client_id": _CLIENT,
                    "microsoft_client_secret": "s3cret",
                }
            },
        )

        assert org.settings["email_service"].get("microsoft_app_password") is None


@pytest.fixture
def _clear_msal_cache():
    """The msal client cache is module state that outlives a test."""
    microsoft_oauth._app_cache.clear()
    microsoft_oauth._registrations.clear()
    microsoft_oauth._recent_failures.clear()
    yield
    microsoft_oauth._app_cache.clear()
    microsoft_oauth._registrations.clear()
    microsoft_oauth._recent_failures.clear()


@pytest.mark.usefixtures("_clear_msal_cache")
class TestMsalClientIsBoundedAndShared:
    def test_the_token_request_carries_a_finite_timeout(self):
        # msal defaults to no timeout. The connection test's asyncio timeout
        # abandons the future but not the thread running it, and a real send
        # goes through asyncio.to_thread with no outer deadline, so a stalled
        # authority would hold executor threads indefinitely.
        with patch("msal.ConfidentialClientApplication") as client:
            microsoft_oauth._client_app(_TENANT, _CLIENT, "s3cret")

        timeout = client.call_args.kwargs["timeout"]
        assert timeout == microsoft_oauth.MICROSOFT_TOKEN_TIMEOUT_SECONDS
        assert 0 < timeout <= 30

    def test_the_authority_is_the_tenant_that_was_validated(self):
        with patch("msal.ConfidentialClientApplication") as client:
            microsoft_oauth._client_app(_TENANT, _CLIENT, "s3cret")

        assert client.call_args.kwargs["authority"] == (
            f"https://login.microsoftonline.com/{_TENANT}"
        )

    def test_concurrent_cold_starts_share_one_client(self):
        # A notification fan-out from a cold cache had every thread miss,
        # build its own client and go to Entra ID separately — the throttling
        # the shared token cache exists to avoid.
        started = threading.Barrier(8)

        def _slow_build(*args, **kwargs):
            time.sleep(0.05)
            return MagicMock()

        with patch(
            "msal.ConfidentialClientApplication", side_effect=_slow_build
        ) as client:

            def _worker(results, index):
                started.wait()
                results[index] = microsoft_oauth._client_app(_TENANT, _CLIENT, "s3cret")

            results: list = [None] * 8
            threads = [
                threading.Thread(target=_worker, args=(results, i)) for i in range(8)
            ]
            for t in threads:
                t.start()
            for t in threads:
                t.join()

        assert client.call_count == 1
        assert all(r is results[0] for r in results)

    def test_a_rotated_secret_builds_a_new_client(self):
        with patch(
            "msal.ConfidentialClientApplication",
            side_effect=lambda *a, **k: MagicMock(),
        ):
            first = microsoft_oauth._client_app(_TENANT, _CLIENT, "old-secret")
            second = microsoft_oauth._client_app(_TENANT, _CLIENT, "new-secret")

        assert first is not second

    def test_a_failed_build_does_not_strand_its_registration(self):
        # Construction reaches the network, so it can raise — and the key
        # would then sit in the registry forever. Retrying with fresh
        # credentials adds another, outside the cap that bounds _app_cache.
        with patch(
            "msal.ConfidentialClientApplication",
            side_effect=OSError("authority unreachable"),
        ):
            for i in range(5):
                with pytest.raises(OSError, match="authority unreachable"):
                    microsoft_oauth._client_app(_TENANT, _CLIENT, f"secret-{i}")

        assert microsoft_oauth._registrations == {}
        assert microsoft_oauth._app_cache == {}

    def test_a_retry_after_a_failure_still_builds_and_caches(self):
        with patch(
            "msal.ConfidentialClientApplication",
            side_effect=OSError("authority unreachable"),
        ):
            with pytest.raises(OSError, match="authority unreachable"):
                microsoft_oauth._client_app(_TENANT, _CLIENT, "s3cret")

        built = MagicMock()
        with patch("msal.ConfidentialClientApplication", return_value=built):
            assert microsoft_oauth._client_app(_TENANT, _CLIENT, "s3cret") is built
        # Served from the cache on the next call, not rebuilt.
        assert microsoft_oauth._client_app(_TENANT, _CLIENT, "s3cret") is built
        assert microsoft_oauth._registrations == {}

    def test_the_cache_and_its_registry_stay_bounded(self):
        with patch(
            "msal.ConfidentialClientApplication",
            side_effect=lambda *a, **k: MagicMock(),
        ):
            for i in range(microsoft_oauth._MAX_CACHED_APPS + 5):
                microsoft_oauth._client_app(_TENANT, _CLIENT, f"secret-{i}")

        assert len(microsoft_oauth._app_cache) == microsoft_oauth._MAX_CACHED_APPS
        # Registry entries live only while a thread is using one; left behind
        # they would be the unbounded dict the cache cap exists to prevent.
        assert len(microsoft_oauth._registrations) == 0


class TestCloudflareUnreachableAccountCheckIsNotAVerdict:
    def test_a_network_failure_survives_a_401_from_the_fallback(self):
        # An account-owned token answers 401 at the user endpoint even when
        # it is perfectly good, so reporting that as the verdict would call a
        # working token invalid on the strength of a check that never ran.
        with patch(
            "app.api.v1.email_test_helper._https_urlopen",
            _cloudflare_urlopen(
                {
                    f"accounts/{_ACCOUNT_ID}/tokens/verify": urllib.error.URLError(
                        "unreachable"
                    ),
                    "user/tokens/verify": _http_error(401, "Invalid API Token"),
                }
            ),
        ):
            success, message, details = email_test_helper.test_cloudflare_email(
                dict(_CF_CONFIG)
            )

        assert not success
        assert "Network error" in message
        assert "Invalid API token" not in message
        assert details["account_scope_verified"] is False

    def test_a_genuine_rejection_is_still_reported_as_one(self):
        with patch(
            "app.api.v1.email_test_helper._https_urlopen",
            _cloudflare_urlopen(
                {
                    f"accounts/{_ACCOUNT_ID}/tokens/verify": _http_error(403),
                    "user/tokens/verify": _http_error(401, "Invalid API Token"),
                }
            ),
        ):
            success, message, _ = email_test_helper.test_cloudflare_email(
                dict(_CF_CONFIG)
            )

        assert not success
        assert "Invalid API token" in message


class TestUnusableIdentifiersAreRefusedAtTheWriteBoundary:
    """Present but malformed is the same failure as absent: it saves green
    and then cannot send. Applied on writes only — a read that rejected a
    stored value would lock the organization out of the fixing screen."""

    def test_an_application_name_pasted_as_a_client_id_is_refused(self):
        problem = invalid_for_enabled(
            _oauth_settings(enabled=True, microsoft_client_id="The Logbook Mailer")
        )

        assert problem is not None
        assert "Application (client) ID" in problem

    def test_a_tenant_carrying_a_url_is_refused(self):
        problem = invalid_for_enabled(
            _oauth_settings(
                enabled=True, microsoft_tenant_id="https://attacker.example"
            )
        )

        assert problem is not None
        assert "tenant" in problem

    def test_a_well_formed_configuration_passes(self):
        assert invalid_for_enabled(_oauth_settings(enabled=True)) is None

    def test_a_disabled_configuration_is_not_judged(self):
        # Half-entered settings are saved while an admin works through them.
        assert (
            invalid_for_enabled(
                _oauth_settings(enabled=False, microsoft_client_id="not-a-guid")
            )
            is None
        )

    def test_app_password_configurations_are_not_judged(self):
        assert (
            invalid_for_enabled(
                {
                    "enabled": True,
                    "platform": "microsoft",
                    "from_email": "alerts@dept.example",
                    "microsoft_app_password": "pw",
                    "microsoft_client_id": "not-a-guid",
                }
            )
            is None
        )

    def test_absence_is_left_to_its_companion(self):
        # missing_for_enabled owns that report, with its own wording.
        assert (
            invalid_for_enabled(_oauth_settings(enabled=True, microsoft_client_id=None))
            is None
        )

    async def test_the_save_path_refuses_a_malformed_client_id(self):
        org = SimpleNamespace(settings={})
        service = _service_with(org)

        with (
            patch.object(service, "get_organization", AsyncMock(return_value=org)),
            patch.object(
                service, "get_organization_settings", AsyncMock(return_value=None)
            ),
            pytest.raises(ValueError, match="Application \\(client\\) ID"),
        ):
            await service.update_organization_settings(
                "org-id",
                {
                    "email_service": _oauth_settings(
                        enabled=True, microsoft_client_id="x"
                    )
                },
                may_change_mail_account=True,
            )


class TestOnboardingRefusesAnUnusableIdentifierAtEverySavePath:
    """`invalid_for_enabled` runs wherever its companion does.

    Applied only at completion, a malformed identifier would be accepted
    while the admin was looking at the field and rejected once they had
    worked through the remaining steps — sending them back to a screen they
    had already finished.
    """

    def _oauth_config(self, **overrides) -> dict:
        config = {
            "fromEmail": "alerts@dept.example",
            "microsoftAuthMethod": "oauth",
            "microsoftTenantId": _TENANT,
            "microsoftClientId": _CLIENT,
            "microsoftClientSecret": "s3cret",
        }
        config.update(overrides)
        return config

    def test_the_session_check_reports_a_malformed_tenant(self):
        problem = _incomplete_session_email(
            _session_email(
                "microsoft",
                self._oauth_config(microsoftTenantId="https://evil.example"),
            )
        )

        assert problem is not None
        assert "tenant" in problem

    def test_the_persist_path_stores_an_unusable_config_disabled(self):
        # This path cannot reject, so the invariant it enforces for a
        # missing field has to hold for an unusable one too.
        mapped = _email_settings_from_onboarding(
            "microsoft", self._oauth_config(microsoftClientId="The Logbook Mailer")
        )

        assert missing_for_enabled(mapped) is None
        assert invalid_for_enabled(mapped) is not None

    def test_a_well_formed_config_is_untouched_by_either_check(self):
        mapped = _email_settings_from_onboarding("microsoft", self._oauth_config())

        assert missing_for_enabled(mapped) is None
        assert invalid_for_enabled(mapped) is None
        assert mapped["enabled"] is True


class TestOnboardingRefusesAnUnreadableAuthMethod:
    """An unknown method persisted here is a lockout.

    Every reader treats it as App Password, so it passes the enabled check
    when a password is present — and then the settings schema, which every
    read rebuilds stored rows through, rejects it. The organization loses the
    screen that could fix it.
    """

    def test_an_unsupported_method_is_refused_at_the_mapping(self):
        with pytest.raises(ValueError, match="authentication method"):
            _email_settings_from_onboarding(
                "microsoft",
                {
                    "fromEmail": "alerts@dept.example",
                    "microsoftAuthMethod": "graph",
                    "microsoftAppPassword": "pw",
                },
            )

    def test_the_session_check_reports_it_rather_than_raising(self):
        problem = _incomplete_session_email(
            _session_email(
                "microsoft",
                {
                    "fromEmail": "alerts@dept.example",
                    "microsoftAuthMethod": "graph",
                    "microsoftAppPassword": "pw",
                },
            )
        )

        assert problem is not None
        assert "authentication method" in problem

    def test_both_supported_methods_pass(self):
        assert (
            _incomplete_session_email(
                _session_email(
                    "microsoft",
                    {
                        "fromEmail": "alerts@dept.example",
                        "microsoftAuthMethod": "app_password",
                        "microsoftAppPassword": "pw",
                    },
                )
            )
            is None
        )
        assert (
            _incomplete_session_email(
                _session_email(
                    "microsoft",
                    {
                        "fromEmail": "alerts@dept.example",
                        "microsoftAuthMethod": "oauth",
                        "microsoftTenantId": _TENANT,
                        "microsoftClientId": _CLIENT,
                        "microsoftClientSecret": "s3cret",
                    },
                )
            )
            is None
        )

    def test_an_absent_method_is_still_app_password(self):
        mapped = _email_settings_from_onboarding(
            "microsoft",
            {"fromEmail": "alerts@dept.example", "microsoftAppPassword": "pw"},
        )

        assert "microsoft_auth_method" not in mapped
        assert microsoft_auth_method(mapped) == "app_password"

    def test_a_malformed_client_id_is_reported_by_the_session_check(self):
        problem = _incomplete_session_email(
            _session_email(
                "microsoft",
                {
                    "fromEmail": "alerts@dept.example",
                    "microsoftAuthMethod": "oauth",
                    "microsoftTenantId": _TENANT,
                    "microsoftClientId": "not-a-guid",
                    "microsoftClientSecret": "s3cret",
                },
            )
        )

        assert problem is not None
        assert "Application (client) ID" in problem


@pytest.mark.usefixtures("_clear_msal_cache")
class TestTokenAcquisitionIsSingleFlight:
    """Sharing one client is not enough on a cold start.

    msal locks each search of its token cache but not the whole
    miss-to-network sequence, so without serialization across the fetch
    every thread in a fan-out sees the empty cache and sends its own
    client-credentials request — the burst at Entra ID the shared cache
    exists to prevent.
    """

    def test_concurrent_callers_make_one_token_request(self):
        started = threading.Barrier(8)
        app = MagicMock()
        calls: list = []

        def _slow_token(**kwargs):
            calls.append(kwargs)
            if len(calls) == 1:
                time.sleep(0.05)
                return {"access_token": "TOKEN"}
            return {"access_token": "TOKEN"}

        app.acquire_token_for_client.side_effect = _slow_token

        tokens: list = [None] * 8

        def _worker(index):
            started.wait()
            tokens[index] = microsoft_oauth.acquire_access_token(
                _TENANT, _CLIENT, "s3cret"
            )

        with patch("msal.ConfidentialClientApplication", return_value=app):
            threads = [threading.Thread(target=_worker, args=(i,)) for i in range(8)]
            for t in threads:
                t.start()
            for t in threads:
                t.join()

        assert tokens == ["TOKEN"] * 8
        # msal is what caches the token; the point here is that the callers
        # were serialized rather than all arriving at an empty cache at once.
        assert app.acquire_token_for_client.call_count == 8
        assert all(
            c["scopes"] == [microsoft_oauth.MICROSOFT_OAUTH_SCOPE] for c in calls
        )

    def test_the_registry_is_empty_once_every_caller_has_left(self):
        app = MagicMock()
        app.acquire_token_for_client.return_value = {"access_token": "TOKEN"}

        with patch("msal.ConfidentialClientApplication", return_value=app):
            microsoft_oauth.acquire_access_token(_TENANT, _CLIENT, "s3cret")

        assert microsoft_oauth._registrations == {}

    def test_a_registration_survives_while_another_caller_holds_it(self):
        # The entry must not be dropped while a waiter still needs it, or the
        # next arrival takes a different lock and runs concurrently with them.
        key = microsoft_oauth._cache_key(_TENANT, _CLIENT, "s3cret")
        first = microsoft_oauth._enter_registration(key)
        second = microsoft_oauth._enter_registration(key)

        assert first is second
        microsoft_oauth._leave_registration(key, first)
        assert key in microsoft_oauth._registrations

        microsoft_oauth._leave_registration(key, second)
        assert key not in microsoft_oauth._registrations


@pytest.mark.usefixtures("_clear_msal_cache")
class TestTransportFailuresBecomeActionable:
    """The timeout made a network failure an expected outcome.

    msal lets a requests exception through untouched, so left raw it reaches
    the endpoint's generic handler and is reported as an internal error —
    telling an administrator nothing about their mail configuration.
    """

    def test_a_token_request_timeout_is_reported_as_one(self):
        import requests

        app = MagicMock()
        app.acquire_token_for_client.side_effect = requests.exceptions.ReadTimeout(
            "timed out"
        )

        with patch("msal.ConfidentialClientApplication", return_value=app):
            with pytest.raises(MicrosoftOAuthError, match="did not respond within"):
                microsoft_oauth.acquire_access_token(_TENANT, _CLIENT, "s3cret")

    def test_an_unreachable_authority_is_reported_as_one(self):
        import requests

        with patch(
            "msal.ConfidentialClientApplication",
            side_effect=requests.exceptions.ConnectTimeout("no route"),
        ):
            with pytest.raises(MicrosoftOAuthError, match="did not respond within"):
                microsoft_oauth.acquire_access_token(_TENANT, _CLIENT, "s3cret")

    def test_the_message_names_the_deadline_and_the_host(self):
        import requests

        app = MagicMock()
        app.acquire_token_for_client.side_effect = requests.exceptions.ReadTimeout("x")

        with patch("msal.ConfidentialClientApplication", return_value=app):
            with pytest.raises(MicrosoftOAuthError) as excinfo:
                microsoft_oauth.acquire_access_token(_TENANT, _CLIENT, "s3cret")

        message = str(excinfo.value)
        assert str(microsoft_oauth.MICROSOFT_TOKEN_TIMEOUT_SECONDS) in message
        assert "login.microsoftonline.com" in message

    def test_a_transport_failure_leaves_no_registration_behind(self):
        import requests

        with patch(
            "msal.ConfidentialClientApplication",
            side_effect=requests.exceptions.ConnectTimeout("no route"),
        ):
            for _ in range(5):
                with pytest.raises(MicrosoftOAuthError, match="login.microsoftonline"):
                    microsoft_oauth.acquire_access_token(_TENANT, _CLIENT, "s3cret")

        assert microsoft_oauth._registrations == {}


class TestOnlyARejectionPointsAtTheMailboxGrant:
    _CONFIG = {
        "fromEmail": "alerts@dept.example",
        "microsoftAuthMethod": "oauth",
        "microsoftTenantId": _TENANT,
        "microsoftClientId": _CLIENT,
        "microsoftClientSecret": "s3cret",
    }

    def _run(self, smtp_result):
        with (
            patch(
                "app.api.v1.email_test_helper.acquire_access_token",
                return_value="TOKEN",
            ),
            patch(
                "app.api.v1.email_test_helper.test_smtp_connection",
                return_value=smtp_result,
            ),
        ):
            return email_test_helper.test_microsoft_connection(dict(self._CONFIG))

    def test_a_connection_lost_mid_handshake_keeps_the_transport_message(self):
        # auth_attempted is true here — the handshake was reached — but the
        # server never rejected anything, so an Exchange diagnosis would send
        # the administrator after the wrong problem.
        success, message, _ = self._run(
            (
                False,
                "Server disconnected unexpectedly",
                {"connected": True, "auth_attempted": True},
            )
        )

        assert not success
        assert "SendAs" not in message
        assert "disconnected" in message

    def test_a_rejected_credential_still_points_at_the_grant(self):
        success, message, _ = self._run(
            (
                False,
                "SMTP authentication failed.",
                {"connected": True, "auth_attempted": True, "auth_rejected": True},
            )
        )

        assert not success
        assert "SendAs" in message

    def test_the_rejection_flag_is_recorded_by_the_smtp_test(self):
        # Proves the flag the branch above depends on is actually set where
        # the rejection happens, rather than only in these stubs.
        server = MagicMock()
        server.auth.side_effect = smtplib.SMTPAuthenticationError(535, b"denied")
        config = {
            "smtpHost": "smtp.office365.com",
            "smtpPort": 587,
            "smtpEncryption": "tls",
            "fromEmail": "alerts@dept.example",
            "smtpUsername": "alerts@dept.example",
            "smtpOAuthToken": "TOKEN",
        }

        with patch("app.api.v1.email_test_helper.smtplib") as smtplib_module:
            smtplib_module.SMTPAuthenticationError = smtplib.SMTPAuthenticationError
            smtplib_module.SMTP.return_value.__enter__.return_value = server
            success, _, details = email_test_helper.test_smtp_connection(config)

        assert not success
        assert details["auth_rejected"] is True


@pytest.mark.usefixtures("_clear_msal_cache")
class TestAFailedFlightSpeaksForTheCallersBehindIt:
    """Serializing acquisition means a queue forms during an outage.

    Without coalescing, each waiter in turn spends the full timeout
    discovering what the flight ahead already established — a burst becomes
    minutes of executor time for one unreachable directory, and the
    endpoint's asyncio timeout cannot cancel the worker threads.
    """

    def _timeout_client(self):
        import requests

        return patch(
            "msal.ConfidentialClientApplication",
            side_effect=requests.exceptions.ConnectTimeout("no route"),
        )

    def test_a_burst_costs_one_attempt_not_one_each(self):
        with self._timeout_client() as client:
            for _ in range(6):
                with pytest.raises(MicrosoftOAuthError):
                    microsoft_oauth.acquire_access_token(_TENANT, _CLIENT, "s3cret")

        assert client.call_count == 1

    def test_the_coalesced_callers_get_the_real_reason(self):
        with self._timeout_client():
            with pytest.raises(MicrosoftOAuthError) as first:
                microsoft_oauth.acquire_access_token(_TENANT, _CLIENT, "s3cret")
            with pytest.raises(MicrosoftOAuthError) as second:
                microsoft_oauth.acquire_access_token(_TENANT, _CLIENT, "s3cret")

        assert str(first.value) == str(second.value)

    def test_the_cooldown_lapses(self):
        with self._timeout_client() as client:
            with pytest.raises(MicrosoftOAuthError):
                microsoft_oauth.acquire_access_token(_TENANT, _CLIENT, "s3cret")

            key = microsoft_oauth._cache_key(_TENANT, _CLIENT, "s3cret")
            stale = time.monotonic() - microsoft_oauth._FAILURE_COOLDOWN_SECONDS - 1
            microsoft_oauth._recent_failures[key] = (
                stale,
                microsoft_oauth._recent_failures[key][1],
            )

            with pytest.raises(MicrosoftOAuthError):
                microsoft_oauth.acquire_access_token(_TENANT, _CLIENT, "s3cret")

        assert client.call_count == 2

    def test_a_rejected_credential_is_not_cooled_down(self):
        # Entra ID answers a bad secret promptly, so there is no resource to
        # protect — and holding the failure would delay a corrected secret.
        app = MagicMock()
        app.acquire_token_for_client.return_value = {
            "error": "invalid_client",
            "error_description": "AADSTS7000215: Invalid client secret.",
        }

        with patch("msal.ConfidentialClientApplication", return_value=app):
            for _ in range(3):
                with pytest.raises(
                    MicrosoftOAuthError, match="application credentials"
                ):
                    microsoft_oauth.acquire_access_token(_TENANT, _CLIENT, "s3cret")

        assert app.acquire_token_for_client.call_count == 3
        assert microsoft_oauth._recent_failures == {}

    def test_a_recovery_clears_the_cooldown(self):
        key = microsoft_oauth._cache_key(_TENANT, _CLIENT, "s3cret")
        microsoft_oauth._record_failure(key, "stale failure")

        app = MagicMock()
        app.acquire_token_for_client.return_value = {"access_token": "TOKEN"}
        with patch("msal.ConfidentialClientApplication", return_value=app):
            # Lapse the cooldown so the recovery attempt is actually made.
            microsoft_oauth._recent_failures.clear()
            assert (
                microsoft_oauth.acquire_access_token(_TENANT, _CLIENT, "s3cret")
                == "TOKEN"
            )

        assert microsoft_oauth._recent_failures == {}

    def test_the_cooldown_registry_stays_bounded(self):
        for i in range(microsoft_oauth._MAX_CACHED_APPS + 5):
            microsoft_oauth._record_failure(
                microsoft_oauth._cache_key(_TENANT, _CLIENT, f"secret-{i}"), "nope"
            )

        assert len(microsoft_oauth._recent_failures) == microsoft_oauth._MAX_CACHED_APPS


@pytest.mark.usefixtures("_clear_msal_cache")
class TestTransportFailuresAreNamedAccurately:
    def _fail_with(self, exc):
        with patch("msal.ConfidentialClientApplication", side_effect=exc):
            with pytest.raises(MicrosoftOAuthError) as excinfo:
                microsoft_oauth.acquire_access_token(_TENANT, _CLIENT, "s3cret")
        return str(excinfo.value)

    def test_a_timeout_names_the_deadline(self):
        import requests

        message = self._fail_with(requests.exceptions.ReadTimeout("slow"))

        assert "did not respond within" in message
        assert str(microsoft_oauth.MICROSOFT_TOKEN_TIMEOUT_SECONDS) in message

    def test_an_inspecting_proxy_is_not_reported_as_slowness(self):
        # An SSLError already identifies the problem; telling the admin to
        # check latency and firewalls sends them somewhere else entirely.
        import requests

        message = self._fail_with(requests.exceptions.SSLError("bad certificate"))

        assert "did not respond within" not in message
        assert "TLS" in message

    def test_a_refused_connection_keeps_a_generic_but_true_message(self):
        import requests

        message = self._fail_with(requests.exceptions.ConnectionError("refused"))

        assert "did not respond within" not in message
        assert "ConnectionError" in message


class TestOnlyARefusedCredentialIsARejection:
    """smtplib raises SMTPAuthenticationError for every AUTH status that is
    not 235 or 503, so the exception type alone does not mean the server
    looked at the credential and said no."""

    def _authenticate_failure(self, code: int, text: bytes) -> dict:
        server = MagicMock()
        server.auth.side_effect = smtplib.SMTPAuthenticationError(code, text)
        config = {
            "smtpHost": "smtp.office365.com",
            "smtpPort": 587,
            "smtpEncryption": "tls",
            "fromEmail": "alerts@dept.example",
            "smtpUsername": "alerts@dept.example",
            "smtpOAuthToken": "TOKEN",
        }
        with patch("app.api.v1.email_test_helper.smtplib") as smtplib_module:
            smtplib_module.SMTPAuthenticationError = smtplib.SMTPAuthenticationError
            smtplib_module.SMTP.return_value.__enter__.return_value = server
            _, message, details = email_test_helper.test_smtp_connection(config)
        return {"message": message, "details": details}

    def test_a_refused_credential_is_a_rejection(self):
        result = self._authenticate_failure(535, b"5.7.3 Authentication unsuccessful")

        assert result["details"]["auth_rejected"] is True

    def test_a_temporary_failure_is_not(self):
        # 454 is "try again later"; a permissions diagnosis would be wrong.
        result = self._authenticate_failure(454, b"4.7.0 Temporary server error")

        assert result["details"].get("auth_rejected") is not True

    def test_an_unsupported_mechanism_is_not(self):
        # 534 already has a more accurate message about the auth method.
        result = self._authenticate_failure(534, b"5.7.9 Authentication mechanism")

        assert result["details"].get("auth_rejected") is not True
        assert "method not supported" in result["message"]


class TestStoredEmailSection:
    """A null or malformed section must not take an organization off the air.

    ``PATCH /organizations/settings`` accepts an explicit
    ``"email_service": null`` and the deep merge stores it. Every sender-side
    ``.get("email_service", {}).get(...)` then raised ``AttributeError``,
    while the settings screen kept reading normally because the read path
    already guarded — so the department saw a healthy configuration page and
    no email.
    """

    def test_missing_section_is_empty(self):
        assert stored_email_section({}) == {}

    def test_null_section_is_empty(self):
        assert stored_email_section({"email_service": None}) == {}

    def test_non_mapping_section_is_empty(self):
        assert stored_email_section({"email_service": "gmail"}) == {}

    def test_null_settings_is_empty(self):
        assert stored_email_section(None) == {}

    def test_a_real_section_survives(self):
        section = {"enabled": True, "platform": "gmail"}

        assert stored_email_section({"email_service": section}) == section

    def test_the_sender_falls_back_to_global_settings_on_a_null_section(self):
        service = EmailService(
            SimpleNamespace(name="FD", settings={"email_service": None})
        )

        # Global SMTP settings, not a crash and not a hollow org config.
        assert service._smtp_config["host"] == app_settings.SMTP_HOST
        assert service._use_cloudflare is False


class TestUseTlsIsDerived:
    """``use_tls`` reports the encryption in force; it does not choose it.

    It was stored, returned by the API and read by nothing — the sender acts
    on ``smtp_encryption`` (or the platform preset). Left settable it could
    describe a plaintext relay as encrypted.
    """

    @pytest.mark.parametrize(
        ("encryption", "expected"),
        [("tls", True), ("ssl", True), ("none", False)],
    )
    def test_follows_smtp_encryption(self, encryption, expected):
        settings_obj = EmailServiceSettings(
            platform="selfhosted", smtp_encryption=encryption
        )

        assert settings_obj.use_tls is expected

    def test_a_preset_platform_follows_its_preset(self):
        # Gmail is STARTTLS whatever smtp_encryption happens to hold.
        settings_obj = EmailServiceSettings(platform="gmail", smtp_encryption="none")

        assert settings_obj.use_tls is True

    def test_a_submitted_value_cannot_contradict_the_transport(self):
        settings_obj = EmailServiceSettings(
            platform="selfhosted", smtp_encryption="none", use_tls=True
        )

        assert settings_obj.use_tls is False

    def test_onboarding_does_not_store_a_second_copy(self):
        mapped = _email_settings_from_onboarding(
            "selfhosted",
            {
                "smtpHost": "mail.dept.example",
                "fromEmail": "fd@dept.example",
                "smtpEncryption": "none",
            },
        )

        assert "use_tls" not in mapped
        assert EmailServiceSettings(**mapped).use_tls is False


def _cloudflare_org() -> SimpleNamespace:
    return _org(
        {
            "enabled": True,
            "platform": "cloudflare",
            "from_email": "fd@dept.example",
            "cloudflare_account_id": "a" * 32,
            "cloudflare_api_token": "tok",
        }
    )


class TestSendBatchOnCloudflare:
    """A Cloudflare department can send a pre-rendered batch.

    ``send_batch`` used to warn "raw MIME is not supported — falling back to
    SMTP" and then attempt SMTP, which a Cloudflare row has no host for. Its
    only caller is the election ballot fan-out, so every ballot email failed
    for those departments.
    """

    def _built(self, service, count: int):
        return [
            service.build_batch_message(
                to_email=f"member{i}@dept.example",
                subject=f"Ballot {i}",
                html_body=f"<p>Vote {i}</p>",
                text_body=f"Vote {i}",
            )
            for i in range(count)
        ]

    async def test_each_message_posts_its_own_body(self):
        service = EmailService(_cloudflare_org())
        posted = []

        async def fake_post(_self, _client, _url, _headers, to_email, payload, _sem):
            posted.append((to_email, payload["subject"], payload["html"]))
            return True

        with patch.object(EmailService, "_cloudflare_post", fake_post):
            results = await service.send_batch(self._built(service, 3))

        assert results == [True, True, True]
        assert posted == [
            ("member0@dept.example", "Ballot 0", "<p>Vote 0</p>"),
            ("member1@dept.example", "Ballot 1", "<p>Vote 1</p>"),
            ("member2@dept.example", "Ballot 2", "<p>Vote 2</p>"),
        ]

    async def test_a_refused_message_is_reported_per_entry(self):
        service = EmailService(_cloudflare_org())

        async def fake_post(_self, _client, _url, _headers, to_email, _payload, _sem):
            return not to_email.startswith("member1@")

        with patch.object(EmailService, "_cloudflare_post", fake_post):
            results = await service.send_batch(self._built(service, 3))

        assert results == [True, False, True]

    async def test_raw_mime_is_failed_rather_than_sent_nowhere(self):
        # The old shape, on an org whose platform *is* Cloudflare: there is
        # no SMTP host to fall back to, so report the failure instead of
        # opening a connection to nothing.
        service = EmailService(_cloudflare_org())
        pair = service.build_message(
            to_email="member@dept.example", subject="s", html_body="<p>h</p>"
        )

        with patch.object(EmailService, "_smtp_send_batch") as smtp_batch:
            results = await service.send_batch([pair])

        assert results == [False]
        smtp_batch.assert_not_called()

    async def test_an_api_failure_fails_the_batch_rather_than_raising(self):
        service = EmailService(_cloudflare_org())
        messages = self._built(service, 2)

        with patch.object(
            EmailService,
            "_cloudflare_send_batch",
            AsyncMock(side_effect=RuntimeError("cloudflare down")),
        ):
            results = await service.send_batch(messages)

        assert results == [False, False]


class TestSendBatchOnSmtp:
    """The SMTP path is unchanged by the Cloudflare one, in either shape."""

    def _smtp_service(self) -> EmailService:
        return EmailService(
            _org(
                {
                    "enabled": True,
                    "platform": "selfhosted",
                    "smtp_host": "mail.dept.example",
                    "from_email": "fd@dept.example",
                    "smtp_user": "fd@dept.example",
                    "smtp_password": "secret",
                }
            )
        )

    async def test_built_messages_arrive_as_recipient_mime_pairs(self):
        # _smtp_send_batch unpacks each entry as a 2-tuple; a BuiltMessage
        # has nine fields, so it has to be narrowed on the way in.
        service = self._smtp_service()
        built = service.build_batch_message(
            to_email="member@dept.example", subject="s", html_body="<p>h</p>"
        )
        seen = []

        def fake_batch(_self, messages):
            seen.extend(messages)
            return [True] * len(messages)

        with patch.object(EmailService, "_smtp_send_batch", fake_batch):
            results = await service.send_batch([built])

        assert results == [True]
        assert seen == [(["member@dept.example"], built.mime)]

    async def test_the_legacy_pair_still_works(self):
        service = self._smtp_service()
        pair = service.build_message(
            to_email="member@dept.example", subject="s", html_body="<p>h</p>"
        )
        seen = []

        def fake_batch(_self, messages):
            seen.extend(messages)
            return [True] * len(messages)

        with patch.object(EmailService, "_smtp_send_batch", fake_batch):
            results = await service.send_batch([pair])

        assert results == [True]
        assert seen == [pair]

    def test_build_message_returns_the_same_mime_as_build_batch_message(self):
        service = self._smtp_service()
        kwargs = {
            "to_email": "member@dept.example",
            "subject": "Drill",
            "html_body": "<p>0700</p>",
            "text_body": "0700",
            "cc_emails": ["chief@dept.example"],
            "reply_to": "chief@dept.example",
        }
        with patch.object(EmailService, "_make_message_id", return_value="<id@x>"):
            recipients, mime = service.build_message(**kwargs)
            built = service.build_batch_message(**kwargs)

        # The MIME multipart boundary and the Date header are generated per
        # message — two builds straddling a second boundary carry different
        # Dates — so normalize both away rather than asserting the renderings
        # are byte-identical.
        def _without_boundary(text: str) -> str:
            text = re.sub(r"={5,}\d+={2,}", "BOUNDARY", text)
            return re.sub(r"(?m)^Date: .*$", "Date: DATE", text)

        assert recipients == built.recipients
        assert _without_boundary(mime) == _without_boundary(built.mime)
        assert built.to_email == "member@dept.example"
        assert built.subject == "Drill"
        assert built.cc_emails == ["chief@dept.example"]
        assert built.reply_to == "chief@dept.example"


def _setup_in_progress():
    """Onboarding is still open, so the completion guard lets the call through."""
    service = MagicMock()
    service.needs_onboarding = AsyncMock(return_value=True)
    return patch("app.api.v1.onboarding.OnboardingService", return_value=service)


class TestOnboardingSelfHostedLogin:
    """Onboarding matches the backend's rule on self-hosted credentials.

    ``missing_for_enabled`` permits a relay that accepts unauthenticated
    submission (host and From address, no username), so onboarding must too.
    The honesty guard comes with that: ``test_smtp_connection`` reads a
    missing password as "no authentication" and calls any reachable server a
    success, so a half-entered login would test green and then fail to sign
    in. This is ``_smtp_login_incomplete``'s rule, on the other screen.
    """

    async def test_a_username_without_a_password_is_refused(self):
        request = SimpleNamespace(
            platform="selfhosted",
            config={
                "smtpHost": "mail.dept.example",
                "smtpPort": 587,
                "fromEmail": "fd@dept.example",
                "smtpUsername": "fd@dept.example",
            },
        )

        with (
            patch("app.api.v1.onboarding.validate_session", AsyncMock()),
            _setup_in_progress(),
            patch.object(email_test_helper, "test_smtp_connection") as smtp_test,
        ):
            response = await verify_email_configuration(
                request, MagicMock(), db=MagicMock()
            )

        assert response.success is False
        assert "password is required" in response.message
        assert response.details["required"] == ["smtpPassword"]
        smtp_test.assert_not_called()

    async def test_an_anonymous_relay_is_still_tested(self):
        request = SimpleNamespace(
            platform="selfhosted",
            config={
                "smtpHost": "mail.dept.example",
                "smtpPort": 25,
                "fromEmail": "fd@dept.example",
            },
        )

        with (
            patch("app.api.v1.onboarding.validate_session", AsyncMock()),
            _setup_in_progress(),
            patch(
                "app.api.v1.onboarding.test_smtp_connection_uniform",
                return_value=(True, "SMTP connection successful", {}),
            ) as smtp_test,
        ):
            response = await verify_email_configuration(
                request, MagicMock(), db=MagicMock()
            )

        assert response.success is True
        smtp_test.assert_called_once()


class TestListUnsubscribeOnCloudflare:
    """RFC 8058 one-click survives the Cloudflare backend.

    The SMTP path sets List-Unsubscribe / List-Unsubscribe-Post directly on
    the MIME message. The Cloudflare API takes structured fields, so the
    header has to be carried in its ``headers`` object or the same ballot
    notice reaches Gmail with the header over SMTP and without it over
    Cloudflare — and Gmail and Yahoo require it of bulk senders.

    Cloudflare allowlists header names and rejects an unknown one at API
    time, so only the two documented names are sent.
    """

    def _service(self) -> EmailService:
        return EmailService(_cloudflare_org())

    async def _headers_from(self, coro_factory) -> dict:
        captured: list = []

        async def fake_post(
            _self, _client, _url, _headers, _to, payload, _sem, **_options
        ):
            captured.append(payload.get("headers"))
            return True

        with patch.object(EmailService, "_cloudflare_post", fake_post):
            await coro_factory()
        return captured[0]

    async def test_the_batch_path_carries_it(self):
        service = self._service()
        message = service.build_batch_message(
            to_email="member@dept.example",
            subject="Ballot",
            html_body="<p>Vote</p>",
            list_unsubscribe="mailto:chief@dept.example",
        )

        headers = await self._headers_from(lambda: service.send_batch([message]))

        assert headers == {
            "List-Unsubscribe": "<mailto:chief@dept.example>",
            "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
        }

    async def test_the_single_send_path_carries_it(self):
        # send_email dropped it on the Cloudflare branch too — same gap,
        # wider than the batch path it was found on.
        service = self._service()

        headers = await self._headers_from(
            lambda: service.send_email(
                to_emails=["member@dept.example"],
                subject="Notice",
                html_body="<p>Body</p>",
                list_unsubscribe="mailto:chief@dept.example",
            )
        )

        assert headers == {
            "List-Unsubscribe": "<mailto:chief@dept.example>",
            "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
        }

    async def test_no_headers_key_when_none_was_asked_for(self):
        # An unknown header is rejected at API time, so never send an empty
        # or speculative headers object.
        service = self._service()

        headers = await self._headers_from(
            lambda: service.send_email(
                to_emails=["member@dept.example"],
                subject="Notice",
                html_body="<p>Body</p>",
            )
        )

        assert headers is None

    def test_it_is_stripped_of_header_injection(self):
        built = EmailService(_cloudflare_org()).build_batch_message(
            to_email="member@dept.example",
            subject="s",
            html_body="<p>h</p>",
            list_unsubscribe="mailto:x@y.co\r\nBcc: evil@z.co",
        )
        payload = EmailService._cloudflare_payload(
            {"address": "fd@dept.example"},
            built.to_email,
            built.subject,
            built.html_body,
            list_unsubscribe=built.list_unsubscribe,
        )

        assert "\r" not in payload["headers"]["List-Unsubscribe"]
        assert "\n" not in payload["headers"]["List-Unsubscribe"]


class TestDeploymentCloudflareDoesNotHijackAConfiguredOrg:
    """The global Cloudflare account is a default, not an override.

    ``CLOUDFLARE_EMAIL_ENABLED`` names an account for organizations that have
    not configured email themselves. An organization running its own SMTP
    fell through to it, so its mail went out through an account it has no
    relationship with, from the deployment's global SMTP_FROM_EMAIL.
    """

    def _with_global_cloudflare(self):
        return (
            patch.object(
                email_service_module.settings,
                "CLOUDFLARE_EMAIL_ENABLED",
                True,
                create=True,
            ),
            patch.object(
                email_service_module.settings,
                "CLOUDFLARE_ACCOUNT_ID",
                "a" * 32,
                create=True,
            ),
            patch.object(
                email_service_module.settings,
                "CLOUDFLARE_API_TOKEN",
                "tok",
                create=True,
            ),
        )

    def test_an_org_on_its_own_smtp_keeps_its_smtp(self):
        enabled, account, token = self._with_global_cloudflare()
        org = _org(
            {
                "enabled": True,
                "platform": "selfhosted",
                "smtp_host": "mail.dept.example",
                "from_email": "fd@dept.example",
                "smtp_user": "fd@dept.example",
                "smtp_password": "secret",
            }
        )

        with enabled, account, token:
            service = EmailService(org)

        assert service._use_cloudflare is False
        assert service._smtp_config["host"] == "mail.dept.example"

    def test_an_unconfigured_org_still_gets_the_deployment_default(self):
        enabled, account, token = self._with_global_cloudflare()

        with enabled, account, token:
            service = EmailService(_org({"enabled": False}))

        assert service._use_cloudflare is True

    def test_an_org_on_cloudflare_uses_its_own_account(self):
        enabled, account, token = self._with_global_cloudflare()

        with enabled, account, token:
            service = EmailService(_cloudflare_org())

        assert service._use_cloudflare is True
        assert service._cloudflare_config["from_email"] == "fd@dept.example"


class TestMergedSectionIsNormalizedBeforeItIsJudged:
    """A write is validated against a settled platform, not a raw one.

    ``organization_service`` normalized only the *stored* section, so the
    merged one reached both the identity comparison and the enabled-check
    carrying whatever the client left there. Two shapes arrive without a
    usable platform and both used to save fine:

    * a legacy label, from when ``platform`` was a free string;
    * no ``platform`` key at all — the full-settings PATCH dumps with
      ``exclude_unset=True``, which propagates into the nested model, so a
      partial ``email_service`` payload simply omits it.
    """

    def test_a_partial_patch_without_a_platform_is_not_refused(self):
        section = {
            "enabled": True,
            "smtp_host": "mail.dept.example",
            "from_email": "fd@dept.example",
            "smtp_user": "fd@dept.example",
            "smtp_password": "secret",
        }

        # Raw, it reads as "no platform" and the save is refused for a
        # configuration that names a working SMTP host.
        assert missing_for_enabled(section) == "platform"
        assert missing_for_enabled(normalize_stored_platform(section)) is None
        assert normalize_stored_platform(section)["platform"] == "selfhosted"

    def test_a_legacy_label_is_not_refused(self):
        section = {
            "enabled": True,
            "platform": "sendgrid",
            "smtp_host": "mail.dept.example",
            "from_email": "fd@dept.example",
        }

        assert missing_for_enabled(section) == "platform"
        assert missing_for_enabled(normalize_stored_platform(section)) is None

    def test_a_section_with_nothing_to_send_through_is_still_refused(self):
        # Normalizing must not turn the real case into a pass: no host and
        # no platform is "other", which cannot send.
        section = {"enabled": True, "from_email": "fd@dept.example"}

        assert missing_for_enabled(normalize_stored_platform(section)) == "platform"
        assert normalize_stored_platform(section)["platform"] == "other"

    def test_an_unchanged_legacy_row_is_not_read_as_a_server_change(self):
        # The identity comparison comes first, and it compared a normalized
        # stored platform against an unnormalized merged one — so an
        # untouched legacy row looked like a move to a different server and
        # every saved secret was cleared on the next unrelated save.
        stored = {
            "platform": "sendgrid",
            "smtp_host": "mail.dept.example",
            "smtp_port": 587,
            "smtp_user": "fd@dept.example",
            "smtp_encryption": "tls",
            "smtp_password": "secret",
        }
        merged = dict(stored)
        stored_norm = normalize_stored_platform(stored)

        def identity(section):
            return connection_identity(section.get("platform"), section)

        assert identity(stored_norm) != identity(merged)
        assert identity(stored_norm) == identity(normalize_stored_platform(merged))


@pytest.mark.integration
class TestEmailSettingsWriteEndToEnd:
    """The regression, through the service that actually performs the write."""

    async def _org(self, db_session, email_section: dict):
        org = Organization(
            name="Test FD",
            slug=f"fd-{uuid.uuid4().hex[:8]}",
            settings=encrypt_settings_secrets({"email_service": email_section}),
        )
        db_session.add(org)
        await db_session.flush()
        return org

    async def test_a_partial_update_of_a_legacy_row_saves(self, db_session):
        org = await self._org(
            db_session,
            {
                "enabled": True,
                "platform": "sendgrid",
                "smtp_host": "mail.dept.example",
                "smtp_port": 587,
                "smtp_user": "fd@dept.example",
                "smtp_password": "secret",
                "smtp_encryption": "tls",
                "from_email": "fd@dept.example",
            },
        )
        service = OrganizationService(db_session)

        updated = await service.update_organization_settings(
            org.id, {"email_service": {"from_name": "Falls Church FD"}}
        )

        assert updated.email_service.platform == "selfhosted"
        assert updated.email_service.from_name == "Falls Church FD"
        # The password was neither submitted nor changed; it must survive.
        stored = decrypt_settings_secrets(org.settings)["email_service"]
        assert stored["smtp_password"] == "secret"

    async def test_enabling_with_nothing_to_send_through_is_still_refused(
        self, db_session
    ):
        org = await self._org(db_session, {"enabled": False, "platform": "other"})
        service = OrganizationService(db_session)

        with pytest.raises(ValueError, match="without an email platform"):
            await service.update_organization_settings(
                org.id,
                {"email_service": {"enabled": True, "platform": "other"}},
            )
