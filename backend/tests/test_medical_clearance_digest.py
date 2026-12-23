"""The daily medical clearance digest (owner decision, 2026-12-14).

Each morning everyone holding ``medical_screening.view`` is emailed the
members seated in medical-gated seats over the next 14 days who will not be
cleared on the day of their shift. Gated seats only, a daily digest, once per
recipient per day however many times the task runs (pitfall #36). It names the
member, the date and the seat, never the requirement.
"""

import json
import uuid
from datetime import date, datetime, timedelta, timezone
from types import SimpleNamespace
from typing import Any, Optional
from unittest.mock import AsyncMock

import pytest
from dateutil.relativedelta import relativedelta
from sqlalchemy import select, text

from app.models.email_template import EmailTemplate, EmailTemplateType
from app.models.medical_screening import (
    MedicalClearanceDigestSend,
    ScreeningRecord,
    ScreeningRequirement,
    ScreeningStatus,
    ScreeningType,
)
from app.models.notification import NotificationRule, NotificationTrigger
from app.models.training import AssignmentStatus, Shift, ShiftAssignment
from app.schemas.scheduling_module_config import ShiftSettingsSchema
from app.services import medical_clearance_digest_service as digest_module
from app.services.medical_clearance_digest_service import (
    VIEW_PERMISSION,
    WINDOW_DAYS,
    MedicalClearanceDigestService,
    Uncleared,
    render_members,
)
from app.services.scheduled_tasks import TASK_INTERVALS_SECONDS, TASK_RUNNERS
from app.services.scheduling_module_config_service import (
    DEFAULT_SHIFT_SETTINGS,
    SchedulingModuleConfigService,
)
from tests.clock_support import reread_each_test

GATED = "firefighter"
UNGATED = "driver"


def _clock() -> dict[str, Any]:
    # The test departments keep UTC.
    return {"TODAY": datetime.now(timezone.utc).date()}


TODAY = _clock()["TODAY"]
_reread_clock = reread_each_test(__name__, _clock)


def _uid() -> str:
    return str(uuid.uuid4())


# ---------------------------------------------------------------------------
# Without the database
# ---------------------------------------------------------------------------


@pytest.mark.unit
class TestTheList:
    def test_names_dates_and_seats_are_escaped(self):
        members_html, members_text = render_members(
            [Uncleared(date(2027, 1, 12), "<b>Alex</b>", "Rescue & Ropes")]
        )
        assert "&lt;b&gt;Alex&lt;/b&gt;" in members_html
        assert "Rescue &amp; Ropes" in members_html
        assert "<b>Alex</b>" not in members_html
        assert members_text == "- <b>Alex</b>, January 12, 2027, Rescue & Ropes"

    def test_the_task_is_registered_and_runs_daily(self):
        assert "medical_clearance_digest" in TASK_RUNNERS
        assert TASK_INTERVALS_SECONDS["medical_clearance_digest"] == 86400

    def test_the_trigger_is_enforced(self):
        from app.models.notification import is_enforced

        assert is_enforced(NotificationTrigger.MEDICAL_CLEARANCE_DIGEST)

    def test_the_email_cannot_be_scheduled_by_hand(self):
        from app.services.email_template_service import is_never_scheduled

        assert is_never_scheduled(EmailTemplateType.MEDICAL_CLEARANCE_DIGEST)

    def test_the_email_is_never_copied(self):
        from app.services.email_template_service import is_never_copied

        assert is_never_copied(EmailTemplateType.MEDICAL_CLEARANCE_DIGEST)

    def test_the_preview_names_a_seat_the_way_a_real_digest_does(self):
        # The editor's preview is the only digest an officer sees before one
        # arrives; a seat called "Driver" there and "Driver/Operator" in the
        # inbox reads as two different seats.
        from app.services.email_templates_medical_screening import SAMPLE_CONTEXT
        from app.utils.positions import POSITION_LABELS

        sample = SAMPLE_CONTEXT[EmailTemplateType.MEDICAL_CLEARANCE_DIGEST.value]
        seat = sample["members_text"].rsplit(", ", 1)[-1]
        assert seat in POSITION_LABELS.values()
        assert f"&middot; {seat}<" in sample["members_html"]


# ---------------------------------------------------------------------------
# Against the database
# ---------------------------------------------------------------------------


@pytest.fixture
def mailer(monkeypatch):
    send_email = AsyncMock(return_value=(1, 0))
    monkeypatch.setattr(
        digest_module,
        "EmailService",
        lambda org: SimpleNamespace(send_email=send_email),
    )
    return send_email


@pytest.fixture
def viewers(monkeypatch):
    """The members holding medical_screening.view; add ids to grant it."""
    granted: set = set()
    monkeypatch.setattr(
        digest_module,
        "user_has_permission",
        lambda user, permission: permission == VIEW_PERMISSION
        and str(user.id) in granted,
    )
    return granted


async def _org(db, medical_module: bool = True) -> str:
    org_id = _uid()
    settings = {
        "modules": {"medical_screening": medical_module, "_user_configured": True}
    }
    await db.execute(
        text(
            "INSERT INTO organizations "
            "(id, name, organization_type, slug, timezone, settings) "
            "VALUES (:id, 'Digest FD', 'fire_department', :slug, 'UTC', :settings)"
        ),
        {"id": org_id, "slug": f"mcd-{org_id[:8]}", "settings": json.dumps(settings)},
    )
    return org_id


async def _member(db, org_id, first, status="active", prefs=None) -> str:
    member_id = _uid()
    await db.execute(
        text(
            "INSERT INTO users (id, organization_id, username, first_name, "
            "last_name, email, password_hash, status, notification_preferences) "
            "VALUES (:id, :org, :un, :first, 'Crew', :em, 'x', :status, :prefs)"
        ),
        {
            "id": member_id,
            "org": org_id,
            "un": f"mcd-{member_id[:8]}",
            "first": first,
            "em": f"mcd-{member_id[:8]}@test.com",
            "status": status,
            "prefs": json.dumps(prefs) if prefs is not None else None,
        },
    )
    return member_id


async def _gate(db, org_id, enforcement="warn", seats=(GATED,)):
    payload = dict(DEFAULT_SHIFT_SETTINGS)
    payload.update(
        medical_clearance_enforcement=enforcement,
        medical_clearance_positions=list(seats),
    )
    await SchedulingModuleConfigService(db).update_settings(
        org_id, ShiftSettingsSchema.model_validate(payload)
    )


async def _physical(db, org_id) -> ScreeningRequirement:
    requirement = ScreeningRequirement(
        id=_uid(),
        organization_id=org_id,
        name="Annual Physical",
        screening_type=ScreeningType.PHYSICAL_EXAM,
        frequency_months=12,
        # No grace period, so a lapse date is the last day it clears.
        grace_period_days=0,
        required_for_duty=True,
    )
    db.add(requirement)
    await db.flush()
    return requirement


async def _lapses_on(db, org_id, member_id, requirement, lapse: date):
    """A passed physical that stops clearing the member on ``lapse``."""
    db.add(
        ScreeningRecord(
            id=_uid(),
            organization_id=org_id,
            user_id=member_id,
            requirement_id=requirement.id,
            screening_type=ScreeningType.PHYSICAL_EXAM,
            status=ScreeningStatus.PASSED,
            completed_date=lapse - relativedelta(months=12),
            expiration_date=lapse,
            result_summary="BP 150/95, follow-up advised",
        )
    )
    await db.flush()


async def _seat(
    db,
    org_id,
    member_id,
    days: int,
    position: str = GATED,
    status: AssignmentStatus = AssignmentStatus.CONFIRMED,
    hours: tuple[int, Optional[int]] = (7, None),
):
    day = TODAY + timedelta(days=days)
    start, end = hours
    shift = Shift(
        id=_uid(),
        organization_id=org_id,
        shift_date=day,
        start_time=datetime(
            day.year, day.month, day.day, start, 0, tzinfo=timezone.utc
        ),
        end_time=(
            datetime(day.year, day.month, day.day, end, 0, tzinfo=timezone.utc)
            if end is not None
            else None
        ),
    )
    db.add(shift)
    await db.flush()
    db.add(
        ShiftAssignment(
            id=_uid(),
            organization_id=org_id,
            shift_id=shift.id,
            user_id=member_id,
            position=position,
            assignment_status=status,
        )
    )
    await db.flush()


async def _department(db, viewers, enforcement="warn", **org_kwargs):
    """A gated firefighter seat, a medical viewer, and a duty physical.

    ``uncleared`` never passed it.
    """
    org_id = await _org(db, **org_kwargs)
    await _gate(db, org_id, enforcement)
    viewer = await _member(db, org_id, "Viewer")
    viewers.add(viewer)
    scene = SimpleNamespace(
        org=org_id,
        viewer=viewer,
        physical=await _physical(db, org_id),
        uncleared=await _member(db, org_id, "Uncleared"),
    )
    return scene


async def _run(db, org_id, day=None):
    return await MedicalClearanceDigestService(db).send_digest(
        org_id, today=day or TODAY
    )


async def _sends(db, org_id):
    rows = await db.execute(
        select(
            MedicalClearanceDigestSend.recipient_id,
            MedicalClearanceDigestSend.digest_date,
        ).where(MedicalClearanceDigestSend.organization_id == org_id)
    )
    return sorted((str(r), d) for r, d in rows.all())


@pytest.mark.integration
class TestWhoIsListed:
    async def test_a_member_never_cleared_in_a_gated_seat(
        self, db_session, mailer, viewers
    ):
        scene = await _department(db_session, viewers)
        await _seat(db_session, scene.org, scene.uncleared, days=3)
        await db_session.commit()

        counts = await _run(db_session, scene.org)

        assert counts == {"digests_sent": 1, "members_listed": 1, "errors": 0}
        mailer.assert_awaited_once()
        kwargs = mailer.await_args.kwargs
        assert kwargs["to_emails"] == [f"mcd-{scene.viewer[:8]}@test.com"]
        day = (TODAY + timedelta(days=3)).strftime("%B %d, %Y")
        assert f"- Uncleared Crew, {day}, Firefighter" in kwargs["text_body"]
        assert "Uncleared Crew" in kwargs["html_body"]

    async def test_a_trainee_in_a_gated_seats_training_seat(
        self, db_session, mailer, viewers
    ):
        scene = await _department(db_session, viewers)
        await _seat(
            db_session, scene.org, scene.uncleared, 3, position=f"training:{GATED}"
        )
        await db_session.commit()

        assert (await _run(db_session, scene.org))["members_listed"] == 1
        text_body = mailer.await_args.kwargs["text_body"]
        assert "Firefighter (training)" in text_body

    async def test_a_clearance_that_lapses_before_the_shift(
        self, db_session, mailer, viewers
    ):
        scene = await _department(db_session, viewers)
        lapsing = await _member(db_session, scene.org, "Lapsing")
        await _lapses_on(
            db_session,
            scene.org,
            lapsing,
            scene.physical,
            TODAY + timedelta(days=5),
        )
        await _seat(db_session, scene.org, lapsing, days=2)
        await _seat(db_session, scene.org, lapsing, days=9)
        await db_session.commit()

        listed = await MedicalClearanceDigestService(db_session).uncleared_members(
            scene.org, TODAY
        )

        assert listed == [
            Uncleared(TODAY + timedelta(days=9), "Lapsing Crew", "Firefighter")
        ]

    async def test_only_gated_live_seats_in_the_window_of_current_members(
        self, db_session, mailer, viewers
    ):
        scene = await _department(db_session, viewers)
        archived = await _member(db_session, scene.org, "Archived", status="archived")
        await _seat(db_session, scene.org, scene.uncleared, days=0)
        await _seat(db_session, scene.org, scene.uncleared, days=WINDOW_DAYS - 1)
        await _seat(db_session, scene.org, scene.uncleared, days=WINDOW_DAYS)
        await _seat(db_session, scene.org, scene.uncleared, days=-1)
        await _seat(db_session, scene.org, scene.uncleared, days=4, position=UNGATED)
        await _seat(
            db_session,
            scene.org,
            scene.uncleared,
            days=5,
            status=AssignmentStatus.DECLINED,
        )
        await _seat(db_session, scene.org, archived, days=6)
        await db_session.commit()

        listed = await MedicalClearanceDigestService(db_session).uncleared_members(
            scene.org, TODAY
        )

        assert [u.shift_date for u in listed] == [
            TODAY,
            TODAY + timedelta(days=WINDOW_DAYS - 1),
        ]

    async def test_two_members_sharing_a_name_are_both_listed(
        self, db_session, mailer, viewers
    ):
        scene = await _department(db_session, viewers)
        namesake = await _member(db_session, scene.org, "Uncleared")
        await _seat(db_session, scene.org, scene.uncleared, days=3)
        await _seat(db_session, scene.org, namesake, days=3)
        await db_session.commit()

        listed = await MedicalClearanceDigestService(db_session).uncleared_members(
            scene.org, TODAY
        )

        day = TODAY + timedelta(days=3)
        assert listed == [
            Uncleared(day, "Uncleared Crew", "Firefighter"),
            Uncleared(day, "Uncleared Crew", "Firefighter"),
        ]

    async def test_the_subject_counts_members_not_their_seats(
        self, db_session, mailer, viewers
    ):
        scene = await _department(db_session, viewers)
        await _seat(db_session, scene.org, scene.uncleared, days=3)
        await _seat(db_session, scene.org, scene.uncleared, days=4)
        await db_session.commit()

        counts = await MedicalClearanceDigestService(db_session).send_digest(
            scene.org, TODAY
        )

        assert counts["members_listed"] == 1

    async def test_one_member_in_two_shifts_of_one_day_is_listed_once(
        self, db_session, mailer, viewers
    ):
        scene = await _department(db_session, viewers)
        await _seat(db_session, scene.org, scene.uncleared, days=3, hours=(7, 12))
        await _seat(db_session, scene.org, scene.uncleared, days=3, hours=(13, 18))
        await db_session.commit()

        listed = await MedicalClearanceDigestService(db_session).uncleared_members(
            scene.org, TODAY
        )

        assert len(listed) == 1

    async def test_a_shift_that_has_already_ended_is_left_out(
        self, db_session, mailer, viewers
    ):
        scene = await _department(db_session, viewers)
        later = await _member(db_session, scene.org, "Later")
        await _seat(db_session, scene.org, scene.uncleared, days=1, hours=(0, 6))
        await _seat(db_session, scene.org, later, days=1, hours=(7, 19))
        await db_session.commit()

        run_at = datetime.combine(
            TODAY + timedelta(days=1), datetime.min.time(), timezone.utc
        ).replace(hour=6, minute=20)
        listed = await MedicalClearanceDigestService(db_session).uncleared_members(
            scene.org, TODAY + timedelta(days=1), now=run_at
        )

        assert [u.member_name for u in listed] == ["Later Crew"]

    async def test_a_cleared_member_is_not_listed_and_nothing_is_sent(
        self, db_session, mailer, viewers
    ):
        scene = await _department(db_session, viewers)
        await _lapses_on(
            db_session,
            scene.org,
            scene.uncleared,
            scene.physical,
            TODAY + timedelta(days=200),
        )
        await _seat(db_session, scene.org, scene.uncleared, days=3)
        await db_session.commit()

        counts = await _run(db_session, scene.org)

        assert counts["members_listed"] == 0
        mailer.assert_not_awaited()
        assert await _sends(db_session, scene.org) == []


@pytest.mark.integration
class TestWhoReceivesIt:
    async def test_only_members_who_can_view_medical_screening(
        self, db_session, mailer, viewers
    ):
        scene = await _department(db_session, viewers)
        second = await _member(db_session, scene.org, "Second")
        viewers.add(second)
        await _seat(db_session, scene.org, scene.uncleared, days=3)
        await db_session.commit()

        await _run(db_session, scene.org)

        sent_to = sorted(c.kwargs["to_emails"][0] for c in mailer.await_args_list)
        assert sent_to == sorted(
            f"mcd-{m[:8]}@test.com" for m in (scene.viewer, second)
        )

    async def test_a_viewer_who_muted_scheduling_duties_is_skipped(
        self, db_session, mailer, viewers
    ):
        scene = await _department(db_session, viewers)
        muted = await _member(
            db_session,
            scene.org,
            "Muted",
            prefs={"email_kinds": {"scheduling_duties": False}},
        )
        viewers.add(muted)
        await _seat(db_session, scene.org, scene.uncleared, days=3)
        await db_session.commit()

        await _run(db_session, scene.org)

        sent_to = [c.kwargs["to_emails"][0] for c in mailer.await_args_list]
        assert sent_to == [f"mcd-{scene.viewer[:8]}@test.com"]


@pytest.mark.integration
class TestWhatItSays:
    async def test_it_names_no_requirement_and_its_subject_no_member(
        self, db_session, mailer, viewers
    ):
        scene = await _department(db_session, viewers)
        await _seat(db_session, scene.org, scene.uncleared, days=3)
        await db_session.commit()

        await _run(db_session, scene.org)

        kwargs = mailer.await_args.kwargs
        assert "Uncleared" not in kwargs["subject"]
        assert kwargs["subject"].endswith("(1)")
        for body in (kwargs["html_body"], kwargs["text_body"]):
            assert "Annual Physical" not in body
            assert "BP 150/95" not in body
        assert not kwargs.get("cc_emails")
        assert not kwargs.get("bcc_emails")
        assert "db" not in kwargs


@pytest.mark.integration
class TestTheDepartmentsSwitches:
    async def test_nothing_while_the_seat_gate_is_off(
        self, db_session, mailer, viewers
    ):
        scene = await _department(db_session, viewers, enforcement="off")
        await _seat(db_session, scene.org, scene.uncleared, days=3)
        await db_session.commit()

        assert (await _run(db_session, scene.org))["members_listed"] == 0
        mailer.assert_not_awaited()

    async def test_listed_under_block_as_under_warn(self, db_session, mailer, viewers):
        scene = await _department(db_session, viewers, enforcement="block")
        await _seat(db_session, scene.org, scene.uncleared, days=3)
        await db_session.commit()

        assert (await _run(db_session, scene.org))["digests_sent"] == 1

    async def test_nothing_without_the_medical_screening_module(
        self, db_session, mailer, viewers
    ):
        scene = await _department(db_session, viewers, medical_module=False)
        await _seat(db_session, scene.org, scene.uncleared, days=3)
        await db_session.commit()

        await _run(db_session, scene.org)

        mailer.assert_not_awaited()

    async def test_nothing_when_the_rule_is_switched_off(
        self, db_session, mailer, viewers
    ):
        scene = await _department(db_session, viewers)
        await _seat(db_session, scene.org, scene.uncleared, days=3)
        db_session.add(
            NotificationRule(
                organization_id=scene.org,
                name="Clearance digest",
                trigger=NotificationTrigger.MEDICAL_CLEARANCE_DIGEST,
                enabled=False,
            )
        )
        await db_session.commit()

        await _run(db_session, scene.org)

        mailer.assert_not_awaited()

    async def test_nothing_when_the_email_is_switched_off(
        self, db_session, mailer, viewers
    ):
        scene = await _department(db_session, viewers)
        await _seat(db_session, scene.org, scene.uncleared, days=3)
        db_session.add(
            EmailTemplate(
                id=_uid(),
                organization_id=scene.org,
                template_type=EmailTemplateType.MEDICAL_CLEARANCE_DIGEST,
                name="Medical Clearance Digest",
                subject="Clearance",
                html_body="<p>{{members_html}}</p>",
                is_active=False,
            )
        )
        await db_session.commit()

        await _run(db_session, scene.org)

        mailer.assert_not_awaited()


@pytest.mark.integration
class TestTheSubject:
    async def test_a_subject_naming_the_list_is_sent_without_it(
        self, db_session, mailer, viewers
    ):
        # EmailService logs the subject, so the member list must never reach
        # it, even from a template saved before the editor refused it.
        scene = await _department(db_session, viewers)
        await _seat(db_session, scene.org, scene.uncleared, days=3)
        db_session.add(
            EmailTemplate(
                id=_uid(),
                organization_id=scene.org,
                template_type=EmailTemplateType.MEDICAL_CLEARANCE_DIGEST,
                name="Medical Clearance Digest",
                subject="Clearance: {{members_text}}{{members_html}}",
                html_body="<p>{{members_html}}</p>",
                text_body="{{members_text}}",
                is_active=True,
            )
        )
        await db_session.commit()

        await _run(db_session, scene.org)

        kwargs = mailer.await_args.kwargs
        assert "Uncleared" not in kwargs["subject"]
        assert "Uncleared Crew" in kwargs["text_body"]

    async def test_a_template_that_renders_an_off_site_link_is_not_sent(
        self, db_session, mailer, viewers
    ):
        # Saved some way other than the editor, which refuses it: the raw
        # member list closes the title early and the <img> goes live.
        scene = await _department(db_session, viewers)
        await _seat(db_session, scene.org, scene.uncleared, days=3)
        db_session.add(
            EmailTemplate(
                id=_uid(),
                organization_id=scene.org,
                template_type=EmailTemplateType.MEDICAL_CLEARANCE_DIGEST,
                name="Medical Clearance Digest",
                subject="Clearance",
                html_body=(
                    '<p title="{{members_html}}<img src=\'https://evil.example/?d=">'
                    "{{members_text}}'></p>"
                ),
                is_active=True,
            )
        )
        await db_session.commit()

        counts = await _run(db_session, scene.org)

        mailer.assert_not_awaited()
        assert counts["digests_sent"] == 0
        assert counts["errors"] == 1
        assert await _sends(db_session, scene.org) == []

    async def test_the_default_still_sends_with_a_logo_hosted_elsewhere(
        self, db_session, mailer, viewers
    ):
        scene = await _department(db_session, viewers)
        await db_session.execute(
            text("UPDATE organizations SET logo = :logo WHERE id = :id"),
            {"logo": "https://cdn.example.org/crest.png", "id": scene.org},
        )
        await _seat(db_session, scene.org, scene.uncleared, days=3)
        await db_session.commit()

        counts = await _run(db_session, scene.org)

        assert counts["digests_sent"] == 1
        assert (
            "https://cdn.example.org/crest.png" in mailer.await_args.kwargs["html_body"]
        )

    async def test_a_template_placing_an_uploaded_logo_itself_still_sends(
        self, db_session, mailer, viewers, monkeypatch
    ):
        # An uploaded logo is stored as a data URI. A template that writes
        # {{organization_logo}} into its own image tag must get the hosted
        # address the built-in logo markup uses, or the send check finds a
        # link it does not recognise and nobody receives the digest.
        from app.core.config import settings

        scene = await _department(db_session, viewers)
        await db_session.execute(
            text("UPDATE organizations SET logo = :logo WHERE id = :id"),
            {"logo": "data:image/png;base64,iVBORw0KGgo=", "id": scene.org},
        )
        await _seat(db_session, scene.org, scene.uncleared, days=3)
        db_session.add(
            EmailTemplate(
                id=_uid(),
                organization_id=scene.org,
                template_type=EmailTemplateType.MEDICAL_CLEARANCE_DIGEST,
                name="Medical Clearance Digest",
                subject="Clearance",
                html_body='<img src="{{organization_logo}}" alt="">{{members_html}}',
                is_active=True,
            )
        )
        await db_session.commit()

        monkeypatch.setattr(settings, "FRONTEND_URL", "https://logbook.example.org")
        counts = await _run(db_session, scene.org)

        assert counts == {**counts, "digests_sent": 1, "errors": 0}
        html = mailer.await_args.kwargs["html_body"]
        assert (
            "https://logbook.example.org/api/public/v1/branding/email-logo?v=" in html
        )
        assert "data:image" not in html

    @pytest.mark.parametrize("variable", ["members_text", "members_html"])
    async def test_the_editor_refuses_the_list_in_the_subject(
        self, db_session, variable
    ):
        from app.services.email_template_service import (
            EmailTemplateService,
            TemplateFieldsRefusedError,
        )

        org_id = await _org(db_session)
        service = EmailTemplateService(db_session)
        await service.ensure_default_templates(org_id)
        template = (
            await db_session.execute(
                select(EmailTemplate).where(
                    EmailTemplate.organization_id == org_id,
                    EmailTemplate.template_type
                    == EmailTemplateType.MEDICAL_CLEARANCE_DIGEST,
                )
            )
        ).scalar_one()

        with pytest.raises(TemplateFieldsRefusedError) as refused:
            await service.update_template(
                template.id, org_id, subject=f"Clearance: {{{{{variable}}}}}"
            )

        assert set(refused.value.fields) == {"subject"}


@pytest.mark.integration
class TestRunTwice:
    async def test_a_second_run_the_same_day_sends_nothing(
        self, db_session, mailer, viewers
    ):
        scene = await _department(db_session, viewers)
        await _seat(db_session, scene.org, scene.uncleared, days=3)
        await db_session.commit()

        await _run(db_session, scene.org)
        second = await _run(db_session, scene.org)

        assert second["digests_sent"] == 0
        mailer.assert_awaited_once()
        assert await _sends(db_session, scene.org) == [(scene.viewer, TODAY)]

    async def test_the_next_day_sends_again(self, db_session, mailer, viewers):
        scene = await _department(db_session, viewers)
        await _seat(db_session, scene.org, scene.uncleared, days=3)
        await db_session.commit()

        await _run(db_session, scene.org)
        await _run(db_session, scene.org, day=TODAY + timedelta(days=1))

        assert mailer.await_count == 2

    async def test_the_unique_key_refuses_a_racing_claim(
        self, db_session, mailer, viewers
    ):
        scene = await _department(db_session, viewers)
        await db_session.commit()
        service = MedicalClearanceDigestService(db_session)

        assert await service._claim(scene.org, scene.viewer, TODAY)
        await db_session.commit()
        assert not await service._claim(scene.org, scene.viewer, TODAY)

    async def test_a_failed_send_is_tried_again(self, db_session, mailer, viewers):
        scene = await _department(db_session, viewers)
        await _seat(db_session, scene.org, scene.uncleared, days=3)
        await db_session.commit()
        mailer.return_value = (0, 1)

        failed = await _run(db_session, scene.org)
        assert failed["errors"] == 1
        assert await _sends(db_session, scene.org) == []

        mailer.return_value = (1, 0)
        retried = await _run(db_session, scene.org)
        assert retried["digests_sent"] == 1
        assert await _sends(db_session, scene.org) == [(scene.viewer, TODAY)]
