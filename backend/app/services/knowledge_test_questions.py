"""The question-type layer of online knowledge tests.

Every type keeps its settings and answer key in one ``config`` dict (see
``app.schemas.knowledge_test.CONFIG_MODELS``). This module turns a stored
question into the frozen copy an attempt keeps (``snapshot_entry``), derives
from that copy what a member may see before submitting (``delivered``) and
what they may see after (``answer_key``), and checks each saved answer
against its question's shape (``clean_answer``).

The split between ``delivered`` and ``answer_key`` is the security boundary:
``delivered`` builds a fresh dict from an allow-list of each type's public
fields, so a key added to ``config`` later can never leak by default.
"""

from __future__ import annotations

import math
import random
import re
import uuid
from typing import Any, Optional

from app.schemas.knowledge_test import (
    CHOICE_TYPES,
    HIGHLIGHT_MARK,
    MAX_OPTIONS,
    QuestionWrite,
)
from app.utils.safe_formula import FormulaError, evaluate_formula

# Types an officer must grade by hand: the attempt waits in pending review.
MANUAL_TYPES = frozenset({"open_ended", "file_upload"})
# Types whose answer is a member's free text.
_WORD = re.compile(r"\S+")
# A period inside a number ("1.75 inch") does not end a sentence.
_SENTENCE = re.compile(r"(?:[^.!?\n]|(?<=\d)\.(?=\d))+[.!?]*")
_TOKEN = re.compile(r"\{\{\s*([A-Za-z0-9_-]{1,36})\s*\}\}")
MAX_TEXT_ANSWER = 20000


class AnswerError(ValueError):
    """A saved answer does not fit its question."""


def is_single_choice(question_type: str, config: Optional[dict]) -> bool:
    if question_type in ("single_choice", "true_false"):
        return True
    return question_type == "image_based" and not (config or {}).get("multiple")


# ------------------------------------------------------------ authoring


def question_fields(data: QuestionWrite) -> dict[str, Any]:
    """The model fields a validated ``QuestionWrite`` stores."""
    options = [
        {
            "id": o.id or uuid.uuid4().hex[:12],
            "text": o.text.strip(),
            **({"image_url": o.image_url} if o.image_url else {}),
        }
        for o in data.options
    ]
    correct = [opt["id"] for opt, o in zip(options, data.options) if o.correct]
    return {
        "prompt": data.prompt.strip(),
        "question_type": data.question_type,
        "options": options,
        "correct_option_ids": correct,
        "config": data.config or {},
        "explanation": (data.explanation or "").strip() or None,
        "points": data.points,
        "active": data.active,
        "scenario_position": data.scenario_position,
        "scoring_mode": data.scoring_mode,
        "locked_progression": data.locked_progression,
        "image_url": data.image_url,
    }


def admin_view(q: Any) -> dict[str, Any]:
    """A stored question in the officer's (``QuestionAdmin``) shape."""
    correct = set(q.correct_option_ids or [])
    return {
        "id": q.id,
        "test_id": q.test_id,
        "bank_id": q.bank_id,
        "prompt": q.prompt,
        "question_type": q.question_type,
        "options": [
            {
                "id": o["id"],
                "text": o["text"],
                "correct": o["id"] in correct,
                "image_url": o.get("image_url"),
            }
            for o in (q.options or [])
        ],
        "config": q.config or {},
        "explanation": q.explanation,
        "points": q.points,
        "sort_order": q.sort_order,
        "active": q.active,
        "category_id": q.category_id,
        "scenario_id": q.scenario_id,
        "scenario_position": q.scenario_position or 0,
        "scoring_mode": q.scoring_mode,
        "locked_progression": bool(q.locked_progression),
        "image_url": q.image_url,
    }


# ------------------------------------------------------------ snapshot


def highlight_units(passage: str, unit: str) -> tuple[str, list[dict], list[str]]:
    """Split a marked passage into selectable units.

    Returns the passage with its ``[[ ]]`` marks removed, the units (id, text
    and character offsets into that clean passage) and the ids of the units
    that overlap a marked span.
    """
    clean_parts: list[str] = []
    targets: list[tuple[int, int]] = []
    cursor = 0
    length = 0
    for match in HIGHLIGHT_MARK.finditer(passage):
        before = passage[cursor : match.start()]
        clean_parts.append(before)
        length += len(before)
        inner = match.group(1)
        targets.append((length, length + len(inner)))
        clean_parts.append(inner)
        length += len(inner)
        cursor = match.end()
    clean_parts.append(passage[cursor:])
    clean = "".join(clean_parts)
    pattern = _WORD if unit == "word" else _SENTENCE
    units: list[dict] = []
    target_ids: list[str] = []
    for i, m in enumerate(pattern.finditer(clean)):
        text = m.group(0)
        start = m.start() + (len(text) - len(text.lstrip()))
        end = m.end() - (len(text) - len(text.rstrip()))
        if start >= end:
            continue
        unit_id = f"u{i}"
        units.append(
            {"id": unit_id, "text": clean[start:end], "start": start, "end": end}
        )
        if any(start < t_end and t_start < end for t_start, t_end in targets):
            target_ids.append(unit_id)
    return clean, units, target_ids


def _draw_value(var: dict, rng: random.Random) -> float:
    decimals = int(var.get("decimals") or 0)
    low, high = float(var["min"]), float(var["max"])
    if decimals == 0:
        return float(rng.randint(math.ceil(low), math.floor(high)))
    return round(rng.uniform(low, high), decimals)


def _format_number(value: float) -> str:
    return str(int(value)) if float(value).is_integer() else repr(round(value, 6))


def _calculated(config: dict, rng: random.Random) -> tuple[dict, float]:
    """Draw a calculated question's values and its expected answer.

    A draw the formula cannot evaluate (a zero divisor, say) is redrawn a few
    times; the author's form already proved the range's ends and middle work.
    """
    last_error: Optional[FormulaError] = None
    for _ in range(20):
        values = {v["name"]: _draw_value(v, rng) for v in config["variables"]}
        try:
            return values, evaluate_formula(config["formula"], values)
        except FormulaError as e:
            last_error = e
    raise last_error or FormulaError("The formula cannot be evaluated")


def snapshot_entry(
    q: Any,
    *,
    scenario: Any = None,
    default_scoring_mode: str,
    rng: random.Random,
    shuffle: bool,
) -> dict[str, Any]:
    """Freeze one question for an attempt: the order it shows things in, its
    key, any drawn values, and the scoring mode in force."""
    qtype = q.question_type
    config = dict(q.config or {})
    prompt = q.prompt
    options = [dict(o) for o in (q.options or [])]
    if qtype in CHOICE_TYPES and shuffle and qtype != "true_false":
        rng.shuffle(options)

    def shuffled(items: list) -> list:
        items = [dict(i) for i in items]
        rng.shuffle(items)
        return items

    if qtype == "matching":
        config["responses"] = shuffled(config["responses"])
    elif qtype == "ordering":
        display = shuffled(config["items"])
        # Never hand over a list already in the right order. Not for two
        # items: always swapping them would hand over the answer instead.
        if len(display) > 2 and [i["id"] for i in display] == [
            i["id"] for i in config["items"]
        ]:
            display = display[1:] + display[:1]
        config["display_items"] = display
    elif qtype == "categorization":
        config["items"] = shuffled(config["items"])
    elif qtype == "image_labeling":
        config["labels"] = shuffled(config["labels"])
    elif qtype == "inline_dropdown" and shuffle:
        config["dropdowns"] = [
            {**d, "options": shuffled(d["options"])} for d in config["dropdowns"]
        ]
    elif qtype == "calculated_numeric":
        values, expected = _calculated(config, rng)
        config["values"] = values
        config["expected"] = expected
        prompt = _TOKEN.sub(
            lambda m: (
                _format_number(values[m.group(1)])
                if m.group(1) in values
                else m.group(0)
            ),
            prompt,
        )
    elif qtype == "highlight_text":
        clean, units, targets = highlight_units(config["passage"], config["unit"])
        config["clean_passage"] = clean
        config["units"] = units
        config["target_unit_ids"] = targets

    entry: dict[str, Any] = {
        "id": q.id,
        "prompt": prompt,
        "question_type": qtype,
        "options": [
            {
                "id": o["id"],
                "text": o["text"],
                **({"image_url": o["image_url"]} if o.get("image_url") else {}),
            }
            for o in options
        ],
        "correct_option_ids": list(q.correct_option_ids or []),
        "config": config,
        "image_url": q.image_url,
        "explanation": q.explanation,
        "points": float(q.points or 1),
        "scoring_mode": q.scoring_mode or default_scoring_mode,
        "locked_progression": bool(q.locked_progression),
        "category_id": q.category_id,
    }
    if scenario is not None:
        entry["scenario"] = {
            "id": scenario.id,
            "title": scenario.title,
            "narrative": scenario.narrative,
            "image_url": scenario.image_url,
            "locked": bool(scenario.locked_progression),
        }
    return entry


# ------------------------------------------------------------ delivery


def _items(items: list, *fields: str) -> list[dict]:
    keep = ("id", "text") + fields
    return [{k: i[k] for k in keep if k in i} for i in items]


def public_config(entry: dict) -> dict[str, Any]:
    """What a member may see of a question's config before submitting."""
    qtype = entry["question_type"]
    c = entry.get("config") or {}
    if qtype == "image_based":
        return {"multiple": bool(c.get("multiple"))}
    if qtype == "rating_scale":
        return {
            k: c.get(k)
            for k in ("min", "max", "step", "min_label", "max_label", "graded")
        }
    if qtype in ("open_ended", "short_text"):
        return {"max_length": c.get("max_length")}
    if qtype == "matching":
        return {
            "premises": _items(c["premises"]),
            "responses": _items(c["responses"]),
        }
    if qtype == "ordering":
        return {"items": _items(c.get("display_items") or c["items"])}
    if qtype == "fill_in_blank":
        return {"blanks": [{"id": b["id"]} for b in c["blanks"]]}
    if qtype == "numeric":
        return {"unit": c.get("unit")}
    if qtype == "hotspot":
        return {"max_clicks": c.get("max_clicks") or len(c["regions"])}
    if qtype == "categorization":
        return {"categories": _items(c["categories"]), "items": _items(c["items"])}
    if qtype == "options_grid":
        return {"rows": _items(c["rows"]), "columns": _items(c["columns"])}
    if qtype == "calculated_numeric":
        return {
            "unit": c.get("unit"),
            "answer_decimals": c.get("answer_decimals"),
            "values": dict(c.get("values") or {}),
        }
    if qtype == "image_labeling":
        return {
            "zones": [
                {k: z[k] for k in ("id", "x", "y", "width", "height")}
                for z in c["zones"]
            ],
            "labels": _items(c["labels"]),
        }
    if qtype == "inline_dropdown":
        return {
            "dropdowns": [
                {"id": d["id"], "options": _items(d["options"])} for d in c["dropdowns"]
            ]
        }
    if qtype == "highlight_text":
        return {
            "passage": c.get("clean_passage", ""),
            "unit": c.get("unit"),
            "units": [dict(u) for u in c.get("units") or []],
        }
    if qtype == "file_upload":
        return {
            "accepted_kinds": list(c.get("accepted_kinds") or []),
            "max_files": c.get("max_files", 1),
        }
    return {}


def delivered(entry: dict, *, locked: bool = False) -> dict[str, Any]:
    """A snapshot entry as a member sitting the test receives it."""
    out: dict[str, Any] = {
        "id": entry["id"],
        "prompt": entry["prompt"],
        "question_type": entry["question_type"],
        "options": [dict(o) for o in entry.get("options") or []],
        "points": entry.get("points", 1.0),
        "config": public_config(entry),
        "image_url": entry.get("image_url"),
        "locked_progression": bool(entry.get("locked_progression")),
        "locked": locked,
    }
    if entry.get("scenario"):
        out["scenario"] = dict(entry["scenario"])
    return out


def answer_key(entry: dict) -> dict[str, Any]:
    """The answer key shown once answers may be revealed."""
    qtype = entry["question_type"]
    c = entry.get("config") or {}
    if qtype in MANUAL_TYPES:
        return {"rubric": c.get("rubric")}
    if qtype == "rating_scale":
        return {k: c.get(k) for k in ("graded", "target", "accept_min", "accept_max")}
    if qtype == "short_text":
        return {"accepted_answers": list(c.get("accepted_answers") or [])}
    if qtype == "matching":
        return {"pairs": dict(c["pairs"])}
    if qtype == "ordering":
        return {"order": [i["id"] for i in c["items"]]}
    if qtype == "fill_in_blank":
        return {"blanks": {b["id"]: list(b["accepted_answers"]) for b in c["blanks"]}}
    if qtype == "numeric":
        return {k: c.get(k) for k in ("answer", "tolerance", "tolerance_type", "unit")}
    if qtype == "hotspot":
        return {"regions": [dict(r) for r in c["regions"]]}
    if qtype == "categorization":
        return {"items": {i["id"]: i["category_id"] for i in c["items"]}}
    if qtype == "options_grid":
        return {"rows": {r["id"]: r["column_id"] for r in c["rows"]}}
    if qtype == "calculated_numeric":
        return {
            "answer": round(
                float(c.get("expected", 0)), int(c.get("answer_decimals", 2))
            ),
            "tolerance": c.get("tolerance"),
            "tolerance_type": c.get("tolerance_type"),
            "unit": c.get("unit"),
        }
    if qtype == "image_labeling":
        return {"zones": {z["id"]: z["label_id"] for z in c["zones"]}}
    if qtype == "inline_dropdown":
        return {"dropdowns": {d["id"]: d["correct_option_id"] for d in c["dropdowns"]}}
    if qtype == "highlight_text":
        return {"unit_ids": list(c.get("target_unit_ids") or [])}
    return {}


# ------------------------------------------------------------ answers


def _ids_map(raw: Any, keys: set[str], values: set[str], what: str) -> dict:
    if not isinstance(raw, dict):
        raise AnswerError(f"Answer the {what} as an object of id pairs")
    out = {}
    for k, v in raw.items():
        if v is None or v == "":
            continue
        if k not in keys or not isinstance(v, str) or v not in values:
            raise AnswerError(f"An answer refers to a {what} not on this question")
        out[k] = v
    return out


def _number(raw: Any) -> float:
    if isinstance(raw, bool) or not isinstance(raw, (int, float, str)):
        raise AnswerError("Answer with a number")
    try:
        value = float(raw)
    except ValueError:
        raise AnswerError("Answer with a number") from None
    if math.isnan(value) or math.isinf(value) or abs(value) > 1e15:
        raise AnswerError("Answer with a number")
    return value


def _text(raw: Any, limit: int) -> str:
    if not isinstance(raw, str):
        raise AnswerError("Answer with text")
    if len(raw) > min(limit, MAX_TEXT_ANSWER):
        raise AnswerError("Answer is too long")
    return raw


def clean_answer(entry: dict, raw: Any) -> Any:
    """``raw`` checked against the question's shape; None for no answer.

    Raises :class:`AnswerError` for an answer that cannot belong to the
    question (an option it does not have, the wrong shape, out of range).
    """
    if raw is None or raw == "" or raw == [] or raw == {}:
        return None
    qtype = entry["question_type"]
    c = entry.get("config") or {}
    if qtype in CHOICE_TYPES:
        if isinstance(raw, str):
            raw = [raw]
        if not isinstance(raw, list) or not all(isinstance(p, str) for p in raw):
            raise AnswerError("Answer with option ids")
        picks = list(dict.fromkeys(raw))
        valid = {o["id"] for o in entry.get("options") or []}
        if len(picks) > MAX_OPTIONS or any(p not in valid for p in picks):
            raise AnswerError("An answer refers to an option not on this question")
        if is_single_choice(qtype, c) and len(picks) > 1:
            raise AnswerError("Choose one option for this question")
        return picks
    if qtype == "rating_scale":
        value = _number(raw)
        if not c["min"] <= value <= c["max"]:
            raise AnswerError("The rating is off the scale")
        return value
    if qtype in ("open_ended", "short_text"):
        return _text(raw, int(c.get("max_length") or MAX_TEXT_ANSWER)).strip() or None
    if qtype == "matching":
        return (
            _ids_map(
                raw,
                {p["id"] for p in c["premises"]},
                {r["id"] for r in c["responses"]},
                "match",
            )
            or None
        )
    if qtype == "ordering":
        valid = {i["id"] for i in c["items"]}
        if (
            not isinstance(raw, list)
            or any(not isinstance(i, str) or i not in valid for i in raw)
            or len(set(raw)) != len(raw)
        ):
            raise AnswerError("Answer with each step's id once, in order")
        return list(raw)
    if qtype == "fill_in_blank":
        if not isinstance(raw, dict):
            raise AnswerError("Answer each blank by its id")
        ids = {b["id"] for b in c["blanks"]}
        out = {}
        for k, v in raw.items():
            if k not in ids:
                raise AnswerError("An answer refers to a blank not on this question")
            text = _text(v, 200).strip() if v is not None else ""
            if text:
                out[k] = text
        return out or None
    if qtype in ("numeric", "calculated_numeric"):
        return _number(raw)
    if qtype == "hotspot":
        limit = int(c.get("max_clicks") or len(c["regions"]))
        if not isinstance(raw, list) or len(raw) > limit:
            raise AnswerError(f"Place at most {limit} clicks")
        clicks = []
        for point in raw:
            if not isinstance(point, dict):
                raise AnswerError("A click is an {x, y} point")
            x, y = _number(point.get("x")), _number(point.get("y"))
            if not (0 <= x <= 1 and 0 <= y <= 1):
                raise AnswerError("A click is off the image")
            clicks.append({"x": x, "y": y})
        return clicks
    if qtype == "categorization":
        return (
            _ids_map(
                raw,
                {i["id"] for i in c["items"]},
                {k["id"] for k in c["categories"]},
                "category",
            )
            or None
        )
    if qtype == "options_grid":
        return (
            _ids_map(
                raw,
                {r["id"] for r in c["rows"]},
                {k["id"] for k in c["columns"]},
                "grid cell",
            )
            or None
        )
    if qtype == "image_labeling":
        placed = _ids_map(
            raw,
            {z["id"] for z in c["zones"]},
            {lbl["id"] for lbl in c["labels"]},
            "label",
        )
        if len(set(placed.values())) != len(placed):
            raise AnswerError("Each label can be placed once")
        return placed or None
    if qtype == "inline_dropdown":
        if not isinstance(raw, dict):
            raise AnswerError("Answer each dropdown by its id")
        options = {d["id"]: {o["id"] for o in d["options"]} for d in c["dropdowns"]}
        out = {}
        for k, v in raw.items():
            if v is None or v == "":
                continue
            if k not in options or not isinstance(v, str) or v not in options[k]:
                raise AnswerError("An answer refers to an option not on this question")
            out[k] = v
        return out or None
    if qtype == "highlight_text":
        valid = {u["id"] for u in c.get("units") or []}
        if not isinstance(raw, list) or any(
            not isinstance(u, str) or u not in valid for u in raw
        ):
            raise AnswerError("An answer refers to a passage unit that does not exist")
        return list(dict.fromkeys(raw))
    raise AnswerError("This question is not answered here")
