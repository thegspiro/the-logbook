"""Forms and buttons placed in the text of a public website page.

A page's text is plain text split into paragraphs at blank lines. An element
is a paragraph of its own, in one of two exact shapes::

    [[form 3f0c...-uuid]]
    [[button about Read our story]]
    [[button https://example.org/tickets Buy tickets]]

It is kept in the text, not beside it, so its place among the paragraphs is
the only record of where it goes and cannot disagree with them. The editor
(``frontend/src/modules/public-portal/pageText.ts``) writes these and shows
each as a card, so nobody types one.

A paragraph that is not exactly one of these is text. That is what keeps the
website's rule that nothing typed is markup: no other bracket means anything.
"""

import re
from dataclasses import dataclass
from typing import Optional, Union
from urllib.parse import urlsplit

#: The pages a button can open, by the key each has in the website's menu.
BUTTON_PAGES = (
    "home",
    "about",
    "history",
    "events",
    "news",
    "minutes",
    "join",
    "support",
    "contact",
)

BUTTON_LABEL_MAX_LENGTH = 60
BUTTON_URL_MAX_LENGTH = 500

#: How a placed form is written, to look for one in the stored texts.
FORM_MARK = "[[form {form_id}]]"

#: Every text an element can be placed in, and the switch of the page it is on.
#: The home page has none.
TEXT_SWITCHES: dict[str, Optional[str]] = {
    "welcome_text": None,
    "about_text": "show_about",
    "join_text": "show_join",
    "support_text": "show_support",
    "contact_text": "show_contact",
}

_FORM = re.compile(r"\[\[form ([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\]\]")
_BUTTON = re.compile(
    r"\[\[button (\S{1,%d}) ([^\r\n\[\]]{1,%d})\]\]"
    % (BUTTON_URL_MAX_LENGTH, BUTTON_LABEL_MAX_LENGTH)
)
_LOOKS_LIKE_ONE = re.compile(r"\[\[(?:form|button)\b.*\]\]", re.DOTALL)


@dataclass(frozen=True)
class Words:
    """A paragraph."""

    text: str


@dataclass(frozen=True)
class PlacedForm:
    form_id: str


@dataclass(frozen=True)
class PlacedButton:
    label: str
    #: One of ``BUTTON_PAGES``, or ``None`` when it opens ``url``.
    page: Optional[str]
    url: Optional[str]


Block = Union[Words, PlacedForm, PlacedButton]


def paragraphs(text: Optional[str]) -> list[str]:
    """Plain text as paragraphs, split on blank lines."""
    if not text:
        return []
    normalized = text.replace("\r\n", "\n").replace("\r", "\n")
    return [block.strip() for block in normalized.split("\n\n") if block.strip()]


def _is_web_address(text: str) -> bool:
    try:
        parts = urlsplit(text)
        # Read for its error: urlsplit checks a port only when asked for it.
        parts.port
    except ValueError:
        return False
    return (
        parts.scheme == "https"
        and bool(parts.hostname)
        and not parts.username
        and not parts.password
        and text.isprintable()
    )


def _element(paragraph: str) -> Union[PlacedForm, PlacedButton, None]:
    if form := _FORM.fullmatch(paragraph):
        return PlacedForm(form.group(1))
    button = _BUTTON.fullmatch(paragraph)
    if button is None or not (label := button.group(2).strip()):
        return None
    target = button.group(1)
    if target in BUTTON_PAGES:
        return PlacedButton(label, page=target, url=None)
    if _is_web_address(target):
        return PlacedButton(label, page=None, url=target)
    return None


def blocks(text: Optional[str]) -> list[Block]:
    """A page's text as its paragraphs and the elements among them, in order."""
    return [_element(part) or Words(part) for part in paragraphs(text)]


def words_only(text: Optional[str]) -> list[str]:
    """The paragraphs alone, for a summary or a feed that can hold no form."""
    return [block.text for block in blocks(text) if isinstance(block, Words)]


def placed_forms(text: Optional[str]) -> set[str]:
    """The ids of the forms placed in *text*."""
    return {block.form_id for block in blocks(text) if isinstance(block, PlacedForm)}


def refuse_broken(text: Optional[str]) -> None:
    """Raise ``ValueError`` for an element that would be printed as text."""
    for block in blocks(text):
        if isinstance(block, Words) and _LOOKS_LIKE_ONE.fullmatch(block.text):
            raise ValueError(
                "A form or button in the text is not complete. Remove it and "
                "insert it again"
            )
