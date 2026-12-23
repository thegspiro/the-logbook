"""A session minted after a lapse keeps the ids of the rows earlier steps wrote.

App review B25 pass 8, ONB2-12. `/session/stations` and `/session/apparatus`
replace "the rows this step created last time", and know which rows those are
only from the ids the session recorded. A session that idles out mid-setup is
replaced by a fresh one, which carried only the organization id: saving the
stations or apparatus step again after the restart read no previous ids, deleted
nothing and inserted the department's stations (or units) a second time. The
first set was then in no session's list, so no later pass could remove it.

DB-backed: the carry-over reads the earlier session's row.
"""

import uuid
from datetime import datetime, timedelta, timezone
from unittest.mock import AsyncMock, patch

import pytest
from fastapi import HTTPException
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession
from starlette.requests import Request

from app.api.v1.onboarding import (
    ApparatusListRequest,
    ApparatusRequest,
    StationRequest,
    StationsRequest,
    get_or_create_session,
    save_session_apparatus,
    save_session_stations,
)
from app.models.facilities import Facility
from app.models.onboarding import OnboardingSessionModel
from app.models.training import BasicApparatus
from app.models.user import Organization
from app.services.onboarding import OnboardingService

pytestmark = [pytest.mark.integration, pytest.mark.onboarding]


def _request() -> Request:
    return Request(
        {
            "type": "http",
            "method": "POST",
            "path": "/",
            "headers": [],
            "client": ("127.0.0.1", 1),
        }
    )


async def _setup_org_id(db: AsyncSession) -> str:
    """The organization a fresh session adopts: the install's oldest one."""
    org_id = (
        await db.execute(
            select(Organization.id).order_by(Organization.created_at.asc()).limit(1)
        )
    ).scalar_one_or_none()
    if org_id is not None:
        return str(org_id)
    org_id = str(uuid.uuid4())
    await db.execute(
        text(
            "INSERT INTO organizations (id, name, organization_type, slug, timezone) "
            "VALUES (:id, 'Carryover FD', 'fire_department', :slug, 'UTC')"
        ),
        {"id": org_id, "slug": f"carryover-{org_id[:8]}"},
    )
    return org_id


async def _lapsed_session(db: AsyncSession, data: dict) -> OnboardingSessionModel:
    session = OnboardingSessionModel(
        session_id=f"lapsed-{uuid.uuid4().hex}",
        data=data,
        ip_address="127.0.0.1",
        expires_at=datetime.now(timezone.utc) - timedelta(minutes=5),
    )
    db.add(session)
    await db.flush()
    return session


async def _mint(db: AsyncSession) -> OnboardingSessionModel:
    with patch.object(
        OnboardingService, "needs_onboarding", new=AsyncMock(return_value=True)
    ):
        return await get_or_create_session(_request(), db)


class TestStepBookkeepingSurvivesALapse:
    async def test_the_new_session_carries_the_stations_and_apparatus_ids(
        self, db_session: AsyncSession
    ):
        org_id = await _setup_org_id(db_session)
        facility_id = str(uuid.uuid4())
        apparatus_id = str(uuid.uuid4())
        lapsed = await _lapsed_session(
            db_session,
            {
                "csrf_token": "old-token",
                "department": {"organization_id": org_id},
                "stations": {"facility_ids": [facility_id], "count": 1},
                "apparatus": {"apparatus_ids": [apparatus_id], "count": 1},
            },
        )

        fresh = await _mint(db_session)

        assert fresh.session_id != lapsed.session_id
        assert fresh.data["stations"]["facility_ids"] == [facility_id]
        assert fresh.data["apparatus"]["apparatus_ids"] == [apparatus_id]

    async def test_the_old_csrf_token_is_not_carried(self, db_session: AsyncSession):
        org_id = await _setup_org_id(db_session)
        await _lapsed_session(
            db_session,
            {
                "csrf_token": "old-token",
                "department": {"organization_id": org_id},
                "stations": {"facility_ids": [str(uuid.uuid4())], "count": 1},
            },
        )

        fresh = await _mint(db_session)

        assert set(fresh.data) == {"department", "stations"}

    async def test_another_organizations_session_is_not_adopted(
        self, db_session: AsyncSession
    ):
        org_id = await _setup_org_id(db_session)
        await _lapsed_session(
            db_session,
            {
                "department": {"organization_id": str(uuid.uuid4())},
                "stations": {"facility_ids": [str(uuid.uuid4())], "count": 1},
            },
        )

        fresh = await _mint(db_session)

        assert fresh.data["department"]["organization_id"] == org_id
        assert "stations" not in fresh.data


def _at(minute: int) -> str:
    return datetime(2026, 12, 22, 9, minute, tzinfo=timezone.utc).isoformat()


class TestSavedAnswersSurviveALapse:
    """ONB2-11: setup used to finish with defaults after a lapse, in silence."""

    async def test_every_saved_step_is_in_the_new_session(
        self, db_session: AsyncSession
    ):
        org_id = await _setup_org_id(db_session)
        answers = {
            "email": {
                "platform": "gmail",
                "config_encrypted": "ciphertext",
                "saved_at": _at(1),
            },
            "file_storage": {
                "platform": "s3",
                "config_encrypted": "ciphertext-2",
                "saved_at": _at(2),
            },
            "auth": {"platform": "google", "saved_at": _at(3)},
            "it_team": {
                "members": [{"name": "Robin Okafor"}],
                "backup_access": {"email": "backup@example.com"},
                "saved_at": _at(4),
            },
            "modules": {"enabled": ["members", "training"], "saved_at": _at(5)},
            "roles": {"configured": True, "saved_at": _at(6)},
        }
        await _lapsed_session(
            db_session,
            {
                "csrf_token": "old-token",
                "department": {
                    "organization_id": org_id,
                    "name": "Carryover FD",
                    "navigation_layout": "left",
                    "saved_at": _at(0),
                },
                **answers,
            },
        )

        fresh = await _mint(db_session)

        assert {key: fresh.data.get(key) for key in answers} == answers
        assert fresh.data["department"]["navigation_layout"] == "left"
        assert fresh.data["department"]["organization_id"] == org_id
        assert "csrf_token" not in fresh.data

    async def test_the_latest_save_of_a_step_wins(self, db_session: AsyncSession):
        org_id = await _setup_org_id(db_session)
        for platform, minute in (("google", 30), ("microsoft", 10)):
            await _lapsed_session(
                db_session,
                {
                    "department": {"organization_id": org_id},
                    "auth": {"platform": platform, "saved_at": _at(minute)},
                },
            )

        fresh = await _mint(db_session)

        assert fresh.data["auth"]["platform"] == "google"

    async def test_another_setups_credentials_are_not_picked_up(
        self, db_session: AsyncSession
    ):
        await _setup_org_id(db_session)
        await _lapsed_session(
            db_session,
            {
                "department": {"organization_id": str(uuid.uuid4())},
                "email": {
                    "platform": "gmail",
                    "config_encrypted": "ciphertext",
                    "saved_at": _at(1),
                },
            },
        )

        fresh = await _mint(db_session)

        assert "email" not in fresh.data


async def _saved_stations(db: AsyncSession, org_id: str, *names: str) -> list[str]:
    return await OnboardingService(db).replace_onboarding_stations(
        organization_id=org_id,
        stations=[{"name": name} for name in names],
        previous_facility_ids=[],
    )


async def _saved_apparatus(db: AsyncSession, org_id: str, *units: str) -> list[str]:
    return await OnboardingService(db).replace_onboarding_apparatus(
        organization_id=org_id,
        apparatus=[{"unit_number": unit} for unit in units],
        previous_apparatus_ids=[],
    )


async def _station_names(db: AsyncSession, ids: list[str]) -> list[str]:
    rows = await db.execute(select(Facility.name).where(Facility.id.in_(ids)))
    return sorted(rows.scalars())


async def _stations_named(db: AsyncSession, org_id: str, name: str) -> int:
    rows = await db.execute(
        select(Facility.id).where(
            Facility.organization_id == org_id, Facility.name == name
        )
    )
    return len(rows.scalars().all())


async def _unit_numbers(db: AsyncSession, ids: list[str]) -> list[str]:
    rows = await db.execute(
        select(BasicApparatus.unit_number).where(BasicApparatus.id.in_(ids))
    )
    return sorted(rows.scalars())


async def _units_numbered(db: AsyncSession, org_id: str, unit: str) -> int:
    rows = await db.execute(
        select(BasicApparatus.id).where(
            BasicApparatus.organization_id == org_id,
            BasicApparatus.unit_number == unit,
        )
    )
    return len(rows.scalars().all())


async def _save_stations(
    db: AsyncSession, session: OnboardingSessionModel, *names: str
) -> None:
    with patch(
        "app.api.v1.onboarding.validate_session",
        new=AsyncMock(return_value=session),
    ), patch.object(
        OnboardingService, "needs_onboarding", new=AsyncMock(return_value=True)
    ):
        await save_session_stations(
            _request(),
            StationsRequest(stations=[StationRequest(name=name) for name in names]),
            db,
        )


async def _save_apparatus(
    db: AsyncSession, session: OnboardingSessionModel, *units: str
) -> None:
    with patch(
        "app.api.v1.onboarding.validate_session",
        new=AsyncMock(return_value=session),
    ), patch.object(
        OnboardingService, "needs_onboarding", new=AsyncMock(return_value=True)
    ):
        await save_session_apparatus(
            _request(),
            ApparatusListRequest(
                apparatus=[ApparatusRequest(unit_number=unit) for unit in units]
            ),
            db,
        )


class TestAStaleDraftCannotDeleteCarriedRows:
    """A fresh session's save, through the endpoint, against rows an earlier
    session saved and recorded."""

    async def _carried_stations(
        self, db: AsyncSession, *names: str
    ) -> tuple[str, list[str], OnboardingSessionModel]:
        org_id = await _setup_org_id(db)
        marker = uuid.uuid4().hex[:6]
        saved = await _saved_stations(db, org_id, *(f"{n} {marker}" for n in names))
        await _lapsed_session(
            db,
            {
                "department": {"organization_id": org_id},
                "stations": {"facility_ids": saved, "count": len(saved)},
            },
        )
        return marker, saved, await _mint(db)

    async def _carried_apparatus(
        self, db: AsyncSession, *units: str
    ) -> tuple[str, list[str], OnboardingSessionModel]:
        org_id = await _setup_org_id(db)
        marker = uuid.uuid4().hex[:6]
        saved = await _saved_apparatus(db, org_id, *(f"{u}{marker}" for u in units))
        await _lapsed_session(
            db,
            {
                "department": {"organization_id": org_id},
                "apparatus": {"apparatus_ids": saved, "count": len(saved)},
            },
        )
        return marker, saved, await _mint(db)

    async def test_an_empty_station_draft_keeps_the_saved_stations(
        self, db_session: AsyncSession
    ):
        marker, saved, fresh = await self._carried_stations(db_session, "North")

        await _save_stations(db_session, fresh)

        assert await _station_names(db_session, saved) == [f"North {marker}"]

    async def test_a_stale_station_draft_keeps_the_stations_it_never_loaded(
        self, db_session: AsyncSession
    ):
        marker, saved, fresh = await self._carried_stations(
            db_session, "North", "South"
        )

        await _save_stations(db_session, fresh, f"North {marker}")

        org_id = fresh.data["department"]["organization_id"]
        assert await _stations_named(db_session, org_id, f"South {marker}") == 1
        # The station it does name is re-saved, not stacked (ONB2-12).
        assert await _stations_named(db_session, org_id, f"North {marker}") == 1

    async def test_a_kept_station_is_still_protected_on_the_next_save(
        self, db_session: AsyncSession
    ):
        marker, saved, fresh = await self._carried_stations(
            db_session, "North", "South"
        )
        org_id = fresh.data["department"]["organization_id"]

        await _save_stations(db_session, fresh, f"East {marker}")
        await _save_stations(db_session, fresh)

        assert await _stations_named(db_session, org_id, f"North {marker}") == 1
        assert await _stations_named(db_session, org_id, f"South {marker}") == 1
        # The session's own station is still its to clear.
        assert await _stations_named(db_session, org_id, f"East {marker}") == 0

    async def test_an_empty_apparatus_draft_keeps_the_saved_units(
        self, db_session: AsyncSession
    ):
        marker, saved, fresh = await self._carried_apparatus(db_session, "E")

        await _save_apparatus(db_session, fresh)

        assert await _unit_numbers(db_session, saved) == [f"E{marker}"]

    async def test_a_stale_apparatus_draft_keeps_the_units_it_never_loaded(
        self, db_session: AsyncSession
    ):
        marker, saved, fresh = await self._carried_apparatus(db_session, "E", "L")

        await _save_apparatus(db_session, fresh, f"E{marker}")

        org_id = fresh.data["department"]["organization_id"]
        assert await _units_numbered(db_session, org_id, f"L{marker}") == 1
        assert await _units_numbered(db_session, org_id, f"E{marker}") == 1


async def _post_stations(
    db: AsyncSession, session: OnboardingSessionModel, *rows: StationRequest
):
    with patch(
        "app.api.v1.onboarding.validate_session",
        new=AsyncMock(return_value=session),
    ), patch.object(
        OnboardingService, "needs_onboarding", new=AsyncMock(return_value=True)
    ):
        return await save_session_stations(
            _request(), StationsRequest(stations=list(rows)), db
        )


async def _post_apparatus(
    db: AsyncSession, session: OnboardingSessionModel, *rows: ApparatusRequest
):
    with patch(
        "app.api.v1.onboarding.validate_session",
        new=AsyncMock(return_value=session),
    ), patch.object(
        OnboardingService, "needs_onboarding", new=AsyncMock(return_value=True)
    ):
        return await save_session_apparatus(
            _request(), ApparatusListRequest(apparatus=list(rows)), db
        )


class TestAnEditedDraftAfterRenewal:
    """PR #4984 review (Devin 4818807100). After a lapse the wizard's client
    starts a new session and resends the draft. Matching carried rows by name
    alone missed an edit to that very field: a renamed station that kept its
    number failed on the per-organization facility number index, and a renamed
    unnumbered station or a renumbered unit was saved twice. The save response
    now returns each row's record id, the draft sends it back, and a carried
    row the draft identifies is replaced."""

    async def _first_session(self, db: AsyncSession) -> tuple[str, str]:
        org_id = await _setup_org_id(db)
        return org_id, uuid.uuid4().hex[:6]

    async def _renew(self, db: AsyncSession, first: OnboardingSessionModel):
        first.expires_at = datetime.now(timezone.utc) - timedelta(minutes=5)
        await db.flush()
        return await _mint(db)

    async def test_renaming_a_numbered_station_replaces_it(
        self, db_session: AsyncSession
    ):
        org_id, marker = await self._first_session(db_session)
        first = await _lapsed_session(
            db_session, {"department": {"organization_id": org_id}}
        )
        first.expires_at = datetime.now(timezone.utc) + timedelta(minutes=5)
        saved = await _post_stations(
            db_session,
            first,
            StationRequest(name=f"North {marker}", station_number=f"N{marker}"),
        )
        assert saved.record_ids
        assert len(saved.record_ids) == 1
        fresh = await self._renew(db_session, first)

        await _post_stations(
            db_session,
            fresh,
            StationRequest(
                name=f"Northside {marker}",
                station_number=f"N{marker}",
                record_id=saved.record_ids[0],
            ),
        )

        assert await _stations_named(db_session, org_id, f"North {marker}") == 0
        assert await _stations_named(db_session, org_id, f"Northside {marker}") == 1

    async def test_renaming_an_unnumbered_station_replaces_it(
        self, db_session: AsyncSession
    ):
        org_id, marker = await self._first_session(db_session)
        first = await _lapsed_session(
            db_session, {"department": {"organization_id": org_id}}
        )
        first.expires_at = datetime.now(timezone.utc) + timedelta(minutes=5)
        saved = await _post_stations(
            db_session, first, StationRequest(name=f"North {marker}")
        )
        assert saved.record_ids
        fresh = await self._renew(db_session, first)

        await _post_stations(
            db_session,
            fresh,
            StationRequest(name=f"Northside {marker}", record_id=saved.record_ids[0]),
        )

        assert await _stations_named(db_session, org_id, f"North {marker}") == 0
        assert await _stations_named(db_session, org_id, f"Northside {marker}") == 1

    async def test_a_renamed_station_without_its_id_is_refused(
        self, db_session: AsyncSession
    ):
        """A draft from before this change carries no record ids. Without one
        the edit cannot be told from a stale tab overwriting the saved station
        (Devin 4818913633), so it is refused -- with a reload, not a 500 on the
        number index -- and the saved station is left as it was."""
        org_id, marker = await self._first_session(db_session)
        first = await _lapsed_session(
            db_session, {"department": {"organization_id": org_id}}
        )
        first.expires_at = datetime.now(timezone.utc) + timedelta(minutes=5)
        await _post_stations(
            db_session,
            first,
            StationRequest(name=f"North {marker}", station_number=f"N{marker}"),
        )
        fresh = await self._renew(db_session, first)

        with pytest.raises(HTTPException) as refused:
            await _post_stations(
                db_session,
                fresh,
                StationRequest(name=f"Northside {marker}", station_number=f"N{marker}"),
            )

        assert refused.value.status_code == 409
        assert await _stations_named(db_session, org_id, f"North {marker}") == 1
        assert await _stations_named(db_session, org_id, f"Northside {marker}") == 0

    async def test_renumbering_an_apparatus_replaces_it(self, db_session: AsyncSession):
        org_id, marker = await self._first_session(db_session)
        first = await _lapsed_session(
            db_session, {"department": {"organization_id": org_id}}
        )
        first.expires_at = datetime.now(timezone.utc) + timedelta(minutes=5)
        saved = await _post_apparatus(
            db_session, first, ApparatusRequest(unit_number=f"E{marker}")
        )
        assert saved.record_ids
        assert len(saved.record_ids) == 1
        fresh = await self._renew(db_session, first)

        await _post_apparatus(
            db_session,
            fresh,
            ApparatusRequest(unit_number=f"Q{marker}", record_id=saved.record_ids[0]),
        )

        assert await _units_numbered(db_session, org_id, f"E{marker}") == 0
        assert await _units_numbered(db_session, org_id, f"Q{marker}") == 1

    async def test_an_id_the_session_does_not_hold_is_ignored(
        self, db_session: AsyncSession
    ):
        """Pitfall #14c: a record id from the client is honoured only when the
        session carries it. A station no session recorded is left alone."""
        org_id, marker = await self._first_session(db_session)
        untracked = await _saved_stations(db_session, org_id, f"Training {marker}")
        first = await _lapsed_session(
            db_session, {"department": {"organization_id": org_id}}
        )
        first.expires_at = datetime.now(timezone.utc) + timedelta(minutes=5)
        await _post_stations(db_session, first, StationRequest(name=f"North {marker}"))
        fresh = await self._renew(db_session, first)

        await _post_stations(
            db_session,
            fresh,
            StationRequest(name=f"East {marker}", record_id=untracked[0]),
        )

        assert await _station_names(db_session, untracked) == [f"Training {marker}"]
        assert await _stations_named(db_session, org_id, f"North {marker}") == 1
        assert await _stations_named(db_session, org_id, f"East {marker}") == 1


class TestOneSubmittedRowMatchesOneSavedRow:
    """PR #4984 review (Devin 4818854650). North is saved as station 1; another
    tab adds South as station 2. The first tab's session lapses and it resends
    North renumbered to 2. Matching by name or number marked North (by name)
    and South (by number) for replacement, so South was deleted and only North
    was recreated. A row now resolves to at most one saved station, and a
    number already held by a station the save is not replacing is refused."""

    async def _north_then_south(self, db: AsyncSession):
        org_id = await _setup_org_id(db)
        marker = uuid.uuid4().hex[:6]
        first = await _lapsed_session(db, {"department": {"organization_id": org_id}})
        first.expires_at = datetime.now(timezone.utc) + timedelta(minutes=5)
        first.created_at = datetime.now(timezone.utc) - timedelta(minutes=20)
        await db.flush()
        north = await _post_stations(
            db,
            first,
            StationRequest(name=f"North {marker}", station_number=f"1-{marker}"),
        )
        assert north.record_ids
        # The second tab: a session of its own, which carries North.
        second = await _mint(db)
        second.created_at = datetime.now(timezone.utc) - timedelta(minutes=10)
        await db.flush()
        await _post_stations(
            db,
            second,
            StationRequest(name=f"South {marker}", station_number=f"2-{marker}"),
        )
        second.expires_at = datetime.now(timezone.utc) - timedelta(minutes=1)
        first.expires_at = datetime.now(timezone.utc) - timedelta(minutes=1)
        await db.flush()
        renewed = await _mint(db)
        return org_id, marker, north.record_ids[0], renewed

    async def _assert_both_remain(self, db: AsyncSession, org_id: str, marker: str):
        assert await _stations_named(db, org_id, f"North {marker}") == 1
        assert await _stations_named(db, org_id, f"South {marker}") == 1
        south = await db.execute(
            select(Facility.facility_number).where(
                Facility.organization_id == org_id,
                Facility.name == f"South {marker}",
            )
        )
        assert south.scalar_one() == f"2-{marker}"

    async def test_renumbering_onto_a_saved_station_is_refused(
        self, db_session: AsyncSession
    ):
        org_id, marker, north_id, renewed = await self._north_then_south(db_session)

        with pytest.raises(HTTPException) as refused:
            await _post_stations(
                db_session,
                renewed,
                StationRequest(
                    name=f"North {marker}",
                    station_number=f"2-{marker}",
                    record_id=north_id,
                ),
            )

        assert refused.value.status_code == 409
        assert f"South {marker}" in refused.value.detail
        await self._assert_both_remain(db_session, org_id, marker)

    async def test_a_name_and_number_naming_two_stations_are_refused(
        self, db_session: AsyncSession
    ):
        """The fallback for a draft without ids: the name points at North and
        the number at South, so the row cannot be resolved to one station."""
        org_id, marker, _north_id, renewed = await self._north_then_south(db_session)

        with pytest.raises(HTTPException) as refused:
            await _post_stations(
                db_session,
                renewed,
                StationRequest(name=f"North {marker}", station_number=f"2-{marker}"),
            )

        assert refused.value.status_code == 409
        assert f"South {marker}" in refused.value.detail
        await self._assert_both_remain(db_session, org_id, marker)

    async def test_two_rows_with_one_number_are_refused(self, db_session: AsyncSession):
        org_id, marker = await _setup_org_id(db_session), uuid.uuid4().hex[:6]
        session = await _lapsed_session(
            db_session, {"department": {"organization_id": org_id}}
        )

        with pytest.raises(HTTPException) as refused:
            await _post_stations(
                db_session,
                session,
                StationRequest(name=f"East {marker}", station_number=f"3-{marker}"),
                StationRequest(name=f"West {marker}", station_number=f"3-{marker}"),
            )

        assert refused.value.status_code == 409

    async def test_renumbering_a_unit_onto_a_saved_unit_is_refused(
        self, db_session: AsyncSession
    ):
        """With a record id, the id alone identifies the unit: its new number
        must not also claim, and delete, the saved unit that already has it."""
        org_id, marker = await _setup_org_id(db_session), uuid.uuid4().hex[:6]
        first = await _lapsed_session(
            db_session, {"department": {"organization_id": org_id}}
        )
        first.expires_at = datetime.now(timezone.utc) + timedelta(minutes=5)
        saved = await _post_apparatus(
            db_session,
            first,
            ApparatusRequest(unit_number=f"E{marker}"),
            ApparatusRequest(unit_number=f"L{marker}"),
        )
        assert saved.record_ids
        assert len(saved.record_ids) == 2
        first.expires_at = datetime.now(timezone.utc) - timedelta(minutes=1)
        await db_session.flush()
        renewed = await _mint(db_session)

        with pytest.raises(HTTPException) as refused:
            await _post_apparatus(
                db_session,
                renewed,
                ApparatusRequest(
                    unit_number=f"L{marker}", record_id=saved.record_ids[0]
                ),
            )

        assert refused.value.status_code == 409
        assert await _units_numbered(db_session, org_id, f"E{marker}") == 1
        assert await _units_numbered(db_session, org_id, f"L{marker}") == 1


class TestSharedStationNames:
    """PR #4984 review (Devin 4818891090). Station names need not be unique. A
    draft without ids holding North #1 and North #2 was refused after a
    renewal: each name matched both saved stations while each number matched
    one. A row whose name and number both match resolves to the station the
    two have in common."""

    async def test_an_unchanged_draft_of_two_norths_saves_and_keeps_both(
        self, db_session: AsyncSession
    ):
        org_id, marker = await _setup_org_id(db_session), uuid.uuid4().hex[:6]
        first = await _lapsed_session(
            db_session, {"department": {"organization_id": org_id}}
        )
        first.expires_at = datetime.now(timezone.utc) + timedelta(minutes=5)
        rows = (
            StationRequest(name=f"North {marker}", station_number=f"1-{marker}"),
            StationRequest(name=f"North {marker}", station_number=f"2-{marker}"),
        )
        await _post_stations(db_session, first, *rows)
        first.expires_at = datetime.now(timezone.utc) - timedelta(minutes=1)
        await db_session.flush()
        renewed = await _mint(db_session)

        await _post_stations(db_session, renewed, *rows)

        numbers = await db_session.execute(
            select(Facility.facility_number).where(
                Facility.organization_id == org_id,
                Facility.name == f"North {marker}",
            )
        )
        assert sorted(numbers.scalars()) == [f"1-{marker}", f"2-{marker}"]

    async def test_a_name_alone_naming_two_different_stations_is_refused(
        self, db_session: AsyncSession
    ):
        """No number to tell them apart: the row cannot be resolved to one, and
        neither saved North is deleted."""
        org_id, marker = await _setup_org_id(db_session), uuid.uuid4().hex[:6]
        first = await _lapsed_session(
            db_session, {"department": {"organization_id": org_id}}
        )
        first.expires_at = datetime.now(timezone.utc) + timedelta(minutes=5)
        await _post_stations(
            db_session,
            first,
            StationRequest(name=f"North {marker}", station_number=f"1-{marker}"),
            StationRequest(name=f"North {marker}", station_number=f"2-{marker}"),
        )
        first.expires_at = datetime.now(timezone.utc) - timedelta(minutes=1)
        await db_session.flush()
        renewed = await _mint(db_session)

        with pytest.raises(HTTPException) as refused:
            await _post_stations(
                db_session, renewed, StationRequest(name=f"North {marker}")
            )

        assert refused.value.status_code == 409
        assert await _stations_named(db_session, org_id, f"North {marker}") == 2


class TestARowWithoutAnIdOnlyReplays:
    """PR #4984 review (Devin 4818913633). A stale tab without ids sent
    "North #2, 40 Oak St"; after a renewal it matched the saved "North #2,
    20 Main St" by name and number, and that station was overwritten. The rule
    now: only a carried record id gives leave to edit a carried row. A row
    without one is "the same row" only as an unchanged replay, which leaves
    the saved row as it is; one that shares a name or number with a saved row
    but differs in any field it saves is refused."""

    async def _renewed_after(self, db: AsyncSession, *rows):
        org_id = await _setup_org_id(db)
        first = await _lapsed_session(db, {"department": {"organization_id": org_id}})
        first.expires_at = datetime.now(timezone.utc) + timedelta(minutes=5)
        if isinstance(rows[0], ApparatusRequest):
            saved = await _post_apparatus(db, first, *rows)
        else:
            saved = await _post_stations(db, first, *rows)
        first.expires_at = datetime.now(timezone.utc) - timedelta(minutes=1)
        await db.flush()
        return org_id, saved.record_ids, await _mint(db)

    async def test_a_changed_address_without_an_id_is_refused(
        self, db_session: AsyncSession
    ):
        marker = uuid.uuid4().hex[:6]
        org_id, saved_ids, renewed = await self._renewed_after(
            db_session,
            StationRequest(
                name=f"North {marker}",
                station_number=f"2-{marker}",
                address="20 Main St",
            ),
        )

        with pytest.raises(HTTPException) as refused:
            await _post_stations(
                db_session,
                renewed,
                StationRequest(
                    name=f"North {marker}",
                    station_number=f"2-{marker}",
                    address="40 Oak St",
                ),
            )

        assert refused.value.status_code == 409
        assert "remove this row" in refused.value.detail.lower()
        assert "reload" not in refused.value.detail.lower()
        stored = await db_session.execute(
            select(Facility.id, Facility.address_line1).where(
                Facility.organization_id == org_id,
                Facility.name == f"North {marker}",
            )
        )
        assert stored.all() == [(saved_ids[0], "20 Main St")]

    async def test_an_unchanged_replay_leaves_both_norths_untouched(
        self, db_session: AsyncSession
    ):
        marker = uuid.uuid4().hex[:6]
        rows = (
            StationRequest(
                name=f"North {marker}",
                station_number=f"1-{marker}",
                address="20 Main St",
            ),
            StationRequest(name=f"North {marker}", station_number=f"2-{marker}"),
        )
        org_id, saved_ids, renewed = await self._renewed_after(db_session, *rows)

        response = await _post_stations(db_session, renewed, *rows)

        # The same records, not deleted and created again; and the draft is
        # handed their ids, so a later edit is allowed.
        assert response.record_ids == saved_ids
        stored = await db_session.execute(
            select(Facility.id).where(
                Facility.organization_id == org_id,
                Facility.name == f"North {marker}",
            )
        )
        assert sorted(stored.scalars()) == sorted(saved_ids)

    async def test_a_changed_unit_without_an_id_is_refused(
        self, db_session: AsyncSession
    ):
        marker = uuid.uuid4().hex[:6]
        org_id, saved_ids, renewed = await self._renewed_after(
            db_session, ApparatusRequest(unit_number=f"E{marker}", min_staffing=4)
        )

        with pytest.raises(HTTPException) as refused:
            await _post_apparatus(
                db_session,
                renewed,
                ApparatusRequest(unit_number=f"E{marker}", min_staffing=2),
            )

        assert refused.value.status_code == 409
        stored = await db_session.execute(
            select(BasicApparatus.id, BasicApparatus.min_staffing).where(
                BasicApparatus.organization_id == org_id,
                BasicApparatus.unit_number == f"E{marker}",
            )
        )
        assert stored.all() == [(saved_ids[0], 4)]

    async def test_a_refused_unit_names_where_units_are_edited(
        self, db_session: AsyncSession
    ):
        """Units are edited under Operations, Apparatus after setup; the
        message once sent the owner to Scheduling, which has no unit editor."""
        marker = uuid.uuid4().hex[:6]
        _org_id, _saved_ids, renewed = await self._renewed_after(
            db_session, ApparatusRequest(unit_number=f"E{marker}", min_staffing=4)
        )

        with pytest.raises(HTTPException) as refused:
            await _post_apparatus(
                db_session,
                renewed,
                ApparatusRequest(unit_number=f"E{marker}", min_staffing=2),
            )

        assert refused.value.status_code == 409
        assert "under Operations, Apparatus after setup" in refused.value.detail
        assert "Scheduling" not in refused.value.detail

    async def test_an_unchanged_unit_replay_leaves_the_unit_untouched(
        self, db_session: AsyncSession
    ):
        marker = uuid.uuid4().hex[:6]
        row = ApparatusRequest(
            unit_number=f"E{marker}", min_staffing=3, positions=["officer", "driver"]
        )
        org_id, saved_ids, renewed = await self._renewed_after(db_session, row)

        response = await _post_apparatus(db_session, renewed, row)

        assert response.record_ids == saved_ids
        assert await _units_numbered(db_session, org_id, f"E{marker}") == 1
