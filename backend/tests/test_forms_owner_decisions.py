"""Owner decisions of 2026-12-16 and 2026-12-22 on the Forms module.

FORM2-3: a registration form registers through the RSVP service.
FORM2-6: a form is not published with a required choice question nobody can
answer.
FORM2-7: "notify on submission" sends an email.
FORM2-8: every set of answers an applicant sent is kept.
"""

import uuid
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

import pytest
from pydantic import ValidationError
from sqlalchemy import select, update

from app.models.event import Event, EventRSVP
from app.models.forms import (
    FieldType,
    Form,
    FormField,
    FormIntegration,
    FormStatus,
    FormSubmission,
    IntegrationType,
)
from app.models.membership_pipeline import ProspectStepProgress
from app.schemas.forms import FormCreate, FormUpdate
from app.services.event_service import EventService
from app.services.forms_service import (
    NOTIFY_NEEDS_ADDRESS_ERROR,
    FormsService,
    lacks_choices,
    merge_form_answers,
)
from app.services.membership_pipeline_service import MembershipPipelineService
from tests.waiver_request_support import make_member, make_org, make_session, utc

DRILL = utc(2030, 1, 10, 23)


def _uid() -> str:
    return str(uuid.uuid4())


async def _make_form(db, org_id, fields, **values):
    form = Form(
        id=_uid(),
        organization_id=org_id,
        name=values.pop("name", "Drill sign-up"),
        status=values.pop("status", FormStatus.PUBLISHED),
        **values,
    )
    db.add(form)
    await db.flush()
    ids = {}
    for order, (label, kind, required, options) in enumerate(fields):
        ids[label] = _uid()
        db.add(
            FormField(
                id=ids[label],
                form_id=form.id,
                label=label,
                field_type=kind,
                required=required,
                options=options,
                sort_order=order,
            )
        )
    await db.commit()
    return form, ids


@pytest.mark.integration
class TestARegistrationFormFollowsTheRsvpRules:
    @pytest.fixture
    async def dept(self, db_session):
        org_id = await make_org(db_session)
        first = await make_member(db_session, org_id, "Sam")
        second = await make_member(db_session, org_id, "Ada")
        drill = await make_session(db_session, org_id, DRILL)
        form, ids = await _make_form(
            db_session,
            org_id,
            [("Event ID", FieldType.TEXT, True, None)],
            integration_type=IntegrationType.EVENT_REGISTRATION,
        )
        return SimpleNamespace(
            org=org_id, first=first, second=second, drill=drill, form=form, ids=ids
        )

    async def _register(self, db, dept, member):
        submission, error = await FormsService(db).submit_form(
            dept.form.id,
            dept.org,
            {dept.ids["Event ID"]: dept.drill},
            submitted_by=member,
        )
        assert error is None, error
        return submission, submission.integration_result["event_registration"]

    async def _set(self, db, dept, **values):
        await db.execute(update(Event).where(Event.id == dept.drill).values(**values))
        await db.commit()

    async def _statuses(self, db, dept):
        rows = await db.execute(
            select(EventRSVP.user_id, EventRSVP.status).where(
                EventRSVP.event_id == dept.drill
            )
        )
        return {user: status.value for user, status in rows}

    async def test_a_full_event_puts_the_next_member_on_the_waitlist(
        self, db_session, dept
    ):
        await self._set(db_session, dept, max_attendees=1)

        _, first = await self._register(db_session, dept, dept.first)
        _, second = await self._register(db_session, dept, dept.second)

        assert first["rsvp_status"] == "going"
        assert second["success"] is True
        assert second["rsvp_status"] == "waitlisted"
        assert await self._statuses(db_session, dept) == {
            dept.first: "going",
            dept.second: "waitlisted",
        }

    @pytest.mark.parametrize(
        ("values", "reason"),
        [
            ({"is_cancelled": True}, "Cannot RSVP to cancelled event"),
            ({"is_draft": True}, "Cannot RSVP to an unpublished event"),
            (
                {"rsvp_deadline": utc(2025, 1, 1, 0)},
                "RSVP deadline has passed",
            ),
            (
                {
                    "start_datetime": utc(2025, 1, 1, 0),
                    "end_datetime": utc(2025, 1, 1, 2),
                },
                "Cannot RSVP to an event that has already ended",
            ),
        ],
    )
    async def test_an_event_that_takes_no_answers_refuses(
        self, db_session, dept, values, reason
    ):
        await self._set(db_session, dept, **values)

        submission, result = await self._register(db_session, dept, dept.first)

        assert result == {"success": False, "error": reason}
        assert submission.integration_processed is True
        assert await self._statuses(db_session, dept) == {}

    async def test_a_phase_warning_refuses_until_an_officer_overrides(
        self, db_session, dept
    ):
        with patch.object(
            EventService,
            "_evaluate_session_phase_warning",
            AsyncMock(return_value="This session is for phase 2."),
        ):
            submission, refused = await self._register(db_session, dept, dept.first)
            assert refused == {
                "success": False,
                "warning_type": "phase_gate",
                "error": "This session is for phase 2.",
            }
            service = FormsService(db_session)

            again, _ = await service.reprocess_submission_integrations(
                submission.id, dept.org, dept.form.id
            )
            assert again.integration_result["event_registration"]["success"] is False

            done, error = await service.reprocess_submission_integrations(
                submission.id, dept.org, dept.form.id, override_phase_gate=True
            )
        assert error is None
        assert done.integration_result["event_registration"]["success"] is True
        assert await self._statuses(db_session, dept) == {dept.first: "going"}

    async def test_the_override_leaves_the_forms_other_integrations_alone(
        self, db_session, dept
    ):
        db_session.add(
            FormIntegration(
                form_id=dept.form.id,
                organization_id=dept.org,
                target_module="inventory",
                integration_type=IntegrationType.EQUIPMENT_ASSIGNMENT,
                field_mappings={},
                is_active=True,
            )
        )
        await db_session.commit()
        await db_session.refresh(dept.form, ["integrations"])
        assigned = {"success": True, "assignment_id": "a-1"}
        assign = AsyncMock(return_value=assigned)
        warning = AsyncMock(return_value="This session is for phase 2.")
        with (
            patch.object(FormsService, "_process_equipment_assignment", assign),
            patch.object(EventService, "_evaluate_session_phase_warning", warning),
        ):
            submission, refused = await self._register(db_session, dept, dept.first)
            assert refused["success"] is False
            done, _ = await FormsService(db_session).reprocess_submission_integrations(
                submission.id, dept.org, dept.form.id, override_phase_gate=True
            )

        assign.assert_awaited_once()
        assert done.integration_result["equipment_assignment"] == assigned
        assert done.integration_result["event_registration"]["success"] is True


@pytest.mark.unit
class TestWhatCountsAsAChoice:
    @pytest.mark.parametrize(
        ("required", "kind", "options", "expected"),
        [
            (True, "select", None, True),
            (True, "radio", [], True),
            (True, "checkbox", [{"label": " ", "value": "a"}], True),
            (True, "multiselect", [{"label": "A", "value": "a"}], False),
            (False, "select", None, False),
            (True, "text", None, False),
        ],
    )
    def test_each_kind(self, required, kind, options, expected):
        assert lacks_choices(required, kind, options) is expected


@pytest.mark.integration
class TestPublishingNeedsChoices:
    async def test_it_is_refused_and_then_allowed(self, db_session):
        org_id = await make_org(db_session)
        form, ids = await _make_form(
            db_session,
            org_id,
            [("Shift", FieldType.SELECT, True, None)],
            status=FormStatus.DRAFT,
        )
        service = FormsService(db_session)

        published, error = await service.publish_form(form.id, org_id)
        assert published is None
        assert '"Shift" is required but has no choices' in error
        assert await db_session.scalar(select(Form.status)) == FormStatus.DRAFT

        await service.update_field(
            ids["Shift"],
            form.id,
            org_id,
            {"options": [{"label": "Day", "value": "day"}]},
        )
        published, error = await service.publish_form(form.id, org_id)
        assert error is None
        assert published.status == FormStatus.PUBLISHED

    async def test_a_published_form_cannot_gain_one(self, db_session):
        org_id = await make_org(db_session)
        form, ids = await _make_form(
            db_session,
            org_id,
            [("Shift", FieldType.SELECT, False, None)],
        )
        service = FormsService(db_session)

        _, added = await service.add_field(
            form.id, org_id, {"label": "Unit", "field_type": "radio", "required": True}
        )
        _, changed = await service.update_field(
            ids["Shift"], form.id, org_id, {"required": True}
        )

        assert '"Unit" is required but has no choices' in added
        assert '"Shift" is required but has no choices' in changed


@pytest.mark.integration
class TestNewSubmissionEmail:
    @pytest.fixture
    async def sent(self):
        with patch(
            "app.services.email_service.EmailService.send_email",
            AsyncMock(return_value=(1, 0)),
        ) as send:
            yield send

    async def _dept(self, db, **values):
        org_id = await make_org(db)
        member = await make_member(db, org_id, "Sam")
        form, ids = await _make_form(
            db,
            org_id,
            [("Symptoms", FieldType.TEXT, True, None)],
            name="Sick call",
            is_public=True,
            require_authentication=False,
            **values,
        )
        return org_id, member, form, ids

    async def test_a_member_submission_emails_the_listed_addresses(
        self, db_session, sent
    ):
        org_id, member, form, ids = await self._dept(
            db_session,
            notify_on_submission=True,
            notification_emails=["a@example.test", "b@example.test"],
        )

        _, error = await FormsService(db_session).submit_form(
            form.id, org_id, {ids["Symptoms"]: "chest pain"}, submitted_by=member
        )

        assert error is None
        assert sent.await_count == 1
        message = sent.await_args.kwargs
        assert message["to_emails"] == ["a@example.test", "b@example.test"]
        assert message["subject"] == "New form response: Sick call"
        assert "Sam" in message["text_body"]
        # An answer may be health information; the email never carries one.
        assert "chest pain" not in message["text_body"] + message["html_body"]

    async def test_a_repeated_public_submission_emails_once(self, db_session, sent):
        _, _, form, ids = await self._dept(
            db_session,
            notify_on_submission=True,
            notification_emails=["a@example.test"],
        )
        for _ in range(2):
            submission, error = await FormsService(db_session).submit_public_form(
                form.public_slug,
                {ids["Symptoms"]: "cough"},
                submitter_name="Pat <b>",
                submission_key="k" * 32,
            )
            assert error is None
            assert submission is not None

        assert sent.await_count == 1
        assert "Pat <b>" in sent.await_args.kwargs["text_body"]
        assert "Pat &lt;b&gt;" in sent.await_args.kwargs["html_body"]

    async def test_a_name_that_looks_like_an_entity_is_not_unescaped(
        self, db_session, sent
    ):
        # Answers are stored as typed, never HTML-escaped (FORM2-5), so a
        # submitter name is not escaped either. Unescaping it on the way into
        # the notification email would wrongly rewrite a literal "&amp;" a
        # submitter actually typed into "&".
        _, _, form, ids = await self._dept(
            db_session,
            notify_on_submission=True,
            notification_emails=["a@example.test"],
        )
        _, error = await FormsService(db_session).submit_public_form(
            form.public_slug,
            {ids["Symptoms"]: "cough"},
            submitter_name="AT&amp;T Fundraiser",
            submission_key="k" * 32,
        )
        assert error is None
        assert "AT&amp;T Fundraiser" in sent.await_args.kwargs["text_body"]

    async def test_nothing_is_sent_with_the_setting_off(self, db_session, sent):
        org_id, member, form, ids = await self._dept(
            db_session,
            notify_on_submission=False,
            notification_emails=["a@example.test"],
        )
        await FormsService(db_session).submit_form(
            form.id, org_id, {ids["Symptoms"]: "cough"}, submitted_by=member
        )
        sent.assert_not_awaited()

    async def test_a_failed_email_keeps_the_submission(self, db_session, sent):
        sent.side_effect = RuntimeError("relay down")
        org_id, member, form, ids = await self._dept(
            db_session,
            notify_on_submission=True,
            notification_emails=["a@example.test"],
        )
        submission, error = await FormsService(db_session).submit_form(
            form.id, org_id, {ids["Symptoms"]: "cough"}, submitted_by=member
        )
        assert error is None
        assert submission.id is not None

    async def test_turning_it_on_needs_an_address(self, db_session):
        org_id, member, form, _ = await self._dept(db_session)
        service = FormsService(db_session)

        _, error = await service.update_form(
            form.id, org_id, {"notify_on_submission": True}
        )
        assert error == NOTIFY_NEEDS_ADDRESS_ERROR
        _, error = await service.create_form(
            org_id, {"name": "Other", "notify_on_submission": True}, member
        )
        assert error == NOTIFY_NEEDS_ADDRESS_ERROR
        saved, error = await service.update_form(
            form.id,
            org_id,
            {"notify_on_submission": True, "notification_emails": ["a@example.test"]},
        )
        assert error is None
        assert saved.notification_emails == ["a@example.test"]


@pytest.mark.unit
def test_the_addresses_are_checked():
    for schema in (FormCreate, FormUpdate):
        with pytest.raises(ValidationError):
            schema(name="F", notification_emails=["not an address"])
        with pytest.raises(ValidationError):
            schema(
                name="F",
                notification_emails=[f"m{i}@example.com" for i in range(21)],
            )


def _set(sub_id, name):
    return {
        "form_submission_id": sub_id,
        "form_id": "f",
        "mapped_data": {"first_name": name},
        "answers_submitted_at": None,
    }


@pytest.mark.unit
class TestMergeFormAnswers:
    def test_the_first_set_stands_alone(self):
        assert merge_form_answers(None, _set("1", "Al")) == _set("1", "Al")

    def test_a_new_set_moves_the_old_one_to_earlier(self):
        record = {**_set("1", "Al"), "approvals": ["kept"]}
        for sub_id, name in (("2", "Bo"), ("3", "Cy")):
            record = merge_form_answers(record, _set(sub_id, name))

        assert record == {
            **_set("3", "Cy"),
            "approvals": ["kept"],
            "earlier_answers": [_set("1", "Al"), _set("2", "Bo")],
        }

    def test_running_an_old_submission_again_does_not_make_it_the_newest(self):
        record = merge_form_answers(_set("1", "Al"), _set("2", "Bo"))
        assert merge_form_answers(record, _set("1", "Alan")) == {
            **_set("2", "Bo"),
            "earlier_answers": [_set("1", "Alan")],
        }
        assert merge_form_answers(record, _set("2", "Bob")) == {
            **_set("2", "Bob"),
            "earlier_answers": [_set("1", "Al")],
        }


@pytest.mark.integration
async def test_a_repeat_application_keeps_both_sets_of_answers(db_session):
    org_id = await make_org(db_session)
    form, ids = await _make_form(
        db_session,
        org_id,
        [
            ("First Name", FieldType.TEXT, True, None),
            ("Last Name", FieldType.TEXT, True, None),
            ("Email", FieldType.EMAIL, True, None),
        ],
        integration_type=IntegrationType.MEMBERSHIP_INTEREST,
        is_public=True,
        require_authentication=False,
    )
    pipelines = MembershipPipelineService(db_session)
    pipeline = await pipelines.create_pipeline(
        organization_id=org_id, name="Recruit", is_default=True
    )
    step = await pipelines.add_step(
        pipeline.id,
        org_id,
        {
            "name": "Interest Form",
            "step_type": "form_submission",
            "sort_order": 0,
            "config": {"form_id": form.id},
        },
    )
    await db_session.commit()

    sent = []
    for name in ("Dana", "Mallory"):
        submission, error = await FormsService(db_session).submit_public_form(
            form.public_slug,
            {
                ids["First Name"]: name,
                ids["Last Name"]: "Reed",
                ids["Email"]: "dana@example.com",
            },
        )
        assert error is None
        sent.append(str(submission.id))

    stored = await db_session.scalar(
        select(ProspectStepProgress.action_result).where(
            ProspectStepProgress.step_id == str(step.id)
        )
    )
    assert stored["form_submission_id"] == sent[1]
    assert stored["mapped_data"]["first_name"] == "Mallory"
    (earlier,) = stored["earlier_answers"]
    assert earlier["form_submission_id"] == sent[0]
    assert earlier["mapped_data"]["first_name"] == "Dana"
    count = await db_session.scalars(
        select(FormSubmission.id).where(FormSubmission.form_id == form.id)
    )
    assert set(count) == set(sent)
