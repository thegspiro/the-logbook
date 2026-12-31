"""
Email Service

Handles sending emails using SMTP or organization-specific email service configuration.
"""

import asyncio
import base64
import html as _html
import mimetypes
import os
import re
import smtplib
import time
import uuid
from datetime import datetime, timezone
from email import encoders
from email.header import decode_header, make_header
from email.mime.base import MIMEBase
from email.mime.multipart import MIMEMultipart
from email.mime.text import MIMEText
from email.parser import HeaderParser
from typing import Any, Dict, List, NamedTuple, Optional, Sequence, Tuple, Union

from loguru import logger

from app.core.config import settings
from app.core.security import email_fingerprint, email_fingerprints
from app.models.email_template import EmailTemplateType
from app.models.user import Organization
from app.schemas.organization import decrypt_settings_secrets
from app.services import file_storage_service as file_storage
from app.services.branding_service import email_logo_src
from app.services.email_template_service import EmailTemplateService
from app.services.email_theme import (
    ACCENT_RED,
    apply_email_appearance,
    build_email_document,
    build_logo_block,
    build_shell,
    colourway_context,
    fact,
    facts,
    find_element_end,
    read_email_appearance,
)
from app.services.gmail_api_sender import GmailApiSender
from app.utils.email_attachments import confined_template_attachments
from app.utils.email_providers import (
    is_valid_cloudflare_account_id,
    resolve_smtp_settings,
    stored_email_section,
    uses_google_service_account,
)
from app.utils.microsoft_oauth import acquire_access_token, xoauth2_string
from app.utils.org_timezone import ZONED_DATE_TIME_FORMAT, format_in_org_timezone

# Header injection control characters that must never appear in
# RFC 5322 unstructured fields (Subject, From display-name, etc.).
_HEADER_INJECTION_RE = re.compile(r"[\r\n\x00]")


# An attachment is a file path, or a (path, filename) pair when the name the
# recipient should see differs from the name on disk — stored template
# attachments live under UUID names.
AttachmentSpec = Union[str, Tuple[str, str]]


def _attachment_path_and_name(spec: AttachmentSpec) -> Tuple[str, str]:
    if isinstance(spec, tuple):
        path, name = spec
    else:
        path, name = spec, ""
    resolved = os.path.realpath(path)
    return resolved, name or os.path.basename(resolved)


def _sanitize_header(value: str) -> str:
    """Strip CR/LF/NUL from an email header value to prevent injection."""
    return _HEADER_INJECTION_RE.sub("", value)


def _redact_email(address: str) -> str:
    """Redact an email address for safe logging (HIPAA)."""
    if "@" in address:
        local, domain = address.rsplit("@", 1)
        return f"{local[0]}***@{domain}" if local else f"***@{domain}"
    return "***"


# 421 = service unavailable / too many connections, 432 = Exchange Online's
# "4.3.2 Concurrent connections limit exceeded" (more than three submissions
# from one mailbox at once), 451 = local error or temporary rate limit,
# 452 = insufficient system storage. All are transient.
_SMTP_RATE_LIMIT_CODES = (421, 432, 451, 452)


def _smtp_replies(exc: BaseException) -> List[Tuple[int, str]]:
    """The (code, text) replies carried by an SMTP rejection.

    ``SMTPRecipientsRefused`` (every RCPT refused) holds one reply per
    recipient and no code of its own; the recipient addresses are dropped so
    they are never logged.
    """
    if isinstance(exc, smtplib.SMTPResponseException):
        pairs = [(exc.smtp_code, exc.smtp_error)]
    elif isinstance(exc, smtplib.SMTPRecipientsRefused):
        pairs = list(exc.recipients.values())
    else:
        return []
    return [
        (code, text.decode("utf-8", "replace") if isinstance(text, bytes) else text)
        for code, text in pairs
    ]


def describe_send_failure(exc: BaseException) -> str:
    """An exception's class and SMTP reply codes, without the provider's text.

    A server refusing a recipient usually quotes the address in its reply.
    """
    codes = sorted({code for code, _ in _smtp_replies(exc)})
    return " ".join([type(exc).__name__, *(str(code) for code in codes)])


def _is_sending_quota_reply(code: int, text: str) -> bool:
    """Whether a reply means the sending account has exhausted its quota.

    Gmail and Google Workspace answer a sender over its daily limit with
    ``550 5.4.5 Daily user sending limit exceeded``; Exchange Online answers a
    mailbox over its daily SMTP AUTH recipient limit with
    ``554 5.2.0 STOREDRV.Submission.Exception:SubmissionQuotaExceededException``.
    The limit belongs to the account, not the recipient, so every later
    message in the batch would be refused the same way.

    Exchange Online is matched on the exception name rather than on 5.2.0,
    which it also uses for submission failures that are not about quota.
    """
    if not 500 <= code < 600:
        return False
    return "5.4.5" in text or "submissionquotaexceeded" in text.lower()


# One address, nothing else: no display name, no list, no whitespace. Deliberately
# narrow — this decides whether the department's stored contact address is fit
# for a Reply-To header, and "not fit" costs only the header, never the send.
_REPLY_TO_ADDRESS = re.compile(
    r"[^@\s<>,;:\"()\[\]]+@[^@\s<>,;:\"()\[\]]+\.[A-Za-z]{2,}"
)


# A <style> block the inliner consumes: any but one marked data-inline="false".
_INLINABLE_STYLE = re.compile(
    r'<style(?![^>]*\bdata-inline="false")[^>]*>(.*?)</style>', re.DOTALL
)
_INLINABLE_STYLE_WITH_SPACE = re.compile(
    r'\s*<style(?![^>]*\bdata-inline="false")[^>]*>.*?</style>\s*', re.DOTALL
)


def inline_email_css(html: str) -> str:
    """Inline ``<style>`` CSS into HTML element ``style=""`` attributes.

    Gmail and many email clients strip ``<style>`` blocks entirely, so
    class-based CSS never applies.  This function extracts rules from the
    first ``<style>`` block, converts simple selectors to inline styles,
    and removes the ``<style>`` block.

    A block marked ``<style data-inline="false">`` is neither parsed nor
    removed. That is the dark-mode stylesheet (``email_theme.DARK_CSS``): an
    ``@media`` rule has no inline form, so it only works if it reaches the
    client as a stylesheet. The parser below would also misread it — its
    rule pattern does not nest braces — so skipping it is required, not
    merely polite.

    Supported selectors:
    * ``body { ... }``
    * ``.classname { ... }``
    * ``.parent child { ... }`` (e.g. ``.header h1``, ``.content p``)
    """
    style_match = _INLINABLE_STYLE.search(html)
    if not style_match:
        return html
    css = style_match.group(1)

    # --- parse rules --------------------------------------------------
    class_styles: Dict[str, str] = {}
    child_styles: List[Tuple[str, str, str]] = []  # (parent_cls, child_tag, styles)

    for m in re.finditer(r"([^{}]+)\{([^}]+)\}", css):
        selector = m.group(1).strip()
        styles = re.sub(r"\s+", " ", m.group(2).strip()).rstrip(";") + ";"
        # These land inside style="…". A double quote — most often a quoted
        # font name — would close the attribute and spill the rest of the
        # declaration into the tag as bogus attributes. CSS accepts either
        # quote character, so swapping is lossless.
        styles = styles.replace('"', "'")

        # body { ... }
        if selector == "body":
            html = _merge_body_style(html, styles)
            continue

        # .parent child { ... }  (e.g. .header h1)
        compound = re.match(r"^\.([\w-]+)\s+([\w]+)$", selector)
        if compound:
            child_styles.append((compound.group(1), compound.group(2), styles))
            continue

        # .classname { ... }
        simple = re.match(r"^\.([\w-]+)$", selector)
        if simple:
            class_styles[simple.group(1)] = styles

    # --- inline class styles ------------------------------------------
    def _replace_class(match: re.Match[str]) -> str:
        tag = match.group(0)
        cls_m = re.search(r'class="([\w-]+)"', tag)
        if not cls_m or cls_m.group(1) not in class_styles:
            return tag
        return _add_style_to_tag(tag, class_styles[cls_m.group(1)])

    html = re.sub(
        r"<[a-zA-Z]\w*\b[^>]*\bclass=\"[\w-]+\"[^>]*/?>", _replace_class, html
    )

    # --- inline compound (parent > child) styles ----------------------
    for parent_cls, child_tag, styles in child_styles:
        html = _style_descendants(html, parent_cls, child_tag, styles)

    # --- remove <style> block -----------------------------------------
    html = _INLINABLE_STYLE_WITH_SPACE.sub("", html)

    return html


def _style_descendants(html: str, parent_cls: str, child_tag: str, styles: str) -> str:
    """Apply a ``.parent child`` rule to every matching descendant.

    Scoping by element depth rather than by "up to the next closing tag"
    matters more than it looks: the naive form stopped at the first ``</p>``,
    so ``.content p`` styled the opening paragraph of every email and left the
    rest to the client's defaults.  Since Gmail strips ``<style>`` and only
    the inlined attributes survive, that was the spacing most recipients
    actually saw.
    """
    open_re = re.compile(
        r"<([a-zA-Z]\w*)\b[^>]*\bclass=\"" + re.escape(parent_cls) + r"\"[^>]*?(/?)>"
    )
    child_re = re.compile(rf"<{re.escape(child_tag)}\b[^>]*?/?>", re.IGNORECASE)

    out: List[str] = []
    pos = 0
    while True:
        match = open_re.search(html, pos)
        if not match:
            break
        out.append(html[pos : match.end()])
        pos = match.end()
        if match.group(2) == "/":  # self-closing parent has no descendants
            continue
        end = find_element_end(html, match.end(), match.group(1))
        out.append(
            child_re.sub(lambda m: _add_style_to_tag(m.group(0), styles), html[pos:end])
        )
        pos = end
    out.append(html[pos:])
    return "".join(out)


def _merge_body_style(html: str, styles: str) -> str:
    """Add *styles* to the ``<body>`` tag, preserving existing inline styles."""
    body_m = re.search(r"<body\b([^>]*)>", html)
    if not body_m:
        return html
    attrs = body_m.group(1)
    existing = re.search(r'style="([^"]*)"', attrs)
    if existing:
        merged = f"{styles} {existing.group(1)}".strip()
        new_attrs = (
            attrs[: existing.start()] + f'style="{merged}"' + attrs[existing.end() :]
        )
    else:
        new_attrs = f'{attrs} style="{styles}"'
    return html[: body_m.start()] + f"<body{new_attrs}>" + html[body_m.end() :]


def _add_style_to_tag(tag: str, new_styles: str) -> str:
    """Add inline styles to an opening HTML tag.

    Existing inline styles take precedence (they are appended *after*
    the new class-derived styles so later declarations win).
    """
    existing_m = re.search(r'style="([^"]*)"', tag)
    if existing_m:
        merged = f"{new_styles} {existing_m.group(1)}".strip()
        return tag[: existing_m.start()] + f'style="{merged}"' + tag[existing_m.end() :]
    # Insert style before the closing > (or />)
    if tag.endswith("/>"):
        return tag[:-2] + f' style="{new_styles}" />'
    return tag[:-1] + f' style="{new_styles}">'


def build_email_logo_img(organization: Optional[Organization]) -> str:
    """Build a bare <img> tag for the org logo, or empty string.

    Use this when inserting into a template that already provides its own
    wrapper element (e.g. ``<div class="logo">{{organization_logo_img}}</div>``).

    Base64 data URIs are skipped because they can easily exceed Gmail's
    102 KB message-clipping threshold.
    """
    if not organization:
        return ""
    # An uploaded logo is a data URI, whose payload (often 100–500 KB) would
    # push the email over Gmail's 102 KB clipping limit; this is the hosted
    # rendering's address instead, or "" when there is none.
    logo_url = email_logo_src(getattr(organization, "logo", None))
    if not logo_url:
        return ""
    org_name = getattr(organization, "name", "Organization")
    safe_url = _html.escape(str(logo_url))
    safe_name = _html.escape(str(org_name))
    return (
        f'<img src="{safe_url}" alt="{safe_name}" '
        f'style="max-height:72px;max-width:200px;" />'
    )


def build_email_logo_html(organization: Optional[Organization]) -> str:
    """Build an <img> tag (inside a centered div) for the org logo.

    Returns an empty string when the organization has no logo configured.
    Use this in inline HTML emails where no wrapper element exists.
    """
    img = build_email_logo_img(organization)
    if not img:
        return ""
    return f'<div style="text-align:center;padding:16px 0;">' f"{img}</div>"


def build_email_logo_block(organization: Optional[Organization]) -> str:
    """The masthead's centred logo for *organization*, or an empty string.

    Thin wrapper over :func:`email_theme.build_logo_block` so callers holding
    an ``Organization`` do not each dig the two fields out themselves. The
    logic lives in ``email_theme`` because ``email_template_service`` needs it
    too and cannot import this module — the dependency runs the other way.
    """
    if not organization:
        return ""
    return build_logo_block(
        email_logo_src(getattr(organization, "logo", None)),
        getattr(organization, "name", "Organization"),
    )


def append_to_email_html(html_body: str, block: str) -> str:
    """Stack *block* as a card above the footer, wherever the body allows.

    Departments may have customized the welcome template, so the block cannot
    rely on a template variable: it goes before the rendered footer when there
    is one, else before ``</body>``, else at the end.
    """
    for marker in ('<div class="footer"', "</body>"):
        index = html_body.rfind(marker)
        if index != -1:
            return f"{html_body[:index]}{block}\n    {html_body[index:]}"
    return f"{html_body}\n{block}"


def wrap_email_body(
    organization: Optional[Organization],
    title: str,
    body_html: str,
    footer_text: str = "",
    header_color: str = "",
    chip: str = "",
    subtitle: str = "",
    footer_key: Optional[str] = None,
) -> str:
    """Wrap raw HTML content in the standard email template chrome.

    Produces the same shell as every default template, because it calls the
    same :func:`build_shell`. Use this for one-off emails in scheduled tasks
    that build HTML inline rather than going through the template system —
    they are the mail a department is most likely to receive looking like it
    came from somewhere else, precisely because nobody edits them.

    Args:
        organization: Org for the masthead. ``None`` omits the logo.
        title: Text for the ``<h1>``.
        body_html: Pre-escaped HTML for the content area.
        footer_text: Optional replacement for the whole footer block. Left
            empty — which is the usual case — the department's default footer
            is used, the same one its templates close with.
        header_color: The accent. It fills the tab and the button, and its
            tint fills the summary card under the tab. Callers pass hexes that are not ``ACCENT_*`` constants,
            which is why ``build_shell`` falls back rather than raising on
            an unmapped tint.
        chip: The category the tab names. Empty leaves a plain accent band.
        subtitle: Optional line under the title.
        footer_key: Which of the department's footers to close with, as a
            template would name it (``"public"`` for mail to someone outside
            the department). ``None`` takes the department's default.
    """
    # The department's default footer, so a one-off email from a scheduled
    # task closes the same way its templated mail does. *footer_text*
    # overrides the whole block for the few callers that need to say
    # something else.
    if footer_text:
        footer_block = f'<div class="footer"><p>{_html.escape(footer_text)}</p></div>'
    else:
        context = EmailTemplateService.build_context(
            {}, organization, footer_key=footer_key
        )
        footer_block = str(context.get("footer_html", ""))

    accent = header_color or ACCENT_RED
    body = build_shell(
        _html.escape(title),
        body_html,
        accent=accent,
        chip=chip,
        subtitle=subtitle,
        cache=False,
    )
    # build_shell writes the shell as a template and this path never goes
    # through variable substitution, so every token it emits is filled in
    # here. Missing the colourway ones once mailed a literal
    # "border-top-color: {{header_accent}};" and, on the test email, a chip
    # reading "{{status_chip}}" — to every scheduled task and alert, which
    # are exactly the sends nobody is looking at when they go out.
    for _key, _value in colourway_context(accent, chip).items():
        # status_chip is the one plain-text value here; the rest are hexes or
        # markup colourway_context already escaped. The template path escapes
        # it in _replace_variables, and this path has to do the same, because
        # the tab writes it straight into the markup.
        if _key == "status_chip":
            _value = _html.escape(str(_value))
        body = body.replace("{{" + _key + "}}", str(_value))
    body = body.replace(
        "{{organization_logo_block}}", build_email_logo_block(organization)
    )
    body = body.replace(
        "{{organization_name}}",
        _html.escape(getattr(organization, "name", "") or "") if organization else "",
    )
    body = body.replace("{{footer_html}}", footer_block)
    return build_email_document(title, body)


def _summarize_recipients(to_emails: List[str]) -> str:
    """Summarize a batch's addresses for MessageHistory.to_email.

    The column was VARCHAR(320), and a department message goes to the whole
    roster in one batch, so a joined list overflowed it. It is encrypted TEXT
    now, but the history screen still shows a legible sample rather than the
    roster: ``recipient_count`` carries the true number, and
    ``recipient_fingerprints`` is what search matches on.
    """
    joined = ", ".join(to_emails)
    if len(joined) <= 320:
        return joined
    kept: List[str] = []
    used = 0
    for address in to_emails:
        # 40 characters of headroom for the "… (+N more)" suffix.
        if used + len(address) + 2 > 280:
            break
        kept.append(address)
        used += len(address) + 2
    suffix = f"… (+{len(to_emails) - len(kept)} more)"
    return (", ".join(kept) + suffix)[:320]


# A link in a subject can carry a credential: a department's ballot template
# may put {{ballot_url}} there, whose fragment is the voter's live token, and
# event-request subjects can carry the requester's private status link.
# Message History is readable by settings staff, who must not be able to vote
# or act as the requester, so a stored subject keeps the words and not the
# link.
_SUBJECT_LINK_RE = re.compile(r"(?:https?://|www\.)\S+|\btoken=\S+", re.IGNORECASE)

# MessageHistory.subject is VARCHAR(500); a rendered subject can be longer.
_HISTORY_SUBJECT_MAX = 500


def _history_subject(subject: str) -> str:
    """``subject`` as Message History stores it: links removed, length capped."""
    redacted = _SUBJECT_LINK_RE.sub("[link]", subject or "")
    if len(redacted) <= _HISTORY_SUBJECT_MAX:
        return redacted
    return redacted[: _HISTORY_SUBJECT_MAX - 1] + "…"


def _member_ids(
    members_by_fingerprint: Dict[str, str],
    addresses: Sequence[str],
    reached: Sequence[str] = (),
) -> List[str]:
    """The members behind ``addresses``, once each; outsiders are left out.

    ``reached`` names addresses whose members are left out as well: somebody
    both sent and copied on a message has it once either one arrives.
    """

    def ids(some: Sequence[str]) -> List[str]:
        return [
            members_by_fingerprint[fp]
            for address in some
            for fp in email_fingerprints(address)
            if fp in members_by_fingerprint
        ]

    skip = set(ids(reached))
    return [m for m in dict.fromkeys(ids(addresses)) if m not in skip]


def _batch_message_parts(
    message: Any,
) -> Tuple[str, str, Optional[List[str]], Optional[List[str]]]:
    """``(to, subject, cc, bcc)`` of one :data:`BatchMessage`, for history.

    A :class:`BuiltMessage` carries them. The older ``(recipients, mime)``
    pair keeps them only in its headers, and has no BCC header at all, so
    every recipient after the To and Cc addresses is the BCC list.
    """
    if isinstance(message, BuiltMessage):
        return (
            message.to_email,
            message.subject,
            message.cc_emails,
            message.bcc_emails,
        )
    recipients, mime = list(message[0]), message[1]
    headers = HeaderParser().parsestr(mime, headersonly=True)
    to_email = str(headers.get("To") or (recipients[0] if recipients else ""))
    cc = [a.strip() for a in str(headers.get("Cc") or "").split(",") if a.strip()]
    shown = {to_email.casefold(), *(a.casefold() for a in cc)}
    bcc = [a for a in recipients if a.casefold() not in shown]
    # A non-ASCII subject is RFC 2047-encoded in the header.
    subject = str(make_header(decode_header(str(headers.get("Subject") or ""))))
    return to_email, subject, cc or None, bcc or None


class BuiltMessage(NamedTuple):
    """One rendered message, in both the forms the two backends need.

    ``recipients`` and ``mime`` are what ``_smtp_send_batch`` takes. The rest
    is the same message before MIME assembly, because the Cloudflare Email
    Sending API accepts structured fields and not a raw MIME blob — and
    without them a Cloudflare department's batch send has nothing to post.
    That was not theoretical: ``send_batch`` logged "falling back to SMTP"
    and fell back to an SMTP configuration a Cloudflare row does not have,
    so every election ballot email failed for those departments.

    It is a ``NamedTuple`` so that ``message[0], message[1]`` still unpacks
    as the ``(recipients, mime)`` pair the SMTP path has always been handed.
    """

    recipients: List[str]
    mime: str
    to_email: str
    subject: str
    html_body: str
    text_body: Optional[str]
    cc_emails: Optional[List[str]]
    bcc_emails: Optional[List[str]]
    reply_to: Optional[str]
    list_unsubscribe: Optional[str]


# What send_batch accepts: the historical (recipients, mime) pair, or a
# BuiltMessage, which the Cloudflare backend can also send.
BatchMessage = Union[Tuple[List[str], str], BuiltMessage]


async def welcome_email_can_send(db: Any, organization_id: str) -> bool:
    """Whether a welcome email for this organization would actually be sent.

    For callers that must refuse an action whose only output is an email — a
    new account whose only password is in the welcome email. Answers with
    :attr:`EmailService.can_send`, the check the send path itself applies, so
    the refusal cannot disagree with what happens when the email is attempted.
    """
    from sqlalchemy import select

    organization = (
        await db.execute(select(Organization).where(Organization.id == organization_id))
    ).scalar_one_or_none()
    return EmailService(organization).can_send


class EmailService:
    """Service for sending emails"""

    def __init__(self, organization: Optional[Organization] = None):
        """
        Initialize email service

        Args:
            organization: Optional organization to use org-specific email settings
        """
        self.organization = organization
        self._smtp_config = self._get_smtp_config()
        self._cloudflare_config = self._get_cloudflare_config()
        self._gmail_api_config = self._get_gmail_api_config()
        # ID of the MessageHistory row written by the most recent send_email
        # call on this instance. Lets callers fetch the exact record they just
        # created instead of guessing "the latest row", which races under
        # concurrent sends.
        self.last_message_history_id: Optional[str] = None
        # Copied address (casefolded) -> whether the server took it, for the
        # current send. A send's own results are per message and answer for the
        # To address alone. Cleared as each send starts, because one instance
        # sends many messages.
        self._copy_outcomes: Dict[str, bool] = {}

    def _make_message_id(self) -> str:
        """Generate a unique RFC 5322 Message-ID header value.

        Gmail and other strict SMTP servers reject messages without a
        Message-ID.  The format is ``<uuid@domain>``.
        """
        from_email = self._smtp_config.get("from_email", "")
        domain = from_email.split("@")[1] if "@" in from_email else "localhost"
        return f"<{uuid.uuid4()}@{domain}>"

    @staticmethod
    def _esc(value: str) -> str:
        """HTML-escape a string for safe insertion into email HTML bodies."""
        return _html.escape(str(value)) if value else ""

    def _build_logo_img(self) -> str:
        """Build an <img> tag for the organization logo, or empty string.

        Returns the bare <img> tag (no wrapper div) for use in template
        variable substitution where the template itself provides the wrapper.
        """
        return build_email_logo_img(self.organization)

    def _format_local_dt(self, dt: datetime, fmt: str = "%B %d, %Y at %I:%M %p") -> str:
        """Format a datetime in the organization's local timezone."""
        return format_in_org_timezone(dt, self.organization, fmt)

    async def _render_unless_switched_off(
        self,
        template_type: EmailTemplateType,
        context: Dict[str, Any],
        db: Any = None,
        organization_id: Optional[str] = None,
        default_subject: str = "",
        default_html: str = "",
        default_text: str = "",
        attachments_out: Optional[List[AttachmentSpec]] = None,
    ) -> Optional[Tuple[str, str, Optional[str]]]:
        """``_render_with_fallback``, or ``None`` when the email is switched off.

        A department that switches a template off means the email should not
        go out; until 2026-10 the switch only made the sender fall back to the
        built-in default. ``None`` tells the caller to send nothing and report
        the email as not sent, which is how every caller already handles mail
        being disabled.
        """
        if db is not None and organization_id:
            try:
                switched_off = await EmailTemplateService(db).is_switched_off(
                    organization_id, template_type
                )
            except Exception as e:
                # Fails open: an email the department wants must not be lost
                # to a lookup error, and an unwanted one is a nuisance.
                logger.warning(
                    "Could not read whether {} is switched off; sending: {}",
                    template_type.value,
                    e,
                )
                switched_off = False
            if switched_off:
                logger.info(
                    "{} email not sent: switched off in org {}",
                    template_type.value,
                    organization_id,
                )
                return None
        return await self._render_with_fallback(
            template_type=template_type,
            context=context,
            db=db,
            organization_id=organization_id,
            default_subject=default_subject,
            default_html=default_html,
            default_text=default_text,
            attachments_out=attachments_out,
        )

    async def render_notice(
        self, template_type: EmailTemplateType, context: Dict[str, Any], db: Any
    ) -> Optional[Tuple[str, str, Optional[str]]]:
        """This organization's template for a notice, rendered with *context*.

        The department's stored template when it has one, else the shipped
        default; ``None`` when the department switched the notice off, which
        the caller treats as "not sent". For the senders whose bodies moved
        out of code on 2026-11-14 (elections and minutes), so none of them
        restates the default it falls back to.
        """
        default = EmailTemplateService._default_definition(template_type)
        return await self._render_unless_switched_off(
            template_type=template_type,
            context=context,
            db=db,
            organization_id=str(self.organization.id) if self.organization else None,
            default_subject=default["subject"],
            default_html=default["html"],
            default_text=default["text"],
        )

    async def _render_with_fallback(
        self,
        template_type: EmailTemplateType,
        context: Dict[str, Any],
        db: Any = None,
        organization_id: Optional[str] = None,
        template: Any = None,
        default_subject: str = "",
        default_html: str = "",
        default_text: str = "",
        attachments_out: Optional[List[AttachmentSpec]] = None,
    ) -> Tuple[str, str, Optional[str]]:
        """Load an admin template or fall back to built-in defaults.

        Centralises the pattern repeated across every ``send_*`` method:
        1. If a pre-loaded *template* is provided, render it.
        2. Else if *db* and *organization_id* are given, try loading from DB.
        3. Fall back to *default_subject* / *default_html* / *default_text*
           with proper HTML escaping via ``EmailTemplateService``.

        When *attachments_out* is given and the rendered template allows
        attachments, its stored files are appended to that list, confined to
        *organization_id*; the code default has none.

        Returns ``(subject, html_body, text_body)``.
        """
        loaded = template

        if not loaded and db and organization_id:
            try:
                svc = EmailTemplateService(db)
                loaded = await svc.get_template(organization_id, template_type)
            except Exception as e:
                logger.warning(
                    "Failed to load {} template, using default: {}",
                    template_type.value,
                    e,
                )

        if loaded:
            if (
                attachments_out is not None
                and organization_id
                and getattr(loaded, "allow_attachments", False)
                and getattr(loaded, "attachments", None)
            ):
                attachments_out.extend(
                    confined_template_attachments(loaded.attachments, organization_id)
                )
            return EmailTemplateService.render_static(
                loaded, context, organization=self.organization
            )

        # Same organization variables the stored-template path gets. Without
        # this the code defaults mailed their footer as a literal
        # "{{organization_phone}} | {{organization_email}}" — and this path is
        # the *normal* one until somebody opens the Email Templates screen,
        # since that screen is what creates the rows.
        default_definition = next(
            (
                definition
                for definition in EmailTemplateService._DEFAULT_TEMPLATE_DEFS
                if definition["type"] == template_type
            ),
            {},
        )
        # The colourway too. This path has no template row to read the
        # header_accent / status_chip columns off, and a body whose accent
        # never got filled mails a style attribute reading
        # "border-top-color: {{header_accent}};" — a header with no rule at
        # all, to the departments least likely to notice, because this is
        # exactly the path a department that has never opened the Email
        # Templates screen is on.
        for _key, _value in colourway_context(
            default_definition.get("accent", ACCENT_RED),
            default_definition.get("chip", ""),
        ).items():
            context.setdefault(_key, _value)

        context = EmailTemplateService.build_context(
            context,
            self.organization,
            footer_key=default_definition.get("footer"),
        )

        def _replace(text: str, escape: bool = True) -> str:
            def replacer(match: re.Match) -> str:
                var = match.group(1).strip()
                value = str(context.get(var, match.group(0)))
                if not escape or var in EmailTemplateService._RAW_HTML_VARIABLES:
                    return value
                return _html.escape(value)

            return re.sub(r"\{\{(\s*\w+\s*)\}\}", replacer, text)

        # Only the HTML body is an escaping destination. The subject line and the
        # text/plain body must NOT be HTML-escaped (matches the primary render()
        # path — MAIL-1): otherwise "O'Brien" mails as "O&#x27;Brien" and
        # "Fire & Rescue" as "Fire &amp; Rescue". CR/LF in the subject is stripped
        # by _sanitize_header at the send layer.
        subject = _replace(default_subject, escape=False)
        html_body = build_email_document(subject, _replace(default_html))
        text_body = _replace(default_text, escape=False)
        return subject, html_body, text_body

    def _get_smtp_config(self) -> Dict[str, Any]:
        """
        Get SMTP configuration from organization settings or global config

        Priority:
        1. Organization-specific settings (if available)
        2. Global application settings
        """
        # Check if organization has custom email settings
        if self.organization and self.organization.settings:
            # Decrypt secret fields (smtp_password, etc.) before reading
            decrypted = decrypt_settings_secrets(self.organization.settings)
            org_email_config = stored_email_section(decrypted)
            if org_email_config.get("enabled"):
                # Gmail and Microsoft 365 store only an App Password; the
                # host, port and login are the provider's, resolved here so
                # the sender and the connection test cannot disagree again.
                connection = resolve_smtp_settings(org_email_config)
                # The settings form saves an empty From Name as null, so the
                # key is present and dict.get's default never applies; `or`
                # covers both the missing key and the stored null. Without
                # it every send fails in _sanitize_header(None).
                return {
                    **connection,
                    "from_email": org_email_config.get("from_email"),
                    "from_name": org_email_config.get("from_name")
                    or self.organization.name,
                }

        # Fall back to global settings
        return {
            "host": settings.SMTP_HOST,
            "port": settings.SMTP_PORT,
            "user": settings.SMTP_USER,
            "password": settings.SMTP_PASSWORD,
            "from_email": settings.SMTP_FROM_EMAIL,
            "from_name": settings.SMTP_FROM_NAME,
            "encryption": getattr(settings, "SMTP_ENCRYPTION", "tls"),
        }

    def _get_cloudflare_config(self) -> Optional[Dict[str, Any]]:
        """Get Cloudflare Email Service config if the platform is set to cloudflare.

        Returns None when Cloudflare is not the active email platform,
        signalling that the SMTP path should be used instead.
        """
        org_email: Dict[str, Any] = {}
        if self.organization and self.organization.settings:
            decrypted = decrypt_settings_secrets(self.organization.settings)
            org_email = stored_email_section(decrypted)
            if org_email.get("enabled") and org_email.get("platform") == "cloudflare":
                account_id = org_email.get("cloudflare_account_id")
                api_token = org_email.get("cloudflare_api_token")
                if account_id and api_token:
                    return {
                        "account_id": account_id,
                        "api_token": api_token,
                        "from_email": org_email.get("from_email")
                        or self._smtp_config.get("from_email"),
                        "from_name": org_email.get("from_name")
                        or self._smtp_config.get("from_name"),
                    }

        # An organization that configured its own platform is not a candidate
        # for the deployment's Cloudflare account, even when one is set. The
        # deployment-wide account is a *default* for organizations that have
        # not chosen, and falling through to it for a department running its
        # own SMTP sent their mail from the global SMTP_FROM_EMAIL through an
        # account they have no relationship with.
        if org_email.get("enabled"):
            return None

        if getattr(settings, "CLOUDFLARE_EMAIL_ENABLED", False):
            account_id = getattr(settings, "CLOUDFLARE_ACCOUNT_ID", None)
            api_token = getattr(settings, "CLOUDFLARE_API_TOKEN", None)
            if account_id and api_token:
                return {
                    "account_id": account_id,
                    "api_token": api_token,
                    "from_email": settings.SMTP_FROM_EMAIL,
                    "from_name": settings.SMTP_FROM_NAME,
                }

        return None

    @property
    def _use_cloudflare(self) -> bool:
        return self._cloudflare_config is not None

    def _get_gmail_api_config(self) -> Optional[Dict[str, str]]:
        """The key and sending address when the organization sends via the Gmail API.

        Only an organization's own settings can choose it: there is no
        deployment-wide service account. A row on the service-account method
        always goes to the Gmail API, even with its key or address missing
        (which a save refuses, but a key that no longer decrypts can still
        produce): the sender then fails every message naming what is missing,
        instead of the send falling through to smtp.gmail.com with no
        credential, where it would fail with an authentication error that
        points at the wrong method.
        """
        if not (self.organization and self.organization.settings):
            return None
        org_email = stored_email_section(
            decrypt_settings_secrets(self.organization.settings)
        )
        if not org_email.get("enabled") or not uses_google_service_account(org_email):
            return None
        return {
            "key": org_email.get("google_service_account_key") or "",
            "from_email": org_email.get("from_email") or "",
        }

    async def _gmail_api_send(self, batch: List[Tuple[List[str], str]]) -> List[bool]:
        cfg = self._gmail_api_config
        if cfg is None:
            raise ValueError("Gmail API sending is not configured")
        return await GmailApiSender(cfg["key"], cfg["from_email"]).send(batch)

    @property
    def can_send(self) -> bool:
        """Whether this service will attempt delivery rather than skip it.

        The one definition of "email is on" for sending: the deployment-wide
        switch, a Cloudflare account, or the organization's own email settings.
        ``send_email`` and ``send_batch`` both gate on it, and callers that
        must refuse an action whose only output is an email (a welcome email
        carrying the member's only password) ask the same question here rather
        than re-deriving it.
        """
        return bool(
            settings.EMAIL_ENABLED
            or self._use_cloudflare
            or (
                self.organization
                and stored_email_section(self.organization.settings).get("enabled")
            )
        )

    def _get_ehlo_hostname(self) -> str:
        """Return the hostname used for SMTP EHLO/HELO.

        Priority:
        1. ``SMTP_EHLO_HOSTNAME`` from config
        2. Domain portion of the ``from_email`` address
        3. ``localhost``

        Microsoft's Enhanced Filtering rejects connections whose EHLO
        hostname doesn't resolve in DNS, so using the actual sending
        domain is critical. The configured SMTP *host* is deliberately not a
        candidate: EHLO names the client announcing itself, not the server
        being connected to, and announcing the relay's own name to it is
        what Enhanced Filtering is looking for.
        """
        # Explicit config takes top priority
        explicit: Optional[str] = getattr(settings, "SMTP_EHLO_HOSTNAME", None)
        if explicit:
            return explicit
        from_email = self._smtp_config.get("from_email", "")
        if "@" in from_email:
            text: str = from_email.split("@")[1]
            return text
        return "localhost"

    def _smtp_connect(self) -> smtplib.SMTP:
        """Create an authenticated SMTP connection (synchronous)."""
        import ssl

        host = self._smtp_config["host"]
        port = self._smtp_config["port"]
        encryption = self._smtp_config.get("encryption", "tls")

        if not host or not self._smtp_config.get("from_email"):
            raise ValueError("SMTP host and from_email are required")

        timeout = 30
        context = ssl.create_default_context()
        ehlo_hostname = self._get_ehlo_hostname()

        server: smtplib.SMTP
        if encryption == "ssl":
            server = smtplib.SMTP_SSL(
                host,
                port,
                local_hostname=ehlo_hostname,
                context=context,
                timeout=timeout,
            )
        elif encryption in ("tls", "starttls"):
            server = smtplib.SMTP(
                host, port, local_hostname=ehlo_hostname, timeout=timeout
            )
            server.ehlo()
            server.starttls(context=context)
            server.ehlo()
        else:
            server = smtplib.SMTP(
                host, port, local_hostname=ehlo_hostname, timeout=timeout
            )
            server.ehlo()

        oauth = self._smtp_config.get("oauth")
        auth_kind = "none"
        try:
            if oauth:
                # Microsoft 365 on the client credentials flow: the mailbox
                # still identifies itself as the From address, but the
                # credential is a bearer token presented over SASL XOAUTH2.
                # smtplib base64-encodes whatever the callback returns, and
                # calls it with or without the server challenge depending on
                # whether the mechanism advertises an initial response.
                token = acquire_access_token(
                    oauth.get("tenant_id"),
                    oauth.get("client_id"),
                    oauth.get("client_secret"),
                )
                auth_string = xoauth2_string(self._smtp_config["user"], token)
                server.auth("XOAUTH2", lambda challenge=None: auth_string)
                auth_kind = "oauth"
            elif self._smtp_config["user"] and self._smtp_config["password"]:
                server.login(
                    self._smtp_config["user"],
                    self._smtp_config["password"],
                )
                auth_kind = "password"
        except Exception:
            # The caller only ever sees the exception, so the socket opened
            # above would otherwise stay open until garbage collection.
            server.close()
            raise
        logger.info(
            "SMTP connected host={} port={} encryption={} auth={}",
            host,
            port,
            encryption,
            auth_kind,
        )
        return server

    def _smtp_send(self, recipients: List[str], message: str) -> None:
        """Synchronous SMTP send — called via asyncio.to_thread.

        Raises when the first recipient is refused. ``sendmail`` raises only
        when every address is, so a message whose copy was taken and whose
        addressee was not would otherwise count as sent, which the batch path
        already does not allow.
        """
        server = self._smtp_connect()
        try:
            refused = server.sendmail(
                self._smtp_config["from_email"],
                recipients,
                message,
            )
        finally:
            # The server has already accepted or refused the message. A
            # connection dropped on the goodbye changes neither answer.
            try:
                server.quit()
            except (smtplib.SMTPException, OSError) as exc:
                logger.debug("SMTP connection dropped on quit: {}", exc)
        self._note_copy_outcomes(recipients, refused)
        if recipients and recipients[0] in (refused or {}):
            raise smtplib.SMTPRecipientsRefused(refused)

    def _note_copy_outcomes(
        self, recipients: Sequence[str], refused: Optional[Dict[str, Any]]
    ) -> None:
        for copy in recipients[1:]:
            key = copy.casefold()
            self._copy_outcomes[key] = self._copy_outcomes.get(
                key, False
            ) or copy not in (refused or {})

    def _smtp_send_batch(self, messages: List[Tuple[List[str], str]]) -> List[bool]:
        """Send multiple emails through a single SMTP connection.

        Includes rate-limit mitigation:
        * ``RSET`` between messages to cleanly reset the envelope
        * 0.25 s pause between sends to stay within provider rate limits
        * Automatic reconnection, and one resend of the same message, if the
          server drops the connection or answers 421/432/451/452
        * The batch stops at a sending-quota reply (Gmail's ``5.4.5``,
          Exchange Online's ``SubmissionQuotaExceeded``) or a failed
          reconnect; the messages not attempted are reported failed

        Returns one result per message, in order. It does not raise once the
        first connection is open, so messages already delivered are never
        reported as failed.
        """
        server = self._smtp_connect()
        results: List[bool] = []
        from_email = self._smtp_config["from_email"]
        # Set when no later message in the batch can succeed, so the rest are
        # reported failed without being attempted.
        stop_reason: Optional[str] = None
        try:
            for idx, (recipients, msg_str) in enumerate(messages):
                sent = False
                # One send plus at most one retry, after a dropped connection
                # or a rate-limit reply. The retry resends the same message:
                # a 421 means "not now", not "never", so recording it as
                # failed loses a message the server would have taken.
                for attempt in range(2):
                    try:
                        refused = server.sendmail(from_email, recipients, msg_str)
                        # sendmail raises only when every address is refused,
                        # so a refused member with an accepted copy (a ballot
                        # proxy) lands here. The message is the member's: a
                        # copy that reached someone else does not make it sent.
                        sent = not (recipients and recipients[0] in (refused or {}))
                        self._note_copy_outcomes(recipients, refused)
                        if not sent:
                            logger.error(
                                "Batch email refused for its primary recipient; "
                                "{} copy address(es) accepted",
                                len(recipients) - len(refused),
                            )
                        break
                    except smtplib.SMTPServerDisconnected:
                        if attempt:
                            logger.error("Batch email retry failed: disconnected")
                            break
                        logger.warning(
                            "SMTP server disconnected during batch send, reconnecting"
                        )
                    except (
                        smtplib.SMTPResponseException,
                        smtplib.SMTPRecipientsRefused,
                    ) as e:
                        replies = _smtp_replies(e)
                        logger.error("Batch email rejected: {}", replies)
                        if any(_is_sending_quota_reply(c, t) for c, t in replies):
                            stop_reason = "sending quota exhausted"
                            break
                        if attempt or not any(
                            c in _SMTP_RATE_LIMIT_CODES for c, _ in replies
                        ):
                            break
                        logger.warning("Rate limit detected, reconnecting after 2 s")
                        time.sleep(2)
                    except Exception as e:
                        logger.error("Batch email send failed: {}", e)
                        break

                    try:
                        server.quit()
                    except Exception:
                        pass
                    try:
                        server = self._smtp_connect()
                    except Exception as e:
                        # Raising here would discard the results of the
                        # messages already delivered, and the caller would
                        # report the whole batch failed.
                        logger.error("SMTP reconnect failed during batch send: {}", e)
                        stop_reason = "reconnect failed"
                        break

                results.append(sent)
                if stop_reason:
                    break

                # Brief pause between messages to avoid rate limiting
                if idx < len(messages) - 1:
                    try:
                        server.rset()
                    except Exception:
                        pass
                    time.sleep(0.25)
        finally:
            try:
                server.quit()
            except Exception:
                pass
        if stop_reason:
            skipped = len(messages) - len(results)
            logger.error(
                "Batch send stopped ({}); {} remaining message(s) not attempted",
                stop_reason,
                skipped,
            )
            results.extend([False] * skipped)
        succeeded = sum(1 for r in results if r)
        logger.info("Batch send complete: {}/{} succeeded", succeeded, len(results))
        return results

    # The Cloudflare Email Sending API caps the total message (body +
    # base64 attachments) at 5 MiB; leave headroom for the HTML body.
    _CLOUDFLARE_ATTACHMENT_BUDGET = int(4.5 * 1024 * 1024)

    # The SMTP path has no per-provider cap enforcing this, but without one
    # a large attachment (e.g. a generated election package PDF) times the
    # recipient count in send_email's per-recipient batch is held fully in
    # memory at once (attachment bytes are read once but re-serialized via
    # msg.as_string() into every recipient's own batch entry) — unbounded
    # memory growth with ordinary usage, not just abuse. 18 MiB raw keeps
    # the base64-inflated message under most relays' ~25 MiB accept limit.
    _SMTP_ATTACHMENT_BUDGET = int(18 * 1024 * 1024)

    @classmethod
    async def _build_cloudflare_attachments(
        cls,
        attachment_paths: Optional[Sequence[AttachmentSpec]],
        budget_bytes: Optional[int] = None,
    ) -> List[Dict[str, str]]:
        """Read attachment files into Cloudflare Email API attachment dicts.

        Returns ``[{filename, type, content (base64), disposition}]``.
        Missing files are skipped with a warning (matching the SMTP path);
        attachments that would push the base64 payload past the API's 5 MiB
        total-message cap are skipped with a warning rather than failing the
        whole send.
        """
        budget = (
            budget_bytes
            if budget_bytes is not None
            else cls._CLOUDFLARE_ATTACHMENT_BUDGET
        )
        attachments: List[Dict[str, str]] = []
        used = 0
        for spec in attachment_paths or []:
            resolved, display_name = _attachment_path_and_name(spec)
            if not await file_storage.exists(resolved):
                logger.warning("Attachment not found, skipping")
                continue
            # Stored attachments are encrypted at rest; the recipient gets
            # the plaintext.
            content_b64 = base64.b64encode(
                await file_storage.read_bytes(resolved)
            ).decode("ascii")
            if used + len(content_b64) > budget:
                logger.warning(
                    "Attachment exceeds Cloudflare 5 MiB message cap, " "skipping: {}",
                    os.path.basename(resolved),
                )
                continue
            used += len(content_b64)
            mime_type, _ = mimetypes.guess_type(resolved)
            attachments.append(
                {
                    "filename": _sanitize_header(display_name),
                    "type": mime_type or "application/octet-stream",
                    "content": content_b64,
                    "disposition": "attachment",
                }
            )
        return attachments

    # Concurrent in-flight requests to the Cloudflare API, and how many times
    # a transient failure (429, 5xx, transport) is retried behind a doubling
    # backoff. Shared by the per-recipient and pre-rendered batch senders so
    # the two cannot pace the same account differently.
    _CLOUDFLARE_CONCURRENCY = 5
    _CLOUDFLARE_MAX_RETRIES = 3

    def _cloudflare_endpoint(self) -> Tuple[str, Dict[str, str], Dict[str, str]]:
        """The send URL, auth headers and From field for the configured account.

        Raises ``ValueError`` when Cloudflare is not the active backend or the
        stored account ID is not the 32-hex value the API path requires.
        """
        cfg = self._cloudflare_config
        if not cfg:
            raise ValueError("Cloudflare Email Service is not configured")

        account_id = cfg["account_id"]
        if not is_valid_cloudflare_account_id(account_id):
            raise ValueError("Invalid Cloudflare account ID format")

        url = (
            f"https://api.cloudflare.com/client/v4/accounts/"
            f"{account_id}/email/sending/send"
        )
        headers = {
            "Authorization": f"Bearer {cfg['api_token']}",
            "Content-Type": "application/json",
        }
        from_field: Dict[str, str] = {"address": cfg["from_email"]}
        if cfg.get("from_name"):
            from_field["name"] = _sanitize_header(cfg["from_name"])
        return url, headers, from_field

    @staticmethod
    def _cloudflare_payload(
        from_field: Dict[str, str],
        to_email: str,
        subject: str,
        html_body: str,
        text_body: Optional[str] = None,
        cc_emails: Optional[List[str]] = None,
        bcc_emails: Optional[List[str]] = None,
        reply_to: Optional[str] = None,
        attachments: Optional[List[Dict[str, str]]] = None,
        list_unsubscribe: Optional[str] = None,
    ) -> Dict[str, Any]:
        """One recipient's request body for the Email Sending API.

        ``headers`` carries what the SMTP path sets directly on the MIME
        message. Cloudflare allowlists header names and rejects an unknown
        one at API time, so only headers documented as accepted are sent —
        putting the whole set through would fail the send rather than drop
        the header.
        """
        payload: Dict[str, Any] = {
            "to": [to_email],
            "from": from_field,
            "subject": _sanitize_header(subject),
        }
        if list_unsubscribe:
            # RFC 8058 one-click. Gmail and Yahoo require it of bulk senders,
            # so a ballot notice that carries it over SMTP has to carry it
            # here too or the same message is treated differently depending
            # on which backend the department happens to use.
            payload["headers"] = {
                "List-Unsubscribe": f"<{_sanitize_header(list_unsubscribe)}>",
                "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
            }
        if html_body:
            payload["html"] = html_body
        if text_body:
            payload["text"] = text_body
        if cc_emails:
            payload["cc"] = cc_emails
        if bcc_emails:
            payload["bcc"] = bcc_emails
        if reply_to:
            payload["reply_to"] = reply_to
        if attachments:
            payload["attachments"] = attachments
        return payload

    async def _cloudflare_post(
        self,
        client: Any,
        url: str,
        headers: Dict[str, str],
        to_email: str,
        payload: Dict[str, Any],
        concurrency: asyncio.Semaphore,
        log_replies: bool = True,
    ) -> bool:
        """POST one message, retrying transient failures. Never raises."""
        async with concurrency:
            for attempt in range(self._CLOUDFLARE_MAX_RETRIES + 1):
                try:
                    resp = await client.post(url, headers=headers, json=payload)
                    if resp.status_code in (200, 201, 202):
                        return True

                    retryable = resp.status_code == 429 or resp.status_code >= 500
                    if retryable and attempt < self._CLOUDFLARE_MAX_RETRIES:
                        delay = 2**attempt
                        logger.warning(
                            "Cloudflare API {} for {}, retrying in {}s "
                            "(attempt {}/{})",
                            resp.status_code,
                            _redact_email(to_email),
                            delay,
                            attempt + 1,
                            self._CLOUDFLARE_MAX_RETRIES,
                        )
                        await asyncio.sleep(delay)
                        continue

                    body = resp.text[:500] if log_replies else "(not logged)"
                    logger.error(
                        "Cloudflare email API error (status={}) to={}: {}",
                        resp.status_code,
                        _redact_email(to_email),
                        body,
                    )
                    return False
                except Exception as e:
                    if attempt < self._CLOUDFLARE_MAX_RETRIES:
                        await asyncio.sleep(2**attempt)
                        continue
                    logger.error(
                        "Cloudflare email send failed to={}: {}",
                        _redact_email(to_email),
                        e if log_replies else type(e).__name__,
                    )
                    return False
        return False  # unreachable, satisfies type checker

    async def _cloudflare_send(
        self,
        to_emails: List[str],
        subject: str,
        html_body: str,
        text_body: Optional[str] = None,
        cc_emails: Optional[List[str]] = None,
        bcc_emails: Optional[List[str]] = None,
        reply_to: Optional[str] = None,
        attachments: Optional[List[Dict[str, str]]] = None,
        list_unsubscribe: Optional[str] = None,
        log_replies: bool = True,
    ) -> List[bool]:
        """Send one rendered body to many recipients via the Cloudflare API.

        Sends up to 5 requests concurrently (per-recipient). Retries
        transient errors (429 rate-limit, 5xx server errors) up to 3
        times with exponential backoff. Attachments are base64 dicts from
        ``_build_cloudflare_attachments``.
        """
        import httpx

        url, headers, from_field = self._cloudflare_endpoint()
        concurrency = asyncio.Semaphore(self._CLOUDFLARE_CONCURRENCY)

        # Copies ride on the first message Cloudflare accepts and no other, or
        # a copied person would get one email per recipient. A refused request
        # delivers nothing, so the next one carries them instead.
        with_copies: List[bool] = []

        async with httpx.AsyncClient(timeout=30) as client:
            if cc_emails or bcc_emails:
                for addr in to_emails:
                    payload = self._cloudflare_payload(
                        from_field,
                        addr,
                        subject,
                        html_body,
                        text_body,
                        cc_emails,
                        bcc_emails,
                        reply_to,
                        attachments,
                        list_unsubscribe=list_unsubscribe,
                    )
                    with_copies.append(
                        await self._cloudflare_post(
                            client, url, headers, addr, payload, concurrency
                        )
                    )
                    if with_copies[-1]:
                        break
            without_copies = await asyncio.gather(
                *[
                    self._cloudflare_post(
                        client,
                        url,
                        headers,
                        addr,
                        self._cloudflare_payload(
                            from_field,
                            addr,
                            subject,
                            html_body,
                            text_body,
                            None,
                            None,
                            reply_to,
                            attachments,
                            list_unsubscribe=list_unsubscribe,
                        ),
                        concurrency,
                        log_replies=log_replies,
                    )
                    for addr in to_emails[len(with_copies) :]
                ]
            )

        results = [*with_copies, *without_copies]
        succeeded = sum(1 for r in results if r)
        logger.info(
            "Cloudflare batch send complete: {}/{} succeeded", succeeded, len(results)
        )
        return results

    async def _cloudflare_send_batch(
        self, messages: Sequence["BuiltMessage"]
    ) -> List[bool]:
        """Send pre-rendered messages, each with its own body, via the API.

        The sibling of ``_smtp_send_batch`` for the Cloudflare backend. Every
        message carries its own subject and body — a ballot notice names its
        recipient and carries that member's own voting link — so this is one
        request per message rather than one body fanned out.
        """
        import httpx

        url, headers, from_field = self._cloudflare_endpoint()
        concurrency = asyncio.Semaphore(self._CLOUDFLARE_CONCURRENCY)

        async with httpx.AsyncClient(timeout=30) as client:
            results = await asyncio.gather(
                *[
                    self._cloudflare_post(
                        client,
                        url,
                        headers,
                        message.to_email,
                        self._cloudflare_payload(
                            from_field,
                            message.to_email,
                            message.subject,
                            message.html_body,
                            message.text_body,
                            message.cc_emails,
                            message.bcc_emails,
                            message.reply_to,
                            list_unsubscribe=message.list_unsubscribe,
                        ),
                        concurrency,
                    )
                    for message in messages
                ]
            )

        succeeded = sum(1 for r in results if r)
        logger.info(
            "Cloudflare pre-rendered batch complete: {}/{} succeeded",
            succeeded,
            len(results),
        )
        return list(results)

    def default_reply_to(self) -> Optional[str]:
        """Where a reply goes when the caller did not say: the department.

        The sending address is often an unattended one (a relay account, a
        ``noreply@``), and members reply to notices anyway — to ask about a
        shift, to say they cannot make a drill. Without a Reply-To those
        replies land in a mailbox nobody reads, or bounce, and a recipient
        whose reply goes nowhere learns to mark the sender as spam. The
        department's own contact address is the one somebody answers.

        ``None`` when the organization has no usable address, which leaves the
        message exactly as it was: replies go to the From address. The value
        is checked here rather than trusted because it lands in a header —
        ``_sanitize_header`` strips line breaks, but an address with a space
        or a second ``@`` is still not one a mail client can reply to.
        """
        address = str(getattr(self.organization, "email", None) or "").strip()
        if not address or not _REPLY_TO_ADDRESS.fullmatch(address):
            return None
        return address

    def build_message(
        self,
        to_email: str,
        subject: str,
        html_body: str,
        text_body: Optional[str] = None,
        cc_emails: Optional[List[str]] = None,
        bcc_emails: Optional[List[str]] = None,
        reply_to: Optional[str] = None,
        list_unsubscribe: Optional[str] = None,
    ) -> Tuple[List[str], str]:
        """Build a MIME email message without sending.

        Args:
            reply_to: Optional Reply-To email address.
            list_unsubscribe: Optional List-Unsubscribe URL (RFC 8058).
                Required by Gmail/Microsoft for bulk email.

        Returns ``(all_recipients, mime_message_string)``.

        Prefer :meth:`build_batch_message` when the result is going to
        :meth:`send_batch`: this pair is MIME-only, and the Cloudflare
        backend cannot send MIME.
        """
        built = self.build_batch_message(
            to_email=to_email,
            subject=subject,
            html_body=html_body,
            text_body=text_body,
            cc_emails=cc_emails,
            bcc_emails=bcc_emails,
            reply_to=reply_to,
            list_unsubscribe=list_unsubscribe,
        )
        return built.recipients, built.mime

    def _with_appearance(self, html_body: str) -> str:
        """Apply the department's light/dark choice to an outgoing document.

        Here, at the two places every message is finished, so no render path
        can send the dark rendering to a department that turned it off.
        """
        return apply_email_appearance(
            html_body, read_email_appearance(self.organization)
        )

    def build_batch_message(
        self,
        to_email: str,
        subject: str,
        html_body: str,
        text_body: Optional[str] = None,
        cc_emails: Optional[List[str]] = None,
        bcc_emails: Optional[List[str]] = None,
        reply_to: Optional[str] = None,
        list_unsubscribe: Optional[str] = None,
    ) -> BuiltMessage:
        """Render one message for :meth:`send_batch`, for either backend.

        Same arguments and same MIME output as :meth:`build_message`; it also
        keeps the structured parts, so a Cloudflare department can send the
        batch through the REST API instead of failing on a fallback to an
        SMTP server it has not configured.
        """
        html_body = inline_email_css(self._with_appearance(html_body))
        reply_to = reply_to or self.default_reply_to()

        msg = MIMEMultipart("alternative")
        if text_body:
            msg.attach(MIMEText(text_body, "plain", "utf-8"))
        msg.attach(MIMEText(html_body, "html", "utf-8"))

        safe_from_name = _sanitize_header(self._smtp_config["from_name"])
        safe_subject = _sanitize_header(subject)
        safe_to = _sanitize_header(to_email)

        msg["From"] = f"{safe_from_name} <{self._smtp_config['from_email']}>"
        msg["To"] = safe_to
        msg["Subject"] = safe_subject
        msg["Date"] = datetime.now(timezone.utc).strftime("%a, %d %b %Y %H:%M:%S +0000")
        msg["Message-ID"] = self._make_message_id()
        msg["MIME-Version"] = "1.0"
        msg["X-Auto-Response-Suppress"] = "OOF, DR, RN, NRN, AutoReply"
        if reply_to:
            msg["Reply-To"] = _sanitize_header(reply_to)
        if list_unsubscribe:
            msg["List-Unsubscribe"] = f"<{_sanitize_header(list_unsubscribe)}>"
            msg["List-Unsubscribe-Post"] = "List-Unsubscribe=One-Click"

        all_recipients = [to_email]
        if cc_emails:
            msg["Cc"] = ", ".join(_sanitize_header(addr) for addr in cc_emails)
            all_recipients.extend(cc_emails)
        if bcc_emails:
            all_recipients.extend(bcc_emails)

        return BuiltMessage(
            recipients=all_recipients,
            mime=msg.as_string(),
            to_email=to_email,
            subject=subject,
            html_body=html_body,
            text_body=text_body,
            cc_emails=cc_emails,
            bcc_emails=bcc_emails,
            reply_to=reply_to,
            list_unsubscribe=list_unsubscribe,
        )

    async def send_batch(self, messages: Sequence[BatchMessage]) -> List[bool]:
        """Send pre-rendered messages, one per entry, in order.

        Writes no message history: pass the results to
        :meth:`record_batch_history` to record the send.

        Each item is either a :class:`BuiltMessage` (from
        :meth:`build_batch_message`) or the ``(all_recipients,
        mime_message_string)`` pair :meth:`build_message` returns. SMTP
        departments are served identically by both.

        The Cloudflare Email Sending API takes structured fields rather than
        raw MIME, so it can only send the first shape. Given the second it
        falls back to SMTP — which is right for a deployment that has global
        SMTP settings alongside a Cloudflare account, and impossible for an
        organization whose platform *is* Cloudflare, since that row carries
        no SMTP host. Those entries are reported as failures rather than
        attempted, so the caller records a failure instead of a timeout.
        """
        if not messages:
            return []
        if not self.can_send:
            logger.info("Email disabled. Would batch-send {} messages.", len(messages))
            return [False] * len(messages)
        return await self._send_batch_messages(messages)

    async def _send_batch_messages(
        self, messages: Sequence[BatchMessage]
    ) -> List[bool]:
        """The transport half of :meth:`send_batch`."""
        self._copy_outcomes = {}
        if self._gmail_api_config is not None:
            # The Gmail API takes the same MIME the SMTP path sends, so both
            # message shapes are served.
            return await self._gmail_api_send([(m[0], m[1]) for m in messages])
        if self._use_cloudflare:
            built = [m for m in messages if isinstance(m, BuiltMessage)]
            if len(built) == len(messages):
                try:
                    return await self._cloudflare_send_batch(built)
                except Exception as e:
                    logger.error("Cloudflare batch send failed: {}", e)
                    return [False] * len(messages)
            if not self._smtp_config.get("host"):
                logger.error(
                    "send_batch called with {} raw-MIME messages on the "
                    "Cloudflare backend and no SMTP host to fall back to; "
                    "use build_batch_message() so they can be sent through "
                    "the Cloudflare API",
                    len(messages),
                )
                return [False] * len(messages)
            logger.warning(
                "send_batch called with Cloudflare backend; raw MIME is not "
                "supported — falling back to SMTP"
            )
        # _smtp_send_batch unpacks each entry as a (recipients, mime) pair,
        # which a BuiltMessage is not; narrow it to the pair here.
        return await asyncio.to_thread(
            self._smtp_send_batch, [(m[0], m[1]) for m in messages]
        )

    async def send_email(
        self,
        to_emails: List[str],
        subject: str,
        html_body: str,
        text_body: Optional[str] = None,
        attachment_paths: Optional[Sequence[AttachmentSpec]] = None,
        cc_emails: Optional[List[str]] = None,
        bcc_emails: Optional[List[str]] = None,
        db: Any = None,
        template_type: Optional[str] = None,
        sent_by: Optional[str] = None,
        reply_to: Optional[str] = None,
        list_unsubscribe: Optional[str] = None,
        results_out: Optional[List[bool]] = None,
        apply_template_copies: bool = True,
        history_organization_id: Optional[str] = None,
    ) -> tuple[int, int]:
        """
        Send an email to one or more recipients

        Args:
            to_emails: List of recipient email addresses
            subject: Email subject line
            html_body: HTML email body
            text_body: Optional plain text version of email
            attachment_paths: Optional list of file paths to attach
            cc_emails: Optional list of CC recipient email addresses
            bcc_emails: Optional list of BCC recipient email addresses (not shown in headers)
            db: Optional async database session (for logging to message_history)
            template_type: Optional template type string (for message_history)
            sent_by: Optional user ID who triggered the send (for message_history)
            apply_template_copies: Add the stored template's default CC, CC
                positions and BCC (see ``_with_template_copies``). False for a
                send that is not the template's real notice — a test send —
                or one that copies people itself.
            history_organization_id: The department whose message history
                records the send, for an instance built without an
                organization (mail to an outside approver is sent that way
                on purpose). Ignored when the instance has one.

        Returns:
            Tuple of (success_count, failure_count)
        """
        if not self.can_send:
            logger.info(
                "Email disabled. Would send to {} recipients: {}",
                len(to_emails),
                subject,
            )
            return 0, len(to_emails)

        self._copy_outcomes = {}
        if apply_template_copies and db is not None and template_type:
            cc_emails, bcc_emails = await self._with_template_copies(
                db, template_type, to_emails, cc_emails, bcc_emails
            )

        # Inline CSS: convert <style> class rules to inline style=""
        # attributes so they survive Gmail's <style> stripping.
        html_body = inline_email_css(self._with_appearance(html_body))
        reply_to = reply_to or self.default_reply_to()

        # --- Cloudflare Email Service path (REST API, no SMTP) ---
        if self._use_cloudflare:
            try:
                cf_attachments = await self._build_cloudflare_attachments(
                    attachment_paths
                )
                results = await self._cloudflare_send(
                    to_emails=to_emails,
                    subject=subject,
                    html_body=html_body,
                    text_body=text_body,
                    cc_emails=cc_emails,
                    bcc_emails=bcc_emails,
                    reply_to=reply_to,
                    attachments=cf_attachments,
                    list_unsubscribe=list_unsubscribe,
                    log_replies=template_type != "welcome",
                )
            except Exception as e:
                logger.error("Cloudflare email send failed: {}", e)
                results = [False] * len(to_emails)
        else:
            # --- SMTP path ---
            safe_from_name = _sanitize_header(self._smtp_config["from_name"])
            safe_subject = _sanitize_header(subject)

            # Pre-read attachment payloads once (avoids re-reading per recipient)
            attachment_parts: List[MIMEBase] = []
            attachment_bytes_used = 0
            for spec in attachment_paths or []:
                resolved, display_name = _attachment_path_and_name(spec)
                if not await file_storage.exists(resolved):
                    logger.warning("Attachment not found, skipping")
                    continue
                file_size = await file_storage.plaintext_size(resolved)
                if attachment_bytes_used + file_size > self._SMTP_ATTACHMENT_BUDGET:
                    logger.warning(
                        "Attachment exceeds per-message size budget, skipping: {}",
                        os.path.basename(resolved),
                    )
                    continue
                attachment_bytes_used += file_size
                part = MIMEBase("application", "octet-stream")
                part.set_payload(await file_storage.read_bytes(resolved))
                encoders.encode_base64(part)
                filename = _sanitize_header(display_name)
                part.add_header("Content-Disposition", "attachment", filename=filename)
                attachment_parts.append(part)

            # Build one MIME message per recipient
            batch: List[Tuple[List[str], str]] = []
            # Which address each batch entry was built for. A message that
            # fails to build is dropped from the batch, and the send answers
            # per batch entry — so without this the answers close up over the
            # gap. results_out promises one entry per address in order and the
            # delivery service indexes it against the recipients it claimed, so
            # a shifted list files the failed address under its neighbour's
            # outcome (marking it delivered) and leaves the last member with no
            # answer at all.
            built_for: List[int] = []
            for position, to_email in enumerate(to_emails):
                try:
                    if attachment_parts:
                        msg = MIMEMultipart("mixed")
                        alt_part = MIMEMultipart("alternative")
                        if text_body:
                            alt_part.attach(MIMEText(text_body, "plain", "utf-8"))
                        alt_part.attach(MIMEText(html_body, "html", "utf-8"))
                        msg.attach(alt_part)
                        for part in attachment_parts:
                            msg.attach(part)
                    else:
                        msg = MIMEMultipart("alternative")
                        if text_body:
                            msg.attach(MIMEText(text_body, "plain", "utf-8"))
                        msg.attach(MIMEText(html_body, "html", "utf-8"))

                    msg["From"] = (
                        f"{safe_from_name} <{self._smtp_config['from_email']}>"
                    )
                    msg["To"] = _sanitize_header(to_email)
                    msg["Subject"] = safe_subject
                    msg["Date"] = datetime.now(timezone.utc).strftime(
                        "%a, %d %b %Y %H:%M:%S +0000"
                    )
                    msg["Message-ID"] = self._make_message_id()
                    msg["MIME-Version"] = "1.0"
                    msg["X-Auto-Response-Suppress"] = "OOF, DR, RN, NRN, AutoReply"
                    if reply_to:
                        msg["Reply-To"] = _sanitize_header(reply_to)
                    if list_unsubscribe:
                        msg["List-Unsubscribe"] = (
                            f"<{_sanitize_header(list_unsubscribe)}>"
                        )
                        msg["List-Unsubscribe-Post"] = "List-Unsubscribe=One-Click"

                    all_recipients = [to_email]
                    # Copies go with one message only. On all of them, a
                    # copied person got the same email once per recipient.
                    carries_copies = not batch
                    # The header names them on every SMTP message, so each
                    # recipient sees who was copied. The Gmail API delivers to
                    # whoever the headers name, so there it is on the one.
                    if cc_emails and (carries_copies or self._gmail_api_config is None):
                        msg["Cc"] = ", ".join(
                            _sanitize_header(addr) for addr in cc_emails
                        )
                    if carries_copies:
                        all_recipients.extend(cc_emails or [])
                        all_recipients.extend(bcc_emails or [])

                    batch.append((all_recipients, msg.as_string()))
                    built_for.append(position)
                except Exception as e:
                    logger.error(
                        f"Failed to build email for {_redact_email(to_email)}: {e}"
                    )

            if self._gmail_api_config is not None:
                # Same MIME, different transport: the Gmail API answers per
                # message and never raises, like _smtp_send_batch.
                results = await self._gmail_api_send(batch) if batch else []
            # Send through a single SMTP connection when possible
            elif len(batch) == 1:
                try:
                    await asyncio.to_thread(self._smtp_send, batch[0][0], batch[0][1])
                    results = [True]
                except (
                    smtplib.SMTPResponseException,
                    smtplib.SMTPRecipientsRefused,
                ) as e:
                    # The replies, as the batch path logs them: the text of
                    # SMTPRecipientsRefused is the refused address itself.
                    logger.error(
                        "Failed to send email to {}: {}",
                        _redact_email(to_emails[0] if to_emails else "?"),
                        (
                            describe_send_failure(e)
                            if template_type == "welcome"
                            else _smtp_replies(e)
                        ),
                    )
                    results = [False]
                except Exception as e:
                    logger.error(
                        "Failed to send email to {}: {}",
                        _redact_email(to_emails[0] if to_emails else "?"),
                        describe_send_failure(e) if template_type == "welcome" else e,
                    )
                    results = [False]
            elif batch:
                try:
                    results = await asyncio.to_thread(self._smtp_send_batch, batch)
                except Exception as e:
                    logger.error("Batch SMTP send failed: {}", e)
                    results = [False] * len(batch)
            else:
                results = []

            # Back onto the address list. A message that never built has no
            # answer of its own and is not sent.
            aligned = [False] * len(to_emails)
            for position, sent in zip(built_for, results):
                aligned[position] = sent
            results = aligned

        # One entry per address in `to_emails`, in order. A caller that tracks
        # delivery per recipient needs this: the (sent, failed) counts alone
        # cannot say *which* member was not reached, which is what pushed the
        # department-message fan-out into one send_email call per person — and
        # that takes the single-message SMTP path, opening and closing a
        # connection per member with no pacing and no reconnect-retry.
        if results_out is not None:
            results_out.clear()
            results_out.extend(results)

        success_count = sum(1 for r in results if r)
        failure_count = len(to_emails) - success_count

        logger.info(
            f"Email send complete: {success_count} succeeded, "
            f"{failure_count} failed, subject={subject[:80]!r}, "
            f"template={template_type or 'none'}"
        )

        # Log to message_history when a db session is available
        if db:
            try:
                await self._log_message_history(
                    db,
                    to_emails=to_emails,
                    subject=subject,
                    cc_emails=cc_emails,
                    bcc_emails=bcc_emails,
                    template_type=template_type,
                    sent_by=sent_by,
                    results=results,
                    organization_id=history_organization_id,
                )
            except Exception as e:
                logger.warning("Failed to log message history: {}", e)

        return success_count, failure_count

    async def _with_template_copies(
        self,
        db: Any,
        template_type: Any,
        to_emails: List[str],
        cc_emails: Optional[List[str]],
        bcc_emails: Optional[List[str]],
    ) -> Tuple[Optional[List[str]], Optional[List[str]]]:
        """The caller's CC and BCC plus the template's own (defect D1).

        The Email Templates editor promises its CC addresses are copied on
        every email sent with the template; until 2026-11 only scheduled
        emails honoured it. The credential templates are never copied
        (``NO_TEMPLATE_COPY_TYPES``). An address already among the
        recipients is not added again, so a Secretary who is also a recipient
        gets one message, not two.

        Fails open to the caller's own lists: a lookup error must not stop
        the email to its real recipient.
        """
        org_id = str(self.organization.id) if self.organization else None
        if not org_id:
            return cc_emails, bcc_emails
        try:
            extra_cc, extra_bcc = await EmailTemplateService(
                db
            ).template_copy_recipients(org_id, template_type)
        except Exception as e:
            logger.warning(
                "Could not read the default copies of {}; sending without " "them: {}",
                getattr(template_type, "value", template_type),
                e,
            )
            return cc_emails, bcc_emails
        if not extra_cc and not extra_bcc:
            return cc_emails, bcc_emails

        taken = {str(a).strip().casefold() for a in to_emails}

        def merged(own: Optional[List[str]], extra: List[str]) -> Optional[List[str]]:
            out: List[str] = []
            for address in list(own or []) + extra:
                key = str(address).strip().casefold()
                if key and key not in taken:
                    taken.add(key)
                    out.append(str(address).strip())
            return out or None

        cc = merged(cc_emails, extra_cc)
        return cc, merged(bcc_emails, extra_bcc)

    async def record_history(
        self,
        db: Any,
        to_emails: List[str],
        subject: str,
        results: Sequence[bool],
        cc_emails: Optional[List[str]] = None,
        bcc_emails: Optional[List[str]] = None,
        template_type: Optional[str] = None,
        sent_by: Optional[str] = None,
    ) -> None:
        """Record a send made without ``db=``, once a session is available.

        For a sender that must not hold a database connection while the mail
        goes out: send with ``results_out``, then hand those results here.
        Commits the row, and never raises, so a logging failure cannot report
        a delivered email as failed.
        """
        try:
            await self._log_message_history(
                db,
                to_emails=to_emails,
                subject=subject,
                cc_emails=cc_emails,
                bcc_emails=bcc_emails,
                template_type=template_type,
                sent_by=sent_by,
                results=results,
            )
            await db.commit()
        except Exception as e:
            logger.warning("Failed to log message history: {}", e)

    async def _log_message_history(
        self,
        db: Any,
        to_emails: List[str],
        subject: str,
        cc_emails: Optional[List[str]],
        bcc_emails: Optional[List[str]],
        template_type: Optional[str],
        sent_by: Optional[str],
        results: Sequence[bool],
        organization_id: Optional[str] = None,
    ) -> None:
        """Write the MessageHistory record(s) for the send attempt.

        ``results`` holds one outcome per address in ``to_emails``. A batch
        the server took for some addresses and refused for others is written
        as two rows, a SENT one naming only the addresses that were sent and
        a FAILED one naming the rest. One row covering both would mark every
        address as reached, and the Recipients report reads a SENT row's
        addresses as the people who received it.
        """
        delivered = [a for a, ok in zip(to_emails, results) if ok]
        refused = [a for a, ok in zip(to_emails, results) if not ok]
        # An address with no answer at all was not sent.
        refused.extend(to_emails[len(results) :])
        copies = [*(cc_emails or []), *(bcc_emails or [])]
        members = await self._members_by_fingerprint(
            db, [*to_emails, *copies], organization_id
        )
        # Without an answer for the copy itself, it went where the messages did.
        missed = [
            a
            for a in copies
            if not self._copy_outcomes.get(a.casefold(), bool(delivered))
        ]
        rows = []
        if delivered:
            rows.append(
                self._history_row(
                    delivered,
                    subject,
                    cc_emails,
                    bcc_emails,
                    template_type,
                    sent_by,
                    error_message=None,
                    organization_id=organization_id,
                    recipient_user_ids=_member_ids(members, [*delivered, *copies]),
                    failed_user_ids=_member_ids(members, missed, reached=delivered),
                )
            )
        if refused or not to_emails:
            if not to_emails:
                failure = "No recipients"
            elif delivered:
                failure = (
                    f"Failed to deliver to {len(refused)} of "
                    f"{len(to_emails)} recipients"
                )
            else:
                failure = (
                    "Failed to deliver to the recipient"
                    if len(refused) == 1
                    else f"Failed to deliver to all {len(refused)} recipients"
                )
            rows.append(
                self._history_row(
                    refused,
                    subject,
                    cc_emails,
                    bcc_emails,
                    template_type,
                    sent_by,
                    error_message=failure,
                    organization_id=organization_id,
                    # Copies are on the sent row when there is one.
                    recipient_user_ids=_member_ids(
                        members, refused if delivered else [*refused, *copies]
                    ),
                    failed_user_ids=_member_ids(
                        members, refused if delivered else [*refused, *missed]
                    ),
                )
            )
        # The add goes INSIDE the savepoint, not before it. Entering
        # begin_nested() flushes whatever is already pending, so an add placed
        # above it has its INSERT rejected before the savepoint exists — which
        # is the whole failure this is here to contain.
        #
        # And it has to be contained: this is a log write on a session the
        # caller owns, and an exception at flush leaves that session needing an
        # explicit rollback — every later statement raises
        # PendingRollbackError until one runs. send_email catches and warns, so
        # without this the send reports success while the delivery-status
        # writes and the urgent-SMS escalation that follow it silently abort.
        async with db.begin_nested():
            for row in rows:
                db.add(row)
            await db.flush()
        # The row of what went out, when anything did: the test-email
        # endpoint returns it as the record of its send.
        self.last_message_history_id = rows[0].id

    async def _members_by_fingerprint(
        self, db: Any, addresses: Sequence[str], organization_id: Optional[str]
    ) -> Dict[str, str]:
        """Email fingerprint -> member id, for the addresses that are members'.

        An applicant's address is left out unless the newest application at
        that address is the one that became the member's own account. A member can type any unused address into their
        profile and nothing verifies it, so without this a member who entered
        an applicant's address would be shown the subjects of that applicant's
        later emails.
        """
        from sqlalchemy import exists, or_, select
        from sqlalchemy.orm import aliased

        from app.models.membership_pipeline import ProspectiveMember
        from app.models.user import User

        org_id = str(self.organization.id) if self.organization else organization_id
        prints = {fp for a in addresses for fp in email_fingerprints(a)}
        if not org_id or not prints:
            return {}
        application = exists().where(
            ProspectiveMember.organization_id == org_id,
            ProspectiveMember.email_hash == User.email_hash,
        )
        # An older application does not count: a member who withdrew once and
        # then joined on a second still has the first on file. A newer one
        # does: the address has since passed to somebody else.
        newer = aliased(ProspectiveMember)
        became_this_member = application.where(
            ProspectiveMember.transferred_user_id == User.id,
            ~exists()
            .where(
                newer.organization_id == org_id,
                newer.email_hash == User.email_hash,
                newer.created_at >= ProspectiveMember.created_at,
                newer.id != ProspectiveMember.id,
                or_(
                    newer.transferred_user_id.is_(None),
                    newer.transferred_user_id != User.id,
                ),
            )
            .correlate(User, ProspectiveMember),
        )
        # In a savepoint so a failure cannot leave the caller's session
        # unusable, and caught so it costs the Send Log entry and not the
        # record that the email was sent.
        try:
            async with db.begin_nested():
                result = await db.execute(
                    select(User.email_hash, User.id).where(
                        User.organization_id == org_id,
                        User.email_hash.in_(prints),
                        or_(~application, became_this_member),
                    )
                )
                return {str(fp): str(member_id) for fp, member_id in result.all()}
        except Exception as e:
            # The type, not the text: a session or driver failure's text can
            # carry its bound parameters (pitfall #33).
            logger.warning(
                "Could not match an email to its members for org {}: {}",
                org_id,
                type(e).__name__,
            )
            return {}

    async def record_batch_history(
        self,
        db: Any,
        messages: Sequence[BatchMessage],
        results: Sequence[bool],
        template_type: Optional[str] = None,
        sent_by: Optional[str] = None,
    ) -> None:
        """Write message history for a :meth:`send_batch` call.

        Messages that share a subject and copy list are one send to several
        people, and are written the way :meth:`send_email` writes a batch: a
        SENT row naming the addresses taken and a FAILED row naming the rest.
        Never raises, so a logging failure cannot report a sent ballot as
        failed. Kept apart from ``send_batch`` so its signature, which many
        tests stand in for, is unchanged.
        """
        if not messages or not self.can_send:
            return
        try:
            await self._log_batch_groups(db, messages, results, template_type, sent_by)
        except Exception as e:
            logger.warning("Failed to log message history: {}", e)

    async def _log_batch_groups(
        self,
        db: Any,
        messages: Sequence[BatchMessage],
        results: Sequence[bool],
        template_type: Optional[str],
        sent_by: Optional[str],
    ) -> None:
        groups: Dict[
            Tuple[str, Tuple[str, ...], Tuple[str, ...]], Tuple[List[str], List[bool]]
        ] = {}
        for position, message in enumerate(messages):
            to_email, subject, cc, bcc = _batch_message_parts(message)
            key = (subject, tuple(cc or ()), tuple(bcc or ()))
            addresses, outcomes = groups.setdefault(key, ([], []))
            addresses.append(to_email)
            outcomes.append(
                bool(results[position]) if position < len(results) else False
            )
        for (group_subject, group_cc, group_bcc), (
            addresses,
            outcomes,
        ) in groups.items():
            await self._log_message_history(
                db,
                to_emails=addresses,
                subject=group_subject,
                cc_emails=list(group_cc) or None,
                bcc_emails=list(group_bcc) or None,
                template_type=template_type,
                sent_by=sent_by,
                results=outcomes,
            )

    def _history_row(
        self,
        addresses: List[str],
        subject: str,
        cc_emails: Optional[List[str]],
        bcc_emails: Optional[List[str]],
        template_type: Optional[str],
        sent_by: Optional[str],
        error_message: Optional[str],
        organization_id: Optional[str] = None,
        recipient_user_ids: Optional[List[str]] = None,
        failed_user_ids: Optional[List[str]] = None,
    ) -> Any:
        from app.core.utils import generate_uuid
        from app.models.email_template import MessageHistory, MessageHistoryStatus

        return MessageHistory(
            id=generate_uuid(),
            organization_id=(
                str(self.organization.id) if self.organization else organization_id
            ),
            to_email=_summarize_recipients(addresses),
            recipient_fingerprints=list(
                dict.fromkeys(
                    fp for fp in (email_fingerprint(a) for a in addresses) if fp
                )
            ),
            cc_emails=cc_emails,
            bcc_emails=bcc_emails,
            recipient_user_ids=recipient_user_ids,
            failed_user_ids=failed_user_ids,
            subject=_history_subject(subject),
            template_type=template_type,
            status=(
                MessageHistoryStatus.FAILED
                if error_message
                else MessageHistoryStatus.SENT
            ),
            error_message=error_message,
            recipient_count=len(addresses),
            sent_by=sent_by,
        )

    async def render_ballot_notification(
        self,
        recipient_name: str,
        election_title: str,
        ballot_url: Optional[str],
        meeting_date: Optional[datetime],
        custom_message: Optional[str] = None,
        start_date: Optional[datetime] = None,
        end_date: Optional[datetime] = None,
        positions: Optional[List[str]] = None,
        ballot_items_html: str = "",
        ballot_items_text: str = "",
        admin_contact_name: str = "",
        admin_contact_email: str = "",
        template: Any = None,
        proxy_holder_name: Optional[str] = None,
    ) -> Tuple[str, str, Optional[str]]:
        """Render ballot notification email content without sending.

        If *template* (an ``EmailTemplate`` instance) is provided it is
        used; otherwise the built-in default template is rendered.

        *proxy_holder_name* is set when the delegating member's ballot is
        Cc'd to the member holding their proxy. The one message reaches
        both, so it says whose ballot the link opens and who holds the
        proxy, instead of telling the holder the link is theirs alone
        (W50-23, owner decision 2026-10-05: keep the Cc, fix the wording).

        Returns ``(subject, html_body, text_body)``.
        """
        from app.services.email_template_service import (
            BALLOT_LINK_OWN_NOTICE_HTML,
            BALLOT_LINK_OWN_NOTICE_TEXT,
            DEFAULT_BALLOT_NOTIFICATION_HTML,
            DEFAULT_BALLOT_NOTIFICATION_SUBJECT,
            DEFAULT_BALLOT_NOTIFICATION_TEXT,
        )
        from app.services.email_theme import callout

        org_name = getattr(self.organization, "name", "") if self.organization else ""
        org_logo = (
            (getattr(self.organization, "logo", None) or "")
            if self.organization
            else ""
        )

        custom_message_html = ""
        if custom_message:
            custom_message_html = f"<p>{_html.escape(custom_message)}</p>"

        link_notice_html = BALLOT_LINK_OWN_NOTICE_HTML
        link_notice_text = BALLOT_LINK_OWN_NOTICE_TEXT
        if proxy_holder_name:
            voter = _html.escape(recipient_name or "the member")
            holder = _html.escape(proxy_holder_name)
            link_notice_html = callout(
                "info",
                f"{holder} holds {voter}'s proxy",
                f"This email goes to {voter} and, as their proxy for this "
                f"election, to {holder}. The link opens {voter}'s ballot and "
                f"works once: whichever of you submits it casts {voter}'s "
                "vote. Don't forward it to anyone else.",
            )
            link_notice_text = (
                f"(This link opens {recipient_name or 'the member'}'s ballot. "
                f"{proxy_holder_name} holds their proxy for this election and "
                "is copied on this email; the link works once.)"
            )
            # A department's own template written before this notice
            # existed has no place for it, and may still carry the old
            # "yours alone" card; the names then lead the message instead.
            stored_html = getattr(template, "html_body", None) or ""
            if template is not None and "ballot_link_notice_html" not in stored_html:
                custom_message_html = (
                    f"<p><strong>{holder} holds {voter}'s proxy for this "
                    f"election and is copied on this email.</strong> The link "
                    f"opens {voter}'s ballot.</p>" + custom_message_html
                )
                custom_message = (
                    f"{proxy_holder_name} holds {recipient_name}'s proxy for "
                    "this election and is copied on this email. The link "
                    f"opens {recipient_name}'s ballot.\n\n" + (custom_message or "")
                )

        # The meeting is optional, and an election with none used to mail a
        # "Meeting Date:" label followed by nothing. The sender builds the
        # fact and the text line so the template can leave both out (W50-68).
        meeting_local = (
            self._format_local_dt(meeting_date, ZONED_DATE_TIME_FORMAT)
            if meeting_date
            else ""
        )
        meeting_date_html = (
            facts([[fact("Meeting date", _html.escape(meeting_local))]])
            if meeting_local
            else ""
        )
        meeting_date_text = f"\nMeeting Date: {meeting_local}" if meeting_local else ""

        context = {
            "recipient_name": recipient_name,
            "election_title": election_title,
            "ballot_url": ballot_url or "",
            "meeting_date": meeting_local,
            "meeting_date_html": meeting_date_html,
            "meeting_date_text": meeting_date_text,
            "custom_message": custom_message or "",
            "custom_message_html": custom_message_html,
            "voting_opens": (
                self._format_local_dt(start_date, ZONED_DATE_TIME_FORMAT)
                if start_date
                else ""
            ),
            "voting_closes": (
                self._format_local_dt(end_date, ZONED_DATE_TIME_FORMAT)
                if end_date
                else ""
            ),
            "positions": ", ".join(positions) if positions else "",
            "ballot_items_html": ballot_items_html,
            "ballot_items_text": ballot_items_text,
            "admin_contact_name": admin_contact_name,
            "admin_contact_email": admin_contact_email,
            "ballot_link_notice_html": link_notice_html,
            "ballot_link_notice_text": link_notice_text,
            "organization_name": org_name,
            "organization_logo": org_logo,
        }

        return await self._render_with_fallback(
            template_type=EmailTemplateType.BALLOT_NOTIFICATION,
            context=context,
            template=template,
            default_subject=DEFAULT_BALLOT_NOTIFICATION_SUBJECT,
            default_html=DEFAULT_BALLOT_NOTIFICATION_HTML,
            default_text=DEFAULT_BALLOT_NOTIFICATION_TEXT,
        )

    async def send_election_report(
        self,
        to_emails: List[str],
        recipient_name: str,
        election_title: str,
        election_type: str,
        start_date: str,
        end_date: str,
        total_eligible_voters: int,
        total_votes_cast: int,
        voter_turnout_percentage: float,
        quorum_status: str,
        quorum_detail: str,
        results_html: str,
        results_text: str,
        ballot_recipients_html: str,
        ballot_recipients_text: str,
        skipped_voters_html: str,
        skipped_voters_text: str,
        cc_emails: Optional[List[str]] = None,
        db: Any = None,
        organization_id: Optional[str] = None,
        closed_at: str = "",
        closed_by: str = "",
        ballot_recipients_count: int = 0,
        skipped_voters_count: int = 0,
    ) -> tuple[int, int]:
        """
        Send an election report email to the secretary/leadership.

        Returns:
            Tuple of (success_count, failure_count)
        """
        from app.services.email_template_service import (
            DEFAULT_ELECTION_REPORT_HTML,
            DEFAULT_ELECTION_REPORT_SUBJECT,
            DEFAULT_ELECTION_REPORT_TEXT,
        )

        org_name = getattr(self.organization, "name", "") if self.organization else ""

        context = {
            "recipient_name": recipient_name,
            "election_title": election_title,
            "election_type": election_type,
            "start_date": start_date,
            "end_date": end_date,
            "closed_at": closed_at,
            "closed_by": closed_by,
            "total_eligible_voters": str(total_eligible_voters),
            "total_votes_cast": str(total_votes_cast),
            "voter_turnout_percentage": f"{voter_turnout_percentage:.1f}",
            "quorum_status": quorum_status,
            "quorum_detail": quorum_detail,
            "results_html": results_html,
            "results_text": results_text,
            "ballot_recipients_html": ballot_recipients_html,
            "ballot_recipients_text": ballot_recipients_text,
            "ballot_recipients_count": str(ballot_recipients_count),
            "skipped_voters_html": skipped_voters_html,
            "skipped_voters_text": skipped_voters_text,
            "skipped_voters_count": str(skipped_voters_count),
            "organization_name": org_name,
        }

        rendered = await self._render_unless_switched_off(
            template_type=EmailTemplateType.ELECTION_REPORT,
            context=context,
            db=db,
            organization_id=organization_id,
            default_subject=DEFAULT_ELECTION_REPORT_SUBJECT,
            default_html=DEFAULT_ELECTION_REPORT_HTML,
            default_text=DEFAULT_ELECTION_REPORT_TEXT,
        )
        if rendered is None:
            return 0, len(to_emails)
        subject, html_body, text_body = rendered

        return await self.send_email(
            to_emails=to_emails,
            subject=subject,
            html_body=html_body,
            text_body=text_body,
            cc_emails=cc_emails,
            db=db,
            template_type="election_report",
        )

    async def send_eligibility_summary(
        self,
        to_emails: List[str],
        recipient_name: str,
        election_title: str,
        sent_count: int,
        skipped_count: int,
        total_checked_in: int,
        recipients_html: str,
        recipients_text: str,
        skipped_voters_html: str,
        skipped_voters_text: str,
        cc_emails: Optional[List[str]] = None,
        db: Any = None,
        organization_id: Optional[str] = None,
    ) -> tuple[int, int]:
        """
        Send a ballot eligibility summary email to the secretary after
        ballot emails are dispatched.

        Lists who received ballots and who was skipped with reasons.

        Returns:
            Tuple of (success_count, failure_count)
        """
        from app.services.email_template_service import (
            DEFAULT_BALLOT_ELIGIBILITY_SUMMARY_HTML,
            DEFAULT_BALLOT_ELIGIBILITY_SUMMARY_SUBJECT,
            DEFAULT_BALLOT_ELIGIBILITY_SUMMARY_TEXT,
        )

        org_name = getattr(self.organization, "name", "") if self.organization else ""

        context = {
            "recipient_name": recipient_name,
            "election_title": election_title,
            "sent_count": str(sent_count),
            "skipped_count": str(skipped_count),
            "total_checked_in": str(total_checked_in),
            "recipients_html": recipients_html,
            "recipients_text": recipients_text,
            "skipped_voters_html": skipped_voters_html,
            "skipped_voters_text": skipped_voters_text,
            "organization_name": org_name,
        }

        rendered = await self._render_unless_switched_off(
            template_type=EmailTemplateType.BALLOT_ELIGIBILITY_SUMMARY,
            context=context,
            db=db,
            organization_id=organization_id,
            default_subject=DEFAULT_BALLOT_ELIGIBILITY_SUMMARY_SUBJECT,
            default_html=DEFAULT_BALLOT_ELIGIBILITY_SUMMARY_HTML,
            default_text=DEFAULT_BALLOT_ELIGIBILITY_SUMMARY_TEXT,
        )
        if rendered is None:
            return 0, len(to_emails)
        subject, html_body, text_body = rendered

        return await self.send_email(
            to_emails=to_emails,
            subject=subject,
            html_body=html_body,
            text_body=text_body,
            cc_emails=cc_emails,
            db=db,
            template_type="ballot_eligibility_summary",
        )

    async def send_training_approval_request(
        self,
        to_emails: List[str],
        event_title: str,
        course_name: str,
        event_date: datetime,
        approval_url: str,
        attendee_count: int,
        approval_deadline: datetime,
        submitter_name: Optional[str] = None,
        db: Optional[Any] = None,
        organization_id: Optional[str] = None,
    ) -> tuple[int, int]:
        """
        Send training approval request notification to training officers.

        Returns:
            Tuple of (success_count, failure_count)
        """
        from app.services.email_template_service import (
            DEFAULT_TRAINING_APPROVAL_HTML,
            DEFAULT_TRAINING_APPROVAL_SUBJECT,
            DEFAULT_TRAINING_APPROVAL_TEXT,
        )

        context = {
            "course_name": course_name,
            "event_title": event_title,
            "event_date": self._format_local_dt(event_date),
            "attendee_count": str(attendee_count),
            "approval_deadline": self._format_local_dt(approval_deadline),
            "submitter_name": submitter_name or "",
            "approval_url": approval_url,
        }

        rendered = await self._render_unless_switched_off(
            template_type=EmailTemplateType.TRAINING_APPROVAL,
            context=context,
            db=db,
            organization_id=organization_id,
            default_subject=DEFAULT_TRAINING_APPROVAL_SUBJECT,
            default_html=DEFAULT_TRAINING_APPROVAL_HTML,
            default_text=DEFAULT_TRAINING_APPROVAL_TEXT,
        )
        if rendered is None:
            return 0, len(to_emails)
        subject, html_body, text_body = rendered

        return await self.send_email(
            to_emails=to_emails,
            subject=subject,
            html_body=html_body,
            text_body=text_body,
            db=db,
            template_type=EmailTemplateType.TRAINING_APPROVAL.value,
        )

    async def send_welcome_email(
        self,
        to_email: str,
        first_name: str,
        last_name: str,
        username: str,
        temp_password: str,
        organization_name: str,
        login_url: str,
        db: Any = None,
        organization_id: Optional[str] = None,
        attachment_paths: Optional[Sequence[AttachmentSpec]] = None,
        appended_html: str = "",
        appended_text: str = "",
    ) -> bool:
        """
        Send a welcome email to a newly created user.

        ``appended_html``/``appended_text`` are system-rendered blocks (already
        escaped) added after the department's template, so a customized
        template carries them without being edited.

        Returns:
            True if sent successfully
        """
        from app.services.email_template_service import (
            DEFAULT_WELCOME_HTML,
            DEFAULT_WELCOME_SUBJECT,
            DEFAULT_WELCOME_TEXT,
        )

        org_logo = (
            (getattr(self.organization, "logo", None) or "")
            if self.organization
            else ""
        )

        context = {
            "first_name": first_name,
            "last_name": last_name,
            "full_name": f"{first_name} {last_name}".strip(),
            "username": username,
            "temp_password": temp_password,
            "organization_name": organization_name,
            "organization_logo": org_logo,
            "login_url": login_url,
        }

        stored_attachments: List[AttachmentSpec] = []
        rendered = await self._render_unless_switched_off(
            template_type=EmailTemplateType.WELCOME,
            context=context,
            db=db,
            organization_id=organization_id,
            default_subject=DEFAULT_WELCOME_SUBJECT,
            default_html=DEFAULT_WELCOME_HTML,
            default_text=DEFAULT_WELCOME_TEXT,
            attachments_out=stored_attachments,
        )
        if rendered is None:
            return False
        subject, html_body, text_body = rendered
        if stored_attachments:
            attachment_paths = [*(attachment_paths or []), *stored_attachments]
        if appended_html:
            html_body = append_to_email_html(html_body, appended_html)
        if appended_text:
            text_body = (text_body or "") + appended_text

        success_count, _ = await self.send_email(
            to_emails=[to_email],
            subject=subject,
            html_body=html_body,
            text_body=text_body,
            attachment_paths=attachment_paths,
            db=db,
            template_type="welcome",
        )

        return success_count > 0

    async def send_password_reset_email(
        self,
        to_email: str,
        first_name: str,
        reset_url: str,
        organization_name: str,
        expiry_minutes: int = 30,
        db: Any = None,
        organization_id: Optional[str] = None,
    ) -> bool:
        """
        Send a password reset email.

        Returns:
            True if sent successfully
        """
        from app.services.email_template_service import (
            DEFAULT_PASSWORD_RESET_HTML,
            DEFAULT_PASSWORD_RESET_SUBJECT,
            DEFAULT_PASSWORD_RESET_TEXT,
        )

        org_logo = (
            (getattr(self.organization, "logo", None) or "")
            if self.organization
            else ""
        )

        context = {
            "first_name": first_name,
            "reset_url": reset_url,
            "organization_name": organization_name,
            "organization_logo": org_logo,
            "expiry_minutes": str(expiry_minutes),
            # Keep legacy key for existing custom templates that reference it
            "expiry_hours": str(max(1, expiry_minutes // 60)),
        }

        rendered = await self._render_unless_switched_off(
            template_type=EmailTemplateType.PASSWORD_RESET,
            context=context,
            db=db,
            organization_id=organization_id,
            default_subject=DEFAULT_PASSWORD_RESET_SUBJECT,
            default_html=DEFAULT_PASSWORD_RESET_HTML,
            default_text=DEFAULT_PASSWORD_RESET_TEXT,
        )
        if rendered is None:
            return False
        subject, html_body, text_body = rendered

        success_count, _ = await self.send_email(
            to_emails=[to_email],
            subject=subject,
            html_body=html_body,
            text_body=text_body,
            db=db,
            template_type="password_reset",
        )

        return success_count > 0

    async def send_it_password_reset_notification(
        self,
        to_emails: List[str],
        user_email: str,
        user_name: str,
        organization_name: str,
        ip_address: Optional[str] = None,
        db: Optional[Any] = None,
        organization_id: Optional[str] = None,
    ) -> tuple[int, int]:
        """
        Notify IT team members that a password reset was requested.

        Returns:
            Tuple of (success_count, failure_count)
        """
        from app.services.email_template_service import (
            DEFAULT_IT_PASSWORD_NOTIFICATION_HTML,
            DEFAULT_IT_PASSWORD_NOTIFICATION_SUBJECT,
            DEFAULT_IT_PASSWORD_NOTIFICATION_TEXT,
        )

        context = {
            "user_name": user_name,
            "user_email": user_email,
            "request_time": self._format_local_dt(datetime.now(timezone.utc)),
            "ip_address": ip_address or "Unknown",
            "organization_name": organization_name,
        }

        rendered = await self._render_unless_switched_off(
            template_type=EmailTemplateType.IT_PASSWORD_NOTIFICATION,
            context=context,
            db=db,
            organization_id=organization_id,
            default_subject=DEFAULT_IT_PASSWORD_NOTIFICATION_SUBJECT,
            default_html=DEFAULT_IT_PASSWORD_NOTIFICATION_HTML,
            default_text=DEFAULT_IT_PASSWORD_NOTIFICATION_TEXT,
        )
        if rendered is None:
            return 0, len(to_emails)
        subject, html_body, text_body = rendered

        return await self.send_email(
            to_emails=to_emails,
            subject=subject,
            html_body=html_body,
            text_body=text_body,
            db=db,
            template_type=EmailTemplateType.IT_PASSWORD_NOTIFICATION.value,
        )

    async def send_event_reminder(
        self,
        to_email: str,
        recipient_name: str,
        event_title: str,
        event_start: datetime,
        event_end: datetime,
        event_type: str,
        location_name: Optional[str] = None,
        location_details: Optional[str] = None,
        event_url: Optional[str] = None,
        db: Optional[Any] = None,
        organization_id: Optional[str] = None,
    ) -> bool:
        """
        Send an event reminder email.

        Returns:
            True if sent successfully
        """
        from app.services.email_template_service import (
            DEFAULT_EVENT_REMINDER_HTML,
            DEFAULT_EVENT_REMINDER_SUBJECT,
            DEFAULT_EVENT_REMINDER_TEXT,
        )

        context = {
            "recipient_name": recipient_name,
            "event_title": event_title,
            "event_type": event_type,
            "event_start": self._format_local_dt(event_start),
            "event_end": self._format_local_dt(event_end, "%I:%M %p"),
            # The date tile's two halves, in the department's timezone like
            # event_start, so the tile and the line beside it name the same
            # day. The day drops its leading zero ("4", not "04").
            "event_month": self._format_local_dt(event_start, "%b"),
            "event_day": self._format_local_dt(event_start, "%d").lstrip("0"),
            "location_name": location_name or "",
            "location_details": location_details or "",
            "event_url": event_url or "",
        }

        rendered = await self._render_unless_switched_off(
            template_type=EmailTemplateType.EVENT_REMINDER,
            context=context,
            db=db,
            organization_id=organization_id,
            default_subject=DEFAULT_EVENT_REMINDER_SUBJECT,
            default_html=DEFAULT_EVENT_REMINDER_HTML,
            default_text=DEFAULT_EVENT_REMINDER_TEXT,
        )
        if rendered is None:
            return False
        subject, html_body, text_body = rendered

        success_count, _ = await self.send_email(
            to_emails=[to_email],
            subject=subject,
            html_body=html_body,
            text_body=text_body,
            db=db,
            template_type="event_reminder",
        )

        return success_count > 0

    async def send_waitlist_promotion_email(
        self,
        to_email: str,
        recipient_name: str,
        event_title: str,
        event_start: datetime,
        location_name: Optional[str] = None,
        event_url: Optional[str] = None,
        db: Optional[Any] = None,
        organization_id: Optional[str] = None,
    ) -> bool:
        """Tell a member they were moved off an event's waitlist (W19-1)."""
        from app.services.email_template_service import (
            DEFAULT_EVENT_WAITLIST_PROMOTION_HTML,
            DEFAULT_EVENT_WAITLIST_PROMOTION_SUBJECT,
            DEFAULT_EVENT_WAITLIST_PROMOTION_TEXT,
        )

        context = {
            "recipient_name": recipient_name,
            "event_title": event_title,
            "event_start": self._format_local_dt(event_start),
            "location_name": location_name or "See the event page",
            "event_url": event_url or "",
        }

        rendered = await self._render_unless_switched_off(
            template_type=EmailTemplateType.EVENT_WAITLIST_PROMOTION,
            context=context,
            db=db,
            organization_id=organization_id,
            default_subject=DEFAULT_EVENT_WAITLIST_PROMOTION_SUBJECT,
            default_html=DEFAULT_EVENT_WAITLIST_PROMOTION_HTML,
            default_text=DEFAULT_EVENT_WAITLIST_PROMOTION_TEXT,
        )
        if rendered is None:
            return False
        subject, html_body, text_body = rendered

        success_count, _ = await self.send_email(
            to_emails=[to_email],
            subject=subject,
            html_body=html_body,
            text_body=text_body,
            db=db,
            template_type=EmailTemplateType.EVENT_WAITLIST_PROMOTION.value,
        )

        return success_count > 0

    async def send_event_cancellation_email(
        self,
        to_email: str,
        recipient_name: str,
        event_title: str,
        event_start: datetime,
        reason: str,
        db: Optional[Any] = None,
        organization_id: Optional[str] = None,
    ) -> bool:
        """Tell a member who was going, or might have gone, that an event is
        cancelled."""
        from app.services.email_template_service import (
            DEFAULT_EVENT_CANCELLATION_HTML,
            DEFAULT_EVENT_CANCELLATION_SUBJECT,
            DEFAULT_EVENT_CANCELLATION_TEXT,
        )

        context = {
            "recipient_name": recipient_name,
            "event_title": event_title,
            # Date only, matching the template's "Original date" and the
            # sample a test email shows.
            "event_date": self._format_local_dt(event_start, "%B %d, %Y"),
            "reason": reason,
        }

        rendered = await self._render_unless_switched_off(
            template_type=EmailTemplateType.EVENT_CANCELLATION,
            context=context,
            db=db,
            organization_id=organization_id,
            default_subject=DEFAULT_EVENT_CANCELLATION_SUBJECT,
            default_html=DEFAULT_EVENT_CANCELLATION_HTML,
            default_text=DEFAULT_EVENT_CANCELLATION_TEXT,
        )
        if rendered is None:
            return False
        subject, html_body, text_body = rendered

        success_count, _ = await self.send_email(
            to_emails=[to_email],
            subject=subject,
            html_body=html_body,
            text_body=text_body,
            db=db,
            template_type=EmailTemplateType.EVENT_CANCELLATION.value,
        )

        return success_count > 0

    async def send_application_withdrawn_email(
        self,
        to_email: str,
        applicant_name: str,
        organization_name: str,
        withdrawal_date: str,
        db: Optional[Any] = None,
        organization_id: Optional[str] = None,
    ) -> bool:
        """Confirm to an applicant that their self-withdrawal went through."""
        from app.services.email_template_service import (
            DEFAULT_APPLICATION_WITHDRAWN_HTML,
            DEFAULT_APPLICATION_WITHDRAWN_SUBJECT,
            DEFAULT_APPLICATION_WITHDRAWN_TEXT,
        )

        context = {
            "applicant_name": applicant_name,
            "organization_name": organization_name,
            "withdrawal_date": withdrawal_date,
        }

        rendered = await self._render_unless_switched_off(
            template_type=EmailTemplateType.APPLICATION_WITHDRAWN,
            context=context,
            db=db,
            organization_id=organization_id,
            default_subject=DEFAULT_APPLICATION_WITHDRAWN_SUBJECT,
            default_html=DEFAULT_APPLICATION_WITHDRAWN_HTML,
            default_text=DEFAULT_APPLICATION_WITHDRAWN_TEXT,
        )
        if rendered is None:
            return False
        subject, html_body, text_body = rendered

        success_count, _ = await self.send_email(
            to_emails=[to_email],
            subject=subject,
            html_body=html_body,
            text_body=text_body,
            db=db,
            template_type=EmailTemplateType.APPLICATION_WITHDRAWN.value,
        )

        return success_count > 0

    async def send_recruitment_paused_email(
        self,
        to_email: str,
        first_name: str,
        applicant_name: str,
        organization_name: str,
        received_date: str,
        reopen_date: str = "",
        db: Optional[Any] = None,
        organization_id: Optional[str] = None,
    ) -> bool:
        """Tell an applicant their application is on file while recruitment is paused."""
        from app.services import email_templates_recruitment_pause as templates

        rendered = await self._render_unless_switched_off(
            template_type=EmailTemplateType.APPLICATION_RECRUITMENT_PAUSED,
            context={
                "first_name": first_name,
                "applicant_name": applicant_name,
                "organization_name": organization_name,
                "received_date": received_date,
                "reopen_date": reopen_date,
                "reopening_note": templates.reopening_note(reopen_date),
            },
            db=db,
            organization_id=organization_id,
            default_subject=templates.PAUSED_SUBJECT,
            default_html=templates.PAUSED_HTML,
            default_text=templates.PAUSED_TEXT,
        )
        if rendered is None:
            return False
        subject, html_body, text_body = rendered

        success_count, _ = await self.send_email(
            to_emails=[to_email],
            subject=subject,
            html_body=html_body,
            text_body=text_body,
            db=db,
            template_type=EmailTemplateType.APPLICATION_RECRUITMENT_PAUSED.value,
        )
        return success_count > 0

    async def send_recruitment_reopened_email(
        self,
        to_email: str,
        first_name: str,
        applicant_name: str,
        organization_name: str,
        db: Optional[Any] = None,
        organization_id: Optional[str] = None,
    ) -> bool:
        """Tell a held applicant that recruitment has re-opened."""
        from app.services import email_templates_recruitment_pause as templates

        rendered = await self._render_unless_switched_off(
            template_type=EmailTemplateType.APPLICATION_RECRUITMENT_REOPENED,
            context={
                "first_name": first_name,
                "applicant_name": applicant_name,
                "organization_name": organization_name,
            },
            db=db,
            organization_id=organization_id,
            default_subject=templates.REOPENED_SUBJECT,
            default_html=templates.REOPENED_HTML,
            default_text=templates.REOPENED_TEXT,
        )
        if rendered is None:
            return False
        subject, html_body, text_body = rendered

        success_count, _ = await self.send_email(
            to_emails=[to_email],
            subject=subject,
            html_body=html_body,
            text_body=text_body,
            db=db,
            template_type=EmailTemplateType.APPLICATION_RECRUITMENT_REOPENED.value,
        )
        return success_count > 0

    async def send_application_step_completed_email(
        self,
        to_email: str,
        first_name: str,
        applicant_name: str,
        step_name: str,
        db: Optional[Any] = None,
        organization_id: Optional[str] = None,
    ) -> bool:
        """Tell an applicant a pipeline stage of their application is done."""
        from app.services.email_template_service import (
            DEFAULT_APPLICATION_STEP_COMPLETED_HTML,
            DEFAULT_APPLICATION_STEP_COMPLETED_SUBJECT,
            DEFAULT_APPLICATION_STEP_COMPLETED_TEXT,
        )

        context = {
            "first_name": first_name,
            "applicant_name": applicant_name,
            "step_name": step_name,
        }

        rendered = await self._render_unless_switched_off(
            template_type=EmailTemplateType.APPLICATION_STEP_COMPLETED,
            context=context,
            db=db,
            organization_id=organization_id,
            default_subject=DEFAULT_APPLICATION_STEP_COMPLETED_SUBJECT,
            default_html=DEFAULT_APPLICATION_STEP_COMPLETED_HTML,
            default_text=DEFAULT_APPLICATION_STEP_COMPLETED_TEXT,
        )
        if rendered is None:
            return False
        subject, html_body, text_body = rendered

        success_count, _ = await self.send_email(
            to_emails=[to_email],
            subject=subject,
            html_body=html_body,
            text_body=text_body,
            db=db,
            template_type=EmailTemplateType.APPLICATION_STEP_COMPLETED.value,
        )

        return success_count > 0

    async def send_application_status_link_email(
        self,
        to_email: str,
        first_name: str,
        applicant_name: str,
        status_url: str,
        custom_message: str = "",
        db: Optional[Any] = None,
        organization_id: Optional[str] = None,
    ) -> bool:
        """Send an applicant the private link to their status page."""
        from app.services.email_template_service import (
            DEFAULT_APPLICATION_STATUS_LINK_HTML,
            DEFAULT_APPLICATION_STATUS_LINK_SUBJECT,
            DEFAULT_APPLICATION_STATUS_LINK_TEXT,
        )

        custom_message = custom_message.strip()
        context = {
            "first_name": first_name,
            "applicant_name": applicant_name,
            "status_url": status_url,
            "custom_message": custom_message,
            # Built here so a stage with no message leaves no empty paragraph
            # or stray blank line behind; the HTML one is a raw variable.
            "custom_message_html": (
                f"<p>{_html.escape(custom_message)}</p>" if custom_message else ""
            ),
            "custom_message_text": f"{custom_message}\n\n" if custom_message else "",
        }

        rendered = await self._render_unless_switched_off(
            template_type=EmailTemplateType.APPLICATION_STATUS_LINK,
            context=context,
            db=db,
            organization_id=organization_id,
            default_subject=DEFAULT_APPLICATION_STATUS_LINK_SUBJECT,
            default_html=DEFAULT_APPLICATION_STATUS_LINK_HTML,
            default_text=DEFAULT_APPLICATION_STATUS_LINK_TEXT,
        )
        if rendered is None:
            return False
        subject, html_body, text_body = rendered

        success_count, _ = await self.send_email(
            to_emails=[to_email],
            subject=subject,
            html_body=html_body,
            text_body=text_body,
            db=db,
            template_type=EmailTemplateType.APPLICATION_STATUS_LINK.value,
        )

        return success_count > 0

    async def send_event_request_status_link_email(
        self,
        to_email: str,
        contact_name: str,
        outreach_type: str,
        status_url: str,
        event_date: str = "",
        message: str = "",
        db: Optional[Any] = None,
        organization_id: Optional[str] = None,
    ) -> bool:
        """Send an event requester the private link to their status page."""
        from app.services.email_template_service import (
            DEFAULT_EVENT_REQUEST_STATUS_LINK_HTML,
            DEFAULT_EVENT_REQUEST_STATUS_LINK_SUBJECT,
            DEFAULT_EVENT_REQUEST_STATUS_LINK_TEXT,
        )

        message = message.strip()
        context = {
            "contact_name": contact_name,
            "outreach_type": outreach_type,
            "status_url": status_url,
            "event_date": event_date,
            "message": message,
            # Built here so a send with no note leaves no empty paragraph or
            # stray blank line behind; the HTML one is a raw variable.
            "message_html": f"<p>{_html.escape(message)}</p>" if message else "",
            "message_text": f"{message}\n\n" if message else "",
        }

        rendered = await self._render_unless_switched_off(
            template_type=EmailTemplateType.EVENT_REQUEST_STATUS_LINK,
            context=context,
            db=db,
            organization_id=organization_id,
            default_subject=DEFAULT_EVENT_REQUEST_STATUS_LINK_SUBJECT,
            default_html=DEFAULT_EVENT_REQUEST_STATUS_LINK_HTML,
            default_text=DEFAULT_EVENT_REQUEST_STATUS_LINK_TEXT,
        )
        if rendered is None:
            return False
        subject, html_body, text_body = rendered
        # A department edits this template. The send is recorded as the link
        # having been shared, so it must actually carry the link; and not in
        # the subject, which the sent-email history shows to readers who
        # should not hold a requester's bearer link.
        if status_url in subject:
            raise ValueError(
                "The Event Request Status Link template puts the link in its "
                "subject. Move {{status_url}} into the message in Email "
                "Templates."
            )
        if status_url not in html_body or (text_body and status_url not in text_body):
            raise ValueError(
                "The Event Request Status Link template no longer includes the "
                "link. Put {{status_url}} back in its message in Email Templates."
            )

        success_count, _ = await self.send_email(
            to_emails=[to_email],
            subject=subject,
            html_body=html_body,
            text_body=text_body,
            db=db,
            template_type=EmailTemplateType.EVENT_REQUEST_STATUS_LINK.value,
        )

        return success_count > 0

    async def send_follow_up_form_email(
        self,
        to_email: str,
        first_name: str,
        applicant_name: str,
        form_name: str,
        form_url: str,
        custom_message: str = "",
        db: Optional[Any] = None,
        organization_id: Optional[str] = None,
    ) -> bool:
        """Send an applicant the personal link to a follow-up form."""
        from app.services.email_template_service import (
            DEFAULT_APPLICATION_FOLLOW_UP_FORM_HTML,
            DEFAULT_APPLICATION_FOLLOW_UP_FORM_SUBJECT,
            DEFAULT_APPLICATION_FOLLOW_UP_FORM_TEXT,
        )

        custom_message = custom_message.strip()
        rendered = await self._render_unless_switched_off(
            template_type=EmailTemplateType.APPLICATION_FOLLOW_UP_FORM,
            context={
                "first_name": first_name,
                "applicant_name": applicant_name,
                "form_name": form_name,
                "form_url": form_url,
                "custom_message": custom_message,
                "custom_message_html": (
                    f"<p>{_html.escape(custom_message)}</p>" if custom_message else ""
                ),
                "custom_message_text": (
                    f"{custom_message}\n\n" if custom_message else ""
                ),
            },
            db=db,
            organization_id=organization_id,
            default_subject=DEFAULT_APPLICATION_FOLLOW_UP_FORM_SUBJECT,
            default_html=DEFAULT_APPLICATION_FOLLOW_UP_FORM_HTML,
            default_text=DEFAULT_APPLICATION_FOLLOW_UP_FORM_TEXT,
        )
        if rendered is None:
            return False
        subject, html_body, text_body = rendered

        success_count, _ = await self.send_email(
            to_emails=[to_email],
            subject=subject,
            html_body=html_body,
            text_body=text_body,
            db=db,
            template_type=EmailTemplateType.APPLICATION_FOLLOW_UP_FORM.value,
        )
        return success_count > 0

    async def send_shift_evaluation_preceptor_link_email(
        self,
        to_email: str,
        member_name: str,
        shift_date: str,
        unit_label: str,
        evaluation_url: str,
        expires_on: str,
        db: Optional[Any] = None,
        organization_id: Optional[str] = None,
    ) -> bool:
        """Send an outside preceptor the link to a member's shift evaluation."""
        from app.services.email_template_service import (
            DEFAULT_SHIFT_EVALUATION_PRECEPTOR_LINK_HTML,
            DEFAULT_SHIFT_EVALUATION_PRECEPTOR_LINK_SUBJECT,
            DEFAULT_SHIFT_EVALUATION_PRECEPTOR_LINK_TEXT,
        )

        rendered = await self._render_unless_switched_off(
            template_type=EmailTemplateType.SHIFT_EVALUATION_PRECEPTOR_LINK,
            context={
                "member_name": member_name,
                "shift_date": shift_date,
                "unit_label": unit_label,
                "evaluation_url": evaluation_url,
                "expires_on": expires_on,
            },
            db=db,
            organization_id=organization_id,
            default_subject=DEFAULT_SHIFT_EVALUATION_PRECEPTOR_LINK_SUBJECT,
            default_html=DEFAULT_SHIFT_EVALUATION_PRECEPTOR_LINK_HTML,
            default_text=DEFAULT_SHIFT_EVALUATION_PRECEPTOR_LINK_TEXT,
        )
        if rendered is None:
            return False
        subject, html_body, text_body = rendered

        success_count, _ = await self.send_email(
            to_emails=[to_email],
            subject=subject,
            html_body=html_body,
            text_body=text_body,
            db=db,
            template_type=EmailTemplateType.SHIFT_EVALUATION_PRECEPTOR_LINK.value,
        )
        return success_count > 0

    async def send_contact_changed_email(
        self,
        to_email: str,
        first_name: str,
        applicant_name: str,
        changed_details: str,
        db: Optional[Any] = None,
        organization_id: Optional[str] = None,
    ) -> bool:
        """Tell an applicant's previous address that their contact details
        changed. Names what changed, never the new values."""
        from app.services.email_template_service import (
            DEFAULT_APPLICATION_CONTACT_CHANGED_HTML,
            DEFAULT_APPLICATION_CONTACT_CHANGED_SUBJECT,
            DEFAULT_APPLICATION_CONTACT_CHANGED_TEXT,
        )

        rendered = await self._render_unless_switched_off(
            template_type=EmailTemplateType.APPLICATION_CONTACT_CHANGED,
            context={
                "first_name": first_name,
                "applicant_name": applicant_name,
                "changed_details": changed_details,
            },
            db=db,
            organization_id=organization_id,
            default_subject=DEFAULT_APPLICATION_CONTACT_CHANGED_SUBJECT,
            default_html=DEFAULT_APPLICATION_CONTACT_CHANGED_HTML,
            default_text=DEFAULT_APPLICATION_CONTACT_CHANGED_TEXT,
        )
        if rendered is None:
            return False
        subject, html_body, text_body = rendered

        success_count, _ = await self.send_email(
            to_emails=[to_email],
            subject=subject,
            html_body=html_body,
            text_body=text_body,
            db=db,
            template_type=EmailTemplateType.APPLICATION_CONTACT_CHANGED.value,
        )
        return success_count > 0

    async def send_follow_up_reminder_email(
        self,
        to_email: str,
        first_name: str,
        applicant_name: str,
        form_name: str,
        form_url: str,
        reminder_number: int,
        has_draft: bool,
        db: Optional[Any] = None,
        organization_id: Optional[str] = None,
    ) -> bool:
        """Remind an applicant that a follow-up form is still unsubmitted."""
        from app.services.email_template_service import (
            DEFAULT_APPLICATION_FOLLOW_UP_REMINDER_HTML,
            DEFAULT_APPLICATION_FOLLOW_UP_REMINDER_SUBJECT,
            DEFAULT_APPLICATION_FOLLOW_UP_REMINDER_TEXT,
        )

        draft_note = "The answers you have saved so far are still there."
        rendered = await self._render_unless_switched_off(
            template_type=EmailTemplateType.APPLICATION_FOLLOW_UP_REMINDER,
            context={
                "first_name": first_name,
                "applicant_name": applicant_name,
                "form_name": form_name,
                "form_url": form_url,
                "reminder_number": str(reminder_number),
                "draft_note_html": f"<p>{draft_note}</p>" if has_draft else "",
                "draft_note_text": f"{draft_note}\n\n" if has_draft else "",
            },
            db=db,
            organization_id=organization_id,
            default_subject=DEFAULT_APPLICATION_FOLLOW_UP_REMINDER_SUBJECT,
            default_html=DEFAULT_APPLICATION_FOLLOW_UP_REMINDER_HTML,
            default_text=DEFAULT_APPLICATION_FOLLOW_UP_REMINDER_TEXT,
        )
        if rendered is None:
            return False
        subject, html_body, text_body = rendered

        success_count, _ = await self.send_email(
            to_emails=[to_email],
            subject=subject,
            html_body=html_body,
            text_body=text_body,
            db=db,
            template_type=EmailTemplateType.APPLICATION_FOLLOW_UP_REMINDER.value,
        )
        return success_count > 0

    async def send_follow_up_submitted_email(
        self,
        to_email: str,
        recipient_name: str,
        applicant_name: str,
        form_name: str,
        stage_name: str,
        applicant_url: str,
        contact_changed: bool,
        db: Optional[Any] = None,
        organization_id: Optional[str] = None,
    ) -> bool:
        """Tell a membership coordinator an applicant submitted a follow-up
        form. A link only, never the answers."""
        from app.services.email_template_service import (
            DEFAULT_APPLICATION_FOLLOW_UP_SUBMITTED_HTML,
            DEFAULT_APPLICATION_FOLLOW_UP_SUBMITTED_SUBJECT,
            DEFAULT_APPLICATION_FOLLOW_UP_SUBMITTED_TEXT,
        )

        contact_note = (
            "The applicant changed their contact details. Check them on the "
            "applicant's page."
        )
        rendered = await self._render_unless_switched_off(
            template_type=EmailTemplateType.APPLICATION_FOLLOW_UP_SUBMITTED,
            context={
                "recipient_name": recipient_name,
                "applicant_name": applicant_name,
                "form_name": form_name,
                "stage_name": stage_name,
                "applicant_url": applicant_url,
                "contact_note_html": (
                    f"<p><strong>{contact_note}</strong></p>" if contact_changed else ""
                ),
                "contact_note_text": (f"{contact_note}\n\n" if contact_changed else ""),
            },
            db=db,
            organization_id=organization_id,
            default_subject=DEFAULT_APPLICATION_FOLLOW_UP_SUBMITTED_SUBJECT,
            default_html=DEFAULT_APPLICATION_FOLLOW_UP_SUBMITTED_HTML,
            default_text=DEFAULT_APPLICATION_FOLLOW_UP_SUBMITTED_TEXT,
        )
        if rendered is None:
            return False
        subject, html_body, text_body = rendered

        success_count, _ = await self.send_email(
            to_emails=[to_email],
            subject=subject,
            html_body=html_body,
            text_body=text_body,
            db=db,
            template_type=EmailTemplateType.APPLICATION_FOLLOW_UP_SUBMITTED.value,
        )
        return success_count > 0

    async def send_applicant_assigned_email(
        self,
        to_email: str,
        recipient_name: str,
        applicant_name: str,
        role_label: str,
        assigned_by_name: str,
        applicant_url: str,
        db: Optional[Any] = None,
        organization_id: Optional[str] = None,
    ) -> bool:
        """Tell a member they were assigned to an applicant."""
        from app.services.email_template_service import (
            DEFAULT_APPLICATION_ASSIGNED_HTML,
            DEFAULT_APPLICATION_ASSIGNED_SUBJECT,
            DEFAULT_APPLICATION_ASSIGNED_TEXT,
        )

        rendered = await self._render_unless_switched_off(
            template_type=EmailTemplateType.APPLICATION_ASSIGNED,
            context={
                "recipient_name": recipient_name,
                "applicant_name": applicant_name,
                "role_label": role_label,
                "assigned_by_name": assigned_by_name,
                "applicant_url": applicant_url,
            },
            db=db,
            organization_id=organization_id,
            default_subject=DEFAULT_APPLICATION_ASSIGNED_SUBJECT,
            default_html=DEFAULT_APPLICATION_ASSIGNED_HTML,
            default_text=DEFAULT_APPLICATION_ASSIGNED_TEXT,
        )
        if rendered is None:
            return False
        subject, html_body, text_body = rendered

        success_count, _ = await self.send_email(
            to_emails=[to_email],
            subject=subject,
            html_body=html_body,
            text_body=text_body,
            db=db,
            template_type=EmailTemplateType.APPLICATION_ASSIGNED.value,
        )
        return success_count > 0

    async def send_evaluation_notice(
        self,
        template_type: EmailTemplateType,
        to_email: str,
        context: Dict[str, Any],
        db: Optional[Any] = None,
        organization_id: Optional[str] = None,
    ) -> bool:
        """One of the performance-evaluation notices to one recipient.

        ``context`` is built by EvaluationNoticeService, which decides who is
        told and in what words; this only renders the department's template
        (or the built-in default) and sends it.
        """
        from app.services.email_templates_evaluations import DEFAULT_TEMPLATE_DEFS

        default = next(d for d in DEFAULT_TEMPLATE_DEFS if d["type"] == template_type)
        rendered = await self._render_unless_switched_off(
            template_type=template_type,
            context=context,
            db=db,
            organization_id=organization_id,
            default_subject=default["subject"],
            default_html=default["html"],
            default_text=default["text"],
        )
        if rendered is None:
            return False
        subject, html_body, text_body = rendered

        success_count, _ = await self.send_email(
            to_emails=[to_email],
            subject=subject,
            html_body=html_body,
            text_body=text_body,
            db=db,
            template_type=template_type.value,
        )
        return success_count > 0

    async def send_attendance_waiver_notice(
        self,
        template_type: EmailTemplateType,
        to_email: str,
        context: Dict[str, Any],
        db: Optional[Any] = None,
        organization_id: Optional[str] = None,
    ) -> bool:
        """One attendance-waiver notice, or one CC copy of it, to one address.

        ``context`` is built by ``AttendanceWaiverEmails``, which decides who
        is told, fills a copy without the buttons, and stamps each send. The
        template's default copies are not added here: the sender mails each
        copy separately, so an approver's buttons never reach a CC.
        """
        from app.services.email_templates_attendance_waivers import (
            DEFAULT_TEMPLATE_DEFS,
        )

        default = next(d for d in DEFAULT_TEMPLATE_DEFS if d["type"] == template_type)
        rendered = await self._render_unless_switched_off(
            template_type=template_type,
            context=context,
            db=db,
            organization_id=organization_id,
            default_subject=default["subject"],
            default_html=default["html"],
            default_text=default["text"],
        )
        if rendered is None:
            return False
        subject, html_body, text_body = rendered

        success_count, _ = await self.send_email(
            to_emails=[to_email],
            subject=subject,
            html_body=html_body,
            text_body=text_body,
            db=db,
            template_type=template_type.value,
            apply_template_copies=False,
        )
        return success_count > 0

    async def send_interview_requested_email(
        self,
        to_email: str,
        recipient_name: str,
        applicant_name: str,
        stage_name: str,
        interview_url: str,
        db: Optional[Any] = None,
        organization_id: Optional[str] = None,
    ) -> bool:
        """Ask an assigned interviewer to interview their applicant."""
        from app.services.email_template_service import (
            DEFAULT_APPLICATION_INTERVIEW_REQUESTED_HTML,
            DEFAULT_APPLICATION_INTERVIEW_REQUESTED_SUBJECT,
            DEFAULT_APPLICATION_INTERVIEW_REQUESTED_TEXT,
        )

        rendered = await self._render_unless_switched_off(
            template_type=EmailTemplateType.APPLICATION_INTERVIEW_REQUESTED,
            context={
                "recipient_name": recipient_name,
                "applicant_name": applicant_name,
                "stage_name": stage_name,
                "interview_url": interview_url,
            },
            db=db,
            organization_id=organization_id,
            default_subject=DEFAULT_APPLICATION_INTERVIEW_REQUESTED_SUBJECT,
            default_html=DEFAULT_APPLICATION_INTERVIEW_REQUESTED_HTML,
            default_text=DEFAULT_APPLICATION_INTERVIEW_REQUESTED_TEXT,
        )
        if rendered is None:
            return False
        subject, html_body, text_body = rendered

        success_count, _ = await self.send_email(
            to_emails=[to_email],
            subject=subject,
            html_body=html_body,
            text_body=text_body,
            db=db,
            template_type=EmailTemplateType.APPLICATION_INTERVIEW_REQUESTED.value,
        )
        return success_count > 0

    async def send_applicant_needs_attention_email(
        self,
        to_email: str,
        recipient_name: str,
        applicant_name: str,
        event_summary: str,
        applicant_url: str,
        db: Optional[Any] = None,
        organization_id: Optional[str] = None,
    ) -> bool:
        """Tell a case manager their applicant needs them."""
        from app.services.email_template_service import (
            DEFAULT_APPLICATION_NEEDS_ATTENTION_HTML,
            DEFAULT_APPLICATION_NEEDS_ATTENTION_SUBJECT,
            DEFAULT_APPLICATION_NEEDS_ATTENTION_TEXT,
        )

        rendered = await self._render_unless_switched_off(
            template_type=EmailTemplateType.APPLICATION_NEEDS_ATTENTION,
            context={
                "recipient_name": recipient_name,
                "applicant_name": applicant_name,
                "event_summary": event_summary,
                "applicant_url": applicant_url,
            },
            db=db,
            organization_id=organization_id,
            default_subject=DEFAULT_APPLICATION_NEEDS_ATTENTION_SUBJECT,
            default_html=DEFAULT_APPLICATION_NEEDS_ATTENTION_HTML,
            default_text=DEFAULT_APPLICATION_NEEDS_ATTENTION_TEXT,
        )
        if rendered is None:
            return False
        subject, html_body, text_body = rendered

        success_count, _ = await self.send_email(
            to_emails=[to_email],
            subject=subject,
            html_body=html_body,
            text_body=text_body,
            db=db,
            template_type=EmailTemplateType.APPLICATION_NEEDS_ATTENTION.value,
        )
        return success_count > 0

    async def send_inactivity_warning_email(
        self,
        to_email: str,
        coordinator_name: str,
        prospect_name: str,
        days_inactive: int,
        timeout_days: int,
        pipeline_stage: str,
        prospect_url: str,
        db: Optional[Any] = None,
        organization_id: Optional[str] = None,
    ) -> bool:
        """Tell a membership coordinator an application is going stale."""
        from app.services.email_template_service import (
            DEFAULT_INACTIVITY_WARNING_HTML,
            DEFAULT_INACTIVITY_WARNING_SUBJECT,
            DEFAULT_INACTIVITY_WARNING_TEXT,
        )

        rendered = await self._render_unless_switched_off(
            template_type=EmailTemplateType.INACTIVITY_WARNING,
            context={
                "coordinator_name": coordinator_name,
                "prospect_name": prospect_name,
                "days_inactive": str(days_inactive),
                "timeout_days": str(timeout_days),
                "pipeline_stage": pipeline_stage,
                "prospect_url": prospect_url,
            },
            db=db,
            organization_id=organization_id,
            default_subject=DEFAULT_INACTIVITY_WARNING_SUBJECT,
            default_html=DEFAULT_INACTIVITY_WARNING_HTML,
            default_text=DEFAULT_INACTIVITY_WARNING_TEXT,
        )
        if rendered is None:
            return False
        subject, html_body, text_body = rendered

        success_count, _ = await self.send_email(
            to_emails=[to_email],
            subject=subject,
            html_body=html_body,
            text_body=text_body,
            db=db,
            template_type=EmailTemplateType.INACTIVITY_WARNING.value,
        )
        return success_count > 0

    async def send_application_going_inactive_email(
        self,
        to_email: str,
        first_name: str,
        applicant_name: str,
        days_inactive: int,
        inactive_date: str,
        db: Optional[Any] = None,
        organization_id: Optional[str] = None,
    ) -> bool:
        """Warn an applicant their application is about to be marked inactive."""
        from app.services.email_template_service import (
            DEFAULT_APPLICATION_GOING_INACTIVE_HTML,
            DEFAULT_APPLICATION_GOING_INACTIVE_SUBJECT,
            DEFAULT_APPLICATION_GOING_INACTIVE_TEXT,
        )

        rendered = await self._render_unless_switched_off(
            template_type=EmailTemplateType.APPLICATION_GOING_INACTIVE,
            context={
                "first_name": first_name,
                "applicant_name": applicant_name,
                "days_inactive": str(days_inactive),
                "inactive_date": inactive_date,
            },
            db=db,
            organization_id=organization_id,
            default_subject=DEFAULT_APPLICATION_GOING_INACTIVE_SUBJECT,
            default_html=DEFAULT_APPLICATION_GOING_INACTIVE_HTML,
            default_text=DEFAULT_APPLICATION_GOING_INACTIVE_TEXT,
        )
        if rendered is None:
            return False
        subject, html_body, text_body = rendered

        success_count, _ = await self.send_email(
            to_emails=[to_email],
            subject=subject,
            html_body=html_body,
            text_body=text_body,
            db=db,
            template_type=EmailTemplateType.APPLICATION_GOING_INACTIVE.value,
        )
        return success_count > 0

    async def send_suggestion_submitted_email(
        self,
        to_email: str,
        recipient_name: str,
        box_name: str,
        suggestion_url: str,
        db: Optional[Any] = None,
        organization_id: Optional[str] = None,
    ) -> bool:
        """Tell one reviewer a suggestion box received a submission.

        One recipient per call so reviewers never see each other's addresses;
        ``sent_by`` is never passed because the submitter may be anonymous.
        """
        from app.services.email_template_service import (
            DEFAULT_SUGGESTION_SUBMITTED_HTML,
            DEFAULT_SUGGESTION_SUBMITTED_SUBJECT,
            DEFAULT_SUGGESTION_SUBMITTED_TEXT,
        )

        context = {
            "recipient_name": recipient_name,
            "box_name": box_name,
            "suggestion_url": suggestion_url,
        }

        rendered = await self._render_unless_switched_off(
            template_type=EmailTemplateType.SUGGESTION_SUBMITTED,
            context=context,
            db=db,
            organization_id=organization_id,
            default_subject=DEFAULT_SUGGESTION_SUBMITTED_SUBJECT,
            default_html=DEFAULT_SUGGESTION_SUBMITTED_HTML,
            default_text=DEFAULT_SUGGESTION_SUBMITTED_TEXT,
        )
        if rendered is None:
            return False
        subject, html_body, text_body = rendered

        success_count, _ = await self.send_email(
            to_emails=[to_email],
            subject=subject,
            html_body=html_body,
            text_body=text_body,
            db=db,
            template_type=EmailTemplateType.SUGGESTION_SUBMITTED.value,
        )

        return success_count > 0

    async def send_external_course_match_email(
        self,
        to_email: str,
        context: Dict[str, Any],
        db: Optional[Any] = None,
        organization_id: Optional[str] = None,
    ) -> bool:
        """Tell one training officer a provider sent courses that look like
        library courses. *context* carries the ``external_course_match``
        template variables, built by ``external_course_mapping``.
        """
        from app.services.email_template_service import (
            DEFAULT_EXTERNAL_COURSE_MATCH_HTML,
            DEFAULT_EXTERNAL_COURSE_MATCH_SUBJECT,
            DEFAULT_EXTERNAL_COURSE_MATCH_TEXT,
        )

        rendered = await self._render_unless_switched_off(
            template_type=EmailTemplateType.EXTERNAL_COURSE_MATCH,
            context=context,
            db=db,
            organization_id=organization_id,
            default_subject=DEFAULT_EXTERNAL_COURSE_MATCH_SUBJECT,
            default_html=DEFAULT_EXTERNAL_COURSE_MATCH_HTML,
            default_text=DEFAULT_EXTERNAL_COURSE_MATCH_TEXT,
        )
        if rendered is None:
            return False
        subject, html_body, text_body = rendered

        success_count, _ = await self.send_email(
            to_emails=[to_email],
            subject=subject,
            html_body=html_body,
            text_body=text_body,
            db=db,
            template_type=EmailTemplateType.EXTERNAL_COURSE_MATCH.value,
        )

        return success_count > 0

    async def send_leave_workflow_email(
        self,
        template_type: EmailTemplateType,
        to_email: str,
        context: Dict[str, Any],
        db: Optional[Any] = None,
        organization_id: Optional[str] = None,
    ) -> bool:
        """Send one of the leave reminder, digest or request emails.

        *template_type* is one of ``email_templates_leave_workflow.DEFAULTS``;
        *context* carries its variables and never a leave's reason or type.
        """
        from app.services.email_templates_leave_workflow import DEFAULTS

        if template_type.value not in DEFAULTS:
            raise ValueError(f"Not a leave workflow email: {template_type}")
        default_subject, default_html, default_text = DEFAULTS[template_type.value]

        rendered = await self._render_unless_switched_off(
            template_type=template_type,
            context=context,
            db=db,
            organization_id=organization_id,
            default_subject=default_subject,
            default_html=default_html,
            default_text=default_text,
        )
        if rendered is None:
            return False
        subject, html_body, text_body = rendered

        success_count, _ = await self.send_email(
            to_emails=[to_email],
            subject=subject,
            html_body=html_body,
            text_body=text_body,
            db=db,
            template_type=template_type.value,
        )

        return success_count > 0

    async def send_leave_of_absence_notice_email(
        self,
        to_email: str,
        context: Dict[str, Any],
        db: Optional[Any] = None,
        organization_id: Optional[str] = None,
    ) -> bool:
        """Tell one member an officer recorded, changed or removed their leave.

        *context* carries the template variables, built by
        ``leave_of_absence_notices``; it never holds the leave's reason.
        """
        from app.services.email_templates_leave import HTML, SUBJECT, TEXT

        rendered = await self._render_unless_switched_off(
            template_type=EmailTemplateType.LEAVE_OF_ABSENCE_NOTICE,
            context=context,
            db=db,
            organization_id=organization_id,
            default_subject=SUBJECT,
            default_html=HTML,
            default_text=TEXT,
        )
        if rendered is None:
            return False
        subject, html_body, text_body = rendered

        success_count, _ = await self.send_email(
            to_emails=[to_email],
            subject=subject,
            html_body=html_body,
            text_body=text_body,
            db=db,
            template_type=EmailTemplateType.LEAVE_OF_ABSENCE_NOTICE.value,
        )

        return success_count > 0

    async def send_training_record_notice_email(
        self,
        template_type: EmailTemplateType,
        to_email: str,
        context: Dict[str, Any],
        db: Optional[Any] = None,
        organization_id: Optional[str] = None,
    ) -> bool:
        """Tell one member an officer voided or edited a training record.

        *template_type* is ``TRAINING_RECORD_VOIDED`` or
        ``TRAINING_RECORD_CHANGED``; *context* carries its template variables,
        built by ``training_record_notices``.
        """
        from app.services.email_template_service import (
            DEFAULT_TRAINING_RECORD_CHANGED_HTML,
            DEFAULT_TRAINING_RECORD_CHANGED_SUBJECT,
            DEFAULT_TRAINING_RECORD_CHANGED_TEXT,
            DEFAULT_TRAINING_RECORD_VOIDED_HTML,
            DEFAULT_TRAINING_RECORD_VOIDED_SUBJECT,
            DEFAULT_TRAINING_RECORD_VOIDED_TEXT,
        )

        defaults = {
            EmailTemplateType.TRAINING_RECORD_VOIDED: (
                DEFAULT_TRAINING_RECORD_VOIDED_SUBJECT,
                DEFAULT_TRAINING_RECORD_VOIDED_HTML,
                DEFAULT_TRAINING_RECORD_VOIDED_TEXT,
            ),
            EmailTemplateType.TRAINING_RECORD_CHANGED: (
                DEFAULT_TRAINING_RECORD_CHANGED_SUBJECT,
                DEFAULT_TRAINING_RECORD_CHANGED_HTML,
                DEFAULT_TRAINING_RECORD_CHANGED_TEXT,
            ),
        }
        if template_type not in defaults:
            raise ValueError(f"Not a training record notice: {template_type}")
        default_subject, default_html, default_text = defaults[template_type]

        rendered = await self._render_unless_switched_off(
            template_type=template_type,
            context=context,
            db=db,
            organization_id=organization_id,
            default_subject=default_subject,
            default_html=default_html,
            default_text=default_text,
        )
        if rendered is None:
            return False
        subject, html_body, text_body = rendered

        success_count, _ = await self.send_email(
            to_emails=[to_email],
            subject=subject,
            html_body=html_body,
            text_body=text_body,
            db=db,
            template_type=template_type.value,
        )

        return success_count > 0

    async def send_equipment_request_update_email(
        self,
        to_email: str,
        context: Dict[str, Any],
        db: Optional[Any] = None,
        organization_id: Optional[str] = None,
    ) -> bool:
        """Tell one member their equipment request was approved, declined or
        issued. *context* carries the ``equipment_request_update`` template
        variables, built by ``equipment_request_notifications``.
        """
        from app.services.email_template_service import (
            DEFAULT_EQUIPMENT_REQUEST_UPDATE_HTML,
            DEFAULT_EQUIPMENT_REQUEST_UPDATE_SUBJECT,
            DEFAULT_EQUIPMENT_REQUEST_UPDATE_TEXT,
        )

        rendered = await self._render_unless_switched_off(
            template_type=EmailTemplateType.EQUIPMENT_REQUEST_UPDATE,
            context=context,
            db=db,
            organization_id=organization_id,
            default_subject=DEFAULT_EQUIPMENT_REQUEST_UPDATE_SUBJECT,
            default_html=DEFAULT_EQUIPMENT_REQUEST_UPDATE_HTML,
            default_text=DEFAULT_EQUIPMENT_REQUEST_UPDATE_TEXT,
        )
        if rendered is None:
            return False
        subject, html_body, text_body = rendered

        success_count, _ = await self.send_email(
            to_emails=[to_email],
            subject=subject,
            html_body=html_body,
            text_body=text_body,
            db=db,
            template_type=EmailTemplateType.EQUIPMENT_REQUEST_UPDATE.value,
        )

        return success_count > 0

    async def send_inventory_request_submitted_email(
        self,
        to_email: str,
        context: Dict[str, Any],
        db: Optional[Any] = None,
        organization_id: Optional[str] = None,
    ) -> bool:
        """Tell one stock owner a member asked for gear or is returning some.

        *context* carries the ``inventory_request_submitted`` template
        variables, built by ``inventory_request_notifications``.
        """
        from app.services.email_template_service import (
            DEFAULT_INVENTORY_REQUEST_SUBMITTED_HTML,
            DEFAULT_INVENTORY_REQUEST_SUBMITTED_SUBJECT,
            DEFAULT_INVENTORY_REQUEST_SUBMITTED_TEXT,
        )

        rendered = await self._render_unless_switched_off(
            template_type=EmailTemplateType.INVENTORY_REQUEST_SUBMITTED,
            context=context,
            db=db,
            organization_id=organization_id,
            default_subject=DEFAULT_INVENTORY_REQUEST_SUBMITTED_SUBJECT,
            default_html=DEFAULT_INVENTORY_REQUEST_SUBMITTED_HTML,
            default_text=DEFAULT_INVENTORY_REQUEST_SUBMITTED_TEXT,
        )
        if rendered is None:
            return False
        subject, html_body, text_body = rendered

        success_count, _ = await self.send_email(
            to_emails=[to_email],
            subject=subject,
            html_body=html_body,
            text_body=text_body,
            db=db,
            template_type=EmailTemplateType.INVENTORY_REQUEST_SUBMITTED.value,
        )

        return success_count > 0

    async def send_duplicate_application_email(
        self,
        to_email: str,
        applicant_name: str,
        organization_name: str,
        original_date: str,
        bcc_emails: Optional[List[str]] = None,
        db: Optional[Any] = None,
        organization_id: Optional[str] = None,
    ) -> bool:
        """Notify an applicant that a duplicate application was detected."""
        from app.services.email_template_service import (
            DEFAULT_DUPLICATE_APPLICATION_HTML,
            DEFAULT_DUPLICATE_APPLICATION_SUBJECT,
            DEFAULT_DUPLICATE_APPLICATION_TEXT,
        )

        context = {
            "applicant_name": applicant_name,
            "organization_name": organization_name,
            "original_date": original_date,
        }

        rendered = await self._render_unless_switched_off(
            template_type=EmailTemplateType.DUPLICATE_APPLICATION,
            context=context,
            db=db,
            organization_id=organization_id,
            default_subject=DEFAULT_DUPLICATE_APPLICATION_SUBJECT,
            default_html=DEFAULT_DUPLICATE_APPLICATION_HTML,
            default_text=DEFAULT_DUPLICATE_APPLICATION_TEXT,
        )
        if rendered is None:
            return False
        subject, html_body, text_body = rendered

        success_count, _ = await self.send_email(
            to_emails=[to_email],
            subject=subject,
            html_body=html_body,
            text_body=text_body,
            bcc_emails=bcc_emails,
            db=db,
            template_type="duplicate_application",
        )

        return success_count > 0
