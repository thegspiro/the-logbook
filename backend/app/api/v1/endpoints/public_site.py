"""
The department's public website: its settings
(``/api/v1/public-site/settings``, gated on the Public Information module).

Whether the website is on, which look it uses, its text, and a switch for each
page and each contact detail. The pages themselves are served anonymously by
``app/api/public/site.py``, on the installation's public website port.
"""

from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from fastapi.responses import Response
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies import require_permission
from app.core.audit import log_audit_event
from app.core.database import get_db
from app.core.security_middleware import get_client_ip
from app.core.utils import safe_error_detail
from app.models.public_site import PublicSitePost, PublicSiteSettings
from app.models.user import Organization, User
from app.schemas.public_site import (
    PublicSiteContactOnRecord,
    PublicSiteFormOption,
    PublicSitePostCreate,
    PublicSitePostList,
    PublicSitePostUpdate,
    PublicSitePostView,
    PublicSiteSettingsUpdate,
    PublicSiteSettingsView,
    PublicSiteThemeOption,
)
from app.services.organization_service import OrganizationService
from app.services.public_site_fundraising import website_goals
from app.services.public_site_history import website_history_parts
from app.services.public_site_news_service import PublicSiteNewsService
from app.services.public_site_service import (
    FORM_LINKS,
    FORMS_MODULE,
    SWITCHES,
    TEXT_FIELDS,
    THEMES,
    PublicSiteService,
    contact_on_record,
    members_address,
    minutes_posted_publicly,
    theme_of,
)

router = APIRouter()


async def _view(
    db: AsyncSession, organization_id: str, row: PublicSiteSettings
) -> PublicSiteSettingsView:
    org = await db.scalar(
        select(Organization).where(Organization.id == organization_id)
    )
    if org is None:
        raise HTTPException(status_code=404, detail="Organization not found")
    record = contact_on_record(org)
    service = PublicSiteService(db)
    enabled_modules = (
        await OrganizationService(db).get_enabled_modules(organization_id)
    ).enabled_modules
    return PublicSiteSettingsView(
        **{name: bool(getattr(row, name)) for name in SWITCHES},
        **{name: getattr(row, name) for name in (*TEXT_FIELDS, *FORM_LINKS)},
        form_options=[
            PublicSiteFormOption(id=str(form.id), name=form.name)
            for form in await service.linkable_forms(organization_id)
        ],
        form_links_available=(
            FORMS_MODULE in enabled_modules and members_address() is not None
        ),
        minutes_posted_publicly=minutes_posted_publicly(org, enabled_modules),
        history_parts_public=bool(
            await website_history_parts(db, organization_id, enabled_modules)
        ),
        fundraising_goals_public=bool(
            await website_goals(db, organization_id, enabled_modules)
        ),
        theme=theme_of(row),
        themes=[PublicSiteThemeOption(**theme) for theme in THEMES],
        contact_on_record=PublicSiteContactOnRecord(
            phone=record.phone,
            email=record.email,
            address_lines=record.address_lines,
        ),
        servable=await service.is_servable(),
    )


@router.get("/settings", response_model=PublicSiteSettingsView)
async def get_public_site_settings(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("settings.manage")),
):
    """
    The department's public website settings, with everything off when none
    have been saved, the looks on offer, and the contact details the
    department's record holds.

    **Requires permission: settings.manage**
    """
    organization_id = str(current_user.organization_id)
    row = await PublicSiteService(db).settings(organization_id)
    return await _view(db, organization_id, row)


@router.put("/settings", response_model=PublicSiteSettingsView)
async def update_public_site_settings(
    payload: PublicSiteSettingsUpdate,
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("settings.manage")),
):
    """
    Change the public website's settings. Only the fields sent change; a text
    field sent as null is cleared.

    **Requires permission: settings.manage**
    """
    organization_id = str(current_user.organization_id)
    values = payload.model_dump(exclude_unset=True)
    try:
        row = await PublicSiteService(db).update_settings(
            organization_id, values, str(current_user.id)
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))
    # Which fields changed and where the switches now stand; never the text
    # itself, which is the department's to publish and not the audit log's
    # to keep a second copy of.
    await log_audit_event(
        db,
        "public_site.settings_updated",
        "administration",
        "warning" if "enabled" in values else "info",
        {
            "changed": sorted(values),
            "switches": {name: bool(getattr(row, name)) for name in SWITCHES},
        },
        user_id=str(current_user.id),
        organization_id=organization_id,
        ip_address=get_client_ip(request),
    )
    await db.commit()
    row = await PublicSiteService(db).settings(organization_id)
    return await _view(db, organization_id, row)


# ============================================================================
# News posts
# ============================================================================

_POST_NOT_FOUND = "Post not found"


def _post_audit_data(post: PublicSitePost) -> dict[str, str]:
    # The post's id, address and state. Not its title or text: what a
    # department publishes is its own, and the audit log needs only to say
    # which post changed.
    return {"post_id": str(post.id), "slug": post.slug, "status": post.status}


@router.get("/posts", response_model=PublicSitePostList)
async def list_public_site_posts(
    skip: int = Query(0, ge=0, le=100_000),
    limit: int = Query(50, ge=1, le=100),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("settings.manage")),
):
    """
    The department's news posts, drafts included, newest first.

    **Requires permission: settings.manage**
    """
    posts, total = await PublicSiteNewsService(db).list_posts(
        str(current_user.organization_id), skip=skip, limit=limit
    )
    return PublicSitePostList(
        posts=[
            PublicSitePostView.model_validate(p, from_attributes=True) for p in posts
        ],
        total=total,
        skip=skip,
        limit=limit,
    )


@router.post(
    "/posts", response_model=PublicSitePostView, status_code=status.HTTP_201_CREATED
)
async def create_public_site_post(
    payload: PublicSitePostCreate,
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("settings.manage")),
):
    """
    Write a news post, as a draft unless it is sent as published. Its address
    is cut from the title now and does not change afterwards.
    A published post sent with a ``publish_at`` still to come stays off the
    website until then.

    **Requires permission: settings.manage**
    """
    organization_id = str(current_user.organization_id)
    try:
        post = await PublicSiteNewsService(db).create_post(
            organization_id, payload.model_dump(), str(current_user.id)
        )
    except ValueError as e:
        raise HTTPException(status_code=409, detail=safe_error_detail(e))
    await log_audit_event(
        db,
        "public_site.post_created",
        "administration",
        "info",
        _post_audit_data(post),
        user_id=str(current_user.id),
        organization_id=organization_id,
        ip_address=get_client_ip(request),
    )
    await db.commit()
    await db.refresh(post)
    return PublicSitePostView.model_validate(post, from_attributes=True)


@router.get("/posts/{post_id}", response_model=PublicSitePostView)
async def get_public_site_post(
    post_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("settings.manage")),
):
    """
    One of the department's news posts.

    **Requires permission: settings.manage**
    """
    post = await PublicSiteNewsService(db).get_post(
        str(current_user.organization_id), str(post_id)
    )
    if post is None:
        raise HTTPException(status_code=404, detail=_POST_NOT_FOUND)
    return PublicSitePostView.model_validate(post, from_attributes=True)


@router.patch("/posts/{post_id}", response_model=PublicSitePostView)
async def update_public_site_post(
    post_id: UUID,
    payload: PublicSitePostUpdate,
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("settings.manage")),
):
    """
    Change a news post's title or text, publish it, or take it back to draft.
    Only the fields sent change, and its address stays as it is.
    ``publish_at`` sets when a post that has not yet been on the website
    appears; null publishes it now.

    **Requires permission: settings.manage**
    """
    organization_id = str(current_user.organization_id)
    values = payload.model_dump(exclude_unset=True)
    try:
        post = await PublicSiteNewsService(db).update_post(
            organization_id, str(post_id), values, str(current_user.id)
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))
    if post is None:
        raise HTTPException(status_code=404, detail=_POST_NOT_FOUND)
    await log_audit_event(
        db,
        "public_site.post_updated",
        "administration",
        "info",
        {**_post_audit_data(post), "changed": sorted(values)},
        user_id=str(current_user.id),
        organization_id=organization_id,
        ip_address=get_client_ip(request),
    )
    await db.commit()
    await db.refresh(post)
    return PublicSitePostView.model_validate(post, from_attributes=True)


@router.delete("/posts/{post_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_public_site_post(
    post_id: UUID,
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("settings.manage")),
):
    """
    Delete a news post. Its address stops answering at once.

    **Requires permission: settings.manage**
    """
    organization_id = str(current_user.organization_id)
    service = PublicSiteNewsService(db)
    post = await service.get_post(organization_id, str(post_id))
    if post is None:
        raise HTTPException(status_code=404, detail=_POST_NOT_FOUND)
    audit_data = _post_audit_data(post)
    await service.delete_post(organization_id, str(post_id))
    await log_audit_event(
        db,
        "public_site.post_deleted",
        "administration",
        "warning",
        audit_data,
        user_id=str(current_user.id),
        organization_id=organization_id,
        ip_address=get_client_ip(request),
    )
    await db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)
