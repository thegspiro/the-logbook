"""The monthly training email settings stored on the compliance configuration.

One canonical shape, settled on write (pitfall #20) and read defensively
(pitfall #19): a malformed stored value must turn emails off or fall back to a
default, never raise inside the scheduled task.
"""

import uuid
from types import SimpleNamespace

import pytest
from sqlalchemy import text

from app.api.v1.endpoints.compliance_config import (
    get_compliance_config,
    initialize_compliance_config,
    update_compliance_config,
)
from app.schemas.compliance_config import (
    ComplianceConfigCreate,
    ComplianceConfigUpdate,
)
from app.services.monthly_training_settings import (
    DEFAULT_EXPIRING_WITHIN_DAYS,
    DEFAULT_POSITIONS,
    monthly_email_enabled,
    normalize_monthly_emails,
)

ALL_OFF = {
    "member_summary": {"enabled": False, "expiring_within_days": 90},
    "officer_report": {"enabled": False, "positions": ["training_officer"]},
    "chief_escalation": {"enabled": False, "positions": ["chief"]},
}


@pytest.mark.unit
class TestTheNormalizer:
    def test_defaults(self):
        assert DEFAULT_EXPIRING_WITHIN_DAYS == 90
        assert DEFAULT_POSITIONS == {
            "officer_report": ["training_officer"],
            "chief_escalation": ["chief"],
        }

    @pytest.mark.parametrize("raw", [None, "x", 3, [], {}])
    def test_anything_but_a_settings_dict_is_all_off(self, raw):
        assert normalize_monthly_emails(raw) == ALL_OFF

    def test_a_full_value_is_kept(self):
        raw = {
            "member_summary": {"enabled": True, "expiring_within_days": 60},
            "officer_report": {"enabled": True, "positions": ["captain"]},
            "chief_escalation": {
                "enabled": True,
                "positions": ["chief", "deputy_chief"],
            },
        }
        assert normalize_monthly_emails(raw) == raw

    @pytest.mark.parametrize("enabled", ["yes", 1, "true", None])
    def test_only_true_turns_an_email_on(self, enabled):
        out = normalize_monthly_emails({"member_summary": {"enabled": enabled}})
        assert out["member_summary"]["enabled"] is False

    @pytest.mark.parametrize("days", [0, 400, "30", True, 12.5, None])
    def test_a_bad_lookahead_reads_as_the_default(self, days):
        out = normalize_monthly_emails(
            {"member_summary": {"enabled": True, "expiring_within_days": days}}
        )
        assert out["member_summary"]["expiring_within_days"] == 90

    def test_positions_are_trimmed_deduplicated_and_kept_in_order(self):
        out = normalize_monthly_emails(
            {
                "officer_report": {
                    "positions": [" captain ", "", 7, "lieutenant", "captain"]
                }
            }
        )
        assert out["officer_report"]["positions"] == ["captain", "lieutenant"]

    @pytest.mark.parametrize("positions", [[], ["", "  "], "chief", None])
    def test_no_usable_position_reads_as_the_default(self, positions):
        out = normalize_monthly_emails({"chief_escalation": {"positions": positions}})
        assert out["chief_escalation"]["positions"] == ["chief"]

    def test_unknown_keys_are_dropped(self):
        out = normalize_monthly_emails(
            {"extra": 1, "member_summary": {"enabled": True, "colour": "red"}}
        )
        assert set(out) == set(ALL_OFF)
        assert set(out["member_summary"]) == {"enabled", "expiring_within_days"}

    def test_the_input_is_not_mutated(self):
        positions = ["chief"]
        raw = {"chief_escalation": {"enabled": True, "positions": positions}}
        out = normalize_monthly_emails(raw)
        out["chief_escalation"]["positions"].append("x")
        assert positions == ["chief"]


@pytest.mark.unit
class TestEnabled:
    def test_no_config_is_off(self):
        assert monthly_email_enabled(None, "member_summary") is False

    def test_reads_the_stored_switch(self):
        config = SimpleNamespace(
            monthly_emails={"officer_report": {"enabled": True}, "member_summary": "x"}
        )
        assert monthly_email_enabled(config, "officer_report") is True
        assert monthly_email_enabled(config, "member_summary") is False
        assert monthly_email_enabled(config, "chief_escalation") is False


async def _admin(db):
    org_id, user_id = str(uuid.uuid4()), str(uuid.uuid4())
    await db.execute(
        text(
            "INSERT INTO organizations (id, name, organization_type, slug, timezone) "
            "VALUES (:id, 'Monthly FD', 'fire_department', :slug, 'UTC')"
        ),
        {"id": org_id, "slug": f"mte-{org_id[:8]}"},
    )
    await db.execute(
        text(
            "INSERT INTO users (id, organization_id, username, first_name, "
            "last_name, email, password_hash, status) VALUES "
            "(:id, :org, :un, 'Ari', 'Cole', :em, 'x', 'active')"
        ),
        {
            "id": user_id,
            "org": org_id,
            "un": f"mte-{user_id[:8]}",
            "em": f"mte-{user_id[:8]}@test.com",
        },
    )
    await db.execute(
        text(
            "INSERT INTO positions (id, organization_id, name, slug) "
            "VALUES (:id, :org, 'Captain', 'captain')"
        ),
        {"id": str(uuid.uuid4()), "org": org_id},
    )
    await db.flush()
    return SimpleNamespace(id=user_id, organization_id=org_id, username="admin")


@pytest.mark.integration
class TestTheConfigEndpoint:
    async def test_put_stores_the_normalized_settings(self, db_session):
        admin = await _admin(db_session)
        response = await update_compliance_config(
            ComplianceConfigUpdate(
                monthly_emails={
                    "chief_escalation": {"enabled": True, "positions": ["chief"]},
                    "officer_report": {"enabled": True, "positions": ["captain"]},
                }
            ),
            db_session,
            admin,
        )
        dumped = response.model_dump(by_alias=True)
        assert dumped["monthlyEmails"] == {
            "memberSummary": {"enabled": False, "expiringWithinDays": 90},
            "officerReport": {"enabled": True, "positions": ["captain"]},
            "chiefEscalation": {"enabled": True, "positions": ["chief"]},
        }

    async def test_put_accepts_the_camel_case_spelling(self, db_session):
        admin = await _admin(db_session)
        update = ComplianceConfigUpdate.model_validate(
            {
                "monthly_emails": {
                    "memberSummary": {"enabled": True, "expiringWithinDays": 30}
                }
            }
        )
        response = await update_compliance_config(update, db_session, admin)
        assert response.monthly_emails.member_summary.expiring_within_days == 30
        assert response.monthly_emails.member_summary.enabled is True

    async def test_put_refuses_a_position_the_department_does_not_have(
        self, db_session
    ):
        from fastapi import HTTPException

        admin = await _admin(db_session)
        with pytest.raises(HTTPException) as caught:
            await update_compliance_config(
                ComplianceConfigUpdate(
                    monthly_emails={
                        "chief_escalation": {"enabled": True, "positions": ["nope"]}
                    }
                ),
                db_session,
                admin,
            )
        assert caught.value.status_code == 400
        assert "nope" in caught.value.detail

    async def test_get_on_a_config_never_given_the_setting_reads_all_off(
        self, db_session
    ):
        admin = await _admin(db_session)
        await update_compliance_config(
            ComplianceConfigUpdate(grace_period_days=0), db_session, admin
        )
        response = await get_compliance_config(db_session, admin)
        assert response.monthly_emails.model_dump() == ALL_OFF

    async def test_the_first_save_keeps_the_settings(self, db_session):
        # A department with no configuration yet saves through initialize.
        admin = await _admin(db_session)
        create = ComplianceConfigCreate.model_validate(
            {"monthly_emails": {"memberSummary": {"enabled": True}}}
        )
        await initialize_compliance_config(create, db_session, admin)
        response = await get_compliance_config(db_session, admin)
        assert response.monthly_emails.member_summary.enabled is True

    async def test_the_first_save_refuses_an_unknown_position(self, db_session):
        from fastapi import HTTPException

        admin = await _admin(db_session)
        create = ComplianceConfigCreate.model_validate(
            {"monthly_emails": {"officerReport": {"positions": ["nope"]}}}
        )
        with pytest.raises(HTTPException) as caught:
            await initialize_compliance_config(create, db_session, admin)
        assert caught.value.status_code == 400

    async def test_a_deleted_position_does_not_block_an_unrelated_save(
        self, db_session
    ):
        # The page resubmits the stored settings on every save; a position
        # deleted since must not stop a threshold change.
        admin = await _admin(db_session)
        settings = {"officer_report": {"enabled": True, "positions": ["captain"]}}
        await update_compliance_config(
            ComplianceConfigUpdate(monthly_emails=settings), db_session, admin
        )
        await db_session.execute(
            text("DELETE FROM positions WHERE organization_id = :org"),
            {"org": admin.organization_id},
        )
        response = await update_compliance_config(
            ComplianceConfigUpdate(grace_period_days=5, monthly_emails=settings),
            db_session,
            admin,
        )
        assert response.grace_period_days == 5
        assert response.monthly_emails.officer_report.positions == ["captain"]

        from fastapi import HTTPException

        with pytest.raises(HTTPException) as caught:
            await update_compliance_config(
                ComplianceConfigUpdate(
                    monthly_emails={
                        "officer_report": {"positions": ["captain", "lieutenant"]}
                    }
                ),
                db_session,
                admin,
            )
        assert "lieutenant" in caught.value.detail
