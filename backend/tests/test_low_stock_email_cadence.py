"""The low-stock list is sent for news, and weekly otherwise.

Owner decision 2026-12-22: it went out every morning until every item on it had
been reordered, which teaches its readers to skip it.
"""

import uuid
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

import pytest
from sqlalchemy import text

from app.services import scheduled_tasks
from app.services.inventory_service import InventoryService
from app.services.scheduled_tasks import run_inventory_low_stock_alerts

pytestmark = [pytest.mark.integration]


class _Department:
    """One department with one quartermaster, driven a morning at a time."""

    def __init__(self, db, monkeypatch):
        self.db = db
        self.org_id = str(uuid.uuid4())
        self.officer_id = str(uuid.uuid4())
        self.send = AsyncMock(return_value=(1, 0))
        self.monkeypatch = monkeypatch

    async def create(self):
        await self.db.execute(
            text(
                "INSERT INTO organizations (id, name, organization_type, slug, "
                "timezone) VALUES (:id, 'Stock FD', 'fire_department', :slug, "
                "'America/New_York')"
            ),
            {"id": self.org_id, "slug": f"stock-{self.org_id[:8]}"},
        )
        await self.db.execute(
            text(
                "INSERT INTO users (id, organization_id, username, first_name, "
                "last_name, email, password_hash, status) VALUES (:id, :org, :name, "
                "'Quinn', 'Master', 'qm@example.com', 'x', 'active')"
            ),
            {"id": self.officer_id, "org": self.org_id, "name": self.officer_id[:12]},
        )
        await self.db.flush()
        audiences = {
            frozenset({"gear", "medical"}): [
                SimpleNamespace(
                    id=self.officer_id,
                    email="qm@example.com",
                    notification_preferences=None,
                )
            ]
        }

        async def owners(_db, org_id):
            return audiences if org_id == self.org_id else {}

        self.monkeypatch.setattr(scheduled_tasks, "_stock_alert_audiences", owners)
        return self

    async def morning(self, *low, days_later=0):
        """Run with these items low; the email's kwargs if one went out."""
        if days_later:
            await self.db.execute(
                text(
                    "UPDATE notification_logs SET sent_at = sent_at - INTERVAL :d DAY "
                    "WHERE organization_id = :o"
                ),
                {"o": self.org_id, "d": days_later},
            )
            self.db.expire_all()
        rows = [
            (
                SimpleNamespace(id=n, name=n, reorder_point=5, category=None),
                1,
                False,
            )
            for n in low
        ]

        async def low_items(_self, org_id):
            return rows if str(org_id) == self.org_id else []

        before = self.send.await_count
        with patch.object(
            InventoryService, "get_low_stock_items_for_alerts", low_items
        ), patch("app.services.email_service.EmailService") as email:
            email.return_value.send_email = self.send
            email.return_value.can_send = True
            result = await run_inventory_low_stock_alerts(self.db)
        assert result["errors"] == []
        return self.send.await_args.kwargs if self.send.await_count > before else None

    async def bells(self):
        return (
            await self.db.execute(
                text(
                    "SELECT COUNT(*) FROM notification_logs WHERE recipient_id = :u "
                    "AND channel = 'in_app'"
                ),
                {"u": self.officer_id},
            )
        ).scalar()


@pytest.fixture
async def department(db_session, monkeypatch):
    return await _Department(db_session, monkeypatch).create()


async def test_the_same_list_is_sent_once_a_week(department):
    assert await department.morning("Gloves")
    sent = [
        day
        for day in range(1, 15)
        if await department.morning("Gloves", days_later=1) is not None
    ]
    assert sent == [7, 14]


async def test_a_restart_the_same_day_sends_nothing_more(department):
    assert await department.morning("Gloves")
    assert await department.morning("Gloves") is None


async def test_another_item_running_low_is_sent_next_morning_and_marked(department):
    await department.morning("Gloves")
    sent = await department.morning("Gloves", "Hoods", days_later=1)
    assert "1 new, 2 items at" in sent["subject"]
    body = sent["html_body"]
    assert "<strong>New:</strong> Hoods" in body
    assert "<strong>New:</strong> Gloves" not in body
    assert body.index("Hoods") < body.index("Gloves")


async def test_an_item_restocked_and_low_again_is_news(department):
    await department.morning("Gloves", "Hoods")
    assert await department.morning("Gloves", days_later=1) is None
    assert await department.morning("Gloves", "Hoods", days_later=1)


async def test_restocking_everything_is_remembered_too(department):
    await department.morning("Gloves")
    assert await department.morning(days_later=1) is None
    assert await department.morning("Gloves", days_later=1)


async def test_a_failed_send_is_tried_again_the_next_morning(department):
    department.send.return_value = (0, 1)
    await department.morning("Gloves")
    department.send.return_value = (1, 0)
    assert await department.morning("Gloves", days_later=1)


async def test_the_bell_follows_the_same_pace(department):
    await department.morning("Gloves")
    await department.db.execute(
        text("UPDATE notification_logs SET `read` = 1 WHERE recipient_id = :u"),
        {"u": department.officer_id},
    )
    await department.morning("Gloves", days_later=1)
    assert await department.bells() == 1
