"""``assigned_only`` skill templates are readable by the member tested on them.

The template builder offers "Assigned Members Only", but nothing read it: the
list, the by-id fetch and test creation all compared visibility with
``all_members`` alone, so an assigned_only template behaved exactly like
officers_only and the member being tested on it could never open it. The
owner's decision (2026-12-12) is that a member may see an assigned_only
template when a skill test on it names them as the candidate.
"""

import uuid
from types import SimpleNamespace

import pytest
from fastapi import HTTPException

pytestmark = pytest.mark.integration


async def _department(db_session):
    from app.models.skills_testing import SkillTemplate, SkillTest
    from app.models.user import Organization, User, UserStatus

    org = Organization(
        id=str(uuid.uuid4()),
        name="Assigned Only",
        slug=f"ao-{uuid.uuid4().hex[:8]}",
    )
    db_session.add(org)
    await db_session.flush()

    def member(first):
        handle = uuid.uuid4().hex[:8]
        return User(
            id=str(uuid.uuid4()),
            organization_id=org.id,
            username=f"m-{handle}",
            email=f"{handle}@ao.test",
            first_name=first,
            last_name="Reyes",
            password_hash="x",
            status=UserStatus.ACTIVE,
        )

    tested, untested = member("Dana"), member("Sam")

    def template(name, visibility):
        return SkillTemplate(
            id=str(uuid.uuid4()),
            organization_id=org.id,
            name=name,
            sections=[],
            status="published",
            visibility=visibility,
        )

    templates = {
        "all": template("A all members", "all_members"),
        "officers": template("B officers only", "officers_only"),
        "assigned": template("C assigned only", "assigned_only"),
        "assigned_elsewhere": template("D assigned to nobody", "assigned_only"),
    }
    db_session.add_all([tested, untested, *templates.values()])
    await db_session.flush()
    db_session.add(
        SkillTest(
            id=str(uuid.uuid4()),
            organization_id=org.id,
            template_id=templates["assigned"].id,
            candidate_id=tested.id,
            status="completed",
            is_practice=False,
        )
    )
    await db_session.flush()
    return tested, untested, templates


def _viewer(user):
    return SimpleNamespace(
        id=user.id,
        organization_id=user.organization_id,
        username=user.username,
        first_name=user.first_name,
        last_name=user.last_name,
        roles=[],
        positions=[],
        rank=None,
    )


async def _listed_names(db_session, user):
    from app.api.v1.endpoints.skills_testing import list_templates

    items = await list_templates(
        status_filter=None,
        category=None,
        visibility=None,
        limit=100,
        offset=0,
        db=db_session,
        current_user=_viewer(user),
    )
    return [item.name for item in items]


class TestAssignedOnlyTemplates:
    async def test_the_candidate_lists_the_template_they_were_tested_on(
        self, db_session
    ):
        tested, _untested, _templates = await _department(db_session)

        assert await _listed_names(db_session, tested) == [
            "A all members",
            "C assigned only",
        ]

    async def test_another_member_does_not_list_it(self, db_session):
        _tested, untested, _templates = await _department(db_session)

        assert await _listed_names(db_session, untested) == ["A all members"]

    async def test_the_candidate_can_open_it_by_id(self, db_session):
        from app.api.v1.endpoints.skills_testing import get_template

        tested, _untested, templates = await _department(db_session)

        found = await get_template(
            template_id=uuid.UUID(templates["assigned"].id),
            db=db_session,
            current_user=_viewer(tested),
        )

        assert found.id == templates["assigned"].id

    @pytest.mark.parametrize("key", ["assigned_elsewhere", "officers"])
    async def test_a_template_they_were_not_tested_on_stays_hidden(
        self, db_session, key
    ):
        from app.api.v1.endpoints.skills_testing import get_template

        tested, _untested, templates = await _department(db_session)

        with pytest.raises(HTTPException) as raised:
            await get_template(
                template_id=uuid.UUID(templates[key].id),
                db=db_session,
                current_user=_viewer(tested),
            )

        assert raised.value.status_code == 404


class TestAssignedOnlyGrantsComeFromOfficers:
    """Seeing an assigned_only sheet must not let a member hand it on.

    Any test naming a member as candidate grants them the sheet, so a member
    who could start a test on it for somebody else would pass access to
    whoever they chose, and that member could do the same. Only an officer
    assigns the sheet; a member who can see it may practise it themselves.
    """

    async def _create(self, db_session, examiner, candidate, template):
        from unittest.mock import AsyncMock, patch

        from app.api.v1.endpoints.skills_testing import create_test
        from app.schemas.skills_testing import SkillTestCreate

        with patch(
            "app.api.v1.endpoints.skills_testing._assert_skills_testing_offered",
            AsyncMock(),
        ):
            return await create_test(
                test_data=SkillTestCreate(
                    template_id=uuid.UUID(template.id),
                    candidate_id=uuid.UUID(candidate.id),
                    is_practice=True,
                ),
                db=db_session,
                current_user=_viewer(examiner),
            )

    async def test_a_member_cannot_test_another_member_on_it(self, db_session):
        tested, untested, templates = await _department(db_session)

        with pytest.raises(HTTPException) as raised:
            await self._create(db_session, tested, untested, templates["assigned"])

        assert raised.value.status_code == 403
        assert await _listed_names(db_session, untested) == ["A all members"]

    async def test_a_member_may_still_practise_it_themselves(self, db_session):
        tested, _untested, templates = await _department(db_session)

        created = await self._create(db_session, tested, tested, templates["assigned"])

        assert str(created.candidate_id) == tested.id
