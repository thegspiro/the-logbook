#!/usr/bin/env python3
"""The form and the submitted answers the 8GM capture shows.

Run once by the 8GM capture. Reads JSON on stdin: ``template``, the form as
the editor would save it, and ``body``, the save the capture expects the
evaluation page to send when Submit evaluation is tapped. Prints:

- ``snapshot``: the form parsed by the backend's
  ``ShiftEvaluationTemplateWrite`` and copied the way ``template_snapshot``
  copies a template onto an evaluation, which is what the page is served;
- ``answers``: the body parsed by ``ShiftEvaluationSave`` and settled by
  ``ShiftEvaluationService._settle_answers`` against that snapshot.

``_settle_answers`` raises on a submission with anything left to answer, so a
body the backend would refuse fails the capture here. The average, the rated
count and the low-rating count the status line shows come from it rather than
from a copy of the rule.
"""

import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[3] / "backend"))


def main() -> None:
    from app.schemas.shift_evaluation import (
        ShiftEvaluationSave,
        ShiftEvaluationTemplateWrite,
    )
    from app.services.shift_evaluation_service import (
        _SNAPSHOT_FIELDS,
        ShiftEvaluationService,
    )

    spec = json.load(sys.stdin)
    template = ShiftEvaluationTemplateWrite(**spec["template"]).model_dump()
    snapshot = {name: template[name] for name in _SNAPSHOT_FIELDS}
    body = ShiftEvaluationSave(**spec["body"])
    if not body.submit:
        raise SystemExit("the filmed save is a submission")
    answers = ShiftEvaluationService._settle_answers(snapshot, body)
    print(json.dumps({"snapshot": snapshot, "answers": answers}))


if __name__ == "__main__":
    main()
