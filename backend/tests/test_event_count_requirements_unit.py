"""Event count requirements: stored shape, periods and proration.

Owner decisions, 2026-12-19: "attend 3 community outreach events a year",
counted over a period the department chooses, with a reduced target for a
member who joins during it.
"""

from datetime import date

import pytest
from pydantic import ValidationError

from app.schemas.compliance_config import (
    ComplianceProfileUpdate,
    EventCountRequirementItem,
)
from app.services.event_count_requirement_service import _status
from app.utils.event_count_requirements import (
    normalize_event_count_requirements,
    period_bounds,
    prorated_target,
)

pytestmark = pytest.mark.unit


def _item(**fields):
    base = {
        "name": "Community outreach",
        "event_types": ["public_education"],
        "required_count": 3,
    }
    base.update(fields)
    return base


class TestSchema:
    def test_a_requirement_needs_something_to_count(self):
        with pytest.raises(ValidationError, match="at least one event type"):
            EventCountRequirementItem(**_item(event_types=[], custom_categories=[]))

    def test_a_category_alone_is_enough(self):
        item = EventCountRequirementItem(
            **_item(event_types=[], custom_categories=["outreach"])
        )
        assert item.custom_categories == ["outreach"]

    def test_an_unknown_event_type_is_refused(self):
        with pytest.raises(ValidationError):
            EventCountRequirementItem(**_item(event_types=["parade"]))

    @pytest.mark.parametrize("count", [0, -1, 1001])
    def test_the_count_is_bounded(self, count):
        with pytest.raises(ValidationError):
            EventCountRequirementItem(**_item(required_count=count))

    def test_the_start_day_is_capped_so_every_month_has_it(self):
        with pytest.raises(ValidationError):
            EventCountRequirementItem(**_item(period_start_day=29))

    def test_two_requirements_cannot_share_a_name(self):
        with pytest.raises(ValidationError, match="its own name"):
            ComplianceProfileUpdate(
                event_count_requirements=[
                    _item(name="Outreach"),
                    _item(name=" outreach "),
                ]
            )

    def test_time_left_is_the_default(self):
        assert EventCountRequirementItem(**_item()).proration == "time_left"

    def test_a_fixed_percentage_needs_its_percentage(self):
        with pytest.raises(ValidationError, match="percentage"):
            EventCountRequirementItem(**_item(proration="fixed_percent"))

    def test_a_percentage_is_dropped_when_another_option_is_chosen(self):
        item = EventCountRequirementItem(
            **_item(proration="none", proration_percent=50)
        )
        assert item.proration_percent is None

    @pytest.mark.parametrize("percent", [0, 101])
    def test_the_percentage_is_bounded(self, percent):
        with pytest.raises(ValidationError):
            EventCountRequirementItem(
                **_item(proration="fixed_percent", proration_percent=percent)
            )


class TestNormalize:
    def test_a_new_requirement_gets_an_id_and_an_old_one_keeps_its_own(self):
        out = normalize_event_count_requirements(
            [_item(id="keep-me"), _item(name="Fundraisers")]
        )
        assert out[0]["id"] == "keep-me"
        assert out[1]["id"]
        assert out[1]["id"] != "keep-me"

    def test_a_repeated_id_names_only_its_first_requirement(self):
        out = normalize_event_count_requirements(
            [_item(id="same"), _item(id="same", name="Other")]
        )
        assert out[0]["id"] == "same"
        assert out[1]["id"] != "same"

    def test_types_are_deduplicated_into_declared_order(self):
        out = normalize_event_count_requirements(
            [_item(event_types=["fundraiser", "public_education", "fundraiser"])]
        )
        assert out[0]["event_types"] == ["public_education", "fundraiser"]

    def test_the_full_shape_is_written(self):
        out = normalize_event_count_requirements(
            [_item(id="a", custom_categories=[" outreach ", "outreach"])]
        )
        assert out == [
            {
                "id": "a",
                "name": "Community outreach",
                "event_types": ["public_education"],
                "custom_categories": ["outreach"],
                "required_count": 3,
                "period": "year",
                "period_start_month": 1,
                "period_start_day": 1,
                "proration": "time_left",
                "proration_percent": None,
                "quarterly_reminders": False,
            }
        ]


class TestPeriods:
    def test_a_calendar_year(self):
        assert period_bounds({"period": "year"}, date(2026, 6, 15)) == (
            date(2026, 1, 1),
            date(2026, 12, 31),
        )

    def test_a_fiscal_year_that_began_last_calendar_year(self):
        req = {"period": "year", "period_start_month": 7, "period_start_day": 1}
        assert period_bounds(req, date(2026, 3, 1)) == (
            date(2025, 7, 1),
            date(2026, 6, 30),
        )

    def test_a_quarter(self):
        assert period_bounds({"period": "quarter"}, date(2026, 8, 31)) == (
            date(2026, 7, 1),
            date(2026, 9, 30),
        )

    def test_a_half_year_on_its_last_day(self):
        assert period_bounds({"period": "half_year"}, date(2026, 6, 30)) == (
            date(2026, 1, 1),
            date(2026, 6, 30),
        )

    def test_a_month_starting_mid_month(self):
        req = {"period": "month", "period_start_day": 15}
        assert period_bounds(req, date(2026, 3, 14)) == (
            date(2026, 2, 15),
            date(2026, 3, 14),
        )


def _target(joined, count=3, **fields):
    req = {"required_count": count, **fields}
    return prorated_target(req, date(2026, 1, 1), date(2026, 12, 31), joined)


class TestProration:
    def test_a_member_from_before_the_period_owes_it_all(self):
        assert _target(date(2020, 5, 1)) == (3, False)

    def test_no_join_date_owes_it_all(self):
        assert _target(None) == (3, False)

    def test_half_the_year_left_owes_half_rounded_up(self):
        # July 2 to December 31 is 183 of 365 days: 3 x 183/365 = 1.5 -> 2.
        assert _target(date(2026, 7, 2)) == (2, True)

    def test_an_exact_share_is_not_rounded_up(self):
        # 73 days left of 365 is exactly a fifth: 10 x 1/5 = 2, not 3.
        joined = date(2026, 10, 20)
        assert (date(2026, 12, 31) - joined).days + 1 == 73
        assert _target(joined, count=10) == (2, True)

    def test_a_late_joiner_still_owes_one(self):
        assert _target(date(2026, 12, 30)) == (1, True)

    def test_joining_after_the_period_owes_nothing(self):
        assert _target(date(2027, 1, 5)) == (0, True)

    def test_no_proration_owes_the_full_count(self):
        assert _target(date(2026, 11, 1), proration="none") == (3, False)

    def test_no_proration_still_owes_nothing_after_the_period(self):
        assert _target(date(2027, 1, 5), proration="none") == (0, True)

    def test_a_fixed_percentage_ignores_when_they_joined(self):
        early = _target(
            date(2026, 2, 1), proration="fixed_percent", proration_percent=50
        )
        late = _target(
            date(2026, 11, 1), proration="fixed_percent", proration_percent=50
        )
        # 3 x 50% = 1.5, rounded up to 2, for both.
        assert early == late == (2, True)

    def test_a_share_rounded_up_to_the_full_count_is_not_a_reduction(self):
        # The card would read "3 of 3, reduced from 3".
        assert _target(date(2026, 1, 20)) == (3, False)
        assert _target(
            date(2026, 6, 1), proration="fixed_percent", proration_percent=90
        ) == (3, False)

    def test_a_hundred_percent_is_not_reported_as_prorated(self):
        assert _target(
            date(2026, 6, 1), proration="fixed_percent", proration_percent=100
        ) == (3, False)


class TestStatus:
    TODAY = date(2026, 6, 1)

    def test_met(self):
        assert _status(3, 3, date(2026, 12, 31), self.TODAY) == "met"

    def test_short_while_the_period_is_open(self):
        assert _status(1, 3, date(2026, 12, 31), self.TODAY) == "in_progress"

    def test_short_after_the_period_ended(self):
        assert _status(1, 3, date(2025, 12, 31), self.TODAY) == "not_met"

    def test_nothing_owed_is_not_reported_as_met(self):
        assert _status(0, 0, date(2026, 12, 31), self.TODAY) == "not_applicable"


class TestWhoMayRead:
    """A member reads their own counts; another member's need a compliance
    permission, and a refusal is a 403 rather than the caller's own counts."""

    @pytest.fixture
    def service(self, monkeypatch):
        from unittest.mock import AsyncMock

        from app.api.v1.endpoints import compliance_config

        progress = AsyncMock(return_value=[])
        monkeypatch.setattr(
            compliance_config.EventCountRequirementService, "member_progress", progress
        )
        return compliance_config, progress

    def _user(self, perms):
        from types import SimpleNamespace

        return SimpleNamespace(id="me", organization_id="org", perms=set(perms))

    @pytest.fixture(autouse=True)
    def _perms(self, monkeypatch):
        from app.api.v1.endpoints import compliance_config

        monkeypatch.setattr(
            compliance_config,
            "user_has_permission",
            lambda user, perm: perm in user.perms,
        )

    async def test_a_member_reads_their_own(self, service):
        module, progress = service
        await module.get_member_event_count_progress(
            "me", None, db=None, current_user=self._user([])
        )
        progress.assert_awaited_once_with("org", "me", None)

    async def test_another_members_needs_a_compliance_permission(self, service):
        from fastapi import HTTPException

        module, progress = service
        with pytest.raises(HTTPException) as refused:
            await module.get_member_event_count_progress(
                "someone-else", None, db=None, current_user=self._user([])
            )
        assert refused.value.status_code == 403
        progress.assert_not_awaited()

    @pytest.mark.parametrize("perm", ["compliance.view", "compliance.manage"])
    async def test_a_compliance_officer_reads_anyones(self, service, perm):
        module, progress = service
        await module.get_member_event_count_progress(
            "someone-else", None, db=None, current_user=self._user([perm])
        )
        progress.assert_awaited_once_with("org", "someone-else", None)
