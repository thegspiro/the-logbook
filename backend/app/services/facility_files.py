"""
What happens to the stored file when a facility photo or document is removed.
"""

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.apparatus import ApparatusDocument, ApparatusPhoto
from app.models.facilities import FacilityDocument, FacilityPhoto
from app.models.finance import CheckRequest, ExpenseLineItem, PurchaseRequest
from app.models.reimbursement_request import ReimbursementRequestDocument
from app.models.user import User
from app.services.documents_service import DocumentsService
from app.utils.document_locks import read_referencing_rows_nowait

# The ``source_type`` of a file uploaded on the facility page itself, as
# opposed to a library document the facility only links.
OWN_UPLOAD_SOURCE_TYPES = frozenset({"facility_photo", "facility_document"})

_LINK_BUSY = (
    "Another record that uses this file is being changed right now; try again "
    "in a moment"
)

# Every other column that can name a stored document.
_OTHER_REFERENCES = (
    ApparatusPhoto.document_id,
    ApparatusDocument.document_id,
    PurchaseRequest.receipt_document_id,
    ExpenseLineItem.receipt_document_id,
    CheckRequest.receipt_document_id,
    ReimbursementRequestDocument.document_id,
)


async def _is_only_record_of_own_upload(
    db: AsyncSession, link: FacilityPhoto | FacilityDocument
) -> bool:
    """Whether ``link`` is the last record of a file its facility uploaded.

    Locks the document first and then reads the records that name it with
    locking reads, the order atop documents_service.py: a link filed while
    this runs waits on the document, and one committed after this
    transaction's snapshot is still seen.
    """
    if not link.document_id:
        return False
    document = await DocumentsService(db).get_document_by_id(
        link.document_id, link.organization_id, for_update=True
    )
    if (
        document is None
        or document.source_type not in OWN_UPLOAD_SOURCE_TYPES
        or str(document.source_id) != str(link.facility_id)
    ):
        return False
    for model in (FacilityPhoto, FacilityDocument):
        linked = await db.scalars(
            select(model.id)
            .where(
                model.organization_id == link.organization_id,
                model.document_id == link.document_id,
            )
            .with_for_update()
        )
        if any(row_id != link.id for row_id in linked):
            return False
    for column in _OTHER_REFERENCES:
        if await read_referencing_rows_nowait(
            db, select(column).where(column == document.id), _LINK_BUSY, exclusive=False
        ):
            return False
    return True


async def delete_with_own_upload(
    db: AsyncSession, link: FacilityPhoto | FacilityDocument, user: User
) -> bool:
    """Delete the file behind ``link`` too, when it was this facility's own.

    Returns False, having changed nothing, when the file is to be kept: the
    caller then removes only the link. The caller's ``facilities.delete`` is
    the authority (owner decision 2026-12-16, FAC2-24), so the Documents
    folder's own write rule is not asked; that role may hold no Documents
    permission at all.
    """
    if not await _is_only_record_of_own_upload(db, link):
        return False
    return await DocumentsService(db).delete_document(
        str(link.document_id), link.organization_id, user
    )
