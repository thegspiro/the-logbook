"""The training record an approved reimbursement request starts.

A request type may name a training course. Approving a request of that
type gives the member a *scheduled* training record for the course, so the
course they are being paid to take shows on their training page from the
start (owner decisions 2026-12-16: a request does not complete a training
requirement, but it may start one as a draft; the draft the owner accepted
is a scheduled training record).

The request never moves the record past scheduled. The training officer
completes, fails or cancels it like any other record, and the completion
claim on the request is a finance question, not a training one: verifying
it leaves the record alone. Cancelling, expiring or closing the request
leaves it alone too, since the member may still take the course at their
own cost.
"""

from typing import Optional

from loguru import logger
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.reimbursement_request import ReimbursementRequest
from app.models.training import TrainingCourse, TrainingRecord, TrainingStatus


async def _course(
    db: AsyncSession, course_id: str, org_id: str
) -> Optional[TrainingCourse]:
    found: Optional[TrainingCourse] = await db.scalar(
        select(TrainingCourse).where(
            TrainingCourse.id == course_id,
            TrainingCourse.organization_id == org_id,
        )
    )
    return found


async def _scheduled_record_id(
    db: AsyncSession, request: ReimbursementRequest, course_id: str
) -> Optional[str]:
    """A scheduled record the member already has for the course. A training
    officer who put them on it before approval should not find a second."""
    found: Optional[str] = await db.scalar(
        select(TrainingRecord.id)
        .where(
            TrainingRecord.organization_id == request.organization_id,
            TrainingRecord.user_id == request.requested_by,
            TrainingRecord.course_id == course_id,
            TrainingRecord.status == TrainingStatus.SCHEDULED,
            TrainingRecord.voided_at.is_(None),
        )
        .order_by(TrainingRecord.created_at, TrainingRecord.id)
        .limit(1)
    )
    return found


async def start_training(db: AsyncSession, request: ReimbursementRequest) -> None:
    """Start, or adopt, the scheduled record for the type's course.

    Called once, as the request is approved, with ``request_type`` loaded.
    A request that already carries a record is left alone, so a second
    call changes nothing. A type with no course, or a course since turned
    off, starts nothing.
    """
    if request.training_record_id is not None:
        return
    course_id = request.request_type.training_course_id
    if not course_id:
        return
    course = await _course(db, course_id, request.organization_id)
    if course is None or not course.active:
        return
    existing = await _scheduled_record_id(db, request, course.id)
    if existing is not None:
        request.training_record_id = existing
        logger.info(
            "Reimbursement request {} adopted scheduled training record {}",
            request.id,
            existing,
        )
        return
    record = TrainingRecord(
        organization_id=request.organization_id,
        user_id=request.requested_by,
        course_id=course.id,
        course_name=course.name,
        course_code=course.code,
        training_type=course.training_type,
        scheduled_date=request.start_date,
        # Nothing is completed yet; the training officer records the hours.
        hours_completed=0.0,
        status=TrainingStatus.SCHEDULED,
        notes=(
            f"Started when reimbursement request {request.request_number} "
            "was approved."
        ),
        created_by=request.approved_by,
    )
    db.add(record)
    await db.flush()
    request.training_record_id = record.id
    logger.info(
        "Reimbursement request {} started scheduled training record {}",
        request.id,
        record.id,
    )
