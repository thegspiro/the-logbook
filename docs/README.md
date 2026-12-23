<p align="center">
  <img src="../static/logo.png" alt="The Logbook" width="150" />
</p>

# The Logbook - Documentation

This directory holds the user guides, administrator references and developer
documentation for The Logbook.

The training guides, the wiki's setup and administration pages and the reference
docs are also published, with search, at **[thelogbook.us](https://thelogbook.us/)**.
The site is built from this directory and `wiki/` unedited, by
[`docs-site/`](../docs-site/README.md), so an edit here reaches it on the next
merge to `main`. Review rotations, audits, agent rules and video scripts are kept
off it.

## Start here

| You are…                             | Read                                                                                                                            |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------- |
| A member or officer learning the app | [Training guides](./training/README.md) and the [glossary](./training/GLOSSARY.md)                                              |
| Installing The Logbook               | [ONBOARDING.md](../ONBOARDING.md), [DEPLOYMENT.md](./DEPLOYMENT.md), then your platform's guide in [deployment/](./deployment/) |
| Upgrading an installation            | [UPGRADING.md](./UPGRADING.md), before you pull a new version                                                                   |
| Looking at an error                  | The code (`LB-AUTH-002`) in [ERROR_CODES.md](./ERROR_CODES.md), then [TROUBLESHOOTING.md](./TROUBLESHOOTING.md)                 |
| Answering a compliance question      | [COMPLIANCE.md](./COMPLIANCE.md)                                                                                                |
| Developing                           | [CONTRIBUTING.md](../CONTRIBUTING.md), [ARCHITECTURE.md](../ARCHITECTURE.md), [CLAUDE.md](../CLAUDE.md)                         |
| Watching rather than reading         | [VIDEOS.md](./VIDEOS.md), every finished video and the pages it is placed on                                                    |

## Modules

Whether a module is on is a per-department setting; see
[Module Configuration](../wiki/Configuration-Modules.md) for the defaults. Each
module's reference, and the training guide that teaches it:

| Module                        | Reference                                                                                                                                                                                                             | Guide                                                                                |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| Admin hours                   | [Module-Admin-Hours](../wiki/Module-Admin-Hours.md), [Hours Board](../wiki/Module-Hours-Board.md)                                                                                                                     |                                                                                      |
| Apparatus                     | [APPARATUS_MODULE.md](./APPARATUS_MODULE.md)                                                                                                                                                                          | [06](./training/06-apparatus-facilities.md)                                          |
| Communications and messages   | [COMMUNICATIONS_MODULE.md](./COMMUNICATIONS_MODULE.md), [DROP_NOTIFICATIONS.md](./DROP_NOTIFICATIONS.md) (separation notices, email templates), [DEPARTMENT_OFFICERS.md](./DEPARTMENT_OFFICERS.md) (email signatures) | [07](./training/07-documents-forms.md)                                               |
| Compliance                    | [COMPLIANCE_CONFIG.md](./COMPLIANCE_CONFIG.md), [training-compliance-calculations.md](./training-compliance-calculations.md)                                                                                          | [02](./training/02-training.md)                                                      |
| Department Store              | [STOREFRONT_MODULE.md](./STOREFRONT_MODULE.md), [STOREFRONT_PAYPAL.md](./STOREFRONT_PAYPAL.md)                                                                                                                        | [18](./training/18-storefront.md)                                                    |
| Documents and meeting minutes | [MEETING_MINUTES_MODULE.md](./MEETING_MINUTES_MODULE.md)                                                                                                                                                              | [04](./training/04-events-meetings.md), [07](./training/07-documents-forms.md)       |
| Elections                     | [Module-Elections](../wiki/Module-Elections.md), [developer reference](../wiki/Module-Elections-Developer.md), [ballot forensics](../BALLOT_FORENSICS_GUIDE.md)                                                       | [14](./training/14-elections.md)                                                     |
| Evaluations                   | [EVALUATIONS_MODULE.md](./EVALUATIONS_MODULE.md)                                                                                                                                                                      |                                                                                      |
| Events and public programs    | [Module-Events](../wiki/Module-Events.md), [developer reference](../wiki/Module-Events-Developer.md), [Public-Programs](../wiki/Public-Programs.md)                                                                   | [04](./training/04-events-meetings.md)                                               |
| Facilities                    |                                                                                                                                                                                                                       | [06](./training/06-apparatus-facilities.md)                                          |
| Finance                       | [FINANCE_MODULE.md](./FINANCE_MODULE.md)                                                                                                                                                                              | [11](./training/11-finance.md)                                                       |
| Forms                         | [FORMS_MODULE.md](./FORMS_MODULE.md), [PUBLIC_API_DOCUMENTATION.md](./PUBLIC_API_DOCUMENTATION.md)                                                                                                                    | [07](./training/07-documents-forms.md)                                               |
| Grants & Fundraising          | [GRANTS_FUNDRAISING_MODULE.md](./GRANTS_FUNDRAISING_MODULE.md), [ZEFFY_INTEGRATION.md](./ZEFFY_INTEGRATION.md)                                                                                                        | [12](./training/12-grants-fundraising.md)                                            |
| History                       | [HISTORY_MODULE.md](./HISTORY_MODULE.md)                                                                                                                                                                              |                                                                                      |
| Integrations                  | The `Integration-*` pages in [the wiki](../wiki/Home.md)                                                                                                                                                              | [16](./training/16-integrations.md)                                                  |
| Inventory                     | [INVENTORY_MODULE.md](./INVENTORY_MODULE.md)                                                                                                                                                                          | [05](./training/05-inventory.md)                                                     |
| Label printing                | [LABEL_PRINTING_MODULE.md](./LABEL_PRINTING_MODULE.md)                                                                                                                                                                |                                                                                      |
| Medical Screening             | [MEDICAL_SCREENING_MODULE.md](./MEDICAL_SCREENING_MODULE.md)                                                                                                                                                          | [13](./training/13-medical-screening.md)                                             |
| Medical Supplies              | [MEDICAL_SUPPLIES_MODULE.md](./MEDICAL_SUPPLIES_MODULE.md)                                                                                                                                                            |                                                                                      |
| Prospective Members           | [PROSPECTIVE_MEMBERS_MODULE.md](./PROSPECTIVE_MEMBERS_MODULE.md)                                                                                                                                                      | [15](./training/15-prospective-members.md)                                           |
| Public website and portal     | [PUBLIC_WEBSITE.md](./PUBLIC_WEBSITE.md), [PUBLIC_PORTAL_MODULE.md](./PUBLIC_PORTAL_MODULE.md)                                                                                                                        | [08](./training/08-admin-reports.md)                                                 |
| Reports and PDFs              | [PDF_REPORTS.md](./PDF_REPORTS.md)                                                                                                                                                                                    | [08](./training/08-admin-reports.md)                                                 |
| Scheduling                    | [SCHEDULING_MODULE.md](./SCHEDULING_MODULE.md), [PLATOON_SETUP.md](./PLATOON_SETUP.md)                                                                                                                                | [03](./training/03-scheduling.md)                                                    |
| Short Links                   | [SHORT_LINKS_MODULE.md](./SHORT_LINKS_MODULE.md)                                                                                                                                                                      |                                                                                      |
| Skills testing                | [SKILLS_TESTING_FEATURE.md](./SKILLS_TESTING_FEATURE.md)                                                                                                                                                              | [09](./training/09-skills-testing.md)                                                |
| Training                      | [TRAINING_PROGRAMS.md](./TRAINING_PROGRAMS.md)                                                                                                                                                                        | [02](./training/02-training.md), [knowledge tests](./training/02-knowledge-tests.md) |

[CALCULATIONS.md](./CALCULATIONS.md) lists every calculation across the modules
(quorum, compliance, hours, grades, finance, inventory) with its formula and code.
[FEATURE_DOC_COVERAGE.md](./FEATURE_DOC_COVERAGE.md) says which features still have
no reference.

## Running an installation

| Document                                                                                                 | Covers                                                                                                                     |
| -------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| [DEPLOYMENT.md](./DEPLOYMENT.md), [deployment/](./deployment/)                                           | Every supported method, with guides for AWS (ECS and EC2), Azure, Google Cloud, DigitalOcean, Proxmox, Synology and Unraid |
| [DEPARTMENT_INSTALLS.md](./DEPARTMENT_INSTALLS.md)                                                       | Hosting several departments, one install each                                                                              |
| [UPGRADING.md](./UPGRADING.md)                                                                           | Upgrade steps, `python -m app.preflight`, and changes that can stop a start                                                |
| [BACKUP.md](./BACKUP.md)                                                                                 | What backups cover, restore drills, RTO/RPO and the disaster-recovery runbook                                              |
| [PORT_CONFIGURATION.md](./PORT_CONFIGURATION.md)                                                         | Ports per deployment method and how to change them                                                                         |
| [TLS.md](./TLS.md), [POST_QUANTUM_TLS.md](./POST_QUANTUM_TLS.md)                                         | Encrypting database, Redis and browser connections                                                                         |
| [EMAIL_DELIVERABILITY.md](./EMAIL_DELIVERABILITY.md)                                                     | SPF, DKIM, DMARC and SMTP                                                                                                  |
| [FILE_STORAGE_HARDENING.md](./FILE_STORAGE_HARDENING.md)                                                 | Where uploads are stored and how they are encrypted                                                                        |
| [KEY_ROTATION.md](./KEY_ROTATION.md), [AES256_GCM_BACKFILL_RUNBOOK.md](./AES256_GCM_BACKFILL_RUNBOOK.md) | Rotating `ENCRYPTION_KEY`; re-encrypting older values                                                                      |
| [DOCKER-BUILD-PUBLISH.md](./DOCKER-BUILD-PUBLISH.md), [RELEASING.md](./RELEASING.md)                     | Building images and cutting a release                                                                                      |

## Security and compliance

| Document                                                     | Covers                                                                      |
| ------------------------------------------------------------ | --------------------------------------------------------------------------- |
| [SECURITY.md](../SECURITY.md)                                | Security policy and controls                                                |
| [COMPLIANCE.md](./COMPLIANCE.md)                             | Frameworks, control inventory, known gaps, what a department must do itself |
| [ISO_STANDARDS_ASSESSMENT.md](./ISO_STANDARDS_ASSESSMENT.md) | Standard-by-standard gap analysis                                           |
| [policies/](./policies/)                                     | ISO 27001 policy skeletons and the Statement of Applicability               |
| [MFA.md](./MFA.md)                                           | Two-factor sign-in                                                          |
| [SECURITY_IMAGE_UPLOADS.md](../SECURITY_IMAGE_UPLOADS.md)    | Image upload checks                                                         |
| [security/](./security/)                                     | Dynamic testing guide and red-team reviews                                  |

## Developer reference

| Document                                                                                                                     | Covers                                                                                                     |
| ---------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| [DATABASE_SCHEMA.md](./DATABASE_SCHEMA.md)                                                                                   | Every table, column, key and constraint. Generated: `cd backend && python scripts/generate_schema_docs.py` |
| [DATABASE_SCHEMA_DRIFT.md](./DATABASE_SCHEMA_DRIFT.md)                                                                       | Where `create_all()` and `alembic upgrade head` differ                                                     |
| [ALEMBIC_MIGRATIONS.md](./ALEMBIC_MIGRATIONS.md), [rules/migrations.md](./rules/migrations.md)                               | Creating a migration                                                                                       |
| [rules/tenancy.md](./rules/tenancy.md)                                                                                       | Endpoint and service rules                                                                                 |
| [ENUM_CONVENTIONS.md](./ENUM_CONVENTIONS.md)                                                                                 | Enum naming and case                                                                                       |
| [TYPESCRIPT_SAFEGUARDS.md](./TYPESCRIPT_SAFEGUARDS.md)                                                                       | TypeScript build rules                                                                                     |
| [ONBOARDING_FLOW.md](./ONBOARDING_FLOW.md)                                                                                   | How the setup wizard works                                                                                 |
| [ERROR_MESSAGES_COMPLETE.md](./ERROR_MESSAGES_COMPLETE.md), [ERROR_MESSAGES_LOGO_UPLOAD.md](./ERROR_MESSAGES_LOGO_UPLOAD.md) | Error message catalogs                                                                                     |
| [KNOWN_LIMITATIONS.md](./KNOWN_LIMITATIONS.md)                                                                               | Known limitations and owner decisions                                                                      |

## Dated records

These describe the application on the day they were written and are not updated
afterwards. Do not use them as a description of how it works now.

- Change audits, one file a month: `CHANGE_AUDIT_YYYY-MM.md`, with a companion
  `Recent-Changes-YYYY-MM.md` in the wiki. The latest is
  [December 2026](./CHANGE_AUDIT_2026-12.md).
- [CHANGELOG.md](../CHANGELOG.md) and [changelog/](./changelog/), closed on
  2026-09-08.
- Reviews and audits: [review-log.md](./review-log.md), [app-review/](./app-review/),
  [security-review/](./security-review/), [workflow-review/](./workflow-review/),
  [module-audit/](./module-audit/),
  [scheduling-module-audit.md](./scheduling-module-audit.md),
  [SHIFT_SCHEDULING_UX_REVIEW.md](./SHIFT_SCHEDULING_UX_REVIEW.md),
  [MOBILE_QUICK_ENTRY_REVIEW.md](./MOBILE_QUICK_ENTRY_REVIEW.md),
  [SKILLS_TESTING_DATA_REVIEW.md](./SKILLS_TESTING_DATA_REVIEW.md) and
  [ORG_SCOPING_SWEEP.md](./ORG_SCOPING_SWEEP.md).
- Plans: [RELEASE_CANDIDATE_PLAN.md](./RELEASE_CANDIDATE_PLAN.md),
  [SKILLS_TESTING_OFFLINE_PLAN.md](./SKILLS_TESTING_OFFLINE_PLAN.md) and
  [DEPARTMENT_TEMPLATE_EXPORT_IMPORT_PLAN.md](./DEPARTMENT_TEMPLATE_EXPORT_IMPORT_PLAN.md).

## Find it by topic

| Topic                                         | Document                                                                                                                                                 |
| --------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Can't complete onboarding                     | [TROUBLESHOOTING.md](./TROUBLESHOOTING.md#onboarding-issues)                                                                                             |
| Email/SMTP not working                        | [TROUBLESHOOTING.md](./TROUBLESHOOTING.md#email--smtp-configuration)                                                                                     |
| Logo upload fails                             | [ERROR_MESSAGES_LOGO_UPLOAD.md](./ERROR_MESSAGES_LOGO_UPLOAD.md)                                                                                         |
| Database errors                               | [TROUBLESHOOTING.md](./TROUBLESHOOTING.md#database--migration-issues)                                                                                    |
| Network/connection issues                     | [TROUBLESHOOTING.md](./TROUBLESHOOTING.md#network--connection-problems)                                                                                  |
| Enum case mismatch                            | [ENUM_CONVENTIONS.md](./ENUM_CONVENTIONS.md)                                                                                                             |
| Custom forms / public forms                   | [FORMS_MODULE.md](./FORMS_MODULE.md)                                                                                                                     |
| Documents / file management                   | [TROUBLESHOOTING.md](./TROUBLESHOOTING.md#documents-module)                                                                                              |
| Meeting minutes / action items                | [TROUBLESHOOTING.md](./TROUBLESHOOTING.md#meetings--minutes-module)                                                                                      |
| Shift scheduling / calendar                   | [TROUBLESHOOTING.md](./TROUBLESHOOTING.md#scheduling-module)                                                                                             |
| Shift templates / patterns                    | [TROUBLESHOOTING.md](./TROUBLESHOOTING.md#shift-template-not-appearing-in-template-list)                                                                 |
| Shift assignments / duty roster               | [TROUBLESHOOTING.md](./TROUBLESHOOTING.md#shift-assignment-member-cant-confirm)                                                                          |
| Shift swap requests                           | [TROUBLESHOOTING.md](./TROUBLESHOOTING.md#shift-swap-request-denied-unexpectedly)                                                                        |
| Time-off / availability                       | [TROUBLESHOOTING.md](./TROUBLESHOOTING.md#time-off-request-not-showing-in-availability)                                                                  |
| Facilities / building management              | [TROUBLESHOOTING.md](./TROUBLESHOOTING.md#facilities-module)                                                                                             |
| Facility maintenance                          | [TROUBLESHOOTING.md](./TROUBLESHOOTING.md#maintenance-scheduling-no-default-types)                                                                       |
| Facility compliance / ADA                     | [TROUBLESHOOTING.md](./TROUBLESHOOTING.md#compliance-checklist-items-not-saving)                                                                         |
| Reports / data export                         | [TROUBLESHOOTING.md](./TROUBLESHOOTING.md#reports-module)                                                                                                |
| Notification rules / alerts                   | [TROUBLESHOOTING.md](./TROUBLESHOOTING.md#notifications-module)                                                                                          |
| Membership tiers / life member                | [TROUBLESHOOTING.md](./TROUBLESHOOTING.md#membership-tier-member-not-auto-advancing)                                                                     |
| Voter override (secretary)                    | [TROUBLESHOOTING.md](./TROUBLESHOOTING.md#voting-granting-a-member-an-override-to-vote)                                                                  |
| Proxy voting setup                            | [TROUBLESHOOTING.md](./TROUBLESHOOTING.md#voting-setting-up-proxy-voting)                                                                                |
| Secretary attendance dashboard                | [TROUBLESHOOTING.md](./TROUBLESHOOTING.md#meeting-secretary-attendance-dashboard)                                                                        |
| Meeting attendance waivers                    | [TROUBLESHOOTING.md](./TROUBLESHOOTING.md#meeting-granting-an-attendance-waiver)                                                                         |
| Auto-enrollment on conversion                 | [TROUBLESHOOTING.md](./TROUBLESHOOTING.md#training-auto-enrollment-on-member-conversion)                                                                 |
| Incident-based requirements                   | [TROUBLESHOOTING.md](./TROUBLESHOOTING.md#training-incident-based-requirements-calls-shifts-hours)                                                       |
| Scheduled tasks / cron setup                  | [TROUBLESHOOTING.md](./TROUBLESHOOTING.md#scheduled-tasks-setting-up-the-cron)                                                                           |
| Membership tier config editor                 | [TROUBLESHOOTING.md](./TROUBLESHOOTING.md#membership-editing-tier-requirements)                                                                          |
| Bulk voter overrides                          | [TROUBLESHOOTING.md](./TROUBLESHOOTING.md#voting-bulk-voter-overrides)                                                                                   |
| Meeting quorum config                         | [TROUBLESHOOTING.md](./TROUBLESHOOTING.md#meeting-configuring-quorum)                                                                                    |
| Peer skill eval sign-offs                     | [TROUBLESHOOTING.md](./TROUBLESHOOTING.md#training-configuring-peer-skill-evaluation-sign-offs)                                                          |
| Skills testing / evaluations                  | [SKILLS_TESTING_FEATURE.md](./SKILLS_TESTING_FEATURE.md) and [Skills Testing Guide](./training/09-skills-testing.md)                                     |
| Skills testing without signal                 | [SKILLS_TESTING_FEATURE.md](./SKILLS_TESTING_FEATURE.md#7-working-without-a-signal), [design record](./SKILLS_TESTING_OFFLINE_PLAN.md)                   |
| Cert expiration alerts                        | [TROUBLESHOOTING.md](./TROUBLESHOOTING.md#training-certification-expiration-alert-pipeline)                                                              |
| Training calendar / booking                   | [TROUBLESHOOTING.md](./TROUBLESHOOTING.md#training-calendar-integration--double-booking-prevention)                                                      |
| Recruit school / multi-class course           | [TRAINING_PROGRAMS.md](./TRAINING_PROGRAMS.md#multi-class-courses--cohorts) and [Training Guide](./training/02-training.md#multi-class-courses--cohorts) |
| Cohort vs. recurring session                  | [TRAINING_PROGRAMS.md](./TRAINING_PROGRAMS.md#edge-cases--things-that-surprise-people)                                                                   |
| Voting attendance requirements                | [TROUBLESHOOTING.md](./TROUBLESHOOTING.md#voting-member-blocked-due-to-meeting-attendance)                                                               |
| Training exemptions by tier                   | [TROUBLESHOOTING.md](./TROUBLESHOOTING.md#training-life-member-still-showing-pending-requirements)                                                       |
| Drop notifications / CC config                | [DROP_NOTIFICATIONS.md](./DROP_NOTIFICATIONS.md)                                                                                                         |
| Email templates / customization               | [DROP_NOTIFICATIONS.md](./DROP_NOTIFICATIONS.md#email-template-management)                                                                               |
| Personal email / post-separation              | [DROP_NOTIFICATIONS.md](./DROP_NOTIFICATIONS.md#personal-email)                                                                                          |
| Prospective members pipeline                  | [PROSPECTIVE_MEMBERS_MODULE.md](./PROSPECTIVE_MEMBERS_MODULE.md)                                                                                         |
| Member performance evaluations                | [EVALUATIONS_MODULE.md](./EVALUATIONS_MODULE.md)                                                                                                         |
| Inactivity timeouts / purging                 | [PROSPECTIVE_MEMBERS_MODULE.md](./PROSPECTIVE_MEMBERS_MODULE.md#inactivity-timeout-system)                                                               |
| Meeting minutes / templates                   | [MEETING_MINUTES_MODULE.md](./MEETING_MINUTES_MODULE.md)                                                                                                 |
| Document management / folders                 | [MEETING_MINUTES_MODULE.md](./MEETING_MINUTES_MODULE.md#documents-module)                                                                                |
| Department messages / announcements           | [COMMUNICATIONS_MODULE.md](./COMMUNICATIONS_MODULE.md)                                                                                                   |
| Apparatus / fleet register                    | [APPARATUS_MODULE.md](./APPARATUS_MODULE.md)                                                                                                             |
| Apparatus maintenance / service reports       | [APPARATUS_MODULE.md](./APPARATUS_MODULE.md#maintenance)                                                                                                 |
| EVOC levels / who may drive an apparatus      | [APPARATUS_MODULE.md](./APPARATUS_MODULE.md#evoc-driver-eligibility)                                                                                     |
| Driver exceptions (parade, mutual aid)        | [APPARATUS_MODULE.md](./APPARATUS_MODULE.md#driver-exception-workflow)                                                                                   |
| Inventory / quartermaster records             | [INVENTORY_MODULE.md](./INVENTORY_MODULE.md)                                                                                                             |
| Assignment vs issuance vs checkout            | [INVENTORY_MODULE.md](./INVENTORY_MODULE.md#terminology)                                                                                                 |
| Pool stock / lots / why a count reads zero    | [INVENTORY_MODULE.md](./INVENTORY_MODULE.md#quantity-columns-and-which-one-is-authoritative)                                                             |
| Departure clearance / unreturned gear         | [INVENTORY_MODULE.md](./INVENTORY_MODULE.md#departure-clearance)                                                                                         |
| Who can see a colleague's gear                | [INVENTORY_MODULE.md](./INVENTORY_MODULE.md#why-inventoryview-cannot-gate-a-per-member-read)                                                             |
| Department store / merch orders               | [STOREFRONT_MODULE.md](./STOREFRONT_MODULE.md)                                                                                                           |
| Store payment buttons (Venmo/Cash App/Zelle)  | [STOREFRONT_MODULE.md](./STOREFRONT_MODULE.md#payments)                                                                                                  |
| Store emails: switches, previews, test sends  | [STOREFRONT_MODULE.md](./STOREFRONT_MODULE.md#notifications)                                                                                             |
| Rewording a store email                       | [STOREFRONT_MODULE.md](./STOREFRONT_MODULE.md#wording-and-templates)                                                                                     |
| PayPal store reconciliation                   | [STOREFRONT_PAYPAL.md](./STOREFRONT_PAYPAL.md)                                                                                                           |
| Public API (forms, events)                    | [PUBLIC_API_DOCUMENTATION.md](./PUBLIC_API_DOCUMENTATION.md)                                                                                             |
| Election security                             | [module-audit/elections.md](./module-audit/elections.md), [BALLOT_FORENSICS_GUIDE.md](../BALLOT_FORENSICS_GUIDE.md)                                      |
| Events / recurring events / RSVP              | [TROUBLESHOOTING.md](./TROUBLESHOOTING.md#events-module-issues)                                                                                          |
| Public outreach requests                      | [TROUBLESHOOTING.md](./TROUBLESHOOTING.md#public-outreach-request-pipeline-issues)                                                                       |
| Public programs how-to                        | [wiki/Public-Programs.md](../wiki/Public-Programs.md)                                                                                                    |
| TypeScript build errors                       | [TROUBLESHOOTING.md](./TROUBLESHOOTING.md#typescript-build-issues)                                                                                       |
| TypeScript safeguards / `as any`              | [TYPESCRIPT_SAFEGUARDS.md](./TYPESCRIPT_SAFEGUARDS.md)                                                                                                   |
| Async SQLAlchemy issues                       | [TROUBLESHOOTING.md](./TROUBLESHOOTING.md), [backend/](./backend/)                                                                                       |
| Image upload security                         | [SECURITY_IMAGE_UPLOADS.md](../SECURITY_IMAGE_UPLOADS.md)                                                                                                |
| Multi-factor authentication (MFA / TOTP)      | [MFA.md](./MFA.md)                                                                                                                                       |
| Shift scheduling / platoon rotations          | [Module-Scheduling-Developer](../wiki/Module-Scheduling-Developer.md), [PLATOON_SETUP.md](./PLATOON_SETUP.md)                                            |
| Barcode label printing / network printers     | [LABEL_PRINTING_MODULE.md](./LABEL_PRINTING_MODULE.md)                                                                                                   |
| Printer faults / status read-back             | [LABEL_PRINTING_MODULE.md](./LABEL_PRINTING_MODULE.md#status-flag-tables)                                                                                |
| Shift roster / apparatus check sheet printing | [LABEL_PRINTING_MODULE.md](./LABEL_PRINTING_MODULE.md#what-prints)                                                                                       |
| Platoon scheduling — admin setup              | [PLATOON_SETUP.md](./PLATOON_SETUP.md)                                                                                                                   |
| Known limitations / open decisions            | [KNOWN_LIMITATIONS.md](./KNOWN_LIMITATIONS.md)                                                                                                           |
| Claude Code skills / agent tooling            | [CLAUDE_SKILLS_REVIEW.md](./CLAUDE_SKILLS_REVIEW.md)                                                                                                     |
| Alembic migration rules (full text)           | [rules/migrations.md](./rules/migrations.md)                                                                                                             |
| Backend endpoint / service rules (full text)  | [rules/tenancy.md](./rules/tenancy.md)                                                                                                                   |
| Org-scoping sweep (scoping / feasibility)     | [ORG_SCOPING_SWEEP.md](./ORG_SCOPING_SWEEP.md)                                                                                                           |

## Getting help

1. Look up the error code, or search [TROUBLESHOOTING.md](./TROUBLESHOOTING.md).
2. Collect the [diagnostic information](./TROUBLESHOOTING.md#diagnostic-information-to-gather)
   and check the logs: `docker compose ps`, then `docker compose logs --tail 100 backend`.
3. Still stuck? Open an issue at
   [github.com/thegspiro/the-logbook/issues](https://github.com/thegspiro/the-logbook/issues)
   with the error message, the steps to reproduce it and the relevant log lines.
   Remove member information and secrets first.
