"""
Operational Rank Service

Business logic for per-organization operational rank management.
"""

import copy
from typing import Any, Dict, List, Optional
from uuid import UUID, uuid4

from sqlalchemy import func, select, update
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm.attributes import flag_modified

from app.core.audit import log_audit_event
from app.core.permissions import is_built_in_rank_code, is_seeded_for, label_for
from app.core.utils import list_within_detail_limit
from app.models.history import HistoryTrackedPosition
from app.models.inventory import InventoryImpactPlan
from app.models.member_rank_term import MemberRankTerm
from app.models.operational_rank import OperationalRank
from app.models.org_chart import OrgChartNode
from app.models.training import TrainingRequirement
from app.models.user import Organization, User, UserStatus
from app.schemas.hours_board import SETTINGS_KEY as HOURS_BOARD_KEY
from app.schemas.operational_rank import RankCreate, RankUpdate
from app.utils.member_names import format_display_name
from app.utils.org_locks import (
    FIRST_USE_DEFAULTS,
    lock_organization_row,
    lock_organization_scope,
)

# Statuses considered non-active for rank validation purposes.
# Members with these statuses are no longer interacting with the platform,
# so an outdated rank on their record should not surface as an error.
_INACTIVE_STATUSES = {
    UserStatus.DECEASED,
    UserStatus.ARCHIVED,
    UserStatus.DROPPED_VOLUNTARY,
    UserStatus.DROPPED_INVOLUNTARY,
}


# Every shift position value in the vocabulary. Kept in step with
# ``ShiftPosition`` in app/schemas/scheduling.py.
_ALL_POSITIONS = [
    "officer",
    "driver",
    "firefighter",
    "ems",
    "paramedic",
    "captain",
    "lieutenant",
    "probationary",
    "volunteer",
    "other",
]

# What the three chief ranks are seeded with -- everything a rank can confer.
#
# Deliberately NOT _ALL_POSITIONS. ``paramedic`` is a licence a member holds,
# not something a chief's stripes confer: promoting an officer does not make
# them a paramedic, and seeding it here would have put every chief on the
# paramedic roster with no card behind it -- the exact "cleared on paper"
# problem the credential path exists to close. Paramedic is earned only by a
# current certification (TrainingCourse.target_position), so it appears in the
# vocabulary above and in no rank's default grant.
_CHIEF_POSITIONS = [p for p in _ALL_POSITIONS if p != "paramedic"]

# Default ranks seeded for new organizations.
# Format: (rank_code, display_name, sort_order, eligible_positions)
DEFAULT_RANKS = [
    ("fire_chief", "Chief", 0, _CHIEF_POSITIONS),
    ("deputy_chief", "Deputy Chief", 1, _CHIEF_POSITIONS),
    ("assistant_chief", "Assistant Chief", 2, _CHIEF_POSITIONS),
    (
        "captain",
        "Captain",
        3,
        ["captain", "officer", "driver", "firefighter", "ems", "lieutenant"],
    ),
    (
        "lieutenant",
        "Lieutenant",
        4,
        ["lieutenant", "officer", "driver", "firefighter", "ems"],
    ),
    ("engineer", "Engineer", 5, ["driver", "firefighter", "ems"]),
    ("firefighter", "Firefighter", 6, ["firefighter", "ems"]),
    ("emt", "EMT", 7, ["ems", "firefighter"]),
]

#: Every code the seed knows, whatever agency type it is written for.
#:
#: A write accepts one of these only while the organization has no rank rows at
#: all (see ``resolve_rank_code``); once it has a ladder, the ladder decides, so
#: a seeded rung the department deleted is refused. The rank-validation audit and
#: the shift-eligibility fallback still honour every code here, so a member who
#: already holds one keeps working — the shape of the EMT bug in #1833.
#:
#: Note it spans every agency type on purpose, unlike ``default_ranks_for``
#: below: what a department may *hold* is broader than what it is seeded.
DEFAULT_RANK_CODES = frozenset(code for code, _l, _o, _p in DEFAULT_RANKS)


def assert_rank_code_may_change(old_code: str, new_code: Optional[str]) -> None:
    """Refuse a change to a built-in rank's code (owner decision 2026-10-22).

    The registry that gives a built-in rank its default permissions is keyed
    by code, so renaming ``captain`` turns every captain into a rank the
    registry has never heard of and they lose those permissions. The display
    name is what a department changes to call the rank something else.
    Custom ranks are not in the registry, and keep moving their references
    on a rename (``_move_rank_references``).
    """
    if new_code is None or new_code == old_code:
        return
    if is_built_in_rank_code(old_code):
        raise ValueError(
            f"'{old_code}' is a built-in rank, and its code cannot change: the "
            "rank's default permissions are tied to it. Change its display "
            "name instead."
        )


def rank_not_configured_message(rank: str) -> str:
    """The refusal every write path gives for an unknown rank.

    One wording, because a member told "not configured" by one screen and
    something else by another has no way to tell they are the same problem.
    It has to name the value — a typo is invisible until it is quoted back —
    and say where to fix it.
    """
    return (
        f"'{rank}' is not a rank this department has configured. "
        "Add it under Members Administration → Settings → Operational Ranks "
        "first, or pick an existing one."
    )


def rank_retired_message(rank: str) -> str:
    """The refusal for giving a member a rank the department has retired.

    Separate from "not configured": that one tells the officer to add the
    rank, which the duplicate-code check would then refuse.
    """
    return (
        f"The rank '{rank}' is retired, so it cannot be given to a member. "
        "Bring it back under Members Administration → Settings → Operational "
        "Ranks first, or pick another one."
    )


# Which ranks an agency of each type is seeded, and what it calls them, are one
# decision shared with the position registry — ``app/core/permissions`` owns it
# (``is_seeded_for`` / ``label_for``). Two copies is how ``chief`` and
# ``fire_chief`` came to name the same thing in two files.
#
# The rank *codes* are shared across agency types on purpose: they key the
# permission registry and the shift-eligibility fallback, so a code that exists
# for one agency must mean the same thing for every other. Only the selection
# and the labels vary.
#
# ``sort_order`` is a flat ranking, not a tree, and deliberately so: who reports
# to whom is the org chart's job (``OrgChartNode`` carries both a ``parent_id``
# and a ``rank_code``), not this list's. That separation is what lets a large
# department run parallel discipline chiefs — a Fire Chief and an EMS Chief both
# reporting to a Chief of Department, as FDNY does — by giving the two the same
# ``sort_order`` and letting the chart record the branch. Nothing is seeded for
# that shape: it belongs to a handful of very large organizations, and seeding
# two chiefs to every combined agency would be wrong for the volunteer
# departments this list is sized for. Those ranks are added in the rank editor,
# where they will report no default permissions until a position supplies them.


def default_ranks_for(organization_type: Optional[str]) -> List[tuple]:
    """The DEFAULT_RANKS entries an agency of this type should be seeded.

    Officer ranks are universal and are not enumerated anywhere: ``is_seeded_for``
    keeps any code that is not a discipline, so a rung added to DEFAULT_RANKS is
    seeded to every agency until somebody says otherwise. Unknown or missing
    types fall back to the full fire set for the same reason — a department that
    ends up with one rank too many can delete it, whereas one seeded too few has
    no indication anything is absent.
    """
    return [
        (code, label_for(code, organization_type, label), order, positions)
        for code, label, order, positions in DEFAULT_RANKS
        if is_seeded_for(code, organization_type)
    ]


def _renamed_code_list(value: Any, old_code: str, new_code: str) -> Optional[List[Any]]:
    """``value`` with ``old_code`` replaced by ``new_code``, or ``None`` if the
    list does not name ``old_code`` (or is not a list at all).

    The replacement keeps the list's order and does not add a second copy when
    the list already names ``new_code``.
    """
    if not isinstance(value, list) or old_code not in value:
        return None
    renamed: List[Any] = []
    for item in value:
        item = new_code if item == old_code else item
        if item not in renamed:
            renamed.append(item)
    return renamed


class OperationalRankService:
    def __init__(self, db: AsyncSession):
        self.db = db

    # ------------------------------------------------------------------
    # Seed
    # ------------------------------------------------------------------

    async def seed_defaults(self, organization_id: str) -> List[OperationalRank]:
        """Insert the default rank set for an organization if none exist.

        The set depends on what kind of agency this is. An EMS-only service
        has lieutenants and captains like anyone else, but it has no
        firefighters and no engine, so seeding it "Firefighter" and
        "Engineer" hands it a ladder its members can never be on — and
        because the seed only ever fires into an empty table, whatever it
        writes on day one is what the department lives with.
        """
        if await self._has_ranks(organization_id):
            return []
        # A brand-new org's very first load can race: two requests both find
        # no ranks. Look again once this request alone may seed them. Letting
        # both insert in a savepoint and catching the duplicate is not enough:
        # MySQL answers some of these races with a deadlock, which rolls back
        # the whole transaction, savepoint included, and the request fails.
        await lock_organization_scope(self.db, organization_id, FIRST_USE_DEFAULTS)
        if await self._has_ranks(organization_id, lock=True):
            return []

        ranks = []
        for code, label, order, positions in await self._seed_set(organization_id):
            rank = OperationalRank(
                organization_id=organization_id,
                rank_code=code,
                display_name=label,
                sort_order=order,
                # Copy: the three chief ranks share the _CHIEF_POSITIONS list
                # object, so persisting the reference directly would alias them
                # (and the module constant) to one mutable list.
                eligible_positions=list(positions),
            )
            ranks.append(rank)

        for rank in ranks:
            self.db.add(rank)
        await self.db.flush()

        # Refresh server-computed timestamps to prevent MissingGreenlet
        for rank in ranks:
            await self.db.refresh(rank, attribute_names=["created_at", "updated_at"])
        return ranks

    async def _has_ranks(self, organization_id: str, *, lock: bool = False) -> bool:
        query = select(func.count(OperationalRank.id)).where(
            OperationalRank.organization_id == organization_id
        )
        if lock:
            query = query.with_for_update()
        return bool((await self.db.execute(query)).scalar())

    async def _seed_set(self, organization_id: str) -> List[tuple]:
        """The rank entries to seed, chosen by the organization's agency type.

        Read here rather than taken as an argument because the caller is the
        ranks endpoint, which holds a ``current_user`` and not the organization
        row. (Positions go the other way: ``create_organization`` already has
        the org in memory, so ``_create_default_roles`` takes the type as an
        argument.) A missing organization falls back to the full set via
        ``default_ranks_for``.
        """
        result = await self.db.execute(
            select(Organization.organization_type).where(
                Organization.id == organization_id
            )
        )
        org_type = result.scalar_one_or_none()
        # The column is an Enum, so unwrap to the stored string value.
        return default_ranks_for(getattr(org_type, "value", org_type))

    # ------------------------------------------------------------------
    # CRUD
    # ------------------------------------------------------------------

    async def list_ranks(
        self,
        organization_id: str,
        is_active: Optional[bool] = None,
    ) -> List[OperationalRank]:
        query = select(OperationalRank).where(
            OperationalRank.organization_id == organization_id
        )
        if is_active is not None:
            query = query.where(OperationalRank.is_active == is_active)
        query = query.order_by(OperationalRank.sort_order, OperationalRank.display_name)
        result = await self.db.execute(query)
        return list(result.scalars().all())

    async def _lock_organization(self, organization_id: str) -> None:
        """Lock the organization row ahead of rank rows (see update_rank)."""
        await self.db.execute(
            select(Organization.id)
            .where(Organization.id == organization_id)
            .with_for_update()
        )

    async def get_rank(
        self,
        rank_id: UUID,
        organization_id: str,
        for_update: bool = False,
    ) -> Optional[OperationalRank]:
        query = select(OperationalRank).where(
            OperationalRank.id == str(rank_id),
            OperationalRank.organization_id == organization_id,
        )
        if for_update:
            query = query.with_for_update().execution_options(populate_existing=True)
        result = await self.db.execute(query)
        operational_rank: Optional[OperationalRank] = result.scalar_one_or_none()
        return operational_rank

    async def create_rank(
        self,
        data: RankCreate,
        organization_id: str,
    ) -> OperationalRank:
        # Duplicate check on rank_code
        existing = await self.db.execute(
            select(OperationalRank).where(
                OperationalRank.organization_id == organization_id,
                OperationalRank.rank_code == data.rank_code,
            )
        )
        if existing.scalar_one_or_none():
            raise ValueError(f"Rank code '{data.rank_code}' already exists")

        if not await self._puts_a_rank_back(organization_id, data):
            await self._set_deleted_rank_aside(organization_id, data.rank_code)

        rank = OperationalRank(
            organization_id=organization_id,
            **data.model_dump(),
        )
        self.db.add(rank)
        await self.db.commit()
        await self.db.refresh(rank)
        return rank

    async def update_rank(
        self,
        rank_id: UUID,
        data: RankUpdate,
        organization_id: str,
        actor_id: Optional[str] = None,
        actor_username: Optional[str] = None,
        ip_address: Optional[str] = None,
    ) -> Optional[OperationalRank]:
        # Locked: a code change rewrites every reference to the old code, and
        # two renames of the same rank (or a rename racing a delete) deciding
        # from the same snapshot would move the references to whichever code
        # lost the race.
        if data.rank_code is not None:
            # A code change rewrites the hours board's lists, which live in
            # the organization's settings. Take that row before the rank, the
            # order the board's own settings save takes them in, so the two
            # cannot deadlock and the save sees this rename once it gets in.
            await self._lock_organization(organization_id)
        rank = await self.get_rank(rank_id, organization_id, for_update=True)
        if not rank:
            return None

        update_data = data.model_dump(exclude_unset=True)

        old_rank_code = rank.rank_code
        new_rank_code = update_data.get("rank_code")
        renaming = new_rank_code is not None and new_rank_code != old_rank_code

        if renaming:
            assert_rank_code_may_change(old_rank_code, new_rank_code)
            dup = await self.db.execute(
                select(OperationalRank).where(
                    OperationalRank.organization_id == organization_id,
                    OperationalRank.rank_code == update_data["rank_code"],
                    OperationalRank.id != str(rank_id),
                )
            )
            if dup.scalar_one_or_none():
                raise ValueError(
                    f"Rank code '{update_data['rank_code']}' already exists"
                )

        try:
            if renaming:
                moved = await self._move_rank_references(
                    organization_id, old_rank_code, str(new_rank_code)
                )
                await log_audit_event(
                    db=self.db,
                    event_type="operational_rank.code_renamed",
                    event_category="administration",
                    severity="warning",
                    event_data={
                        "rank_id": str(rank.id),
                        "old_rank_code": old_rank_code,
                        "new_rank_code": new_rank_code,
                        "references_updated": moved,
                    },
                    user_id=actor_id,
                    username=actor_username,
                    ip_address=ip_address,
                    organization_id=organization_id,
                )

            for field, value in update_data.items():
                setattr(rank, field, value)

            await self.db.commit()
            await self.db.refresh(rank)
        except Exception:
            # commit/flush failures must undo both sides of the migration and
            # leave the request-scoped session usable by the endpoint.
            await self.db.rollback()
            raise
        return rank

    async def _puts_a_rank_back(self, organization_id: str, data: RankCreate) -> bool:
        """Whether a rank being made is a deleted one again, history and all.

        A built-in rank is its code. Any other is known by the name its
        members held it under.
        """
        if is_built_in_rank_code(data.rank_code):
            return True
        names = await self.db.scalars(
            select(MemberRankTerm.rank_name)
            .where(
                MemberRankTerm.organization_id == organization_id,
                MemberRankTerm.rank_code == data.rank_code,
            )
            .distinct()
        )
        return data.display_name.lower() in {name.lower() for name in names.all()}

    async def _set_deleted_rank_aside(
        self, organization_id: str, new_code: str
    ) -> None:
        """Free ``new_code`` of the history of a deleted rank that had it.

        A deleted rank leaves its dated terms, and whether the Historian
        follows it, under its code: its last changes may still be waiting to be
        confirmed. Left there they would become the next rank's own, and on a
        rename the two choices to follow would collide on their unique key.
        Nothing looks a deleted rank up by code and each term keeps its name,
        so a code no rank has will do. A term still open is a member holding
        ``new_code`` now, so it stays.
        """
        unused = f"{new_code[:80]}~{uuid4().hex[:12]}"
        await self.db.execute(
            update(MemberRankTerm)
            .where(
                MemberRankTerm.organization_id == organization_id,
                MemberRankTerm.rank_code == new_code,
                MemberRankTerm.ended_at.is_not(None),
            )
            .values(rank_code=unused)
        )
        await self.db.execute(
            update(HistoryTrackedPosition)
            .where(
                HistoryTrackedPosition.organization_id == organization_id,
                HistoryTrackedPosition.rank_code == new_code,
            )
            .values(rank_code=unused)
        )

    async def _move_rank_references(
        self, organization_id: str, old_code: str, new_code: str
    ) -> Dict[str, int]:
        """Point every stored reference to ``old_code`` at ``new_code``.

        A rank is referenced by its code, never by id and never through a
        foreign key, so nothing in the database follows a rename on its own.
        Each store below is one whose readers match the code exactly; a value
        left behind resolves to nothing — a member with no permissions or
        seats, an org chart seat with no holders, a training requirement that
        grades nobody, a saved plan that selects no one. All of it happens in
        the caller's transaction, so the rename and its references commit or
        roll back together.

        Deliberately NOT rewritten: ``training_records.rank_at_completion``
        (a snapshot of what the member held at the time, i.e. history), audit
        rows, and the onboarding copies of the IT contact list.

        Returns how many rows were updated in each store, for the audit entry.
        """
        moved: Dict[str, int] = {}

        # The member's rank. Covers inactive and soft-deleted members too, the
        # same population delete_rank counts: they are references that may be
        # restored, and a restored member must come back holding a real rank.
        members = await self.db.execute(
            update(User)
            .where(
                User.organization_id == organization_id,
                User.rank == old_code,
            )
            .values(rank=new_code)
        )
        moved["members"] = int(getattr(members, "rowcount", 0) or 0)

        # Not for a change of capitals, which the database reads as one code.
        if new_code.lower() != old_code.lower():
            await self._set_deleted_rank_aside(organization_id, new_code)

        # The dated rank history, and which ranks the historian follows. The
        # rank is the same one under a new code, so no term begins or ends.
        for model in (MemberRankTerm, HistoryTrackedPosition):
            await self.db.execute(
                update(model)
                .where(
                    model.organization_id == organization_id,
                    model.rank_code == old_code,
                )
                .values(rank_code=new_code)
            )

        # Org chart seats name their rank by code, like User.rank.
        seats = await self.db.execute(
            update(OrgChartNode)
            .where(
                OrgChartNode.organization_id == organization_id,
                OrgChartNode.rank_code == old_code,
            )
            .values(rank_code=new_code)
        )
        moved["org_chart_seats"] = int(getattr(seats, "rowcount", 0) or 0)

        # JSON lists of codes, matched in Python: the column is unvalidated
        # JSON, and the readers test membership exactly (`rank in
        # required_roles`, `User.rank.in_(filters["ranks"])`).
        requirements = (
            (
                await self.db.execute(
                    select(TrainingRequirement)
                    .where(
                        TrainingRequirement.organization_id == organization_id,
                        TrainingRequirement.required_roles.isnot(None),
                    )
                    .with_for_update()
                )
            )
            .scalars()
            .all()
        )
        moved["training_requirements"] = 0
        for requirement in requirements:
            renamed = _renamed_code_list(requirement.required_roles, old_code, new_code)
            if renamed is not None:
                requirement.required_roles = renamed
                flag_modified(requirement, "required_roles")
                moved["training_requirements"] += 1

        plans = (
            (
                await self.db.execute(
                    select(InventoryImpactPlan)
                    .where(InventoryImpactPlan.organization_id == organization_id)
                    .with_for_update()
                )
            )
            .scalars()
            .all()
        )
        moved["impact_plans"] = 0
        for plan in plans:
            if not isinstance(plan.filters, dict):
                continue
            renamed = _renamed_code_list(plan.filters.get("ranks"), old_code, new_code)
            if renamed is not None:
                # Deep copy (CLAUDE.md pitfall 12): mutating the list in place
                # would leave SQLAlchemy comparing the column to itself.
                filters = copy.deepcopy(plan.filters)
                filters["ranks"] = renamed
                plan.filters = filters
                flag_modified(plan, "filters")
                moved["impact_plans"] += 1

        # The hours board's lists filter by rank code inside the organization's
        # settings JSON. Locked and deep-copied: the whole column is written
        # back, so an unlocked read would revert another writer's keys.
        org = await lock_organization_row(self.db, organization_id)
        moved["hours_board_lists"] = 0
        board = (org.settings or {}).get(HOURS_BOARD_KEY) if org else None
        if org is not None and isinstance(board, dict):
            settings = copy.deepcopy(org.settings or {})
            for entry in settings[HOURS_BOARD_KEY].get("lists") or []:
                if not isinstance(entry, dict):
                    continue
                renamed = _renamed_code_list(entry.get("ranks"), old_code, new_code)
                if renamed is not None:
                    entry["ranks"] = renamed
                    moved["hours_board_lists"] += 1
            if moved["hours_board_lists"]:
                org.settings = settings
                flag_modified(org, "settings")

        await self.db.flush()
        return moved

    async def _records_naming_rank(
        self, organization_id: str, rank_code: str
    ) -> List[str]:
        """The JSON lists that name ``rank_code``, described for a refusal.

        The same stores ``_move_rank_references`` rewrites on a rename: left
        naming a deleted rank, a requirement grades nobody and a saved plan or
        hours board list selects no one.
        """

        def names(codes: Any) -> bool:
            return isinstance(codes, list) and rank_code in codes

        found: List[str] = []
        requirements = await self.db.execute(
            select(TrainingRequirement.name, TrainingRequirement.required_roles)
            .where(
                TrainingRequirement.organization_id == organization_id,
                TrainingRequirement.required_roles.isnot(None),
            )
            .order_by(TrainingRequirement.name)
        )
        found += [
            f"training requirement '{name}'"
            for name, codes in requirements.all()
            if names(codes)
        ]
        plans = await self.db.execute(
            select(InventoryImpactPlan.name, InventoryImpactPlan.filters)
            .where(InventoryImpactPlan.organization_id == organization_id)
            .order_by(InventoryImpactPlan.name)
        )
        found += [
            f"inventory plan '{name}'"
            for name, filters in plans.all()
            if isinstance(filters, dict) and names(filters.get("ranks"))
        ]
        settings = (
            await self.db.execute(
                select(Organization.settings).where(Organization.id == organization_id)
            )
        ).scalar_one_or_none()
        board = (settings or {}).get(HOURS_BOARD_KEY)
        if isinstance(board, dict):
            found += [
                f"hours board list '{entry.get('name')}'"
                for entry in board.get("lists") or []
                if isinstance(entry, dict) and names(entry.get("ranks"))
            ]
        return found

    async def delete_rank(
        self,
        rank_id: UUID,
        organization_id: str,
    ) -> bool:
        rank = await self.get_rank(rank_id, organization_id)
        if not rank:
            return False

        # Include inactive, archived, and soft-deleted members: their records
        # are historical references too and may later be restored or audited.
        usage = await self.db.execute(
            select(func.count(User.id)).where(
                User.organization_id == organization_id,
                User.rank == rank.rank_code,
            )
        )
        member_count = usage.scalar() or 0
        if member_count:
            noun = "member" if member_count == 1 else "members"
            raise ValueError(
                f"Cannot delete rank '{rank.display_name}' while it is assigned "
                f"to {member_count} {noun}. Reassign those members first, or "
                "retire the rank so nobody new is given it."
            )

        # A seat names its rank by code, with no foreign key, so a deleted rank
        # would leave the seat pointing at nothing and showing no holders.
        seats = (
            (
                await self.db.execute(
                    select(OrgChartNode.title)
                    .where(
                        OrgChartNode.organization_id == organization_id,
                        OrgChartNode.rank_code == rank.rank_code,
                    )
                    .order_by(OrgChartNode.title)
                )
            )
            .scalars()
            .all()
        )
        if seats:
            raise ValueError(
                list_within_detail_limit(
                    f"Cannot delete rank '{rank.display_name}' while org chart "
                    "seats use it: ",
                    [f"'{title}'" for title in seats],
                    ". Link those seats to another rank or position first.",
                )
            )

        named_in = await self._records_naming_rank(organization_id, rank.rank_code)
        if named_in:
            raise ValueError(
                list_within_detail_limit(
                    f"Cannot delete rank '{rank.display_name}' while it is named "
                    "in: ",
                    named_in,
                    ". Take the rank out of those first.",
                )
            )

        try:
            await self.db.delete(rank)
            await self.db.commit()
        except Exception:
            await self.db.rollback()
            raise
        return True

    async def reorder_ranks(
        self,
        organization_id: str,
        items: List[dict],
    ) -> List[OperationalRank]:
        """Batch-update sort_order for multiple ranks."""
        # This writes several rank rows, one after another. The hours board's
        # settings save locks the organization row and then reads every rank
        # with a shared lock, so without the organization lock here first the
        # two could each hold a rank the other needs and one would be rolled
        # back as a deadlock.
        await self._lock_organization(organization_id)
        for item in items:
            rank = await self.get_rank(item["id"], organization_id)
            if rank:
                rank.sort_order = item["sort_order"]
        await self.db.commit()
        return await self.list_ranks(organization_id)

    # ------------------------------------------------------------------
    # Validation
    # ------------------------------------------------------------------

    async def resolve_rank_code(
        self,
        organization_id: str,
        rank_code: str,
        *,
        held_rank: Optional[str] = None,
    ) -> Optional[str]:
        """The canonical code for ``rank_code``, or ``None`` if it is not a rank.

        A stored ``operational_ranks`` row for the organization is the answer.
        The built-in seed codes are honoured **only while the organization has
        no rank rows at all** — a department that has never been seeded, which
        is the state the #1833 EMT fix was written for: with nothing stored,
        refusing the built-ins would refuse every rank the eligibility fallback
        treats as valid.

        Once a department has a ladder, the ladder is the vocabulary. Setup lets
        it delete seeded rungs, and the rank pickers list stored rows only, so
        honouring a deleted ``firefighter`` here let a direct write — the member
        API, a CSV import, prospect conversion — assign a rank the department
        removed, and ``get_rank_default_permissions`` then granted its static
        defaults (ONBOARD-3). A department onboarded before a code joined
        ``DEFAULT_RANKS`` adds that rung in the rank editor to assign it;
        members already holding it keep it, and keep their seats through the
        eligibility fallback, which this does not touch.

        A rank the department retired is on the ladder but is not given to
        anyone new: it raises ``ValueError``, unless ``held_rank`` (the rank
        the member already has) is that same rank. A profile save sends every
        field, so refusing it there would stop an officer correcting a phone
        number for a member who holds a retired rank.

        **It returns the canonical spelling rather than a yes/no, and callers
        must persist what it returns.** Every downstream consumer of
        ``User.rank`` is an exact dictionary lookup —
        ``OPERATIONAL_RANKS.get(rank)`` for default permissions, the slug map
        keyed by ``rank_code`` for eligible seats — so a value that differs by
        case or surrounding whitespace resolves to no permissions and no seats.
        Validating a normalized string and storing the caller's original would
        therefore wave through the very failure this check exists to prevent:
        ``" firefighter "`` passes, stores with its spaces, and grants nothing.

        Matching is deliberately case-insensitive on both paths. The prospect
        conversion UI suggests display-cased values like ``Firefighter``, and
        MySQL's default collation would have matched a stored row that way
        regardless — so the choice is between accepting those and canonicalizing
        them, or accepting them and storing something inert. ``lower()`` is
        applied in SQL rather than relying on the server's collation, so the
        answer does not change with database configuration. The per-org rank
        table holds a dozen rows behind an ``organization_id`` filter, so
        losing the index on that column costs nothing.
        """
        code = (rank_code or "").strip()
        if not code:
            return None
        folded = code.lower()
        # One read of the whole ladder rather than a lookup plus an emptiness
        # check: the table holds a dozen rows per organization, and answering
        # both questions from one snapshot means a concurrent first seed cannot
        # fall between them.
        result = await self.db.execute(
            select(OperationalRank.rank_code, OperationalRank.is_active).where(
                OperationalRank.organization_id == organization_id,
            )
        )
        stored = [(row[0], row[1]) for row in result.all() if row[0]]
        for stored_code, is_active in stored:
            if stored_code.strip().lower() == folded:
                if not is_active and (held_rank or "").strip().lower() != folded:
                    raise ValueError(rank_retired_message(stored_code))
                return str(stored_code)
        if not stored and folded in DEFAULT_RANK_CODES:
            return folded
        return None

    async def resolve_configured_rank_code(
        self, organization_id: str, rank_code: str
    ) -> Optional[str]:
        """The canonical code, but only for a rank this organization still has.

        The strict form of :meth:`resolve_rank_code`, for a *deferred* write —
        one where the value was chosen at one moment and stored at a later one,
        and the ladder may have changed in between.

        That gap is real during setup: the IT team is named at step 10 and its
        accounts are created at completion, with the rank ladder edited at step
        11 in between. ``resolve_rank_code`` still honours the built-in codes
        for an organization with no rank rows at all, and a department that
        deletes every rung on the ladder step is exactly that organization — so
        a code the administrator has just removed would be written anyway, and
        ``get_rank_default_permissions`` would grant its static defaults: an
        account holding Captain-level access under a rank the ladder no longer
        lists.

        Onboarding seeds the ladder on arrival at the rank step, so every rank a
        department can legitimately choose there has a row. Requiring one costs
        that path nothing and closes the empty-ladder case too.
        """
        code = (rank_code or "").strip()
        if not code:
            return None
        result = await self.db.execute(
            select(OperationalRank.rank_code).where(
                OperationalRank.organization_id == organization_id,
                OperationalRank.is_active.is_(True),
                func.lower(OperationalRank.rank_code) == code.lower(),
            )
        )
        matched: Optional[str] = result.scalar_one_or_none()
        return matched

    async def is_known_rank(self, organization_id: str, rank_code: str) -> bool:
        """Whether ``rank_code`` names a rank this organization has.

        The predicate form of :meth:`resolve_rank_code`. Prefer that one on any
        path that goes on to *store* the rank — this answers whether the value
        is acceptable, not what should be written.
        """
        try:
            return await self.resolve_rank_code(organization_id, rank_code) is not None
        except ValueError:  # retired
            return False

    async def validate_ranks(
        self,
        organization_id: str,
    ) -> List[Dict]:
        """Return active members whose rank is unknown or noncanonical.

        A rank may be supplied by either the organization's stored rows or the
        built-in defaults. That is broader than :meth:`resolve_rank_code`, which
        honours the built-ins only for an organization with no rows, on
        purpose: this reports members whose rank is *broken*, and a member of a
        department onboarded before a code joined ``DEFAULT_RANKS`` who holds
        that code still gets its seats from the eligibility fallback and its
        grants from the permission registry. Recognizable
        legacy spellings with different case or surrounding whitespace remain
        issues because downstream permission and eligibility lookups require
        the canonical value stored in ``User.rank``.

        Only members with statuses that indicate they are still actively
        interacting with the platform are checked.  Archived, retired,
        and dropped members are intentionally excluded so that outdated
        rank values on historical records do not surface as errors.

        Returns a list of dicts:
            [{ "member_id", "member_name", "rank_code" }, ...]
        """
        # Load the small organization-specific vocabulary once.  Do not call
        # resolve_rank_code for each member: besides producing an N+1 query,
        # that would make this audit needlessly dependent on database
        # collation.  The map mirrors resolve_rank_code's precedence (built-in
        # codes first) and its strip/lower matching while retaining the
        # canonical spelling that downstream exact lookups require.
        result = await self.db.execute(
            select(OperationalRank.rank_code).where(
                OperationalRank.organization_id == organization_id,
            )
        )
        canonical_codes = {code: code for code in DEFAULT_RANK_CODES}
        for row in result.all():
            stored_code = row[0]
            normalized = (stored_code or "").strip().lower()
            if normalized:
                canonical_codes.setdefault(normalized, stored_code)

        # Find active-status members whose rank is set but unrecognised.
        members_q = select(
            User.id, User.first_name, User.last_name, User.preferred_name, User.rank
        ).where(
            User.organization_id == organization_id,
            User.rank.isnot(None),
            User.rank != "",
            User.status.notin_([s.value for s in _INACTIVE_STATUSES]),
            User.deleted_at.is_(None),
        )
        members_result = await self.db.execute(members_q)
        issues: List[Dict] = []
        for member_row in members_result.all():
            normalized = (member_row.rank or "").strip().lower()
            canonical = canonical_codes.get(normalized)
            # A recognizable but noncanonical legacy spelling still needs
            # repair. User.rank feeds exact dictionary lookups, so accepting
            # " Captain " here would hide a member receiving no permissions.
            if canonical is None or member_row.rank != canonical:
                issues.append(
                    {
                        "member_id": member_row.id,
                        "member_name": format_display_name(
                            member_row.first_name,
                            member_row.last_name,
                            member_row.preferred_name,
                        ),
                        "rank_code": member_row.rank,
                    }
                )
        return issues
