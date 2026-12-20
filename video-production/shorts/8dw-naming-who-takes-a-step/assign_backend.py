"""The backend's own answers for short 8DW, printed as JSON.

Run by capture.spec.ts with one JSON request on stdin and one JSON answer on
stdout:

    ["prepare", <definition>, <evaluator content>]
        -> {"definition": <definition as validated>, "grades": <grade_content>}
    ["candidates", [[<id>, <name>], ...], <evaluation>, [<step>, ...], <key>]
        -> [{"id", "name"}, ...]
    ["check", [[<schema>, <body>], ...]]
        -> {"problems": [...]}

``candidates`` leaves out whoever ``EvaluationService._excluded_from`` names
for the step (the member, the evaluator and, on an approval, anyone who signed
another approval) and sorts the rest by name, as ``assignee_candidates`` does
for a roster of current members. ``check`` validates each served body and each
request body against the schema it stands in for and names any key the schema
would drop.
"""

import json
import sys
from pathlib import Path
from types import SimpleNamespace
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


def prepare(raw: Any, content: Any) -> Any:
    from app.schemas.evaluation import PartContent, TemplateDefinition
    from app.services.evaluation_grading import grade_content

    definition = TemplateDefinition.model_validate(raw)
    return {
        "definition": definition.model_dump(mode="json"),
        "grades": grade_content(definition, PartContent.model_validate(content)),
    }


def candidates(roster: Any, evaluation: Any, steps: Any, step_key: str) -> Any:
    from app.services.evaluation_service import EvaluationService

    rows = [SimpleNamespace(**s) for s in steps]
    step = next(s for s in rows if s.step_key == step_key)
    # ``_excluded_from`` reads nothing from the service instance.
    excluded = EvaluationService._excluded_from(
        None, SimpleNamespace(**evaluation), rows, step
    )
    return sorted(
        ({"id": i, "name": n} for i, n in roster if str(i) not in excluded),
        key=lambda m: m["name"].lower(),
    )


def check(bodies: Any) -> Any:
    from pydantic import TypeAdapter

    from app.schemas.evaluation import (
        AssigneeCandidates,
        EvaluationDetail,
        StepAssignment,
    )

    schemas = {
        "EvaluationDetail": EvaluationDetail,
        "AssigneeCandidates": AssigneeCandidates,
        "StepAssignment": StepAssignment,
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


OPS = {"prepare": prepare, "candidates": candidates, "check": check}


def main() -> None:
    op, *args = json.load(sys.stdin)
    print(json.dumps(OPS[op](*args)))


if __name__ == "__main__":
    main()
