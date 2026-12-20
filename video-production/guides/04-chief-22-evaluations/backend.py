"""The backend's own evaluation code, for the capture's mocked API.

The capture's figures, suggested ratings, scoring ranges and grades are the
backend's arithmetic on invented data, so this runs that code rather than a
copy of it, and checks every body the capture serves against the response
schema it stands in for. Reads one JSON request per line on stdin and writes
one JSON answer per line on stdout. Run with ``backend`` on PYTHONPATH.

Requests (``op``):

- ``form``: the Annual Member Evaluation starter's definition and workflow,
  the five overall levels, and each data source's view.
- ``snapshot``: ``build_snapshot`` for a member's figures over a coverage.
- ``grade``: ``grade_content`` and ``weighted_overall`` for ratings.
- ``previous``: what a later review shows of an earlier one
  (``previous_review_summary``) and the goals it copies (``goals_set``).
- ``check``: validate a body against a named response schema; names any key
  the schema does not have, which validation alone would drop silently.
"""

import json
import sys
from datetime import date
from typing import Any, List

from pydantic import TypeAdapter

from app.schemas.evaluation import (
    OVERALL_LEVELS,
    AttentionCounts,
    BulkDraftPreview,
    BulkDraftResponse,
    DraftOptions,
    EvaluationDeletionRecordResponse,
    EvaluationDetail,
    EvaluationSummary,
    GradeSpread,
    GradesResponse,
    PartContent,
    ReviewHistoryEntry,
    TemplateDefinition,
)
from app.services.evaluation_data_service import Coverage, build_snapshot
from app.services.evaluation_data_sources import DATA_SOURCES
from app.services.evaluation_grading import grade_content
from app.services.evaluation_service import (
    EvaluationService,
    form_items,
    goals_set,
    previous_review_summary,
    weighted_overall,
)
from app.services.evaluation_starters import STARTERS_BY_KEY

SCHEMAS = {
    "EvaluationSummary[]": TypeAdapter(List[EvaluationSummary]),
    "EvaluationDetail": TypeAdapter(EvaluationDetail),
    "BulkDraftPreview": TypeAdapter(BulkDraftPreview),
    "BulkDraftResponse": TypeAdapter(BulkDraftResponse),
    "GradeSpread": TypeAdapter(GradeSpread),
    "DraftOptions": TypeAdapter(DraftOptions),
    "ReviewHistoryEntry[]": TypeAdapter(List[ReviewHistoryEntry]),
    "AttentionCounts": TypeAdapter(AttentionCounts),
    "EvaluationDeletionRecordResponse[]": TypeAdapter(
        List[EvaluationDeletionRecordResponse]
    ),
}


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


def form() -> Any:
    starter = STARTERS_BY_KEY["annual_member"]
    definition = starter.definition()
    return {
        "name": starter.name,
        "definition": definition.model_dump(mode="json"),
        "workflow": starter.workflow().model_dump(mode="json"),
        "overall_levels": [level.model_dump(mode="json") for level in OVERALL_LEVELS],
        "sources": [EvaluationService._source_view(s.key) for s in DATA_SOURCES],
    }


def snapshot(request: Any) -> Any:
    definition = TemplateDefinition.model_validate(request["definition"])
    coverage = Coverage(
        date.fromisoformat(request["start"]), date.fromisoformat(request["end"]), ()
    )
    return build_snapshot(coverage, request["values"], definition, False)


def grade(request: Any) -> Any:
    definition = TemplateDefinition.model_validate(request["definition"])
    content = PartContent.model_validate(request["content"])
    result = grade_content(definition, content)
    return {
        "grades": (
            None if result is None else GradesResponse(**result).model_dump(mode="json")
        ),
        "weighted_overall": weighted_overall(
            content, form_items(definition, "evaluator")
        ),
    }


def previous(request: Any) -> Any:
    definition = TemplateDefinition.model_validate(request["definition"])
    content = PartContent.model_validate(request["content"])
    view = dict(request["view"])
    view["definition"] = definition
    view["grades"] = grade_content(definition, content)
    view["parts"] = [{"kind": "evaluator", "content": content}]
    summary = previous_review_summary(view)
    return {
        "review": json.loads(json.dumps(summary, default=str)),
        "goals": goals_set(definition, content),
    }


def check(request: Any) -> Any:
    adapter = SCHEMAS[request["schema"]]
    try:
        kept = adapter.dump_python(
            adapter.validate_python(request["body"]), mode="json"
        )
    except ValueError as exc:
        return {"problems": [str(exc)]}
    return {"problems": [f"unknown key {k}" for k in extra_keys(request["body"], kept)]}


OPS = {
    "form": lambda _: form(),
    "snapshot": snapshot,
    "grade": grade,
    "previous": previous,
    "check": check,
}


def main() -> None:
    print("ready", flush=True)
    for line in sys.stdin:
        request = json.loads(line)
        print(json.dumps(OPS[request["op"]](request)), flush=True)


if __name__ == "__main__":
    main()
