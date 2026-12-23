"""
Legal Document Service

Business logic behind Governance -> Legal Documents: proposing alternative
wording for the public /privacy and /terms pages, and publishing it.

Publishing writes the body into ``Organization.settings["legal"]`` because that
is what the anonymous public endpoint reads. Keeping one source for the live
text (rather than having the public page consult this table) means an
unauthenticated request still needs no join, no org resolution, and no new
failure mode on the one page a visitor can always reach.
"""

import copy
from datetime import datetime, timezone
from typing import Optional

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.legal import (
    LegalDocumentRevision,
    LegalDocumentType,
    LegalRevisionStatus,
)
from app.models.user import Organization, User
from app.utils.model_updates import apply_updates

# settings["legal"] keys, per document type. The public endpoint reads these
# exact keys; changing one here without changing app/api/public/legal.py
# publishes into a key nothing serves.
SETTINGS_KEY = {
    LegalDocumentType.PRIVACY_POLICY: "privacy_policy",
    LegalDocumentType.TERMS_OF_SERVICE: "terms_of_service",
}

# Effective date, per document type — deliberately *not* one shared key.
# Privacy and terms are independent documents with independent revision
# histories; a single "last_updated" (the original shape) let publishing one
# silently misdate the other, or inherit its date when published without one
# of its own. Legacy installs that only ever published one document under the
# old shared key are still read via the ``last_updated`` fallback below.
EFFECTIVE_DATE_KEY = {
    LegalDocumentType.PRIVACY_POLICY: "privacy_policy_effective_date",
    LegalDocumentType.TERMS_OF_SERVICE: "terms_of_service_effective_date",
}
LEGACY_SHARED_DATE_KEY = "last_updated"

# Owner decision DOC-8 (2026-10-12): at most this many open drafts per member
# per document type. "Open" means status DRAFT — the only state in which a
# proposal is still pending. Publishing moves it to PUBLISHED (later ARCHIVED)
# and withdrawing deletes the row, so either frees a slot; nothing else takes a
# member's draft out of DRAFT.
MAX_OPEN_DRAFTS_PER_MEMBER = 10

# How the refusal names a document type to the member.
DOCUMENT_LABEL = {
    LegalDocumentType.PRIVACY_POLICY: "the privacy policy",
    LegalDocumentType.TERMS_OF_SERVICE: "the terms of service",
}

# The change note stored on a revert row. change_note is NOT NULL, and the
# history renders it like any other entry's reason.
REVERT_NOTE = "Restored the built-in text."

PUBLIC_PATH = {
    LegalDocumentType.PRIVACY_POLICY: "/privacy",
    LegalDocumentType.TERMS_OF_SERVICE: "/terms",
}


def effective_date_for(legal: dict, document_type: LegalDocumentType) -> Optional[str]:
    """The effective date to display for one document's live text.

    Reads the per-type key first, falling back to the legacy shared key so an
    install that published under the old shared-date shape (pre-fix) doesn't
    lose its displayed date the moment this deploys — it will simply keep
    reading the old value until the document is republished with its own.

    The fallback is keyed on *presence*, not truthiness (Codex round-2 on
    #1826): ``_write_settings`` writes the per-type key on every publish under
    the new scheme, even one with no effective date, specifically so a
    genuinely-absent key means "never republished since the migration" and an
    explicit ``None`` means "republished, and the admin cleared the date."
    Falling back whenever the value was merely falsy conflated those two
    cases and resurrected a stale legacy date onto text an admin had just
    published with the date box left empty.
    """
    date_key = EFFECTIVE_DATE_KEY[document_type]
    if date_key in legal:
        return legal.get(date_key) or None
    return legal.get(LEGACY_SHARED_DATE_KEY)


class LegalDocumentService:
    """Draft/publish workflow for the department's public legal pages."""

    def __init__(self, db: AsyncSession):
        self.db = db

    # ── Reads ────────────────────────────────────────────────────────────

    async def get_revision(
        self, revision_id: str, organization_id: str, *, for_update: bool = False
    ) -> LegalDocumentRevision:
        """Fetch one revision, scoped to the caller's organization.

        Org-scoped on purpose even though every caller already passed a
        permission check: a permission is held *within* an organization and says
        nothing about which org a path id belongs to (pitfall #14b).

        ``for_update`` locks the row and re-reads it, for a caller about to act
        on its status: the endpoint has already loaded the revision, so without
        ``populate_existing`` the status checked would be the one it had then,
        and an edit could land on text published a moment earlier.
        """
        query = select(LegalDocumentRevision).where(
            LegalDocumentRevision.id == revision_id,
            LegalDocumentRevision.organization_id == organization_id,
        )
        if for_update:
            query = query.with_for_update().execution_options(populate_existing=True)
        result = await self.db.execute(query)
        revision: LegalDocumentRevision | None = result.scalar_one_or_none()
        if revision is None:
            raise ValueError("Revision not found")
        return revision

    async def list_revisions_page(
        self,
        organization_id: str,
        document_type: LegalDocumentType,
        drafts: bool,
        offset: int,
        limit: int,
    ) -> tuple[list[LegalDocumentRevision], int]:
        """One page of a document's drafts, or of its published history.

        Paged (owner decision DOC-8): every revision carries a full document
        body, and nothing caps how many drafts a department
        accumulates, so returning them all made every load of the screen cost
        more than the last. Newest first, with ``id`` breaking ties so an
        offset never skips or repeats a row whose timestamp it shares.

        Drafts are ordered by when they were proposed; history by when each
        entry went live (``published_at``). The history is a timeline of what
        members saw, and a revision drafted before a revert but published
        after it went live after it — ordering by ``created_at`` would put the
        revert row above the text that replaced it.
        """
        status_filter = (
            LegalDocumentRevision.status == LegalRevisionStatus.DRAFT
            if drafts
            else LegalDocumentRevision.status != LegalRevisionStatus.DRAFT
        )
        scope = (
            LegalDocumentRevision.organization_id == organization_id,
            LegalDocumentRevision.document_type == document_type,
            status_filter,
        )
        total = (
            await self.db.execute(
                select(func.count(LegalDocumentRevision.id)).where(*scope)
            )
        ).scalar_one()
        newest = (
            LegalDocumentRevision.created_at
            if drafts
            else func.coalesce(
                LegalDocumentRevision.published_at, LegalDocumentRevision.created_at
            )
        )
        result = await self.db.execute(
            select(LegalDocumentRevision)
            .where(*scope)
            .order_by(newest.desc(), LegalDocumentRevision.id.desc())
            .offset(offset)
            .limit(limit)
        )
        return list(result.scalars().all()), int(total)

    async def get_published_revision(
        self, organization_id: str, document_type: LegalDocumentType
    ) -> Optional[LegalDocumentRevision]:
        """The revision currently live for one document, if it came from here."""
        result = await self.db.execute(
            select(LegalDocumentRevision)
            .where(
                LegalDocumentRevision.organization_id == organization_id,
                LegalDocumentRevision.document_type == document_type,
                LegalDocumentRevision.status == LegalRevisionStatus.PUBLISHED,
            )
            .order_by(LegalDocumentRevision.published_at.desc())
            .limit(1)
        )
        revision: Optional[LegalDocumentRevision] = result.scalar_one_or_none()
        return revision

    async def get_user_names(self, user_ids: set[str]) -> dict[str, str]:
        """Map user id -> display name for revision attribution."""
        ids = {uid for uid in user_ids if uid}
        if not ids:
            return {}
        result = await self.db.execute(select(User).where(User.id.in_(ids)))
        return {
            str(user.id): (user.full_name or user.username) for user in result.scalars()
        }

    async def get_organization(self, organization_id: str) -> Optional[Organization]:
        result = await self.db.execute(
            select(Organization).where(Organization.id == organization_id)
        )
        organization: Optional[Organization] = result.scalar_one_or_none()
        return organization

    async def _get_organization_for_update(
        self, organization_id: str
    ) -> Optional[Organization]:
        """Lock the organization row for the duration of a publish/revert.

        Two concurrent publishes of the same document type both read the
        current published revision, archive it, and mark their own row
        published — same shape as CLAUDE.md pitfall #27 (a read-then-write
        decision needs the row locked). ``settings`` lives on the
        organization, and it is the only row that exists before a first
        publish, so it is the parent lock rather than the revision row.
        """
        result = await self.db.execute(
            select(Organization)
            .where(Organization.id == organization_id)
            .with_for_update()
        )
        organization: Optional[Organization] = result.scalar_one_or_none()
        return organization

    # ── Drafting ─────────────────────────────────────────────────────────

    async def create_draft(
        self,
        organization_id: str,
        created_by: Optional[str],
        document_type: LegalDocumentType,
        body: str,
        change_note: str,
        effective_date: Optional[str] = None,
    ) -> LegalDocumentRevision:
        """Save a proposal as a draft, within the per-member open-draft cap.

        ``created_by`` is ``None`` only for an internal caller with no member
        behind it; the endpoint always passes the caller. Such a draft has no
        member to count against, so the cap does not apply to it.
        """
        if created_by is not None:
            await self._assert_under_draft_cap(
                organization_id, created_by, document_type
            )
        revision = LegalDocumentRevision(
            organization_id=organization_id,
            document_type=document_type,
            status=LegalRevisionStatus.DRAFT,
            body=body,
            change_note=change_note,
            effective_date=effective_date,
            created_by=created_by,
        )
        self.db.add(revision)
        await self.db.flush()
        return revision

    async def _assert_under_draft_cap(
        self,
        organization_id: str,
        created_by: str,
        document_type: LegalDocumentType,
    ) -> None:
        """Refuse a new draft once the member has the maximum open (DOC-8).

        A count followed by an insert, so it needs both halves of pitfall #27.

        The parent lock is the proposer's own ``users`` row: the narrowest
        existing row that every request by this member for this document type
        shares. The organization row would serialize them too, but publish and
        revert already lock it, so it would queue every member's proposal
        behind every other member's and behind publishing. The user row also
        serializes one member's proposals across both document types, which
        costs nothing — a member does not propose in parallel at volume. The
        organization filter keeps the lookup tenant-scoped (pitfall #14).

        The count is itself a locking read: under REPEATABLE READ a plain
        SELECT answers from the snapshot taken at this transaction's first
        read, which predates the lock, so a request that waited on the lock
        would still count the tally from before the one ahead of it committed.
        """
        proposer = (
            await self.db.execute(
                select(User.id)
                .where(
                    User.id == created_by,
                    User.organization_id == organization_id,
                )
                .with_for_update()
            )
        ).scalar_one_or_none()
        if proposer is None:
            raise ValueError("Member not found")

        open_drafts = (
            await self.db.execute(
                select(func.count(LegalDocumentRevision.id))
                .where(
                    LegalDocumentRevision.organization_id == organization_id,
                    LegalDocumentRevision.document_type == document_type,
                    LegalDocumentRevision.created_by == created_by,
                    LegalDocumentRevision.status == LegalRevisionStatus.DRAFT,
                )
                .with_for_update()
            )
        ).scalar_one()
        if open_drafts >= MAX_OPEN_DRAFTS_PER_MEMBER:
            raise ValueError(
                f"You already have {MAX_OPEN_DRAFTS_PER_MEMBER} open proposals "
                f"for {DOCUMENT_LABEL[document_type]}. Publish or withdraw one "
                f"first."
            )

    async def update_draft(
        self,
        revision_id: str,
        organization_id: str,
        updates: dict,
        edited_by: Optional[str] = None,
    ) -> LegalDocumentRevision:
        """Edit a draft, naming the editor when it is not the proposer.

        ``edited_by`` is the member making the edit. When that is someone other
        than the proposer, the revision records them and the time (owner
        decision W54-4) — the card keeps "Sam proposed this" and adds who
        changed the wording since. ``None`` is an internal caller with no
        member behind it and attributes nothing.
        """
        revision = await self.get_revision(
            revision_id, organization_id, for_update=True
        )
        if revision.status != LegalRevisionStatus.DRAFT:
            # Editing a published revision in place would rewrite what the
            # department is on record as having published on a date.
            raise ValueError("Only drafts can be edited")
        # apply_updates rather than a `if value is not None` loop: the payload
        # is dumped with exclude_unset, so a None that reaches here is the
        # drafter clearing the effective date, not an absent field. Skipping it
        # would acknowledge the clear with a 200 and leave the old date on the
        # revision (pitfall #1). A null against body/change_note — both NOT
        # NULL — raises ValueError, which the endpoint turns into a 400.
        apply_updates(
            revision,
            updates,
            skip={
                "id",
                "organization_id",
                "document_type",
                "status",
                "reverts_to_default",
                "edited_by",
                "edited_at",
            },
        )
        if edited_by is not None and str(edited_by) != str(revision.created_by or ""):
            revision.edited_by = edited_by
            revision.edited_at = datetime.now(timezone.utc)
        await self.db.flush()
        return revision

    async def delete_draft(self, revision_id: str, organization_id: str) -> None:
        revision = await self.get_revision(
            revision_id, organization_id, for_update=True
        )
        if revision.status != LegalRevisionStatus.DRAFT:
            raise ValueError("Only drafts can be deleted")
        await self.db.delete(revision)
        await self.db.flush()

    # ── Publishing ───────────────────────────────────────────────────────

    async def publish(
        self, revision_id: str, organization_id: str, published_by: str
    ) -> LegalDocumentRevision:
        """Make a draft the live text on its public page."""
        # The organization first, so the status below is the one left by any
        # publish this request waited for: two people publishing the same draft
        # at once would otherwise both pass the check, and the second would
        # re-date the first.
        organization = await self._get_organization_for_update(organization_id)
        if organization is None:
            raise ValueError("Organization not found")

        revision = await self.get_revision(
            revision_id, organization_id, for_update=True
        )
        if revision.status == LegalRevisionStatus.PUBLISHED:
            raise ValueError("This revision is already published")
        if revision.status != LegalRevisionStatus.DRAFT:
            raise ValueError("Only drafts can be published")

        await self._archive_published(organization_id, revision.document_type)

        revision.status = LegalRevisionStatus.PUBLISHED
        revision.published_by = published_by
        revision.published_at = datetime.now(timezone.utc)

        self._write_settings(
            organization,
            revision.document_type,
            body=revision.body,
            effective_date=revision.effective_date,
        )
        await self.db.flush()
        return revision

    async def revert_to_default(
        self,
        organization_id: str,
        document_type: LegalDocumentType,
        reverted_by: Optional[str] = None,
    ) -> Optional[LegalDocumentRevision]:
        """Drop the department's custom text so the built-in default shows.

        Records the revert as a history row (owner decision W54-3) naming who
        restored the built-in text and when, so the published history can say
        what members saw after it. Returns that row, or ``None`` when the
        built-in text was already live — a revert that changed nothing is not
        an event in what members saw, and recording it would put a phantom
        entry in the timeline.
        """
        organization = await self._get_organization_for_update(organization_id)
        if organization is None:
            raise ValueError("Organization not found")
        settings = (
            organization.settings if isinstance(organization.settings, dict) else {}
        )
        legal = settings.get("legal")
        live = (
            legal.get(SETTINGS_KEY[document_type]) if isinstance(legal, dict) else None
        )
        had_custom_text = isinstance(live, str) and bool(live.strip())

        archived = await self._archive_published(organization_id, document_type)
        self._write_settings(
            organization, document_type, body=None, effective_date=None
        )

        revert: Optional[LegalDocumentRevision] = None
        if had_custom_text or archived:
            # Born ARCHIVED: it is a history entry, never a draft (which could
            # be edited or published) and never PUBLISHED (which the overview
            # reads as "the department's own text is live").
            revert = LegalDocumentRevision(
                organization_id=organization_id,
                document_type=document_type,
                status=LegalRevisionStatus.ARCHIVED,
                reverts_to_default=True,
                body="",
                change_note=REVERT_NOTE,
                created_by=reverted_by,
                published_by=reverted_by,
                published_at=datetime.now(timezone.utc),
            )
            self.db.add(revert)
        await self.db.flush()
        return revert

    async def _archive_published(
        self, organization_id: str, document_type: LegalDocumentType
    ) -> int:
        """Archive the live revision(s) of one document; return how many."""
        # A locking read, not a plain one: under InnoDB REPEATABLE READ (this
        # app's default), a plain SELECT answers from the snapshot taken at
        # the transaction's first read, which predates the organization-row
        # lock above. Only a locking read is defined to see the latest
        # committed version — the same "the count itself must be locking"
        # half of pitfall #27, applied to this read-then-archive instead of a
        # capacity count.
        result = await self.db.execute(
            select(LegalDocumentRevision)
            .where(
                LegalDocumentRevision.organization_id == organization_id,
                LegalDocumentRevision.document_type == document_type,
                LegalDocumentRevision.status == LegalRevisionStatus.PUBLISHED,
            )
            .with_for_update()
        )
        previous_rows = result.scalars().all()
        for previous in previous_rows:
            previous.status = LegalRevisionStatus.ARCHIVED
        return len(previous_rows)

    def _write_settings(
        self,
        organization: Organization,
        document_type: LegalDocumentType,
        body: Optional[str],
        effective_date: Optional[str],
    ) -> None:
        """Write (or clear) the live text in the organization's settings.

        Deep-copied rather than shallow-copied: ``settings`` is a JSON column
        whose nested dicts are shared with SQLAlchemy's committed state, so
        mutating a nested key in place and reassigning can compare equal and
        skip the UPDATE entirely (pitfall #12) — publishing would report success
        and change nothing.
        """
        settings = copy.deepcopy(organization.settings or {})
        if not isinstance(settings, dict):
            settings = {}
        legal = settings.get("legal")
        if not isinstance(legal, dict):
            legal = {}
        key = SETTINGS_KEY[document_type]
        date_key = EFFECTIVE_DATE_KEY[document_type]
        if body is None:
            legal.pop(key, None)
            legal.pop(date_key, None)
        else:
            legal[key] = body
            # Each document type owns its own date key — the original shared
            # "last_updated" let publishing one document silently misdate the
            # other, or inherit its date when published without one of its
            # own (DOC-10 finding #3). The date belongs to the revision, not
            # to the document type, so publishing one without an effective
            # date clears whatever date a *previous* revision of this same
            # type left behind rather than keeping it — a carried-over date
            # would misattribute the new text to an old revision's date.
            #
            # A publish with no date sets the key to ``None`` rather than
            # popping it (Codex round-2 on #1826). Popping made "never
            # published under the per-type scheme" and "published under the
            # per-type scheme with the date explicitly left blank" both look
            # like an absent key, so ``effective_date_for``'s legacy fallback
            # could not tell them apart — it resurrected a stale
            # ``last_updated`` from before this org's last migration-era
            # publish onto text that was just published with no date at all.
            # Setting an explicit ``None`` records "already on the new
            # scheme, intentionally dateless" so the fallback only ever fires
            # for an org that has never published this document type since
            # the per-type keys shipped.
            legal[date_key] = effective_date if effective_date else None
        settings["legal"] = legal
        organization.settings = settings
