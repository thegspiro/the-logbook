"""What the applicant pipeline keeps when it is copied, edited or deleted.

Every case here was a value the screens show that the service lost, changed
or worked out differently from the task that acts on it.
"""

import uuid
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace

import pytest
from pydantic import ValidationError
from sqlalchemy import select, text

from app.api.v1.endpoints.membership_pipeline import get_pipeline
from app.models.election import Election, ElectionStatus
from app.models.event import Event, EventType
from app.models.membership_pipeline import (
    MembershipPipelineStep,
    ProspectiveMember,
    ProspectStatus,
)
from app.models.user import Position
from app.schemas.membership_pipeline import (
    PipelineResponse,
    PipelineStepUpdate,
    ProspectCreate,
    ProspectResponse,
    ProspectUpdate,
)
from app.services.membership_pipeline_service import MembershipPipelineService
from app.services.report_tables import build_export_table
from app.services.reports_service import ReportsService

pytestmark = pytest.mark.integration


def _uid() -> str:
    return str(uuid.uuid4())


@pytest.fixture
async def org(db_session):
    org_id, admin_id = _uid(), _uid()
    await db_session.execute(
        text(
            "INSERT INTO organizations (id, name, slug, timezone, active) "
            "VALUES (:id, 'Test Dept', :slug, 'America/New_York', 1)"
        ),
        {"id": org_id, "slug": f"rec-{org_id[:8]}"},
    )
    await db_session.execute(
        text(
            "INSERT INTO users (id, organization_id, username, email, first_name, "
            "last_name, status) VALUES (:id, :org, :un, :em, 'Ad', 'Min', 'active')"
        ),
        {
            "id": admin_id,
            "org": org_id,
            "un": f"a-{admin_id[:8]}",
            "em": f"a-{admin_id[:8]}@example.com",
        },
    )
    await db_session.flush()
    return org_id, admin_id


async def _pipeline(service, org_id, *stages, **kwargs):
    pipeline = await service.create_pipeline(
        organization_id=org_id, name="Applicants", **kwargs
    )
    for stage in stages:
        await service.add_step(pipeline.id, org_id, dict(stage))
    return await service.get_pipeline(pipeline.id, org_id)


async def _applicant(service, org_id, pipeline_id, **data):
    return await service.create_prospect(
        organization_id=org_id,
        data={
            "first_name": "Pat",
            "last_name": "X" + _uid()[:4],
            "email": f"p-{_uid()[:8]}@example.com",
            "pipeline_id": pipeline_id,
            **data,
        },
    )


REVIEW = {"name": "Review", "step_type": "manual_approval"}
DECISION = {"name": "Decision", "step_type": "manual_approval"}


async def _age(db_session, prospect_id, days):
    await db_session.execute(
        text(
            "UPDATE prospective_members SET updated_at = "
            "UTC_TIMESTAMP() - INTERVAL :days DAY WHERE id = :id"
        ),
        {"id": prospect_id, "days": days},
    )
    await db_session.flush()
    db_session.expire_all()


class TestDeletingAPipeline:
    async def test_closed_applications_outlive_their_pipeline(self, db_session, org):
        org_id, admin = org
        service = MembershipPipelineService(db_session)
        pipeline = await _pipeline(service, org_id, REVIEW)
        applicant = await _applicant(service, org_id, pipeline.id)
        await service.set_prospect_status(
            applicant.id, org_id, "rejected", admin, "Not eligible"
        )
        applicant_id = applicant.id

        assert await service.delete_pipeline(pipeline.id, org_id) is True

        db_session.expire_all()
        kept = await db_session.get(ProspectiveMember, applicant_id)
        assert kept is not None
        assert kept.status == ProspectStatus.REJECTED
        assert kept.pipeline_id is None

    async def test_deleting_the_final_stage_passes_the_mark_on(self, db_session, org):
        org_id, _ = org
        service = MembershipPipelineService(db_session)
        pipeline = await _pipeline(
            service, org_id, REVIEW, {**DECISION, "is_final_step": True}
        )

        await service.delete_step(pipeline.steps[-1].id, pipeline.id, org_id)

        after = await service.get_pipeline(pipeline.id, org_id)
        assert [(s.name, s.is_final_step) for s in after.steps] == [("Review", True)]


class TestCopyingAPipeline:
    async def test_a_copy_keeps_what_applicants_are_shown_and_told(
        self, db_session, org
    ):
        org_id, admin = org
        service = MembershipPipelineService(db_session)
        source = await _pipeline(
            service,
            org_id,
            {
                **REVIEW,
                "public_visible": False,
                "notify_prospect_on_completion": True,
                "config": {"approver_roles": ["chief"]},
            },
            DECISION,
            public_status_enabled=True,
            public_show_future_stages=False,
        )
        source.report_stage_groups = [
            {"name": "Early", "step_ids": [str(source.steps[0].id)]}
        ]
        await db_session.commit()

        copy = await service.duplicate_pipeline(source.id, org_id, "Copy", admin)

        assert copy.public_status_enabled is True
        assert copy.public_show_future_stages is False
        assert copy.steps[0].public_visible is False
        assert copy.steps[0].notify_prospect_on_completion is True
        assert copy.steps[0].config == {"approver_roles": ["chief"]}
        assert copy.report_stage_groups == [
            {"name": "Early", "step_ids": [str(copy.steps[0].id)]}
        ]

    async def test_stages_sent_with_a_new_pipeline_get_the_same_checks(
        self, db_session, org
    ):
        org_id, _ = org
        service = MembershipPipelineService(db_session)
        created = await service.create_pipeline(
            organization_id=org_id,
            name="One go",
            steps=[{"name": "Questions", "step_type": "follow_up_form"}],
        )
        assert created.steps[0].config == {"auto_advance": True}

        with pytest.raises(ValueError, match="percent"):
            await service.create_pipeline(
                organization_id=org_id,
                name="Bad vote",
                steps=[
                    {
                        "name": "Vote",
                        "step_type": "election_vote",
                        "config": {
                            "victory_condition": "supermajority",
                            "victory_percentage": 500,
                        },
                    }
                ],
            )


class TestTwoApplicationsCannotShareAnEmail:
    async def test_editing_to_another_applicants_email_says_whose_it_is(
        self, db_session, org
    ):
        org_id, admin = org
        service = MembershipPipelineService(db_session)
        pipeline = await _pipeline(service, org_id, REVIEW)
        first = await _applicant(
            service, org_id, pipeline.id, first_name="Alex", last_name="Holder"
        )
        second = await _applicant(service, org_id, pipeline.id)

        with pytest.raises(ValueError, match="Alex Holder"):
            await service.update_prospect(
                second.id, org_id, {"email": first.email.upper()}, admin
            )

    async def test_reactivating_beside_a_newer_application_is_refused(
        self, db_session, org
    ):
        org_id, admin = org
        service = MembershipPipelineService(db_session)
        pipeline = await _pipeline(service, org_id, REVIEW)
        older = await _applicant(service, org_id, pipeline.id)
        email = older.email
        await service.set_prospect_status(older.id, org_id, "withdrawn", admin)
        await _applicant(
            service,
            org_id,
            pipeline.id,
            email=email,
            first_name="Alex",
            last_name="Again",
        )

        with pytest.raises(ValueError, match="Alex Again"):
            await service.set_prospect_status(older.id, org_id, "active", admin)

    async def test_an_edited_email_is_stored_as_a_new_one_is(self, db_session, org):
        org_id, admin = org
        service = MembershipPipelineService(db_session)
        pipeline = await _pipeline(service, org_id, REVIEW)
        applicant = await _applicant(service, org_id, pipeline.id)

        updated = await service.update_prospect(
            applicant.id, org_id, {"email": "  New.Address@Example.com "}, admin
        )
        assert updated.email == "new.address@example.com"


class TestWhatCountsAsActivity:
    """The inactivity sweep and the board read ``updated_at``; an interview,
    a document or a linked event wrote only its own row, so an applicant
    being interviewed was warned, then made inactive."""

    async def _idle_applicant(self, db_session, org_id):
        service = MembershipPipelineService(db_session)
        pipeline = await _pipeline(
            service,
            org_id,
            REVIEW,
            inactivity_config={"timeout_preset": "custom", "custom_timeout_days": 10},
        )
        applicant_id = (await _applicant(service, org_id, pipeline.id)).id
        await _age(db_session, applicant_id, 20)
        return service, applicant_id

    async def test_an_interview_is_activity(self, db_session, org):
        org_id, admin = org
        service, applicant_id = await self._idle_applicant(db_session, org_id)
        assert len(await service.check_inactivity(org_id)) == 1

        await service.create_interview(applicant_id, org_id, admin, notes="Good")

        db_session.expire_all()
        assert await service.check_inactivity(org_id) == []

    async def test_the_warning_itself_is_not(self, db_session, org):
        org_id, admin = org
        service = MembershipPipelineService(db_session)
        pipeline = await _pipeline(
            service,
            org_id,
            REVIEW,
            inactivity_config={"timeout_preset": "custom", "custom_timeout_days": 10},
        )
        applicant = await _applicant(service, org_id, pipeline.id)
        applicant_id = applicant.id
        await _age(db_session, applicant_id, 9)

        result = await service.process_inactivity_warnings(org_id, processed_by=admin)
        assert result["warnings_sent"] == 1

        db_session.expire_all()
        assert [w["days_inactive"] for w in await service.check_inactivity(org_id)] == [
            9
        ]

    async def test_the_board_warns_on_the_rule_the_sweep_acts_on(self, db_session, org):
        org_id, _ = org
        service, applicant_id = await self._idle_applicant(db_session, org_id)

        rows, _ = await service.list_prospects(org_id)
        shown = service.enrich_prospect_list_item(rows[0], datetime.now(timezone.utc))

        assert str(rows[0].id) == str(applicant_id)
        assert shown["inactivity_alert_level"] == "critical"
        assert shown["inactivity_timeout_days"] == 10
        stats = await service.get_pipeline_stats(rows[0].pipeline_id, org_id)
        assert stats["warning_count"] == 1


class TestSmallerRecords:
    async def test_a_same_day_conversion_averages_zero_days_not_no_data(
        self, db_session, org
    ):
        org_id, _ = org
        service = MembershipPipelineService(db_session)
        pipeline = await _pipeline(service, org_id, REVIEW)
        applicant = await _applicant(service, org_id, pipeline.id)
        await db_session.execute(
            text(
                "UPDATE prospective_members SET status = 'transferred', "
                "transferred_at = created_at WHERE id = :id"
            ),
            {"id": applicant.id},
        )
        await db_session.commit()

        stats = await service.get_pipeline_stats(pipeline.id, org_id)
        assert stats["avg_days_to_transfer"] == 0.0

    async def test_nobody_decided_is_not_a_zero_percent_conversion(
        self, db_session, org
    ):
        org_id, _ = org
        service = MembershipPipelineService(db_session)
        pipeline = await _pipeline(service, org_id, REVIEW)
        await _applicant(service, org_id, pipeline.id)
        await db_session.commit()

        stats = await service.get_pipeline_stats(pipeline.id, org_id)
        assert stats["conversion_rate"] is None

        report = await ReportsService(db_session).generate_report(
            org_id, "pipeline_overview", filters={"pipeline_id": str(pipeline.id)}
        )
        assert report["total_applicants"] == 1
        assert report["conversion_rate"] is None
        assert report["avg_days_to_convert"] is None
        assert report["yearly_trends"][0]["conversion_rate"] is None
        assert report["yearly_trends"][0]["avg_days_to_convert"] is None
        figures = dict(build_export_table("pipeline_overview", report).kpis)
        assert figures["Avg Days to Convert"] == "N/A"
        assert figures["Decision Conversion"] == "N/A"

    async def test_a_linked_event_names_its_directory_location(self, db_session, org):
        org_id, admin = org
        service = MembershipPipelineService(db_session)
        pipeline = await _pipeline(service, org_id, REVIEW)
        applicant = await _applicant(service, org_id, pipeline.id)
        location_id = _uid()
        await db_session.execute(
            text(
                "INSERT INTO locations (id, organization_id, name, is_active) "
                "VALUES (:id, :org, 'Station 6', 1)"
            ),
            {"id": location_id, "org": org_id},
        )
        start = datetime.now(timezone.utc) + timedelta(days=3)
        event = Event(
            organization_id=org_id,
            title="Open House",
            event_type=EventType.OTHER,
            location_id=location_id,
            start_datetime=start,
            end_datetime=start + timedelta(hours=2),
        )
        db_session.add(event)
        await db_session.flush()

        linked = await service.link_event(applicant.id, event.id, org_id, admin)
        listed = await service.list_event_links(applicant.id, org_id)

        assert linked["event_location"] == "Station 6"
        assert listed[0]["event_location"] == "Station 6"

    async def test_a_ballot_for_an_applicant_does_not_call_them_a_member(
        self, db_session, org
    ):
        org_id, admin = org
        service = MembershipPipelineService(db_session)
        pipeline = await _pipeline(service, org_id, REVIEW)
        applicant = await _applicant(service, org_id, pipeline.id)
        package = await service.create_election_package(
            applicant.id, org_id, created_by=admin
        )
        applicant_id = applicant.id
        with pytest.raises(ValueError, match="Mark this election package as ready"):
            await service.assign_package_to_election(
                applicant_id, org_id, _uid(), admin
            )
        package.status = "ready"
        election = Election(
            organization_id=org_id,
            title="Vote",
            status=ElectionStatus.DRAFT,
            election_type="general",
            start_date=datetime.now(timezone.utc),
            end_date=datetime.now(timezone.utc) + timedelta(days=1),
        )
        db_session.add(election)
        await db_session.commit()
        election_id = election.id

        await service.assign_package_to_election(
            applicant.id, org_id, election_id, admin
        )

        items = (
            await db_session.execute(
                text("SELECT ballot_items FROM elections WHERE id = :id"),
                {"id": election_id},
            )
        ).scalar_one()
        assert "probationary to regular" not in items
        assert "into the organization" in items
        with pytest.raises(ValueError, match="already been added to a ballot"):
            await service.assign_package_to_election(
                applicant_id, org_id, election_id, admin
            )

    async def test_a_blank_subject_falls_back_to_the_standard_one(
        self, db_session, org, monkeypatch
    ):
        org_id, _ = org
        service = MembershipPipelineService(db_session)
        pipeline = await _pipeline(service, org_id, REVIEW)
        applicant = await _applicant(service, org_id, pipeline.id)
        step = (
            await db_session.execute(
                select(MembershipPipelineStep).where(
                    MembershipPipelineStep.pipeline_id == pipeline.id
                )
            )
        ).scalar_one()
        subjects: list[str] = []

        async def _send(self, **kwargs):
            subjects.append(kwargs["subject"])
            return 1, 0

        monkeypatch.setattr("app.services.email_service.EmailService.send_email", _send)
        for blank in ("", "   ", None):
            step.config = {"email_subject": blank}
            assert await service._send_stage_email(applicant, step) is True
        assert subjects == ["Update on Your Membership Application"] * 3


class TestStageRulesTheEditorOffers:
    """Each of these is a box in the stage editor that nothing read."""

    async def _seat(self, db_session, org_id, *names):
        users = {}
        for name in names:
            user_id, position_id = _uid(), _uid()
            await db_session.execute(
                text(
                    "INSERT INTO users (id, organization_id, username, email, "
                    "first_name, last_name, status) VALUES (:id, :org, :un, :em, "
                    "'S', :ln, 'active')"
                ),
                {
                    "id": user_id,
                    "org": org_id,
                    "un": f"s-{user_id[:8]}",
                    "em": f"s-{user_id[:8]}@example.com",
                    "ln": name,
                },
            )
            db_session.add(
                Position(
                    id=position_id,
                    organization_id=org_id,
                    name=name.title(),
                    slug=name,
                    permissions=[],
                )
            )
            await db_session.flush()
            await db_session.execute(
                text(
                    "INSERT INTO user_positions (user_id, position_id) "
                    "VALUES (:u, :p)"
                ),
                {"u": user_id, "p": position_id},
            )
            users[name] = user_id
        await db_session.flush()
        return users

    async def test_an_approval_that_needs_a_note_waits_for_one(self, db_session, org):
        org_id, admin = org
        service = MembershipPipelineService(db_session)
        pipeline = await _pipeline(
            service, org_id, {**REVIEW, "config": {"require_notes": True}}, DECISION
        )
        applicant_id = (await _applicant(service, org_id, pipeline.id)).id
        step_id = pipeline.steps[0].id

        with pytest.raises(ValueError, match="Add a note"):
            await service.complete_step(applicant_id, org_id, step_id, admin, "  ")
        moved = await service.complete_step(
            applicant_id, org_id, step_id, admin, "References were strong"
        )
        assert str(moved.current_step_id) == str(pipeline.steps[1].id)

    async def test_signatures_taken_in_order(self, db_session, org):
        org_id, _ = org
        service = MembershipPipelineService(db_session)
        users = await self._seat(db_session, org_id, "captain", "trustee")
        pipeline = await _pipeline(
            service,
            org_id,
            {
                "name": "Officers",
                "step_type": "multi_approval",
                "config": {
                    "required_approvers": ["captain", "trustee"],
                    "approval_order": "sequential",
                    "require_notes": True,
                },
            },
            DECISION,
        )
        applicant_id = (await _applicant(service, org_id, pipeline.id)).id
        step_id = pipeline.steps[0].id

        assert await service.list_pending_sign_offs(org_id, users["trustee"]) == []
        first = await service.list_pending_sign_offs(org_id, users["captain"])
        assert first[0]["requires_note"] is True

        with pytest.raises(ValueError, match="signed in order"):
            await service.record_step_approval(
                applicant_id, org_id, step_id, users["trustee"], "trustee", "Yes"
            )
        with pytest.raises(ValueError, match="Add a note"):
            await service.record_step_approval(
                applicant_id, org_id, step_id, users["captain"], "captain"
            )
        await service.record_step_approval(
            applicant_id, org_id, step_id, users["captain"], "captain", "Yes"
        )
        assert len(await service.list_pending_sign_offs(org_id, users["trustee"])) == 1

        done = await service.record_step_approval(
            applicant_id, org_id, step_id, users["trustee"], "trustee", "Agreed"
        )
        assert str(done.current_step_id) == str(pipeline.steps[1].id)

    async def test_one_file_of_each_type_when_the_stage_says_so(
        self, db_session, org, monkeypatch
    ):
        org_id, admin = org
        monkeypatch.setattr(
            "app.services.membership_pipeline_service.prospect_document_path",
            lambda path, _org: path,
        )
        service = MembershipPipelineService(db_session)
        pipeline = await _pipeline(
            service,
            org_id,
            {
                "name": "Paperwork",
                "step_type": "document_upload",
                "config": {
                    "required_document_types": ["Photo ID", ""],
                    "allow_multiple": False,
                },
            },
            DECISION,
        )
        applicant_id = (await _applicant(service, org_id, pipeline.id)).id
        step_id = pipeline.steps[0].id

        async def _file(document_type):
            return await service.add_prospect_document(
                applicant_id,
                org_id,
                document_type,
                "scan.pdf",
                "/x/scan.pdf",
                step_id=step_id,
                uploaded_by=admin,
            )

        await _file("Photo ID")
        with pytest.raises(ValueError, match="already on file"):
            await _file(" photo id")

        # The blank row in the stage's list is not a document to wait for.
        moved = await service.complete_step(applicant_id, org_id, step_id, admin)
        assert str(moved.current_step_id) == str(pipeline.steps[1].id)


class TestWhatTheScreensSend:
    @pytest.mark.parametrize("days", [0, -5])
    def test_a_stage_timeout_is_at_least_a_day(self, days):
        with pytest.raises(ValidationError):
            PipelineStepUpdate(inactivity_timeout_days=days)

    def test_an_applicants_email_has_to_be_one(self):
        with pytest.raises(ValidationError):
            ProspectCreate(first_name="A", last_name="B", email="not an email")
        with pytest.raises(ValidationError):
            ProspectUpdate(email="missing-at.example.com")


class TestWhatTheScreensRead:
    async def test_an_opened_pipeline_counts_its_applicants(self, db_session, org):
        """The settings screen warns before changing the stages of a pipeline in
        use, and says how many records a delete touches. Both read a count only
        the list carried."""
        org_id, admin = org
        service = MembershipPipelineService(db_session)
        pipeline = await _pipeline(service, org_id, REVIEW)
        await _applicant(service, org_id, pipeline.id)
        closed = await _applicant(service, org_id, pipeline.id)
        await service.set_prospect_status(closed.id, org_id, "withdrawn", admin)

        opened = await get_pipeline(
            uuid.UUID(pipeline.id),
            db=db_session,
            current_user=SimpleNamespace(organization_id=org_id),
        )
        body = PipelineResponse.model_validate(opened)
        assert (body.prospect_count, body.open_prospect_count) == (2, 1)

    async def test_a_completed_stage_names_who_completed_it(self, db_session, org):
        org_id, admin = org
        service = MembershipPipelineService(db_session)
        pipeline = await _pipeline(service, org_id, REVIEW, DECISION)
        applicant = await _applicant(service, org_id, pipeline.id)
        moved = await service.complete_step(
            applicant.id, org_id, pipeline.steps[0].id, admin
        )
        await service.attach_completer_names(moved)
        names = [
            p.completed_by_name
            for p in ProspectResponse.model_validate(moved).step_progress
            if p.status == "completed"
        ]
        assert names == ["Ad Min"]
