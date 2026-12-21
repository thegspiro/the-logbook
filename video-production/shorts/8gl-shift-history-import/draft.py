#!/usr/bin/env python3
"""The backend's own answers for the 8GL capture.

Run once by the 8GL capture, with one JSON argument, and prints one JSON
object.

``{"csv": ..., "filename": ..., "timezone": ..., "members": [...],
"units": [...], "organization": ..., "steps": [...]}`` reads the uploaded file
with the upload route's own reader (``read_csv``, ``detect_column_mapping``),
then for each step's decisions runs the import engine (``parse_rows``,
``analyze``) and the service's ``analysis_view`` over the invented department,
and validates the result with ``ShiftHistoryImportDetail``: the review page's
GET at each point of the short. Row ids are given by the capture so its writes
can name them.

``{"bodies": {...}}`` parses each write the capture recorded with the request
schema its endpoint declares and prints what the endpoint would read from it.
"""

import json
import sys
from datetime import datetime, timezone
from pathlib import Path
from types import SimpleNamespace
from zoneinfo import ZoneInfo

sys.path.insert(0, str(Path(__file__).resolve().parents[3] / "backend"))


def drafts(request: dict) -> dict:
    from app.schemas.shift_history_import import ShiftHistoryImportDetail
    from app.services import shift_history_import_engine as engine
    from app.services.shift_history_import_service import (
        _validate_timezone,
        analysis_view,
        read_csv,
    )
    from app.utils.positions import CANONICAL_POSITIONS

    headers, raw_rows = read_csv(request["csv"])
    tz_name = _validate_timezone(request["timezone"])
    mapping = engine.detect_column_mapping(headers)
    row_ids = request["row_ids"]
    stored = [
        SimpleNamespace(id=row_ids[i], line_number=i + 2, raw=raw, edits=None)
        for i, raw in enumerate(raw_rows)
    ]
    members = [
        engine.MemberRecord(
            id=m["id"],
            first_name=m["first_name"],
            last_name=m["last_name"],
            preferred_name="",
            membership_number=m["membership_number"],
            email=m["email"],
            personal_email="",
            username=m["username"],
            status="active",
        )
        for m in request["members"]
    ]
    own_units = [
        engine.OwnUnit(id=u["id"], unit_number=u["unit_number"], name=u["name"])
        for u in request["units"]
    ]
    options = {
        "members": sorted(
            (
                {
                    "id": m.id,
                    "name": m.display_name,
                    "membership_number": m.membership_number,
                    "status": m.status,
                }
                for m in members
            ),
            key=lambda m: m["name"].casefold(),
        ),
        "units": [
            {
                "kind": engine.OWN,
                "id": u.id,
                "name": " - ".join(p for p in (u.unit_number, u.name) if p),
                "seats": list(u.seats),
                "is_active": u.active,
            }
            for u in own_units
        ],
        "agencies": [],
        "seats": sorted(CANONICAL_POSITIONS),
    }
    summary = {
        "id": request["import_id"],
        "status": "draft",
        "source_filename": request["filename"],
        "timezone": tz_name,
        "row_count": len(raw_rows),
        "created_by": request["created_by"],
        "committed_by": None,
        "created_at": request["now"],
        "committed_at": None,
        "summary": None,
        "source_system": None,
        "historical_import_id": None,
    }
    now = datetime.fromisoformat(request["now"]).astimezone(timezone.utc)

    out = []
    for step in request["steps"]:
        decisions = step.get("match_decisions", {})
        parsed = engine.parse_rows(
            (
                engine.RowInput(
                    id=r.id,
                    line_number=r.line_number,
                    raw=r.raw,
                    edits=None,
                    excluded=False,
                    match_decision=decisions.get(r.id),
                )
                for r in stored
            ),
            mapping,
            ZoneInfo(tz_name),
            now,
        )
        context = engine.AnalysisContext(
            organization_name=request["organization"],
            members=members,
            own_units=own_units,
            external_units=[],
            department_seats=[],
            member_mappings=step.get("member_mappings", {}),
            unit_mappings={},
            position_mappings={},
            existing_shift_decisions={},
        )
        analysis = engine.analyze(parsed, context)
        detail = {
            "import": summary,
            "headers": headers,
            "column_mapping": mapping,
            "fields": list(engine.FIELDS),
            "call_types": [],
            "member_mappings": step.get("member_mappings", {}),
            "unit_mappings": {},
            "position_mappings": {},
            "existing_shift_decisions": {},
            "analysis": analysis_view(analysis, stored, options),
        }
        out.append(
            ShiftHistoryImportDetail.model_validate(detail).model_dump(
                mode="json", by_alias=True
            )
        )
    return {"template": list(engine.TEMPLATE_HEADERS), "drafts": out}


def bodies(recorded: dict) -> dict:
    from app.schemas.shift_history_import import (
        ShiftHistoryImportMappingsUpdate,
        ShiftHistoryImportRowUpdate,
    )
    from app.services.shift_history_import_service import _validate_timezone

    return {
        "timezone": _validate_timezone(recorded["timezone"]),
        "mappings": ShiftHistoryImportMappingsUpdate.model_validate(
            recorded["mappings"]
        ).model_dump(mode="json", exclude_unset=True),
        "row": ShiftHistoryImportRowUpdate.model_validate(recorded["row"]).model_dump(
            mode="json", exclude_unset=True
        ),
    }


def main(arg: str) -> None:
    request = json.loads(arg)
    if "bodies" in request:
        print(json.dumps(bodies(request["bodies"])))
    else:
        print(json.dumps(drafts(request)))


if __name__ == "__main__":
    main(sys.argv[1])
