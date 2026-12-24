#!/usr/bin/env python3
"""Decide which of CI's expensive job groups a change can affect.

The `changes` job in .github/workflows/ci.yml runs this first and every
area-gated job reads its outputs. Before it existed a pull request that
touched only prose started all 22 jobs and used about 340 runner-minutes, and
on a personal account's shared runner pool that queue, not any test, was what
left pull requests waiting for hours in November 2026.

WHAT MAY BE SKIPPED, AND WHAT MAY NOT
-------------------------------------
Only the suites that cannot see the other side of the repository are gated:

  backend     mypy and the security scan
  backend_db  the database-backed integration and contract suites
  frontend    lint, production build and PWA smoke test
  browser     the Chromium and WebKit E2E suites
  docker      the image build, which packages both

The lint jobs, the migration chain, the docs link check, the backend unit
suite and the Vitest suite run on every change and are deliberately not
gated. They read across the tree: backend unit tests parse frontend sources
to hold the two in agreement, Vitest reads backend/, wiki/ and root Markdown,
and both read prose files. A path rule that tried to say which change can
break which of those tests would be wrong the day somebody added another.

FAILING OPEN
------------
For pull requests, every doubt resolves to "run everything": a checkout that
is not the merge commit GitHub builds for one, a git failure, an empty diff,
and any path this file does not recognize.

On pushes to main, keep the static checks, unit suites and PWA smoke test.
Scheduled and manual runs test the heavier suites and both database engines,
as do merge queue runs. Pull requests test MySQL 8.0.

DRAFTS
------
A draft pull request runs none of the gated suites, whatever it changes.
Marking it ready starts a run that does. Until then the gate fails the draft
(scripts/ci_gate_verdict.py), so a light run can never be what merges it.

Usage:  python3 scripts/ci_changed_areas.py --event pull_request
Writes key=value lines to $GITHUB_OUTPUT when set, and always to stdout.
"""

import argparse
import json
import os
import subprocess
import sys

AREAS = ("backend", "frontend", "docker")
FLAGS = (*AREAS, "backend_db", "browser")

# The Docker Official Images, pulled from Google's public mirror of Docker Hub
# and not from Docker Hub. The hosted runners pull without a login and share
# their addresses, and on 2026-12-16 Docker Hub refused them for hours ("too
# many failed login attempts for username or IP address"): a service container
# is pulled before a job's first step, so the integration and contract jobs
# failed with no test started. Docker's own mirror on Amazon ECR Public took
# over and began refusing them too from 2026-12-23 ("toomanyrequests: Data
# limit exceeded", a monthly allowance per address). Same images, same tags.
OFFICIAL_IMAGES = "mirror.gcr.io/library/"

MYSQL = {
    "name": "MySQL 8.0",
    "image": OFFICIAL_IMAGES + "mysql:8.0",
    "slug": "mysql-8-0",
}
MARIADB = {
    "name": "MariaDB 10.11",
    "image": OFFICIAL_IMAGES + "mariadb:10.11",
    "slug": "mariadb-10-11",
}

FRONTEND_ROOT_FILES = {"package.json", "package-lock.json"}

# Paths no gated job reads. Root-level Markdown is matched separately, since a
# .md file inside backend/ or frontend/ belongs to that area.
PROSE_PREFIXES = ("docs/", "wiki/", ".claude/")
PROSE_ROOT_FILES = {"LICENSE"}

# The documentation site's build, hook and container files. No job in ci.yml
# reads them; .github/workflows/docs-site.yml builds the site strictly, runs
# its tests and builds its image whenever they change.
DOCS_SITE_PREFIX = "docs-site/"

# The AWS CDK app. No gated job reads it; the ungated `aws-cdk` job in ci.yml
# type-checks, tests and synthesizes it on every run.
AWS_CDK_PREFIX = "infrastructure/aws/"


def area_of(path):
    """Return "backend", "frontend", "prose", "docs-site", "aws-cdk", or None
    for an unknown path."""
    if path.startswith("backend/"):
        return "backend"
    if path.startswith("frontend/") or path in FRONTEND_ROOT_FILES:
        return "frontend"
    if path.startswith(PROSE_PREFIXES) or path in PROSE_ROOT_FILES:
        return "prose"
    if path.startswith(DOCS_SITE_PREFIX):
        return "docs-site"
    if path.startswith(AWS_CDK_PREFIX):
        return "aws-cdk"
    if "/" not in path and path.endswith(".md"):
        return "prose"
    return None


def classify(paths):
    """Map changed paths to the gated job groups that must run."""
    areas = {area_of(path) for path in paths}
    if not paths or None in areas:
        return dict.fromkeys(AREAS, True)
    backend = "backend" in areas
    frontend = "frontend" in areas
    return {
        "backend": backend,
        "frontend": frontend,
        "docker": backend or frontend,
    }


def changed_paths(run=subprocess.run):
    """Paths a pull request changes, or None when that cannot be established.

    actions/checkout gives a pull_request run the merge commit of the branch
    into its base, whose first parent is the base. The diff against that
    parent is therefore what merging would change, without fetching the
    branch's history.
    """
    try:
        parents = run(
            ["git", "rev-list", "--parents", "-n", "1", "HEAD"],
            capture_output=True,
            text=True,
            check=True,
        ).stdout.split()
        if len(parents) != 3:
            return None
        # --no-renames lists a moved file under both names, so a file moved
        # out of an area still counts as a change to it.
        diff = run(
            ["git", "diff", "--name-only", "--no-renames", "-z", "HEAD^1", "HEAD"],
            capture_output=True,
            text=True,
            check=True,
        ).stdout
    except (OSError, subprocess.CalledProcessError):
        return None
    return [path for path in diff.split("\0") if path]


def decide(event, paths, ref="", draft=False):
    """Return (outputs, reason) for an event and its changed paths."""
    draft = draft and event == "pull_request"
    if event == "push" and ref == "refs/heads/main":
        areas = {"backend": True, "frontend": True, "docker": False}
        heavy, engines = False, [MYSQL, MARIADB]
        reason = "main push: defer database, browser and Docker suites to full CI"
    elif event != "pull_request":
        areas, heavy, engines = dict.fromkeys(AREAS, True), True, [MYSQL, MARIADB]
        reason = f"event is {event!r}: run everything, on both engines"
    elif draft:
        areas, heavy, engines = dict.fromkeys(AREAS, False), False, [MYSQL]
        reason = "draft pull request: defer the gated suites until it is ready"
    else:
        areas, heavy, engines = classify(paths or []), True, [MYSQL]
        unknown = sorted(path for path in paths or [] if area_of(path) is None)
        if paths is None:
            reason = "could not establish the changed paths: run everything"
        elif not paths:
            reason = "the diff is empty: run everything"
        elif unknown:
            reason = f"unclassified path {unknown[0]!r}: run everything"
        else:
            reason = f"classified {len(paths)} changed path(s)"
    flags = {
        **areas,
        "backend_db": heavy and areas["backend"],
        "browser": heavy and areas["frontend"],
    }
    outputs = {flag: "true" if value else "false" for flag, value in flags.items()}
    outputs["draft"] = "true" if draft else "false"
    outputs["db_matrix"] = json.dumps(engines, separators=(",", ":"))
    return outputs, reason


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--event", required=True, help="The triggering event, github.event_name."
    )
    parser.add_argument("--ref", default="", help="The triggering ref, github.ref.")
    parser.add_argument(
        "--draft",
        default="",
        help='"true" for a draft, github.event.pull_request.draft.',
    )
    args = parser.parse_args()

    paths = changed_paths() if args.event == "pull_request" else None
    outputs, reason = decide(args.event, paths, args.ref, args.draft == "true")

    print(reason)
    lines = [f"{key}={value}" for key, value in outputs.items()]
    print("\n".join(lines))
    target = os.environ.get("GITHUB_OUTPUT")
    if target:
        with open(target, "a", encoding="utf-8") as handle:
            handle.write("\n".join(lines) + "\n")
    return 0


if __name__ == "__main__":
    sys.exit(main())
