"""The Reports page sends a report to the department's Shared Drive as a Sheet.

The upload itself is replaced by a recorder (``test_google_sheets_export``
covers what it sends Drive); these tests hold the endpoint to the download's
gates, the department's own integration, and the audit row.
"""

import io
import json
import uuid
from typing import Any

import pytest
from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient
from openpyxl import load_workbook
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies import get_current_user
from app.api.prospect_privacy import get_hidden_prospect_ids
from app.api.v1.endpoints import reports as reports_endpoints
from app.core.database import get_db
from app.models.audit import AuditLog
from app.models.directory_account import GOOGLE_WORKSPACE_INTEGRATION
from app.models.integration import Integration
from app.models.user import User
from app.services.google_sheets_export import CreatedSheet, GoogleSheetsExportError
from app.services.report_tables import export_spec
from app.utils.org_timezone import resolve_org_today
from tests.minutes_support import _org, _user

pytestmark = [pytest.mark.integration]

FOLDER = "0AbCdEfGhIjKlMnOpQ"
SHEET_ID = "1SheetId_abcdefgh"
KEY = json.dumps(
    {
        "type": "service_account",
        "client_email": "reports@dept-project.iam.gserviceaccount.com",
        "private_key": "-----BEGIN PRIVATE KEY-----\nx\n-----END PRIVATE KEY-----\n",
        "token_uri": "https://oauth2.googleapis.com/token",
    }
)


class RecordingExporter:
    """Stands in for GoogleSheetsExporter; records what it would upload."""

    uploads: list[tuple[str, str, bytes]] = []
    fail_with: Exception | None = None

    def __init__(self, target: Any):
        self.target = target

    def upload(self, name: str, xlsx: bytes) -> CreatedSheet:
        if RecordingExporter.fail_with is not None:
            raise RecordingExporter.fail_with
        RecordingExporter.uploads.append((self.target.folder_id, name, xlsx))
        return CreatedSheet(
            file_id=SHEET_ID,
            url=f"https://docs.google.com/spreadsheets/d/{SHEET_ID}/edit",
        )


@pytest.fixture(autouse=True)
def _recorder(monkeypatch):
    RecordingExporter.uploads = []
    RecordingExporter.fail_with = None
    monkeypatch.setattr(reports_endpoints, "GoogleSheetsExporter", RecordingExporter)


def _client(db: AsyncSession, user: User) -> AsyncClient:
    app = FastAPI()
    app.include_router(reports_endpoints.router, prefix="/reports")
    app.dependency_overrides[get_current_user] = lambda: user
    app.dependency_overrides[get_db] = lambda: db
    app.dependency_overrides[get_hidden_prospect_ids] = lambda: set()
    return AsyncClient(
        transport=ASGITransport(app=app, raise_app_exceptions=False),
        base_url="http://test",
    )


async def _department(db: AsyncSession) -> str:
    return await _org(db, f"Gs-{uuid.uuid4().hex[:6]}")


async def _workspace(
    db: AsyncSession,
    org_id: str,
    *,
    folder: str | None = FOLDER,
    enabled: bool = True,
    status: str = "connected",
) -> Integration:
    config: dict[str, Any] = {"admin_email": "admin@dept.org", "domain": "dept.org"}
    if folder is not None:
        config["sheets_folder_id"] = folder
    integration = Integration(
        organization_id=org_id,
        integration_type=GOOGLE_WORKSPACE_INTEGRATION,
        name="Google Workspace",
        category="Access Control",
        status=status,
        enabled=enabled,
        config=config,
    )
    integration.set_secret("service_account_key", KEY)
    db.add(integration)
    await db.flush()
    return integration


async def _audit_rows(db: AsyncSession, user: User) -> list[AuditLog]:
    result = await db.execute(
        select(AuditLog).where(
            AuditLog.event_type == "report_exported",
            AuditLog.user_id == str(user.id),
        )
    )
    return list(result.scalars().all())


async def _send(db: AsyncSession, user: User, body: dict[str, Any]):
    async with _client(db, user) as client:
        return await client.post("/reports/export/google-sheets", json=body)


async def _status(db: AsyncSession, user: User) -> bool:
    async with _client(db, user) as client:
        response = await client.get("/reports/export/google-sheets/status")
    assert response.status_code == 200, response.text
    return bool(response.json()["available"])


async def test_the_roster_becomes_a_sheet_in_the_folder_and_is_audited(
    db_session: AsyncSession,
):
    org_id = await _department(db_session)
    await _workspace(db_session, org_id)
    officer = await _user(
        db_session, org_id, "Officer", ["reports.view", "members.view"]
    )
    await _user(db_session, org_id, "=HYPERLINK(1)", [])

    response = await _send(db_session, officer, {"report_type": "member_roster"})

    assert response.status_code == 200, response.text
    body = response.json()
    assert body["file_id"] == SHEET_ID
    assert body["url"] == f"https://docs.google.com/spreadsheets/d/{SHEET_ID}/edit"
    ((folder, name, xlsx),) = RecordingExporter.uploads
    today = await resolve_org_today(db_session, org_id)
    assert folder == FOLDER
    assert name == f"member_roster_{today.isoformat()}"
    sheet = load_workbook(io.BytesIO(xlsx)).active
    rows = list(sheet.iter_rows(values_only=True))
    assert list(rows[0]) == [
        c["header"] for c in export_spec()["member_roster"]["columns"]
    ]
    formula_cells = [
        r[0] for r in sheet.iter_rows(min_row=2) if r[0].value == "=HYPERLINK(1)"
    ]
    assert [c.data_type for c in formula_cells] == ["s"]
    assert body["row_count"] == len(rows) - 1
    (row,) = await _audit_rows(db_session, officer)
    assert row.organization_id == org_id
    assert row.event_data == {
        "report_type": "member_roster",
        "format": "google_sheets",
        "saved_report_id": None,
        "start_date": None,
        "end_date": None,
        "filter_keys": [],
        "row_count": len(rows) - 1,
        "drive_file_id": SHEET_ID,
    }


async def test_a_sheet_still_needs_the_source_permission(db_session: AsyncSession):
    org_id = await _department(db_session)
    await _workspace(db_session, org_id)
    officer = await _user(db_session, org_id, "Officer", ["reports.view"])

    response = await _send(db_session, officer, {"report_type": "member_roster"})

    assert response.status_code == 403
    assert RecordingExporter.uploads == []
    assert await _audit_rows(db_session, officer) == []


async def test_without_a_reports_folder_nothing_is_sent(db_session: AsyncSession):
    org_id = await _department(db_session)
    await _workspace(db_session, org_id, folder=None)
    officer = await _user(db_session, org_id, "Officer", ["reports.view"])

    response = await _send(db_session, officer, {"report_type": "event_attendance"})

    assert response.status_code == 409
    assert "not set up" in response.json()["detail"]
    assert RecordingExporter.uploads == []
    assert await _audit_rows(db_session, officer) == []
    assert await _status(db_session, officer) is False


@pytest.mark.parametrize(
    "state", [{"enabled": False}, {"status": "available"}, {"status": "error"}]
)
async def test_a_disconnected_integration_offers_no_sheets(
    db_session: AsyncSession, state: dict[str, Any]
):
    org_id = await _department(db_session)
    await _workspace(db_session, org_id, **state)
    officer = await _user(db_session, org_id, "Officer", ["reports.view"])

    assert await _status(db_session, officer) is False
    response = await _send(db_session, officer, {"report_type": "event_attendance"})
    assert response.status_code == 409


async def test_another_departments_folder_is_never_used(db_session: AsyncSession):
    other = await _department(db_session)
    await _workspace(db_session, other)
    org_id = await _department(db_session)
    officer = await _user(db_session, org_id, "Officer", ["reports.view"])

    assert await _status(db_session, officer) is False
    response = await _send(db_session, officer, {"report_type": "event_attendance"})
    assert response.status_code == 409
    assert RecordingExporter.uploads == []


async def test_a_connected_folder_is_offered(db_session: AsyncSession):
    org_id = await _department(db_session)
    await _workspace(db_session, org_id)
    officer = await _user(db_session, org_id, "Officer", ["reports.view"])

    assert await _status(db_session, officer) is True


async def test_a_drive_failure_is_reported_and_leaves_no_audit_row(
    db_session: AsyncSession,
):
    org_id = await _department(db_session)
    await _workspace(db_session, org_id)
    officer = await _user(db_session, org_id, "Officer", ["reports.view"])
    RecordingExporter.fail_with = GoogleSheetsExportError(
        "Google Drive did not accept the report (HTTP 500)."
    )

    response = await _send(db_session, officer, {"report_type": "event_attendance"})

    assert response.status_code == 502
    assert response.json()["detail"] == (
        "Google Drive did not accept the report (HTTP 500)."
    )
    assert await _audit_rows(db_session, officer) == []


async def test_a_request_must_name_one_report(db_session: AsyncSession):
    org_id = await _department(db_session)
    await _workspace(db_session, org_id)
    officer = await _user(db_session, org_id, "Officer", ["reports.view"])

    response = await _send(db_session, officer, {})

    assert response.status_code == 422
    assert RecordingExporter.uploads == []
