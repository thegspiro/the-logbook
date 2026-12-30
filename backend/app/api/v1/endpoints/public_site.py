"""
The department's public website: its settings
(``/api/v1/public-site/settings``, gated on the Public Information module).

Whether the website is on, which look it uses, its text, and a switch for each
page and each contact detail. The pages themselves are served anonymously by
``app/api/public/site.py``, on the installation's public website port.
"""

from typing import Annotated, Optional
from uuid import UUID

from fastapi import (
    APIRouter,
    Depends,
    File,
    Form,
    HTTPException,
    Query,
    Request,
    UploadFile,
    status,
)
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import Response
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies import require_permission
from app.core.audit import log_audit_event
from app.core.database import get_db
from app.core.security_middleware import get_client_ip
from app.core.utils import safe_error_detail
from app.models.public_site import (
    PHOTO_ALT_MAX_LENGTH,
    PublicSitePhoto,
    PublicSitePhotoFocus,
    PublicSitePhotoSlot,
    PublicSitePost,
    PublicSiteSettings,
)
from app.models.user import Organization, User
from app.schemas.public_site import (
    PublicSiteApparatus,
    PublicSiteApparatusPreset,
    PublicSiteContactOnRecord,
    PublicSiteFormOption,
    PublicSitePhotoList,
    PublicSitePhotoView,
    PublicSitePostCreate,
    PublicSitePostList,
    PublicSitePostUpdate,
    PublicSitePostView,
    PublicSiteSettingsUpdate,
    PublicSiteSettingsView,
    PublicSiteTextPhotoView,
    PublicSiteThemeOption,
)
from app.services.forms_service import needs_sign_in
from app.services.organization_service import OrganizationService
from app.services.public_site_fundraising import website_goals
from app.services.public_site_history import website_history_parts
from app.services.public_site_news_service import PublicSiteNewsService
from app.services.public_site_photo_service import (
    PreparedPhoto,
    PublicSitePhotoService,
    prepare_photo,
)
from app.services.public_site_service import (
    FORM_LINKS,
    FORMS_MODULE,
    SWITCHES,
    TEXT_FIELDS,
    THEMES,
    PublicSiteService,
    contact_on_record,
    members_address,
    members_origin,
    minutes_posted_publicly,
    theme_of,
)
from app.services.public_site_station import PRESETS, engine_preview
from app.services.upload_scanning import reject_if_malicious
from app.utils.mime_validation import detect_mime_type
from app.utils.upload_limits import read_upload_limited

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
            PublicSiteFormOption(
                id=str(form.id), name=form.name, needs_sign_in=needs_sign_in(form)
            )
            for form in await service.linkable_forms(organization_id)
        ],
        form_links_available=(
            FORMS_MODULE in enabled_modules and members_address() is not None
        ),
        forms_can_be_framed=members_origin() is not None,
        minutes_posted_publicly=minutes_posted_publicly(org, enabled_modules),
        history_parts_public=bool(
            await website_history_parts(db, organization_id, enabled_modules)
        ),
        fundraising_goals_public=bool(
            await website_goals(db, organization_id, enabled_modules)
        ),
        theme=theme_of(row),
        themes=[PublicSiteThemeOption(**theme) for theme in THEMES],
        apparatus_presets=[PublicSiteApparatusPreset(**preset) for preset in PRESETS],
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


@router.get("/apparatus-preview")
async def preview_public_site_apparatus(
    apparatus: Annotated[PublicSiteApparatus, Query()],
    current_user: User = Depends(require_permission("settings.manage")),
):
    """
    The engine and door the fire station look would draw in these colors, as
    a picture. Nothing is saved; a color left out is the look's own.

    **Requires permission: settings.manage**
    """
    drawing = engine_preview(PublicSiteSettings(**apparatus.model_dump()))
    return Response(
        drawing,
        media_type="image/svg+xml",
        headers={
            "Cache-Control": "private, max-age=3600",
            # Opened on its own it is a document on the members' address.
            "Content-Security-Policy": "default-src 'none'; sandbox",
        },
    )


# ============================================================================
# Photos
# ============================================================================

# The upload, not what is stored: a phone's own full-size photo must fit.
_MAX_PHOTO_BYTES = 15 * 1024 * 1024
_PHOTO_TYPES = frozenset({"image/jpeg", "image/png", "image/webp"})
_PHOTO_NOT_FOUND = "Photo not found"
_POST_NOT_FOUND = "Post not found"


def _photo_view(photo: PublicSitePhoto) -> PublicSitePhotoView:
    return PublicSitePhotoView(
        id=str(photo.id),
        alt_text=photo.alt_text,
        focus=photo.focus,
        width=photo.width,
        height=photo.height,
        version=photo.digest[:12],
    )


async def _uploaded_photo(
    db: AsyncSession, file: Optional[UploadFile], user: User
) -> Optional[PreparedPhoto]:
    if file is None:
        return None
    try:
        contents = await read_upload_limited(file, _MAX_PHOTO_BYTES)
    except ValueError:
        raise HTTPException(
            status_code=400,
            detail=f"Photos must be {_MAX_PHOTO_BYTES // (1024 * 1024)} MB or smaller",
        )
    if not contents:
        raise HTTPException(status_code=400, detail="The uploaded file is empty")
    try:
        detected = detect_mime_type(contents)
    except RuntimeError as e:
        raise HTTPException(status_code=503, detail=safe_error_detail(e))
    if detected not in _PHOTO_TYPES:
        raise HTTPException(
            status_code=400, detail="Choose a photo saved as JPEG, PNG or WebP"
        )
    # Scanned as uploaded, before re-encoding.
    await reject_if_malicious(
        db,
        contents,
        upload_kind="public_site_photo",
        detected_mime=detected,
        user=user,
    )
    try:
        return await run_in_threadpool(prepare_photo, contents)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))


async def _save_photo(
    db: AsyncSession,
    request: Request,
    user: User,
    *,
    picture: Optional[PreparedPhoto],
    alt_text: str,
    focus: PublicSitePhotoFocus,
    slot: Optional[str] = None,
    post_id: Optional[str] = None,
) -> PublicSitePhotoView:
    organization_id = str(user.organization_id)
    try:
        photo = await PublicSitePhotoService(db).save(
            organization_id,
            str(user.id),
            alt_text=alt_text,
            focus=focus.value,
            picture=picture,
            slot=slot,
            post_id=post_id,
        )
    except LookupError:
        raise HTTPException(status_code=404, detail=_POST_NOT_FOUND)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))
    await _audit_photo(
        db,
        request,
        user,
        "public_site.photo_saved",
        str(photo.id),
        slot or f"post:{post_id}",
        new_picture=picture is not None,
    )
    view = _photo_view(photo)
    await db.commit()
    return view


async def _delete_photo(
    db: AsyncSession,
    request: Request,
    user: User,
    *,
    slot: Optional[str] = None,
    post_id: Optional[str] = None,
) -> Response:
    photo_id = await PublicSitePhotoService(db).delete(
        str(user.organization_id), slot=slot, post_id=post_id
    )
    if photo_id is None:
        raise HTTPException(status_code=404, detail=_PHOTO_NOT_FOUND)
    await _audit_photo(
        db,
        request,
        user,
        "public_site.photo_deleted",
        photo_id,
        slot or f"post:{post_id}",
    )
    await db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


async def _audit_photo(
    db: AsyncSession,
    request: Request,
    user: User,
    event: str,
    photo_id: str,
    place: str,
    **extra: bool,
) -> None:
    await log_audit_event(
        db,
        event,
        "administration",
        "info",
        {"photo_id": photo_id, "place": place, **extra},
        user_id=str(user.id),
        organization_id=str(user.organization_id),
        ip_address=get_client_ip(request),
    )


@router.get("/photos", response_model=PublicSitePhotoList)
async def list_public_site_photos(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("settings.manage")),
):
    """
    The photo in each place on the website that has one. A news post's photo
    comes with the post.

    **Requires permission: settings.manage**
    """
    photos = await PublicSitePhotoService(db).slot_photos(
        str(current_user.organization_id)
    )
    return PublicSitePhotoList(
        photos={slot: _photo_view(photo) for slot, photo in photos.items()}
    )


@router.put("/photos/{slot}", response_model=PublicSitePhotoView)
async def save_public_site_photo(
    slot: PublicSitePhotoSlot,
    request: Request,
    alt_text: str = Form(..., max_length=PHOTO_ALT_MAX_LENGTH),
    focus: PublicSitePhotoFocus = Form(PublicSitePhotoFocus.CENTER),
    file: Optional[UploadFile] = File(None),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("settings.manage")),
):
    """
    Put a photo in one place on the website, replacing the one there. Without
    a file, only the description and position of the photo there change.

    **Requires permission: settings.manage**
    """
    return await _save_photo(
        db,
        request,
        current_user,
        picture=await _uploaded_photo(db, file, current_user),
        alt_text=alt_text,
        focus=focus,
        slot=slot.value,
    )


@router.delete("/photos/{slot}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_public_site_photo(
    slot: PublicSitePhotoSlot,
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("settings.manage")),
):
    """
    Take the photo out of one place on the website.

    **Requires permission: settings.manage**
    """
    return await _delete_photo(db, request, current_user, slot=slot.value)


@router.post(
    "/text-photos",
    response_model=PublicSiteTextPhotoView,
    status_code=status.HTTP_201_CREATED,
)
async def add_public_site_text_photo(
    request: Request,
    file: UploadFile = File(...),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("settings.manage")),
):
    """
    Upload a photo to place among the paragraphs of a page or a news post. The
    website shows it once a saved text names it. Photos no text has named for a
    day are discarded as new ones arrive.

    **Requires permission: settings.manage**
    """
    picture = await _uploaded_photo(db, file, current_user)
    if picture is None:
        raise HTTPException(status_code=400, detail="Choose a photo to add")
    photo = await PublicSitePhotoService(db).add_to_text(
        str(current_user.organization_id), str(current_user.id), picture
    )
    view = PublicSiteTextPhotoView(id=str(photo.id))
    await _audit_photo(
        db, request, current_user, "public_site.photo_saved", view.id, "text"
    )
    await db.commit()
    return view


@router.get("/photo-images/{photo_id}")
async def get_public_site_photo_image(
    photo_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("settings.manage")),
):
    """
    A photo's picture at its smaller size, for the settings screens. Served
    whether or not the website is showing it.

    **Requires permission: settings.manage**
    """
    photo = await PublicSitePhotoService(db).get(
        str(current_user.organization_id), str(photo_id), small=True
    )
    if photo is None:
        raise HTTPException(status_code=404, detail=_PHOTO_NOT_FOUND)
    # It may belong to a draft, so no copy outlives the member's session.
    return Response(
        photo.small_data,
        media_type="image/webp",
        headers={"Cache-Control": "private, no-store"},
    )


# ============================================================================
# News posts
# ============================================================================


def _post_audit_data(post: PublicSitePost) -> dict[str, str]:
    # The post's id, address and state. Not its title or text: what a
    # department publishes is its own, and the audit log needs only to say
    # which post changed.
    return {"post_id": str(post.id), "slug": post.slug, "status": post.status}


def _post_view(
    post: PublicSitePost, photo: Optional[PublicSitePhoto]
) -> PublicSitePostView:
    view = PublicSitePostView.model_validate(post, from_attributes=True)
    view.photo = _photo_view(photo) if photo is not None else None
    return view


async def _post_with_photo(
    db: AsyncSession, post: PublicSitePost
) -> PublicSitePostView:
    photos = await PublicSitePhotoService(db).post_photos(
        post.organization_id, [post.id]
    )
    return _post_view(post, photos.get(str(post.id)))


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
    organization_id = str(current_user.organization_id)
    posts, total = await PublicSiteNewsService(db).list_posts(
        organization_id, skip=skip, limit=limit
    )
    photos = await PublicSitePhotoService(db).post_photos(
        organization_id, [post.id for post in posts]
    )
    return PublicSitePostList(
        posts=[_post_view(post, photos.get(str(post.id))) for post in posts],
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
    return await _post_with_photo(db, post)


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
    return await _post_with_photo(db, post)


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
    return await _post_with_photo(db, post)


@router.delete("/posts/{post_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_public_site_post(
    post_id: UUID,
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("settings.manage")),
):
    """
    Delete a news post and its photo. Its address stops answering at once.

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


@router.put("/posts/{post_id}/photo", response_model=PublicSitePhotoView)
async def save_public_site_post_photo(
    post_id: UUID,
    request: Request,
    alt_text: str = Form(..., max_length=PHOTO_ALT_MAX_LENGTH),
    focus: PublicSitePhotoFocus = Form(PublicSitePhotoFocus.CENTER),
    file: Optional[UploadFile] = File(None),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("settings.manage")),
):
    """
    Put a photo on a news post, replacing the one it has. Without a file, only
    the description and position of its photo change. The website shows it
    only while it shows the post.

    **Requires permission: settings.manage**
    """
    return await _save_photo(
        db,
        request,
        current_user,
        picture=await _uploaded_photo(db, file, current_user),
        alt_text=alt_text,
        focus=focus,
        post_id=str(post_id),
    )


@router.delete("/posts/{post_id}/photo", status_code=status.HTTP_204_NO_CONTENT)
async def delete_public_site_post_photo(
    post_id: UUID,
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("settings.manage")),
):
    """
    Take the photo off a news post.

    **Requires permission: settings.manage**
    """
    return await _delete_photo(db, request, current_user, post_id=str(post_id))
