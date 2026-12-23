"""Files and signatures given as answers to a form.

The browser sends a file answer as JSON text (``{"name", "data": <data URL>}``)
and a signature as a PNG data URL. Neither is kept in the answers: the bytes
become a ``Document`` in the Form Uploads folder and the stored answer is a
link to it (owner decision, 2026-12-16, FORM2-4)::

    {"document_id", "file_name", "file_size", "file_type"}

Every submission path runs in the same order. :func:`prepare` decodes, scans
and converts before anything is locked; ``_sanitize_submission_data`` passes
the resulting :class:`FileAnswer` through; :func:`store` writes the files in
the submission's own transaction. A caller whose transaction then fails hands
the documents to :func:`discard`.

Forms owns these documents. They are deleted with their submission
(:func:`delete_for_submissions`) and the Documents screens may download one
but not move or delete it.
"""

import base64
import binascii
import io
import json
from dataclasses import dataclass
from typing import Any, Dict, Iterable, List, Optional, Set, Tuple

from fastapi import HTTPException, UploadFile
from sqlalchemy import delete, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.document import FORM_DOCUMENT_SOURCE_TYPE, Document
from app.models.forms import FieldType, Form, FormField, FormSubmission
from app.models.pending_file_deletion import PendingDeletionReason
from app.services import file_storage_service as file_storage
from app.services import pending_file_deletions
from app.services.documents_service import DocumentsService
from app.services.file_storage_service import (
    FileRules,
    FileStorageService,
    PreparedUpload,
    StorageArea,
)
from app.services.module_documents import discard_file, store_as_document

FILE_FIELD_TYPES = frozenset({FieldType.FILE.value, FieldType.SIGNATURE.value})

# The same limit the file control states (MAX_FILE_SIZE in FieldRenderer.tsx).
FORM_FILE_RULES = FileRules(
    allowed_types={
        "application/pdf": ".pdf",
        "application/msword": ".doc",
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document": (
            ".docx"
        ),
        "application/vnd.ms-excel": ".xls",
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": ".xlsx",
        "text/plain": ".txt",
        "text/csv": ".csv",
        "image/jpeg": ".jpg",
        "image/png": ".png",
        "image/gif": ".gif",
        "image/webp": ".webp",
        "image/heic": ".heic",
        "image/heif": ".heif",
    },
    max_bytes=10 * 1024 * 1024,
    description="PDF, Word, Excel, text, CSV, images",
)

SIGNATURE_RULES = FileRules(
    allowed_types={"image/png": ".png"},
    max_bytes=1024 * 1024,
    description="a signature drawn on the form",
)

_NAME_LIMIT = 255


class FileAnswer(dict):
    """The stored form of a file or signature answer.

    A class of its own so that ``_sanitize_submission_data`` can tell one made
    here from a dict a client sent: a submitted ``{"document_id": ...}`` must
    never be stored as a link to somebody else's document.
    """


@dataclass
class PreparedAnswer:
    field_id: str
    label: str
    upload: PreparedUpload
    answer: FileAnswer


class FormFileError(ValueError):
    """An answer that is not a file this form can take; the text is shown."""


def _type(field: Any) -> str:
    return str(getattr(field.field_type, "value", field.field_type))


def is_file_field(field: Any) -> bool:
    return _type(field) in FILE_FIELD_TYPES


def is_file_answer(value: Any) -> bool:
    """Whether a *stored* answer is a link to a document."""
    return isinstance(value, dict) and bool(value.get("document_id"))


def answer_text(value: Any) -> Any:
    """A stored answer as text for a record another module keeps.

    An applicant's record or an event request takes the file's name; the file
    itself stays with the submission, behind its rights.
    """
    return value.get("file_name") or "" if is_file_answer(value) else value


def text_answers(data: Any) -> Dict[str, Any]:
    """*data* with each file answer replaced by :func:`answer_text`."""
    if not isinstance(data, dict):
        return {}
    return {key: answer_text(value) for key, value in data.items()}


def _decode_data_url(data_url: Any, label: str, rules: FileRules) -> bytes:
    if not isinstance(data_url, str) or not data_url.startswith("data:"):
        raise FormFileError(f"'{label}' could not be read. Attach it again")
    header, _, encoded = data_url.partition(",")
    if not header.endswith(";base64"):
        raise FormFileError(f"'{label}' could not be read. Attach it again")
    # Refused on the encoded length, before the decode doubles the memory.
    if len(encoded) > (rules.max_bytes + 2) // 3 * 4:
        limit_mb = rules.max_bytes // (1024 * 1024)
        raise FormFileError(f"The file for '{label}' is larger than {limit_mb} MB")
    try:
        return base64.b64decode(encoded, validate=True)
    except (binascii.Error, ValueError):
        raise FormFileError(f"'{label}' could not be read. Attach it again")


def _read_answer(field: Any, value: Any) -> Tuple[bytes, str, FileRules]:
    label = str(field.label)
    if not isinstance(value, str):
        raise FormFileError(f"'{label}' could not be read. Attach it again")
    if _type(field) == FieldType.SIGNATURE.value:
        content = _decode_data_url(value, label, SIGNATURE_RULES)
        return content, "signature.png", SIGNATURE_RULES
    try:
        sent = json.loads(value)
    except ValueError:
        sent = None
    if not isinstance(sent, dict):
        raise FormFileError(f"'{label}' could not be read. Attach it again")
    name = sent.get("name")
    name = name if isinstance(name, str) and name.strip() else "file"
    return (
        _decode_data_url(sent.get("data"), label, FORM_FILE_RULES),
        name,
        FORM_FILE_RULES,
    )


async def prepare(
    db: AsyncSession,
    data: Dict[str, Any],
    fields: Iterable[Any],
    visible_ids: Iterable[str],
    *,
    organization_id: Any,
    user: Any = None,
) -> Tuple[Dict[str, Any], List[PreparedAnswer]]:
    """*data* with each file and signature read, scanned and ready to store.

    Call before taking a lock: a scan or a HEIC conversion can take seconds.
    Raises :class:`FormFileError` for a file the form cannot take. A scanner
    that is down stays an ``HTTPException`` (503), because sending again later
    is what fixes it.
    """
    visible = set(visible_ids)
    cleaned = dict(data)
    prepared: List[PreparedAnswer] = []
    for field in fields:
        field_id = str(field.id)
        if not is_file_field(field) or field_id not in visible:
            continue
        value = data.get(field_id)
        if value is None or (isinstance(value, str) and not value.strip()):
            continue
        content, name, rules = _read_answer(field, value)
        upload = UploadFile(file=io.BytesIO(content), filename=name)
        try:
            ready = await FileStorageService(db).prepare_upload(
                upload,
                rules=rules,
                upload_kind="form_answer",
                user=user,
                organization_id=organization_id,
            )
            # Every file is refused or scanned here, before the submission
            # writes anything: a detection commits its security alert on this
            # session, and must not take half a submission with it.
            ready, mime = await FileStorageService(db).scan_prepared(
                ready, user=user, organization_id=organization_id
            )
        except HTTPException as exc:
            if exc.status_code >= 500:
                raise
            raise FormFileError(f"'{field.label}': {exc.detail}")
        answer = FileAnswer(
            file_name=(ready.original_name or name)[:_NAME_LIMIT],
            file_size=len(ready.content),
            file_type=mime,
        )
        cleaned[field_id] = answer
        prepared.append(
            PreparedAnswer(
                field_id=field_id,
                label=str(field.label),
                upload=ready,
                answer=answer,
            )
        )
    return cleaned, prepared


async def _sensitive_now(
    db: AsyncSession, organization_id: str, form_id: str
) -> Set[str]:
    """The form's sensitive questions as committed now, held until the caller
    commits.

    The fields were loaded before the files were scanned, and a manager may
    have marked one sensitive since. Marking one locks the form, then moves the
    files already stored (``FormsService._seal_existing_answers``), so the form
    is locked first here too: that change is either seen here or waits for this
    submission and moves its file. Both reads lock, because a plain one answers
    from the transaction's earlier snapshot (CLAUDE.md pitfall #27).
    """
    await db.execute(
        select(Form.id)
        .where(Form.id == form_id, Form.organization_id == organization_id)
        .with_for_update(read=True)
    )
    rows = await db.execute(
        select(FormField.id, FormField.is_sensitive)
        .where(FormField.form_id == form_id)
        .with_for_update(read=True)
    )
    return {str(field_id) for field_id, is_sensitive in rows if is_sensitive}


async def store(
    db: AsyncSession,
    prepared: List[PreparedAnswer],
    stored: List[Document],
    *,
    organization_id: str,
    submission_id: str,
    form: Form,
    kept_ids: Iterable[str],
    user: Any = None,
) -> None:
    """File each prepared answer and complete its link. Flushes, does not commit.

    *kept_ids* are the answers the submission stores; a file whose question
    turned out hidden is not written. Each document is appended to *stored* as
    it is made, so the caller can :func:`discard` them if this or anything
    after it fails before the commit.
    """
    kept = set(kept_ids)
    kept_files = [item for item in prepared if item.field_id in kept]
    if not kept_files:
        return
    sensitive = await _sensitive_now(db, str(organization_id), str(form.id))
    for item in kept_files:
        folder = await DocumentsService(db).ensure_form_uploads_folder(
            organization_id, sensitive=item.field_id in sensitive
        )
        document = await store_as_document(
            db,
            item.upload,
            organization_id=organization_id,
            user=user,
            folder=folder,
            name=f"{form.name}: {item.label}"[:_NAME_LIMIT],
            source_type=FORM_DOCUMENT_SOURCE_TYPE,
            source_id=submission_id,
        )
        stored.append(document)
        item.answer.update(
            document_id=str(document.id),
            file_name=document.file_name,
            file_size=document.file_size,
            file_type=document.file_type,
        )


async def discard(stored: List[Document]) -> None:
    """Remove the files of a submission that did not commit."""
    while stored:
        await discard_file(stored.pop())


async def move_to_sensitive(
    db: AsyncSession, organization_id: str, document_ids: Iterable[str]
) -> None:
    """Refile answers whose question was just marked sensitive, so the file is
    behind the same right as the answer that links it."""
    ids = list(document_ids)
    if not ids:
        return
    folder = await DocumentsService(db).ensure_form_uploads_folder(
        organization_id, sensitive=True
    )
    await db.execute(
        update(Document)
        .where(
            Document.id.in_(ids),
            Document.organization_id == str(organization_id),
            Document.source_type == FORM_DOCUMENT_SOURCE_TYPE,
        )
        .values(folder_id=str(folder.id))
    )


async def delete_for_submissions(
    db: AsyncSession, submission_ids: Iterable[str], organization_id: Any = None
) -> Dict[str, List[str]]:
    """Delete the documents of *submission_ids*, in the caller's transaction.

    The files are queued in the same transaction and removed by
    :func:`remove_queued` after the commit, or by the hourly sweep. Returns
    the queued ids by organization. *organization_id* is None only for the
    retention sweep's platform-wide classes.
    """
    ids = [str(submission_id) for submission_id in submission_ids]
    if not ids:
        return {}
    query = select(Document.id, Document.organization_id, Document.file_path).where(
        Document.source_type == FORM_DOCUMENT_SOURCE_TYPE,
        Document.source_id.in_(ids),
    )
    if organization_id is not None:
        query = query.where(Document.organization_id == str(organization_id))
    rows = (await db.execute(query.order_by(Document.id).with_for_update())).all()
    paths: Dict[str, Dict[str, StorageArea]] = {}
    for _document_id, org_id, file_path in rows:
        confined = (
            file_storage.resolve(file_path, org_id, StorageArea.DOCUMENTS)
            if file_path
            else None
        )
        if confined is not None:
            paths.setdefault(str(org_id), {})[confined] = StorageArea.DOCUMENTS
    queued = {
        org_id: pending_file_deletions.enqueue(
            db, org_id, by_area, PendingDeletionReason.DOCUMENT_DELETED
        )
        for org_id, by_area in paths.items()
    }
    if rows:
        await db.execute(delete(Document).where(Document.id.in_([r[0] for r in rows])))
    return queued


def linked_answer(
    submission: FormSubmission, field_id: str, sensitive_ids: Iterable[str]
) -> Tuple[Optional[Dict[str, Any]], bool]:
    """The file answer *submission* holds for *field_id*, and whether it is
    sensitive (by where it is stored or by the field's current flag)."""
    sealed = submission.sensitive_data
    if isinstance(sealed, dict) and is_file_answer(sealed.get(field_id)):
        return sealed[field_id], True
    data = submission.data
    if isinstance(data, dict) and is_file_answer(data.get(field_id)):
        return data[field_id], field_id in set(sensitive_ids)
    return None, False


async def remove_queued(db: AsyncSession, queued: Dict[str, List[str]]) -> None:
    """Remove the files :func:`delete_for_submissions` queued, once committed.

    Never raises: the delete has already happened, and a file that will not go
    stays queued for the hourly sweep.
    """
    for organization_id, ids in queued.items():
        await DocumentsService(db)._remove_queued_files(ids, organization_id)
