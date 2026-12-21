# Security Review — Documents & Legal

**Prefix:** `DOC` · **Iteration:** 10 · **Reviewed:** 2026-08-26 (pass 1), 2026-08-27 (pass 2), 2026-09-02 (pass 3), 2026-09-08 (pass 4), 2026-09-14 (pass 5), 2026-09-16 (pass 6), 2026-10-06 (pass 7), 2026-10-13 (pass 8), 2026-10-15 (pass 9), 2026-10-18 (pass 10), 2026-10-23 (pass 11), 2026-10-26 (pass 12), 2026-10-29 (pass 13), 2026-11-01 (pass 14), 2026-11-06 (pass 15), 2026-11-19 (pass 16), 2026-11-24 (pass 17, PR [#4670](https://github.com/thegspiro/the-logbook/pull/4670) — corrected here from "(this PR)"), 2026-11-29 (pass 18, PR [#4768](https://github.com/thegspiro/the-logbook/pull/4768) — corrected here from "#PR-pending"), 2026-12-03 (pass 19, watchdog pickup, PR [#4875](https://github.com/thegspiro/the-logbook/pull/4875) — corrected here from "(this PR)"), 2026-12-04 (pass 20, PR [#4934](https://github.com/thegspiro/the-logbook/pull/4934) — corrected here from "(this PR)"), 2026-12-10 (pass 21, PR [#5126](https://github.com/thegspiro/the-logbook/pull/5126) — corrected here from "(this PR)"), 2026-12-20 (pass 22) · **PR:** #1821 (original), fixes landed in #1826 (pass 1 follow-up), (this PR) (pass 2), #2187 (pass 3), #2411 (pass 4), #2559 (pass 5), #2611 (pass 6), #2962 (pass 7), #3160 (pass 8), #3262 (pass 9), #3431 (pass 10), #3579 (pass 11), #3734 (pass 12), #3816 (pass 13), #3913 (pass 14), #4103 (pass 15), #4440 (pass 16), [#4670](https://github.com/thegspiro/the-logbook/pull/4670) (pass 17), [#4768](https://github.com/thegspiro/the-logbook/pull/4768) (pass 18), [#4875](https://github.com/thegspiro/the-logbook/pull/4875) (pass 19), [#4934](https://github.com/thegspiro/the-logbook/pull/4934) (pass 20), [#5126](https://github.com/thegspiro/the-logbook/pull/5126) (pass 21), pass 22 (this PR)

---

## Pass 22 (2026-12-20, watchdog pickup) — modest real delta: upload commit-ordering fix and a suspended-officer pass-down gap, both already landed; 0 new findings, 1 guard test added for an uncovered fix

**Step 0.** This iteration ran in an isolated git worktree, dispatched by the
parent watchdog session (the dedicated `/loop 30m /security-review` session
was reported unreachable, consistent with every prior pickup in this log). A
fresh `gh api "repos/thegspiro/the-logbook/pulls?state=open&per_page=100"`,
filtered to `claude/security-review-*` heads, returned zero results. PR #5481
(Feature 09, Medical screening, pass 22) had already merged into `main` as
`55ef216d7c`, confirmed `state: closed, merged: true` via `gh api
repos/thegspiro/the-logbook/pulls/5481`. Row 09 was still `✅ (pending this
PR's merge)` in `PROGRESS.md`'s table; corrected to plain `✅` in that file's
own working tree, riding along in this PR per the established convention
(this PR touches `docs/security-review/PROGRESS.md` for exactly that reason,
beyond the feature its title names). Row 07 (Users & organizations) was found
stale the same way — left over from PR #5445, which two earlier iterations'
own narrative said had been corrected but the table edit never actually
landed — and corrected to plain `✅` too, as a bookkeeping slip rather than a
recordable event. Row 10 (Documents & legal) was confirmed the next `⬜` row
and became this iteration's work.

**Baseline.** `74d80b8324` (PR #5126's merge, pass 21's own head — this
file's own header had pass 21's PR still as "(this PR)", never filled in
after merge; found via `git log --all --oneline --grep "security(documents"
-i` and corrected in the header above, the same slip every recent pass has
hit and fixed for its predecessor). Confirmed an ancestor of the current
`origin/main` (`55ef216d7c`) via `git merge-base --is-ancestor`. 1648 commits
between baseline and head.

**Scope:** unchanged — the fourteen declared backend files, `member_documents.py`/
`document_provenance.py` (absorbed pass 16/17), the frontend tree
(`DocumentsPage.tsx`, `legal/LegalPage.tsx`, `modules/documents/`,
`components/documents/`).

**Delta since pass 21.** `git diff --stat 74d80b8324..origin/main` across
every declared file: a real but modest delta, confined to three files —
`documents.py` (+6/−5), `documents_service.py` (+85/−6, all of it the new
`commit` keyword argument on `create_document`, not a logic change to any
other method), `print_document_service.py` (+7/−6), plus
`admin_only_folder_digest.py` (+8/−3, below). Every other of the fourteen
backend files, both frontend scope areas, and every migration filename
matching `document`/`legal`/`folder` are byte-identical to pass 21 (checked
directly, not inferred from an empty `git diff --stat` on a directory as a
whole). `git diff --diff-filter=A --name-only` against the baseline, filtered
for `document`/`legal`, found no new backend file (the ten hits are all
training-video production assets with "documents" in a guide name, unrelated
to this feature).

- **`documents.py` / `documents_service.py` — a cross-feature upload
  commit-ordering fix (`75ceca080`, "Keep an upload's stored file once its
  rows have committed"), read in full rather than taken on the commit
  message's word.** `upload_document` used to call `create_document`, which
  committed and refreshed internally; a failure in the audit-log call or the
  `attach_document_names` enrichment immediately afterward — still inside the
  same `try` as the file write — triggered the `except` branch's
  `file_storage.delete_quietly(file_path)`, deleting a file whose document
  row had **already committed**, leaving a row that pointed at nothing. The
  fix gives `create_document` a keyword-only `commit=False` that flushes
  instead of committing; `upload_document` now calls it inside the `try`,
  commits explicitly on the next line (still inside the `try`, so a failure
  at or before the commit still rolls back and deletes the file), and moves
  `db.refresh(document)` and everything after it — the audit log, the name
  enrichment — **outside** the `try`, so nothing past the commit can trigger
  the delete. Verified this is the actual effect by reading
  `DocumentsService.create_document`'s new docstring and body directly: with
  `commit=False` it only `self.db.add()`s and `await self.db.flush()`s,
  returning before any commit/refresh. The same commit applied this pattern
  to seven other upload paths outside this feature's scope (apparatus,
  facility, self-report, training-record, prospect-document), all sharing
  one root cause — not re-derived here, only this feature's own two call
  sites (`documents.py`'s `upload_document`; no second create path in this
  feature uses `create_document` with a stored file). No new query, no
  change to any permission or org-scoping check on either side of the
  commit — this is a data-integrity fix (an orphaned row pointing at a
  deleted file, not the reverse direction Pitfall #1/DOC-1 cover), not an
  access-control one. `tests/test_document_delete_files.py` and
  `tests/test_documents_access.py` (both pre-existing, re-run below) exercise
  `create_document` and still pass, confirming the default (`commit=True`)
  behavior every other caller relies on is unchanged.
- **`print_document_service.py` — a suspended shift officer no longer reads
  a shift's pass-down notes off the printed roster (`58de5b3847`, "Let a
  department choose what a suspension blocks", #5328; owner decision
  2026-12-16).** `_may_see_pass_down`'s shift-officer branch now also
  requires `not is_suspended(viewer)`. Read against the canonical source it
  mirrors: `scheduling.py`'s own `_is_shift_officer` (used by
  `_authorize_handoff_access`, which gates the actual
  pass-down-read endpoint) already returns `False` for a suspended user, with
  its own comment stating the same rule this fix brings `_may_see_pass_down`
  into line with — "a suspended member keeps the seat on the record but not
  the authority it carries." Before this fix, a suspended officer could not
  reach the handoff endpoint directly, but the printed shift roster — a
  separate code path that re-derives the same access rule rather than calling
  `_is_shift_officer` — still handed them the same text on paper, so the
  restriction Feature 15's own endpoint enforced had a second, unguarded
  door. Confirmed no other re-implementation of this rule exists in this
  feature's two print-path files (`grep -n "shift_officer_id"` in both:
  one other hit, a display-only officer-name lookup with no authorization
  effect). **No standing finding — this was a real, now-closed gap, but it
  was fixed by the feature that introduced the suspension concept (Feature
  07/PR #5328), not left open by this one**, so it is recorded here as
  closed rather than opened as DOC-33.
  - **Gap found and fixed this pass: no test asserted it.** `58de5b3847`
    changed `print_document_service.py` but added no test under
    `tests/test_print_documents.py` (confirmed: `git show 58de5b3847 --stat`
    touches no test file in this feature). The five existing pass-down tests
    cover the shift-manager, shift-officer, rostered-crew, declined-assignment
    and everyone-else cases, but none with a suspended viewer — a
    security-relevant behavior change with no regression test, the exact gap
    CLAUDE.md Pitfall #37 exists to close. **Fixed:** added
    `test_a_suspended_shift_officer_does_not_see_the_pass_down` to
    `tests/test_print_documents.py`, and extended the `_viewer()` test
    factory with `status`/`deleted_at` fields (`is_suspended`'s own inputs),
    defaulting both to the non-suspended values every existing test already
    assumed, so none of the other 60 tests in the file changed behavior. Run
    red first: with the guard temporarily reverted to its pre-fix form (the
    `and not is_suspended(viewer)` clause removed), the new test failed with
    `AssertionError: assert 'Pass-down' not in [None, 'Crew (1)',
'Pass-down']`; restoring the real file made it pass, and the full file
    (61 tests) still passes.
- **`admin_only_folder_digest.py` (+8/−3) — a cross-feature notification-review
  fix (`3a51cc1ede`, "Fix review findings from #5153 and #5146: digest/report
  org, partial-batch history, store test sender, waiver pre-check", #5185),
  read for this feature's own slice only.** Two independent changes, both
  correctness rather than access-control: (1) `EmailService(organization=
organization)` is now constructed once outside the per-recipient loop
  (previously a bare `EmailService()` per iteration), so the digest actually
  uses the organization's configured sender settings rather than silently
  falling back to the default on every send; (2) `await db.commit()` now
  runs unconditionally at the end of the function rather than only
  `if sent_total:` inside that branch, so the `MessageHistory` row(s)
  `EmailService.send_email` writes for a _failed_ attempt are no longer
  rolled back when the scheduler's own session closes without committing —
  confirmed by reading the new trailing comment and `_record_digest`'s own
  gate (still `if sent_total:`, unchanged), so the digest-sent stamp's
  semantics are untouched; only the failure audit trail's durability
  changed. No new query, no change to who receives the digest or what it
  names (still `documents.manage`-eligible admins named by
  `_admin_only_folder_recipients`, org-scoped, unchanged from pass 20's
  review).

**Re-enumeration (AST, not inherited from pass 21's count).** Fresh
`ast.parse` walk (decorator-by-decorator, script in this pass's own scratch
directory, not a diff read) over the four endpoint files: `documents.py` 17 /
`station_documents.py` 2 / `legal_documents.py` 7 = 26, + `api/public/legal.py`
1 = **27 routes, unchanged** from pass 21. Every route in `documents.py`/
`legal_documents.py` carries a `require_permission(...)` dependency, matching
the sensitivity of its data (reads on `documents.view`/the legal OR-list,
writes on `documents.manage`/`legal.publish`); `station_documents.py`'s two
routes carry only `get_current_user` and both remain in
`tests/permissionless_route_baseline.txt` (re-confirmed present, unchanged —
a self-scoped, caller-supplied check-sheet render/print with nothing
persisted); `api/public/legal.py`'s one route is rate-limited
(`_rate_limit_legal`), the intentional public surface. `check_route_permissions.py
--strict`: 366 total application routes repo-wide, 0 errors, 0 warnings.

**No migration in this window touches `document_folders`, `documents`,
`legal_documents`, or `legal_document_revisions`** — every migration filename
added since baseline was checked individually; none matches.

**No CSV/spreadsheet export exists in this feature** (checklist §4, CLAUDE.md
Pitfall #15) — re-confirmed: no `csv.writer`/`SafeCsvWriter` call anywhere in
the four declared backend files, `documents_service.py`, or the two files
touched this pass. **N/A**, not silently skipped.

**Standing findings — none open.** Re-confirmed against
`docs/KNOWN_LIMITATIONS.md`: DOC-9 and DOC-31 remain closed (both `✅
RESOLVED`). DOC2-24/DOC2-25/DOC2-28 (app-review's own owner-decision items,
all three now recorded as owner-decided 2026-12-16 in `KNOWN_LIMITATIONS.md`,
not yet built) are app-review's, not security-review's, per every prior
pass's same note.

**One scope-home question settled, not a finding.**
`SEC-00-cross-cutting-baseline.md` flags `app/services/instructor_erasure.py`
(verified good ✅ there) as a candidate to fold into either this feature's
declared scope or Feature 18 (Training extended)'s, "whichever a future pass
decides is the better home." Read its own 120 lines directly rather than
deciding by name alone: it rewrites `EventTemplate.training_details`,
`TrainingSession.instructor` and `TrainingRecord.instructor` — three
Training-domain models, none of them `Document`/`DocumentFolder` — and is
called only from Feature 07's anonymization/permanent-delete paths, never
from anything in this feature's own files. Its subject is training
attribution text, not a stored file or folder, so it is Training's, not
Documents': recorded here so Feature 18's own pass can claim it without
re-litigating the choice, and so this feature's rotation row does not grow
to cover a file nothing in it imports.

**0 fixed-in-this-feature's-own-code, 2 already fixed elsewhere (re-verified,
not re-reported as open), 1 guard test added, 0 new findings.** Every
security-relevant line in this delta was already sound on inspection or was
closed by the commit that introduced the gap; the one coverage gap found
(the untested suspension guard) is now closed by this pass's own test.

### Completion gate (pass 22)

| Check                                                                                                 | Result                                                                                   |
| ----------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `flake8 app/ tests/ alembic/` (`flake8==7.4.1`, CI's pin)                                             | ✅ 0 violations                                                                          |
| `black --check app/ tests/ alembic/` (`black==26.10.1` via `python3 -m black`, CI's pin)              | ✅ all files unchanged                                                                   |
| `isort --check-only app/ tests/ alembic/` (`isort==9.0.2`, CI's pin)                                  | ✅ clean                                                                                 |
| `python3 scripts/validate_migrations.py --strict`                                                     | ✅ 928 revisions, single head `3c12c630ac5a`, no fork                                    |
| `python3 scripts/check_route_permissions.py --strict`                                                 | ✅ 366 routes, 0 errors, 0 warnings                                                      |
| Scoped backend tests (`-k "document or legal"`, incl. this pass's new `test_print_documents.py` case) | ✅ 850 passed, 1 pre-existing environment-only skip (`py_vapid` not installed), 0 failed |
| `cd frontend && npm run typecheck`                                                                    | ✅ clean                                                                                 |
| `cd frontend && npm run lint`                                                                         | ✅ clean (0 problems)                                                                    |

### Next

Feature 11 (Inventory), once this PR merges.

---

## Pass 21 (2026-12-10) — real delta: filed minutes made downloadable/previewable, a sandboxed HTML preview, queued/retried backing-file cleanup, and HEIC-upload conversion — all independently traced, 0 fixed, 0 new findings

**Step 0.** `gh api repos/thegspiro/the-logbook/pulls -X GET -f state=open -f
per_page=100` filtered to `claude/security-review-*` returned zero results,
checked at the start of this iteration and again immediately before this
pass's own PR. Feature 09 (Medical screening, pass 21, PR #5121) had already
merged (`03fe0dcf0`); row 10 (Documents & legal) was confirmed the next `⬜`
row in `docs/security-review/PROGRESS.md`.

**Baseline.** `git log --all --oneline --grep "security(documents" -i` finds
`d2c5ed87d` (PR #4934's merge, pass 20's own head — this file's own header
corrected pass 20's PR number from "(this PR)" in the same edit as this
section, per the established convention) as the newest hit before this pass,
confirmed an ancestor of the current `HEAD` (`36d8b1434`). 1481 commits
between baseline and head.

**Scope:** unchanged from pass 20 — the fourteen declared backend files plus
`member_documents.py`/`document_provenance.py`, the frontend tree
(`DocumentsPage.tsx` and siblings, `legal/LegalPage.tsx`,
`modules/documents/`), and `components/documents/`.

**Delta since pass 20.** `git diff --stat d2c5ed87d..HEAD` across every
declared file: **528 insertions / 158 deletions across 12 files** — a real
delta, not the zero- or near-zero deltas of the last several passes.
`member_documents.py` and `document_provenance.py` are byte-identical to pass
20; every change is in `documents.py` (+120/−… across the upload and download
paths), `documents_service.py` (+155/−…, the file-deletion queue),
`print_document_service.py` (+39, a station check-sheet rendering fix),
`models/document.py` (+49, generated-HTML sizing) and `schemas/documents.py`
(+6), plus five frontend files.

All of this delta is covered by `docs/app-review/documents.md`'s own **pass 8**
(2026-12-05) and **pass 9** (2026-12-10) — but three of the commits in the
diff are **not** in either pass's declared scope list, because they landed on
`main` through a separate branch after app-review's pass 9 branch point even
though two of the three were authored earlier the same day (confirmed with
`git merge-base --is-ancestor <commit> <app-review-pass-9-commit>`, which
returns false for all three). Every commit was read directly against the
current code, not inherited from either review:

- **Commits already in app-review's declared scope, re-traced here rather
  than taken on their word:** `b218e9bf6` (filed minutes downloadable),
  `44f0db0ac`/`00e901f38` (the preview's sandbox), `099030003` (generated-HTML
  sizing), `6b2c14883`/`f8535844b` (queued file cleanup), `f05393259`
  (table-fit wrap). See the five focus areas below — each re-derives its own
  conclusion from the code, not from either prior review's write-up.
- **Three commits not in app-review's pass 9 scope list, reviewed here for
  the first time:**
  - **`74dbb5fe3` — HEIC upload conversion extended to Documents.** Owner
    decision of 2026-12-09: `FileStorageService.photo_for_storage` converts a
    detected `image/heic`/`image/heif` upload to a metadata-free JPEG before
    anything is written. Traced the full path: the original bytes are
    malware-scanned (`reject_if_malicious`) **before** `heic_to_jpeg` runs (a
    signature hidden in HEIC metadata is still seen), the conversion itself
    runs in a child process (`heic_to_jpeg`'s own docstring: libheif is native
    code a crafted file can crash) bounded by the path's `max_bytes`, and the
    converted JPEG is scanned **again** inside `store_bytes` → `check()` — so
    the ledger, hash, size and detected type all describe the file actually
    kept, never the client's claimed type. `without_heic(rules)` is applied
    to what gets stored, so a HEIC that somehow skips conversion is refused
    outright rather than written (the same safety property the November
    waiver-photo path already had, now shared via one `HEIC_TYPES`
    definition). No new attack surface: HEIC is parsed off the request path
    that already accepted JPEG/PNG/WebP/GIF, under the same scan.
  - **`31546db60` — upload order changed: read/scan/convert before the
    folder is resolved.** `upload_document` now calls
    `storage.prepare_upload` (read, malware-scan, HEIC-convert) before
    `get_folder_by_id`/`general_folder`, instead of after. Checked whether
    this reorders past the permission check: it does not — `require_permission
("documents.manage")` is a `Depends()` on the route itself, evaluated by
    FastAPI before the handler body runs either way. The only behavior change
    is that a bad `folder_id`'s 404 now costs one wasted file preparation
    first (a cost paid by an already-authenticated, already-permissioned
    caller); the fix's own stated purpose — not holding the system-folder
    locks `general_folder`'s first-run path takes for the 10–25s a HEIC
    conversion can take — reduces lock-hold time rather than extending it, and
    the one-time-folder-creation path was already a locking read guarded
    against the race (Pitfall #27), re-confirmed unchanged in this delta.
  - **`80af386d5` — an unnamed upload is now named from the kept file, not
    the raw upload.** Before, a blank-name upload was named from
    `file.filename` resolved _before_ `prepare_upload` ran, so a converted
    `IMG_1234.HEIC` was listed and searchable as `IMG_1234.HEIC` while its
    stored bytes were `IMG_1234.jpg` — a cosmetic/data-integrity bug, not an
    access-control one (the name is a display/search field, never used to
    resolve a path or a permission). The fix names from
    `prepared.original_name` (the converter's `_jpeg_name`, a simple
    stem-plus-`.jpg` string with no uploader-controlled path segments) only
    when no name was given, and `_resolve_document_name` still enforces the
    255-character cap and uses `safe_download_filename` for truncation either
    way. No injection surface: `name` is stored as a DB column value and
    never interpolated into a file path or shell command.

**Deep-dive re-verification of the checklist's focus areas, independent of
either prior review's conclusions:**

- **Generated-document download — new code path, traced fully (checklist
  §3, §4, §5).** `download_document` (`documents.py`) now serves a generated
  document (filed minutes, a property-return letter) that carries
  `content_html` and no `file_path`. `Document.generated_file_bytes()`
  returns a UTF-8-BOM-prefixed byte string; the endpoint streams it with
  `media_type="text/html"`, `Content-Disposition: attachment` (so a browser
  downloads rather than navigates to it) and an explicit
  `Content-Security-Policy: sandbox` response header — belt-and-suspenders
  with the preview's own iframe sandbox below, since this is the same bytes
  served two ways. The ACL gate is identical to the uploaded-file branch:
  `get_document_by_id` (org-scoped query) then `can_access_document`
  (folder-ACL, fail-closed), checked **before** either branch runs, so a
  `documents.view` holder without folder access gets the same 404 whether the
  row is an upload or a generated document. The filename still goes through
  `download_names.descriptive_filename` and is percent-encoded
  (`quote(filename, safe='')`) into an RFC 5987 `filename*=UTF-8''...` header
  value — a document named with a `"` or CRLF cannot break out of the header.
  `Document.download_size`'s SQL expression (a `case()` matching the Python
  property's own branching, byte for byte: `document_type == GENERATED` **and**
  no `file_path` **and** non-empty `content_html`) was checked against the
  Python property directly rather than assumed consistent — same predicate,
  same `octet_length` for the UTF-8 byte count on both sides, same `+
len(BOM_UTF8)`.
- **The sandboxed preview iframe (checklist §4, §5) — read the actual
  rendered attributes, not the commit message.** `DocumentPreview.tsx`:
  `sandbox="allow-popups allow-popups-to-escape-sandbox"` — no
  `allow-scripts`, `allow-same-origin`, `allow-forms`, or
  `allow-top-navigation` anywhere in the string (grepped the literal
  attribute value, not inferred). The `srcDoc` is wrapped with a
  `<meta http-equiv="Content-Security-Policy" content="default-src 'none';
style-src 'unsafe-inline'; img-src data:">` and `<base target="_blank">`,
  both frontend-authored, not reflecting any part of the document's
  own content, so a filed minutes document cannot inject a competing
  `<base>` or override the CSP meta tag by including its own (the wrapper's
  tags are prepended once, outside whatever `html` contains, and a
  document-supplied `<meta http-equiv="Content-Security-Policy">` later in
  the same document does not relax an earlier, stricter one — browsers apply
  the most restrictive CSP meta tag present). `allow-popups-to-escape-sandbox`
  only permits a same-document `target="_blank"` anchor to open as an
  ordinary top-level tab (implicit `noopener`, app-wide
  `strict-origin-when-cross-origin` referrer policy); it grants no script or
  same-origin capability to the iframe itself. Documents can only ever
  contain HTML the app itself generated (minutes publishing, property-return
  letters) — `DOCUMENT_FILE_RULES` has no `text/html` entry, so an uploaded
  file can never reach this branch at all, confirmed by re-reading the rules
  dict directly. **One pre-existing LOW UX item, already recorded by
  app-review and not re-litigated as a security finding:** a document that
  happened to contain an in-page `#` anchor would also be sent to a new tab
  by the blanket `<base target="_blank">`; filed minutes and property
  returns contain none today, so this is latent, not exploitable, and stays
  an app-review open item.
- **Queued, retried backing-file deletion (checklist §5, Pitfall #36) — read
  `pending_file_deletions.py` end to end, not only the call sites.**
  `_queue_document_files` enqueues a row per confined file path in the
  caller's own transaction (so a delete that's refused or rolls back queues
  nothing), `_remove_queued_files` runs `pending_file_deletions.process`
  right after commit in a `begin_nested()` savepoint (a failure there rolls
  back only the row-resolution savepoint, not the already-committed delete),
  and the module's own docstring claim — "safe to run twice" — holds up
  under reading: rows are claimed `FOR UPDATE SKIP LOCKED` (so the
  immediate post-commit call and the hourly `PendingFileDeletionSweep`, or
  two sweep workers under the no-Redis fallback, never double-work one row),
  every write is a Core statement whose affected-row count decides which run
  resolved it, and `member_files.referenced_elsewhere` is re-checked before
  every delete so a file another live row still names is kept rather than
  removed out from under it. `_queue_document_files` still confines every
  path through `file_storage.resolve(..., organization_id,
StorageArea.DOCUMENTS)` before queuing (DOC-24's boundary, unchanged) and
  logs-and-skips (never deletes) a path that fails to resolve inside it. The
  companion commit (`f8535844b`) that snapshots `actor_id`/`actor_username`
  before the delete call is correct for a subtle reason worth recording: the
  cleanup's own commit/rollback inside `_remove_queued_files` can expire
  `current_user` as an ORM instance, so reading `current_user.id` _after_
  that call for the audit event could raise or read a stale/refreshed row —
  snapshotting the two plain strings first avoids both.
- **Org-scoping and folder-ACL on every by-id query (checklist §3, XC-3) —
  unchanged, re-confirmed against the current file rather than inherited.**
  `get_document_by_id`/`get_folder_by_id` still filter `organization_id` in
  the query; `can_access_document`/`can_access_folder` still fail closed on
  an unresolved folder/ancestor; `update_document`/`update_folder` still
  validate a client-supplied destination `folder_id`/`parent_id` via
  `assert_in_org` (DOC-6/XC-1) before a move. None of this pass's delta
  touches these functions.
- **Member document erasure, LIFE-11 (checklist §5) — re-read
  `member_documents.py` in full (243 lines), confirmed byte-identical to pass
  20 and independently re-verified, not merely diffed as unchanged.** Every
  query filters `organization_id` directly (`_system_folder_id`,
  `_member_letters`, `_personal_folders`) rather than relying on a permission
  check to scope it; `_member_letters`'s name-match fallback for a letter
  predating the `source_id` link uses `like_pattern(..., prefix=True)` with
  `escape=LIKE_ESCAPE_CHAR` (Pitfall #25) and is additionally gated on the
  member's own membership number appearing in the letter body, so a same-named
  member in the same org cannot have another's letter redacted; the letters
  query and the personal-folder subtree walk are both locking reads
  (`.with_for_update()`), consistent with the DOC2-11/Pitfall #27 shape used
  everywhere else in this feature. `_delete_folder_subtree`'s own
  cross-organization fail-closed check (raises rather than silently skipping
  a descendant found outside the org) and its `current_user=None` path (the
  erasure caller passes no user, which — read in the function body —
  skips only the _per-descendant ACL_ check, not the org-scoping check or the
  locking order; appropriate here since the subtree being erased is the
  departing member's own owned folder, not an arbitrary caller-chosen one)
  were both traced directly rather than assumed from the docstring. File
  bytes are queued via the same `pending_file_deletions` path reviewed above,
  confined through `file_storage.resolve` before queuing. Redaction (not
  deletion) of the separation letter remains a deliberate, documented
  exception for a record the department must retain.
- **Upload content-type validation (checklist §4) — re-confirmed, HEIC's
  addition does not weaken it.** `DOCUMENT_FILE_RULES`' two new entries
  (`image/heic`→`.heic`, `image/heif`→`.heif`) are checked by detected magic
  bytes exactly like every other entry; the stored extension is still never
  taken from the client's claimed filename or `Content-Type`. A HEIC is
  additionally re-typed to `image/jpeg`/`.jpg` by the conversion step before
  it is ever written (see `74dbb5fe3` above), so the two new rule entries are
  only ever matched transiently, inside `photo_for_storage`'s own `inspect`
  call, never by the final `store_bytes` call that actually writes the file.
- **E-signature binding — still not applicable,** re-searched
  `signature`/`sign_` across all four declared endpoint files and
  `documents_service.py`: none exist, unchanged from pass 20.

**Re-enumeration (AST, not inherited from pass 20's count).** Fresh
`ast.parse` walk (script in this pass's own scratch directory) over the four
endpoint files: `documents.py` 17 / `station_documents.py` 2 /
`legal_documents.py` 7 (26) + `api/public/legal.py` (1) = **27 routes,
unchanged** from pass 20's own 26+1 breakdown. Every route in
`documents.py`/`legal_documents.py` carries a `require_permission(...)`
dependency; `station_documents.py`'s two routes (`preview_station_document`,
`print_station_document`) carry only `get_current_user`, and both appear in
`tests/permissionless_route_baseline.txt` (unchanged — a self-scoped,
caller-supplied check-sheet render/print with nothing persisted, the same
basis every prior pass accepted them on). `api/public/legal.py`'s one route
is rate-limited (`_rate_limit_legal`) rather than permission-gated, the
intentional public surface for the published legal text.

**No CSV/spreadsheet export exists in this feature** (checklist §4,
CLAUDE.md Pitfall #15) — re-confirmed by reading `DOCUMENT_FILE_RULES`'
`text/csv` entry (an _upload_ MIME type, not an export) and finding no
`csv.writer`/`SafeCsvWriter` call anywhere in the four declared backend files
or `documents_service.py`. **N/A**, not silently skipped.

**No OPEN or FLAGGED security-review finding exists for this feature** —
re-confirmed against `docs/KNOWN_LIMITATIONS.md`: DOC-9 and DOC-31 remain
closed. DOC2-24/DOC2-25/DOC2-28 (app-review's own owner-decision items) are
present as expected and remain app-review's, not security-review's, per pass
20's same note.

**0 fixed, 0 new findings.** Every security-relevant line in this delta was
independently sound on inspection; the two prior reviews' UX fixes
(table-fit, positions-load-failure messaging, the download-filename fix)
carry no security dimension beyond what's already covered above.

### Completion gate (pass 21)

| Check                                                                                                                                                                                             | Result                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `flake8 app/ tests/ alembic/` (`flake8==7.4.1`, CI's pin)                                                                                                                                         | ✅ 0 violations                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `black --check app/ tests/ alembic/` (`black==26.10.1` via `python3 -m black` — a stray `uv`-managed 26.5.1 shadows the pinned version on bare `black`, same shadowing every recent pass has hit) | ✅ 3828 files unchanged                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `isort --check-only app/ tests/ alembic/` (`isort==9.0.2`, CI's pin, resolves correctly on `PATH`)                                                                                                | ✅ clean                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `python3 scripts/validate_migrations.py --strict`                                                                                                                                                 | ✅ 881 revisions, single head `9aceacfc6cb1`, no fork                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `python3 scripts/generate_schema_docs.py --check`                                                                                                                                                 | ✅ up to date                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `python3 scripts/check_route_permissions.py --strict` (from repo root)                                                                                                                            | ✅ 355 routes, 0 errors, 0 warnings                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `pytest tests/ -q -k "document or legal_document or station_document or member_document"`                                                                                                         | 774 passed, 1 pre-existing env-only skip (`py_vapid`). **4 errors**, all in `tests/test_attendance_waiver_attachments.py` — a Training Extended (TRX) file matched only by the substring "document" in its test names, outside this feature's scope. Cause: this worktree's long-lived `intranet_test` database is missing `training_requirements.escalate_after_days`, added by migration `e4a7c2b9d1f3` (2026-12-09, a Training feature change) — `conftest.py`'s own `_ensure_test_database()` only adds missing _tables_ via `create_all(checkfirst=True)`, never missing _columns_ on a table that already exists, so a long-lived worktree database drifts behind a merged migration until it is dropped and rebuilt. Attempted the documented fix (`DROP DATABASE intranet_test`) and it was refused by this sandbox's own destructive-action policy; a second `_ensure_test_database()` run (re-invoking the full test suite) did not self-heal it either, since the stale table still exists and `checkfirst=True` leaves it alone. **Flagged, not fixed**: outside this feature's declared scope, not reproducible against any Documents/Legal-scoped test (0 of the 774 passing tests are affected), and the fix requires an operator- or CI-level database rebuild this sandbox cannot perform. Not folded into this PR's fix count. |
| `npm ci` (worktree-local `node_modules`, does not touch the lockfile)                                                                                                                             | ✅ 675 packages installed                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `npm run typecheck`                                                                                                                                                                               | ✅ 0 errors                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `npm run lint`                                                                                                                                                                                    | ✅ 0 errors, 0 warnings                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `npx vitest run` (15 Documents/Legal test files: `components/documents/` ×3, `DocumentsPage*.test.tsx` ×5, `documentsService.test.ts`, `pages/legal/` ×?, `LegalDocumentsPage.test.tsx`)          | ✅ 168 passed                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |

No application source file needed a change this pass — every security-relevant
line this delta touched was already correct, and the two app-review passes
already landed the UX fixes this delta needed. The files this pass touches are
`PROGRESS.md` (row 10 → `✅ (pending this PR's merge)`), this file (this
section, plus the pass-20 PR-number correction in the header), and
`KNOWN_LIMITATIONS.md` is **not** touched this pass — nothing found here
contradicts it or needs a new owner-decision entry; the one gate-level flag
above (the stale `escalate_after_days` test database column) is an
environment issue recorded in this pass's own completion gate, not a product
defect belonging in that file.

---

## Pass 20 (2026-12-04) — zero real security delta since pass 19's merge; a cross-feature system-folder addition (medical-screening blank-forms folder) verified safe; 0 fixed, 0 new findings

**Step 0.** `gh api "repos/thegspiro/the-logbook/pulls?state=open"` filtered
to `claude/security-review-*` returned zero results. Feature 09 (Medical
screening, pass 20) had already merged (PR #4931); row 10 (Documents &
legal) was confirmed the next `⬜` row in `docs/security-review/PROGRESS.md`.

**Baseline.** `git log --all --oneline --grep "security(documents" -i`
finds `0dbbdcf14` ("security(documents-legal): 0 fixed, 0 new findings
(pass 19)", merged as PR #4875 via `159e0ac8b`) as the newest hit,
confirmed an ancestor of the current `HEAD`.

**Scope:** unchanged from pass 19 — the fourteen declared backend files
plus `member_documents.py`/`document_provenance.py` (pass 17's own
absorption), the frontend tree (`DocumentsPage.tsx` and its four sibling
test files, `legal/LegalPage.tsx`, `modules/documents/`), and
`components/documents/` (absorbed pass 19).

**Delta since pass 19.** `git diff --stat 0dbbdcf14..HEAD` across every
declared backend and frontend file in scope: **zero lines changed** —
confirmed both by `git diff --stat` on the exact file list and by a
broader sweep (`git log --oneline -- <each file>` and a repo-wide grep for
new files named `document`/`legal`/`folder`) across the 383 commits since
baseline. The only commits touching a file this feature's `SYSTEM_FOLDERS`
registry shares came from Feature 09's own pass 20 (Medical screening),
landing one new entry rather than editing this feature's own code:

- **`app/models/document.py` (+16, `SYSTEM_FOLDERS`) — a new system root,
  `medical-screening`, added by (and declared in scope of) the Medical
  Screening feature's own pass 20, not this one.** Read in full rather
  than taken on the other feature's word, since it shares this module's
  own access-control registry. The entry carries no `required_permissions`
  and no `visibility` override, so `system_folder_fields` defaults it to
  `FolderVisibility.ORGANIZATION` with no permission gate — exactly like
  the existing `meeting-minutes`/`sops`/`policies`/`forms`/`reports`
  library folders, and deliberately so per its own comment: it holds
  blank physical-exam forms and handouts every member is directed to, not
  member results (those stay in Medical Screening's own PHI-encrypted
  table, reviewed under Feature 09). No PHI is newly reachable through
  Documents by this change.
  - **Reconciliation needs no migration, verified by reading the live
    path, not assumed:** `DocumentService.initialize_system_folders`
    diffs `SYSTEM_FOLDERS` against each org's existing `is_system` slugs
    and inserts whatever is missing, under an organization-row lock with
    a locking re-check (the DOC-29/Pitfall #27 shape already covered by
    `tests/test_document_service.py`). `DocumentsService.general_folder`
    and `list_folders`'s normal page-load path call it, so an existing
    installation picks up the new folder the next time any member opens
    Documents — no migration is needed and none was added, which is the
    established pattern for every other system-folder addition on this
    list (confirmed against the `apparatus`/`finance`/`history` roots'
    own history, all added without migrations).
  - **Verified the new entry does not fall through
    `system_folder_fields`'s normalization incorrectly:** `required_permissions`
    with no key present becomes an explicit `None` (not an empty list,
    which `_folder_admits_user` also treats as "no restriction" — so
    either shape is safe here), and `visibility` defaults to
    `ORGANIZATION` via `fields.setdefault`. Read the function's body
    directly rather than inferring behavior from the dict literal.

**Re-enumeration (AST, not inherited from pass 19's count).**
`documents.py` 17 / `station_documents.py` 2 / `legal_documents.py` 7
(26) + the intentionally-public `api/public/legal.py` (1) = **27 routes,
unchanged**, matching pass 19's own 26+1 breakdown exactly. Ran as a
fresh `ast.parse` walk over the four files (script in the pass's own
scratch directory, not grepped), not diffed against the prior count.

**Deep-dive re-verification of the checklist's five focus areas (not
merely re-citing prior passes' conclusions — each traced in the current
file):**

- **File-download org-scoping / path traversal (checklist §3, §4).**
  `GET /documents/{id}/download` (`documents.py:716`) resolves the
  document through `get_document_by_id(document_id, organization_id)`
  (org-scoped by query), applies `can_access_document` (folder-ACL,
  fail-closed on an unresolved folder, 404 rather than 403 so a guessed
  id reveals nothing), and — independently of both — confines the stored
  `file_path` to the caller's own organization's storage subtree via
  `file_storage.resolve(..., organization_id, StorageArea.DOCUMENTS)`
  before ever touching the filesystem, logging and 403ing a path that
  resolves outside it (DOC-24's defence-in-depth, still intact). The
  minutes-attachment download (`/{document_id}/minutes-attachments/{id}/file`)
  applies the same document-level ACL before resolving the attachment,
  so a `minutes.view` holder without access to the document still cannot
  open its files. `delete_document`'s backing-file removal applies the
  identical `file_storage.resolve` confinement before unlinking. No
  client-supplied path or id reaches the filesystem unconfined anywhere
  in this feature.
- **Org-scoping on every by-id query (checklist §3, XC-3).**
  `get_document_by_id`, `get_folder_by_id`, `LegalDocumentService.get_revision`
  (explicitly commented against Pitfall #14b: "a permission is held
  _within_ an organization and says nothing about which org a path id
  belongs to") all filter `organization_id` in the query itself, not only
  via a permission check. `can_access_folder`'s ancestor walk fails
  closed on a missing or cross-org ancestor. `update_document`/`update_folder`
  validate a client-supplied destination `folder_id`/`parent_id` both
  in-org (`assert_in_org`, DOC-6/XC-1) and for write access
  (`require_write`) before the move is allowed, mirrored by
  `create_folder`'s `parent_id` check.
- **Member document erasure, LIFE-11 (checklist §5).**
  `erase_member_documents` (`member_documents.py`) redacts separation
  letters in place (structural regex pass over the stored HTML, falling
  back to a text-replace pass for older templates) and deletes every
  personal folder under Member Files the departing member owns, via
  `DocumentsService._delete_folder_subtree` (the same locking subtree
  walk pass 18's DOC2-11 hardened). Confirmed the actual bytes are
  removed, not only the database rows: the returned `document_paths` are
  confined through `file_storage.resolve` and enqueued on
  `pending_file_deletions` by every caller (`member_anonymization_service.py`,
  `users.py`'s permanent-delete path) in the same transaction as the
  erasure, processed right after commit and retried hourly by
  `PendingFileDeletionSweep` — an idempotent, durable delete (Pitfall
  #36 shape: `FOR UPDATE SKIP LOCKED` claim, deleting an already-gone
  file counts as deleted). The redaction (not deletion) of separation
  letters is a deliberate, documented exception for a record the
  department must keep, not a gap.
- **Upload content-type validation (checklist §4).**
  `DOCUMENT_FILE_RULES` in `documents.py` is checked by `FileStorageService.store_upload`
  against detected magic bytes, never the client's `Content-Type` header
  or filename extension; the stored extension is derived from the
  detected type (no `report.pdf.exe`), confirmed unchanged from every
  prior pass's reading of this constant.
- **E-signature binding — not applicable.** Legal Documents is a
  draft/publish workflow for free-text policy pages (privacy/terms); it
  carries no signature feature of any kind. Station Documents are
  generated, printed receipts with nothing stored. Searched for
  `signature`/`sign_` identifiers across all four declared endpoint files
  and `documents_service.py`: none exist. Recorded as **N/A**, not
  silently skipped.

**No OPEN or FLAGGED security-review finding exists for this feature** —
re-confirmed against `docs/KNOWN_LIMITATIONS.md`: DOC-9 and DOC-31 remain
closed. DOC2-24/DOC2-25 (app-review's own owner-decision items from its
pass 7) are present in `KNOWN_LIMITATIONS.md` as expected, out of this
review's findings list since they are app-review's, not security-review's
(DOC2-24 is a bare-500 UX gap with "No wrong bytes are served" per its own
write-up; DOC2-25 is a cosmetic folder-colour rendering gap — neither is a
security defect).

**0 fixed, 0 new findings.**

### Completion gate (pass 20)

| Check                                                                                                                                                   | Result                                                         |
| ------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| `flake8 app/ tests/ alembic/` (`flake8==7.4.1`, CI's pin)                                                                                               | ✅ 0 violations                                                |
| `black --check app/ tests/ alembic/` (`black==26.10.1`, CI's pin)                                                                                       | ✅ 3694 files unchanged                                        |
| `isort --check-only app/ tests/ alembic/` (`isort==9.0.2`, CI's pin)                                                                                    | ✅ clean                                                       |
| `python3 scripts/validate_migrations.py --strict`                                                                                                       | ✅ 860 revisions, single head `d4e371e0032e`                   |
| `python3 scripts/check_route_permissions.py --strict`                                                                                                   | ✅ 350 routes, 0 errors, 0 warnings                            |
| `pytest tests/ -q -k "document or legal_document or station_document or member_document"`                                                               | ✅ 726 passed, 1 pre-existing env-only skip (`py_vapid`), 200s |
| `npm run typecheck`                                                                                                                                     | ✅ 0 errors                                                    |
| `npm run lint`                                                                                                                                          | ✅ 0 errors, 0 warnings                                        |
| `npx vitest run` (all 13 Documents/Legal test files: `DocumentsPage*.test.tsx` ×5, `legal/` ×4, `components/documents/` ×3, `documentsService.test.ts`) | ✅ 136 passed (13 files)                                       |

---

## Pass 19 (2026-12-03, watchdog pickup) — real delta: app-review's B8 pass 7 closes a real folder-visibility access gap (DOC2-21), plus a History-tree boundary fix and a PII-in-logs fix — 0 fixed, 0 new findings

**Step 0.** The dedicated `/loop 30m /security-review` session remains
unreachable. A fresh `git fetch origin main && git checkout main && git
pull --ff-only` and `gh api .../pulls?state=open` (filtered to
`claude/security-review-*`) found zero open PRs from this rotation. Row 09
was `✅` (PR #4874, merged); row 10 (Documents & legal) was confirmed the
next `⬜` row.

**Baseline.** `git log --all --oneline --grep "security(documents" -i`
finds `ac87af32f` (PR #4768's merge, pass 18) as the newest hit —
confirmed an ancestor of the current `HEAD`.

**Scope:** unchanged from pass 18 — the fourteen declared backend files
plus `member_documents.py`/`document_provenance.py` (pass 17's own
absorption), the frontend tree (`DocumentsPage.tsx`, `legal/LegalPage.tsx`,
`modules/documents/`), and `components/documents/` (absorbed this pass —
`FolderManageDialog.tsx` is this feature's own folder-move UI, not
previously listed by name).

**Real delta.** `git diff --stat ac87af32f..HEAD` across the declared
scope: `documents.py` (+41), `documents_service.py` (+9), and
`DocumentsPage.tsx` (+144/−73, mostly reorganization). A broader sweep for
unclaimed `document`/`legal`/`folder`-named files in the 454-commit window
found two already-reviewed-elsewhere cross-cutting touches —
`evaluation_document_service.py` (a pure Pitfall #29 extraction, no
behavior change, belongs to Skills Testing/evaluations, not this feature)
and `module_documents.py` (the same `drop_photo_metadata=True` flag
reviewed below, shared infrastructure) — and one new frontend file pair,
`FolderManageDialog.tsx`/its test, now absorbed into scope. Two commits
carry the real delta, both already merged by the app-review rotation:
`3d153cf72` ("fix(app-review): B8 documents pass 7 — 8 fixed, 2 flagged")
and `70c581875` ("Strip photo metadata from every member upload path").

### Read in full against this checklist, not trusted from the app-review commit message

- **DOC2-21 (`documents_service.py`) — a real checklist §2 access-control
  fix, not merely a correctness one.** `ensure_member_folder`'s two
  lookups (the plain read and the locked re-check inside the same method)
  and its fast-path re-check all filtered `DocumentFolder.parent_id ==
members_root_id AND owner_user_id == user_id` with **no visibility
  filter**. A folder carrying a member's id as `owner_user_id` but a
  broader visibility (e.g. organization- or shared-visible) would be
  handed back as "the member's own folder" and used as the destination
  for documents meant to be private to them — the exact opposite of what
  "My folder" implies. Fixed by adding `.where(DocumentFolder.visibility
== FolderVisibility.OWNER)` to all three checks. Narrows what qualifies
  as the member's private folder, so the fix cannot itself introduce an
  exposure; verified all three call sites (the plain lookup, the
  `with_for_update()` re-check, and the in-memory fast-path condition)
  were updated consistently, not just one of the three.
- **DOC2-23 (`documents.py`, `create_folder`/`update_folder`) — a schema/
  invariant-integrity fix (checklist §7).** Both endpoints now call the
  pre-existing (unchanged since before this window) `is_in_history_tree`
  before creating or moving a folder, refusing with 409 if the
  destination is the History root or beneath it. Confirmed
  `is_in_history_tree` itself is unchanged and already org-scoped (walks
  parents via `get_folder_by_id(..., organization_id)`) — this pass only
  wires two new call sites to already-reviewed machinery, closing a gap
  where upload already refused the History tree but folder create/move
  did not, which could have left an uncatalogued shelf inside the
  catalogued archive.
- **The upload-failure log fix (Pitfall #33), checklist §4/§5.** `logger.error`
  previously embedded the raw exception `{e}` in an f-string, which for a
  database insert failure includes the failed statement's parameters —
  the document's name and description among them. Now logs only the
  document id and `type(e).__name__`. Closes a real PII/business-data-in-
  logs exposure, not just a style fix.
- **`upload_document` now passes `drop_photo_metadata=True`** (the same
  cross-cutting fix reviewed in Feature 08's pass 20) — checklist §5,
  strips EXIF/location metadata from an uploaded JPEG/PNG document before
  storage. The stripping machinery lives in shared `file_storage_service.py`,
  outside this feature's scope; confirmed this feature's own two call
  sites (`documents.py`'s `upload_document`, `module_documents.py`'s
  `store_as_document` — the latter shared with other features' document
  uploads) both now pass the flag.
- **Document-name length validation (DOC2-22)** — a 400 naming the
  255-character limit before anything is stored or scanned, instead of a
  confusing late insert failure; the long-filename fallback is shortened
  while keeping the extension. Correctness only, no security surface.
- **Frontend fixes (DOC2-17/18/19/20)** — `DocumentsPage.tsx`'s folder-exit
  condition (403/404 only), a post-upload/delete reload counter, holding
  the delete dialog open during the delete, and `FolderManageDialog.tsx`'s
  "failed to load" vs. "no folders here" distinction with retry. All
  rendering/state-management corrections; none adds a fetch, changes a
  permission check, or touches an endpoint.

**Re-enumeration (AST, not inherited from pass 18's count).**
`documents.py` 17 / `station_documents.py` 2 / `legal_documents.py` 7
(26) + the intentionally-public `api/public/legal.py` (1) = **27 routes,
unchanged**, matching pass 18's own 26+1 breakdown exactly.

**No OPEN or FLAGGED security-review finding exists for this feature** —
re-confirmed against `docs/KNOWN_LIMITATIONS.md`: DOC-9 and DOC-31 remain
closed. DOC2-24/DOC2-25 (app-review's own owner-decision items from pass 7) are present in `KNOWN_LIMITATIONS.md` as expected, out of this review's
findings list since they are app-review's, not security-review's.

**0 fixed, 0 new findings.**

### Completion gate (pass 19)

| Check                                                                                                                                     | Result                                                      |
| ----------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| `flake8 app/ tests/ alembic/`                                                                                                             | ✅ 0 violations                                             |
| `black --check app/ tests/ alembic/`                                                                                                      | ✅ 3651 files unchanged                                     |
| `isort --check-only app/ tests/ alembic/`                                                                                                 | ✅ clean                                                    |
| `validate_migrations.py --strict`                                                                                                         | ✅ 855 revisions, single head                               |
| `check_route_permissions.py --strict`                                                                                                     | ✅ 347 routes, 0 errors, 0 warnings                         |
| `pytest -k "document or legal or station_document or facility_folder or folder or admin_only or minutes_attachment or published_minutes"` | ✅ 891 passed, 1 pre-existing env-only skip, 0 failed, 159s |
| `npm run typecheck`                                                                                                                       | ✅ 0 errors                                                 |
| `npx eslint src/pages/DocumentsPage.tsx src/pages/legal/LegalPage.tsx src/modules/documents src/components/documents`                     | ✅ 0 errors, 0 warnings                                     |
| `npx vitest run` (Documents/Legal)                                                                                                        | ✅ 91 passed (10 files)                                     |
| `npm run lint` (whole repo)                                                                                                               | ✅ 0 errors, 0 warnings                                     |

---

## Pass 18 (2026-11-29, watchdog pickup) — real delta, two of it security-relevant: app-review pass 6's DOC2-11 (folder-delete locking closes an access-control race) and DOC2-12 (digest settings race) re-verified sound, both already FIXED; three frontend UX fixes (DOC2-8/9/10) re-verified cosmetic; 0 new findings

**Step 0.** `ListAgents` returned "No reachable agents" — the dedicated
`/loop 30m /security-review` session remains unreachable; this is a
watchdog pickup. A fresh `list_pull_requests` (state `open`) returned zero
results. PR #4766 (Feature 09, Medical screening, pass 18) was confirmed
merged (merge commit `947fc51d6`) immediately beforehand by this same
session, so row 09 was `✅` and row 10 (Documents & legal) confirmed next
per `PROGRESS.md`'s **Open PR** note.

**Baseline.** This file's own pass 17 section named its PR only as "(this
PR)", never filled in after merge — found instead via `PROGRESS.md`'s log
(PR #4670) and corrected in the header above. Head `923cd92b33` is not an
ancestor of current `origin/main` (history simplification, as this file's
own earlier passes have repeatedly observed) but a content diff does not
need ancestry: `git diff --stat 923cd92b33..origin/main` was run directly
against the fourteen declared backend files, the frontend tree
(`DocumentsPage.tsx`, `legal/LegalPage.tsx`, `modules/documents/`), the two
files pass 17 swept in from outside its declared list
(`member_documents.py`, `document_provenance.py`), every migration
filename matching `document`/`legal`/`folder`, and a sweep for any new file
anywhere in the tree matching those names — across 367 commits since
baseline.

**Real delta, all of it already identified, reviewed and fixed by
app-review's pass 6 (2026-11-26, `docs/app-review/documents.md`), landing
inside this window:**

- **`documents_service.py` (+17, `_delete_folder_subtree`) — DOC2-11, MED,
  security-relevant, read in full rather than taken on app-review's word.**
  The subtree walk that decides what a folder delete cascades onto used to
  run as plain (non-locking) `SELECT`s, answering from the transaction's
  first snapshot. A folder moved under the target folder after that
  snapshot was missed by the walk, but the database's own `parent_id`
  `ON DELETE CASCADE` deleted it anyway — orphaning its documents'
  `folder_id` to `NULL`, which `can_access_document` treats as readable by
  every `documents.view` holder: a document that had sat under a
  restricted folder became readable department-wide, with its file left on
  disk. The fix makes the walk a locking read (`.with_for_update()` on both
  the target folder via `_lock_subtree_folders` and every subsequent
  frontier query), locking the target _before_ the walk starts and folders
  before any `Document` row, matching the established FAC-34/35 lock
  order. Read `_lock_subtree_folders` and the full walk directly (not
  summarized from the diff): the lock order and the next-key-lock
  reasoning both hold up. `test_documents_folder_delete_snapshot.py`
  (new, `pytest.mark.integration`, two real committing sessions) exercises
  exactly this race. **Already FIXED — re-verified, not re-reported.**
- **`admin_only_folder_digest.py` (+17) — DOC2-12, LOW-MED, security-adjacent
  (a data-integrity race, not an access-control one).** The scheduled
  digest task loads every organization once at start and keeps that
  in-session copy past each email batch's commit; `_record_digest` used to
  deep-copy that stale `settings` dict and write the _whole column_ back,
  silently reverting any change an administrator saved in the interim
  (e.g. toggling a module). The fix re-reads the organization row under
  `.with_for_update()` + `populate_existing=True` immediately before the
  deep copy, so the write starts from what has actually committed. Noted,
  not re-raised as a new finding here: `docs/app-review/documents.md`
  itself already flags the identical shape as still open in three
  _other_-feature digests (`security_weekly_report`,
  `google_workspace_attention_digest`, `minutes_reminder_service`) — out of
  this feature's declared scope, already tracked where it belongs.
  **Already FIXED — re-verified, not re-reported.**
- **`DocumentsPage.tsx` (+51/−13) — DOC2-8/DOC2-9/DOC2-10, frontend-only,
  no security implication.** A search-box generation bump that could strand
  the document list in "Loading..." forever (DOC2-8); a delete-refusal
  reason rendered behind the confirmation dialog's scrim instead of inside
  it (DOC2-9); an emptied, offset-stuck folder page with no way back
  (DOC2-10). All three are rendering/state-management corrections with no
  new fetch, no new permission check, no new endpoint. **Already FIXED —
  re-verified, not re-reported.**

**Routes: 26 + 1, unchanged.** Re-enumerated fresh by AST against the
current files (not assumed from the zero route-file diff):
`documents.py` 17, `station_documents.py` 2, `legal_documents.py` 7 (26
total, this file's running convention), plus the intentionally-public,
separately-tracked `api/public/legal.py` route (1) — 27 together, matching
pass 17's own stated breakdown exactly (26 + 1, not 26 flat).
`check_route_permissions.py --strict`: 345 routes app-wide, 0 errors, 0
warnings. No migration in this window touches `document_folders`,
`documents`, `legal_documents`, or `legal_document_revisions` (confirmed
both by the scope-file diff and a dedicated migration-filename sweep).

**No OPEN or FLAGGED security-review finding exists for this feature,**
re-confirmed against `docs/KNOWN_LIMITATIONS.md` directly: DOC-9 (fixed
pass 7), DOC-31 (resolved 2026-11-05) both still closed. DOC2-13 through
DOC2-16 (app-review's own owner-decision items from this same pass 6) are
present in `KNOWN_LIMITATIONS.md` as expected, out of this review's own
open-findings list since they are app-review's, not security-review's.

**0 application-code defects found, 0 fixes needed, 0 new findings.**

### Completion gate (pass 18)

| Check                                                                                                                          | Result                                                           |
| ------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------- |
| `flake8 app/ tests/ alembic/` (`flake8==7.4.1`, CI's pin)                                                                      | ✅ 0 violations                                                  |
| `black --check app/ tests/ alembic/` (`black==26.10.1`, CI's pin)                                                              | ✅ 3586 files unchanged                                          |
| `isort --check-only app/ tests/ alembic/` (`isort==9.0.2`, CI's pin)                                                           | ✅ clean                                                         |
| `python3 scripts/validate_migrations.py --strict`                                                                              | ✅ 847 revisions, single head `7c3e9a51b2d4`                     |
| `python3 scripts/check_route_permissions.py --strict`                                                                          | ✅ 345 routes, 0 errors/warnings                                 |
| `docs/DATABASE_SCHEMA.md` vs generator                                                                                         | ✅ already current                                               |
| Scoped backend pytest (document/legal/station_document/facility_folder/folder/admin_only/minutes_attachment/published_minutes) | ✅ 860 passed, 1 pre-existing environment-only skip (`py_vapid`) |
| `cd frontend && npm run typecheck`                                                                                             | ✅ 0 errors                                                      |
| `npx eslint src/pages/DocumentsPage.tsx src/pages/legal/LegalPage.tsx src/modules/documents`                                   | ✅ 0 errors, 0 warnings                                          |
| `npx vitest run` (Documents/Legal)                                                                                             | ✅ 92 passed (9 files, up from 85/6 at pass 17)                  |

---

## Pass 17 (2026-11-24, watchdog pickup) — zero real security delta since pass 16's merge; `_delete_folder_subtree` extracted (no behavior change) so LIFE-11's member erasure reuses the DOC-32 History guard; 0 fixed, 0 new findings

**Step 0.** `/loop 30m /security-review` remains unreachable. A fresh
`list_pull_requests` (state `open`) found no `claude/security-review-*`
head and no open PR titled for this feature; row 10 (Documents & legal) was
the next `⬜` in `PROGRESS.md`.

**Baseline** `b3274989` — pass 16's real merge commit (PR #4440), confirmed
an ancestor of `HEAD` via `git merge-base --is-ancestor`, not assumed from
the file's own text.

**Backend: two files touched, both read in full; the other twelve declared
files (`station_documents.py`, `legal_documents.py`, `api/public/legal.py`,
`document_service.py`, `print_document_service.py` is the exception below,
`legal_service.py`, `admin_only_folder_digest.py`, `models/document.py`,
`models/legal.py`, `schemas/documents.py`, `schemas/legal.py`,
`mcp/tools/documents.py`) are byte-identical to pass 16:**

- **`documents_service.py` (+42/−21) — a pure extraction, not a behavior
  change.** `delete_folder`'s body (subtree walk, the DOC-32 History guard,
  the bulk delete, and the file-cleanup loop) is split into a new
  `_delete_folder_subtree` helper that `delete_folder` now calls and then
  commits; `delete_folder`'s own observable behavior is unchanged line for
  line, confirmed by diffing the moved block against its pre-move text.
  This is in scope rather than a no-op refactor because of who the new
  helper is written for: `member_documents.py` (a new file this pass swept
  for and read — see below) calls `_delete_folder_subtree` directly, inside
  a member erasure's own transaction, bypassing `delete_folder`'s commit so
  the erasure can roll everything back together. Confirmed the DOC-32 guard
  (the per-row History check before the bulk `DELETE`) lives **inside** the
  extracted helper, not in the `delete_folder` wrapper that was left behind
  — so the erasure path inherits it automatically rather than needing its
  own copy, the same shape Pitfall #29 asks for (one definition, not a
  parallel one). The one behavior difference between the two call sites —
  `delete_folder` passes `current_user` for the per-descendant
  `_folder_admits_user` write-check, `erase_member_documents` passes `None`
  and skips it — is correct, not an oversight: the erasure deletes the
  _target_ member's own personal folder as a system operation already
  gated by the caller's own grant-ceiling check (Feature 07's
  `anonymize_member`/`delete_user`, re-verified in that feature's pass 17),
  not an arbitrary admin browsing someone else's folder through the UI.
- **`print_document_service.py` (+25/−4) — unrelated feature work, read for
  this feature's own boundary only.** `build_shift_roster` now titles and
  labels a community-outreach shift's printed roster using the department's
  own configured outreach-role vocabulary (`outreach_role_label`,
  `outreach_sheet_titles` — department-admin-configured settings JSON, not
  client-supplied free text) instead of the generic seat label. No new
  query, no new permission (the roster's own existing gate is unchanged),
  and the outreach organization lookup is by the caller's own
  `organization_id`, not a client-supplied id.

**New, unclaimed files swept for and read directly, not assumed clean:**
`git diff --diff-filter=A --name-only` against the baseline, filtered for
`document`/`legal`, found two:

- **`app/services/member_documents.py`** — LIFE-11's member-erasure helper
  (owner decision 2026-11-23): redacts a departed member's property-return
  letter (removes the home address and stated reason, keeps the item list,
  matched by `source_id` or, for a letter saved before that link existed,
  by name inside the `is_system` Separations folder — `like_pattern()` +
  `escape=LIKE_ESCAPE_CHAR`, Pitfall #25 correct) and deletes the member's
  personal Member Files folders via the shared `_delete_folder_subtree`
  above. Every query is `organization_id`-scoped; the letters are locked
  (`with_for_update()`) before the rewrite. This is Feature 07's own erasure
  flow calling into this feature's data model, reviewed here the same way
  pass 16 reviewed History's boundary with Documents — not re-reviewing
  Feature 07's endpoint-level gating, which its own pass 17 already did.
- **`app/services/document_provenance.py`** — a cross-cutting PDF-metadata
  helper (report numbers, "Prepared by" labels) already traced end to end
  by this lap's Elections pass 17 (no new query, no client-supplied input,
  no unescaped render path); not re-derived here, read only to confirm it
  is a shared primitive and not Documents-specific state.

**Routes: 26, unchanged from pass 16** (re-enumerated by AST: `documents.py`
17, `station_documents.py` 2, `legal_documents.py` 7). `api/public/legal.py`
(1, unauthenticated, rate-limited) unchanged. `check_route_permissions.py
--strict` — 339 routes repo-wide, 0 errors/warnings.

**No migration in this window touches `document_folders`, `documents`,
`legal_documents`, or `legal_document_revisions`** — checked every migration
file added since baseline individually for those table names, not assumed
from an empty `git diff --stat` on the versions directory as a whole.

**Standing findings — none open.** DOC-31 and DOC-32 are RESOLVED/FIXED
(pass 15, pass 16); DOC-9 is FIXED (PR #2954, 2026-10-05). No OPEN or
FLAGGED finding exists for this feature, confirmed against
`docs/KNOWN_LIMITATIONS.md`'s DOC entries directly rather than trusting
pass 16's own "no other finding" line.

**0 fixed, 0 new findings.**

## Completion gate (pass 17)

| Check                                                                                                                                            | Result                                                                     |
| ------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------- |
| `flake8 app/ tests/ alembic/` (7.5.0, CI's pin)                                                                                                  | ✅ 0 violations                                                            |
| `black --check app/ tests/ alembic/` (26.10.1, CI's pin)                                                                                         | ✅ 3504 files unchanged                                                    |
| `isort --check-only app/ tests/ alembic/` (9.0.2, CI's pin)                                                                                      | ✅ clean                                                                   |
| `python3 scripts/validate_migrations.py --strict`                                                                                                | ✅ 837 revisions, single head `bbb6eac6ae34`                               |
| `python3 scripts/check_route_permissions.py --strict` (repo root)                                                                                | ✅ 339 routes, 0 errors, 0 warnings                                        |
| `docs/DATABASE_SCHEMA.md` vs generator                                                                                                           | ✅ already current (423 tables, 6545 columns)                              |
| `pytest tests/ -k "document or legal or station_document or facility_folder or folder or admin_only or minutes_attachment or published_minutes"` | ✅ 491 passed, 1 pre-existing environment-only skip (`py_vapid`), 0 failed |
| `cd frontend && npm run typecheck`                                                                                                               | ✅ 0 errors                                                                |
| `cd frontend && npm run lint`                                                                                                                    | ✅ 0 errors, 0 warnings                                                    |
| `npx vitest run src/pages/DocumentsPage.test.tsx src/components/documents src/pages/legal/LegalPage.test.tsx src/utils/fileTypeLabel.test.ts`    | ✅ 85 passed (6 files)                                                     |

Backend linters run under `/usr/local/bin/python3.13`, matching CI's
interpreter and pinned versions exactly.

## Next

Feature 11 (Inventory).

---

## Pass 16 (2026-11-19)

**Watchdog pickup.** `/loop 30m /security-review` was unreachable; a chain of
prior watchdog iterations (PR #4436 Feature 07, #4438 Feature 08, #4439
Feature 09) had just merged, leaving `main` at `b7f84513dd` with no open
`claude/security-review-*` PR (`list_pull_requests`, state `open`, fresh
check). Row 10 (Documents & legal) was the next `⬜`.

**Baseline** `fb288610f0` (PR #4103's merge, pass 15) — found the same way
pass 15 itself found its own baseline: pass 15's file text names
`2b1884237` as _its_ baseline, which is not an ancestor of current `main`
(the squash/orphan-merge artifact this file has now documented at passes
1/4/7/8/15); the real merge commit for PR #4103
(`claude/security-review-documents-legal-p15`, confirmed via `git log --all
--grep`) is `fb288610f0`, which _is_ an ancestor of HEAD. A plain `git diff
--numstat` against the file-text baseline alone would again have looked
emptier than reality; using the real merge commit instead, across the full
declared scope (`documents.py`, `station_documents.py`, `legal_documents.py`,
`api/public/legal.py`, `documents_service.py`, `document_service.py`,
`print_document_service.py`, `legal_service.py`,
`admin_only_folder_digest.py`, `models/document.py`, `models/legal.py`,
`schemas/documents.py`, `schemas/legal.py`, `mcp/tools/documents.py`,
`DocumentsPage.tsx`, `LegalPage.tsx`, and the `documents/` frontend
components) finds real delta in seven files:

| File                                           | +/−       | What changed                                                                                                                                                                                                                                                                                                                                      |
| ---------------------------------------------- | --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `services/documents_service.py`                | +275/−28  | DOC-31's lock-order fix (below) landed for real this pass's baseline window, plus a check-request receipt extension (2026-11-06); new `ensure_history_folder`/`is_in_history_tree`/`lock_finance_receipts_folder` helpers (Feature "History" phase 4, owner-approved 2026-11-14) protecting a catalogued document from `delete_document`          |
| `api/v1/endpoints/documents.py`                | +32/−1    | `_refuse_history_document` (409) on `update_document`/`delete_document`; `is_in_history_tree` check (409) on upload and on a folder move's destination                                                                                                                                                                                            |
| `services/legal_service.py`                    | +88/−12   | Owner decisions W54-3/W54-4 (2026-11-01): `revert_to_default` records the revert as an ARCHIVED history row; `update_draft` records `edited_by`/`edited_at` when the editor is not the proposer                                                                                                                                                   |
| `api/v1/endpoints/legal_documents.py`          | +17/−8    | Threads `edited_by` through `update_revision`; exposes `reverts_to_default`/`edited_by`/`edited_at` on the response                                                                                                                                                                                                                               |
| `models/legal.py`                              | +25/−2    | New `reverts_to_default` (`NOT NULL`, `server_default=false()`), `edited_by` (`String(36)`, `ForeignKey(..., ondelete="SET NULL")`, `nullable=True` — Pitfall #2 pair correct), `edited_at`                                                                                                                                                       |
| `models/document.py`                           | +18/−0    | New `HISTORY_FOLDER_PERMISSIONS = ["history.manage"]`, `HISTORY_DOCUMENT_SOURCE_TYPE`, and a `"history"` entry in `SYSTEM_FOLDERS` (`is_system`, root-level, per the existing folder-ACL mechanism — not a new ACL mechanism)                                                                                                                     |
| `schemas/legal.py`                             | +11/−1    | `LegalRevisionResponse` gains the three fields above                                                                                                                                                                                                                                                                                              |
| `services/document_service.py`                 | +1/−1     | Minutes HTML label "Ballots cast" → "Votes cast"; still `escape()`d, Minutes-owned                                                                                                                                                                                                                                                                |
| `frontend/.../DocumentsPage.tsx`               | +382/−214 | Forms-rollout pass (field-level errors via `FormField`/`useFieldErrors`, discard-guard on both dialogs, `getLoadFailureMessage`/`getActionFailureMessage` replacing fixed strings) plus a "Managed in History" link/button swap for `source_type === 'history_document'` rows, mirroring (not re-deriving, Pitfall #29) the backend's own refusal |
| `frontend/.../PublishedMinutesAttachments.tsx` | +3/−2     | Same load-failure-message helper swap                                                                                                                                                                                                                                                                                                             |

`station_documents.py`, `print_document_service.py`,
`admin_only_folder_digest.py`, `schemas/documents.py`, `mcp/tools/documents.py`
and `LegalPage.tsx` are byte-identical to pass 15.

Two migrations in this window touch this feature's tables, both read in full:

- `81b38694152f` ("Record legal-document reverts and edits…") — adds
  `reverts_to_default` (`NOT NULL`, `server_default=false()` — satisfies
  Pitfall #35, existing rows get `0` from the default, not the implicit-type
  default), `edited_by` (nullable `SET NULL` FK, nothing to backfill since
  no row has ever had an attributed edit) and `edited_at` to
  `legal_document_revisions`. Table-existence guarded (Pitfall #26), has a
  downgrade (deletes revert rows before dropping the column, since a revert
  row with the column gone would misread as an ordinary archived revision).
- `4d8e2b6f1c93` ("History phase 4: documents") — Feature "History"-owned
  (new tables only: `history_document_types`, `history_documents`,
  `history_document_files`, `history_document_tags`,
  `history_album_documents`). Reviewed for this feature's own invariant
  only: `history_documents.document_id` is `ForeignKey("documents.id",
ondelete="CASCADE")` as its own primary key — correct given
  `DocumentsService.delete_document` now refuses to delete a catalogued
  document outright (see DOC-32 below), so this CASCADE is defensive, not
  the live deletion path. Table-existence guarded throughout.

No other migration in this window touches `document_folders`, `documents`,
`legal_documents`, or `legal_document_revisions` (`git diff --name-only
fb288610f0..HEAD -- backend/alembic/versions`, grepped for all four table
names).

**Routes: 26, unchanged from pass 15** (re-enumerated by AST, not grepped:
`documents.py` 17, `station_documents.py` 2, `legal_documents.py` 7 — no
route gained or lost a decorator since pass 15; the diff above only added
checks _inside_ existing handlers). The unauthenticated `api/public/legal.py`
route (1, unchanged) is tracked separately, as in every prior pass. Every
route's permission string re-confirmed unchanged from pass 15:
`documents.view`/`documents.manage` on `documents.py`'s 17,
`get_current_user` only on `station_documents.py`'s 2 (unchanged, already
accepted — these two routes render/print whatever the caller already has
rights to view, enforced inside the handler, not at the route gate),
`legal.propose`/`legal.publish`/`settings.manage` OR-gates on
`legal_documents.py`'s create/update/delete/publish, `legal.publish`/
`settings.manage` on `revert-to-default` (a higher tier, correctly —
reverting published text is as consequential as publishing it).
`check_route_permissions.py --strict` — 327 routes repo-wide, 0
errors/warnings.

### New surface — reviewed in full

**History's boundary with the Documents module.** Owner-approved phase-4
spec (2026-11-14): a History-catalogued document is a `documents` row filed
in a protected, `is_system` "History" folder, so it still benefits from the
Documents module's folder-ACL and storage machinery, but is edited only
through History.

- **The History folder is a system folder like any other** — no new ACL
  mechanism. `required_permissions = ["history.manage"]` on the seeded
  `SYSTEM_FOLDERS` entry is read by the same `_folder_admits_user` every
  other restricted folder (Finance, Separations, Facilities) already goes
  through.
- **A catalogued document cannot be renamed, moved or deleted from the
  Documents screens.** `_refuse_history_document` (`documents.py:122-128`,
  called from `update_document`/`delete_document`) and the service-layer
  `delete_document`'s own check (`documents_service.py:2029`, "every
  deletion path ends here") both gate on `source_type ==
HISTORY_DOCUMENT_SOURCE_TYPE` and fail with 409/`ValueError`, never a
  silent no-op.
- **Nothing can be filed into the History tree from the Documents screens
  either.** `is_in_history_tree` (`documents_service.py`) walks a folder's
  ancestors via the already org-scoped `get_folder_by_id`, checking for the
  System-flagged, root-level `"history"` slug — not a bare string match a
  user-created folder could spoof (an ordinary folder can share the name but
  never `is_system=True` at the root, since `create_folder`/`update_folder`
  do not accept `is_system` from the client). `upload_document` and
  `update_document`'s folder-move both call it on the _destination_ and
  refuse with 409 before any write.
- **The single point of entry is the History root itself, confirmed by
  reading the writer:** `history_document_service.py:601,670` files every
  catalogued document's `folder_id` as `ensure_history_folder(...)`'s
  return — always the root, never a subfolder — so a catalogued document
  is never reachable at any other node in the tree through any writer this
  review could find.

### DOC-32 — LOW — `delete_folder`'s bulk delete had no per-row History check, unlike `delete_document` — ✅ FIXED

**What:** `delete_document` (single document) and the new
`_refuse_history_document` (documents.py's `update_document`/
`delete_document`) both refuse a catalogued History document explicitly.
`delete_folder`'s cascade does not call either of them — it resolves the
subtree's document ids via `_lock_subtree_documents` and then issues a bulk
`DELETE FROM documents WHERE id IN (...)` directly (`documents_service.py`,
the FAC-40 comment's own description), with no per-row check of
`source_type` at all.

**Where:** `backend/app/services/documents_service.py`, `delete_folder`
(bulk-delete block, originally right before `await self.db.delete(folder)`).

**Failure scenario — not reachable today, confirmed by reading the single
writer:** a catalogued document only ever lives directly in the `is_system`
History root (see "New surface" above), and `delete_folder` already refuses
outright on the target folder's own `is_system` flag _and_ on any
descendant's `is_system` flag found during its subtree walk (the FAC-22/
FAC-23 checks, pre-existing). Since the History root is `is_system=True` at
the root with no children, no `delete_folder` call can ever reach a
catalogued document today. But the two checks that make this true
(`is_system` gates and "History always files at its own root") are enforced
in three different places by three different authors across two features —
not a single invariant one reviewer can pin down permanently — and the bulk
`DELETE` itself carries no check of its own, unlike the single-document
path. A future change to any one of them (a bug in `is_in_history_tree`, a
History writer that starts using a subfolder for organization, a relaxed
`is_system` check) would silently destroy catalogued historical records
with no refusal, the same silent-data-loss shape DOC-31 closed for Finance's
receipts.

**Impact:** LOW — defense-in-depth, not a live gap. Scored LOW rather than
NONE because the two things keeping it unreachable are enforced by code
this feature does not own (History's own writer) and are not re-asserted at
the point that actually deletes the rows.

**Fix:** `delete_folder` now re-checks `document_ids` for
`source_type == HISTORY_DOCUMENT_SOURCE_TYPE` and raises `ValueError` (409
via the endpoint's existing `handle_service_errors`) before any write,
mirroring `delete_document`'s own message. Regression test
`test_delete_folder_will_not_bulk_delete_a_history_document`
(`tests/test_history_documents.py`) constructs the otherwise-unreachable
case directly (an ordinary, non-system folder holding a catalogued
document, by direct assignment — not through any real writer, which already
refuses to put one there) and asserts the cascade refuses rather than
deletes; seen failing (`DID NOT RAISE ValueError`) against the pre-fix code,
passing after.

### DOC-31 — now ✅ RESOLVED, re-verified against the current code

Pass 15 re-confirmed this OPEN against _its own_ baseline (`2b1884237`/
`fb288610f0`), reading `_release_document_references` as still a plain
`SELECT`. That was accurate for the code pass 15 was looking at: the actual
fix (owner decision 2026-11-01, "agree a lock order and lock") merged into
`main`'s DAG only in the commits this pass's delta table lists above
(`26b2e202dc`, `5cb8589dcb`) — both outside pass 15's baseline `fb288610f0`,
despite carrying an earlier author-date (another instance of this repo's
squash/orphan-merge history not matching wall-clock order, same class as
the baseline-commit mismatch above, just affecting a fix's landing time
instead of a review's).

Re-verified this pass against the current, running code (not merely
`docs/KNOWN_LIMITATIONS.md`'s say-so): `_release_document_references`
(`documents_service.py:1562-1711`) locks `PurchaseRequest`/`ExpenseLineItem`
exclusively and `ExpenseReport` shared, all `NOWAIT`, through
`read_referencing_rows_nowait` (`app/utils/document_locks.py`); a check
request's receipt is covered too (2026-11-06 extension); the minutes clear
locks the naming rows by the now-indexed `published_document_id`
(migration `c6b690cc33d6`) instead of every minutes row in the org. Full
mechanism already documented in `KNOWN_LIMITATIONS.md` → DOC-31 and the
canonical-lock-order comment at the top of `documents_service.py`; nothing
in this pass's delta touches it further.
`tests/test_document_receipt_reference_race.py` and
`tests/test_cross_feature_lock_order.py` both still pass (12
two-connection tests). No `KNOWN_LIMITATIONS.md` edit needed — it already
reads "Resolved".

**Legal-document markup is XSS-safe by construction, not by sanitizing**
(owner decision W54-5, reviewed as part of the batch-8/9 delta even though
`legalMarkup.ts`/`LegalMarkup.tsx` are outside this file's previously
declared scope — the public legal page is new-reachable surface for every
visitor, so it earns a direct look): `parseLegalMarkup` returns plain data
(`{kind, text}` block objects), and the renderer puts every string into the
page as a React text node — no `dangerouslySetInnerHTML` anywhere in either
file, confirmed by grep. The only text-derived value reaching an attribute
is a numbered list's `start`, parsed with `Number.parseInt` and capped by
the originating regex to 6 digits — a plain numeric attribute, not an
injection point. `api/public/legal.py`'s own comment was updated in the
same commit to describe this (text is returned verbatim; the no-HTML
guarantee is now the frontend parser's, not a backend strip).

**0 fixed-elsewhere, 1 fixed (DOC-32), 0 flagged.** DOC-31, the only
standing item carried into this pass, is now resolved. No other OPEN/
FLAGGED finding exists for this feature.

## Completion gate

| Check                                                                                                                                            | Result                                                    |
| ------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------- |
| `flake8 app/ tests/ alembic/` (7.4.1)                                                                                                            | ✅ 0 violations                                           |
| `black --check app/ tests/ alembic/` (26.10.1)                                                                                                   | ✅ 3281 files unchanged                                   |
| `isort --check-only app/ tests/ alembic/` (9.0.2)                                                                                                | ✅ clean                                                  |
| `python3 scripts/validate_migrations.py --strict`                                                                                                | ✅ 786 revisions, single head `0d54dd90d6ba`              |
| `python3 scripts/check_route_permissions.py --strict` (repo root)                                                                                | ✅ 327 routes, 0 errors, 0 warnings                       |
| `pytest tests/ -k "document or legal or station_document or facility_folder or folder or admin_only or minutes_attachment or published_minutes"` | ✅ 826 passed, 1 pre-existing skip (`py_vapid`), 0 failed |
| `cd frontend && npm run typecheck`                                                                                                               | ✅ 0 errors                                               |
| `cd frontend && npm run lint`                                                                                                                    | ✅ 0 errors, 0 warnings                                   |
| `npx vitest run src/pages/DocumentsPage.test.tsx src/components/documents src/pages/LegalPage.test.tsx src/utils/fileTypeLabel.test.ts`          | ✅ 74 passed (5 files)                                    |

New regression test (`test_delete_folder_will_not_bulk_delete_a_history_document`)
seen failing (`DID NOT RAISE ValueError`) against the pre-fix code and
passing after, per CLAUDE.md Pitfall #37.

## Next

Feature 11 (Inventory).

---

## Pass 15 (2026-11-06)

**Watchdog pickup.** The dedicated `/loop 30m /security-review` session was
unreachable; this iteration was handed Step 0/1 already done — `gh`/MCP
`list_pull_requests` search for `is:open head:claude/security-review-`
returned 0 results, so no security-review PR was open. PR #4098 (Feature 09,
Medical screening, pass 15) had already merged (`b99d11f31`); row 09 was
already ✅ from that PR's own commit, and its Open PR row was stale (still
named #4098 as open) — cleared below, no separate commit, rides along with
this pass's own commit per the rotation's established practice. Row 10
(Documents & legal) was the next `⬜`. The only other open PR, #4102, is
unrelated feature work (markup rendering and history/revert tracking for
legal documents, plus documents/finance lock-ordering changes) on branch
`claude/kind-mayer-3n00bq`, not yet merged — reviewed here is `main` as it
stands, not that branch; it is out of scope for this pass and left for
whichever pass reviews it after it lands.

**Baseline** `2b1884237` (PR #3913's merge, pass 14). The commit named in
pass 14's own file text, `e8a5c00b0`, is not an ancestor of the current
`main` HEAD — the same squash/orphan-merge artifact this file has documented
since pass 1/4/7/8; `2b1884237` (the actual merge commit for PR #3913,
confirmed via `git log --all --grep`) is the real pass-14 baseline and is
an ancestor of HEAD. `git diff --numstat 2b1884237..HEAD`, across the full
declared scope (`documents.py`, `station_documents.py`, `legal_documents.py`,
`api/public/legal.py`, `documents_service.py`, `document_service.py`,
`print_document_service.py`, `legal_service.py`,
`admin_only_folder_digest.py`, `models/document.py`, `models/legal.py`,
`schemas/documents.py`, `schemas/legal.py`, `mcp/tools/documents.py`,
`DocumentsPage.tsx`, `LegalPage.tsx`, and the `documents/` frontend
components):

| File                                                                         | +/−          | What changed                                                                                                                                                                                                                                                                                                                                                                                                           |
| ---------------------------------------------------------------------------- | ------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `endpoints/documents.py`                                                     | +112/0       | New `GET /{document_id}/minutes-attachments`, `GET /{document_id}/minutes-attachments/{attachment_id}/file` — owner decision 2026-11-01: a published minutes document now lists, and lets its readers open, the files filed with the minutes                                                                                                                                                                           |
| `schemas/documents.py`                                                       | +23/0        | `DocumentResponse.source_type` (exposes an already-stored, pre-existing column); new `PublishedMinutesAttachmentResponse` (no storage path, no uploader)                                                                                                                                                                                                                                                               |
| `services/document_service.py`                                               | +131/−8      | `publish_minutes` gains `refresh_only` (re-render in place without a new version, for an addendum); stamps `MinutesAttachment.published_at` for the attachments list a copy publishes; `_attachments_html` (escaped); election-result correction/supersession HTML (escaped); attendance now lists a "Represented by proxy" row. Feature 24 (Minutes)-owned; reviewed only for the part reaching the documents library |
| `services/print_document_service.py`                                         | +13/−4       | Shift roster seat column now reads a department's custom seat labels (`department_seat_labels`) instead of only the built-in name. Feature 14/15 (Equipment check/Scheduling)-owned; pure print-string change, no ACL surface                                                                                                                                                                                          |
| `frontend/src/pages/DocumentsPage.tsx`                                       | +17/−7       | Mounts the new `PublishedMinutesAttachments` component on a minutes-sourced document; file type now shown via `fileTypeLabel()` ("PDF", "Word") instead of the raw MIME string in capitals; `data-label`/`rwd-table-lead` added to the list view's cells for the mobile reflow table                                                                                                                                   |
| `frontend/src/components/documents/PublishedMinutesAttachments.tsx` (+ test) | new (116+79) | Lists and downloads the files published with a minutes document, from a `Paperclip` button beside it in both grid and list view                                                                                                                                                                                                                                                                                        |
| `frontend/src/utils/fileTypeLabel.ts` (+ test)                               | new          | MIME-type → human label lookup, pure string mapping, no injection surface                                                                                                                                                                                                                                                                                                                                              |

`station_documents.py`, `legal_documents.py`, `api/public/legal.py`,
`legal_service.py`, `models/legal.py`, `models/document.py`,
`schemas/legal.py`, `admin_only_folder_digest.py`, `mcp/tools/documents.py`
and `frontend/src/pages/LegalPage.tsx` are byte-identical to pass 14.

Two migrations landed in this window touch this feature's tables, both
reviewed in full:

- `a42466630e74` ("Minutes attachments in the published copy…") — adds
  nullable `minutes_attachments.published_at`; the same owner decision as
  the new routes above, Feature 24-owned, table/column-existence-guarded
  (pitfall #26), idempotent, reversible.
- `986b38c2086b` ("Refile facility files filed outside the facility
  folders", FAC-13) — Feature 12 (Facilities)-owned, but writes directly to
  `document_folders` and `documents`. Reviewed for this feature's own
  invariants: guards on `{document_folders, documents, facilities}` all
  existing before running at all (pitfall #26), is per-organization
  (`_Tree` keyed by `organization_id`), records every move and every folder
  it creates in a dedicated `facility_outside_refile_backfill` table created
  only when there is something to record, and the downgrade replays those
  records in reverse, deleting a folder it created only once empty. No
  document or folder is moved outside its own organization. Left to
  Feature 12's own row for the Facilities-side decisions it embodies.

No other migration in this window touches `document_folders`, `documents`,
`legal_documents`, or `legal_document_revisions`
(`git diff --name-only 2b1884237..HEAD -- backend/alembic/versions`, 83
files, grepped for the four table names).

**Routes: 26, up from 24** (re-enumerated by AST, not grepped:
`documents.py` 17 — up from 15, the two new routes above —
`station_documents.py` 2, `legal_documents.py` 7, identical to pass 14). The
unauthenticated `api/public/legal.py` route (1, unchanged, already named as
intentionally public with its own rate limit since pass 1) is tracked
separately from this running total per this file's established convention.
Both new routes carry `Depends(require_permission("documents.view"))` —
the same permission as the pre-existing `GET /{document_id}` and
`GET /{document_id}/download`, not a baseline/rank grant.
`check_route_permissions.py --strict` — 302 routes repo-wide, 0
errors/warnings.

### New surface — reviewed in full

**What it is.** Owner decision 2026-11-01: a document published from meeting
minutes now lists the files that were filed with those minutes at
publish time, and a reader of the document can open them without also
holding whatever lets them open the minutes record directly.

- **Tenant isolation and ACL both hold (XC-3).** `_published_minutes`
  (`documents.py:724-752`) resolves the document through the existing
  org-scoped `get_document_by_id(document_id, org_id)` and then re-runs the
  same `can_access_document` folder-ACL check `GET /{document_id}` uses —
  not a new or weaker check. It then requires the `MeetingMinutes` row to
  match on `id` **and** `organization_id` **and**
  `published_document_id == document.id` — a client cannot point the route
  at an unrelated minutes record even within the same org, because the
  minutes must themselves name this exact document as their published copy.
  `_published_attachments_query` (`documents.py:755-761`) then filters
  `MinutesAttachment` on `minutes_id` **and** `organization_id` **and**
  `published_at IS NOT NULL` — the last clause is what keeps the list to
  exactly the files that specific publish stamped (see below), not every
  file ever filed with the minutes, some of which may have been added after
  an executive-session publish and must wait for the next one.
  `download_published_minutes_attachment` additionally filters on
  `attachment_id`, so an id for another minutes record's attachment 404s
  rather than resolving.
- **Fails closed with a uniform 404, not a distinguishing error.** A
  document that does not exist, one the caller cannot open under its
  folder's ACL, one not sourced from minutes, and one whose minutes record
  does not (or no longer) name it as the published copy all raise the same
  `404 "Document not found"` / `"Document has no attachments"` — a caller
  probing ids learns nothing about which case applies.
- **The attachment response schema is deliberately narrow.**
  `PublishedMinutesAttachmentResponse` (`schemas/documents.py`) carries no
  `file_path` and no uploader field — a reader is told what the file is
  (title, category, original name, MIME type, size, hash) and opens it only
  through the download route, which resolves the path itself
  (`MinutesRecordService.serve_attachment`, pre-existing, unchanged — still
  resolves through `file_storage.resolve(..., StorageArea.MINUTES_ATTACHMENTS)`
  before serving, the same containment check reviewed for this area in
  earlier passes of the infrastructure it belongs to).
- **The `published_at` stamp is the mechanism that keeps the list accurate,
  not merely a timestamp.** `publish_minutes` (`document_service.py:287-298`)
  stamps every `MinutesAttachment` row matching the minutes at the moment of
  that publish — org-scoped query, in the same transaction as the document
  write. A file filed with the minutes after a publish is not retroactively
  added to an already-published copy's list; the next publish (or the new
  `refresh_only` re-render) stamps it. This matches the migration's own
  stated intent (`a42466630e74`'s docstring) and was checked against the
  code, not assumed from the docstring.
- **Audit logging on download, ids only.**
  `download_published_minutes_attachment` logs
  `document_id`/`minutes_id`/`attachment_id` — no file name, no title, no
  PHI/PII (CHECKLIST.md §5).
- **Frontend matches the backend's own gate, not a re-derivation** (pitfall
  #29): `PublishedMinutesAttachments` is mounted whenever
  `doc.source_type === 'meeting_minutes'` — a cheap display hint, not an
  authorization decision, since the backend re-checks `can_access_document`
  on every call regardless of what the frontend renders. No
  `window.confirm`, no `dangerouslySetInnerHTML`; the component only
  fetches on open (confirmed by its own test, "asks for nothing until it is
  opened") and surfaces a failed load distinctly from an empty list (a
  network error must not read as "nothing was published").
- **`refresh_only`'s addendum path cannot be used to backdate or hide an
  edit.** It keeps the existing document's `published_revision_version` and
  `published_at` (`document_service.py:318-323` — the increment is skipped
  specifically `if not refresh_only`), and is unreachable without a
  published copy already on file (`raise ValueError` otherwise,
  `document_service.py:325`) — reviewed as Feature 24's own change; the
  only part of it reaching this feature is the attachment-stamping call
  inside the same method, covered above.
- **Election-result correction/supersession HTML** (`document_service.py`,
  `_election_results_html`) — Feature 24/06-owned (Minutes/Elections), the
  `reason` field and the computed day are both passed through `escape()`
  before interpolation, consistent with every other field in this render;
  no new unescaped user text reaches the documents library's published HTML.
- **Print-roster seat-label change** (`print_document_service.py`) — reads
  `department_seat_labels(db, organization_id)`, itself org-scoped
  (Scheduling-owned); no new ACL surface, pure label substitution in a
  print string.

**0 fixes applied, 0 new findings.** DOC-31 (the only standing item) was
re-verified against the current, unchanged code — see below.

### DOC-31 — re-confirmed OPEN, unaffected

`_release_document_references`'s refusal check (`documents_service.py:1524,
1544`) is still a plain `SELECT`, not `.with_for_update()`, on the
referencing `PurchaseRequest`/`ExpenseReport` rows before refusing a
receipt-document delete — confirmed by direct read this pass, byte-identical
to pass 14 (`documents_service.py` carries zero diff since baseline).
Already in `docs/KNOWN_LIMITATIONS.md`; no new information.

No other standing OPEN/FLAGGED finding exists for this feature (passes 9-14
all closed with none besides DOC-31).

## Completion gate

| Check                                                                                                                                            | Result                                          |
| ------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------- |
| `flake8 app/ tests/ alembic/`                                                                                                                    | ✅ 0 violations                                 |
| `black --check app/ tests/ alembic/`                                                                                                             | ✅ 2981 files unchanged                         |
| `isort --check-only app/ tests/ alembic/`                                                                                                        | ✅ clean                                        |
| `python3 scripts/validate_migrations.py --strict`                                                                                                | ✅ 734 revisions, single head `f4583df5025b`    |
| `python3 scripts/check_route_permissions.py --strict` (repo root)                                                                                | ✅ 302 routes, 0 errors, 0 warnings             |
| `pytest tests/ -k "document or legal or station_document or facility_folder or folder or admin_only or minutes_attachment or published_minutes"` | ✅ 671 passed, 1 pre-existing skip (`py_vapid`) |
| `cd frontend && npm run typecheck`                                                                                                               | ✅ 0 errors                                     |
| `cd frontend && npm run lint`                                                                                                                    | ✅ 0 errors, 0 warnings                         |
| `npx vitest run src/pages/DocumentsPage.test.tsx src/components/documents src/pages/LegalPage.test.tsx src/utils/fileTypeLabel.test.ts`          | ✅ 68 passed (5 files)                          |

No source file needed a fix this pass — the new surface was already built
and tested by owner-direct work before this pass began; this pass verified
it against all seven checklist dimensions and found it sound. Only this
findings file and `PROGRESS.md` were updated.

## Next

Feature 11 (Inventory).

---

## Pass 14 (2026-11-01)

**Watchdog pickup.** The dedicated `/loop 30m /security-review` session
(`session_011T1ZyyLrD5HagusgK9uDw2`) remains unreachable per `ListAgents`.
`gh api search/issues` (`is:pr is:open head:claude/security-review`) returned
0 results: PR #3911 (Feature 09, Medical screening, pass 14) had already
merged (`6a1ad334f`); row 09 was already ✅ from that PR's own commit. Row 10
(Documents & legal) was the next `⬜`, confirmed fresh against the rotation
table on a freshly pulled `main`.

**Baseline** `e8a5c00b0` (PR #3816's merge, pass 13). `git diff --numstat`
against it, across the full declared scope (`documents.py`,
`station_documents.py`, `legal_documents.py`, `api/public/legal.py`,
`documents_service.py`, `document_service.py`, `print_document_service.py`,
`legal_service.py`, `admin_only_folder_digest.py`, `models/document.py`,
`models/legal.py`, `schemas/documents.py`, `schemas/legal.py`,
`mcp/tools/documents.py`, `DocumentsPage.tsx`, `LegalPage.tsx`, and the
`documents/` frontend components): **zero backend files changed** — every
one of the fourteen backend files listed above, including
`api/public/legal.py`, is byte-identical to pass 13. Only three frontend
files carry a diff, all cosmetic:

| File                                                           | +/−     | What changed                                                                                                                                                                                                                                                                                                                            |
| -------------------------------------------------------------- | ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `frontend/src/pages/DocumentsPage.tsx`                         | +50/−41 | The page header JSX was extracted into a local `pageHeader` constant so it also renders during the initial folder-loading state (previously a bare full-screen spinner, which made the page jump ~400px once folders loaded). Same `canManage` gate, same two button handlers, same markup — a dedup/layout fix, not a behavior change. |
| `frontend/src/components/documents/AdminOnlyFoldersNotice.tsx` | +5/−6   | Swapped a hand-rolled flex-row class string for the shared `split-row`/`split-row-main`/`split-row-aside` utilities (CLAUDE.md's "define it as an `@utility`" pattern). Same content, same `key={folder.id}`, same buttons.                                                                                                             |

No route added or removed, no permission string changed, no migration. Two
further frontend diffs this window (`OrgChartNodeModal.tsx`, `OrgChartPage.tsx`
— `alert-error` → `alert-danger` class rename) belong to the governance
module, not this feature's declared scope, and are left to Feature 02's own
row.

**Routes: 24, unchanged** (re-enumerated by AST, not grepped: `documents.py`
15, `station_documents.py` 2, `legal_documents.py` 7 — identical to pass 13's
table). `check_route_permissions.py --strict` — 283 routes repo-wide, 0
errors/warnings. No migration landed in this window touches
`document_folders`, `documents`, `legal_documents`, or
`legal_document_revisions` (checked `git log e8a5c00b0..HEAD --
backend/alembic/versions`: 25 unrelated migrations, all from other rotation
rows — membership pipeline, scheduling, elections, weather/integrations,
shift evaluations).

### Reviewed in full

- **`_release_document_references`** (`documents_service.py:1500-1580`) —
  read directly, not assumed unchanged from the diff stat: still a plain
  `SELECT` (not `.with_for_update()`) on `PurchaseRequest`/`ExpenseReport`,
  still filtered on `organization_id == org_id` on both queries (XC-3 holds).
  Byte-identical to pass 13's description — this is DOC-31's subject, below.
- **DocumentsPage.tsx's header extraction** — confirmed it is purely
  presentational: the `canManage` conditional, the `New Folder`/`Upload
Document` button `onClick` handlers (`setFolderAccess(EMPTY_FOLDER_ACCESS)`
  / `setCreateFolderError(null)` / `setShowCreateFolder(true)`;
  `handleOpenUploadModal`), and every class are copied verbatim into the new
  `pageHeader` constant and referenced from both the loading-state return and
  the main return — no new conditional, no new state, no new call.

## Findings — 0 fixed, 0 new findings

- **DOC-31 — LOW — FLAGGED — re-confirmed OPEN, unaffected.**
  `_release_document_references`'s refusal check
  (`documents_service.py:1524, 1544`) is still a plain `SELECT`, not
  `.with_for_update()`, on the referencing `PurchaseRequest`/`ExpenseReport`
  rows before refusing a receipt-document delete — confirmed by direct read
  this pass, zero diff since pass 13. Already in `docs/KNOWN_LIMITATIONS.md`;
  no new information.

No other standing OPEN/FLAGGED finding exists for this feature (passes 9-13
all closed with none besides DOC-31).

## Completion gate

| Check                                                                                                                                                                                            | Result                                          |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------- |
| `flake8 app/ tests/ alembic/` (`flake8==7.4.1`)                                                                                                                                                  | ✅ 0 violations                                 |
| `black --check app/ tests/ alembic/` (CI-pinned `black==26.10.1`, installed alongside a stale `26.5.1` shadowing it on `PATH` — invoked via `/usr/local/bin/black` to confirm the pinned binary) | ✅ 2776 files unchanged                         |
| `isort --check-only app/ tests/ alembic/` (`isort==9.0.2`)                                                                                                                                       | ✅ clean                                        |
| `python3 scripts/validate_migrations.py --strict`                                                                                                                                                | ✅ 684 revisions, single head `5781476f2012`    |
| `python3 scripts/check_route_permissions.py --strict` (repo root)                                                                                                                                | ✅ 283 routes, 0 errors, 0 warnings             |
| `pytest tests/ -k "document or legal or station_document or facility_folder or folder or admin_only"`                                                                                            | ✅ 656 passed, 1 pre-existing skip (`py_vapid`) |
| `cd frontend && npm run typecheck`                                                                                                                                                               | ✅ 0 errors                                     |
| `cd frontend && npm run lint`                                                                                                                                                                    | ✅ 0 errors, 0 warnings                         |
| `npx vitest run` (DocumentsPage × 3, legal/LegalPage × 2, governance/LegalDocumentsPage, `components/documents`)                                                                                 | ✅ 83 passed (8 files)                          |

No source file needed a fix this pass — only this findings file and
`PROGRESS.md` were updated.

## Next

Feature 11 (Inventory).

---

## Pass 13 (2026-10-29)

**Watchdog pickup.** `list_pull_requests` (state=open) returned 0 results, and
no Claude session was reachable via `ListAgents` (the dedicated `/loop 30m
/security-review` session, `session_011T1ZyyLrD5HagusgK9uDw2`, remains
unreachable). PR #3813 (Feature 09, Medical screening, pass 13) had already
merged, with no open rotation PR behind it. Rotation row 10 (Documents &
legal) was the next `⬜`, confirmed by re-reading `PROGRESS.md`'s most recent
"next is Feature" note.

**Baseline** `d589326f` (PR #3734's merge, pass 12). `git diff --stat` against
it, across the declared scope (`documents.py`, `station_documents.py`,
`legal_documents.py`, `documents_service.py`, `print_document_service.py`,
`legal_service.py`, `document_service.py`, `models/legal.py`,
`models/document.py`, `schemas/legal.py`, `schemas/documents.py`,
`admin_only_folder_digest.py`, `DocumentsPage.tsx`, `LegalPage.tsx`, and the
`documents/` frontend components) found exactly one changed file:

| File                            | +/−     | What changed                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ------------------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `services/documents_service.py` | +24/−10 | Part of a cross-cutting, repo-wide fix (`b4d9388a`, "Cap the refusals that join a list from data", 7 services touched) that rewraps four error messages — `release_position_from_folders`'s "only position that opens these folders", `allowed_roles`/`required_permissions` unknown-value refusals, and `_release_document_references`'s two past-draft refusals — through the new shared `list_within_detail_limit()` helper (`app/core/utils.py:75`). Previously a long `', '.join(...)` of client-/org-chosen names could push the message past `safe_error_detail`'s 300-character cap, collapsing it to a content-free "An unexpected error occurred." The helper keeps items in order while they fit and appends "and N more"; wording is byte-identical whenever the list already fit. No new query, no permission or org-scoping change, no behavior change to which refusals fire — only how their message is built. |

No new or changed route (24, re-enumerated this pass **by AST** rather than
`grep -c` — `documents.py` 15, `station_documents.py` 2, `legal_documents.py`
7 — identical count and identical set to pass 12) and no feature-specific
migration. `Depends(` counts per file (32/4/14) also match pass 12 exactly,
confirming no auth-dependency regression.

### Reviewed in full

- **`list_within_detail_limit()` itself** (`app/core/utils.py:75-105`) —
  pure string composition, no SQL/HTML/shell context, so there is no
  injection surface in capping a message; it is also already covered by this
  repo-wide commit's own tests (shared across the 7 services it touched, not
  re-derived here).
- **`_release_document_references`** (`documents_service.py:1500-1580`) —
  the two queries this pass's diff touches are unchanged except for the
  message wrapper: still `PurchaseRequest.organization_id == org_id` /
  `ExpenseReport.organization_id == org_id` filtered selects (XC-3 holds),
  still plain `SELECT`s with no `.with_for_update()` — i.e. DOC-31, re-read
  below, is unaffected by this diff.
- **LIKE escaping / CSV export** — re-grepped rather than assumed: the one
  search path (`documents_service.py:1700-1702`) still passes
  `escape=LIKE_ESCAPE_CHAR` on all three `ilike()` calls; no `csv.writer`/
  `csv.DictWriter` anywhere in this feature's endpoint or service files.

## Findings — 0 fixed, 0 new findings

- **DOC-31 — LOW — FLAGGED — re-confirmed OPEN, unaffected.**
  `_release_document_references`'s refusal check (`documents_service.py:1524,
1544`) is still a plain `SELECT`, not `.with_for_update()`, on the
  referencing `PurchaseRequest`/`ExpenseReport` rows before refusing a
  receipt-document delete — byte-identical logic to pass 11/12, confirmed by
  direct read this pass (only the raised message's construction changed, not
  the query). Already in `docs/KNOWN_LIMITATIONS.md`; no new information.

No other standing OPEN/FLAGGED finding exists for this feature (passes 9-12
all closed with none besides DOC-31).

## Completion gate

| Check                                                                                                   | Result                                          |
| ------------------------------------------------------------------------------------------------------- | ----------------------------------------------- |
| `flake8 app/ tests/ alembic/`                                                                           | ✅ 0 violations                                 |
| `black --check app/ tests/ alembic/`                                                                    | ✅ 2714 files unchanged                         |
| `isort --check-only app/ tests/ alembic/`                                                               | ✅ clean                                        |
| `python3 scripts/validate_migrations.py --strict`                                                       | ✅ 667 revisions, single head `b74bcce55c11`    |
| `python3 scripts/check_route_permissions.py --strict` (repo root)                                       | ✅ 279 routes, 0 errors, 0 warnings             |
| `pytest tests/ -k "document or legal or station_document or facility_folder or folder or admin_only"`   | ✅ 650 passed, 1 pre-existing skip (`py_vapid`) |
| `cd frontend && npm run typecheck`                                                                      | ✅ 0 errors                                     |
| `cd frontend && npm run lint`                                                                           | ✅ 0 errors, 0 warnings                         |
| `npx vitest run src/pages/DocumentsPage.test.tsx src/components/documents src/pages/LegalPage.test.tsx` | ✅ 51 passed (3 files)                          |

No source file needed a fix this pass — only this findings file and
`PROGRESS.md` were updated.

## Next

Feature 11 (Inventory).

---

## Pass 12 (2026-10-26)

**Watchdog pickup.** `search_pull_requests` (`is:pr is:open head:claude/security-review-`)
returned 0 open PRs, and no Claude session was reachable via `ListAgents`
(the dedicated `/loop 30m /security-review` session, `session_011T1ZyyLrD5HagusgK9uDw2`,
is still unreachable). PR #3711 (Feature 09, Medical screening, pass 12) had
already merged, docs-only, with no open rotation PR behind it — confirmed via
the same `search_pull_requests` query immediately before this pass began.
Rotation row 10 (Documents & legal) was the next `⬜`.

**Baseline** `f8d0a41f` (PR #3579's merge, pass 11). `git diff --stat` against
it, across the declared scope (`documents.py`, `station_documents.py`,
`legal_documents.py`, `documents_service.py`, `print_document_service.py`,
`legal_service.py`, `models/legal.py`, `schemas/legal.py`,
`admin_only_folder_digest.py`, `document_service.py`, `DocumentsPage.tsx`,
`LegalPage.tsx`, and the `documents/` frontend components) found exactly one
changed file:

| File                 | +/−   | What changed                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| -------------------- | ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `models/document.py` | +9/−3 | Part of the repo-wide 99-column `NOT NULL` sweep (`609e04d2`, "Make 99 columns NOT NULL in the models, as upgraded databases already are"): `DocumentFolder.is_system`/`.sort_order` and `Document.document_type` tightened from `Optional` to required, each with a `server_default` matching the value every upgraded database already has. The companion migration (`6dce1364ff7e`) backfills any stray NULL to the default and skips already-NOT-NULL columns and absent tables, satisfying CLAUDE.md Pitfall #35. Cross-cutting; reviewed as its own change outside this feature (same disposition pass 13's Membership-pipeline review gave its 3 columns from the same sweep). No behavior change to any endpoint, service method, or permission check in this feature. |

No new or changed route (24, re-enumerated by grep over the three endpoint
files' `@router.` decorators — identical count to pass 11) and no
feature-specific migration.

## Findings — 0 fixed, 0 new findings

Nothing in the feature's own code moved this pass. The one standing item from
pass 11 was re-checked against the (unchanged) code it concerns:

- **DOC-31 — LOW — FLAGGED — re-confirmed, unaffected.**
  `documents_service.py`'s `_release_document_references` is byte-identical to
  pass 11 — still a plain `SELECT`, not `.with_for_update()`, on the
  referencing `PurchaseRequest`/`ExpenseReport` rows before refusing a
  receipt-document delete. Already mirrored in `docs/KNOWN_LIMITATIONS.md`;
  no new information this pass.

No other standing OPEN finding exists for this feature (pass 10 and pass 11
both closed with none carried forward).

## Completion gate

| Check                                                                                                   | Result                                          |
| ------------------------------------------------------------------------------------------------------- | ----------------------------------------------- |
| `flake8 app/ tests/ alembic/` (CI-pinned 7.4.1)                                                         | ✅ 0 violations                                 |
| `black --check app/ tests/ alembic/` (CI-pinned 26.10.1)                                                | ✅ 2660 files unchanged                         |
| `isort --check-only app/ tests/ alembic/` (CI-pinned 9.0.2)                                             | ✅ clean                                        |
| `python3 scripts/validate_migrations.py --strict`                                                       | ✅ 653 revisions, single head `0a8d11fcada1`    |
| `python3 scripts/check_route_permissions.py --strict`                                                   | ✅ 278 routes, 0 errors, 0 warnings             |
| `pytest tests/ -k "document or legal or station_document or facility_folder or folder or admin_only"`   | ✅ 647 passed, 1 pre-existing skip (`py_vapid`) |
| `cd frontend && npm run typecheck`                                                                      | ✅ 0 errors                                     |
| `cd frontend && npm run lint`                                                                           | ✅ 0 errors, 0 warnings                         |
| `npx vitest run src/pages/DocumentsPage.test.tsx src/components/documents src/pages/LegalPage.test.tsx` | ✅ 51 passed (3 files)                          |

No source file needed a fix this pass — only this findings file and
`PROGRESS.md` were updated.

## Next

Feature 11 (Inventory).

---

## Pass 11 (2026-10-23)

**Watchdog pickup.** `search_pull_requests` (`is:open head:claude/security-review-`)
returned 0 open PRs and the dedicated `/loop 30m /security-review` session was
not reachable (`ListAgents`). PR #3577 (Feature 09, Medical screening, pass 11)
had already merged, docs-only — not independently recordable. Rotation row 10
was the next `⬜`.

**Baseline** `f3f0829d` (PR #3431's merge, pass 10). Delta by `git diff
--numstat` against it, across the full declared scope plus backing services —
only three files carry a real change; `station_documents.py`, `legal_documents.py`,
`legal_service.py`, `models/legal.py`, `schemas/legal.py`, `models/document.py`,
`schemas/documents.py` and `admin_only_folder_digest.py` are byte-identical to
pass 10:

| File                                   | +/−     | What changed                                                                                                                                                                                                                                                                                                                                                                               |
| -------------------------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `endpoints/documents.py`               | +4/−7   | `download_document`/`upload_document` moved from `os`/`asyncio.to_thread` + `stored_file_response` onto the shared async `file_storage_service` interface (the cross-cutting storage-backend abstraction, reviewed elsewhere per-feature; checked only at this feature's two call sites)                                                                                                   |
| `services/documents_service.py`        | +94/−14 | New `_release_document_references`: a document delete now refuses (`ValueError` → 400) when it is the receipt on a non-draft purchase request or expense report, instead of silently `SET NULL`-ing the reference; still clears a minutes row's `published_document_id` unconditionally. Backing-file removal also moved onto `file_storage_service`                                       |
| `services/document_service.py`         | +11/−9  | Minutes→document HTML rendering: motions now filtered through `recorded_motions()` (Minutes-owned; reviewed only for this library-facing render) and a new `acceptance_label` appended (escaped); an action item's `due_date` is now read as a stored calendar day (`stored_calendar_day`) rather than converted through the org timezone, for a due-by date that is a day, not an instant |
| `frontend/src/pages/DocumentsPage.tsx` | +4/−4   | Delete-document failure now surfaces the backend's `detail` message (`getErrorDetail`) instead of a fixed string — this is what makes the new refusal above legible to the caller; one contrast-only amber shade bump                                                                                                                                                                      |

No new/changed routes (still 24; `check_route_permissions.py --strict` — 273
total, 0 errors, 0 warnings) and no new migration.

### Reviewed in full

- **File-storage-interface swap in `documents.py` (`download_document`,
  `upload_document`).** `file_storage.exists`/`file_storage.file_response`/
  `file_storage.delete_quietly` are called with the _same_ `resolved_path` the
  pre-existing `file_storage.resolve(document.file_path, organization_id,
StorageArea.DOCUMENTS)` confinement check already produced (DOC-24) — the
  confinement check itself is untouched by this diff, so the path-traversal
  guard still runs before any of the new calls. `file_response` is passed the
  same `media_type`/`filename` arguments as the old `stored_file_response`
  call. No behavior change; verified by reading `file_storage_service.py`'s
  `exists`/`delete`/`delete_quietly`/`file_response` (lines 932–985), each a
  thin `asyncio.to_thread` wrapper around the resolved backend, same as the
  one-call-site version this replaces.
- **`_release_document_references` (new).** Runs inside `delete_document` and
  the folder-cascade `delete_folder`, in both cases on a `document_ids` set
  already resolved against the caller's `organization_id` — the single-delete
  path via `get_document_by_id(document_id, organization_id, for_update=True)`,
  the cascade path via `_lock_subtree_documents(subtree_ids, organization_id)`
  — so both of its own queries (`PurchaseRequest`/`ExpenseReport` lookups,
  each additionally filtered on `organization_id` directly) are reachable only
  for already-org-scoped ids (XC-3). It runs, and can raise, strictly before
  `_delete_facility_document_references` and the row delete/commit — both
  endpoints wrap the call in `handle_service_errors(...)` (`documents.py:404`,
  `:823`), so the `ValueError` becomes a safe 400 via `safe_error_detail()`,
  and nothing has been written when it raises. The `MeetingMinutes.
published_document_id` clear is an unconditional `UPDATE ... WHERE
organization_id == org_id`, also org-scoped.
- **Minutes-rendering delta (`document_service.py`), library-facing part
  only.** `recorded_motions()`/`acceptance_label()` are Feature 24's own
  helpers; the output reaching this feature's published-document HTML is
  still run through `escape()` before being appended (consistent with every
  other field in this render — no new unescaped user text). `stored_calendar_day`
  is a plain date read, not a security-relevant change.
- **`getErrorDetail` usage (frontend).** Reads `response.data.detail`, which
  for this call is exactly the `safe_error_detail()`-sanitized `ValueError`
  message set above — not a new information-disclosure surface, since every
  message `_release_document_references` raises is already written to name
  only the request/report number (no PII, no path, no SQL).

### DOC-31 — LOW — FLAGGED → ✅ RESOLVED 2026-11-05 — `_release_document_references`'s refusal check is a read, not a locking read

`_release_document_references` selects `PurchaseRequest`/`ExpenseReport` rows
by status with a plain `SELECT`, not `.with_for_update()`. A purchase request
sitting in `DRAFT` passes the check and the document delete proceeds; if
another transaction concurrently submits that same request past `DRAFT`
between this `SELECT` and the deleting transaction's commit, the request can
still end up referencing a document that no longer exists — the exact silent
loss this pass's fix exists to prevent, reached through a race instead of
through the missing check. The window is narrow (one request/response's own
transaction) and the outcome is never worse than the pre-pass-11 behavior
(a `SET NULL`'d or dangling receipt reference), so this is not a regression,
only an unclosed gap in the new guard.

Not fixed here: a correct fix means locking `PurchaseRequest`/`ExpenseReport`
rows for update inside a document-delete transaction, which introduces a new
cross-feature lock-ordering question against Finance's own locking
conventions (Pitfall #27) that this pass should not decide unilaterally.
Mirrored to `KNOWN_LIMITATIONS.md`.

**✅ Resolved 2026-11-05 (owner decision 2026-11-01: agree a lock order and
lock).** Built outside this rotation; the next pass verifies it. The
canonical lock order at the top of `documents_service.py` now spans both
features — document folder, document, then the referencing record (facility
reference, purchase request, expense line, expense report). The guard reads
purchase requests and expense lines `FOR UPDATE NOWAIT` (the `SET NULL` key
writes them) and their reports `LOCK IN SHARE MODE NOWAIT`
(`app/utils/document_locks.py`), so it sees a submit committed after the
snapshot and holds a draft a draft until the delete ends. It never waits on
a finance or minutes row, since those writers can hold their record and then
need the document; a row in flight is refused with a "try again" 400. Two
deadlocks found on the way are fixed with it: Finance's purchase and report
are now locked purchase-first on every path, and the minutes clear takes only
the rows naming the document (`published_document_id` indexed, migration
`c6b690cc33d6`) with NOWAIT. The reimbursement path share-locks the receipt before the
purchase and the receipt uploads share-lock Finance > Receipts before the
record, so Finance takes the document side first wherever it writes a
reference. `tests/test_document_receipt_reference_race.py` and
`tests/test_cross_feature_lock_order.py` (twelve two-connection tests, all
seen failing before the fix). See
`KNOWN_LIMITATIONS.md` → DOC-31.

**0 fixes applied this pass, 1 new finding flagged (DOC-31, LOW).** No standing
OPEN finding carried from pass 10 (pass 10 closed with none).

## Completion gate

| Check                                                                                                 | Result                                                                                                  |
| ----------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| Code changes this pass                                                                                | none — review only; the reviewed delta had already landed from owner-direct work before this pass began |
| `flake8 app/ tests/ alembic/` (pinned 7.3.0)                                                          | clean                                                                                                   |
| `black --check app/ tests/ alembic/` (pinned 26.5.1)                                                  | clean, 2567 files unchanged                                                                             |
| `isort --check-only app/ tests/ alembic/` (pinned 9.0.1)                                              | clean                                                                                                   |
| `python3 scripts/validate_migrations.py --strict`                                                     | 640 revisions, single head `cc8c16cb6d98`                                                               |
| `python3 scripts/check_route_permissions.py --strict` (repo root)                                     | 273 routes, 0 errors, 0 warnings                                                                        |
| `pytest tests/ -k "document or legal or station_document or facility_folder or folder or admin_only"` | 642 passed, 1 pre-existing skip (`py_vapid`)                                                            |
| `cd frontend && npm run typecheck`                                                                    | clean                                                                                                   |
| `cd frontend && npm run lint`                                                                         | clean                                                                                                   |
| `npx vitest run src/pages/DocumentsPage.test.tsx src/components/documents`                            | 51 passed (3 files)                                                                                     |

## Next

Feature 11 (Inventory).

---

## Pass 10 (2026-10-18)

**Watchdog pickup.** No `claude/security-review-*` PR was open
(`search_pull_requests`, `is:open head:claude/security-review`, 0 results) and
the dedicated `/loop 30m /security-review` session was not reachable
(`ListAgents`). PR #3427 (Feature 09, Medical screening, pass 10) had merged;
not independently recordable (docs-only). Rotation row 10 was the next `⬜`.
Separately, this watchdog's prior iteration found and fixed a 3-way forked
Alembic chain blocking `alembic upgrade head` repo-wide, in its own
standalone PR (#3426, merged) — unrelated to this feature, not repeated here.

**Baseline** `f0599488a` (PR #3262's merge, pass 9). Delta by `git diff
--numstat` against it, across the full declared scope plus backing services:

| File                                                                                                    | +/−      | What changed                                                                                                                                                                                             |
| ------------------------------------------------------------------------------------------------------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `endpoints/documents.py`                                                                                | +67/−0   | New `GET /folders/admin-only`, `POST /folders/{folder_id}/confirm-admin-only` (decision 30)                                                                                                              |
| `models/document.py`                                                                                    | +12/−0   | `DocumentFolder.admin_only_confirmed_at`/`admin_only_confirmed_by`                                                                                                                                       |
| `schemas/documents.py`                                                                                  | +5/−9    | Removed dead `DocumentCreate` (unused, app-review B8); `PublishedDocumentResponse.public_allowed`/`public_posted`                                                                                        |
| `services/documents_service.py`                                                                         | +201/−32 | `admin_only_folders`, `confirm_admin_only`, `active_full_administrators`, `_members_besides_admins`, reworked `_someone_but_admins_opens`                                                                |
| `services/document_service.py`                                                                          | +155/−16 | Executive-session minutes can now publish into a leadership-only folder; replacement-version note; attendance-listing filter (Minutes-owned, reviewed only for the documents-library surface it reaches) |
| `services/print_document_service.py`                                                                    | +21/−4   | Checklist count/presence label formatting (Equipment/Inventory-owned; pure print-string change, no ACL surface)                                                                                          |
| `services/admin_only_folder_digest.py`                                                                  | new      | Weekly digest email of admin-only folders to full administrators                                                                                                                                         |
| `pages/DocumentsPage.tsx`                                                                               | +7/−0    | Mounts `AdminOnlyFoldersNotice` for full administrators                                                                                                                                                  |
| migration `c903fc771081`                                                                                | new      | Adds the two nullable columns; table-existence-guarded, idempotent, reversible                                                                                                                           |
| `station_documents.py`, `legal_documents.py`, `legal_service.py`, `models/legal.py`, `schemas/legal.py` | 0        | unchanged since pass 9                                                                                                                                                                                   |

The `document_service.py` minutes-publishing delta and the
`print_document_service.py` checklist-formatting delta belong to Feature 24
(Meetings & minutes) and Feature 11/14 (Inventory/Equipment check)
respectively; only the part that reaches the documents library (the new
executive-minutes folder and the published-HTML change) is reviewed here, per
this rotation's established practice for cross-cutting work landing in this
feature's backing files.

**Routes: 24, up from 22** (both additions are the decision-30 pair above;
AST walk over all three endpoint files, not grepped). Both carry
`Depends(require_permission("documents.manage"))` — not a baseline/rank
grant, consistent with every other route in this feature.

### New surface: decision 30 — reviewed in full

**What it is.** A folder can come to admit no active member but a full
administrator without anyone saving it — the last holder of its permission
or position leaves, is archived, or changes rank. Decision 29 (pass 4) only
catches this at save time; decision 30 adds a read-time check
(`DocumentsService.admin_only_folders`), a way to confirm the folder is
deliberately administrators-only (`confirm_admin_only`, dropped automatically
once someone else can open the folder again), and a weekly digest email
(`admin_only_folder_digest.py`) so an unattended change does not wait for an
administrator to happen by.

- **Tenant isolation intact.** `admin_only_folders` scopes its folder scan to
  `DocumentFolder.organization_id == organization_id`; `confirm_admin_only`
  resolves its target through `get_folder_by_id(folder_id, organization_id)`
  (org-scoped) before acting — XC-3. `active_full_administrators` and
  `_members_besides_admins` both filter on the same `organization_id`.
- **Fails safe for non-administrators.** `admin_only_folders` returns `[]`
  immediately when the viewer is not a full administrator
  (`_is_full_admin(_get_user_permissions(viewer))`, the same `FULL_ADMIN_PERMISSION
= "*"` check used everywhere else in this service) — a `documents.manage`
  holder who is not a full administrator gets an empty list from the
  backend regardless of what the frontend shows, and the frontend's own gate
  (`checkPermission('*')`, `DocumentsPage.tsx`) matches the same predicate
  rather than re-deriving it (pitfall #29).
- **`confirm_admin_only` cannot mark a folder that isn't actually
  shut.** It re-checks `_someone_but_admins_opens` itself and raises
  `ValueError` if a non-administrator can in fact open the folder — the
  confirmation can never be a claim nobody could verify.
  `confirm_admin_only_folder` (the endpoint) additionally re-checks
  `can_access_folder(..., require_write=True)` for the acting user before
  calling the service, the same gate `update_folder` uses — confirming is
  itself treated as a folder change.
- **The digest is the same source as the page, not a re-derivation**
  (pitfall #29 again): `send_admin_only_folder_digest` calls
  `DocumentsService.admin_only_folders` directly; "any full administrator is
  a valid viewer" holds because the function's output does not depend on
  which specific admin is passed, only on `_is_full_admin` gating the whole
  call. The digest is per-organization (`_for_each_org`, the established
  shared scheduled-task helper), at most once every 7 days per org
  (`_last_digest_day`/`_record_digest`, read from `organization.settings` via
  `copy.deepcopy()` before mutating — pitfall #12 compliant), and recorded
  only after at least one email actually sends, so a department whose mail
  is failing is retried the next day rather than silently skipped for a week.
  Recipients are filtered through `recipients_for(..., EmailKind.DOCUMENT_DUTIES,
department_required_kinds(organization))` — the same shared opt-in/required
  mechanism every other duty digest uses, correctly wired as a reader for a
  new optional `EmailKind` (pitfall #19: the kind has a sender, not merely a
  toggle).
- **New migration correct.** `c903fc771081` adds
  `admin_only_confirmed_at`/`admin_only_confirmed_by` to `document_folders`,
  guards every step on the table/column/FK not already existing (pitfall
  #26 — `document_folders` is a `create_all()`-only table on a fresh
  database), `admin_only_confirmed_by` is `nullable=True` with
  `ondelete="SET NULL"` (pitfall #2), and the downgrade drops both
  columns and the FK.
- **Executive-session minutes publishing (document_service.py, the part
  reaching this feature).** `allow_executive` is never client-supplied — it
  is derived server-side from `MinutesPublishingSettings.library_allowed(...)`
  in `minutes_publishing_service.py` (Feature 24's own settings resolution),
  not from request input. When allowed, `_executive_minutes_folder` files
  the copy into a `FolderVisibility.LEADERSHIP` folder (an existing,
  already-reviewed restricted tier — `documents.manage` holders only, not a
  new access model) created under a locked `Organization` row (pitfall #27's
  shape, preventing two concurrent first-publishes from creating duplicate
  folders), and **refuses** to publish if that folder's visibility was since
  widened away from `LEADERSHIP` — fails closed rather than filing
  closed-session content where every member can read it.
- **Test coverage matches the claims.** `test_folder_access_editor.py`
  covers decision 29/30 together: a probationary holder still counts as
  opening a folder (matching the documented `is_active` widening, not a
  silent behavior change), a personal folder is left out, only the topmost
  shut folder in a chain is listed, a confirmed folder is not re-listed, and
  only a full administrator is shown the list at all.
  `test_admin_only_folder_digest.py` (correctly `pytest.mark.integration`,
  uses `db_session` — pitfall #30b) covers the weekly cadence, opt-out,
  archived-administrator exclusion, a kept folder not being emailed, a
  failed send being retried the next day, and the scheduled task running
  per department.

**0 new findings, 0 fixes needed.** No standing OPEN finding carried from
pass 9 (pass 9 closed with none).

## Completion gate

| Check                                                                                                 | Result                                                                                                                                    |
| ----------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Code changes this pass                                                                                | none — review only; decision 30 and the executive-minutes publishing path were already landed by owner-direct work before this pass began |
| `flake8 app/ tests/ alembic/`                                                                         | clean                                                                                                                                     |
| `black --check app/ tests/ alembic/`                                                                  | clean                                                                                                                                     |
| `isort --check-only app/ tests/ alembic/`                                                             | clean                                                                                                                                     |
| `python3 scripts/validate_migrations.py --strict`                                                     | 1 head (after this watchdog's separate Alembic-fork fix, PR #3426)                                                                        |
| `python3 scripts/check_route_permissions.py --strict` (repo root)                                     | 0 errors, 0 warnings                                                                                                                      |
| `pytest tests/ -k "document or legal or station_document or facility_folder or folder or admin_only"` | 628 passed, 1 skipped (pre-existing, `pywebpush`)                                                                                         |
| `npm run typecheck` / `npm run lint` (frontend)                                                       | clean (both)                                                                                                                              |
| `npx vitest run src/pages/DocumentsPage.test.tsx src/components/documents`                            | 51 passed (3 files)                                                                                                                       |

## Next

Feature 11 (Inventory).

---

## Pass 9 (2026-10-15)

**Step 0.** No `claude/security-review-*` PR open (GitHub `pulls?state=open`,
filtered on head ref, 0 results). PR #3256 (Feature 09, Medical screening,
pass 9) merged docs-only — not a recordable event. Row 10 was the first `⬜`.

**Baseline** `bb6f0a7d` (PR #3160's merge, pass 8). Delta by
`git diff --numstat` against it:

| File                                                                                                    | +/−      | What changed                                                                                                                  |
| ------------------------------------------------------------------------------------------------------- | -------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `endpoints/documents.py`                                                                                | +13/−5   | `confirm_admin_only` passthrough on folder create/update; `GET /folders/role-options` now also returns `Position.id`          |
| `services/documents_service.py`                                                                         | +151/−21 | `allowed_roles` holds position **ids**, not slugs; `release_position_from_folders`; `_someone_but_admins_opens` (decision 29) |
| `models/document.py`                                                                                    | +20/−3   | `allowed_roles` comment; `TYPE_CHECKING`-only display attributes (not mapped)                                                 |
| `schemas/documents.py`                                                                                  | +6/−1    | `confirm_admin_only: bool = False` (not stored); `FolderRoleOption.id`                                                        |
| `services/document_service.py`                                                                          | +255/−22 | Published-minutes HTML: roll-call statuses, closed sessions, filed election results, rich-text sections                       |
| `pages/DocumentsPage.tsx`                                                                               | +18/−7   | Retries a create with `confirm_admin_only` after a `useConfirm()` dialog on error `LB-DOC-001`                                |
| migration `5b2e9c7d4a18`                                                                                | new      | Converts stored slugs to ids per organization; reversible                                                                     |
| `station_documents.py`, `legal_documents.py`, `legal_service.py`, `models/legal.py`, `schemas/legal.py` | 0        | unchanged since pass 8                                                                                                        |

The large `minute_service.py` / `models/minute.py` / `schemas/minute.py`
delta belongs to Feature 24 (Meetings & minutes) and is left to that row;
only the part that reaches the documents library — the published HTML in
`document_service.py` — is reviewed here.

**Routes: 22, unchanged** (13 `documents.py`, 2 `station_documents.py`, 7
`legal_documents.py`; decorator lists diffed line-for-line against the
baseline, identical). Folder create/update/delete and role-options remain
`documents.manage`.

### Verified good ✅

- **Positions by id close a real latent grant, and the migration fails
  closed.** A slug outlived its position, so a new position reusing a deleted
  one's slug silently inherited its folders. Ids are never reused.
  `_settle_access_fields` (`documents_service.py:927-945`) validates every
  supplied id against `Position.id` **in the caller's organization**
  (`Position.organization_id == organization_id`), so a foreign org's position
  id is a 400, not a stored cross-tenant reference (pitfall #14c).
  Migration `5b2e9c7d4a18` looks slugs up per `(organization_id, slug)`; a
  slug that matches no position is kept verbatim, and since a slug can never
  equal a UUID it keeps the folder closed rather than emptying the list into
  "no restriction". The frontend (`FolderAccessFields.tsx:72,147`) sends
  `role.id`. No other writer of `allowed_roles` exists (`grep` over
  `backend/app`; the MCP tool reads it only for truthiness).
- **Deleting a position cannot open a folder.** `release_position_from_folders`
  (`documents_service.py:212-260`) is org-scoped, locks the candidate folders
  `FOR UPDATE`, and **refuses** the delete when the position is an
  organization folder's only entry — emptying that list would open the folder
  to the whole department. Otherwise it rebuilds the list (a new list, not an
  in-place mutation — pitfall #12) and `RoleService.delete_role`
  (`role_service.py:486-490`) records the affected folders in the
  `role_deleted` audit event, in the same transaction as the delete.
- **The admin-only confirmation is a warning, not an authorization step.**
  `_someone_but_admins_opens` (`documents_service.py:816-863`) asks
  `can_access_folder` itself for every active non-administrator in the org,
  with ancestors resolved through the org-scoped `get_folder_by_id`, so it
  cannot disagree with the real check (pitfall #29). `confirm_admin_only`
  only skips that warning; the caller still needs `documents.manage`, and the
  shut-out check (`require_write=True` on the acting user) runs first and
  is not bypassable by it. On update the refusal rolls back before commit.
  The 400 reveals only that nobody else satisfies the rule, which the
  `documents.manage` holder could already derive from role-options and the
  permission catalog.
- **Published minutes HTML stays escaped.** Every new field interpolated in
  `document_service.py` — attendee name/role/note, closed-session reason,
  legal basis, summary, participant names and times, election title,
  contest titles, candidate names, vote counts, percentages, ballot title —
  passes through `html.escape`. Rich-text sections are re-cleaned on the way
  out with `sanitize_html` (`app/utils/rich_text.py`: `nh3` with a tag
  allowlist, only `a[href]` as an attribute, and `http`/`https`/`mailto` URL
  schemes), so a stored `javascript:` link or `<script>` cannot reach the
  documents viewer even if a write path skipped cleaning. The election-result
  and closed-session rows are selected by `minutes_id` **and**
  `organization_id`.
- **Pass 8's invariants hold:** the ancestor-AND walk in `can_access_folder`,
  the frozen access fields on personal folders, the General Documents filing,
  and the DOC-8 draft cap (`legal_service.py:54,299`, untouched) were re-read
  against current code.

**0 findings, 0 fixes.** No standing OPEN finding for this feature.

## Completion gate

| Check                                                                                           | Result                                                                                                                   |
| ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| Code changes this pass                                                                          | none                                                                                                                     |
| `flake8 app/ tests/ alembic/`                                                                   | clean                                                                                                                    |
| `black --check app/ tests/ alembic/`                                                            | clean                                                                                                                    |
| `isort --check-only app/ tests/ alembic/`                                                       | clean                                                                                                                    |
| `python3 scripts/validate_migrations.py --strict`                                               | 1 head, `1d65720bce34`                                                                                                   |
| `python3 scripts/check_route_permissions.py --strict` (repo root)                               | 0 errors, 0 warnings                                                                                                     |
| `pytest tests/ -k "document or legal or station_document or facility_folder or folder or role"` | 807 passed, 1 skipped, 0 failed                                                                                          |
| `npm run typecheck` / `npm run lint` (frontend)                                                 | clean (first typecheck failed on a stale local `node_modules` missing `@tiptap/*`; `npm ci` fixed it — no source change) |
| `vitest run src/pages/DocumentsPage.test.tsx src/components/documents`                          | 43 passed (2 files)                                                                                                      |

## Next

Feature 11 (Inventory).

---

## Pass 8 (2026-10-13)

**Watchdog pickup.** PR #3151 (Feature 09, Medical screening, pass 8) merged
2026-10-13T09:12:47Z, docs-only (findings doc + `PROGRESS.md` +
`KNOWN_LIMITATIONS.md`, no application code) — per `PROGRESS.md`'s own rule
that is not an independently recordable event, so nothing rode along
uncommitted from Step 0. Independently re-confirmed before starting
(`search_pull_requests`, `is:open head:claude/security-review-`, 0 results; no
stray `claude/security-review-*` remote branch) that no security-review PR or
branch was open. `PROGRESS.md`'s own Open-PR narrative pointer ("next is
Feature 10") was already current and matched the rotation table's next `⬜`.

**This was not a zero-delta pass.** Unlike passes 6/7, which found nothing in
scope had changed, a large, owner-direct file-storage hardening project
(`docs/FILE_STORAGE_HARDENING.md`, phases 1–5, 2026-10-08 → 2026-10-12, none of
it from this rotation) landed squarely in this feature's files between pass 7's
baseline and today. Baseline: `fe6876cd` (PR #2962's merge). Real delta,
confirmed by diffing file content directly against that baseline rather than
trusting `git log` — this repository's documented orphan/squash-merge artifact
surfaced again here (`git log fe6876cd..origin/main -- backend/app/api/public/legal.py`
listed a commit from an _unrelated_ feature's pass that turned out, on a direct
`git diff`, to touch zero lines of that file; content-diffing every declared
file against `fe6876cd` is what this pass relied on, not log output):

| File                                          | Diff size     | What changed                                                                                                                                               |
| --------------------------------------------- | ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `documents.py`                                | 430 lines     | New `GET /folders/role-options`; every folder-upload/move path now files into General Documents instead of leaving a document unfiled                      |
| `documents_service.py`                        | 1281 lines    | `_settle_access_fields` (the folder-access editor, decision 27), `general_folder`/`general_root`, module-rights gating, facility-tier lock-order additions |
| `legal_documents.py`                          | 167 lines     | New `GET /{document_type}/revisions` (DOC-8 paging)                                                                                                        |
| `legal_service.py`                            | 215 lines     | `list_revisions_page`, `_assert_under_draft_cap` (DOC-8 cap)                                                                                               |
| `models/document.py`                          | 484 lines     | `system_folder_fields`, per-module `*_FOLDER_PERMISSIONS` lists, `FACILITY_SUB_FOLDERS` tiers                                                              |
| `models/legal.py`                             | 87 lines      | mypy `Mapped`/`mapped_column` typing pass, no behavior change                                                                                              |
| `schemas/documents.py` / `schemas/legal.py`   | 67 / 29 lines | `FolderRoleOption`, `under_correction_since`, paging schemas                                                                                               |
| `mcp/tools/documents.py`                      | 51 lines      | `_open_folder_ids` now the SQL-CTE shape (already credited to PR #2954 in pass 7)                                                                          |
| `station_documents.py`, `api/public/legal.py` | 0 lines       | byte-identical to pass 7's baseline                                                                                                                        |
| `print_document_service.py`                   | 25 lines      | mypy-only helper extraction, no behavior change                                                                                                            |
| `document_service.py`                         | 107 lines     | `system_folder_fields` reuse; `under_correction_since` cleared on republish                                                                                |

All of it read in full against current code (not sampled against the diff),
and all of it credited to the owner-direct hardening project rather than to
this rotation, per the established precedent for cross-cutting work landing in
this feature's files (pass 7's treatment of PR #2954; the FAC-22–45 work
before it).

### DOC-8 — now fully resolved (was: owner decision, pending, as of pass 7)

Pass 7 (2026-10-06) left DOC-8 open, an owner decision. It was resolved in two
owner-direct commits after that pass closed: `d7a7fadd` (2026-10-11, paging —
`GET /legal-documents` now returns the first 10 drafts and first 10 history
entries per document type plus totals; `GET /legal-documents/{document_type}/revisions`
serves the rest) and `46bc7ff7` (2026-10-12, a per-member-per-type cap of 10
open drafts on `create_draft`, under a locked `users` row and a locking count
— pitfall #27's both halves). Independently re-verified this pass, not merely
credited from the commit messages:

- `LegalDocumentService.list_revisions_page` (`legal_service.py:119-160`) is a
  real SQL `LIMIT`/`OFFSET` query, newest-first with `id` as a tie-breaker, not
  a slice of an already-materialized list.
- `_assert_under_draft_cap` (`legal_service.py:250-304`) locks the proposer's
  own `users` row (org-scoped) before a locking `COUNT`, matching pitfall #27's
  "the count itself must be a locking read" — a plain `SELECT` under
  REPEATABLE READ would answer from a snapshot that predates the lock. Capped
  at exactly `MAX_OPEN_DRAFTS_PER_MEMBER = 10`, counting only `status ==
DRAFT`; publish/withdraw both free the slot.
- `GET /legal-documents` (`legal_documents.py:70-148`) calls
  `list_revisions_page` with `REVISION_PAGE_SIZE = 10` for both kinds, both
  document types — eight bounded queries, never an unbounded `.all()`.
- `docs/KNOWN_LIMITATIONS.md`'s "Documents — Legal Revision History Is
  Unbounded" entry is already marked resolved for both halves (reading
  2026-10-11, creation 2026-10-12) — no correction needed there.

**Disposition: FIXED** (by owner-direct work, outside this rotation; verified
sound here). No sibling of this class remains open in this feature.

### Everything else re-verified good, including the new surface ✅

- **Every document is now filed in a folder (Phase 5, 2026-10-11).**
  `upload_document` (`documents.py:434-454`) and `update_document`'s
  `folder_id: null` handling (`documents.py:680-684`) both resolve to
  `general_folder()` instead of leaving (or moving to) `folder_id = NULL`,
  closing the prior "unfiled documents are organization-wide, outside every
  folder's rights" gap. `general_folder`/`general_root`
  (`documents_service.py:383-421`) only ever resolve the existing General
  Documents system root or create one from `system_folder_fields("general")`
  — never a client-controllable shape. Migration `dcb8a46ac50c` backfills rows
  already unfiled, table-existence-guarded, reversible, and the General root it
  creates is recorded so a downgrade can remove it only if still empty — read
  in full, matches `docs/rules/migrations.md`.
- **The folder-access editor (decision 27) cannot be used to self-escalate.**
  `_settle_access_fields` (`documents_service.py:737-834`): `required_permissions`
  is validated against `get_all_permissions()`'s real catalog (unknown
  permission → 400); `allowed_roles` is validated against the caller's own
  organization's `Position.slug` rows (DOC-6-shaped FK check, not a bare
  string); a personal (`OWNER`-visibility) folder's access fields are frozen
  once created (re-sending the stored values is a no-op, anything else is a 400) — confirmed this holds on _create_ too (there is no path to create a new
  `OWNER` folder for someone else and no acting-user shut-out check skip).
  Every create/update that changes an access field re-checks
  `can_access_folder(..., require_write=True)` against the acting user
  afterward and rolls back with `_SHUT_OUT_MESSAGE` if it would lock them out —
  verified this is not merely a message check but an actual `ValueError` raise
  before `commit()` (`create_folder`/`update_folder`,
  `documents_service.py:281-288`, `723-731`). A built-in (system) folder's own
  module-rights list (`required_permissions`) cannot be changed at all, only
  narrowed with `allowed_roles`/leadership visibility — `is_system` is not a
  client-settable field on `DocumentFolderCreate`/`Update`
  (`schemas/documents.py`), so a caller cannot fabricate a folder the editor
  would treat as built-in.
- **Nesting cannot bypass a restrictive ancestor.** Traced the scenario a
  reviewer would reach for: a `documents.manage` + `members.manage` holder
  creating a wide-open child folder inside the gated Member Separations root.
  `can_access_folder`'s walk is an AND up the whole ancestry
  (`documents_service.py:485-537`), so an open child still fails at its
  restrictive parent for anyone who does not hold `members.manage` — the
  child's own permissiveness never short-circuits the parent's gate. No
  escalation path found.
- **Module-rights gating (decision 19) matches the baseline permission set,
  deliberately.** Checked every new `*_FOLDER_PERMISSIONS` list
  (`models/document.py:63-96`) against `DEFAULT_POSITIONS["member"]`/
  `_LINE_MEMBER_PERMISSIONS` in `core/permissions.py`: `training.view` and
  `events.view` _are_ baseline (every member holds them), so Training
  Materials and Event Attachments stay exactly as open as they were before
  this project (`ORGANIZATION` visibility, open to every `documents.view`
  holder, itself baseline) — not a widening. `apparatus.*`,
  `finance.view`/`manage`/`approve` and `members.manage` are **not** baseline
  (`finance.request`, which every member holds, is absent from the Finance
  gate list) — so Apparatus Files, Finance, and Member Separations are
  correctly narrower than the org-wide baseline, matching their sensitivity.
- **Finance-receipt and apparatus-photo downloads cannot be used to read an
  arbitrary document.** Both `folder_rights=False` call sites
  (`finance.py:4061-4069`, `4162-4169`) pass `module_documents.serve_document`
  a `document_id` read off an already org-and-record-scoped row
  (`pr.receipt_document_id` / `item.receipt_document_id`, resolved only after
  `get_purchase_request`/`_readable_expense_report` already authorized the
  caller against that specific request or report) — never a client-supplied
  id. The `folder_rights=False` bypass (deliberate: "a member opens the
  receipt on their own request without holding the rights that open the
  Finance folder") is therefore reachable only through a record the caller was
  already independently authorized to read. The two `apparatus.py` call sites
  use the default `folder_rights=True` (full folder ACL) and also resolve
  `photo.document_id` off an org/apparatus-scoped row, never client input.
- **DOC-4 is fixed** (`get_summary`, `documents_service.py:2697-2739`, applies
  `_document_access_predicate`/`accessible_folder_ids` to both the document and
  folder aggregates) — already credited as "intact" in pass 7's "Re-verified
  good" list; re-confirmed directly by reading the method, not by trusting that
  list.
- **Route re-enumeration (AST walk, all 22 routes — up from 20 at pass 7, both
  additions accounted for above: `GET /folders/role-options`,
  `GET /{document_type}/revisions`).** Every route carries an explicit auth
  dependency; no permission OR-gate includes a baseline/rank-default grant
  (re-checked `documents.view`/`.manage`/`legal.propose`/`.publish`/
  `settings.manage` against the baseline sets above — none present).
  `GET /folders/role-options` (`documents.py:206-226`, `documents.manage`) is a
  slug/name projection of the org's own `Position` rows, nothing sensitive, and
  is itself org-scoped.
- **Upload hardening, download path containment, encryption at rest, and
  malware scanning** (the new `FileStorageService`/`file_encryption.py`
  infrastructure the hardening project introduced) are shared cross-feature
  infrastructure, read to the extent this feature's own invariants depend on
  them: `area_directory`/`resolve` (`file_storage_service.py:142-192`) use
  `_valid_segment` to reject any id containing `/`, `\`, NUL, `.` or `..`
  before it ever becomes a path component, and `resolve`'s containment check
  appends `os.sep` before the `startswith` comparison (so `/uploads/org-1`
  cannot match a path under `/uploads/org-12`) — the exact prefix-confusion
  shape this class of bug usually takes, already closed. `write_atomically`
  encrypts before the write and uses a temp-name-then-`os.replace` so a reader
  never observes a partial file. A full review of this shared infrastructure
  (it also serves Events, Training, Applicants, Suggestions and Email
  attachments) belongs to Feature 00/33, not this feature's scope; this pass
  verified only that nothing it does regresses Documents & Legal's own
  tenant-isolation and ACL invariants, and found nothing that does.
- **Every SET NULL FK is nullable** (re-checked `models/document.py` and
  `models/legal.py` in full, not sampled): `DocumentFolder.owner_user_id`,
  `Document.folder_id`, `LegalDocumentRevision.created_by`/`published_by`.
- **No `dangerouslySetInnerHTML`/`innerHTML`** anywhere in
  `frontend/src/modules/governance/` or `frontend/src/components/documents/` —
  a legal-document body (free text a `legal.propose` holder writes) is never
  rendered as HTML to another admin or to the public page.
- **Migrations added this window** (`b38df38d849b`, `dcb8a46ac50c`,
  `65128d5ccd50`, `4d8807bdd737`, plus the apparatus/finance document-link
  migrations) all guard on table existence before altering, are reversible
  with real `downgrade()` work, and record what they changed in a dedicated
  backfill table so the downgrade only ever touches rows this revision itself
  moved — matches `docs/rules/migrations.md`.
- **`under_correction_since` (MM-17 residual) is resolved in-org.**
  `minute_service.py`'s reopen path (`minute_service.py:641-650`) re-selects
  the document by `id` **and** `organization_id` before setting the flag, even
  though `published_document_id` carries no FK — the same "resolve a
  plain-column reference in-org before trusting it" pattern pitfall #14c calls
  for.

**0 new findings, 0 fixes needed** (DOC-8's fix was already complete before
this pass began; credited above, not reopened). No standing OPEN finding
remains for this feature.

## Completion gate

| Check                                                                                                      | Result                                                                                                                                                                                                                                 |
| ---------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Code changes this pass                                                                                     | none — DOC-8 already fixed by owner-direct work (PRs outside this rotation) before this pass began; no new finding to fix                                                                                                              |
| `flake8 app/ tests/ alembic/`                                                                              | clean                                                                                                                                                                                                                                  |
| `black --check app/ tests/ alembic/`                                                                       | clean, 2257 files unchanged                                                                                                                                                                                                            |
| `isort --check-only app/ tests/ alembic/`                                                                  | clean                                                                                                                                                                                                                                  |
| `python3 scripts/validate_migrations.py --strict`                                                          | 585 revisions, single head `4d8807bdd737`                                                                                                                                                                                              |
| `python3 scripts/check_route_permissions.py --strict` (repo root)                                          | 268 routes, 0 errors, 0 warnings                                                                                                                                                                                                       |
| `pytest tests/ -k "document or legal or station_document or facility_folder"`                              | 505 passed, 1 skipped (pre-existing, `pywebpush`), 0 failed (first run failed on a local DB one migration behind — `documents.under_correction_since` — fixed with `alembic upgrade head`, same pre-existing-stale-DB shape as pass 7) |
| `pytest tests/ -m "not integration and not slow and not docker"` (full backend unit suite)                 | 14600 passed, 1 skipped (pre-existing), 0 failed                                                                                                                                                                                       |
| `npm run typecheck` (frontend)                                                                             | clean                                                                                                                                                                                                                                  |
| `npm run lint` (frontend, `--max-warnings 10`)                                                             | clean, 0 warnings                                                                                                                                                                                                                      |
| Scoped frontend suite (`DocumentsPage`, `LegalDocumentsPage`, `legalDocumentsStore`, `FolderManageDialog`) | 61 passed (4 files)                                                                                                                                                                                                                    |

## Next

Feature 11 (Inventory).

---

## Pass 7 (2026-10-06)

**Watchdog iteration.** Confirmed via `list_pull_requests` (state=open) that no
`claude/security-review-*` branch was open (the open set was #2953, #2958,
#2959, then #2960/#2961 — a feature fix, an app-review PR, and two more
feature fixes, none of them this rotation), so the rotation's queue was
clear and Feature 10 (Documents & legal) — the next `⬜` row, since pass 6
left it reset — was next. Re-checked again immediately before branching
(Step 8): still clear.

**Baseline and delta.** Pass 6's own PR (#2611) merge commit is not a
resolvable object in this repository's history — the same squash/orphan-merge
issue every pass since pass 1/4 has documented, hit again on a fresh example
(a merge commit touching every file in this feature's scope with only `+`
lines, dated 2026-09-25, is the artifact — `a6c24c531`, confirmed by its line
counts matching pass 5/6's own citations exactly and `git show --stat` showing
zero `-` lines across 60+ files that demonstrably still exist with the content
those passes described). Per-path `git log --since=2026-09-16` was used
instead, across every file this feature's scope declares plus its backing
services, models, schemas and the MCP tool module. Real result: **four
commits**, none from this rotation:

1. **`6850d691f`** (2026-09-26, "Move the remaining 'today' reads to the
   department's date") — `documents_service.py`'s `get_summary` now computes
   "this month" from `today_in(tz).replace(day=1)` /
   `local_day_start_utc(...)` instead of `date.today()` (UTC), so the
   documents-module stat tile cuts the month at the department's own
   midnight rather than UTC's. No ACL or tenant-isolation surface touched.
2. **`f92fbd927`** (2026-10-04, "Let members go by a preferred name on
   everyday screens") — `documents_service.py`'s uploader-name attachment and
   `print_document_service.py`'s `_person_name` both now read
   `User.preferred_name` through the shared `format_display_name` helper
   instead of concatenating `first_name`/`last_name` directly. Purely a
   display-string change; the underlying query (`User.id.in_(user_ids)`,
   still `organization_id`-scoped) is unchanged.
3. **`870ea19b4`** (2026-10-05, PR #2954, "perf(documents): stop loading
   every folder to work out access scope") — fixes **DOC-9's open half**
   (`accessible_folder_ids`) and **DOC-30** (the MCP surface's
   `_open_folder_ids`) together. See below — read and independently traced,
   not merely trusted from the commit message.
4. **`17bdf7797`** (2026-10-05, "perf(facilities): narrow the facility-
   reference and folder locking reads (FAC-41, FAC-44)") — Facilities-rotation
   work that happens to live in this feature's shared file and model, same as
   the FAC-22–FAC-45 work pass 4/5 already re-confirmed does not regress this
   feature's own invariants. Adds `(organization_id, slug)` and
   `(parent_id, slug)` indexes to `document_folders` (migration
   `c56303befb2c`, guarded/idempotent, read in full) and changes
   `_match_facility_document_references` to match on a new
   `facility_documents.document_id` / `facility_photos.document_id` column
   instead of a `file_path LIKE 'document:%'` scan. Neither touched function
   is reachable from this feature's own routes — `_match_facility_document_references`
   is called only from the Facilities module's own delete-guard — and
   neither changes a folder/document ACL decision. No new migration in the
   window content-greps to `document_folders`/`documents`/`legal_documents`/
   `legal_document_revisions` beyond the FAC-41 one's unrelated columns.

**Frontend:** two out-of-rotation workflow-review passes touched this
feature's screens in the same window — `1ac4ef74e` (W53, Documents: keyboard-
reachable file picker, dialog ARIA roles, a "Leadership only" label on
restricted folders, a stale code comment) and `53b896f34` (W54, half of which
is Legal Documents: a named tab panel). Both are accessibility fixes with no
auth/data-exposure dimension — read in full
(`docs/workflow-review/W53-documents.md`, `W54-org-chart-and-legal.md`) rather
than taken on the commit message's word. W53's one flagged item (folders
cannot be restricted/renamed/moved/deleted from the UI, though the API
supports all four) and W54's three (revert not shown in published history,
publisher edits not attributed, formatting lost on paste) are UI/product gaps
already recorded in `docs/KNOWN_LIMITATIONS.md` by their own pass — not
re-flagged here as this rotation's own findings, since they were never missed,
only out of this rotation's remit.

### DOC-9 (remaining half) and DOC-30 — ✅ now fixed, independently re-traced

Both were flagged (not fixed) as of pass 6. `870ea19b4` fixes both with one
mechanism: `restricted_folders_query` selects only folders carrying a
restriction of their own (non-`ORGANIZATION` visibility, an `owner_user_id`,
or a non-empty `allowed_roles`/`required_permissions` — the new
`_json_has_value` helper treats SQL `NULL`, JSON `null`, and an empty JSON
array as "no restriction", matching Python truthiness), those are judged in
Python by the _same_ per-folder predicate as before
(`_folder_admits_user`/`_folder_is_open` — unchanged, not reimplemented), and
`reachable_folder_ids` walks the tree down from the organization's roots with
a recursive `UNION` (not `UNION ALL` — load-bearing: it is what ends the
recursion when a cycle hangs below a reachable folder) CTE that can only ever
add a child whose parent is already in the accumulated set, so a folder
behind a blocked ancestor, a missing ancestor, or an ancestor in another
organization can never be reached from a root.

**Independently traced, not merely re-read:** confirmed this reproduces
`can_access_folder`'s whole-ancestry AND exactly — not merely "looks
equivalent, has tests" — for all three fail-closed cases `can_access_folder`
itself documents:

- **Cross-organization ancestry.** The recursive join filters each
  candidate child by `DocumentFolder.organization_id == org` _on the child_,
  and the CTE seed (`roots`) is filtered the same way — so a folder whose
  `parent_id` resolves to another organization's row can never be the target
  of the join (that row was never inserted into `tree` under _this_ org's
  walk), regardless of id collision. Unreachable, matching
  `can_access_folder`'s explicit `organization_id` check at every ancestor.
- **Missing ancestor.** The join requires `DocumentFolder.parent_id ==
tree.c.id` — a `parent_id` pointing at a row that does not exist (or was
  deleted) can never match any `tree.c.id`, so the child is never added.
  Matches `can_access_folder`'s `current is None` fail-closed branch.
- **Cycle.** Neither node in a two-folder cycle has `parent_id IS NULL`, so
  neither can ever enter `tree` from the root seed, and the recursive step
  requires a parent _already in_ `tree` — a cycle disconnected from any root
  can never bootstrap itself in. Matches `can_access_folder`'s `seen` guard.

The MCP-surface fix (`_open_folder_ids`) is the identical shape with
`_folder_is_open` (the no-specific-user "every member can read this"
predicate) in place of `_folder_admits_user`, and the same
`restricted_folders_query` — verified the two predicates agree on exactly
which folders are even eligible to be "blocked" (both test the same four
columns: `visibility`, `owner_user_id`, `allowed_roles`,
`required_permissions`).

Test coverage matches the claim: `tests/test_documents_access.py`'s access-set
tests now run against a real database (not mocked), including
`test_matches_the_per_folder_ancestry_walk`, which asserts the new function's
output equals a direct per-folder `can_access_folder` call for five caller
tiers over a tree built with every restriction type, a foreign parent, and a
cycle — the strongest form of "equivalent", a cross-check against the old
predicate rather than a fixed expected set. Ran this pass (see Completion
gate): 562 scoped tests pass, including this one.

**Not fixed by this rotation** — credited to the PR as written, consistent
with this rotation's treatment of other external work (FAC-22–45, the
preferred-name/today's-date commits above): no code change made here.

### Re-verified still open, not re-flagged

- **DOC-8** (`legal_service.py::list_revisions` / `get_legal_documents`
  unbounded — no `LIMIT`/`OFFSET`, every draft and archived revision's full
  body returned on every load) — read `list_revisions` and
  `get_legal_documents` directly this pass: unchanged. Still the same class
  as this rotation's other unbounded-list findings (now that DOC-9 itself is
  fixed, FIN-9/ELEC-12/USR-5/MP-10/MS-6 remain the live siblings — see the
  correction to `docs/KNOWN_LIMITATIONS.md`'s INV-22 entry below, which cited
  DOC-9 as a currently-open sibling and needed the same update). A
  response-envelope/frontend-contract change, left for an owner decision,
  already in `docs/KNOWN_LIMITATIONS.md`.

### Route re-enumeration (AST walk, all 20 routes — up from 0 missed)

Walked every `@router.(get|post|put|patch|delete)` decorator in the three
declared files via `ast.parse` rather than grepping or trusting pass 5/6's
route tables, per this rotation's standing post-MP-32/MS-near-miss practice.
Count unchanged from pass 5 (no route added or removed since):

| Method | Path                                 | Function                   | Auth / permission                                                      |
| ------ | ------------------------------------ | -------------------------- | ---------------------------------------------------------------------- |
| GET    | `/folders`                           | `list_folders`             | `documents.view`                                                       |
| POST   | `/folders`                           | `create_folder`            | `documents.manage` + parent folder `require_write` ACL                 |
| PATCH  | `/folders/{folder_id}`               | `update_folder`            | `documents.manage` + current/destination folder `require_write` ACL    |
| DELETE | `/folders/{folder_id}`               | `delete_folder`            | `documents.manage` + current folder `require_write` ACL                |
| GET    | `` (list)                            | `list_documents`           | `documents.view` + folder ACL / `accessible_folder_ids` scoping        |
| POST   | `/upload`                            | `upload_document`          | `documents.manage` + destination folder `require_write` ACL            |
| GET    | `/my-folder`                         | `get_my_member_folder`     | `documents.view` (self-scoped; no id param)                            |
| GET    | `/{document_id}`                     | `get_document`             | `documents.view` + `can_access_document` folder ACL                    |
| GET    | `/{document_id}/download`            | `download_document`        | `documents.view` + `can_access_document` + org-subdir path containment |
| PATCH  | `/{document_id}`                     | `update_document`          | `documents.manage` + current/destination folder `require_write` ACL    |
| DELETE | `/{document_id}`                     | `delete_document`          | `documents.manage` + `require_write` ACL                               |
| GET    | `/stats/summary`                     | `get_documents_summary`    | `documents.view`                                                       |
| POST   | `/station-documents/preview`         | `preview_station_document` | `get_current_user` + per-document permission (`_authorize_document`)   |
| POST   | `/station-documents/print`           | `print_station_document`   | `get_current_user` + per-document permission (`_authorize_document`)   |
| GET    | `` (overview)                        | `get_legal_documents`      | `legal.propose` OR `legal.publish` OR `settings.manage`                |
| POST   | `/revisions`                         | `create_revision`          | `legal.propose` OR `legal.publish` OR `settings.manage`                |
| PUT    | `/revisions/{revision_id}`           | `update_revision`          | same OR-gate + `_assert_may_modify` (own draft, or a publisher)        |
| DELETE | `/revisions/{revision_id}`           | `delete_revision`          | same OR-gate + `_assert_may_modify`                                    |
| POST   | `/revisions/{revision_id}/publish`   | `publish_revision`         | `legal.publish` OR `settings.manage`                                   |
| POST   | `/{document_type}/revert-to-default` | `revert_to_default`        | `legal.publish` OR `settings.manage`                                   |

All 20 carry an explicit auth dependency — none reachable with no
`Depends`. No OR-gate includes a baseline/rank-default permission (checked
`documents.view`/`documents.manage`/`legal.propose`/`legal.publish`/
`settings.manage` against `DEFAULT_POSITIONS["member"]`/`firefighter` — none
present, matching pass 1's original finding that these are leadership-tier
grants). `station_documents.py`'s two routes carry no permission string at
the decorator — by design, documented in the module's own docstring and
`_authorize_document` (CLAUDE.md's "intentionally public/under-gated route
needs its compensating control named" is satisfied by that function, read in
full this pass: 404 for an unknown document key, 403 unless the caller holds
one of that document's own registered permissions — never a flat
`get_current_user`-only route).

### Re-verified good ✅ (spot-checked against current code, not the diff)

- **Upload hardening intact** (`documents.py:394-457`): 50MB cap enforced
  before the magic-byte check runs; MIME detected from the first 2048 bytes
  via `magic.from_buffer`, never the client's `Content-Type`; extension
  derived from the detected MIME via a fixed map (never the uploaded
  filename), with a `.bin` fallback rather than trusting an unmapped type;
  on-disk name is `uuid4().hex` + that extension — no user input in the
  path. `create_document` failure cleans up the just-written file.
- **Download path containment intact** (`documents.py:596-611`): resolves
  both `UPLOAD_DIR/<org_id>` and the stored `file_path` with
  `os.path.realpath` and requires the resolved path to equal or be a
  subdirectory-prefixed descendant of the org's own directory — not the
  shared `UPLOAD_DIR` root — logging a warning and returning 403 otherwise
  (DOC-24).
- **Delete removes the backing file** (verified in `documents_service.py`'s
  `delete_document`/`delete_folder`, both still capturing `file_path` before
  the row delete and removing it best-effort via `asyncio.to_thread`,
  matching DOC-1).
- **Every by-id route org-scoped** (Checklist §3, XC-3): every
  `get_folder_by_id`/`get_document_by_id`/`get_revision` call takes
  `organization_id` in the same query as the id — traced all 10 call sites
  across `documents.py`, `legal_documents.py`, and their services.
- **`require_write` is correctly threaded**, not merely present: re-confirmed
  this pass that every mutation (`create_folder`'s destination,
  `update_folder`'s own-folder and destination, `delete_folder`'s own-folder,
  `upload_document`'s destination, `update_document`'s own-document and
  destination, `delete_document`'s own-document) passes
  `require_write=True`, so a folder whose `required_permissions` lists only a
  read-tier grant (e.g. `facilities.view_sensitive`) cannot be written into,
  renamed, or have a document moved out of it by a caller holding only that
  grant plus `documents.manage`.
- **No CSV/spreadsheet export in this feature** (re-grepped all three
  endpoint files and every backing service for `csv`/`SafeCsvWriter`: none).
- **`LIKE`/`ilike` escaping intact** (`Document.name`/`.description`/`.tags`
  in `get_documents`, `FacilityDocument`/`FacilityPhoto.file_path` matching —
  now replaced by the `document_id` column match in FAC-41, so this call site
  no longer uses `LIKE` at all, which is a strict improvement on the
  escaping question: nothing to escape).
- **No raw exception detail reaches the client**: every `except
ValueError`/`except Exception` in the three endpoint files, and
  `legal_documents.py`'s `_status_for`, routes through `safe_error_detail()`.
- **Audit payloads carry no document content or PII** (Checklist §5): every
  `log_audit_event` call in scope (`folder_created/updated/deleted`,
  `document_uploaded/updated/deleted/downloaded`,
  `legal.revision_proposed/updated/discarded`,
  `legal.document_published/reverted_to_default`) logs only ids, names, field
  lists, visibility/document-type enums, and counts — never a document's
  `file_path`, a legal revision's `body`, or a folder's `required_permissions`
  contents.
- **`/documents` is already in `UNCACHEABLE_PREFIXES`**
  (`frontend/src/utils/apiCache.ts:123`).
- **SET NULL FKs are all nullable** (Checklist §7, Pitfall #2):
  `DocumentFolder.owner_user_id`, `Document.folder_id`,
  `LegalDocumentRevision.created_by`/`published_by` are each `ondelete="SET
NULL"` and each declared `nullable=True` — checked every FK in
  `models/document.py` and `models/legal.py` this pass, not sampled.
- **The public `/privacy`/`/terms` endpoint** (`api/public/legal.py`) is the
  one intentionally-unauthenticated route in scope (Checklist §1): rate
  limited to 30/min/IP before any DB work beyond the single `limit(2)` org
  count, serves custom text only when the deployment has exactly one
  organization (never `.first()`, which the code comments explicitly warn
  against), caps response text length, and renders client-side as plain text
  never HTML (no admin-authored markup injection onto a public page).
- **This module's legal documents are published policy text (privacy/terms),
  not member records** (the task's "legal documents often carry PII" general
  concern, checked specifically for this module): `legal_document_revisions`
  stores `body`/`change_note` (department-authored prose about its own
  policies) and `created_by`/`published_by` (staff attribution), no member
  PII field. The "Documents & legal" feature's actual PII-adjacent surface is
  the generic file store (`documents`/`document_folders`), already covered by
  the folder-ACL findings above and the pre-existing `member-separations`
  leadership-only folder (XC-4, `SEC-00-cross-cutting-baseline.md`).

## Doc updates

- `docs/KNOWN_LIMITATIONS.md` — Inventory's INV-22 entry ("Fulfillment-Options
  and Requestable-Categories Catalog Reads Are Unbounded") cited "this
  rotation's own DOC-9" as a currently-open sibling with the identical shape.
  That citation went stale the moment `870ea19b4` fixed DOC-9 — not by
  bounding the materialized set (the comparison INV-22 was drawing), but by
  recognizing folder access as a tree-reachability question answerable with a
  SQL CTE, a technique that does not transfer to a per-item attribute
  comparison. Added a correction paragraph stating this and why INV-22 is now
  its own open question rather than a shared one. INV-22's own disposition
  (not fixed, owner decision) is unchanged — this is a citation correction,
  not a reopening or a reassessment of Inventory's finding.

## Completion gate

| Check                                                                                                                                                                                                                                                                                                                                                                                                            | Result                                                                                                                                                                                             |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Code changes this pass                                                                                                                                                                                                                                                                                                                                                                                           | none — DOC-9/DOC-30 already fixed by an external PR (#2954) before this pass began, independently re-traced above; DOC-8 remains an owner decision; one `KNOWN_LIMITATIONS.md` citation correction |
| `flake8 app/ tests/ alembic/`                                                                                                                                                                                                                                                                                                                                                                                    | clean                                                                                                                                                                                              |
| `black --check app/ tests/ alembic/`                                                                                                                                                                                                                                                                                                                                                                             | clean — 1950 files unchanged                                                                                                                                                                       |
| `isort --check-only app/ tests/ alembic/`                                                                                                                                                                                                                                                                                                                                                                        | clean                                                                                                                                                                                              |
| `python3 scripts/validate_migrations.py --strict`                                                                                                                                                                                                                                                                                                                                                                | 527 revisions, single head `15802f3df5c4`                                                                                                                                                          |
| `python3 scripts/check_route_permissions.py --strict` (repo root)                                                                                                                                                                                                                                                                                                                                                | 245 routes checked against `APPLICATION_PAGES.md`, 0 errors, 0 warnings                                                                                                                            |
| `pytest tests/test_documents_access.py tests/test_legal_documents.py tests/test_print_documents.py tests/test_public_legal.py tests/test_facility_folder_access.py tests/test_facilities_folders.py tests/test_property_return_service.py tests/test_document_service.py tests/test_mcp_tools.py tests/test_mcp_redaction.py tests/test_mcp_keys.py tests/test_mcp_key_endpoints.py tests/test_mcp_transport.py` | 562 passed (first run failed on a stale local DB missing a migration-added `users.badge_code` column, unrelated to this feature — `alembic upgrade head` applied it, then clean)                   |
| `pytest tests/` (full backend suite, `-m "not integration and not slow and not docker"`)                                                                                                                                                                                                                                                                                                                         | 12951 passed, 1 skipped (pre-existing: `pywebpush` not installed), 0 failed                                                                                                                        |
| `tsc --noEmit` (frontend, via `npm run typecheck`)                                                                                                                                                                                                                                                                                                                                                               | clean                                                                                                                                                                                              |
| `npm run lint` (frontend)                                                                                                                                                                                                                                                                                                                                                                                        | clean — 0 errors, 0 warnings (`--max-warnings 10`)                                                                                                                                                 |

## Next

Feature 11 (Inventory).

---

## Pass 6 (2026-09-16)

**Watchdog iteration.** `/loop 30m /security-review` had produced no commit or
PR in the ~2.5 hours since PR #2608/#2609 (Feature 09, Medical screening)
merged at 2026-09-16 11:17 UTC, despite `PROGRESS.md`'s Open PR row already
reading "None" / "Next: Feature 10 (Documents & legal)" — well past the
30-minute interval the loop is configured for, and with no
`claude/security-review-*` branch in flight (`git branch -r` checked fresh).
`git fetch origin main` clean; `list_pull_requests` (state=open) returned only
#2610, an unrelated draft docs/screenshots PR. Working tree
(`claude/friendly-babbage-5els6t`) was clean, so this iteration cut a fresh
branch from `origin/main` rather than reusing it, per Pitfall #24 and this
rotation's own per-iteration-branch convention.

**Delta since pass 5.** Baseline `093c8db91` (merge commit of PR #2559, pass
5's landing point). `git diff 093c8db91..origin/main` across the full
declared scope — the three endpoint files, all four backing services
(`documents_service.py`, `legal_service.py`, `print_document_service.py`,
`document_service.py`), `models/document.py`, `models/legal.py`,
`schemas/documents.py`, `schemas/legal.py`, `app/api/public/legal.py`,
`app/mcp/tools/documents.py`, every shared collaborator pass 5 named
(`core/permissions.py`, `utils/model_updates.py`, `utils/org_scoping.py`,
`utils/sql_search.py`, `core/audit.py`, `core/utils.py`, `mcp/registry.py`,
`mcp/redaction.py`, `utils/printer_transport.py`,
`services/label_printer_service.py`), and the entire frontend surface
(`frontend/src/pages/DocumentsPage.tsx` and its test,
`frontend/src/modules/documents/`, `frontend/src/modules/governance/pages/LegalDocumentsPage.tsx`
and its test) — returns **zero lines**, and no migration landed in the window
touching `document_folders`, `legal_documents`, or `legal_document_revisions`
(content-grepped, not filename-matched). 82 unrelated commits landed on `main`
in this window; none touch this feature's domain. Every file is therefore
byte-identical to pass 5's fully-read state, not merely undiffed by
inspection — a stronger check than a fresh read, since it is exhaustive over
every line rather than sampled.

**Both open findings re-confirmed unchanged, by direct read of current
code, not by trusting the diff alone:**

- **DOC-9's still-open half** — `documents_service.py`'s
  `accessible_folder_ids` (`documents_service.py:407-430`) still selects every
  `DocumentFolder` row in the organization with no `LIMIT` before walking each
  one's ancestry in Python. Unchanged.
- **DOC-30** — `app/mcp/tools/documents.py`'s `_open_folder_ids`
  (`documents.py:64-89`) still does the identical unbounded
  `select(DocumentFolder).where(organization_id == ...)` scan with no limit on
  every `list_documents`/`get_document`/`get_document_description` call.
  Unchanged. Both remain flagged, not fixed, per pass 5's reasoning (shared by
  `accessible_folder_ids` across every folder/document listing path in the
  service — bounding one surface without the other would leave the REST API's
  identical gap open while claiming the class resolved).

**0 fixed, 0 new findings, 0 application-code changes.**

## Completion gate

| Check                                                                                                                                                                                                                                                                     | Result                                                                                                                                            |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| Code changes this pass                                                                                                                                                                                                                                                    | none — zero-delta re-verification against pass 5's landing commit                                                                                 |
| `pytest tests/test_documents_access.py tests/test_legal_documents.py tests/test_print_documents.py tests/test_public_legal.py tests/test_facility_folder_access.py tests/test_facilities_folders.py tests/test_property_return_service.py tests/test_document_service.py` | 282 passed (unchanged from pass 5)                                                                                                                |
| `pytest tests/test_mcp_tools.py tests/test_mcp_redaction.py tests/test_mcp_keys.py tests/test_mcp_key_endpoints.py tests/test_mcp_transport.py`                                                                                                                           | 276 passed (274 at pass 5; +2 from unrelated MCP-surface test additions elsewhere in the window)                                                  |
| `flake8` / `black --check` / `isort --check-only` (`app/`, `tests/`, `alembic/`)                                                                                                                                                                                          | clean                                                                                                                                             |
| `validate_migrations.py --strict`                                                                                                                                                                                                                                         | 444 revisions, single head `6ab7d903fae5`                                                                                                         |
| `pytest tests/` (full backend suite)                                                                                                                                                                                                                                      | 12612 passed, 21 skipped (pre-existing: `pywebpush` not installed, Docker registry/daemon unavailable, API-contract server-mode opt-in), 0 failed |
| `tsc --noEmit` / `eslint .` (frontend)                                                                                                                                                                                                                                    | not run — no frontend file in this feature's domain changed since pass 5 (confirmed by `git diff`, not merely `git status`)                       |

## Next

Feature 11 (Inventory).

---

## Pass 5 (2026-09-14)

**Scope.** The rotation's three declared files (`documents.py`,
`station_documents.py`, `legal_documents.py`) plus their backing services
(`documents_service.py`, `legal_service.py`, `print_document_service.py`,
`document_service.py`), `models/document.py`, `models/legal.py`,
`schemas/documents.py`, `schemas/legal.py`, and `app/api/public/legal.py`.

**Scope addition, this pass:** `backend/app/mcp/tools/documents.py` (213 L, 3
tools) — this rotation's established precedent (`PROGRESS.md`, Feature 11
pass 4 correction; followed again by Feature 09 pass 5) is that a
feature-owned MCP surface belongs to the owning feature's pass, and no prior
Feature 10 pass had enumerated it into scope. Read in full this pass, along
with its shared infrastructure (`app/mcp/registry.py`, `app/mcp/principal.py`,
`app/mcp/redaction.py`, `app/mcp/tools/_common.py`) to the extent needed to
verify this feature's three tools, not as a review of the MCP surface
generally.

**Delta since pass 4.** Pass 4 merged as `070a28c2c` (PR #2411).
`git log 070a28c2c..origin/main` against every file above returns **no
commits** — nothing in this feature's scope, its backing services, or the
shared utilities it depends on (`utils/model_updates.py`,
`utils/org_scoping.py`, `utils/sql_search.py`, `core/audit.py`,
`core/utils.py`, `mcp/registry.py`, `mcp/redaction.py`,
`utils/printer_transport.py`, `services/label_printer_service.py`) has
changed since pass 4 closed. `core/permissions.py` did change (two commits,
`fb3ba0279`/`92c8cb574`), but both are purely additive — a new
`module_checkbox_*` helper family for the onboarding wizard's position
editor — and do not touch `LEADERSHIP_PERMISSIONS`,
`get_rank_default_permissions`, `permission_matches_any`,
`permission_matches_any_write`, or `permission_matches`, the functions this
feature's services actually call; confirmed by reading the diff directly, not
inferred from the commit summary. Frontend: one commit touched
`DocumentsPage.tsx` (`0d3f9b833`, "Stop a click outside a dialog from
discarding the form") — CLAUDE.md Pitfall #31 applied to this page's three
modals (upload, create-folder, delete-confirm), removing each `onClick`
overlay-dismiss handler. Read the diff directly: correct application of an
established rule, not a regression — `Escape` and the header close button
remain the ways out, matching every other dialog in the app since that rule
landed. No migration since pass 4 touches `document_folders`,
`legal_document_revisions`, `documents`, or `legal_documents` (content-grepped
every migration file added in the window, not filename-matched).

Given the merge-base diff is empty, this pass's work is full re-verification
by reading current code end to end (not trusting "unchanged since pass 4"
from git log alone) plus the MCP scope addition, rather than reviewing a
diff.

### Re-verified still fixed — all of DOC-1 through DOC-29

Read `documents.py` (760 L), `station_documents.py` (114 L),
`legal_documents.py` (368 L), `documents_service.py` (2301 L, in full — every
folder/document CRUD method, every `ensure_*_folder` get-or-create and its
peek/lock helper pair, `get_summary`, `accessible_folder_ids`,
`can_access_folder`/`_folder_admits_user`), `legal_service.py` (323 L),
`print_document_service.py` (541 L), `document_service.py` (472 L,
`initialize_system_folders` and `publish_minutes`), `models/document.py`,
`models/legal.py`, `schemas/legal.py`, and `app/api/public/legal.py` in full
against current `main`, not the pass-4 diff. Every fix pass 4 (and earlier
passes) recorded is intact:

- **DOC-1/2/3/6/11–16/18/20/22–26** (upload hardening, folder-ACL
  correctness, `_parse_uuid_or_400`, `apply_updates`/explicit-null handling,
  cycle rejection, the download endpoint and its org-subdirectory path
  containment, the has-file gating, the All Documents view) — present and
  unchanged, verified by reading each call site directly rather than
  trusting the prior write-up.
- **DOC-4/5** (hierarchical folder ACL via `can_access_folder`'s ancestor
  walk; `get_summary` applying `accessible_folder_ids`) — intact.
- **DOC-7/27** (`_assert_may_modify` test coverage; audit logging on
  folder create/update/delete, document update, and revision update/discard)
  — every one of the six `log_audit_event` calls DOC-27 added is present with
  the same event types and severities.
- **DOC-9's N+1 fix** (`get_folders`'s single grouped-subquery document
  count, `skip`/`limit` pagination) — intact; **DOC-9's still-open half**
  (`accessible_folder_ids` scanning every folder in the org with no bound,
  ahead of the paginated query) — unchanged, still open, re-confirmed by
  reading the method directly (see DOC-30 below for a second instance of the
  same shape, found this pass in the MCP surface).
- **DOC-10/19** (per-document-type effective-date keys, the legacy-fallback
  key-presence-not-truthiness fix) — `legal_service.py`'s `_write_settings`
  and `effective_date_for` unchanged, both still correct.
- **DOC-14** (printer-error redaction) — `station_documents.py`'s
  `print_station_document` still catches `PrinterUnreachableError` and
  returns the generic 502, never the transport's host/port-bearing message.
- **DOC-15** (locked publish/revert) — `_get_organization_for_update` +
  `_archive_published`'s locking read both present in `legal_service.py`.
- **DOC-17/21/25** (route-inventory/doc corrections; `test_public_legal.py`
  folded into the completion-gate command; the deprecated `lastUpdated`
  back-compat alias) — the route inventory below still reflects the
  corrected `/legal-documents` prefix; `app/api/public/legal.py` still emits
  all five fields.
- **DOC-28/29 and the four Codex-round follow-ons** (`ensure_member_folder`,
  `initialize_system_folders`, `ensure_apparatus_folder`/`ensure_event_folder`,
  and `PropertyReturnService._get_or_create_separations_folder`'s fast-path
  peek) — every peek/lock helper pair and every post-lock predicate re-check
  (the `parent_id`/`slug` or `parent_id`/`owner_user_id` check after
  `_lock_folder_by_id`) is present exactly as pass 4 left it. Traced the full
  fast/slow, peek-then-lock shape for all four `ensure_*_folder` methods plus
  `DocumentService.initialize_system_folders`, not spot-checked.
- **Facilities-driven hardening in `documents_service.py`** (the FAC-22
  through FAC-45 lock-ordering work that shares this file, credited to the
  Facilities rotation, not this one) — re-confirmed it still does not
  regress this feature's own ACL invariants: `require_write` is still
  threaded through every mutation call site in `documents.py` that resolves
  a folder's ACL (`create_folder`'s destination check, `update_folder`'s
  own-folder and destination checks, `delete_folder`'s own-folder check and
  subtree walk, `upload_document`'s destination check, `update_document`'s
  own-document and destination checks, `delete_document`'s own-document
  check) — traced call site by call site again this pass, not assumed
  unchanged.
- **No CSV/spreadsheet export exists in this feature** (re-grepped
  `documents.py`, `station_documents.py`, `legal_documents.py`, and every
  service above for `csv`/`SafeCsvWriter` — none; CLAUDE.md Pitfall #15 does
  not apply).
- **`LIKE`/`ilike` escaping intact everywhere this pass touched**:
  `Document.name`/`.description`/`.tags` in `get_documents`,
  `FacilityDocument`/`FacilityPhoto.file_path` in
  `_match_facility_document_references`, and the new MCP `list_documents`
  tool's `search` parameter (passes through `get_documents`, so it inherits
  the same escaping — not a separate query).
- **No raw exception detail reaches the client anywhere in this feature.**
  Every `except ValueError`/`except Exception` in the three endpoint files
  routes through `safe_error_detail()`; the MCP wrapper (`registry.py`)
  applies the same function to a tool's `ValueError`/generic exception before
  it reaches the model.
- **No JSON-column shallow-copy bug.** `legal_service._write_settings` still
  uses `copy.deepcopy(organization.settings or {})` before mutating the
  nested `"legal"` key.

### DOC-30 — LOW — The MCP surface's own folder-ACL scan is the same unbounded shape as DOC-9's open half — ✅ fixed 2026-10-05

> **✅ Fixed 2026-10-05 (DOC-9's open half and DOC-30 together).** Neither
> scan loads every folder any more. `restricted_folders_query` selects only
> the folders carrying a restriction of their own (non-organization
> visibility, an owner, allowed roles or required permissions; JSON `null` and
> empty lists count as none), those are judged in Python by the same
> per-folder rule as before (`_folder_admits_user` for a member,
> `_folder_is_open` for the MCP key), and `reachable_folder_ids` walks the
> tree in SQL with a recursive CTE from the org's roots, stopping at each
> folder that turns the caller away. Missing, cross-organization and cyclic
> ancestry stay unreachable, so they still fail closed. An integration test
> checks the result equals the per-folder `can_access_folder` walk for five
> callers over a tree with every restriction, a foreign parent and a cycle.

**What:** `app/mcp/tools/documents.py`'s `_open_folder_ids` selects and
materializes **every `DocumentFolder` row in the organization** with no
`LIMIT`, then walks each one's ancestor chain in Python to decide whether it
is open to every member — on **every** call to `list_documents`,
`get_document`, and `get_document_description` (the last two through
`_visible_document`, which calls it to check one specific document's
folder). This is a distinct function from `documents_service.py`'s
`accessible_folder_ids` (the MCP surface has no per-user context — a service
key is not a member — so it computes a stricter, "every member can read
this" predicate rather than one caller's own access), but it is the exact
same scaling shape DOC-9 already named and left open for the authenticated
surface: unbounded work proportional to the organization's total folder
count, paid on every read, with no ceiling.

**Why not fixed here:** DOC-9's own write-up (pass 4) already rejected "bounded
by organizational structure" as a justification — any `documents.manage`
holder can create folders with no per-org cap, so folder count is
user-generated, not structural, for the identical reason on both surfaces.
Bounding either scan is a wider change (a cached/incremental accessible-set
computation, or a per-organization folder cap) than a single finding's scope,
and `accessible_folder_ids` is shared by every folder/document listing and
aggregate path in `documents_service.py` — fixing one without the other would
leave the REST API's identical gap open while claiming the class resolved.
Left flagged, consistent with this rotation's established treatment of DOC-8/
DOC-9/FIN-9/ELEC-12/USR-5/MP-10/MS-6.

**Not a leak.** `_open_folder_ids`'s own predicate is strictly conservative —
only `FolderVisibility.ORGANIZATION` folders with no `required_permissions`,
`allowed_roles`, or `owner_user_id`, and only when every ancestor up to a
root satisfies the same rule (fails closed on a missing/cyclic ancestor,
mirroring `can_access_folder`'s own ancestor walk) — so this is purely a
cost/availability concern, not an access-control one. Mirrored into
`docs/KNOWN_LIMITATIONS.md`'s existing DOC-9 entry as an addendum (see Doc
updates) rather than a new entry, since it is the same underlying gap
surfacing a second time.

### Verified good ✅ (MCP surface, first review)

- **Org-scoped and fails closed throughout.** `_visible_document` resolves a
  document via `DocumentsService.get_document_by_id(document_id, org_uuid)`
  (Pitfall #14a-compliant — both id and org filter in the same query),
  rejects it unless `status == ACTIVE`, and 404s (as a `ValueError`, which
  the wrapper turns into a client-facing "not found") rather than 403 on a
  restricted document — matching the same "don't confirm existence to a
  guesser" behavior `documents.py`'s own `get_document` uses.
- **Generated documents are categorically excluded**
  (`doc.source_type is not None` → not found), because a property-return
  report or filed minutes embeds structured member data (an address, a
  membership number, a separation reason) that the redaction boundary's
  regex-based email/phone scrub cannot recognize — the same reasoning
  `human_authored_only` encodes on the REST-adjacent `get_documents` call.
  Covered directly: `test_mcp_tools.py::test_generated_documents_are_never_exposed`.
- **`_open_folder_ids`'s "open" predicate is strictly narrower than
  `can_access_folder`'s own bypass set**, by design — no leadership bypass,
  no rank/role matching, no `required_permissions` OR-admission, because a
  service key is not a specific member for any of those to apply to. Only a
  folder (and every ancestor) with `visibility == ORGANIZATION`,
  `required_permissions` empty, `allowed_roles` empty, and `owner_user_id`
  null is "open" — correctly excludes every leadership-only root
  (`apparatus`, `member-separations`), every member's personal folder
  (`owner_user_id` set), and every facility-sensitive tree
  (`required_permissions` set). Covered:
  `test_mcp_tools.py::test_documents_honour_ancestor_folder_restrictions`.
- **Chunked content (`_chunk`) cannot reassemble a scrubbed value across a
  page boundary** — `scrub_text` runs before the string is sliced, not
  after, so an email or phone number that would straddle a
  `DOCUMENT_CONTENT_CHARS` boundary is already replaced with its placeholder
  before the cut point is chosen. Covered:
  `test_mcp_tools.py::test_document_chunks_cannot_reassemble_a_number`.
- **Every call is audited independent of outcome.** `logbook_tool`'s wrapper
  (shared by all three tools; none declares a `gate`, so every one is a
  plain, always-available read under the `documents`/essential-module
  treatment) writes an `mcp.tool_call` audit row for `ok`, `refused`,
  `rejected`, and `error` outcomes alike — a service key probing for a
  document id it cannot see leaves the same trail a successful read does.
  This is shared infrastructure, not something this feature's tools opt
  into per-call, so it needed no additional wiring here — verified it is
  not bypassable from within the three handlers (none catches and swallows
  an exception before it reaches the wrapper).
- **Redaction is defense-in-depth, not the only boundary.** Every result
  passes through `redact()` after the handler returns, scrubbing embedded
  emails/phones from `description`/`tags`/`content_html` — but the fields
  `_document()` projects (`id`, `name`, `description`, `folder_id`,
  `file_name`, `file_type`, `file_size`, `document_type`, `status`,
  `source_type`, `version`, `tags`, `created_at`, `updated_at`, and the
  content-chunk fields) are an explicit allowlist to begin with, matching
  every other reviewed tool module's pattern rather than projecting a whole
  ORM row and relying on redaction alone to strip what shouldn't leave.
- **`list_documents`'s folder filter fails closed on a restricted
  folder id**, not merely omits it: passing a `folder_id` outside
  `_open_folder_ids`' set raises `ValueError("Folder not found")` before
  `get_documents` ever runs, rather than silently falling back to an
  unfiltered (but still access-predicate-scoped) listing.
- **No `gate` restricts these three tools** (unlike medical/finance/write
  tools) — deliberate: this is a read-only "department library, published
  and unrestricted only" surface per the module's own docstring, gated
  entirely by the folder-openness predicate rather than an
  administrator-configured MCP switch, and `module=None` (the "essential
  module" default) matches the docstring's characterization of documents as
  one of the three modules (members, events, documents) that cannot be
  switched off for Claude specifically because the underlying REST module
  itself has no enablement flag either (see CLAUDE.md's "Module Enablement"
  section).

## Doc updates

- `docs/KNOWN_LIMITATIONS.md` — the existing "Documents — Folder Listing Is
  Unbounded and N+1" entry (DOC-9) gets one addendum paragraph noting the MCP
  surface's `_open_folder_ids` (first reviewed this pass) shares the same
  unbounded-scan shape, rather than a new top-level entry for what is the
  same underlying gap found a second time.

## Completion gate

| Check                                                                                                                                                                                                                                                                     | Result                                                                                                                                                             |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Code changes this pass                                                                                                                                                                                                                                                    | none — full re-verification found every prior fix intact; one new finding (DOC-30) flagged, not fixed, per established precedent for this class                    |
| `pytest tests/test_documents_access.py tests/test_legal_documents.py tests/test_print_documents.py tests/test_public_legal.py tests/test_facility_folder_access.py tests/test_facilities_folders.py tests/test_property_return_service.py tests/test_document_service.py` | 282 passed                                                                                                                                                         |
| `pytest tests/test_mcp_tools.py tests/test_mcp_redaction.py tests/test_mcp_keys.py tests/test_mcp_key_endpoints.py tests/test_mcp_transport.py`                                                                                                                           | 274 passed                                                                                                                                                         |
| `pytest tests/` (full backend suite)                                                                                                                                                                                                                                      | 12563 passed, 21 skipped (pre-existing: Docker/registry unavailable, `pywebpush` not installed, API-contract server-mode opt-in), 0 failed                         |
| `tsc --noEmit` / `eslint .` (frontend)                                                                                                                                                                                                                                    | not run — no frontend file changed this pass (verified by `git status`; the one frontend commit since pass 4, `0d3f9b833`, was read for review only, not modified) |

## Next

Feature 11 (Inventory).

---

## Pass 4 (2026-09-08)

**Scope.** Full domain since pass 3's merge (`72a04062`, PR #2187): every
backend file this rotation declares, `models/document.py`, and every
migration since (content-grepped for `document_folders`/
`legal_document_revisions`/`documents`/`legal_documents`, not filename).
`documents_service.py` grew from 1208 to 1947 lines since pass 3 — not from
work by this rotation, but from a large body of facilities-module concurrency
hardening (FAC-22 through FAC-45, `docs/security-review/FAC-12-facilities.md`,
not yet reached in this pass of the rotation) that lives in this shared file
because facility document/photo folders are provisioned through it. Read in
full rather than skimmed on the strength of that file's own name, per this
rotation's standing "read the real code" discipline — see Verified good
below for what that review found, including one real gap that work's own
pattern did not extend to a route this feature owns.

Also re-verified, as prior art this rotation did not produce: PR `ae423afa3`
("Fix two data-leakage findings: separation reports, response cache",
2026-09-07, an ad hoc security pass distinct from this rotation) added a
`member-separations` system folder (`LEADERSHIP` visibility) and moved
`PropertyReturnService.save_as_document` to file property-return reports
there instead of the `ORGANIZATION`-visibility "Reports" folder — recorded as
XC-4 in `docs/module-audit/CROSS-CUTTING.md`. Read in full: the folder
registry entry, the get-or-create's locking (organization row, then both
existence checks as locking reads — the same Pitfall #27 shape
`ensure_facility_folder` uses), and the accompanying migration (guards
`document_folders`/`documents` table existence per Pitfall #26, moves
already-filed reports, and states its own irreversibility — restoring the
disclosure — in the downgrade). Sound; not re-implemented here.

### DOC-9 — MED — `get_folders` unbounded and N+1 — ✅ fixed (N+1 by external work, the ACL scan 2026-10-05)

> **✅ Fixed 2026-10-05 (DOC-9's open half and DOC-30 together).** Neither
> scan loads every folder any more. `restricted_folders_query` selects only
> the folders carrying a restriction of their own (non-organization
> visibility, an owner, allowed roles or required permissions; JSON `null` and
> empty lists count as none), those are judged in Python by the same
> per-folder rule as before (`_folder_admits_user` for a member,
> `_folder_is_open` for the MCP key), and `reachable_folder_ids` walks the
> tree in SQL with a recursive CTE from the org's roots, stopping at each
> folder that turns the caller away. Missing, cross-organization and cyclic
> ancestry stay unreachable, so they still fail closed. An integration test
> checks the result equals the per-folder `can_access_folder` walk for five
> callers over a tree with every restriction, a foreign parent and a cycle.

Previously flagged (pass 1) and re-verified still open as recently as pass 3. As of this pass the N+1-per-folder part is fixed — not by this rotation,
but as a byproduct of the facilities concurrency work described above,
which needed `get_folders` to report accurate paginated counts for facility
sub-trees. `get_folders` (`documents_service.py`) now takes `skip`/`limit`,
runs exactly one `func.count` for the level's total and one `LEFT OUTER
JOIN` against a grouped-by-`folder_id` subquery for the whole page's
document counts — never a query per folder — and orders by
`sort_order, name, id` so a tied sort key can't repeat or skip a row across
pages. `GET /documents/folders` (`documents.py`) passes `PaginationParams`
through, and `FoldersListResponse` now carries `skip`/`limit` alongside
`total`.

Re-verified against current code, not the diff: read `get_folders` in full,
confirmed the query shape does not regress to one count per folder, and ran
the existing `TestFolderListing` class
(`tests/test_documents_access.py`), which asserts **exactly 3** `db.execute`
calls for a 4-folder level regardless of page size — the specific assertion
that would catch an N+1 regression, not merely a smoke test that the
response shape is right.

**Not fixed, and this pass's own `docs/KNOWN_LIMITATIONS.md` correction
overclaimed it (Codex review of this PR):** `get_folders` calls
`accessible_folder_ids` before running its own paginated query, and that
method selects and materializes **every folder in the organization** with
no `LIMIT`, computing access per folder in a loop. The `skip`/`limit` above
bounds only the page handed back to the caller — the access-scope
computation behind every call still costs memory and row-processing
proportional to the organization's total folder count, unbounded. This
pass's first edit to `docs/KNOWN_LIMITATIONS.md` marked the whole entry
"✅ Resolved", which hid this remaining scaling problem; corrected to
"Partially resolved" with both halves stated separately (see Doc updates).
`accessible_folder_ids` is shared by every folder- and document-listing/
aggregate path in this service, so bounding it is a wider change than this
finding's own scope — left open, not fixed, here.

### DOC-28 — MED — `ensure_member_folder` was a get-or-create with no lock, reachable directly from a documents.py route — ✅ FIXED

The facilities work above hardened `ensure_facility_folder` into a careful
fast/slow, peek-then-lock shape across three separate fixes (FAC-42
organization-lock-only-when-needed, FAC-43 skip-locking-the-shared-root,
FAC-45 avoid-a-gap-lock-deadlock) specifically because it is a check-then-
insert with no uniqueness constraint behind `(organization_id, slug)` —
Pitfall #27's shape. `ensure_member_folder` (`documents_service.py`) is the
exact same shape, one level structure over (a shared `members` root, then a
per-owner personal folder keyed on `(parent_id, owner_user_id)`), and had
none of that hardening: a plain unlocked `SELECT` for the root, a plain
unlocked `SELECT` for the caller's own folder, and an unconditional insert
on either miss.

Unlike `ensure_apparatus_folder`/`ensure_facility_folder`/`ensure_event_folder`
(all out of this feature's scope per pass 1's own Scope section — reached
only from other modules' endpoints), `ensure_member_folder` is called
directly by `documents.py`'s own `GET /documents/my-folder`
(`documents.py:519`) — squarely in this feature's scope — and unlike the
once-per-facility/apparatus/event helpers, it is a genuinely hot path: every
member who opens the Documents page hits it, not just whoever happens to
administer one specific facility/apparatus/event. Two concurrent
first-visits by the same member — two browser tabs, a retried request after
a slow response — could both see "no personal folder yet" and both insert
one. `DocumentFolder` carries no uniqueness constraint on
`(parent_id, owner_user_id)`, so both inserts would succeed, and the
existing code's `result.scalar_one_or_none()` on the lookup would then raise
`MultipleResultsFound` on every subsequent call to `GET /documents/my-folder`
for that member — an unhandled 500, permanently, until someone manually
deleted the duplicate row — exactly the failure mode
`_get_or_create_separations_folder`'s own docstring (added the day before
this pass, in the PR reviewed above) names for the analogous case.

Not a cross-tenant or access-control gap — `organization_id` is set
correctly on every insert either way — a data-integrity/availability one: a
member could end up permanently unable to reach their own personal document
folder because of an ordinary double-tap or a slow network retry.

Fixed by giving `ensure_member_folder` the same fast/slow, peek-then-lock
shape `ensure_facility_folder` was hardened into, reusing the existing
generic `_lock_folder_by_id` helper for the fast path's point lookup: a
non-locking peek for the root and the caller's own folder first (returns
immediately if both already exist — the overwhelming majority of calls,
since this creates once per member ever); only when something is missing
does it fall through to a slow path that locks the `Organization` row and
re-checks both folders as locking reads (double-checked locking) before
creating. The peek-before-lock ordering on the personal-folder check
specifically avoids the gap-lock deadlock FAC-45 found and fixed for the
analogous per-facility case — a `.with_for_update()` lookup that matches
nothing takes a gap lock, and many members' first-ever Documents-page visit
(e.g. right after onboarding) is the same many-different-keys-under-one-
root concurrency shape that produced FAC-45's reproducible deadlock.

Covered by `tests/test_documents_access.py::TestEnsureMemberFolderIsLocked`
(4 cases): a source-inspection test that the organization-row lock is taken
on the slow path _and_ that the slow path calls the two locking helpers
(`_lock_members_root`, `_lock_member_personal_folder`) by name rather than
their non-locking `_peek_*` counterparts; a source-inspection test that the
fast path (before the organization lock) never itself takes a lock; a
mocked-db test that the slow path's re-check returns a folder a concurrent
request already committed rather than inserting a duplicate (mirroring
`test_property_return_service.py::test_reuses_folder_a_concurrent_drop_created`);
and an end-to-end test against a real database asserting two calls for the
same member return the same folder id and exactly one row exists. All 4
confirmed to fail against the pre-fix code via `git stash` of the service
file (3 of 4 — the source-inspection pair and the mocked-race test; the
real-database idempotency test passes both before and after, since the bug
is a race, not an ordinary correctness defect the non-concurrent path would
also trip).

The first version of the locking-source-inspection test only counted
`with_for_update()` occurrences across the combined source of the method
and both helper _definitions_ (Codex review of this PR) — a regression that
swapped a locking helper's call site for its non-locking `_peek_*`
counterpart, leaving the now-unused locking helper's own definition in
place, would have kept that count unchanged and stayed green while
reintroducing the exact race this test exists to catch. Rewritten to check
the slow path's source text calls the locking helpers by name instead.

### DOC-29 — MED — `initialize_system_folders` could race `ensure_member_folder`'s new lock and still create a duplicate root (Codex review of this PR) — ✅ FIXED

**What:** DOC-28's fix serializes `ensure_member_folder`'s own get-or-create
of the `members` system folder behind an `Organization`-row lock, but that
lock only ever competes with other callers that also take it.
`DocumentService.initialize_system_folders` (`document_service.py`, a
separate service class from `DocumentsService`, used only by
`publish_minutes` when the `meeting-minutes` system folder doesn't exist
yet) is the _other_ get-or-create for the same `members` folder — it counts
existing `is_system` folders for the organization and, if none exist,
inserts the entire `SYSTEM_FOLDERS` set unconditionally, with no lock at
all.

**Failure scenario:** a brand-new organization's first `POST
/minutes/{id}/publish` (a leadership action, once the first meeting is
approved) races a member's first `GET /documents/my-folder` in another
request. Both observe zero system/`members` folders before either commits:
`initialize_system_folders` inserts a full `SYSTEM_FOLDERS` set including
its own `members` root, while `ensure_member_folder`'s locked slow path
inserts a `members` root plus that member's personal folder under it. There
is no uniqueness constraint on `(organization_id, slug)`, so both `members`
rows persist. Whichever one a later query's deterministic ordering picks
first may not be the one holding that member's personal folder, so a
subsequent visit to `/documents/my-folder` can miss it and create a
_second_ personal folder for the same member under the other `members` row
— the identical downstream symptom DOC-28 fixed, reopened through a second
creator DOC-28's own lock never reached.

**Fix:** `initialize_system_folders` now takes the same `Organization`-row
lock (`.with_for_update()`) before its existence check, participating in
the same mutex `ensure_member_folder`'s slow path uses. Whichever of the
two get-or-creates runs first now holds the lock for its whole
check-then-insert, and the other blocks until it commits and releases —
so the second one's existence check always sees the first one's rows.

**Verified:** `flake8`/`black --check`/`isort --check-only` clean on
`document_service.py`; full `pytest tests/` suite re-run clean after the
change (including `test_property_return_service.py`'s and `test_
documents_access.py`'s existing coverage of code paths that call
`initialize_system_folders`/create system folders) — no test asserted this
method runs outside a transaction that could deadlock against another
`with_for_update()` holder, and none does (its only caller,
`publish_minutes`, takes no other lock first).

### `initialize_system_folders` treated "any system folder exists" as "every system folder exists" (Codex review of round 3's own fix) — ✅ FIXED

**What:** making DOC-29's existence check a locking read (round 3) exposed —
rather than caused — a second, independent defect in the same method:
`if (existing.scalar() or 0) > 0: return await self.list_folders(...)`
short-circuits on any nonzero count of existing system folders, not on
every `SYSTEM_FOLDERS` definition being present. `ensure_member_folder`'s
own get-or-create only ever inserts the single `members` definition, never
the full set.

**Failure scenario:** a member visits their Documents folder (creating just
`members`) before anyone has ever published meeting minutes for that org.
The next `publish_minutes` call reads a nonzero system-folder count,
returns early without creating `meeting-minutes`, and the subsequent
`next((f for f in folders if f.slug == "meeting-minutes"), None)` lookup
comes back `None` — an unconditional `RuntimeError`. This predates the pass
entirely and needs no concurrency to trigger; round 3's locking fix only
made the concurrent case of it newly deterministic.

**Fix:** the existence check now reads existing system-folder slugs (still
a locking read), computes exactly which `SYSTEM_FOLDERS` definitions are
missing, and creates only those — reconciling instead of an all-or-nothing
create. Both the reconcile and short-circuit branches now return
`list_folders(organization_id)`.

**Verified:** new guard test
`test_reconciles_missing_system_folders_around_an_existing_one` (real
database) creates an org with only `members` present, calls
`initialize_system_folders`, and asserts `meeting-minutes` is now present
and `members` was not duplicated — confirmed to fail pre-fix with the exact
described symptom (`slugs == ["members"]`, `meeting-minutes` absent) and
pass after.

### `ensure_apparatus_folder`/`ensure_event_folder` unlocked (Codex review of round 4's own fix) — ✅ FIXED

**What:** round 4's reconciliation can create the "apparatus"/"events"
system folders under the organization lock when they're among what's
missing, but the _other_ get-or-create for each of those same roots —
`ensure_apparatus_folder`/`ensure_event_folder` in `documents_service.py`,
reached whenever an apparatus's or event's first document is uploaded —
never took that lock at all.

**Failure scenario:** a genuinely pre-existing gap (the original code
already inserted every `SYSTEM_FOLDERS` entry, including "apparatus" and
"events", unconditionally with no coordination against these two on-demand
creators). With no uniqueness constraint on `(organization_id, slug)`, a
concurrent first apparatus/event document upload racing a concurrent
minutes publish could each observe the relevant root absent and both
create one — the same DOC-28/DOC-29 shape, one level over.

**Fix:** hardened both the same way as `ensure_facility_folder`
(FAC-42/43/45, independent facilities-module work): a peek-then-lock fast
path (`_peek_apparatus_root`/`_peek_events_root`,
`_peek_apparatus_folder`/`_peek_event_folder`, then `_lock_folder_by_id`
once a specific row's id is confirmed) that never touches the organization
row when nothing needs creating, falling through to a slow path that locks
the organization row and re-checks both folders as locking reads
(`_lock_apparatus_root`/`_lock_events_root`,
`_lock_apparatus_folder`/`_lock_event_folder`) before creating. Mirrors the
established pattern precisely, including the FAC-45 gap-lock-avoidance
shape — peek by `(parent_id, slug)` on the fast path, lock only by a
known-id point lookup there; the `(parent_id, slug)` locking read is
reserved for the slow path, where a gap lock is safe to take.

**Verified:** 4 new guard tests in
`tests/test_documents_access.py::TestEnsureApparatusAndEventFolderAreLocked`
— source-inspection checks per method (org-row lock present on the slow
path, fast path never locks, slow path calls the locking helpers by name,
per the DOC-28 test-rigor lesson rather than a bare `with_for_update()`
count), the two source-inspection ones confirmed to fail against the
pre-fix code via a reverted-file check; plus a real-database idempotency
test per method, both marked `@pytest.mark.integration`.

### `PropertyReturnService._get_or_create_separations_folder`'s fast path locked, risking a deadlock against `initialize_system_folders` (Codex review of round 5's own fix) — ✅ FIXED

**What:** `property_return_service.py`'s independent get-or-create for the
"member-separations" system folder (from unrelated work that landed
2026-09-07, before this PR) locks the folder row on _both_ reads — its
fast path calls the same `with_for_update()` read as its post-organization-
lock recheck. `initialize_system_folders`'s reconciliation (round 4)
creates that same folder too when missing, correctly locking the
organization row first.

**Failure scenario:** a locking read matching no row takes a gap lock, and
gap locks from different transactions are mutually compatible. A
department's first property-return report racing its first minutes
publish can have both transactions gap-lock the same absent folder row via
their respective fast paths, then each block on what the other holds: the
property-return transaction waits on the organization row, the
reconciliation transaction waits on the same gap's insert-intention lock
when it tries to create the folder. Neither can proceed — a genuine
InnoDB deadlock. The identical shape independent facilities-module work
already named and fixed as FAC-45; this method's own docstring already
cited `ensure_facility_folder` as the pattern, but implemented "fast path"
as a second locking read instead of a non-locking peek.

**Fix:** added `_peek_separations_folder` (plain `SELECT`) for the fast
path; the existing locking read, renamed `_lock_separations_folder`, is
now reserved for the organization-locked slow path only — matching
`ensure_facility_folder`/`ensure_apparatus_folder`/`ensure_member_folder`'s
exact peek-then-lock shape.

**Verified:** the file's existing guard test asserted all three reads
locked, encoding the assumption this bug rested on. Rewritten as
`test_fast_path_peek_does_not_lock`, asserting the first read has no
`FOR UPDATE` and the other two still do; confirmed to fail against the
pre-fix code and pass after.

### `ensure_apparatus_folder`/`ensure_event_folder` had the same fast-path predicate gap as DOC-28 (Codex review of round 5's own fix) — ✅ FIXED

**What:** round 5's fix copied `_lock_folder_by_id`'s lock-by-id-only fast
path from `ensure_member_folder` into `ensure_apparatus_folder`/
`ensure_event_folder`, but not the DOC-28 predicate re-check that same
commit's sibling fix added for the member case. `_lock_folder_by_id`
matches only the row's primary key, so a folder reparented between the
fast path's peek and its by-id lock is still returned as-is.

**Failure scenario:** on the apparatus side, `get_apparatus_folders`
walks from the expected root and finds nothing, producing an empty folder
tree. On the events side, `ensure_event_folder` returns the reparented
folder's metadata and document count directly to an `events.view` caller
with no ACL re-check against wherever it was moved.

**Fix:** added the same post-lock predicate re-check to both methods,
using `parent_id`/`slug` (neither has an owner concept, unlike the member
case) — falling through to the slow path when they no longer match.

**Verified:** two new guard tests,
`test_apparatus_falls_through_if_reparented_under_the_lock` and
`test_event_falls_through_if_reparented_under_the_lock`, mirroring the
DOC-28 fix's own mocked-race test shape; both confirmed to fail against
the pre-fix code via `git stash` and pass after.

### Re-verified still open, not re-flagged

- **DOC-8** (`legal_service.py::list_revisions` unbounded — no
  `LIMIT`/`OFFSET`) — read in full this pass, unchanged. Same class as this
  rotation's other unbounded-list findings; a response-envelope/frontend-
  contract change, left for an owner decision. Unlike DOC-9, no other
  module's work has touched `list_revisions` or `get_legal_documents`.

### Verified good ✅ (additional, this pass)

- **The facilities-driven locking work in `documents_service.py` does not
  regress any of this feature's own invariants.** Read `create_folder`,
  `get_folders`, `can_access_folder`/`_folder_admits_user`,
  `accessible_folder_ids`, `update_folder`, `delete_folder`, `create_document`,
  `get_documents`, `get_document_by_id`, `update_document`, and
  `delete_document` in full against current code. The `require_write`
  parameter threaded through the ACL chain (a folder's `required_permissions`
  can list a read-only entry — e.g. a facility folder's
  `facilities.view_sensitive` — and a mutation must not be authorized by
  holding only that tier) is applied consistently at every documents.py
  write route that resolves a folder's ACL: `create_folder`'s destination
  check, `update_folder`'s own-folder and destination checks,
  `delete_folder`'s own-folder check (and, one level down, its subtree walk
  via `_folder_admits_user(..., require_write=True)`), `upload_document`'s
  destination check, `update_document`'s own-document and destination
  checks, and `delete_document`'s own-document check — traced call site by
  call site, not assumed from the pattern holding once.
- **`_delete_facility_document_references`'s permission gate
  (`facilities.delete`/`.manage`, FAC-26) does not create a new way to
  delete a document without `documents.manage`.** It runs _inside_
  `delete_document`/`delete_folder`, both of which are already gated on
  `documents.manage` at the router level — this check can only make a
  `documents.manage`-holding delete additionally fail (when it would
  orphan a facility's reference and the caller lacks the facility-side
  permission too), never succeed on lesser authority.
- **`permission_matches_any_write`'s read/write classification does not
  misclassify any permission this feature's own folders gate on.**
  `FACILITY_SENSITIVE_PERMISSIONS` (`facilities.view_sensitive`,
  `.edit`, `.manage`) is the only `required_permissions` list this feature
  populates; `is_read_only_permission` (`core/permissions.py`) correctly
  reads only `.view_sensitive` as read-only, and
  `tests/test_permission_read_write_tiers.py` pins the classification by
  name, not merely by suffix heuristic.
- **No CSV/spreadsheet export exists in this feature**, re-confirmed by
  grep across all six declared files and their services — unchanged from
  every prior pass.
- **`LIKE`/`ilike` escaping is intact everywhere this pass touched or read**:
  `Document.name`/`.description`/`.tags` in `get_documents`, and
  `FacilityDocument.file_path`/`FacilityPhoto.file_path` in
  `_match_facility_document_references` — all pass `escape=LIKE_ESCAPE_CHAR`.
- **The XC-4 fix (member-separations folder) does not conflict with or
  duplicate this feature's own system-folder handling.** It reuses the
  existing `SYSTEM_FOLDERS` registry shape, the existing
  `FolderVisibility.LEADERSHIP` enum value, and the same get-or-create-with-
  organization-lock pattern this pass's own DOC-28 fix now also uses for
  the member-folder case — no new mechanism introduced.

## Doc updates

- `docs/KNOWN_LIMITATIONS.md` — the "Documents — Folder Listing Is Unbounded
  and N+1" entry marked Resolved, crediting the facilities-driven fix
  (re-verified, not taken on faith) and this pass's own guard-test coverage.
- `docs/module-audit/documents.md` — DOC-6's entry corrected: its header
  already read "✅ FIXED" but the closing line beneath it still said
  "Status: flagged", a stale leftover from before the fix landed. No finding
  reopened — the three underlying gaps were already fixed and are
  re-confirmed intact here; only the contradictory text is corrected.

## Completion gate

| Check                                                                                                                                                                                                                                                                                                                                                 | Result                                                                                                                                                             |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `flake8 app/ tests/ alembic/`                                                                                                                                                                                                                                                                                                                         | pass, 0 violations                                                                                                                                                 |
| `black --check app/ tests/ alembic/`                                                                                                                                                                                                                                                                                                                  | pass                                                                                                                                                               |
| `isort --check-only app/ tests/ alembic/`                                                                                                                                                                                                                                                                                                             | pass                                                                                                                                                               |
| `python3 scripts/validate_migrations.py --strict`                                                                                                                                                                                                                                                                                                     | pass, 438 revisions, single head, unchanged this pass (no migration touched)                                                                                       |
| `pytest tests/test_documents_access.py tests/test_legal_documents.py tests/test_print_documents.py tests/test_public_legal.py tests/test_facility_folder_access.py tests/test_facilities_folders.py tests/test_property_return_service.py` (plus `test_document_service.py`, `test_minutes*.py`, `test_apparatus_type_projection.py` from rounds 3-5) | 389 passed                                                                                                                                                         |
| `pytest tests/` (full backend suite)                                                                                                                                                                                                                                                                                                                  | 11873 passed, 21 skipped (pre-existing: Docker/registry unavailable, `pywebpush` not installed, API-contract server-mode opt-in), 0 failed                         |
| `tsc --noEmit` / `eslint .` (frontend)                                                                                                                                                                                                                                                                                                                | not run — no frontend file changed this pass (verified by `git status`; the one frontend change since pass 3, `f41ed91c6`, was read for review only, not modified) |

Guard tests added this pass: `tests/test_documents_access.py::
TestEnsureMemberFolderIsLocked` (4 cases) — see DOC-28. Confirmed to fail
against pre-fix code via `git stash` of `documents_service.py` (3 of 4 —
the source-inspection pair and the mocked concurrent-race test; the fourth,
an end-to-end idempotency check against a real database, passes both before
and after since it does not exercise the race itself).
`tests/test_document_service.py::TestInitializeSystemFoldersIsLocked` (3
cases, rounds 2-4) and `tests/test_documents_access.py::
TestEnsureApparatusAndEventFolderAreLocked` (4 cases, round 5) — see
DOC-29 and the two additional findings above. Each source-inspection case
independently confirmed to fail against its pre-fix code.
`tests/test_property_return_service.py::TestSaveAsDocument::
test_fast_path_peek_does_not_lock` (round 6, rewritten from the file's
pre-existing `test_existence_checks_lock_their_rows`) — see the
`PropertyReturnService` finding above; confirmed to fail against the
pre-fix code via `git stash` of `property_return_service.py`.
`tests/test_documents_access.py::TestEnsureApparatusAndEventFolderAreLocked::
test_apparatus_falls_through_if_reparented_under_the_lock` and
`test_event_falls_through_if_reparented_under_the_lock` (round 7) — see
the fast-path predicate finding above; both confirmed to fail against the
pre-fix code via `git stash` of `documents_service.py`.

## Next

Feature 11 (Inventory).

---

## Pass 3 (2026-09-02)

**Two unrelated, non-security-review PRs landed in this feature just before
this rotation reached it**, both merged into `main` on 2026-09-02:

- **#2160 ("Normalize document system folder access")** — makes
  `can_access_folder` walk the requested folder's full ancestor chain
  (logical AND, fail-closed on a missing/cross-org/cyclic ancestor),
  normalizes the `members`/`facilities`/`apparatus` system-root ACLs to
  match, and adds `get_rank_default_permissions` into the permission set
  `_folder_admits_user` checks (a chief whose facilities grant comes from
  rank, not a position, was previously admitted by the endpoint's own
  permission check and then turned away by the folder gate). This is
  **DOC-5**, previously flagged as an open design decision.
- **#2171 ("Scope document summaries to caller folder access")** — a
  separate PR, merged the same day, that gives `get_summary` the caller and
  applies `accessible_folder_ids`/a shared `_document_access_predicate` to
  every aggregate (document count, size, this-month count, folder count).
  This is **DOC-4**, also previously flagged as an open decision.

Both are read in full (not taken on faith) as this pass's prior-art review,
per the rotation's standing discipline. Findings below.

### DOC-4 / DOC-5 — re-verified fixed; docs corrected — ✅

**DOC-5's fix is sound.** `can_access_folder` (`documents_service.py`) walks
`current` up through `parent_id`, tracking `seen` ids to fail closed on a
cycle, checking `str(current.organization_id) != expected_org` at every step
(cross-org ancestry fails closed, not just the leaf), and requiring
`_folder_admits_user` to pass at _every_ node — a leadership bypass at a
child cannot override a `required_permissions` gate on an ancestor, since
each node's own `required_permissions` is still checked before the bypass
runs for that node. `get_folders`, `accessible_folder_ids`, and
`get_apparatus_sub_folders`/`get_facility_sub_folders` all now delegate to
it rather than re-deriving a shallower rule — closing the exact drift the
prior module-audit's "Notes" section flagged ("`get_folders` duplicates
`can_access_folder` logic inline… a drift risk"), which is corrected below.
The accompanying migration
(`20260902_0001_a8e4c1f7b930_normalize_system_folder_acls.py`) backfills the
three system roots' `visibility`/`required_permissions` and guards on
`document_folders` existing before touching it (Pitfall #26) — read in full,
sound.

**DOC-4's fix is sound**, independently. `get_summary` now takes
`current_user`, computes `accessible_folder_ids`, and applies the same
`_document_access_predicate` (`Document.folder_id.in_(accessible_ids) OR
Document.folder_id.is_(None)`) to the document-count/size/this-month
aggregate **and** the folder-count subquery — both halves of the original
finding, not just one. Verified against current code (not the diff) and
against `tests/test_documents_access.py::TestDocumentsSummaryAccess::
test_summary_matches_each_caller_access_scope`, which asserts exact expected
counts across five caller tiers (plain member, folder owner, a role-matched
reader, a `facilities.view_sensitive` holder, and leadership) against a
fixture with one document in each of an open/role-restricted/owner/
sensitive/leadership/leadership-nested-child folder plus one org-level and
one archived document — the strongest form of "verified", since a scoping
bug in either direction (over- or under-counting) fails a specific tier's
assertion rather than a smoke test that only checks the shape.

**Correcting stale documentation, which is the actual finding of this
pass's prior-art review:** `docs/KNOWN_LIMITATIONS.md`,
`docs/module-audit/documents.md`, and `docs/app-review/documents.md` had
already been updated (by #2160's own commit) to mark DOC-5 fixed, but still
described DOC-4 as "still flagged" / open — because #2160 and #2171 are two
different PRs and neither one's author had reason to know about the other's
fix. Left uncorrected, the next reviewer (or an operator reading
`KNOWN_LIMITATIONS.md`, which this repo treats as "what a compliance
reviewer reads and what the next audit uses to aim") would see an open
finding that current code has already closed. All three docs corrected in
this pass (see Doc updates below) — no code change for this half, only the
record catching up to it.

### DOC-27 — LOW — Folder create/update/delete and a document metadata edit had no audit trail — ✅ FIXED

`document_uploaded`, `document_downloaded` (DOC-26), and `document_deleted`
all call `log_audit_event`. Folder `create_folder`/`update_folder`/
`delete_folder` and `update_document` (`documents.py`) did not — and
`update_revision`/`delete_revision` (`legal_documents.py`) didn't either,
while their siblings `create_revision`/`publish_revision`/
`revert_to_default` all do. A `documents.manage` holder could delete a
folder — cascading to every descendant folder and document, and their
backing files, per the existing `delete_folder` subtree walk — with nothing
recording who did it or when. Not a cross-tenant or access-control gap
(every one of these is already correctly permission- and org-scoped); this
is an accountability/forensics gap of the same shape DOC-26 already fixed
once for downloads, on the sibling operations DOC-26's own pass didn't
reach.

Fixed by adding `log_audit_event` calls matching the established pattern
exactly (same `event_category`/actor-resolution shape as the existing
calls in each file):

- `folder_created` / `folder_updated` (severity `info`) and `folder_deleted`
  (severity `warning`, matching `document_deleted`'s weight — a folder
  delete is at least as destructive) in `documents.py`.
- `document_updated` (severity `info`) in `documents.py`, for symmetry with
  `document_uploaded`/`downloaded`/`deleted`.
- `legal.revision_updated` / `legal.revision_discarded` (severity `info`) in
  `legal_documents.py`, matching the `legal.revision_proposed` naming
  already used by the sibling create path.

None of these change behavior, response shape, or status codes — purely
additive logging after the existing service call succeeds, in the same
place and style as every neighboring `log_audit_event` call in both files.

Covered by `tests/test_documents_access.py::TestFolderAndDocumentAuditLogging`
(4 cases: folder create/update/delete, document update — each calls the
endpoint function directly against a real `db_session` and asserts the
matching `AuditLog` row exists with the expected `event_data`) and
`tests/test_legal_documents.py::TestRevisionAuditLogging` (2 cases: revision
update/discard). All 6 confirmed failing on the intended assertion
(`entry is not None`) against the pre-fix endpoint code via `git stash`,
passing after.

### Re-verified still open, not re-flagged

- **DOC-8** (`legal_service.py::list_revisions` unbounded — no
  `LIMIT`/`OFFSET`) — unchanged, still open. Same class as this rotation's
  other unbounded-list findings (FIN-9/ELEC-12/USR-5/MP-10/MS-6/DOC-9); a
  response-envelope/frontend-contract change, left for an owner decision.
- **DOC-9** (`documents_service.py::get_folders` unbounded and N+1 — one
  `func.count` query per folder, no `LIMIT`/`OFFSET`) — unchanged on
  `main`, still open. Worth naming precisely: an **unmerged** branch
  (`codex/add-pagination-and-improve-folder-querying`, visible in this
  session's `git fetch` output as a remote branch, not yet a PR reviewed by
  this rotation) adds SQL-level pagination to this exact method, but it is
  not on `main` as of this pass — current code is exactly what pass 2
  described, re-confirmed by reading `get_folders` in full this pass rather
  than assumed unchanged. Left open rather than credited, since crediting an
  unmerged branch would misstate what a deployment actually runs today.

### Verified good ✅ (additional, this pass)

- **The ancestor walk in `can_access_folder` cannot be defeated by a stale
  `folders_by_id` snapshot.** `accessible_folder_ids` builds one
  org-scoped snapshot per call and passes it through; a missing id in that
  snapshot (rather than falling back to an unscoped per-node query) is
  treated as corrupt ancestry and fails closed — read and confirmed, not
  merely asserted by the PR's own commit message.
- **`_get_user_permissions`'s inclusion of `get_rank_default_permissions`
  matches the canonical resolver.** Compared line-for-line against
  `_collect_user_permissions` in `api/dependencies.py` — the one gap
  (`_collect_user_permissions` additionally calls `expand_legacy_permissions`
  for retired permission-string aliases; `_get_user_permissions` does not)
  is inert today: `permission_matches` — what `_folder_admits_user`'s
  `permission_matches_any` actually calls — expands legacy aliases
  internally on every check regardless of whether the caller's set was
  pre-expanded, so `required_permissions` gating is unaffected.
  `_is_leadership`'s raw `user_perms & LEADERSHIP_PERMISSIONS` set
  intersection does _not_ go through that expansion, but
  `LEGACY_PERMISSION_ALIASES` today maps only `equipment_check.*` names, not
  `documents.manage`/`members.manage`/`*` — so there is no live alias this
  bypasses. Noted as a maintenance footgun rather than a finding: if a
  future rename ever retires one of the three `LEADERSHIP_PERMISSIONS`
  strings, `_is_leadership` would silently stop recognizing the alias where
  every other permission check in the codebase would not.
- **`print_document_service.py`'s printer resolution is org-scoped and
  fails closed, not merely by convention.** `_resolve_receipt_printer` calls
  `LabelPrinterService.get_printer(printer_id, organization_id)`, which
  raises `ValueError("Printer not found")` — not `None` — on a missing or
  cross-org id, so the caller's `printer.name` access two lines later (used
  to build the "is a label printer" error message) can never see a `None`
  printer and crash. Traced end to end rather than assumed from the
  existing DOC-14 write-up.
- **No CSV/spreadsheet export exists in this feature** (grepped
  `documents.py`, `station_documents.py`, `legal_documents.py`, and their
  services for `csv`/`SafeCsvWriter` — none). CLAUDE.md Pitfall #15 does not
  apply here; recorded as checked, not skipped.
- **`Document.tags.ilike`/`.name.ilike`/`.description.ilike` all still pass
  `escape=LIKE_ESCAPE_CHAR`** (SEC-2's fix, re-confirmed present rather than
  assumed still intact).
- **No `window.confirm`/`alert`/`prompt`, no `dangerouslySetInnerHTML`, no
  banned `.toLocale*Date/Time/String()` calls** anywhere in
  `DocumentsPage.tsx`, `LegalPage.tsx`, `LegalDocumentsPage.tsx`, or the
  other frontend files this feature touches (grepped directly, not inferred
  from ESLint passing). `LegalDocumentsPage.tsx` uses `useConfirm()`
  correctly for publish/discard/revert, matching CLAUDE.md Pitfall #16, and
  `formatDateTime()`/`useTimezone()` for every timestamp, matching the
  UTC-storage/local-display rule.

## Doc updates

- `docs/KNOWN_LIMITATIONS.md` — the "Documents: summary ignores folder ACL"
  row updated from "Partially resolved" to "✅ Resolved", crediting DOC-4 to
  PR #2171 alongside DOC-5.
- `docs/module-audit/documents.md` — DOC-4 marked ✅ FIXED (was flagged);
  the "Notes" section's two items (`uploader_name`/`folder_name` never
  populated; `get_folders` duplicating `can_access_folder` inline) both
  removed as stale — the first was fixed by DOC2-1 (app-review pass 2,
  already noted as resolved in `app-review/documents.md` but never
  back-corrected here), the second by #2160's `get_folders` rewrite
  (verified above).
- `docs/app-review/documents.md` — DOC-4 references in the "Future
  development" lists across passes 1/2/3/4 annotated as resolved, matching
  the treatment DOC-5 already received there.

## Completion gate

| Check                                                                                                                                                               | Result                                                                                                                                    |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `flake8 app/ tests/ alembic/`                                                                                                                                       | pass, 0 violations                                                                                                                        |
| `black --check app/ tests/ alembic/`                                                                                                                                | pass, 1396 files unchanged                                                                                                                |
| `isort --check-only app/ tests/ alembic/`                                                                                                                           | pass                                                                                                                                      |
| `python3 scripts/validate_migrations.py --strict`                                                                                                                   | pass — 410 revisions, single head (`a8e4c1f7b930`), unchanged this pass                                                                   |
| `pytest tests/test_documents_access.py tests/test_legal_documents.py tests/test_print_documents.py tests/test_public_legal.py tests/test_facility_folder_access.py` | 178 passed                                                                                                                                |
| `pytest tests/` (full backend suite)                                                                                                                                | 9906 passed, 21 skipped (pre-existing: Docker/registry unavailable, `pywebpush` not installed, API-contract server-mode opt-in), 0 failed |
| `tsc --noEmit` / `eslint .` (frontend)                                                                                                                              | not run — no frontend file was changed this pass (verified by `git status`; frontend was read for review only, per Verified good above)   |

Guard tests added this pass: `tests/test_documents_access.py::
TestFolderAndDocumentAuditLogging` (4 cases) and
`tests/test_legal_documents.py::TestRevisionAuditLogging` (2 cases) — see
DOC-27. Confirmed to fail on the intended assertion pre-fix via `git stash`
of the two endpoint files (tests kept), pass after restoring them.

---

## Pass 2 (2026-08-27)

Scoped to the **full domain** since pass 1's final merge commit (`6ab8b31e`,
PR #1826): every backend file pass 1 declared, every migration since
(content-grepped for `document_folders`/`legal_document_revisions`/
`documents`/`legal_documents`, not filename), and a `git diff --stat`
against `frontend/src/` broadly — every file that changed since pass 1,
content-grepped for `legalDocument`/`documentFolder`/`DocumentsPage`/
`station.?document`/`printDocument`, not just the declared frontend
files or a directory glob.

**One real finding, in a file pass 1 itself flagged as out of this
feature's scope.** `documents_service.py` (+30/-1 since pass 1) gained a
partial fix for the exact Pitfall #27 race pass 1's own Scope section
predicted ("out of this feature's scope, and out of the rotation until
those features are reached") for `ensure_apparatus_folder`/
`ensure_facility_folder`/`ensure_event_folder` — landed via PR #1836
(feature 12, Facilities, not yet reached in this rotation's own row order)
rather than by this rotation. It locks the `Organization` row in
`ensure_facility_folder` before the get-or-create, closing the "two
concurrent first-accesses both see no folder and both insert one" race —
**but not completely**. The caller, `GET /facilities/{id}/folders`
(`facilities.py:3680-3690`), reads the `Facility` row via
`FacilitiesService.get_facility` — a plain `SELECT` — _before_
`ensure_facility_folder` ever runs. Under this app's default InnoDB
REPEATABLE READ, that earlier read establishes the transaction's
consistent-read snapshot before the organization lock is even acquired.
The two existence checks after the lock (`facilities_root`,
`facility_folder`) were plain `SELECT`s, not locking reads, so they could
still answer from that earlier snapshot — the exact second-half failure
CLAUDE.md's own Pitfall #27 demonstrates with a two-transaction trace
("T2 reads (snapshot taken); T1 locks parent, inserts, commits; T2 locks
parent -> plain read: stale"). Two concurrent first-time visits to the same
facility's folder tab could each acquire the org lock in turn, each still
see "no facility folder yet," and each create a duplicate folder tree.

**Fixed** by adding `.with_for_update()` to both existence-check `SELECT`s
in `ensure_facility_folder` (`documents_service.py`), so all three reads —
organization, facilities-root, facility-folder — are locking reads and
each sees latest-committed data. `get_facility_sub_folders` (the read-only
path, called after the creating transaction has already committed) did not
need the same treatment — its own `.limit(1)` fallback is legitimately
about tolerating a pre-existing duplicate row, not about racing this
method. `ensure_apparatus_folder`/`ensure_event_folder` remain fully
unlocked, unchanged since pass 1, and still out of scope for this feature
per pass 1's own reasoning — noted here only because the facility sibling
now demonstrates the fix those two will eventually need is not just "add a
lock," but "lock the parent and make the existence checks locking reads
too."

Extended the existing `TestFolderCreationIsLocked` class in
`tests/test_facilities_folders.py` (added by PR #1836's own Codex review)
with `test_ensure_facility_folder_also_locks_both_existence_checks`,
asserting at least 3 `with_for_update()` calls in the method's source — the
existing single-assertion test (`"with_for_update()" in source`) passed
both before and after this fix and gave no signal distinguishing "org
locked" from "org locked and existence checks locked." Confirmed to fail
against the pre-fix code via `git stash`.

No changes to any other declared backend file. The one migration
content-grep hit (`20260826_0345_b3e8d1f45a27_grant_corporate_storefront_access.py`)
is a false positive — `documents.manage`/`documents.view` permission-string
matches in an unrelated, already-reviewed storefront-grant-backfill
migration, not a schema change to any document/legal table. No frontend
changes: the four files the broad content-grep flagged
(`SideNavigation.tsx`, `TopNavigation.tsx`, `api.ts`, `eventServices.ts`)
all matched on the word "document" appearing generically in the full file
(not in the diff itself) or on an unrelated import line added nearby
(`FACILITY_ENTRY_PERMISSIONS`) — confirmed by diffing each file directly.

Completion gate: flake8/black/isort clean on both changed files;
`test_documents_access.py` + `test_legal_documents.py` +
`test_print_documents.py` + `test_changelog_fixes.py` +
`test_public_legal.py` + `test_facilities_folders.py` — 182 passed; full
backend suite 9161 passed / 22 skipped (pre-existing, environment-related) /
0 failed. Rotation row 10 -> done.

---

## Pass 1 (2026-08-26)

**Backend:** `endpoints/documents.py` (462 L, 11 routes), `services/documents_service.py` (998 L), `endpoints/station_documents.py` (102 L, 2 routes, new to this rotation), `services/print_document_service.py` (515 L, new), `endpoints/legal_documents.py` (340 L, 6 routes, new), `services/legal_service.py` (241 L, new), `schemas/legal.py`, `schemas/documents.py`, `models/document.py`, `models/legal.py`
**Frontend:** `pages/legal/LegalPage.tsx` (public consumption path, read for XSS — see Verified good), `modules/governance/pages/LegalDocumentsPage.tsx` (not read in full — backend-only pass)
**Migrations:** `20260820_0135_06adc68a8b84_add_legal_document_revisions.py` — reviewed, sound

**Revision note (2026-08-25):** This file originally concluded "no new
findings." An 11-comment Codex review of the draft PR found that conclusion
wrong on several axes — real correctness/exposure bugs the first pass missed
entirely (a 500 on a malformed folder id, dropped explicit nulls on PATCH, a
required-but-advertised-optional upload field, a printer error leaking
network topology, an unenforced folder-cycle guard, an unserialized publish
race, and a shared settings key that let publishing one legal document
misdate the other), plus a route-inventory framing error and one scope
correction (the "direct content read" characterization of an upload path
that in fact has no download endpoint at all). Nine were small, contained,
and fixed in this pass; two are unbounded-list findings consistent with this
rotation's established flag-not-fix pattern (FIN-9/ELEC-12/USR-5/MP-10/MS-6);
one is a real, larger gap flagged for an owner decision rather than
implemented here. See Findings below for per-item disposition.

**#1821 merged (at its pre-fix commit) before this review round was
resolved.** Per CLAUDE.md Pitfall #24, the fixes below were not pushed onto
the now-closed `claude/security-review-doc` branch; they landed as a new
follow-up PR, #1826, against `main`. The Codex review threads on #1821 were
each replied to with a link forward to #1826 and resolved there.

**Round-2 (2026-08-25):** A Codex review of #1826's own fix commit
(`dd0e40cd`) found three more issues — a real regression each in DOC-10's
legacy-date fallback and DOC-12's null-handling, plus a test file
(`test_public_legal.py`) the completion-gate command list had omitted, which
let DOC-10's response-shape change break it silently. All three fixed;
recorded as DOC-19 through DOC-21 below.

## Scope

The rotation's feature 10 row lists three files
(`documents.py`/`station_documents.py`/`legal_documents.py`), but only
`documents.py` had ever been reviewed: `docs/module-audit/documents.md`
(iteration 8: DOC-1 through DOC-6) and `docs/app-review/documents.md` (Tier
B, four passes through 2026-08-09). `station_documents.py` and
`legal_documents.py` — and their backing services — do not appear in either
doc. This pass split accordingly:

- **`documents.py` / `documents_service.py`:** a re-verification pass. Read
  both files in full current-state (462 L / 998 L, up from the audited
  441 L / 842 L) and compared against what the last app-review pass (2026-08-09)
  documented. The growth is almost entirely five new folder-provisioning
  helpers (`ensure_apparatus_folder`, `get_apparatus_sub_folders`,
  `ensure_facility_folder`, `get_facility_sub_folders`, `ensure_event_folder`)
  — internal methods called by other modules (apparatus/facilities/events) to
  auto-create a document folder when their own resource is created, not
  reachable through any route in this file. They don't take client input
  directly (`organization_id`/`apparatus_id`/`facility_id`/`event_id` come
  from the calling service), so the auth boundary is whatever gates apparatus/
  facility/event creation — out of this feature's scope, and out of the
  rotation until those features are reached. They do confirm DOC-5 (below)
  is still live: the sub-folders they create are `ORGANIZATION`-visibility
  under `LEADERSHIP`-visibility roots, exactly the pattern DOC-5 already
  describes.
- **`station_documents.py` / `print_document_service.py`:** first review.
  Read both files in full (617 L combined). Prints a shift roster or an
  apparatus check sheet to a receipt printer at the watch desk — nothing is
  stored, so this is a read/render path, not a data-at-rest concern.
- **`legal_documents.py` / `legal_service.py` / `schemas/legal.py` /
  `models/legal.py`:** first review. Read in full (726 L combined) plus the
  one migration that created the backing table. Governance workflow for
  proposing and publishing the text on the anonymous, public `/privacy` and
  `/terms` pages — the one place in this feature where a write from an
  authenticated leader reaches unauthenticated visitors, so the frontend
  rendering path (`LegalPage.tsx`) was read too, to check for stored XSS.
- **Explicitly out of scope:** `app/api/public/legal.py`'s route registration
  and rate-limiting were already reviewed under feature 03
  (`PUB-03-public-surface-webhooks.md` / PR #1806, finding PUB-2). This pass
  only touched that file to fix the shared-effective-date bug (DOC-10 below)
  and otherwise treats its access-control posture as already covered there.

## Route inventory

All routes below are mounted under the global `/api/v1` prefix. The
authenticated legal-document router is registered as
`api_router.include_router(legal_documents.router, prefix="/legal-documents", ...)`
(`api/v1/api.py`) — its full paths are `/api/v1/legal-documents[...]`, not
`/legal` (see DOC-17: the original table conflated this with the _separate_,
anonymous `GET /api/public/v1/legal` endpoint, which is out of scope here and
carries no `/v1` segment inside its own prefix by coincidence of naming, not
because the two share a boundary).

| Method | Path                                               | Permission                                                                   | Org-scoped                                        |
| ------ | -------------------------------------------------- | ---------------------------------------------------------------------------- | ------------------------------------------------- |
| GET    | /documents/folders                                 | documents.view                                                               | yes                                               |
| POST   | /documents/folders                                 | documents.manage                                                             | yes (+FK validation, DOC-6)                       |
| PATCH  | /documents/folders/{folder_id}                     | documents.manage                                                             | yes (+FK validation DOC-6, +cycle DOC-16)         |
| DELETE | /documents/folders/{folder_id}                     | documents.manage                                                             | yes                                               |
| GET    | /documents                                         | documents.view                                                               | yes                                               |
| POST   | /documents/upload                                  | documents.manage                                                             | yes (+folder-ACL check)                           |
| GET    | /documents/my-folder                               | documents.view                                                               | yes (self-scoped)                                 |
| GET    | /documents/{document_id}                           | documents.view                                                               | yes (+folder-ACL check)                           |
| GET    | /documents/{document_id}/download                  | documents.view                                                               | yes (+folder-ACL check, +path containment DOC-24) |
| PATCH  | /documents/{document_id}                           | documents.manage                                                             | yes (+FK validation, DOC-6)                       |
| DELETE | /documents/{document_id}                           | documents.manage                                                             | yes                                               |
| GET    | /documents/stats/summary                           | documents.view                                                               | yes (DOC-4: ignores folder ACL)                   |
| POST   | /station-documents/preview                         | any permission the requested `document` accepts (see note)                   | yes                                               |
| POST   | /station-documents/print                           | same                                                                         | yes                                               |
| GET    | /legal-documents                                   | legal.propose / legal.publish / settings.manage                              | yes                                               |
| POST   | /legal-documents/revisions                         | legal.propose / legal.publish / settings.manage                              | yes                                               |
| PUT    | /legal-documents/revisions/{revision_id}           | legal.propose / legal.publish / settings.manage (+own-draft check, see note) | yes                                               |
| DELETE | /legal-documents/revisions/{revision_id}           | legal.propose / legal.publish / settings.manage (+own-draft check)           | yes                                               |
| POST   | /legal-documents/revisions/{revision_id}/publish   | legal.publish / settings.manage                                              | yes (+row lock, DOC-15)                           |
| POST   | /legal-documents/{document_type}/revert-to-default | legal.publish / settings.manage                                              | yes (+row lock, DOC-15)                           |

**Note on `/station-documents/{preview,print}`:** no `require_permission`
dependency — the permission set is a function of the request body's
`document` field (`shift_roster` → `scheduling.view`/`.manage`;
`apparatus_check_sheet` → `equipment_check.view`/`.submit`/`.manage`),
resolved and checked by `_authorize_document` before any work happens. Not a
gap: `required_permissions_for_document` returns `None` for an unregistered
key (404), and the permission check runs before `PrintDocumentService.build`
is ever called.

**Note on `/legal-documents/revisions/{id}` PUT/DELETE:** gated at the router
level by the propose-tier permission, then narrowed by `_assert_may_modify` —
a caller who cannot publish may only touch a revision they themselves created
(separation of duties: a proposal is not supposed to be quietly rewritten by
a colleague under someone else's name).

## Verified good ✅

- **DOC-1/DOC-2/DOC-3/DOC-6 (documents.py) all re-confirmed intact.**
  `delete_document`/`delete_folder` both remove backing files after the
  cascade (`documents_service.py:274-325`, `:485-506`);
  `can_access_document` fails closed on an unresolvable folder (`:199-217`);
  `upload_document` rejects an unresolvable `folder_id` with 404 before the
  access check (`documents.py:219-233`); `create_folder`/`update_folder`/
  `update_document` all validate client-supplied FKs (`parent_id`,
  `owner_user_id`, `folder_id`) via `assert_in_org` before writing
  (`documents_service.py:72-87`, `:247-265`, `:465-476`). `update_folder`
  additionally now rejects a re-parent that would make the folder its own
  ancestor (DOC-16, this pass).
- **Upload hardening intact.** Magic-byte MIME detection against an
  allowlist (not the HTTP header), extension derived from the detected MIME
  (no double-extension attack), UUID on-disk filenames (no path traversal),
  50MB cap, org-segregated directories (`documents.py:236-291`).
- **Folder ACL is not bypassable on direct read.** `get_document` calls
  `can_access_document`, which resolves the containing folder org-scoped and
  applies the same `can_access_folder` rule the listing enforces, and
  answers 404 (not 403) on a restricted document so existence isn't
  confirmed to someone guessing ids (`documents.py:383-404`). Note: this
  proves a _restricted_ document can't be read by id — it does not mean the
  bytes of an _accessible_ one can be; see DOC-18.
- **`GET /documents` (unfiltered listing) cannot leak a restricted folder's
  contents.** `accessible_folder_ids` returns `None` only for leadership;
  otherwise it's the actual set of folders the caller can see, and
  `get_documents` ANDs that into the query
  (`documents_service.py:219-237`, `:368-372`) — a folder-less listing
  cannot surface an owner-only or leadership-only folder's documents. This
  query is also genuinely pagination-safe: `skip`/`limit` reach a SQL
  `OFFSET`/`LIMIT` (`:392-395`). **Correction:** the previous version of this
  file extended that same "pagination-safe" claim to `get_folders`, which is
  wrong — see DOC-9.
- **`station_documents.py`'s pass-down-notes narrowing is real, not
  decorative.** `_may_see_pass_down` (`print_document_service.py:94-117`)
  mirrors the scheduling module's own canonical handoff-access rule (shift
  manager, the named shift officer, or someone actually rostered and
  confirmed) rather than re-deriving a looser one, so a roster printed under
  a flat `scheduling.view` grant cannot become a way around the handoff
  endpoint's own restriction. Covered directly:
  `test_print_documents.py::TestShiftRoster::test_the_pass_down_reaches_the_crew_it_belongs_to`
  and `::test_the_pass_down_is_withheld_from_everyone_else`.
- **The apparatus check sheet inherits `EquipmentCheckService`'s own
  position-narrowing rather than re-querying the table directly.**
  `build_apparatus_check_sheet` (`print_document_service.py:265-297`) goes
  through `EquipmentCheckService.get_template(..., visible_positions=...)`
  when the caller holds neither `equipment_check.view` nor `.manage`, so a
  `.submit`-only member sees the same narrowed set of checklists the
  equipment-check module itself would show them — querying the table
  directly would have quietly handed them the whole department's
  configuration. Covered:
  `test_print_documents.py::TestCheckSheet::test_a_submit_only_member_is_narrowed_to_their_positions`.
  All record builders are org-scoped
  (`Shift.organization_id == organization_id`,
  `ShiftAssignment.organization_id == organization_id`; the equipment-check
  template lookup takes `organization_id` through to its own org filter) —
  covered by `TestServiceBuild::test_a_record_in_another_org_is_not_found`.
- **A department's custom legal text cannot inject markup into the public
  page.** `LegalPage.tsx`'s `CustomText` component renders the published
  body as plain JSX text content (`{paragraph}` inside a `<p>`), never
  `dangerouslySetInnerHTML` — confirmed by reading the component, not just
  its comment. A `legal.publish` holder who submits `<script>` as the body
  gets it rendered literally as text to the public, not executed. This
  matters because this is the one path in the feature where an
  authenticated write reaches an _anonymous_ audience.
- **Legal-revision writes are org-scoped and use `apply_updates`
  correctly.** `get_revision` filters `organization_id` explicitly, with a
  comment citing Pitfall #14b by name — a permission check proves the caller
  holds it _in their org_, not that a path id belongs to that org
  (`legal_service.py:51-69`). `update_draft` uses `apply_updates` with a
  `skip` set protecting `id`/`organization_id`/`document_type`/`status`, so
  an explicit null on `effective_date` clears it while a null against the
  `NOT NULL` `body`/`change_note` raises rather than either silently
  dropping or corrupting the row (`:119-142`) — covered by
  `test_legal_documents.py::test_clearing_the_effective_date_persists` and
  `::test_nulling_a_required_field_is_rejected_not_dropped`.
- **`_write_settings` avoids the JSON-column shallow-copy trap.**
  `copy.deepcopy(organization.settings or {})` before mutating the nested
  `"legal"` key, with a comment citing Pitfall #12 by name — a shallow copy
  here would have let a publish report success while writing nothing
  (`legal_service.py:277-303`). As of this pass it also owns a per-document
  effective-date key rather than one shared key — see DOC-10.
- **The migration backfilling `legal.propose`/`legal.publish` onto existing
  positions is sound.** Guards `positions` table existence before querying
  it (Pitfall #26 — `positions` is a `create_all`-only table on a fresh
  install, materialized after migrations run), and only grants each new
  permission to a position that already held the settings-tier permission it
  mirrors (`settings.view` → `legal.propose`, `settings.manage` →
  `legal.publish`) — not a blanket grant
  (`20260820_0135_06adc68a8b84_add_legal_document_revisions.py:132-150`).
- **`DocumentFolderCreate`/`Update.visibility` are enum-constrained at the
  schema boundary** (`Field(pattern="^(organization|leadership|owner)$")`),
  re-confirmed unchanged from app-review pass 3's finding — no
  free-string-to-ENUM 500 path.

## Findings

Nine of eleven Codex comments were real, contained bugs and are fixed in
this pass. Two (DOC-8, DOC-9) are the unbounded-list class this rotation
consistently flags rather than fixes (FIN-9/ELEC-12/USR-5/MP-10/MS-6). One
(DOC-18) is a genuine, larger gap — no authenticated download path exists at
all — flagged for an owner decision rather than built here. DOC-4 and DOC-5
from the earlier module audit remain open, unchanged. DOC-17 is a doc-only
correction.

### DOC-4 — LOW — `get_documents_summary` ignores the folder ACL — 🚩 still flagged (unchanged)

Re-confirmed unchanged: `get_summary` (`documents_service.py:953-998`) still
aggregates `total_documents`/`total_folders`/`total_size_bytes`/
`documents_this_month` across the whole org, including leadership-only and
owner-only (member personal) folders — counts only, no names or content.
Scoping it to `accessible_folder_ids` is a behavior change to a stats
endpoint some deployments may read as an org-wide total; left as an owner
decision, already in `docs/KNOWN_LIMITATIONS.md`.

### DOC-5 — LOW (design) — Hierarchical folder ACL — ✅ FIXED (2026-09-02)

`can_access_folder` now walks the requested folder and every ancestor. Every
node must admit the caller; missing, cross-organization, and cyclic ancestry
fails closed. System roots are normalized so member owners and callers holding
facility-sensitive grants pass the corresponding roots, while the apparatus
tree remains leadership-only. `required_permissions` continues to take
precedence over the general leadership bypass.

### DOC-6 — see module-audit — ✅ FIXED (pre-existing, re-confirmed)

Client-supplied FK validation on `parent_id`/`owner_user_id`/`folder_id`.
Re-confirmed intact this pass (see Verified good), and now paired with
DOC-16's cycle check on the same `parent_id` field.

### DOC-7 — LOW — `_assert_may_modify` had zero test coverage — ✅ FIXED

`_assert_may_modify` (`legal_documents.py:323-335`) is the only thing
stopping a `legal.propose`-only holder from rewriting or discarding a
colleague's draft under their own name — the separation-of-duties guard
called out in the route inventory's note on `PUT`/`DELETE
/legal-documents/revisions/{id}`. Neither branch (author-may-edit-own,
non-publisher-blocked-from-others, publisher/`settings.manage`-override) was
exercised anywhere in the test suite; a regression here would have shipped
silently. Added 4 direct unit tests exercising the function against a
transient `LegalDocumentRevision`/`SimpleNamespace` user (no DB needed, since
the guard reads only `created_by` and the caller's `positions`/`rank`):
`tests/test_legal_documents.py::TestAssertMayModify`.

### DOC-8 — MED — `LegalDocumentService.list_revisions` is unbounded — ✅ resolved (owner decisions 2026-10-11, 2026-10-12)

**Status (2026-10-12):** both halves are closed by owner decision. Reading was
paged on 2026-10-11 — the overview carries the first ten drafts and the first
ten history entries plus their totals, and
`GET /legal-documents/{document_type}/revisions` serves the rest
(`tests/test_legal_documents_paging.py`). Creation was capped on 2026-10-12 —
`LegalDocumentService.create_draft` refuses a member's eleventh open draft
(status `draft`) per document type with a 400, under a lock on the proposer's
org-scoped `users` row and a locking count (pitfall #27); publishing or
withdrawing one frees the slot (`tests/test_legal_documents_draft_cap.py`,
`tests/test_capacity_locking.py::TestLegalDraftCap`). See the
`KNOWN_LIMITATIONS.md` entry "Documents — Legal Revision History Is Unbounded".
The original finding follows unchanged.

`list_revisions` (`legal_service.py:97-103`) runs `.all()` with no SQL
`LIMIT`/`OFFSET`, and `GET /legal-documents` (`legal_documents.py:65-136`)
returns every draft and every archived revision's full `body` (capped at
100,000 chars each, `MAX_BODY_CHARS`) and `change_note` in one response, for
both document types, on every screen load. Access control is sound — org-
scoped, `legal.propose`/`legal.publish`/`settings.manage`-gated — so this is
a scaling/abuse-resistance gap, not a leak: a department with years of
proposal history, or a `legal.propose` holder repeatedly creating drafts
(the endpoint enforces no per-user or per-org cap on draft creation), pays a
response and query cost that grows without bound. Same class as
FIN-9/ELEC-12/USR-5/MP-10/MS-6 — a response-envelope/frontend-contract
change (this screen currently expects the full `drafts`/`history` arrays
inline per document type, not a paginated sub-resource), so left as an owner
decision rather than guessed at here. Mirrored into `KNOWN_LIMITATIONS.md`.

### DOC-9 — MED — `get_folders` is unbounded and N+1 — 🚩 flagged, not fixed

`get_folders` (`documents_service.py:96-163`) loads every folder at a given
level (root, or one `parent_id`) with no `LIMIT`, then issues one additional
`func.count` query per folder to populate `document_count` — genuinely N+1,
not just unpaginated. Any `documents.manage` holder can create arbitrary
folders (no per-org cap on `create_folder`), so both the row count and the
query count scale with however many folders a department (or a
misbehaving/compromised admin session) has created. The previous version of
this file called this "bounded by organizational structure, not
user-generated content growth" — that was wrong; `documents.manage` is a
sufficiently common grant (department officers generally hold it) that
folder count is user-generated, not structural. Same class as DOC-8 and the
rotation's other unbounded-list findings; a response-envelope change, so
flagged rather than fixed. Mirrored into `KNOWN_LIMITATIONS.md`.

### DOC-10 — MED — Legal documents shared one effective date between two independent documents — ✅ FIXED

`_write_settings` stored a single `settings["legal"]["last_updated"]` used
by _both_ the privacy policy and the terms of service — publishing one
document overwrote the date shown on the other's public page, and
publishing a revision with no `effective_date` of its own silently inherited
whatever date the other document last set. `get_legal_documents`'s overview
and the anonymous `GET /api/public/v1/legal` endpoint both read that same
shared key, so the misdating was visible on both the authenticated
governance screen and the public `/privacy`/`/terms` pages.

Fixed by giving each document type its own settings key
(`privacy_policy_effective_date` / `terms_of_service_effective_date`,
`EFFECTIVE_DATE_KEY` in `legal_service.py`) instead of one shared
`last_updated`. Publishing a revision with no date now clears any stale date
left by a _previous_ revision of the same document type, rather than
leaving it in place misattributed to the new text — the date belongs to the
revision, not to the document type. A shared `effective_date_for(legal,
document_type)` helper reads the per-type key first, falling back to the
legacy shared key so an install that already published under the old shape
keeps showing its date until the document is next republished, rather than
losing it outright the moment this deploys. Both `legal_documents.py`'s
`get_legal_documents` and `app/api/public/legal.py` were updated to use it;
the public endpoint's response now carries
`privacyPolicyLastUpdated`/`termsOfServiceLastUpdated` instead of one
`lastUpdated`, and `LegalPage.tsx` was updated to read the field matching
the page it's rendering. This is a settings-JSON key change, not a schema
migration — no `Organization` column changed shape.

Covered by `tests/test_legal_documents.py::TestWriteSettings` (four new
cases: publishing one document doesn't misdate the other, publishing
without a date clears a stale one, reverting clears only that document's own
key) and `TestEffectiveDateFor` (per-type key wins, legacy fallback, no date
anywhere yields `None`); frontend regression in
`LegalPage.test.tsx::"does not misdate terms with the privacy policy date"`.

### DOC-11 — MED — A malformed folder UUID reached the client as a 500 — ✅ FIXED

`list_folders`'s `parent_id` query param, `list_documents`'s `folder_id`
query param, and `upload_document`'s `folder_id` form field all called
`UUID(value)` directly on a client-supplied string with no error handling.
A malformed value — including the literal `"general"` the upload form sends
as its `folder_id` placeholder when an organization has no folders yet
(`frontend/src/pages/DocumentsPage.tsx:62,162,211`) — raised an unhandled
`ValueError` that FastAPI's default handler turns into a 500, not a 4xx.

Fixed with a shared `_parse_uuid_or_400` helper (`documents.py`) used at all
three call sites; a malformed id is now a clean `400` naming the offending
field. This does not change what happens when an org genuinely has no
folders and the UI's `"general"` placeholder is sent — that still 400s,
since `"general"` is a UI placeholder string, not a real folder id or slug,
and mapping it to "no folder" would be a product decision (does "general"
mean "the org-level General Documents folder" or "no folder selected"?) out
of scope for this fix, which is specifically about the error class, not the
placeholder's semantics.

Covered by `tests/test_documents_access.py::TestParseUuidOr400` (valid UUID
parses, a malformed value is a 400 not a 500, an empty string is also a
clean 400).

### DOC-12 — MED — PATCH endpoints silently dropped explicit nulls — ✅ FIXED

`update_folder` and `update_document` (`documents.py`) dumped their Pydantic
payloads with `model_dump(exclude_none=True)` — the exact update-path
mirror-image of CLAUDE.md Pitfall #1. An explicit `null` sent to clear a
folder's `parent_id`/`owner_user_id` or a document's `folder_id` was dropped
before the service ever saw it: the request returned 200, but the old
foreign key survived untouched, contradicting the prior DOC-6 write-up's
claim that clearing these FKs is supported.

Fixed by switching both endpoints to `model_dump(exclude_unset=True)` and
routing the service methods through `app/utils/model_updates.apply_updates`
(the codebase's established pattern for this — `legal_service.py`'s own
`update_draft` already used it) instead of a bare `setattr` loop. This also
closes a related latent gap: previously, sending an explicit `null` against
a `NOT NULL` column (e.g. a document's `status`) would never have reached
the `setattr` loop either (dropped by `exclude_none`); now it raises a clean
`ValueError` → 400 instead of either silently doing nothing or (had the
dump flag been fixed without also fixing the write loop) a flush-time
`IntegrityError`.

Covered by `tests/test_documents_access.py::TestUpdateFolderPreservesExplicitNulls`
(explicit null clears `parent_id`; omitting the field leaves it alone;
folded in with DOC-16's cycle-rejection test in the same class).

### DOC-13 — LOW — Upload's required `name` field contradicted the UI's advertised-optional field — ✅ FIXED

The upload form's Document Name field is labeled "Optional - defaults to
file name" and the frontend omits the `name` key entirely from the
multipart payload when the field is left blank
(`frontend/src/pages/DocumentsPage.tsx:153-154`). `upload_document` declared
`name: str = Form(...)` — required — so FastAPI 422'd on exactly the normal,
advertised path before any file was saved. The prior "upload hardening
intact" verification checked the MIME/size/path-traversal guards but never
exercised this specific advertised-optional path.

Fixed: `name` is now `Form(None)`, and a new `_resolve_document_name(name,
filename)` helper derives the display name from the uploaded file's
filename (falling back to `"Untitled document"` if neither is present) when
the caller sends a blank or absent name — matching what the UI promises.

Covered by `tests/test_documents_access.py::TestResolveDocumentName` (caller-
supplied name wins; blank/whitespace-only/absent name falls back to the
filename; no name and no filename gets the generic default).

### DOC-14 — MED — The station-print endpoint leaked printer network topology on failure — ✅ FIXED

`POST /station-documents/print` returned `str(PrinterUnreachableError)`
directly on a failed print, and that exception's messages
(`app/utils/printer_transport.py`) embed the printer's configured
hostname/IP and port (e.g. `"Could not connect to the printer at
10.0.0.7:9100."`). Unlike `labels.py`'s printer endpoints — which raise the
same exception type the same way but are gated on
`settings.manage`/`organization.update_settings`, i.e. the same admin who
configured the printer and already knows its address — this endpoint is
reachable by ordinary `scheduling.view`/`equipment_check.submit` holders,
who need not have any printer-configuration access. A failed print
therefore disclosed internal network topology to a caller who may hold no
administrative permission at all.

Fixed: the endpoint now logs the real exception at ERROR level and returns
a generic `502` detail ("The printer could not be reached. Contact whoever
manages the station printer.") instead of the transport's message. Scoped
to this endpoint only — `labels.py`'s admin-gated printer endpoints are
unaffected and out of scope for this feature; their echoing the same detail
back to an already-privileged caller is not the same exposure.

Covered by `tests/test_print_documents.py::TestPrinterErrorRedaction`
(asserts the response is a 502 and that neither the configured host nor
port appear in the detail string).

### DOC-15 — MED — Concurrent publishes of the same legal document type could both succeed — ✅ FIXED

`publish` and `revert_to_default` (`legal_service.py`) are a read-then-write
decision with no lock: both read the currently-published revision for a
`(organization_id, document_type)`, archive it, and mark their own row
`PUBLISHED`. Two concurrent publishes of the same document type could both
read the same prior revision, both archive it, and both end up `PUBLISHED`
— the same shape as CLAUDE.md Pitfall #27. `Organization.settings` is then
last-writer-wins on top of that, so the governance overview could show a
different revision as "published" than the one the public `/privacy`/
`/terms` page was actually serving.

Fixed by locking the organization row (`_get_organization_for_update`, a
`SELECT ... FOR UPDATE`) before archiving and publishing — `Organization` is
the parent row both operations share (there's no separate row per document
type, and it's the only row guaranteed to exist before a first publish).
Locking the parent alone is not sufficient per Pitfall #27's second half:
under this app's default InnoDB REPEATABLE READ, a plain `SELECT` inside
`_archive_published` would still answer from the transaction's original
snapshot, taken before the lock was acquired, and could archive a
revision that a concurrent transaction had already superseded. Made that
read itself a locking `SELECT ... FOR UPDATE` too. `revert_to_default` goes
through the same locked path for consistency, since it has the identical
read-archive-write shape.

Checked by source inspection rather than a live two-connection race — the
same approach `tests/test_capacity_locking.py` uses for this exact class of
bug in this codebase, because a genuine race is expensive to set up
reliably against a shared CI database and a static check catches the same
regression (a lock nobody calls, or a plain read of the very row the lock
protects, is invisible in every test that doesn't race itself). Covered by
`tests/test_legal_documents.py::TestPublishLocking` (four cases: `publish`
and `revert_to_default` both call the locking helper; the helper and
`_archive_published` are both genuinely locking reads).

### DOC-16 — MED — A folder could be re-parented into its own descendant — ✅ FIXED

The existing DOC-6 FK-validation guard on `update_folder`'s `parent_id`
(`assert_in_org`) only checks that the target folder exists in the caller's
organization — it never checks that the target isn't the folder itself or
one of its own descendants. Setting a folder's `parent_id` to itself, a
child, or any deeper descendant committed a cycle: such a folder disappears
from root-based navigation (nothing ever reaches it walking down from a
root) and can break the recursive subtree walk `delete_folder` uses to
collect backing files before a cascade delete.

Fixed with a new `_creates_cycle` helper (`documents_service.py`) that walks
the _candidate parent's_ ancestor chain looking for the folder being moved —
bounded by tree depth, unlike walking the folder's own descendant subtree,
which can be arbitrarily wide. Self-parenting is caught with no query at
all (`folder_id == candidate_parent_id`). A defensive break on a
pre-existing, unrelated cycle (not one this call would create) prevents an
infinite walk rather than trying to repair a cycle that isn't this
operation's to fix. `update_folder` now raises a clean `ValueError` → 400
("A folder cannot be moved into itself or one of its own descendants")
before applying the update.

Covered by `tests/test_documents_access.py::TestCreatesCycle` (self-parent
with no query; a direct child; a deeper descendant; an unrelated folder is
not flagged; a pre-existing unrelated cycle terminates instead of hanging)
and `TestUpdateFolderPreservesExplicitNulls::test_moving_a_folder_under_its_own_descendant_is_rejected`
(integration, against a real database).

### DOC-17 — INFO — Route-inventory table used the wrong prefix for the authenticated legal router — ✅ doc-only correction

The route inventory listed the authenticated legal-document endpoints as
`/legal` and `/legal/revisions`. The router is actually registered as
`api_router.include_router(legal_documents.router, prefix="/legal-documents",
...)` (`api/v1/api.py`) — its real paths are `/api/v1/legal-documents[...]`.
The original table conflated this authenticated, permission-gated surface
with the separate anonymous `GET /api/public/v1/legal` endpoint (already
reviewed under feature 03), which shares no code path with it. No code
change; the table above now shows the corrected paths.

### DOC-18 — P1 — No authorized path exists to retrieve an uploaded document's bytes — ✅ FIXED

`DocumentResponse` deliberately excludes `file_path`, and a repo-wide search
of `endpoints/`, `services/`, and the Documents frontend page turned up no
`/documents/{id}/download` or any other file-serving route — and the
frontend's document cards never requested the bytes either. A member with
`documents.manage` could upload a file and later delete it, but nothing in
the application could ever open or download what was uploaded. The version
of this file before this round characterized `get_document` as "a direct
content read" and described the surface as "sound" against
injection/exposure dimensions; that framing assumed a download path existed
to be sound or unsound. It did not exist, so there was nothing to secure —
this was a missing-feature gap, not an access-control defect in what
existed.

**Fixed in this round** (ported from a competing PR, #1827, that implemented
this independently — see the revision note below): `GET
/documents/{document_id}/download` in `documents.py`, using the exact same
by-id fetch and `can_access_document` folder-ACL check as `GET
/{document_id}`, so a caller who cannot see a document cannot download it
either (a restricted document 404s, matching the existing "don't confirm
existence" behavior). The frontend gained a Download action wherever a
document is listed, plus the "All Documents" and has-file-aware gating
covered under DOC-22/DOC-23 below.

Recorded here rather than reopening `docs/KNOWN_LIMITATIONS.md`'s note,
which is removed as part of this fix.

---

**Round-3 addendum (2026-08-26):** Two competing PRs both fixed DOC-10
through DOC-17 independently. #1827 additionally implemented DOC-18 (this
finding) and had it Codex-reviewed on its own, which found five further
issues plus flagged the two round-2 regressions (DOC-19/DOC-20) again since
#1827's branch had diverged from this one before those landed. This PR
(#1826) was chosen as the survivor — more complete regression coverage, a
green full-suite run recorded at every round — and DOC-18's download
endpoint, ACL check, and frontend affordance were ported onto it here, with
all five new findings fixed before landing (never porting a half-reviewed
feature). #1827 is closed as superseded. Findings below are numbered DOC-22
through DOC-26, continuing this file's own sequence rather than reusing
#1827's (which collided with this file's DOC-19-21 for unrelated issues).

### DOC-22 — P1 — A folderless document was unreachable in the UI once uploaded — ✅ FIXED

DOC-11's fix made the upload form's "Folder" field actually optional at the
API layer (previously the frontend always sent a folder, even a fake
`"general"` placeholder value) — but `DocumentsPage.tsx` only ever fetched
documents while a real folder was selected, so a genuinely folderless
upload became invisible immediately after creation. A member could upload a
document, see the success state, and then never find it again through this
page — worse than the pre-fix state, where at least every document ended up
somewhere folder-shaped.

Fixed by adding an "All Documents" pseudo-folder (`DocumentsPage.tsx`) that
lists every document the caller can see, folderless ones included: selecting
it calls `getDocuments({})` (no `folder_id` filter) rather than
`getDocuments({ folder_id })`. The upload form's folder select also gained
an explicit "No folder" option so choosing no folder is a deliberate action,
not merely leaving a field blank.

### DOC-23 — P2 — The Download action was offered on documents that could never succeed — ✅ FIXED

A generated document (published meeting minutes, a property return) is
stored with `content_html` and no `file_path` at all — by design, it has no
separate file on disk. Rendering a Download button unconditionally on every
row would have shown one on these too, guaranteed to 404 the moment it was
clicked, with no indication beforehand that it would fail.

Fixed by adding `Document.has_file` (`models/document.py`), a `bool(
self.file_path)` property exposed on `DocumentResponse` and
`DocumentRecord`, and gating the frontend's Download button on it. The
download endpoint's own `if not document.file_path: raise HTTPException(404,
...)` stays as defence-in-depth — `has_file` only controls whether the
button renders, never access.

### DOC-24 — P1 (security) — Download's path-containment check was scoped to the shared root, not the caller's own org directory — ✅ FIXED

`upload_document` writes every file under `UPLOAD_DIR/<organization_id>` —
every organization gets its own subdirectory under one shared root. A
containment check that only confirmed the resolved path stayed inside
`UPLOAD_DIR` (the root) would still accept a `file_path` value pointing at
_another org's_ subdirectory: `UPLOAD_DIR/org-b/theirs.pdf` passes a
root-level check just as easily as `UPLOAD_DIR/org-a/mine.pdf` does. Since
`Document.file_path` is plain unvalidated text with no application code
path that would ever legitimately write a cross-org value into it, this is
defence-in-depth rather than an exploitable path today — but a corrupted
row, a future bulk-import script, or a bug elsewhere that ever let
`file_path` be influenced would have served the wrong organization's file
with no additional check catching it. Treated with the rigor this rotation
gives tenant-isolation findings (CLAUDE.md Pitfall #14 shape), since the
consequence — one org's document served to another — is the same shape as
those.

Fixed in `download_document` (`documents.py`): the allowed base is
`os.path.realpath(os.path.join(UPLOAD_DIR, str(current_user.organization_id)))`,
not `os.path.realpath(UPLOAD_DIR)`. A resolved path that doesn't fall inside
the caller's own org subdirectory is rejected with 403, logged as a path
traversal attempt.

Covered by `tests/test_documents_access.py::TestDownloadDocument::test_path_inside_another_orgs_upload_directory_is_rejected`
(a `file_path` pointing at a different, real org's own subdirectory) and
`::test_path_outside_upload_dir_is_rejected` (a `file_path` outside
`UPLOAD_DIR` entirely).

### DOC-25 — P2 — Removing `lastUpdated` from the public legal endpoint broke a documented response field — ✅ FIXED

DOC-10 replaced the public legal endpoint's single shared `lastUpdated`
field with `privacyPolicyLastUpdated` / `termsOfServiceLastUpdated`, which is
the right shape going forward (one shared date across two independent
documents was finding #3 of this file). But `wiki/API-Reference.md` — the
in-repository reference for `GET /api/public/v1/legal` — documents the
response as `{ organizationName, privacyPolicy, termsOfService, lastUpdated
}`. An external v1 client built against that documented shape, whether
reading the field or strictly decoding the response, loses or breaks on a
field the docs say exists.

This is pre-1.0 internal tooling for department deployments rather than a
platform with a versioned external developer ecosystem, and there is no
evidence in the repo of an actual deprecation policy or versioned-contract
promise beyond this one wiki page — but the wiki page is itself evidence
that the shape was documented as a contract, which is enough to fix rather
than merely flag.

Fixed by keeping `lastUpdated` in the response (`api/public/legal.py`),
deprecated, aliased to whichever per-document date is set (privacy
policy preferred) — the same ambiguity the original shared key always had,
not a new one. No migration or frontend change: the org's own `LegalPage.tsx`
already reads the per-type fields and never looks at `lastUpdated`.

### DOC-26 — P3 — No audit log entry for a document download — ✅ FIXED

`SECURITY.md` calls for audit coverage of sensitive data access, and
`document_uploaded` / `document_deleted` events already exist for the other
document lifecycle actions — but the new download endpoint had no
corresponding entry, so there was no record of who retrieved a given
document's contents.

Fixed by adding a `document_downloaded` audit event (`documents.py`,
`log_audit_event`, `severity="info"`, matching `document_uploaded`) on a
successful download, recording the document id, actor, and organization
(the last two resolved by `log_audit_event` from `current_user` the same
way every other call site in this file does) — not the filesystem path,
per the finding's own guidance.

---

**Round-2 addendum (2026-08-25):** A Codex review of commit `dd0e40cd` on
follow-up PR #1826 found three more issues in the fixes above — one real
regression each in DOC-10's fallback and DOC-12's null-handling, plus a test
file the completion-gate command list omitted. All three fixed in this pass.

### DOC-19 — P2 — DOC-10's legacy-date fallback couldn't tell "never migrated" from "explicitly cleared" — ✅ FIXED

`_write_settings`'s publish path popped a document type's per-type date key
whenever a revision published with no `effective_date`, on the reasoning
that a carried-over date would misattribute the new text to an old
revision. That reasoning is right for a previous _per-type_ date, but the
pop was indistinguishable from a key that had never been written at
all — which is exactly the state `effective_date_for`'s legacy-fallback
check was designed to detect. An org still carrying the pre-DOC-10 shared
`last_updated` key that republished a document with the date box left blank
got that stale legacy date resurrected onto the new text, silently
misattributing it.

Fixed by writing the per-type key on every publish, using an explicit
`None` rather than popping it when no date is supplied. `effective_date_for`
now branches on **key presence**, not truthiness: `date_key in legal` means
this document type has been published at least once under the per-type
scheme (whatever the value), so its value is trusted outright, `None`
included; the legacy fallback fires only when the key has never been
written for this document type at all. `revert_to_default`'s full pop of
both keys is untouched — reverting removes the custom body entirely, and
`LegalPage.tsx` never reads the date when there is no custom body to date,
so there's nothing for that path to misattribute.

One edge case worth naming rather than leaving implicit: an org that
publishes privacy under the new scheme with a blank date, then _never
touches terms_, keeps reading `last_updated` for terms indefinitely (by
design — terms hasn't migrated yet) — but if that org's `last_updated` was
itself set by privacy's last pre-migration publish, terms is now showing a
date that described privacy's old text, not its own. This is the
pre-existing DOC-10 finding #3 shape (one shared key covering two
documents), not a new bug from this fix; it self-resolves the moment terms
is republished, same as any other legacy-fallback install.

Covered by `tests/test_legal_documents.py::TestWriteSettings::test_publishing_without_a_date_does_not_resurrect_the_legacy_date`
and `TestEffectiveDateFor::test_explicit_none_per_type_key_does_not_fall_back`,
plus `tests/test_public_legal.py::TestGetLegalText::test_republishing_one_document_stops_its_legacy_fallback`
at the endpoint layer.

### DOC-20 — P1 — Folder PATCH accepted a null `color`/`icon` the response schema can't serialize — ✅ FIXED

DOC-12's fix routed `update_folder` through `apply_updates`, which honors an
explicit `null` as "clear this field" whenever the underlying column is
nullable — correct for `parent_id`/`owner_user_id`, but `DocumentFolder.color`
and `.icon` are also DB-nullable (the columns predate their
`"#3B82F6"`/`"folder"` defaults) while `DocumentFolderResponse` declares both
as plain, non-`Optional` `str`. A client `PATCH`ing `{"color": null}` sailed
through `apply_updates`, committed, and only failed when a response schema
tried to serialize the row — a 500 raised _after_ the null was already
persisted, and the poisoned row then broke every subsequent folder-listing
response that included it too.

Fixed in `update_folder` (`documents_service.py`): an explicit `null` for
`color` or `icon` is rejected with a `ValueError` (→ 400 via the endpoint's
existing `handle_service_errors`) before `apply_updates` ever runs, at the
same layer as the other folder-specific checks (parent cycle, in-org FKs)
already there. Chose rejection over widening the response schema to
`Optional[str]`: neither the folder-icon renderer
(`frontend/src/pages/DocumentsPage.tsx`, `folder.color || <fallback>`) nor
any other frontend call site ever expects or handles a colorless/iconless
folder — every folder is created with a default, and there is no feature
asking to clear one back to "none." Setting a _new_, non-null value is
unaffected.

Covered by `tests/test_documents_access.py::TestUpdateFolderPreservesExplicitNulls::test_clearing_color_or_icon_is_rejected`
(parametrized over both fields) and `::test_setting_color_and_icon_to_a_new_value_still_works`.

### DOC-21 — P1 — `test_public_legal.py` was missing from the completion-gate command and broke silently — ✅ FIXED

DOC-10 changed the public legal endpoint's response shape — one shared
`lastUpdated` field became `privacyPolicyLastUpdated` /
`termsOfServiceLastUpdated` — but `tests/test_public_legal.py` was not in
the pytest invocation this rotation's commits ran
(`test_documents_access.py tests/test_legal_documents.py
tests/test_print_documents.py tests/test_changelog_fixes.py`), so its
fixtures and assertions against the old shape kept passing in CI's eyes
while asserting a key (`lastUpdated`) the endpoint no longer returns —
they'd have failed the moment anyone ran this file, silently.

Fixed by updating every fixture/assertion to the current per-document-type
shape, and folding in the completion gate command below and going forward.
Also added: a per-type-dates case (publishing one document's date and
reading the other's independently), a legacy-fallback case for an org that
never migrated, the DOC-19 republish-clears-fallback regression at the
endpoint layer, and an oversized-effective-date truncation case
(`_MAX_LEGAL_DATE_CHARS`) that had no coverage anywhere.

No test in this file was previously covering the response shape at all
after DOC-10 landed — every assertion against `lastUpdated` was dead code
that happened to still exist as valid Python.

## Schema & migration notes

`20260820_0135_06adc68a8b84_add_legal_document_revisions.py` reviewed in
full — sound (see Verified good). `created_by`/`published_by` are
`ondelete="SET NULL"` and correctly `nullable=True` (Pitfall #2, cited by
name in the migration's own comment). No migration touches these tables
since the last audit; DOC-10's effective-date fix changes only which keys
are written inside the existing `Organization.settings` JSON column, so no
new migration is needed.

## Guard tests

This pass added or extended:

- `tests/test_legal_documents.py::TestAssertMayModify` — DOC-7 (added last
  pass, unchanged this pass).
- `tests/test_legal_documents.py::TestWriteSettings` — 3 new cases for
  DOC-10 (per-document date isolation, stale-date clearing on republish,
  revert clears only that document's key).
- `tests/test_legal_documents.py::TestEffectiveDateFor` — new class, 4
  cases, for DOC-10's read-side helper and legacy fallback.
- `tests/test_legal_documents.py::TestPublishLocking` — new class, 4 cases,
  source-inspection guard for DOC-15.
- `tests/test_documents_access.py::TestParseUuidOr400` — new class, 3 cases,
  for DOC-11.
- `tests/test_documents_access.py::TestResolveDocumentName` — new class, 4
  cases, for DOC-13.
- `tests/test_documents_access.py::TestCreatesCycle` — new class, 5 cases,
  for DOC-16.
- `tests/test_documents_access.py::TestUpdateFolderPreservesExplicitNulls` —
  new class, 3 cases (integration, against a real database), for DOC-12 and
  DOC-16 together.
- `tests/test_print_documents.py::TestPrinterErrorRedaction` — new class, 1
  case, for DOC-14.
- `frontend/src/pages/legal/LegalPage.test.tsx` — 1 new case ("does not
  misdate terms with the privacy policy date") plus updated fixtures for
  DOC-10's response-shape change.

Existing coverage otherwise still pins every invariant checked above:
`tests/test_documents_access.py`, `tests/test_legal_documents.py`,
`tests/test_print_documents.py`, `tests/test_changelog_fixes.py` — 155
backend tests total this pass, all passing.

**Round-2 additions (2026-08-25, Codex on #1826):**

- `tests/test_legal_documents.py::TestWriteSettings::test_publishing_without_a_date_does_not_resurrect_the_legacy_date`
  and `TestEffectiveDateFor::test_explicit_none_per_type_key_does_not_fall_back`
  — DOC-19.
- `tests/test_documents_access.py::TestUpdateFolderPreservesExplicitNulls::test_clearing_color_or_icon_is_rejected`
  (parametrized, both fields) and `::test_setting_color_and_icon_to_a_new_value_still_works`
  — DOC-20.
- `tests/test_public_legal.py` — every fixture/assertion updated off the
  removed `lastUpdated` field; added a per-type-dates case, a
  never-migrated legacy-fallback case, the DOC-19 regression at the
  endpoint layer (`test_republishing_one_document_stops_its_legacy_fallback`),
  and an oversized-effective-date truncation case — DOC-21.

`tests/test_documents_access.py`, `tests/test_legal_documents.py`,
`tests/test_print_documents.py`, `tests/test_changelog_fixes.py`,
`tests/test_public_legal.py` — 171 backend tests total this round, all
passing; full `pytest tests/` — 8156 passed, 22 skipped (pre-existing Docker
skips, daemon unavailable in this environment), 0 failed.

**Round-3 additions (2026-08-26, DOC-18 port + DOC-22 through DOC-26):**

- `tests/test_documents_access.py::TestDownloadDocument` — new class, 6
  cases (integration, against a real database and a real `tmp_path`
  filesystem, matching `upload_document`'s own `UPLOAD_DIR/<org_id>` save
  convention): accessible document downloads, a leadership-restricted
  document 404s rather than 403 (matches `get_document`), a generated
  document with no `file_path` 404s (DOC-23), a missing file on disk 404s,
  a `file_path` outside `UPLOAD_DIR` entirely is rejected 403, and —
  DOC-24's guard test specifically — a `file_path` inside a _different,
  real_ organization's own upload subdirectory is rejected 403.
- `tests/test_public_legal.py::TestGetLegalText` — extended every existing
  case with a `lastUpdated` assertion (DOC-25): present as the deprecated
  back-compat alias when a per-type or legacy date exists, `None` when
  neither does, and continuing to prefer the privacy policy's date when
  both are set.
- `frontend/src/services/documentsService.test.ts` — 2 new cases for
  `downloadDocument` (blob response, error propagation).
- `frontend/src/pages/DocumentsPage.test.tsx` — new file, 3 cases: a
  folderless document is reachable via "All Documents" (DOC-22), the
  Download action is hidden on a `has_file: false` document and shown on a
  real one (DOC-23), and clicking Download calls the service with the
  document id.

`tests/test_documents_access.py`, `tests/test_legal_documents.py`,
`tests/test_print_documents.py`, `tests/test_changelog_fixes.py`,
`tests/test_public_legal.py` — 177 backend tests total this round, all
passing; full `pytest tests/` — 8162 passed, 22 skipped (pre-existing Docker
skips, daemon unavailable in this environment), 0 failed.

## Completion gate

| Check                                                                                                                                                        | Result                                                                                                                                                                                                                                                                                                                                                                                                                    |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `flake8`                                                                                                                                                     | pass (`app/`, `tests/`, `alembic/`)                                                                                                                                                                                                                                                                                                                                                                                       |
| `black --check`                                                                                                                                              | pass                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `isort --check-only`                                                                                                                                         | pass                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `python3 scripts/validate_migrations.py --strict`                                                                                                            | pass (358 migrations, single head)                                                                                                                                                                                                                                                                                                                                                                                        |
| `pytest tests/test_documents_access.py tests/test_legal_documents.py tests/test_print_documents.py tests/test_changelog_fixes.py tests/test_public_legal.py` | 177 passed                                                                                                                                                                                                                                                                                                                                                                                                                |
| `pytest tests/` (full backend suite)                                                                                                                         | 8162 passed, 22 skipped, 0 failed                                                                                                                                                                                                                                                                                                                                                                                         |
| `npx tsc --noEmit` (frontend)                                                                                                                                | pass                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `npx eslint .` (frontend)                                                                                                                                    | pass (0 errors, 1 pre-existing warning in `MyTrainingPage.tsx`, unrelated to this feature and untouched)                                                                                                                                                                                                                                                                                                                  |
| `npx vitest run` (frontend, full suite)                                                                                                                      | 388 test files, 5138 tests, all passed, 0 failed. 27 failures were present in `shiftBoard.test.ts`/`ShiftSeatList.test.tsx` when this round's work began (scheduling module, confirmed failing on this branch _before_ this round's changes via `git stash`) — a date-anchoring bug unrelated to Documents/Legal; fixed by a concurrent commit (`aa0529b5`) merged into this branch before push, not by this round's work |

## Next

Feature 11 (Inventory).
