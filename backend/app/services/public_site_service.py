"""The department's public website: its settings, and what its pages show.

The pages (``app/api/public/site.py``) and the settings screen
(``app/api/v1/endpoints/public_site.py``) both read the department's contact
details through ``contact_on_record`` here, so the screen's preview and the
published page cannot disagree about what the record holds.
"""

from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any, Iterable, Mapping, Optional

from sqlalchemy import Select, func
from sqlalchemy import inspect as sa_inspect
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.config import settings as app_settings
from app.models.forms import FieldType, Form, FormField, FormStatus
from app.models.public_site import (
    PublicSitePost,
    PublicSitePostStatus,
    PublicSiteSettings,
    PublicSiteTheme,
)
from app.models.user import Organization
from app.services.organization_service import OrganizationService
from app.services.public_site_elements import (
    FORM_MARK,
    TEXT_SWITCHES,
    placed_forms,
    placed_photos,
    refuse_broken,
    refuse_too_many,
)
from app.services.public_site_photo_service import PublicSitePhotoService
from app.services.public_site_station import COLOR_FIELDS
from app.utils.embed_origins import normalize_embed_origin
from app.utils.minutes_settings import minutes_publishing_settings_in
from app.utils.model_updates import apply_updates
from app.utils.sql_search import LIKE_ESCAPE_CHAR, like_pattern

#: The module a department must have on for its website to answer.
PUBLIC_SITE_MODULE = "public_info"

#: The module that serves the public forms the website links to.
FORMS_MODULE = "forms"

#: The module whose public copies the website's Minutes page shows.
MINUTES_MODULE = "minutes"

#: Every on/off column on the settings row.
SWITCHES = (
    "enabled",
    "show_about",
    "show_contact",
    "show_phone",
    "show_email",
    "show_address",
    "show_member_login",
    "show_events",
    "show_join",
    "show_news",
    "show_minutes",
    "show_support",
    "show_history",
    "show_fundraising",
)

#: The columns that hold a donation page's address, and the name a visitor
#: knows each provider by. The order is the order the buttons are shown in.
DONATION_PROVIDERS: tuple[tuple[str, str], ...] = (
    ("paypal_url", "PayPal"),
    ("venmo_url", "Venmo"),
    ("zeffy_url", "Zeffy"),
)
DONATION_LINKS = tuple(column for column, _ in DONATION_PROVIDERS)

TEXT_FIELDS = (
    "tagline",
    "welcome_text",
    "about_text",
    "emergency_notice",
    "join_text",
    "contact_text",
    "public_url",
    "support_text",
    *DONATION_LINKS,
    *COLOR_FIELDS,
    "apparatus_lettering",
)

PAGE_TEXTS = tuple(TEXT_SWITCHES)

#: The columns that point at a public form the website links to.
FORM_LINKS = ("join_form_id", "program_request_form_id")

THEMES: tuple[dict[str, str], ...] = (
    {
        "value": PublicSiteTheme.CLASSIC.value,
        "label": "Classic",
        "description": "White pages under a deep red header.",
    },
    {
        "value": PublicSiteTheme.MODERN.value,
        "label": "Modern",
        "description": "Cool greys under a navy header, with blue accents.",
    },
    {
        "value": PublicSiteTheme.HERITAGE.value,
        "label": "Heritage",
        "description": "Cream pages, serif headings and a dark green header.",
    },
    {
        "value": PublicSiteTheme.STATION.value,
        "label": "Fire station",
        "description": (
            "The front of a station: a bay door opens on your photo, or on an "
            "engine drawn in your colors."
        ),
    },
)

#: What a form holds that a visitor is not asked: a heading, and the picker
#: of members, which public forms leave out.
_NOT_QUESTIONS = (FieldType.SECTION_HEADER, FieldType.MEMBER_LOOKUP)

_THEME_VALUES = frozenset(theme["value"] for theme in THEMES)


@dataclass(frozen=True)
class ContactDetails:
    phone: Optional[str] = None
    email: Optional[str] = None
    address_lines: list[str] = field(default_factory=list)

    @property
    def any(self) -> bool:
        return bool(self.phone or self.email or self.address_lines)

    @property
    def phone_href(self) -> Optional[str]:
        """The phone number as a ``tel:`` address, or ``None`` when what is on
        record holds no digits to dial (a note such as "see station")."""
        if not self.phone:
            return None
        digits = "".join(ch for ch in self.phone if ch.isdigit())
        if not digits:
            return None
        return f"tel:{'+' if self.phone.lstrip().startswith('+') else ''}{digits}"


def theme_of(row: PublicSiteSettings) -> str:
    """The row's theme, or the default when it names one no longer offered."""
    return row.theme if row.theme in _THEME_VALUES else PublicSiteTheme.CLASSIC.value


def _clean(value: Any) -> Optional[str]:
    if not isinstance(value, str):
        return None
    return value.strip() or None


def _address_lines(org: Organization) -> list[str]:
    """Where the department is, as the lines of a postal address.

    The physical address when one is kept separately, the mailing address
    otherwise: a visitor wants the station, not the post office box.
    """
    if not org.physical_address_same and _clean(org.physical_address_line1):
        parts = (
            org.physical_address_line1,
            org.physical_address_line2,
            org.physical_city,
            org.physical_state,
            org.physical_zip,
        )
    else:
        parts = (
            org.mailing_address_line1,
            org.mailing_address_line2,
            org.mailing_city,
            org.mailing_state,
            org.mailing_zip,
        )
    line1, line2, city, state, postcode = (_clean(part) for part in parts)
    region = " ".join(part for part in (state, postcode) if part)
    locality = ", ".join(part for part in (city, region) if part)
    return [line for line in (line1, line2, locality) if line]


def contact_on_record(org: Organization) -> ContactDetails:
    """The department's contact details as its own record holds them."""
    return ContactDetails(
        phone=_clean(org.phone),
        email=_clean(org.email),
        address_lines=_address_lines(org),
    )


def public_contact(org: Organization, row: PublicSiteSettings) -> ContactDetails:
    """The contact details the website may show: each one only while its own
    switch is on, whatever the record holds."""
    record = contact_on_record(org)
    return ContactDetails(
        phone=record.phone if row.show_phone else None,
        email=record.email if row.show_email else None,
        address_lines=record.address_lines if row.show_address else [],
    )


def members_address() -> Optional[str]:
    """Where members sign in, as a link the public could follow, or ``None``.

    Public forms are pages of the members' application, so a link to one is a
    link to this address.
    """
    url = (app_settings.FRONTEND_URL or "").strip().rstrip("/")
    if not url.startswith(("https://", "http://")):
        return None
    return url


def _origin(address: Optional[str]) -> Optional[str]:
    """An address as the exact https origin a policy may name, or ``None``."""
    try:
        return normalize_embed_origin(address)
    except ValueError:
        return None


def members_origin() -> Optional[str]:
    """Where a placed form is framed from. A form cannot be framed from an
    address that is not https, or that has anything after its domain name."""
    return _origin(members_address())


def website_origin(row: PublicSiteSettings) -> Optional[str]:
    """The website's own address, for a form to name as its one frame."""
    return _origin(row.public_url)


def _linkable(organization_id: str) -> Select[Form]:
    """The department's forms a member of the public can open: published,
    public, and not a starter template."""
    return (
        select(Form)
        .where(Form.organization_id == str(organization_id))
        .where(Form.status == FormStatus.PUBLISHED)
        .where(Form.is_public.is_(True))
        .where(Form.is_template.is_not(True))
        .where(Form.public_slug.is_not(None))
        # Read by needs_sign_in, for each form offered or placed.
        .options(selectinload(Form.integrations))
    )


def minutes_posted_publicly(org: Organization, enabled_modules: Iterable[str]) -> bool:
    """Whether the department posts its minutes publicly at all.

    Its own decision, made in the Minutes settings, and read here through the
    same function the minutes pages use. The website's Minutes switch sits on
    top of it and cannot stand in for it.
    """
    if MINUTES_MODULE not in enabled_modules:
        return False
    return minutes_publishing_settings_in(org.settings).public_posting


def donation_links(row: PublicSiteSettings) -> list[tuple[str, str]]:
    """The donation buttons to show, as (provider name, address), in order."""
    return [
        (name, address)
        for column, name in DONATION_PROVIDERS
        if (address := _clean(getattr(row, column)))
    ]


def _cleaned(values: Mapping[str, Any]) -> dict[str, Any]:
    """The values sent, with each blank text field and form link as null."""
    return {
        name: _clean(value) if name in TEXT_FIELDS or name in FORM_LINKS else value
        for name, value in values.items()
    }


def published_posts(organization_id: str) -> Select[PublicSitePost]:
    """The news posts that are on the website, the switch of the News page
    aside."""
    # A post published for a time still to come is stored exactly like one
    # that is live; the comparison with now is all that keeps it off the
    # website. Nothing runs at the set time, so nothing can run late or twice.
    return (
        select(PublicSitePost)
        .where(PublicSitePost.organization_id == str(organization_id))
        .where(PublicSitePost.status == PublicSitePostStatus.PUBLISHED.value)
        .where(PublicSitePost.published_at.is_not(None))
        .where(PublicSitePost.published_at <= datetime.now(timezone.utc))
    )


class PublicSiteService:
    def __init__(self, db: AsyncSession) -> None:
        self.db = db

    async def settings(self, organization_id: str) -> PublicSiteSettings:
        """The department's row, or an unsaved one with everything off."""
        row = await self.db.scalar(
            select(PublicSiteSettings).where(
                PublicSiteSettings.organization_id == str(organization_id)
            )
        )
        if row is not None:
            return row
        return PublicSiteSettings(
            organization_id=str(organization_id),
            **{name: False for name in SWITCHES},
            theme=PublicSiteTheme.CLASSIC.value,
        )

    async def update_settings(
        self, organization_id: str, values: dict[str, Any], actor_id: str
    ) -> PublicSiteSettings:
        """Write the fields sent. A text field sent as null or blank is
        cleared; a null for a switch or the theme is refused."""
        row = await self.settings(organization_id)
        updates = _cleaned(values)
        for name in FORM_LINKS:
            # A form's id arrives from the client: it is stored only when it
            # names one of this department's own linkable forms.
            form_id = updates.get(name)
            if form_id and await self._linkable_form(organization_id, form_id) is None:
                raise ValueError("Choose one of your published public forms")
        for name in PAGE_TEXTS:
            if name in updates:
                await self.check_elements(
                    organization_id, updates[name], stored=getattr(row, name)
                )
        apply_updates(row, updates)
        row.updated_by = actor_id
        if row.id is None:
            self.db.add(row)
        await self.db.flush()
        return row

    async def draft(
        self, organization_id: str, values: Mapping[str, Any]
    ) -> PublicSiteSettings:
        """The department's settings with *values* over them, saved nowhere.

        A row of its own that is never added to the session: changing the
        stored one, even to change it back, could be written by whatever
        flushes the session next.
        """
        stored = await self.settings(organization_id)
        draft = PublicSiteSettings(
            **{
                column.key: getattr(stored, column.key)
                for column in sa_inspect(PublicSiteSettings).mapper.column_attrs
            }
        )
        apply_updates(draft, _cleaned(values))
        return draft

    async def check_elements(
        self, organization_id: str, text: Optional[str], stored: Optional[str]
    ) -> None:
        """Refuse a text whose elements are broken, or that places a form this
        department has not published or a photo it does not have.

        Only what *stored* did not place already is looked up: a form that has
        since been unpublished shows visitors nothing, and must not stop the
        rest of the page being saved.
        """
        refuse_broken(text)
        refuse_too_many(text)
        for form_id in placed_forms(text) - placed_forms(stored):
            if await self._linkable_form(organization_id, form_id) is None:
                raise ValueError("Insert one of your published public forms")
        photos = placed_photos(text) - placed_photos(stored)
        if photos - set(
            await PublicSitePhotoService(self.db).text_photos(organization_id, photos)
        ):
            raise ValueError(
                "A photo in the text is no longer kept. Remove it and insert it again"
            )

    async def _linkable_form(
        self, organization_id: str, form_id: str
    ) -> Optional[Form]:
        return await self.db.scalar(
            _linkable(organization_id).where(Form.id == str(form_id))
        )

    async def linkable_forms(self, organization_id: str) -> list[Form]:
        """The forms the settings screen may offer, by name."""
        result = await self.db.execute(_linkable(organization_id).order_by(Form.name))
        return list(result.scalars().all())

    async def placed_form(
        self, organization_id: str, form_id: str
    ) -> Optional[tuple[Form, list[str]]]:
        """A form placed on a page, with its questions, while the public can
        open it."""
        form = await self._linkable_form(organization_id, form_id)
        if form is None:
            return None
        questions = await self.db.scalars(
            select(FormField.label)
            .where(FormField.form_id == form.id)
            .where(FormField.field_type.not_in(_NOT_QUESTIONS))
            .order_by(FormField.sort_order)
        )
        return form, list(questions.all())

    async def framing_origin(self, organization_id: str, form_id: str) -> Optional[str]:
        """The department's website, as the address allowed to show this form
        in a page, or ``None`` while the form is not placed on it.

        The address is one somebody typed, and nothing proves the website
        answers there. So it is given only what placing a form asks for, and
        not every public form the department has.
        """
        row = await self.settings(organization_id)
        if not row.enabled:
            return None
        enabled = (
            await OrganizationService(self.db).get_enabled_modules(organization_id)
        ).enabled_modules
        if PUBLIC_SITE_MODULE not in enabled:
            return None
        if not await self._form_is_placed(row, form_id):
            return None
        return website_origin(row)

    async def _form_is_placed(self, row: PublicSiteSettings, form_id: str) -> bool:
        """Whether the website shows the form. A page that is off, or a post
        that is not published, does not count: anybody may ask this."""
        for name, switch in TEXT_SWITCHES.items():
            on = switch is None or getattr(row, switch)
            if on and form_id in placed_forms(getattr(row, name)):
                return True
        if not row.show_news:
            return False
        posts = await self.db.scalars(
            published_posts(str(row.organization_id)).where(
                PublicSitePost.body.like(
                    like_pattern(FORM_MARK.format(form_id=form_id)),
                    escape=LIKE_ESCAPE_CHAR,
                )
            )
        )
        return any(form_id in placed_forms(post.body) for post in posts.all())

    async def form_url(
        self, organization_id: str, form_id: Optional[str]
    ) -> Optional[str]:
        """The public address of a linked form, or ``None``.

        Decided on every request, not when the form was chosen: a form that
        has since been unpublished, made private or deleted is not linked.
        """
        base = members_address()
        if not form_id or base is None:
            return None
        form = await self._linkable_form(organization_id, form_id)
        if form is None:
            return None
        return f"{base}/f/{form.public_slug}"

    async def is_servable(self) -> bool:
        """Whether this installation has exactly one department.

        An anonymous visitor carries no department, so the website answers
        only where there is no choice to make.
        """
        count = await self.db.scalar(select(func.count()).select_from(Organization))
        return count == 1
