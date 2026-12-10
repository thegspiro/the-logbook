"""HEIC photos filed with a waiver request are stored as JPEG.

Owner decision of 2026-11-26: a phone's HEIC photo is decoded and stored as a
JPEG, so the request page can show it and any browser can open it. Owner
decision of 2026-12-02: the decoder is the maintainer's ``pillow-heif`` wheels
(it was pi-heif 1.4.0, which is discontinued and bundles a vulnerable
libheif). The decoding runs in a child process of its own, because libheif is
native code that a crafted file can crash. Pinned, without a database:

* a HEIC becomes a JPEG, upright: the fixtures are stored landscape with a
  90-degree rotation, red on the left, and must come out portrait with red on
  top;
* nothing of the photo's metadata survives: the EXIF (with its GPS block) and
  the XMP (with GPS coordinates) are gone; the colour profile is kept;
* a file that cannot be decoded is refused with a 400, never passed through,
  and that includes a file that crashes the decoder outright: the crash takes
  down the child, never this process;
* a photo with more pixels than the module's own cap is refused before it is
  decoded, counting the coded size as well as the size after a ``clap``
  crop, and the cap takes an iPhone's default 24-megapixel photo and refuses
  a 48-megapixel one;
* the bundled libheif is not older than 1.23.2, the release that fixed
  CVE-2026-84383;
* the JPEG is brought under the size limit by one lower-quality attempt, and
  refused when that is not enough;
* the child runs no application code, gets a minimal environment, and runs
  one conversion at a time.

The fixtures were made once with pillow-heif 1.9.0. pillow-heif moves an EXIF orientation into the container's
rotation (``irot``) and drops the EXIF tag, so both files carry their
rotation the way libheif applies it and no EXIF orientation at all:

* ``oriented-gps.heic`` (894 bytes): a 32x16 image, left half red and right
  half blue, saved with EXIF orientation 6 and an EXIF GPS block
  (38°53'N 77°10'W);
* ``gps-xmp-icc.heic`` (1875 bytes): the same picture and EXIF, plus an XMP
  packet holding ``exif:GPSLatitude="38,53.0N"`` and
  ``exif:GPSLongitude="77,10.0W"``, and an sRGB ICC profile.

The three ``corrupt-*.heic`` files are ``oriented-gps.heic`` with one byte
changed, each found by an independent review:

* ``corrupt-segfault.heic``: offset 178, 0x69 -> 0xA3, a metadata item type
  that is not valid UTF-8. ``pi_heif.open_heif`` segfaulted on it (an
  unchecked NULL in pi-heif's binding), which in-process took the whole
  backend down. pillow-heif fixed it in 1.8.0, so it now converts; the crash
  tests use a worker that crashes on purpose instead;
* ``corrupt-infe-v4.heic``: offset 147, 0x02 -> 0x04, an ``infe`` box version
  libheif does not support. It raised ``SyntaxError``, which escaped as a 500;
* ``corrupt-exif-header.heic``: offset 733, 0x4D -> 0x23, turning the EXIF
  ``MM`` byte order into ``M#``. It decoded, then Pillow's EXIF parser raised
  ``SyntaxError`` inside ``exif_transpose``. The EXIF is no longer parsed at
  all, so this one now converts.

``clap-bomb.heic`` is written by ``generate.py`` beside it: a picture coded at
10000 x 10000 and cropped by ``clap`` to 32 x 16, which reports the cropped
size. So are the two ``no-ispe-*.heic`` files, the same picture with its
``ispe`` property renamed, which report no coded size at all.
"""

import ast
import asyncio
import io
import os
import resource
import runpy
import signal
import subprocess
import sys
import tempfile
from pathlib import Path

import pillow_heif
import pytest
from PIL import Image

from app.core.error_codes import CodedHTTPException, ErrorCode
from app.utils import heic_to_jpeg as converter
from app.utils.heic_to_jpeg import MAX_PIXELS, heic_to_jpeg
from app.utils.mime_validation import detect_mime_type

pytestmark = pytest.mark.unit

FIXTURES = Path(__file__).parent / "fixtures" / "heic"
HEIC = (FIXTURES / "oriented-gps.heic").read_bytes()
WITH_XMP = (FIXTURES / "gps-xmp-icc.heic").read_bytes()
CLAP_BOMB = (FIXTURES / "clap-bomb.heic").read_bytes()
CORRUPT = {
    name: (FIXTURES / f"corrupt-{name}.heic").read_bytes()
    for name in ("segfault", "infe-v4", "exif-header")
}
# A stand-in worker's output: the smallest bytes that pass the JPEG check.
TINY_JPEG = "b'\\xff\\xd8\\xff\\xd9'"


def _corrupt_body() -> bytes:
    """The header and metadata intact, the picture itself overwritten."""
    start = HEIC.find(b"mdat") + 4
    return HEIC[:start] + b"\xff" * (len(HEIC) - start)


def _open(jpeg: bytes) -> Image.Image:
    image = Image.open(io.BytesIO(jpeg))
    image.load()
    return image


def _assert_upright(jpeg: bytes) -> None:
    image = _open(jpeg).convert("RGB")
    assert image.size == (16, 32)
    top = image.getpixel((8, 4))
    bottom = image.getpixel((8, 27))
    assert top[0] > 200, top
    assert top[2] < 60, top
    assert bottom[2] > 200, bottom
    assert bottom[0] < 60, bottom


def _worker(tmp_path: Path, body: str) -> str:
    script = tmp_path / "worker.py"
    script.write_text(body, encoding="utf-8")
    return str(script)


def test_the_fixtures_are_what_a_phone_hands_over():
    assert detect_mime_type(HEIC) == "image/heic"
    assert detect_mime_type(WITH_XMP) == "image/heic"
    # The metadata tests below are only meaningful while the input has it.
    source = pillow_heif.open_heif(io.BytesIO(WITH_XMP)).info
    assert b"GPSLatitude" in source["xmp"]
    assert source["icc_profile"]
    assert source["exif"]


async def test_a_heic_becomes_a_jpeg():
    jpeg = await heic_to_jpeg(HEIC)
    assert detect_mime_type(jpeg) == "image/jpeg"
    assert _open(jpeg).format == "JPEG"


@pytest.mark.parametrize("content", [HEIC, WITH_XMP], ids=["exif", "xmp-icc"])
async def test_the_photo_comes_out_upright(content):
    _assert_upright(await heic_to_jpeg(content))


async def test_no_location_or_other_metadata_is_kept():
    jpeg = await heic_to_jpeg(WITH_XMP)
    image = _open(jpeg)
    assert "exif" not in image.info
    assert len(image.getexif()) == 0
    assert "xmp" not in image.info
    # Neither segment, nor anything from inside them, is in the bytes.
    assert b"Exif\x00\x00" not in jpeg
    assert b"http://ns.adobe.com/xap/1.0/" not in jpeg
    for leaked in (b"GPSLatitude", b"GPSLongitude", b"38,53", b"77,10", b"TestMake"):
        assert leaked not in jpeg, leaked


async def test_the_colour_profile_is_kept():
    source = pillow_heif.open_heif(io.BytesIO(WITH_XMP)).info["icc_profile"]
    assert _open(await heic_to_jpeg(WITH_XMP)).info.get("icc_profile") == source


@pytest.mark.parametrize(
    "content",
    [
        HEIC[: len(HEIC) // 2],
        HEIC[:100],
        _corrupt_body(),
        CORRUPT["infe-v4"],
    ],
    ids=[
        "truncated",
        "header-only",
        "corrupt-picture",
        "unsupported-infe",
    ],
)
async def test_a_photo_that_cannot_be_read_is_refused(content):
    # libmagic still calls each of these HEIC, so the type check lets them in.
    assert detect_mime_type(content) == "image/heic"
    with pytest.raises(CodedHTTPException) as refused:
        await heic_to_jpeg(content)
    assert refused.value.status_code == 400
    assert refused.value.error_code == ErrorCode.UPLD_TYPE_NOT_ALLOWED
    assert "couldn't read this photo" in refused.value.detail
    assert "JPEG" in refused.value.detail


async def test_a_photo_with_broken_exif_converts_without_it():
    # The EXIF is discarded, so it is never parsed: a file whose EXIF header
    # is damaged is still a readable photo, and comes out upright and clean.
    jpeg = await heic_to_jpeg(CORRUPT["exif-header"])
    _assert_upright(jpeg)
    assert b"Exif\x00\x00" not in jpeg


async def test_a_photo_that_crashed_pi_heif_converts():
    # A metadata item type that is not valid UTF-8 segfaulted pi-heif's
    # binding; pillow-heif checks it (fixed in 1.8.0, upstream #478).
    _assert_upright(await heic_to_jpeg(CORRUPT["segfault"]))


def _crashing_worker(directory: Path) -> str:
    """The real worker, with the decoder's import replaced by a segfault.
    No known file crashes pillow-heif, so this is how a crash in libheif or
    libde265 is stood in for: everything before the decoder (the core-dump
    limit, the OOM score, the address-space cap) is the real code."""
    source = Path(converter.WORKER).read_text(encoding="utf-8")
    decoder_import = "import pillow_heif\n"
    assert source.count(decoder_import) == 1
    crashing = source.replace(
        decoder_import,
        "import os, signal; os.kill(os.getpid(), signal.SIGSEGV)\n",
    )
    directory.mkdir(parents=True, exist_ok=True)
    return _worker(directory, crashing)


async def test_this_process_survives_a_decoder_crash(tmp_path, monkeypatch):
    monkeypatch.setattr(converter, "WORKER", _crashing_worker(tmp_path))
    with pytest.raises(CodedHTTPException) as refused:
        await heic_to_jpeg(HEIC)
    assert refused.value.status_code == 400
    assert "couldn't read this photo" in refused.value.detail
    monkeypatch.undo()
    # Still here, and still converting.
    _assert_upright(await heic_to_jpeg(HEIC))


def test_the_pixel_cap_takes_a_24_megapixel_photo_and_refuses_48():
    # Measured: the child's resident peak is 189.8 MiB at 24 MP and 352.3 MiB
    # at 48 MP, against a backend container limited to 768 MB (384 MB minimal).
    assert 5712 * 4284 <= MAX_PIXELS < 8064 * 6048


async def test_a_photo_over_the_pixel_cap_is_refused():
    # 16 x 32 = 512 pixels; a cap below that stands in for a 9440 x 9440
    # bomb, which decodes to over 600 MB.
    with pytest.raises(CodedHTTPException) as refused:
        await heic_to_jpeg(HEIC, max_pixels=511)
    assert refused.value.status_code == 400
    assert "too large" in refused.value.detail
    assert "smaller copy" in refused.value.detail


async def test_a_large_picture_cropped_small_is_refused():
    # 10000 x 10000 coded, cropped by clap to 32 x 16. The size libheif
    # reports is the crop's; the decode is the coded picture's, measured at a
    # 365 MiB peak. The cap counts the larger of the two.
    assert pillow_heif.open_heif(io.BytesIO(CLAP_BOMB)).size == (32, 16)
    with pytest.raises(CodedHTTPException) as refused:
        await heic_to_jpeg(CLAP_BOMB)
    assert refused.value.status_code == 400
    assert "too large" in refused.value.detail


@pytest.mark.parametrize(
    "fixture", ["no-ispe-clap-bomb", "no-ispe-plain"], ids=["cropped", "plain"]
)
async def test_a_photo_that_does_not_declare_its_size_is_refused(fixture):
    # Without the ispe property the specification requires, libheif reports
    # no coded size (0 x 0, or only the crop's) and skips its own size
    # check; both files decode a 10000 x 10000 picture. Refused before
    # decoding, as unreadable: no valid photo lacks it.
    content = (FIXTURES / f"{fixture}.heic").read_bytes()
    heif = pillow_heif.open_heif(io.BytesIO(content))
    transformations = heif[heif.primary_index]._c_image.transformations
    assert heif.size == (0, 0) or transformations[0][5:] == (0, 0)
    with pytest.raises(CodedHTTPException) as refused:
        await heic_to_jpeg(content)
    assert refused.value.status_code == 400
    assert "couldn't read this photo" in refused.value.detail


def test_the_coded_size_is_where_the_worker_reads_it():
    """The worker reads the coded size from a private attribute of
    pillow-heif, ``_c_image.transformations`` (pillow-heif's own Pillow
    plugin reads it the same way). If an upgrade renames or reshapes it, this
    fails here rather than letting the cap fall back to the cropped size."""
    heif = pillow_heif.open_heif(io.BytesIO(CLAP_BOMB))
    transformations = heif[heif.primary_index]._c_image.transformations
    assert transformations == (("clap", 4984, 4992, 4984, 4992, 10000, 10000),)
    worker = runpy.run_path(converter.WORKER)
    assert worker["_pixels"](heif) == 10000 * 10000
    # The ordinary fixture is coded at 64 x 64 and cropped to 32 x 48 (the
    # encoder's padding) before its rotation: the decode is 64 x 64.
    plain = pillow_heif.open_heif(io.BytesIO(HEIC))
    assert plain.size == (16, 32)
    assert worker["_pixels"](plain) == 64 * 64


def test_the_bundled_libheif_has_the_heap_overflow_fix():
    # CVE-2026-84383 (GHSA-g89c-p67h-r497): a crafted file overflows the heap
    # in libheif before 1.23.2. The library is inside the pillow-heif wheel,
    # where pip-audit does not look, so a downgrade is caught here.
    version = pillow_heif.libheif_info()["libheif"]
    parts = tuple(int(p) for p in version.split(".")[:3])
    assert parts >= (1, 23, 2), version


async def test_the_cap_does_not_follow_pillows_global_limit(monkeypatch):
    # Other code in the same worker raises Image.MAX_IMAGE_PIXELS (the logo
    # validator doubles it); the conversion's cap must not move with it.
    monkeypatch.setattr(Image, "MAX_IMAGE_PIXELS", None)
    assert converter.MAX_PIXELS == MAX_PIXELS
    with pytest.raises(CodedHTTPException):
        await heic_to_jpeg(HEIC, max_pixels=511)


async def test_one_lower_quality_attempt_brings_it_under_the_limit():
    first = await heic_to_jpeg(HEIC)
    smaller = await heic_to_jpeg(HEIC, max_bytes=len(first) - 1)
    assert len(smaller) < len(first)
    _assert_upright(smaller)


async def test_a_photo_still_over_the_limit_is_refused():
    with pytest.raises(CodedHTTPException) as refused:
        await heic_to_jpeg(HEIC, max_bytes=64)
    assert refused.value.status_code == 400
    assert refused.value.error_code == ErrorCode.UPLD_TOO_LARGE
    assert "once converted to JPEG" in refused.value.detail


async def test_a_conversion_that_runs_too_long_is_stopped(tmp_path, monkeypatch):
    worker = _worker(tmp_path, "import time\ntime.sleep(30)\n")
    monkeypatch.setattr(converter, "WORKER", worker)
    with pytest.raises(CodedHTTPException) as refused:
        await heic_to_jpeg(HEIC, timeout=0.5)
    assert refused.value.status_code == 400


async def test_a_missing_decoder_is_a_503_not_the_members_fault(tmp_path, monkeypatch):
    worker = _worker(
        tmp_path, f"import sys\nsys.exit({converter.EXIT_DECODER_MISSING})\n"
    )
    monkeypatch.setattr(converter, "WORKER", worker)
    with pytest.raises(CodedHTTPException) as refused:
        await heic_to_jpeg(HEIC)
    assert refused.value.status_code == 503
    assert refused.value.error_code == ErrorCode.UPLD_VALIDATION_UNAVAILABLE


async def test_output_that_is_not_a_jpeg_is_refused(tmp_path, monkeypatch):
    worker = _worker(tmp_path, "import sys\nsys.stdout.buffer.write(b'not a jpeg')\n")
    monkeypatch.setattr(converter, "WORKER", worker)
    with pytest.raises(CodedHTTPException) as refused:
        await heic_to_jpeg(HEIC)
    assert refused.value.status_code == 400


async def test_the_child_gets_no_secrets_from_the_environment(tmp_path, monkeypatch):
    monkeypatch.setenv("DB_PASSWORD", "not-a-real-secret")
    seen = tmp_path / "env.txt"
    worker = _worker(
        tmp_path,
        "import os, sys\n"
        f"open({str(seen)!r}, 'w').write(chr(10).join(sorted(os.environ)))\n"
        f"sys.stdout.buffer.write({TINY_JPEG})\n",
    )
    monkeypatch.setattr(converter, "WORKER", worker)
    await heic_to_jpeg(HEIC)
    names = set(seen.read_text().split())
    assert "DB_PASSWORD" not in names
    assert names <= {"PATH", "LANG", "LC_ALL", "LC_CTYPE", "MALLOC_ARENA_MAX"}


async def test_one_conversion_runs_at_a_time(tmp_path, monkeypatch):
    log = tmp_path / "log.txt"
    worker = _worker(
        tmp_path,
        "import sys, time\n"
        f"log = open({str(log)!r}, 'a')\n"
        "log.write('start ')\n"
        "log.flush()\n"
        "time.sleep(0.3)\n"
        "log.write('end ')\n"
        "log.flush()\n"
        f"sys.stdout.buffer.write({TINY_JPEG})\n",
    )
    monkeypatch.setattr(converter, "WORKER", worker)
    await asyncio.gather(heic_to_jpeg(HEIC), heic_to_jpeg(HEIC))
    assert log.read_text().split() == ["start", "end", "start", "end"]


def test_the_worker_runs_no_application_code():
    """The child parses hostile bytes. It imports nothing of ``app``, so a
    crash or a compromise there reaches none of the application's state."""
    source = Path(converter.WORKER).read_text(encoding="utf-8")
    imported = set()
    for node in ast.walk(ast.parse(source)):
        if isinstance(node, ast.Import):
            imported |= {alias.name.split(".")[0] for alias in node.names}
        elif isinstance(node, ast.ImportFrom) and node.module:
            imported.add(node.module.split(".")[0])
    assert "pillow_heif" in imported
    assert imported - set(sys.stdlib_module_names) <= {"pillow_heif", "PIL"}


# ---------------------------------------------------------------------------
# Second review of #4720 (head e9974c70)
# ---------------------------------------------------------------------------


async def test_a_child_that_exits_at_the_deadline_is_not_a_500(tmp_path, monkeypatch):
    # The child can exit in the same turn as the deadline; kill() then raises
    # ProcessLookupError. Reproduced here by making kill() do exactly that
    # after it has really killed the child.
    real_spawn = asyncio.create_subprocess_exec

    async def _spawn(*args, **kwargs):
        process = await real_spawn(*args, **kwargs)
        real_kill = process.kill

        def _kill_then_vanish():
            real_kill()
            raise ProcessLookupError

        process.kill = _kill_then_vanish
        return process

    monkeypatch.setattr(
        converter, "WORKER", _worker(tmp_path, "import time\ntime.sleep(30)\n")
    )
    monkeypatch.setattr(converter.asyncio, "create_subprocess_exec", _spawn)
    with pytest.raises(CodedHTTPException) as refused:
        await heic_to_jpeg(HEIC, timeout=0.5)
    assert refused.value.status_code == 400


def test_the_worker_turns_off_core_dumps():
    """A core dump of a crashed decoder holds the member's photo, outside the
    encrypted store and outside retention."""
    probe = subprocess.run(
        [
            sys.executable,
            "-I",
            "-c",
            "import resource, runpy, sys\n"
            # Start from dumps allowed, as under Docker's LimitCORE=infinity.
            "hard = resource.getrlimit(resource.RLIMIT_CORE)[1]\n"
            "resource.setrlimit(resource.RLIMIT_CORE, (hard, hard))\n"
            "worker = runpy.run_path(sys.argv[1])\n"
            "worker['_be_the_one_to_go'](640 * 1024 * 1024)\n"
            "print(resource.getrlimit(resource.RLIMIT_CORE)[0])\n",
            converter.WORKER,
        ],
        capture_output=True,
        text=True,
        timeout=30,
        check=True,
    )
    assert probe.stdout.strip() == "0"


def _allow_core_dumps():
    _soft, hard = resource.getrlimit(resource.RLIMIT_CORE)
    resource.setrlimit(resource.RLIMIT_CORE, (hard, hard))


def test_a_decoder_crash_leaves_no_core_file(tmp_path):
    # Run in a directory of our own, with core dumps allowed as Docker's
    # LimitCORE=infinity allows them, so a dump written to the working
    # directory would land here.
    worker = _crashing_worker(tmp_path / "worker")
    run_in = tmp_path / "run"
    run_in.mkdir()
    crashed = subprocess.run(
        [sys.executable, "-I", worker, "25000000", "0", str(640 << 20)],
        input=HEIC,
        capture_output=True,
        cwd=run_in,
        preexec_fn=_allow_core_dumps,
        timeout=30,
    )
    assert crashed.returncode == -signal.SIGSEGV
    assert sorted(p.name for p in run_in.iterdir()) == []


async def test_the_child_runs_outside_the_application_directory(tmp_path, monkeypatch):
    seen = tmp_path / "cwd.txt"
    worker = _worker(
        tmp_path,
        "import os, sys\n"
        f"open({str(seen)!r}, 'w').write(os.getcwd())\n"
        f"sys.stdout.buffer.write({TINY_JPEG})\n",
    )
    monkeypatch.setattr(converter, "WORKER", worker)
    await heic_to_jpeg(HEIC)
    assert os.path.realpath(seen.read_text()) == os.path.realpath(tempfile.gettempdir())


def test_the_timeout_is_a_few_times_the_measured_conversion():
    # A 24 MP photo converts in about 0.6 s; a crafted file that keeps the
    # decoder busy for the whole timeout holds the only slot for that long.
    assert converter.TIMEOUT_SECONDS <= 10


async def test_a_conversion_that_cannot_get_a_slot_is_a_503(tmp_path, monkeypatch):
    worker = _worker(
        tmp_path,
        "import sys, time\ntime.sleep(1.5)\n" f"sys.stdout.buffer.write({TINY_JPEG})\n",
    )
    monkeypatch.setattr(converter, "WORKER", worker)
    monkeypatch.setattr(converter, "SLOT_WAIT_SECONDS", 0.3)
    results = await asyncio.gather(
        heic_to_jpeg(HEIC), heic_to_jpeg(HEIC), return_exceptions=True
    )
    assert results[0] == b"\xff\xd8\xff\xd9"
    busy = results[1]
    assert isinstance(busy, CodedHTTPException)
    assert busy.status_code == 503
    assert busy.headers is not None
    assert busy.headers.get("Retry-After")
    assert "try again" in busy.detail
