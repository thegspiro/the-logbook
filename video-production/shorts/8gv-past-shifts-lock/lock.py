#!/usr/bin/env python3
"""The backend's own answers for the 8GV capture.

Run once by the 8GV capture, with one JSON argument:

``{"start": iso, "end": iso, "grace": minutes, "asks": [{"at": iso,
"manager": bool, "finalized": bool}, ...]}``

For a shift with that start and end, in a department whose
``late_signup_grace_minutes`` is ``grace``, prints the roster deadline
(``_roster_deadline_from``) and, for each ask, the refusal a confirm request
would get at that instant: ``SchedulingService._roster_locked_error`` for the
actor ``_roster_actor`` derives from ``scheduling.manage``, wrapped by the
confirm endpoint's ``_safe_detail`` exactly as the response's ``detail``
carries it, or null when the roster is still open to that caller.
"""

import asyncio
import json
import sys
from datetime import datetime, timezone
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[3] / "backend"))


def answers(request: dict) -> dict:
    from app.api.v1.endpoints.scheduling import _safe_detail
    from app.services import scheduling_service as module
    from app.services.scheduling_service import (
        SchedulingService,
        SignupActor,
        _roster_deadline_from,
    )

    settings = {"scheduling": {"late_signup_grace_minutes": request["grace"]}}

    class Result:
        def scalar_one_or_none(self):
            return SimpleNamespace(settings=settings)

    class Db:
        async def execute(self, _query):
            return Result()

    service = SchedulingService(Db())

    def shift(finalized: bool):
        return SimpleNamespace(
            start_time=datetime.fromisoformat(request["start"]),
            end_time=datetime.fromisoformat(request["end"]),
            is_finalized=finalized,
        )

    refusals = []
    for ask in request["asks"]:
        at = datetime.fromisoformat(ask["at"])

        class Frozen(datetime):
            @classmethod
            def now(cls, tz=None):
                return at.astimezone(tz or timezone.utc)

        actor = SignupActor.MANAGER if ask["manager"] else SignupActor.MEMBER
        with patch.object(module, "datetime", Frozen):
            locked = service._roster_locked_error(
                shift(ask["finalized"]), "org-1", actor
            )
            error = asyncio.run(locked)
        refusals.append(
            None
            if error is None
            else _safe_detail("Unable to confirm assignment.", error)
        )

    deadline = _roster_deadline_from(shift(False), settings)
    return {"deadline": deadline.isoformat(), "refusals": refusals}


if __name__ == "__main__":
    print(json.dumps(answers(json.loads(sys.argv[1]))))
