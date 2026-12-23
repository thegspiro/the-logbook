"""A profile photo is stored inside the member's row, so it has to fit there.

``users.photo_url`` is a TEXT column and holds the whole picture as a data URI.
A detailed photo re-encoded at one fixed quality came out larger than the
column takes, and the upload failed with a server error.
"""

import io
import random
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock
from uuid import uuid4

import pytest
from fastapi import UploadFile
from PIL import Image

from app.api.v1.endpoints import users as users_endpoint
from tests.fake_request import fake_request

pytestmark = [pytest.mark.unit]

TEXT_COLUMN_BYTES = 65_535


def _photo(noisy: bool) -> bytes:
    size = (800, 800)
    if noisy:
        image = Image.frombytes(
            "RGB", size, random.Random(7).randbytes(size[0] * size[1] * 3)
        )
    else:
        image = Image.new("RGB", size, (120, 40, 40))
    buffer = io.BytesIO()
    image.save(buffer, format="PNG")
    return buffer.getvalue()


@pytest.mark.parametrize("noisy", [True, False])
async def test_a_stored_photo_always_fits_its_column(monkeypatch, noisy):
    monkeypatch.setattr(users_endpoint, "reject_if_malicious", AsyncMock())
    monkeypatch.setattr(users_endpoint, "log_audit_event", AsyncMock())
    member_id = uuid4()
    member = SimpleNamespace(
        id=str(member_id), organization_id="org", username="pat", photo_url=None
    )
    result = MagicMock()
    result.scalar_one_or_none.return_value = member
    db = SimpleNamespace(execute=AsyncMock(return_value=result), commit=AsyncMock())

    await users_endpoint.upload_photo(
        member_id,
        file=UploadFile(file=io.BytesIO(_photo(noisy)), filename="me.png"),
        db=db,
        current_user=member,
        request=fake_request(),
    )

    assert member.photo_url.startswith("data:image/webp;base64,")
    assert len(member.photo_url) <= TEXT_COLUMN_BYTES
