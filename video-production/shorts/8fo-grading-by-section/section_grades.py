"""The backend's own grading for short 8FO, answered line by line.

capture.spec.ts keeps this running and writes one JSON request per line on
stdin; each gets one JSON answer per line on stdout:

    ["form", <definition>, <evaluator content>]
        -> {"definition": <definition as validated>, "problems": [...]}
    ["grades", <POST /evaluations/grades body>]
        -> the response body, as the endpoint returns it
    ["check", <definition>, [[<schema>, <body>], ...]]
        -> {"problems": [...]}

``form`` validates the form as TemplateDefinition, runs the publish checks
(``definition_publish_errors``, which hold section and item weights to 100%)
and checks the draft the page opens on with ``shape_errors`` and
``grade_errors``, as a save does. ``grades`` is the endpoint's own body:
``grade_content`` on a ``GradeRequest``, dumped as ``GradesResponse``.
``check`` validates each served body against its schema
(``EvaluationDetail``), and each body sent to
``PUT /evaluations/{id}/parts/evaluator`` as ``PartWrite`` with the save's
``shape_errors`` and ``grade_errors`` and the submit's
``override_reason_errors``, and names any key a schema would drop.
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


def save_errors(definition: Any, raw: Any, submitting: bool) -> List[str]:
    from app.schemas.evaluation import PartContent
    from app.services.evaluation_grading import grade_errors, override_reason_errors
    from app.services.evaluation_service import form_items, shape_errors

    content = PartContent.model_validate(raw)
    errors = shape_errors(content, form_items(definition, "evaluator"), "evaluator")
    errors += grade_errors(definition, content, True)
    if submitting:
        errors += override_reason_errors(definition, content)
    return errors


def form(raw: Any, content: Any) -> Any:
    from app.schemas.evaluation import TemplateDefinition, definition_publish_errors

    definition = TemplateDefinition.model_validate(raw)
    return {
        "definition": definition.model_dump(mode="json"),
        "problems": definition_publish_errors(definition)
        + save_errors(definition, content, False),
    }


def grades(body: Any) -> Any:
    from app.schemas.evaluation import GradeRequest, GradesResponse
    from app.services.evaluation_grading import grade_content

    request = GradeRequest.model_validate(body)
    result = grade_content(request.definition, request.content)
    return None if result is None else GradesResponse(**result).model_dump(mode="json")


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
            problems += save_errors(definition, body["content"], True)
    return {"problems": problems}


OPS = {"form": form, "grades": grades, "check": check}


def main() -> None:
    print(json.dumps("ready"), flush=True)
    for line in sys.stdin:
        op, *args = json.loads(line)
        print(json.dumps(OPS[op](*args)), flush=True)


if __name__ == "__main__":
    main()
