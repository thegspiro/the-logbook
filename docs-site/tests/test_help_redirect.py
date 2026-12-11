"""/help is the address every video's end card gives, so it must resolve.

The cards read "TheLogbook.us/help". There is no help page; the owner chose to
send viewers to the videos page (2026-12-10). The redirect is temporary (302)
so that a real help page can replace it without browsers having cached the
old target.
"""

import re
from pathlib import Path

CONF = Path(__file__).resolve().parent.parent / "nginx" / "default.conf"


def _location_block(conf: str, match: str) -> str:
    found = re.search(r"location\s+" + re.escape(match) + r"\s*\{([^}]*)\}", conf)
    assert found, f"no `location {match}` block in {CONF.name}"
    return found.group(1)


def test_help_redirects_to_the_videos_page() -> None:
    conf = CONF.read_text()
    for path in ("= /help", "= /help/"):
        block = _location_block(conf, path)
        assert re.search(r"return\s+302\s+/videos/;", block), path


def test_help_redirect_is_relative() -> None:
    # absolute_redirect off keeps the visitor's own host in the Location
    # header; an absolute redirect would name this container's port 8080.
    assert re.search(r"^\s*absolute_redirect\s+off;", CONF.read_text(), re.M)
