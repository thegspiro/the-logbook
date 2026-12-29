"""The link shortener against a real database.

Covers the three things a department relies on: a link belongs to the
department that made it, the redirect sends a visitor only where a member
pointed it and counts the visit without keeping who they were, and the report
agrees with the clicks that were recorded.
"""

import csv
import importlib.util
import io
import json
import uuid
from datetime import datetime, time, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

import pytest
from fastapi import HTTPException
from sqlalchemy import func, select, text
from starlette.requests import Request

from app.api.public import short_links as public_short_links
from app.api.public.short_links import follow_short_link
from app.api.v1.endpoints.short_links import (
    create_link,
    delete_link,
    export_link_clicks,
    get_link,
    link_stats,
    list_links,
    update_link,
)
from app.models.short_link import ShortLink, ShortLinkClick
from app.models.user import Organization, User, UserStatus
from app.schemas.short_link import ShortLinkCreate, ShortLinkUpdate
from app.services.scheduled_tasks import run_prune_short_link_clicks
from app.services.short_link_service import (
    CLICK_RETENTION_DAYS,
    GENERATED_CODE_ALPHABET,
    GENERATED_CODE_LENGTH,
    ShortLinkService,
)
from app.utils.csv_export import UTF8_BOM

pytestmark = pytest.mark.integration

NEW_YORK = ZoneInfo("America/New_York")
DESTINATION = "https://example.org/open-house?utm=flyer"

IPHONE = (
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 "
    "(KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1"
)
CHROME_WINDOWS = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"
)
PREVIEW_BOT = (
    "facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)"
)


@pytest.fixture(autouse=True)
def _no_rate_limit(monkeypatch):
    # The limiter is shared state in Redis; these tests are about the link.
    async def allow(**_kwargs):
        return False, None

    monkeypatch.setattr(public_short_links, "public_rate_limit", allow)


async def _org(db, label, *, links_on=True):
    org = Organization(
        name=f"{label} FD",
        slug=f"{label.lower()}-{uuid.uuid4().hex[:10]}",
        timezone="America/New_York",
        # A stored True is what marks the module dict as a real configuration.
        settings={"modules": {"training": True, "links": links_on}},
        mailing_country="USA",
    )
    db.add(org)
    await db.flush()
    user = User(
        organization_id=org.id,
        username=f"{label.lower()}-{org.id[:8]}",
        email=f"{label.lower()}-{org.id[:8]}@example.test",
        first_name="Member",
        last_name=label,
        status=UserStatus.ACTIVE,
    )
    db.add(user)
    await db.flush()
    return org, user


@pytest.fixture
async def dept(db_session):
    return await _org(db_session, "Links")


def _code() -> str:
    return f"t-{uuid.uuid4().hex[:12]}"


async def _create(db, user, **fields):
    body = ShortLinkCreate(**{"destination_url": DESTINATION, **fields})
    return await create_link(body=body, db=db, current_user=user)


def _request(
    method="GET",
    user_agent=IPHONE,
    referrer=None,
    ip="203.0.113.7",
) -> Request:
    headers = []
    if user_agent is not None:
        headers.append((b"user-agent", user_agent.encode()))
    if referrer is not None:
        headers.append((b"referer", referrer.encode()))
    return Request(
        {
            "type": "http",
            "method": method,
            "path": "/go/x",
            "headers": headers,
            "query_string": b"",
            "client": (ip, 40000),
        }
    )


async def _clicks(db, link_id):
    rows = await db.execute(
        select(ShortLinkClick).where(ShortLinkClick.link_id == link_id)
    )
    return list(rows.scalars().all())


async def _stored(db, link_id) -> ShortLink:
    row = await db.execute(
        select(ShortLink)
        .where(ShortLink.id == link_id)
        .execution_options(populate_existing=True)
    )
    return row.scalar_one()


class TestCreating:
    async def test_a_generated_code_is_given_when_none_is_chosen(
        self, db_session, dept
    ):
        _, user = dept
        link = await _create(db_session, user, title="Open house")

        assert len(link.code) == GENERATED_CODE_LENGTH
        assert set(link.code) <= set(GENERATED_CODE_ALPHABET)
        assert link.short_path == f"/go/{link.code}"
        assert link.destination_url == DESTINATION
        assert link.title == "Open house"
        assert link.is_active is True
        assert link.is_live is True
        assert link.click_count == 0
        assert link.created_by == str(user.id)

    async def test_a_chosen_code_is_stored_lowercase(self, db_session, dept):
        _, user = dept
        chosen = _code()
        link = await _create(db_session, user, code=f"  {chosen.upper()} ")
        assert link.code == chosen

    async def test_a_code_already_in_use_is_refused(self, db_session, dept):
        _, user = dept
        chosen = _code()
        await _create(db_session, user, code=chosen)
        with pytest.raises(HTTPException) as refused:
            await _create(db_session, user, code=chosen.upper())
        assert refused.value.status_code == 400
        assert "already in use" in refused.value.detail

    async def test_a_code_is_unique_across_departments(self, db_session, dept):
        # The redirect has only the code to go on, so two departments on one
        # installation cannot hold the same one.
        _, user = dept
        _, other_user = await _org(db_session, "Other")
        chosen = _code()
        await _create(db_session, user, code=chosen)
        with pytest.raises(HTTPException) as refused:
            await _create(db_session, other_user, code=chosen)
        assert refused.value.status_code == 400

    async def test_losing_a_race_for_a_code_leaves_the_session_usable(
        self, db_session, dept
    ):
        org, user = dept
        chosen = _code()
        await _create(db_session, user, code=chosen)
        service = ShortLinkService(db_session)
        late = ShortLink(
            organization_id=str(org.id), code=chosen, destination_url=DESTINATION
        )

        assert await service._insert(late) is False
        # The unique key refused it, and the session still answers.
        listed = await list_links(
            search=None, skip=0, limit=100, db=db_session, current_user=user
        )
        assert [item.code for item in listed.items] == [chosen]

    @pytest.mark.parametrize(
        "destination",
        [
            "javascript:alert(1)",
            "ftp://example.org/x",
            "https://bank.example@evil.test",
        ],
    )
    async def test_an_unsafe_destination_is_refused(
        self, db_session, dept, destination
    ):
        _, user = dept
        with pytest.raises(HTTPException) as refused:
            await _create(db_session, user, destination_url=destination)
        assert refused.value.status_code == 400

    async def test_an_expiry_in_the_past_is_refused(self, db_session, dept):
        _, user = dept
        yesterday = datetime.now(timezone.utc) - timedelta(days=1)
        with pytest.raises(HTTPException) as refused:
            await _create(db_session, user, expires_at=yesterday)
        assert refused.value.status_code == 400

    async def test_an_expiry_with_an_offset_is_stored_as_that_moment(
        self, db_session, dept
    ):
        _, user = dept
        link = await _create(db_session, user, expires_at="2090-01-01T20:00:00-05:00")
        row = await _stored(db_session, link.id)
        assert row.expires_at == datetime(2090, 1, 2, 1, 0, tzinfo=timezone.utc)


class TestUpdating:
    async def test_an_omitted_field_is_left_alone_and_a_null_clears(
        self, db_session, dept
    ):
        _, user = dept
        link = await _create(db_session, user, title="Open house")

        moved = await update_link(
            link_id=link.id,
            body=ShortLinkUpdate(destination_url="https://example.org/moved"),
            db=db_session,
            current_user=user,
        )
        assert moved.destination_url == "https://example.org/moved"
        assert moved.title == "Open house"

        cleared = await update_link(
            link_id=link.id,
            body=ShortLinkUpdate(title=None),
            db=db_session,
            current_user=user,
        )
        assert cleared.title is None
        assert cleared.destination_url == "https://example.org/moved"

    async def test_a_null_destination_is_refused_not_ignored(self, db_session, dept):
        _, user = dept
        link = await _create(db_session, user)
        with pytest.raises(HTTPException) as refused:
            await update_link(
                link_id=link.id,
                body=ShortLinkUpdate(destination_url=None),
                db=db_session,
                current_user=user,
            )
        assert refused.value.status_code == 400

    async def test_an_unsafe_new_destination_is_refused(self, db_session, dept):
        _, user = dept
        link = await _create(db_session, user)
        with pytest.raises(HTTPException) as refused:
            await update_link(
                link_id=link.id,
                body=ShortLinkUpdate(destination_url="javascript:alert(1)"),
                db=db_session,
                current_user=user,
            )
        assert refused.value.status_code == 400

    async def test_the_code_cannot_be_changed(self):
        assert "code" not in ShortLinkUpdate.model_fields


class TestADepartmentSeesOnlyItsOwnLinks:
    async def test_another_department_cannot_read_change_or_delete(
        self, db_session, dept
    ):
        _, user = dept
        _, outsider = await _org(db_session, "Outside")
        link = await _create(db_session, user)

        listed = await list_links(
            search=None, skip=0, limit=100, db=db_session, current_user=outsider
        )
        assert listed.items == []
        assert listed.total == 0

        calls = [
            lambda: get_link(link_id=link.id, db=db_session, current_user=outsider),
            lambda: update_link(
                link_id=link.id,
                body=ShortLinkUpdate(destination_url="https://evil.example/"),
                db=db_session,
                current_user=outsider,
            ),
            lambda: delete_link(link_id=link.id, db=db_session, current_user=outsider),
            lambda: link_stats(
                link_id=link.id, days=30, db=db_session, current_user=outsider
            ),
            lambda: export_link_clicks(
                link_id=link.id, db=db_session, current_user=outsider
            ),
        ]
        for call in calls:
            with pytest.raises(HTTPException) as refused:
                await call()
            assert refused.value.status_code == 404

        untouched = await _stored(db_session, link.id)
        assert untouched.destination_url == DESTINATION

    async def test_search_treats_a_wildcard_as_text(self, db_session, dept):
        _, user = dept
        await _create(db_session, user, title="Open house")
        await _create(db_session, user, title="100% volunteer")

        everything = await list_links(
            search="%", skip=0, limit=100, db=db_session, current_user=user
        )
        assert [item.title for item in everything.items] == ["100% volunteer"]


class TestFollowingALink:
    async def test_a_visitor_is_redirected_and_the_visit_is_counted(
        self, db_session, dept
    ):
        _, user = dept
        link = await _create(db_session, user)

        response = await follow_short_link(
            link.code.upper(),
            _request(referrer="https://www.facebook.com/events/42?private=1"),
            db_session,
        )

        assert response.status_code == 302
        assert response.headers["location"] == DESTINATION
        assert response.headers["cache-control"] == "no-store"
        stored = await _stored(db_session, link.id)
        assert stored.click_count == 1
        assert stored.last_clicked_at is not None
        [click] = await _clicks(db_session, link.id)
        assert click.referrer_host == "facebook.com"
        assert (click.device_type, click.browser, click.os) == (
            "mobile",
            "Safari",
            "iOS",
        )
        assert click.organization_id == stored.organization_id

    async def test_nothing_stored_about_a_visit_holds_the_address(
        self, db_session, dept
    ):
        _, user = dept
        link = await _create(db_session, user)
        await follow_short_link(link.code, _request(ip="203.0.113.77"), db_session)

        raw = (
            await db_session.execute(
                text("SELECT * FROM short_link_clicks WHERE link_id = :id"),
                {"id": link.id},
            )
        ).one()
        assert not any("203.0.113.77" in str(value) for value in raw)

    async def test_a_visit_does_not_look_like_an_edit(self, db_session, dept):
        _, user = dept
        link = await _create(db_session, user)
        # Last edited long ago, so a stamp of "now" cannot pass for it.
        await db_session.execute(
            text("UPDATE short_links SET updated_at = :then WHERE id = :id"),
            {"then": datetime(2026, 1, 5, 9, 0, 0), "id": link.id},
        )
        before = (await _stored(db_session, link.id)).updated_at

        await follow_short_link(link.code, _request(), db_session)

        assert (await _stored(db_session, link.id)).updated_at == before

    async def test_a_link_preview_is_recorded_but_not_counted(self, db_session, dept):
        _, user = dept
        link = await _create(db_session, user)

        response = await follow_short_link(
            link.code, _request(user_agent=PREVIEW_BOT), db_session
        )

        assert response.status_code == 302
        assert (await _stored(db_session, link.id)).click_count == 0
        [click] = await _clicks(db_session, link.id)
        assert click.device_type == "bot"

    async def test_a_head_request_redirects_without_counting(self, db_session, dept):
        _, user = dept
        link = await _create(db_session, user)

        response = await follow_short_link(
            link.code, _request(method="HEAD"), db_session
        )

        assert response.status_code == 302
        assert await _clicks(db_session, link.id) == []

    async def test_an_unknown_code_is_not_found(self, db_session):
        response = await follow_short_link(_code(), _request(), db_session)
        assert response.status_code == 404
        assert "location" not in response.headers

    @pytest.mark.parametrize("code", ["a", "../etc", "has space", "x" * 200])
    async def test_a_malformed_code_is_not_found(self, db_session, code):
        response = await follow_short_link(code, _request(), db_session)
        assert response.status_code == 404

    async def test_a_link_switched_off_is_not_found(self, db_session, dept):
        _, user = dept
        link = await _create(db_session, user)
        await update_link(
            link_id=link.id,
            body=ShortLinkUpdate(is_active=False),
            db=db_session,
            current_user=user,
        )

        response = await follow_short_link(link.code, _request(), db_session)

        assert response.status_code == 404
        assert await _clicks(db_session, link.id) == []

    async def test_an_expired_link_is_not_found(self, db_session, dept):
        _, user = dept
        link = await _create(db_session, user)
        row = await _stored(db_session, link.id)
        row.expires_at = datetime.now(timezone.utc) - timedelta(minutes=1)
        await db_session.flush()

        response = await follow_short_link(link.code, _request(), db_session)

        assert response.status_code == 404
        shown = await get_link(link_id=link.id, db=db_session, current_user=user)
        assert shown.is_active is True
        assert shown.is_live is False

    async def test_a_deleted_link_stops_redirecting(self, db_session, dept):
        _, user = dept
        link = await _create(db_session, user)
        await follow_short_link(link.code, _request(), db_session)
        await delete_link(link_id=link.id, db=db_session, current_user=user)

        response = await follow_short_link(link.code, _request(), db_session)

        assert response.status_code == 404
        assert await _clicks(db_session, link.id) == []

    async def test_a_department_with_the_module_off_serves_no_links(self, db_session):
        org, user = await _org(db_session, "Off", links_on=False)
        link = ShortLink(
            organization_id=str(org.id), code=_code(), destination_url=DESTINATION
        )
        db_session.add(link)
        await db_session.flush()

        response = await follow_short_link(link.code, _request(), db_session)

        assert response.status_code == 404
        assert await _clicks(db_session, link.id) == []

    async def test_a_rate_limited_visitor_is_told_to_wait(
        self, db_session, dept, monkeypatch
    ):
        _, user = dept
        link = await _create(db_session, user)

        async def refuse(**_kwargs):
            return True, "rate_limited"

        monkeypatch.setattr(public_short_links, "public_rate_limit", refuse)
        response = await follow_short_link(link.code, _request(), db_session)

        assert response.status_code == 429
        assert response.headers["retry-after"] == "60"
        assert await _clicks(db_session, link.id) == []

    async def test_a_click_that_cannot_be_recorded_still_redirects(
        self, db_session, dept, monkeypatch
    ):
        _, user = dept
        link = await _create(db_session, user)

        async def fail(self, link, **_kwargs):
            raise RuntimeError("clicks table unavailable")

        monkeypatch.setattr(ShortLinkService, "record_click", fail)
        response = await follow_short_link(link.code, _request(), db_session)

        assert response.status_code == 302
        assert response.headers["location"] == DESTINATION


def _local_noon(day) -> datetime:
    return datetime.combine(day, time(12, 0), tzinfo=NEW_YORK)


async def _click(db, link, when, *, device="mobile", host=None, visitor="v1"):
    db.add(
        ShortLinkClick(
            organization_id=link.organization_id,
            link_id=link.id,
            clicked_at=when.astimezone(timezone.utc),
            referrer_host=host,
            device_type=device,
            browser="Other" if device == "bot" else "Safari",
            os="Other" if device == "bot" else "iOS",
            visitor_hash=visitor,
        )
    )
    await db.flush()


class TestTheClickReport:
    async def test_clicks_are_counted_on_the_departments_own_days(
        self, db_session, dept
    ):
        _, user = dept
        link = await _create(db_session, user)
        row = await _stored(db_session, link.id)
        today = datetime.now(NEW_YORK).date()
        yesterday = today - timedelta(days=1)
        # 23:30 in New York is already tomorrow in UTC; it belongs to the
        # department's yesterday all the same.
        late = datetime.combine(yesterday, time(23, 30), tzinfo=NEW_YORK)
        await _click(db_session, row, late, host="facebook.com", visitor="a")
        await _click(db_session, row, _local_noon(yesterday), host=None, visitor="b")
        await _click(
            db_session, row, _local_noon(yesterday), host="facebook.com", visitor="a"
        )
        await _click(
            db_session, row, _local_noon(yesterday), device="desktop", visitor="c"
        )
        await _click(db_session, row, _local_noon(yesterday), device="bot", visitor="z")
        # Outside a 7-day window, inside a 30-day one.
        await _click(
            db_session, row, _local_noon(today - timedelta(days=10)), visitor="d"
        )

        week = await link_stats(
            link_id=link.id, days=7, db=db_session, current_user=user
        )

        assert week.days == 7
        assert [day.date for day in week.series] == [
            today - timedelta(days=offset) for offset in range(6, -1, -1)
        ]
        by_day = {day.date: day.clicks for day in week.series}
        assert by_day[yesterday] == 4
        assert sum(by_day.values()) == 4
        assert week.total_clicks == 4
        assert week.unique_visitors == 3
        assert week.bot_hits == 1
        assert [(r.label, r.clicks) for r in week.referrers] == [
            ("Direct or unknown", 2),
            ("facebook.com", 2),
        ]
        assert [(r.label, r.clicks) for r in week.devices] == [
            ("mobile", 3),
            ("desktop", 1),
        ]
        assert week.retention_days == CLICK_RETENTION_DAYS

        month = await link_stats(
            link_id=link.id, days=30, db=db_session, current_user=user
        )
        assert month.total_clicks == 5
        assert len(month.series) == 30

    async def test_a_link_nobody_followed_reports_zeroes(self, db_session, dept):
        _, user = dept
        link = await _create(db_session, user)

        report = await link_stats(
            link_id=link.id, days=7, db=db_session, current_user=user
        )

        assert report.total_clicks == 0
        assert report.unique_visitors == 0
        assert report.referrers == []
        assert report.devices == []
        assert [day.clicks for day in report.series] == [0] * 7

    async def test_the_export_lists_every_click_without_executable_cells(
        self, db_session, dept
    ):
        _, user = dept
        link = await _create(db_session, user)
        row = await _stored(db_session, link.id)
        today = datetime.now(NEW_YORK).date()
        await _click(db_session, row, _local_noon(today), host="facebook.com")
        # A Referer header is whatever the visitor sends.
        await _click(
            db_session,
            row,
            _local_noon(today) + timedelta(minutes=1),
            host="=cmd|calc",
        )

        response = await export_link_clicks(
            link_id=link.id, db=db_session, current_user=user
        )
        body = "".join([chunk async for chunk in response.body_iterator])
        rows = list(csv.reader(io.StringIO(body.removeprefix(UTF8_BOM))))

        assert response.media_type == "text/csv"
        assert rows[0] == [
            "Clicked at (UTC)",
            "Referring site",
            "Device",
            "Browser",
            "System",
        ]
        assert [r[1] for r in rows[1:]] == ["facebook.com", "'=cmd|calc"]


class TestRetention:
    async def test_old_clicks_are_deleted_and_the_lifetime_total_is_kept(
        self, db_session, dept
    ):
        _, user = dept
        link = await _create(db_session, user)
        row = await _stored(db_session, link.id)
        row.click_count = 2
        now = datetime.now(timezone.utc)
        await _click(
            db_session, row, now - timedelta(days=CLICK_RETENTION_DAYS + 1), visitor="a"
        )
        await _click(
            db_session, row, now - timedelta(days=CLICK_RETENTION_DAYS - 1), visitor="b"
        )

        first = await run_prune_short_link_clicks(db_session)
        second = await run_prune_short_link_clicks(db_session)

        assert first == {"task": "prune_short_link_clicks", "deleted": 1}
        assert second["deleted"] == 0
        kept = await _clicks(db_session, link.id)
        assert [click.visitor_hash for click in kept] == ["b"]
        assert (await _stored(db_session, link.id)).click_count == 2

    async def test_a_backlog_is_deleted_in_batches(self, db_session, dept):
        _, user = dept
        link = await _create(db_session, user)
        row = await _stored(db_session, link.id)
        now = datetime.now(timezone.utc)
        for index in range(5):
            await _click(
                db_session,
                row,
                now - timedelta(days=CLICK_RETENTION_DAYS + 5),
                visitor=f"v{index}",
            )

        deleted = await ShortLinkService(db_session).prune_old_clicks(now, batch_size=2)

        assert deleted == 5
        remaining = await db_session.scalar(
            select(func.count())
            .select_from(ShortLinkClick)
            .where(ShortLinkClick.link_id == link.id)
        )
        assert remaining == 0


def _load_grant_migration():
    (path,) = (Path(__file__).resolve().parents[1] / "alembic/versions").glob(
        "*_d4e371e0032e_*.py"
    )
    spec = importlib.util.spec_from_file_location("grant_links_permissions", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


@pytest.mark.unit
def test_grant_migration_targets_exactly_the_registry_positions():
    from app.core.permissions import DEFAULT_POSITIONS

    migration = _load_grant_migration()
    for permission in migration._PERMISSIONS:
        seeded = {
            slug
            for slug, spec in DEFAULT_POSITIONS.items()
            if permission in spec["permissions"]
        }
        assert set(migration._SLUGS) == seeded, permission


async def _position(db, org_id, name, permissions, *, slug, is_system) -> str:
    position_id = str(uuid.uuid4())
    await db.execute(
        text(
            "INSERT INTO positions (id, organization_id, name, slug, permissions, "
            "is_system) VALUES (:id, :org, :name, :slug, :perms, :sys)"
        ),
        {
            "id": position_id,
            "org": org_id,
            "name": name,
            "slug": slug,
            "perms": json.dumps(list(permissions)),
            "sys": is_system,
        },
    )
    return position_id


async def test_grant_migration_rewrites_only_seeded_rows(db_session):
    migration = _load_grant_migration()
    org, _ = await _org(db_session, "Seeded")
    other, _ = await _org(db_session, "Custom")
    seeded = await _position(
        db_session,
        str(org.id),
        "Communications Officer",
        ["members.view"],
        slug="communications_officer",
        is_system=True,
    )
    # Already holds one of the two: it gains the other, once.
    partial = await _position(
        db_session,
        str(org.id),
        "President",
        ["links.view", "members.view"],
        slug="president",
        is_system=True,
    )
    # Slugs are unique per org, so the department-created one lives in another.
    custom = await _position(
        db_session,
        str(other.id),
        "Communications Officer",
        ["members.view"],
        slug="communications_officer",
        is_system=False,
    )
    captain = await _position(
        db_session,
        str(org.id),
        "Captain",
        ["members.view"],
        slug="captain",
        is_system=True,
    )
    await db_session.flush()

    async def perms(position_id):
        raw = await db_session.scalar(
            text("SELECT permissions FROM positions WHERE id = :id"),
            {"id": position_id},
        )
        return migration._load_permissions(raw)

    for _ in range(2):  # idempotent
        await db_session.run_sync(
            lambda s: migration._rewrite(s.connection(), migration._add)
        )
    assert await perms(seeded) == ["members.view", "links.view", "links.manage"]
    assert await perms(partial) == ["links.view", "members.view", "links.manage"]
    assert await perms(custom) == ["members.view"]
    assert await perms(captain) == ["members.view"]

    await db_session.run_sync(
        lambda s: migration._rewrite(s.connection(), migration._remove)
    )
    assert await perms(seeded) == ["members.view"]
    assert await perms(partial) == ["members.view"]
