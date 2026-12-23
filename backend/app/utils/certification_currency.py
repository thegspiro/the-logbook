"""Which certification record is a member's current one.

A renewal is a new training record; the old one stays, with its old
expiration date. A screen that lists every dated record therefore reports a
renewed card as expired for good. Owner decision 2026-12-15 (NOTIF2-13): a
later completed record replaces an earlier one when both are for the same
course, or, where either has no course linked, both carry the same course
name. Only a certificate (:func:`is_certificate`) replaces one: a class with
the same name leaves the card, and its expiration, where it was. Alerts, reports and My Training all read that rule from here, as a SQL
clause (:func:`not_renewed`) or over loaded records
(:func:`newest_per_card`), so a count on one screen and the list it links to
agree (pitfall #29).
"""

from datetime import date
from typing import Any, Dict, Iterable, List, Optional, Tuple

from sqlalchemy import ColumnElement, and_, exists, func, not_, or_, select
from sqlalchemy.orm import aliased

from app.models.training import TrainingRecord, TrainingStatus, TrainingType
from app.models.user import ACTIVE_ACCOUNT_STATUSES, User

_NO_DATE = date(1000, 1, 1)


def certificate_clause(record: Any = TrainingRecord) -> ColumnElement[bool]:
    """True for a record that is a certificate rather than an ordinary class.

    A certificate number, an expiration date or the certification training
    type each marks one. :func:`is_certificate` is the same test over a loaded
    record.
    """
    return or_(
        and_(
            record.certification_number.isnot(None),
            record.certification_number != "",
        ),
        record.expiration_date.isnot(None),
        record.training_type == TrainingType.CERTIFICATION,
    )


def is_certificate(record: Any) -> bool:
    """:func:`certificate_clause` over a loaded record."""
    return bool(
        record.certification_number
        or record.expiration_date is not None
        or record.training_type == TrainingType.CERTIFICATION
    )


def current_certificate(records: Iterable[Any]) -> Optional[Any]:
    """The record that says where a member stands on one certification.

    ``records`` are the completed ones that match the requirement. The latest
    certificate among them is the answer; a later class without one leaves it
    where it was, as in :func:`not_renewed`. With no certificate at all the
    latest record is.
    """
    matching = list(records)
    return max(
        [r for r in matching if is_certificate(r)] or matching,
        key=lambda r: r.completion_date or date.min,
        default=None,
    )


def _same_card(newer: Any) -> ColumnElement[bool]:
    return or_(
        newer.course_id == TrainingRecord.course_id,
        and_(
            or_(newer.course_id.is_(None), TrainingRecord.course_id.is_(None)),
            func.lower(func.trim(newer.course_name))
            == func.lower(func.trim(TrainingRecord.course_name)),
        ),
    )


def not_renewed() -> ColumnElement[bool]:
    """True for a record no later completed record of the same card replaces.

    "Later" is the later completion date, as the compliance grader picks the
    record it reads; records completed on one day are told apart by their
    expiration date and then by id, so exactly one record of a card is current.
    """
    newer = aliased(TrainingRecord)

    def _dated(column: Any) -> ColumnElement[Any]:
        return func.coalesce(column, _NO_DATE)

    completed = _dated(newer.completion_date), _dated(TrainingRecord.completion_date)
    expires = _dated(newer.expiration_date), _dated(TrainingRecord.expiration_date)
    later = or_(
        completed[0] > completed[1],
        and_(
            completed[0] == completed[1],
            or_(
                expires[0] > expires[1],
                and_(expires[0] == expires[1], newer.id > TrainingRecord.id),
            ),
        ),
    )
    return not_(
        exists().where(
            newer.organization_id == TrainingRecord.organization_id,
            newer.user_id == TrainingRecord.user_id,
            newer.id != TrainingRecord.id,
            newer.status == TrainingStatus.COMPLETED,
            or_(certificate_clause(newer), not_(certificate_clause())),
            later,
            _same_card(newer),
        )
    )


def _card_name(record: Any) -> str:
    return (record.course_name or "").strip().lower()


def _rank(record: Any) -> Tuple[date, date, str]:
    return (
        record.completion_date or _NO_DATE,
        record.expiration_date or _NO_DATE,
        str(record.id),
    )


def newest_per_card(records: Iterable[Any]) -> List[Any]:
    """The completed ``records`` that :func:`not_renewed` keeps, in order.

    ``records`` must hold every completed record of each member in it: one
    left out cannot replace the record it renews.
    """
    completed = [r for r in records if r.status == TrainingStatus.COMPLETED]
    _Key = Tuple[bool, str, str]
    _Best = Dict[_Key, Tuple[date, date, str]]
    by_course: _Best = {}
    by_name: _Best = {}
    by_name_unlinked: _Best = {}

    def _keep(best: _Best, key: _Key, record: Any) -> None:
        best[key] = max(best.get(key, _rank(record)), _rank(record))

    for record in completed:
        member = str(record.user_id)
        name = _card_name(record)
        # Kept twice for a certificate: only certificates can replace one, so
        # it is compared within the True group and everything else in False.
        for certificates_only in (False, True) if is_certificate(record) else (False,):
            _keep(by_name, (certificates_only, member, name), record)
            if record.course_id:
                course_key = (certificates_only, member, str(record.course_id))
                _keep(by_course, course_key, record)
            else:
                _keep(by_name_unlinked, (certificates_only, member, name), record)

    def _is_current(record: Any) -> bool:
        member = str(record.user_id)
        group = is_certificate(record)
        name_key = (group, member, _card_name(record))
        rank = _rank(record)
        if not record.course_id:
            return by_name[name_key] <= rank
        renewal: Optional[Tuple[date, date, str]] = by_name_unlinked.get(name_key)
        return by_course[(group, member, str(record.course_id))] <= rank and (
            renewal is None or renewal <= rank
        )

    return [r for r in completed if _is_current(r)]


def held_by_current_member(organization_id: str) -> ColumnElement[bool]:
    """True for a record whose member is on the roster today (pitfall #32)."""
    return TrainingRecord.user_id.in_(
        select(User.id).where(
            User.organization_id == organization_id,
            User.status.in_(ACTIVE_ACCOUNT_STATUSES),
            User.deleted_at.is_(None),
        )
    )
