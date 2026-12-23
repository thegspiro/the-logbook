"""
Documents Pydantic Schemas

Request and response schemas for document management endpoints.
"""

from datetime import datetime
from typing import List, Optional
from uuid import UUID

from pydantic import AliasChoices, BaseModel, ConfigDict, Field

from app.models.document import DocumentStatus
from app.schemas.base import UTCResponseBase

# Both are stored in TEXT columns, which hold 65,535 bytes: longer than that
# failed the save with nothing said about which field was too long.
DESCRIPTION_MAX = 2000
TAGS_MAX = 1000

# ============================================
# Document Folder Schemas
# ============================================


class DocumentFolderCreate(BaseModel):
    """Schema for creating a document folder"""

    name: str = Field(..., min_length=1, max_length=255)
    description: Optional[str] = Field(None, max_length=DESCRIPTION_MAX)
    color: str = Field(default="#3B82F6", max_length=20)
    icon: str = Field(default="folder", max_length=50)
    parent_id: Optional[UUID] = None
    visibility: str = Field(
        default="organization", pattern="^(organization|leadership|owner)$"
    )
    owner_user_id: Optional[UUID] = None
    #: Position slugs; only on a folder open to the organization.
    allowed_roles: Optional[List[str]] = Field(None, max_length=100)
    #: Permission names, any one of which admits (see
    #: DocumentsService._folder_admits_user).
    required_permissions: Optional[List[str]] = Field(None, max_length=50)
    #: Not stored. True confirms a folder only full administrators could
    #: open (error LB-DOC-001 asks for it).
    confirm_admin_only: bool = False


class DocumentFolderUpdate(BaseModel):
    """Schema for updating a document folder"""

    name: Optional[str] = Field(None, min_length=1, max_length=255)
    description: Optional[str] = Field(None, max_length=DESCRIPTION_MAX)
    color: Optional[str] = Field(None, max_length=20)
    icon: Optional[str] = Field(None, max_length=50)
    parent_id: Optional[UUID] = None
    visibility: Optional[str] = Field(None, pattern="^(organization|leadership|owner)$")
    owner_user_id: Optional[UUID] = None
    allowed_roles: Optional[List[str]] = Field(None, max_length=100)
    required_permissions: Optional[List[str]] = Field(None, max_length=50)
    confirm_admin_only: bool = False


class DocumentFolderResponse(UTCResponseBase):
    """Schema for folder response"""

    id: UUID
    organization_id: UUID
    name: str
    slug: Optional[str] = None
    description: Optional[str] = None
    color: str
    icon: str
    is_system: bool = False
    sort_order: int = 0
    parent_id: Optional[UUID] = None
    visibility: str = "organization"
    owner_user_id: Optional[UUID] = None
    allowed_roles: Optional[List[str]] = None
    required_permissions: Optional[List[str]] = None
    document_count: Optional[int] = 0
    created_at: datetime
    updated_at: datetime
    created_by: Optional[UUID] = None

    model_config = ConfigDict(from_attributes=True)


class FolderRoleOption(BaseModel):
    """A position a folder can be restricted to (``allowed_roles`` holds ids)."""

    id: str
    slug: str
    name: str


# ============================================
# Document Schemas
# ============================================


class DocumentUpdate(BaseModel):
    """Schema for updating a document"""

    name: Optional[str] = Field(None, min_length=1, max_length=255)
    description: Optional[str] = Field(None, max_length=DESCRIPTION_MAX)
    folder_id: Optional[UUID] = None
    tags: Optional[str] = Field(None, max_length=TAGS_MAX)
    # DOC-6: constrain to the enum so an arbitrary string can't be set as a
    # document's status via the bare setattr in update_document (Pydantic
    # rejects an invalid value with 422 at the boundary).
    status: Optional[DocumentStatus] = None


class DocumentResponse(UTCResponseBase):
    """Schema for document response"""

    id: UUID
    organization_id: UUID
    folder_id: Optional[UUID] = None
    name: str
    description: Optional[str] = None
    file_name: Optional[str] = None
    file_size: int = Field(
        0, validation_alias=AliasChoices("download_size", "file_size")
    )
    file_type: Optional[str] = None
    has_file: bool = True
    status: str = "active"
    version: int = 1
    tags: Optional[str] = None
    created_at: datetime
    updated_at: datetime
    uploaded_by: Optional[UUID] = None
    uploader_name: Optional[str] = None
    folder_name: Optional[str] = None
    # Set while the minutes this document was published from are reopened for
    # correction (MM-17); the Documents screen shows a "Being corrected" notice.
    under_correction_since: Optional[datetime] = None
    # What generated the document ("meeting_minutes" for published minutes),
    # so the screen can offer the files published with it.
    source_type: Optional[str] = None

    model_config = ConfigDict(from_attributes=True)


class PublishedMinutesAttachmentResponse(UTCResponseBase):
    """A file listed by a published minutes document.

    Carries no storage path and no uploader: a library reader is told what the
    file is, and opens it through the document.
    """

    id: str
    title: str
    category: str
    description: Optional[str] = None
    original_name: str
    mime_type: str
    file_size: int
    sha256: str
    uploaded_at: datetime

    model_config = ConfigDict(from_attributes=True)


class DocumentsListResponse(BaseModel):
    """Schema for paginated documents list"""

    documents: List[DocumentResponse]
    total: int
    skip: int
    limit: int


class UploadFolderOption(BaseModel):
    """A folder the caller may upload into."""

    id: str
    #: Folder names from the root down, joined with " / ".
    path: str
    visibility: str
    #: General Documents, where an upload with no folder chosen is filed.
    is_default: bool = False


class FoldersListResponse(BaseModel):
    """Schema for paginated folders list"""

    folders: List[DocumentFolderResponse]
    total: int
    skip: int
    limit: int


# ============================================
# Summary Schemas
# ============================================


class DocumentsSummary(BaseModel):
    """Schema for documents module summary"""

    total_documents: int
    total_folders: int
    total_size_bytes: int
    documents_this_month: int


# ============================================
# Minutes-publish response
# ============================================


class PublishedDocumentResponse(UTCResponseBase):
    """Document response for the minutes-publish endpoint.

    A minutes-specific projection: renames model columns (name -> title,
    file_type -> mime_type, uploaded_by -> created_by) and returns tags as a
    list. Distinct from the endpoint ``DocumentResponse`` above.
    """

    id: str
    organization_id: str
    folder_id: Optional[str] = None
    title: str
    description: Optional[str] = None
    document_type: str
    file_name: Optional[str] = None
    file_size: Optional[int] = None
    mime_type: Optional[str] = None
    content_html: Optional[str] = None
    source_type: Optional[str] = None
    source_id: Optional[str] = None
    under_correction_since: Optional[datetime] = None
    tags: Optional[List[str]] = None
    created_by: Optional[str] = None
    created_at: datetime
    updated_at: datetime
    # Whether the department's settings allow these minutes to be posted
    # publicly, and whether a public copy was posted by this publish. The
    # screen reports these; it does not work them out.
    public_allowed: bool = False
    public_posted: bool = False

    model_config = ConfigDict(from_attributes=True)
