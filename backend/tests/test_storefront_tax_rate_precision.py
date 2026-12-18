"""A store keeps a sales-tax rate to a thousandth of a percent.

Many US rates are stated to three decimals of a percent: New York City's is
8.875%. The column held four decimals of a fraction, so 0.08875 was stored
as 0.0888 and every order was taxed at 8.88%.
"""

import uuid
from decimal import Decimal

import pytest
from sqlalchemy import select

from app.models.storefront import StoreSettings
from app.models.user import Organization
from app.schemas.storefront import StoreSettingsUpdate
from app.services.storefront_service import StorefrontService

pytestmark = pytest.mark.integration


async def test_a_three_decimal_percent_rate_is_kept(db_session):
    org = Organization(name="Tax FD", slug=f"tax-{uuid.uuid4().hex[:8]}")
    db_session.add(org)
    await db_session.flush()
    org_id = org.id

    await StorefrontService(db_session).update_settings(
        org_id, {"tax_rate": Decimal("0.08875")}
    )

    db_session.expire_all()
    stored = (
        await db_session.execute(
            select(StoreSettings).where(StoreSettings.organization_id == org_id)
        )
    ).scalar_one()
    assert stored.tax_rate == Decimal("0.08875")


def test_a_browser_float_is_settled_to_five_places():
    # 4.35 / 100 in a browser is 0.043500000000000004.
    update = StoreSettingsUpdate(tax_rate=0.043500000000000004)
    assert update.tax_rate == Decimal("0.04350")
