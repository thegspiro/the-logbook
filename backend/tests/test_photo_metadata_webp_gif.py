"""WebP and GIF images lose their metadata, and none of their pixels.

Owner decision of 2026-12-09, extending the JPEG and PNG one of 2026-12-02
(``test_photo_metadata.py``): a WebP or GIF a member uploads is stored
without its location or other metadata, and is not re-compressed. Pinned,
without a database:

* every frame decodes to exactly the same pixels, and the compressed image
  data is copied byte for byte;
* nothing of the GPS, XMP, comments, private chunks or extensions, or what
  follows the file, survives: the raw output is searched for each one;
* the colour profile, the animation (frames, timing, loop) and a minimal
  orientation are kept; a WebP's extended header says what is left;
* a file that already carries no metadata comes out unchanged;
* a file that cannot be walked is refused with a 400, and a few hundred
  one-byte mutations of each fixture give only a result or that 400;
* a crafted file of millions of tiny chunks, blocks or sub-blocks is
  refused quickly, and a large legal one is walked quickly in one copy.

The fixtures were written by ``fixtures/photo-metadata/generate.py``:

* ``everything.webp`` (48x32, lossy): VP8X, an sRGB ICCP, EXIF with
  Orientation 6 and a GPS IFD, XMP with GPS, a private ``PRVT`` chunk, and
  bytes after the RIFF;
* ``animated.webp`` (16x16, two lossless frames): VP8X, ANIM, ANMF, EXIF
  with GPS and Orientation 6, and a private chunk inside the first frame;
* ``simple.webp`` (12x8, lossless): VP8L alone, no metadata;
* ``everything.gif`` (24x16, 32 colours): a comment, XMP and a private
  application extension, an ICC application extension, a plain-text block
  with its own graphic control, and bytes after the trailer;
* ``animated.gif`` (16x16, two frames): NETSCAPE2.0 looping, graphic
  controls, and a comment.
"""

import io
import random
import struct
import time
from pathlib import Path

import pytest
from PIL import Image, ImageSequence

from app.core.error_codes import CodedHTTPException
from app.utils.mime_validation import detect_mime_type
from app.utils.photo_metadata import (
    MAX_GIF_BLOCKS,
    STRIPPABLE_TYPES,
    UNREADABLE,
    strip_photo_metadata,
)
from tests.test_photo_metadata import TEN_MB, _measured, _outcome, _png_chunk

pytestmark = pytest.mark.unit

FIXTURES = Path(__file__).parent / "fixtures" / "photo-metadata"
WEBPS = ["everything.webp", "animated.webp", "simple.webp"]
GIFS = ["everything.gif", "animated.gif"]
ALL = WEBPS + GIFS
LATITUDE_SECONDS = struct.pack(">II", 2117, 100)
LONGITUDE_SECONDS = struct.pack("<II", 4391, 100)
#: Bytes that only the metadata carries.
LEFTOVERS = [
    b"GPS",
    b"MARKER",
    b"http://ns.adobe.com",
    b"XMP ",
    b"XMP DataXMP",
    b"PRVT",
    b"NEST",
    b"PRIVATEXYZ1",
    b"TestCam",
    LATITUDE_SECONDS,
    LONGITUDE_SECONDS,
]


def _fixture(name: str) -> bytes:
    return (FIXTURES / name).read_bytes()


def _mime(name: str) -> str:
    return "image/webp" if name.endswith(".webp") else "image/gif"


def _strip(name: str) -> bytes:
    return strip_photo_metadata(_fixture(name), _mime(name))


def _frames(content: bytes) -> tuple:
    """Every frame as a viewer paints it, in RGBA, with its delay."""
    image = Image.open(io.BytesIO(content))
    return tuple(
        (frame.size, frame.info.get("duration"), frame.convert("RGBA").tobytes())
        for frame in ImageSequence.Iterator(image)
    )


def _riff_chunks(webp: bytes, start: int = 12, end: int | None = None) -> list:
    """``(kind, payload)`` for each chunk between *start* and *end*."""
    end = len(webp) if end is None else end
    pos, out = start, []
    while pos < end:
        kind = webp[pos : pos + 4]
        (size,) = struct.unpack_from("<I", webp, pos + 4)
        out.append((kind, webp[pos + 8 : pos + 8 + size]))
        pos += 8 + size + (size & 1)
    return out


def _riff(chunks: list) -> bytes:
    body = b"WEBP" + b"".join(
        k + struct.pack("<I", len(p)) + p + b"\x00" * (len(p) & 1) for k, p in chunks
    )
    return b"RIFF" + struct.pack("<I", len(body)) + body


def _gif_blocks(gif: bytes) -> list[tuple[str, bytes]]:
    """``(kind, raw bytes)`` for each block after the header and global
    colour table: ``image``, ``ext-XX`` (XX the label in hex) or
    ``trailer``."""
    packed = gif[10]
    pos = 13 + (3 * 2 ** ((packed & 7) + 1) if packed & 0x80 else 0)
    out = []
    while True:
        start = pos
        if gif[pos] == 0x3B:
            out.append(("trailer", gif[pos : pos + 1]))
            return out
        if gif[pos] == 0x2C:
            local = gif[pos + 9]
            pos += 10 + (3 * 2 ** ((local & 7) + 1) if local & 0x80 else 0) + 1
            kind = "image"
        else:
            kind = f"ext-{gif[pos + 1]:02x}"
            pos += 2
        while gif[pos]:
            pos += gif[pos] + 1
        pos += 1
        out.append((kind, gif[start:pos]))


def _clean(fmt: str, **options) -> bytes:
    out = io.BytesIO()
    Image.new("RGB", (16, 12), (10, 120, 200)).save(out, format=fmt, **options)
    return out.getvalue()


def test_both_formats_are_stripped():
    assert {"image/webp", "image/gif"} <= STRIPPABLE_TYPES
    for name in ALL:
        assert detect_mime_type(_fixture(name)) == _mime(name)


class TestPixelsAreUnchanged:
    @pytest.mark.parametrize("name", ALL)
    def test_every_frame_decodes_identically(self, name):
        assert _frames(_strip(name)) == _frames(_fixture(name))

    @pytest.mark.parametrize("name", WEBPS)
    def test_a_webps_image_data_is_copied_byte_for_byte(self, name):
        def image_data(webp):
            out = []
            for kind, payload in _riff_chunks(webp):
                if kind == b"ANMF":
                    out += [
                        (k, p)
                        for k, p in _riff_chunks(payload, 16)
                        if k in (b"VP8 ", b"VP8L", b"ALPH")
                    ]
                    out.append((b"frame-header", payload[:16]))
                elif kind in (b"VP8 ", b"VP8L", b"ALPH", b"ANIM"):
                    out.append((kind, payload))
            return out

        assert image_data(_strip(name)) == image_data(_fixture(name))

    @pytest.mark.parametrize("name", GIFS)
    def test_a_gifs_frames_are_copied_byte_for_byte(self, name):
        def images(gif):
            return [raw for kind, raw in _gif_blocks(gif) if kind == "image"]

        original, stripped = _fixture(name), _strip(name)
        assert images(stripped) == images(original)
        # The header, screen descriptor and global colour table too.
        head = 13 + 3 * 2 ** ((original[10] & 7) + 1)
        assert stripped[:head] == original[:head]


class TestMetadataIsGone:
    @pytest.mark.parametrize("name", ALL)
    def test_nothing_of_the_metadata_remains(self, name):
        stripped = _strip(name)
        for leftover in LEFTOVERS + [b"TRAILER", b"COMMENT", b"PLAINTEXT"]:
            assert leftover not in stripped, leftover

    @pytest.mark.parametrize("name", ["everything.webp", "animated.webp"])
    def test_a_webp_keeps_only_its_image_chunks_and_a_minimal_exif(self, name):
        stripped = _strip(name)
        kinds = [k for k, _ in _riff_chunks(stripped)]
        assert set(kinds) <= {
            b"VP8X",
            b"ICCP",
            b"ANIM",
            b"ANMF",
            b"ALPH",
            b"VP8 ",
            b"VP8L",
            b"EXIF",
        }
        assert kinds[0] == b"VP8X"
        assert kinds[-1] == b"EXIF"
        for kind, payload in _riff_chunks(stripped):
            if kind == b"ANMF":
                assert {k for k, _ in _riff_chunks(payload, 16)} <= {
                    b"ALPH",
                    b"VP8 ",
                    b"VP8L",
                }
        exif = Image.open(io.BytesIO(stripped)).getexif()
        assert dict(exif) == {0x0112: 6}
        assert len(exif.get_ifd(0x8825)) == 0

    @pytest.mark.parametrize("name", ["everything.webp", "animated.webp"])
    def test_the_extended_header_says_what_is_left(self, name):
        original, stripped = _fixture(name), _strip(name)
        before = _riff_chunks(original)[0][1]
        after = _riff_chunks(stripped)[0][1]
        # XMP cleared, EXIF set (the orientation), the rest as it was.
        assert after[0] == (before[0] & ~0x04) | 0x08
        assert after[1:] == before[1:]
        (size,) = struct.unpack_from("<I", stripped, 4)
        assert size == len(stripped) - 8

    def test_a_gif_keeps_its_frames_controls_loop_and_colour_profile(self):
        kinds = [kind for kind, _ in _gif_blocks(_strip("everything.gif"))]
        # The ICC application extension, then the frame with the graphic
        # control that stood before the plain-text block: a decoder applies it
        # to the next image. XMP, the private extension, the comment and the
        # plain-text block are gone.
        assert kinds == ["ext-ff", "ext-f9", "image", "trailer"]
        assert b"ICCRGBG1012" in _strip("everything.gif")
        animated = _gif_blocks(_strip("animated.gif"))
        assert [k for k, _ in animated].count("image") == 2
        assert [k for k, _ in animated].count("ext-f9") == 2
        assert b"NETSCAPE2.0" in _strip("animated.gif")

    def test_a_plain_text_blocks_graphic_control_stays_for_the_next_frame(self):
        """Pillow, ffmpeg and browsers ignore a plain-text block and give its
        graphic control to the next image. Dropping the control with the
        block lost that frame's delay, and ffmpeg, which splits frames on
        graphic controls, saw one frame fewer."""
        images = [
            Image.new("RGB", (8, 8), colour) for colour in ("red", "lime", "blue")
        ]
        out = io.BytesIO()
        images[0].save(
            out,
            format="GIF",
            save_all=True,
            append_images=images[1:],
            duration=[100, 3000, 100],
            loop=0,
        )
        gif = out.getvalue()
        blocks = _gif_blocks(gif)
        controls = [i for i, (kind, _) in enumerate(blocks) if kind == "ext-f9"]
        # Between the second frame's graphic control (its 3000 ms delay makes
        # its bytes unique) and its image.
        control = blocks[controls[1]][1]
        offset = gif.index(control) + len(control)
        text = b"\x21\x01\x0c" + bytes(12) + b"\x05HELLO\x00"
        gif = gif[:offset] + text + gif[offset:]
        stripped = strip_photo_metadata(gif, "image/gif")
        assert b"HELLO" not in stripped
        assert _frames(stripped) == _frames(gif)
        assert [f[1] for f in _frames(stripped)] == [100, 3000, 100]

    def test_every_graphic_control_before_a_frame_stays_in_order(self):
        """Pillow keeps a transparency set by an earlier graphic control when
        a later one, before the same image, sets only a delay. Keeping only
        the latest control made a pixel opaque that had decoded transparent;
        every control is kept, in order, so a decoder sees what it saw."""
        image = Image.new("P", (8, 8), 0)
        image.putpalette([0, 0, 0, 255, 0, 0] + [0] * 762)
        out = io.BytesIO()
        image.save(out, format="GIF")
        gif = out.getvalue()
        at = gif.index(b"\x2c", 13)
        transparent = b"\x21\xf9\x04\x01\x00\x00\x00\x00"
        timing_only = b"\x21\xf9\x04\x00\x0a\x00\x00\x00"
        text = b"\x21\x01\x0c" + bytes(12) + b"\x05HELLO\x00"
        crafted = gif[:at] + transparent + text + timing_only + gif[at:]
        stripped = strip_photo_metadata(crafted, "image/gif")
        assert b"HELLO" not in stripped
        assert _frames(stripped) == _frames(crafted)
        assert Image.open(io.BytesIO(crafted)).convert("RGBA").getpixel((0, 0))[3] == 0

    def test_a_graphic_control_keeps_only_its_four_bytes(self):
        """A graphic control is one 4-byte sub-block. Anything after its four
        bytes is dropped. A longer first sub-block is cut to four, which is
        what Pillow reads from it; one too short to hold them is dropped."""
        gif = _clean("GIF")
        at = gif.index(b"\x2c", 13)
        smuggled = b"GPS 38.8892N 77.1789W"
        control = b"\x21\xf9\x04\x00\x0a\x00\x00" + bytes([len(smuggled)]) + smuggled
        control += b"\x00"
        stripped = strip_photo_metadata(gif[:at] + control + gif[at:], "image/gif")
        assert smuggled not in stripped
        assert stripped == gif[:at] + b"\x21\xf9\x04\x00\x0a\x00\x00\x00" + gif[at:]
        longer = b"\x21\xf9\x06\x00\x0a\x00\x00GP\x00"
        assert strip_photo_metadata(gif[:at] + longer + gif[at:], "image/gif") == (
            gif[:at] + b"\x21\xf9\x04\x00\x0a\x00\x00\x00" + gif[at:]
        )
        short = b"\x21\xf9\x02\x00\x0a\x00"
        assert strip_photo_metadata(gif[:at] + short + gif[at:], "image/gif") == gif

    def test_a_kept_extension_keeps_only_what_it_is_kept_for(self):
        """The loop extension is rebuilt from its loop count, and an ICC
        block that is not an ICC profile is dropped: either could otherwise
        carry anything under a kept name."""
        gif = _clean("GIF")
        at = gif.index(b"\x2c", 13)
        smuggled = b"GPS 38.8892N 77.1789W"
        loop = (
            b"\x21\xff\x0bNETSCAPE2.0\x03\x01\x05\x00"
            + bytes([len(smuggled)])
            + smuggled
            + b"\x00"
        )
        anim = b"\x21\xff\x0bANIMEXTS1.0\x03\x01\x00\x00\x02\x09\x09\x00"
        fake_icc = b"\x21\xff\x0bICCRGBG1012" + bytes([len(smuggled)]) + smuggled
        fake_icc += b"\x00"
        stripped = strip_photo_metadata(
            gif[:at] + loop + anim + fake_icc + gif[at:], "image/gif"
        )
        assert smuggled not in stripped
        assert b"ICCRGBG1012" not in stripped
        assert b"\x21\xff\x0bNETSCAPE2.0\x03\x01\x05\x00\x00" in stripped
        assert b"\x21\xff\x0bANIMEXTS1.0\x03\x01\x00\x00\x00" in stripped
        assert b"\x09\x09" not in stripped
        assert Image.open(io.BytesIO(stripped)).info.get("loop") == 5

    def test_xmp_in_adobes_own_layout_is_removed(self):
        """Adobe writes the XMP packet raw, so each of its bytes reads as a
        sub-block length, then a 258-byte "magic trailer" (0x01, 0xFF down to
        0x00, and the terminator) that brings any such walk back to the
        terminator."""
        gif = _clean("GIF")
        at = gif.index(b"\x2c", 13)
        packet = b'<?xpacket begin=""?><x:xmpmeta xmlns:x="adobe:ns:meta/">'
        packet += b'GPSLatitude=38.8892N</x:xmpmeta><?xpacket end="w"?>'
        trailer = b"\x01" + bytes(range(255, -1, -1)) + b"\x00"
        xmp = b"\x21\xff\x0bXMP DataXMP" + packet + trailer
        stripped = strip_photo_metadata(gif[:at] + xmp + gif[at:], "image/gif")
        assert stripped == gif


class TestWhatIsKept:
    def test_the_colour_profile_is_kept(self):
        before = Image.open(io.BytesIO(_fixture("everything.webp")))
        after = Image.open(io.BytesIO(_strip("everything.webp")))
        assert before.info["icc_profile"]
        assert after.info.get("icc_profile") == before.info["icc_profile"]
        # Pillow does not read a GIF's profile: its block is compared whole.

        def profile(gif):
            return [
                raw
                for kind, raw in _gif_blocks(gif)
                if kind == "ext-ff" and raw[3:14] == b"ICCRGBG1012"
            ]

        (block,) = profile(_fixture("everything.gif"))
        assert profile(_strip("everything.gif")) == [block]

    @pytest.mark.parametrize("name", ["animated.webp", "animated.gif"])
    def test_the_animation_is_kept(self, name):
        before = Image.open(io.BytesIO(_fixture(name)))
        after = Image.open(io.BytesIO(_strip(name)))
        assert after.n_frames == before.n_frames == 2
        assert after.info.get("loop") == before.info.get("loop")
        durations = []
        for image in (before, after):
            durations.append([])
            for frame in ImageSequence.Iterator(image):
                durations[-1].append(frame.info.get("duration"))
        assert durations[0] == durations[1]
        # Pillow reports a GIF frame's delay; a WebP frame's sits in its ANMF
        # header, compared byte for byte in the image-data test.
        if name.endswith(".gif"):
            assert durations[0] == [100, 100]

    @pytest.mark.parametrize(
        ("content", "mime"),
        [
            (_fixture("simple.webp"), "image/webp"),
            (_clean("WEBP"), "image/webp"),
            (_clean("WEBP", lossless=True), "image/webp"),
            (_clean("GIF"), "image/gif"),
        ],
        ids=["simple-webp", "lossy-webp", "lossless-webp", "gif"],
    )
    def test_an_image_with_no_metadata_comes_out_unchanged(self, content, mime):
        assert strip_photo_metadata(content, mime) == content

    def test_an_upright_orientation_is_not_written_back(self):
        exif = Image.Exif()
        exif[0x0112] = 1
        exif[0x010F] = "TestCam"
        webp = _clean("WEBP", exif=exif.tobytes())
        stripped = strip_photo_metadata(webp, "image/webp")
        kinds = [k for k, _ in _riff_chunks(stripped)]
        assert b"EXIF" not in kinds
        # Nothing left to flag: neither EXIF nor XMP.
        assert _riff_chunks(stripped)[0][1][0] & 0x0C == 0

    def test_an_exif_chunk_without_its_prefix_is_read_too(self):
        # The WebP container stores raw TIFF; Pillow writes "Exif\0\0" first.
        exif = Image.Exif()
        exif[0x0112] = 8
        tiff = exif.tobytes()[6:]
        chunks = _riff_chunks(_clean("WEBP", exif=exif.tobytes()))
        chunks = [(k, tiff if k == b"EXIF" else p) for k, p in chunks]
        stripped = strip_photo_metadata(_riff(chunks), "image/webp")
        assert dict(Image.open(io.BytesIO(stripped)).getexif()) == {0x0112: 8}


class TestWebpOrientationAndShape:
    """What libwebp's demuxer reads, and nothing more: the first EXIF chunk,
    only when VP8X's EXIF flag is set; an ANIM of six bytes; an ICCP that is
    an ICC profile."""

    @staticmethod
    def _oriented(orientation: int) -> bytes:
        exif = Image.Exif()
        exif[0x0112] = orientation
        return exif.tobytes()

    def test_an_orientation_behind_a_clear_flag_is_not_written_back(self):
        chunks = _riff_chunks(_clean("WEBP", exif=self._oriented(6)))
        vp8x = chunks[0][1]
        chunks[0] = (b"VP8X", bytes([vp8x[0] & ~0x08]) + vp8x[1:])
        webp = _riff(chunks)
        assert dict(Image.open(io.BytesIO(webp)).getexif()) == {}
        stripped = strip_photo_metadata(webp, "image/webp")
        assert dict(Image.open(io.BytesIO(stripped)).getexif()) == {}
        assert b"EXIF" not in [k for k, _ in _riff_chunks(stripped)]

    def test_only_the_first_exif_chunk_is_read(self):
        # The first chunk names no orientation at all; a later duplicate,
        # which libwebp never reads, names one.
        exif = Image.Exif()
        exif[0x010F] = "TestCam"
        chunks = _riff_chunks(_clean("WEBP", exif=exif.tobytes()))
        chunks.append((b"EXIF", self._oriented(6)[6:]))
        webp = _riff(chunks)
        stripped = strip_photo_metadata(webp, "image/webp")
        assert dict(Image.open(io.BytesIO(stripped)).getexif()) == {}

    def test_an_anim_chunk_keeps_only_its_six_bytes(self):
        webp = _fixture("animated.webp")
        chunks = _riff_chunks(webp)
        chunks = [(k, p + b"GPS 38.8892N" if k == b"ANIM" else p) for k, p in chunks]
        stripped = strip_photo_metadata(_riff(chunks), "image/webp")
        assert b"GPS" not in stripped
        (anim,) = [p for k, p in _riff_chunks(stripped) if k == b"ANIM"]
        assert anim == [p for k, p in _riff_chunks(webp) if k == b"ANIM"][0]
        assert _frames(stripped) == _frames(webp)

    def test_a_short_anim_chunk_is_refused(self):
        chunks = [
            (k, p[:4] if k == b"ANIM" else p)
            for k, p in _riff_chunks(_fixture("animated.webp"))
        ]
        with pytest.raises(CodedHTTPException) as refused:
            strip_photo_metadata(_riff(chunks), "image/webp")
        assert refused.value.status_code == 400

    def test_an_iccp_that_is_not_a_profile_is_dropped_with_its_flag(self):
        chunks = _riff_chunks(_fixture("everything.webp"))
        chunks = [
            (k, b"GPS 38.8892N 77.1789W" if k == b"ICCP" else p) for k, p in chunks
        ]
        stripped = strip_photo_metadata(_riff(chunks), "image/webp")
        assert b"GPS" not in stripped
        kinds = [k for k, _ in _riff_chunks(stripped)]
        assert b"ICCP" not in kinds
        assert _riff_chunks(stripped)[0][1][0] & 0x20 == 0
        assert _frames(stripped) == _frames(_fixture("everything.webp"))

    @staticmethod
    def _profile(webp: bytes) -> bytes | None:
        return Image.open(io.BytesIO(webp)).info.get("icc_profile")

    def test_a_malformed_later_iccp_does_not_disable_the_first(self):
        original = _fixture("everything.webp")
        chunks = _riff_chunks(original)
        at = [k for k, _ in chunks].index(b"ICCP") + 1
        chunks.insert(at, (b"ICCP", b"GPS 38.8892N 77.1789W"))
        stripped = strip_photo_metadata(_riff(chunks), "image/webp")
        assert b"GPS" not in stripped
        assert [k for k, _ in _riff_chunks(stripped)].count(b"ICCP") == 1
        assert _riff_chunks(stripped)[0][1][0] & 0x20
        assert self._profile(stripped) == self._profile(original)

    def test_a_valid_later_iccp_does_not_replace_a_malformed_first(self):
        original = _fixture("everything.webp")
        chunks = _riff_chunks(original)
        at = [k for k, _ in chunks].index(b"ICCP")
        chunks.insert(at, (b"ICCP", b"not a profile"))
        stripped = strip_photo_metadata(_riff(chunks), "image/webp")
        assert b"ICCP" not in [k for k, _ in _riff_chunks(stripped)]
        assert _riff_chunks(stripped)[0][1][0] & 0x20 == 0

    def test_an_iccp_behind_a_clear_flag_is_dropped(self):
        chunks = _riff_chunks(_fixture("everything.webp"))
        vp8x = chunks[0][1]
        chunks[0] = (b"VP8X", bytes([vp8x[0] & ~0x20]) + vp8x[1:])
        webp = _riff(chunks)
        assert self._profile(webp) is None
        stripped = strip_photo_metadata(webp, "image/webp")
        assert b"ICCP" not in [k for k, _ in _riff_chunks(stripped)]
        assert self._profile(stripped) is None


def _webp_parts() -> tuple[bytes, list]:
    webp = _clean("WEBP", exif=b"Exif\x00\x00MM\x00\x2a\x00\x00\x00\x08\x00\x00")
    return webp, _riff_chunks(webp)


def _malformed() -> list:
    webp, chunks = _webp_parts()
    gif = _clean("GIF")
    image_at = gif.index(b"\x2c", 13)
    return [
        ("image/webp", b"RIFF\x04\x00\x00\x00WEBP", "no-chunks"),
        ("image/webp", b"RIFX" + webp[4:], "bad-riff"),
        ("image/webp", webp[:8] + b"WAVE" + webp[12:], "bad-form"),
        ("image/webp", webp[:-3], "riff-past-end"),
        (
            "image/webp",
            webp[:4] + struct.pack("<I", len(webp) - 7) + webp[8:] + b"\x00",
            "odd-riff-size",
        ),
        (
            "image/webp",
            _riff([(b"VP8X", chunks[0][1]), (b"EXIF", b"MM\x00\x2a")]),
            "no-image",
        ),
        (
            "image/webp",
            _riff([(b"ICCP", b"x")] + chunks),
            "image-not-first",
        ),
        (
            "image/webp",
            _riff(chunks + [(b"VP8X", chunks[0][1])]),
            "second-vp8x",
        ),
        (
            "image/webp",
            _riff([(b"VP8X", b"\x00" * 4)] + chunks[1:]),
            "short-vp8x",
        ),
        (
            "image/webp",
            _riff(chunks[:1] + [(b"ANMF", b"\x00" * 8)] + chunks[1:]),
            "short-frame",
        ),
        (
            "image/webp",
            _riff(chunks[:1] + [(b"ANMF", b"\x00" * 16)] + chunks[1:]),
            "frame-without-image",
        ),
        (
            "image/webp",
            webp[:4]
            + struct.pack("<I", len(webp) - 8)
            + webp[8:16]
            + struct.pack("<I", 2**31)
            + webp[20:],
            "chunk-past-end",
        ),
        ("image/gif", b"GIF88a" + gif[6:], "bad-signature"),
        ("image/gif", gif[:10], "short-header"),
        ("image/gif", gif[:-1], "no-trailer"),
        ("image/gif", gif[:image_at] + b";", "no-image"),
        ("image/gif", gif[:image_at] + b"\x99" + gif[image_at:], "unknown-block"),
        ("image/gif", gif[: image_at + 5], "image-past-end"),
        ("image/gif", gif[:image_at] + b"\x21\xfe\x05ab", "extension-past-end"),
    ]


MALFORMED = _malformed()


class TestUnreadableFilesAreRefused:
    @pytest.mark.parametrize(
        ("mime", "content"),
        [(m, c) for m, c, _ in MALFORMED],
        ids=[i for _, _, i in MALFORMED],
    )
    def test_a_malformed_file_is_a_400(self, mime, content):
        with pytest.raises(CodedHTTPException) as refused:
            strip_photo_metadata(content, mime)
        assert refused.value.status_code == 400
        assert refused.value.detail == UNREADABLE

    @pytest.mark.parametrize("name", ALL)
    def test_one_byte_mutations_give_a_result_or_the_refusal(self, name):
        original = _fixture(name)
        rng = random.Random(name)
        started = time.monotonic()
        outcomes = {"stored": 0, "refused": 0}
        for _ in range(300):
            mutated = bytearray(original)
            mutated[rng.randrange(len(mutated))] = rng.randrange(256)
            outcome = _outcome(bytes(mutated), _mime(name))
            assert outcome in outcomes
            outcomes[outcome] += 1
        assert time.monotonic() - started < 10
        assert outcomes["refused"] > 0
        assert outcomes["stored"] > 0


def _webp_flood() -> bytes:
    """About 10 MB of empty private chunks, then a valid image."""
    webp, chunks = _webp_parts()
    return _riff([(b"PRVT", b"")] * (TEN_MB // 8) + chunks)


def _gif_extension_flood() -> bytes:
    """About 10 MB of empty comment extensions before the image."""
    gif = _clean("GIF")
    at = gif.index(b"\x2c", 13)
    return gif[:at] + b"\x21\xfe\x00" * (TEN_MB // 3) + gif[at:]


def _gif_with_image_data(sub_block: bytes) -> bytes:
    """A GIF whose one image carries about 10 MB of *sub_block* data."""
    gif = _clean("GIF")
    at = gif.index(b"\x2c", 13)
    descriptor = gif[at : at + 10]
    packed = descriptor[9]
    lzw = at + 10 + (3 * 2 ** ((packed & 7) + 1) if packed & 0x80 else 0)
    return gif[: lzw + 1] + sub_block * (TEN_MB // len(sub_block)) + b"\x00;"


FLOODS = {
    "empty WebP chunks": ("image/webp", _webp_flood),
    "empty GIF comments": ("image/gif", _gif_extension_flood),
    "one-byte GIF sub-blocks": (
        "image/gif",
        lambda: _gif_with_image_data(b"\x01\x00"),
    ),
}
BULK = {
    "a 10 MB WebP image chunk": (
        "image/webp",
        lambda: _riff(
            [(b"VP8L", b"\x2f" + b"\x00" * TEN_MB)]
            + [(b"EXIF", b"MM\x00\x2a\x00\x00\x00\x08\x00\x00")]
        ),
    ),
    "10 MB of full GIF sub-blocks": (
        "image/gif",
        lambda: _gif_with_image_data(b"\xff" + b"\x00" * 255),
    ),
}


class TestHostileStructure:
    def test_kept_blocks_are_held_as_few_views_of_the_input(self):
        """A GIF of the most tiny frames allowed, alternating with dropped
        comments so no two kept blocks touch: each kept block is a view of
        the input, so the walk holds a few MB of views and no copies."""
        gif = _clean("GIF")
        at = gif.index(b"\x2c", 13)
        frame = b"\x2c" + bytes(4) + b"\x01\x00\x01\x00\x00\x02\x00"
        pairs = MAX_GIF_BLOCKS // 2 - 2
        content = gif[:at] + (frame + b"\x21\xfe\x00") * pairs + b";"
        outcome, elapsed, peak = _measured(content, "image/gif")
        assert outcome == "stored"
        assert elapsed < 0.5
        assert peak < len(content) + 8 * 1024 * 1024

    def test_touching_kept_blocks_are_one_view(self):
        """The same tiny frames back to back: one view, one output copy."""
        gif = _clean("GIF")
        at = gif.index(b"\x2c", 13)
        frame = b"\x2c" + bytes(4) + b"\x01\x00\x01\x00\x00\x02\x00"
        content = gif[:at] + frame * (MAX_GIF_BLOCKS - 2) + b";"
        outcome, _, peak = _measured(content, "image/gif")
        assert outcome == "stored"
        assert peak < 1.25 * len(content)

    def test_too_many_blocks_are_refused(self):
        gif = _clean("GIF")
        at = gif.index(b"\x2c", 13)
        frame = b"\x2c" + bytes(4) + b"\x01\x00\x01\x00\x00\x02\x00"
        content = gif[:at] + frame * (MAX_GIF_BLOCKS + 1) + b";"
        assert _measured(content, "image/gif")[0] == "refused"

    def test_an_icc_block_of_tiny_sub_blocks_is_checked_in_constant_memory(self):
        """The ICC check reads the first sub-block and adds up the rest as it
        walks them. Listing every sub-block first cost about 50 times the
        block's size: 50 MB for a 1 MB block of one-byte sub-blocks."""
        gif = _clean("GIF")
        at = gif.index(b"\x2c", 13)
        block = b"\x21\xff\x0bICCRGBG1012" + b"\x01\x00" * 500_000 + b"\x00"
        content = gif[:at] + block + gif[at:]
        outcome, _, peak = _measured(content, "image/gif")
        assert outcome == "stored"
        assert peak < 2 * len(content)

    @pytest.mark.parametrize("fmt", ["webp", "png"])
    def test_a_large_exif_is_read_without_copying_it(self, fmt):
        """Only the orientation is read: a 20 MB EXIF block is not copied to
        find it."""
        exif = Image.Exif()
        exif[0x0112] = 3
        tiff = exif.tobytes()[6:] + b"\x00" * (20 * 1024 * 1024)
        if fmt == "webp":
            chunks = _riff_chunks(_clean("WEBP", exif=exif.tobytes()))
            content = _riff([(k, tiff if k == b"EXIF" else p) for k, p in chunks])
            mime = "image/webp"
        else:
            png = _clean("PNG")
            content = png[:33] + _png_chunk(b"eXIf", tiff) + png[33:]
            mime = "image/png"
        outcome, _, peak = _measured(content, mime)
        assert outcome == "stored"
        assert peak < 0.25 * len(content)
        stripped = strip_photo_metadata(content, mime)
        assert dict(Image.open(io.BytesIO(stripped)).getexif()) == {0x0112: 3}

    @pytest.mark.parametrize("flood", list(FLOODS), ids=list(FLOODS))
    def test_a_flood_is_refused_quickly(self, flood):
        mime, build = FLOODS[flood]
        content = build()
        outcome, elapsed, peak = _measured(content, mime)
        assert outcome == "refused"
        assert elapsed < 0.5
        assert peak < len(content)

    @pytest.mark.parametrize("bulk", list(BULK), ids=list(BULK))
    def test_a_large_legal_structure_is_walked_quickly_in_one_copy(self, bulk):
        mime, build = BULK[bulk]
        content = build()
        outcome, elapsed, peak = _measured(content, mime)
        assert outcome == "stored"
        assert elapsed < 0.5
        assert peak < 1.25 * len(content)
