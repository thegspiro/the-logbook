"""Imported sign-ups over HTTP: shifts are for scheduling managers and events
for event managers (owner decision D, 2026-12-28).

Each route takes either permission, so the kind has to be checked again inside:
an event manager must not list, settle, record, cover or reopen a shift
sign-up, and the other way round.
"""

import uuid
from collections.abc import AsyncGenerator
from datetime import timedelta
from types import SimpleNamespace
from typing import Any

import pytest
from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient
from sqlalchemy import select, text

from app.api.dependencies import get_current_user, get_request_enabled_modules
from app.api.v1.endpoints import signup_reviews
from app.core.database import get_db
from app.models.audit import AuditLog
from app.models.historical_import import ImportedSignupReview
from app.models.user import User
from tests.test_historical_import import _uid
from tests.test_imported_signups import _at

pytestmark = [pytest.mark.integration]


async def _member(db, org: str, first: str) -> str:
    user_id = _uid()
    db.add(
        User(
            id=user_id,
            organization_id=org,
            username=f"u-{user_id[:8]}",
            email=f"{user_id[:8]}@example.com",
            first_name=first,
            last_name="Tester",
        )
    )
    await db.flush()
    return user_id


async def _officer(db, org: str, permission: str) -> User:
    user_id = await _member(db, org, "Pat")
    position = str(uuid.uuid4())
    await db.execute(
        text(
            "INSERT INTO positions (id, organization_id, name, slug, permissions) "
            "VALUES (:id, :org, :name, :name, :permissions)"
        ),
        {
            "id": position,
            "org": org,
            "name": f"p-{position[:8]}",
            "permissions": f'["{permission}"]',
        },
    )
    await db.execute(
        text("INSERT INTO user_positions (user_id, position_id) VALUES (:u, :p)"),
        {"u": user_id, "p": position},
    )
    await db.flush()
    user = await db.get(User, user_id)
    await db.refresh(user, ["positions"])
    return user


@pytest.fixture
async def bench(db_session) -> AsyncGenerator[Any]:
    db = db_session
    org = _uid()
    await db.execute(
        text(
            "INSERT INTO organizations (id, name, organization_type, slug, timezone) "
            "VALUES (:id, 'Signup Dept', 'fire_department', :slug, 'UTC')"
        ),
        {"id": org, "slug": f"org-{org[:8]}"},
    )
    member = await _member(db, org, "Bob")
    rows = {}
    for kind in ("shift", "event"):
        row = ImportedSignupReview(
            organization_id=org,
            source_system="legacy",
            seat_key=f"seat:{kind}",
            kind=kind,
            status="open",
            user_id=member,
            activity=f"Past {kind}",
            title="Driver",
            starts_at=_at(2, 12),
            ends_at=_at(2, 22),
        )
        db.add(row)
        rows[kind] = row
    await db.flush()
    officers = {
        "shift": await _officer(db, org, "scheduling.manage"),
        "event": await _officer(db, org, "events.manage"),
        "none": await _officer(db, org, "members.view"),
    }
    who = {"user": officers["shift"]}
    app = FastAPI()
    app.include_router(signup_reviews.router, prefix="/signup-reviews")

    async def _db():
        yield db

    async def _me():
        return who["user"]

    app.dependency_overrides[get_db] = _db
    app.dependency_overrides[get_current_user] = _me
    enabled = {"modules": frozenset({"scheduling"})}
    app.dependency_overrides[get_request_enabled_modules] = lambda: enabled["modules"]
    async with AsyncClient(
        transport=ASGITransport(app=app), base_url="http://test"
    ) as client:
        yield SimpleNamespace(
            db=db,
            client=client,
            member=member,
            officers=officers,
            rows={k: str(r.id) for k, r in rows.items()},
            switch_off_scheduling=lambda: enabled.update(modules=frozenset()),
            sign_in=lambda kind: who.update(user=officers[kind]),
        )


async def _status(bench, kind) -> str:
    row = await bench.db.get(ImportedSignupReview, bench.rows[kind])
    await bench.db.refresh(row)
    return row.status


@pytest.mark.parametrize(("mine", "theirs"), [("shift", "event"), ("event", "shift")])
class TestEachOfficerHasTheirOwnKind:
    async def test_the_list(self, bench, mine, theirs):
        bench.sign_in(mine)
        params = {"kind": mine, "include_older": True}
        listed = await bench.client.get("/signup-reviews", params=params)
        assert listed.status_code == 200
        assert [i["activity"] for i in listed.json()["items"]] == [f"Past {mine}"]

        refused = await bench.client.get("/signup-reviews", params={"kind": theirs})
        assert refused.status_code == 403

    async def test_answers_to_the_other_kind_change_nothing(self, bench, mine, theirs):
        bench.sign_in(mine)
        url = f"/signup-reviews/{bench.rows[theirs]}"
        times = {
            "start_at": _at(2, 12).isoformat(),
            "end_at": (_at(2, 12) + timedelta(hours=2)).isoformat(),
        }
        for path, body in (
            ("record", times),
            ("covered", {"covered_by_user_id": bench.member}),
            ("reopen", None),
        ):
            answer = await bench.client.post(f"{url}/{path}", json=body)
            assert answer.status_code == 404, path
        bulk = await bench.client.post(
            "/signup-reviews/bulk",
            json={"ids": [bench.rows[theirs]], "action": "dismiss"},
        )
        assert bulk.status_code in (200, 404)
        assert bulk.json().get("changed", 0) == 0
        assert await _status(bench, theirs) == "open"


class TestOverHttp:
    async def test_neither_permission_reaches_any_of_it(self, bench):
        bench.sign_in("none")
        for path in ("?kind=shift", "?kind=event", "/members"):
            answer = await bench.client.get(f"/signup-reviews{path}")
            assert answer.status_code == 403, path

    async def test_an_answer_is_audited_and_taken_back(self, bench):
        bench.sign_in("event")
        bulk = await bench.client.post(
            "/signup-reviews/bulk",
            json={"ids": [bench.rows["event"]], "action": "dismiss", "note": "Old"},
        )
        assert bulk.status_code == 200
        assert bulk.json() == {"changed": 1}
        assert await _status(bench, "event") == "dismissed"

        back = await bench.client.post(f"/signup-reviews/{bench.rows['event']}/reopen")
        assert back.status_code == 200
        assert await _status(bench, "event") == "open"

        logged = (
            await bench.db.scalars(
                select(AuditLog.event_type).where(
                    AuditLog.user_id == str(bench.officers["event"].id)
                )
            )
        ).all()
        assert set(logged) == {"imported_signup_dismissed", "imported_signup_reopened"}

    async def test_reading_a_note_is_audited_without_its_text(self, bench):
        bench.sign_in("event")
        params = {"kind": "event", "include_older": True}
        await bench.client.get("/signup-reviews", params=params)
        row = await bench.db.get(ImportedSignupReview, bench.rows["event"])
        row.status, row.note = "dismissed", "Was in hospital"
        await bench.db.flush()

        async def _reads():
            return (
                await bench.db.scalars(
                    select(AuditLog).where(
                        AuditLog.event_type == "imported_signup_notes_read"
                    )
                )
            ).all()

        assert await _reads() == []
        shown = await bench.client.get(
            "/signup-reviews", params={**params, "view": "settled"}
        )
        assert shown.json()["items"][0]["note"] == "Was in hospital"

        (read,) = await _reads()
        assert read.user_id == str(bench.officers["event"].id)
        assert bench.rows["event"] in str(read.event_data)
        assert "hospital" not in str(read.event_data)

        # Their own is theirs to read.
        row.user_id = str(bench.officers["event"].id)
        await bench.db.flush()
        await bench.client.get("/signup-reviews", params={**params, "view": "settled"})
        assert len(await _reads()) == 1

    async def test_a_time_with_no_zone_is_refused(self, bench):
        answer = await bench.client.post(
            f"/signup-reviews/{bench.rows['shift']}/record",
            json={"start_at": "2016-05-02T12:00", "end_at": "2016-05-02T14:00"},
        )
        assert answer.status_code == 422
        assert await _status(bench, "shift") == "open"

    async def test_shifts_go_when_scheduling_is_switched_off(self, bench):
        bench.switch_off_scheduling()
        listed = await bench.client.get("/signup-reviews?kind=shift")
        assert listed.status_code == 403
        bulk = await bench.client.post(
            "/signup-reviews/bulk",
            json={"ids": [bench.rows["shift"]], "action": "absent"},
        )
        assert bulk.status_code == 403
        assert await _status(bench, "shift") == "open"

        bench.sign_in("event")
        listed = await bench.client.get("/signup-reviews?kind=event")
        assert listed.status_code == 200
