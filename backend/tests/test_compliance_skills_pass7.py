"""
Compliance & Skills, app review B22 pass 7.

Endpoint-level fixes driven through mocked sessions, so this module is
unit-only. The database-backed fixes of the same pass (the department-year
bounds and the long template name) are in
``test_compliance_skills_pass7_integration.py``.
"""

from datetime import datetime, timezone
from types import SimpleNamespace as N
from unittest.mock import AsyncMock, MagicMock
from uuid import UUID, uuid4

import pytest
from fastapi import HTTPException
from sqlalchemy.exc import IntegrityError

from app.api.v1.endpoints import skills_testing as endpoint
from app.models.user import UserStatus
from app.schemas.skills_testing import (
    SkillTestCancelRequest,
    SkillTestCreate,
    SkillTestUpdate,
)
from tests.test_skill_test_return import (
    QueuedSession,
    _call,
    _scalar,
    _template,
    _test,
)

pytestmark = pytest.mark.unit


def _officer(org_id=None):
    return N(
        id=uuid4(),
        organization_id=org_id or uuid4(),
        username="chief",
        first_name="Dana",
        last_name="Ruiz",
        roles=[],
        positions=[],
    )


class _RecordingSession:
    """Records every statement and finds nothing, so an endpoint stops at 404."""

    def __init__(self):
        self.statements = []

    async def execute(self, statement, *_args, **_kwargs):
        self.statements.append(statement)
        return _scalar(None)


def _is_locking_read(statement) -> bool:
    return getattr(statement, "_for_update_arg", None) is not None


class TestEmailResultsMatchById:
    """The emailed scorecard matched steps by id *or* label, first hit, so a
    failed critical step behind a passed namesake was mailed as PASS (the
    CS6-1 bug, still live in the email path)."""

    async def test_a_failed_step_is_not_mailed_as_its_namesakes_pass(self, monkeypatch):
        officer = _officer()
        monkeypatch.setattr(endpoint, "_can_manage_tests", lambda _u: True)
        template = N(
            id=str(uuid4()),
            name="SCBA",
            sections=[
                {
                    "name": "Donning",
                    "criteria": [
                        {"label": "Check seal", "type": "pass_fail", "required": True},
                        {"label": "Check seal", "type": "pass_fail", "required": True},
                    ],
                }
            ],
            passing_percentage=None,
            require_all_critical=True,
            score_pass_fail_criteria=False,
            time_limit_seconds=None,
            result_disclosure="full",
            result_release="on_completion",
            result_viewer_positions=None,
            version=1,
        )
        test = _test(
            result="fail",
            validated_at=datetime(2026, 8, 8, 11, tzinfo=timezone.utc),
            result_disclosure="full",
            result_release="on_completion",
            section_results=[
                {
                    "section_id": "section-0",
                    "section_name": "Donning",
                    "criteria_results": [
                        {
                            "criterion_id": "criterion-0-0",
                            "criterion_label": "Check seal",
                            "passed": True,
                        },
                        {
                            "criterion_id": "criterion-0-1",
                            "criterion_label": "Check seal",
                            "passed": False,
                        },
                    ],
                }
            ],
        )
        person = N(first_name="N", last_name="B", username="nb", email="nb@x.test")
        org = N(id=officer.organization_id, name="Dept")
        session = QueuedSession(
            [
                _scalar(test),
                _scalar(template),
                _scalar(person),
                _scalar(person),
                _scalar(org),
            ]
        )
        monkeypatch.setattr(
            endpoint, "_org_training_config", AsyncMock(return_value=None)
        )
        captured = {}

        def fake_wrap(_org, _title, body, **_kw):
            captured["body"] = body
            return body

        class FakeMail:
            def __init__(self, organization=None):
                pass

            async def send_email(self, **_kw):
                return 1, 0

        monkeypatch.setattr("app.services.email_service.wrap_email_body", fake_wrap)
        monkeypatch.setattr("app.services.email_service.EmailService", FakeMail)

        await endpoint.email_test_results(
            test_id=uuid4(), db=session, current_user=officer
        )

        body = captured["body"]
        # The step badges only; the overall result sits elsewhere in the body.
        assert body.count('bold;">PASS</td>') == 1
        assert body.count('bold;">FAIL</td>') == 1


class TestTransitionsReadUnderTheLock:
    """update, release and cancel read the row, check its state, then write.
    Unlocked, two calls both passed the check: a double release sent the
    candidate two notices, and an update could land on a row a concurrent
    complete/void had just closed."""

    async def test_update_reads_the_row_for_update(self):
        db = _RecordingSession()
        with pytest.raises(HTTPException) as caught:
            await endpoint.update_test(
                test_id=uuid4(),
                test_update=SkillTestUpdate(notes="x"),
                db=db,
                current_user=_officer(),
            )
        assert caught.value.status_code == 404
        assert _is_locking_read(db.statements[0])
        # Only the row: update takes no attempt-cap lock, so it cannot invert
        # complete's order (attempt cap, then row).
        assert len(db.statements) == 1

    async def test_release_reads_the_row_for_update(self):
        db = _RecordingSession()
        with pytest.raises(HTTPException) as caught:
            await endpoint.release_test_results(
                test_id=uuid4(), db=db, current_user=_officer()
            )
        assert caught.value.status_code == 404
        assert _is_locking_read(db.statements[0])

    async def test_cancel_reads_the_row_for_update(self):
        db = _RecordingSession()
        with pytest.raises(HTTPException) as caught:
            await endpoint.cancel_test(
                test_id=uuid4(),
                cancel_data=SkillTestCancelRequest(reason="weather"),
                db=db,
                current_user=_officer(),
            )
        assert caught.value.status_code == 404
        assert _is_locking_read(db.statements[0])

    async def test_a_second_release_sends_no_second_notice(self, monkeypatch):
        """What the lock makes the waiting caller see: ``released_at`` already
        set, answered unchanged rather than released and announced again."""
        test = _test(
            released_at=datetime(2026, 8, 8, 11, 0, tzinfo=timezone.utc),
            released_by=str(uuid4()),
        )
        session = QueuedSession(
            [_scalar(test), _scalar(_template()), _scalar(None), _scalar(None)]
        )
        notify = AsyncMock()
        audit = AsyncMock()
        monkeypatch.setattr(endpoint, "notify_candidate_result_available", notify)
        monkeypatch.setattr(endpoint, "log_audit_event", audit)
        monkeypatch.setattr(
            endpoint, "_org_training_config", AsyncMock(return_value=None)
        )

        await endpoint.release_test_results(
            test_id=UUID(test.id),
            db=session,
            current_user=_officer(test.organization_id),
        )

        notify.assert_not_awaited()
        audit.assert_not_awaited()
        assert session.committed is False


class TestReturnWithdrawsTheRelease:
    """A return reopened the test but kept ``released_at`` from the bounced
    submission, so the corrected result read as already released."""

    async def test_return_clears_an_earlier_release(self, monkeypatch):
        released = _test(
            released_at=datetime(2026, 8, 8, 11, 0, tzinfo=timezone.utc),
            released_by=str(uuid4()),
        )
        await _call(released, monkeypatch)
        assert released.status == "in_progress"
        assert released.released_at is None
        assert released.released_by is None


class TestDuplicateFitsTheNameColumn:
    """``name`` is String(255); a source named at the limit gained " (Copy)"
    and the insert failed."""

    async def test_a_name_at_the_limit_duplicates_within_it(self, monkeypatch):
        officer = _officer()
        source = N(
            name="N" * 255,
            description=None,
            category=None,
            sections=[],
            time_limit_seconds=None,
            passing_percentage=None,
            require_all_critical=True,
            requirement_id=None,
            valid_for_months=None,
            score_pass_fail_criteria=False,
            tags=None,
            visibility="all_members",
            result_disclosure=None,
            result_release=None,
            result_viewer_positions=None,
        )
        added = []
        db = MagicMock()
        db.execute = AsyncMock(return_value=_scalar(source))
        db.add = added.append
        db.commit = AsyncMock()
        db.refresh = AsyncMock()
        monkeypatch.setattr(endpoint, "log_audit_event", AsyncMock())

        new = await endpoint.duplicate_template(
            template_id=uuid4(), db=db, current_user=officer
        )

        assert new is added[0]
        assert len(new.name) == 255
        assert new.name.endswith(" (Copy)")
        assert new.name.startswith("N" * 248)


class TestConcurrentOfflineReplay:
    """Two deliveries of one offline create both missed the replay lookup; the
    loser's insert hit the primary key and surfaced as an unhandled 500."""

    def _setup(self, monkeypatch, existing):
        officer = _officer()
        template = N(
            id=str(uuid4()),
            name="SCBA",
            status="published",
            visibility="all_members",
            version=1,
            requirement_id=None,
            sections=[],
            passing_percentage=None,
            require_all_critical=True,
            score_pass_fail_criteria=False,
            time_limit_seconds=None,
            result_disclosure=None,
            result_release=None,
            result_viewer_positions=None,
        )
        test_id = uuid4()
        candidate = N(
            id=str(uuid4()),
            first_name="N",
            last_name="B",
            username="nb",
            status=UserStatus.ACTIVE,
            deleted_at=None,
        )
        payload = SkillTestCreate(
            id=test_id,
            template_id=UUID(template.id),
            candidate_id=UUID(candidate.id),
            is_practice=True,
        )
        if existing is not None:
            existing = _test(
                id=str(test_id),
                organization_id=officer.organization_id,
                template_id=template.id,
                candidate_id=candidate.id,
                examiner_id=str(officer.id),
                is_practice=True,
                status="draft",
                result="incomplete",
                notes="landed first",
            )
        queue = [
            _scalar(template),  # the template
            _scalar(None),  # replay lookup: the other delivery has not landed
            _scalar(candidate),  # candidate in org
            _scalar(existing),  # after the key collision: the row that won
            _scalar(candidate),  # replay's candidate
        ]
        statements = []

        async def execute(statement, *_a, **_k):
            statements.append(statement)
            return queue.pop(0) if queue else _scalar(None)

        savepoint = MagicMock()
        savepoint.__aenter__ = AsyncMock(return_value=savepoint)
        savepoint.__aexit__ = AsyncMock(return_value=False)
        collision = IntegrityError("INSERT", {}, Exception("1062 Duplicate entry"))
        db = MagicMock()
        db.execute = execute
        db.add = MagicMock()
        db.begin_nested = MagicMock(return_value=savepoint)
        db.flush = AsyncMock(side_effect=collision)
        db.commit = AsyncMock(side_effect=collision)
        db.refresh = AsyncMock()
        monkeypatch.setattr(endpoint, "_can_manage_tests", lambda _u: False)
        monkeypatch.setattr(endpoint, "_assert_skills_testing_offered", AsyncMock())
        monkeypatch.setattr(
            endpoint, "_org_training_config", AsyncMock(return_value=None)
        )
        monkeypatch.setattr(endpoint, "log_audit_event", AsyncMock())
        return db, payload, officer, statements, existing

    async def test_the_losing_delivery_returns_the_test_that_landed(self, monkeypatch):
        db, payload, officer, statements, existing = self._setup(
            monkeypatch, existing=True
        )

        response = await endpoint.create_test(
            test_data=payload, db=db, current_user=officer
        )

        assert str(response.id) == existing.id
        assert response.notes == "landed first"
        # The winner committed after this transaction's snapshot was taken, so
        # only a locking read is guaranteed to see it.
        assert _is_locking_read(statements[3])

    async def test_a_collision_with_no_row_behind_it_is_raised(self, monkeypatch):
        db, payload, officer, _statements, _existing = self._setup(
            monkeypatch, existing=None
        )

        with pytest.raises(IntegrityError):
            await endpoint.create_test(test_data=payload, db=db, current_user=officer)


class TestRequireAllCriticalIsTheGradersValue:
    """The response sent the snapshot's raw ``require_all_critical``; a
    snapshot holding None was sent as null while the grader read it as off."""

    def test_a_null_snapshot_value_is_sent_as_false(self):
        test = _test(
            status="in_progress",
            result="incomplete",
            template_snapshot={
                "sections": [],
                "passing_percentage": None,
                "require_all_critical": None,
                "time_limit_seconds": None,
            },
        )

        response = endpoint._build_test_response(test, _template(), None, None)

        assert response.template_require_all_critical is False
