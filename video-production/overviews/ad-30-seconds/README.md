# The 30-second ad

A fast, loud advertisement for The Logbook: big words and app screens cut to the
beat, with no narration. It reads with the sound off, because every word is on
screen. Two files come out of it: `ad-30-seconds.mp4` (16:9) for YouTube and the
website, and `ad-30-seconds-tall.mp4` (9:16) for Shorts, Reels and stories.

| File                | What it does                                              |
| ------------------- | --------------------------------------------------------- |
| `shots.json`        | the script: each shot's words, app screens and beats      |
| `stage.js`          | the picture at any moment, wide or tall                   |
| `music.py`          | the tune, the whooshes and the hits, from the same beats  |
| `music_drumline.py` | the other tune: drumline, piano and horns, with no synth  |
| `render.mjs`        | draws stills, the thumbnail and every frame (60 a second) |
| `finish.py`         | joins frames and music (−14 LUFS)                         |

The commands `render.mjs` takes are in `../../lib/ad.mjs`, and `finish.py` joins with
`../../lib/join_ad.py`. [`../ad-60-seconds`](../ad-60-seconds/README.md) uses both, and
this ad's `stage.js` and drumline tune, so draw a few of its stills after changing them.

Changing a word or a shot's length in `shots.json` moves the picture and the
music together. A shot starts on a whole beat, and `logo`, the last `claim` and
`close` start on a bar (a multiple of 4), where the tune changes.

The app screens are the stills filmed for
[`../overview-home-page`](../overview-home-page/README.md), so film those first.
That video's rules about what never to say or show apply here too. `crop` is the
part of a still to show: left, top and width in page pixels.

A shot may also set `swap`, the beat its second screen appears on (2 unless set);
`moved`, how many page pixels lower the second screen holds the same thing;
`height`, for a shorter or taller picture on the tall ad; and, on a `claim`,
`behind`, a still to dim behind the words. A `|` in a feature's name starts a new line.

Only the logo and the closing address flash white, 22 seconds apart. More than three
flashes in a second can harm a viewer with photosensitive epilepsy.

There are two tunes to choose from. For the drumline one, run `music_drumline.py` in
place of `music.py` and add `drumline` to the end of the `finish.py` command; it
writes `ad-30-seconds-drumline.mp4` and `ad-30-seconds-tall-drumline.mp4`.

## Rendering

From `video-production/overviews/ad-30-seconds/`, with the tools the overview's
README lists:

```bash
B=../../build/overviews/ad-30-seconds
node render.mjs still wide 5 11        # look at any moment first
../../build/.venv/bin/python music.py $B
node render.mjs thumbnail
for format in wide tall; do
  node render.mjs frames $format
  ../../build/.venv/bin/python finish.py $B $format
done
```
