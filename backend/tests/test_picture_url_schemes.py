"""A picture address somebody types is a web address, never a script.

The equipment check opens its reference picture in a new tab, so a
``javascript:`` address saved by whoever builds the checklist would be opened by
every member who taps the picture. The content security policy already stops it
running; this stops it being stored. Candidate photos and store pictures take
the same rule.
"""

import pytest
from pydantic import TypeAdapter, ValidationError

from app.schemas.election import (
    CandidateCreate,
    CandidateUpdate,
)
from app.schemas.equipment_check import (
    CheckTemplateCompartmentCreate,
    CheckTemplateCompartmentUpdate,
    CheckTemplateItemCreate,
    CheckTemplateItemUpdate,
)
from app.schemas.storefront import StoreProductCreate, StoreProductUpdate
from app.utils.external_url import validate_picture_url

pytestmark = pytest.mark.unit

FIELDS = [
    (CheckTemplateItemCreate, "image_url"),
    (CheckTemplateItemUpdate, "image_url"),
    (CheckTemplateCompartmentCreate, "image_url"),
    (CheckTemplateCompartmentUpdate, "image_url"),
    (CandidateCreate, "photo_url"),
    (CandidateUpdate, "photo_url"),
    (StoreProductCreate, "image_url"),
    (StoreProductUpdate, "image_url"),
]


def _errors(model, field, value) -> set[str]:
    """The fields *model* refuses when given only *field*; the required fields
    left out are not what is being tested."""
    try:
        TypeAdapter(model).validate_python({field: value})
    except ValidationError as exc:
        return {
            str(e["loc"][0])
            for e in exc.errors()
            if e["loc"] and e["type"] != "missing"
        }
    return set()


@pytest.mark.parametrize(("model", "field"), FIELDS)
@pytest.mark.parametrize(
    "value",
    [
        "javascript:alert(document.cookie)",
        " JavaScript:alert(1)",
        "data:text/html,<script>alert(1)</script>",
        "//evil.example/x.png",
        "/\\evil.example/x.png",
    ],
)
def test_anything_but_a_web_address_is_refused(model, field, value):
    assert _errors(model, field, value) == {field}


@pytest.mark.parametrize(("model", "field"), FIELDS)
@pytest.mark.parametrize(
    "value", ["https://example.org/x.png", "/api/v1/store/images/1", "", None]
)
def test_a_web_address_an_app_path_and_a_blank_are_kept(model, field, value):
    assert _errors(model, field, value) == set()


def test_a_blank_clears_the_picture():
    assert validate_picture_url("  ") is None
    assert validate_picture_url(" /uploads/a.png ") == "/uploads/a.png"
