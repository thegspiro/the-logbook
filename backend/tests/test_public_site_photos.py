"""The photos a department puts on its public website."""

import uuid
from datetime import datetime, timedelta, timezone
from io import BytesIO
from types import SimpleNamespace

import pytest
from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient
from PIL import Image
from sqlalchemy import func, select

from app.api.dependencies import get_current_user
from app.api.public import site
from app.api.v1.endpoints import public_site as endpoints
from app.core.database import get_db
from app.models.forms import Form, FormStatus
from app.models.public_site import (
    PublicSitePhoto,
    PublicSitePhotoSlot,
    PublicSitePost,
    PublicSiteSettings,
)
from app.models.user import Organization, User
from app.services import branding_service
from app.services import public_site_photo_service as photo_service
from app.services.public_site_photo_service import (
    PublicSitePhotoService,
    prepare_photo,
)

ADMIN = "/api/v1/public-site"
PUBLIC = "/public-site"


def _jpeg(size=(1000, 500), color="red", **save) -> bytes:
    out = BytesIO()
    Image.new("RGB", size, color).save(out, "JPEG", **save)
    return out.getvalue()


@pytest.mark.unit
class TestPreparingAPhoto:
    def test_two_sizes_and_nothing_but_the_picture(self):
        exif = Image.Exif()
        exif[0x010E] = "Taken at 12 Home Street"
        original = _jpeg((4000, 3000), exif=exif)
        assert b"Home Street" in original

        photo = prepare_photo(original)

        assert (photo.width, photo.height) == (1920, 1440)
        assert photo.small_width == 800
        for copy in (photo.data, photo.small_data):
            assert b"Home Street" not in copy
            assert Image.open(BytesIO(copy)).format == "WEBP"

    def test_a_change_to_either_size_is_a_new_version(self, monkeypatch):
        copies = iter([_jpeg(), _jpeg(color="red"), _jpeg(), _jpeg(color="blue")])
        monkeypatch.setattr(
            photo_service, "optimize_image", lambda *_, **__: next(copies)
        )
        first, second = prepare_photo(b"one"), prepare_photo(b"two")
        assert first.data == second.data
        assert first.digest != second.digest

    def test_what_is_not_a_picture_is_refused_in_plain_words(self):
        with pytest.raises(ValueError, match="could not be read as a photo"):
            prepare_photo(b"\xff\xd8\xff not a jpeg")

    def test_a_picture_with_too_many_pixels_says_so(self, monkeypatch):
        monkeypatch.setattr("app.utils.image_processing.MAX_INPUT_PIXELS", 100)
        with pytest.raises(ValueError, match="megapixels"):
            prepare_photo(_jpeg())


@pytest.mark.unit
def test_every_place_for_a_photo_has_its_switch():
    assert set(site._PHOTO_SWITCHES) == {slot.value for slot in PublicSitePhotoSlot}


@pytest.fixture(autouse=True)
def _no_cached_logo():
    branding_service.reset_branding_cache()
    yield
    branding_service.reset_branding_cache()


def _officer_id(org) -> str:
    return str(uuid.uuid5(uuid.UUID(str(org.id)), "officer"))


async def _department(db, slug="fcvfd", **fields) -> Organization:
    org = Organization(name="Falls Church VFD", slug=slug)
    db.add(org)
    await db.flush()
    db.add(
        User(
            id=_officer_id(org),
            organization_id=str(org.id),
            username=f"officer-{slug}",
            first_name="Pat",
            last_name="Officer",
            email=f"officer@{slug}.example",
        )
    )
    db.add(
        PublicSiteSettings(organization_id=str(org.id), **{"enabled": True, **fields})
    )
    await db.flush()
    return org


async def _post(db, org, **values) -> PublicSitePost:
    post = PublicSitePost(
        organization_id=str(org.id),
        **{
            "title": "Santa visit",
            "slug": "santa-visit",
            "body": "He is coming on the engine.",
            "status": "published",
            "published_at": datetime.now(timezone.utc) - timedelta(hours=1),
            **values,
        },
    )
    db.add(post)
    await db.flush()
    return post


@pytest.fixture
def audited() -> list:
    return []


@pytest.fixture
def client_for(db_session, monkeypatch, audited):
    async def audit(_db, event_type, *_rest, **_kwargs):
        audited.append(event_type)

    async def unlimited():
        return None

    monkeypatch.setattr(endpoints, "log_audit_event", audit)

    def build(org, *permissions: str) -> AsyncClient:
        user = SimpleNamespace(
            id=_officer_id(org),
            organization_id=str(org.id),
            username="officer",
            positions=[SimpleNamespace(permissions=list(permissions))],
            rank=None,
        )
        app = FastAPI()
        app.include_router(endpoints.router, prefix=ADMIN)
        app.include_router(site.preview_router, prefix="/api/v1")
        app.include_router(site.router)
        app.dependency_overrides[get_current_user] = lambda: user
        app.dependency_overrides[get_db] = lambda: db_session
        app.dependency_overrides[site._rate_limit_site] = unlimited
        return AsyncClient(transport=ASGITransport(app=app), base_url="http://test")

    return build


def _file(contents: bytes | None = None):
    return {"file": ("station.jpg", contents or _jpeg(), "image/jpeg")}


async def _place(db, org, **where) -> PublicSitePhoto:
    return await PublicSitePhotoService(db).save(
        str(org.id),
        _officer_id(org),
        alt_text="Our station",
        focus="center",
        picture=prepare_photo(_jpeg()),
        **where,
    )


def _address(photo, size="large") -> str:
    return f"{PUBLIC}/assets/photo/{photo.id}/{size}?v={photo.digest[:12]}"


@pytest.mark.integration
class TestTheEndpoints:
    async def test_add_describe_again_replace_and_remove(
        self, db_session, client_for, audited
    ):
        org = await _department(db_session)
        async with client_for(org, "settings.manage") as client:
            added = await client.put(
                f"{ADMIN}/photos/main",
                files=_file(),
                data={"alt_text": "  Our   station ", "focus": "top"},
            )
            assert added.status_code == 200, added.text
            first = added.json()
            assert (first["alt_text"], first["focus"]) == ("Our station", "top")

            described = await client.put(
                f"{ADMIN}/photos/main", data={"alt_text": "Engine 81"}
            )
            assert described.json()["version"] == first["version"]
            assert described.json()["alt_text"] == "Engine 81"

            replaced = await client.put(
                f"{ADMIN}/photos/main",
                files=_file(_jpeg(color="blue")),
                data={"alt_text": "Engine 81"},
            )
            assert replaced.json()["id"] == first["id"]
            assert replaced.json()["version"] != first["version"]

            listed = await client.get(f"{ADMIN}/photos")
            assert list(listed.json()["photos"]) == ["main"]
            image = await client.get(f"{ADMIN}/photo-images/{first['id']}")
            assert image.headers["content-type"] == "image/webp"

            assert (await client.delete(f"{ADMIN}/photos/main")).status_code == 204
            assert (await client.delete(f"{ADMIN}/photos/main")).status_code == 404
        assert audited == [
            "public_site.photo_saved",
            "public_site.photo_saved",
            "public_site.photo_saved",
            "public_site.photo_deleted",
        ]

    @pytest.mark.parametrize(
        ("path", "files", "data", "status"),
        [
            ("main", True, {"alt_text": "   "}, 400),
            ("main", False, {"alt_text": "No picture yet"}, 400),
            ("main", True, {}, 422),
            ("main", True, {"alt_text": "x" * 201}, 422),
            ("main", True, {"alt_text": "A", "focus": "middle"}, 422),
            ("sidebar", True, {"alt_text": "A"}, 422),
        ],
    )
    async def test_what_is_refused(
        self, db_session, client_for, path, files, data, status
    ):
        org = await _department(db_session)
        async with client_for(org, "settings.manage") as client:
            response = await client.put(
                f"{ADMIN}/photos/{path}", files=_file() if files else None, data=data
            )
        assert response.status_code == status, response.text
        assert await db_session.scalar(select(func.count(PublicSitePhoto.id))) == 0

    async def test_a_file_that_is_not_a_photo_is_refused(self, db_session, client_for):
        org = await _department(db_session)
        async with client_for(org, "settings.manage") as client:
            response = await client.put(
                f"{ADMIN}/photos/main",
                files=_file(b"<svg xmlns='http://www.w3.org/2000/svg'></svg>"),
                data={"alt_text": "A drawing"},
            )
        assert response.status_code == 400
        assert "JPEG, PNG or WebP" in response.json()["detail"]

    async def test_a_file_over_the_limit_is_refused(
        self, db_session, client_for, monkeypatch
    ):
        monkeypatch.setattr(endpoints, "_MAX_PHOTO_BYTES", 1024 * 1024)
        org = await _department(db_session)
        async with client_for(org, "settings.manage") as client:
            response = await client.put(
                f"{ADMIN}/photos/main",
                files=_file(_jpeg() + b"0" * 1024 * 1024),
                data={"alt_text": "A"},
            )
        assert response.status_code == 400
        assert "1 MB or smaller" in response.json()["detail"]

    async def test_every_address_needs_settings_manage(self, db_session, client_for):
        org = await _department(db_session)
        some = uuid.uuid4()
        async with client_for(org, "members.view") as client:
            answers = [
                await client.get(f"{ADMIN}/photos"),
                await client.put(f"{ADMIN}/photos/main", data={"alt_text": "A"}),
                await client.delete(f"{ADMIN}/photos/main"),
                await client.get(f"{ADMIN}/photo-images/{some}"),
                await client.put(f"{ADMIN}/posts/{some}/photo", data={"alt_text": "A"}),
                await client.delete(f"{ADMIN}/posts/{some}/photo"),
                await client.get(f"{ADMIN}/apparatus-preview"),
            ]
        assert {answer.status_code for answer in answers} == {403}

    async def test_another_departments_photos_and_posts_are_out_of_reach(
        self, db_session, client_for
    ):
        org = await _department(db_session)
        other = await _department(db_session, slug="other")
        theirs = await _place(db_session, other, slot="main")
        post = await _post(db_session, other)
        await _place(db_session, other, post_id=str(post.id))
        async with client_for(org, "settings.manage") as client:
            assert (await client.get(f"{ADMIN}/photos")).json() == {"photos": {}}
            for response in (
                await client.get(f"{ADMIN}/photo-images/{theirs.id}"),
                await client.delete(f"{ADMIN}/photos/main"),
                await client.put(
                    f"{ADMIN}/posts/{post.id}/photo",
                    files=_file(),
                    data={"alt_text": "A"},
                ),
                await client.delete(f"{ADMIN}/posts/{post.id}/photo"),
            ):
                assert response.status_code == 404
        assert await db_session.scalar(select(func.count(PublicSitePhoto.id))) == 2

    async def test_a_posts_photo_comes_with_the_post(self, db_session, client_for):
        org = await _department(db_session)
        post = await _post(db_session, org)
        async with client_for(org, "settings.manage") as client:
            saved = await client.put(
                f"{ADMIN}/posts/{post.id}/photo",
                files=_file(),
                data={"alt_text": "Santa on the engine"},
            )
            assert saved.status_code == 200, saved.text
            listed = (await client.get(f"{ADMIN}/posts")).json()["posts"][0]
            one = (await client.get(f"{ADMIN}/posts/{post.id}")).json()
        assert listed["photo"] == one["photo"] == saved.json()

    async def test_the_color_picture(self, db_session, client_for):
        org = await _department(db_session)
        async with client_for(org, "settings.manage") as client:
            good = await client.get(
                f"{ADMIN}/apparatus-preview", params={"apparatus_color": "#CBDD2A"}
            )
            bad = await client.get(
                f"{ADMIN}/apparatus-preview", params={"apparatus_color": "red"}
            )
        assert good.headers["content-type"].startswith("image/svg+xml")
        assert "#cbdd2a" in good.text
        assert bad.status_code == 422


@pytest.mark.integration
class TestTheWebsite:
    @pytest.mark.parametrize("theme", ["classic", "station"])
    async def test_a_photo_is_on_its_page_and_served(
        self, db_session, client_for, theme
    ):
        org = await _department(db_session, theme=theme, show_join=True)
        photo = await _place(db_session, org, slot="join")
        async with client_for(org) as client:
            page = await client.get(f"{PUBLIC}/join")
            large = await client.get(_address(photo))
            small = await client.get(_address(photo, "small"))
        assert _address(photo) in page.text
        assert 'alt="Our station"' in page.text
        assert large.headers["content-type"] == "image/webp"
        assert Image.open(BytesIO(large.content)).width == 1000
        assert Image.open(BytesIO(small.content)).width == 800

    @pytest.mark.parametrize("theme", ["classic", "station"])
    async def test_the_main_photo_is_on_the_home_page(
        self, db_session, client_for, theme
    ):
        org = await _department(db_session, theme=theme)
        photo = await _place(db_session, org, slot="main")
        async with client_for(org) as client:
            page = await client.get(f"{PUBLIC}/")
        assert _address(photo) in page.text

    async def test_a_photo_leaves_with_its_page_or_the_website(
        self, db_session, client_for
    ):
        org = await _department(db_session)
        photo = await _place(db_session, org, slot="about")
        async with client_for(org) as client:
            assert (await client.get(_address(photo))).status_code == 404
            row = await site.PublicSiteService(db_session).settings(str(org.id))
            row.show_about = True
            await db_session.flush()
            assert (await client.get(_address(photo))).status_code == 200
            row.enabled = False
            await db_session.flush()
            assert (await client.get(_address(photo))).status_code == 404

    async def test_the_visit_photo_needs_the_visit_request(
        self, db_session, client_for
    ):
        org = await _department(db_session, show_events=True)
        photo = await _place(db_session, org, slot="visit")
        form = Form(
            organization_id=str(org.id),
            name="Ask us to visit",
            status=FormStatus.PUBLISHED,
            is_public=True,
            public_slug="visit-us",
        )
        db_session.add(form)
        await db_session.flush()
        async with client_for(org) as client:
            assert (await client.get(_address(photo))).status_code == 404
            row = await site.PublicSiteService(db_session).settings(str(org.id))
            row.program_request_form_id = str(form.id)
            await db_session.flush()
            page = await client.get(f"{PUBLIC}/events")
            assert _address(photo) in page.text
            assert (await client.get(_address(photo))).status_code == 200

    async def test_only_the_address_the_pages_give_answers(
        self, db_session, client_for
    ):
        org = await _department(db_session)
        photo = await _place(db_session, org, slot="main")
        base = f"{PUBLIC}/assets/photo/{photo.id}"
        async with client_for(org) as client:
            for path in (
                f"{base}/large",
                f"{base}/large?v=0123456789ab",
                f"{base}/huge?v={photo.digest[:12]}",
                f"{PUBLIC}/assets/photo/nothing/large?v={photo.digest[:12]}",
            ):
                assert (await client.get(path)).status_code == 404

    @pytest.mark.parametrize(
        "hidden",
        [
            {"status": "draft", "published_at": None},
            {"published_at": datetime(2199, 1, 1, tzinfo=timezone.utc)},
        ],
    )
    async def test_a_post_not_on_the_website_keeps_its_photo_to_the_preview(
        self, db_session, client_for, hidden
    ):
        org = await _department(db_session, show_news=True)
        post = await _post(db_session, org, **hidden)
        photo = await _place(db_session, org, post_id=str(post.id))
        async with client_for(org, "settings.manage") as client:
            public = await client.get(_address(photo))
            address = _address(photo).replace(PUBLIC, f"{ADMIN}/preview")
            page = await client.get(f"{ADMIN}/post-preview/{post.id}")
            previewed = await client.get(address)
        assert public.status_code == 404
        assert address in page.text
        assert previewed.status_code == 200
        assert previewed.headers["cache-control"] == "private, no-store"

    async def test_a_published_posts_photo_goes_with_the_news_page(
        self, db_session, client_for
    ):
        org = await _department(db_session, show_news=True, theme="station")
        post = await _post(db_session, org)
        photo = await _place(db_session, org, post_id=str(post.id))
        async with client_for(org) as client:
            for path in ("/", "/news", "/news/santa-visit"):
                assert _address(photo) in (await client.get(f"{PUBLIC}{path}")).text
            assert (await client.get(_address(photo))).status_code == 200
            row = await site.PublicSiteService(db_session).settings(str(org.id))
            row.show_news = False
            await db_session.flush()
            assert (await client.get(_address(photo))).status_code == 404

    async def test_deleting_a_post_deletes_its_photo(self, db_session):
        org = await _department(db_session)
        post = await _post(db_session, org)
        await _place(db_session, org, post_id=str(post.id))
        await db_session.delete(post)
        await db_session.flush()
        assert await db_session.scalar(select(func.count(PublicSitePhoto.id))) == 0
