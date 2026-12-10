# Application Review — Documents (Tier B)

**Prefix:** `DOC2` · **Iteration:** B8 · **Reviewed:** 2026-08-06 (pass 1),
2026-08-06 (pass 2), 2026-08-09 (pass 3), 2026-08-09 (pass 4),
2026-10-14 (pass 5), 2026-11-26 (pass 6), 2026-11-30 (pass 7),
2026-12-05 (pass 8), 2026-12-10 (pass 9)

---

## Pass 9 (2026-12-10) — filed minutes in Documents, queued file cleanup, every endpoint, and pass 8's open list: 2 fixed, 0 flagged

**Backend (read, unchanged):** `api/v1/endpoints/documents.py`,
`services/documents_service.py`, `services/pending_file_deletions.py`,
`models/document.py`, `schemas/documents.py`
**Frontend:** `pages/DocumentsPage.tsx`,
`components/documents/FolderAccessFields.tsx`,
`components/documents/DocumentPreview.tsx`

### Scope

Seven commits touched documents since pass 8. Each was read against the code
it changed:

- **`b218e9bf6` (filed minutes viewable and downloadable).** Correct. A
  generated row now downloads its HTML through the same
  `can_access_document` gate as an upload, so an executive-session copy in
  its restricted folder and a property return in the leadership-only
  Separations folder stay where they were; the test proves a leadership
  folder answers 404. Only approved minutes are ever filed
  (`MinutesPublishingService` refuses any other status), and the published
  copy is meant for document readers (owner decision 2026-11-01). The
  download is `attachment` with `Content-Security-Policy: sandbox`, and
  `/documents` is in `UNCACHEABLE_PREFIXES`, so the blob is never cached.
  Uploads cannot be `text/html` (`DOCUMENT_FILE_RULES`), so the preview opens
  only HTML the app wrote.
- **`44f0db0ac` / `00e901f38` / `a8062d32c` (the preview).** The iframe is
  sandboxed with no `allow-scripts`, `allow-same-origin`, `allow-forms` or
  `allow-top-navigation`, under a `default-src 'none'` policy, so previewed
  HTML can run nothing and reach nothing. `allow-popups-to-escape-sandbox`
  only lets a link open as an ordinary top-level tab; a `target="_blank"`
  link carries implicit `noopener`, and the referrer is the origin only
  (`strict-origin-when-cross-origin`, app-wide). The Close button after the
  iframe keeps the dialog's focus trap whole.
- **`099030003` (total size).** Correct. The SQL expression matches the
  Python property case for case (no path and a non-empty body counts the
  body plus its BOM, otherwise `file_size`), so nothing is counted twice, and
  the aggregate keeps its organization and folder-access filters.
- **`6b2c14883` / `f8535844b` (queued backing-file cleanup).** Safe to run
  twice (pitfall #36): the queue row is enqueued in the delete's own
  transaction, claimed `FOR UPDATE SKIP LOCKED`, and resolved by a `DELETE`
  whose row count says which run did it; deleting a file already gone counts
  as deleted. A retry cannot remove a file a live row still names:
  `pending_file_deletions._process` re-runs `referenced_elsewhere` before
  every delete and keeps a shared file, and keeps every file if that check
  fails. The audit's actor is read before the cleanup can roll back.
- **`f05393259` (long names wrap).** Correct for the upload dialog's file
  name; the list table was left to its table-fit spec, written below.

**Every endpoint.** All 18 routes in `documents.py` carry
`require_permission`: `documents.view` on the reads (folders, list,
`/my-folder`, by id, download, both minutes-attachment routes,
`/stats/summary`), `documents.manage` on every write and on
`/folders/role-options` and `/folders/admin-only`. Every by-id read resolves
through `get_folder_by_id` / `get_document_by_id`, which filter
`organization_id`, then through `can_access_folder` / `can_access_document`
(writes with `require_write`); a move or upload checks the destination too.
The minutes-attachment routes also require the minutes to name the document
as their published copy. No route found unscoped.

**Re-verified, still accurate, still flagged:** DOC2-24 (`FileDecryptionError`
still has no handler), DOC2-25 (`folder.color` is still put into a class
name) and DOC2-28 (no migration creates the `medical-screening` folder).

### Fixed

#### DOC2-35 — LOW — A failed positions load read as a department with no positions — ✅ FIXED

`FolderAccessFields` turned a failed `GET /documents/folders/role-options`
into an empty list, so choosing "Specific positions" showed "No positions
could be loaded." for both a failure and a department that has none, with no
way to try again. A failure now shows `LoadFailedNotice` with Try again, as
DOC2-30 did for permissions; an empty answer reads "This department has no
positions yet.". The stale-position sweep still never runs on a failed load.
Tests: `FolderAccessFields.test.tsx` → "FolderAccessFields positions list"
(both seen red). `FolderManageDialog.test.tsx` → "keeps every entry when the
positions cannot be loaded" asserted the old sentence and now asserts the
alert; its point, that no entry is dropped, is unchanged.

#### DOC2-36 — LOW — The list table was wider than its card on tablets — ✅ FIXED

On the base `rwd-table`, the list view was a table at every width from
768px, and its name and description were `truncate`d, so neither could
narrow. In Chromium it was 241px wider than its card on an 820px iPad and
53px on a 1024px iPad Pro, scrolling sideways, and its phone cards spilled
27px. The name and description now wrap (`wrap-anywhere`, nothing hidden;
the preview button is inline so it wraps with them), the scroll wrapper is
the `rwd-table-container`, and the table takes `rwd-table-narrow`. Measured
after narrowing, its `min-content` is 435px in Chromium against the tier's
512px, about 18% above it. Test: `e2e/table-fit-documents.spec.ts`, 390px
and the six table-fit viewports; three failed on the unfixed page, all pass
with `--repeat-each=3` in Chromium. Not run in WebKit here
(`cdn.playwright.dev` is not reachable from this session); CI's Mobile
Safari job runs it.

### Flagged — owner decisions (`KNOWN_LIMITATIONS.md`)

None new. DOC2-24, DOC2-25 and DOC2-28 stay as flagged.

### Open (LOW, not fixed this pass)

- The preview's `<base target="_blank">` would also send an in-page `#`
  link to a new tab. Generated minutes and property returns carry none.
- The list's name and description keep the `title` DOC2-33 added; with
  nothing truncated it is now redundant, and harmless.

### Completion gate

- Backend: no Python changed. `pytest tests/test_document_delete_files.py
tests/test_documents_access.py tests/test_file_access_hardening.py`
  (`DB_NAME=intranet_test`): 217 passed.
- Frontend:
  - `npm run typecheck`, `npm run typecheck:tests` and
    `eslint src --max-warnings 0`: clean. `prettier --check` on the changed
    files: clean.
  - `vitest` on `pages`, `services`, `styles`, `components/documents`,
    `textOverflowIntegrity` and `rwdTableLabelIntegrity`: 409 files, 5,384
    tests passed. With the fix removed, the two new positions tests failed.
  - Playwright `table-fit-documents.spec.ts`, chromium: 3 of 7 failed on the
    unfixed page; 21 of 21 passed with `--repeat-each=3` after.
  - `npm run build` and `check-initial-bundle.mjs`: clean.

---

## Pass 8 (2026-12-05) — pass 7's open list, and the physicals folder: 8 fixed, 1 flagged

**Backend:** `services/documents_service.py`, `services/document_service.py`,
`services/print_document_service.py`
**Frontend:** `pages/DocumentsPage.tsx`, `services/documentsService.ts`,
`components/documents/`, `modules/medical-screening/pages/PhysicalsInfoPage.tsx`

### Scope

Since pass 7, `70c581875` (photo metadata) and `e91698e42` (the physicals
information page) touched documents. The first is correct here: uploads strip
metadata, and the stored size and type come from the stripped file. The
second added a system folder that existing installations never receive
(DOC2-28). This pass also took up pass 7's open list. Each fix has a test that
was seen red on the unfixed code; the test commits come before their fixes.

### Fixed

#### DOC2-26 — LOW — Two concurrent uploads with no folder could answer 500 — ✅ FIXED

`initialize_system_folders` locks the organization and reads existing slugs
with a locking read, so the second request waits and creates nothing. It then
re-read General, and built its returned folder list, with plain reads, which
answer from the snapshot taken before the lock (pitfall #27). It found no
General and raised, a 500; `publish_minutes` could fail the same way.
`general_root` and `list_folders` take `for_update`, and both re-reads use it.
Tests: `test_documents_general_folder_race.py`, two real committing sessions.

#### DOC2-27 — LOW — Folder-creation logs carried names and titles — ✅ FIXED

The six "Created … folder" logs carried a member's name, an event title, a
facility name or a unit number. They now carry the record's id only, formatted
once (pitfall #33). Tests: `test_documents_folder_creation_logs.py`.

#### DOC2-29 — LOW — Downloads ignored the server's filename — ✅ FIXED

Documents, the published minutes' attachments and the physicals page now save
under the name in `Content-Disposition`, through `fetchFile` and `saveFile`.
Tests: `documentsService.test.ts`, `DocumentsPage.test.tsx`,
`PublishedMinutesAttachments.test.tsx` and `PhysicalsInfoPage.test.tsx`.

#### DOC2-30 — LOW — A failed permissions load read "No permissions match" — ✅ FIXED

It now shows `LoadFailedNotice` with Try again. Test:
`FolderAccessFields.test.tsx`.

#### DOC2-31 — LOW — The upload dialog could be discarded mid-upload — ✅ FIXED

While a file uploads, Cancel and the close button are disabled and Escape does
nothing, as the page's own delete dialog behaves. Test: `DocumentsPage.test.tsx`
→ "cannot be cancelled or closed while the file is uploading".

#### DOC2-32 — LOW — `file_name` was typed as always present — ✅ FIXED

`DocumentRecord.file_name` is `string | null`, as the API sends; the download
falls back to the document name. Test: "offers the document name as the
fallback when the record has no file name".

#### DOC2-33 — LOW — Truncated names had no title — ✅ FIXED

The list's name and description carry their full text as `title`.

#### DOC2-34 — LOW — The check sheet ticked headers and printed no expiry date — ✅ FIXED

`item_rows` set a tickbox on every item. Header and text rows now print
without one, a header emphasised, and an expiry item (or a legacy `date_lot`)
prints its recorded date, or a line to write one. Tests:
`test_print_documents.py` → `TestCheckSheetItemTypes`.

### Flagged — owner decisions (`KNOWN_LIMITATIONS.md`)

- **DOC2-28 — MED —** Existing installations never get the Medical Screening
  system folder `e91698e42` added, so the physicals page lists no forms. The
  fix is a data migration or creating the folder on first use.

### Open (LOW, not fixed this pass)

- The list table is still on the base `rwd-table`, with no container tier or
  table-fit spec (#39).
- `FolderAccessFields` shows "No positions could be loaded." for both a failed
  load and a department with no positions, with no Try again.
- Pass 7's DOC2-24 and DOC2-25 stay as flagged.

### Completion gate

- Backend:
  - `flake8`, `black --check` and `isort --check-only` on the changed files:
    clean.
  - `pytest -k "document or folder or print"`: 1,242 passed, 1 skipped
    (`py_vapid`).
  - Marker routing (#30b): both new files are integration.
- Frontend:
  - `npm run typecheck`, `npm run typecheck:tests` and
    `eslint src --max-warnings 0`: clean.
  - `vitest` on `services`, `pages`, `components/documents`,
    `modules/medical-screening` and `fileDownload`: 402 files, 5,272 tests
    passed. With the fixes removed, 10 new tests failed.
  - `npm run build` and `check-initial-bundle.mjs`: clean.

---

## Pass 7 (2026-11-30) — folder creators, uploads, storage, and pass 6's open list: 8 fixed, 2 flagged

### Scope

Pass 6 named what it did not read. This pass read it:

- the `ensure_*` folder creators;
- upload scanning and `store_upload`;
- remote storage and encryption;
- the print service's equipment-check sheet;
- every item on pass 6's open list, confirmed against the code.

Both reads were delegated, and every finding was re-checked against the code
before it was recorded. Each fix has a test that was red on the unfixed code,
except the log-line change, which is noted.

### Fixed

#### DOC2-21 — MED — "My folder" could be a folder the whole department reads — ✅ FIXED

`ensure_member_folder` found a member's personal folder by its parent (Member
Files) and `owner_user_id` alone. An organization-visible folder carrying the
member's id, which the API can create, was handed back as "My folder". What
the member filed there, possibly medical or personal papers, every
`documents.view` holder could read. Both lookups and the fast path's re-check
now require owner visibility. Test:
`test_documents_access.py` → `test_a_shared_folder_owned_by_the_member_is_not_their_folder`.

#### DOC2-17 — MED — A temporary failure was described as the folder being deleted — ✅ FIXED

Any failed folder load ejected the user to the folder above, saying "It may
have been deleted, or you no longer have access". That included a network
blip or a 503. The user now leaves only on a 403 or 404. Any other failure
stays put and shows the load error. Tests: `DocumentsPage.test.tsx` → "stays
in a folder whose contents failed to load…", with a control for a 404.

#### DOC2-18 — LOW-MED — An upload or delete could show one folder's documents under another's heading — ✅ FIXED

After a change, the handler reloaded the folder and search it captured when it
started. A user who opened another folder meanwhile got the first folder's
documents under the second's heading, and the folder list had the same race.
The handlers now bump a reload counter, and the list effects reload whatever
is current. Test: `DocumentsPage.delete.test.tsx` → "does not put the first
folder's documents under the folder opened meanwhile".

#### DOC2-19 — LOW — Closing the delete dialog mid-delete did not stop it, and its refusal reached the next dialog — ✅ FIXED

Cancel and Escape stayed live while a delete ran. The delete still happened,
and a refusal then landed on the closed dialog and showed under the next
document's name. The dialog is now held open while the delete runs, and
opening it clears any old error. Test: "does not show an earlier refusal when
the delete dialog is opened again".

#### DOC2-20 — LOW — The Move browser showed a load failure as "No folders here." — ✅ FIXED

A manager moving a folder saw no destinations and took it that none existed.
It now says the folders could not be loaded, with Try again. Test:
`FolderManageDialog.test.tsx` → "says the destinations could not be loaded
instead of that there are none".

#### DOC2-22 — LOW — An upload name over 255 characters got a generic error — ✅ FIXED

The name was stored and scanned first, then failed the insert with "Unable to
save document". A name over the column's 255 now gets a 400 that says so
before anything is stored. A filename fallback over 255 is shortened, keeping
its extension. Tests: `TestResolveDocumentName` (two new cases).

#### DOC2-23 — LOW — A folder could be made or moved inside History from Documents — ✅ FIXED

Uploads and document moves refused the History tree, but folder create and
move did not. Both now refuse it with a 409. Tests:
`test_history_documents.py` → `test_no_folder_is_made_inside_history_from_documents`
and `test_no_folder_is_moved_into_history_from_documents`.

#### Log line — LOW — The upload failure log could carry the document's name and description — ✅ FIXED

`logger.error(f"Failed to create document record: {e}")` put a database
error's message into the log, and that message includes the INSERT's
parameters. It now logs the document id and the exception's type (pitfall
#33). This is a log-format change verified by reading; it has no test.

### Flagged — owner decisions (`KNOWN_LIMITATIONS.md`)

- **DOC2-24 —** A file that cannot be decrypted downloads as a bare 500.
- **DOC2-25 —** A folder's colour is used as a CSS class. User folders default
  to a hex value, which paints nothing, and system folders name shades that
  exist only in backend Python.

### Open (LOW, not fixed this pass)

- **Concurrent uploads:** two concurrent uploads with no folder, on an org with
  no General folder, can answer 500. The re-read after initialising is a
  snapshot read (#27); the fix wants a two-session test.
- **Printed check sheet:** header and text rows print as tickboxes, and an
  expiry item prints no date (#29).
- **Download filenames:** the download ignores the server's filename, in
  Documents and in the published minutes' attachments. `utils/fileDownload.ts`
  is the fix.
- **List view:** it needs a container tier and a table-fit spec (#39), and long
  names have no `title`.
- **Permissions list:** it shows a load failure as "No permissions match".
- **Upload dialog:** it can be discarded mid-upload, and the file still lands.
- **Folder-creation logs:** they carry a member's name and an event title
  (#33, second half).
- **Type:** `DocumentRecord.file_name` is typed `string`; the backend sends
  `string | null`.

### Verified good ✅

- **Folder creators:** every `ensure_*` is org-scoped and creates under the
  organization row lock with a locking re-check. System folders cannot be
  moved, renamed or deleted.
- **Scanning:** it fails closed with a 503 and `Retry-After`. The type is
  sniffed and allowlisted, size is capped while reading, and the stored name is
  a uuid confined by real path.
- **Storage:** every write is encrypted, local and remote alike. Remote errors
  become 503s with no credentials in the logs. `Content-Disposition` goes
  through `filename*` with quoting, and range requests are bounded.
- **Frontend:**
  - upload, create, delete and manage are disabled while busy;
  - folders, documents and the summary each show their own error state;
  - `useConfirm` throughout;
  - snake_case types match the backend.

### Completion gate

- Backend:
  - `flake8`, `black --check` and `isort --check-only` on the changed files:
    clean.
  - `scripts/mypy_ratchet.py`: 0 errors, matching the baseline.
  - `check_endpoint_permissions.py --strict`: 0 warnings.
  - `pytest -k "document or history or folder or upload or storage or print or
log_call or org_scoping"`: 2,451 passed, 1 skipped (the optional
    `py_vapid`).
- Frontend:
  - `npm run typecheck` and `npm run typecheck:tests`: clean.
  - `eslint src --max-warnings 0` and `prettier --check`: clean.
  - `vitest` on the documents pages, components and service: 93 passed.
- Docs link check: 0 broken links.

---

## Pass 6 (2026-11-26) — the folder tree's lifecycle, and the Documents screen: 5 fixed, 4 flagged

### Scope, stated plainly

Pass 5 read the update paths. This pass read the module for business logic and
data lifecycle:

- deleting folders and documents, and what happens to their files;
- folder access across moves and deletes;
- republishing minutes into Documents;
- the admin-only folder digest;
- the printed station documents;
- the rendering, navigation, search and delete flows of `DocumentsPage.tsx`, which pass 5 read only for uploads.

Two of the backend findings were reproduced against the real database with two
independently committing sessions before any fix.

**Not read:** the `ensure_*` folder creators, upload scanning and
`store_upload`, remote storage and encryption, the equipment-check builder of
the print service, the frontend tests' harness internals. Nothing was measured
in a browser.

### Frontend

**DOC2-8 — MED — A keystroke could leave the document list loading forever — ✅ FIXED**

- Every keystroke in the search box discarded the request in flight.
- When the trimmed query ended up unchanged (a space, or a letter typed and deleted inside the 300 ms debounce), nothing fetched again, and the discarded request's own cleanup was skipped.
- "Loading documents..." stayed for good, or "Load more" stayed disabled.
- The keystroke no longer touches the request generation; the fetch takes its own.

**DOC2-9 — MED-LOW — A refused delete showed its reason behind the dialog — ✅ FIXED**

- The reason went to the page banner, under the scrim, and the dialog stayed open, so pressing Delete appeared to do nothing.
- This is a real path: a document attached to a facility record is refused to a manager without facility delete rights.
- The reason now appears in the dialog, and the dialog names the document.

**DOC2-10 — MED — The folder list could be left empty with no way back — ✅ FIXED**

- A page of folders whose last folder was deleted or moved kept its offset. The server answers a page past the end with nothing, and the pager hides once the level fits on one page.
- At the root the screen read "No folders yet" with no control to recover, until a reload.
- An empty page now steps back to the last one that has folders.

### Backend

**DOC2-11 — MED — A folder moved in while its new parent was being deleted left its documents open to everyone — ✅ FIXED**

- `_delete_folder_subtree` walked the subtree with plain SELECTs, which answer from the snapshot the request took at its first read, and then locked only what that walk had found.
- A folder moved under the target after that snapshot was missed. The database's `parent_id` cascade deleted it anyway, its documents' `folder_id` went NULL, and their files stayed on disk.
- `can_access_document` treats a folder-less document as readable by every `documents.view` holder, so a document that sat under a restricted folder became open to the department.
- The walk is now a locking read, starting with a lock on the target itself. It sees what has committed, and its locks keep a folder from being moved in after it. The lock order is target folder, then descendants, then documents, matching FAC-34/35.
- Reproduced with two real sessions; `test_documents_folder_delete_snapshot.py` failed before the fix. The FAC-34/35 lock-order tests still pass.

**DOC2-12 — LOW-MED — Sending the admin-only folder digest undid settings saved meanwhile — ✅ FIXED**

- The scheduled task loads every organization at start, and its session keeps them past each commit.
- `_record_digest` deep-copied that copy of `settings` (right for pitfall #12) and wrote the whole column back after the emails. A change an administrator saved in between, such as enabled modules, was reverted.
- The stamp now re-reads the row under a lock first.
- Reproduced with two real sessions: the probe showed the admin's change reverted. The regression test drives the new signature.
- The same shape remains in three other digests, recorded as open below.

### Flagged for the owner (in `docs/KNOWN_LIMITATIONS.md`)

- **DOC2-13 (MED) — A document with no folder is readable by every member.**
  - `can_access_document` and the list predicate admit a NULL `folder_id`.
  - The code says such rows should not exist, but `ON DELETE SET NULL` on `Document.folder_id` still produces them.
  - DOC2-11 closes the race that produced them; the access rule is the decision. Options: fail closed, or treat them as General Documents.
- **DOC2-14 (LOW) — Minutes reopened and then deleted leave their library copy behind.**
  - The copy stays readable in Meeting Minutes, marked "under correction" for good, with its attachments route returning 404.
  - Options: refuse to delete minutes that were ever approved or published, or remove or mark the copy with them.
- **DOC2-15 (LOW) — The upload dialog offers only some folders.**
  - It offers the default folder, the current folder and the current page of its subfolders, with the default listed twice at the root.
  - It also offers History folders and read-only folders the server then refuses.
  - What the picker should offer is a product choice.
- **DOC2-16 (LOW) — An owner-only folder's access can never be changed, even by a full administrator.**
  - A deleted owner leaves a folder only full administrators can open, permanently.

### Open (not flagged)

- **LOW-MED — Two simultaneous publishes of the same minutes file two library copies.** `publish_minutes` reads `published_document_id` without locking the minutes row. The orphan copy keeps the superseded text. The fix (lock the minutes row at the top) needs its lock order checked against the copy-delete path's NOWAIT locks, with a two-session test.
- **LOW — The printed shift roster counts pending assignments and ignores the apparatus minimum,** so its crew line disagrees with the scheduling screen (pitfall #29).
- **LOW — Deleting a document or folder removes its file after the commit, best-effort.** A crash or unreachable store leaves an untracked file. Nothing queues it in `pending_file_deletions`.
- **LOW — Three other digests write a stale copy of organization settings back:** `security_weekly_report`, `google_workspace_attention_digest` and `minutes_reminder_service` (the DOC2-12 shape).
- **LOW — Other backend items:**
  - `create_folder` and `update_folder` can put a folder under the History root.
  - An upload name has no length limit, so a name over 255 characters gets a generic 400.
  - The upload failure log line formats the exception into an f-string.
- **LOW — Frontend:**
  - An upload, delete or create that finishes after the user has opened another folder can show the first folder's contents under the second.
  - The list-view table needs a container tier and a table-fit spec (pitfall #39); long names have no `title`.
  - The download ignores the server's filename.
  - A temporary failure is described as the folder being deleted.
  - Manage folder discards edits without asking, and its Move browser shows only the first 100 folders.
  - A delete resets "Load more".

### Mechanical checks

- **Route gating:** 19 routes.
  - `documents.py` (17): 8 `documents.view` and 9 `documents.manage`.
  - `station_documents.py` (2): each checks the document's own permissions in the handler.
- **Search:** `LIKE` passes `escape=`.
- **Response casing:** no `alias_generator` in `schemas/documents.py`, so snake_case, matching the frontend types.

### Completion gate (pass 6)

| Check                                         | Result                                                     |
| --------------------------------------------- | ---------------------------------------------------------- |
| documents, folder and facility-document tests | ✅ **819 passed**, 1 skipped (optional `pywebpush`)        |
| new tests                                     | ✅ 2 backend (two real sessions), 4 frontend; failed first |
| `flake8` / `black` / `isort` (changed files)  | ✅ clean                                                   |
| mypy ratchet                                  | ✅ 0 errors, matching the baseline                         |
| documents frontend tests                      | ✅ 49 passed (5 files)                                     |
| `npm run typecheck` / `npm run lint`          | ✅ 0 errors / 0 warnings                                   |

---

## Pass 5 (2026-10-14) — the update paths hold; two unused API surfaces removed, the guard now pinned by a test

Lens for this pass: the update-payload discipline the B4–B7 passes applied
(`exclude_unset`, `apply_updates`, an explicit `null` on a NOT NULL column),
driven through the **real handlers**, plus an AST dead-code scan that this time
includes `tests/` as a reference source. This module had been through four
passes and two security reviews; the honest result is that its write paths were
already right, and the value added is evidence and a regression test rather than
a fix.

### Update paths — verified, not assumed

`PATCH /documents/{id}` and `PATCH /documents/folders/{id}` dump with
`exclude_unset` (the only `exclude_none` hit in `endpoints/documents.py` is a
comment saying why not). Both services apply the dict with `apply_updates`, and
both handlers wrap the service call in `handle_service_errors`, so a ValueError
is a 400. A null for each NOT NULL field the schemas can name (`name` and
`visibility` on folders; `name` and `status` on documents) and for the two
nullable-but-response-required folder fields (`color`, `icon` — refused by hand,
DOC-20) came back 4xx, never 500; a null for the genuinely nullable `description`
and `tags` cleared (200). Nothing to fix.

New `backend/tests/test_documents_update_null_columns_integration.py` (10
tests, `integration`) pins that, with the NOT NULL half derived from the schemas
and models. It has no red-before-fix run — there was nothing to fix — so it was
**mutation-checked** instead: removing the `handle_service_errors` wrapper from
`update_document` makes exactly `document-name` and `document-status` fail
(500), and restoring it brings back 10/10. Marker routing confirmed: 0 of 10
under the unit job's expression.

### DOC2-3 — INFO — `DocumentCreate` (backend schema) had no reference anywhere — ✅ REMOVED

An AST scan of 92 definitions across the two document services, the three
endpoint files and the schema module, resolving `Attribute` / `Name` / string /
import references under `app/`, `scripts/` and — after the B7 lesson — `tests/`,
found exactly one name with no reference at all: `schemas/documents.py::
DocumentCreate`. Upload takes `Form` fields, not a body model. The frontend has an
unrelated `FacilityDocumentCreate`; no doc names this class. Removed.

### DOC2-4 — INFO — three unused frontend client methods — ✅ REMOVED

`documentsService.getDocument`, `.updateDocument` and `.getMyFolder` have no
caller outside their own tests (checked by name across all non-test `.ts` /
`.tsx`, not just by the `documentsService.` prefix — `getFolderRoleOptions` looks
unused by prefix and is not). The endpoints behind them are live and stay
(`GET /my-folder` is the documented way to find a personal folder in
`TROUBLESHOOTING.md`); only the typed wrappers and their tests are gone.
`updateDocument` was also a small trap if someone wired it later: its payload type
declared `description: string` and `tags: string`, so it could not express "clear
this", which is the wrong shape for an update call.

### Verified good ✅ (this pass)

- Folder dialog (`FolderManageDialog`) sends every field it owns on save, with
  `blankToNull` for the description and explicit `parent_id: null` to move to the
  top level; upload omits blank optional fields (the create path), and the backend
  falls back to the filename and to General Documents.
- Download: ACL check (`can_access_document`) before any file work, then the
  resolved path confined to _this organization's_ documents area, then an audit
  event. A document with `content_html` and no `file_path` is a distinct 404.
- All 13 routes in `endpoints/documents.py` carry `documents.view` or
  `documents.manage`; no route added or removed since pass 4.
- The three document-named endpoint files: `legal_documents.py` gates every route
  on the legal/settings permissions; `station_documents.py` takes bare
  authentication in its signature but authorizes per document type in the handler
  (`_authorize_document`), so it is not an open route.
- Related suites: 649 backend tests (document, folder, org-scoping ratchet, CSV
  and LIKE sweeps) pass.

### Observation, not a finding

`frontend/src/services/documentsService.ts` also declares the Meetings types
(`MeetingRecord`, `MeetingAttendee`, `MeetingActionItem`, `MeetingsSummary`),
which `meetingsServices.ts` and `services/api.ts` import from there. They are used,
so nothing was moved; they are simply in the wrong file.

### Not read (scope, stated plainly)

`DocumentsPage.tsx` (1,297 lines) was read only for its upload and payload paths,
not its rendering; the file-storage and upload-validation internals, the folder
ACL engine (`can_access_folder`, `_settle_access_fields`) and the print-document
service behind `station_documents.py` were not re-read — the ACL is covered by
passes 1–4 and the existing 649-test run above, and a clean result here says
nothing new about them. There is no module reference doc for Documents to check
the code against.

### Completion gate (pass 5)

| Check                                                                      | Result                                                                                                                   |
| -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `flake8 app/ tests/`                                                       | ✅ exit 0, no output                                                                                                     |
| `black --check app/ tests/`                                                | ✅ 1698 files unchanged                                                                                                  |
| `isort --check-only` (changed files)                                       | ✅ clean                                                                                                                 |
| `npm run typecheck`                                                        | ✅ exit 0                                                                                                                |
| `eslint` (2 changed frontend files)                                        | ✅ no output                                                                                                             |
| new backend file, mutation-checked                                         | ✅ 10 pass; **2 fail with the `update_document` wrapper removed** (`document-name`, `document-status`); 10 pass restored |
| marker routing                                                             | ✅ `-m "not integration and not slow and not docker"` selects 0 of 10                                                    |
| backend tests (document, folder, org-scoping ratchet, CSV and LIKE sweeps) | ✅ **649 passed, 1 skipped** (optional `pywebpush`)                                                                      |
| frontend (`documentsService`, `components/documents`, `DocumentsPage`)     | ✅ 4 files, **62 passed**                                                                                                |

---

## Pass 4 (2026-08-09) — invariants re-verified; no code change

Pass 3 verified the module clean and cleared the latent-500 over-flag (the
`visibility` fields carry `Field(pattern=...)`). Pass 4 re-verified:

- **DOC-6 FK guards intact** — `assert_in_org` present at 6 sites
  (`create_folder`/`update_folder` `parent_id` + `owner_user_id`;
  `update_document` `folder_id`).
- **DOC2-1 name enrichment intact**; **E712-free** in both `documents_service.py`
  and the sibling `document_service.py`.

Open items at review time: **DOC-4**/**DOC-5** (owner product
decisions in `KNOWN_LIMITATIONS.md` — the sensitive case, member personal folders,
stays `OWNER`-visibility regardless), and the `get_folders` → `can_access_folder`
consolidation (a drift-risk cleanup on the ACL path — left flagged rather than
refactored in a rotation tick, since consolidating access-control logic without a
DB to exercise both branches is exactly the kind of change that wants its own
verified pass).

**Completion gate (pass 4):** no code changed; `flake8` 0 · `black --check` clean ·
`tsc --noEmit` n/a · document tests **39 passed** (DB-free).

---

## Pass 3 (2026-08-09) — verified clean; latent-500 lens over-flag cleared; 1 E712

Re-verified the landed fixes hold: DOC-6 `assert_in_org` guards intact
(`create_folder`/`update_folder` `parent_id` + `owner_user_id`; `update_document`
`folder_id`); DOC2-1 `attach_document_names` present and wired; DOC-2/DOC-3 access

- upload guards in place. `documents_service.py` (the real service — the endpoint
  imports `DocumentsService`) is E712-free.

### Latent-500 lens (the B1 finding) — over-flagged, then cleared

The automated lens flagged `DocumentFolderCreate.visibility` /
`DocumentFolderUpdate.visibility` as free-`str` fields mapping to the strict
`visibility` ENUM — but careful reading cleared both: each carries a
`Field(pattern="^(organization|leadership|owner)$")`, so Pydantic already rejects an
out-of-set value with 422 at the boundary. Combined with DOC-6's
`DocumentUpdate.status: Optional[DocumentStatus]`, **every** enum-mapped request
field in this module is validated — no free-string→ENUM 500 path. (A good example of
the lens producing a false positive that a read, not a "fix," resolves — no change
made.)

### DOC2-2 — NIT — 1 `is_system == True  # noqa: E712` in `document_service.py` swept — ✅ FIXED

The sibling `document_service.py` (the minutes-publish/rendering service, MM2-1's
home) carried a single boolean-column E712; converted to `.is_(True)`.

### Doc correction — pass 2's "dead fields" future note is stale

Pass 1/2's future-dev item "remove or populate `uploader_name`/`folder_name` dead
response fields" is **already resolved**: DOC2-1 (pass 2) populates both via
`attach_document_names`. Removed from the open list below.

### DOC-4 / DOC-5 — historical finding (both fixed 2026-09-02)

At the time of this pass, DOC-4 (summary aggregates counts across all
folders incl. restricted — count-only, no content) and DOC-5 (per-folder
ACL isn't hierarchical, so `ORGANIZATION`-visible apparatus/facility child
folders under a `LEADERSHIP` root are directly readable) remained owner
decisions in `KNOWN_LIMITATIONS.md`. Member personal folders stayed
`OWNER`-visibility, so the sensitive case was closed regardless. **Both are
now fixed** (PR #2160 for DOC-5, PR #2171 for DOC-4, re-verified by
security review DOC-10 pass 3).

### Future development (updated)

1. **DOC-5 hierarchical-ACL decision (resolved 2026-09-02)** — the one potential access gap, depending on
   intent.
2. **DOC-4 summary scoping (resolved 2026-09-02)** — `get_summary` now
   scopes every aggregate to the caller's `accessible_folder_ids`.
3. **`get_folders` should call `can_access_folder`** rather than re-inlining
   it (drift risk) — **resolved 2026-09-02** alongside DOC-5; it now
   delegates to `can_access_folder` for every folder.

**Completion gate (pass 3):** `flake8` 0 · `black --check` clean · `tsc --noEmit` 0
(no frontend change) · eslint unaffected · document tests **39 passed** (all DB-free).

---

## Pass 2 (2026-08-06)

Re-verified pass 1 (DOC-1/2/3 and the DOC-6 write-path FK/enum fixes intact).
Pass 1 recorded `uploader_name`/`folder_name` on `DocumentResponse` as "never
populated — always null" and framed the fix as _remove or populate_. The B1
(MS2-4) lesson resolves that ambiguity: the frontend **renders** the field, so
it's a live silently-dead feature, and the fix is to **populate**, not remove.

### DOC2-1 — LOW→MED (live UI defect) — Uploader/folder names never populated — ✅ FIXED

**What:** `DocumentResponse` declares `uploader_name` and `folder_name`, but
`get_documents` / `get_document_by_id` return the raw `Document` ORM row, which
has neither attribute — so both always serialized as `null`. `DocumentsPage.tsx:423`
renders `doc.uploader_name ? "Uploaded by " + doc.uploader_name : ''`, so the
**uploader attribution never appeared** on any document in the list. Unlike MS2-4
(which showed a hard "Unknown"), this degrades to blank — the feature is simply
invisible, which is why it survived to a second pass: nothing looked broken, the
line just silently never rendered.

**Fix:** a new `attach_document_names` helper (the MS2-4 pattern) batch-resolves
the uploader (`uploaded_by` → `User`) and folder (`folder_id` → `DocumentFolder`)
names — one org-scoped query each, no N+1 — and sets them as instance attributes
Pydantic reads via `from_attributes`. Wired into all four document response paths
(list, get-by-id, upload, update). Org-scoping is load-bearing and tested: a
missing/out-of-org id yields `None`, so a name never crosses an org boundary. This
generalizes the MS2-4 repair (B1 medical-screening) to the documents module.
3 tests added (`TestAttachDocumentNames`).

### DOC-4 / DOC-5 — historical finding (both fixed 2026-09-02)

At the time of this pass, DOC-4 (summary ignores the folder ACL —
count-only, no content) and DOC-5 (per-folder ACL isn't hierarchical, so
apparatus/facility child folders under a `LEADERSHIP` root are directly
readable) both remained owner decisions, unchanged from pass 1 and already
in `KNOWN_LIMITATIONS.md`. Member **personal** folders were already
`OWNER`-visibility, so the sensitive case was closed regardless of either
decision. **Both subsequently resolved 2026-09-02** — DOC-5 by hierarchical
authorization (PR #2160), DOC-4 by scoping the summary aggregate to the
caller's accessible folders (PR #2171).

---

## Pass 1 (2026-08-06)

**Prefix:** `DOC2` · **Iteration:** B8 · **Reviewed:** 2026-08-06

**Backend:** `endpoints/documents.py` (11), `services/documents_service.py`,
`schemas/documents.py`, `models/document.py`
**Prior audit:** `docs/module-audit/documents.md` — DOC-1/2/3 fixed; DOC-4
(summary ignores ACL), DOC-5 (ACL not hierarchical), DOC-6 (write-path FK/enum
gaps) left open.

---

## Scope

Tier B: the three open findings. The security pass had already hardened upload
(magic-byte MIME, UUID paths, no traversal), confirmed tenant isolation, and
established the folder ACL is not bypassable on direct read — re-verified, not
re-derived.

## Findings

### DOC-6 — LOW — Write-path FK / enum validation gaps (XC-1 + enum) — ✅ FIXED

Closed all three parts:

- **`update_document` folder_id** — a document could be reassigned to any folder
  id (foreign or nonexistent) via bare `setattr`. Now validated in-org with
  `assert_in_org` (`allow_none` — clearing the folder moves the doc to org
  level).
- **`create_folder` / `update_folder` `parent_id` + `owner_user_id`** — both
  stored client-supplied FKs with no in-org check. Both now validated
  (`allow_none`).
- **`DocumentUpdate.status`** — was a free `Optional[str]` set via `setattr`, so
  any string could become a document's status. Constrained to
  `Optional[DocumentStatus]` at the **schema** layer, so Pydantic rejects an
  invalid value with 422 at the boundary — the right layer for enum validation.

All three are leadership-gated (`documents.manage`), so this is data-integrity
hardening, not a privilege fix. Two endpoints (`update_document`,
`update_folder`) called the service directly with no error wrapper, so the new
`ValueError`s would have 500'd — wrapped both in the module's
`handle_service_errors` (`ValueError → 400`), matching `create_folder`.

### DOC-4 — LOW — `get_documents_summary` ignores the folder ACL — ✅ FIXED (2026-09-02, was 🚩 FLAGGED at this pass)

`get_summary` still aggregates counts/size across the **whole org**, including
leadership-only and member-personal folders, so a plain `documents.view` user
sees aggregate volume/existence of restricted content (counts only — no names,
no content). Scoping it to `accessible_folder_ids` is a behavior change to a
stats endpoint that some deployments may rely on as an org-wide total; left for
a deliberate decision. **Not a disclosure of content**, only of aggregate
counts.

### DOC-5 — LOW — Hierarchical folder ACL — ✅ FIXED (2026-09-02)

`can_access_folder` now walks the requested folder and every ancestor, requiring
each folder to admit the caller and failing closed for missing, foreign, or
cyclic ancestry. System-root ACLs are normalized so member owners and
facility-sensitive permission holders pass their roots, while apparatus remains
leadership-only. The apparatus docstring no longer claims an unimplemented role
restriction.

## Verified good ✅ (re-confirmed)

- DOC-1 (delete orphaned files — both `delete_document` and the `delete_folder`
  subtree walk), DOC-2 (`can_access_document` fails closed on a missing folder),
  DOC-3 (`upload_document` rejects an unresolvable `folder_id`) all remain fixed.
- Upload hardening intact; folder ACL not bypassable on direct read; no
  `file_path` leak in this module's `DocumentResponse`.

## Duplication

`get_folders` still duplicates `can_access_folder`'s logic inline rather than
calling it (noted in the prior audit as a drift risk). Not changed — refactoring
it is orthogonal to the XC-1 work and risks the listing behavior; recorded as
future development.

## Dead code

`uploader_name` / `folder_name` on `DocumentResponse` are never populated (no
enrichment join) — always null. The prior audit flagged them as dead fields;
still true. Left as-is (removing response fields is a frontend-contract change);
recorded for a future frontend-shared iteration.

## Documentation

`docs/module-audit/documents.md`: DOC-6 resolved; DOC-5 and DOC-4 were both
subsequently resolved on 2026-09-02 (previously this line said DOC-4
remained open — corrected by security review DOC-10 pass 3).
DOC-5's doc-vs-code mismatch (apparatus docstring claims a restriction that
isn't coded) is the one active documentation inaccuracy — its resolution depends
on the DOC-5 product decision (fix the code or fix the docstring).

## Future development

1. **DOC-5 hierarchical-ACL decision (resolved 2026-09-02)** — the one item here that could be a real
   access gap depending on intent. Decide whether apparatus/facility child
   folders should inherit their parent's `LEADERSHIP` restriction.
2. **DOC-4 summary scoping (resolved 2026-09-02)** — `get_summary` now
   scopes every aggregate to the caller's accessible folders.
3. **`get_folders` should call `can_access_folder`** rather than re-inlining
   it (drift risk) — **resolved 2026-09-02** alongside DOC-5.
4. **Remove or populate `uploader_name`/`folder_name`** dead response fields
   — **resolved** (DOC2-1, pass 2, 2026-08-06): `attach_document_names`
   populates both.

## Completion gate

| Check                | Result                                                                                                                                 |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `tsc --noEmit`       | ✅ 0 errors (no frontend change)                                                                                                       |
| `flake8 app/ tests/` | ✅ 0 violations                                                                                                                        |
| `black --check`      | ✅ 503 files unchanged                                                                                                                 |
| `eslint`             | ✅ clean                                                                                                                               |
| backend tests        | ✅ **2517 passed, 0 failed**; 33 document tests pass with the schema/service changes. 648 errors, all `db_session` fixture (no MySQL). |

</content>
