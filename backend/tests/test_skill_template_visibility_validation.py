"""A skill template's ``visibility`` is a closed set.

``GET /skills-testing/templates`` shows a member only templates whose
visibility is exactly ``all_members``. The field was a bare ``str``, so a typo
or a different casing saved cleanly and then hid the template from every
member with no error anywhere, and a value longer than the column's 20
characters reached the database and failed the request with a 500.
"""

import pytest
from pydantic import ValidationError

from app.models.skills_testing import SkillTemplateVisibility
from app.schemas.skills_testing import SkillTemplateCreate, SkillTemplateUpdate

pytestmark = pytest.mark.unit


def _template_kwargs(**overrides):
    base = {
        "name": "SCBA Donning",
        "sections": [{"name": "Donning", "criteria": [{"label": "Step 1"}]}],
    }
    base.update(overrides)
    return base


@pytest.mark.parametrize("value", [e.value for e in SkillTemplateVisibility])
def test_every_visibility_value_is_accepted(value):
    assert SkillTemplateCreate(**_template_kwargs(visibility=value)).visibility == (
        value
    )
    assert SkillTemplateUpdate(visibility=value).visibility == value


def test_create_defaults_to_all_members():
    assert SkillTemplateCreate(**_template_kwargs()).visibility == "all_members"


def test_casing_is_normalized_to_the_stored_value():
    assert (
        SkillTemplateCreate(**_template_kwargs(visibility=" Officers_Only ")).visibility
        == "officers_only"
    )


@pytest.mark.parametrize("value", ["officer_only", "everyone", "x" * 25])
def test_unknown_visibility_is_refused_on_create(value):
    with pytest.raises(ValidationError):
        SkillTemplateCreate(**_template_kwargs(visibility=value))


@pytest.mark.parametrize("value", ["officer_only", "everyone", "x" * 25])
def test_unknown_visibility_is_refused_on_update(value):
    with pytest.raises(ValidationError):
        SkillTemplateUpdate(visibility=value)


def test_update_without_visibility_leaves_it_unset():
    assert "visibility" not in SkillTemplateUpdate().model_fields_set
