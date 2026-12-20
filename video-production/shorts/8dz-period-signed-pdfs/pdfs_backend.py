"""The backend's own zip layout for short 8DZ, printed as JSON.

Run by capture.spec.ts with one JSON request on stdin and one JSON answer on
stdout:

    ["bundle", [<evaluation summary>, ...]]
        -> {"zip": <base64 of the zip>, "names": [<entry name>, ...]}
    ["list", <path of a zip>]
        -> {"names": [<entry name>, ...]}

``bundle`` lays the zip out the way
``EvaluationDocumentService.period_bundle`` does: the finalized rows only,
sorted by member name and then id, each entry named with the service's own
``_bundle_name`` from "Member - Form - period end". The stored PDFs are not
rendered here; each entry holds a few placeholder bytes, since the short
never opens one. ``list`` reads back the names in a zip the browser saved.
"""

import base64
import io
import json
import sys
import zipfile
from pathlib import Path
from typing import Any, Dict, List

# Run with -I, so the backend is put on the path here rather than by PYTHONPATH.
sys.path.insert(0, str(Path(__file__).resolve().parents[3] / "backend"))

PLACEHOLDER = b"%PDF-1.4\n% Placeholder for a video; not an evaluation.\n%%EOF\n"


def bundle(rows: List[Dict[str, Any]]) -> Dict[str, Any]:
    from app.models.evaluation import EvaluationStatus
    from app.services.evaluation_document_service import _bundle_name

    finalized = sorted(
        (r for r in rows if r["status"] == EvaluationStatus.FINALIZED.value),
        key=lambda r: (r["member"]["name"].casefold(), r["id"]),
    )
    buffer = io.BytesIO()
    taken: set = set()
    names: List[str] = []
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as out:
        for row in finalized:
            name = _bundle_name(
                f"{row['member']['name']} - {row['template_name']} - "
                f"{row['period_end']}",
                taken,
            )
            out.writestr(name, PLACEHOLDER)
            names.append(name)
    return {"zip": base64.b64encode(buffer.getvalue()).decode(), "names": names}


def listing(path: str) -> Dict[str, Any]:
    with zipfile.ZipFile(path) as saved:
        return {"names": saved.namelist()}


def main() -> None:
    request = json.load(sys.stdin)
    if request[0] == "bundle":
        answer = bundle(request[1])
    elif request[0] == "list":
        answer = listing(request[1])
    else:
        raise SystemExit(f"unknown request: {request[0]}")
    json.dump(answer, sys.stdout)


if __name__ == "__main__":
    main()
