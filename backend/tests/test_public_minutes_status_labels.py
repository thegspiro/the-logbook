"""A public minutes page names a motion's and an action item's status in words.

The public copy carries the stored enum values (``passed``, ``in_progress``),
and the page printed them as they were: "passed · Vote 19-2" and an action item
ending "— in_progress" with the underscore. The printed PDF already renders
them as words; the website now does too.
"""

from types import SimpleNamespace

import pytest

from app.api.public import site

pytestmark = pytest.mark.unit


def _detail(content):
    copy = SimpleNamespace(
        id="copy-1",
        title="Business meeting",
        content=content,
        under_correction_since=None,
        replaced_version=None,
        replaced_posted_at=None,
    )
    return site._minutes_detail(copy, SimpleNamespace(timezone="UTC", settings={}))


def test_a_motion_outcome_names_its_status_in_words():
    detail = _detail(
        {
            "motions": [
                {
                    "number": 1,
                    "text": "Buy hose",
                    "status": "passed",
                    "vote_display": "Vote 19-2",
                }
            ]
        }
    )
    assert detail["motions"][0]["outcome"] == "Passed · Vote 19-2"


@pytest.mark.parametrize(
    ("stored", "shown"),
    [("in_progress", "In progress"), ("pending", "Pending"), ("overdue", "Overdue")],
)
def test_an_action_item_names_its_status_in_words(stored, shown):
    detail = _detail(
        {"action_items": [{"description": "Order hose", "status": stored}]}
    )
    assert detail["action_items"][0] == f"Order hose — {shown}"
