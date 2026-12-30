"""Photos placed among the paragraphs of a public website page.

Pinned:

* a photo is shown where its text names it, whole, with the text's description;
* its address answers only while a text on the website names it;
* a text cannot name another department's photo, or one put somewhere else;
* a photo no text names is discarded after a day, and one a draft names is not.
"""

import re
import uuid
from datetime import datetime, timedelta, timezone

import pytest

from app.models.public_site import PublicSitePhoto
from app.services.public_site_elements import TEXT_SWITCHES
from app.services.public_site_photo_service import (
    PublicSitePhotoService,
    prepare_photo,
)
from app.services.public_site_service import PublicSiteService
from tests.test_public_site_draft import DRAFT, _draft
from tests.test_public_site_photos import (
    ADMIN,
    PUBLIC,
    _address,
    _department,
    _file,
    _jpeg,
    _no_cached_logo,
    _officer_id,
    _place,
    _post,
    audited,
    client_for,
)

__all__ = ["_no_cached_logo", "audited", "client_for"]

pytestmark = pytest.mark.integration


async def _upload(db, org) -> PublicSitePhoto:
    return await PublicSitePhotoService(db).add_to_text(
        str(org.id), _officer_id(org), prepare_photo(_jpeg())
    )


def _placed(photo, alt="Engine 2 in the bay") -> str:
    return f"[[photo {photo.id} {alt}]]"


async def _write(db, org, **texts) -> None:
    await PublicSiteService(db).update_settings(str(org.id), texts, _officer_id(org))


async def _status(client, photo) -> int:
    return (await client.get(_address(photo))).status_code


async def _kept(db, photo) -> bool:
    return await db.get(PublicSitePhoto, photo.id, populate_existing=True) is not None


class TestShowingOne:
    async def test_from_the_upload_to_the_page(self, db_session, client_for, audited):
        org = await _department(db_session, show_about=True)
        async with client_for(org, "settings.manage") as client:
            uploaded = await client.post(f"{ADMIN}/text-photos", files=_file())
            assert uploaded.status_code == 201, uploaded.text
            photo_id = uploaded.json()["id"]
            text = f"Before.\n\n[[photo {photo_id} Engine 2 & crew]]\n\nAfter."

            draft = await client.post(DRAFT, json=_draft("about", about_text=text))
            image = re.search(r'<img class="photo[^>]*>', draft.text)
            assert image is not None
            shown = re.search(r'src="([^"]+)"', image.group())
            assert shown is not None
            assert (await client.get(shown.group(1))).status_code == 200

            await _write(db_session, org, about_text=text)
            page = await client.get(f"{PUBLIC}/about")
        assert 'alt="Engine 2 &amp; crew"' in page.text
        order = [
            page.text.index(part) for part in ("Before.", "placed-photo", "After.")
        ]
        assert order == sorted(order)
        assert audited == ["public_site.photo_saved"]

    @pytest.mark.parametrize(("column", "switch"), TEXT_SWITCHES.items())
    async def test_its_address_answers_only_while_its_page_does(
        self, db_session, client_for, column, switch
    ):
        org = await _department(db_session, **({switch: True} if switch else {}))
        photo = await _upload(db_session, org)
        async with client_for(org) as client:
            assert await _status(client, photo) == 404
            await _write(db_session, org, **{column: _placed(photo)})
            assert await _status(client, photo) == 200
            if switch:
                await _write(db_session, org, **{switch: False})
                assert await _status(client, photo) == 404
                await _write(db_session, org, **{switch: True})
            await _write(db_session, org, **{column: "Taken out."})
            assert await _status(client, photo) == 404

    async def test_in_a_news_post_only_once_it_is_published(
        self, db_session, client_for
    ):
        org = await _department(db_session, show_news=True)
        photo = await _upload(db_session, org)
        post = await _post(db_session, org, body=_placed(photo), status="draft")
        async with client_for(org) as client:
            assert await _status(client, photo) == 404
            post.status = "published"
            await db_session.flush()
            assert await _status(client, photo) == 200
            assert (
                "Engine 2 in the bay"
                in (await client.get(f"{PUBLIC}/news/{post.slug}")).text
            )
            assert "[[photo" not in (await client.get(f"{PUBLIC}/news")).text

    async def test_one_no_longer_kept_is_left_out_and_the_preview_says_so(
        self, db_session, client_for
    ):
        org = await _department(db_session, show_about=True)
        photo = await _upload(db_session, org)
        await _write(db_session, org, about_text=_placed(photo))
        await db_session.delete(photo)
        await db_session.flush()
        async with client_for(org, "settings.manage") as client:
            page = await client.get(f"{PUBLIC}/about")
            draft = await client.post(
                DRAFT, json=_draft("about", about_text=_placed(photo))
            )
        assert "placed-photo" not in page.text
        assert "no longer kept" not in page.text
        assert "The photo placed here is no longer kept" in draft.text


class TestPlacingOne:
    async def test_not_another_departments_nor_one_put_elsewhere(self, db_session):
        org = await _department(db_session)
        other = await _department(db_session, slug="other")
        for photo in (
            await _upload(db_session, other),
            await _place(db_session, org, slot="main"),
        ):
            with pytest.raises(ValueError, match="no longer kept"):
                await _write(db_session, org, about_text=_placed(photo))

    async def test_the_upload_needs_the_permission_and_a_photo(
        self, db_session, client_for
    ):
        org = await _department(db_session)
        async with client_for(org, "members.view") as client:
            refused = await client.post(f"{ADMIN}/text-photos", files=_file())
        async with client_for(org, "settings.manage") as client:
            not_one = await client.post(
                f"{ADMIN}/text-photos", files=_file(b"<svg></svg>")
            )
            none = await client.post(f"{ADMIN}/text-photos")
        assert refused.status_code == 403
        assert not_one.status_code == 400
        assert none.status_code == 422


async def test_an_upload_discards_the_old_ones_no_text_names(db_session):
    org = await _department(db_session)
    other = await _department(db_session, slug="other")
    on_a_page, in_a_draft, unnamed = [await _upload(db_session, org) for _ in range(3)]
    elsewhere = await _upload(db_session, other)
    main = await _place(db_session, org, slot="main")
    await _write(db_session, org, about_text=_placed(on_a_page))
    await _post(db_session, org, body=_placed(in_a_draft), status="draft")
    old = datetime.now(timezone.utc) - timedelta(days=2)
    for photo in (on_a_page, in_a_draft, unnamed, elsewhere, main):
        photo.created_at = old
    new = await _upload(db_session, org)
    await _upload(db_session, org)

    assert not await _kept(db_session, unnamed)
    for photo in (on_a_page, in_a_draft, elsewhere, main, new):
        assert await _kept(db_session, photo)


async def test_an_id_no_photo_has_names_no_post(db_session):
    org = await _department(db_session)
    photo = await _upload(db_session, org)
    post = await _post(db_session, org, body=f"Hello.\n\n{_placed(photo)}")
    service = PublicSitePhotoService(db_session)
    assert await service.posts_naming(str(org.id), str(photo.id)) == [post]
    assert await service.posts_naming(str(org.id), str(uuid.uuid4())) == []
