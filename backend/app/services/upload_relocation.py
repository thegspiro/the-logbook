"""Move stored files from the per-module layout into the org-first layout.

Before ``FileStorageService`` each module wrote to its own root
(``documents/<org>/…``, ``event-attachments/<org>/<event>/…``). New uploads
now go to ``<org>/<area>/<record>/…``; files already on disk stay readable
where they are (``file_storage.resolve`` accepts both) until an operator runs
``scripts/relocate_uploads.py``, which drives this module.

Three explicit steps, each safe to interrupt and re-run:

1. **apply** — copy every referenced legacy file to its new location,
   checksum-verify the copy, rewrite the stored paths, and write a manifest.
   The old files are left in place, so nothing can be lost by this step and
   undoing it is only a matter of pointing the rows back.
2. **rollback MANIFEST** — point every row that uses a moved file back at the
   old path and remove the new copies.
3. **finalize MANIFEST** — delete the old files, each only after its new copy
   is re-verified and no row points at the old one. The old copy of a file
   whose record has since been deleted goes too.

Only paths inside the *row's own organization's* legacy subtree are moved; a
stored path anywhere else is reported and left alone. A file referenced by
several rows (recurring-event copies, an approved certificate referenced by
both the submission and the training record) is moved once and every
reference is rewritten to the same new path.
"""

import copy
import hashlib
import json
import os
import shutil
import uuid
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any, Callable, Collection, Iterable, Optional

from loguru import logger
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm.attributes import flag_modified

from app.core import file_encryption
from app.models.attendance_waiver import AttendanceWaiverAttachment
from app.models.document import Document
from app.models.email_template import EmailAttachment, EmailTemplate
from app.models.evaluation import EvaluationDocument
from app.models.event import Event
from app.models.history import (
    HistoryDocument,
    HistoryDocumentFile,
    HistoryMedia,
    HistoryMediaFile,
)
from app.models.knowledge_test import KnowledgeTestEvidence
from app.models.membership_pipeline import ProspectDocument, ProspectiveMember
from app.models.minute import MinutesAttachment
from app.models.suggestion import SuggestionAttachment
from app.models.training import TrainingRecord, TrainingSubmission
from app.services import file_storage_service as file_storage
from app.services import remote_storage
from app.services.file_storage_service import StorageArea

MANIFEST_VERSION = 1


def manifest_directory() -> str:
    """Manifests live on the uploads volume, beside what they describe, so
    they survive a container rebuild and are included in its backups."""
    return os.path.join(file_storage.UPLOADS_ROOT, ".relocation")


@dataclass
class Reference:
    """One stored path in one row (a JSON column may hold several)."""

    table: str
    row_id: str
    organization_id: str
    area: StorageArea
    record_id: Optional[str]
    path: str


@dataclass
class Move:
    organization_id: str
    area: StorageArea
    old_path: str
    new_path: str
    sha256: str = ""


@dataclass
class RelocationReport:
    moves: list[Move] = field(default_factory=list)
    already_current: int = 0
    missing: list[str] = field(default_factory=list)
    outside_storage: list[str] = field(default_factory=list)
    failed: list[str] = field(default_factory=list)
    rows_updated: int = 0
    manifest_path: Optional[str] = None

    def summary(self) -> dict[str, Any]:
        return {
            "files_to_move": len(self.moves),
            "already_in_new_layout": self.already_current,
            "missing_on_disk": len(self.missing),
            "outside_organization_storage": len(self.outside_storage),
            "failed": len(self.failed),
            "rows_updated": self.rows_updated,
            "manifest": self.manifest_path,
        }


def real_path(path: str) -> str:
    """Real path of a stored value, anchoring a relative one the way
    ``file_storage.resolve`` does (only pre-2026-10-08 email attachments were
    stored relative)."""
    if not os.path.isabs(path):
        path = os.path.join(file_storage.APP_ROOT, path)
    return os.path.realpath(path)


def _sha256(path: str) -> str:
    digest = hashlib.sha256()
    with open(path, "rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def _same_contents(first: str, second: str) -> bool:
    """Whether two files hold the same upload, whichever of them has been
    encrypted since: the bytes on disk then differ, the plaintext does not."""
    if _sha256(first) == _sha256(second):
        return True
    if not (
        file_encryption.is_encrypted(first) or file_encryption.is_encrypted(second)
    ):
        return False
    try:
        digests = []
        for path in (first, second):
            digest = hashlib.sha256()
            for chunk in file_encryption.iter_plaintext(path):
                digest.update(chunk)
            digests.append(digest.digest())
    except file_encryption.FileDecryptionError as exc:
        logger.error(f"Could not compare {first} with {second}: {exc}")
        return False
    return digests[0] == digests[1]


def _is_current_layout(path: str, organization_id: str, area: StorageArea) -> bool:
    current = os.path.realpath(
        os.path.join(file_storage.UPLOADS_ROOT, organization_id, area.value)
    )
    return real_path(path).startswith(current + os.sep)


def _is_flat_in_area(real: str, ref: Reference) -> bool:
    """Whether *real* sits directly in its area's root although its row names
    a record, so it belongs one level down in that record's directory."""
    if not ref.record_id:
        return False
    area_root = os.path.realpath(
        os.path.join(file_storage.UPLOADS_ROOT, ref.organization_id, ref.area.value)
    )
    return os.path.dirname(real) == area_root


def _legacy_area_for(
    path: str, organization_id: str, areas: Iterable[StorageArea]
) -> Optional[StorageArea]:
    """The area whose legacy tree holds *path* for this organization.

    The self-reports legacy root sits inside the training-records one, so
    SELF_REPORTS must be listed first wherever both are possible."""
    for area in areas:
        if file_storage.resolve(path, organization_id, area) and not (
            _is_current_layout(path, organization_id, area)
        ):
            return area
    return None


def _copy_verified(source: str, destination: str) -> str:
    """Copy with a checksum check; returns the checksum. Re-runnable: an
    identical destination from an interrupted run is accepted."""
    expected = _sha256(source)
    if os.path.isfile(destination):
        if _same_contents(source, destination):
            return expected
        raise OSError(f"{destination} exists with different contents")
    directory = os.path.dirname(destination)
    os.makedirs(directory, mode=0o750, exist_ok=True)
    partial = os.path.join(directory, f".{os.path.basename(destination)}.partial")
    shutil.copy2(source, partial)  # copy2 keeps mtimes (anonymous suggestions)
    if _sha256(partial) != expected:
        os.remove(partial)
        raise OSError(f"copy of {source} did not verify")
    os.replace(partial, destination)
    return expected


# ---------------------------------------------------------------------------
# Finding every stored reference
# ---------------------------------------------------------------------------


def _json_paths(value: Any) -> list[str]:
    if not isinstance(value, list):
        return []
    return [
        item["file_path"]
        for item in value
        if isinstance(item, dict) and isinstance(item.get("file_path"), str)
    ]


async def collect_references(
    db: AsyncSession,
    organization_id: Optional[str],
    *,
    areas: Optional[Collection[StorageArea]] = None,
) -> list[Reference]:
    """Every stored file reference, in every table that holds one. Also the
    list ``remote_migration`` moves into a department's bucket.

    With *areas*, only the tables whose references can resolve into one of
    them are read (by :func:`areas_for`); a reference from any other table is
    confined to its own area and could never name a file there, so leaving
    it out changes no answer about those areas. ``None`` reads every table.
    """
    refs: list[Reference] = []

    def wanted(area: StorageArea) -> bool:
        return areas is None or not set(areas_for(area)).isdisjoint(areas)

    def scoped(query, column):
        return query.where(column == organization_id) if organization_id else query

    # Self-report submissions before training records: an approved
    # certificate is referenced by both, and should move under its submission.
    if wanted(StorageArea.SELF_REPORTS):
        for row in (
            await db.execute(
                scoped(
                    select(
                        TrainingSubmission.id,
                        TrainingSubmission.organization_id,
                        TrainingSubmission.attachments,
                    ),
                    TrainingSubmission.organization_id,
                )
            )
        ).all():
            for path in _json_paths(row.attachments):
                refs.append(
                    Reference(
                        "training_submissions",
                        str(row.id),
                        str(row.organization_id),
                        StorageArea.SELF_REPORTS,
                        str(row.id),
                        path,
                    )
                )
    if wanted(StorageArea.TRAINING_RECORDS):
        for row in (
            await db.execute(
                scoped(
                    select(
                        TrainingRecord.id,
                        TrainingRecord.organization_id,
                        TrainingRecord.attachments,
                    ),
                    TrainingRecord.organization_id,
                )
            )
        ).all():
            for path in _json_paths(row.attachments):
                refs.append(
                    Reference(
                        "training_records",
                        str(row.id),
                        str(row.organization_id),
                        StorageArea.TRAINING_RECORDS,
                        str(row.id),
                        path,
                    )
                )
    if wanted(StorageArea.EVENT_ATTACHMENTS):
        for row in (
            await db.execute(
                scoped(
                    select(Event.id, Event.organization_id, Event.attachments),
                    Event.organization_id,
                )
            )
        ).all():
            for path in _json_paths(row.attachments):
                refs.append(
                    Reference(
                        "events",
                        str(row.id),
                        str(row.organization_id),
                        StorageArea.EVENT_ATTACHMENTS,
                        str(row.id),
                        path,
                    )
                )
    if wanted(StorageArea.DOCUMENTS):
        for row in (
            await db.execute(
                scoped(
                    select(Document.id, Document.organization_id, Document.file_path),
                    Document.organization_id,
                ).where(Document.file_path.isnot(None))
            )
        ).all():
            refs.append(
                Reference(
                    "documents",
                    str(row.id),
                    str(row.organization_id),
                    StorageArea.DOCUMENTS,
                    str(row.id),
                    row.file_path,
                )
            )
    if wanted(StorageArea.APPLICANTS):
        for row in (
            await db.execute(
                scoped(
                    select(
                        ProspectDocument.id,
                        ProspectDocument.prospect_id,
                        ProspectiveMember.organization_id,
                        ProspectDocument.file_path,
                    ).join(
                        ProspectiveMember,
                        ProspectiveMember.id == ProspectDocument.prospect_id,
                    ),
                    ProspectiveMember.organization_id,
                )
            )
        ).all():
            refs.append(
                Reference(
                    "prospect_documents",
                    str(row.id),
                    str(row.organization_id),
                    StorageArea.APPLICANTS,
                    str(row.prospect_id),
                    row.file_path,
                )
            )
    if wanted(StorageArea.SUGGESTIONS):
        for row in (
            await db.execute(
                scoped(
                    select(
                        SuggestionAttachment.id,
                        SuggestionAttachment.organization_id,
                        SuggestionAttachment.suggestion_id,
                        SuggestionAttachment.file_path,
                    ),
                    SuggestionAttachment.organization_id,
                )
            )
        ).all():
            refs.append(
                Reference(
                    "suggestion_attachments",
                    str(row.id),
                    str(row.organization_id),
                    StorageArea.SUGGESTIONS,
                    str(row.suggestion_id),
                    row.file_path,
                )
            )
    if wanted(StorageArea.EMAIL_ATTACHMENTS):
        for row in (
            await db.execute(
                scoped(
                    select(
                        EmailAttachment.id,
                        EmailAttachment.template_id,
                        EmailTemplate.organization_id,
                        EmailAttachment.storage_path,
                    ).join(
                        EmailTemplate, EmailTemplate.id == EmailAttachment.template_id
                    ),
                    EmailTemplate.organization_id,
                )
            )
        ).all():
            refs.append(
                Reference(
                    "email_attachments",
                    str(row.id),
                    str(row.organization_id),
                    StorageArea.EMAIL_ATTACHMENTS,
                    str(row.template_id),
                    row.storage_path,
                )
            )
    # Minutes attachments were born under the org-first layout, so relocation
    # always finds them current; they are listed for the bucket migration.
    if wanted(StorageArea.MINUTES_ATTACHMENTS):
        for row in (
            await db.execute(
                scoped(
                    select(
                        MinutesAttachment.id,
                        MinutesAttachment.organization_id,
                        MinutesAttachment.minutes_id,
                        MinutesAttachment.file_path,
                    ),
                    MinutesAttachment.organization_id,
                )
            )
        ).all():
            refs.append(
                Reference(
                    "minutes_attachments",
                    str(row.id),
                    str(row.organization_id),
                    StorageArea.MINUTES_ATTACHMENTS,
                    str(row.minutes_id),
                    row.file_path,
                )
            )
    # Finalized evaluation PDFs, likewise born org-first; listed so a bucket
    # migration carries the signed records with it.
    if wanted(StorageArea.EVALUATIONS):
        for row in (
            await db.execute(
                scoped(
                    select(
                        EvaluationDocument.id,
                        EvaluationDocument.organization_id,
                        EvaluationDocument.evaluation_id,
                        EvaluationDocument.file_path,
                    ),
                    EvaluationDocument.organization_id,
                )
            )
        ).all():
            refs.append(
                Reference(
                    "evaluation_documents",
                    str(row.id),
                    str(row.organization_id),
                    StorageArea.EVALUATIONS,
                    str(row.evaluation_id),
                    row.file_path,
                )
            )
    # Waiver request documents, born org-first like the two above.
    if wanted(StorageArea.ATTENDANCE_WAIVERS):
        for row in (
            await db.execute(
                scoped(
                    select(
                        AttendanceWaiverAttachment.id,
                        AttendanceWaiverAttachment.organization_id,
                        AttendanceWaiverAttachment.request_id,
                        AttendanceWaiverAttachment.file_path,
                    ),
                    AttendanceWaiverAttachment.organization_id,
                )
            )
        ).all():
            refs.append(
                Reference(
                    "attendance_waiver_attachments",
                    str(row.id),
                    str(row.organization_id),
                    StorageArea.ATTENDANCE_WAIVERS,
                    str(row.request_id),
                    row.file_path,
                )
            )
    # History photos and media, born org-first: an original, its viewing copy
    # and its thumbnail, a row each. The row has no organization of its own;
    # its media item does.
    if wanted(StorageArea.HISTORY_MEDIA):
        for row in (
            await db.execute(
                scoped(
                    select(
                        HistoryMediaFile.id,
                        HistoryMedia.organization_id,
                        HistoryMediaFile.media_id,
                        HistoryMediaFile.file_path,
                    ).join(HistoryMedia, HistoryMedia.id == HistoryMediaFile.media_id),
                    HistoryMedia.organization_id,
                )
            )
        ).all():
            refs.append(
                Reference(
                    "history_media_files",
                    str(row.id),
                    str(row.organization_id),
                    StorageArea.HISTORY_MEDIA,
                    str(row.media_id),
                    row.file_path,
                )
            )
    # History documents' stripped copies and previews, beside the photos. The
    # originals are ``documents`` rows, collected above with every other one.
    if wanted(StorageArea.HISTORY_MEDIA):
        for row in (
            await db.execute(
                scoped(
                    select(
                        HistoryDocumentFile.id,
                        HistoryDocument.organization_id,
                        HistoryDocumentFile.document_id,
                        HistoryDocumentFile.file_path,
                    ).join(
                        HistoryDocument,
                        HistoryDocument.document_id == HistoryDocumentFile.document_id,
                    ),
                    HistoryDocument.organization_id,
                )
            )
        ).all():
            refs.append(
                Reference(
                    "history_document_files",
                    str(row.id),
                    str(row.organization_id),
                    StorageArea.HISTORY_MEDIA,
                    str(row.document_id),
                    row.file_path,
                )
            )
    # Files members uploaded as answers to knowledge-test questions, one
    # directory per attempt.
    if wanted(StorageArea.TRAINING_RECORDS):
        for row in (
            await db.execute(
                scoped(
                    select(
                        KnowledgeTestEvidence.id,
                        KnowledgeTestEvidence.organization_id,
                        KnowledgeTestEvidence.attempt_id,
                        KnowledgeTestEvidence.file_path,
                    ),
                    KnowledgeTestEvidence.organization_id,
                )
            )
        ).all():
            refs.append(
                Reference(
                    "knowledge_test_evidence",
                    str(row.id),
                    str(row.organization_id),
                    StorageArea.TRAINING_RECORDS,
                    str(row.attempt_id),
                    row.file_path,
                )
            )
    return refs


def areas_for(area: StorageArea) -> tuple[StorageArea, ...]:
    """The areas a reference collected under *area* may resolve into."""
    # A training record can hold an approved self-report certificate, which
    # lives in the self-reports tree; that tree is nested in the records one,
    # so it is checked first.
    if area is StorageArea.TRAINING_RECORDS:
        return (StorageArea.SELF_REPORTS, StorageArea.TRAINING_RECORDS)
    return (area,)


def candidate_areas(ref: Reference) -> tuple[StorageArea, ...]:
    return areas_for(ref.area)


def plan(refs: list[Reference]) -> RelocationReport:
    """Decide where each legacy file goes. Touches nothing."""
    report = RelocationReport()
    planned: dict[str, Move] = {}
    for ref in refs:
        if remote_storage.is_remote_ref(ref.path):
            # In the department's remote store: written under the org-first layout,
            # so there is nothing to relocate.
            report.already_current += 1
            continue
        real = file_storage.resolve(
            ref.path, ref.organization_id, *candidate_areas(ref)
        )
        if real is None:
            report.outside_storage.append(ref.path)
            continue
        if real in planned:
            continue
        area = _legacy_area_for(ref.path, ref.organization_id, candidate_areas(ref))
        if area is None:
            if not _is_flat_in_area(real, ref):
                report.already_current += 1
                continue
            # Already in the org-first layout but stored flat in the area root
            # with no record directory: library and module documents were
            # written that way before 2026-10-11. Moved into the record's
            # directory like a legacy file, through the same verified copy.
            area = ref.area
        if not os.path.isfile(real):
            report.missing.append(real)
            continue
        record = ref.record_id if area is ref.area else None
        directory = file_storage.area_directory(ref.organization_id, area, record)
        planned[real] = Move(
            ref.organization_id,
            area,
            real,
            os.path.join(directory, os.path.basename(real)),
        )
    report.moves = list(planned.values())
    return report


# ---------------------------------------------------------------------------
# Rewriting stored paths
# ---------------------------------------------------------------------------


def _rewrite_json(
    value: Any, mapping: dict[str, str], key: Callable[[str], str]
) -> tuple[Any, bool]:
    if not isinstance(value, list):
        return value, False
    updated = copy.deepcopy(value)
    changed = False
    for item in updated:
        if isinstance(item, dict) and isinstance(item.get("file_path"), str):
            new = mapping.get(key(item["file_path"]))
            if new and new != item["file_path"]:
                item["file_path"] = new
                changed = True
    return updated, changed


_JSON_TABLES: dict[str, tuple[type[Any], str]] = {
    "training_submissions": (TrainingSubmission, "attachments"),
    "training_records": (TrainingRecord, "attachments"),
    "events": (Event, "attachments"),
}
_SCALAR_TABLES: dict[str, tuple[type[Any], str]] = {
    "documents": (Document, "file_path"),
    "prospect_documents": (ProspectDocument, "file_path"),
    "suggestion_attachments": (SuggestionAttachment, "file_path"),
    "email_attachments": (EmailAttachment, "storage_path"),
    "minutes_attachments": (MinutesAttachment, "file_path"),
    "evaluation_documents": (EvaluationDocument, "file_path"),
    "attendance_waiver_attachments": (AttendanceWaiverAttachment, "file_path"),
    "history_media_files": (HistoryMediaFile, "file_path"),
    "history_document_files": (HistoryDocumentFile, "file_path"),
    "knowledge_test_evidence": (KnowledgeTestEvidence, "file_path"),
}


async def rewrite_rows(
    db: AsyncSession,
    rows: Iterable[tuple[str, str]],
    mapping: dict[str, str],
    key: Callable[[str], str] = real_path,
) -> int:
    """Rewrite each (table, row_id) through *mapping* (``key(old)`` -> new).
    *key* normalizes a stored value before the lookup: its real path by
    default, the reference itself for one that is not a local path.

    Each row is re-read under a row lock and rewritten from its current
    value, so an attachment added since the scan is kept rather than
    overwritten."""
    updated = 0
    for table, row_id in sorted(set(rows)):
        if table in _JSON_TABLES:
            model, column = _JSON_TABLES[table]
        else:
            model, column = _SCALAR_TABLES[table]
        row = (
            await db.execute(
                select(model)
                .where(model.id == row_id)
                .with_for_update()
                .execution_options(populate_existing=True)
            )
        ).scalar_one_or_none()
        if row is None:
            continue
        current = getattr(row, column)
        if table in _JSON_TABLES:
            new_value, changed = _rewrite_json(current, mapping, key)
            if changed:
                setattr(row, column, new_value)
                flag_modified(row, column)
        else:
            if not isinstance(current, str):
                continue
            new_value = mapping.get(key(current))
            changed = bool(new_value) and new_value != current
            if changed:
                setattr(row, column, new_value)
        if changed:
            updated += 1
    await db.commit()
    return updated


# ---------------------------------------------------------------------------
# The three steps
# ---------------------------------------------------------------------------


async def apply(
    db: AsyncSession,
    *,
    organization_id: Optional[str] = None,
    dry_run: bool = True,
) -> RelocationReport:
    refs = await collect_references(db, organization_id)
    report = plan(refs)
    if dry_run or not report.moves:
        return report

    moved: list[Move] = []
    for move in report.moves:
        try:
            move.sha256 = _copy_verified(move.old_path, move.new_path)
        except OSError as exc:
            logger.error(f"Relocation could not copy {move.old_path}: {exc}")
            report.failed.append(move.old_path)
            continue
        moved.append(move)
    report.moves = moved
    if not moved:
        return report
    mapping = {move.old_path: move.new_path for move in moved}

    # The manifest is written before any row changes, so an interrupted run
    # always leaves the record needed to undo it.
    os.makedirs(manifest_directory(), mode=0o750, exist_ok=True)
    stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    manifest_path = os.path.join(
        manifest_directory(), f"relocation-{stamp}-{uuid.uuid4().hex[:8]}.json"
    )
    rows = sorted(
        {(ref.table, ref.row_id) for ref in refs if real_path(ref.path) in mapping}
    )
    with open(manifest_path, "w", encoding="utf-8") as handle:
        json.dump(
            {
                "version": MANIFEST_VERSION,
                "created_at": datetime.now(timezone.utc).isoformat(),
                "organization_id": organization_id,
                "moves": [move.__dict__ | {"area": move.area.value} for move in moved],
                "rows": [list(row) for row in rows],
                "finalized": False,
                "rolled_back": False,
            },
            handle,
            indent=2,
        )
    report.manifest_path = manifest_path
    report.rows_updated = await rewrite_rows(db, rows, mapping)
    return report


def _load_manifest(path: str) -> dict[str, Any]:
    with open(path, encoding="utf-8") as handle:
        data: dict[str, Any] = json.load(handle)
    if data.get("version") != MANIFEST_VERSION:
        raise ValueError(f"Unsupported manifest version in {path}")
    return data


def _save_manifest(path: str, data: dict[str, Any]) -> None:
    partial = f"{path}.partial"
    with open(partial, "w", encoding="utf-8") as handle:
        json.dump(data, handle, indent=2)
    os.replace(partial, path)


async def _paths_in_use(
    db: AsyncSession, organization_id: Optional[str]
) -> dict[str, set[tuple[str, str]]]:
    """Each local file a row points at now, with the rows that do."""
    found: dict[str, set[tuple[str, str]]] = {}
    for ref in await collect_references(db, organization_id):
        if not remote_storage.is_remote_ref(ref.path):
            found.setdefault(real_path(ref.path), set()).add((ref.table, ref.row_id))
    return found


async def rollback(db: AsyncSession, manifest_path: str) -> dict[str, int]:
    data = _load_manifest(manifest_path)
    if data.get("finalized"):
        raise ValueError(
            "This relocation was finalized: the old files are gone, so there is "
            "nothing to roll back to."
        )
    # A finalize that kept some files has already removed others. Their rows
    # stay on the new copy, which is the only one left.
    moves = [m for m in data["moves"] if os.path.isfile(m["old_path"])]
    mapping = {real_path(m["new_path"]): m["old_path"] for m in moves}
    # The rows pointing at the new copies now, not the manifest's list: a
    # recurring event made since the move shares its file and is in no
    # manifest.
    in_use = await _paths_in_use(db, data.get("organization_id"))
    rows = {row for path in mapping for row in in_use.get(path, ())}
    updated = await rewrite_rows(db, rows, mapping)
    still_used = await _paths_in_use(db, data.get("organization_id"))
    removed = 0
    for move in moves:
        old, new = move["old_path"], move["new_path"]
        if real_path(new) in still_used:
            continue
        if os.path.isfile(new):
            file_storage.remove_local_file(new)
            removed += 1
        if real_path(old) not in still_used:
            # Its record was deleted since the move: the old copy goes too.
            file_storage.remove_local_file(old)
    data["rolled_back"] = True
    _save_manifest(manifest_path, data)
    return {"rows_restored": updated, "copies_removed": removed}


async def finalize(db: AsyncSession, manifest_path: str) -> dict[str, int]:
    data = _load_manifest(manifest_path)
    if data.get("rolled_back"):
        raise ValueError(
            "This relocation was rolled back; there is nothing to finalize"
        )
    in_use = await _paths_in_use(db, data.get("organization_id"))
    removed = unverified = still_used = 0
    for move in data["moves"]:
        old, new = move["old_path"], move["new_path"]
        if not os.path.isfile(old):
            continue
        if real_path(old) in in_use:
            logger.error(f"Not removing {old}: a record still points at it")
            still_used += 1
            continue
        # With no row on either copy the record was deleted, and its new copy
        # with it: there is nothing left to verify the old one against.
        if real_path(new) in in_use and not (
            os.path.isfile(new) and _same_contents(old, new)
        ):
            logger.error(f"Not removing {old}: its new copy {new} does not verify")
            unverified += 1
            continue
        file_storage.remove_local_file(old)
        removed += 1
    if not (unverified or still_used):
        data["finalized"] = True
        _save_manifest(manifest_path, data)
    return {
        "old_files_removed": removed,
        "kept_unverified": unverified,
        "kept_still_used": still_used,
    }
