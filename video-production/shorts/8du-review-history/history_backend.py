"""The backend's own answers for short 8DU, printed as JSON.

Run by capture.spec.ts with one JSON request on stdin and one JSON answer on
stdout:

    ["grade", {<form key>: <definition>}, [[<form key>, <evaluator content>], ...]]
        -> {"definitions": {<form key>: <definition as validated>},
            "overall": [<standing_overall of each review>, ...]}
    ["check", [[<schema>, <body>], ...]]
        -> {"problems": [...]}

``grade`` validates each form as TemplateDefinition and each evaluator's part
as PartContent, and words each review's result with ``standing_overall``, the
one definition the Last review panel, the conduct list and the history share.
``check`` validates each served body against the response schema it stands in
for (``EvaluationDetail``, or ``ReviewHistory`` for the list the history
endpoint answers with) and names any key the schema would drop.
"""

import json
import sys
from pathlib import Path
from typing import Any, List

# Run with -I, so the backend is put on the path here rather than by PYTHONPATH.
sys.path.insert(0, str(Path(__file__).resolve().parents[3] / "backend"))


def extra_keys(sent: Any, kept: Any, path: str = "") -> List[str]:
    """Keys in ``sent`` that the schema's own dump of it does not carry."""
    if isinstance(sent, dict) and isinstance(kept, dict):
        found = [f"{path}.{k}" for k in sent if k not in kept]
        for key in sent:
            if key in kept:
                found += extra_keys(sent[key], kept[key], f"{path}.{key}")
        return found
    if isinstance(sent, list) and isinstance(kept, list):
        return [
            k
            for i, (a, b) in enumerate(zip(sent, kept))
            for k in extra_keys(a, b, f"{path}[{i}]")
        ]
    return []


def grade(forms: Any, reviews: Any) -> Any:
    from app.schemas.evaluation import PartContent, TemplateDefinition
    from app.services.evaluation_service import standing_overall

    definitions = {
        key: TemplateDefinition.model_validate(raw) for key, raw in forms.items()
    }
    return {
        "definitions": {
            key: d.model_dump(mode="json") for key, d in definitions.items()
        },
        "overall": [
            standing_overall(definitions[key], PartContent.model_validate(content))
            for key, content in reviews
        ],
    }


def check(bodies: Any) -> Any:
    from pydantic import TypeAdapter

    from app.schemas.evaluation import EvaluationDetail, ReviewHistoryEntry

    schemas = {
        "EvaluationDetail": EvaluationDetail,
        "ReviewHistory": List[ReviewHistoryEntry],
    }
    problems: List[str] = []
    for schema, body in bodies:
        adapter = TypeAdapter(schemas[schema])
        try:
            kept = adapter.dump_python(adapter.validate_python(body), mode="json")
        except ValueError as exc:
            problems.append(f"{schema}: {exc}")
            continue
        problems += [f"{schema}: unknown key {k}" for k in extra_keys(body, kept)]
    return {"problems": problems}


OPS = {"grade": grade, "check": check}


def main() -> None:
    op, *args = json.load(sys.stdin)
    print(json.dumps(OPS[op](*args)))


if __name__ == "__main__":
    main()
