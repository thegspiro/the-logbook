"""Remove the location and other metadata from a JPEG, PNG, WebP or GIF,
losslessly.

Owner decision of 2026-11-26, extended to every member upload path on
2026-12-02 and to WebP and GIF on 2026-12-09: a photo a member files is
stored without its metadata, so the GPS position a phone
records is never kept. The member was told the photo is not re-compressed,
so nothing here decodes a pixel: the file is rewritten from its own segments
or chunks, minus the ones that carry metadata, and the compressed image data
is copied byte for byte. A decoder therefore produces exactly the pixels it
produced from the original.

**JPEG.** The markers from SOI to the first SOS are walked one by one.

* Kept: SOI; APP0 JFIF, rewritten without the uncompressed thumbnail it may
  carry; DQT, every SOFn of the DCT and lossless processes, DHT, DAC, DRI,
  DNL, DHP, EXP; APP2 ``ICC_PROFILE`` chunks (the colours); and APP14
  ``Adobe`` (a CMYK or YCCK file's colours depend on its transform flag).
* Dropped: APP1 (Exif, XMP, extended XMP), any other APP2 (MPF, FlashPix),
  APP3 to APP13 (APP13 is Photoshop and IPTC), any other APP14, APP15, COM,
  and an APP0 that is not JFIF (a JFXX thumbnail).
* Refused: any other marker, JPEG-LS's SOF55 and LSE included. None
  appears in a photo a phone or a scanner writes, an unknown segment can
  carry anything, and JPEG-LS stuffs bits rather than bytes, so its scan
  cannot be told apart from a marker the way a JPEG's can.

The entropy-coded data after each SOS is copied as it is, honouring byte
stuffing (FF00), restart markers and fill bytes. A progressive file's
tables and scans between scans are kept, and an APPn or COM between them is
dropped. Everything after the primary image's EOI is discarded: a phone puts
an MPF second picture, a Motion Photo's video or a vendor trailer there.

**PNG.** The signature is checked, then the chunks are walked. Only an
allowlist is kept (the image, its palette and transparency, and the chunks
that say how to show its colours, size and animation); everything else goes,
including eXIf, the text chunks (XMP lives in iTXt), tIME and every private
chunk. A kept chunk is copied verbatim, CRC included; a CRC that does not
match its chunk is refused. Everything after IEND is discarded.

**WebP.** The RIFF header is checked, then the chunks are walked. Kept: the
image (VP8 or VP8L), its alpha (ALPH), the animation (ANIM, and each ANMF
frame, whose own chunks are walked the same way and keep only ALPH, VP8 and
VP8L) and the colour profile (ICCP). Dropped: EXIF, XMP and every other
chunk. The VP8X header is kept with its EXIF and XMP flags cleared (the EXIF
one set again when an orientation is written back). Everything after the
RIFF's own length is discarded, and the length is rewritten.

**GIF.** The header and the global colour table are kept, then the blocks
are walked. Kept: each image with its local colour table and data, and the
graphic controls before it (timing, transparency), each cut to its one
4-byte sub-block. The loop extension (NETSCAPE2.0,
ANIMEXTS1.0) is rebuilt from its loop count alone, and the colour profile
(ICCRGBG1012) is kept only when it is one: its header's size and signature
must match. Dropped: comments, XMP and every other application extension,
unknown labels, and plain-text blocks. A plain-text block's graphic control
is kept, in order, for the next image, which is where Pillow, ffmpeg and
browsers apply it; dropping it would change that frame's delay or
transparency. Everything
after the trailer is discarded. A GIF carries no orientation.

**Orientation is kept.** A phone often stores a photo sideways and records
in EXIF how to turn it. When the dropped EXIF named an orientation other than
1, a minimal EXIF holding only that tag is written back, so the photo still
displays upright. Only that one tag is read, defensively: an EXIF that cannot
be parsed means no orientation, never a refusal.

**A file that cannot be walked is refused, never stored as filed.** A bad
signature, a length that is impossible or runs past the end, or no SOS, EOI
or IEND is a 400. The walk is a single pass that always moves forward, with
no recursion, so it ends on every input in time linear in its size; it
raises nothing but that refusal.

**A crafted file costs little more than a photo.** A 10 MB upload can be
built from millions of tiny segments or chunks, or from bytes that make a
byte-by-byte scan slow, and an independent review measured seconds of CPU
and hundreds of MB for such files on the first version of this walk. So:

* the entropy-coded data and runs of fill bytes are crossed by compiled
  regular expressions, in C, never byte by byte in Python;
* a JPEG may hold ``MAX_JPEG_SEGMENTS`` markers, a PNG ``MAX_PNG_CHUNKS``
  chunks, a WebP ``MAX_WEBP_CHUNKS`` chunks and a GIF ``MAX_GIF_BLOCKS``
  blocks and ``MAX_GIF_SUB_BLOCKS`` sub-blocks, far above what any camera,
  phone or editor writes; more is refused with the same 400;
* the output is joined once from views of the input, so the walk holds the
  input and one output, never a copy per segment; a GIF's touching kept
  blocks share one view, and an EXIF block is read through a view, never
  copied to find its one tag;
* the caller runs it on a worker thread, off the event loop.
"""

import re
import struct
import zlib
from typing import Iterator, List, Optional, Union

from loguru import logger

from app.core.error_codes import CodedHTTPException, ErrorCode

UNREADABLE = "We couldn't read this photo. Save it again and retry."

#: The EXIF tag holding the orientation.
ORIENTATION_TAG = 0x0112

# --------------------------------------------------------------------------
# JPEG
# --------------------------------------------------------------------------

_SOI = 0xD8
_EOI = 0xD9
_SOS = 0xDA
_APP0 = 0xE0
_APP1 = 0xE1
_APP2 = 0xE2
_APP14 = 0xEE
_COM = 0xFE

_FRAME_HEADERS = frozenset(
    [0xC0, 0xC1, 0xC2, 0xC3, 0xC5, 0xC6, 0xC7, 0xC9, 0xCA, 0xCB, 0xCD, 0xCE, 0xCF]
)
#: Segments that describe the image itself, kept wherever they appear:
#: SOF0-3, 5-7, 9-11, 13-15; DHT; DAC; DQT; DNL; DRI; DHP; EXP.
_STRUCTURE = _FRAME_HEADERS | {0xC4, 0xCC, 0xDB, 0xDC, 0xDD, 0xDE, 0xDF}

#: The most markers a JPEG may hold. A camera's photo has a few dozen; the
#: most a 10 MB file needs is about 255 ICC chunks, some 160 extended-XMP
#: segments and a progressive file's scans and tables, all far below this.
MAX_JPEG_SEGMENTS = 4096
#: The most chunks a PNG may hold. libpng writes its image data in 8 KB
#: IDAT chunks, about 1,300 for 10 MB; this leaves room for an encoder
#: writing chunks a sixteenth that size, or an APNG of many frames.
MAX_PNG_CHUNKS = 16384

#: A run of fill bytes, crossed in one step.
_FILL = re.compile(rb"\xff+")
#: The end of a scan: an 0xFF followed by a marker code, that is, by
#: anything but a stuffed zero (FF00), a restart marker (FFD0-FFD7) or
#: another 0xFF (a fill byte, which the match moves past). A single literal
#: byte leading the pattern lets the engine search for it in C, so the
#: search is linear whatever the scan holds.
_SCAN_END = re.compile(rb"\xff[^\x00\xd0-\xd7\xff]")

_JFIF = b"JFIF\x00"
_EXIF = b"Exif\x00\x00"
_ICC = b"ICC_PROFILE\x00"
_ADOBE = b"Adobe"
#: A JFIF APP0 payload with no thumbnail: identifier, version, units,
#: X and Y density, and a 0x0 thumbnail.
_JFIF_LENGTH = 14


class _Unreadable(Exception):
    """Internal: the walk cannot continue. *reason* is a fixed label, logged
    in place of anything from the file."""

    def __init__(self, reason: str):
        super().__init__(reason)
        self.reason = reason


def _refusal(reason: str) -> CodedHTTPException:
    # Only the fixed label: anything more would describe the member's file.
    logger.warning("Photo refused while removing its metadata: {}", reason)
    return CodedHTTPException(
        status_code=400,
        detail=UNREADABLE,
        error_code=ErrorCode.UPLD_TYPE_NOT_ALLOWED,
    )


def _segment(marker: int, payload: bytes) -> bytes:
    return b"\xff" + bytes([marker]) + struct.pack(">H", len(payload) + 2) + payload


def _orientation_from_tiff(tiff: Union[bytes, memoryview]) -> Optional[int]:
    """The Orientation in IFD0 of a TIFF-structured EXIF block, or None.
    Never raises: a damaged EXIF has no orientation."""
    if len(tiff) < 8:
        return None
    order = tiff[:2]
    if order == b"II":
        endian = "<"
    elif order == b"MM":
        endian = ">"
    else:
        return None
    try:
        magic, ifd = struct.unpack_from(endian + "HI", tiff, 2)
        if magic != 42 or ifd + 2 > len(tiff):
            return None
        (count,) = struct.unpack_from(endian + "H", tiff, ifd)
        for index in range(count):
            entry = ifd + 2 + 12 * index
            if entry + 12 > len(tiff):
                return None
            tag, kind, number = struct.unpack_from(endian + "HHI", tiff, entry)
            if tag != ORIENTATION_TAG:
                continue
            # SHORT, one value, held in the first two bytes of the field.
            if kind != 3 or number != 1:
                return None
            (value,) = struct.unpack_from(endian + "H", tiff, entry + 8)
            return value if 1 <= value <= 8 else None
    except struct.error:
        return None
    return None


def _orientation_tiff(orientation: int) -> bytes:
    """A big-endian TIFF block with IFD0 holding only the orientation."""
    return (
        b"MM\x00\x2a"
        + struct.pack(">I", 8)
        + struct.pack(">H", 1)
        + struct.pack(">HHIHH", ORIENTATION_TAG, 3, 1, orientation, 0)
        + struct.pack(">I", 0)
    )


def _jfif(data: bytes, start: int, end: int) -> bytes:
    """The APP0 JFIF segment whose payload is ``data[start:end]``, without
    a thumbnail."""
    if end - start < _JFIF_LENGTH:
        raise _Unreadable("jpeg-short-jfif")
    return _segment(_APP0, data[start : start + _JFIF_LENGTH - 2] + b"\x00\x00")


def _keep_app(marker: int, data: bytes, start: int) -> bool:
    if marker == _APP2:
        return data.startswith(_ICC, start)
    if marker == _APP14:
        return data.startswith(_ADOBE, start)
    return False


def _marker_at(data: bytes, pos: int) -> tuple[int, int, int]:
    """The marker at *pos*, after any fill bytes: ``(marker, where its 0xFF
    is, where its length starts)``."""
    fill = _FILL.match(data, pos)
    if fill is None:
        raise _Unreadable("jpeg-expected-marker")
    at = fill.end()
    if at >= len(data):
        raise _Unreadable("jpeg-truncated")
    marker = data[at]
    if marker == 0x00:
        raise _Unreadable("jpeg-expected-marker")
    return marker, at - 1, at + 1


def _segment_end(data: bytes, pos: int) -> int:
    """Where the segment whose two-byte length starts at *pos* ends."""
    if pos + 2 > len(data):
        raise _Unreadable("jpeg-truncated")
    length = int.from_bytes(data[pos : pos + 2], "big")
    if length < 2:
        raise _Unreadable("jpeg-bad-length")
    end = pos + length
    if end > len(data):
        raise _Unreadable("jpeg-segment-past-end")
    return end


def _scan_end(data: bytes, pos: int) -> int:
    """Where the entropy-coded data starting at *pos* ends: the 0xFF of the
    marker that follows it. Fill bytes before that marker stay with the
    scan, which a decoder skips; FF00 and FFD0-FFD7 belong to it."""
    found = _SCAN_END.search(data, pos)
    if found is None:
        raise _Unreadable("jpeg-no-eoi")
    return found.start()


def _strip_jpeg(data: bytes) -> bytes:
    if len(data) < 4 or data[0] != 0xFF or data[1] != _SOI:
        raise _Unreadable("jpeg-no-soi")
    view = memoryview(data)
    # Views of the input, and the few short segments rewritten here; joined
    # once at the end.
    header: List[Union[bytes, memoryview]] = []
    body: List[Union[bytes, memoryview]] = []
    orientation: Optional[int] = None
    jfif_first = False
    seen_frame = False
    seen_scan = False
    segments = 0
    pos = 2
    while True:
        marker, at, pos = _marker_at(data, pos)
        segments += 1
        if segments > MAX_JPEG_SEGMENTS:
            raise _Unreadable("jpeg-too-many-segments")
        if marker == _EOI:
            if not seen_scan:
                raise _Unreadable("jpeg-no-sos")
            body.append(b"\xff\xd9")
            break
        if marker == _SOI or marker == 0x01 or 0xD0 <= marker <= 0xD7:
            # A second SOI, TEM, or a restart outside a scan.
            raise _Unreadable("jpeg-misplaced-marker")
        end = _segment_end(data, pos)
        payload = pos + 2
        out = body if seen_scan else header
        if marker == _SOS:
            if not seen_frame:
                raise _Unreadable("jpeg-sos-before-frame")
            seen_scan = True
            pos = _scan_end(data, end)
            body.append(view[at:pos])
        elif marker in _STRUCTURE:
            if marker in _FRAME_HEADERS:
                seen_frame = True
            out.append(view[at:end])
            pos = end
        elif marker == _APP0:
            if not seen_scan and data.startswith(_JFIF, payload):
                jfif_first = jfif_first or not header
                header.append(_jfif(data, payload, end))
            pos = end
        elif marker == _APP1:
            if (
                orientation is None
                and not seen_scan
                and data.startswith(_EXIF, payload)
            ):
                orientation = _orientation_from_tiff(
                    bytes(view[payload + len(_EXIF) : end])
                )
            pos = end
        elif _APP0 <= marker <= 0xEF:
            if not seen_scan and _keep_app(marker, data, payload):
                header.append(view[at:end])
            pos = end
        elif marker == _COM:
            pos = end
        else:
            raise _Unreadable("jpeg-unknown-marker")
    if orientation is not None and orientation != 1:
        exif = _segment(_APP1, _EXIF + _orientation_tiff(orientation))
        header.insert(1 if jfif_first else 0, exif)
    return b"".join([b"\xff\xd8", *header, *body])


# --------------------------------------------------------------------------
# PNG
# --------------------------------------------------------------------------

PNG_SIGNATURE = b"\x89PNG\r\n\x1a\n"

#: The chunks a stored PNG may carry: the image, and how to show it.
PNG_KEPT_CHUNKS = frozenset(
    {
        b"IHDR",
        b"PLTE",
        b"IDAT",
        b"IEND",
        b"tRNS",
        b"gAMA",
        b"cHRM",
        b"sRGB",
        b"iCCP",
        b"sBIT",
        b"bKGD",
        b"pHYs",
        b"cICP",
        b"mDCv",
        b"cLLi",
        b"acTL",
        b"fcTL",
        b"fdAT",
    }
)
#: The PNG specification's ceiling on a chunk's length.
_PNG_MAX_CHUNK = 2**31 - 1


def _chunk(kind: bytes, payload: bytes) -> bytes:
    return (
        struct.pack(">I", len(payload))
        + kind
        + payload
        + struct.pack(">I", zlib.crc32(kind + payload) & 0xFFFFFFFF)
    )


def _strip_png(data: bytes) -> bytes:
    if not data.startswith(PNG_SIGNATURE):
        raise _Unreadable("png-bad-signature")
    view = memoryview(data)
    kept: List[Union[bytes, memoryview]] = []
    orientation: Optional[int] = None
    pos = len(PNG_SIGNATURE)
    end = len(data)
    chunks = 0
    while True:
        chunks += 1
        if chunks > MAX_PNG_CHUNKS:
            raise _Unreadable("png-too-many-chunks")
        if pos + 12 > end:
            raise _Unreadable("png-no-iend")
        (length,) = struct.unpack_from(">I", data, pos)
        kind = data[pos + 4 : pos + 8]
        if length > _PNG_MAX_CHUNK:
            raise _Unreadable("png-bad-length")
        # ASCII letters only; bytes.isalpha() checks exactly that, in C.
        if not kind.isalpha():
            raise _Unreadable("png-bad-chunk-type")
        payload_end = pos + 8 + length
        if payload_end + 4 > end:
            raise _Unreadable("png-chunk-past-end")
        (crc,) = struct.unpack_from(">I", data, payload_end)
        if zlib.crc32(view[pos + 4 : payload_end]) & 0xFFFFFFFF != crc:
            raise _Unreadable("png-bad-crc")
        if not kept and kind != b"IHDR":
            raise _Unreadable("png-ihdr-not-first")
        if kind in PNG_KEPT_CHUNKS:
            kept.append(view[pos : payload_end + 4])
        elif kind == b"eXIf" and orientation is None:
            # A view, not a copy: only one tag is read from a block that may
            # be as large as the upload.
            orientation = _orientation_from_tiff(view[pos + 8 : payload_end])
        pos = payload_end + 4
        if kind == b"IEND":
            break
    if orientation is not None and orientation != 1:
        # Straight after IHDR: eXIf must come before the image data.
        kept.insert(1, _chunk(b"eXIf", _orientation_tiff(orientation)))
    return b"".join([PNG_SIGNATURE, *kept])


# --------------------------------------------------------------------------
# WebP
# --------------------------------------------------------------------------

_RIFF = b"RIFF"
_WEBP = b"WEBP"
_VP8 = b"VP8 "
_VP8L = b"VP8L"
_VP8X = b"VP8X"
_ANMF = b"ANMF"
#: The chunks a stored WebP may carry at its top level: the image, its
#: alpha, its animation and its colour profile.
WEBP_KEPT_CHUNKS = frozenset({_VP8, _VP8L, b"ALPH", b"ANIM", b"ICCP"})
_ANIM = b"ANIM"
_ICCP = b"ICCP"
#: An ANIM payload: background colour and loop count.
_ANIM_LENGTH = 6
_VP8X_ICC = 0x20
#: The chunks an animation frame may carry after its 16-byte header.
_WEBP_FRAME_CHUNKS = frozenset({_VP8, _VP8L, b"ALPH"})
#: VP8X flags for EXIF and XMP.
_VP8X_EXIF = 0x08
_VP8X_XMP = 0x04
#: The VP8X payload: flags, three reserved bytes, the canvas width and
#: height less one in three bytes each.
_VP8X_LENGTH = 10
#: An ANMF header: position, size, duration and flags.
_ANMF_HEADER = 16
#: The most chunks a WebP may hold, its frames' chunks included. An
#: animation has two or three per frame; this allows thousands of frames.
MAX_WEBP_CHUNKS = 16384

_RiffChunk = tuple[bytes, int, int, int, int]


def _riff_chunks(
    data: bytes, pos: int, end: int, budget: List[int]
) -> List[_RiffChunk]:
    """The chunks between *pos* and *end*, each as ``(kind, where it starts,
    where its payload starts, where its payload ends, where it ends)``. A
    chunk's payload is padded to an even length; the padding is part of the
    chunk and must be there."""
    chunks: List[_RiffChunk] = []
    while pos < end:
        budget[0] -= 1
        if budget[0] < 0:
            raise _Unreadable("webp-too-many-chunks")
        if pos + 8 > end:
            raise _Unreadable("webp-chunk-past-end")
        (size,) = struct.unpack_from("<I", data, pos + 4)
        payload = pos + 8
        payload_end = payload + size
        chunk_end = payload_end + (size & 1)
        if chunk_end > end:
            raise _Unreadable("webp-chunk-past-end")
        chunks.append((data[pos : pos + 4], pos, payload, payload_end, chunk_end))
        pos = chunk_end
    return chunks


def _riff_header(kind: bytes, size: int) -> bytes:
    return kind + struct.pack("<I", size)


def _webp_frame(data: bytes, view: memoryview, chunk: _RiffChunk, budget: List[int]):
    """An ANMF chunk without what its frame carries beyond the image: its
    parts, and their length."""
    _, _, payload, payload_end, _ = chunk
    if payload_end - payload < _ANMF_HEADER:
        raise _Unreadable("webp-short-frame")
    parts: List[Union[bytes, memoryview]] = [view[payload : payload + _ANMF_HEADER]]
    has_image = False
    for kind, start, _, _, end in _riff_chunks(
        data, payload + _ANMF_HEADER, payload_end, budget
    ):
        if kind in _WEBP_FRAME_CHUNKS:
            has_image = has_image or kind != b"ALPH"
            parts.append(view[start:end])
    if not has_image:
        raise _Unreadable("webp-frame-without-image")
    size = sum(len(part) for part in parts)
    # The frame's chunks are each padded, so its payload is even.
    return [_riff_header(_ANMF, size), *parts], size + 8


def _strip_webp(data: bytes) -> bytes:
    if len(data) < 12 or not data.startswith(_RIFF) or data[8:12] != _WEBP:
        raise _Unreadable("webp-bad-signature")
    (riff_size,) = struct.unpack_from("<I", data, 4)
    end = 8 + riff_size
    if riff_size < 4 or end > len(data):
        raise _Unreadable("webp-riff-past-end")
    if riff_size & 1:
        raise _Unreadable("webp-odd-riff-size")
    view = memoryview(data)
    budget = [MAX_WEBP_CHUNKS]
    chunks = _riff_chunks(data, 12, end, budget)
    if not chunks or chunks[0][0] not in (_VP8, _VP8L, _VP8X):
        raise _Unreadable("webp-image-not-first")
    vp8x: Optional[_RiffChunk] = None
    kept: List[Union[bytes, memoryview]] = []
    size = 0
    has_image = False
    orientation: Optional[int] = None
    seen_exif = False
    seen_iccp = False
    icc_kept = False
    for index, chunk in enumerate(chunks):
        kind, start, payload, payload_end, chunk_end = chunk
        if kind == _VP8X:
            if index:
                raise _Unreadable("webp-misplaced-vp8x")
            if payload_end - payload != _VP8X_LENGTH:
                raise _Unreadable("webp-bad-vp8x")
            vp8x = chunk
        elif kind == _ANMF:
            parts, length = _webp_frame(data, view, chunk, budget)
            kept.extend(parts)
            size += length
            has_image = True
        elif kind == _ANIM:
            # Rebuilt from its six bytes, as a GIF's loop extension is from
            # its loop count: nothing rides along under the name.
            if payload_end - payload < _ANIM_LENGTH:
                raise _Unreadable("webp-short-anim")
            kept += [
                _riff_header(_ANIM, _ANIM_LENGTH),
                view[payload : payload + _ANIM_LENGTH],
            ]
            size += 8 + _ANIM_LENGTH
        elif kind == _ICCP:
            # libwebp reads the first ICCP only, and only when VP8X flags
            # one. That chunk is kept when it is an ICC profile; every later
            # one goes, so a malformed duplicate cannot disable it and a
            # valid one cannot stand in for a first that failed.
            if not seen_iccp:
                seen_iccp = True
                if (
                    vp8x is not None
                    and data[vp8x[2]] & _VP8X_ICC
                    and _is_icc_header(data, payload, payload_end - payload)
                ):
                    kept.append(view[start:chunk_end])
                    size += chunk_end - start
                    icc_kept = True
        elif kind in WEBP_KEPT_CHUNKS:
            has_image = has_image or kind in (_VP8, _VP8L)
            kept.append(view[start:chunk_end])
            size += chunk_end - start
        elif kind == b"EXIF" and not seen_exif:
            seen_exif = True
            # libwebp reads the first EXIF chunk only, and only when VP8X
            # says one is there; a decoder that never applied an orientation
            # must not be handed one now.
            if vp8x is None or not data[vp8x[2]] & _VP8X_EXIF:
                continue
            # The container holds raw TIFF; some writers keep JPEG's prefix.
            # Read through a view, not a copy, as for a PNG's eXIf.
            if data.startswith(_EXIF, payload, payload_end):
                payload += len(_EXIF)
            orientation = _orientation_from_tiff(view[payload:payload_end])
    if not has_image:
        raise _Unreadable("webp-no-image")
    head: List[Union[bytes, memoryview]] = []
    tail: List[bytes] = []
    if vp8x is not None:
        payload = vp8x[2]
        flags = data[payload] & ~(_VP8X_EXIF | _VP8X_XMP)
        if not icc_kept:
            flags &= ~_VP8X_ICC
        # Only an extended file can carry EXIF: a simple one's orientation,
        # which no decoder reads, is dropped with the rest.
        if orientation is not None and orientation != 1:
            flags |= _VP8X_EXIF
            exif = _orientation_tiff(orientation)
            # After the image data, where the specification puts it.
            tail = [_riff_header(b"EXIF", len(exif)), exif + b"\x00" * (len(exif) & 1)]
        head = [
            _riff_header(_VP8X, _VP8X_LENGTH),
            bytes([flags]),
            view[payload + 1 : payload + _VP8X_LENGTH],
        ]
    total = 4 + sum(len(part) for part in head) + size + sum(len(p) for p in tail)
    return b"".join([_RIFF, struct.pack("<I", total), _WEBP, *head, *kept, *tail])


# --------------------------------------------------------------------------
# GIF
# --------------------------------------------------------------------------

_GIF_SIGNATURES = (b"GIF87a", b"GIF89a")
_GIF_IMAGE = 0x2C
_GIF_EXTENSION = 0x21
_GIF_TRAILER = 0x3B
_GIF_GRAPHIC_CONTROL = 0xF9
_GIF_PLAIN_TEXT = 0x01
_GIF_APPLICATION = 0xFF
#: Application extensions a stored GIF may carry, each rebuilt or checked
#: rather than copied: how many times it loops, and its colour profile. XMP
#: and every other one are dropped.
_GIF_LOOPS = frozenset({b"NETSCAPE2.0", b"ANIMEXTS1.0"})
_GIF_ICC = b"ICCRGBG1012"
#: The most top-level blocks (frames, extensions) a GIF may hold. An
#: animation has two or three per frame; this allows ten thousand frames. It
#: also bounds the views the walk keeps of the input, a few MB at most.
MAX_GIF_BLOCKS = 2**15
#: The most data sub-blocks. An encoder fills each to 255 bytes, so 64 MB of
#: image data is about 263,000; a flood of one-byte sub-blocks is refused.
MAX_GIF_SUB_BLOCKS = 2**19
#: Where an ICC profile header says "acsp", and its least possible size.
_ICC_SIGNATURE_AT = 36
_ICC_HEADER = 128


def _colour_table_end(data: bytes, packed_at: int, after: int) -> int:
    packed = data[packed_at]
    return after + (3 * 2 ** ((packed & 7) + 1) if packed & 0x80 else 0)


def _sub_blocks_end(data: bytes, pos: int, budget: List[int]) -> int:
    """Where the sub-blocks starting at *pos* end, after their terminator."""
    length = len(data)
    while True:
        if pos >= length:
            raise _Unreadable("gif-block-past-end")
        size = data[pos]
        pos += 1
        if size == 0:
            return pos
        budget[0] -= 1
        if budget[0] < 0:
            raise _Unreadable("gif-too-many-blocks")
        pos += size


def _sub_blocks(data: bytes, pos: int, end: int) -> Iterator[tuple[int, int]]:
    """``(where its data starts, its size)`` for each sub-block between *pos*
    and *end*, already walked by :func:`_sub_blocks_end`."""
    while pos < end and data[pos]:
        yield pos + 1, data[pos]
        pos += data[pos] + 1


def _gif_loop(data: bytes, identifier: bytes, pos: int, end: int) -> Optional[bytes]:
    """The loop extension rebuilt from its loop sub-block alone, or None when
    it has none. Anything else it carries is dropped with the rest."""
    for start, size in _sub_blocks(data, pos, end):
        if size == 3 and data[start] == 0x01:
            return (
                b"\x21\xff\x0b"
                + identifier
                + b"\x03\x01"
                + data[start + 1 : start + 3]
                + b"\x00"
            )
    return None


def _is_icc_header(data: bytes, first: int, total: int) -> bool:
    """Whether *total* bytes of ICC profile start at *first*: the header's
    size is the whole and its signature is "acsp". Only the header is
    checked; a profile that passes is kept verbatim, as in a JPEG or PNG."""
    if total < _ICC_HEADER:
        return False
    (declared,) = struct.unpack_from(">I", data, first)
    return declared == total and data.startswith(b"acsp", first + _ICC_SIGNATURE_AT)


def _is_icc_profile(data: bytes, pos: int, end: int) -> bool:
    """Whether the sub-blocks between *pos* and *end* hold an ICC profile:
    its first sub-block carries the header, whose size is the whole of the
    data and whose signature is "acsp". Anything else under the profile's
    name is dropped."""
    # Walked, never listed: a block of one-byte sub-blocks would otherwise
    # cost a tuple per two bytes of input.
    spans = _sub_blocks(data, pos, end)
    first, total = next(spans, (0, 0))
    if total < _ICC_SIGNATURE_AT + 4:
        return False
    total += sum(size for _, size in spans)
    return _is_icc_header(data, first, total)


def _strip_gif(data: bytes) -> bytes:
    if len(data) < 13 or data[:6] not in _GIF_SIGNATURES:
        raise _Unreadable("gif-bad-signature")
    pos = _colour_table_end(data, 10, 13)
    length = len(data)
    if pos > length:
        raise _Unreadable("gif-header-past-end")
    view = memoryview(data)
    # Kept ranges of the input, merged where they touch so a run of frames is
    # one view, and the few blocks rebuilt here; joined once at the end.
    kept: List[Union[List[int], bytes]] = [[0, pos]]

    def keep(start: int, end: int) -> None:
        last = kept[-1]
        if isinstance(last, list) and last[1] == start:
            last[1] = end
        else:
            kept.append([start, end])

    blocks = MAX_GIF_BLOCKS
    sub_blocks = [MAX_GIF_SUB_BLOCKS]
    # Graphic controls wait, in order, for the image they apply to. Pillow,
    # ffmpeg and browsers give a plain-text block's control to the next
    # image, and Pillow carries an earlier control's transparency past a
    # later one that sets none, so every control before an image is kept:
    # a decoder then sees the sequence it saw, less the dropped blocks.
    controls: List[Union[tuple[int, int], bytes]] = []
    images = 0
    while True:
        if pos >= length:
            raise _Unreadable("gif-no-trailer")
        blocks -= 1
        if blocks < 0:
            raise _Unreadable("gif-too-many-blocks")
        introducer = data[pos]
        if introducer == _GIF_TRAILER:
            kept.append(b";")
            break
        if introducer == _GIF_IMAGE:
            if pos + 10 > length:
                raise _Unreadable("gif-block-past-end")
            # The descriptor, any local colour table, the LZW code size.
            start = _colour_table_end(data, pos + 9, pos + 10) + 1
            end = _sub_blocks_end(data, start, sub_blocks)
            for control in controls:
                if isinstance(control, tuple):
                    keep(*control)
                else:
                    kept.append(control)
            controls = []
            keep(pos, end)
            images += 1
        elif introducer == _GIF_EXTENSION:
            if pos + 2 > length:
                raise _Unreadable("gif-block-past-end")
            label = data[pos + 1]
            end = _sub_blocks_end(data, pos + 2, sub_blocks)
            if label == _GIF_GRAPHIC_CONTROL:
                # One 4-byte sub-block: anything after its four bytes is
                # dropped, so nothing rides along under its name. A longer
                # first sub-block is cut to the four bytes Pillow reads from
                # it; one too short to hold them is dropped.
                if data[pos + 2] >= 4:
                    if end == pos + 8:
                        controls.append((pos, end))
                    else:
                        controls.append(
                            b"\x21\xf9\x04" + bytes(view[pos + 3 : pos + 7]) + b"\x00"
                        )
            elif label == _GIF_APPLICATION and data[pos + 2] == 11:
                identifier = data[pos + 3 : pos + 14]
                if identifier in _GIF_LOOPS:
                    loop = _gif_loop(data, identifier, pos + 14, end)
                    if loop is not None:
                        kept.append(loop)
                elif identifier == _GIF_ICC and _is_icc_profile(data, pos + 14, end):
                    keep(pos, end)
            # Plain text, comments, XMP, every other application and unknown
            # labels go.
        else:
            raise _Unreadable("gif-unknown-block")
        pos = end
    if not images:
        raise _Unreadable("gif-no-image")
    return b"".join(
        view[part[0] : part[1]] if isinstance(part, list) else part for part in kept
    )


# --------------------------------------------------------------------------
# Entry point
# --------------------------------------------------------------------------

_STRIPPERS = {
    "image/jpeg": _strip_jpeg,
    "image/png": _strip_png,
    "image/webp": _strip_webp,
    "image/gif": _strip_gif,
}

#: The detected types this module rewrites.
STRIPPABLE_TYPES = frozenset(_STRIPPERS)


def strip_photo_metadata(content: bytes, mime_type: str) -> bytes:
    """*content*, a JPEG, PNG, WebP or GIF by its detected *mime_type*,
    without its metadata and with its compressed image data unchanged; or a
    400 when it cannot be walked."""
    strip = _STRIPPERS.get(mime_type)
    if strip is None:
        raise ValueError(f"Not a JPEG, PNG, WebP or GIF: {mime_type}")
    try:
        return strip(content)
    except _Unreadable as unreadable:
        raise _refusal(unreadable.reason) from None
