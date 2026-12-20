"""The backend's own answers for short 8FU, printed as JSON.

capture.spec.ts keeps this running and writes one JSON request per line on
stdin; each gets one JSON answer per line on stdout:

    ["form", <definition>, [<evaluator content>, ...]]
        -> {"definition": <as validated>, "workflow": ..., "problems": [...]}
    ["previous", <definition>, <review>]
        -> {"grades": <its detail's grades>, "summary": <Last review card>}
    ["grades", <POST /evaluations/grades body>]
        -> the response body, as the endpoint returns it
    ["check", <definition>, [[<schema>, <body>], ...]]
        -> {"problems": [...]}

``form`` validates the form as TemplateDefinition, runs the publish checks
(``definition_publish_errors``) and checks each evaluator part the capture
serves with the save's ``shape_errors`` and ``grade_errors``, plus the
submit's ``completeness_errors`` and ``override_reason_errors`` for a part
marked submitted. ``previous`` takes last year's finalized review and gives
the ``grades`` its own detail carries (``grade_content`` on the evaluator's
part, as ``detail`` computes them) and what this year's detail is sent as
``previous_review``: ``previous_review_summary`` over that detail, as
``_previous_review`` calls it. ``grades`` is the grades endpoint's body.
``check`` validates each served body against its schema and each draft PUT
as ``PartWrite`` with the save's checks, and names any key a schema drops.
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


def part_errors(definition: Any, raw: Any, submitted: bool) -> List[str]:
    from app.schemas.evaluation import PartContent
    from app.services.evaluation_grading import grade_errors, override_reason_errors
    from app.services.evaluation_service import (
        completeness_errors,
        form_items,
        shape_errors,
    )

    content = PartContent.model_validate(raw)
    items = form_items(definition, "evaluator")
    errors = shape_errors(content, items, "evaluator")
    errors += grade_errors(definition, content, True)
    if submitted:
        errors += completeness_errors(
            content, items, "evaluator", definition.overall_mode, {}, frozenset()
        )
        errors += override_reason_errors(definition, content)
    return errors


def form(raw: Any, parts: Any) -> Any:
    from app.models.evaluation import EvaluationTemplateKind
    from app.schemas.evaluation import (
        TemplateDefinition,
        default_workflow,
        definition_publish_errors,
    )

    definition = TemplateDefinition.model_validate(raw)
    problems = definition_publish_errors(definition)
    for part in parts:
        problems += part_errors(definition, part["content"], part["submitted"])
    return {
        "definition": definition.model_dump(mode="json"),
        "workflow": default_workflow(EvaluationTemplateKind.ANNUAL).model_dump(
            mode="json"
        ),
        "problems": problems,
    }


def previous(raw_definition: Any, review: Any) -> Any:
    from app.schemas.evaluation import (
        GradesResponse,
        PartContent,
        PreviousReview,
        TemplateDefinition,
    )
    from app.services.evaluation_grading import grade_content
    from app.services.evaluation_service import previous_review_summary

    definition = TemplateDefinition.model_validate(raw_definition)
    content = PartContent.model_validate(review["content"])
    grades = grade_content(definition, content)
    view = {
        "id": review["id"],
        "definition": definition,
        "grades": grades,
        "parts": [{"kind": "evaluator", "content": content}],
        "period_name": review["period_name"],
        "period_start": review["period_start"],
        "period_end": review["period_end"],
    }
    summary = previous_review_summary(view)
    return {
        "grades": (
            None if grades is None else GradesResponse(**grades).model_dump(mode="json")
        ),
        "summary": (
            None
            if summary is None
            else PreviousReview.model_validate(summary).model_dump(mode="json")
        ),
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
            problems += part_errors(definition, body["content"], False)
    return {"problems": problems}


OPS = {"form": form, "previous": previous, "grades": grades, "check": check}


def main() -> None:
    print(json.dumps("ready"), flush=True)
    for line in sys.stdin:
        op, *args = json.loads(line)
        print(json.dumps(OPS[op](*args), default=str), flush=True)


if __name__ == "__main__":
    main()
