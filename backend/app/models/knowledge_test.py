"""
Online knowledge tests: question banks, delivery to a member, and grading.

A ``knowledge_test`` training requirement used to be satisfied only by an
officer typing a score in. These tables let a training officer write the
questions once and have members sit the test themselves; the server grades it
and records the score through the same requirement-progress path an officer's
entry takes, so ``passing_score`` and ``max_attempts`` mean the same thing
either way.

Integrity rests on three rules the endpoints keep:

- The correct answers never leave the server before an attempt is submitted.
- An attempt grades against the copy of the questions it was given
  (``questions_snapshot``), so a later edit cannot re-score or re-word it.
- A score is computed by the server from the stored answers; nothing a client
  sends is taken as a score. An officer's grade on a manually reviewed answer
  is the one exception, and it is bounded by the question's points.

Where questions live: a question belongs either to one test (``test_id``) or
to a standalone, reusable bank (``bank_id``) that any number of tests draw
from through ``knowledge_test_bank_links``. Questions that build on each other
share a ``scenario_id`` and are drawn, ordered and (optionally) locked as one
block.
"""

from datetime import datetime
from enum import Enum
from typing import Any, Optional

from sqlalchemy import (
    JSON,
    Boolean,
    CheckConstraint,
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
from app.core.utils import generate_uuid


class KnowledgeTestStatus(str, Enum):
    DRAFT = "draft"
    PUBLISHED = "published"
    ARCHIVED = "archived"


class KnowledgeAttemptStatus(str, Enum):
    IN_PROGRESS = "in_progress"
    # Submitted, but at least one answer waits on an officer's grade. No
    # score, pass/fail or requirement credit until an officer finalizes it.
    PENDING_REVIEW = "pending_review"
    # Graded and final.
    SUBMITTED = "submitted"


class KnowledgeQuestionType(str, Enum):
    SINGLE_CHOICE = "single_choice"
    MULTIPLE_CHOICE = "multiple_choice"
    TRUE_FALSE = "true_false"
    RATING_SCALE = "rating_scale"
    OPEN_ENDED = "open_ended"
    SHORT_TEXT = "short_text"
    MATCHING = "matching"
    ORDERING = "ordering"
    FILL_IN_BLANK = "fill_in_blank"
    NUMERIC = "numeric"
    IMAGE_BASED = "image_based"
    HOTSPOT = "hotspot"
    CATEGORIZATION = "categorization"
    OPTIONS_GRID = "options_grid"
    CALCULATED_NUMERIC = "calculated_numeric"
    IMAGE_LABELING = "image_labeling"
    INLINE_DROPDOWN = "inline_dropdown"
    HIGHLIGHT_TEXT = "highlight_text"
    FILE_UPLOAD = "file_upload"


class KnowledgeScoringMode(str, Enum):
    # Full points only when every part of the answer is right.
    ALL_OR_NOTHING = "all_or_nothing"
    # Points in proportion to the parts (items, pairs, steps, blanks) right.
    PARTIAL = "partial"


class KnowledgeTopicCategory(Base):
    """A department's own topic label (HazMat, EMS, ...) for draw quotas."""

    __tablename__ = "knowledge_topic_categories"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    name: Mapped[str] = mapped_column(String(100), nullable=False)
    description: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    created_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )

    __table_args__ = (
        UniqueConstraint("organization_id", "name", name="uq_knowledge_topic_name"),
    )


class KnowledgeQuestionBank(Base):
    """A standalone, reusable set of questions any test may draw from."""

    __tablename__ = "knowledge_question_banks"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    description: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    # An inactive bank keeps its questions but no test draws from it.
    active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    created_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    created_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )


class KnowledgeTest(Base):
    """A test definition: its settings, sources, draw rules and retake rules."""

    __tablename__ = "knowledge_tests"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    description: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    instructions: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    # Null: the first linked requirement's passing_score, else 70.
    passing_score: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    time_limit_minutes: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    # Null: every drawable unit (or, with draw rules, what the rules draw).
    # Otherwise this many units, drawn at random per attempt. A scenario
    # block is one unit.
    question_count: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    shuffle_questions: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True
    )
    # Whether a member sees which answers were right once they submit.
    show_correct_answers: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False
    )
    # The default for questions that do not set their own scoring_mode.
    scoring_mode: Mapped[str] = mapped_column(
        String(20),
        nullable=False,
        default=KnowledgeScoringMode.ALL_OR_NOTHING.value,
        server_default=KnowledgeScoringMode.ALL_OR_NOTHING.value,
    )
    # Retakes. A fresh draw gives each attempt a new random paper; otherwise a
    # retake is given the same questions as the member's previous attempt.
    retake_fresh_draw: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True, server_default="1"
    )
    retake_cooldown_hours: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    # Each retake needs an officer's unlock (knowledge_test_retake_unlocks).
    retake_requires_unlock: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="0"
    )
    # How many times a member may leave a sitting before it is submitted as it
    # stands. Null: leaving is warned about and recorded, never submitted. No
    # column default: the ORM would write it over an author's explicit null.
    leave_limit: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    status: Mapped[str] = mapped_column(
        String(20), nullable=False, default=KnowledgeTestStatus.DRAFT.value
    )
    created_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    created_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )

    __table_args__ = (
        Index("idx_knowledge_test_org_status", "organization_id", "status"),
    )


class KnowledgeTestBankLink(Base):
    """A test drawing from a standalone bank."""

    __tablename__ = "knowledge_test_bank_links"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    test_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("knowledge_tests.id", ondelete="CASCADE"),
        nullable=False,
    )
    bank_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("knowledge_question_banks.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    # The authored order: the first linked requirement's threshold is the
    # fallback passing score, and banks list in the order they were added.
    sort_order: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )
    created_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )

    __table_args__ = (
        UniqueConstraint("test_id", "bank_id", name="uq_knowledge_test_bank"),
    )


class KnowledgeTestRequirementLink(Base):
    """A ``knowledge_test`` requirement a passed attempt at the test credits.

    One test may serve many requirements (and through them many pipelines),
    and one requirement may be met by any of several tests.
    """

    __tablename__ = "knowledge_test_requirement_links"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    test_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("knowledge_tests.id", ondelete="CASCADE"),
        nullable=False,
    )
    requirement_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("training_requirements.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    # The authored order: the first linked requirement's threshold is the
    # fallback passing score, and banks list in the order they were added.
    sort_order: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )
    created_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )

    __table_args__ = (
        UniqueConstraint(
            "test_id", "requirement_id", name="uq_knowledge_test_requirement"
        ),
    )


class KnowledgeTestScenario(Base):
    """A story or case that several questions build on, in sequence.

    Owned like a question: by one test or by one bank. Its questions are drawn
    together as one unit, kept in ``scenario_position`` order however the rest
    of the paper is shuffled, and with ``locked_progression`` revealed one at a
    time with no going back.
    """

    __tablename__ = "knowledge_test_scenarios"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    test_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("knowledge_tests.id", ondelete="CASCADE"),
        nullable=True,
        index=True,
    )
    bank_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("knowledge_question_banks.id", ondelete="CASCADE"),
        nullable=True,
        index=True,
    )
    title: Mapped[str] = mapped_column(String(255), nullable=False)
    narrative: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    image_url: Mapped[Optional[str]] = mapped_column(String(2000), nullable=True)
    category_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("knowledge_topic_categories.id", ondelete="SET NULL"),
        nullable=True,
    )
    locked_progression: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False
    )
    sort_order: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    created_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )

    __table_args__ = (
        CheckConstraint(
            "(test_id IS NULL) <> (bank_id IS NULL)",
            name="one_owner",
        ),
    )


class KnowledgeTestQuestion(Base):
    """One question, owned by a test or by a standalone bank."""

    __tablename__ = "knowledge_test_questions"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    test_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("knowledge_tests.id", ondelete="CASCADE"),
        nullable=True,
        index=True,
    )
    bank_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("knowledge_question_banks.id", ondelete="CASCADE"),
        nullable=True,
        index=True,
    )
    category_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("knowledge_topic_categories.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    # A deleted scenario leaves its questions behind as standalone ones.
    scenario_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("knowledge_test_scenarios.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    scenario_position: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )
    prompt: Mapped[str] = mapped_column(Text, nullable=False)
    question_type: Mapped[str] = mapped_column(String(20), nullable=False)
    # Choice types: [{"id": str, "text": str, "image_url"?: str}].
    options: Mapped[list[dict[str, Any]]] = mapped_column(JSON, nullable=False)
    # Choice types: option ids. Never serialized to a member before submission.
    correct_option_ids: Mapped[list[str]] = mapped_column(JSON, nullable=False)
    # Every other type's settings and answer key, normalized by
    # app.services.knowledge_test_questions. Never serialized to a member
    # as stored: delivery builds a public copy without the key.
    config: Mapped[Optional[dict[str, Any]]] = mapped_column(JSON, nullable=True)
    image_url: Mapped[Optional[str]] = mapped_column(String(2000), nullable=True)
    # Null: the test's scoring_mode.
    scoring_mode: Mapped[Optional[str]] = mapped_column(String(20), nullable=True)
    # Once answered, the answer is final and cannot be changed.
    locked_progression: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="0"
    )
    explanation: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    points: Mapped[float] = mapped_column(Float, nullable=False, default=1.0)
    sort_order: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    created_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )

    __table_args__ = (
        CheckConstraint(
            "(test_id IS NULL) <> (bank_id IS NULL)",
            name="one_owner",
        ),
    )


class KnowledgeTestDrawRule(Base):
    """Draw ``count`` random units matching the filters onto every paper.

    Filters left null match anything; ``category_id`` and ``question_type``
    together slice by both (e.g. 3 HazMat numeric questions). Rules are applied
    in ``sort_order``, each drawing from units no earlier rule took.
    """

    __tablename__ = "knowledge_test_draw_rules"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    test_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("knowledge_tests.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    # Null: any of the test's sources (its own questions and linked banks).
    bank_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("knowledge_question_banks.id", ondelete="CASCADE"),
        nullable=True,
    )
    category_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("knowledge_topic_categories.id", ondelete="CASCADE"),
        nullable=True,
    )
    question_type: Mapped[Optional[str]] = mapped_column(String(20), nullable=True)
    count: Mapped[int] = mapped_column(Integer, nullable=False)
    sort_order: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    created_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )


class KnowledgeTestAttempt(Base):
    """One member's sitting of a test."""

    __tablename__ = "knowledge_test_attempts"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    test_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("knowledge_tests.id", ondelete="CASCADE"),
        nullable=False,
    )
    user_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    status: Mapped[str] = mapped_column(
        String(20),
        nullable=False,
        default=KnowledgeAttemptStatus.IN_PROGRESS.value,
    )
    # 1 for the member's first sitting of this test, 2 for the first retake...
    attempt_number: Mapped[int] = mapped_column(
        Integer, nullable=False, default=1, server_default="1"
    )
    started_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False
    )
    expires_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    submitted_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    # The questions exactly as delivered — order, option order, answer keys,
    # drawn variable values and points — so grading and review never read the
    # live bank.
    questions_snapshot: Mapped[list[dict[str, Any]]] = mapped_column(
        JSON, nullable=False
    )
    # {question_id: answer}; the answer's shape depends on the question type.
    answers: Mapped[Optional[dict[str, Any]]] = mapped_column(JSON, nullable=True)
    # {question_id: {points_possible, points_awarded, correct, status, ...}}
    # from the grading engine, plus any officer grades. Filled at submission.
    question_results: Mapped[Optional[dict[str, Any]]] = mapped_column(
        JSON, nullable=True
    )
    score: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    points_earned: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    points_possible: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    passed: Mapped[Optional[bool]] = mapped_column(Boolean, nullable=True)
    passing_score: Mapped[float] = mapped_column(Float, nullable=False)
    show_correct_answers: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False
    )
    # The test's leave_limit when the attempt started.
    leave_limit: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    # Each time the member left the open test, oldest first:
    # [{"id": str, "left_at": ISO UTC str, "seconds": int | null}]. The id is
    # the browser's and makes a repeated report a no-op; seconds is null until
    # they come back.
    leaves: Mapped[Optional[list[dict[str, Any]]]] = mapped_column(JSON, nullable=True)
    # Submitted by the server because the member left leave_limit times.
    ended_by_leaving: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="0"
    )
    # Whether the result reached a pipeline requirement, and if not, why.
    credited: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    credit_note: Mapped[Optional[str]] = mapped_column(String(500), nullable=True)
    reviewed_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    reviewed_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    created_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )

    __table_args__ = (
        Index("idx_knowledge_attempt_test_user", "test_id", "user_id", "status"),
        Index("idx_knowledge_attempt_user", "user_id"),
        Index("idx_knowledge_attempt_org_status", "organization_id", "status"),
    )


class KnowledgeTestAttemptRequirement(Base):
    """The requirements an attempt counts toward, frozen when it starts."""

    __tablename__ = "knowledge_test_attempt_requirements"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    attempt_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("knowledge_test_attempts.id", ondelete="CASCADE"),
        nullable=False,
    )
    requirement_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("training_requirements.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    # The mark this requirement needs, frozen like the attempt's own: later
    # edits to the test or requirement do not re-judge a sat attempt.
    passing_score: Mapped[Optional[float]] = mapped_column(Float, nullable=True)

    __table_args__ = (
        UniqueConstraint(
            "attempt_id", "requirement_id", name="uq_knowledge_attempt_requirement"
        ),
    )


class KnowledgeTestRetakeUnlock(Base):
    """An officer's permission for one member to sit a test once more.

    Consumed by the attempt it allows (``used_by_attempt_id``). It also lifts
    the cooldown for that attempt; it never lifts a requirement's
    ``max_attempts``.
    """

    __tablename__ = "knowledge_test_retake_unlocks"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    test_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("knowledge_tests.id", ondelete="CASCADE"),
        nullable=False,
    )
    user_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    unlocked_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    note: Mapped[Optional[str]] = mapped_column(String(500), nullable=True)
    used_by_attempt_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("knowledge_test_attempts.id", ondelete="SET NULL"),
        nullable=True,
    )
    created_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )

    __table_args__ = (Index("idx_knowledge_unlock_test_user", "test_id", "user_id"),)


class KnowledgeTestEvidence(Base):
    """A file a member uploaded as the answer to a ``file_upload`` question.

    Stored through ``FileStorageService`` in the training-records area under
    the attempt's directory, and listed by ``upload_relocation`` so erasure,
    relocation and orphan sweeps see it. Graded by an officer.
    """

    __tablename__ = "knowledge_test_evidence"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    attempt_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("knowledge_test_attempts.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    # The question id on the attempt's frozen paper.
    question_id: Mapped[str] = mapped_column(String(36), nullable=False)
    user_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    file_path: Mapped[str] = mapped_column(String(500), nullable=False)
    file_name: Mapped[str] = mapped_column(String(255), nullable=False)
    content_type: Mapped[str] = mapped_column(String(100), nullable=False)
    file_size: Mapped[int] = mapped_column(Integer, nullable=False)
    created_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )


class KnowledgeTestEvidenceReservation(Base):
    """Bytes an evidence upload holds against its attempt's and department's
    budgets while the file is stored. The evidence row replaces it in one
    commit, and a failed upload removes it. One older than the endpoint's
    reservation lifetime is from an upload that died and no longer counts.
    """

    __tablename__ = "knowledge_test_evidence_reservations"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    attempt_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("knowledge_test_attempts.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    file_size: Mapped[int] = mapped_column(Integer, nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False
    )
