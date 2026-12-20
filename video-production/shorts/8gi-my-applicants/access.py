#!/usr/bin/env python3
"""What each person in the 8GI capture may do with an applicant.

Run once by the 8GI capture. Prints one JSON object with the
``GET /prospects/{id}/my-access`` answer for the coordinator, for the trustee
as case manager of one applicant, and for the trustee as interviewer of
another, each built by the backend's own ``ProspectAccess`` and
``interviewer_title``, exactly as ``get_my_prospect_access`` returns them.

The coordinator holds ``prospective_members.view_all`` and
``prospective_members.manage`` and is assigned to nobody. The trustee holds no
recruitment permission at all: the assignment is the only grant, so
``view_all`` and ``manager`` are false and ``roles`` is the one assignment.

argv: the title of the trustee's position (an office, not a committee).
"""

import json
import sys
from pathlib import Path
from types import SimpleNamespace

sys.path.insert(0, str(Path(__file__).resolve().parents[3] / "backend"))


def main(position: str) -> None:
    from app.services.membership_pipeline_service import interviewer_title
    from app.services.prospect_access import ProspectAccess

    def held(name, slug, priority):
        return SimpleNamespace(name=name, slug=slug, kind="office", priority=priority)

    trustee = [held("Member", "member", 0), held(position, "trustee", 40)]
    officer = [held("Membership Coordinator", "membership_coordinator", 50)]

    def answer(view_all, manager, roles, positions):
        access = ProspectAccess(
            view_all=view_all, manager=manager, roles=frozenset(roles)
        )
        title = interviewer_title(positions)
        return {**access.as_dict(), "interviewer_title": title}

    print(
        json.dumps(
            {
                "coordinator": answer(True, True, [], officer),
                "case_manager": answer(False, False, ["case_manager"], trustee),
                "interviewer": answer(False, False, ["interviewer"], trustee),
            }
        )
    )


if __name__ == "__main__":
    main(sys.argv[1])
