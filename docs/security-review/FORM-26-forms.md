# Security Review — Forms

**Prefix:** `FORM` · **Iteration:** 26 · **Reviewed:** 2026-08-27 (pass 1), 2026-08-31 (pass 2), 2026-09-06 (pass 3), 2026-09-13 (pass 4), 2026-10-03 (pass 5), 2026-10-07 (pass 6), 2026-10-17 (pass 7), 2026-10-20 (pass 8), 2026-10-24 (pass 9), 2026-10-27 (pass 10), 2026-10-30 (pass 11), 2026-11-03 (pass 12), 2026-11-11 (pass 13), 2026-11-21 (pass 14), 2026-11-25 (pass 15), 2026-11-30 (pass 16), 2026-12-04 (pass 17), 2026-12-07 (pass 18), 2026-12-15 (pass 19), 2027-01-02 (pass 20) · **PR:** [#1908](https://github.com/thegspiro/the-logbook/pull/1908) (pass 1), [#2085](https://github.com/thegspiro/the-logbook/pull/2085) (pass 2), [#4806](https://github.com/thegspiro/the-logbook/pull/4806) (pass 16), [#4904](https://github.com/thegspiro/the-logbook/pull/4904) (pass 17), [#5043](https://github.com/thegspiro/the-logbook/pull/5043) (pass 18), [#5313](https://github.com/thegspiro/the-logbook/pull/5313) (pass 19), [#5989](https://github.com/thegspiro/the-logbook/pull/5989) (pass 20)

---

## Pass 20 (2027-01-02) — a large, substantially new FORM2-4/FORM2-5 delta (file/signature uploads, typed-not-escaped storage, website embedding, a new submission-notification email) since pass 19; FORM2-3 (HIGH, long-open) closed by other work, 1 fixed, 0 new findings (watchdog pickup)

**Watchdog pickup:** the dedicated `/loop 30m /security-review` session
(`session_011T1ZyyLrD5HagusgK9uDw2`) was unreachable (`ListAgents`, "No
reachable agents"). PR #5966 (Feature 25, Messaging & notifications, pass 20) had been waiting roughly 33.6 hours on a maintainer's direct merge
(every prior watchdog tend's own auto-merge attempt refused by this
session's auto-mode permission classifier as "Undermining Oversight," per
`PROGRESS.md`'s Open PR log); it merged at 2027-01-02T03:36:22Z
(`merged_by.login: thegspiro`). A fresh `gh api -X GET
"repos/thegspiro/the-logbook/pulls?state=open&per_page=100"` confirmed the
rotation's review queue clear (2 PRs open, #5985/#5986, neither a
`claude/security-review-*` head). Row 26 (Forms) was confirmed the next
pending `⬜` row in `PROGRESS.md`'s rotation table.

**Scope:** loaded prior art before touching code — `CHECKLIST.md`,
`docs/module-audit/forms.md` (no open items), `docs/app-review/forms.md`,
and this file's passes 1-19, in particular the "Confirmed still open" list
each prior pass carried forward: FORM2-3 (HIGH), FORM2-36/37/38/39 (MED/LOW),
FORM-4 and BXC-1 (both LOW, defense-in-depth/correctness-only).

**Baseline:** pass 19's merge, `9e13ecc0e2` (PR #5313, confirmed by
`git log` on the merge-commit message; `git merge-base --is-ancestor` needed
the repo un-shallowed first — the session's clone was shallow and the check
initially reported "not an ancestor," which a `git fetch --unshallow`
resolved; not a history rewrite, a shallow-clone artifact). `git diff --stat
9e13ecc0e2..origin/main` restricted to this feature's declared scope (the
six backend files plus the frontend forms/embed/public-form surface) showed
a large, real delta: 36 files, +3097/-1212, across 31 non-merge/merge
commits dated 2026-12-16 → 2026-12-29.

**Source of the delta:** almost entirely owner-decided features already
built, tested and (per their own commit messages) already reviewed once as
part of "1.0 owner decisions" and "review findings" passes, not raw,
unreviewed work:

- **FORM2-4 (file/signature answers as Documents)** — a `FILE`/`SIGNATURE`
  field's answer is no longer kept inline; the bytes become a `Document` in
  a Forms Uploads folder and the stored answer is a `{document_id,
file_name, file_size, file_type}` link (`app/services/form_files.py`, new
  file, read in full). A new private route,
  `GET /{form_id}/submissions/{submission_id}/files/{field_id}`
  (`download_submission_file`), serves it.
- **FORM2-5 (answers stored as typed, not HTML-escaped)** — every answer,
  `submitter_name`/`submitter_email`, and the `event_requests` text copied
  from a submission are stored exactly as typed; every display/email/export
  path escapes for its own format instead (owner decision 2026-12-16), with
  a migration (`c91b7e3a5d20`) rewriting what was already stored.
- **Website embedding** — a form or button can be inserted into the public
  website's own page/post text; `GET /{slug}/embed-policy` now answers
  `frame-ancestors` for the department's own website only when the form is
  actually placed in a live (published, not draft/scheduled/off) page or
  post.
- **A new submission-notification email** (`email_new_submission`,
  FORM2-7) — the form's listed addresses are emailed when a submission
  comes in; the email states who submitted and when, never an answer.

### New surface reviewed

- **`download_submission_file`** (`endpoints/forms.py:880-939`) — gated on
  `forms.manage` (matching `list_submissions`/`get_submission`), resolves
  the submission through the existing org+form-scoped
  `get_submission_by_id`, reads the `document_id` only from that
  submission's **own** stored answer (`form_files.linked_answer` — the
  client supplies a `field_id`, never a `document_id`), and a file behind a
  question marked sensitive additionally needs `sensitive_answers.view` and
  is audit-logged (`form_sensitive_answers_viewed`, ids only — Pitfall
  #33). Serving itself (`module_documents.serve_document`, shared,
  pre-existing infra) independently re-checks
  `Document.organization_id == caller's org` before reading the file
  (`document_in_org`) even though this call passes `folder_rights=False` —
  so a guessed submission id that happens to belong to another org is
  refused by the submission lookup, and a guessed document id is refused a
  second time by the document lookup. **No finding** — org-scoped twice,
  sensitive-field gate correctly AND'd with the base permission, not OR'd.
- **`form_files.py`** (upload side) — every file is read into memory,
  size-capped before the base64 decode doubles it, magic-byte/MIME-checked
  and malware-scanned (`FileStorageService.prepare_upload`/`scan_prepared`,
  shared infra) **before** the submission's transaction starts or locks
  anything, so a slow scan cannot hold a row lock and a rejected file takes
  nothing with it. A client-sent dict is never stored as a file answer
  directly — `FileAnswer` is a `dict` subclass `_sanitize_submission_data`
  uses to tell "made here" from "a client sent this," so a submitted
  `{"document_id": "<someone else's id>"}` cannot be stored as a link to a
  document this submission never created (the FORM2-4 design's own
  defense against exactly that). **No finding.**
- **`get_embed_policy`** (`api/public/forms.py:168-221`) — re-validates the
  org's stored `embed_allowed_origins` through `valid_embed_origins`
  **again** at read time (not just at write time), so a value that reached
  the free-form settings JSON some other way cannot become part of the
  `frame-ancestors` header; the regex (`embed_origins.py`, unchanged this
  pass, already reviewed) admits only an exact `https://host[:port]`, no
  path, no wildcard, nothing that could end the header early or start a new
  directive. The department's own website's origin is never client input —
  `PublicSiteService.framing_origin` derives it from server-side settings
  and only after `_form_is_placed` confirms the form sits in a page that is
  currently on, or a post that is currently published (a draft, scheduled,
  or disabled placement does not count, matching the commit's own stated
  intent). `_form_is_placed`'s post search uses `like_pattern(...,
escape=LIKE_ESCAPE_CHAR)` (Pitfall #25). **No finding.**
- **The "stored as typed" migration** (`c91b7e3a5d20`) — read in full
  against Pitfall #35 and the `create_all`-tolerance rule: batched 500 rows
  at a time ordered by id (no unbounded table scan holding one long
  transaction), skips a table `_columns()` finds absent, decrypts only a
  value carrying the app's ciphertext prefix and re-encrypts only if the
  plaintext actually changed, and leaves a value whose transformed form
  would overflow its column's limit untouched rather than truncating it.
  `upgrade`/`downgrade` are inverses (`html.unescape`/`html.escape`) and
  idempotent against an already-converted row (re-running finds no change
  and skips the `UPDATE`). **No finding.**
- **Everywhere an answer, name or form title is escaped for display** —
  grepped `dangerouslySetInnerHTML` across the forms frontend (zero matches,
  unchanged from every prior pass — FORM-4 still holds by the same
  mechanism) and read every backend consumer of a now-unescaped value:
  `email_new_submission` explicitly never includes an answer in the email
  it sends (its own docstring states why — an answer may be PHI and the
  listed addresses need not belong to a member) and separately
  `html_lib.escape()`s `who`/`when`/`link`/`lead` before splicing them into
  the HTML body; `follow_up_form_service.display_answer` and
  `outreach_feedback_service.py`'s identical call return the answer inside
  a JSON `{"question", "answer"}` pair consumed by React, which escapes
  text content by default. No raw-HTML template (Jinja2 or otherwise) and
  no CSV/export path currently renders a form answer at all — grepped for
  `csv.writer`/`SafeCsvWriter` across every file referencing `submission`;
  none exists for this feature, so Pitfall #15 does not yet apply here.

### Re-verified this pass, directly against the current code (not by citation)

- **FORM2-3 (HIGH, long-open) — now CLOSED.** Every pass since the
  app-review found it has carried it forward as open: `_process_event_registration`
  used to write the `EventRSVP` row itself, skipping every rule
  `EventService.create_or_update_rsvp` applies (deadline, capacity,
  waitlist, phase gate). Reading the current function
  (`forms_service.py:4182-4267`) directly: a signed-in member's
  registration is now routed through `EventService(self.db).create_or_update_rsvp(...)`
  itself, with an `override_phase_gate` parameter plumbed from the
  reprocess endpoint for an officer's explicit override — the exact
  mechanism FORM2-3 said was being bypassed, and the function's own comment
  names FORM2-3 by id. Confirmed tested, not just claimed: a dedicated test
  class already exists and passes —
  `tests/test_forms_owner_decisions.py::TestARegistrationFormFollowsTheRsvpRules`
  — covering the waitlist, the no-answer refusal, and the phase-gate
  override. The anonymous/public-submission branch is unaffected (and was
  never the reproduction case): it only stores `mapped_data` for admin
  review, writing no RSVP at all. Updating
  `docs/KNOWN_LIMITATIONS.md` and `docs/app-review/forms.md` to mark
  FORM2-3 resolved, pointing here (not re-litigated at the app-review layer,
  which is not this rotation's file to edit beyond the pointer).
- **FORM2-36 (MED, open)** — `frontend/nginx.conf`'s CAPTCHA-provider CSP
  entries changed substantially this delta (+65/-5), but the diff is the
  embed-policy/`X-Embed-Frame-Ancestors` plumbing (new directives, not a
  rewrite of the existing CAPTCHA widget-origin entries) — re-read the
  current CAPTCHA `script-src`/`frame-src` lines directly: unchanged.
  Still **OPEN**.
- **FORM2-37 (MED, open)** — `_sanitize_submission_data`'s
  `validation_pattern` regex match still runs with no timeout. The one
  commit that touched adjacent ground this pass (`e390555ffa`, "Check a
  public form's answer format before it is sent") is an additive
  **frontend** pre-check only — its own commit message states "the
  server's check is unchanged," confirmed by reading `_sanitize_submission_data`
  directly: no timeout wrapper added. Still **OPEN**, unchanged.
- **FORM2-38 / FORM2-39 (LOW, open)** — `archive_form`'s
  `follow_up_form_id` pipeline-step check and `reprocess_submission_integrations`'s
  equipment-assignment return-item check: neither function's relevant
  branch falls inside this pass's diff range. Still **OPEN**, unchanged.
- **FORM-4 (LOW, defense-in-depth)** — re-grepped `dangerouslySetInnerHTML`:
  zero matches. The "stored as typed" delta (FORM2-5) makes this finding
  _more_ load-bearing than before, not less — the frontend's own escaping
  is now the only defense against a stored answer containing HTML, where
  previously storage-time escaping was a second layer. Still flagged,
  unchanged severity (React's default text-node escaping is still
  unconditional, not a behavior this delta touched).
- **BXC-1 (LOW, correctness-only)** — `FormField.condition_field_id`: no
  commit in this pass's diff range touches `models/forms.py`'s relevant
  region (confirmed by line range) or the branching-logic files. Still
  **OPEN**, unchanged.

### Route inventory (re-enumerated by AST, not diffed)

Wrote a fresh AST script (not reused from a prior pass) walking both
endpoint files' `@router.get/post/put/patch/delete` decorators: **23**
routes in `endpoints/forms.py` (up from 22 — the new
`download_submission_file`) + **3** in `api/public/forms.py` (unchanged) =
**26 total**. Every dependency re-checked by grep: `forms.view` ×3,
`forms.manage` ×18 (the new route included), bare `get_current_user` ×2
(`member_lookup`, `submit_form`); the three public routes unchanged in
dependency shape (none, rate-limited + the honeypot/CAPTCHA controls that
stand in for auth on this intentionally anonymous surface).

### Findings

#### FORM-13 — LOW — Three stray `html_lib.unescape()` calls survived the FORM2-5 "stored as typed" migration, each added or left _after_ storage-time escaping was already removed — ✅ FIXED

**What:** `email_new_submission`'s `who`/`form_name` locals and
`_process_event_registration`'s RSVP `notes` answer each ran their value
through `html_lib.unescape()` before using it. All three predate (two) or
postdate (one) FORM2-5's removal of storage-time HTML-escaping, but none of
the three was updated when that change landed: `submitter_name`,
`form.name`, and a form answer are none of them ever HTML-escaped at
storage. `html.unescape` is a no-op on ordinary text (no security exposure,
nothing made _more_ dangerous), but on a value that happens to contain a
literal HTML-entity-looking substring typed by a real person or organization
(`"AT&amp;T Fundraiser"`, a sign that was itself a copy-paste from an HTML
page) it silently rewrites it (`"AT&T Fundraiser"`) before it reaches the
notification email or the RSVP note — a correctness/data-integrity defect,
not an injection path, but a needless one now that the call serves no
purpose.
**Where:** `app/services/forms_service.py` — `email_new_submission`
(`who`, `form_name`) and `_process_event_registration` (the `notes`
answer).
**Fix:** removed all three stray `unescape()` calls; the values are used as
stored (already plain text). `html_lib` stays imported — `email_new_submission`
still uses `html_lib.escape()` to build the HTML email body, unaffected.
**Guard test:** `tests/test_forms_owner_decisions.py::TestNewSubmissionEmail::test_a_name_that_looks_like_an_entity_is_not_unescaped`
— a public submission with `submitter_name="AT&amp;T Fundraiser"` asserts
the literal text survives into the notification email's `text_body`
unchanged. Confirmed red against the pre-fix code (`AssertionError`, ran
with `git stash` isolating only `forms_service.py`) and green after.

### Confirmed still open — nothing needing a product decision

- **FORM-4** (defense-in-depth; see above — now the sole layer, not a
  second one, after FORM2-5)
- **BXC-1** (correctness-only; see above)
- **FORM2-36, FORM2-37, FORM2-38, FORM2-39** (see above; each re-verified,
  none regressed, none newly closed)

### Schema & migration notes

No new migration from this pass's own fix (service-layer only). The
delta's own migrations (`c91b7e3a5d20` reviewed above; `5c467f71e7e0`/
`af7ce2cdcae0` were already reviewed at pass 19) are unchanged by this
pass. Alembic head is `c3a86e19f4d2` (`position_changes_for_the_historian`,
unrelated to Forms), single head, confirmed by `validate_migrations.py
--strict`.

### Update the docs

- `docs/KNOWN_LIMITATIONS.md`'s FORM2-3 entry marked resolved, pointing
  here (Pass 20).
- `docs/app-review/forms.md`'s FORM2-3 row marked resolved, pointing here.
- No change to FORM2-36/37/38/39's standing disposition — nothing this pass
  found changes it.

### Completion gate (pass 20)

| Check                                                                                                                               | Result                                                            |
| ----------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| `flake8 app/ tests/ alembic/`                                                                                                       | ✅ 0 violations                                                   |
| `black --check app/ tests/ alembic/`                                                                                                | ✅ clean, 4616 files unchanged                                    |
| `isort --check-only app/ tests/ alembic/`                                                                                           | ✅ clean                                                          |
| `python3 scripts/validate_migrations.py --strict`                                                                                   | ✅ 1001 revisions, single head `c3a86e19f4d2`                     |
| `pytest tests/ -q -k "form or applicant_field or sensitive_field or embed or event_request or recruitment_pause or submission_key"` | ✅ 2575 passed, 1 pre-existing environment-only skip (`py_vapid`) |
| `cd frontend && npm run typecheck`                                                                                                  | ✅ 0 errors                                                       |
| `cd frontend && npm run lint`                                                                                                       | ✅ exit 0, 0 warnings                                             |
| `npx vitest run src/components/forms src/pages/FormsPage.test.tsx src/pages/PublicFormPage.test.tsx`                                | ✅ 28 files, 109 tests passed                                     |

---

## Pass 19 (2026-12-15) — a substantial EV2-64 idempotency delta (Events & requests app-review B17 pass 9's own decision) since pass 18, fully re-verified; 0 fixed, 0 new findings (watchdog pickup)

**Watchdog pickup:** the dedicated `/loop 30m /security-review` session
(`session_011T1ZyyLrD5HagusgK9uDw2`) was unreachable (`ListAgents`, "No
reachable agents"). A fresh `gh api repos/thegspiro/the-logbook/pulls?state=open&per_page=100`
found zero `claude/security-review-` heads, roughly 80 minutes after PR
#5298 (Feature 25, Messaging & notifications, pass 19) merged
(`merged_at` `2026-12-15T20:22:53Z`) with no new rotation PR opened in that
window — confirmed via `gh api repos/thegspiro/the-logbook/pulls/5298`
(`merged: true`). Row 26 (Forms) was confirmed the next pending `⬜` row in
`PROGRESS.md`'s rotation table on a freshly fetched `origin/main`.

**Scope:** loaded prior art before touching code — `CHECKLIST.md`,
`SEC-00-cross-cutting-baseline.md`, `docs/module-audit/forms.md` (no open
items), `docs/app-review/forms.md`, `docs/KNOWN_LIMITATIONS.md`'s EV2-64
entry (Events & requests app-review B17 pass 9, 2026-12-11 — the owner
decision this pass's delta implements), and this file's passes 1-18.

**Baseline:** pass 18's merge, `90946a57d` (PR #5043,
`claude/security-review-forms-p18`, confirmed by `git log --oneline` on the
merge-commit message, not assumed). `git merge-base --is-ancestor
90946a57d origin/main` confirms it is an ancestor. `git diff --stat
90946a57d..origin/main` restricted to this feature's six declared backend
scope files (`endpoints/forms.py`, `api/public/forms.py`,
`forms_service.py`, `models/forms.py`, `schemas/forms.py`,
`utils/embed_origins.py`) plus the frontend forms/embed/public-form surface
(`modules/forms/`, `components/forms/`, `pages/{FormsPage,PublicFormPage}.tsx`)
shows a real, substantial delta: `api/public/forms.py` (+13/-12),
`endpoints/forms.py` (+24), `models/forms.py` (+9), `schemas/forms.py`
(+5/-3), `forms_service.py` (+364/-69 net), and seven frontend files
(`FieldRenderer.tsx`, `FormBuilder.tsx`, `SubmissionViewer.tsx`,
`PublicFormPage.tsx`, plus three new test files). `utils/embed_origins.py`
is byte-identical to pass 18 (confirmed empty `git diff --stat`).

**Source of the delta:** a single owner-decided feature, EV2-64 (public
submission idempotency), landed directly to `main` across nine non-merge
commits 2026-12-12 → 2026-12-14 (`36799cf58`, `fd17c9d71`, `63b2f44767`,
`3072de5b1`, `339544740`, `60d0fa8d5`, `05923f996`, `cc7c871e1`,
`064f7beb1`) — several of them explicit self-corrections ("EV2-64 review")
landed the same week, read in full rather than trusted from the commit
messages, since a change touching submission storage, locking and an
equipment-assignment integration is exactly the shape that can narrow or
widen a security boundary quietly. **Owned by Feature 16 (Events &
requests)** per `docs/KNOWN_LIMITATIONS.md`'s EV2-64 write-up (the decision
and most of the mechanism live in `event_request_service.py`/
`models/event_request.py`, outside this feature's scope) — this pass reviews
only Forms' own files, which are a caller of the shared mechanism, matching
this file's pass-11/14 precedent for `follow_up_forms.py` and
`event_request_service.py`.

- **`models/forms.py` — `FormSubmission.submission_key`
  (`models/forms.py:357-363, 392-394`):** a nullable `String(64)` holding the
  key's SHA-256 digest, with `UniqueConstraint("form_id", "submission_key")`.
  Confirmed never the raw key: `app/utils/submission_keys.py`'s
  `hash_submission_key` is the only writer (grepped `submission_key=` across
  `forms_service.py`), and its own docstring explains why an unsalted SHA-256
  is enough here — the key is 16-64 random characters from the page, not a
  low-entropy value worth salting against precomputation. MySQL/MariaDB allow
  any number of NULLs in a unique index, so an authenticated in-app
  submission (which never sends a key) does not collide with another. **No
  finding.**
- **`schemas/forms.py` — `PublicFormSubmissionCreate.submission_key`
  (`schemas/forms.py:381-386`):** `Optional[str]` anchored to
  `SUBMISSION_KEY_PATTERN` (`schemas/base.py:140`,
  `r"^[A-Za-z0-9_-]{16,64}$"`) — no character outside a restricted,
  injection-inert alphabet can reach the column. Confirmed the authenticated
  submission schema (`FormSubmissionCreate`) carries no such field: the key is
  public-path-only, matching the migration's own scope (`form_submissions`
  and `event_requests`, both public-submission-adjacent tables).
- **`frontend/src/utils/submissionKey.ts` (new file, read in full):**
  `crypto.getRandomValues` over 16 bytes (32 hex chars, inside the
  server's 16-64 bound) — not `Math.random()`, and deliberately not
  `crypto.randomUUID()` either, per the file's own comment: the latter
  requires a secure context, and this app can be served over plain HTTP on a
  department's own network, where a silently-skipped key would turn the
  protection off with no visible symptom. Sound reasoning, and the right
  primitive for a value that only needs to be unguessable, not a UUID's
  layout.
- **`api/public/forms.py` — `submit_public_form` (`:218-327`):** read the
  full function against the diff, not just the two changed hunks. Two
  changes:
  - **The pause-closed check's `and not submission.hp_website` exclusion is
    removed (`:264-270`).** At pass 18 this exclusion was read as deliberate
    (so a honeypot-tripped submission always got the generic fake-success
    reply, never the pause-specific 409, so a bot cannot learn the
    department's pause state from which response it got). Traced this
    change's actual effect rather than assuming a regression from the
    removed exclusion: the honeypot branch (`:296-305`) now also builds its
    response from `form.name`/`success_message` instead of the hardcoded
    `"Form"`/`"Thank you for your submission!"` it used before. Net effect:
    a honeypot-tripped submission and a real one now receive **the
    identical response in every pause state** — both get the 409 when
    paused-closed, both get the same success body otherwise — closing the
    one state (paused-closed) where the two previously diverged and a probe
    comparing a honeypot-tripping request against a clean one could have
    told them apart. This is a tightening of the same dimension-6 property
    pass 18 praised, not a weakening of it. **No finding.**
  - **`submission_key=submission.submission_key` passed through
    (`:291`)** to `service.submit_public_form` — plumbing only, validated at
    the schema layer above.
- **`forms_service.py` — `submit_public_form`/`_create_public_submission`/
  `_answer_repeat`/`_submission_by_key`/`_lock_submission`
  (`:1851-2250` region, read in full, not sampled):** the idempotency shape
  matches CLAUDE.md Pitfall #36 exactly — a lookup for the common case, a
  unique constraint for two copies racing past it (caught via
  `IntegrityError` and re-resolved to the winner's row, not raised to the
  caller), and a **locking** re-lookup (`.with_for_update()`) before a
  rejection (daily-cap, one-response) is returned, which is Pitfall #27's
  rule applied to a read that must not trust a REPEATABLE-READ snapshot
  older than a racing commit. Verified each of the three paths independently
  rather than trusting the docstring:
  - the honeypot trap (`honeypot_caught`) is now sprung **after** the
    answers are validated but **before** the daily-cap reservation
    (`:2165-2168`), matching the existing "answer a caught submission
    exactly as a real one would be, at every prior check" invariant and
    additionally not spending a legitimate submitter's daily allowance on
    bot traffic;
  - `_has_integration_to_run` (`:1955-1972`) is read as a pure predicate
    over the form's own `integrations`/`integration_type` — no DB write, no
    client-supplied id, so it cannot be used to probe anything;
  - `_lock_submission` (`:2040-2051`) re-selects by `id` **and**
    `organization_id` under `.with_for_update()` with `populate_existing`,
    so a locked re-read cannot cross an org boundary and cannot return a
    stale in-memory copy;
  - `_submission_by_key` (`:2053-2075`) scopes the lookup to
    `organization_id` **and** `form_id` **and** the caller's own
    `submitted_by` (or `IS NULL` for anonymous) before matching the key —
    confirmed a key minted for one organization's form cannot be replayed
    against another organization's form of the same slug pattern, and an
    authenticated caller's key cannot answer for a different caller's
    submission.
- **`forms_service.py` — equipment-assignment integration
  (`:3587-3605`):** `assign_item_to_user(..., commit=False)` inside
  `self.db.begin_nested()` — `commit` is a pre-existing, keyword-only
  parameter on `InventoryService.assign_item_to_user`
  (`inventory_service.py:4182-4193`, default `True`, unrelated to this
  delta and unchanged by it), so every other call site
  (`inventory_service.py:6785,12149,13174`, `endpoints/inventory.py:2411`)
  is unaffected. The savepoint is what makes Pitfall #36 hold here: a repeat
  under the same submission key re-runs an integration still marked
  unprocessed, and without the savepoint a failed assignment write would
  roll back the **whole** transaction rather than just this one integration,
  losing the other integrations' already-recorded results. **Self-corrected
  within the delta, not left for this pass to find:** the commit immediately
  before this one (`cc7c871e1`) had added an "already assigned" check
  reading any active `ItemAssignment` for the member/item pair to make a
  repeat idempotent; `064f7beb1` removed it one commit later for two
  findings from the delta's own review — a temporary loan satisfied a
  permanent-assignment form, and the submit response (visible to the
  submitting member) let a member enumerate which colleague holds which
  item, a query otherwise gated behind `inventory.manage`. Read both commits
  in full to confirm the removal is complete (no residual branch references
  `ItemAssignment` in this method) and that the residual risk the removal
  commit's own message accepts (a repeat may show a refusal for an
  assignment the first run already made, rather than silently re-confirming
  success) is a correctness nit, not a security gap — the inventory service
  itself still refuses an item no longer available, so no repeat can assign
  an item twice. **No finding** (the delta's own self-correction verified
  sound; nothing left to flag).
- **`endpoints/forms.py` — `publish_form`/`archive_form` now call
  `log_audit_event` (`:413-426, 452-465`) after their respective service
  calls succeed:** ids only (`form_id`), matching every other audit call in
  this file (6 existing call sites, unchanged) and CLAUDE.md Pitfall #33.
  Closes a real audit-coverage gap this file had not previously flagged:
  publish/archive are `forms.manage`-gated state transitions with no
  tracked history before this. **No finding** (closes a gap; not
  itself a security boundary issue so not treated as a new numbered finding
  — the write path's permission and org-scoping were already correct and
  unchanged).
- **Frontend (`FieldRenderer.tsx`, `FormBuilder.tsx`, `SubmissionViewer.tsx`,
  `PublicFormPage.tsx`):** read every diff in full.
  `grep`-checked for `dangerouslySetInnerHTML`/`fetch(`/`axios.`/`window.`/
  `eval(`/`innerHTML` across all four changed files: zero matches.
  `FieldRenderer.tsx`/`FormBuilder.tsx` are a responsive-width fix (a
  `half`/`third` field now stacks full-width below the `sm:` breakpoint
  instead of staying half/third-width on a phone) — purely cosmetic.
  `SubmissionViewer.tsx` splits a delete/reprocess failure into its own
  `actionError` state rather than overloading the list's own `error` state
  (which previously replaced the entire submission list with the error
  banner on a single row's failed action) — a correctness/UX fix, same
  `formsService.deleteSubmission`/`reprocessSubmission` calls, same
  permission gate. `PublicFormPage.tsx` mints one key per distinct set of
  answers (`newSubmissionKey()` from the new util), reusing the key on a
  retry of the _same_ answers and minting a fresh one when the answers
  change after a failed attempt or on "Submit Another Response" — read the
  comparison logic (`JSON.stringify` of the sorted visible-answer entries)
  directly: it compares only the fields actually sent (filtered to
  `visibleFieldIds`, matching the existing conditional-visibility logic
  this file's pass-1/BXC-1 review already covers), so a field hidden by a
  condition cannot silently change the key. **No finding.**
- **New/changed test files** (`FieldRenderer.p9.test.tsx`,
  `SubmissionViewer.delete.test.tsx`, `SubmissionViewer.p9.test.tsx`):
  skimmed their full assertion lists — cover exactly the fixes above, not
  weakened or special-cased.

### Route inventory (re-enumerated by AST, not diffed)

Wrote a fresh AST script (not reused from a prior pass) walking both
endpoint files' `@router.get/post/put/patch/delete` decorators: **22**
routes in `endpoints/forms.py` + **3** in `api/public/forms.py` = **25
total**, unchanged from pass 18 (confirmed no `@router.` line added or
removed in either file's diff). Every dependency re-checked by grep, not
assumed: `forms.view` ×3, `forms.manage` ×17, bare `get_current_user` ×2
(`member_lookup`, `submit_form`); the three public routes unchanged in
dependency shape.

### Re-verified this pass, directly against the current code (not by citation)

- **FORM2-3 (HIGH, open, app-review-tracked)** — `_process_event_registration`
  is outside this pass's diff range (confirmed: no hunk falls inside its line
  range); still **OPEN**, unchanged.
- **FORM2-37 (MED, open)** — `_sanitize_submission_data`'s
  `validation_pattern` check is outside this pass's diff range; still
  **OPEN**, unchanged.
- **FORM2-36 (MED, open)** — re-checked `frontend/nginx.conf`: no new
  CAPTCHA-provider CSP entries in this pass's commit range. Still **OPEN**.
- **FORM2-38 / FORM2-39 (LOW, open)** — `archive_form` (now also audited,
  above) and `PATCH /{form_id}` still do not check `follow_up_form_id`
  against a pipeline step; `reprocess_submission_integrations`'s
  equipment-assignment path still re-assigns a returned item. Both **OPEN**,
  unchanged (the equipment-assignment change this pass touches is
  `_process_equipment_assignment`'s _idempotency_, not its return-item
  check — different code path, confirmed by line range).
- **FORM-4** — re-grepped `dangerouslySetInnerHTML`: zero matches, unchanged.
- **FORM-12** — closed at pass 18 (FORM2-40); not reopened by this delta.
- BXC-1, sensitive-field sealing/row-locking, LIKE escaping
  (`FormsService.search_members`), and the admin CSV export — none of this
  pass's commits touch any file these findings concern; nothing regressed.

No new route, no permission string changed, no by-id query added without an
org filter, no `LIKE` call added without `escape=LIKE_ESCAPE_CHAR`. New
migrations on this feature's adjacent scope: `5c467f71e7e0`
(`submission_key` columns/constraints) and `af7ce2cdcae0` (one event request
per form submission) — both read in full under `docs/rules/migrations.md`'s
"tolerates `create_all`-only tables" and Pitfall #35's "settles existing
rows" rules: every step is guarded by table/column/constraint existence
(`event_requests` is `create_all`-only), every added column is nullable with
no backfill needed (NULL does not collide in a unique index), and
`af7ce2cdcae0`'s one-time dedup (keep the earliest `EventRequest` per
`form_submission_id`, unlink the rest to NULL rather than deleting them) is
read in full and correctly ordered (materializes the duplicate-id set before
the `UPDATE ... JOIN` that uses it, avoiding MySQL error 1093). The Alembic
head moved to `dc537c0b4489` (store-tax-rate precision, unrelated to Forms).

### Update the docs

No change to `docs/KNOWN_LIMITATIONS.md`'s Forms entries — nothing this pass
found changes FORM2-3/36/37/38/39's standing disposition. The EV2-64 entry
itself belongs to Events & requests (Feature 16) and was not edited here;
this pass only confirms Forms' own call sites into the shared mechanism are
sound.

### Completion gate (pass 19)

| Check                                                                                                                               | Result                                                            |
| ----------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| `flake8` on `app/ tests/ alembic/`                                                                                                  | ✅ 0 violations                                                   |
| `black --check app/ tests/ alembic/`                                                                                                | ✅ clean, 3987 files unchanged                                    |
| `isort --check-only app/ tests/ alembic/`                                                                                           | ✅ clean                                                          |
| `python3 scripts/validate_migrations.py --strict`                                                                                   | ✅ 909 revisions, single head `dc537c0b4489`                      |
| `pytest tests/ -q -k "form or applicant_field or sensitive_field or embed or event_request or recruitment_pause or submission_key"` | ✅ 2194 passed, 1 pre-existing environment-only skip (`py_vapid`) |
| `cd frontend && npm run typecheck`                                                                                                  | ✅ 0 errors                                                       |
| `cd frontend && npm run lint`                                                                                                       | ✅ exit 0, 0 warnings                                             |
| `npx vitest run src/components/forms src/pages/FormsPage.*.test.tsx src/pages/PublicFormPage.*.test.tsx src/hooks/useRanks.test.ts` | ✅ 32 files, 123 tests passed                                     |

No backend or frontend source file needed a fix this pass — the EV2-64 delta
and its own self-corrections were already correct, and the new audit calls
and response-symmetry fix are improvements this pass verified rather than
introduced: this pass's own diff is documentation-only (this findings file,
`PROGRESS.md`). The scoped `pytest` run and both frontend checks were still
run in full, not skipped, because CI runs them regardless.

---

## Pass 18 (2026-12-07) — an app-review pass (B13 pass 8, 14 fixed) plus one unreviewed frontend commit, since pass 17; 0 new security findings, FORM-12 now closed by FORM2-40, FORM2-3/36/37/38/39 re-verified still open (watchdog pickup)

**Watchdog pickup:** this iteration's own Step 0 found zero open PRs with a
`claude/security-review-` head branch against `thegspiro/the-logbook` (`gh
api repos/thegspiro/the-logbook/pulls -f state=open -f per_page=100`). PR
#5031 (Feature 25, Messaging & notifications, pass 18) had already merged
into `main` as `2c47c5abd`. Row 26 (Forms) was confirmed the next pending
`⬜` row in `PROGRESS.md`'s rotation table on a freshly fetched `origin/main`
(head `2c47c5abd`). A branch `claude/security-review-forms` already exists on
the remote from an earlier, merged pass, so this pass uses
`claude/security-review-forms-p18` (Pitfall #24).

**Scope:** loaded prior art before touching code — `CHECKLIST.md`,
`SEC-00-cross-cutting-baseline.md`, `docs/module-audit/forms.md` (no open
items), `docs/app-review/forms.md` (read in full, including the newly-added
**Pass 8** section — see below), and this file's passes 1-17.

**Baseline:** pass 17's merge, `9adaec9f5` (PR #4904). `git merge-base
--is-ancestor 9adaec9f5 HEAD` confirms it is an ancestor of this pass's head.
`git diff --stat 9adaec9f5..HEAD` restricted to this feature's six declared
backend scope files (`endpoints/forms.py`, `api/public/forms.py`,
`forms_service.py`, `models/forms.py`, `schemas/forms.py`,
`utils/embed_origins.py`) plus the frontend forms/embed/public-form surface
(`modules/forms/`, `components/forms/`, `pages/{FormsPage,PublicFormPage}.tsx`)
shows a real, substantial delta: `api/public/forms.py` (+35), `
endpoints/forms.py` (+3), `schemas/forms.py` (+11), `forms_service.py`
(+182/-9), and eight frontend files (`FieldEditor.tsx`, `FieldRenderer.tsx`,
`FormBuilder.tsx`, `SubmissionViewer.tsx`, `FormsPage.tsx`,
`PublicFormPage.tsx`, plus four new test files). `models/forms.py` and
`utils/embed_origins.py` are byte-identical to pass 17 (confirmed empty
`git diff --stat` for both).

**Source of the delta:** two sources, both landed 2026-12-05/07 —

1. **`docs/app-review/forms.md` → Pass 8** (2026-12-05, 14 fixed, 0 new
   flags), merged via PR #4967 (`ccr-ab43fd77-app-review-p8-b13`). Read in
   full against `CHECKLIST.md`'s seven dimensions, since an app-review pass
   that changes by-id scoping and locking is exactly the kind of change this
   rotation exists to re-verify, not cite:
   - **FORM2-40 (LOW → closes the long-standing FORM-12) —
     `get_submission`/`reprocess_submission_integrations`/`delete_submission`
     now also filter on the URL's `form_id`
     (`forms_service.py:2008-2100`, `endpoints/forms.py:792,832,884`).**
     Read `get_submission_by_id`'s new optional `form_id` parameter end to
     end: it adds one more `.where(FormSubmission.form_id == str(form_id))`
     clause alongside the pre-existing `organization_id` filter, so the
     org-scoping this checklist's dimension 3 already required is untouched
     and a fourth clause is added, not substituted. Before this fix,
     `/forms/A/submissions/<one of B's>` (both forms in the same org, under
     `forms.manage`) returned/reprocessed/deleted form B's submission while
     the URL and the resulting audit row both named form A — a correctness
     and audit-integrity defect, not a cross-tenant one (both forms were
     already in the caller's own org), which is why **this file's own
     standing FORM-12** ("three submission endpoints ignore the `form_id`
     path segment") is now marked **CLOSED** below rather than carried
     forward. **No new finding** (closes a real gap this file was already
     tracking).
   - **FORM2-41 (LOW) — two concurrent `add_field` calls could take the same
     `sort_order` (`forms_service.py:1434-1467`).** The fix is exactly
     CLAUDE.md Pitfall #27's two-part rule applied correctly: the form row is
     locked (`select(Form.id)...with_for_update()`) and the highest existing
     position is read with its own locking read
     (`select(func.max(FormField.sort_order))...with_for_update()`), not from
     the `form.fields` collection already loaded earlier in the same call
     (which would answer from a stale snapshot under InnoDB's REPEATABLE
     READ, the exact trap Pitfall #27 names). Verified the guard test
     (`TestAnAddedFieldTakesTheNextFreePosition` in `test_forms_p8.py`)
     asserts the literal SQL text ends in `FOR UPDATE` on both statements,
     not merely that the right number came back — a real regression guard,
     not a shape-only assertion (Pitfall #37). **No new finding.**
   - **FORM2-42 (LOW) — date/time answers were stored as sent, with no
     format check (`forms_service.py:80-115, 564-570`).** A new
     `is_well_formed_answer` helper anchors each of `DATE`/`TIME`/`DATETIME`
     to the exact shape the browser's own pickers send (no zone, matching the
     file's own comment on why: "a zone would be a meaning the field does not
     keep") and then confirms the value actually parses (rejecting `2026-02-30`,
     which the shape regex alone would accept). Called only when
     `str_value.strip()` is non-empty, so an optional, unanswered field is
     unaffected. This is an abuse-resistance/data-integrity fix in this
     checklist's dimension 6 class, not a new write path. **No new finding.**
   - **FORM2-43 (LOW-MED) — an option value containing a comma, or shared by
     two options, broke checkbox/multi-select answers
     (`forms_service.py:293-336, 887-893, 1434-1463, 1529-1543`).** The new
     `_option_values_error` static helper is called from `create_form`,
     `add_field` and `update_field` and refuses a new comma or a new
     duplicate with a 400 naming the value; a field already saved that way
     (checked via the `stored_type`/`stored_options` parameters, which are
     only passed on `update_field`) can still be saved unchanged, so existing
     forms are not broken by the new check. Read the duplicate/comma logic
     directly rather than trusting the description: `stored_counts` is built
     from the field's own currently-stored options, so the check is "does
     this save introduce a _new_ collision," not "does any collision exist" —
     correct, since forms saved before this fix shipped must remain editable.
     **No new finding** (closes a real validation-bypass gap; no tenancy or
     injection surface touched — this is server-side input validation on an
     already-org-scoped field).
   - **Frontend (`FieldEditor.tsx`, `FieldRenderer.tsx`, `FormBuilder.tsx`,
     `SubmissionViewer.tsx`, `FormsPage.tsx`):** read every diff in full.
     `grep`-checked for `dangerouslySetInnerHTML`/`fetch(`/`axios.`/
     `window.`/`eval(`/`innerHTML` across all five changed files: zero
     matches. All are correctness/UX/a11y fixes — a derived-option-value fix
     that stops overwriting an admin's hand-typed value once it diverges from
     the label (`FieldEditor.tsx`), ARIA labels on the time and date-time
     pickers (`FieldRenderer.tsx`), a failed-load state for the builder that
     no longer looks like an empty form (`FormBuilder.tsx`), a paged full-export
     CSV fetch (`loadAllSubmissions`, `EXPORT_PAGE_SIZE = 500`, bounded by the
     backend's own per-page cap and gated behind the same `forms.manage`
     screen the unpaged export already required — not a new unbounded query,
     and not reachable by anyone without `forms.manage`) and a zoneless
     date-and-time display fix (`SubmissionViewer.tsx`), and an "Other"
     category option plus a frontend-only Unpublish action that calls the
     existing, already-`forms.manage`-gated, already-org-scoped `PATCH
/forms/{form_id}` with `{status: "draft"}` (`FormsPage.tsx` — traced the
     backend's `update_form` service method directly: `apply_updates` with
     `skip={"id", "organization_id", "created_by"}`, no new write path).
     **No new finding.**
   - **New test file** (`test_forms_p8.py`, 26 unit + 4 integration tests
     correctly split per Pitfall #30b — the 4 `db_session`-using tests are
     under `@pytest.mark.integration`, confirmed by reading the file's own
     `pytestmark`/class-level markers, not assumed): covers exactly the four
     fixes above. Not weakened or special-cased.

2. **One unreviewed frontend commit, `cd6715b3a` ("Allow managers to
   unpublish forms"), landed 2026-12-06, not part of the app-review pass
   above.** Already covered in the `FormsPage.tsx` bullet immediately above —
   traced to the pre-existing, unchanged, permission- and org-scoped
   `update_form` backend path. **No new finding.**

**New, unreviewed-by-Forms logic that reached a Forms-owned file this
pass, read for Forms' own call site only — not a full review of its owning
feature, per this file's own pass-11 precedent for `follow_up_forms.py`:**
the "pause and re-open recruitment per pipeline" feature (commit
`16bf7887f`, owned by Feature 08/Membership pipeline) adds a
`recruitment_pause` block to `api/public/forms.py`'s two public handlers and
a `PublicRecruitmentPause` schema to `schemas/forms.py`. Read both call sites
in full:

- `RecruitmentPauseService(db).pause_for_form(form)` resolves the pipeline
  through Forms' own, already-reviewed, org-scoped `_resolve_pipeline_for_form`
  (unchanged, line 2960) and then `MembershipPipelineService.paused_pipeline`
  — both calls are scoped to `form.organization_id`, so this adds no
  cross-tenant surface to Forms' public endpoints.
- `submit_public_form`'s new 409-on-closed-pause check is gated
  `not submission.hp_website`: a bot that fills the honeypot field falls
  through to the existing fake-success path instead of a 409, so a probe
  cannot use the pause-aware response to distinguish a real submission
  attempt from a honeypot trip — read as deliberate (and correct) rather
  than an oversight, since the alternative (always checking the pause before
  the honeypot) would let an automated client learn a department's
  recruitment-pause state for free on a request designed to be silently
  discarded.
- `PublicRecruitmentPause.message`/`mode` reach `PublicFormPage.tsx` and are
  rendered through the file's existing `clean()` (DOMPurify-backed) helper,
  the same path every other form-text field already uses — no new
  unescaped-render surface.
- `RecruitmentPauseService` itself (`recruitment_pause_service.py`) is not a
  declared Forms scope file and was not given a full seven-dimension review
  here; it is Feature 08's own code and will get its own pass when that
  feature's rotation turn comes, the same treatment this file gave
  `follow_up_forms.py` at pass 11. Spot-checked only for what touches
  Forms' boundary (above) and for tenancy at the one call site Forms uses
  (`MembershipPipelineService.get_pipeline`, which takes `organization_id`
  and is called with the form's own org). **No finding within Forms' own
  scope.**

### Route inventory (re-enumerated by AST, not diffed)

Wrote a fresh AST script (not reused) walking both endpoint files'
`@router.get/post/put/patch/delete` decorators: **22** routes in
`endpoints/forms.py` + **3** in `api/public/forms.py` = **25 total**,
unchanged from pass 17. Every dependency re-checked by grep, not assumed, and
the counts match pass 17's exactly: `forms.view` ×3 (`list_forms`,
`get_forms_summary`, `get_form`), `forms.manage` ×17, bare `get_current_user`
×2 (`member_lookup`, `submit_form` — both confirmed still present in
`tests/permissionless_route_baseline.txt`). The three public routes
(`GET /{slug}`, `GET /{slug}/embed-policy`, `POST /{slug}/submit`) are
unchanged in dependency shape: `_rate_limit_view`/`_rate_limit_submit` as
route-level `dependencies=[...]`, the public submit route additionally
gating on `require_captcha`, and `get_optional_current_user` resolving the
cross-org 404 check.

### Re-verified this pass, directly against the current code (not by citation)

- **FORM2-3 (HIGH, open, app-review-tracked)** — re-read
  `_process_event_registration` (`forms_service.py:3389-3499`) end to end:
  confirmed **not** touched by this pass's delta (no diff hunk falls inside
  this method's line range) and still writes an `EventRSVP` with
  `status=GOING` directly, checking only org-scope on `event_id` and
  attendance-finalization — no `max_attendees`/waitlist/RSVP-deadline/
  cancelled-or-draft/phase-gate check. Still **OPEN**, tracked in
  `docs/app-review/forms.md` → Pass 6 and `docs/KNOWN_LIMITATIONS.md`.
- **FORM2-37 (MED, open)** — re-read `_sanitize_submission_data`'s
  `validation_pattern` check (`forms_service.py:601-619`): still a plain
  `re.fullmatch` inside a synchronous `def`, called directly from the async
  `_create_public_submission`/`_create_member_submission` handlers, with no
  `run_in_executor`/`asyncio.wait_for` wrapper. Confirmed FORM2-29's
  `_check_pattern` schema validator (unchanged this pass) still only rejects
  a pattern that fails to _compile_, not one that is syntactically valid and
  catastrophically backtracking. Still **OPEN**, MED, as raised at pass 17.
- **FORM2-36 (MED, open)** — re-checked `frontend/nginx.conf`: no new
  `script-src`/`frame-src`/`connect-src` entries for a CAPTCHA provider
  origin on any route (`git log 9adaec9f5..HEAD -- frontend/nginx.conf`
  shows one unrelated commit, the Short Links module, touching a different
  part of the file). Still **OPEN**, unconfirmed in a browser either way.
- **FORM2-38 / FORM2-39 (LOW, open)** — `archive_form` and `PATCH
/{form_id}` with `status` still check neither `form_id` nor
  `follow_up_form_id` against a pipeline step (unlike `delete_form`, which
  FORM2-28 already fixed); `reprocess_submission_integrations`'s equipment-
  assignment path still re-assigns an item once it has been returned. Both
  **OPEN**, unchanged.
- **FORM-4** (form-definition text stored unescaped, flagged defense-in-depth
  by design) — re-grepped `dangerouslySetInnerHTML` under
  `frontend/src/components/forms/`, `pages/PublicFormPage.tsx`,
  `modules/forms/`: zero matches, unchanged.
- **FORM-12 (three submission endpoints ignored the `form_id` path
  segment) — now CLOSED by FORM2-40, above.** Carried in this file since
  pass 1 as a correctness-only API-shape note (not itself a tenancy
  finding, since both forms were always in the caller's own org); the fix
  also closes the audit-integrity gap (an audit row naming the wrong form).
- BXC-1, sensitive-field sealing/row-locking, LIKE escaping
  (`FormsService.search_members`), and the admin CSV export (still a
  frontend paginated fetch with its own `escapeCsvCell`-equivalent via
  `buildCsv`, not a backend `csv.writer` — n/a for Pitfall #15) — none of
  this pass's commits touch any file these findings concern; nothing
  regressed.

No new route, no permission string changed, no by-id query added without an
org filter (the one new by-id-adjacent query, `pause_for_form`'s pipeline
resolution, is already org-scoped as detailed above), no `LIKE` call added
without `escape=LIKE_ESCAPE_CHAR`, no new migration on this feature's own
declared scope files (the Alembic head moved to `c9f4b7e2a6d3`, a Public
Site/campaign-donors migration, unrelated to Forms; `models/forms.py` is
byte-identical to pass 17).

### Update the docs

`docs/KNOWN_LIMITATIONS.md` → "Forms — Decisions From App Review B13 Pass 7"
→ FORM2-37: no change (already MED from pass 17's own raise; re-verified
still accurate, see above). No new owner-decision items from this pass —
app-review's own Pass 8 section recorded zero new flags, and this pass found
nothing beyond what it already listed.

### Completion gate (pass 18)

| Check                                                                                                                               | Result                                                                                                   |
| ----------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `flake8==7.4.1` on `app/ tests/ alembic/`                                                                                           | ✅ 0 violations                                                                                          |
| `black==26.10.1 --check app/ tests/ alembic/`                                                                                       | ✅ clean, 3739 files unchanged                                                                           |
| `isort==9.0.2 --check-only app/ tests/ alembic/`                                                                                    | ✅ clean                                                                                                 |
| `python3.13 scripts/validate_migrations.py --strict`                                                                                | ✅ 868 revisions, single head `c9f4b7e2a6d3`                                                             |
| `pytest tests/ -q -k "form or applicant_field or sensitive_field or embed or event_request or recruitment_pause"`                   | ✅ 1938 passed, 1 pre-existing environment-only skip (`py_vapid`)                                        |
| `cd frontend && npm run typecheck`                                                                                                  | ✅ 0 errors                                                                                              |
| `cd frontend && npm run lint`                                                                                                       | ✅ exit 0, 5 pre-existing warnings in an unrelated scheduling test file, within the max-warnings-10 gate |
| `npx vitest run src/components/forms src/pages/FormsPage.*.test.tsx src/pages/PublicFormPage.*.test.tsx src/hooks/useRanks.test.ts` | ✅ 30 files, 115 tests passed                                                                            |

No backend or frontend source file needed a fix this pass (the app-review
pass's own fixes were already correct, and the one new owner-facing surface,
recruitment-pause display, was verified sound at Forms' boundary): this
pass's own diff is documentation-only (this findings file, `PROGRESS.md`).
The scoped backend/frontend checks were still run in full, not skipped,
because CI runs them regardless and prior passes' own notes recorded
stale-test-database issues worth catching early.

---

## Pass 17 (2026-12-04) — a small app-review delta (B13 pass 7) since pass 16, fully re-verified; 0 security findings fixed, 1 existing LOW flag re-verified and raised to MED on reachability grounds (watchdog pickup)

**Watchdog pickup:** the orchestrating session's own Step 0 found zero open
PRs with a `claude/security-review-` head branch against
`thegspiro/the-logbook` (PR #4903, Feature 25/Messaging, pass 17, had just
merged as `26857a369`), and confirmed row 26 (Forms) as the next pending
`⬜` row directly against `PROGRESS.md`'s table on a freshly fetched
`origin/main`. This iteration re-confirmed both independently before
touching anything.

**Baseline:** pass 16's merge, `40726985d` (PR #4806). `git merge-base
--is-ancestor 40726985d HEAD` confirms it is an ancestor of this pass's
head, `26857a369`. `git diff --stat 40726985d..HEAD` restricted to this
feature's six declared backend scope files
(`endpoints/forms.py`, `api/public/forms.py`, `forms_service.py`,
`models/forms.py`, `schemas/forms.py`, `utils/embed_origins.py`) plus the
frontend forms/embed/public-form surface (`modules/forms/`,
`components/forms/`, `pages/{FormsPage,PublicFormPage}.tsx`) shows a small,
real delta: `schemas/forms.py` (+17), `forms_service.py` (+47/-9), and four
frontend files (`FieldEditor.tsx`, `FormRenderer.tsx` + its own new test
file, `SubmissionViewer.tsx` + its own new test file, `PublicFormPage.tsx`).
`endpoints/forms.py`, `api/public/forms.py`, `models/forms.py` and
`utils/embed_origins.py` are all byte-identical to pass 16 (confirmed by
`git diff --stat`, empty for all four).

**Source of the delta:** five non-merge commits, all landed 2026-11-30 to
2026-12-02: `156a44303` ("B13 forms pass 7 — 9 fixes, 4 flagged", the main
app-review pass matching `docs/app-review/forms.md` → Pass 7), three same-
day follow-up commits refining parts of that pass
(`62b748621`/`d756459d3`/`2722ecaf8`), and one docs-only commit
(`383d2faca`). Read each in full against `CHECKLIST.md`'s seven dimensions,
not sampled, since an app-review pass changing validation/update logic is
exactly the kind of change that can narrow or widen a boundary quietly:

- **FORM2-27 (stored integration field-mappings now win over the label-map
  rebuild, `forms_service.py:1273-1297`):** on a field add/rename/delete,
  every `field_mappings` entry whose `field_id` still exists on the form is
  kept verbatim; the built-in label maps now fill only the targets nothing
  is mapped to. Re-read `update_field`'s and `add_field`'s surrounding code:
  the method that calls this is already reached only through the org-scoped
  `get_form_by_id`, and the preserved mapping values are the same
  `field_mappings` dict the form's own `_validate_field_mappings` already
  constrains to the form's own field ids (FORM-1/FORM-2's XC-1 guard) — this
  change reorders _which_ mapping wins, it does not add a new value path
  into the dict. **No finding** (correctness fix; no tenancy or injection
  surface touched).
- **FORM2-28 (`delete_form` now also checks `follow_up_form_id`,
  `forms_service.py:1083-1107`):** the existing pipeline-step-reference
  guard (an `or_` over two `json_extract` paths on the same org-scoped
  `MembershipPipelineStep` query) is unchanged in its own org-scoping; it
  now also refuses deleting a form a Follow-up Form stage names. **No
  finding.**
- **FORM2-29 (validation pattern now `re.fullmatch`, and the create/update
  schemas refuse a pattern that doesn't compile, `forms_service.py:508-526`,
  `schemas/forms.py:117-142,180-183`):** read in full — see the dedicated
  write-up below, since this is also where FORM2-37 lives. The schema-level
  `_check_pattern` validator catches `re.error`/`OverflowError` (the comment
  notes `OverflowError` is for a repetition count such as `a{4294967296}`,
  confirmed: Python's `re` module raises `OverflowError`, not `re.error`,
  for a count that doesn't fit a C `int`) and turns either into a 422 at
  save time, so a pattern that cannot compile can no longer be stored in the
  first place — tightens validation, does not loosen anything.
- **FORM2-30 (duplicate-application log lines now carry ids,
  `forms_service.py`, exact lines unchanged from pass 16's own citation):**
  re-grepped `forms_service.py` for `logger.` calls combined with
  f-strings holding `mapped_data`/`email`/`applicant` — none remain. Matches
  Pitfall #33. **No finding.**
- **Frontend (`FieldEditor.tsx`, `FormRenderer.tsx`, `SubmissionViewer.tsx`,
  `PublicFormPage.tsx`):** read every diff in full. All are correctness/UX
  fixes with no security surface: the client-side pattern check is now
  anchored (`` `^(?:${pattern})$` ``, matching the server's `re.fullmatch`)
  and tested against the untrimmed value — this runs in the submitter's own
  browser only, so a slow client-side match affects nobody but that
  submitter's own tab, unlike the server-side instance below; "Submit
  Another Response" now re-seeds the fields' own defaults instead of
  blanking them; a delete that empties a later submissions page steps the
  viewer back a page; the public page distinguishes a 404 ("may have been
  removed") from a retryable load failure and marks its submit-error banner
  `role="alert"`. No `dangerouslySetInnerHTML`, no new `fetch`/axios call
  bypassing the shared instance, no new client-supplied id reaching a
  query. **No finding.**
- **New/changed test files** (`FormRenderer.p7.test.tsx`,
  `SubmissionViewer.delete.test.tsx`): skimmed their full assertion list —
  they cover exactly the frontend fixes above plus a "a quote counts as one
  character" length regression. Not weakened or special-cased.

### FORM2-37 — re-verified live, raised from LOW to MED on the security-review lens (not newly discovered; tracked since app-review B13 pass 7, 2026-12-01)

Re-read `_sanitize_submission_data` (`forms_service.py:367-528`) end to end
against this checklist's dimension 6 (abuse resistance) specifically because
the orchestrating prompt for this iteration called out injection/abuse risk
on the public submission surface. `app-review/forms.md` already recorded
this as **FORM2-37 (LOW)**: _"There is no time limit on matching a
validation pattern an admin wrote, and any public submitter can trigger
it."_ Confirmed still true and still unfixed, and confirmed one detail the
LOW framing doesn't capture:

- `_sanitize_submission_data` is a synchronous `def` (not `async def`),
  called directly — not through `run_in_executor`/`asyncio.to_thread` — from
  `_create_public_submission` (line 1799) and `_create_member_submission`
  (line 1627), both of which are `async def` methods backing
  `POST /public/v1/forms/{slug}/submit` (unauthenticated) and
  `POST /forms/{form_id}/submit` (authenticated, any member). A
  catastrophic-backtracking `validation_pattern` match therefore runs
  synchronously on the asyncio event loop of whichever worker process drew
  the request, which blocks that **entire worker process** — every other
  request it is concurrently serving, not only the one that triggered the
  match — until the match returns (if it ever does).
- The input reaching `re.fullmatch` is capped at 5,000 characters for most
  field types and 50,000 for a `TEXTAREA` with no explicit `max_length`
  (`forms_service.py:412-423`) — either is far more than enough for a
  classic nested-quantifier pattern (`(a+)+$`-shaped) to take an amount of
  time that is, for practical purposes, unbounded.
- The attacker does not need `forms.manage`: only an admin's own,
  plausibly-unintentional pattern (hand-written "N or more of this"
  patterns are a common source of this exact shape) and one public POST
  with a crafted answer. `public/forms.py`'s existing 10/min submit rate
  limit does not mitigate this — the cost is CPU time spent inside a
  single request's processing, not request volume, so it is reachable on
  the very first request a department's public form ever receives.
- **Confirmed FORM2-29's new `_check_pattern` schema validator
  (added this same window, see above) does not close this:** it rejects a
  pattern that fails to _compile_ (`re.error`) or whose repetition count
  overflows (`OverflowError`); a catastrophic-backtracking pattern is
  syntactically valid and compiles cleanly, so it is not caught.

**Disposition: OPEN, not fixed this pass.** Every candidate fix changes
public-facing behavior in a way this iteration judged unsafe to guess at
on the public submission surface, per this skill's explicit "prefer flagging
over guessing" rule for exactly this surface:

- Running the match in a thread pool with `asyncio.wait_for(..., timeout=)`
  stops the match from blocking the _event loop_, but a timed-out CPython
  `re` match keeps running in its executor thread (Python cannot forcibly
  stop one), so a sustained attack still exhausts the default executor's
  bounded thread pool over time, and it needs a decision on what a timed-
  out match should mean for the submission (refuse it as "does not match",
  the way an invalid-pattern match is already handled, or something else).
- A third-party timeout-capable regex engine is a new dependency (CLAUDE.md
  Pitfall #34 — checked against the registry, pinned, named in a PR
  Summary) that this iteration's scope did not ask for.
- A static ReDoS-complexity check at pattern-save time (reject nested
  unbounded quantifiers) is a heuristic with real false-positive/negative
  risk on a rule an officer writes once and forgets about; wrong in either
  direction is a worse outcome than leaving it flagged.

Raised the `docs/KNOWN_LIMITATIONS.md` entry from LOW to MED with this
mechanism recorded (see "Update the docs" below); the underlying owner
decision — cap pattern complexity, add a time limit, or accept the risk —
is unchanged from what app-review already asked for.

### Route inventory (re-enumerated by AST, not diffed)

Wrote a standalone AST script (not reused from a prior pass's description)
walking both endpoint files' `@router.get/post/put/patch/delete` decorators
rather than trusting the diff (`endpoints/forms.py`/`api/public/forms.py`
are both byte-identical to pass 16, so a diff alone would have shown zero
route change — the point of re-enumerating every pass regardless). Result:
**22** routes in `endpoints/forms.py` + **3** in `api/public/forms.py` =
**25 total**, unchanged from pass 16. Every dependency re-checked by grep,
not assumed, and the counts match pass 16's exactly: `forms.view` ×3
(`list_forms`, `get_forms_summary`, `get_form`), `forms.manage` ×17, bare
`get_current_user` ×2 (`member_lookup`, `submit_form` — both already listed
in `tests/permissionless_route_baseline.txt`, re-confirmed present there).
The three public routes (`GET /{slug}`, `GET /{slug}/embed-policy`,
`POST /{slug}/submit`) are byte-identical to pass 16: `_rate_limit_view`/
`_rate_limit_submit` run as route-level `dependencies=[...]` (so they
execute, and can reject, before the handler body — the public submit route
additionally gates on `require_captcha` the same way), and
`get_optional_current_user` resolves the cross-org 404 check.

### Embed mechanism — re-verified, unchanged

`utils/embed_origins.py` is byte-identical to pass 16 (confirmed by the
`git diff --stat` above). Read it again in full given this iteration's
specific call-out of the embed surface: `normalize_embed_origin` anchors an
exact `https://host[:port]` origin with no path and no wildcard, bounded to
`MAX_EMBED_ORIGINS = 10`, used both to validate a department's own write to
`embed_allowed_origins` and, separately and more leniently (skip-invalid
rather than raise), to filter what is read back for the `frame-ancestors`
CSP header nginx emits — a malformed stored entry degrades to "not
included," never to a wildcard or an unanchored match. The embed snippet
itself (`frontend/src/utils/formEmbedSnippet.ts`) generates a `postMessage`
listener that checks `e.origin !== appOrigin` (exact match against this
app's own origin, not the department's site), the message's `type`, and the
form's `slug` before acting — the inbound height message
(`useEmbedHeight.ts`) is sent with target origin `'*'`, which is correct
here since the payload (`{type, slug, height}`) carries no secret, and the
_receiving_ side (the snippet, running on the department's own site) is
what enforces the origin check that matters. No file in this surface
changed this pass; re-confirmed rather than re-derived.

### Re-verified this pass (unchanged, all hold)

- **FORM-4** (form-definition text stored unescaped, flagged defense-in-depth
  by design) — re-grepped `dangerouslySetInnerHTML` under
  `frontend/src/components/forms/`, `pages/PublicFormPage.tsx`,
  `modules/forms/`: zero matches, unchanged.
- **FORM-12** (three submission endpoints ignore the `form_id` path segment)
  — correctness-only API-shape gap, not a security boundary; unchanged.
- **FORM2-3** (HIGH, open, app-review-tracked — `_process_event_registration`
  skips capacity/waitlist/deadline/phase-gate checks) — not touched by this
  pass's delta (`_process_event_registration` is outside the diff); still
  live per `docs/app-review/forms.md` → Pass 6 and
  `docs/KNOWN_LIMITATIONS.md`. Not re-derived in full this pass since pass
  16 already re-confirmed it directly against the code eight days ago and
  nothing in this pass's five-commit delta touches that method.
- BXC-1, sensitive-field sealing/row-locking, LIKE escaping
  (`FormsService.search_members`), and the admin CSV export (a frontend
  `Blob` download with its own `escapeCsvCell`, not a backend `csv.writer` —
  n/a for Pitfall #15) — none of this pass's five commits touch any file
  these findings concern; nothing regressed.

No new route, no permission string changed, no by-id query added without an
org filter, no LIKE call added without `escape=LIKE_ESCAPE_CHAR`, no new
migration on this feature's own declared scope files (the Alembic head
moved to `f4a8c2e6b9d1`, "public_site_history" — Public Site's own
migration, unrelated to Forms, confirmed `models/forms.py` is byte-identical
to pass 16).

### Update the docs

`docs/KNOWN_LIMITATIONS.md` → "Forms — Decisions From App Review B13 Pass 7"
→ FORM2-37: raised LOW → MED with the event-loop-blocking mechanism and why
no fix was attempted this pass (see above).

### Completion gate (pass 17)

| Check                                                                                        | Result                                                            |
| -------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| `flake8==7.4.1` on `app/ tests/ alembic/`                                                    | ✅ 0 violations                                                   |
| `black==26.10.1 --check app/ tests/ alembic/`                                                | ✅ clean, 3678 files unchanged                                    |
| `isort==9.0.2 --check-only app/ tests/ alembic/`                                             | ✅ clean                                                          |
| `python3.13 scripts/validate_migrations.py --strict`                                         | ✅ 857 revisions, single head `f4a8c2e6b9d1`                      |
| `pytest tests/ -q -k "form or applicant_field or sensitive_field or embed or event_request"` | ✅ 1800 passed, 1 pre-existing environment-only skip (`py_vapid`) |
| `cd frontend && npm run typecheck`                                                           | ✅ 0 errors                                                       |
| `cd frontend && npm run lint`                                                                | ✅ exit 0, 0 warnings                                             |

No backend or frontend source file was changed this pass (only
`docs/KNOWN_LIMITATIONS.md`, this findings file, and `PROGRESS.md`), so this
is a documentation-only change per Step 6's exemption; the scoped `pytest`
run and both frontend checks were still run in full (not skipped) because
CI runs them regardless and this file's own prior passes have found stale-
test-database issues worth catching early.

---

## Pass 16 (2026-11-30) — a substantial app-review pass (B13 pass 6) since pass 15, fully re-verified; 0 security findings fixed, 0 new; FORM2-3 (HIGH, open defect, app-review-tracked) re-confirmed unresolved

**Watchdog pickup:** a fresh `gh api` PR list (state=open) against
`thegspiro/the-logbook` for head branches starting with
`claude/security-review-` returned none (two unrelated app-review PRs are
open — #4796, #4798 — neither with that head prefix); PR #4805 (Feature 25,
Messaging & notifications, pass 16) had already merged, confirmed via its
`pull_request.closed` / `outcome: merged` webhook event with CI green on the
final head SHA. Row 26 (Forms) was confirmed the next pending feature
directly against `PROGRESS.md`'s rotation table on a freshly fetched
`origin/main`.

**Scope:** loaded prior art before touching code — `CHECKLIST.md`,
`SEC-00-cross-cutting-baseline.md`, `docs/module-audit/forms.md` (no open
items beyond FORM-4, already tracked below), `docs/app-review/forms.md`
(read in full, including the newly-added **Pass 6** section — see below),
and this file's passes 1-15.

**Baseline:** pass 15's merge, `46428e9257` (PR #4703). `git diff --stat
46428e9257..origin/main` restricted to all six declared backend scope files
(`endpoints/forms.py`, `api/public/forms.py`, `forms_service.py`,
`models/forms.py`, `schemas/forms.py`, `utils/embed_origins.py`) plus the
frontend forms/embed/public-form surface (`modules/forms/`,
`components/forms/`, `pages/PublicFormPage.tsx`, `pages/FormsPage.tsx`)
shows, unlike several recent near-zero-delta passes, a real and substantial
delta: `endpoints/forms.py` (+12), `forms_service.py` (+93/-13), and eight
frontend files (`FieldRenderer.tsx`, `FormBuilder.tsx`, `FormEmbedShare.tsx`,
`FormResultsPanel.tsx`, `SubmissionViewer.tsx`, `FormsPage.tsx`,
`PublicFormPage.tsx`, plus four new test files). `models/forms.py`,
`schemas/forms.py`, `utils/embed_origins.py` and `api/public/forms.py` are
all byte-identical to pass 15 (confirmed by `git diff --stat`, empty for
all four).

**Source of the delta:** one commit, `8fa41cb41b` ("fix(forms): app-review
B13 pass 6 — submission pipeline, integrations and screens (17 fixed, 7
flagged)"), merged to `main` 2026-11-26 — an app-review pass, not a prior
security-review pass. Read in full (not sampled) against this checklist's
seven dimensions, since an app-review pass fixing correctness bugs is
exactly the kind of change that can quietly narrow or widen a security
boundary without being flagged as a security change:

- **FORM2-14 (equipment-assignment integration now requires a _current_
  member, `forms_service.py:3145-3160`):** `_process_equipment_assignment`'s
  existing org check on `member_id` (FORM-1, Pitfall #14/XC-1) is joined by
  a direct `User.status.in_(ACTIVE_ACCOUNT_STATUSES)` /
  `User.deleted_at.is_(None)` filter, replacing the plain `_entity_in_org`
  org-membership check for this one field. This is Pitfall #32's rule
  applied correctly (a gate on account status must ask "is this a current
  member", never settle for org membership alone) — a departed member's id,
  typed into a text field or sent directly by an API caller rather than
  picked from the member-search control that would never offer it, could
  previously receive an item assignment. Verified the combinator matches
  `User.is_active`'s own SQL expression
  (`app/models/user.py:730-734`,
  `and_(cls.status.in_(ACTIVE_ACCOUNT_STATUSES), cls.deleted_at.is_(None))`)
  exactly, just inlined rather than reusing the hybrid property — a
  code-style observation, not a correctness gap, and out of scope to change
  here since the inlined form is already correct. **No finding** (fix
  verified sound; closes a real gap).
- **FORM2-16 (duplicate-application log line, `forms_service.py:2706-2712`):**
  the f-string `f"Duplicate application detected for {mapped_data.get('email')}
— existing prospect {prospect_id} returned"` is replaced with
  `logger.info("Duplicate application on submission {} — existing prospect
{} returned", submission.id, prospect_id)` — Pitfall #33's rule (log an id
  rather than user-supplied text; never combine an f-string with logger
  arguments) applied correctly: the applicant's email no longer reaches the
  log, and the new call passes only ids as arguments with a literal message
  string, so it cannot be double-formatted. **No finding.**
- **FORM2-15 (submission delete now audited, `endpoints/forms.py:890-901`):**
  `delete_submission` gained a `log_audit_event()` call after the delete
  succeeds, `event_data={"form_id": ..., "submission_id": ...}` — ids only,
  matching the file's own comment ("a submission can hold sealed sensitive
  answers; ids only, never the answers") and consistent with every other
  audit call in this file (`log_audit_event` already imported and used at 6
  other call sites). **No finding.**
- **FORM2-10/reprocessing idempotency (`forms_service.py:2130-2138,
2254-2261, 3344-3362`):** `reprocess_submission_integrations` now passes
  `reprocessing=True` through `_process_integrations` to
  `_process_event_request`, which looks up any `EventRequest` already
  filed from this `submission.id` (org-scoped) and returns it instead of
  filing — and emailing — a second one. This is Pitfall #36's rule (a
  retried/reprocessed action must not repeat its side effect) applied
  correctly: the idempotency key is the submission's own id, under a
  `.limit(1)` org-scoped lookup, not a timestamp or a client-supplied value.
  **No finding** (closes a real duplicate-filing/duplicate-email gap).
- **FORM2-11/12 (length/finiteness validation, `forms_service.py:394-470`):**
  length limits now count the characters the submitter typed
  (`typed_length`/`typed_length_stripped`, captured before
  `html_lib.escape`) rather than the escaped string, and `min_length` now
  applies to any non-empty optional answer, not only required ones. The
  `NUMBER` field type now rejects non-finite values
  (`math.isfinite(num_val)`) before the `min_value`/`max_value` bounds are
  checked — `float("inf")`/`float("nan")` previously passed every bound
  comparison silently (a comparison against NaN is always `False`), so a
  submitter could put an out-of-range sentinel value into a form a
  `min_value`/`max_value` pair was supposed to constrain. This is a genuine
  abuse-resistance fix (dimension 6): bounded numeric input is exactly the
  class CLAUDE.md's `INT32_MAX`/`INT32_MIN` schema bounds (pass 9) already
  defends on the schema side, and this closes the same class of gap one
  layer deeper, at the per-submission value check. Confirmed `data` is a
  JSON column (`models/forms.py:338`, `Mapped[dict[str, Any]]`), not a
  fixed-width column, so counting by typed length rather than escaped
  length creates no truncation risk at the database layer. **No finding**
  (closes a real validation-bypass gap).
- **FORM2-13 (`is_public_hidden`, `forms_service.py:79-86, 1755`):** a new
  `PUBLIC_HIDDEN_FIELD_TYPES`/`is_public_hidden()` helper excuses a required
  `MEMBER_LOOKUP` field from the public submission path's required-field
  check, since `GET /public/v1/forms/{slug}` already strips `member_lookup`
  fields from what a public visitor is shown
  (`api/public/forms.py:124`) — a public submitter cannot answer a question
  never rendered to them. **Verified the exemption is scoped to the public
  path only:** `is_public_hidden` is referenced exactly once in the file
  (`_create_public_submission`'s required-field loop, line 1755);
  `_create_member_submission`'s own required-field loop
  (`forms_service.py:1580-1589`, the in-app/authenticated submission path)
  has no such exemption, so an authenticated submitter who _is_ shown a
  required member-lookup field still has to answer it. **No finding**
  (correctly scoped; does not weaken the authenticated path).
- **Frontend (`FieldRenderer.tsx`, `FormBuilder.tsx`, `FormEmbedShare.tsx`,
  `FormResultsPanel.tsx`, `SubmissionViewer.tsx`, `FormsPage.tsx`,
  `PublicFormPage.tsx`):** read every diff in full. All are race-condition
  fixes (a `latestRequest`/`latestMemberSearch`/`latestListRequest` ref
  pattern so a slower, earlier response can't paint over what the officer
  has since typed or switched to — the same shape `useRanks`'s `enabled`
  gate and prior passes' request-ordering fixes already use elsewhere in
  this module), a reorder/duplicate-field position fix
  (`FormBuilder.tsx` — writes a server-confirmed position via
  `reorderFields` rather than guessing a `sort_order` that can tie with an
  existing row once a field has been deleted; `reorder_fields`
  (`forms_service.py:1449-1467`) is unchanged and still resolves the form
  by `get_form_by_id(form_id, organization_id)` before writing, so this
  surface stays org-scoped), a public-form double-submit guard
  (`PublicFormPage.tsx` — a `submitInFlight` ref blocks a second tap while
  reCAPTCHA's async token fetch is in flight; no change to CAPTCHA
  verification itself), a `MULTISELECT` rendering gap (`PublicFormPage.tsx`
  — previously fell through to a free-text box the server then refused),
  and cosmetic/UX changes (error banner placement, "recent answers" order,
  checkbox alignment). No `dangerouslySetInnerHTML`, no new `fetch`/axios
  call bypassing the shared instance, no new client-supplied id reaching a
  query. **No finding.**
- **New backend test file** (`tests/test_forms_submission_pipeline_integration.py`,
  360 L) — skimmed its full class/method list: covers exactly the six fixes
  above (`TestAnswerLimits`, `TestSubmissionDeleteAudit`,
  `TestPublicMemberLookup`, `TestEventRequestReprocess`,
  `TestEquipmentAssignee`) plus a quote-counts-as-one-character regression
  test. A real guard suite, not a weakened or special-cased one.

**FORM2-3 (HIGH, open, app-review-tracked) — re-verified unresolved, not a
new finding for this feature file but checked directly against the current
code because it falls squarely in this checklist's dimension 6 (abuse
resistance) and CLAUDE.md Pitfall #27 (a capacity check is a read-then-write
and needs the row locked):** `_process_event_registration`
(`forms_service.py:3198-3317`) still writes an `EventRSVP` with
`status=RSVPStatus.GOING` directly — no `max_attendees`/waitlist check, no
RSVP-deadline check, no cancelled/draft check, no phase-gate check — against
only an org-scope check on `event_id` (XC-1, sound) and a check that
attendance is not yet finalized. Read the method in full: this is exactly
what `docs/app-review/forms.md` Pass 6 and `docs/KNOWN_LIMITATIONS.md`'s
"Forms — Decisions and Open Defects From App Review B13 Pass 6" already
document as **FORM2-3**, reproduced there (a one-seat event accepted a
second "going" member; a waitlisted member jumped the queue). It was
correctly left unfixed in that pass — the method commits mid-submission, so
routing it through `EventService.create_or_update_rsvp` needs its own
change and a decision on whether a phase-gate warning refuses the
registration (as the RSVP screen does, overridable by an officer) or lets
it through — and this pass makes no fresh attempt at that product decision,
per the skill's "prefer flagging over guessing" rule. **Disposition:
OPEN (tracked in `docs/app-review/forms.md` → Pass 6, and
`docs/KNOWN_LIMITATIONS.md`; this pass only re-confirms it is still live
against the current code, not newly discovered).**

### Route inventory (re-enumerated by AST, not diffed)

Re-ran a full AST walk over both endpoint files' decorators rather than
trusting the diff alone (per Step 3's explicit re-enumeration requirement,
since `endpoints/forms.py` _did_ change this pass — `+12` lines, all inside
`delete_submission`'s body, no `@router.` line touched): **22** routes in
`endpoints/forms.py` + **3** in `api/public/forms.py` = **25 total**, same
count as pass 15. Every route's dependency re-checked by grep, not assumed:
`forms.view` ×3 (`list_forms`, `get_forms_summary`, `get_form`),
`forms.manage` ×17, bare `get_current_user` ×2 (`member_lookup`,
`submit_form`); the three public routes (`GET /{slug}`,
`GET /{slug}/embed-policy`, `POST /{slug}/submit`) are byte-identical to
pass 15 and unchanged in dependency shape (`_rate_limit_view`/
`_rate_limit_submit` + `require_captcha` on submit,
`get_optional_current_user`).

### Re-verified this pass (unchanged, all hold)

- **FORM-4** (form-definition text stored unescaped, flagged defense-in-depth
  by design) — re-grepped `dangerouslySetInnerHTML` under
  `frontend/src/components/forms/`, `pages/PublicFormPage.tsx`,
  `modules/forms/`: zero matches, unchanged.
- **FORM-12** (three submission endpoints ignore the `form_id` path segment)
  — correctness-only API-shape gap, not a security boundary; unchanged.
- BXC-1, sensitive-field sealing/row-locking, the embed `allow_embed`/
  origin-allowlist machinery, the member-lookup contact-policy gate, LIKE
  escaping (`FormsService.search_members`), and the admin CSV export (still
  a frontend `Blob` download with its own `escapeCsvCell`, not a backend
  `csv.writer` — n/a for Pitfall #15) — none of this pass's one real commit
  touches any file these findings concern; nothing regressed.

No new route, no permission string changed, no by-id query added without an
org filter, no LIKE call added without `escape=LIKE_ESCAPE_CHAR`, no new
migration on this feature's own declared scope files. (The Alembic head
moved — `d2f6a8c4e1b7`, "The public website: news posts" — but that
migration is Public Site/News's own, unrelated to Forms; see "Completion
gate" below for why it mattered to this pass's test run.)

### Environment note: stale test database schema, not a code defect

The scoped `pytest` run initially failed 16 tests, all in
`tests/test_public_site_settings.py`/`tests/test_public_site_pages.py`
(matched by this pass's `-k` filter via the word "form" in "form the public
cannot open" etc. — unrelated to the Forms module), with
`sqlalchemy.exc.OperationalError: (1054, "Unknown column 'show_news' in
'INSERT INTO'")`. Root cause confirmed by reading `tests/conftest.py`'s own
`_ensure_test_database()` docstring: the sandbox's test database's
`public_site_settings` table was created (via `create_all`) before
today's `d2f6a8c4e1b7` migration added the `show_news` column to that
model, and `create_all(checkfirst=True)` "adds missing tables, never missing
columns." This is unrelated to Forms and not caused by anything in this
pass's diff — confirmed by checking that `d2f6a8c4e1b7` is a different
feature's (Public Site/News) same-day migration, additive only (a new
table, a new boolean column with a `server_default`), and that
`backend/app/models/forms.py` is byte-identical to pass 15. Per CLAUDE.md's
"no acceptable pre-existing errors" rule, fixed rather than left for the
next pass: ran `python3.13 -m alembic upgrade head` against the sandbox's
test database (idempotent, additive-only per the migration's own code — no
`DROP`/destructive step), which applied the single pending revision and
cleared all 16 failures on rerun. No file in this feature's scope was
touched to fix this; it is an environment/tooling note, not a Forms
finding.

### Completion gate (pass 16)

| Check                                                                                                                               | Result                                                                                                    |
| ----------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `flake8==7.4.1` on `app/ tests/ alembic/`                                                                                           | ✅ 0 violations                                                                                           |
| `black==26.10.1 --check app/ tests/ alembic/`                                                                                       | ✅ clean, 3611 files unchanged                                                                            |
| `isort==9.0.2 --check-only app/ tests/ alembic/`                                                                                    | ✅ clean                                                                                                  |
| `python3.13 scripts/validate_migrations.py --strict`                                                                                | ✅ 852 revisions, single head `d2f6a8c4e1b7`                                                              |
| `python3 scripts/check_route_permissions.py --strict`                                                                               | ✅ 347 routes, 0 errors, 0 warnings                                                                       |
| `python3.13 scripts/generate_schema_docs.py --check`                                                                                | ✅ `DATABASE_SCHEMA.md` up to date                                                                        |
| `pytest tests/ -q -k "form or applicant_field or sensitive_field or embed or event_request or outreach"`                            | ✅ 1986 passed, 1 pre-existing environment-only skip (`py_vapid`) — after the test-DB migration fix above |
| `cd frontend && npm run typecheck`                                                                                                  | ✅ 0 errors                                                                                               |
| `cd frontend && npm run lint`                                                                                                       | ✅ exit 0, 0 warnings                                                                                     |
| `npx vitest run src/components/forms src/pages/FormsPage.*.test.tsx src/pages/PublicFormPage.*.test.tsx src/hooks/useRanks.test.ts` | ✅ 21 files, 84 tests passed                                                                              |

---

## Pass 15 (2026-11-25) — near-zero delta; an additive sibling helper for an already-reviewed History widget, two cosmetic frontend changes; 0 fixed, 0 new findings (watchdog pickup)

**Watchdog pickup:** the dedicated `/loop 30m /security-review` session
(`session_011T1ZyyLrD5HagusgK9uDw2`) remains unreachable (`ListAgents`, "No
reachable agents"). A fresh `list_pull_requests` (state=open) against
`thegspiro/the-logbook` found no `claude/security-review-*` head (the one
open PR, #4702, is an unrelated docs pass) — PR #4701 (Feature 25, Messaging
& notifications, pass 15) had already merged (`d7d0cc0e0`) — and row 26
(Forms) was confirmed the next pending feature directly against
`PROGRESS.md`'s rotation table on a freshly fetched `main`.

**Scope:** loaded prior art (`CHECKLIST.md`, `SEC-00-cross-cutting-baseline.md`,
`docs/module-audit/forms.md` — only FORM-4, already tracked below,
`docs/app-review/forms.md` — same, and this file's passes 1-14) before
touching code.

**Baseline:** pass 14's merge, PR #4541 (`2d97d8402`). `git diff --stat
2d97d8402..HEAD` restricted to all six declared backend scope files
(`endpoints/forms.py`, `api/public/forms.py`, `forms_service.py`,
`models/forms.py`, `schemas/forms.py`, `utils/embed_origins.py`) plus the
frontend forms/embed/public-form surface (`modules/forms/`,
`components/forms/`, `pages/PublicFormPage.tsx`, `pages/FormsPage.tsx`) shows
real content in exactly three files: `utils/embed_origins.py` (+10, pure
addition), a new file `components/forms/publicFormFields.ts` (+52), and
`pages/FormsPage.tsx` (+16/-8). The other five backend files are
byte-identical to pass 14.

- **`embed_origins.py` gains `department_embed_origins`, a thin wrapper
  reusing the unchanged `valid_embed_origins` to read
  `org_settings["forms"]["embed_allowed_origins"]`.** Read the addition in
  full: it is appended after the existing function with no line of that
  function touched, so Forms' own embed-origin validation is unaffected.
  The only two call sites are `history_public.py:69` and
  `api/public/history.py:637` (`grep -rn "department_embed_origins"` across
  `backend/` and `frontend/`) — the department history/honor-roll widget
  (owner decision 2026-11-24, per the function's own docstring: "the
  History widget is framed from the same list as embedded forms, so a
  department keeps one list of its websites"). `history.py` and its
  siblings are an already-known unclaimed module, reviewed directly in
  `SEC-00-cross-cutting-baseline.md`'s **Pass 16**/**Pass 17** sections and
  found sound — not re-reviewed here, since nothing in this diff changes
  that verdict and the function this feature owns is additive-only. **No
  finding.**
- **`components/forms/publicFormFields.ts` (new file) is not Forms' own
  code.** `grep -rln "publicFormFields"` across `frontend/src` finds its
  only three consumers: `modules/prospective-members/pages/
FollowUpFormPage.tsx` (Membership pipeline, Feature 08, ✅),
  `pages/event-request-status/RequestFeedbackForm.tsx` (Events & requests,
  Feature 16, ✅) and `types/event.ts`. It is a pure type/mapping helper
  (`PublicFormField` → `FieldDefinition`) with no data fetching and no
  `dangerouslySetInnerHTML`; it sits in `components/forms/` only because
  that is where the shared `FieldRenderer` it feeds already lives (same
  treatment as pass 11's note on `follow_up_forms.py`: owned and reviewed
  by the feature that calls it). **No finding.**
- **`FormsPage.tsx` (+16/-8) is purely cosmetic.** Three multi-line
  checkbox labels (`One submission per person` ×2, `Public Form`,
  `Allow anonymous submissions`) swap the `mobile-touch-row` utility (or a
  hand-rolled flex row) for an explicit `flex min-h-11 items-start` plus
  `mt-0.5` on each `<input type="checkbox">`, so the box aligns with the
  label's first line instead of centering across the whole two-line block.
  Same `formData`/`handleToggle*` state and API calls as pass 14; no new
  prop, no new permission check. **No finding.**

### Route inventory (re-enumerated by AST, not diffed)

Re-ran the AST walk rather than trusting the empty diffstat on both endpoint
files: **22** routes in `endpoints/forms.py` + **3** in `api/public/forms.py`
= **25 total**, same count as pass 14. Both files are byte-identical to pass
14 (confirmed by `git diff --stat`, empty for both), so every route's
permission dependency is unchanged: `forms.view` ×3, `forms.manage` ×17, bare
`get_current_user` ×2 (`member_lookup`, `submit_form`); the three public
routes (`GET /{slug}`, `GET /{slug}/embed-policy`, `POST /{slug}/submit`)
unchanged.

### Re-verified this pass (unchanged, all hold)

- **FORM-4** (form-definition text stored unescaped, flagged defense-in-depth
  by design) — re-grepped `dangerouslySetInnerHTML` under
  `frontend/src/components/forms/`, `pages/PublicFormPage.tsx`,
  `modules/forms/`: zero matches, unchanged.
- **FORM-12** (three submission endpoints ignore the `form_id` path segment)
  — correctness-only API-shape gap, not a security boundary; unchanged.
- BXC-1, sensitive-field sealing/row-locking, the embed `allow_embed`/
  origin-allowlist machinery, the member-lookup contact-policy gate, LIKE
  escaping (`FormsService.search_members`), and the admin CSV export (still
  a frontend `Blob` download with its own `escapeCsvCell`, not a backend
  `csv.writer` — n/a for Pitfall #15) — none of this pass's three real
  changes touch any file these findings concern; nothing regressed.

No new route, no permission string changed, no by-id query added without an
org filter, no LIKE call added without `escape=LIKE_ESCAPE_CHAR`, no new
migration on this feature's own scope files.

### Completion gate (pass 15)

| Check                                                                                                    | Result                                                            |
| -------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| `flake8==7.4.1` on `app/ tests/ alembic/`                                                                | ✅ 0 violations                                                   |
| `black==26.10.1 --check app/ tests/ alembic/`                                                            | ✅ clean, 3541 files unchanged                                    |
| `isort==9.0.2 --check-only app/ tests/ alembic/`                                                         | ✅ clean                                                          |
| `python3.13 scripts/validate_migrations.py --strict`                                                     | ✅ 844 revisions, single head `e9cf8ab7e4e4`                      |
| `python3 scripts/check_route_permissions.py --strict`                                                    | ✅ 344 routes, 0 errors, 0 warnings                               |
| `python3.13 scripts/generate_schema_docs.py --check`                                                     | ✅ `DATABASE_SCHEMA.md` up to date                                |
| `pytest tests/ -q -k "form or applicant_field or sensitive_field or embed or event_request or outreach"` | ✅ 1874 passed, 1 pre-existing environment-only skip (`py_vapid`) |
| `cd frontend && npm run typecheck`                                                                       | ✅ 0 errors                                                       |
| `cd frontend && npm run lint`                                                                            | ✅ exit 0, 0 warnings                                             |
| `npx vitest run src/components/forms src/pages/FormsPage.*.test.tsx src/hooks/useRanks.test.ts`          | ✅ 13 files, 67 tests passed                                      |

---

## Pass 14 (2026-11-21) — a date/timezone correctness fix on a shared helper, re-verified at Forms' own call site; a cosmetic StatGrid swap; 0 fixed, 0 new findings (watchdog pickup)

**Watchdog pickup:** the dedicated `/loop 30m /security-review` session
(`session_011T1ZyyLrD5HagusgK9uDw2`) remains unreachable (`ListAgents`, "No
reachable agents"). A fresh `list_pull_requests` (state=open) against
`thegspiro/the-logbook` found no `claude/security-review-*` head — PR #4520
(Feature 25, Messaging & notifications, pass 14) had already merged
(`c59bad857`) — and row 26 (Forms) was confirmed the next pending feature
directly against `PROGRESS.md`'s rotation table on a freshly fetched `main`.

**Scope:** loaded prior art (`CHECKLIST.md`, `SEC-00-cross-cutting-baseline.md`,
`docs/module-audit/forms.md` — no open `🚩`/`OPEN`/`FLAGGED` items,
`docs/app-review/forms.md` — only FORM-4, already tracked below, and this
file's passes 1-13) before touching code.

**Baseline:** pass 13's merge, PR #4234 (`8d4915078`). `git diff --stat
8d4915078..origin/main` restricted to all six declared backend scope files
(`endpoints/forms.py`, `api/public/forms.py`, `forms_service.py`,
`models/forms.py`, `schemas/forms.py`, `utils/embed_origins.py`) plus the
frontend forms/embed/public-form surface (`modules/forms/`,
`components/forms/`, `pages/PublicFormPage.tsx`, `pages/FormsPage.tsx`) shows
real content in exactly two files: `forms_service.py` (+15/-24) and
`components/forms/FormResultsPanel.tsx` (+2/-1). Every other declared file is
byte-identical to pass 13.

- **`forms_service.py`'s `_create_event_request_from_submission` — a
  date/timezone correctness fix (owner decision, 2026-11-20), not this
  feature's own commit.** The real change is in Feature 16's (Events &
  requests) own `event_request_service.py` — `lead_time_error`'s
  `preferred_date_start`/`preferred_date_end` parameters and its `now`
  parameter (renamed `today`, now a required keyword) moved from
  timezone-aware `datetime` to plain `date`, because `EventRequest.
preferred_date_start`/`preferred_date_end` are already `Date` columns
  (`models/event_request.py:132-133`) — the prior code built a
  timezone-anchored `datetime`, assigned it into a `Date` column, and the
  DB-level truncation silently dropped the anchoring the comment above it
  described, which is exactly the class of date bug CLAUDE.md's banned
  `.toLocaleDateString()`/raw-UTC-slice patterns exist to catch on the
  frontend side.
  - Forms' own file is a caller of that function, not its owner: `_parse_request_date`
    (`forms_service.py:3365-3372`) now returns `Optional[date]` (via
    `datetime.fromisoformat(...).date()`) instead of a tz-anchored
    `datetime`, and the `lead_time_error` call site
    (`forms_service.py:3444-3450`) now passes the new required
    `today=org_today(org)` keyword. Read `org_today`
    (`app/utils/org_timezone.py:132`) — it takes the already-org-scoped
    `org` object resolved earlier in the same function and returns
    `date.today()` in that organization's own timezone; no new
    client-supplied id, no new query, nothing cross-tenant.
  - Confirmed the new contract is satisfied at every caller, not assumed from
    the diff: `lead_time_error` is keyword-only on `today` with no default
    (`event_request_service.py:378-385`), so a caller that omitted it would
    raise `TypeError` outright rather than silently misbehave — `grep -n
"lead_time_error("` across `backend/app/` finds exactly the one call
    site this diff touches, and it supplies `today=` in the same hunk.
  - This is a correctness fix to a date-handling bug, the inverse direction
    of a security regression (it removes a timezone-dependent silent
    truncation, it does not weaken a check) — no finding, same disposition
    as pass 13's escaping-layer fix.
  - `event_request_service.py` itself carries a much larger delta this
    window (new `create_outreach_shift`/`complete_request_for_finalized_event`
    helpers, an `AudienceFilter`-based `send_volunteer_call` rewrite, a
    request-vs-event polymorphic `get_staffing_state`/
    `resolve_outreach_signup_role`) — all of it is Feature 16's (Events &
    requests) own declared scope, not Forms', so it is read only far enough
    to confirm Forms' own call site is correct against the new contract
    (above), matching pass 11's precedent for `follow_up_forms.py` ("Feature
    08's own future pass will own this file's full review").
- **`FormResultsPanel.tsx` (+2/-1)** — the repeated repo-wide `StatGrid`
  sweep (already documented via other features' passes) replaces a
  hand-rolled `grid grid-cols-2 gap-3 sm:grid-cols-4` wrapper around the
  number-field summary's three stat tiles with the shared
  `components/ux/StatGrid` component. Read `StatGrid.tsx` in full: a
  container-query layout helper with no data handling, no
  `dangerouslySetInnerHTML`, no new prop surface beyond `columns`/`gap`/
  `role`/`aria-label` — purely cosmetic, same class as pass 9's
  `text-yellow-700`→`-800` contrast fix and pass 12's `page-header`/
  `split-row` sweep. No finding.

### Route inventory (re-enumerated by AST, not diffed)

Re-ran the AST walk rather than trusting the empty diffstat on both endpoint
files: **22** routes in `endpoints/forms.py` + **3** in `api/public/forms.py`
= **25 total**, same count as pass 13. Both files are byte-identical to pass
13 (confirmed by `git diff --stat`, empty for both), so every route's
permission dependency is unchanged: `forms.view` ×3, `forms.manage` ×17, bare
`get_current_user` ×2 (`member_lookup`, `submit_form`); the three public
routes (`GET /{slug}`, `GET /{slug}/embed-policy`, `POST /{slug}/submit`)
unchanged.

### Re-verified this pass (unchanged, all hold)

- **FORM-4** (form-definition text stored unescaped, flagged defense-in-depth
  by design) — re-grepped `dangerouslySetInnerHTML` under
  `frontend/src/components/forms/`, `pages/PublicFormPage.tsx`,
  `modules/forms/`: zero matches, unchanged.
- **FORM-12** (three submission endpoints ignore the `form_id` path segment)
  — correctness-only API-shape gap, not a security boundary; unchanged.
- BXC-1, sensitive-field sealing/row-locking, the embed `allow_embed`/
  origin-allowlist machinery, the member-lookup contact-policy gate, LIKE
  escaping (`FormsService.search_members`), and the admin CSV export (still
  a frontend `Blob` download with its own `escapeCsvCell`, not a backend
  `csv.writer` — n/a for Pitfall #15) — none of this pass's two real changes
  touch any file these findings concern; nothing regressed.

No new route, no permission string changed, no by-id query added without an
org filter, no LIKE call added without `escape=LIKE_ESCAPE_CHAR`, no new
migration on this feature's own scope files.

### Completion gate (pass 14)

| Check                                                                                                    | Result                                                            |
| -------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| `flake8==7.4.1` on `app/ tests/ alembic/`                                                                | ✅ 0 violations                                                   |
| `black==26.10.1 --check app/ tests/ alembic/`                                                            | ✅ clean, 3382 files unchanged                                    |
| `isort==9.0.2 --check-only app/ tests/ alembic/`                                                         | ✅ clean                                                          |
| `python3 scripts/validate_migrations.py --strict`                                                        | ✅ 805 revisions, single head `1a5c18b46791`                      |
| `python3 scripts/check_route_permissions.py --strict`                                                    | ✅ 329 routes, 0 errors, 0 warnings                               |
| `pytest tests/ -q -k "form or applicant_field or sensitive_field or embed or event_request or outreach"` | ✅ 1689 passed, 1 pre-existing environment-only skip (`py_vapid`) |
| `cd frontend && npm run typecheck`                                                                       | ✅ 0 errors                                                       |
| `cd frontend && npm run lint`                                                                            | ✅ exit 0, 0 warnings                                             |
| `npx vitest run src/components/forms src/pages/FormsPage.*.test.tsx src/hooks/useRanks.test.ts`          | ✅ 13 files, 67 tests passed                                      |

---

**Watchdog pickup:** the dedicated `/loop 30m /security-review` session
(`session_011T1ZyyLrD5HagusgK9uDw2`) was unreachable (`ListAgents`, "No
reachable agents"). PR #4233 (Feature 25, Messaging & notifications, pass 13)
had already merged clean (`81093040b3d6784feb83fac8bab198a96d339c1e`, CI
green 26/26, no conflicts, no open review threads bar the usual Codex
quota-limit comment). A fresh `list_pull_requests` (state `open`) found no
PR with a `claude/security-review-*` head, and row 26 was the next pending
feature, confirmed on a freshly fetched `main`.

**Scope:** loaded prior art (`CHECKLIST.md`, `SEC-00-cross-cutting-baseline.md`,
`docs/module-audit/forms.md`, `docs/app-review/forms.md`, this file's passes
1-12) before touching code. Baseline: pass 12's merge (`12f1430d2`). `git log
12f1430d2..HEAD` on the six declared backend scope files
(`endpoints/forms.py`, `api/public/forms.py`, `forms_service.py`,
`models/forms.py`, `schemas/forms.py`, `utils/embed_origins.py`) shows real
content only in `forms_service.py` (+23/-13); the other five are
byte-identical (confirmed by `git diff --stat`, empty for all five). On the
frontend surface (`modules/forms/`, `components/forms/`,
`pages/PublicFormPage.tsx`, `pages/FormsPage.tsx`) there is real content in
`components/forms/FieldRenderer.tsx` (+6/-1, plus a new
`FieldRenderer.ranks.test.tsx`) and `pages/FormsPage.tsx` (+102/-64).

**Git-history artifact, noted rather than re-investigated (same class as
`MSG-25-messaging-notifications.md`'s `a87067dfe` note):** `git log` on
`forms_service.py` and `FieldRenderer.tsx` since the baseline attributes both
diffs only to `5787d3eda` ("Merge pull request #4057 ... Card Readers: stop
repeating a facility room's building in its name") — an unrelated PR title,
and a commit with no resolvable second parent in this shallow/grafted
history, matching every prior pass's standing note that this repository's
squashed/grafted history makes git-blame on this module's files unreliable
beyond a point. The diffs were verified by direct content reading, not by
trusting the attribution.

- **`forms_service.py` — `_create_prospect_from_submission`'s metadata/PII
  build (`forms_service.py:2614-2653`) now `html_lib.unescape()`s every
  string value of `mapped_data` before it is written into
  `ProspectiveMember.first_name`/`last_name`/`email`/`phone`/`mobile`/
  `date_of_birth`/`address_*`/`interest_reason`/`referral_source`/
  `metadata_`, per the function's own new comment: answers are HTML-escaped
  once at submission storage (`_sanitize_submission_data:393`, "HTML-escape
  to prevent stored XSS") and copying that escaped text verbatim into the
  applicant record made `O'Brien` read `O&#x27;Brien` on every pipeline
  screen and in emails — this removes that display bug by decoding exactly
  the one escaping layer that was applied.**

  Removing an escaping layer is exactly the shape of change this checklist's
  dimension 4 (injection) exists to catch, so it was traced to every place
  the now-unescaped value is later rendered, not accepted on the commit
  message:
  - **Frontend:** `grep -rn dangerouslySetInnerHTML` under
    `frontend/src/modules/membership-pipeline/`,
    `frontend/src/pages/*Prospect*`, `frontend/src/components/*rospect*` —
    zero matches. `ProspectiveMember` fields and `metadata_` (serialized as
    `metadata` — `schemas/membership_pipeline.py:443`) reach the UI as plain
    JSON and are rendered as ordinary React text children, which escape on
    their own; unescaping before storage is what makes that default escaping
    produce the right on-screen character instead of a visible entity.
  - **Email:** no Jinja2 template references `prospect`/`first_name`
    (`grep` across `backend/app/templates/` and every `*email*`/
    `*notification*` service file for a `jinja2`/`Environment(` import:
    none — this backend does not use Jinja2 for email despite
    `CLAUDE.md`'s tech-stack line; templates are the DB-backed
    `EmailTemplate` model, rendered by `EmailTemplateService.render`/
    `_replace_variables`). Read `_replace_variables`
    (`email_template_service.py:4973-5003`) in full: every `{{var}}`
    substituted into `html_body` is `html.escape()`d unless the variable name
    is in `_RAW_HTML_VARIABLES` (system-generated HTML only — logos, item
    tables — never a name field), and that escaping is independent of
    whatever escaping the value already carried. So a prospect's name
    reaching an HTML email is escaped again at the point it is embedded,
    regardless of this fix; the fix only changes what a non-HTML consumer
    (the API response, a React text node) sees.
  - **No CSV export:** `grep` for `csv`/`Blob(` scoped to
    `frontend/src/modules/membership-pipeline/**/*.tsx` and for
    `SafeCsvWriter`/`csv.writer` in `membership_pipeline_service.py`/
    `membership_pipeline.py` (the endpoint file) — no matches; this data has
    no CSV export path to re-check against Pitfall #15.

  **Conclusion:** correctness-only, as the commit describes. The escaping
  this removes was never load-bearing for anything downstream of
  `ProspectiveMember` — it was a display bug caused by double-handling one
  escaping layer meant only for the submission's own stored-XSS defense.
  No finding.

- **`FieldRenderer.tsx` — `useRanks(true, { enabled: field.field_type ===
FieldType.MEMBER_LOOKUP })`** replaces an unconditional `useRanks()` call.
  Only the `MEMBER_LOOKUP` field type's rank-formatting needs the ladder, and
  the same component renders unauthenticated on the public follow-up form
  (opened signed out from an emailed link, per Feature 08/Membership
  pipeline's own token-scoped surface noted in pass 11) — an unconditional
  call fired `GET /operational-ranks` there too, which answers 401 and the
  shared axios instance's response interceptor sends a signed-out visitor to
  `/login`, so the follow-up form could 401-redirect away from itself on load
  for fields that never needed ranks at all.

  Read `useRanks`'s own `enabled` option (`hooks/useRanks.ts:10-18,91-93`) —
  this is a pre-existing, already-documented contract (`UseRanksOptions`'s
  own docstring: "`/operational-ranks` needs a session, and a 401 from it
  sends a signed-out visitor to /login"), and its `useEffect` guards the
  fetch with `if (!enabled) return;` before any call is made — `enabled:
false` suppresses the request outright, not merely the loading UI. No new
  surface, no weakened check: this is the existing public-page escape hatch
  applied to a field renderer that had not yet used it, with a new
  `FieldRenderer.ranks.test.tsx` covering the gate. No finding.

- **`FormsPage.tsx` (+102/-64)** — a forms-review UX pass on the Create Form
  modal: `FormField`/`useFieldErrors` (CLAUDE.md's standard form-field
  pattern) replace hand-rolled labels/inputs, a client-side name-required
  check now shows an inline error and focuses the field instead of silently
  no-opping the disabled Create button (forms review F-3,
  `76fa2c8fb`/`ccr-b89290be-forms-batch3`'s merge), `maxLength={255}` mirrors
  `FormBase.name`'s existing column/schema limit client-side, and the page
  header moved to the shared `AdminPageHeader` component (the repo-wide admin
  page-header sweep, `580e7aa5d`/`aad90537c` — cosmetic, unrelated to this
  feature's own content). Same `formsService.createForm` call, same payload
  shape, no new client-supplied id, no permission change. No finding.

### Route inventory (re-enumerated by AST, not diffed)

Re-ran the AST walk rather than trusting the near-empty diff: **22** routes
in `endpoints/forms.py` + **3** in `api/public/forms.py` = **25 total**, same
count as pass 12. `endpoints/forms.py` and `api/public/forms.py` are both
byte-identical to pass 12 (confirmed by `git diff --stat`, empty for both),
so every route's permission dependency is unchanged from pass 12's
inventory: `forms.view` ×3, `forms.manage` ×17, bare `get_current_user` ×2
(`member_lookup`, `submit_form`); the three public routes
(`GET /{slug}`, `GET /{slug}/embed-policy`, `POST /{slug}/submit`) unchanged.

### Re-verified this pass (unchanged, all hold)

- **FORM-4** (form-definition text stored unescaped, flagged defense-in-depth
  by design) — re-grepped `dangerouslySetInnerHTML` under
  `frontend/src/components/forms/`, `pages/PublicFormPage.tsx`,
  `modules/forms/`: zero matches, unchanged.
- **FORM-12** (three submission endpoints ignore the `form_id` path segment)
  — correctness-only API-shape gap, not a security boundary; unchanged.
- BXC-1, sensitive-field sealing/row-locking, the embed `allow_embed`/
  origin-allowlist machinery, the member-lookup contact-policy gate, LIKE
  escaping (`FormsService.search_members`), and the admin CSV export (still
  a frontend `Blob` download with its own `escapeCsvCell`, not a backend
  `csv.writer` — n/a for Pitfall #15) — none of this pass's three real
  changes touch any file these findings concern; nothing regressed.

No new route, no permission string changed, no by-id query added without an
org filter, no LIKE call added without `escape=LIKE_ESCAPE_CHAR`, no new
migration.

### Completion gate (pass 13)

| Check                                                                                           | Result                                                |
| ----------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| `flake8 app/ tests/ alembic/` (CI's pinned 7.4.1)                                               | ✅ 0 violations                                       |
| `black --check app/ tests/ alembic/` (CI's pinned 26.10.1)                                      | ✅ clean, 3106 files unchanged                        |
| `isort --check-only app/ tests/ alembic/` (CI's pinned 9.0.2)                                   | ✅ clean                                              |
| `python3 scripts/validate_migrations.py --strict`                                               | ✅ PASSED — 756 revisions, single head `8b1cf6f55425` |
| `python3 scripts/check_route_permissions.py --strict`                                           | ✅ 305 routes, 0 errors, 0 warnings                   |
| `pytest tests/ -q -k "form or applicant_field or sensitive_field or embed"`                     | ✅ 1205 passed, 1 pre-existing skip (`pywebpush`)     |
| `cd frontend && npm run typecheck`                                                              | ✅ 0 errors                                           |
| `cd frontend && npm run lint`                                                                   | ✅ exit 0, 0 warnings                                 |
| `npx vitest run src/components/forms src/pages/FormsPage.*.test.tsx src/hooks/useRanks.test.ts` | ✅ 13 files, 67 tests passed                          |

---

## Pass 12 (2026-11-03) — true zero-delta, every scope file byte-identical to pass 11; 0 fixed, 0 new findings (watchdog pickup)

**Scope:** loaded prior art (`CHECKLIST.md`, `SEC-00-cross-cutting-baseline.md`,
`docs/module-audit/forms.md`, `docs/app-review/forms.md`, this file's passes
1-11) before touching code. The dedicated `/loop 30m /security-review` session
(`session_011T1ZyyLrD5HagusgK9uDw2`) was unreachable (`ListAgents`, "No
reachable agents"). A GitHub search (`is:pr is:open head:claude/security-review`)
returned zero results; PR #3980 (Feature 25, Messaging & notifications, pass 12) had already merged (`12f1430d2`).

**Baseline:** pass 11's merge (`a41ff44dc`, PR #3852). **Head:** `12f1430d2`.
`git diff a41ff44dc..HEAD --stat` restricted to all six declared backend
scope files (`endpoints/forms.py`, `api/public/forms.py`, `forms_service.py`,
`models/forms.py`, `schemas/forms.py`, `utils/embed_origins.py`) plus the
frontend forms/embed/public-form surface (`modules/forms/`,
`components/forms/`, `pages/PublicFormPage.tsx`) produced **no output at
all** — every one of those files is byte-identical to pass 11's head. Of
490 commits on `main` since pass 11's baseline, only one touches anything
matching `forms` by path outside this feature's own files, and it is cosmetic:
`frontend/src/pages/FormsPage.tsx` picked up a repo-wide layout sweep's
shared `page-header`/`split-row`/`StatGrid` utility classes (3 commits:
`06dec4a13`, `cf8fdae30`, `ab879fc7d`) — read the full diff, confirmed it is
purely class-name/wrapper-component substitution for responsive wrapping,
with no change to a query, a permission, a route, or any data read or sent.
No security surface. (`ScreeningForms.touchTargets.test.tsx` and
`FollowUpFormsSection.tsx`/`.test.tsx` also matched the path grep but belong
to Medical screening and Membership pipeline respectively — unrelated
"form" UI naming, not this module.)

### Route inventory (re-enumerated by AST, not diffed)

Re-ran the AST walk rather than trusting the empty diff alone: **22** routes
in `endpoints/forms.py` + **3** in `api/public/forms.py` = **25 total**, same
count as pass 11. Re-checked every dependency by grep, not by assuming
unchanged: `forms.view` ×3 (`list_forms`, `get_forms_summary`, `get_form`),
`forms.manage` ×17, bare `get_current_user` ×2 (`member_lookup`,
`submit_form`) — identical to pass 11's inventory. The three public routes
(`GET /{slug}`, `GET /{slug}/embed-policy`, `POST /{slug}/submit`) are
unchanged bytes, so pass 10/11's review of their rate-limiting, slug lookup
and embed-origin checks still holds without re-reading.

### Re-verified this pass (unchanged, all hold)

- **FORM-4** (form-definition text stored unescaped, flagged defense-in-depth
  by design — frontend never dumps it via `dangerouslySetInnerHTML`) —
  re-grepped `dangerouslySetInnerHTML` under `frontend/src/components/forms/`,
  `pages/PublicFormPage.tsx`, `modules/forms/`: zero matches, unchanged.
- **FORM-12** (three submission endpoints ignore the `form_id` path segment)
  — correctness-only API-shape gap, not a security boundary; unchanged.
- BXC-1, sensitive-field sealing/row-locking, the embed `allow_embed`/
  origin-allowlist machinery, the member-lookup contact-policy gate, LIKE
  escaping (`FormsService.search_members`), and the admin CSV export (still a
  frontend `Blob` download with its own `escapeCsvCell`, not a backend
  `csv.writer` — n/a for Pitfall #15) — none of this delta's commits touch
  any file these findings concern; nothing regressed.

No new route, no permission string changed, no by-id query added without an
org filter, no LIKE call added without `escape=LIKE_ESCAPE_CHAR`, no new
migration.

### Completion gate (pass 12)

| Check                                                                       | Result                                            |
| --------------------------------------------------------------------------- | ------------------------------------------------- |
| `flake8 app/ tests/ alembic/`                                               | ✅ 0 violations                                   |
| `black --check app/ tests/ alembic/`                                        | ✅ clean, 2869 files unchanged                    |
| `isort --check-only app/ tests/ alembic/`                                   | ✅ clean                                          |
| `python3 scripts/validate_migrations.py --strict`                           | ✅ 710 revisions, single head `6b81e95d4157`      |
| `python3 scripts/check_route_permissions.py --strict`                       | ✅ 298 routes, 0 errors, 0 warnings               |
| `pytest tests/ -q -k "form or applicant_field or sensitive_field or embed"` | ✅ 1116 passed, 1 pre-existing skip (`pywebpush`) |
| `cd frontend && npm run typecheck`                                          | ✅ 0 errors                                       |
| `cd frontend && npm run lint`                                               | ✅ exit 0, 0 warnings                             |
| `npx vitest run` (forms/embed/sensitive test files)                         | ✅ 9 files, 45 tests passed                       |

---

## Pass 11 (2026-10-30) — a small additive feature (follow-up form pre-fill) plus the email-encryption sweep's share; 0 fixed, 0 new findings (watchdog pickup)

**Scope:** loaded prior art (`CHECKLIST.md`, `SEC-00-cross-cutting-baseline.md`,
`docs/module-audit/forms.md`, `docs/app-review/forms.md`, this file's passes
1-10) before touching code. The dedicated `/loop 30m /security-review` session
(`session_011T1ZyyLrD5HagusgK9uDw2`) was unreachable (`ListAgents`, "No
reachable agents"). `search_pull_requests` (`is:open head:claude/security-review`)
returned zero results both before starting and again right before this push;
PR #3850 (Feature 25, Messaging & notifications, pass 11) had already merged
(`957aa630`).

**Ride-along:** this commit also carries the Step 0 record of PR #3850's merge,
which merged immediately before this iteration started.

Baseline: pass 10's merge (`3665a893`, PR #3775). `git log 3665a893..HEAD` on
the five backend scope files plus `app/utils/embed_origins.py` and the
frontend forms/embed surface found four non-merge commits, two of which are
repo-wide-sweep touches rather than feature work on this module:

- **`27a363f1` ("Add the Follow-up Form pipeline stage")** — Feature 08's
  (Membership pipeline) own feature, but it extends three of Forms' own
  declared files: `models/forms.py` (+22 L — a new `FormField.applicant_field`
  column, naming the `ProspectiveMember` column a follow-up-form field may
  pre-fill from and write back to), `schemas/forms.py` (+13 L), and
  `forms_service.py` (+25 L). Reviewed the diff to all three in full (not
  sampled): `applicant_field` is validated on both create and update against
  `_APPLICANT_FIELDS`, a `set` built from the model's own `APPLICANT_FIELDS`
  tuple — a client cannot name an arbitrary `ProspectiveMember` attribute,
  closing what would otherwise be an attribute-injection surface the moment
  the write-back code (`follow_up_form_service.py`, Feature 08's own file)
  reads this column to decide what to `setattr`. A field cannot be both
  `is_sensitive` and carry an `applicant_field` — `_prefill_conflict` rejects
  the combination on create and update with
  `SENSITIVE_PREFILL_REFUSED_ERROR` — which is the right rule: a sensitive
  field's answer is deliberately never written back onto a record every
  pipeline-access holder can read. The new public token-scoped surface this
  feature adds (`api/public/follow_up_forms.py`,
  `services/follow_up_form_service.py`) is Feature 08's own scope, not
  Forms', so it is not reviewed line-by-line here, but it was read enough to
  confirm it does not weaken anything Forms owns: the token is resolved by
  `ProspectFormRequest.token_hash == ProspectiveMember.hash_status_token(token)`
  (a hashed-column lookup, never a raw-token scan or Python string compare),
  every route calls `validate_ip_rate_limit` before any DB work, and every
  response sets `Cache-Control: no-store, private` / `Referrer-Policy:
no-referrer` / `X-Robots-Tag: noindex` — the same dimension-1 shape
  `CHECKLIST.md` asks of a public, unauthenticated, token-scoped route.
  Feature 08's own future pass will own this file's full review.
- **`b48d63f2`** — the repo-wide email-encryption-at-rest sweep's share of
  this feature: `Form.notification_emails` and `FormSubmission.submitter_email`
  moved from plain `JSON`/`String(255)` to `EncryptedJSON`/`EncryptedText`. A
  narrowing, not a regression.
- **`43c11090`** — the same sweep's fingerprint-matching half:
  `FormsService.search_members`' optional email matcher (gated on
  `contact_policy.show_email and not contact_policy.honor_member_choice`,
  unchanged) switched from `User.email.ilike(...)` to
  `User.email_hash.in_(email_fingerprints(query))`, since the column is now
  encrypted and can no longer support a partial `LIKE` scan. Read
  `search_members` in full, not just the diff line: the new matcher is still
  one entry in an `or_(*matchers)` list built inside a query already filtered
  on `User.organization_id == str(organization_id)` and
  `User.status.in_(ACTIVE_ACCOUNT_STATUSES)` (Pitfall #32-compliant, unchanged
  from prior passes) — it can only narrow which of the caller's own org's
  members match, never widen the result past that org or past active
  accounts.
- `7d499893` is a `main`-merge commit with no content of its own in this
  feature's scope.

### Route inventory (re-enumerated by AST, not diffed)

Both endpoint files confirmed **byte-identical** to pass 10's baseline
(`git diff 3665a893 HEAD -- backend/app/api/v1/endpoints/forms.py
backend/app/api/public/forms.py`: empty). Re-ran the AST walk anyway rather
than trusting that diff alone: **22** routes in `endpoints/forms.py` + **3**
in `public/forms.py` = **25 total**, same count and same per-route dependency
set as pass 10 — `forms.view` ×3, `forms.manage` ×17, bare
`get_current_user`/`get_optional_current_user` ×2 (`member_lookup`,
`submit_form`/`submit_public_form`), all unchanged.

### Re-verified this pass (unchanged, all hold)

- **FORM-4** (form-definition text stored unescaped, flagged defense-in-depth
  by design) — re-grepped `dangerouslySetInnerHTML` under
  `frontend/src/components/forms/`, `pages/PublicFormPage.tsx`,
  `modules/forms/`: zero matches, unchanged.
- **FORM-12** (three submission endpoints ignore the `form_id` path segment)
  — correctness-only API-shape gap, not a security boundary; unchanged.
- **BXC-1**, sensitive-field sealing/row-locking, the embed `allow_embed`/
  origin-allowlist machinery, the member-lookup contact-policy gate, LIKE
  escaping, and the admin CSV export (still a frontend `Blob` download with
  its own `escapeCsvCell`, not a backend `csv.writer` — n/a for Pitfall #15)
  — none of this pass's four commits touch a line any of these findings
  concern; nothing regressed.

No new route, no permission string changed, no by-id query added without an
org filter, no LIKE call added without `escape=LIKE_ESCAPE_CHAR`.

### Completion gate (pass 11)

| Check                                                                       | Result                                                      |
| --------------------------------------------------------------------------- | ----------------------------------------------------------- |
| `flake8 app/ tests/ alembic/`                                               | ✅ 0 violations                                             |
| `black --check app/ tests/ alembic/`                                        | ✅ clean, 2743 files unchanged (`black==26.10.1`, CI's pin) |
| `isort --check-only app/ tests/ alembic/`                                   | ✅ clean (`isort==9.0.2`, CI's pin)                         |
| `python3 scripts/validate_migrations.py --strict`                           | ✅ PASSED — 678 revisions, single head `f90b1124e6f4`       |
| `pytest tests/ -q -k "form or applicant_field or sensitive_field or embed"` | ✅ 1067 passed, 1 pre-existing skip (`pywebpush`)           |
| `scripts/check_route_permissions.py --strict`                               | ✅ 280 routes checked, 0 errors, 0 warnings                 |
| `cd frontend && npm run typecheck`                                          | ✅ 0 errors                                                 |
| `cd frontend && npm run lint`                                               | ✅ exit 0                                                   |
| `npx vitest run` (forms/embed/sensitive test files)                         | ✅ 15 files, 75 tests passed                                |

---

## Pass 10 (2026-10-27) — two substantive new features (sensitive fields, website embedding), both reviewed end-to-end; 0 fixed, 0 new findings

**Scope:** loaded prior art (`CHECKLIST.md`, `SEC-00-cross-cutting-baseline.md`,
`docs/module-audit/forms.md`, `docs/app-review/forms.md`, this file's passes
1-9) before touching code. Confirmed via `search_pull_requests`
(`is:pr is:open head:claude/security-review`) that no security-review PR was
open, and re-confirmed row 26 (Forms) as the first `⬜` row on a freshly
fetched `main` (head `02bdfb59`, PR #3768/Feature 25 already merged).

Baseline: pass 9's merge (`2d000c36`, PR #3640). Unlike several recent
passes, this one has a real, substantial delta on the module's core files —
`git log 2d000c36..HEAD` on the five backend scope files plus
`app/core/permissions.py` and the new `app/utils/embed_origins.py` shows
exactly two feature commits (plus no merge-commit noise):

- **`7ee7f1fe` ("Forms: mark a field Sensitive to encrypt its answers and
  restrict who reads them")** — a form field can be marked Sensitive; its
  answers move to a new AES-256-GCM `EncryptedJSON` column
  (`form_submissions.sensitive_data`) instead of the plain `data` JSON, and
  are served only to a new permission, `sensitive_answers.view`.
- **`90618aaa` ("Let departments embed public forms on their own websites")**
  — a published public form can be shown in an `<iframe>` on a department's
  own site at `/embed/f/<slug>`, gated by a per-form `allow_embed` flag and a
  per-department allow-list of exact `https` origins
  (`Organization.settings.forms.embed_allowed_origins`), served through a new
  public, unauthenticated `GET /{slug}/embed-policy` endpoint that nginx asks
  via `auth_request` on every load of the embed page and copies into that
  page's `Content-Security-Policy: frame-ancestors`.

Both read in full — service, schema, model, migration, nginx config and
frontend — rather than trusted from the commit message.

### Route inventory (re-enumerated by AST, not diffed)

22 routes in `endpoints/forms.py` (unchanged from pass 9's actual count — see
pass 6's correction note; no decorator added or removed this pass, confirmed
by `git diff` showing zero `@router.` lines touched in that file) + **3** in
`public/forms.py` (was 2 — the one new route is `GET /{slug}/embed-policy`,
confirmed the only `+@router.` line in that file's diff). **Total 25.**

Permission distribution, every route checked against its `Depends`:
`forms.view` ×3 (`list_forms`, `get_forms_summary`, `get_form`),
`forms.manage` ×17 (every write, plus `list_submissions`/`get_submission`/
`reprocess_submission_integrations`/`delete_submission`), bare
`get_current_user` ×2 (`member_lookup`, `submit_form` — by design, unchanged).
`public/forms.py`'s three routes (`GET /{slug}`, `GET /{slug}/embed-policy`,
`POST /{slug}/submit`) are all intentionally unauthenticated, each behind
`_rate_limit_view`/`_rate_limit_submit` (60/10 per minute per IP) — the new
embed-policy route reuses the existing view limiter rather than adding a
fourth rate-limit shape, and (submit only) honeypot + CAPTCHA, unchanged from
every prior pass.

### Sensitive fields — reviewed against all seven dimensions, no gap found

- **Namespace/wildcard escape (dimension 2, Pitfall #23's reasoning applied
  to a brand-new permission rather than a seeded rank grant):**
  `sensitive_answers.view` (`app/core/permissions.py`) is deliberately
  **outside** the `forms.` prefix — confirmed by reading `_has_permission`'s
  wildcard matching and by grep: no `DEFAULT_POSITIONS` entry and no
  onboarding checkbox writes `sensitive_answers.*` or a bare `*` to any seeded
  position, so a department's existing `forms.manage`/`forms.*` grant cannot
  reach it. Only the global `*` (System Owner) holds it out of the box,
  matching `docs/KNOWN_LIMITATIONS.md`'s new "Forms — What a Sensitive Field
  Does Not Reach" entry.
- **The reveal check is a programmatic permission check, not a route gate,
  and it is correctly placed before any response leaves the service
  boundary:** `_present_submissions` (new helper, `endpoints/forms.py:49-91`)
  is the single choke point all four submission-returning endpoints
  (`submit_form`, `list_submissions`, `get_submission`,
  `reprocess_submission_integrations`) now go through; `reveal` is computed
  from `user_has_permission(current_user, SENSITIVE_ANSWERS_VIEW.name)` at
  each of the three admin call sites and hardcoded `False` at `submit_form`
  (the submitter is not shown their own answer back — deliberate, and does
  not cost them anything they do not already have). Every reveal is audited
  (`form_sensitive_answers_viewed`, ids only — no answer text — matching
  CLAUDE.md Pitfall #33).
- **Judged by the field's current flag, not only by where the answer is
  stored (`FormsService.partition_answers`, `forms_service.py:255-275`):**
  closes the gap a write-time-only check would leave — a submission
  committed in the instant between loading the form and a flag change lands
  in plain `data`, but the response layer still treats it as sensitive by
  re-checking `sensitive_field_ids` fresh from the DB on every read. The
  residual (that one answer stays unencrypted at rest until the field is
  next toggled) is correctly left open and documented, not silently assumed
  fixed — see `docs/KNOWN_LIMITATIONS.md`.
- **Sealing an existing field uses the row-lock shape Pitfall #27 requires:**
  `_seal_existing_answers`/`_has_sealed_answers` (`forms_service.py:277-321`)
  lock the `Form` row and then every `FormSubmission` row with
  `.with_for_update()`, org-scoped on both. Un-marking a field with any
  sealed answer is refused (`SENSITIVE_UNSEAL_REFUSED_ERROR`) rather than
  decrypting into plain text — verified by reading `update_field`
  (`forms_service.py:1329-1343`) and its test
  (`tests/test_form_sensitive_fields.py`).
- **JSON-column mutation (Pitfall #12):** every write to `sensitive_data`
  (`_seal_existing_answers`, both submission-create paths' `_split_sensitive`)
  assigns a new dict, never mutates a shared reference.
- **No bypass through an integration, CSV export or anonymization:**
  confirmed `_process_integrations` and every `_process_*` processor read
  `form.fields`/the sanitized submission dict, never `sensitive_data` — the
  publish-warnings check (`forms_service.py:1105-1125`) now warns when a
  sensitive field feeds an integration, so the gap is visible to the
  `forms.manage` user publishing the form, not just documented. The frontend
  CSV export (`SubmissionViewer.tsx:202-221`) reads only `s.data`, which
  never carries a sensitive answer — confirmed by reading the function, not
  just trusting its comment, and backed by
  `SubmissionViewer.sensitive.test.tsx`'s own assertion that a sensitive
  answer never reaches the built CSV even for a viewer who can see it
  on-screen. `member_anonymization_service.py:317-327` clears
  `sensitive_data` to NULL, org-scoped, alongside the plain fields it already
  redacted. Both key-rotation scripts (`reencrypt_to_aesgcm.py`,
  `rotate_encryption_key.py`) list the column — confirmed by grep, not
  assumed from the commit message — so a key rotation does not skip it.
- **Migration (`ce541de8d3da`):** `is_sensitive` is `NOT NULL` with
  `server_default=false()` (Pitfall #2/#35 — safe on a populated table,
  nothing to backfill); `sensitive_data` is nullable `Text`. Idempotent
  (`_has_column` guard on both). **Downgrade correctly refuses** while any
  submission holds sealed data, rather than destroying it or writing it back
  out in plain text — read in full, this is the right failure direction per
  Pitfall #35's "which order fails safely" reasoning, just applied to a
  schema downgrade rather than a write race.

### Website embedding — reviewed against all seven dimensions, no gap found

- **Dimension 1 (auth coverage) — a new intentionally-public route, compensating
  controls named:** `GET /{slug}/embed-policy` (`public/forms.py:146-191`) is
  unauthenticated by design (nginx's `auth_request` cannot send credentials a
  browser holds) and sits behind the same `_rate_limit_view` (60/min/IP) every
  other public view route uses. It fails closed in both directions that
  matter: a slug that doesn't match the 12-hex pattern, a form that doesn't
  exist, a form with `allow_embed=False`, or a department with no listed
  origins all answer `'none'` (still **200 OK**, deliberately, so the embed
  page itself renders and simply refuses to be framed rather than nginx
  turning a lookup failure into a 500 that would itself be information); and
  if the backend cannot be reached at all, nginx's `auth_request` fails the
  _page_ request with 500 rather than serving the page with no
  `frame-ancestors` restriction. Read `frontend/nginx.conf`'s
  `location ~ "^/embed/f/..."` block in full to confirm this, not inferred
  from the commit message.
- **Dimension 4 (injection) — the header-injection surface a free-form stored
  list creates:** `app/utils/embed_origins.py`'s `_ORIGIN` regex (read in
  full) accepts only a lowercase `https://` scheme, host labels and an
  optional port — no space, semicolon, quote or newline can pass, so a stored
  origin cannot inject a second CSP directive or end the header early when it
  is joined with spaces and written into
  `X-Embed-Frame-Ancestors`/`frame-ancestors`. **Validated twice**, matching
  the module's own docstring: at write time
  (`FormsSettings._normalize_origins`, a `field_validator` that raises
  `ValueError` → 422 on anything that fails `normalize_embed_origin`) and
  again at read time (`valid_embed_origins`, which drops rather than raises
  on a bad stored entry — read `embed-policy`'s call site: this is so a
  value that reached the column some other way, e.g. direct DB access,
  cannot take every embedded form down, only silently fail to list itself).
  Confirmed by testing the regex against `; script-src evil`, a bare `*`, a
  `javascript:` scheme, and a path suffix — all rejected.
- **Dimension 3 (tenant isolation) — the settings write:**
  `PATCH /organization/settings/forms` is gated by
  `require_permission("settings.manage", "organization.update_settings")`,
  the identical OR-pair every other `/settings/*` sub-resource endpoint in
  `organizations.py` uses (grepped: 17 call sites) — not a newly-introduced
  broader grant. The settings merge (`OrganizationService.update_organization_settings`)
  deep-copies `org.settings` before mutating (Pitfall #12) and
  `_deep_merge_settings` replaces a list wholesale rather than merging it
  element-wise, matching the endpoint's own "the list replaces the stored
  one" docstring — confirmed by reading the merge helper, not assumed.
- **postMessage / cross-origin messaging (not in `CHECKLIST.md` by name, but
  the same injection-adjacent class):** `useEmbedHeight` posts
  `{type, slug, height}` to `window.parent` with target origin `'*'` — read
  the comment's own justification (the department may list several host
  sites, so no single target origin is correct, and the payload carries
  nothing the host page doesn't already have) and found it correct: the
  **receiving** snippet (`formEmbedSnippet.ts:21`) is the side that must
  check origin, and it does, against the app's own fixed origin plus the
  expected message `type` and `slug` — confirmed by reading the generated
  snippet text itself, not merely its test.
- **Migration (`0a8d11fcada1`):** `allow_embed` is `NOT NULL` with
  `server_default=false()` — no existing form becomes embeddable on upgrade.
  Idempotent, same `_has_column` guard shape.
- **Nginx (all three configs: `frontend/nginx.conf`,
  `infrastructure/nginx/nginx.conf`, `infrastructure/nginx/docker.conf`, read
  in full, not sampled):** the `/_embed_policy` internal subrequest location
  is marked `internal` (unreachable directly by a browser) and proxies with
  `proxy_pass_request_body off` (no client body forwarded to the policy
  check); every other page keeps `X-Frame-Options: DENY` and the embed
  location is the only one that overrides `frame-ancestors`, from a value the
  backend computed, never from a client-controlled header on the inbound
  request. The two edge-proxy configs restate HSTS specifically because a
  named location does not inherit the server block's `add_header`s —
  confirmed this is true of nginx's `add_header` inheritance model, not
  merely asserted by the comment.
- **The route is in all three registries** (`APPLICATION_PAGES.md`,
  `modules/testing/testingRegistry.ts`, `e2e/mobile-route-inventory.ts`) —
  confirmed by grep, and `scripts/check_route_permissions.py --strict` passes
  (279 routes checked, 0 errors/warnings).

### Re-verified this pass (unchanged, all hold)

- **FORM-4** (form-definition text stored unescaped, safe today — no
  `dangerouslySetInnerHTML` under `frontend/src/components/forms/`,
  `pages/PublicFormPage.tsx` or `modules/forms/`, re-grepped, zero matches) —
  still correctly flagged defense-in-depth, unchanged.
- **FORM-12** (`get_submission`/`delete_submission`/
  `reprocess_submission_integrations` ignore the `form_id` path segment) —
  re-read all three; still a correctness-only API-shape gap, not a security
  boundary (`forms.manage` is org-wide, not per-form), unchanged reasoning.
- **BXC-1** (closed at pass 5) — re-read `_condition_error`/
  `_visible_field_ids`/`_condition_matches`; still closed, nothing in this
  pass's delta touches conditional-visibility code.
- **FORM-1/2/3/5/6/7/8/9/10/11** and tenant isolation, LIKE escaping, CSV
  export (n/a for the admin-facing export per Pitfall #15 — it is a frontend
  `Blob` download, not a backend `csv.writer`, and the frontend's own
  `escapeCsvCell` already handles formula injection, pre-existing and
  unchanged) — none of this pass's two commits touch a line any of these
  findings concern; nothing regressed.

### Completion gate (pass 10)

| Check                                                              | Result                                                       |
| ------------------------------------------------------------------ | ------------------------------------------------------------ |
| `flake8 app/ tests/ alembic/`                                      | ✅ 0 violations                                              |
| `black --check app/ tests/ alembic/`                               | ✅ clean, 2695 files unchanged                               |
| `isort --check-only app/ tests/ alembic/`                          | ✅ clean (isort 9.0.2, matches CI's pin)                     |
| `python3 scripts/validate_migrations.py --strict`                  | ✅ PASSED — 663 revisions, single head `c616fa1bd492`        |
| `pytest tests/ -q -k form`                                         | ✅ 931 passed, 1 skipped (pywebpush, environment-only)       |
| `pytest` (sensitive-field + embed test files, explicit)            | ✅ 71 passed (subset of the 931 above, run individually too) |
| `scripts/check_route_permissions.py --strict`                      | ✅ 279 routes checked, 0 errors, 0 warnings                  |
| `cd frontend && npm run typecheck`                                 | ✅ 0 errors                                                  |
| `cd frontend && npm run lint`                                      | ✅ exit 0                                                    |
| `cd frontend && npx vitest run` (forms/embed/sensitive test files) | ✅ 14 files, 70 tests passed                                 |

---

## Pass 9 (2026-10-24) — three real commits since pass 8, all verified clean; 0 fixed, 0 new findings (watchdog pickup)

**Watchdog pickup:** the dedicated `/loop 30m /security-review` session
(`session_011T1ZyyLrD5HagusgK9uDw2`) was not reachable (`ListAgents` returned
no other running session). PR #3638 (Feature 25, Messaging & notifications,
pass 9) had already merged; a fresh `search_pull_requests`
(`head:claude/security-review-`, state=open) and `list_pull_requests`
(state=open) both returned no rotation PR, and `docs/security-review/PROGRESS.md`'s
rotation table confirmed row 26 (Forms) as the next `⬜` row on a freshly
fetched `main`.

**Scope:** loaded prior art (`CHECKLIST.md`, `SEC-00-cross-cutting-baseline.md`,
`docs/module-audit/forms.md`, `docs/app-review/forms.md`, this file's passes
1-8) before touching code. Baseline: pass 8's merge (`322c41fb`, PR #3458).
`git log 322c41fb..main` on the five backend scope files
(`endpoints/forms.py`, `public/forms.py`, `forms_service.py`,
`models/forms.py`, `schemas/forms.py`) shows a real, non-trivial delta this
time — three substantive commits plus one merge commit with no diff of its
own:

- **`74638250` ("fix(api): bound every numeric request field to its column
  range")** — `schemas/forms.py` only. `FormFieldBase`/`FormFieldUpdate`'s
  `min_length`/`max_length`/`min_value`/`max_value`/`sort_order` gained
  `le=INT32_MAX` (and `ge=INT32_MIN` on the two signed fields) from the new
  `app.schemas.column_bounds` constants, closing the class of unbounded
  numeric input that previously reached MySQL as a raw integer and came back
  as a generic 500 (error 1264). Pure input-tightening — strengthens
  checklist dimension 6 (abuse resistance), introduces no new exposure.
- **`0eefe3c5` ("...archive forms with submissions")** — `endpoints/forms.py`
  (+15/-4) and `forms_service.py` (+36/-10, net +22, only `delete_form`
  touched). `delete_form` now archives (`form.status = FormStatus.ARCHIVED`)
  instead of hard-deleting when the form already has submissions, so the
  cascade can no longer take a department's filed records with it; a form
  with no submissions still deletes as before. Verified, not assumed:
  - the form is still resolved through the existing org-scoped
    `get_form_by_id(form_id, organization_id)` before either branch runs —
    no new client-supplied id reaches an unscoped query;
  - the new `submission_count` query filters both `FormSubmission.form_id`
    and `FormSubmission.organization_id` — no cross-org leak in the count
    that decides archive-vs-delete;
  - `FormStatus.ARCHIVED` is not a new enum value — `models/forms.py` is not
    in this delta's diffstat at all, confirming the value already existed
    and only its use is new;
  - archived forms cannot be used to bypass the submission gate: both
    submission paths require `form.status == FormStatus.PUBLISHED`
    (`forms_service.py:1363`, the in-app path) and `get_form_by_slug`
    itself filters `Form.status == FormStatus.PUBLISHED` (`:864`), so a
    public lookup can't even find an archived form by slug — archiving
    correctly stops new submissions on both the authenticated and public
    paths, same as the pre-existing delete-blocked-by-pipeline-step branch
    it sits beside;
  - the endpoint's audit event now distinguishes `form_archived` from
    `form_deleted` with an `action` field — no reduction in what gets
    logged.
  - Correctness/data-preservation change, no security finding.
- **`8a57d069` ("Count a probationary account as a current member at every
  status gate")** — `forms_service.py` only (2 lines, `search_members`'s
  member-lookup query). Swaps `User.status == UserStatus.ACTIVE` for
  `User.status.in_(ACTIVE_ACCOUNT_STATUSES)`, the same repo-wide sweep
  CLAUDE.md Pitfall #32 and `tests/test_account_status_gates.py` govern.
  Widens the member-lookup field type's result set to include probationary
  members (a correctness fix — this module's own search was one of the
  "forty-odd" sites the commit message names), with no change to the
  existing `organization_id` filter, `ContactPolicy`-gated email handling,
  or `like_pattern()`/`escape=LIKE_ESCAPE_CHAR` usage. No finding.
- **`eef7a9ec`** — merge commit only; confirmed empty diff against the five
  scope files (it is the single commit `git log` lists beyond the three
  above, and `git diff --stat` across the full range attributes every
  changed line to one of the three).

**Frontend delta:** `git log 322c41fb..main` on `frontend/src/components/forms/`
turns up five commits, of which only two actually touch the two files in
scope (confirmed by `git diff --stat`, not the commit-list proxy, per this
file's pass-6 correction precedent):

- `FormBuilder.tsx` (3 lines) — `text-yellow-700`/`text-red-700` →
  `-800` on two field-row badges. The accessibility-contrast sweep CLAUDE.md
  already documents (2026-09-07 entry); not security-relevant.
- `SubmissionViewer.tsx` (+13/-5, plus a new 92-line
  `SubmissionViewer.delete.test.tsx`) — submission delete now goes through
  `useConfirm()` (title/message naming the submitter, "Delete submission?" /
  "Keep it") instead of deleting immediately on click, closing a Pitfall #16
  gap this specific control had (no `window.confirm` was ever used here —
  there was simply no confirmation step at all before an irreversible
  delete). The catch block also switched from a hardcoded string to
  `getErrorMessage(err, 'Failed to delete submission.')`, matching this
  codebase's standard error-surfacing pattern. Read the full diff: no new API
  call, no new client-supplied id, the delete still goes through the
  existing `formsService.deleteSubmission(formId, submissionId)` call
  unchanged. Correctness/UX hardening, not a finding.
- The other three commits in the five-commit list (`f5ddf81b`, `91862b98`,
  `75501134`) touch no file under `frontend/src/components/forms/` or
  `frontend/src/modules/forms/` once checked against the actual diffstat —
  they appear in the path-filtered `git log` only through this repository's
  squashed/grafted merge history (CLAUDE.md's standing note on why this
  module's git-blame is unreliable), not because they changed anything here.

### Re-verified this pass (unchanged, all hold)

- **Route inventory** — re-enumerated: 22 routes (20 in `endpoints/forms.py`
  - 2 in `public/forms.py`), same count as pass 8. No route added or
    removed this pass.
- All of pass 8's "Verified good" items (FORM-1/2/3/5/6/7/8/9/11/12, BXC-1,
  tenant isolation, LIKE escaping, JSON column mutation, CSV export n/a) —
  re-checked against the three real commits above; none of them touch a line
  any of these findings concern, and nothing regressed.

### Completion gate (pass 9)

| Check                                             | Result                                                 |
| ------------------------------------------------- | ------------------------------------------------------ |
| `flake8 app/ tests/ alembic/`                     | ✅ 0 violations                                        |
| `black --check app/ tests/ alembic/`              | ✅ clean, 2610 files unchanged                         |
| `isort --check-only app/ tests/ alembic/`         | ✅ clean (isort 9.0.1, matches CI's pin)               |
| `python3 scripts/validate_migrations.py --strict` | ✅ PASSED — 650 revisions, single head `a8c3b50b6d9b`  |
| `pytest tests/ -q -k form`                        | ✅ 850 passed, 1 skipped (pywebpush, environment-only) |
| `cd frontend && npm run typecheck`                | ✅ 0 errors                                            |
| `cd frontend && npm run lint`                     | ✅ exit 0                                              |

---

## Pass 8 (2026-10-20) — true zero-delta on backend scope, one out-of-scope frontend correctness fix re-verified, 0 fixed, 0 new findings

**Scope:** loaded prior art (`CHECKLIST.md`, `SEC-00-cross-cutting-baseline.md`,
`docs/module-audit/forms.md`, `docs/app-review/forms.md`, this file's passes
1-7) before touching code. Baseline: pass 7's merge (`8372581e`, PR #3374).
`git log 8372581e..HEAD` on all five backend scope files
(`endpoints/forms.py`, `public/forms.py`, `forms_service.py`,
`models/forms.py`, `schemas/forms.py`) returns **zero commits** — confirmed
by `git diff --stat` on the same five files, which is also empty. File sizes
are therefore byte-identical to pass 7: 813 L / 236 L / 3,492 L / 397 L /
471 L.

Re-verified rather than assumed from the zero diff:

- **Route inventory** — re-enumerated programmatically: 22 routes total (20 in
  `endpoints/forms.py` + 2 in `public/forms.py`), matching pass 7's count
  exactly. Auth dependency distribution: 17 × `require_permission("forms.manage")`,
  3 × `require_permission("forms.view")`, 2 × bare `get_current_user`
  (`submit_form` and `GET /member-lookup`, by design, unchanged) — the two
  public routes remain unauthenticated behind the slug regex / rate-limit /
  honeypot / CAPTCHA stack pass 5-7 already documented.
- All of pass 7's "Verified good" and "Re-verified this pass" items
  (FORM-1/2/3/5/6/7/8/9/11/12, BXC-1, tenant isolation, LIKE escaping, JSON
  column mutation, CSV export n/a) hold unchanged — there is no code delta
  for any of them to have regressed against.

**Frontend delta:** one commit touched the Forms frontend module since pass 7,
`4327cb29` ("Fix create forms that sent impossible values or lost input on
failure"), to `frontend/src/components/forms/FieldEditor.tsx` (+18 lines,
plus a new `FieldEditor.test.tsx`). It adds client-side validation rejecting
a fractional `min_value`/`max_value` on a numeric field — matching the
backend's existing integer-only storage, which already 422s a fraction
server-side — plus `step="1"` on the two number inputs and
`aria-invalid`/`aria-describedby`/`role="alert"` wiring for the new error
message. No new API call, no new client-supplied id, no change to what
reaches the server: this tightens client-side UX/accessibility around a
constraint the backend already enforced. Correctness/accessibility fix, not
security-relevant — no finding.

### Completion gate (pass 8)

| Check                                             | Result                                                 |
| ------------------------------------------------- | ------------------------------------------------------ |
| `flake8 app/ tests/ alembic/`                     | ✅ 0 violations                                        |
| `black --check app/ tests/ alembic/`              | ✅ clean                                               |
| `isort --check-only app/ tests/ alembic/`         | ✅ clean (reinstalled to CI's pinned 9.0.1)            |
| `python3 scripts/validate_migrations.py --strict` | ✅ PASSED — single head, no migration this pass        |
| `pytest tests/ -q -k form`                        | ✅ 821 passed, 1 skipped (pywebpush, environment-only) |
| `npm run typecheck`                               | ✅ 0 errors                                            |
| `npm run lint`                                    | ✅ exit 0                                              |

---

## Pass 7 (2026-10-17) — XC-1/FORM-10 fixes and a new publish-warnings route re-verified, 0 fixed, 0 new findings

**Scope:** loaded prior art (`CHECKLIST.md`, `SEC-00-cross-cutting-baseline.md`,
`docs/module-audit/forms.md`, `docs/app-review/forms.md`, this file's passes
1-6) before touching code. File sizes since pass 6: `endpoints/forms.py` 784 L
→ 813 L (+29), `public/forms.py` 236 L (unchanged, confirmed byte-identical by
full re-read), `forms_service.py` 3,317 L → 3,492 L (+175), `models/forms.py`
347 L → 397 L (+50, but a full read of the current file found nothing beyond
what passes 1-6 already described — `FieldType`, `Form`/`FormField`/
`FormSubmission`/`FormIntegration` and every FK/index/`ondelete` match the
prior description exactly; this repository's squashed/grafted megacommit
history, per CLAUDE.md, makes the file's own git-blame unreliable, so the
discrepancy is a measurement artifact from an earlier pass and not a change
this pass could locate), `schemas/forms.py` 430 L → 471 L (+41, fully
accounted for below).

Commits touching scope files since pass 6 (`git log --since=2026-10-07` on the
five scope files): `2d673132` (XC-1 fix), `f460cd48`/`51f26550` (FORM-10
feature + its org-scoping follow-up), `0ccba3d8` (new publish-warnings route),
`44d8edb6` (suggestion-box answer types — mostly out of this feature's scope,
see below), `48a163e6` (app-review B13 null-rejection fix), and four
mypy-only cleanup commits (`f5ad6018`, `51c77a9c`, `0d4d7c5a`, `62828a9e`).
Each read in full, not inferred from its message:

- **XC-1 (`2d673132`, verified fixed):** `create_form`'s inline
  `fields` had no sibling list yet to validate `condition_field_id` against,
  so a client could set it to any field id — including one on another
  organization's form — and it would persist unchecked. `create_form`
  (`forms_service.py:627-633`) now calls `_condition_error(None,
field_data.get("condition_field_id"), [])` for every inline field; passing
  an empty sibling list means any non-null `condition_field_id` always comes
  back `parent is None` → refused with "The question this field depends on is
  not on this form". Confirmed by direct read, not the commit message: the
  only way to set a field's `condition_field_id` at creation is now to leave
  it null and set it afterward via `add_field`/`update_field`, which already
  validate the id against the (now real) sibling list.
- **FORM-10 org-scoping (`51f26550`, verified fixed):** `_already_submitted`
  (`forms_service.py:1301-1329`) now filters `Form.organization_id` as well
  as `Form.id` on its row-lock, in addition to the org-scoped `form` already
  having been resolved by `get_form_by_id`/`get_form_by_slug` before this is
  called — re-confirmed at both call sites (`_create_member_submission:1341`,
  the public retry loop's `get_form_by_slug` at `:1504`). The
  `FormSubmission` lock that follows filters only `form_id` + `submitted_by`
  (not `organization_id`), which is safe because `form_id` is only ever the
  id of the already org-scoped `form` object, never a client-supplied value
  reaching this query directly.
- **FORM-10 feature (`f460cd48`, re-verified as the currently-documented
  behavior):** the in-app submit path now runs the same locked
  duplicate-submission check as the public path; an
  `allow_multiple_submissions=False` form refuses a member's second
  submission. This is the FORM-10-scope/FORM-10-builder owner decision
  pass 3-6 already tracked as the remaining hardening item — now shipped, not
  a new finding.
- **New route, `GET /{form_id}/publish-warnings` (`0ccba3d8`):** gated by
  `require_permission("forms.manage")` (`endpoints/forms.py:314-318`); the
  service method (`forms_service.py:956-982`) resolves the form through the
  org-scoped `get_form_by_id(form_id, organization_id)` (404 on a miss or a
  foreign-org id) and reads `Organization` by the caller's own
  `organization_id` — no client-supplied id reaches an unscoped query. Route
  inventory therefore grows from 21 to **22**, all 22 re-enumerated against
  their `Depends`: 20 carry `require_permission("forms.view"/"forms.manage")`,
  and `submit_form`/`GET /member-lookup` remain on bare `get_current_user` by
  design (unchanged from pass 6).
- **Suggestion-box answer types (`44d8edb6`) — mostly out of scope:** this
  commit's `suggestions.py`/`suggestion_service.py`/`suggestion_intake.py`
  changes belong to Feature 25 (Messaging & notifications — see
  `docs/COMMUNICATIONS_MODULE.md`'s suggestion-box material and
  `MSG-25-messaging-notifications.md`'s own coverage of the same feature,
  confirmed present there so this is not an orphaned surface), not Forms. Its
  only in-scope hunks are `forms_service.py` (+two "at least"/"at most"
  numeric condition operators, shared so forms' own number-field branching
  gets them too — `NUMERIC_CONDITION_OPERATORS`,
  `_condition_matches:437-449`, `_condition_error:533-537`) and
  `schemas/forms.py` (the `condition_operator` pattern extended to include
  them). Both read in full: the new comparison only ever reads
  `parent_value`/`expected` already reached through the existing, org-scoped
  `form.fields` lookup — no new client-supplied id, no new unescaped input,
  fails closed (an unparsable threshold or answer is treated as not meeting
  the rule, matching the existing unknown-operator default).
- **App-review B13 (`48a163e6`) — correctness, not security:** seven
  `FormUpdate`/`FormFieldUpdate`/`FormIntegrationUpdate` flags could be set to
  an explicit `null` (the column is nullable but the response field is a
  plain `bool`), which 500'd the form's own detail view afterward. The new
  `_reject_null` validator (`schemas/forms.py:53-69`) now 422s an explicit
  null on all seven while still letting the key be omitted — matches
  CLAUDE.md Pitfall #1's "omit vs. null vs. value" contract exactly, verified
  by reading `apply_updates`'s call sites are unaffected (validation happens
  before `apply_updates` ever sees the payload).
- **Four mypy-only commits** (`f5ad6018`, `51c77a9c`, `0d4d7c5a`,
  `62828a9e`): each hunk touching the five scope files read in full — every
  change is a type annotation, an `Optional`/`UUID | str` widening, or a
  `getattr(x, "value", x)` rewrite of an existing `hasattr` check. No
  behavior change on any path these five files expose.

### Re-verified this pass (unchanged, all hold)

- **Route inventory** — 22 routes (21 + the new publish-warnings route above),
  every one carrying `require_permission` or (by design) bare
  `get_current_user`. Both `public/forms.py` routes unauthenticated behind
  slug regex + rate limiting + honeypot + CAPTCHA — re-read the full file,
  byte-identical to pass 6's description.
- **FORM-1/FORM-2** (`_entity_in_org` gates `member_id`/`item_id`/`event_id`
  before every cross-module integration write) — unchanged.
- **FORM-3/FORM-6** (`MULTISELECT` option-membership validation;
  `_is_empty_value`) — unchanged.
- **FORM-5** (`require_authentication`/`allow_multiple_submissions`
  enforcement, cross-org 404 for an authenticated foreign-org submitter) —
  re-read `public/forms.py` in full; unchanged (`:175-186`).
- **FORM-7/FORM-9** (`safe_error_detail`/`sanitize_error_message` on every
  client-facing error path) — spot-checked via grep; no bare `str(e)`
  reintroduced.
- **FORM-8** (`apply_updates` on `update_form`/`update_field`/
  `update_integration`) — unchanged; the new `_reject_null` validators run
  before `apply_updates`, not instead of it.
- **FORM-11** (event-request `status_token` dropped from
  `integration_result`) — unchanged.
- **FORM-12** (`get_submission_by_id`/`delete_submission`/
  `reprocess_submission_integrations` ignore the `form_id` path segment,
  relying on `submission.id` + `organization_id` instead) — re-read all three
  (`forms_service.py:1615-1679`): each still filters
  `FormSubmission.organization_id`, so this remains a correctness-only gap
  (the URL's `form_id` is decorative), not a tenant-isolation one. Still
  flagged, unchanged reasoning.
- **BXC-1** (closed by pass 5's W60 same-form/cycle check) — re-read
  `_condition_error`/`_visible_field_ids`/`_condition_matches`; still closed.
- **Tenant isolation** — every by-id read/update/delete still filters
  `organization_id` or resolves through an org-scoped parent; the pass's two
  real additions (publish-warnings, numeric condition operators) introduce no
  new client-supplied id.
- **LIKE escaping** — `get_forms`/`search_members` unchanged, both still use
  `like_pattern()` + `escape=LIKE_ESCAPE_CHAR`.
- **JSON column mutation (Pitfall #12)** — unchanged; no new JSON-column
  write this pass.
- **CSV export (Pitfall #15)** — n/a, unchanged (grepped, zero matches).

### Completion gate (pass 7)

| Check                                             | Result                                                 |
| ------------------------------------------------- | ------------------------------------------------------ |
| `flake8 app/ tests/ alembic/`                     | ✅ 0 violations                                        |
| `black --check app/ tests/ alembic/`              | ✅ clean                                               |
| `isort --check-only app/ tests/ alembic/`         | ✅ clean (reinstalled to CI's pinned version)          |
| `python3 scripts/validate_migrations.py --strict` | ✅ PASSED — single head, no migration this pass        |
| `pytest tests/ -q -k form`                        | ✅ 800 passed, 1 skipped (pywebpush, environment-only) |
| `npm run typecheck`                               | ✅ 0 errors                                            |
| `npm run lint`                                    | ✅ exit 0, no warnings                                 |

---

## Pass 6 (2026-10-07) — tiny real delta (preferred-name rollout), 0 fixed, 0 new findings (watchdog pickup)

**Watchdog pickup:** the dedicated `/loop 30m /security-review` session had
merged PR #2984 (Feature 25, Messaging & notifications, pass 6) over an hour
earlier with no new `claude/security-review-*` branch or PR opened for
Feature 26 (Forms). Confirmed via `list_pull_requests` (state=open) that no
such PR existed before this pass started.

**Scope:** loaded prior art (`CHECKLIST.md`, `SEC-00-cross-cutting-baseline.md`,
`docs/module-audit/forms.md`, `docs/app-review/forms.md`, this file's passes
1-5) before touching code. File sizes since pass 5: `endpoints/forms.py` 784 L
(unchanged), `public/forms.py` 236 L (unchanged, confirmed byte-identical via
`git diff`), `forms_service.py` 3,308 L → 3,317 L (+9), `models/forms.py`
347 L (unchanged), `schemas/forms.py` 427 L → 430 L (+3). `git diff` against
pass 5's merge commit (`e2ff2d544`) on these five files, rather than the
commit-list proxy prior passes sometimes used, shows the **entire** real
delta is three hunks from one feature, "Let members go by a preferred name
on everyday screens" (`f92fbd927`):

- `forms_service.py`'s `search_members` (the `member_lookup` field-type
  lookup) now also matches `User.preferred_name` and
  `CONCAT(preferred_name, ' ', last_name)`, and returns `preferred_name`/
  `display_name` alongside the existing `full_name` in each result. Both new
  `.ilike()` calls use the same `search_term = like_pattern(query)` with
  `escape=LIKE_ESCAPE_CHAR` as the four pre-existing matchers — no new
  unescaped LIKE surface. The query itself is unchanged: still
  `organization_id`-filtered, still `UserStatus.ACTIVE`-filtered, still
  capped at `limit`. `preferred_name`/`display_name` carry no more exposure
  than the `first_name`/`last_name` already returned in the same dict.
- `endpoints/forms.py`'s `list_submissions` now falls back to
  `submission.submitter.display_name` (was `full_name`) when a signed-in
  member's `FormSubmission.submitter_name` is empty. **Checked against
  CLAUDE.md's preferred-name rule that "records of note" (signed forms and
  consents, among others) keep the legal name, not the preferred one** —
  this module's `FormCategory` enum (`models/forms.py:44-51`) is
  `safety`/`operations`/`administration`/`training`/`other`, with no
  legal/consent category, and this call site is a computed display label on
  an admin-only (`forms.manage`) submissions-list response, not a value
  written to `FormSubmission` or read back anywhere as a system-of-record
  name. It is the same "everyday screen" shape the preferred-name feature
  targets, not the signed-consent shape the rule carves out. No finding.
- `schemas/forms.py`'s `MemberLookupResult` gained the two new optional
  fields the service now populates, with a one-line comment distinguishing
  `full_name` (legal) from `display_name` (preferred) — matches the
  response, no schema/response drift.

No other commit since pass 5 touches any of the five scope files or
`frontend/src/modules/forms`/`frontend/src/components/forms` (confirmed by
`git log --since=<pass-5-merge>` on each path); three unrelated commits
("Fit the card-grid pages to mouse desktops", "Fix tablet layout problems
found auditing the card-grid pages") each touch one line of
`FormBuilder.tsx` — both are the `pointer-fine:`/`group-focus-within:`
hover-reveal CSS class sweep (Pitfall #17's sibling rule), not a logic or
data change.

### Re-verified this pass (unchanged, all hold)

- **Route inventory** — 21 `endpoints/forms.py` routes (not 22 — see
  correction below), each enumerated against its `Depends`: 19 carry
  `require_permission("forms.view")` or `require_permission("forms.manage")`;
  `submit_form` and `GET /member-lookup` carry bare `get_current_user` by
  design (any authenticated org member). Both `public/forms.py` routes
  remain unauthenticated behind slug regex + rate limiting + honeypot +
  CAPTCHA. No new route.
- **FORM-1/FORM-2** (`_entity_in_org` gates `member_id`/`item_id`/`event_id`
  before every cross-module integration write) — re-read
  `_process_equipment_assignment`, `_process_event_registration`; unchanged.
- **FORM-3/FORM-6** (`MULTISELECT` option-membership validation;
  `_is_empty_value`) — unchanged.
- **FORM-5** (`require_authentication`/`allow_multiple_submissions`
  enforcement, cross-org 404) — unchanged in `public/forms.py`.
- **FORM-7/FORM-9** (`safe_error_detail`/`sanitize_error_message` on every
  client-facing error path) — spot-checked via grep (22 call sites, same
  count as pass 5); no bare `str(e)` reintroduced.
- **FORM-8** (`apply_updates` on `update_form`/`update_field`/
  `update_integration`) — all three call sites unchanged.
- **FORM-10** (duplicate-submission check is a locking read,
  `.with_for_update()`) — unchanged.
- **FORM-12** (`get_submission_by_id`/`delete_submission`/
  `reprocess_submission_integrations` still ignore the `form_id` path
  segment) — re-read all three; still flagged, not a security boundary,
  unchanged reasoning.
- **BXC-1** (closed by W60's same-form/cycle check, per pass 5) — re-read
  `_condition_error`/`_visible_field_ids`/`_condition_matches`; still closed,
  nothing regressed.
- **Tenant isolation** — every by-id read/update/delete still filters
  `organization_id` or resolves through an org-scoped parent; the two new
  `search_members` matchers introduce no new client-supplied id.
- **LIKE escaping** — `get_forms`/`search_members`, including the two new
  matchers above, all use `like_pattern()` + `escape=LIKE_ESCAPE_CHAR`.
- **JSON column mutation (Pitfall #12)** — unchanged; no new JSON-column
  write this pass.
- **CSV export (Pitfall #15)** — n/a, unchanged (grepped, zero matches).

**Correction (route count):** passes 1-5 all stated "22 `endpoints/forms.py`
routes." A direct count of `^@router\.` decorators in the current file (784
L, confirmed unchanged across all six passes) gives **21**. Since the file
is byte-identical back to pass 1, this was a miscount carried forward
through five prior passes, not a regression or a route that was removed —
corrected here rather than re-asserted.

### Completion gate (pass 6)

| Check                                             | Result                                                         |
| ------------------------------------------------- | -------------------------------------------------------------- |
| `flake8 app/ tests/ alembic/`                     | ✅ 0 violations                                                |
| `black --check app/ tests/ alembic/`              | ✅ clean, 2027 files unchanged                                 |
| `isort --check-only app/ tests/ alembic/`         | ✅ clean (isort 9.0.2)                                         |
| `python3 scripts/validate_migrations.py --strict` | ✅ PASSED — 538 revisions, single head, no migration this pass |
| `pytest tests/ -q -k form`                        | ✅ 656 passed, 1 skipped (pywebpush, environment-only)         |
| `npm run typecheck`                               | ✅ 0 errors                                                    |
| `npm run lint`                                    | ✅ exit 0, no warnings                                         |

---

## Pass 5 (2026-10-03) — BXC-1 closed by other work; branching logic re-verified, 0 new findings

**Scope:** loaded prior art (`CHECKLIST.md`, `SEC-00-cross-cutting-baseline.md`,
`docs/module-audit/forms.md`, `docs/app-review/forms.md`, this file's passes
1-4) before touching code. File sizes since pass 4: `endpoints/forms.py` 784 L
(unchanged), `public/forms.py` 236 L (unchanged), `forms_service.py` 2,985 L
(as pass 4 left it) → 3,308 L (+323), `models/forms.py` 347 L (unchanged),
`schemas/forms.py` 424 L → 427 L (+3). `git log --since=2026-09-13` on this
module's five files shows exactly three commits: a repo-wide history
merge that touches these files only as part of an unrelated, full-tree squash
(no semantic diff to them), a date/timezone fix (`FormsService`'s "submissions
this month" count now bounded at the department's local midnight rather than
UTC, via `resolve_scheduling_timezone`/`local_day_start_utc` — a correctness
fix, not security-relevant, no client-facing data exposure or auth change),
and `4c7d69be3` ("docs(workflow-review): W60 Forms — 10 fixed, 1 flagged") —
a workflow-review pass (different rotation, functional/UX-focused) that did
the real work in this module since pass 4: full-depth conditional-visibility
("branching") support, with the backend side in `forms_service.py`
(`_condition_matches`, `_visible_field_ids`, `_condition_error`) and its
required frontend twin `frontend/src/utils/formVisibility.ts`. All five files
re-read in full this pass rather than diffed, and the W60 diff itself read in
full against the two files it touched here (`forms_service.py`,
`schemas/forms.py`).

### BXC-1 — re-verified as already closed by other work (doc correction, not a new fix)

Every prior pass (module audit through pass 4) left BXC-1 open as a
correctness-only residual: `FormField.condition_field_id` was written through
`create_form`/`add_field`/`update_field` with no same-form check, but was
judged not a security gap because it was _never dereferenced server-side_ —
only client-side rendering read it, against a soft `String(36)` reference
with no DB `ForeignKey` and no org id of its own.

Both halves of that reasoning changed under W60, for a functional reason
(closing a UX hole, not a security one), and the result closes BXC-1 as a
side effect:

- **It is now dereferenced server-side.** `_visible_field_ids`/
  `_condition_matches` walk the `condition_field_id` chain in
  `_sanitize_submission_data` and both `required`-field validators
  (`forms_service.py:218-232`, `:1151-1163`, `:1345-1357`) to decide which
  fields a hidden branch excuses from their `required` check — this is new
  server-side dereferencing of exactly the field BXC-1 was about.
- **A same-form check now exists.** `_condition_error`
  (`forms_service.py:493-528`) is called from both `add_field` (:989-992) and
  `update_field` (:1037-1043) and refuses (400) a `condition_field_id` that
  isn't a field on the same form, that names a section header, or that would
  create a cycle (self- or mutual-reference through any chain length).

Re-verified this closes the gap cleanly rather than opening a new one: every
lookup `_condition_error`/`_visible_field_ids`/`_condition_matches` perform is
against `form.fields` — a collection already reached through an org-scoped
`form` (fetched by id + `organization_id` before either function is called)
— so there is no new client-supplied id reaching an unscoped query, and no
path from a foreign-org field id to a response or a write. The old
reasoning's "never a leak or crash" conclusion still holds; it no longer
needs to, because the dangling-reference case it was defending against can't
occur any more. `docs/app-review/forms.md` (two BXC-1 notes) and
`docs/module-audit/forms.md`'s equivalent entry still describe the old,
now-superseded state; both corrected in this pass to point here rather than
carry a second, stale record of a now-closed item.

**Noted, not flagged (self-inflicted, not a new finding):** `_visible_field_ids`'s
`is_shown` recurses one call per level of a branching chain. `_condition_error`
blocks a cycle but not chain _length_, so a `forms.manage` user could in
principle build a chain deep enough to hit Python's recursion limit on their
own org's data. This needs hundreds of sequential single-field edits by
someone who already holds `forms.manage` and would only affect that user's
own organization's form — not a privilege-escalation or cross-tenant
concern, and not a realistic UI path (the builder's own field count is
nowhere near that scale in practice). Not flagged to `KNOWN_LIMITATIONS.md`;
noted here so a future pass doesn't need to re-derive it.

### Re-verified this pass (unchanged, all hold)

- **FORM-1/FORM-2** (`_entity_in_org` gates `member_id`/`item_id`/`event_id`)
  — re-read `_process_equipment_assignment`, `_process_event_registration`;
  unchanged.
- **FORM-3/FORM-6** (`MULTISELECT` option-membership validation;
  `_is_empty_value`) — intact, and `_is_empty_value`'s required-field check
  now gates on `_visible_field_ids` membership rather than the single-rule
  `_is_field_visible` at the two call sites that validate a submission
  (`submit_form`, `submit_public_form`) — confirmed this is the W60-1 fix,
  not a weakening: a field hidden by its own rule OR by an ancestor's rule is
  excused either way, matching the frontend's `getVisibleFieldIds`.
- **FORM-5** (`require_authentication`/`allow_multiple_submissions`, cross-org
  404 for a foreign-org authenticated submitter) — intact in
  `public/forms.py`.
- **FORM-7/FORM-9** (`safe_error_detail`/`sanitize_error_message` on every
  client-facing error path) — all six sites (plus the seventh,
  non-exception-shaped one from pass 2's correction) still route through one
  or the other.
- **FORM-8** (`apply_updates` on `update_form`/`update_field`/
  `update_integration`) — intact; `update_field`'s new condition-clearing
  branch (W60-3: an explicit null wipes `condition_operator`/`condition_value`
  alongside `condition_field_id`) runs _before_ `apply_updates` and does not
  bypass it.
- **FORM-10** (duplicate-submission check is a locking read,
  `.with_for_update()`, confirmed present at `forms_service.py:1332-1340`) —
  unchanged.
- **FORM-11** (event-request `status_token` dropped from the dict persisted to
  `integration_result`) — unchanged; re-grepped the file for `status_token`,
  the only hit is the comment documenting its deliberate exclusion
  (`forms_service.py:3156`).
- **FORM-12** (`form_id` path segment ignored by submission by-id ops) — still
  flagged, not a security boundary (unchanged reasoning); not re-litigated.
- **Route inventory** — all 22 `endpoints/forms.py` routes re-enumerated;
  same permission set as pass 4 (`forms.view`/`forms.manage`, with
  `submit_form` and `GET /member-lookup` on bare `get_current_user` by
  design). No new route.
- **Tenant isolation** — every by-id read/update/delete still filters
  `organization_id` or resolves through an org-scoped parent; the new
  branching code introduces no new client-supplied FK (it only ever reads
  `condition_field_id` against the current, already org-scoped `form.fields`).
- **LIKE escaping** — `get_forms`/`search_members`, unchanged, both still use
  `like_pattern()` + `escape=LIKE_ESCAPE_CHAR`.
- **CSV export (Pitfall #15)** — n/a, unchanged (grepped, zero matches).
- **JSON column mutation (Pitfall #12)** — unchanged; every write to
  `submission.integration_result`/`integration.field_mappings`/
  `progress.action_result` remains a full-value reassignment.
- **Schema validation** — `FormFieldUpdate.condition_operator` now carries the
  same `pattern="^(equals|not_equals|contains|not_empty|is_empty)$"` that
  `FormFieldCreate` already had (W60-9's tightening); `condition_value` on
  both schemas is `max_length=500`. Defense-in-depth only — `_condition_matches`
  already treated an unrecognised operator as "passes" (fail closed), so this
  closes the input-validation gap without changing runtime behavior for a
  well-formed request.

### Completion gate (pass 5)

| Check                                             | Result                                                         |
| ------------------------------------------------- | -------------------------------------------------------------- |
| `flake8 app/ tests/ alembic/`                     | ✅ 0 violations                                                |
| `black --check app/ tests/ alembic/`              | ✅ clean, 1849 files unchanged                                 |
| `isort --check-only app/ tests/ alembic/`         | ✅ clean (isort 9.0.1, matches CI's pin)                       |
| `python3 scripts/validate_migrations.py --strict` | ✅ PASSED — 508 revisions, single head, no migration this pass |
| `pytest tests/ -q -k form`                        | ✅ 623 passed, 1 skipped (pywebpush, environment-only)         |
| `npm run typecheck`                               | ✅ 0 errors                                                    |
| `npm run lint`                                    | ✅ exit 0, no warnings                                         |

---

## Pass 4 (2026-09-13) — the event-request integration leaked a bearer capability token past the permission that guards it

**Scope:** loaded prior art (`CHECKLIST.md`, `SEC-00-cross-cutting-baseline.md`,
`docs/module-audit/forms.md`, `docs/app-review/forms.md`, this file's passes
1-3, `KNOWN_LIMITATIONS.md`'s two FORM-10-related entries) before touching
code. Unlike pass 3, this module has grown substantially since the last
pass: `forms_service.py` 2,628 → 2,985 L before this pass's fix (+357;
pass 3 through pass 4 span nine commits, 2026-09-09 through 2026-09-10,
titled "Close three gaps in the public outreach request pipeline" through
"Store an aware datetime as UTC..." — a multi-round Codex-reviewed hardening
of the shared JSON-endpoint/form intake parity for event requests). `forms.py`
(784 L), `public/forms.py` (236 L), `models/forms.py` (347 L) and
`schemas/forms.py` (424 L) all match pass 3's recorded line counts exactly,
and `git log --since=2026-09-06` on each turns up no commit that actually
diffs the file (the one merge commit it names touches unrelated modules) —
confirming no change since pass 3, not merely a coincidental line-count
match. All five files were read in full this pass regardless. The
growth is concentrated entirely in `_process_event_request` and the new
`app/services/event_request_service.py` module it now imports eight helpers
from (`clamp_text_fields`, `get_pipeline_settings`, `lead_time_error`,
`normalize_request_preferences`, `parse_audience_size`, `public_daily_limit`,
`apply_default_assignee`, `send_request_notification`) — that shared service
has its own extensive dedicated review history (visible in its commit
messages) as part of the events/outreach surface, which is a different
rotation concern; this pass reviewed it only at the boundary forms_service.py
actually calls across, not as a from-scratch audit of the whole outreach
pipeline.

Re-verified every prior finding (FORM-1 through FORM-10, BXC-1) against
current code — all hold, nothing regressed. Full route inventory
re-enumerated: all 22 `endpoints/forms.py` routes still carry either
`require_permission("forms.view")` or `require_permission("forms.manage")`,
except `submit_form` and `GET /member-lookup` (bare `get_current_user`, by
design — any authenticated org member), and both `public/forms.py` routes
remain intentionally unauthenticated behind slug regex + rate limiting +
honeypot + CAPTCHA, unchanged from every prior pass.

### FORM-11 — MEDIUM — `_process_event_request`'s result carried `EventRequest.status_token`, a bearer credential, to an audience the permission model does not authorize for it — ✅ FIXED

**What:** `status_token` is a 64-character bearer credential
(`app/models/event_request.py:163`) that lets its holder view **and
self-service-cancel** an event request at the fully unauthenticated
`GET /event-requests/status/{token}` / `POST /event-requests/status/{token}/cancel`
endpoints (`app/api/v1/endpoints/event_requests.py:402-519`) — no
`organization_id` check, no permission, nothing but possession of the string.
`docs/KNOWN_LIMITATIONS.md` (the "Public portal" and "requester's status link"
entries) documents this as a **deliberate** design choice: the token is meant
to reach a requester only by a coordinator's "Copy status link" control on
the request detail panel in Events → Requests, which is gated by
`events.manage` — "nothing puts that URL in front of the requester
automatically... a coordinator hands it out." The admin-facing
`GET /event-requests/{request_id}` endpoint that also returns it
(`event_requests.py:191`) is likewise gated by `require_permission("events.manage")`.

`forms_service.py`'s `_process_event_request` (added as part of the
event-request/forms intake-parity work between pass 3 and this pass) built
its result dict as `{"success": True, "event_request_id": ..., "status_token":
event_request.status_token, "message": ...}`. That dict is what
`_process_integrations` stores verbatim into `submission.integration_result`
— the same JSON column FORM-9 (pass 2) already established is serialized to
the client by `FormSubmissionResponse`, the response model on **four**
endpoints: `submit_form` (any authenticated org member, no `forms.manage`
needed — `get_current_user` only), `get_submission`, `list_submissions`, and
`reprocess_submission_integrations` (all three gated only by
`forms.manage`). None of those four require `events.manage`.

**Where:** `app/services/forms_service.py:2842-2847` (as it stood before this
pass's fix — the `return` at the end of `_process_event_request`).

**Failure scenario:** a department grants `forms.manage` to a records clerk
who is not an events coordinator (no `events.manage`). The department has
published its request-intake form (the standard "Generate public request
form" flow) with the `event_request` integration. Any submission to it —
public or, since the direct/legacy path runs identically for the internal
`submit_form` route, an authenticated member's own submission — stores its
`status_token` on `submission.integration_result`. The clerk opens
`GET /forms/{id}/submissions` (their own permission, `forms.manage`, is
enough) and reads `status_token` for any event request in the org straight
out of the JSON body — no `events.manage` involved. With it they can open
the request's public status page and, if it is not yet in a terminal state,
call the self-service cancel endpoint and cancel a community event on the
department's calendar — a capability the permission model reserves for
`events.manage` holders, reached instead through `forms.manage`.

**Impact:** cross-permission privilege escalation within one organization
(not cross-tenant — everything here stays inside the submitting org). Same
disclosure _shape_ as FORM-9 (a value captured into `integration_result` that
was assessed as "internal" without tracing where the response schema
actually sends it) but a different, more consequential payload: FORM-9 leaked
diagnostic error text; this leaked a working bearer credential with a
destructive action (cancel) behind it, and did so past a specific,
documented access-control boundary (`events.manage`) rather than merely past
`safe_error_detail`'s sanitization.

**Fix:** dropped `status_token` from the dict `_process_event_request`
returns. Nothing else reads it from there — the coordinator still gets the
token the documented way (the request detail panel, gated by
`events.manage`), and the requester still gets it via
`send_request_notification`'s email where the department has chosen to send
one; neither of those paths goes through `submission.integration_result`.
The returned dict now carries only `success`, `event_request_id` and
`message`.

**Guard test:** `tests/test_event_request_form_intake.py::test_a_form_request_result_never_carries_the_status_token`
— asserts the full key set of `_process_event_request`'s success result is
exactly `{success, event_request_id, message}`. Verified to fail on
reintroduction (restoring the `"status_token": event_request.status_token`
line fails the test with the token value visible in the assertion diff) and
to pass with the fix in place; the file's other five tests (pre-existing,
covering auto-assignment, the deferred notification queue, and the lead-time
warning) still pass unchanged.

### FORM-12 — LOW/INFO — `get_submission`, `delete_submission` and `reprocess_submission_integrations` ignore the `form_id` path segment — 🚩 FLAGGED (not a security boundary, correctness-only)

**What:** `GET/DELETE /forms/{form_id}/submissions/{submission_id}` and
`POST /forms/{form_id}/submissions/{submission_id}/reprocess` all accept
`form_id` in the URL, but the service methods behind them
(`get_submission_by_id`, `delete_submission`,
`reprocess_submission_integrations`) filter only `submission_id` +
`organization_id` — `form_id` is never passed through or checked. A request
against the "wrong" `form_id` for a submission that belongs to a different
form in the same org still succeeds.

**Where:** `app/api/v1/endpoints/forms.py:688-784` (the three routes) calling
`app/services/forms_service.py:1226` (`get_submission_by_id`), `:1275`
(`delete_submission`), `:1241` (`reprocess_submission_integrations`) — none
of the three accepts or uses a `form_id` parameter.

**Why this is not a security boundary today:** `forms.manage` is an
org-wide, not per-form, permission — the same holder can already reach any
submission on any form in the org via `list_submissions` with the correct
`form_id`, so reaching the same row through a mismatched `form_id` in the
path grants no privilege beyond what the permission already carries. This is
a URL-correctness gap (a form_id that does not describe what is actually
returned/deleted/reprocessed), not an access-control one.

**Disposition:** flagged rather than fixed. Adding the filter is
low-complexity, but it is a behavior change (a previously-200 request with a
mismatched `form_id` would start 404ing) that this task's scope excludes from
an unreviewed drive-by fix — left for a future pass or an explicit product
call on whether that response should change. Not mirrored to
`KNOWN_LIMITATIONS.md`: it carries no owner-facing risk or decision, only an
API-shape nit.

### Re-verified this pass (unchanged, all hold)

- **FORM-1/FORM-2** (`_entity_in_org` gates `member_id`/`item_id`/`event_id`)
  — re-read `_process_equipment_assignment`, `_process_event_registration` in
  full; both still validate in-org before the write.
- **FORM-3** (`MULTISELECT` option-membership validation) — intact.
- **FORM-4** (form-definition text stored unescaped) — still correctly left
  unescaped at storage; re-confirmed no `dangerouslySetInnerHTML` anywhere
  under `frontend/src/components/forms/`, `pages/PublicFormPage.tsx`, or
  `modules/forms/` (grep, zero matches).
- **FORM-5** (`require_authentication`/`allow_multiple_submissions` enforced
  on public submit, cross-org 404 for a foreign-org authenticated submitter)
  — intact in `public/forms.py` and `submit_public_form`.
- **FORM-6** (`_is_empty_value`).
- **FORM-7/FORM-9** (`safe_error_detail`/`sanitize_error_message` on every
  client-facing error path) — re-read all four integration processors and
  `_process_integrations`'s two exception handlers; every one still routes
  through one or the other, never raw `str(e)`.
- **FORM-8** (`apply_updates` on `update_form`/`update_field`/
  `update_integration`).
- **FORM-10** (the public duplicate-submission check is a locking read,
  `.with_for_update()`, not a plain `SELECT`) — re-read
  `_create_public_submission` in full; the fix and its documenting
  docstring are unchanged. The sibling gap it noted — the authenticated
  `submit_form` path enforces no `allow_multiple_submissions` check at all —
  is unchanged and remains a product-scope question, not a defect; still
  correctly recorded only in `KNOWN_LIMITATIONS.md`, not re-litigated here.
  The companion `KNOWN_LIMITATIONS.md` entry (no form-builder control writes
  `allow_multiple_submissions` at all, so it defaults `True` and is
  unreachable from the UI) is also unchanged — re-confirmed by grepping
  `frontend/src` for the field: still only the type declaration, test
  fixtures, and `PublicFormPage.tsx`'s read of it to decide whether to offer
  "Submit Another Response".
- **BXC-1** (`FormField.condition_field_id` — soft reference, never
  dereferenced server-side) — unchanged in `models/forms.py`.
- **Tenant isolation** — every by-id read/update/delete across forms,
  fields, integrations, and submissions filters `organization_id` or
  resolves through an org-scoped parent; the new `_process_event_request`
  code path was checked against this too — it stamps `organization_id` from
  `submission.organization_id` (server-derived, never client input) on the
  `EventRequest` it creates, and takes no client-supplied FK id at all (every
  field is free text or server-derived), so it introduces no FORM-1/FORM-2
  shaped cross-org write risk. `is_public` (the flag gating the
  `accept_public_requests`/daily-cap checks added since pass 3) is likewise
  derived server-side from `submitted_by is None`, never from client input
  or the URL.
- **LIKE escaping** — `get_forms`/`search_members`, unchanged, both still use
  `like_pattern()` + `escape=LIKE_ESCAPE_CHAR`.
- **`search_members` email disclosure** — unchanged, still gated on
  `ContactPolicy`.
- **JSON column mutation (Pitfall #12)** — every write to
  `submission.integration_result`, `integration.field_mappings`, and
  `progress.action_result` in this module is a full-value reassignment
  (`submission.integration_result = results`, etc.), never a mutated shared
  reference behind a shallow copy; unchanged from pass 2's finding.
- **CSV export (Pitfall #15)** — n/a, this module has no CSV/spreadsheet
  export surface (grepped for `csv`/`SafeCsvWriter`, zero matches).
- **Capacity/locking (Pitfall #27)** — the one capacity-style check in this
  module's own code is FORM-10's duplicate-submission lock, re-verified
  above. The event-request daily cap (`daily_cap_exceeded`, an atomic Redis
  `INCR`) is not a row-lock pattern and lives in `event_request_service.py`,
  outside this feature's file set.

### Completion gate (pass 4)

| Check                                             | Result                                                                                                |
| ------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `flake8 app/ tests/ alembic/`                     | ✅ 0 violations                                                                                       |
| `black --check app/ tests/ alembic/`              | ✅ clean, 1586 files unchanged                                                                        |
| `isort --check-only app/ tests/ alembic/`         | ✅ clean (isort 9.0.1, matches CI's pin)                                                              |
| `python3 scripts/validate_migrations.py --strict` | ✅ PASSED — 443 revisions, single head, no migration this pass                                        |
| `pytest tests/ -q -k form`                        | ✅ 482 passed, 1 skipped (pywebpush, environment-only)                                                |
| `pytest tests/` (full suite)                      | ✅ 12,448 passed, 21 skipped (all environment-only: pywebpush, Docker, opt-in API-contract), 0 failed |
| `tsc --noEmit` (`npm run typecheck`)              | ✅ 0 errors                                                                                           |
| `npm run lint`                                    | ✅ exit 0, no warnings                                                                                |

---

## Pass 3 (2026-09-06) — duplicate-submission check used a stale REPEATABLE READ snapshot

**Scope:** loaded prior art (`CHECKLIST.md`, `SEC-00-cross-cutting-baseline.md`,
`docs/module-audit/forms.md`, `docs/app-review/forms.md`, this file's passes 1-2)
before touching code. Confirmed file sizes are effectively unchanged since pass
2: `endpoints/forms.py` 784 L (was 768 — the `+16` is `require_authentication`/
`allow_multiple_submissions`/cross-org enforcement already recorded under
FORM-5's "resolved 2026-08-27" note, not new code this pass),
`public/forms.py` 236 L (unchanged), `forms_service.py` 2,628 L (was 2,601 — the
`+27` is the same FORM-5 enforcement plus the event-request lead-time/timezone
handling already covered by other reviews), `models/forms.py` 347 L and
`schemas/forms.py` 424 L (both unchanged). All five files were re-read in full
this pass rather than diffed, since `git log` on this branch's history does not
cleanly show line-level provenance for a squash-merged file. Re-verified every
prior finding (FORM-1/2/3/4/5/6/7/8/9, BXC-1) against the current code — all
hold as previously recorded; nothing regressed.

### FORM-10 — MEDIUM — The "one submission per member" duplicate check is a stale-snapshot race, not a real lock — ✅ FIXED

**What:** `submit_public_form` enforces `allow_multiple_submissions=False` by
locking the `Form` row (`with_for_update()`) and then querying for a prior
`FormSubmission` from the same `submitted_by`. The row lock serializes the two
requests correctly, but the duplicate-check query itself was a **plain**
`SELECT` — and under InnoDB/MariaDB's default REPEATABLE READ, a plain SELECT
always answers from the snapshot taken at the transaction's _first_ read, not
from whatever is current when the statement runs. That first read is
`get_form_by_slug()`, called both by the `public/forms.py` endpoint before
`submit_public_form` is even invoked and again inside it — i.e. before the
lock section runs at all. Acquiring the `Form` row lock afterward does not
refresh that snapshot (this is precisely CLAUDE.md Pitfall #27's "the row is
locked and the count is stale anyway").

**Where:** `app/services/forms_service.py`, `submit_public_form` (the
duplicate-check block immediately after the `with_for_update()` lock on
`Form.id`).

**Failure scenario:** an authenticated member double-clicks a "submit" button
wired to a form with `allow_multiple_submissions=False` (or two devices/tabs
submit within the same instant). Request A locks the `Form` row, finds no
prior submission (correctly — none exists yet), inserts, and commits,
releasing the lock. Request B then acquires the same lock, but its duplicate
check runs against **B's own snapshot**, taken at B's `get_form_by_slug()`
call before A ever committed — so B does not see A's row and also inserts,
producing two submissions from one member on a form whose entire point is to
forbid that (double a stipend claim, double an equipment self-assignment
request, etc., depending on the form's integration).

**Fix:** made the duplicate-check query itself a locking read
(`.with_for_update()`), matching the FAC-45/MSG-13 precedent already
established elsewhere in this codebase for exactly this class of bug — a
locking read is guaranteed to see the latest committed data regardless of the
transaction's own snapshot, unlike a plain SELECT.

**Guard test:** `tests/test_forms_service.py::TestConcurrentDuplicateSubmissionCheck`
— two genuinely independent sessions (`database_manager.session_factory()`,
not the auto-rollback `db_session` fixture) submit to the same
`allow_multiple_submissions=False` form as the same member via
`asyncio.gather`, and asserts the winner-agnostic invariant that exactly one
submission succeeds. Verified fail-before (reliably reproduces 2 successful
submissions on the unpatched query, every run — the staleness is a guaranteed
property of REPEATABLE READ semantics, not a timing coin-flip) / pass-after.

**Note:** the equivalent authenticated (non-public) `submit_form` path enforces
no `allow_multiple_submissions` check at all — only the public path does. This
mirrors the existing FORM-5 scope (that finding, and its 2026-08-27 fix, both
concern the public-submission policy specifically) and every prior pass has
treated `allow_multiple_submissions` as a public-form policy. Whether it
should also gate repeat submissions on the authenticated `/forms/{id}/submit`
endpoint is a product-scope question (what does "multiple submissions" mean
for an internal member form, e.g. a recurring training acknowledgment?), not a
verifiable defect — flagged rather than guessed at.

### Re-verified this pass (unchanged, all hold)

- **FORM-1/FORM-2** (`_entity_in_org` gates `member_id`/`item_id`/`event_id`
  before every cross-module integration write) — read `_process_equipment_assignment`,
  `_process_event_registration` in full; both still validate in-org before
  the write, and event registration additionally checks `attendance_is_finalized`
  before creating an RSVP.
- **FORM-3** (`MULTISELECT` option-membership validation) — intact in
  `_sanitize_submission_data`.
- **FORM-4** (form-definition text stored unescaped) — still correctly left
  unescaped at storage (the React renderer text-renders it; escaping at
  storage would double-escape on display). No renderer change since pass 2.
- **FORM-5** (`require_authentication`/`allow_multiple_submissions` enforced,
  plus the cross-org 404 for an authenticated submitter from a different org)
  — `public/forms.py:submit_public_form` and the service method both still
  enforce this.
- **FORM-6** (`_is_empty_value` — a required field needs a real value).
- **FORM-7/FORM-9** (`safe_error_detail`/`sanitize_error_message` on every
  client-facing error path, including `integration_result`) — re-read all
  four integration processors and `_process_integrations`'s two exception
  handlers; every one routes through `safe_error_detail` or
  `sanitize_error_message`, never raw `str(e)`.
- **FORM-8** (`apply_updates` on `update_form`/`update_field`/`update_integration`).
- **BXC-1** (`FormField.condition_field_id` — soft reference, no FK, never
  dereferenced server-side, org-scoped only via the parent form) — confirmed
  unchanged in `models/forms.py`; still correctly left flagged, not fixed.
- **Tenant isolation** — every by-id read/update/delete across forms, fields,
  integrations, and submissions filters `organization_id` or resolves through
  an org-scoped parent; `_entity_in_org` is the shared helper for
  submitter-mapped FKs. No new endpoint or write path since pass 2.
- **LIKE escaping** — `get_forms` and `search_members` both use
  `like_pattern()` + `escape=LIKE_ESCAPE_CHAR` on every `ilike()` call,
  including the `func.concat()` name matcher.
- **`search_members` email disclosure** — gated on `ContactPolicy`, matching
  the directory's own visibility rules; unconditional email matching only
  when the policy discloses it unconditionally.

### Completion gate (pass 3)

| Check                                             | Result                                                    |
| ------------------------------------------------- | --------------------------------------------------------- |
| `flake8 app/ tests/ alembic/`                     | ✅ 0 violations                                           |
| `black --check app/ tests/ alembic/`              | ✅ clean (after reformatting the new test file)           |
| `isort --check-only app/ tests/ alembic/`         | ✅ clean                                                  |
| `python3 scripts/validate_migrations.py --strict` | ✅ passed (no migration this pass)                        |
| `pytest tests/ -q -k form`                        | ✅ 436 passed, 1 skipped (pywebpush, environment-only)    |
| `pytest tests/` (full suite)                      | ✅ 11,472 passed, 21 skipped (environment-only), 0 failed |
| `tsc --noEmit` / `eslint .`                       | n/a — no frontend file touched this pass                  |

---

## Pass 2 (2026-08-31) — `integration_result` leaked raw exception text to the client

**Backend:** `app/api/v1/endpoints/forms.py` (768 L, 22 endpoints, unchanged
since pass 1), `app/api/public/forms.py` (236 L, unchanged),
`app/services/forms_service.py` (2,601 L, unchanged size — six sites patched
in place), `app/models/forms.py` (347 L), `app/schemas/forms.py` (424 L) —
both read in full this pass, unchanged since pass 1.
**Frontend:** `components/forms/SubmissionViewer.tsx`, `pages/FormsPage.tsx` —
read to confirm exploitability of the finding below; not modified.
**Migrations:** none.

### Scope

Full end-to-end re-read of `forms.py`, `public/forms.py`, `forms_service.py`,
`models/forms.py`, and `schemas/forms.py` — every route, every service method,
the full model and schema layer (not sampled). File sizes match pass 1 exactly
(768 L / 236 L / 2,601 L / 347 L / 424 L), which confirms nothing in this
module has changed since PR #1908 merged four days ago. Re-verified every
pass-1 finding and every still-open module-audit/app-review finding against
current code — all hold, no drift. One new finding, from tracing where
`integration_result` (not the `(result, error)` tuple FORM-7 already covers)
actually surfaces.

### Route inventory (re-verified, unchanged from pass 1)

All 22 `endpoints/forms.py` routes carry either
`require_permission("forms.view")` or `require_permission("forms.manage")`,
except `submit_form` and `GET /member-lookup`, which use bare
`get_current_user` — any authenticated org member, by design: submitting a
form and looking up a member for a form's `member_lookup` field both need only
being signed in, not an admin permission. Both `public/forms.py` routes
(`GET /{slug}`, `POST /{slug}/submit`) are intentionally unauthenticated,
gated by slug regex (12 hex, anti-traversal) + per-IP rate limiting
(60/min view, 10/min submit, with lockouts) + honeypot fake-success + (submit
only) CAPTCHA. Unchanged from pass 1.

### Findings

#### FORM-9 — LOW-MED — Integration-processor exceptions leaked raw driver/exception text via `integration_result` — ✅ FIXED

**What:** three prior review passes (module-audit iteration 13, app-review
pass 1, and this doc's own pass 1) all classified the six
`except Exception as e:` sites inside `_process_integrations` and its four
`_process_*` integration handlers as "internal diagnostics... not
client-facing", on the reasoning that `_process_integrations` itself returns
`None`. That reasoning addressed the wrong return value. The dict those
`except` blocks build is written to `submission.integration_result` (a JSON
column), and `FormSubmissionResponse` — the `response_model` on `submit_form`,
`get_submission`, `list_submissions`, and
`reprocess_submission_integrations` — declares
`integration_result: Optional[Dict[str, Any]]` and serializes that ORM
attribute straight into the JSON response body. Confirmed this is actually
rendered, not merely reachable: `SubmissionViewer.tsx:395-396` prints
`result.error` verbatim on screen for any `forms.manage` admin viewing a
submission, and `submit_form`'s own response — no elevated permission
required, any authenticated org member can call it — carries the same field
in its JSON body even though the current SPA does not render it back to the
submitter after posting.
**Where:** `app/services/forms_service.py` —
`_process_integrations` (two `except` blocks, one per direct/legacy
integration path, originally lines ~1387 and ~1425),
`_process_membership_interest` (~1854, message field),
`_process_equipment_assignment` (~2187), `_process_event_registration`
(~2301), `_process_event_request` (~2485).
**Failure scenario:** a form has an `equipment_assignment` integration. A
member submits it, and something in the write path throws (a DB constraint
error inside `InventoryService.assign_item_to_user`, or any other exception —
the same applies to the RSVP write in `_process_event_registration` and the
`EventRequest` insert in `_process_event_request`). The raw exception text —
potentially naming a table or column — lands in
`submission.integration_result["equipment_assignment"]["error"]` and is
returned verbatim: immediately, in the `submit_form` response to the
submitting member, and later to any `forms.manage` admin who opens the
submission in `SubmissionViewer`.
**Impact:** same disclosure class as FORM-7 (raw internals reaching a
client), reached through a field FORM-7's own fix never touched. Audience is
broader on the write side (any authenticated org member via `submit_form`)
and narrower on the read side (`forms.manage` admins via
`get_submission`/`list_submissions`/`reprocess`). Never reaches an anonymous
caller — `PublicFormSubmissionResponse`, the public submit endpoint's
response schema, does not carry `integration_result` at all.
**Fix:** all six sites now build the error text with `safe_error_detail(e)`
(already imported in this file for the FORM-7 fix) instead of `str(e)` / an
f-string interpolating `e`. `safe_error_detail` passes through only a
"safe"-looking `ValueError`/`PermissionError` message and returns a generic
fallback for everything else — a `RuntimeError`/`IntegrityError`/
`OperationalError`, the realistic failure modes here, always gets the
fallback — while still logging the real exception server-side either way, so
nothing is lost for debugging.

**Correction (2026-08-31, on PR #2085 itself):** Codex caught that this fix
missed a seventh site with the same shape. `_process_equipment_assignment`
doesn't only reach the `except Exception as e:` block above — its normal
success path also reads `assignment, error = await
InventoryService.assign_item_to_user(...)`, and that method (`inventory_
service.py`) never raises on failure; it catches internally and returns
`(None, str(e))`. The `if error: return {"success": False, "error": error}`
branch that follows returned that raw string untouched, bypassing the
`except`-block sanitizer entirely because no exception ever propagates up to
it. Since `error` here is already a plain string (not an `Exception`
instance), `safe_error_detail(e)` doesn't apply — fixed by routing it through
`sanitize_error_message()` (`app/core/utils.py`), the sibling helper this
codebase already uses for exactly this shape (`inventory.py`'s own
`assign_item_to_user` caller does the same). Added
`test_equipment_assignment_processor_sanitizes_returned_error`, verified to
fail on reintroduction, alongside the original except-block test.

### Verified good ✅ (re-confirmed this pass, unchanged since PR #1908)

- FORM-1/FORM-2 (`_entity_in_org` validates `member_id`/`item_id`/`event_id`
  against the submission's org before any cross-module integration write) —
  intact.
- FORM-3 (`MULTISELECT` option-membership validation), FORM-6
  (`_is_empty_value` — presence isn't enough, a required field needs a real
  value), FORM-8 (`apply_updates` on `update_form`/`update_field`/
  `update_integration`) — all intact.
- FORM-5 (`require_authentication`/`allow_multiple_submissions` enforced on
  public submit, cross-org 404 for an authenticated foreign-org submitter, a
  locked race-safe duplicate check via `SELECT ... FOR UPDATE` on the form
  row) — intact, exactly as pass 1 described.
- Tenant isolation (XC-3): every by-id form/field/integration/submission
  read/update/delete resolves through the org-scoped `get_form_by_id` or
  filters `organization_id` directly — unchanged.
- LIKE search (`get_forms`/`search_members`): both use `like_pattern()` with
  `escape=LIKE_ESCAPE_CHAR` (Pitfall #25) — unchanged.
- Public surface: slug regex, rate limits + lockouts, honeypot fake-success,
  `member_lookup` stripped from the public GET, org always derived from the
  form (never client input), CAPTCHA on submit — unchanged.
- Schema layer (`schemas/forms.py`, read in full this pass): `_enum_check`
  rejects an out-of-set `category`/`status`/`field_type`/`target_module`/
  `integration_type` with a 422 rather than letting it reach the ENUM column
  (FORM2-1) — unchanged.
- Models (`models/forms.py`, read in full this pass): the one
  `ondelete="SET NULL"` column (`FormSubmission.submitted_by`) is
  `nullable=True` (Pitfall #2); every JSON-column write in the service is a
  full-value reassignment (`integration.field_mappings = new_mappings`,
  `submission.integration_result = results`, `progress.action_result = {...}`)
  rather than a mutated shared reference behind a shallow copy — Pitfall #12
  does not apply anywhere in this module.

### Still open — no product decision, unchanged

- FORM-4 (form-definition text stored unescaped, safe today because the React
  renderer never uses `dangerouslySetInnerHTML`) — re-verified, still
  deliberately flagged defense-in-depth rather than fixed (escaping at
  storage would double-escape at render).
- BXC-1 (`FormField.condition_field_id` — a soft, never-dereferenced
  client-side visibility reference with no same-form check) — re-verified,
  still a correctness-only residual.

### Schema & migration notes

None — the fix is a `str(e)` → `safe_error_detail(e)` substitution at six
call sites, no model or column change.

### Guard tests added

`tests/test_forms_service.py::TestIntegrationProcessorsSanitizeErrors` (3
tests) — asserts a processor exception never reaches `integration_result`
verbatim. One exercises the real `_process_equipment_assignment` code path
(mocks only `InventoryService.assign_item_to_user`, not the processor
itself, so the method's own `_entity_in_org` checks and dict-building run for
real); two exercise `_process_integrations`' own direct- and legacy-path
`except` blocks directly. Verified to fail on reintroduction: reverting any
one `safe_error_detail(e)` back to `str(e)` fails the corresponding test with
the injected sensitive string visible in the assertion diff; restoring it
passes.

### Completion gate (pass 2)

| Check                                                                 | Result                                                                                                |
| --------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `flake8 app/ tests/ alembic/`                                         | clean                                                                                                 |
| `black --check app/ tests/ alembic/`                                  | clean (1 file needed `black` once, applied; clean on re-check)                                        |
| `isort --check-only app/ tests/ alembic/`                             | clean (isort 8.0.1 present, matches CI's pin)                                                         |
| `python3 scripts/validate_migrations.py --strict`                     | PASSED — 394 revisions, single head, no migration this pass                                           |
| backend tests, scope (forms/event_request/membership/inventory/event) | 1273 passed, 1 skipped (pre-existing, unrelated — optional `pywebpush` dep)                           |
| backend tests, full suite                                             | 9303 passed, 22 skipped (pre-existing environment-only skips: Docker, pywebpush, API-contract opt-in) |
| `tsc --noEmit` / `eslint .`                                           | n/a — no frontend file changed (`SubmissionViewer.tsx` read only, to confirm exploitability)          |

---

## Pass 1 (2026-08-27)

**PR:** [#1908](https://github.com/thegspiro/the-logbook/pull/1908)

**Backend:** `app/api/v1/endpoints/forms.py` (768 L, 22 endpoints),
`app/api/public/forms.py` (236 L, public view/submit), `app/services/forms_service.py`
(2,601 L), models `app/models/forms.py`.
**Frontend:** not reviewed this pass — backend only, per rotation scope.
**Migrations:** none — every fix this iteration is service-layer only.

### Scope

This module already carries thorough prior coverage — a module audit
(iteration 13, FORM-1 through FORM-7) and a 4-pass app-review
(`FORM2-1`/`FORM2-2`, plus re-verification passes). Read `forms.py`,
`public/forms.py`, and `forms_service.py` directly in full (moderate total
size, ~3,600 L, with deep existing coverage — not fanned out to parallel
agents). Re-verified every prior finding against current code and focused
extra attention on what's grown since: `forms.py` 752→768 L (+16, the new
`reprocess_submission_integrations` endpoint), `public/forms.py` 209→236 L
(+27, the `require_authentication`/cross-org submitter checks below),
`forms_service.py` 2,290→2,601 L (+311, primarily a new `event_request`
integration type and its supporting label maps/processor).

### Verified good ✅ (re-confirmed, not re-derived)

- **FORM-1/FORM-2** (`_entity_in_org` validates `member_id`/`item_id`/`event_id`
  against the submission's org before any cross-module integration write):
  intact in `_process_equipment_assignment` and `_process_event_registration`.
  `_process_event_registration` also gained an attendance-finalization check
  since the last pass (blocks registering to a closed event via the form path)
  — reviewed, correctly org-scoped, not a security-relevant change.
- **FORM-3** (`MULTISELECT` option-membership validation): intact in
  `_sanitize_submission_data`.
- **FORM-6** (`_is_empty_value` — a required field needs a real value, not just
  a present key): intact, used identically in both `submit_form` and
  `submit_public_form`.
- **FORM-7** (`safe_error_detail` on all client-facing service returns, so the
  unauthenticated public submit path never leaks raw SQL/driver text): intact
  across every method reviewed.
- **FORM2-1** (enum fields validated via `_enum_check`, not raw `str`): intact
  in the schema layer (not re-read this pass — no growth there).
- **Tenant isolation**: every by-id form/field/integration/submission
  read/update/delete still resolves through the org-scoped `get_form_by_id`
  or filters `organization_id` directly (`get_submission_by_id`,
  `get_submissions`, `update_integration`, `delete_integration`). XC-3 clean.
- **`_validate_field_mappings`**: still rejects any `field_mappings` key that
  isn't a real field id on the form, unchanged.
- **LIKE search**: `get_forms`/`search_members` still use `like_pattern()` with
  `escape=LIKE_ESCAPE_CHAR` (Pitfall #25) throughout.
- **Public surface**: slug regex (12 hex, anti-traversal), 60/min view + 10/min
  submit rate limits with lockouts, honeypot fake-success, `member_lookup`
  stripped from the public GET, org derived from the form (never client
  input) — all unchanged.

### FORM-5 — re-verified as already resolved (doc correction, not a new fix)

Every prior pass (module audit through app-review pass 4) left FORM-5 flagged:
_"`require_authentication`/`allow_multiple_submissions` not enforced on public
submit — needs a product decision."_ Re-reading the current code, both are now
correctly enforced:

- `public/forms.py`'s `submit_public_form` endpoint rejects (401) an anonymous
  submission when the form requires authentication **or** disallows repeat
  submissions (the latter needs a stable identity to check against — an IP or
  client-supplied email is trivially bypassed, which is exactly the reasoning
  the code comment gives).
- A new cross-org guard sits alongside it: an **authenticated** submitter whose
  own org doesn't match the form's org gets a 404 (not a 403, so a foreign-org
  member can't distinguish "form doesn't exist" from "form belongs to another
  org").
- `forms_service.py`'s `submit_public_form` enforces `allow_multiple_submissions
= False` server-side with a **locked, race-safe** duplicate check (`SELECT
... FOR UPDATE` on the form row before checking for a prior submission by the
  same `submitted_by` — the Pitfall #27 shape, already correctly applied here).

This is a real product decision that was made and shipped correctly since the
last review pass — not something this iteration did. `docs/module-audit/forms.md`
and `docs/app-review/forms.md` both still listed FORM-5 as open (only
`KNOWN_LIMITATIONS.md` had already been corrected, 2026-08-17); both updated
in this pass to mark it resolved and point here.

### New surface reviewed (event_request integration + reprocess endpoint)

- **`event_request` integration type** (`_process_event_request`, new since
  the last pass): creates an `EventRequest` record for coordinator review.
  Unlike the equipment/event-registration integrations, it has **no
  submitter-supplied FK to another module's row** — every field is either
  free text (contact name/email/phone, description) or server-derived
  (`organization_id` from the form's own org). No FORM-1/FORM-2-shaped
  cross-org write risk exists here structurally. `int(mapped_data["audience_size"])`
  raising `ValueError` on a non-numeric value is caught by the method's own
  `except Exception` and surfaces only in the internal (never client-returned)
  `results` dict — same class FORM-7 already covers.
  **Correction (pass 2, 2026-08-31):** the "never client-returned" half of
  this note was wrong — see FORM-9 above. The `results` dict is persisted to
  `submission.integration_result`, which the response schema does return to
  the client. The `int()` cast itself was never the risk (it fails closed,
  caught by the surrounding `except`); the exception text it produced was.
- **`reprocess_submission_integrations`** (new endpoint + service method):
  re-runs `_process_integrations` for an existing submission. The submission
  fetch filters both `id` and `organization_id`; integration processing reuses
  the same `_entity_in_org`-guarded processors as the original submit path —
  no separate validation to get wrong.

### Findings

#### FORM-8 — LOW — Three update methods used blind `setattr` loops instead of `apply_updates` — ✅ FIXED

**What:** `update_form`, `update_field`, and `update_integration` all applied
their update payload with a hand-rolled `for key, value in data.items():
setattr(obj, key, value)` loop. All three endpoints already call
`model_dump(exclude_unset=True)`, so an explicit null against a NOT NULL
column (`Form.name`, `FormField.label`/`field_type`,
`FormIntegration.target_module`/`integration_type`) reached `commit()` and
raised an unhandled `IntegrityError` — caught by the method's own
`except Exception`, so the client saw a generic `safe_error_detail()` message
rather than a crash, but a confusing one ("something went wrong" instead of
"name cannot be empty").
**Where:** `app/services/forms_service.py` — `update_form`, `update_field`,
`update_integration`.
**Fix:** all three now route through `apply_updates`, matching this
rotation's established pattern — a null against a NOT NULL column now returns
a specific, fast-failing 400 instead of reaching the database at all. Guard
tests added for all three (clears a nullable field; rejects null against the
NOT NULL column).

### Confirmed still open — nothing needing a product decision

- **FORM-4** (form-definition text stored unescaped, safe today because the
  React renderer never uses `dangerouslySetInnerHTML`) — re-verified
  unchanged, still deliberately not "fixed" by escaping at storage (would
  double-escape on display). Remains flagged defense-in-depth.
- **BXC-1** (`FormField.condition_field_id` — a soft, never-dereferenced
  client-side visibility reference with no same-form check) — re-verified
  unchanged, still a correctness-only residual per the prior pass's reasoning
  (rejecting it wrong would break legitimate two-phase form-builder saves).
- **MAIL-4-shaped policy items** — n/a to this module.

### Schema & migration notes

None — every fix is service-layer only, no model or column changes.

### Guard tests added

- `tests/test_forms_service.py`: `TestUpdateForm`, `TestUpdateField`,
  `TestUpdateIntegration` (new) — each asserts a nullable field clears on an
  explicit null and a NOT NULL column rejects one with a clean error rather
  than an unhandled exception.

### Completion gate (pass 1)

| Check                                                 | Result                  |
| ----------------------------------------------------- | ----------------------- |
| `flake8` (changed files)                              | clean                   |
| `black --check` (changed files)                       | clean                   |
| `isort --check-only` (changed files)                  | clean                   |
| `python3 scripts/validate_migrations.py --strict`     | PASSED (no migrations)  |
| backend tests, scope (forms/event-request/membership) | 64/64 passed            |
| backend tests, full suite                             | 8922 passed, 22 skipped |
