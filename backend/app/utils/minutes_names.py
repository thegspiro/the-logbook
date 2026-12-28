"""Reading a list of names pasted from meeting minutes.

A secretary confirming a past meeting pastes the roll from its minutes, and the
members on it are ticked. Minutes are written by people, so the list arrives one
name to a line, or separated by commas, in "Last, First" order, with offices and
ranks attached. This reads those shapes and nothing cleverer: a name is
``matched`` only when every word of it fits exactly one member. Anything less --
an initial, a surname alone, a word the roster does not explain, two members of
one name -- is returned as a question for the secretary, because a wrong tick can give or cost
somebody a vote.

Pure functions; no database.
"""

import re
import unicodedata
from dataclasses import dataclass, field
from typing import Dict, List, Optional, Sequence, Tuple

MAX_TEXT = 20_000
MAX_NAMES = 500
# Longer than any name with its title: a paragraph, not an entry on a roll.
_MAX_WORDS = 12


@dataclass(frozen=True)
class NamedMember:
    user_id: str
    first: str
    last: str
    preferred: str = ""
    middle: str = ""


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


@dataclass(frozen=True)
class _Known:
    """A member with their names already in comparable form."""

    user_id: str
    firsts: Tuple[Tuple[str, ...], ...]
    middle: Tuple[str, ...]


# The members of each surname, so a pasted name is compared with those alone.
_Roster = Dict[str, List[_Known]]


def _index(members: Sequence[NamedMember]) -> _Roster:
    roster: _Roster = {}
    for m in members:
        surname = " ".join(_words(m.last))
        if surname:
            firsts = tuple(
                tuple(k.split()) for k in (_key(m.first), _key(m.preferred)) if k
            )
            known = _Known(m.user_id, firsts, tuple(_key(m.middle).split()))
            roster.setdefault(surname, []).append(known)
    return roster


def _explains(middle: Sequence[str], member: _Known, maybe: bool) -> bool:
    """Whether the words between a first and last name fit this member.

    Their own middle name does, and so does its initial. An initial is let
    through when no middle name is on file. Any other word is unexplained: it
    may be the first half of a double surname, which is somebody else. With
    ``maybe``, a member with no middle name on file fits any: theirs is only
    not known.
    """
    if not middle or tuple(middle) == member.middle:
        return True
    if any(len(word) > 1 for word in middle):
        return maybe and not member.middle
    return not member.middle or list(middle) == [w[0] for w in member.middle]


def _full_matches(
    words: List[str], roster: _Roster, maybe: bool = False
) -> List[_Known]:
    """Members whose first and last names, with nothing left over, are
    ``words``. ``maybe`` as in ``_explains``."""
    found: Dict[str, _Known] = {}
    for split in range(1, len(words)):
        for member in roster.get(" ".join(words[split:]), ()):
            for first in member.firsts:
                if tuple(words[: len(first)]) == first and len(first) <= split:
                    if _explains(words[len(first) : split], member, maybe):
                        found[member.user_id] = member
    return list(found.values())


def _possible(words: List[str], roster: _Roster) -> List[_Known]:
    """Members a partial name could mean: a surname alone, or an initial or
    short first name with it, in either order."""
    found = {m.user_id: m for m in roster.get(" ".join(words), ())}
    for split in range(1, len(words)):
        for given, surname in (
            (words[0], words[split:]),
            (words[split], words[:split]),
        ):
            for member in roster.get(" ".join(surname), ()):
                firsts = [" ".join(f) for f in member.firsts]
                if any(f.startswith(given) or given.startswith(f) for f in firsts):
                    found[member.user_id] = member
    return list(found.values())


def _read(words: List[str], text: str, roster: _Roster) -> NameMatch:
    if len(words) > _MAX_WORDS:
        return NameMatch(text)
    exact = _full_matches(words, roster)
    fits = _full_matches(words, roster, maybe=True)
    if len(exact) == 1 and len(fits) == 1:
        return NameMatch(text, user_id=exact[0].user_id)
    hits = fits if exact else [*fits, *_possible(words, roster)]
    return NameMatch(text, candidate_ids=list({m.user_id: 0 for m in hits}))


def _reversed_match(last: str, first: str, roster: _Roster) -> Optional[NameMatch]:
    """``last, first`` as one name, if a member answers to it."""
    last_words, first_words = _words(last), _words(first)
    if not last_words or not first_words:
        return None
    surname = " ".join(last_words)
    if surname not in roster:
        return None  # "J. Adams, Tom Baker" is two people
    words, text = [*first_words, *last_words], f"{last.strip()}, {first.strip()}"
    alone = _full_matches(first_words, roster)
    if alone:
        # "Adams, Tom Baker" is two people, unless the pair is a member's whole
        # name as well: then it could be either, and the secretary decides.
        joined = _full_matches(words, roster)
        if not joined:
            return None
        either = [*joined, *alone, *roster[surname]]
        return NameMatch(text, candidate_ids=list({m.user_id: 0 for m in either}))
    match = _read(words, text, roster)
    return match if match.user_id or match.candidate_ids else None


def _clean(part: str) -> str:
    part = _PARENTHESES.sub(" ", _LEADING_MARK.sub("", part))
    return " ".join(_AFTER_DASH.sub("", part).split())


def match_names(text: str, members: Sequence[NamedMember]) -> List[NameMatch]:
    """Each name in ``text``, once, in the order written."""
    results: List[NameMatch] = []
    seen: set[str] = set()
    roster = _index(members)

    def add(match: NameMatch) -> None:
        key = match.user_id or _key(match.text)
        if key and key not in seen and len(results) < MAX_NAMES:
            seen.add(key)
            results.append(match)

    for line in re.split(r"[\n\r;\t]+", text[:MAX_TEXT]):
        # Runs of spaces are collapsed first: the patterns below would try
        # every one of them.
        line = " ".join(line.split())
        parts = [
            cleaned
            for chunk in _LABEL.sub("", line).split(",")
            for piece in _AND.split(chunk)
            if (cleaned := _clean(piece))
        ]
        index = 0
        while index < len(parts) and len(results) < MAX_NAMES:
            words = _words(parts[index])
            following = parts[index + 1] if index + 1 < len(parts) else None
            if following and _key(following) in _SUFFIXES:
                # "Adams, Jr." is one name, and the suffix settles nothing.
                parts.pop(index + 1)
                continue
            if words and (len(words) > 1 or words[0] not in _TITLES):
                single = _read(words, parts[index], roster)
                # A whole name on its own is never half of "Last, First".
                pair: Optional[Tuple[str, str]] = (
                    (parts[index], following)
                    if following and single.user_id is None
                    else None
                )
                joined = _reversed_match(*pair, roster) if pair else None
                if joined is not None:
                    add(joined)
                    index += 2
                    continue
                add(single)
            index += 1
    return results
