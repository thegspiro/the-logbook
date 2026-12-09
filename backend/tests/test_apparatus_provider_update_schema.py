"""A service-provider update is held to the same email and website rules as a create.

``ApparatusServiceProviderResponse`` inherits the Base's patterns, so a value
the Update schema let through was stored and then failed response validation:
the PATCH answered 500, and so did every later list of the department's
providers until someone mended the row by hand (AP2-32).
"""

import pytest
from pydantic import ValidationError

from app.schemas.apparatus import ApparatusServiceProviderUpdate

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
    assert cleared.website is None and cleared.email is None
