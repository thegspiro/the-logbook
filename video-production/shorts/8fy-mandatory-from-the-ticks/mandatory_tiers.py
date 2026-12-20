#!/usr/bin/env python3
"""What ``POST /training/sessions/mandatory-tiers`` answers, for short 8FY.

Run once by the 8FY capture. ``TrainingSessionService.mandatory_tiers``
loads the ticked requirements and the department's ladder
(``mandatory_for_tiers``), then projects one onto the other with
``mandatory_tiers_for_requirements``; the endpoint returns that as a
``MandatoryTiersResponse``. Both functions run unchanged here. What the
service would load from the database is given instead: the requirements,
and a department with no ladder saved, so the default ladder.

Also prints ``membership_types`` as ``GET /events/visible-event-types``
builds it from the same ladder, so the Settings step's boxes and the
suggestion's ids are the same ids, as they are in the app.

argv: one JSON object — requirements [{id, name, applies_to_all,
required_membership_types, required_roles, required_positions}] and asks
[[requirement ids], ...], each a body the form will send. Prints
{membership_types, answers: [response, ...]}, one answer per ask.
"""

import json
import sys
from pathlib import Path
from types import SimpleNamespace

sys.path.insert(0, str(Path(__file__).resolve().parents[3] / "backend"))


def main() -> None:
    from app.schemas.organization import mandatory_for_tiers
    from app.schemas.training_session import (
        MandatoryTiersRequest,
        MandatoryTiersResponse,
        UnmappedRequirementResponse,
    )
    from app.services.training_compliance import mandatory_tiers_for_requirements

    args = json.loads(sys.argv[1])
    found = {r["id"]: SimpleNamespace(active=True, **r) for r in args["requirements"]}
    tiers = mandatory_for_tiers({})
    ladder = [tier.id for tier in tiers]

    answers = []
    for ask in args["asks"]:
        # The endpoint's own body schema: requirement ids are UUIDs.
        body = MandatoryTiersRequest(requirement_ids=ask)
        wanted = list(dict.fromkeys(str(r) for r in body.requirement_ids))
        result = mandatory_tiers_for_requirements([found[r] for r in wanted], ladder)
        answers.append(
            MandatoryTiersResponse(
                everyone=result.everyone,
                tier_ids=result.tier_ids,
                unmapped=[
                    UnmappedRequirementResponse(
                        requirement_id=u.requirement_id,
                        name=u.name,
                        reason=u.reason,
                        applies_to_no_one=u.applies_to_no_one,
                    )
                    for u in result.unmapped
                ],
                source_ids=result.source_ids,
            ).model_dump(mode="json")
        )

    print(
        json.dumps(
            {
                "membership_types": [
                    {"value": tier.id, "label": tier.name} for tier in tiers
                ],
                "answers": answers,
            }
        )
    )


if __name__ == "__main__":
    main()
