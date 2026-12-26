"""The fire station look: a department's colors, its drawings and its pages."""

import re
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pytest
from pydantic import ValidationError
from starlette.requests import Request

from app.api.public import site
from app.models.public_site import (
    LETTERING_MAX_LENGTH,
    PublicSitePost,
    PublicSiteSettings,
)
from app.models.user import Organization
from app.schemas.public_site import PublicSiteSettingsUpdate
from app.services import branding_service
from app.services.public_site_station import (
    COLOR_FIELDS,
    INK,
    PAPER,
    PRESETS,
    color_properties,
    color_rule,
    contrast,
    engine_preview,
    gauge_drawing,
)

_TEMPLATES = Path(site.__file__).resolve().parents[2] / "templates" / "public_site"

#: The hard cases a color picker can hand over, beside every preset.
_ANY_COLORS = ("#000000", "#ffffff", "#ffe600", "#cbdd2a", "#1f3f77", "#808080")


def _row(**values) -> PublicSiteSettings:
    return PublicSiteSettings(**values)


@pytest.mark.unit
class TestTheColors:
    @pytest.mark.parametrize("color", _ANY_COLORS)
    def test_colored_text_reads_at_aaa_whatever_the_door(self, color):
        accent = color_properties(_row(door_color=color))["accent"]
        for paper in PAPER:
            assert contrast(accent, paper) >= 7

    @pytest.mark.parametrize("color", _ANY_COLORS)
    def test_the_lettering_is_legible_on_any_cab(self, color):
        colors = color_properties(_row(apparatus_cab_color=color))
        assert contrast(colors["engine-lettering"], colors["engine-cab"]) >= 4.5

    def test_a_black_engine_still_stands_off_the_dark_bay(self):
        colors = color_properties(
            _row(apparatus_color="#000000", apparatus_cab_color="#000000")
        )
        assert contrast(colors["engine-body"], INK) >= 1.6
        assert contrast(colors["engine-cab"], INK) >= 1.6

    @pytest.mark.parametrize("color", _ANY_COLORS)
    def test_the_door_shows_its_panels(self, color):
        colors = color_properties(_row(door_color=color))
        assert colors["door"] == color
        assert {colors["door-shade"], colors["door-light"]} != {color}

    def test_none_chosen_is_the_first_preset(self):
        colors = color_properties(_row())
        assert colors["door"] == PRESETS[0]["door_color"]
        assert colors["engine-body"] == PRESETS[0]["apparatus_color"]

    def test_the_theme_block_has_the_default_accent_and_paper(self):
        css = (_TEMPLATES / "site.css").read_text(encoding="utf-8")
        block = re.search(r"\.theme-station \{([^}]*)\}", css)
        assert block is not None
        theme = dict(re.findall(r"--([a-z-]+): ([^;]+);", block.group(1)))
        assert theme["accent"] == color_properties(_row())["accent"]
        assert (theme["page-bg"], theme["surface-bg"]) == PAPER
        assert theme["page-text"] == INK

    def test_a_stored_value_that_is_not_a_color_never_reaches_the_stylesheet(self):
        rule = color_rule(_row(door_color="red}*{x"))
        assert "x" not in rule.replace("hex", "")
        assert f"--door: {PRESETS[0]['door_color']};" in rule

    def test_every_preset_is_one_the_settings_accept(self):
        for preset in PRESETS:
            colors = {name: preset[name] for name in COLOR_FIELDS}
            saved = PublicSiteSettingsUpdate(**colors)
            assert saved.model_dump(exclude_unset=True) == colors

    @pytest.mark.parametrize("bad", ["red", "#fff", "#12345g", "#1234567", "url(x)"])
    def test_anything_but_six_digits_is_refused(self, bad):
        with pytest.raises(ValidationError):
            PublicSiteSettingsUpdate(door_color=bad)

    def test_a_color_is_stored_in_one_form_and_a_blank_is_none(self):
        update = PublicSiteSettingsUpdate(door_color=" #B3151D ", apparatus_color="")
        assert (update.door_color, update.apparatus_color) == ("#b3151d", None)

    def test_lettering_is_held_to_what_fits(self):
        with pytest.raises(ValidationError):
            PublicSiteSettingsUpdate(
                apparatus_lettering="x" * (LETTERING_MAX_LENGTH + 1)
            )

    @pytest.mark.parametrize(
        ("typed", "stored"),
        [
            ("Engine\u00a081", "Engine 81"),
            (" OAK\u200b\nVILLE ", "OAK VILLE"),
            ("\u200b", None),
            ("", None),
        ],
    )
    def test_pasted_lettering_is_tidied_and_never_blocks_a_save(self, typed, stored):
        update = PublicSiteSettingsUpdate(apparatus_lettering=typed)
        assert update.apparatus_lettering == stored


@pytest.mark.unit
class TestTheDrawings:
    def test_the_settings_picture_is_painted_and_escaped(self):
        svg = engine_preview(
            _row(apparatus_color="#cbdd2a", apparatus_lettering="<b>&")
        )
        assert svg.startswith("<svg")
        assert 'fill="#cbdd2a"' in svg
        assert "&lt;b&gt;&amp;" in svg
        assert "<b>" not in svg
        # No stylesheet reaches an image, so no class may be left to paint.
        assert set(re.findall(r'class="([^"]*)"', svg)) == {"engine"}

    def test_the_gauge_runs_from_empty_to_full(self):
        assert gauge_drawing(0).arc is None
        # Just past half a turn (75%), the arc must be drawn the long way round.
        assert " 0 0 1 " in str(gauge_drawing(74).arc)
        assert " 0 1 1 " in str(gauge_drawing(76).arc)
        assert gauge_drawing(140) == gauge_drawing(100)
        assert gauge_drawing(50).needle.split("L")[1] == "210.0 72.0"

    def test_no_drawing_or_page_carries_an_inline_style(self):
        """The site's content policy refuses one, so it would do nothing."""
        for template in _TEMPLATES.glob("*.html"):
            assert "style=" not in template.read_text(encoding="utf-8"), template.name


def _request() -> Request:
    return Request(
        {
            "type": "http",
            "method": "GET",
            "path": "/",
            "headers": [(b"x-public-site-mapped", b"1")],
            "query_string": b"",
        }
    )


async def _site(db, **fields) -> Organization:
    org = Organization(name="Falls Church VFD", slug="fcvfd", founded_year=1925)
    db.add(org)
    await db.flush()
    db.add(
        PublicSiteSettings(
            organization_id=str(org.id),
            **{"enabled": True, "theme": "station", **fields},
        )
    )
    await db.flush()
    return org


def _text(response) -> str:
    return response.body.decode("utf-8")


@pytest.fixture
def _no_cached_logo():
    branding_service.reset_branding_cache()
    yield
    branding_service.reset_branding_cache()


@pytest.mark.integration
@pytest.mark.usefixtures("_no_cached_logo")
class TestThePages:
    async def test_the_home_page_draws_the_departments_engine(self, db_session):
        await _site(
            db_session,
            tagline="Neighbors helping neighbors",
            welcome_text="We are volunteers.",
            apparatus_lettering="FALLS CHURCH",
            show_join=True,
            join_text="No experience needed.\n\nCome on Tuesday.",
        )
        body = _text(await site.home(_request(), db_session))
        assert body.count("<h1") == 1
        assert re.search(r"<h1[^>]*>Falls Church VFD</h1>", body)
        assert "Neighbors helping neighbors</p>" in body
        assert ">FALLS CHURCH</text>" in body
        assert "<p>No experience needed.</p>" in body
        # Nothing for the two places that are switched off.
        assert "Invite us" not in body
        assert "Support us" not in body

    async def test_a_founding_year_is_shown_only_where_a_page_tells_it(
        self, db_session
    ):
        org = await _site(db_session)
        assert "1925" not in _text(await site.home(_request(), db_session))
        row = await site.PublicSiteService(db_session).settings(str(org.id))
        row.show_about = True
        await db_session.flush()
        assert "1925" in _text(await site.home(_request(), db_session))

    async def test_its_stylesheet_is_linked_and_carries_the_colors(self, db_session):
        org = await _site(db_session, door_color="#1f3f77")
        body = _text(await site.home(_request(), db_session))
        link = re.search(r'href="/assets/station-look\?v=([0-9a-f]{12})"', body)
        assert link is not None
        sheet = await site.station_look(v=link.group(1), db=db_session)
        assert sheet.status_code == 200
        assert "--door: #1f3f77;" in _text(sheet)
        assert "@@" not in _text(sheet)

        row = await site.PublicSiteService(db_session).settings(str(org.id))
        row.door_color = "#cbdd2a"
        await db_session.flush()
        stale = await site.station_look(v=link.group(1), db=db_session)
        assert stale.status_code == 404

    async def test_no_other_look_links_or_serves_it(self, db_session):
        await _site(db_session, theme="classic")
        body = _text(await site.home(_request(), db_session))
        assert "station-look" not in body
        assert (await site.station_look(v="", db=db_session)).status_code == 404

    async def test_what_a_department_types_is_text(self, db_session):
        await _site(
            db_session,
            tagline="<script>x</script>",
            apparatus_lettering="<b>A&B</b>",
            welcome_text="<img src=x>",
        )
        body = _text(await site.home(_request(), db_session))
        assert "<script" not in body
        assert "<img src=x>" not in body
        assert "&lt;b&gt;A&amp;B&lt;/b&gt;</text>" in body

    async def test_a_long_emergency_notice_has_its_own_line(self, db_session):
        org = await _site(db_session, emergency_notice="In an emergency, call 911")
        assert 'class="bar-notice"' in _text(await site.home(_request(), db_session))
        row = await site.PublicSiteService(db_session).settings(str(org.id))
        row.emergency_notice = "In an emergency, call 911. " * 3
        await db_session.flush()
        body = _text(await site.home(_request(), db_session))
        assert 'class="bar-notice"' not in body
        assert 'class="emergency"' in body

    async def test_old_news_is_dated_with_its_year(self, db_session):
        org = await _site(db_session, show_news=True)
        now = datetime.now(timezone.utc)
        for slug, published in (("new", now), ("old", now - timedelta(days=400))):
            db_session.add(
                PublicSitePost(
                    organization_id=str(org.id),
                    title=slug,
                    slug=slug,
                    body="Text.",
                    status="published",
                    published_at=published - timedelta(minutes=1),
                )
            )
        await db_session.flush()
        body = _text(await site.home(_request(), db_session))
        briefs = re.findall(r'<time class="big-type"[^>]*>([^<]+)</time>', body)
        assert re.fullmatch(r"[A-Z][a-z]{2} \d{1,2}", briefs[0])
        assert re.fullmatch(r"[A-Z][a-z]{2} \d{4}", briefs[1])

    @pytest.mark.parametrize("name", ["sofia-sans", "sofia-sans-extra-condensed"])
    async def test_its_fonts_are_served_from_the_website(self, name):
        request = Request(
            {
                "type": "http",
                "method": "GET",
                "path": f"/public-site/assets/{name}",
                "headers": [],
                "query_string": b"",
            }
        )
        response = await site.font(request)
        assert response.media_type == "font/woff2"
        assert response.body[:4] == b"wOF2"
