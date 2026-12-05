"""Private links to the physicals page for applicants (2026-12-05)."""

from datetime import datetime, timedelta, timezone

import pytest

from app.services import history_public_links
from app.services import screening_info_links as links

pytestmark = pytest.mark.unit

NOW = datetime(2026, 12, 5, 12, 0, tzinfo=timezone.utc)


class TestTheLink:
    def test_a_link_names_its_department_and_applicant(self):
        token = links.sign("org-1", "prospect-1", now=NOW)

        claim = links.verify(token, now=NOW)

        assert claim is not None
        assert (claim.organization_id, claim.prospect_id) == ("org-1", "prospect-1")

    def test_it_lasts_ninety_days_and_no_longer(self):
        token = links.sign("org-1", "prospect-1", now=NOW)

        assert links.verify(token, now=NOW + timedelta(days=89)) is not None
        assert links.verify(token, now=NOW + timedelta(days=90)) is None

    def test_a_changed_payload_is_refused(self):
        token = links.sign("org-1", "prospect-1", now=NOW)
        other = links.sign("org-1", "prospect-2", now=NOW)
        # The second applicant's claim under the first applicant's signature.
        forged = other.split(".")[0] + "." + token.split(".")[1]

        assert links.verify(forged, now=NOW) is None

    def test_a_history_file_link_does_not_open_it(self):
        """A key derived per purpose: one public link is never another."""
        history_token = history_public_links.sign(
            "org-1", history_public_links.KIND_PHOTO, "prospect-1", "display", now=NOW
        )

        assert links.verify(history_token, now=NOW) is None

    @pytest.mark.parametrize(
        "token",
        ["", "no-dot", "a.b.c", "é.é", "x" * 400 + ".y", "bm90LWpzb24.c2ln"],
    )
    def test_malformed_tokens_are_refused_without_raising(self, token):
        assert links.verify(token, now=NOW) is None

    def test_the_page_url_carries_a_live_token(self, monkeypatch):
        monkeypatch.setattr(links.settings, "FRONTEND_URL", "https://logbook.example")

        url = links.page_url("org-1", "prospect-1")

        assert url.startswith("https://logbook.example/physicals/")
        claim = links.verify(url.rsplit("/", 1)[1])
        assert claim is not None
        assert claim.prospect_id == "prospect-1"
