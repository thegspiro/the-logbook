"""Regression tests for the CI aggregate-gate checker.

Each case is a way the gate can be silently defeated. The `if:` cases exist
because an earlier version of this checker tested for the *substring*
"always()", which accepts `always() && needs.backend-test.result == 'success'`
and `!always()` — both of which leave `ci-success` skippable, i.e. exactly the
regression the check is meant to block.

Operates on dicts rather than a workflow file so the logic is tested
independently of ci.yml's current contents; check_ci_gate.py's own CLI run
inside the `ci-success` job is what tests it against the real file.

Run:  python -m unittest discover -s scripts -p 'test_*.py'
"""

import unittest

from check_ci_gate import (
    CANCEL_IN_PROGRESS,
    CONCURRENCY_GROUP,
    WORKFLOW_CANCEL_IN_PROGRESS,
    WORKFLOW_GROUP,
    area_problems,
    concurrency_problems,
    draft_problems,
    gate_problems,
)


def workflow(gate_needs, gate_if="always()", extra_jobs=()):
    jobs = {"backend-lint": {}, "frontend-checks": {}}
    jobs.update({name: {} for name in extra_jobs})
    jobs["ci-success"] = {"needs": list(gate_needs), "if": gate_if}
    return jobs


class GateCompleteness(unittest.TestCase):
    def test_complete_gate_has_no_problems(self):
        assert gate_problems(workflow(["backend-lint", "frontend-checks"])) == []

    def test_job_missing_from_needs_is_reported(self):
        problems = gate_problems(workflow(["backend-lint"]))
        assert len(problems) == 1
        assert "frontend-checks" in problems[0]

    def test_newly_added_job_is_reported(self):
        problems = gate_problems(
            workflow(["backend-lint", "frontend-checks"], extra_jobs=["new-scan"])
        )
        assert len(problems) == 1
        assert "new-scan" in problems[0]

    def test_needs_naming_a_removed_job_is_reported(self):
        problems = gate_problems(
            workflow(["backend-lint", "frontend-checks", "frontend-build"])
        )
        assert len(problems) == 1
        assert "frontend-build" in problems[0]
        assert "no longer exist" in problems[0]

    def test_missing_gate_job_is_reported(self):
        problems = gate_problems({"backend-lint": {}})
        assert len(problems) == 1
        assert "missing" in problems[0]


class GateIsUnconditional(unittest.TestCase):
    def complete(self, gate_if):
        return gate_problems(
            workflow(["backend-lint", "frontend-checks"], gate_if=gate_if)
        )

    def test_bare_always_accepted(self):
        assert self.complete("always()") == []

    def test_wrapped_always_accepted(self):
        assert self.complete("${{ always() }}") == []

    def test_whitespace_is_normalized(self):
        assert self.complete("${{   always()   }}") == []

    def test_always_conjoined_with_a_result_check_is_rejected(self):
        # Skipped whenever backend-test fails — the required check would then
        # never resolve, which is the failure this whole gate exists to avoid.
        problems = self.complete("${{ always() && needs.backend-test.result == 'x' }}")
        assert len(problems) == 1
        assert "unconditional" in problems[0]

    def test_negated_always_is_rejected(self):
        problems = self.complete("${{ !always() }}")
        assert len(problems) == 1
        assert "unconditional" in problems[0]

    def test_success_only_condition_is_rejected(self):
        problems = self.complete("${{ success() }}")
        assert len(problems) == 1

    def test_absent_condition_is_rejected(self):
        problems = self.complete("")
        assert len(problems) == 1

    def test_not_cancelled_is_rejected(self):
        # Tempting, because a superseded run's gate would then end at once
        # instead of queueing for a runner. But a cancel would skip the gate,
        # and branch protection counts a skipped required check as a pass, so
        # cancelling a PR's current run would let it merge untested.
        problems = self.complete("${{ !cancelled() }}")
        assert len(problems) == 1
        assert "unconditional" in problems[0]


def job_concurrency(job_id):
    return {
        "group": CONCURRENCY_GROUP.format(job=job_id),
        "cancel-in-progress": CANCEL_IN_PROGRESS,
    }


def concurrent_workflow(job_ids=("backend-lint", "frontend-e2e-safari")):
    return {
        "concurrency": {
            "group": WORKFLOW_GROUP,
            "cancel-in-progress": WORKFLOW_CANCEL_IN_PROGRESS,
        },
        "jobs": {j: {"concurrency": job_concurrency(j)} for j in job_ids},
    }


class PullRequestsReplacePerJob(unittest.TestCase):
    def test_every_job_with_its_own_group_has_no_problems(self):
        assert concurrency_problems(concurrent_workflow()) == []

    def test_extra_spaces_inside_an_expression_are_normalized(self):
        wf = concurrent_workflow(["backend-lint"])
        conc = wf["jobs"]["backend-lint"]["concurrency"]
        conc["group"] = conc["group"].replace(
            "${{ github.ref ==", "${{   github.ref =="
        )
        assert concurrency_problems(wf) == []

    def test_job_without_a_block_is_reported(self):
        wf = concurrent_workflow()
        wf["jobs"]["new-scan"] = {}
        problems = concurrency_problems(wf)
        assert len(problems) == 1
        assert "`new-scan` has no `concurrency:` block" in problems[0]

    def test_group_naming_another_job_is_reported(self):
        # Two jobs in one group would cancel each other on every push.
        wf = concurrent_workflow()
        wf["jobs"]["frontend-e2e-safari"]["concurrency"] = job_concurrency(
            "backend-lint"
        )
        problems = concurrency_problems(wf)
        assert len(problems) == 1
        assert "frontend-e2e-safari" in problems[0]

    def test_group_without_the_matrix_index_is_reported(self):
        # The three Safari shards would cancel one another.
        wf = concurrent_workflow(["frontend-e2e-safari"])
        conc = wf["jobs"]["frontend-e2e-safari"]["concurrency"]
        conc["group"] = conc["group"].replace("-${{ strategy.job-index }}", "")
        assert len(concurrency_problems(wf)) == 1

    def test_group_keyed_on_the_commit_is_reported(self):
        # A per-commit group is what let every main merge start a full run of
        # its own: about 240 queued jobs from eleven merges on 2026-11-19.
        wf = concurrent_workflow(["backend-lint"])
        wf["jobs"]["backend-lint"]["concurrency"]["group"] += "-${{ github.sha }}"
        assert len(concurrency_problems(wf)) == 1

    def test_cancelling_main_jobs_is_reported(self):
        wf = concurrent_workflow(["backend-lint"])
        wf["jobs"]["backend-lint"]["concurrency"]["cancel-in-progress"] = True
        problems = concurrency_problems(wf)
        assert len(problems) == 1
        assert "cancel-in-progress" in problems[0]


class MainRunsOneAtATime(unittest.TestCase):
    def test_a_rerun_of_an_older_main_push_cannot_join_the_latest_push_group(self):
        wf = concurrent_workflow()
        for key in ("group", "cancel-in-progress"):
            with self.subTest(key=key):
                original = wf["concurrency"][key]
                wf["concurrency"][key] = original.replace(
                    " && github.run_attempt == '1'", ""
                )
                assert len(concurrency_problems(wf)) == 1
                wf["concurrency"][key] = original

    def test_full_main_runs_cannot_share_push_groups(self):
        wf = concurrent_workflow()
        wf["concurrency"][
            "group"
        ] = "${{ github.ref == 'refs/heads/main' && 'ci-main' || github.run_id }}"
        assert len(concurrency_problems(wf)) == 1

    def test_full_main_jobs_cannot_share_push_job_groups(self):
        wf = concurrent_workflow(["backend-lint"])
        wf["jobs"]["backend-lint"]["concurrency"][
            "group"
        ] = "${{ github.workflow }}-backend-lint-${{ strategy.job-index }}-${{ github.ref }}"
        assert len(concurrency_problems(wf)) == 1

    def test_missing_workflow_block_is_reported(self):
        wf = concurrent_workflow()
        del wf["concurrency"]
        problems = concurrency_problems(wf)
        assert len(problems) == 1
        assert "no top-level" in problems[0]

    def test_a_group_pull_requests_share_is_reported(self):
        # The arrangement that held #4375's new run behind its old run's gate.
        wf = concurrent_workflow()
        wf["concurrency"]["group"] = "ci-${{ github.ref }}"
        problems = concurrency_problems(wf)
        assert len(problems) == 1
        assert "`ci-success` included" in problems[0]

    def test_cancellation_must_target_only_main_pushes(self):
        for value in (True, False, "${{ github.ref == 'refs/heads/main' }}"):
            with self.subTest(value=value):
                wf = concurrent_workflow()
                wf["concurrency"]["cancel-in-progress"] = value
                problems = concurrency_problems(wf)
                assert len(problems) == 1
                assert "Only superseded main pushes" in problems[0]

    def test_an_omitted_cancel_in_progress_is_reported(self):
        wf = concurrent_workflow()
        del wf["concurrency"]["cancel-in-progress"]
        assert len(concurrency_problems(wf)) == 1


def gated(flag="backend", needs="changes"):
    job = {"if": f"needs.changes.outputs.{flag} == 'true'"}
    if needs is not None:
        job["needs"] = needs
    return job


class JobsSkipOnlyByArea(unittest.TestCase):
    def jobs(self, **extra):
        jobs = {"changes": {}, "backend-lint": {}, "ci-success": {"if": "always()"}}
        jobs.update({name.replace("_", "-"): job for name, job in extra.items()})
        return jobs

    def test_ungated_and_correctly_gated_jobs_have_no_problems(self):
        jobs = self.jobs(a=gated("backend"), b=gated("frontend", needs=["changes"]))
        assert area_problems(jobs) == []

    def test_missing_changes_job_is_reported(self):
        jobs = self.jobs()
        del jobs["changes"]
        problems = area_problems(jobs)
        assert len(problems) == 1
        assert "`changes` is missing" in problems[0]

    def test_conditional_changes_job_is_reported(self):
        jobs = self.jobs()
        jobs["changes"]["if"] = "github.event_name == 'pull_request'"
        problems = area_problems(jobs)
        assert len(problems) == 1
        assert "unconditional" in problems[0]

    def test_an_area_nothing_writes_is_reported(self):
        # The output would be empty, so the job would never run and the gate
        # would fail every run. Caught here, by name, instead.
        problems = area_problems(self.jobs(a=gated("database")))
        assert len(problems) == 1
        assert "`a`'s `if:`" in problems[0]

    def test_any_other_condition_is_reported(self):
        for condition in (
            "github.event_name == 'push'",
            "needs.changes.outputs.backend != 'false'",
            "needs.changes.outputs.backend == 'true' || always()",
            "!cancelled()",
        ):
            with self.subTest(condition=condition):
                jobs = self.jobs(a={"if": condition, "needs": "changes"})
                assert len(area_problems(jobs)) == 1

    def test_gated_job_that_does_not_need_changes_is_reported(self):
        problems = area_problems(self.jobs(a=gated("backend", needs=None)))
        assert len(problems) == 1
        assert "without `needs: changes`" in problems[0]

    def test_the_gate_itself_is_not_held_to_the_area_form(self):
        assert area_problems(self.jobs()) == []


class DraftsAreHeld(unittest.TestCase):
    def workflow(self, types, outputs):
        # PyYAML reads the bare key `on` as True.
        return {
            True: {"pull_request": {"branches": ["main"], **types}},
            "jobs": {"changes": {"outputs": outputs}},
        }

    TYPES = {"types": ["opened", "synchronize", "reopened", "ready_for_review"]}
    OUTPUTS = {"draft": "${{ steps.areas.outputs.draft }}"}

    def test_a_wired_workflow_has_no_problems(self):
        assert draft_problems(self.workflow(self.TYPES, self.OUTPUTS)) == []

    def test_an_event_that_never_fires_is_reported(self):
        # GitHub's default types leave ready_for_review out, so a pull request
        # marked ready would keep its draft run's red check for good.
        for types in ({}, {"types": ["opened", "synchronize", "reopened"]}):
            with self.subTest(types=types):
                problems = draft_problems(self.workflow(types, self.OUTPUTS))
                assert len(problems) == 1
                assert "ready_for_review" in problems[0]

    def test_listing_types_must_keep_the_default_ones(self):
        types = {"types": ["ready_for_review"]}
        problems = draft_problems(self.workflow(types, self.OUTPUTS))
        assert "synchronize" in problems[0]

    def test_a_draft_flag_that_is_not_passed_on_is_reported(self):
        problems = draft_problems(self.workflow(self.TYPES, {}))
        assert len(problems) == 1
        assert "draft" in problems[0]


if __name__ == "__main__":
    unittest.main()
