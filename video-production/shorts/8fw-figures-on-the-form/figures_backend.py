"""The backend's own catalog, figure and checks for short 8FW, line by line.

capture.spec.ts keeps this running and writes one JSON request per line on
stdin; each gets one JSON answer per line on stdout:

    ["setup", <definition>, <enabled modules>, <call tracking mode>]
        -> {"definition", "workflow", "catalog", "problems"}
    ["evaluation", <definition>, <year>, <meetings>, <present ids>]
        -> {"snapshot", "sources", "detail"}
    ["grades", <POST /evaluations/grades body>]
        -> the response body, as the endpoint returns it
    ["check", [[<schema>, <body>], ...]]
        -> {"problems": [...]}

``setup`` validates the form as TemplateDefinition, builds the annual
workflow with ``default_workflow``, and runs the builder's catalog
(``EvaluationTemplateService.data_sources``) against the given module and
call-tracking settings, so every "(turned off)" in the list is the
service's own decision. ``evaluation`` tallies the member's business meetings
with ``tally_attendance``, as ``_meeting_attendance`` does, stores the
snapshot with ``build_snapshot``, labels its sources with ``_source_view`` and
words the counts with the PDF's ``figure_detail``. ``check`` validates each
served or sent body against its schema, names any key a schema would drop,
and runs the publish checks on a saved draft.
"""

import asyncio
import json
import sys
from datetime import date, datetime, timezone
from pathlib import Path
from types import SimpleNamespace
from typing import Any, List
from unittest.mock import patch

# Run with -I, so the backend is put on the path here rather than by PYTHONPATH.
sys.path.insert(0, str(Path(__file__).resolve().parents[3] / "backend"))

TEMPLATE_SERVICE = "app.services.evaluation_template_service"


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


def setup(raw: Any, modules: List[str], call_mode: str) -> Any:
    from app.models.evaluation import EvaluationTemplateKind
    from app.schemas.evaluation import (
        DataSourceResponse,
        TemplateDefinition,
        default_workflow,
        definition_publish_errors,
        workflow_publish_errors,
    )
    from app.services.evaluation_template_service import EvaluationTemplateService

    class Organizations:
        def __init__(self, _db: Any) -> None:
            pass

        async def get_enabled_modules(self, _org: str) -> Any:
            return SimpleNamespace(enabled_modules=modules)

    class Calls:
        def __init__(self, _db: Any) -> None:
            pass

        async def get_settings(self, _org: str) -> Any:
            return {"mode": call_mode}

    with patch(f"{TEMPLATE_SERVICE}.OrganizationService", Organizations), patch(
        f"{TEMPLATE_SERVICE}.CallTrackingService", Calls
    ):
        catalog = asyncio.run(EvaluationTemplateService(None).data_sources("org"))

    definition = TemplateDefinition.model_validate(raw)
    workflow = default_workflow(EvaluationTemplateKind.ANNUAL)
    return {
        "definition": definition.model_dump(mode="json"),
        "workflow": workflow.model_dump(mode="json"),
        "catalog": [DataSourceResponse(**s).model_dump(mode="json") for s in catalog],
        "problems": definition_publish_errors(definition)
        + workflow_publish_errors(workflow, EvaluationTemplateKind.ANNUAL),
    }


def evaluation(raw: Any, year: int, meetings: Any, present: List[str]) -> Any:
    from app.schemas.evaluation import TemplateDefinition
    from app.services.evaluation_data_service import (
        Coverage,
        _value,
        build_snapshot,
    )
    from app.services.evaluation_document_service import figure_detail
    from app.services.evaluation_service import EvaluationService
    from app.services.membership_tier_service import tally_attendance

    definition = TemplateDefinition.model_validate(raw)
    coverage = Coverage(date(year, 1, 1), date(year, 12, 31), ())
    dated = [(m, date.fromisoformat(d)) for m, d in meetings]
    tally = tally_attendance(
        dated, (coverage.start, coverage.end), set(), set(present), []
    )
    # As _meeting_attendance returns it.
    entry = _value(tally.pct, attended=len(tally.attended), held=len(tally.eligible))
    key = "events.meeting_attendance_pct"
    snapshot = build_snapshot(
        coverage,
        {key: entry},
        definition,
        False,
        datetime(year, 11, 2, 15, tzinfo=timezone.utc),
    )
    return {
        "snapshot": snapshot,
        "sources": [EvaluationService._source_view(key)],
        "detail": figure_detail(key, entry),
    }


def grades(body: Any) -> Any:
    from app.schemas.evaluation import GradeRequest, GradesResponse
    from app.services.evaluation_grading import grade_content

    request = GradeRequest.model_validate(body)
    result = grade_content(request.definition, request.content)
    return None if result is None else GradesResponse(**result).model_dump(mode="json")


def check(bodies: Any) -> Any:
    from pydantic import TypeAdapter

    from app.models.evaluation import EvaluationTemplateKind
    from app.schemas.evaluation import (
        DataSourceResponse,
        EvaluationDetail,
        EvaluationTemplateDetail,
        TemplateDraftWrite,
        definition_publish_errors,
        workflow_publish_errors,
    )

    schemas = {
        "DataSources": List[DataSourceResponse],
        "EvaluationTemplateDetail": EvaluationTemplateDetail,
        "TemplateDraftWrite": TemplateDraftWrite,
        "EvaluationDetail": EvaluationDetail,
    }
    problems: List[str] = []
    for schema, body in bodies:
        adapter = TypeAdapter(schemas[schema])
        try:
            parsed = adapter.validate_python(body)
        except ValueError as exc:
            problems.append(f"{schema}: {exc}")
            continue
        kept = adapter.dump_python(parsed, mode="json")
        problems += [f"{schema}: unknown key {k}" for k in extra_keys(body, kept)]
        if schema == "TemplateDraftWrite":
            problems += [
                f"publish: {e}" for e in definition_publish_errors(parsed.definition)
            ]
            problems += [
                f"publish: {e}"
                for e in workflow_publish_errors(
                    parsed.workflow, EvaluationTemplateKind.ANNUAL
                )
            ]
    return {"problems": problems}


OPS = {"setup": setup, "evaluation": evaluation, "grades": grades, "check": check}


def main() -> None:
    print(json.dumps("ready"), flush=True)
    for line in sys.stdin:
        op, *args = json.loads(line)
        print(json.dumps(OPS[op](*args), default=str), flush=True)


if __name__ == "__main__":
    main()
