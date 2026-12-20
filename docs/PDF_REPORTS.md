# Generated PDFs and Reports

How The Logbook produces PDFs, the rules a new one must follow, and what is
still open. Written 2026-11-09, after a review of every server-rendered PDF
against current guidance on accessible (PDF/UA), archival (PDF/A) and
PHI-bearing documents.

## What produces a PDF

Everything is rendered on the server with **ReportLab** (`reportlab==5.1.2`),
with **pypdf** for appending attachments to minutes. Nothing converts HTML to
PDF, and the frontend has no PDF library: every PDF and report CSV is
downloaded from the server.

| Document                                        | Renderer                                                   | Layout                            |
| ----------------------------------------------- | ---------------------------------------------------------- | --------------------------------- |
| Ballot, certified results, pre-meeting package  | `app/utils/election_*_pdf.py`, `certified_*`               | `app/utils/election_pdf_style.py` |
| Member performance evaluation                   | `app/utils/evaluation_pdf.py`                              | `election_pdf_style.py`           |
| Meeting minutes (+ embedded attachments)        | `app/utils/minutes_pdf.py`                                 | its own                           |
| Training compliance, individual, member bundle  | `ReportExportService` in `training_enhancement_service.py` | **`app/utils/pdf_report_kit.py`** |
| Equipment-check compliance, failures, one check | `app/services/equipment_check_pdf.py`                      | **`pdf_report_kit.py`**           |
| Inventory impact plan                           | `app/utils/impact_plan_pdf.py`                             | its own                           |
| Labels, member ID cards                         | `label_renderer.py`, `id_card_renderer.py`                 | canvas, fixed stock sizes         |
| Reports page: all 13 reports, PDF/CSV/Excel     | `app/services/report_export.py` via `POST /reports/export` | **`pdf_report_kit.py`**           |

## Rules for a PDF

These come from the review's findings. The first three are the ones that
broke production documents.

1. **A `Paragraph` parses markup; a bare table cell does not.** User text going
   into a `Paragraph` must be escaped, or a `<` crashes the build and an
   `<img src>` reaches the file system. Text going into a _bare string_ cell
   must **not** be escaped, or "O'Brien" prints as `O&#x27;Brien` — which is
   what the evaluation PDF did to finalized records until 2026-11-09. On the
   report kit, `cell()` and `num()` settle this: always an escaped
   `Paragraph`, and the kit's tables take nothing else.
2. **Never cut text to fit.** A column too narrow for a note or a course name
   wraps. The equipment reports cut notes at 40 or 60 characters, and the
   training reports cut course names at 25 characters and requirement names
   at 10.
3. **Never drop a column that does not fit.** A matrix wider than the page is
   printed in column bands (`column_bands()`), each repeating the identifying
   columns. Until 2026-11-09 the training compliance report silently left off
   every requirement past the right margin.
4. **Audit every export of member data.** `log_audit_event` with the report
   type, format, parameters and subject id, never the content, written after
   the file is generated so a rejected request records nothing. Caching is
   already handled: `SecurityHeadersMiddleware` sends `Cache-Control: no-store`
   on every `/api/` response.
5. **Times are the department's.** Format `generated_at` and every row date in
   the organization's time zone, with the zone named. The server clock is UTC.
6. **Render off the event loop.** Layout is CPU-bound. Load the data with the
   session, reduce it to plain values, then `asyncio.to_thread` the render. An
   ORM object must not lazy-load inside the thread.
7. **Name the file with `Content-Disposition: attachment`.** Quote static
   names, and RFC 5987-encode (`filename*=utf-8''…`) any name built from
   record text, as the minutes endpoint does.
8. **Keep ink inside the print-safe area.** See "Printing" below; a test
   enforces it for every document.
9. **A section that runs onto another page names itself there.** On the
   documents styled by `election_pdf_style.py`, `section()` prints the
   section's heading marked "(continued)" at the top of each later page it
   reaches. These pages are handed round loose, and a page that begins
   part-way through a table does not otherwise say which table. The
   evaluation record, the certified results and the pre-meeting package all
   do this _(2026-12-18)_. A list set out under a section's band but not
   handed to `section()`, as the pre-meeting package's voter lists and ballot
   preview are, goes through `under_heading()` for the same result.

## Printing

Departments print on whatever laser, copier or inkjet the station has,
usually from a browser or Acrobat print dialog, and file the result in
binders. `app/utils/print_geometry.py` holds the numbers. They were set on
2026-11-09 (owner decisions: three-hole-punch margin on every document, US
Letter only, no duplex hint).

| Edge                              | Ink may start          | Why                                                                                           |
| --------------------------------- | ---------------------- | --------------------------------------------------------------------------------------------- |
| Left (binding) of a portrait page | 0.75" (`BINDING_EDGE`) | three-hole-punch holes reach about 0.65" in from the edge                                     |
| Top of a landscape page           | 0.75"                  | a landscape page goes into a portrait binder with its top at the rings                        |
| Every other edge                  | 0.5" (`SAFE_EDGE`)     | lasers leave about 0.17–0.2" unprinted, many inkjets 0.25" or more, and A4 crops 0.12" a side |

- **Margins are measured to the ink, not to the frame.** A platypus frame
  adds 6pt of padding inside the document margin, so a margin is set 6pt
  short of the edge it protects. Anything drawn straight onto the canvas —
  every page footer — is placed against the edge itself.
- **Footers sit just above the safe edge.** The lowest baseline is
  `SAFE_EDGE` plus a few points, so descenders clear it, and the bottom
  margin leaves room for the footer's lines above it. Until 2026-11-09 the
  report kit's footer printed about 0.25" from the bottom and the election
  documents' about 0.3", inside many printers' unprintable band.
- **A footer line is clipped by measured width, never by character count.**
  The minutes footer cut its notice at 160 characters, which at 7pt is about
  8" and runs off the page.
- **A table is never wider than its frame.** The impact plan's member table
  was 7.5" wide with every column shown, in a 7.33" frame. Its columns now
  shrink together to fit.
- **Every page after the first carries a running header** (owner decision,
  2026-11-16): a 0.3" band with the department logo and name, what the
  document is and which one (the election, the meeting, the member, the
  period), over a hairline rule. Page 1 keeps its full letterhead. A page
  separated from the rest still says whose it is. Every document generator
  builds on `pdf_running_header.HeadedDocTemplate`, a drop-in for
  `SimpleDocTemplate` that shortens the frame of pages 2 onward by
  `HEADER_BAND` and draws the band in the space freed, inside the document's
  own top margin. Label sheets and ID cards are stock-sized and have none.
  `tests/test_pdf_running_header.py` checks every document for it.
- **Minutes and the impact plan carry the logo on page 1** (2026-11-16). They
  had the department name only; `beside_logo()` in `election_pdf_style.py`
  sets the logo beside their existing heading.
- **Every document says whose it is, which copy it is, and how to handle it**
  (owner decisions, 2026-11-21):
  - **Identity line.** Page 1 sets the department's address, phone and FDID
    under its name (`department_identity` in `election_pdf_style.py`, from the
    organization record). Blank fields are skipped.
  - **Report number.** `RPT-YYYYMMDD-XXXX` (`app/utils/report_number.py`):
    the department's local date and four Crockford base32 characters. It is
    printed on page 1 and at the right of every later page's running header,
    and recorded as `report_number` in the export's audit row, which is what
    makes a printed page traceable. It is not sequential and not stored
    elsewhere, by owner decision: no counter table or migration. Reports page,
    training and equipment PDFs, minutes, certified results, the pre-meeting
    package and the impact plan carry one. The printable ballot does not (a
    per-download serial on a voting instrument, tied to an audit row, is not
    wanted), nor does the evaluation (built once, frozen and stored, with its
    own record fingerprint). A CSV records `report_number: null`.
  - **Report information block** (report kit): Report No., Prepared by (name
    and the department's display name for the member's rank,
    `document_provenance.preparer_label`), Data as of, then the parameters,
    in a grid three pairs to a row so a label is never wrapped away from its
    value.
  - **Handling banner.** A document that carries a confidentiality notice
    (the kit's member-data reports, minutes with a configured notice) shows it
    at the top of every page as well as in the footer, as federal handling
    markings are placed. `HeadedDocTemplate(banner=...)` shortens every page's
    frame by `BANNER_BAND` to make room, so the banner sits inside the margins.
  - **Signature lines, on request.** An "Add signature lines to PDF" tick-box
    (`components/SignatureLinesOption.tsx`) sits beside the PDF download on
    the Reports page, a member's training history, the training Member
    Records export and the equipment-check compliance and failure reports. It
    starts unticked: most downloads are working copies nobody signs. Ticked,
    the request carries `signature_lines` (a body field on `/reports/export`
    and `/training/reports/export`, a query parameter on the equipment PDF),
    and the kit ends the report with Prepared by / Reviewed by / Approved by
    lines, each with a date line, kept together on one page
    (`signature_block` in `pdf_report_kit.py`). The preparer's name and rank
    are printed under the first line. A CSV or Excel download ignores the flag.
    `tests/test_pdf_signature_lines.py` checks it.
  - `tests/test_pdf_provenance.py` checks the identity line, report number,
    information block and handling banner across every document.
- **Unapproved minutes are marked DRAFT** (owner decision, 2026-11-21). Draft,
  submitted and rejected minutes, which are every status but approved, carry
  a pale diagonal "DRAFT" across each page, because a printed copy cut off
  from the screen that showed its status must still say so. Approved minutes
  carry none. The mark is drawn **over** the content through
  `HeadedDocTemplate(overlay=...)`, at 18% opacity, not beneath it: an
  opaque table-row fill hides anything underneath, and the first attempt was
  invisible on an attendance page for that reason. PDF/A-2b allows the
  transparency, and veraPDF passes it. PDF attachments appended after the
  minutes (`append_pdfs`) are copied as they are and carry no mark.
  `tests/test_minutes_draft_watermark.py` checks it.
- **Documents leave scaling to the viewer.** A page shrunk to 97% by "Fit"
  is still readable.
- **Label sheets and ID cards ask to print at actual size**
  (`print_at_actual_size`, `/PrintScaling /None`). A sheet shrunk to 97% puts
  every label off its die-cut position. Acrobat honours the hint, but browser
  PDF viewers mostly do not, so the label pages also tell the user to set
  Scale to 100%. `/PickTrayByPDFSize` is not set, because ReportLab's
  checked viewer-preference dictionary rejects that key.
- **Avery 5160 is laid out on Avery's published template**: 2.625" × 1"
  labels, a 2.75" column pitch (0.125" gutter), 0.1875" side margins and
  0.5" top margin. The server PDF (`SHEET_*` in `label_renderer.py`) and the
  browser print pages (`AVERY_5160_*` in `components/labels/labelPresets.ts`)
  share those numbers. Until 2026-11-09 the PDF laid the columns edge to edge
  and the browser pages used equal flexible columns with a 2px gap, so the
  outer columns printed up to 1/8" off their labels, and the browser's row gap
  accumulated to about 0.19" by the last row.

`tests/test_pdf_print_safety.py` renders every document generator and checks
that each text run's measured extent stays inside these edges. It also checks
that labels and cards carry the actual-size hint and that every 5160 label's
text lands inside its own label. A new generator belongs in its `DOCUMENTS`
table.

## Fonts

Documents print in **Noto Sans**, embedded. Before 2026-11-10 they used
ReportLab's built-in Helvetica, which is never embedded and covers Latin-1
only, so a member named Łukasz, Nguyễn or Ольга printed as empty boxes.

- The four faces (regular, bold, italic, bold italic) are in
  `backend/app/assets/fonts/`, with the SIL Open Font License and a README
  giving their source and checksums. They are the Noto project's static
  TrueType builds; ReportLab embeds only the glyphs a document uses.
- They cover Latin (including Vietnamese), Greek and Cyrillic.
- `app/utils/pdf_fonts.py` registers them as `LogbookSans` (with a family, so
  `<b>` and `<i>` in a Paragraph resolve) and fails at import, naming the
  file, if one is missing.
- **ReportLab falls back to Helvetica in three places a document never names
  a font:** the sample stylesheet, plain-string table cells, and the canvas's
  initial font. Use `document_stylesheet()` instead of
  `getSampleStyleSheet()`, `body_table_style(...)` instead of
  `TableStyle(...)`, and pass `initialFontName=BODY_FONT` to every doc
  template. `tests/test_pdf_fonts.py` fails on any unembedded font in any
  document generator.
- Label sheets and ID cards stay on Helvetica (owner decision, 2026-11-09):
  their text is fitted to die-cut stock and thermal printer dots.

## Archival records (PDF/A)

Certified election results, finalized evaluations and meeting minutes are
written as **PDF/A-2b** (ISO 19005-2, level B), the archival profile:
`app/utils/pdfa.to_pdfa()` rewrites the rendered file with pypdf to add what
PDF/A requires beyond embedded fonts:

- an **sRGB output intent**, from a profile Pillow's littleCMS generates, so
  no ICC file is committed;
- **XMP metadata**, uncompressed, declaring part 2 / conformance B and
  agreeing with the information dictionary's title, author, producer and
  dates;
- the **Print flag on every annotation** (ReportLab writes the links in
  rich-text minutes without one).

A minutes PDF that **appends attachment PDFs** is left as it was, with no
PDF/A claim: pages from outside cannot be vouched for (owner decision,
2026-11-09). Minutes whose attachments are images, or listed by name only,
are PDF/A. Evaluations already stored keep the file they were frozen with;
each new revision is PDF/A.

**Verification.** veraPDF 1.28 passed the certified results (with a
transparent logo), an evaluation, and minutes with a link and an embedded
image on 2026-11-10. CI does not run veraPDF; `tests/test_pdfa.py` asserts the
structure it checked. To run it locally, resolve the
`org.verapdf.apps:greenfield-apps` jars from Maven Central and run
`java -cp "lib/*" org.verapdf.apps.GreenfieldCliWrapper --flavour 2b FILE.pdf`.

## Reports page downloads

The Reports page's **CSV**, **Excel** and **PDF** buttons download a file the
server builds (`POST /reports/export`). Until 2026-11-15 both were built in the
browser: the PDF was a browser print with no page numbers, no repeated header
and the browser's time zone, and neither left an audit row.

- **The server re-runs the report** under the same gates as Generate and Run:
  `reports.view`, the source permission for a report listing members'
  personal data (`PII_REPORT_PERMISSIONS`), and the prospect-privacy filter.
  It never prints rows the browser sends, so the file is what the server
  would show this caller.
- **The page remembers what produced the report on screen**: the request, or
  the saved report's id. A download therefore matches the report on screen
  even after the date picker has moved. A saved report's dates are resolved
  exactly as Run resolves them (`_saved_report_dates`).
- **Columns come from one contract**, `backend/app/data/report_export_columns.json`.
  `app/services/report_tables.py` builds each type's table from it, and
  `frontend/src/modules/reports/exportColumnsParity.test.ts` fails if a
  renderer's export columns or a card's title drift from it.
  - The CSV keeps the columns, order and cell spelling the browser export
    used, so spreadsheets built on it keep working. It is written with
    `SafeCsvWriter`, and numbers are passed as numbers, so a negative figure
    is not mistaken for a formula.
  - Call volume's columns are one per call type. When there are many, the PDF
    prints them in bands.
  - _(2026-12-09)_ The **Excel** workbook (`format: "xlsx"`,
    `render_report_xlsx`) carries the CSV's columns as typed cells: numbers as
    numbers, booleans as booleans, and the contract's date columns
    (`XLSX_DATE_COLUMNS`) as date cells — never an identifier or title that
    merely reads like a date — under a bold, frozen, filterable header. The
    sheet tab is the report's name within Excel's rules (31 characters, no
    `[]:*?/\`, no apostrophe at either end, never "History"). It opens in Excel and in Google Sheets
    (File → Import, or open it from Drive). openpyxl stores any string that
    starts with `=` as a live formula, so every text cell is forced to the
    string type and a formula-shaped one also gets Excel's quote prefix — the
    workbook's equivalent of `SafeCsvWriter`. Headline figures are not
    included, as in the CSV. Audited as `report_exported` with `format: "xlsx"`.
    `tests/test_report_xlsx.py` checks it.
- _(2026-12-12)_ **Google Sheets.** When the department's Google Workspace
  integration names a reports folder (`sheets_folder_id`), the page also shows
  a **Google Sheets** button. `POST /reports/export/google-sheets` re-runs the
  report through the same `_run_for_export` as a download (the same gates, the
  RPT-3 source permission included), builds the Excel workbook above, and
  uploads it into that folder with Drive converting it to a native Google
  Sheet (`app/services/google_sheets_export.py`). The page gets back the
  sheet's link; nothing is downloaded. `GET /reports/google-sheets/status`
  answers only whether the button should show.
  - The integration's service account signs in **as itself, with no
    delegation subject**, and reaches the folder only because an administrator
    added it to that Shared Drive as a Contributor. The same bounding as
    Decision 32's file store. No domain-wide delegation scope is added: Google
    grants a delegated scope to the key, so a Drive scope there would let a
    leaked key read every user's Drive.
  - The folder must be in a Shared Drive: a service account cannot own files,
    so a My Drive folder refuses every upload. **Test** on the integration
    checks the folder (exists, is a folder, is in a Shared Drive, the account
    can add to it) and fails if a configured folder does not work, saying that
    account creation itself is still connected.
  - A create is **never retried**. Drive documents its pre-generated-id
    idempotency as unsupported for an upload that converts to a Google type,
    so a retry after a lost answer could make a second sheet. The officer sees
    the error and decides; each sheet made is audited.
  - Rate limited to 10 per minute per officer
    (`report_google_sheets_export` scope).
  - Audited as `report_exported` with `format: "google_sheets"` and the
    sheet's `drive_file_id`, after Drive has accepted it. A refused or failed
    export writes no row.
  - `tests/test_google_sheets_export.py` (the Drive calls, against a recorded
    stand-in) and `tests/test_report_google_sheets_export.py` (the endpoint)
    check it. No test reaches Google.
- **Headline figures** above the PDF table carry the page's tile labels and
  values. _(2026-12-06)_ A tile the page totals from its displayed rows is
  printed too, totalled from the same rows the PDF prints: **Members Tracked**
  (Training & Program Progress Summary), **Total Attended** (Event
  Attendance), and **Total Hours** on the Annual Training Report (training
  plus shift hours of the listed members, summed to the quarter hour by
  `sum_hours_to_quarter`, not `total_combined_hours`, which can include
  trainees the rows do not list) and the Admin Hours Report. Program
  Requirement Progress adds **Not Applicable** (only when above zero) and
  **Overall Program Progress**; Pipeline Overview adds **Rejected**,
  **Withdrawn**, **On Hold** and **Avg Days to Convert**. Before, these were
  left out of the PDF.
- **Audited** as `report_exported`, after the file is built, with the report
  type, format, dates, saved report id, filter names and row count. Content is
  never logged, and a refused export writes no row.
- **Not PDF/A.** These are working reports, not records. Confidentiality is
  printed on the PII report types only.

## The report layout

`pdf_report_kit.render_report(meta, body)` gives every tabular report the same
frame. Laid out top to bottom:

1. **Letterhead**: department logo and name, report title. Pages 2 onward
   get the compact running header described under "Printing".
2. **Parameter strip**: period, filters and scope, so a page read weeks later
   still says what it covers.
3. **Summary strip** (`kpi_strip`): three to five headline figures. Take these
   from the same computation the detail uses, never a second definition of
   the rule (CLAUDE.md Pitfall #29).
4. **Exceptions first**: rows needing action (deficient apparatus, failed
   items, unmet requirements) sort to the top or carry a pale band
   (`emphasis_rows`) and bold text, never colour alone, so they survive a
   black-and-white copier.
5. **Detail tables** (`data_table`): the header row repeats on every page,
   figures are right-aligned, and only light horizontal rules are drawn. Use
   `zebra=True` for long lists, where it helps a reader track a row. A column
   band takes its label as `caption=`, which repeats with the header row, so
   a band that runs onto the next page still says which one it is. Pass a
   cell its column's room as `cell(..., fit_width=...)` when it can hold an
   email or a web address: ReportLab wraps only at spaces and otherwise cuts
   a long word where the column ends, and `fit_token` breaks it after an
   `@`, `.`, `/`, `_` or `-` instead. _(2026-12-19)_ A row taller than a page
   (a member's long list of events that counted, on the Event Attendance
   Requirements report) continues on the next page (`splitInRow=1`); before,
   it failed the whole document with a `LayoutError`. Rows that fit are laid
   out as before.
6. **Footer on every page**: department and report, "Page X of Y",
   "Generated: <time and zone> by <member>", and a confidentiality notice. The
   document is laid out twice so the total is known.

The kit also sets the title, author, subject and language, tells viewers to
show the title rather than the file name, and turns `bookmark()` markers into
outline entries. The training bundle uses one per member.

## Not yet met

Recorded in `docs/KNOWN_LIMITATIONS.md` under "PDF Reports".

- **Tagged PDF / PDF/UA.** Open-source ReportLab does not produce a structure
  tree; automatic tagging is a commercial ReportLab feature. The kit sets
  what the open-source library can (title, language, outline, reading order
  follows the story), but a screen reader still gets untagged text.
- **Scripts Noto Sans does not cover.** CJK, Arabic, Hebrew and emoji
  print as empty boxes. Noto Sans CJK is CFF-based, and ReportLab embeds only
  TrueType outlines.
- **Label sheets and ID cards stay on Helvetica** (Latin-1 only, not
  embedded), by owner decision: their text is fitted to physical stock.
- **Minutes that append attachment PDFs are not PDF/A.** Pages from outside
  cannot be vouched for, so that file makes no claim.
- **Older layouts.** Minutes, the impact plan, the evaluation and the election
  documents keep their own layouts rather than the report kit's. Every one of
  them is numbered "Page X of Y" (since 2026-11-20 for minutes, the
  evaluation, certified results and the pre-meeting package): each is laid
  out twice, the first pass counting the pages. Minutes count their own pages
  only; attachment PDFs appended after them carry no minutes footer.

## Roadmap (owner decisions of 2026-11-09)

- **Phase 3, fonts and archival records** — **done 2026-11-10**; see
  "Fonts" and "Archival records (PDF/A)" above.
- **Phase 4, Reports page** — **done 2026-11-15**; see "Reports page
  downloads" above.
