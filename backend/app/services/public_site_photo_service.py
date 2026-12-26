"""The photos a department puts on its public website.

The settings screen (``app/api/v1/endpoints/public_site.py``) writes them and
the public pages (``app/api/public/site.py``) read them, both through here.
Every query is scoped to the department.
"""

import hashlib
from dataclasses import dataclass
from io import BytesIO
from typing import Iterable, Optional

from PIL import Image
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import undefer

from app.models.public_site import (
    PublicSitePhoto,
    PublicSitePhotoFocus,
    PublicSitePhotoSlot,
    PublicSitePost,
)
from app.utils.image_processing import MAX_INPUT_PIXELS, optimize_image

SLOTS = tuple(slot.value for slot in PublicSitePhotoSlot)
_FOCUS = frozenset(focus.value for focus in PublicSitePhotoFocus)

_LARGE = (1920, 1440)
_SMALL = (800, 800)
_QUALITY = 78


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
            photo.data = picture.data
            photo.small_data = picture.small_data
            photo.width = picture.width
            photo.height = picture.height
            photo.small_width = picture.small_width
            photo.digest = picture.digest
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
