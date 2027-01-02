# MySQL Database

**Integrations → MySQL Database** reads another application's MySQL or MariaDB
database, for a department running The Logbook and that application at the same
time while it moves over. Traffic is one way: nothing is ever written to the
other application.

The step-by-step guide for administrators is in the training guide,
[MySQL Database: Another Application's Records](../docs/training/16-integrations.md#mysql-database-another-applications-records).
This page covers how it works.

## Access

| Action                                           | Permission                                                     |
| ------------------------------------------------ | -------------------------------------------------------------- |
| Connect, change, disconnect                      | `integrations.manage`, and entering your own password again    |
| Open the page, look at a table, bring hours over | `integrations.historical_import` (IT Manager only, by default) |

## How the connection is made

- **Read-only, whatever the login allows.** The session runs
  `SET SESSION TRANSACTION READ ONLY` before anything else, so the other server
  refuses a write with error 1792. Every statement is a `SELECT` or `SHOW`
  written in `outside_database.py`. No SQL comes from a user, and table and
  column names are used only after they were found in `information_schema`.
- **Encrypted, or not at all.** A server that does not offer TLS is refused
  before the login is sent. The driver would otherwise continue in plain text.
- **The name is looked up once**, and the connection is made to that answer.
  Private addresses are refused unless the operator sets
  `OUTSIDE_DATABASE_ALLOW_PRIVATE_ADDRESS=true`; cloud-metadata addresses are
  always refused.
- **The password** is stored encrypted, never returned by the API, and has to
  be entered again when the server address, port or username changes.
- **Limits:** 15 seconds to connect, 30 seconds for each query, 300 tables,
  5 example rows, 45 seconds and 200,000 rows for each table a pull reads
  (300 seconds at night).

## Hours

- **The set-up** (`outside_database_pulls`) says which columns hold the member,
  the times and the activity. `outside_hours_mapping.py` turns each row into the
  same shape whatever the other application calls its columns.
- **A pull is a historical import.** New rows go into an ordinary import, so the
  review, commit and undo are the ones a file has.
- **A row comes over once.** Its ID is kept in `outside_source_rows` when it is
  pulled and in `imported_source_records` when it is imported. Discarding an
  import lets its rows be pulled again.
- **Nightly** (`outside_database_pull`, 03:40) commits only kinds of hours a
  person has already committed from this database, and only when nothing needs a
  decision. The rest waits, and the next night's rows join it in one import.
- **Changes there are reported, not applied.** A fingerprint of each row tells a
  pull which imported rows differ or are gone; see [Conflicts](#conflicts). A
  member's new name or email is not a change to their hours.

## Event sign-ups

- **Events are matched, not created.** `outside_event_match.py` links one of
  their events to one here when both are on the same day in the department's
  timezone, start within 60 minutes, have nearly the same name, and nothing else
  fits. `outside_event_links` keeps each link, and a person's choice is never
  overridden by the matching. Restricted, draft and cancelled events are passed
  over.
- **Only upcoming events.** A sign-up is not attendance.
- **Answers go through `EventService.create_or_update_rsvp`**, so deadlines,
  capacity, audiences and waiting lists apply as they do to a member's own reply.
- **An existing answer is never changed.** A different one is counted as
  `answer_differs`.
- **Each sign-up is recorded once**, in the same ledger as hours. Without an ID
  column, the event and the member together identify it.
- **Nightly** runs in the same task as hours, after a person has pulled once.

## Conflicts

`outside_conflicts` holds one row per record of theirs that disagrees with ours.
Each pull opens, updates and closes them; the record here changes only when a
person decides.

- **Hours:** an imported row whose fingerprint changed, or that is gone. A missing
  row older than every row still there is taken to have aged out of a list of
  recent rows, and is not reported. The "here" side is the row as it was imported.
- **Sign-ups:** theirs changed or was withdrawn and ours still says otherwise, or
  the member had already answered differently here. Only upcoming events count.
  A member who answers again in The Logbook has decided, so that is not one.
- **Settled** ones are kept with a fingerprint and open again only when theirs
  changes again.
- **The email** (`outside_database_conflicts`, 07:40) goes to the IT Manager
  position, or to full administrators when it is vacant, at most once a day and
  only while one is open. It is in the **Membership and store administration**
  email group, which a member can turn off; the bell always shows it. Changed
  descriptions are not quoted in it, since they are free text.

## API

Mounted at `/api/v1/integrations/outside-database`:

| Route                         | What it does                                                                                              |
| ----------------------------- | --------------------------------------------------------------------------------------------------------- |
| `GET /`                       | Whether a connection is set up, and to which server                                                       |
| `POST /look`                  | Tables and columns, the address the other server sees, and whether the login can write                    |
| `POST /look/table`            | One table's row count and first rows (audited as `integration.outside_table_viewed`; not stored)          |
| `POST /look/values`           | What one column holds, most used first (audited the same way)                                             |
| `GET /hours`                  | How hours are read, and how the last pull went                                                            |
| `POST /hours/preview`         | What a pull would bring over; stores nothing                                                              |
| `PUT /hours`                  | Save the set-up; a change turns nightly pulls off                                                         |
| `POST /hours/pull`            | Put the new rows in an import to review                                                                   |
| `PUT /hours/nightly`          | Turn nightly pulls on or off                                                                              |
| `GET /signups`                | How sign-ups are read, the last pull, and each upcoming event there with its match                        |
| `POST /signups/preview`       | What a pull would record; stores nothing                                                                  |
| `PUT /signups`                | Save the set-up; a change turns nightly pulls off                                                         |
| `POST /signups/pull`          | Match the events and record the sign-ups of those that match                                              |
| `PUT /signups/event`          | Choose the event here for one of theirs, or leave it out (audited as `integration.outside_event_matched`) |
| `PUT /signups/nightly`        | Turn nightly pulls on or off                                                                              |
| `GET /conflicts`              | Records that differ and wait for a decision, 200 at a time                                                |
| `POST /conflicts/{id}/settle` | Keep ours, or record their answer to an event (audited as `integration.outside_conflict_settled`)         |
