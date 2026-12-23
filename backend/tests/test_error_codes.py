"""
Error-code catalog integrity tests.

These are pure unit tests (no database): they pin the support contract —
every curated code is documented, formatted consistently, can never collide
with the automatic LB-API-<status> family, and resolves correctly from
exceptions.
"""

import re
from pathlib import Path

import pytest
from fastapi import HTTPException

from app.core.error_codes import (
    ERROR_CODE_CATALOG,
    FALLBACK_STATUS_INFO,
    CodedHTTPException,
    CodedValueError,
    ErrorCode,
    catalog_entries,
    fallback_error_code,
    resolve_error_code,
)
from app.core.utils import ensure_found, handle_service_errors

DOCS_PATH = Path(__file__).resolve().parents[2] / "docs" / "ERROR_CODES.md"

CODE_FORMAT = re.compile(r"^LB-[A-Z]+-\d{3}$")


class TestCatalogIntegrity:
    def test_every_code_has_a_catalog_entry(self):
        missing = [c.value for c in ErrorCode if c not in ERROR_CODE_CATALOG]
        assert not missing, f"Codes without catalog entries: {missing}"

    def test_catalog_has_no_orphan_entries(self):
        orphans = [c.value for c in ERROR_CODE_CATALOG if c not in list(ErrorCode)]
        assert not orphans

    def test_code_format_is_consistent(self):
        for code in ErrorCode:
            assert CODE_FORMAT.match(code.value), code.value

    def test_codes_are_unique(self):
        values = [c.value for c in ErrorCode]
        assert len(values) == len(set(values))

    def test_curated_numbers_cannot_collide_with_fallback_family(self):
        # Fallback codes embed the HTTP status (400-599); curated codes must
        # keep their sequence numbers below 100 so LB-XXX-NNN never reads as
        # a status, and no curated code may use the reserved API category.
        for code in ErrorCode:
            _, category, number = code.value.split("-")
            assert category != "API", code.value
            assert int(number) < 100, code.value

    def test_every_entry_is_fully_documented(self):
        for code, info in ERROR_CODE_CATALOG.items():
            assert info.title, code.value
            assert info.description, code.value
            assert info.resolution, code.value


class TestResolution:
    def test_coded_exception_resolves_to_its_code(self):
        exc = CodedHTTPException(
            status_code=401,
            detail="x",
            error_code=ErrorCode.AUTH_SESSION_INVALID,
        )
        assert resolve_error_code(exc) == "LB-AUTH-002"

    def test_plain_http_exception_falls_back_to_status(self):
        assert resolve_error_code(HTTPException(status_code=404)) == "LB-API-404"

    def test_non_http_exception_falls_back_to_500(self):
        assert resolve_error_code(RuntimeError("boom")) == "LB-API-500"

    def test_fallback_code_embeds_status(self):
        assert fallback_error_code(429) == "LB-API-429"

    def test_coded_exception_preserves_headers(self):
        exc = CodedHTTPException(
            status_code=401,
            detail="x",
            error_code=ErrorCode.AUTH_NOT_SIGNED_IN,
            headers={"WWW-Authenticate": "Bearer"},
        )
        assert exc.headers == {"WWW-Authenticate": "Bearer"}
        assert exc.status_code == 401
        assert exc.detail == "x"


class TestServiceLayerCodes:
    """CodedValueError lets services attach codes without knowing HTTP."""

    def test_coded_value_error_resolves_to_its_code(self):
        exc = CodedValueError("too big", error_code=ErrorCode.UPLD_TOO_LARGE)
        assert isinstance(exc, ValueError)
        assert str(exc) == "too big"
        assert resolve_error_code(exc) == "LB-UPLD-001"

    async def test_handle_service_errors_carries_the_code(self):
        async def service_call():
            async with handle_service_errors():
                raise CodedValueError(
                    "File too large.", error_code=ErrorCode.UPLD_TOO_LARGE
                )

        with pytest.raises(CodedHTTPException) as exc_info:
            await service_call()
        assert exc_info.value.status_code == 400
        assert exc_info.value.error_code is ErrorCode.UPLD_TOO_LARGE
        assert exc_info.value.detail == "File too large."

    async def test_handle_service_errors_plain_value_error_stays_uncoded(self):
        async def service_call():
            async with handle_service_errors():
                raise ValueError("Nope.")

        with pytest.raises(HTTPException) as exc_info:
            await service_call()
        assert not isinstance(exc_info.value, CodedHTTPException)
        assert resolve_error_code(exc_info.value) == "LB-API-400"

    def test_ensure_found_accepts_a_code(self):
        with pytest.raises(CodedHTTPException) as exc_info:
            ensure_found(None, "Event", error_code=ErrorCode.EVT_SIGNIN_UNAVAILABLE)
        assert exc_info.value.status_code == 404
        assert exc_info.value.error_code is ErrorCode.EVT_SIGNIN_UNAVAILABLE

    def test_ensure_found_without_code_stays_uncoded(self):
        with pytest.raises(HTTPException) as exc_info:
            ensure_found(None, "Event")
        assert not isinstance(exc_info.value, CodedHTTPException)
        assert ensure_found("row", "Event") == "row"


class TestReferenceEndpointData:
    def test_entries_cover_curated_and_fallback_families(self):
        entries = catalog_entries()
        codes = {e["code"] for e in entries}
        for code in ErrorCode:
            assert code.value in codes
        for http_status in FALLBACK_STATUS_INFO:
            assert fallback_error_code(http_status) in codes

    def test_entries_are_json_shaped(self):
        for entry in catalog_entries():
            assert set(entry) == {
                "code",
                "category",
                "title",
                "description",
                "resolution",
            }
            assert isinstance(entry["resolution"], list)


class TestDocumentationSync:
    """docs/ERROR_CODES.md is the offline half of the support contract."""

    def test_doc_exists(self):
        assert DOCS_PATH.is_file()

    def test_doc_lists_every_curated_code(self):
        doc = DOCS_PATH.read_text(encoding="utf-8")
        missing = [c.value for c in ErrorCode if c.value not in doc]
        assert not missing, f"docs/ERROR_CODES.md is missing: {missing}"

    def test_doc_lists_common_fallback_codes(self):
        doc = DOCS_PATH.read_text(encoding="utf-8")
        missing = [
            fallback_error_code(s)
            for s in FALLBACK_STATUS_INFO
            if fallback_error_code(s) not in doc
        ]
        assert not missing, f"docs/ERROR_CODES.md is missing: {missing}"


class TestTheMenusTheMessagesName:
    """A fix that names a menu which does not exist leaves the reader looking
    for it. Each of these was shown to members, and none is on any screen."""

    GONE = (
        "Settings → Integrations",
        "Roles & Positions",
        "Locations → Displays",
        "Settings → EVOC Levels",
        "Scheduling → Qualifications",
        "Scheduling → Position Names",
        "Settings > File Storage",
        "Settings > Drop Notifications",
        "Settings > Shift Reminders",
        "Settings → Close-out rules",
        "Settings → Position Names",
    )
    # The menu inside Zeffy's own site, which these messages also name.
    REAL = (
        "Zeffy's Settings → Integrations",
        "Settings → Integrations in Zeffy",
        "Members Administration → Settings → EVOC Levels",
    )

    def test_no_message_names_a_menu_that_does_not_exist(self):
        root = Path(__file__).resolve().parents[2]
        found = []
        for base, suffixes in (
            (root / "backend" / "app", {".py"}),
            (root / "frontend" / "src", {".ts", ".tsx"}),
        ):
            for path in base.rglob("*"):
                if path.suffix not in suffixes or ".test." in path.name:
                    continue
                # Adjacent string literals are one sentence on the screen.
                text = re.sub(
                    r"[\"'\s]*\n\s*[\"']?", " ", path.read_text(encoding="utf-8")
                )
                for real in self.REAL:
                    text = text.replace(real, "")
                found += [
                    f"{path.relative_to(root)}: {name}"
                    for name in self.GONE
                    if name in text
                ]
        assert found == []
