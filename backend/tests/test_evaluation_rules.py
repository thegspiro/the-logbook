"""The pure rules behind evaluations: coverage dates, suggested scores, what a
saved answer may hold, what a submitted one must, and the weighted overall."""

from datetime import date
from types import SimpleNamespace

import pytest

from app.models.call_tracking import CallTrackingMode
from app.schemas.evaluation import PartContent, TemplateDefinition
from app.services.call_tracking_service import CallTrackingService
from app.services.evaluation_data_service import (
    Coverage,
    EvaluationDataService,
    build_snapshot,
    compute_coverage,
    describe_band,
    first_full_month,
    scoring_bands,
    sources_used,
    suggested_range,
    suggested_score,
)
from app.services.evaluation_data_sources import DATA_SOURCES
from app.services.evaluation_service import (
    completeness_errors,
    form_definition,
    form_items,
    previous_review_summary,
    shape_errors,
    standing_overall,
    weighted_overall,
)
from app.services.scheduling_service import SchedulingService

pytestmark = [pytest.mark.unit]

LEVELS = [{"value": v, "label": f"L{v}", "anchor": f"A{v}"} for v in range(1, 6)]
DEFINITION = TemplateDefinition.model_validate(
    {
        "overall_mode": "weighted",
        "officer_ranks": ["captain"],
        "sections": [
            {
                "key": "core",
                "title": "Core",
                "items": [
                    {
                        "key": "attendance",
                        "label": "Attendance",
                        "tool": "labeled_scale",
                        "levels": LEVELS,
                        "weight": 60,
                        "require_example_for": [5],
                        "data_block": {
                            "source": "training.hours",
                            "scoring_rule": {
                                "bands": [
                                    {"min": 0, "max": 10, "score": 2},
                                    {"min": 10, "score": 4},
                                ]
                            },
                        },
                    },
                    {
                        "key": "teamwork",
                        "label": "Teamwork",
                        "tool": "meets",
                        "weight": 40,
                        "allow_na": True,
                    },
                    {
                        "key": "goals",
                        "label": "Goals",
                        "tool": "goals",
                        "include_in_self_evaluation": False,
                    },
                    {
                        "key": "gear",
                        "label": "Gear",
                        "tool": "checklist",
                        "checklist_options": ["SCBA", "Radio"],
                        "comment": "required",
                    },
                ],
            },
            {
                "key": "leadership",
                "title": "Leadership",
                "officer_only": True,
                "items": [
                    {
                        "key": "lead",
                        "label": "Leads the crew",
                        "tool": "narrative",
                        "data_block": {"source": "positions.held"},
                    }
                ],
            },
        ],
    }
)
EVALUATOR = "evaluator"
SELF = "self_evaluation"


def _content(**answers) -> PartContent:
    return PartContent.model_validate({"answers": answers})


class TestCoverage:
    @pytest.mark.parametrize(
        ("joined", "first"),
        [
            (date(2026, 11, 1), date(2026, 11, 1)),
            (date(2026, 11, 14), date(2026, 12, 1)),
            (date(2026, 12, 31), date(2027, 1, 1)),
            (date(2026, 1, 30), date(2026, 2, 1)),
        ],
    )
    def test_first_full_month(self, joined, first):
        assert first_full_month(joined) == first

    def test_a_member_who_joined_in_november_is_measured_from_december(self):
        coverage = compute_coverage(
            date(2026, 1, 1), date(2026, 12, 31), [(date(2026, 11, 14), None)], []
        )
        assert coverage is not None
        assert (coverage.start, coverage.end) == (date(2026, 12, 1), date(2026, 12, 31))

    def test_a_member_who_joined_after_the_period_has_no_coverage(self):
        assert (
            compute_coverage(
                date(2026, 1, 1), date(2026, 12, 31), [(date(2026, 12, 2), None)], []
            )
            is None
        )

    @pytest.mark.parametrize(
        "stint",
        [
            # Joined mid-March, so first measured from April, and left on
            # April 10: no calendar month served in full.
            (date(2026, 3, 15), date(2026, 4, 10)),
            # A long-standing member who left ten days into the period.
            (date(2019, 3, 1), date(2026, 1, 10)),
        ],
    )
    def test_a_member_who_served_no_full_month_has_no_coverage(self, stint):
        assert (
            compute_coverage(date(2026, 1, 1), date(2026, 12, 31), [stint], []) is None
        )

    def test_a_stint_that_ends_mid_month_after_a_full_one_is_covered_to_its_end(self):
        coverage = compute_coverage(
            date(2026, 1, 1),
            date(2026, 12, 31),
            [(date(2019, 3, 1), date(2026, 4, 10))],
            [],
        )
        assert coverage is not None
        assert (coverage.start, coverage.end) == (date(2026, 1, 1), date(2026, 4, 10))

    def test_a_period_that_ends_mid_month_counts_the_month_as_far_as_it_runs(self):
        # The period, not the member, cut December short: a member there for
        # all of it that the period holds has served that month of the period.
        coverage = compute_coverage(
            date(2026, 1, 1), date(2026, 12, 15), [(date(2026, 12, 1), None)], []
        )
        assert coverage is not None
        assert (coverage.start, coverage.end) == (date(2026, 12, 1), date(2026, 12, 15))

    def test_a_short_stint_is_dropped_and_the_full_one_kept(self):
        coverage = compute_coverage(
            date(2026, 1, 1),
            date(2026, 12, 31),
            [(date(2026, 1, 1), date(2026, 1, 10)), (date(2026, 6, 1), None)],
            [],
        )
        assert coverage is not None
        assert (coverage.start, coverage.end) == (date(2026, 6, 1), date(2026, 12, 31))
        assert coverage.excluded == ()

    def test_the_gap_between_stints_and_a_leave_are_excluded(self):
        leave = SimpleNamespace(start_date=date(2026, 8, 10), end_date=None)
        coverage = compute_coverage(
            date(2026, 1, 1),
            date(2026, 12, 31),
            [(date(2019, 3, 1), date(2026, 3, 31)), (date(2026, 6, 20), None)],
            [leave],
        )
        assert coverage is not None
        assert coverage.start == date(2026, 1, 1)
        excluded = [(r.start, r.end, r.reason) for r in coverage.excluded]
        # The rejoining stint is measured from its first full month, July.
        assert excluded == [
            (date(2026, 4, 1), date(2026, 6, 30), "separation"),
            (date(2026, 8, 10), date(2026, 12, 31), "leave"),
        ]
        assert coverage.excludes(date(2026, 5, 5))
        assert not coverage.excludes(date(2026, 7, 5))
        # A gap in membership is not a leave: training-session attendance
        # drops sessions held while separated, and lets the waiver rule
        # decide the ones held on leave (a member who came anyway counts).
        assert coverage.separated_on(date(2026, 5, 5))
        assert not coverage.separated_on(date(2026, 8, 15))
        assert coverage.excludes(date(2026, 8, 15))

    def test_a_separated_member_is_measured_to_their_last_day(self):
        coverage = compute_coverage(
            date(2026, 1, 1),
            date(2026, 12, 31),
            [(date(2020, 1, 1), date(2026, 9, 15))],
            [],
        )
        assert coverage is not None
        assert coverage.end == date(2026, 9, 15)


class TestIncludedStretches:
    def test_overlapping_exclusions_are_cut_out_once(self):
        leaves = [
            SimpleNamespace(start_date=date(2026, 3, 1), end_date=date(2026, 4, 30)),
            SimpleNamespace(start_date=date(2026, 4, 1), end_date=date(2026, 5, 31)),
        ]
        coverage = compute_coverage(
            date(2026, 1, 1), date(2026, 12, 31), [(date(2020, 1, 1), None)], leaves
        )
        assert coverage is not None
        assert coverage.included() == [
            (date(2026, 1, 1), date(2026, 2, 28)),
            (date(2026, 6, 1), date(2026, 12, 31)),
        ]

    def test_a_leave_running_to_the_end_leaves_only_the_start(self):
        leave = SimpleNamespace(start_date=date(2026, 7, 1), end_date=None)
        coverage = compute_coverage(
            date(2026, 1, 1), date(2026, 12, 31), [(date(2020, 1, 1), None)], [leave]
        )
        assert coverage is not None
        assert coverage.included() == [(date(2026, 1, 1), date(2026, 6, 30))]

    def test_no_exclusions_is_the_whole_coverage(self):
        coverage = compute_coverage(
            date(2026, 1, 1), date(2026, 12, 31), [(date(2020, 1, 1), None)], []
        )
        assert coverage is not None
        assert coverage.included() == [(date(2026, 1, 1), date(2026, 12, 31))]


class TestCallResponseRate:
    """The rate counts only the days the member was expected to respond: a
    member on leave for half the year is not charged with every call the
    department ran while they were away."""

    @staticmethod
    def _patch(monkeypatch, calls_by_month, member_calls_by_month):
        def in_range(by_month, start, end):
            return {
                ym: n
                for ym, n in by_month.items()
                if (start.year, start.month) <= ym <= (end.year, end.month)
            }

        async def settings(self, org_id):
            return {"mode": CallTrackingMode.DETAILED}

        async def department(self, org_id, start, end):
            return sum(in_range(calls_by_month, start, end).values())

        async def month_totals(self, user_id, org_id, start, end):
            return {
                ym: {"calls": n}
                for ym, n in in_range(member_calls_by_month, start, end).items()
            }

        monkeypatch.setattr(CallTrackingService, "get_settings", settings)
        monkeypatch.setattr(CallTrackingService, "department_call_count", department)
        monkeypatch.setattr(SchedulingService, "get_member_month_totals", month_totals)

    async def test_calls_during_a_leave_count_on_neither_side(self, monkeypatch):
        # 10 department calls a month; the member answered 8 a month until a
        # leave from July, and came in for 2 calls in August anyway.
        dept = {(2026, m): 10 for m in range(1, 13)}
        mine = {(2026, m): 8 for m in range(1, 7)}
        mine[(2026, 8)] = 2
        self._patch(monkeypatch, dept, mine)
        coverage = compute_coverage(
            date(2026, 1, 1),
            date(2026, 12, 31),
            [(date(2020, 1, 1), None)],
            [SimpleNamespace(start_date=date(2026, 7, 1), end_date=None)],
        )
        entry = await EvaluationDataService(None)._call_response(
            "org", SimpleNamespace(id="m"), coverage
        )
        assert entry == {
            "available": True,
            "value": 80.0,
            "responses": 48,
            "department_calls": 60,
            "capped": False,
        }

    async def test_no_calls_outside_the_exclusions_is_unavailable(self, monkeypatch):
        self._patch(monkeypatch, {(2026, 9): 5}, {})
        coverage = compute_coverage(
            date(2026, 1, 1),
            date(2026, 12, 31),
            [(date(2020, 1, 1), None)],
            [SimpleNamespace(start_date=date(2026, 7, 1), end_date=None)],
        )
        entry = await EvaluationDataService(None)._call_response(
            "org", SimpleNamespace(id="m"), coverage
        )
        assert entry["available"] is False
        assert "expected to respond" in entry["note"]


class TestCatalogModules:
    def test_every_business_meeting_source_is_in_one_group(self):
        """The builder groups sources by module, so meeting attendance and the
        meeting waiver sources must agree on it."""
        meeting_keys = {
            "events.meeting_attendance_pct",
            "meetings.waivers_summary",
            "meetings.waiver_history",
        }
        assert {s.module for s in DATA_SOURCES if s.key in meeting_keys} == {"meetings"}


class TestSuggestedScore:
    RULE = {"bands": [{"min": 0, "max": 50, "score": 2}, {"min": 50, "score": 4}]}

    @pytest.mark.parametrize(
        ("value", "score"), [(0, 2), (49.9, 2), (50, 4), (100, 4), (None, None)]
    )
    def test_bands_are_min_inclusive_max_exclusive(self, value, score):
        assert suggested_score(self.RULE, value) == score

    def test_a_list_or_boolean_is_never_scored(self):
        assert suggested_score(self.RULE, [1]) is None
        assert suggested_score(self.RULE, True) is None


class TestSuggestedRange:
    @pytest.mark.parametrize(
        ("band", "unit", "words"),
        [
            ({"min": 40, "max": None}, "hours", "40 h or more"),
            ({"min": 24, "max": 40}, "hours", "24 h to under 40 h"),
            ({"min": 0, "max": 24}, "hours", "under 24 h"),
            ({"min": 0, "max": None}, "count", "0 or more"),
            ({"min": 75, "max": 90}, "percent", "75% to under 90%"),
            ({"min": 3.5, "max": 4.25}, "rating", "3.5 to under 4.25"),
            ({"min": 1500, "max": None}, "count", "1,500 or more"),
            # Printed as stored: rounded to "40 h", the list would promise a
            # member at exactly 40 hours the rating the rule denies them.
            ({"min": 40.001, "max": None}, "hours", "40.001 h or more"),
            ({"min": 38, "max": 40.001}, "hours", "38 h to under 40.001 h"),
            ({"min": 1234.5, "max": None}, "count", "1,234.5 or more"),
        ],
    )
    def test_a_band_is_worded_in_its_source_s_unit(self, band, unit, words):
        assert describe_band(band, unit) == words

    def test_the_range_is_the_band_the_score_came_from(self):
        rule = {
            "bands": [
                {"min": 0, "max": 10, "score": 4},
                {"min": 10, "max": 20, "score": 2},
                {"min": 20, "score": 4},
            ]
        }
        # Two bands give the same score, so the score alone cannot say which
        # range applied; the figure does.
        assert suggested_range(rule, 5, "count") == "under 10"
        assert suggested_range(rule, 25, "count") == "20 or more"
        assert suggested_range(rule, None, "count") is None

    def test_the_snapshot_keeps_the_range_beside_each_suggested_score(self):
        coverage = Coverage(date(2026, 1, 1), date(2026, 12, 31), ())
        values = {"training.hours": {"available": True, "value": 12}}
        snapshot = build_snapshot(coverage, values, DEFINITION, False)
        assert snapshot["suggested_scores"] == {"attendance": 4}
        assert snapshot["suggested_ranges"] == {"attendance": "10 h or more"}

        unavailable = {"training.hours": {"available": False, "value": None}}
        assert (
            build_snapshot(coverage, unavailable, DEFINITION, False)["suggested_ranges"]
            == {}
        )


class TestScoringBands:
    RULE = {
        "bands": [
            {"min": 20, "score": 4},
            {"min": 0, "max": 10, "score": 4},
            {"min": 10, "max": 20, "score": 2},
        ]
    }

    def test_every_band_is_listed_lowest_first_with_the_one_the_figure_hit(self):
        assert scoring_bands(self.RULE, 25, "hours") == [
            {"score": 4, "range": "under 10 h", "matched": False},
            {"score": 2, "range": "10 h to under 20 h", "matched": False},
            {"score": 4, "range": "20 h or more", "matched": True},
        ]

    def test_no_band_is_marked_for_a_figure_the_rule_does_not_cover(self):
        listed = scoring_bands(self.RULE, None, "hours")
        assert [band["matched"] for band in listed] == [False, False, False]
        assert scoring_bands(None, 5, "hours") == []

    def test_the_snapshot_keeps_the_whole_rule_beside_a_suggested_score(self):
        coverage = Coverage(date(2026, 1, 1), date(2026, 12, 31), ())
        values = {"training.hours": {"available": True, "value": 12}}
        bands = build_snapshot(coverage, values, DEFINITION, False)["scoring_bands"]
        assert list(bands) == ["attendance"]
        assert [b["range"] for b in bands["attendance"] if b["matched"]] == [
            "10 h or more"
        ]
        assert len(bands["attendance"]) > 1

        unavailable = {"training.hours": {"available": False, "value": None}}
        assert (
            build_snapshot(coverage, unavailable, DEFINITION, False)["scoring_bands"]
            == {}
        )


class TestForm:
    def test_officer_sections_only_for_officers(self):
        assert [s.key for s in form_definition(DEFINITION, False).sections] == ["core"]
        assert [s.key for s in form_definition(DEFINITION, True).sections] == [
            "core",
            "leadership",
        ]

    def test_sources_follow_the_sections_shown(self):
        assert sources_used(DEFINITION, False) == ["training.hours"]
        assert sources_used(DEFINITION, True) == ["training.hours", "positions.held"]

    def test_a_self_evaluation_answers_only_the_items_included_in_it(self):
        items = form_items(form_definition(DEFINITION, False), SELF)
        assert sorted(items) == ["attendance", "gear", "teamwork"]


class TestShape:
    items = form_items(form_definition(DEFINITION, False), EVALUATOR)

    def test_a_rating_off_the_scale_is_refused(self):
        errors = shape_errors(_content(attendance={"rating": 7}), self.items, EVALUATOR)
        assert errors == ["'Attendance': that rating is not on its scale."]

    def test_an_unknown_item_is_refused(self):
        assert shape_errors(_content(lead={"text": "x"}), self.items, EVALUATOR) == [
            "'lead' is not on this form."
        ]

    def test_a_checklist_option_must_be_on_its_list(self):
        errors = shape_errors(
            _content(gear={"checked": ["Axe"]}), self.items, EVALUATOR
        )
        assert errors == ["'Gear': an option checked is not on its list."]

    def test_na_only_where_allowed(self):
        assert (
            shape_errors(_content(teamwork={"na": True}), self.items, EVALUATOR) == []
        )
        assert shape_errors(
            _content(attendance={"na": True}), self.items, EVALUATOR
        ) == ["'Attendance' cannot be marked N/A."]

    def test_only_the_evaluator_justifies_or_gives_an_overall(self):
        items = form_items(form_definition(DEFINITION, False), SELF)
        content = PartContent.model_validate(
            {
                "answers": {"attendance": {"rating": 3, "justification": "x"}},
                "overall_rating": 3,
            }
        )
        assert shape_errors(content, items, SELF) == [
            "'Attendance': only the evaluator justifies a score.",
            "Only the evaluator gives an overall rating.",
        ]

    def test_a_blank_text_field_is_stored_as_none(self):
        assert _content(goals={"text": "   "}).answers["goals"].text is None


class TestCompleteness:
    items = form_items(form_definition(DEFINITION, False), EVALUATOR)

    def test_everything_unanswered_is_listed(self):
        errors = completeness_errors(_content(), self.items, EVALUATOR, "weighted", {})
        assert errors == [
            "Rate 'Attendance'.",
            "Rate 'Teamwork'.",
            "Set at least one goal in 'Goals'.",
            "'Gear' needs a comment.",
        ]

    def test_a_required_comment_is_required_on_a_goals_item_too(self):
        # The form draws "Comment (required)" under a Goals item as it does
        # under a rated one; submitting must hold it to the same thing.
        definition = TemplateDefinition.model_validate(
            {
                "overall_mode": "none",
                "sections": [
                    {
                        "key": "s",
                        "title": "S",
                        "items": [
                            {
                                "key": "goals",
                                "label": "Goals",
                                "tool": "goals",
                                "comment": "required",
                            }
                        ],
                    }
                ],
            }
        )
        items = form_items(form_definition(definition, False), EVALUATOR)
        goals = {"goals": [{"id": "goal-1", "text": "Lead a drill"}]}

        def errors(answer: dict) -> list:
            return completeness_errors(
                _content(goals=answer), items, EVALUATOR, "none", {}
            )

        assert errors(goals) == ["'Goals' needs a comment."]
        assert errors({**goals, "comment": "Agreed at the review."}) == []

    def test_departing_from_the_suggested_score_needs_a_reason(self):
        content = _content(
            attendance={"rating": 3},
            teamwork={"rating": 1},
            goals={"text": "Lead a drill"},
            gear={"comment": "All good"},
        )
        errors = completeness_errors(
            content, self.items, EVALUATOR, "weighted", {"attendance": 4}
        )
        assert errors == [
            "'Attendance': explain why the score differs from the 4 the figures suggest."
        ]
        content.answers["attendance"].justification = "Missed two drills."
        assert (
            completeness_errors(
                content, self.items, EVALUATOR, "weighted", {"attendance": 4}
            )
            == []
        )

    def test_a_self_evaluation_needs_no_justification(self):
        items = form_items(form_definition(DEFINITION, False), SELF)
        content = _content(
            attendance={"rating": 3}, teamwork={"rating": 1}, gear={"comment": "ok"}
        )
        assert (
            completeness_errors(content, items, SELF, "weighted", {"attendance": 4})
            == []
        )

    def test_a_level_that_requires_an_example(self):
        content = _content(
            attendance={"rating": 5, "justification": "Strong year"},
            teamwork={"na": True},
            goals={"text": "x"},
            gear={"comment": "ok"},
        )
        assert completeness_errors(content, self.items, EVALUATOR, "weighted", {}) == [
            "'Attendance': describe a specific example."
        ]

    def test_an_evaluator_chosen_overall_is_required(self):
        content = _content(
            attendance={"rating": 3},
            teamwork={"rating": 1},
            goals={"text": "x"},
            gear={"comment": "ok"},
        )
        assert completeness_errors(content, self.items, EVALUATOR, "evaluator", {}) == [
            "Choose an overall rating."
        ]


class TestWeightedOverall:
    items = form_items(form_definition(DEFINITION, False), EVALUATOR)

    def test_each_rating_is_placed_on_its_own_scale(self):
        # Attendance 3 of 1..5 is 50%, teamwork "meets" is 100%:
        # (60 * 50 + 40 * 100) / 100 = 70.
        content = _content(attendance={"rating": 3}, teamwork={"rating": 1})
        assert weighted_overall(content, self.items) == 70.0

    def test_na_shares_its_weight_with_the_rest(self):
        content = _content(attendance={"rating": 5}, teamwork={"na": True})
        assert weighted_overall(content, self.items) == 100.0

    def test_half_way_rounds_up_like_the_section_grades(self):
        # (1 * 25% + 19 * 0%) / 20 = 1.25%, which round() sends down to 1.2.
        items = {
            "attendance": self.items["attendance"].model_copy(update={"weight": 1}),
            "teamwork": self.items["teamwork"].model_copy(update={"weight": 19}),
        }
        content = _content(attendance={"rating": 2}, teamwork={"rating": 0})
        assert weighted_overall(content, items) == 1.3

    def test_nothing_rated_is_no_overall(self):
        assert weighted_overall(_content(), self.items) is None


class TestPreviousReviewSummary:
    DEFINITION = TemplateDefinition.model_validate(
        {
            "overall_mode": "sectioned",
            "sections": [
                {
                    "key": "duty",
                    "title": "Duty",
                    "weight": 100,
                    "items": [
                        {
                            "key": "skills",
                            "label": "Skills",
                            "tool": "labeled_scale",
                            "levels": LEVELS,
                            "weight": 100,
                        },
                        {
                            "key": "next_year",
                            "label": "Goals for next year",
                            "tool": "goals",
                        },
                        {"key": "notes", "label": "Notes", "tool": "narrative"},
                    ],
                }
            ],
        }
    )

    def _view(self, *, grades=None, answers=None):
        parts = []
        if answers is not None:
            parts.append(
                {
                    "kind": "evaluator",
                    "content": PartContent.model_validate({"answers": answers}),
                }
            )
        return {
            "id": "prev",
            "period_name": "2025 Annual",
            "period_start": date(2025, 1, 1),
            "period_end": date(2025, 12, 31),
            "definition": self.DEFINITION,
            "grades": grades,
            "weighted_overall": None,
            "parts": parts,
        }

    def test_the_grade_that_stood_and_the_goals_set(self):
        # A view carries the grades its own evaluator part yields: a 4 on the
        # form's only scored item grades the section and the form alike.
        grades = {
            "overall": {"label": "Exceeds expectations"},
            "sections": [
                {"key": "duty", "title": "Duty", "label": "Exceeds expectations"}
            ],
        }
        answers = {
            "skills": {"rating": 4},
            "next_year": {"text": "  Finish driver training.  "},
            "notes": {"text": "Not a goal."},
        }

        summary = previous_review_summary(self._view(grades=grades, answers=answers))

        assert summary == {
            "evaluation_id": "prev",
            "period_name": "2025 Annual",
            "period_start": date(2025, 1, 1),
            "period_end": date(2025, 12, 31),
            "overall": "Exceeds expectations",
            "sections": [
                {"key": "duty", "title": "Duty", "label": "Exceeds expectations"}
            ],
            "goals": [
                {
                    "key": "next_year",
                    "label": "Goals for next year",
                    "text": "Finish driver training.",
                }
            ],
        }

    def test_a_viewer_who_may_read_neither_grades_nor_part_gets_none(self):
        assert previous_review_summary(self._view()) is None

    def test_a_blank_goal_is_not_listed(self):
        summary = previous_review_summary(
            self._view(
                grades={"overall": {"label": "Meets expectations"}, "sections": []},
                answers={"skills": {"rating": 3}, "next_year": {"text": "   "}},
            )
        )
        assert summary is not None
        assert summary["goals"] == []


class TestStandingOverall:
    """One definition of a review's overall result, for the last-review panel,
    the conduct list and the period export."""

    def test_a_sectioned_form_gives_the_evaluators_override_when_there_is_one(self):
        definition = TestPreviousReviewSummary.DEFINITION
        calculated = PartContent.model_validate({"answers": {"skills": {"rating": 4}}})
        overridden = PartContent.model_validate(
            {
                "answers": {"skills": {"rating": 4}},
                "overall_rating": 5,
                "overall_override_reason": "Led the county drill.",
            }
        )

        assert standing_overall(definition, calculated) == "Exceeds expectations"
        assert standing_overall(definition, overridden) == "Outstanding"

    def test_a_weighted_form_gives_its_percentage(self):
        content = PartContent.model_validate({"answers": {"attendance": {"rating": 4}}})
        expected = weighted_overall(content, form_items(DEFINITION, "evaluator"))
        assert expected is not None
        assert standing_overall(DEFINITION, content) == f"{expected:g}% (weighted)"

    def test_an_evaluator_rated_form_gives_the_rating_chosen(self):
        definition = DEFINITION.model_copy(update={"overall_mode": "evaluator"})
        content = PartContent.model_validate({"answers": {}, "overall_rating": 2})
        assert standing_overall(definition, content) == "Needs improvement"

    def test_nothing_to_report_is_none(self):
        definition = DEFINITION.model_copy(update={"overall_mode": "none"})
        assert standing_overall(definition, PartContent()) is None
