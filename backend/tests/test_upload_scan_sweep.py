"""Every endpoint that accepts an uploaded file must malware-scan it.

The owner's rule (docs/FILE_STORAGE_HARDENING.md, decision 8): every file fed
into the platform is scanned — stored on disk, stored in the database, or
parsed in memory and thrown away. A new upload endpoint that forgets is the
regression this catches.

An AST sweep over ``app/api``: any function with a parameter annotated
``UploadFile`` (or a list of them) must call one of the scanning entry points,
directly or through a helper defined in the same module. It is a structural
check, not a proof — it cannot see a scan that happens on a different code
path — so it errs toward naming every endpoint it cannot verify.
"""

import ast
import inspect
from pathlib import Path

import pytest

from app.services import attendance_waiver_attachments, module_documents
from app.services.file_storage_service import FileStorageService
from app.services.history_document_service import HistoryDocumentService
from app.services.history_media_service import HistoryMediaService

pytestmark = pytest.mark.unit

APP_API = Path(__file__).resolve().parents[1] / "app" / "api"

# Calls that scan, or that route through FileStorageService (which scans).
SCANNING_CALLS = {
    "reject_if_malicious",
    "scan_and_validate_logo",
    "store_upload",
    "store_bytes",
    # FileStorageService.store_prepared, for an upload prepare_upload made:
    # stores through store_bytes (see the guard below). prepare_upload and
    # prepare_document_upload are deliberately absent: they scan a photo's
    # original but hand a PDF, Office file or archive back unscanned, so a
    # handler that prepared a file is counted only once it also stores it.
    "store_prepared",
    # app.services.module_documents: stores through store_prepared (see the
    # guard below).
    "store_as_document",
    # app.services.minutes_record_service: prepares, then stores through
    # store_prepared.
    "store_minutes_attachment",
    # app.services.attendance_waiver_attachments: all three store through
    # store_bytes (see the guard below).
    "submit_with_attachments",
    "submit_series_with_attachments",
    "add_attachments",
    # app.services.history_media_service: stores through store_bytes (see the
    # guard below).
    "store_media_upload",
    # app.services.history_document_service: stores (and so scans) through
    # store_bytes before pypdf or PDFium reads a byte (see the guard below).
    "store_document_upload",
}


# Read, scan a photo's original and convert or strip it, but return a PDF,
# Office file or archive unscanned; it is scanned when store_prepared stores it.
PREPARING_CALLS = {"prepare_upload", "prepare_document_upload"}


def _call_names(node: ast.AST) -> set[str]:
    names = set()
    for child in ast.walk(node):
        if isinstance(child, ast.Call):
            func = child.func
            if isinstance(func, ast.Name):
                names.add(func.id)
            elif isinstance(func, ast.Attribute):
                names.add(func.attr)
    return names


def _takes_upload(func: ast.AST) -> bool:
    for arg in [*func.args.args, *func.args.kwonlyargs]:
        if arg.annotation is not None and "UploadFile" in ast.unparse(arg.annotation):
            return True
    return False


def _unscanned_upload_handlers() -> list[str]:
    offenders = []
    for path in sorted(APP_API.rglob("*.py")):
        tree = ast.parse(path.read_text(encoding="utf-8"))
        functions = {
            node.name: node
            for node in ast.walk(tree)
            if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef))
        }
        # Each function's calls, walked once: finance.py alone holds hundreds
        # of functions, and re-walking every one per lookup timed out.
        calls_of = {name: _call_names(node) for name, node in functions.items()}
        # A module helper scans if it calls a scanning entry point.
        scanning_helpers = {
            name for name, calls in calls_of.items() if calls & SCANNING_CALLS
        }
        scans = SCANNING_CALLS | scanning_helpers
        for name, node in functions.items():
            if not _takes_upload(node):
                continue
            calls = calls_of[name]
            if calls & scans:
                continue
            # A helper that only prepares (finance's _prepare_receipt) hands
            # back a PDF unscanned, so it passes only if every function here
            # that calls it also stores, and so scans, through one of the
            # above.
            if calls & PREPARING_CALLS:
                callers = [c for c, made in calls_of.items() if name in made]
                if callers and all(calls_of[c] & scans for c in callers):
                    continue
            offenders.append(f"{path.relative_to(APP_API.parent.parent)}::{name}")
    return offenders


def test_every_upload_endpoint_scans_what_it_receives():
    offenders = _unscanned_upload_handlers()
    assert not offenders, (
        "These handlers accept an uploaded file but never reach a malware "
        "scan. Store through FileStorageService, or call "
        "app.services.upload_scanning.reject_if_malicious before the file is "
        f"read, parsed or stored: {offenders}"
    )


def test_the_sweep_finds_upload_endpoints_at_all():
    """Guard against the sweep silently matching nothing."""
    found = 0
    for path in APP_API.rglob("*.py"):
        tree = ast.parse(path.read_text(encoding="utf-8"))
        found += sum(
            1
            for node in ast.walk(tree)
            if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef))
            and _takes_upload(node)
        )
    assert found >= 15


def test_the_prepared_upload_entry_points_route_through_the_scanning_service():
    """The store_prepared and store_as_document entries above are trusted only
    while this holds."""
    assert ".store_bytes(" in inspect.getsource(FileStorageService.store_prepared)
    source = inspect.getsource(module_documents.store_as_document)
    assert ".store_prepared(" in source


def test_the_waiver_attachment_entry_points_route_through_the_scanning_service():
    """The three waiver entries above are trusted only while this holds."""
    service = attendance_waiver_attachments.AttendanceWaiverAttachmentService
    assert ".store_bytes(" in inspect.getsource(service._store)
    for entry in (
        service.submit_with_attachments,
        service.submit_series_with_attachments,
        service.add_attachments,
    ):
        assert "self._store(" in inspect.getsource(entry)


def test_a_waiver_heic_is_scanned_before_it_is_decoded():
    """libheif parses the member's bytes; the original is scanned first, and
    the converted JPEG again when it is stored.

    ``_store`` writes exactly what ``_as_stored`` returned: inline, for one
    occurrence, or precomputed once for every occurrence a series stores
    (``submit_series_with_attachments``'s own ``converted`` — scanning and
    decoding the same bytes once per occurrence, up to
    ``MAX_SERIES_REQUESTS`` times, would hold the HEIC decoder's one global
    slot for every other member's upload for as long as the series takes to
    store). Either way, nothing reaches ``store_bytes`` that bypassed the
    scan-then-decode order asserted above.
    """
    service = attendance_waiver_attachments.AttendanceWaiverAttachmentService
    source = inspect.getsource(service._as_stored)
    assert source.index("self.storage.check(") < source.index("heic_to_jpeg(")
    store_source = inspect.getsource(service._store)
    assert store_source.count("store_bytes(") == 1
    assert store_source.count("await self._as_stored(upload, member)") == 1
    series_source = inspect.getsource(service.submit_series_with_attachments)
    assert series_source.count("await self._as_stored(upload, member)") == 1


def test_a_waiver_jpeg_or_png_is_scanned_before_its_metadata_is_removed():
    """Owner decision 2026-11-26: the metadata goes before a JPEG or PNG is
    stored, and a signature hidden in it must still be seen. The member's
    original is scanned first; the stripped file again when it is stored."""
    service = attendance_waiver_attachments.AttendanceWaiverAttachmentService
    source = inspect.getsource(service._as_stored)
    # On a worker thread: a crafted file can take the walk a while, and on
    # the event loop that stalls every request the worker is serving.
    call = "asyncio.to_thread(strip_photo_metadata,"
    assert source.count("strip_photo_metadata") == 1
    assert source.count(call) == 1
    assert source.index("self.storage.check(") < source.index(call)


def test_the_history_media_entry_point_routes_through_the_scanning_service():
    """The history media entry above is trusted only while this holds."""
    source = inspect.getsource(HistoryMediaService.store_media_upload)
    assert ".store_bytes(" in source


def test_the_history_document_entry_point_scans_before_it_parses():
    """The history document entry above is trusted only while this holds, and
    the scan must come before the PDF or image is opened: pypdf and PDFium
    parse attacker-supplied bytes."""
    source = inspect.getsource(HistoryDocumentService.store_document_upload)
    scan = source.index(".store_bytes(")
    assert scan < source.index("make_pdf_copies")
    assert scan < source.index("make_scan_copies")
