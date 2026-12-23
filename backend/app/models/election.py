"""
Election Models

Database models for election management, including elections, candidates, and votes.
"""

from datetime import datetime
from enum import Enum
from typing import TYPE_CHECKING, Any, Optional

from sqlalchemy import JSON, Boolean, DateTime
from sqlalchemy import Enum as SQLEnum
from sqlalchemy import ForeignKey, Index, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, backref, mapped_column, relationship, validates
from sqlalchemy.sql import func

from app.core.database import Base
from app.core.utils import generate_uuid

if TYPE_CHECKING:
    from app.models.event import Event
    from app.models.meeting import Meeting


class ElectionStatus(str, Enum):
    """Election status enumeration"""

    DRAFT = "draft"
    # Optional pre-ballot phase: members may nominate candidates (and
    # nominees accept/decline). Closing nominations returns the election
    # to DRAFT so the secretary finalizes the ballot before opening.
    NOMINATIONS = "nominations"
    OPEN = "open"
    CLOSED = "closed"
    CANCELLED = "cancelled"


class SavedBallotTemplate(Base):
    """Organization-scoped, reusable snapshot of a structured ballot.

    Templates contain configuration only: never candidates, voter rosters,
    votes, tokens, attendance, or election lifecycle state.
    """

    __tablename__ = "saved_ballot_templates"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
    )
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    name_key: Mapped[str] = mapped_column(String(64), nullable=False)
    description: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    ballot_items: Mapped[list[dict[str, Any]]] = mapped_column(JSON, nullable=False)
    voting_method: Mapped[str] = mapped_column(
        String(50), nullable=False, default="simple_majority"
    )
    allow_write_ins: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False
    )
    created_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
        onupdate=func.now(),
    )

    __table_args__ = (
        UniqueConstraint(
            "organization_id",
            "name_key",
            name="uq_saved_ballot_template_org_name_key",
        ),
        Index("ix_saved_ballot_templates_org", "organization_id"),
    )


class Election(Base):
    """
    Election model for managing elections within an organization

    Supports various election types including officer elections,
    board elections, and general voting.
    """

    __tablename__ = "elections"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False
    )

    # Election details
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    description: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    election_type: Mapped[str] = mapped_column(
        String(50), nullable=False, default="general"
    )  # officer, board, general, poll

    # Positions being voted on (for multi-position elections)
    positions: Mapped[Optional[list[str]]] = mapped_column(
        JSON, nullable=True
    )  # ["Chief", "President", "Secretary"]

    # Ballot items for structured voting with per-item eligibility
    # Format: [{"id": "item1", "type": "membership_approval", "title": "...",
    #           "eligible_voter_types": ["operational"], "vote_type": "approval"}]
    ballot_items: Mapped[Optional[list[dict[str, Any]]]] = mapped_column(
        JSON, nullable=True
    )

    # Position-specific eligibility rules
    # Format: {"Chief": {"voter_types": ["operational"]}, "Member": {"voter_types": ["all"]}}
    position_eligibility: Mapped[Optional[dict[str, dict[str, Any]]]] = mapped_column(
        JSON, nullable=True
    )

    # Election-wide voter rules every voter must meet, copied from the
    # department's defaults (organizations.settings["election_eligibility"])
    # when the election is created. NULL means none, which is how every
    # election behaved before the column existed.
    # Format: {"attendance": {"mode": "count", "min_meetings": 6,
    #          "of_last_meetings": 12, "meeting_types": ["business"]},
    #          "waiting_periods": {"administrative": {"mode": "months",
    #          "months": 12}, "probationary": {"mode": "never"}}}
    eligibility_rules: Mapped[Optional[dict[str, Any]]] = mapped_column(
        JSON, nullable=True
    )

    # Why ``eligibility_rules`` differ from the defaults ``meeting_kind``
    # copies, as the secretary gave it. Required by the API whenever they
    # differ, and cleared when they match again.
    eligibility_override_reason: Mapped[Optional[str]] = mapped_column(
        Text, nullable=True
    )

    # "regular" (a business meeting), "annual", "bylaws" or "special".
    # Decides which of the department's eligibility defaults the election
    # copies: each kind but "regular" may carry its own
    # (organizations.settings["election_eligibility_<kind>"]).
    meeting_kind: Mapped[str] = mapped_column(
        String(20), nullable=False, default="regular", server_default="regular"
    )

    # Email notification tracking
    email_sent: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="0"
    )
    email_sent_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    email_recipients: Mapped[Optional[list[str]]] = mapped_column(
        JSON, nullable=True
    )  # List of user IDs who received email
    # Members the last live send/reminder skipped, with the reason recorded
    # at that moment: [{"user_id", "name", "reason"}]. The close report
    # prints this rather than re-deriving eligibility at close time, which
    # invented reasons for members the send never considered (W50-33).
    email_skipped_details: Mapped[Optional[list[dict[str, Any]]]] = mapped_column(
        JSON, nullable=True
    )
    meeting_date: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )  # For meeting-based ballots

    # Optional link to a formal meeting record
    meeting_id: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("meetings.id", ondelete="SET NULL"), nullable=True
    )

    # Optional link to a calendar event (e.g. business meeting events)
    event_id: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("events.id", ondelete="SET NULL"), nullable=True
    )

    # Timing
    start_date: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False
    )
    end_date: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)

    # Lifecycle automation (election_lifecycle scheduled task).
    # auto_open: opt-in — a half-configured draft must never open itself, so
    # the task only auto-opens drafts explicitly flagged by the creator.
    # Auto-CLOSE needs no flag: every vote path already rejects votes after
    # end_date, and closing runs the IP purge / salt destruction, so leaving
    # an overdue election open is strictly worse than closing it.
    auto_open: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="0"
    )

    # Auto-reminder to non-voters: NULL = disabled. When set, the lifecycle
    # task sends ONE reminder once now >= end_date - reminder_hours_before_close
    # and no reminder (manual or automatic) has been sent yet.
    reminder_hours_before_close: Mapped[Optional[int]] = mapped_column(
        Integer, nullable=True
    )
    reminder_sent_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )

    # Nomination phase: when the election is in NOMINATIONS status and a
    # deadline is set, the lifecycle task closes nominations (back to DRAFT)
    # once the deadline passes. NULL = nominations close manually.
    nomination_deadline: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    # Stamped by close_nominations and cleared when nominations reopen. Once
    # set, the slate is frozen: no nominee may accept or decline and no
    # manager may accept on a nominee's behalf (W50-38, owner decision
    # 2026-10-08). NULL on elections whose nominations closed before the
    # column existed — they keep the old, unfrozen behaviour.
    nominations_closed_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )

    # When and by whom the election actually closed. end_date is the
    # *scheduled* end and survives an early manual close unchanged, so it is
    # the wrong date for the certified record (W50-14). closed_by is NULL
    # for a lifecycle (automatic) close; both are cleared by a rollback to
    # OPEN so a re-close stamps fresh values.
    closed_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    closed_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )

    # Status
    status: Mapped[ElectionStatus] = mapped_column(
        SQLEnum(ElectionStatus, values_callable=lambda x: [e.value for e in x]),
        nullable=False,
        default=ElectionStatus.DRAFT,
    )

    # Election settings
    anonymous_voting: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True
    )
    allow_write_ins: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False
    )
    max_votes_per_position: Mapped[int] = mapped_column(
        Integer, nullable=False, default=1
    )
    # How many candidates each race elects (W50-11). max_votes_per_position
    # is only how many a voter may pick; without a seat count the tally
    # declared one winner in a "(2 seats)" board race.
    seats_per_position: Mapped[int] = mapped_column(
        Integer, nullable=False, default=1, server_default="1"
    )
    results_visible_immediately: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False
    )
    eligible_voters: Mapped[Optional[list[str]]] = mapped_column(
        JSON, nullable=True
    )  # List of user IDs or role slugs

    # Voting method and victory conditions
    voting_method: Mapped[str] = mapped_column(
        String(50),
        nullable=False,
        default="simple_majority",
        server_default="simple_majority",
    )
    # Voting methods: simple_majority, ranked_choice, approval, supermajority

    victory_condition: Mapped[str] = mapped_column(
        String(50), nullable=False, default="most_votes", server_default="most_votes"
    )
    # Victory conditions: most_votes, majority, supermajority, two_thirds,
    # threshold

    victory_threshold: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    # For numerical threshold (e.g., 10 votes required)

    victory_percentage: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    # For percentage threshold (e.g., 60% required)

    # What happens when the top candidates tie under most_votes:
    #   co_winners (legacy default) — all tied candidates declared winners
    #   runoff — no winner declared; the runoff machinery (if enabled)
    #            resolves it, and the tie is flagged in results
    #   revote — no winner declared; the department re-votes at the meeting
    #   chair_decides — no winner declared; the chair resolves per bylaws
    tie_policy: Mapped[str] = mapped_column(
        String(20), nullable=False, default="co_winners", server_default="co_winners"
    )

    # Ranked choice: what a tie for last place in a round that is not the
    # last means, chosen by the department (owner decisions 2026-12-14 and
    # 2026-12-15). A round where everyone left is level is a tie for the
    # seat and the tie_policy's, not this:
    #   earlier_rounds — the tied candidate with fewer votes in the most
    #                    recent round that separated them is dropped (then a
    #                    fixed draw)
    #   eliminate_all — every candidate tied for last is dropped together
    #   runoff — the count stops with no winner; the remaining field goes to
    #            a runoff under the election's runoff settings
    rcv_last_place_tie: Mapped[str] = mapped_column(
        String(20),
        nullable=False,
        default="earlier_rounds",
        server_default="earlier_rounds",
    )

    # Voter roll frozen when the election opens: list of user ids eligible
    # at open time. NULL = legacy election (eligibility evaluated live).
    # A mid-election membership change must not alter who may vote or the
    # turnout denominator — "eligible" means eligible when voting opened.
    # Secretary voter overrides granted during the meeting still add voters.
    eligible_roster_snapshot: Mapped[Optional[list[str]]] = mapped_column(
        JSON, nullable=True
    )

    # Runoff configuration
    enable_runoffs: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="0"
    )
    # Whether to automatically create runoff elections if no winner

    runoff_type: Mapped[str] = mapped_column(
        String(50), nullable=False, default="top_two", server_default="top_two"
    )
    # Runoff types: top_two (top 2 candidates advance), eliminate_lowest (remove lowest, re-vote)

    max_runoff_rounds: Mapped[int] = mapped_column(
        Integer, nullable=False, default=3, server_default="3"
    )
    # Maximum number of runoff rounds to prevent infinite loops

    is_runoff: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="0"
    )
    # Indicates this election is a runoff from another election

    parent_election_id: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("elections.id", ondelete="RESTRICT"), nullable=True
    )
    # Reference to parent election if this is a runoff

    runoff_round: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )
    # Which round of runoff this is (0 = original election)

    # Per-election anonymity salt for voter hash (SEC-12).
    # Generated when the election is created and can be destroyed after
    # the election closes to make de-anonymization impossible.
    voter_anonymity_salt: Mapped[Optional[str]] = mapped_column(
        String(64), nullable=True
    )

    # Meeting attendance tracking
    # Format: [{"user_id": "abc-123", "name": "John Doe", "checked_in_at": "2026-02-10T09:00:00",
    #           "checked_in_by": "user-456"}]
    attendees: Mapped[Optional[list[dict[str, Any]]]] = mapped_column(
        JSON, nullable=True
    )

    # Voter eligibility overrides — secretary can grant voting rights
    # Format: [{"user_id": "abc-123", "reason": "Excused absence approved",
    #           "overridden_by": "user-456", "overridden_by_name": "Jane Smith",
    #           "overridden_at": "2026-02-14T10:00:00"}]
    voter_overrides: Mapped[Optional[list[dict[str, Any]]]] = mapped_column(
        JSON, nullable=True
    )

    # Proxy voting authorizations — secretary can allow one member to vote on behalf of another
    # Format: [{"id": "auth-uuid", "delegating_user_id": "abc-123", "delegating_user_name": "John Doe",
    #           "proxy_user_id": "def-456", "proxy_user_name": "Jane Smith",
    #           "proxy_type": "single_election",  # "single_election" or "regular"
    #           "reason": "Cannot attend — authorized by board",
    #           "authorized_by": "user-789", "authorized_by_name": "Secretary Name",
    #           "authorized_at": "2026-02-14T10:00:00", "revoked_at": null}]
    proxy_authorizations: Mapped[Optional[list[dict[str, Any]]]] = mapped_column(
        JSON, nullable=True
    )

    # Quorum configuration — minimum voter turnout for valid results
    quorum_type: Mapped[str] = mapped_column(
        String(20), nullable=False, default="none", server_default="none"
    )  # none, percentage, count
    quorum_value: Mapped[Optional[int]] = mapped_column(
        Integer, nullable=True
    )  # e.g., 51 (percent) or 20 (count)

    # Sequential vote chain hash — last hash in the chain for integrity verification
    last_chain_hash: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)

    # Changes to the result after it was certified at close — a voided
    # vote, a voided paper batch, merged write-ins — each one stamped
    # [{"at", "by", "by_name", "action", "detail"}] and printed as "Results
    # revised <when> by <who>" on the certified PDF and the Results tab
    # (W50-9). Cleared when a rollback reopens the election, like closed_at:
    # the eventual re-close certifies afresh.
    results_revisions: Mapped[Optional[list[dict[str, Any]]]] = mapped_column(
        JSON, nullable=True
    )

    # Rollback audit trail
    rollback_history: Mapped[Optional[list[dict[str, Any]]]] = mapped_column(
        JSON, nullable=True
    )
    # Format: [{"timestamp": "2024-01-19T10:00:00", "performed_by": "user_id",
    #           "from_status": "closed", "to_status": "open", "reason": "Error in vote count"}]

    # Metadata
    created_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
        onupdate=func.now(),
    )

    # Relationships
    candidates: Mapped[list["Candidate"]] = relationship(
        "Candidate", back_populates="election", cascade="all, delete-orphan"
    )
    votes: Mapped[list["Vote"]] = relationship(
        "Vote", back_populates="election", cascade="all, delete-orphan"
    )
    meeting: Mapped[Optional["Meeting"]] = relationship(
        "Meeting", foreign_keys=[meeting_id]
    )
    event: Mapped[Optional["Event"]] = relationship("Event", foreign_keys=[event_id])

    __table_args__ = (
        Index("ix_elections_organization_id", "organization_id"),
        Index("ix_elections_status", "status"),
        Index("ix_elections_dates", "start_date", "end_date"),
    )


class Candidate(Base):
    """
    Candidate model for election candidates

    Can represent existing members or write-in candidates.
    """

    __tablename__ = "candidates"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    election_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("elections.id", ondelete="CASCADE"), nullable=False
    )

    # Candidate information
    user_id: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )  # Null for write-ins
    name: Mapped[str] = mapped_column(
        String(200), nullable=False
    )  # For display (or write-in name)
    position: Mapped[Optional[str]] = mapped_column(
        String(100), nullable=True
    )  # Position they're running for
    statement: Mapped[Optional[str]] = mapped_column(
        Text, nullable=True
    )  # Candidate statement
    photo_url: Mapped[Optional[str]] = mapped_column(String(500), nullable=True)

    # Nomination details
    nomination_date: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    nominated_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    accepted: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True
    )  # For member candidates
    # Set when an election manager accepted the nomination on the nominee's
    # behalf rather than the nominee themselves; the candidate list labels it
    # "Accepted by manager" and the nominee is emailed (W50-38). Cleared if
    # the nominee later accepts in person or the acceptance is withdrawn.
    accepted_on_behalf_by: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey(
            "users.id",
            ondelete="SET NULL",
            name="fk_candidates_accepted_on_behalf_by_users",
        ),
        nullable=True,
    )
    accepted_on_behalf_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    is_write_in: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)

    # Write-in consolidation: when spelling variants of the same person are
    # merged, sources point at the canonical candidate and results count
    # their votes under it. Votes are NEVER mutated — vote signatures embed
    # candidate_id, so re-pointing votes would break integrity verification.
    merged_into_candidate_id: Mapped[Optional[str]] = mapped_column(
        String(36), nullable=True
    )

    # Order for display
    display_order: Mapped[int] = mapped_column(Integer, nullable=False, default=0)

    # Metadata
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
        onupdate=func.now(),
    )

    # Relationships
    election: Mapped["Election"] = relationship("Election", back_populates="candidates")
    votes: Mapped[list["Vote"]] = relationship(
        "Vote", back_populates="candidate", cascade="all, delete-orphan"
    )

    __table_args__ = (
        Index("ix_candidates_election_id", "election_id"),
        Index("ix_candidates_user_id", "user_id"),
        Index("ix_candidates_position", "position"),
        # A member stands once per position (ELEC2-48). Write-ins and ballot
        # options carry no member, and NULLs never collide.
        UniqueConstraint(
            "election_id",
            "user_id",
            "position",
            name="uq_candidates_election_user_position",
        ),
    )


class VotingToken(Base):
    """
    Voting token model for secure anonymous ballot access

    Each eligible voter receives a unique high-entropy token via email to access
    their ballot. Only the token's SHA-256 is stored (ELEC-5) — the raw value
    exists solely in the emailed link, so database read access never yields a
    live ballot credential. The token ensures anonymous voting while
    preventing duplicate votes.
    """

    __tablename__ = "voting_tokens"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False
    )
    election_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("elections.id", ondelete="CASCADE"), nullable=False
    )

    # SHA-256 of the ballot-access token (raw token sent via email only)
    token: Mapped[str] = mapped_column(String(128), nullable=False, unique=True)

    # Hashed voter identifier (for tracking without revealing identity)
    voter_hash: Mapped[str] = mapped_column(String(64), nullable=False)  # SHA256 hash

    # The recipient, recorded at issue on a NAMED election only, so a link
    # vote can carry voter_id and the who-voted roster can name it after the
    # salt is destroyed at close (W50-3). Always NULL on an anonymous
    # election: a user id beside this row's voter_hash would join every link
    # vote back to its voter. NULL also on tokens issued before the column.
    user_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey(
            "users.id", ondelete="SET NULL", name="fk_voting_tokens_user_id_users"
        ),
        nullable=True,
    )

    # Token metadata
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    expires_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False
    )

    # Usage tracking
    used: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="0"
    )
    used_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )

    # Test-ballot flag — votes cast with a test token are marked is_test
    # and excluded from results/stats/rosters
    is_test: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="0"
    )

    # Ballot items this voter was eligible for when the token was issued.
    # Eligibility cannot be recomputed at submission time because the token
    # stores only a one-way voter_hash, so it is snapshotted here at send
    # time. NULL = legacy token or positional election (no per-item limit).
    eligible_item_ids: Mapped[Optional[list[str]]] = mapped_column(JSON, nullable=True)

    # Positions this voter was eligible for at send time (the election's
    # position_eligibility voter_types evaluated against the recipient) —
    # the positional-election mirror of eligible_item_ids, and snapshotted
    # for the same reason. NULL = legacy token or election without position
    # rules (unrestricted).
    eligible_positions: Mapped[Optional[list[str]]] = mapped_column(JSON, nullable=True)

    # Access tracking: first_accessed_at is the first ballot-page open;
    # access_count counts successful submits only (W50-54).
    first_accessed_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    access_count: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )

    # Stamped when a reminder mailed this voter a fresh link and retired
    # this one. It is also expired, but the ballot page reads this first:
    # "expired" told a member 45 hours before the close that voting was
    # over, when the link in their newer email still worked (W50-27).
    superseded_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )

    # Multi-position tracking: which positions have been voted on via this token
    positions_voted: Mapped[Optional[list[str]]] = mapped_column(
        JSON, nullable=True
    )  # ["Chief", "President"]

    # Relationships. The FK is ondelete=CASCADE, but a plain backref makes the
    # ORM null election_id on every loaded token when the election is deleted
    # — a NOT NULL column, so the delete failed at commit (MySQL 1048) after
    # leadership had been told the election was gone (W50-1). Cascade in the
    # ORM and let the database do the rest.
    election: Mapped["Election"] = relationship(
        "Election",
        backref=backref(
            "voting_tokens", cascade="all, delete-orphan", passive_deletes=True
        ),
    )

    __table_args__ = (
        Index("ix_voting_tokens_election_id", "election_id"),
        Index("ix_voting_tokens_voter_hash", "voter_hash"),
        Index("ix_voting_tokens_organization_id", "organization_id"),
    )


class Vote(Base):
    """
    Vote model for recording votes

    Supports both anonymous and non-anonymous voting.
    """

    __tablename__ = "votes"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    election_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("elections.id", ondelete="CASCADE"), nullable=False
    )
    candidate_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("candidates.id", ondelete="CASCADE"), nullable=False
    )

    # Voter information (nullable for anonymous voting)
    voter_id: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )

    # For tracking purposes (even in anonymous voting, we can track that a user voted)
    voter_hash: Mapped[Optional[str]] = mapped_column(
        String(64), nullable=True
    )  # SHA256 hash of voter_id + election_id

    # Vote details
    position: Mapped[Optional[str]] = mapped_column(
        String(100), nullable=True
    )  # Position being voted for (multi-position elections)
    vote_rank: Mapped[Optional[int]] = mapped_column(
        Integer, nullable=True
    )  # For ranked-choice voting (1 = first choice)
    voted_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )

    # Cryptographic signature for tampering detection
    # HMAC-SHA256(id:election_id:candidate_id:voter_hash:position:vote_rank:is_proxy:proxy_delegating:voted_at)
    vote_signature: Mapped[Optional[str]] = mapped_column(String(128), nullable=True)
    # Fingerprint of the key that produced vote_signature
    # (vote_signing_key_id), never the key itself. NULL on votes cast before
    # it was recorded: those verify against VOTE_SIGNING_KEY, else SECRET_KEY,
    # and SECRET_KEY only up to the election's first vote that records the
    # dedicated key (ElectionService.verify_vote_integrity).
    signing_key_id: Mapped[Optional[str]] = mapped_column(String(16), nullable=True)

    # MySQL-compatible dedup hash — SHA256(election_id:voter_id_or_hash:position)
    # Unique constraint on this column prevents double-voting at DB level.
    # Cleared when the vote is voided (soft-deleted), or the voter could never
    # cast the replacement ballot the void was meant to allow (W50-6).
    vote_dedup_hash: Mapped[Optional[str]] = mapped_column(
        String(64), nullable=True, unique=True
    )

    # Sequential chain hash — SHA256(previous_chain_hash + vote_signature)
    # Links votes in an immutable chain; a missing or reordered vote breaks the chain.
    chain_hash: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)

    # Voter receipt — SHA256(vote_id + vote_signature + nonce) returned to the voter
    # so they can verify their vote was recorded (without revealing content).
    receipt_hash: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)

    # Test ballot flag — test votes are excluded from real results/stats
    is_test: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="0"
    )

    # Manual (paper-ballot) entry: votes keyed in by an officer from an
    # in-room paper tally. No voter identity or dedup hash — the officer's
    # attested count is the source of truth; recorded_by attributes it.
    is_manual: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="0"
    )
    recorded_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    # Shared id across one paper-tally entry, so a mis-keyed batch can be
    # voided in a single audited action.
    manual_batch_id: Mapped[Optional[str]] = mapped_column(
        String(36), nullable=True, index=True
    )
    # Ties together the rows of one ranked paper ballot (rank 1, rank 2, ...)
    # so the instant-runoff count reads them as a single voter's preferences.
    # A paper ballot has no voter identity to group by, and it must not be
    # given one: voter_hash/voter_id feed turnout and double-vote checks.
    # NULL on every electronic vote and on unranked paper votes.
    paper_ballot_id: Mapped[Optional[str]] = mapped_column(String(36), nullable=True)

    # Proxy voting — tracks when a vote is cast on behalf of another member
    is_proxy_vote: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="0"
    )
    proxy_voter_id: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )  # The person who physically voted
    proxy_authorization_id: Mapped[Optional[str]] = mapped_column(
        String(36), nullable=True
    )  # References proxy_authorizations[].id on Election
    proxy_delegating_user_id: Mapped[Optional[str]] = mapped_column(
        String(36), nullable=True
    )  # The absent member on whose behalf the vote is cast

    # IP and user agent for audit (not shown to users)
    ip_address: Mapped[Optional[str]] = mapped_column(String(45), nullable=True)
    user_agent: Mapped[Optional[str]] = mapped_column(String(500), nullable=True)

    @validates("user_agent")
    def _fit_user_agent(self, _key: str, value: Optional[str]) -> Optional[str]:
        # The browser's header, stored as sent by every ballot path. Under
        # strict sql_mode a longer one failed the insert ("Data too long") and
        # refused the member's ballot with a 500; it is audit context, not the
        # ballot, so what fits is kept.
        return value[:500] if value is not None else None

    # Soft-delete for audit trail (votes are never hard-deleted)
    deleted_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    deleted_by: Mapped[Optional[str]] = mapped_column(String(36), nullable=True)
    deletion_reason: Mapped[Optional[str]] = mapped_column(Text, nullable=True)

    # Relationships
    election: Mapped["Election"] = relationship("Election", back_populates="votes")
    candidate: Mapped["Candidate"] = relationship("Candidate", back_populates="votes")

    __table_args__ = (
        Index("ix_votes_election_id", "election_id"),
        Index("ix_votes_candidate_id", "candidate_id"),
        Index("ix_votes_voter_id", "voter_id"),
        Index("ix_votes_voter_hash", "voter_hash"),
        Index("ix_votes_deleted_at", "deleted_at"),
        Index("ix_votes_is_proxy_vote", "is_proxy_vote"),
    )


class ManualBallotBatch(Base):
    """One paper-tally entry — the set of manual votes sharing a batch id.

    The batch is the unit of officer attestation: when the organization
    requires N attestations, the batch starts ``pending`` and its votes are
    excluded from results and stats until N distinct officers (other than
    the recording officer) confirm the counts. ``voided`` mirrors the
    soft-deleted votes of a corrected batch.
    """

    __tablename__ = "manual_ballot_batches"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    election_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("elections.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    recorded_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    notes: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    # 'pending' (awaiting attestations) | 'confirmed' | 'voided'
    status: Mapped[str] = mapped_column(
        String(20), nullable=False, default="pending", server_default="pending"
    )
    # Snapshot of the org's requirement at record time, so changing the
    # setting later never silently confirms or un-confirms an old batch.
    required_attestations: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )
    # Physical ballots the batch was tallied from, as attested by the
    # recording officer. Multi-vote methods (approval, ranked choice) produce
    # more vote rows than ballots, so without this number the turnout used
    # for percentage quorums is only a lower-bound estimate reconstructed
    # from per-candidate tallies. Nullable: pre-existing batches never
    # recorded it.
    ballots_cast: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    # The recorder pushed the batch past the plausibility guard. Kept on the
    # batch, not only in the audit log, so the attesting officers see the
    # mark on the card they are being asked to confirm (W50-66).
    over_count_override: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="0"
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    confirmed_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    # Who voided the batch, when, and why. The same facts sit on each
    # soft-deleted vote row, but the card is read per batch and the void
    # is one action — one record of it, not ``count`` copies.
    voided_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    voided_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    void_reason: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    # Chosen by the browser for one stack of paper and repeated on every
    # resend, so a request that timed out after it was processed is not
    # recorded again (ELEC2-31). NULL when the client sent none.
    client_batch_key: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)

    __table_args__ = (
        UniqueConstraint(
            "election_id",
            "client_batch_key",
            name="uq_manual_ballot_batches_client_key",
        ),
    )

    attestations: Mapped[list["ManualBallotAttestation"]] = relationship(
        "ManualBallotAttestation",
        back_populates="batch",
        cascade="all, delete-orphan",
    )


class BallotSendJobStatus(str, Enum):
    """Lifecycle of one background ballot send."""

    QUEUED = "queued"
    RUNNING = "running"
    COMPLETED = "completed"
    FAILED = "failed"


class BallotSendJobKind(str, Enum):
    """What a background send mails: the ballot itself, a reminder to the
    members who have not voted yet, the pre-meeting package, or the
    nominations-open announcement. Ballots and reminders both write the
    election's record of who was sent a ballot, so they share one in-progress
    guard; the package and the announcement write neither and each has its own
    (``ballot_send_jobs.PACKAGE_GUARD_KINDS``, ``ANNOUNCEMENT_GUARD_KINDS``)."""

    BALLOTS = "ballots"
    REMINDER = "reminder"
    PACKAGE = "package"
    ANNOUNCEMENT = "announcement"


class BallotSendJob(Base):
    """One request to email ballots, run in the background.

    A department-sized send takes longer than any HTTP client or proxy will
    wait, so the request only records this row and returns; the send runs
    after the response and writes its outcome here for the page to poll. The
    row lives in the database rather than Redis so a poll answered by a
    different uvicorn worker sees it, and so it outlives a restart that
    interrupts the send.

    A queued or running row also blocks a second send for the same election:
    two overlapping sends mail every member twice, and each writes the
    election's record of who was sent a ballot from what it read when it
    started, so whichever finishes last overwrites the other's.
    """

    __tablename__ = "ballot_send_jobs"
    __table_args__ = (
        Index("ix_ballot_send_jobs_election_status", "election_id", "status"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    election_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("elections.id", ondelete="CASCADE"),
        nullable=False,
    )
    requested_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    kind: Mapped[str] = mapped_column(
        String(20),
        nullable=False,
        default=BallotSendJobKind.BALLOTS.value,
        server_default=BallotSendJobKind.BALLOTS.value,
    )
    status: Mapped[str] = mapped_column(
        String(20),
        nullable=False,
        default=BallotSendJobStatus.QUEUED.value,
        server_default=BallotSendJobStatus.QUEUED.value,
    )
    # The outcome, filled when the send completes. Mirrors EmailBallotResponse
    # so the poll can hand back exactly what the synchronous endpoint returns.
    success: Mapped[Optional[bool]] = mapped_column(Boolean, nullable=True)
    recipients_count: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )
    failed_count: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )
    skipped_count: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )
    skipped_details: Mapped[Optional[list[dict[str, Any]]]] = mapped_column(
        JSON, nullable=True
    )
    message: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    # Set when the send raised or was interrupted; already user-safe.
    error: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    started_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    finished_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )


class ManualBallotAttestation(Base):
    """One officer's confirmation that a paper-tally batch matches the
    physical count. The unique constraint makes double-attestation by the
    same officer impossible at the DB level."""

    __tablename__ = "manual_ballot_attestations"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    batch_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("manual_ballot_batches.id", ondelete="CASCADE"),
        nullable=False,
    )
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    attested_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    attested_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )

    batch: Mapped["ManualBallotBatch"] = relationship(
        "ManualBallotBatch", back_populates="attestations"
    )

    __table_args__ = (
        UniqueConstraint("batch_id", "attested_by", name="uq_batch_attester"),
    )
