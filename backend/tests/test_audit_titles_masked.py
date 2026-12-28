"""No events, meetings or minutes route writes a raw title to the audit log.

``audit_title`` hides the title of a private meeting. A new route that stores
``event.title`` directly would put it back in front of every ``audit.view``
holder, and entries are sealed in a hash chain, so it could not be removed.
"""

import ast
from pathlib import Path

import pytest

pytestmark = pytest.mark.unit

ENDPOINTS = Path(__file__).parents[1] / "app" / "api" / "v1" / "endpoints"
FILES = ("events.py", "meetings.py", "minutes.py", "minutes_records.py")
RECORDS = {"event", "new_event", "meeting", "minutes", "result"}


def _raw_titles(source: str) -> list[int]:
    return [
        node.lineno
        for call in ast.walk(ast.parse(source))
        if isinstance(call, ast.Call)
        and getattr(call.func, "id", None) == "log_audit_event"
        for keyword in call.keywords
        if keyword.arg == "event_data" and isinstance(keyword.value, ast.Dict)
        for node in keyword.value.values
        if isinstance(node, ast.Attribute)
        and node.attr == "title"
        and isinstance(node.value, ast.Name)
        and node.value.id in RECORDS
    ]


@pytest.mark.parametrize("name", FILES)
def test_titles_go_through_audit_title(name):
    assert _raw_titles((ENDPOINTS / name).read_text()) == []


def test_the_sweep_finds_a_raw_title():
    assert _raw_titles('log_audit_event(event_data={"title": event.title})') == [1]
