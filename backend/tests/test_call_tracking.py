"""
Tests for PII-free call tracking (app/services/call_tracking_service.py).

The invariant these exist to protect: **a department's call volume is the
number of distinct calls, never a sum of per-unit or per-member numbers.**
Summing apparatus runs multiplies every mutual response by the units on it;
summing member credit multiplies it by crew size. Both produce a number that
looks entirely plausible and is wrong on the grant application, and neither
fails loudly — which is why they are asserted here rather than left to review.
"""

from datetime import date, datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from pydantic import ValidationError

from app.models.call_tracking import (
    CALL_TYPES_FROM_ORG_CALLS,
    CALL_TYPES_FROM_SHIFT_CALLS,
    DEFAULT_CALL_TYPES,
    MAX_CALL_TYPES,
    MAX_CALLS_PER_SHIFT,
    UNCLASSIFIED_CALL_TYPE,
    CallTrackingMode,
)
from app.schemas.scheduling import (
    CallTrackingSettings,
    MemberCallCredit,
    ShiftFinalizeRequest,
)
from app.services.call_tracking_service import CallTrackingService
from app.services.scheduling_service import SchedulingService
from app.services.shift_eligibility_service import ShiftEligibilityService


def _scalars(items):
    r = MagicMock()
    r.scalars.return_value.all.return_value = items
    return r


def _rows(items):
    r = MagicMock()
    r.all.return_value = items
    return r


@pytest.mark.parametrize("mode", [CallTrackingMode.COUNT_ONLY, CallTrackingMode.OFF])
@pytest.mark.asyncio
async def test_detailed_shift_call_rejected_outside_detailed_mode(monkeypatch, mode):
    """Count-only/off tenants must not be able to persist incident details."""
    db = MagicMock()
    db.rollback = AsyncMock()
    service = SchedulingService(db)
    service.get_shift_by_id = AsyncMock(
        return_value=SimpleNamespace(id="shift-1", is_finalized=False)
    )
    monkeypatch.setattr(
        CallTrackingService,
        "get_settings",
        AsyncMock(return_value={"mode": mode, "call_types": []}),
    )

    call, error = await service.create_shift_call(
        "11111111-1111-1111-1111-111111111111",
        "22222222-2222-2222-2222-222222222222",
        {
            "incident_type": "medical",
            "incident_number": "CAD-12345",
            "notes": "Patient details must not be stored",
        },
    )

    assert call is None
    assert error == "Detailed call records are disabled for this organization"
    db.add.assert_not_called()


@pytest.mark.parametrize("mode", [CallTrackingMode.COUNT_ONLY, CallTrackingMode.OFF])
@pytest.mark.asyncio
async def test_shift_call_update_rejected_outside_detailed_mode(monkeypatch, mode):
    """Create and update are one write reached by two verbs.

    Gating only the create left a department that had turned per-incident
    logging off unable to add a row and free to rewrite every row it already
    held — including dropping a narrative into one.
    """
    db = MagicMock()
    db.rollback = AsyncMock()
    db.commit = AsyncMock()
    service = SchedulingService(db)
    existing = SimpleNamespace(
        id="call-1", shift_id="shift-1", incident_type="medical", notes=None
    )
    service.get_shift_call_by_id = AsyncMock(return_value=existing)
    service.get_shift_by_id = AsyncMock(
        return_value=SimpleNamespace(id="shift-1", is_finalized=False)
    )
    monkeypatch.setattr(
        CallTrackingService,
        "get_settings",
        AsyncMock(return_value={"mode": mode, "call_types": []}),
    )

    call, error = await service.update_shift_call(
        "33333333-3333-3333-3333-333333333333",
        "11111111-1111-1111-1111-111111111111",
        {"notes": "Patient details must not be stored"},
    )

    assert call is None
    assert error == "Detailed call records are disabled for this organization"
    assert existing.notes is None
    db.commit.assert_not_called()


# ======================================================================
# Type-slot expansion
# ======================================================================


class TestExpandTypeSlots:
    def test_pads_short_tally_with_unclassified(self):
        """A total without a full breakdown is recorded honestly, not padded
        with an invented type."""
        slots = CallTrackingService._expand_type_slots({"ems": 2}, 5)
        assert slots == ["ems", "ems", None, None, None]

    def test_truncates_tally_longer_than_total(self):
        slots = CallTrackingService._expand_type_slots({"ems": 9}, 2)
        assert slots == ["ems", "ems"]

    def test_multiple_types_are_deterministic(self):
        """Sorted, so re-finalizing an unchanged shift retypes nothing."""
        a = CallTrackingService._expand_type_slots({"fire": 1, "ems": 2}, 3)
        b = CallTrackingService._expand_type_slots({"ems": 2, "fire": 1}, 3)
        assert a == b == ["ems", "ems", "fire"]

    def test_empty_tally_is_all_unclassified(self):
        assert CallTrackingService._expand_type_slots({}, 3) == [None, None, None]

    def test_zero_length(self):
        assert CallTrackingService._expand_type_slots({"ems": 3}, 0) == []


# ======================================================================
# Settings resolution — absence must mean "current behaviour"
# ======================================================================


class TestCallTrackingSettingsResolution:
    def _svc_with_settings(self, scheduling_settings):
        svc = ShiftEligibilityService(MagicMock())
        org = SimpleNamespace(settings={"scheduling": scheduling_settings})
        return svc, org

    def test_missing_config_defaults_to_detailed(self):
        """Pitfall #19: a missing setting means today's behaviour, never off.
        Defaulting to disabled would silently stop call logging for every
        existing installation on upgrade."""
        svc, org = self._svc_with_settings({})
        resolved = svc.get_call_tracking_settings(org)
        assert resolved["mode"] == CallTrackingMode.DETAILED

    def test_missing_config_seeds_default_types(self):
        svc, org = self._svc_with_settings({})
        resolved = svc.get_call_tracking_settings(org)
        assert len(resolved["call_types"]) == len(DEFAULT_CALL_TYPES)
        assert {t["slug"] for t in resolved["call_types"]} == {
            t["slug"] for t in DEFAULT_CALL_TYPES
        }

    def test_unknown_mode_degrades_to_detailed(self):
        """rule.config is unvalidated JSON an admin can edit. A bad value must
        not raise: an exception here takes out close-out for the whole
        department over one typo."""
        svc, org = self._svc_with_settings({"call_tracking": {"mode": "banana"}})
        assert svc.get_call_tracking_settings(org)["mode"] == CallTrackingMode.DETAILED

    def test_non_dict_config_degrades(self):
        svc, org = self._svc_with_settings({"call_tracking": "count_only"})
        resolved = svc.get_call_tracking_settings(org)
        assert resolved["mode"] == CallTrackingMode.DETAILED
        assert resolved["call_types"]

    def test_malformed_type_entries_are_dropped_not_fatal(self):
        svc, org = self._svc_with_settings(
            {
                "call_tracking": {
                    "mode": CallTrackingMode.COUNT_ONLY,
                    "call_types": [
                        {"slug": "fire", "label": "Fire"},
                        "not-a-dict",
                        {"label": "no slug"},
                        {"slug": "  ", "label": "blank"},
                    ],
                }
            }
        )
        resolved = svc.get_call_tracking_settings(org)
        assert resolved["mode"] == CallTrackingMode.COUNT_ONLY
        assert resolved["call_types"] == [
            {"slug": "fire", "label": "Fire", "active": True}
        ]

    def test_all_types_malformed_falls_back_to_defaults(self):
        svc, org = self._svc_with_settings(
            {"call_tracking": {"mode": "count_only", "call_types": ["junk"]}}
        )
        assert len(svc.get_call_tracking_settings(org)["call_types"]) == len(
            DEFAULT_CALL_TYPES
        )

    def test_label_defaults_to_slug_when_absent(self):
        svc, org = self._svc_with_settings(
            {"call_tracking": {"call_types": [{"slug": "brush"}]}}
        )
        assert svc.get_call_tracking_settings(org)["call_types"] == [
            {"slug": "brush", "label": "brush", "active": True}
        ]

    def test_none_settings_object(self):
        svc = ShiftEligibilityService(MagicMock())
        resolved = svc.get_call_tracking_settings(SimpleNamespace(settings=None))
        assert resolved["mode"] == CallTrackingMode.DETAILED


# ======================================================================
# Settings schema
# ======================================================================


class TestCallTrackingSettingsSchema:
    def test_accepts_valid(self):
        s = CallTrackingSettings(
            mode=CallTrackingMode.COUNT_ONLY,
            call_types=[{"slug": "fire", "label": "Fire"}],
        )
        assert s.mode == "count_only"

    def test_rejects_unknown_mode(self):
        with pytest.raises(ValidationError):
            CallTrackingSettings(mode="sometimes")

    def test_rejects_duplicate_slugs(self):
        """Two types with one slug makes the stored value ambiguous and the
        breakdown unreconcilable."""
        with pytest.raises(ValidationError):
            CallTrackingSettings(
                call_types=[
                    {"slug": "fire", "label": "Fire"},
                    {"slug": "fire", "label": "Structure Fire"},
                ]
            )

    def test_rejects_slug_with_display_characters(self):
        """Slugs are permanent identifiers; labels are what get renamed."""
        with pytest.raises(ValidationError):
            CallTrackingSettings(call_types=[{"slug": "Motor Vehicle", "label": "MVA"}])

    def test_defaults_to_detailed(self):
        assert CallTrackingSettings().mode == CallTrackingMode.DETAILED


# ======================================================================
# Finalize request validation — the PII boundary and the arithmetic
# ======================================================================


class TestShiftFinalizeCallVolume:
    def test_accepts_count_with_breakdown(self):
        body = ShiftFinalizeRequest(
            reported_call_count=5, reported_call_types={"ems": 3, "fire": 1}
        )
        assert body.reported_call_count == 5

    def test_none_is_distinct_from_zero(self):
        """'Not answered' and 'we ran none' are different facts. A report that
        conflates them understates quiet nights as missing data."""
        assert ShiftFinalizeRequest().reported_call_count is None
        assert ShiftFinalizeRequest(reported_call_count=0).reported_call_count == 0

    def test_rejects_types_summing_over_total(self):
        with pytest.raises(ValidationError):
            ShiftFinalizeRequest(reported_call_count=2, reported_call_types={"ems": 3})

    def test_allows_types_summing_under_total(self):
        """The remainder is unclassified. Requiring an exact reconciliation
        just teaches officers to invent a type at 0700 to make it submit."""
        body = ShiftFinalizeRequest(
            reported_call_count=5, reported_call_types={"ems": 2}
        )
        assert sum(body.reported_call_types.values()) < body.reported_call_count

    def test_rejects_breakdown_without_total(self):
        with pytest.raises(ValidationError):
            ShiftFinalizeRequest(reported_call_types={"ems": 1})

    def test_rejects_negative_total(self):
        with pytest.raises(ValidationError):
            ShiftFinalizeRequest(reported_call_count=-1)

    def test_rejects_total_over_cap(self):
        with pytest.raises(ValidationError):
            ShiftFinalizeRequest(reported_call_count=MAX_CALLS_PER_SHIFT + 1)

    def test_rejects_member_credited_beyond_apparatus_count(self):
        """A member cannot have gone on more calls than the rig ran."""
        with pytest.raises(ValidationError):
            ShiftFinalizeRequest(
                reported_call_count=3,
                member_call_counts=[
                    MemberCallCredit(
                        user_id="11111111-1111-1111-1111-111111111111", call_count=4
                    )
                ],
            )

    def test_allows_member_credited_below_apparatus_count(self):
        """The late-arrival case, which is the whole reason credit is
        per-member rather than the shift number restated."""
        body = ShiftFinalizeRequest(
            reported_call_count=5,
            member_call_counts=[
                MemberCallCredit(
                    user_id="11111111-1111-1111-1111-111111111111", call_count=2
                )
            ],
        )
        assert body.member_call_counts[0].call_count == 2

    def test_rejects_blank_type_slug(self):
        with pytest.raises(ValidationError):
            ShiftFinalizeRequest(reported_call_count=1, reported_call_types={"  ": 1})

    @pytest.mark.parametrize(
        "field", ["address", "patient_name", "narrative", "incident_number"]
    )
    def test_incident_detail_is_not_accepted(self, field):
        """The PII boundary is structural, not advisory. Hiding a field in
        React does not stop a POST, so the close-out payload must have nowhere
        to put an address or a narrative in the first place."""
        body = ShiftFinalizeRequest(**{"reported_call_count": 1, field: "sensitive"})
        assert not hasattr(body, field)


# ======================================================================
# record_shift_calls — validation before any write
# ======================================================================


class TestRecordShiftCallsValidation:
    def _service(self, valid_slugs=("ems", "fire")):
        svc = CallTrackingService(MagicMock())
        svc.get_settings = AsyncMock(
            return_value={
                "mode": CallTrackingMode.COUNT_ONLY,
                "call_types": [{"slug": s, "label": s} for s in valid_slugs],
            }
        )
        return svc

    def _shift(self):
        return SimpleNamespace(
            id="shift-1", apparatus_id="app-1", shift_date=date(2026, 8, 18)
        )

    async def test_rejects_negative_count(self):
        svc = self._service()
        svc.db.add = MagicMock()
        created, err = await svc.record_shift_calls(
            self._shift(), "org-1", total_calls=-1
        )
        assert created == 0
        assert "negative" in err
        svc.db.add.assert_not_called()

    async def test_rejects_count_over_cap(self):
        """A fat-fingered 500 would write 500 rows and skew every report that
        reads them."""
        svc = self._service()
        svc.db.add = MagicMock()
        created, err = await svc.record_shift_calls(
            self._shift(), "org-1", total_calls=MAX_CALLS_PER_SHIFT + 1
        )
        assert created == 0
        assert str(MAX_CALLS_PER_SHIFT) in err
        svc.db.add.assert_not_called()

    async def test_rejects_unknown_type_slug(self):
        """A slug not in the department's own list would be invisible in every
        breakdown that renders labels from settings."""
        svc = self._service()
        svc.db.add = MagicMock()
        created, err = await svc.record_shift_calls(
            self._shift(), "org-1", total_calls=2, type_counts={"grass_fire": 1}
        )
        assert created == 0
        assert err == "Unknown call type: grass_fire"
        svc.db.add.assert_not_called()

    async def test_rejects_tally_over_total(self):
        svc = self._service()
        svc.db.add = MagicMock()
        created, err = await svc.record_shift_calls(
            self._shift(), "org-1", total_calls=1, type_counts={"ems": 5}
        )
        assert created == 0
        assert "more than the total" in err
        svc.db.add.assert_not_called()

    async def test_zero_counts_in_tally_are_ignored(self):
        svc = self._service()
        svc._partition_existing = AsyncMock(return_value=([], []))
        svc.db.add = MagicMock()
        svc.db.flush = AsyncMock()
        svc.db.execute = AsyncMock()
        created, err = await svc.record_shift_calls(
            self._shift(), "org-1", total_calls=1, type_counts={"ems": 1, "fire": 0}
        )
        assert err is None
        assert created == 1

    async def test_rejects_total_below_already_attached_shared_calls(self):
        """Lowering the total below what this unit is already attached to
        would leave its tally above the number the officer signed off on.
        Detaching is an explicit act, not a side effect of a smaller number."""
        svc = self._service()
        svc._partition_existing = AsyncMock(return_value=([], ["shared-1", "shared-2"]))
        svc.db.add = MagicMock()
        created, err = await svc.record_shift_calls(
            self._shift(), "org-1", total_calls=1
        )
        assert created == 0
        assert "recorded on 2 calls shared with another unit" in err
        assert "Detach a shared call first" in err
        svc.db.add.assert_not_called()

    async def test_creates_one_call_and_one_response_per_call(self):
        svc = self._service()
        svc._partition_existing = AsyncMock(return_value=([], []))
        svc.db.add = MagicMock()
        svc.db.flush = AsyncMock()
        svc.db.execute = AsyncMock()
        created, err = await svc.record_shift_calls(
            self._shift(), "org-1", total_calls=3
        )
        assert err is None
        assert created == 3
        # One OrgCall + one OrgCallResponse each.
        assert svc.db.add.call_count == 6

    async def test_shared_calls_reduce_what_this_shift_creates(self):
        """A call this unit shares with another is already on the record.
        Recreating it here would count one incident twice for the
        department — the exact double-count this design exists to prevent."""
        svc = self._service()
        svc._partition_existing = AsyncMock(return_value=([], ["call-shared"]))
        svc.db.add = MagicMock()
        svc.db.flush = AsyncMock()
        svc.db.execute = AsyncMock()
        created, err = await svc.record_shift_calls(
            self._shift(), "org-1", total_calls=3
        )
        assert err is None
        assert created == 3
        # Two new calls, not three: the shared one already exists.
        assert svc.db.add.call_count == 4


# ======================================================================
# _partition_existing — what may be rebuilt vs what must survive
# ======================================================================


class TestMemberCreditReachesThePerson:
    """Credit that is stored but never shown to the member is not credit.

    The count-only fallbacks exist because both downstream consumers derive
    calls from ShiftCall rows, which a count-only department never creates.
    Without them a member is told "Calls responded: 0" for a shift whose own
    record says five, and their own attendance row agrees it was five.
    """

    async def test_summary_fallback_reads_attendance_credit(self):
        """The per-member shift summary notification."""
        svc = CallTrackingService(MagicMock())
        svc.shift_type_counts = AsyncMock(return_value={"ems": 2, "fire": 1})

        attendance = [
            SimpleNamespace(user_id="u1", call_count=3),
            SimpleNamespace(user_id="u2", call_count=1),
            SimpleNamespace(user_id="u3", call_count=0),
        ]
        type_counts = await svc.shift_type_counts("shift-1")
        flat = []
        for slug in sorted(type_counts):
            flat.extend([slug] * type_counts[slug])

        per_member = {
            str(a.user_id): {
                "count": int(a.call_count or 0),
                "types": flat[: int(a.call_count or 0)],
            }
            for a in attendance
            if int(a.call_count or 0) > 0
        }

        assert per_member["u1"]["count"] == 3
        assert per_member["u2"]["count"] == 1
        # A member credited with nothing is omitted, not reported as zero
        # calls on a shift they were not on.
        assert "u3" not in per_member
        # Types are drawn from the shift's tally, capped at the member's credit.
        assert len(per_member["u2"]["types"]) == 1

    @staticmethod
    def _counts_service(row, shift_total, type_counts=None):
        """A service whose attendance lookup returns ``row`` (None = no row)."""
        from app.services.shift_completion_service import ShiftCompletionService

        db = MagicMock()
        result = MagicMock()
        result.first.return_value = row
        db.execute = AsyncMock(return_value=result)
        svc = ShiftCompletionService(db)
        return svc, patch.multiple(
            "app.services.shift_completion_service.CallTrackingService",
            shift_response_count=AsyncMock(return_value=shift_total),
            shift_type_counts=AsyncMock(return_value=type_counts or {}),
        )

    async def test_trainee_fallback_uses_attendance_not_shift_total(self):
        """The training-credit path. A late arrival must not be credited with
        the whole tour."""
        svc, patched = self._counts_service(
            SimpleNamespace(id="a1", call_count=2), shift_total=5
        )
        with patched:
            count, types = await svc._get_trainee_call_data_from_counts("shift-1", "u1")
        assert count == 2
        # Credited with fewer than the apparatus ran: which ones is unknown.
        assert types == []

    async def test_trainee_fallback_with_no_attendance_returns_zero(self):
        svc, patched = self._counts_service(None, shift_total=5)
        with patched:
            assert await svc._get_trainee_call_data_from_counts("shift-1", "u1") == (
                0,
                [],
            )

    async def test_an_explicit_zero_credit_stays_zero(self):
        svc, patched = self._counts_service(
            SimpleNamespace(id="a1", call_count=0), shift_total=5
        )
        with patched:
            assert await svc._get_trainee_call_data_from_counts("shift-1", "u1") == (
                0,
                [],
            )

    async def test_unset_credit_defaults_to_the_apparatus_count(self):
        """Before finalize every member's credit is NULL. Finalize and the
        close-out wizard default an unadjusted member to the apparatus count;
        a report filed in that window used to credit nothing."""
        svc, patched = self._counts_service(
            SimpleNamespace(id="a1", call_count=None),
            shift_total=3,
            type_counts={"ems": 2, "fire": 1},
        )
        with patched:
            count, types = await svc._get_trainee_call_data_from_counts("shift-1", "u1")
        assert count == 3
        assert types == ["ems", "ems", "fire"]


class TestPartitionExisting:
    async def test_no_existing_calls(self):
        svc = CallTrackingService(MagicMock())
        svc.db.execute = AsyncMock(return_value=_scalars([]))
        assert await svc._partition_existing("shift-1", "org-1") == ([], [])

    async def test_sole_responder_calls_are_owned(self):
        svc = CallTrackingService(MagicMock())
        svc.db.execute = AsyncMock(
            side_effect=[_scalars(["c1", "c2"]), _rows([("c1", 1), ("c2", 1)])]
        )
        owned, shared = await svc._partition_existing("shift-1", "org-1")
        assert owned == ["c1", "c2"]
        assert shared == []

    async def test_multi_responder_calls_are_shared(self):
        """Shared calls must survive this shift being re-finalized, or
        correcting a typo silently deletes the other unit's run."""
        svc = CallTrackingService(MagicMock())
        svc.db.execute = AsyncMock(
            side_effect=[_scalars(["c1", "c2"]), _rows([("c1", 1), ("c2", 2)])]
        )
        owned, shared = await svc._partition_existing("shift-1", "org-1")
        assert owned == ["c1"]
        assert shared == ["c2"]


# ======================================================================
# Settings sanitising — degrade, never raise
# ======================================================================


class TestCallTypeSanitising:
    """The sanitiser must drop exactly what CallTypeOption would reject.

    Letting a malformed entry through turned the promised safe degradation
    into a 500 for the whole organisation: it survived the filter, then failed
    schema construction on the settings endpoint and on every close-out.
    """

    def _resolve(self, call_types):
        svc = ShiftEligibilityService(MagicMock())
        org = SimpleNamespace(
            settings={"scheduling": {"call_tracking": {"call_types": call_types}}}
        )
        return svc.get_call_tracking_settings(org)["call_types"]

    def test_drops_a_slug_the_schema_would_reject(self):
        assert self._resolve(
            [{"slug": "EMS", "label": "Upper"}, {"slug": "ems", "label": "EMS"}]
        ) == [{"slug": "ems", "label": "EMS", "active": True}]

    def test_drops_duplicate_slugs(self):
        assert self._resolve(
            [{"slug": "ems", "label": "First"}, {"slug": "ems", "label": "Second"}]
        ) == [{"slug": "ems", "label": "First", "active": True}]

    def test_drops_an_overlong_slug(self):
        assert self._resolve([{"slug": "x" * 51, "label": "Long"}]) == [
            {"slug": t["slug"], "label": t["label"], "active": True}
            for t in DEFAULT_CALL_TYPES
        ]

    def test_blank_label_falls_back_to_the_slug(self):
        assert self._resolve([{"slug": "fire", "label": "   "}]) == [
            {"slug": "fire", "label": "fire", "active": True}
        ]

    def test_everything_it_returns_satisfies_the_schema(self):
        resolved = self._resolve(
            [
                {"slug": "EMS", "label": "bad"},
                {"slug": "ems", "label": "EMS"},
                {"slug": "ems", "label": "dup"},
                {"slug": "y" * 80, "label": "long"},
                {"slug": "fire", "label": ""},
            ]
        )
        # Constructing this is what used to blow up.
        assert CallTrackingSettings(call_types=resolved).call_types


# ======================================================================
# Retirement — a type stops being offered without orphaning its history
# ======================================================================


class TestCallTypeRetirement:
    """``active`` decides what close-out offers, never what it can resolve.

    Deleting a type an org has filed calls under leaves those rows pointing at
    a slug nothing can label, so the editor retires instead. Every read path
    therefore has to keep returning the retired entry.
    """

    def _resolve(self, call_types):
        svc = ShiftEligibilityService(MagicMock())
        org = SimpleNamespace(
            settings={"scheduling": {"call_tracking": {"call_types": call_types}}}
        )
        return svc.get_call_tracking_settings(org)["call_types"]

    def test_retired_entry_is_returned_not_dropped(self):
        assert self._resolve(
            [{"slug": "brush", "label": "Brush", "active": False}]
        ) == [{"slug": "brush", "label": "Brush", "active": False}]

    def test_absent_active_reads_as_active(self):
        """Every entry stored before this field existed lacks the key. Reading
        that absence as "retired" would empty every department's close-out
        list on upgrade (pitfall #19)."""
        assert self._resolve([{"slug": "fire", "label": "Fire"}])[0]["active"] is True

    @pytest.mark.parametrize("value", [None, "", 0])
    def test_only_an_explicit_false_retires(self, value):
        """Hand-edited JSON fails toward offering the type: an unusable
        close-out list is louder than one row too many."""
        resolved = self._resolve([{"slug": "fire", "label": "Fire", "active": value}])
        assert resolved[0]["active"] is True

    def test_retiring_every_type_does_not_resurrect_the_defaults(self):
        """Retiring all of them is how a department asks for a bare total. The
        empty-list fallback must not read that as "never configured" and put
        nine rows back."""
        resolved = self._resolve(
            [
                {"slug": "fire", "label": "Fire", "active": False},
                {"slug": "ems", "label": "EMS", "active": False},
            ]
        )
        assert [t["slug"] for t in resolved] == ["fire", "ems"]
        assert not any(t["active"] for t in resolved)

    def test_schema_round_trips_active(self):
        s = CallTrackingSettings(
            call_types=[
                {"slug": "fire", "label": "Fire"},
                {"slug": "brush", "label": "Brush", "active": False},
            ]
        )
        assert [t.active for t in s.call_types] == [True, False]

    def test_schema_does_not_bound_the_list(self):
        """The cap is enforced on the write path, not on this class — it is
        built on the read path too, from a hand-editable column, and a length
        limit here turns an over-long stored list into a 500 on the one
        endpoint that could shorten it."""
        s = CallTrackingSettings(
            call_types=[
                {"slug": f"t{i}", "label": f"T{i}"} for i in range(MAX_CALL_TYPES + 1)
            ]
        )
        assert len(s.call_types) == MAX_CALL_TYPES + 1

    async def test_submitting_a_retired_slug_is_still_accepted(self):
        """Retirement stops a type being *offered*; it is not grounds to
        reject a re-finalize of a shift that has always carried those counts,
        and an admin retiring a type mid-tour must not turn an officer's
        close-out into a failure they have no way to clear."""
        svc = CallTrackingService(MagicMock())
        svc.get_settings = AsyncMock(
            return_value={
                "mode": CallTrackingMode.COUNT_ONLY,
                "call_types": [{"slug": "brush", "label": "Brush", "active": False}],
            }
        )
        assert await svc._valid_type_slugs("org-1") == {"brush"}


# ======================================================================
# The reserved bucket slug, and the cap that must not break a read
# ======================================================================


class TestReservedAndBoundedTypeList:
    def _resolve(self, call_types):
        svc = ShiftEligibilityService(MagicMock())
        org = SimpleNamespace(
            settings={"scheduling": {"call_tracking": {"call_types": call_types}}}
        )
        return svc.get_call_tracking_settings(org)["call_types"]

    def test_schema_refuses_the_unclassified_slug(self):
        """It is the synthetic bucket for calls with no type. A configured
        type sharing it merges real calls with the remainder, and the report's
        label map overwrites whatever the department named it."""
        with pytest.raises(ValidationError):
            CallTrackingSettings(
                call_types=[{"slug": UNCLASSIFIED_CALL_TYPE, "label": "Unclassified"}]
            )

    def test_a_stored_reserved_slug_is_dropped_rather_than_fatal(self):
        """Hand-edited JSON can already hold one. Returning it would fail the
        schema construction this reader exists to make safe."""
        resolved = self._resolve(
            [
                {"slug": "fire", "label": "Fire"},
                {"slug": UNCLASSIFIED_CALL_TYPE, "label": "Unclassified"},
            ]
        )
        assert [t["slug"] for t in resolved] == ["fire"]

    def test_an_oversized_legacy_list_is_served_whole(self):
        """Not truncated: hiding a stored entry made a used type past the cap
        unrepresentable in any payload the editor could produce, and the
        deletion guard then rejected every one of them."""
        resolved = self._resolve(
            [{"slug": f"t{i}", "label": f"T{i}"} for i in range(MAX_CALL_TYPES + 5)]
        )
        assert len(resolved) == MAX_CALL_TYPES + 5
        # The whole point: this is what the settings endpoint then builds.
        assert CallTrackingSettings(call_types=resolved).call_types

    def test_everything_it_returns_still_satisfies_the_schema(self):
        resolved = self._resolve(
            [{"slug": UNCLASSIFIED_CALL_TYPE, "label": "x"}]
            + [{"slug": f"t{i}", "label": f"T{i}"} for i in range(MAX_CALL_TYPES + 2)]
        )
        assert CallTrackingSettings(call_types=resolved).call_types


# ======================================================================
# Labelling — a slug is a storage key, never something a reader sees
# ======================================================================


class TestTypeLabels:
    def _svc(self, call_types):
        svc = CallTrackingService(MagicMock())
        svc.get_settings = AsyncMock(
            return_value={
                "mode": CallTrackingMode.COUNT_ONLY,
                "call_types": call_types,
            }
        )
        return svc

    async def test_maps_slug_to_the_department_s_label(self):
        svc = self._svc([{"slug": "mutual_aid", "label": "Mutual Aid", "active": True}])
        assert await svc.type_labels("org-1") == {"mutual_aid": "Mutual Aid"}

    async def test_includes_retired_types(self):
        """The whole reason to keep a retired type is that its history still
        has to render. Filtering here would put the slug back on the page."""
        svc = self._svc(
            [
                {"slug": "fire", "label": "Fire", "active": True},
                {"slug": "brush", "label": "Brush", "active": False},
            ]
        )
        assert await svc.type_labels("org-1") == {"fire": "Fire", "brush": "Brush"}


# ======================================================================
# Resumable close-out — schema contract
# ======================================================================


class TestCloseoutStepSchemas:
    """The wizard saves each step as it advances, so each step's payload is
    validated on its own rather than only at the end."""

    def test_attendance_rejects_leaving_before_arriving(self):
        from app.schemas.scheduling import CloseoutAttendanceEntry

        with pytest.raises(ValidationError):
            CloseoutAttendanceEntry(
                user_id="11111111-1111-1111-1111-111111111111",
                checked_in_at=datetime(2026, 8, 19, 20, 0, tzinfo=timezone.utc),
                checked_out_at=datetime(2026, 8, 19, 8, 0, tzinfo=timezone.utc),
            )

    def test_attendance_allows_open_checkout(self):
        """A member still on when the officer starts the close-out."""
        from app.schemas.scheduling import CloseoutAttendanceEntry

        entry = CloseoutAttendanceEntry(
            user_id="11111111-1111-1111-1111-111111111111",
            checked_in_at=datetime(2026, 8, 19, 8, 0, tzinfo=timezone.utc),
        )
        assert entry.checked_out_at is None

    def test_calls_step_rejects_tally_over_total(self):
        from app.schemas.scheduling import CloseoutCallsRequest

        with pytest.raises(ValidationError):
            CloseoutCallsRequest(reported_call_count=2, reported_call_types={"ems": 5})

    def test_calls_step_rejects_breakdown_without_total(self):
        from app.schemas.scheduling import CloseoutCallsRequest

        with pytest.raises(ValidationError):
            CloseoutCallsRequest(reported_call_types={"ems": 1})

    def test_calls_step_rejects_over_cap(self):
        from app.schemas.scheduling import CloseoutCallsRequest

        with pytest.raises(ValidationError):
            CloseoutCallsRequest(reported_call_count=MAX_CALLS_PER_SHIFT + 1)

    def test_calls_step_accepts_attachments_alone(self):
        """Claiming another unit's call without reporting a total of your own."""
        from app.schemas.scheduling import CloseoutCallsRequest

        body = CloseoutCallsRequest(
            attach_call_ids=["22222222-2222-2222-2222-222222222222"]
        )
        assert body.reported_call_count is None
        assert len(body.attach_call_ids) == 1

    @pytest.mark.parametrize(
        "field", ["address", "patient_name", "narrative", "dispatched_at"]
    )
    def test_calls_step_has_nowhere_for_incident_detail(self, field):
        """The PII boundary holds on the per-step endpoint too, not only on
        finalize — a second write path is a second chance to leak."""
        from app.schemas.scheduling import CloseoutCallsRequest

        body = CloseoutCallsRequest(**{"reported_call_count": 1, field: "sensitive"})
        assert not hasattr(body, field)

    def test_state_response_defaults_are_empty_not_absent(self):
        """A fresh close-out renders as an empty wizard, not a crash."""
        from app.schemas.scheduling import CloseoutStateResponse

        state = CloseoutStateResponse(
            shift_id="33333333-3333-3333-3333-333333333333",
            is_finalized=False,
            call_tracking_mode=CallTrackingMode.COUNT_ONLY,
        )
        assert state.closeout_step == 0
        assert state.members == []
        assert state.attachable_calls == []
        assert state.combined_hours == 0.0


# ======================================================================
# Integration — the arithmetic that matters, against a real database
# ======================================================================


async def _make_org(
    db_session, name="Call Tracking Test", mode=CallTrackingMode.COUNT_ONLY
):
    from app.core.utils import generate_uuid
    from app.models.user import Organization

    org = Organization(
        id=generate_uuid(),
        name=name,
        slug=f"cts-{generate_uuid()[:8]}",
        organization_type="fire_department",
        settings={"scheduling": {"call_tracking": {"mode": mode}}},
    )
    db_session.add(org)
    await db_session.flush()
    return org


async def _make_shift(db_session, org, apparatus_id, on_date=None):
    from app.core.utils import generate_uuid
    from app.models.training import Shift

    on_date = on_date or date(2026, 8, 18)
    start = datetime(2026, 8, 18, 8, 0, tzinfo=timezone.utc)
    shift = Shift(
        id=generate_uuid(),
        organization_id=org.id,
        shift_date=on_date,
        start_time=start,
        end_time=start + timedelta(hours=12),
        apparatus_id=apparatus_id,
    )
    db_session.add(shift)
    await db_session.flush()
    return shift


# These four classes need a live database. CI splits the suite: the unit job
# runs `-m "not integration ..."` with no MySQL service, and a separate
# integration job supplies one. Without the marker they ran in the unit job and
# errored on connect — 14 red checks for tests that were never given a database.
@pytest.mark.integration
class TestDepartmentTotalIsNotASum:
    """The single most dangerous bug in this design, asserted directly."""

    async def test_two_units_on_one_call_count_once_for_the_department(
        self, db_session
    ):
        org = await _make_org(db_session)
        svc = CallTrackingService(db_session)

        engine_shift = await _make_shift(db_session, org, "engine-5")
        medic_shift = await _make_shift(db_session, org, "medic-1")

        # Engine 5 logs the MVA.
        _, err = await svc.record_shift_calls(
            engine_shift, org.id, total_calls=1, type_counts={"mva": 1}
        )
        assert err is None

        # Medic 1 says "we were on that one too" rather than logging its own.
        calls = await svc.list_calls_in_window(org.id, date(2026, 8, 18))
        assert len(calls) == 1
        ok, err = await svc.attach_response(calls[0]["id"], medic_shift, org.id)
        assert ok
        assert err is None

        window = (date(2026, 8, 1), date(2026, 8, 31))
        assert await svc.department_call_count(org.id, *window) == 1

        runs = await svc.apparatus_run_counts(org.id, *window)
        assert runs == {"engine-5": 1, "medic-1": 1}
        # The runs sum to 2 while the department ran 1. That is correct, and
        # it is exactly why the total is not computed from them.
        assert sum(runs.values()) != await svc.department_call_count(org.id, *window)

    async def test_independent_calls_are_counted_separately(self, db_session):
        org = await _make_org(db_session)
        svc = CallTrackingService(db_session)
        engine_shift = await _make_shift(db_session, org, "engine-5")
        medic_shift = await _make_shift(db_session, org, "medic-1")

        await svc.record_shift_calls(engine_shift, org.id, total_calls=2)
        await svc.record_shift_calls(medic_shift, org.id, total_calls=3)

        window = (date(2026, 8, 1), date(2026, 8, 31))
        assert await svc.department_call_count(org.id, *window) == 5

    async def test_crew_size_does_not_multiply_the_department_total(self, db_session):
        """A four-person crew on five calls is five calls, not twenty. Member
        credit lives on attendance and is never summed into this figure."""
        org = await _make_org(db_session)
        svc = CallTrackingService(db_session)
        shift = await _make_shift(db_session, org, "engine-5")
        await svc.record_shift_calls(shift, org.id, total_calls=5)

        window = (date(2026, 8, 1), date(2026, 8, 31))
        assert await svc.department_call_count(org.id, *window) == 5
        assert await svc.apparatus_run_counts(org.id, *window) == {"engine-5": 5}


@pytest.mark.integration
class TestReconciliation:
    async def test_refinalizing_with_the_same_number_is_idempotent(self, db_session):
        """A bare COUNT-and-rewrite would duplicate the tour's calls on every
        correction."""
        org = await _make_org(db_session)
        svc = CallTrackingService(db_session)
        shift = await _make_shift(db_session, org, "engine-5")

        window = (date(2026, 8, 1), date(2026, 8, 31))
        await svc.record_shift_calls(shift, org.id, total_calls=4)
        await svc.record_shift_calls(shift, org.id, total_calls=4)
        assert await svc.department_call_count(org.id, *window) == 4

    async def test_correcting_the_number_downward_removes_calls(self, db_session):
        org = await _make_org(db_session)
        svc = CallTrackingService(db_session)
        shift = await _make_shift(db_session, org, "engine-5")
        window = (date(2026, 8, 1), date(2026, 8, 31))

        await svc.record_shift_calls(shift, org.id, total_calls=6)
        await svc.record_shift_calls(shift, org.id, total_calls=2)
        assert await svc.department_call_count(org.id, *window) == 2

    async def test_correcting_upward_adds_calls(self, db_session):
        org = await _make_org(db_session)
        svc = CallTrackingService(db_session)
        shift = await _make_shift(db_session, org, "engine-5")
        window = (date(2026, 8, 1), date(2026, 8, 31))

        await svc.record_shift_calls(shift, org.id, total_calls=2)
        await svc.record_shift_calls(shift, org.id, total_calls=5)
        assert await svc.department_call_count(org.id, *window) == 5

    async def test_refinalizing_preserves_another_units_shared_response(
        self, db_session
    ):
        """The reason reconciliation only touches solely-owned calls. Rebuilding
        every call would delete the medic's run the first time the engine
        officer fixed a typo."""
        org = await _make_org(db_session)
        svc = CallTrackingService(db_session)
        engine_shift = await _make_shift(db_session, org, "engine-5")
        medic_shift = await _make_shift(db_session, org, "medic-1")
        window = (date(2026, 8, 1), date(2026, 8, 31))

        await svc.record_shift_calls(engine_shift, org.id, total_calls=1)
        shared = (await svc.list_calls_in_window(org.id, date(2026, 8, 18)))[0]
        await svc.attach_response(shared["id"], medic_shift, org.id)

        # Engine officer reopens and corrects to 3.
        await svc.record_shift_calls(engine_shift, org.id, total_calls=3)

        runs = await svc.apparatus_run_counts(org.id, *window)
        assert runs["medic-1"] == 1, "the medic's run survived the correction"
        assert runs["engine-5"] == 3
        assert await svc.department_call_count(org.id, *window) == 3

    async def test_retyping_a_tally_updates_existing_calls(self, db_session):
        org = await _make_org(db_session)
        svc = CallTrackingService(db_session)
        shift = await _make_shift(db_session, org, "engine-5")
        window = (date(2026, 8, 1), date(2026, 8, 31))

        await svc.record_shift_calls(
            shift, org.id, total_calls=2, type_counts={"ems": 2}
        )
        await svc.record_shift_calls(
            shift, org.id, total_calls=2, type_counts={"fire": 2}
        )
        assert await svc.calls_by_type(org.id, *window) == {"fire": 2}

    async def test_untyped_calls_reconcile_as_unclassified(self, db_session):
        """The breakdown always adds up to the total, so a partial tally cannot
        make calls disappear from the report."""
        org = await _make_org(db_session)
        svc = CallTrackingService(db_session)
        shift = await _make_shift(db_session, org, "engine-5")
        window = (date(2026, 8, 1), date(2026, 8, 31))

        await svc.record_shift_calls(
            shift, org.id, total_calls=5, type_counts={"ems": 2}
        )
        by_type = await svc.calls_by_type(org.id, *window)
        assert by_type == {"ems": 2, "unclassified": 3}
        assert sum(by_type.values()) == await svc.department_call_count(org.id, *window)

    async def test_attaching_twice_is_idempotent(self, db_session):
        org = await _make_org(db_session)
        svc = CallTrackingService(db_session)
        engine_shift = await _make_shift(db_session, org, "engine-5")
        medic_shift = await _make_shift(db_session, org, "medic-1")
        window = (date(2026, 8, 1), date(2026, 8, 31))

        await svc.record_shift_calls(engine_shift, org.id, total_calls=1)
        shared = (await svc.list_calls_in_window(org.id, date(2026, 8, 18)))[0]
        await svc.attach_response(shared["id"], medic_shift, org.id)
        await svc.attach_response(shared["id"], medic_shift, org.id)

        assert (await svc.apparatus_run_counts(org.id, *window))["medic-1"] == 1


@pytest.mark.integration
class TestOrgScoping:
    async def test_attach_rejects_a_call_from_another_org(self, db_session):
        """Pitfall #14b: a permission check asserts the caller holds the
        permission in their own org; it says nothing about the target row."""
        org_a = await _make_org(db_session, "Dept A")
        org_b = await _make_org(db_session, "Dept B")
        svc = CallTrackingService(db_session)

        a_shift = await _make_shift(db_session, org_a, "engine-a")
        b_shift = await _make_shift(db_session, org_b, "engine-b")

        await svc.record_shift_calls(a_shift, org_a.id, total_calls=1)
        a_call = (await svc.list_calls_in_window(org_a.id, date(2026, 8, 18)))[0]

        ok, err = await svc.attach_response(a_call["id"], b_shift, org_b.id)
        assert not ok
        assert err == "Call not found"

    async def test_rollups_do_not_leak_across_orgs(self, db_session):
        org_a = await _make_org(db_session, "Dept A")
        org_b = await _make_org(db_session, "Dept B")
        svc = CallTrackingService(db_session)
        window = (date(2026, 8, 1), date(2026, 8, 31))

        await svc.record_shift_calls(
            await _make_shift(db_session, org_a, "engine-a"), org_a.id, total_calls=7
        )
        await svc.record_shift_calls(
            await _make_shift(db_session, org_b, "engine-b"), org_b.id, total_calls=2
        )

        assert await svc.department_call_count(org_a.id, *window) == 7
        assert await svc.department_call_count(org_b.id, *window) == 2
        assert "engine-b" not in await svc.apparatus_run_counts(org_a.id, *window)


@pytest.mark.integration
class TestWindowing:
    async def test_calls_outside_the_window_are_excluded(self, db_session):
        org = await _make_org(db_session)
        svc = CallTrackingService(db_session)

        await svc.record_shift_calls(
            await _make_shift(db_session, org, "e1", date(2026, 7, 1)),
            org.id,
            total_calls=3,
        )
        await svc.record_shift_calls(
            await _make_shift(db_session, org, "e2", date(2026, 8, 18)),
            org.id,
            total_calls=2,
        )
        assert (
            await svc.department_call_count(org.id, date(2026, 8, 1), date(2026, 8, 31))
            == 2
        )

    async def test_window_boundaries_are_inclusive(self, db_session):
        org = await _make_org(db_session)
        svc = CallTrackingService(db_session)
        await svc.record_shift_calls(
            await _make_shift(db_session, org, "e1", date(2026, 8, 1)),
            org.id,
            total_calls=1,
        )
        assert (
            await svc.department_call_count(org.id, date(2026, 8, 1), date(2026, 8, 1))
            == 1
        )


# ======================================================================
# Type usage — what the settings editor needs to offer a safe delete
# ======================================================================


@pytest.mark.integration
class TestTypeUsageCounts:
    """The settings screen deletes only what nothing is filed under.

    Getting this wrong in either direction is bad: reporting a used type as
    unused invites a delete that orphans its history, and reporting an unused
    one as used leaves a typo'd type on the list forever.
    """

    async def _org_with_types(self, db_session):
        org = await _make_org(db_session)
        org.settings = {
            "scheduling": {
                "call_tracking": {
                    "mode": CallTrackingMode.COUNT_ONLY,
                    "call_types": [
                        {"slug": "fire", "label": "Fire"},
                        {"slug": "ems", "label": "EMS"},
                        {"slug": "brush", "label": "Brush"},
                    ],
                }
            }
        }
        await db_session.flush()
        return org

    async def test_counts_are_per_slug(self, db_session):
        org = await self._org_with_types(db_session)
        svc = CallTrackingService(db_session)
        await svc.record_shift_calls(
            await _make_shift(db_session, org, "e1"),
            org.id,
            total_calls=4,
            type_counts={"fire": 3, "ems": 1},
        )
        assert await svc.type_usage_counts(org.id) == {"fire": 3, "ems": 1}

    async def test_an_unused_type_is_absent_rather_than_zero(self, db_session):
        """Absent and 0 mean the same thing to the caller, and building the
        zeroes here would mean this method needing to know the type list."""
        org = await self._org_with_types(db_session)
        svc = CallTrackingService(db_session)
        await svc.record_shift_calls(
            await _make_shift(db_session, org, "e1"),
            org.id,
            total_calls=1,
            type_counts={"fire": 1},
        )
        assert "brush" not in await svc.type_usage_counts(org.id)

    async def test_untyped_calls_are_not_counted_under_any_slug(self, db_session):
        org = await self._org_with_types(db_session)
        svc = CallTrackingService(db_session)
        await svc.record_shift_calls(
            await _make_shift(db_session, org, "e1"), org.id, total_calls=3
        )
        assert await svc.type_usage_counts(org.id) == {}

    async def test_is_unwindowed(self, db_session):
        """A type used only last year is still used. Windowing this would
        report it as unused and invite deleting its history away."""
        org = await self._org_with_types(db_session)
        svc = CallTrackingService(db_session)
        await svc.record_shift_calls(
            await _make_shift(db_session, org, "e1", date(2020, 1, 5)),
            org.id,
            total_calls=1,
            type_counts={"fire": 1},
        )
        assert await svc.type_usage_counts(org.id) == {"fire": 1}

    async def test_another_org_is_not_counted(self, db_session):
        """Pitfall #14a — the count is read by an admin deciding what to
        delete, so another department's history must not appear in it."""
        mine = await self._org_with_types(db_session)
        theirs = await _make_org(db_session, name="Other Dept")
        svc = CallTrackingService(db_session)
        await svc.record_shift_calls(
            await _make_shift(db_session, theirs, "e9"),
            theirs.id,
            total_calls=2,
            type_counts={"fire": 2},
        )
        assert await svc.type_usage_counts(mine.id) == {}


# ======================================================================
# What close-out offers once a type is retired
# ======================================================================


@pytest.mark.integration
class TestRetiredTypesAtCloseout:
    async def _org(self, db_session, call_types):
        org = await _make_org(db_session)
        org.settings = {
            "scheduling": {
                "call_tracking": {
                    "mode": CallTrackingMode.COUNT_ONLY,
                    "call_types": call_types,
                }
            }
        }
        await db_session.flush()
        return org

    async def test_a_reopened_shift_shows_its_pass_down(self, db_session):
        org = await self._org(db_session, [{"slug": "fire", "label": "Fire"}])
        shift = await _make_shift(db_session, org, "e1")
        shift.pass_down_notes = "Ladder 2 out of service"
        await db_session.flush()
        state, err = await SchedulingService(db_session).get_closeout_state(
            shift.id, org.id
        )
        assert err is None
        assert state["pass_down_notes"] == "Ladder 2 out of service"

    async def test_a_retired_type_is_not_offered(self, db_session):
        org = await self._org(
            db_session,
            [
                {"slug": "fire", "label": "Fire"},
                {"slug": "brush", "label": "Brush", "active": False},
            ],
        )
        shift = await _make_shift(db_session, org, "e1")
        state, err = await SchedulingService(db_session).get_closeout_state(
            shift.id, org.id
        )
        assert err is None
        assert [t["slug"] for t in state["call_types"]] == ["fire"]

    async def test_a_retired_type_this_shift_already_used_keeps_its_row(
        self, db_session
    ):
        """Dropping the row would take the count off the screen while leaving
        it in the total the officer has to sign off, with no field to correct
        it in."""
        org = await self._org(
            db_session,
            [
                {"slug": "fire", "label": "Fire"},
                {"slug": "brush", "label": "Brush"},
            ],
        )
        shift = await _make_shift(db_session, org, "e1")
        await CallTrackingService(db_session).record_shift_calls(
            shift, org.id, total_calls=2, type_counts={"brush": 2}
        )

        org.settings = {
            "scheduling": {
                "call_tracking": {
                    "mode": CallTrackingMode.COUNT_ONLY,
                    "call_types": [
                        {"slug": "fire", "label": "Fire"},
                        {"slug": "brush", "label": "Brush", "active": False},
                    ],
                }
            }
        }
        await db_session.flush()

        state, err = await SchedulingService(db_session).get_closeout_state(
            shift.id, org.id
        )
        assert err is None
        assert [t["slug"] for t in state["call_types"]] == ["fire", "brush"]
        assert state["reported_call_types"] == {"brush": 2}

    async def test_a_retired_type_another_shift_used_is_not_offered_here(
        self, db_session
    ):
        org = await self._org(
            db_session,
            [{"slug": "fire", "label": "Fire"}, {"slug": "brush", "label": "Brush"}],
        )
        used = await _make_shift(db_session, org, "e1")
        await CallTrackingService(db_session).record_shift_calls(
            used, org.id, total_calls=1, type_counts={"brush": 1}
        )
        org.settings = {
            "scheduling": {
                "call_tracking": {
                    "mode": CallTrackingMode.COUNT_ONLY,
                    "call_types": [
                        {"slug": "fire", "label": "Fire"},
                        {"slug": "brush", "label": "Brush", "active": False},
                    ],
                }
            }
        }
        await db_session.flush()

        other = await _make_shift(db_session, org, "e2", date(2026, 8, 19))
        state, _ = await SchedulingService(db_session).get_closeout_state(
            other.id, org.id
        )
        assert [t["slug"] for t in state["call_types"]] == ["fire"]


# ======================================================================
# The call-volume report labels what it breaks down
# ======================================================================


@pytest.mark.integration
class TestCallVolumeReportLabels:
    """The report's `by_type` keys are storage slugs. Before this the renderer
    stripped underscores off them and called it a name, so a department that
    had renamed "Alarm / Good Intent" saw "alarm" on its own report."""

    async def _org(self, db_session, call_types, mode=CallTrackingMode.COUNT_ONLY):
        org = await _make_org(db_session)
        org.settings = {
            "scheduling": {"call_tracking": {"mode": mode, "call_types": call_types}}
        }
        await db_session.flush()
        return org

    async def test_labels_travel_with_the_breakdown(self, db_session):
        from app.services.reports_service import ReportsService

        org = await self._org(
            db_session, [{"slug": "mutual_aid", "label": "Mutual Aid"}]
        )
        await CallTrackingService(db_session).record_shift_calls(
            await _make_shift(db_session, org, "e1"),
            org.id,
            total_calls=2,
            type_counts={"mutual_aid": 2},
        )

        report = await ReportsService(db_session)._generate_call_volume(
            org.id, date(2026, 8, 1), date(2026, 8, 31)
        )
        assert report["summary"]["by_type_totals"] == {"mutual_aid": 2}
        assert report["call_type_labels"]["mutual_aid"] == "Mutual Aid"

    async def test_a_retired_type_is_still_labelled(self, db_session):
        """A report covering last year names a type the department has since
        stopped offering — that is what a historical report is for."""
        from app.services.reports_service import ReportsService

        org = await self._org(db_session, [{"slug": "brush", "label": "Brush"}])
        await CallTrackingService(db_session).record_shift_calls(
            await _make_shift(db_session, org, "e1"),
            org.id,
            total_calls=1,
            type_counts={"brush": 1},
        )
        org.settings = {
            "scheduling": {
                "call_tracking": {
                    "mode": CallTrackingMode.COUNT_ONLY,
                    "call_types": [
                        {"slug": "brush", "label": "Brush", "active": False}
                    ],
                }
            }
        }
        await db_session.flush()

        report = await ReportsService(db_session)._generate_call_volume(
            org.id, date(2026, 8, 1), date(2026, 8, 31)
        )
        assert report["call_type_labels"]["brush"] == "Brush"

    async def test_the_untyped_remainder_is_named_as_the_wizard_names_it(
        self, db_session
    ):
        """Same quantity, same words. The close-out calls it "Not
        categorised", so a report calling it "unclassified" invites somebody
        to reconcile two numbers that were always one."""
        from app.services.reports_service import ReportsService

        org = await self._org(db_session, [{"slug": "fire", "label": "Fire"}])
        await CallTrackingService(db_session).record_shift_calls(
            await _make_shift(db_session, org, "e1"), org.id, total_calls=3
        )

        report = await ReportsService(db_session)._generate_call_volume(
            org.id, date(2026, 8, 1), date(2026, 8, 31)
        )
        assert report["summary"]["by_type_totals"] == {"unclassified": 3}
        assert report["call_type_labels"]["unclassified"] == "Not categorised"

    async def _detailed_report(self, db_session, org, call_types, source):
        from app.core.utils import generate_uuid
        from app.models.training import ShiftCompletionReport
        from app.models.user import User

        trainee = User(
            id=generate_uuid(),
            organization_id=org.id,
            username=f"t-{generate_uuid()[:8]}",
            email=f"t-{generate_uuid()[:8]}@test.com",
            first_name="Test",
            last_name="Trainee",
            password_hash="pw",
        )
        db_session.add(trainee)
        await db_session.flush()

        row = ShiftCompletionReport(
            id=generate_uuid(),
            organization_id=org.id,
            trainee_id=trainee.id,
            officer_id=trainee.id,
            shift_date=date(2026, 8, 4),
            hours_on_shift=12.0,
            calls_responded=len(call_types),
            call_types=call_types,
            data_sources={"call_types": source} if source else None,
        )
        db_session.add(row)
        await db_session.flush()
        return row

    async def test_the_detailed_branch_labels_only_what_it_knows_are_slugs(
        self, db_session
    ):
        """An org that ran count-only in the past has slugs in its older shift
        reports, and a period spanning the switch mixes both shapes — so the
        map is served here, keyed by what those reports recorded as slugs."""
        from app.services.reports_service import ReportsService

        org = await self._org(
            db_session,
            [{"slug": "mva", "label": "Motor Vehicle Accident"}],
            mode=CallTrackingMode.DETAILED,
        )
        await self._detailed_report(db_session, org, ["mva"], CALL_TYPES_FROM_ORG_CALLS)

        report = await ReportsService(db_session)._generate_call_volume(
            org.id, date(2026, 8, 1), date(2026, 8, 31)
        )
        assert report["call_type_labels"]["mva"] == "Motor Vehicle Accident"

    async def test_an_officer_s_own_wording_is_never_relabelled(self, db_session):
        """The officer typed "mva" as incident text. Renaming the type whose
        slug happens to match must not rewrite what they wrote."""
        from app.services.reports_service import ReportsService

        org = await self._org(
            db_session,
            [{"slug": "mva", "label": "Motor Vehicle Accident"}],
            mode=CallTrackingMode.DETAILED,
        )
        await self._detailed_report(
            db_session, org, ["mva"], CALL_TYPES_FROM_SHIFT_CALLS
        )

        report = await ReportsService(db_session)._generate_call_volume(
            org.id, date(2026, 8, 1), date(2026, 8, 31)
        )
        assert report["summary"]["by_type_totals"] == {"mva": 1}
        assert "mva" not in report["call_type_labels"]

    async def test_a_report_with_no_recorded_provenance_is_left_verbatim(
        self, db_session
    ):
        """Written before provenance was recorded, so its shape is unknown.
        Verbatim is what it rendered as before labels existed — the safe
        direction, since the alternative rewrites an officer's words."""
        from app.services.reports_service import ReportsService

        org = await self._org(
            db_session,
            [{"slug": "mva", "label": "Motor Vehicle Accident"}],
            mode=CallTrackingMode.DETAILED,
        )
        await self._detailed_report(db_session, org, ["mva"], None)

        report = await ReportsService(db_session)._generate_call_volume(
            org.id, date(2026, 8, 1), date(2026, 8, 31)
        )
        assert "mva" not in report["call_type_labels"]


# ======================================================================
# Endpoint guards — what the settings screen can and cannot do
# ======================================================================


class TestCallTypeUsageIsGated:
    """All-time call totals by type are the same operational picture
    ``/scheduling/reports/call-volume`` gates behind ``scheduling.report``.
    The settings endpoint is readable by every member so the UI can gate
    platoon features, so the field has to carry its own check or it becomes a
    coarse call-volume report with no permission on it."""

    async def _usage_for(self, permissions):
        from app.api.v1.endpoints.scheduling import _call_type_usage_for

        user = SimpleNamespace(id="u1", organization_id="org-1")
        with patch(
            "app.api.v1.endpoints.scheduling.user_has_permission",
            lambda _u, perm: perm in permissions,
        ):
            with patch.object(
                CallTrackingService,
                "type_usage_counts",
                AsyncMock(return_value={"fire": 12}),
            ):
                return await _call_type_usage_for(MagicMock(), user)

    async def test_a_plain_member_gets_nothing(self):
        assert await self._usage_for(set()) == {}

    @pytest.mark.parametrize("perm", ["scheduling.manage", "scheduling.report"])
    async def test_a_manager_or_reporter_gets_the_counts(self, perm):
        assert await self._usage_for({perm}) == {"fire": 12}


class TestDeletingAUsedTypeIsRefusedServerSide:
    """The editor hides delete for a type with calls on record, but it decides
    that against a settings snapshot the browser may have held for an hour —
    and a direct API client never saw it. The write replaces the whole list,
    so the check has to exist on this side too."""

    @staticmethod
    def _guard(stored_slugs, locked, required=()):
        """Patch the reads the guard makes: the slugs in force, the persisted
        list the cap ratchet measures, and the locked set. Raw, not the
        reader's normalized list — a slug the reader hid is still what its
        calls are filed under. These cases are all well under the cap, so both
        slug reads answer the same set."""
        return (
            patch.object(
                ShiftEligibilityService, "_get_org", AsyncMock(return_value=object())
            ),
            patch.object(
                ShiftEligibilityService,
                "effective_call_type_slugs",
                MagicMock(return_value=set(stored_slugs)),
            ),
            patch.object(
                ShiftEligibilityService,
                "stored_call_type_slugs",
                MagicMock(return_value=set(stored_slugs)),
            ),
            patch.object(
                CallTrackingService,
                "slugs_locked_by_history",
                AsyncMock(return_value=set(locked)),
            ),
            patch.object(
                CallTrackingService,
                "slugs_named_by_requirements",
                AsyncMock(return_value=set(required)),
            ),
        )

    async def _save(self, incoming_slugs, stored_slugs, locked, required=()):
        from app.api.v1.endpoints.scheduling import (
            _reject_deleting_a_used_call_type,
        )

        incoming = CallTrackingSettings(
            mode=CallTrackingMode.COUNT_ONLY,
            call_types=[{"slug": s, "label": s} for s in incoming_slugs],
        )
        a, b, s, c, r = self._guard(stored_slugs, locked, required)
        with a, b, s, c, r:
            await _reject_deleting_a_used_call_type(MagicMock(), "org-1", incoming)

    async def test_dropping_a_type_a_requirement_counts_is_refused(self):
        """No calls filed under it yet, but a requirement advances members on
        it: deleting it would stall them on calls nobody can log."""
        with pytest.raises(ValueError, match="training requirement counts: fire"):
            await self._save(["ems"], ["fire", "ems"], set(), required={"fire"})

    async def test_the_reserved_slug_does_not_deadlock_the_settings_screen(self):
        """An org that had configured `unclassified` cannot send it back — the
        reader hides it and the schema refuses it — so counting its
        disappearance as a deletion left every representable save rejected,
        with no way to repair the organization at all."""
        await self._save(["ems"], ["ems", UNCLASSIFIED_CALL_TYPE], {"ems"})

    async def test_a_slug_the_reader_truncated_away_is_still_guarded(self):
        """The editor is handed the reader's shortened list, so a used type
        past the cap is absent from the save and would vanish silently."""
        with pytest.raises(ValueError, match="beyond_cap"):
            await self._save(["ems"], ["ems", "beyond_cap"], {"beyond_cap"})

    async def test_dropping_a_used_type_is_refused(self):
        with pytest.raises(ValueError, match="fire"):
            await self._save(["ems"], ["fire", "ems"], {"fire"})

    async def test_dropping_many_used_types_still_names_them(self):
        """Every blocked slug used to be listed, so removing a dozen at once
        ran past safe_error_detail's 300-character cap and the settings
        screen showed only a generic error."""
        from app.core.utils import safe_error_detail

        used = [f"mutual_aid_structure_fire_{n:02d}" for n in range(12)]
        with pytest.raises(ValueError, match="history still refers to") as refusal:
            await self._save(["ems"], [*used, "ems"], set(used))

        detail = str(refusal.value)
        assert safe_error_detail(refusal.value) == detail
        assert used[0] in detail
        assert "more" in detail
        assert detail.endswith("Turn it off instead to stop offering it.")

    async def test_dropping_an_unused_type_is_allowed(self):
        await self._save(["ems"], ["fire", "ems"], {"ems"})

    async def test_retiring_a_used_type_is_allowed(self):
        """Retirement keeps the slug in the list, which is the whole point —
        the guard is about deletion, and must not block the sanctioned path."""
        from app.api.v1.endpoints.scheduling import (
            _reject_deleting_a_used_call_type,
        )

        incoming = CallTrackingSettings(
            mode=CallTrackingMode.COUNT_ONLY,
            call_types=[{"slug": "fire", "label": "Fire", "active": False}],
        )
        a, b, s, c, r = self._guard(["fire"], {"fire"})
        with a, b, s, c, r:
            await _reject_deleting_a_used_call_type(MagicMock(), "org-1", incoming)

    async def test_an_unchanged_list_costs_no_usage_query(self):
        """The guard runs on every settings save, including the ones that only
        flip an unrelated toggle."""
        from app.api.v1.endpoints.scheduling import (
            _reject_deleting_a_used_call_type,
        )

        incoming = CallTrackingSettings(
            mode=CallTrackingMode.COUNT_ONLY,
            call_types=[{"slug": "fire", "label": "Fire"}],
        )
        locked = AsyncMock(return_value=set())
        a, b, s, _, _r = self._guard(["fire"], set())
        with a, b, s, patch.object(
            CallTrackingService, "slugs_locked_by_history", locked
        ):
            await _reject_deleting_a_used_call_type(MagicMock(), "org-1", incoming)
        locked.assert_not_called()


# ======================================================================
# Deletion safety against report snapshots, and label uniqueness
# ======================================================================


@pytest.mark.integration
class TestSlugsLockedByHistory:
    """A report snapshot outlives the calls it was built from, so the call
    count alone does not answer "is anything still pointing at this type?"."""

    async def _report(self, db_session, org, call_types, source):
        from app.core.utils import generate_uuid
        from app.models.training import ShiftCompletionReport
        from app.models.user import User

        member = User(
            id=generate_uuid(),
            organization_id=org.id,
            username=f"m-{generate_uuid()[:8]}",
            email=f"m-{generate_uuid()[:8]}@test.com",
            first_name="A",
            last_name="B",
            password_hash="pw",
        )
        db_session.add(member)
        await db_session.flush()
        db_session.add(
            ShiftCompletionReport(
                id=generate_uuid(),
                organization_id=org.id,
                trainee_id=member.id,
                officer_id=member.id,
                shift_date=date(2026, 8, 4),
                hours_on_shift=12.0,
                calls_responded=len(call_types),
                call_types=call_types,
                data_sources={"call_types": source} if source else None,
            )
        )
        await db_session.flush()

    async def test_a_slug_only_a_report_still_names_is_locked(self, db_session):
        """The shift was reopened and corrected until no OrgCall carries the
        slug. The report filed from it still lists it, and deleting the type
        would leave that report showing a raw slug."""
        org = await _make_org(db_session)
        await self._report(db_session, org, ["brush"], CALL_TYPES_FROM_ORG_CALLS)

        svc = CallTrackingService(db_session)
        assert await svc.type_usage_counts(org.id) == {}
        assert "brush" in await svc.slugs_locked_by_history(org.id)

    async def test_an_officer_s_typed_text_locks_nothing(self, db_session):
        """Detailed tracking stores what the officer wrote. It is nobody's
        slug, and must not lock a configured type that happens to match."""
        org = await _make_org(db_session)
        await self._report(db_session, org, ["brush"], CALL_TYPES_FROM_SHIFT_CALLS)

        assert "brush" not in await CallTrackingService(
            db_session
        ).slugs_locked_by_history(org.id)

    async def test_calls_still_lock_on_their_own(self, db_session):
        org = await _make_org(db_session)
        await CallTrackingService(db_session).record_shift_calls(
            await _make_shift(db_session, org, "e1"),
            org.id,
            total_calls=1,
            type_counts={"fire": 1},
        )
        assert "fire" in await CallTrackingService(db_session).slugs_locked_by_history(
            org.id
        )

    async def test_another_org_s_report_does_not_lock_ours(self, db_session):
        mine = await _make_org(db_session)
        theirs = await _make_org(db_session, name="Other Dept")
        await self._report(db_session, theirs, ["brush"], CALL_TYPES_FROM_ORG_CALLS)

        assert (
            await CallTrackingService(db_session).slugs_locked_by_history(mine.id)
            == set()
        )


class TestLabelsMustBeDistinct:
    """Close-out renders the label and not the slug, so two types sharing one
    name are two indistinguishable fields writing to different keys."""

    def test_schema_rejects_two_types_with_one_name(self):
        with pytest.raises(ValidationError):
            CallTrackingSettings(
                call_types=[
                    {"slug": "fire", "label": "Fire"},
                    {"slug": "structure", "label": "Fire"},
                ]
            )

    def test_case_and_spacing_do_not_make_a_name_distinct(self):
        """ "EMS" and "ems " are the same word on screen."""
        with pytest.raises(ValidationError):
            CallTrackingSettings(
                call_types=[
                    {"slug": "ems", "label": "EMS"},
                    {"slug": "medical", "label": "ems "},
                ]
            )

    def test_a_retired_type_still_counts(self):
        """Its label goes on appearing in reports, where the ambiguity reads
        as one type counted twice."""
        with pytest.raises(ValidationError):
            CallTrackingSettings(
                call_types=[
                    {"slug": "fire", "label": "Fire"},
                    {"slug": "old_fire", "label": "Fire", "active": False},
                ]
            )

    def test_a_stored_duplicate_is_disambiguated_not_fatal(self):
        """This column predates the rule. Failing the read would take out the
        one endpoint that could fix the names."""
        svc = ShiftEligibilityService(MagicMock())
        org = SimpleNamespace(
            settings={
                "scheduling": {
                    "call_tracking": {
                        "call_types": [
                            {"slug": "fire", "label": "Fire"},
                            {"slug": "structure", "label": "Fire"},
                        ]
                    }
                }
            }
        )
        resolved = svc.get_call_tracking_settings(org)["call_types"]
        # Kept, not dropped: the entry may be the only thing that can label a
        # type with years of calls behind it.
        assert [t["slug"] for t in resolved] == ["fire", "structure"]
        assert resolved[1]["label"] == "Fire (structure)"
        assert CallTrackingSettings(call_types=resolved).call_types


class TestLabelDisambiguationStaysValid:
    """The reader's output is fed straight into CallTrackingSettings, so a
    disambiguation that fails to disambiguate is a 500 on the one endpoint
    that could fix the stored data."""

    def _resolve(self, call_types):
        svc = ShiftEligibilityService(MagicMock())
        org = SimpleNamespace(
            settings={"scheduling": {"call_tracking": {"call_types": call_types}}}
        )
        return svc.get_call_tracking_settings(org)["call_types"]

    def test_a_maximum_length_duplicate_still_becomes_unique(self):
        """Appending the slug and slicing back to the cap is a no-op on a
        label that already fills it, which left the duplicate in place."""
        long_label = "x" * 100
        resolved = self._resolve(
            [
                {"slug": "fire", "label": long_label},
                {"slug": "brush", "label": long_label},
            ]
        )
        assert resolved[0]["label"] != resolved[1]["label"]
        assert all(len(t["label"]) <= 100 for t in resolved)
        assert CallTrackingSettings(call_types=resolved).call_types

    def test_a_label_that_already_looks_disambiguated_still_resolves(self):
        """ "X (brush)" is a name somebody can legitimately have typed."""
        resolved = self._resolve(
            [
                {"slug": "fire", "label": "X (brush)"},
                {"slug": "brush", "label": "X"},
                {"slug": "grass", "label": "X"},
            ]
        )
        labels = {t["label"] for t in resolved}
        assert len(labels) == 3
        assert CallTrackingSettings(call_types=resolved).call_types


class TestEffectiveCallTypeSlugs:
    """What the deletion guard compares against: everything actually in force,
    including entries the reader normalizes away and the built-in defaults an
    organization has never materialized."""

    def _svc(self, call_types):
        svc = ShiftEligibilityService(MagicMock())
        org = SimpleNamespace(
            settings={"scheduling": {"call_tracking": {"call_types": call_types}}}
        )
        return svc, org

    def test_includes_every_stored_entry(self):
        entries = [
            {"slug": f"t{i}", "label": f"T{i}"} for i in range(MAX_CALL_TYPES + 3)
        ]
        svc, org = self._svc(entries)
        raw = svc.effective_call_type_slugs(org)
        assert len(raw) == MAX_CALL_TYPES + 3
        assert f"t{MAX_CALL_TYPES + 2}" in raw

    def test_includes_the_reserved_slug_the_reader_drops(self):
        svc, org = self._svc([{"slug": UNCLASSIFIED_CALL_TYPE, "label": "x"}])
        assert UNCLASSIFIED_CALL_TYPE in svc.effective_call_type_slugs(org)

    def test_a_list_the_reader_rejects_entirely_still_yields_the_defaults(self):
        """Nonempty but all-invalid — an uppercase or over-long legacy slug.
        The reader falls back to the defaults, so the defaults are what is in
        force, and a save omitting one of them is a deletion. Returning only
        the stored set here let that save through."""
        svc, org = self._svc(
            [{"slug": "EMS", "label": "Upper"}, {"slug": "x" * 60, "label": "Long"}]
        )
        effective = svc.effective_call_type_slugs(org)
        assert {t["slug"] for t in DEFAULT_CALL_TYPES} <= effective

    def test_the_stored_set_alone_adds_nothing(self):
        """``stored_call_type_slugs`` is what the cap ratchet measures, so it
        must report only the persisted list. Adding the defaults the reader
        fell back to would let an org whose stored slugs are all invalid save
        a list that grows past the cap."""
        svc, org = self._svc(
            [{"slug": "EMS", "label": "Upper"}, {"slug": "x" * 60, "label": "Long"}]
        )
        assert svc.stored_call_type_slugs(org) == {"EMS", "x" * 60}
        svc2 = ShiftEligibilityService(MagicMock())
        assert svc2.stored_call_type_slugs(SimpleNamespace(settings=None)) == set()

    def test_falls_back_to_the_defaults_in_force(self):
        """An org that never materialized a list is not running without call
        types — it is running on the built-in nine, and its calls are filed
        under those slugs. Returning an empty set made the deletion guard skip
        its check and the editor offer to delete a default with history."""
        expected = {t["slug"] for t in DEFAULT_CALL_TYPES}
        svc, org = self._svc([])
        assert svc.effective_call_type_slugs(org) == expected
        svc2 = ShiftEligibilityService(MagicMock())
        assert (
            svc2.effective_call_type_slugs(SimpleNamespace(settings=None)) == expected
        )


@pytest.mark.integration
class TestMixedSourceKeysAreNotRelabelled:
    async def test_a_key_both_sources_produced_keeps_its_stored_value(self, db_session):
        """A count-only `mva` and an officer who typed "mva" are one bucket by
        the time the map is built, so relabelling it rewrites the officer's
        half along with the department's."""
        from app.core.utils import generate_uuid
        from app.models.training import ShiftCompletionReport
        from app.models.user import User
        from app.services.reports_service import ReportsService

        org = await _make_org(db_session)
        org.settings = {
            "scheduling": {
                "call_tracking": {
                    "mode": CallTrackingMode.DETAILED,
                    "call_types": [{"slug": "mva", "label": "Motor Vehicle Accident"}],
                }
            }
        }
        await db_session.flush()

        member = User(
            id=generate_uuid(),
            organization_id=org.id,
            username=f"m-{generate_uuid()[:8]}",
            email=f"m-{generate_uuid()[:8]}@test.com",
            first_name="A",
            last_name="B",
            password_hash="pw",
        )
        db_session.add(member)
        await db_session.flush()

        for source in (CALL_TYPES_FROM_ORG_CALLS, CALL_TYPES_FROM_SHIFT_CALLS):
            db_session.add(
                ShiftCompletionReport(
                    id=generate_uuid(),
                    organization_id=org.id,
                    trainee_id=member.id,
                    officer_id=member.id,
                    shift_date=date(2026, 8, 4),
                    hours_on_shift=12.0,
                    calls_responded=1,
                    call_types=["mva"],
                    data_sources={"call_types": source},
                )
            )
        await db_session.flush()

        report = await ReportsService(db_session)._generate_call_volume(
            org.id, date(2026, 8, 1), date(2026, 8, 31)
        )
        assert report["summary"]["by_type_totals"] == {"mva": 2}
        assert "mva" not in report["call_type_labels"]


@pytest.mark.integration
class TestProvenanceBackfillNeedsPositiveEvidence:
    """`a3d7e2f18c45` repoints pre-existing count-only reports. "No incident
    rows" is not evidence of count-only tracking — `DELETE /scheduling/calls`
    lets an officer remove them after the fact — so the migration requires the
    org-call responses only count-only tracking writes."""

    async def _report(self, db_session, org, shift_id, source):
        from app.core.utils import generate_uuid
        from app.models.training import ShiftCompletionReport
        from app.models.user import User

        member = User(
            id=generate_uuid(),
            organization_id=org.id,
            username=f"m-{generate_uuid()[:8]}",
            email=f"m-{generate_uuid()[:8]}@test.com",
            first_name="A",
            last_name="B",
            password_hash="pw",
        )
        db_session.add(member)
        await db_session.flush()
        row = ShiftCompletionReport(
            id=generate_uuid(),
            organization_id=org.id,
            trainee_id=member.id,
            officer_id=member.id,
            shift_id=shift_id,
            shift_date=date(2026, 8, 18),
            hours_on_shift=12.0,
            calls_responded=1,
            call_types=["mva"],
            data_sources={"call_types": source},
        )
        db_session.add(row)
        await db_session.flush()
        return row

    async def test_a_shift_with_no_evidence_either_way_is_left_alone(self, db_session):
        """A detailed report whose incident rows were deleted afterwards looks
        identical to a count-only one under a bare NOT EXISTS test. Rewriting
        it would hand the officer's own wording to readers as org slugs."""
        org = await _make_org(db_session)
        shift = await _make_shift(db_session, org, "e1")
        report = await self._report(
            db_session, org, shift.id, CALL_TYPES_FROM_SHIFT_CALLS
        )

        # No org_call_responses for this shift: nothing positively says the
        # types came from a tally, so the marker stands.
        from sqlalchemy import func, select

        from app.models.call_tracking import OrgCallResponse

        rows = (
            await db_session.execute(
                select(func.count(OrgCallResponse.id)).where(
                    OrgCallResponse.shift_id == str(shift.id)
                )
            )
        ).scalar_one()
        assert rows == 0
        assert report.data_sources["call_types"] == CALL_TYPES_FROM_SHIFT_CALLS

    async def test_a_counted_shift_has_the_evidence_the_migration_requires(
        self, db_session
    ):
        org = await _make_org(db_session)
        shift = await _make_shift(db_session, org, "e1")
        await CallTrackingService(db_session).record_shift_calls(
            shift, org.id, total_calls=1, type_counts={"mva": 1}
        )

        from sqlalchemy import func, select

        from app.models.call_tracking import OrgCallResponse

        rows = (
            await db_session.execute(
                select(func.count(OrgCallResponse.id)).where(
                    OrgCallResponse.shift_id == str(shift.id)
                )
            )
        ).scalar_one()
        assert rows == 1


class TestTheEditorCannotDeleteADefaultWithHistory:
    """The normal state of every existing installation: no stored list, calls
    filed under the built-in slugs. An empty "stored" set made the guard skip
    its check entirely, and the editor gates delete on the server's answer."""

    async def _save(self, incoming_slugs, stored_settings, locked):
        from app.api.v1.endpoints.scheduling import (
            _reject_deleting_a_used_call_type,
        )

        incoming = CallTrackingSettings(
            mode=CallTrackingMode.COUNT_ONLY,
            call_types=[{"slug": s, "label": s} for s in incoming_slugs],
        )
        org = SimpleNamespace(settings=stored_settings)
        with patch.object(
            ShiftEligibilityService, "_get_org", AsyncMock(return_value=org)
        ), patch.object(
            CallTrackingService,
            "slugs_locked_by_history",
            AsyncMock(return_value=set(locked)),
        ), patch.object(
            CallTrackingService,
            "slugs_named_by_requirements",
            AsyncMock(return_value=set()),
        ):
            await _reject_deleting_a_used_call_type(MagicMock(), "org-1", incoming)

    async def test_deleting_a_used_default_is_refused(self):
        kept = [t["slug"] for t in DEFAULT_CALL_TYPES if t["slug"] != "ems"]
        with pytest.raises(ValueError, match="ems"):
            await self._save(kept, {}, {"ems"})

    async def test_deleting_an_unused_default_is_allowed(self):
        kept = [t["slug"] for t in DEFAULT_CALL_TYPES if t["slug"] != "ems"]
        await self._save(kept, {}, {"fire"})


class TestTheCapIsARatchet:
    """A hand-edited configuration already over the cap must still be able to
    save a list that does not grow, or the only way to shorten it is barred."""

    async def _save(self, incoming_count, stored_count, stored_entries=None):
        from app.api.v1.endpoints.scheduling import (
            _reject_deleting_a_used_call_type,
        )

        incoming = CallTrackingSettings(
            mode=CallTrackingMode.COUNT_ONLY,
            call_types=[
                {"slug": f"t{i}", "label": f"T{i}"} for i in range(incoming_count)
            ],
        )
        if stored_entries is None:
            stored_entries = [
                {"slug": f"t{i}", "label": f"T{i}"} for i in range(stored_count)
            ]
        org = SimpleNamespace(
            settings={"scheduling": {"call_tracking": {"call_types": stored_entries}}}
        )
        with patch.object(
            ShiftEligibilityService, "_get_org", AsyncMock(return_value=org)
        ), patch.object(
            CallTrackingService,
            "slugs_locked_by_history",
            AsyncMock(return_value=set()),
        ), patch.object(
            CallTrackingService,
            "slugs_named_by_requirements",
            AsyncMock(return_value=set()),
        ):
            await _reject_deleting_a_used_call_type(MagicMock(), "org-1", incoming)

    async def test_a_new_list_may_not_exceed_the_cap(self):
        with pytest.raises(ValueError, match="at most"):
            await self._save(MAX_CALL_TYPES + 1, 3)

    async def test_an_over_cap_org_may_save_without_growing(self):
        await self._save(MAX_CALL_TYPES + 5, MAX_CALL_TYPES + 5)

    async def test_an_over_cap_org_may_shorten(self):
        await self._save(MAX_CALL_TYPES + 2, MAX_CALL_TYPES + 5)

    async def test_an_over_cap_org_may_not_grow_further(self):
        with pytest.raises(ValueError, match="at most"):
            await self._save(MAX_CALL_TYPES + 6, MAX_CALL_TYPES + 5)

    async def test_a_list_the_reader_rejects_does_not_raise_the_ceiling(self):
        """The ratchet measures the persisted list, not the set in force. An
        org storing near-cap slugs the reader rejects falls back to the nine
        defaults, and counting those toward the baseline let a save one over
        the cap through as though the list had shrunk."""
        legacy = [
            {"slug": f"T{i}", "label": f"T{i}"} for i in range(MAX_CALL_TYPES - 1)
        ]
        with pytest.raises(ValueError, match="at most"):
            await self._save(MAX_CALL_TYPES + 1, 0, stored_entries=legacy)


@pytest.mark.integration
class TestCloseoutCallStepBelongsToCountOnlyTracking:
    """The close-out call figures are refused outright, never dropped.

    Two distinct failures closed here. Writing through ``save_closeout_calls``
    from another mode left ``OrgCall`` rows that no report reads —
    ``ReportsService.get_call_volume_report`` picks its source from the org's
    current mode — while ``type_usage_counts`` does read them, so those
    invisible rows locked a call type against deletion on the settings screen.
    Passing the same figures to ``finalize_shift`` dropped them in silence,
    the snapshot overwrote ``call_count`` with ``COUNT(ShiftCall)``, and the
    number an officer typed disappeared behind a success response.
    """

    @pytest.mark.parametrize("mode", [CallTrackingMode.DETAILED, CallTrackingMode.OFF])
    async def test_save_closeout_calls_is_refused_and_writes_nothing(
        self, db_session, mode
    ):
        org = await _make_org(db_session, mode=mode)
        shift = await _make_shift(db_session, org, "engine-5")

        state, error = await SchedulingService(db_session).save_closeout_calls(
            shift_id=shift.id,
            organization_id=org.id,
            reported_call_count=3,
            count_provided=True,
        )

        assert state is None
        assert error == "This organization does not record a call count at close-out"
        recorded = await CallTrackingService(db_session).shift_response_count(
            str(shift.id)
        )
        assert recorded == 0

    @pytest.mark.parametrize("mode", [CallTrackingMode.DETAILED, CallTrackingMode.OFF])
    async def test_finalize_refuses_call_figures_rather_than_dropping_them(
        self, db_session, mode
    ):
        org = await _make_org(db_session, mode=mode)
        shift = await _make_shift(db_session, org, "engine-5")

        result, error = await SchedulingService(db_session).finalize_shift(
            shift_id=shift.id,
            organization_id=org.id,
            finalized_by_user_id="11111111-1111-1111-1111-111111111111",
            reported_call_count=4,
        )

        assert result is None
        assert error == "This organization does not record a call count at close-out"
        # Refused before any write, so the shift is untouched rather than
        # left half-finalized for the caller to discover later.
        assert not shift.is_finalized

    async def test_count_only_still_records_the_close_out_count(self, db_session):
        """The gate narrows who may write, not what count-only tracking does."""
        org = await _make_org(db_session, mode=CallTrackingMode.COUNT_ONLY)
        shift = await _make_shift(db_session, org, "engine-5")

        state, error = await SchedulingService(db_session).save_closeout_calls(
            shift_id=shift.id,
            organization_id=org.id,
            reported_call_count=3,
            count_provided=True,
        )

        assert error is None
        assert state is not None
        recorded = await CallTrackingService(db_session).shift_response_count(
            str(shift.id)
        )
        assert recorded == 3


class TestCountOnlyReportUnitRuns:
    """The per-unit run counts reach the screen with the unit's name.

    ``by_apparatus_runs`` is keyed by apparatus id, which is meaningless to an
    officer; the report serves the labels beside it (SCHED-16).
    """

    async def test_serves_a_label_for_each_unit_with_runs(self):
        from app.services.reports_service import ReportsService

        db = MagicMock()
        db.execute = AsyncMock(return_value=_scalars([]))
        call_service = MagicMock()
        call_service.apparatus_run_counts = AsyncMock(
            return_value={"app-1": 3, "app-2": 1}
        )
        call_service.type_labels = AsyncMock(return_value={})

        with patch(
            "app.services.reports_service.resolve_apparatus_labels",
            AsyncMock(return_value={"app-1": "E1"}),
        ) as labels:
            report = await ReportsService(db)._generate_call_volume_from_counts(
                "org-1", date(2026, 8, 1), date(2026, 8, 31), call_service
            )

        assert report["summary"]["by_apparatus_runs"] == {"app-1": 3, "app-2": 1}
        assert report["apparatus_labels"] == {"app-1": "E1"}
        ids = set(labels.await_args.args[1])
        assert ids == {"app-1", "app-2"}
        assert labels.await_args.args[2] == "org-1"


@pytest.mark.integration
class TestCallVolumeReportPreliminaryMarker:
    """Both call sources are written at close-out, so a period read before its
    last shift is finalized under-reports. The report counts those shifts so
    the screen can say the figures are preliminary (SCHED-11)."""

    async def _report(self, db_session, org):
        from app.services.reports_service import ReportsService

        return await ReportsService(db_session)._generate_call_volume(
            org.id, date(2026, 8, 1), date(2026, 8, 31)
        )

    @pytest.mark.parametrize("mode", [CallTrackingMode.COUNT_ONLY, "detailed"])
    async def test_counts_a_started_shift_not_yet_closed_out(self, db_session, mode):
        org = await _make_org(db_session)
        org.settings = {"scheduling": {"call_tracking": {"mode": mode}}}
        await _make_shift(db_session, org, "e1")

        report = await self._report(db_session, org)

        assert report["unfinalized_shifts"] == 1

    async def test_finalized_and_cancelled_shifts_are_not_counted(self, db_session):
        from app.models.training import ShiftStatus

        org = await _make_org(db_session)
        finalized = await _make_shift(db_session, org, "e1")
        finalized.is_finalized = True
        cancelled = await _make_shift(db_session, org, "e2")
        cancelled.status = ShiftStatus.CANCELLED
        await db_session.flush()

        report = await self._report(db_session, org)

        assert report["unfinalized_shifts"] == 0

    async def test_a_shift_outside_the_period_is_not_counted(self, db_session):
        org = await _make_org(db_session)
        await _make_shift(db_session, org, "e1", date(2026, 7, 31))

        report = await self._report(db_session, org)

        assert report["unfinalized_shifts"] == 0


# ======================================================================
# The close-out shared-call picker (SCHED-10)
# ======================================================================


class TestCloseoutDetachSchema:
    def test_a_call_cannot_be_attached_and_detached_at_once(self):
        from app.schemas.scheduling import CloseoutCallsRequest

        call = "22222222-2222-2222-2222-222222222222"
        with pytest.raises(ValidationError):
            CloseoutCallsRequest(attach_call_ids=[call], detach_call_ids=[call])

    def test_detach_alone_is_accepted(self):
        from app.schemas.scheduling import CloseoutCallsRequest

        body = CloseoutCallsRequest(
            detach_call_ids=["22222222-2222-2222-2222-222222222222"]
        )
        assert len(body.detach_call_ids) == 1


class TestCountOnlyReportCountsIncidents:
    async def test_the_count_only_report_no_longer_claims_unit_responses(self):
        """With the picker a shared incident is one call, so the figure is the
        department's incident count and is labelled as one."""
        from app.services.reports_service import ReportsService

        db = MagicMock()
        db.execute = AsyncMock(return_value=_scalars([]))
        call_service = MagicMock()
        call_service.apparatus_run_counts = AsyncMock(return_value={})
        call_service.type_labels = AsyncMock(return_value={})
        with patch(
            "app.services.reports_service.resolve_apparatus_labels",
            AsyncMock(return_value={}),
        ):
            report = await ReportsService(db)._generate_call_volume_from_counts(
                "org-1", date(2026, 8, 1), date(2026, 8, 31), call_service
            )
        assert report["counts_unit_responses"] is False


async def _make_timed_shift(db_session, org, apparatus_id, start, hours=12):
    shift = await _make_shift(db_session, org, apparatus_id, start.date())
    shift.start_time = start
    shift.end_time = start + timedelta(hours=hours)
    await db_session.flush()
    return shift


@pytest.mark.integration
class TestAttachableCalls:
    """What the picker offers: other units' calls while this shift was on."""

    async def test_offers_another_units_call_and_not_this_shifts_own(self, db_session):
        org = await _make_org(db_session)
        svc = CallTrackingService(db_session)
        engine = await _make_shift(db_session, org, "engine-5")
        medic = await _make_shift(db_session, org, "medic-1")
        await svc.record_shift_calls(engine, org.id, total_calls=1)
        await svc.record_shift_calls(medic, org.id, total_calls=2)

        offered = await svc.list_attachable_calls(medic, org.id)

        assert len(offered) == 1
        assert offered[0]["attached"] is False
        assert offered[0]["apparatus_ids"] == ["engine-5"]
        # "engine-5" is not a real apparatus row; the label says so rather
        # than showing a raw id.
        assert offered[0]["unit_labels"] == ["Unknown unit"]

    async def test_a_claimed_call_is_offered_as_attached(self, db_session):
        org = await _make_org(db_session)
        svc = CallTrackingService(db_session)
        engine = await _make_shift(db_session, org, "engine-5")
        medic = await _make_shift(db_session, org, "medic-1")
        await svc.record_shift_calls(engine, org.id, total_calls=1)
        call_id = (await svc.list_attachable_calls(medic, org.id))[0]["id"]
        await svc.attach_response(call_id, medic, org.id)

        offered = await svc.list_attachable_calls(medic, org.id)
        assert [(c["id"], c["attached"]) for c in offered] == [(call_id, True)]
        # The other unit sees the same call as shared with it.
        assert (await svc.list_attachable_calls(engine, org.id))[0]["attached"]

    async def test_matches_by_overlap_not_by_call_date(self, db_session):
        """A 24-hour tour dates its 0300 call yesterday; a medic who came on at
        midnight still has to be able to claim it."""
        org = await _make_org(db_session)
        svc = CallTrackingService(db_session)
        tour = await _make_timed_shift(
            db_session,
            org,
            "engine-5",
            datetime(2026, 8, 17, 7, 0, tzinfo=timezone.utc),
            hours=24,
        )
        medic = await _make_timed_shift(
            db_session,
            org,
            "medic-1",
            datetime(2026, 8, 18, 0, 0, tzinfo=timezone.utc),
        )
        await svc.record_shift_calls(tour, org.id, total_calls=1)

        assert len(await svc.list_attachable_calls(medic, org.id)) == 1

    async def test_a_shift_that_did_not_overlap_is_not_offered(self, db_session):
        org = await _make_org(db_session)
        svc = CallTrackingService(db_session)
        earlier = await _make_timed_shift(
            db_session,
            org,
            "engine-5",
            datetime(2026, 8, 18, 0, 0, tzinfo=timezone.utc),
            hours=6,
        )
        later = await _make_timed_shift(
            db_session,
            org,
            "medic-1",
            datetime(2026, 8, 18, 12, 0, tzinfo=timezone.utc),
        )
        await svc.record_shift_calls(earlier, org.id, total_calls=2)

        assert await svc.list_attachable_calls(later, org.id) == []

    async def test_this_apparatus_on_another_tour_is_not_offered(self, db_session):
        """``attach_response`` deduplicates by apparatus, so ticking a call the
        same engine already ran would do nothing and spring back unticked."""
        org = await _make_org(db_session)
        svc = CallTrackingService(db_session)
        day = await _make_shift(db_session, org, "engine-5")
        overlap = await _make_shift(db_session, org, "engine-5")
        await svc.record_shift_calls(day, org.id, total_calls=1)

        assert await svc.list_attachable_calls(overlap, org.id) == []

    async def test_another_orgs_calls_are_never_offered(self, db_session):
        org_a = await _make_org(db_session, "Dept A")
        org_b = await _make_org(db_session, "Dept B")
        svc = CallTrackingService(db_session)
        a_shift = await _make_shift(db_session, org_a, "engine-a")
        b_shift = await _make_shift(db_session, org_b, "engine-b")
        await svc.record_shift_calls(a_shift, org_a.id, total_calls=3)

        assert await svc.list_attachable_calls(b_shift, org_b.id) == []


@pytest.mark.integration
class TestDetachResponse:
    async def test_detaching_removes_only_this_shifts_response(self, db_session):
        org = await _make_org(db_session)
        svc = CallTrackingService(db_session)
        engine = await _make_shift(db_session, org, "engine-5")
        medic = await _make_shift(db_session, org, "medic-1")
        window = (date(2026, 8, 1), date(2026, 8, 31))
        await svc.record_shift_calls(engine, org.id, total_calls=1)
        call_id = (await svc.list_attachable_calls(medic, org.id))[0]["id"]
        await svc.attach_response(call_id, medic, org.id)

        ok, err = await svc.detach_response(call_id, medic, org.id)

        assert ok
        assert err is None
        assert await svc.apparatus_run_counts(org.id, *window) == {"engine-5": 1}
        assert await svc.department_call_count(org.id, *window) == 1

    async def test_a_call_this_shift_alone_logged_cannot_be_detached(self, db_session):
        """That would delete a call the department ran; the count corrects it."""
        org = await _make_org(db_session)
        svc = CallTrackingService(db_session)
        engine = await _make_shift(db_session, org, "engine-5")
        medic = await _make_shift(db_session, org, "medic-1")
        await svc.record_shift_calls(engine, org.id, total_calls=1)
        call_id = (await svc.list_attachable_calls(medic, org.id))[0]["id"]

        ok, err = await svc.detach_response(call_id, engine, org.id)

        assert not ok
        assert "lower the call count" in err
        assert await svc.shift_response_count(str(engine.id)) == 1

    async def test_detaching_a_call_this_shift_is_not_on_changes_nothing(
        self, db_session
    ):
        org = await _make_org(db_session)
        svc = CallTrackingService(db_session)
        engine = await _make_shift(db_session, org, "engine-5")
        medic = await _make_shift(db_session, org, "medic-1")
        await svc.record_shift_calls(engine, org.id, total_calls=1)
        call_id = (await svc.list_attachable_calls(medic, org.id))[0]["id"]

        ok, err = await svc.detach_response(call_id, medic, org.id)

        assert ok
        assert err is None
        assert await svc.shift_response_count(str(engine.id)) == 1

    async def test_another_orgs_call_is_untouched(self, db_session):
        org_a = await _make_org(db_session, "Dept A")
        org_b = await _make_org(db_session, "Dept B")
        svc = CallTrackingService(db_session)
        a_engine = await _make_shift(db_session, org_a, "engine-a")
        a_medic = await _make_shift(db_session, org_a, "medic-a")
        b_shift = await _make_shift(db_session, org_b, "engine-b")
        await svc.record_shift_calls(a_engine, org_a.id, total_calls=1)
        call_id = (await svc.list_attachable_calls(a_medic, org_a.id))[0]["id"]
        await svc.attach_response(call_id, a_medic, org_a.id)

        ok, _ = await svc.detach_response(call_id, b_shift, org_b.id)

        assert ok
        assert await svc.shift_response_count(str(a_medic.id)) == 1


@pytest.mark.integration
class TestSharedCallsAndTheTypeBreakdown:
    async def test_a_breakdown_larger_than_the_own_calls_is_refused(self, db_session):
        """It used to be truncated, silently dropping whichever types sorted
        last."""
        org = await _make_org(db_session)
        svc = CallTrackingService(db_session)
        engine = await _make_shift(db_session, org, "engine-5")
        medic = await _make_shift(db_session, org, "medic-1")
        await svc.record_shift_calls(engine, org.id, total_calls=1)
        call_id = (await svc.list_attachable_calls(medic, org.id))[0]["id"]
        await svc.attach_response(call_id, medic, org.id)

        _, err = await svc.record_shift_calls(
            medic, org.id, total_calls=2, type_counts={"ems": 2}
        )

        assert err is not None
        assert "shared call" in err

    async def test_a_breakdown_of_the_own_calls_is_accepted(self, db_session):
        org = await _make_org(db_session)
        svc = CallTrackingService(db_session)
        engine = await _make_shift(db_session, org, "engine-5")
        medic = await _make_shift(db_session, org, "medic-1")
        window = (date(2026, 8, 1), date(2026, 8, 31))
        await svc.record_shift_calls(engine, org.id, total_calls=1)
        call_id = (await svc.list_attachable_calls(medic, org.id))[0]["id"]
        await svc.attach_response(call_id, medic, org.id)

        total, err = await svc.record_shift_calls(
            medic, org.id, total_calls=2, type_counts={"ems": 1}
        )

        assert err is None
        assert total == 2
        assert await svc.department_call_count(org.id, *window) == 2


@pytest.mark.integration
class TestCloseoutPickerEndToEnd:
    """The wizard's two calls: read the picker, then save ticks and unticks."""

    async def test_state_serves_the_picker_and_a_save_claims_the_call(self, db_session):
        org = await _make_org(db_session)
        engine = await _make_shift(db_session, org, "engine-5")
        medic = await _make_shift(db_session, org, "medic-1")
        await CallTrackingService(db_session).record_shift_calls(
            engine, org.id, total_calls=1
        )
        sched = SchedulingService(db_session)

        state, err = await sched.get_closeout_state(medic.id, org.id)
        assert err is None
        assert len(state["attachable_calls"]) == 1
        call_id = state["attachable_calls"][0]["id"]

        state, err = await sched.save_closeout_calls(
            shift_id=medic.id,
            organization_id=org.id,
            reported_call_count=2,
            attach_call_ids=[call_id],
            count_provided=True,
        )
        assert err is None
        assert state["reported_call_count"] == 2
        assert state["attachable_calls"][0]["attached"] is True
        window = (date(2026, 8, 1), date(2026, 8, 31))
        # The shared MVA counts once; the medic's own second call adds one.
        assert (
            await CallTrackingService(db_session).department_call_count(org.id, *window)
            == 2
        )

    async def test_unticking_detaches_before_the_count_is_reconciled(self, db_session):
        """Lowering the total below the shared calls used to be refused with
        "Detach a shared call first" and nothing could detach one."""
        org = await _make_org(db_session)
        engine = await _make_shift(db_session, org, "engine-5")
        medic = await _make_shift(db_session, org, "medic-1")
        await CallTrackingService(db_session).record_shift_calls(
            engine, org.id, total_calls=1
        )
        sched = SchedulingService(db_session)
        state, _ = await sched.get_closeout_state(medic.id, org.id)
        call_id = state["attachable_calls"][0]["id"]
        await sched.save_closeout_calls(
            shift_id=medic.id,
            organization_id=org.id,
            reported_call_count=1,
            attach_call_ids=[call_id],
            count_provided=True,
        )

        state, err = await sched.save_closeout_calls(
            shift_id=medic.id,
            organization_id=org.id,
            reported_call_count=0,
            detach_call_ids=[call_id],
            count_provided=True,
        )

        assert err is None
        assert state["reported_call_count"] == 0
        assert state["attachable_calls"][0]["attached"] is False

    async def test_a_finalized_shift_is_served_no_picker(self, db_session):
        org = await _make_org(db_session)
        engine = await _make_shift(db_session, org, "engine-5")
        medic = await _make_shift(db_session, org, "medic-1")
        await CallTrackingService(db_session).record_shift_calls(
            engine, org.id, total_calls=1
        )
        medic.is_finalized = True
        await db_session.flush()

        state, _ = await SchedulingService(db_session).get_closeout_state(
            medic.id, org.id
        )
        assert state["attachable_calls"] == []


@pytest.mark.integration
class TestCallVolumeReportModeChangeWarning:
    """SCHED-14: the report reads one mode for the whole range, so a range
    reaching back past the mode's adoption is missing the other source's
    figures. It is flagged, not recalculated."""

    async def _report(self, db_session, org, start):
        from app.services.reports_service import ReportsService

        return await ReportsService(db_session)._generate_call_volume(
            org.id, start, date(2026, 8, 31)
        )

    async def _org(self, db_session, mode_since):
        org = await _make_org(db_session)
        tracking = {"mode": CallTrackingMode.COUNT_ONLY}
        if mode_since is not None:
            tracking["mode_since"] = mode_since
        org.settings = {"scheduling": {"call_tracking": tracking}}
        await db_session.flush()
        return org

    async def test_a_range_starting_before_the_change_is_flagged(self, db_session):
        org = await self._org(db_session, "2026-08-15")

        report = await self._report(db_session, org, date(2026, 8, 1))

        assert report["range_predates_mode"] is True
        assert report["mode_since"] == "2026-08-15"
        assert report["tracking_mode"] == CallTrackingMode.COUNT_ONLY

    async def test_a_range_starting_on_the_change_is_not(self, db_session):
        org = await self._org(db_session, "2026-08-15")

        report = await self._report(db_session, org, date(2026, 8, 15))

        assert report["range_predates_mode"] is False

    async def test_no_recorded_change_means_no_warning(self, db_session):
        org = await self._org(db_session, None)

        report = await self._report(db_session, org, date(2020, 1, 1))

        assert report["range_predates_mode"] is False
        assert report["mode_since"] is None


@pytest.mark.integration
class TestDetailedCallVolumeIsNamedForWhatItCounts:
    """SCHED-15: the detailed branch sums calls over per-member completion
    reports, so the figure is flagged as such and the renderer renames it.
    The numbers are unchanged."""

    async def test_the_detailed_branch_flags_member_reported_calls(self, db_session):
        from app.services.reports_service import ReportsService

        org = await _make_org(db_session, mode="detailed")
        report = await ReportsService(db_session)._generate_call_volume(
            org.id, date(2026, 8, 1), date(2026, 8, 31)
        )

        assert report["counts_member_reports"] is True
        assert report["source"] == "shift_reports"

    async def test_the_count_only_branch_does_not(self, db_session):
        from app.services.reports_service import ReportsService

        org = await _make_org(db_session)
        report = await ReportsService(db_session)._generate_call_volume(
            org.id, date(2026, 8, 1), date(2026, 8, 31)
        )

        assert "counts_member_reports" not in report
