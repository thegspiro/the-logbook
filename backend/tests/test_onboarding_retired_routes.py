"""The setup wizard never called these routes; they are gone (ONB2-14)."""

import pytest

from app.api.v1.onboarding import router

pytestmark = pytest.mark.unit


@pytest.mark.parametrize(
    "path", ["/organization", "/modules", "/notifications", "/session/roles"]
)
def test_a_retired_route_is_not_served(path):
    assert f"{router.prefix}{path}" not in {route.path for route in router.routes}


@pytest.mark.parametrize(
    "path",
    ["/session/organization", "/session/modules", "/session/email"]
    + ["/session/positions"],
)
def test_the_route_the_wizard_uses_instead_is(path):
    assert f"{router.prefix}{path}" in {route.path for route in router.routes}
