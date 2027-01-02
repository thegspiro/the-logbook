"""Which Logbook event another application's event is, as pure functions.

A clear match is linked without asking: the same evening, about the same time
and the same name, and nothing else close. Anything less is left to a person,
because a sign-up on the wrong event tells a member to come on the wrong day.
"""

import re
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from difflib import SequenceMatcher
from typing import Optional
from zoneinfo import ZoneInfo

CLEAR_NAME = 0.8
CLEAR_GAP = timedelta(minutes=60)
SIMILAR_NAME = 0.55
SUGGEST_GAP = timedelta(hours=2)
SUGGEST_DAYS = 7
MAX_SUGGESTIONS = 5

# Two applications write the same drill as "Monthly Drill" and "Drill - Monthly
# (Jan 12)"; the date is compared on its own.
_NOISE = re.compile(
    r"\b(the|a|an|at|of|for|and|on|in|jan|feb|mar|apr|may|jun|jul|aug|sep|sept|"
    r"oct|nov|dec|january|february|march|april|june|july|august|september|"
    r"october|november|december|\d{1,4}(st|nd|rd|th)?)\b"
)


@dataclass(frozen=True)
class SourceEvent:
    id: str
    title: str
    starts_at: datetime
    ends_at: Optional[datetime]


@dataclass(frozen=True)
class OurEvent:
    id: str
    title: str
    starts_at: datetime


@dataclass(frozen=True)
class Match:
    # Set when there is exactly one clear match.
    clear: Optional[str]
    # Event ids, likeliest first.
    suggestions: Sequence[str]


def as_utc(moment: datetime) -> datetime:
    """MySQL hands a UTC time back without saying so."""
    return moment if moment.tzinfo else moment.replace(tzinfo=timezone.utc)


def _words(title: str) -> list[str]:
    plain = re.sub(r"[^a-z0-9 ]+", " ", title.casefold())
    words = _NOISE.sub(" ", plain).split()
    return words or plain.split()


def name_likeness(one: str, other: str) -> float:
    """0 to 1, whatever the word order, case, punctuation and dates."""
    a, b = _words(one), _words(other)
    if not a or not b:
        return 0.0
    as_written = SequenceMatcher(None, " ".join(a), " ".join(b)).ratio()
    in_order = SequenceMatcher(None, " ".join(sorted(a)), " ".join(sorted(b))).ratio()
    return max(as_written, in_order)


def match_event(
    source: SourceEvent,
    ours: Sequence[OurEvent],
    tz: ZoneInfo,
    taken: frozenset[str] = frozenset(),
) -> Match:
    """``taken`` events already stand for another event of theirs, so none of
    them is a clear match; a person may still choose one."""
    starts = as_utc(source.starts_at)
    day = starts.astimezone(tz).date()
    clear: list[str] = []
    scored: list[tuple[float, str]] = []
    for event in ours:
        gap = abs(as_utc(event.starts_at) - starts)
        if gap > timedelta(days=SUGGEST_DAYS):
            continue
        likeness = name_likeness(source.title, event.title)
        same_day = as_utc(event.starts_at).astimezone(tz).date() == day
        if same_day and gap <= CLEAR_GAP and likeness >= CLEAR_NAME:
            clear.append(event.id)
        if likeness >= SIMILAR_NAME or gap <= SUGGEST_GAP:
            # A day off costs a little; the name says more than the hour.
            score = likeness - gap / timedelta(days=SUGGEST_DAYS) / 2
            scored.append((score, event.id))
    scored.sort(key=lambda pair: (-pair[0], pair[1]))
    only = clear[0] if len(clear) == 1 and clear[0] not in taken else None
    return Match(
        clear=only, suggestions=[event_id for _, event_id in scored[:MAX_SUGGESTIONS]]
    )
