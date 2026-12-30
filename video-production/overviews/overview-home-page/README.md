# The two-minute overview

`overview-home-page.mp4` introduces The Logbook to a chief or president who has
never seen it. It plays on the home page of thelogbook.us. It is not a lesson,
so it belongs to no series and no lesson playlist.

It is made differently from the shorts and guides, because it shows one evening
in one department and every number has to follow from the last: the screens are
stills of the real app over the seeded demo department, and a camera moves over
them. Changing a zoom, a caption or a pause never needs the app again.

| File          | What it does                                                          |
| ------------- | --------------------------------------------------------------------- |
| `shots.json`  | the narration, line by line, and how each line is split into captions |
| `demo.sql`    | shapes the seeded demo department for the story                       |
| `capture.mjs` | films the app: the stills and where things are on them                |
| `timing.py`   | finds when each word is said                                          |
| `stage.js`    | the picture at any moment: camera, drawn scenes, captions             |
| `render.mjs`  | draws stills, the thumbnail and every frame                           |
| `music.py`    | writes and plays the background music, timed to the scenes            |
| `finish.py`   | joins frames, narration, music (−14 LUFS) and captions into MP4, SRT  |

Everything lands in `video-production/build/overviews/overview-home-page/`.

## Rules for this video

- Never say or show: incident reporting as a feature (it is planned), "HIPAA
  compliant" or "certified", a competitor's name, customer counts or
  testimonials, time or money saved, or a price for support.
- The app's page footer says "HIPAA-aware": keep the camera above it.
- The check-in code is a decoy. `capture.mjs` swaps the real one before filming.

## Filming the app again

Use a throwaway database. From the repository root, start the demo stack
(`scripts/screenshots/dev_env.sh`), fill it (`bootstrap_demo.py`, then
`seed_demo_data.py`), and shape it:

```bash
mariadb --default-character-set=utf8mb4 intranet_db \
  < video-production/overviews/overview-home-page/demo.sql
```

Set `SCREENSHOT_ADMIN_PASSWORD`, `SCREENSHOT_MEMBER_PASSWORD` and
`SCREENSHOT_TOTP_FILE` (the `admin-totp.env` the bootstrap wrote), then run the
steps in this order. The drill runs from 7 to 9 PM, so the backend's clock is
moved with [libfaketime](https://github.com/wolfcw/libfaketime) between them
(`FAKETIME="@2026-12-22 23:56:00" FAKETIME_DONT_FAKE_MONOTONIC=1 TZ=UTC`); the
browser follows the server's clock by itself.

| Backend clock (Eastern) | `node capture.mjs …`                         |
| ----------------------- | -------------------------------------------- |
| any time before 7 PM    | `create`                                     |
| 6:56 PM                 | `checkin`, then `before`                     |
| 9:03 PM                 | `finalize`, `dashboard`, `records`, `matrix` |
| any time that day       | `schedule`                                   |

`check`, `alert`, `outreach`, `alarms` and `budget` film more screens for
[the Binder's shorts](../binder-shorts/README.md), which need that folder's own
`demo.sql` first. The overview does not use them.

Clear `users.mfa_last_timestep` before setting the clock back, or the sign-in
code is refused as already used.

## Rendering

`make-short.sh` installs the Python environment the first time any video is
made. This video is still read by the older Piper voice, so make any short once
with `VOICE=en_US-ljspeech-high` to download it. Then, from `video-production/`:

```bash
B=build/overviews/overview-home-page
build/.venv/bin/python lib/narrate.py overviews/overview-home-page $B build/voices/en_US-ljspeech-high.onnx
build/.venv/bin/python overviews/overview-home-page/timing.py overviews/overview-home-page $B
cd overviews/overview-home-page
node render.mjs still 20 60          # look at any moment first
node render.mjs thumbnail
node render.mjs plan
../../build/.venv/bin/python music.py ../../$B
node render.mjs frames 3
../../build/.venv/bin/python finish.py ../../$B
```

## Music

The tune is written in `music.py` for this video, so it can go on YouTube and the
website with no license to buy, no credit to give and no one else's recording for
a copyright check to match. FluidSynth plays it on the FluidR3 instruments, which
are MIT licensed: `apt install fluidsynth fluid-soundfont-gm`, or pass another
`.sf2` file as the second argument.

It follows `plan.json`: the band comes in with the logo, thins out under the
drill, returns for "your department owns all of it", and ends on a struck chord.
Run it again after anything changes the timing. `MUSIC_BELOW` in `finish.py` sets
how loud it is; at 6 the speech check began to mishear words, at 8 it did not.
