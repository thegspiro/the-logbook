"""Forms, photos and buttons placed in the text of a public website page.

Pinned:

* only the exact shapes are elements; every other text is printed as text;
* a visitor gets the form framed in the page, on a page whose policy allows
  that one frame and that one script, and every other page allows neither;
* a form that cannot be filled in there is a button to its own page, and one
  that is no longer public, or a button to a page that is off, is left out;
* a preview frames nothing: it draws the form;
* a form is stored only when it is one of the department's own public forms;
* a form may be framed by the department's website without being listed.
"""

from datetime import datetime, timedelta, timezone

import pytest

from app.api.public import site
from app.models.forms import FieldType, FormField, FormStatus
from app.models.public_site import PublicSitePost
from app.models.user import Organization
from app.services.public_site_elements import (
    BUTTON_PAGES,
    MAX_ELEMENTS,
    PlacedButton,
    PlacedForm,
    PlacedPhoto,
    Words,
    blocks,
    refuse_broken,
    refuse_too_many,
    words_only,
)
from app.services.public_site_news_service import PublicSiteNewsService
from app.services.public_site_service import (
    PUBLIC_SITE_MODULE,
    PublicSiteService,
    app_settings,
)
from tests.test_public_site_draft import DRAFT, _draft
from tests.test_public_site_news import _no_cached_logo, _site_with_posts
from tests.test_public_site_pages import _form
from tests.test_public_site_preview import PREVIEW, PUBLIC, _manager

__all__ = ["_no_cached_logo"]

FORM_ID = "3f0c1a52-8f0e-4c53-9d0b-6d9a5b8b7f10"
MEMBERS = "https://logbook.fcvfd.example"
WEBSITE = "https://www.fcvfd.example"


def _placed(form) -> str:
    return f"[[form {form.id}]]"


@pytest.mark.unit
class TestReadingAText:
    def test_elements_are_found_among_the_paragraphs_in_order(self):
        text = (
            f"Hello.\n\n[[form {FORM_ID}]]\r\n\r\n[[button join How to join]]\n\n"
            f"[[photo {FORM_ID} Engine 2 in the bay]]\n\n"
            "Bye.\n\n[[button https://example.org/a?b=1#c Buy tickets]]"
        )
        assert blocks(text) == [
            Words("Hello."),
            PlacedForm(FORM_ID),
            PlacedButton("How to join", page="join", url=None),
            PlacedPhoto(FORM_ID, "Engine 2 in the bay"),
            Words("Bye."),
            PlacedButton("Buy tickets", page=None, url="https://example.org/a?b=1#c"),
        ]
        assert words_only(text) == ["Hello.", "Bye."]

    @pytest.mark.parametrize(
        "text",
        [
            "[[form]]",
            "[[form 12]]",
            f"See [[form {FORM_ID}]] here",
            f"[[form {FORM_ID}]]\nand more",
            "[[button nowhere Go]]",
            "[[button join]]",
            "[[button join  ]]",
            "[[button http://example.org Go]]",
            "[[button javascript:alert(1) Go]]",
            "[[button https://user:pass@example.org Go]]",
            "[[button https://example.org:port Go]]",
            "[[button https:///nohost Go]]",
            f"[[button join {'x' * 61}]]",
            "[[photo 1]]",
            f"[[photo {FORM_ID}]]",
            f"[[photo {FORM_ID} {'x' * 201}]]",
            "[[video 1]]",
            "[1] A footnote",
        ],
    )
    def test_anything_else_is_text(self, text):
        assert blocks(text) == [Words(text)]

    @pytest.mark.parametrize(
        "text", ["[[form 12]]", "[[photo 12]]", "[[button nowhere Go]]"]
    )
    def test_a_broken_element_is_refused_when_saved(self, text):
        with pytest.raises(ValueError, match="insert it again"):
            refuse_broken(f"Hello.\n\n{text}")

    def test_a_text_holds_only_so_many(self):
        """Each is looked up, and most are fetched, on every visit."""
        button = "[[button home Home]]\n\n"
        refuse_too_many(button * MAX_ELEMENTS + "Words.\n\n" * 50)
        with pytest.raises(ValueError, match="up to 20 forms, photos and buttons"):
            refuse_too_many(button * (MAX_ELEMENTS + 1))

    def test_other_brackets_are_not(self):
        refuse_broken("[1] A footnote\n\n[[video 1]]\n\nSee [[form]] above")

    def test_a_button_can_open_every_page_of_the_website(self):
        assert BUTTON_PAGES == tuple(page.key for page in site._PAGES)


@pytest.fixture
def _addresses(monkeypatch):
    monkeypatch.setattr(app_settings, "FRONTEND_URL", MEMBERS)


async def _website(db, **settings) -> Organization:
    return await _site_with_posts(db, **{"public_url": WEBSITE, **settings})


async def _open_form(db, org, name="Volunteer interest", **values):
    form = await _form(db, org, name)
    for key, value in {"require_authentication": False, **values}.items():
        setattr(form, key, value)
    await db.flush()
    return form


async def _write(db, org, **texts) -> None:
    await PublicSiteService(db).update_settings(str(org.id), texts, None)


@pytest.mark.integration
@pytest.mark.usefixtures("_no_cached_logo", "_addresses")
class TestAFormOnAPage:
    @pytest.mark.parametrize(
        ("column", "switch", "path"),
        [
            ("welcome_text", None, "/"),
            ("about_text", "show_about", "/about"),
            ("join_text", "show_join", "/join"),
            ("support_text", "show_support", "/support"),
            ("contact_text", "show_contact", "/contact"),
        ],
    )
    @pytest.mark.parametrize("theme", ["classic", "station"])
    async def test_is_framed_between_the_paragraphs_around_it(
        self, db_session, column, switch, path, theme
    ):
        org = await _website(
            db_session, theme=theme, **({switch: True} if switch else {})
        )
        form = await _open_form(db_session, org)
        await _write(
            db_session, org, **{column: f"Before.\n\n{_placed(form)}\n\nAfter."}
        )
        async with _manager(db_session, org) as client:
            page = await client.get(f"{PUBLIC}{path}")
        frame = page.text.index(f'src="{MEMBERS}/embed/f/{form.public_slug}"')
        assert page.text.index("Before.") < frame < page.text.index("<p>After.</p>")
        assert 'title="Volunteer interest"' in page.text
        assert f'href="{MEMBERS}/f/{form.public_slug}"' in page.text
        assert "[[" not in page.text
        assert page.headers[site.FRAMES_HEADER] == MEMBERS
        assert page.text.count("<script") == 1

    async def test_and_on_a_news_post_but_not_in_what_lists_it(self, db_session):
        org = await _website(db_session)
        form = await _open_form(db_session, org)
        await PublicSiteNewsService(db_session).create_post(
            str(org.id),
            {
                "title": "Sign up",
                "body": f"{_placed(form)}\n\nWe need drivers.",
                "status": "published",
            },
            None,
        )
        async with _manager(db_session, org) as client:
            post = await client.get(f"{PUBLIC}/news/sign-up")
            others = [
                await client.get(f"{PUBLIC}{path}")
                for path in ("/", "/news", "/news/feed.xml")
            ]
        assert "<iframe" in post.text
        assert post.headers[site.FRAMES_HEADER] == MEMBERS
        for other in others:
            assert other.status_code == 200
            assert "[[" not in other.text
            assert "<iframe" not in other.text
        assert "We need drivers." in others[1].text

    async def test_a_page_with_no_form_allows_no_frame_and_runs_no_script(
        self, db_session
    ):
        org = await _website(db_session, about_text="Words.", show_about=True)
        async with _manager(db_session, org) as client:
            page = await client.get(f"{PUBLIC}/about")
        assert site.FRAMES_HEADER not in page.headers
        assert "<script" not in page.text

    @pytest.mark.parametrize(
        ("settings", "form_values"),
        [
            ({"public_url": None}, {}),
            ({"public_url": "http://www.fcvfd.example"}, {}),
            ({}, {"require_authentication": True}),
            ({}, {"allow_multiple_submissions": False}),
        ],
    )
    async def test_one_that_cannot_be_filled_in_there_is_a_button(
        self, db_session, settings, form_values
    ):
        org = await _website(db_session, show_about=True, **settings)
        form = await _open_form(db_session, org, **form_values)
        await _write(db_session, org, about_text=_placed(form))
        async with _manager(db_session, org) as client:
            page = await client.get(f"{PUBLIC}/about")
        assert "<iframe" not in page.text
        assert site.FRAMES_HEADER not in page.headers
        assert (
            f'<a class="button" href="{MEMBERS}/f/{form.public_slug}" '
            'rel="noopener noreferrer">Volunteer interest</a>' in page.text
        )

    async def test_one_no_longer_public_is_left_out_and_the_preview_says_so(
        self, db_session
    ):
        org = await _website(db_session, show_about=True)
        form = await _open_form(db_session, org)
        await _write(db_session, org, about_text=f"Words.\n\n{_placed(form)}")
        form.status = FormStatus.ARCHIVED
        await db_session.flush()
        async with _manager(db_session, org) as client:
            page = await client.get(f"{PUBLIC}/about")
            preview = await client.get(f"{PREVIEW}/about")
        assert "Volunteer interest" not in page.text
        assert "[[" not in page.text
        assert "no longer open to the public" not in page.text
        assert "no longer open to the public" in preview.text

    async def test_a_preview_draws_it_and_frames_nothing(self, db_session):
        org = await _website(db_session)
        form = await _open_form(db_session, org)
        for number, (label, kind) in enumerate(
            [
                ("About you", FieldType.SECTION_HEADER),
                *((f"Question {n}", FieldType.TEXT) for n in range(1, 9)),
            ]
        ):
            db_session.add(
                FormField(
                    form_id=form.id, label=label, field_type=kind, sort_order=number
                )
            )
        await db_session.flush()
        async with _manager(db_session, org) as client:
            draft = await client.post(
                DRAFT, json=_draft("about", about_text=_placed(form))
            )
        assert draft.status_code == 200
        assert "<iframe" not in draft.text
        assert "<script" not in draft.text
        assert site.FRAMES_HEADER not in draft.headers
        assert "Volunteer interest" in draft.text
        assert "Question 6" in draft.text
        assert "Question 7" not in draft.text
        assert "2 more questions" in draft.text
        assert "About you" not in draft.text

    async def test_the_script_is_served_only_while_the_website_is(self, db_session):
        org = await _website(db_session)
        async with _manager(db_session, org) as client:
            script = await client.get(f"{PUBLIC}/assets/form-frames.js")
            await _write(db_session, org, enabled=False)
            gone = await client.get(f"{PUBLIC}/assets/form-frames.js")
        assert script.status_code == 200
        assert script.headers["content-type"].startswith("text/javascript")
        assert "logbook:form-height" in script.text
        assert gone.status_code == 404


@pytest.mark.integration
@pytest.mark.usefixtures("_no_cached_logo", "_addresses")
class TestAButton:
    async def test_opens_a_page_or_an_address_and_is_left_out_with_its_page(
        self, db_session
    ):
        org = await _website(db_session, show_about=True)
        await _write(
            db_session,
            org,
            about_text=(
                "[[button news Read <our> news]]\n\n[[button join Join us today]]\n\n"
                '[[button https://example.org/?a="b" Buy tickets]]'
            ),
        )
        async with _manager(db_session, org) as client:
            page = await client.get(f"{PUBLIC}/about")
            preview = await client.get(f"{PREVIEW}/about")
        assert (
            '<a class="button" href="/public-site/news">Read &lt;our&gt; news</a>'
            in page.text
        )
        assert "https://example.org/?a=&#34;b&#34;" in page.text
        assert "Join us today" not in page.text
        assert "“Join us today” opens a page that is not on the website" in preview.text


@pytest.mark.integration
@pytest.mark.usefixtures("_addresses")
class TestSaving:
    async def test_another_departments_form_is_refused(self, db_session):
        org = await _website(db_session)
        other = Organization(name="Elsewhere VFD", slug="elsewhere")
        db_session.add(other)
        await db_session.flush()
        theirs = await _open_form(db_session, other)
        with pytest.raises(ValueError, match="your published public forms"):
            await _write(db_session, org, about_text=_placed(theirs))
        with pytest.raises(ValueError, match="your published public forms"):
            await PublicSiteNewsService(db_session).create_post(
                str(org.id), {"title": "T", "body": _placed(theirs)}, None
            )

    async def test_a_page_and_a_post_with_too_many_are_refused(self, db_session):
        org = await _website(db_session)
        text = "[[button home Home]]\n\n" * (MAX_ELEMENTS + 1)
        with pytest.raises(ValueError, match="up to 20"):
            await _write(db_session, org, about_text=text)
        with pytest.raises(ValueError, match="up to 20"):
            await PublicSiteNewsService(db_session).create_post(
                str(org.id), {"title": "T", "body": text}, None
            )

    async def test_a_form_unpublished_since_does_not_stop_a_save(self, db_session):
        org = await _website(db_session)
        form = await _open_form(db_session, org)
        await _write(db_session, org, about_text=_placed(form))
        post = PublicSitePost(
            organization_id=str(org.id),
            title="T",
            slug="t",
            body=_placed(form),
            status="draft",
        )
        db_session.add(post)
        form.is_public = False
        await db_session.flush()
        await _write(db_session, org, about_text=f"More.\n\n{_placed(form)}")
        await PublicSiteNewsService(db_session).update_post(
            str(org.id), str(post.id), {"body": f"More.\n\n{_placed(form)}"}, None
        )
        with pytest.raises(ValueError, match="your published public forms"):
            await _write(db_session, org, join_text=_placed(form))


@pytest.mark.integration
@pytest.mark.usefixtures("_addresses")
class TestWhoMayFrameAForm:
    async def _site_with_a_form(self, db):
        org = await _website(db)
        form = await _open_form(db, org)
        await _write(db, org, show_about=True, about_text=_placed(form))

        async def origin():
            return await PublicSiteService(db).framing_origin(str(org.id), form.id)

        return org, form, origin

    async def test_the_departments_website_while_it_is_published(self, db_session):
        org, _, origin = await self._site_with_a_form(db_session)
        assert await origin() == WEBSITE
        await _write(db_session, org, public_url="http://www.fcvfd.example")
        assert await origin() is None
        await _write(db_session, org, public_url=WEBSITE, enabled=False)
        assert await origin() is None

    async def test_only_a_form_placed_in_one_of_its_texts(self, db_session):
        org, form, origin = await self._site_with_a_form(db_session)
        other = await _open_form(db_session, org)
        service = PublicSiteService(db_session)
        assert await service.framing_origin(str(org.id), other.id) is None

        await _write(db_session, org, about_text="No form.")
        assert await origin() is None

    async def test_only_while_the_public_can_see_it_there(self, db_session):
        """The answer is public, so it must not tell of a page or post that is
        not."""
        org, form, origin = await self._site_with_a_form(db_session)
        await _write(db_session, org, show_about=False)
        assert await origin() is None

        now = datetime.now(timezone.utc)
        post = PublicSitePost(
            organization_id=str(org.id),
            title="T",
            slug="t",
            body=f"Sign up.\n\n{_placed(form)}",
            status="draft",
        )
        db_session.add(post)
        for status, published_at, expected in (
            ("draft", None, None),
            ("published", now + timedelta(days=1), None),
            ("published", now - timedelta(days=1), WEBSITE),
        ):
            post.status, post.published_at = status, published_at
            await db_session.flush()
            assert await origin() == expected
        await _write(db_session, org, show_news=False)
        assert await origin() is None

    async def test_and_not_while_its_module_is_off(self, db_session):
        org, _, origin = await self._site_with_a_form(db_session)
        org.settings = {
            "modules": {PUBLIC_SITE_MODULE: False, "_user_configured": True}
        }
        await db_session.flush()
        assert await origin() is None
