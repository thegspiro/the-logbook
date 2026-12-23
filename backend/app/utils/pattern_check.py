"""Match form answers against their fields' validation patterns, safely.

A form's pattern is written by an officer and its answers can come from anyone.
A pattern with nested repetition, such as ``(a+)+$``, can take hours to reject
a crafted answer, and Python's ``re`` holds the interpreter lock for all of it:
run in the server, one such answer stops every other request, and no timeout
around it, on the event loop or a thread, can fire or stop it.

So the matches run in a short-lived child process that can be killed (owner
decision 2026-12-16, FORM2-37). It uses the same ``re`` the form builder
checked the pattern with when it was saved.
"""

import asyncio
import json
import os
import sys
import tempfile
import weakref
from enum import Enum
from typing import Sequence

# For every pattern on one submission together. An ordinary pattern takes
# microseconds; most of this is headroom for starting the child on a busy host.
TIME_LIMIT_SECONDS = 2.0
# How long a submission waits for a free child before it counts as unchecked.
SLOT_WAIT_SECONDS = 5.0
MAX_CHILDREN = 4

# One verdict per line, flushed as it is reached: when the child is killed, the
# number of lines says which answer it was stuck on.
_CHILD = """
import json, re, sys
for pattern, answer in json.load(sys.stdin):
    try:
        verdict = "match" if re.fullmatch(pattern, answer) else "no_match"
    except (re.error, OverflowError):
        verdict = "bad_pattern"
    print(verdict, flush=True)
"""


class PatternVerdict(str, Enum):
    MATCH = "match"
    NO_MATCH = "no_match"
    # The pattern does not compile: saved before the form builder refused such.
    BAD_PATTERN = "bad_pattern"
    # Out of time, or never reached because an earlier one ran out of time.
    UNCHECKED = "unchecked"


# One per event loop: an asyncio.Semaphore binds to the loop it first waits on.
_slots: "weakref.WeakKeyDictionary[asyncio.AbstractEventLoop, asyncio.Semaphore]" = (
    weakref.WeakKeyDictionary()
)


def _slot() -> asyncio.Semaphore:
    loop = asyncio.get_running_loop()
    slot = _slots.get(loop)
    if slot is None:
        slot = _slots[loop] = asyncio.Semaphore(MAX_CHILDREN)
    return slot


async def _run(payload: bytes) -> list[PatternVerdict]:
    process = await asyncio.create_subprocess_exec(
        sys.executable,
        "-I",
        "-S",
        "-c",
        _CHILD,
        stdin=asyncio.subprocess.PIPE,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.DEVNULL,
        # The server's environment holds its secrets; the child needs none.
        env={"PATH": os.environ.get("PATH", "/usr/bin:/bin"), "LANG": "C.UTF-8"},
        cwd=tempfile.gettempdir(),
    )
    stdin, stdout = process.stdin, process.stdout
    # Both are pipes, asked for above; asyncio types them as optional.
    assert stdin is not None
    assert stdout is not None
    verdicts: list[PatternVerdict] = []

    async def exchange() -> None:
        try:
            stdin.write(payload)
            await stdin.drain()
            stdin.close()
        except (BrokenPipeError, ConnectionResetError):
            # The child died on its own; what it printed, if anything, stands.
            pass
        async for line in stdout:
            verdicts.append(PatternVerdict(line.decode().strip()))

    try:
        await asyncio.wait_for(exchange(), TIME_LIMIT_SECONDS)
    except asyncio.TimeoutError:
        pass
    finally:
        # Also when the request is cancelled: do not leave the child running.
        if process.returncode is None:
            try:
                process.kill()
            except ProcessLookupError:
                pass
        await process.wait()
    return verdicts


async def check_patterns(checks: Sequence[tuple[str, str]]) -> list[PatternVerdict]:
    """Whether each ``(pattern, answer)`` matches in full, in order."""
    if not checks:
        return []
    slot = _slot()
    try:
        await asyncio.wait_for(slot.acquire(), SLOT_WAIT_SECONDS)
    except asyncio.TimeoutError:
        return [PatternVerdict.UNCHECKED] * len(checks)
    try:
        verdicts = await _run(json.dumps([list(c) for c in checks]).encode())
    finally:
        slot.release()
    missing = len(checks) - len(verdicts)
    return verdicts + [PatternVerdict.UNCHECKED] * missing
