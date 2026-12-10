"""The address lists on a scheduled email are capped at what their column holds.

``scheduled_emails.to_emails`` (and ``cc_emails`` / ``bcc_emails``) is an
encrypted TEXT column: MySQL's TEXT holds 65,535 bytes, and the strict
``sql_mode`` refuses a longer value. A list too long to store reached the
database and failed there, as a 500 after the request had been accepted.
``ScheduledEmailCreate`` now refuses it with a 422 naming the field.

The bound is the column's, measured on the value as it would be stored, so
it refuses nothing the database would have accepted: the integration test
stores the longest accepted list and shows one address more fails at the
database on its own.
"""

from datetime import datetime, timedelta, timezone

import pytest
from pydantic import ValidationError
from sqlalchemy.exc import DBAPIError

from app.core.encrypted_types import EncryptedJSON
from app.core.utils import generate_uuid
from app.models.email_template import (
    EmailTemplateType,
    ScheduledEmail,
    ScheduledEmailStatus,
)
from app.schemas.email_template import ScheduledEmailCreate

MYSQL_TEXT_BYTES = 65_535


def _stored_length(addresses):
    return len(EncryptedJSON().process_bind_param(addresses, None))


def _longest_storable():
    """The most 36-character addresses the column holds, and one more."""
    addresses = []
    while True:
        candidate = addresses + [f"member{len(addresses):06d}@station-one.example.org"]
        if _stored_length(candidate) > MYSQL_TEXT_BYTES:
            return addresses, candidate
        addresses = candidate


def _body(**overrides):
    fields = dict(
        template_type="custom",
        to_emails=["member@example.com"],
        context={},
        scheduled_at=datetime.now(timezone.utc) + timedelta(hours=1),
    )
    fields.update(overrides)
    return ScheduledEmailCreate(**fields)


@pytest.mark.unit
class TestTheCap:
    @pytest.mark.parametrize("field", ["to_emails", "cc_emails", "bcc_emails"])
    def test_a_list_too_long_to_store_is_refused(self, field):
        _fits, too_long = _longest_storable()
        with pytest.raises(ValidationError) as exc_info:
            _body(**{field: too_long})
        assert exc_info.value.errors()[0]["loc"] == (field,)

    @pytest.mark.parametrize("field", ["to_emails", "cc_emails", "bcc_emails"])
    def test_the_longest_list_that_fits_is_accepted(self, field):
        fits, _too_long = _longest_storable()
        assert len(getattr(_body(**{field: fits}), field)) == len(fits)


@pytest.mark.integration
class TestTheCapIsTheColumns:
    async def test_the_longest_accepted_list_stores(
        self, db_session, setup_org_and_admin
    ):
        org_id, admin_id = setup_org_and_admin
        fits, _too_long = _longest_storable()
        body = _body(to_emails=fits)
        db_session.add(
            ScheduledEmail(
                id=generate_uuid(),
                organization_id=org_id,
                template_type=EmailTemplateType.CUSTOM,
                to_emails=body.to_emails,
                context={},
                scheduled_at=body.scheduled_at,
                status=ScheduledEmailStatus.PENDING,
                created_by=admin_id,
            )
        )
        await db_session.flush()

    async def test_one_address_more_fails_at_the_database(
        self, db_session, setup_org_and_admin
    ):
        org_id, admin_id = setup_org_and_admin
        _fits, too_long = _longest_storable()
        db_session.add(
            ScheduledEmail(
                id=generate_uuid(),
                organization_id=org_id,
                template_type=EmailTemplateType.CUSTOM,
                to_emails=too_long,
                context={},
                scheduled_at=datetime.now(timezone.utc) + timedelta(hours=1),
                status=ScheduledEmailStatus.PENDING,
                created_by=admin_id,
            )
        )
        with pytest.raises(DBAPIError):
            await db_session.flush()
