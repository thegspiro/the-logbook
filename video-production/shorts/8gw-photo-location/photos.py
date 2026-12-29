#!/usr/bin/env python3
"""The three photos the 8GW capture uploads, and what the backend keeps of each.

Run once by the 8GW capture. Builds, with Pillow, three invented files:

- ``jpeg``: ``IMG_0042.jpg``, a grainy gradient whose EXIF names an invented
  phone (``ExamplePhone Demo 1``), a time, a sideways orientation (6) and a
  GPS position of 0 N, 0 E: open ocean, nobody's home;
- ``heic``: ``IMG_0043.HEIC``, the same picture and metadata as an iPhone's
  usual format;
- ``damaged``: ``IMG_0044.jpg``, the JPEG cut off before its image data.

Each is passed through the backend's own upload path for Documents,
``FileStorageService.photo_for_storage`` with ``DOCUMENT_FILE_RULES`` (the
same call ``prepare_upload`` makes), and named the way ``upload_document``
names a document left unnamed. Prints JSON: per file, the bytes uploaded
(base64), and either what is kept (its name, size and detected type, and the
metadata Pillow still finds in it) or the refusal (status, detail and code,
as the global handler sends them).
"""

import asyncio
import base64
import io
import json
import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[3] / "backend"))
# No malware scanner here: the walk and the conversion are what is shown.
os.environ["CLAMAV_ENABLED"] = "false"

GPS_IFD = 0x8825
MAKE, MODEL, ORIENTATION, DATETIME = 0x010F, 0x0110, 0x0112, 0x0132


def picture():
    """An invented picture the size of a phone photo: a gradient with grain,
    so it compresses to a photo's size rather than a few kilobytes."""
    from PIL import Image

    size = (2016, 1512)
    red = Image.linear_gradient("L").rotate(90).resize(size)
    green = Image.linear_gradient("L").resize(size)
    grain = Image.effect_noise(size, 40)
    blue = Image.blend(Image.new("L", size, 110), grain, 0.5)
    return Image.merge("RGB", (Image.blend(red, grain, 0.3), green, blue))


def exif():
    from PIL import Image

    data = Image.Exif()
    data[MAKE] = "ExamplePhone"
    data[MODEL] = "Demo 1"
    data[ORIENTATION] = 6
    data[DATETIME] = "2026:12:01 09:30:00"
    # 0 N, 0 E: the Gulf of Guinea, far from any shore.
    data[GPS_IFD] = {
        1: "N",
        2: (0.0, 0.0, 0.0),
        3: "E",
        4: (0.0, 0.0, 0.0),
    }
    return data


def encode(fmt: str) -> bytes:
    out = io.BytesIO()
    picture().save(out, format=fmt, exif=exif(), quality=90)
    return out.getvalue()


def metadata(content: bytes) -> dict:
    from PIL import Image

    image = Image.open(io.BytesIO(content))
    found = image.getexif()
    return {
        "width": image.width,
        "height": image.height,
        "make": found.get(MAKE),
        "model": found.get(MODEL),
        "time": found.get(DATETIME),
        "orientation": found.get(ORIENTATION),
        "gps": bool(found.get_ifd(GPS_IFD)),
        "tags": sorted(found.keys()),
    }


async def keep(content: bytes, name: str) -> dict:
    from fastapi import HTTPException

    from app.api.v1.endpoints.documents import (
        DOCUMENT_FILE_RULES,
        _resolve_document_name,
    )
    from app.core.error_codes import resolve_error_code
    from app.services.file_storage_service import FileStorageService, without_heic

    storage = FileStorageService(None)
    try:
        kept, kept_name = await storage.photo_for_storage(
            content, name, DOCUMENT_FILE_RULES, upload_kind="document", user=None
        )
        detected, _ = storage.inspect(
            kept, kept_name, without_heic(DOCUMENT_FILE_RULES)
        )
    except HTTPException as refusal:
        return {
            "refused": {
                "status": refusal.status_code,
                "detail": refusal.detail,
                "code": resolve_error_code(refusal),
            }
        }
    return {
        "kept": {
            "name": _resolve_document_name(None, kept_name),
            "file_name": kept_name,
            "size": len(kept),
            "type": detected,
            "metadata": metadata(kept),
        }
    }


async def main() -> None:
    import pillow_heif

    pillow_heif.register_heif_opener()
    jpeg = encode("JPEG")
    sos = jpeg.index(b"\xff\xda")
    files = {
        "jpeg": ("IMG_0042.jpg", jpeg),
        "heic": ("IMG_0043.HEIC", encode("HEIF")),
        "damaged": ("IMG_0044.jpg", jpeg[:sos]),
    }
    report = {}
    for key, (name, content) in files.items():
        report[key] = {
            "name": name,
            "bytes": base64.b64encode(content).decode("ascii"),
            "size": len(content),
            "uploaded": metadata(content) if key != "damaged" else None,
            **(await keep(content, name)),
        }
    json.dump(report, sys.stdout)


if __name__ == "__main__":
    asyncio.run(main())
