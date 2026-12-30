"""The photos a department puts on its public website.

The settings screen (``app/api/v1/endpoints/public_site.py``) writes them and
the public pages (``app/api/public/site.py``) read them, both through here.
Every query is scoped to the department.
"""

import hashlib
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from io import BytesIO
from typing import Iterable, Optional

from PIL import Image
from sqlalchemy import delete, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import undefer

from app.models.public_site import (
    PublicSitePhoto,
    PublicSitePhotoFocus,
    PublicSitePhotoSlot,
    PublicSitePost,
    PublicSiteSettings,
)
from app.services.public_site_elements import PHOTO_MARK, TEXT_SWITCHES, placed_photos
from app.utils.image_processing import MAX_INPUT_PIXELS, optimize_image
from app.utils.sql_search import LIKE_ESCAPE_CHAR, like_pattern

SLOTS = tuple(slot.value for slot in PublicSitePhotoSlot)
_FOCUS = frozenset(focus.value for focus in PublicSitePhotoFocus)

_LARGE = (1920, 1440)
_SMALL = (800, 800)
_QUALITY = 78

#: How long an uploaded photo is kept with no saved text naming it: somebody
#: may still be writing the page it is for.
_UNPLACED_KEPT = timedelta(days=1)


@dataclass(frozen=True)
class PreparedPhoto:
    """An upload, re-encoded at the two sizes the website sends."""

    data: bytes
    small_data: bytes
    width: int
    height: int
    small_width: int
    digest: str


def prepare_photo(contents: bytes) -> PreparedPhoto:
    """Re-encode an upload. Everything that is not the picture, the place it
    was taken included, is left behind. Runs in a worker thread: a phone's
    full-size photo takes long enough to hold up every other request."""
    try:
        data = optimize_image(contents, max_size=_LARGE, quality=_QUALITY)
        small = optimize_image(contents, max_size=_SMALL, quality=_QUALITY)
    except Image.DecompressionBombError as exc:
        raise ValueError(
            f"This photo is larger than {MAX_INPUT_PIXELS // 1_000_000} megapixels. "
            "Make it smaller and try again."
        ) from exc
    except (OSError, SyntaxError, ValueError) as exc:
        raise ValueError(
            "This file could not be read as a photo. Try saving it again as a JPEG."
        ) from exc
    with Image.open(BytesIO(data)) as large_image:
        width, height = large_image.size
    with Image.open(BytesIO(small)) as small_image:
        small_width = small_image.width
    return PreparedPhoto(
        data=data,
        small_data=small,
        width=width,
        height=height,
        small_width=small_width,
        # Of both sizes, since both are addressed by it: a replacement can
        # differ in one and not the other.
        digest=hashlib.sha256(len(data).to_bytes(8, "big") + data + small).hexdigest(),
    )


def _fill(photo: PublicSitePhoto, picture: PreparedPhoto) -> None:
    photo.data = picture.data
    photo.small_data = picture.small_data
    photo.width = picture.width
    photo.height = picture.height
    photo.small_width = picture.small_width
    photo.digest = picture.digest


class PublicSitePhotoService:
    def __init__(self, db: AsyncSession) -> None:
        self.db = db

    async def slot_photos(self, organization_id: str) -> dict[str, PublicSitePhoto]:
        """The photo in each place that has one."""
        result = await self.db.execute(
            select(PublicSitePhoto).where(
                PublicSitePhoto.organization_id == str(organization_id),
                PublicSitePhoto.slot.in_(SLOTS),
            )
        )
        return {str(photo.slot): photo for photo in result.scalars().all()}

    async def post_photos(
        self, organization_id: str, post_ids: Iterable[str]
    ) -> dict[str, PublicSitePhoto]:
        """The photo of each of these posts that has one."""
        ids = [str(post_id) for post_id in post_ids]
        if not ids:
            return {}
        result = await self.db.execute(
            select(PublicSitePhoto).where(
                PublicSitePhoto.organization_id == str(organization_id),
                PublicSitePhoto.post_id.in_(ids),
            )
        )
        return {str(photo.post_id): photo for photo in result.scalars().all()}

    async def get(
        self, organization_id: str, photo_id: str, *, small: bool
    ) -> Optional[PublicSitePhoto]:
        """One photo, with the bytes of the size asked for."""
        column = PublicSitePhoto.small_data if small else PublicSitePhoto.data
        return await self.db.scalar(
            select(PublicSitePhoto)
            .where(
                PublicSitePhoto.id == str(photo_id),
                PublicSitePhoto.organization_id == str(organization_id),
            )
            .options(undefer(column))
        )

    async def text_photos(
        self, organization_id: str, photo_ids: Iterable[str]
    ) -> dict[str, PublicSitePhoto]:
        """Those of these photos that were uploaded for a text."""
        ids = [str(photo_id) for photo_id in photo_ids]
        if not ids:
            return {}
        result = await self.db.execute(
            select(PublicSitePhoto).where(
                PublicSitePhoto.organization_id == str(organization_id),
                PublicSitePhoto.slot.is_(None),
                PublicSitePhoto.post_id.is_(None),
                PublicSitePhoto.id.in_(ids),
            )
        )
        return {str(photo.id): photo for photo in result.scalars().all()}

    async def hold_for_text(
        self, organization_id: str, photo_ids: Iterable[str]
    ) -> set[str]:
        """Those of these photos a text may name, locked until the save that
        names them commits.

        ``_discard_unplaced`` passes over a locked photo. A locking read also
        sees one it has just discarded as gone, which a plain read, answering
        from the start of the transaction, would not.
        """
        # In one order, so two saves naming the same photos cannot deadlock.
        ids = sorted(str(photo_id) for photo_id in photo_ids)
        if not ids:
            return set()
        result = await self.db.scalars(
            select(PublicSitePhoto.id)
            .where(
                PublicSitePhoto.organization_id == str(organization_id),
                PublicSitePhoto.slot.is_(None),
                PublicSitePhoto.post_id.is_(None),
                PublicSitePhoto.id.in_(ids),
            )
            .order_by(PublicSitePhoto.id)
            .with_for_update()
        )
        return {str(photo_id) for photo_id in result.all()}

    async def posts_naming(
        self, organization_id: str, photo_id: str
    ) -> list[PublicSitePost]:
        """The news posts with this photo in their text, drafts included."""
        mark = PHOTO_MARK.format(photo_id=photo_id)
        result = await self.db.execute(
            select(PublicSitePost).where(
                PublicSitePost.organization_id == str(organization_id),
                PublicSitePost.body.like(like_pattern(mark), escape=LIKE_ESCAPE_CHAR),
            )
        )
        return [
            post
            for post in result.scalars().all()
            if str(photo_id) in placed_photos(post.body)
        ]

    async def add_to_text(
        self, organization_id: str, actor_id: str, picture: PreparedPhoto
    ) -> PublicSitePhoto:
        """Keep a photo for a text to name. The website shows it once a saved
        text does."""
        await self._discard_unplaced(organization_id)
        photo = PublicSitePhoto(
            organization_id=str(organization_id),
            alt_text="",
            updated_by=actor_id,
        )
        _fill(photo, picture)
        self.db.add(photo)
        await self.db.flush()
        return photo

    async def _discard_unplaced(self, organization_id: str) -> None:
        """Delete the photos no text names any more, or never came to."""
        old = await self.db.scalars(
            select(PublicSitePhoto.id).where(
                PublicSitePhoto.organization_id == str(organization_id),
                PublicSitePhoto.slot.is_(None),
                PublicSitePhoto.post_id.is_(None),
                PublicSitePhoto.created_at
                < datetime.now(timezone.utc) - _UNPLACED_KEPT,
            )
        )
        old_ids = old.all()
        if not old_ids:
            return
        # A photo locked now is one a save is placing (hold_for_text). The
        # texts are read after these locks are held, and by locking reads, so
        # that they include a save that has just committed.
        free = await self.db.scalars(
            select(PublicSitePhoto.id)
            .where(
                PublicSitePhoto.organization_id == str(organization_id),
                PublicSitePhoto.id.in_(old_ids),
            )
            .with_for_update(skip_locked=True)
        )
        candidates = {str(photo_id) for photo_id in free.all()}
        if not candidates:
            return
        pages = await self.db.execute(
            select(*(getattr(PublicSiteSettings, name) for name in TEXT_SWITCHES))
            .where(PublicSiteSettings.organization_id == str(organization_id))
            .with_for_update(read=True)
        )
        texts = [text for row in pages.all() for text in row]
        bodies = await self.db.scalars(
            select(PublicSitePost.body)
            .where(
                PublicSitePost.organization_id == str(organization_id),
                PublicSitePost.body.like(
                    like_pattern("[[photo "), escape=LIKE_ESCAPE_CHAR
                ),
            )
            .with_for_update(read=True)
        )
        for text in [*texts, *bodies.all()]:
            candidates -= placed_photos(text)
        if candidates:
            await self.db.execute(
                delete(PublicSitePhoto).where(
                    PublicSitePhoto.organization_id == str(organization_id),
                    PublicSitePhoto.id.in_(candidates),
                )
            )

    async def _in_place(
        self, organization_id: str, slot: Optional[str], post_id: Optional[str]
    ) -> Optional[PublicSitePhoto]:
        if slot is not None:
            return (await self.slot_photos(organization_id)).get(slot)
        found = await self.post_photos(organization_id, [str(post_id)])
        return found.get(str(post_id))

    async def save(
        self,
        organization_id: str,
        actor_id: str,
        *,
        alt_text: str,
        focus: str,
        picture: Optional[PreparedPhoto],
        slot: Optional[str] = None,
        post_id: Optional[str] = None,
    ) -> PublicSitePhoto:
        """Put a photo in one place, replacing the one there. With no
        ``picture`` the photo already there keeps its picture and takes the
        new description and position."""
        if (slot is None) == (post_id is None):
            raise ValueError("A photo belongs in one place")
        if slot is not None and slot not in SLOTS:
            raise ValueError("Choose one of the website's places for a photo")
        if focus not in _FOCUS:
            raise ValueError("Choose which part of the photo to keep in view")
        alt = " ".join(alt_text.split())
        if not alt:
            raise ValueError("Describe the photo for people who cannot see it")
        if post_id is not None:
            # The post's id arrives from the client.
            owned = await self.db.scalar(
                select(PublicSitePost.id).where(
                    PublicSitePost.id == str(post_id),
                    PublicSitePost.organization_id == str(organization_id),
                )
            )
            if owned is None:
                raise LookupError("Post not found")
        photo = await self._in_place(organization_id, slot, post_id)
        if photo is None:
            if picture is None:
                raise ValueError("Choose a photo to add")
            photo = PublicSitePhoto(
                organization_id=str(organization_id), slot=slot, post_id=post_id
            )
        photo.alt_text = alt
        photo.focus = focus
        photo.updated_by = actor_id
        if picture is not None:
            _fill(photo, picture)
        try:
            # A savepoint, so losing the race for a place costs only this
            # photo and not whatever else the request has done.
            async with self.db.begin_nested():
                self.db.add(photo)
                await self.db.flush()
        except IntegrityError as exc:
            raise ValueError(
                "Another photo was added here at the same moment. Save again."
            ) from exc
        return photo

    async def delete(
        self,
        organization_id: str,
        *,
        slot: Optional[str] = None,
        post_id: Optional[str] = None,
    ) -> Optional[str]:
        """Take the photo out of one place. Returns its id, or ``None`` when
        there was none."""
        photo = await self._in_place(organization_id, slot, post_id)
        if photo is None:
            return None
        photo_id = str(photo.id)
        await self.db.delete(photo)
        await self.db.flush()
        return photo_id
