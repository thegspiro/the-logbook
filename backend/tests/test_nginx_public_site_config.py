"""The public website's listener in frontend/nginx.conf.

The second server block serves the department's public website and nothing
else. Pinned: it hands every path to the backend's own router, says so with
the header that router reads, takes GET and HEAD only, and has no location
that reaches the API or the members' application.
"""

import re
from pathlib import Path

import pytest

from app.api.public import site

pytestmark = pytest.mark.unit

REPO = Path(__file__).resolve().parents[2]
CONFIG = (REPO / "frontend" / "nginx.conf").read_text()


def _public_server() -> str:
    start = CONFIG.index("listen 8080;")
    return CONFIG[CONFIG.rindex("server {", 0, start) :]


def test_it_is_the_last_server_block_and_the_only_one_on_its_port():
    assert CONFIG.count("listen 8080;") == 1
    assert _public_server().count("server {") == 1


def test_every_path_is_handed_to_the_backends_router():
    block = _public_server()
    assert f"rewrite ^(.*)$ {site.ROUTE_PREFIX}$1 break;" in block
    assert re.findall(r"^\s*location\s+(\S+)", block, re.M) == [
        "@public_site_unavailable",
        "/",
    ]


def test_it_sets_the_header_the_router_reads():
    header = re.search(r"proxy_set_header (X-Public-Site-\S+) 1;", _public_server())
    assert header is not None
    assert header.group(1).lower() == site.MAPPED_HEADER


def test_nothing_but_get_and_head_is_accepted():
    assert re.search(r"limit_except GET HEAD \{\s*deny all;\s*\}", _public_server())


def test_the_members_application_is_not_served_here():
    block = _public_server()
    assert "/api" not in re.sub(r"#.*", "", block)
    assert "try_files" not in block
    assert "index.html" not in block


def test_the_backends_own_policy_is_replaced_not_doubled():
    block = _public_server()
    assert "proxy_hide_header Content-Security-Policy;" in block
    assert block.count("add_header Content-Security-Policy") == 1
    assert "upgrade-insecure-requests" not in re.sub(r"#.*", "", block)


def test_its_policy_lets_the_pages_load_their_own_files_and_nothing_else():
    policy = re.search(
        r'add_header Content-Security-Policy "([^"]*)"', _public_server()
    )
    assert policy is not None
    # A form placed in a page adds to it, and only there: see the map below.
    own, addition, nothing = policy.group(1).partition("$public_site_form_policy")
    assert (addition, nothing) == ("$public_site_form_policy", "")
    assert dict(part.split(" ", 1) for part in own.split("; ")) == {
        "default-src": "'none'",
        "style-src": "'self'",
        "img-src": "'self'",
        "font-src": "'self'",
        "base-uri": "'none'",
        "form-action": "'none'",
        "frame-ancestors": "'none'",
    }


def test_a_page_with_a_form_may_frame_the_members_address_and_no_other_page_may():
    rule = re.search(r"map \$(\S+) \$public_site_form_policy \{(.*?)\n\}", CONFIG, re.S)
    assert rule is not None
    header = site.FRAMES_HEADER.lower().replace("-", "_")
    assert rule.group(1) == f"upstream_http_{header}"
    assert re.findall(r'^\s*(\S+)\s+"([^"]*)";$', rule.group(2), re.M) == [
        ("default", f"; script-src 'self'; frame-src $upstream_http_{header}"),
        ('""', ""),
    ]
    assert f"proxy_hide_header {site.FRAMES_HEADER};" in _public_server()


def test_static_files_never_answer_for_the_api():
    # The static rule is a regex, which nginx prefers over a plain prefix: the
    # History widget's logo (/api/public/v1/branding/icon/192.png) was looked
    # for on disk and answered 404. ^~ keeps every /api path on the proxy.
    conf = (Path(__file__).resolve().parents[2] / "frontend" / "nginx.conf").read_text()
    assert "location ^~ /api {" in conf
    assert "location /api {" not in conf
