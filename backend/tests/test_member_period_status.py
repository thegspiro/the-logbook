"""
Month-at-a-glance member status endpoint (/training/records/member-status):
  * activity is scoped to the selected window (completions, hours, last activity)
  * compliance standing maps met/total through the org thresholds
  * exempt members are surfaced as 'exempt'
DB and the shared evaluators are mocked.
"""

from datetime import date
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock

import pytest

from app.api.v1.endpoints import training as mod
from app.models.training import RequirementType, TrainingStatus
from app.services.training_compliance import ComplianceGrading


def _scalars(items):
    r = MagicMock()
    r.scalars.return_value.all.return_value = items
    return r


class _DB:
    """Returns queued execute() results in order (members, requirements).

    The records arrive through ``load_graded_records``, patched in ``_call``.
    """

    def __init__(self, results):
        self._results = list(results)

    async def execute(self, *a, **k):
        return self._results.pop(0) if self._results else _scalars([])


def _member(uid, first, last, exempt=False):
    return SimpleNamespace(
        id=uid,
        organization_id="org-1",
        first_name=first,
        last_name=last,
        username=first.lower(),
        membership_type="active",
        compliance_exempt=exempt,
    )


def _record(uid, when, hours):
    return SimpleNamespace(
        user_id=uid,
        status=TrainingStatus.COMPLETED,
        completion_date=when,
        hours_completed=hours,
    )


def _req(rid, **overrides):
    defaults = {
        "id": rid,
        "applies_to_all": True,
        # Every requirement row has a type; the endpoint reads it to decide
        # whether knowledge-test attempts need loading at all.
        "requirement_type": RequirementType.HOURS,
        "required_membership_types": None,
        "required_roles": None,
    }
    defaults.update(overrides)
    return SimpleNamespace(**defaults)


async def _call(monkeypatch, members, requirements, records, evaluate):
    monkeypatch.setattr(mod, "fetch_org_waivers", AsyncMock(return_value={}))
    monkeypatch.setattr(
        mod, "load_compliance_grading", AsyncMock(return_value=ComplianceGrading())
    )
    monkeypatch.setattr(mod, "_evaluate_member_requirement", evaluate)
    monkeypatch.setattr(mod, "load_graded_records", AsyncMock(return_value=records))

    db = _DB([_scalars(members), _scalars(requirements)])
    user = SimpleNamespace(organization_id="org-1")
    return await mod.get_member_period_status(
        start_date=date(2026, 7, 1),
        end_date=date(2026, 7, 31),
        db=db,
        current_user=user,
    )


class TestMemberPeriodStatus:
    async def test_activity_scoped_to_window_and_status_from_requirements(
        self, monkeypatch
    ):
        m = _member("u1", "Jane", "Recruit")
        records = [
            _record("u1", date(2026, 7, 5), 4.0),  # in window
            _record("u1", date(2026, 7, 20), 2.0),  # in window (latest)
            _record("u1", date(2026, 6, 30), 9.0),  # BEFORE window — excluded
        ]
        reqs = [_req("r1"), _req("r2")]

        # One requirement met, one not → 1/2 = 50% → below 75% at-risk → red.
        def evaluate(req, *_a, **_k):
            return (
                TrainingStatus.COMPLETED.value if req.id == "r1" else "not_started",
                None,
                None,
            )

        result = await _call(monkeypatch, [m], reqs, records, evaluate)
        row = result["members"][0]

        assert row["trainings_completed"] == 2  # only in-window records
        assert row["hours_completed"] == 6.0  # 4 + 2, not the June 9
        assert row["last_activity"] == "2026-07-20"
        assert row["requirements_met"] == 1
        assert row["requirements_total"] == 2
        assert row["compliance_status"] == "red"

    async def test_all_requirements_met_is_green(self, monkeypatch):
        m = _member("u1", "Sam", "Veteran")

        def evaluate(req, *_a, **_k):
            return (TrainingStatus.COMPLETED.value, None, None)

        result = await _call(monkeypatch, [m], [_req("r1")], [], evaluate)
        row = result["members"][0]
        assert row["compliance_status"] == "green"
        assert row["trainings_completed"] == 0
        assert row["last_activity"] is None

    async def test_member_nothing_grades_is_not_applicable(self, monkeypatch):
        """No requirement applies, so there is no standing to colour — not
        green, which read as passing what nobody measured (TR4-4)."""
        m = _member("u1", "Life", "Member")
        reserve_only = _req(
            "r1", applies_to_all=False, required_membership_types=["reserve"]
        )

        def evaluate(*_a, **_k):  # pragma: no cover - should not be called
            raise AssertionError("an inapplicable requirement is not evaluated")

        result = await _call(monkeypatch, [m], [reserve_only], [], evaluate)
        row = result["members"][0]
        assert row["compliance_status"] == "not_applicable"
        assert row["requirements_total"] == 0

    async def test_configured_zero_threshold_is_honoured(self, monkeypatch):
        """A configured 0% compliant threshold was replaced by the 100%
        default (`or`); it now classifies exactly as the matrix does."""
        m = _member("u1", "Pat", "Lenient")
        config = SimpleNamespace(
            compliant_threshold=0.0,
            at_risk_threshold=0.0,
            threshold_type="percentage",
            include_current_month=True,
            profiles=[],
        )

        def evaluate(*_a, **_k):
            return ("not_started", None, None)

        monkeypatch.setattr(
            mod,
            "load_compliance_grading",
            AsyncMock(return_value=ComplianceGrading.from_config(config)),
        )
        monkeypatch.setattr(mod, "fetch_org_waivers", AsyncMock(return_value={}))
        monkeypatch.setattr(mod, "_evaluate_member_requirement", evaluate)
        monkeypatch.setattr(mod, "load_graded_records", AsyncMock(return_value=[]))
        db = _DB([_scalars([m]), _scalars([_req("r1")])])
        result = await mod.get_member_period_status(
            start_date=date(2026, 7, 1),
            end_date=date(2026, 7, 31),
            db=db,
            current_user=SimpleNamespace(organization_id="org-1"),
        )
        assert result["members"][0]["compliance_status"] == "green"

    async def test_exempt_member_graded_and_surfaced_as_exempt(self, monkeypatch):
        # Owner decision 2026-12-15: graded, then labelled Exempt.
        m = _member("u1", "Chief", "Boss", exempt=True)

        def evaluate(*_a, **_k):
            return ("completed", None, None)

        result = await _call(monkeypatch, [m], [_req("r1")], [], evaluate)
        row = result["members"][0]
        assert row["compliance_status"] == "exempt"
        assert (row["requirements_met"], row["requirements_total"]) == (1, 1)

    async def test_end_before_start_is_rejected(self, monkeypatch):
        from fastapi import HTTPException

        db = _DB([])
        user = SimpleNamespace(organization_id="org-1")
        with pytest.raises(HTTPException) as exc:
            await mod.get_member_period_status(
                start_date=date(2026, 7, 31),
                end_date=date(2026, 7, 1),
                db=db,
                current_user=user,
            )
        assert exc.value.status_code == 400
