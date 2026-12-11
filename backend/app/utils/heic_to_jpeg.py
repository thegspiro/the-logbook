"""Turn a phone's HEIC photo into a JPEG with nothing of its metadata.

Owner decision of 2026-11-26: a HEIC photo filed with a waiver request is
stored as a JPEG, so the request page can show it and any browser can open
it; since 2026-12-09, a HEIC uploaded through any other member upload path
too (``FileStorageService.photo_for_storage``). Owner decision of 2026-12-02: decoding is done by the maintainer's
ready-made ``pillow-heif`` wheels from PyPI, which bundle libheif and libde265
and receive their security fixes as the maintainer releases them. Those
wheels also bundle the x265 encoder and are GPLv2 as a whole; the owner
accepted that over building the library here, as the option least likely to
fall behind on security fixes. The GPL code is loaded only in the decoder's
child process, never in the server's, and nothing here encodes HEIC. (The
earlier decoder, pi-heif, was LGPLv3 but discontinued, and its final release
bundles a libheif with CVE-2026-84383; see docs/KNOWN_LIMITATIONS.md.)

**The decoder runs in a child process, never in the server's.** libheif,
libde265 and pillow-heif's binding to them are native code handling a
member's bytes. A one-byte change to a valid photo was found to segfault
pi-heif's ``open_heif`` (an unchecked NULL in its binding, fixed upstream in
pillow-heif 1.8.0); in-process, that killed the uvicorn worker, and with it
every request it was serving; a thread gives no protection. A fixed crash is
not the last one, so the isolation stays. ``heic_decode_worker.py`` runs under
``python -I`` with a minimal environment and no application code. Whatever
happens to it (a crash, an exception, running out of memory, running too
long) the member gets a 400 and the server carries on.

* **A pixel cap of its own**, checked before decoding on the larger of the
  size libheif reports (after any ``clap`` crop) and the coded size the crop
  is taken from, which is what the decode allocates. A file that declares no
  coded size (no ``ispe``, which the specification requires) is refused as
  unreadable before decoding.
  ``Image.MAX_IMAGE_PIXELS`` (about 89 MP, and doubled by the logo validator
  in the same process) let a 20 KB solid-colour photo take over 1.3 GB. The
  child's resident peak was measured at 189.8 MiB for an iPhone's default
  24 MP photo and 352.3 MiB at 48 MP (pillow-heif 1.9.0, 2026-12-09); the
  backend container is limited to 768 MB (384 MB in the minimal compose
  file), and the child counts against the same limit. So 24 MP is taken and
  48 MP is refused.
* **The child is the one to go.** It raises its own OOM score, so if memory
  runs out the kernel kills the conversion rather than the server, and caps
  its address space as a backstop.
* **One conversion at a time** per server process (per uvicorn worker, so a
  multi-worker image runs one per worker and the memory figures above
  multiply; see KNOWN_LIMITATIONS, CI2-5), a 10-second wall-clock
  limit, and a bounded wait for the slot (a 503 with ``Retry-After`` after
  15 seconds), so a request is answered inside the proxy's 60-second timeout.
* **No core dump.** A crashed decoder's core holds the member's photo in
  plaintext, outside the encrypted store and outside retention: the worker
  sets ``RLIMIT_CORE`` to zero, and runs in the temp directory rather than the
  application's.

Missing dependency: this module refuses to import without pillow-heif, so the
backend does not start without it (``docs/UPGRADING.md``). The dependency is
required; there is no fallback that stores a HEIC as filed.
"""

import asyncio
import importlib.util
import os
import sys
import tempfile
import weakref
from pathlib import Path
from typing import Optional

from loguru import logger

from app.core.error_codes import CodedHTTPException, ErrorCode

if importlib.util.find_spec("pillow_heif") is None:
    raise ImportError(
        "pillow-heif is required to accept HEIC photos; "
        "install backend/requirements.txt"
    )

WORKER = str(Path(__file__).with_name("heic_decode_worker.py"))

#: 25 megapixels: an iPhone's default 24 MP photo (5712 x 4284) fits, a
#: 48 MP one (8064 x 6048) does not. See the module docstring for the
#: measurement behind it.
MAX_PIXELS = 25_000_000
#: The child's address-space backstop: twice its measured virtual peak
#: (319.6 MiB for a 24 MP photo); a 48 MP photo peaked at 482.4 MiB.
MAX_ADDRESS_SPACE = 640 * 1024 * 1024
#: A 24 MP photo was measured at about 0.6 s, so this is over fifteen times
#: that, for a slow NAS CPU. It is also how long a crafted file that keeps the
#: decoder busy holds the only conversion slot, so it is kept short.
TIMEOUT_SECONDS = 10.0
#: How long a request waits for the slot before it is told to retry. With the
#: timeout, a conversion is answered within 25 s, well inside the proxy's 60 s
#: read timeout, even behind a photo that runs to the limit.
SLOT_WAIT_SECONDS = 15.0

# The worker's exit statuses (heic_decode_worker.py).
EXIT_OK = 0
EXIT_UNREADABLE = 2
EXIT_TOO_MANY_PIXELS = 3
EXIT_TOO_LARGE = 4
EXIT_DECODER_MISSING = 5

UNREADABLE = (
    "We couldn't read this photo. Save it as a JPEG and try again "
    "(on an iPhone, choose Most Compatible under Settings, Camera, Formats)."
)
TOO_MANY_PIXELS = (
    "This photo is too large to accept. Save a smaller copy as a JPEG and try again."
)
BUSY = "Photos are being converted for other uploads. Please try again in a moment."

# One semaphore per event loop: an asyncio.Semaphore binds to the loop it
# first waits on, and the test suite runs a loop per test.
_slots: "weakref.WeakKeyDictionary[asyncio.AbstractEventLoop, asyncio.Semaphore]" = (
    weakref.WeakKeyDictionary()
)


def _slot() -> asyncio.Semaphore:
    loop = asyncio.get_running_loop()
    slot = _slots.get(loop)
    if slot is None:
        slot = _slots[loop] = asyncio.Semaphore(1)
    return slot


def _child_environment() -> dict[str, str]:
    """Only what the interpreter needs. The server's environment holds the
    database password and the encryption key; a process parsing hostile
    bytes gets none of it."""
    return {
        "PATH": os.environ.get("PATH", "/usr/local/bin:/usr/bin:/bin"),
        "LANG": "C.UTF-8",
        # Fewer glibc malloc arenas: less address space for the cap to count.
        "MALLOC_ARENA_MAX": "2",
    }


def _refuse(detail: str, code: ErrorCode = ErrorCode.UPLD_TYPE_NOT_ALLOWED):
    return CodedHTTPException(status_code=400, detail=detail, error_code=code)


async def _run(
    content: bytes, max_bytes: int, max_pixels: int, timeout: float
) -> tuple[Optional[int], bytes]:
    """The worker's exit status (None when it was stopped for time) and its
    output."""
    process = await asyncio.create_subprocess_exec(
        sys.executable,
        "-I",
        WORKER,
        str(max_pixels),
        str(max_bytes),
        str(MAX_ADDRESS_SPACE),
        stdin=asyncio.subprocess.PIPE,
        stdout=asyncio.subprocess.PIPE,
        # The decoder's messages describe the member's file; not kept.
        stderr=asyncio.subprocess.DEVNULL,
        env=_child_environment(),
        # Not the application directory, which the backend's user can write:
        # wherever the kernel's core_pattern puts a dump by default, it is not
        # among the application's files. The worker turns dumps off as well.
        cwd=tempfile.gettempdir(),
    )
    try:
        out, _ = await asyncio.wait_for(process.communicate(content), timeout)
    except asyncio.TimeoutError:
        await _stop(process)
        return None, b""
    except BaseException:
        # Cancelled (the client went away): do not leave the child running.
        await _stop(process)
        raise
    return process.returncode, out


async def _stop(process: asyncio.subprocess.Process) -> None:
    """Kill and reap the child. It may exit on its own in the same turn as
    the deadline, and kill() then raises ProcessLookupError; that is the
    outcome wanted, not an error."""
    if process.returncode is None:
        try:
            process.kill()
        except ProcessLookupError:
            pass
    await process.wait()


async def _acquire(slot: asyncio.Semaphore) -> None:
    """Wait a bounded time for the slot, or answer 503: an unbounded queue
    behind a slow conversion outlives the proxy's timeout, and a request
    filed after its client saw a 504 is worse than one refused."""
    try:
        await asyncio.wait_for(slot.acquire(), SLOT_WAIT_SECONDS)
    except asyncio.TimeoutError:
        raise CodedHTTPException(
            status_code=503,
            detail=BUSY,
            error_code=ErrorCode.UPLD_VALIDATION_UNAVAILABLE,
            headers={"Retry-After": str(int(SLOT_WAIT_SECONDS))},
        )


async def heic_to_jpeg(
    content: bytes,
    max_bytes: Optional[int] = None,
    *,
    max_pixels: int = MAX_PIXELS,
    timeout: float = TIMEOUT_SECONDS,
) -> bytes:
    """The photo in *content* as JPEG bytes, or a refusal: 400 when it cannot
    be read, has more than *max_pixels* pixels, or cannot be brought under
    *max_bytes*; 503 when the decoder is missing from the server or the
    conversion slot stays busy for ``SLOT_WAIT_SECONDS``."""
    slot = _slot()
    await _acquire(slot)
    try:
        status, jpeg = await _run(content, max_bytes or 0, max_pixels, timeout)
    finally:
        slot.release()
    if status == EXIT_OK and jpeg.startswith(b"\xff\xd8"):
        return jpeg
    if status == EXIT_TOO_MANY_PIXELS:
        raise _refuse(TOO_MANY_PIXELS)
    if status == EXIT_TOO_LARGE:
        limit_mb = (max_bytes or 0) // (1024 * 1024)
        raise _refuse(
            f"This photo is over {limit_mb}MB once converted to JPEG. "
            "Save a smaller copy and try again.",
            ErrorCode.UPLD_TOO_LARGE,
        )
    if status == EXIT_DECODER_MISSING:
        logger.error("HEIC conversion unavailable: pillow-heif is not installed")
        raise CodedHTTPException(
            status_code=503,
            detail="Photo conversion is temporarily unavailable.",
            error_code=ErrorCode.UPLD_VALIDATION_UNAVAILABLE,
        )
    # Unreadable, crashed (a negative status is the signal that ended it),
    # stopped for time, or output that is not a JPEG. Only the status is
    # logged: anything more would describe the member's file.
    logger.warning("HEIC conversion refused: worker status {}", status)
    raise _refuse(UNREADABLE)
