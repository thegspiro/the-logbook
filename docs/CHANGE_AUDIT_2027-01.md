# Change audit: January 2027

One section per documentation pass, newest first. Each pass adds its
section at the top of the current month's file, and a new month starts a
new file. The plain-language handoff for each pass is in
[`wiki/Recent-Changes-2027-01.md`](../wiki/Recent-Changes-2027-01.md).

## Change audit: December 31, 2026 – January 1, 2027

Everything merged after `a33cd45d` (where the December 30 – 31 pass stopped)
through `128c9274` (2027-01-01 08:49 UTC). Most changes updated their own guide, so
this pass looked for guides they missed and text they left wrong. Claims were checked
against the code on `main`; the app was not run. `CHANGELOG.md` stays closed.

| Change                                                                                                        | Guide                                                                    | Disposition                                                                                                                                                                                                                                                                                                      |
| ------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Shared stations**: ID card and PIN (#5959), scanning from any page (#5964), a room's event check-in (#5974) | wiki Shared-Stations, Member-ID-Cards, Security-Authentication           | Documented in the wiki only. **Added** to 00, 04, 05, 08, GLOSSARY, ERROR_MESSAGES_COMPLETE, API-Reference, wiki Home and UPGRADING (two migrations; existing stations start taking cards).                                                                                                                      |
| **Inactive and On Leave removed, Deceased added** (#5961)                                                     | 01, 02, 04, 07, 08, 09, 11, 17, 22, GLOSSARY, UPGRADING, TROUBLESHOOTING | **Wrong** where missed: TROUBLESHOOTING's list of valid statuses, 09 (said a member on leave cannot be tested), 11, 16 (Google accounts), 05, 01's Membership table, training-compliance-calculations, wiki Module-Training, and ERROR_MESSAGES_COMPLETE, which still gave "Account is inactive". **Corrected**. |
| **How many members make a quorum** (#5969)                                                                    | 04, CALCULATIONS, MEETING_MINUTES_MODULE, TROUBLESHOOTING, wiki          | Documented there. **Added** to API-Reference.                                                                                                                                                                                                                                                                    |
| **A new pattern makes its shifts when saved** (#5972)                                                         | 03, wiki Module-Scheduling-Developer                                     | Documented there. **Added** to wiki Module-Scheduling, API-Reference and UPGRADING.                                                                                                                                                                                                                              |
| **History**: dates, positions and events edited apart (#5970); serving members and position changes (#5975)   | 01, HISTORY_MODULE, wiki Module-History                                  | **Wrong** in two places in 01, which named the old **Edit periods of service and titles** form, and in the wiki, which said a second spell in an office goes in the notes. **Corrected**. **Added** to 08's Scheduled Tasks, API-Reference and UPGRADING (two migrations, one whose downgrade deletes entries).  |
| **Historical import**: shared meetings once, and older meetings (#5965)                                       | 04, 16, wikis                                                            | Documented there. Nothing to add.                                                                                                                                                                                                                                                                                |
| Side menu entries are links (#5960)                                                                           | —                                                                        | Nothing a guide describes.                                                                                                                                                                                                                                                                                       |
| Tests for January 1 (#5971); videos (#5968, #5976, #5978); security review of meeting minutes (#5963)         | —                                                                        | Nothing further to document.                                                                                                                                                                                                                                                                                     |

**Screenshots:** 5 to replace, 14 to create. See
[`training/SCREENSHOT_CURRENCY.md`](training/SCREENSHOT_CURRENCY.md).

**Videos:** no narration is wrong. Two recordings have something to change next time.
See [`youtube-scripts/SCRIPT_CURRENCY.md`](youtube-scripts/SCRIPT_CURRENCY.md).
