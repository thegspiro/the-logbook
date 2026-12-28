"""Reading a list of names pasted from meeting minutes.

A secretary confirming a past meeting pastes the roll from its minutes, and the
members on it are ticked. Minutes are written by people, so the list arrives one
name to a line, or separated by commas, in "Last, First" order, with offices and
ranks attached. This reads those shapes and nothing cleverer: a name is
``matched`` only when a first and last name together fit exactly one member.
Anything less -- an initial, a surname alone, two members of one name -- is
returned as a question for the secretary, because a wrong tick can give or cost
somebody a vote.

Pure functions; no database.
"""

import re
import unicodedata
from dataclasses import dataclass, field
from typing import List, Optional, Sequence, Tuple

MAX_TEXT = 20_000
MAX_NAMES = 500


@dataclass(frozen=True)
class NamedMember:
    user_id: str
    first: str
    last: str
    preferred: str = ""


@dataclass
class NameMatch:
    """One pasted name: exactly one of a match, some candidates, or neither."""

    text: str
    user_id: Optional[str] = None
    candidate_ids: List[str] = field(default_factory=list)


# Written before a name in minutes. "Chief" and the like never stand alone as
# a member's first name often enough to be worth the wrong "no match".
_TITLES = frozenset(
    "mr mrs ms miss dr rev hon chief asst assistant deputy battalion division "
    "capt captain lt lieutenant sgt sergeant ff firefighter emt paramedic "
    "president vice vp secretary treasurer trustee chairman chair chairperson "
    "director member members prez pres sec treas past ex bro brother sister "
    "engineer probationary probie".split()
)
_SUFFIXES = frozenset("jr sr ii iii iv v esq".split())
_LEADING_MARK = re.compile(
    r"^\s*(?:[-*\u2022\u2013\u2014]+|\(?\d{1,3}[.)]|\d{1,3}\s)\s*"
)
_PARENTHESES = re.compile(r"\([^)]*\)|\[[^\]]*\]")
# "John Adams - President": a dash with space around it, so a double-barrelled
# surname is left whole.
_AFTER_DASH = re.compile(r"\s[-\u2013\u2014]+\s.*$")
_LABEL = re.compile(r"^[^:]{0,60}:\s*")
_AND = re.compile(r"\s+(?:and|&)\s+", re.IGNORECASE)
_NON_NAME = re.compile(r"[^\w\s'-]")


def _key(value: str) -> str:
    """Lower case, no accents, no punctuation, single spaces."""
    plain = "".join(
        c
        for c in unicodedata.normalize("NFKD", value.replace("\u2019", "'"))
        if not unicodedata.combining(c)
    )
    plain = _NON_NAME.sub(" ", plain).replace("'", "").replace("-", " ")
    return " ".join(plain.casefold().split())


def _words(value: str) -> List[str]:
    words = _key(value).split()
    while len(words) > 1 and words[0] in _TITLES:
        words = words[1:]
    while len(words) > 1 and words[-1] in _SUFFIXES:
        words = words[:-1]
    return words


def _surname(member: NamedMember) -> str:
    return " ".join(_words(member.last))


def _firsts(member: NamedMember) -> List[str]:
    return [k for k in (_key(member.first), _key(member.preferred)) if k]


def _exact(first: str, last: str, members: Sequence[NamedMember]) -> List[NamedMember]:
    return [m for m in members if _surname(m) == last and first in _firsts(m)]


def _full_matches(
    words: List[str], members: Sequence[NamedMember]
) -> List[NamedMember]:
    """Members whose first and last names are ``words``, a middle name or
    initial between them allowed."""
    found: dict[str, NamedMember] = {}
    for split in range(1, len(words)):
        last = " ".join(words[split:])
        for end in range(1, split + 1):
            for member in _exact(" ".join(words[:end]), last, members):
                found[member.user_id] = member
    return list(found.values())


def _possible(words: List[str], members: Sequence[NamedMember]) -> List[NamedMember]:
    """Members a partial name could mean: a surname alone, or an initial or
    short first name with it, in either order."""
    whole = " ".join(words)
    found: dict[str, NamedMember] = {}
    for member in members:
        surname = _surname(member)
        if not surname:
            continue
        if whole == surname:
            found[member.user_id] = member
            continue
        rest = ""
        if whole.endswith(f" {surname}"):
            rest = whole[: -len(surname) - 1]
        elif whole.startswith(f"{surname} "):
            rest = whole[len(surname) + 1 :]
        if not rest:
            continue
        given = rest.split()[0]
        if any(f.startswith(given) or given.startswith(f) for f in _firsts(member)):
            found[member.user_id] = member
    return list(found.values())


def _read(words: List[str], text: str, members: Sequence[NamedMember]) -> NameMatch:
    exact = _full_matches(words, members)
    if len(exact) == 1:
        return NameMatch(text, user_id=exact[0].user_id)
    hits = exact or _possible(words, members)
    return NameMatch(text, candidate_ids=[m.user_id for m in hits])


def _reversed_match(
    last: str, first: str, members: Sequence[NamedMember]
) -> Optional[NameMatch]:
    """``last, first`` as one name, if a member answers to it."""
    last_words, first_words = _words(last), _words(first)
    if not last_words or not first_words:
        return None
    match = _read(
        [*first_words, *last_words], f"{last.strip()}, {first.strip()}", members
    )
    return match if match.user_id or match.candidate_ids else None


def _clean(part: str) -> str:
    part = _PARENTHESES.sub(" ", _LEADING_MARK.sub("", part))
    return " ".join(_AFTER_DASH.sub("", part).split())


def match_names(text: str, members: Sequence[NamedMember]) -> List[NameMatch]:
    """Each name in ``text``, once, in the order written."""
    results: List[NameMatch] = []
    seen: set[str] = set()

    def add(match: NameMatch) -> None:
        key = match.user_id or _key(match.text)
        if key and key not in seen and len(results) < MAX_NAMES:
            seen.add(key)
            results.append(match)

    for line in re.split(r"[\n\r;\t]+", text[:MAX_TEXT]):
        parts = [
            cleaned
            for chunk in _LABEL.sub("", line).split(",")
            for piece in _AND.split(chunk)
            if (cleaned := _clean(piece))
        ]
        index = 0
        while index < len(parts):
            words = _words(parts[index])
            following = parts[index + 1] if index + 1 < len(parts) else None
            if following and _key(following) in _SUFFIXES:
                # "Adams, Jr." is one name, and the suffix settles nothing.
                parts.pop(index + 1)
                continue
            if words and (len(words) > 1 or words[0] not in _TITLES):
                single = _read(words, parts[index], members)
                # A whole name on its own is never half of "Last, First".
                pair: Optional[Tuple[str, str]] = (
                    (parts[index], following)
                    if following and single.user_id is None
                    else None
                )
                joined = _reversed_match(*pair, members) if pair else None
                if joined is not None:
                    add(joined)
                    index += 2
                    continue
                add(single)
            index += 1
    return results
