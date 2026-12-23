"""
Shift evaluation templates

A department's own evaluation forms — the paper "EMT Shift Evaluation" a
preceptor fills out, rebuilt as data so training officers can change the
wording, the scale and the rules without a release.

A template is chosen two ways. A training program names one, so a member
enrolled in that program is evaluated on it ("a driver candidate gets the
driver evaluation"). The department may also name one in its training settings
as the general form, used for members in no program who sat in one of the
template's ``evaluated_seats``.

The JSON columns hold one canonical shape each, settled by the Pydantic
schemas in ``app/schemas/shift_evaluation.py`` on every write (Pitfall #20).
An evaluation records a copy of the template it was filled out on, so editing
a template never rewrites a submitted evaluation.
"""

import hashlib
from datetime import date, datetime
from typing import Any, Optional

from sqlalchemy import (
    JSON,
    Boolean,
    Date,
    DateTime,
    Float,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column
from sqlalchemy.sql import func

from app.core.database import Base
from app.core.encrypted_types import EncryptedJSON, EncryptedText
from app.core.utils import generate_uuid

#: Who fills out an evaluation on this template. Only the shift officer for
#: now; stored as a value rather than implied so another rule can be added
#: without a migration.
EVALUATOR_RULES: tuple[str, ...] = ("shift_officer",)
DEFAULT_EVALUATOR_RULE = EVALUATOR_RULES[0]

#: The figures a template may ask for under "Shift Statistics".
STATISTIC_KEYS: tuple[str, ...] = ("calls", "transports", "refusals")

#: How the department uses its general form. NULL on the settings row reads as
#: "off", so an installation that never chose one evaluates nobody new.
GENERAL_EVALUATION_MODES: tuple[str, ...] = ("off", "optional", "required")
DEFAULT_GENERAL_EVALUATION_MODE = GENERAL_EVALUATION_MODES[0]


class ShiftEvaluationTemplate(Base):
    """One evaluation form a department has defined."""

    __tablename__ = "shift_evaluation_templates"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
    )

    name: Mapped[str] = mapped_column(String(200), nullable=False)
    description: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    is_active: Mapped[bool] = mapped_column(
        Boolean, default=True, server_default="1", nullable=False
    )
    # Bumped on every saved edit. An evaluation stores the version it was
    # filled out on beside its copy of the template.
    version: Mapped[int] = mapped_column(
        Integer, default=1, server_default="1", nullable=False
    )

    # [{"value": 1, "label": "Unsatisfactory"}, ...] ascending by value.
    scale: Mapped[list[dict[str, Any]]] = mapped_column(JSON, nullable=False)
    allow_not_applicable: Mapped[bool] = mapped_column(
        Boolean, default=True, server_default="1", nullable=False
    )
    not_applicable_label: Mapped[str] = mapped_column(
        String(100),
        default="Not Observed",
        server_default="Not Observed",
        nullable=False,
    )
    # A rating at or below this value needs a comment. NULL: never required by
    # rating (an item may still require one always).
    comment_required_at_or_below: Mapped[Optional[int]] = mapped_column(
        Integer, nullable=True
    )

    # [{"key", "label", "type": "text"|"choice", "options": [...], "required"}]
    header_fields: Mapped[list[dict[str, Any]]] = mapped_column(JSON, nullable=False)
    # Subset of STATISTIC_KEYS, in display order.
    statistics: Mapped[list[str]] = mapped_column(JSON, nullable=False)
    # [{"key", "title", "column_heading", "items": [{"key", "label",
    #   "description", "comment_always_required"}]}]
    sections: Mapped[list[dict[str, Any]]] = mapped_column(JSON, nullable=False)
    # Free-text block at the end of the form ("Preceptor Comments"). NULL
    # leaves it off.
    closing_comments_label: Mapped[Optional[str]] = mapped_column(
        String(200), nullable=True
    )
    closing_comments_hint: Mapped[Optional[str]] = mapped_column(
        String(500), nullable=True
    )

    evaluator_rule: Mapped[str] = mapped_column(
        String(30),
        default=DEFAULT_EVALUATOR_RULE,
        server_default=DEFAULT_EVALUATOR_RULE,
        nullable=False,
    )
    # Seat tokens (canonical_position form). Read only when this template is
    # the department's general form; a program's template evaluates the
    # program's enrolled members whatever seat they sat in.
    evaluated_seats: Mapped[list[str]] = mapped_column(JSON, nullable=False)

    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        onupdate=func.now(),
        nullable=False,
    )
    created_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    updated_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )

    __table_args__ = (
        Index(
            "idx_shift_evaluation_template_org_active", "organization_id", "is_active"
        ),
        UniqueConstraint(
            "organization_id", "name", name="uq_shift_evaluation_template_org_name"
        ),
    )

    def __repr__(self) -> str:
        return (
            f"<ShiftEvaluationTemplate(name={self.name!r}, org={self.organization_id})>"
        )


#: An evaluation is a draft until the evaluator submits it. Only a submitted
#: one satisfies close-out or is shown to the member.
EVALUATION_STATUSES: tuple[str, ...] = ("draft", "submitted")

#: The ``scope_key`` of an evaluation that is not for one program: the general
#: form, or one evaluation counting for every program the member is in.
GENERAL_SCOPE = "general"
COMBINED_SCOPE = "combined"

#: What an evaluation is about: one of the department's own shifts, or a
#: shift a member logged on an outside agency's unit (``external_shift_hours``).
SHIFT_OCCASION = "shift"
EXTERNAL_OCCASION = "external"


class ShiftEvaluation(Base):
    """One member's evaluation for one shift, filled out on a template.

    ``scope_key`` says what the evaluation is for: an enrollment id (one
    program), ``combined`` (every program, when the department allows one
    evaluation to count for several) or ``general`` (the department's general
    form). The unique key on (shift, member, scope) is what makes a second
    save, or two officers saving at once, land on the same row rather than a
    duplicate (Pitfall #36).

    The template is copied into ``template_snapshot`` on first save, so a
    later edit to the template never changes what this evaluation asked or
    how it is read back. The ratings and comments can name patients ("68 y/o
    syncope"), so they are encrypted at rest; the computed average is not,
    so statistics can be read without decrypting every row.
    """

    __tablename__ = "shift_evaluations"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
    )

    # SET NULL: the evaluation is the member's record and outlives a deleted
    # shift; the snapshot columns below keep it readable (Pitfall #2).
    shift_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("shifts.id", ondelete="SET NULL", name="fk_shift_evaluations_shift"),
        nullable=True,
    )
    shift_date: Mapped[date] = mapped_column(Date, nullable=False)
    shift_start: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    shift_end: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    unit_label: Mapped[Optional[str]] = mapped_column(String(200), nullable=True)

    occasion: Mapped[str] = mapped_column(
        String(20),
        default=SHIFT_OCCASION,
        server_default=SHIFT_OCCASION,
        nullable=False,
    )
    # The logged outside shift, for an ``external`` evaluation. SET NULL like
    # shift_id: the evaluation outlives the member deleting their entry, but
    # stops counting, because nothing it describes counts any more.
    external_shift_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey(
            "external_shift_hours.id",
            ondelete="SET NULL",
            name="fk_shift_evaluations_external_shift",
        ),
        nullable=True,
    )
    # The outside preceptor who did the evaluating, as written on their form.
    # They have no account here; evaluator_id is whoever entered it.
    preceptor_name: Mapped[Optional[str]] = mapped_column(String(200), nullable=True)

    member_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
    )
    # SET NULL, as on shift reports: deleting a former officer must not delete
    # the evaluations they wrote about other members.
    evaluator_id: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )

    scope_key: Mapped[str] = mapped_column(String(40), nullable=False)
    # Enrollment ids this evaluation counts toward (one, several, or none for
    # the general form).
    enrollment_ids: Mapped[list[str]] = mapped_column(JSON, nullable=False)
    program_names: Mapped[list[str]] = mapped_column(JSON, nullable=False)

    template_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey(
            "shift_evaluation_templates.id",
            ondelete="SET NULL",
            name="fk_shift_evaluations_template",
        ),
        nullable=True,
    )
    template_version: Mapped[int] = mapped_column(Integer, nullable=False)
    template_snapshot: Mapped[dict[str, Any]] = mapped_column(JSON, nullable=False)

    status: Mapped[str] = mapped_column(
        String(20), default="draft", server_default="draft", nullable=False
    )
    # {header_field_key: "B"}
    header_values: Mapped[dict[str, str]] = mapped_column(JSON, nullable=False)
    # {"calls": 7, "transports": 4, "refusals": 2}; only the template's keys.
    statistics: Mapped[dict[str, int]] = mapped_column(JSON, nullable=False)
    # {item_key: {"rating": int | None, "not_applicable": bool, "comment": str | None}}
    responses: Mapped[Optional[dict[str, Any]]] = mapped_column(
        EncryptedJSON, nullable=True
    )
    closing_comments: Mapped[Optional[str]] = mapped_column(
        EncryptedText, nullable=True
    )

    average_rating: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    rated_count: Mapped[int] = mapped_column(
        Integer, default=0, server_default="0", nullable=False
    )
    # Ratings at or below the template's comment threshold.
    low_rating_count: Mapped[int] = mapped_column(
        Integer, default=0, server_default="0", nullable=False
    )

    submitted_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        onupdate=func.now(),
        nullable=False,
    )

    __table_args__ = (
        UniqueConstraint(
            "shift_id",
            "member_id",
            "scope_key",
            name="uq_shift_evaluation_shift_member_scope",
        ),
        UniqueConstraint(
            "external_shift_id",
            "member_id",
            "scope_key",
            name="uq_shift_evaluation_external_member_scope",
        ),
        Index(
            "idx_shift_evaluation_org_member_date",
            "organization_id",
            "member_id",
            "shift_date",
        ),
        Index("idx_shift_evaluation_org_shift", "organization_id", "shift_id"),
    )

    def __repr__(self) -> str:
        return f"<ShiftEvaluation(member={self.member_id}, shift={self.shift_id}, scope={self.scope_key})>"


class ShiftEvaluationVersion(Base):
    """What a submitted evaluation said before somebody saved over it.

    A submitted evaluation stays editable, and every change is kept with its
    author and shown (owner decision 2026-12-15, SCH2-42). One row per change:
    the answers it replaced, and who replaced them and when. The form itself
    is not kept, because a submitted evaluation never changes form.
    """

    __tablename__ = "shift_evaluation_versions"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False
    )
    evaluation_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey(
            "shift_evaluations.id",
            ondelete="CASCADE",
            name="fk_shift_evaluation_versions_evaluation",
        ),
        nullable=False,
    )
    # Counts up from 1 per evaluation, under the evaluation's row lock: two
    # changes in one second would tie on ``changed_at``.
    number: Mapped[int] = mapped_column(Integer, nullable=False)

    # The change's author. The name is kept beside the id so the history still
    # says who after that member's record is deleted, and so it can name a
    # preceptor, who has no account.
    changed_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    changed_by_name: Mapped[Optional[str]] = mapped_column(String(200), nullable=True)
    changed_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False
    )

    # {"evaluator_name", "preceptor_name", "header_values", "statistics",
    # "responses", "closing_comments"}. Encrypted: the ratings and comments
    # can name patients, as on the evaluation.
    replaced: Mapped[dict[str, Any]] = mapped_column(EncryptedJSON, nullable=False)

    __table_args__ = (
        UniqueConstraint(
            "evaluation_id", "number", name="uq_shift_evaluation_version_number"
        ),
        Index("idx_shift_evaluation_version_org", "organization_id"),
    )


#: How long, by default, a preceptor link stays open after the shift ends.
DEFAULT_PRECEPTOR_LINK_DAYS = 7
#: The longest a department may keep a preceptor link open after the shift.
MAX_PRECEPTOR_LINK_DAYS = 60


class ShiftEvaluationLink(Base):
    """A no-login link an outside preceptor fills one evaluation out through.

    For a shift a member logged on an outside agency's unit: the preceptor
    belongs to the other agency and has no account. The member or a training
    officer creates the link and shows it as a QR code, copies it, or emails
    it. It works once, until ``expires_at``; creating another revokes it.

    The token is a bearer credential, stored like the follow-up form's:
    ``token_hash`` (SHA-256) is the only column a lookup matches on, and
    ``token`` is kept encrypted only so the same link can be shown again.
    """

    __tablename__ = "shift_evaluation_links"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False
    )
    # CASCADE: a link to a logged shift that no longer exists has nothing to
    # evaluate. The evaluation it produced keeps its own snapshot.
    external_shift_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("external_shift_hours.id", ondelete="CASCADE"),
        nullable=False,
    )
    member_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    scope_key: Mapped[str] = mapped_column(String(40), nullable=False)

    token: Mapped[Optional[str]] = mapped_column(EncryptedText, nullable=True)
    token_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    # Where it was emailed, if it was. An outside person's address.
    preceptor_email: Mapped[Optional[str]] = mapped_column(EncryptedText, nullable=True)
    last_sent_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )

    # SET NULL: deleting the officer or member who made it keeps the link's
    # record of having existed.
    created_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    # Whether the evaluated member made it themselves, which officers see on
    # the evaluation it produces.
    created_by_member: Mapped[bool] = mapped_column(
        Boolean, default=False, server_default="0", nullable=False
    )
    expires_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False
    )
    revoked_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    used_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    evaluation_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey(
            "shift_evaluations.id",
            ondelete="SET NULL",
            name="fk_shift_evaluation_links_evaluation",
        ),
        nullable=True,
    )
    submitted_ip: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    submitted_user_agent: Mapped[Optional[str]] = mapped_column(
        String(500), nullable=True
    )

    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        onupdate=func.now(),
        nullable=False,
    )

    __table_args__ = (
        UniqueConstraint("token_hash", name="uq_shift_evaluation_link_token_hash"),
        Index(
            "idx_shift_evaluation_link_entry",
            "organization_id",
            "external_shift_id",
            "scope_key",
        ),
        Index("idx_shift_evaluation_link_evaluation", "evaluation_id"),
    )

    @staticmethod
    def hash_token(token: str) -> str:
        """The lookup key for a link token: hex SHA-256."""
        return hashlib.sha256(token.encode()).hexdigest()
