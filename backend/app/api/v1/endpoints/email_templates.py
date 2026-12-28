"""
Email Template Admin Endpoints

CRUD endpoints for managing email templates.
Accessible by admins via the membership module admin area.
"""

import copy
import difflib
import hashlib
import uuid
from typing import Any, Optional

from fastapi import (
    APIRouter,
    Cookie,
    Depends,
    File,
    HTTPException,
    Query,
    Request,
    UploadFile,
    status,
)
from loguru import logger
from sqlalchemy import select
from sqlalchemy.exc import DataError
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies import (
    ensure_stepup,
    request_access_token,
    require_permission,
    user_has_permission,
)
from app.core.audit import log_audit_event
from app.core.database import get_db
from app.core.utils import safe_error_detail
from app.models.email_template import (
    EmailAttachment,
    EmailTemplate,
    EmailTemplateType,
    ScheduledEmail,
    ScheduledEmailStatus,
)
from app.models.pending_file_deletion import PendingDeletionReason
from app.models.user import Organization, User
from app.schemas.base import as_utc
from app.schemas.email_template import (
    EmailAppearance,
    EmailAttachmentResponse,
    EmailFooterContactDetails,
    EmailFooterLibraryResponse,
    EmailFooterLibraryUpdate,
    EmailKindRequiredUpdate,
    EmailTemplateBackupResponse,
    EmailTemplatePreviewRequest,
    EmailTemplatePreviewResponse,
    EmailTemplateResponse,
    EmailTemplateUpdate,
    MemberEmailKindResponse,
    MemberEmailOptOutRow,
    MemberEmailOptOutsResponse,
    MemberEmailPolicyResponse,
    MemberEmailPolicyUpdate,
    MemberTextAlertResponse,
    ScheduledEmailCreate,
    ScheduledEmailResponse,
    ScheduledEmailUpdate,
)
from app.services import email_footers, email_theme, pending_file_deletions
from app.services.email_policy import (
    EMAIL_POLICIES,
    OPTIONAL_KINDS,
    ORG_REQUIRED_KEY,
    ORG_SETTINGS_KEY,
    EmailKind,
    department_required_kinds,
    member_opt_outs,
    not_emailed,
)
from app.services.email_template_service import (
    GLOBAL_VARIABLES,
    TEST_RECIPIENT_FIELDS,
    EmailTemplateService,
    TemplateFieldsRefusedError,
    is_always_sent,
    is_medical_template,
    is_never_copied,
    is_never_scheduled,
    live_sample_context,
    markup_variables_in,
)
from app.services.email_test_records import real_record_context
from app.services.file_storage_service import (
    FileRules,
    FileStorageService,
    StorageArea,
)
from app.services.notification_channels import SMS_ALERT_DETAILS, SMS_CONDITIONS
from app.services.officer_service import OfficerService
from app.services.organization_service import OrganizationService
from app.services.pending_file_deletions import (
    enqueue as enqueue_pending_file_deletions,
)
from app.utils import email_attachments as email_attachment_paths
from app.utils.member_names import format_display_name

router = APIRouter()


async def _footer_library_response(
    db: AsyncSession, organization_id: str
) -> EmailFooterLibraryResponse:
    """Read the library back with a live count of who uses each footer.

    The count is what makes deleting a footer a decision rather than a
    guess — the screen can say "3 templates use this" before it goes.
    """
    from sqlalchemy import func, select

    org_result = await db.execute(
        select(Organization).where(Organization.id == str(organization_id))
    )
    organization = org_result.scalar_one_or_none()
    library = email_footers.read_library(organization)

    counts = await db.execute(
        select(EmailTemplate.footer_key, func.count(EmailTemplate.id))
        .where(EmailTemplate.organization_id == str(organization_id))
        .group_by(EmailTemplate.footer_key)
    )
    usage = {footer["key"]: 0 for footer in library["footers"]}
    for key, count in counts.all():
        # A NULL footer_key means "the default", so those templates count
        # towards the footer they actually render with.
        resolved = key if key in usage else library["default_key"]
        usage[resolved] = usage.get(resolved, 0) + count

    return EmailFooterLibraryResponse(
        version=email_footers.library_version(library),
        default_key=library["default_key"],
        footers=library["footers"],
        variables=[
            variable
            for variable in GLOBAL_VARIABLES
            if variable["name"] in email_footers.FOOTER_VARIABLE_NAMES
        ],
        usage=usage,
        contact_details=_footer_contact_details(organization),
    )


def _footer_contact_details(organization) -> EmailFooterContactDetails:
    """What the footer switches would print, from the same context a send uses.

    Built through ``build_context`` rather than read off the columns so the
    screen shows the mailing address formatted exactly as the email will.
    """
    ctx = EmailTemplateService.build_context({}, organization)
    return EmailFooterContactDetails(
        phone=str(ctx.get("organization_phone") or ""),
        email=str(ctx.get("organization_email") or ""),
        website=str(ctx.get("organization_website") or ""),
        mailing_address=str(ctx.get("organization_mailing_address") or ""),
    )


_EDIT_EMAIL_POLICY = ("settings.manage", "organization.update_settings")


async def _member_email_policy_response(
    db: AsyncSession, current_user: User
) -> MemberEmailPolicyResponse:
    org = await db.get(Organization, str(current_user.organization_id))
    department_required = department_required_kinds(org)
    return MemberEmailPolicyResponse(
        emails=[
            MemberEmailKindResponse(
                key=kind.value,
                label=policy.label,
                required=policy.required,
                default_on=policy.default_on,
                audience=policy.audience.value,
                includes=list(policy.includes),
                rationale=policy.rationale,
                legacy_preference=policy.legacy_preference,
                department_required=kind in department_required,
            )
            for kind, policy in EMAIL_POLICIES.items()
        ],
        texts=[
            MemberTextAlertResponse(
                key=alert.value,
                label=info.label,
                description=info.description,
                email_kind=info.email_kind,
            )
            for alert, info in SMS_ALERT_DETAILS.items()
        ],
        text_conditions=list(SMS_CONDITIONS),
        can_edit=any(user_has_permission(current_user, p) for p in _EDIT_EMAIL_POLICY),
    )


@router.get("/member-email-policy", response_model=MemberEmailPolicyResponse)
async def get_member_email_policy(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission(
            "settings.manage", "organization.update_settings", "notifications.manage"
        )
    ),
):
    """
    Every member email and text message, whether members can opt out, and
    which optional emails this department has made required.

    Requires: settings.manage, organization.update_settings or
    notifications.manage permission.
    """
    return await _member_email_policy_response(db, current_user)


@router.put("/member-email-policy", response_model=MemberEmailPolicyResponse)
async def update_member_email_policy(
    payload: MemberEmailPolicyUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission(*_EDIT_EMAIL_POLICY)),
):
    """
    Set which optional member emails this department makes required.

    Only optional kinds can be named: a kind the system already requires is
    required everywhere and is refused here, as is an unknown one, rather
    than silently dropped.

    Requires: settings.manage or organization.update_settings permission.
    """
    optional = {kind.value for kind in OPTIONAL_KINDS}
    rejected = sorted(set(payload.required_kinds) - optional)
    if rejected:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Not an optional email: {', '.join(rejected)}",
        )
    org = await _locked_org(db, current_user)

    await _store_required_kinds(db, org, set(payload.required_kinds), current_user)
    return await _member_email_policy_response(db, current_user)


# The kinds the monthly training emails' settings section may tick "Required"
# for, one at a time. Narrower than OPTIONAL_KINDS on purpose: that section
# should not be a back door to every email's policy.
MONTHLY_TRAINING_KINDS = frozenset(
    {
        EmailKind.MONTHLY_TRAINING_SUMMARY,
        EmailKind.TRAINING_OFFICER_MONTHLY_REPORT,
        EmailKind.CHIEF_TRAINING_ESCALATION,
    }
)


@router.put(
    "/member-email-policy/kinds/{kind}", response_model=MemberEmailPolicyResponse
)
async def set_email_kind_required(
    kind: str,
    payload: EmailKindRequiredUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission(*_EDIT_EMAIL_POLICY)),
):
    """
    Make one monthly training email required by the department, or optional
    again, leaving every other kind as the department set it.

    The full PUT replaces the whole list, so a save from the training
    settings screen could undo an administrator's concurrent edit of an
    unrelated email; this changes only the kind named.

    Requires: settings.manage or organization.update_settings permission.
    """
    allowed = {k.value for k in MONTHLY_TRAINING_KINDS}
    if kind not in allowed:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Only a monthly training email can be changed here",
        )
    org = await _locked_org(db, current_user)

    after = {k.value for k in department_required_kinds(org)}
    if payload.required:
        after.add(kind)
    else:
        after.discard(kind)
    await _store_required_kinds(db, org, after, current_user)
    return await _member_email_policy_response(db, current_user)


async def _locked_org(db: AsyncSession, current_user: User) -> Organization:
    """The caller's organization, locked until the settings write commits.

    Both writers rewrite the settings JSON from what they read, so two
    overlapping saves would otherwise each drop the other's change.
    """
    org = await OrganizationService(db).get_organization(
        str(current_user.organization_id), for_update=True
    )
    if org is None:
        raise HTTPException(status_code=404, detail="Organization not found")
    return org


async def _store_required_kinds(
    db: AsyncSession, org: Organization, kinds: set[str], current_user: User
) -> None:
    """Write the department's required list, commit, and audit the change."""
    before = sorted(kind.value for kind in department_required_kinds(org))
    after = sorted(kinds)
    # Deep copy: Organization.settings only tracks top-level key changes, and
    # this writes a nested one (CLAUDE.md pitfall #12).
    settings = copy.deepcopy(org.settings or {})
    section = settings.get(ORG_SETTINGS_KEY)
    section = dict(section) if isinstance(section, dict) else {}
    section[ORG_REQUIRED_KEY] = after
    settings[ORG_SETTINGS_KEY] = section
    org.settings = settings
    await db.commit()

    await log_audit_event(
        db=db,
        event_type="member_email_policy_updated",
        event_category="settings",
        severity="info",
        event_data={"required_kinds_before": before, "required_kinds_after": after},
        user_id=str(current_user.id),
        username=current_user.username,
    )


@router.get("/member-email-opt-outs", response_model=MemberEmailOptOutsResponse)
async def list_member_email_opt_outs(
    kind: Optional[str] = Query(
        None,
        description=(
            "An optional email kind: list only the members who are not emailed "
            "it. Omit to list every member who has turned anything off."
        ),
    ),
    skip: int = Query(0, ge=0),
    limit: int = Query(50, ge=1, le=200),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission(
            "settings.manage", "organization.update_settings", "notifications.manage"
        )
    ),
):
    """
    Which current members have opted out of which optional emails.

    Read-only: an opt-out is the member's own choice, set from their settings
    page. A department that needs everyone to receive a kind makes it
    required on the Member Emails & Texts page instead, which this view sits
    beside. Owner decision 2026-11-01.

    Requires: settings.manage, organization.update_settings or
    notifications.manage permission — the same as the policy page.
    """
    filter_kind: Optional[EmailKind] = None
    if kind is not None:
        optional = {k.value: k for k in OPTIONAL_KINDS}
        filter_kind = optional.get(kind)
        if filter_kind is None:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Not an optional email: members cannot turn it off",
            )

    org_id = str(current_user.organization_id)
    org = await db.get(Organization, org_id)
    department_required = department_required_kinds(org)

    # The whole roster is read and filtered here, not in SQL: whether a member
    # misses a kind depends on the master switch, the per-kind choice and a
    # legacy switch inside a JSON column, and member_opt_outs is the one place
    # that reads them the way the senders do. One department is a few hundred
    # rows (owner policy 2026-11-01: one department per installation).
    rows = (
        await db.execute(
            select(
                User.id,
                User.first_name,
                User.last_name,
                User.preferred_name,
                User.membership_number,
                User.notification_preferences,
            )
            .where(User.organization_id == org_id, User.is_active)
            .order_by(User.last_name, User.first_name, User.id)
        )
    ).all()

    not_emailed_counts = {k.value: 0 for k in EMAIL_POLICIES if k in OPTIONAL_KINDS}
    matching: list[MemberEmailOptOutRow] = []
    for row in rows:
        opt_outs = member_opt_outs(row.notification_preferences)
        for counted in OPTIONAL_KINDS:
            if not_emailed(opt_outs, counted, department_required):
                not_emailed_counts[counted.value] += 1
        if filter_kind is not None:
            if not not_emailed(opt_outs, filter_kind, department_required):
                continue
        elif not opt_outs.has_any:
            continue
        matching.append(
            MemberEmailOptOutRow(
                user_id=str(row.id),
                name=format_display_name(
                    row.first_name, row.last_name, row.preferred_name
                ),
                membership_number=row.membership_number,
                email_notifications_off=opt_outs.email_notifications_off,
                turned_off=[k.value for k in opt_outs.turned_off],
            )
        )

    return MemberEmailOptOutsResponse(
        members=matching[skip : skip + limit],
        total=len(matching),
        skip=skip,
        limit=limit,
        members_considered=len(rows),
        not_emailed=not_emailed_counts,
        department_required=sorted(k.value for k in department_required),
    )


@router.get("/footers", response_model=EmailFooterLibraryResponse)
async def get_email_footers(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("settings.manage", "organization.update_settings")
    ),
):
    """The department's footer library, seeded on first read."""
    return await _footer_library_response(db, current_user.organization_id)


@router.put("/footers", response_model=EmailFooterLibraryResponse)
async def update_email_footers(
    payload: EmailFooterLibraryUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("settings.manage", "organization.update_settings")
    ),
):
    """Replace the footer library.

    Saved whole: the default and the list have to stay consistent, and a
    per-footer save could leave ``default_key`` naming a footer the same
    request deleted. Refused with a 409 when the library is no longer the
    ``version`` the edit started from, so two people editing at once cannot
    erase each other's change.
    """
    # Locked, as the member email policy writers lock it: every one of them
    # rewrites the whole settings JSON from what it read, so an unlocked read
    # here let an overlapping policy save be written back over with the
    # value from before it.
    organization = await _locked_org(db, current_user)
    before = email_footers.read_library(organization)
    if payload.version != email_footers.library_version(before):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=(
                "Someone else saved the footers after you opened them, so your "
                "changes were not saved."
            ),
        )

    # Deep copy before touching a nested key: Organization.settings is a
    # MutableDict that tracks top-level assignment only, and a shallow copy
    # shares the nested dicts with SQLAlchemy's committed state, so the
    # UPDATE is skipped as a no-op. See CLAUDE.md pitfall 12.
    settings = copy.deepcopy(organization.settings or {})
    settings[email_footers.ORG_SETTINGS_FOOTER_KEY] = payload.model_dump(
        exclude={"version"}
    )
    organization.settings = settings

    await db.commit()
    # Keys, not the footer text: what changed is answerable from them, and
    # the lines themselves are back in the library for anyone who can read
    # this event.
    await log_audit_event(
        db=db,
        event_type="email_footers_updated",
        event_category="settings",
        severity="info",
        event_data={
            "default_key_before": before["default_key"],
            "default_key_after": payload.default_key,
            "footer_keys_before": sorted(f["key"] for f in before["footers"]),
            "footer_keys_after": sorted(f.key for f in payload.footers),
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )
    logger.info(
        "Email footers updated org={} by={} count={}",
        current_user.organization_id,
        current_user.id,
        len(payload.footers),
    )
    return await _footer_library_response(db, current_user.organization_id)


@router.get("/appearance", response_model=EmailAppearance)
async def get_email_appearance(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("settings.manage", "organization.update_settings")
    ),
):
    """Whether the department's mail follows each reader's light/dark mode.

    Requires: settings.manage or organization.update_settings permission.
    """
    organization = await db.get(Organization, str(current_user.organization_id))
    return EmailAppearance(appearance=email_theme.read_email_appearance(organization))


@router.put("/appearance", response_model=EmailAppearance)
async def update_email_appearance(
    payload: EmailAppearance,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("settings.manage", "organization.update_settings")
    ),
):
    """Choose whether mail follows each reader's mode or is always light.

    Requires: settings.manage or organization.update_settings permission.
    """
    organization = await _locked_org(db, current_user)
    before = email_theme.read_email_appearance(organization)
    # Deep copy for the same reason as the footer save: see CLAUDE.md
    # pitfall 12.
    settings = copy.deepcopy(organization.settings or {})
    settings[email_theme.ORG_SETTINGS_APPEARANCE_KEY] = payload.appearance
    organization.settings = settings
    await db.commit()
    await log_audit_event(
        db=db,
        event_type="email_appearance_updated",
        event_category="settings",
        severity="info",
        event_data={"before": before, "after": payload.appearance},
        user_id=str(current_user.id),
        username=current_user.username,
    )
    logger.info(
        "Email appearance set org={} by={} to={}",
        current_user.organization_id,
        current_user.id,
        payload.appearance,
    )
    return EmailAppearance(appearance=payload.appearance)


async def _with_list_metadata(
    service: EmailTemplateService, template: EmailTemplate
) -> EmailTemplateResponse:
    """A response carrying the two fields the list view computes.

    The store replaces the list row with whatever an update returns, so a
    response built without these lands the schema defaults — False and 0 —
    on a row that was correctly showing "Edited · sent 210 times". The
    template appears to revert to Default and drops out of the Edited
    filter until the next full reload, which is exactly the sort of thing
    an admin reads as "my change did not save".
    """
    counts = await service.sent_counts(template.organization_id)
    response: EmailTemplateResponse = EmailTemplateResponse.model_validate(
        template
    ).model_copy(
        update={
            "is_customized": service.is_customized(template),
            "sent_count": counts.get(_type_value(template.template_type), 0),
            "always_sent": is_always_sent(template.template_type),
            "never_copied": is_never_copied(template.template_type),
            "never_scheduled": is_never_scheduled(template.template_type),
        }
    )
    return response


def _type_value(template_type: Any) -> str:
    """The wire value of a template type, whether it arrives as enum or str.

    ``MessageHistory.template_type`` is a plain string column while
    ``EmailTemplate.template_type`` is an enum, so the two only line up on
    ``.value``. Accepting both is what stops the count silently reading zero
    for every row.
    """
    wire_value: str = getattr(template_type, "value", template_type)
    return wire_value


@router.get("", response_model=list[EmailTemplateResponse])
async def list_email_templates(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("settings.manage", "organization.update_settings")
    ),
):
    """
    List all email templates for the current user's organization.

    Requires: settings.manage or organization.update_settings permission.
    """
    service = EmailTemplateService(db)

    # Ensure default templates exist
    try:
        await service.ensure_default_templates(
            organization_id=current_user.organization_id,
            created_by=current_user.id,
        )
        await db.commit()
    except DataError as e:
        logger.error("Failed to create default email templates: {}", e)
        await db.rollback()

    templates = await service.list_templates(current_user.organization_id)

    # Computed here rather than stored: both answers change without the
    # template row being touched — a send bumps the count, and a change to
    # the shipped default is what makes an untouched template "customised"
    # relative to it. A stored flag would be stale from the deploy onwards.
    counts = await service.sent_counts(current_user.organization_id)
    return [
        EmailTemplateResponse.model_validate(template).model_copy(
            update={
                "is_customized": service.is_customized(template),
                "sent_count": counts.get(_type_value(template.template_type), 0),
                "always_sent": is_always_sent(template.template_type),
                "never_copied": is_never_copied(template.template_type),
                "never_scheduled": is_never_scheduled(template.template_type),
            }
        )
        for template in templates
    ]


@router.get("/scheduled", response_model=list[ScheduledEmailResponse])
async def list_scheduled_emails(
    status_filter: str | None = None,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("settings.manage", "organization.update_settings")
    ),
):
    """List scheduled emails for the current organization."""

    q = (
        select(ScheduledEmail)
        .where(ScheduledEmail.organization_id == current_user.organization_id)
        .order_by(ScheduledEmail.scheduled_at.desc())
    )
    if status_filter:
        try:
            s = ScheduledEmailStatus(status_filter)
        except ValueError:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Invalid status: {status_filter}",
            )
        q = q.where(ScheduledEmail.status == s)

    result = await db.execute(q)
    return list(result.scalars().all())


@router.get("/{template_id}", response_model=EmailTemplateResponse)
async def get_email_template(
    template_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("settings.manage", "organization.update_settings")
    ),
):
    """Get a specific email template by ID"""
    from sqlalchemy.orm import selectinload

    result = await db.execute(
        select(EmailTemplate)
        .where(
            EmailTemplate.id == template_id,
            EmailTemplate.organization_id == current_user.organization_id,
        )
        .options(selectinload(EmailTemplate.attachments))
    )
    template = result.scalar_one_or_none()
    if not template:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Email template not found"
        )
    return await _with_list_metadata(EmailTemplateService(db), template)


# Fields copied into the audit row's diff. The bodies are diffed rather than
# stored whole, and also fingerprinted, so a change can be proven even when the
# diff is cut off at _AUDIT_DIFF_LIMIT.
_AUDITED_TEMPLATE_FIELDS = (
    "name",
    "subject",
    "html_body",
    "text_body",
    "description",
    "is_active",
    "allow_attachments",
    "default_cc",
    "default_bcc",
    "default_cc_position_ids",
    "footer_key",
    "header_accent",
    "status_chip",
    "layout",
)
_TEMPLATE_BODY_FIELDS = frozenset({"html_body", "text_body"})
_AUDIT_DIFF_LIMIT = 4000

PROTECTED_TEMPLATE_EDIT_REFUSED = (
    "This email carries a password, a reset or ballot token, or an applicant's "
    "private link, so only a full administrator may change it."
)


MEDICAL_TEMPLATE_EDIT_REFUSED = (
    "This email names members' medical screening, so only someone who can "
    "view medical screening may change it."
)


def _refuse_medical_edit_without_access(template: EmailTemplate, user: User) -> None:
    """Refuse a change to a medical template from someone without
    ``medical_screening.view``.

    settings.manage reaches this editor on its own, and the clearance digest
    carries a department-wide list of members who are not cleared: an editor
    who cannot see that list must not be able to reshape the email that
    delivers it (owner decision, 2026-12-15). The link rule in the service
    still applies to those who may.
    """
    if is_medical_template(template.template_type) and not user_has_permission(
        user, "medical_screening.view"
    ):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=MEDICAL_TEMPLATE_EDIT_REFUSED,
        )


def _template_snapshot(template: EmailTemplate) -> dict:
    return {
        f: copy.deepcopy(getattr(template, f, None)) for f in _AUDITED_TEMPLATE_FIELDS
    }


def _fingerprint(value: Optional[str]) -> Optional[str]:
    if value is None:
        return None
    return hashlib.sha256(value.encode("utf-8")).hexdigest()


def _template_changes(before: dict, after: dict) -> dict:
    """What changed, in a form an audit reviewer can read."""
    changes: dict = {}
    for field in _AUDITED_TEMPLATE_FIELDS:
        old, new = before.get(field), after.get(field)
        if old == new:
            continue
        if field in _TEMPLATE_BODY_FIELDS:
            diff = "".join(
                difflib.unified_diff(
                    (old or "").splitlines(keepends=True),
                    (new or "").splitlines(keepends=True),
                    lineterm="\n",
                )
            )
            changes[field] = {
                "diff": diff[:_AUDIT_DIFF_LIMIT],
                "diff_truncated": len(diff) > _AUDIT_DIFF_LIMIT,
                "sha256_before": _fingerprint(old),
                "sha256_after": _fingerprint(new),
            }
        else:
            changes[field] = {"from": old, "to": new}
    return changes


async def _audit_template_change(
    db: AsyncSession,
    *,
    event_type: str,
    template: EmailTemplate,
    before: dict,
    protected: bool,
    current_user: User,
) -> None:
    await log_audit_event(
        db=db,
        event_type=event_type,
        event_category="settings",
        # A credential template is where a rewrite steals passwords; its
        # changes are raised so a reviewer filtering for warnings sees them.
        severity="warning" if protected else "info",
        event_data={
            "template_id": str(template.id),
            "template_type": _type_value(template.template_type),
            "credential_template": protected,
            "changes": _template_changes(before, _template_snapshot(template)),
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )


async def _load_template_for_write(
    db: AsyncSession, template_id: str, organization_id: str
) -> EmailTemplate:
    result = await db.execute(
        select(EmailTemplate).where(
            EmailTemplate.id == template_id,
            EmailTemplate.organization_id == organization_id,
        )
    )
    template = result.scalar_one_or_none()
    if not template:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Email template not found"
        )
    return template


@router.put("/{template_id}", response_model=EmailTemplateResponse)
async def update_email_template(
    template_id: str,
    update_data: EmailTemplateUpdate,
    request: Request,
    access_token: Optional[str] = Cookie(None),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("settings.manage", "organization.update_settings")
    ),
):
    """
    Update an email template's content, subject, CSS, or settings.

    Admins use this to customize the welcome email message, styling, etc.
    A template that carries a credential or private link (``always_sent``)
    can be changed only by a holder of ``*``, after step-up re-verification.
    A medical screening template also needs ``medical_screening.view``.
    """
    existing = await _load_template_for_write(
        db, template_id, current_user.organization_id
    )
    _refuse_medical_edit_without_access(existing, current_user)
    protected = is_always_sent(existing.template_type)
    if protected:
        # settings.manage is routinely delegated (a chief may add it to the
        # Secretary position so the secretary can edit templates). Rewriting
        # the welcome or reset email reaches every new member's temporary
        # password and every reset token, which is a takeover path
        # settings.manage was never meant to carry.
        if not user_has_permission(current_user, "*"):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=PROTECTED_TEMPLATE_EDIT_REFUSED,
            )
        await ensure_stepup(db, request_access_token(request, access_token))
    before = _template_snapshot(existing)

    service = EmailTemplateService(db)
    # exclude_unset, not exclude_none: a null here is the client saying
    # "clear this field", and dropping it strips the clear a layer before
    # the service can honour it.
    try:
        template = await service.update_template(
            template_id=template_id,
            organization_id=current_user.organization_id,
            updated_by=current_user.id,
            **update_data.model_dump(exclude_unset=True),
        )
    except TemplateFieldsRefusedError as e:
        # The validation handler's shape (main.py), so the editor flags each
        # field and resends the rest of the edit without it.
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=[
                {"field": field, "message": message}
                for field, message in e.fields.items()
            ],
        )
    except ValueError as e:
        # apply_updates raises rather than letting a null against a NOT NULL
        # column fail at flush time as a 500.
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )
    if not template:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Email template not found"
        )
    await _audit_template_change(
        db,
        event_type="email_template_updated",
        template=template,
        before=before,
        protected=protected,
        current_user=current_user,
    )
    await db.commit()

    logger.info(
        "Email template updated id={} type={} org={} by={}",
        template_id,
        template.template_type,
        current_user.organization_id,
        current_user.id,
    )
    return await _with_list_metadata(service, template)


@router.get("/{template_id}/backups", response_model=list[EmailTemplateBackupResponse])
async def list_email_template_backups(
    template_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("settings.manage", "organization.update_settings")
    ),
):
    """
    List the saved earlier versions of an email template, newest first.

    Each carries the version as saved and a restore draft: the department's
    own wording placed inside the current design, for the editor to load and
    the admin to review and save. Nothing is changed by this call.

    Requires permission: settings.manage or organization.update_settings
    """
    backups = await EmailTemplateService(db).list_backups(
        template_id, current_user.organization_id
    )
    if backups is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Email template not found"
        )
    return backups


@router.post("/{template_id}/reset", response_model=EmailTemplateResponse)
async def reset_email_template(
    template_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("settings.manage", "organization.update_settings")
    ),
):
    """
    Reset an email template to its built-in default content.

    Restores the subject, HTML body, text body, and CSS styles to the
    system defaults. Custom CC/BCC settings are preserved.
    """
    existing = await _load_template_for_write(
        db, template_id, current_user.organization_id
    )
    before = _template_snapshot(existing)
    service = EmailTemplateService(db)
    template = await service.reset_to_default(
        template_id=template_id,
        organization_id=current_user.organization_id,
        updated_by=current_user.id,
    )
    if not template:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Email template not found or has no built-in default",
        )
    # Restoring the shipped default is the safe direction, so it keeps the
    # settings.manage gate; it is audited so a protected template's history
    # does not have a gap where a reset happened.
    await _audit_template_change(
        db,
        event_type="email_template_reset",
        template=template,
        before=before,
        protected=is_always_sent(template.template_type),
        current_user=current_user,
    )
    await db.commit()

    logger.info(
        "Email template reset to default id={} type={} org={} by={}",
        template_id,
        template.template_type,
        current_user.organization_id,
        current_user.id,
    )
    return await _with_list_metadata(service, template)


def _preview_member_context(
    template_type_key: str, member: Any, organization: Any
) -> dict:
    """The variables a preview fills from the member the admin picked.

    Names the member the way the real sender would: by the name they go by,
    except on the notices email_template_service marks as carrying the legal
    name (election notices, storefront billing).

    A type that names its recipient fields gets the member's name in those
    fields only. In several notices another name belongs to someone else: the
    evaluation reminders greet the evaluator and name the member being
    evaluated, and stamping the picked member into both made the evaluator
    read as the one being evaluated.
    """
    recipient_fields = TEST_RECIPIENT_FIELDS.get(template_type_key, {})
    values: dict = {}
    if not recipient_fields:
        first = getattr(member, "first_name", "") or ""
        last = getattr(member, "last_name", "") or ""
        preferred = getattr(member, "preferred_name", None) or ""
        full = format_display_name(first, last, preferred)
        values = {
            "first_name": preferred.strip() or first,
            "last_name": last,
            "full_name": full,
            "recipient_name": full,
            "member_name": full,
            "coordinator_name": full,
            "contact_name": full,
            "user_name": full,
            "username": getattr(member, "username", "") or "",
        }
        if getattr(member, "email", None):
            values["user_email"] = member.email
        return values
    # The greeting variables take exactly the form a test send uses, so the
    # preview and the test email in the inbox agree.
    member_sample = live_sample_context(
        template_type_key, organization, recipient=member
    )
    for key in recipient_fields:
        if key in member_sample:
            values[key] = member_sample[key]
    return values


@router.post("/{template_id}/preview", response_model=EmailTemplatePreviewResponse)
async def preview_email_template(
    template_id: str,
    preview_data: EmailTemplatePreviewRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("settings.manage", "organization.update_settings")
    ),
):
    """
    Preview a rendered email template with sample or live data.

    Accepts optional override fields (subject, html_body) so the
    admin can preview unsaved edits. If not provided, uses the stored template.

    Live data sources:
    - Organization name/logo are always pulled from the real org record.
    - If ``member_id`` is set, the selected member's name/email replaces
      static sample values in the preview context.
    """
    from sqlalchemy.orm import selectinload

    from app.models.user import Organization

    result = await db.execute(
        select(EmailTemplate)
        .where(
            EmailTemplate.id == template_id,
            EmailTemplate.organization_id == current_user.organization_id,
        )
        .options(selectinload(EmailTemplate.attachments))
    )
    template = result.scalar_one_or_none()
    if not template:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Email template not found"
        )

    service = EmailTemplateService(db)

    # Build context: start with per-type sample data, overlay any
    # explicit values the admin sent so preview always looks realistic.
    template_type_key = (
        template.template_type.value
        if hasattr(template.template_type, "value")
        else str(template.template_type)
    )
    # --- Inject live organization data ---
    org_result = await db.execute(
        select(Organization).where(Organization.id == current_user.organization_id)
    )
    organization = org_result.scalar_one_or_none()

    # The same live sample a test send uses, so the preview and the test email
    # in the admin's inbox agree.
    context = {
        **live_sample_context(template_type_key, organization, recipient=current_user),
        # The department's own next event or shift, when it has one.
        **await real_record_context(db, template_type_key, organization),
        **preview_data.context,
    }
    if organization:
        context["organization_name"] = organization.name or context.get(
            "organization_name", ""
        )
        context["organization_logo"] = getattr(organization, "logo", None) or ""

    # --- Inject live officeholders over the sample signature block ---
    await OfficerService(db).overlay_preview_context(
        current_user.organization_id, context
    )

    # --- Inject live member data if member_id provided ---
    if preview_data.member_id:
        member_result = await db.execute(
            select(User).where(
                User.id == preview_data.member_id,
                User.organization_id == current_user.organization_id,
            )
        )
        member = member_result.scalar_one_or_none()
        if member:
            context.update(
                _preview_member_context(template_type_key, member, organization)
            )

    # Apply overrides for preview if provided
    # `is not None`, not `or`: an admin who clears the plain-text body or the
    # custom CSS sends an empty string to say so, and `or` reads that as "not
    # supplied" and previews the saved content instead. That is the pitfall #1
    # empty-string trap in preview form, and it is worst in the new plain-text
    # mode, where the pane would show a body the draft no longer has.
    #
    # subject and html_body keep `or` deliberately: an empty body is not
    # something to preview, and falling back to the stored one is more useful
    # than rendering a blank card.
    preview_template = EmailTemplate(
        subject=preview_data.subject or template.subject,
        html_body=preview_data.html_body or template.html_body,
        text_body=(
            preview_data.text_body
            if preview_data.text_body is not None
            else template.text_body
        ),
        # No css_styles: render() always uses the built-in stylesheet, so a
        # preview carrying one would show nothing different.
        # Carried through so the preview closes with the footer this template
        # is set to use, not the department's default.
        footer_key=(
            preview_data.footer_key
            if preview_data.footer_key is not None
            else template.footer_key
        ),
        # The colourway too, so the accent swatches and the chip field show
        # their effect before the admin commits to it.
        header_accent=preview_data.header_accent or template.header_accent,
        status_chip=(
            preview_data.status_chip
            if preview_data.status_chip is not None
            else template.status_chip
        ),
        layout=preview_data.layout or template.layout,
        # Carried so build_context can fall back to the type's shipped
        # colourway for a row that predates those columns.
        template_type=template.template_type,
    )

    subject, html_body, text_body = service.render(
        preview_template, context, organization=organization
    )

    # Run the same CSS inliner the send path runs. Gmail strips <style>, so
    # what leaves the building is the inlined form; previewing the un-inlined
    # document showed a layout no recipient would actually get.
    from app.services.email_service import inline_email_css

    # And the department's light/dark choice, as EmailService applies it: a
    # department sending light only should not be offered a dark preview.
    html_body = email_theme.apply_email_appearance(
        html_body, email_theme.read_email_appearance(organization)
    )
    return EmailTemplatePreviewResponse(
        subject=subject,
        html_body=inline_email_css(html_body),
        text_body=text_body,
    )


# What an email-template attachment may be. Executables and scripts are not
# in either list. The uploader's extension is kept when it agrees with the
# detected content, so a calendar invite stays .ics though it detects as text.
EMAIL_ATTACHMENT_RULES = FileRules(
    allowed_types={
        "application/pdf": ".pdf",
        "application/msword": ".doc",
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document": (
            ".docx"
        ),
        "application/vnd.ms-excel": ".xls",
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": ".xlsx",
        "application/vnd.ms-powerpoint": ".ppt",
        "application/vnd.openxmlformats-officedocument.presentationml.presentation": (
            ".pptx"
        ),
        "text/plain": ".txt",
        "text/csv": ".csv",
        "text/calendar": ".ics",
        "image/jpeg": ".jpg",
        "image/png": ".png",
        "image/gif": ".gif",
        "image/bmp": ".bmp",
        "image/svg+xml": ".svg",
        "image/heic": ".heic",
        "image/heif": ".heif",
        "application/zip": ".zip",
        "application/x-zip-compressed": ".zip",
    },
    max_bytes=10 * 1024 * 1024,
    description="PDF, Office documents, text, CSV, calendar, images, ZIP",
    keep_consistent_extension=True,
    allowed_extensions=frozenset(
        {
            ".pdf",
            ".doc",
            ".docx",
            ".xls",
            ".xlsx",
            ".ppt",
            ".pptx",
            ".txt",
            ".csv",
            ".png",
            ".jpg",
            ".jpeg",
            ".gif",
            ".bmp",
            ".svg",
            ".heic",
            ".heif",
            ".zip",
            ".ics",
        }
    ),
)


@router.post("/{template_id}/attachments", response_model=EmailAttachmentResponse)
async def upload_attachment(
    template_id: str,
    file: UploadFile = File(...),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("settings.manage", "organization.update_settings")
    ),
):
    """
    Upload a file attachment for an email template.

    Files are malware-scanned and stored on the uploads volume under the
    organization's own directory. Max file size: 10MB. A medical screening
    template also needs ``medical_screening.view``.
    """

    # Verify template exists and belongs to this org
    result = await db.execute(
        select(EmailTemplate).where(
            EmailTemplate.id == template_id,
            EmailTemplate.organization_id == current_user.organization_id,
        )
    )
    template = result.scalar_one_or_none()
    if not template:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Email template not found"
        )
    _refuse_medical_edit_without_access(template, current_user)

    if not template.allow_attachments:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="This template does not allow attachments",
        )

    # Size cap, content-type detection, extension/content agreement and the
    # malware scan, then a UUID-named write under the organization's
    # email-attachments area. The extension is the uploader's only when it
    # matches the detected content (no PDF named .png reaching recipients).
    stored = await FileStorageService(db).store_upload(
        file,
        organization_id=current_user.organization_id,
        area=StorageArea.EMAIL_ATTACHMENTS,
        rules=EMAIL_ATTACHMENT_RULES,
        user=current_user,
        record_id=template_id,
        upload_kind="email_template_attachment",
        drop_photo_metadata=True,
    )

    # Human-readable file size
    size = stored.size
    if size < 1024:
        file_size = f"{size} B"
    elif size < 1024 * 1024:
        file_size = f"{size / 1024:.1f} KB"
    else:
        file_size = f"{size / (1024 * 1024):.1f} MB"

    attachment = EmailAttachment(
        id=str(uuid.uuid4()),
        template_id=template_id,
        filename=stored.original_name,
        # The detected type, never the browser's claim.
        content_type=stored.mime_type,
        file_size=file_size,
        storage_path=stored.path,
        uploaded_by=current_user.id,
    )
    db.add(attachment)
    await db.commit()
    await db.refresh(attachment)

    logger.info("Attachment uploaded: {} for template {}", file.filename, template_id)
    return attachment


@router.delete(
    "/{template_id}/attachments/{attachment_id}", status_code=status.HTTP_204_NO_CONTENT
)
async def delete_attachment(
    template_id: str,
    attachment_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("settings.manage", "organization.update_settings")
    ),
):
    """Delete an attachment from an email template.

    A medical screening template also needs ``medical_screening.view``.
    """

    template = (
        await db.execute(
            select(EmailTemplate).where(
                EmailTemplate.id == template_id,
                EmailTemplate.organization_id == current_user.organization_id,
            )
        )
    ).scalar_one_or_none()
    if not template:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Attachment not found"
        )
    _refuse_medical_edit_without_access(template, current_user)

    result = await db.execute(
        select(EmailAttachment)
        .join(EmailTemplate)
        .where(
            EmailAttachment.id == attachment_id,
            EmailAttachment.template_id == template_id,
            EmailTemplate.organization_id == current_user.organization_id,
        )
    )
    attachment = result.scalar_one_or_none()
    if not attachment:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Attachment not found"
        )

    attachment_ref = attachment.id

    # Row first, file after the commit, with a pending_file_deletions row
    # committed alongside the row's delete.
    #
    # The row used to be the only record that this file exists, so the file
    # went first and a failed unlink refused the delete rather than leave a
    # member-facing file nothing pointed at (Codex P2 on PR #2446). But a
    # COMMIT that failed after the unlink (a connection or server lost
    # mid-commit, or the process killed) left the row naming a missing file,
    # and every send of the template broke until somebody deleted it again.
    # The queued row is now the record. Both directions are safe:
    #   * commit fails  -> nothing changed: row, file, and no queue entry.
    #   * unlink fails  -> the delete has happened; the queued row stays and
    #                      the hourly PendingFileDeletionSweep removes the file.
    # A file another row still names is kept.
    #
    # Only a path inside this organization's attachment storage is queued.
    # Anything else is not this row's file to remove; the row still goes.
    queued: list[str] = []
    confined = email_attachment_paths.resolve_email_attachment_path(
        attachment.storage_path, current_user.organization_id
    )
    if confined is None:
        logger.warning(
            "Not removing email attachment {}: stored path is outside the "
            "organization's attachment storage",
            attachment_ref,
        )
    else:
        queued = enqueue_pending_file_deletions(
            db,
            str(current_user.organization_id),
            {confined: StorageArea.EMAIL_ATTACHMENTS},
            PendingDeletionReason.EMAIL_ATTACHMENT_DELETED,
        )

    await db.delete(attachment)
    await db.commit()

    if queued:
        # Never raises; what it cannot remove stays queued for the sweep, so
        # the delete the commit made still answers 204.
        removal = await pending_file_deletions.process(
            db,
            str(current_user.organization_id),
            queued,
            areas=(StorageArea.EMAIL_ATTACHMENTS,),
        )
        try:
            await db.commit()
        except Exception:
            await db.rollback()
            logger.exception(
                "Could not record the file removal after deleting email "
                "attachment {}",
                attachment_ref,
            )
        else:
            if removal.not_deleted:
                logger.warning(
                    "File of deleted email attachment {} left queued for the sweep",
                    attachment_ref,
                )

    logger.info("Attachment {} deleted from template {}", attachment_ref, template_id)


# ---------------------------------------------------------------------------
# Scheduled Emails
# ---------------------------------------------------------------------------


@router.post("/schedule", response_model=ScheduledEmailResponse)
async def schedule_email(
    body: ScheduledEmailCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("settings.manage", "organization.update_settings")
    ),
):
    """Schedule an email to be sent at a specific date/time."""
    from app.core.utils import generate_uuid

    if body.scheduled_at.tzinfo is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="scheduled_at must include timezone info (UTC recommended)",
        )

    from datetime import datetime as _dt
    from datetime import timezone as _tz

    if body.scheduled_at <= _dt.now(_tz.utc):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="scheduled_at must be in the future",
        )

    # Validate template_type
    try:
        ttype = EmailTemplateType(body.template_type)
    except ValueError:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Invalid template_type: {body.template_type}",
        )

    # XC-1: template_id is client-supplied and is later loaded (with its
    # attachments) by the send task, so a foreign id would render another
    # organization's template body and files into this org's outgoing mail.
    # The send task (scheduled_tasks.py) prefers template_id over
    # template_type whenever both are given, so the *resolved* row's own
    # type — not the declared template_type — is what actually renders and
    # is what the never-copied check below must judge.
    resolved_template_type = ttype
    if body.template_id:
        t_result = await db.execute(
            select(EmailTemplate.template_type).where(
                EmailTemplate.id == body.template_id,
                EmailTemplate.organization_id == current_user.organization_id,
            )
        )
        found_type = t_result.scalar_one_or_none()
        if found_type is None:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Invalid email template",
            )
        resolved_template_type = found_type

    # MSG2-37: the editor refuses CC/BCC on these types and says so ("sent to
    # the recipient alone and cannot be copied to anyone") — a credential
    # link or a member's medical screening must not reach a third address.
    # update_template enforces the same rule on a template's stored default
    # CC/BCC; this is the other way one could reach this template's send,
    # typed directly on the one-off schedule request rather than stored on
    # the template. Checked against resolved_template_type, not the bare
    # declared ttype: a request naming a copyable template_type but a
    # template_id that actually resolves to a recipient-only/credential
    # template would otherwise pass this check on the wrong type, rely on
    # the send task resolving by id to the real (never-copied) template, and
    # still carry the attacker-typed cc_emails/bcc_emails through — the send
    # task's own copy-merge only drops a template's *stored* default CC/BCC
    # for a never-copied type, never the per-email cc_emails/bcc_emails
    # typed on this request.
    # Checked against the resolved type for the reason given below.
    if is_never_scheduled(resolved_template_type):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=(
                "This email is built by the action or task that sends it, so "
                "it cannot be scheduled"
            ),
        )

    # SEC (ADV3-1): these values reach the message unescaped, because the
    # application normally builds them itself. One typed into this request
    # would put the sender's own markup in a department email.
    markup = markup_variables_in(body.context)
    if markup:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=(
                "These values are filled in by the application and cannot be "
                f"set here: {', '.join(markup)}"
            ),
        )

    if is_never_copied(resolved_template_type) and (body.cc_emails or body.bcc_emails):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=(
                "This email is sent to its recipient alone and cannot be "
                "copied to anyone"
            ),
        )

    scheduled = ScheduledEmail(
        id=generate_uuid(),
        organization_id=current_user.organization_id,
        template_id=body.template_id,
        template_type=ttype,
        to_emails=body.to_emails,
        cc_emails=body.cc_emails,
        bcc_emails=body.bcc_emails,
        context=body.context,
        # The guard above refuses a naive value; an aware one is converted,
        # because the DATETIME column would keep 18:00-04:00 as 18:00.
        scheduled_at=as_utc(body.scheduled_at),
        status=ScheduledEmailStatus.PENDING,
        created_by=current_user.id,
    )
    db.add(scheduled)
    await db.flush()
    # Counts, never the addresses: the audit log is kept for good, and the row
    # itself holds them encrypted.
    await log_audit_event(
        db=db,
        event_type="scheduled_email_created",
        event_category="communications",
        severity="info",
        event_data={
            "scheduled_email_id": str(scheduled.id),
            "template_type": ttype.value,
            "template_id": body.template_id,
            "scheduled_at": scheduled.scheduled_at.isoformat(),
            "recipient_count": len(body.to_emails),
            "copy_count": len(body.cc_emails or []) + len(body.bcc_emails or []),
        },
        user_id=str(current_user.id),
        username=current_user.username,
        organization_id=str(current_user.organization_id),
    )
    await db.commit()
    await db.refresh(scheduled)

    logger.info(
        "Scheduled email created id={} type={} at={}",
        scheduled.id,
        body.template_type,
        body.scheduled_at,
    )
    return scheduled


@router.patch("/scheduled/{scheduled_id}", response_model=ScheduledEmailResponse)
async def update_scheduled_email(
    scheduled_id: str,
    body: ScheduledEmailUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("settings.manage", "organization.update_settings")
    ),
):
    """Update or reschedule a pending scheduled email."""

    result = await db.execute(
        select(ScheduledEmail).where(
            ScheduledEmail.id == scheduled_id,
            ScheduledEmail.organization_id == current_user.organization_id,
        )
        # The sender re-reads a row under this lock before sending it, so a
        # cancel made here cannot cross a send in flight.
        .with_for_update()
    )
    scheduled = result.scalar_one_or_none()
    if not scheduled:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Scheduled email not found",
        )

    if scheduled.status != ScheduledEmailStatus.PENDING:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Only pending emails can be updated",
        )

    changes: list[str] = []
    if body.scheduled_at is not None:
        if body.scheduled_at.tzinfo is None:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="scheduled_at must include timezone info (UTC recommended)",
            )
        from datetime import datetime as _dt
        from datetime import timezone as _tz

        if body.scheduled_at <= _dt.now(_tz.utc):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="scheduled_at must be in the future",
            )
        scheduled.scheduled_at = as_utc(body.scheduled_at)
        changes.append("rescheduled")
    if body.status == "cancelled":
        scheduled.status = ScheduledEmailStatus.CANCELLED
        changes.append("cancelled")
        await _audit_scheduled_email_cancelled(
            db, scheduled, ScheduledEmailStatus.PENDING.value, current_user
        )

    await db.commit()
    await db.refresh(scheduled)

    logger.info(
        "Scheduled email updated id={} actions=[{}] org={} by={}",
        scheduled_id,
        ",".join(changes),
        current_user.organization_id,
        current_user.id,
    )
    return scheduled


async def _audit_scheduled_email_cancelled(
    db: AsyncSession,
    scheduled: ScheduledEmail,
    previous_status: str,
    current_user: User,
) -> None:
    await log_audit_event(
        db=db,
        event_type="scheduled_email_cancelled",
        event_category="communications",
        severity="info",
        event_data={
            "scheduled_email_id": str(scheduled.id),
            "template_type": scheduled.template_type.value,
            "scheduled_at": scheduled.scheduled_at.isoformat(),
            "previous_status": previous_status,
            "recipient_count": len(scheduled.to_emails or []),
        },
        user_id=str(current_user.id),
        username=current_user.username,
        organization_id=str(current_user.organization_id),
    )


@router.delete("/scheduled/{scheduled_id}", status_code=status.HTTP_204_NO_CONTENT)
async def cancel_scheduled_email(
    scheduled_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("settings.manage", "organization.update_settings")
    ),
):
    """Cancel a scheduled email that has not been sent.

    The row is kept and marked CANCELLED rather than deleted, so the list
    still shows what was called off and the audit trail records who did it.
    The sender only sends a row it finds PENDING under the same row lock taken
    here, so a cancelled one is never sent.
    """

    result = await db.execute(
        select(ScheduledEmail).where(
            ScheduledEmail.id == scheduled_id,
            ScheduledEmail.organization_id == current_user.organization_id,
        )
        # Locked so the sender cannot claim the row between this check and
        # the status change.
        .with_for_update()
    )
    scheduled = result.scalar_one_or_none()
    if not scheduled:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Scheduled email not found",
        )

    if scheduled.status == ScheduledEmailStatus.SENT:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="This email has already been sent and cannot be cancelled",
        )
    if scheduled.status == ScheduledEmailStatus.SENDING:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="This email is being sent now and cannot be cancelled",
        )
    if scheduled.status == ScheduledEmailStatus.CANCELLED:
        return

    previous_status = scheduled.status.value
    scheduled.status = ScheduledEmailStatus.CANCELLED
    await _audit_scheduled_email_cancelled(db, scheduled, previous_status, current_user)
    await db.commit()
    logger.info(
        "Scheduled email cancelled id={} org={} by={}",
        scheduled_id,
        current_user.organization_id,
        current_user.id,
    )
