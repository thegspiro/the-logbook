"""Every help link on a notice opens a wiki heading that exists.

The docs link check reads Markdown, not Python, so a renamed wiki heading
would otherwise leave administrators on the wrong part of the page.
"""

import json
import re
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pytest

from app.api.v1.endpoints.system_notices import _KEY_CUSTODY_NOTICE
from app.services import system_notices

WIKI_DIR = Path(__file__).resolve().parents[2] / "wiki"
WIKI_BASE = "https://github.com/thegspiro/the-logbook/wiki/"


def _anchors(page: str) -> set[str]:
    """GitHub's anchors: lowercase, punctuation dropped, spaces to hyphens."""
    text = (WIKI_DIR / f"{page}.md").read_text(encoding="utf-8")
    headings = re.findall(r"^#{1,6} (.+)$", text, flags=re.MULTILINE)
    return {
        re.sub(r"[^\w\- ]", "", heading.strip().lower()).replace(" ", "-")
        for heading in headings
    }


@pytest.mark.unit
def test_backup_notices_link_to_existing_help_sections(tmp_path, monkeypatch):
    long_ago = datetime.now(timezone.utc) - timedelta(days=5)
    status = tmp_path / ".backup_status"
    status.write_text(
        json.dumps(
            {
                "last_run": long_ago.strftime("%Y-%m-%dT%H:%M:%SZ"),
                "ok": False,
                "encrypted": False,
            }
        )
    )
    monkeypatch.setattr(system_notices, "BACKUP_STATUS_PATH", status)
    raised = {n.key: n for n in system_notices.current_notices()}
    raised[_KEY_CUSTODY_NOTICE.key] = _KEY_CUSTODY_NOTICE

    for key in (
        system_notices.BACKUPS_NOT_ENCRYPTED,
        system_notices.BACKUP_FAILED,
        system_notices.BACKUP_OVERDUE,
        system_notices.KEY_CUSTODY_UNCONFIRMED,
    ):
        url = raised[key].help_url
        assert url is not None, key
        assert url.startswith(WIKI_BASE), url
        page, _, anchor = url.removeprefix(WIKI_BASE).partition("#")
        assert anchor in _anchors(page), url
