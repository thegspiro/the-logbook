"""A form's validation pattern can never hold up the server (owner decision
2026-12-16, FORM2-37). ``(a+)+$`` against a long run of a's and one b would
otherwise run for hours holding the interpreter lock."""

import asyncio
import time

import pytest

from app.models.forms import FieldType, FormField
from app.services.forms_service import PATTERN_UNCHECKED_ERROR, FormsService
from app.utils import pattern_check
from app.utils.pattern_check import PatternVerdict, check_patterns

pytestmark = pytest.mark.unit

SLOW_PATTERN = r"(a+)+$"
SLOW_ANSWER = "a" * 60 + "b"


async def test_the_verdicts_come_back_in_order():
    assert await check_patterns(
        [
            (r"\d{5}", "22046"),
            (r"\d{5}", "22046-1"),
            (r"(", "anything"),
            (r"[é-ü]+", "éü"),
        ]
    ) == [
        PatternVerdict.MATCH,
        PatternVerdict.NO_MATCH,
        PatternVerdict.BAD_PATTERN,
        PatternVerdict.MATCH,
    ]


async def test_nothing_to_check_starts_no_process(monkeypatch):
    monkeypatch.setattr(pattern_check, "_run", None)
    assert await check_patterns([]) == []


async def test_a_runaway_pattern_is_stopped_and_the_server_keeps_answering(monkeypatch):
    monkeypatch.setattr(pattern_check, "TIME_LIMIT_SECONDS", 1.0)
    beats = 0

    async def heartbeat():
        nonlocal beats
        while True:
            beats += 1
            await asyncio.sleep(0.05)

    beating = asyncio.create_task(heartbeat())
    started = time.monotonic()
    verdicts = await check_patterns(
        [(r"\d", "1"), (SLOW_PATTERN, SLOW_ANSWER), (r"\d", "2")]
    )
    beating.cancel()

    assert verdicts[1:] == [PatternVerdict.UNCHECKED, PatternVerdict.UNCHECKED]
    assert time.monotonic() - started < 10
    assert beats > 5


async def test_a_flood_waits_for_a_free_child_then_gives_up(monkeypatch):
    monkeypatch.setattr(pattern_check, "SLOT_WAIT_SECONDS", 0.05)
    slot = pattern_check._slot()
    for _ in range(pattern_check.MAX_CHILDREN):
        await slot.acquire()
    try:
        assert await check_patterns([(r"\d", "1")]) == [PatternVerdict.UNCHECKED]
    finally:
        for _ in range(pattern_check.MAX_CHILDREN):
            slot.release()


async def test_an_answer_that_could_not_be_checked_is_refused(monkeypatch):
    monkeypatch.setattr(pattern_check, "TIME_LIMIT_SECONDS", 0.5)
    field = FormField(
        id="f1",
        label="Badge",
        field_type=FieldType.TEXT,
        validation_pattern=SLOW_PATTERN,
    )

    data, error = await FormsService.sanitize_submission({"f1": SLOW_ANSWER}, [field])

    assert data == {}
    assert error == PATTERN_UNCHECKED_ERROR.format(label="Badge")


async def test_the_answer_is_checked_as_it_was_typed():
    """An answer is stored as typed, so the pattern sees the apostrophe."""
    field = FormField(
        id="f1",
        label="Surname",
        field_type=FieldType.TEXT,
        validation_pattern=r"[A-Z]'[A-Za-z]+",
    )

    data, error = await FormsService.sanitize_submission({"f1": "O'Brien"}, [field])

    assert error is None
    assert data == {"f1": "O'Brien"}
