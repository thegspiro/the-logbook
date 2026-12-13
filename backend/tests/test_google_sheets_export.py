"""The Google Sheets exporter, against a recorded stand-in for Drive.

No test here reaches Google: the session is a fake that records each request
and answers as Drive's documentation says it does. What is checked is what
the exporter asks for (a Shared Drive upload converted to a Sheet, no
delegation subject) and how it reads each answer.
"""

import io
import json
from types import SimpleNamespace
from typing import Any, Optional

import pytest
from openpyxl import load_workbook
from pydantic import ValidationError

from app.schemas.integration import GoogleWorkspaceConfig
from app.services import google_sheets_export
from app.services.google_sheets_export import (
    SHEET_MIME,
    GoogleSheetsExporter,
    GoogleSheetsExportError,
    SheetsTarget,
    folder_id_of,
    target_for,
)
from app.services.report_export import XLSX_MEDIA_TYPE, render_report_xlsx
from app.services.report_tables import ExportColumn, ExportTable

pytestmark = [pytest.mark.unit]

FOLDER = "0AbCdEfGhIjKlMnOpQ"
ACCOUNT = "reports@dept-project.iam.gserviceaccount.com"
KEY = {
    "type": "service_account",
    "client_email": ACCOUNT,
    "private_key": "-----BEGIN PRIVATE KEY-----\nx\n-----END PRIVATE KEY-----\n",
    "token_uri": "https://oauth2.googleapis.com/token",
}


class FakeResponse:
    def __init__(self, status_code: int, payload: Optional[dict[str, Any]] = None):
        self.status_code = status_code
        self._payload = payload or {}
        self.text = json.dumps(self._payload)

    def json(self) -> dict[str, Any]:
        return self._payload


class FakeSession:
    def __init__(self, *responses: Any):
        self.responses = list(responses)
        self.calls: list[dict[str, Any]] = []

    def request(self, method: str, url: str, **kwargs: Any) -> Any:
        self.calls.append({"method": method, "url": url, **kwargs})
        answer = self.responses.pop(0)
        if isinstance(answer, BaseException):
            raise answer
        return answer


def _exporter(*responses: Any) -> tuple[GoogleSheetsExporter, FakeSession]:
    session = FakeSession(*responses)
    return GoogleSheetsExporter(SheetsTarget(KEY, FOLDER), session=session), session


def _multipart_parts(body: bytes) -> tuple[dict[str, Any], bytes]:
    boundary = body.split(b"\r\n", 1)[0]
    parts = [p for p in body.split(boundary) if p.strip(b"-\r\n")]
    metadata = json.loads(parts[0].split(b"\r\n\r\n", 1)[1].strip())
    media_head, media = parts[1].split(b"\r\n\r\n", 1)
    assert f"Content-Type: {XLSX_MEDIA_TYPE}".encode() in media_head
    return metadata, media.rstrip(b"\r\n")


def _workbook() -> bytes:
    table = ExportTable(
        report_type="member_roster",
        title="Member Roster",
        columns=[ExportColumn("first_name", "First name")],
        rows=[{"first_name": "=IMPORTXML(1)"}],
    )
    return render_report_xlsx(table)


class TestUpload:
    def test_the_workbook_goes_to_the_folder_as_a_sheet_in_a_shared_drive(self):
        exporter, session = _exporter(FakeResponse(200, {"id": "1SheetId_abcdef"}))
        workbook = _workbook()

        created = exporter.upload("member_roster_2026-12-12", workbook)

        assert created.file_id == "1SheetId_abcdef"
        assert (
            created.url == "https://docs.google.com/spreadsheets/d/1SheetId_abcdef/edit"
        )
        (call,) = session.calls
        assert call["method"] == "POST"
        assert call["url"] == "https://www.googleapis.com/upload/drive/v3/files"
        # Drive must answer inside nginx's 60-second proxy limit, with time
        # left for the report's re-run, or a made sheet reads as a failure.
        connect, read = call["timeout"]
        assert connect + read <= 45
        assert call["params"] == {
            "uploadType": "multipart",
            "fields": "id",
            "supportsAllDrives": "true",
        }
        metadata, media = _multipart_parts(call["data"])
        assert metadata == {
            "name": "member_roster_2026-12-12",
            "parents": [FOLDER],
            "mimeType": SHEET_MIME,
        }
        assert media == workbook
        # The formula-shaped name reaches Drive as a string cell, not a formula.
        cell = load_workbook(io.BytesIO(media))["Member Roster"]["A2"]
        assert cell.data_type == "s"
        assert cell.value == "=IMPORTXML(1)"

    @pytest.mark.parametrize("status_code", [403, 404])
    def test_a_refusal_points_at_the_integrations_test(self, status_code):
        exporter, _ = _exporter(
            FakeResponse(status_code, {"error": {"message": "x@y"}})
        )
        with pytest.raises(GoogleSheetsExportError) as raised:
            exporter.upload("r", b"wb")
        assert "run Test on the Google Workspace integration" in str(raised.value)
        assert "x@y" not in str(raised.value)

    def test_a_server_error_names_only_its_status(self):
        exporter, session = _exporter(FakeResponse(500, {"error": "secret detail"}))
        with pytest.raises(GoogleSheetsExportError) as raised:
            exporter.upload("r", b"wb")
        assert str(raised.value) == "Google Drive did not accept the report (HTTP 500)."
        # Never retried: a converted upload cannot be made idempotent.
        assert len(session.calls) == 1

    def test_an_answer_without_a_usable_id_is_a_failure(self):
        exporter, _ = _exporter(FakeResponse(200, {"id": "../../x"}))
        with pytest.raises(GoogleSheetsExportError):
            exporter.upload("r", b"wb")

    def test_an_unreachable_drive_is_reported_without_its_exception_text(self):
        exporter, _ = _exporter(ConnectionError("proxy said secret"))
        with pytest.raises(GoogleSheetsExportError) as raised:
            exporter.upload("r", b"wb")
        assert str(raised.value) == "Google Drive could not be reached."

    def test_a_refused_key_says_so(self):
        from google.auth.exceptions import RefreshError

        exporter, _ = _exporter(RefreshError("invalid_grant: client 1234"))
        with pytest.raises(GoogleSheetsExportError) as raised:
            exporter.upload("r", b"wb")
        assert "refused the service-account key" in str(raised.value)
        assert "1234" not in str(raised.value)

    def test_a_long_name_is_cut_to_the_limit(self):
        exporter, session = _exporter(FakeResponse(200, {"id": "1SheetId_abcdef"}))
        exporter.upload("n" * 500, b"wb")
        metadata, _ = _multipart_parts(session.calls[0]["data"])
        assert len(metadata["name"]) == 200


def _folder(**overrides: Any) -> FakeResponse:
    meta = {
        "id": FOLDER,
        "name": "Reports",
        "mimeType": "application/vnd.google-apps.folder",
        "driveId": "0ADriveId123",
        "trashed": False,
        "capabilities": {"canAddChildren": True},
    }
    meta.update(overrides)
    return FakeResponse(200, meta)


class TestCheckFolder:
    def test_a_writable_shared_drive_folder_passes_and_is_named(self):
        exporter, session = _exporter(_folder())
        assert exporter.check_folder() == (
            "Reports sent to Google Sheets go to the folder 'Reports'."
        )
        (call,) = session.calls
        assert call["method"] == "GET"
        assert call["url"].endswith(f"/drive/v3/files/{FOLDER}")
        assert call["params"]["supportsAllDrives"] == "true"
        assert "capabilities/canAddChildren" in call["params"]["fields"]

    def test_a_missing_folder_names_the_account_to_add(self):
        exporter, _ = _exporter(FakeResponse(404))
        with pytest.raises(GoogleSheetsExportError) as raised:
            exporter.check_folder()
        assert ACCOUNT in str(raised.value)

    def test_a_folder_in_a_personal_drive_is_refused(self):
        exporter, _ = _exporter(_folder(driveId=None))
        with pytest.raises(GoogleSheetsExportError) as raised:
            exporter.check_folder()
        assert "personal My Drive" in str(raised.value)

    def test_read_only_access_is_refused(self):
        exporter, _ = _exporter(_folder(capabilities={"canAddChildren": False}))
        with pytest.raises(GoogleSheetsExportError) as raised:
            exporter.check_folder()
        assert "cannot add to it" in str(raised.value)

    @pytest.mark.parametrize(
        "overrides",
        [{"mimeType": "application/vnd.google-apps.spreadsheet"}, {"trashed": True}],
    )
    def test_a_file_or_a_trashed_folder_is_refused(self, overrides):
        exporter, _ = _exporter(_folder(**overrides))
        with pytest.raises(GoogleSheetsExportError):
            exporter.check_folder()


def _integration(config: dict[str, Any], key: Optional[str]) -> Any:
    return SimpleNamespace(config=config, get_secret=lambda name: key)


class TestTarget:
    def test_no_folder_means_no_target(self):
        assert target_for(_integration({}, json.dumps(KEY))) is None
        assert folder_id_of({"sheets_folder_id": "  "}) is None

    def test_a_folder_and_a_key_make_a_target(self):
        target = target_for(
            _integration({"sheets_folder_id": f" {FOLDER} "}, json.dumps(KEY))
        )
        assert target is not None
        assert target.folder_id == FOLDER
        assert target.account_email == ACCOUNT

    @pytest.mark.parametrize("key", [None, "not json", json.dumps({"type": "user"})])
    def test_an_unusable_key_is_reported(self, key):
        with pytest.raises(GoogleSheetsExportError):
            target_for(_integration({"sheets_folder_id": FOLDER}, key))

    def test_a_malformed_stored_folder_is_reported(self):
        with pytest.raises(GoogleSheetsExportError):
            target_for(_integration({"sheets_folder_id": "a/b"}, json.dumps(KEY)))

    def test_the_session_signs_in_as_the_account_itself(self, monkeypatch):
        seen: dict[str, Any] = {}

        def from_info(info: Any, **kwargs: Any) -> str:
            seen.update(kwargs)
            return "credentials"

        from google.oauth2 import service_account

        monkeypatch.setattr(
            service_account.Credentials, "from_service_account_info", from_info
        )
        google_sheets_export._session(SheetsTarget(KEY, FOLDER))
        # No subject: domain-wide delegation is neither used nor needed.
        assert seen == {"scopes": ["https://www.googleapis.com/auth/drive"]}


class TestConfig:
    BASE = {"admin_email": "admin@dept.org", "domain": "dept.org"}

    def test_the_folder_is_optional_and_a_blank_clears_it(self):
        assert GoogleWorkspaceConfig(**self.BASE).sheets_folder_id is None
        config = GoogleWorkspaceConfig(**self.BASE, sheets_folder_id="  ")
        assert config.sheets_folder_id is None
        assert config.model_dump(exclude_unset=True)["sheets_folder_id"] is None

    def test_a_folder_id_is_trimmed(self):
        config = GoogleWorkspaceConfig(**self.BASE, sheets_folder_id=f" {FOLDER} ")
        assert config.sheets_folder_id == FOLDER

    @pytest.mark.parametrize(
        "value",
        ["https://drive.google.com/drive/folders/abc", "short", "a b c d e f g"],
    )
    def test_anything_but_an_id_is_refused(self, value):
        with pytest.raises(ValidationError):
            GoogleWorkspaceConfig(**self.BASE, sheets_folder_id=value)


class TestConnectionTest:
    """Google Workspace's Test adds the folder check only when one is set."""

    async def test_without_a_folder_the_directory_message_is_unchanged(self):
        from app.services.integration_services import _check_sheets_folder

        message = await _check_sheets_folder(
            _integration({}, json.dumps(KEY)), "Connected to Google Workspace."
        )
        assert message == "Connected to Google Workspace."

    async def test_a_working_folder_is_named_after_the_directory(self, monkeypatch):
        from app.services.integration_services import _check_sheets_folder

        monkeypatch.setattr(
            GoogleSheetsExporter, "__init__", lambda self, target, session=None: None
        )
        monkeypatch.setattr(
            GoogleSheetsExporter, "check_folder", lambda self: "Folder 'Reports'."
        )
        message = await _check_sheets_folder(
            _integration({"sheets_folder_id": FOLDER}, json.dumps(KEY)),
            "Connected to Google Workspace.",
        )
        assert message == "Connected to Google Workspace. Folder 'Reports'."

    async def test_a_broken_folder_fails_the_test_and_says_accounts_work(
        self, monkeypatch
    ):
        from app.services.integration_services import _check_sheets_folder

        def refuse(self: Any) -> str:
            raise GoogleSheetsExportError("The reports folder was not found.")

        monkeypatch.setattr(
            GoogleSheetsExporter, "__init__", lambda self, target, session=None: None
        )
        monkeypatch.setattr(GoogleSheetsExporter, "check_folder", refuse)
        with pytest.raises(Exception, match="reports folder is not") as raised:
            await _check_sheets_folder(
                _integration({"sheets_folder_id": FOLDER}, json.dumps(KEY)),
                "Connected to Google Workspace.",
            )
        # A bare Exception is what the test endpoint shows as written.
        assert type(raised.value) is Exception
        assert str(raised.value) == (
            "Connected to Google Workspace. Account creation is connected, but "
            "the Google Sheets reports folder is not: The reports folder was not "
            "found."
        )
