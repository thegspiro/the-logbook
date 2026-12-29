# The 60-second ad: The Binder retires

A comedy, in the way of a Super Bowl ad. The Binder, a battered paper binder that every
department has, gets a send-off; The Logbook is the new guy. There is no narration:
every word is on screen, so it reads with the sound off. Two files come out of it:
`ad-60-seconds.mp4` (16:9) for YouTube and the website, and `ad-60-seconds-tall.mp4`
(9:16) for Shorts, Reels and stories.

| File         | What it does                                                     |
| ------------ | ---------------------------------------------------------------- |
| `shots.json` | the script: each shot's words, app screens and beats             |
| `story.js`   | the drawn scenes: The Binder, his places and his friends         |
| `music.py`   | a lone piano, then the drumline, and every joke's sound          |
| `render.mjs` | draws stills, the thumbnail and every frame (`../../lib/ad.mjs`) |
| `finish.py`  | joins frames and music                                           |

The app's half comes from [`../ad-30-seconds`](../ad-30-seconds/README.md): its
`stage.js` draws every kind of shot that `story.js` does not, and `music_drumline.py`
gives the tune. That README's rules on beats, flashes and what never to say apply here.
The app screens are the stills filmed for
[`../overview-home-page`](../overview-home-page/README.md), so film those first.

The joke is on the binder, never on the people who kept it: he retires, and he is
thanked. It is a retirement and must not come to look like a funeral or a line-of-duty
ceremony. Linda, Kevin and Station 2 are made up.

The timings inside a scene (the coffee, the torch, the page turns) are written in
`story.js` in beats from the start of the shot, and `music.py` puts its sounds on the
same ones. Change both together.

## Rendering

From `video-production/overviews/ad-60-seconds/`, with the tools the overview's README
lists and two free fonts, `apt install fonts-ebgaramond fonts-yusei-magic`:

```bash
B=../../build/overviews/ad-60-seconds
node render.mjs still wide 5.7 14.2    # look at any moment first
../../build/.venv/bin/python music.py $B
node render.mjs thumbnail
for format in wide tall; do
  node render.mjs frames $format
  ../../build/.venv/bin/python finish.py $B $format
done
```
