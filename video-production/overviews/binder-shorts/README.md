# The Binder's shorts

Eight shorts of 20 to 26 seconds and a 30-second cut of the 60-second ad, all
tall (1080×1920) with music and no narration. The Binder, the paper binder that
retires in [the 60-second ad](../ad-60-seconds), has one more bad day in each;
the app then does the same job. They are advertising, not lessons, so they belong
to no series and no lesson playlist.

| Folder              | The joke                                    | What the app shows                   |
| ------------------- | ------------------------------------------- | ------------------------------------ |
| `binder-1-hours`    | how many training hours does Kevin have?    | check-in, attendance, hours          |
| `binder-2-driver`   | 46 replies and no drivers                   | taking an open seat                  |
| `binder-3-coat`     | coffee on the list; Linda knew who has it   | who holds an item, and its history   |
| `binder-4-sheet`    | a dead flashlight, reported for four months | a failed truck check reaches someone |
| `binder-5-catch`    | what does it cost? what's the catch?        | what free and open source mean       |
| `binder-6-budget`   | everyone was just leaving                   | budget requests and their deadline   |
| `binder-7-school`   | a school visit on a napkin                  | outreach requests                    |
| `binder-8-alarms`   | how many smoke alarms? "a lot"              | Community Risk Reduction activities  |
| `binder-30-seconds` | the 60-second ad, cut                       | the same screens                     |

Each folder holds only its `shots.json`: the words, the scenes and how many beats
each lasts (128 a minute). The rest is shared.

| File              | What it does                                                            |
| ----------------- | ----------------------------------------------------------------------- |
| `shorts.js`       | the shorts' drawn scenes, made with the characters of the 60-second ad  |
| `render.mjs`      | draws moments to look at, and every frame                               |
| `music_shorts.py` | plays each joke's sounds and tune, then the drumline                    |
| `finish.py`       | joins frames and music at −14 LUFS                                      |
| `demo.sql`        | the demo department's extra data for the screens only these videos show |

## Rules for these videos

The rules in [the overview's README](../overview-home-page/README.md) apply. Also:

- The joke is on the binder, never on the people who kept it.
- The Shorts feed covers the bottom and the right edge with its own buttons, so
  the words stand at the top and nothing that matters is low in the frame.
- When a Short runs as an ad, YouTube lays a panel over it from about 50
  seconds, and the 60-second ad shows the address at 52. The cut shows it at 26.
- "The right person hears about it": a failed check tied to a shift tells that
  shift's officer in the app. Email is a setting, so the words do not promise it.
- "Reminders go out": budget owners are reminded 7 days and 1 day before the
  deadline unless the department changes it.

## Making them

The app screens are filmed with the overview's
[`capture.mjs`](../overview-home-page/capture.mjs). Follow its README, then run
this folder's `demo.sql` and these steps, which need no set clock:
`check`, `alert`, `outreach`, `alarms`, `budget`. Run `schedule` after `demo.sql`
too. Then, from this folder:

```bash
B=../../build/overviews
for short in binder-*/; do
  short=${short%/}
  node render.mjs $short frames tall 4
  ../../build/.venv/bin/python music_shorts.py $short $B/$short
  ../../build/.venv/bin/python finish.py $B/$short
done
```

`node render.mjs binder-1-hours still tall 1.5 9` draws two moments to look at
first. The titles and descriptions for YouTube are with the finished videos.
