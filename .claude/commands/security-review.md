---
description: Run one iteration of the application-wide security review rotation
allowed-tools: Read, Write, Edit, Grep, Glob, Bash, TaskCreate, TaskUpdate
---

Run **exactly one** iteration of the feature-by-feature security review, then
stop. This command is the unit of work for `/loop 30m /security-review`.

An iteration is **either** tending the open pull request **or** reviewing the
next feature — never both. A feature is not started while a security-review PR
is still open, so the rotation cannot outrun its own review queue.

## Step 0 — Is there an open security-review PR?

**Ask GitHub, not the tracker.** List open PRs whose head branch starts with
`claude/security-review-`; that set is the answer. `PROGRESS.md`'s **Open PR**
row is narrative written for a human reader and is routinely a step behind,
because the iteration that updates it commits that update to its own feature
branch — so `main` does not carry it until that PR merges. Read the row for
context, never as the state.

This is what makes the ride-along in Step 8 safe. Trusting the row instead is
what used to force a docs-only PR to be opened and merged immediately, just to
make the rotation's state visible on `main`.

More than one open → the rotation forked. Tend the oldest and close the rest as
duplicates with a comment saying which PR supersedes them.

- **A PR is open and not yet merged** → this iteration is a _tend_ iteration:
  1. Fetch its state, CI result on the **current head SHA**, and unresolved
     review threads.
  2. Merge conflict → merge the base branch in and resolve it. Never rebase or
     force-push. Regenerate lockfiles and generated files with the repo's own
     tooling.
  3. CI red → root-cause it and push a fix. Never skip, disable, or quarantine
     a test; never push an empty commit to kick CI. If it is red on the base
     branch too, say so once and stop pushing for it.
  4. Review comments → implement small, local asks and push; resolve the
     threads you addressed. Reply with a proposal instead of pushing for
     anything architectural, then leave it to the owner.
  5. Only once CI is green on the current head, `mergeable_state` is `clean`,
     and no review thread opened by a bot or a person is left unresolved
     (including ones this same iteration just addressed) — arm GitHub's
     native auto-merge rather than merging directly:

     ```bash
     gh api repos/thegspiro/the-logbook/pulls/<n>/ccr/auto_merge -X PUT -f merge_method=squash
     ```

     A direct `pulls/<n>/merge` call is a destructive action the auto-mode
     permission classifier denies unconditionally, every time, from any
     session — arming auto-merge is a different, non-destructive call GitHub
     itself acts on later, and it is not subject to that denial. **Arm it
     only here, after threads are clear** — never right after opening the PR
     in Step 8, because this repo's branch ruleset requires only `Migration
Chain` and `CI Success`, not review approval or conversation
     resolution, so an auto-merge armed before a reviewer's (bot or human)
     comment has been read would let GitHub merge past it the moment CI
     finishes (Devin review, PR #5125, both real).

     Re-fetch the PR a few seconds after arming it. If `auto_merge` comes
     back set (or the PR is already `merged`), you're done — proceed to
     step 6. If it comes back unset and the PR is still open, GitHub treated
     it as nothing left to wait for rather than scheduling a merge (the
     documented behavior for this edge case could not be confirmed from
     here — this session's network does not reach `docs.github.com` — so
     verify by re-fetching rather than assuming either way). Don't retry the
     call in a loop: say once, in the **Open PR** row and to the user, that
     the PR is fully green and needs a maintainer's direct merge, then end
     the turn.

  6. Update the **Open PR** row with what changed, and end the turn. Do **not**
     start the next feature.
- **The PR merged since the last iteration** → edit the log, clear the **Open
  PR** row and mark the feature ✅ in your working tree, then continue to Step 1
  **without committing**. Those edits ride along in the next feature's commit
  at Step 8. Never give the record its own branch, its own commit or its own
  PR.
- **No PR open** → continue to Step 1.

**A docs-only PR is not a recordable event.** If the PR that merged touched
only `PROGRESS.md` or a findings file, there is nothing to record: clear the
row and move on. Recording a recording is what produced the #2630 → #2632 →
#2634 chain, where each bookkeeping PR became the event the next iteration felt
obliged to record. That chain ended in a `PROGRESS.md` merge conflict rather
than at a stopping rule, because two bookkeeping PRs write the same file at the
same offset — the collision CLAUDE.md's changelog freeze exists to avoid.

## Step 1 — Pick the feature

Take the first feature marked ⬜ in `docs/security-review/PROGRESS.md`, or the
one named in `$ARGUMENTS`. Mark it 🔄. If every feature is ✅, say the rotation
is complete, reset all rows to ⬜ for a fresh pass, and stop.

A rotation that completes with a Step 0 record still uncommitted leaves it in
the working tree — it rides along in the first feature PR of the next pass,
together with the reset. Do not open a PR to carry it alone; an unrecorded
merge costs nothing, because Step 0 reads the truth from GitHub anyway.

## Step 2 — Load prior art before reading any code

Read, in this order, and do **not** re-derive what they already settled:

- `docs/security-review/CHECKLIST.md` — the seven dimensions.
- `docs/security-review/SEC-00-cross-cutting-baseline.md` — the whole-app sweeps
  and which invariants already have a guard test.
- `docs/module-audit/<module>.md` and `docs/app-review/<feature>.md` if they
  exist — start from their **open** findings.

Re-verify findings those left open. Do not re-report ones they fixed.

## Step 3 — Review

Work the feature against all seven checklist dimensions. Read the real code —
endpoints, service, models, schemas, migrations, frontend module. **Enumerate**
the endpoints and check each one's auth dependency and permission string rather
than spot-checking. **A repeat pass re-enumerates too**: walk every route
decorator by AST and compare the count with the previous pass's, rather than
reviewing only the files the diff lists. A diff table shows which files changed,
not that one of them gained a route — `GET /my-sign-offs` (MP-32) sat inside a
reviewed window for exactly that reason, and was found only by a session that
re-listed the routes. Read a large service in sections; a truncated read reported
as "clean" is worse than an honest partial-scope note.

## Step 4 — Fix what is safe, flag what is not

Apply only clearly-correct, low-risk, verifiable changes. Anything that changes
behavior, needs a migration, or needs a product decision gets **flagged**, not
implemented. Never suppress an error to make a check pass — no `# noqa`, no
`@ts-ignore`, no cast to `any`, no deleted test.

When a fix closes a whole class, add a guard test that fails on reintroduction
(see `backend/tests/test_like_escaping.py` for the shape) so the next iteration
inherits the invariant instead of re-checking it by hand.

## Step 5 — Write the findings file

`docs/security-review/<feature>.md`, following `_TEMPLATE.md`. Every finding
gets an id, a severity, a `file.py:line`, a concrete failure scenario, and a
disposition (FIXED / OPEN / FLAGGED).

## Step 6 — Completion gate

```bash
cd backend  && flake8 app/ tests/ alembic/
cd backend  && black --check app/ tests/ alembic/
cd backend  && isort --check-only app/ tests/ alembic/
cd backend  && python3 scripts/validate_migrations.py --strict
cd backend  && python3 -m pytest tests/ -q -k "<what you touched>"
cd frontend && npm run typecheck
cd frontend && npm run lint
```

Run **all three** linters, and against `alembic/` as well as `app/` and
`tests/` — that is the path CI takes. **`isort` is the one that bites**, because
it is not installed in a fresh sandbox and `flake8` and `black` both pass
without it: SEC-00 shipped a green local gate and CI failed on a single
misordered import. If a linter is missing, `pip install` it at CI's pinned
version (see `.github/workflows/ci.yml` → Backend Lint) rather than noting it as
unavailable — an import inserted programmatically is exactly the change `isort`
exists to catch.

Record each result in the findings file. Fix every failure, including
pre-existing ones, per CLAUDE.md. If a tool genuinely cannot be installed, say
so explicitly — never report a gate you did not run.

## Step 7 — Update the docs

- Mark the feature ✅ (pending PR merge) in `PROGRESS.md` and append a log entry.
- Mirror owner-decision items into `docs/KNOWN_LIMITATIONS.md`.
- Do **not** write to `CHANGELOG.md` — it is closed to new entries. The
  user-visible narrative belongs in the findings file and `PROGRESS.md`.
- If a finding contradicts `CLAUDE.md` or a module doc, correct it there too.

## Step 8 — Branch, commit, PR

Each iteration gets its **own** branch — never reuse a branch whose PR has
merged (CLAUDE.md Pitfall #24):

```bash
git checkout -b claude/security-review-<feature>
git add -A
git commit -m "security(<feature>): <n> fixes, <m> flagged"
git push -u origin claude/security-review-<feature>
```

`checkout -b` carries the uncommitted working-tree edits from Step 0 onto the
new branch and `add -A` commits them alongside this feature's own changes, which
is exactly the intent — **this** is where the previous PR's merge gets recorded.
Do not stash, discard or separately commit them, and say so in the PR body so a
reviewer knows why the diff touches a feature the PR title does not name.

Retry a failed push up to 4 times with backoff (2s, 4s, 8s, 16s). Open a PR
whose body lists every finding with severity and disposition, then subscribe to
its activity so CI and review events wake the loop. Record the PR number and
branch in the **Open PR** row of `PROGRESS.md`, and push that as a second commit
on this same branch — never as a PR of its own.

**Do not arm auto-merge here.** Opening the PR is not the point to let GitHub
merge it unattended — the repo's branch ruleset requires only `Migration
Chain` and `CI Success`, nothing about review approval or conversation
resolution, so an auto-merge armed now could let a real reviewer comment
(bot or human) get overtaken by a merge the moment CI finishes, before any
iteration reads it. Auto-merge is armed in Step 0, bullet 5 of the tend
path, once review threads have actually been checked — never sooner.

## Step 9 — Report

A short summary to the user: feature, fixes applied, findings flagged by
severity, gate status, PR link, next feature. Then end the turn.

## Rules

- One feature per run, or one tend pass. Finish it completely.
- Never start a new feature while a security-review PR is open.
- **Never open a PR that changes only `PROGRESS.md`.** Tracker updates ride
  along with the review that caused them. This binds every iteration, including
  a watchdog session picking the rotation up from outside the loop — PRs #2632,
  #2633 and #2634 were all watchdog-authored, so the rule lives here rather than
  in the loop's own steps. A watchdog that finds nothing worth reviewing ends
  its turn with no PR at all; leaving the tracker a step behind is the intended
  state, not a problem to fix, because Step 0 reads GitHub.
- Prefer flagging over guessing. A wrong "fix" in a payments or permissions path
  is worse than an accurate finding.
- Findings must be verifiable: cite `file.py:line` and a reproducible scenario.
- A claim in "Verified good" must name the mechanism that makes it true.
