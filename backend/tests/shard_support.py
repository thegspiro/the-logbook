"""Split a pytest run into shards by test file, for ``--shard INDEX/TOTAL``.

The integration job outgrew one runner: on 2026-12-18 its 15,022 tests took 54
to 55 minutes, which was the job's limit, and a run was cancelled with every
test passed. CI now runs it as several legs, each given ``--shard i/N``.

A file goes to one shard, whole. Tests in a file share module-scoped fixtures
and the autouse guards registered per module, so splitting a file across
runners would build those twice and change what each test starts from.

The shard is a hash of the file's path, not its position in a sorted list.
With positions, adding one file would move every file after it to another
shard. With a hash, a new file lands on one shard and nothing else moves, so a
test that fails on a leg keeps failing on that leg until it is fixed.

``zlib.crc32`` and not ``hash()``: Python salts ``hash()`` for strings per
process, so two runners would disagree about which shard a file is on, and a
file could run on none of them.
"""

from __future__ import annotations

import zlib
from collections.abc import Iterable
from typing import TypeVar

_Item = TypeVar("_Item")


def parse_shard(value: str) -> tuple[int, int]:
    """Read ``INDEX/TOTAL``, where INDEX counts from 1.

    Raises ``ValueError`` for anything else. A shard that selected no tests
    because its index was mistyped would pass, so a bad value must stop the
    run rather than be read loosely.
    """
    index_text, separator, total_text = value.partition("/")
    if not separator or not index_text.isdigit() or not total_text.isdigit():
        raise ValueError(f"--shard takes INDEX/TOTAL, for example 1/3; got {value!r}")
    index, total = int(index_text), int(total_text)
    if total < 1 or not 1 <= index <= total:
        raise ValueError(
            f"--shard INDEX must be between 1 and TOTAL; got {index}/{total}"
        )
    return index, total


def shard_of(test_file: str, total: int) -> int:
    """The shard, counted from 1, that runs every test in ``test_file``.

    ``test_file`` is the file part of a pytest node id (``tests/test_x.py``):
    relative to the rootdir with forward slashes on every platform, so the
    answer is the same on every runner.
    """
    return zlib.crc32(test_file.encode("utf-8")) % total + 1


def file_of(nodeid: str) -> str:
    """The file part of a pytest node id."""
    return nodeid.split("::", 1)[0]


def split_items(
    items: Iterable[_Item], nodeids: Iterable[str], index: int, total: int
) -> tuple[list[_Item], list[_Item]]:
    """Divide ``items`` into those shard ``index`` of ``total`` runs and the rest."""
    kept: list[_Item] = []
    dropped: list[_Item] = []
    for item, nodeid in zip(items, nodeids, strict=True):
        if shard_of(file_of(nodeid), total) == index:
            kept.append(item)
        else:
            dropped.append(item)
    return kept, dropped
