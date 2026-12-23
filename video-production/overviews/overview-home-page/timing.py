"""When each word of the narration is said, and when each caption shows.

Usage: python timing.py <overview-dir> <build-dir>

Reads the narration lib/narrate.py recorded and writes <build-dir>/timing.json.
stage.js starts what it shows on the word that names it, and the captions
(burned in and .srt) change with the voice.
"""

import json
import re
import sys
from difflib import SequenceMatcher
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "lib"))
from speech import decode, load_model


def plain(word: str) -> str:
    return re.sub(r"[^a-z0-9]", "", word.lower())


def word_starts(said: list[str], heard: list, duration: float) -> list[float]:
    """The start of every scripted word, from the words the model heard.

    A word it heard differently sits between its matched neighbours.
    """
    known = {}
    blocks = SequenceMatcher(
        a=[plain(w) for w in said],
        b=[plain(w.word) for w in heard],
        autojunk=False,
    ).get_matching_blocks()
    for block in blocks:
        for n in range(block.size):
            known[block.a + n] = heard[block.b + n].start
    known.setdefault(0, heard[0].start if heard else 0.0)
    known[len(said)] = duration
    at = sorted(known)
    starts = []
    for index in range(len(said)):
        if index in known:
            starts.append(known[index])
            continue
        left = max(k for k in at if k < index)
        right = min(k for k in at if k > index)
        share = (index - left) / (right - left)
        starts.append(known[left] + share * (known[right] - known[left]))
    return [round(s, 3) for s in starts]


def main(overview: Path, build: Path) -> None:
    shots = json.loads((overview / "shots.json").read_text(encoding="utf-8"))["shots"]
    durations = json.loads((build / "audio" / "durations.json").read_text())
    model = load_model()
    timing = {}
    for shot in shots:
        said = shot["say"].split()
        captioned = " ".join(shot["captions"])
        if captioned.split() != said:
            sys.exit(f"{shot['id']}: the captions do not add up to the narration")
        audio = decode(str(build / "audio" / f"{shot['id']}.wav"))
        segments, _ = model.transcribe(audio, word_timestamps=True)
        heard = [word for segment in segments for word in segment.words]
        duration = durations[shot["id"]]
        starts = word_starts(said, heard, duration)
        captions = []
        index = 0
        for text in shot["captions"]:
            start = starts[index]
            index += len(text.split())
            # What the voice has to spell out is written the usual way.
            for spoken, written in shot.get("write", []):
                text = text.replace(spoken, written)
            captions.append({"text": text, "start": start})
        timing[shot["id"]] = {
            "duration": duration,
            "words": [[w, s] for w, s in zip(said, starts)],
            "captions": captions,
        }
    (build / "timing.json").write_text(
        json.dumps(timing, indent=1, ensure_ascii=False), encoding="utf-8"
    )


if __name__ == "__main__":
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    main(Path(sys.argv[1]), Path(sys.argv[2]))
