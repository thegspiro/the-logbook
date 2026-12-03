"""An officer-granted training waiver cannot be stored in a shape that lies.

Found in the 2026-11-30 waiver review and reproduced against a live install:
an edit could leave the end before the start (a waiver that excuses nothing
while every screen lists it as granted), an unknown waiver type was stored as
"other" (a medical waiver typed "MEDICAL" lost its classification), and an
empty requirement list was stored, which every reader treats as "all
requirements".
"""

import uuid
from datetime import date
from types import SimpleNamespace

import pytest
from fastapi import BackgroundTasks, HTTPException
from pydantic import ValidationError

from app.api.v1.endpoints.training_waivers import (
    TrainingWaiverCreate,
    TrainingWaiverUpdate,
    create_training_waiver,
    update_training_waiver,
)
from app.models.training import TrainingWaiverType
from app.models.user import Organization, User, UserStatus


@pytest.mark.unit
class TestTheSchemas:
    def test_a_type_in_capitals_is_read_as_the_type(self):
        data = TrainingWaiverCreate(
            user_id="u", waiver_type="MEDICAL", start_date=date(2026, 1, 1)
        )
        assert data.waiver_type is TrainingWaiverType.MEDICAL

    @pytest.mark.parametrize("model", [TrainingWaiverCreate, TrainingWaiverUpdate])
    def test_an_unknown_type_is_refused(self, model):
        with pytest.raises(ValidationError):
            model(user_id="u", waiver_type="sabbatical", start_date=date(2026, 1, 1))

    @pytest.mark.parametrize("model", [TrainingWaiverCreate, TrainingWaiverUpdate])
    def test_an_empty_requirement_list_is_refused(self, model):
        with pytest.raises(ValidationError, match="at least one requirement"):
            model(user_id="u", start_date=date(2026, 1, 1), requirement_ids=[])

    def test_no_requirement_list_still_means_every_requirement(self):
        data = TrainingWaiverCreate(user_id="u", start_date=date(2026, 1, 1))
        assert data.requirement_ids is None


async def _setup(db_session):
    org = Organization(
        id=str(uuid.uuid4()),
        name="Waiver Validation FD",
        slug=f"waiver-valid-{uuid.uuid4().hex[:8]}",
        timezone="UTC",
    )
    db_session.add(org)
    await db_session.flush()
    users = []
    for handle in ("officer", "member"):
        user = User(
            id=str(uuid.uuid4()),
            organization_id=org.id,
            username=f"wv-{handle}-{uuid.uuid4().hex[:6]}",
            email=f"{handle}-{uuid.uuid4().hex[:6]}@waiver.test",
            first_name=handle.title(),
            last_name="Member",
            password_hash="x",
            status=UserStatus.ACTIVE,
        )
        db_session.add(user)
        users.append(user)
    await db_session.flush()
    officer, member = users
    actor = SimpleNamespace(
        id=officer.id, organization_id=org.id, username=officer.username
    )
    created = await create_training_waiver(
        TrainingWaiverCreate(
            user_id=str(member.id),
            waiver_type="medical",
            start_date=date(2026, 1, 1),
            end_date=date(2026, 3, 31),
        ),
        background_tasks=BackgroundTasks(),
        db=db_session,
        current_user=actor,
    )
    return actor, created


@pytest.mark.integration
class TestAnEdit:
    async def test_cannot_move_the_start_past_the_end(self, db_session):
        actor, created = await _setup(db_session)
        with pytest.raises(HTTPException) as refused:
            await update_training_waiver(
                created.id,
                TrainingWaiverUpdate(start_date=date(2026, 6, 1)),
                background_tasks=BackgroundTasks(),
                db=db_session,
                current_user=actor,
            )
        assert refused.value.status_code == 400

    async def test_cannot_move_the_end_before_the_start(self, db_session):
        actor, created = await _setup(db_session)
        with pytest.raises(HTTPException) as refused:
            await update_training_waiver(
                created.id,
                TrainingWaiverUpdate(end_date=date(2025, 12, 1)),
                background_tasks=BackgroundTasks(),
                db=db_session,
                current_user=actor,
            )
        assert refused.value.status_code == 400

    async def test_can_move_both_together(self, db_session):
        actor, created = await _setup(db_session)
        updated = await update_training_waiver(
            created.id,
            TrainingWaiverUpdate(
                start_date=date(2026, 6, 1), end_date=date(2026, 8, 31)
            ),
            background_tasks=BackgroundTasks(),
            db=db_session,
            current_user=actor,
        )
        assert (updated.start_date, updated.end_date) == (
            date(2026, 6, 1),
            date(2026, 8, 31),
        )

    async def test_can_still_make_it_permanent(self, db_session):
        actor, created = await _setup(db_session)
        updated = await update_training_waiver(
            created.id,
            TrainingWaiverUpdate(end_date=None),
            background_tasks=BackgroundTasks(),
            db=db_session,
            current_user=actor,
        )
        assert updated.end_date is None
