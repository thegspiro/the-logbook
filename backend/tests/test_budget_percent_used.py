"""Budget "percent used" is one figure, to one decimal, on every screen."""

from decimal import Decimal

import pytest

from app.services.finance_service import budget_percent_used

pytestmark = pytest.mark.unit


class TestBudgetPercentUsed:
    def test_one_decimal(self):
        assert budget_percent_used(Decimal("624.49"), Decimal("1000")) == 62.4

    def test_an_exact_half_rounds_up(self):
        # round() on the float gives 0.2 for 0.25 and 62.4 for 62.45.
        assert budget_percent_used(Decimal("2.50"), Decimal("1000")) == 0.3
        assert budget_percent_used(Decimal("624.50"), Decimal("1000")) == 62.5

    def test_over_budget_reads_over_100(self):
        assert budget_percent_used(Decimal("1047"), Decimal("1000")) == 104.7
