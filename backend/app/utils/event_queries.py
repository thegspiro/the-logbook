from sqlalchemy import ColumnElement, and_

from app.models.event import Event


def published_event_clause() -> ColumnElement[bool]:
    return and_(Event.is_draft.is_not(True), Event.is_cancelled.is_(False))
