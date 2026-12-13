"""The single voter override asks for the same reason the bulk one does.

The officer's screen will not submit a reason under ten characters, and the
bulk endpoint refuses one, but the single endpoint took a one-character
reason, so a direct API call could file an override nobody can later explain.
"""

import ast
import inspect
import uuid

import pytest
from pydantic import ValidationError

from app.api.v1.endpoints import elections as endpoints
from app.api.v1.endpoints.elections import VoterOverrideRequest

pytestmark = pytest.mark.unit


def test_single_override_refuses_a_reason_under_ten_characters():
    with pytest.raises(ValidationError):
        VoterOverrideRequest(user_id=uuid.uuid4(), reason="ok")


def test_single_override_accepts_a_ten_character_reason():
    request = VoterOverrideRequest(user_id=uuid.uuid4(), reason="Excused 01")
    assert request.reason == "Excused 01"


def test_override_log_line_carries_ids_not_free_text():
    # The reason and the member's name are free text; the audit event already
    # records both, so the log line needs only the ids (Pitfall #33).
    tree = ast.parse(inspect.getsource(endpoints.add_voter_override).lstrip())
    calls = [
        node
        for node in ast.walk(tree)
        if isinstance(node, ast.Call)
        and isinstance(node.func, ast.Attribute)
        and isinstance(node.func.value, ast.Name)
        and node.func.value.id == "logger"
    ]
    assert calls
    for call in calls:
        source = ast.unparse(call)
        assert "reason" not in source
        assert "full_name" not in source
