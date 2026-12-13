"""Send a report to the department's Google Shared Drive as a Google Sheet.

The Google Workspace integration's service-account key signs in **as the
service account itself**, with no ``subject``: no domain-wide delegation is
used or needed here, and none is added. The account reaches a folder only
because an administrator added it to that folder's Shared Drive (Contributor
or higher), which is the same bounding ``google_drive_storage`` relies on
(Decision 32 in ``docs/FILE_STORAGE_HARDENING.md``). Delegation would be the
wrong tool: Google grants a delegated scope to the key, not to one subject,
so a Drive scope there would let a leaked key read every user's Drive.

The workbook uploaded is the one the Excel download serves, and Drive
converts it to a native Sheet on the way in. Text cells in that workbook are
stored as strings, never formulas (``render_report_xlsx``), so a member named
``=IMPORTXML(...)`` arrives as text.

**A create is never retried.** Drive's idempotent upload, a pre-generated id
that makes a repeat answer 409, is documented as unsupported for an upload
that converts to a Google Workspace type, so a retry after a lost response
could leave two sheets. The officer sees the failure and decides; each sheet
that is made is audited with its Drive file id.
"""

import json
from dataclasses import dataclass
from typing import TYPE_CHECKING, Any, Mapping, Optional
from uuid import uuid4

from loguru import logger

from app.services.google_drive_storage import DRIVE_API, DRIVE_ID, SCOPES, UPLOAD_API
from app.services.report_export import XLSX_MEDIA_TYPE

if TYPE_CHECKING:
    from app.models.integration import Integration

SHEET_MIME = "application/vnd.google-apps.spreadsheet"
FOLDER_MIME = "application/vnd.google-apps.folder"
SHEET_URL = "https://docs.google.com/spreadsheets/d/{}/edit"
# Connect, read. The read allowance is what bounds the whole request: the
# deployment's nginx gives up on the backend at 60 seconds
# (frontend/nginx.conf), and the report has to be re-run and rendered before
# the upload starts. Past that, the officer would see a timeout for a sheet
# Drive may still go on to make.
_TIMEOUT = (5, 40)
# Drive's own limit on a name is far higher; a sheet's title past this is
# unreadable in the Drive list anyway.
_MAX_NAME = 200


class GoogleSheetsExportError(Exception):
    """A failure whose message is written here and safe to show.

    Never built from Google's response, which can echo request detail.
    """


@dataclass(frozen=True)
class SheetsTarget:
    service_account_info: Mapping[str, Any]
    folder_id: str

    @property
    def account_email(self) -> str:
        return str(self.service_account_info.get("client_email") or "")


@dataclass(frozen=True)
class CreatedSheet:
    file_id: str
    url: str


def folder_id_of(config: Optional[Mapping[str, Any]]) -> Optional[str]:
    """The reports folder a google-workspace config names, if any."""
    value = (config or {}).get("sheets_folder_id")
    return value.strip() if isinstance(value, str) and value.strip() else None


def target_for(integration: "Integration") -> Optional[SheetsTarget]:
    """Where *integration* sends reports, or None when no folder is set.

    Raises :class:`GoogleSheetsExportError` when a folder is set but the
    stored key cannot be used.
    """
    folder_id = folder_id_of(integration.config)
    if folder_id is None:
        return None
    if not DRIVE_ID.match(folder_id):
        raise GoogleSheetsExportError("The reports folder ID is not valid.")
    raw_key = integration.get_secret("service_account_key")
    try:
        info = json.loads(raw_key) if raw_key else None
    except ValueError:
        info = None
    if (
        not isinstance(info, dict)
        or info.get("type") != "service_account"
        or not info.get("client_email")
        or not info.get("private_key")
    ):
        raise GoogleSheetsExportError(
            "The Google Workspace service-account key is missing or unreadable."
        )
    return SheetsTarget(service_account_info=info, folder_id=folder_id)


def _session(target: SheetsTarget) -> Any:
    from google.auth.transport.requests import AuthorizedSession
    from google.oauth2 import service_account

    # No subject: the account acts as itself, so it reaches only the Shared
    # Drives it is a member of.
    credentials = service_account.Credentials.from_service_account_info(
        dict(target.service_account_info), scopes=list(SCOPES)
    )
    return AuthorizedSession(credentials)


class GoogleSheetsExporter:
    """Every method blocks: callers run it through ``asyncio.to_thread``."""

    def __init__(self, target: SheetsTarget, session: Any = None):
        self.target = target
        self._session = session or _session(target)

    def _request(self, method: str, url: str, action: str, **kwargs: Any) -> Any:
        params = dict(kwargs.pop("params", {}) or {})
        params["supportsAllDrives"] = "true"
        try:
            return self._session.request(
                method, url, params=params, timeout=_TIMEOUT, **kwargs
            )
        except Exception as exc:
            from google.auth.exceptions import RefreshError

            # Type only: a token error's text can carry the key's client id.
            logger.warning(
                "Google Sheets export {} failed: {}", action, type(exc).__name__
            )
            if isinstance(exc, RefreshError):
                raise GoogleSheetsExportError(
                    "Google refused the service-account key. Check that the key "
                    "has not been deleted or disabled in Google Cloud."
                ) from exc
            raise GoogleSheetsExportError("Google Drive could not be reached.") from exc

    @staticmethod
    def _log_status(action: str, response: Any) -> None:
        # The status alone: Drive's error body can echo the request.
        logger.warning(
            "Google Sheets export {} failed: HTTP {}", action, response.status_code
        )

    def check_folder(self) -> str:
        """Confirm the folder is in a Shared Drive and the account can add to
        it. Read-only. Returns a message for the connection test."""
        response = self._request(
            "GET",
            f"{DRIVE_API}/files/{self.target.folder_id}",
            "folder check",
            params={
                "fields": "id,name,mimeType,driveId,trashed,capabilities/canAddChildren"
            },
        )
        account = self.target.account_email
        if response.status_code == 404:
            self._log_status("folder check", response)
            raise GoogleSheetsExportError(
                "The reports folder was not found. Check the folder ID, and add "
                f"{account} to its Shared Drive as a Contributor."
            )
        if response.status_code != 200:
            self._log_status("folder check", response)
            raise GoogleSheetsExportError(
                f"Google Drive refused the folder check (HTTP {response.status_code})."
            )
        meta = response.json()
        if meta.get("mimeType") != FOLDER_MIME or meta.get("trashed"):
            raise GoogleSheetsExportError(
                "The reports folder ID names a file or a trashed folder, not a folder."
            )
        # A service account cannot own files, so a folder in somebody's My
        # Drive would refuse every upload; only a Shared Drive works.
        if not meta.get("driveId"):
            raise GoogleSheetsExportError(
                "The reports folder is in a personal My Drive. Use a folder in a "
                f"Shared Drive, and add {account} to that drive as a Contributor."
            )
        if not (meta.get("capabilities") or {}).get("canAddChildren"):
            raise GoogleSheetsExportError(
                f"{account} can see the reports folder but cannot add to it. Give "
                "it Contributor access (or higher) on the Shared Drive."
            )
        name = str(meta.get("name") or "")[:_MAX_NAME]
        return f"Reports sent to Google Sheets go to the folder {name!r}."

    def upload(self, name: str, xlsx: bytes) -> CreatedSheet:
        """Create a Google Sheet from *xlsx* in the reports folder."""
        metadata = {
            "name": name[:_MAX_NAME],
            "parents": [self.target.folder_id],
            "mimeType": SHEET_MIME,
        }
        boundary = f"logbook-{uuid4().hex}"
        body = (
            (
                f"--{boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n"
                f"{json.dumps(metadata)}\r\n--{boundary}\r\n"
                f"Content-Type: {XLSX_MEDIA_TYPE}\r\n\r\n"
            ).encode()
            + xlsx
            + f"\r\n--{boundary}--\r\n".encode()
        )
        response = self._request(
            "POST",
            f"{UPLOAD_API}/files",
            "upload",
            params={"uploadType": "multipart", "fields": "id"},
            data=body,
            headers={"Content-Type": f"multipart/related; boundary={boundary}"},
        )
        if response.status_code in (403, 404):
            self._log_status("upload", response)
            raise GoogleSheetsExportError(
                "Google Drive refused the report. Ask an administrator to run "
                "Test on the Google Workspace integration."
            )
        if response.status_code != 200:
            self._log_status("upload", response)
            raise GoogleSheetsExportError(
                f"Google Drive did not accept the report (HTTP {response.status_code})."
            )
        file_id = response.json().get("id")
        if not isinstance(file_id, str) or not DRIVE_ID.match(file_id):
            raise GoogleSheetsExportError("Google Drive returned no usable file id.")
        return CreatedSheet(file_id=file_id, url=SHEET_URL.format(file_id))
