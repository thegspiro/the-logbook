"""
Analytics API Endpoints

Endpoints for tracking and retrieving analytics data.
"""

import json
import re
from datetime import date, datetime, time, timezone
from typing import Optional

import sqlalchemy as sa
from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import extract, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies import get_current_user, require_permission
from app.core.constants import (
    ANALYTICS_CHECK_IN_FAILURE,
    ANALYTICS_CHECK_IN_SUCCESS,
    ANALYTICS_QR_SCAN,
)
from app.core.database import get_db
from app.models.analytics import AnalyticsEvent
from app.models.user import User
from app.utils.org_timezone import resolve_reporting_timezone

router = APIRouter()

MAX_FAILURE_REASON_CHARS = 100

# The client posts a handful of short keys (device, timestamp, an error type and
# message). The request body limit is 60 MB, so without a bound of its own one
# member could store a row that size, and /export returns up to 1000 rows.
MAX_EVENT_METADATA_BYTES = 4096


# Recorded by the check-in endpoints as each scan and check-in happens. The QR
# dashboard counts these, so a posted one would be a scan that never happened.
SERVER_OWNED_EVENT_TYPES = frozenset(
    {ANALYTICS_QR_SCAN, ANALYTICS_CHECK_IN_SUCCESS, ANALYTICS_CHECK_IN_FAILURE}
)


_EVENT_TYPE_NAME = re.compile(r"[A-Za-z0-9._:-]+")


class AnalyticsEventCreate(BaseModel):
    event_type: str = Field(
        default="unknown", max_length=50, description="Type of analytics event"
    )
    event_id: Optional[str] = Field(
        default=None, max_length=36, description="Reference to the tracked event"
    )
    metadata: Optional[dict] = Field(default_factory=dict)

    @field_validator("event_type")
    @classmethod
    def _not_recorded_by_the_server(cls, value: str) -> str:
        # MySQL's collation counts "QR_SCAN", "qr_scan " and "qr_scán" as
        # qr_scan. Allowing only plain ASCII names leaves case as the one
        # difference to compare away here.
        if not _EVENT_TYPE_NAME.fullmatch(value):
            raise ValueError(
                "An event type may use only letters, digits, and . _ : or -"
            )
        if value.lower() in SERVER_OWNED_EVENT_TYPES:
            raise ValueError("Scans and check-ins are recorded by the server")
        return value

    @field_validator("metadata")
    @classmethod
    def _metadata_is_small(cls, value: Optional[dict]) -> Optional[dict]:
        if value and len(json.dumps(value, default=str)) > MAX_EVENT_METADATA_BYTES:
            raise ValueError(
                f"metadata must be at most {MAX_EVENT_METADATA_BYTES} bytes"
            )
        return value


def _device_type_from_metadata(metadata: Optional[dict]) -> Optional[str]:
    """Extract a metadata.deviceType fit for the device_type column (20 chars).

    *metadata* is an unconstrained client-supplied dict; a non-string or
    overlong value would otherwise reach `db.commit()` and raise an uncaught
    DataError under MySQL strict mode instead of just being dropped.
    """
    value = (metadata or {}).get("deviceType")
    if not isinstance(value, str) or not value or len(value) > 20:
        return None
    return value


def _failure_reason(metadata: dict) -> str:
    """The reason a check-in failed, as a short string fit to key a counter.

    *metadata* is whatever a client posted to ``/track`` and is read back for the
    whole organization on every ``/metrics`` call. An unhashable reason (a dict or
    list) would raise there, and an enormous one would be echoed 500 times into
    the response, so anything that is not a plain string is counted as unknown.
    """
    reason = metadata.get("error_reason") or metadata.get("reason")
    if not isinstance(reason, str) or not reason:
        return "unknown"
    return reason[:MAX_FAILURE_REASON_CHARS]


@router.post("/track")
async def track_event(
    data: AnalyticsEventCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Track an analytics event"""
    event = AnalyticsEvent(
        organization_id=current_user.organization_id,
        event_type=data.event_type,
        event_id=data.event_id,
        user_id=str(current_user.id),
        device_type=_device_type_from_metadata(data.metadata),
        event_metadata=data.metadata or {},
    )
    db.add(event)
    await db.commit()
    return {"status": "tracked"}


@router.get("/metrics")
async def get_metrics(
    event_id: str | None = Query(None),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("analytics.view")),
):
    """Get analytics metrics, optionally filtered by event"""
    base_filter = [AnalyticsEvent.organization_id == str(current_user.organization_id)]
    if event_id:
        base_filter.append(AnalyticsEvent.event_id == event_id)

    # Total scans
    scans_result = await db.execute(
        select(func.count())
        .select_from(AnalyticsEvent)
        .where(*base_filter, AnalyticsEvent.event_type == ANALYTICS_QR_SCAN)
    )
    total_scans = scans_result.scalar() or 0

    # Successful check-ins
    success_result = await db.execute(
        select(func.count())
        .select_from(AnalyticsEvent)
        .where(*base_filter, AnalyticsEvent.event_type == ANALYTICS_CHECK_IN_SUCCESS)
    )
    successful = success_result.scalar() or 0

    # Failed check-ins
    fail_result = await db.execute(
        select(func.count())
        .select_from(AnalyticsEvent)
        .where(*base_filter, AnalyticsEvent.event_type == ANALYTICS_CHECK_IN_FAILURE)
    )
    failed = fail_result.scalar() or 0

    total = successful + failed
    success_rate = round((successful / total) * 100, 2) if total > 0 else 0

    # Device breakdown
    device_result = await db.execute(
        select(AnalyticsEvent.device_type, func.count())
        .where(*base_filter)
        .group_by(AnalyticsEvent.device_type)
    )
    device_breakdown = {}
    for device_type, count in device_result.all():
        device_breakdown[device_type or "unknown"] = count

    # Hourly activity, by the department's clock. W75: this grouped on the
    # UTC hour, so an evening check-in in Chicago landed after midnight.
    # Grouped by UTC date and hour first — at most 24 rows a day however busy
    # the events were — then each bucket is moved to its local hour, which
    # keeps a daylight-saving change in the right place.
    tz = await resolve_reporting_timezone(db, current_user.organization_id)
    utc_day = func.date(AnalyticsEvent.created_at)
    utc_hour = extract("hour", AnalyticsEvent.created_at)
    hourly_result = await db.execute(
        select(utc_day, utc_hour, func.count())
        .where(*base_filter)
        .group_by(utc_day, utc_hour)
    )
    hourly_map: dict[int, int] = {}
    for day, hour, count in hourly_result.all():
        if day is None or hour is None:
            continue
        day_value = day if isinstance(day, date) else date.fromisoformat(str(day))
        bucket = datetime.combine(day_value, time(int(hour)), tzinfo=timezone.utc)
        local_hour = bucket.astimezone(tz).hour
        hourly_map[local_hour] = hourly_map.get(local_hour, 0) + count
    hourly_activity = [{"hour": h, "count": hourly_map.get(h, 0)} for h in range(24)]

    # Error breakdown from failure events. Only the metadata is read, and every
    # row: a cap made the reasons add up to less than the failed total.
    error_events = await db.execute(
        select(AnalyticsEvent.event_metadata).where(
            *base_filter, AnalyticsEvent.event_type == ANALYTICS_CHECK_IN_FAILURE
        )
    )
    error_breakdown: dict[str, int] = {}
    for (metadata,) in error_events.all():
        if metadata and isinstance(metadata, dict):
            reason = _failure_reason(metadata)
            error_breakdown[reason] = error_breakdown.get(reason, 0) + 1

    # Avg time to check-in: from a member's scan of an event's code to their
    # first successful check-in after it. One scan is kept per member and
    # event, so a later check-in (after checking out) is not a second one.
    avg_time_to_check_in = 0.0
    if total_scans > 0 and successful > 0:
        from sqlalchemy.orm import aliased

        scan = aliased(AnalyticsEvent)
        checkin = aliased(AnalyticsEvent)
        avg_where = [scan.organization_id == str(current_user.organization_id)]
        if event_id:
            # Every other figure in this response is event-scoped via
            # base_filter when event_id is supplied — this one must match,
            # or it silently reports the org-wide average instead.
            avg_where.append(scan.event_id == event_id)
        first_check_ins = (
            select(
                func.timestampdiff(
                    sa.text("SECOND"), scan.created_at, func.min(checkin.created_at)
                ).label("seconds")
            )
            .select_from(scan)
            .join(
                checkin,
                sa.and_(
                    scan.organization_id == checkin.organization_id,
                    scan.event_id == checkin.event_id,
                    scan.user_id == checkin.user_id,
                    scan.event_type == ANALYTICS_QR_SCAN,
                    checkin.event_type == ANALYTICS_CHECK_IN_SUCCESS,
                    checkin.created_at > scan.created_at,
                ),
            )
            .where(*avg_where)
            .group_by(scan.id, scan.created_at)
            .subquery()
        )
        avg_result = await db.execute(select(func.avg(first_check_ins.c.seconds)))
        avg_seconds = avg_result.scalar()
        if avg_seconds is not None:
            avg_time_to_check_in = round(float(avg_seconds), 1)

    return {
        "total_scans": total_scans,
        "successful_check_ins": successful,
        "failed_check_ins": failed,
        "success_rate": success_rate,
        "avg_time_to_check_in": avg_time_to_check_in,
        "device_breakdown": device_breakdown,
        "error_breakdown": error_breakdown,
        "hourly_activity": hourly_activity,
    }


@router.get("/export")
async def export_analytics(
    event_id: str | None = Query(None),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("analytics.view")),
):
    """Export analytics data"""
    base_filter = [AnalyticsEvent.organization_id == str(current_user.organization_id)]
    if event_id:
        base_filter.append(AnalyticsEvent.event_id == event_id)

    result = await db.execute(
        select(AnalyticsEvent)
        .where(*base_filter)
        .order_by(AnalyticsEvent.created_at.desc())
        .limit(1000)
    )
    events = result.scalars().all()
    return {
        "events": [
            {
                "id": e.id,
                "event_type": e.event_type,
                "event_id": e.event_id,
                "user_id": e.user_id,
                "device_type": e.device_type,
                "metadata": e.event_metadata,
                "created_at": e.created_at.isoformat() if e.created_at else None,
            }
            for e in events
        ],
        "total": len(events),
    }
