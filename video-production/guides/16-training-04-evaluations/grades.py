"""Answer the capture's POST /evaluations/grades with the backend's own grading.

Grades are arithmetic on the form and the ratings sent, so the capture runs
the backend's ``grade_content`` rather than a copy of it. Reads one JSON
request body per line on stdin and writes the response body on stdout.
Run with ``backend`` on PYTHONPATH.
"""

import json
import sys

from app.schemas.evaluation import GradeRequest, GradesResponse
from app.services.evaluation_grading import grade_content


def main() -> None:
    print("ready", flush=True)
    for line in sys.stdin:
        request = GradeRequest.model_validate_json(line)
        result = grade_content(request.definition, request.content)
        body = (
            None if result is None else GradesResponse(**result).model_dump(mode="json")
        )
        print(json.dumps(body), flush=True)


if __name__ == "__main__":
    main()
