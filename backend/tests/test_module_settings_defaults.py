"""Absence in a stored modules dict means the field's default, not False.

Every installation past onboarding has a stored ``settings.modules`` dict
listing the fields that existed the day it was written. Adding a field to
``ModuleSettings`` therefore always produces dicts with a key missing, and
what that absence is read as decides what the next module does on upgrade.

It has to mean the field's *declared default*, per CLAUDE.md pitfall 19 — a
resolver that hardcodes False turns a live module off on upgrade and nobody
connects the vanished screen to the deploy. That puts the decision where it
can be read and argued with: on the field, one line above the module's name,
rather than buried in a resolver that treats every module alike.

Finance and Medical Screening are declared **off**, and the reasoning is on
the fields in ``schemas/organization.py``. In short: neither was reachable
from the navigation, so "on" was not a behaviour any department would notice
losing — while Finance's dashboard cards were showing dues and cash-flow to
departments that keep their books elsewhere, which is the complaint that
started this. Pitfall 19 protects a module somebody is *using*; it does not
require shipping one nobody asked for.
"""

from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock

import pytest

from app.schemas.organization import ModuleSettings
from app.services.onboarding import (
    ONBOARDING_CORE_MODULES,
    ONBOARDING_OFFERED_MODULES,
    OnboardingService,
)
from app.services.organization_service import OrganizationService

pytestmark = pytest.mark.asyncio


def _service() -> OrganizationService:
    db = MagicMock()
    db.execute = AsyncMock()
    db.flush = AsyncMock()
    return OrganizationService(db)


async def test_a_field_missing_from_a_stored_dict_falls_back_to_its_default():
    """The upgrade case: a dict written before the field existed."""
    defaults = ModuleSettings()
    # A realistic legacy dict: everything that existed then, explicitly saved.
    stored = {
        field: getattr(defaults, field)
        for field in ModuleSettings.model_fields
        if field not in ("finance", "medical_screening")
    }
    stored["_user_configured"] = True

    resolved = await _service()._resolve_module_settings({"modules": stored})

    assert resolved.finance is defaults.finance
    assert resolved.medical_screening is defaults.medical_screening


async def test_an_explicit_false_is_still_honoured():
    """The fallback must not override a department's actual choice."""
    stored = {field: True for field in ModuleSettings.model_fields}
    stored["finance"] = False
    stored["_user_configured"] = True

    resolved = await _service()._resolve_module_settings({"modules": stored})

    assert resolved.finance is False
    assert resolved.medical_screening is True


async def test_an_all_off_dict_is_not_rescued_by_a_defaulting_field():
    """The all-off recovery path must judge what was stored, not the model.

    A dict of every-known-field-False is the failed-dual-write signature the
    resolver falls through on. Once some newer field defaults to True, asking
    the resolved model "is anything enabled?" answers yes and the recovery
    never runs — so the question is asked of the stored keys instead.
    """
    stored = {
        field: False
        for field in ModuleSettings.model_fields
        if field not in ("finance", "medical_screening")
    }

    service = _service()
    # No organization passed, so the onboarding migration path finds nothing
    # and the resolver returns declared defaults rather than the all-off dict.
    resolved = await service._resolve_module_settings({"modules": stored})

    assert resolved.training is True, "fell through to defaults, not the all-off dict"


async def test_setup_stores_defaults_for_the_modules_it_never_offers():
    """Setup decides only what it actually put in front of somebody.

    Writing False for the rest records "the department declined" against a
    question nobody was asked. That is how ``public_info`` came to be stored
    off on every fresh install despite defaulting on, and it would have done
    the same to Finance and Medical Screening.

    Driven through ``configure_modules`` itself rather than a re-implementation
    of it — the defect lives in what that method writes.
    """
    org = SimpleNamespace(id="org-1", settings={}, name="Test FD")
    status = SimpleNamespace(enabled_modules=[], organization_name="Test FD")

    service = OnboardingService(MagicMock())
    service.db.flush = AsyncMock()
    service.db.execute = AsyncMock(
        return_value=SimpleNamespace(scalar_one_or_none=lambda: org)
    )
    service.get_onboarding_status = AsyncMock(return_value=status)
    service._mark_step_completed = AsyncMock()

    # A department that accepted nothing beyond the core modules: the harshest
    # case for a settings-only module, because nothing was opted into.
    await service.configure_modules(list(ONBOARDING_CORE_MODULES))

    written = org.settings["modules"]
    defaults = ModuleSettings()
    asked_about = set(ONBOARDING_CORE_MODULES) | set(ONBOARDING_OFFERED_MODULES)
    settings_only = [
        field for field in ModuleSettings.model_fields if field not in asked_about
    ]
    assert settings_only, "no settings-only modules left to check"

    for field in settings_only:
        assert written[field] is getattr(defaults, field), field
    # And what setup did ask about is still recorded as declined.
    for field in ONBOARDING_OFFERED_MODULES:
        assert written[field] is False, field


async def test_finance_and_medical_screening_are_opt_in():
    """ "Never enabled" has to mean off, or the switch answers nothing.

    Both are settings-only modules — the setup wizard never asks about them —
    so a True default would mean every department that has never heard of the
    Finance module still gets its dues, cash-flow and budget cards on the
    dashboard, which are the only link into ``/finance`` in the whole UI.
    Pinned by name rather than by "is it in the opt-in block", because the
    block a field sits in is a comment and this is the behaviour.
    """
    defaults = ModuleSettings()
    assert defaults.finance is False
    assert defaults.medical_screening is False

    enabled = defaults.get_enabled_modules()
    assert "finance" not in enabled
    assert "medical_screening" not in enabled


async def test_an_organization_that_never_configured_modules_has_finance_off():
    """The end-to-end shape of the complaint, through the real resolver.

    A dict written before either field existed is exactly what every upgraded
    installation has, and the resolver must not read that silence as consent.
    """
    stored = {
        field: getattr(ModuleSettings(), field)
        for field in ModuleSettings.model_fields
        if field not in ("finance", "medical_screening")
    }
    stored["training"] = True
    stored["_user_configured"] = True

    resolved = await _service()._resolve_module_settings({"modules": stored})

    assert "finance" not in resolved.get_enabled_modules()
    assert "medical_screening" not in resolved.get_enabled_modules()


async def test_switching_finance_on_actually_enables_it():
    """The gate has to be liftable, or it is a removal with extra steps."""
    stored = {"finance": True, "_user_configured": True}

    resolved = await _service()._resolve_module_settings({"modules": stored})

    assert resolved.finance is True
    assert "finance" in resolved.get_enabled_modules()


async def test_resolving_an_empty_settings_dict_yields_the_declared_defaults():
    resolved = await _service()._resolve_module_settings({})

    assert resolved.model_dump() == ModuleSettings().model_dump()


# ── "configured" — the difference the navigation cannot infer ──────────────
#
# An organization that has deliberately switched every optional module off
# returns exactly what an organization that has never configured anything
# returns: an enabled list carrying nothing but the essentials. The frontend
# used to conclude "unconfigured" from that shape and fall back to showing
# everything, so the department that had switched it all off saw every gate
# pass and every disabled route render. The flag is what tells them apart.


def _org(settings):
    return SimpleNamespace(id="org-a", name="Test FD", settings=settings)


async def _enabled_modules(settings):
    service = _service()
    service.get_organization = AsyncMock(return_value=_org(settings))
    # The unconfigured paths fall through to the OnboardingStatus lookup, so
    # that query has to answer "no row" rather than an AsyncMock whose
    # children are themselves coroutines.
    service.db.execute = AsyncMock(
        return_value=SimpleNamespace(
            scalars=lambda: SimpleNamespace(first=lambda: None)
        )
    )
    return await service.get_enabled_modules("org-a")


async def test_an_all_off_configuration_is_reported_as_configured():
    """The case the essentials-only heuristic could not see."""
    stored = {field: False for field in ModuleSettings.model_fields}
    stored["_user_configured"] = True

    response = await _enabled_modules({"modules": stored})

    assert response.configured is True
    # And it really is all-off, so the two together are unambiguous.
    assert not [m for m in response.enabled_modules if m not in _ESSENTIAL]


async def test_an_organization_with_no_settings_is_reported_as_unconfigured():
    response = await _enabled_modules({})

    assert response.configured is False


async def test_a_normal_configuration_is_reported_as_configured():
    stored = {field: False for field in ModuleSettings.model_fields}
    stored["training"] = True

    response = await _enabled_modules({"modules": stored})

    assert response.configured is True
    assert "training" in response.enabled_modules


async def test_the_failed_dual_write_signature_is_not_reported_as_configured():
    """All-off with no marker is onboarding's failure, not a decision.

    The resolver already falls back to defaults for this shape; reporting it
    as configured would tell the navigation to trust a list the backend
    itself declined to trust.
    """
    stored = {field: False for field in ModuleSettings.model_fields}

    response = await _enabled_modules({"modules": stored})

    assert response.configured is False


_ESSENTIAL = {"members", "events", "documents", "roles", "settings"}


def _legacy_service(enabled_modules: list[str]) -> OrganizationService:
    """A service whose only module record is the legacy onboarding row."""
    status = SimpleNamespace(
        enabled_modules=enabled_modules, organization_name="Old FD"
    )
    service = _service()
    service.db.execute = AsyncMock(
        return_value=SimpleNamespace(
            scalars=lambda: SimpleNamespace(first=lambda: status)
        )
    )
    service.get_organization = AsyncMock()
    return service


async def test_the_legacy_record_leaves_unasked_modules_at_their_default():
    """Owner request 2026-11-03 (W01-24 follow-up): the legacy path follows the
    setup rule too.

    An installation old enough to have no stored module settings builds them
    once from its onboarding record. That wrote False for every module the
    record did not name, so Public Information — never asked about by setup,
    on by default — came out off, and after the 289504a34d3c backfill had
    already run there was nothing left to turn it back on.
    """
    org = SimpleNamespace(id="org-1", settings={}, name="Old FD")

    resolved = await _legacy_service(
        ["members", "events", "training"]
    )._resolve_module_settings({}, org)

    assert resolved.public_info is True
    assert resolved.training is True
    # Asked about by setup and not chosen: still a real "no".
    assert resolved.inventory is False
    # Not asked about, and off by its own default.
    assert resolved.finance is False
    assert org.settings["modules"]["public_info"] is True
    assert org.settings["modules"]["_user_configured"] is True


async def test_the_legacy_record_keeps_a_module_it_named_that_setup_no_longer_offers():
    # An older wizard offered modules today's does not. A department that
    # enabled one then keeps it, and the legacy "documents" id still means
    # Custom Forms.
    org = SimpleNamespace(id="org-1", settings={}, name="Old FD")

    resolved = await _legacy_service(
        ["members", "communications", "documents"]
    )._resolve_module_settings({}, org)

    assert resolved.communications is True
    assert resolved.forms is True


async def _configure(enabled):
    org = SimpleNamespace(id="org-1", settings={}, name="Test FD")
    service = OnboardingService(MagicMock())
    service.db.flush = AsyncMock()
    service.db.execute = AsyncMock(
        return_value=SimpleNamespace(scalar_one_or_none=lambda: org)
    )
    service.get_onboarding_status = AsyncMock(
        return_value=SimpleNamespace(enabled_modules=[], organization_name="Test FD")
    )
    service._mark_step_completed = AsyncMock()
    await service.configure_modules(enabled)
    return org.settings["modules"]


@pytest.mark.parametrize(
    ("chosen", "stored"), [(True, True), (False, False)], ids=["chosen", "declined"]
)
async def test_setup_records_the_departments_answer_on_public_information(
    chosen, stored
):
    """Owner decision 2026-11-01 (W01-24): setup asks about Public Information,
    so the answer given is the one stored, not the declared default."""
    enabled = list(ONBOARDING_CORE_MODULES) + (["public_info"] if chosen else [])

    written = await _configure(enabled)

    assert written["public_info"] is stored
