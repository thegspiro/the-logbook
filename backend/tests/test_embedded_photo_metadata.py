"""Photos inside an SVG, and an equipment-check signature, keep no metadata.

Owner decisions of 2026-12-15, closing the two paths the photo-location work
left open: an SVG email attachment can embed a photo as a ``data:`` URI, and a
check's signature is a PNG ``data:`` URI the client sends.
"""

import base64
import re
import tracemalloc
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock
from urllib.parse import quote_from_bytes

import pytest
from fastapi import HTTPException
from pydantic import ValidationError

from app.api.v1.endpoints.email_templates import EMAIL_ATTACHMENT_RULES
from app.schemas.equipment_check import (
    EquipmentCheckCompleteItems,
    ShiftEquipmentCheckCreate,
    StandaloneEquipmentCheckCreate,
)
from app.services import file_storage_service
from app.services.file_storage_service import FileStorageService
from app.utils.photo_metadata import strip_photo_metadata
from app.utils.signature_image import clean_signature_data
from app.utils.svg_photo_metadata import strip_svg_photo_metadata

pytestmark = pytest.mark.unit

FIXTURES = Path(__file__).resolve().parent / "fixtures" / "photo-metadata"
JPEG = (FIXTURES / "everything.jpg").read_bytes()
PNG = (FIXTURES / "everything.png").read_bytes()
CLEAN_JPEG = strip_photo_metadata(JPEG, "image/jpeg")
CLEAN_PNG = strip_photo_metadata(PNG, "image/png")


def _b64(content: bytes) -> str:
    return base64.b64encode(content).decode()


def _svg(href: str, *, attribute: str = "href") -> bytes:
    return (
        '<svg xmlns="http://www.w3.org/2000/svg" '
        'xmlns:xlink="http://www.w3.org/1999/xlink" width="8" height="8">'
        f'<!-- kept --><image {attribute}="{href}" width="8" height="8"/></svg>'
    ).encode()


def _embedded(svg: bytes) -> bytes:
    found = re.search(rb"base64,([^\"')]+)", svg)
    assert found is not None
    return base64.b64decode(found.group(1))


class TestSvg:
    @pytest.mark.parametrize(
        ("mime", "photo", "clean"),
        [("image/jpeg", JPEG, CLEAN_JPEG), ("image/png", PNG, CLEAN_PNG)],
    )
    @pytest.mark.parametrize("attribute", ["href", "xlink:href"])
    def test_an_embedded_photo_is_stripped(self, mime, photo, clean, attribute):
        assert photo != clean
        svg = _svg(f"data:{mime};base64,{_b64(photo)}", attribute=attribute)

        out = strip_svg_photo_metadata(svg)

        assert _embedded(out) == clean
        # Everything around the photo is as its author wrote it.
        assert out == svg.replace(_b64(photo).encode(), _b64(clean).encode())

    def test_the_type_is_read_from_the_bytes_not_the_label(self):
        svg = _svg(f"data:application/octet-stream;base64,{_b64(JPEG)}")
        assert _embedded(strip_svg_photo_metadata(svg)) == CLEAN_JPEG

    def test_line_breaks_in_the_data_are_read(self):
        text = _b64(JPEG)
        broken = "&#10;".join(text[i : i + 76] for i in range(0, len(text), 76))
        out = strip_svg_photo_metadata(_svg(f"data:image/jpeg;base64,{broken}"))
        assert _embedded(out) == CLEAN_JPEG

    def test_a_photo_in_a_style_sheet_is_stripped(self):
        svg = (
            '<svg xmlns="http://www.w3.org/2000/svg"><style>rect{background:'
            f"url(data:image/jpeg;base64,{_b64(JPEG)})}}</style></svg>"
        ).encode()
        assert _embedded(strip_svg_photo_metadata(svg)) == CLEAN_JPEG

    def test_a_large_photo_does_not_exhaust_memory(self):
        """The search kept state for every character: 1.2 GB for 6 MB of text."""
        svg = _svg("data:application/octet-stream;base64," + "A" * 2_000_000)
        tracemalloc.start()
        try:
            strip_svg_photo_metadata(svg)
            peak = tracemalloc.get_traced_memory()[1]
        finally:
            tracemalloc.stop()
        assert peak < 20 * len(svg)

    def test_a_drawing_with_no_photo_is_unchanged(self):
        svg = b'<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0h8"/></svg>'
        assert strip_svg_photo_metadata(svg) == svg

    @pytest.mark.parametrize(
        "svg",
        [
            # Percent-encoded, with no base64 for the edit to find.
            _svg("data:image/jpeg," + quote_from_bytes(JPEG)),
            # The scheme itself spelled with character references.
            _svg(f"&#100;ata:image/jpeg;base64,{_b64(JPEG)}"),
            # Not an ASCII-compatible encoding.
            _svg(f"data:image/jpeg;base64,{_b64(JPEG)}").decode().encode("utf-16"),
            # Inside another SVG.
            _svg(
                "data:image/svg+xml;base64,"
                + _b64(_svg(f"data:image/jpeg;base64,{_b64(JPEG)}"))
            ),
            # Escaped as a style sheet may be: "data:" and "image" in part hex.
            (
                "<svg xmlns='http://www.w3.org/2000/svg'><style>rect{background:"
                f"url(\\64 ata\\3aimage/jpeg;base64,{_b64(JPEG)})}}</style></svg>"
            ).encode(),
            _svg("x").replace(
                b'href="x"',
                f'style="fill:url(d\\61ta:image/jpeg;base64,{_b64(JPEG)})"'.encode(),
            ),
            b"<svg><image></svg>",
        ],
        ids=[
            "percent",
            "references",
            "utf-16",
            "nested",
            "css-escape",
            "css-attribute",
            "malformed",
        ],
    )
    def test_a_photo_the_edit_cannot_reach_is_refused(self, svg):
        with pytest.raises(HTTPException) as refused:
            strip_svg_photo_metadata(svg)
        assert refused.value.status_code == 400

    async def test_an_email_attachment_goes_through_it(self, monkeypatch):
        scan = AsyncMock()
        monkeypatch.setattr(file_storage_service, "reject_if_malicious", scan)
        svg = b'<?xml version="1.0"?>' + _svg(f"data:image/jpeg;base64,{_b64(JPEG)}")

        content, name = await FileStorageService(AsyncMock()).photo_for_storage(
            svg,
            "logo.svg",
            EMAIL_ATTACHMENT_RULES,
            upload_kind="email_template_attachment",
            user=SimpleNamespace(id="u1", organization_id="o1"),
        )

        assert _embedded(content) == CLEAN_JPEG
        assert name == "logo.svg"
        # The file as uploaded is what is scanned.
        assert scan.await_args.args[1] == svg


class TestSignature:
    URI = "data:image/png;base64,"

    def test_metadata_is_removed(self):
        assert clean_signature_data(self.URI + _b64(PNG)) == self.URI + _b64(CLEAN_PNG)

    @pytest.mark.parametrize("blank", [None, ""])
    def test_no_signature_stays_none(self, blank):
        assert clean_signature_data(blank) == blank

    @pytest.mark.parametrize(
        "value",
        [
            "hello",
            f"data:image/jpeg;base64,{_b64(JPEG)}",
            f"data:image/png;base64,{_b64(JPEG)}",
            "data:image/png;base64,@@@",
            f"data:image/png;base64,{_b64(PNG[:40])}",
        ],
    )
    def test_anything_but_a_readable_png_is_refused(self, value):
        with pytest.raises(ValueError, match="could not be read"):
            clean_signature_data(value)

    @pytest.mark.parametrize(
        ("schema", "extra"),
        [
            (ShiftEquipmentCheckCreate, {"template_id": "t1"}),
            (StandaloneEquipmentCheckCreate, {"template_id": "t1"}),
            (EquipmentCheckCompleteItems, {}),
        ],
    )
    def test_every_submission_applies_it(self, schema, extra):
        items = [
            {
                "template_item_id": "i1",
                "compartment_name": "Cab",
                "item_name": "Radio",
                "status": "pass",
            }
        ]
        body = schema(items=items, signature_data=self.URI + _b64(PNG), **extra)
        assert body.signature_data == self.URI + _b64(CLEAN_PNG)
        with pytest.raises(ValidationError):
            schema(items=items, signature_data="hello", **extra)
