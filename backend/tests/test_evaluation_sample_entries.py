"""Every evaluation data source has a sample figure for the template preview.

The preview builds one for each source a form uses when no member is chosen,
and a source without one raised ``KeyError`` and failed the whole preview and
its PDF: four list sources did, ``events.requirements`` among them.
"""

from datetime import date

import pytest

from app.services.evaluation_data_sources import DATA_SOURCES_BY_KEY
from app.services.evaluation_document_service import format_figure
from app.services.evaluation_service import EvaluationService

pytestmark = pytest.mark.unit


@pytest.mark.parametrize("key", sorted(DATA_SOURCES_BY_KEY))
def test_every_source_has_a_sample_that_reads(key):
    entry = EvaluationService._sample_entry(key, date(2026, 12, 31))
    unit = DATA_SOURCES_BY_KEY[key].unit

    assert entry["available"] is True
    if unit == "list":
        assert isinstance(entry["value"], list)
        assert entry["value"]
    assert format_figure(entry, unit) not in ("Not measured", "Not available", "")


def test_the_event_requirements_sample_has_the_live_shape():
    [row] = EvaluationService._sample_entry("events.requirements", date(2026, 12, 31))[
        "value"
    ]

    assert set(row) == {
        "label",
        "requirement_id",
        "period_start",
        "period_end",
        "attended",
        "target",
        "status",
    }
    assert row["period_start"] == "2026-01-01"
