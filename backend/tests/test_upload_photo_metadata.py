"""Member uploads keep no photo location: every upload path but History's.

Owner decision of 2026-12-02, extending the waiver photos of 2026-11-26: a
JPEG or PNG a member uploads is stored without its EXIF, GPS, XMP or other
metadata, losslessly (``app/utils/photo_metadata.py``); a WebP or GIF too,
since the owner decision of 2026-12-09, on each path whose allowlist takes
it; and a HEIC, by the decision of the same day, converted to a JPEG named
``.jpg`` with none of its metadata, as a waiver photo is, on every path.
Pinned here:

* ``FileStorageService.photo_for_storage`` and the
  ``drop_photo_metadata`` switch on ``store_upload``, against a real write to
  a temporary uploads volume: the type is detected from the bytes; the
  member's original is malware-scanned before it is stripped and the stripped
  file again as it is stored, so the size and hash describe the file kept; a
  PDF is stored byte for byte; an image that cannot be walked is a 400
  and nothing is written; with no scanner, nothing is stripped. Without the
  switch the bytes are kept as filed, which is what History's originals rely
  on.
* Each upload path, through its own endpoint or service function: the bytes
  that reach ``store_bytes`` (which scans, hashes and writes exactly what it
  is given) are the stripped photo, the converted HEIC under a ``.jpg`` name
  and rules that refuse HEIC, the PDF as filed, or nothing at all for an
  unreadable photo. Each path's surroundings (the record it files against) are
  stood in for, the way that path's existing tests do; the capture stops the
  request at the store, so nothing after it is exercised here.
* An AST sweep: every ``store_upload`` call in ``app/`` drops photo metadata,
  and ``store_bytes`` is called only by the paths named below with the reason
  each keeps or strips the bytes itself.
"""

import ast
import base64
import functools
import hashlib
import io
from datetime import date
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock
from uuid import UUID, uuid4

import pytest
from fastapi import HTTPException, Response, UploadFile
from PIL import Image
from starlette.datastructures import Headers

from app.api.public import portal
from app.api.v1.endpoints import (
    apparatus,
    documents,
    email_templates,
    events,
    facilities,
    finance,
    knowledge_tests,
    membership_pipeline,
    reimbursement_requests,
    training_enhancements,
    training_submissions,
)
from app.core.error_codes import CodedHTTPException, ErrorCode
from app.models.reimbursement_request import ReimbursementRequestStatus
from app.services import file_storage_service
from app.services.equipment_check_service import EquipmentCheckService
from app.services.file_storage_service import FileStorageService, StorageArea
from app.services.membership_pipeline_service import MembershipPipelineService
from app.services.minutes_record_service import MinutesRecordService
from app.utils.heic_to_jpeg import UNREADABLE as HEIC_UNREADABLE
from app.utils.mime_validation import detect_mime_type
from app.utils.photo_metadata import strip_photo_metadata
from tests.test_file_access_hardening import _db_returning

pytestmark = pytest.mark.unit

FIXTURES = Path(__file__).resolve().parent / "fixtures" / "photo-metadata"
JPEG = (FIXTURES / "everything.jpg").read_bytes()
PNG = (FIXTURES / "everything.png").read_bytes()
WEBP = (FIXTURES / "everything.webp").read_bytes()
GIF = (FIXTURES / "everything.gif").read_bytes()
HEIC_FIXTURES = FIXTURES.parent / "heic"
#: EXIF orientation 6 and a GPS block; the XMP one adds GPS in XMP too.
HEIC = (HEIC_FIXTURES / "oriented-gps.heic").read_bytes()
HEIC_XMP = (HEIC_FIXTURES / "gps-xmp-icc.heic").read_bytes()
#: An ``infe`` box version libheif does not support: the converter refuses it.
UNREADABLE_HEIC = (HEIC_FIXTURES / "corrupt-infe-v4.heic").read_bytes()
PDF = b"%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n"


def _jpeg_without_eoi() -> bytes:
    """libmagic calls this a JPEG; with no EOI the stripper cannot walk it."""
    buffer = io.BytesIO()
    Image.new("RGB", (8, 8), "red").save(buffer, "JPEG")
    return buffer.getvalue()[:-2]


UNREADABLE_JPEG = _jpeg_without_eoi()


def _gif_without_trailer() -> bytes:
    """libmagic calls this a GIF; with no trailer the stripper cannot walk
    it."""
    buffer = io.BytesIO()
    Image.new("RGB", (8, 8), "blue").save(buffer, "GIF")
    return buffer.getvalue()[:-1]


UNREADABLE_GIF = _gif_without_trailer()
GPS_IFD = 0x8825
ORG = str(uuid4())
APP_DIR = Path(__file__).resolve().parents[1] / "app"


def _user():
    return SimpleNamespace(
        id=str(uuid4()),
        organization_id=ORG,
        username="member",
        positions=[SimpleNamespace(permissions=["*"])],
        rank=None,
    )


def _upload(content: bytes, name: str, mime: str) -> UploadFile:
    return UploadFile(
        file=io.BytesIO(content),
        filename=name,
        headers=Headers({"content-type": mime}),
    )


def _has_no_metadata(stored: bytes, original: bytes) -> None:
    """GPS and every other EXIF tag but the orientation are gone, XMP is
    gone, and the decoded pixels are identical."""
    before = Image.open(io.BytesIO(original))
    after = Image.open(io.BytesIO(stored))
    assert len(before.getexif().get_ifd(GPS_IFD)) > 0
    assert len(after.getexif().get_ifd(GPS_IFD)) == 0
    assert set(after.getexif()) <= {0x0112}
    for xmp in (b"http://ns.adobe.com/xap/1.0/", b"XML:com.adobe.xmp"):
        assert xmp not in stored
    assert after.tobytes() == before.tobytes()


@pytest.fixture
def scans(monkeypatch):
    """Every malware scan, as ``(detected_mime, sha256)``."""
    seen: list = []

    async def _record(db, content, *, upload_kind, detected_mime, user, **_):
        seen.append((detected_mime, hashlib.sha256(content).hexdigest()))

    monkeypatch.setattr(file_storage_service, "reject_if_malicious", _record)
    return seen


# ---------------------------------------------------------------------------
# The helper, against a real write
# ---------------------------------------------------------------------------


@pytest.fixture
def uploads(tmp_path, monkeypatch):
    monkeypatch.setattr(file_storage_service, "UPLOADS_ROOT", str(tmp_path))
    monkeypatch.setattr(
        file_storage_service, "_load_settings", AsyncMock(return_value={})
    )
    file_storage_service.forget_org_storage()
    return tmp_path


def _written(root: Path) -> list[Path]:
    return [p for p in root.rglob("*") if p.is_file()]


async def _store(content, name, mime, *, drop=True):
    return await FileStorageService(None).store_upload(
        _upload(content, name, mime),
        organization_id=ORG,
        area=StorageArea.DOCUMENTS,
        rules=documents.DOCUMENT_FILE_RULES,
        user=_user(),
        record_id=str(uuid4()),
        upload_kind="document",
        drop_photo_metadata=drop,
    )


class TestTheHelper:
    @pytest.mark.parametrize(
        ("content", "name", "mime"),
        [(JPEG, "IMG_0001.jpg", "image/jpeg"), (PNG, "IMG_0002.png", "image/png")],
        ids=["jpeg", "png"],
    )
    async def test_a_photo_is_stored_without_its_metadata(
        self, uploads, scans, content, name, mime
    ):
        stored = await _store(content, name, mime)
        (path,) = _written(uploads)
        kept = await file_storage_service.read_bytes(str(path))
        assert kept == strip_photo_metadata(content, mime)
        _has_no_metadata(kept, content)
        digest = hashlib.sha256(kept).hexdigest()
        assert (stored.mime_type, stored.size, stored.sha256) == (
            mime,
            len(kept),
            digest,
        )
        # The original first, then the file kept.
        assert scans == [(mime, hashlib.sha256(content).hexdigest()), (mime, digest)]

    async def test_the_type_is_detected_not_claimed(self, uploads, scans):
        # A PNG sent as application/pdf is still a PNG, and still stripped.
        await _store(PNG, "IMG_0003.png", "application/pdf")
        (path,) = _written(uploads)
        assert await file_storage_service.read_bytes(str(path)) == (
            strip_photo_metadata(PNG, "image/png")
        )

    async def test_a_pdf_is_stored_byte_for_byte_and_scanned_once(self, uploads, scans):
        stored = await _store(PDF, "minutes.pdf", "application/pdf")
        (path,) = _written(uploads)
        assert await file_storage_service.read_bytes(str(path)) == PDF
        assert stored.sha256 == hashlib.sha256(PDF).hexdigest()
        assert scans == [("application/pdf", hashlib.sha256(PDF).hexdigest())]

    async def test_an_unreadable_photo_is_a_400_and_nothing_is_written(
        self, uploads, scans
    ):
        assert detect_mime_type(UNREADABLE_JPEG) == "image/jpeg"
        with pytest.raises(HTTPException) as refused:
            await _store(UNREADABLE_JPEG, "IMG_0004.jpg", "image/jpeg")
        assert refused.value.status_code == 400
        assert "couldn't read this photo" in refused.value.detail
        assert _written(uploads) == []

    async def test_with_no_scanner_nothing_is_stripped_or_written(
        self, uploads, monkeypatch
    ):
        stripped: list = []

        async def _unavailable(db, content, *, upload_kind, detected_mime, user, **_):
            raise CodedHTTPException(
                status_code=503,
                detail="Malware scanning is unavailable.",
                error_code=ErrorCode.UPLD_SCAN_UNAVAILABLE,
            )

        def _spy(content, mime_type):
            stripped.append(mime_type)
            return content

        monkeypatch.setattr(file_storage_service, "reject_if_malicious", _unavailable)
        monkeypatch.setattr(file_storage_service, "strip_photo_metadata", _spy)
        with pytest.raises(HTTPException) as refused:
            await _store(JPEG, "IMG_0005.jpg", "image/jpeg")
        assert refused.value.status_code == 503
        assert stripped == []
        assert _written(uploads) == []

    async def test_the_strip_runs_off_the_event_loop(self, uploads, scans, monkeypatch):
        threaded: list = []
        real = file_storage_service.asyncio.to_thread

        async def _to_thread(fn, *args, **kwargs):
            threaded.append(fn)
            return await real(fn, *args, **kwargs)

        monkeypatch.setattr(file_storage_service.asyncio, "to_thread", _to_thread)
        await _store(JPEG, "IMG_0006.jpg", "image/jpeg")
        assert file_storage_service.strip_photo_metadata in threaded

    async def test_without_the_switch_the_photo_is_kept_as_filed(self, uploads, scans):
        # What History's originals depend on: storing is not stripping.
        await _store(JPEG, "IMG_0007.jpg", "image/jpeg", drop=False)
        (path,) = _written(uploads)
        assert await file_storage_service.read_bytes(str(path)) == JPEG

    async def test_store_bytes_never_strips(self, uploads, scans):
        await FileStorageService(None).store_bytes(
            JPEG,
            original_name="IMG_0008.jpg",
            organization_id=ORG,
            area=StorageArea.DOCUMENTS,
            rules=documents.DOCUMENT_FILE_RULES,
            user=_user(),
        )
        (path,) = _written(uploads)
        assert await file_storage_service.read_bytes(str(path)) == JPEG


def _no_heic_metadata(jpeg: bytes) -> None:
    """A JPEG of the photo's size, with no EXIF and none of its GPS."""
    assert jpeg.startswith(b"\xff\xd8")
    image = Image.open(io.BytesIO(jpeg))
    assert image.format == "JPEG"
    assert len(image.getexif()) == 0
    for leaked in (b"GPS", b"38,53", b"77,10", b"http://ns.adobe.com"):
        assert leaked not in jpeg, leaked
    # Both fixtures are 32x16 pictures; the rotation they carry may stand
    # the JPEG on its side.
    assert sorted(image.size) == [16, 32]


class TestHeic:
    """Owner decision of 2026-12-09: a HEIC on these paths is converted to a
    JPEG with nothing of its metadata, as a waiver photo is."""

    @pytest.mark.parametrize("original", [HEIC, HEIC_XMP], ids=["exif", "xmp"])
    async def test_a_heic_is_stored_as_a_jpeg_named_for_one(
        self, uploads, scans, original
    ):
        stored = await _store(original, "IMG_0009.HEIC", "image/heic")
        (path,) = _written(uploads)
        assert path.suffix == ".jpg"
        kept = await file_storage_service.read_bytes(str(path))
        _no_heic_metadata(kept)
        assert (stored.mime_type, stored.extension, stored.original_name) == (
            "image/jpeg",
            ".jpg",
            "IMG_0009.jpg",
        )
        digest = hashlib.sha256(kept).hexdigest()
        assert (stored.size, stored.sha256) == (len(kept), digest)
        # The member's original first, then the file kept.
        assert scans == [
            ("image/heic", hashlib.sha256(original).hexdigest()),
            ("image/jpeg", digest),
        ]

    @pytest.mark.parametrize(
        ("name", "kept"),
        [("photo", "photo.jpg"), ("holiday.heif", "holiday.jpg")],
    )
    async def test_the_name_kept_says_jpeg(self, uploads, scans, name, kept):
        stored = await _store(HEIC, name, "image/heic")
        assert stored.original_name == kept

    async def test_an_unreadable_heic_is_a_400_and_nothing_is_written(
        self, uploads, scans
    ):
        with pytest.raises(HTTPException) as refused:
            await _store(UNREADABLE_HEIC, "IMG_0010.HEIC", "image/heic")
        # The converter's refusal, passed through: not a type refusal.
        assert refused.value.status_code == 400
        assert refused.value.detail == HEIC_UNREADABLE
        assert _written(uploads) == []

    async def test_a_heic_that_skipped_conversion_is_refused_not_kept(
        self, uploads, scans, monkeypatch
    ):
        """The rules a path stores under leave HEIC out, as the waiver
        path's do: if conversion were ever skipped, the HEIC is refused."""

        async def _skipped(content, max_bytes=None, **_kwargs):
            return content

        monkeypatch.setattr(file_storage_service, "heic_to_jpeg", _skipped)
        with pytest.raises(HTTPException) as refused:
            await _store(HEIC, "IMG_0011.HEIC", "image/heic")
        assert refused.value.status_code == 400
        assert "not allowed" in refused.value.detail
        assert _written(uploads) == []

    async def test_the_converters_503_passes_through(self, uploads, scans, monkeypatch):
        async def _busy(content, max_bytes=None, **_kwargs):
            raise CodedHTTPException(
                status_code=503,
                detail="Photos are being converted for other uploads.",
                error_code=ErrorCode.UPLD_VALIDATION_UNAVAILABLE,
                headers={"Retry-After": "15"},
            )

        monkeypatch.setattr(file_storage_service, "heic_to_jpeg", _busy)
        with pytest.raises(HTTPException) as refused:
            await _store(HEIC, "IMG_0013.HEIC", "image/heic")
        assert refused.value.status_code == 503
        assert refused.value.headers == {"Retry-After": "15"}
        assert _written(uploads) == []

    @pytest.mark.parametrize(
        "rules",
        [events.EVENT_ATTACHMENT_RULES, email_templates.EMAIL_ATTACHMENT_RULES],
        ids=["event", "email-template"],
    )
    @pytest.mark.parametrize("name", ["IMG_0014.HEIC", "IMG_0014.heif"])
    async def test_a_path_that_checks_the_extension_stores_the_jpg_name(
        self, uploads, scans, rules, name
    ):
        """Events and email templates keep a name's extension only when it
        matches the contents: the HEIC's own extension passes on upload, and
        the .jpg it is renamed to passes again as it is stored."""
        stored = await FileStorageService(None).store_upload(
            _upload(HEIC, name, "image/heic"),
            organization_id=ORG,
            area=StorageArea.EVENT_ATTACHMENTS,
            rules=rules,
            user=_user(),
            record_id=str(uuid4()),
            upload_kind="event_attachment",
            drop_photo_metadata=True,
        )
        (path,) = _written(uploads)
        assert (path.suffix, stored.extension, stored.mime_type) == (
            ".jpg",
            ".jpg",
            "image/jpeg",
        )
        assert stored.original_name == "IMG_0014.jpg"

    async def test_the_path_limit_is_handed_to_the_converter(
        self, uploads, scans, monkeypatch
    ):
        limits: list = []

        async def _record(content, max_bytes=None, **_kwargs):
            limits.append(max_bytes)
            buffer = io.BytesIO()
            Image.new("RGB", (4, 4)).save(buffer, "JPEG")
            return buffer.getvalue()

        monkeypatch.setattr(file_storage_service, "heic_to_jpeg", _record)
        await _store(HEIC, "IMG_0012.HEIC", "image/heic")
        assert limits == [documents.DOCUMENT_FILE_RULES.max_bytes]


# ---------------------------------------------------------------------------
# Each upload path
# ---------------------------------------------------------------------------


class _Stored(Exception):
    """Raised by the capture in place of the write: the request stops at the
    store."""


@pytest.fixture
def captured(monkeypatch, scans):
    """The bytes each path hands to ``store_bytes``. The keyword arguments
    of each call are kept on the list as ``.calls``."""
    seen = _Captured()

    async def _capture(self, content, **kwargs):
        seen.append(content)
        seen.calls.append(kwargs)
        raise _Stored

    monkeypatch.setattr(FileStorageService, "store_bytes", _capture)
    return seen


class _Captured(list):
    def __init__(self):
        super().__init__()
        self.calls: list = []


async def _self_report(monkeypatch, upload):
    await training_submissions._store_attachment_file(upload, _user(), None)


async def _training_record(monkeypatch, upload):
    record = SimpleNamespace(id="rec-1", voided_at=None, attachments=[])
    monkeypatch.setattr(
        training_enhancements,
        "_load_record_for_attachment",
        AsyncMock(return_value=record),
    )
    await training_enhancements.upload_record_attachment(
        "rec-1", file=upload, db=None, current_user=_user()
    )


async def _document(monkeypatch, upload):
    service = SimpleNamespace(
        general_folder=AsyncMock(return_value=SimpleNamespace(id=str(uuid4()))),
        can_access_folder=AsyncMock(return_value=True),
        is_in_history_tree=AsyncMock(return_value=False),
    )
    monkeypatch.setattr(documents, "DocumentsService", lambda db: service)
    await documents.upload_document(
        file=upload,
        name=None,
        description=None,
        folder_id=None,
        tags=None,
        db=None,
        current_user=_user(),
    )


async def _event_attachment(monkeypatch, upload):
    event = SimpleNamespace(id=str(uuid4()), organization_id=ORG, attachments=[])
    await events.upload_event_attachment(
        UUID(event.id), upload, None, _db_returning(event), _user()
    )


async def _prospect_document(monkeypatch, upload):
    await membership_pipeline.add_prospect_document(
        prospect_id=uuid4(),
        file=upload,
        document_type="id",
        step_id=None,
        db=None,
        current_user=_user(),
        access=None,
    )


async def _applicant_document(monkeypatch, upload):
    """The applicant's own upload, from their public status page."""
    for limiter in ("validate_ip_rate_limit", "_rate_limit_applicant_upload"):
        monkeypatch.setattr(portal, limiter, AsyncMock())
    monkeypatch.setattr(
        MembershipPipelineService,
        "applicant_upload_target",
        AsyncMock(
            return_value=(SimpleNamespace(id="pro-1", organization_id="org-1"), "Photo")
        ),
    )
    await portal.upload_application_document(
        request=SimpleNamespace(),
        response=Response(),
        token="a-status-token",
        document_type="Photo",
        stage_id="stage-1",
        file=upload,
        db=None,
    )


async def _email_attachment(monkeypatch, upload):
    template = SimpleNamespace(
        id="tpl-1", template_type="custom", allow_attachments=True
    )
    await email_templates.upload_attachment(
        template_id="tpl-1",
        file=upload,
        db=_db_returning(template),
        current_user=_user(),
    )


async def _minutes_attachment(monkeypatch, upload):
    service = MinutesRecordService(None)
    monkeypatch.setattr(
        service,
        "lock_minutes",
        AsyncMock(return_value=SimpleNamespace(id="min-1", status="draft")),
    )
    await service.store_minutes_attachment(
        "min-1", _user(), upload, "Treasurer's report", "report", None
    )


def _stand_in_apparatus(monkeypatch):
    monkeypatch.setattr(
        apparatus,
        "_apparatus_in_org",
        AsyncMock(return_value=SimpleNamespace(id=str(uuid4()))),
    )
    monkeypatch.setattr(
        apparatus,
        "_filing_folder",
        AsyncMock(return_value=SimpleNamespace(id=str(uuid4()))),
    )


async def _apparatus_photo(monkeypatch, upload):
    _stand_in_apparatus(monkeypatch)
    await apparatus.upload_apparatus_photo(
        "app-1",
        file=upload,
        title=None,
        description=None,
        photo_type=None,
        taken_at=None,
        is_primary=False,
        db=None,
        current_user=_user(),
    )


async def _apparatus_document(monkeypatch, upload):
    _stand_in_apparatus(monkeypatch)
    await apparatus.upload_apparatus_document(
        "app-1",
        file=upload,
        title="Registration",
        document_type="registration",
        description=None,
        expiration_date=None,
        document_date=None,
        db=None,
        current_user=_user(),
    )


async def _facility_file(monkeypatch, upload):
    monkeypatch.setattr(
        facilities,
        "FacilitiesService",
        lambda db: SimpleNamespace(
            get_facility=AsyncMock(
                return_value=SimpleNamespace(
                    id=str(uuid4()), name="Station 1", display_name="Station 1"
                )
            )
        ),
    )
    folder = SimpleNamespace(id=str(uuid4()))
    monkeypatch.setattr(
        facilities,
        "DocumentsService",
        lambda db: SimpleNamespace(
            ensure_facility_folder=AsyncMock(return_value=folder),
            ensure_facility_sub_folder=AsyncMock(return_value=folder),
        ),
    )
    await facilities._store_facility_file(
        None,
        _user(),
        str(uuid4()),
        upload,
        sub_folder="photos",
        rules=documents.DOCUMENT_FILE_RULES,
        upload_kind="facility_document",
    )


async def _finance_receipt(monkeypatch, upload):
    user = _user()
    receipt = await finance._prepare_receipt(None, upload, user)
    await finance._store_receipt(
        None, receipt, user, SimpleNamespace(id=str(uuid4())), "Receipt", "pr-1"
    )


def _stand_in_reimbursement(monkeypatch, lock=None):
    """The receipts folder and a draft request, in place of the database."""
    folder = SimpleNamespace(id=str(uuid4()))
    monkeypatch.setattr(
        reimbursement_requests,
        "DocumentsService",
        lambda db: SimpleNamespace(
            lock_finance_receipts_folder=lock or AsyncMock(return_value=folder)
        ),
    )
    draft = SimpleNamespace(
        id=str(uuid4()), status=ReimbursementRequestStatus.DRAFT, request_number="RR-1"
    )
    monkeypatch.setattr(
        reimbursement_requests,
        "ReimbursementRequestService",
        # A draft has no completion deadline, so the date the endpoint reads
        # for the deadline check does not matter here.
        lambda db: SimpleNamespace(
            get_request=AsyncMock(return_value=draft),
            today_for=AsyncMock(return_value=date(2026, 1, 15)),
        ),
    )


async def _reimbursement_document(monkeypatch, upload):
    _stand_in_reimbursement(monkeypatch)
    await reimbursement_requests.upload_reimbursement_document(
        "rr-1", file=upload, label="Syllabus", db=None, current_user=_user()
    )


async def _knowledge_test_evidence(monkeypatch, upload):
    question = {
        "id": "q-1",
        "question_type": "file_upload",
        "config": {"accepted_kinds": ["image", "document"], "max_files": 1},
    }
    attempt = SimpleNamespace(id="att-1", questions_snapshot=[question], answers={})
    monkeypatch.setattr(
        knowledge_tests,
        "_load_attempt",
        AsyncMock(return_value=(attempt, SimpleNamespace())),
    )
    monkeypatch.setattr(knowledge_tests, "_open_for_answers", AsyncMock())
    monkeypatch.setattr(
        knowledge_tests, "reserve_evidence_bytes", AsyncMock(return_value="r-1")
    )
    monkeypatch.setattr(knowledge_tests, "_release_reservation", AsyncMock())
    await knowledge_tests.upload_evidence(
        uuid4(),
        "q-1",
        file=upload,
        db=SimpleNamespace(commit=AsyncMock()),
        current_user=_user(),
    )


PATHS = {
    "training self-report": _self_report,
    "training record attachment": _training_record,
    "document": _document,
    "event attachment": _event_attachment,
    "prospect document": _prospect_document,
    "applicant's own document": _applicant_document,
    "email template attachment": _email_attachment,
    "minutes attachment": _minutes_attachment,
    "apparatus photo": _apparatus_photo,
    "apparatus document": _apparatus_document,
    "facility file": _facility_file,
    "finance receipt": _finance_receipt,
    "reimbursement request file": _reimbursement_document,
    "knowledge test evidence": _knowledge_test_evidence,
}

# Paths whose allowlist has no PDF: the apparatus photo takes JPEG, PNG,
# GIF and WebP only, all of them stripped, so it has nothing stored as filed.
IMAGE_ONLY = {"apparatus photo"}
#: Which of WebP and GIF each path's allowlist takes (owner decision of
#: 2026-12-09 strips both). Checked both ways below: a listed type is
#: stripped, an unlisted one is refused as not allowed.
WEBP_GIF = {
    "training self-report": set(),
    "training record attachment": {"webp", "gif"},
    "document": {"webp", "gif"},
    "event attachment": {"gif"},
    "prospect document": {"gif"},
    "applicant's own document": set(),
    "email template attachment": {"gif"},
    "minutes attachment": {"webp", "gif"},
    "apparatus photo": {"webp", "gif"},
    "apparatus document": {"webp", "gif"},
    "facility file": {"webp", "gif"},
    "finance receipt": {"webp", "gif"},
    "reimbursement request file": {"webp", "gif"},
    "knowledge test evidence": {"webp"},
}
WEBP_GIF_UPLOADS = {
    "webp": (WEBP, "IMG_0104.webp", "image/webp"),
    "gif": (GIF, "IMG_0105.gif", "image/gif"),
}
LEFTOVERS = [b"MARKER", b"http://ns.adobe.com", b"XMP DataXMP", b"GPS", b"TRAILER"]


def _frames(content: bytes) -> list:
    image = Image.open(io.BytesIO(content))
    frames = []
    for index in range(getattr(image, "n_frames", 1)):
        image.seek(index)
        frames.append(image.convert("RGBA").tobytes())
    return frames


@pytest.mark.parametrize("path", sorted(PATHS))
class TestEveryUploadPath:
    @pytest.mark.parametrize(
        ("content", "name", "mime"),
        [(JPEG, "IMG_0101.jpg", "image/jpeg"), (PNG, "IMG_0102.png", "image/png")],
        ids=["jpeg", "png"],
    )
    async def test_a_photo_reaches_storage_without_its_metadata(
        self, monkeypatch, captured, scans, path, content, name, mime
    ):
        with pytest.raises(_Stored):
            await PATHS[path](monkeypatch, _upload(content, name, mime))
        (kept,) = captured
        assert kept == strip_photo_metadata(content, mime)
        _has_no_metadata(kept, content)
        assert scans == [(mime, hashlib.sha256(content).hexdigest())]

    @pytest.mark.parametrize("kind", sorted(WEBP_GIF_UPLOADS))
    async def test_a_webp_or_gif_reaches_storage_without_its_metadata(
        self, monkeypatch, captured, scans, path, kind
    ):
        content, name, mime = WEBP_GIF_UPLOADS[kind]
        if kind not in WEBP_GIF[path]:
            # Not this path's to take: refused before anything is stored.
            with pytest.raises(HTTPException) as refused:
                await PATHS[path](monkeypatch, _upload(content, name, mime))
            assert refused.value.status_code == 400
            assert "not allowed" in refused.value.detail
            assert captured == []
            return
        with pytest.raises(_Stored):
            await PATHS[path](monkeypatch, _upload(content, name, mime))
        (kept,) = captured
        assert kept == strip_photo_metadata(content, mime)
        assert kept != content
        # Both fixtures carry XMP with GPS, private markers and a trailer.
        assert b"http://ns.adobe.com" in content
        assert b"TRAILER" in content
        for leftover in LEFTOVERS:
            assert leftover not in kept, leftover
        assert _frames(kept) == _frames(content)
        assert scans == [(mime, hashlib.sha256(content).hexdigest())]

    async def test_a_heic_reaches_storage_as_a_jpeg_without_its_metadata(
        self, monkeypatch, captured, scans, path
    ):
        with pytest.raises(_Stored):
            await PATHS[path](monkeypatch, _upload(HEIC, "IMG_0107.HEIC", "image/heic"))
        (kept,) = captured
        _no_heic_metadata(kept)
        (call,) = captured.calls
        assert call["original_name"] == "IMG_0107.jpg"
        # Stored under rules that refuse HEIC: nothing unconverted is kept.
        assert not {"image/heic", "image/heif"} & set(call["rules"].allowed_types)
        assert scans == [("image/heic", hashlib.sha256(HEIC).hexdigest())]

    async def test_an_unreadable_heic_is_a_400_and_nothing_is_stored(
        self, monkeypatch, captured, path
    ):
        with pytest.raises(HTTPException) as refused:
            await PATHS[path](
                monkeypatch, _upload(UNREADABLE_HEIC, "IMG_0108.HEIC", "image/heic")
            )
        assert refused.value.status_code == 400
        assert refused.value.detail == HEIC_UNREADABLE
        assert captured == []

    async def test_an_unreadable_gif_is_a_400_and_nothing_is_stored(
        self, monkeypatch, captured, path
    ):
        assert detect_mime_type(UNREADABLE_GIF) == "image/gif"
        with pytest.raises(HTTPException) as refused:
            await PATHS[path](
                monkeypatch, _upload(UNREADABLE_GIF, "IMG_0106.gif", "image/gif")
            )
        assert refused.value.status_code == 400
        expected = (
            "couldn't read this photo" if "gif" in WEBP_GIF[path] else "not allowed"
        )
        assert expected in refused.value.detail
        assert captured == []

    async def test_an_unreadable_photo_is_a_400_and_nothing_is_stored(
        self, monkeypatch, captured, path
    ):
        with pytest.raises(HTTPException) as refused:
            await PATHS[path](
                monkeypatch, _upload(UNREADABLE_JPEG, "IMG_0103.jpg", "image/jpeg")
            )
        assert refused.value.status_code == 400
        assert "couldn't read this photo" in refused.value.detail
        assert captured == []


@pytest.mark.parametrize("path", sorted(set(PATHS) - IMAGE_ONLY))
async def test_a_file_that_is_not_an_image_reaches_storage_as_filed(
    monkeypatch, captured, path
):
    with pytest.raises(_Stored):
        await PATHS[path](monkeypatch, _upload(PDF, "minutes.pdf", "application/pdf"))
    assert captured == [PDF]


class TestDocumentName:
    """A document uploaded with no name is named from its file. A converted
    HEIC is named from the .jpg it is, so the list and a search for that name
    find it; a name the uploader gave is kept as given."""

    async def _upload(self, monkeypatch, upload, name):
        created: list = []

        async def _create(org_id, doc_data, user_id, **_kwargs):
            created.append(doc_data)
            raise _Stored

        service = SimpleNamespace(
            general_folder=AsyncMock(return_value=SimpleNamespace(id=str(uuid4()))),
            can_access_folder=AsyncMock(return_value=True),
            is_in_history_tree=AsyncMock(return_value=False),
            create_document=_create,
        )
        monkeypatch.setattr(documents, "DocumentsService", lambda db: service)
        with pytest.raises(HTTPException):
            await documents.upload_document(
                file=upload,
                name=name,
                description=None,
                folder_id=None,
                tags=None,
                db=None,
                current_user=_user(),
            )
        (doc_data,) = created
        return doc_data

    async def test_a_converted_heic_with_no_name_is_named_for_its_jpeg(
        self, monkeypatch, uploads, scans
    ):
        doc = await self._upload(
            monkeypatch, _upload(HEIC, "IMG_0301.HEIC", "image/heic"), None
        )
        assert (doc["name"], doc["file_name"], doc["file_type"]) == (
            "IMG_0301.jpg",
            "IMG_0301.jpg",
            "image/jpeg",
        )

    async def test_a_given_name_is_kept(self, monkeypatch, uploads, scans):
        doc = await self._upload(
            monkeypatch, _upload(HEIC, "IMG_0302.HEIC", "image/heic"), "Bay doors"
        )
        assert doc["name"] == "Bay doors"

    async def test_any_other_file_is_named_as_uploaded(
        self, monkeypatch, uploads, scans
    ):
        doc = await self._upload(
            monkeypatch, _upload(PDF, "Minutes 2026.pdf", "application/pdf"), None
        )
        assert doc["name"] == "Minutes 2026.pdf"


# ---------------------------------------------------------------------------
# A HEIC is converted before any row lock is taken
# ---------------------------------------------------------------------------


class _Locked(Exception):
    """Raised in place of the lock: the request stops where it would lock."""


@pytest.fixture
def order(monkeypatch, scans):
    """The order of the conversion and the lock, as they happen."""
    seen: list = []

    async def _convert(content, max_bytes=None, **_kwargs):
        seen.append("convert")
        buffer = io.BytesIO()
        Image.new("RGB", (4, 4)).save(buffer, "JPEG")
        return buffer.getvalue()

    monkeypatch.setattr(file_storage_service, "heic_to_jpeg", _convert)
    return seen


def _lock_recorder(order):
    async def _lock(*_args, **_kwargs):
        order.append("lock")
        raise _Locked

    return _lock


def _heic():
    return _upload(HEIC, "IMG_0201.HEIC", "image/heic")


async def _upload_to_apparatus(kind: str):
    if kind == "photo":
        return await apparatus.upload_apparatus_photo(
            "app-1",
            file=_heic(),
            title=None,
            description=None,
            photo_type=None,
            taken_at=None,
            is_primary=False,
            db=None,
            current_user=_user(),
        )
    return await apparatus.upload_apparatus_document(
        "app-1",
        file=_heic(),
        title="Registration",
        document_type="registration",
        description=None,
        expiration_date=None,
        document_date=None,
        db=None,
        current_user=_user(),
    )


class TestReimbursementFileConvertedBeforeTheLock:
    async def test_the_photo_is_converted_before_the_folder_is_locked(
        self, monkeypatch, order
    ):
        _stand_in_reimbursement(monkeypatch, lock=_lock_recorder(order))
        with pytest.raises(_Locked):
            await reimbursement_requests.upload_reimbursement_document(
                "rr-1", file=_heic(), label=None, db=None, current_user=_user()
            )
        assert order == ["convert", "lock"]


class TestConvertedBeforeAnyLock:
    """A conversion can wait 15 s for the slot and take 10 s to decode. Held
    under a row lock, that is how long every other writer to the same minutes,
    finance request or folder waits, and a busy server reaches InnoDB's lock
    wait timeout. So the photo is read, scanned and converted first."""

    async def test_minutes(self, monkeypatch, order):
        service = MinutesRecordService(None)
        monkeypatch.setattr(service, "lock_minutes", _lock_recorder(order))
        with pytest.raises(_Locked):
            await service.store_minutes_attachment(
                "min-1", _user(), _heic(), "Report", "report", None
            )
        assert order == ["convert", "lock"]

    @pytest.mark.parametrize(
        ("handler", "args"),
        [
            ("upload_purchase_request_receipt", ("pr-1",)),
            ("upload_check_request_receipt", ("cr-1",)),
            ("upload_expense_line_item_receipt", ("er-1", "item-1")),
        ],
    )
    async def test_finance_receipts(self, monkeypatch, order, handler, args):
        monkeypatch.setattr(finance, "_lock_receipts_folder", _lock_recorder(order))
        with pytest.raises(_Locked):
            await getattr(finance, handler)(
                *args, file=_heic(), db=None, current_user=_user()
            )
        assert order == ["convert", "lock"]

    async def test_facility_files(self, monkeypatch, order):
        monkeypatch.setattr(
            facilities,
            "FacilitiesService",
            lambda db: SimpleNamespace(
                get_facility=AsyncMock(
                    return_value=SimpleNamespace(
                        id=str(uuid4()), name="Station 1", display_name="Station 1"
                    )
                )
            ),
        )
        monkeypatch.setattr(
            facilities,
            "DocumentsService",
            lambda db: SimpleNamespace(ensure_facility_folder=_lock_recorder(order)),
        )
        with pytest.raises(_Locked):
            await facilities._store_facility_file(
                None,
                _user(),
                str(uuid4()),
                _heic(),
                sub_folder="photos",
                rules=documents.DOCUMENT_FILE_RULES,
                upload_kind="facility_photo",
            )
        assert order == ["convert", "lock"]

    @pytest.mark.parametrize(
        "folder_id", [None, str(uuid4())], ids=["general", "chosen"]
    )
    async def test_documents(self, monkeypatch, order, folder_id):
        # general_folder locks every system folder when an organization's
        # first unfiled upload creates them, and get_folder_by_id is where a
        # chosen folder is resolved; neither may wait on a conversion.
        service = SimpleNamespace(
            general_folder=_lock_recorder(order),
            get_folder_by_id=_lock_recorder(order),
        )
        monkeypatch.setattr(documents, "DocumentsService", lambda db: service)
        with pytest.raises(_Locked):
            await documents.upload_document(
                file=_heic(),
                name=None,
                description=None,
                folder_id=folder_id,
                tags=None,
                db=None,
                current_user=_user(),
            )
        assert order == ["convert", "lock"]

    @pytest.mark.parametrize("kind", ["photo", "document"])
    async def test_apparatus_files(self, monkeypatch, order, kind):
        monkeypatch.setattr(
            apparatus,
            "_apparatus_in_org",
            AsyncMock(return_value=SimpleNamespace(id=str(uuid4()))),
        )
        monkeypatch.setattr(apparatus, "_filing_folder", _lock_recorder(order))
        with pytest.raises(_Locked):
            await _upload_to_apparatus(kind)
        assert order == ["convert", "lock"]


def test_every_module_document_path_is_covered():
    """The module paths that store through ``store_as_document``: apparatus
    photos and documents, facility photos and documents (one helper), and
    finance receipts and reimbursement request files."""
    callers = set()
    for path in sorted((APP_DIR / "api").rglob("*.py")):
        tree = ast.parse(path.read_text(encoding="utf-8"))
        for node in ast.walk(tree):
            if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
                for child in ast.walk(node):
                    if (
                        isinstance(child, ast.Call)
                        and isinstance(child.func, ast.Attribute)
                        and child.func.attr == "store_as_document"
                    ):
                        callers.add(f"{path.stem}.{node.name}")
    assert callers == {
        # upload_apparatus_photo's filing, run again on a deadlock.
        "apparatus._file_apparatus_photo",
        "apparatus.upload_apparatus_document",
        "facilities._store_facility_file",
        "finance._store_receipt",
        "reimbursement_requests.upload_reimbursement_document",
    }


# ---------------------------------------------------------------------------
# No path is missed
# ---------------------------------------------------------------------------

# store_bytes and write_file keep what they are given. Each caller, by the
# function that makes the call, and why that is right.
STORE_AS_GIVEN = {
    # Strips (and converts HEIC) itself before storing; the reference
    # implementation of the 2026-11-26 decision.
    ("store_bytes", "services/attendance_waiver_attachments.py", "_store"),
    # A PDF the server renders; no member's photo.
    ("store_bytes", "services/evaluation_document_service.py", "ensure_document"),
    # History keeps each photo's and scan's original as received, on
    # purpose: downloadable only with history.manage, with EXIF-free copies
    # for everyone else (history_media_files.py).
    ("store_bytes", "services/history_document_service.py", "store_document_upload"),
    ("write_file", "services/history_document_service.py", "store_document_upload"),
    ("store_bytes", "services/history_media_service.py", "store_media_upload"),
    ("write_file", "services/history_media_service.py", "store_media_upload"),
    # Suggestion screenshots, re-encoded to WebP without EXIF first.
    ("write_file", "services/suggestion_service.py", "_write_screenshot"),
    # store_upload's call without the switch, kept as filed; the prepared
    # upload's, whose photo prepare_upload has already converted or
    # stripped; and store_bytes's write.
    ("store_bytes", "services/file_storage_service.py", "store_upload"),
    ("store_bytes", "services/file_storage_service.py", "store_prepared"),
    ("write_file", "services/file_storage_service.py", "store_bytes"),
}


_SWEPT = (
    "store_upload",
    "store_bytes",
    "write_file",
    "prepare_upload",
    "prepare_document_upload",
)


@functools.lru_cache(maxsize=1)
def _call_index() -> dict[str, tuple[tuple[str, str, ast.Call], ...]]:
    """Every call to a name in ``_SWEPT`` in ``app/``, with its file and the
    innermost function that makes it. One parse of each file that names one,
    walked once: the tree has ~1,000 files, some of 10,000 lines."""
    found: dict[str, list[tuple[str, str, ast.Call]]] = {a: [] for a in _SWEPT}
    for path in sorted(APP_DIR.rglob("*.py")):
        text = path.read_text(encoding="utf-8")
        if not any(attr in text for attr in _SWEPT):
            continue
        where = str(path.relative_to(APP_DIR))
        stack: list[tuple[ast.AST, str]] = [(ast.parse(text), "")]
        while stack:
            node, owner = stack.pop()
            if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
                owner = node.name
            elif isinstance(node, ast.Call):
                func = node.func
                name = (
                    func.attr
                    if isinstance(func, ast.Attribute)
                    else func.id if isinstance(func, ast.Name) else None
                )
                if name in found:
                    found[name].append((where, owner, node))
            stack.extend((child, owner) for child in ast.iter_child_nodes(node))
    return {attr: tuple(calls) for attr, calls in found.items()}


def _calls(attr: str) -> tuple[tuple[str, str, ast.Call], ...]:
    return _call_index()[attr]


def test_every_store_upload_drops_photo_metadata():
    missing = [
        f"{where}:{call.lineno}"
        for where, _owner, call in _calls("store_upload")
        if not any(
            k.arg == "drop_photo_metadata"
            and isinstance(k.value, ast.Constant)
            and k.value.value is True
            for k in call.keywords
        )
    ]
    assert missing == []


def test_bytes_are_stored_as_given_only_where_that_is_decided():
    """A new store_bytes or write_file call, in any function, is named in
    STORE_AS_GIVEN with its reason, or goes through store_upload."""
    callers = {
        (attr, where, owner)
        for attr in ("store_bytes", "write_file")
        for where, owner, _call in _calls(attr)
    }
    assert callers == STORE_AS_GIVEN


def test_the_paths_under_test_are_the_store_upload_callers():
    """A new store_upload or prepare_upload caller needs a driver in PATHS
    too. The callers of prepare_upload are those that lock a row before
    storing, and so prepare first (TestConvertedBeforeAnyLock), and Documents,
    which names an unnamed document from the prepared file."""
    callers = {where for where, _owner, _call in _calls("store_upload")}
    assert callers == {
        "api/public/portal.py",
        "api/v1/endpoints/email_templates.py",
        "api/v1/endpoints/events.py",
        "api/v1/endpoints/membership_pipeline.py",
        "api/v1/endpoints/training_enhancements.py",
        "api/v1/endpoints/training_submissions.py",
    }
    preparers = {
        (where, owner)
        for attr in ("prepare_upload", "prepare_document_upload")
        for where, owner, _call in _calls(attr)
    }
    assert preparers == {
        ("services/file_storage_service.py", "store_upload"),
        ("services/minutes_record_service.py", "store_minutes_attachment"),
        # Not for a lock: it names a document left unnamed from the file as
        # kept, which a converted HEIC changes (TestDocumentName).
        ("api/v1/endpoints/documents.py", "upload_document"),
        ("services/module_documents.py", "prepare_document_upload"),
        ("api/v1/endpoints/finance.py", "_prepare_receipt"),
        ("api/v1/endpoints/facilities.py", "_store_facility_file"),
        ("api/v1/endpoints/apparatus.py", "upload_apparatus_photo"),
        ("api/v1/endpoints/apparatus.py", "upload_apparatus_document"),
        (
            "api/v1/endpoints/reimbursement_requests.py",
            "upload_reimbursement_document",
        ),
        # Not for a lock: its stored size is reserved against the evidence
        # budgets before it is written.
        ("api/v1/endpoints/knowledge_tests.py", "upload_evidence"),
        # Before the form is locked, and scanned once more as it will be
        # stored, so it has its own tests (test_form_files.py).
        ("services/form_files.py", "prepare"),
    }


def _names_class(node: ast.AST | None) -> bool:
    """*node* is ``PreparedUpload`` itself, bare or through a module."""
    return (isinstance(node, ast.Name) and node.id == "PreparedUpload") or (
        isinstance(node, ast.Attribute) and node.attr == "PreparedUpload"
    )


def _holds_class(node: ast.AST | None) -> bool:
    """*node* is the class, or a tuple or list with the class in it."""
    if isinstance(node, (ast.Tuple, ast.List)):
        return any(_holds_class(element) for element in node.elts)
    return _names_class(node)


def test_only_prepare_upload_makes_a_prepared_upload():
    """store_prepared trusts that the photo in a PreparedUpload has been
    converted or stripped and its rules no longer take HEIC. One built by hand
    would store a raw HEIC, location and all, past every sweep above.

    This sees a construction by the class's own name or through a module
    (``file_storage.PreparedUpload(...)``), and a call of one of its
    attributes (``PreparedUpload.__new__(...)``). It refuses these ways of
    giving the class another name: an import that renames it, an assignment
    or walrus whose value is the class or a tuple holding it
    (``_Maker = PreparedUpload``, ``a, b = PreparedUpload, None``), and a
    subclass.

    It cannot see the class handed on as a value any other way, which is how
    a hand-built one could still get through: ``type(prepared)(...)``,
    ``getattr(module, "PreparedUpload")``, a ``functools.partial``, a default
    argument, a ``for`` target, a function argument or return value. And
    ``dataclasses.replace`` or ``copy.replace`` on a PreparedUpload must never
    change ``content`` or ``rules``."""
    makers = set()
    renamed = []
    for path in sorted(APP_DIR.rglob("*.py")):
        text = path.read_text(encoding="utf-8")
        if "PreparedUpload" not in text:
            continue
        where = str(path.relative_to(APP_DIR))
        stack: list[tuple[ast.AST, str]] = [(ast.parse(text), "")]
        while stack:
            node, owner = stack.pop()
            if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
                owner = node.name
            elif isinstance(node, ast.Call):
                func = node.func
                name = (
                    func.attr
                    if isinstance(func, ast.Attribute)
                    else func.id if isinstance(func, ast.Name) else None
                )
                if name == "PreparedUpload" or (
                    isinstance(func, ast.Attribute) and _names_class(func.value)
                ):
                    makers.add((where, owner))
            elif isinstance(node, (ast.Import, ast.ImportFrom)):
                renamed.extend(
                    f"{where}:{node.lineno}"
                    for alias in node.names
                    if alias.name.rsplit(".", 1)[-1] == "PreparedUpload"
                    and alias.asname not in (None, "PreparedUpload")
                )
            elif isinstance(
                node, (ast.Assign, ast.AnnAssign, ast.NamedExpr)
            ) and _holds_class(node.value):
                renamed.append(f"{where}:{node.lineno}")
            elif isinstance(node, ast.ClassDef) and any(
                _names_class(base) for base in node.bases
            ):
                renamed.append(f"{where}:{node.lineno}")
            stack.extend((child, owner) for child in ast.iter_child_nodes(node))
    assert renamed == []
    assert makers == {("services/file_storage_service.py", "prepare_upload")}


# ---------------------------------------------------------------------------
# Equipment-check photos arrive only through their own endpoint
# ---------------------------------------------------------------------------


async def test_a_check_submission_does_not_store_the_photos_it_names():
    """The photo endpoint re-encodes a check photo to WebP without EXIF, and
    scans it. A submission that names its own data URIs bypassed both, so a
    phone JPEG with GPS was stored as sent; the form never sends any."""
    db = SimpleNamespace(add=lambda row: None)
    sent = "data:image/jpeg;base64," + base64.b64encode(JPEG).decode()
    (row,) = await EquipmentCheckService(db)._create_check_items(
        "check-1",
        [
            {
                "template_item_id": None,
                "item_name": "Halligan",
                "status": "pass",
                "photo_urls": [sent],
            }
        ],
        {},
        ORG,
    )
    assert row.photo_urls is None
