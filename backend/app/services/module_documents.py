"""Files a module keeps as real documents, in that module's folder.

Apparatus photos and documents, and finance receipts, are uploaded through
their own module's endpoints and stored as ``Document`` rows in the module's
folder tree (docs/FILE_STORAGE_HARDENING.md decisions 12 and 13). The module
row keeps a ``document_id`` link; the bytes live once, in document storage,
behind the folder's rights.

The module endpoint authorizes the caller against the module record; this
module also holds the download to the document's own folder rights, so a
document moved into a folder the caller cannot open is not served through the
module's door either.
"""

from datetime import date
from typing import Iterable, Optional

from fastapi import HTTPException, Response, UploadFile, status
from loguru import logger
from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.utils import generate_uuid
from app.models.document import Document, DocumentFolder, FolderVisibility
from app.models.user import User
from app.services import file_storage_service as file_storage
from app.services.documents_service import DocumentsService
from app.services.file_storage_service import (
    FileRules,
    FileStorageService,
    PreparedUpload,
    StorageArea,
)
from app.utils import download_names

# Types a browser may render inline from this origin. Everything else is sent
# as an attachment.
_INLINE_IMAGE_TYPES = frozenset({"image/jpeg", "image/png", "image/gif", "image/webp"})

IMAGE_FILE_RULES = FileRules(
    allowed_types={
        "image/jpeg": ".jpg",
        "image/png": ".png",
        "image/gif": ".gif",
        "image/webp": ".webp",
        "image/heic": ".heic",
        "image/heif": ".heif",
    },
    max_bytes=20 * 1024 * 1024,
    description="JPEG, PNG, GIF, WebP or HEIC images",
)

RECEIPT_FILE_RULES = FileRules(
    allowed_types={**IMAGE_FILE_RULES.allowed_types, "application/pdf": ".pdf"},
    max_bytes=20 * 1024 * 1024,
    description="a PDF or a JPEG, PNG, GIF, WebP or HEIC image",
)


async def prepare_document_upload(
    db: AsyncSession,
    upload: UploadFile,
    *,
    rules: FileRules,
    upload_kind: str,
    user: User,
) -> PreparedUpload:
    """*upload* read, scanned and its photo converted or stripped, for
    :func:`store_as_document`. A caller that locks a folder or a record before
    filing calls this first, so a HEIC conversion never runs under its lock."""
    return await FileStorageService(db).prepare_upload(
        upload, rules=rules, upload_kind=upload_kind, user=user
    )


async def store_as_document(
    db: AsyncSession,
    upload: PreparedUpload,
    *,
    user: Optional[User],
    folder: DocumentFolder,
    name: str,
    source_type: str,
    source_id: str,
    description: Optional[str] = None,
    organization_id: Optional[str] = None,
) -> Document:
    """Store *upload*, made by :func:`prepare_document_upload`, and add a
    ``Document`` for it in *folder*.

    Flushes, does not commit: the caller adds its own link row in the same
    transaction. If that transaction fails before it commits, the caller
    removes the file with :func:`discard_file`; never after, when the
    committed rows link it.

    An upload with nobody signed in (a public form) passes ``user=None`` and
    its *organization_id*.
    """
    if organization_id is None:
        if user is None:
            raise ValueError("A document needs a user or an organization")
        organization_id = str(user.organization_id)
    # Chosen before the write so the file is filed under its own document
    # (<org>/documents/<document_id>/).
    document_id = generate_uuid()
    stored = await FileStorageService(db).store_prepared(
        upload,
        organization_id=organization_id,
        area=StorageArea.DOCUMENTS,
        user=user,
        record_id=document_id,
    )
    document = Document(
        id=document_id,
        organization_id=organization_id,
        folder_id=str(folder.id),
        name=name,
        description=description,
        file_name=stored.original_name,
        file_path=stored.path,
        file_size=stored.size,
        file_type=stored.mime_type,
        source_type=source_type,
        source_id=str(source_id),
        uploaded_by=str(user.id) if user is not None else None,
    )
    db.add(document)
    try:
        await db.flush()
    except Exception:
        await file_storage.delete_quietly(stored.path)
        raise
    return document


async def discard_file(document: Optional[Document]) -> None:
    """Remove a just-stored file whose transaction did not commit."""
    if document is not None and document.file_path:
        await file_storage.delete_quietly(document.file_path)


async def document_in_org(
    db: AsyncSession, document_id: Optional[str], organization_id: str
) -> Optional[Document]:
    if not document_id:
        return None
    return (
        await db.execute(
            select(Document).where(
                Document.id == str(document_id),
                Document.organization_id == str(organization_id),
            )
        )
    ).scalar_one_or_none()


async def serve_document(
    db: AsyncSession,
    document_id: Optional[str],
    user: User,
    *,
    name_parts: Iterable[object],
    fallback: str,
    day: Optional[date] = None,
    inline_images: bool = False,
    folder_rights: bool = True,
) -> Response:
    """Serve a module document's bytes, or 404.

    404 rather than 403 for a document the caller's folder rights do not
    admit, so a guessed id does not reveal that the file exists.

    ``folder_rights=False`` is for a record whose own read rule is the
    authority and deliberately reaches further than the folder's: a member
    opens the receipt on their own expense report without holding the
    finance rights that open the Finance folder. The caller must already have
    authorized the record, and the link must be one only that module writes.
    """
    organization_id = str(user.organization_id)
    document = await document_in_org(db, document_id, organization_id)
    if (
        document is None
        or not document.file_path
        or (
            folder_rights
            and not await DocumentsService(db).can_access_document(
                document, organization_id, user
            )
        )
    ):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="File not found"
        )

    path = file_storage.resolve(
        document.file_path, organization_id, StorageArea.DOCUMENTS
    )
    if path is None:
        logger.warning(
            f"Refused to serve document {document.id}: its stored path is outside "
            "the organization's storage"
        )
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="File not found"
        )
    if not await file_storage.exists(path):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="File not found"
        )

    extension = download_names.stored_extension(path)
    media_type = document.file_type or "application/octet-stream"
    inline = inline_images and media_type in _INLINE_IMAGE_TYPES
    return await file_storage.file_response(
        path,
        filename=download_names.descriptive_filename(
            day, *name_parts, extension=extension, fallback=fallback
        ),
        media_type=media_type,
        content_disposition_type="inline" if inline else "attachment",
    )


async def delete_document(db: AsyncSession, document_id: str, user: User) -> None:
    """Delete a module document and its file.

    The module's link rows reference the document with ON DELETE CASCADE, so
    they go with it.
    """
    await DocumentsService(db).delete_document(
        document_id, str(user.organization_id), user
    )


async def rename_record_folder(
    db: AsyncSession,
    organization_id: str,
    old_name: str,
    new_name: str,
    *,
    slug: Optional[str] = None,
    owner_user_id: Optional[str] = None,
) -> None:
    """Keep a record's own folder named after it when the record is renamed.

    A member's personal folder and an apparatus, facility or event folder
    take the record's name once, when they are made, and Documents went on
    showing a member's former surname or an engine's old unit number. Only
    a folder still carrying that name follows: one a manager renamed by
    hand keeps the name they gave it. Runs in the caller's transaction.
    """
    if new_name == old_name:
        return
    query = (
        select(DocumentFolder.id)
        .where(DocumentFolder.organization_id == str(organization_id))
        .where(DocumentFolder.is_system.is_(False))
        .where(DocumentFolder.name == old_name)
    )
    if owner_user_id is not None:
        query = query.where(
            DocumentFolder.owner_user_id == str(owner_user_id),
            DocumentFolder.visibility == FolderVisibility.OWNER,
        )
    elif slug is not None:
        query = query.where(DocumentFolder.slug == slug)
    else:
        raise ValueError("Name the folder by its slug or its owner")
    # Not flushed first: filing into the folder locks it and then the
    # record it belongs to, so the folder has to be written before the
    # caller's change to the record or the two can deadlock. Found by a
    # plain read and written by id, which locks this folder alone.
    with db.no_autoflush:
        folder_ids = (await db.execute(query)).scalars().all()
        if folder_ids:
            await db.execute(
                update(DocumentFolder)
                .where(DocumentFolder.id.in_(folder_ids))
                .where(DocumentFolder.name == old_name)
                .values(name=new_name)
            )
