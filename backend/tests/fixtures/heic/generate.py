"""Write ``clap-bomb.heic`` and the ``no-ispe-*.heic`` files. Run once; the
output is committed.

    cd backend && python tests/fixtures/heic/generate.py

A HEIC whose picture is coded at 10000 x 10000 (100 megapixels) and cropped
by a ``clap`` property to 32 x 16. libheif reports the cropped size as the
image's size, so a pixel cap read from that alone sees 512 pixels and lets
through a decode measured at a 365 MiB peak. ``test_heic_to_jpeg.py`` uses it
to prove the cap is applied to the coded size.

pillow-heif writes the picture (a solid colour, so x265 makes it about 23 KB;
encoding takes a few seconds). It has no way to write a crop, so the ``clap``
box is spliced in here: appended to ``ipco``, associated with the primary
item in ``ipma``, the enclosing box sizes grown to match, and the ``iloc``
offsets into ``mdat`` moved by the bytes inserted before it.

Two more files take away the ``ispe`` property (its type renamed to
``xspe``, an unknown, non-essential property), which the HEIF specification
requires and from which libheif takes both the size it reports and the size
its own security limit checks. Without it the reported size is 0 x 0:

* ``no-ispe-clap-bomb.heic``: ``clap-bomb.heic`` without its ``ispe``;
* ``no-ispe-plain.heic``: the 10000 x 10000 picture, no crop, no ``ispe``.

The other fixtures in this directory were made once by hand; see the module
docstring of ``test_heic_to_jpeg.py``.
"""

import io
import struct
from pathlib import Path

import pillow_heif
from PIL import Image

HERE = Path(__file__).parent

CODED = (10_000, 10_000)
CROPPED = (32, 16)


def _boxes(data: bytes, start: int, end: int) -> dict[str, tuple[int, int]]:
    """The direct children of a box: type -> (offset, size)."""
    found = {}
    offset = start
    while offset < end:
        size, kind = struct.unpack(">I4s", data[offset : offset + 8])
        found[kind.decode("ascii")] = (offset, size)
        offset += size
    return found


def _grow(data: bytearray, offset: int, by: int) -> None:
    (size,) = struct.unpack(">I", data[offset : offset + 4])
    data[offset : offset + 4] = struct.pack(">I", size + by)


def _clap() -> bytes:
    """A centred crop: width, height and the offsets from the centre, each a
    numerator and a denominator."""
    width, height = CROPPED
    body = struct.pack(">8I", width, 1, height, 1, 0, 1, 0, 1)
    return struct.pack(">I4s", 8 + len(body), b"clap") + body


def _shift_iloc(data: bytearray, iloc: int, by: int) -> None:
    """Move every extent offset by *by*: ``mdat`` sits after ``meta``, which
    has grown. Handles the iloc versions 0 and 1 pillow-heif writes, with
    construction method 0 (offsets into the file)."""
    version = data[iloc + 8]
    pos = iloc + 12
    sizes = data[pos] << 8 | data[pos + 1]
    offset_size, length_size = sizes >> 12, (sizes >> 8) & 0xF
    base_offset_size = (sizes >> 4) & 0xF
    index_size = sizes & 0xF if version in (1, 2) else 0
    pos += 2
    if version < 2:
        (count,) = struct.unpack(">H", data[pos : pos + 2])
        pos += 2
    else:
        (count,) = struct.unpack(">I", data[pos : pos + 4])
        pos += 4

    def _patch(at: int, width: int) -> None:
        if width == 0:
            return
        value = int.from_bytes(data[at : at + width], "big")
        data[at : at + width] = (value + by).to_bytes(width, "big")

    for _ in range(count):
        pos += 2 if version < 2 else 4  # item_ID
        if version in (1, 2):
            if data[pos + 1] & 0xF != 0:
                raise SystemExit("iloc construction method is not 0")
            pos += 2
        pos += 2  # data_reference_index
        # Only one of base offset and extent offset may carry the position;
        # a zero base means the extents are absolute.
        base = int.from_bytes(data[pos : pos + base_offset_size], "big")
        if base:
            _patch(pos, base_offset_size)
        pos += base_offset_size
        (extents,) = struct.unpack(">H", data[pos : pos + 2])
        pos += 2
        for _ in range(extents):
            pos += index_size
            if not base:
                _patch(pos, offset_size)
            pos += offset_size + length_size


def _encode() -> bytes:
    picture = Image.new("RGB", CODED, (200, 30, 30))
    out = io.BytesIO()
    pillow_heif.from_pillow(picture).save(out, format="HEIF", quality=0)
    return out.getvalue()


def _without_ispe(content: bytes) -> bytes:
    """The same bytes with the ``ispe`` box's type renamed: every size and
    offset stays as it is."""
    if content.count(b"ispe") != 1:
        raise SystemExit("expected exactly one ispe box")
    return content.replace(b"ispe", b"xspe")


def build(encoded: bytes) -> bytes:
    data = bytearray(encoded)

    top = _boxes(data, 0, len(data))
    meta_at, meta_size = top["meta"]
    meta = _boxes(data, meta_at + 12, meta_at + meta_size)
    iprp_at, iprp_size = meta["iprp"]
    iprp = _boxes(data, iprp_at + 8, iprp_at + iprp_size)
    ipco_at, ipco_size = iprp["ipco"]
    ipma_at, ipma_size = iprp["ipma"]
    properties = len(_boxes(data, ipco_at + 8, ipco_at + ipco_size))

    # ipma: version 0, flags 0 (one-byte associations), one entry, the
    # primary image's. Its associations are a count and then the 1-based
    # ipco indexes; the clap is added last, after the descriptive
    # properties, as the specification orders transformations.
    ipma_version, ipma_flags = data[ipma_at + 8], data[ipma_at + 11]
    (entries,) = struct.unpack(">I", data[ipma_at + 12 : ipma_at + 16])
    if ipma_version != 0 or ipma_flags & 1 or entries != 1:
        raise SystemExit("unexpected ipma layout")
    count_at = ipma_at + 18
    clap_index = properties + 1
    association = bytes([0x80 | clap_index])  # essential
    insert_association = count_at + 1 + data[count_at]

    clap = _clap()
    inserted = len(clap) + len(association)
    # Splice from the end of the file backwards so earlier offsets hold.
    data[insert_association:insert_association] = association
    data[count_at] += 1
    data[ipco_at + ipco_size : ipco_at + ipco_size] = clap
    ipma_at += len(clap)
    _grow(data, ipma_at, len(association))
    _grow(data, ipco_at, len(clap))
    _grow(data, iprp_at, inserted)
    _grow(data, meta_at, inserted)
    _shift_iloc(data, meta["iloc"][0], inserted)
    return bytes(data)


def _check(name: str, content: bytes, size: tuple[int, int]) -> None:
    """Reports *size*, and really decodes: a wrong iloc offset would leave a
    file that opens and cannot be decoded."""
    heif = pillow_heif.open_heif(io.BytesIO(content))
    if heif.size != size:
        raise SystemExit(f"{name}: reports {heif.size}, expected {size}")
    heif.to_pillow()
    (HERE / name).write_bytes(content)
    print(f"{name}: {len(content)} bytes, reports {heif.size}")


def main() -> None:
    encoded = _encode()
    clap_bomb = build(encoded)
    _check("clap-bomb.heic", clap_bomb, CROPPED)
    _check("no-ispe-clap-bomb.heic", _without_ispe(clap_bomb), CROPPED)
    _check("no-ispe-plain.heic", _without_ispe(encoded), (0, 0))


if __name__ == "__main__":
    main()
