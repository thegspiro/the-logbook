"""The quartermaster is told when a member asks for gear or is returning some.

Before this, both waited on the inventory Overview until somebody looked, and
"Notify quartermaster of return" notified nobody.
"""

import json
import uuid
from types import SimpleNamespace

import pytest
from fastapi import BackgroundTasks
from sqlalchemy import select, text

from app.api.v1.endpoints import inventory as inventory_endpoints
from app.models.inventory import (
    EquipmentRequest,
    InventoryItem,
    ItemIssuance,
    ReturnRequest,
)
from app.models.notification import (
    NotificationChannel,
    NotificationLog,
    NotificationRule,
    NotificationTrigger,
)
from app.schemas.inventory import EquipmentRequestCreate, ReturnRequestCreate
from app.services.inventory_request_notifications import (
    build_gear_request_notice,
    build_return_notice,
    send_gear_request_submitted,
    send_return_notice_submitted,
)


def _uid() -> str:
    return str(uuid.uuid4())


def _gear(**overrides) -> EquipmentRequest:
    values = {
        "item_name": "Short Sleeve",
        "quantity": 1,
        "requested_duration": "ongoing",
        "priority": "normal",
        "requested_size": None,
        "reason": None,
    }
    return EquipmentRequest(**{**values, **overrides})


def _return(**overrides) -> ReturnRequest:
    values = {
        "item_name": "Work Gloves",
        "quantity_returning": 1,
        "reported_condition": "good",
        "member_notes": None,
    }
    return ReturnRequest(**{**values, **overrides})


@pytest.mark.unit
class TestNotices:
    def test_a_gear_request_says_who_wants_what(self):
        notice = build_gear_request_notice(
            _gear(requested_size="xxxl", quantity=2, priority="high"), "Sam Reyes"
        )
        assert notice["subject"] == "New gear request from Sam Reyes: Short Sleeve"
        assert notice["message"] == "Sam Reyes asked for Short Sleeve."
        assert notice["path"] == "/inventory/admin/requests"
        assert notice["email_context"]["details_text"] == (
            "Size: 3XL\nQuantity: 2\nNeeded for: Ongoing use\nPriority: High"
        )

    def test_a_normal_priority_is_not_listed(self):
        ctx = build_gear_request_notice(_gear(), "Sam Reyes")["email_context"]
        assert ctx["details_text"] == "Needed for: Ongoing use"

    def test_a_return_notice_carries_the_reported_condition(self):
        notice = build_return_notice(
            _return(quantity_returning=2, reported_condition="out_of_service"),
            "Sam Reyes",
        )
        assert notice["subject"] == "New return notice from Sam Reyes: Work Gloves"
        assert notice["message"] == "Sam Reyes is bringing back Work Gloves."
        assert notice["path"] == "/inventory/admin/returns"
        assert notice["email_context"]["details_text"] == (
            "Quantity: 2\nCondition the member reported: Out of service"
        )

    @pytest.mark.parametrize(
        ("notice", "mention"),
        [
            (
                build_gear_request_notice(_gear(reason="shoulder surgery"), "Sam"),
                "They gave a reason",
            ),
            (
                build_return_notice(_return(member_notes="shoulder surgery"), "Sam"),
                "They left a note",
            ),
        ],
    )
    def test_the_members_own_words_stay_in_the_logbook(self, notice, mention):
        assert mention in notice["message"]
        assert "surgery" not in json.dumps(notice)

    def test_member_supplied_text_is_escaped_in_the_html(self):
        ctx = build_gear_request_notice(_gear(requested_size="<b>"), "Sam")[
            "email_context"
        ]
        assert "&lt;B&gt;" in ctx["details_html"]
        assert "<B>" not in ctx["details_html"]

    def test_a_line_break_cannot_split_the_subject(self):
        notice = build_gear_request_notice(_gear(item_name="Boots\r\nBcc: x"), "S\nR")
        assert notice["subject"] == "New gear request from S R: Boots Bcc: x"

    def test_the_email_cannot_be_scheduled_by_hand(self):
        # There would be no request to describe: no member, item or link.
        from app.models.email_template import EmailTemplateType
        from app.services.email_template_service import is_never_scheduled

        assert is_never_scheduled(EmailTemplateType.INVENTORY_REQUEST_SUBMITTED)


# ---------------------------------------------------------------------------
# Delivery, against the database
# ---------------------------------------------------------------------------


async def _member(db, org_id, first, *, slug=None, permissions=()):
    user_id = _uid()
    await db.execute(
        text(
            "INSERT INTO users (id, organization_id, username, first_name, "
            "last_name, email, password_hash, status) "
            "VALUES (:id, :o, :u, :f, 'Reyes', :e, 'hashed', 'active')"
        ),
        {
            "id": user_id,
            "o": org_id,
            "u": f"{first}{user_id[:6]}",
            "f": first,
            "e": f"{first.lower()}@{org_id[:8]}.test",
        },
    )
    if slug:
        position_id = _uid()
        await db.execute(
            text(
                "INSERT INTO positions (id, organization_id, name, slug, permissions) "
                "VALUES (:id, :o, :n, :s, :p)"
            ),
            {
                "id": position_id,
                "o": org_id,
                "n": slug,
                "s": slug,
                "p": json.dumps(list(permissions)),
            },
        )
        await db.execute(
            text("INSERT INTO user_positions (user_id, position_id) VALUES (:u, :p)"),
            {"u": user_id, "p": position_id},
        )
    return user_id


@pytest.fixture
async def dept(db_session):
    org_id = _uid()
    await db_session.execute(
        text(
            "INSERT INTO organizations (id, name, organization_type, slug, timezone) "
            "VALUES (:id, 'Request Dept', 'fire_department', :s, 'UTC')"
        ),
        {"id": org_id, "s": f"irn-{org_id[:8]}"},
    )
    manage = ["inventory.manage"]
    ids = {
        "org": org_id,
        "sam": await _member(db_session, org_id, "Sam"),
        "qm": await _member(
            db_session, org_id, "Quinn", slug="quartermaster", permissions=manage
        ),
        "chief": await _member(
            db_session, org_id, "Casey", slug="fire_chief", permissions=manage
        ),
        "it": await _member(
            db_session, org_id, "Ira", slug="it_manager", permissions=["*"]
        ),
    }
    item = InventoryItem(id=_uid(), organization_id=org_id, name="Work Gloves")
    db_session.add(item)
    await db_session.flush()
    issuance = ItemIssuance(
        id=_uid(),
        organization_id=org_id,
        item_id=item.id,
        user_id=ids["sam"],
        quantity_issued=2,
    )
    gear = _gear(id=_uid(), organization_id=org_id, requester_id=ids["sam"])
    coming_back = _return(
        id=_uid(),
        organization_id=org_id,
        requester_id=ids["sam"],
        return_type="issuance",
        item_id=item.id,
    )
    db_session.add_all([issuance, gear, coming_back])
    await db_session.commit()
    return SimpleNamespace(
        **ids,
        item=item.id,
        issuance=issuance.id,
        gear=gear.id,
        coming_back=coming_back.id,
        qm_email=f"quinn@{org_id[:8]}.test",
    )


@pytest.fixture
def delivered(db_session, monkeypatch):
    """Run the notice on the test's session, recording every email it sends."""
    from app.core.database import database_manager
    from app.services.email_service import EmailService

    async def _session():
        yield db_session

    monkeypatch.setattr(database_manager, "get_session", _session)
    emails = []

    async def _send_email(self, to_emails, subject, html_body, **kwargs):
        emails.append({"to": list(to_emails), "subject": subject, "html": html_body})
        return len(to_emails), 0

    monkeypatch.setattr(EmailService, "send_email", _send_email)
    return emails


async def _bell(db_session, dept):
    rows = await db_session.execute(
        select(NotificationLog).where(
            NotificationLog.organization_id == dept.org,
            NotificationLog.channel == NotificationChannel.IN_APP,
        )
    )
    return list(rows.scalars().all())


@pytest.mark.integration
class TestDelivery:
    async def test_a_gear_request_reaches_the_quartermaster_alone(
        self, db_session, dept, delivered
    ):
        await send_gear_request_submitted(dept.org, dept.gear)

        [entry] = await _bell(db_session, dept)
        assert entry.recipient_id == dept.qm
        assert entry.category == "inventory"
        assert entry.action_url == "/inventory/admin/requests"
        assert entry.subject == "New gear request from Sam Reyes: Short Sleeve"

        [email] = delivered
        assert email["to"] == [dept.qm_email]
        assert email["subject"] == "New gear request from Sam Reyes: Short Sleeve"
        assert "Hello Quinn Reyes" in email["html"]
        assert "/inventory/admin/requests" in email["html"]
        assert "{{" not in email["html"]

    async def test_a_return_notice_does_too(self, db_session, dept, delivered):
        await send_return_notice_submitted(dept.org, dept.coming_back)

        [entry] = await _bell(db_session, dept)
        assert entry.recipient_id == dept.qm
        assert entry.action_url == "/inventory/admin/returns"
        [email] = delivered
        assert email["to"] == [dept.qm_email]
        assert email["subject"] == "New return notice from Sam Reyes: Work Gloves"

    async def test_a_department_can_switch_it_off(self, db_session, dept, delivered):
        db_session.add(
            NotificationRule(
                id=_uid(),
                organization_id=dept.org,
                name="New requests",
                trigger=NotificationTrigger.INVENTORY_REQUEST_SUBMITTED,
                category="general",
                enabled=False,
            )
        )
        await db_session.commit()

        await send_gear_request_submitted(dept.org, dept.gear)
        await send_return_notice_submitted(dept.org, dept.coming_back)

        assert await _bell(db_session, dept) == []
        assert delivered == []

    async def test_a_quartermaster_who_muted_the_email_still_gets_the_bell(
        self, db_session, dept, delivered
    ):
        await db_session.execute(
            text("UPDATE users SET notification_preferences = :p WHERE id = :id"),
            {"p": '{"email_kinds": {"inventory_duties": false}}', "id": dept.qm},
        )
        await db_session.commit()

        await send_gear_request_submitted(dept.org, dept.gear)

        assert len(await _bell(db_session, dept)) == 1
        assert delivered == []

    async def test_a_quartermaster_is_not_told_about_their_own_request(
        self, db_session, dept, delivered
    ):
        own = _gear(id=_uid(), organization_id=dept.org, requester_id=dept.qm)
        db_session.add(own)
        await db_session.commit()

        await send_gear_request_submitted(dept.org, own.id)

        assert await _bell(db_session, dept) == []
        assert delivered == []

    async def test_another_departments_request_is_not_delivered(
        self, db_session, dept, delivered
    ):
        await send_gear_request_submitted(_uid(), dept.gear)

        assert await _bell(db_session, dept) == []
        assert delivered == []

    async def test_a_failed_bell_entry_does_not_lose_the_email(
        self, db_session, dept, delivered, monkeypatch
    ):
        async def _refuse():
            raise RuntimeError("deadlock")

        monkeypatch.setattr(db_session, "commit", _refuse)
        await send_gear_request_submitted(dept.org, dept.gear)

        assert [email["to"] for email in delivered] == [[dept.qm_email]]

    async def test_a_failed_send_logs_the_exception_type_not_the_address(
        self, db_session, dept, delivered, monkeypatch
    ):
        """A transport failure's own text is often the address it refused —
        the same shape MSG2-38/MSG2-42 fixed elsewhere (pitfall #33)."""
        from loguru import logger as loguru_logger

        from app.services.email_service import EmailService

        async def _refuse(self, to_emails, subject, html_body, **kwargs):
            raise RuntimeError(f"refused: {list(to_emails)[0]}")

        monkeypatch.setattr(EmailService, "send_email", _refuse)

        lines: list[str] = []
        sink = loguru_logger.add(lambda m: lines.append(str(m)), level="WARNING")
        try:
            await send_gear_request_submitted(dept.org, dept.gear)
        finally:
            loguru_logger.remove(sink)

        logged = "".join(lines)
        assert "RuntimeError" in logged
        assert dept.qm_email not in logged


@pytest.mark.integration
class TestEndpointsQueueTheNotice:
    async def test_submitting_a_gear_request(self, db_session, dept):
        tasks = BackgroundTasks()
        created = await inventory_endpoints.create_equipment_request(
            request_data=EquipmentRequestCreate(
                item_name="Boots", requested_duration="ongoing"
            ),
            background_tasks=tasks,
            db=db_session,
            current_user=SimpleNamespace(
                id=dept.sam, organization_id=dept.org, username="sam", rank=None
            ),
        )
        [task] = tasks.tasks
        assert task.func is send_gear_request_submitted
        assert task.args == (dept.org, str(created["id"]))

    async def test_sending_a_return_notice(self, db_session, dept):
        await db_session.execute(
            text("DELETE FROM return_requests WHERE id = :id"),
            {"id": dept.coming_back},
        )
        tasks = BackgroundTasks()
        created = await inventory_endpoints.create_return_request(
            data=ReturnRequestCreate(
                return_type="issuance",
                item_id=dept.item,
                issuance_id=dept.issuance,
                quantity_returning=1,
            ),
            background_tasks=tasks,
            db=db_session,
            current_user=SimpleNamespace(
                id=dept.sam,
                organization_id=dept.org,
                username="sam",
                display_name="Sam Reyes",
            ),
        )
        [task] = tasks.tasks
        assert task.func is send_return_notice_submitted
        assert task.args == (dept.org, str(created.id))
