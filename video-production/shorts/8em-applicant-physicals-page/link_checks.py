#!/usr/bin/env python3
"""Which applicants' links still open the physicals page, per the backend.

Run once by the 8EM capture. Prints one JSON object mapping each case to the
status the public route answers with: 200, or 404 with its detail. Each case
signs a token with ``screening_info_links.sign`` (under this process's
``SECRET_KEY``; the token is never printed) and runs it through the route's own
``_organization_for``, with the database answering the applicant's status and
the department's enabled modules for that case.

The cases are the ones the short names: an applicant still in the pipeline
(active, on hold, approved), one who has left it (withdrawn, rejected,
inactive, converted to a member), the module switched off, and a link 89 and
91 days old.
"""

import asyncio
import json
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path
from types import SimpleNamespace

sys.path.insert(0, str(Path(__file__).resolve().parents[3] / "backend"))

ORG = "org-1"
PROSPECT = "pros-taylor-brooks"


class _Result:
    def __init__(self, value):
        self._value = value

    def scalar_one_or_none(self):
        return self._value


class _Db:
    """Answers the one query the route makes: the applicant's status."""

    def __init__(self, status):
        self.status = status

    async def execute(self, _statement):
        return _Result(self.status)


async def main() -> None:
    from fastapi import HTTPException

    from app.api.public import screening_info as route
    from app.models.membership_pipeline import ProspectStatus
    from app.services import screening_info_links as links

    now = datetime.now(timezone.utc)
    cases = {
        "active": (ProspectStatus.ACTIVE, True, now),
        "on_hold": (ProspectStatus.ON_HOLD, True, now),
        "approved": (ProspectStatus.APPROVED, True, now),
        "withdrawn": (ProspectStatus.WITHDRAWN, True, now),
        "rejected": (ProspectStatus.REJECTED, True, now),
        "inactive": (ProspectStatus.INACTIVE, True, now),
        "converted": (ProspectStatus.TRANSFERRED, True, now),
        "module_off": (ProspectStatus.ACTIVE, False, now),
        "day_89": (ProspectStatus.ACTIVE, True, now - timedelta(days=89)),
        "day_91": (ProspectStatus.ACTIVE, True, now - timedelta(days=91)),
    }
    out = {"lifetime_days": links.LINK_LIFETIME.days}
    for name, (status, module_on, issued) in cases.items():
        modules = ["medical_screening"] if module_on else ["scheduling"]

        class _Orgs:
            def __init__(self, _db):
                pass

            async def get_enabled_modules(self, _org, _m=modules):
                return SimpleNamespace(enabled_modules=_m)

        route.OrganizationService = _Orgs
        token = links.sign(ORG, PROSPECT, now=issued)
        try:
            org = await route._organization_for(_Db(status), token)
            out[name] = {"status": 200, "organization_id": org}
        except HTTPException as exc:
            out[name] = {"status": exc.status_code, "detail": exc.detail}
    print(json.dumps(out))


if __name__ == "__main__":
    asyncio.run(main())
