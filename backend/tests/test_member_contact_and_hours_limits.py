"""Owner decisions of 2026-12-15 and -16 on what a save may hold.

- W06-6: Settings refuses a department phone or website that is not one.
- W04-12: an emergency contact's phone follows the member phone rule.
- AH2-28 / AH2-29: an event-hour mapping names a real event type, and the
  admin-hours notes are limited to 5,000 characters.
"""

from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from fastapi import HTTPException
from pydantic import ValidationError

from app.api.v1.endpoints.organizations import update_organization_profile
from app.schemas.admin_hours import (
    AdminHoursApprovalAction,
    AdminHoursCategoryUpdate,
    AdminHoursEntryEdit,
    EventHourMappingCreate,
)
from app.schemas.membership_pipeline import TransferProspectRequest
from app.schemas.organization import OrganizationProfileUpdate
from app.schemas.user import EmergencyContact, NewEmergencyContact
from app.utils.phone_numbers import validate_contact_phone
from app.utils.website_address import validate_website

pytestmark = pytest.mark.unit


class TestWebsite:
    @pytest.mark.parametrize(
        ("typed", "stored"),
        [
            ("www.department.org", "https://www.department.org"),
            ("http://department.org/join", "http://department.org/join"),
            ("https://dept.example.co.uk:8443", "https://dept.example.co.uk:8443"),
            ("www.café.org", "https://www.café.org"),
            ("https://département.example.org/a", "https://département.example.org/a"),
            ("  ", None),
            (None, None),
        ],
    )
    def test_accepts(self, typed, stored):
        assert validate_website(typed) == stored

    @pytest.mark.parametrize(
        "typed",
        [
            "not a url",
            "department",
            "javascript:alert(1)",
            "https://",
            "ftp://x.org",
            "https://[bad",
            "10.0.0.1",
            "café",
            "www.caf\u00e9..org",
        ],
    )
    def test_refuses(self, typed):
        with pytest.raises(ValueError, match="valid website"):
            validate_website(typed)

    def test_a_scheme_that_pushes_it_past_the_column_is_refused(self):
        host = "www.department.org/"
        with pytest.raises(ValueError, match="255"):
            validate_website(host + "a" * (255 - len(host)))


async def _save(org, **fields):
    db = MagicMock()
    db.execute = AsyncMock(
        return_value=MagicMock(scalar_one_or_none=MagicMock(return_value=org))
    )
    db.commit = AsyncMock()
    db.refresh = AsyncMock()
    with patch("app.api.v1.endpoints.organizations.log_audit_event", AsyncMock()):
        return await update_organization_profile(
            updates=OrganizationProfileUpdate(**fields),
            db=db,
            current_user=SimpleNamespace(id="u", organization_id="o", username="u"),
        )


class TestDepartmentProfile:
    @pytest.mark.parametrize(
        ("field", "value"),
        [("phone", "call us maybe"), ("website", "not a url")],
    )
    async def test_a_bad_value_is_refused_and_not_stored(self, field, value):
        org = MagicMock(phone="703-555-0101", website="https://old.org")
        with pytest.raises(HTTPException) as exc:
            await _save(org, **{field: value})
        assert exc.value.status_code == 400
        assert org.phone == "703-555-0101"
        assert org.website == "https://old.org"

    async def test_a_value_sent_back_as_stored_is_accepted(self):
        org = MagicMock(phone="ask for Pat", website="our site")
        saved = await _save(org, phone="ask for Pat", website="our site", county="X")
        assert (saved["phone"], saved["county"]) == ("ask for Pat", "X")

    async def test_a_good_value_is_stored(self):
        org = MagicMock(phone=None, website=None)
        await _save(org, phone="(703) 555-0101 ext 4", website="www.dept.org")
        assert org.phone == "(703) 555-0101 ext 4"
        assert org.website == "https://www.dept.org"


CONTACT = {"name": "Pat", "relationship": "Spouse"}


class TestEmergencyContacts:
    def test_a_new_member_needs_a_real_number(self):
        with pytest.raises(ValidationError, match="phone number"):
            NewEmergencyContact(**CONTACT, phone="nope")
        assert NewEmergencyContact(**CONTACT, phone=" 703-555-0101 ").phone == (
            "703-555-0101"
        )

    def test_a_stored_contact_still_loads(self):
        assert EmergencyContact(**CONTACT, phone="nope").phone == "nope"

    def test_a_number_already_on_file_is_not_a_new_write(self):
        assert validate_contact_phone("nope", ["nope"]) == "nope"
        with pytest.raises(ValueError, match="phone number"):
            validate_contact_phone("nah", ["nope"])
        with pytest.raises(ValueError, match="phone number"):
            validate_contact_phone("", [""])

    def test_converting_an_applicant_applies_it_too(self):
        with pytest.raises(ValidationError, match="phone number"):
            TransferProspectRequest(emergency_contacts=[{**CONTACT, "phone": "nope"}])


class TestAdminHoursInput:
    def test_a_mapping_names_a_real_event_type(self):
        with pytest.raises(ValidationError):
            EventHourMappingCreate(
                event_type="busines_meeting", admin_hours_category_id="c"
            )
        created = EventHourMappingCreate(
            event_type="business_meeting", admin_hours_category_id="c"
        )
        assert created.event_type.value == "business_meeting"

    def test_a_custom_category_fits_its_column(self):
        with pytest.raises(ValidationError):
            EventHourMappingCreate(
                custom_category="x" * 101, admin_hours_category_id="c"
            )

    @pytest.mark.parametrize(
        ("schema", "field", "extra"),
        [
            (AdminHoursEntryEdit, "description", {}),
            (AdminHoursCategoryUpdate, "description", {}),
            (AdminHoursApprovalAction, "rejection_reason", {"action": "reject"}),
        ],
    )
    def test_notes_stop_at_5000_characters(self, schema, field, extra):
        schema(**extra, **{field: "x" * 5000})
        with pytest.raises(ValidationError):
            schema(**extra, **{field: "x" * 5001})
