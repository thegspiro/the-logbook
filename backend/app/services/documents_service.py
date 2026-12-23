"""
Documents Service

Business logic for document management including folders,
document CRUD, and file handling.

This is a thin wrapper around DocumentService that provides the
interface used by the documents API endpoint (using direct returns
and HTTPException-style error handling rather than tuple returns).
"""

from datetime import datetime, timezone
from typing import Any, Dict, Iterable, List, Mapping, Optional, Set, Tuple
from uuid import UUID

from loguru import logger
from sqlalchemy import and_, case
from sqlalchemy import delete as sa_delete
from sqlalchemy import func, not_, or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import aliased, defer, selectinload

from app.core.constants import FOLDER_EVENTS, FOLDER_FACILITIES
from app.core.error_codes import CodedValueError, ErrorCode
from app.core.permissions import (
    get_all_permissions,
    member_rank_permissions,
    permission_matches_any,
    permission_matches_any_write,
)
from app.core.utils import list_within_detail_limit
from app.models.document import (
    FACILITY_ACCESS_PERMISSIONS,
    FACILITY_FOLDER_PERMISSIONS,
    FACILITY_SUB_FOLDERS,
    FORM_DOCUMENT_SOURCE_TYPE,
    HISTORY_DOCUMENT_SOURCE_TYPE,
    MODULE_OWNED_SOURCE_TYPES,
    SENSITIVE_FORM_UPLOADS_FOLDER_PERMISSIONS,
    Document,
    DocumentFolder,
    DocumentStatus,
    FolderVisibility,
    facility_sub_folder_definition,
    facility_sub_folder_permissions,
    system_folder_fields,
)
from app.models.facilities import FacilityDocument, FacilityPhoto
from app.models.finance import (
    CheckRequest,
    CheckRequestStatus,
    ExpenseLineItem,
    ExpenseReport,
    ExpenseReportStatus,
    PurchaseRequest,
    PurchaseRequestStatus,
)
from app.models.minute import MeetingMinutes
from app.models.pending_file_deletion import PendingDeletionReason
from app.models.reimbursement_request import (
    ReimbursementRequest,
    ReimbursementRequestDocument,
    ReimbursementRequestStatus,
)
from app.models.user import Organization, Position, User
from app.services import file_storage_service as file_storage
from app.services import pending_file_deletions
from app.services.file_storage_service import StorageArea
from app.services.pending_file_deletions import (
    enqueue as enqueue_pending_file_deletions,
)
from app.services.suspension_policy import SUSPENDED_FOLDER_PERMISSIONS, is_suspended
from app.utils.document_locks import read_referencing_rows_nowait
from app.utils.held_positions import held_position_ids, rank_position_ids
from app.utils.member_names import format_display_name
from app.utils.model_updates import apply_updates
from app.utils.org_scoping import assert_in_org
from app.utils.org_timezone import (
    local_day_start_utc,
    resolve_scheduling_timezone,
    today_in,
)
from app.utils.sql_search import LIKE_ESCAPE_CHAR, like_pattern

# Decision 10 (docs/FILE_STORAGE_HARDENING.md): only a full administrator
# sees every folder. documents.manage no longer overrides a module's rights or
# a member's personal folder; it admits the library's leadership-only folders
# and nothing else.
FULL_ADMIN_PERMISSION = "*"
LIBRARY_MANAGER_PERMISSIONS = ["documents.manage"]

# The facilities module gates its sensitive records — access codes, utility
# accounts, capital projects, insurance policies, lease terms — on this set,
# and the facility file tree's sensitive sub-folders store the bytes behind
# those records. They have to carry the same gate or the record is protected
# and the file it points at is not. Kept identical to
# _SENSITIVE_READ_PERMISSIONS in the facilities endpoint;
# tests/test_facility_folder_access.py asserts the two agree. The rest of the
# tree is on FACILITY_ACCESS_PERMISSIONS (FAC-13).
FACILITY_SENSITIVE_PERMISSIONS = FACILITY_FOLDER_PERMISSIONS

# ============================================================================
# FAC-35 / DOC-31: canonical lock order for references to a document
# ============================================================================
# Three independent code paths mutate the same three resources concurrently
# -- facilities.py's ``_validate_shared_document_reference`` (the creator
# path, reached from ``create_facility_document``/``create_facility_photo``),
# this file's ``delete_folder`` (the deletion cascade), and this file's
# ``update_document`` (the generic ``PATCH /documents/{id}`` move, FAC-36).
# Any path that needs more than one of these locked at once MUST acquire
# them in exactly this order -- a total order across all three, not just the
# pair a given change happens to touch:
#
#   1. DocumentFolder   -- e.g. ``ensure_facility_folder``,
#                           ``_lock_subtree_folders``,
#                           ``_lock_destination_folder``
#   2. Document          -- e.g. ``get_document_by_id(for_update=True)``,
#                           ``_lock_subtree_documents``
#   3. FacilityDocument / FacilityPhoto reference table -- e.g. the caller's
#                           insert after ``_validate_shared_document_reference``
#                           returns, or ``_match_facility_document_references``/
#                           ``_delete_facility_document_references``
#
# FAC-29/31/32/34/36 each closed one *pairwise* conflict between two of these
# three resources without checking the fix against every other path that
# touches the same state, and each reordering opened a new conflict with the
# pair it hadn't considered (FAC-32 vs FAC-34: Document/reference-table vs
# Document/DocumentFolder; FAC-34 vs the creator path: DocumentFolder/Document
# ordered oppositely by the two sides; FAC-35's fixed creator path vs
# ``update_document``: the same DocumentFolder/Document pair, ordered
# oppositely yet again by a third site nobody had touched). FAC-35
# (docs/security-review/FAC-12-facilities.md) is the total-order fix that
# supersedes the pairwise ones above it; FAC-36 is the third call site that
# fix's own write-up flagged as needing a revisit "if a third site...
# appears." A new call site touching two or more of these three resources
# follows this order, it does not invent its own -- and does not assume the
# two documented here are exhaustive; grep this file and facilities.py for
# ``with_for_update``/``for_update=True`` against these three models before
# trusting this comment's site list over the code.
#
# DOC-31 (owner decision 2026-11-01): Finance's receipt references and the
# minutes' published copy join level 3. A purchase request's
# ``receipt_document_id``, an expense line's, a check request's (2026-11-06)
# and a minutes row's ``published_document_id`` are references to a Document like a
# FacilityDocument row is, so the same order holds across the features:
#
#   1. DocumentFolder
#   2. Document
#   3. the referencing record -- FacilityDocument / FacilityPhoto; Finance's
#      PurchaseRequest -> ExpenseReport -> ExpenseLineItem -> CheckRequest
#      -> ReimbursementRequest (then its ReimbursementRequestDocument rows),
#      in that order among themselves; MeetingMinutes (``published_document_id``)
#
# * Finance follows it when it is about to point a record at a document: the
#   reimbursement path share-locks the receipt it copies before the purchase
#   (``lock_documents_for_reference``), as does a line taking another line's
#   receipt (``FinanceService.share_line_receipt``, before the report), and
#   the receipt uploads share-lock
#   Finance > Receipts before the request or report
#   (``lock_finance_receipts_folder``). A foreign key check takes a shared
#   lock on the parent row when the reference is written; taken that late it
#   would be Finance before Documents.
# * Within Finance, a purchase comes before the report that claims it back.
#   Cancelling or paying a purchase and raising a claim lock the purchase and
#   then its live report; submitting or paying the report and issuing or
#   voiding the check that pays it lock the purchase first
#   (``FinanceService._lock_claimed_purchase``) and then the report. They
#   used to take report-then-purchase, a deadlock against the others.
# * Minutes lock their own row and then write their library copy (reopening
#   flags it, republishing rewrites it): level 3 before level 2. That is
#   allowed only because of the next rule.
# * The Documents side never waits on a level-3 row. It reads the Finance
#   rows and the minutes that name a document with NOWAIT locking reads
#   (``_release_document_references``, ``read_referencing_rows_nowait``) and
#   refuses with "try again" when one is being changed. A writer that holds
#   its level-3 record and then needs the document -- through a foreign key
#   check, or the minutes' own copy -- therefore never closes a cycle with a
#   delete. Each such read goes through an index on the referencing column,
#   so it locks only the rows naming the document.
# * A finance status change that touches no document (submit, approve,
#   cancel, pay) takes no lock from levels 1-2 and so cannot be out of order;
#   it waits on the delete's lock, or the delete refuses it in flight.
#
# tests/test_document_receipt_reference_race.py and
# tests/test_cross_feature_lock_order.py hold both directions.
# ============================================================================

# The delete refused because a record using the document as its receipt is
# locked by another transaction; the same delete a moment later is decided on
# that record's committed state.
_RECEIPT_HOLDER_BUSY = (
    "A purchase request, expense report or check request that uses this "
    "document as a receipt is being changed right now; try the delete again "
    "in a moment"
)
_MINUTES_BUSY = (
    "The minutes this document was published from are being changed right "
    "now; try the delete again in a moment"
)


def _get_user_permissions(user: User) -> Set[str]:
    """Collect a user's effective permissions.

    Must resolve them the same way the HTTP layer does
    (``_collect_user_permissions`` in api/dependencies.py): positions **and**
    operational-rank defaults. Reading positions alone refused a chief whose
    facilities grants come from their rank — the endpoint admitted them and
    then the folder gate turned them away, so the file they were entitled to
    was unreachable with no indication why.

    That includes a suspension: a suspended member who may sign in holds only
    the reduced set, never their positions' or rank's grants, and not the
    ``finance.request`` in it, which opens their own requests and not the
    department's finance folders.
    """
    if is_suspended(user):
        return set(SUSPENDED_FOLDER_PERMISSIONS)
    perms: Set[str] = set()
    for role in user.roles:
        perms.update(role.permissions or [])
    if user.rank:
        perms.update(member_rank_permissions(user))
    return perms


def member_folder_name(user: User) -> str:
    """What a member's personal folder is called: "Last, First"."""
    return f"{user.last_name}, {user.first_name}"


def _get_user_position_ids(user: User, rank_positions: Mapping[str, str]) -> Set[str]:
    """The ids of a user's positions, which a folder's allowed_roles holds.

    A rank counts as its position: the folder form offers both.

    None while suspended: a folder restricted to a position is that position's
    authority, which a suspension pauses along with its permissions.
    """
    if is_suspended(user):
        return set()
    return held_position_ids(user, rank_positions)


def _is_full_admin(user_permissions: Set[str]) -> bool:
    return FULL_ADMIN_PERMISSION in user_permissions


def _json_has_value(column):
    """SQL: does this JSON column hold something Python would read as truthy?

    A superset, never a subset: it rules out only SQL NULL, JSON ``null`` (what
    an explicit ``None`` is stored as) and an empty array — all falsy — so a
    folder it passes over can never carry a restriction.
    """
    return and_(
        column.is_not(None),
        func.json_type(column) != "NULL",
        not_(and_(func.json_type(column) == "ARRAY", func.json_length(column) == 0)),
    )


def restricted_folders_query(organization_id: str | UUID):
    """The org's folders that carry any restriction of their own.

    Only these can turn a caller away; an organization-visible folder with no
    roles, permissions or owner admits everyone who can see its parent. Both
    access-scope computations judge just these rows in Python, then let
    ``reachable_folder_ids`` walk the tree in SQL (DOC-9, DOC-30).
    """
    return select(DocumentFolder).where(
        DocumentFolder.organization_id == str(organization_id),
        or_(
            DocumentFolder.visibility != FolderVisibility.ORGANIZATION,
            DocumentFolder.owner_user_id.is_not(None),
            _json_has_value(DocumentFolder.allowed_roles),
            _json_has_value(DocumentFolder.required_permissions),
        ),
    )


async def reachable_folder_ids(
    db: AsyncSession, organization_id: str, blocked: Set[str]
) -> Set[str]:
    """Folders reachable from an org root without passing a blocked folder.

    A folder is accessible exactly when it and every ancestor admit the
    caller, so walking down from the roots and stopping at each folder that
    turns the caller away yields the accessible set. The fail-closed cases
    fall out of the walk: a folder whose parent is missing, in another
    organization, or caught in a cycle is never reached from a root.
    Recursive CTEs need MySQL 8.0 / MariaDB 10.2, both below the supported
    floor.
    """
    org = str(organization_id)
    blocked_ids = sorted(blocked)
    roots = select(DocumentFolder.id).where(
        DocumentFolder.organization_id == org,
        DocumentFolder.parent_id.is_(None),
    )
    if blocked_ids:
        roots = roots.where(DocumentFolder.id.not_in(blocked_ids))
    tree = roots.cte("reachable_folders", recursive=True)
    children = (
        select(DocumentFolder.id)
        .join(tree, DocumentFolder.parent_id == tree.c.id)
        .where(DocumentFolder.organization_id == org)
    )
    if blocked_ids:
        children = children.where(DocumentFolder.id.not_in(blocked_ids))
    # UNION (distinct), not UNION ALL: it is what ends the recursion on a
    # cycle that hangs below a reachable folder.
    tree = tree.union(children)
    result = await db.execute(select(tree.c.id))
    return {str(row) for row in result.scalars().all()}


async def release_position_from_folders(
    db: AsyncSession, organization_id: UUID | str, position_id: str
) -> List[str]:
    """Take a position about to be deleted out of every folder that names it.

    Called by RoleService.delete_role, in its transaction. A folder open to the
    organization whose *only* position is this one would otherwise be left
    with nothing to admit anyone by; emptying the list would open it to the
    whole department instead. So the deletion is refused while any such
    folder exists, naming them, and an administrator decides their access
    first. Returns the names of the folders the position was removed from.
    """
    position_id = str(position_id)
    folders = (
        (
            await db.execute(
                select(DocumentFolder).where(
                    DocumentFolder.organization_id == str(organization_id),
                    _json_has_value(DocumentFolder.allowed_roles),
                )
                # Locked so a concurrent folder edit cannot slip between this
                # check and the delete.
                .with_for_update()
            )
        )
        .scalars()
        .all()
    )
    naming = [f for f in folders if position_id in (f.allowed_roles or [])]
    sole = sorted(
        f.name
        for f in naming
        if f.allowed_roles == [position_id]
        and (f.visibility or FolderVisibility.ORGANIZATION)
        == FolderVisibility.ORGANIZATION
    )
    if sole:
        raise ValueError(
            list_within_detail_limit(
                "This is the only position that opens these document folders: ",
                sole,
                ". Change who can open them before deleting it",
            )
        )
    for folder in naming:
        # A new list rather than an in-place edit: a plain JSON column does
        # not notice a mutated list (CLAUDE.md pitfall #12).
        folder.allowed_roles = [
            pid for pid in folder.allowed_roles or [] if pid != position_id
        ] or None
    return sorted(f.name for f in naming)


# The fields that decide who opens a folder. Changing any of them runs the
# validation in _settle_access_fields and the shut-out check.
_ACCESS_FIELDS = (
    "visibility",
    "allowed_roles",
    "required_permissions",
    "owner_user_id",
)

_ADMIN_ONLY_MESSAGE = (
    "No active member could open this folder except full administrators: "
    "nobody holds what it now requires. Save again to confirm it is meant "
    "for administrators only"
)

_SHUT_OUT_MESSAGE = (
    "These settings would shut you out of this folder. Include a position or "
    "permission you hold, or ask a full administrator to set them"
)


def _mark_admin_only(folder: DocumentFolder, actor_id: Optional[UUID | str]) -> None:
    """Record that *folder* was confirmed as meant for administrators only."""
    folder.admin_only_confirmed_at = datetime.now(timezone.utc)
    folder.admin_only_confirmed_by = str(actor_id) if actor_id else None


def _in_personal_folder(
    folder: DocumentFolder, folders_by_id: Dict[str, DocumentFolder]
) -> bool:
    """Whether *folder* is, or sits inside, a folder only its owner opens."""
    current: Optional[DocumentFolder] = folder
    seen: Set[str] = set()
    while current is not None and str(current.id) not in seen:
        if current.visibility == FolderVisibility.OWNER:
            return True
        seen.add(str(current.id))
        parent_id = current.parent_id
        current = folders_by_id.get(str(parent_id)) if parent_id else None
    return False


def _distinct(values: Optional[List[str]]) -> List[str]:
    """Trimmed, non-empty, first occurrence kept."""
    seen: List[str] = []
    for value in values or []:
        value = value.strip()
        if value and value not in seen:
            seen.append(value)
    return seen


class DocumentsService:
    """Service for document management used by the documents endpoint"""

    def __init__(self, db: AsyncSession):
        self.db = db
        self._rank_positions: Dict[str, Dict[str, str]] = {}

    async def _rank_positions_for(self, folder: DocumentFolder) -> Mapping[str, str]:
        """Each rank's own position in the folder's department, read once, and
        only for a folder that is limited to positions."""
        if not folder.allowed_roles:
            return {}
        org_id = str(folder.organization_id)
        if org_id not in self._rank_positions:
            self._rank_positions[org_id] = await rank_position_ids(self.db, org_id)
        return self._rank_positions[org_id]

    # ============================================
    # Folder Management
    # ============================================

    async def create_folder(
        self,
        organization_id: UUID | str,
        folder_data: Dict[str, Any],
        created_by: UUID | str,
        *,
        acting_user: Optional[User] = None,
        confirm_admin_only: bool = False,
    ) -> DocumentFolder:
        """Create a new document folder. Raises on failure.

        ``acting_user``: when given, a folder whose access would not admit
        that user (for writing) is refused rather than created, so nobody
        makes a folder they cannot then manage (decision 27).

        ``confirm_admin_only``: a folder that no active member but a full
        administrator could open is refused with DOC_FOLDER_ADMIN_ONLY
        unless this is set (decision 29), and recorded as confirmed when it
        is (decision 30).
        """
        # DOC-6 (XC-1): validate client-supplied FKs are in-org before storing.
        await assert_in_org(
            self.db,
            DocumentFolder,
            folder_data.get("parent_id"),
            organization_id,
            allow_none=True,
            label="parent folder",
        )
        await assert_in_org(
            self.db,
            User,
            folder_data.get("owner_user_id"),
            organization_id,
            allow_none=True,
            label="owner",
        )
        await self._settle_access_fields(None, folder_data, organization_id)
        await self._refuse_second_member_folder(None, folder_data, organization_id)
        folder = DocumentFolder(
            organization_id=organization_id, created_by=created_by, **folder_data
        )
        if acting_user is not None and not await self.can_access_folder(
            folder, organization_id, acting_user, require_write=True
        ):
            raise ValueError(_SHUT_OUT_MESSAGE)
        if not await self._someone_but_admins_opens(folder, organization_id):
            if not confirm_admin_only:
                raise CodedValueError(
                    _ADMIN_ONLY_MESSAGE, error_code=ErrorCode.DOC_FOLDER_ADMIN_ONLY
                )
            _mark_admin_only(folder, acting_user.id if acting_user else created_by)
        self.db.add(folder)
        await self.db.commit()
        await self.db.refresh(folder)
        return folder

    async def get_folders(
        self,
        organization_id: UUID | str,
        parent_id: Optional[UUID] = None,
        current_user: Optional[User] = None,
        skip: int = 0,
        limit: int = 100,
    ) -> Tuple[List[DocumentFolder], int]:
        """
        Get one page of the folders the user is allowed to see, and the total.

        Access rules:
        - visibility='organization' → visible to all org members
        - visibility='leadership'   → only the library managers (documents.manage)
        - visibility='owner'        → only the owner_user_id
        - a full administrator (*)  → every folder
        - allowed_roles (if set)    → only holders of one of those positions
        - required_permissions      → only users holding one of them

        A folder is admitted only if every folder on its path to the root
        admits the user, so the set comes from accessible_folder_ids rather
        than a per-row check here: a restriction lives on the ancestor, and a
        query filtered to one parent level cannot see it. Delegating also
        keeps this listing's answer equal to the by-id fetch's, which is what
        the two copies of the rule failed to do before.

        Ordering carries DocumentFolder.id as a final tie-breaker. Without it
        two folders sharing a sort_order and name order arbitrarily, and a row
        can appear on two pages or on neither while the caller walks them.
        """
        query = select(DocumentFolder).where(
            DocumentFolder.organization_id == str(organization_id)
        )

        if parent_id:
            query = query.where(DocumentFolder.parent_id == parent_id)
        else:
            query = query.where(DocumentFolder.parent_id.is_(None))

        if current_user is not None:
            accessible = await self.accessible_folder_ids(organization_id, current_user)
            if not accessible:
                return [], 0
            query = query.where(DocumentFolder.id.in_(accessible))

        total = (
            await self.db.execute(select(func.count()).select_from(query.subquery()))
        ).scalar_one()
        if total == 0 or skip >= total:
            return [], total

        # One grouped subquery instead of a count per folder. The previous
        # per-folder loop issued a query for every row on the page, so a
        # department with a wide folder tree paid a round trip per card.
        counts = (
            select(
                Document.folder_id,
                func.count(Document.id).label("document_count"),
            )
            .where(Document.status == DocumentStatus.ACTIVE)
            .group_by(Document.folder_id)
            .subquery()
        )
        page = (
            query.add_columns(func.coalesce(counts.c.document_count, 0))
            .outerjoin(counts, counts.c.folder_id == DocumentFolder.id)
            .order_by(
                DocumentFolder.sort_order,
                DocumentFolder.name,
                DocumentFolder.id,
            )
            .offset(skip)
            .limit(limit)
        )
        folders: List[DocumentFolder] = []
        for folder, document_count in (await self.db.execute(page)).all():
            folder.document_count = document_count
            folders.append(folder)

        return folders, total

    async def get_folder_by_id(
        self, folder_id: UUID | str, organization_id: UUID | str
    ) -> Optional[DocumentFolder]:
        """Get a folder by ID"""
        result = await self.db.execute(
            select(DocumentFolder)
            .where(DocumentFolder.id == str(folder_id))
            .where(DocumentFolder.organization_id == str(organization_id))
        )
        document_folder: Optional[DocumentFolder] = result.scalar_one_or_none()
        return document_folder

    async def general_folder(
        self, organization_id: UUID | str, created_by: UUID | str
    ) -> DocumentFolder:
        """The organization's General Documents root.

        Where a document is filed when no folder is chosen. Every document
        lives in a folder so that a folder's rights decide who can read it; an
        unfiled document used to be readable by every documents.view holder,
        outside any folder's rules. Created with the rest of the system roots
        if the organization does not have it yet.
        """
        folder = await self.general_root(organization_id)
        if folder is None:
            # Imported here: document_service builds the system roots and is
            # the heavier module; nothing else here needs it.
            from app.services.document_service import DocumentService

            await DocumentService(self.db).initialize_system_folders(
                organization_id, created_by
            )
            # A locking read, not a plain one (Pitfall #27). When a concurrent
            # request created the folders first, initialize_system_folders
            # waits for it, finds nothing missing and commits nothing, so this
            # transaction's REPEATABLE READ snapshot still predates the root.
            folder = await self.general_root(organization_id, for_update=True)
        if folder is None:
            raise RuntimeError("General Documents folder could not be created")
        return folder

    async def general_root(
        self, organization_id: UUID | str, *, for_update: bool = False
    ) -> Optional[DocumentFolder]:
        """The General Documents root if it exists; never creates it."""
        query = (
            select(DocumentFolder)
            .where(DocumentFolder.organization_id == str(organization_id))
            .where(DocumentFolder.slug == "general")
            .where(DocumentFolder.is_system.is_(True))
            .where(DocumentFolder.parent_id.is_(None))
            .order_by(DocumentFolder.created_at, DocumentFolder.id)
            .limit(1)
        )
        if for_update:
            query = query.with_for_update()
        result = await self.db.execute(query)
        return result.scalar_one_or_none()

    @staticmethod
    def _folder_admits_user(
        folder: DocumentFolder,
        user: User,
        *,
        require_write: bool = False,
        rank_positions: Optional[Mapping[str, str]] = None,
    ) -> bool:
        """Apply one folder's restrictions, without considering its parent.

        ``rank_positions`` is :meth:`_rank_positions_for` the folder. Without
        it a member's rank is not counted as a position, which only refuses.

        A full administrator (``*``) passes every folder; nothing else is an
        override. ``required_permissions`` carries a module's rights — a
        facility's lease terms are readable with facilities.view_sensitive,
        a vehicle's registration with apparatus.view — and a documents
        administrator holding none of them is exactly who that excludes. A
        member's personal folder admits its owner alone, and a leadership-only
        library folder admits the library managers.

        ``require_write``: ``required_permissions`` lists every permission
        that admits a *reader* — for a sensitive facility folder, that
        includes the read-only ``facilities.view_sensitive`` alongside
        ``facilities.edit``/``facilities.manage``. A mutation (rename,
        delete, move a document in or out) is a different question, and
        answering it with the same OR-of-any-admitting-permission check lets
        a caller who holds only the read-tier permission from the list —
        e.g. the seeded treasurer, who has ``facilities.view_sensitive`` and
        no facilities write grant at all — pass a check that was supposed to
        gate writing. The source module's own mutation routes never accept a
        view-only permission for a write (see ``facilities.py``'s
        ``.edit``/``.delete``/``.manage`` requirements); a generic document
        mutation reusing this folder's ACL must hold the caller to the same
        bar.
        """
        user_perms = _get_user_permissions(user)

        if _is_full_admin(user_perms):
            return True

        if folder.required_permissions:
            # permission_matches_any, not a raw set intersection: a member
            # granted `facilities.*` holds every facilities permission, and an
            # intersection sees none of them.
            matcher = (
                permission_matches_any_write
                if require_write
                else permission_matches_any
            )
            if not matcher(folder.required_permissions, user_perms):
                return False

        vis = folder.visibility or FolderVisibility.ORGANIZATION

        if vis == FolderVisibility.LEADERSHIP:
            return permission_matches_any(LIBRARY_MANAGER_PERMISSIONS, user_perms)

        if vis == FolderVisibility.OWNER:
            return folder.owner_user_id is not None and str(
                folder.owner_user_id
            ) == str(user.id)

        if folder.allowed_roles:
            return bool(
                _get_user_position_ids(user, rank_positions or {})
                & set(folder.allowed_roles)
            )

        return True

    async def can_access_folder(
        self,
        folder: DocumentFolder,
        organization_id: UUID | str,
        user: User,
        folders_by_id: Optional[Dict[str, DocumentFolder]] = None,
        *,
        require_write: bool = False,
    ) -> bool:
        """Authorize a folder by evaluating it and every ancestor.

        Restrictions compose with logical AND: every folder from the requested
        folder through the root must admit the caller.  Missing ancestors,
        ancestors belonging to another organization, and ancestry cycles all
        fail closed.  Only a full administrator passes a folder regardless of
        its restrictions.

        ``folders_by_id`` may contain an already org-scoped folder snapshot for
        callers authorizing many folders.  A missing id in such a snapshot is
        treated as corrupt ancestry rather than triggering an unscoped lookup.

        ``require_write`` asks a stricter question at every level of the
        chain: not "can this caller read this far", but "can this caller
        write here" — see ``_folder_admits_user``. Callers authorizing a
        mutation (rename, delete, file into, move out of) must pass this.
        """
        expected_org = str(organization_id)
        current: Optional[DocumentFolder] = folder
        seen: Set[str] = set()

        while current is not None:
            current_id = str(current.id)
            if current_id in seen:
                return False
            seen.add(current_id)

            if str(current.organization_id) != expected_org:
                return False
            if not self._folder_admits_user(
                current,
                user,
                require_write=require_write,
                rank_positions=await self._rank_positions_for(current),
            ):
                return False

            parent_id = current.parent_id
            if parent_id is None:
                return True

            if folders_by_id is not None:
                current = folders_by_id.get(str(parent_id))
            else:
                current = await self.get_folder_by_id(parent_id, organization_id)
            if current is None:
                return False

        return False

    async def can_access_document(
        self,
        document: Document,
        organization_id: UUID | str,
        user: User,
        *,
        require_write: bool = False,
    ) -> bool:
        """Whether a user may view (or, with ``require_write``, mutate) a
        specific document.

        Access is governed by the document's containing folder — the same
        boundary the folder/document list enforces — so a direct by-id fetch
        cannot bypass a leadership-only, owner-only (a member's personal files),
        or role-restricted folder. A document with no folder has lost the rule
        that said who may read it, so only a full administrator reaches it, to
        file it again (owner decision 2026-12-16, DOC2-13). None should
        exist: uploads and moves file into General Documents instead, and
        migration dcb8a46ac50c filed the ones already there. A folder deleted
        in the database itself still leaves its documents unfiled.
        """
        if not document.folder_id:
            return self.reads_unfiled_documents(user)
        folder = await self.get_folder_by_id(document.folder_id, organization_id)
        if folder is None:
            # Fail closed: a document that references a folder we can't resolve
            # must not become readable by falling through the ACL.
            return False
        return await self.can_access_folder(
            folder, organization_id, user, require_write=require_write
        )

    async def accessible_folder_ids(
        self, organization_id: UUID | str, user: User
    ) -> Set[str]:
        """Return exactly the folder ids whose complete hierarchy is accessible.

        An explicit set is returned even for a full administrator because corrupt or
        cross-organization ancestry must never be converted into an unrestricted
        document query. This keeps unfiltered listings consistent with direct
        folder and document authorization.
        """
        # Every folder in the organization used to be loaded and walked to
        # its root here, on every listing (DOC-9). Only folders carrying a
        # restriction can turn the caller away, so only those are judged in
        # Python, by the same per-folder rule can_access_folder applies; the
        # tree walk, with its fail-closed ancestry, runs in SQL.
        result = await self.db.execute(restricted_folders_query(organization_id))
        blocked = {
            str(folder.id)
            for folder in result.scalars().all()
            if not self._folder_admits_user(
                folder, user, rank_positions=await self._rank_positions_for(folder)
            )
        }
        return await reachable_folder_ids(self.db, str(organization_id), blocked)

    async def upload_folders(
        self, organization_id: UUID | str, user: User
    ) -> List[Dict[str, Any]]:
        """Every folder *user* may file an upload in, by path.

        The same two rules the upload applies to the folder it is given:
        ``can_access_folder(require_write=True)`` and ``is_in_history_tree``,
        answered here for every folder from one query.
        """
        folders = (
            (
                await self.db.execute(
                    select(DocumentFolder).where(
                        DocumentFolder.organization_id == str(organization_id)
                    )
                )
            )
            .scalars()
            .all()
        )
        by_id = {str(folder.id): folder for folder in folders}
        options: List[Dict[str, Any]] = []
        for folder in folders:
            if not await self.can_access_folder(
                folder, organization_id, user, by_id, require_write=True
            ):
                continue
            # can_access_folder has just walked this chain to a root, so every
            # parent resolves and there is no cycle.
            chain = [folder]
            while chain[-1].parent_id:
                chain.append(by_id[str(chain[-1].parent_id)])
            root = chain[-1]
            if root.is_system and root.slug == self.HISTORY_ROOT_SLUG:
                continue
            options.append(
                {
                    "id": str(folder.id),
                    "path": " / ".join(f.name for f in reversed(chain)),
                    "visibility": FolderVisibility(
                        folder.visibility or FolderVisibility.ORGANIZATION
                    ).value,
                    "is_default": folder is root
                    and bool(folder.is_system)
                    and folder.slug == "general",
                }
            )
        options.sort(key=lambda o: (not o["is_default"], o["path"].lower(), o["id"]))
        return options

    @staticmethod
    def reads_unfiled_documents(user: User) -> bool:
        """Whether *user* may see a document that is in no folder."""
        return _is_full_admin(_get_user_permissions(user))

    @staticmethod
    def _document_access_predicate(
        accessible_folder_ids: Optional[Set[str]], include_unfiled: bool
    ):
        """SQL predicate shared by browse and aggregate document queries."""
        if accessible_folder_ids is None:
            return None
        if not include_unfiled:
            return Document.folder_id.in_(accessible_folder_ids)
        return or_(
            Document.folder_id.in_(accessible_folder_ids),
            Document.folder_id.is_(None),
        )

    async def _creates_cycle(
        self, folder_id: UUID, candidate_parent_id: Any, organization_id: UUID | str
    ) -> bool:
        """True if *candidate_parent_id* is *folder_id* itself or one of its
        own descendants — i.e. re-parenting under it would make the folder its
        own ancestor.

        `assert_in_org` only proves the candidate parent exists in the org; it
        has no way to know it is the folder being moved (self-parenting) or
        already sits underneath it (a cycle), either of which drops the folder
        out of root-based navigation and can break cascade delete. Walks the
        candidate's ancestor chain rather than the folder's descendants,
        because the chain to the root is bounded by tree depth, while the
        descendant subtree can be arbitrarily wide.
        """
        target = str(folder_id)
        current: Optional[str] = str(candidate_parent_id)
        seen: Set[str] = set()
        while current:
            if current == target:
                return True
            if current in seen:
                # A pre-existing cycle we didn't create — stop rather than
                # loop forever; it is not this call's job to repair it.
                break
            seen.add(current)
            result = await self.db.execute(
                select(DocumentFolder.parent_id).where(
                    DocumentFolder.id == current,
                    DocumentFolder.organization_id == str(organization_id),
                )
            )
            current = result.scalar_one_or_none()
        return False

    async def update_folder(
        self,
        folder_id: UUID,
        organization_id: UUID | str,
        update_data: Dict[str, Any],
        *,
        acting_user: Optional[User] = None,
        confirm_admin_only: bool = False,
    ) -> Optional[DocumentFolder]:
        """Update a folder. Returns None if not found.

        ``acting_user`` and ``confirm_admin_only``: as for ``create_folder``.
        Both are checked only when the save changes who can open the folder:
        an access field, or its place in the tree. Such a save also settles
        the folder's admin-only confirmation: recorded when it is confirmed,
        cleared when someone besides administrators can open the folder.
        """
        folder = await self.get_folder_by_id(folder_id, organization_id)
        if not folder:
            return None

        # FAC-23 (Codex, on top of FAC-22): a system folder's location is a
        # documented invariant ("system folders cannot be deleted",
        # docs/TROUBLESHOOTING.md, docs/changelog/2026-02.md) that a bare
        # is_system check on delete_folder doesn't fully protect --
        # reparenting a system folder underneath an ordinary, freely
        # deletable folder and then deleting that folder reaches the same
        # cascade FAC-22 closed, one step removed. Refuse the move itself,
        # at the same layer as the other folder-specific validation below.
        if folder.is_system and "parent_id" in update_data:
            raise ValueError("Cannot move a system folder")
        # W53-4 (owner decision): a system folder cannot be renamed either.
        # Its name is how the module that created it, and every member told
        # "it's in Member Files", finds it. Re-sending the same name is not a
        # rename, so a form that posts every field it owns still saves.
        if (
            folder.is_system
            and "name" in update_data
            and update_data["name"] != folder.name
        ):
            raise ValueError("Cannot rename a system folder")

        # DOC-6 (XC-1): validate re-pointed FKs are in-org before applying.
        if "parent_id" in update_data:
            new_parent_id = update_data["parent_id"]
            await assert_in_org(
                self.db,
                DocumentFolder,
                new_parent_id,
                organization_id,
                allow_none=True,
                label="parent folder",
            )
            if new_parent_id and await self._creates_cycle(
                folder_id, new_parent_id, organization_id
            ):
                raise ValueError(
                    "A folder cannot be moved into itself or one of its own "
                    "descendants"
                )
        if "owner_user_id" in update_data:
            await assert_in_org(
                self.db,
                User,
                update_data["owner_user_id"],
                organization_id,
                allow_none=True,
                label="owner",
            )

        # DOC-20 (Codex round-2 on #1826): color/icon are DB-nullable (the
        # column predates the "#3B82F6"/"folder" defaults) but
        # DocumentFolderResponse declares both as plain, non-Optional str.
        # apply_updates only rejects a null against a NOT NULL column, so an
        # explicit `{"color": null}` would sail through, commit, and only
        # fail when this (or any later) response tries to serialize the row
        # -- a 500 after the bad value is already persisted, and a folder
        # listing that happens to include this row breaks too. Reject the
        # clear here, at the same layer as the other folder-specific
        # validation above, rather than letting a DB-level nullable column
        # stand in for a response-schema contract it doesn't enforce.
        for _field in ("color", "icon"):
            if _field in update_data and update_data[_field] is None:
                raise ValueError(f"'{_field}' cannot be cleared; provide a value")

        await self._settle_access_fields(
            folder, update_data, organization_id, acting_user
        )
        await self._refuse_second_member_folder(folder, update_data, organization_id)
        access_changed = any(field in update_data for field in _ACCESS_FIELDS)

        apply_updates(folder, update_data)

        if (
            access_changed
            and acting_user is not None
            and not await self.can_access_folder(
                folder, organization_id, acting_user, require_write=True
            )
        ):
            await self.db.rollback()
            raise ValueError(_SHUT_OUT_MESSAGE)

        if access_changed or "parent_id" in update_data:
            if await self._someone_but_admins_opens(folder, organization_id):
                folder.admin_only_confirmed_at = None
                folder.admin_only_confirmed_by = None
            elif not confirm_admin_only:
                await self.db.rollback()
                raise CodedValueError(
                    _ADMIN_ONLY_MESSAGE, error_code=ErrorCode.DOC_FOLDER_ADMIN_ONLY
                )
            else:
                _mark_admin_only(folder, acting_user.id if acting_user else None)

        await self.db.commit()
        await self.db.refresh(folder)
        return folder

    async def active_full_administrators(
        self, organization_id: UUID | str
    ) -> List[User]:
        """The department's active members who are full administrators: the
        people the admin-only folder list is for (decision 30)."""
        members = (
            (
                await self.db.execute(
                    select(User)
                    .options(selectinload(User.positions))
                    .where(
                        User.organization_id == str(organization_id),
                        User.is_active,
                    )
                    .order_by(User.id)
                )
            )
            .scalars()
            .all()
        )
        return [m for m in members if _is_full_admin(_get_user_permissions(m))]

    async def _members_besides_admins(self, organization_id: UUID | str) -> List[User]:
        """The department's active members who are not full administrators.

        Active as sign-in counts it (``User.is_active``): a probationary member
        is a current member and opens what their positions open.
        """
        members = (
            (
                await self.db.execute(
                    select(User)
                    .options(selectinload(User.positions))
                    .where(
                        User.organization_id == str(organization_id),
                        User.is_active,
                    )
                )
            )
            .scalars()
            .all()
        )
        return [m for m in members if not _is_full_admin(_get_user_permissions(m))]

    async def _opens_to_any(
        self,
        folder: DocumentFolder,
        organization_id: UUID | str,
        members: List[User],
        folders_by_id: Dict[str, DocumentFolder],
    ) -> bool:
        for member in members:
            if await self.can_access_folder(
                folder, organization_id, member, folders_by_id
            ):
                return True
        return False

    async def _someone_but_admins_opens(
        self, folder: DocumentFolder, organization_id: UUID | str
    ) -> bool:
        """Whether an active member other than a full administrator could open
        *folder* (read access), its ancestors' restrictions included.

        Decision 29: a folder whose rule nobody satisfies opens to full
        administrators alone, which can be deliberate but is usually a
        permission or position nobody holds. Asked through can_access_folder,
        so the answer is the access check's own, not a re-derivation of it.

        A department with no active member but full administrators (a fresh
        install, where the system owner is the only account) counts as
        opened: every folder is administrators-only there, so warning would
        only be noise. What this catches is a restriction that excludes
        everyone who exists.
        """
        others = await self._members_besides_admins(organization_id)
        if not others:
            return True
        ancestors: Dict[str, DocumentFolder] = {}
        parent_id = folder.parent_id
        while parent_id is not None and str(parent_id) not in ancestors:
            parent = await self.get_folder_by_id(parent_id, organization_id)
            if parent is None:
                break
            ancestors[str(parent.id)] = parent
            parent_id = parent.parent_id
        return await self._opens_to_any(folder, organization_id, others, ancestors)

    async def admin_only_folders(
        self, organization_id: UUID | str, viewer: User
    ) -> List[DocumentFolder]:
        """Folders no active member but a full administrator can open now, and
        that nobody has confirmed are meant to be that way (decision 30).

        The save-time question (decision 29) cannot see a folder that loses
        its audience later: the last member holding its permission leaves the
        position, is archived, changes rank. Those changes come from a dozen
        screens and from unattended jobs (auto-archive, tier advancement), so
        rather than asking at each of them, this is read when an
        administrator opens Documents.

        Reported once, at the top: a folder shut because its parent is shut
        is not listed separately, since fixing or confirming the parent
        settles it. A member's personal folder, and anything inside one, is
        left out — it opens to its owner alone by design, and a departed
        owner's folder closing to administrators is the intended outcome.

        Empty unless *viewer* is a full administrator: nobody else can open
        these folders, so nobody else can fix or confirm them, and their
        names are not listed to people they are closed to.

        A confirmation holds only while the folder stays administrators-only.
        Once someone else can open it again (a member took up the position),
        the confirmation is dropped here, so a later loss lists the folder
        again instead of hiding behind a decision made about an audience
        that has since changed. This is the one write a read makes, and it
        only ever clears a confirmation that no longer describes the folder.
        """
        if not _is_full_admin(_get_user_permissions(viewer)):
            return []
        others = await self._members_besides_admins(organization_id)
        if not others:
            return []
        folders = (
            (
                await self.db.execute(
                    select(DocumentFolder).where(
                        DocumentFolder.organization_id == str(organization_id)
                    )
                )
            )
            .scalars()
            .all()
        )
        by_id = {str(f.id): f for f in folders}
        opens: Dict[str, bool] = {}
        for folder in folders:
            opens[str(folder.id)] = await self._opens_to_any(
                folder, organization_id, others, by_id
            )

        stale = [f for f in folders if opens[str(f.id)] and f.admin_only_confirmed_at]
        for folder in stale:
            folder.admin_only_confirmed_at = None
            folder.admin_only_confirmed_by = None
        if stale:
            await self.db.commit()
            logger.info(
                f"Dropped the admin-only confirmation on {len(stale)} folder(s) "
                f"in organization {organization_id}: members can open them again"
            )

        flagged: List[DocumentFolder] = []
        for folder in folders:
            if opens[str(folder.id)] or folder.admin_only_confirmed_at is not None:
                continue
            if _in_personal_folder(folder, by_id):
                continue
            parent_id = str(folder.parent_id) if folder.parent_id else None
            if parent_id is not None and not opens.get(parent_id, True):
                continue
            flagged.append(folder)
        flagged.sort(key=lambda f: (f.name.lower(), str(f.id)))
        return flagged

    async def confirm_admin_only(
        self,
        folder_id: UUID | str,
        organization_id: UUID | str,
        acting_user: User,
    ) -> Optional[DocumentFolder]:
        """Record that a folder is meant for full administrators alone, so the
        Documents notice stops listing it. Returns None if not found.

        Refused when someone besides administrators can open it after all:
        the mark would then be a claim nobody made, and would hide the folder
        if it later lost that audience.
        """
        folder = await self.get_folder_by_id(folder_id, organization_id)
        if folder is None:
            return None
        if await self._someone_but_admins_opens(folder, organization_id):
            raise ValueError(
                "Members besides full administrators can open this folder, so "
                "there is nothing to confirm"
            )
        _mark_admin_only(folder, acting_user.id)
        await self.db.commit()
        await self.db.refresh(folder)
        return folder

    async def _refuse_second_member_folder(
        self,
        folder: Optional[DocumentFolder],
        data: Dict[str, Any],
        organization_id: UUID | str,
    ) -> None:
        """Keep one folder per member under Member Files.

        ``ensure_member_folder`` finds a member's own folder by owner, so a
        second one there would take the place of the first or never be opened.
        Checked on where the save leaves the folder, since one save can both
        move it there and give it its owner. ``folder`` is None on create.
        """
        fields = ("parent_id", "owner_user_id", "visibility")
        before = {name: getattr(folder, name, None) for name in fields}
        after = {name: data.get(name, before[name]) for name in fields}
        if after == before or after["visibility"] != FolderVisibility.OWNER:
            return
        if not after["parent_id"] or not after["owner_user_id"]:
            return
        root = await self._peek_members_root(organization_id)
        if root is None or str(after["parent_id"]) != root.id:
            return
        other = await self._peek_member_personal_folder(
            root.id,
            str(after["owner_user_id"]),
            except_folder_id=folder.id if folder is not None else None,
        )
        if other is not None:
            raise ValueError(
                "That member already has a folder in Member Files. Move the "
                "documents into it instead"
            )

    async def _settle_access_fields(
        self,
        folder: Optional[DocumentFolder],
        data: Dict[str, Any],
        organization_id: UUID | str,
        acting_user: Optional[User] = None,
    ) -> None:
        """Validate and normalize a create/update payload's access fields.

        ``folder`` is the folder being updated, or None on create. Edits
        ``data`` in place: lists are de-duplicated and an empty list is
        stored as None, which is what "no restriction" means to
        ``_folder_admits_user`` and ``restricted_folders_query``.
        """
        changing = [f for f in _ACCESS_FIELDS if f in data]
        if not changing:
            return

        if folder is not None and folder.visibility == FolderVisibility.OWNER:
            # Decision 20: a personal folder admits its member and full
            # administrators only. Re-sending what is already stored is not
            # a change, so a form that posts every field it owns still saves.
            # DOC2-16: a full administrator may give the folder a new owner,
            # or one whose owner has left could be opened by nobody else.
            current = {
                "visibility": folder.visibility.value,
                "allowed_roles": folder.allowed_roles or None,
                "required_permissions": folder.required_permissions or None,
                "owner_user_id": folder.owner_user_id,
            }
            for field in changing:
                value = data[field]
                if field == "visibility" and value is not None:
                    value = FolderVisibility(value).value
                if field == "owner_user_id" and value is not None:
                    value = str(value)
                if field in ("allowed_roles", "required_permissions"):
                    value = _distinct(value) or None
                if value == current[field]:
                    continue
                if (
                    field == "owner_user_id"
                    and value is not None
                    and acting_user is not None
                    and _is_full_admin(_get_user_permissions(acting_user))
                ):
                    continue
                raise ValueError(
                    "A member's personal folder opens to that member and "
                    "full administrators only; its access cannot be changed"
                )

        if "required_permissions" in data:
            permissions = _distinct(data["required_permissions"])
            if folder is not None and folder.is_system:
                # Decision 27: a built-in folder's module rights (decision 19)
                # are fixed. It can be narrowed with leadership-only or
                # specific positions, which _folder_admits_user checks after
                # these, never opened past them.
                if set(permissions) != set(folder.required_permissions or []):
                    raise ValueError(
                        "A built-in folder's module rights cannot be changed. "
                        "Restrict it further with leadership-only or specific "
                        "positions instead"
                    )
                del data["required_permissions"]
            else:
                catalog = set(get_all_permissions())
                unknown = [p for p in permissions if p not in catalog]
                if unknown:
                    raise ValueError(
                        list_within_detail_limit("Unknown permission: ", unknown)
                    )
                data["required_permissions"] = permissions or None

        if "allowed_roles" in data:
            position_ids = _distinct(data["allowed_roles"])
            if position_ids:
                known = set(
                    (
                        await self.db.execute(
                            select(Position.id).where(
                                Position.organization_id == str(organization_id),
                                Position.id.in_(position_ids),
                            )
                        )
                    )
                    .scalars()
                    .all()
                )
                missing = [pid for pid in position_ids if pid not in known]
                if missing:
                    raise ValueError(
                        list_within_detail_limit("Unknown position: ", missing)
                    )
            data["allowed_roles"] = position_ids or None

        visibility = data.get(
            "visibility",
            folder.visibility if folder is not None else FolderVisibility.ORGANIZATION,
        )
        roles = (
            data["allowed_roles"]
            if "allowed_roles" in data
            else (folder.allowed_roles if folder is not None else None)
        )
        # _folder_admits_user returns on a leadership or personal folder before
        # it reaches allowed_roles, so positions stored there would be shown
        # as a restriction while doing nothing.
        if roles and FolderVisibility(visibility) != FolderVisibility.ORGANIZATION:
            raise ValueError(
                "Specific positions apply only to a folder open to the " "organization"
            )

    async def delete_folder(
        self,
        folder_id: UUID,
        organization_id: UUID | str,
        current_user: Optional[User] = None,
    ) -> bool:
        """Delete a folder, its subtree, and all their documents.

        Returns False if not found. The ORM cascade removes the descendant
        folder + document rows, but that would leave every document's backing
        file orphaned on disk (potentially sensitive uploads) — so we gather the
        subtree's file paths first and remove them after the delete, mirroring
        ``delete_document`` (DOC-1 continuation).

        ``current_user`` is optional only so this signature doesn't break a
        caller with no user in scope (there are none client-facing today);
        every route that lets a caller choose *which* folder to delete must
        pass it, or the descendant-ACL check below silently no-ops.
        """
        folder = await self.get_folder_by_id(folder_id, organization_id)
        if not folder:
            return False

        # FAC-22 (Codex): FAC-16 corrected the self-referential `children`
        # relationship so `cascade="all, delete-orphan"` genuinely deletes a
        # folder's subtree instead of merely orphaning it (nulling
        # descendants' parent_id). Before that fix, an unchecked is_system
        # here was latent -- the delete didn't destroy anything. Now it does,
        # so a documents.manage holder (org-wide, broadly held) could delete
        # a system root like "Member Files" outright and cascade-destroy
        # every member's subfolder and document beneath it. Documented as
        # never possible (docs/TROUBLESHOOTING.md, docs/changelog/2026-02.md)
        # but never actually enforced anywhere in this service.
        if folder.is_system:
            raise PermissionError("Cannot delete a system folder")

        _document_ids, file_paths = await self._delete_folder_subtree(
            folder, organization_id, current_user
        )
        queued_ids = self._queue_document_files(
            file_paths,
            organization_id,
            context=f"deleted folder {folder_id}",
        )
        await self.db.commit()

        await self._remove_queued_files(queued_ids, organization_id)
        return True

    async def _delete_folder_subtree(
        self,
        folder: DocumentFolder,
        organization_id: UUID | str,
        current_user: Optional[User] = None,
    ) -> Tuple[Set[str], List[str]]:
        """Delete *folder*, its subtree and their documents; never commits.

        The body of :meth:`delete_folder` after its system-folder check, kept
        separate so the member erasures can remove a personal folder inside
        their own transaction. Returns the deleted documents' ids and the
        subtree's stored ``file_path`` values; the caller removes (or queues)
        the files once its commit has made the deletion durable.
        """
        folder_id = folder.id

        # Walk the folder subtree (this folder + all descendants via
        # parent_id) *without* an organization_id filter, then check each row
        # found. The ORM's ``children`` cascade (``cascade="all,
        # delete-orphan"``) will itself load descendants by ``parent_id``
        # alone when ``self.db.delete`` runs below, with no org awareness at
        # all. ``parent_id`` carries no same-org DB constraint --
        # assert_in_org (DOC-6) is an application-level guard on
        # create_folder/update_folder, the only two client-facing writers of
        # this column, not a schema constraint -- so a row written before
        # that guard existed, or by any future writer that forgets it, could
        # carry a cross-organization parent_id. If the cascade were to reach
        # such a row, it would delete another tenant's folder and documents.
        # Failing closed here, before the delete, means this can't happen
        # even if the guard upstream is ever wrong: any descendant outside
        # the caller's org aborts the whole delete rather than silently
        # being swept in.
        #
        # The endpoint's own can_access_folder check authorizes only the
        # folder being deleted (and, via that call's own ancestor walk,
        # everything *above* it) -- never anything *below* it.
        # required_permissions can differ folder-to-folder (nothing forces a
        # descendant to be at least as permissive as its parent), so a caller
        # admitted at the root of a subtree is not necessarily admitted at
        # every node inside it. Checking each descendant's own restrictions
        # here -- not a full ancestor re-walk, which would be redundant: this
        # loop already visits every folder between the (already-authorized)
        # root and each descendant, so the AND of every _folder_admits_user
        # result along the way is exactly what can_access_folder computes.
        #
        # DOC2-11: the walk is a locking read. A plain one answers from this
        # transaction's first snapshot (get_folder_by_id, before this method),
        # so a folder moved under the target since was missed: the database's
        # parent_id cascade deleted it anyway, its documents' folder_id went
        # NULL — open to every member, files left on disk. A locking read sees
        # what has committed, and its next-key locks on parent_id keep a folder
        # from being moved in after it (pitfall #27). Folders are locked before
        # any Document, the canonical order the FAC-34 note below describes,
        # starting with the target itself: whoever holds it is waited for
        # here, before the walk or any Document query runs.
        await self._lock_subtree_folders({str(folder_id)})
        subtree_ids = {str(folder_id)}
        frontier = {str(folder_id)}
        while frontier:
            child_rows = await self.db.execute(
                select(DocumentFolder)
                .where(
                    DocumentFolder.parent_id.in_(frontier),
                )
                .with_for_update()
                .execution_options(populate_existing=True)
            )
            rows = child_rows.scalars().all()
            for child in rows:
                if str(child.organization_id) != str(organization_id):
                    raise ValueError(
                        "Folder subtree contains a cross-organization "
                        "reference and cannot be deleted"
                    )
                # FAC-23 (Codex, on top of FAC-22): the root-level is_system
                # check above only inspects the folder passed in. A system
                # folder reparented beneath an ordinary, freely deletable
                # folder (update_folder now refuses this move, but a row
                # could already carry one from before that fix, or from a
                # future writer that misses it) would reach this loop as a
                # descendant and be cascade-deleted with everything above
                # it -- the same catastrophic, unrecoverable data loss
                # FAC-22 closed at the root, just one hop down. Failing
                # closed here holds regardless of how the descendant got
                # there.
                if child.is_system:
                    raise ValueError(
                        "Folder subtree contains a system folder and "
                        "cannot be deleted"
                    )
                # require_write=True: a delete is a write, so a descendant
                # folder whose required_permissions admit this caller only at
                # its read-only tier (e.g. facilities.view_sensitive, with no
                # facilities write grant) must not let the cascade through it
                # either -- the same treasurer-shaped gap this predicate's
                # top-level caller (the documents.py endpoint) is guarded
                # against, one level down the tree.
                if current_user is not None and not self._folder_admits_user(
                    child,
                    current_user,
                    require_write=True,
                    rank_positions=await self._rank_positions_for(child),
                ):
                    raise ValueError(
                        "Folder subtree contains a folder this caller cannot "
                        "access and cannot be deleted"
                    )
            children = {str(child.id) for child in rows}
            new_ids = children - subtree_ids
            subtree_ids |= new_ids
            frontier = new_ids

        # FAC-34 (Codex, on top of FAC-32): lock the subtree's DocumentFolder
        # rows themselves *first* -- before the Document lock below, not
        # after. At the time this was fixed, filing a folderless document
        # (facilities.py, _validate_shared_document_reference) locked the
        # Document row, then (ensure_facility_folder) the destination
        # DocumentFolder, and only then flushed `document.folder_id` onto it
        # -- the opposite order from this cascade, below. FAC-35 (see the
        # module-level "canonical lock order" note above) reordered that
        # creator path to match this one -- DocumentFolder, then Document,
        # then the reference table -- rather than reordering this cascade
        # again; this comment keeps the original mechanism explanation
        # because the *reason* the folder has to come first is unchanged,
        # only which side conformed to it. That flush is an UPDATE
        # against the `folder_id` secondary index -- and a concurrent
        # locking SELECT filtered on that same column (the FAC-32
        # Document-lock query below) can take a gap/next-key lock at the
        # target value, or block outright on any other row of this
        # organization's it happens to examine first (the exact locking
        # behaviour depends on which index MySQL/MariaDB's optimizer
        # chooses for the query, which is itself a function of the subtree's
        # size and the table's statistics -- not something this code
        # controls). Either way, if this cascade's Document-lock query
        # starts before the creator's flush completes, the flush can block
        # on it -- while the creator is still holding the destination
        # folder's own lock from ensure_facility_folder. This cascade's
        # later, implicit need for that same folder lock (the final
        # `db.delete(folder)`, at commit) then blocks right back on the
        # creator: a genuine two-way deadlock that ordering *only* the
        # Document/reference-table pair (FAC-32's fix) does not touch,
        # because whatever traps the creator is a side effect of this
        # cascade's Document query itself, before this cascade ever reaches
        # a reference-table or explicit-folder lock. Locking the destination
        # folder(s) here, first, removes the dependency on that query's plan
        # entirely: this cascade either wins the folder race outright
        # (nothing below has run yet, so it cannot be holding anything the
        # creator needs) or loses it and blocks immediately, before ever
        # issuing the Document-lock query that would otherwise trap the
        # creator's flush. Verified empirically with two real,
        # independently-committing sessions -- see
        # TestDeleteFolderLocksTheDestinationFolderBeforeAnyDocumentQuery in
        # tests/test_facility_document_reference_race.py, which patches
        # _lock_subtree_documents (below) to prove this cascade never issues
        # it while blocked on the folder lock.
        await self._lock_subtree_folders(subtree_ids)

        file_rows = await self._lock_subtree_documents(subtree_ids, organization_id)
        document_ids: Set[str] = set()
        file_paths: List[str] = []
        for document_id, file_path in file_rows:
            document_ids.add(document_id)
            if file_path:
                file_paths.append(file_path)

        # delete_document refuses a History-catalogued document one at a
        # time (source_type == HISTORY_DOCUMENT_SOURCE_TYPE); this cascade's
        # bulk DELETE below has no such per-row check, so it must be refused
        # here instead, before any write. Not reachable today -- a catalogued
        # document only ever lives in the History root, which is_system
        # already keeps out of any subtree this method will delete (the
        # check at the top of this method, and the per-descendant check in
        # the walk above) -- but the cascade's own delete is a raw
        # ``DELETE ... WHERE id IN (...)``, not a per-row call through
        # delete_document, so it would not inherit that protection if it
        # ever became reachable (a future write path that re-parents one, or
        # a bug in is_in_history_tree/ensure_history_folder).
        if document_ids:
            catalogued = await self.db.execute(
                select(Document.id).where(
                    Document.id.in_(document_ids),
                    Document.source_type.in_(MODULE_OWNED_SOURCE_TYPES),
                )
            )
            if catalogued.scalars().first() is not None:
                raise ValueError(
                    "This folder contains a document catalogued in History or "
                    "sent with a form response. "
                    "Delete it there."
                )

        # A facility record can reference one of these documents without a
        # foreign key (see _delete_facility_document_references) -- clean
        # that up in the same transaction as the cascade delete, not after.
        # Runs after the FAC-34 DocumentFolder lock and the FAC-32 Document
        # lock above -- see those comments for why the order matters.
        await self._release_document_references(document_ids, organization_id)
        await self._delete_facility_document_references(
            document_ids, organization_id, current_user
        )

        # FAC-40 (Codex): explicitly delete exactly the Document rows the
        # locking scan above found, rather than relying on the ORM's
        # ``documents`` cascade (triggered by ``db.delete(folder)`` below) to
        # independently rediscover the same set. That cascade lazy-loads
        # ``folder.documents`` via a *plain* SELECT, which -- unlike
        # ``_lock_subtree_documents`` above -- answers from this
        # transaction's REPEATABLE READ snapshot (established at
        # ``get_folder_by_id``, this method's first read), not the latest
        # committed state. A document moved into this folder by a
        # concurrent, already-committed transaction after that snapshot was
        # taken is invisible to the ORM's lazy-load, so it is never queued
        # for cascade deletion -- yet it *is* visible to the locking scan
        # (locking reads always see latest committed), so its file was
        # already removed and its facility reference already stripped
        # above. ``Document.folder_id`` is ``ondelete="SET NULL"`` at the DB
        # level (not CASCADE), so once the folder row itself is deleted,
        # that orphaned survivor's ``folder_id`` is simply set to NULL by
        # the database -- a live, unreferenced, file-less "document" row
        # left behind. Reproduced live with two real, independently
        # -committing sessions (move a document into the folder between the
        # deleter's first read and its locking scan): the row survived,
        # `folder_id` NULL, exactly this defect. Deleting explicitly here,
        # from the same authoritative set the file/reference cleanup above
        # already used, closes it regardless of what the ORM's own
        # (possibly stale) view of ``folder.documents`` contains -- see
        # ``DocumentFolder.documents``'s ``passive_deletes=True`` (models/
        # document.py) for the other half: without it, that same staleness
        # can cut the other way too (a document that *moved out* of this
        # folder after the snapshot, and so is correctly absent from
        # ``document_ids`` here, would otherwise still be cascade-deleted by
        # the ORM's own stale collection -- deleting a live document that no
        # longer belongs to this folder at all).
        if document_ids:
            await self.db.execute(
                sa_delete(Document).where(Document.id.in_(document_ids))
            )

        await self.db.delete(folder)
        return document_ids, file_paths

    async def _lock_subtree_folders(self, subtree_ids: Set[str]) -> None:
        """FAC-34: lock every ``DocumentFolder`` row in the subtree being
        deleted, for_update. A standalone method purely so tests can patch
        it -- see ``delete_folder``'s FAC-34 comment for why this has to run
        before ``_lock_subtree_documents`` below, and
        ``TestDeleteFolderLocksTheDestinationFolderBeforeAnyDocumentQuery``
        in tests/test_facility_document_reference_race.py for the proof.
        """
        await self.db.execute(
            select(DocumentFolder.id)
            .where(DocumentFolder.id.in_(subtree_ids))
            .with_for_update()
        )

    async def _lock_subtree_documents(
        self, subtree_ids: Set[str], organization_id: UUID | str
    ) -> List[Tuple[str, Optional[str]]]:
        """FAC-32: lock the subtree's ``Document`` rows, for_update, and
        return their ``(id, file_path)`` pairs.

        A standalone method (like ``_lock_subtree_folders`` above) so tests
        can patch it and prove ``delete_folder`` never issues this query
        while still blocked on the FAC-34 folder lock -- this is the query
        whose locking behaviour is what a concurrent creator's
        ``document.folder_id`` flush can be trapped by (see the FAC-34
        comment on the call site in ``delete_folder``).
        """
        rows = await self.db.execute(
            select(Document.id, Document.file_path)
            .where(
                Document.organization_id == str(organization_id),
                Document.folder_id.in_(subtree_ids),
            )
            .with_for_update()
        )
        items: List[Tuple[str, Optional[str]]] = [
            (row[0], row[1]) for row in rows.all()
        ]
        return items

    async def _delete_facility_document_references(
        self,
        document_ids: Set[str],
        organization_id: UUID | str,
        current_user: Optional[User] = None,
    ) -> None:
        """Delete any facility_documents rows pointing at these documents.

        A facility record references a shared document by a plain
        ``"document:<uuid>"`` string in ``FacilityDocument.file_path`` (see
        ``_validate_shared_document_reference`` in ``facilities.py``), not a
        foreign key. Deleting the referenced ``Document`` without this leaves a
        facility document entry that can never be downloaded again -- a
        dangling reference with nothing to surface it.

        FAC-26 (Codex): this used to run unconditionally, so a caller reaching
        it through the generic ``documents.manage``-gated endpoints (or a
        folder cascade) could delete a facility's own document reference
        without holding ``facilities.delete``/``.manage`` -- the permission
        the facility API's own ``delete_facility_document`` route reserves
        for exactly this action. ``current_user`` is optional only so this
        signature doesn't break a caller with no user in scope (there are
        none client-facing today); every route that lets a caller delete a
        document or folder must pass it, or this check fails closed below
        rather than silently skipping.

        FAC-27 (Codex): matching used to be an exact string comparison
        against a canonical ``document:{document_id}`` (lowercase, no
        braces) this method built itself. ``_validate_shared_document_reference``
        (facilities.py) validates a caller-supplied reference's UUID suffix
        with ``UUID(...)`` but stores the *original* string unchanged, so a
        valid, resolving reference in any other form ``UUID(...)`` accepts
        (uppercase, brace-wrapped, ...) never matched here and was left
        dangling after the document it pointed at was deleted. Re-parsing
        each stored reference's UUID suffix and comparing the parsed value
        -- via ``_match_facility_document_references`` below -- covers every
        accepted form rather than only the one this method used to build.

        FAC-28 (Codex): ``FacilityPhoto.file_path`` is validated and stored
        through the exact same path as ``FacilityDocument``
        (``create_facility_photo`` -> ``_validate_shared_document_reference``),
        so a deleted document can dangle a photo reference the same way.
        Swept in the same transaction, gated by the same permission.
        """
        if not document_ids:
            return
        target_ids = set(document_ids)
        document_matches = await self._match_facility_document_references(
            FacilityDocument, target_ids, organization_id
        )
        photo_matches = await self._match_facility_document_references(
            FacilityPhoto, target_ids, organization_id
        )
        if not document_matches and not photo_matches:
            # No facility reference exists -- nothing to protect, so the
            # delete proceeds regardless of this permission.
            return
        granted = _get_user_permissions(current_user) if current_user else set()
        if not permission_matches_any(
            ["facilities.delete", "facilities.manage"], granted
        ):
            raise PermissionError(
                "Cannot delete a document referenced by a facility without "
                "facilities.delete or facilities.manage permission"
            )
        if document_matches:
            await self.db.execute(
                sa_delete(FacilityDocument).where(
                    FacilityDocument.id.in_(document_matches)
                )
            )
        if photo_matches:
            await self.db.execute(
                sa_delete(FacilityPhoto).where(FacilityPhoto.id.in_(photo_matches))
            )

    async def _release_document_references(
        self, document_ids: Set[str], organization_id: UUID | str
    ) -> None:
        """Refuse, or tidy, the records that point at documents being deleted.

        A receipt on a purchase request, an expense line or a check request
        is the evidence the finance office approved and paid against. Its
        foreign key is ``SET NULL``, so the delete used to succeed and
        silently strip the receipt from the record; once the request or
        report has left draft,
        the delete is refused instead, naming the record. A draft may still
        lose it: nobody has relied on it yet. A file attached to a
        reimbursement request is held the same way once the request is
        submitted.

        Minutes keep the library copy they were published as in
        ``published_document_id``, a plain column with no foreign key. Left
        set, the minutes kept linking to a document that no longer exists and
        a republish tried to update it; cleared, the next publish files a new
        copy. Runs in the caller's transaction, before the delete and before
        anything else the delete writes, so a refusal leaves nothing behind.
        """
        if not document_ids:
            return
        org_id = str(organization_id)
        ids = sorted(document_ids)

        # DOC-31: locking reads, NOWAIT. A plain SELECT answered from this
        # transaction's snapshot, so a request submitted after it still read
        # as a draft and lost its receipt to the SET NULL key. The locks keep
        # a draft a draft until this delete ends; a submit that arrives
        # waits. Requests and lines are locked exclusively because the SET
        # NULL key writes them when the document goes; reports only shared,
        # as nothing here writes them. These rows come after the document in
        # the canonical lock order (top of this module), and a finance writer
        # can hold one while it needs the document (a foreign key check), so
        # this side never waits on them -- see read_referencing_rows_nowait.
        # Every referencing row is locked, not
        # only those past draft: the draft is the one that could still move.
        # Status is filtered here, in Python, for the same reason.
        requests = await read_referencing_rows_nowait(
            self.db,
            select(PurchaseRequest.request_number, PurchaseRequest.status)
            .where(
                PurchaseRequest.organization_id == org_id,
                PurchaseRequest.receipt_document_id.in_(ids),
            )
            .order_by(PurchaseRequest.id),
            _RECEIPT_HOLDER_BUSY,
            exclusive=True,
        )
        request_numbers = sorted(
            number
            for number, status in requests
            if status != PurchaseRequestStatus.DRAFT
        )
        if request_numbers:
            raise ValueError(
                list_within_detail_limit(
                    "This document is the receipt on purchase request ",
                    request_numbers,
                    ", which is past draft; the request keeps it as its record, "
                    "so it cannot be deleted",
                )
            )

        # The lines first, by the receipt index, and their reports by primary
        # key -- not one join, whose plan could drive from the reports'
        # organization index and lock every report the department has.
        lines = await read_referencing_rows_nowait(
            self.db,
            select(ExpenseLineItem.expense_report_id)
            .where(ExpenseLineItem.receipt_document_id.in_(ids))
            .order_by(ExpenseLineItem.id),
            _RECEIPT_HOLDER_BUSY,
            exclusive=True,
        )
        report_ids = sorted({report_id for (report_id,) in lines})
        reports = (
            await read_referencing_rows_nowait(
                self.db,
                select(ExpenseReport.report_number, ExpenseReport.status)
                .where(
                    ExpenseReport.organization_id == org_id,
                    ExpenseReport.id.in_(report_ids),
                )
                .order_by(ExpenseReport.id),
                _RECEIPT_HOLDER_BUSY,
                exclusive=False,
            )
            if report_ids
            else []
        )
        report_numbers = sorted(
            number for number, status in reports if status != ExpenseReportStatus.DRAFT
        )
        if report_numbers:
            raise ValueError(
                list_within_detail_limit(
                    "This document is a receipt on expense report ",
                    report_numbers,
                    ", which is past draft; the report keeps it as its record, "
                    "so it cannot be deleted",
                )
            )

        # A check request's receipt (2026-11-06), the same rule. Last of the
        # Finance rows, the order the canonical lock order gives them.
        checks = await read_referencing_rows_nowait(
            self.db,
            select(CheckRequest.request_number, CheckRequest.status)
            .where(
                CheckRequest.organization_id == org_id,
                CheckRequest.receipt_document_id.in_(ids),
            )
            .order_by(CheckRequest.id),
            _RECEIPT_HOLDER_BUSY,
            exclusive=True,
        )
        check_numbers = sorted(
            number for number, status in checks if status != CheckRequestStatus.DRAFT
        )
        if check_numbers:
            raise ValueError(
                list_within_detail_limit(
                    "This document is the receipt on check request ",
                    check_numbers,
                    ", which is past draft; the request keeps it as its record, "
                    "so it cannot be deleted",
                )
            )

        # A reimbursement request's files (2026-12-16), after the check
        # requests in the canonical lock order. The file rows go with the
        # document by cascade, so they are locked exclusively; the requests
        # only shared, as nothing here writes them. A draft may lose a file,
        # as above; a submitted request keeps the files it was decided on.
        attachments = await read_referencing_rows_nowait(
            self.db,
            select(ReimbursementRequestDocument.request_id)
            .where(ReimbursementRequestDocument.document_id.in_(ids))
            .order_by(ReimbursementRequestDocument.id),
            _RECEIPT_HOLDER_BUSY,
            exclusive=True,
        )
        reimbursement_ids = sorted({request_id for (request_id,) in attachments})
        reimbursements = (
            await read_referencing_rows_nowait(
                self.db,
                select(ReimbursementRequest.request_number, ReimbursementRequest.status)
                .where(
                    ReimbursementRequest.organization_id == org_id,
                    ReimbursementRequest.id.in_(reimbursement_ids),
                )
                .order_by(ReimbursementRequest.id),
                _RECEIPT_HOLDER_BUSY,
                exclusive=False,
            )
            if reimbursement_ids
            else []
        )
        reimbursement_numbers = sorted(
            number
            for number, status in reimbursements
            if status != ReimbursementRequestStatus.DRAFT
        )
        if reimbursement_numbers:
            raise ValueError(
                list_within_detail_limit(
                    "This document is attached to reimbursement request ",
                    reimbursement_numbers,
                    ", which is past draft; the request keeps it as its record, "
                    "so it cannot be deleted",
                )
            )

        # Minutes lock their own row and then write their library copy
        # (reopening flags it, republishing rewrites it): level 3 before level
        # 2, the direction this side never waits on. So the rows are taken
        # NOWAIT, by the published_document_id index -- found through the
        # organization index instead, the lock covered every minutes row in
        # the department -- and cleared by primary key.
        minutes_ids = [
            minutes_id
            for (minutes_id,) in await read_referencing_rows_nowait(
                self.db,
                select(MeetingMinutes.id)
                .where(
                    MeetingMinutes.organization_id == org_id,
                    MeetingMinutes.published_document_id.in_(ids),
                )
                .order_by(MeetingMinutes.id),
                _MINUTES_BUSY,
                exclusive=True,
            )
        ]
        if not minutes_ids:
            return
        await self.db.execute(
            update(MeetingMinutes)
            .where(MeetingMinutes.id.in_(minutes_ids))
            .values(
                published_document_id=None,
                published_revision_version=None,
                published_at=None,
            )
            .execution_options(synchronize_session="fetch")
        )

    async def _match_facility_document_references(
        self,
        model: type[FacilityDocument] | type[FacilityPhoto],
        target_document_ids: Set[str],
        organization_id: UUID | str,
    ) -> List[str]:
        """Row ids of ``model`` (``FacilityDocument`` or ``FacilityPhoto``)
        that reference one of ``target_document_ids``.

        Matches on ``document_id``, the canonical id the model derives from
        ``file_path`` on every write, so every spelling of the reference that
        ``UUID(...)`` accepts (uppercase, braced, ...) is found, not only the
        lowercase hyphenated one an exact string match would require (FAC-27).

        FAC-29 (Codex): ``with_for_update()`` -- a plain SELECT answers from
        the snapshot taken at this transaction's *first* read (InnoDB
        REPEATABLE READ), and the caller of ``delete_document`` (the
        endpoint) already reads the document once before this ever runs, so
        that snapshot can predate a reference someone else just committed.
        A locking read always reads the latest committed version regardless
        of when the snapshot was taken -- the same fix this codebase already
        applies to every capacity check (CLAUDE.md Pitfall #27) -- so a
        reference filed a moment ago is never missed here.

        FAC-41: the predicate is satisfied by the ``(organization_id,
        document_id)`` index, so the read locks the matching index entries and
        the gaps beside them. A concurrent insert of a reference to one of
        these documents lands in a locked gap and waits (FAC-29 still holds);
        a reference to any other document does not. The earlier
        ``file_path LIKE 'document:%'`` scan had no usable index and locked
        every shared-document reference in the organization. It must stay a
        single locking query: an unlocked lookup followed by a lock on the
        ids it found would read from the stale snapshot and reopen FAC-29.
        """
        canonical_ids = set()
        for document_id in target_document_ids:
            try:
                canonical_ids.add(str(UUID(str(document_id))))
            except ValueError:
                continue
        if not canonical_ids:
            return []
        rows = await self.db.execute(
            select(model.id)
            .where(
                model.organization_id == str(organization_id),
                model.document_id.in_(sorted(canonical_ids)),
            )
            .with_for_update()
        )
        return list(rows.scalars().all())

    # ============================================
    # Document Management
    # ============================================

    async def create_document(
        self,
        organization_id: UUID | str,
        doc_data: Dict[str, Any],
        uploaded_by: UUID | str,
        *,
        commit: bool = True,
    ) -> Document:
        """Create a new document record. Raises on failure.

        With ``commit=False`` the row is flushed, not committed or refreshed.
        An upload that stored a file for it commits itself, so that a failure
        before the commit, which must remove the file, is told apart from one
        after it, which must not: the committed row links that file.
        """
        document = Document(
            organization_id=organization_id, uploaded_by=uploaded_by, **doc_data
        )
        self.db.add(document)
        if not commit:
            await self.db.flush()
            return document
        await self.db.commit()
        await self.db.refresh(document)
        return document

    async def get_documents(
        self,
        organization_id: UUID | str,
        folder_id: Optional[UUID] = None,
        search: Optional[str] = None,
        status: Optional[DocumentStatus] = None,
        skip: int = 0,
        limit: int = 100,
        accessible_folder_ids: Optional[Set[str]] = None,
        defer_content: bool = False,
        human_authored_only: bool = False,
        include_unfiled: bool = False,
    ) -> Tuple[List[Document], int]:
        """Get documents with filtering and pagination.

        When *accessible_folder_ids* is provided, the result is restricted to
        documents in those folders, so an unfiltered listing can't leak
        documents from restricted folders. *include_unfiled* adds the ones in
        no folder, for a caller ``reads_unfiled_documents`` admits. Pass None
        to impose no folder restriction.

        *defer_content* leaves ``content_html`` (a LONGTEXT) unloaded, for a
        caller that renders metadata only; touching the attribute afterwards
        would lazy-load it, which an async caller must not do.

        *human_authored_only* excludes every document the system generated
        (``source_type`` set — property-return reports, filed minutes and
        the like), whose bodies carry structured member data a text scrub
        cannot recognise.
        """
        query = select(Document).where(Document.organization_id == str(organization_id))
        if human_authored_only:
            query = query.where(Document.source_type.is_(None))

        if folder_id:
            query = query.where(Document.folder_id == str(folder_id))

        access_predicate = self._document_access_predicate(
            accessible_folder_ids, include_unfiled
        )
        if access_predicate is not None:
            query = query.where(access_predicate)

        if status:
            query = query.where(Document.status == status)
        else:
            query = query.where(Document.status == DocumentStatus.ACTIVE)

        if search:
            search_term = like_pattern(search)
            query = query.where(
                Document.name.ilike(search_term, escape=LIKE_ESCAPE_CHAR)
                | Document.description.ilike(search_term, escape=LIKE_ESCAPE_CHAR)
                | Document.tags.ilike(search_term, escape=LIKE_ESCAPE_CHAR)
            )

        # Count
        count_query = select(func.count()).select_from(query.subquery())
        total_result = await self.db.execute(count_query)
        total = total_result.scalar() or 0

        # Paginated results
        # The id breaks ties between documents updated at one instant, so
        # an offset page never repeats or skips one.
        query = (
            query.order_by(Document.updated_at.desc(), Document.id.desc())
            .offset(skip)
            .limit(limit)
        )
        if defer_content:
            query = query.options(defer(Document.content_html))
        result = await self.db.execute(query)
        documents = list(result.scalars().all())

        return documents, total

    async def get_document_by_id(
        self,
        document_id: UUID | str,
        organization_id: UUID | str,
        for_update: bool = False,
    ) -> Optional[Document]:
        """Get a document by ID.

        ``for_update`` locks the row for the caller's transaction (FAC-29):
        deleting a document and filing a facility reference to it
        (``_validate_shared_document_reference``, facilities.py) are a
        read-then-write racing on the same row from two directions, and
        acquiring the lock here is what serializes them -- see
        ``delete_document`` and ``_validate_shared_document_reference`` for
        the two call sites that need it.
        """
        query = (
            select(Document)
            .where(Document.id == str(document_id))
            .where(Document.organization_id == str(organization_id))
        )
        if for_update:
            query = query.with_for_update()
        result = await self.db.execute(query)
        document: Optional[Document] = result.scalar_one_or_none()
        return document

    async def attach_document_names(
        self, organization_id: UUID | str, documents: List[Document]
    ) -> None:
        """Populate uploader_name / folder_name on document responses, in place.

        `DocumentResponse` declares both and `DocumentsPage` renders
        "Uploaded by {uploader_name}", but the ORM row carries neither attribute
        — so without this the uploader attribution never appears (the field is
        always null). Resolves both org-scoped, one batch query each, and sets
        plain instance attributes Pydantic reads via `from_attributes` (not
        mapped columns; never persisted). A missing/out-of-org id simply yields
        None, so a name never crosses an org boundary.
        """
        if not documents:
            return
        user_ids = {d.uploaded_by for d in documents if d.uploaded_by}
        folder_ids = {d.folder_id for d in documents if d.folder_id}

        uploader_names: Dict[str, str] = {}
        if user_ids:
            rows = await self.db.execute(
                select(
                    User.id, User.first_name, User.last_name, User.preferred_name
                ).where(
                    User.id.in_(user_ids),
                    User.organization_id == str(organization_id),
                )
            )
            uploader_names = {
                uid: format_display_name(first, last, preferred)
                for uid, first, last, preferred in rows.all()
            }

        folder_names: Dict[str, str] = {}
        if folder_ids:
            folder_rows = await self.db.execute(
                select(DocumentFolder.id, DocumentFolder.name).where(
                    DocumentFolder.id.in_(folder_ids),
                    DocumentFolder.organization_id == str(organization_id),
                )
            )
            folder_names = {fid: fname for fid, fname in folder_rows.all()}

        for d in documents:
            d.uploader_name = (
                uploader_names.get(d.uploaded_by) if d.uploaded_by else None
            )
            d.folder_name = folder_names.get(d.folder_id) if d.folder_id else None

    async def update_document(
        self,
        document_id: UUID,
        organization_id: UUID | str,
        update_data: Dict[str, Any],
    ) -> Optional[Document]:
        """Update a document. Returns None if not found."""
        document = await self.get_document_by_id(document_id, organization_id)
        if not document:
            return None

        # DOC-6 (XC-1): a reassigned folder_id is client-supplied — validate it
        # is in-org so a document can't be moved into another org's folder.
        # None is allowed (moves the document to org level).
        if "folder_id" in update_data:
            new_folder_id = update_data["folder_id"]
            await assert_in_org(
                self.db,
                DocumentFolder,
                new_folder_id,
                organization_id,
                allow_none=True,
                label="folder",
            )
            if new_folder_id:
                # FAC-36 (Codex, on top of FAC-35): moving a document into a
                # folder writes an FK onto the Document row -- a "canonical
                # lock order" resource pair, see the module-level note above.
                # Lock the destination DocumentFolder first, or this flush
                # can deadlock against _validate_shared_document_reference
                # (facilities.py), which always locks the destination folder
                # before it ever locks the Document row.
                await self._lock_destination_folder(new_folder_id)
                # Re-fetch under lock now that the folder is locked first --
                # the plain read above is stale for locking purposes.
                document = await self.get_document_by_id(
                    document_id, organization_id, for_update=True
                )
                if not document:
                    return None

        apply_updates(document, update_data)

        await self.db.commit()
        await self.db.refresh(document)
        return document

    async def _lock_destination_folder(self, folder_id: UUID) -> None:
        """FAC-36: lock a single ``DocumentFolder`` row, for_update.

        A standalone method -- like ``_lock_subtree_folders`` above -- purely
        so a test can patch-and-track it. See ``update_document``'s FAC-36
        comment for why this has to run before the Document row is ever
        locked.
        """
        await self.db.execute(
            select(DocumentFolder.id)
            .where(DocumentFolder.id == str(folder_id))
            .with_for_update()
        )

    async def delete_document(
        self,
        document_id: UUID | str,
        organization_id: UUID | str,
        current_user: Optional[User] = None,
    ) -> bool:
        """Delete a document. Returns False if not found.

        ``current_user`` is optional only so this signature doesn't break a
        caller with no user in scope (there are none client-facing today);
        every route that lets a caller delete a document must pass it, or
        the facility-reference permission check below fails closed rather
        than silently skipping (FAC-26).

        FAC-29 (Codex): locks the document row (``for_update=True``) so a
        concurrent ``_validate_shared_document_reference`` (facilities.py)
        filing a reference to this same document -- which takes the same
        lock -- serializes against this delete rather than racing it.
        """
        document = await self.get_document_by_id(
            document_id, organization_id, for_update=True
        )
        if not document:
            return False
        if document.source_type == HISTORY_DOCUMENT_SOURCE_TYPE:
            # Every deletion path ends here (the Documents screen, apparatus,
            # facilities), so History's documents are protected in one place.
            raise ValueError("This document is catalogued in History. Delete it there.")
        if document.source_type == FORM_DOCUMENT_SOURCE_TYPE:
            raise ValueError(
                "This file belongs to a form response. Delete the response in Forms."
            )

        file_path = document.file_path
        # A facility record can reference this document without a foreign
        # key (see _delete_facility_document_references) -- clean that up in
        # the same transaction as the delete, not after.
        # Before the facility sweep: a refused delete must not have written.
        await self._release_document_references({str(document_id)}, organization_id)
        await self._delete_facility_document_references(
            {str(document_id)}, organization_id, current_user
        )
        queued_ids = self._queue_document_files(
            [file_path] if file_path else [],
            organization_id,
            context=f"deleted document {document_id}",
        )
        await self.db.delete(document)
        await self.db.commit()

        await self._remove_queued_files(queued_ids, organization_id)
        return True

    def _queue_document_files(
        self,
        file_paths: Iterable[Optional[str]],
        organization_id: UUID | str,
        *,
        context: str,
    ) -> List[str]:
        """Queue confined backing files for removal in the caller's transaction.

        Only paths inside this organization's upload storage are queued (same
        boundary as download, DOC-24); unconfined paths are logged and left
        untouched. Rows commit atomically with the delete so a refused or
        rolled-back delete leaves none, and a crash or storage outage leaves
        a durable retry record for the hourly sweep.
        """
        paths: Dict[str, StorageArea] = {}
        for file_path in file_paths:
            if not file_path:
                continue
            confined = file_storage.resolve(
                file_path, organization_id, StorageArea.DOCUMENTS
            )
            if confined is None:
                logger.warning(
                    "Not removing a backing file outside the organization's "
                    "upload storage for {}",
                    context,
                )
                continue
            paths[confined] = StorageArea.DOCUMENTS
        if not paths:
            return []
        return enqueue_pending_file_deletions(
            self.db,
            str(organization_id),
            paths,
            PendingDeletionReason.DOCUMENT_DELETED,
        )

    async def _remove_queued_files(
        self, ids: List[str], organization_id: UUID | str
    ) -> None:
        """Remove the files *ids* queued once the delete has committed.

        Never raises: any file that cannot be deleted stays queued for the
        hourly ``PendingFileDeletionSweep``, and a failure here must not turn
        an already-committed delete into an error response.
        """
        if not ids:
            return
        try:
            await pending_file_deletions.process(
                self.db,
                str(organization_id),
                ids,
                areas=(StorageArea.DOCUMENTS,),
            )
            await self.db.commit()
        except Exception:
            await self.db.rollback()
            logger.exception(
                "Could not record the file removals after deleting documents in {}",
                organization_id,
            )

    # ============================================
    # Per-Member Folder Management
    # ============================================

    async def _peek_members_root(
        self, organization_id: UUID | str
    ) -> Optional[DocumentFolder]:
        """Non-locking read for the org's 'Member Files' system folder.

        Safe as a plain read for the same reason as ``_peek_facilities_root``:
        a system folder can be neither moved (``update_folder`` refuses it)
        nor deleted (``delete_folder`` refuses it), so once this row is
        visible to any snapshot it stays visible, at the same id, forever. A
        stale peek can only under-report existence, never hand back a wrong
        id — an under-report simply falls through to the slow path's own
        locking, double-checked re-read.
        """
        result = await self.db.execute(
            select(DocumentFolder)
            .where(DocumentFolder.organization_id == str(organization_id))
            .where(DocumentFolder.slug == "members")
            .where(DocumentFolder.is_system.is_(True))
            .order_by(DocumentFolder.id)
            .limit(1)
        )
        document_folder: Optional[DocumentFolder] = result.scalar_one_or_none()
        return document_folder

    async def _lock_members_root(
        self, organization_id: UUID | str
    ) -> Optional[DocumentFolder]:
        """Locking read for the org's 'Member Files' system folder.

        A standalone method purely so ``ensure_member_folder`` can call it
        from its slow (creation-guarded) path without duplicating the query,
        and so a test can patch-and-track it — same rationale as
        ``_lock_facilities_root``.
        """
        result = await self.db.execute(
            select(DocumentFolder)
            .where(DocumentFolder.organization_id == str(organization_id))
            .where(DocumentFolder.slug == "members")
            .where(DocumentFolder.is_system.is_(True))
            .order_by(DocumentFolder.id)
            .limit(1)
            .with_for_update()
        )
        document_folder: Optional[DocumentFolder] = result.scalar_one_or_none()
        return document_folder

    async def _peek_member_personal_folder(
        self,
        members_root_id: str,
        user_id: str,
        *,
        except_folder_id: Optional[str] = None,
    ) -> Optional[DocumentFolder]:
        """Non-locking existence check for one member's own personal folder.

        ``except_folder_id`` leaves out the folder being saved. Otherwise used
        only by ``ensure_member_folder``'s fast path, paired with
        ``_lock_folder_by_id``. Unlike the members root, a personal folder
        genuinely can be deleted, so a stale "not found" here isn't
        automatically harmless on its own — but it doesn't need to be: it
        always falls through to the slow path's own locking, double-checked
        re-read under the organization lock, which is unaffected by this
        method's staleness. What this peek exists to avoid is calling a
        ``.with_for_update()`` lookup that might match nothing (and
        therefore take a gap lock) before that organization lock is
        acquired — the exact deadlock ``_peek_facility_folder`` avoids for
        the analogous facility-folder case (FAC-45): many members loading
        their own Documents page for the first time (e.g. right after
        onboarding) is the same concurrent-first-access shape as many
        different facilities' folders being created at once.
        """
        query = (
            select(DocumentFolder)
            .where(DocumentFolder.parent_id == members_root_id)
            .where(DocumentFolder.owner_user_id == user_id)
            # Owner-visible only: an owner id on a folder of any other
            # visibility admits nobody in particular, and a shared folder
            # carrying the member's id is not where their papers belong.
            .where(DocumentFolder.visibility == FolderVisibility.OWNER)
            .order_by(DocumentFolder.id)
            .limit(1)
        )
        if except_folder_id is not None:
            query = query.where(DocumentFolder.id != except_folder_id)
        result = await self.db.execute(query)
        document_folder: Optional[DocumentFolder] = result.scalar_one_or_none()
        return document_folder

    async def _lock_member_personal_folder(
        self, members_root_id: str, user_id: str
    ) -> Optional[DocumentFolder]:
        """Locking read for one member's own personal folder, under the root.

        Same reuse/testability rationale as ``_lock_members_root``. Used by
        ``ensure_member_folder``'s slow path only — the fast path's own
        existence check goes through ``_peek_member_personal_folder`` /
        ``_lock_folder_by_id`` instead, for the gap-lock reason documented
        on that peek.
        """
        result = await self.db.execute(
            select(DocumentFolder)
            .where(DocumentFolder.parent_id == members_root_id)
            .where(DocumentFolder.owner_user_id == user_id)
            # Owner-visible only: an owner id on a folder of any other
            # visibility admits nobody in particular, and a shared folder
            # carrying the member's id is not where their papers belong.
            .where(DocumentFolder.visibility == FolderVisibility.OWNER)
            .order_by(DocumentFolder.id)
            .limit(1)
            .with_for_update()
        )
        document_folder: Optional[DocumentFolder] = result.scalar_one_or_none()
        return document_folder

    async def ensure_member_folder(
        self, organization_id: UUID | str, user: User
    ) -> DocumentFolder:
        """
        Get or create a personal folder for a member under the
        'Member Files' system folder.  The folder is access-controlled
        so only the member (and a full administrator) can see it.

        Folder hierarchy:
          Member Files/              (system, visibility=organization)
            └── Last, First/         (owner=user, visibility=owner)

        This is a read-then-write with no uniqueness constraint behind
        ``(organization_id, parent_id, owner_user_id)`` (Pitfall #27 shape):
        two concurrent first-visits to ``GET /documents/my-folder`` by the
        same member — two browser tabs, a retried request — would otherwise
        both see "no folder yet" and both insert one, after which every
        later read raises ``MultipleResultsFound`` for that member,
        permanently. Unlike the once-per-facility/apparatus/event helpers,
        this one is reachable directly from a documents.py route and is a
        genuinely hot path (every member visits their own Documents page),
        so it takes the same fast/slow, peek-then-lock shape
        ``ensure_facility_folder`` was hardened into (FAC-42/43/45) rather
        than an unconditional organization lock on every call.

        The fast path never blocks on the organization row and never takes
        a lock that might match nothing (which would take a gap lock and
        risk the exact deadlock FAC-45 found for facilities). Only when
        something is actually missing does this fall through to the slow
        path, which locks the organization row and re-checks both folders
        again under that lock (double-checked locking) before creating.
        """
        user_id_str = str(user.id)

        members_root = await self._peek_members_root(organization_id)
        if members_root is not None:
            peeked_folder = await self._peek_member_personal_folder(
                members_root.id, user_id_str
            )
            if peeked_folder is not None:
                member_folder = await self._lock_folder_by_id(peeked_folder.id)
                # Codex review, PR #2411: _lock_folder_by_id matches only
                # the primary key, not (parent_id, owner_user_id) -- if a
                # documents.manage holder reassigns this folder's owner or
                # reparents it between the peek above and this lock, the
                # locked row is still returned as-is. Re-check both
                # predicates so a folder that no longer belongs to this
                # member under this root falls through to the slow path's
                # own locked re-fetch instead of being handed back.
                if (
                    member_folder is not None
                    and member_folder.parent_id == members_root.id
                    and member_folder.owner_user_id == user_id_str
                    and member_folder.visibility == FolderVisibility.OWNER
                ):
                    return member_folder

        org = await self.db.scalar(
            select(Organization)
            .where(Organization.id == str(organization_id))
            .with_for_update()
        )
        if org is None:
            raise ValueError("Organization not found")

        # Re-check under the org lock -- a concurrent transaction may have
        # created either row between the fast-path check above and here.
        members_root = await self._lock_members_root(organization_id)

        if not members_root:
            # Auto-create if missing (e.g. org created before this feature)
            members_root = DocumentFolder(
                organization_id=organization_id,
                **system_folder_fields("members"),
            )
            self.db.add(members_root)
            await self.db.flush()
            await self.db.refresh(members_root)

        member_folder = await self._lock_member_personal_folder(
            members_root.id, user_id_str
        )

        if not member_folder:
            folder_name = member_folder_name(user)
            member_folder = DocumentFolder(
                organization_id=organization_id,
                parent_id=members_root.id,
                name=folder_name,
                icon="user",
                color="text-emerald-400",
                visibility=FolderVisibility.OWNER,
                owner_user_id=user_id_str,
                is_system=False,
            )
            self.db.add(member_folder)
            await self.db.flush()
            await self.db.refresh(member_folder)
            logger.info("Created member folder for user {}", user_id_str)

        return member_folder

    # ============================================
    # Per-Apparatus Folder Management
    # ============================================

    async def _peek_apparatus_root(
        self, organization_id: UUID | str
    ) -> Optional[DocumentFolder]:
        """Non-locking read for the org's 'Apparatus Files' system folder.

        Safe as a plain read for the same reason as ``_peek_facilities_root``
        (a system folder can be neither moved nor deleted, so once visible it
        stays visible at the same id forever) -- see that method's docstring.
        """
        result = await self.db.execute(
            select(DocumentFolder)
            .where(DocumentFolder.organization_id == str(organization_id))
            .where(DocumentFolder.slug == "apparatus")
            .where(DocumentFolder.is_system.is_(True))
            .order_by(DocumentFolder.id)
            .limit(1)
        )
        document_folder: Optional[DocumentFolder] = result.scalar_one_or_none()
        return document_folder

    async def _lock_apparatus_root(
        self, organization_id: UUID | str
    ) -> Optional[DocumentFolder]:
        """Locking read for the org's 'Apparatus Files' system folder.

        Standalone so ``ensure_apparatus_folder``'s slow path can call it
        without duplicating the query -- same rationale as
        ``_lock_facilities_root``.
        """
        result = await self.db.execute(
            select(DocumentFolder)
            .where(DocumentFolder.organization_id == str(organization_id))
            .where(DocumentFolder.slug == "apparatus")
            .where(DocumentFolder.is_system.is_(True))
            .order_by(DocumentFolder.id)
            .limit(1)
            .with_for_update()
        )
        document_folder: Optional[DocumentFolder] = result.scalar_one_or_none()
        return document_folder

    async def _peek_apparatus_folder(
        self, apparatus_root_id: str, apparatus_id_str: str
    ) -> Optional[DocumentFolder]:
        """Non-locking existence check for one apparatus's own folder.

        Used only by ``ensure_apparatus_folder``'s fast path, paired with
        ``_lock_folder_by_id`` -- same FAC-45 gap-lock-avoidance rationale as
        ``_peek_facility_folder``: a stale "not found" here always falls
        through to the slow path's own locking, double-checked re-read.
        """
        result = await self.db.execute(
            select(DocumentFolder)
            .where(DocumentFolder.parent_id == apparatus_root_id)
            .where(DocumentFolder.slug == f"apparatus-{apparatus_id_str}")
            .order_by(DocumentFolder.id)
            .limit(1)
        )
        document_folder: Optional[DocumentFolder] = result.scalar_one_or_none()
        return document_folder

    async def _lock_apparatus_folder(
        self, apparatus_root_id: str, apparatus_id_str: str
    ) -> Optional[DocumentFolder]:
        """Locking read for one apparatus's own folder, under the root above.

        Used by ``ensure_apparatus_folder``'s slow path only -- the fast
        path's own existence check goes through ``_peek_apparatus_folder`` /
        ``_lock_folder_by_id`` instead, for the same gap-lock reason
        documented on ``_lock_facility_folder``.
        """
        result = await self.db.execute(
            select(DocumentFolder)
            .where(DocumentFolder.parent_id == apparatus_root_id)
            .where(DocumentFolder.slug == f"apparatus-{apparatus_id_str}")
            .order_by(DocumentFolder.id)
            .limit(1)
            .with_for_update()
        )
        document_folder: Optional[DocumentFolder] = result.scalar_one_or_none()
        return document_folder

    async def ensure_apparatus_folder(
        self, organization_id: UUID | str, apparatus_id: str, apparatus_unit_number: str
    ) -> DocumentFolder:
        """
        Get or create a hierarchical folder structure for an apparatus
        under the 'Apparatus Files' system folder.

        Folder hierarchy:
          Apparatus Files/                      (system, apparatus rights)
            └── Engine 1 (unit_number)/         (visibility=organization)
                ├── Photos/
                ├── Registration & Insurance/
                ├── Maintenance Records/
                ├── Inspection & Compliance/
                └── Manuals & References/

        Get-or-create with no uniqueness constraint behind it (Pitfall #27
        shape), hardened the same way as ``ensure_facility_folder``
        (FAC-42/43/45): a peek-then-lock fast path that never touches the
        organization row when nothing needs creating, falling through to an
        organization-locked, double-checked slow path when it does. Also
        needed to serialize against ``DocumentService.
        initialize_system_folders`` (Codex review, PR #2411): that method's
        reconciliation can create this same "apparatus" root under the
        organization lock when it's one of the folders missing, and an
        unlocked on-demand creator here could otherwise race it into a
        duplicate root with no uniqueness constraint to catch it.
        """
        apparatus_id_str = str(apparatus_id)

        apparatus_root = await self._peek_apparatus_root(organization_id)
        if apparatus_root is not None:
            peeked_folder = await self._peek_apparatus_folder(
                apparatus_root.id, apparatus_id_str
            )
            if peeked_folder is not None:
                vehicle_folder = await self._lock_folder_by_id(peeked_folder.id)
                # Codex review, PR #2411: _lock_folder_by_id matches only the
                # primary key, not (parent_id, slug) -- if a documents.manage
                # holder reparents this folder between the peek above and
                # this lock, the locked row is still returned as-is. Re-check
                # the predicate so a folder that no longer sits under this
                # apparatus root falls through to the slow path's own locked
                # re-fetch instead of being handed back.
                if (
                    vehicle_folder is not None
                    and vehicle_folder.parent_id == apparatus_root.id
                    and vehicle_folder.slug == f"apparatus-{apparatus_id_str}"
                ):
                    return vehicle_folder

        org = await self.db.scalar(
            select(Organization)
            .where(Organization.id == str(organization_id))
            .with_for_update()
        )
        if org is None:
            raise ValueError("Organization not found")

        # Re-check under the org lock -- a concurrent transaction may have
        # created either row between the fast-path check above and here.
        apparatus_root = await self._lock_apparatus_root(organization_id)

        if not apparatus_root:
            # Auto-create if missing (e.g. org created before this feature)
            apparatus_root = DocumentFolder(
                organization_id=organization_id,
                **system_folder_fields("apparatus"),
            )
            self.db.add(apparatus_root)
            await self.db.flush()
            await self.db.refresh(apparatus_root)

        vehicle_folder = await self._lock_apparatus_folder(
            apparatus_root.id, apparatus_id_str
        )

        if not vehicle_folder:
            vehicle_folder = DocumentFolder(
                organization_id=organization_id,
                parent_id=apparatus_root.id,
                name=apparatus_unit_number,
                slug=f"apparatus-{apparatus_id_str}",
                icon="truck",
                color="text-orange-400",
                visibility=FolderVisibility.ORGANIZATION,
                is_system=False,
            )
            self.db.add(vehicle_folder)
            await self.db.flush()
            await self.db.refresh(vehicle_folder)
            logger.info("Created apparatus folder for apparatus {}", apparatus_id_str)

            # Create standard sub-folders
            from app.models.document import APPARATUS_SUB_FOLDERS

            for sub_def in APPARATUS_SUB_FOLDERS:
                sub_folder = DocumentFolder(
                    organization_id=organization_id,
                    parent_id=vehicle_folder.id,
                    name=sub_def["name"],
                    slug=f"apparatus-{apparatus_id_str}-{sub_def['slug']}",
                    description=sub_def["description"],
                    icon=sub_def["icon"],
                    color=sub_def["color"],
                    sort_order=sub_def["sort_order"],
                    visibility=FolderVisibility.ORGANIZATION,
                    is_system=False,
                )
                self.db.add(sub_folder)

            await self.db.flush()
            logger.info(
                "Created {} sub-folders for apparatus folder {}",
                len(APPARATUS_SUB_FOLDERS),
                apparatus_id_str,
            )

        return vehicle_folder

    async def get_apparatus_sub_folders(
        self, organization_id: UUID | str, apparatus_id: str, current_user: User
    ) -> List[DocumentFolder]:
        """
        Get the sub-folders for a specific apparatus.
        Returns an empty list if the apparatus folder doesn't exist.
        """
        # Find the apparatus root
        result = await self.db.execute(
            select(DocumentFolder)
            .where(DocumentFolder.organization_id == str(organization_id))
            .where(DocumentFolder.slug == "apparatus")
            .where(DocumentFolder.is_system.is_(True))
        )
        apparatus_root = result.scalar_one_or_none()
        if not apparatus_root:
            return []

        # Find the vehicle folder
        apparatus_id_str = str(apparatus_id)
        result = await self.db.execute(
            select(DocumentFolder)
            .where(DocumentFolder.parent_id == apparatus_root.id)
            .where(DocumentFolder.slug == f"apparatus-{apparatus_id_str}")
        )
        vehicle_folder = result.scalar_one_or_none()
        if not vehicle_folder:
            return []

        # Get sub-folders with document counts
        result = await self.db.execute(
            select(DocumentFolder)
            .where(DocumentFolder.parent_id == vehicle_folder.id)
            .order_by(DocumentFolder.sort_order, DocumentFolder.name)
        )
        sub_folders = list(result.scalars().all())
        sub_folders = [
            folder
            for folder in sub_folders
            if await self.can_access_folder(folder, organization_id, current_user)
        ]

        for folder in sub_folders:
            count_result = await self.db.execute(
                select(func.count(Document.id))
                .where(Document.folder_id == folder.id)
                .where(Document.status == DocumentStatus.ACTIVE)
            )
            folder.document_count = count_result.scalar() or 0

        return sub_folders

    # ============================================
    # Per-Facility Folder Management
    # ============================================

    async def _lock_facilities_root(
        self, organization_id: UUID | str
    ) -> Optional[DocumentFolder]:
        """Locking read for the org's 'Facility Files' system folder.

        A standalone method purely so ``ensure_facility_folder`` can call it
        from both its fast (no creation needed) and slow (creation-guarded)
        paths without duplicating the query, and so a test can
        patch-and-track it.

        FAC-44: ``idx_doc_folders_org_slug`` satisfies ``organization_id`` +
        ``slug``, and its entries are ordered by primary key within that pair,
        so ``ORDER BY id LIMIT 1`` reads (and locks) the root's own entry
        rather than walking the organization's folders in id order.
        """
        result = await self.db.execute(
            select(DocumentFolder)
            .where(DocumentFolder.organization_id == str(organization_id))
            .where(DocumentFolder.slug == FOLDER_FACILITIES)
            .where(DocumentFolder.is_system.is_(True))
            .order_by(DocumentFolder.id)
            .limit(1)
            .with_for_update()
        )
        document_folder: Optional[DocumentFolder] = result.scalar_one_or_none()
        return document_folder

    async def _lock_facility_folder(
        self, facilities_root_id: str, facility_id_str: str
    ) -> Optional[DocumentFolder]:
        """Locking read for one facility's own folder, under the root above.

        Same reuse/testability rationale as ``_lock_facilities_root``. Used
        by ``ensure_facility_folder``'s slow path only (FAC-45) -- the fast
        path's own existence check goes through ``_peek_facility_folder`` /
        ``_lock_folder_by_id`` instead, specifically because this method's
        ``.with_for_update()`` takes a gap lock when nothing matches, and
        the slow path is the only place that gap lock is safe to take (see
        FAC-45's docstring on ``ensure_facility_folder``).

        FAC-44: ``idx_doc_folders_parent_slug`` satisfies both predicates, so
        a sibling facility's folder is no longer locked on the way past.
        """
        result = await self.db.execute(
            select(DocumentFolder)
            .where(DocumentFolder.parent_id == facilities_root_id)
            .where(DocumentFolder.slug == f"facility-{facility_id_str}")
            .order_by(DocumentFolder.id)
            .limit(1)
            .with_for_update()
        )
        document_folder: Optional[DocumentFolder] = result.scalar_one_or_none()
        return document_folder

    async def _peek_facility_folder(
        self, facilities_root_id: str, facility_id_str: str
    ) -> Optional[DocumentFolder]:
        """Non-locking existence check for one facility's own folder.

        FAC-45 (Codex, on top of FAC-43): used only by
        ``ensure_facility_folder``'s fast path, paired with
        ``_lock_folder_by_id`` below. Unlike ``_peek_facilities_root``, a
        stale "not found" here is not automatically harmless on its own --
        a facility folder is an ordinary (``is_system=False``) folder, and
        can in principle be deleted -- but this method is never the thing
        deciding whether to create one: a "not found" here always falls
        through to the slow path's own locking, double-checked re-read
        (``_lock_facility_folder``, under the organization lock), which is
        unaffected by this method's staleness. What this peek exists to
        avoid is calling a ``.with_for_update()`` lookup that might match
        nothing (and therefore take a gap lock) before that organization
        lock is acquired -- see the docstring on ``ensure_facility_folder``
        for the deadlock that creates.
        """
        result = await self.db.execute(
            select(DocumentFolder)
            .where(DocumentFolder.parent_id == facilities_root_id)
            .where(DocumentFolder.slug == f"facility-{facility_id_str}")
            .order_by(DocumentFolder.id)
            .limit(1)
        )
        document_folder: Optional[DocumentFolder] = result.scalar_one_or_none()
        return document_folder

    async def _lock_folder_by_id(self, folder_id: str) -> Optional[DocumentFolder]:
        """Locking read for one already-known folder row, by primary key.

        FAC-45: a point lookup on the clustered index, used by
        ``ensure_facility_folder``'s fast path once ``_peek_facility_folder``
        has already confirmed a specific row's id -- as opposed to
        ``_lock_facility_folder``'s (parent_id, slug) lookup, which can take
        a gap lock when nothing matches. Locking by an id already known to
        (recently) exist all but eliminates that risk: a nonexistent,
        freshly-generated UUID has nothing else contending for its specific
        gap, unlike the (parent_id, slug) scan, where every concurrent
        first-time creator under the same root is scanning and potentially
        gap-locking the same shared range.
        """
        result = await self.db.execute(
            select(DocumentFolder)
            .where(DocumentFolder.id == folder_id)
            .with_for_update()
        )
        document_folder: Optional[DocumentFolder] = result.scalar_one_or_none()
        return document_folder

    async def _peek_facilities_root(
        self, organization_id: UUID | str
    ) -> Optional[DocumentFolder]:
        """Non-locking read for the org's 'Facility Files' system folder.

        FAC-43 (Codex, on top of FAC-42): used only by
        ``ensure_facility_folder``'s fast path, in place of
        ``_lock_facilities_root``. Safe as a plain read specifically because
        the root is a system folder: ``update_folder`` refuses to move one
        (``"Cannot move a system folder"``) and ``delete_folder`` refuses to
        delete one (``"Cannot delete a system folder"``) -- so once this row
        is visible to any snapshot, it stays visible, at the same id,
        forever. There is no "moved" or "deleted" state for a later locking
        read to catch that this peek could miss.

        The only thing this method's caller reads off the result is
        ``.id`` -- a facility folder's ``parent_id`` -- which never changes
        once assigned. A stale peek can therefore only under-report
        existence (the root was created and committed by another
        transaction after this one's snapshot was taken, not yet visible
        here), never return a wrong id for one that does exist. An
        under-report just falls through to the slow path below, which
        re-resolves the root with a genuine locking read under the
        organization lock -- so this cannot admit a false "no folder yet"
        past the point where that would matter (a create).
        """
        result = await self.db.execute(
            select(DocumentFolder)
            .where(DocumentFolder.organization_id == str(organization_id))
            .where(DocumentFolder.slug == FOLDER_FACILITIES)
            .where(DocumentFolder.is_system.is_(True))
            .order_by(DocumentFolder.id)
            .limit(1)
        )
        document_folder: Optional[DocumentFolder] = result.scalar_one_or_none()
        return document_folder

    async def ensure_facility_folder(
        self, organization_id: UUID | str, facility_id: str, facility_display_name: str
    ) -> DocumentFolder:
        """
        Get or create a hierarchical folder structure for a facility
        under the 'Facility Files' system folder.

        Folder hierarchy (tiers per FAC-13 — "any" is FACILITY_ACCESS_PERMISSIONS,
        "sensitive" is FACILITY_SENSITIVE_PERMISSIONS):
          Facility Files/                           (any)
            └── Station 1 - Main St (display_name)/ (any)
                ├── Photos/                         (any)
                ├── Blueprints & Permits/           (sensitive)
                ├── Maintenance Records/            (any)
                ├── Inspection Reports/             (any)
                ├── Insurance & Leases/             (sensitive)
                ├── Capital Projects/               (sensitive)
                └── Facility Documents/             (sensitive)

        The whole get-or-create is a read-then-write with no uniqueness
        constraint behind it (Pitfall #27 shape): two requests that both see
        "no folder yet" would otherwise both insert a facility folder (and
        its sub-folders), and every later read would break with
        MultipleResultsFound. Locking the organization row for the duration
        serializes concurrent first-accesses across the org's facilities —
        cheap, since this only runs once per facility ever.

        The lock alone is not sufficient (Pitfall #27's second half): the
        caller (``GET /facilities/{id}/folders``) reads the ``Facility`` row
        before this method ever runs, which under this app's default
        REPEATABLE READ establishes the transaction's snapshot before the
        organization lock is acquired. A plain ``SELECT`` for
        ``facilities_root``/``facility_folder`` after that would still
        answer from that earlier snapshot and could report "no folder yet"
        even though a concurrent transaction already created and committed
        one while this one waited for the lock. Both existence checks below
        are therefore locking reads too, not just the organization row.

        FAC-42 (Codex): the organization lock above is genuinely needed only
        while something might still need creating -- every call after a
        facility's folder already exists (the overwhelming majority, since
        this only creates once per facility ever) does not touch a single
        new row, yet used to take an *exclusive* lock on the org's one
        ``Organization`` row regardless, unconditionally, before ever
        checking whether creation was needed. Per FAC-31, the caller
        (``_validate_shared_document_reference``) holds whatever this method
        returns/locks until its own reference insert commits -- so every
        facility document/photo upload in an organization was briefly
        serializing on that single row, even for completely unrelated
        facilities and documents, a real lock-wait risk under concurrent
        bulk uploads.

        Fixed with a fast/slow split: the fast path takes the same *folder*
        locking reads as before (still required -- see the paragraph above;
        this is not new locking, it is the pre-existing per-folder lock),
        without ever touching the organization row, and returns immediately
        if both already exist. Only when something is actually missing does
        this fall through to the slow path, which locks the organization row
        and re-checks both folders *again* under that lock (double-checked
        locking) before creating -- a concurrent transaction may have
        created what was missing while this one computed the fast path.
        That re-check is why the org lock's own safety property is
        unchanged: any two callers that could actually race on a *create*
        still serialize on it exactly as before; only callers who need
        nothing built at all now skip it entirely.

        FAC-43 (Codex, on top of FAC-42): the fast path above still called
        ``_lock_facilities_root`` -- an exclusive lock on the org's single
        "Facility Files" root row -- unconditionally, even though the fast
        path never writes to it. Two concurrent reference creations for two
        *different* facilities in the same organization therefore still
        serialized on that one shared row before either could reach its own,
        genuinely distinct, facility folder. The fast path now peeks at the
        root with a plain read (``_peek_facilities_root``) instead: that
        method's own docstring is the safety argument (a system folder can
        be neither moved nor deleted, so a stale peek can only under-report
        existence, never hand back a wrong id, and an under-report safely
        falls through to the slow path's locking re-check).

        FAC-45 (Codex, on top of FAC-43): the fast path's *per-facility*
        lock (immediately below) still called ``_lock_facility_folder`` --
        a locking (``FOR UPDATE``) lookup -- unconditionally too, even when
        nothing matches. When nothing matches, InnoDB takes a **gap lock**
        to guard the range instead of a record lock, and unlike a record
        lock, a gap lock is compatible with another transaction's gap lock
        on the same range. That opened a genuine deadlock, not just a
        contention window, the first time two requests raced to create the
        *same* brand-new facility's folder: both take a (mutually
        compatible) gap lock here on the fast path before either reaches
        the organization lock below; the first to reach it wins, re-locks
        (this same query, now a real INSERT target) and tries to insert --
        which needs an *insert-intention* lock that **does** conflict with
        the other transaction's still-held gap lock; that other transaction
        is itself blocked waiting for the organization lock the first one
        holds. Classic deadlock cycle, reliably reproduced live (five runs)
        with two real sessions racing to create the same never-before-seen
        facility's folder -- InnoDB kills one side outright
        (``OperationalError`` 1213), an unhandled 500 for one of two
        legitimate concurrent requests.

        Fixed the same way as FAC-43 fixed the root: peek first
        (``_peek_facility_folder``, no lock, so nothing here can ever take a
        gap lock before the organization mutex), and only take an actual
        lock (``_lock_folder_by_id``, a point lookup by the id the peek just
        found) once existence is confirmed. A stale "not found" here isn't
        the safety argument FAC-43's root peek relies on -- a facility
        folder genuinely can be deleted, unlike the root -- but it doesn't
        need to be: "not found" simply falls through to the slow path,
        exactly like every other missing-folder case already does, where
        the double-checked, organization-locked re-read is authoritative
        regardless of what this peek saw.
        """
        facility_id_str = str(facility_id)

        facilities_root = await self._peek_facilities_root(organization_id)
        if facilities_root is not None:
            peeked_folder = await self._peek_facility_folder(
                facilities_root.id, facility_id_str
            )
            if peeked_folder is not None:
                facility_folder = await self._lock_folder_by_id(peeked_folder.id)
                if facility_folder is not None:
                    return facility_folder

        org = await self.db.scalar(
            select(Organization)
            .where(Organization.id == str(organization_id))
            .with_for_update()
        )
        if org is None:
            raise ValueError("Organization not found")

        # Re-check under the org lock -- a concurrent transaction may have
        # created either row between the fast-path check above and here.
        facilities_root = await self._lock_facilities_root(organization_id)

        if not facilities_root:
            facilities_root = DocumentFolder(
                organization_id=organization_id,
                **system_folder_fields(FOLDER_FACILITIES),
            )
            self.db.add(facilities_root)
            await self.db.flush()
            await self.db.refresh(facilities_root)

        facility_folder = await self._lock_facility_folder(
            facilities_root.id, facility_id_str
        )

        if not facility_folder:
            facility_folder = DocumentFolder(
                organization_id=organization_id,
                parent_id=facilities_root.id,
                name=facility_display_name,
                slug=f"facility-{facility_id_str}",
                icon="building",
                color="text-indigo-400",
                visibility=FolderVisibility.ORGANIZATION,
                # Any facilities access (FAC-13): the operational sub-folders
                # below must be reachable at baseline facilities.view, and an
                # ancestor's gate is ANDed into every child's. Nothing is filed
                # directly in this folder — photos go to Photos, documents to
                # the restricted Facility Documents folder.
                required_permissions=list(FACILITY_ACCESS_PERMISSIONS),
                is_system=False,
            )
            self.db.add(facility_folder)
            await self.db.flush()
            await self.db.refresh(facility_folder)
            logger.info("Created facility folder for facility {}", facility_id_str)

            # Create standard sub-folders
            for sub_def in FACILITY_SUB_FOLDERS:
                self.db.add(
                    self._new_facility_sub_folder(
                        organization_id, facility_folder, str(sub_def["slug"])
                    )
                )

            await self.db.flush()
            logger.info(
                "Created {} sub-folders for facility folder {}",
                len(FACILITY_SUB_FOLDERS),
                facility_id_str,
            )

        return facility_folder

    @staticmethod
    def _new_facility_sub_folder(
        organization_id: UUID | str, facility_folder: DocumentFolder, sub_slug: str
    ) -> DocumentFolder:
        """An unsaved standard sub-folder of *facility_folder*, on its tier.

        The tier comes from FACILITY_SUB_FOLDERS (FAC-13): migration
        a9c4e7b2f631 stamped every facility folder sensitive, and the FAC-13
        migration restamped the operational ones; this is the creation-side
        half of the same rule.
        """
        definition = facility_sub_folder_definition(sub_slug)
        return DocumentFolder(
            organization_id=organization_id,
            parent_id=facility_folder.id,
            name=definition["name"],
            slug=f"{facility_folder.slug}-{sub_slug}",
            description=definition["description"],
            icon=definition["icon"],
            color=definition["color"],
            sort_order=definition["sort_order"],
            visibility=FolderVisibility.ORGANIZATION,
            required_permissions=facility_sub_folder_permissions(sub_slug),
            is_system=False,
        )

    async def ensure_facility_sub_folder(
        self, organization_id: UUID, facility_folder: DocumentFolder, sub_slug: str
    ) -> DocumentFolder:
        """Get or create one standard sub-folder, locked, under a facility.

        The caller must already hold the facility folder's row lock — which
        ``ensure_facility_folder`` returns holding — so every creator of a
        sub-folder is serialized on that parent first, and the locking lookup
        below cannot meet a concurrent creator's gap lock (the FAC-45 shape).
        Facilities created before a sub-folder joined FACILITY_SUB_FOLDERS
        (Facility Documents, FAC-13), or whose sub-folder someone deleted,
        get it here on first use.
        """
        result = await self.db.execute(
            select(DocumentFolder)
            .where(DocumentFolder.parent_id == facility_folder.id)
            .where(DocumentFolder.slug == f"{facility_folder.slug}-{sub_slug}")
            .order_by(DocumentFolder.id)
            .limit(1)
            .with_for_update()
        )
        sub_folder: Optional[DocumentFolder] = result.scalar_one_or_none()
        if sub_folder is None:
            sub_folder = self._new_facility_sub_folder(
                organization_id, facility_folder, sub_slug
            )
            self.db.add(sub_folder)
            await self.db.flush()
        return sub_folder

    async def get_facility_sub_folders(
        self, organization_id: UUID | str, facility_id: str, current_user: User
    ) -> List[DocumentFolder]:
        """
        Get the sub-folders for a specific facility.
        Returns an empty list if the facility folder doesn't exist.

        Uses ``limit(1)`` rather than ``scalar_one_or_none()`` on both lookups
        so a pre-existing duplicate row (from a race predating the lock in
        ``ensure_facility_folder``) degrades to picking one deterministically
        instead of a persistent 500 on every read.
        """
        result = await self.db.execute(
            select(DocumentFolder)
            .where(DocumentFolder.organization_id == str(organization_id))
            .where(DocumentFolder.slug == FOLDER_FACILITIES)
            .where(DocumentFolder.is_system.is_(True))
            .order_by(DocumentFolder.id)
            .limit(1)
        )
        facilities_root = result.scalar_one_or_none()
        if not facilities_root:
            return []

        facility_id_str = str(facility_id)
        result = await self.db.execute(
            select(DocumentFolder)
            .where(DocumentFolder.parent_id == facilities_root.id)
            .where(DocumentFolder.slug == f"facility-{facility_id_str}")
            .order_by(DocumentFolder.id)
            .limit(1)
        )
        facility_folder = result.scalar_one_or_none()
        if not facility_folder:
            return []

        result = await self.db.execute(
            select(DocumentFolder)
            .where(DocumentFolder.parent_id == facility_folder.id)
            .order_by(DocumentFolder.sort_order, DocumentFolder.name)
        )
        sub_folders = list(result.scalars().all())
        sub_folders = [
            folder
            for folder in sub_folders
            if await self.can_access_folder(folder, organization_id, current_user)
        ]

        for folder in sub_folders:
            count_result = await self.db.execute(
                select(func.count(Document.id))
                .where(Document.folder_id == folder.id)
                .where(Document.status == DocumentStatus.ACTIVE)
            )
            folder.document_count = count_result.scalar() or 0

        return sub_folders

    # ============================================
    # Per-Event Folder Management
    # ============================================

    async def _peek_events_root(
        self, organization_id: UUID | str
    ) -> Optional[DocumentFolder]:
        """Non-locking read for the org's 'Event Attachments' system folder.

        Safe as a plain read for the same reason as ``_peek_facilities_root``
        (a system folder can be neither moved nor deleted, so once visible it
        stays visible at the same id forever) -- see that method's docstring.
        """
        result = await self.db.execute(
            select(DocumentFolder)
            .where(DocumentFolder.organization_id == str(organization_id))
            .where(DocumentFolder.slug == FOLDER_EVENTS)
            .where(DocumentFolder.is_system.is_(True))
            .order_by(DocumentFolder.id)
            .limit(1)
        )
        document_folder: Optional[DocumentFolder] = result.scalar_one_or_none()
        return document_folder

    FINANCE_ROOT_SLUG = "finance"
    FINANCE_RECEIPTS_SLUG = "finance-receipts"

    async def _finance_receipts_folder(
        self, organization_id: UUID | str, *, lock: bool
    ) -> Optional[DocumentFolder]:
        root = aliased(DocumentFolder)
        query = (
            select(DocumentFolder)
            .join(root, DocumentFolder.parent_id == root.id)
            .where(DocumentFolder.organization_id == str(organization_id))
            .where(DocumentFolder.slug == self.FINANCE_RECEIPTS_SLUG)
            .where(root.slug == self.FINANCE_ROOT_SLUG)
            .where(root.is_system.is_(True))
            .order_by(DocumentFolder.id)
            .limit(1)
        )
        if lock:
            query = query.with_for_update()
        return (await self.db.execute(query)).scalar_one_or_none()

    async def ensure_finance_receipts_folder(
        self, organization_id: UUID | str
    ) -> DocumentFolder:
        """Get or create Finance > Receipts.

        Finance/          (system, finance.view / .manage / .approve)
          └── Receipts/   (inherits the Finance gate)

        Same read-then-write shape as ``ensure_event_folder``: no uniqueness
        constraint backs either slug, so creation happens under the
        organization row lock and re-checks there (Pitfall #27).
        """
        folder = await self._finance_receipts_folder(organization_id, lock=False)
        if folder is not None:
            return folder

        org = await self.db.scalar(
            select(Organization)
            .where(Organization.id == str(organization_id))
            .with_for_update()
        )
        if org is None:
            raise ValueError("Organization not found")

        folder = await self._finance_receipts_folder(organization_id, lock=True)
        if folder is not None:
            return folder

        root = (
            await self.db.execute(
                select(DocumentFolder)
                .where(DocumentFolder.organization_id == str(organization_id))
                .where(DocumentFolder.slug == self.FINANCE_ROOT_SLUG)
                .where(DocumentFolder.is_system.is_(True))
                .order_by(DocumentFolder.id)
                .limit(1)
                .with_for_update()
            )
        ).scalar_one_or_none()
        if root is None:
            root = DocumentFolder(
                organization_id=organization_id,
                **system_folder_fields(self.FINANCE_ROOT_SLUG),
            )
            self.db.add(root)
            await self.db.flush()

        folder = DocumentFolder(
            organization_id=organization_id,
            parent_id=root.id,
            name="Receipts",
            slug=self.FINANCE_RECEIPTS_SLUG,
            description="Receipts uploaded to purchase requests and expense reports",
            icon="receipt",
            color="text-lime-400",
            visibility=FolderVisibility.ORGANIZATION,
            is_system=False,
        )
        self.db.add(folder)
        await self.db.flush()
        return folder

    async def lock_finance_receipts_folder(
        self, organization_id: UUID | str
    ) -> DocumentFolder:
        """Finance > Receipts, share-locked, for a receipt about to be filed.

        Called before the purchase request or expense report is locked: the
        folder is level 1 of the canonical lock order (top of this module)
        and the finance record level 3. Filing the receipt would otherwise
        take the folder's lock last, through the new document's foreign key,
        while already holding the record. Shared, so two uploads do not wait
        on each other; a delete of the folder does.
        """
        folder = await self.ensure_finance_receipts_folder(organization_id)
        await self.db.execute(
            select(DocumentFolder.id)
            .where(DocumentFolder.id == folder.id)
            .with_for_update(read=True)
        )
        return folder

    HISTORY_ROOT_SLUG = "history"

    async def _history_root(
        self, organization_id: UUID | str, *, lock: bool
    ) -> Optional[DocumentFolder]:
        query = (
            select(DocumentFolder)
            .where(DocumentFolder.organization_id == str(organization_id))
            .where(DocumentFolder.slug == self.HISTORY_ROOT_SLUG)
            .where(DocumentFolder.is_system.is_(True))
            .where(DocumentFolder.parent_id.is_(None))
            .order_by(DocumentFolder.id)
            .limit(1)
        )
        if lock:
            query = query.with_for_update()
        return (await self.db.execute(query)).scalar_one_or_none()

    async def ensure_history_folder(
        self, organization_id: UUID | str
    ) -> DocumentFolder:
        """The History root, created if missing, share-locked for a filing.

        History/   (system, history.manage only — the originals of the
                    archive's documents; HISTORY_FOLDER_PERMISSIONS)

        Same read-then-write shape as ``ensure_finance_receipts_folder``: no
        uniqueness constraint backs the slug, so creation happens under the
        organization row lock and re-checks there (Pitfall #27). The share
        lock afterwards is level 1 of the canonical lock order, taken before
        the document row the caller is about to insert.
        """
        folder = await self._history_root(organization_id, lock=False)
        if folder is None:
            org = await self.db.scalar(
                select(Organization)
                .where(Organization.id == str(organization_id))
                .with_for_update()
            )
            if org is None:
                raise ValueError("Organization not found")
            folder = await self._history_root(organization_id, lock=True)
            if folder is None:
                folder = DocumentFolder(
                    organization_id=organization_id,
                    **system_folder_fields(self.HISTORY_ROOT_SLUG),
                )
                self.db.add(folder)
                await self.db.flush()
        await self.db.execute(
            select(DocumentFolder.id)
            .where(DocumentFolder.id == folder.id)
            .with_for_update(read=True)
        )
        return folder

    FORM_UPLOADS_ROOT_SLUG = "form-uploads"
    SENSITIVE_FORM_UPLOADS_SLUG = "sensitive-answers"

    async def _form_uploads_folder(
        self, organization_id: UUID | str, parent_id: Optional[str], *, lock: bool
    ) -> Optional[DocumentFolder]:
        """The Form Uploads root, or with *parent_id* its sensitive sub-folder."""
        query = (
            select(DocumentFolder)
            .where(DocumentFolder.organization_id == str(organization_id))
            .where(DocumentFolder.is_system.is_(True))
            .order_by(DocumentFolder.id)
            .limit(1)
        )
        if parent_id is None:
            query = query.where(
                DocumentFolder.slug == self.FORM_UPLOADS_ROOT_SLUG,
                DocumentFolder.parent_id.is_(None),
            )
        else:
            query = query.where(
                DocumentFolder.slug == self.SENSITIVE_FORM_UPLOADS_SLUG,
                DocumentFolder.parent_id == parent_id,
            )
        if lock:
            query = query.with_for_update()
        return (await self.db.execute(query)).scalar_one_or_none()

    async def ensure_form_uploads_folder(
        self, organization_id: UUID | str, *, sensitive: bool
    ) -> DocumentFolder:
        """The folder a form answer's file is filed in, created if missing.

        Form Uploads/            (system, forms.manage)
          └── Sensitive Answers/ (system, also sensitive_answers.view)

        Same read-then-write shape as ``ensure_history_folder``: creation
        happens under the organization row lock and re-checks there.
        """

        async def find(*, lock: bool) -> Optional[DocumentFolder]:
            root = await self._form_uploads_folder(organization_id, None, lock=lock)
            if root is None or not sensitive:
                return root
            return await self._form_uploads_folder(
                organization_id, str(root.id), lock=lock
            )

        folder = await find(lock=False)
        if folder is not None:
            return folder
        org = await self.db.scalar(
            select(Organization)
            .where(Organization.id == str(organization_id))
            .with_for_update()
        )
        if org is None:
            raise ValueError("Organization not found")
        root = await self._form_uploads_folder(organization_id, None, lock=True)
        if root is None:
            root = DocumentFolder(
                organization_id=str(organization_id),
                **system_folder_fields(self.FORM_UPLOADS_ROOT_SLUG),
            )
            self.db.add(root)
            await self.db.flush()
        if not sensitive:
            return root
        folder = await self._form_uploads_folder(
            organization_id, str(root.id), lock=True
        )
        if folder is None:
            folder = DocumentFolder(
                organization_id=str(organization_id),
                parent_id=root.id,
                name="Sensitive Answers",
                slug=self.SENSITIVE_FORM_UPLOADS_SLUG,
                description="Files sent with answers to sensitive questions",
                icon="lock",
                color="text-teal-400",
                visibility=FolderVisibility.ORGANIZATION,
                required_permissions=list(SENSITIVE_FORM_UPLOADS_FOLDER_PERMISSIONS),
                is_system=True,
            )
            self.db.add(folder)
            await self.db.flush()
        return folder

    async def is_in_history_tree(
        self, folder: DocumentFolder, organization_id: UUID | str
    ) -> bool:
        """Whether *folder* is the History root or anywhere beneath it.

        Files there are filed through History, which strips and catalogues
        them; the Documents upload refuses them so nothing sits in the
        archive's folder uncatalogued.
        """
        current: Optional[DocumentFolder] = folder
        seen: Set[str] = set()
        while current is not None and str(current.id) not in seen:
            seen.add(str(current.id))
            if (
                current.parent_id is None
                and current.is_system
                and current.slug == self.HISTORY_ROOT_SLUG
            ):
                return True
            if current.parent_id is None:
                return False
            current = await self.get_folder_by_id(current.parent_id, organization_id)
        return False

    async def _lock_events_root(
        self, organization_id: UUID | str
    ) -> Optional[DocumentFolder]:
        """Locking read for the org's 'Event Attachments' system folder.

        Standalone so ``ensure_event_folder``'s slow path can call it
        without duplicating the query -- same rationale as
        ``_lock_facilities_root``.
        """
        result = await self.db.execute(
            select(DocumentFolder)
            .where(DocumentFolder.organization_id == str(organization_id))
            .where(DocumentFolder.slug == FOLDER_EVENTS)
            .where(DocumentFolder.is_system.is_(True))
            .order_by(DocumentFolder.id)
            .limit(1)
            .with_for_update()
        )
        document_folder: Optional[DocumentFolder] = result.scalar_one_or_none()
        return document_folder

    async def _peek_event_folder(
        self, events_root_id: str, event_id_str: str
    ) -> Optional[DocumentFolder]:
        """Non-locking existence check for one event's own folder.

        Used only by ``ensure_event_folder``'s fast path, paired with
        ``_lock_folder_by_id`` -- same FAC-45 gap-lock-avoidance rationale as
        ``_peek_facility_folder``: a stale "not found" here always falls
        through to the slow path's own locking, double-checked re-read.
        """
        result = await self.db.execute(
            select(DocumentFolder)
            .where(DocumentFolder.parent_id == events_root_id)
            .where(DocumentFolder.slug == f"event-{event_id_str}")
            .order_by(DocumentFolder.id)
            .limit(1)
        )
        document_folder: Optional[DocumentFolder] = result.scalar_one_or_none()
        return document_folder

    async def _lock_event_folder(
        self, events_root_id: str, event_id_str: str
    ) -> Optional[DocumentFolder]:
        """Locking read for one event's own folder, under the root above.

        Used by ``ensure_event_folder``'s slow path only -- the fast path's
        own existence check goes through ``_peek_event_folder`` /
        ``_lock_folder_by_id`` instead, for the same gap-lock reason
        documented on ``_lock_facility_folder``.
        """
        result = await self.db.execute(
            select(DocumentFolder)
            .where(DocumentFolder.parent_id == events_root_id)
            .where(DocumentFolder.slug == f"event-{event_id_str}")
            .order_by(DocumentFolder.id)
            .limit(1)
            .with_for_update()
        )
        document_folder: Optional[DocumentFolder] = result.scalar_one_or_none()
        return document_folder

    async def ensure_event_folder(
        self, organization_id: UUID | str, event_id: str, event_title: str
    ) -> DocumentFolder:
        """
        Get or create a folder for an event under the 'Event Attachments'
        system folder. Events get a single folder (no sub-folders) since
        their attachments are simpler.

        Folder hierarchy:
          Event Attachments/                  (system, visibility=organization)
            └── Monthly Meeting - Feb 2026/   (per-event folder)

        Get-or-create with no uniqueness constraint behind it (Pitfall #27
        shape), hardened the same way as ``ensure_facility_folder``
        (FAC-42/43/45): a peek-then-lock fast path that never touches the
        organization row when nothing needs creating, falling through to an
        organization-locked, double-checked slow path when it does. Also
        needed to serialize against ``DocumentService.
        initialize_system_folders`` (Codex review, PR #2411): that method's
        reconciliation can create this same "events" root under the
        organization lock when it's one of the folders missing, and an
        unlocked on-demand creator here could otherwise race it into a
        duplicate root with no uniqueness constraint to catch it.
        """
        event_id_str = str(event_id)

        events_root = await self._peek_events_root(organization_id)
        if events_root is not None:
            peeked_folder = await self._peek_event_folder(events_root.id, event_id_str)
            if peeked_folder is not None:
                event_folder = await self._lock_folder_by_id(peeked_folder.id)
                # Codex review, PR #2411: _lock_folder_by_id matches only the
                # primary key, not (parent_id, slug) -- if a documents.manage
                # holder reparents this folder between the peek above and
                # this lock, the locked row is still returned as-is. Re-check
                # the predicate so a folder that no longer sits under this
                # events root falls through to the slow path's own locked
                # re-fetch instead of being handed back.
                if (
                    event_folder is not None
                    and event_folder.parent_id == events_root.id
                    and event_folder.slug == f"event-{event_id_str}"
                ):
                    return event_folder

        org = await self.db.scalar(
            select(Organization)
            .where(Organization.id == str(organization_id))
            .with_for_update()
        )
        if org is None:
            raise ValueError("Organization not found")

        # Re-check under the org lock -- a concurrent transaction may have
        # created either row between the fast-path check above and here.
        events_root = await self._lock_events_root(organization_id)

        if not events_root:
            events_root = DocumentFolder(
                organization_id=organization_id,
                **system_folder_fields(FOLDER_EVENTS),
            )
            self.db.add(events_root)
            await self.db.flush()
            await self.db.refresh(events_root)

        event_folder = await self._lock_event_folder(events_root.id, event_id_str)

        if not event_folder:
            event_folder = DocumentFolder(
                organization_id=organization_id,
                parent_id=events_root.id,
                name=event_title,
                slug=f"event-{event_id_str}",
                icon="calendar",
                color="text-rose-400",
                visibility=FolderVisibility.ORGANIZATION,
                is_system=False,
            )
            self.db.add(event_folder)
            await self.db.flush()
            await self.db.refresh(event_folder)
            logger.info("Created event folder for event {}", event_id_str)

        return event_folder

    # ============================================
    # Summary & Reporting
    # ============================================

    async def get_summary(
        self, organization_id: UUID | str, current_user: User
    ) -> Dict[str, Any]:
        """Get statistics for the folders and active documents a caller can browse."""
        accessible_ids = await self.accessible_folder_ids(organization_id, current_user)
        access_predicate = self._document_access_predicate(
            accessible_ids, self.reads_unfiled_documents(current_user)
        )
        # The department's month, bounded at its local midnight.
        tz = await resolve_scheduling_timezone(self.db, organization_id)
        month_start = local_day_start_utc(today_in(tz).replace(day=1), tz)

        document_aggregates = select(
            func.count(Document.id),
            func.coalesce(func.sum(Document.download_size), 0),
            func.coalesce(
                func.sum(case((Document.created_at >= month_start, 1), else_=0)), 0
            ),
        ).where(
            Document.organization_id == str(organization_id),
            Document.status == DocumentStatus.ACTIVE,
        )
        if access_predicate is not None:
            document_aggregates = document_aggregates.where(access_predicate)
        aggregate_result = await self.db.execute(document_aggregates)
        total_documents, total_size, documents_this_month = aggregate_result.one()

        accessible_folders = select(DocumentFolder.id).where(
            DocumentFolder.organization_id == str(organization_id)
        )
        if accessible_ids is not None:
            accessible_folders = accessible_folders.where(
                DocumentFolder.id.in_(accessible_ids)
            )
        folder_result = await self.db.execute(
            select(func.count()).select_from(accessible_folders.subquery())
        )
        total_folders = folder_result.scalar_one()

        return {
            "total_documents": total_documents or 0,
            "total_folders": total_folders,
            "total_size_bytes": total_size or 0,
            "documents_this_month": documents_this_month or 0,
        }
