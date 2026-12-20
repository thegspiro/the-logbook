#!/usr/bin/env python3
"""The answers the 8GK capture shows on the Interview page.

Run once by the 8GK capture. Reads JSON on stdin: the submitted form's fields
(in any order, each with ``sort_order``, ``field_type``, ``options`` and
``is_sensitive``) and the applicant's raw stored answers. Prints the body of
``GET /prospects/{id}/interview/follow-up-forms/{request_id}/answers`` as the
backend's own ``_follow_up_answers`` builds it for a member holding exactly
the seeded Membership Coordinator position, with no interviewer assignment.

The service reads three rows and one step; a stand-in session hands it those,
so the ordering, the option labels, "Signed", the blank and the withholding
are all the backend's code rather than a copy of it. That position does not
hold ``sensitive_answers.view``, so the sensitive answer comes back withheld
and no audit row is written.
"""

import asyncio
import json
import sys
from pathlib import Path
from types import SimpleNamespace
from uuid import UUID

sys.path.insert(0, str(Path(__file__).resolve().parents[3] / "backend"))


class _Result:
    def __init__(self, row):
        self._row = row

    def scalar_one_or_none(self):
        return self._row


class _Session:
    """Answers the service's reads in the order it makes them."""

    def __init__(self, rows, step):
        self._rows = list(rows)
        self._step = step

    async def execute(self, _statement):
        return _Result(self._rows.pop(0))

    async def get(self, _model, _id):
        return self._step


def main() -> None:
    from app.api.v1.endpoints.membership_pipeline import _follow_up_answers
    from app.core.permissions import DEFAULT_POSITIONS
    from app.services.prospect_access import ProspectAccess

    spec = json.load(sys.stdin)
    org = "org-1"
    request = SimpleNamespace(
        id=spec["request_id"],
        prospect_id=spec["prospect_id"],
        organization_id=org,
        submission_id="submission-1",
        form_id=spec["form_id"],
        step_id="step-1",
        submitted_at=spec["submitted_at"],
    )
    fields = [SimpleNamespace(**f) for f in spec["fields"]]
    sensitive = {f.id for f in fields if f.is_sensitive}
    submission = SimpleNamespace(
        form_id=spec["form_id"],
        data={k: v for k, v in spec["values"].items() if k not in sensitive},
        sensitive_data={k: v for k, v in spec["values"].items() if k in sensitive},
    )
    form = SimpleNamespace(name=spec["form_name"], fields=fields)
    db = _Session([request, submission, form], SimpleNamespace(name=spec["step_name"]))

    position = DEFAULT_POSITIONS["membership_coordinator"]
    coordinator = SimpleNamespace(
        id="coordinator-1",
        username="coordinator",
        organization_id=org,
        status="active",
        deleted_at=None,
        rank=None,
        positions=[SimpleNamespace(permissions=position["permissions"])],
    )
    access = ProspectAccess(view_all=True, manager=True, roles=frozenset())
    result = asyncio.run(
        _follow_up_answers(
            db,
            coordinator,
            access,
            UUID(spec["prospect_id"]),
            UUID(spec["request_id"]),
            for_interview=True,
        )
    )
    print(
        json.dumps(
            {
                "permissions": position["permissions"],
                "answers": [
                    {"withheld": False, **answer} for answer in result["answers"]
                ],
            }
        )
    )


if __name__ == "__main__":
    main()
