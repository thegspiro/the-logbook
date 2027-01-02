"""Community outreach request pipeline: stage config, notifications, staffing.

Covers the gaps a 2026-08-24 review of the pipeline found:

* ``min_lead_time_days`` was a stored setting with a slider and no reader, so a
  department's stated minimum notice gated nothing.
* Reassigning a coordinator fired ``on_submitted``, whose default notifies the
  *requester* — so an internal hand-off emailed a member of the public "we have
  received your request" a second time.
* The pipeline's email templates escaped ``organization_logo_img``, rendering
  the department's logo as literal ``<img …>`` text.
* Pipeline task completions accepted any task id, including ones the
  department has never configured.
* Nothing tied a confirmed date to the shift schedule, so there was no way for
  members to sign up to cover an event.
"""

import re
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from fastapi import HTTPException
from pydantic import ValidationError

from app.api.v1.endpoints.event_requests import (
    assign_request,
    open_request_staffing,
    send_template_email,
    submit_public_event_request,
    update_task_completion,
)
from app.api.v1.endpoints.events import EVENT_SETTINGS_DEFAULTS
from app.models.event_request import EventRequestStatus
from app.models.user import User, UserStatus
from app.schemas.event_request import (
    EventRequestAssign,
    EventRequestCreate,
    EventRequestSchedule,
    EventRequestStaffingCreate,
    SendTemplateEmail,
    StaffingRoleNeed,
    TaskCompletionUpdate,
)
from app.services.event_request_service import (
    build_staffing_positions,
    describe_roles,
    get_pipeline_settings,
    lead_time_error,
    open_staffing_shift,
    outreach_role_label,
    outreach_type_label,
    render_request_template,
    resolve_outreach_signup_role,
    send_request_notification,
    send_volunteer_call,
    sync_staffing_shift_cancelled,
    sync_staffing_shift_date,
    validate_staffing_roles,
)

ORG_ID = "00000000-0000-0000-0000-000000000001"
USER_ID = "00000000-0000-0000-0000-0000000000aa"
REQUEST_ID = "00000000-0000-0000-0000-0000000000bb"


def _org(pipeline_overrides=None, **extra):
    return SimpleNamespace(
        id=ORG_ID,
        name="Oakville Fire Department",
        active=True,
        timezone="America/New_York",
        logo="https://cdn.example.org/logo.png",
        settings={"events": {"request_pipeline": dict(pipeline_overrides or {})}},
        **extra,
    )


def _result(value, *, kind="scalar_one_or_none"):
    """A stand-in for an ``execute`` result exposing one accessor."""
    return SimpleNamespace(**{kind: lambda: value})


def _seq_db(results):
    """A db whose successive ``execute`` calls resolve the given results."""
    db = AsyncMock()
    db.execute.side_effect = list(results)
    db.add = MagicMock()
    return db


def _request_row(**overrides):
    row = {
        "id": REQUEST_ID,
        "organization_id": ORG_ID,
        "contact_name": "Dana Reyes",
        "contact_email": "dana@example.org",
        "organization_name": "Maple Street Elementary",
        "outreach_type": "fire_safety_demo",
        "description": "Fire safety talk for a third grade class.",
        "status": EventRequestStatus.IN_PROGRESS,
        "assigned_to": None,
        "decline_reason": None,
        "event_date": None,
        "event_end_date": None,
        "staffing_shift_id": None,
        "staffing_roles": None,
        "volunteer_call_sent_at": None,
        "venue_address": None,
        "audience_size": None,
        "age_group": None,
        "task_completions": {},
    }
    row.update(overrides)
    return SimpleNamespace(**row)


def _http_request():
    return SimpleNamespace(
        headers={},
        client=SimpleNamespace(host="203.0.113.4"),
        state=SimpleNamespace(),
    )


def _payload(**overrides):
    data = {
        "contact_name": "Dana Reyes",
        "contact_email": "dana@example.org",
        "outreach_type": "fire_safety_demo",
        "description": "Fire safety talk for a third grade class of about 25.",
    }
    data.update(overrides)
    return EventRequestCreate(**data)


# ============================================
# Minimum lead time — the setting that gated nothing
# ============================================


class TestLeadTime:
    def test_a_named_date_inside_the_minimum_is_refused(self):
        error = lead_time_error(
            {"min_lead_time_days": 21},
            "specific_dates",
            datetime.now(timezone.utc) + timedelta(days=3),
            today=datetime.now(timezone.utc).date(),
        )
        assert error is not None
        assert "21 days" in error

    def test_a_named_date_beyond_the_minimum_passes(self):
        assert (
            lead_time_error(
                {"min_lead_time_days": 21},
                "specific_dates",
                datetime.now(timezone.utc) + timedelta(days=30),
                today=datetime.now(timezone.utc).date(),
            )
            is None
        )

    def test_a_flexible_requester_has_no_date_to_be_too_soon(self):
        """ "You pick the date" cannot be short notice — there is no date yet."""
        for flexibility in ("flexible", "general_timeframe"):
            assert (
                lead_time_error(
                    {"min_lead_time_days": 21},
                    flexibility,
                    datetime.now(timezone.utc) + timedelta(days=1),
                    today=datetime.now(timezone.utc).date(),
                )
                is None
            )

    def test_zero_days_accepts_anything(self):
        assert (
            lead_time_error(
                {"min_lead_time_days": 0},
                "specific_dates",
                datetime.now(timezone.utc) + timedelta(hours=1),
                today=datetime.now(timezone.utc).date(),
            )
            is None
        )

    def test_a_non_numeric_setting_does_not_take_the_pipeline_down(self):
        """Free-form settings JSON must degrade, not raise (pitfall #19)."""
        assert (
            lead_time_error(
                {"min_lead_time_days": "three weeks"},
                "specific_dates",
                datetime.now(timezone.utc) + timedelta(hours=1),
                today=datetime.now(timezone.utc).date(),
            )
            is None
        )

    @pytest.mark.asyncio
    async def test_public_intake_refuses_a_short_notice_request(self):
        org = _org({"accept_public_requests": True, "min_lead_time_days": 21})
        data = _payload(
            date_flexibility="specific_dates",
            preferred_date_start=datetime.now(timezone.utc) + timedelta(days=2),
        )
        with (
            patch(
                "app.api.v1.endpoints.event_requests.check_ip_rate_limit",
                AsyncMock(return_value=(True, 1, 10)),
            ),
            patch(
                "app.api.v1.endpoints.event_requests.daily_cap_exceeded",
                AsyncMock(return_value=False),
            ),
            patch(
                "app.api.v1.endpoints.event_requests._send_request_notification",
                AsyncMock(),
            ),
            pytest.raises(HTTPException) as exc,
        ):
            await submit_public_event_request(
                data=data,
                request=_http_request(),
                organization_id=ORG_ID,
                db=_seq_db([_result(org)]),
            )

        assert exc.value.status_code == 400
        assert "21 days" in exc.value.detail


# ============================================
# Email triggers — which stage sends what, to whom
# ============================================


class TestEmailTriggers:
    def test_assignment_has_its_own_trigger_and_spares_the_requester(self):
        """An internal hand-off is not news for a member of the public."""
        trigger = EVENT_SETTINGS_DEFAULTS["request_pipeline"]["email_triggers"][
            "on_assigned"
        ]
        assert trigger["notify_assignee"] is True
        assert trigger["notify_requester"] is False

    def test_the_pre_event_reminder_actually_names_a_recipient(self):
        """``enabled`` alone sends nothing — the sender needs notify_requester."""
        trigger = EVENT_SETTINGS_DEFAULTS["request_pipeline"]["email_triggers"][
            "days_before_event"
        ]
        assert trigger["enabled"] is True
        assert trigger["notify_requester"] is True
        assert trigger["days"]

    def test_every_trigger_the_code_sends_is_configurable(self):
        """The wired set, asserted (pitfall #19).

        A trigger key sent from code but absent from the defaults reads as
        disabled forever; one in the defaults with no sender is a switch that
        does nothing. Both have shipped here before.
        """
        configured = set(EVENT_SETTINGS_DEFAULTS["request_pipeline"]["email_triggers"])

        backend = Path(__file__).resolve().parents[1] / "app"
        sources = [
            backend / "api" / "v1" / "endpoints" / "event_requests.py",
            backend / "services" / "scheduled_tasks.py",
        ]
        sent = set()
        dynamic_status_send = False
        for source in sources:
            text = source.read_text()
            sent.update(
                re.findall(
                    r'_?send_request_notification\([^)]*?"([a-z_]+)"',
                    text,
                    re.S,
                )
            )
            # The status endpoint sends f"on_{new_status.value}", which covers
            # every member of the status enum in one call site.
            if 'f"on_{new_status.value}"' in text:
                dynamic_status_send = True

        assert sent, "trigger literals should be discoverable in the sources"
        if dynamic_status_send:
            sent.update(f"on_{s.value}" for s in EventRequestStatus)
        assert sent <= configured, (
            "Trigger(s) sent from code but missing from EVENT_SETTINGS_DEFAULTS "
            f"(they can never be enabled): {sorted(sent - configured)}"
        )
        # volunteer_call is gated by send_volunteer_call rather than by
        # _send_request_notification, so it is named explicitly here.
        unread = configured - sent - {"volunteer_call"}
        assert not unread, (
            "Configurable trigger(s) with no sender — a switch wired to "
            f"nothing: {sorted(unread)}"
        )

    def test_status_transitions_all_have_a_trigger(self):
        """Every status a request can reach can be announced."""
        configured = set(EVENT_SETTINGS_DEFAULTS["request_pipeline"]["email_triggers"])
        for status in EventRequestStatus:
            assert f"on_{status.value}" in configured

    @pytest.mark.asyncio
    async def test_reassignment_does_not_re_announce_submission(self):
        org = _org()
        event_request = _request_row()
        assignee = User(
            id=USER_ID,
            first_name="Sam",
            last_name="Ortiz",
            email="sam@fire.example.org",
            status=UserStatus.ACTIVE,
        )
        db = _seq_db([_result(event_request), _result(assignee), _result(org)])
        current_user = SimpleNamespace(id=USER_ID, organization_id=ORG_ID)

        with patch(
            "app.api.v1.endpoints.event_requests._send_request_notification",
            AsyncMock(),
        ) as notify:
            await assign_request(
                request_id=REQUEST_ID,
                data=EventRequestAssign(assigned_to=USER_ID),
                db=db,
                current_user=current_user,
            )

        assert notify.await_args.args[2] == "on_assigned"

    @pytest.mark.asyncio
    async def test_a_former_member_cannot_be_made_coordinator(self):
        event_request = _request_row()
        former = User(
            id=USER_ID,
            first_name="Lee",
            last_name="Park",
            email="lee@fire.example.org",
            status=UserStatus.DECEASED,
        )
        db = _seq_db([_result(event_request), _result(former)])
        current_user = SimpleNamespace(id=USER_ID, organization_id=ORG_ID)

        with pytest.raises(HTTPException) as refused:
            await assign_request(
                request_id=REQUEST_ID,
                data=EventRequestAssign(assigned_to=USER_ID),
                db=db,
                current_user=current_user,
            )

        assert refused.value.status_code == 400
        assert event_request.assigned_to is None

    @pytest.mark.asyncio
    async def test_the_coordinator_it_already_has_may_have_left(self):
        org = _org()
        event_request = _request_row(assigned_to=USER_ID)
        former = User(
            id=USER_ID,
            first_name="Lee",
            last_name="Park",
            email="lee@fire.example.org",
            status=UserStatus.DECEASED,
        )
        db = _seq_db([_result(event_request), _result(former), _result(org)])
        current_user = SimpleNamespace(id=USER_ID, organization_id=ORG_ID)

        with patch(
            "app.api.v1.endpoints.event_requests._send_request_notification",
            AsyncMock(),
        ):
            await assign_request(
                request_id=REQUEST_ID,
                data=EventRequestAssign(assigned_to=USER_ID),
                db=db,
                current_user=current_user,
            )

        assert event_request.assigned_to == USER_ID


# ============================================
# Template email rendering
# ============================================


class TestTemplateEmail:
    @pytest.mark.asyncio
    async def test_the_logo_placeholder_never_prints_markup(self):
        """``organization_logo_img`` fills with nothing, never escaped markup.

        Every body is wrapped in the shell, whose masthead carries the logo,
        so the placeholder a body carries (even inside a whole page) is empty.
        """
        org = _org()
        event_request = _request_row()
        template = SimpleNamespace(
            id="tpl-1",
            name="Directions to the station",
            subject="Directions for {{contact_name}}",
            body_html=(
                "<html><body>{{organization_logo_img}}"
                "<p>Hi {{contact_name}}</p></body></html>"
            ),
            body_text="Hi",
        )
        db = _seq_db([_result(event_request), _result(template), _result(org)])
        email_service = MagicMock()
        email_service.send_email = AsyncMock(return_value=(1, 0))

        with (
            patch(
                "app.services.email_service.EmailService",
                MagicMock(return_value=email_service),
            ),
            patch(
                "app.services.email_service.build_email_logo_img",
                MagicMock(return_value='<img src="https://cdn.example.org/logo.png">'),
            ),
        ):
            await send_template_email(
                request_id=REQUEST_ID,
                data=SendTemplateEmail(template_id="tpl-1"),
                db=db,
                current_user=SimpleNamespace(id=USER_ID, organization_id=ORG_ID),
            )

        body = email_service.send_email.await_args.kwargs["html_body"]
        assert '<img src="https://cdn.example.org/logo.png">' not in body
        assert "&lt;img" not in body
        assert "{{organization_logo_img}}" not in body
        assert 'class="tab"' in body

    @pytest.mark.asyncio
    async def test_a_manual_send_carries_the_feedback_link_and_fills_the_text(self):
        org = _org()
        event_request = _request_row(status=EventRequestStatus.COMPLETED)
        template = SimpleNamespace(
            id="tpl-1",
            name="Thank you",
            subject="Thank you",
            body_html="<p>Thanks.</p>{{feedback_link}}",
            body_text="Thanks, {{contact_name}}. {{note}}\n{{feedback_url}}",
        )
        db = _seq_db([_result(event_request), _result(template), _result(org)])
        email_service = MagicMock()
        email_service.send_email = AsyncMock(return_value=(1, 0))
        url = "https://logbook.example.org/event-request/status/tok"

        with (
            patch(
                "app.services.email_service.EmailService",
                MagicMock(return_value=email_service),
            ),
            patch(
                "app.services.email_service.build_email_logo_img",
                MagicMock(return_value=""),
            ),
            patch(
                "app.api.v1.endpoints.event_requests.feedback_link",
                AsyncMock(return_value=url),
            ),
        ):
            await send_template_email(
                request_id=REQUEST_ID,
                data=SendTemplateEmail(
                    template_id="tpl-1", additional_context={"note": "See you."}
                ),
                db=db,
                current_user=SimpleNamespace(id=USER_ID, organization_id=ORG_ID),
            )

        sent = email_service.send_email.await_args.kwargs
        assert f'<a href="{url}">share your feedback</a>' in sent["html_body"]
        assert sent["text_body"] == f"Thanks, Dana Reyes. See you.\n{url}"

    @pytest.mark.asyncio
    async def test_requester_supplied_values_are_still_escaped(self):
        """Only the logo is exempt — public text stays escaped."""
        org = _org()
        event_request = _request_row(contact_name='Dana "<script>" Reyes')
        template = SimpleNamespace(
            id="tpl-1",
            name="Welcome",
            subject="Hello",
            body_html="<p>Hi {{contact_name}}</p>",
            body_text=None,
        )
        db = _seq_db([_result(event_request), _result(template), _result(org)])
        email_service = MagicMock()
        email_service.send_email = AsyncMock(return_value=(1, 0))

        with (
            patch(
                "app.services.email_service.EmailService",
                MagicMock(return_value=email_service),
            ),
            patch(
                "app.services.email_service.build_email_logo_img",
                MagicMock(return_value=""),
            ),
        ):
            await send_template_email(
                request_id=REQUEST_ID,
                data=SendTemplateEmail(template_id="tpl-1"),
                db=db,
                current_user=SimpleNamespace(id=USER_ID, organization_id=ORG_ID),
            )

        body = email_service.send_email.await_args.kwargs["html_body"]
        assert "<script>" not in body
        assert "&lt;script&gt;" in body


# ============================================
# Pipeline tasks
# ============================================


class TestPipelineTasks:
    @pytest.mark.asyncio
    async def test_an_unconfigured_task_id_is_refused(self):
        org = _org()
        event_request = _request_row()
        db = _seq_db([_result(event_request), _result(org)])

        with pytest.raises(HTTPException) as exc:
            await update_task_completion(
                request_id=REQUEST_ID,
                update=TaskCompletionUpdate(task_id="not_a_task", completed=True),
                db=db,
                current_user=SimpleNamespace(id=USER_ID, organization_id=ORG_ID),
            )

        assert exc.value.status_code == 400

    @pytest.mark.asyncio
    async def test_a_configured_task_completes_and_starts_the_work(self):
        org = _org()
        event_request = _request_row(status=EventRequestStatus.SUBMITTED)
        db = _seq_db([_result(event_request), _result(org)])

        # Plan Content: Review Request ticks itself (owner decision 2026-11-22)
        # and cannot be toggled by hand.
        result = await update_task_completion(
            request_id=REQUEST_ID,
            update=TaskCompletionUpdate(task_id="plan_content", completed=True),
            db=db,
            current_user=SimpleNamespace(id=USER_ID, organization_id=ORG_ID),
        )

        assert result["task_completions"]["plan_content"]["completed"] is True
        assert result["status"] == EventRequestStatus.IN_PROGRESS.value
        # Work has started, so Review Request now reads as done.
        assert result["task_completions"]["review_request"] == {
            "completed": True,
            "automatic": True,
        }

    @pytest.mark.asyncio
    async def test_clearing_a_stale_task_id_is_still_allowed(self):
        """A task removed from settings must remain removable from a request."""
        org = _org()
        event_request = _request_row(
            task_completions={"retired_task": {"completed": True}}
        )
        db = _seq_db([_result(event_request), _result(org)])

        result = await update_task_completion(
            request_id=REQUEST_ID,
            update=TaskCompletionUpdate(task_id="retired_task", completed=False),
            db=db,
            current_user=SimpleNamespace(id=USER_ID, organization_id=ORG_ID),
        )

        assert "retired_task" not in result["task_completions"]


# ============================================
# Scheduling and volunteer staffing
# ============================================


class TestScheduling:
    def test_an_end_before_the_start_is_rejected(self):
        """A reversed window overlaps nothing, so the room conflict check passes."""
        start = datetime.now(timezone.utc) + timedelta(days=30)
        with pytest.raises(ValidationError):
            EventRequestSchedule(
                event_date=start, event_end_date=start - timedelta(hours=2)
            )

    def test_an_equal_end_is_rejected(self):
        """Deliberate change of behaviour (2026-09-10).

        This asserted the opposite, and the opposite was a defect: a
        zero-length window is refused by `EventCreate` and `EventUpdate` alike,
        and `schedule_request` builds `EventCreate` outside an exception
        handler — so what this test called "allowed" reached the coordinator as
        a 500. It also overlaps nothing, so the room double-booking check
        waved it through on the way there. Refusing it here makes it a 422 at
        the boundary, and matches `EventRequestPostpone`.
        """
        start = datetime.now(timezone.utc) + timedelta(days=30)
        with pytest.raises(ValidationError):
            EventRequestSchedule(event_date=start, event_end_date=start)


class TestStaffing:
    def test_seats_are_the_canonical_stored_shape(self):
        """One entry per seat, ``{"position", "required"}`` (pitfall #20)."""
        seats = build_staffing_positions(3)
        assert seats == [{"position": "volunteer", "required": True}] * 3

    def test_every_seat_is_a_plain_volunteer_seat(self):
        """The crew-position vocabulary stays out of an outreach sheet.

        ``shift_assignments.position`` is a MySQL ENUM whose labels are
        rewritten to the ShiftPosition values at startup, so a role stored
        there would be rejected or erased. The role lives on its own column;
        the seat itself is deliberately unremarkable.
        """
        assert {seat["position"] for seat in build_staffing_positions(4)} == {
            "volunteer"
        }

    def test_outreach_labels_come_from_the_department(self):
        org = _org()
        org.settings["events"]["outreach_event_types"] = [
            {"value": "fire_safety_demo", "label": "School Visit"}
        ]
        assert outreach_type_label(org, "fire_safety_demo") == "School Visit"

    def test_an_unknown_outreach_type_is_humanized_not_blank(self):
        assert outreach_type_label(_org(), "smoke_trailer") == "Smoke Trailer"


class TestPipelineSettings:
    def test_stored_settings_layer_over_defaults(self):
        pipeline = get_pipeline_settings(_org({"min_lead_time_days": 7}))
        assert pipeline["min_lead_time_days"] == 7
        # Untouched keys still come from the defaults.
        assert pipeline["tasks"] == EVENT_SETTINGS_DEFAULTS["request_pipeline"]["tasks"]

    def test_a_department_with_no_settings_reads_the_defaults(self):
        assert (
            get_pipeline_settings(None) == EVENT_SETTINGS_DEFAULTS["request_pipeline"]
        )


# ============================================
# The tie-in: signups on the shift schedule, and the call for help
# ============================================


def _scalars_result(rows):
    """An ``execute`` result exposing ``.scalars().all()``."""
    return SimpleNamespace(scalars=lambda: SimpleNamespace(all=lambda: list(rows)))


def _rows_result(rows):
    """An ``execute`` result exposing ``.all()`` — the (assignment, user) join."""
    return SimpleNamespace(all=lambda: list(rows))


def _shift(positions=None, status=None):
    from app.models.training import ShiftStatus

    return SimpleNamespace(
        id="shift-9",
        # A real shift always carries one, and the staffing read now consults it
        # — a cancelled sheet reports as no sheet.
        status=status or ShiftStatus.SCHEDULED,
        is_finalized=False,
        start_time=datetime.now(timezone.utc),
        positions=(
            positions
            if positions is not None
            else [{"position": "volunteer", "required": True}] * 2
        ),
    )


def _member(first, email, *, prefs=None, membership_type="active"):
    return SimpleNamespace(
        id=f"user-{first.lower()}",
        first_name=first,
        last_name="Ortiz",
        email=email,
        membership_type=membership_type,
        notification_preferences=prefs,
    )


class TestStaffingEndpoint:
    @pytest.mark.asyncio
    async def test_signups_cannot_open_before_a_date_is_agreed(self):
        """The whole point is a confirmed date to sign up for."""
        db = _seq_db([_result(_request_row(status=EventRequestStatus.IN_PROGRESS))])

        with pytest.raises(HTTPException) as exc:
            await open_request_staffing(
                request_id=REQUEST_ID,
                data=EventRequestStaffingCreate(
                    roles=[StaffingRoleNeed(role="tour_guide", count=2)]
                ),
                db=db,
                current_user=SimpleNamespace(id=USER_ID, organization_id=ORG_ID),
            )

        assert exc.value.status_code == 400

    @pytest.mark.asyncio
    async def test_a_second_signup_sheet_is_refused(self):
        """Two sheets split the crew across two shifts nobody reconciles."""
        db = _seq_db(
            [
                _result(
                    _request_row(
                        status=EventRequestStatus.SCHEDULED,
                        event_date=datetime.now(timezone.utc) + timedelta(days=30),
                        staffing_shift_id="shift-1",
                    )
                )
            ]
        )

        with pytest.raises(HTTPException) as exc:
            await open_request_staffing(
                request_id=REQUEST_ID,
                data=EventRequestStaffingCreate(
                    roles=[StaffingRoleNeed(role="tour_guide", count=2)]
                ),
                db=db,
                current_user=SimpleNamespace(id=USER_ID, organization_id=ORG_ID),
            )

        assert exc.value.status_code == 409

    @pytest.mark.asyncio
    async def test_opening_signups_creates_the_shift_and_reports_the_roles(self):
        event_request = _request_row(
            status=EventRequestStatus.SCHEDULED,
            event_date=datetime.now(timezone.utc) + timedelta(days=30),
        )
        db = _seq_db([_result(event_request), _result(_org())])
        db.refresh = AsyncMock()

        with (
            patch(
                "app.api.v1.endpoints.event_requests.open_staffing_shift",
                AsyncMock(return_value=(SimpleNamespace(id="shift-9"), None)),
            ) as opener,
            patch(
                "app.api.v1.endpoints.event_requests.get_staffing_state",
                AsyncMock(
                    return_value={
                        "shift_id": "shift-9",
                        "shift_date": None,
                        "slots_total": 3,
                        "slots_filled": 0,
                        "roles": [
                            {
                                "role": "tour_guide",
                                "label": "Tour Guide",
                                "total": 2,
                                "filled": 0,
                                "remaining": 2,
                            },
                            {
                                "role": "educator",
                                "label": "Educator",
                                "total": 1,
                                "filled": 0,
                                "remaining": 1,
                            },
                        ],
                        "volunteers": [],
                        "volunteer_call_sent_at": None,
                    }
                ),
            ),
        ):
            response = await open_request_staffing(
                request_id=REQUEST_ID,
                data=EventRequestStaffingCreate(
                    roles=[
                        StaffingRoleNeed(role="tour_guide", count=2),
                        StaffingRoleNeed(role="educator", count=1),
                    ]
                ),
                db=db,
                current_user=SimpleNamespace(id=USER_ID, organization_id=ORG_ID),
            )

        assert response.shift_id == "shift-9"
        assert [r.label for r in response.roles] == ["Tour Guide", "Educator"]
        assert opener.await_args.kwargs["staffing_roles"] == [
            {"role": "tour_guide", "count": 2, "essential": True, "required": None},
            {"role": "educator", "count": 1, "essential": True, "required": None},
        ]


class TestVolunteerCall:
    @pytest.mark.asyncio
    async def test_members_who_muted_email_are_skipped_and_counted(self):
        org = _org()
        event_request = _request_row(
            status=EventRequestStatus.SCHEDULED,
            event_date=datetime.now(timezone.utc) + timedelta(days=14),
            staffing_shift_id="shift-9",
        )
        members = [
            _member("Sam", "sam@fire.example.org"),
            _member(
                "Kit", "kit@fire.example.org", prefs={"email_notifications": False}
            ),
            _member("Lee", "lee@fire.example.org", prefs={"email_notifications": True}),
        ]
        db = _seq_db([_scalars_result(members), _rows_result([])])
        db.scalar = AsyncMock(return_value=_shift())
        email_service = MagicMock()
        email_service.send_email = AsyncMock(return_value=(2, 0))

        with patch(
            "app.services.email_service.EmailService",
            MagicMock(return_value=email_service),
        ):
            result = await send_volunteer_call(
                db,
                event_request,
                org,
                actor=SimpleNamespace(id=USER_ID),
                message="Bring the smoke trailer.",
            )

        assert result["recipients"] == 2
        assert result["skipped_opted_out"] == 1
        recipients = email_service.send_email.await_args.kwargs["to_emails"]
        assert "kit@fire.example.org" not in recipients
        assert event_request.volunteer_call_sent_at is not None

    @pytest.mark.asyncio
    async def test_the_call_carries_the_details_and_the_signup_link(self):
        org = _org()
        event_request = _request_row(
            status=EventRequestStatus.SCHEDULED,
            event_date=datetime.now(timezone.utc) + timedelta(days=14),
            staffing_shift_id="shift-9",
            staffing_roles=[{"role": "tour_guide", "count": 2}],
            venue_address="12 Maple Street",
            audience_size=60,
            age_group="Grades 2-3",
        )
        db = _seq_db(
            [
                _scalars_result([_member("Sam", "sam@fire.example.org")]),
                _rows_result([]),
            ]
        )
        db.scalar = AsyncMock(return_value=_shift())
        email_service = MagicMock()
        email_service.send_email = AsyncMock(return_value=(1, 0))

        with patch(
            "app.services.email_service.EmailService",
            MagicMock(return_value=email_service),
        ):
            await send_volunteer_call(
                db, event_request, org, actor=SimpleNamespace(id=USER_ID)
            )

        body = email_service.send_email.await_args.kwargs["html_body"]
        assert "12 Maple Street" in body
        assert "60" in body
        assert "tab=open-shifts" in body
        # The ask, in words a member can picture themselves doing.
        assert "Roles needed" in body
        assert "2 x Tour Guide" in body

    @pytest.mark.asyncio
    async def test_without_a_signup_sheet_the_email_says_what_to_do_instead(self):
        """Pointing at an Open Shifts tab with nothing on it helps nobody."""
        org = _org()
        event_request = _request_row(
            status=EventRequestStatus.SCHEDULED,
            event_date=datetime.now(timezone.utc) + timedelta(days=14),
        )
        db = _seq_db([_scalars_result([_member("Sam", "sam@fire.example.org")])])
        email_service = MagicMock()
        email_service.send_email = AsyncMock(return_value=(1, 0))

        with patch(
            "app.services.email_service.EmailService",
            MagicMock(return_value=email_service),
        ):
            await send_volunteer_call(
                db, event_request, org, actor=SimpleNamespace(id=USER_ID)
            )

        body = email_service.send_email.await_args.kwargs["html_body"]
        assert "tab=open-shifts" not in body
        assert "coordinator" in body

    @pytest.mark.asyncio
    async def test_a_request_with_no_date_has_nothing_to_ask_for(self):
        with pytest.raises(ValueError, match="Confirm a date"):
            await send_volunteer_call(
                _seq_db([]),
                _request_row(),
                _org(),
                actor=SimpleNamespace(id=USER_ID),
            )

    @pytest.mark.asyncio
    async def test_a_department_can_turn_the_call_off(self):
        org = _org({"email_triggers": {"volunteer_call": {"enabled": False}}})
        event_request = _request_row(
            status=EventRequestStatus.SCHEDULED,
            event_date=datetime.now(timezone.utc) + timedelta(days=14),
        )
        with pytest.raises(ValueError, match="turned off"):
            await send_volunteer_call(
                _seq_db([]), event_request, org, actor=SimpleNamespace(id=USER_ID)
            )

    @pytest.mark.asyncio
    async def test_an_empty_roster_is_reported_not_silently_successful(self):
        org = _org()
        event_request = _request_row(
            status=EventRequestStatus.SCHEDULED,
            event_date=datetime.now(timezone.utc) + timedelta(days=14),
        )
        with pytest.raises(ValueError, match="No members"):
            await send_volunteer_call(
                _seq_db([_scalars_result([])]),
                event_request,
                org,
                actor=SimpleNamespace(id=USER_ID),
            )


class TestOutreachShiftIsNotDutyCoverage:
    """A signup sheet must not be captured by a standing duty claim.

    A standing claim with no apparatus means "whichever shift runs in that
    window" — which, without this guard, includes a Saturday fire safety demo.
    It would both commit a member to an event they never chose and spend one
    of the sheet's counted seats doing it.
    """

    def test_standing_claims_skip_an_outreach_sheet(self):
        from app.models.training import ShiftStatus
        from app.services.standing_shift_service import StandingShiftService

        service = StandingShiftService(AsyncMock())
        sheet = SimpleNamespace(
            status=ShiftStatus.SCHEDULED,
            is_finalized=False,
            is_outreach=True,
            apparatus_id=None,
        )

        assert service._matches(sheet, "day", None, timezone.utc) is False

    @pytest.mark.asyncio
    async def test_the_sheet_is_created_as_an_open_outreach_shift(self):
        org = _org()
        event_request = _request_row(
            status=EventRequestStatus.SCHEDULED,
            event_date=datetime(2026, 9, 12, 14, 0, tzinfo=timezone.utc),
        )
        scheduling = MagicMock()
        scheduling.create_shift = AsyncMock(
            return_value=(SimpleNamespace(id="shift-9"), None)
        )
        db = AsyncMock()
        db.add = MagicMock()

        with patch(
            "app.services.scheduling_service.SchedulingService",
            MagicMock(return_value=scheduling),
        ):
            shift, error = await open_staffing_shift(
                db,
                event_request,
                org,
                [{"role": "tour_guide", "count": 2}, {"role": "educator", "count": 1}],
                actor_id=USER_ID,
            )

        assert error is None
        assert shift.id == "shift-9"
        shift_data = scheduling.create_shift.await_args.args[1]
        assert shift_data["is_outreach"] is True
        assert shift_data["open_to_all_members"] is True
        # Three people needed, three plain seats. The jobs are on the request.
        assert (
            shift_data["positions"] == [{"position": "volunteer", "required": True}] * 3
        )
        assert shift_data["min_staffing"] == 3
        # 14:00 UTC is 10am in America/New_York — the same calendar day. The
        # date is taken in the department's timezone so an evening event does
        # not land on the following day for a negative-offset department.
        assert shift_data["shift_date"] == date(2026, 9, 12)
        assert event_request.staffing_shift_id == "shift-9"
        assert event_request.staffing_roles == [
            {"role": "tour_guide", "count": 2, "essential": True},
            {"role": "educator", "count": 1, "essential": True},
        ]

    @pytest.mark.asyncio
    async def test_the_shift_notes_name_the_roles(self):
        """A member reading the shift on the calendar sees what the job is."""
        org = _org()
        event_request = _request_row(
            status=EventRequestStatus.SCHEDULED,
            event_date=datetime(2026, 9, 12, 14, 0, tzinfo=timezone.utc),
        )
        scheduling = MagicMock()
        scheduling.create_shift = AsyncMock(
            return_value=(SimpleNamespace(id="shift-9"), None)
        )
        db = AsyncMock()
        db.add = MagicMock()

        with patch(
            "app.services.scheduling_service.SchedulingService",
            MagicMock(return_value=scheduling),
        ):
            await open_staffing_shift(
                db,
                event_request,
                org,
                [{"role": "tour_guide", "count": 2}],
                actor_id=USER_ID,
            )

        notes = scheduling.create_shift.await_args.args[1]["notes"]
        assert "2 x Tour Guide" in notes

    @pytest.mark.asyncio
    async def test_an_evening_event_keeps_the_departments_calendar_date(self):
        org = _org()
        event_request = _request_row(
            status=EventRequestStatus.SCHEDULED,
            # 01:00 UTC on the 13th is 9pm on the 12th in America/New_York.
            event_date=datetime(2026, 9, 13, 1, 0, tzinfo=timezone.utc),
        )
        scheduling = MagicMock()
        scheduling.create_shift = AsyncMock(
            return_value=(SimpleNamespace(id="shift-9"), None)
        )
        db = AsyncMock()
        db.add = MagicMock()

        with patch(
            "app.services.scheduling_service.SchedulingService",
            MagicMock(return_value=scheduling),
        ):
            await open_staffing_shift(
                db,
                event_request,
                org,
                [{"role": "educator", "count": 1}],
                actor_id=USER_ID,
            )

        assert scheduling.create_shift.await_args.args[1]["shift_date"] == date(
            2026, 9, 12
        )

    @pytest.mark.asyncio
    async def test_a_request_with_no_date_cannot_open_a_sheet(self):
        shift, error = await open_staffing_shift(
            AsyncMock(),
            _request_row(),
            _org(),
            [{"role": "educator", "count": 1}],
            USER_ID,
        )
        assert shift is None
        assert error is not None


# ============================================
# Outreach roles — a vocabulary for people who are not riding a truck
# ============================================


class TestOutreachRoles:
    """The seats at a school visit are jobs, not crew positions.

    "Firefighter / Driver / Officer" describes who is riding which seat on an
    apparatus. It tells a member nothing about a station tour, and asking them
    to sign up as "Driver" for a classroom talk is how a sheet stays empty.
    """

    def test_the_default_vocabulary_is_outreach_work(self):
        roles = {r["value"] for r in EVENT_SETTINGS_DEFAULTS["outreach_roles"]}
        assert {"tour_guide", "educator", "facilitator"} <= roles
        # And explicitly not the crew positions.
        assert not roles & {"firefighter", "driver", "officer", "captain"}

    def test_a_department_can_replace_the_vocabulary(self):
        """Departments run different programmes; a fixed list cannot hold them."""
        org = _org()
        org.settings["events"]["outreach_roles"] = [
            {"value": "smoke_trailer_operator", "label": "Smoke Trailer Operator"}
        ]
        assert outreach_role_label(org, "smoke_trailer_operator") == (
            "Smoke Trailer Operator"
        )

    def test_a_role_dropped_from_settings_still_renders(self):
        """Somebody already signed up as it — showing the raw value is worse."""
        assert outreach_role_label(_org(), "puppet_show") == "Puppet Show"

    def test_a_role_the_department_has_not_configured_is_refused(self):
        """A seat nobody can select never fills, and silently dropping it
        would understate what the day needs."""
        with pytest.raises(ValueError, match="Unknown outreach role"):
            validate_staffing_roles(_org(), [{"role": "puppeteer", "count": 1}])

    def test_an_empty_sheet_is_refused(self):
        with pytest.raises(ValueError, match="at least one role"):
            validate_staffing_roles(_org(), [])

    def test_repeated_roles_are_summed_into_the_seats_meant(self):
        roles = validate_staffing_roles(
            _org(),
            [
                {"role": "tour_guide", "count": 2},
                {"role": "tour_guide", "count": 1},
            ],
        )
        assert roles == [{"role": "tour_guide", "count": 3, "essential": True}]

    def test_a_role_marked_optional_keeps_the_mark(self):
        roles = validate_staffing_roles(
            _org(),
            [
                {"role": "tour_guide", "count": 2},
                {"role": "educator", "count": 1, "essential": False},
            ],
        )
        assert roles == [
            {"role": "tour_guide", "count": 2, "essential": True},
            {"role": "educator", "count": 1, "essential": False},
        ]

    def test_a_repeat_marked_essential_makes_the_role_essential(self):
        # Merging must not leave a seat somebody said was needed unwatched.
        roles = validate_staffing_roles(
            _org(),
            [
                {"role": "tour_guide", "count": 1, "essential": False},
                {"role": "tour_guide", "count": 1},
            ],
        )
        assert roles == [{"role": "tour_guide", "count": 2, "essential": True}]

    @pytest.mark.parametrize(
        ("entry", "stored"),
        [
            ({"required": 2}, {"essential": True, "required": 2}),
            # All of them, or more than there are, is what leaving it out says.
            ({"required": 3}, {"essential": True}),
            ({"required": 9}, {"essential": True}),
            ({"required": None}, {"essential": True}),
            ({"required": 0}, {"essential": True}),
            ({"required": True}, {"essential": True}),
            ({"required": 2, "essential": False}, {"essential": False}),
        ],
    )
    def test_part_of_a_role_can_be_required(self, entry, stored):
        roles = validate_staffing_roles(
            _org(), [{"role": "tour_guide", "count": 3, **entry}]
        )
        assert roles == [{"role": "tour_guide", "count": 3, **stored}]

    def test_merged_repeats_keep_a_part_only_when_each_gave_one(self):
        part = {"role": "tour_guide", "count": 3, "required": 2}
        whole = {"role": "tour_guide", "count": 1}

        def merged(*entries):
            return validate_staffing_roles(_org(), list(entries))

        assert merged(part, part) == [
            {"role": "tour_guide", "count": 6, "essential": True, "required": 4}
        ]
        everyone = [{"role": "tour_guide", "count": 4, "essential": True}]
        assert merged(part, whole) == everyone
        assert merged(whole, part) == everyone

    def test_needs_render_for_a_human(self):
        assert describe_roles(
            _org(),
            [{"role": "tour_guide", "count": 2}, {"role": "educator", "count": 1}],
        ) == ("2 x Tour Guide, 1 x Educator")


class TestOutreachSignupRole:
    """Signing up for an outreach sheet means choosing a job."""

    @staticmethod
    def _db(event_request, org, taken=0, waiting=None):
        db = AsyncMock()
        # The owner row, the department, then whether anyone waits for the
        # role (2026-12-12): the id of a waiting-list row, or None.
        db.scalar = AsyncMock(side_effect=[event_request, org, waiting])
        db.execute = AsyncMock(return_value=SimpleNamespace(scalar=lambda: taken))
        return db

    @pytest.mark.asyncio
    async def test_a_member_must_say_what_they_will_do(self):
        request = _request_row(staffing_roles=[{"role": "tour_guide", "count": 2}])
        db = self._db(request, _org())

        with pytest.raises(ValueError, match="Choose what you would like to do"):
            await resolve_outreach_signup_role(
                db, SimpleNamespace(id="shift-9"), None, ORG_ID
            )

    @pytest.mark.asyncio
    async def test_a_role_the_event_does_not_need_is_refused(self):
        """Taking a seat as something nobody asked for leaves a real role open."""
        request = _request_row(staffing_roles=[{"role": "tour_guide", "count": 2}])
        db = self._db(request, _org())

        with pytest.raises(ValueError, match="not one of the roles"):
            await resolve_outreach_signup_role(
                db, SimpleNamespace(id="shift-9"), "educator", ORG_ID
            )

    @pytest.mark.asyncio
    async def test_a_full_role_is_refused_even_with_seats_left_elsewhere(self):
        request = _request_row(
            staffing_roles=[
                {"role": "tour_guide", "count": 1},
                {"role": "educator", "count": 3},
            ]
        )
        db = self._db(request, _org(), taken=1)

        with pytest.raises(ValueError, match="last Tour Guide seat"):
            await resolve_outreach_signup_role(
                db, SimpleNamespace(id="shift-9"), "tour_guide", ORG_ID
            )

    @pytest.mark.asyncio
    async def test_an_open_role_is_accepted(self):
        request = _request_row(staffing_roles=[{"role": "tour_guide", "count": 2}])
        db = self._db(request, _org(), taken=1)

        assert (
            await resolve_outreach_signup_role(
                db, SimpleNamespace(id="shift-9"), "tour_guide", ORG_ID
            )
            == "tour_guide"
        )

    @pytest.mark.asyncio
    async def test_an_open_seat_members_wait_for_goes_to_the_line(self):
        """A freed seat is on the board a moment before the line is seated."""
        request = _request_row(staffing_roles=[{"role": "tour_guide", "count": 2}])

        with pytest.raises(ValueError, match="goes to the first in line"):
            await resolve_outreach_signup_role(
                self._db(request, _org(), taken=1, waiting="entry-1"),
                SimpleNamespace(id="shift-9"),
                "tour_guide",
                ORG_ID,
            )

        # The line seating its own member, or an officer assigning by hand.
        assert (
            await resolve_outreach_signup_role(
                self._db(request, _org(), taken=1, waiting="entry-1"),
                SimpleNamespace(id="shift-9"),
                "tour_guide",
                ORG_ID,
                ahead_of_waitlist=True,
            )
            == "tour_guide"
        )

    @pytest.mark.asyncio
    async def test_a_sheet_with_no_roles_falls_back_to_plain_seats(self):
        """A sheet opened before roles existed still has to be signable.

        Its seats are ordinary volunteer seats and the generic capacity check
        already covers them, so no role is demanded.
        """
        db = self._db(_request_row(staffing_roles=None), _org())

        assert (
            await resolve_outreach_signup_role(
                db, SimpleNamespace(id="shift-9"), None, ORG_ID
            )
            == ""
        )


# ============================================
# Codex review findings (2026-08-24)
# ============================================


class TestTriggerDefaultsReachExistingDepartments:
    """A stored trigger map must not hide triggers added after it was saved.

    `{**defaults, **stored}` replaces the whole nested map, so a department
    that configured its email triggers before `on_assigned` existed would read
    back exactly what it stored — and every trigger added later would look
    disabled forever, with its sender doing nothing.
    """

    def test_a_legacy_trigger_map_still_gains_new_triggers(self):
        org = _org(
            {
                "email_triggers": {
                    "on_submitted": {"enabled": True, "notify_requester": True},
                }
            }
        )
        triggers = get_pipeline_settings(org)["email_triggers"]

        assert triggers["on_assigned"]["notify_assignee"] is True
        assert triggers["volunteer_call"]["enabled"] is True

    def test_a_legacy_entry_gains_newly_required_keys(self):
        """An existing days_before_event predates notify_requester.

        Without it the reminder task runs, ledgers the send and delivers
        nothing at all.
        """
        org = _org({"email_triggers": {"days_before_event": {"enabled": True}}})
        entry = get_pipeline_settings(org)["email_triggers"]["days_before_event"]

        assert entry["notify_requester"] is True
        assert entry["enabled"] is True

    def test_a_stored_value_still_wins_over_the_default(self):
        org = _org({"email_triggers": {"on_scheduled": {"enabled": False}}})
        triggers = get_pipeline_settings(org)["email_triggers"]

        assert triggers["on_scheduled"]["enabled"] is False

    def test_a_pruned_task_list_is_not_resurrected(self):
        """tasks is a list the department orders and prunes — replace, not merge."""
        org = _org({"tasks": [{"id": "review_request", "label": "Review"}]})

        assert get_pipeline_settings(org)["tasks"] == [
            {"id": "review_request", "label": "Review"}
        ]


class TestNotificationReportsDelivery:
    """The scheduled reminder needs to tell a real send from a failed one."""

    @staticmethod
    def _db():
        """A db in which the department attached no template to the trigger."""
        db = AsyncMock()
        db.scalar.return_value = None
        return db

    @pytest.mark.asyncio
    async def test_a_disabled_trigger_counts_as_done(self):
        """Nothing to send is a completed decision, not a failure to retry."""
        org = _org({"email_triggers": {"days_before_event": {"enabled": False}}})

        assert (
            await send_request_notification(
                AsyncMock(), _request_row(), "days_before_event", org
            )
            is True
        )

    @pytest.mark.asyncio
    async def test_a_raising_send_reports_failure(self):
        """A transient SMTP failure must not be ledgered as delivered."""
        org = _org()
        exploding = MagicMock()
        exploding.send_email = AsyncMock(side_effect=RuntimeError("smtp down"))
        exploding._render_unless_switched_off = AsyncMock(return_value=("s", "h", "t"))

        with patch(
            "app.services.email_service.EmailService",
            MagicMock(return_value=exploding),
        ):
            delivered = await send_request_notification(
                self._db(),
                _request_row(event_date=datetime.now(timezone.utc)),
                "on_scheduled",
                org,
            )

        assert delivered is False

    @pytest.mark.asyncio
    async def test_a_switched_off_status_template_sends_nothing(self):
        """The department switched Event Request Status off: the requester
        is not emailed, and that is a completed decision, not a failure."""
        org = _org()
        service = MagicMock()
        service.send_email = AsyncMock(return_value=(1, 0))
        service._render_unless_switched_off = AsyncMock(return_value=None)

        with patch(
            "app.services.email_service.EmailService",
            MagicMock(return_value=service),
        ):
            delivered = await send_request_notification(
                self._db(),
                _request_row(event_date=datetime.now(timezone.utc)),
                "on_scheduled",
                org,
            )

        assert delivered is True
        service.send_email.assert_not_awaited()


class TestReminderTemplateRendering:
    """A template attached to an offset is sent as itself."""

    def test_the_templates_own_subject_and_body_are_used(self):
        template = SimpleNamespace(
            subject="Reminder for {{contact_name}}",
            body_html="<p>See you on {{event_date}}, {{contact_name}}.</p>",
            body_text="plain",
        )
        request = _request_row(
            contact_name="Dana Reyes",
            event_date=datetime(2026, 9, 12, 14, 0, tzinfo=timezone.utc),
        )

        subject, body, text = render_request_template(template, request, _org())

        assert subject == "Reminder for Dana Reyes"
        assert "Dana Reyes" in body
        assert "September 12, 2026" in body
        assert text == "plain"

    def test_requester_supplied_text_is_escaped_inside_a_whole_page(self):
        # A whole page is reduced to its message and wrapped like any other.
        template = SimpleNamespace(
            subject="Hi",
            body_html=(
                "<html><body>{{organization_logo_img}}"
                "<p>{{contact_name}}</p></body></html>"
            ),
            body_text=None,
        )
        request = _request_row(contact_name="<script>x</script>")

        with patch(
            "app.services.email_service.build_email_logo_img",
            MagicMock(return_value='<img src="https://cdn.example.org/l.png">'),
        ):
            _subject, body, _text = render_request_template(template, request, _org())

        assert '<img src="https://cdn.example.org/l.png">' not in body
        assert "<script>x</script>" not in body
        assert "&lt;script&gt;" in body


class TestRequestTemplateFeedbackPlaceholders:
    """A department's own template can carry the feedback survey link."""

    URL = "https://logbook.example.org/event-request/status/tok?a=1&b=2"

    @staticmethod
    def _template():
        return SimpleNamespace(
            subject="Thanks, {{contact_name}}",
            body_html="<p>Thank you.</p>{{feedback_link}}<p>{{feedback_url}}</p>",
            body_text="Thank you, {{contact_name}}.\n{{feedback_link}}",
        )

    def test_both_fill_when_the_caller_offers_the_link(self):
        _subject, body, text = render_request_template(
            self._template(), _request_row(), _org(), feedback_url=self.URL
        )

        escaped = "https://logbook.example.org/event-request/status/tok?a=1&amp;b=2"
        assert f'<a href="{escaped}">share your feedback</a>' in body
        assert f"<p>{escaped}</p>" in body
        assert f"How did it go? Share your feedback: {self.URL}" in text
        assert "{{" not in body
        assert "{{" not in text

    def test_both_vanish_where_feedback_is_not_offered(self):
        _subject, body, text = render_request_template(
            self._template(), _request_row(), _org()
        )

        assert "share your feedback" not in body
        assert "<p></p>" in body
        assert "{{" not in body
        assert text == "Thank you, Dana Reyes.\n"

    def test_the_plain_text_body_is_filled_like_the_html_one(self):
        # It was returned untouched, so a department's text part reached the
        # requester with "{{contact_name}}" printed in it.
        template = SimpleNamespace(
            subject="Hi",
            body_html="<p>{{contact_name}}</p>",
            body_text="Hello {{contact_name}} of {{organization_name}}",
        )

        _subject, _body, text = render_request_template(
            template, _request_row(), _org()
        )

        assert text == "Hello Dana Reyes of Maple Street Elementary"


class TestRequestTemplatesUseTheShell:
    """A department's message is wrapped in the same design as every notice."""

    @staticmethod
    def _render(body_html, contact_name="Dana Reyes"):
        template = SimpleNamespace(
            subject="Directions for {{contact_name}}",
            body_html=body_html,
            body_text="plain",
        )
        with patch(
            "app.services.email_service.build_email_logo_img",
            MagicMock(return_value='<img src="https://cdn.example.org/l.png">'),
        ):
            return render_request_template(
                template, _request_row(contact_name=contact_name), _org()
            )

    def test_a_fragment_is_wrapped_with_the_subject_as_its_title(self):
        subject, body, text = self._render("<p>Hi {{contact_name}}</p>")
        assert subject == "Directions for Dana Reyes"
        assert body.lstrip().startswith("<!DOCTYPE html>")
        assert 'class="tab"' in body
        assert ">Request update</td>" in body
        assert "<h1>Directions for Dana Reyes</h1>" in body
        assert "<p>Hi Dana Reyes</p>" in body
        assert "{{" not in body.split("<body", 1)[1]
        assert text == "plain"

    def test_the_logo_is_not_printed_twice(self):
        # Bodies written before the shell put the logo at the top themselves;
        # the masthead carries it now.
        _subject, body, _text = self._render(
            "{{organization_logo_img}}<p>Hi {{contact_name}}</p>"
        )
        assert '<img src="https://cdn.example.org/l.png">' not in body
        assert "{{organization_logo_img}}" not in body

    def test_the_title_is_escaped(self):
        _subject, body, _text = self._render("<p>x</p>", contact_name="<b>Dana</b>")
        assert "<h1>Directions for &lt;b&gt;Dana&lt;/b&gt;</h1>" in body

    def test_a_whole_page_is_reduced_to_its_message_and_wrapped(self):
        document = (
            "<!DOCTYPE html><html><head><title>t</title>"
            "<style>p { color: red; }</style></head>"
            '<body style="margin:0"><p>Hi {{contact_name}}</p></body></html>'
        )
        _subject, body, _text = self._render(document)
        assert 'class="tab"' in body
        assert "<p>Hi Dana Reyes</p>" in body
        # The page's own stylesheet and document are gone; only the house
        # document and its two stylesheets remain.
        assert "color: red" not in body
        assert body.count("<html") == 1
        assert body.count("<body") == 1


class TestStaffingLifecycle:
    """A called-off request must not leave its signup sheet standing."""

    @pytest.mark.asyncio
    async def test_cancelling_a_request_cancels_its_sheet(self):
        request = _request_row(staffing_shift_id="shift-9")
        scheduling = MagicMock()
        scheduling.cancel_shift = AsyncMock(return_value=(SimpleNamespace(), None))
        db = AsyncMock()
        db.add = MagicMock()

        with patch(
            "app.services.scheduling_service.SchedulingService",
            MagicMock(return_value=scheduling),
        ):
            await sync_staffing_shift_cancelled(db, request, USER_ID, "called off")

        assert scheduling.cancel_shift.await_args.args[0] == "shift-9"
        assert "staffing_cancelled" in {c.args[0].action for c in db.add.call_args_list}

    @pytest.mark.asyncio
    async def test_a_request_with_no_sheet_is_a_no_op(self):
        db = AsyncMock()
        db.add = MagicMock()
        await sync_staffing_shift_cancelled(db, _request_row(), USER_ID)
        db.add.assert_not_called()

    @pytest.mark.asyncio
    async def test_a_scheduling_failure_never_raises_into_the_caller(self):
        """The request is already cancelled; a stale shift beats a 500."""
        request = _request_row(staffing_shift_id="shift-9")
        scheduling = MagicMock()
        scheduling.cancel_shift = AsyncMock(side_effect=RuntimeError("boom"))
        db = AsyncMock()
        db.add = MagicMock()

        with patch(
            "app.services.scheduling_service.SchedulingService",
            MagicMock(return_value=scheduling),
        ):
            await sync_staffing_shift_cancelled(db, request, USER_ID)

        db.add.assert_not_called()

    @pytest.mark.asyncio
    async def test_a_new_date_moves_the_sheet_and_keeps_the_crew(self):
        from app.models.training import ShiftStatus

        request = _request_row(
            staffing_shift_id="shift-9",
            event_date=datetime(2026, 10, 3, 14, 0, tzinfo=timezone.utc),
        )
        shift = SimpleNamespace(
            id="shift-9",
            status=ShiftStatus.SCHEDULED,
            is_finalized=False,
            shift_date=date(2026, 9, 12),
            start_time=datetime(2026, 9, 12, 14, 0, tzinfo=timezone.utc),
            end_time=datetime(2026, 9, 12, 16, 0, tzinfo=timezone.utc),
        )
        db = AsyncMock()
        db.add = MagicMock()
        db.scalar = AsyncMock(return_value=shift)

        await sync_staffing_shift_date(db, request, _org(), USER_ID)

        assert shift.start_time == request.event_date
        assert shift.shift_date == date(2026, 10, 3)

    @pytest.mark.asyncio
    async def test_a_moved_sheet_is_noted_for_its_waiting_list(self):
        """The line is tried after the request's commit (2026-12-12): the
        move is remembered on the session, with the date the sheet left."""
        from app.models.training import ShiftStatus
        from app.services.event_request_service import _MOVED_SHEETS_KEY

        request = _request_row(
            staffing_shift_id="shift-9",
            event_date=datetime(2026, 10, 3, 14, 0, tzinfo=timezone.utc),
        )
        shift = SimpleNamespace(
            id="shift-9",
            organization_id="org-1",
            status=ShiftStatus.SCHEDULED,
            is_finalized=False,
            shift_date=date(2026, 9, 12),
            start_time=datetime(2026, 9, 12, 14, 0, tzinfo=timezone.utc),
            end_time=datetime(2026, 9, 12, 16, 0, tzinfo=timezone.utc),
        )
        db = AsyncMock()
        db.add = MagicMock()
        db.info = {}
        db.scalar = AsyncMock(return_value=shift)

        await sync_staffing_shift_date(db, request, _org(), USER_ID)

        assert db.info[_MOVED_SHEETS_KEY] == [
            ("shift-9", "org-1", date(2026, 9, 12), date(2026, 10, 3))
        ]
        # A second sync finds the sheet where it belongs and notes nothing.
        await sync_staffing_shift_date(db, request, _org(), USER_ID)
        assert len(db.info[_MOVED_SHEETS_KEY]) == 1

    @pytest.mark.asyncio
    async def test_a_sheets_time_is_its_calendar_events_once_it_has_one(self):
        """A request's calendar entry can be edited on its own, leaving the
        request's date behind. The entry is what a seat is an RSVP to, so it
        is the time a sheet is held to and may be brought back onto."""
        from app.services.event_request_service import sheet_owner_times

        entry = SimpleNamespace(
            start_datetime=datetime(2026, 10, 7, 14, 0),
            end_datetime=datetime(2026, 10, 7, 17, 0),
        )
        request = _request_row(
            staffing_shift_id="shift-9",
            event_id="event-3",
            event_date=datetime(2026, 10, 6, 14, 0, tzinfo=timezone.utc),
        )
        db = AsyncMock()
        db.scalar = AsyncMock(side_effect=[request, entry])

        assert await sheet_owner_times(db, "shift-9", ORG_ID) == (
            "event",
            datetime(2026, 10, 7, 14, 0, tzinfo=timezone.utc),
            datetime(2026, 10, 7, 17, 0, tzinfo=timezone.utc),
        )

    @pytest.mark.asyncio
    async def test_a_request_not_on_the_calendar_gives_its_own_time(self):
        from app.services.event_request_service import sheet_owner_times

        request = _request_row(
            staffing_shift_id="shift-9",
            event_id=None,
            event_date=datetime(2026, 10, 6, 14, 0, tzinfo=timezone.utc),
        )
        db = AsyncMock()
        db.scalar = AsyncMock(side_effect=[request])

        assert await sheet_owner_times(db, "shift-9", ORG_ID) == (
            "event request",
            datetime(2026, 10, 6, 14, 0, tzinfo=timezone.utc),
            datetime(2026, 10, 6, 16, 0, tzinfo=timezone.utc),
        )

    @pytest.mark.asyncio
    async def test_a_finalized_sheet_is_left_alone(self):
        """Its data is locked for hours and training credit."""
        from app.models.training import ShiftStatus

        request = _request_row(
            staffing_shift_id="shift-9",
            event_date=datetime(2026, 10, 3, 14, 0, tzinfo=timezone.utc),
        )
        shift = SimpleNamespace(
            id="shift-9",
            status=ShiftStatus.SCHEDULED,
            is_finalized=True,
            shift_date=date(2026, 9, 12),
            start_time=datetime(2026, 9, 12, 14, 0, tzinfo=timezone.utc),
            end_time=None,
        )
        db = AsyncMock()
        db.add = MagicMock()
        db.scalar = AsyncMock(return_value=shift)

        await sync_staffing_shift_date(db, request, _org(), USER_ID)

        assert shift.shift_date == date(2026, 9, 12)


class TestReminderOffsetsAreNotRetiredEarly:
    """A reminder that is not due yet must survive an earlier one being sent.

    With the shipped offsets [7, 1], a healthy run at seven days used to record
    the one-day reminder as superseded in the same breath, so the configured
    one-day message could never be sent when it later came due. Suppression is
    for a catch-up run — offsets that are ALSO already due — not for every
    closer offset whenever an earlier one goes out on time.
    """

    @staticmethod
    def _supersedable(offsets, sent_offset, event_date, now):
        """The rule the task applies, isolated from its I/O."""
        return sorted(
            closer
            for closer in offsets
            if closer < sent_offset and event_date - timedelta(days=closer) <= now
        )

    def test_a_healthy_seven_day_run_leaves_the_one_day_reminder_alive(self):
        now = datetime(2026, 9, 5, 7, 0, tzinfo=timezone.utc)
        event_date = now + timedelta(days=7)

        assert self._supersedable({7, 1}, 7, event_date, now) == []

    def test_a_catch_up_run_still_collapses_the_offsets_already_due(self):
        # The task has been down; the event is tomorrow, so 7 and 1 are both
        # due and the requester must get one email, not two.
        now = datetime(2026, 9, 11, 7, 0, tzinfo=timezone.utc)
        event_date = now + timedelta(days=1)

        assert self._supersedable({7, 3, 1}, 7, event_date, now) == [1, 3]

    def test_only_the_offsets_actually_due_are_collapsed(self):
        now = datetime(2026, 9, 9, 7, 0, tzinfo=timezone.utc)
        event_date = now + timedelta(days=3)

        assert self._supersedable({7, 3, 1}, 7, event_date, now) == [3]
