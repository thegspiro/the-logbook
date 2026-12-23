"""
Documents Database Models

SQLAlchemy models for document management including folders,
documents, and version tracking.
"""

import enum
from codecs import BOM_UTF8
from datetime import datetime
from typing import TYPE_CHECKING, Optional

from sqlalchemy import (
    JSON,
    BigInteger,
    Boolean,
    DateTime,
    Enum,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
)
from sqlalchemy.dialects import mysql
from sqlalchemy.ext.hybrid import hybrid_property
from sqlalchemy.orm import Mapped, backref, mapped_column, relationship
from sqlalchemy.sql import ColumnElement, and_, case, func

from app.core.database import Base
from app.core.utils import generate_uuid

if TYPE_CHECKING:
    from app.models.user import User


class DocumentStatus(str, enum.Enum):
    """Status of a document"""

    ACTIVE = "active"
    ARCHIVED = "archived"


class DocumentType(str, enum.Enum):
    """How the document was created"""

    UPLOADED = "uploaded"
    GENERATED = "generated"


class FolderVisibility(str, enum.Enum):
    """Who can see a folder and its contents"""

    ORGANIZATION = "organization"  # All org members with documents.view
    LEADERSHIP = "leadership"  # Only the library managers (documents.manage)
    OWNER = "owner"  # Only the owner_user_id


# Module rights stamped on each module's system root (owner decision,
# 2026-10-09, docs/FILE_STORAGE_HARDENING.md decision 19). Any one admits a
# reader; a write needs one that is not view-tier. Children inherit through
# the ancestor walk in DocumentsService.can_access_folder, so only the root
# carries the list. A migration stamps existing roots with a frozen copy;
# change these and that copy needs a new revision, not an edit.
TRAINING_FOLDER_PERMISSIONS = ["training.view", "training.manage"]
EVENTS_FOLDER_PERMISSIONS = ["events.view", "events.edit", "events.manage"]
APPARATUS_FOLDER_PERMISSIONS = [
    "apparatus.view",
    "apparatus.edit",
    "apparatus.manage",
]
# The facility tree has two tiers (owner decision FAC-13, 2026-10-11).
#
# FACILITY_FOLDER_PERMISSIONS is the sensitive tier — the five sensitive
# record families (access keys, utility accounts, capital projects, insurance,
# occupants) are gated on it, and so are the folders holding their files:
# Blueprints & Permits, Insurance & Leases, Capital Projects and the
# restricted Facility Documents folder.
#
# FACILITY_ACCESS_PERMISSIONS is "any facilities access": the baseline
# facilities.view grant (secretary, quartermaster, safety and training
# officers) plus every grant above it. It gates the Facility Files root, each
# facility's own folder, and the operational Photos, Maintenance Records and
# Inspection Reports sub-folders. Write is unchanged — the view tiers are
# read-only, so only facilities.edit/manage admit a mutation on either tier.
FACILITY_FOLDER_PERMISSIONS = [
    "facilities.view_sensitive",
    "facilities.edit",
    "facilities.manage",
]
FACILITY_ACCESS_PERMISSIONS = [
    "facilities.view",
    "facilities.view_sensitive",
    "facilities.edit",
    "facilities.manage",
]
FINANCE_FOLDER_PERMISSIONS = ["finance.view", "finance.manage", "finance.approve"]
SEPARATIONS_FOLDER_PERMISSIONS = ["members.manage"]
# History documents (owner-approved spec, 2026-11-14). history.manage alone,
# not the view tier: the folder holds the originals, metadata and all, and
# only history.manage downloads an original. history.view holders read the
# stripped copies through the History pages instead.
HISTORY_FOLDER_PERMISSIONS = ["history.manage"]
#: ``Document.source_type`` of a History document: History owns its catalogue,
#: stripped copy and change history, so the Documents module may download one
#: but never rename, move or delete it.
HISTORY_DOCUMENT_SOURCE_TYPE = "history_document"

# Files and signatures given as form answers (owner decision, 2026-12-16).
# forms.manage is what reading a submission takes, so it is what opening its
# files takes. Answers to a question marked sensitive go in a sub-folder that
# also asks for sensitive_answers.view.
FORM_UPLOADS_FOLDER_PERMISSIONS = ["forms.manage"]
SENSITIVE_FORM_UPLOADS_FOLDER_PERMISSIONS = ["sensitive_answers.view"]
#: ``Document.source_type`` of a form answer's file; ``source_id`` is the
#: submission. The answer links the document, so Documents may download one
#: but never move or delete it: it goes with its submission.
FORM_DOCUMENT_SOURCE_TYPE = "form_submission"
#: Documents another module links to and answers for.
MODULE_OWNED_SOURCE_TYPES = frozenset(
    {HISTORY_DOCUMENT_SOURCE_TYPE, FORM_DOCUMENT_SOURCE_TYPE}
)


# System folders created automatically for each organization
SYSTEM_FOLDERS = [
    {
        "slug": "meeting-minutes",
        "name": "Meeting Minutes",
        "description": "Published meeting minutes",
        "sort_order": 0,
        "icon": "clipboard-list",
        "color": "text-cyan-400",
    },
    {
        "slug": "sops",
        "name": "SOPs & Procedures",
        "description": "Standard Operating Procedures",
        "sort_order": 1,
        "icon": "file-text",
        "color": "text-amber-400",
    },
    {
        "slug": "policies",
        "name": "Policies",
        "description": "Department policies and guidelines",
        "sort_order": 2,
        "icon": "shield",
        "color": "text-blue-400",
    },
    {
        "slug": "forms",
        "name": "Forms & Templates",
        "description": "Blank forms and document templates",
        "sort_order": 3,
        "icon": "file",
        "color": "text-green-400",
    },
    {
        "slug": "reports",
        "name": "Reports",
        "description": "Monthly, quarterly, and annual reports",
        "sort_order": 4,
        "icon": "bar-chart",
        "color": "text-purple-400",
    },
    {
        "slug": "training",
        "name": "Training Materials",
        "description": "Training manuals and reference materials",
        "sort_order": 5,
        "icon": "book-open",
        "color": "text-red-400",
        "required_permissions": TRAINING_FOLDER_PERMISSIONS,
    },
    {
        "slug": "general",
        "name": "General Documents",
        "description": "Miscellaneous department files",
        "sort_order": 6,
        "icon": "folder",
        "color": "text-slate-400",
    },
    {
        "slug": "members",
        "name": "Member Files",
        "description": "Per-member folders (auto-created, access-controlled)",
        "sort_order": 7,
        "icon": "users",
        "color": "text-emerald-400",
        # Personal descendants enforce OWNER access. Keeping the navigation
        # root organization-visible lets each owner satisfy every ancestor.
        "visibility": FolderVisibility.ORGANIZATION,
    },
    {
        "slug": "apparatus",
        "name": "Apparatus Files",
        "description": "Per-vehicle folders with categorized sub-folders",
        "sort_order": 8,
        "icon": "truck",
        "color": "text-orange-400",
        "visibility": FolderVisibility.ORGANIZATION,
        "required_permissions": APPARATUS_FOLDER_PERMISSIONS,
    },
    {
        "slug": "facilities",
        "name": "Facility Files",
        "description": "Per-facility folders with categorized sub-folders",
        "sort_order": 9,
        "icon": "building",
        "color": "text-indigo-400",
        # Facility permissions, rather than document leadership, gate this
        # tree. The root admits any facilities access; the sensitive
        # sub-folders beneath it narrow that (FAC-13).
        "visibility": FolderVisibility.ORGANIZATION,
        "required_permissions": FACILITY_ACCESS_PERMISSIONS,
    },
    {
        "slug": "events",
        "name": "Event Attachments",
        "description": "Per-event attachment folders",
        "sort_order": 10,
        "icon": "calendar",
        "color": "text-rose-400",
        "required_permissions": EVENTS_FOLDER_PERMISSIONS,
    },
    {
        "slug": "member-separations",
        "name": "Member Separations",
        "description": "Property-return reports for departed members",
        "sort_order": 11,
        "icon": "user-minus",
        "color": "text-stone-400",
        # A property-return report names the departed member, quotes the
        # reason for the separation (involuntary ones included) and prints
        # their home address so the report can be posted to them. Filing that
        # in "Reports" — ORGANIZATION visibility, i.e. every documents.view
        # holder — published a dropped member's address and the grounds for
        # their removal to the whole department. Same hazard, and the same
        # answer, as executive minutes: see the MM2-1 note in
        # DocumentService.publish_minutes. Gated on members.manage, the
        # grant the separation workflow itself runs behind.
        "visibility": FolderVisibility.ORGANIZATION,
        "required_permissions": SEPARATIONS_FOLDER_PERMISSIONS,
    },
    {
        "slug": "finance",
        "name": "Finance",
        "description": "Receipts and finance records",
        "sort_order": 12,
        "icon": "receipt",
        "color": "text-lime-400",
        "required_permissions": FINANCE_FOLDER_PERMISSIONS,
    },
    {
        "slug": "history",
        "name": "History",
        "description": "The archive's documents, catalogued in History",
        "sort_order": 13,
        "icon": "landmark",
        "color": "text-yellow-400",
        "required_permissions": HISTORY_FOLDER_PERMISSIONS,
    },
    {
        # The forms and handouts the physicals information page lists. A
        # library folder like Forms & Templates: every documents.view holder
        # reads it, because every member is sent to that page. It is for the
        # department's blank forms only — a member's own results are PHI and
        # belong in the Medical Screening records, never here.
        "slug": "medical-screening",
        "name": "Medical Screening",
        "description": "Blank forms and handouts for physicals (no member results)",
        "sort_order": 14,
        "icon": "stethoscope",
        "color": "text-sky-400",
    },
    {
        "slug": "form-uploads",
        "name": "Form Uploads",
        "description": "Files and signatures sent with form responses",
        "sort_order": 15,
        "icon": "file-up",
        "color": "text-teal-400",
        "required_permissions": FORM_UPLOADS_FOLDER_PERMISSIONS,
    },
]

#: The system folder the physicals information page lists.
MEDICAL_SCREENING_FOLDER_SLUG = "medical-screening"


def system_folder_fields(slug: str) -> dict:
    """``DocumentFolder`` constructor arguments for the system root *slug*.

    Every code path that creates a root goes through this, so a root built
    lazily by a module carries the same visibility and rights as one built by
    the reconciler. Lists are copied: the JSON column must not share an
    object with this module-level definition.
    """
    definition = next(s for s in SYSTEM_FOLDERS if s["slug"] == slug)
    fields = dict(definition)
    fields.setdefault("visibility", FolderVisibility.ORGANIZATION)
    required = fields.get("required_permissions")
    fields["required_permissions"] = (
        list(required) if isinstance(required, list) and required else None
    )
    fields["is_system"] = True
    return fields


# Standard sub-folders auto-created inside each apparatus folder
APPARATUS_SUB_FOLDERS = [
    {
        "slug": "photos",
        "name": "Photos",
        "description": "Exterior, interior, damage, and detail photos",
        "sort_order": 0,
        "icon": "camera",
        "color": "text-sky-400",
    },
    {
        "slug": "registration-insurance",
        "name": "Registration & Insurance",
        "description": "Titles, registration, and insurance documents",
        "sort_order": 1,
        "icon": "shield",
        "color": "text-blue-400",
    },
    {
        "slug": "maintenance",
        "name": "Maintenance Records",
        "description": "Invoices, work orders, and service reports",
        "sort_order": 2,
        "icon": "wrench",
        "color": "text-amber-400",
    },
    {
        "slug": "inspections",
        "name": "Inspection & Compliance",
        "description": "Inspection certificates and NFPA documentation",
        "sort_order": 3,
        "icon": "clipboard-check",
        "color": "text-green-400",
    },
    {
        "slug": "manuals",
        "name": "Manuals & References",
        "description": "Operator manuals and technical documentation",
        "sort_order": 4,
        "icon": "book-open",
        "color": "text-purple-400",
    },
]

# Standard sub-folders auto-created inside each facility folder.
#
# ``sensitive`` picks the tier (FAC-13): True stamps FACILITY_FOLDER_PERMISSIONS,
# False stamps FACILITY_ACCESS_PERMISSIONS. Photos, maintenance and inspection
# records are operational and open to every facilities role; floor plans stay
# sensitive (owner decision), as do the two FAC-5 sensitive families.
#
# ``documents`` is where a file attached through a facility's Documents list
# is filed. Those records are gated on the sensitive tier, so their files are
# too — they used to sit directly in the facility's own folder, which now
# admits any facilities access and can no longer hold them.
FACILITY_PHOTOS_SUB_FOLDER = "photos"
FACILITY_DOCUMENTS_SUB_FOLDER = "documents"
FACILITY_SUB_FOLDERS = [
    {
        "slug": FACILITY_PHOTOS_SUB_FOLDER,
        "name": "Photos",
        "description": "Building exterior, interior, and detail photos",
        "sort_order": 0,
        "icon": "camera",
        "color": "text-sky-400",
        "sensitive": False,
    },
    {
        "slug": "blueprints-permits",
        "name": "Blueprints & Permits",
        "description": "Floor plans, blueprints, and building permits",
        "sort_order": 1,
        "icon": "map",
        "color": "text-blue-400",
        "sensitive": True,
    },
    {
        "slug": "maintenance",
        "name": "Maintenance Records",
        "description": "Work orders, service reports, and repair records",
        "sort_order": 2,
        "icon": "wrench",
        "color": "text-amber-400",
        "sensitive": False,
    },
    {
        "slug": "inspections",
        "name": "Inspection Reports",
        "description": "Building inspections and compliance reports",
        "sort_order": 3,
        "icon": "clipboard-check",
        "color": "text-green-400",
        "sensitive": False,
    },
    {
        "slug": "insurance-leases",
        "name": "Insurance & Leases",
        "description": "Insurance policies, lease agreements, and property documents",
        "sort_order": 4,
        "icon": "shield",
        "color": "text-red-400",
        "sensitive": True,
    },
    {
        "slug": "capital-projects",
        "name": "Capital Projects",
        "description": "Renovation plans, bids, and project documents",
        "sort_order": 5,
        "icon": "hard-hat",
        "color": "text-orange-400",
        "sensitive": True,
    },
    {
        "slug": FACILITY_DOCUMENTS_SUB_FOLDER,
        "name": "Facility Documents",
        "description": "Files attached to the facility's Documents list",
        "sort_order": 6,
        "icon": "file-text",
        "color": "text-indigo-400",
        "sensitive": True,
    },
]


def facility_sub_folder_definition(sub_slug: str) -> dict:
    """The FACILITY_SUB_FOLDERS entry for *sub_slug*."""
    return next(d for d in FACILITY_SUB_FOLDERS if d["slug"] == sub_slug)


def facility_sub_folder_permissions(sub_slug: str) -> list[str]:
    """The ``required_permissions`` a facility sub-folder carries (a copy)."""
    tier = (
        FACILITY_FOLDER_PERMISSIONS
        if facility_sub_folder_definition(sub_slug)["sensitive"]
        else FACILITY_ACCESS_PERMISSIONS
    )
    return list(tier)


class DocumentFolder(Base):
    """
    Document Folder model

    Represents a folder for organizing documents.
    Supports nested folders via parent_id.
    """

    __tablename__ = "document_folders"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
    )

    # Folder Information
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    slug: Mapped[Optional[str]] = mapped_column(String(100), nullable=True)
    description: Mapped[Optional[str]] = mapped_column(Text)
    color: Mapped[Optional[str]] = mapped_column(String(20), default="#3B82F6")
    icon: Mapped[Optional[str]] = mapped_column(String(50), default="folder")
    is_system: Mapped[bool] = mapped_column(
        Boolean, default=False, nullable=False, server_default="0"
    )
    sort_order: Mapped[int] = mapped_column(
        Integer, default=0, nullable=False, server_default="0"
    )

    # Hierarchy
    parent_id: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("document_folders.id", ondelete="CASCADE")
    )

    # Access control
    visibility: Mapped[FolderVisibility] = mapped_column(
        Enum(FolderVisibility, values_callable=lambda x: [e.value for e in x]),
        default=FolderVisibility.ORGANIZATION,
        nullable=False,
        server_default="organization",
    )
    owner_user_id: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    # Position ids (Position.id), any one of which admits; null = no
    # restriction. Ids, not slugs, since 2026-10-13: an id is never reused, so a
    # position created later can never inherit a deleted one's folders, and
    # deleting a position cleans it out of every folder
    # (RoleService.delete_role). Only read on an organization folder.
    allowed_roles: Mapped[Optional[list[str]]] = mapped_column(JSON, nullable=True)

    # List of permission names, ANY of which admits the holder; null = no
    # restriction. Distinct from allowed_roles because a module's own contract
    # is written in permissions, not role slugs: a facility's files are gated
    # on facilities.view_sensitive/edit/manage, which no set of role slugs
    # names stably — a department renames or adds roles, and a slug list
    # silently stops matching while the permission does not.
    required_permissions: Mapped[Optional[list[str]]] = mapped_column(
        JSON, nullable=True
    )

    # Decision 30: when an administrator decided this folder is meant for
    # full administrators alone. The Documents notice lists folders nobody
    # else can open, and leaves these out, so a deliberate choice is not
    # raised again every time someone looks. Cleared whenever the folder's
    # access is saved and someone besides administrators can open it.
    admin_only_confirmed_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    admin_only_confirmed_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )

    # Timestamps
    created_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )
    created_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="RESTRICT")
    )

    # Relationships
    # FAC-40 (Codex): passive_deletes=True stops SQLAlchemy from lazy-loading
    # this collection itself when the folder is deleted. Without it, that
    # lazy-load is a *plain* SELECT and answers from the deleting
    # transaction's REPEATABLE READ snapshot -- stale relative to
    # DocumentsService.delete_folder's own locking scan
    # (_lock_subtree_documents), which always sees latest committed state.
    # That staleness cuts both ways: a document moved into the folder after
    # the snapshot is invisible to this collection and so never queued for
    # cascade deletion (surviving as an orphaned row once the DB's own
    # ondelete="SET NULL" on Document.folder_id fires for the deleted
    # parent); a document moved *out* before the delete is still visible in
    # this stale collection and could be cascade-deleted from here even
    # though it now belongs to a different, live folder. delete_folder now
    # deletes the subtree's Document rows explicitly, from the locking
    # scan's own authoritative result -- this relationship's cascade must
    # stay out of that decision entirely rather than separately, and
    # unreliably, re-deriving the same set.
    documents: Mapped[list["Document"]] = relationship(
        "Document",
        back_populates="folder",
        cascade="all, delete-orphan",
        passive_deletes=True,
    )
    # ``remote_side`` belongs on the *singular* backref (``parent``), not on
    # ``children`` itself. Placed on ``children`` (as this was before) it
    # inverts the self-referential join, so ``folder.children`` resolves to
    # nothing usable and -- because SQLAlchemy no longer sees any cascaded
    # relationship pointing at a deleted parent's descendants -- deleting a
    # folder with ``passive_deletes`` off proactively NULLs every child's
    # ``parent_id`` before the DELETE even runs, silently orphaning the
    # entire subtree as detached root folders instead of removing it (FAC-16:
    # this is what the folder-delete cascade regression test caught).
    children: Mapped[list["DocumentFolder"]] = relationship(
        "DocumentFolder",
        backref=backref("parent", remote_side=[id]),
        cascade="all, delete-orphan",
        single_parent=True,
    )
    owner: Mapped[Optional["User"]] = relationship("User", foreign_keys=[owner_user_id])

    if TYPE_CHECKING:
        # Not a column. DocumentsService stamps the active document count on
        # loaded folders for the tree response. Declared only for the type
        # checker: an annotation SQLAlchemy sees would have to be mapped.
        document_count: int

    __table_args__ = (
        Index("idx_doc_folders_org", "organization_id"),
        Index("idx_doc_folders_parent", "parent_id"),
        Index("idx_doc_folders_owner", "owner_user_id"),
        # FAC-44: every system-root lookup (``organization_id`` + ``slug``)
        # and every per-record folder lookup (``parent_id`` + ``slug``) in
        # DocumentsService is a locking read. Without these, ``slug`` is
        # filtered after the row is fetched, so the read locks each org (or
        # sibling) folder it walks past in id order -- an unrelated folder
        # whose random UUID happens to sort first included.
        Index("idx_doc_folders_org_slug", "organization_id", "slug"),
        Index("idx_doc_folders_parent_slug", "parent_id", "slug"),
    )

    def __repr__(self):
        return f"<DocumentFolder(name={self.name})>"


class Document(Base):
    """
    Document model

    Represents a file uploaded or generated in the document management system.
    """

    __tablename__ = "documents"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
    )
    folder_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("document_folders.id", ondelete="SET NULL"),
        nullable=True,
    )

    # Document Information
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    description: Mapped[Optional[str]] = mapped_column(Text)
    file_name: Mapped[Optional[str]] = mapped_column(String(255))
    file_path: Mapped[Optional[str]] = mapped_column(String(500))
    file_size: Mapped[Optional[int]] = mapped_column(
        BigInteger, default=0
    )  # Size in bytes
    file_type: Mapped[Optional[str]] = mapped_column(String(100))  # MIME type
    document_type: Mapped[DocumentType] = mapped_column(
        Enum(DocumentType, values_callable=lambda x: [e.value for e in x]),
        default=DocumentType.UPLOADED,
        nullable=False,
        server_default="uploaded",
    )
    status: Mapped[DocumentStatus] = mapped_column(
        Enum(DocumentStatus, values_callable=lambda x: [e.value for e in x]),
        default=DocumentStatus.ACTIVE,
        nullable=False,
        server_default="active",
    )

    # Rich content (for generated documents like published minutes).
    # LONGTEXT, not TEXT: a published set of minutes routinely exceeds TEXT's
    # 64 KB ceiling. Migration 20260213_0800 created this column as LONGTEXT;
    # the model has to match or fresh installs truncate document bodies.
    content_html: Mapped[Optional[str]] = mapped_column(
        Text().with_variant(mysql.LONGTEXT(), "mysql"), nullable=True
    )

    # Source tracking (links generated docs to their origin)
    source_type: Mapped[Optional[str]] = mapped_column(
        String(50), nullable=True
    )  # e.g. "meeting_minutes"
    source_id: Mapped[Optional[str]] = mapped_column(String(36), nullable=True)

    # MM-17: set when the source record (published minutes) is reopened for
    # correction, cleared when it is published again and this row's content is
    # replaced. Stored, not derived from the minutes' status, because the
    # notice must outlast the re-approval: approved-but-not-republished
    # minutes still leave the superseded text here.
    under_correction_since: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )

    # Versioning
    version: Mapped[Optional[int]] = mapped_column(Integer, default=1)

    # Metadata
    tags: Mapped[Optional[str]] = mapped_column(Text)  # Comma-separated tags

    # Timestamps
    created_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )
    uploaded_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="RESTRICT")
    )

    # Relationships
    folder: Mapped[Optional["DocumentFolder"]] = relationship(
        "DocumentFolder", back_populates="documents"
    )
    uploader: Mapped[Optional["User"]] = relationship(
        "User", foreign_keys=[uploaded_by]
    )

    if TYPE_CHECKING:
        # Not columns. DocumentsService stamps the uploader's and folder's
        # display names on loaded rows for the list response. Declared only for
        # the type checker: an annotation SQLAlchemy sees would have to be
        # mapped.
        uploader_name: Optional[str]
        folder_name: Optional[str]

    __table_args__ = (
        Index("idx_documents_folder", "folder_id"),
        Index("idx_documents_org_status", "organization_id", "status"),
        # Resolves a generated document back to the record that produced it.
        Index("ix_documents_source", "source_type", "source_id"),
    )

    @property
    def generated_html(self) -> Optional[str]:
        if not self.file_path and self.document_type == DocumentType.GENERATED:
            return self.content_html or None
        return None

    def generated_file_bytes(self) -> Optional[bytes]:
        html = self.generated_html
        # The BOM declares the encoding when a saved HTML fragment is opened
        # from disk without the response's Content-Type header.
        return BOM_UTF8 + html.encode("utf-8") if html is not None else None

    @property
    def has_file(self) -> bool:
        return bool(self.file_path or self.generated_html)

    @hybrid_property
    def download_size(self) -> int:
        generated = self.generated_file_bytes()
        return len(generated) if generated is not None else self.file_size or 0

    @download_size.inplace.expression
    @classmethod
    def _download_size_expression(cls) -> ColumnElement[int]:
        # Count the UTF-8 payload and its BOM without loading HTML into Python.
        html_bytes = func.octet_length(cls.content_html)
        return case(
            (
                and_(
                    cls.document_type == DocumentType.GENERATED,
                    func.coalesce(func.octet_length(cls.file_path), 0) == 0,
                    html_bytes > 0,
                ),
                html_bytes + len(BOM_UTF8),
            ),
            else_=func.coalesce(cls.file_size, 0),
        )

    def __repr__(self):
        return f"<Document(name={self.name}, type={self.file_type})>"
