"""
Schemas for a member's supervisor ("reports to") assignments.

snake_case on the wire, as every schema read by the member profile is.
"""

from datetime import date, datetime
from typing import List, Optional

from pydantic import BaseModel, Field


class SupervisorAssignmentSet(BaseModel):
    """Set or change who a member reports to."""

    supervisor_id: str = Field(..., min_length=1, max_length=36)
    # Omitted means today on the department's calendar.
    starts_on: Optional[date] = None


class SupervisorAssignmentEnd(BaseModel):
    """End the assignment in effect, leaving the member with no supervisor."""

    # Omitted means today on the department's calendar. Inclusive: the
    # supervisor is still the member's supervisor on this date.
    ends_on: Optional[date] = None


class SupervisorAssignmentResponse(BaseModel):
    id: str
    # None once the supervisor's account has been removed (the FK is SET NULL).
    supervisor_id: Optional[str] = None
    supervisor_name: Optional[str] = None
    starts_on: date
    ends_on: Optional[date] = None
    created_at: Optional[datetime] = None


class MemberSupervisorResponse(BaseModel):
    member_id: str
    # The open assignment with a supervisor on record, if any.
    current: Optional[SupervisorAssignmentResponse] = None
    # Every assignment, newest first, the current one included.
    history: List[SupervisorAssignmentResponse]


class SupervisorCandidateResponse(BaseModel):
    id: str
    name: str
    membership_number: Optional[str] = None


class SupervisorCandidateListResponse(BaseModel):
    candidates: List[SupervisorCandidateResponse]


class CrewMemberResponse(BaseModel):
    """A member the caller supervises today. Roster fields only: crew access
    opens training standing and finalized evaluations through their own
    endpoints, never contact details or medical records."""

    id: str
    name: str
    rank: Optional[str] = None
    station: Optional[str] = None
    membership_number: Optional[str] = None
    # When the current assignment began.
    supervised_since: date


class CrewListResponse(BaseModel):
    members: List[CrewMemberResponse]


class ReportingLineMemberResponse(BaseModel):
    """One current member on the reporting-lines chart. Roster fields only,
    as on My Crew."""

    id: str
    name: str
    rank: Optional[str] = None
    station: Optional[str] = None
    membership_number: Optional[str] = None
    # Who they report to today; None at the top of a line or outside every line.
    supervisor_id: Optional[str] = None
    # When the assignment in effect today began, when it names a current member.
    supervised_since: Optional[date] = None
    # Today's assignment names someone who is no longer a current member.
    supervisor_not_current: bool = False
    # On a loop in today's lines (rows written before loops were refused).
    in_loop: bool = False


class ReportingLinesResponse(BaseModel):
    # The department's today, which every line is read on.
    as_of: date
    members: List[ReportingLineMemberResponse]
