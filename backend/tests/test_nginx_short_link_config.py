"""A short link only works if every layer in front of the backend lets it through.

``/go/<code>`` is answered by the backend, but a visitor reaches the frontend's
web server first, and three things there would each quietly swallow it:

* the catch-all that serves the app for any path it does not know, which would
  show "page not found" inside the app instead of redirecting;
* the installed app's service worker, which answers navigations with the app
  shell unless the path is on its deny list;
* the Vite dev server, which does the same in development.

None of these configs runs in CI, so they are read here instead.
"""

from pathlib import Path

import pytest

from app.models.short_link import SHORT_LINK_PATH_PREFIX

pytestmark = pytest.mark.unit

REPO_ROOT = Path(__file__).resolve().parents[2]
FRONTEND_NGINX = REPO_ROOT / "frontend" / "nginx.conf"
VITE_CONFIG = REPO_ROOT / "frontend" / "vite.config.ts"


def _location(text: str, opener: str) -> str:
    start = text.index(opener)
    depth = 0
    for i in range(text.index("{", start), len(text)):
        depth += {"{": 1, "}": -1}.get(text[i], 0)
        if depth == 0:
            return text[start : i + 1]
    raise AssertionError(f"unterminated location: {opener}")


def test_the_prefix_is_the_one_these_configs_name():
    assert SHORT_LINK_PATH_PREFIX == "/go"


def test_the_frontend_site_hands_short_links_to_the_backend():
    config = FRONTEND_NGINX.read_text()
    # ^~ outranks every regex location, so neither the static-asset rule nor
    # the app's catch-all can take a path under /go/.
    location = _location(config, "location ^~ /go/ {")

    assert "proxy_pass http://backend:3001;" in location
    # Without these the backend sees one visitor, the proxy, and rate-limits
    # every member of the public together.
    assert "proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;" in location
    assert "proxy_set_header X-Real-IP $remote_addr;" in location
    # A location that adds a header of its own stops inheriting the server's
    # security headers.
    assert "add_header" not in location


def test_the_short_link_rule_is_on_the_members_site_only():
    config = FRONTEND_NGINX.read_text()
    assert config.count("location ^~ /go/ {") == 1
    members_site = config[: config.index("listen 8080;")]
    assert "location ^~ /go/ {" in members_site


def test_the_installed_app_does_not_answer_short_links_itself():
    config = VITE_CONFIG.read_text()
    deny_line = next(
        line for line in config.splitlines() if "navigateFallbackDenylist" in line
    )
    assert r"/^\/go\//" in deny_line


def test_the_dev_server_proxies_short_links():
    config = VITE_CONFIG.read_text()
    proxy = config[config.index("proxy: {") :]
    assert "'/go': {" in proxy
