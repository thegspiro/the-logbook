"""
Default Email Templates — Department Storefront

The ten notices the store sends, as editable templates.

These render into the same shell as every other default template — the one
:func:`app.services.email_theme.build_shell` builds — so the storefront's mail
looks like the rest of the platform's and an admin editing one finds what they
expect. Each body here reproduces what ``storefront_notification_service``
composes in code, so a department that has never opened the Email Templates
screen and one that has just accepted the defaults receive the same email.

The store's own colourway is violet. The four notices that carry a status the
member has to act on — cancelled, payment reminder, payment received, ordering
open — keep the accent that says so, because "your order was cancelled" and
"your order is confirmed" arriving in the same violet is the one place a
category colour would cost more than it buys.

**Why the ``_html`` variables exist.** The template system substitutes
``{{name}}`` and has no loops or conditionals, but a store email is mostly a
table of order lines and a set of pay buttons whose content depends on which
methods are configured. So the service renders those parts and injects them
through ``_RAW_HTML_VARIABLES`` — the same arrangement property return
reminders use for ``items_list_html`` and elections use for
``ballot_items_html``. Everything an admin would actually want to reword is
plain prose in these bodies; everything computed is one variable.

Deleting a computed variable from a body is allowed and does what it looks
like: remove ``{{payment_block_html}}`` from the confirmation and members stop
being told how to pay.

**Each ``_html`` variable has a ``_text`` twin** for the plain-text body,
derived from it by :func:`fragment_text`. The plain-text bodies used to be a
single sentence ("Order ORD-2026-0042 has a balance of $53.00."), so a member
whose client shows the text part, or whose phone previews it, was never told
what they ordered, how to pay, or where to collect it. Deriving the text from
the same fragment, rather than writing a second builder beside each one, is
what keeps the two parts from saying different things.
"""

import re
from html.parser import HTMLParser
from typing import Any, Dict, List, Optional

from app.models.email_template import EmailTemplateType
from app.services.email_theme import (
    ACCENT_AMBER,
    ACCENT_GREEN,
    ACCENT_RED,
    ACCENT_VIOLET,
    TABLE_STYLE,
    TD_STYLE,
    TFOOT_STYLE,
    TH_STYLE,
    build_shell,
)


def _shell(
    title: str,
    content: str,
    accent: str = ACCENT_VIOLET,
    chip: str = "",
    subtitle: str = "",
    layout: str = "notice",
    tab_note: str = "",
) -> str:
    """The house shell, with the store's name in the lockup.

    A thin wrapper rather than a second layout: ``build_shell`` is the only
    place the chrome is written, and this exists purely to default the accent
    to the store's colourway and put ``{{store_name}}`` where the department
    name would otherwise go. A member reading a store receipt is dealing with
    the store, which may be named something other than the department.
    """
    return build_shell(
        title,
        content,
        accent=accent,
        chip=chip,
        subtitle=subtitle,
        brand="{{store_name}}",
        layout=layout,
        tab_note=tab_note,
    )


_FOOTER_TEXT = """
{{footer_text}}"""


# ----------------------------------------------------------------------
# Order notices
# ----------------------------------------------------------------------

ORDER_CONFIRMATION_SUBJECT = "Order {{order_number}} received"
ORDER_CONFIRMATION_HTML = _shell(
    "Order {{order_number}} received",
    """        <p>Hi {{first_name}},</p>
        <p>Thanks for your order from the {{store_name}}. Your order number is
           <strong>{{order_number}}</strong>.</p>
        {{items_table_html}}
        {{payment_block_html}}
        {{receipt_footer_html}}""",
    chip="Receipt",
    subtitle="Total {{order_total}}",
    layout="receipt",
    tab_note="Order {{order_number}}",
)
ORDER_CONFIRMATION_TEXT = """Hi {{first_name}},

Thanks for your order from the {{store_name}}. Your order number is
{{order_number}}.

{{items_table_text}}

{{payment_block_text}}

{{receipt_footer_text}}
""" + _FOOTER_TEXT

NEW_ORDER_ADMIN_SUBJECT = "New store order {{order_number}}"
NEW_ORDER_ADMIN_HTML = _shell(
    "New Store Order",
    """        <p><strong>{{customer_name}}</strong> placed order
           <strong>{{order_number}}</strong>.</p>
        {{items_table_html}}
        {{member_notes_html}}""",
    chip="New order",
    subtitle="{{order_total}}",
    tab_note="Order {{order_number}}",
)
NEW_ORDER_ADMIN_TEXT = """{{customer_name}} placed order {{order_number}}.

{{items_table_text}}

{{member_notes_text}}
""" + _FOOTER_TEXT

ORDER_UPDATE_SUBJECT = "Order {{order_number}}{{status_subject_suffix}}"
ORDER_UPDATE_HTML = _shell(
    "Order Update",
    """        <p>Update on your order <strong>{{order_number}}</strong>{{status_label_suffix}}.</p>
        <p style="white-space:pre-line;">{{update_message}}</p>
        {{payment_block_html}}""",
    chip="Update",
    subtitle="{{order_number}}",
)
ORDER_UPDATE_TEXT = """Update on your order {{order_number}}{{status_label_suffix}}.

{{update_message}}

{{payment_block_text}}
""" + _FOOTER_TEXT

ORDER_CANCELLED_SUBJECT = "Order {{order_number}} cancelled"
ORDER_CANCELLED_HTML = _shell(
    "Order Cancelled",
    """        <p>Your order <strong>{{order_number}}</strong> has been cancelled.</p>
        {{cancellation_reason_html}}
        {{refund_notice_html}}""",
    accent=ACCENT_RED,
    chip="Cancelled",
    subtitle="{{order_number}}",
)
ORDER_CANCELLED_TEXT = """Your order {{order_number}} has been cancelled.

{{cancellation_reason_text}}

{{refund_notice_text}}
""" + _FOOTER_TEXT

PAYMENT_REMINDER_SUBJECT = "Payment reminder — order {{order_number}}"
PAYMENT_REMINDER_HTML = _shell(
    "Payment Reminder",
    """        <p>Your order <strong>{{order_number}}</strong> still has a balance of
           <strong>{{balance_due}}</strong>.</p>
        {{items_table_html}}
        {{payment_block_html}}""",
    accent=ACCENT_AMBER,
    chip="Payment reminder",
    subtitle="{{balance_due}} outstanding",
    layout="receipt",
    tab_note="Order {{order_number}}",
)
PAYMENT_REMINDER_TEXT = (
    """Your order {{order_number}} still has a balance of {{balance_due}}.

{{items_table_text}}

{{payment_block_text}}
""" + _FOOTER_TEXT
)

PAYMENT_RECEIVED_SUBJECT = "Payment received — order {{order_number}}"
PAYMENT_RECEIVED_HTML = _shell(
    "Payment Received",
    """        {{payment_summary_html}}
        {{balance_notice_html}}""",
    accent=ACCENT_GREEN,
    chip="Payment received",
    subtitle="{{order_number}}",
)
PAYMENT_RECEIVED_TEXT = """{{payment_summary_text}}

{{balance_notice_text}}
""" + _FOOTER_TEXT


# ----------------------------------------------------------------------
# Order window notices
# ----------------------------------------------------------------------


# Every window notice shares a shape: a lead sentence the department may want
# to reword, the window's own name and description, whatever detail that
# particular notice adds (a deadline, a vendor, a delivery date), and the
# pickup instructions set on the window.
def _window_body(lead: str) -> str:
    return f"""        <p>{lead}</p>
        <p><strong>{{{{window_name}}}}</strong> — {{{{store_name}}}}</p>
        {{{{window_description_html}}}}
        {{{{window_extra_html}}}}
        {{{{pickup_instructions_html}}}}"""


def _window_text(lead: str) -> str:
    return f"""{lead}

{{{{window_name}}}} — {{{{store_name}}}}

{{{{window_description_text}}}}

{{{{window_extra_text}}}}

{{{{pickup_instructions_text}}}}
""" + _FOOTER_TEXT


WINDOW_OPEN_SUBJECT = "Store orders are open — {{window_name}}"
WINDOW_OPEN_HTML = _shell(
    "Ordering Is Open",
    _window_body("The department store is now taking orders."),
    accent=ACCENT_GREEN,
    chip="Now open",
    subtitle="{{window_name}}",
)
WINDOW_OPEN_TEXT = _window_text("The department store is now taking orders.")

WINDOW_CLOSING_SUBJECT = "Last call — {{window_name}} closes soon"
WINDOW_CLOSING_HTML = _shell(
    "Order Window Closing",
    _window_body("Last call — the store order window closes soon."),
    accent=ACCENT_AMBER,
    chip="Last call",
    subtitle="{{window_name}}",
)
WINDOW_CLOSING_TEXT = _window_text("Last call — the store order window closes soon.")

WINDOW_CLOSED_SUBJECT = "Ordering closed — {{window_name}}"
WINDOW_CLOSED_HTML = _shell(
    "Order Window Closed",
    _window_body("Ordering has closed and the department is placing the order."),
    chip="Closed",
    subtitle="{{window_name}}",
)
WINDOW_CLOSED_TEXT = _window_text(
    "Ordering has closed and the department is placing the order."
)

VENDOR_ORDER_PLACED_SUBJECT = "Order placed with the vendor — {{window_name}}"
VENDOR_ORDER_PLACED_HTML = _shell(
    "Order Placed",
    _window_body("Your order has been placed with the vendor."),
    chip="With the vendor",
    subtitle="{{window_name}}",
)
VENDOR_ORDER_PLACED_TEXT = _window_text("Your order has been placed with the vendor.")


# ----------------------------------------------------------------------
# Registration data
# ----------------------------------------------------------------------

# Variables the service injects as ready-made HTML rather than escaped text.
RAW_HTML_VARIABLES = {
    "items_table_html",
    "payment_block_html",
    "receipt_footer_html",
    "member_notes_html",
    "cancellation_reason_html",
    "refund_notice_html",
    "payment_summary_html",
    "balance_notice_html",
    "window_description_html",
    "window_extra_html",
    "pickup_instructions_html",
}

_ORDER_VARS = [
    {"name": "order_number", "description": "Order number, e.g. ORD-2026-0042"},
    {"name": "customer_name", "description": "Name of the member who ordered"},
    {"name": "first_name", "description": "Member's first name"},
    {"name": "store_name", "description": "Store name from the store settings"},
    {"name": "order_total", "description": "Order total, formatted"},
    {"name": "balance_due", "description": "Amount still owing, formatted"},
    {
        "name": "items_table_html",
        "description": "Table of ordered items with sizes, names and prices",
    },
]
_PAYMENT_BLOCK_VAR = {
    "name": "payment_block_html",
    "description": (
        "Balance due, a pay button per configured method, and your payment "
        "instructions. Remove it and members are not told how to pay."
    ),
}
_WINDOW_VARS = [
    {"name": "window_name", "description": "Name of the order window"},
    {"name": "store_name", "description": "Store name from the store settings"},
    {
        "name": "window_description_html",
        "description": "The window's description, if it has one",
    },
    {
        "name": "window_extra_html",
        "description": (
            "What this notice adds: the closing time, the vendor and expected "
            "delivery, or the message typed when the action was taken"
        ),
    },
    {
        "name": "pickup_instructions_html",
        "description": "The window's pickup instructions, if set",
    },
]

TEMPLATE_VARIABLES: Dict[str, List[Dict[str, str]]] = {
    EmailTemplateType.STOREFRONT_ORDER_CONFIRMATION.value: _ORDER_VARS
    + [
        _PAYMENT_BLOCK_VAR,
        {
            "name": "receipt_footer_html",
            "description": "The receipt footer from your store settings",
        },
    ],
    EmailTemplateType.STOREFRONT_NEW_ORDER_ADMIN.value: _ORDER_VARS
    + [
        {
            "name": "member_notes_html",
            "description": "Anything the member typed in the notes box",
        }
    ],
    EmailTemplateType.STOREFRONT_ORDER_UPDATE.value: _ORDER_VARS
    + [
        _PAYMENT_BLOCK_VAR,
        {"name": "update_message", "description": "The update being sent"},
        {
            "name": "status_label_suffix",
            "description": "The new status, as a phrase to append (may be empty)",
        },
        {
            "name": "status_subject_suffix",
            "description": "The new status, for the subject line (may be empty)",
        },
    ],
    EmailTemplateType.STOREFRONT_ORDER_CANCELLED.value: _ORDER_VARS
    + [
        {
            "name": "cancellation_reason_html",
            "description": "The reason given, if one was",
        },
        {
            "name": "refund_notice_html",
            "description": "A refund note, shown only when money had been paid",
        },
    ],
    EmailTemplateType.STOREFRONT_PAYMENT_REMINDER.value: _ORDER_VARS
    + [_PAYMENT_BLOCK_VAR],
    EmailTemplateType.STOREFRONT_PAYMENT_RECEIVED.value: _ORDER_VARS
    + [
        {
            "name": "payment_summary_html",
            "description": "What was received, by which method, against which order",
        },
        {
            "name": "balance_notice_html",
            "description": (
                "Either a paid-in-full line or the remaining balance with the "
                "pay buttons"
            ),
        },
    ],
    EmailTemplateType.STOREFRONT_WINDOW_OPEN.value: _WINDOW_VARS,
    EmailTemplateType.STOREFRONT_WINDOW_CLOSING.value: _WINDOW_VARS,
    EmailTemplateType.STOREFRONT_WINDOW_CLOSED.value: _WINDOW_VARS,
    EmailTemplateType.STOREFRONT_VENDOR_ORDER_PLACED.value: _WINDOW_VARS,
}

# Built from the same constants StorefrontNotificationService uses, so the
# preview a quartermaster approves is the table the member receives.
_SAMPLE_ITEMS_TABLE = (
    f'<table style="{TABLE_STYLE}">'
    "<thead><tr>"
    f'<th style="{TH_STYLE}text-align:left;">Item</th>'
    f'<th style="{TH_STYLE}text-align:center;">Qty</th>'
    f'<th style="{TH_STYLE}text-align:right;">Price</th>'
    f'<th style="{TH_STYLE}text-align:right;">Total</th></tr></thead>'
    "<tbody><tr>"
    f'<td style="{TD_STYLE}text-align:left;">Department Job Shirt<br>'
    '<span style="color:#6b7280;font-size:12px;">Large</span></td>'
    f'<td style="{TD_STYLE}text-align:center;">1</td>'
    f'<td style="{TD_STYLE}text-align:right;">$53.00</td>'
    f'<td style="{TD_STYLE}text-align:right;">$53.00</td>'
    "</tr></tbody>"
    f'<tfoot><tr><td colspan="3" style="{TFOOT_STYLE}text-align:right;">Total</td>'
    f'<td style="{TFOOT_STYLE}text-align:right;">$53.00</td></tr></tfoot></table>'
)
# Mirrors what StorefrontNotificationService._payment_block emits, panel and
# all. A sample that is merely plausible is worse than none: the preview is
# where an admin decides the layout is right, so a preview that shows loose
# paragraphs where the real mail shows a panel sends them to fix something
# that is not broken.
_SAMPLE_PAYMENT_BLOCK = (
    f'<div class="details" style="border-left-color: {ACCENT_VIOLET};">'
    "<p><strong>Balance due: $53.00</strong></p>"
    "<p>Send payment on Venmo to <strong>@YourDepartment</strong>.</p>"
    f'<p><a href="#" style="display:inline-block;background:{ACCENT_VIOLET};'
    "color:#ffffff;padding:10px 18px;border-radius:6px;text-decoration:none;"
    'font-weight:600;margin:0 8px 8px 0;">Pay with Venmo</a></p>'
    '<p class="fineprint" style="white-space:pre-line;">'
    "Include your order number with the payment.</p>"
    "</div>"
)

_SAMPLE_ORDER: Dict[str, str] = {
    "order_number": "ORD-2026-0042",
    "customer_name": "Sam Member",
    "first_name": "Sam",
    "store_name": "Department Store",
    "order_total": "$53.00",
    "balance_due": "$53.00",
    "items_table_html": _SAMPLE_ITEMS_TABLE,
    "payment_block_html": _SAMPLE_PAYMENT_BLOCK,
}

_SAMPLE_WINDOW: Dict[str, str] = {
    "window_name": "Fall job shirts",
    "store_name": "Department Store",
    "window_description_html": (
        "<p>Navy job shirts with your name embroidered on the chest.</p>"
    ),
    "window_extra_html": "<p>Orders close November 01, 2026.</p>",
    "pickup_instructions_html": (
        '<p class="fineprint">Collect at the station office after drill.</p>'
    ),
}

SAMPLE_CONTEXT: Dict[str, Dict[str, str]] = {
    EmailTemplateType.STOREFRONT_ORDER_CONFIRMATION.value: {
        **_SAMPLE_ORDER,
        "receipt_footer_html": (
            '<p style="color:#6b7280;">Questions? Ask the quartermaster.</p>'
        ),
    },
    EmailTemplateType.STOREFRONT_NEW_ORDER_ADMIN.value: {
        **_SAMPLE_ORDER,
        "member_notes_html": (
            "<p><strong>Member notes:</strong><br>Happy to collect at drill.</p>"
        ),
    },
    EmailTemplateType.STOREFRONT_ORDER_UPDATE.value: {
        **_SAMPLE_ORDER,
        "update_message": "Your order has arrived and is ready to collect.",
        "status_label_suffix": " — Ready for pickup",
        "status_subject_suffix": ": Ready for pickup",
        "payment_block_html": "",
    },
    EmailTemplateType.STOREFRONT_ORDER_CANCELLED.value: {
        **_SAMPLE_ORDER,
        "cancellation_reason_html": (
            '<p style="white-space:pre-line;">The vendor discontinued the style.</p>'
        ),
        "refund_notice_html": "",
    },
    EmailTemplateType.STOREFRONT_PAYMENT_REMINDER.value: dict(_SAMPLE_ORDER),
    EmailTemplateType.STOREFRONT_PAYMENT_RECEIVED.value: {
        **_SAMPLE_ORDER,
        "balance_due": "$0.00",
        "payment_summary_html": (
            "<p>We received <strong>$53.00</strong> via Venmo for order "
            "<strong>ORD-2026-0042</strong>.</p>"
        ),
        "balance_notice_html": "<p>Your order is paid in full. Thank you!</p>",
    },
    EmailTemplateType.STOREFRONT_WINDOW_OPEN.value: dict(_SAMPLE_WINDOW),
    EmailTemplateType.STOREFRONT_WINDOW_CLOSING.value: {
        **_SAMPLE_WINDOW,
        "window_extra_html": "<p>Ordering closes November 01, 2026.</p>",
    },
    EmailTemplateType.STOREFRONT_WINDOW_CLOSED.value: {
        **_SAMPLE_WINDOW,
        "window_extra_html": "<p>Expected delivery: December 15, 2026.</p>",
    },
    EmailTemplateType.STOREFRONT_VENDOR_ORDER_PLACED.value: {
        **_SAMPLE_WINDOW,
        "window_extra_html": (
            "<p>Ordered from <strong>Acme Apparel</strong>.</p>"
            "<p>Expected delivery: December 15, 2026.</p>"
        ),
    },
}

DEFAULT_TEMPLATE_DEFS: List[Dict[str, Any]] = [
    {
        "type": EmailTemplateType.STOREFRONT_ORDER_CONFIRMATION,
        "name": "Store — Order Confirmation",
        "subject": ORDER_CONFIRMATION_SUBJECT,
        "html": ORDER_CONFIRMATION_HTML,
        "text": ORDER_CONFIRMATION_TEXT,
        "description": (
            "Sent to a member the moment they place a store order. Carries the "
            "receipt and how to pay."
        ),
    },
    {
        "type": EmailTemplateType.STOREFRONT_NEW_ORDER_ADMIN,
        "name": "Store — New Order Alert",
        "subject": NEW_ORDER_ADMIN_SUBJECT,
        "html": NEW_ORDER_ADMIN_HTML,
        "text": NEW_ORDER_ADMIN_TEXT,
        "description": (
            "Sent to store managers and the extra notification recipients each "
            "time an order lands."
        ),
    },
    {
        "type": EmailTemplateType.STOREFRONT_ORDER_UPDATE,
        "name": "Store — Order Status Change",
        "subject": ORDER_UPDATE_SUBJECT,
        "html": ORDER_UPDATE_HTML,
        "text": ORDER_UPDATE_TEXT,
        "description": (
            "Sent when an order moves to ordered, ready for pickup or picked "
            "up, and when a quartermaster sends a note on an order."
        ),
    },
    {
        "type": EmailTemplateType.STOREFRONT_ORDER_CANCELLED,
        "name": "Store — Order Cancelled",
        "subject": ORDER_CANCELLED_SUBJECT,
        "html": ORDER_CANCELLED_HTML,
        "text": ORDER_CANCELLED_TEXT,
        "description": "Sent to a member when their store order is cancelled.",
    },
    {
        "type": EmailTemplateType.STOREFRONT_PAYMENT_REMINDER,
        "name": "Store — Payment Reminder",
        "subject": PAYMENT_REMINDER_SUBJECT,
        "html": PAYMENT_REMINDER_HTML,
        "text": PAYMENT_REMINDER_TEXT,
        "description": (
            "Sent to members still carrying a balance, on the schedule set in "
            "the store settings."
        ),
    },
    {
        "type": EmailTemplateType.STOREFRONT_PAYMENT_RECEIVED,
        "name": "Store — Payment Receipt",
        "subject": PAYMENT_RECEIVED_SUBJECT,
        "html": PAYMENT_RECEIVED_HTML,
        "text": PAYMENT_RECEIVED_TEXT,
        "description": (
            "Sent when a quartermaster records a payment, waives a balance or "
            "records a refund."
        ),
    },
    {
        "type": EmailTemplateType.STOREFRONT_WINDOW_OPEN,
        "name": "Store — Ordering Is Open",
        "subject": WINDOW_OPEN_SUBJECT,
        "html": WINDOW_OPEN_HTML,
        "text": WINDOW_OPEN_TEXT,
        "description": "Announced to every active member when an order window opens.",
    },
    {
        "type": EmailTemplateType.STOREFRONT_WINDOW_CLOSING,
        "name": "Store — Last Call",
        "subject": WINDOW_CLOSING_SUBJECT,
        "html": WINDOW_CLOSING_HTML,
        "text": WINDOW_CLOSING_TEXT,
        "description": (
            "Announced to every active member ahead of an order window closing."
        ),
    },
    {
        "type": EmailTemplateType.STOREFRONT_WINDOW_CLOSED,
        "name": "Store — Ordering Has Closed",
        "subject": WINDOW_CLOSED_SUBJECT,
        "html": WINDOW_CLOSED_HTML,
        "text": WINDOW_CLOSED_TEXT,
        "description": "Sent to everyone who ordered when the window closes.",
    },
    {
        "type": EmailTemplateType.STOREFRONT_VENDOR_ORDER_PLACED,
        "name": "Store — Order Placed With the Vendor",
        "subject": VENDOR_ORDER_PLACED_SUBJECT,
        "html": VENDOR_ORDER_PLACED_HTML,
        "text": VENDOR_ORDER_PLACED_TEXT,
        "description": (
            "Sent to everyone who ordered when the bulk order goes to the "
            "vendor. The update members chase."
        ),
    },
]


# ----------------------------------------------------------------------
# Plain-text twins of the computed fragments
# ----------------------------------------------------------------------


class _FragmentText(HTMLParser):
    """Read one of this module's HTML fragments as plain text.

    The fragments are a small, known vocabulary — paragraphs, line breaks, a
    table of order lines, pay buttons — so this handles exactly that: a
    paragraph or ``div`` ends a line, a table row is one line with its cells
    separated, a line break inside a cell becomes a dash so a size stays
    beside its item, and a link keeps its address, because a pay button with
    the URL dropped is a pay button nobody can press. A link outside a table
    takes a line of its own: the pay buttons sit side by side with nothing
    between them, so run together the next label would read as part of the
    previous URL. Text in an element styled ``white-space:pre-line`` keeps
    its line breaks, as the HTML shows them: those hold what a quartermaster
    typed, such as payment instructions written one step per line.
    """

    _BLOCKS = {"p", "div", "h1", "h2", "h3", "li", "table"}
    _VOID = {"br", "img", "hr", "input", "meta", "link"}

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.lines: List[str] = []
        self._line: List[str] = []
        self._cells: Optional[List[str]] = None
        self._href: Optional[str] = None
        self._link_text: List[str] = []
        # One entry per open element: whether it preserves line breaks.
        self._pre_line: List[bool] = []

    def _write(self, text: str) -> None:
        if self._href is not None:
            self._link_text.append(text)
        elif self._cells is not None:
            if not self._cells:
                self._cells.append("")
            self._cells[-1] += text
        else:
            self._line.append(text)

    def _end_line(self) -> None:
        line = " ".join("".join(self._line).split())
        self._line = []
        if line:
            self.lines.append(line)

    def handle_starttag(self, tag, attrs):
        style = (dict(attrs).get("style") or "").replace(" ", "")
        if tag not in self._VOID:
            self._pre_line.append("white-space:pre-line" in style)
        if tag == "tr":
            self._end_line()
            self._cells = []
        elif tag in ("td", "th") and self._cells is not None:
            self._cells.append("")
        elif tag == "br":
            if self._cells is not None:
                self._write(" — ")
            else:
                self._end_line()
        elif tag == "a":
            if self._cells is None:
                self._end_line()
            self._href = dict(attrs).get("href") or ""
            self._link_text = []
        elif tag in self._BLOCKS:
            self._end_line()

    def handle_endtag(self, tag):
        if tag not in self._VOID and self._pre_line:
            self._pre_line.pop()
        if tag == "a" and self._href is not None:
            label = " ".join("".join(self._link_text).split())
            href = self._href
            self._href = None
            if href and href not in ("#", label):
                self._write(f"{label}: {href}" if label else href)
            else:
                self._write(label)
            if self._cells is None:
                self._end_line()
        elif tag == "tr" and self._cells is not None:
            cells = [" ".join(cell.split()) for cell in self._cells]
            self._cells = None
            row = "   ".join(cell for cell in cells if cell)
            if row:
                self.lines.append(row)
        elif tag in self._BLOCKS:
            self._end_line()

    def handle_data(self, data):
        if not any(self._pre_line) or self._cells is not None:
            self._write(data)
            return
        for index, part in enumerate(data.split("\n")):
            if index:
                self._end_line()
            self._write(part)

    def text(self) -> str:
        self._end_line()
        return "\n".join(self.lines)


def fragment_text(fragment: str) -> str:
    """The plain-text reading of a computed ``_html`` fragment."""
    if not fragment:
        return ""
    parser = _FragmentText()
    parser.feed(fragment)
    parser.close()
    return parser.text()


def text_variable(name: str) -> str:
    """``items_table_html`` -> ``items_table_text``."""
    return name[: -len("_html")] + "_text"


def with_text_variables(context: Dict[str, Any]) -> Dict[str, Any]:
    """*context* plus the ``_text`` twin of every computed fragment it carries."""
    filled = dict(context)
    for name in RAW_HTML_VARIABLES:
        if name in context:
            filled.setdefault(text_variable(name), fragment_text(str(context[name])))
    return filled


_PLACEHOLDER = re.compile(r"\{\{\s*(\w+)\s*\}\}")
_EXTRA_BLANK_LINES = re.compile(r"\n[ \t]*\n(?:[ \t]*\n)+")


def tidy_text(text: str) -> str:
    """Close the gaps an empty variable leaves in a plain-text body.

    A text body lays each optional part out as its own paragraph, so a
    receipt footer the store never set would leave a run of blank lines.
    """
    return _EXTRA_BLANK_LINES.sub("\n\n", text).strip() + "\n"


def render_default_text(template_type: str, context: Dict[str, Any]) -> Optional[str]:
    """This module's default plain-text body for *template_type*, filled in.

    What a department that never opened Email Templates receives, so the
    text part is the same whether or not a template row exists.
    """
    for defn in DEFAULT_TEMPLATE_DEFS:
        if defn["type"].value == template_type:
            filled = with_text_variables(context)
            return tidy_text(
                _PLACEHOLDER.sub(
                    lambda match: str(filled.get(match.group(1), "")), defn["text"]
                )
            )
    return None


def _with_text_twins(variables: List[Dict[str, str]]) -> List[Dict[str, str]]:
    """*variables* plus a documented ``_text`` twin for each computed fragment."""
    twins = [
        {
            "name": text_variable(variable["name"]),
            "description": f"{variable['description']}, as plain text",
        }
        for variable in variables
        if variable["name"] in RAW_HTML_VARIABLES
    ]
    return variables + twins


for _type, _variables in TEMPLATE_VARIABLES.items():
    TEMPLATE_VARIABLES[_type] = _with_text_twins(_variables)
    SAMPLE_CONTEXT[_type] = with_text_variables(SAMPLE_CONTEXT[_type])
del _type, _variables
