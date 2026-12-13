"""A repeat of a public submission is answered, not stored again (EV2-64).

The public form page and the JSON outreach-request endpoint each carry a
random ``submission_key``. These drive both against real rows: the same key
twice stores one row, runs one integration / sends one notice, and spends one
slot of the daily allowance; two copies racing past the lookup are settled by
the unique constraint, and the loser answers with the winner's row.
"""

import hashlib
import json
import uuid
from datetime import date
from unittest.mock import AsyncMock, patch

import pytest
from fastapi import HTTPException
from pydantic import ValidationError
from sqlalchemy import func, select, text
from starlette.requests import Request

from app.api.public.forms import submit_public_form
from app.api.v1.endpoints import event_requests as event_requests_endpoint
from app.api.v1.endpoints.event_requests import submit_public_event_request
from app.models.event_request import EventRequest
from app.models.forms import (
    FieldType,
    Form,
    FormField,
    FormStatus,
    FormSubmission,
    IntegrationType,
)
from app.schemas.event_request import EventRequestCreate
from app.schemas.forms import PublicFormSubmissionCreate
from app.services.forms_service import FormsService

KEY = "3f9c2a7b5d1e4f6081a2b3c4d5e6f708"
OTHER_KEY = "0a1b2c3d4e5f60718293a4b5c6d7e8f9"
KEY_DIGEST = hashlib.sha256(KEY.encode()).hexdigest()


def _uid() -> str:
    return str(uuid.uuid4())


def _request() -> Request:
    return Request(
        {
            "type": "http",
            "method": "POST",
            "path": "/api/public/v1/forms/x/submit",
            "headers": [(b"user-agent", b"pytest")],
            "client": ("203.0.113.9", 50000),
        }
    )


async def _org(db, settings=None) -> str:
    org_id = _uid()
    await db.execute(
        text(
            "INSERT INTO organizations "
            "(id, name, organization_type, slug, timezone, settings) "
            "VALUES (:id, 'Dept', 'fire_department', :slug, 'UTC', :settings)"
        ),
        {
            "id": org_id,
            "slug": f"s-{org_id[:8]}",
            "settings": json.dumps(settings or {}),
        },
    )
    return org_id


@pytest.mark.unit
class TestTheKeyShape:
    def test_a_short_key_is_refused(self):
        with pytest.raises(ValidationError):
            PublicFormSubmissionCreate(data={}, submission_key="abc")

    def test_a_key_with_other_characters_is_refused(self):
        with pytest.raises(ValidationError):
            EventRequestCreate(
                contact_name="Dana Reyes",
                contact_email="dana@example.org",
                outreach_type="station_tour",
                description="A tour for a scout troop of twelve.",
                submission_key="key with spaces in it!",
            )

    def test_the_form_pages_key_is_accepted(self):
        assert (
            PublicFormSubmissionCreate(data={}, submission_key=KEY).submission_key
            == KEY
        )


# ---------------------------------------------------------------------------
# Public forms
# ---------------------------------------------------------------------------


async def _open_form(db, org_id: str) -> Form:
    form = Form(
        id=_uid(),
        organization_id=org_id,
        name="Open House Sign-up",
        status=FormStatus.PUBLISHED,
        is_public=True,
        require_authentication=False,
        allow_multiple_submissions=True,
    )
    db.add(form)
    db.add(
        FormField(
            id=_uid(),
            form_id=form.id,
            label="Name",
            field_type=FieldType.TEXT,
            required=True,
            sort_order=0,
        )
    )
    await db.flush()
    loaded = await FormsService(db).get_form_by_slug(form.public_slug)
    assert loaded is not None
    return loaded


async def _submit_form(db, form: Form, key=None, name="Pat Visitor"):
    return await submit_public_form(
        slug=form.public_slug,
        submission=PublicFormSubmissionCreate(
            data={str(form.fields[0].id): name},
            submitter_name=name,
            submission_key=key,
        ),
        request=_request(),
        db=db,
        current_user=None,
    )


async def _form_rows(db, form: Form) -> int:
    return (
        await db.execute(
            select(func.count())
            .select_from(FormSubmission)
            .where(FormSubmission.form_id == form.id)
        )
    ).scalar_one()


@pytest.fixture
def form_cap():
    cap = AsyncMock(return_value=False)
    with patch("app.services.forms_service.daily_cap_exceeded", cap):
        yield cap


@pytest.mark.integration
class TestPublicFormRepeats:
    async def test_the_same_key_twice_stores_and_processes_one_response(
        self, db_session, form_cap
    ):
        form = await _open_form(db_session, await _org(db_session))

        with patch.object(
            FormsService, "_process_integrations", AsyncMock()
        ) as integrations:
            first = await _submit_form(db_session, form, KEY)
            second = await _submit_form(db_session, form, KEY)

        assert second.id == first.id
        assert second.submitted_at == first.submitted_at
        assert await _form_rows(db_session, form) == 1
        assert integrations.await_count == 1
        assert form_cap.await_count == 1

    async def test_two_keys_are_two_responses(self, db_session, form_cap):
        form = await _open_form(db_session, await _org(db_session))

        first = await _submit_form(db_session, form, KEY)
        second = await _submit_form(db_session, form, OTHER_KEY, "Sam Roe")

        assert second.id != first.id
        assert await _form_rows(db_session, form) == 2

    async def test_without_a_key_every_submission_is_stored(self, db_session, form_cap):
        form = await _open_form(db_session, await _org(db_session))

        await _submit_form(db_session, form)
        await _submit_form(db_session, form)

        assert await _form_rows(db_session, form) == 2

    async def test_a_key_is_per_form(self, db_session, form_cap):
        org_id = await _org(db_session)
        form_a = await _open_form(db_session, org_id)
        form_b = await _open_form(db_session, org_id)

        await _submit_form(db_session, form_a, KEY)
        await _submit_form(db_session, form_b, KEY)

        assert await _form_rows(db_session, form_a) == 1
        assert await _form_rows(db_session, form_b) == 1

    async def test_a_copy_racing_past_the_lookup_answers_with_the_first(
        self, db_session, form_cap
    ):
        form = await _open_form(db_session, await _org(db_session))
        first = await _submit_form(db_session, form, KEY)

        real_lookup = FormsService._submission_by_key
        calls = []

        async def lookup_misses_once(self, *args, **kwargs):
            calls.append(args)
            if len(calls) == 1:
                return None
            return await real_lookup(self, *args, **kwargs)

        with patch.object(FormsService, "_submission_by_key", lookup_misses_once):
            second = await _submit_form(db_session, form, KEY)

        assert second.id == first.id
        assert len(calls) == 2
        assert await _form_rows(db_session, form) == 1

    async def test_a_repeat_finishes_an_integration_that_never_completed(
        self, db_session, form_cap
    ):
        # The submission is committed before its integration runs. If that
        # run fails (a deadlock on its commit), the visitor is told so and
        # retries; the retry must file the request, not just report the
        # stored submission as a success.
        form = await _open_form(db_session, await _org(db_session))
        form.integration_type = IntegrationType.EVENT_REQUEST
        await db_session.flush()

        form_id, slug, field_id = form.id, form.public_slug, str(form.fields[0].id)

        async def submit():
            return await submit_public_form(
                slug=slug,
                submission=PublicFormSubmissionCreate(
                    data={field_id: "Pat Visitor"}, submission_key=KEY
                ),
                request=_request(),
                db=db_session,
                current_user=None,
            )

        integrations = AsyncMock(side_effect=[RuntimeError("deadlock"), None])
        with patch.object(FormsService, "_process_integrations", integrations):
            with pytest.raises(HTTPException):
                await submit()
            second = await submit()

        rows = (
            await db_session.execute(
                select(func.count())
                .select_from(FormSubmission)
                .where(FormSubmission.form_id == form_id)
            )
        ).scalar_one()
        assert rows == 1
        assert integrations.await_count == 2
        retried = integrations.await_args_list[1]
        assert str(retried.args[0].id) == str(second.id)
        assert retried.kwargs["reprocessing"] is True
        # An anonymous repeat keeps the public gates: the first attempt may
        # have died before reaching them, and closed intake must stay closed.
        assert retried.kwargs["is_public"] is True

    async def test_the_first_attempt_skips_integrations_a_repeat_finished(
        self, db_session, form_cap
    ):
        # The submission is committed before the first attempt runs its
        # integrations, so a repeat can find it and finish them first. The
        # first attempt must then see that and not file a second request.
        form = await _open_form(db_session, await _org(db_session))
        form.integration_type = IntegrationType.EVENT_REQUEST
        await db_session.flush()

        real_create = FormsService._create_public_submission

        async def create_then_a_repeat_finishes_it(self, *args, **kwargs):
            submission, created_form, error = await real_create(self, *args, **kwargs)
            await self.db.execute(
                text(
                    "UPDATE form_submissions SET integration_processed = 1 "
                    "WHERE id = :id"
                ),
                {"id": str(submission.id)},
            )
            await self.db.commit()
            return submission, created_form, error

        with (
            patch.object(
                FormsService,
                "_create_public_submission",
                create_then_a_repeat_finishes_it,
            ),
            patch.object(
                FormsService, "_process_integrations", AsyncMock()
            ) as integrations,
        ):
            await _submit_form(db_session, form, KEY)

        assert integrations.await_count == 0

    async def test_a_repeat_does_not_rerun_a_finished_integration(
        self, db_session, form_cap
    ):
        form = await _open_form(db_session, await _org(db_session))
        form.integration_type = IntegrationType.EVENT_REQUEST
        await db_session.flush()

        async def finish(self, submission, form, **kwargs):
            submission.integration_processed = True
            submission.integration_result = {"event_request": {"success": True}}
            await self.db.commit()

        with patch.object(
            FormsService, "_process_integrations", autospec=True, side_effect=finish
        ) as integrations:
            await _submit_form(db_session, form, KEY)
            await _submit_form(db_session, form, KEY)

        assert integrations.await_count == 1

    def test_only_a_form_with_an_integration_to_run_counts(self):
        from types import SimpleNamespace

        def row(active, kind=IntegrationType.EVENT_REQUEST):
            return SimpleNamespace(is_active=active, integration_type=kind)

        def form(int_type=None, rows=()):
            return SimpleNamespace(integration_type=int_type, integrations=list(rows))

        run = FormsService._has_integration_to_run
        assert run(form()) is False
        assert run(form(rows=[row(False)])) is False
        assert run(form(rows=[row(True)])) is True
        assert run(form(IntegrationType.EVENT_REQUEST)) is True
        assert run(form(IntegrationType.EVENT_REQUEST, [row(False)])) is False
        assert run(form(IntegrationType.EVENT_REQUEST, [row(True)])) is True

    async def test_the_key_is_stored_as_its_digest(self, db_session, form_cap):
        # The key is a bearer secret for the first submission's reply, so a
        # reader of the table or a backup must not be able to replay it.
        form = await _open_form(db_session, await _org(db_session))
        await _submit_form(db_session, form, KEY)

        stored = (
            await db_session.execute(
                select(FormSubmission.submission_key).where(
                    FormSubmission.form_id == form.id
                )
            )
        ).scalar_one()
        assert stored == KEY_DIGEST

    async def test_a_repeat_refused_by_the_cap_answers_with_the_first(
        self, db_session, form_cap
    ):
        # The first copy took the last slot of the day while this one was
        # past its lookup: the cap must not answer for a submission received.
        form = await _open_form(db_session, await _org(db_session))
        first = await _submit_form(db_session, form, KEY)
        form_cap.return_value = True

        real_lookup = FormsService._submission_by_key
        calls = []

        async def lookup_misses_once(self, *args, **kwargs):
            calls.append(args)
            if len(calls) == 1:
                return None
            return await real_lookup(self, *args, **kwargs)

        with patch.object(FormsService, "_submission_by_key", lookup_misses_once):
            second = await _submit_form(db_session, form, KEY)

        assert second.id == first.id
        assert await _form_rows(db_session, form) == 1

    async def test_a_member_repeat_on_a_one_response_form_answers_with_the_first(
        self, db_session, form_cap
    ):
        org_id = await _org(db_session)
        member_id = _uid()
        await db_session.execute(
            text(
                "INSERT INTO users (id, organization_id, username, first_name, "
                "last_name, email, password_hash, status) VALUES (:id, :org, "
                ":un, 'Pat', 'Member', :em, 'hashed', 'active')"
            ),
            {
                "id": member_id,
                "org": org_id,
                "un": f"m-{member_id[:8]}",
                "em": f"{member_id[:8]}@example.org",
            },
        )
        form = await _open_form(db_session, org_id)
        form.allow_multiple_submissions = False
        form.require_authentication = True
        await db_session.flush()
        service = FormsService(db_session)
        answers = {str(form.fields[0].id): "Pat Member"}
        first, error = await service.submit_public_form(
            form.public_slug, answers, submitted_by=member_id, submission_key=KEY
        )
        assert error is None
        assert first is not None

        real_lookup = FormsService._submission_by_key
        calls = []

        async def lookup_misses_once(self, *args, **kwargs):
            calls.append(args)
            if len(calls) == 1:
                return None
            return await real_lookup(self, *args, **kwargs)

        with patch.object(FormsService, "_submission_by_key", lookup_misses_once):
            second, error = await service.submit_public_form(
                form.public_slug, answers, submitted_by=member_id, submission_key=KEY
            )

        assert error is None
        assert second is not None
        assert second.id == first.id

    async def test_a_new_key_on_a_one_response_form_is_still_refused(
        self, db_session, form_cap
    ):
        org_id = await _org(db_session)
        member_id = _uid()
        await db_session.execute(
            text(
                "INSERT INTO users (id, organization_id, username, first_name, "
                "last_name, email, password_hash, status) VALUES (:id, :org, "
                ":un, 'Pat', 'Member', :em, 'hashed', 'active')"
            ),
            {
                "id": member_id,
                "org": org_id,
                "un": f"m-{member_id[:8]}",
                "em": f"{member_id[:8]}@example.org",
            },
        )
        form = await _open_form(db_session, org_id)
        form.allow_multiple_submissions = False
        form.require_authentication = True
        await db_session.flush()
        service = FormsService(db_session)
        answers = {str(form.fields[0].id): "Pat Member"}
        await service.submit_public_form(
            form.public_slug, answers, submitted_by=member_id, submission_key=KEY
        )

        second, error = await service.submit_public_form(
            form.public_slug, answers, submitted_by=member_id, submission_key=OTHER_KEY
        )

        assert second is None
        assert error == "You have already submitted this form"


# ---------------------------------------------------------------------------
# POST /event-requests/public
# ---------------------------------------------------------------------------

_PIPELINE = {"events": {"request_pipeline": {"accept_public_requests": True}}}


def _request_payload(key=None, **overrides) -> EventRequestCreate:
    fields = {
        "contact_name": "Dana Reyes",
        "contact_email": "dana@example.org",
        "outreach_type": "station_tour",
        "description": "A station tour for a scout troop of twelve.",
        "preferred_date_start": date(2027, 3, 20),
        "audience_size": 12,
        "submission_key": key,
    }
    fields.update(overrides)
    return EventRequestCreate(**fields)


async def _submit_request(db, org_id: str, key=None, **overrides):
    return await submit_public_event_request(
        data=_request_payload(key, **overrides),
        request=_request(),
        organization_id=org_id,
        db=db,
    )


async def _request_rows(db, org_id: str) -> int:
    return (
        await db.execute(
            select(func.count())
            .select_from(EventRequest)
            .where(EventRequest.organization_id == org_id)
        )
    ).scalar_one()


@pytest.fixture
def request_side_effects():
    cap = AsyncMock(return_value=False)
    notify = AsyncMock()
    with (
        patch("app.api.v1.endpoints.event_requests.daily_cap_exceeded", cap),
        patch("app.api.v1.endpoints.event_requests._send_request_notification", notify),
    ):
        yield cap, notify


@pytest.mark.integration
class TestPublicRequestRepeats:
    async def test_the_same_key_twice_is_one_request_and_one_notice(
        self, db_session, request_side_effects
    ):
        cap, notify = request_side_effects
        org_id = await _org(db_session, _PIPELINE)

        first = await _submit_request(db_session, org_id, KEY)
        second = await _submit_request(db_session, org_id, KEY)

        assert second == first
        assert first["status_token"]
        assert await _request_rows(db_session, org_id) == 1
        assert notify.await_count == 1
        assert cap.await_count == 1

    async def test_two_keys_are_two_requests(self, db_session, request_side_effects):
        org_id = await _org(db_session, _PIPELINE)

        first = await _submit_request(db_session, org_id, KEY)
        second = await _submit_request(db_session, org_id, OTHER_KEY)

        assert second["request_id"] != first["request_id"]
        assert await _request_rows(db_session, org_id) == 2

    async def test_without_a_key_every_request_is_stored(
        self, db_session, request_side_effects
    ):
        org_id = await _org(db_session, _PIPELINE)

        await _submit_request(db_session, org_id)
        await _submit_request(db_session, org_id)

        assert await _request_rows(db_session, org_id) == 2

    async def test_a_copy_racing_past_the_lookup_answers_with_the_first(
        self, db_session, request_side_effects
    ):
        _cap, notify = request_side_effects
        org_id = await _org(db_session, _PIPELINE)
        first = await _submit_request(db_session, org_id, KEY)

        real_lookup = event_requests_endpoint._request_by_key
        calls = []

        async def lookup_misses_once(*args, **kwargs):
            calls.append(args)
            if len(calls) == 1:
                return None
            return await real_lookup(*args, **kwargs)

        with patch.object(
            event_requests_endpoint, "_request_by_key", lookup_misses_once
        ):
            second = await _submit_request(db_session, org_id, KEY)

        assert second == first
        assert len(calls) == 2
        assert await _request_rows(db_session, org_id) == 1
        assert notify.await_count == 1

    async def test_the_key_is_stored_as_its_digest(
        self, db_session, request_side_effects
    ):
        # A reader of the table holding the plain key could replay it and be
        # handed the request's status token, which can cancel the request.
        org_id = await _org(db_session, _PIPELINE)
        await _submit_request(db_session, org_id, KEY)

        stored = (
            await db_session.execute(
                select(EventRequest.submission_key).where(
                    EventRequest.organization_id == org_id
                )
            )
        ).scalar_one()
        assert stored == KEY_DIGEST

    async def test_a_repeat_refused_by_the_cap_answers_with_the_first(
        self, db_session, request_side_effects
    ):
        cap, notify = request_side_effects
        org_id = await _org(db_session, _PIPELINE)
        first = await _submit_request(db_session, org_id, KEY)
        cap.return_value = True

        real_lookup = event_requests_endpoint._request_by_key
        calls = []

        async def lookup_misses_once(*args, **kwargs):
            calls.append(args)
            if len(calls) == 1:
                return None
            return await real_lookup(*args, **kwargs)

        with patch.object(
            event_requests_endpoint, "_request_by_key", lookup_misses_once
        ):
            second = await _submit_request(db_session, org_id, KEY)

        assert second == first
        assert await _request_rows(db_session, org_id) == 1
        assert notify.await_count == 1

    @pytest.mark.parametrize(
        "changed",
        [
            {"contact_email": "someone.else@example.org"},
            {"contact_name": "Someone Else"},
            {"description": "A different request entirely, for a school."},
            {"preferred_date_start": date(2027, 3, 27)},
            {"audience_size": 40},
            {"special_requests": "Please bring the ladder truck."},
            # Stored after normalize_request_preferences settles them, so they
            # are compared as settled rather than as sent.
            {"outreach_type": "other"},
            {"date_flexibility": "general_timeframe"},
            {"venue_preference": "our_station"},
            {"preferred_time_of_day": "evening"},
        ],
    )
    async def test_a_known_key_with_another_request_gets_no_token(
        self, db_session, request_side_effects, changed
    ):
        # The reply carries the status token, which can cancel the request. A
        # key alone is not proof of being the requester: a JSON client may
        # send a guessable one. A repeat must be the same request.
        org_id = await _org(db_session, _PIPELINE)
        await _submit_request(db_session, org_id, KEY)

        with pytest.raises(HTTPException) as refused:
            await _submit_request(db_session, org_id, KEY, **changed)

        assert refused.value.status_code == 409
        assert "status_token" not in str(refused.value.detail)
        assert await _request_rows(db_session, org_id) == 1

    async def test_a_repeat_with_every_field_filled_still_matches(
        self, db_session, request_side_effects
    ):
        org_id = await _org(db_session, _PIPELINE)
        full = {
            "contact_phone": "703-555-0100",
            "organization_name": "Troop 12",
            "preferred_date_end": date(2027, 3, 21),
            "preferred_timeframe": "a weekend in March",
            "age_group": "Ages 8 to 11",
            "venue_address": "100 Main St",
            "special_requests": "Wheelchair access, please.",
            "date_flexibility": "specific_dates",
            "venue_preference": "our_station",
            "preferred_time_of_day": "morning",
        }
        first = await _submit_request(db_session, org_id, KEY, **full)
        second = await _submit_request(db_session, org_id, KEY, **full)

        assert second == first
        assert await _request_rows(db_session, org_id) == 1


class _SlotRedis:
    """The two calls the slot marker makes, kept in a dict."""

    def __init__(self):
        self.keys: dict[str, str] = {}

    async def exists(self, key):
        return int(key in self.keys)

    async def set(self, key, value, ex=None):
        self.keys[key] = value


@pytest.mark.unit
class TestPublicRequestSlot:
    """A submission is charged one daily public-request slot, at most."""

    @pytest.fixture
    def redis(self, monkeypatch):
        from app.core.cache import cache_manager

        client = _SlotRedis()
        monkeypatch.setattr(cache_manager, "redis_client", client)
        monkeypatch.setattr(cache_manager, "_connected", True)
        return client

    @staticmethod
    def _submission(sub_id="sub-1"):
        return FormSubmission(id=sub_id, organization_id="org-1")

    async def test_a_repeat_of_a_charged_submission_is_not_charged_again(self, redis):
        cap = AsyncMock(return_value=False)
        with patch("app.services.forms_service.daily_cap_exceeded", cap):
            first = await FormsService._public_request_slot_refused(
                self._submission(), 5
            )
            again = await FormsService._public_request_slot_refused(
                self._submission(), 5
            )
        assert (first, again) == (False, False)
        assert cap.await_count == 1

    async def test_a_refused_attempt_leaves_its_repeat_subject_to_the_cap(self, redis):
        cap = AsyncMock(return_value=True)
        with patch("app.services.forms_service.daily_cap_exceeded", cap):
            first = await FormsService._public_request_slot_refused(
                self._submission(), 5
            )
            again = await FormsService._public_request_slot_refused(
                self._submission(), 5
            )
        assert (first, again) == (True, True)
        assert cap.await_count == 2
        assert redis.keys == {}

    async def test_another_submission_is_charged_its_own_slot(self, redis):
        cap = AsyncMock(return_value=False)
        with patch("app.services.forms_service.daily_cap_exceeded", cap):
            await FormsService._public_request_slot_refused(
                self._submission("sub-1"), 5
            )
            await FormsService._public_request_slot_refused(
                self._submission("sub-2"), 5
            )
        assert cap.await_count == 2
