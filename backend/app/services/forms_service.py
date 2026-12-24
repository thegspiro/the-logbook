"""
Forms Service

Business logic for custom forms including form definitions,
fields, submissions, public forms, integrations, and reporting.
"""

import html as html_lib
import math
import re
from collections import Counter
from datetime import date, datetime, time, timezone
from typing import (
    TYPE_CHECKING,
    Any,
    Awaitable,
    Callable,
    Dict,
    Iterable,
    List,
    Optional,
    Sequence,
    Set,
    Tuple,
)
from uuid import UUID

from fastapi import HTTPException
from loguru import logger
from sqlalchemy import delete, func, or_, select, update
from sqlalchemy.exc import IntegrityError, OperationalError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.config import settings
from app.core.security import email_fingerprints
from app.core.security_middleware import daily_cap_exceeded, daily_cap_reached
from app.core.utils import generate_uuid, safe_error_detail, sanitize_error_message
from app.models.document import Document
from app.models.forms import (
    FieldType,
    Form,
    FormCategory,
    FormField,
    FormIntegration,
    FormStatus,
    FormSubmission,
    IntegrationTarget,
    IntegrationType,
)
from app.models.user import ACTIVE_ACCOUNT_STATUSES, Organization, User
from app.services import form_files
from app.utils.contact_visibility import ContactPolicy
from app.utils.model_updates import apply_updates
from app.utils.org_timezone import (
    format_in_org_timezone,
    local_day_start_utc,
    org_today,
    resolve_scheduling_timezone,
    today_in,
)
from app.utils.pattern_check import PatternVerdict, check_patterns
from app.utils.sql_search import LIKE_ESCAPE_CHAR, like_pattern
from app.utils.submission_keys import hash_submission_key

if TYPE_CHECKING:
    from app.models.membership_pipeline import ProspectiveMember

_DEADLOCK_MYSQL_CODE = 1213

# Answers stored comma-joined, one entry per selected option.
_MULTI_VALUE_FIELD_TYPES = frozenset(
    {FieldType.CHECKBOX.value, FieldType.MULTISELECT.value}
)
# Rules that compare answers as numbers. They mean nothing against free text,
# so the builder only offers them under a numeric question.
NUMERIC_CONDITION_OPERATORS = frozenset({"at_least", "at_most"})


# A plain decimal, and nothing else: Python's float() and JavaScript's
# Number() disagree on "1_000", "0x10" and "1e3", and the browser twin in
# formVisibility.ts must reach the same answer as this one.
_PLAIN_NUMBER = re.compile(r"-?[0-9]+(\.[0-9]+)?")


# What the browser's own pickers send: a date input gives YYYY-MM-DD, the
# time picker HH:MM (a stored answer may carry seconds), and the date-and-time
# picker joins the two with a "T". No zone: the answer is the wall-clock time
# the submitter chose, and a zone would be a meaning the field does not keep.
_ANSWER_FORMATS: Dict[str, Tuple[re.Pattern[str], Callable[[str], Any]]] = {
    FieldType.DATE.value: (
        re.compile(r"[0-9]{4}-[0-9]{2}-[0-9]{2}"),
        date.fromisoformat,
    ),
    FieldType.TIME.value: (
        re.compile(r"[0-9]{2}:[0-9]{2}(:[0-9]{2})?"),
        time.fromisoformat,
    ),
    FieldType.DATETIME.value: (
        re.compile(r"[0-9]{4}-[0-9]{2}-[0-9]{2}[T ][0-9]{2}:[0-9]{2}(:[0-9]{2})?"),
        datetime.fromisoformat,
    ),
}


def is_well_formed_answer(field_type: str, text: str) -> bool:
    """Whether a date, time or date-and-time answer is a real one in the form
    the pickers send. The shape is checked first because ``fromisoformat``
    also takes forms the pickers never send (``20261205``, a zone); the parse
    then refuses a 30 February or a 25 o'clock. Other types are not judged."""
    rule = _ANSWER_FORMATS.get(field_type)
    if rule is None:
        return True
    shape, parse = rule
    if not shape.fullmatch(text):
        return False
    try:
        parse(text)
    except ValueError:
        return False
    return True


# Field types the public form view leaves out (a member search needs a
# signed-in session; see the field filter in api/public/forms.py, which must
# move with this set). A public submission cannot answer what it was never
# shown, so such a field is never demanded of one.
PUBLIC_HIDDEN_FIELD_TYPES = frozenset({FieldType.MEMBER_LOOKUP.value})


def is_public_hidden(field_type: Any) -> bool:
    return getattr(field_type, "value", field_type) in PUBLIC_HIDDEN_FIELD_TYPES


# Owner decision, 2026-12-07. The link leaves a Member Lookup out on purpose:
# shown there it would list the department's members to whoever holds the
# link. A *required* one therefore made a form a dead end on its link, since
# the question was never shown and the integration reading its answer got
# none. The question stays off the link, and the changes that would put a form
# with a required one there are refused. A form already in that state is left
# working (the public submit still excuses the question) and stays editable.
LINK_HIDES_REQUIRED_QUESTION_ERROR = (
    'The question "{label}" is a required Member Lookup, which the form\'s '
    "link does not show. Make it optional, or turn off Public Access and "
    "fill this form in from Preview & Submit."
)


PATTERN_UNCHECKED_ERROR = "We couldn't check this answer: {label}"

# Owner decision 2026-12-16 (FORM2-9). The integration assigns department
# property without an inventory permission, so at the least it must be known
# who asked for it.
EQUIPMENT_FORM_SIGN_IN_ERROR = (
    "A form that assigns equipment can only be submitted by signed-in members."
)


def assigns_equipment(form: Any) -> bool:
    """Whether a submission to *form* can assign inventory. A switched-off
    integration counts: turning it back on must not reopen the form."""
    kinds = [getattr(form, "integration_type", None)] + [
        i.integration_type for i in (getattr(form, "integrations", None) or [])
    ]
    return any(
        getattr(kind, "value", kind) == IntegrationType.EQUIPMENT_ASSIGNMENT.value
        for kind in kinds
    )


def needs_sign_in(form: Any) -> bool:
    """Whether only a signed-in member may submit *form* at its link. A form
    that takes one response each needs an identity to count by."""
    return (
        bool(form.require_authentication)
        or not form.allow_multiple_submissions
        or assigns_equipment(form)
    )


def is_on_its_link(status: Any, is_public: Any) -> bool:
    """Whether a form in this state is served at its public link."""
    return bool(is_public) and (
        getattr(status, "value", status) == FormStatus.PUBLISHED.value
    )


def link_hidden_required(required: Any, field_type: Any) -> bool:
    """Whether a question is required and one the link never shows."""
    return bool(required) and is_public_hidden(field_type)


CHOICE_FIELD_TYPES = frozenset(
    {
        FieldType.SELECT.value,
        FieldType.RADIO.value,
        FieldType.CHECKBOX.value,
        FieldType.MULTISELECT.value,
    }
)
# FORM2-6: such a question can never be answered, so nobody could submit the
# form it is on.
NO_CHOICES_ERROR = (
    'The question "{label}" is required but has no choices, so nobody could '
    "submit this form. Add its choices, or make it optional."
)


def lacks_choices(required: Any, field_type: Any, options: Any) -> bool:
    """Whether a question is required, asks for a choice and offers none.

    An option with a blank label or value is not a choice: the form cannot
    show it, or cannot store it as an answer.
    """
    if (
        not required
        or getattr(field_type, "value", field_type) not in CHOICE_FIELD_TYPES
    ):
        return False

    def part(option: Any, name: str) -> str:
        value = (
            option.get(name)
            if isinstance(option, dict)
            else getattr(option, name, None)
        )
        return str(value or "").strip()

    return not any(part(o, "label") and part(o, "value") for o in options or [])


NOTIFY_NEEDS_ADDRESS_ERROR = (
    "Add at least one email address to notify, or turn off emails for new "
    "submissions."
)


_ANSWER_SET_KEYS = (
    "form_submission_id",
    "form_id",
    "mapped_data",
    "answers_submitted_at",
)


def merge_form_answers(stored: Any, answers: Dict[str, Any]) -> Dict[str, Any]:
    """An applicant's stage record with *answers* added to it (FORM2-8).

    The newest set stays at the top level, where every reader looks, and each
    set it replaces moves to ``earlier_answers``, oldest first. Anyone who
    knows an applicant's email can submit the form again, so nothing sent
    earlier is ever overwritten. Running a submission again updates its own
    set in place and does not make an old one the newest.
    """
    record = dict(stored) if isinstance(stored, dict) else {}
    earlier = [dict(s) for s in record.get("earlier_answers") or []]
    current_id = record.get("form_submission_id")
    new_id = answers["form_submission_id"]
    for index, kept in enumerate(earlier):
        if kept.get("form_submission_id") == new_id:
            earlier[index] = dict(answers)
            return {**record, "earlier_answers": earlier}
    if current_id and current_id != new_id:
        earlier.append({k: record[k] for k in _ANSWER_SET_KEYS if k in record})
    merged = {**record, **answers}
    if earlier:
        merged["earlier_answers"] = earlier
    return merged


def as_plain_number(text: str) -> Optional[float]:
    return float(text) if _PLAIN_NUMBER.fullmatch(text) else None


def _is_deadlock(exc: OperationalError) -> bool:
    """Whether *exc* is InnoDB error 1213 (deadlock), not some other
    operational failure a blanket retry would otherwise silently mask.

    Same shape as ``push_service.py``'s helper of the same name; there is no
    shared utility for this, so it is duplicated rather than imported across
    services.
    """
    if exc.orig and hasattr(exc.orig, "args") and exc.orig.args:
        code = exc.orig.args[0]
        if isinstance(code, int):
            return code == _DEADLOCK_MYSQL_CODE
    return "deadlock" in str(exc).lower()


class FormsService:
    """Service for forms management"""

    # Maximum lengths for submitted field values
    MAX_TEXT_LENGTH = 5000
    MAX_TEXTAREA_LENGTH = 50000
    MAX_NAME_LENGTH = 255
    MAX_EMAIL_LENGTH = 254
    PUBLIC_DAILY_CAP_ERROR = "This form is not accepting further submissions today."

    # Refusal reasons for a public submission the pipeline is not taking. Kept
    # as constants because the coordinator reads them off the stored submission
    # and the tests assert on them.
    EVENT_REQUEST_CLOSED_ERROR = (
        "This department is not accepting public event requests. "
        "Turn on Events \u2192 Request pipeline \u2192 accept public requests, "
        "or unpublish this form."
    )
    EVENT_REQUEST_DAILY_CAP_ERROR = (
        "This department's daily ceiling for public event requests is spent. "
        "The submission was stored but no request was created."
    )

    # ------------------------------------------------------------------
    # Required target fields and label-based fallback maps per
    # integration type.  These are used for:
    #   1. Server-side validation when creating/updating integrations
    #   2. Fallback mapping when field_mappings are stale or empty
    # ------------------------------------------------------------------
    _REQUIRED_FIELDS: Dict[str, set] = {
        IntegrationType.EQUIPMENT_ASSIGNMENT: {"member_id", "item_id"},
        IntegrationType.EVENT_REGISTRATION: {"event_id"},
        IntegrationType.EVENT_REQUEST: {"contact_name", "contact_email"},
    }

    _EQUIPMENT_LABEL_MAP: Dict[str, str] = {
        "member": "member_id",
        "member id": "member_id",
        "assigned to": "member_id",
        "assignee": "member_id",
        "item": "item_id",
        "item id": "item_id",
        "equipment": "item_id",
        "equipment id": "item_id",
        "reason": "reason",
        "notes": "reason",
        "reason / notes": "reason",
    }

    _EVENT_REGISTRATION_LABEL_MAP: Dict[str, str] = {
        "event": "event_id",
        "event id": "event_id",
        "notes": "notes",
        "comments": "notes",
    }

    _EVENT_REQUEST_LABEL_MAP: Dict[str, str] = {
        "contact name": "contact_name",
        "name": "contact_name",
        "full name": "contact_name",
        "your name": "contact_name",
        "contact email": "contact_email",
        "email": "contact_email",
        "email address": "contact_email",
        "phone": "contact_phone",
        "phone number": "contact_phone",
        "contact phone": "contact_phone",
        "telephone": "contact_phone",
        "organization": "organization_name",
        "organization name": "organization_name",
        "org name": "organization_name",
        "company": "organization_name",
        "your organization": "organization_name",
        "outreach type": "outreach_type",
        "type": "outreach_type",
        "request type": "outreach_type",
        "type of event": "outreach_type",
        "description": "description",
        "event description": "description",
        "details": "description",
        "date flexibility": "date_flexibility",
        "preferred timeframe": "preferred_timeframe",
        "timeframe": "preferred_timeframe",
        "preferred date": "preferred_timeframe",
        "time of day": "preferred_time_of_day",
        "preferred time": "preferred_time_of_day",
        "preferred time of day": "preferred_time_of_day",
        "earliest date": "preferred_date_start",
        "latest date": "preferred_date_end",
        "audience size": "audience_size",
        "expected attendees": "audience_size",
        "number of attendees": "audience_size",
        "attendees": "audience_size",
        "expected audience size": "audience_size",
        "age group": "age_group",
        "age range": "age_group",
        "venue preference": "venue_preference",
        "venue": "venue_preference",
        "venue address": "venue_address",
        "location": "venue_address",
        "address": "venue_address",
        "special requests": "special_requests",
        "additional notes": "special_requests",
        "special needs": "special_requests",
    }

    _LABEL_MAPS: Dict[str, Dict[str, str]] = {
        IntegrationType.EQUIPMENT_ASSIGNMENT: _EQUIPMENT_LABEL_MAP,
        IntegrationType.EVENT_REGISTRATION: _EVENT_REGISTRATION_LABEL_MAP,
        IntegrationType.EVENT_REQUEST: _EVENT_REQUEST_LABEL_MAP,
    }

    # Field-type fallback (used when labels are ambiguous).
    _INTEGRATION_FIELD_TYPE_MAP: Dict[str, Dict[str, str]] = {
        IntegrationType.EVENT_REQUEST: {
            "email": "contact_email",
            "phone": "contact_phone",
        },
    }

    def __init__(self, db: AsyncSession):
        self.db = db
        # Side effects that must not outrun the commit — see
        # `_defer_until_committed`. Per-request, like the service itself.
        self._post_commit: List[Callable[[], Awaitable[Any]]] = []

    # ============================================
    # Sensitive Answers
    # ============================================

    SENSITIVE_UNSEAL_REFUSED_ERROR = (
        "This field already has answers stored as sensitive. It cannot be "
        "un-marked, because that would decrypt those answers into plain text."
    )

    SENSITIVE_PREFILL_REFUSED_ERROR = (
        "A field marked Sensitive cannot pre-fill from the applicant record: "
        "the applicant's answer would be written back onto that record, which "
        "everyone with pipeline access can read."
    )

    @staticmethod
    def _prefill_conflict(is_sensitive: Any, applicant_field: Any) -> bool:
        return bool(is_sensitive) and bool(applicant_field)

    @staticmethod
    def _option_values_error(
        field_type: Any,
        options: Any,
        stored_type: Any = None,
        stored_options: Any = None,
    ) -> Optional[str]:
        """Why a field's option values cannot be saved, or None.

        A checkbox or multi-select answer is stored comma-joined, so an option
        value holding a comma is read back as two answers, neither of them an
        option, and the next submission naming it is refused. Two options
        sharing a value cannot be told apart in an answer or a count.

        Checked on write only. A field already saved this way may be saved
        again as it is (*stored_type* / *stored_options*), so an admin can
        still edit its label; only a new comma or duplicate is refused.
        """

        def values(opts: Any) -> List[str]:
            return [
                str(o.get("value", "") if isinstance(o, dict) else o.value)
                for o in (opts or [])
            ]

        new = values(options)
        stored_counts = Counter(values(stored_options))
        for value, count in Counter(new).items():
            if count > 1 and stored_counts[value] < count:
                return (
                    f"Two options share the value '{value}'. Give each option "
                    "its own value."
                )
        if getattr(field_type, "value", field_type) in _MULTI_VALUE_FIELD_TYPES:
            stored_was_multi = (
                getattr(stored_type, "value", stored_type) in _MULTI_VALUE_FIELD_TYPES
            )
            for value in new:
                if "," in value and not (stored_was_multi and stored_counts[value]):
                    return (
                        f"The option value '{value}' contains a comma, which "
                        "this question uses to separate the options chosen. "
                        "Remove the comma from the value; the label may keep it."
                    )
        return None

    SENSITIVE_INTEGRATION_WARNING = (
        "Answers to the fields marked Sensitive ({labels}) are kept only on "
        "the encrypted submission. This form feeds another module, which "
        "receives none of them."
    )

    @staticmethod
    def _split_sensitive(
        data: Dict[str, Any], fields: Iterable[Any]
    ) -> Tuple[Dict[str, Any], Optional[Dict[str, Any]]]:
        """Separate sanitized answers into ``(plain, sensitive)``.

        ``sensitive`` is ``None`` when no answer belongs to a sensitive field,
        so a submission without any leaves ``sensitive_data`` NULL.
        """
        sensitive_ids = {str(f.id) for f in fields if getattr(f, "is_sensitive", False)}
        plain = {k: v for k, v in data.items() if k not in sensitive_ids}
        sensitive = {k: v for k, v in data.items() if k in sensitive_ids}
        return plain, (sensitive or None)

    async def sensitive_field_ids(self, form_id: UUID | str) -> Set[str]:
        """Ids of the fields on *form_id* currently marked sensitive."""
        result = await self.db.execute(
            select(FormField.id).where(
                FormField.form_id == str(form_id),
                FormField.is_sensitive.is_(True),
            )
        )
        return {str(fid) for fid in result.scalars().all()}

    NO_INTEGRATION_ERROR = (
        "This form has no active integration, so there is nothing to reprocess."
    )

    async def member_lookup_field_ids(self, form_id: UUID | str) -> Set[str]:
        """Ids of the form's Member Lookup fields, whose answers are member ids."""
        rows = await self.db.execute(
            select(FormField.id).where(
                FormField.form_id == str(form_id),
                FormField.field_type == FieldType.MEMBER_LOOKUP,
            )
        )
        return {str(field_id) for field_id in rows.scalars()}

    async def member_names(
        self, organization_id: UUID | str, member_ids: Iterable[str]
    ) -> Dict[str, str]:
        """Display names by member id, former members included.

        An id that belongs to nobody in the organization is left out.
        """
        ids = list(member_ids)
        if not ids:
            return {}
        rows = await self.db.execute(
            select(User).where(
                User.organization_id == str(organization_id), User.id.in_(ids)
            )
        )
        return {str(u.id): u.display_name or u.username for u in rows.scalars()}

    @staticmethod
    def partition_answers(
        submission: FormSubmission, sensitive_ids: Set[str]
    ) -> Tuple[Dict[str, Any], Dict[str, Any]]:
        """A submission's answers as ``(plain, sensitive)`` for a response.

        Judged by the fields' *current* flags as well as by where the answer
        is stored. Marking a field sensitive moves the answers already stored
        (``_seal_existing_answers``), but a submission committed by a request
        that had loaded the field before the flag was set still lands in
        ``data``; reading by the current flag keeps that answer out of a
        response for a viewer who may not see it.
        """
        data = submission.data if isinstance(submission.data, dict) else {}
        stored = (
            submission.sensitive_data
            if isinstance(submission.sensitive_data, dict)
            else {}
        )
        plain = {k: v for k, v in data.items() if k not in sensitive_ids}
        sensitive = {k: v for k, v in data.items() if k in sensitive_ids}
        sensitive.update(stored)
        return plain, sensitive

    async def _lock_form_submissions(self, form: Form) -> List[FormSubmission]:
        """Lock *form* and every submission to it, newest data included.

        The form row serializes concurrent flag changes on its fields; the
        submissions are read with ``FOR UPDATE`` so the read is current rather
        than the transaction's earlier snapshot (CLAUDE.md pitfall #27).
        """
        await self.db.execute(
            select(Form.id)
            .where(
                Form.id == str(form.id),
                Form.organization_id == str(form.organization_id),
            )
            .with_for_update()
        )
        result = await self.db.execute(
            select(FormSubmission)
            .where(
                FormSubmission.form_id == str(form.id),
                FormSubmission.organization_id == str(form.organization_id),
            )
            .with_for_update()
        )
        return list(result.scalars().all())

    async def _seal_existing_answers(self, form: Form, field_id: str) -> int:
        """Move *field_id*'s stored answers from ``data`` into the encrypted
        ``sensitive_data``. Returns how many submissions were changed.

        Copies an integration already made from an answer — an applicant record
        created from an interest form, the answers kept on its pipeline stage —
        are not reached from here and keep the value they were given.
        """
        moved = 0
        document_ids: List[str] = []
        for submission in await self._lock_form_submissions(form):
            data = submission.data if isinstance(submission.data, dict) else {}
            if field_id not in data:
                continue
            sealed = dict(submission.sensitive_data or {})
            sealed[field_id] = data[field_id]
            # New top-level objects: neither column tracks in-place mutation
            # (CLAUDE.md pitfall #12).
            submission.sensitive_data = sealed
            submission.data = {k: v for k, v in data.items() if k != field_id}
            if form_files.is_file_answer(data[field_id]):
                document_ids.append(str(data[field_id]["document_id"]))
            moved += 1
        await form_files.move_to_sensitive(
            self.db, str(form.organization_id), document_ids
        )
        return moved

    async def _has_sealed_answers(self, form: Form, field_id: str) -> bool:
        return any(
            isinstance(submission.sensitive_data, dict)
            and field_id in submission.sensitive_data
            for submission in await self._lock_form_submissions(form)
        )

    # ============================================
    # Input Sanitization & Validation
    # ============================================

    @staticmethod
    async def sanitize_submission(
        data: Dict[str, Any], fields: list
    ) -> Tuple[Dict[str, Any], Optional[str]]:
        """Sanitize and validate every submitted value.

        Returns (sanitized_data, error_message). The fields' own validation
        patterns are matched last and outside this process, because a crafted
        answer can make one run for hours (see ``pattern_check``).
        """
        sanitized, error = FormsService._sanitize_values(data, fields)
        if error:
            return {}, error
        patterned = [
            f
            for f in fields
            if f.validation_pattern
            # A file answer is a link to a document, not text to match.
            and isinstance(sanitized.get(str(f.id)), str)
            and sanitized[str(f.id)].strip()
        ]
        verdicts = await check_patterns(
            [
                # The whole answer as typed, as the browser's pattern
                # attribute checks it.
                (f.validation_pattern, sanitized[str(f.id)])
                for f in patterned
            ]
        )
        for field, verdict in zip(patterned, verdicts, strict=True):
            if verdict is PatternVerdict.NO_MATCH:
                return (
                    {},
                    f"Value for '{field.label}' does not match the required format",
                )
            if verdict is PatternVerdict.UNCHECKED:
                logger.warning(
                    "Refused an answer: form field {}'s validation pattern "
                    "could not be checked in time",
                    field.id,
                )
                return {}, PATTERN_UNCHECKED_ERROR.format(label=field.label)
            if verdict is PatternVerdict.BAD_PATTERN:
                # Field schemas now refuse such a pattern, so one here was
                # saved before that check. Skipped, but said: the field is
                # otherwise unvalidated without a trace.
                logger.warning(
                    "Skipping an invalid validation pattern on form field {}",
                    field.id,
                )
        return sanitized, None

    @staticmethod
    def _sanitize_values(
        data: Dict[str, Any], fields: list
    ) -> Tuple[Dict[str, Any], Optional[str]]:
        """Everything ``sanitize_submission`` checks except the patterns."""
        field_map = {str(f.id): f for f in fields}
        visible_ids = FormsService._visible_field_ids(fields, data)
        sanitized: Dict[str, Any] = {}

        for field_id, value in data.items():
            if field_id not in field_map:
                # Ignore values for unknown field IDs (don't store arbitrary keys)
                continue

            field = field_map[field_id]

            # An answer to a question the submitter could not see is stale: it
            # was typed before they changed the answer that shows it (EMT
            # experience left over after switching to Administrative), so it is
            # not stored. Visibility is judged against the raw submitted
            # values, the same inputs the renderer used to hide the field, and
            # follows the branch up: a follow-up to a hidden question is hidden.
            if field_id not in visible_ids:
                continue

            field_type = (
                field.field_type
                if isinstance(field.field_type, str)
                else field.field_type.value
            )
            if field_type in form_files.FILE_FIELD_TYPES:
                # Read, scanned and measured already (form_files.prepare). The
                # class is the proof: a client's own dict or text is refused.
                if isinstance(value, form_files.FileAnswer):
                    sanitized[field_id] = value
                elif FormsService._is_empty_value(value):
                    sanitized[field_id] = ""
                else:
                    return {}, f"'{field.label}' could not be read. Attach it again"
                continue

            # Coerce to string for sanitization
            if value is None:
                sanitized[field_id] = ""
                continue

            str_value = str(value)

            # Remove null bytes
            str_value = str_value.replace("\x00", "")
            # Stored as typed. Every screen, email and export that shows an
            # answer escapes it there; escaping here as well put O&#x27;Brien
            # on all of them.
            typed_length = len(str_value)
            typed_length_stripped = len(str_value.strip())

            # Enforce length limits by field type
            if field_type == FieldType.TEXTAREA.value:
                max_len = field.max_length or FormsService.MAX_TEXTAREA_LENGTH
            elif field_type == FieldType.EMAIL.value:
                max_len = FormsService.MAX_EMAIL_LENGTH
            else:
                max_len = field.max_length or FormsService.MAX_TEXT_LENGTH

            if typed_length > max_len:
                return (
                    {},
                    f"Value for '{field.label}' exceeds maximum length of {max_len} characters",
                )

            # Enforce min_length on any answer given, required or not, as the
            # browser does; an optional field may still be left empty.
            if (
                field.min_length
                and typed_length_stripped
                and typed_length_stripped < field.min_length
            ):
                return (
                    {},
                    f"Value for '{field.label}' must be at least {field.min_length} characters",
                )

            # Type-specific validation
            if field_type == FieldType.EMAIL.value and str_value.strip():
                email_pattern = r"^[a-zA-Z0-9.!#$%&\'*+/=?^_`{|}~-]+@[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)*$"
                if not re.match(email_pattern, str_value):
                    return {}, f"Invalid email format for '{field.label}'"
                # Check for header injection
                if "\n" in str_value or "\r" in str_value:
                    return {}, f"Invalid email format for '{field.label}'"

            if field_type == FieldType.PHONE.value and str_value.strip():
                digits_only = re.sub(r"[^\d+\-() ]", "", str_value)
                if digits_only != str_value:
                    return {}, f"Invalid phone number for '{field.label}'"

            if field_type == FieldType.NUMBER.value and str_value.strip():
                try:
                    num_val = float(str_value)
                    # float() accepts "nan" and "inf"; NaN then passes every
                    # bound, since any comparison with it is false.
                    if not math.isfinite(num_val):
                        raise ValueError("not a finite number")
                    if field.min_value is not None and num_val < field.min_value:
                        return (
                            {},
                            f"Value for '{field.label}' must be at least {field.min_value}",
                        )
                    if field.max_value is not None and num_val > field.max_value:
                        return (
                            {},
                            f"Value for '{field.label}' must be at most {field.max_value}",
                        )
                except ValueError:
                    return {}, f"Invalid number for '{field.label}'"

            # Stored as sent until now, so "next Tuesday" or 2026-02-30 was
            # kept and then shown as Invalid Date, or not at all.
            if str_value.strip() and not is_well_formed_answer(field_type, str_value):
                kind = "date and time" if field_type == "datetime" else field_type
                return {}, f"Invalid {kind} for '{field.label}'"

            if (
                field_type in (FieldType.SELECT.value, FieldType.RADIO.value)
                and str_value.strip()
            ):
                # Validate against allowed options
                if field.options:
                    allowed = {
                        opt.value if hasattr(opt, "value") else opt.get("value", "")
                        for opt in field.options
                    }
                    if str_value not in allowed:
                        return {}, f"Invalid option for '{field.label}'"

            if (
                field_type in (FieldType.CHECKBOX.value, FieldType.MULTISELECT.value)
                and str_value.strip()
            ):
                # Validate each comma-separated value against allowed options
                if field.options:
                    allowed = {
                        opt.value if hasattr(opt, "value") else opt.get("value", "")
                        for opt in field.options
                    }
                    for part in str_value.split(","):
                        if part and part not in allowed:
                            return {}, f"Invalid option for '{field.label}'"

            sanitized[field_id] = str_value

        return sanitized, None

    @staticmethod
    def _is_empty_value(value: Any) -> bool:
        """FORM-6: whether a submitted value counts as "not provided" for a
        required field. A present key holding an empty/whitespace-only string or
        an empty list/dict is treated as missing; ``0`` / ``False`` are
        legitimate answers for number / boolean fields and are NOT empty.
        """
        if value is None:
            return True
        if isinstance(value, str):
            return value.strip() == ""
        if isinstance(value, (list, tuple, dict)):
            return len(value) == 0
        return False

    @staticmethod
    def _answer_text(raw: Any) -> str:
        """A submitted answer as the text a visibility rule compares against.
        Checkbox and multi-select answers arrive comma-joined from the browser,
        or as a list from an API caller; both read the same."""
        if raw is None:
            return ""
        if isinstance(raw, (list, tuple)):
            return ",".join(str(v) for v in raw).strip()
        return str(raw).strip()

    @staticmethod
    def _condition_matches(
        field: Any, data: Dict[str, Any], parent_type: Optional[str] = None
    ) -> bool:
        """Whether ``field``'s own visibility rule passes for ``data``, without
        asking whether the question it branches from is itself shown.

        ``parent_type`` is the controlling field's type. For a checkbox or
        multi-select parent, "contains" matches a whole selected option rather
        than a substring, so picking "AEMT" does not satisfy "contains EMT".
        An unrecognised operator counts as passing so a bad rule fails closed —
        the field stays required rather than silently becoming optional.
        """
        condition_field_id = getattr(field, "condition_field_id", None)
        operator = getattr(field, "condition_operator", None)
        if not condition_field_id or not operator:
            return True

        parent_value = FormsService._answer_text(data.get(str(condition_field_id)))
        expected = getattr(field, "condition_value", None) or ""

        if operator == "equals":
            return parent_value == expected
        if operator == "not_equals":
            return parent_value != expected
        if operator == "contains":
            if not expected:
                return True
            needle = expected.lower()
            if parent_type in _MULTI_VALUE_FIELD_TYPES:
                return any(
                    part.strip().lower() == needle for part in parent_value.split(",")
                )
            return needle in parent_value.lower()
        if operator == "not_empty":
            return len(parent_value) > 0
        if operator == "is_empty":
            return len(parent_value) == 0
        if operator in NUMERIC_CONDITION_OPERATORS:
            threshold = as_plain_number(expected)
            if threshold is None:
                # A rule with no usable threshold fails closed, like an
                # unknown operator: shown, and still required.
                return True
            answer = as_plain_number(parent_value)
            # No answer, or not a number, never meets a threshold — the same
            # as "equals" against a blank answer.
            if answer is None:
                return False
            return (
                answer >= threshold if operator == "at_least" else answer <= threshold
            )
        return True

    @staticmethod
    def _is_field_visible(field: Any, data: Dict[str, Any]) -> bool:
        """Whether one field's own rule shows it for ``data``, judged in
        isolation — its parent's answer is taken at face value even if the
        parent is itself hidden.

        Submission does not use this: it uses ``_visible_field_ids``, which
        follows a branch through every level. This single-rule form is kept
        for ``scripts/clear_hidden_form_answers.py``, whose decisions about
        what to delete from stored submissions must not move under it.
        """
        return FormsService._condition_matches(field, data)

    @staticmethod
    def _visible_field_ids(fields: Iterable[Any], data: Dict[str, Any]) -> Set[str]:
        """The ids of every field shown to a submitter of ``data``.

        A hidden field is never shown, so enforcing its ``required`` flag would
        reject a form nobody can complete ("previous EMT experience" required
        of an applicant who chose an administrative membership). A field is
        shown only when its own rule passes **and** the field it branches from
        is shown: an answer left in a question the submitter has since hidden
        belongs to a branch they backed out of, and must not keep that branch's
        required follow-ups demanding answers.

        This must stay identical to ``getVisibleFieldIds`` in
        ``frontend/src/utils/formVisibility.ts``, which both form renderers
        use: if the two disagree the browser accepts a form the server
        rejects, or the reverse. A rule naming a field that is no longer on the
        form is judged against an empty answer; a cycle is broken by not
        looking past the field already being resolved.
        """
        field_list = list(fields)
        by_id = {str(f.id): f for f in field_list}

        def field_type_of(f: Any) -> Optional[str]:
            ft = getattr(f, "field_type", None)
            return ft if isinstance(ft, str) or ft is None else str(ft.value)

        def is_shown(f: Any, resolving: frozenset) -> bool:
            parent_id = getattr(f, "condition_field_id", None)
            if not parent_id or not getattr(f, "condition_operator", None):
                return True
            parent = by_id.get(str(parent_id))
            if parent is not None and str(parent.id) not in resolving:
                if not is_shown(parent, resolving | {str(f.id)}):
                    return False
            parent_type = field_type_of(parent) if parent is not None else None
            return FormsService._condition_matches(f, data, parent_type)

        return {str(f.id) for f in field_list if is_shown(f, frozenset({str(f.id)}))}

    @staticmethod
    def _condition_error(
        field_id: Optional[str],
        condition_field_id: Optional[str],
        fields: Iterable[Any],
        condition_operator: Optional[str] = None,
        numeric_types: Iterable[str] = (FieldType.NUMBER.value,),
    ) -> Optional[str]:
        """Why a field may not branch from ``condition_field_id``, or None.

        The controlling question must be another field on the same form (a
        client-supplied id from elsewhere would be a dangling, cross-form
        reference), may not be a section header (it has no answer), and may
        not be the field itself or anything that already branches from it —
        that is a cycle no submitter can enter.
        """
        if not condition_field_id:
            return None
        field_list = list(fields)
        by_id = {str(f.id): f for f in field_list}
        parent = by_id.get(str(condition_field_id))
        if parent is None:
            return "The question this field depends on is not on this form"
        parent_type = getattr(parent, "field_type", None)
        parent_type = getattr(parent_type, "value", parent_type)
        if parent_type == FieldType.SECTION_HEADER.value:
            return "A field cannot depend on a section header"
        if (
            condition_operator in NUMERIC_CONDITION_OPERATORS
            and parent_type not in set(numeric_types)
        ):
            return "'At least' and 'at most' only apply to a number question"
        if field_id is None:
            return None
        cursor: Optional[str] = str(condition_field_id)
        seen: Set[str] = set()
        while cursor and cursor not in seen:
            if cursor == str(field_id):
                return (
                    "A field cannot depend on itself or on a question that "
                    "depends on it"
                )
            seen.add(cursor)
            nxt = by_id.get(cursor)
            cursor = (
                str(nxt.condition_field_id)
                if nxt is not None and getattr(nxt, "condition_field_id", None)
                else None
            )
        return None

    @staticmethod
    def _dependents_error(
        field: FormField, new_type: str, fields: Iterable[Any]
    ) -> Optional[str]:
        """Why *field* may not become *new_type* while others branch from it.

        ``_condition_error`` refuses such a rule when it is written. Changing
        the controlling question afterwards produces the same rule, and the
        questions under it would then never be shown.
        """
        dependents = [f for f in fields if f.condition_field_id == str(field.id)]
        if new_type != FieldType.SECTION_HEADER.value:
            if new_type == FieldType.NUMBER.value:
                return None
            dependents = [
                f
                for f in dependents
                if f.condition_operator in NUMERIC_CONDITION_OPERATORS
            ]
        if not dependents:
            return None
        names = ", ".join(f'"{f.label}"' for f in dependents)
        return (
            f"This question decides when {names} is shown, and it could not do "
            "that as the new type. Change or remove that condition first."
        )

    @staticmethod
    def _sanitize_submitter_info(
        name: Optional[str], email: Optional[str]
    ) -> Tuple[Optional[str], Optional[str], Optional[str]]:
        """
        Sanitize submitter name and email.
        Returns (sanitized_name, sanitized_email, error).
        """
        clean_name = None
        clean_email = None

        if name:
            # Trimmed to the column, with control characters dropped, and
            # otherwise as typed: it is escaped wherever it is shown.
            clean_name = re.sub(r"[\x00-\x1f\x7f]", "", name).strip()[:255]

        if email:
            raw_email = email.strip()[:254]
            # Basic format check
            if raw_email:
                email_pattern = r"^[a-zA-Z0-9.!#$%&\'*+/=?^_`{|}~-]+@[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)*$"
                if not re.match(email_pattern, raw_email):
                    return None, None, "Invalid submitter email format"
                if "\n" in raw_email or "\r" in raw_email:
                    return None, None, "Invalid submitter email format"
                clean_email = raw_email.lower()

        return clean_name, clean_email, None

    # ============================================
    # Form Management
    # ============================================

    # Maps IntegrationType → IntegrationTarget so the caller only needs
    # to specify the integration_type (e.g. "membership_interest") and the
    # correct target_module is derived automatically.
    _INTEGRATION_TYPE_TO_TARGET: Dict[str, str] = {
        IntegrationType.MEMBERSHIP_INTEREST: IntegrationTarget.MEMBERSHIP,
        IntegrationType.EQUIPMENT_ASSIGNMENT: IntegrationTarget.INVENTORY,
        IntegrationType.EVENT_REGISTRATION: IntegrationTarget.EVENTS,
        IntegrationType.EVENT_REQUEST: IntegrationTarget.EVENTS,
    }

    async def create_form(
        self,
        organization_id: UUID | str,
        form_data: Dict[str, Any],
        created_by: UUID | str,
    ) -> Tuple[Optional[Form], Optional[str]]:
        """Create a new form with optional fields.

        When *integration_type* is included in *form_data* the method
        will auto-create a ``FormIntegration`` with label-based
        field-mappings so the form is immediately usable by the target
        module (pipeline, inventory, events, etc.).
        """
        from loguru import logger

        try:
            if form_data.get("notify_on_submission") and not form_data.get(
                "notification_emails"
            ):
                return None, NOTIFY_NEEDS_ADDRESS_ERROR

            fields_data = form_data.pop("fields", None) or []
            integration_type_str = form_data.pop("integration_type", None)
            # Persist the lightweight ownership marker in addition to the
            # detailed integration row created below. This keeps module forms
            # discoverable even when no fields can be mapped automatically.
            if integration_type_str:
                form_data["integration_type"] = integration_type_str
            if integration_type_str == IntegrationType.EQUIPMENT_ASSIGNMENT.value:
                form_data["require_authentication"] = True

            # A field created alongside its form has no sibling whose id the
            # client could know yet, so any condition_field_id here names a
            # field on some other form — possibly another organization's.
            # add_field/update_field already refuse that; refuse it here too
            # rather than persist a cross-form reference (XC-1).
            for field_data in fields_data:
                if isinstance(field_data, dict):
                    condition_error = self._condition_error(
                        None, field_data.get("condition_field_id"), []
                    )
                    if condition_error:
                        return None, condition_error
                    if self._prefill_conflict(
                        field_data.get("is_sensitive"),
                        field_data.get("applicant_field"),
                    ):
                        return None, self.SENSITIVE_PREFILL_REFUSED_ERROR
                    options_error = self._option_values_error(
                        field_data.get("field_type"), field_data.get("options")
                    )
                    if options_error:
                        return None, options_error

            form = Form(
                organization_id=organization_id, created_by=created_by, **form_data
            )
            self.db.add(form)
            await self.db.flush()  # Get form.id before adding fields

            # Add fields if provided
            created_fields: List[FormField] = []
            for i, field_data in enumerate(fields_data):
                if isinstance(field_data, dict):
                    field_data["sort_order"] = field_data.get("sort_order", i)
                    field = FormField(form_id=form.id, **field_data)
                    self.db.add(field)
                    created_fields.append(field)

            # Flush so we have field IDs for the integration mapping.
            if created_fields:
                await self.db.flush()

            # Auto-create integration when a type hint is provided.
            if integration_type_str and created_fields:
                self._auto_create_integration(
                    form, created_fields, integration_type_str, organization_id, logger
                )

            await self.db.commit()
            await self.db.refresh(form)

            # Reload with fields and integrations
            result = await self.db.execute(
                select(Form)
                .where(Form.id == form.id)
                .options(selectinload(Form.fields), selectinload(Form.integrations))
            )
            return result.scalar_one(), None
        except Exception as e:
            await self.db.rollback()
            return None, safe_error_detail(e)

    def _auto_create_integration(
        self,
        form: Form,
        fields: List[FormField],
        integration_type_str: str,
        organization_id: UUID | str,
        logger: Any,
    ) -> None:
        """Build field-mappings from labels and create a FormIntegration.

        Called during ``create_form`` when the caller supplies an
        ``integration_type`` (e.g. from a starter template).  Uses the
        same label maps defined on this class for consistency with the
        submission-time fallback logic.
        """
        from app.models.user import generate_uuid

        try:
            integration_type = IntegrationType(integration_type_str)
        except ValueError:
            logger.warning(
                f"Unknown integration_type '{integration_type_str}' — "
                "skipping auto-integration."
            )
            return

        target_module = self._INTEGRATION_TYPE_TO_TARGET.get(integration_type)
        if not target_module:
            return

        # Use the membership pipeline service label map for membership,
        # otherwise use FormsService label maps.
        if integration_type == IntegrationType.MEMBERSHIP_INTEREST:
            from app.services.membership_pipeline_service import (
                MembershipPipelineService,
            )

            label_map = MembershipPipelineService._LABEL_MAP
            ft_map = MembershipPipelineService._FIELD_TYPE_MAP
        else:
            label_map = self._LABEL_MAPS.get(integration_type, {})
            ft_map = self._INTEGRATION_FIELD_TYPE_MAP.get(integration_type, {})

        field_mappings: Dict[str, str] = {}
        used_targets: set = set()

        # Pass 1: match by label.
        for field in fields:
            normalised = field.label.strip().lower()
            target = label_map.get(normalised)
            if target and target not in used_targets:
                field_mappings[str(field.id)] = target
                used_targets.add(target)

        # Pass 2: match by field_type for any remaining targets.
        for field in fields:
            if str(field.id) in field_mappings:
                continue
            ft = getattr(field.field_type, "value", field.field_type)
            target = ft_map.get(ft)
            if target and target not in used_targets:
                field_mappings[str(field.id)] = target
                used_targets.add(target)

        if not field_mappings:
            logger.warning(
                f"Could not auto-map any fields for integration "
                f"{integration_type_str} on form {form.id}"
            )
            return

        integration = FormIntegration(
            id=generate_uuid(),
            form_id=form.id,
            organization_id=str(organization_id),
            target_module=target_module,
            integration_type=integration_type,
            field_mappings=field_mappings,
            is_active=True,
        )
        self.db.add(integration)

        logger.info(
            f"Auto-created {integration_type_str} integration for form "
            f"{form.id} with {len(field_mappings)} field mapping(s)"
        )

    async def get_forms(
        self,
        organization_id: UUID | str,
        status: Optional[FormStatus] = None,
        category: Optional[FormCategory] = None,
        search: Optional[str] = None,
        is_template: Optional[bool] = None,
        integration_type: Optional[IntegrationType] = None,
        skip: int = 0,
        limit: int = 100,
    ) -> Tuple[List[Form], int]:
        """Get forms with filtering and pagination"""
        query = (
            select(Form)
            .where(Form.organization_id == str(organization_id))
            .options(selectinload(Form.fields))
        )

        if status:
            query = query.where(Form.status == status)

        if category:
            query = query.where(Form.category == category)

        if is_template is not None:
            query = query.where(Form.is_template == is_template)

        if integration_type:
            # Newer forms carry the integration type directly, while forms
            # created by older module generators only have a related
            # FormIntegration row. Include both representations so module
            # settings pages do not lose track of legacy forms.
            query = query.where(
                or_(
                    Form.integration_type == integration_type,
                    Form.integrations.any(
                        FormIntegration.integration_type == integration_type
                    ),
                )
            )

        if search:
            search_term = like_pattern(search)
            query = query.where(
                or_(
                    Form.name.ilike(search_term, escape=LIKE_ESCAPE_CHAR),
                    Form.description.ilike(search_term, escape=LIKE_ESCAPE_CHAR),
                )
            )

        # Get total count
        count_query = select(func.count()).select_from(query.subquery())
        total_result = await self.db.execute(count_query)
        total = total_result.scalar() or 0

        # Get paginated results
        query = (
            query.order_by(Form.updated_at.desc(), Form.id.desc())
            .offset(skip)
            .limit(limit)
        )
        result = await self.db.execute(query)
        forms = list(result.scalars().all())

        return forms, total

    async def get_submission_counts(
        self, form_ids: Sequence[UUID | str], organization_id: UUID | str
    ) -> Dict[str, int]:
        """Count submissions for several forms in one query.

        One grouped count rather than a count per form: the forms list renders
        every form on the page, so a per-form query is an N+1 on a route that
        already loads each form's fields.

        Forms with no submissions are absent from the GROUP BY result; callers
        should default them to zero rather than treating the gap as unknown.
        """
        if not form_ids:
            return {}
        result = await self.db.execute(
            select(FormSubmission.form_id, func.count(FormSubmission.id))
            .where(FormSubmission.organization_id == str(organization_id))
            .where(FormSubmission.form_id.in_([str(fid) for fid in form_ids]))
            .group_by(FormSubmission.form_id)
        )
        return {str(form_id): count for form_id, count in result.all()}

    async def get_form_by_id(
        self, form_id: UUID, organization_id: UUID | str
    ) -> Optional[Form]:
        """Get form by ID with fields and integrations"""
        result = await self.db.execute(
            select(Form)
            .where(Form.id == str(form_id))
            .where(Form.organization_id == str(organization_id))
            .options(selectinload(Form.fields), selectinload(Form.integrations))
        )
        form: Optional[Form] = result.scalar_one_or_none()
        return form

    async def get_form_by_slug(self, slug: str) -> Optional[Form]:
        """Get a published public form by its slug"""
        result = await self.db.execute(
            select(Form)
            .where(Form.public_slug == slug)
            .where(Form.is_public.is_(True))
            .where(Form.status == FormStatus.PUBLISHED)
            .options(selectinload(Form.fields), selectinload(Form.integrations))
        )
        form: Optional[Form] = result.scalar_one_or_none()
        return form

    async def update_form(
        self, form_id: UUID, organization_id: UUID | str, update_data: Dict[str, Any]
    ) -> Tuple[Optional[Form], Optional[str]]:
        """Update a form"""
        try:
            form = await self.get_form_by_id(form_id, organization_id)
            if not form:
                return None, "Form not found"

            # Refused only on the change that puts the form on its link, so a
            # form already there with such a question can still be edited.
            if is_on_its_link(
                update_data.get("status", form.status),
                update_data.get("is_public", form.is_public),
            ) and not is_on_its_link(form.status, form.is_public):
                hidden = next(
                    (
                        f
                        for f in form.fields
                        if link_hidden_required(f.required, f.field_type)
                    ),
                    None,
                )
                if hidden is not None:
                    return None, LINK_HIDES_REQUIRED_QUESTION_ERROR.format(
                        label=hidden.label
                    )

            if (
                assigns_equipment(form)
                or update_data.get("integration_type")
                == IntegrationType.EQUIPMENT_ASSIGNMENT.value
            ):
                if update_data.get("require_authentication") is False:
                    return None, EQUIPMENT_FORM_SIGN_IN_ERROR
                update_data["require_authentication"] = True

            if (
                update_data.get("status") == FormStatus.ARCHIVED.value
                and form.status != FormStatus.ARCHIVED
            ):
                # An archived form takes no submissions, so the stage that
                # sends applicants to it would stop working.
                step_names = await self._pipeline_steps_using(form_id)
                if step_names:
                    return None, self._used_by_pipeline_error("archived", step_names)

            if update_data.get("notify_on_submission", form.notify_on_submission) and (
                not update_data.get("notification_emails", form.notification_emails)
            ):
                # Refused only when this change is about the emails, so a form
                # stored that way can still be edited.
                if {"notify_on_submission", "notification_emails"} & set(update_data):
                    return None, NOTIFY_NEEDS_ADDRESS_ERROR

            # Handle status changes
            if "status" in update_data:
                new_status = update_data["status"]
                if (
                    new_status == FormStatus.PUBLISHED.value
                    and form.status != FormStatus.PUBLISHED
                ):
                    unanswerable = next(
                        (
                            f
                            for f in form.fields
                            if lacks_choices(f.required, f.field_type, f.options)
                        ),
                        None,
                    )
                    if unanswerable is not None:
                        return None, NO_CHOICES_ERROR.format(label=unanswerable.label)
                    update_data["published_at"] = datetime.now(timezone.utc)

            apply_updates(
                form, update_data, skip={"id", "organization_id", "created_by"}
            )

            await self.db.commit()
            await self.db.refresh(form)
            return form, None
        except Exception as e:
            await self.db.rollback()
            return None, safe_error_detail(e)

    async def _pipeline_steps_using(self, form_id: UUID | str) -> List[str]:
        """Names of the membership pipeline stages that use this form.

        A Follow-up Form stage names its form under ``follow_up_form_id``;
        missing it left every emailed link pointing at a deleted form.
        """
        from app.models.membership_pipeline import MembershipPipelineStep

        config = MembershipPipelineStep.config
        rows = await self.db.execute(
            select(MembershipPipelineStep.id, MembershipPipelineStep.name).where(
                or_(
                    func.json_unquote(func.json_extract(config, "$.form_id"))
                    == str(form_id),
                    func.json_unquote(func.json_extract(config, "$.follow_up_form_id"))
                    == str(form_id),
                )
            )
        )
        return [str(step.name or step.id) for step in rows.all()]

    @staticmethod
    def _used_by_pipeline_error(action: str, step_names: List[str]) -> str:
        return (
            f"This form cannot be {action} because it is used by "
            f"pipeline step(s): {', '.join(step_names)}. Remove the form "
            f"reference from those steps first."
        )

    async def delete_form(
        self, form_id: UUID, organization_id: UUID | str
    ) -> Tuple[Optional[str], Optional[str]]:
        """Delete a form, or archive it when members have already submitted it.

        A form with submissions is archived rather than deleted: the cascade
        would otherwise take every submission with it, and those are the
        department's record of what members filed. Only a form nobody has
        submitted is hard-deleted (with its fields).

        Blocks both if the form is actively referenced by a membership
        pipeline step — removing it would silently break the pipeline.

        Returns ``("deleted" | "archived", None)`` on success and
        ``(None, error_message)`` otherwise.
        """
        try:
            form = await self.get_form_by_id(form_id, organization_id)
            if not form:
                return None, "Form not found"

            step_names = await self._pipeline_steps_using(form_id)
            if step_names:
                return None, self._used_by_pipeline_error("deleted", step_names)

            submission_count = await self.db.scalar(
                select(func.count(FormSubmission.id)).where(
                    FormSubmission.form_id == str(form.id),
                    FormSubmission.organization_id == str(organization_id),
                )
            )
            if submission_count:
                form.status = FormStatus.ARCHIVED
                await self.db.commit()
                return "archived", None

            await self.db.delete(form)
            await self.db.commit()
            return "deleted", None
        except Exception as e:
            await self.db.rollback()
            return None, safe_error_detail(e)

    async def publish_form(
        self, form_id: UUID, organization_id: UUID | str
    ) -> Tuple[Optional[Form], Optional[str]]:
        """Publish a form (make it available for submissions)"""
        return await self.update_form(form_id, organization_id, {"status": "published"})

    PUBLIC_INTAKE_OFF_WARNING = (
        "This form files event requests from the public, but public event "
        "requests are turned off in Events settings (Request pipeline > Accept "
        "public requests). It will accept submissions and file no requests "
        "until that is turned on."
    )

    async def get_publish_warnings(
        self, form_id: UUID, organization_id: UUID | str
    ) -> Optional[List[Dict[str, str]]]:
        """What publishing this form will not do, for the publish confirmation.

        ``None`` when the form is not in the organization. Two warnings:

        - Sensitive fields on a form that feeds an integration: integrations
          read the plain ``data`` only, so those answers reach no other module
          — an interest form whose name or email field is marked sensitive
          creates no applicant.
        - Public intake: a public form that files event requests stores each
          submission but files no request while
          ``events.request_pipeline.accept_public_requests`` is off — the same
          condition ``_process_event_request`` refuses on, read from the same
          settings, so the warning and the refusal cannot drift apart.
        """
        form = await self.get_form_by_id(form_id, organization_id)
        if form is None:
            return None
        warnings: List[Dict[str, str]] = []
        sensitive_labels = [f.label for f in form.fields if f.is_sensitive]
        if sensitive_labels and self._has_integration(form):
            warnings.append(
                {
                    "code": "sensitive_not_integrated",
                    "message": self.SENSITIVE_INTEGRATION_WARNING.format(
                        labels=", ".join(sensitive_labels)
                    ),
                }
            )
        if not form.is_public or not self._files_event_requests(form):
            return warnings
        from app.services.event_request_service import get_pipeline_settings

        org = await self.db.scalar(
            select(Organization).where(Organization.id == str(organization_id))
        )
        if get_pipeline_settings(org).get("accept_public_requests", False):
            return warnings
        warnings.append(
            {"code": "public_intake_off", "message": self.PUBLIC_INTAKE_OFF_WARNING}
        )
        return warnings

    @staticmethod
    def _has_integration(form: Form) -> bool:
        """Whether a submission to *form* is handed to any integration."""
        return bool(getattr(form, "integration_type", None)) or any(
            i.is_active for i in (form.integrations or [])
        )

    @staticmethod
    def _files_event_requests(form: Form) -> bool:
        """Whether a submission to *form* runs the event-request integration.

        Mirrors ``_run_integrations``: the form-level marker runs unless every
        same-type row was deactivated, and an active legacy row runs on its own.
        """

        def _type(integration: FormIntegration) -> str:
            it = integration.integration_type
            return str(getattr(it, "value", it))

        rows = [
            i
            for i in (form.integrations or [])
            if _type(i) == IntegrationType.EVENT_REQUEST
        ]
        marker = getattr(form, "integration_type", None)
        if getattr(marker, "value", marker) == IntegrationType.EVENT_REQUEST:
            return not rows or any(i.is_active for i in rows)
        return any(i.is_active for i in rows)

    async def archive_form(
        self, form_id: UUID, organization_id: UUID | str
    ) -> Tuple[Optional[Form], Optional[str]]:
        """Archive a form"""
        return await self.update_form(form_id, organization_id, {"status": "archived"})

    # ============================================
    # Field Management
    # ============================================

    async def _refresh_integration_mappings(self, form: Form) -> None:
        """Re-map field_mappings on every active integration for *form*.

        Called after field add / rename / delete so that integrations
        stay in sync with the current set of form fields.  Uses the
        same label-based mapping logic as ``_auto_create_integration``
        and the submission-time fallback.
        """
        from loguru import logger

        from app.services.membership_pipeline_service import MembershipPipelineService

        if not form.integrations:
            return

        # Reload fields to get the latest set (including any just-added
        # field or excluding any just-deleted field).
        fields_result = await self.db.execute(
            select(FormField).where(FormField.form_id == str(form.id))
        )
        fields = list(fields_result.scalars().all())
        if not fields:
            return

        for integration in form.integrations:
            if not integration.is_active:
                continue

            int_type = getattr(
                integration.integration_type, "value", integration.integration_type
            )

            # Pick the right label + field-type maps.
            if int_type == IntegrationType.MEMBERSHIP_INTEREST:
                label_map = MembershipPipelineService._LABEL_MAP
                ft_map = MembershipPipelineService._FIELD_TYPE_MAP
            else:
                label_map = self._LABEL_MAPS.get(int_type, {})
                ft_map = self._INTEGRATION_FIELD_TYPE_MAP.get(int_type, {})

            if not label_map:
                continue

            # Mappings already stored win, for every field that still
            # exists: an admin may have set them by hand in the Integrations
            # dialog, and rebuilding from the label maps alone threw those
            # away, after which every submission failed for want of them.
            # The label maps only fill targets nothing is mapped to yet.
            field_ids = {str(f.id) for f in fields}
            new_mappings: Dict[str, str] = {}
            used_targets: set = set()
            # Every stored entry survives, two to one target included:
            # mutually exclusive branches may both feed member_id, and
            # submission reads whichever is answered.
            for field_id, stored in (integration.field_mappings or {}).items():
                if field_id in field_ids:
                    new_mappings[field_id] = stored
                    used_targets.add(stored)

            for field in fields:
                if str(field.id) in new_mappings:
                    continue
                normalised = field.label.strip().lower()
                target = label_map.get(normalised)
                if target and target not in used_targets:
                    new_mappings[str(field.id)] = target
                    used_targets.add(target)

            for field in fields:
                if str(field.id) in new_mappings:
                    continue
                ft = getattr(field.field_type, "value", field.field_type)
                target = ft_map.get(ft)
                if target and target not in used_targets:
                    new_mappings[str(field.id)] = target
                    used_targets.add(target)

            if new_mappings != (integration.field_mappings or {}):
                old_count = len(integration.field_mappings or {})
                integration.field_mappings = new_mappings
                logger.info(
                    f"Refreshed {int_type} integration for form {form.id}: "
                    f"{old_count} → {len(new_mappings)} mapping(s)"
                )

    async def add_field(
        self, form_id: UUID, organization_id: UUID | str, field_data: Dict[str, Any]
    ) -> Tuple[Optional[FormField], Optional[str]]:
        """Add a field to a form"""
        try:
            form = await self.get_form_by_id(form_id, organization_id)
            if not form:
                return None, "Form not found"

            condition_error = self._condition_error(
                None,
                field_data.get("condition_field_id"),
                form.fields,
                field_data.get("condition_operator"),
            )
            if condition_error:
                return None, condition_error
            if self._prefill_conflict(
                field_data.get("is_sensitive"), field_data.get("applicant_field")
            ):
                return None, self.SENSITIVE_PREFILL_REFUSED_ERROR
            options_error = self._option_values_error(
                field_data.get("field_type"), field_data.get("options")
            )
            if options_error:
                return None, options_error
            if is_on_its_link(form.status, form.is_public) and link_hidden_required(
                field_data.get("required"), field_data.get("field_type")
            ):
                return None, LINK_HIDES_REQUIRED_QUESTION_ERROR.format(
                    label=field_data.get("label")
                )
            if form.status == FormStatus.PUBLISHED and lacks_choices(
                field_data.get("required"),
                field_data.get("field_type"),
                field_data.get("options"),
            ):
                return None, NO_CHOICES_ERROR.format(label=field_data.get("label"))

            # Auto-set sort_order if not provided. Two adds at once both read
            # the same highest position and took the same place (CLAUDE.md
            # pitfall #27): lock the form row to serialize them, and read the
            # highest position with a locking read, because form.fields was
            # loaded above and a plain read answers from that snapshot.
            if "sort_order" not in field_data or field_data["sort_order"] is None:
                await self.db.execute(
                    select(Form.id)
                    .where(
                        Form.id == str(form_id),
                        Form.organization_id == str(organization_id),
                    )
                    .with_for_update()
                )
                max_order = await self.db.scalar(
                    select(func.max(FormField.sort_order))
                    .where(FormField.form_id == str(form_id))
                    .with_for_update()
                )
                field_data["sort_order"] = (
                    -1 if max_order is None else int(max_order)
                ) + 1

            field = FormField(form_id=form_id, **field_data)
            self.db.add(field)
            await self.db.flush()

            # Refresh integration mappings so new field is picked up.
            await self._refresh_integration_mappings(form)

            await self.db.commit()
            await self.db.refresh(field)
            return field, None
        except Exception as e:
            await self.db.rollback()
            return None, safe_error_detail(e)

    async def update_field(
        self,
        field_id: UUID,
        form_id: UUID,
        organization_id: UUID | str,
        update_data: Dict[str, Any],
    ) -> Tuple[Optional[FormField], Optional[str]]:
        """Update a form field"""
        try:
            # Verify form belongs to organization
            form = await self.get_form_by_id(form_id, organization_id)
            if not form:
                return None, "Form not found"

            result = await self.db.execute(
                select(FormField)
                .where(FormField.id == str(field_id))
                .where(FormField.form_id == str(form_id))
            )
            field = result.scalar_one_or_none()
            if not field:
                return None, "Field not found"

            # The parent and the rule can change separately, so judge the
            # pair the field will hold once this update is applied.
            parent_id = update_data.get("condition_field_id", field.condition_field_id)
            operator = update_data.get("condition_operator", field.condition_operator)
            if parent_id and (
                "condition_field_id" in update_data
                or "condition_operator" in update_data
            ):
                condition_error = self._condition_error(
                    str(field.id), parent_id, form.fields, operator
                )
                if condition_error:
                    return None, condition_error
            if "condition_field_id" in update_data:
                if not update_data["condition_field_id"]:
                    # Removing the controlling question removes the rule; an
                    # operator left behind with no field to read is meaningless.
                    update_data = {
                        **update_data,
                        "condition_field_id": None,
                        "condition_operator": None,
                        "condition_value": None,
                    }

            new_type = update_data.get("field_type")
            if new_type and new_type != field.field_type:
                dependents_error = self._dependents_error(field, new_type, form.fields)
                if dependents_error:
                    return None, dependents_error

            if self._prefill_conflict(
                update_data.get("is_sensitive", field.is_sensitive),
                update_data.get("applicant_field", field.applicant_field),
            ):
                return None, self.SENSITIVE_PREFILL_REFUSED_ERROR
            if "options" in update_data or "field_type" in update_data:
                options_error = self._option_values_error(
                    update_data.get("field_type", field.field_type),
                    update_data.get("options", field.options),
                    stored_type=field.field_type,
                    stored_options=field.options,
                )
                if options_error:
                    return None, options_error

            # Judged on what the question will be once this update is applied,
            # and refused only when the update is what makes it so.
            if (
                is_on_its_link(form.status, form.is_public)
                and link_hidden_required(
                    update_data.get("required", field.required),
                    update_data.get("field_type", field.field_type),
                )
                and not link_hidden_required(field.required, field.field_type)
            ):
                return None, LINK_HIDES_REQUIRED_QUESTION_ERROR.format(
                    label=update_data.get("label", field.label)
                )
            if (
                form.status == FormStatus.PUBLISHED
                and lacks_choices(
                    update_data.get("required", field.required),
                    update_data.get("field_type", field.field_type),
                    update_data.get("options", field.options),
                )
                and not lacks_choices(field.required, field.field_type, field.options)
            ):
                return None, NO_CHOICES_ERROR.format(
                    label=update_data.get("label", field.label)
                )

            if "is_sensitive" in update_data and bool(
                update_data["is_sensitive"]
            ) != bool(field.is_sensitive):
                if update_data["is_sensitive"]:
                    moved = await self._seal_existing_answers(form, str(field.id))
                    logger.info(
                        "Field {} on form {} marked sensitive; sealed answers on "
                        "{} submission(s)",
                        field.id,
                        form.id,
                        moved,
                    )
                elif await self._has_sealed_answers(form, str(field.id)):
                    await self.db.rollback()
                    return None, self.SENSITIVE_UNSEAL_REFUSED_ERROR

            apply_updates(field, update_data, skip={"id", "form_id"})

            await self.db.flush()

            # If the label or field_type changed, refresh integration
            # mappings so they stay in sync.
            if "label" in update_data or "field_type" in update_data:
                await self._refresh_integration_mappings(form)

            await self.db.commit()
            await self.db.refresh(field)
            return field, None
        except Exception as e:
            await self.db.rollback()
            return None, safe_error_detail(e)

    async def delete_field(
        self, field_id: UUID, form_id: UUID, organization_id: UUID | str
    ) -> Tuple[bool, Optional[str]]:
        """Delete a form field"""
        try:
            form = await self.get_form_by_id(form_id, organization_id)
            if not form:
                return False, "Form not found"

            result = await self.db.execute(
                select(FormField)
                .where(FormField.id == str(field_id))
                .where(FormField.form_id == str(form_id))
            )
            field = result.scalar_one_or_none()
            if not field:
                return False, "Field not found"

            # A follow-up whose question is gone would read an empty answer
            # forever: "equals yes" hides it from everyone, required or not,
            # while "is empty" shows it to everyone. Drop the rule so it is
            # plainly shown to everyone, which is what the builder warns of.
            for dependent in form.fields:
                if str(dependent.condition_field_id or "") == str(field.id):
                    dependent.condition_field_id = None
                    dependent.condition_operator = None
                    dependent.condition_value = None

            await self.db.delete(field)
            await self.db.flush()

            # Refresh integration mappings to remove the deleted field.
            await self._refresh_integration_mappings(form)

            await self.db.commit()
            return True, None
        except Exception as e:
            await self.db.rollback()
            return False, safe_error_detail(e)

    async def reorder_fields(
        self, form_id: UUID, organization_id: UUID | str, field_order: List[str]
    ) -> Tuple[bool, Optional[str]]:
        """Reorder fields based on provided ID list"""
        try:
            form = await self.get_form_by_id(form_id, organization_id)
            if not form:
                return False, "Form not found"

            field_map = {str(f.id): f for f in form.fields}
            for i, fid in enumerate(field_order):
                if fid in field_map:
                    field_map[fid].sort_order = i

            await self.db.commit()
            return True, None
        except Exception as e:
            await self.db.rollback()
            return False, safe_error_detail(e)

    # ============================================
    # Submission Management
    # ============================================

    async def submit_form(
        self,
        form_id: UUID,
        organization_id: UUID | str,
        data: Dict[str, Any],
        submitted_by: UUID | str | None = None,
        ip_address: Optional[str] = None,
        user_agent: Optional[str] = None,
    ) -> Tuple[Optional[FormSubmission], Optional[str]]:
        """Submit a form (authenticated user)

        "One submission per person" (``allow_multiple_submissions=False``) is
        one rule across both submit paths (FORM-10): a member who submitted
        through ``/f/<slug>`` cannot submit again here, and the reverse. The
        check and insert retry once on an InnoDB deadlock for the same reason
        ``_create_public_submission`` does; integrations run only after the
        commit, outside the retry.
        """
        try:
            # Before the retry loop and its locks. A form that will refuse the
            # submission is not worth a scan, so it is left to say why itself.
            files: List[form_files.PreparedAnswer] = []
            open_form = await self.get_form_by_id(form_id, organization_id)
            if open_form and open_form.status == FormStatus.PUBLISHED:
                data, files = await self._prepare_files(
                    open_form,
                    data,
                    str(organization_id),
                    str(submitted_by) if submitted_by else None,
                )
            for attempt in (1, 2):
                try:
                    submission, form, error = await self._create_member_submission(
                        form_id,
                        organization_id,
                        data,
                        files,
                        submitted_by,
                        ip_address,
                        user_agent,
                    )
                    break
                except OperationalError as exc:
                    await self.db.rollback()
                    if attempt == 2 or not _is_deadlock(exc):
                        raise
                    logger.warning(
                        "Deadlock on form submission for form {}, retrying once",
                        form_id,
                    )
            if error:
                return None, error
            assert submission is not None
            assert form is not None

            await self.email_new_submission(submission, form)

            # Process integrations
            await self._process_integrations(submission, form)

            return submission, None
        except HTTPException:
            # A file that could not be checked right now (503): sending the
            # response again later works, which a 400 would not say.
            await self.db.rollback()
            raise
        except Exception as e:
            await self.db.rollback()
            return None, safe_error_detail(e)

    async def _already_submitted(self, form, submitted_by) -> bool:
        """Whether this member already has a submission on this form.

        Serializes same-form submissions first. Locking the Form row alone is
        not enough (CLAUDE.md pitfall #27): under REPEATABLE READ the
        duplicate check's own snapshot is fixed at the transaction's first
        read, so a plain SELECT after the lock still answers from before the
        other request committed. The duplicate check must itself be a locking
        read. Shared by both submit paths, so the rule cannot drift between
        them.
        """
        await self.db.execute(
            select(Form.id)
            .where(
                Form.id == str(form.id),
                Form.organization_id == str(form.organization_id),
            )
            .with_for_update()
        )
        prior = await self.db.execute(
            select(FormSubmission.id)
            .where(
                FormSubmission.form_id == str(form.id),
                FormSubmission.submitted_by == str(submitted_by),
            )
            .limit(1)
            .with_for_update()
        )
        return prior.scalar_one_or_none() is not None

    async def _create_member_submission(
        self,
        form_id: UUID,
        organization_id: UUID | str,
        data: Dict[str, Any],
        files: List[form_files.PreparedAnswer],
        submitted_by: UUID | str | None,
        ip_address: Optional[str],
        user_agent: Optional[str],
    ) -> Tuple[Optional[FormSubmission], Optional[Form], Optional[str]]:
        """Validate and insert one in-app submission; see ``submit_form``."""
        form = await self.get_form_by_id(form_id, organization_id)
        if not form:
            return None, None, "Form not found"

        if form.status != FormStatus.PUBLISHED:
            return None, None, "Form is not accepting submissions"

        if not form.allow_multiple_submissions:
            if not submitted_by:
                return None, None, "Authentication is required to submit this form"
            if await self._already_submitted(form, submitted_by):
                return None, None, "You have already submitted this form"

        # Validate required fields (FORM-6: presence AND a non-empty value —
        # a key holding "" / whitespace / [] does not satisfy "required").
        visible_ids = self._visible_field_ids(form.fields, data)
        for field in form.fields:
            if (
                field.required
                and str(field.id) in visible_ids
                and (
                    str(field.id) not in data
                    or self._is_empty_value(data[str(field.id)])
                )
            ):
                return None, None, f"Required field '{field.label}' is missing"

        # Sanitize and validate all submitted values
        sanitized_data, sanitize_error = await self.sanitize_submission(
            data, form.fields
        )
        if sanitize_error:
            return None, None, sanitize_error

        plain_data, sensitive_data = self._split_sensitive(sanitized_data, form.fields)
        submission = FormSubmission(
            id=generate_uuid(),
            organization_id=organization_id,
            form_id=form_id,
            submitted_by=submitted_by,
            data=plain_data,
            sensitive_data=sensitive_data,
            ip_address=ip_address,
            user_agent=user_agent,
        )
        await self._commit_with_files(submission, form, sanitized_data, files)
        return submission, form, None

    async def _prepare_files(
        self,
        form: Form,
        data: Dict[str, Any],
        organization_id: str,
        submitted_by: Optional[str],
    ) -> Tuple[Dict[str, Any], List[form_files.PreparedAnswer]]:
        """*data* with its file answers read and scanned; see ``form_files``."""
        if not any(form_files.is_file_field(f) for f in form.fields):
            return data, []
        user = await self._submitter(submitted_by, organization_id)
        return await form_files.prepare(
            self.db,
            data,
            form.fields,
            self._visible_field_ids(form.fields, data),
            organization_id=organization_id,
            user=user,
        )

    async def _submitter(
        self, submitted_by: Optional[str], organization_id: str
    ) -> Optional[User]:
        if not submitted_by:
            return None
        return (
            await self.db.execute(
                select(User).where(
                    User.id == submitted_by, User.organization_id == organization_id
                )
            )
        ).scalar_one_or_none()

    async def _commit_with_files(
        self,
        submission: FormSubmission,
        form: Form,
        answers: Dict[str, Any],
        files: List[form_files.PreparedAnswer],
    ) -> None:
        """Commit *submission* with its files, or neither.

        The documents are filed first: that completes the links in the
        answers, which the INSERT below then writes.
        """
        stored: List[Document] = []
        try:
            if files:
                organization_id = str(submission.organization_id)
                await form_files.store(
                    self.db,
                    files,
                    stored,
                    organization_id=organization_id,
                    submission_id=str(submission.id),
                    form=form,
                    kept_ids=answers.keys(),
                    user=await self._submitter(
                        (
                            str(submission.submitted_by)
                            if submission.submitted_by
                            else None
                        ),
                        organization_id,
                    ),
                )
            self.db.add(submission)
            await self.db.commit()
        except BaseException:
            await form_files.discard(stored)
            raise
        await self.db.refresh(submission)

    async def submit_public_form(
        self,
        slug: str,
        data: Dict[str, Any],
        submitter_name: Optional[str] = None,
        submitter_email: Optional[str] = None,
        ip_address: Optional[str] = None,
        user_agent: Optional[str] = None,
        honeypot_value: Optional[str] = None,
        submitted_by: Optional[str] = None,
        enforce_daily_cap: bool = False,
        submission_key: Optional[str] = None,
    ) -> Tuple[Optional[FormSubmission], Optional[str]]:
        """Submit a public form while enforcing its identity policy.

        A *submission_key* already stored on this form (EV2-64) means this is
        a repeat of a response already received — a double tap, or a retry
        after a lost reply. The first submission is returned and nothing else
        happens: no second row, no integration run, no email, and no daily
        allowance spent. The lookup answers the common case; the unique
        constraint on (form, key) catches two copies racing past it, and the
        loser returns the winner's row. A racing copy has already reserved a
        slot of the daily allowance by then, which is accepted: it takes two
        requests landing within the same few milliseconds.

        A copy that missed the lookup can also be refused by a check the first
        copy's row now trips — the one-response rule, or the daily allowance
        the first copy took the last slot of. Before such a refusal is
        returned, the key is looked up again with a locking read, which sees
        (or waits for) the first copy's row, and the first submission is
        returned instead.

        Only the key's digest is stored and compared (``hash_submission_key``).
        """
        key_digest = hash_submission_key(submission_key) if submission_key else None
        try:
            if key_digest:
                prior = await self._submission_by_key(slug, key_digest, submitted_by)
                if prior is not None:
                    return await self._answer_repeat(slug, prior, submitted_by)
            # A submission the honeypot caught is read the same way, so a file
            # is refused alike for a bot and a person.
            files: List[form_files.PreparedAnswer] = []
            open_form = await self.get_form_by_slug(slug)
            if open_form and self._takes_from(open_form, submitted_by):
                data, files = await self._prepare_files(
                    open_form, data, str(open_form.organization_id), submitted_by
                )
            try:
                submission, form, error = await self._create_public_submission(
                    slug=slug,
                    data=data,
                    submitter_name=submitter_name,
                    submitter_email=submitter_email,
                    ip_address=ip_address,
                    user_agent=user_agent,
                    submitted_by=submitted_by,
                    enforce_daily_cap=enforce_daily_cap,
                    honeypot_caught=bool(honeypot_value),
                    submission_key=key_digest,
                    files=files,
                )
            except IntegrityError:
                await self.db.rollback()
                if not key_digest:
                    raise
                prior = await self._submission_by_key(slug, key_digest, submitted_by)
                if prior is None:
                    raise
                return await self._answer_repeat(slug, prior, submitted_by)
            if error:
                if key_digest:
                    prior = await self._submission_by_key(
                        slug, key_digest, submitted_by, lock=True
                    )
                    if prior is not None:
                        return await self._answer_repeat(slug, prior, submitted_by)
                return None, error
            if submission is None:
                # Caught by the honeypot: nothing stored, and the caller
                # answers as if it had been, so the bot is not tipped off.
                return None, None
            # Guaranteed by _create_public_submission whenever it returns a
            # submission.
            assert form is not None

            # Sent before the integrations, and only here: a repeat of this
            # submission finds it stored and never reaches this line, so one
            # submission sends one email.
            await self.email_new_submission(submission, form)

            # Process integrations only once a commit has definitely
            # succeeded -- this call is never inside the retry loop above,
            # so a deadlock here (e.g. from an integration's own writes)
            # surfaces as an ordinary error instead of re-running intake
            # against a submission that already exists (Codex, pass-3
            # follow-up).
            # Anonymity, not the URL, is what "public" means to a module's
            # public-intake gates. A form that sets `require_authentication`
            # (or forbids repeat submissions, which implies it) is still served
            # from `/f/<slug>`, and the endpoint above refuses it without a
            # session — so a signed-in member submitting one arrives here with
            # `submitted_by` set. Hardcoding True blocked exactly the internal
            # submission the `is_public` distinction exists to exempt, and made
            # an authentication-required request form stop creating pipeline
            # requests whenever public intake was switched off.
            # Claim the submission before running its integrations. It is
            # already committed, so a repeat under the same key can find it
            # and, seeing it unprocessed, finish its integrations
            # (`_answer_repeat`). Both paths lock the row and read it again
            # first, and the integrations commit once at the end, so whichever
            # gets the lock second sees the other's result and files nothing.
            if self._has_integration_to_run(form):
                submission = await self._lock_submission(submission)
                if submission.integration_processed:
                    return submission, None
            await self._process_integrations(
                submission, form, is_public=submitted_by is None
            )

            return submission, None
        except HTTPException:
            # A file that could not be checked right now (503): sending the
            # response again later works, which a 400 would not say.
            await self.db.rollback()
            raise
        except Exception as e:
            await self.db.rollback()
            return None, safe_error_detail(e)

    @staticmethod
    def _takes_from(form: Form, submitted_by: Optional[str]) -> bool:
        """Whether *form* would look at this sender's answers at all."""
        return bool(submitted_by) or not (
            form.require_authentication or not form.allow_multiple_submissions
        )

    @staticmethod
    def _has_integration_to_run(form: Form) -> bool:
        """Whether ``_process_integrations`` would run anything for *form*.

        Mirrors its two paths: an active ``FormIntegration`` row, or a
        form-level ``integration_type`` that no switched-off row of the same
        type disables. A form with neither never marks a submission
        processed, so it must not count as unfinished.
        """
        rows = form.integrations or []
        if any(i.is_active for i in rows):
            return True
        int_type = getattr(form, "integration_type", None)
        if not int_type:
            return False
        return not any(
            getattr(i.integration_type, "value", i.integration_type) == int_type
            for i in rows
        )

    async def _answer_repeat(
        self, slug: str, prior: FormSubmission, submitted_by: Optional[str]
    ) -> Tuple[Optional[FormSubmission], Optional[str]]:
        """The answer to a repeat of *prior*: the first submission itself.

        The submission is committed before its integrations run, so a failed
        run — a deadlock on the integration's own commit — leaves it stored
        with ``integration_processed`` false, and the visitor was told the
        submission failed. Their retry lands here. Reporting the stored row as
        a success would leave the department with no event request, prospect
        or registration and the visitor believing it went through, so the
        unfinished integrations are run first. An event request already filed
        is the result rather than a second one (``_process_event_request``).
        Unlike the Reprocess button, an anonymous repeat keeps the public
        gates: the first attempt may have died before reaching them, and a
        visitor must not get past closed intake by sending twice. The daily
        allowance is charged once per submission
        (``_public_request_slot_refused``), so a repeat of an attempt that
        already reserved a slot is not charged again. The row is locked and
        read again, as the first attempt also does before its own run, so
        whichever arrives second sees the other's result. If the run fails
        again, the error propagates and the visitor retries.
        """
        if prior.integration_processed:
            return prior, None
        form = await self.get_form_by_slug(slug)
        if form is None or not self._has_integration_to_run(form):
            return prior, None
        locked = await self._lock_submission(prior)
        if locked.integration_processed:
            return locked, None
        await self._process_integrations(locked, form, is_public=submitted_by is None)
        return locked, None

    async def _lock_submission(self, submission: FormSubmission) -> FormSubmission:
        """The submission row, locked and read afresh (see ``_answer_repeat``)."""
        return (
            await self.db.execute(
                select(FormSubmission)
                .where(
                    FormSubmission.id == str(submission.id),
                    FormSubmission.organization_id == str(submission.organization_id),
                )
                .with_for_update()
                .execution_options(populate_existing=True)
            )
        ).scalar_one()

    async def _submission_by_key(
        self,
        slug: str,
        key_digest: str,
        submitted_by: Optional[str],
        lock: bool = False,
    ) -> Optional[FormSubmission]:
        """The submission already stored on this public form under this key.

        Matched on the submitter too, so a key only ever answers for the
        person (or anonymous visitor) who sent it first. *lock* makes it a
        locking read: under REPEATABLE READ a plain read answers from the
        transaction's snapshot, which predates a racing copy's commit.
        """
        form = await self.get_form_by_slug(slug)
        if form is None:
            return None
        query = select(FormSubmission).where(
            FormSubmission.organization_id == str(form.organization_id),
            FormSubmission.form_id == str(form.id),
            FormSubmission.submission_key == key_digest,
        )
        if lock:
            query = query.with_for_update()
        if submitted_by is None:
            query = query.where(FormSubmission.submitted_by.is_(None))
        else:
            query = query.where(FormSubmission.submitted_by == str(submitted_by))
        result = await self.db.execute(query)
        return result.scalar_one_or_none()

    async def _create_public_submission(
        self,
        slug: str,
        data: Dict[str, Any],
        submitter_name: Optional[str],
        submitter_email: Optional[str],
        ip_address: Optional[str],
        user_agent: Optional[str],
        submitted_by: Optional[str],
        enforce_daily_cap: bool,
        honeypot_caught: bool = False,
        submission_key: Optional[str] = None,
        files: Optional[List[form_files.PreparedAnswer]] = None,
    ) -> Tuple[Optional[FormSubmission], Optional[Form], Optional[str]]:
        """Validate, lock-check, and insert a public form submission.

        Returns ``(submission, form, None)`` on success, or
        ``(None, None, error)`` to reject the submission with *error*.
        With *honeypot_caught*, a submission that passes every check is
        dropped instead of stored and ``(None, None, None)`` is returned.
        The trap is sprung only after the answers are read, so a caught
        submission is refused for exactly what a person's would be, and a
        reply cannot tell a bot's author which field is the trap. It is
        sprung before the daily allowance is reserved, so bots caught by it
        do not use up the day's submissions for people.

        Retries once on a genuine InnoDB deadlock (MySQL error 1213). The
        no-repeat duplicate-check query below can match zero rows (no prior
        submission yet), and a ``FOR UPDATE`` probe that matches nothing
        takes an InnoDB *gap* lock over the index range instead of a record
        lock; unlike a record lock, a gap lock is compatible with another
        transaction's gap lock on the same range. Two callers submitting
        the first-ever entry for two *different* no-repeat forms can each
        acquire a compatible gap lock and then each block on the other's
        insert-intention lock when *their* ``INSERT`` reaches this method's
        own ``commit()`` below -- a deadlock, not a correctness bug (same
        shape as FAC-45 in ``documents_service.py`` and MSG-13 in
        ``push_service.py``). The deadlock is only ever raised at that
        ``INSERT``, never at the earlier locking reads themselves, so the
        retry has to cover the insert and its commit, not just the lock
        checks that precede them.

        The retry stops short of two things on purpose:

        - Integration processing (``_process_integrations``) is the
          caller's job, run only once this method returns a committed
          submission. Retrying it would re-run intake against a submission
          that already exists: an allow-multiple form would insert and
          reprocess a second time, and a no-repeat form would find its own
          just-committed row on the re-run and misreport success as
          "You have already submitted this form" (Codex, pass-3 follow-up).
        - The daily-cap reservation's Redis ``INCR`` is not part of the SQL
          transaction a deadlock rolls back, so a retry must not repeat it.
          ``cap_reserved`` remembers whether this call already spent it, so
          a deadlock on the *insert* (i.e. after the cap was reserved on a
          prior attempt) does not spend it twice.

        Each retry re-runs from a fresh ``get_form_by_slug`` rather than
        resuming the failed attempt: a deadlock's rollback expires every
        attribute on the ``form`` loaded before it, and async SQLAlchemy
        cannot transparently re-fetch an expired relationship
        (``form.fields``) without a lazy-load, which raises outside a
        greenlet.
        """
        cap_reserved = False
        for attempt in (1, 2):
            try:
                form = await self.get_form_by_slug(slug)
                if not form:
                    return None, None, "Form not found or not available"

                if needs_sign_in(form) and not submitted_by:
                    return None, None, "Authentication is required to submit this form"

                if not form.allow_multiple_submissions:
                    # Locked check shared with the in-app path (FORM-10).
                    if await self._already_submitted(form, submitted_by):
                        return None, None, "You have already submitted this form"

                # Validate required fields (FORM-6: presence AND a non-empty
                # value -- a key holding "" / whitespace / [] does not
                # satisfy "required").
                visible_ids = self._visible_field_ids(form.fields, data)
                for field in form.fields:
                    if (
                        field.required
                        and str(field.id) in visible_ids
                        and not is_public_hidden(field.field_type)
                        and (
                            str(field.id) not in data
                            or self._is_empty_value(data[str(field.id)])
                        )
                    ):
                        return None, None, f"Required field '{field.label}' is missing"

                # Sanitize and validate all submitted values
                sanitized_data, sanitize_error = await self.sanitize_submission(
                    data, form.fields
                )
                if sanitize_error:
                    return None, None, sanitize_error

                # Sanitize submitter info
                clean_name, clean_email, info_error = self._sanitize_submitter_info(
                    submitter_name, submitter_email
                )
                if info_error:
                    return None, None, info_error

                if honeypot_caught:
                    # FORM2-59: at the day's limit it is refused as a person
                    # would be, or the two replies would show which field is
                    # the trap. Read without spending a slot.
                    if enforce_daily_cap and await daily_cap_reached(
                        f"pub_form:{slug}", settings.PUBLIC_FORM_DAILY_LIMIT
                    ):
                        return None, None, self.PUBLIC_DAILY_CAP_ERROR
                    return None, None, None

                # Reserve daily capacity only after the request has passed
                # every rejection path, and only once across retries -- see
                # cap_reserved in this method's docstring.
                if enforce_daily_cap and not cap_reserved:
                    if await daily_cap_exceeded(
                        f"pub_form:{slug}", settings.PUBLIC_FORM_DAILY_LIMIT
                    ):
                        return None, None, self.PUBLIC_DAILY_CAP_ERROR
                    cap_reserved = True

                plain_data, sensitive_data = self._split_sensitive(
                    sanitized_data, form.fields
                )
                submission = FormSubmission(
                    id=generate_uuid(),
                    organization_id=form.organization_id,
                    form_id=form.id,
                    data=plain_data,
                    sensitive_data=sensitive_data,
                    submitter_name=clean_name,
                    submitter_email=clean_email,
                    is_public_submission=True,
                    ip_address=ip_address,
                    user_agent=user_agent,
                    submitted_by=submitted_by,
                    submission_key=submission_key,
                )
                await self._commit_with_files(
                    submission, form, sanitized_data, files or []
                )
                return submission, form, None
            except OperationalError as exc:
                await self.db.rollback()
                if attempt == 2 or not _is_deadlock(exc):
                    raise
                logger.warning(
                    "Deadlock on public form submission for slug {}, retrying once",
                    slug,
                )
        raise AssertionError("unreachable")  # pragma: no cover

    async def get_submissions(
        self,
        form_id: UUID,
        organization_id: UUID | str,
        skip: int = 0,
        limit: int = 100,
    ) -> Tuple[List[FormSubmission], int]:
        """Get submissions for a form"""
        query = (
            select(FormSubmission)
            .where(FormSubmission.form_id == str(form_id))
            .where(FormSubmission.organization_id == str(organization_id))
            .options(selectinload(FormSubmission.submitter))
        )

        # Count
        count_query = select(func.count()).select_from(query.subquery())
        total_result = await self.db.execute(count_query)
        total = total_result.scalar() or 0

        # Paginated results
        query = (
            query.order_by(FormSubmission.submitted_at.desc(), FormSubmission.id.desc())
            .offset(skip)
            .limit(limit)
        )
        result = await self.db.execute(query)
        submissions = list(result.scalars().all())

        return submissions, total

    async def get_submission_by_id(
        self,
        submission_id: UUID,
        organization_id: UUID | str,
        form_id: UUID | str | None = None,
    ) -> Optional[FormSubmission]:
        """Get a specific submission.

        *form_id*, when given, is the form the URL names. The submission must
        belong to it: otherwise ``/forms/A/submissions/<one of B's>`` answered
        with B's submission, and the audit record named form A.
        """
        query = (
            select(FormSubmission)
            .where(FormSubmission.id == str(submission_id))
            .where(FormSubmission.organization_id == str(organization_id))
            .options(
                selectinload(FormSubmission.submitter),
                selectinload(FormSubmission.form),
            )
        )
        if form_id is not None:
            query = query.where(FormSubmission.form_id == str(form_id))
        result = await self.db.execute(query)
        form_submission: Optional[FormSubmission] = result.scalar_one_or_none()
        return form_submission

    ALREADY_ASSIGNED_ERROR = (
        "This submission already assigned its item, so it cannot be "
        "reprocessed. Assign the item from Inventory instead."
    )

    async def reprocess_submission_integrations(
        self,
        submission_id: UUID,
        organization_id: UUID | str,
        form_id: UUID | str | None = None,
        override_phase_gate: bool = False,
    ) -> Tuple[Optional[FormSubmission], Optional[str]]:
        """Re-run integrations for an existing submission.

        *override_phase_gate* registers the member for an event their training
        phase does not reach yet, which a registration form refuses otherwise.
        It runs that registration alone: the form's other integrations already
        ran, and running one again could assign returned gear a second time.

        *form_id*, when given, must be the submission's own form; see
        ``get_submission_by_id``. A submission that already assigned its item
        is refused: once that item had been returned, running it again would
        issue it a second time and email the member again (pitfall #36).
        """
        try:
            # Load the submission with its form and integrations
            query = (
                select(FormSubmission)
                .where(FormSubmission.id == str(submission_id))
                .where(FormSubmission.organization_id == str(organization_id))
                .options(
                    selectinload(FormSubmission.form).selectinload(Form.integrations),
                    selectinload(FormSubmission.form).selectinload(Form.fields),
                )
            )
            if form_id is not None:
                query = query.where(FormSubmission.form_id == str(form_id))
            # Locked and read afresh, so of two clicks on Reprocess the second
            # sees the assignment the first one made.
            result = await self.db.execute(
                query.with_for_update().execution_options(populate_existing=True)
            )
            submission = result.scalar_one_or_none()
            if not submission:
                return None, "Submission not found"

            # Nothing would run, so the reset below would only erase the
            # record of what the integration did before it was removed.
            if submission.form and not self._has_integration_to_run(submission.form):
                return None, self.NO_INTEGRATION_ERROR

            if not submission.form:
                return None, "Associated form not found"

            if not override_phase_gate:
                previous = submission.integration_result
                assignment = (
                    previous.get(IntegrationType.EQUIPMENT_ASSIGNMENT.value)
                    if isinstance(previous, dict)
                    else None
                )
                if isinstance(assignment, dict) and assignment.get("success"):
                    return None, self.ALREADY_ASSIGNED_ERROR

                # Reset integration state and re-process
                submission.integration_processed = False
                submission.integration_result = None
                await self.db.flush()

            await self._process_integrations(
                submission,
                submission.form,
                override_phase_gate=override_phase_gate,
            )
            await self.db.refresh(submission)
            return submission, None
        except Exception as e:
            await self.db.rollback()
            return None, safe_error_detail(e)

    async def delete_submission(
        self,
        submission_id: UUID,
        organization_id: UUID | str,
        form_id: UUID | str | None = None,
    ) -> Tuple[bool, Optional[str]]:
        """Delete a form submission (of *form_id*, when given)"""
        try:
            submission = await self.get_submission_by_id(
                submission_id, organization_id, form_id=form_id
            )
            if not submission:
                return False, "Submission not found"

            queued = await form_files.delete_for_submissions(
                self.db, [str(submission.id)], organization_id
            )
            await self.db.delete(submission)
            await self.db.commit()
            await form_files.remove_queued(self.db, queued)
            return True, None
        except Exception as e:
            await self.db.rollback()
            return False, safe_error_detail(e)

    # ============================================
    # Integration Management
    # ============================================

    def _validate_field_mappings(
        self,
        integration_type: str,
        field_mappings: Dict[str, str],
        form: Form,
    ) -> Optional[str]:
        """Validate that field_mappings references valid form field IDs and
        covers all required target fields for the integration type.

        Returns an error string, or ``None`` when valid.
        """
        required = self._REQUIRED_FIELDS.get(integration_type)
        if required is None:
            # Membership interest validation is handled by its own service.
            return None

        if not field_mappings:
            return (
                f"field_mappings cannot be empty — the following target fields "
                f"are required: {', '.join(sorted(required))}"
            )

        form_field_ids = {str(f.id) for f in (form.fields or [])}
        bad_ids = [fid for fid in field_mappings if fid not in form_field_ids]
        if bad_ids:
            return (
                f"field_mappings references field IDs that do not exist on "
                f"this form: {', '.join(bad_ids)}"
            )

        mapped_targets = set(field_mappings.values())
        missing = required - mapped_targets
        if missing:
            return (
                f"field_mappings is missing required target field(s): "
                f"{', '.join(sorted(missing))}"
            )

        return None

    async def add_integration(
        self,
        form_id: UUID,
        organization_id: UUID | str,
        integration_data: Dict[str, Any],
    ) -> Tuple[Optional[FormIntegration], Optional[str]]:
        """Add an integration to a form"""
        try:
            form = await self.get_form_by_id(form_id, organization_id)
            if not form:
                return None, "Form not found"

            # Validate target_module and integration_type
            try:
                IntegrationTarget(integration_data["target_module"])
            except (ValueError, KeyError):
                return None, "Invalid target module"

            try:
                integration_type = IntegrationType(integration_data["integration_type"])
            except (ValueError, KeyError):
                return None, "Invalid integration type"

            # A form holds one integration per module (a unique constraint).
            target = integration_data["target_module"]
            if any(i.target_module == target for i in form.integrations or []):
                return None, (
                    "This form already has an integration with that module. "
                    "Delete it before adding another."
                )

            # Validate field_mappings covers required target fields
            field_mappings = integration_data.get("field_mappings") or {}
            mapping_error = self._validate_field_mappings(
                integration_type, field_mappings, form
            )
            if mapping_error:
                return None, mapping_error

            integration = FormIntegration(
                form_id=form_id,
                organization_id=organization_id,
                **integration_data,
            )
            self.db.add(integration)
            if integration_type == IntegrationType.EQUIPMENT_ASSIGNMENT:
                form.require_authentication = True
            await self.db.commit()
            await self.db.refresh(integration)
            return integration, None
        except Exception as e:
            await self.db.rollback()
            return None, safe_error_detail(e)

    async def update_integration(
        self,
        integration_id: UUID,
        form_id: UUID,
        organization_id: UUID | str,
        update_data: Dict[str, Any],
    ) -> Tuple[Optional[FormIntegration], Optional[str]]:
        """Update a form integration"""
        try:
            result = await self.db.execute(
                select(FormIntegration)
                .where(FormIntegration.id == str(integration_id))
                .where(FormIntegration.form_id == str(form_id))
                .where(FormIntegration.organization_id == str(organization_id))
            )
            integration = result.scalar_one_or_none()
            if not integration:
                return None, "Integration not found"

            # Validate field_mappings when they are being changed
            if "field_mappings" in update_data:
                form = await self.get_form_by_id(form_id, organization_id)
                if form:
                    int_type = update_data.get(
                        "integration_type", integration.integration_type
                    )
                    mapping_error = self._validate_field_mappings(
                        int_type, update_data["field_mappings"] or {}, form
                    )
                    if mapping_error:
                        return None, mapping_error

            apply_updates(
                integration,
                update_data,
                skip={"id", "form_id", "organization_id"},
            )

            await self.db.commit()
            await self.db.refresh(integration)
            return integration, None
        except Exception as e:
            await self.db.rollback()
            return None, safe_error_detail(e)

    async def delete_integration(
        self,
        integration_id: UUID,
        form_id: UUID,
        organization_id: UUID | str,
    ) -> Tuple[bool, Optional[str]]:
        """Delete a form integration"""
        try:
            result = await self.db.execute(
                select(FormIntegration)
                .where(FormIntegration.id == str(integration_id))
                .where(FormIntegration.form_id == str(form_id))
                .where(FormIntegration.organization_id == str(organization_id))
            )
            integration = result.scalar_one_or_none()
            if not integration:
                return False, "Integration not found"

            int_type = getattr(
                integration.integration_type, "value", integration.integration_type
            )

            await self.db.delete(integration)
            await self.db.flush()

            # The form-level integration_type marker triggers direct
            # processing on every submission independently of this row.
            # When the operator deletes the last integration of that type,
            # clear the marker too — otherwise submissions keep creating
            # prospects/assignments/registrations/requests with no visible
            # integration left to explain (or disable) it.
            remaining = await self.db.execute(
                select(FormIntegration.id).where(
                    FormIntegration.form_id == str(form_id),
                    FormIntegration.organization_id == str(organization_id),
                    FormIntegration.integration_type == int_type,
                )
            )
            if remaining.first() is None:
                await self.db.execute(
                    update(Form)
                    .where(
                        Form.id == str(form_id),
                        Form.organization_id == str(organization_id),
                        Form.integration_type == int_type,
                    )
                    .values(integration_type=None)
                )

            await self.db.commit()
            return True, None
        except Exception as e:
            await self.db.rollback()
            return False, safe_error_detail(e)

    async def email_new_submission(
        self, submission: FormSubmission, form: Form
    ) -> None:
        """Email the form's listed addresses that a submission came in.

        FORM2-7. After the commit and best-effort: the submission stands
        whether or not this goes out. The email says which form and who, and
        never carries an answer, because an answer may be health information
        and the addresses need not belong to members.
        """
        emails = [e for e in (form.notification_emails or []) if e]
        if not form.notify_on_submission or not emails:
            return
        try:
            from app.services.email_service import EmailService, wrap_email_body
            from app.services.email_theme import action, fact, facts

            org = await self.db.get(Organization, str(form.organization_id))
            if org is None:
                return
            sender = submission.submitter_name
            if submission.submitted_by:
                member = await self.db.scalar(
                    select(User).where(
                        User.id == str(submission.submitted_by),
                        User.organization_id == str(form.organization_id),
                    )
                )
                sender = member.full_name if member is not None else sender
            who = html_lib.unescape(sender or "") or "Not given"
            form_name = html_lib.unescape(form.name)
            when = format_in_org_timezone(
                submission.submitted_at or datetime.now(timezone.utc), org
            )
            link = f"{settings.FRONTEND_URL.rstrip('/')}/forms"
            lead = f"A new response to {form_name} was submitted."
            body = (
                f"<p>{html_lib.escape(lead)}</p>"
                + facts(
                    [
                        [
                            fact("Submitted by", html_lib.escape(who)),
                            fact("Submitted", html_lib.escape(when)),
                        ]
                    ]
                )
                + action(html_lib.escape(link), "Open Forms")
            )
            text = (
                f"{lead}\n\nSubmitted by: {who}\nSubmitted: {when}\n\n"
                f"Open Forms: {link}\n"
            )
            await EmailService(organization=org).send_email(
                to_emails=emails,
                subject=f"New form response: {form_name}",
                html_body=wrap_email_body(org, "New form response", body, chip="Forms"),
                text_body=text,
                db=self.db,
                template_type="form_submission_notice",
            )
        except Exception as e:
            logger.warning(
                "New-submission email for submission {} failed: {}", submission.id, e
            )

    def _defer_until_committed(self, send: Callable[[], Awaitable[Any]]) -> None:
        """Hold a side effect until the row it announces is durable.

        An integration's writes are only flushed while it runs; the commit
        happens in ``_process_integrations`` once every integration has
        returned. Anything that reaches outside the transaction — an email, a
        webhook — cannot be taken back if that commit then fails, so it waits
        here and is drained afterwards. The service is built per request, so
        this list never outlives one submission.

        Takes a **callable**, not a coroutine. A coroutine object is live from
        the moment it is created: a queue that is never drained leaves it to be
        garbage-collected with a "never awaited" warning, and the work it
        describes is decided before the commit it is supposed to follow.
        """
        self._post_commit.append(send)

    async def _run_post_commit(self) -> None:
        """Drain the deferred side effects. Never raises into the caller.

        The submission and its integrations are already durable by the time
        this runs, so a failed email is worth a log line, not an exception that
        would report an intake as failed after it succeeded.
        """
        pending, self._post_commit = self._post_commit, []
        for send in pending:
            try:
                await send()
            except Exception as e:  # pragma: no cover - defensive
                logger.warning("Deferred post-commit side effect failed: {}", e)

    async def _process_integrations(
        self,
        submission: FormSubmission,
        form: Form,
        is_public: bool = False,
        override_phase_gate: bool = False,
    ) -> None:
        """Process integrations after a form submission.

        ``is_public`` marks genuinely anonymous traffic, as opposed to a
        signed-in member submitting the same form — through the app or through
        ``/f/<slug>``, which authenticated forms are also served from — or a
        coordinator reprocessing a stored submission. Only the public case is
        subject to a module's own public-intake gates: refusing an internal
        submission because a public toggle is off would surprise a member using
        the department's own tool, and refusing a reprocess would make an
        already-stored submission permanently unrecoverable the moment a
        department turns that toggle off.

        Two paths are supported:

        1. **Direct** (preferred) — ``form.integration_type`` is set on
           the form itself.  Label-based mapping is used inline; no
           ``FormIntegration`` record is needed.
        2. **Legacy** — one or more ``FormIntegration`` rows linked to
           the form provide explicit ``field_mappings``.

        Both paths can coexist during migration: if a form has
        ``integration_type`` set *and* legacy ``FormIntegration`` rows
        for the same type, only the direct path runs to avoid
        duplicate processing.

        ``override_phase_gate`` runs the event registration alone and keeps
        what the other integrations reported.
        """
        only = IntegrationType.EVENT_REGISTRATION if override_phase_gate else None
        results: Dict[str, Any] = (
            dict(submission.integration_result or {}) if only else {}
        )
        handled_types: set[str] = set()
        # Run last: registering commits (see _process_event_registration).
        registrations: List[Optional[FormIntegration]] = []

        # ---- Direct path: form.integration_type ----
        int_type = getattr(form, "integration_type", None)
        if int_type and only in (None, int_type):
            # The form-level marker and a FormIntegration row of the same
            # type can coexist — the event-request form generator creates
            # both. The row stays authoritative: it carries the explicit
            # field_mappings (the label fallback does not recognize every
            # generated label, so ignoring the row silently drops answers)
            # and the operator's enable/disable switch. Use the active row's
            # mappings when one exists, and skip processing entirely when
            # every same-type row was deactivated.
            same_type_rows = [
                i
                for i in (form.integrations or [])
                if (
                    i.integration_type.value
                    if hasattr(i.integration_type, "value")
                    else i.integration_type
                )
                == int_type
            ]
            integration = next((i for i in same_type_rows if i.is_active), None)
            disabled = bool(same_type_rows) and integration is None
            if not disabled:
                try:
                    if int_type == IntegrationType.MEMBERSHIP_INTEREST:
                        result = await self._process_membership_interest(
                            submission, integration=integration, form=form
                        )
                        results["membership_interest"] = result
                    elif int_type == IntegrationType.EQUIPMENT_ASSIGNMENT:
                        result = await self._process_equipment_assignment(
                            submission, integration=integration, form=form
                        )
                        results["equipment_assignment"] = result
                    elif int_type == IntegrationType.EVENT_REGISTRATION:
                        registrations.append(integration)
                    elif int_type == IntegrationType.EVENT_REQUEST:
                        result = await self._process_event_request(
                            submission,
                            integration=integration,
                            form=form,
                            is_public=is_public,
                        )
                        results["event_request"] = result
                except Exception as e:
                    # This dict is persisted to submission.integration_result and
                    # serialized back to the client on submit_form/get_submission/
                    # list_submissions/reprocess (FormSubmissionResponse carries the
                    # column) — raw exception text here is the same leak class FORM-7
                    # fixed on the (result, error) tuple path, reached through a
                    # different field.
                    results[int_type] = {
                        "success": False,
                        "error": safe_error_detail(e),
                    }
            handled_types.add(int_type)

        # ---- Legacy path: FormIntegration records ----
        for integration in form.integrations or []:
            if not integration.is_active:
                continue
            it = getattr(
                integration.integration_type, "value", integration.integration_type
            )
            if it in handled_types:
                continue  # Already processed via direct path
            if only not in (None, it):
                continue

            try:
                if it == IntegrationType.MEMBERSHIP_INTEREST:
                    result = await self._process_membership_interest(
                        submission, integration, form=form
                    )
                    results["membership_interest"] = result
                elif it == IntegrationType.EQUIPMENT_ASSIGNMENT:
                    result = await self._process_equipment_assignment(
                        submission, integration, form=form
                    )
                    results["equipment_assignment"] = result
                elif it == IntegrationType.EVENT_REGISTRATION:
                    registrations.append(integration)
                elif it == IntegrationType.EVENT_REQUEST:
                    result = await self._process_event_request(
                        submission,
                        integration,
                        form=form,
                        is_public=is_public,
                    )
                    results["event_request"] = result
            except Exception as e:
                results[it] = {
                    "success": False,
                    "error": safe_error_detail(e),
                }

        for registration in registrations:
            # The RSVP service commits, which also commits what the
            # integrations above wrote and releases the lock on this
            # submission. Marking it processed first puts all of that in one
            # commit, so a repeat that was waiting for the lock finds the
            # submission done instead of running the others a second time.
            submission.integration_processed = True
            submission.integration_result = dict(results)
            try:
                results["event_registration"] = await self._process_event_registration(
                    submission,
                    registration,
                    form=form,
                    override_phase_gate=override_phase_gate,
                )
            except Exception as e:
                results["event_registration"] = {
                    "success": False,
                    "error": safe_error_detail(e),
                }

        if results:
            submission.integration_processed = True
            submission.integration_result = dict(results)
            await self.db.commit()

        # Only now is the request the emails announce actually durable.
        await self._run_post_commit()

        # Auto-advance pipeline steps linked to this form
        await self._auto_advance_pipeline_step(form, submission)

    async def _auto_advance_pipeline_step(
        self, form: Form, submission: FormSubmission
    ) -> None:
        """Auto-complete the pipeline step linked to this submission.

        When a form_submission pipeline step has ``auto_advance``
        enabled in its config and its ``form_id`` matches the
        submitted form, advance only the prospect bound to this specific
        submission. A form submission is not evidence that unrelated
        prospects on the same step have completed the form.
        """
        from loguru import logger

        from app.models.membership_pipeline import (
            MembershipPipelineStep,
            PipelineStepType,
            ProspectiveMember,
            ProspectStatus,
        )

        try:
            # Find pipeline steps that reference this form
            # and have auto_advance enabled
            step_result = await self.db.execute(
                select(MembershipPipelineStep).where(
                    MembershipPipelineStep.step_type
                    == PipelineStepType.FORM_SUBMISSION,
                    func.json_extract(
                        MembershipPipelineStep.config,
                        "$.form_id",
                    )
                    == str(form.id),
                    func.json_extract(
                        MembershipPipelineStep.config,
                        "$.auto_advance",
                    )
                    == True,  # noqa: E712  (JSON value compare, not a bool column)
                )
            )
            steps = step_result.scalars().all()
            if not steps:
                return

            from app.services.membership_pipeline_service import (
                MembershipPipelineService,
            )

            pipeline_svc = MembershipPipelineService(self.db)

            for step in steps:
                # Find prospects on this step
                # Narrower than it looks, and deliberately left so:
                # `form_submission_id` is written once at creation and is in
                # `_PROSPECT_PROTECTED_FIELDS`, so this matches only the
                # submission that created the prospect — never a later form
                # stage's. `_complete_form_submission_step` is what carries
                # those, for every form attached to a form stage (the pipeline
                # service stamps them `membership_interest`). Keeping both is
                # safe because the first to run advances the applicant off the
                # stage, and the other then matches nothing.
                prospect_result = await self.db.execute(
                    select(ProspectiveMember).where(
                        ProspectiveMember.current_step_id == step.id,
                        ProspectiveMember.status == ProspectStatus.ACTIVE,
                        ProspectiveMember.form_submission_id == submission.id,
                    )
                )
                prospects = prospect_result.scalars().all()
                for prospect in prospects:
                    try:
                        await pipeline_svc.complete_step(
                            prospect_id=str(prospect.id),
                            organization_id=str(prospect.organization_id),
                            step_id=str(step.id),
                            # No user performed this. `completed_by` lands on
                            # two nullable FKs to users.id, so a "system"
                            # sentinel is not a free-text label — it fails the
                            # constraint and the advance is lost to the
                            # except below.
                            completed_by=None,
                            notes="Auto-advanced on form submission",
                            action_result={
                                "form_id": str(form.id),
                                "form_submission_id": str(submission.id),
                                "auto_advanced": True,
                            },
                            # Nobody clicked this, same as the path above.
                            # Inert for a form stage today — only the meeting
                            # gate reads it — but the flag is what tells
                            # complete_step which kind of caller it has.
                            automated=True,
                        )
                        logger.info(
                            f"Auto-advanced prospect "
                            f"{prospect.id} past step "
                            f"'{step.name}' on form "
                            f"submission"
                        )
                    except Exception as e:
                        logger.error(
                            f"Failed to auto-advance prospect {prospect.id}: {e}"
                        )
        except Exception as e:
            logger.error(f"Pipeline auto-advance check failed: {e}")

    def _mapped_field_options(
        self,
        integration_type: str,
        target_field: str,
        integration: Optional[FormIntegration],
        form: Optional[Form],
    ) -> set:
        """The values a form's own choice field offers for one mapped target.

        A published form keeps the ``<select>`` options it was generated with,
        so its vocabulary can outlive the organization setting it was built
        from. ``submit_form`` validates a select/radio answer against exactly
        these options, which is what makes them safe to treat as bounded —
        a free-text field contributes nothing, because its answer is whatever
        somebody typed.
        """
        form_fields = getattr(form, "fields", None)
        if not form_fields:
            return set()

        field_ids = set()
        mappings = (integration.field_mappings or {}) if integration else {}
        for field_id, mapped_target in mappings.items():
            if mapped_target == target_field:
                field_ids.add(str(field_id))

        label_map = self._LABEL_MAPS.get(integration_type) or {}
        for field_def in form_fields:
            label = (getattr(field_def, "label", "") or "").strip().lower()
            if label_map.get(label) == target_field:
                field_ids.add(str(field_def.id))

        choice_types = {FieldType.SELECT.value, FieldType.RADIO.value}
        values = set()
        for field_def in form_fields:
            if str(field_def.id) not in field_ids:
                continue
            field_type = getattr(field_def, "field_type", None)
            field_type = getattr(field_type, "value", field_type)
            if field_type not in choice_types:
                continue
            for opt in field_def.options or []:
                value = (
                    opt.value if hasattr(opt, "value") else (opt or {}).get("value", "")
                )
                if value:
                    values.add(str(value))
        return values

    def _apply_label_fallback(
        self,
        integration_type: str,
        mapped_data: Dict[str, Any],
        sub_data: Dict[str, Any],
        form: Optional[Form],
    ) -> Dict[str, Any]:
        """Try to fill missing target fields by matching form-field labels.

        Uses the integration-specific ``_LABEL_MAPS`` and
        ``_INTEGRATION_FIELD_TYPE_MAP`` tables defined on the class.
        Returns the (potentially augmented) *mapped_data* dict.
        """
        from loguru import logger

        label_map = self._LABEL_MAPS.get(integration_type)
        if label_map is None or not form:
            return mapped_data

        form_fields = getattr(form, "fields", None)
        if not form_fields:
            return mapped_data

        logger.debug(
            f"Label-based fallback triggered for {integration_type} — "
            f"mapped={list(mapped_data.keys())}"
        )

        field_lookup = {str(f.id): f for f in form_fields}
        used_targets = set(mapped_data.keys())
        ft_map = self._INTEGRATION_FIELD_TYPE_MAP.get(integration_type, {})

        for fid, value in sub_data.items():
            if not value:
                continue
            field_def = field_lookup.get(fid)
            if not field_def:
                continue
            normalised_label = field_def.label.strip().lower()
            target = label_map.get(normalised_label)
            if not target and ft_map:
                ft = getattr(field_def.field_type, "value", field_def.field_type)
                target = ft_map.get(ft)
            if target and target not in used_targets:
                mapped_data[target] = value
                used_targets.add(target)

        return mapped_data

    async def _process_membership_interest(
        self,
        submission: FormSubmission,
        integration: Optional[FormIntegration] = None,
        form: Optional[Form] = None,
    ) -> Dict[str, Any]:
        """
        Process a membership interest form submission.
        Maps form fields to prospect fields and auto-creates a
        ProspectiveMember record in the org's default pipeline.

        When *integration* is ``None`` (the direct path via
        ``form.integration_type``), label-based mapping is used as the
        primary strategy — no ``field_mappings`` dict is needed.

        When *integration* is provided (legacy path), its
        ``field_mappings`` are tried first and label-based mapping is
        used as a fallback for any missing required fields.

        Safe to call multiple times for the same submission (e.g. via
        reprocess): if a prospect already exists for this submission it
        is returned without creating a duplicate.
        """
        from loguru import logger

        from app.models.membership_pipeline import ProspectiveMember
        from app.services.membership_pipeline_service import MembershipPipelineService

        sub_data: Dict[str, Any] = form_files.text_answers(submission.data)
        mapped_data: Dict[str, Any] = {}

        # --- Phase 1: field_mappings (legacy path only) ---
        if integration is not None:
            mappings = integration.field_mappings or {}
            for field_id, target_field in mappings.items():
                if field_id in sub_data:
                    mapped_data[target_field] = sub_data[field_id]

        # --- Phase 2: label-based mapping (always runs) ---
        # For the direct path this is the *only* mapping strategy.
        # For the legacy path it fills in anything field_mappings missed.
        form_fields = getattr(form, "fields", None) if form else None
        has_required = (
            mapped_data.get("first_name")
            and mapped_data.get("last_name")
            and mapped_data.get("email")
        )
        if not has_required and form_fields:
            if integration is not None:
                logger.debug(
                    f"Field-ID mapping incomplete for submission {submission.id} — "
                    f"mapped={list(mapped_data.keys())}. "
                    f"Augmenting with label-based mapping."
                )
            field_lookup = {str(f.id): f for f in form_fields}
            used_targets = set(mapped_data.keys())

            for fid, value in sub_data.items():
                if not value:
                    continue
                field_def = field_lookup.get(fid)
                if not field_def:
                    continue
                normalised_label = field_def.label.strip().lower()
                target = MembershipPipelineService._LABEL_MAP.get(normalised_label)
                if not target:
                    ft = getattr(field_def.field_type, "value", field_def.field_type)
                    target = MembershipPipelineService._FIELD_TYPE_MAP.get(ft)
                if target and target not in used_targets:
                    mapped_data[target] = value
                    used_targets.add(target)

            has_required = (
                mapped_data.get("first_name")
                and mapped_data.get("last_name")
                and mapped_data.get("email")
            )

        if not has_required:
            missing = [
                f
                for f in ("first_name", "last_name", "email")
                if not mapped_data.get(f)
            ]
            friendly = {
                "first_name": "First Name",
                "last_name": "Last Name",
                "email": "Email",
            }
            missing_labels = [friendly.get(f, f) for f in missing]
            error_msg = (
                f"Prospect creation skipped — the form submission is "
                f"missing required field(s): {', '.join(missing_labels)}. "
                f"Add or rename form fields so they can be mapped."
            )
            logger.warning(
                f"Membership interest form {submission.id} missing "
                f"required fields: {missing}"
            )
            return {
                "success": False,
                "error": error_msg,
                "mapped_data": mapped_data,
                "prospect_id": None,
                "message": error_msg,
            }

        # ---- Resolve the pipeline that references this form ----
        pipeline_id = await self._resolve_pipeline_for_form(
            str(form.id) if form else str(submission.form_id),
            str(submission.organization_id),
        )

        # ---- Duplicate guard (idempotent for reprocess) ----
        existing_result = await self.db.execute(
            select(ProspectiveMember).where(
                ProspectiveMember.form_submission_id == str(submission.id)
            )
        )
        existing_prospect = existing_result.scalars().first()
        if existing_prospect is not None:
            # If the prospect landed in the wrong pipeline (or none),
            # reassign it to the correct one so reprocessing actually
            # fixes the problem for the user.
            if pipeline_id and str(existing_prospect.pipeline_id or "") != pipeline_id:
                await self._reassign_prospect_pipeline(existing_prospect, pipeline_id)

            # Auto-complete the form_submission step so coordinators
            # can see the original answers and the prospect advances.
            pipeline_service = MembershipPipelineService(self.db)
            await self._complete_form_submission_step(
                pipeline_service,
                existing_prospect,
                submission,
                mapped_data,
                logger,
            )

            return {
                "success": True,
                "mapped_data": mapped_data,
                "prospect_id": str(existing_prospect.id),
                "message": "Prospect already exists for this submission",
            }

        # ---- Create new prospect ----
        try:
            pipeline_service = MembershipPipelineService(self.db)

            # Build metadata from mapped_data but exclude fields that
            # are already stored in dedicated (potentially encrypted)
            # columns.  This avoids duplicating PII in the JSON blob
            # and keeps metadata lean.
            _PII_COLUMNS = {
                "first_name",
                "last_name",
                "email",
                "phone",
                "mobile",
                "date_of_birth",
                "address_street",
                "address_city",
                "address_state",
                "address_zip",
            }
            metadata = {k: v for k, v in mapped_data.items() if k not in _PII_COLUMNS}

            # Guard against excessively large metadata (max 64 KB).
            import json as _json

            metadata_json = _json.dumps(metadata, default=str)
            _MAX_METADATA_BYTES = 65_536
            if len(metadata_json.encode()) > _MAX_METADATA_BYTES:
                logger.warning(
                    f"Metadata for submission {submission.id} exceeds "
                    f"{_MAX_METADATA_BYTES} bytes — truncating to keys "
                    f"only"
                )
                metadata = {k: "(truncated)" for k in metadata}

            prospect_data = {
                "first_name": mapped_data.get("first_name", ""),
                "last_name": mapped_data.get("last_name", ""),
                "email": mapped_data.get("email", ""),
                "phone": mapped_data.get("phone"),
                "mobile": mapped_data.get("mobile"),
                "date_of_birth": mapped_data.get("date_of_birth"),
                "address_street": mapped_data.get("address_street"),
                "address_city": mapped_data.get("address_city"),
                "address_state": mapped_data.get("address_state"),
                "address_zip": mapped_data.get("address_zip"),
                "interest_reason": mapped_data.get("interest_reason"),
                "referral_source": mapped_data.get("referral_source"),
                "form_submission_id": str(submission.id),
                "metadata_": metadata,
            }
            if pipeline_id:
                prospect_data["pipeline_id"] = pipeline_id
            prospect = await pipeline_service.create_prospect(
                organization_id=str(submission.organization_id),
                data=prospect_data,
                created_by=None,  # System-created
                # The submission is stored and its sender thanked.
                hold_when_closed=True,
            )
            prospect_id = str(prospect.id)

            # create_prospect() may return an existing prospect if the
            # email matches an active application (duplicate detection).
            is_duplicate = (
                prospect.form_submission_id
                and prospect.form_submission_id != str(submission.id)
            )
            if is_duplicate:
                logger.info(
                    "Duplicate application on submission {} — existing "
                    "prospect {} returned",
                    submission.id,
                    prospect_id,
                )
                # Still auto-complete the form step for the existing
                # prospect so it advances and stores the form data.
                await self._complete_form_submission_step(
                    pipeline_service,
                    prospect,
                    submission,
                    mapped_data,
                    logger,
                )
                return {
                    "success": True,
                    "mapped_data": mapped_data,
                    "prospect_id": prospect_id,
                    "message": (
                        "Duplicate application detected — an active "
                        "application already exists for this email. "
                        "Notification sent."
                    ),
                }

            logger.info(
                f"Auto-created prospect {prospect_id} from "
                f"form submission {submission.id}"
            )

            # ---- Auto-complete the form_submission pipeline step ----
            # The prospect was just created from this form, so mark the
            # form_submission step as COMPLETED and store the mapped data
            # in action_result so coordinators can review it.
            await self._complete_form_submission_step(
                pipeline_service,
                prospect,
                submission,
                mapped_data,
                logger,
            )

            return {
                "success": True,
                "mapped_data": mapped_data,
                "prospect_id": prospect_id,
                "message": "Prospect auto-created from membership interest form",
            }
        except Exception as e:
            logger.error(
                f"Failed to auto-create prospect from "
                f"form submission {submission.id}: {e}"
            )
            return {
                "success": False,
                "mapped_data": mapped_data,
                "prospect_id": None,
                "message": f"Prospect creation failed: {safe_error_detail(e)}",
            }

    async def _resolve_pipeline_for_form(
        self, form_id: str, organization_id: str
    ) -> Optional[str]:
        """Find the active pipeline whose step references *form_id*.

        When a membership pipeline step is configured with a form as its
        starting point, the step's ``config`` JSON contains
        ``{"form_id": "<uuid>"}``.  This method looks up that step and
        returns the owning pipeline's ID so that prospects created from
        form submissions are assigned to the correct pipeline — not just
        the organisation's default.

        Only active pipelines belonging to *organization_id* are
        considered.  When multiple steps reference the same form the
        most recently created pipeline wins and a warning is logged.

        Returns ``None`` if no step references the form, in which case
        ``create_prospect`` will fall back to the default pipeline.
        """
        from loguru import logger

        from app.models.membership_pipeline import (
            MembershipPipeline,
            MembershipPipelineStep,
        )

        result = await self.db.execute(
            select(MembershipPipelineStep.pipeline_id)
            .join(
                MembershipPipeline,
                MembershipPipelineStep.pipeline_id == MembershipPipeline.id,
            )
            .where(
                MembershipPipeline.organization_id == organization_id,
                MembershipPipeline.is_active.is_(True),
                func.json_unquote(
                    func.json_extract(MembershipPipelineStep.config, "$.form_id")
                )
                == str(form_id),
            )
            .order_by(MembershipPipeline.created_at.desc())
        )
        rows = result.scalars().all()

        if not rows:
            return None

        if len(rows) > 1:
            logger.warning(
                f"Form {form_id} is referenced by steps in "
                f"{len(rows)} active pipelines — using the most "
                f"recently created: {rows[0]}"
            )

        return str(rows[0])

    async def _reassign_prospect_pipeline(
        self, prospect: "ProspectiveMember", pipeline_id: str
    ) -> None:
        """Move an existing prospect to a different pipeline.

        This is used when reprocessing a form submission whose prospect
        was originally created in the wrong pipeline (e.g. because the
        pipeline_id resolution was missing).

        The entire operation runs inside a SAVEPOINT so that a failure
        in any step rolls back all changes atomically rather than
        leaving the prospect in an inconsistent state.

        Steps:
        1. Delete old step-progress records
        2. Update the prospect's pipeline_id and current_step_id
        3. Initialize new step-progress records for the target pipeline
        """
        from loguru import logger

        from app.models.membership_pipeline import ProspectStepProgress
        from app.services.membership_pipeline_service import MembershipPipelineService

        old_pipeline_id = prospect.pipeline_id
        logger.info(
            f"Reassigning prospect {prospect.id} from pipeline "
            f"{old_pipeline_id} to {pipeline_id}"
        )

        async with self.db.begin_nested():
            # 1. Remove old step-progress records
            await self.db.execute(
                delete(ProspectStepProgress).where(
                    ProspectStepProgress.prospect_id == str(prospect.id)
                )
            )

            # 2. Resolve the first step of the new pipeline
            pipeline_service = MembershipPipelineService(self.db)
            first_step_id = await pipeline_service._get_first_step_id(pipeline_id)

            if not first_step_id:
                raise ValueError(
                    f"Pipeline {pipeline_id} has no steps — cannot "
                    f"reassign prospect {prospect.id}"
                )

            # 3. Update the prospect
            prospect.pipeline_id = pipeline_id
            prospect.current_step_id = first_step_id

            # 4. Initialize step progress for the new pipeline
            await pipeline_service._initialize_step_progress(
                prospect.id, pipeline_id, first_step_id
            )

            await self.db.flush()

    async def _complete_form_submission_step(
        self,
        pipeline_service: Any,
        prospect: Any,
        submission: FormSubmission,
        mapped_data: Dict[str, Any],
        logger: Any,
    ) -> None:
        """Record a form submission against its pipeline stage, and advance.

        After ``create_prospect()`` the prospect exists and its first step is
        ``IN_PROGRESS``, but nothing has told the pipeline the form was
        actually submitted. This finds the ``form_submission`` step whose
        ``config.form_id`` matches, stores the mapped answers on its progress
        row so coordinators can review them, and — when the stage opts in —
        completes it through ``complete_step``.

        Three things this used to get wrong, all of them because it wrote the
        progress row by hand and called the private ``_advance_current_step``
        rather than going through the one progression path:

        **It never checked the applicant was on the stage it completed.** It
        resolved the stage from the *form*, so a second submission of the
        interest form found stage one and advanced the applicant to stage two
        — from wherever they actually were. An applicant at the membership
        vote was dragged back to the welcome email. The ``COMPLETED`` early
        return hid this for most applicants, but it is an equality check
        against one status: ``SKIPPED`` falls through, and a coordinator who
        un-ticks Required and skips a paper-form stage leaves exactly that.
        The public form endpoint runs this same path, so anyone who knew an
        applicant's email could move them.

        **It bypassed every guard.** No ``_assert_movable``, no stage gate, no
        row lock, and no activity-log entry — the one advance in this system
        that moved an applicant leaving no audit trail.

        **It ignored ``auto_advance``.** The stage builder's "Auto-advance when
        form is submitted" box did nothing here, and the path that does read it
        (``_auto_advance_pipeline_step``) only ever matches the submission that
        *created* the prospect, so on any later form stage it is unreachable.
        Between them the box decided nothing in either direction: ticked or
        un-ticked, the applicant advanced (CLAUDE.md Pitfall #19).

        ``auto_advance`` absent means advance, and that is deliberate: the box
        writes the key only once somebody toggles it, and the seeded
        "Standard Membership Pipeline" stores no config at all — so reading a
        missing key as "off" would strand every existing installation's
        applicants on their first stage at upgrade. Only an explicit ``false``
        holds them (Pitfall #19's "absence must mean current behaviour").
        """
        from app.models.membership_pipeline import (
            MembershipPipelineStep,
            PipelineStepType,
            StepProgressStatus,
        )

        if not prospect.pipeline_id:
            return

        form_id = str(submission.form_id)

        # Find the form_submission step that references this form.
        steps_result = await self.db.execute(
            select(MembershipPipelineStep).where(
                MembershipPipelineStep.pipeline_id == str(prospect.pipeline_id),
                MembershipPipelineStep.step_type == PipelineStepType.FORM_SUBMISSION,
            )
        )
        form_steps = steps_result.scalars().all()

        target_step = None
        for step in form_steps:
            config = step.config or {}
            if config.get("form_id") == form_id:
                target_step = step
                break

        if not target_step:
            logger.debug(
                f"No form_submission step referencing form {form_id} in "
                f"pipeline {prospect.pipeline_id} — skipping auto-complete"
            )
            return

        answers = {
            "form_submission_id": str(submission.id),
            "form_id": form_id,
            "mapped_data": mapped_data,
            "answers_submitted_at": (
                submission.submitted_at.isoformat() if submission.submitted_at else None
            ),
        }

        # The applicant has to be *on* this stage for a submission to complete
        # it. Anywhere else, the answers are still worth storing — a
        # re-submission is something the coordinator should be able to read —
        # but they are not a reason to move anybody.
        if str(prospect.current_step_id or "") != str(target_step.id):
            await self._store_form_answers(prospect, target_step, answers)
            logger.info(
                f"Stored form submission {submission.id} against step "
                f"{target_step.id} for prospect {prospect.id}, which is not "
                f"their current stage — recorded without advancing"
            )
            return

        progress = await self._locked_progress(prospect, target_step)

        if progress is not None and progress.status == StepProgressStatus.COMPLETED:
            # Already done (e.g. reprocess) — refresh the stored answers but
            # do not re-advance.
            progress.action_result = merge_form_answers(progress.action_result, answers)
            logger.debug(
                f"Form step {target_step.id} already completed for "
                f"prospect {prospect.id} — updated action_result only"
            )
            return

        if not (target_step.config or {}).get("auto_advance", True):
            await self._store_form_answers(prospect, target_step, answers)
            logger.info(
                f"Recorded form submission {submission.id} for prospect "
                f"{prospect.id} without advancing — auto-advance is off on "
                f"step {target_step.id}"
            )
            return

        # One progression path: complete_step applies the status guard, the
        # stage gates, the row lock and the audit entry, and refuses a step
        # that is not the applicant's current one.
        try:
            await pipeline_service.complete_step(
                prospect_id=str(prospect.id),
                organization_id=str(prospect.organization_id),
                step_id=str(target_step.id),
                # No user did this. `completed_by` lands on two nullable FKs
                # to users.id, so a descriptive sentinel is not a free-text
                # label — it fails the constraint and loses the advance.
                completed_by=None,
                notes="Auto-completed: form submitted",
                action_result=merge_form_answers(
                    progress.action_result if progress is not None else None,
                    answers,
                ),
                automated=True,
            )
        except ValueError as e:
            # A stage gate or the status guard refused it — an applicant put
            # on hold, say. Ordinary, not a fault. complete_step raises before
            # writing anything, so store the answers here instead: the
            # submission is still the coordinator's to read, and they advance
            # once the stage is satisfied.
            logger.info(
                f"Form submission recorded for prospect {prospect.id}; "
                f"stage {target_step.id} not advanced: {e}"
            )
            await self._store_form_answers(prospect, target_step, answers)
            return
        except Exception as e:
            logger.warning(
                f"Failed to advance prospect {prospect.id} past "
                f"step {target_step.id}: {e}"
            )
            return

        logger.info(
            f"Auto-completed form_submission step {target_step.id} for "
            f"prospect {prospect.id} (submission {submission.id})"
        )

    async def _store_form_answers(
        self, prospect: Any, step: Any, answers: Dict[str, Any]
    ) -> None:
        """Add a submission's mapped answers to its stage's progress row.

        Used on every path that records a submission without completing the
        stage. Reassigns rather than mutating in place so SQLAlchemy sees the
        JSON column change (CLAUDE.md Pitfall #12), and creates the row when
        the applicant reached the stage before it existed.
        """
        progress = await self._locked_progress(prospect, step)
        if progress is None:
            return
        progress.action_result = merge_form_answers(progress.action_result, answers)

    async def _locked_progress(self, prospect: Any, step: Any) -> Any:
        """The applicant's progress row on *step*, locked and read afresh.

        Two submissions for one applicant can arrive together, and each adds
        to the answers already there: read without the lock, one set would
        overwrite the other. The applicant is locked first, the order
        ``complete_step`` takes them in.
        """
        from app.models.membership_pipeline import (
            ProspectiveMember,
            ProspectStepProgress,
        )

        await self.db.execute(
            select(ProspectiveMember.id)
            .where(
                ProspectiveMember.id == str(prospect.id),
                ProspectiveMember.organization_id == str(prospect.organization_id),
            )
            .with_for_update()
        )
        result = await self.db.execute(
            select(ProspectStepProgress)
            .where(
                ProspectStepProgress.prospect_id == str(prospect.id),
                ProspectStepProgress.step_id == str(step.id),
            )
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        return result.scalars().first()

    async def _entity_in_org(
        self, model: Any, entity_id: Any, organization_id: Any
    ) -> bool:
        """Whether a row of ``model`` with ``entity_id`` exists in the org.

        Used to validate submitter-mapped foreign-key ids (member/item/event)
        before a cross-module integration write — a public/authenticated form
        submitter otherwise controls these ids and could target another org's
        rows (assign an item to a foreign user, RSVP to a foreign event).
        """
        if not entity_id:
            return False
        result = await self.db.execute(
            select(model.id).where(
                model.id == str(entity_id),
                model.organization_id == str(organization_id),
            )
        )
        return result.scalar_one_or_none() is not None

    async def _process_equipment_assignment(
        self,
        submission: FormSubmission,
        integration: Optional[FormIntegration] = None,
        form: Optional[Form] = None,
    ) -> Dict[str, Any]:
        """
        Process an equipment assignment form submission.
        Maps form data to inventory assignment fields for processing.
        """
        # Also reached by an officer re-running an old submission, so the
        # submission itself is checked and not only the form's settings.
        if not submission.submitted_by:
            return {"success": False, "error": EQUIPMENT_FORM_SIGN_IN_ERROR}

        sub_data: Dict[str, Any] = form_files.text_answers(submission.data)
        mapped_data: Dict[str, Any] = {}

        if integration is not None:
            mappings = integration.field_mappings or {}
            for field_id, target_field in mappings.items():
                if field_id in sub_data:
                    mapped_data[target_field] = sub_data[field_id]

        # Label-based mapping — primary path when integration is None,
        # fallback when field_mappings are stale.
        if not (mapped_data.get("member_id") and mapped_data.get("item_id")):
            mapped_data = self._apply_label_fallback(
                IntegrationType.EQUIPMENT_ASSIGNMENT, mapped_data, sub_data, form
            )

        # Validate required fields for equipment assignment
        missing = [f for f in ("member_id", "item_id") if not mapped_data.get(f)]
        if missing:
            return {
                "success": False,
                "error": (
                    f"Equipment assignment missing required mapping(s): "
                    f"{', '.join(missing)}"
                ),
            }

        # The member_id / item_id are submitter-mapped — validate both belong to
        # the submission's org before the cross-module write, so a submitter
        # can't assign an in-org item to a foreign user (the inventory service
        # scopes item_id by org but not user_id).
        from app.models.inventory import InventoryItem

        # Gear goes only to a current member (pitfall #32): a text field or an
        # API caller can name a departed member's id, which the member search
        # would never have offered.
        current_member = await self.db.execute(
            select(User.id).where(
                User.id == str(mapped_data["member_id"]),
                User.organization_id == str(submission.organization_id),
                User.status.in_(ACTIVE_ACCOUNT_STATUSES),
                User.deleted_at.is_(None),
            )
        )
        if current_member.scalar_one_or_none() is None:
            return {
                "success": False,
                "error": "Assigned member is not a current member of this organization",
            }
        if not await self._entity_in_org(
            InventoryItem, mapped_data["item_id"], submission.organization_id
        ):
            return {
                "success": False,
                "error": "Item is not in this organization",
            }

        # Try to perform the assignment via the inventory service
        try:
            from app.services.inventory_service import InventoryService

            inventory_service = InventoryService(self.db)
            # The assignment is committed with the submission's
            # integration_processed marker, by `_process_integrations`, not on
            # its own: a repeat under the same submission key re-runs the
            # integrations of a submission still marked unprocessed, so an
            # assignment that outlived a failed final commit would be made
            # again (pitfall #36). The savepoint confines a failed write to
            # this integration, so the others' results can still be recorded.
            async with self.db.begin_nested():
                assignment, error = await inventory_service.assign_item_to_user(
                    item_id=mapped_data["item_id"],
                    user_id=mapped_data["member_id"],
                    organization_id=submission.organization_id,
                    assigned_by=submission.submitted_by or mapped_data["member_id"],
                    reason=mapped_data.get("reason", "Assigned via form submission"),
                    commit=False,
                )

            if error:
                return {"success": False, "error": sanitize_error_message(error)}

            return {
                "success": True,
                "assignment_id": str(assignment.id) if assignment else None,
                "message": "Equipment assigned successfully",
            }
        except ImportError:
            return {
                "success": False,
                "error": "Inventory service not available",
            }
        except Exception as e:
            return {"success": False, "error": safe_error_detail(e)}

    async def _process_event_registration(
        self,
        submission: FormSubmission,
        integration: Optional[FormIntegration] = None,
        form: Optional[Form] = None,
        override_phase_gate: bool = False,
    ) -> Dict[str, Any]:
        """
        Process a public event registration form submission.
        Registers a signed-in member through the RSVP service, or stores
        registration data for admin review.

        The RSVP service commits, so ``_process_integrations`` runs this after
        every other integration.
        """
        sub_data: Dict[str, Any] = form_files.text_answers(submission.data)
        mapped_data: Dict[str, Any] = {}

        if integration is not None:
            mappings = integration.field_mappings or {}
            for field_id, target_field in mappings.items():
                if field_id in sub_data:
                    mapped_data[target_field] = sub_data[field_id]

        # Label-based mapping — primary path when integration is None,
        # fallback when field_mappings are stale.
        if not mapped_data.get("event_id"):
            mapped_data = self._apply_label_fallback(
                IntegrationType.EVENT_REGISTRATION, mapped_data, sub_data, form
            )

        event_id = mapped_data.get("event_id")
        if not event_id:
            return {
                "success": False,
                "error": "event_id mapping is required for event registration",
            }

        # A signed-in member is registered the way the RSVP screen registers
        # them (FORM2-3), so a form cannot get round a deadline, a full event,
        # the waitlist or an event that takes no answers.
        if submission.submitted_by:
            from app.models.event import EventRSVP
            from app.schemas.event import RSVPCreate
            from app.services.event_service import PHASE_GATE_PREFIX, EventService

            already = await self.db.scalar(
                select(EventRSVP.id).where(
                    EventRSVP.event_id == str(event_id),
                    EventRSVP.user_id == str(submission.submitted_by),
                    EventRSVP.organization_id == str(submission.organization_id),
                )
            )
            answer: Dict[str, Any] = {"status": "going"}
            if mapped_data.get("notes"):
                answer["notes"] = html_lib.unescape(str(mapped_data["notes"]))
            elif already is None:
                answer["notes"] = "Registered via form"
            rsvp, error = await EventService(self.db).create_or_update_rsvp(
                event_id=str(event_id),
                user_id=str(submission.submitted_by),
                rsvp_data=RSVPCreate(**answer),
                organization_id=str(submission.organization_id),
                override=override_phase_gate,
            )
            if error and error.startswith(PHASE_GATE_PREFIX):
                return {
                    "success": False,
                    "warning_type": "phase_gate",
                    "error": error[len(PHASE_GATE_PREFIX) :],
                }
            if error or rsvp is None:
                return {
                    "success": False,
                    "error": error or "The registration could not be saved.",
                }
            rsvp_status = getattr(rsvp.status, "value", rsvp.status)
            if rsvp_status == "waitlisted":
                message = "The event is full, so the member was put on its waitlist"
            elif already is not None:
                message = "Member RSVP updated via form registration"
            else:
                message = "Member RSVP created via form registration"
            return {
                "success": True,
                "rsvp_id": str(rsvp.id),
                "rsvp_status": rsvp_status,
                "message": message,
            }
        else:
            # Public/anonymous submission — store for admin review
            return {
                "success": True,
                "mapped_data": mapped_data,
                "message": "Event registration recorded for admin review",
            }

    @staticmethod
    async def _public_request_slot_refused(
        submission: FormSubmission, limit: int
    ) -> bool:
        """Spend one daily public-request slot for *submission*, at most once.

        A repeat under the same submission key re-runs the public gates
        (``_answer_repeat``), because the first attempt may have died before
        reaching them. The slot is the one gate that must not be applied twice:
        the INCR is not undone when the first attempt's transaction rolls back,
        so a second reservation would spend another slot and could refuse the
        very request that already holds one. A marker keyed on the submission
        records that it holds a slot, and is written only once the INCR was
        within the limit, so a refused attempt leaves nothing that lets a
        repeat skip the check. A crash between the two spends a second slot,
        which errs toward the ceiling rather than past it.
        """
        from app.core.cache import cache_manager

        marker = f"daily_cap_slot:pub_event_request:{submission.id}"
        client = cache_manager.redis_client if cache_manager.is_connected else None
        if client is not None:
            try:
                if await client.exists(marker):
                    return False
            except Exception as exc:
                logger.warning(
                    "Public request slot marker unreadable for submission {}: {}",
                    submission.id,
                    type(exc).__name__,
                )
        if await daily_cap_exceeded(
            f"pub_event_request:{submission.organization_id}", limit
        ):
            return True
        if client is not None:
            try:
                # Outlives the cap key's ~26h window, so a repeat inside that
                # window can never be charged again.
                await client.set(marker, "1", ex=93600)
            except Exception as exc:
                logger.warning(
                    "Public request slot marker not written for submission {}: {}",
                    submission.id,
                    type(exc).__name__,
                )
        return False

    async def _filed_event_request_id(
        self, submission: FormSubmission, *, current: bool = False
    ) -> Optional[str]:
        """The id of the event request *submission* already filed, if any.

        ``current`` makes it a locking read. After a duplicate-key error the
        row that caused it was committed by another transaction, and under
        InnoDB's REPEATABLE READ a plain SELECT answers from this
        transaction's earlier snapshot, which can predate that commit
        (pitfall #27); a locking read sees the committed row.
        """
        from app.models.event_request import EventRequest

        query = (
            select(EventRequest.id)
            .where(
                EventRequest.form_submission_id == str(submission.id),
                EventRequest.organization_id == str(submission.organization_id),
            )
            .limit(1)
        )
        if current:
            query = query.with_for_update()
        return await self.db.scalar(query)

    @staticmethod
    def _already_filed_result(event_request_id: str) -> Dict[str, Any]:
        return {
            "success": True,
            "event_request_id": event_request_id,
            "message": "Event request already created from this submission",
        }

    async def _process_event_request(
        self,
        submission: FormSubmission,
        integration: Optional[FormIntegration] = None,
        form: Optional[Form] = None,
        is_public: bool = False,
    ) -> Dict[str, Any]:
        """
        Process an event request form submission.
        Creates an EventRequest record for coordinator review.
        """
        from app.models.event_request import (
            EventRequest,
            EventRequestActivity,
            EventRequestStatus,
        )
        from app.services.event_request_service import (
            apply_default_assignee,
            clamp_text_fields,
            get_pipeline_settings,
            lead_time_error,
            normalize_request_preferences,
            parse_audience_size,
            public_daily_limit,
            send_request_notification,
        )

        # A submission files one request. Running its integrations again —
        # the Reprocess button, or a keyed retry finishing what a failed
        # attempt left — must not file a second and send the requester and
        # the coordinator the same emails again: the request it already made
        # is the result. A first run looks too, because it is not always
        # first to file: a membership-interest integration commits on its own
        # and so releases the submission's row lock, and a retry can take the
        # lock and file the request while this run is between the two. The
        # lookup answers the common case; the unique key on
        # form_submission_id catches two runs racing past it (below).
        already_filed = await self._filed_event_request_id(submission)
        if already_filed:
            return self._already_filed_result(already_filed)

        sub_data: Dict[str, Any] = form_files.text_answers(submission.data)
        mapped_data: Dict[str, Any] = {}

        if integration is not None:
            mappings = integration.field_mappings or {}
            for field_id, target_field in mappings.items():
                if field_id in sub_data:
                    mapped_data[target_field] = sub_data[field_id]

        # Label-based mapping — primary path when integration is None,
        # fallback when field_mappings are stale.
        if not (mapped_data.get("contact_name") and mapped_data.get("contact_email")):
            mapped_data = self._apply_label_fallback(
                IntegrationType.EVENT_REQUEST, mapped_data, sub_data, form
            )

        # Trimmed to the column widths here, above the daily-allowance INCR
        # below: an over-long value is a DataError at flush, and the allowance
        # would already be spent (same shape as the audience-size parse).
        mapped_data = clamp_text_fields(mapped_data)

        contact_name = mapped_data.get("contact_name", "")
        contact_email = mapped_data.get("contact_email", "")
        if not contact_name or not contact_email:
            missing = [
                f for f in ("contact_name", "contact_email") if not mapped_data.get(f)
            ]
            return {
                "success": False,
                "error": (
                    f"Event request missing required mapping(s): {', '.join(missing)}"
                ),
            }

        org = await self.db.scalar(
            select(Organization).where(
                Organization.id == str(submission.organization_id)
            )
        )
        pipeline = get_pipeline_settings(org)

        # Public intake is opt-in, and it is opt-in on every path. The toggle
        # shipped read by the JSON endpoint alone, so a department that turned
        # it off kept receiving requests through the form its own settings
        # screen generated — the switch said one thing and the pipeline did
        # another (CLAUDE.md pitfall #19).
        #
        # The submission itself is already stored and stays stored: it arrived
        # before this decision and a member of the public wrote it. What the
        # refusal withholds is the pipeline row, the auto-assignment and the
        # acknowledgement email. The reason lands on `integration_result`, which
        # the Forms submission detail shows the coordinator.
        if is_public and not pipeline.get("accept_public_requests", False):
            return {"success": False, "error": self.EVENT_REQUEST_CLOSED_ERROR}

        # A date picker submits a calendar date ("2026-09-10"), and the column
        # is a calendar date (owner decision, 2026-11-20), so the day is stored
        # as written. It used to be anchored to midnight in the department's
        # timezone and written to a DATETIME, which has no zone: the wall clock
        # was kept and the offset dropped, the value was read back as UTC
        # midnight, and the coordinator saw the evening before.
        def _parse_request_date(value: Any) -> Optional[date]:
            """Best-effort ISO parse for the requester's date preferences —
            a malformed date must not fail the whole request."""
            if not value:
                return None
            text = str(value).strip()
            try:
                # A value carrying a time is still the day written in it.
                return datetime.fromisoformat(text.replace("Z", "+00:00")).date()
            except ValueError:
                return None

        preferred_start = _parse_request_date(mapped_data.get("preferred_date_start"))
        # Parsed here rather than at the model build below: the normalizer and
        # the lead-time gate both need it, and a latest-only range is still a
        # named date.
        preferred_end = _parse_request_date(mapped_data.get("preferred_date_end"))

        # A department may rename its own form's <select> options, so what
        # arrives here is not guaranteed to be one of the values every reader is
        # written against. The same write-side authority the JSON endpoint uses
        # settles them (CLAUDE.md pitfall #20) — clamping rather than refusing,
        # because a stored public enquiry is not worth losing over a preference
        # field the requester never sees again.
        settled = normalize_request_preferences(
            org,
            {
                "outreach_type": mapped_data.get("outreach_type", "other"),
                "date_flexibility": mapped_data.get("date_flexibility", "flexible"),
                "venue_preference": mapped_data.get(
                    "venue_preference", "their_location"
                ),
                "preferred_time_of_day": mapped_data.get(
                    "preferred_time_of_day", "flexible"
                ),
                "preferred_date_start": preferred_start,
                "preferred_date_end": preferred_end,
            },
            form_outreach_types=self._mapped_field_options(
                IntegrationType.EVENT_REQUEST, "outreach_type", integration, form
            ),
        )
        date_flexibility = settled["date_flexibility"]

        # Parsed here, above the daily-cap INCR below, and leniently.
        #
        # The generated form asks for "Expected Audience Size" as a TEXT field,
        # so "about twenty" is a perfectly ordinary answer from a member of the
        # public. Calling int() on it inside the write block raised, the outer
        # handler turned that into a failed integration — and the allowance slot
        # had already been spent, so repeating one unparseable answer could
        # exhaust the department's whole day of requests without storing a
        # single one. Both halves are fixed: nothing fallible is left below the
        # counter, and an answer that is not a number costs the field rather
        # than the enquiry (same contract as `_parse_request_date` above).
        audience_size = parse_audience_size(mapped_data.get("audience_size"))

        # The department's minimum notice applies to every intake path, but a
        # form submission has already been accepted by the time we get here —
        # dropping the request would lose a community enquiry behind a success
        # page nobody can appeal. So it is flagged for the coordinator instead
        # of refused, which is the difference between this path and the JSON
        # endpoint, where the submitter is still there to be told and can pick
        # another date.
        lead_warning = lead_time_error(
            pipeline,
            date_flexibility,
            preferred_start,
            today=org_today(org),
            preferred_date_end=preferred_end,
        )

        # The department's daily ceiling for public event requests, applied here
        # for the same reason the JSON endpoint applies it: without it the
        # pipeline's own limit was enforced on one intake path and not the other,
        # so a published form was the way around it.
        #
        # Placed below every rejection above and immediately before the write,
        # because `daily_cap_exceeded` is an atomic Redis INCR — asking the
        # question spends an allowance slot. A rejection that ran after it would
        # let refused traffic burn the ceiling that exists to protect legitimate
        # submitters (the EV-19 ordering, same shape).
        if is_public and await self._public_request_slot_refused(
            submission, public_daily_limit(pipeline)
        ):
            return {"success": False, "error": self.EVENT_REQUEST_DAILY_CAP_ERROR}

        try:
            event_request = EventRequest(
                organization_id=submission.organization_id,
                contact_name=contact_name,
                contact_email=contact_email,
                contact_phone=mapped_data.get("contact_phone"),
                organization_name=mapped_data.get("organization_name"),
                outreach_type=settled["outreach_type"],
                description=mapped_data.get("description", "Submitted via form"),
                date_flexibility=date_flexibility,
                preferred_timeframe=mapped_data.get("preferred_timeframe"),
                preferred_date_start=preferred_start,
                preferred_date_end=preferred_end,
                preferred_time_of_day=settled["preferred_time_of_day"],
                audience_size=audience_size,
                age_group=mapped_data.get("age_group"),
                venue_preference=settled["venue_preference"],
                venue_address=mapped_data.get("venue_address"),
                special_requests=mapped_data.get("special_requests"),
                status=EventRequestStatus.SUBMITTED,
                reviewer_notes=(
                    f"Short notice: {lead_warning}" if lead_warning else None
                ),
                form_submission_id=str(submission.id),
                ip_address=submission.ip_address,
            )
            # The savepoint confines a lost race to this insert: the other run
            # has filed the request, which is then the result, and the rest of
            # this run's integrations and its final commit go ahead.
            try:
                async with self.db.begin_nested():
                    self.db.add(event_request)
                    await self.db.flush()
            except IntegrityError:
                filed = await self._filed_event_request_id(submission, current=True)
                if filed is None:
                    raise
                return self._already_filed_result(filed)

            activity = EventRequestActivity(
                request_id=event_request.id,
                action="submitted",
                new_status=EventRequestStatus.SUBMITTED.value,
                notes="Request submitted via public form",
            )
            self.db.add(activity)

            if lead_warning:
                self.db.add(
                    EventRequestActivity(
                        request_id=event_request.id,
                        action="lead_time_warning",
                        notes=lead_warning,
                        details={
                            "min_lead_time_days": pipeline.get("min_lead_time_days"),
                        },
                    )
                )

            # Auto-assignment and the acknowledgement/coordinator emails belong
            # to intake, not to one intake endpoint. Without these, a request
            # arriving through the department's own published form sat
            # unassigned and unannounced until somebody happened to open the
            # requests board — while the same request sent to the JSON endpoint
            # was assigned and emailed immediately.
            await apply_default_assignee(self.db, event_request, pipeline)
            await self.db.flush()
            if org is not None:
                # Queued, not sent. The request is only flushed at this point —
                # `_process_integrations` commits after this returns, and
                # `submit_public_form` rolls back if that fails. Sending here
                # meant a deadlock on that commit (which the caller's own
                # comment says can happen, and is why integration processing
                # sits outside its retry loop) left the requester holding "we
                # have received your request" for a row that no longer exists,
                # and the coordinator an assignment for nothing.
                self._defer_until_committed(
                    lambda: send_request_notification(
                        self.db, event_request, "on_submitted", org
                    )
                )

            # `status_token` is deliberately excluded: this dict is persisted to
            # submission.integration_result, which FormSubmissionResponse
            # serializes back to every forms.manage admin (get_submission,
            # list_submissions, reprocess_submission_integrations) and to the
            # authenticated submit_form caller — a broader audience than
            # events.manage, which is the permission that actually gates the
            # event-request admin surface. The token is a bearer credential:
            # KNOWN_LIMITATIONS.md documents that it is meant to reach a
            # requester only via a coordinator's "Copy status link" control in
            # Events -> Requests (events.manage), never auto-emailed or
            # surfaced elsewhere. Leaking it here would let any forms.manage
            # holder view and self-service-cancel an event request without
            # holding events.manage.
            return {
                "success": True,
                "event_request_id": event_request.id,
                "message": "Event request created for coordinator review",
            }
        except Exception as e:
            return {"success": False, "error": safe_error_detail(e)}

    # ============================================
    # Member Lookup
    # ============================================

    async def search_members(
        self,
        organization_id: UUID | str,
        query: str,
        limit: int = 20,
        contact_policy: Optional[ContactPolicy] = None,
    ) -> List[Dict[str, Any]]:
        """Search members by name, membership number, or email for member_lookup fields.

        The email column is disclosed only as *contact_policy* allows — the
        organisation's ceiling and the member's own profile-visibility choice.
        Without a policy the email is withheld: a caller that has not decided
        who may see it must not show it by default.

        Matching on email is allowed only when the policy discloses email
        unconditionally (a members-manager under a ceiling that allows it).
        Otherwise a hit on a hidden address would confirm it to the caller
        even with the column blanked, and the lookup would be an oracle for
        exactly what the member chose to keep from colleagues.
        """
        search_term = like_pattern(query)
        matchers = [
            User.first_name.ilike(search_term, escape=LIKE_ESCAPE_CHAR),
            User.last_name.ilike(search_term, escape=LIKE_ESCAPE_CHAR),
            User.membership_number.ilike(search_term, escape=LIKE_ESCAPE_CHAR),
            func.concat(User.first_name, " ", User.last_name).ilike(
                search_term, escape=LIKE_ESCAPE_CHAR
            ),
            # A member is looked up by the name they go by as often as by
            # their legal one ("Terry Heather" for John Terry Heather). CONCAT
            # with a NULL preferred_name is NULL, which simply never matches.
            User.preferred_name.ilike(search_term, escape=LIKE_ESCAPE_CHAR),
            func.concat(User.preferred_name, " ", User.last_name).ilike(
                search_term, escape=LIKE_ESCAPE_CHAR
            ),
        ]
        if (
            contact_policy is not None
            and contact_policy.show_email
            and not contact_policy.honor_member_choice
        ):
            # The address is encrypted at rest, so only a complete address can
            # match, through its fingerprint.
            matchers.append(User.email_hash.in_(email_fingerprints(query)))
        result = await self.db.execute(
            select(User)
            .where(User.organization_id == str(organization_id))
            .where(User.status.in_(ACTIVE_ACCOUNT_STATUSES))
            .where(or_(*matchers))
            .order_by(User.last_name, User.first_name)
            .limit(limit)
        )
        users = result.scalars().all()

        return [
            {
                "id": str(u.id),
                "first_name": u.first_name or "",
                "last_name": u.last_name or "",
                "full_name": f"{u.first_name or ''} {u.last_name or ''}".strip(),
                "preferred_name": u.preferred_name,
                "display_name": u.display_name,
                "membership_number": u.membership_number,
                "rank": u.rank,
                "station": u.station,
                "email": contact_policy.email_for(u) if contact_policy else None,
            }
            for u in users
        ]

    # ============================================
    # Summary & Reporting
    # ============================================

    async def get_summary(self, organization_id: UUID | str) -> Dict[str, Any]:
        """Get forms summary statistics"""
        # Total forms (non-template)
        org_id_str = str(organization_id)
        total_result = await self.db.execute(
            select(func.count(Form.id))
            .where(Form.organization_id == org_id_str)
            .where(Form.is_template.is_(False))
        )
        total_forms = total_result.scalar()

        # Published forms
        published_result = await self.db.execute(
            select(func.count(Form.id))
            .where(Form.organization_id == org_id_str)
            .where(Form.status == FormStatus.PUBLISHED)
            .where(Form.is_template.is_(False))
        )
        published_forms = published_result.scalar()

        # Draft forms
        draft_result = await self.db.execute(
            select(func.count(Form.id))
            .where(Form.organization_id == org_id_str)
            .where(Form.status == FormStatus.DRAFT)
            .where(Form.is_template.is_(False))
        )
        draft_forms = draft_result.scalar()

        # Public forms
        public_result = await self.db.execute(
            select(func.count(Form.id))
            .where(Form.organization_id == org_id_str)
            .where(Form.is_public.is_(True))
            .where(Form.is_template.is_(False))
        )
        public_forms = public_result.scalar()

        # Total submissions
        total_subs_result = await self.db.execute(
            select(func.count(FormSubmission.id)).where(
                FormSubmission.organization_id == org_id_str
            )
        )
        total_submissions = total_subs_result.scalar()

        # Submissions this month
        # The department's month, bounded at its local midnight.
        tz = await resolve_scheduling_timezone(self.db, org_id_str)
        month_start = local_day_start_utc(today_in(tz).replace(day=1), tz)
        month_subs_result = await self.db.execute(
            select(func.count(FormSubmission.id))
            .where(FormSubmission.organization_id == org_id_str)
            .where(FormSubmission.submitted_at >= month_start)
        )
        submissions_this_month = month_subs_result.scalar()

        return {
            "total_forms": total_forms,
            "published_forms": published_forms,
            "draft_forms": draft_forms,
            "total_submissions": total_submissions,
            "submissions_this_month": submissions_this_month,
            "public_forms": public_forms,
        }
