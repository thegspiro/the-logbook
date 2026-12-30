"""A photo being placed in a text while an upload clears out the unplaced ones.

The save checks that the photo is there and the cleanup checks that no text
names it, each before it writes. Two real sessions, since ``db_session`` never
commits and cannot show one transaction to another.
"""

import asyncio
import uuid
from datetime import datetime, timedelta, timezone

import pytest
from sqlalchemy import delete, func, select

from app.core.database import database_manager
from app.models.public_site import PublicSitePhoto, PublicSiteSettings
from app.models.user import Organization
from app.services.public_site_news_service import PublicSiteNewsService
from app.services.public_site_photo_service import (
    PublicSitePhotoService,
    prepare_photo,
)
from app.services.public_site_service import PublicSiteService
from tests.test_public_site_photos import _department, _jpeg, _officer_id

pytestmark = pytest.mark.integration


@pytest.fixture
async def race(_initialize_database):
    """Two sessions, a department and a photo of two days ago in no text."""
    async with (
        database_manager.session_factory() as saver,
        database_manager.session_factory() as uploader,
        database_manager.session_factory() as setup,
    ):
        org = await _department(setup, slug=f"race-{uuid.uuid4().hex[:12]}")
        photo = await PublicSitePhotoService(setup).add_to_text(
            str(org.id), _officer_id(org), prepare_photo(_jpeg())
        )
        photo.created_at = datetime.now(timezone.utc) - timedelta(days=2)
        await setup.commit()
        await setup.refresh(org)
        await setup.refresh(photo)
        setup.expunge_all()
        await setup.rollback()
        try:
            yield saver, uploader, org, str(photo.id)
        finally:
            await saver.rollback()
            await uploader.rollback()
            await setup.execute(delete(Organization).where(Organization.id == org.id))
            await setup.commit()


async def _save_page(db, org, photo_id) -> None:
    await PublicSiteService(db).update_settings(
        str(org.id),
        {"about_text": f"[[photo {photo_id} Engine 2]]"},
        _officer_id(org),
    )


async def _save_post(db, org, photo_id) -> None:
    await PublicSiteNewsService(db).create_post(
        str(org.id),
        {"title": "Santa visit", "body": f"[[photo {photo_id} Engine 2]]"},
        _officer_id(org),
    )


async def _upload_another(db, org) -> None:
    await PublicSitePhotoService(db).add_to_text(
        str(org.id), _officer_id(org), prepare_photo(_jpeg())
    )


async def _read_something(db, org) -> None:
    """Take the transaction's snapshot, as signing the request in does."""
    await db.scalar(
        select(PublicSiteSettings.id).where(
            PublicSiteSettings.organization_id == str(org.id)
        )
    )


async def _kept(db, photo_id) -> bool:
    await db.rollback()
    found = await db.scalar(
        select(func.count())
        .select_from(PublicSitePhoto)
        .where(PublicSitePhoto.id == photo_id)
    )
    return found == 1


@pytest.mark.parametrize("save", [_save_page, _save_post])
async def test_kept_when_its_save_has_not_committed(race, save):
    saver, uploader, org, photo_id = race
    await save(saver, org, photo_id)
    await _upload_another(uploader, org)
    await uploader.commit()
    await saver.commit()
    assert await _kept(uploader, photo_id)


@pytest.mark.parametrize("save", [_save_page, _save_post])
async def test_kept_when_its_save_commits_during_the_upload(race, save):
    saver, uploader, org, photo_id = race
    await _read_something(uploader, org)
    await save(saver, org, photo_id)
    await saver.commit()
    await _upload_another(uploader, org)
    await uploader.commit()
    assert await _kept(uploader, photo_id)


@pytest.mark.parametrize("save", [_save_page, _save_post])
async def test_a_save_is_refused_once_the_photo_is_discarded(race, save):
    saver, uploader, org, photo_id = race
    await _read_something(saver, org)
    await _upload_another(uploader, org)
    saving = asyncio.create_task(save(saver, org, photo_id))
    await asyncio.sleep(0.2)
    await uploader.commit()
    with pytest.raises(ValueError, match="no longer kept"):
        await saving
    assert not await _kept(uploader, photo_id)
