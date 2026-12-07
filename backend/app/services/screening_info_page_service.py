"""The department's physicals information page.

One page per organization (owner decision 2026-12-02: one page per
department, not per requirement): the office where screenings happen, how to
book one, what to bring, the department's FAQ, and the files in the Medical
Screening documents folder. Every member reads it; ``medical_screening.manage``
edits it. Nothing here is PHI — it describes department policy, not a person.
"""

from typing import Any, Dict, List, Optional

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies import user_has_permission
from app.core.utils import generate_uuid
from app.models.admin_hours import AdminHoursCategory
from app.models.document import (
    MEDICAL_SCREENING_FOLDER_SLUG,
    Document,
    DocumentFolder,
    DocumentStatus,
    FolderVisibility,
)
from app.models.medical_screening import ScreeningInfoPage
from app.models.user import User
from app.schemas.medical_screening import (
    FAQ_QUESTION_MAX,
    INFO_RICH_MAX,
    ScreeningInfoDocument,
    ScreeningInfoPageResponse,
    ScreeningInfoPageUpdate,
)
from app.services.documents_service import DocumentsService
from app.utils.org_scoping import assert_in_org
from app.utils.rich_text import normalize_format

#: The page's content columns, in the order the form shows them.
CONTENT_FIELDS = (
    "office_name",
    "address_line1",
    "address_line2",
    "city",
    "state",
    "zip_code",
    "phone",
    "email",
    "hours",
    "scheduling_instructions",
    "preparation_instructions",
    "general_information",
)

#: Files listed on the page at most. A folder of forms runs to a handful; the
#: cap keeps one misfiled bulk upload from turning the page into an archive.
MAX_LISTED_DOCUMENTS = 100


class ScreeningInfoPageService:
    """Reads and writes one organization's information page."""

    def __init__(self, db: AsyncSession):
        self.db = db

    async def get_page(self, organization_id: str) -> Optional[ScreeningInfoPage]:
        result = await self.db.execute(
            select(ScreeningInfoPage).where(
                ScreeningInfoPage.organization_id == str(organization_id)
            )
        )
        return result.scalar_one_or_none()

    async def office_fields(self, organization_id: str) -> Dict[str, Optional[str]]:
        """The office columns as a dict, empty when no page is saved."""
        page = await self.get_page(organization_id)
        if page is None:
            return {}
        return {field: getattr(page, field) for field in CONTENT_FIELDS}

    async def save_page(
        self,
        organization_id: str,
        data: ScreeningInfoPageUpdate,
        updated_by: str,
    ) -> ScreeningInfoPage:
        """Replace the page's content, creating the row on first save.

        Locks the existing row so two officers saving at once serialize
        rather than interleave fields. The first save of all can still race;
        the unique key on ``organization_id`` turns the loser into an
        IntegrityError, which the endpoint reports as a conflict.

        Raises ``ValueError`` for an admin-hours category that is not this
        department's (pitfall #14c).
        """
        set_category = "admin_hours_category_id" in data.model_fields_set
        if set_category and data.admin_hours_category_id is not None:
            await assert_in_org(
                self.db,
                AdminHoursCategory,
                data.admin_hours_category_id,
                organization_id,
                label="admin hours category",
            )
        result = await self.db.execute(
            select(ScreeningInfoPage)
            .where(ScreeningInfoPage.organization_id == str(organization_id))
            .with_for_update()
        )
        page = result.scalar_one_or_none()
        if page is None:
            page = ScreeningInfoPage(
                id=generate_uuid(), organization_id=str(organization_id)
            )
            self.db.add(page)
        for field in CONTENT_FIELDS:
            setattr(page, field, getattr(data, field))
        # Assigned whole, never mutated in place (pitfall #12).
        page.faq_entries = [entry.model_dump() for entry in data.faq_entries]
        page.content_format = data.content_format
        if set_category:
            page.admin_hours_category_id = data.admin_hours_category_id
        page.updated_by = str(updated_by)
        await self.db.flush()
        await self.db.refresh(page)
        return page

    async def _folder(self, organization_id: str) -> Optional[DocumentFolder]:
        # The system root only: a member-made folder that happens to share the
        # slug is not the one this page is about.
        result = await self.db.execute(
            select(DocumentFolder)
            .where(
                DocumentFolder.organization_id == str(organization_id),
                DocumentFolder.slug == MEDICAL_SCREENING_FOLDER_SLUG,
                DocumentFolder.is_system.is_(True),
                DocumentFolder.parent_id.is_(None),
            )
            .limit(1)
        )
        return result.scalar_one_or_none()

    async def _documents_for(
        self, organization_id: str, user: User
    ) -> tuple[Optional[str], List[ScreeningInfoDocument]]:
        """The folder's id and files, or nothing if ``user`` may not open it.

        The same two gates the Documents module applies: the
        ``documents.view`` grant its routes require, and the folder's own
        access rule. A member who fails either sees no files rather than
        names they could not download.
        """
        if not user_has_permission(user, "documents.view"):
            return None, []
        folder = await self._folder(organization_id)
        if folder is None:
            return None, []
        if not await DocumentsService(self.db).can_access_folder(
            folder, organization_id, user
        ):
            return None, []
        return str(folder.id), await self._listed(organization_id, folder)

    async def _listed(
        self, organization_id: str, folder: DocumentFolder
    ) -> List[ScreeningInfoDocument]:
        result = await self.db.execute(
            select(Document)
            .where(
                Document.organization_id == str(organization_id),
                Document.folder_id == str(folder.id),
                Document.status == DocumentStatus.ACTIVE,
            )
            .order_by(Document.name)
            .limit(MAX_LISTED_DOCUMENTS)
        )
        return [
            ScreeningInfoDocument(
                id=str(doc.id),
                name=doc.name,
                description=doc.description,
                file_name=doc.file_name,
                file_size=doc.file_size,
                file_type=doc.file_type,
            )
            for doc in result.scalars().all()
        ]

    async def _content(self, organization_id: str) -> Dict[str, Any]:
        page = await self.get_page(organization_id)
        if page is None:
            return {"is_configured": False}
        content: Dict[str, Any] = {
            field: getattr(page, field) for field in CONTENT_FIELDS
        }
        content["faq_entries"] = _stored_faq(page.faq_entries)
        content["content_format"] = normalize_format(page.content_format)
        content["updated_at"] = page.updated_at
        content["is_configured"] = True
        return content

    async def build_response(
        self, organization_id: str, user: User
    ) -> ScreeningInfoPageResponse:
        folder_id, documents = await self._documents_for(organization_id, user)
        page = await self.get_page(organization_id)
        return ScreeningInfoPageResponse(
            documents=documents,
            documents_folder_id=folder_id,
            admin_hours_category_id=page.admin_hours_category_id if page else None,
            **await self._content(organization_id),
        )

    # -- An applicant's view, through a private link -------------------------

    async def _folder_open_to_every_member(
        self, organization_id: str
    ) -> Optional[DocumentFolder]:
        """The forms folder, only while every member may open it.

        An applicant is not a member and holds no permission, so the folder's
        own access rule cannot be asked about them. What decides instead is
        whether the department has kept the folder as it ships — a library
        folder open to every documents.view holder. One restricted to
        leadership, to an owner, to some positions or behind module rights
        has been narrowed on purpose, and its files are not shown outside the
        department: fail closed.
        """
        folder = await self._folder(organization_id)
        if folder is None:
            return None
        if (
            folder.visibility != FolderVisibility.ORGANIZATION
            or folder.required_permissions
            or folder.allowed_roles
            or folder.owner_user_id
        ):
            return None
        return folder

    async def build_applicant_response(
        self, organization_id: str
    ) -> ScreeningInfoPageResponse:
        """The page an applicant's private link opens, forms included."""
        folder = await self._folder_open_to_every_member(organization_id)
        documents = await self._listed(organization_id, folder) if folder else []
        return ScreeningInfoPageResponse(
            documents=documents,
            documents_folder_id=None,
            **await self._content(organization_id),
        )

    async def applicant_document(
        self, organization_id: str, document_id: str
    ) -> Optional[Document]:
        """A listed form an applicant may download, or None.

        The document must be active, hold a file, and sit in the forms folder
        while that folder is open to every member — the same set the page
        lists, so a link can never reach a file the page would not show.
        """
        folder = await self._folder_open_to_every_member(organization_id)
        if folder is None:
            return None
        result = await self.db.execute(
            select(Document).where(
                Document.id == str(document_id),
                Document.organization_id == str(organization_id),
                Document.folder_id == str(folder.id),
                Document.status == DocumentStatus.ACTIVE,
            )
        )
        document = result.scalar_one_or_none()
        if document is None or not document.file_path:
            return None
        return document


def _stored_faq(value: Any) -> List[Dict[str, str]]:
    """The stored FAQ, read defensively.

    Writes go through ``ScreeningInfoPageUpdate``, so the column holds the
    canonical shape; this only keeps a hand-edited row from failing the page
    every member opens (pitfall #19's "read free-form JSON defensively").
    """
    if not isinstance(value, list):
        return []
    entries = []
    for entry in value:
        if not isinstance(entry, dict):
            continue
        question = str(entry.get("question") or "").strip()
        answer = str(entry.get("answer") or "").strip()
        # Over the response's own limits the whole page would fail to
        # serialize; the entry is left out rather than cut, since a truncated
        # answer can say the opposite of the full one.
        if len(question) > FAQ_QUESTION_MAX or len(answer) > INFO_RICH_MAX:
            continue
        if question and answer:
            entries.append({"question": question, "answer": answer})
    return entries
