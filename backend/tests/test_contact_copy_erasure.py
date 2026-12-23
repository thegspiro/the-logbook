"""An erased member's store orders and sent emails.

On anonymisation and permanent delete the member's name, contact details and
free text leave both, while the sale's money record and the fact that an email
was sent stay. Another member's order and address are left alone.
"""

import uuid
from datetime import UTC, datetime
from decimal import Decimal
from types import SimpleNamespace
from unittest.mock import AsyncMock
from uuid import UUID

import pytest
from sqlalchemy import select, text

from app.api.v1.endpoints import users as users_endpoint
from app.core.security import email_fingerprint
from app.models.email_template import MessageHistory
from app.models.storefront import (
    StoreOrder,
    StoreOrderEvent,
    StoreOrderEventType,
    StoreOrderItem,
    StorePaymentEvent,
)
from app.models.user import Organization, User, UserStatus
from app.services.member_anonymization_service import MemberAnonymizationService
from tests.fake_request import fake_request

pytestmark = pytest.mark.integration


async def _world(db):
    org = Organization(name="Copies FD", slug=f"copies-{uuid.uuid4().hex[:8]}")
    elsewhere = Organization(name="Other FD", slug=f"other-{uuid.uuid4().hex[:8]}")
    db.add_all([org, elsewhere])
    await db.flush()
    tag = uuid.uuid4().hex[:8]

    def member(first, last, **overrides):
        handle = uuid.uuid4().hex[:8]
        fields = {
            "id": str(uuid.uuid4()),
            "organization_id": org.id,
            "username": f"m-{handle}",
            "email": f"m-{handle}@example.org",
            "first_name": first,
            "last_name": last,
            "status": UserStatus.ACTIVE,
            **overrides,
        }
        return User(**fields)

    jane = member(
        "Jane",
        "Doe",
        email=f"jane.{tag}@example.org",
        personal_email=f"home.{tag}@example.com",
        status=UserStatus.ARCHIVED,
        deleted_at=datetime.now(UTC),
    )
    # Contains Jane's address, so a careless replace would cut into it.
    officer = member("Sam", "Captain", email=f"mary-jane.{tag}@example.org")
    db.add_all([jane, officer])
    await db.flush()

    def order(user, name):
        row = StoreOrder(
            id=str(uuid.uuid4()),
            organization_id=org.id,
            user_id=user.id,
            order_number=f"ORD-{uuid.uuid4().hex[:8]}",
            customer_name=name,
            customer_email=user.email,
            customer_phone="703-555-0100",
            shipping_address="12 Old Road",
            member_notes="Leave it with my sister",
            admin_notes="Called twice",
            total=Decimal("45.00"),
            amount_paid=Decimal("45.00"),
            payment_reference=f"{name} check 1182",
        )
        db.add(row)
        return row

    hers = order(jane, "Jane Doe")
    his = order(officer, "Sam Captain")
    await db.flush()
    item = StoreOrderItem(
        id=str(uuid.uuid4()),
        organization_id=org.id,
        order_id=hers.id,
        product_name="Job shirt",
        personalization_text="DOE",
        unit_price=Decimal("45.00"),
        line_total=Decimal("45.00"),
    )

    def event(kind, message):
        return StoreOrderEvent(
            id=str(uuid.uuid4()),
            organization_id=org.id,
            order_id=hers.id,
            event_type=kind,
            message=message,
        )

    typed = event(StoreOrderEventType.NOTE, "She moved to Ohio")
    money = event(StoreOrderEventType.PAYMENT_RECORDED, "Jane Doe paid 45.00")
    payment = StorePaymentEvent(
        id=str(uuid.uuid4()),
        organization_id=org.id,
        provider="paypal",
        external_id=f"PAY-{tag}",
        amount=Decimal("45.00"),
        payer_name="Jane Doe",
        payer_email=jane.personal_email,
        reference=hers.order_number,
        matched_order_id=hers.id,
        raw_payload={"payer": {"name": "Jane Doe"}},
    )

    def email(to, subject, org_id=org.id, **copies):
        return MessageHistory(
            id=str(uuid.uuid4()),
            organization_id=org_id,
            to_email=", ".join(to),
            recipient_fingerprints=[email_fingerprint(a) for a in to],
            subject=subject,
            recipient_count=len(to),
            **copies,
        )

    mail = SimpleNamespace(
        to_both=email([officer.email, jane.email.upper()], "Drill on Tuesday"),
        personal=email([jane.personal_email], "Your departure"),
        copied=email([officer.email], "Schedule", cc_emails=[jane.email, "a@b.org"]),
        named=email([officer.email], "Waiver request: Jane Doe"),
        other=email([officer.email], "Jane Doerr joined"),
        elsewhere=email([jane.email], "Jane Doe", org_id=elsewhere.id),
    )
    db.add_all([item, typed, money, payment, *vars(mail).values()])
    await db.flush()
    return SimpleNamespace(
        org=org,
        jane=jane,
        officer=officer,
        address=jane.email,
        prints={
            email_fingerprint(jane.email),
            email_fingerprint(jane.personal_email),
        },
        hers=hers,
        his=his,
        item=item,
        typed=typed,
        money=money,
        payment=payment,
        mail=mail,
    )


async def _fresh(db, row):
    model = type(row)
    return (
        await db.execute(
            select(model)
            .where(model.id == row.id)
            .execution_options(populate_existing=True)
        )
    ).scalar_one()


async def _assert_erased(db, w):
    hers = await _fresh(db, w.hers)
    assert hers.customer_name == "Former member"
    for field in (
        "customer_email",
        "customer_email_hash",
        "customer_phone",
        "shipping_address",
        "member_notes",
        "admin_notes",
        "cancellation_reason",
    ):
        assert getattr(hers, field) is None, field
    # The money record stays.
    assert hers.order_number == w.hers.order_number
    assert (hers.total, hers.amount_paid) == (Decimal("45.00"), Decimal("45.00"))
    assert hers.payment_reference == "Former member check 1182"

    item = await _fresh(db, w.item)
    assert (item.product_name, item.personalization_text) == ("Job shirt", None)
    assert (await _fresh(db, w.typed)).message is None
    assert (await _fresh(db, w.money)).message == "Former member paid 45.00"

    payment = await _fresh(db, w.payment)
    assert (payment.payer_name, payment.payer_email) == (None, None)
    assert payment.reference == hers.order_number
    assert payment.amount == Decimal("45.00")
    stored = await db.execute(
        text("SELECT raw_payload IS NULL FROM store_payment_events WHERE id = :id"),
        {"id": payment.id},
    )
    assert stored.scalar_one() == 1

    his = await _fresh(db, w.his)
    assert his.customer_name == "Sam Captain"
    assert his.customer_email == w.officer.email
    assert his.shipping_address == "12 Old Road"

    both = await _fresh(db, w.mail.to_both)
    assert both.to_email == f"{w.officer.email}, (address removed)"
    assert both.recipient_fingerprints == [email_fingerprint(w.officer.email)]
    assert (both.subject, both.recipient_count) == ("Drill on Tuesday", 2)
    personal = await _fresh(db, w.mail.personal)
    assert personal.to_email == "(address removed)"
    assert personal.recipient_fingerprints == []
    copied = await _fresh(db, w.mail.copied)
    assert copied.to_email == w.officer.email
    assert copied.cc_emails == ["(address removed)", "a@b.org"]
    named = await _fresh(db, w.mail.named)
    assert named.subject == "Waiver request: Former member"
    other = await _fresh(db, w.mail.other)
    assert (other.to_email, other.subject) == (w.officer.email, "Jane Doerr joined")
    elsewhere = await _fresh(db, w.mail.elsewhere)
    assert (elsewhere.to_email, elsewhere.subject) == (w.address, "Jane Doe")


async def test_anonymisation_clears_the_copies(db_session):
    w = await _world(db_session)

    summary = await MemberAnonymizationService(db_session).anonymize_member(w.jane)
    await db_session.flush()

    await _assert_erased(db_session, w)
    assert summary["store_orders_scrubbed"] == 1
    assert summary["store_payments_scrubbed"] == 1
    # The two sent to her, the one copied to her, and the one naming her.
    assert summary["sent_emails_scrubbed"] == 4


async def test_permanent_delete_clears_the_copies(db_session, monkeypatch):
    w = await _world(db_session)
    audit = AsyncMock()
    monkeypatch.setattr(users_endpoint, "log_audit_event", audit)
    monkeypatch.setattr(users_endpoint, "_enforce_account_reset_ceiling", AsyncMock())
    monkeypatch.setattr(users_endpoint, "assert_not_last_administrator", AsyncMock())

    await users_endpoint.delete_user(
        user_id=UUID(w.jane.id),
        hard=True,
        db=db_session,
        current_user=SimpleNamespace(
            id=w.officer.id, organization_id=w.org.id, username="sam"
        ),
        request=fake_request(),
    )

    await _assert_erased(db_session, w)
    deleted = next(
        call.kwargs["event_data"]
        for call in audit.await_args_list
        if call.kwargs["event_type"] == "user_hard_deleted"
    )
    assert deleted["store_orders_scrubbed"] == 1
    assert deleted["store_payments_scrubbed"] == 1
    assert deleted["sent_emails_scrubbed"] == 4


async def test_a_member_with_no_last_name_still_loses_their_address(db_session):
    """Without a last name there is no whole name to match, but the order and
    the addresses are found by id and address."""
    w = await _world(db_session)
    w.jane.last_name = ""
    await db_session.flush()

    await MemberAnonymizationService(db_session).anonymize_member(w.jane)
    await db_session.flush()

    assert (await _fresh(db_session, w.hers)).customer_name == "Former member"
    assert (await _fresh(db_session, w.mail.personal)).to_email == "(address removed)"
    assert (await _fresh(db_session, w.mail.named)).subject == (
        "Waiver request: Jane Doe"
    )
