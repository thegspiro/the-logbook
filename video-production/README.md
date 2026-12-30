# Video Production

Turns the YouTube scripts in [`docs/youtube-scripts/`](../docs/youtube-scripts/)
into finished videos: the real app recorded on a phone-sized screen, a synthetic
voiceover, burned-in captions, branding and an end card, rendered as a 9:16
Short and a 16:9 video.

## Not part of the application

Nothing here is installed, built or run by The Logbook. It is kept apart in
three ways:

| Route by which the repository reaches someone          | What happens to this folder                                          |
| ------------------------------------------------------ | -------------------------------------------------------------------- |
| Docker image builds (all compose files, `docker-bake`) | Excluded by the root `.dockerignore`; never in an image              |
| GitHub release / branch tarballs, `git archive`        | Excluded by `export-ignore` in `.gitattributes`                      |
| `git clone`, `git pull`, `unraid/update.sh`            | **Downloaded**, about 40 KB of source. Git has no per-folder opt-out |

So an update by `git pull` puts these files on disk but never builds or runs
them. Everything this tool generates (renders, frames, narration, the Python
environment and the 330 MB voice model) goes under `build/`, which is
gitignored and created only on a machine that runs the tool.

## Requirements

- The repository's Node dependencies (`npm install` at the root). The capture
  reuses the E2E suite's mocked API (`frontend/src/e2e/helpers.ts`), so no
  backend or database is needed.
- A Chromium that the root Playwright can drive: either `npx playwright install
chromium`, or point `PLAYWRIGHT_CHROMIUM_PATH` at an existing one.
- Python 3.11 or 3.12 (Kokoro, the voice, does not install on 3.13; set
  `VIDEO_PYTHON` if `make-short.sh` does not find yours; an Intel Mac can only
  use the [Piper voices](#piper-voices)), `ffmpeg` built with `libx264`, `curl`, and `sha256sum`
  or `shasum`.
- The Inter font installed for the overlays (falls back to DejaVu Sans).
- For the videos that run backend code, a Python with the backend's packages
  (`backend/requirements.txt`): the guides `04-chief-22-evaluations`,
  `16-training-04-evaluations` and `16-compliance-05-monthly-emails`, and the
  shorts `8ck-support-page`, `8cn-preview-website`,
  `8cq-daily-clearance-digest`, `8cw-outreach-reminders`, `8do-setting-goals`,
  `8du-review-history`, `8dw-naming-who-takes-a-step`,
  `8dy-applicant-screening-email`, `8dz-period-signed-pdfs`,
  `8ea-campaign-on-public-website`, `8ec-screening-day-before-reminder`,
  `8ed-self-evaluation-beside`, `8ee-rating-last-years-goals`,
  `8eg-screening-day-of-reminder`, `8ei-donor-names-waiting`,
  `8ek-public-minutes-page`, `8el-public-history-pages`,
  `8em-applicant-physicals-page`, `8er-undecided-requests-close`,
  `8fa-leave-reminders`, `8fb-declined-and-not-asked`,
  `8fe-screening-reminder-emails`, `8fg-website-events-page`, `8fi-months-on-leave`,
  `8fj-website-news-posts`, `8fl-website-join-page`, `8fm-reading-a-requirement-card`, `8fn-waived-meeting-voting-rule`, `8fo-grading-by-section`, `8fp-website-address`, `8ft-attend-a-share-of-drills`, `8fu-the-last-review`, `8fw-figures-on-the-form`, `8fy-mandatory-from-the-ticks`, `8ga-leave-beside-training-hours`, `8gb-when-a-session-moves`, `8gf-declined-meeting-reminder`, `8gg-meeting-waiver-closes`, `8gi-my-applicants`, `8gj-pre-shift-work`, `8gk-follow-up-answers`, `8gl-shift-history-import`, `8gm-shift-evaluation`, `8gv-past-shifts-lock` and `8gw-photo-location`. Their captures grade forms, check roster locks, strip uploaded photos or render emails
  and public pages with the backend's own code instead of a copy of it. Set `VIDEO_BACKEND_PYTHON` to that interpreter (it defaults
  to `python3`; a relative path is read from the directory you run
  `make-short.sh` in). `make-short.sh` checks it before anything is rendered
  and stops with an error that says so. `8bz-dark-mode-email`,
  `8gs-corner-messages` and `8kc-chart-of-accounts` also run backend code, but
  only a standard-library file each, so any Python 3 does. `8gw-photo-location` also runs the backend's upload checks, which need
  the native libmagic library beside the `python-magic` package (Debian and
  Ubuntu: `apt-get install libmagic1`; macOS: `brew install libmagic`);
  `make-short.sh` checks for it too.

Python packages are installed into `build/.venv` on first run, from
[`requirements.txt`](./requirements.txt). They are not backend dependencies.

## Making a short

```bash
video-production/make-short.sh 8a-rsvp
```

Every narrated line is checked as it is made: it is transcribed by a small
speech model (downloaded on first use) and scored against the script. The run
prints each line's score and what was heard, and warns about any line that
scores low. A Piper voice, which varies from take to take, is also re-taken up
to six times until the transcript matches. Add `--check` to also transcribe the
finished vertical render, which shows when each line lands.

The frontend dev server is started automatically if nothing is listening on
port 3000. Output:

```
video-production/build/8a-rsvp/render/8a-rsvp-vertical.mp4    1080x1920
video-production/build/8a-rsvp/render/8a-rsvp-horizontal.mp4  1920x1080
video-production/build/8a-rsvp/stills/                         one PNG per shot
```

A run takes about two minutes, most of it compositing.

## Adding a short

Create `shorts/<id>/` (lowercase letters, digits and hyphens) with two files.

**`shots.json`**: the title, the closing callout, the end card, and one entry
per shot with what the voice says and the caption shown while it does. Copy
[`shorts/8a-rsvp/shots.json`](./shorts/8a-rsvp/shots.json). Narration should
describe what is on screen, using the app's own labels. Where the script's
wording no longer matches the UI, follow the UI and update the script.

**Phone for shorts, tablet for the full videos.** A short is recorded on a
390×640 phone screen, the default. The full-length videos, and a short whose
screen the app does not offer on a phone, are recorded on a portrait tablet:
name the size in `shots.json` (`"screen": { "width": 820, "height": 1180 }`)
and set the same viewport in the capture's `test.use`. The frame around the
recording is sized to fit. 8E is the one tablet short so far, because the
election page sends setup to "a tablet or computer".

**`capture.spec.ts`**: signs in with the E2E fixtures, mocks whatever data the
short needs that the fixtures do not serve, and performs the shots:

```ts
await recordShots(page, "<id>", async (shot) => {
  await shot("hook", async () => {
    /* first screen */
  });
  await shot("events", async () => {
    await tap(
      page,
      await bottomMost(
        page.getByRole("button", { name: "Events", exact: true }),
      ),
    );
    await settle(page);
  });
});
```

Each `shot` id must match `shots.json`. A shot is held until its narration has
finished, so actions can be quick. `tap` scrolls its target
clear of the header and tab bar, then glides a highlighted pointer to it and
rests there before pressing; `bottomMost` picks the phone's
tab-bar copy of a control the layout renders twice; `centre` smooth-scrolls
something into view; `choose` picks an option in a native dropdown, whose own
popup a recording never shows.

**Point before you press.** The viewer has to find the control before it
changes, so every press goes through `tap` or `choose`, never a bare
`.click()` on camera: they bring the highlighted pointer to the control and
rest there for a full second first. A phone-width screen gets
the highlight without the arrow. If a shot is ever zoomed, zoom only to point
out something small, such as a tab or an icon. Never zoom into a dialog, which
is already easy to see.

**Never show a scannable QR code.** The app's codes encode live links, and a
viewer can scan one straight off the video. `prepare()` hides every QR code
from its first paint (anything in a `.qr-container`, and any qrcode.react SVG
wherever it sits), and a shot that shows one calls `decoyQr` on the code's
parent element to swap in a pattern that looks like a code and decodes to
nothing, as 8D and 8G do. A setup key or link printed beside the code should
be invalid as well: 8G's is not base32, so no authenticator accepts it. For
8D and 8G, two decoders (OpenCV and zbar) read a real code of the same size
and found nothing in any frame sampled while the decoy was on screen.

Two things that cost time on 8B:

- **Scope a locator to where the viewer is looking.** The closed navigation
  drawer keeps its items in the page, slid off-screen, and Playwright counts
  them as visible. "Submit Training" matched the drawer's copy before the
  page's button; `page.getByRole('main')` (or the drawer's own
  `getByRole('navigation', { name: 'Side navigation' })`) picks the right one.
  The drawer's items are buttons, not links.
- **`tap` refuses a target something else would receive** (an off-screen copy,
  an item behind an overlay) rather than pressing the wrong thing, and scrolls
  an item below the fold of a nested scroll area such as the drawer.

Write narration for the ear, as the words should be heard: "$640" and "PDF" are
read out correctly, so neither needs spelling out.

**A name or term the voice gets wrong goes in
[`lib/pronunciations.json`](./lib/pronunciations.json)**, once, and every video
rendered after that says it that way. Each entry gives the sound in plain
English (`soundsLike`, for people) and in Kokoro's phonetic letters
(`phonemes`, what the voice reads). `'s` is handled for you. The letters are
[misaki's](https://github.com/hexgrad/misaki/blob/main/EN_PHONES.md): mostly
standard phonetic symbols, with capitals for the glides, so `A` is the sound in
"day" and `O` the one in "go". The transcript check does not catch a wrong name
reliably, so listen to a new one.

Kokoro releases a "d" before a pause with a hard pop ("on Unraid,").
[`lib/soften.py`](./lib/soften.py) turns that down in every line it narrates;
there is nothing to add to a script for it.

Older `shots.json` files carry a `speak` line beside `say`. Those are
respellings for the Piper voice, described under
[Piper voices](#piper-voices); Kokoro ignores them.

To see what a capture sends while it runs, set `VIDEO_DEBUG=1`: the 8E
capture logs each request that changes something and each console error.

## Making a guide

A guide is one chapter of a full-length script, rendered as a 16:9 video for
YouTube. It lives in `guides/<id>/` with the same two files as a short and is
rendered by the same command:

```sh
video-production/make-short.sh 6-member-03-events --check
```

Its `shots.json` differs from a short's in three ways:

- `"kind": "guide"`, plus `"series"` and `"chapter"` for the header bar and
  the opening title card.
- A shot that begins a section carries `"section": "<title>"`. That shot's
  start shows a banner over the screen and becomes a YouTube chapter.
- Shots need no `"caption"`: the narration is carried by the subtitles.

Two things are settled when a guide is assembled, so a capture need not work
around them. A still, silent wait between two lines (a page loading) is cut to
`QUIET_HOLD` seconds. And a section that starts less than ten seconds after the
last chapter keeps its banner but is left out of the chapter list, because
YouTube shows no chapters at all when one is shorter than that.

The output, in `build/<id>/render/`, is `<id>.mp4`, `<id>.chapters.txt` (paste
it into the video's description; YouTube needs the first at 0:00, at least
three, each at least ten seconds) and `<id>.srt` (upload it as the video's
subtitles). Subtitle cues split each line into sentences and time them in
proportion to their length, which the even pace of the voice keeps within a
beat of the speech.

Guides record a landscape tablet (1180×820), where the app shows its desktop
layout with the side navigation. A chapter runs for minutes, so a guide's
capture raises its own Playwright timeout (`test.setTimeout`) above the three
minutes the config allows a short. The pilot is Chapter 3 of the Member Guide;
its narration follows the app where the script has drifted, as the shorts do.

A guide opens on a title card (the shield, the series, the chapter and the
title) and closes on an end card that keeps its right half empty for YouTube's
end screen, and is held for its last 5 seconds: add two "next video" elements
and Subscribe there in YouTube Studio, over those 5 seconds. A short's 9:16 end card stays centred, since Shorts have no end screen.

### Recorded guides

Most guides answer the app's API calls by hand, in the capture. The Community
Outreach guides (`20-outreach-*`) and the Physicals Coordinator guides
(`21-physicals-*`) cross too many screens that read each other's work for that,
so theirs were recorded once from a real backend and are kept beside the
capture as `api.json`. Both are filmed through `lib/recorded-guide.ts`. Rendering one needs no backend:
`make-short.sh` plays the recording back, with the browser's date set to the
moment it was made. A call the recording does not hold fails the capture and is
named in the error.

Record again when a screen in the guide starts asking for something new, or the
capture takes a different path:

1. Bring up a throwaway database, a backend on port 3001 and the frontend's dev
   server, as `scripts/screenshots/README.md` describes, and run its
   `bootstrap_demo.py`. Email must be on for the reminder settings to show, so
   point `SMTP_HOST` at a local mail catcher and never at a real server.
2. Run `python3 video-production/demo/seed_outreach.py`. The department is
   invented, and its dates are counted from today: a full year of finished work
   from mid-December, the same work drawn closer together before that, and
   refused before March. A few captures pick a day by its date (episodes 1, 5
   and 6), so change those to the new days.
3. Keep a dump of that database. Every guide changes the data it films, so
   restore the dump before each one, and record one guide at a time.
4. Run the capture with `VIDEO_RECORD_API=1` and `VIDEO_DRY_RUN=1`, which
   writes `api.json` and the stills without needing the narration first.
   The screens show the time of recording. To film a time of day other than now,
   run the database, the backend and the seeder with a shifted clock (`faketime`),
   and pass the matching time to the capture as `VIDEO_RECORD_AT`
   (`2026-12-24T17:30:00-05:00`).

The emails on screen are `lib/outreach-mail.json`, copied from that mail
catcher. Record all of the guides on the same day: the guides share one department, and its
dates should agree from one video to the next.

### Recorded inventory guides

Most guides answer the app's API calls by hand, in the capture. The Inventory
Manager guides (`23-inventory-*`) and the Quartermaster guides
(`22-quartermaster-*`) cross too many screens that read each other's
work for that, so theirs were recorded once from a real backend and are kept
beside the capture as `api.json`. `lib/recorder.ts` writes a recording and
`lib/replay.ts` plays it back, with the browser's date set to the moment it was
made, so rendering one needs no backend. A call the recording does not hold
fails the capture and is named in the error.

To record them again, when a screen starts asking for something new or a capture
takes a different path:

1. Bring up a throwaway database, a backend on port 3001 and the frontend's dev
   server, as `scripts/screenshots/README.md` describes, and run its
   `bootstrap_demo.py`. If email is on, point `SMTP_HOST` at a local mail
   catcher and never at a real server.
2. Export the backend's `DB_*` settings, then run
   `demo/seed_inventory.py --stage people` and dump the database: that is
   where Episode 2 starts. Then run it with `--stage storeroom` and dump it
   again, for the other fifteen. The department is invented and its dates are
   counted from today.
3. Every guide changes the data it films, so restore its dump before each one
   and record one guide at a time, all on the same day.
4. Run the capture alone, from `frontend/`. It writes `api.json` and the stills
   without needing the narration first:

   ```sh
   VIDEO_RECORD_API=1 VIDEO_DRY_RUN=1 npx --no-install playwright test \
     --config ../video-production/playwright.config.ts guides/<id>/capture.spec.ts
   ```

   Then unset both and render with `make-short.sh`, which refuses a dry run.
   A dry run writes over the frames in `build/<id>`, so to check a guide you
   have already filmed, do it before filming or film that guide again.

Episode 16 is worked from a phone. `lib/phone.ts` puts the application in a
phone-width frame beside a drawing of the shelf, and stands in for the camera and
the NFC reader, which the filming browser does not have. The drawn QR codes are
decoys. Everything on the phone's screen is the application's own answer to what was
"read".

The low stock email on screen is `lib/inventory-mail.json`, copied from that
mail catcher.

The Quartermaster guides start from the same storeroom with members at its
counter. After both stages above, run `demo/seed_quartermaster.py` and dump the
database a third time: that is where all fifteen of them start. Their two emails
are `lib/quartermaster-mail.json`. Episode 3 scans an ID card, so
`lib/quartermaster.ts` draws one for the browser's camera to look at; its
barcode is an invented member's number.

A dump goes stale when a migration merges. Restore it, start the backend on it once so
it migrates, and dump it again before recording. Restoring an old dump under a running
backend leaves the new code on the old tables: the recording then holds 500 answers and
films a "did not respond" banner. `grep -E '"status": ?5' guides/<id>/api.json` finds one.

The Communications guides (`26-communications-*`) are recorded the same way,
through `lib/communications.ts`. What differs:

- `demo/seed_communications.py` builds the whole department in one run, so all
  nineteen start from one dump. It needs `SMTP_HOST` set to the mail catcher,
  and a catcher that refuses mail to Tyler Cole, whose address is the one that
  fails on screen.
- Record Episodes 2, 7 and 8 first, then copy the emails they sent into
  `lib/communications-mail.json`. The inbox on screen is drawn from that file.
- Episode 7 shows the warning about a link address that only works at the
  station: start the backend for that one with `FRONTEND_URL` on a private
  address, such as `http://192.168.1.20:3000`.
- The recorder renames suggestion box follow-up keys and swaps every QR code
  for one that does not scan. Keep both when changing a capture.

The Physicals Coordinator guides are recorded the same way, from
`demo/seed_physicals.py`. After it, run it again with `--applicants` and keep a
second dump, which only Episode 10 is recorded from. Then
`demo/mail_physicals.py --inbox <the mail catcher's folder>`, run with the
backend's Python, writes `lib/physicals-mail.json` and prints the applicant's
private link; give that to the Episode 10 recording as `VIDEO_PRIVATE_LINK`, and
the recording keeps a stand-in for it. Restore the first dump afterwards.

## Recorded testing guides

The Knowledge and Skills Tests guides (`27-testing-*`) are filmed from answers
recorded once from a real backend and kept beside each capture as `api.json`,
so rendering one needs no backend. `lib/recorded.ts` is what such a guide starts
from, and `lib/replay.ts` records the answers and plays them back.

To record them again, bring up a throwaway database, a backend on port 3001 and
the frontend's dev server as `scripts/screenshots/README.md` describes, run its
`bootstrap_demo.py`, and export the backend's `DB_*` settings. Then run
`demo/seed_testing.py` once for each stage, in this order, and dump the database
after each:

| Stage      | Guides filmed from that dump                                          |
| ---------- | --------------------------------------------------------------------- |
| `people`   | `27-testing-01-make-knowledge-test`, `27-testing-03-make-skills-test` |
| `ladders`  | `27-testing-02-knowledge-test`                                        |
| `written`  | `27-testing-04-skills-test-phone`                                     |
| `scba`     | `27-testing-05-test-day`                                              |
| `finished` | `27-testing-06-audit-day`                                             |

Each guide changes the data it films, so restore its dump first, and record one
guide at a time with nothing else running, all on the same day. From `frontend/`:

```sh
VIDEO_RECORD_API=1 npx --no-install playwright test \
  --config ../video-production/playwright.config.ts guides/<id>/capture.spec.ts
```

Add `VIDEO_DRY_RUN=1` to do it before there is any narration. Leave it off for
the two that run a skills test: the scorecard shows how long the test took, and
that is only right when it was recorded at the speed it is watched. The
application picks the questions in `27-testing-02-knowledge-test`, so each
recording of that one shows a different paper.

`27-testing-04-skills-test-phone` is filmed on a phone. It passes `PHONE` as its
screen, and its `shots.json` names the same size.

## The home page overview

[`overviews/overview-home-page/`](./overviews/overview-home-page/README.md) is
the two-minute introduction on thelogbook.us. It is neither a short nor a guide:
it has its own steps, described there, and `place_videos.py` lists it under
**Overview**, apart from the lesson series and their playlists.

[`overviews/ad-30-seconds/`](./overviews/ad-30-seconds/README.md) is the ad: 30
seconds of music, words and app screens, wide and tall.
[`overviews/ad-60-seconds/`](./overviews/ad-60-seconds/README.md) is the funny one: a
drawn paper binder retires and the app takes over. Both reuse the overview's filmed
screens and are listed beside it.
[`overviews/binder-shorts/`](./overviews/binder-shorts/README.md) holds eight tall
20-second shorts with the same binder, and a 30-second cut of that ad.

## Recorded historian guides

The Historian's Guide (`18-historian-*`) is filmed the same way as the testing
guides above, from an invented archive that `demo/seed_history.py` builds.
Uploads are checked by a virus scanner, so have ClamAV listening before you
start. The photographs, the letter, the clipping and the minutes are drawn by
`lib/history-art.cjs`, so no real person or department is in them; it also draws
the desk they are shown on. Seed the stages in this order and dump the database
after each:

| Stage     | Guides filmed from that dump     |
| --------- | -------------------------------- |
| `people`  | `18-historian-02-lists`          |
| `lists`   | `18-historian-03-person`         |
| `papers`  | `18-historian-09-big-days`       |
| `archive` | every other `18-historian` guide |

Seed and record on the same day: the Mill Street fire is given today's date in
1962, so it is on the dashboard in `18-historian-10-timeline`. Episode 9 types
that date on camera, so change it there when you record again.

`18-historian-13-share` also shows the website The Logbook makes. The capture
asks for it at `WEBSITE` in `lib/replay.ts`, which sends the request to the
backend.

## Thumbnails and playlist covers

YouTube shows a thumbnail beside every guide and a cover on every playlist.
Both are 1280×720 PNGs rendered from [`youtube-cards.json`](./youtube-cards.json):

```sh
node video-production/lib/cards.cjs                         # every thumbnail and cover
node video-production/lib/cards.cjs 07-secretary-09-weekly  # one guide's thumbnail
```

They land in `build/cards/thumbnails/<id>.png` and
`build/cards/playlists/<nn>-<name>.png` (the series number padded to two digits, the playlist name lower-cased with dashes). `make-short.sh` renders a guide's
thumbnail as its last step, so a fresh render always has one.

- **One playlist per series.** A guide's series is the number its id starts
  with (`07-…` and `6-member-…` are series 7 and 6), not the `series` text in
  its `shots.json`, which is spelt more than one way within a series. Each
  series needs an entry under `playlists`: the playlist's name, the short `tag`
  printed on its thumbnails, and a one-line description for its cover. The
  cover counts the guides in the series.
- **A thumbnail's title** is the guide's `title` unless `thumbnails` gives a
  shorter one. Two to four words read at phone size; longer titles are set
  smaller to fit three lines.
- **A thumbnail's picture** is the still of the guide's first shot from its
  last render (`build/<id>/stills/`), or of the shot named by `shot` under
  `thumbnails`. A guide not rendered on this machine gets the dashboard
  screenshot instead, with a warning.

Upload the thumbnail under the video's **Details → Thumbnail**, and the cover
under the playlist's edit page.

Type-check every capture spec and helper with the frontend's own compiler:

```bash
cd video-production && node ../node_modules/typescript-native/bin/tsc -p tsconfig.json
```

`tsconfig.json` carries the frontend's `@/` alias, JSX and Vite types, because
a spec that imports a frontend module (the scheduling settings defaults, say)
pulls in files that use all three.

## Placing videos in the documentation

Every video is placed in the docs and wiki pages it demonstrates, by the file
name its render produces: `<id>.mp4` for a guide or an overview, `<id>-vertical.mp4` for a
short (the file uploaded as a YouTube Short). Under each chosen heading sits an
empty marker pair, invisible on GitHub and on the docs site:

```text
<!-- video: 03-admin-15-id-cards.mp4 -->
<!-- /video -->
```

[`placements.json`](./placements.json) says which headings each video goes
under, and [`place_videos.py`](./place_videos.py) writes the markers, the
catalog at [`docs/VIDEOS.md`](../docs/VIDEOS.md) and the generated part of the
docs site's Videos page. The catalog opens with **Generated so far**, a
checklist of every rendered file by name, ticked once it has a YouTube link. Run it after adding a video or changing a placement:

```bash
python3 video-production/place_videos.py
```

Once a video is on YouTube, add a row to
[`youtube-links.csv`](./youtube-links.csv): the file name (or the bare id), and
the video's id or address. Running the script again fills every marker for that
file with a link, lists the link in the catalog, and embeds the video on the
docs site's Videos page. Any other tool can do the same: everything between a
`<!-- video: … -->` line and the next `<!-- /video -->` belongs to the marker.

`--check` changes nothing and exits 1 when a page, the catalog or the site page
is out of date. A placement whose heading is missing or appears twice in its
page is refused, so rename a heading and its placement together. The tests are
in `tests/` (`python -m pytest video-production/tests`).

## How it works

| Stage       | File                                                  | Produces                                              |
| ----------- | ----------------------------------------------------- | ----------------------------------------------------- |
| Narration   | `lib/narrate.py`, `lib/pronounce.py`, `lib/speech.py` | a checked WAV per shot and its length (Kokoro)        |
| Capture     | `shorts/<id>/capture.spec.ts` with `lib/recorder.ts`  | screencast frames and each shot's start time          |
| Overlays    | `lib/overlays.cjs`                                    | background, captions, callout and end card, from HTML |
| Compositing | `lib/compose.py`                                      | the two MP4s (ffmpeg), audio normalized to −14 LUFS   |
| Check       | `lib/transcribe.py`                                   | a timed transcript (faster-whisper)                   |

Two details that look removable and are not:

- **`--force-device-scale-factor`** in `playwright.config.ts`. Without it
  Chromium's screencast returns frames at CSS size (390×640) regardless of the
  context's scale factor, and the video is a soft upscale.
- **The two ffmpeg passes in `compose.py`**. Frames arrive only when the screen
  changes, so one can be held for several seconds. Fed straight into the
  overlay graph, that stalls ffmpeg's input scheduler indefinitely; normalizing
  to constant 30 fps first avoids it.

## Voice licensing

A synthetic voice is trained on recordings, and those recordings' licence
decides whether its output can be published. Check before adding one to
[`voices.txt`](./voices.txt), which pins each voice to a fixed revision and a
SHA-256.

| Voice                                                    | Training data                   | Usable here                                    |
| -------------------------------------------------------- | ------------------------------- | ---------------------------------------------- |
| `af_heart` (default)                                     | Kokoro: see below               | Yes                                            |
| `en_US-ljspeech-high`                                    | LJ Speech, public domain        | Yes                                            |
| `en_US-joe-medium`, `bryce`, `norman`, `john`, `kristin` | CC0 / public domain             | Yes, if added to `voices.txt`                  |
| `en_US-libritts_r-medium`                                | CC BY 4.0                       | Yes, with attribution in the video description |
| `en_US-lessac-*`                                         | Blizzard 2013, research licence | **No** — excludes any commercial use           |
| `en_US-ryan-*`, `hfc_*`                                  | CC BY-NC-SA 4.0                 | **No** — non-commercial                        |

`af_heart` is Kokoro's "Heart", which the owner chose for every video on
2026-12-27. Kokoro's model and voices are Apache-2.0. Its
[model card](https://huggingface.co/hexgrad/Kokoro-82M) says it was trained only
on public domain audio, audio under permissive licences, speech generated by
commercial voices, and two CC BY datasets: Koniwa (CC BY 3.0) and SIWIS
(CC BY 4.0).

The tools carry their own licences: Kokoro is Apache-2.0, Piper (`piper-tts`)
and the eSpeak NG library Kokoro falls back on for unknown words are
GPL-3.0-or-later, and faster-whisper is MIT. All run only on the machine making
a video; none is linked into or shipped with the application, whose licence is
unaffected.

The check uses the same speech model as `--check`, which has limits of its own:
it writes "Waivers" as "Wavers", and on a short line with no context it hears
"certs" as "search" every time, so a line can warn when the voice is fine. The
transcript of the full render, which has context, is the better judge.

## Piper voices

`VOICE=en_US-ljspeech-high make-short.sh <id>` renders in the voice used before
Kokoro. Piper randomizes every take slightly. `lib/narrate.py` runs it at half
the default noise, because at the default the LJ Speech voice dropped the H of
"Here's how" in about one take in eight. It slurs some pairings whatever the
take: "Tap Submit" reliably became "tax submit".

A word the voice cannot say at all, in any wording, gets a respelling. Put the
line as it should be heard in `say`, which captions nothing but is what the
check scores against, and the respelt line in `speak`, which is what the voice
reads. "Schedule" was the first: across five takes each, "Schedule" was
heard right once and "Sked-yool" four times, so 8H's line speaks the second.

When a respelling is not enough, give the sounds themselves in double square
brackets, in the phonetic letters the voice is built on. The voice reads British
letters with an American accent, so `ɑː` comes out with an R in it ("Nadia" was
heard as "Najar") and `ɒ` is the plain American "ah". Punctuation right
after the brackets is lost, and its pause with it, so put it inside, before a
space: `[[lˈɒɡ bˌʊk. ]] Install it free`. Use these in `speak` for new lines:

| Word        | In `speak`          | Without it, heard as |
| ----------- | ------------------- | -------------------- |
| The Logbook | `The [[lˈɒɡ bˌʊk]]` | "the logo"           |
| Nadia       | `[[nˈɒ diːə]]`      | "Najar"              |
| Nadia's     | `[[nˈɒdiːʌz]]`      | the same             |
| Ortiz's     | `[[ɔːɹtˈiːzᵻz]]`    | "or Tees'"           |
| written     | `[[ɹˈɪtn]]`         | "Ricken"             |

## Limitations

- The voice is synthetic. It is suited to short how-to clips, less
  so to the 20-minute deep dives.
- Scenes with nothing in the app to show (hardware, a terminal on another
  machine, a person on camera) need their own capture or a slide.
- Data comes from the E2E fixtures plus each short's mocks, so a screen that
  needs realistic volumes of records needs them mocked.
- Uploading to YouTube is manual.
