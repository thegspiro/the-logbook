"""
Tests for server-side error reporting (app/core/error_reporting.py).

These cover the pure helpers that decide what reaches the Error Monitoring
page: identity resolution (which determines whether an error can be stored at
all), query redaction, and the size limits imposed by the error_logs columns.
No DB.
"""

from datetime import timedelta
from unittest.mock import Mock

import pytest

from app.core.error_reporting import (
    MAX_ERROR_TYPE_LENGTH,
    build_error_type,
    extract_request_identity,
    is_excluded_client_path,
    is_excluded_path,
    persist_error_log,
    sanitize_path,
    sanitize_query_params,
)
from app.core.security import create_access_token


def make_request(cookies=None, headers=None):
    """Minimal stand-in for a Starlette Request: only .cookies and .headers."""
    request = Mock()
    request.cookies = cookies or {}
    request.headers = headers or {}
    return request


class TestExtractRequestIdentity:
    def test_reads_identity_from_the_access_token_cookie(self):
        """Browsers authenticate by cookie only; a header-only lookup finds
        nothing for them, which previously dropped every browser-triggered
        server error before it could be stored."""
        token = create_access_token({"sub": "user-1", "org_id": "org-1"})

        user_id, org_id = extract_request_identity(
            make_request(cookies={"access_token": token})
        )

        assert user_id == "user-1"
        assert org_id == "org-1"

    def test_falls_back_to_the_authorization_header(self):
        token = create_access_token({"sub": "user-2", "org_id": "org-2"})

        user_id, org_id = extract_request_identity(
            make_request(headers={"authorization": f"Bearer {token}"})
        )

        assert user_id == "user-2"
        assert org_id == "org-2"

    def test_cookie_wins_over_header(self):
        cookie_token = create_access_token({"sub": "user-1", "org_id": "org-1"})
        header_token = create_access_token({"sub": "user-2", "org_id": "org-2"})

        user_id, org_id = extract_request_identity(
            make_request(
                cookies={"access_token": cookie_token},
                headers={"authorization": f"Bearer {header_token}"},
            )
        )

        assert (user_id, org_id) == ("user-1", "org-1")

    def test_no_credentials_yields_no_identity(self):
        assert extract_request_identity(make_request()) == (None, None)

    def test_unreadable_token_yields_no_identity(self):
        assert extract_request_identity(
            make_request(cookies={"access_token": "not-a-jwt"})
        ) == (None, None)

    def test_expired_token_yields_no_identity(self):
        token = create_access_token(
            {"sub": "user-1", "org_id": "org-1"}, expires_delta=timedelta(seconds=-30)
        )

        assert extract_request_identity(
            make_request(cookies={"access_token": token})
        ) == (None, None)

    def test_token_without_org_claim_yields_no_org(self):
        token = create_access_token({"sub": "user-1"})

        user_id, org_id = extract_request_identity(
            make_request(cookies={"access_token": token})
        )

        assert user_id == "user-1"
        assert org_id is None


class TestSanitizeQueryParams:
    def test_empty_query_is_empty(self):
        assert sanitize_query_params("") == ""

    def test_ordinary_params_pass_through(self):
        assert sanitize_query_params("page=2&limit=50") == "page=2&limit=50"

    @pytest.mark.parametrize(
        "key",
        [
            "token",
            "password",
            "api_key",
            "access_token",
            "refresh_token",
            "display_code",
        ],
    )
    def test_sensitive_params_are_redacted(self, key):
        result = sanitize_query_params(f"{key}=supersecret&page=1")

        assert "supersecret" not in result
        assert "REDACTED" in result
        assert "page=1" in result

    def test_redaction_is_case_insensitive(self):
        assert "supersecret" not in sanitize_query_params("TOKEN=supersecret")


class TestSanitizePath:
    def test_redacts_token_route_parameter(self):
        token = "FINTOK_0123456789abcdefghijklmnopqrstuvwxyz"

        result = sanitize_path(
            f"/public/v1/finance/approvals/{token}/approve", {"token": token}
        )

        assert token not in result
        assert result == "/public/v1/finance/approvals/[REDACTED]/approve"

    def test_preserves_non_sensitive_route_parameters(self):
        assert sanitize_path("/api/v1/events/42", {"event_id": "42"}) == (
            "/api/v1/events/42"
        )

    def test_redacts_token_before_file_suffix(self):
        assert sanitize_path("/calendar/secret.ics", {"token": "secret"}) == (
            "/calendar/[REDACTED].ics"
        )

    def test_redacts_known_public_token_path_without_route_metadata(self):
        assert sanitize_path("/application-status/emailed-secret") == (
            "/application-status/[REDACTED]"
        )

    def test_redacts_both_spellings_of_the_event_request_status_route(self):
        """The frontend page is singular /event-request/..., the API plural
        /event-requests/... — client reports carry page paths, so a
        plural-only pattern left the emailed token in the log."""
        assert sanitize_path("/event-request/status/emailed-secret") == (
            "/event-request/status/[REDACTED]"
        )
        assert sanitize_path(
            "/api/public/v1/event-requests/status/emailed-secret/cancel"
        ) == ("/api/public/v1/event-requests/status/[REDACTED]/cancel")

    def test_redacts_kiosk_display_code_path_segment(self):
        assert sanitize_path("/display/A1B2C3D4/events/evt-1/guest") == (
            "/display/[REDACTED]/events/evt-1/guest"
        )
        assert sanitize_path("/api/public/v1/display/A1B2C3D4") == (
            "/api/public/v1/display/[REDACTED]"
        )

    def test_redacts_display_code_route_parameter(self):
        assert sanitize_path(
            "/public/v1/display/A1B2C3D4/events/evt-1/guest",
            {"display_code": "A1B2C3D4", "event_id": "evt-1"},
        ) == ("/public/v1/display/[REDACTED]/events/evt-1/guest")

    def test_path_merely_ending_in_display_is_untouched(self):
        assert sanitize_path("/api/v1/locations/loc-1/display") == (
            "/api/v1/locations/loc-1/display"
        )

    def test_redacts_the_follow_up_form_link_token(self):
        """PUB-14: a follow-up form's link token is a bearer credential, the
        same class as /event-guest/ and /application-status/ above. The
        frontend page is /application-form/{token}; the public API it calls
        is /public/v1/follow-up-forms/{token}/... — client reports carry
        either spelling, with no Starlette route metadata to redact by name."""
        assert sanitize_path("/application-form/emailed-secret") == (
            "/application-form/[REDACTED]"
        )
        assert sanitize_path(
            "/api/public/v1/follow-up-forms/emailed-secret/submit"
        ) == ("/api/public/v1/follow-up-forms/[REDACTED]/submit")

    def test_redacts_the_preceptor_link_token_but_not_evaluation_ids(self):
        """A preceptor link's token is a bearer credential: the page is
        /shift-evaluation/{token}, the public API
        /public/v1/shift-evaluations/{token}/.... The signed-in
        /training/shift-evaluations/{id} routes carry a row id, not a
        credential, and keep it so a report still says which evaluation."""
        assert sanitize_path("/shift-evaluation/qr-secret") == (
            "/shift-evaluation/[REDACTED]"
        )
        assert sanitize_path("/api/public/v1/shift-evaluations/qr-secret/submit") == (
            "/api/public/v1/shift-evaluations/[REDACTED]/submit"
        )
        assert sanitize_path("/api/v1/training/shift-evaluations/eval-1") == (
            "/api/v1/training/shift-evaluations/eval-1"
        )

    def test_redacts_the_applicant_physicals_link_token(self):
        """An applicant's physicals link token (2026-12-05) opens the page and
        its forms with no account: the page is /physicals/{token}, the public
        API /public/v1/physicals/{token}/...."""
        assert sanitize_path("/physicals/payload.signature") == (
            "/physicals/[REDACTED]"
        )
        assert sanitize_path(
            "/api/public/v1/physicals/payload.signature/documents/doc-1"
        ) == ("/api/public/v1/physicals/[REDACTED]/documents/doc-1")


class TestBuildErrorType:
    def test_prefixes_and_uppercases(self):
        assert build_error_type("ValueError") == "BACKEND_VALUEERROR"

    def test_truncates_to_the_column_width(self):
        """error_type is String(50); an over-long value would fail the insert
        and lose the error entirely."""
        result = build_error_type("A" * 200)

        assert len(result) == MAX_ERROR_TYPE_LENGTH

    def test_custom_prefix(self):
        assert build_error_type("HTTP_500") == "BACKEND_HTTP_500"


class TestPersistErrorLog:
    """The three reasons an error legitimately does not reach the table."""

    async def test_returns_false_for_excluded_paths(self):
        request = make_request()
        request.url.path = "/api/v1/errors/log"

        assert (
            await persist_error_log(
                request=request,
                error_type="BACKEND_HTTP_500",
                error_message="boom",
                user_message="boom",
                troubleshooting_steps=[],
            )
            is False
        )

    async def test_returns_false_without_an_organization(self):
        """error_logs.organization_id is NOT NULL and every read is org-scoped,
        so an unattributable error has nowhere to go."""
        request = make_request()
        request.url.path = "/api/v1/events"

        assert (
            await persist_error_log(
                request=request,
                error_type="BACKEND_HTTP_500",
                error_message="boom",
                user_message="boom",
                troubleshooting_steps=[],
            )
            is False
        )

    async def test_returns_false_and_does_not_raise_when_the_database_fails(
        self, monkeypatch
    ):
        """Reporting is best-effort: a failure here must never replace the
        error the caller is already handling."""
        import app.core.database as database_module

        broken = Mock()
        broken.get_session = Mock(side_effect=RuntimeError("database is down"))
        monkeypatch.setattr(database_module, "database_manager", broken)

        token = create_access_token({"sub": "user-1", "org_id": "org-1"})
        request = make_request(cookies={"access_token": token})
        request.url.path = "/api/v1/events"
        request.url.query = ""
        request.method = "GET"

        assert (
            await persist_error_log(
                request=request,
                error_type="BACKEND_HTTP_500",
                error_message="boom",
                user_message="boom",
                troubleshooting_steps=[],
            )
            is False
        )


class TestIsExcludedPath:
    def test_error_endpoints_are_excluded(self):
        """Logging a failure of the error-log writer would recurse."""
        assert is_excluded_path("/api/v1/errors/log")
        assert is_excluded_path("/api/v1/errors")

    def test_other_paths_are_not_excluded(self):
        assert not is_excluded_path("/api/v1/events")
        assert not is_excluded_path("/api/v1/users/errors-report")

    def test_the_anonymous_suggestion_routes_are_excluded(self):
        """A row would carry the submitter's user_id against the route and the
        second, on a page administrators read."""
        assert is_excluded_path("/api/v1/suggestions/boxes/b1/submissions")
        assert is_excluded_path("/api/v1/suggestions/follow-up/lookup")
        assert is_excluded_path("/api/v1/suggestions/follow-up/messages")

    def test_the_named_suggestion_routes_are_not_excluded(self):
        assert not is_excluded_path("/api/v1/suggestions/mine/s1/messages")
        assert not is_excluded_path("/api/v1/suggestions/review/s1")


class TestIsExcludedClientPath:
    @pytest.mark.parametrize(
        "path",
        [
            # What the frontend actually sends: the service's own path,
            # relative to the /api/v1 baseURL.
            "/suggestions/boxes/b1/submissions",
            "/suggestions/follow-up/lookup",
            "/api/v1/suggestions/boxes/b1/submissions",
            "https://logbook.example.org/api/v1/suggestions/boxes/b1/submissions",
            "/errors/log",
        ],
    )
    def test_excluded(self, path):
        assert is_excluded_client_path(path)

    @pytest.mark.parametrize(
        "path",
        [
            "/suggestions/mine/s1/messages",
            "/events/1",
            "https://logbook.example.org/api/v1/events",
        ],
    )
    def test_not_excluded(self, path):
        assert not is_excluded_client_path(path)


class TestPersistErrorLogSkipsAnonymousSuggestions:
    async def test_an_identified_failure_is_not_written(self, monkeypatch):
        """The request carries a valid identity, so only the path exclusion
        stands between it and a row naming the member."""
        import app.core.database as database_module

        database = Mock()
        monkeypatch.setattr(database_module, "database_manager", database)

        token = create_access_token({"sub": "user-1", "org_id": "org-1"})
        request = make_request(cookies={"access_token": token})
        request.url.path = "/api/v1/suggestions/boxes/b1/submissions"
        request.url.query = ""
        request.method = "POST"

        written = await persist_error_log(
            request=request,
            error_type="BACKEND_HTTP_500",
            error_message="Failed to submit",
            user_message="boom",
            troubleshooting_steps=[],
        )

        assert written is False
        database.get_session.assert_not_called()
