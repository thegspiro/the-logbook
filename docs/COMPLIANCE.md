# Compliance Hub

The single entry point for compliance questions about The Logbook: which
frameworks the platform aligns with, where each technical control lives in the
code, what remains open, and what deploying departments must do themselves.

**How to use this document:** when adding a control or targeting a new
framework, add a row to the control inventory below and link the evidence
(code path, workflow, or doc). Auditors work from evidence; this table is the
index to it.

Related documents:

- [ISO_STANDARDS_ASSESSMENT.md](./ISO_STANDARDS_ASSESSMENT.md) — full ISO gap
  analysis and prioritized roadmap
- [BACKUP.md](./BACKUP.md) — backup, restore drills, RTO/RPO, DR runbook
- [../SECURITY.md](../SECURITY.md) — security feature reference and
  vulnerability reporting policy
- `docs/module-audit/` — 2026-07 per-module security audit reports

## Framework overview

| Framework                                  | Scope                                        | Status                                                                                                                                                                                                                                       |
| ------------------------------------------ | -------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **HIPAA Security Rule**                    | PHI in medical screening, emergency contacts | Deepest alignment — §164.312 controls implemented (password history/age, session timeout, audit retention config, encryption, access control)                                                                                                |
| **ISO/IEC 27001/27002**                    | Information security management              | Strong technical-control coverage; management-system artifacts (policies, risk register, SoA) are the deploying organization's to produce — see assessment                                                                                   |
| **ISO/IEC 29147**                          | Vulnerability disclosure                     | Implemented: `SECURITY.md` policy + RFC 9116 `/.well-known/security.txt` endpoint                                                                                                                                                            |
| **ISO 22301**                              | Business continuity                          | Backup/restore tooling + documented drills and RTO/RPO guidance in BACKUP.md; no HA architecture (single-node deployment model)                                                                                                              |
| **ISO/IEC 27701 / privacy laws**           | PII/PHI data-subject rights                  | Closed 2026-07-31: data export, anonymization, consent tracking, and the public privacy/ToS pages all shipped (see gaps table). Remaining work is the deploying department's — its own retention schedule, notices, and processor agreements |
| **ISO 8601**                               | Date/time interchange                        | Conformant: UTC storage, ISO 8601 wire format, timezone-aware display layer                                                                                                                                                                  |
| **WCAG 2.x / ISO/IEC 40500 / Section 508** | Accessibility                                | Substantial aria coverage, high-contrast mode, tested contrast utilities; axe checks on every listed route in CI; a VPAT is still to do                                                                                                      |
| **NFPA standards**                         | Fire-service operations                      | Apparatus NFPA compliance tracking (`ApparatusNFPACompliance`); training certifications reference NFPA standards                                                                                                                             |
| **ISO PPC (Insurance Services Office)**    | Fire-insurance grading                       | Readiness scoring and class estimation in the compliance-officer module (`GET /iso-readiness`) — note this "ISO" is unrelated to ISO/IEC standards                                                                                           |

## Technical control inventory

| Control                                                                                                                   | Implementation (evidence)                                                                                                                                                 | Frameworks                                     |
| ------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| Role-based access control, org-scoped, wildcard permissions                                                               | `backend/app/core/permissions.py`, `require_permission()` dependencies                                                                                                    | HIPAA §164.312(a), ISO 27001 A.5.15/A.8.3      |
| MFA (TOTP + hashed recovery codes, org-enforceable)                                                                       | `backend/app/services/mfa_service.py`, `docs/MFA.md`                                                                                                                      | HIPAA §164.312(d), ISO 27001 A.8.5             |
| SSO (OIDC: Google, Microsoft Azure AD)                                                                                    | `backend/app/services/oauth_service.py`                                                                                                                                   | ISO 27001 A.5.16                               |
| Password history / age / lockout                                                                                          | `backend/app/core/config.py` (`HIPAA_PASSWORD_*`), `auth_service.py`                                                                                                      | HIPAA §164.312, ISO 27001 A.8.5                |
| Session security (httpOnly cookies, rotation, CSRF double-submit, timeout)                                                | `backend/app/core/security.py`, `security_middleware.py`                                                                                                                  | HIPAA §164.312, ISO 27001 A.8.5                |
| Tamper-evident audit log (keyed HMAC-SHA256 hash chain, integrity API, export)                                            | `backend/app/core/audit.py`, `endpoints/security_monitoring.py`                                                                                                           | HIPAA §164.312(b), ISO 27001 A.8.15            |
| Audit retention (7-year default) with automated archival                                                                  | `HIPAA_AUDIT_RETENTION_DAYS`, archival job in `backend/app/services/scheduled_tasks.py`                                                                                   | HIPAA §164.316(b), ISO 27001 A.8.15, ISO 15489 |
| Field-level encryption at rest (AES-256-GCM)                                                                              | `encrypt_data` in `backend/app/core/security.py`, `encrypted_types.py`                                                                                                    | HIPAA §164.312(a)(2)(iv), ISO 27001 A.8.24     |
| TLS 1.2/1.3-only, HSTS, strict CSP, security headers                                                                      | `infrastructure/nginx/nginx.conf`, `SecurityHeadersMiddleware`                                                                                                            | ISO 27001 A.8.24/A.8.26                        |
| Rate limiting, IP blocking, geo blocking, anomaly monitoring                                                              | `backend/app/core/security_middleware.py`, `geoip.py`, ip-security module                                                                                                 | ISO 27001 A.8.16                               |
| Multi-tenant isolation (org-scoped queries, FK validation)                                                                | Enforced convention (CLAUDE.md Pitfall #14) + `docs/module-audit/` verification                                                                                           | ISO 27001 A.8.3, ISO 27017                     |
| Segregation of duties (an approver may not approve their own request)                                                     | `backend/app/services/separation_of_duties.py` — 30 call sites among 11 modules, enumerated in [Segregation of duties — coverage](#segregation-of-duties--coverage) below | ISO 27001 A.5.3                                |
| Administrator continuity (the last administrator cannot be demoted, deactivated or deleted)                               | `backend/app/services/admin_continuity_service.py`                                                                                                                        | ISO 27001 A.5.15/A.5.16, ISO 22301             |
| Need-to-know redaction of member contact details in roster responses                                                      | `_redact_contact_fields()` in `backend/app/api/v1/endpoints/users.py`                                                                                                     | ISO 27001 A.5.12/A.8.12, ISO 27701             |
| Deployment identifiers withheld from non-privileged org responses                                                         | `without_infrastructure()` in `backend/app/schemas/organization.py`                                                                                                       | ISO 27001 A.8.12                               |
| Outbound TLS certificate verification enforced at startup (opt-out fails closed in prod/staging)                          | `SECURITY_ALLOW_UNVERIFIED_TLS` guard in `backend/app/core/config.py`                                                                                                     | ISO 27001 A.8.24                               |
| Encryption work-factor versioning (PBKDF2 600k for new values, legacy values still readable)                              | `_GCM_PREFIX_ITERATIONS` in `backend/app/core/security.py`, [AES256_GCM_BACKFILL_RUNBOOK.md](./AES256_GCM_BACKFILL_RUNBOOK.md)                                            | ISO 27001 A.8.24                               |
| Rate limiting cannot be silently disabled in production                                                                   | `RATE_LIMIT_ENABLED` startup guard in `backend/app/core/config.py`                                                                                                        | ISO 27001 A.8.16                               |
| API contract tests (published OpenAPI matches served behaviour)                                                           | `backend/tests/test_api_contract.py`, `backend-test-contract` job in `.github/workflows/ci.yml`                                                                           | ISO 27001 A.8.25/A.8.29                        |
| End-to-end and container-build verification in CI                                                                         | `frontend-e2e` and `docker-build` jobs in `.github/workflows/ci.yml`                                                                                                      | ISO 27001 A.8.29/A.8.31                        |
| CSV formula-injection defense                                                                                             | `backend/app/utils/csv_export.py` (`SafeCsvWriter`)                                                                                                                       | ISO 27001 A.8.26                               |
| Upload hardening (content sniffing, EXIF strip, size caps), SSRF guards                                                   | `image_validator.py`, `url_validator.py`, `SECURITY_IMAGE_UPLOADS.md`                                                                                                     | ISO 27001 A.8.26                               |
| Integration SSRF: destination resolved once and the connection pinned to it (DNS rebinding), response caps                | `backend/app/utils/ssrf_transport.py` (`SSRFSafeAsyncTransport`), `integration_services/base.py`, `google_calendar_service.py`; residual in KNOWN_LIMITATIONS             |
| Member badges carry a server-issued code, resolved server-side within the org, rate limited; reissue cancels a lost badge | `backend/app/services/member_badge_service.py`, `app/api/v1/endpoints/member_badges.py`, audit `member_badge_reissued`                                                    |
| Self-reported certificate files: department-set retention with a daily sweep                                              | `backend/app/services/self_report_attachment_retention.py`, audit `self_report_attachment_retention`                                                                      |
| Refresh-token rotation is conditional, so a two-tab race revokes nothing; sign-out is confirmed or the screen is blocked  | `auth_service.py` (`RefreshTokenSuperseded`, `LB-AUTH-012`), `frontend/src/stores/authStore.ts`                                                                           |
| SAST + dependency scanning in CI (Bandit, pip-audit, npm audit at high)                                                   | `.github/workflows/ci.yml`                                                                                                                                                | ISO 27001 A.8.8                                |
| Cross-ecosystem vulnerability sweep + SBOM (Trivy, Syft SPDX artifact)                                                    | `.github/workflows/supply-chain.yml`                                                                                                                                      | ISO 27001 A.8.8                                |
| Consent records (current state + tamper-evident change ledger)                                                            | `backend/app/models/consent.py`, `consent_service.py`, audit `consent_updated` events                                                                                     | ISO 27701                                      |
| Secret scanning (full-history, weekly + per-PR)                                                                           | `.github/workflows/secret-scan.yml`, `.gitleaks.toml`                                                                                                                     | ISO 27001 A.8.8/A.5.17                         |
| Automated dependency updates                                                                                              | `.github/dependabot.yml`                                                                                                                                                  | ISO 27001 A.8.8                                |
| Vulnerability disclosure channel (RFC 9116)                                                                               | `backend/app/api/public/security_txt.py`, `SECURITY.md`                                                                                                                   | ISO/IEC 29147                                  |
| Backups with offsite destinations + documented restore drills                                                             | `scripts/backup.sh`, [BACKUP.md](./BACKUP.md)                                                                                                                             | ISO 22301, HIPAA §164.308(a)(7)                |
| Error-message sanitization (no SQL/paths/traces to clients)                                                               | `safe_error_detail()` in `core/utils.py`                                                                                                                                  | ISO 27001 A.8.26                               |

## Segregation of duties — coverage

`assert_different_person` (`backend/app/services/separation_of_duties.py`) is
the single shared control behind ISO 27001 A.5.3. It is deliberately tiny,
raises a `ValueError` subclass so each endpoint's existing
`except ValueError → 400` surfaces it unchanged, and **no-ops when either id is
missing** — an unattributed legacy row cannot be _shown_ to be self-approval,
and failing closed there would wedge pre-existing records.

This table is stated here rather than inferred from the code because the
control's value depends on knowing which paths it does **not** cover. Call
sites were enumerated from the AST, not grepped (app-review A9 pass 3,
2026-10-04).

| Module            | Guarded action                                                                                                  | Actor vs. subject                            |
| ----------------- | --------------------------------------------------------------------------------------------------------------- | -------------------------------------------- |
| Finance           | `approve_step`, `manual_approve`                                                                                | approver vs. the entity's creator            |
| Finance           | `approve_cover`, `deny_cover` (the cover line owner's decision on a grant overrun)                              | owner vs. the request's requester            |
| Finance           | `mark_pr_paid`, `mark_expense_paid`, `issue_check`, `waive_dues`, `record_dues_payment`, `reverse_dues_payment` | actor vs. requester / submitter / member     |
| Finance           | `exempt_dues` (through the check `waive_dues` makes, `_dues_to_excuse`)                                         | officer vs. the member who owes the dues     |
| Finance           | `confirm_budget_amendment` (a budget amendment or reversal)                                                     | confirming officer vs. whoever entered it    |
| Finance           | `record_advance_return` (cash handed back against a cash advance)                                               | recording officer vs. the member who owes it |
| Storefront        | `record_payment`, `mark_order_paid`, `waive_order_payment`, `refund_order`, `update_order_status`               | actor vs. the order's member                 |
| Admin hours       | approve, bulk approve (unless the department sets `admin_hours.allow_self_approval`, see below)                 | approver vs. the entry's owner               |
| Training          | manual `review_submission`                                                                                      | reviewer vs. submitter                       |
| Training          | crew-recorded entries: `review_submission`, `approve_crew_batch`                                                | reviewer vs. the officer who recorded it     |
| Skills testing    | examine, validate, void, return                                                                                 | examiner vs. candidate                       |
| Meeting minutes   | approve                                                                                                         | approver vs. submitter                       |
| Driver exceptions | approve, not deny (checked twice: against the requester **and** the exception's subject)                        | reviewer vs. requester / subject             |
| Course cohorts    | `credit_missed_class`                                                                                           | crediting officer vs. the credited member    |
| Inventory         | `review_write_off`, approving only (denying your own request withdraws it)                                      | reviewer vs. whoever requested the write-off |
| IP security       | `approve_exception` (checked twice: against the exception's member **and** whoever filed it)                    | approver vs. member / requester              |

**Dual approval** _(2026-10-11)_ is a second, separate control on finance
requests and is not one of the call sites above: at or above a
department-set threshold (`finance.dual_approval_threshold`, off by default,
written only with `settings.manage`), a purchase request, check request or
expense report needs two different approvers, and someone who has already
approved a held request cannot give its second approval
(`FinanceService._held_for_second_approver`, `manual_approve`). See
`docs/FINANCE_MODULE.md`, "Dual approval".

**Grants that would excuse the officer themselves** are a third control, also
outside the table: recording a leave of absence (create and edit), a training
waiver (create, edit or reactivate) or the Chief's requirement override for
oneself is refused. Since 2026-11-23 all five sites share one comparison,
`is_own_grant` in `backend/app/utils/separation_of_duties.py`, which, like
`assert_different_person`, treats a missing grantor (a system-made grant) as
not one's own. Owner decision 2026-11-23: there is no exception for a lone
Chief, who must give the training-manage permission to another officer or file
a leave request. Ending (deactivating) one's own waiver is allowed: it excuses
nothing.

**Deliberately not guarded**, each for a stated reason — this half is the part
worth keeping current:

| Path                                         | Why not                                                                                                                                                                                                                                                                            |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Denial / rejection / withdrawal, everywhere  | Declining or withdrawing your _own_ record is not a conflict of interest. Only the approving direction is gated.                                                                                                                                                                   |
| `void_check`, `unwaive_dues`                 | Reversals, and neither takes an actor parameter. Voiding your own check or re-imposing your own waived dues moves money _away_ from the actor.                                                                                                                                     |
| `mark_pr_ordered`, `mark_pr_received`        | Procurement status transitions, not disbursements; no actor parameter.                                                                                                                                                                                                             |
| `approve_by_token` (external email approver) | The approver has no Logbook account to compare an id against. The equivalent conflict is enforced by address instead: a step whose `approver_value` is the requester's own email is refused unless that step sets `allow_self_approval`.                                           |
| Training auto-approve (`create_submission`)  | The auto-approve branch creates a credited record with **no reviewer at all**, so an actor≠subject test has nothing to compare. Bounded by configuration instead — see TR-5.                                                                                                       |
| Admin hours, `allow_self_approval` on        | A department with one officer who reviews admin hours has no second person to send an entry to. The switch is off by default and writable only under `settings.manage`, not `admin_hours.manage`; a self-approval still records `approved_by == user_id`, so it is visible as one. |

Separately: none of the guarded money paths requires a _distinct_ permission,
so this is self-dealing prevention rather than three-way separation — the
requester can still execute a payment somebody else approved. The owner chose
this on 2026-10-11 over a separate `finance.disburse` role, because a small
department would need a second holder of it (FIN-4).

## Known gaps and accepted risks

Tracked openly; see the assessment for the full roadmap.

| Gap                                                              | Status                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| ---------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Privacy policy / ToS pages                                       | ✅ 2026-07-31, expanded 2026-08-17 — /privacy and /terms with org-configurable text (`GET /api/public/v1/legal`). Defaults state department control of the application and status-based access, and cover sources of data, public-records disclosure, monitoring, breach notification, minors, no-sale/no-ads/no-automated-decisions, data location, and a dated revision line. Departments edit the wording in Administration → Organization Settings → Legal Documents (`legal.propose` to draft, `legal.publish` to publish), with a required change note, archived history of what each page said before, and a `legal.document_published` audit event |
| Per-user data export (portability / right of access)             | ✅ 2026-07-31 — `GET /users/me/data-export`, Settings → Privacy → "Download my data"                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Member anonymization (right to erasure)                          | ✅ 2026-07-31 — `POST /users/{id}/anonymize` scrubs PII, keeps operational history, and deletes the certificates the member uploaded with self-reported training and the files attached to their own training records (2026-11-20); since 2026-11-23 it, and a permanent delete, also redact the member's separation letters (home address and reason for leaving removed, the property list and values kept as the record of what is owed) and delete their personal Member Files folder with its documents (LIFE-11); audit logs and election records deliberately untouched                                                                             |
| Encryption key rotation                                          | ✅ 2026-07-31 — legacy-key decrypt ring (`ENCRYPTION_KEYS_LEGACY`) + `scripts/rotate_encryption_key.py`; runbook in [KEY_ROTATION.md](./KEY_ROTATION.md)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Off-host audit-log shipping (SIEM)                               | ✅ 2026-07-31 — `audit_log_ship` task, HMAC-signed NDJSON to `AUDIT_SHIP_WEBHOOK_URL`, watermarked delivery                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Consent tracking (photo use, roster listing, SMS)                | ✅ 2026-07-31 — `user_consents` current-state table + `consent_updated` audit ledger; self-service at `/users/me/consents`, Settings → Privacy → Privacy Choices. Never-asked fails closed                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Org-configurable retention schedules                             | ✅ 2026-07-31 — per-org schedules with defaults and safety floors (message history, notification logs, error logs, form submissions, guest check-ins, practice skills tests; platform-level blocked-attempt telemetry), enforced daily; admin API `GET/PUT /organization/retention-policy`, audited. Documents and minutes are deliberately excluded from auto-deletion — destroying official records stays a human decision per the department's SOPs                                                                                                                                                                                                     |
| react-router advisories                                          | ✅ 2026-07-31 — migrated from v6 to react-router 8 (core package)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| SAML / LDAP SSO                                                  | Not implemented (config placeholders exist; deps removed until real support lands)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Backend coverage gates in CI                                     | ✅ — `ci.yml` sets the backend floors (unit 51%, and 35% for business logic alone); `frontend/vitest.config.ts` sets the frontend's                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Backend type-checking (mypy)                                     | ✅ — CI fails on any mypy error in `backend/app` (`scripts/mypy_ratchet.py`; the allowed count is 0)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Accessibility: keyboard-navigation audit of heavy surfaces, VPAT | Open — CI runs axe on every page at phone and narrow widths (`mobile-accessibility.spec.ts`); a keyboard audit of the scheduling grid and form builder remains                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |

## What the software cannot do for you

Deploying departments own the management-system side of every framework:

- **HIPAA:** sign BAAs with hosting/email/SMS vendors; run workforce training;
  maintain sanction and incident-response policies; breach notification has
  **statutory deadlines** (60 days for HHS/individual notice) — put them in
  your SOPs.
- **ISO 27001:** policies, risk assessment, Statement of Applicability,
  internal audits, management review. The control inventory above is your
  evidence index, not your ISMS. Pre-filled skeletons for the policy set
  and SoA live in [policies/](./policies/) — replace the
  `[DEPARTMENT: ...]` placeholders and adopt them formally.
- **Key custody:** offline storage of `ENCRYPTION_KEY`/`ENCRYPTION_SALT` and
  friends — see [BACKUP.md](./BACKUP.md).
- **Records retention schedules:** statutory retention for fire-service
  records varies by state, so choosing the periods is the department's job.
  The app enforces what you set: `GET /api/v1/organization/retention-policy`
  lists each managed record class with its default, floor and effective
  setting, `PUT /api/v1/organization/retention-policy/{record_class}?days=N`
  changes one (`settings.manage` or `organization.update_settings`; omit
  `days` to keep forever), and the daily `retention_enforcement` task applies
  it. It is API-only — no settings screen offers it — and documents and
  meeting minutes are deliberately never auto-deleted, so record their
  schedule in your SOPs.
- **Physical and personnel security** at the station and for any self-hosted
  hardware.
