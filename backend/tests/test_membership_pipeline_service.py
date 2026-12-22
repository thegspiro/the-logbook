"""
Membership pipeline service unit tests (MP2 / BXC).

Covers the pass-2 fixes:
- get_prospect populates the flat ProspectResponse.pipeline_name (BXC-2 — the
  applicant detail view renders it; it was always null off the list path).
- create_prospect / update_prospect validate a client-supplied referred_by
  (a User FK) is an in-org member (XC-1 — it wasn't in the protected set).

Mocked session — no DB.
"""

from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch

import pytest

from app.models.membership_pipeline import PipelineStepType, ProspectStatus
from app.services.membership_pipeline_service import MembershipPipelineService


def _get_prospect_db(prospect):
    db = AsyncMock()
    result = MagicMock()
    result.scalars.return_value.first.return_value = prospect
    db.execute = AsyncMock(return_value=result)
    return db


class TestGetProspectPipelineName:
    """`get_prospect` populates the flat names the response declares.

    Both are read off eager-loaded relationships rather than stored, so the
    fakes below carry `pipeline`, `target_role` and `referrer` the way a real row does —
    an absent attribute here would be a fake that has drifted from the object
    it stands in for, not a reason to soften the read.
    """

    async def test_populates_pipeline_name(self):
        prospect = SimpleNamespace(
            pipeline=SimpleNamespace(name="Recruit Class 2026"),
            target_role=None,
            referrer=None,
        )
        db = _get_prospect_db(prospect)
        out = await MembershipPipelineService(db).get_prospect("p1", "org1")
        assert out.pipeline_name == "Recruit Class 2026"

    async def test_no_pipeline_yields_none_name(self):
        prospect = SimpleNamespace(pipeline=None, target_role=None, referrer=None)
        db = _get_prospect_db(prospect)
        out = await MembershipPipelineService(db).get_prospect("p1", "org1")
        assert out.pipeline_name is None

    async def test_populates_target_role_name(self):
        prospect = SimpleNamespace(
            pipeline=None,
            target_role=SimpleNamespace(name="Safety Officer"),
            referrer=None,
        )
        db = _get_prospect_db(prospect)
        out = await MembershipPipelineService(db).get_prospect("p1", "org1")
        assert out.target_role_name == "Safety Officer"

    async def test_no_target_role_yields_none_name(self):
        prospect = SimpleNamespace(pipeline=None, target_role=None, referrer=None)
        db = _get_prospect_db(prospect)
        out = await MembershipPipelineService(db).get_prospect("p1", "org1")
        assert out.target_role_name is None

    async def test_names_an_in_org_referrer(self):
        prospect = SimpleNamespace(
            pipeline=None,
            target_role=None,
            organization_id="org1",
            referrer=SimpleNamespace(organization_id="org1", display_name="Jo Avery"),
        )
        db = _get_prospect_db(prospect)
        out = await MembershipPipelineService(db).get_prospect("p1", "org1")
        assert out.referred_by_name == "Jo Avery"

    async def test_does_not_name_another_department_s_referrer(self):
        prospect = SimpleNamespace(
            pipeline=None,
            target_role=None,
            organization_id="org1",
            referrer=SimpleNamespace(organization_id="org2", display_name="Pat"),
        )
        db = _get_prospect_db(prospect)
        out = await MembershipPipelineService(db).get_prospect("p1", "org1")
        assert out.referred_by_name is None

    async def test_missing_prospect_returns_none(self):
        db = _get_prospect_db(None)
        out = await MembershipPipelineService(db).get_prospect("p1", "org1")
        assert out is None


class TestReferredByValidation:
    """The create/update paths validate a client-supplied referred_by (a User
    FK) is in-org via the shared assert_in_org helper."""

    async def test_update_rejects_foreign_referrer(self):
        svc = MembershipPipelineService(AsyncMock())
        with patch.object(
            svc, "get_prospect", new_callable=AsyncMock, return_value=SimpleNamespace()
        ), patch(
            "app.services.membership_pipeline_service.assert_in_org",
            new_callable=AsyncMock,
            side_effect=ValueError("Invalid referring member"),
        ):
            with pytest.raises(ValueError, match="referring member"):
                await svc.update_prospect("p1", "org1", {"referred_by": "foreign-user"})

    async def test_create_rejects_foreign_referrer(self):
        svc = MembershipPipelineService(AsyncMock())
        with patch.object(
            svc,
            "_find_active_prospect_by_email",
            new_callable=AsyncMock,
            return_value=None,
        ), patch(
            "app.services.membership_pipeline_service.assert_in_org",
            new_callable=AsyncMock,
            side_effect=ValueError("Invalid referring member"),
        ):
            with pytest.raises(ValueError, match="referring member"):
                await svc.create_prospect(
                    "org1",
                    {
                        "email": "a@b.com",
                        "first_name": "A",
                        "last_name": "B",
                        "referred_by": "foreign-user",
                    },
                    "u1",
                )

    async def test_update_without_referrer_skips_validation(self):
        svc = MembershipPipelineService(AsyncMock())
        with patch.object(
            svc, "get_prospect", new_callable=AsyncMock, return_value=SimpleNamespace()
        ), patch(
            "app.services.membership_pipeline_service.assert_in_org",
            new_callable=AsyncMock,
        ) as mock_assert, patch.object(
            svc, "_log_activity", new_callable=AsyncMock
        ):
            # main's update guard is `if "referred_by" in data:` — absent key skips.
            await svc.update_prospect("p1", "org1", {})
        mock_assert.assert_not_awaited()


class TestDuplicateProspectLookup:
    async def test_current_read_uses_row_lock(self):
        db = _get_prospect_db(None)

        await MembershipPipelineService(db)._find_active_prospect_by_email(
            "org1", "applicant@example.com", current_read=True
        )

        query = db.execute.await_args.args[0]
        assert query._for_update_arg is not None

    async def test_preflight_lookup_remains_nonlocking(self):
        db = _get_prospect_db(None)

        await MembershipPipelineService(db)._find_active_prospect_by_email(
            "org1", "applicant@example.com"
        )

        query = db.execute.await_args.args[0]
        assert query._for_update_arg is None


class TestStepEmailTemplateValidation:
    """MP2-5 (pass 4): a step's client-supplied email_template_id (a FK to the
    org-scoped EmailTemplate) is validated in-org on every step writer."""

    async def test_add_step_rejects_foreign_template(self):
        svc = MembershipPipelineService(AsyncMock())
        with patch.object(
            svc,
            "get_pipeline",
            new_callable=AsyncMock,
            return_value=SimpleNamespace(steps=[]),
        ), patch(
            "app.services.membership_pipeline_service.assert_in_org",
            new_callable=AsyncMock,
            side_effect=ValueError("Invalid email template"),
        ):
            with pytest.raises(ValueError, match="email template"):
                await svc.add_step(
                    "pipe1",
                    "org1",
                    {"name": "Welcome", "email_template_id": "foreign-template"},
                )

    async def test_create_pipeline_rejects_foreign_step_template(self):
        db = AsyncMock()
        db.add = MagicMock()  # add() is sync; AsyncMock would leave a coroutine
        svc = MembershipPipelineService(db)
        with patch.object(
            svc, "_unset_default_pipeline", new_callable=AsyncMock
        ), patch(
            "app.services.membership_pipeline_service.assert_in_org",
            new_callable=AsyncMock,
            side_effect=ValueError("Invalid email template"),
        ):
            with pytest.raises(ValueError, match="email template"):
                await svc.create_pipeline(
                    "org1",
                    name="Recruits",
                    steps=[
                        {"name": "Welcome", "email_template_id": "foreign-template"}
                    ],
                )

    async def test_update_step_without_template_skips_validation(self):
        svc = MembershipPipelineService(AsyncMock())
        # config={} on both old and new so the form-integration reconciliation
        # at the tail of update_step is a no-op (no form method to patch).
        step = SimpleNamespace(id="s1", name="Old", config={})
        with patch.object(
            svc,
            "get_pipeline",
            new_callable=AsyncMock,
            return_value=SimpleNamespace(steps=[step]),
        ), patch(
            "app.services.membership_pipeline_service.assert_in_org",
            new_callable=AsyncMock,
        ) as mock_assert:
            # The update guard is `if "email_template_id" in data:` — absent skips.
            await svc.update_step("s1", "pipe1", "org1", {"name": "Renamed"})
        mock_assert.assert_not_awaited()


class TestStepInactivityOverride:
    """A per-step inactivity override has to be clearable.

    The step editor sends every field it owns on every save, so an explicit
    ``None`` here means "the coordinator unticked the custom timeout", not
    "leave it alone" — ``exclude_unset`` already dropped the fields nobody
    touched. Skipping the null would acknowledge the save with a 200 and leave
    the old override in place.
    """

    @staticmethod
    def _svc_with_step(step):
        svc = MembershipPipelineService(AsyncMock())
        return svc, patch.object(
            svc,
            "get_pipeline",
            new_callable=AsyncMock,
            return_value=SimpleNamespace(steps=[step]),
        )

    async def test_explicit_null_clears_the_override(self):
        step = SimpleNamespace(
            id="s1", name="Vote", config={}, inactivity_timeout_days=45
        )
        svc, pipeline_patch = self._svc_with_step(step)
        with pipeline_patch:
            await svc.update_step(
                "s1", "pipe1", "org1", {"inactivity_timeout_days": None}
            )
        assert step.inactivity_timeout_days is None

    async def test_absent_key_leaves_the_override_alone(self):
        step = SimpleNamespace(
            id="s1", name="Vote", config={}, inactivity_timeout_days=45
        )
        svc, pipeline_patch = self._svc_with_step(step)
        with pipeline_patch:
            await svc.update_step("s1", "pipe1", "org1", {"name": "Renamed"})
        assert step.inactivity_timeout_days == 45


class TestProspectDocumentStepValidation:
    """MP2-5 (pass 4): add_prospect_document rejects a client-supplied step_id
    that isn't in the prospect's own pipeline (the MP-5 sibling that was missed)."""

    async def test_foreign_step_rejected(self):
        svc = MembershipPipelineService(AsyncMock())
        prospect = SimpleNamespace(
            pipeline=SimpleNamespace(steps=[SimpleNamespace(id="real-step")])
        )
        with patch.object(
            svc, "get_prospect", new_callable=AsyncMock, return_value=prospect
        ):
            with pytest.raises(ValueError, match="Step does not belong"):
                await svc.add_prospect_document(
                    prospect_id="p1",
                    organization_id="org1",
                    document_type="waiver",
                    file_name="w.pdf",
                    file_path="/app/uploads/w.pdf",
                    step_id="foreign-step",
                )


class TestChecklistStepGate:
    """A checklist stage's gate grades the action_result submitted with the
    completion request, merged over any stored progress row.

    The stored row is only ever written by complete-step itself, so grading
    the stored value alone made a stage with items configured impossible to
    complete legitimately (the KNOWN_LIMITATIONS.md dead end); the gate now
    counts the submitted payload.
    """

    @staticmethod
    def _step(items, require_all=True):
        return SimpleNamespace(
            id="step-1",
            step_type=PipelineStepType.CHECKLIST,
            config={"items": items, "require_all": require_all},
        )

    @staticmethod
    def _prospect(completed):
        return SimpleNamespace(
            step_progress=[
                SimpleNamespace(
                    step_id="step-1",
                    action_result=(
                        {"completed_items": completed}
                        if completed is not None
                        else None
                    ),
                )
            ]
        )

    async def test_refuses_while_items_are_outstanding(self):
        service = MembershipPipelineService(AsyncMock())
        with pytest.raises(ValueError, match="checklist items must be"):
            await service._validate_step_completion(
                self._prospect(["Gear issued"]),
                self._step(["Gear issued", "Station tour", "Radio assigned"]),
            )

    async def test_refuses_when_nothing_has_recorded_progress(self):
        service = MembershipPipelineService(AsyncMock())
        with pytest.raises(ValueError, match="only 0 done"):
            await service._validate_step_completion(
                self._prospect(None),
                self._step(["Gear issued", "Station tour"]),
            )

    async def test_submitted_items_satisfy_the_gate(self):
        """The fix: a first-time completion carrying all items passes even
        though no progress row was ever stored."""
        service = MembershipPipelineService(AsyncMock())
        await service._validate_step_completion(
            self._prospect(None),
            self._step(["Gear issued", "Station tour"]),
            {"completed_items": ["Gear issued", "Station tour"]},
        )

    async def test_submitted_items_refused_when_incomplete(self):
        service = MembershipPipelineService(AsyncMock())
        with pytest.raises(ValueError, match="only 1 done"):
            await service._validate_step_completion(
                self._prospect(None),
                self._step(["Gear issued", "Station tour"]),
                {"completed_items": ["Gear issued"]},
            )

    async def test_submitted_key_wins_over_stored_key(self):
        """Key-level merge: the caller's payload is what gets graded, not a
        stale stored list."""
        service = MembershipPipelineService(AsyncMock())
        with pytest.raises(ValueError, match="only 1 done"):
            await service._validate_step_completion(
                self._prospect(["Gear issued", "Station tour"]),
                self._step(["Gear issued", "Station tour"]),
                {"completed_items": ["Gear issued"]},
            )

    async def test_stored_progress_still_counts_when_nothing_submitted(self):
        service = MembershipPipelineService(AsyncMock())
        await service._validate_step_completion(
            self._prospect(["Gear issued", "Station tour"]),
            self._step(["Gear issued", "Station tour"]),
        )

    async def test_allows_a_stage_with_no_items_configured(self):
        """Which is why the demo pipeline's Onboarding stage still advances."""
        service = MembershipPipelineService(AsyncMock())
        await service._validate_step_completion(self._prospect(None), self._step([]))

    async def test_allows_it_when_require_all_is_off(self):
        service = MembershipPipelineService(AsyncMock())
        await service._validate_step_completion(
            self._prospect(None),
            self._step(["Gear issued"], require_all=False),
        )


class TestMultiApprovalAndReferenceGates:
    """The other two action_result-graded gates accept the submitted payload."""

    @staticmethod
    def _prospect_without_progress():
        return SimpleNamespace(step_progress=[])

    async def test_submitted_approvals_satisfy_the_gate(self):
        service = MembershipPipelineService(AsyncMock())
        step = SimpleNamespace(
            id="step-1",
            step_type=PipelineStepType.MULTI_APPROVAL,
            config={"required_approvers": ["chief", "president"]},
        )
        await service._validate_step_completion(
            self._prospect_without_progress(),
            step,
            {"approvals": [{"role": "chief"}, {"role": "president"}]},
        )

    async def test_missing_approver_still_refused(self):
        service = MembershipPipelineService(AsyncMock())
        step = SimpleNamespace(
            id="step-1",
            step_type=PipelineStepType.MULTI_APPROVAL,
            config={"required_approvers": ["chief", "president"]},
        )
        with pytest.raises(
            ValueError, match=r"^Approval still needed from: President\.$"
        ):
            await service._validate_step_completion(
                self._prospect_without_progress(),
                step,
                {"approvals": [{"role": "chief"}]},
            )

    async def test_approval_identity_and_role_come_from_authenticated_signer(self):
        db = AsyncMock()
        query_result = MagicMock()
        query_result.scalar_one_or_none.return_value = SimpleNamespace(
            id="real-chief", positions=[SimpleNamespace(slug="chief", name="Chief")]
        )
        db.execute.return_value = query_result
        service = MembershipPipelineService(db)

        result = await service._authorized_multi_approval_result(
            "org-1",
            "real-chief",
            {"approvals": [{"role": "chief", "approved_by": "forged-user"}]},
        )

        assert result == {"approvals": [{"role": "chief", "approved_by": "real-chief"}]}

    async def test_signer_cannot_claim_another_role(self):
        db = AsyncMock()
        query_result = MagicMock()
        query_result.scalar_one_or_none.return_value = SimpleNamespace(
            id="coordinator",
            positions=[SimpleNamespace(slug="coordinator", name="Coordinator")],
        )
        db.execute.return_value = query_result
        service = MembershipPipelineService(db)

        with pytest.raises(ValueError, match="role you currently hold"):
            await service._authorized_multi_approval_result(
                "org-1", "coordinator", {"approvals": [{"role": "chief"}]}
            )

    async def test_multiple_claimed_signers_are_rejected(self):
        service = MembershipPipelineService(AsyncMock())

        with pytest.raises(ValueError, match="own signer"):
            await service._authorized_multi_approval_result(
                "org-1",
                "chief",
                {"approvals": [{"role": "chief"}, {"role": "president"}]},
            )

    async def test_submitted_references_satisfy_the_gate(self):
        service = MembershipPipelineService(AsyncMock())
        step = SimpleNamespace(
            id="step-1",
            step_type=PipelineStepType.REFERENCE_CHECK,
            config={"required_count": 2, "require_all_before_advance": True},
        )
        await service._validate_step_completion(
            self._prospect_without_progress(),
            step,
            {"references": [{"name": "A"}, {"name": "B"}]},
        )

    async def test_too_few_references_still_refused(self):
        service = MembershipPipelineService(AsyncMock())
        step = SimpleNamespace(
            id="step-1",
            step_type=PipelineStepType.REFERENCE_CHECK,
            config={"required_count": 2, "require_all_before_advance": True},
        )
        with pytest.raises(ValueError, match="only 1 received"):
            await service._validate_step_completion(
                self._prospect_without_progress(),
                step,
                {"references": [{"name": "A"}]},
            )


class TestCompleteStepActionResult:
    """complete_step feeds the submitted action_result into the gate and
    persists the merged view onto the progress row."""

    @staticmethod
    def _checklist_step():
        return SimpleNamespace(
            id="s1",
            step_type=PipelineStepType.CHECKLIST,
            config={"items": ["Gear issued", "Station tour"], "require_all": True},
            is_final_step=False,
            notify_prospect_on_completion=False,
        )

    @classmethod
    def _prospect(cls, step, progress_rows):
        return SimpleNamespace(
            id="p1",
            email=None,
            # Progression is gated on status; a stub without one is not a
            # record the service can be handed.
            status=ProspectStatus.ACTIVE,
            pipeline=SimpleNamespace(steps=[step], auto_transfer_on_approval=False),
            step_progress=progress_rows,
            current_step_id="s1",
            recruitment_hold=None,
        )

    def _service(self, prospect):
        db = AsyncMock()
        db.add = MagicMock()
        svc = MembershipPipelineService(db)
        patches = [
            patch.object(
                svc, "get_prospect", new_callable=AsyncMock, return_value=prospect
            ),
            patch.object(svc, "_log_activity", new_callable=AsyncMock),
            patch.object(
                svc, "_advance_current_step", new_callable=AsyncMock, return_value=None
            ),
            patch.object(svc, "_do_transfer", new_callable=AsyncMock),
        ]
        return svc, patches

    async def test_submitted_payload_completes_a_required_checklist(self):
        step = self._checklist_step()
        prospect = self._prospect(step, [])
        svc, patches = self._service(prospect)
        with patches[0], patches[1], patches[2], patches[3]:
            result = await svc.complete_step(
                prospect_id="p1",
                organization_id="org1",
                step_id="s1",
                completed_by="u1",
                action_result={"completed_items": ["Gear issued", "Station tour"]},
            )
        assert result is prospect
        added = svc.db.add.call_args[0][0]
        assert added.action_result == {
            "completed_items": ["Gear issued", "Station tour"]
        }

    async def test_incomplete_payload_is_still_refused(self):
        step = self._checklist_step()
        prospect = self._prospect(step, [])
        svc, patches = self._service(prospect)
        with patches[0], patches[1], patches[2], patches[3]:
            with pytest.raises(ValueError, match="checklist items"):
                await svc.complete_step(
                    prospect_id="p1",
                    organization_id="org1",
                    step_id="s1",
                    completed_by="u1",
                    action_result={"completed_items": ["Gear issued"]},
                )

    async def test_merged_result_is_persisted_over_stored_keys(self):
        step = self._checklist_step()
        existing = SimpleNamespace(
            step_id="s1",
            action_result={"notes_key": "kept", "completed_items": []},
            status=None,
            completed_at=None,
            completed_by=None,
            notes=None,
        )
        prospect = self._prospect(step, [existing])
        svc, patches = self._service(prospect)
        with patches[0], patches[1], patches[2], patches[3]:
            await svc.complete_step(
                prospect_id="p1",
                organization_id="org1",
                step_id="s1",
                completed_by="u1",
                action_result={"completed_items": ["Gear issued", "Station tour"]},
            )
        assert existing.action_result == {
            "notes_key": "kept",
            "completed_items": ["Gear issued", "Station tour"],
        }


class TestSkipNeverTransfers:
    """A skip is a coordinator bypass, not an approval: even when the skipped
    stage still carries is_final_step (e.g. left mid-pipeline by a reorder)
    and auto-transfer is on, skipping must advance — never convert the
    prospect to an active member."""

    @staticmethod
    def _pipeline_with_misplaced_final_flag():
        # required=False: a required stage refuses the skip outright, and this
        # case is about what a skip does once it is allowed.
        flagged_mid = SimpleNamespace(
            id="s1",
            sort_order=0,
            step_type=PipelineStepType.CHECKLIST,
            config={"items": ["Vote held"], "require_all": True},
            is_final_step=True,
            required=False,
            notify_prospect_on_completion=False,
        )
        actual_last = SimpleNamespace(
            id="s2",
            sort_order=1,
            step_type=PipelineStepType.CHECKLIST,
            config={},
            is_final_step=False,
            required=False,
            notify_prospect_on_completion=False,
        )
        return SimpleNamespace(
            steps=[flagged_mid, actual_last],
            auto_transfer_on_approval=True,
        )

    def _prospect(self):
        return SimpleNamespace(
            id="p1",
            email=None,
            status=ProspectStatus.ACTIVE,
            pipeline=self._pipeline_with_misplaced_final_flag(),
            step_progress=[],
            current_step_id="s1",
            recruitment_hold=None,
        )

    async def test_skip_advances_instead_of_transferring(self):
        prospect = self._prospect()
        db = AsyncMock()
        db.add = MagicMock()
        svc = MembershipPipelineService(db)
        with patch.object(
            svc, "get_prospect", new_callable=AsyncMock, return_value=prospect
        ), patch.object(svc, "_log_activity", new_callable=AsyncMock), patch.object(
            svc, "_advance_current_step", new_callable=AsyncMock, return_value=None
        ) as mock_advance, patch.object(
            svc, "_do_transfer", new_callable=AsyncMock
        ) as mock_transfer:
            result = await svc.skip_current_step(
                "p1", "org1", "coordinator", notes="bypass"
            )
        assert result is prospect
        mock_transfer.assert_not_awaited()
        mock_advance.assert_awaited_once()
        added = db.add.call_args[0][0]
        assert added.action_result == {"skipped": True}

    async def test_genuine_final_completion_still_transfers(self):
        """Regression guard for the other direction: an actual approval of
        the final stage keeps auto-transferring."""
        prospect = self._prospect()
        db = AsyncMock()
        db.add = MagicMock()
        svc = MembershipPipelineService(db)
        with patch.object(
            svc, "get_prospect", new_callable=AsyncMock, return_value=prospect
        ), patch.object(svc, "_log_activity", new_callable=AsyncMock), patch.object(
            svc, "_advance_current_step", new_callable=AsyncMock, return_value=None
        ) as mock_advance, patch.object(
            svc, "_do_transfer", new_callable=AsyncMock
        ) as mock_transfer, patch(
            "app.services.email_service.welcome_email_can_send",
            new=AsyncMock(return_value=True),
        ):
            await svc.complete_step(
                prospect_id="p1",
                organization_id="org1",
                step_id="s1",
                completed_by="u1",
                action_result={"completed_items": ["Vote held"]},
            )
        mock_transfer.assert_awaited_once()
        # The generated password reaches the member only by email, so an
        # auto-transfer asks for one, deferred until after the commit.
        assert mock_transfer.await_args.kwargs["send_welcome_email"] is True
        assert mock_transfer.await_args.kwargs["defer_welcome_email"] is True
        mock_advance.assert_not_awaited()


class TestGetProspectEagerLoadsWhatValidationReads:
    """`_validate_step_completion` must not trigger a lazy load.

    It counts `prospect.interviews` when the step is an interview_requirement.
    That is a lazy backref, so reading it mid-await raised MissingGreenlet and
    surfaced as a 500 from advance/complete — past the endpoint's ValueError
    handling, which turns real business-rule failures into a 409. Interview is
    the third stage of the default pipeline, so it blocked advancing anyone out
    of it, one at a time or in bulk.
    """

    def test_interviews_is_in_the_eager_load_list(self):
        import inspect as _inspect

        from app.services.membership_pipeline_service import (
            MembershipPipelineService,
        )

        source = _inspect.getsource(MembershipPipelineService.get_prospect)

        assert "selectinload(ProspectiveMember.interviews)" in source, (
            "get_prospect must eager-load interviews; _validate_step_completion "
            "reads it and a lazy load there raises MissingGreenlet"
        )

    def test_validation_reads_no_other_unloaded_relationship(self):
        """Guard the audit, not just the one relationship that bit us."""
        import inspect as _inspect
        import re

        from app.services.membership_pipeline_service import (
            MembershipPipelineService,
        )

        validator = _inspect.getsource(
            MembershipPipelineService._validate_step_completion
        )
        loaded = _inspect.getsource(MembershipPipelineService.get_prospect)

        # Relationship reads look like getattr(prospect, "name", ...) or
        # prospect.name — collect both and check each is eager-loaded.
        touched = set(re.findall(r'getattr\(\s*prospect,\s*"([a-z_]+)"', validator))
        for name in touched:
            assert f"ProspectiveMember.{name}" in loaded, (
                f"_validate_step_completion reads prospect.{name} but "
                "get_prospect does not eager-load it"
            )


class TestStatusStopsProgression:
    """A status other than active stops every forward path, without a database.

    The DB-backed equivalents live in test_prospect_stage_movement.py; these
    keep the guard covered where MySQL is not available, and pin it to
    complete_step specifically — the single funnel that advance, skip, an
    approver's sign-off and every integration auto-advance pass through.
    """

    @staticmethod
    def _prospect(status):
        step = SimpleNamespace(
            id="s1",
            sort_order=0,
            step_type=PipelineStepType.CHECKBOX,
            config={},
            is_final_step=False,
            notify_prospect_on_completion=False,
        )
        return SimpleNamespace(
            id="p1",
            email=None,
            status=status,
            pipeline=SimpleNamespace(steps=[step], auto_transfer_on_approval=True),
            step_progress=[],
            current_step_id="s1",
            recruitment_hold=None,
        )

    @pytest.mark.parametrize(
        ("status", "fragment"),
        [
            (ProspectStatus.ON_HOLD, "on hold"),
            (ProspectStatus.REJECTED, "rejected"),
            (ProspectStatus.WITHDRAWN, "withdrawn"),
            (ProspectStatus.INACTIVE, "inactive"),
            (ProspectStatus.TRANSFERRED, "already a member"),
        ],
    )
    async def test_complete_step_refuses_and_names_the_reason(self, status, fragment):
        prospect = self._prospect(status)
        db = AsyncMock()
        db.add = MagicMock()
        svc = MembershipPipelineService(db)

        with patch.object(
            svc, "get_prospect", new_callable=AsyncMock, return_value=prospect
        ), patch.object(svc, "_log_activity", new_callable=AsyncMock), patch.object(
            svc, "_advance_current_step", new_callable=AsyncMock, return_value=None
        ) as mock_advance, patch.object(
            svc, "_do_transfer", new_callable=AsyncMock
        ) as mock_transfer:
            with pytest.raises(ValueError, match=fragment):
                await svc.complete_step(
                    prospect_id="p1",
                    organization_id="org1",
                    step_id="s1",
                    completed_by="u1",
                )

        # Nothing was written on the way to the refusal: no progress row, no
        # advance, and — the one that matters most — no conversion to member.
        mock_advance.assert_not_called()
        mock_transfer.assert_not_called()
        db.add.assert_not_called()
        db.commit.assert_not_called()

    async def test_an_active_applicant_is_unaffected(self):
        prospect = self._prospect(ProspectStatus.ACTIVE)
        db = AsyncMock()
        db.add = MagicMock()
        svc = MembershipPipelineService(db)

        with patch.object(
            svc, "get_prospect", new_callable=AsyncMock, return_value=prospect
        ), patch.object(svc, "_log_activity", new_callable=AsyncMock), patch.object(
            svc, "_advance_current_step", new_callable=AsyncMock, return_value=None
        ) as mock_advance, patch.object(
            svc, "_do_transfer", new_callable=AsyncMock
        ):
            await svc.complete_step(
                prospect_id="p1",
                organization_id="org1",
                step_id="s1",
                completed_by="u1",
            )

        mock_advance.assert_called_once_with(prospect, "s1", entered_by="u1")


class TestElectionVoteGate:
    """An election stage refuses an advance the ballot has not cleared.

    ``ProspectElectionPackage.status`` was already authoritative — the
    Elections module writes "added_to_ballot" on assignment and
    "elected"/"not_elected" when the closed ballot is tallied — and nothing
    consulted it when an applicant was moved. The stage whose stated purpose
    is to make the membership vote binding was the one typed stage with no
    completion gate.

    Only the two states that reached a ballot are graded. "draft" and "ready"
    still advance: a department that votes at a meeting and records the
    outcome by hand never assigns a package to a ballot, and gating those
    would refuse every one of those advances. No package at all is refused.
    """

    @staticmethod
    def _step():
        return SimpleNamespace(
            id="step-1",
            step_type=PipelineStepType.ELECTION_VOTE,
            action_type=None,
            config={"voting_method": "simple_majority"},
        )

    @staticmethod
    def _service(package_status):
        db = AsyncMock()
        result = MagicMock()
        result.scalars.return_value.first.return_value = package_status
        result.scalars.return_value.all.return_value = (
            [package_status] if package_status else []
        )
        db.execute = AsyncMock(return_value=result)
        return MembershipPipelineService(db)

    @staticmethod
    def _prospect():
        return SimpleNamespace(id="p1", step_progress=[], interviews=[])

    @pytest.mark.parametrize("automated", [False, True])
    async def test_awaiting_the_result_is_refused(self, automated):
        service = self._service("added_to_ballot")
        with pytest.raises(ValueError, match="has not been decided yet"):
            await service._validate_step_completion(
                self._prospect(), self._step(), automated=automated
            )

    @pytest.mark.parametrize("automated", [False, True])
    async def test_a_rejected_applicant_is_refused(self, automated):
        """The one that converted somebody the department voted down."""
        service = self._service("not_elected")
        with pytest.raises(ValueError, match="was not elected"):
            await service._validate_step_completion(
                self._prospect(), self._step(), automated=automated
            )

    async def test_an_elected_applicant_advances(self):
        service = self._service("elected")
        await service._validate_step_completion(self._prospect(), self._step())

    @pytest.mark.parametrize("package_status", ["draft", "ready"])
    async def test_a_package_that_never_reached_a_ballot_advances(self, package_status):
        service = self._service(package_status)
        await service._validate_step_completion(self._prospect(), self._step())

    @pytest.mark.parametrize("automated", [False, True])
    async def test_a_stage_with_no_package_at_all_is_refused(self, automated):
        """The department's rule: no package, no advance. Arriving on the
        stage creates one, so none means the vote was never set up."""
        service = self._service(None)
        with pytest.raises(ValueError, match="no election package"):
            await service._validate_step_completion(
                self._prospect(), self._step(), automated=automated
            )

    async def test_complete_step_refuses_a_final_election_stage_and_converts_nobody(
        self,
    ):
        """The defect end to end: a final election stage on a pipeline with
        auto_transfer_on_approval turned an applicant the department voted
        down into a full member on one click."""
        step = SimpleNamespace(
            id="s1",
            sort_order=0,
            step_type=PipelineStepType.ELECTION_VOTE,
            action_type=None,
            config={"voting_method": "simple_majority"},
            is_final_step=True,
            notify_prospect_on_completion=False,
        )
        prospect = SimpleNamespace(
            id="p1",
            email=None,
            status=ProspectStatus.ACTIVE,
            pipeline=SimpleNamespace(steps=[step], auto_transfer_on_approval=True),
            step_progress=[],
            interviews=[],
            current_step_id="s1",
            recruitment_hold=None,
        )
        db = AsyncMock()
        db.add = MagicMock()
        result = MagicMock()
        result.scalars.return_value.first.return_value = "not_elected"
        result.scalars.return_value.all.return_value = ["not_elected"]
        db.execute = AsyncMock(return_value=result)
        svc = MembershipPipelineService(db)

        with patch.object(
            svc, "get_prospect", new_callable=AsyncMock, return_value=prospect
        ), patch.object(svc, "_log_activity", new_callable=AsyncMock), patch.object(
            svc, "_advance_current_step", new_callable=AsyncMock, return_value=None
        ) as mock_advance, patch.object(
            svc, "_do_transfer", new_callable=AsyncMock
        ) as mock_transfer:
            with pytest.raises(ValueError, match="was not elected"):
                await svc.complete_step(
                    prospect_id="p1",
                    organization_id="org1",
                    step_id="s1",
                    completed_by="u1",
                )

        mock_transfer.assert_not_called()
        mock_advance.assert_not_called()
        db.add.assert_not_called()
        db.commit.assert_not_called()


class TestAdvanceCarriesChecklistTicks:
    """The drawer's Advance completes a checklist stage, so the ticks have to
    travel with it: complete-step grades them on the same call."""

    def _prospect(self):
        steps = [
            SimpleNamespace(id="step-1", sort_order=1, name="Onboarding"),
            SimpleNamespace(id="step-2", sort_order=2, name="Probation"),
        ]
        return SimpleNamespace(
            current_step_id="step-1", pipeline=SimpleNamespace(steps=steps)
        )

    async def test_ticks_reach_complete_step_as_an_action_result(self):
        service = MembershipPipelineService(AsyncMock())
        service.get_prospect = AsyncMock(return_value=self._prospect())
        service.complete_step = AsyncMock(return_value="done")

        await service.advance_prospect(
            "p-1", "org-1", "officer-1", completed_items=["Gear issued"]
        )

        kwargs = service.complete_step.await_args.kwargs
        assert kwargs["step_id"] == "step-1"
        assert kwargs["action_result"] == {"completed_items": ["Gear issued"]}

    async def test_an_advance_without_ticks_sends_none(self):
        service = MembershipPipelineService(AsyncMock())
        service.get_prospect = AsyncMock(return_value=self._prospect())
        service.complete_step = AsyncMock(return_value="done")

        await service.advance_prospect("p-1", "org-1", "officer-1")

        assert service.complete_step.await_args.kwargs["action_result"] is None


class TestAdvanceRequestBoundsTicks:
    def test_an_overlong_item_is_refused(self):
        from pydantic import ValidationError

        from app.schemas.membership_pipeline import AdvanceProspectRequest

        with pytest.raises(ValidationError, match="255"):
            AdvanceProspectRequest(completed_items=["x" * 256])

    def test_too_many_items_are_refused(self):
        from pydantic import ValidationError

        from app.schemas.membership_pipeline import AdvanceProspectRequest

        with pytest.raises(ValidationError):
            AdvanceProspectRequest(completed_items=["x"] * 201)


class TestAutoTransferRefusalLog:
    """App review B9 pass 7, MP2-29: the refusal log line spliced in the
    transfer's message, which names the matched member and their email; the
    endpoint redacts the same message on purpose (pitfall #33)."""

    def test_the_refusal_is_logged_by_id_not_by_the_members_details(self):
        import inspect

        source = inspect.getsource(MembershipPipelineService.complete_step)
        start = source.index("Auto-transfer refused for prospect")
        call = source[source.rindex("logger.warning(", 0, start) :]
        call = call[: call.index("raise ValueError")]
        assert "message" not in call
        assert "existing_member_match" in call
