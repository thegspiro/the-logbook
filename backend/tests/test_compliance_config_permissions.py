"""Permission gates for compliance configuration (incl. admin-hours requirements).

Compliance profiles carry the per-category required admin hours members are
graded against. Owner decision (2026-12-15, CS6-F14): ``compliance.manage``
owns the settings page, so every endpoint the page calls asks for it and
nothing else. Before, reading, saving, reporting, emailing and deleting each
asked for a different pair, and an officer could open a screen whose data or
buttons were then refused.

(Until 2026-08-24 the risk here was baseline members, who were seeded
compliance.view; that grant is now officer-only, so these gates guard against
an officer holding only the narrow view grant rather than against everyone.)

Asserted against the endpoint source (AST) the same way
test_election_package_permissions.py does: the gate is a decorator argument,
and a request-level test would need the full auth stack to reach it.
"""

import ast
from pathlib import Path

import pytest

from app.core.permissions import DEFAULT_POSITIONS


def _permission_names(handler_name: str) -> set[str]:
    """Return permissions accepted by the handler's permission dependency."""
    endpoint_path = (
        Path(__file__).parents[1] / "app/api/v1/endpoints/compliance_config.py"
    )
    tree = ast.parse(endpoint_path.read_text())
    handler = next(
        node
        for node in tree.body
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef))
        and node.name == handler_name
    )
    permission_call = next(
        node
        for node in ast.walk(handler.args)
        if isinstance(node, ast.Call)
        and isinstance(node.func, ast.Name)
        and node.func.id == "require_permission"
    )
    return {ast.literal_eval(argument) for argument in permission_call.args}


@pytest.mark.parametrize(
    "handler_name",
    [
        "create_compliance_profile",
        "update_compliance_profile",
        "delete_compliance_profile",
        "update_compliance_config",
        "initialize_compliance_config",
        "get_compliance_config",
        "get_available_requirements",
        "get_available_positions",
        "list_compliance_reports",
        "get_compliance_report",
        "generate_compliance_report",
        "email_compliance_report",
        "delete_compliance_report",
    ],
)
def test_every_endpoint_the_page_calls_asks_for_compliance_manage(handler_name):
    assert _permission_names(handler_name) == {"compliance.manage"}


@pytest.mark.parametrize(
    "slug",
    [
        "president",
        "vice_president",
        "secretary",
        "safety_officer",
        "compliance_officer",
        "training_officer",
    ],
)
def test_officer_positions_hold_compliance_manage(slug):
    """The positions expected to set member hour requirements can actually
    reach the profile endpoints (new orgs seed positions from these templates;
    existing orgs manage position permissions in the admin UI)."""
    assert "compliance.manage" in DEFAULT_POSITIONS[slug]["permissions"]


if __name__ == "__main__":  # pragma: no cover
    raise SystemExit(pytest.main([__file__, "-v"]))
