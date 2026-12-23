"""Sort a browser's User-Agent header into a few coarse families.

The link shortener's click report wants "phone or desktop, which browser",
not a fingerprint. This keeps only that: a device type, a browser family and
an operating-system family, each from a short fixed list, so nothing stored
can single a visitor out.

Hand-written rather than a parsing library on purpose. The full libraries
exist to name every version of every client; a click report needs five
buckets, and a dependency that must be updated as browsers change is a poor
trade for that.
"""

import re
from typing import NamedTuple

DEVICE_DESKTOP = "desktop"
DEVICE_MOBILE = "mobile"
DEVICE_TABLET = "tablet"
DEVICE_BOT = "bot"
DEVICE_OTHER = "other"

# Crawlers, link-preview fetchers, uptime monitors and HTTP libraries. A chat
# app fetching a preview of a pasted link is the common one, and counting it
# would show clicks nobody made.
#
# "bot" counts only as crawlers write it: ahead of a version, a separator or
# the page that explains the crawler. A phone model can end in the same three
# letters (CUBOT), so a bare word does not count and that maker is left out by
# name.
_BOT = re.compile(
    r"(?<!cu)bot(?:[/;)\-]|\.html?\b|$)|crawl|spider|slurp|preview|facebookexternalhit|whatsapp/|"
    r"telegram|skypeuripreview|embedly|curl/|wget/|python-|go-http-client|"
    r"okhttp|java/|libwww|httpclient|headless|monitor|pingdom|lighthouse|"
    r"scrapy|feedfetcher|axios/|node-fetch|postman",
    re.IGNORECASE,
)

# A whole word: "Microsoft" contains "cros" too.
_CROS = re.compile(r"\bcros\b")


class UserAgentFamily(NamedTuple):
    device_type: str
    browser: str
    os: str


def _os(ua: str) -> str:
    if "iphone" in ua or "ipad" in ua or "ipod" in ua:
        return "iOS"
    # Before Linux: an Android User-Agent names both.
    if "android" in ua:
        return "Android"
    if "windows" in ua:
        return "Windows"
    if _CROS.search(ua):
        return "ChromeOS"
    if "macintosh" in ua or "mac os x" in ua:
        return "macOS"
    if "linux" in ua or "x11" in ua:
        return "Linux"
    return "Other"


def _browser(ua: str) -> str:
    # Order matters: Edge, Opera and Samsung Internet all also say "Chrome",
    # and Chrome also says "Safari".
    if "edg/" in ua or "edga/" in ua or "edgios/" in ua:
        return "Edge"
    if "opr/" in ua or "opera" in ua:
        return "Opera"
    if "samsungbrowser" in ua:
        return "Samsung Internet"
    if "firefox/" in ua or "fxios/" in ua:
        return "Firefox"
    if "chrome/" in ua or "crios/" in ua:
        return "Chrome"
    if "safari/" in ua:
        return "Safari"
    return "Other"


def _device(ua: str) -> str:
    if "ipad" in ua or "tablet" in ua:
        return DEVICE_TABLET
    # Android phones say "Mobile"; Android tablets leave it out.
    if "android" in ua:
        return DEVICE_MOBILE if "mobile" in ua else DEVICE_TABLET
    if "iphone" in ua or "ipod" in ua or "mobi" in ua:
        return DEVICE_MOBILE
    if (
        "windows" in ua
        or "macintosh" in ua
        or "x11" in ua
        or "linux" in ua
        or _CROS.search(ua)
    ):
        return DEVICE_DESKTOP
    return DEVICE_OTHER


def classify_user_agent(user_agent: str | None) -> UserAgentFamily:
    """The device, browser and OS family a User-Agent header names.

    A missing header is filed as a bot: every browser sends one, so its
    absence is a script.
    """
    raw = (user_agent or "").strip()
    if not raw or _BOT.search(raw):
        return UserAgentFamily(DEVICE_BOT, "Other", "Other")
    ua = raw.lower()
    return UserAgentFamily(_device(ua), _browser(ua), _os(ua))
