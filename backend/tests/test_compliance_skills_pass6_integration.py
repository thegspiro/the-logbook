"""
Compliance & Skills, app review B22 pass 6: the database-backed fixes.

CS6-7: a threshold pair checked only when both halves arrived together.
CS6-10: one member's failed notice rolled back every earlier member's
sent-log row, so they were emailed again the next day.
"""

import uuid
from datetime import date, timedelta
from types import SimpleNamespace

import pytest
from sqlalchemy import select

from app.services import compliance_member_notices as notices
from app.services.compliance_config_service import ComplianceConfigService
from app.services.training_compliance import MemberCompliance, RequirementEvaluation

pytestmark = pytest.mark.integration

TODAY = date(2026, 10, 11)


async def _org(db_session):
    from app.models.user import Organization

    org = Organization(
        id=str(uuid.uuid4()),
        name="Pass Six Department",
        slug=f"pass6-{uuid.uuid4().hex[:8]}",
        timezone="UTC",
    )
    db_session.add(org)
    await db_session.flush()
    return org


class TestThresholdOrder:
    async def _configured(self, db_session):
        org = await _org(db_session)
        service = ComplianceConfigService(db_session)
        await service.create_or_update_config(
            str(org.id), {"compliant_threshold": 80.0, "at_risk_threshold": 60.0}
        )
        return org, service

    async def test_a_partial_update_cannot_invert_the_pair(self, db_session):
        org, service = await self._configured(db_session)
        with pytest.raises(ValueError, match="at_risk_threshold"):
            await service.create_or_update_config(
                str(org.id), {"at_risk_threshold": 90.0}
            )

    async def test_a_partial_update_inside_the_pair_saves(self, db_session):
        org, service = await self._configured(db_session)
        config = await service.create_or_update_config(
            str(org.id), {"at_risk_threshold": 70.0}
        )
        assert config.at_risk_threshold == 70.0

    async def test_a_profile_override_is_checked_against_the_org_default(
        self, db_session
    ):
        org, service = await self._configured(db_session)
        with pytest.raises(ValueError, match="at_risk_threshold"):
            await service.create_profile(
                str(org.id),
                {"name": "Probationary", "at_risk_threshold_override": 85.0},
            )

    async def test_an_update_naming_one_override_is_checked_against_the_other(
        self, db_session
    ):
        org, service = await self._configured(db_session)
        profile = await service.create_profile(
            str(org.id),
            {
                "name": "Officers",
                "compliant_threshold_override": 95.0,
                "at_risk_threshold_override": 90.0,
            },
        )
        with pytest.raises(ValueError, match="at_risk_threshold"):
            await service.update_profile(
                str(profile.id), str(org.id), {"compliant_threshold_override": 85.0}
            )
        updated = await service.update_profile(
            str(profile.id), str(org.id), {"compliant_threshold_override": 92.0}
        )
        assert updated.compliant_threshold_override == 92.0


class TestTheDepartmentPairAgainstEachProfile:
    """A department save is checked against every profile that inherits half
    its pair, so lowering Compliant under a profile's own At-Risk (or raising
    At-Risk over a profile's own Compliant) cannot invert that profile."""

    async def _with_profile(self, db_session, **overrides):
        org = await _org(db_session)
        service = ComplianceConfigService(db_session)
        await service.create_or_update_config(
            str(org.id), {"compliant_threshold": 90.0, "at_risk_threshold": 60.0}
        )
        await service.create_profile(str(org.id), {"name": "Probationary", **overrides})
        return org, service

    async def test_lowering_compliant_under_a_profiles_at_risk_is_refused(
        self, db_session
    ):
        org, service = await self._with_profile(
            db_session, at_risk_threshold_override=85.0
        )

        with pytest.raises(ValueError, match="Probationary") as refused:
            await service.create_or_update_config(
                str(org.id), {"compliant_threshold": 80.0}
            )
        assert "at_risk_threshold" in str(refused.value)

        config = await service.get_config(str(org.id))
        assert config.compliant_threshold == 90.0

    async def test_raising_at_risk_over_a_profiles_compliant_is_refused(
        self, db_session
    ):
        org, service = await self._with_profile(
            db_session, compliant_threshold_override=70.0
        )

        with pytest.raises(ValueError, match="Probationary"):
            await service.create_or_update_config(
                str(org.id), {"at_risk_threshold": 75.0}
            )

    async def test_a_profile_overriding_both_halves_is_not_affected(self, db_session):
        org, service = await self._with_profile(
            db_session,
            compliant_threshold_override=95.0,
            at_risk_threshold_override=85.0,
        )

        config = await service.create_or_update_config(
            str(org.id), {"compliant_threshold": 80.0, "at_risk_threshold": 50.0}
        )

        assert config.compliant_threshold == 80.0

    async def test_a_profile_inverted_before_this_fix_blocks_no_other_save(
        self, db_session
    ):
        from app.models.compliance_config import ComplianceProfile

        org, service = await self._with_profile(
            db_session, at_risk_threshold_override=85.0
        )
        # Stored before the check existed: Compliant already under the
        # profile's At-Risk.
        config = await service.get_config(str(org.id))
        config.compliant_threshold = 80.0
        await db_session.flush()

        saved = await service.create_or_update_config(
            str(org.id), {"notify_days_before_deadline": [7]}
        )
        assert saved.notify_days_before_deadline == [7]
        saved = await service.create_or_update_config(
            str(org.id), {"at_risk_threshold": 50.0}
        )
        assert saved.at_risk_threshold == 50.0
        assert isinstance(saved.profiles[0], ComplianceProfile)

    async def test_a_change_that_keeps_every_profile_in_order_saves(self, db_session):
        org, service = await self._with_profile(
            db_session, at_risk_threshold_override=85.0
        )

        config = await service.create_or_update_config(
            str(org.id), {"compliant_threshold": 88.0}
        )

        assert config.compliant_threshold == 88.0


class _FailOnSecondMailer:
    def __init__(self):
        self.sends: list[str] = []

    def factory(self, organization=None):
        mailer = self

        class _Service:
            async def send_email(self, to_emails, subject, html_body, **kwargs):
                if mailer.sends:
                    raise RuntimeError("SMTP connection dropped")
                mailer.sends.extend(to_emails)
                return len(to_emails), 0

        return _Service()


class TestNoticesKeepPaceWithSends:
    async def test_an_earlier_members_notice_survives_a_later_failure(
        self, db_session, monkeypatch
    ):
        from app.models.compliance_config import ComplianceConfig
        from app.models.notification import NotificationLog
        from app.models.user import User, UserStatus

        org = await _org(db_session)
        members = []
        for first in ("Dana", "Ari"):
            handle = uuid.uuid4().hex[:8]
            member = User(
                id=str(uuid.uuid4()),
                organization_id=org.id,
                username=f"m-{handle}",
                email=f"{handle}@pass6.test",
                first_name=first,
                last_name="Reyes",
                password_hash="x",
                status=UserStatus.ACTIVE,
            )
            db_session.add(member)
            members.append(member)
        db_session.add(
            ComplianceConfig(
                id=str(uuid.uuid4()),
                organization_id=org.id,
                notify_non_compliant_members=False,
                notify_days_before_deadline=[14],
            )
        )
        await db_session.flush()

        def evaluation():
            return RequirementEvaluation(
                status="not_started",
                window_end=(TODAY + timedelta(days=14)).isoformat(),
            )

        async def grade(db, org_id, today, config=None):
            return [
                MemberCompliance(
                    member,
                    "at_risk",
                    0.0,
                    (
                        (
                            SimpleNamespace(id=str(uuid.uuid4()), name="Live Fire"),
                            evaluation(),
                        ),
                    ),
                )
                for member in members
            ]

        mailer = _FailOnSecondMailer()
        monkeypatch.setattr(notices, "grade_org_members", grade)
        monkeypatch.setattr(notices, "org_today", lambda _org: TODAY)
        monkeypatch.setattr("app.services.email_service.EmailService", mailer.factory)

        with pytest.raises(RuntimeError):
            await notices.send_member_compliance_notices(db_session, org)
        # What the scheduler's per-org guard does with the failure.
        await db_session.rollback()

        logged = (
            (
                await db_session.execute(
                    select(NotificationLog.recipient_id).where(
                        NotificationLog.organization_id == org.id,
                        NotificationLog.category == notices.REMINDER_LOG_CATEGORY,
                    )
                )
            )
            .scalars()
            .all()
        )
        assert mailer.sends == [members[0].email]
        assert logged == [str(members[0].id)]
