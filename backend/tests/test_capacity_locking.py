"""Capacity checks count with a locking read, not just under a lock.

A limit — seats on a shift, `max_attendees` on an event, a role on an outreach
signup sheet — is enforced by counting what is there and then inserting. Two
requests arriving together both read the count before either commits, both
decide there is room, and the cap is exceeded by however many people tapped at
once. One request never races itself, so it survives every test that is not
this one (CLAUDE.md pitfall #27).

Locking the parent row is necessary and *not sufficient*, which is the part
that is easy to get wrong and impossible to see in review. Under InnoDB's
default REPEATABLE READ a plain SELECT answers from the snapshot taken at the
transaction's first read. Acquiring a row lock does not refresh that snapshot,
so a transaction that already read anything — every one of these runs behind an
endpoint that loaded the shift or event first — can take the lock, count, and
still see the tally from before the request that beat it committed. Only a
locking read is guaranteed to see the latest committed version.

So these assert two separate things: that the contended parent row is locked
(which serializes the decision), and that each capacity count is itself a
locking read (which makes the number current).
"""

import inspect
import io
import re
import textwrap
import tokenize
from datetime import date
from unittest.mock import AsyncMock

import pytest

from app.api.v1.endpoints import member_status
from app.mcp.oauth import McpOAuthService
from app.services import (
    event_request_service,
    event_service,
    finance_service,
    inventory_service,
    scheduling_service,
    storefront_service,
    testing_checklist_service,
)


@pytest.fixture(autouse=True)
def _department_today(monkeypatch):
    """The service asks the org for its date; answer with the same
    ``date.today()`` the fixtures here are built from."""
    monkeypatch.setattr(
        "app.services.scheduling_service.resolve_org_today",
        AsyncMock(return_value=date.today()),
    )


def _strip_comments(source: str) -> str:
    """Blank out comment text, preserving every line and column.

    The scan below is a regex over source, so a comment that merely *mentions*
    ``func.count`` or ``func.sum`` would otherwise register as a capacity query
    and throw the expected-count assertions off. That is not hypothetical: the
    comment explaining why the RSVP capacity check sums seats instead of
    counting rows names both aggregates, and tripped this file the moment it
    was written.

    Columns are preserved (comments become spaces rather than being deleted) so
    the parenthesis-balancing in _count_query_expressions still sees the same
    statement boundaries.
    """
    lines = source.splitlines(keepends=True)
    try:
        tokens = list(tokenize.generate_tokens(io.StringIO(source).readline))
    except (tokenize.TokenError, IndentationError):
        # A partial source that will not tokenize is scanned as-is rather than
        # silently returning nothing to check.
        return source

    for token in tokens:
        if token.type != tokenize.COMMENT:
            continue
        row, col = token.start
        line = lines[row - 1]
        lines[row - 1] = (
            line[:col] + " " * len(token.string) + line[col + len(token.string) :]
        )
    return "".join(lines)


def _source_of(obj) -> str:
    # Dedented so a method body tokenizes; comments blanked so prose about a
    # capacity check is never mistaken for one.
    return _strip_comments(textwrap.dedent(inspect.getsource(obj)))


def _count_query_expressions(source: str):
    """Yield (assigned_name, expression_text) for every capacity-tally query.

    Matches ``func.sum`` as well as ``func.count``. Both are how a cap gets
    measured here, and which one a given site uses is an implementation detail
    of what it counts: the event RSVP path moved from counting *rows* to
    summing *seats* when guests began consuming capacity, and a count-only
    detector would have quietly stopped covering it — the site would vanish
    from the scan rather than fail, and the invariant would retire itself
    without anyone deciding to retire it.

    The expression is extracted by balancing parentheses from the start of the
    statement, so a multi-line query builder is captured whole rather than by
    the line the aggregate happens to sit on.
    """
    for match in re.finditer(r"func\.(?:count|sum)\b", source):
        start = source.rfind("\n", 0, match.start()) + 1
        # Walk back over continuation lines to the statement that opens the
        # expression — the first line at or above this one whose parentheses
        # are not already unbalanced-open from an earlier line.
        while start > 0:
            prefix = source[:start]
            if prefix.count("(") == prefix.count(")"):
                break
            start = source.rfind("\n", 0, start - 1) + 1

        # Run to the end of the *statement*, not the first balanced paren: a
        # chained builder returns to depth 0 after `select(...)` and carries
        # the lock several calls later.
        depth = 0
        end = len(source)
        for index in range(start, len(source)):
            char = source[index]
            if char == "(":
                depth += 1
            elif char == ")":
                depth -= 1
            elif char == "\n" and depth == 0:
                end = index
                break

        expression = source[start:end]
        name_match = re.match(r"\s*(\w+)\s*=", expression)
        yield (name_match.group(1) if name_match else None, expression)


def _count_is_locking(source: str, name, expression: str) -> bool:
    """True when this count reaches the database as a locking read.

    Either the lock is chained onto the expression itself, or the query was
    assigned to a name and locked in a later statement (the shape used where
    optional filters are appended before execution).
    """
    if "with_for_update()" in expression:
        return True
    if name:
        return bool(
            re.search(
                rf"\b{re.escape(name)}\s*=\s*{re.escape(name)}\.with_for_update\(\)",
                source,
            )
        )
    return False


def _assert_every_count_locks(func, expected: int) -> None:
    source = _source_of(func)
    found = list(_count_query_expressions(source))
    assert len(found) == expected, (
        f"{func.__qualname__} has {len(found)} count queries, expected "
        f"{expected}. If a capacity check was added or removed, update this "
        f"count deliberately rather than loosening the assertion."
    )
    for name, expression in found:
        assert _count_is_locking(source, name, expression), (
            f"The capacity count in {func.__qualname__} is a plain read. "
            f"Under REPEATABLE READ it can return a stale tally even while "
            f"the parent row is locked, so the last seat goes to both "
            f"claimants. Add .with_for_update().\n\n{expression}"
        )


class TestTheExtractionItself:
    """The detector has to actually distinguish the two shapes."""

    def test_a_chained_lock_is_recognized(self):
        source = "q = select(func.count()).where(x).with_for_update()\n"
        name, expression = next(iter(_count_query_expressions(source)))
        assert _count_is_locking(source, name, expression)

    def test_a_plain_count_is_rejected(self):
        source = "q = select(func.count()).where(x)\n"
        name, expression = next(iter(_count_query_expressions(source)))
        assert not _count_is_locking(source, name, expression)

    def test_a_seat_sum_is_detected(self):
        """A capacity tally written as a sum is still a capacity tally.

        The RSVP path counts seats (1 + guest_count) rather than rows, so a
        detector that only knew func.count would have silently stopped
        watching it.
        """
        source = (
            "q = (\n"
            "    select(func.coalesce(func.sum(1 + EventRSVP.guest_count), 0))\n"
            "    .where(x)\n"
            "    .with_for_update()\n"
            ")\n"
        )
        found = list(_count_query_expressions(source))
        assert len(found) == 1
        name, expression = found[0]
        assert _count_is_locking(source, name, expression)

    def test_a_plain_seat_sum_is_rejected(self):
        source = "q = select(func.coalesce(func.sum(1 + x.guests), 0)).where(y)\n"
        name, expression = next(iter(_count_query_expressions(source)))
        assert not _count_is_locking(source, name, expression)

    def test_a_lock_applied_in_a_later_statement_is_recognized(self):
        source = "q = select(func.count()).where(x)\nq = q.with_for_update()\n"
        name, expression = next(iter(_count_query_expressions(source)))
        assert name == "q"
        assert _count_is_locking(source, name, expression)

    def test_another_querys_lock_does_not_count(self):
        """The load-bearing case: a lock elsewhere in the function must not
        exempt the count. This is how "locked, therefore consistent" got
        written down as true."""
        source = (
            "row = select(Event).where(x).with_for_update()\n"
            "q = select(func.count()).where(y)\n"
        )
        name, expression = next(iter(_count_query_expressions(source)))
        assert not _count_is_locking(source, name, expression)

    def test_a_multi_line_builder_is_captured_whole(self):
        source = (
            "q = (\n"
            "    select(func.count())\n"
            "    .where(x)\n"
            "    .with_for_update()\n"
            ")\n"
        )
        name, expression = next(iter(_count_query_expressions(source)))
        assert ".where(x)" in expression
        assert _count_is_locking(source, name, expression)


class TestShiftSeatCapacity:
    def test_get_shift_by_id_can_lock(self):
        signature = inspect.signature(
            scheduling_service.SchedulingService.get_shift_by_id
        )
        assert "for_update" in signature.parameters

    def test_every_assignment_path_locks_the_shift(self):
        """The named-seat cap applies to officer-made assignments too — a seat
        on a crew is one seat whoever fills it — so the lock cannot be
        conditional on self_signup."""
        source = _source_of(scheduling_service.SchedulingService.create_assignment)

        assert "for_update=True" in source, (
            "create_assignment must lock the shift row on every path. "
            "_validate_assignment_candidate enforces the named-seat cap "
            "regardless of enforce_capacity, so an officer assignment races "
            "a self-signup for the last Driver seat."
        )
        assert "for_update=self_signup" not in source

    def test_both_seat_counts_are_locking_reads(self):
        _assert_every_count_locks(
            scheduling_service.SchedulingService._validate_assignment_candidate,
            # The fourth is the training seat's own count: a training seat
            # has its own capacity, so two trainees racing for one seat need
            # the same locking read the crew seats have.
            expected=4,
        )


class TestEventRsvpCapacity:
    def test_the_event_row_is_locked_before_counting(self):
        source = _source_of(event_service.EventService.create_or_update_rsvp)
        assert "with_for_update()" in source

    def test_the_rsvp_count_is_a_locking_read(self):
        # Two: the capacity check, and (2026-11-21) the check that guests a
        # volunteer brings fit the room left, which runs before the row is
        # touched because a volunteer is never waitlisted.
        _assert_every_count_locks(
            event_service.EventService.create_or_update_rsvp, expected=2
        )

    def test_waitlist_promotion_is_locked_too(self):
        """Promotion reads capacity and inserts a going RSVP — same shape."""
        source = _source_of(event_service.EventService.promote_from_waitlist)
        assert "with_for_update()" in source

    def test_the_promotion_count_is_a_locking_read(self):
        _assert_every_count_locks(
            event_service.EventService.promote_from_waitlist, expected=1
        )


class TestOutreachRoleSeats:
    """The lock and the count live in two helpers (2026-12-12) so that signing
    up for a role and waiting for one read the same answer. The guards follow
    them there, and pin that both callers go through them."""

    def test_the_request_row_is_locked_before_counting_a_role(self):
        source = _source_of(event_request_service._lock_sheet_roles)
        assert "with_for_update()" in source, (
            "Two members claiming the last Educator seat both read '0 taken' "
            "unless the request row serializes them."
        )

    def test_the_role_seat_count_is_a_locking_read(self):
        _assert_every_count_locks(event_request_service._role_seats_taken, expected=1)

    def test_the_waiting_list_check_is_a_locking_read(self):
        source = _source_of(event_request_service._role_has_waiters)
        assert "with_for_update()" in source, (
            "Under REPEATABLE READ a plain read can miss a member who joined "
            "the line just before the owner lock was taken, and hand their "
            "seat to a direct signup."
        )

    def test_the_waiting_list_cap_is_counted_under_the_lock(self):
        from app.services import sheet_waitlist_service

        _assert_every_count_locks(sheet_waitlist_service.join_waitlist, expected=1)

    @pytest.mark.parametrize(
        "resolver",
        [
            event_request_service.resolve_outreach_signup_role,
            event_request_service.resolve_outreach_waitlist_role,
        ],
    )
    def test_both_role_decisions_lock_then_count_under_the_lock(self, resolver):
        source = _source_of(resolver)
        lock = source.find("_lock_sheet_roles(")
        count = source.find("_role_seats_taken(")
        assert -1 < lock < count, (
            f"{resolver.__qualname__} must lock the sheet's owner row and then "
            f"count the role's seats through the locking helpers; a count of "
            f"its own, or one made before the lock, reopens the race."
        )
        assert "func.count" not in source


class TestFinanceApprovalStepLocking:
    """approve_step/deny_step read-then-write the same status field
    approve_by_token/deny_by_token already lock. Two authorized approvers
    acting on the same pending step both pass the not-pending check off a
    plain SELECT unless that read is locking too — the same shape as a
    seat-capacity race, just with a status transition instead of a count."""

    def test_approve_step_locks_the_record(self):
        source = _source_of(finance_service.FinanceService.approve_step)
        assert "with_for_update()" in source, (
            "Two approvers acting on the same step concurrently both see "
            "PENDING off a plain SELECT and both finalize -- double-"
            "encumbering the budget -- unless this read locks the row, "
            "matching approve_by_token."
        )

    def test_deny_step_locks_the_record(self):
        source = _source_of(finance_service.FinanceService.deny_step)
        assert "with_for_update()" in source, (
            "Same race as approve_step, on the deny path -- matching " "deny_by_token."
        )


class TestFinanceBudgetCeilingOnUpdate:
    """PUT /budgets/{id} sets amount_budgeted directly and is a second way
    to move the same value _mutate_budget's hard ceiling protects. A plain
    read-then-write here is the same shape as the capacity races above:
    the row has to be locked, and the reduction has to be checked against
    the locked row's current amount_spent + amount_encumbered."""

    def test_update_budget_locks_the_row(self):
        source = _source_of(finance_service.FinanceService.update_budget)
        assert "with_for_update()" in source, (
            "update_budget must lock the budget row before checking a "
            "reduced amount_budgeted against amount_spent + "
            "amount_encumbered, or a concurrent spend can race past the "
            "check the same way an unlocked capacity count does."
        )
        assert "BudgetLimitExceededError" in source, (
            "A reduction below what is already committed must raise the "
            "same ceiling error _mutate_budget raises, not silently persist."
        )


class TestFinanceDisbursementLocking:
    """mark_pr_paid/cancel_purchase_request/mark_expense_paid/issue_check/
    void_check each read-then-write a status field and, on the money-movement
    ones, a Budget total the same way approve_step/deny_step did before
    FIN-10 -- two concurrent calls on the same request/report/check both pass
    the precondition check off a plain SELECT and both mutate the ledger.
    cancel_purchase_request has to lock too, not just mark_pr_paid: an
    unlocked cancel racing a locked mark_pr_paid would otherwise flush a
    stale status=CANCELLED write over an already-committed PAID row once its
    own write finally lands."""

    def test_mark_pr_paid_locks_the_request(self):
        source = _source_of(finance_service.FinanceService.mark_pr_paid)
        assert "with_for_update()" in source, (
            "Two concurrent mark-paid calls on the same request both see "
            "APPROVED off a plain SELECT and both move budget from "
            "encumbered to spent -- unless this read locks the row."
        )

    def test_cancel_purchase_request_locks_the_request(self):
        source = _source_of(finance_service.FinanceService.cancel_purchase_request)
        assert "with_for_update()" in source, (
            "An unlocked cancel can read a stale pre-payment snapshot and "
            "overwrite an already-committed PAID status with CANCELLED once "
            "mark_pr_paid's lock clears."
        )

    def test_mark_expense_paid_locks_the_report(self):
        source = _source_of(finance_service.FinanceService.mark_expense_paid)
        assert "with_for_update()" in source, (
            "Two concurrent mark-paid calls on the same report both see "
            "APPROVED off a plain SELECT and both add every line item's "
            "amount to spent -- unless this read locks the row."
        )

    def test_issue_check_locks_the_request(self):
        source = _source_of(finance_service.FinanceService.issue_check)
        assert "with_for_update()" in source, (
            "Two concurrent issue calls on the same check request both see "
            "APPROVED off a plain SELECT and both add the amount to spent "
            "-- unless this read locks the row."
        )

    def test_void_check_locks_the_request(self):
        source = _source_of(finance_service.FinanceService.void_check)
        assert "with_for_update()" in source, (
            "Two concurrent void calls on the same check both see ISSUED "
            "off a plain SELECT and both subtract the amount from spent -- "
            "unless this read locks the row."
        )

    def test_void_check_reverses_spend_through_the_shared_locked_mutator(self):
        source = _source_of(finance_service.FinanceService.void_check)
        assert "_mutate_budget(" in source, (
            "void_check must reverse spend through _mutate_budget (like "
            "_encumber_budget/_release_encumbrance/_add_to_spent), not a "
            "duplicated inline read-then-write on Budget.amount_spent -- "
            "that plain read can answer from a stale REPEATABLE READ "
            "snapshot and silently discard a concurrent writer's spend."
        )
        assert (
            "budget.amount_spent -" not in source
        ), "void_check must not mutate Budget.amount_spent directly."


class TestFinanceWorkflowLocking:
    """The non-ledger transitions beside FIN-31's five: submit, update and the
    ordered/received marks. None touches a Budget, but each reads a status and
    then writes off it, so two concurrent submits of one draft both pass the
    DRAFT check and build two approval chains. Each now reads its entity
    through the getter's ``for_update`` path, which locks and refreshes it.
    ``test_finance_submit_race.py`` drives the submit case on real
    connections."""

    @pytest.mark.parametrize(
        "getter",
        ["get_purchase_request", "get_expense_report", "get_check_request"],
    )
    def test_getter_locks_and_refreshes_when_asked(self, getter):
        source = _source_of(getattr(finance_service.FinanceService, getter))
        assert "with_for_update()" in source
        assert "populate_existing=True" in source, (
            "A locked read that leaves an already-loaded instance stale checks "
            "the status the endpoint saw, not the one the lock protects."
        )

    @pytest.mark.parametrize(
        "method",
        [
            "submit_purchase_request",
            "submit_expense_report",
            "submit_check_request",
            "update_purchase_request",
            "update_expense_report",
            "update_check_request",
            "mark_pr_ordered",
            "mark_pr_received",
        ],
    )
    def test_transition_reads_its_entity_locked(self, method):
        source = _source_of(getattr(finance_service.FinanceService, method))
        assert "for_update=True" in source, (
            f"{method} reads a status and writes off it; without the locked "
            "read two concurrent calls both pass the status check."
        )


class TestFinanceDuesPaymentLocking:
    """record_dues_payment reads MemberDues, appends a DuesPayment, and
    recomputes amount_paid/status from dues.payments (_apply_payment_totals)
    -- a read-then-write of an aggregate, the same shape FIN-31 fixed for
    Budget. Two concurrent payments against the same dues row would otherwise
    both load the ledger before either commits, both append their own row,
    and the second to flush would overwrite amount_paid with a total that
    excludes the first payment: the ledger row itself survives, but the
    cached total silently drops it, understating what the member has paid."""

    @pytest.mark.parametrize(
        "method", ["record_dues_payment", "reverse_dues_payment", "_dues_owed_again"]
    )
    def test_every_change_to_the_ledger_goes_through_the_lock(self, method):
        source = _source_of(getattr(finance_service.FinanceService, method))
        assert "_lock_dues_with_ledger(" in source, (
            f"{method} re-derives amount_paid from the ledger, so without the "
            "lock the second of two concurrent changes overwrites the total "
            "with one that excludes the first."
        )

    def test_the_lock_covers_the_dues_row_and_the_ledger(self):
        source = _source_of(finance_service.FinanceService._lock_dues_with_ledger)
        assert source.count("with_for_update()") == 2, (
            "The dues row's lock makes concurrent changes take turns, and the "
            "ledger needs a locking read of its own: a plain one answers from "
            "the snapshot taken before the wait (CLAUDE.md pitfall #27)."
        )


class TestTestingRunImplicitFirstRun:
    """The department's first mark opens a run implicitly. Two testers tapping
    at the same moment both saw no run and both opened one, splitting the
    marks across a pair nobody meant to have — a one-per-thing invariant
    enforced by read-then-insert, the same shape as a seat count.

    The organization row was already locked here; the re-check inside that
    lock was a plain SELECT, which under REPEATABLE READ still answered from
    the snapshot taken before the lock. That is the half that is easy to miss:
    the lock was present and the answer was still stale.
    """

    def test_start_run_locks_the_organization_row(self):
        source = _source_of(testing_checklist_service.TestingChecklistService.start_run)
        assert "with_for_update()" in source, (
            "start_run must serialize on the organization row, or two "
            "administrators opening a run together create two."
        )

    def test_the_reuse_existing_recheck_is_a_locking_read(self):
        source = _source_of(testing_checklist_service.TestingChecklistService.start_run)
        assert "for_update=True" in source, (
            "The reuse_existing re-check must be a locking read. A plain "
            "current_run() inside the lock answers from the pre-lock "
            "snapshot, so the loser of the race still sees no run and opens "
            "a second one (CLAUDE.md pitfall #27)."
        )

    def test_current_run_can_lock(self):
        source = _source_of(
            testing_checklist_service.TestingChecklistService.current_run
        )
        assert "with_for_update()" in source, (
            "current_run(for_update=True) must take a row lock; a plain read "
            "answers from the transaction's snapshot."
        )
        assert "populate_existing" in source, (
            "The locking read must also refresh: the run may already be in "
            "the session's identity map from the plain read that preceded the "
            "lock, and without populate_existing the locked row is discarded "
            "in favour of the stale instance."
        )


class TestFirstLotLedgerTransition:
    """An item crosses from the `quantity` column to the lot ledger exactly
    once, when its first lot is recorded — and whatever was on the shelf is
    copied into an opening-balance lot on the way. Read-then-write, so the
    same shape as a seat count: two deliveries recorded in the same moment
    both saw no lot, both read the same positive quantity, and both wrote it
    into a lot of their own. That is not an over-count on a tally, it is stock
    the department does not have, offered for issue.
    """

    def test_the_item_rows_are_locked(self):
        source = _source_of(
            inventory_service.InventoryService._carry_forward_column_stock
        )
        assert "with_for_update()" in source, (
            "The item rows are what both deliveries share — the lot that "
            "would conflict does not exist yet — so the transition serializes "
            "on them or not at all."
        )

    def test_both_reads_are_locking(self):
        """The lock alone is not enough; both halves of pitfall #27 apply.

        Under REPEATABLE READ a plain SELECT answers from the snapshot taken
        at the transaction's first read, which predates the lock. Both the
        item read and the lot-existence read have to be current for that
        reason -- whichever side loses the race must see the winner's
        committed write, not the pre-race snapshot.
        """
        source = _source_of(
            inventory_service.InventoryService._carry_forward_column_stock
        )
        assert source.count("with_for_update()") == 2, (
            "Both the item read and the lot-existence read must be locking "
            f"reads; found {source.count('with_for_update()')}."
        )

    def test_the_lock_is_not_conditioned_on_quantity(self):
        """A `quantity > 0` filter on the *locking* SELECT locks nothing for
        a row currently at 0 -- a concurrent edit raising it moments later
        takes no lock either, commits freely, and is never revisited: this
        call already decided, correctly at the time, that the item had
        nothing to carry. The edit's units then sit in the column forever
        unread, because the delivery lot this call creates for the item
        makes every reader stop consulting `quantity` for it. Every target
        item must be locked unconditionally; the quantity check belongs
        only in the Python filtering that runs after the lock is held.
        """
        source = _source_of(
            inventory_service.InventoryService._carry_forward_column_stock
        )
        first_select = source.index("select(InventoryItem)")
        first_lock = source.index(".with_for_update()", first_select)
        item_select = source[first_select:first_lock]
        assert "InventoryItem.quantity" not in item_select, (
            "The item-locking SELECT's WHERE clause must not filter on "
            "quantity -- see the docstring above for the race this reopens."
        )


class TestRetireItemBlockerCounts:
    """retire_item locks the item row before checking whether it can be
    retired, but the lock alone only serializes writes to the item itself.
    The two counts _deactivation_block_reason runs against CheckOutRecord
    and ItemIssuance are a separate read, and under REPEATABLE READ a plain
    SELECT there still answers from this transaction's first-read snapshot
    -- predating the item lock -- so retirement could wait for, acquire,
    win the item lock, and still count zero active holdings for a checkout
    or pool issuance a concurrent request committed while it waited.
    """

    def test_both_blocker_counts_are_locking(self):
        source = _source_of(
            inventory_service.InventoryService._deactivation_block_reason
        )
        assert source.count("with_for_update()") == 2, (
            "Both the checkout count and the pool-issuance count must be "
            f"locking reads; found {source.count('with_for_update()')}."
        )

    def test_the_pool_issuance_check_is_not_gated_on_tracking_type(self):
        """tracking_type is editable through the generic update_item PATCH
        with no check against outstanding holdings -- gating this check on
        the item's *current* tracking_type let a caller switch a pool item
        to individual specifically to skip it, then retire the item over
        units still checked out to a member."""
        source = _source_of(
            inventory_service.InventoryService._deactivation_block_reason
        )
        assert "TrackingType.POOL" not in source, (
            "The pool-issuance count must run unconditionally, not only "
            "when the item's current tracking_type is POOL -- see the "
            "docstring above for the bypass this reopens."
        )


class TestLockedMutationsUseTheSharedHelper:
    """assign_item_to_user, checkout_item, and issue_from_pool each lock
    the item before mutating it, but three of them used to do it with their
    own inline SELECT ... FOR UPDATE instead of the shared _get_item_locked
    helper -- missing the populate_existing=True that helper's own
    docstring explains is required, not cosmetic. distribute_items (the
    scan/distribution batch flow) preloads a candidate item unlocked, in
    the same session/transaction, before calling into any of these -- so
    without populate_existing, a concurrent write committed while the lock
    was awaited (e.g. a retirement) would be invisible: the stale, pre-race
    Python object from the preload is what these methods would keep
    reading, not the row the locking SELECT itself just fetched.
    """

    def test_assign_checkout_and_issue_use_get_item_locked(self):
        for method in (
            inventory_service.InventoryService.assign_item_to_user,
            inventory_service.InventoryService.checkout_item,
            inventory_service.InventoryService._issue_from_pool,
        ):
            source = _source_of(method)
            assert "_get_item_locked(" in source, (
                f"{method.__name__} must lock its item via _get_item_locked, "
                "not a duplicated inline SELECT ... FOR UPDATE."
            )


class TestStorefrontStockCapacity:
    """A store product's stock, window cap and per-member cap are the same
    read-then-write as a shift seat, and the storefront was never in this
    file. It had the half that is easy to see -- ``_lock_products`` takes a
    ``FOR UPDATE`` on every product in the cart -- and not the half that is
    not: the tallies it then compares against were plain reads.

    ``create_order`` reads the store settings row before it reaches the
    lock, so its REPEATABLE READ snapshot is already open by then. The
    second of two simultaneous submissions blocked on the product lock,
    waited, acquired it, counted -- and still saw the tally from before the
    first one committed, so both members were sold the last shirt.
    """

    def test_both_availability_tallies_are_locking_reads(self):
        _assert_every_count_locks(
            storefront_service.StorefrontService._ordered_quantities,
            expected=1,
        )

    def test_the_order_path_asks_for_the_lock(self):
        """The tally is shared with the browse path, which must NOT lock --
        rendering the store would otherwise take write locks on every order
        item in the window. So the lock is a parameter, and this asserts the
        capacity-checking caller actually passes it."""
        source = _source_of(storefront_service.StorefrontService._price_lines)
        assert source.count("for_update=True") == 2, (
            "_price_lines must request a locking read for both the window "
            "tally and the per-member tally; found "
            f"{source.count('for_update=True')}."
        )

    def test_the_browse_path_does_not_lock(self):
        source = _source_of(storefront_service.StorefrontService._build_offers)
        assert "for_update" not in source, (
            "_build_offers renders the member-facing store. Taking row locks "
            "there would block order submission behind every page view."
        )


class TestStoreWindowChangesLockLikeCheckout:
    """Cancelling or deleting a store window races a checkout into it, and
    cancelling one races a payment on its orders. Each side must take the same
    locks, and read again under them, or the second one acts on what it read
    before the first committed: an order left open in a cancelled window, an
    order whose window was deleted out from under it, or money recorded on an
    order the batch then cancelled."""

    def test_checkout_rereads_the_window_status_under_its_lock(self):
        source = _source_of(storefront_service.StorefrontService._price_lines)
        assert "select(StoreOrderWindow.status)" in source
        assert "StoreWindowStatus.OPEN" in source

    def test_cancel_and_delete_take_checkouts_locks(self):
        for method in (
            storefront_service.StorefrontService.cancel_window,
            storefront_service.StorefrontService.delete_window,
        ):
            source = _source_of(method)
            assert "self._lock_window(" in source, method.__name__
            assert "with_for_update()" in source, method.__name__

    def test_the_window_lock_follows_checkouts_order(self):
        source = _source_of(storefront_service.StorefrontService._lock_window)
        assert source.index("select(StoreSettings") < source.index(
            "select(StoreOrderWindow"
        )

    def test_cancelling_a_window_commits_once(self):
        source = _source_of(storefront_service.StorefrontService.cancel_window)
        assert source.count("commit()") == 1
        assert "self.cancel_order(" not in source

    def test_a_payment_report_locks_its_order(self):
        source = _source_of(storefront_service.StorefrontService.report_payment)
        assert "for_update=True" in source


class TestMembershipTierEligibility:
    """A tier id is what `User.membership_type` stores, and two different
    endpoints decide whether one is a legal value to write or a safe one to
    delete: `change_membership_type` reads the ladder to accept or reject a
    caller's chosen tier, and `update_membership_tier_config` counts who
    holds each rung before letting one be removed or renamed. Unserialized,
    the two can pass each other: a member gets set to a tier the other
    request is mid-way through deleting, or a tier is deleted out from under
    a member the other request just placed on it — either way, a member
    lands on a tier id `split_membership_type` does not recognise and falls
    out of the operational body and the electorate with nothing reporting it
    (USR-07 pass 5).

    Both lock the same `Organization` row before deciding, which is enough
    to serialize the two against *each other* — whichever gets the lock
    first is fully committed before the other's own lock request is granted,
    so neither can act on a config the other is still in the middle of
    changing. `MembershipTierService.advance_all` takes the same lock for its
    whole scan (USR-10a), and the config edit reads its occupancy count in a
    snapshot taken after the lock, so the count sees whatever any of the three
    committed first. ``test_membership_tier_lock_race.py`` drives the scan
    against the edit on real connections.
    """

    def test_change_membership_type_locks_the_organization_row(self):
        """Asserts two locks, not one: the User lock here predates this
        finding (pass 2, a different race) and would satisfy a bare
        "with_for_update() in source" check whether or not the Organization
        row is ever locked -- exactly the false-pass shape this file's own
        module docstring warns a plain-presence check can produce.
        """
        source = _source_of(member_status.change_membership_type)
        assert source.count("with_for_update()") == 2, (
            "change_membership_type must lock both the target member row "
            "(pre-existing) and the organization row (this finding) before "
            "reading the tier ladder, or a config edit removing the tier it "
            f"just validated can commit before this request does; found "
            f"{source.count('with_for_update()')} lock(s)."
        )

    def test_update_membership_tier_config_locks_the_organization_row(self):
        source = _source_of(member_status.update_membership_tier_config)
        assert "with_for_update()" in source, (
            "update_membership_tier_config must lock the organization row "
            "before counting who holds each tier, or a concurrent "
            "change_membership_type can land a member on a tier this "
            "request is about to remove."
        )

    def test_the_organization_lock_is_taken_before_the_member_lock(self):
        """Lock order matters, not just presence. Every writer of a member's
        tier locks the Organization row first and the member row second:
        `change_membership_type` (whose member lock is a pre-existing one for
        the rank/class invariant) and `MembershipTierService.advance_all`,
        which holds the Organization lock for its whole scan (USR-10a) and
        locks members one at a time inside it. Either taking them the other
        way round is the AB/BA deadlock: one transaction holding a member row
        and waiting on the organization row, the other holding the
        organization row and waiting on that same member row.
        """
        from app.services.membership_tier_service import MembershipTierService

        # advance_all's member reads and locks live in the scan it calls.
        for writer, member_marker in (
            (member_status.change_membership_type, "select(User)"),
            (MembershipTierService.advance_all, "self._advance_members("),
        ):
            source = _source_of(writer)
            org_lock_pos = source.find("select(Organization)")
            user_lock_pos = source.find(member_marker)
            assert 0 <= org_lock_pos < user_lock_pos, (
                f"{writer.__qualname__} must lock the Organization row before "
                "any member row."
            )
            assert ".with_for_update()" in source[org_lock_pos:user_lock_pos], (
                f"{writer.__qualname__} reads the Organization row first but "
                "does not lock it."
            )
        scan = _source_of(MembershipTierService._advance_members)
        assert "select(Organization)" not in scan, (
            "the scan must not take the Organization lock itself; advance_all "
            "holds it for the scan's whole duration"
        )

        no_member_lock_source = _source_of(member_status.update_membership_tier_config)
        assert "select(User)" not in no_member_lock_source, (
            "update_membership_tier_config taking an individual member row "
            "lock would reintroduce the AB/BA ordering this test guards "
            "against — see the class docstring."
        )

    def test_the_occupancy_count_is_read_after_the_lock_in_a_fresh_snapshot(self):
        """The count is a plain read; its snapshot must postdate the lock."""
        source = _source_of(member_status.update_membership_tier_config)
        commit_pos = source.find("await db.commit()")
        lock_pos = source.find(".with_for_update()")
        count_pos = source.find("_tier_member_counts(")
        assert 0 <= commit_pos < lock_pos < count_pos, (
            "update_membership_tier_config must end its read-only transaction "
            "before taking the Organization lock, so the occupancy count is "
            "not answered from a snapshot older than the lock."
        )


class TestRoomBookingLocking:
    """EV-26: a room's overlap check is a read-then-write like a seat cap, over
    a time range instead of a count. The booking lock is per organization (see
    OrganizationLock's docstring for why not per room), and update_event must
    take it before its event-row lock so every path locks in one order.
    ``test_room_booking_race.py`` drives both on real connections."""

    def test_the_overlap_check_takes_the_lock_and_reads_locked(self):
        from app.services.location_service import LocationService

        source = _source_of(LocationService.check_overlapping_events)
        assert "lock_room_bookings(" in source
        assert "with_for_update()" in source, (
            "Without a locking read the check answers from the request's "
            "snapshot and misses a booking committed while it waited."
        )

    def test_update_event_locks_bookings_before_the_event_row(self):
        source = _source_of(event_service.EventService.update_event)
        assert source.index("lock_room_bookings(") < source.index(
            "with_for_update()"
        ), (
            "update_event locks its event row; taking the booking lock after "
            "it inverts the order every other booker uses."
        )


class TestProgramEnrollmentLocking:
    """The duplicate-ACTIVE check of an enrollment is a read-then-insert. It
    runs under the department's enrollment lock with a locking read, in the
    helper that enrolling by hand and converting an applicant share;
    ``test_program_enrollment_race.py`` drives it on real connections."""

    def test_the_duplicate_check_is_locked_and_reads_locked(self):
        from app.services.training_program_service import TrainingProgramService

        source = _source_of(TrainingProgramService.add_enrollment_rows)
        assert "PROGRAM_ENROLLMENT" in source
        assert source.index("lock_organization_scope(") < source.index(
            "with_for_update()"
        )

    def test_both_ways_of_enrolling_use_it(self):
        from app.services.membership_pipeline_service import MembershipPipelineService
        from app.services.training_program_service import TrainingProgramService

        for method in (
            TrainingProgramService.enroll_member,
            MembershipPipelineService._auto_enroll_probationary,
        ):
            assert "add_enrollment_rows(" in _source_of(method)


class TestLegalDraftCap:
    """A member's open legal drafts are capped per type (DOC-8): a count then
    an insert. ``test_legal_documents_draft_cap.py`` drives the race on real
    connections."""

    def test_the_proposer_row_is_locked_before_counting(self):
        from app.services.legal_service import LegalDocumentService

        source = _source_of(LegalDocumentService._assert_under_draft_cap)
        assert source.count("with_for_update()") == 2
        assert source.index("select(User.id)") < source.index("func.count(")

    def test_the_open_draft_count_is_a_locking_read(self):
        from app.services.legal_service import LegalDocumentService

        _assert_every_count_locks(
            LegalDocumentService._assert_under_draft_cap, expected=1
        )

    def test_create_draft_runs_the_check(self):
        from app.services.legal_service import LegalDocumentService

        source = _source_of(LegalDocumentService.create_draft)
        assert source.index("_assert_under_draft_cap(") < source.index("self.db.add(")


class TestChiefOverrideOverlapLocking:
    """A Chief's override is refused when a live override for the same member
    already covers part of its dates: a read-then-insert. Two grants sent
    together (a double-tap, two tabs) both read "no overlap" and both insert,
    leaving two live overrides over one day, so revoking either looks as though
    it did nothing (TR-17 pass 14, TR14-1)."""

    def test_the_requirement_row_is_locked_before_the_overlap_read(self):
        from app.services.requirement_override_service import (
            RequirementOverrideService,
        )

        source = _source_of(RequirementOverrideService.grant)
        assert "with_for_update()" in source, (
            "grant must lock the requirement row to serialize two grants "
            "for the same requirement."
        )
        assert source.index("with_for_update()") < source.index(
            "list_overrides("
        ), "The lock must be taken before the overlap check reads."

    def test_the_overlap_read_is_a_locking_read(self):
        from app.services.requirement_override_service import (
            RequirementOverrideService,
        )

        grant = _source_of(RequirementOverrideService.grant)
        assert "for_update=True" in grant, (
            "The overlap check must be a locking read: under REPEATABLE READ "
            "a plain SELECT answers from the snapshot taken before the lock, "
            "so the loser of the race still sees no overlap (pitfall #27)."
        )
        listing = _source_of(RequirementOverrideService.list_overrides)
        assert "with_for_update()" in listing


class TestLeaveApproverCoverOverlapLocking:
    """An approver cover is refused when a live cover for the same approver
    already covers part of its dates: a read-then-insert (USR-15, pass 17).
    Two covers set together (a double-tap, two tabs) both read "no overlap"
    and both insert, leaving two live covers over one day — the opposite of
    the "no overlap per approver" invariant ``set_cover`` documents."""

    def test_the_approver_row_is_locked_before_the_overlap_read(self):
        from app.services.leave_request_service import LeaveRequestService

        source = _source_of(LeaveRequestService.set_cover)
        assert "with_for_update()" in source, (
            "set_cover must lock the approver row to serialize two covers "
            "for the same approver."
        )
        assert source.index("with_for_update()") < source.rindex(
            "with_for_update()"
        ), "set_cover must take two locks: the approver row, then the overlap read."

    def test_the_overlap_read_is_a_locking_read(self):
        from app.services.leave_request_service import LeaveRequestService

        source = _source_of(LeaveRequestService.set_cover)
        assert source.count("with_for_update()") == 2, (
            "The overlap check must be its own locking read, in addition to "
            "the approver-row lock: under REPEATABLE READ a plain SELECT "
            "answers from the snapshot taken before the lock (e.g. when "
            "get_current_user resolved the caller at the start of the "
            "request), so the loser of the race still sees no overlap "
            "(pitfall #27)."
        )
        assert source.index("LeaveApproverCover.id)") < source.rindex(
            "with_for_update()"
        ), "The clash query itself must end in .with_for_update()."


class TestTrainingModuleConfigRace:
    """Two concurrent first-ever reads of a department's training visibility
    config (e.g. two members opening a training page the moment the org has
    never configured one) both read the row as missing and both attempt an
    insert; ``organization_id`` is unique, so the loser's page load was a 500
    (TRX-18 pass 14). The first fix inserted in a savepoint and re-read with
    ``FOR UPDATE`` after the ``IntegrityError``. That holds for one loser: two
    each keep the shared lock their failed insert took, each waits for the
    other's, and InnoDB ends one as a deadlock, a 500 again. So the insert
    now runs under the department's lock, after a locking re-read (pitfall
    #27). ``tests/test_first_use_defaults_race.py`` drives the race with four
    requests."""

    def test_the_insert_waits_for_the_lock_and_looks_again(self):
        from app.services.training_module_config_service import (
            TrainingModuleConfigService,
        )

        source = _source_of(TrainingModuleConfigService.get_config)
        assert (
            source.index("lock_organization_scope(")
            < source.index("with_for_update()")
            < source.index("self.db.add(")
        ), (
            "take the lock, re-read with a locking read (a plain one answers "
            "from the snapshot that found no row), and only then insert."
        )


class TestAttendanceWaiverCapLocking:
    """A department's cap on approved session waivers is enforced when a
    request is approved: a count of the member's approved requests, then a
    write. Two deciders approving two of one member's requests at once both
    counted one fewer than there were and both approved. The member's ``users``
    row is the parent they contend for (there is no other row both share), and
    the count must be a locking read for the reason above.

    The parent is one member, so every range a waiver write locks must be that
    member's alone: a gap shared with another member deadlocked two members'
    submissions, and two members' approvals under a cap (1213, a 500).
    ``tests/test_attendance_waiver_races.py`` drives all of these races."""

    def test_every_decision_locks_the_member_before_the_request(self):
        from app.services.attendance_waiver_service import AttendanceWaiverService

        source = _source_of(AttendanceWaiverService._locked_request)
        assert "_lock_member(" in source
        assert source.index("_lock_member(") < source.index("with_for_update()"), (
            "The member's row is locked before the request's: submitting takes "
            "the member's row first, so the other order deadlocks."
        )
        lock = _source_of(AttendanceWaiverService._lock_member)
        assert "with_for_update()" in lock

    def test_approval_counts_with_a_locking_read(self):
        from app.services.attendance_waiver_service import AttendanceWaiverService

        # One request's approval and each of a series' (2026-12-12) share the
        # checks: each locks the request, then runs the cap's count.
        for caller in (
            AttendanceWaiverService.approve,
            AttendanceWaiverService.approve_series,
        ):
            source = _source_of(caller)
            assert "_locked_request(" in source
            assert source.index("_locked_request(") < source.index(
                "_refuse_approval("
            ), "The request is locked before the cap is counted."
        refusal = _source_of(AttendanceWaiverService._refuse_approval)
        assert re.search(r"_approved_dates\([^)]*lock=True", refusal), (
            "The cap's count of approved requests must be a locking read: "
            "under REPEATABLE READ the second decider would otherwise count "
            "from the snapshot taken before the first approval committed."
        )
        dates = _source_of(AttendanceWaiverService._approved_dates)
        assert "with_for_update()" in dates

    def test_the_cap_count_locks_only_the_members_own_range(self):
        from app.models.attendance_waiver import AttendanceWaiverRequest
        from app.services.attendance_waiver_service import (
            MEMBER_INDEX,
            AttendanceWaiverService,
        )

        dates = _source_of(AttendanceWaiverService._approved_dates)
        assert 'f"FORCE INDEX ({MEMBER_INDEX})"' in dates, (
            "The locking count is pinned to the member's index. Left to the "
            "optimizer, MariaDB walked the organization-wide status index, "
            "whose gap every approval's status UPDATE inserts into, and two "
            "members' approvals deadlocked."
        )
        assert "AttendanceWaiverRequest.status ==" not in dates, (
            "Filter the status in Python: a status predicate in SQL invites a "
            "plan (or a rowid filter) through the status index."
        )
        index = next(
            i
            for i in AttendanceWaiverRequest.__table__.indexes
            if i.name == MEMBER_INDEX
        )
        assert [c.name for c in index.columns][:2] == ["organization_id", "user_id"]

    def test_submitting_takes_no_locking_read_of_the_requests(self):
        from app.services.attendance_waiver_service import AttendanceWaiverService

        # The one lock submitting takes besides the member's row: the event,
        # shared and by primary key, so a cancellation cannot slip between the
        # check and the insert. A record lock on one events row, not a range
        # of attendance_waiver_requests, so it is no gap another member's
        # insert needs (see test_the_event_lock_is_shared_and_by_id).
        allowed = "await self._event(org_id, event_id, lock=True)"
        assert allowed in _source_of(AttendanceWaiverService.submit)
        for method in (
            AttendanceWaiverService.submit,
            AttendanceWaiverService._assess,
            AttendanceWaiverService._live_request,
        ):
            source = _source_of(method).replace(allowed, "")
            assert "with_for_update" not in source, method.__name__
            assert "lock=True" not in source, (
                f"{method.__name__}: a locking read of a live_key that does "
                "not exist yet takes a gap lock that spans other members' "
                "keys, and two members' submissions deadlock. The unique "
                "live_key is the guard."
            )

    def test_the_event_lock_is_shared_and_by_id(self):
        """Submitting's event lock is a shared lock on the event's own row:
        two members submitting for one session both hold it at once."""
        from app.services.attendance_waiver_service import AttendanceWaiverService

        source = _source_of(AttendanceWaiverService._event)
        assert "Event.id == str(event_id)" in source
        assert "with_for_update(read=True)" in source
        assert "with_for_update()" not in source


class TestLotRecallDuplicateCheck:
    """INV2-6: recording a lot recall locks the supply row, then checks there
    is no active recall for that lot before inserting one. The check was a
    plain SELECT, and the medical-supplies endpoint reads the supply first,
    so under REPEATABLE READ it answered from the snapshot taken before the
    lock: two officers recording the same recall together both saw none and
    both inserted, and lifting one left the lot recalled. No unique constraint
    backs it (``idx_lot_recalls_org_item_key`` is a plain index), so the
    locking read is the whole guard."""

    def test_the_supply_row_is_locked(self):
        source = _source_of(inventory_service.InventoryService.record_lot_recall)
        assert "with_for_update()" in source

    def test_the_active_recall_check_is_a_locking_read(self):
        source = _source_of(inventory_service.InventoryService.record_lot_recall)
        check = source[source.index("existing = await self.db.scalar(") :]
        check = check[: check.index("if existing:")]
        assert "with_for_update()" in check, (
            "The duplicate check must be a locking read, or it answers from "
            "the pre-lock snapshot and a concurrent recall slips past it "
            "(CLAUDE.md pitfall #27)."
        )


class TestApparatusNightOccupancyCheck:
    """App review B2 pass 7, AP2-16: editing a crew night or removing
    the crew asks "is anyone seated?" before deleting seats. The seats were
    read by a plain SELECT after the event lock, so under REPEATABLE READ they
    answered from the pre-lock snapshot: a claim committed while the edit
    waited read as an empty seat, and the edit deleted the member's seat."""

    @pytest.mark.parametrize("method", ["update_night_plan", "remove_plan"])
    def test_the_seats_are_reread_with_a_lock_before_the_check(self, method):
        from app.services.apparatus_event_service import ApparatusEventService

        source = _source_of(getattr(ApparatusEventService, method))
        assert "_lock_night_seats(" in source
        assert source.index("_lock_night_seats(") < source.index("seat.user_id")

    def test_the_seat_reread_is_a_locking_read(self):
        from app.services.apparatus_event_service import ApparatusEventService

        source = _source_of(ApparatusEventService._lock_night_seats)
        assert "with_for_update()" in source
        assert "populate_existing" in source


class TestMcpClientCap:
    """A department may register a fixed number of AI clients. Two
    administrators registering the last one together must not both succeed."""

    def test_the_count_is_a_locking_read_under_the_department_lock(self):
        _assert_every_count_locks(McpOAuthService.register_client, expected=1)
        source = _source_of(McpOAuthService.register_client)
        assert "lock_organization_scope(" in source
        assert source.index("lock_organization_scope(") < source.index("func.count")
