"""The three monthly training emails, rendered from a :class:`MonthlyReport`.

Nothing here grades anyone: statuses, standings, progress and lapse dates are
the report's, which are the shared grader's (CLAUDE.md pitfall #29). This
module only decides who belongs in which section and writes the markup.

Each renderer returns the parts the sender hands to
``email_service.wrap_email_body`` — title, subtitle, body, accent and chip —
plus a plain-text alternative and a subject. ``wrap_email_body`` escapes the
title and subtitle itself; everything else a member or department typed is
escaped here, because the body goes into the shell as markup.

The summary figures sit at the top of the body as ``facts`` and the closing
note as a ``callout`` at the end of it: ``wrap_email_body`` has no summary or
callout slot, and these emails do not need one added to it.
"""

from __future__ import annotations

import html
from dataclasses import dataclass
from datetime import date, timedelta
from typing import Any, Iterable, Optional, Sequence

from app.services.email_theme import (
    ACCENT_AMBER,
    ACCENT_BLUE,
    ACCENT_RED,
    TABLE_STYLE,
    TD_STYLE,
    TH_STYLE,
    action,
    callout,
    fact,
    facts,
    with_subline,
)
from app.services.monthly_training_report import (
    Lapse,
    MemberMonth,
    MonthlyReport,
    is_unmet,
)
from app.services.training_compliance import RequirementEvaluation, tally_standing
from app.utils.member_names import format_display_name

__all__ = [
    "ACCENT_AMBER",
    "ACCENT_BLUE",
    "ACCENT_RED",
    "Escalation",
    "EscalationRow",
    "OfficerRow",
    "OfficerSections",
    "RenderedEmail",
    "escalation_for",
    "officer_sections",
    "render_chief_escalation",
    "render_member_summary",
    "render_officer_report",
]

MY_TRAINING_PATH = "/training/my-training"
COMPLIANCE_PATH = "/training/admin?page=dashboard&tab=compliance"

MEMBER_CHIP = "Monthly training summary"
OFFICER_CHIP = "Training officer report"
CHIEF_CHIP = "Chief's escalation"

_NON_COMPLIANT = "non_compliant"
_COMPLETED = "completed"
_EXPIRED = "expired"


@dataclass(frozen=True)
class RenderedEmail:
    subject: str
    title: str
    subtitle: str
    body_html: str
    text: str
    accent: str
    chip: str


@dataclass(frozen=True)
class EscalationRow:
    member: Any
    requirement: Any
    since: Optional[date]
    days_out: Optional[int]
    crosses_on: Optional[date]
    missed_detail: Optional[str]


@dataclass(frozen=True)
class Escalation:
    past_limit: tuple[EscalationRow, ...]
    will_pass: tuple[EscalationRow, ...]
    missed: tuple[EscalationRow, ...]

    def is_empty(self) -> bool:
        return not (self.past_limit or self.will_pass or self.missed)


@dataclass(frozen=True)
class OfficerRow:
    member: Any
    # (requirement, plain-text detail), in the member's requirement order.
    items: tuple[tuple[Any, str], ...]


@dataclass(frozen=True)
class OfficerSections:
    out_of_compliance: tuple[OfficerRow, ...]
    expiring_before_next: tuple[tuple[Any, Any, date], ...]
    back_in_compliance: tuple[Any, ...]
    # Members not out of compliance overall who missed a periodic window.
    missed_periods: tuple[OfficerRow, ...] = ()


# ---------------------------------------------------------------------------
# Small formatting helpers
# ---------------------------------------------------------------------------


def _long_date(value: date) -> str:
    return f"{value:%B} {value.day}, {value.year}"


def _short_date(value: date) -> str:
    return f"{value:%b} {value.day}"


def _iso(value: Optional[str]) -> Optional[date]:
    if not value:
        return None
    try:
        return date.fromisoformat(value[:10])
    except ValueError:
        return None


def _plural(count: int, word: str, plural: Optional[str] = None) -> str:
    return f"{count} {word if count == 1 else (plural or word + 's')}"


def _subject_safe(text: str) -> str:
    # A subject is a header: CR/LF in it would end the header early.
    return " ".join((text or "").split())


def _name(member: Any) -> str:
    return format_display_name(
        getattr(member, "first_name", None),
        getattr(member, "last_name", None),
        getattr(member, "preferred_name", None),
    )


def _given_name(member: Any) -> str:
    preferred: Optional[str] = getattr(member, "preferred_name", None)
    if preferred and preferred.strip():
        return preferred.strip()
    first: Optional[str] = getattr(member, "first_name", None)
    return (first or "").strip()


def _sort_key(member: Any) -> tuple[str, str]:
    return (
        (getattr(member, "last_name", None) or "").casefold(),
        (getattr(member, "first_name", None) or "").casefold(),
    )


def _req_name(req: Any) -> str:
    return getattr(req, "name", None) or "Requirement"


def _progress(ev: RequirementEvaluation) -> str:
    if ev.progress_required is None or ev.progress_current is None:
        return ""
    current = f"{ev.progress_current:g}"
    required = f"{ev.progress_required:g}"
    return f"{current} of {required} {ev.progress_unit or ''}".strip()


def _hours(value: float) -> str:
    return f"{value:g}"


def _link(link_base: str, path: str) -> str:
    return (link_base or "").rstrip("/") + path


def _table(headers: Sequence[str], rows: Iterable[Sequence[str]]) -> str:
    """A data table. *headers* are literals; each row's cells are markup."""
    head = "".join(f'<th style="{TH_STYLE}">{h}</th>' for h in headers)
    body = "".join(
        "<tr>"
        + "".join(f'<td style="{TD_STYLE}">{cell}</td>' for cell in row)
        + "</tr>"
        for row in rows
    )
    return (
        f'<table role="presentation" style="{TABLE_STYLE}">'
        f"<thead><tr>{head}</tr></thead><tbody>{body}</tbody></table>\n"
    )


def _heading(text: str) -> str:
    return f"<h2>{html.escape(text)}</h2>\n"


def _para(text: str) -> str:
    return f"<p>{html.escape(text)}</p>\n"


def _month_name(report: MonthlyReport) -> str:
    return f"{report.as_of:%B}"


def _rendered(
    *,
    subject: str,
    title: str,
    subtitle: str,
    body: list[str],
    text: list[str],
    accent: str,
    chip: str,
) -> RenderedEmail:
    return RenderedEmail(
        subject=_subject_safe(subject),
        title=title,
        subtitle=subtitle,
        body_html="".join(body),
        text="\n".join(text).strip() + "\n",
        accent=accent,
        chip=chip,
    )


# ---------------------------------------------------------------------------
# Who goes where
# ---------------------------------------------------------------------------


def escalation_for(report: MonthlyReport) -> Escalation:
    """The chief's three lists, from requirements with an escalation limit.

    Past the limit: days out reach the limit on the as-of date. Will pass:
    not past yet, but the limit falls on or before the next report's as-of
    date, so the member would be past it in that report, and the grader still
    reads it as a lapse on that day (``Lapse.holds_at_limit``). A missed periodic
    window is listed once with no day count (owner decision 2026-12-07).
    """
    past: list[EscalationRow] = []
    will_pass: list[EscalationRow] = []
    missed: list[EscalationRow] = []
    for month in report.members:
        member = month.graded.member
        for lapse in month.lapses:
            limit = getattr(lapse.requirement, "escalate_after_days", None)
            if limit is None:
                continue
            if lapse.missed_period:
                missed.append(
                    EscalationRow(
                        member,
                        lapse.requirement,
                        None,
                        None,
                        None,
                        _progress(lapse.evaluation) or None,
                    )
                )
                continue
            if lapse.since is None:
                continue
            days_out = (report.as_of - lapse.since).days
            crosses_on = lapse.since + timedelta(days=limit)
            if days_out >= limit:
                past.append(
                    EscalationRow(
                        member,
                        lapse.requirement,
                        lapse.since,
                        days_out,
                        crosses_on,
                        None,
                    )
                )
            elif crosses_on <= report.next_as_of and lapse.holds_at_limit:
                will_pass.append(
                    EscalationRow(
                        member,
                        lapse.requirement,
                        lapse.since,
                        days_out,
                        crosses_on,
                        None,
                    )
                )

    def order(row: EscalationRow) -> tuple[str, str, str]:
        return (*_sort_key(row.member), _req_name(row.requirement).casefold())

    return Escalation(
        past_limit=tuple(sorted(past, key=order)),
        will_pass=tuple(sorted(will_pass, key=order)),
        missed=tuple(sorted(missed, key=order)),
    )


def _lapse_detail(lapse: Lapse, as_of: date) -> str:
    if lapse.missed_period:
        progress = _progress(lapse.evaluation)
        return f"Missed: {progress}" if progress else "Missed this period"
    if lapse.since is None:
        return "Not met"
    days = (as_of - lapse.since).days
    return f"Out since {_long_date(lapse.since)} ({_plural(days, 'day')})"


def officer_sections(
    report: MonthlyReport, previous_out_ids: frozenset[str]
) -> OfficerSections:
    """The officer's lists: out of compliance, expiring, back in compliance.

    *previous_out_ids* is last month's out-of-compliance list from that
    month's send record. Someone on it who is no longer on the roster is not
    "back in compliance", so only members in this report are named.
    """
    out_rows: list[OfficerRow] = []
    missed_rows: list[OfficerRow] = []
    expiring: list[tuple[Any, Any, date]] = []
    current_ids: set[str] = set()
    out_ids: set[str] = set()
    by_id: dict[str, Any] = {}
    for month in report.members:
        member = month.graded.member
        member_id = str(member.id)
        current_ids.add(member_id)
        by_id[member_id] = member
        if month.graded.standing == _NON_COMPLIANT:
            out_ids.add(member_id)
            lapses = {str(lapse.requirement.id): lapse for lapse in month.lapses}
            items: list[tuple[Any, str]] = []
            for req, ev in month.graded.evaluations:
                lapse = lapses.get(str(req.id))
                if lapse is not None:
                    items.append((req, _lapse_detail(lapse, report.as_of)))
                elif is_unmet(ev):
                    progress = _progress(ev)
                    items.append(
                        (req, f"In progress: {progress}" if progress else "In progress")
                    )
            out_rows.append(OfficerRow(member, tuple(items)))
        else:
            misses = tuple(
                (lapse.requirement, _lapse_detail(lapse, report.as_of))
                for lapse in month.lapses
                if lapse.missed_period
            )
            if misses:
                missed_rows.append(OfficerRow(member, misses))
        # Everyone's, including a member already out of compliance: this is
        # the list an officer renews from.
        for req, ev in month.graded.evaluations:
            if ev.status != _COMPLETED:
                continue
            expires = _iso(ev.expiry_date)
            if expires is not None and report.as_of <= expires <= report.next_as_of:
                expiring.append((member, req, expires))

    back = [
        by_id[member_id]
        for member_id in previous_out_ids
        if member_id in current_ids and member_id not in out_ids
    ]
    return OfficerSections(
        out_of_compliance=tuple(sorted(out_rows, key=lambda r: _sort_key(r.member))),
        expiring_before_next=tuple(
            sorted(expiring, key=lambda e: (e[2], *_sort_key(e[0])))
        ),
        back_in_compliance=tuple(sorted(back, key=_sort_key)),
        missed_periods=tuple(sorted(missed_rows, key=lambda r: _sort_key(r.member))),
    )


# ---------------------------------------------------------------------------
# Member summary
# ---------------------------------------------------------------------------


def _member_status(
    ev: RequirementEvaluation, lapse: Optional[Lapse], as_of: date
) -> str:
    if lapse is not None:
        if lapse.missed_period:
            return _lapse_detail(lapse, as_of)
        if ev.status == _EXPIRED and lapse.since is not None:
            return f"Lapsed {_long_date(lapse.since)}"
        return _lapse_detail(lapse, as_of)
    if ev.status == _COMPLETED:
        if ev.excused:
            return "Excused"
        expires = _iso(ev.expiry_date)
        if expires is not None:
            return f"Met · expires {_long_date(expires)}"
        return "Met"
    if ev.status == "catch_up":
        deadline = _iso(ev.catch_up_deadline)
        return (
            f"Catch-up period until {_long_date(deadline)}"
            if deadline
            else "Catch-up period"
        )
    if ev.status == "not_applicable":
        return "Not applicable yet"
    progress = _progress(ev)
    return f"In progress: {progress}" if progress else "In progress"


def _missed_name(lapse: Lapse) -> str:
    """A missed requirement's name with the end of the window it missed."""
    ended = _iso(lapse.evaluation.window_end)
    name = _req_name(lapse.requirement)
    return f"{name} (period ended {_long_date(ended)})" if ended else name


def render_member_summary(
    org: Any, month: MemberMonth, report: MonthlyReport, link_base: str
) -> RenderedEmail:
    member = month.graded.member
    month_name = _month_name(report)
    as_of_text = _long_date(report.as_of)
    evaluations = month.graded.evaluations
    met, total = tally_standing(ev.status for _req, ev in evaluations)
    lapses = {str(lapse.requirement.id): lapse for lapse in month.lapses}
    link = _link(link_base, MY_TRAINING_PATH)
    given = _given_name(member)
    greeting = f"Hi {given}, here" if given else "Here"
    intro = (
        f"{greeting} is where your training stands at the close of {month_name}. "
        f"Everything below is as of {as_of_text}."
    )

    if total:
        standing_line = f"{met} of {total} requirements met"
    elif evaluations:
        # Every one is in its catch-up period or has had no session held:
        # "0 of 0 met" would read an empty denominator as a score.
        standing_line = "None of your requirements are graded yet"
    else:
        standing_line = "No training requirements apply to you"
    subtitle = f"As of {as_of_text} · {standing_line}"

    session_count = len(month.sessions_logged)
    logged_line = (
        f"{_hours(month.hours_logged)} hours across "
        f"{_plural(session_count, 'session')}"
    )

    body: list[str] = [_para(intro)]
    text: list[str] = [intro, ""]
    body.append(
        facts(
            [
                [
                    fact("Requirements", html.escape(standing_line)),
                    fact("Logged in " + month_name, html.escape(logged_line)),
                ]
            ]
        )
    )
    text += [
        f"Requirements: {standing_line}",
        f"Logged in {month_name}: {logged_line}",
        "",
    ]

    if evaluations:
        rows = []
        text.append("Your requirements")
        for req, ev in evaluations:
            status = _member_status(ev, lapses.get(str(req.id)), report.as_of)
            rows.append([html.escape(_req_name(req)), html.escape(status)])
            text.append(f"- {_req_name(req)}: {status}")
        body.append(_table(["Requirement", "Status"], rows))
        text.append("")
    else:
        line = "No training requirements apply to you this month."
        body.append(_para(line))
        text += [line, ""]

    if month.sessions_logged:
        sessions = ", ".join(month.sessions_logged)
        line = f"This month you logged: {logged_line} ({sessions})."
    else:
        line = f"This month you logged: {logged_line}."
    body.append(_para(line))
    text += [line, ""]

    if month.expiring:
        body.append(_heading("Expiring soon"))
        body.append(
            _table(
                ["Requirement", "Expires"],
                [
                    [html.escape(_req_name(req)), html.escape(_long_date(expires))]
                    for req, expires in month.expiring
                ],
            )
        )
        text.append("Expiring soon")
        text += [
            f"- {_req_name(req)}: {_long_date(expires)}"
            for req, expires in month.expiring
        ]
        text.append("")

    body.append(action(html.escape(link), "Open my training record"))
    text += [f"Open my training record: {link}", ""]

    real_lapses = [lapse for lapse in month.lapses if not lapse.missed_period]
    if real_lapses:
        names = ", ".join(_req_name(lapse.requirement) for lapse in real_lapses)
        note = (
            f"You are out of compliance on {names}. "
            "Talk to your training officer about getting it back on track."
        )
        body.append(callout("critical", "Needs your attention", html.escape(note)))
        text.append(f"Needs your attention: {note}")

    missed = [lapse for lapse in month.lapses if lapse.missed_period]
    if missed:
        # Each window's own end: a custom period can close mid-month, and the
        # next one need not have opened by the time this is sent.
        names = ", ".join(_missed_name(lapse) for lapse in missed)
        note = f"You did not meet {names}."
        body.append(callout("warning", "Missed last period", html.escape(note)))
        text.append(f"Missed last period: {note}")

    return _rendered(
        subject=f"Your {month_name} {report.as_of.year} training summary",
        title=f"Your {month_name} training summary",
        subtitle=subtitle,
        body=body,
        text=text,
        accent=ACCENT_BLUE,
        chip=MEMBER_CHIP,
    )


# ---------------------------------------------------------------------------
# Training officer report
# ---------------------------------------------------------------------------


def _officer_table(rows: tuple[OfficerRow, ...], column: str, text: list[str]) -> str:
    """A member-per-row table of requirement details; appends the text form."""
    cells = []
    for row in rows:
        name = _name(row.member)
        details = "<br>".join(
            with_subline(html.escape(_req_name(req)), html.escape(detail))
            for req, detail in row.items
        )
        cells.append([html.escape(name), details])
        text.append(f"- {name}")
        text += [f"    {_req_name(req)}: {detail}" for req, detail in row.items]
    return _table(["Member", column], cells)


def render_officer_report(
    org: Any, sections: OfficerSections, report: MonthlyReport, link_base: str
) -> RenderedEmail:
    month_name = _month_name(report)
    previous_month = f"{report.as_of.replace(day=1) - timedelta(days=1):%B}"
    as_of_text = _long_date(report.as_of)
    next_text = _long_date(report.next_as_of)
    out_count = len(sections.out_of_compliance)
    graded = sum(1 for m in report.members if m.graded.standing != "not_applicable")
    out_line = f"{_plural(out_count, 'member')} not in compliance"
    link = _link(link_base, COMPLIANCE_PATH)

    body: list[str] = []
    text: list[str] = [f"Training compliance as of {as_of_text}.", ""]
    body.append(
        facts(
            [
                [
                    fact("Members graded", str(graded)),
                    fact("Not in compliance", str(out_count)),
                ],
                [
                    fact(
                        "Expiring by " + html.escape(next_text),
                        str(len(sections.expiring_before_next)),
                    ),
                    fact("Back in compliance", str(len(sections.back_in_compliance))),
                ],
            ]
        )
    )
    text += [
        f"Members graded: {graded}",
        f"Not in compliance: {out_count}",
        f"Expiring by {next_text}: {len(sections.expiring_before_next)}",
        f"Back in compliance: {len(sections.back_in_compliance)}",
        "",
    ]

    body.append(_heading("Not in compliance"))
    text.append("Not in compliance")
    if sections.out_of_compliance:
        body.append(
            _officer_table(sections.out_of_compliance, "Unmet requirements", text)
        )
    else:
        at_risk = sum(1 for m in report.members if m.graded.standing == "at_risk")
        nobody_out = (
            f"No member is out of compliance. {_plural(at_risk, 'member')} "
            f"{'is' if at_risk == 1 else 'are'} at risk."
            if at_risk
            else "Every graded member is in compliance."
        )
        body.append(_para(nobody_out))
        text.append(nobody_out)
    text.append("")

    if sections.missed_periods:
        heading = "Missed a period, still in compliance overall"
        body.append(_heading(heading))
        text.append(heading)
        body.append(
            _officer_table(sections.missed_periods, "Missed requirements", text)
        )
        text.append("")

    if sections.expiring_before_next:
        heading = "Expiring before the next report"
        body.append(_heading(heading))
        body.append(
            _table(
                ["Member", "Requirement", "Expires"],
                [
                    [
                        html.escape(_name(member)),
                        html.escape(_req_name(req)),
                        html.escape(_long_date(expires)),
                    ]
                    for member, req, expires in sections.expiring_before_next
                ],
            )
        )
        text.append(heading)
        text += [
            f"- {_name(member)}: {_req_name(req)}, {_long_date(expires)}"
            for member, req, expires in sections.expiring_before_next
        ]
        text.append("")

    if sections.back_in_compliance:
        names = ", ".join(_name(m) for m in sections.back_in_compliance)
        line = f"Back in compliance since {previous_month}: {names}."
        body.append(_para(line))
        text += [line, ""]

    body.append(action(html.escape(link), "Open the compliance matrix"))
    text.append(f"Open the compliance matrix: {link}")

    return _rendered(
        subject=(
            f"{month_name} {report.as_of.year} training compliance report: {out_line}"
        ),
        title=f"{month_name} compliance report",
        subtitle=f"As of {as_of_text} · {out_line}",
        body=body,
        text=text,
        accent=ACCENT_AMBER,
        chip=OFFICER_CHIP,
    )


# ---------------------------------------------------------------------------
# Chief's escalation
# ---------------------------------------------------------------------------


def _limit(row: EscalationRow) -> str:
    limit = getattr(row.requirement, "escalate_after_days", None)
    return _plural(limit, "day") if limit is not None else ""


def render_chief_escalation(
    org: Any, escalation: Escalation, report: MonthlyReport, link_base: str
) -> Optional[RenderedEmail]:
    """The chief's email, or ``None`` in a month with nothing to escalate."""
    if escalation.is_empty():
        return None
    month_name = _month_name(report)
    as_of_text = _long_date(report.as_of)
    # One row per member and requirement: the headline counts people.
    past_count = len({str(r.member.id) for r in escalation.past_limit})
    if past_count:
        title = f"{_plural(past_count, 'member')} past their compliance limit"
    else:
        title = f"{month_name} training escalation"
    link = _link(link_base, COMPLIANCE_PATH)

    body: list[str] = []
    text: list[str] = [f"Training escalation as of {as_of_text}.", ""]
    body.append(
        facts(
            [
                [
                    fact("Past the limit", str(past_count)),
                    fact(
                        "Will pass before the next report",
                        str(len(escalation.will_pass)),
                    ),
                ]
            ]
        )
    )

    if escalation.past_limit:
        heading = "Past the limit"
        body.append(_heading(heading))
        body.append(
            _table(
                ["Member", "Requirement", "Out since", "Days out"],
                [
                    [
                        html.escape(_name(r.member)),
                        html.escape(_req_name(r.requirement)),
                        html.escape(_long_date(r.since)) if r.since else "",
                        with_subline(
                            html.escape(_plural(r.days_out or 0, "day")),
                            html.escape(f"limit {_limit(r)}"),
                        ),
                    ]
                    for r in escalation.past_limit
                ],
            )
        )
        text.append(heading)
        text += [
            f"- {_name(r.member)}: {_req_name(r.requirement)}, out since "
            f"{_long_date(r.since) if r.since else 'unknown'} "
            f"({_plural(r.days_out or 0, 'day')}; limit {_limit(r)})"
            for r in escalation.past_limit
        ]
        text.append("")

    if escalation.will_pass:
        heading = "Will pass the limit before the next report"
        body.append(_heading(heading))
        body.append(
            _table(
                ["Member", "Requirement", "Out since", "Passes the limit"],
                [
                    [
                        html.escape(_name(r.member)),
                        html.escape(_req_name(r.requirement)),
                        html.escape(_long_date(r.since)) if r.since else "",
                        html.escape(_short_date(r.crosses_on)) if r.crosses_on else "",
                    ]
                    for r in escalation.will_pass
                ],
            )
        )
        text.append(heading)
        text += [
            f"- {_name(r.member)}: {_req_name(r.requirement)}, passes the limit on "
            f"{_long_date(r.crosses_on) if r.crosses_on else 'unknown'}"
            for r in escalation.will_pass
        ]
        text.append("")

    if escalation.missed:
        heading = "Missed this period"
        body.append(_heading(heading))
        body.append(
            _table(
                ["Member", "Requirement", "Result"],
                [
                    [
                        html.escape(_name(r.member)),
                        html.escape(_req_name(r.requirement)),
                        html.escape(r.missed_detail or "Not met"),
                    ]
                    for r in escalation.missed
                ],
            )
        )
        text.append(heading)
        text += [
            f"- {_name(r.member)}: {_req_name(r.requirement)} "
            f"({r.missed_detail or 'not met'})"
            for r in escalation.missed
        ]
        text.append("")

    body.append(action(html.escape(link), "Review in The Logbook"))
    text += [f"Review in The Logbook: {link}", ""]

    why = (
        "Each requirement sets how long a member may be out of compliance "
        "before the chief is told. These members have reached, or will reach "
        "before the next report, that limit."
    )
    body.append(callout("neutral", "Why you're getting this", html.escape(why)))
    text.append(f"Why you're getting this: {why}")

    return _rendered(
        subject=f"{month_name} {report.as_of.year} training escalation: {title}",
        title=title,
        subtitle=f"As of {as_of_text}",
        body=body,
        text=text,
        accent=ACCENT_RED,
        chip=CHIEF_CHIP,
    )
