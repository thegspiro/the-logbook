"""The backend's own answers for short 8ED, printed as JSON.

Run by capture.spec.ts with one JSON request on stdin and one JSON answer on
stdout:

    ["form", <definition>, <self content>, <evaluator content>]
        -> {"definition": <definition as validated>, "problems": [...]}
    ["check", <definition>, [[<schema>, <body>], ...]]
        -> {"problems": [...]}

``form`` validates the form as TemplateDefinition and both parts as
PartContent, and runs ``shape_errors`` on each against the items its part
answers (``form_items``), as every save does. ``check`` validates each served
body against the schema it stands in for (``EvaluationDetail``) and each body
the page sent to ``PUT /evaluations/{id}/parts/evaluator`` as ``PartWrite``
plus ``shape_errors``, and names any key a schema would drop.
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


def shape(definition: Any, content: Any, kind: str) -> List[str]:
    from app.schemas.evaluation import PartContent
    from app.services.evaluation_service import form_items, shape_errors

    return shape_errors(
        PartContent.model_validate(content), form_items(definition, kind), kind
    )


def form(raw: Any, self_content: Any, evaluator_content: Any) -> Any:
    from app.schemas.evaluation import TemplateDefinition

    definition = TemplateDefinition.model_validate(raw)
    return {
        "definition": definition.model_dump(mode="json"),
        "problems": shape(definition, self_content, "self_evaluation")
        + shape(definition, evaluator_content, "evaluator"),
    }


def check(raw: Any, bodies: Any) -> Any:
    from pydantic import TypeAdapter

    from app.schemas.evaluation import EvaluationDetail, PartWrite, TemplateDefinition

    definition = TemplateDefinition.model_validate(raw)
    schemas = {"EvaluationDetail": EvaluationDetail, "PartWrite": PartWrite}
    problems: List[str] = []
    for schema, body in bodies:
        adapter = TypeAdapter(schemas[schema])
        try:
            kept = adapter.dump_python(adapter.validate_python(body), mode="json")
        except ValueError as exc:
            problems.append(f"{schema}: {exc}")
            continue
        problems += [f"{schema}: unknown key {k}" for k in extra_keys(body, kept)]
        if schema == "PartWrite":
            problems += shape(definition, body["content"], "evaluator")
    return {"problems": problems}


OPS = {"form": form, "check": check}


def main() -> None:
    op, *args = json.load(sys.stdin)
    print(json.dumps(OPS[op](*args)))


if __name__ == "__main__":
    main()
