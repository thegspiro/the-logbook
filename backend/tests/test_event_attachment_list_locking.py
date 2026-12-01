"""The event's attachment list is rewritten under a row lock.

App review B17 pass 7: upload and delete each read ``Event.attachments``,
copied it, changed one entry and wrote the whole list back, with no lock. Two
officers uploading at once each wrote back their own copy: the later commit
won, and the other file was stored but never listed. Two deletes at once
brought a removed entry back after its file was gone. Each now re-reads the
event with ``FOR UPDATE`` before rewriting the list (pitfall #27).

A lost update needs two committing sessions to show, so this checks the
locking read is there, the form ``test_capacity_locking.py`` uses.
"""

import inspect

import pytest

from app.api.v1.endpoints import events

pytestmark = pytest.mark.unit


def _locks_the_event(fn) -> bool:
    source = inspect.getsource(fn)
    return ".with_for_update()" in source and "populate_existing" in source


@pytest.mark.parametrize(
    "endpoint", ["upload_event_attachment", "delete_event_attachment"]
)
def test_the_attachment_list_is_rewritten_under_a_lock(endpoint):
    assert _locks_the_event(getattr(events, endpoint)), endpoint
