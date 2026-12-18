"""Structural invariants for the scheduled-task runners.

These are source-level checks rather than behavioral ones: the failure modes
they guard are (a) invisible in a single-org dev database and (b) only
reproducible by making a task fail mid-run against a real MySQL session, which
the unit suite does not have. Asserting the shape is cheap and catches the
drift, which is what actually happened — eight tasks re-implemented the
``_for_each_org`` loop inline and each copy lost a guard the helper documents.
"""

import ast
import re
from pathlib import Path

SOURCE = (
    Path(__file__).resolve().parent.parent / "app" / "services" / "scheduled_tasks.py"
)
TEXT = SOURCE.read_text()
TREE = ast.parse(TEXT)


def _functions_iterating_orgs() -> dict[str, str]:
    """Map function name -> source, for every function that selects orgs."""
    out = {}
    for node in ast.walk(TREE):
        if not isinstance(node, (ast.AsyncFunctionDef, ast.FunctionDef)):
            continue
        segment = ast.get_source_segment(TEXT, node) or ""
        if "select(Organization)" in segment:
            out[node.name] = segment
    return out


class TestScheduleRegistry:
    def test_every_scheduled_task_has_a_runner_and_vice_versa(self):
        """A SCHEDULE entry with no runner is advertised to operators but
        cannot be triggered; a runner with no SCHEDULE entry has no documented
        cadence and never appears in GET /scheduled/tasks."""
        sched = re.search(r"^SCHEDULE\s*=\s*\{(.*?)\n\}", TEXT, re.S | re.M).group(1)
        runners = re.search(
            r"^TASK_RUNNERS\s*=\s*\{(.*?)\n\}", TEXT, re.S | re.M
        ).group(1)
        sched_keys = set(re.findall(r'^\s{4}"([a-z_]+)":\s*\{', sched, re.M))
        runner_keys = set(re.findall(r'^\s{4}"([a-z_]+)":', runners, re.M))

        assert sched_keys, "no SCHEDULE entries parsed — regex drifted"
        assert runner_keys, "no TASK_RUNNERS entries parsed — regex drifted"
        assert sched_keys - runner_keys == set(), (
            "Scheduled tasks with no runner: " f"{sorted(sched_keys - runner_keys)}"
        )
        assert runner_keys - sched_keys == set(), (
            "Runners missing a SCHEDULE entry: " f"{sorted(runner_keys - sched_keys)}"
        )


class TestOrgIterationInvariants:
    def test_org_selects_skip_deactivated_organizations(self):
        """Every task fans mail/SMS/push out to members, so a deactivated
        department must not be picked up by the loop."""
        offenders = [
            name
            for name, src in _functions_iterating_orgs().items()
            if "Organization.active" not in src
        ]
        assert offenders == [], (
            "These task runners iterate organizations without filtering out "
            f"deactivated ones: {offenders}"
        )

    def test_org_loops_roll_back_on_failure(self):
        """All orgs in a run share one session. Without a rollback in the
        per-org handler, a failed flush leaves the session unusable and every
        *later* org in the same run fails too — so one bad org silently
        truncates the task for everyone after it."""
        offenders = [
            name
            for name, src in _functions_iterating_orgs().items()
            if "except Exception" in src and "db.rollback()" not in src
        ]
        assert offenders == [], (
            "These task runners catch a per-org exception but never roll the "
            f"session back: {offenders}"
        )


class TestRollingRecurrenceInvariants:
    def test_generated_occurrences_do_not_share_parent_attachments(self):
        """Deleting a child attachment must not unlink the parent's file."""
        from app.services.scheduled_tasks import ROLLING_OCCURRENCE_FIELDS

        assert "attachments" not in ROLLING_OCCURRENCE_FIELDS

    def test_generated_occurrences_keep_the_volunteer_setup_time(self):
        """A series set to ask volunteers in early asks it of every occurrence."""
        from app.services.scheduled_tasks import ROLLING_OCCURRENCE_FIELDS

        assert "volunteer_setup_minutes" in ROLLING_OCCURRENCE_FIELDS

    def test_the_runner_copies_the_named_fields(self):
        """Read by name, so the check above cannot drift onto some other
        tuple the runner happens to loop over first."""
        runner = next(
            node
            for node in TREE.body
            if isinstance(node, ast.AsyncFunctionDef)
            and node.name == "run_rolling_recurrence_extend"
        )
        loops = [
            node.iter.id
            for node in ast.walk(runner)
            if isinstance(node, ast.For) and isinstance(node.iter, ast.Name)
        ]

        assert "ROLLING_OCCURRENCE_FIELDS" in loops


def _in_app_notification_logs() -> list[tuple[int, str, dict[str, ast.expr]]]:
    """Every in-app NotificationLog(...) built in this module.

    Returns (line number, category literal or "?", keyword map) per call.
    """
    out = []
    for node in ast.walk(TREE):
        if not isinstance(node, ast.Call):
            continue
        func = node.func
        name = getattr(func, "id", None) or getattr(func, "attr", None)
        if name != "NotificationLog":
            continue
        kwargs = {kw.arg: kw.value for kw in node.keywords if kw.arg}
        channel = kwargs.get("channel")
        channel_txt = ast.get_source_segment(TEXT, channel) if channel else ""
        if "IN_APP" not in (channel_txt or "") and "in_app" not in (channel_txt or ""):
            continue
        cat = kwargs.get("category")
        cat_txt = (cat.value if isinstance(cat, ast.Constant) else None) or "?"
        out.append((node.lineno, cat_txt, kwargs))
    return out


class TestInAppNotificationNavigation:
    """An in-app notification is a dead end without somewhere to go.

    The notification card renders its action buttons from ``action_url`` and
    renders none at all when the field is empty, so a reminder that omits it
    reaches the member as a headline they cannot act on. Four categories
    shipped that way — both action-item reminders, event reminders and the
    series-end reminder — while every scheduling notification set one.
    """

    def test_every_in_app_notification_has_a_destination(self):
        calls = _in_app_notification_logs()
        assert calls, "no in-app NotificationLog calls parsed — matcher drifted"

        offenders = [
            f"{cat} (line {line})"
            for line, cat, kwargs in calls
            if "action_url" not in kwargs
        ]
        assert offenders == [], (
            "These in-app notifications give the member no way to reach what "
            f"they are about: {offenders}"
        )

    def test_action_urls_are_relative_paths(self):
        """NotificationCard navigates with react-router and ignores any URL
        that does not start with "/", so an absolute ``FRONTEND_URL/...``
        renders a button that silently does nothing when clicked. The email
        bodies in these same functions do need the absolute form, so both
        spellings are in scope together."""
        offenders = []
        for line, cat, kwargs in _in_app_notification_logs():
            value = kwargs.get("action_url")
            if value is None:
                continue
            src = (ast.get_source_segment(TEXT, value) or "").strip()
            if "FRONTEND_URL" in src or "http://" in src or "https://" in src:
                offenders.append(f"{cat} (line {line}): {src}")
        assert offenders == [], (
            "These in-app notifications point at an absolute URL the card "
            f"cannot navigate to: {offenders}"
        )
