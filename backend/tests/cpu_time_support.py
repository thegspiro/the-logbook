"""Time what a block of code costs, not how busy the test process is.

A test that holds a parser to a time limit is asking what one input costs. Wall
time also counts the other jobs on a CI runner, and either clock counts a
garbage collection that happens to start inside the block: in a worker that has
run most of the suite, a full collection takes several seconds. Both failed
such a test on code that takes milliseconds.
"""

import gc
import time
from collections.abc import Iterator
from contextlib import contextmanager


class CpuTime:
    seconds: float = 0.0


@contextmanager
def cpu_time() -> Iterator[CpuTime]:
    """Processor seconds this thread spends in the block, collector paused."""
    taken = CpuTime()
    was_enabled = gc.isenabled()
    gc.disable()
    started = time.thread_time()
    try:
        yield taken
    finally:
        taken.seconds = time.thread_time() - started
        if was_enabled:
            gc.enable()
