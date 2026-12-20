"""
Prospect Self-Access Privacy Tests

A member must never be able to read the prospective-membership record that
describes them — the file carries interview notes, recommendations and
coordinator commentary written in confidence by other members, and stays
sensitive after the applicant is elected and holds ``prospective_members.view``
in their own right.

Covers the identity-matching rules, the collection-level filtering, and the
structural guarantee that every by-id route inherits the router guard.
"""

import uuid
from datetime import date

import pytest
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.prospect_privacy import (
    block_self_prospect_access,
    load_self_prospect_ids,
    normalize_prospect_id,
)
from app.api.v1.endpoints import membership_pipeline as pipeline_endpoints
from app.models.membership_pipeline import ProspectStatus
from app.models.user import User
from app.services.membership_pipeline_service import MembershipPipelineService

pytestmark = [pytest.mark.integration]


def _uid() -> str:
    return str(uuid.uuid4())


@pytest.fixture
async def org_and_viewer(db_session: AsyncSession):
    """An organization plus a member who will also appear in the pipeline."""
    org_id = _uid()
    user_id = _uid()
    await db_session.execute(
        text(
            "INSERT INTO organizations "
            "(id, name, organization_type, slug, timezone) "
            "VALUES (:id, :name, 'fire_department', :slug, 'UTC')"
        ),
        {"id": org_id, "name": "Test Dept", "slug": f"test-{org_id[:8]}"},
    )
    await db_session.execute(
        text(
            "INSERT INTO users "
            "(id, organization_id, username, first_name, last_name, "
            "email, personal_email, date_of_birth, password_hash, status) "
            "VALUES (:id, :org, :un, 'Dana', 'Reyes', :em, :pem, :dob, "
            "'hashed', 'active')"
        ),
        {
            "id": user_id,
            "org": org_id,
            "un": f"dreyes-{org_id[:8]}",
            "em": f"dana.reyes-{org_id[:8]}@dept.example",
            "pem": f"dana-{org_id[:8]}@home.example",
            "dob": date(1988, 4, 11),
        },
    )
    await db_session.flush()

    viewer = await db_session.get(User, user_id)
    return org_id, viewer


async def _make_prospect(svc, org_id, **overrides):
    data = {
        "first_name": "Other",
        "last_name": "Applicant",
        "email": f"other-{_uid()[:8]}@example.com",
    }
    data.update(overrides)
    return await svc.create_prospect(organization_id=org_id, data=data)


# =========================================================================
# 1. Identity matching
# =========================================================================


class TestSelfProspectMatching:

    async def test_matches_department_email_case_insensitively(
        self, db_session: AsyncSession, org_and_viewer
    ):
        org_id, viewer = org_and_viewer
        svc = MembershipPipelineService(db_session)
        mine = await _make_prospect(svc, org_id, email=viewer.email.upper())

        hidden = await load_self_prospect_ids(db_session, viewer)

        assert normalize_prospect_id(mine.id) in hidden

    async def test_matches_personal_email(
        self, db_session: AsyncSession, org_and_viewer
    ):
        org_id, viewer = org_and_viewer
        svc = MembershipPipelineService(db_session)
        mine = await _make_prospect(svc, org_id, email=viewer.personal_email)

        hidden = await load_self_prospect_ids(db_session, viewer)

        assert normalize_prospect_id(mine.id) in hidden

    async def test_matches_transferred_user_back_link(
        self, db_session: AsyncSession, org_and_viewer
    ):
        """The common case: the applicant was elected and now holds the
        permission that would otherwise show them their own file."""
        org_id, viewer = org_and_viewer
        svc = MembershipPipelineService(db_session)
        mine = await _make_prospect(svc, org_id, email="unrelated@example.com")
        mine.transferred_user_id = viewer.id
        await db_session.flush()

        hidden = await load_self_prospect_ids(db_session, viewer)

        assert normalize_prospect_id(mine.id) in hidden

    async def test_matches_full_name_with_matching_date_of_birth(
        self, db_session: AsyncSession, org_and_viewer
    ):
        org_id, viewer = org_and_viewer
        svc = MembershipPipelineService(db_session)
        mine = await _make_prospect(
            svc,
            org_id,
            first_name="dana",
            last_name="REYES",
            email="applied-elsewhere@example.com",
            date_of_birth=viewer.date_of_birth,
        )

        hidden = await load_self_prospect_ids(db_session, viewer)

        assert normalize_prospect_id(mine.id) in hidden

    async def test_same_name_different_dob_is_a_different_person(
        self, db_session: AsyncSession, org_and_viewer
    ):
        """A name collision must not hide a real applicant from a coordinator."""
        org_id, viewer = org_and_viewer
        svc = MembershipPipelineService(db_session)
        namesake = await _make_prospect(
            svc,
            org_id,
            first_name="Dana",
            last_name="Reyes",
            email="dana.reyes.jr@example.com",
            date_of_birth=date(2001, 9, 30),
        )

        hidden = await load_self_prospect_ids(db_session, viewer)

        assert normalize_prospect_id(namesake.id) not in hidden

    async def test_other_org_record_is_not_matched(
        self, db_session: AsyncSession, org_and_viewer
    ):
        _, viewer = org_and_viewer
        other_org = _uid()
        await db_session.execute(
            text(
                "INSERT INTO organizations "
                "(id, name, organization_type, slug, timezone) "
                "VALUES (:id, 'Other Dept', 'fire_department', :slug, 'UTC')"
            ),
            {"id": other_org, "slug": f"other-{other_org[:8]}"},
        )
        await db_session.flush()
        svc = MembershipPipelineService(db_session)
        theirs = await _make_prospect(svc, other_org, email=viewer.email)

        hidden = await load_self_prospect_ids(db_session, viewer)

        assert normalize_prospect_id(theirs.id) not in hidden


class TestProspectIdNormalization:
    """MySQL compares ids case-insensitively and FastAPI accepts an
    unhyphenated UUID, so every spelling of an id must canonicalize the same
    way or the guard can be walked past with a re-cased path."""

    def test_uuid_spellings_canonicalize_alike(self):
        canonical = "3f2504e0-4f89-41d3-9a0c-0305e82c3301"
        for variant in (
            canonical,
            canonical.upper(),
            canonical.replace("-", ""),
            canonical.replace("-", "").upper(),
            f"  {canonical}  ",
        ):
            assert normalize_prospect_id(variant) == canonical

    def test_non_uuid_falls_back_to_lowercase(self):
        assert normalize_prospect_id("NOT-A-UUID") == "not-a-uuid"


# =========================================================================
# 2. Collection filtering
# =========================================================================


class TestSelfProspectFiltering:
    async def test_widget_summary_omits_self(
        self, db_session, org_and_viewer, monkeypatch
    ):
        org_id, viewer = org_and_viewer
        svc = MembershipPipelineService(db_session)
        mine = await _make_prospect(svc, org_id, email=viewer.email)
        theirs = await _make_prospect(svc, org_id)

        hidden = await load_self_prospect_ids(db_session, viewer)
        monkeypatch.setattr(pipeline_endpoints, "user_has_permission", lambda *_: True)
        summary = await pipeline_endpoints.pipeline_widget_summary(
            db=db_session,
            current_user=viewer,
            hidden_prospect_ids=hidden,
        )

        assert mine.id in hidden
        assert theirs.id not in hidden
        assert summary.total == 1
        assert sum(summary.by_status.values()) == 1
        assert sum(summary.aging.values()) == 1
        assert [detail["id"] for detail in summary.details] == [theirs.id]

    async def test_list_prospects_omits_self_and_adjusts_total(
        self, db_session: AsyncSession, org_and_viewer
    ):
        org_id, viewer = org_and_viewer
        svc = MembershipPipelineService(db_session)
        pipeline = await svc.create_pipeline(organization_id=org_id, name="P")
        mine = await _make_prospect(
            svc, org_id, email=viewer.email, pipeline_id=pipeline.id
        )
        theirs = await _make_prospect(svc, org_id, pipeline_id=pipeline.id)

        hidden = await load_self_prospect_ids(db_session, viewer)
        items, total = await svc.list_prospects(
            org_id, pipeline_id=pipeline.id, exclude_prospect_ids=hidden
        )

        ids = {p.id for p in items}
        assert mine.id not in ids
        assert theirs.id in ids
        assert total == 1

    async def test_kanban_board_omits_self(
        self, db_session: AsyncSession, org_and_viewer
    ):
        org_id, viewer = org_and_viewer
        svc = MembershipPipelineService(db_session)
        pipeline = await svc.create_pipeline(organization_id=org_id, name="P")
        await svc.add_step(pipeline.id, org_id, {"name": "Application"})
        mine = await _make_prospect(
            svc, org_id, email=viewer.email, pipeline_id=pipeline.id
        )
        theirs = await _make_prospect(svc, org_id, pipeline_id=pipeline.id)

        hidden = await load_self_prospect_ids(db_session, viewer)
        board = await svc.get_kanban_board(
            pipeline.id, org_id, exclude_prospect_ids=hidden
        )

        on_board = {p.id for col in board["columns"] for p in col["prospects"]}
        assert mine.id not in on_board
        assert theirs.id in on_board
        assert board["total_prospects"] == 1

    async def test_stats_counts_exclude_self(
        self, db_session: AsyncSession, org_and_viewer
    ):
        org_id, viewer = org_and_viewer
        svc = MembershipPipelineService(db_session)
        pipeline = await svc.create_pipeline(organization_id=org_id, name="P")
        step = await svc.add_step(pipeline.id, org_id, {"name": "Application"})
        await _make_prospect(svc, org_id, email=viewer.email, pipeline_id=pipeline.id)
        await _make_prospect(svc, org_id, pipeline_id=pipeline.id)

        hidden = await load_self_prospect_ids(db_session, viewer)
        stats = await svc.get_pipeline_stats(
            pipeline.id, org_id, exclude_prospect_ids=hidden
        )

        assert stats["total_prospects"] == 1
        assert stats["active_count"] == 1
        by_step = {s["stage_id"]: s["count"] for s in stats["by_step"]}
        assert by_step[step.id] == 1

    async def test_election_package_list_omits_self(
        self, db_session: AsyncSession, org_and_viewer
    ):
        org_id, viewer = org_and_viewer
        svc = MembershipPipelineService(db_session)
        pipeline = await svc.create_pipeline(organization_id=org_id, name="P")
        mine = await _make_prospect(
            svc, org_id, email=viewer.email, pipeline_id=pipeline.id
        )
        theirs = await _make_prospect(svc, org_id, pipeline_id=pipeline.id)
        for prospect in (mine, theirs):
            await svc.create_election_package(
                prospect_id=prospect.id, organization_id=org_id
            )

        hidden = await load_self_prospect_ids(db_session, viewer)
        packages = await svc.list_election_packages(org_id, exclude_prospect_ids=hidden)

        prospect_ids = {p.prospect_id for p in packages}
        assert mine.id not in prospect_ids
        assert theirs.id in prospect_ids

    async def test_no_exclusions_leaves_results_untouched(
        self, db_session: AsyncSession, org_and_viewer
    ):
        org_id, _ = org_and_viewer
        svc = MembershipPipelineService(db_session)
        pipeline = await svc.create_pipeline(organization_id=org_id, name="P")
        await _make_prospect(svc, org_id, pipeline_id=pipeline.id)

        _, total = await svc.list_prospects(
            org_id, pipeline_id=pipeline.id, exclude_prospect_ids=set()
        )

        assert total == 1


# =========================================================================
# 3. Route coverage
# =========================================================================


class TestRouterGuardCoverage:

    def test_guard_is_registered_router_wide(self):
        """Router-wide rather than per endpoint, so a by-id route added later
        cannot silently reopen the hole."""
        registered = {
            dep.dependency
            for dep in pipeline_endpoints.router.dependencies
            if dep.dependency is not None
        }

        assert block_self_prospect_access in registered


class TestGuardOverHttp:
    """End-to-end proof through the real dependency stack: a caller holding
    full ``prospective_members.manage`` is still refused their own file."""

    async def _client(self, db_session, viewer):
        from fastapi import FastAPI
        from httpx import ASGITransport, AsyncClient

        from app.api.dependencies import get_current_user
        from app.core.database import get_db

        app = FastAPI()
        app.include_router(pipeline_endpoints.router, prefix="/prospective-members")
        app.dependency_overrides[get_current_user] = lambda: viewer
        app.dependency_overrides[get_db] = lambda: db_session
        return AsyncClient(transport=ASGITransport(app=app), base_url="http://test")

    async def _grant_manage(self, db_session, org_id, viewer):
        position_id = _uid()
        await db_session.execute(
            text(
                "INSERT INTO positions "
                "(id, organization_id, name, slug, permissions) "
                "VALUES (:id, :org, 'Coordinator', :slug, :perms)"
            ),
            {
                "id": position_id,
                "org": org_id,
                "slug": f"coordinator-{position_id[:8]}",
                "perms": '["prospective_members.manage", "prospective_members.view_all"]',
            },
        )
        await db_session.execute(
            text(
                "INSERT INTO user_positions (user_id, position_id) "
                "VALUES (:uid, :pid)"
            ),
            {"uid": viewer.id, "pid": position_id},
        )
        await db_session.flush()
        await db_session.refresh(viewer, ["positions"])

    async def test_own_record_is_404_while_another_applicant_is_readable(
        self, db_session: AsyncSession, org_and_viewer
    ):
        org_id, viewer = org_and_viewer
        await self._grant_manage(db_session, org_id, viewer)
        svc = MembershipPipelineService(db_session)
        mine = await _make_prospect(svc, org_id, email=viewer.email)
        theirs = await _make_prospect(svc, org_id)

        async with await self._client(db_session, viewer) as client:
            own = await client.get(f"/prospective-members/prospects/{mine.id}")
            other = await client.get(f"/prospective-members/prospects/{theirs.id}")

        assert own.status_code == 404
        assert other.status_code == 200
        assert other.json()["id"] == theirs.id

    async def test_recased_and_unhyphenated_ids_are_also_refused(
        self, db_session: AsyncSession, org_and_viewer
    ):
        """MySQL matches ids case-insensitively and FastAPI parses an
        unhyphenated UUID, so both spellings must hit the guard."""
        org_id, viewer = org_and_viewer
        await self._grant_manage(db_session, org_id, viewer)
        svc = MembershipPipelineService(db_session)
        mine = await _make_prospect(svc, org_id, email=viewer.email)

        async with await self._client(db_session, viewer) as client:
            for spelling in (
                mine.id.upper(),
                mine.id.replace("-", ""),
                mine.id.replace("-", "").upper(),
            ):
                res = await client.get(f"/prospective-members/prospects/{spelling}")
                assert res.status_code == 404, spelling

    async def test_bulk_endpoints_refuse_the_callers_own_record(
        self, db_session: AsyncSession, org_and_viewer
    ):
        """Bulk ids arrive in the request body, where the router's
        path-parameter guard cannot see them — so the exclusion has to be
        applied explicitly, and this is what proves it is."""
        org_id, viewer = org_and_viewer
        await self._grant_manage(db_session, org_id, viewer)
        svc = MembershipPipelineService(db_session)
        pipeline = await svc.create_pipeline(organization_id=org_id, name="P")
        await svc.add_step(pipeline.id, org_id, {"name": "One"})
        await svc.add_step(pipeline.id, org_id, {"name": "Two"})
        mine = await _make_prospect(
            svc, org_id, email=viewer.email, pipeline_id=pipeline.id
        )
        theirs = await _make_prospect(svc, org_id, pipeline_id=pipeline.id)

        async with await self._client(db_session, viewer) as client:
            advanced = await client.post(
                "/prospective-members/prospects/bulk-advance",
                json={"prospect_ids": [mine.id, theirs.id]},
            )
            statused = await client.post(
                "/prospective-members/prospects/bulk-status",
                json={"prospect_ids": [mine.id], "status": "rejected"},
            )

        assert advanced.status_code == 200
        outcomes = {r["prospect_id"]: r for r in advanced.json()["results"]}
        assert outcomes[mine.id]["succeeded"] is False
        # Indistinguishable from an id that does not exist — the refusal
        # must not confirm the record is there.
        assert outcomes[mine.id]["error"] == "Prospect not found"
        assert outcomes[theirs.id]["succeeded"] is True

        assert statused.status_code == 200
        assert statused.json()["succeeded_count"] == 0

        # And the record really was left alone.
        untouched = await svc.get_prospect(mine.id, org_id)
        assert untouched.status == ProspectStatus.ACTIVE

    async def test_purge_inactive_spares_the_callers_own_record(
        self, db_session: AsyncSession, org_and_viewer
    ):
        """Purge ids arrive in the body too, and an empty list purges the whole
        tab, so neither path may reach the caller's own inactive file."""
        org_id, viewer = org_and_viewer
        await self._grant_manage(db_session, org_id, viewer)
        svc = MembershipPipelineService(db_session)
        pipeline = await svc.create_pipeline(organization_id=org_id, name="P")
        mine = await _make_prospect(
            svc, org_id, email=viewer.email, pipeline_id=pipeline.id
        )
        named = await _make_prospect(svc, org_id, pipeline_id=pipeline.id)
        unnamed = await _make_prospect(svc, org_id, pipeline_id=pipeline.id)
        for prospect in (mine, named, unnamed):
            prospect.status = ProspectStatus.INACTIVE
        await db_session.flush()

        async with await self._client(db_session, viewer) as client:
            by_id = await client.post(
                f"/prospective-members/pipelines/{pipeline.id}/purge-inactive",
                json={"confirm": True, "prospect_ids": [mine.id, named.id]},
            )
            whole_tab = await client.post(
                f"/prospective-members/pipelines/{pipeline.id}/purge-inactive",
                json={"confirm": True},
            )

        assert by_id.status_code == 200
        assert by_id.json()["purged_count"] == 1
        assert whole_tab.status_code == 200
        assert whole_tab.json()["purged_count"] == 1

        assert await svc.get_prospect(named.id, org_id) is None
        assert await svc.get_prospect(unnamed.id, org_id) is None
        assert await svc.get_prospect(mine.id, org_id) is not None

    async def test_duplicate_email_check_does_not_describe_own_application(
        self, db_session: AsyncSession, org_and_viewer
    ):
        """MP-34: typing their own email into the Add Applicant form must not
        show a coordinator the pipeline and stage of their own application,
        before submit or in the refusal. Another applicant's is still named."""
        org_id, viewer = org_and_viewer
        await self._grant_manage(db_session, org_id, viewer)
        svc = MembershipPipelineService(db_session)
        pipeline = await svc.create_pipeline(
            organization_id=org_id, name="Probationary Intake"
        )
        await svc.add_step(pipeline.id, org_id, {"name": "Chief Interview"})
        await _make_prospect(svc, org_id, email=viewer.email, pipeline_id=pipeline.id)
        theirs = await _make_prospect(svc, org_id, pipeline_id=pipeline.id)
        body = {
            "first_name": "Dana",
            "last_name": "Reyes",
            "pipeline_id": pipeline.id,
        }

        async with await self._client(db_session, viewer) as client:
            own_check = await client.post(
                "/prospective-members/prospects/check-existing",
                params={"email": viewer.email},
            )
            other_check = await client.post(
                "/prospective-members/prospects/check-existing",
                params={"email": theirs.email},
            )
            own_create = await client.post(
                "/prospective-members/prospects",
                json={**body, "email": viewer.email},
            )
            other_create = await client.post(
                "/prospective-members/prospects",
                json={**body, "email": theirs.email},
            )

        assert own_check.status_code == 200
        assert own_check.json()["existing_applicant"] is None
        assert other_check.json()["existing_applicant"]["prospect_id"] == theirs.id

        assert own_create.status_code == 409
        detail = own_create.json()["detail"]
        assert "Probationary Intake" not in detail
        assert "Chief Interview" not in detail
        assert other_create.status_code == 409
        assert "Probationary Intake" in other_create.json()["detail"]

    async def test_mutations_on_own_record_are_refused(
        self, db_session: AsyncSession, org_and_viewer
    ):
        org_id, viewer = org_and_viewer
        await self._grant_manage(db_session, org_id, viewer)
        svc = MembershipPipelineService(db_session)
        mine = await _make_prospect(svc, org_id, email=viewer.email)

        async with await self._client(db_session, viewer) as client:
            advance = await client.post(
                f"/prospective-members/prospects/{mine.id}/advance", json={}
            )
            interview = await client.post(
                f"/prospective-members/prospects/{mine.id}/interviews",
                json={"notes": "self-authored"},
            )
            activity = await client.get(
                f"/prospective-members/prospects/{mine.id}/activity"
            )

        assert advance.status_code == 404
        assert interview.status_code == 404
        assert activity.status_code == 404


class TestInterviewRouteGuard:
    """``/interviews/{interview_id}`` carries no ``{prospect_id}`` path
    parameter, so the router-level guard above — keyed on that parameter —
    never fires for it. block_self_interview_access resolves the interview
    to its owning prospect and applies the same check, so a caller who holds
    prospective_members.manage (a coordinator role a former applicant can
    hold once transferred) still cannot act on an interview filed against
    their own application by its id alone."""

    def test_guard_is_registered_on_both_interview_routes(self):
        from app.api.prospect_privacy import block_self_interview_access

        for route in pipeline_endpoints.router.routes:
            if route.path == "/interviews/{interview_id}":
                registered = {
                    dep.dependency
                    for dep in route.dependencies
                    if dep.dependency is not None
                }
                assert block_self_interview_access in registered, route.methods

    async def test_own_interview_is_404_while_anothers_is_editable(
        self, db_session: AsyncSession, org_and_viewer
    ):
        org_id, viewer = org_and_viewer
        await self._grant_manage(db_session, org_id, viewer)
        svc = MembershipPipelineService(db_session)
        mine = await _make_prospect(svc, org_id, email=viewer.email)
        theirs = await _make_prospect(svc, org_id)
        mine_interview = await svc.create_interview(
            prospect_id=mine.id, organization_id=org_id, interviewer_id=viewer.id
        )
        theirs_interview = await svc.create_interview(
            prospect_id=theirs.id, organization_id=org_id, interviewer_id=viewer.id
        )

        async with await self._client(db_session, viewer) as client:
            own_update = await client.put(
                f"/prospective-members/interviews/{mine_interview.id}",
                json={"notes": "trying to edit my own file"},
            )
            own_delete = await client.delete(
                f"/prospective-members/interviews/{mine_interview.id}"
            )
            other_update = await client.put(
                f"/prospective-members/interviews/{theirs_interview.id}",
                json={"notes": "legitimate coordinator note"},
            )

        assert own_update.status_code == 404
        assert own_delete.status_code == 404
        assert other_update.status_code == 200

        # And the caller's own interview really was left alone.
        untouched = await svc.get_interview(mine_interview.id, org_id)
        assert untouched is not None
        assert untouched.notes != "trying to edit my own file"

    async def test_another_orgs_interview_is_not_reachable_by_id(
        self, db_session: AsyncSession, org_and_viewer
    ):
        """``require_interview_access`` resolves ``interview_id`` with no
        ``{prospect_id}`` in the path to constrain it. ``ProspectInterview``
        carries no ``organization_id`` of its own (CLAUDE.md Pitfall #14a), so
        the dependency's own by-id lookup must join through the owning
        prospect and filter on it directly, rather than relying only on the
        org-scoped service call the endpoint happens to make afterward — a
        caller who holds both prospective_members.manage and
        prospective_members.view_all (a common coordinator grant) must not be
        able to resolve another organization's interview at all."""
        org_id, viewer = org_and_viewer
        await self._grant_manage(db_session, org_id, viewer)
        other_org = _uid()
        other_interviewer = _uid()
        await db_session.execute(
            text(
                "INSERT INTO organizations (id, name, organization_type, slug,"
                " timezone) VALUES (:id, 'Other Dept', 'fire_department', :slug,"
                " 'UTC')"
            ),
            {"id": other_org, "slug": f"other-{other_org[:8]}"},
        )
        await db_session.execute(
            text(
                "INSERT INTO users (id, organization_id, username, first_name,"
                " last_name, email, password_hash, status) VALUES (:id, :org,"
                " :un, 'Theirs', 'Interviewer', :em, 'hashed', 'active')"
            ),
            {
                "id": other_interviewer,
                "org": other_org,
                "un": f"ti-{other_interviewer[:8]}",
                "em": f"ti-{other_interviewer[:8]}@other.example",
            },
        )
        await db_session.flush()
        svc = MembershipPipelineService(db_session)
        theirs = await _make_prospect(svc, other_org)
        other_interview = await svc.create_interview(
            prospect_id=theirs.id,
            organization_id=other_org,
            interviewer_id=other_interviewer,
        )

        async with await self._client(db_session, viewer) as client:
            cross_org_update = await client.put(
                f"/prospective-members/interviews/{other_interview.id}",
                json={"notes": "reached from the wrong organization"},
            )
            cross_org_delete = await client.delete(
                f"/prospective-members/interviews/{other_interview.id}"
            )

        assert cross_org_update.status_code == 404
        assert cross_org_delete.status_code == 404

        untouched = await svc.get_interview(other_interview.id, other_org)
        assert untouched is not None
        assert untouched.notes != "reached from the wrong organization"

    async def _client(self, db_session, viewer):
        from fastapi import FastAPI
        from httpx import ASGITransport, AsyncClient

        from app.api.dependencies import get_current_user
        from app.core.database import get_db

        app = FastAPI()
        app.include_router(pipeline_endpoints.router, prefix="/prospective-members")
        app.dependency_overrides[get_current_user] = lambda: viewer
        app.dependency_overrides[get_db] = lambda: db_session
        return AsyncClient(transport=ASGITransport(app=app), base_url="http://test")

    async def _grant_manage(self, db_session, org_id, viewer):
        position_id = _uid()
        await db_session.execute(
            text(
                "INSERT INTO positions "
                "(id, organization_id, name, slug, permissions) "
                "VALUES (:id, :org, 'Coordinator', :slug, :perms)"
            ),
            {
                "id": position_id,
                "org": org_id,
                "slug": f"coordinator-{position_id[:8]}",
                "perms": '["prospective_members.manage", "prospective_members.view_all"]',
            },
        )
        await db_session.execute(
            text(
                "INSERT INTO user_positions (user_id, position_id) "
                "VALUES (:uid, :pid)"
            ),
            {"uid": viewer.id, "pid": position_id},
        )
        await db_session.flush()
        await db_session.refresh(viewer, ["positions"])


# =========================================================================
# 4. Client-supplied foreign keys
# =========================================================================


class TestReferringMemberIsOrgScoped:
    """``referred_by`` is the one client-supplied FK the prospect
    create/update paths accept, and it is copied onto the User record at
    transfer — so an unvalidated id does not merely dangle on the prospect,
    it lands in the members table as a cross-tenant reference."""

    async def _other_org_user(self, db_session: AsyncSession) -> str:
        other_org = _uid()
        outsider = _uid()
        await db_session.execute(
            text(
                "INSERT INTO organizations (id, name, organization_type, slug,"
                " timezone) VALUES (:id, 'Other', 'fire_department', :slug, 'UTC')"
            ),
            {"id": other_org, "slug": f"o-{other_org[:8]}"},
        )
        await db_session.execute(
            text(
                "INSERT INTO users (id, organization_id, username, first_name,"
                " last_name, email, password_hash, status) VALUES (:id, :org,"
                " :un, 'Out', 'Sider', :em, 'hashed', 'active')"
            ),
            {
                "id": outsider,
                "org": other_org,
                "un": f"out-{outsider[:8]}",
                "em": f"out-{outsider[:8]}@other.example",
            },
        )
        await db_session.flush()
        return outsider

    async def test_create_rejects_a_referrer_from_another_org(
        self, db_session: AsyncSession, org_and_viewer
    ):
        org_id, _ = org_and_viewer
        outsider = await self._other_org_user(db_session)
        svc = MembershipPipelineService(db_session)

        with pytest.raises(ValueError, match="Invalid referring member"):
            await _make_prospect(svc, org_id, referred_by=outsider)

    async def test_update_rejects_a_referrer_from_another_org(
        self, db_session: AsyncSession, org_and_viewer
    ):
        org_id, _ = org_and_viewer
        outsider = await self._other_org_user(db_session)
        svc = MembershipPipelineService(db_session)
        prospect = await _make_prospect(svc, org_id)

        with pytest.raises(ValueError, match="Invalid referring member"):
            await svc.update_prospect(prospect.id, org_id, {"referred_by": outsider})

    async def test_an_in_org_referrer_is_accepted(
        self, db_session: AsyncSession, org_and_viewer
    ):
        org_id, viewer = org_and_viewer
        svc = MembershipPipelineService(db_session)

        prospect = await _make_prospect(svc, org_id, referred_by=viewer.id)

        assert str(prospect.referred_by) == str(viewer.id)

    async def test_no_referrer_is_still_allowed(
        self, db_session: AsyncSession, org_and_viewer
    ):
        """The FK is optional — absence must not be turned into an error."""
        org_id, _ = org_and_viewer
        svc = MembershipPipelineService(db_session)

        prospect = await _make_prospect(svc, org_id, referred_by=None)

        assert prospect.referred_by is None

    async def test_the_error_does_not_confirm_the_id_exists_elsewhere(
        self, db_session: AsyncSession, org_and_viewer
    ):
        """A real id from another org and a wholly made-up one must be
        indistinguishable, or the endpoint is a cross-tenant existence oracle."""
        org_id, _ = org_and_viewer
        outsider = await self._other_org_user(db_session)
        svc = MembershipPipelineService(db_session)

        errors = []
        for candidate in (outsider, _uid()):
            with pytest.raises(ValueError, match="Invalid referring member") as excinfo:
                await _make_prospect(svc, org_id, referred_by=candidate)
            errors.append(str(excinfo.value))

        assert errors[0] == errors[1]
