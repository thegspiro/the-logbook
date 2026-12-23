"""Text that would not fit its column is refused naming the field.

``legal_document_revisions.body`` and the documents tables' descriptions and
tags are MySQL TEXT columns: 65,535 bytes. The limits accepted more, or were
missing, and the save then failed in the database.
"""

import inspect

import pytest
from pydantic import ValidationError

from app.api.v1.endpoints.documents import upload_document
from app.schemas.documents import (
    DESCRIPTION_MAX,
    TAGS_MAX,
    DocumentFolderCreate,
    DocumentFolderUpdate,
    DocumentUpdate,
)
from app.schemas.legal import (
    MAX_BODY_BYTES,
    MAX_BODY_CHARS,
    LegalRevisionCreate,
    LegalRevisionUpdate,
)

pytestmark = pytest.mark.unit


def _create(body: str) -> LegalRevisionCreate:
    return LegalRevisionCreate(
        document_type="privacy_policy", body=body, change_note="Why."
    )


class TestLegalBody:
    @pytest.mark.parametrize("build", [_create, lambda b: LegalRevisionUpdate(body=b)])
    def test_a_body_that_fills_the_column_is_accepted(self, build):
        assert len(build("a" * MAX_BODY_CHARS).body) == 65_535

    @pytest.mark.parametrize("build", [_create, lambda b: LegalRevisionUpdate(body=b)])
    def test_a_body_with_too_many_characters_is_refused(self, build):
        with pytest.raises(ValidationError, match="at most 65535 characters"):
            build("a" * 65_536)

    @pytest.mark.parametrize("build", [_create, lambda b: LegalRevisionUpdate(body=b)])
    def test_curly_quotes_are_counted_as_the_column_counts_them(self, build):
        body = "\u2019" * (MAX_BODY_BYTES // 3 + 1)
        assert len(body) < MAX_BODY_CHARS
        with pytest.raises(ValidationError, match="too long to save"):
            build(body)


class TestDocumentText:
    @pytest.mark.parametrize(
        "build",
        [
            lambda text: DocumentFolderCreate(name="Folder", description=text),
            lambda text: DocumentFolderUpdate(description=text),
            lambda text: DocumentUpdate(description=text),
        ],
    )
    def test_a_description_has_a_limit(self, build):
        assert build("d" * DESCRIPTION_MAX).description
        with pytest.raises(ValidationError, match="at most 2000 characters"):
            build("d" * (DESCRIPTION_MAX + 1))

    def test_tags_have_a_limit(self):
        with pytest.raises(ValidationError, match="at most 1000 characters"):
            DocumentUpdate(tags="t" * (TAGS_MAX + 1))

    @pytest.mark.parametrize(
        ("field", "limit"), [("description", DESCRIPTION_MAX), ("tags", TAGS_MAX)]
    )
    def test_the_upload_form_has_the_same_limits(self, field, limit):
        form = inspect.signature(upload_document).parameters[field].default
        assert [m.max_length for m in form.metadata] == [limit]
