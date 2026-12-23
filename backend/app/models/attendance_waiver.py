"""
Attendance Waiver Requests

A member asks to be excused from one session that counts against them, and a
routed approver decides (owner decisions, 2026-11-10). One table serves both
workflows; ``workflow`` says which department policy governs a row: a training
session, or a business meeting.

Writes go through ``AttendanceWaiverService``, which owns the rules the
database cannot express: the deadline, the cap, who may decide, and the
Chief's override of a denial.
"""

import enum
import os
from datetime import date, datetime
from typing import Optional

from sqlalchemy import (
    Boolean,
    Date,
    DateTime,
    Enum,
    ForeignKey,
    Index,
    Integer,
    SmallInteger,
    String,
    UniqueConstraint,
    text,
)
from sqlalchemy.dialects import mysql
from sqlalchemy.orm import Mapped, mapped_column
from sqlalchemy.sql import func

from app.core.database import Base
from app.core.encrypted_types import EncryptedText
from app.core.utils import generate_uuid


class AttendanceWaiverWorkflow(str, enum.Enum):
    """Which kind of attendance a request excuses."""

    TRAINING_SESSION = "training_session"
    BUSINESS_MEETING = "business_meeting"


class AttendanceWaiverStatus(str, enum.Enum):
    PENDING = "pending"
    APPROVED = "approved"
    DENIED = "denied"
    WITHDRAWN = "withdrawn"
    VOIDED = "voided"
    # Still undecided seven days after the session (owner decision,
    # 2026-11-13): closed by the expiry task and counted as an absence.
    EXPIRED = "expired"


class AttendanceWaiverAction(str, enum.Enum):
    SUBMITTED = "submitted"
    WITHDRAWN = "withdrawn"
    APPROVED = "approved"
    DENIED = "denied"
    CHIEF_OVERRIDE = "chief_override"
    VOIDED = "voided"
    # A decider asked the member a question; the member answered it. Neither
    # is a decision: the request stays pending throughout.
    INFO_REQUESTED = "info_requested"
    MEMBER_RESPONDED = "member_responded"
    EXPIRED = "expired"
    # The session moved; the member confirmed the new date still needs one.
    RESCHEDULED = "rescheduled"
    MEMBER_CONFIRMED = "member_confirmed"


# The statuses that hold a session's one request open. A denied request stays
# live so the member cannot ask again for the same session; withdrawing frees
# the slot, and so does voiding.
LIVE_STATUSES = (
    AttendanceWaiverStatus.PENDING,
    AttendanceWaiverStatus.APPROVED,
    AttendanceWaiverStatus.DENIED,
)


def live_key_for(workflow: str, event_id: str, user_id: str) -> str:
    """The value of ``live_key`` while a request holds its session open."""
    return f"{workflow}:{event_id}:{user_id}"


class AttendanceWaiverRequest(Base):
    """One member's request to be excused from one session.

    **One live request per member and session, enforced by the database.**
    MySQL has no partial unique index, so ``live_key`` carries the
    ``workflow:event:user`` triple while the request is pending, approved or
    denied, and NULL once it is withdrawn or voided; the unique key then
    admits one live row and any number of closed ones, because MySQL treats
    NULLs as distinct. A withdrawn request therefore stays in the history and
    the member may ask again as a new row.

    **``event_id`` is SET NULL, not CASCADE.** The request is the member's
    record of having been excused; deleting the event must not erase it, so
    the title, start and local date are snapshotted when the request is made
    and the row survives the event. ``session_date`` is that local date, the
    one the cap counts by.

    ``reason`` is encrypted at rest for the reason ``TrainingWaiver.reason``
    is: a member asking to be excused often says why in medical terms.
    """

    __tablename__ = "attendance_waiver_requests"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False
    )
    workflow: Mapped[AttendanceWaiverWorkflow] = mapped_column(
        Enum(AttendanceWaiverWorkflow, values_callable=lambda x: [e.value for e in x]),
        nullable=False,
    )
    user_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    event_id: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("events.id", ondelete="SET NULL"), nullable=True
    )
    event_title_snapshot: Mapped[str] = mapped_column(String(255), nullable=False)
    event_start_snapshot: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False
    )
    session_date: Mapped[date] = mapped_column(Date, nullable=False)
    status: Mapped[AttendanceWaiverStatus] = mapped_column(
        Enum(AttendanceWaiverStatus, values_callable=lambda x: [e.value for e in x]),
        nullable=False,
        default=AttendanceWaiverStatus.PENDING,
        server_default=AttendanceWaiverStatus.PENDING.value,
    )
    live_key: Mapped[Optional[str]] = mapped_column(
        String(100), nullable=True, unique=True
    )
    category: Mapped[Optional[str]] = mapped_column(String(100), nullable=True)
    reason: Mapped[Optional[str]] = mapped_column(EncryptedText, nullable=True)
    submitted_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    decided_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    decided_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    chief_override: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="0"
    )
    # Set while a decider's question waits on the member; cleared by the
    # member's answer. The question itself is the INFO_REQUESTED action's note.
    info_requested_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    # Set while a rescheduled session waits on the member to say the new date
    # still needs a waiver; cleared by MEMBER_CONFIRMED. A decider cannot act
    # on a request in this state.
    reconfirm_requested_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    # What the retention sweep removed, so the request can say documents were
    # once filed after their rows are gone (owner decision 2026-11-23). The
    # count adds up across sweeps; the time is the latest. NULL means retention
    # has never removed anything from this request.
    attachments_removed_count: Mapped[Optional[int]] = mapped_column(
        Integer, nullable=True
    )
    attachments_removed_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    # Shared by the requests one submission made for a series of sessions
    # (owner decision 2026-12-10): its deciders are told once, and the queue
    # can show them together. Not a key to anything; NULL for a request made
    # on its own, and for every request made before series were submitted
    # together. Each request is still decided on its own.
    series_batch_id: Mapped[Optional[str]] = mapped_column(String(36), nullable=True)
    created_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )

    __table_args__ = (
        Index(
            "ix_attendance_waiver_requests_org_series",
            "organization_id",
            "series_batch_id",
        ),
        Index(
            "ix_attendance_waiver_requests_org_workflow_status",
            "organization_id",
            "workflow",
            "status",
        ),
        Index(
            "ix_attendance_waiver_requests_org_user_date",
            "organization_id",
            "user_id",
            "session_date",
        ),
        Index("ix_attendance_waiver_requests_event", "event_id"),
    )


class AttendanceWaiverRequestAction(Base):
    """The decision log: one row per thing that happened to a request.

    A Chief's override does not replace the denial it overturns; both rows
    stay, so who denied and who overrode are both on record. ``note`` is the
    decider's words and is encrypted for the same reason the request's reason
    is.
    """

    __tablename__ = "attendance_waiver_request_actions"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False
    )
    request_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("attendance_waiver_requests.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    action: Mapped[AttendanceWaiverAction] = mapped_column(
        Enum(AttendanceWaiverAction, values_callable=lambda x: [e.value for e in x]),
        nullable=False,
    )
    actor_id: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    note: Mapped[Optional[str]] = mapped_column(EncryptedText, nullable=True)
    # To the microsecond (migration a4b23dbf1108): whole seconds tied two
    # entries written in the same second, and the history then showed them in
    # whatever order the database returned. MySQL refuses a default whose
    # precision differs from the column's, hence CURRENT_TIMESTAMP(6).
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True).with_variant(mysql.DATETIME(fsp=6), "mysql", "mariadb"),
        nullable=False,
        server_default=text("CURRENT_TIMESTAMP(6)"),
    )

    __table_args__ = (
        Index(
            "ix_attendance_waiver_request_actions_org_request",
            "organization_id",
            "request_id",
        ),
    )


class AttendanceWaiverAttachment(Base):
    """A file a member filed with their request, when the policy takes them.

    The bytes live in ``FileStorageService``'s ``attendance-waivers`` area
    under the request's id and are served only through the request routes, to
    its member and to the people who may decide it. They are often medical (a
    doctor's note), which is why the uploader's filename is not kept at all: a
    download is always named ``waiver-attachment-<ordinal>.<ext>``.

    **``ordinal`` is the request's 1st, 2nd or 3rd file**, and the unique
    ``(request_id, ordinal)`` key is the database's half of the three-file
    limit: two uploads racing past the count both reach for the same next
    ordinal and only one insert succeeds.

    A row means the file is on file. The retention task deletes the file and
    then the row, so the request (the decision record) outlives both, and
    anonymising the member does the same.
    """

    __tablename__ = "attendance_waiver_attachments"

    # The neutral name every download carries.
    DOWNLOAD_STEM = "waiver-attachment"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False
    )
    request_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("attendance_waiver_requests.id", ondelete="CASCADE"),
        nullable=False,
    )
    ordinal: Mapped[int] = mapped_column(SmallInteger, nullable=False)
    file_path: Mapped[str] = mapped_column(String(500), nullable=False)
    mime_type: Mapped[str] = mapped_column(String(100), nullable=False)
    file_size: Mapped[int] = mapped_column(Integer, nullable=False)
    sha256: Mapped[str] = mapped_column(String(64), nullable=False)
    uploaded_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    uploaded_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )

    __table_args__ = (
        UniqueConstraint(
            "request_id",
            "ordinal",
            name="uq_attendance_waiver_attachments_request_ordinal",
        ),
        Index(
            "ix_attendance_waiver_attachments_org_request",
            "organization_id",
            "request_id",
        ),
    )

    @property
    def download_name(self) -> str:
        """``waiver-attachment-1.pdf``: never the uploader's filename, which
        for a doctor's note can name the condition, and would show in a
        download bar or a shared Downloads folder. The extension is the one
        the file was stored under, which comes from its detected content."""
        extension = os.path.splitext(self.file_path or "")[1].lower()
        return f"{self.DOWNLOAD_STEM}-{self.ordinal}{extension}"


class AttendanceWaiverEmailSend(Base):
    """One email sent, or being sent, about one decision-log row.

    **The idempotency key is ``(action_id, recipient_key)``**, unique: the
    log row says what happened (submitted, decided, withdrawn), and the
    recipient key who was told. A send claims its row before the email goes
    out, so a second run for the same action, and a second worker racing the
    first, finds the claim and sends nothing (CLAUDE.md pitfall #36).

    ``recipient_key`` is ``user:<member id>`` for a member and
    ``addr:<fingerprint>`` for an address a template CCs, so no address is
    stored in plain text here. ``sent_at`` is NULL while the send is in
    flight; a send that fails releases its claim so a retry can try again,
    and a process that dies between claiming and sending leaves the claim in
    place: that email is not sent (at most once). A duplicate approval prompt
    is a nuisance, but the in-app prompt already reaches every approver, so a
    lost email loses nothing the member depends on.
    """

    __tablename__ = "attendance_waiver_email_sends"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False
    )
    request_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("attendance_waiver_requests.id", ondelete="CASCADE"),
        nullable=False,
    )
    action_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("attendance_waiver_request_actions.id", ondelete="CASCADE"),
        nullable=False,
    )
    recipient_key: Mapped[str] = mapped_column(String(80), nullable=False)
    # A template's CC copy rather than the notice its recipient acts on.
    is_copy: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="0"
    )
    sent_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )

    __table_args__ = (
        UniqueConstraint(
            "action_id",
            "recipient_key",
            name="uq_attendance_waiver_email_sends_action_recipient",
        ),
        Index(
            "ix_attendance_waiver_email_sends_org_request",
            "organization_id",
            "request_id",
        ),
    )


class AttendanceWaiverDeclineReminder(Base):
    """One reminder to ask to be excused, sent or being sent, to a member who
    answered Not going to a session that counts against them (owner decision,
    2026-11-30: 24 hours before the request deadline, or at once when the
    decline comes later).

    **The idempotency key is ``(event_id, user_id, workflow, deadline_at)``**,
    unique: a member is reminded about a session once for each request
    deadline, however often their RSVP changes and however many sweeps or
    workers see it (CLAUDE.md pitfall #36). A session that moves has a new
    deadline, so it is reminded about again (owner decision MM7-10,
    2026-12-16): the time the first reminder stated is no longer true. The
    sweep claims the row before the email goes out, so a second run, or a
    second worker racing the first, finds the claim and sends nothing.
    ``sent_at`` is NULL while the send is in flight; a process that dies
    between claiming and sending leaves the claim in place and that reminder
    is not sent (at most once): the event page and the decline itself already
    offered the request, so a lost reminder loses a nudge, never the option.

    A member who declines and unticks "Ask to be excused" is recorded the
    same way, with ``sent_at`` left NULL (owner decision 2026-12-05): they
    answered the question the reminder would ask
    (``record_declined_without_asking``). That answer too is about the session
    as it stood, and a moved session asks it again.

    There is no request row to hang this on, which is why it is not an
    ``AttendanceWaiverEmailSend``: the member has, by definition, not asked.
    Every reference cascades: a reminder about a deleted event, member or
    department has nothing left to say.
    """

    __tablename__ = "attendance_waiver_decline_reminders"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False
    )
    workflow: Mapped[AttendanceWaiverWorkflow] = mapped_column(
        Enum(AttendanceWaiverWorkflow, values_callable=lambda x: [e.value for e in x]),
        nullable=False,
    )
    event_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("events.id", ondelete="CASCADE"), nullable=False
    )
    user_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    # The request deadline the reminder was about, in UTC.
    deadline_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False
    )
    sent_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )

    __table_args__ = (
        # Event first, so the key also serves the event foreign key.
        UniqueConstraint(
            "event_id",
            "user_id",
            "workflow",
            "deadline_at",
            name="uq_attendance_waiver_decline_reminders_member_deadline",
        ),
        Index("ix_attendance_waiver_decline_reminders_org", "organization_id"),
        Index("ix_attendance_waiver_decline_reminders_user", "user_id"),
    )


class AttendanceWaiverClosingReminder(Base):
    """One warning that a pending request is about to close undecided
    (owner decisions 2026-12-15). ``stage`` "two_days" (two days before the
    request's last open day) and "today" (on that day) warn its deciders,
    and on that day the Chief, and the President for a meeting;
    "member_two_days" and "member_today" remind the member when the request
    is waiting on them, for an answer to an officer's question or to confirm
    a moved session.

    **The idempotency key is ``(request_id, stage, closes_on)``**, unique: a
    request is listed in each warning once for each day it is due to close,
    however many sweeps or workers see it (CLAUDE.md pitfall #36).
    ``closes_on`` is the request's last open day on the department's calendar
    when the warning went out. It is in the key because a session can move:
    a request whose session moved closes on another day, and its deciders are
    owed both warnings for that day, which a key of request and stage alone
    would refuse. The sweep claims the rows, commits, and only then
    sends each decider their list, so a second run finds the claims and sends
    nothing. ``sent_at`` stays NULL while the send is in flight; a process
    that dies between the claim and the send leaves the claim, and that
    warning is not sent (at most once): the queue still shows when each
    request closes.

    No member or decider column: the deciders are whoever the request is
    routed to when the warning goes out, and the request row already says
    whose it is. The member's reminders take their own stages rather than
    sharing the deciders' claim, so neither can use up the other's. Both
    references cascade.
    """

    __tablename__ = "attendance_waiver_closing_reminders"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False
    )
    request_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("attendance_waiver_requests.id", ondelete="CASCADE"),
        nullable=False,
    )
    stage: Mapped[str] = mapped_column(String(16), nullable=False)
    closes_on: Mapped[date] = mapped_column(Date, nullable=False)
    sent_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )

    __table_args__ = (
        # Request first, so the key also serves the request foreign key.
        UniqueConstraint(
            "request_id",
            "stage",
            "closes_on",
            name="uq_attendance_waiver_closing_reminders_request_stage_day",
        ),
        Index("ix_attendance_waiver_closing_reminders_org", "organization_id"),
    )
