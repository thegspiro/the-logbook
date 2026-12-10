"""Service-provider and component update schemas: what an edit may carry.

``ApparatusServiceProviderResponse`` inherits the Base's patterns, so a value
the Update schema let through was stored and then failed response validation:
the PATCH answered 500, and so did every later list of the department's
providers until someone mended the row by hand (AP2-32).
"""

import pytest
from pydantic import ValidationError

from app.schemas.apparatus import (
    ApparatusComponentUpdate,
    ApparatusServiceProviderUpdate,
)

pytestmark = [pytest.mark.unit]


@pytest.mark.parametrize(
    "payload",
    [{"website": "www.acme.com"}, {"email": "bob"}],
)
def test_a_value_the_response_would_refuse_is_refused_on_update(payload):
    with pytest.raises(ValidationError):
        ApparatusServiceProviderUpdate.model_validate(payload)


def test_valid_values_and_a_clear_are_accepted():
    update = ApparatusServiceProviderUpdate.model_validate(
        {"website": "https://acme.example", "email": "svc@acme.example"}
    )
    assert update.website == "https://acme.example"
    cleared = ApparatusServiceProviderUpdate.model_validate(
        {"website": None, "email": None}
    )
    assert cleared.website is None
    assert cleared.email is None


# AP2-48 (owner, 2026-12-10): archiving a provider or component takes
# apparatus.manage and stamps who and when; the edit-gated PATCH must not be a
# second way to do it. The field is refused rather than ignored, so a caller
# that sends it learns where archiving lives instead of getting a 200 that
# changed nothing.
@pytest.mark.parametrize(
    "schema",
    [ApparatusServiceProviderUpdate, ApparatusComponentUpdate],
)
@pytest.mark.parametrize("key", ["isActive", "is_active"])
def test_is_active_is_refused_on_update(schema, key):
    with pytest.raises(ValidationError, match="archive"):
        schema.model_validate({key: False})


@pytest.mark.parametrize(
    "schema",
    [ApparatusServiceProviderUpdate, ApparatusComponentUpdate],
)
def test_an_update_without_it_still_validates(schema):
    update = schema.model_validate({"notes": "Checked"})
    assert update.model_dump(exclude_unset=True) == {"notes": "Checked"}


def test_restoring_a_component_takes_apparatus_manage():
    from fastapi.routing import APIRoute

    from app.api.v1.endpoints import apparatus as endpoint

    route = next(
        r
        for r in endpoint.router.routes
        if isinstance(r, APIRoute)
        and r.path == "/components/{component_id}/restore"
        and "POST" in r.methods
    )
    gates = [
        d.call.required_permissions
        for d in route.dependant.dependencies
        if hasattr(d.call, "required_permissions")
    ]
    assert gates == [["apparatus.manage"]]
