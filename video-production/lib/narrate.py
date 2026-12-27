"""Synthesize each shot's narration, checking every take.

Usage: python narrate.py <short-dir> <build-dir> <voice.pt | voice.onnx>

A .pt voice is Kokoro's, and needs kokoro-v1_0.pth and config.json beside it.
A .onnx voice is Piper's, with its .onnx.json beside it.

Writes <build-dir>/audio/<shot-id>.wav and audio/durations.json, which the
capture reads to hold each shot for as long as its line takes to say.

Kokoro reads "say", with the words in pronunciations.json said as listed there,
and says a line the same way every time, so one take is all it gets. "speak" is
a respelling for Piper's ear and is ignored. A "d" before a pause is softened
(soften.py).

Piper randomizes every take, and a take now and then slurs a word: "Tap
Submit" came out as "tax submit", "expired" as "expire". So each line is
transcribed as soon as it is spoken and re-taken until the transcript matches
the script, keeping the closest take if none does.
"""

import json
import sys
import wave
from collections.abc import Callable
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
import pronounce
from soften import soften_final_d
from speech import decode, load_model, match

KOKORO_RATE = 24000

# A touch quicker than Piper's default reads better against quick cuts. The
# noise settings are half Piper's defaults: at the defaults LJSpeech dropped
# the H of "Here's how" in about one take in eight ("Ears how").
PIPER_SYNTHESIS = {
    "length_scale": 0.92,
    "noise_scale": 0.333,
    "noise_w_scale": 0.333,
}
PIPER_TAKES = 6
GOOD_ENOUGH = 1.0  # every word heard as written
WARN_BELOW = 0.9


def piper(voice_path: Path) -> Callable[[dict, Path], None]:
    from piper import PiperVoice
    from piper.config import SynthesisConfig

    voice = PiperVoice.load(str(voice_path))
    config = SynthesisConfig(**PIPER_SYNTHESIS)

    def speak(shot: dict, path: Path) -> None:
        with wave.open(str(path), "wb") as w:
            # "speak", when given, is what the voice reads: a respelling of
            # a word it garbles. The take is still scored against "say".
            voice.synthesize_wav(shot.get("speak", shot["say"]), w, syn_config=config)

    return speak


def kokoro(voice_path: Path) -> Callable[[dict, Path], None]:
    from kokoro import KModel, KPipeline

    repo = "hexgrad/Kokoro-82M"
    # Both files are named, so nothing is fetched outside make-short.sh's
    # pinned, checksummed downloads.
    model = KModel(
        repo_id=repo,
        config=str(voice_path.with_name("config.json")),
        model=str(voice_path.with_name("kokoro-v1_0.pth")),
    ).eval()
    # A voice's first letter is its accent: "a" American, "b" British.
    pipeline = KPipeline(lang_code=voice_path.name[0], repo_id=repo, model=model)
    words = pronounce.load()

    def speak(shot: dict, path: Path) -> None:
        text = pronounce.mark_up(shot["say"], words)
        # A long line comes back in pieces, split between sentences.
        audio = np.concatenate(
            [
                soften_final_d(r.audio.numpy(), r.tokens or [], KOKORO_RATE)
                for r in pipeline(text, voice=str(voice_path))
            ]
        )
        with wave.open(str(path), "wb") as w:
            w.setnchannels(1)
            w.setsampwidth(2)
            w.setframerate(KOKORO_RATE)
            w.writeframes((np.clip(audio, -1, 1) * 32767).astype("<i2").tobytes())

    return speak


def main(short_dir: Path, build_dir: Path, voice_path: Path) -> None:
    shots = json.loads((short_dir / "shots.json").read_text(encoding="utf-8"))["shots"]
    out = build_dir / "audio"
    out.mkdir(parents=True, exist_ok=True)
    if voice_path.suffix == ".pt":
        speak, max_takes = kokoro(voice_path), 1
    else:
        speak, max_takes = piper(voice_path), PIPER_TAKES
    model = load_model()

    durations = {}
    unclear = []
    for shot in shots:
        path = out / f"{shot['id']}.wav"
        take = out / f"{shot['id']}.take.wav"
        best = -1.0
        best_heard = ""
        for n in range(1, max_takes + 1):
            speak(shot, take)
            segments, _ = model.transcribe(decode(str(take)))
            heard = " ".join(s.text.strip() for s in segments)
            score = match(shot["say"], heard)
            if score > best:
                best = score
                take.replace(path)
                best_heard = heard
            if best >= GOOD_ENOUGH:
                break
        take.unlink(missing_ok=True)
        print(f"  {shot['id']}: {best:.2f} after {n} take(s)  heard: {best_heard}")
        if best < WARN_BELOW:
            unclear.append(shot["id"])
        with wave.open(str(path)) as w:
            durations[shot["id"]] = round(w.getnframes() / w.getframerate(), 3)

    (out / "durations.json").write_text(
        json.dumps(durations, indent=2), encoding="utf-8"
    )
    if unclear:
        print(
            f"WARNING: no clear take of {', '.join(unclear)}; "
            "consider rewording those lines in shots.json",
            file=sys.stderr,
        )


if __name__ == "__main__":
    if len(sys.argv) != 4:
        sys.exit(__doc__)
    main(Path(sys.argv[1]), Path(sys.argv[2]), Path(sys.argv[3]))
