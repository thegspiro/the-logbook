"""Creating or copying a pipeline keeps what applicants are allowed to see.

``create_pipeline`` accepted these fields in its schema and stored none of
them, so a pipeline created with its status page on had it off, and a copy
showed applicants the stages the original hid from them.
"""

import uuid

import pytest

from app.api.v1.endpoints.membership_pipeline import create_pipeline
from app.models.user import Organization, User
from app.schemas.membership_pipeline import PipelineCreate
from app.services.membership_pipeline_service import MembershipPipelineService

pytestmark = pytest.mark.integration


@pytest.fixture
async def officer(db_session):
    org = Organization(
        name="Status Settings VFD", slug=f"status-settings-{uuid.uuid4().hex[:10]}"
    )
    db_session.add(org)
    await db_session.flush()
    user = User(
        organization_id=str(org.id),
        username=f"officer-{uuid.uuid4().hex[:8]}",
        email=f"{uuid.uuid4().hex[:8]}@example.org",
        first_name="Pat",
        last_name="Officer",
        password_hash="unused",
    )
    db_session.add(user)
    await db_session.flush()
    return user


def _visible_settings(pipeline):
    steps = sorted(pipeline.steps, key=lambda s: s.sort_order)
    return {
        "status_page": pipeline.public_status_enabled,
        "future_stages": pipeline.public_show_future_stages,
        "stages": [
            (s.name, s.public_visible, s.notify_prospect_on_completion) for s in steps
        ],
    }


EXPECTED = {
    "status_page": True,
    "future_stages": False,
    "stages": [("Application", True, True), ("Background check", False, False)],
}


async def _created(db_session, officer):
    return await create_pipeline(
        data=PipelineCreate.model_validate(
            {
                "name": "Recruit",
                "public_status_enabled": True,
                "public_show_future_stages": False,
                "steps": [
                    {
                        "name": "Application",
                        "sort_order": 0,
                        "notify_prospect_on_completion": True,
                    },
                    {
                        "name": "Background check",
                        "sort_order": 1,
                        "public_visible": False,
                    },
                ],
            }
        ),
        db=db_session,
        current_user=officer,
    )


async def test_create_stores_the_status_page_settings(db_session, officer):
    created = await _created(db_session, officer)

    stored = await MembershipPipelineService(db_session).get_pipeline(
        str(created.id), str(officer.organization_id)
    )
    assert _visible_settings(stored) == EXPECTED


async def test_a_copy_hides_what_the_original_hid(db_session, officer):
    svc = MembershipPipelineService(db_session)
    org_id = str(officer.organization_id)
    source = await _created(db_session, officer)
    # Set directly, so this fails on the copy and not on the create above.
    await svc.update_pipeline(
        str(source.id),
        org_id,
        {"public_status_enabled": True, "public_show_future_stages": False},
    )
    for step in (await svc.get_pipeline(str(source.id), org_id)).steps:
        step.public_visible = step.name != "Background check"
        step.notify_prospect_on_completion = step.name == "Application"
    await db_session.flush()

    copied = await svc.duplicate_pipeline(str(source.id), org_id, "Recruit 2")

    assert _visible_settings(copied) == EXPECTED
