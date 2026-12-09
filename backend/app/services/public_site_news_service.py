"""News posts for the department's public website.

The settings screen's post editor (``app/api/v1/endpoints/public_site.py``)
and the public pages (``app/api/public/site.py``) both go through this
service. "Which posts are on the website" has one definition here,
``_published``, so the page, the home page's preview and the sitemap cannot
disagree about it.
"""

import re
import unicodedata
from datetime import datetime, timezone
from typing import Any, Optional

from sqlalchemy import Select, func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.public_site import (
    POST_SLUG_MAX_LENGTH,
    PublicSitePost,
    PublicSitePostStatus,
)
from app.utils.model_updates import apply_updates

#: Room left at the end of a slug for the "-12" that keeps it unique.
_SLUG_BASE_MAX_LENGTH = POST_SLUG_MAX_LENGTH - 8

#: What a public address may hold. Anything else is not a post's address, so
#: it is refused before it reaches a query.
SLUG_PATTERN = re.compile(r"[a-z0-9]+(?:-[a-z0-9]+)*")

_EDITABLE = ("title", "body", "status")


def slugify(title: str, fallback: str = "post") -> str:
    """A title as the last part of an address: lower-case ASCII letters and
    digits joined by single hyphens. A title with none of those is
    ``fallback``."""
    ascii_title = (
        unicodedata.normalize("NFKD", title).encode("ascii", "ignore").decode("ascii")
    )
    slug = re.sub(r"[^a-z0-9]+", "-", ascii_title.lower()).strip("-")
    return slug[:_SLUG_BASE_MAX_LENGTH].strip("-") or fallback


def is_slug(value: str) -> bool:
    return len(value) <= POST_SLUG_MAX_LENGTH and bool(SLUG_PATTERN.fullmatch(value))


def _published(organization_id: str) -> Select[PublicSitePost]:
    return (
        select(PublicSitePost)
        .where(PublicSitePost.organization_id == str(organization_id))
        .where(PublicSitePost.status == PublicSitePostStatus.PUBLISHED.value)
        .where(PublicSitePost.published_at.is_not(None))
    )


class PublicSiteNewsService:
    def __init__(self, db: AsyncSession) -> None:
        self.db = db

    # ------------------------------------------------------------------
    # The editor
    # ------------------------------------------------------------------

    async def list_posts(
        self, organization_id: str, skip: int = 0, limit: int = 50
    ) -> tuple[list[PublicSitePost], int]:
        """Every post of the department, drafts included, newest first."""
        scope = PublicSitePost.organization_id == str(organization_id)
        total = await self.db.scalar(
            select(func.count()).select_from(PublicSitePost).where(scope)
        )
        result = await self.db.execute(
            select(PublicSitePost)
            .where(scope)
            .order_by(PublicSitePost.created_at.desc(), PublicSitePost.id)
            .offset(skip)
            .limit(limit)
        )
        return list(result.scalars().all()), int(total or 0)

    async def get_post(
        self, organization_id: str, post_id: str
    ) -> Optional[PublicSitePost]:
        return await self.db.scalar(
            select(PublicSitePost).where(
                PublicSitePost.id == str(post_id),
                PublicSitePost.organization_id == str(organization_id),
            )
        )

    async def _slug_taken(self, organization_id: str, slug: str) -> bool:
        return (
            await self.db.scalar(
                select(PublicSitePost.id).where(
                    PublicSitePost.organization_id == str(organization_id),
                    PublicSitePost.slug == slug,
                )
            )
        ) is not None

    async def _free_slug(self, organization_id: str, title: str) -> str:
        # One equality lookup per candidate rather than a prefix search: a
        # department has few posts sharing a title, and this needs no LIKE.
        base = slugify(title)
        slug, number = base, 1
        while await self._slug_taken(organization_id, slug):
            number += 1
            slug = f"{base}-{number}"
        return slug

    async def create_post(
        self, organization_id: str, values: dict[str, Any], actor_id: str
    ) -> PublicSitePost:
        status = values.get("status", PublicSitePostStatus.DRAFT.value)
        post = PublicSitePost(
            organization_id=str(organization_id),
            title=values["title"],
            body=values["body"],
            slug=await self._free_slug(organization_id, values["title"]),
            status=status,
            published_at=_first_published(None, status),
            created_by=actor_id,
            updated_by=actor_id,
        )
        self.db.add(post)
        try:
            # A savepoint, so a slug two editors raced to take costs only this
            # insert and not whatever else the request has done.
            async with self.db.begin_nested():
                await self.db.flush()
        except IntegrityError as exc:
            self.db.expunge(post)
            raise ValueError(
                "Another post took that address at the same moment. Save again."
            ) from exc
        return post

    async def update_post(
        self,
        organization_id: str,
        post_id: str,
        values: dict[str, Any],
        actor_id: str,
    ) -> Optional[PublicSitePost]:
        """Write the fields sent. The slug never changes: it is the post's
        address, and a link somebody shared must keep working."""
        post = await self.get_post(organization_id, post_id)
        if post is None:
            return None
        apply_updates(post, {k: v for k, v in values.items() if k in _EDITABLE})
        post.published_at = _first_published(post.published_at, post.status)
        post.updated_by = actor_id
        await self.db.flush()
        return post

    async def delete_post(self, organization_id: str, post_id: str) -> bool:
        post = await self.get_post(organization_id, post_id)
        if post is None:
            return False
        await self.db.delete(post)
        await self.db.flush()
        return True

    # ------------------------------------------------------------------
    # The website
    # ------------------------------------------------------------------

    async def published(
        self, organization_id: str, skip: int = 0, limit: int = 10
    ) -> tuple[list[PublicSitePost], int]:
        """The posts that are on the website, newest first."""
        query = _published(organization_id)
        total = await self.db.scalar(select(func.count()).select_from(query.subquery()))
        result = await self.db.execute(
            query.order_by(PublicSitePost.published_at.desc(), PublicSitePost.id)
            .offset(skip)
            .limit(limit)
        )
        return list(result.scalars().all()), int(total or 0)

    async def published_by_slug(
        self, organization_id: str, slug: str
    ) -> Optional[PublicSitePost]:
        if not is_slug(slug):
            return None
        return await self.db.scalar(
            _published(organization_id).where(PublicSitePost.slug == slug)
        )


def _first_published(
    published_at: Optional[datetime], status: str
) -> Optional[datetime]:
    """When the post first went on the website: set the first time it is
    published and kept from then on, back to draft included."""
    if published_at is None and status == PublicSitePostStatus.PUBLISHED.value:
        return datetime.now(timezone.utc)
    return published_at
