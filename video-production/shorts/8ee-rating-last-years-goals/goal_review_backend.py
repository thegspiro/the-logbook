"""The backend's own answers for short 8EE, printed as JSON.

Started once by capture.spec.ts, which writes one JSON request per line and
reads one JSON answer per line (one process, because importing the backend
takes seconds and a save in the footage waits on the answer):

    ["form", <definition>]
        -> {"definition": ..., "workflow": ...}
    ["previous", <definition>, <review>]
        -> {"summary": <Last review card>, "frozen": <goals copied>}
    ["save", <definition>, <kind>, <content>, <goal keys>]
        -> {"status": 200, "content": <as stored>} or {"status": 400, "detail": ...}
    ["submit", <definition>, <kind>, <content>, <goal keys>]
        -> {"status": 200} or {"status": 400, "detail": ...}
    ["check", <schema>, <body>]
        -> {"problems": [...]}

``form`` validates the capture's form as TemplateDefinition and gives the
annual workflow drafting stamps on it. ``previous`` takes last year's
finalized review (its period and the evaluator's part) and gives what the
Last review card is sent, through ``previous_review_summary``, and the copy
a drafted evaluation's goal-review item rates, keyed by ``goals_set`` as
``_goals_set_before`` keys it. ``save`` runs ``save_part``'s checks against
the copied goal keys and stores what ``as_goal_list`` keeps. ``submit`` runs
``submit_part``'s checks over the saved part and words a refusal as the
endpoint does (``handle_service_errors`` passes a ValueError through
``safe_error_detail``). ``check`` validates a body against the schema it
stands in for and names any key the schema would drop.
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


def refused(exc: ValueError) -> Any:
    from app.core.utils import safe_error_detail

    return {"status": 400, "detail": safe_error_detail(exc)}


def form(raw: Any) -> Any:
    from app.models.evaluation import EvaluationTemplateKind
    from app.schemas.evaluation import TemplateDefinition, default_workflow

    definition = TemplateDefinition.model_validate(raw)
    return {
        "definition": definition.model_dump(mode="json"),
        "workflow": default_workflow(EvaluationTemplateKind.ANNUAL).model_dump(
            mode="json"
        ),
    }


def previous(raw_definition: Any, review: Any) -> Any:
    from app.schemas.evaluation import PartContent, TemplateDefinition
    from app.services.evaluation_service import (
        as_goal_list,
        form_items,
        goals_set,
        previous_review_summary,
    )

    definition = TemplateDefinition.model_validate(raw_definition)
    content = as_goal_list(
        PartContent.model_validate(review["content"]),
        form_items(definition, "evaluator"),
    )
    view = {
        "id": review["id"],
        "definition": definition,
        "grades": None,
        "parts": [{"kind": "evaluator", "content": content}],
        "period_name": review["period_name"],
        "period_start": review["period_start"],
        "period_end": review["period_end"],
    }
    goals = goals_set(definition, content)
    return {
        "summary": previous_review_summary(view),
        "frozen": (
            {
                "evaluation_id": review["id"],
                "period_name": review["period_name"],
                "period_start": review["period_start"],
                "period_end": review["period_end"],
                "goals": goals,
            }
            if goals
            else None
        ),
    }


def save(raw_definition: Any, kind: str, raw_content: Any, keys: Any) -> Any:
    from app.schemas.evaluation import PartContent, TemplateDefinition
    from app.services.evaluation_service import (
        _raise_if,
        as_goal_list,
        form_items,
        grade_errors,
        shape_errors,
    )

    definition = TemplateDefinition.model_validate(raw_definition)
    content = PartContent.model_validate(raw_content)
    items = form_items(definition, kind)
    try:
        _raise_if(shape_errors(content, items, kind, frozenset(keys)))
        _raise_if(grade_errors(definition, content, kind == "evaluator"))
    except ValueError as exc:
        return refused(exc)
    return {
        "status": 200,
        "content": as_goal_list(content, items).model_dump(mode="json"),
    }


def submit(raw_definition: Any, kind: str, raw_content: Any, keys: Any) -> Any:
    from app.schemas.evaluation import PartContent, TemplateDefinition
    from app.services.evaluation_service import (
        _raise_if,
        completeness_errors,
        form_items,
        grade_errors,
        shape_errors,
    )

    definition = TemplateDefinition.model_validate(raw_definition)
    content = PartContent.model_validate(raw_content)
    items = form_items(definition, kind)
    goal_keys = frozenset(keys)
    try:
        _raise_if(shape_errors(content, items, kind, goal_keys))
        _raise_if(grade_errors(definition, content, kind == "evaluator"))
        _raise_if(
            completeness_errors(
                content, items, kind, definition.overall_mode, {}, goal_keys
            )
        )
    except ValueError as exc:
        return refused(exc)
    return {"status": 200}


def check(schema: str, body: Any) -> Any:
    from pydantic import TypeAdapter

    from app.schemas.evaluation import EvaluationDetail, PartWrite, SubmitResult

    schemas = {
        "EvaluationDetail": EvaluationDetail,
        "PartWrite": PartWrite,
        "SubmitResult": SubmitResult,
    }
    adapter = TypeAdapter(schemas[schema])
    try:
        kept = adapter.dump_python(adapter.validate_python(body), mode="json")
    except ValueError as exc:
        return {"problems": [str(exc)]}
    return {"problems": [f"unknown key {k}" for k in extra_keys(body, kept)]}


OPS = {
    "form": form,
    "previous": previous,
    "save": save,
    "submit": submit,
    "check": check,
}


def main() -> None:
    print(json.dumps("ready"), flush=True)
    for line in sys.stdin:
        op, *args = json.loads(line)
        print(json.dumps(OPS[op](*args), default=str), flush=True)


if __name__ == "__main__":
    main()
