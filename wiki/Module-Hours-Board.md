# Hours Board

A page every member can open that shows each member's hours and calls for the
year, half, quarter or month, in lists the department sets up (for example
officers, firefighters and administrative members). Departments use it to pick
year-end awards.

The board is **off by default**. Switch it on under **Members Admin →
Settings → Hours Board**. Added 2026-12-16 (#5383).

The member-facing walkthrough is in
[guide 01, Hours Board](https://github.com/thegspiro/the-logbook/blob/main/docs/training/01-membership.md#hours-board-2026-12-16).

---

## Screens

<!-- video: 6-member-09-hours-board.mp4 -->

> **Video:** [The Hours Board](https://www.youtube.com/watch?v=MrLZYsD4r8M)

<!-- /video -->

| Route                                 | Page                           | Who                                                                   |
| ------------------------------------- | ------------------------------ | --------------------------------------------------------------------- |
| `/members/hours-board`                | Hours Board                    | Every signed-in member, once the board is on (not a suspended member) |
| `/members/admin/settings/hours-board` | Members Settings — Hours Board | `members.manage` or `settings.manage`                                 |

The menu offers **Hours Board** only while the board is on, in both the side
and top navigation. It is a department setting, not a permission, so the menu
asks the backend (`GET /hours-board/status`). It is hidden for a suspended
member.

## Settings

<!-- video: 8bw-hours-board-vertical.mp4 -->

> **Short:** [Who Ran the Most Calls This Year?](https://www.youtube.com/shorts/Dgt0RJ3uFHE)

<!-- /video -->

Stored in `Organization.settings["hours_board"]` and written **only** through
`PUT /hours-board/settings`. `OrganizationService` refuses the key, so each
list's ranks and positions are always checked against the department's own
before they are stored. No migration: a department with no stored value gets
the defaults below.

| Setting                           | Choices                                                                                                                  | Default                                         |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------- |
| **Show the board**                | on / off                                                                                                                 | off                                             |
| **Year starts in** / **On day**   | any month, day 1–28                                                                                                      | January 1                                       |
| **Each board covers**             | A year, Half a year, A quarter, A month                                                                                  | A year                                          |
| **Columns**                       | Shift hours, Training hours, Admin hours, Total hours, Calls run, Events attended, Meetings attended, Other-agency hours | the first five                                  |
| **List members**                  | Highest first, Alphabetically                                                                                            | Highest first                                   |
| **Ranked by**                     | any shown column                                                                                                         | Total hours                                     |
| **Places**                        | Medals for the top three, Numbers only, No places, just the table                                                        | Medals                                          |
| **Include members who have left** | on / off                                                                                                                 | off                                             |
| **Lists**                         | up to 20, each with a name, **Who can see it** and class / rank / position filters                                       | one built-in **All Members** list, every member |

- **Lists.** An empty filter includes everyone. A member must match every
  filter that is narrowed, and any one of the values ticked in it. Positions
  offered are offices and committees only; ranks have their own filter. A new
  list starts **Leadership only**, and a nameless one is saved as "Untitled
  list". With no lists stored, the board shows one **All Members** list open
  to every member.
- **Stale filters.** A rank or position deleted after a list was saved stays
  ticked on the list, labelled as no longer offered, and no longer blocks a
  save. Renaming a rank's code carries the lists along with it (the rename
  audit entry counts `hours_board_lists`).

## Who sees what

<!-- video: 04-chief-17-hours-board.mp4 -->
<!-- /video -->

<!-- video: 8cy-hours-board-vertical.mp4 -->

> **Short:** [Who Sees the Hours Board](https://www.youtube.com/shorts/CG0fMD7cjYQ)

<!-- /video -->

- Lists set to **Every member** are shown to every signed-in member.
- Lists set to **Leadership only** are left out of `GET /hours-board` for a
  member without `settings.manage`, `members.manage` or `reports.view`.
- A suspended member gets 403, _"The hours board is not available while your
  membership is suspended."_
- The board names members, ranks and figures only, no contact details.
- Viewing is rate-limited to 20 boards a minute per member.

## What counts

Every figure comes from `EvaluationDataService`, so the board agrees with a
member's own hours page and their evaluations for the same dates.

| Column             | Source                                                                    |
| ------------------ | ------------------------------------------------------------------------- |
| Shift hours        | finalized shifts (on-call responses credited through the on-call shift)   |
| Training hours     | completed training records                                                |
| Admin hours        | approved admin-hours entries                                              |
| Total hours        | shift + training + admin, counting only those of the three that are shown |
| Calls run          | calls on finalized shifts                                                 |
| Events attended    | events attended                                                           |
| Meetings attended  | meetings attended (a count, not the rate an evaluation grades)            |
| Other-agency hours | hours for other agencies; never added to the total                        |

Hours are rounded to the quarter hour. Equal figures share a place (1, 2, 2,
4). A leave of absence does not remove days from the period.

**Who is on it:** current members (active, probationary or suspended); former
members (dropped or deceased) only when
**Include members who have left** is on and they have credit in the period,
marked "Former member". Archived accounts never appear.

**Periods.** `?start=YYYY-MM-DD` addresses a past period, so last year's board
can be linked to. A start that is in the future, or that does not begin one of
the board's periods, is refused with a 400.

**Caching.** A computed board is kept for five minutes per department, period
and settings, in Redis or in-process when Redis is down. New credit can take
that long to show; a settings change shows at once.

## API

| Method | Path                    | Permission                            |
| ------ | ----------------------- | ------------------------------------- |
| GET    | `/hours-board/status`   | authenticated                         |
| GET    | `/hours-board`          | authenticated (not suspended)         |
| GET    | `/hours-board/settings` | `settings.manage` or `members.manage` |
| PUT    | `/hours-board/settings` | `settings.manage` or `members.manage` |
| GET    | `/hours-board/options`  | `settings.manage` or `members.manage` |

## Not yet

There is no export. For a file, use the **Annual Training Report** or **Hours
by Position** report under **Administration > Reports**.
