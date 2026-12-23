"""
Tests for the operational rank service
(app/services/operational_rank_service.py).

Covers seeding (idempotency + the list-aliasing fix), CRUD with duplicate
rank_code guards, reorder, and the active-member rank validation that skips
inactive/archived members. DB mocked; no MySQL.
"""

import inspect
from datetime import datetime
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock
from uuid import uuid4

import pytest
from fastapi import HTTPException
from pydantic import ValidationError
from sqlalchemy.exc import IntegrityError

from app.api.v1.endpoints import operational_ranks as ranks_ep
from app.core.permissions import get_rank_default_permissions
from app.schemas.operational_rank import (
    MAX_RANKS_PER_REORDER,
    RankCreate,
    RankReorderRequest,
    RankResponse,
    RankUpdate,
)
from app.services.operational_rank_service import (
    DEFAULT_RANKS,
    OperationalRankService,
    default_ranks_for,
)


def _one(obj):
    return MagicMock(scalar_one_or_none=MagicMock(return_value=obj))


def _scalar(value):
    return MagicMock(scalar=MagicMock(return_value=value))


def _scalars(items):
    r = MagicMock()
    r.scalars.return_value.all.return_value = items
    return r


def _rows(rows):
    return MagicMock(all=MagicMock(return_value=rows))


def _org_lock():
    """A code change locks the organization row first (the hours board's
    lists live in its settings)."""
    return MagicMock()


def _rename_moves():
    """What a rank-code rename executes after the duplicate check: the member
    update, the org chart seat update, the training requirements and saved
    impact plans it scans for the old code, then the organization whose hours
    board lists may name it."""
    return [MagicMock(), MagicMock(), _scalars([]), _scalars([]), _one(None)]


def _nested_transaction_cm():
    """A working `async with db.begin_nested():` stand-in (success path)."""
    cm = MagicMock()
    cm.__aenter__ = AsyncMock(return_value=cm)
    cm.__aexit__ = AsyncMock(return_value=False)
    return cm


def _db(side_effect):
    db = MagicMock()
    db.execute = AsyncMock(side_effect=side_effect)
    db.add = MagicMock()
    db.commit = AsyncMock()
    db.flush = AsyncMock()
    db.refresh = AsyncMock()
    db.delete = AsyncMock()
    db.rollback = AsyncMock()
    db.begin_nested = MagicMock(return_value=_nested_transaction_cm())
    return db


def _seed_db(org_type="fire_department", count=0):
    """A db whose first execute answers the count, the second the agency type.

    ``seed_defaults`` reads ``Organization.organization_type`` to choose which
    ranks to write, so the order of these two matters.
    """
    return _db([_scalar(count), _one(org_type)])


class TestSeedDefaults:
    async def test_skips_when_ranks_exist(self):
        db = _db([_scalar(3)])
        out = await OperationalRankService(db).seed_defaults("org-1")
        assert out == []
        db.add.assert_not_called()

    async def test_seeds_full_default_set(self):
        db = _seed_db()
        out = await OperationalRankService(db).seed_defaults("org-1")
        assert len(out) == len(DEFAULT_RANKS)
        assert db.add.call_count == len(DEFAULT_RANKS)
        codes = {r.rank_code for r in out}
        assert "fire_chief" in codes
        assert "emt" in codes

    async def test_seeded_chief_ranks_do_not_alias_positions(self):
        # Regression: the chief ranks shared the same _CHIEF_POSITIONS list.
        db = _seed_db()
        out = await OperationalRankService(db).seed_defaults("org-1")
        by_code = {r.rank_code: r for r in out}
        chief = by_code["fire_chief"]
        deputy = by_code["deputy_chief"]
        assert chief.eligible_positions == deputy.eligible_positions
        assert chief.eligible_positions is not deputy.eligible_positions
        chief.eligible_positions.append("mutated")
        assert "mutated" not in deputy.eligible_positions

    async def test_concurrent_first_seed_rolls_back_instead_of_500(self):
        # Regression: two concurrent first-loads for a brand-new org can both
        # pass the count==0 check; the loser's flush hits the unique
        # constraint. Must return [] rather than let an IntegrityError escape
        # as an uncaught 500.
        db = _seed_db()
        db.flush = AsyncMock(side_effect=IntegrityError("stmt", {}, Exception("dup")))

        out = await OperationalRankService(db).seed_defaults("org-1")

        assert out == []
        db.refresh.assert_not_called()

    async def test_concurrent_first_seed_uses_savepoint_not_full_rollback(self):
        # A plain session-wide db.rollback() here would expire every object
        # in the request's identity map, including `current_user` loaded
        # earlier by get_current_user on the same request-scoped session --
        # the endpoint's next access to current_user.organization_id would
        # then need an implicit refresh outside the async greenlet context
        # and raise MissingGreenlet (the same bug class as the
        # reopen-attendance 500). The fix must use a SAVEPOINT
        # (begin_nested), which only expires objects modified within it, and
        # must never call the full session rollback() directly.
        db = _seed_db()
        db.flush = AsyncMock(side_effect=IntegrityError("stmt", {}, Exception("dup")))
        db.rollback = AsyncMock()

        out = await OperationalRankService(db).seed_defaults("org-1")

        assert out == []
        db.begin_nested.assert_called_once()
        db.rollback.assert_not_awaited()


class TestCrud:
    async def test_create_rejects_duplicate_code(self):
        db = _db([_one(SimpleNamespace(id="r1"))])  # existing found
        data = RankCreate(rank_code="captain", display_name="Captain")
        with pytest.raises(ValueError, match="already exists"):
            await OperationalRankService(db).create_rank(data, "org-1")
        db.commit.assert_not_awaited()

    async def test_create_succeeds(self):
        db = _db([_one(None)])  # no duplicate
        data = RankCreate(
            rank_code="captain", display_name="Captain", eligible_positions=["officer"]
        )
        rank = await OperationalRankService(db).create_rank(data, "org-1")
        assert rank.rank_code == "captain"
        assert rank.organization_id == "org-1"
        db.commit.assert_awaited()

    async def test_update_missing_returns_none(self):
        db = _db([_one(None)])  # get_rank -> None
        out = await OperationalRankService(db).update_rank(
            "r1", RankUpdate(display_name="X"), "org-1"
        )
        assert out is None

    async def test_update_applies_only_set_fields(self):
        rank = SimpleNamespace(
            id="r1", rank_code="captain", display_name="Captain", sort_order=3
        )
        db = _db([_one(rank)])  # get_rank
        out = await OperationalRankService(db).update_rank(
            "r1", RankUpdate(display_name="Senior Captain"), "org-1"
        )
        assert out.display_name == "Senior Captain"
        assert out.rank_code == "captain"  # untouched (exclude_unset)
        assert out.sort_order == 3

    async def test_update_rejects_duplicate_code(self):
        rank = SimpleNamespace(
            id="r1", rank_code="station_captain", display_name="Station Captain"
        )
        # get_rank -> rank, then duplicate lookup -> a different rank
        db = _db([_org_lock(), _one(rank), _one(SimpleNamespace(id="r2"))])
        with pytest.raises(ValueError, match="already exists"):
            await OperationalRankService(db).update_rank(
                "r1", RankUpdate(rank_code="lieutenant"), "org-1"
            )

    async def test_assigned_rank_code_rename_migrates_members(self):
        # A custom rank: a built-in one's code cannot change (see
        # test_built_in_rank_code_change_is_refused).
        rank = SimpleNamespace(
            id="r1", rank_code="station_captain", display_name="Station Captain"
        )
        db = _db([_org_lock(), _one(rank), _one(None), *_rename_moves()])

        out = await OperationalRankService(db).update_rank(
            "r1", RankUpdate(rank_code="company_captain"), "org-1"
        )

        migration = db.execute.await_args_list[3].args[0]
        compiled = migration.compile(compile_kwargs={"literal_binds": True})
        sql = str(compiled)
        assert "UPDATE users SET rank='company_captain'" in sql
        assert "users.organization_id = 'org-1'" in sql
        assert "users.rank = 'station_captain'" in sql
        assert out.rank_code == "company_captain"
        db.commit.assert_awaited_once()

    async def test_a_code_change_locks_the_organization_before_the_rank(self):
        # The hours board's settings save locks the organization, then reads
        # rank codes; taking them the other way round here could deadlock it
        # or let it write the old code back over this rename.
        rank = SimpleNamespace(
            id="r1", rank_code="station_captain", display_name="Station Captain"
        )
        db = _db([_org_lock(), _one(rank), _one(None), *_rename_moves()])

        await OperationalRankService(db).update_rank(
            "r1", RankUpdate(rank_code="company_captain"), "org-1"
        )

        first = str(
            db.execute.await_args_list[0]
            .args[0]
            .compile(compile_kwargs={"literal_binds": True})
        )
        second = str(
            db.execute.await_args_list[1]
            .args[0]
            .compile(compile_kwargs={"literal_binds": True})
        )
        assert "FROM organizations" in first
        assert "FOR UPDATE" in first
        assert "FROM operational_ranks" in second
        assert "FOR UPDATE" in second

    async def test_rank_rename_is_tenant_isolated(self):
        rank = SimpleNamespace(
            id="r1", rank_code="station_captain", display_name="Station Captain"
        )
        db = _db([_org_lock(), _one(rank), _one(None), *_rename_moves()])

        await OperationalRankService(db).update_rank(
            "r1", RankUpdate(rank_code="commander"), "tenant-a"
        )

        migration = db.execute.await_args_list[3].args[0]
        sql = str(migration.compile(compile_kwargs={"literal_binds": True}))
        assert "users.organization_id = 'tenant-a'" in sql

    async def test_rank_rename_rolls_back_member_migration_on_commit_failure(self):
        rank = SimpleNamespace(
            id="r1", rank_code="station_captain", display_name="Station Captain"
        )
        db = _db([_org_lock(), _one(rank), _one(None), *_rename_moves()])
        db.commit.side_effect = RuntimeError("database unavailable")

        with pytest.raises(RuntimeError, match="database unavailable"):
            await OperationalRankService(db).update_rank(
                "r1", RankUpdate(rank_code="commander"), "org-1"
            )

        db.rollback.assert_awaited_once()

    async def test_built_in_rank_code_change_is_refused(self):
        rank = SimpleNamespace(id="r1", rank_code="captain", display_name="Captain")
        db = _db([_org_lock(), _one(rank)])

        with pytest.raises(ValueError, match="built-in rank"):
            await OperationalRankService(db).update_rank(
                "r1", RankUpdate(rank_code="company_captain"), "org-1"
            )

        assert rank.rank_code == "captain"
        assert db.execute.await_count == 2  # the two locks; nothing moved
        db.commit.assert_not_awaited()

    async def test_display_name_rename_preserves_permission_and_shift_keys(self):
        positions = ["captain", "officer"]
        rank = SimpleNamespace(
            id="r1",
            rank_code="captain",
            display_name="Captain",
            eligible_positions=positions,
        )
        db = _db([_one(rank)])
        permissions_before = get_rank_default_permissions(rank.rank_code)

        out = await OperationalRankService(db).update_rank(
            "r1", RankUpdate(display_name="Company Captain"), "org-1"
        )

        assert get_rank_default_permissions(out.rank_code) == permissions_before
        assert out.eligible_positions == positions
        assert db.execute.await_count == 1  # no member migration for a label edit

    async def test_delete_missing_returns_false(self):
        db = _db([_one(None)])
        assert await OperationalRankService(db).delete_rank("r1", "org-1") is False

    async def test_delete_succeeds(self):
        rank = SimpleNamespace(id="r1", rank_code="captain", display_name="Captain")
        # The member count, the org chart seats naming the rank, then the
        # training requirements, saved impact plans and hours board lists.
        db = _db(
            [_one(rank), _scalar(0), _scalars([]), _rows([]), _rows([]), _one(None)]
        )
        assert await OperationalRankService(db).delete_rank("r1", "org-1") is True
        db.delete.assert_awaited()
        db.commit.assert_awaited()

    async def test_delete_rejects_active_or_historical_member_usage(self):
        rank = SimpleNamespace(id="r1", rank_code="captain", display_name="Captain")
        db = _db([_one(rank), _scalar(2)])

        with pytest.raises(ValueError, match="assigned to 2 members.*Reassign"):
            await OperationalRankService(db).delete_rank("r1", "org-1")

        usage_query = db.execute.await_args_list[1].args[0]
        sql = str(usage_query.compile(compile_kwargs={"literal_binds": True}))
        assert "users.organization_id = 'org-1'" in sql
        assert "users.rank = 'captain'" in sql
        # No status/deleted filters: historical references deliberately count.
        assert "status" not in sql.lower()
        assert "deleted_at" not in sql.lower()
        db.delete.assert_not_awaited()
        db.commit.assert_not_awaited()

    async def test_delete_endpoint_returns_visible_assignment_error(self):
        rank = SimpleNamespace(
            id="r1",
            rank_code="captain",
            display_name="Captain",
            description=None,
            sort_order=3,
            is_active=True,
            eligible_positions=[],
        )
        db = _db([_one(rank), _one(rank), _scalar(1)])
        user = SimpleNamespace(organization_id="org-1")

        with pytest.raises(HTTPException) as exc_info:
            await ranks_ep.delete_rank(
                request=MagicMock(client=None, headers={}),
                rank_id=uuid4(),
                db=db,
                current_user=user,
            )

        assert exc_info.value.status_code == 400
        assert "assigned to 1 member" in exc_info.value.detail

    async def test_update_endpoint_returns_renamed_rank_after_member_migration(self):
        rank_id = uuid4()
        org_id = uuid4()
        now = datetime.now()
        rank = SimpleNamespace(
            id=str(rank_id),
            organization_id=str(org_id),
            rank_code="station_captain",
            display_name="Station Captain",
            description=None,
            sort_order=3,
            is_active=True,
            eligible_positions=["captain", "officer"],
            created_at=now,
            updated_at=now,
        )
        db = _db([_one(rank), _org_lock(), _one(rank), _one(None), *_rename_moves()])
        # A rename now clears the grant ceiling at both ends -- the rank being
        # renamed as well as the code it becomes -- so this caller needs the
        # authority for it. The wildcard short-circuits before any query, which
        # is why the `db` script above is unchanged. What is under test here is
        # the member migration, not the ceiling.
        user = SimpleNamespace(
            id=str(uuid4()),
            username="chief",
            organization_id=str(org_id),
            rank=None,
            positions=[SimpleNamespace(permissions=["*"])],
        )

        response = await ranks_ep.update_rank(
            request=MagicMock(client=None, headers={}),
            rank_id=rank_id,
            data=RankUpdate(rank_code="company_captain"),
            db=db,
            current_user=user,
        )

        assert response.rank_code == "company_captain"
        assert response.eligible_positions == ["captain", "officer"]
        db.commit.assert_awaited_once()


class TestReorder:
    async def test_updates_sort_order_for_found_ranks(self):
        r1 = SimpleNamespace(id="r1", sort_order=0)
        r2 = SimpleNamespace(id="r2", sort_order=0)
        # the organization lock, two get_rank lookups, then list_ranks
        db = _db([_org_lock(), _one(r1), _one(r2), _scalars([r1, r2])])
        await OperationalRankService(db).reorder_ranks(
            "org-1", [{"id": "r1", "sort_order": 5}, {"id": "r2", "sort_order": 2}]
        )
        assert r1.sort_order == 5
        assert r2.sort_order == 2
        db.commit.assert_awaited()

    async def test_locks_the_organization_before_any_rank(self):
        # The hours board's settings save holds this lock while it reads every
        # rank with a shared lock; taking ranks first here could deadlock it.
        r1 = SimpleNamespace(id="r1", sort_order=0)
        db = _db([_org_lock(), _one(r1), _scalars([r1])])

        await OperationalRankService(db).reorder_ranks(
            "org-1", [{"id": "r1", "sort_order": 5}]
        )

        first = str(
            db.execute.await_args_list[0]
            .args[0]
            .compile(compile_kwargs={"literal_binds": True})
        )
        assert "FROM organizations" in first
        assert "FOR UPDATE" in first

    def test_reorder_request_is_length_capped(self):
        """PERM-8: the list length is a query count, so it needs a ceiling.

        ``reorder_ranks`` issues one org-scoped ``get_rank`` per item. Before
        the cap the only bound was the 60 MB request-body limit against ~60
        bytes per item.
        """
        item = {"id": str(uuid4()), "sort_order": 0}
        RankReorderRequest(ranks=[item] * MAX_RANKS_PER_REORDER)
        with pytest.raises(ValidationError):
            RankReorderRequest(ranks=[item] * (MAX_RANKS_PER_REORDER + 1))

    def test_reorder_request_still_rejects_an_empty_list(self):
        with pytest.raises(ValidationError):
            RankReorderRequest(ranks=[])


class TestValidateRouteGate:
    """GET /validate backs a settings.manage-gated screen (SettingsPage's rank

    section) but had no server-side permission check of its own — any
    authenticated member could call it directly and see which members have a
    misconfigured rank. Must match its CRUD siblings in this router.
    """

    def test_validate_route_requires_settings_manage(self):
        dep = (
            inspect.signature(ranks_ep.validate_ranks)
            .parameters["current_user"]
            .default
        )
        assert "settings.manage" in dep.dependency.required_permissions


class TestValidateRanks:
    async def test_flags_only_unrecognised_active_ranks(self):
        valid_codes = _rows([("captain",), ("firefighter",)])
        members = _rows(
            [
                SimpleNamespace(
                    id="u1",
                    first_name="Jane",
                    last_name="Doe",
                    preferred_name=None,
                    rank="captain",
                ),
                SimpleNamespace(
                    id="u2",
                    first_name="John",
                    last_name="Roe",
                    preferred_name=None,
                    rank="ghost_rank",
                ),
            ]
        )
        db = _db([valid_codes, members])
        issues = await OperationalRankService(db).validate_ranks("org-1")
        assert issues == [
            {"member_id": "u2", "member_name": "John Roe", "rank_code": "ghost_rank"}
        ]

    async def test_no_issues_when_all_valid(self):
        db = _db(
            [
                _rows([("captain",)]),
                _rows(
                    [
                        SimpleNamespace(
                            id="u1",
                            first_name="Jane",
                            last_name="Doe",
                            preferred_name=None,
                            rank="captain",
                        )
                    ]
                ),
            ]
        )
        assert await OperationalRankService(db).validate_ranks("org-1") == []

    async def test_accepts_builtin_missing_from_older_organization_rows(self):
        db = _db(
            [
                _rows([("captain",)]),
                _rows(
                    [
                        SimpleNamespace(
                            id="u1",
                            first_name="Ed",
                            last_name="Medic",
                            preferred_name=None,
                            rank="emt",
                        )
                    ]
                ),
            ]
        )

        assert await OperationalRankService(db).validate_ranks("org-1") == []
        assert db.execute.await_count == 2

    async def test_accepts_custom_organization_rank(self):
        db = _db(
            [
                _rows([("station_captain",)]),
                _rows(
                    [
                        SimpleNamespace(
                            id="u1",
                            first_name="Sam",
                            last_name="Custom",
                            preferred_name=None,
                            rank="station_captain",
                        )
                    ]
                ),
            ]
        )

        assert await OperationalRankService(db).validate_ranks("org-1") == []

    @pytest.mark.parametrize("legacy_rank", ["Captain", "  captain  "])
    async def test_surfaces_recognizable_noncanonical_legacy_values(self, legacy_rank):
        db = _db(
            [
                _rows([]),
                _rows(
                    [
                        SimpleNamespace(
                            id="u1",
                            first_name="Casey",
                            last_name="Legacy",
                            preferred_name=None,
                            rank=legacy_rank,
                        )
                    ]
                ),
            ]
        )

        assert await OperationalRankService(db).validate_ranks("org-1") == [
            {
                "member_id": "u1",
                "member_name": "Casey Legacy",
                "rank_code": legacy_rank,
            }
        ]

    async def test_surfaces_truly_unknown_value(self):
        db = _db(
            [
                _rows([("station_captain",)]),
                _rows(
                    [
                        SimpleNamespace(
                            id="u1",
                            first_name="Una",
                            last_name="Known",
                            preferred_name=None,
                            rank="ghost_rank",
                        )
                    ]
                ),
            ]
        )

        assert await OperationalRankService(db).validate_ranks("org-1") == [
            {
                "member_id": "u1",
                "member_name": "Una Known",
                "rank_code": "ghost_rank",
            }
        ]


class TestParamedicIsNotARankGrant:
    """A medic seat is earned by a licence, not conferred by stripes.

    Promoting an officer does not make them a paramedic. Granting the seat from
    a rank would put every holder of that rank on the medic roster with no card
    behind them -- the "cleared on paper" problem the certification path exists
    to close -- so ``paramedic`` appears in the position vocabulary and in no
    rank's default grant.

    Asserted against DEFAULT_RANKS rather than through ``seed_defaults`` on
    purpose: this is a property of the registry, true for every agency type and
    independent of how the seed reads or filters it.
    """

    def test_no_seeded_rank_confers_the_medic_seat(self):
        offenders = {
            code: positions
            for code, _label, _order, positions in DEFAULT_RANKS
            if "paramedic" in (positions or [])
        }
        assert offenders == {}, (
            "these ranks would confer a paramedic seat with no certification "
            f"behind it: {sorted(offenders)}"
        )

    def test_the_ems_seat_is_still_rank_grantable(self):
        # The counterpart: EMS *is* something a rank confers -- the change is
        # about the medic licence specifically, not about narrowing EMS.
        granting = {
            code
            for code, _label, _order, positions in DEFAULT_RANKS
            if "ems" in (positions or [])
        }
        assert granting, "no rank grants the EMS seat any more"


if __name__ == "__main__":  # pragma: no cover
    raise SystemExit(pytest.main([__file__, "-v"]))


class TestSeedSetFollowsAgencyType:
    """An EMS-only service has no firefighters, and never will.

    Firefighter and EMT are independent ranks, not two rungs of one ladder:
    a member may hold either without the other. An EMS-only agency has the
    same officer ladder as anyone else and no fire line at all, so seeding it
    "Firefighter" hands it a rank nobody there can ever hold.

    This only gets one chance to be right. ``seed_defaults`` fires solely into
    an empty table, so whatever it writes on day one is what the department
    lives with unless somebody edits the list by hand.
    """

    async def test_ems_only_is_not_seeded_a_firefighter_rank(self):
        db = _seed_db("ems_only")
        out = await OperationalRankService(db).seed_defaults("org-1")
        codes = {r.rank_code for r in out}
        assert "firefighter" not in codes
        assert "emt" in codes, "an EMS agency still needs its line rank"

    async def test_ems_only_keeps_the_whole_officer_ladder(self):
        db = _seed_db("ems_only")
        out = await OperationalRankService(db).seed_defaults("org-1")
        codes = {r.rank_code for r in out}
        for officer in (
            "fire_chief",
            "deputy_chief",
            "assistant_chief",
            "captain",
            "lieutenant",
        ):
            assert officer in codes, f"EMS agencies have {officer} too"

    async def test_ems_only_relabels_the_fire_specific_names(self):
        db = _seed_db("ems_only")
        out = await OperationalRankService(db).seed_defaults("org-1")
        by_code = {r.rank_code: r for r in out}
        # The code is shared so it keys the same permissions everywhere; only
        # what the department reads on screen changes.
        assert by_code["fire_chief"].display_name == "Chief"
        assert by_code["engineer"].display_name == "Driver / Operator"

    async def test_fire_department_still_gets_both_line_ranks(self):
        db = _seed_db("fire_department")
        out = await OperationalRankService(db).seed_defaults("org-1")
        codes = {r.rank_code for r in out}
        # Neither implies the other; a fire department runs EMS too and needs
        # to be able to record a member who is one, the other, or both.
        assert {"firefighter", "emt"} <= codes

    async def test_combined_matches_fire(self):
        assert default_ranks_for("fire_ems_combined") == default_ranks_for(
            "fire_department"
        )

    @pytest.mark.parametrize("org_type", [None, "", "something_new"])
    def test_unknown_agency_type_falls_back_to_the_full_set(self, org_type):
        # Seeding too few is the worse failure: a department that is missing a
        # rank has no indication anything is absent, whereas a spare one is
        # visible in the editor and deletable.
        assert default_ranks_for(org_type) == default_ranks_for("fire_department")

    def test_every_seeded_code_is_a_known_rank_code(self):
        """A per-agency label override must never invent a new code.

        Codes key the permission registry and the shift-eligibility fallback,
        so a code seeded for one agency and unknown elsewhere would confer
        nothing — the EMT bug, re-created per agency type.
        """
        known = {code for code, _l, _o, _p in DEFAULT_RANKS}
        for org_type in ("fire_department", "fire_ems_combined", "ems_only"):
            for code, _label, _order, _positions in default_ranks_for(org_type):
                assert code in known, f"{org_type} seeds unknown rank code {code!r}"


class TestDefaultPermissionCountIsReported:
    """The editor cannot warn about a rank that grants nothing unless it is told.

    ``RankResponse.default_permission_count`` resolves from the code-level
    registry keyed by ``rank_code``, not from the stored row, so it is the only
    thing that distinguishes a seeded rank from one a department invented for
    itself. The two properties that matter are asserted here rather than left
    to the frontend: that a seeded code reports a non-zero count, and that an
    unknown one reports 0 instead of raising.
    """

    @staticmethod
    def _response(rank_code: str) -> RankResponse:
        return RankResponse(
            id=uuid4(),
            organization_id=uuid4(),
            rank_code=rank_code,
            display_name=rank_code.replace("_", " ").title(),
            description=None,
            sort_order=0,
            is_active=True,
            eligible_positions=None,
            created_at=datetime(2026, 1, 1),
            updated_at=datetime(2026, 1, 1),
        )

    @pytest.mark.parametrize("code", [c for c, _l, _o, _p in DEFAULT_RANKS])
    def test_every_seeded_rank_reports_a_count(self, code):
        assert self._response(code).default_permission_count > 0

    def test_a_rank_a_department_invented_reports_zero(self):
        # Not an error: conferring nothing is the documented design for a
        # custom rank. Reporting it is what lets the editor say so.
        assert self._response("battalion_chief").default_permission_count == 0

    def test_the_count_serializes_under_its_snake_case_name(self):
        """The frontend reads ``default_permission_count`` off the JSON.

        ``UTCResponseBase`` sets no ``alias_generator``, so this response is
        snake_case unlike the camelCase ones — a computed field that started
        serializing under a camelCase alias would leave the badge reading
        ``undefined``, which is falsy but never ``=== 0``, so the warning would
        simply stop appearing with nothing to show for it.
        """
        payload = self._response("emt").model_dump()
        assert payload["default_permission_count"] == len(
            get_rank_default_permissions("emt")
        )


class TestIsKnownRank:
    """The question asked before a rank is stored, not after.

    ``User.rank`` is a plain ``String(100)`` with no foreign key, so any string
    could be written to it. A mistyped one fails silently in the worst possible
    way: it matches no configured rank, so it resolves to no eligible seats and
    no default permissions, and the member simply cannot sign up for anything.
    Nothing tells them why.
    """

    async def test_a_stored_row_is_known(self):
        db = _db([_rows([("custom_rank",)])])
        service = OperationalRankService(db)
        assert await service.is_known_rank("org-1", "custom_rank") is True

    async def test_an_unstored_unseeded_code_is_not(self):
        db = _db([_rows([])])
        service = OperationalRankService(db)
        assert await service.is_known_rank("org-1", "capitan") is False

    @pytest.mark.parametrize("code", sorted({c for c, _l, _o, _p in DEFAULT_RANKS}))
    async def test_every_seed_code_is_known_without_a_stored_row(self, code):
        """The half that would recreate #1833: a department never seeded.

        With no rank rows at all, validating against stored rows alone would
        refuse every rank ``_get_slug_eligibility_map``'s fallback treats as
        valid — the shape of the EMT seat bug: one registry disagreeing with
        another about what exists. A department *with* a ladder is held to it
        (``TestADeletedSeedRungIsRefused``).
        """
        db = _db([_rows([])])
        service = OperationalRankService(db)
        assert await service.is_known_rank("org-1", code) is True

    @pytest.mark.parametrize("blank", ["", "   ", None])
    async def test_a_blank_code_is_not_a_rank(self, blank):
        # Not an error either: clearing a rank is handled a layer up, where an
        # empty value means "no rank" rather than "a bad one".
        db = _db([])
        service = OperationalRankService(db)
        assert await service.is_known_rank("org-1", blank) is False

    async def test_surrounding_whitespace_does_not_change_the_answer(self):
        db = _db([_rows([])])
        service = OperationalRankService(db)
        assert await service.is_known_rank("org-1", "  firefighter  ") is True

    async def test_the_lookup_is_scoped_to_the_organization(self):
        """A rank another department configured is not this one's rank."""
        db = _db([_rows([])])
        service = OperationalRankService(db)
        await service.is_known_rank("org-1", "their_custom_rank")
        clause = str(db.execute.await_args[0][0])
        assert "organization_id" in clause


class TestResolveRankCodeCanonicalizes:
    """Validating a normalized value and storing the original is the bug itself.

    Every consumer of ``User.rank`` is an exact dictionary lookup:
    ``OPERATIONAL_RANKS.get(rank)`` for default permissions, and the slug map
    keyed by ``rank_code`` for eligible seats. So a rank that differs only by
    case or surrounding whitespace resolves to no permissions and no seats —
    the member cannot sign up for anything and nothing says why.

    That is the failure the write-time check exists to prevent, so a check that
    normalizes for the comparison and then lets the caller's spelling be stored
    waves it straight through. ``resolve_rank_code`` returns the spelling to
    store for exactly this reason.
    """

    async def test_surrounding_whitespace_is_stripped_from_what_is_stored(self):
        db = _db([_rows([])])
        service = OperationalRankService(db)
        assert await service.resolve_rank_code("org-1", "  firefighter  ") == (
            "firefighter"
        )

    @pytest.mark.parametrize("spelling", ["Firefighter", "FIREFIGHTER", "FireFighter"])
    async def test_display_casing_resolves_to_the_canonical_code(self, spelling):
        # The prospect conversion UI suggests display-cased values, and MySQL's
        # default collation would have matched a stored row that way anyway.
        # Accepting them is fine; storing them verbatim is not.
        db = _db([_rows([])])
        service = OperationalRankService(db)
        assert await service.resolve_rank_code("org-1", spelling) == "firefighter"

    async def test_a_stored_row_returns_its_own_spelling(self):
        db = _db([_rows([("station_captain",)])])
        service = OperationalRankService(db)
        assert (
            await service.resolve_rank_code("org-1", "STATION_CAPTAIN")
            == "station_captain"
        )

    async def test_an_unknown_code_resolves_to_none(self):
        db = _db([_rows([])])
        service = OperationalRankService(db)
        assert await service.resolve_rank_code("org-1", "fire_cheif") is None

    @pytest.mark.parametrize("blank", ["", "   ", None])
    async def test_a_blank_code_resolves_to_none_without_a_query(self, blank):
        db = _db([])
        service = OperationalRankService(db)
        assert await service.resolve_rank_code("org-1", blank) is None
        db.execute.assert_not_awaited()

    async def test_case_is_folded_in_python_rather_than_by_the_collation(self):
        """MySQL's default collation is case-insensitive; not every backend is.

        Relying on it would make the answer depend on database configuration,
        which is the kind of invisible dependency that only shows up as a
        member who cannot sign up for anything. The ladder is read whole and
        compared folded, so the query carries no rank-code predicate at all.
        """
        db = _db([_rows([("Custom_Rank",)])])
        service = OperationalRankService(db)
        assert await service.resolve_rank_code("org-1", "custom_rank") == (
            "Custom_Rank"
        )
        clause = str(db.execute.await_args[0][0]).lower()
        assert "rank_code =" not in clause
        assert "organization_id" in clause

    @pytest.mark.parametrize(
        "spelling", ["firefighter", " firefighter ", "Firefighter", "FIREFIGHTER"]
    )
    async def test_what_is_stored_actually_grants_the_ranks_permissions(self, spelling):
        """The assertion that would have caught this: end at the grant, not the check.

        A test that only asserts "the value was accepted" passes just as
        happily on a stored `" firefighter "` that grants nothing.
        """
        from app.core.permissions import get_rank_default_permissions

        db = _db([_rows([])])
        service = OperationalRankService(db)
        stored = await service.resolve_rank_code("org-1", spelling)
        assert get_rank_default_permissions(stored), (
            f"a member stored with rank {stored!r} holds no rank permissions, "
            "which is the silent disqualification this check exists to prevent"
        )


class TestADeletedSeedRungIsRefused:
    """ONBOARD-3: once a department has a ladder, the ladder is the vocabulary.

    Setup lets a department delete seeded rungs, and every rank picker lists
    stored rows only. Honouring a deleted ``firefighter`` on a direct write —
    the member API, a CSV import, prospect conversion — assigned a rank the
    department had removed, with the static grants that come with it.
    """

    async def test_a_seeded_code_missing_from_a_stored_ladder_is_refused(self):
        db = _db([_rows([("fire_chief",), ("captain",)])])
        service = OperationalRankService(db)
        assert await service.resolve_rank_code("org-1", "firefighter") is None

    async def test_a_seeded_code_the_ladder_kept_still_resolves(self):
        db = _db([_rows([("fire_chief",), ("firefighter",)])])
        service = OperationalRankService(db)
        assert await service.resolve_rank_code("org-1", "Firefighter") == (
            "firefighter"
        )

    async def test_an_organization_with_no_ladder_keeps_the_built_ins(self):
        # The #1833 shape: nothing seeded, so refusing the built-ins would
        # refuse every rank the eligibility fallback treats as valid.
        db = _db([_rows([])])
        service = OperationalRankService(db)
        assert await service.resolve_rank_code("org-1", "emt") == "emt"

    async def test_is_known_rank_follows_the_same_rule(self):
        db = _db([_rows([("captain",)])])
        service = OperationalRankService(db)
        assert await service.is_known_rank("org-1", "emt") is False


class TestRankNamesAndCodes:
    """A blank code or name was accepted, and a null reached a NOT NULL column."""

    @pytest.mark.parametrize("field", ["rank_code", "display_name"])
    def test_a_blank_value_is_refused(self, field):
        values = {"rank_code": "captain", "display_name": "Captain", field: "   "}
        with pytest.raises(ValidationError):
            RankCreate(**values)
        with pytest.raises(ValidationError):
            RankUpdate(**{field: "   "})

    def test_surrounding_spaces_are_dropped(self):
        created = RankCreate(rank_code=" captain ", display_name=" Captain ")
        assert (created.rank_code, created.display_name) == ("captain", "Captain")
        assert RankUpdate(display_name=" Captain ").display_name == "Captain"

    @pytest.mark.parametrize(
        "field", ["rank_code", "display_name", "sort_order", "is_active"]
    )
    def test_an_update_refuses_a_null_the_column_cannot_hold(self, field):
        with pytest.raises(ValidationError, match="cannot be null"):
            RankUpdate(**{field: None})

    def test_an_update_may_clear_the_description(self):
        update = RankUpdate(description=None)
        assert update.model_dump(exclude_unset=True) == {"description": None}
