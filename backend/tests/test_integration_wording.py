"""What the integrations screens and messages tell people is what happens."""

from datetime import datetime, timezone
from unittest.mock import AsyncMock

import pytest
from fastapi import HTTPException

from app.api.v1.endpoints.integrations import INTEGRATION_CATALOG, _validate_config
from app.schemas.integration import SECRET_CONFIG_KEYS
from app.services import google_workspace_attention_digest as digest
from app.services.integration_services import weather_service
from app.services.integration_services.microsoft_365_service import (
    MICROSOFT_365_PROVIDER,
)
from app.services.integration_services.notification_dispatch import (
    localize_chat_times,
)

pytestmark = pytest.mark.unit

INSTANCE = "https://acme.my.salesforce.com"


def _description(integration_type: str) -> str:
    (entry,) = [
        e for e in INTEGRATION_CATALOG if e["integration_type"] == integration_type
    ]
    return entry["description"].lower()


class TestSettingsRefusals:
    def test_a_refusal_names_the_field_and_not_what_was_typed(self):
        with pytest.raises(HTTPException) as refused:
            _validate_config(
                "salesforce",
                {"instance_url": INSTANCE, "client_secret": ["hunter2-secret"]},
            )

        detail = refused.value.detail
        assert detail == "Client Secret: Input should be a valid string"

    def test_every_problem_is_listed(self):
        with pytest.raises(HTTPException) as refused:
            _validate_config(
                "nfirs-export", {"state_code": "VIRGINIA", "state_fdid": 5}
            )

        assert "State Code: " in refused.value.detail
        assert "Fire Department ID (FDID): " in refused.value.detail
        assert "pydantic" not in refused.value.detail

    def test_salesforce_accepts_the_webhook_secret_its_webhook_needs(self):
        config = _validate_config(
            "salesforce", {"instance_url": INSTANCE, "webhook_secret": "s3cret"}
        )

        assert config["webhook_secret"] == "s3cret"
        assert "webhook_secret" in SECRET_CONFIG_KEYS


class TestCatalogPromises:
    def test_documenso_is_not_said_to_send_documents(self):
        # Nothing calls DocumensoService.create_document: documents are sent
        # from Documenso, and The Logbook acts on the completed webhook.
        assert not _description("documenso").startswith("send")
        assert "applicant" in _description("documenso")

    def test_calcom_is_not_said_to_make_logbook_events(self):
        assert "logbook events" not in _description("calcom")


class TestDirectorySecretEmail:
    @pytest.mark.parametrize(
        ("days", "says", "not_says"),
        [
            (7, "in 7 days.", "day(s)"),
            (1, "in 1 day.", "day(s)"),
            (0, "expires today", "expired"),
            (-1, "expired", "expires on"),
        ],
    )
    def test_it_states_where_the_date_stands(self, days, says, not_says):
        section = digest._secret_section(MICROSOFT_365_PROVIDER, "2027-06-30", days)

        assert says in section
        assert not_says not in section


def test_a_chat_post_names_the_event_type_as_the_app_does():
    payload = {
        "title": "June meeting",
        "event_type": "business_meeting",
        "start_time": datetime(2027, 6, 1, 23, tzinfo=timezone.utc).isoformat(),
    }

    shown = localize_chat_times(payload, None)

    assert shown["event_type"] == "Business Meeting"
    # The generic webhook's receiver is a program and keeps the stored value.
    assert payload["event_type"] == "business_meeting"


@pytest.mark.parametrize(
    ("count", "ending"),
    [(0, "0 active alerts."), (1, "1 active alert."), (2, "2 active alerts.")],
)
async def test_the_weather_test_counts_in_words(monkeypatch, count, ending):
    monkeypatch.setattr(
        weather_service, "fetch_active_alerts", AsyncMock(return_value=[{}] * count)
    )

    message = await weather_service.test_zone("VAC059")

    assert message == f"Zone VAC059 is valid. {ending}"
