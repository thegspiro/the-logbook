"""The workflow that publishes ``wiki/`` to the GitHub Wiki.

Nothing runs this workflow before it reaches ``main``: it does not fire on a
pull request, on purpose, since the wiki is public and a branch is unreviewed.
So what a mistake in it costs is only seen afterwards, as a wiki that quietly
stopped following ``main``, or as one publishing something it should not. The
file and the script it runs are read here instead.
"""

import posixpath
import re
from pathlib import Path

import pytest
import yaml

pytestmark = pytest.mark.unit

REPO_ROOT = Path(__file__).resolve().parents[2]
WORKFLOW = REPO_ROOT / ".github" / "workflows" / "wiki-publish.yml"
SCRIPT = REPO_ROOT / "wiki" / "setup-wiki.sh"


def _workflow() -> dict:
    return yaml.safe_load(WORKFLOW.read_text())


def _triggers() -> dict:
    # YAML 1.1 reads the bare key ``on`` as the boolean True.
    return _workflow()[True]


def _job() -> dict:
    return _workflow()["jobs"]["publish"]


def _checkouts() -> list[dict]:
    return [
        step
        for step in _job()["steps"]
        if step.get("uses", "").startswith("actions/checkout@")
    ]


def _script_value(name: str) -> str:
    match = re.search(rf'^{name}="([^"]+)"$', SCRIPT.read_text(), flags=re.MULTILINE)
    assert match, f"{name} is no longer set in setup-wiki.sh"
    return match.group(1)


def test_only_main_is_published():
    triggers = _triggers()

    assert set(triggers) == {"push", "workflow_dispatch"}
    assert triggers["push"]["branches"] == ["main"]
    # workflow_dispatch can be started from any branch, so the job itself
    # refuses anything but main, and a fork's copy of this file does nothing.
    condition = _job()["if"]
    assert "github.ref == 'refs/heads/main'" in condition
    assert "github.repository == 'thegspiro/the-logbook'" in condition


def test_every_source_the_script_publishes_starts_a_run():
    paths = _triggers()["push"]["paths"]

    assert "wiki/**" in paths
    # The script builds two wiki pages from files outside wiki/. A change to
    # either must publish too, or those pages fall behind again.
    for name in ("TROUBLESHOOTING_SRC", "ERROR_CODES_SRC"):
        source = posixpath.normpath(posixpath.join("wiki", _script_value(name)))
        assert source in paths


def test_the_token_can_write_only_in_the_publishing_job():
    assert _workflow()["permissions"] == {"contents": "read"}
    assert _job()["permissions"] == {"contents": "write"}


def test_publishes_are_queued_not_cancelled():
    concurrency = _workflow()["concurrency"]

    assert concurrency["group"] == "wiki-publish"
    assert concurrency["cancel-in-progress"] is False


def test_the_wiki_is_checked_out_where_the_script_looks_for_it():
    main_checkout, wiki_checkout = _checkouts()

    assert "repository" not in main_checkout["with"]
    assert wiki_checkout["with"]["repository"] == "${{ github.repository }}.wiki"
    assert wiki_checkout["with"]["ref"] == "master"

    wiki_dir = posixpath.join(main_checkout["with"]["path"], "wiki")
    expected = posixpath.normpath(posixpath.join(wiki_dir, _script_value("WIKI_DIR")))
    assert wiki_checkout["with"]["path"] == expected


def test_only_the_wiki_checkout_keeps_a_token():
    main_checkout, wiki_checkout = _checkouts()

    assert main_checkout["with"]["persist-credentials"] is False
    # The script pulls and pushes the wiki clone with the token this leaves.
    assert wiki_checkout["with"].get("persist-credentials", True) is True


def test_the_job_runs_the_one_publish_script():
    main_checkout, _ = _checkouts()
    publish = _job()["steps"][-1]

    assert publish["run"].rstrip().endswith("bash ./setup-wiki.sh")
    assert publish["working-directory"] == posixpath.join(
        main_checkout["with"]["path"], "wiki"
    )


def test_a_rerun_of_an_old_run_cannot_roll_the_wiki_back():
    main_checkout, _ = _checkouts()
    publish = _job()["steps"][-1]

    # Without a ref, a re-run checks out the commit that first started it and
    # publishes that over whatever newer pages the wiki has since been given.
    assert main_checkout["with"]["ref"] == "main"
    # The wiki commit names what was checked out; github.sha is the event's
    # commit, which on a re-run is not what was published.
    assert "git rev-parse HEAD" in publish["run"]
    assert "github.sha" not in WORKFLOW.read_text()


def test_the_script_can_update_a_clone_that_has_no_upstream():
    script = SCRIPT.read_text()

    assert "git pull origin master" in script
    # A bare pull needs an upstream, which the workflow's clone need not have.
    assert not re.search(r"^\s*git pull\s*$", script, flags=re.MULTILINE)
    assert "git push origin master" in script
    assert "${WIKI_COMMIT_MESSAGE:-" in script
