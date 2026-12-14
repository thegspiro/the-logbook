"""What the integrations catalog tells an administrator.

The catalog's descriptions are shown as written on the Integrations screen,
so they are held to what the code does: no source file names (an
administrator cannot act on ``nfirs_service.py``), and no promise to sync a
record The Logbook does not have (there is no incident module, so Salesforce
cannot sync incidents).
"""

import re

import pytest

from app.api.v1.endpoints.integrations import INTEGRATION_CATALOG

pytestmark = pytest.mark.unit


def test_no_description_names_a_source_file():
    named = {
        entry["integration_type"]: entry["description"]
        for entry in INTEGRATION_CATALOG
        if re.search(r"\b\w+\.py\b", entry["description"])
    }
    assert not named, f"descriptions naming a source file: {named}"


def test_salesforce_describes_only_what_its_sync_moves():
    # salesforce_sync_service pushes members, events and training records and
    # pulls contacts; nothing in it reads or writes an incident, donor or
    # engagement record.
    (salesforce,) = [
        e for e in INTEGRATION_CATALOG if e["integration_type"] == "salesforce"
    ]
    description = salesforce["description"].lower()
    for claim in ("incident", "donor", "engagement"):
        assert claim not in description, claim
    for record in ("members", "events", "training records", "contacts"):
        assert record in description, record
