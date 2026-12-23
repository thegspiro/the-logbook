"""The link shortener's rules that need no database.

What a destination may be, what a code may look like, what is kept of a
visitor, and which permission each route asks for.
"""

from datetime import date

import pytest

from app.api.dependencies import PermissionChecker
from app.api.v1.endpoints.short_links import router
from app.core.permissions import DEFAULT_POSITIONS, get_all_permissions
from app.models.short_link import ShortLinkClick
from app.services.scheduled_tasks import (
    SCHEDULE,
    TASK_INTERVALS_SECONDS,
    TASK_RUNNERS,
)
from app.services.short_link_service import (
    GENERATED_CODE_ALPHABET,
    ShortLinkService,
    normalize_code,
    referrer_host,
    short_path,
    validate_destination,
)
from app.utils.user_agent import classify_user_agent

pytestmark = pytest.mark.unit

IPHONE = (
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 "
    "(KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1"
)
CHROME_WINDOWS = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"
)
EDGE_WINDOWS = CHROME_WINDOWS + " Edg/126.0.0.0"
ANDROID_PHONE = (
    "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36"
)
ANDROID_TABLET = (
    "Mozilla/5.0 (Linux; Android 14; SM-X710) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"
)
FIREFOX_LINUX = "Mozilla/5.0 (X11; Linux x86_64; rv:127.0) Gecko/20100101 Firefox/127.0"
CHROMEBOOK = (
    "Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"
)
MICROSOFT_ON_MAC = (
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 "
    "(KHTML, like Gecko) Version/17.5 Safari/605.1.15 Microsoft Outlook"
)
SAFARI_MAC = (
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 "
    "(KHTML, like Gecko) Version/17.5 Safari/605.1.15"
)


class TestDestination:
    @pytest.mark.parametrize(
        "url",
        [
            "https://example.org/open-house",
            "http://example.org",
            "https://www.facebook.com/events/123?ref=flyer#details",
            "  https://example.org/padded  ",
        ],
    )
    def test_an_http_address_is_accepted_and_trimmed(self, url):
        assert validate_destination(url) == url.strip()

    @pytest.mark.parametrize(
        "url",
        [
            "javascript:alert(1)",
            "data:text/html,<script>alert(1)</script>",
            "ftp://example.org/file",
            "file:///etc/passwd",
            "//example.org/no-scheme",
            "example.org",
            "https://",
            "https:///path-only",
            "https://yourbank.com@evil.example/login",
            "https://user:secret@example.org/",
            "https://example.org/has space",
            "https://example.org/line\nbreak",
            "https://example.org\\@evil.example",
            "",
            "   ",
        ],
    )
    def test_anything_else_is_refused(self, url):
        with pytest.raises(ValueError, match="address"):
            validate_destination(url)

    def test_an_overlong_address_is_refused(self):
        with pytest.raises(ValueError, match="too long"):
            validate_destination("https://example.org/" + "a" * 2048)


class TestCode:
    def test_a_code_is_stored_lowercase(self):
        assert normalize_code("  Open-House-2027 ") == "open-house-2027"

    @pytest.mark.parametrize(
        "code",
        ["ab", "a" * 65, "-leading", "trailing-", "has space", "sl/ash", "ünï", "a.b"],
    )
    def test_a_code_outside_the_rules_is_refused(self, code):
        with pytest.raises(ValueError, match="A short name"):
            normalize_code(code)

    def test_generated_codes_avoid_characters_misread_on_paper(self):
        assert not set("01ilo") & set(GENERATED_CODE_ALPHABET)

    def test_the_short_path(self):
        assert short_path("open-house") == "/go/open-house"


class TestWhatIsKeptOfAVisitor:
    @pytest.mark.parametrize(
        ("header", "host"),
        [
            ("https://www.facebook.com/events/123?secret=1", "facebook.com"),
            ("https://News.Example.org:8443/a/b", "news.example.org"),
            ("android-app://com.google.android.gm/", "com.google.android.gm"),
            ("not a url", None),
            ("", None),
            (None, None),
        ],
    )
    def test_only_the_referring_host_is_kept(self, header, host):
        assert referrer_host(header) == host

    def test_a_click_has_no_column_for_an_address(self):
        # The privacy promise is structural: there is nowhere to put an IP
        # address, a full referrer or a raw User-Agent.
        assert set(ShortLinkClick.__table__.columns.keys()) == {
            "id",
            "organization_id",
            "link_id",
            "clicked_at",
            "referrer_host",
            "device_type",
            "browser",
            "os",
            "visitor_hash",
        }

    def test_the_visitor_hash_is_stable_within_a_day_and_a_link(self):
        day = date(2027, 5, 1)
        first = ShortLinkService.visitor_hash("link-1", "203.0.113.7", IPHONE, day)
        again = ShortLinkService.visitor_hash("link-1", "203.0.113.7", IPHONE, day)
        assert first == again
        assert "203.0.113.7" not in first
        assert len(first) == 64

    def test_the_visitor_hash_changes_with_the_day_the_link_and_the_visitor(self):
        day = date(2027, 5, 1)
        base = ShortLinkService.visitor_hash("link-1", "203.0.113.7", IPHONE, day)
        assert base != ShortLinkService.visitor_hash(
            "link-1", "203.0.113.7", IPHONE, date(2027, 5, 2)
        )
        assert base != ShortLinkService.visitor_hash(
            "link-2", "203.0.113.7", IPHONE, day
        )
        assert base != ShortLinkService.visitor_hash(
            "link-1", "203.0.113.8", IPHONE, day
        )


class TestUserAgentFamilies:
    @pytest.mark.parametrize(
        ("user_agent", "expected"),
        [
            (IPHONE, ("mobile", "Safari", "iOS")),
            (CHROME_WINDOWS, ("desktop", "Chrome", "Windows")),
            (EDGE_WINDOWS, ("desktop", "Edge", "Windows")),
            (ANDROID_PHONE, ("mobile", "Chrome", "Android")),
            (ANDROID_TABLET, ("tablet", "Chrome", "Android")),
            (FIREFOX_LINUX, ("desktop", "Firefox", "Linux")),
            (SAFARI_MAC, ("desktop", "Safari", "macOS")),
            (CHROMEBOOK, ("desktop", "Chrome", "ChromeOS")),
            # "Microsoft" contains "cros".
            (MICROSOFT_ON_MAC, ("desktop", "Safari", "macOS")),
        ],
    )
    def test_a_browser_is_sorted_into_its_family(self, user_agent, expected):
        assert tuple(classify_user_agent(user_agent)) == expected

    @pytest.mark.parametrize(
        "user_agent",
        [
            "facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)",
            "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)",
            "Slackbot-LinkExpanding 1.0 (+https://api.slack.com/robots)",
            "WhatsApp/2.23.20.0 A",
            "Mozilla/5.0 (compatible; AhrefsBot/7.0; +http://ahrefs.com/robot/)",
            "Mozilla/5.0 (compatible; SemrushBot; +http://www.semrush.com/bot.html)",
            "Mozilla/5.0 (compatible; ExampleBot)",
            "examplebot",
            "curl/8.5.0",
            "python-requests/2.32.0",
            "",
            None,
        ],
    )
    def test_a_crawler_or_a_missing_header_is_a_bot(self, user_agent):
        assert classify_user_agent(user_agent).device_type == "bot"

    @pytest.mark.parametrize("model", ["CUBOT X30", "CUBOT", "CUBOT; wv", "CUBOT/12"])
    def test_a_phone_whose_name_ends_in_bot_is_a_phone(self, model):
        user_agent = (
            f"Mozilla/5.0 (Linux; Android 10; {model}) AppleWebKit/537.36 "
            "(KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36"
        )
        assert classify_user_agent(user_agent).device_type == "mobile"


class TestPermissions:
    def test_both_permissions_are_registered(self):
        assert {"links.view", "links.manage"} <= set(get_all_permissions())

    def test_the_seeded_officer_positions_hold_both(self):
        holders = {
            slug
            for slug, position in DEFAULT_POSITIONS.items()
            if "links.manage" in position["permissions"]
        }
        assert holders == {
            "fire_chief",
            "deputy_chief",
            "assistant_chief",
            "president",
            "public_outreach",
            "communications_officer",
        }
        for slug in holders:
            assert "links.view" in DEFAULT_POSITIONS[slug]["permissions"]

    def test_an_ordinary_member_holds_neither(self):
        granted = set(DEFAULT_POSITIONS["member"]["permissions"])
        assert not {"links.view", "links.manage"} & granted

    @pytest.mark.parametrize(
        ("path", "method", "required"),
        [
            ("", "GET", ["links.view", "links.manage"]),
            ("", "POST", ["links.manage"]),
            ("/{link_id}", "GET", ["links.view", "links.manage"]),
            ("/{link_id}", "PATCH", ["links.manage"]),
            ("/{link_id}", "DELETE", ["links.manage"]),
            ("/{link_id}/stats", "GET", ["links.view", "links.manage"]),
            ("/{link_id}/clicks/export", "GET", ["links.view", "links.manage"]),
        ],
    )
    def test_each_route_asks_for_its_permission(self, path, method, required):
        route = next(
            r
            for r in router.routes
            if getattr(r, "path", None) == path and method in getattr(r, "methods", ())
        )
        [checker] = [
            d.call
            for d in route.dependant.dependencies
            if isinstance(d.call, PermissionChecker)
        ]
        assert checker.required_permissions == required


def test_the_click_retention_task_runs_daily():
    assert "prune_short_link_clicks" in TASK_RUNNERS
    assert TASK_INTERVALS_SECONDS["prune_short_link_clicks"] == 86400
    assert SCHEDULE["prune_short_link_clicks"]["frequency"] == "daily"
