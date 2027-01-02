# Database Schema Reference

Complete reference for every table, column, key and index defined by the SQLAlchemy models. **Generated — do not edit by hand.**

```bash
cd backend && python scripts/generate_schema_docs.py
```

**495 tables · 7510 columns · 1645 foreign keys**

---

## How the schema is materialized

A **fresh install** does not replay the migration chain. `main.py`'s `_fast_path_init()` calls `Base.metadata.create_all()` and then stamps Alembic at head, so **the models in `app/models/` are the schema** a new deployment receives. Alembic migrations exist to patch databases that already exist.

Two consequences worth internalising before changing anything:

1. **A model change alone changes the schema of every new install.** Widening or narrowing a column type in a model is a schema change even with no migration attached.
2. **A migration alone changes nothing for new installs.** Any migration must be paired with the equivalent model change, or fresh and upgraded databases diverge.

Some tables are *model-only*: they are created by `create_all()` and no migration ever creates them. A migration that alters one must guard with `sa.inspect(op.get_bind()).has_table(...)`, because on a fresh chain the table does not yet exist. See `20260802_0001_add_dues_payments_ledger.py` for the established pattern.

---

## Conventions

| Aspect | Convention |
|---|---|
| Primary key | `id VARCHAR(36)`, application-generated UUID (`default=generate_uuid`). No auto-increment integers. |
| Tenant scope | `organization_id VARCHAR(36)` → `organizations.id`, almost always `ON DELETE CASCADE`. Every by-id query must filter it (see CLAUDE.md pitfall #14). |
| Timestamps | `DateTime(timezone=True)`, stored **UTC**. `created_at` defaults to `now()`; `updated_at` uses `onupdate=now()`. Conversion to local time happens in the frontend only. |
| Actor columns | `created_by` / `updated_by` / `*_by` → `users.id`, nullable, usually `ON DELETE SET NULL` so records outlive the member. |
| Enums | Python `(str, Enum)` with **lowercase** values. Stored as MySQL `ENUM` or `VARCHAR` depending on the column. |
| `SET NULL` FKs | Must be `nullable=True` — MySQL error 1830 rejects `SET NULL` on a `NOT NULL` column. |
| Naming | `plural_snake_case` tables, `snake_case` columns. |

**Key flags used in the column tables below:**

`PK` primary key · `FK` foreign key · `UQ` unique constraint · `IDX` indexed · `UQ-IDX` unique index

---

## Table index

### Admin_Hub

<sub>`app/models/admin_hub.py`</sub>

| Table | Model | Columns | Purpose |
|---|---|---|---|
| [`admin_hub_metric_preferences`](#admin_hub_metric_preferences) | `AdminHubMetricPreference` | 9 | Which three metrics a module's admin page shows, per scope. |

### Administrative Hours

<sub>`app/models/admin_hours.py`</sub>

| Table | Model | Columns | Purpose |
|---|---|---|---|
| [`admin_hours_categories`](#admin_hours_categories) | `AdminHoursCategory` | 14 | Defines the types of administrative work members can log hours for. |
| [`admin_hours_entries`](#admin_hours_entries) | `AdminHoursEntry` | 21 | Records a single session of administrative work by a member. |
| [`event_hour_mappings`](#event_hour_mappings) | `EventHourMapping` | 10 | Maps event types/custom categories to admin hours categories. |

### Analytics

<sub>`app/models/analytics.py`</sub>

| Table | Model | Columns | Purpose |
|---|---|---|---|
| [`analytics_events`](#analytics_events) | `AnalyticsEvent` | 8 | Stores analytics events (QR scans, check-ins, etc.) |
| [`saved_reports`](#saved_reports) | `SavedReport` | 20 | Saved report configuration |

### Apparatus

<sub>`app/models/apparatus.py`</sub>

| Table | Model | Columns | Purpose |
|---|---|---|---|
| [`apparatus`](#apparatus) | `Apparatus` | 80 | Main Apparatus model for tracking department vehicles |
| [`apparatus_component_notes`](#apparatus_component_notes) | `ApparatusComponentNote` | 21 | Notes, observations, issues, and repair records tied to a specific |
| [`apparatus_components`](#apparatus_components) | `ApparatusComponent` | 23 | Segments an apparatus into logical components (engine, pump, aerial, etc.) |
| [`apparatus_documents`](#apparatus_documents) | `ApparatusDocument` | 15 | Documents associated with apparatus |
| [`apparatus_equipment`](#apparatus_equipment) | `ApparatusEquipment` | 17 | Equipment assigned to apparatus |
| [`apparatus_fuel_logs`](#apparatus_fuel_logs) | `ApparatusFuelLog` | 16 | Fuel purchase and usage log for apparatus |
| [`apparatus_location_history`](#apparatus_location_history) | `ApparatusLocationHistory` | 9 | History of station/location assignments for apparatus |
| [`apparatus_maintenance`](#apparatus_maintenance) | `ApparatusMaintenance` | 33 | Maintenance records for apparatus |
| [`apparatus_maintenance_types`](#apparatus_maintenance_types) | `ApparatusMaintenanceType` | 18 | Maintenance type definitions |
| [`apparatus_nfpa_compliance`](#apparatus_nfpa_compliance) | `ApparatusNFPACompliance` | 15 | NFPA compliance tracking for apparatus |
| [`apparatus_operators`](#apparatus_operators) | `ApparatusOperator` | 21 | Tracks which personnel are certified/qualified to operate apparatus |
| [`apparatus_photos`](#apparatus_photos) | `ApparatusPhoto` | 15 | Photos associated with apparatus |
| [`apparatus_service_providers`](#apparatus_service_providers) | `ApparatusServiceProvider` | 28 | Service providers (companies or individuals) who perform maintenance, |
| [`apparatus_status_history`](#apparatus_status_history) | `ApparatusStatusHistory` | 9 | History of status changes for apparatus |
| [`apparatus_statuses`](#apparatus_statuses) | `ApparatusStatus` | 17 | Apparatus Status model for tracking vehicle availability |
| [`apparatus_types`](#apparatus_types) | `ApparatusType` | 14 | Apparatus Type model for categorizing vehicles |
| [`check_item_deployed_lots`](#check_item_deployed_lots) | `CheckItemDeployedLot` | 13 | A lot physically on the apparatus for one checklist position. |
| [`check_item_truck_stock`](#check_item_truck_stock) | `CheckItemTruckStock` | 14 | What one truck carries at one position of a checklist trucks share. |
| [`check_template_compartments`](#check_template_compartments) | `CheckTemplateCompartment` | 13 | A named section/area within a checklist template. |
| [`check_template_items`](#check_template_items) | `CheckTemplateItem` | 28 | An individual item to check within a compartment. |
| [`driver_exceptions`](#driver_exceptions) | `DriverException` | 17 | A chief-approved, time-boxed exception to the EVOC driving requirement. |
| [`equipment_check_bulk_delete_requests`](#equipment_check_bulk_delete_requests) | `EquipmentCheckBulkDeleteRequest` | 7 | Durable result ledger for retry-safe atomic template-item deletion. |
| [`equipment_check_bulk_requests`](#equipment_check_bulk_requests) | `EquipmentCheckBulkRequest` | 7 | Durable idempotency ledger for atomic template-item batches. |
| [`equipment_check_template_revisions`](#equipment_check_template_revisions) | `EquipmentCheckTemplateRevision` | 6 | The questions of one published version of a checklist. |
| [`equipment_check_templates`](#equipment_check_templates) | `EquipmentCheckTemplate` | 16 | Master template for an equipment checklist. |
| [`evoc_levels`](#evoc_levels) | `EvocLevel` | 13 | Organization-configurable EVOC (Emergency Vehicle Operator Course) levels. |
| [`template_change_logs`](#template_change_logs) | `TemplateChangeLog` | 11 | Granular audit trail for equipment check template edits. |

### Apparatus_Event

<sub>`app/models/apparatus_event.py`</sub>

| Table | Model | Columns | Purpose |
|---|---|---|---|
| [`apparatus_event_crew_messages`](#apparatus_event_crew_messages) | `ApparatusEventCrewMessage` | 8 | One message a coordinator sent a night's crew. |
| [`apparatus_event_seat_calls`](#apparatus_event_seat_calls) | `ApparatusEventSeatCall` | 9 | One "email members about open seats" send for a run of nights. |
| [`apparatus_event_seat_requests`](#apparatus_event_seat_requests) | `ApparatusEventSeatRequest` | 11 | A member asking for a seat on a night that needs the coordinator's |
| [`apparatus_event_template_seats`](#apparatus_event_template_seats) | `ApparatusEventTemplateSeat` | 9 | A named job on a template's apparatus, ``count`` seats wide ("Elf", |
| [`apparatus_event_template_units`](#apparatus_event_template_units) | `ApparatusEventTemplateUnit` | 5 | One apparatus on a template, with its seats. |
| [`apparatus_event_templates`](#apparatus_event_templates) | `ApparatusEventTemplate` | 18 | A reusable plan for an apparatus event, scheduled onto any number of |
| [`event_apparatus_plans`](#event_apparatus_plans) | `EventApparatusPlan` | 11 | Marks an ``Event`` as an apparatus night and carries the rules copied |
| [`event_apparatus_seats`](#event_apparatus_seats) | `EventApparatusSeat` | 13 | One seat on one night's apparatus — open when ``user_id`` is NULL. |
| [`event_apparatus_units`](#event_apparatus_units) | `EventApparatusUnit` | 7 | One apparatus committed to one night. |

### Attendance Waiver Requests

<sub>`app/models/attendance_waiver.py`</sub>

| Table | Model | Columns | Purpose |
|---|---|---|---|
| [`attendance_waiver_attachments`](#attendance_waiver_attachments) | `AttendanceWaiverAttachment` | 10 | A file a member filed with their request, when the policy takes them. |
| [`attendance_waiver_closing_reminders`](#attendance_waiver_closing_reminders) | `AttendanceWaiverClosingReminder` | 7 | One warning that a pending request is about to close undecided |
| [`attendance_waiver_decline_reminders`](#attendance_waiver_decline_reminders) | `AttendanceWaiverDeclineReminder` | 8 | One reminder to ask to be excused, sent or being sent, to a member who |
| [`attendance_waiver_email_sends`](#attendance_waiver_email_sends) | `AttendanceWaiverEmailSend` | 8 | One email sent, or being sent, about one decision-log row. |
| [`attendance_waiver_request_actions`](#attendance_waiver_request_actions) | `AttendanceWaiverRequestAction` | 7 | The decision log: one row per thing that happened to a request. |
| [`attendance_waiver_requests`](#attendance_waiver_requests) | `AttendanceWaiverRequest` | 23 | One member's request to be excused from one session. |

### Audit & Compliance Logging

<sub>`app/models/audit.py`</sub>

| Table | Model | Columns | Purpose |
|---|---|---|---|
| [`audit_chain_head`](#audit_chain_head) | `AuditChainHead` | 5 | The sealed end of the audit hash chain: one row (id=1). |
| [`audit_log_checkpoints`](#audit_log_checkpoints) | `AuditLogCheckpoint` | 13 | Periodic integrity checkpoints for audit logs |
| [`audit_logs`](#audit_logs) | `AuditLog` | 20 | Tamper-proof audit log entries |
| [`audit_ship_state`](#audit_ship_state) | `AuditShipState` | 5 | High-water mark for off-host audit-log shipping. |

### Call_Tracking

<sub>`app/models/call_tracking.py`</sub>

| Table | Model | Columns | Purpose |
|---|---|---|---|
| [`org_call_responses`](#org_call_responses) | `OrgCallResponse` | 6 | One apparatus responding to one call. |
| [`org_calls`](#org_calls) | `OrgCall` | 8 | One call the department ran, counted once no matter how many units went. |

### Compliance Configuration

<sub>`app/models/compliance_config.py`</sub>

| Table | Model | Columns | Purpose |
|---|---|---|---|
| [`compliance_configs`](#compliance_configs) | `ComplianceConfig` | 18 | Organization-level compliance configuration. |
| [`compliance_profiles`](#compliance_profiles) | `ComplianceProfile` | 16 | Role/membership-type specific compliance profile. |
| [`compliance_reports`](#compliance_reports) | `ComplianceReport` | 15 | Stored compliance reports (auto-generated or manual). |
| [`event_count_reminder_sends`](#event_count_reminder_sends) | `EventCountReminderSend` | 8 | One quarterly reminder about one event count requirement to one member. |
| [`monthly_training_email_sends`](#monthly_training_email_sends) | `MonthlyTrainingEmailSend` | 9 | One monthly training email to one recipient for one period. |

### Consent

<sub>`app/models/consent.py`</sub>

| Table | Model | Columns | Purpose |
|---|---|---|---|
| [`user_consents`](#user_consents) | `UserConsent` | 7 |  |

### Crr

<sub>`app/models/crr.py`</sub>

| Table | Model | Columns | Purpose |
|---|---|---|---|
| [`crr_activities`](#crr_activities) | `CrrActivity` | 18 | One CRR activity a department carried out: a log entry, or an activity |
| [`crr_activity_counts`](#crr_activity_counts) | `CrrActivityCount` | 4 | How many of one measure an activity achieved ("3 alarms installed"). |
| [`crr_activity_measures`](#crr_activity_measures) | `CrrActivityMeasure` | 8 | A count an activity type records, such as "alarms installed". |
| [`crr_activity_members`](#crr_activity_members) | `CrrActivityMember` | 4 | A member who carried out an activity, and for how long. |
| [`crr_activity_tags`](#crr_activity_tags) | `CrrActivityTag` | 3 | A risk or population an activity was tagged with, copied from its type's |
| [`crr_activity_type_tags`](#crr_activity_type_tags) | `CrrActivityTypeTag` | 3 | A tag an activity type carries by default. |
| [`crr_activity_types`](#crr_activity_types) | `CrrActivityType` | 11 | A kind of CRR activity a department records. |
| [`crr_tags`](#crr_tags) | `CrrTag` | 9 | A risk or a priority population an activity can be tagged with. |

### Directory_Account

<sub>`app/models/directory_account.py`</sub>

| Table | Model | Columns | Purpose |
|---|---|---|---|
| [`directory_account_provisions`](#directory_account_provisions) | `DirectoryAccountProvision` | 26 | A member's directory account, as The Logbook created or found it |

### Documents

<sub>`app/models/document.py`</sub>

| Table | Model | Columns | Purpose |
|---|---|---|---|
| [`document_folders`](#document_folders) | `DocumentFolder` | 19 | Document Folder model |
| [`documents`](#documents) | `Document` | 20 | Document model |

### Elections

<sub>`app/models/election.py`</sub>

| Table | Model | Columns | Purpose |
|---|---|---|---|
| [`ballot_send_jobs`](#ballot_send_jobs) | `BallotSendJob` | 16 | One request to email ballots, run in the background. |
| [`candidates`](#candidates) | `Candidate` | 17 | Candidate model for election candidates |
| [`elections`](#elections) | `Election` | 59 | Election model for managing elections within an organization |
| [`manual_ballot_attestations`](#manual_ballot_attestations) | `ManualBallotAttestation` | 5 | One officer's confirmation that a paper-tally batch matches the |
| [`manual_ballot_batches`](#manual_ballot_batches) | `ManualBallotBatch` | 15 | One paper-tally entry — the set of manual votes sharing a batch id. |
| [`saved_ballot_templates`](#saved_ballot_templates) | `SavedBallotTemplate` | 11 | Organization-scoped, reusable snapshot of a structured ballot. |
| [`votes`](#votes) | `Vote` | 27 | Vote model for recording votes |
| [`voting_tokens`](#voting_tokens) | `VotingToken` | 17 | Voting token model for secure anonymous ballot access |

### Email Templates

<sub>`app/models/email_template.py`</sub>

| Table | Model | Columns | Purpose |
|---|---|---|---|
| [`email_attachments`](#email_attachments) | `EmailAttachment` | 8 | Stored attachment that can be included with email templates. |
| [`email_template_backups`](#email_template_backups) | `EmailTemplateBackup` | 15 | A template as it stood before a release reset it to the shipped default. |
| [`email_templates`](#email_templates) | `EmailTemplate` | 24 | Configurable email template stored in the database. |
| [`message_history`](#message_history) | `MessageHistory` | 15 | Log of every email sent by the application. |
| [`scheduled_emails`](#scheduled_emails) | `ScheduledEmail` | 15 | An email scheduled to be sent at a future date/time. |

### Equipment_Check_Occasion

<sub>`app/models/equipment_check_occasion.py`</sub>

| Table | Model | Columns | Purpose |
|---|---|---|---|
| [`equipment_check_occasions`](#equipment_check_occasions) | `EquipmentCheckOccasion` | 10 | A checklist a shift owed, with the revision that applied. |

### Error Logging

<sub>`app/models/error_log.py`</sub>

| Table | Model | Columns | Purpose |
|---|---|---|---|
| [`error_logs`](#error_logs) | `ErrorLog` | 10 | Stores application error logs for monitoring |

### Evaluation

<sub>`app/models/evaluation.py`</sub>

| Table | Model | Columns | Purpose |
|---|---|---|---|
| [`evaluation_amendments`](#evaluation_amendments) | `EvaluationAmendment` | 8 | A finalized evaluation reopened as a new revision, and why. |
| [`evaluation_deletion_records`](#evaluation_deletion_records) | `EvaluationDeletionRecord` | 14 | The permanent trace of a deleted evaluation. |
| [`evaluation_documents`](#evaluation_documents) | `EvaluationDocument` | 10 | The finalized PDF of one revision, frozen. |
| [`evaluation_parts`](#evaluation_parts) | `EvaluationPart` | 11 | A block of authored content: the evaluator's ratings and narrative, the |
| [`evaluation_periods`](#evaluation_periods) | `EvaluationPeriod` | 9 | A review period a manager opens, e.g. "2026 Annual Review". |
| [`evaluation_signatures`](#evaluation_signatures) | `EvaluationSignature` | 14 | A signature given on one step of one revision. |
| [`evaluation_steps`](#evaluation_steps) | `EvaluationStep` | 17 | The state of one workflow step on one revision of an evaluation. |
| [`evaluation_template_versions`](#evaluation_template_versions) | `EvaluationTemplateVersion` | 11 | One version of a template's content and workflow. |
| [`evaluation_templates`](#evaluation_templates) | `EvaluationTemplate` | 11 | A department's evaluation form for one kind of member. |
| [`evaluations`](#evaluations) | `Evaluation` | 20 | One member's evaluation for one period. |

### Event Requests

<sub>`app/models/event_request.py`</sub>

| Table | Model | Columns | Purpose |
|---|---|---|---|
| [`event_request_activity`](#event_request_activity) | `EventRequestActivity` | 9 | Audit trail for event request pipeline actions. |
| [`event_request_email_templates`](#event_request_email_templates) | `EventRequestEmailTemplate` | 12 | Reusable email templates for the event request pipeline. |
| [`event_request_feedback`](#event_request_feedback) | `EventRequestFeedback` | 10 | A requester's answers to the department's feedback form, one per request. |
| [`event_requests`](#event_requests) | `EventRequest` | 41 | Public outreach event request. |

### Events

<sub>`app/models/event.py`</sub>

| Table | Model | Columns | Purpose |
|---|---|---|---|
| [`event_attendance_petitions`](#event_attendance_petitions) | `EventAttendancePetition` | 14 | A member's request to be recorded as present at an event that is over. |
| [`event_audience_entries`](#event_audience_entries) | `EventAudienceEntry` | 8 | One position, added member or removed member on a restricted event. |
| [`event_external_attendees`](#event_external_attendees) | `EventExternalAttendee` | 18 | External (non-member) attendee at an event. |
| [`event_rsvps`](#event_rsvps) | `EventRSVP` | 25 | Event RSVP model for tracking attendance |
| [`event_templates`](#event_templates) | `EventTemplate` | 43 | Event Template model for reusable event configurations |
| [`events`](#events) | `Event` | 74 | Event model for managing department events |
| [`rsvp_history`](#rsvp_history) | `RSVPHistory` | 9 | RSVP History model for tracking RSVP status changes. |

### External_Shift_Hours

<sub>`app/models/external_shift_hours.py`</sub>

| Table | Model | Columns | Purpose |
|---|---|---|---|
| [`external_agencies`](#external_agencies) | `ExternalAgency` | 7 | A department members may staff apparatus for. |
| [`external_apparatus`](#external_apparatus) | `ExternalApparatus` | 8 | One unit belonging to an :class:`ExternalAgency`. |
| [`external_shift_hours`](#external_shift_hours) | `ExternalShiftHours` | 21 |  |

### Facilities

<sub>`app/models/facilities.py`</sub>

| Table | Model | Columns | Purpose |
|---|---|---|---|
| [`facilities`](#facilities) | `Facility` | 38 | Main facility model for tracking buildings, stations, and properties. |
| [`facility_access_keys`](#facility_access_keys) | `FacilityAccessKey` | 15 | Keys, fobs, codes, and access credentials for a facility |
| [`facility_capital_projects`](#facility_capital_projects) | `FacilityCapitalProject` | 23 | Capital improvement and renovation projects for a facility |
| [`facility_compliance_checklists`](#facility_compliance_checklists) | `FacilityComplianceChecklist` | 14 | Regulatory/compliance checklists for a facility |
| [`facility_compliance_items`](#facility_compliance_items) | `FacilityComplianceItem` | 13 | Individual items within a compliance checklist |
| [`facility_documents`](#facility_documents) | `FacilityDocument` | 13 | Documents associated with a facility (blueprints, permits, leases, etc.) |
| [`facility_emergency_contacts`](#facility_emergency_contacts) | `FacilityEmergencyContact` | 15 | Emergency/vendor contacts for a facility (alarm company, plumber, etc.) |
| [`facility_inspections`](#facility_inspections) | `FacilityInspection` | 24 | Inspection records for facilities — fire inspections, building code, |
| [`facility_insurance_policies`](#facility_insurance_policies) | `FacilityInsurancePolicy` | 20 | Insurance policies covering a facility |
| [`facility_maintenance`](#facility_maintenance) | `FacilityMaintenance` | 28 | Maintenance records for facilities. |
| [`facility_maintenance_types`](#facility_maintenance_types) | `FacilityMaintenanceType` | 11 | Types of maintenance work that can be performed on facilities. |
| [`facility_occupants`](#facility_occupants) | `FacilityOccupant` | 14 | Units, crews, or teams assigned to a facility |
| [`facility_photos`](#facility_photos) | `FacilityPhoto` | 11 | Photos associated with a facility |
| [`facility_rooms`](#facility_rooms) | `FacilityRoom` | 19 | Individual rooms and spaces within a facility |
| [`facility_shutoff_locations`](#facility_shutoff_locations) | `FacilityShutoffLocation` | 11 | Utility shutoff locations within a facility (water main, gas main, etc.) |
| [`facility_statuses`](#facility_statuses) | `FacilityStatus` | 10 | Facility statuses (e.g. Operational, Under Renovation). |
| [`facility_systems`](#facility_systems) | `FacilitySystem` | 29 | Segments a facility into logical building systems (HVAC, electrical, |
| [`facility_types`](#facility_types) | `FacilityType` | 9 | Facility types (e.g. Fire Station, Meeting Hall, Training Center). |
| [`facility_utility_accounts`](#facility_utility_accounts) | `FacilityUtilityAccount` | 16 | Utility accounts (electric, gas, water, etc.) for a facility |
| [`facility_utility_readings`](#facility_utility_readings) | `FacilityUtilityReading` | 12 | Monthly/periodic utility cost and usage readings |

### Finance

<sub>`app/models/finance.py`</sub>

| Table | Model | Columns | Purpose |
|---|---|---|---|
| [`advance_returns`](#advance_returns) | `AdvanceReturn` | 12 | Unspent cash a member handed back against a cash advance. |
| [`advance_statements`](#advance_statements) | `AdvanceStatement` | 8 | A quarterly statement emailed to a cash advance's holder. |
| [`approval_chain_steps`](#approval_chain_steps) | `ApprovalChainStep` | 13 | A single step in an approval chain |
| [`approval_chains`](#approval_chains) | `ApprovalChain` | 13 | Configurable approval chain template |
| [`approval_step_records`](#approval_step_records) | `ApprovalStepRecord` | 19 | Tracks actual approval step progression for a specific entity |
| [`budget_amendments`](#budget_amendments) | `BudgetAmendment` | 15 | Extra money leadership approved for a budget line, as recorded. |
| [`budget_categories`](#budget_categories) | `BudgetCategory` | 13 | Budget category (hierarchical) |
| [`budget_category_charge_positions`](#budget_category_charge_positions) | `BudgetCategoryChargePosition` | 5 | A position named as able to charge a restricted category's lines. |
| [`budget_requests`](#budget_requests) | `BudgetRequest` | 22 | A line owner's proposed amount for a budget line in a draft year. |
| [`budgets`](#budgets) | `Budget` | 13 | Budget line for a category within a fiscal year |
| [`check_requests`](#check_requests) | `CheckRequest` | 45 | Request to cut a check for payment |
| [`dues_payments`](#dues_payments) | `DuesPayment` | 20 | A single payment received against a member's dues (FIN-6). |
| [`dues_schedules`](#dues_schedules) | `DuesSchedule` | 18 | Schedule for dues collection |
| [`expense_line_items`](#expense_line_items) | `ExpenseLineItem` | 17 | Individual line item within an expense report |
| [`expense_reports`](#expense_reports) | `ExpenseReport` | 30 | Expense report submitted by a member for reimbursement |
| [`finance_export_entries`](#finance_export_entries) | `ExportEntry` | 6 | One payment, or the reversal of one, that a complete export carried. |
| [`finance_export_logs`](#finance_export_logs) | `ExportLog` | 14 | Log of an export attempt, including interrupted streams. |
| [`finance_export_mappings`](#finance_export_mappings) | `ExportMapping` | 9 | Mapping between internal budget categories and QuickBooks accounts |
| [`finance_qb_chart_accounts`](#finance_qb_chart_accounts) | `QuickBooksChartAccount` | 6 | One account of the department's QuickBooks chart of accounts, as the |
| [`fiscal_years`](#fiscal_years) | `FiscalYear` | 21 | Fiscal year definition for the organization |
| [`grant_cover_approvals`](#grant_cover_approvals) | `GrantCoverApproval` | 11 | The owner's decision on using a department line to cover a grant overrun. |
| [`member_dues`](#member_dues) | `MemberDues` | 21 | Individual member dues payment record |
| [`purchase_requests`](#purchase_requests) | `PurchaseRequest` | 39 | Purchase request submitted by a member |
| [`quickbooks_connections`](#quickbooks_connections) | `QuickBooksConnection` | 18 | A department's connection to its QuickBooks Online company. |
| [`quickbooks_postings`](#quickbooks_postings) | `QuickBooksPosting` | 18 | One payment's journey to QuickBooks Online as a Purchase. |

### Forms

<sub>`app/models/forms.py`</sub>

| Table | Model | Columns | Purpose |
|---|---|---|---|
| [`form_fields`](#form_fields) | `FormField` | 23 | Form Field model |
| [`form_integrations`](#form_integrations) | `FormIntegration` | 9 | Form Integration model |
| [`form_submissions`](#form_submissions) | `FormSubmission` | 17 | Form Submission model |
| [`forms`](#forms) | `Form` | 20 | Form model |

### Grants & Fundraising

<sub>`app/models/grant.py`</sub>

| Table | Model | Columns | Purpose |
|---|---|---|---|
| [`donations`](#donations) | `Donation` | 30 | Donation model mapping to the existing donations table. |
| [`donors`](#donors) | `Donor` | 27 | Donor model mapping to the existing donors table. |
| [`fundraising_campaigns`](#fundraising_campaigns) | `FundraisingCampaign` | 30 | Fundraising campaign model mapping to the existing fundraising_campaigns table. |
| [`fundraising_events`](#fundraising_events) | `FundraisingEvent` | 22 | Fundraising event model mapping to the existing fundraising_events table. |
| [`grant_applications`](#grant_applications) | `GrantApplication` | 33 | Individual grant application tracked through the pipeline. |
| [`grant_budget_items`](#grant_budget_items) | `GrantBudgetItem` | 17 | Budget line item for a grant application. |
| [`grant_compliance_tasks`](#grant_compliance_tasks) | `GrantComplianceTask` | 19 | Follow-up task, report, or compliance obligation for a grant. |
| [`grant_expenditures`](#grant_expenditures) | `GrantExpenditure` | 19 | Individual spending record against a grant budget. |
| [`grant_notes`](#grant_notes) | `GrantNote` | 7 | Activity log / note for a grant application. |
| [`grant_opportunities`](#grant_opportunities) | `GrantOpportunity` | 26 | Library of available grant programs. |
| [`pledges`](#pledges) | `Pledge` | 16 | Pledge model mapping to the existing pledges table. |

### Historical_Import

<sub>`app/models/historical_import.py`</sub>

| Table | Model | Columns | Purpose |
|---|---|---|---|
| [`historical_import_rows`](#historical_import_rows) | `HistoricalImportRow` | 4 | One data row of the file, exactly as read. |
| [`historical_imports`](#historical_imports) | `HistoricalImport` | 23 | One uploaded export and the decisions about how to read it. |
| [`historical_staffing_files`](#historical_staffing_files) | `HistoricalStaffingFile` | 11 | A staffing export attached to a historical import, while it is mapped. |
| [`historical_staffing_rows`](#historical_staffing_rows) | `HistoricalStaffingRow` | 4 | One data row of a staffing file, exactly as read. |
| [`imported_signup_reviews`](#imported_signup_reviews) | `ImportedSignupReview` | 29 | An imported sign-up that no recorded shift time backs. |
| [`imported_source_records`](#imported_source_records) | `ImportedSourceRecord` | 8 | A source row that an import has turned into a record. |

### History

<sub>`app/models/history.py`</sub>

| Table | Model | Columns | Purpose |
|---|---|---|---|
| [`historical_member_period_titles`](#historical_member_period_titles) | `HistoricalMemberPeriodTitle` | 11 | A title held during one service period. |
| [`historical_member_relations`](#historical_member_relations) | `HistoricalMemberRelation` | 8 | A family link between two people, stored once and read from both ends. |
| [`historical_member_service_periods`](#historical_member_service_periods) | `HistoricalMemberServicePeriod` | 12 | One stretch of service. A person who left and rejoined has several. |
| [`historical_members`](#historical_members) | `HistoricalMember` | 42 | A person who served the department, as the archive records them. |
| [`history_album_documents`](#history_album_documents) | `HistoryAlbumDocument` | 4 | One document's place in one album. ``position`` shares one sequence |
| [`history_album_items`](#history_album_items) | `HistoryAlbumItem` | 4 | One media item's place in one album. |
| [`history_albums`](#history_albums) | `HistoryAlbum` | 10 | A named group of media items, in an order the Historian sets. |
| [`history_apparatus`](#history_apparatus) | `HistoryApparatus` | 35 | A truck, wagon or engine in the department's history. |
| [`history_apparatus_designations`](#history_apparatus_designations) | `HistoryApparatusDesignation` | 12 | One period under one unit number: Engine 1 from 1924, Engine 3 from |
| [`history_apparatus_types`](#history_apparatus_types) | `HistoryApparatusType` | 9 | One entry in a department's managed list of apparatus types (engine, |
| [`history_article_apparatus`](#history_article_apparatus) | `HistoryArticleApparatus` | 4 | An apparatus an article is about or mentions. |
| [`history_article_blocks`](#history_article_blocks) | `HistoryArticleBlock` | 8 | One block of an article, in order: sanitized text (the minutes' HTML |
| [`history_article_documents`](#history_article_documents) | `HistoryArticleDocument` | 4 | A document an article draws on. |
| [`history_article_events`](#history_article_events) | `HistoryArticleEvent` | 4 | An event an article tells of. |
| [`history_article_members`](#history_article_members) | `HistoryArticleMember` | 4 | A past member an article is about or mentions. |
| [`history_article_stations`](#history_article_stations) | `HistoryArticleStation` | 4 | A station an article is about or mentions (phase 8). |
| [`history_articles`](#history_articles) | `HistoryArticle` | 21 | A written piece: a station's history, a past chief's profile, the story |
| [`history_clearance_decisions`](#history_clearance_decisions) | `HistoryClearanceDecision` | 9 | One step's decision on one request. |
| [`history_clearance_requests`](#history_clearance_requests) | `HistoryClearanceRequest` | 12 | One submission of one revision through the clearance list. |
| [`history_clearance_steps`](#history_clearance_steps) | `HistoryClearanceStep` | 7 | One step in a department's clearance list, in order. |
| [`history_document_apparatus_tags`](#history_document_apparatus_tags) | `HistoryDocumentApparatusTag` | 4 | An apparatus a document concerns. |
| [`history_document_files`](#history_document_files) | `HistoryDocumentFile` | 8 | A derived file of a document: the stripped copy readers open, or its |
| [`history_document_station_tags`](#history_document_station_tags) | `HistoryDocumentStationTag` | 4 | A station a document concerns (phase 8). |
| [`history_document_tags`](#history_document_tags) | `HistoryDocumentTag` | 4 | A person a document is about, by, to or names. |
| [`history_document_types`](#history_document_types) | `HistoryDocumentType` | 9 | One entry in a department's managed list of document types (letter, |
| [`history_documents`](#history_documents) | `HistoryDocument` | 36 | The archive's catalogue of one document, one-to-one with its row in the |
| [`history_event_apparatus`](#history_event_apparatus) | `HistoryEventApparatus` | 3 | An apparatus that took part in an event. |
| [`history_event_documents`](#history_event_documents) | `HistoryEventDocument` | 4 | A document about an event, in the event's order. |
| [`history_event_media`](#history_event_media) | `HistoryEventMedia` | 4 | A photo, recording or film of an event, in the event's order. |
| [`history_event_members`](#history_event_members) | `HistoryEventMember` | 5 | A past member's part in an event, with an optional role in their own |
| [`history_event_types`](#history_event_types) | `HistoryEventType` | 9 | One entry in a department's managed list of event types (fire or |
| [`history_events`](#history_events) | `HistoryEvent` | 26 | Something that happened: a fire, a station opening, a parade, a |
| [`history_import_rows`](#history_import_rows) | `HistoryImportRow` | 12 | One line of an uploaded file, with the Historian's decision about it. |
| [`history_import_title_mappings`](#history_import_title_mappings) | `HistoryImportTitleMapping` | 9 | A department's remembered answer for one title text an import met. |
| [`history_imports`](#history_imports) | `HistoryImport` | 14 | One uploaded roster file, from draft through commit. |
| [`history_media`](#history_media) | `HistoryMedia` | 31 | A photo, audio recording or video in the archive, with its catalogue. |
| [`history_media_apparatus_tags`](#history_media_apparatus_tags) | `HistoryMediaApparatusTag` | 4 | An apparatus shown or heard in a media item. No consent warning: a |
| [`history_media_files`](#history_media_files) | `HistoryMediaFile` | 8 | One stored file of a media item: its original, viewing copy or |
| [`history_media_station_tags`](#history_media_station_tags) | `HistoryMediaStationTag` | 4 | A station shown or heard in a media item (phase 8). |
| [`history_media_tags`](#history_media_tags) | `HistoryMediaTag` | 4 | A person shown or heard in a media item. |
| [`history_public_settings`](#history_public_settings) | `HistoryPublicSettings` | 19 | What the department's website may show of its history, one row per |
| [`history_record_redirects`](#history_record_redirects) | `HistoryRecordRedirect` | 7 | Where a merged-away record's address now leads. |
| [`history_revisions`](#history_revisions) | `HistoryRevision` | 10 | One entry in an archive record's change history. |
| [`history_sources`](#history_sources) | `HistorySource` | 9 | One entry in a department's managed list of sources and donors. |
| [`history_station_names`](#history_station_names) | `HistoryStationName` | 12 | One name or number a station went by for a while: "Station 3" until |
| [`history_stations`](#history_stations) | `HistoryStation` | 31 | A station in the department's history: a firehouse, past or present. |
| [`history_term_reviews`](#history_term_reviews) | `HistoryTermReview` | 11 | What has been said and settled about one position or rank term. |
| [`history_titles`](#history_titles) | `HistoryTitle` | 11 | One entry in a department's managed list of historical titles. |
| [`history_tracked_positions`](#history_tracked_positions) | `HistoryTrackedPosition` | 7 | Whether the Historian is told when one position changes hands. |

### IP Security

<sub>`app/models/ip_security.py`</sub>

| Table | Model | Columns | Purpose |
|---|---|---|---|
| [`blocked_access_attempts`](#blocked_access_attempts) | `BlockedAccessAttempt` | 11 | Blocked Access Attempt model for logging denied requests. |
| [`country_block_rules`](#country_block_rules) | `CountryBlockRule` | 12 | Country Block Rule model for managing blocked countries. |
| [`ip_exception_audit_log`](#ip_exception_audit_log) | `IPExceptionAuditLog` | 7 | Audit log for all IP exception actions. |
| [`ip_exceptions`](#ip_exceptions) | `IPException` | 30 | IP Exception model for user-specific allowlist/blocklist entries. |

### Integrations

<sub>`app/models/integration.py`</sub>

| Table | Model | Columns | Purpose |
|---|---|---|---|
| [`calendar_sync_mappings`](#calendar_sync_mappings) | `CalendarSyncMapping` | 14 | One department event as published to an external calendar. |
| [`integration_sync_logs`](#integration_sync_logs) | `IntegrationSyncLog` | 12 | One run of an integration: a sync, a connection check, a chat delivery. |
| [`integrations`](#integrations) | `Integration` | 18 | Stores integration configurations per organization |
| [`weather_alerts`](#weather_alerts) | `WeatherAlert` | 14 | An NWS alert the department's weather integration has seen. |

### Inventory

<sub>`app/models/inventory.py`</sub>

| Table | Model | Columns | Purpose |
|---|---|---|---|
| [`checkout_records`](#checkout_records) | `CheckOutRecord` | 17 | Check Out Record model |
| [`departure_clearance_items`](#departure_clearance_items) | `DepartureClearanceItem` | 18 | Departure Clearance Line Item |
| [`departure_clearances`](#departure_clearances) | `DepartureClearance` | 18 | Departure Clearance model |
| [`equipment_kit_items`](#equipment_kit_items) | `EquipmentKitItem` | 9 | One line item in a kit template — specifies what item/category |
| [`equipment_kits`](#equipment_kits) | `EquipmentKit` | 10 | Kit/bundle template for issuing multiple items as a set. |
| [`equipment_requests`](#equipment_requests) | `EquipmentRequest` | 22 | Equipment Request model |
| [`inventory_categories`](#inventory_categories) | `InventoryCategory` | 18 | Inventory Category model |
| [`inventory_impact_plans`](#inventory_impact_plans) | `InventoryImpactPlan` | 8 | A saved, named impact-planner scenario. |
| [`inventory_item_pins`](#inventory_item_pins) | `InventoryItemPin` | 7 | A member's own shortlist of items, hoisted to the top of the items list. |
| [`inventory_items`](#inventory_items) | `InventoryItem` | 56 | Inventory Item model |
| [`inventory_label_prints`](#inventory_label_prints) | `InventoryLabelPrint` | 6 | One confirmed label print for an item: who confirmed it, and when. |
| [`inventory_lot_recalls`](#inventory_lot_recalls) | `InventoryLotRecall` | 11 | A manufacturer's recall of one lot number of one supply. |
| [`inventory_lots`](#inventory_lots) | `InventoryLot` | 13 | A batch/lot of a consumable inventory item held as ready stock. |
| [`inventory_nfc_audit_digests`](#inventory_nfc_audit_digests) | `InventoryNfcAuditDigest` | 5 | One "shelf audits overdue" digest sent to an organization. |
| [`inventory_nfc_audit_items`](#inventory_nfc_audit_items) | `InventoryNfcAuditItem` | 10 | One item's line in a shelf audit. |
| [`inventory_nfc_audits`](#inventory_nfc_audits) | `InventoryNfcAudit` | 13 | One shelf audit: the items tapped on a storage area, compared with the |
| [`inventory_nfc_scans`](#inventory_nfc_scans) | `InventoryNfcScan` | 9 | One sighting of an item — the "last seen" trail. |
| [`inventory_nfc_tags`](#inventory_nfc_tags) | `InventoryNfcTag` | 14 | An NFC tag physically attached to an inventory item, a storage area, or |
| [`inventory_notification_queue`](#inventory_notification_queue) | `InventoryNotificationQueue` | 15 | Queues inventory change events for delayed, consolidated email |
| [`inventory_stock_requests`](#inventory_stock_requests) | `InventoryStockRequest` | 7 | The client's key for one stock change, so a resend applies it once. |
| [`inventory_vendor_contacts`](#inventory_vendor_contacts) | `InventoryVendorContact` | 12 | A named person at a vendor — sales rep, service desk, accounts receivable. |
| [`inventory_vendors`](#inventory_vendors) | `InventoryVendor` | 21 | Vendor model |
| [`inventory_write_offs`](#inventory_write_offs) | `WriteOffRequest` | 18 | Write-Off Request model |
| [`issuance_allowances`](#issuance_allowances) | `IssuanceAllowance` | 10 | Issuance Allowance model |
| [`item_assignments`](#item_assignments) | `ItemAssignment` | 16 | Item Assignment model |
| [`item_issuances`](#item_issuances) | `ItemIssuance` | 19 | Item Issuance model |
| [`item_variant_groups`](#item_variant_groups) | `ItemVariantGroup` | 12 | Groups pool items that are size/color/style variants of the same |
| [`maintenance_records`](#maintenance_records) | `MaintenanceRecord` | 24 | Maintenance Record model |
| [`member_size_preferences`](#member_size_preferences) | `MemberSizePreferences` | 16 | Stores a member's preferred sizes for different garment types. |
| [`nfpa_exposure_records`](#nfpa_exposure_records) | `NFPAExposureRecord` | 15 | Tracks hazardous exposure events for NFPA-tracked PPE items. |
| [`nfpa_inspection_details`](#nfpa_inspection_details) | `NFPAInspectionDetail` | 18 | NFPA-specific inspection fields extending a MaintenanceRecord. |
| [`nfpa_item_compliance`](#nfpa_item_compliance) | `NFPAItemCompliance` | 20 | NFPA 1851/1852 compliance record for PPE and SCBA items. |
| [`property_return_reminders`](#property_return_reminders) | `PropertyReturnReminder` | 10 | Tracks which property-return reminder notices have been sent to |
| [`reorder_receipts`](#reorder_receipts) | `ReorderReceipt` | 10 | Immutable receipt history; one client receipt key may affect stock once. |
| [`reorder_requests`](#reorder_requests) | `ReorderRequest` | 25 | Tracks reorder requests for inventory items that have dropped below |
| [`return_requests`](#return_requests) | `ReturnRequest` | 23 | Member-initiated return request. |
| [`storage_areas`](#storage_areas) | `StorageArea` | 15 | Storage Area model |

### Inventory_Stock_Movement

<sub>`app/models/inventory_stock_movement.py`</sub>

| Table | Model | Columns | Purpose |
|---|---|---|---|
| [`inventory_stock_movements`](#inventory_stock_movements) | `InventoryStockMovement` | 12 | One change to one on-hand count. |

### Knowledge_Test

<sub>`app/models/knowledge_test.py`</sub>

| Table | Model | Columns | Purpose |
|---|---|---|---|
| [`knowledge_question_banks`](#knowledge_question_banks) | `KnowledgeQuestionBank` | 8 | A standalone, reusable set of questions any test may draw from. |
| [`knowledge_test_attempt_requirements`](#knowledge_test_attempt_requirements) | `KnowledgeTestAttemptRequirement` | 5 | The requirements an attempt counts toward, frozen when it starts. |
| [`knowledge_test_attempts`](#knowledge_test_attempts) | `KnowledgeTestAttempt` | 27 | One member's sitting of a test. |
| [`knowledge_test_bank_links`](#knowledge_test_bank_links) | `KnowledgeTestBankLink` | 6 | A test drawing from a standalone bank. |
| [`knowledge_test_draw_rules`](#knowledge_test_draw_rules) | `KnowledgeTestDrawRule` | 9 | Draw ``count`` random units matching the filters onto every paper. |
| [`knowledge_test_evidence`](#knowledge_test_evidence) | `KnowledgeTestEvidence` | 10 | A file a member uploaded as the answer to a ``file_upload`` question. |
| [`knowledge_test_evidence_reservations`](#knowledge_test_evidence_reservations) | `KnowledgeTestEvidenceReservation` | 5 | Bytes an evidence upload holds against its attempt's and department's |
| [`knowledge_test_questions`](#knowledge_test_questions) | `KnowledgeTestQuestion` | 21 | One question, owned by a test or by a standalone bank. |
| [`knowledge_test_requirement_links`](#knowledge_test_requirement_links) | `KnowledgeTestRequirementLink` | 6 | A ``knowledge_test`` requirement a passed attempt at the test credits. |
| [`knowledge_test_retake_unlocks`](#knowledge_test_retake_unlocks) | `KnowledgeTestRetakeUnlock` | 8 | An officer's permission for one member to sit a test once more. |
| [`knowledge_test_scenarios`](#knowledge_test_scenarios) | `KnowledgeTestScenario` | 13 | A story or case that several questions build on, in sequence. |
| [`knowledge_tests`](#knowledge_tests) | `KnowledgeTest` | 19 | A test definition: its settings, sources, draw rules and retake rules. |
| [`knowledge_topic_categories`](#knowledge_topic_categories) | `KnowledgeTopicCategory` | 7 | A department's own topic label (HazMat, EMS, ...) for draw quotas. |

### Label_Printer

<sub>`app/models/label_printer.py`</sub>

| Table | Model | Columns | Purpose |
|---|---|---|---|
| [`label_printers`](#label_printers) | `LabelPrinter` | 17 | A ZPL-capable network label printer belonging to an organization. |

### Leave_Request

<sub>`app/models/leave_request.py`</sub>

| Table | Model | Columns | Purpose |
|---|---|---|---|
| [`leave_approver_covers`](#leave_approver_covers) | `LeaveApproverCover` | 8 | An approver away for a period, and the officer deciding in their place. |
| [`leave_notice_sends`](#leave_notice_sends) | `LeaveNoticeSend` | 5 | A scheduled leave email claimed before it is sent. |
| [`leave_request_messages`](#leave_request_messages) | `LeaveRequestMessage` | 8 | The conversation on a request: questions, answers and changed dates. |
| [`leave_request_votes`](#leave_request_votes) | `LeaveRequestVote` | 10 | One approver's vote on one request, one per approver's seat. |
| [`leave_requests`](#leave_requests) | `LeaveRequest` | 22 | One member's request for a leave of absence. |

### Legal

<sub>`app/models/legal.py`</sub>

| Table | Model | Columns | Purpose |
|---|---|---|---|
| [`legal_document_revisions`](#legal_document_revisions) | `LegalDocumentRevision` | 15 | A proposed or published version of one public legal document. |

### Locations

<sub>`app/models/location.py`</sub>

| Table | Model | Columns | Purpose |
|---|---|---|---|
| [`locations`](#locations) | `Location` | 23 | Location model for managing physical spaces |

### Mcp_Oauth

<sub>`app/models/mcp_oauth.py`</sub>

| Table | Model | Columns | Purpose |
|---|---|---|---|
| [`mcp_oauth_authorizations`](#mcp_oauth_authorizations) | `McpOAuthAuthorization` | 16 |  |
| [`mcp_oauth_clients`](#mcp_oauth_clients) | `McpOAuthClient` | 10 |  |
| [`mcp_oauth_grants`](#mcp_oauth_grants) | `McpOAuthGrant` | 16 |  |

### Mcp_Service_Key

<sub>`app/models/mcp_service_key.py`</sub>

| Table | Model | Columns | Purpose |
|---|---|---|---|
| [`mcp_service_keys`](#mcp_service_keys) | `McpServiceKey` | 11 |  |

### Medical Screening

<sub>`app/models/medical_screening.py`</sub>

| Table | Model | Columns | Purpose |
|---|---|---|---|
| [`medical_clearance_digest_sends`](#medical_clearance_digest_sends) | `MedicalClearanceDigestSend` | 5 | One daily clearance digest sent to one recipient (owner decision 2026-12-14). |
| [`screening_appointment_reminder_sends`](#screening_appointment_reminder_sends) | `ScreeningAppointmentReminderSend` | 5 | One day-before reminder sent for one record and appointment date. |
| [`screening_awaiting_reminder_sends`](#screening_awaiting_reminder_sends) | `ScreeningAwaitingReminderSend` | 7 | One reminder about an unfinished visit, sent to one person. |
| [`screening_charges`](#screening_charges) | `ScreeningCharge` | 13 | What one screening visit cost, recorded once the visit has taken place. |
| [`screening_info_pages`](#screening_info_pages) | `ScreeningInfoPage` | 20 | The department's physicals information page, one per organization. |
| [`screening_invoices`](#screening_invoices) | `ScreeningInvoice` | 16 | A clinic's bill for screening visits, and the visits it covers. |
| [`screening_records`](#screening_records) | `ScreeningRecord` | 24 | Individual screening instance for a user or prospective member. |
| [`screening_reminder_sends`](#screening_reminder_sends) | `ScreeningReminderSend` | 6 | One expiry reminder sent for one screening, at one tier (W71b-4). |
| [`screening_requirements`](#screening_requirements) | `ScreeningRequirement` | 21 | Organization-level definition of a required screening. |
| [`screening_schedule_notices`](#screening_schedule_notices) | `ScreeningScheduleNotice` | 6 | One "your screening is scheduled" email sent for one appointment. |

### Meeting Minutes

<sub>`app/models/minute.py`</sub>

| Table | Model | Columns | Purpose |
|---|---|---|---|
| [`meeting_minutes`](#meeting_minutes) | `MeetingMinutes` | 55 | Meeting Minutes model |
| [`meeting_motions`](#meeting_motions) | `Motion` | 21 | Motion model |
| [`minutes_action_items`](#minutes_action_items) | `ActionItem` | 18 | Action Item model |
| [`minutes_attachments`](#minutes_attachments) | `MinutesAttachment` | 14 | A file kept with a set of minutes: reports, handouts, the signed copy. |
| [`minutes_closed_sessions`](#minutes_closed_sessions) | `MinutesClosedSession` | 13 | A closed (executive) session held during a meeting. |
| [`minutes_election_results`](#minutes_election_results) | `MinutesElectionResult` | 14 | An election's certified result, frozen into a set of minutes. |
| [`minutes_public_copies`](#minutes_public_copies) | `MinutesPublicCopy` | 15 | The copy of a set of minutes posted on the department's public page. |
| [`minutes_revisions`](#minutes_revisions) | `MinutesRevision` | 13 | An approved version of a set of minutes, immutable once written. |
| [`minutes_signatures`](#minutes_signatures) | `MinutesSignature` | 10 | A signature on adopted minutes: who attested to which version, and when. |
| [`minutes_suggestions`](#minutes_suggestions) | `MinutesSuggestion` | 17 | A change a member proposes while the minutes are circulated for review. |
| [`minutes_templates`](#minutes_templates) | `MinutesTemplate` | 12 | Meeting Minutes Template |

### Meetings

<sub>`app/models/meeting.py`</sub>

| Table | Model | Columns | Purpose |
|---|---|---|---|
| [`meeting_action_items`](#meeting_action_items) | `MeetingActionItem` | 16 | Meeting Action Item model |
| [`meeting_attendees`](#meeting_attendees) | `MeetingAttendee` | 14 | Meeting Attendee model |
| [`meetings`](#meetings) | `Meeting` | 24 | Meeting model |

### Member Supervisors

<sub>`app/models/member_supervisor.py`</sub>

| Table | Model | Columns | Purpose |
|---|---|---|---|
| [`member_supervisor_assignments`](#member_supervisor_assignments) | `MemberSupervisorAssignment` | 9 | One stretch of time during which ``supervisor_id`` supervised ``member_id``. |

### Member_Position_Term

<sub>`app/models/member_position_term.py`</sub>

| Table | Model | Columns | Purpose |
|---|---|---|---|
| [`member_position_terms`](#member_position_terms) | `MemberPositionTerm` | 15 | One stretch of time during which ``user_id`` held ``position_id``. |

### Member_Rank_Term

<sub>`app/models/member_rank_term.py`</sub>

| Table | Model | Columns | Purpose |
|---|---|---|---|
| [`member_rank_terms`](#member_rank_terms) | `MemberRankTerm` | 8 | One stretch of time during which ``user_id`` held ``rank_code``. |

### Membership Pipeline

<sub>`app/models/membership_pipeline.py`</sub>

| Table | Model | Columns | Purpose |
|---|---|---|---|
| [`membership_pipeline_steps`](#membership_pipeline_steps) | `MembershipPipelineStep` | 17 | A single step within a membership pipeline. |
| [`membership_pipelines`](#membership_pipelines) | `MembershipPipeline` | 24 | Pipeline definition for prospective member onboarding. |
| [`prospect_activity_log`](#prospect_activity_log) | `ProspectActivityLog` | 6 | Audit trail for prospect-related actions. |
| [`prospect_assignments`](#prospect_assignments) | `ProspectAssignment` | 7 | A member assigned to one applicant, as case manager or interviewer. |
| [`prospect_documents`](#prospect_documents) | `ProspectDocument` | 11 | Document uploaded for a prospective member. |
| [`prospect_election_packages`](#prospect_election_packages) | `ProspectElectionPackage` | 11 | Election package for a prospective member. |
| [`prospect_event_links`](#prospect_event_links) | `ProspectEventLink` | 6 | Links a prospective member to an upcoming event. |
| [`prospect_form_requests`](#prospect_form_requests) | `ProspectFormRequest` | 21 | A follow-up form sent to one applicant from one Follow-up Form stage. |
| [`prospect_interviews`](#prospect_interviews) | `ProspectInterview` | 13 | Interview record for a prospective member. |
| [`prospect_references`](#prospect_references) | `ProspectReference` | 12 | One person asked about an applicant: who, when contacted, and the outcome. |
| [`prospect_step_progress`](#prospect_step_progress) | `ProspectStepProgress` | 11 | Tracks a prospect's progress on each pipeline step. |
| [`prospective_members`](#prospective_members) | `ProspectiveMember` | 40 | Prospective member record, kept separate from the users table. |

### Nfc_Tag

<sub>`app/models/nfc_tag.py`</sub>

| Table | Model | Columns | Purpose |
|---|---|---|---|
| [`nfc_card_taps`](#nfc_card_taps) | `NfcCardTap` | 13 | One tap of a card at a station or a room kiosk, whatever its outcome. |
| [`nfc_tags`](#nfc_tags) | `NfcTag` | 16 | An NFC credential (ID card) issued to a member. |

### Notifications

<sub>`app/models/notification.py`</sub>

| Table | Model | Columns | Purpose |
|---|---|---|---|
| [`department_message_deliveries`](#department_message_deliveries) | `DepartmentMessageDelivery` | 11 | Durable, per-recipient claim and result for an external delivery. |
| [`department_message_reads`](#department_message_reads) | `DepartmentMessageRead` | 5 | Tracks which users have read/acknowledged a department message. |
| [`department_message_recipients`](#department_message_recipients) | `DepartmentMessageRecipient` | 10 | Durable, queryable delivery and resolution state for one recipient. |
| [`department_messages`](#department_messages) | `DepartmentMessage` | 20 | Department Message model |
| [`notification_logs`](#notification_logs) | `NotificationLog` | 20 | Notification Log model |
| [`notification_rules`](#notification_rules) | `NotificationRule` | 12 | Notification Rule model |
| [`push_subscriptions`](#push_subscriptions) | `PushSubscription` | 10 | A single browser/device Web Push endpoint belonging to a user. |

### Onboarding

<sub>`app/models/onboarding.py`</sub>

| Table | Model | Columns | Purpose |
|---|---|---|---|
| [`encryption_key_custody`](#encryption_key_custody) | `EncryptionKeyCustody` | 5 | An administrator's confirmation that the installation's encryption key is |
| [`onboarding_sessions`](#onboarding_sessions) | `OnboardingSessionModel` | 8 | Server-side onboarding session storage |
| [`onboarding_status`](#onboarding_status) | `OnboardingStatus` | 21 | System-wide onboarding status |

### Operational Ranks

<sub>`app/models/operational_rank.py`</sub>

| Table | Model | Columns | Purpose |
|---|---|---|---|
| [`operational_ranks`](#operational_ranks) | `OperationalRank` | 10 | Configurable operational rank for a department. |

### Org_Chart

<sub>`app/models/org_chart.py`</sub>

| Table | Model | Columns | Purpose |
|---|---|---|---|
| [`org_chart_node_holders`](#org_chart_node_holders) | `OrgChartNodeHolder` | 6 | One person leadership listed in a seat by hand. |
| [`org_chart_nodes`](#org_chart_nodes) | `OrgChartNode` | 14 | One seat on the department's organizational chart. |

### Organization_Lock

<sub>`app/models/organization_lock.py`</sub>

| Table | Model | Columns | Purpose |
|---|---|---|---|
| [`organization_locks`](#organization_locks) | `OrganizationLock` | 3 | One row per (organization, scope), taken with an exclusive lock. |

### Organization_Officer

<sub>`app/models/organization_officer.py`</sub>

| Table | Model | Columns | Purpose |
|---|---|---|---|
| [`organization_officers`](#organization_officers) | `OrganizationOfficer` | 11 | One department office and the member who currently holds it. |

### Outreach_Goal

<sub>`app/models/outreach_goal.py`</sub>

| Table | Model | Columns | Purpose |
|---|---|---|---|
| [`outreach_goals`](#outreach_goals) | `OutreachGoal` | 9 |  |

### Outside_Database

<sub>`app/models/outside_database.py`</sub>

| Table | Model | Columns | Purpose |
|---|---|---|---|
| [`outside_conflicts`](#outside_conflicts) | `OutsideConflict` | 17 | A record of the other application that disagrees with The Logbook's. |
| [`outside_database_pulls`](#outside_database_pulls) | `OutsideDatabasePull` | 14 | How one kind of record is read from the other database. |
| [`outside_event_links`](#outside_event_links) | `OutsideEventLink` | 14 | Which of the department's events one of the other application's is. |
| [`outside_source_rows`](#outside_source_rows) | `OutsideSourceRow` | 7 | One row of the other database, as it was when it was pulled. |

### Passkey

<sub>`app/models/passkey.py`</sub>

| Table | Model | Columns | Purpose |
|---|---|---|---|
| [`user_passkeys`](#user_passkeys) | `UserPasskey` | 14 |  |
| [`webauthn_challenges`](#webauthn_challenges) | `WebAuthnChallenge` | 6 | A challenge handed to the browser, consumed by the response to it. |

### Pending_File_Deletion

<sub>`app/models/pending_file_deletion.py`</sub>

| Table | Model | Columns | Purpose |
|---|---|---|---|
| [`pending_file_deletions`](#pending_file_deletions) | `PendingFileDeletion` | 9 | One stored file a committed delete has yet to remove. |

### Public Portal

<sub>`app/models/public_portal.py`</sub>

| Table | Model | Columns | Purpose |
|---|---|---|---|
| [`public_portal_access_log`](#public_portal_access_log) | `PublicPortalAccessLog` | 14 | Audit log of all public portal API access. |
| [`public_portal_api_keys`](#public_portal_api_keys) | `PublicPortalAPIKey` | 12 | API keys for accessing the public portal. |
| [`public_portal_config`](#public_portal_config) | `PublicPortalConfig` | 9 | Configuration for the public portal module. |
| [`public_portal_data_whitelist`](#public_portal_data_whitelist) | `PublicPortalDataWhitelist` | 8 | Whitelist of data fields that can be exposed via the public portal. |

### Public_Site

<sub>`app/models/public_site.py`</sub>

| Table | Model | Columns | Purpose |
|---|---|---|---|
| [`public_site_photos`](#public_site_photos) | `PublicSitePhoto` | 15 | A photo a department put on its public website. |
| [`public_site_posts`](#public_site_posts) | `PublicSitePost` | 11 | A news post a department writes for its public website. |
| [`public_site_settings`](#public_site_settings) | `PublicSiteSettings` | 38 | What a department's public website shows, one row per department. |

### Qualification

<sub>`app/models/qualification.py`</sub>

| Table | Model | Columns | Purpose |
|---|---|---|---|
| [`member_qualifications`](#member_qualifications) | `MemberQualification` | 15 | One qualification held by one member. |
| [`organization_qualifications`](#organization_qualifications) | `OrganizationQualification` | 9 | A qualification a department defined for itself. |

### Reimbursement_Request

<sub>`app/models/reimbursement_request.py`</sub>

| Table | Model | Columns | Purpose |
|---|---|---|---|
| [`reimbursement_request_documents`](#reimbursement_request_documents) | `ReimbursementRequestDocument` | 7 | A file attached to a reimbursement request, under one of its type's |
| [`reimbursement_request_payouts`](#reimbursement_request_payouts) | `ReimbursementRequestPayout` | 10 | One stage of how an approved request is paid, set out from its type's |
| [`reimbursement_request_repayments`](#reimbursement_request_repayments) | `ReimbursementRequestRepayment` | 11 | Money a member who left early paid back, or the rest waived. |
| [`reimbursement_request_types`](#reimbursement_request_types) | `ReimbursementRequestType` | 19 | A kind of reimbursement a department pre-approves, and its rules. |
| [`reimbursement_requests`](#reimbursement_requests) | `ReimbursementRequest` | 48 | A member's request to be paid back for something they have yet to buy. |

### Scheduling_Module_Config

<sub>`app/models/scheduling_module_config.py`</sub>

| Table | Model | Columns | Purpose |
|---|---|---|---|
| [`scheduling_module_configs`](#scheduling_module_configs) | `SchedulingModuleConfig` | 16 | Per-organization scheduling module defaults (one row per org). |

### Security Alerts

<sub>`app/models/security_alert.py`</sub>

| Table | Model | Columns | Purpose |
|---|---|---|---|
| [`security_alerts`](#security_alerts) | `SecurityAlertRecord` | 17 | Persistent security alert records |

### Shift_Evaluation

<sub>`app/models/shift_evaluation.py`</sub>

| Table | Model | Columns | Purpose |
|---|---|---|---|
| [`shift_evaluation_links`](#shift_evaluation_links) | `ShiftEvaluationLink` | 19 | A no-login link an outside preceptor fills one evaluation out through. |
| [`shift_evaluation_templates`](#shift_evaluation_templates) | `ShiftEvaluationTemplate` | 21 | One evaluation form a department has defined. |
| [`shift_evaluation_versions`](#shift_evaluation_versions) | `ShiftEvaluationVersion` | 8 | What a submitted evaluation said before somebody saved over it. |
| [`shift_evaluations`](#shift_evaluations) | `ShiftEvaluation` | 29 | One member's evaluation for one shift, filled out on a template. |

### Shift_History_Import

<sub>`app/models/shift_history_import.py`</sub>

| Table | Model | Columns | Purpose |
|---|---|---|---|
| [`shift_history_import_mappings`](#shift_history_import_mappings) | `ShiftHistoryImportMapping` | 8 | A review decision the department has committed, remembered for later |
| [`shift_history_import_rows`](#shift_history_import_rows) | `ShiftHistoryImportRow` | 12 | One data row of the file, kept as read plus the reviewer's edits. |
| [`shift_history_imports`](#shift_history_imports) | `ShiftHistoryImport` | 20 | One uploaded file and the review state around it. |

### Shift_Swap_Notice

<sub>`app/models/shift_swap_notice.py`</sub>

| Table | Model | Columns | Purpose |
|---|---|---|---|
| [`open_swap_notices`](#open_swap_notices) | `OpenSwapNotice` | 7 | One member told about one open-swap seat; makes the fan-out run once. |

### Short_Link

<sub>`app/models/short_link.py`</sub>

| Table | Model | Columns | Purpose |
|---|---|---|---|
| [`short_link_clicks`](#short_link_clicks) | `ShortLinkClick` | 9 |  |
| [`short_links`](#short_links) | `ShortLink` | 12 |  |

### Skills Testing

<sub>`app/models/skills_testing.py`</sub>

| Table | Model | Columns | Purpose |
|---|---|---|---|
| [`skill_templates`](#skill_templates) | `SkillTemplate` | 22 | Skill Template model |
| [`skill_test_viewers`](#skill_test_viewers) | `SkillTestViewer` | 5 | A person granted sight of one specific test's result. |
| [`skill_tests`](#skill_tests) | `SkillTest` | 34 | Skill Test model |

### Staffing_Hold

<sub>`app/models/staffing_hold.py`</sub>

| Table | Model | Columns | Purpose |
|---|---|---|---|
| [`staffing_holds`](#staffing_holds) | `StaffingHold` | 20 | One reason a member is, was, or may be, not cleared to staff. |

### Station

<sub>`app/models/station.py`</sub>

| Table | Model | Columns | Purpose |
|---|---|---|---|
| [`station_codes`](#station_codes) | `StationCode` | 12 | A code on a station's screen, from being shown to being used once. |
| [`station_pins`](#station_pins) | `StationPin` | 6 | The PIN a member enters after their ID card. It works only at stations. |
| [`station_return_points`](#station_return_points) | `StationReturnPoint` | 5 | The page a member was on when a station signed them out for being idle. |
| [`stations`](#stations) | `Station` | 14 |  |

### Stored_File_Scan

<sub>`app/models/stored_file_scan.py`</sub>

| Table | Model | Columns | Purpose |
|---|---|---|---|
| [`stored_file_scans`](#stored_file_scans) | `StoredFileScan` | 11 | One stored object the rescan has reached, and what clamd said. |

### Storefront

<sub>`app/models/storefront.py`</sub>

| Table | Model | Columns | Purpose |
|---|---|---|---|
| [`store_order_events`](#store_order_events) | `StoreOrderEvent` | 11 | Timeline entry on an order — the member-visible "order updates" feed |
| [`store_order_items`](#store_order_items) | `StoreOrderItem` | 18 | A line item on an order. |
| [`store_order_windows`](#store_order_windows) | `StoreOrderWindow` | 28 | A time-boxed ordering period ("order window") |
| [`store_orders`](#store_orders) | `StoreOrder` | 35 | A member order placed against an order window |
| [`store_payment_events`](#store_payment_events) | `StorePaymentEvent` | 19 | A payment a provider says it received, and what we did about it. |
| [`store_product_images`](#store_product_images) | `StoreProductImage` | 9 | Uploaded product photo, stored out of line from the catalog row. |
| [`store_product_variants`](#store_product_variants) | `StoreProductVariant` | 11 | A size/color option on a product (e.g. "L / Navy") |
| [`store_products`](#store_products) | `StoreProduct` | 28 | A sellable item in the department catalog |
| [`store_settings`](#store_settings) | `StoreSettings` | 44 | Per-organization storefront configuration (one row per org). |
| [`store_window_products`](#store_window_products) | `StoreWindowProduct` | 9 | Which catalog products a window offers, with per-window overrides |

### Suggestion

<sub>`app/models/suggestion.py`</sub>

| Table | Model | Columns | Purpose |
|---|---|---|---|
| [`suggestion_attachments`](#suggestion_attachments) | `SuggestionAttachment` | 9 | A screenshot, re-encoded to WebP on upload. The display name is |
| [`suggestion_box_reviewers`](#suggestion_box_reviewers) | `SuggestionBoxReviewer` | 6 | One reviewer grant on a box: either a position or a single member. |
| [`suggestion_box_watchers`](#suggestion_box_watchers) | `SuggestionBoxWatcher` | 6 | Someone told that a box received a submission, without being able to |
| [`suggestion_boxes`](#suggestion_boxes) | `SuggestionBox` | 12 | A configurable intake box. |
| [`suggestion_forwards`](#suggestion_forwards) | `SuggestionForward` | 7 | One suggestion forwarded to a member or a position. |
| [`suggestion_messages`](#suggestion_messages) | `SuggestionMessage` | 8 | One entry in a follow-up thread. |
| [`suggestion_status_events`](#suggestion_status_events) | `SuggestionStatusEvent` | 7 | One step a reviewer took that the submitter can see: a disposition |
| [`suggestion_votes`](#suggestion_votes) | `SuggestionVote` | 5 | One member's support for a published suggestion. |
| [`suggestions`](#suggestions) | `Suggestion` | 20 |  |

### Testing_Checklist

<sub>`app/models/testing_checklist.py`</sub>

| Table | Model | Columns | Purpose |
|---|---|---|---|
| [`testing_checklist_entries`](#testing_checklist_entries) | `TestingChecklistEntry` | 14 | One tester's finding on one page, in one run. |
| [`testing_runs`](#testing_runs) | `TestingRun` | 9 | One named pass over the checklist. |

### Training

<sub>`app/models/training.py`</sub>

| Table | Model | Columns | Purpose |
|---|---|---|---|
| [`basic_apparatus`](#basic_apparatus) | `BasicApparatus` | 10 | Lightweight apparatus/vehicle definition for shift scheduling. |
| [`competency_matrices`](#competency_matrices) | `CompetencyMatrix` | 11 | Competency Matrix model |
| [`course_classes`](#course_classes) | `CourseClass` | 25 | Course Class model — one row of a multi-class course's syllabus. |
| [`course_cohort_classes`](#course_cohort_classes) | `CourseCohortClass` | 26 | Course Cohort Class model — a syllabus row materialized onto real dates. |
| [`course_cohort_members`](#course_cohort_members) | `CourseCohortMember` | 10 | Course Cohort Member model — the roster of one cohort. |
| [`course_cohort_missed_classes`](#course_cohort_missed_classes) | `CohortMissedClass` | 10 | An officer's decision for a class held before a member joined (W27-3). |
| [`course_cohorts`](#course_cohorts) | `CourseCohort` | 24 | Course Cohort model — one scheduled run of a multi-class course. |
| [`external_category_mappings`](#external_category_mappings) | `ExternalCategoryMapping` | 12 | External Category Mapping model |
| [`external_course_mappings`](#external_course_mappings) | `ExternalCourseMapping` | 11 | Maps a provider's course id to a course in the department's library. |
| [`external_training_imports`](#external_training_imports) | `ExternalTrainingImport` | 26 | External Training Import model |
| [`external_training_providers`](#external_training_providers) | `ExternalTrainingProvider` | 24 | External Training Provider model |
| [`external_training_sync_logs`](#external_training_sync_logs) | `ExternalTrainingSyncLog` | 18 | External Training Sync Log model |
| [`external_user_mappings`](#external_user_mappings) | `ExternalUserMapping` | 13 | External User Mapping model |
| [`instructor_qualifications`](#instructor_qualifications) | `InstructorQualification` | 19 | Instructor Qualification model |
| [`member_competencies`](#member_competencies) | `MemberCompetency` | 16 | Member Competency model |
| [`multi_agency_trainings`](#multi_agency_trainings) | `MultiAgencyTraining` | 19 | Multi-Agency Training model |
| [`program_enrollments`](#program_enrollments) | `ProgramEnrollment` | 23 | Program Enrollment model |
| [`program_milestone_achievements`](#program_milestone_achievements) | `ProgramMilestoneAchievement` | 5 | One enrollment's record of meeting one milestone. |
| [`program_milestone_items`](#program_milestone_items) | `ProgramMilestoneItem` | 8 | A course, skills test or knowledge test a milestone waits for. |
| [`program_milestones`](#program_milestones) | `ProgramMilestone` | 16 | Program Milestone model |
| [`program_phases`](#program_phases) | `ProgramPhase` | 10 | Program Phase model |
| [`program_requirements`](#program_requirements) | `ProgramRequirement` | 12 | Program Requirement model |
| [`recertification_pathways`](#recertification_pathways) | `RecertificationPathway` | 21 | Recertification Pathway model |
| [`renewal_tasks`](#renewal_tasks) | `RenewalTask` | 18 | Renewal Task model |
| [`requirement_progress`](#requirement_progress) | `RequirementProgress` | 18 | Requirement Progress model |
| [`requirement_progress_credits`](#requirement_progress_credits) | `RequirementProgressCredit` | 10 | Idempotency ledger for automated requirement-progress credit. |
| [`rolling_requirement_last_met`](#rolling_requirement_last_met) | `RollingRequirementLastMet` | 6 | The last day the daily compliance-notice task found a member meeting a |
| [`self_report_configs`](#self_report_configs) | `SelfReportConfig` | 15 | Self-Report Configuration model |
| [`shift_assignments`](#shift_assignments) | `ShiftAssignment` | 15 | Assigns a specific member to a specific shift with a designated position. |
| [`shift_attendance`](#shift_attendance) | `ShiftAttendance` | 8 | Shift Attendance model (Framework) |
| [`shift_calls`](#shift_calls) | `ShiftCall` | 13 | Shift Call model (Framework) |
| [`shift_completion_reports`](#shift_completion_reports) | `ShiftCompletionReport` | 28 | Shift Completion Report model |
| [`shift_equipment_check_items`](#shift_equipment_check_items) | `ShiftEquipmentCheckItem` | 25 | Individual item result within a completed equipment check. |
| [`shift_equipment_check_seals`](#shift_equipment_check_seals) | `ShiftEquipmentCheckSeal` | 9 | The tamper seal a crew read on one sealed container during a check. |
| [`shift_equipment_checks`](#shift_equipment_checks) | `ShiftEquipmentCheck` | 19 | A completed equipment checklist submission for a shift. |
| [`shift_pattern_occurrences`](#shift_pattern_occurrences) | `ShiftPatternOccurrence` | 7 | One row per occurrence a pattern has generated: the durable key that stops |
| [`shift_patterns`](#shift_patterns) | `ShiftPattern` | 17 | Recurring shift pattern for automatic schedule generation. |
| [`shift_pre_work_sessions`](#shift_pre_work_sessions) | `ShiftPreWorkSession` | 15 | Time a member spent preparing for a shift before its check-in opened. |
| [`shift_swap_requests`](#shift_swap_requests) | `ShiftSwapRequest` | 14 | Request to swap shifts between two members. |
| [`shift_template_equipment_checks`](#shift_template_equipment_checks) | `ShiftTemplateEquipmentCheck` | 7 | One equipment checklist a shift template puts on the shifts it creates. |
| [`shift_templates`](#shift_templates) | `ShiftTemplate` | 19 | Reusable shift template for quick shift creation. |
| [`shift_time_off`](#shift_time_off) | `ShiftTimeOff` | 12 | Member request for time off / unavailability. |
| [`shift_waitlist_entries`](#shift_waitlist_entries) | `ShiftWaitlistEntry` | 6 | A member waiting for a role on a full volunteer signup sheet. |
| [`shifts`](#shifts) | `Shift` | 36 | Shift model (Framework) |
| [`skill_checkoffs`](#skill_checkoffs) | `SkillCheckoff` | 14 | Skill Checkoff model |
| [`skill_evaluations`](#skill_evaluations) | `SkillEvaluation` | 13 | Skill Evaluation model |
| [`standing_shift_claims`](#standing_shift_claims) | `StandingShiftClaim` | 14 | A member's recurring claim on a shift — "every Tuesday night". |
| [`training_approvals`](#training_approvals) | `TrainingApproval` | 15 | Training Approval model |
| [`training_categories`](#training_categories) | `TrainingCategory` | 14 | Training Category model |
| [`training_courses`](#training_courses) | `TrainingCourse` | 20 | Training Course model |
| [`training_credit_duplicate_flags`](#training_credit_duplicate_flags) | `TrainingCreditDuplicateFlag` | 10 | A finalize's credit that may repeat a record the member already had. |
| [`training_effectiveness_evaluations`](#training_effectiveness_evaluations) | `TrainingEffectivenessEvaluation` | 20 | Training Effectiveness Evaluation model |
| [`training_module_configs`](#training_module_configs) | `TrainingModuleConfig` | 50 | Training Module Configuration model |
| [`training_programs`](#training_programs) | `TrainingProgram` | 24 | Training Program model |
| [`training_records`](#training_records) | `TrainingRecord` | 51 | Training Record model |
| [`training_requirement_overrides`](#training_requirement_overrides) | `TrainingRequirementOverride` | 11 | A Chief's ruling that a member meets a requirement over a period. |
| [`training_requirements`](#training_requirements) | `TrainingRequirement` | 54 | Training Requirement model |
| [`training_session_requirements`](#training_session_requirements) | `TrainingSessionRequirement` | 5 | A session that counts toward a SESSION_ATTENDANCE requirement. |
| [`training_sessions`](#training_sessions) | `TrainingSession` | 30 | Training Session model |
| [`training_submissions`](#training_submissions) | `TrainingSubmission` | 29 | Training Submission model |
| [`training_unmet_since`](#training_unmet_since) | `TrainingUnmetSince` | 7 | The first month-end a member was seen unmet on a requirement for which |
| [`training_waivers`](#training_waivers) | `TrainingWaiver` | 13 | Training Waiver / Leave of Absence |
| [`xapi_statements`](#xapi_statements) | `XAPIStatement` | 27 | xAPI (Experience API / Tin Can) Statement model |

### Training_Course_Link

<sub>`app/models/training_course_link.py`</sub>

| Table | Model | Columns | Purpose |
|---|---|---|---|
| [`training_course_link_records`](#training_course_link_records) | `TrainingCourseLinkRecord` | 5 | A record a link changed, and the category and type it had before. |
| [`training_course_links`](#training_course_links) | `TrainingCourseLink` | 11 | One name's records linked to one library course. |

### Users, Organizations & Access Control

<sub>`app/models/user.py`</sub>

| Table | Model | Columns | Purpose |
|---|---|---|---|
| [`member_leaves_of_absence`](#member_leaves_of_absence) | `MemberLeaveOfAbsence` | 14 | Records periods where a member is on leave from the department. |
| [`member_service_periods`](#member_service_periods) | `MemberServicePeriod` | 11 | One continuous stint of membership, for calculating length of service. |
| [`membership_tier_deferrals`](#membership_tier_deferrals) | `MembershipTierDeferral` | 7 | A member an officer said "Not now" to for one membership tier. |
| [`organizations`](#organizations) | `Organization` | 39 | Organization/Department model |
| [`password_history`](#password_history) | `PasswordHistory` | 4 | Password history for HIPAA compliance (§164.312(d)) |
| [`positions`](#positions) | `Position` | 12 | Corporate Position model for permission-based access control. |
| [`prospects`](#prospects) | `Prospect` | 17 | Prospective member – someone who has expressed interest in joining |
| [`sessions`](#sessions) | `Session` | 14 | User session model for tracking active sessions |
| [`user_positions`](#user_positions) | _(association table)_ | 4 |  |
| [`users`](#users) | `User` | 78 | User model with comprehensive authentication and profile support. |

### Youth_Firesetter

<sub>`app/models/youth_firesetter.py`</sub>

| Table | Model | Columns | Purpose |
|---|---|---|---|
| [`youth_firesetter_cases`](#youth_firesetter_cases) | `YouthFiresetterCase` | 18 | One child referred for juvenile firesetter intervention. |
| [`youth_firesetter_sessions`](#youth_firesetter_sessions) | `YouthFiresetterSession` | 7 | One education or intervention session held for a case. |

### Zeffy

<sub>`app/models/zeffy.py`</sub>

| Table | Model | Columns | Purpose |
|---|---|---|---|
| [`zeffy_campaign_links`](#zeffy_campaign_links) | `ZeffyCampaignLink` | 15 | Routes one Zeffy campaign's payments to one Logbook record. |
| [`zeffy_payments`](#zeffy_payments) | `ZeffyPayment` | 36 | A payment Zeffy reported, and what the Logbook applied for it. |

---

## Tables

## Admin_Hub

### `admin_hub_metric_preferences`

**AdminHubMetricPreference** · `app/models/admin_hub.py`

> Which three metrics a module's admin page shows, per scope.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `module_key` | VARCHAR(50) | no |  |  |  |
| `user_id` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE CASCADE |
| `scope_key` | VARCHAR(36) | no |  | `__department__` |  |
| `metric_keys` | JSON | no |  |  |  |
| `applies_to_everyone` | BOOL | no |  | `1` |  |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `idx_admin_hub_metric_pref_org_module` (`organization_id`, `module_key`)

**Constraints**

- UNIQUE `uq_admin_hub_metric_pref_scope` (`organization_id`, `module_key`, `scope_key`)

## Administrative Hours

### `admin_hours_categories`

**AdminHoursCategory** · `app/models/admin_hours.py`

> Admin Hours Category Defines the types of administrative work members can log hours for. Each category can generate a QR code for easy clock-in/clock-out.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `name` | VARCHAR(200) | no |  |  |  |
| `description` | TEXT | yes |  |  |  |
| `color` | VARCHAR(7) | yes |  |  |  |
| `require_approval` | BOOL | no |  | `1` |  |
| `auto_approve_under_hours` | FLOAT | yes |  |  |  |
| `max_hours_per_session` | FLOAT | yes |  | `12.0` |  |
| `is_active` | BOOL | no |  | `1` |  |
| `sort_order` | INTEGER | no |  | `0` |  |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE RESTRICT |
| `updated_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE RESTRICT |
| `created_at` | DATETIME | no |  | `now()` |  |
| `updated_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_admin_hours_categories_active` (`organization_id`, `is_active`)

### `admin_hours_entries`

**AdminHoursEntry** · `app/models/admin_hours.py`

> Admin Hours Entry Records a single session of administrative work by a member. Can be created via QR code scan (clock-in/clock-out) or manual entry.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `user_id` | VARCHAR(36) | no | FK, IDX |  | → `users.id` ON DELETE CASCADE |
| `category_id` | VARCHAR(36) | no | FK, IDX |  | → `admin_hours_categories.id` ON DELETE CASCADE |
| `clock_in_at` | DATETIME | no |  |  |  |
| `clock_out_at` | DATETIME | yes |  |  |  |
| `duration_minutes` | INTEGER | yes |  |  |  |
| `description` | TEXT | yes |  |  |  |
| `system_note` | TEXT | yes |  |  |  |
| `times_changed_by_member` | BOOL | no |  | `0` |  |
| `times_assumed` | BOOL | no |  | `0` |  |
| `entry_method` | ENUM(`qr_scan`, `nfc_station`, `manual`, `event_attendance`, `import`, `crr_activity`) | no |  | `'manual'` |  |
| `source_event_id` | VARCHAR(36) | yes | FK |  | → `events.id` ON DELETE SET NULL |
| `source_rsvp_id` | VARCHAR(36) | yes | FK, IDX |  | → `event_rsvps.id` ON DELETE SET NULL |
| `source_crr_activity_id` | VARCHAR(36) | yes | FK, IDX |  | → `crr_activities.id` ON DELETE SET NULL |
| `status` | ENUM(`active`, `pending`, `approved`, `rejected`, `withdrawn`) | no |  | `active` |  |
| `approved_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE RESTRICT |
| `approved_at` | DATETIME | yes |  |  |  |
| `rejection_reason` | TEXT | yes |  |  |  |
| `created_at` | DATETIME | no |  | `now()` |  |
| `updated_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_admin_hours_entries_category_id` (`category_id`)
- `ix_admin_hours_entries_source_crr` (`source_crr_activity_id`)
- `ix_admin_hours_entries_source_rsvp` (`source_rsvp_id`, `category_id`)
- `ix_admin_hours_entries_status` (`organization_id`, `status`)
- `ix_admin_hours_entries_user_active` (`user_id`, `status`)

### `event_hour_mappings`

**EventHourMapping** · `app/models/admin_hours.py`

> Maps event types/custom categories to admin hours categories. Allows organizations to configure how event attendance hours are automatically credited to admin hours categories, with optional percentage splits (e.g., 70% Training, 30% Professional Development).

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK |  | → `organizations.id` ON DELETE CASCADE |
| `event_type` | VARCHAR(50) | yes |  |  |  |
| `custom_category` | VARCHAR(100) | yes |  |  |  |
| `admin_hours_category_id` | VARCHAR(36) | no | FK |  | → `admin_hours_categories.id` ON DELETE CASCADE |
| `percentage` | INTEGER | no |  | `100` |  |
| `is_active` | BOOL | no |  | `1` |  |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE RESTRICT |
| `created_at` | DATETIME | no |  | `now()` |  |
| `updated_at` | DATETIME | no |  | `now()` |  |

**Constraints**

- CHECK `ck_event_hour_mappings_ck_event_hour_mappings_one_source`: `(event_type IS NOT NULL AND custom_category IS NULL) OR (event_type IS NULL AND custom_category IS NOT NULL)`
- CHECK `ck_event_hour_mappings_ck_event_hour_mappings_percentage_range`: `percentage >= 1 AND percentage <= 100`
- UNIQUE `uq_event_hour_mappings_source_target` (`organization_id`, `event_type`, `custom_category`, `admin_hours_category_id`)

## Analytics

### `analytics_events`

**AnalyticsEvent** · `app/models/analytics.py`

> Stores analytics events (QR scans, check-ins, etc.)

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | IDX |  |  |
| `event_type` | VARCHAR(50) | no |  |  |  |
| `event_id` | VARCHAR(36) | yes |  |  |  |
| `user_id` | VARCHAR(36) | yes |  |  |  |
| `device_type` | VARCHAR(20) | yes |  |  |  |
| `metadata` | JSON | yes |  | `dict()` |  |
| `created_at` | DATETIME | yes | IDX | `now()` |  |

**Indexes**

- `ix_analytics_created` (`created_at`)
- `ix_analytics_org_event` (`organization_id`, `event_id`)

### `saved_reports`

**SavedReport** · `app/models/analytics.py`

> Saved report configuration Allows users to save report configurations and optionally schedule them for periodic generation with email delivery.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `name` | VARCHAR(255) | no |  |  |  |
| `description` | TEXT | yes |  |  |  |
| `report_type` | VARCHAR(50) | no |  |  |  |
| `filters` | JSON | yes |  | `dict()` |  |
| `is_scheduled` | BOOL | no | IDX | `False` |  |
| `schedule_frequency` | VARCHAR(20) | yes |  |  |  |
| `schedule_day` | INTEGER | yes |  |  |  |
| `next_run_date` | DATE | yes |  |  |  |
| `last_run_at` | DATETIME | yes |  |  |  |
| `email_recipients` | TEXT | yes |  | `list()` |  |
| `retry_recipients` | TEXT | yes |  |  |  |
| `retry_run_date` | DATE | yes |  |  |  |
| `retry_count` | INTEGER | no |  | `0` |  |
| `next_retry_at` | DATETIME | yes |  |  |  |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `is_active` | BOOL | no |  | `True` |  |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `ix_saved_reports_org` (`organization_id`)
- `ix_saved_reports_scheduled` (`is_scheduled`, `next_run_date`)

## Apparatus

### `apparatus`

**Apparatus** · `app/models/apparatus.py`

> Main Apparatus model for tracking department vehicles Comprehensive vehicle tracking including identification, specifications, purchase information, maintenance scheduling, and operational status.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, UQ-IDX |  | → `organizations.id` ON DELETE CASCADE |
| `unit_number` | VARCHAR(50) | no |  |  |  |
| `name` | VARCHAR(200) | yes |  |  |  |
| `vin` | VARCHAR(17) | yes |  |  |  |
| `license_plate` | VARCHAR(20) | yes |  |  |  |
| `license_state` | VARCHAR(50) | yes |  |  |  |
| `radio_id` | VARCHAR(50) | yes |  |  |  |
| `asset_tag` | VARCHAR(50) | yes |  |  |  |
| `apparatus_type_id` | VARCHAR(36) | no | FK, IDX |  | → `apparatus_types.id` ON DELETE RESTRICT |
| `status_id` | VARCHAR(36) | no | FK, IDX |  | → `apparatus_statuses.id` ON DELETE RESTRICT |
| `status_reason` | TEXT | yes |  |  |  |
| `status_changed_at` | DATETIME | yes |  |  |  |
| `status_changed_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `unavailable_notice_sent_at` | DATETIME | yes |  |  |  |
| `year` | INTEGER | yes |  |  |  |
| `make` | VARCHAR(100) | yes |  |  |  |
| `model` | VARCHAR(100) | yes |  |  |  |
| `body_manufacturer` | VARCHAR(100) | yes |  |  |  |
| `color` | VARCHAR(50) | yes |  |  |  |
| `fuel_type` | ENUM(`gasoline`, `diesel`, `electric`, `hybrid`, `propane`, `cng`, `other`) | yes |  |  |  |
| `fuel_capacity_gallons` | NUMERIC(10, 2) | yes |  |  |  |
| `seating_capacity` | INTEGER | yes |  |  |  |
| `gvwr` | INTEGER | yes |  |  |  |
| `min_staffing` | INTEGER | no |  | `1` |  |
| `crew_positions` | JSON | yes |  |  |  |
| `required_evoc_level_id` | VARCHAR(36) | yes | FK |  | → `evoc_levels.id` ON DELETE SET NULL |
| `pump_capacity_gpm` | INTEGER | yes |  |  |  |
| `tank_capacity_gallons` | INTEGER | yes |  |  |  |
| `foam_capacity_gallons` | INTEGER | yes |  |  |  |
| `ladder_length_feet` | INTEGER | yes |  |  |  |
| `primary_station_id` | VARCHAR(36) | yes | FK, IDX |  | → `locations.id` ON DELETE RESTRICT |
| `current_location_id` | VARCHAR(36) | yes | FK |  | → `locations.id` ON DELETE RESTRICT |
| `current_mileage` | INTEGER | yes |  |  |  |
| `current_hours` | NUMERIC(10, 2) | yes |  |  |  |
| `mileage_updated_at` | DATETIME | yes |  |  |  |
| `hours_updated_at` | DATETIME | yes |  |  |  |
| `purchase_date` | DATE | yes |  |  |  |
| `purchase_price` | NUMERIC(12, 2) | yes |  |  |  |
| `purchase_vendor` | VARCHAR(200) | yes |  |  |  |
| `purchase_order_number` | VARCHAR(100) | yes |  |  |  |
| `in_service_date` | DATE | yes |  |  |  |
| `is_financed` | BOOL | yes |  | `False` |  |
| `financing_company` | VARCHAR(200) | yes |  |  |  |
| `financing_end_date` | DATE | yes |  |  |  |
| `monthly_payment` | NUMERIC(10, 2) | yes |  |  |  |
| `original_value` | NUMERIC(12, 2) | yes |  |  |  |
| `current_value` | NUMERIC(12, 2) | yes |  |  |  |
| `value_updated_at` | DATETIME | yes |  |  |  |
| `depreciation_method` | VARCHAR(50) | yes |  |  |  |
| `depreciation_years` | INTEGER | yes |  |  |  |
| `salvage_value` | NUMERIC(12, 2) | yes |  |  |  |
| `warranty_expiration` | DATE | yes |  |  |  |
| `extended_warranty_expiration` | DATE | yes |  |  |  |
| `warranty_provider` | VARCHAR(200) | yes |  |  |  |
| `warranty_notes` | TEXT | yes |  |  |  |
| `insurance_policy_number` | VARCHAR(100) | yes |  |  |  |
| `insurance_provider` | VARCHAR(200) | yes |  |  |  |
| `insurance_expiration` | DATE | yes |  |  |  |
| `registration_expiration` | DATE | yes |  |  |  |
| `inspection_expiration` | DATE | yes |  |  |  |
| `is_archived` | BOOL | no | IDX | `0` |  |
| `archived_at` | DATETIME | yes |  |  |  |
| `archived_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `sold_date` | DATE | yes |  |  |  |
| `sold_price` | NUMERIC(12, 2) | yes |  |  |  |
| `sold_to` | VARCHAR(200) | yes |  |  |  |
| `sold_to_contact` | VARCHAR(200) | yes |  |  |  |
| `disposal_date` | DATE | yes |  |  |  |
| `disposal_method` | VARCHAR(100) | yes |  |  |  |
| `disposal_reason` | TEXT | yes |  |  |  |
| `disposal_notes` | TEXT | yes |  |  |  |
| `nfpa_tracking_enabled` | BOOL | no |  | `0` |  |
| `has_deficiency` | BOOL | no |  | `0` |  |
| `deficiency_since` | DATETIME | yes |  |  |  |
| `description` | TEXT | yes |  |  |  |
| `notes` | TEXT | yes |  |  |  |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `idx_apparatus_is_archived` (`is_archived`)
- `idx_apparatus_org_station` (`organization_id`, `primary_station_id`)
- `idx_apparatus_org_status` (`organization_id`, `status_id`)
- `idx_apparatus_org_type` (`organization_id`, `apparatus_type_id`)
- UNIQUE `idx_apparatus_org_unit` (`organization_id`, `unit_number`)
- UNIQUE `idx_apparatus_vin` (`organization_id`, `vin`)
- `ix_apparatus_apparatus_type_id` (`apparatus_type_id`)
- `ix_apparatus_primary_station_id` (`primary_station_id`)
- `ix_apparatus_status_id` (`status_id`)

### `apparatus_component_notes`

**ApparatusComponentNote** · `app/models/apparatus.py`

> Notes, observations, issues, and repair records tied to a specific apparatus component. Provides the apparatus coordinator with a detailed service history per component area.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `apparatus_id` | VARCHAR(36) | no | FK, IDX |  | → `apparatus.id` ON DELETE CASCADE |
| `component_id` | VARCHAR(36) | no | FK, IDX |  | → `apparatus_components.id` ON DELETE CASCADE |
| `title` | VARCHAR(300) | no |  |  |  |
| `description` | TEXT | no |  |  |  |
| `note_type` | ENUM(`observation`, `repair`, `issue`, `inspection`, `update`) | no | IDX | `observation` |  |
| `severity` | ENUM(`info`, `low`, `medium`, `high`, `critical`) | no | IDX | `info` |  |
| `status` | ENUM(`open`, `in_progress`, `resolved`, `deferred`) | no | IDX | `open` |  |
| `service_provider_id` | VARCHAR(36) | yes | FK, IDX |  | → `apparatus_service_providers.id` ON DELETE SET NULL |
| `estimated_cost` | NUMERIC(10, 2) | yes |  |  |  |
| `actual_cost` | NUMERIC(10, 2) | yes |  |  |  |
| `reported_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `resolved_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `resolved_at` | DATETIME | yes |  |  |  |
| `resolution_notes` | TEXT | yes |  |  |  |
| `attachments` | JSON | yes |  |  |  |
| `tags` | JSON | yes |  |  |  |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `idx_component_notes_apparatus` (`apparatus_id`)
- `idx_component_notes_component` (`component_id`)
- `idx_component_notes_provider` (`service_provider_id`)
- `idx_component_notes_severity` (`severity`)
- `idx_component_notes_status` (`status`)
- `idx_component_notes_type` (`note_type`)
- `ix_apparatus_component_notes_organization_id` (`organization_id`)

### `apparatus_components`

**ApparatusComponent** · `app/models/apparatus.py`

> Segments an apparatus into logical components (engine, pump, aerial, etc.) for targeted maintenance tracking and service notes. Each apparatus can have system-default components plus custom ones.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `apparatus_id` | VARCHAR(36) | no | FK, IDX |  | → `apparatus.id` ON DELETE CASCADE |
| `name` | VARCHAR(200) | no |  |  |  |
| `component_type` | ENUM(`engine`, `pump`, `aerial`, `chassis`, `drivetrain`, `brakes`, `electrical`, `hydraulic`, `body`, `cab`, `tank`, `foam_system`, `cooling`, `exhaust`, `lighting`, `communications`, `safety_equipment`, `hvac`, `tires_wheels`, `other`) | no |  | `other` |  |
| `description` | TEXT | yes |  |  |  |
| `manufacturer` | VARCHAR(200) | yes |  |  |  |
| `model_number` | VARCHAR(100) | yes |  |  |  |
| `serial_number` | VARCHAR(100) | yes |  |  |  |
| `install_date` | DATE | yes |  |  |  |
| `warranty_expiration` | DATE | yes |  |  |  |
| `expected_life_years` | INTEGER | yes |  |  |  |
| `condition` | ENUM(`excellent`, `good`, `fair`, `poor`, `critical`) | no | IDX | `good` |  |
| `last_serviced_date` | DATE | yes |  |  |  |
| `last_inspected_date` | DATE | yes |  |  |  |
| `notes` | TEXT | yes |  |  |  |
| `sort_order` | INTEGER | yes |  | `0` |  |
| `is_active` | BOOL | no |  | `1` |  |
| `archived_at` | DATETIME | yes |  |  |  |
| `archived_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `idx_apparatus_components_condition` (`condition`)
- `idx_apparatus_components_type` (`apparatus_id`, `component_type`)
- `ix_apparatus_components_organization_id` (`organization_id`)

### `apparatus_documents`

**ApparatusDocument** · `app/models/apparatus.py`

> Documents associated with apparatus Stores titles, registrations, manuals, inspection reports, and other documentation.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `apparatus_id` | VARCHAR(36) | no | FK, IDX |  | → `apparatus.id` ON DELETE CASCADE |
| `document_id` | VARCHAR(36) | yes | FK, IDX |  | → `documents.id` ON DELETE CASCADE |
| `file_path` | TEXT | no |  |  |  |
| `file_name` | VARCHAR(255) | no |  |  |  |
| `file_size` | INTEGER | yes |  |  |  |
| `mime_type` | VARCHAR(100) | yes |  |  |  |
| `title` | VARCHAR(200) | no |  |  |  |
| `description` | TEXT | yes |  |  |  |
| `document_type` | VARCHAR(50) | no |  |  |  |
| `expiration_date` | DATE | yes | IDX |  |  |
| `document_date` | DATE | yes |  |  |  |
| `uploaded_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `uploaded_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `idx_apparatus_documents_expiration` (`expiration_date`)
- `idx_apparatus_documents_type` (`apparatus_id`, `document_type`)
- `ix_apparatus_documents_document_id` (`document_id`)
- `ix_apparatus_documents_organization_id` (`organization_id`)

### `apparatus_equipment`

**ApparatusEquipment** · `app/models/apparatus.py`

> Equipment assigned to apparatus Links to inventory items and tracks what equipment is mounted or carried on each apparatus.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `apparatus_id` | VARCHAR(36) | no | FK, IDX |  | → `apparatus.id` ON DELETE CASCADE |
| `inventory_item_id` | VARCHAR(36) | yes | IDX |  |  |
| `name` | VARCHAR(200) | no |  |  |  |
| `description` | TEXT | yes |  |  |  |
| `quantity` | INTEGER | no |  | `1` |  |
| `location_on_apparatus` | VARCHAR(200) | yes |  |  |  |
| `is_mounted` | BOOL | no |  | `0` |  |
| `is_required` | BOOL | no |  | `0` |  |
| `serial_number` | VARCHAR(100) | yes |  |  |  |
| `asset_tag` | VARCHAR(50) | yes |  |  |  |
| `is_present` | BOOL | no |  | `1` |  |
| `notes` | TEXT | yes |  |  |  |
| `assigned_at` | DATETIME | yes |  | `now()` |  |
| `assigned_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `updated_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `idx_apparatus_equipment_apparatus` (`apparatus_id`)
- `idx_apparatus_equipment_inventory` (`inventory_item_id`)
- `ix_apparatus_equipment_organization_id` (`organization_id`)

### `apparatus_fuel_logs`

**ApparatusFuelLog** · `app/models/apparatus.py`

> Fuel purchase and usage log for apparatus

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `apparatus_id` | VARCHAR(36) | no | FK, IDX |  | → `apparatus.id` ON DELETE CASCADE |
| `fuel_date` | DATETIME | no | IDX |  |  |
| `fuel_type` | ENUM(`gasoline`, `diesel`, `electric`, `hybrid`, `propane`, `cng`, `other`) | no |  |  |  |
| `gallons` | NUMERIC(10, 3) | no |  |  |  |
| `price_per_gallon` | NUMERIC(6, 3) | yes |  |  |  |
| `total_cost` | NUMERIC(10, 2) | yes |  |  |  |
| `mileage_at_fill` | INTEGER | yes |  |  |  |
| `hours_at_fill` | NUMERIC(10, 2) | yes |  |  |  |
| `is_full_tank` | BOOL | no |  | `1` |  |
| `station_name` | VARCHAR(200) | yes |  |  |  |
| `station_address` | TEXT | yes |  |  |  |
| `notes` | TEXT | yes |  |  |  |
| `recorded_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `created_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `idx_apparatus_fuel_apparatus` (`apparatus_id`)
- `idx_apparatus_fuel_date` (`fuel_date`)
- `ix_apparatus_fuel_logs_organization_id` (`organization_id`)

### `apparatus_location_history`

**ApparatusLocationHistory** · `app/models/apparatus.py`

> History of station/location assignments for apparatus

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `apparatus_id` | VARCHAR(36) | no | FK, IDX |  | → `apparatus.id` ON DELETE CASCADE |
| `location_id` | VARCHAR(36) | no | FK, IDX |  | → `locations.id` ON DELETE RESTRICT |
| `assigned_date` | DATETIME | no | IDX |  |  |
| `unassigned_date` | DATETIME | yes |  |  |  |
| `assignment_reason` | TEXT | yes |  |  |  |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `created_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `idx_apparatus_loc_hist_apparatus` (`apparatus_id`)
- `idx_apparatus_loc_hist_dates` (`assigned_date`, `unassigned_date`)
- `idx_apparatus_loc_hist_location` (`location_id`)
- `ix_apparatus_location_history_organization_id` (`organization_id`)

### `apparatus_maintenance`

**ApparatusMaintenance** · `app/models/apparatus.py`

> Maintenance records for apparatus Tracks scheduled and unscheduled maintenance, repairs, inspections, and certifications.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `apparatus_id` | VARCHAR(36) | no | FK, IDX |  | → `apparatus.id` ON DELETE CASCADE |
| `maintenance_type_id` | VARCHAR(36) | no | FK, IDX |  | → `apparatus_maintenance_types.id` ON DELETE RESTRICT |
| `component_id` | VARCHAR(36) | yes | FK, IDX |  | → `apparatus_components.id` ON DELETE SET NULL |
| `service_provider_id` | VARCHAR(36) | yes | FK, IDX |  | → `apparatus_service_providers.id` ON DELETE SET NULL |
| `equipment_check_id` | VARCHAR(36) | yes | FK, IDX |  | → `shift_equipment_checks.id` ON DELETE SET NULL |
| `scheduled_date` | DATE | yes |  |  |  |
| `due_date` | DATE | yes | IDX |  |  |
| `completed_date` | DATE | yes |  |  |  |
| `completed_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `performed_by` | VARCHAR(200) | yes |  |  |  |
| `is_completed` | BOOL | no | IDX | `0` |  |
| `is_overdue` | BOOL | no | IDX | `0` |  |
| `description` | TEXT | yes |  |  |  |
| `work_performed` | TEXT | yes |  |  |  |
| `findings` | TEXT | yes |  |  |  |
| `mileage_at_service` | INTEGER | yes |  |  |  |
| `hours_at_service` | NUMERIC(10, 2) | yes |  |  |  |
| `cost` | NUMERIC(10, 2) | yes |  |  |  |
| `vendor` | VARCHAR(200) | yes |  |  |  |
| `invoice_number` | VARCHAR(100) | yes |  |  |  |
| `next_due_date` | DATE | yes |  |  |  |
| `next_due_mileage` | INTEGER | yes |  |  |  |
| `next_due_hours` | NUMERIC(10, 2) | yes |  |  |  |
| `notes` | TEXT | yes |  |  |  |
| `attachments` | JSON | yes |  |  |  |
| `is_historic` | BOOL | no | IDX | `0` |  |
| `occurred_date` | DATE | yes | IDX |  |  |
| `historic_source` | VARCHAR(200) | yes |  |  |  |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `idx_apparatus_maint_apparatus` (`apparatus_id`)
- `idx_apparatus_maint_completed` (`is_completed`)
- `idx_apparatus_maint_component` (`component_id`)
- `idx_apparatus_maint_due_date` (`due_date`)
- `idx_apparatus_maint_equipment_check` (`equipment_check_id`)
- `idx_apparatus_maint_historic` (`is_historic`)
- `idx_apparatus_maint_occurred` (`occurred_date`)
- `idx_apparatus_maint_overdue` (`is_overdue`)
- `idx_apparatus_maint_provider` (`service_provider_id`)
- `idx_apparatus_maint_type` (`maintenance_type_id`)
- `ix_apparatus_maintenance_organization_id` (`organization_id`)

### `apparatus_maintenance_types`

**ApparatusMaintenanceType** · `app/models/apparatus.py`

> Maintenance type definitions Supports both system-defined maintenance types (oil change, pump test) and custom organization-defined types (custom fluid checks, etc.)

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | yes | FK, UQ-IDX |  | → `organizations.id` ON DELETE CASCADE |
| `name` | VARCHAR(100) | no |  |  |  |
| `code` | VARCHAR(50) | no |  |  |  |
| `description` | TEXT | yes |  |  |  |
| `category` | ENUM(`preventive`, `repair`, `inspection`, `certification`, `fluid`, `cleaning`, `other`) | no | IDX | `preventive` |  |
| `is_system` | BOOL | no | IDX | `0` |  |
| `default_interval_value` | INTEGER | yes |  |  |  |
| `default_interval_unit` | ENUM(`days`, `weeks`, `months`, `years`, `miles`, `kilometers`, `hours`) | yes |  |  |  |
| `default_interval_miles` | INTEGER | yes |  |  |  |
| `default_interval_hours` | INTEGER | yes |  |  |  |
| `is_nfpa_required` | BOOL | no |  | `0` |  |
| `nfpa_reference` | VARCHAR(100) | yes |  |  |  |
| `applies_to_types` | JSON | yes |  |  |  |
| `sort_order` | INTEGER | yes |  | `0` |  |
| `is_active` | BOOL | no |  | `1` |  |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `idx_apparatus_maint_types_category` (`category`)
- `idx_apparatus_maint_types_is_system` (`is_system`)
- UNIQUE `idx_apparatus_maint_types_org_code` (`organization_id`, `code`)

### `apparatus_nfpa_compliance`

**ApparatusNFPACompliance** · `app/models/apparatus.py`

> NFPA compliance tracking for apparatus Only used when nfpa_tracking_enabled is True for the apparatus.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `apparatus_id` | VARCHAR(36) | no | FK, IDX |  | → `apparatus.id` ON DELETE CASCADE |
| `standard_code` | VARCHAR(50) | no | IDX |  |  |
| `section_reference` | VARCHAR(100) | no |  |  |  |
| `requirement_description` | TEXT | no |  |  |  |
| `is_compliant` | BOOL | no |  | `0` |  |
| `compliance_status` | VARCHAR(50) | yes | IDX | `'pending'` |  |
| `last_checked_date` | DATE | yes |  |  |  |
| `last_checked_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `next_due_date` | DATE | yes | IDX |  |  |
| `notes` | TEXT | yes |  |  |  |
| `exemption_reason` | TEXT | yes |  |  |  |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `idx_apparatus_nfpa_apparatus` (`apparatus_id`)
- `idx_apparatus_nfpa_due` (`next_due_date`)
- `idx_apparatus_nfpa_standard` (`standard_code`)
- `idx_apparatus_nfpa_status` (`compliance_status`)
- `ix_apparatus_nfpa_compliance_organization_id` (`organization_id`)

### `apparatus_operators`

**ApparatusOperator** · `app/models/apparatus.py`

> Tracks which personnel are certified/qualified to operate apparatus Includes custom restrictions (parade only, daylight only, etc.)

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `apparatus_id` | VARCHAR(36) | no | FK, UQ-IDX |  | → `apparatus.id` ON DELETE CASCADE |
| `user_id` | VARCHAR(36) | no | FK, IDX |  | → `users.id` ON DELETE CASCADE |
| `evoc_level_id` | VARCHAR(36) | yes | FK, IDX |  | → `evoc_levels.id` ON DELETE SET NULL |
| `completion_credit_id` | VARCHAR(36) | yes | FK, IDX |  | → `requirement_progress_credits.id` ON DELETE CASCADE |
| `is_certified` | BOOL | no |  | `1` |  |
| `certification_date` | DATE | yes |  |  |  |
| `certification_expiration` | DATE | yes |  |  |  |
| `certified_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `license_type_required` | VARCHAR(50) | yes |  |  |  |
| `license_verified` | BOOL | no |  | `0` |  |
| `license_verified_date` | DATE | yes |  |  |  |
| `has_restrictions` | BOOL | no |  | `0` |  |
| `restrictions` | JSON | yes |  |  |  |
| `restriction_notes` | TEXT | yes |  |  |  |
| `is_active` | BOOL | no | IDX | `1` |  |
| `notes` | TEXT | yes |  |  |  |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `idx_apparatus_operators_active` (`is_active`)
- UNIQUE `idx_apparatus_operators_apparatus_user` (`apparatus_id`, `user_id`)
- `idx_apparatus_operators_completion_credit` (`completion_credit_id`)
- `idx_apparatus_operators_evoc` (`evoc_level_id`)
- `idx_apparatus_operators_user` (`user_id`)
- `ix_apparatus_operators_organization_id` (`organization_id`)

### `apparatus_photos`

**ApparatusPhoto** · `app/models/apparatus.py`

> Photos associated with apparatus Supports multiple photos per apparatus with metadata for tracking deterioration, damage documentation, etc.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `apparatus_id` | VARCHAR(36) | no | FK, IDX |  | → `apparatus.id` ON DELETE CASCADE |
| `document_id` | VARCHAR(36) | yes | FK, IDX |  | → `documents.id` ON DELETE CASCADE |
| `file_path` | TEXT | no |  |  |  |
| `file_name` | VARCHAR(255) | no |  |  |  |
| `file_size` | INTEGER | yes |  |  |  |
| `mime_type` | VARCHAR(100) | yes |  |  |  |
| `title` | VARCHAR(200) | yes |  |  |  |
| `description` | TEXT | yes |  |  |  |
| `taken_at` | DATETIME | yes |  |  |  |
| `photo_type` | VARCHAR(50) | yes |  |  |  |
| `is_primary` | BOOL | no |  | `0` |  |
| `uploaded_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `uploaded_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `idx_apparatus_photos_is_primary` (`apparatus_id`, `is_primary`)
- `ix_apparatus_photos_document_id` (`document_id`)
- `ix_apparatus_photos_organization_id` (`organization_id`)

### `apparatus_service_providers`

**ApparatusServiceProvider** · `app/models/apparatus.py`

> Service providers (companies or individuals) who perform maintenance, repairs, and inspections on apparatus.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `name` | VARCHAR(200) | no |  |  |  |
| `company_name` | VARCHAR(200) | yes |  |  |  |
| `contact_name` | VARCHAR(200) | yes |  |  |  |
| `phone` | VARCHAR(50) | yes |  |  |  |
| `email` | VARCHAR(200) | yes |  |  |  |
| `address` | TEXT | yes |  |  |  |
| `city` | VARCHAR(100) | yes |  |  |  |
| `state` | VARCHAR(50) | yes |  |  |  |
| `zip_code` | VARCHAR(20) | yes |  |  |  |
| `website` | VARCHAR(300) | yes |  |  |  |
| `specialties` | JSON | yes |  |  |  |
| `certifications` | JSON | yes |  |  |  |
| `is_emergency_service` | BOOL | no |  | `0` |  |
| `license_number` | VARCHAR(100) | yes |  |  |  |
| `insurance_info` | TEXT | yes |  |  |  |
| `tax_id` | VARCHAR(50) | yes |  |  |  |
| `is_preferred` | BOOL | no |  | `0` |  |
| `rating` | INTEGER | yes |  |  |  |
| `notes` | TEXT | yes |  |  |  |
| `contract_info` | TEXT | yes |  |  |  |
| `is_active` | BOOL | no |  | `1` |  |
| `archived_at` | DATETIME | yes |  |  |  |
| `archived_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `idx_service_providers_active` (`organization_id`, `is_active`)
- `idx_service_providers_org_name` (`organization_id`, `name`)
- `idx_service_providers_preferred` (`organization_id`, `is_preferred`)

**Constraints**

- CHECK `ck_apparatus_service_providers_ck_service_provider_rating`: `rating IS NULL OR (rating >= 1 AND rating <= 5)`

### `apparatus_status_history`

**ApparatusStatusHistory** · `app/models/apparatus.py`

> History of status changes for apparatus

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `apparatus_id` | VARCHAR(36) | no | FK, IDX |  | → `apparatus.id` ON DELETE CASCADE |
| `status_id` | VARCHAR(36) | no | FK, IDX |  | → `apparatus_statuses.id` ON DELETE RESTRICT |
| `changed_at` | DATETIME | no | IDX | `now()` |  |
| `reason` | TEXT | yes |  |  |  |
| `mileage_at_change` | INTEGER | yes |  |  |  |
| `hours_at_change` | NUMERIC(10, 2) | yes |  |  |  |
| `changed_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |

**Indexes**

- `idx_apparatus_status_hist_apparatus` (`apparatus_id`)
- `idx_apparatus_status_hist_changed` (`changed_at`)
- `idx_apparatus_status_hist_status` (`status_id`)
- `ix_apparatus_status_history_organization_id` (`organization_id`)

### `apparatus_statuses`

**ApparatusStatus** · `app/models/apparatus.py`

> Apparatus Status model for tracking vehicle availability Supports both system-defined statuses and custom organization-defined statuses for specific operational needs.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | yes | FK, UQ-IDX |  | → `organizations.id` ON DELETE CASCADE |
| `name` | VARCHAR(100) | no |  |  |  |
| `code` | VARCHAR(50) | no |  |  |  |
| `description` | TEXT | yes |  |  |  |
| `is_system` | BOOL | no | IDX | `0` |  |
| `default_status` | ENUM(`in_service`, `out_of_service`, `in_maintenance`, `reserve`, `on_order`, `sold`, `disposed`) | yes |  |  |  |
| `is_available` | BOOL | no | IDX | `1` |  |
| `is_operational` | BOOL | no |  | `1` |  |
| `requires_reason` | BOOL | no |  | `0` |  |
| `is_archived_status` | BOOL | no |  | `0` |  |
| `color` | VARCHAR(20) | yes |  |  |  |
| `icon` | VARCHAR(50) | yes |  |  |  |
| `sort_order` | INTEGER | yes |  | `0` |  |
| `is_active` | BOOL | no |  | `1` |  |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `idx_apparatus_statuses_is_available` (`is_available`)
- `idx_apparatus_statuses_is_system` (`is_system`)
- UNIQUE `idx_apparatus_statuses_org_code` (`organization_id`, `code`)

### `apparatus_types`

**ApparatusType** · `app/models/apparatus.py`

> Apparatus Type model for categorizing vehicles Supports both system-defined types (engine, ladder, ambulance, etc.) and custom organization-defined types for specialty vehicles.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | yes | FK, UQ-IDX |  | → `organizations.id` ON DELETE CASCADE |
| `name` | VARCHAR(100) | no |  |  |  |
| `code` | VARCHAR(50) | no |  |  |  |
| `description` | TEXT | yes |  |  |  |
| `category` | ENUM(`fire`, `ems`, `rescue`, `support`, `command`, `marine`, `aircraft`, `admin`, `other`) | no | IDX | `fire` |  |
| `is_system` | BOOL | no | IDX | `0` |  |
| `default_type` | ENUM(`engine`, `ladder`, `quint`, `rescue`, `ambulance`, `squad`, `tanker`, `brush`, `hazmat`, `command`, `utility`, `boat`, `atv`, `staff`, `reserve`, `other`) | yes |  |  |  |
| `icon` | VARCHAR(50) | yes |  |  |  |
| `color` | VARCHAR(20) | yes |  |  |  |
| `sort_order` | INTEGER | yes |  | `0` |  |
| `is_active` | BOOL | no |  | `1` |  |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `idx_apparatus_types_category` (`category`)
- `idx_apparatus_types_is_system` (`is_system`)
- UNIQUE `idx_apparatus_types_org_code` (`organization_id`, `code`)

### `check_item_deployed_lots`

**CheckItemDeployedLot** · `app/models/apparatus.py`

> A lot physically on the apparatus for one checklist position. A position that carries four of something can be carrying four units from three different lots with three different expiration dates. The single ``lot_number`` / ``expiration_date`` pair on ``CheckTemplateItem`` can only describe one of them, so the truck's real exposure — the *soonest* date aboard — was unrepresentable, and restocking a partial shortfall silently overwrote the date of the units already there. Each row is one lot's presence on one position. The position's on-truck count is the sum of these, and the date that matters is the earliest. Lot number and expiration are snapshotted rather than read through ``inventory_lot_id``: shelf lots get consumed and deleted, and what is on the truck must remain answerable after the shelf record is gone.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `template_item_id` | VARCHAR(36) | no | FK, IDX |  | → `check_template_items.id` ON DELETE CASCADE |
| `truck_stock_id` | VARCHAR(36) | yes | FK, IDX |  | → `check_item_truck_stock.id` ON DELETE CASCADE |
| `inventory_lot_id` | VARCHAR(36) | yes | FK |  | → `inventory_lots.id` ON DELETE SET NULL |
| `inventory_item_id` | VARCHAR(36) | yes | FK, IDX |  | → `inventory_items.id` ON DELETE SET NULL |
| `lot_number` | VARCHAR(100) | yes |  |  |  |
| `expiration_date` | DATE | yes |  |  |  |
| `quantity` | INTEGER | no |  | `0` |  |
| `deployed_at` | DATETIME | yes |  | `now()` |  |
| `deployed_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `idx_deployed_lot_item_exp` (`template_item_id`, `expiration_date`)
- `ix_check_item_deployed_lots_inventory_item_id` (`inventory_item_id`)
- `ix_check_item_deployed_lots_organization_id` (`organization_id`)
- `ix_check_item_deployed_lots_template_item_id` (`template_item_id`)
- `ix_check_item_deployed_lots_truck_stock_id` (`truck_stock_id`)

### `check_item_truck_stock`

**CheckItemTruckStock** · `app/models/apparatus.py`

> What one truck carries at one position of a checklist trucks share. A checklist written for an apparatus *type* is answered by every truck of that type. Its items used to hold one count, one lot and date and one restock report between them, so each truck's crew was shown whatever the last truck left (owner decision 2026-12-16, EC2-49). These are the same columns, per truck. A checklist written for one apparatus keeps them on the item itself. ``quantity_on_truck`` NULL means not counted on this truck. ``lot_number`` and ``expiration_date`` NULL mean this truck has recorded none, and the checklist's own stand. ``apparatus_id`` is ``shifts.apparatus_id``'s polymorphic id (see ``utils/apparatus_ref``), so a department on onboarding apparatus is covered; hence no foreign key.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `template_item_id` | VARCHAR(36) | no | FK |  | → `check_template_items.id` ON DELETE CASCADE |
| `apparatus_id` | VARCHAR(36) | no |  |  |  |
| `quantity_on_truck` | INTEGER | yes |  |  |  |
| `lot_number` | VARCHAR(100) | yes |  |  |  |
| `expiration_date` | DATE | yes |  |  |  |
| `restock_needed` | BOOL | no |  | `0` |  |
| `restock_reported_at` | DATETIME | yes |  |  |  |
| `restock_reported_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `restock_note` | TEXT | yes |  |  |  |
| `lots_recorded` | BOOL | no |  | `0` |  |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `ix_check_item_truck_stock_org` (`organization_id`)

**Constraints**

- UNIQUE `uq_check_item_truck_stock` (`template_item_id`, `apparatus_id`)

### `check_template_compartments`

**CheckTemplateCompartment** · `app/models/apparatus.py`

> A named section/area within a checklist template. Represents a physical compartment on the apparatus (e.g., "Officer Door Entry", "Driver Side Action Area", "Cabinets"). Supports nesting via parent_compartment_id.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `template_id` | VARCHAR(36) | no | FK, IDX |  | → `equipment_check_templates.id` ON DELETE CASCADE |
| `name` | VARCHAR(200) | no |  |  |  |
| `description` | TEXT | yes |  |  |  |
| `sort_order` | INTEGER | no |  | `0` |  |
| `image_url` | VARCHAR(500) | yes |  |  |  |
| `is_header` | BOOL | no |  | `0` |  |
| `container_type` | VARCHAR(50) | no |  | `compartment` |  |
| `parent_compartment_id` | VARCHAR(36) | yes | FK, IDX |  | → `check_template_compartments.id` ON DELETE SET NULL |
| `is_sealed` | BOOL | no |  | `0` |  |
| `is_inline` | BOOL | no |  | `0` |  |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `idx_check_compartment_parent` (`parent_compartment_id`)
- `idx_check_compartment_template` (`template_id`)

### `check_template_items`

**CheckTemplateItem** · `app/models/apparatus.py`

> An individual item to check within a compartment. Supports pass/fail, quantity (with state-mandated minimums), and reading check types. Items can track expiration dates and include reference images.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `compartment_id` | VARCHAR(36) | no | FK, IDX |  | → `check_template_compartments.id` ON DELETE CASCADE |
| `equipment_id` | VARCHAR(36) | yes | FK, IDX |  | → `apparatus_equipment.id` ON DELETE SET NULL |
| `inventory_item_id` | VARCHAR(36) | yes | FK, IDX |  | → `inventory_items.id` ON DELETE SET NULL |
| `name` | VARCHAR(200) | no |  |  |  |
| `description` | TEXT | yes |  |  |  |
| `sort_order` | INTEGER | no |  | `0` |  |
| `check_type` | VARCHAR(30) | no |  | `'pass_fail'` |  |
| `is_required` | BOOL | no |  | `False` |  |
| `required_quantity` | INTEGER | yes |  |  |  |
| `expected_quantity` | INTEGER | yes |  |  |  |
| `critical_minimum_quantity` | INTEGER | yes |  |  |  |
| `quantity_on_truck` | INTEGER | yes |  |  |  |
| `count_unit` | VARCHAR(50) | yes |  |  |  |
| `min_level` | FLOAT | yes |  |  |  |
| `level_unit` | VARCHAR(50) | yes |  |  |  |
| `serial_number` | VARCHAR(100) | yes |  |  |  |
| `lot_number` | VARCHAR(100) | yes |  |  |  |
| `image_url` | VARCHAR(500) | yes |  |  |  |
| `has_expiration` | BOOL | no |  | `False` |  |
| `expiration_date` | DATE | yes |  |  |  |
| `expiration_warning_days` | INTEGER | no |  | `30` |  |
| `restock_needed` | BOOL | no | IDX | `0` |  |
| `restock_reported_at` | DATETIME | yes |  |  |  |
| `restock_reported_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `restock_note` | TEXT | yes |  |  |  |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `idx_check_item_compartment` (`compartment_id`)
- `idx_check_item_equipment` (`equipment_id`)
- `idx_check_item_inventory` (`inventory_item_id`)
- `idx_check_item_restock` (`restock_needed`)

### `driver_exceptions`

**DriverException** · `app/models/apparatus.py`

> A chief-approved, time-boxed exception to the EVOC driving requirement. EVOC enforcement is a hard block: a member without the apparatus's required certification cannot be assigned or sign up as its driver. That is correct for emergency response and wrong for the parade a fifty-year life member has driven since before the certification existed. This record is the sanctioned way around the block, and it is deliberately expensive to obtain: * It must be **requested and approved by different people** (separation of duties) — an officer cannot wave themselves onto a truck. * It requires a **chief-level permission** to approve (``apparatus.approve_driver_exception``), not merely the ability to assign shifts. * It is **bounded in time**. There is no permanent waiver of a safety control; ``valid_until`` is required, so an exception granted for one parade cannot quietly become a standing qualification. * Approval, denial, and revocation are **audit-logged**. A NULL ``apparatus_id`` means the exception covers any apparatus the member would otherwise be blocked from — used when the specific unit is not known at approval time. It is the broader grant, so the UI asks for a unit first.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `user_id` | VARCHAR(36) | no | FK |  | → `users.id` ON DELETE CASCADE |
| `apparatus_id` | VARCHAR(36) | yes | FK |  | → `apparatus.id` ON DELETE CASCADE |
| `reason` | ENUM(`parade`, `special_event`, `non_emergency_transport`, `mutual_aid`, `other`) | no |  | `'parade'` |  |
| `justification` | TEXT | no |  |  |  |
| `restrictions` | TEXT | yes |  |  |  |
| `valid_from` | DATE | no | IDX |  |  |
| `valid_until` | DATE | no |  |  |  |
| `status` | ENUM(`pending`, `approved`, `denied`, `revoked`) | no | IDX | `'pending'` |  |
| `requested_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `requested_at` | DATETIME | yes |  | `now()` |  |
| `reviewed_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `reviewed_at` | DATETIME | yes |  |  |  |
| `review_notes` | TEXT | yes |  |  |  |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `idx_driver_exceptions_lookup` (`organization_id`, `user_id`, `status`)
- `idx_driver_exceptions_validity` (`valid_from`, `valid_until`)
- `ix_driver_exceptions_organization_id` (`organization_id`)
- `ix_driver_exceptions_status` (`status`)

**Constraints**

- CHECK `ck_driver_exceptions_ck_driver_exception_date_order`: `valid_until >= valid_from`

### `equipment_check_bulk_delete_requests`

**EquipmentCheckBulkDeleteRequest** · `app/models/apparatus.py`

> Durable result ledger for retry-safe atomic template-item deletion.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, UQ-IDX |  | → `organizations.id` ON DELETE CASCADE |
| `compartment_id` | VARCHAR(36) | no | FK |  | → `check_template_compartments.id` ON DELETE CASCADE |
| `idempotency_key` | VARCHAR(200) | no |  |  |  |
| `payload_hash` | VARCHAR(64) | no |  |  |  |
| `item_ids` | JSON | no |  |  |  |
| `created_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- UNIQUE `uq_equipment_check_bulk_delete_request` (`organization_id`, `compartment_id`, `idempotency_key`)

### `equipment_check_bulk_requests`

**EquipmentCheckBulkRequest** · `app/models/apparatus.py`

> Durable idempotency ledger for atomic template-item batches.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, UQ-IDX |  | → `organizations.id` ON DELETE CASCADE |
| `compartment_id` | VARCHAR(36) | no | FK |  | → `check_template_compartments.id` ON DELETE CASCADE |
| `idempotency_key` | VARCHAR(200) | no |  |  |  |
| `payload_hash` | VARCHAR(64) | no |  |  |  |
| `item_ids` | JSON | no |  |  |  |
| `created_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- UNIQUE `uq_equipment_check_bulk_request` (`organization_id`, `compartment_id`, `idempotency_key`)

### `equipment_check_template_revisions`

**EquipmentCheckTemplateRevision** · `app/models/apparatus.py`

> The questions of one published version of a checklist. Editing a checklist unpublishes it and moves its ``content_revision`` on. A crew part-way through, or a phone holding a finished check until it has signal, answered the version before the edit, so that version is kept here and their check is judged and recorded against it. Written when a version is published, because only a published version can be started. ``content`` is the checklist as the check form is sent it (``EquipmentCheckTemplateResponse``, snake_case keys).

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `template_id` | VARCHAR(36) | no | FK |  | → `equipment_check_templates.id` ON DELETE CASCADE |
| `content_revision` | INTEGER | no |  |  |  |
| `content` | JSON | no |  |  |  |
| `created_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `idx_equip_check_revision_org` (`organization_id`)

**Constraints**

- UNIQUE `uq_equipment_check_template_revision` (`template_id`, `content_revision`)

### `equipment_check_templates`

**EquipmentCheckTemplate** · `app/models/apparatus.py`

> Master template for an equipment checklist. Multiple templates can exist per apparatus (e.g., start-of-shift driver vehicle check, start-of-shift officer medical check, end-of-shift check). Templates can be defined at the apparatus-type level (defaults) or for a specific apparatus (overrides).

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `apparatus_id` | VARCHAR(36) | yes | FK, IDX |  | → `apparatus.id` ON DELETE CASCADE |
| `apparatus_type` | VARCHAR(50) | yes | IDX |  |  |
| `name` | VARCHAR(200) | no |  |  |  |
| `description` | TEXT | yes |  |  |  |
| `check_timing` | VARCHAR(30) | no |  |  |  |
| `template_type` | VARCHAR(30) | no |  | `equipment` |  |
| `assigned_positions` | JSON | yes |  |  |  |
| `is_active` | BOOL | no |  | `False` |  |
| `sort_order` | INTEGER | no |  | `0` |  |
| `content_revision` | INTEGER | no |  | `1` |  |
| `published_items` | JSON | yes |  |  |  |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |

**Indexes**

- `idx_equip_check_tmpl_apparatus` (`apparatus_id`)
- `idx_equip_check_tmpl_org` (`organization_id`)
- `idx_equip_check_tmpl_type` (`apparatus_type`)

### `evoc_levels`

**EvocLevel** · `app/models/apparatus.py`

> Organization-configurable EVOC (Emergency Vehicle Operator Course) levels. EVOC levels are a national standard (1-4) but departments can customize which level each apparatus requires based on local regulations and vehicle weight classifications. Levels are cumulative by default (EVOC 3 implies EVOC 2 privileges) but this can be overridden per level for exceptions.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | yes | FK, UQ-IDX |  | → `organizations.id` ON DELETE CASCADE |
| `level_number` | INTEGER | no |  |  |  |
| `name` | VARCHAR(100) | no |  |  |  |
| `code` | VARCHAR(50) | no |  |  |  |
| `description` | TEXT | yes |  |  |  |
| `is_cumulative` | BOOL | no |  | `1` |  |
| `training_program_id` | VARCHAR(36) | yes | FK |  | → `training_programs.id` ON DELETE SET NULL |
| `is_system` | BOOL | no |  | `0` |  |
| `sort_order` | INTEGER | no |  | `0` |  |
| `is_active` | BOOL | no | IDX | `1` |  |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `idx_evoc_levels_active` (`is_active`)
- UNIQUE `idx_evoc_levels_org_code` (`organization_id`, `code`)
- UNIQUE `idx_evoc_levels_org_level` (`organization_id`, `level_number`)

### `template_change_logs`

**TemplateChangeLog** · `app/models/apparatus.py`

> Granular audit trail for equipment check template edits. Records every add/update/delete action on templates, compartments, and items so leadership can review who changed what and when. Visible only to users with inventory.check_manage permission.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `template_id` | VARCHAR(36) | no | FK, IDX |  | → `equipment_check_templates.id` ON DELETE CASCADE |
| `user_id` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `user_name` | VARCHAR(255) | no |  |  |  |
| `action` | VARCHAR(30) | no |  |  |  |
| `entity_type` | VARCHAR(30) | no |  |  |  |
| `entity_id` | VARCHAR(36) | yes |  |  |  |
| `entity_name` | VARCHAR(200) | yes |  |  |  |
| `changes` | JSON | yes |  |  |  |
| `created_at` | DATETIME | yes | IDX | `now()` |  |

**Indexes**

- `idx_tmpl_changelog_created` (`created_at`)
- `idx_tmpl_changelog_org` (`organization_id`)
- `idx_tmpl_changelog_template` (`template_id`)

## Apparatus_Event

### `apparatus_event_crew_messages`

**ApparatusEventCrewMessage** · `app/models/apparatus_event.py`

> One message a coordinator sent a night's crew. Kept so the crew card can say when the crew was last messaged and what was said, which a second coordinator needs before sending another. Who it reached is the night's seat list at the time; the count is kept rather than the names, as the open-seat send log does.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `event_id` | VARCHAR(36) | no | FK |  | → `events.id` ON DELETE CASCADE |
| `sent_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `sent_at` | DATETIME(6) | no |  | `CURRENT_TIMESTAMP(6)` |  |
| `message` | TEXT | no |  |  |  |
| `recipients` | INTEGER | no |  |  |  |
| `emailed` | INTEGER | no |  | `0` |  |

**Indexes**

- `ix_apparatus_event_crew_messages_event` (`organization_id`, `event_id`, `sent_at`)

### `apparatus_event_seat_calls`

**ApparatusEventSeatCall** · `app/models/apparatus_event.py`

> One "email members about open seats" send for a run of nights. Kept so the crew card can say when the membership was last asked and how many it reached, and so an officer can see who sent what to whom. The recipients' addresses are not stored: the count and the filter answer those questions, and a copy of the address list would be member PII kept for no reader.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `series_id` | VARCHAR(36) | no |  |  |  |
| `sent_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `sent_at` | DATETIME | no |  | `now()` |  |
| `recipients` | INTEGER | no |  |  |  |
| `skipped_opted_out` | INTEGER | no |  | `0` |  |
| `nights_listed` | INTEGER | no |  |  |  |
| `audience` | JSON | yes |  |  |  |

**Indexes**

- `ix_apparatus_event_seat_calls_series` (`organization_id`, `series_id`, `sent_at`)

### `apparatus_event_seat_requests`

**ApparatusEventSeatRequest** · `app/models/apparatus_event.py`

> A member asking for a seat on a night that needs the coordinator's approval. The seat stays open while requests wait, so several members can ask for the same one; approving one declines the rest.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `event_id` | VARCHAR(36) | no | FK, UQ-IDX |  | → `events.id` ON DELETE CASCADE |
| `seat_id` | VARCHAR(36) | no | FK, IDX |  | → `event_apparatus_seats.id` ON DELETE CASCADE |
| `user_id` | VARCHAR(36) | no | FK |  | → `users.id` ON DELETE CASCADE |
| `status` | VARCHAR(20) | no |  | `pending` |  |
| `pending_user_id` | VARCHAR(36) | yes |  |  |  |
| `requested_at` | DATETIME | no |  | `now()` |  |
| `decided_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `decided_at` | DATETIME | yes |  |  |  |
| `decision_note` | VARCHAR(300) | yes |  |  |  |

**Indexes**

- `ix_apparatus_event_seat_requests_org_status` (`organization_id`, `status`)
- `ix_apparatus_event_seat_requests_seat` (`seat_id`, `status`)
- UNIQUE `ux_apparatus_event_seat_requests_pending` (`event_id`, `pending_user_id`)

### `apparatus_event_template_seats`

**ApparatusEventTemplateSeat** · `app/models/apparatus_event.py`

> A named job on a template's apparatus, ``count`` seats wide ("Elf", 4). Scheduling expands it into ``count`` individual night seats.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `unit_id` | VARCHAR(36) | no | FK, IDX |  | → `apparatus_event_template_units.id` ON DELETE CASCADE |
| `name` | VARCHAR(100) | no |  |  |  |
| `seat_type` | VARCHAR(20) | no |  | `general` |  |
| `is_essential` | BOOL | no |  | `1` |  |
| `count` | INTEGER | no |  | `1` |  |
| `note` | VARCHAR(300) | yes |  |  |  |
| `sort_order` | INTEGER | no |  | `0` |  |
| `created_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_apparatus_event_template_seats_unit` (`unit_id`)

### `apparatus_event_template_units`

**ApparatusEventTemplateUnit** · `app/models/apparatus_event.py`

> One apparatus on a template, with its seats.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `template_id` | VARCHAR(36) | no | FK, IDX |  | → `apparatus_event_templates.id` ON DELETE CASCADE |
| `apparatus_id` | VARCHAR(36) | no | FK |  | → `apparatus.id` ON DELETE CASCADE |
| `sort_order` | INTEGER | no |  | `0` |  |
| `created_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_apparatus_event_template_units_template` (`template_id`)

### `apparatus_event_templates`

**ApparatusEventTemplate** · `app/models/apparatus_event.py`

> A reusable plan for an apparatus event, scheduled onto any number of nights. Editing a template changes nights scheduled afterwards only — a scheduled night copies the plan, so it can be adjusted on its own.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `name` | VARCHAR(200) | no |  |  |  |
| `description` | TEXT | yes |  |  |  |
| `event_type` | VARCHAR(50) | no |  | `'public_education'` |  |
| `default_start_time` | VARCHAR(5) | yes |  |  |  |
| `duration_minutes` | INTEGER | no |  | `180` |  |
| `location` | VARCHAR(300) | yes |  |  |  |
| `admin_hours_category_id` | VARCHAR(36) | yes | FK |  | → `admin_hours_categories.id` ON DELETE SET NULL |
| `evoc_mode` | VARCHAR(20) | no |  | `enforce` |  |
| `allow_self_signup` | BOOL | no |  | `1` |  |
| `require_signup_approval` | BOOL | no |  | `0` |  |
| `show_on_schedule` | BOOL | no |  | `1` |  |
| `duplicated_from_id` | VARCHAR(36) | yes | FK |  | → `apparatus_event_templates.id` ON DELETE SET NULL |
| `is_archived` | BOOL | no |  | `0` |  |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `created_at` | DATETIME | no |  | `now()` |  |
| `updated_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_apparatus_event_templates_org` (`organization_id`, `is_archived`)

### `event_apparatus_plans`

**EventApparatusPlan** · `app/models/apparatus_event.py`

> Marks an ``Event`` as an apparatus night and carries the rules copied from its template. Its presence is what redirects the night's hour credit to ``admin_hours_category_id`` in place of the event-type mapping — see ``AdminHoursService.crew_hour_category_overrides``.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `event_id` | VARCHAR(36) | no | FK, UQ-IDX |  | → `events.id` ON DELETE CASCADE |
| `template_id` | VARCHAR(36) | yes | FK |  | → `apparatus_event_templates.id` ON DELETE SET NULL |
| `series_id` | VARCHAR(36) | no |  |  |  |
| `admin_hours_category_id` | VARCHAR(36) | yes | FK |  | → `admin_hours_categories.id` ON DELETE SET NULL |
| `evoc_mode` | VARCHAR(20) | no |  | `enforce` |  |
| `allow_self_signup` | BOOL | no |  | `1` |  |
| `require_signup_approval` | BOOL | no |  | `0` |  |
| `show_on_schedule` | BOOL | no |  | `1` |  |
| `created_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_event_apparatus_plans_series` (`organization_id`, `series_id`)
- UNIQUE `ux_event_apparatus_plans_event` (`event_id`)

### `event_apparatus_seats`

**EventApparatusSeat** · `app/models/apparatus_event.py`

> One seat on one night's apparatus — open when ``user_id`` is NULL.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `event_id` | VARCHAR(36) | no | FK, UQ-IDX |  | → `events.id` ON DELETE CASCADE |
| `unit_id` | VARCHAR(36) | no | FK, IDX |  | → `event_apparatus_units.id` ON DELETE CASCADE |
| `name` | VARCHAR(100) | no |  |  |  |
| `seat_type` | VARCHAR(20) | no |  | `general` |  |
| `note` | VARCHAR(300) | yes |  |  |  |
| `is_essential` | BOOL | no |  | `1` |  |
| `sort_order` | INTEGER | no |  | `0` |  |
| `user_id` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `assignment_method` | VARCHAR(20) | yes |  |  |  |
| `assigned_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `assigned_at` | DATETIME | yes |  |  |  |

**Indexes**

- `ix_event_apparatus_seats_org_user` (`organization_id`, `user_id`)
- `ix_event_apparatus_seats_unit` (`unit_id`)
- UNIQUE `ux_event_apparatus_seats_event_user` (`event_id`, `user_id`)

### `event_apparatus_units`

**EventApparatusUnit** · `app/models/apparatus_event.py`

> One apparatus committed to one night.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `plan_id` | VARCHAR(36) | no | FK |  | → `event_apparatus_plans.id` ON DELETE CASCADE |
| `event_id` | VARCHAR(36) | no | FK, UQ-IDX |  | → `events.id` ON DELETE CASCADE |
| `apparatus_id` | VARCHAR(36) | no | FK |  | → `apparatus.id` ON DELETE CASCADE |
| `sort_order` | INTEGER | no |  | `0` |  |
| `created_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_event_apparatus_units_apparatus` (`organization_id`, `apparatus_id`)
- UNIQUE `ux_event_apparatus_units_event_app` (`event_id`, `apparatus_id`)

## Attendance Waiver Requests

### `attendance_waiver_attachments`

**AttendanceWaiverAttachment** · `app/models/attendance_waiver.py`

> A file a member filed with their request, when the policy takes them. The bytes live in ``FileStorageService``'s ``attendance-waivers`` area under the request's id and are served only through the request routes, to its member and to the people who may decide it. They are often medical (a doctor's note), which is why the uploader's filename is not kept at all: a download is always named ``waiver-attachment-<ordinal>.<ext>``. **``ordinal`` is the request's 1st, 2nd or 3rd file**, and the unique ``(request_id, ordinal)`` key is the database's half of the three-file limit: two uploads racing past the count both reach for the same next ordinal and only one insert succeeds. A row means the file is on file. The retention task deletes the file and then the row, so the request (the decision record) outlives both, and anonymising the member does the same.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `request_id` | VARCHAR(36) | no | FK |  | → `attendance_waiver_requests.id` ON DELETE CASCADE |
| `ordinal` | SMALLINT | no |  |  |  |
| `file_path` | VARCHAR(500) | no |  |  |  |
| `mime_type` | VARCHAR(100) | no |  |  |  |
| `file_size` | INTEGER | no |  |  |  |
| `sha256` | VARCHAR(64) | no |  |  |  |
| `uploaded_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `uploaded_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_attendance_waiver_attachments_org_request` (`organization_id`, `request_id`)

**Constraints**

- UNIQUE `uq_attendance_waiver_attachments_request_ordinal` (`request_id`, `ordinal`)

### `attendance_waiver_closing_reminders`

**AttendanceWaiverClosingReminder** · `app/models/attendance_waiver.py`

> One warning that a pending request is about to close undecided (owner decisions 2026-12-15). ``stage`` "two_days" (two days before the request's last open day) and "today" (on that day) warn its deciders, and on that day the Chief, and the President for a meeting; "member_two_days" and "member_today" remind the member when the request is waiting on them, for an answer to an officer's question or to confirm a moved session. **The idempotency key is ``(request_id, stage, closes_on)``**, unique: a request is listed in each warning once for each day it is due to close, however many sweeps or workers see it (CLAUDE.md pitfall #36). ``closes_on`` is the request's last open day on the department's calendar when the warning went out. It is in the key because a session can move: a request whose session moved closes on another day, and its deciders are owed both warnings for that day, which a key of request and stage alone would refuse. The sweep claims the rows, commits, and only then sends each decider their list, so a second run finds the claims and sends nothing. ``sent_at`` stays NULL while the send is in flight; a process that dies between the claim and the send leaves the claim, and that warning is not sent (at most once): the queue still shows when each request closes. No member or decider column: the deciders are whoever the request is routed to when the warning goes out, and the request row already says whose it is. The member's reminders take their own stages rather than sharing the deciders' claim, so neither can use up the other's. Both references cascade.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `request_id` | VARCHAR(36) | no | FK |  | → `attendance_waiver_requests.id` ON DELETE CASCADE |
| `stage` | VARCHAR(16) | no |  |  |  |
| `closes_on` | DATE | no |  |  |  |
| `sent_at` | DATETIME | yes |  |  |  |
| `created_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_attendance_waiver_closing_reminders_org` (`organization_id`)

**Constraints**

- UNIQUE `uq_attendance_waiver_closing_reminders_request_stage_day` (`request_id`, `stage`, `closes_on`)

### `attendance_waiver_decline_reminders`

**AttendanceWaiverDeclineReminder** · `app/models/attendance_waiver.py`

> One reminder to ask to be excused, sent or being sent, to a member who answered Not going to a session that counts against them (owner decision, 2026-11-30: 24 hours before the request deadline, or at once when the decline comes later). **The idempotency key is ``(event_id, user_id, workflow, deadline_at)``**, unique: a member is reminded about a session once for each request deadline, however often their RSVP changes and however many sweeps or workers see it (CLAUDE.md pitfall #36). A session that moves has a new deadline, so it is reminded about again (owner decision MM7-10, 2026-12-16): the time the first reminder stated is no longer true. The sweep claims the row before the email goes out, so a second run, or a second worker racing the first, finds the claim and sends nothing. ``sent_at`` is NULL while the send is in flight; a process that dies between claiming and sending leaves the claim in place and that reminder is not sent (at most once): the event page and the decline itself already offered the request, so a lost reminder loses a nudge, never the option. A member who declines and unticks "Ask to be excused" is recorded the same way, with ``sent_at`` left NULL (owner decision 2026-12-05): they answered the question the reminder would ask (``record_declined_without_asking``). That answer too is about the session as it stood, and a moved session asks it again. There is no request row to hang this on, which is why it is not an ``AttendanceWaiverEmailSend``: the member has, by definition, not asked. Every reference cascades: a reminder about a deleted event, member or department has nothing left to say.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `workflow` | ENUM(`training_session`, `business_meeting`) | no |  |  |  |
| `event_id` | VARCHAR(36) | no | FK |  | → `events.id` ON DELETE CASCADE |
| `user_id` | VARCHAR(36) | no | FK, IDX |  | → `users.id` ON DELETE CASCADE |
| `deadline_at` | DATETIME | no |  |  |  |
| `sent_at` | DATETIME | yes |  |  |  |
| `created_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_attendance_waiver_decline_reminders_org` (`organization_id`)
- `ix_attendance_waiver_decline_reminders_user` (`user_id`)

**Constraints**

- UNIQUE `uq_attendance_waiver_decline_reminders_member_deadline` (`event_id`, `user_id`, `workflow`, `deadline_at`)

### `attendance_waiver_email_sends`

**AttendanceWaiverEmailSend** · `app/models/attendance_waiver.py`

> One email sent, or being sent, about one decision-log row. **The idempotency key is ``(action_id, recipient_key)``**, unique: the log row says what happened (submitted, decided, withdrawn), and the recipient key who was told. A send claims its row before the email goes out, so a second run for the same action, and a second worker racing the first, finds the claim and sends nothing (CLAUDE.md pitfall #36). ``recipient_key`` is ``user:<member id>`` for a member and ``addr:<fingerprint>`` for an address a template CCs, so no address is stored in plain text here. ``sent_at`` is NULL while the send is in flight; a send that fails releases its claim so a retry can try again, and a process that dies between claiming and sending leaves the claim in place: that email is not sent (at most once). A duplicate approval prompt is a nuisance, but the in-app prompt already reaches every approver, so a lost email loses nothing the member depends on.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `request_id` | VARCHAR(36) | no | FK |  | → `attendance_waiver_requests.id` ON DELETE CASCADE |
| `action_id` | VARCHAR(36) | no | FK |  | → `attendance_waiver_request_actions.id` ON DELETE CASCADE |
| `recipient_key` | VARCHAR(80) | no |  |  |  |
| `is_copy` | BOOL | no |  | `0` |  |
| `sent_at` | DATETIME | yes |  |  |  |
| `created_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_attendance_waiver_email_sends_org_request` (`organization_id`, `request_id`)

**Constraints**

- UNIQUE `uq_attendance_waiver_email_sends_action_recipient` (`action_id`, `recipient_key`)

### `attendance_waiver_request_actions`

**AttendanceWaiverRequestAction** · `app/models/attendance_waiver.py`

> The decision log: one row per thing that happened to a request. A Chief's override does not replace the denial it overturns; both rows stay, so who denied and who overrode are both on record. ``note`` is the decider's words and is encrypted for the same reason the request's reason is.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `request_id` | VARCHAR(36) | no | FK, IDX |  | → `attendance_waiver_requests.id` ON DELETE CASCADE |
| `action` | ENUM(`submitted`, `withdrawn`, `approved`, `denied`, `chief_override`, `voided`, `info_requested`, `member_responded`, `expired`, `rescheduled`, `member_confirmed`) | no |  |  |  |
| `actor_id` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `note` | TEXT | yes |  |  |  |
| `created_at` | DATETIME(6) | no |  | `CURRENT_TIMESTAMP(6)` |  |

**Indexes**

- `ix_attendance_waiver_request_actions_org_request` (`organization_id`, `request_id`)
- `ix_attendance_waiver_request_actions_request_id` (`request_id`)

### `attendance_waiver_requests`

**AttendanceWaiverRequest** · `app/models/attendance_waiver.py`

> One member's request to be excused from one session. **One live request per member and session, enforced by the database.** MySQL has no partial unique index, so ``live_key`` carries the ``workflow:event:user`` triple while the request is pending, approved or denied, and NULL once it is withdrawn or voided; the unique key then admits one live row and any number of closed ones, because MySQL treats NULLs as distinct. A withdrawn request therefore stays in the history and the member may ask again as a new row. **``event_id`` is SET NULL, not CASCADE.** The request is the member's record of having been excused; deleting the event must not erase it, so the title, start and local date are snapshotted when the request is made and the row survives the event. ``session_date`` is that local date, the one the cap counts by. ``reason`` is encrypted at rest for the reason ``TrainingWaiver.reason`` is: a member asking to be excused often says why in medical terms.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `workflow` | ENUM(`training_session`, `business_meeting`) | no |  |  |  |
| `user_id` | VARCHAR(36) | no | FK |  | → `users.id` ON DELETE CASCADE |
| `event_id` | VARCHAR(36) | yes | FK, IDX |  | → `events.id` ON DELETE SET NULL |
| `event_title_snapshot` | VARCHAR(255) | no |  |  |  |
| `event_start_snapshot` | DATETIME | no |  |  |  |
| `session_date` | DATE | no |  |  |  |
| `status` | ENUM(`pending`, `approved`, `denied`, `withdrawn`, `voided`, `expired`) | no |  | `pending` |  |
| `live_key` | VARCHAR(100) | yes | UQ |  |  |
| `category` | VARCHAR(100) | yes |  |  |  |
| `reason` | TEXT | yes |  |  |  |
| `submitted_at` | DATETIME | no |  | `now()` |  |
| `decided_at` | DATETIME | yes |  |  |  |
| `decided_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `chief_override` | BOOL | no |  | `0` |  |
| `info_requested_at` | DATETIME | yes |  |  |  |
| `reconfirm_requested_at` | DATETIME | yes |  |  |  |
| `attachments_removed_count` | INTEGER | yes |  |  |  |
| `attachments_removed_at` | DATETIME | yes |  |  |  |
| `series_batch_id` | VARCHAR(36) | yes |  |  |  |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `ix_attendance_waiver_requests_event` (`event_id`)
- `ix_attendance_waiver_requests_org_series` (`organization_id`, `series_batch_id`)
- `ix_attendance_waiver_requests_org_user_date` (`organization_id`, `user_id`, `session_date`)
- `ix_attendance_waiver_requests_org_workflow_status` (`organization_id`, `workflow`, `status`)

**Constraints**

- UNIQUE `uq_attendance_waiver_requests_live_key` (`live_key`)

## Audit & Compliance Logging

### `audit_chain_head`

**AuditChainHead** · `app/models/audit.py`

> The sealed end of the audit hash chain: one row (id=1). AuditLogger.seal_pending locks this row (SELECT ... FOR UPDATE) for the length of one short sealing transaction, so two sealers serialize here and can never both extend the chain from the same tail. It is the only lock the chain takes, and no caller's transaction ever touches it.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | INTEGER | no | PK |  |  |
| `last_seq` | BIGINT | no |  | `0` |  |
| `last_hash` | VARCHAR(64) | yes |  |  |  |
| `created_at` | DATETIME | no |  | `now()` |  |
| `updated_at` | DATETIME | no |  | `now()` |  |

### `audit_log_checkpoints`

**AuditLogCheckpoint** · `app/models/audit.py`

> Periodic integrity checkpoints for audit logs These provide cryptographic snapshots that can be used to verify the integrity of historical logs.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | INTEGER | no | PK |  |  |
| `checkpoint_time` | DATETIME | no | IDX | `now()` |  |
| `first_log_id` | BIGINT | no |  |  |  |
| `last_log_id` | BIGINT | no |  |  |  |
| `merkle_root` | VARCHAR(64) | no |  |  |  |
| `checkpoint_hash` | VARCHAR(64) | no |  |  |  |
| `signature` | TEXT | yes |  |  |  |
| `total_entries` | INTEGER | no |  |  |  |
| `verified_at` | DATETIME | yes |  |  |  |
| `archived_at` | DATETIME | yes |  |  |  |
| `last_log_hash` | VARCHAR(64) | yes |  |  |  |
| `archive_attestation` | VARCHAR(64) | yes |  |  |  |
| `created_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `idx_checkpoint_time` (`checkpoint_time`)

### `audit_logs`

**AuditLog** · `app/models/audit.py`

> Tamper-proof audit log entries Each entry forms part of a cryptographic hash chain, making it impossible to modify historical entries without detection.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | BIGINT | no | PK |  |  |
| `timestamp` | DATETIME | no | IDX | `now()` |  |
| `timestamp_nanos` | BIGINT | no |  |  |  |
| `event_type` | VARCHAR(100) | no | IDX |  |  |
| `event_category` | VARCHAR(50) | no | IDX |  |  |
| `severity` | ENUM(`info`, `warning`, `critical`) | no |  |  |  |
| `user_id` | VARCHAR(36) | yes | IDX |  |  |
| `username` | VARCHAR(255) | yes |  |  |  |
| `session_id` | VARCHAR(36) | yes |  |  |  |
| `organization_id` | VARCHAR(36) | yes | IDX |  |  |
| `ip_address` | VARCHAR(45) | yes |  |  |  |
| `user_agent` | TEXT | yes |  |  |  |
| `geo_location` | JSON | yes |  |  |  |
| `event_data` | JSON | no |  |  |  |
| `chain_seq` | BIGINT | yes | UQ-IDX |  |  |
| `previous_hash` | VARCHAR(64) | yes |  |  |  |
| `current_hash` | VARCHAR(64) | yes | IDX |  |  |
| `hash_version` | INTEGER | yes |  |  |  |
| `signing_key_id` | VARCHAR(16) | yes |  |  |  |
| `created_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `idx_audit_current_hash` (`current_hash`)
- `idx_audit_event_type` (`event_type`)
- `idx_audit_timestamp` (`timestamp`)
- `idx_audit_user_id` (`user_id`)
- `ix_audit_logs_event_category` (`event_category`)
- `ix_audit_logs_organization_id` (`organization_id`)
- UNIQUE `uq_audit_chain_seq` (`chain_seq`)

### `audit_ship_state`

**AuditShipState** · `app/models/audit.py`

> High-water mark for off-host audit-log shipping. A single row (id=1) tracking the last chain position (AuditLog.chain_seq) successfully delivered to the configured external collector (AUDIT_SHIP_WEBHOOK_URL). The watermark only advances after the collector acknowledges a batch, so a failed delivery is retried on the next scheduled run. The column is still called ``last_shipped_id`` because it held an AuditLog.id until SEC2-28-10. It switched to chain_seq because only sealed rows can be shipped and they are not sealed in id order, so an id watermark would step over a row sealed late. Every row sealed before the switch has chain_seq = id, so a stored watermark kept its meaning.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | INTEGER | no | PK |  |  |
| `last_shipped_id` | BIGINT | no |  | `0` |  |
| `last_shipped_at` | DATETIME | yes |  |  |  |
| `created_at` | DATETIME | no |  | `now()` |  |
| `updated_at` | DATETIME | no |  | `now()` |  |

## Call_Tracking

### `org_call_responses`

**OrgCallResponse** · `app/models/call_tracking.py`

> One apparatus responding to one call. The join that makes dedup work: N of these against a single ``OrgCall`` is N units on one call, which counts as **one** for the department and **one run each** for the units.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `call_id` | VARCHAR(36) | no | FK, IDX |  | → `org_calls.id` ON DELETE CASCADE |
| `shift_id` | VARCHAR(36) | yes | FK, IDX |  | → `shifts.id` ON DELETE SET NULL |
| `apparatus_id` | VARCHAR(36) | yes | IDX |  |  |
| `created_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `idx_call_response_apparatus` (`organization_id`, `apparatus_id`)
- `ix_org_call_responses_apparatus_id` (`apparatus_id`)
- `ix_org_call_responses_call_id` (`call_id`)
- `ix_org_call_responses_organization_id` (`organization_id`)
- `ix_org_call_responses_shift_id` (`shift_id`)

**Constraints**

- UNIQUE `uq_call_response_apparatus` (`call_id`, `apparatus_id`)

### `org_calls`

**OrgCall** · `app/models/call_tracking.py`

> One call the department ran, counted once no matter how many units went. Deliberately minimal — see the module docstring for what is excluded and why. ``call_type`` is a slug into the org's own configured type list (``scheduling.call_tracking.call_types``), never a free-text label: types get renamed, and a stored label orphans last year's history the moment somebody fixes a typo in settings.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `call_date` | DATE | no | IDX |  |  |
| `call_type` | VARCHAR(50) | yes |  |  |  |
| `source` | VARCHAR(20) | no |  | `manual` |  |
| `external_ref` | VARCHAR(100) | yes |  |  |  |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |

**Indexes**

- `idx_org_call_org_date` (`organization_id`, `call_date`)
- `ix_org_calls_call_date` (`call_date`)
- `ix_org_calls_organization_id` (`organization_id`)

**Constraints**

- UNIQUE `uq_org_call_external_ref` (`organization_id`, `external_ref`)

## Compliance Configuration

### `compliance_configs`

**ComplianceConfig** · `app/models/compliance_config.py`

> Organization-level compliance configuration. Defines thresholds, rules, and report scheduling for the compliance requirements system.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, UQ |  | → `organizations.id` ON DELETE CASCADE |
| `threshold_type` | VARCHAR(30) | no |  | `percentage` |  |
| `compliant_threshold` | FLOAT | no |  | `100.0` |  |
| `at_risk_threshold` | FLOAT | no |  | `75.0` |  |
| `grace_period_days` | INTEGER | no |  | `0` |  |
| `include_current_month` | BOOL | no |  | `1` |  |
| `count_excluded_month` | BOOL | no |  | `0` |  |
| `leave_month_rule` | VARCHAR(20) | no |  | `full_month` |  |
| `auto_report_frequency` | VARCHAR(20) | no |  | `none` |  |
| `report_email_recipients` | TEXT | yes |  |  |  |
| `report_day_of_month` | INTEGER | yes |  | `1` |  |
| `notify_non_compliant_members` | BOOL | no |  | `0` |  |
| `notify_days_before_deadline` | JSON | yes |  | generated |  |
| `monthly_emails` | JSON | yes |  |  |  |
| `created_at` | DATETIME | no |  | `now()` |  |
| `updated_at` | DATETIME | no |  | `now()` |  |
| `updated_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |

**Constraints**

- UNIQUE `uq_compliance_configs_organization_id` (`organization_id`)

### `compliance_profiles`

**ComplianceProfile** · `app/models/compliance_config.py`

> Role/membership-type specific compliance profile. Allows different compliance rules for different member groups (e.g., active firefighters vs. administrative members).

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `config_id` | VARCHAR(36) | no | FK |  | → `compliance_configs.id` ON DELETE CASCADE |
| `name` | VARCHAR(100) | no |  |  |  |
| `description` | TEXT | yes |  |  |  |
| `membership_types` | JSON | yes |  |  |  |
| `role_ids` | JSON | yes |  |  |  |
| `compliant_threshold_override` | FLOAT | yes |  |  |  |
| `at_risk_threshold_override` | FLOAT | yes |  |  |  |
| `required_requirement_ids` | JSON | yes |  |  |  |
| `optional_requirement_ids` | JSON | yes |  |  |  |
| `admin_hours_requirements` | JSON | yes |  |  |  |
| `event_count_requirements` | JSON | yes |  |  |  |
| `is_active` | BOOL | no |  | `1` |  |
| `priority` | INTEGER | no |  | `0` |  |
| `created_at` | DATETIME | no |  | `now()` |  |
| `updated_at` | DATETIME | no |  | `now()` |  |

### `compliance_reports`

**ComplianceReport** · `app/models/compliance_config.py`

> Stored compliance reports (auto-generated or manual). Reports are generated, stored as JSON snapshots, and optionally emailed to configured recipients.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `report_type` | VARCHAR(20) | no |  |  |  |
| `period_label` | VARCHAR(50) | no |  |  |  |
| `period_year` | INTEGER | no |  |  |  |
| `period_month` | INTEGER | yes |  |  |  |
| `status` | VARCHAR(20) | no | IDX | `pending` |  |
| `report_data` | JSON | yes |  |  |  |
| `summary` | JSON | yes |  |  |  |
| `emailed_to` | TEXT | yes |  |  |  |
| `emailed_at` | DATETIME | yes |  |  |  |
| `generated_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `generated_at` | DATETIME | no |  | `now()` |  |
| `generation_duration_ms` | INTEGER | yes |  |  |  |
| `error_message` | TEXT | yes |  |  |  |

**Indexes**

- `idx_compliance_reports_org_period` (`organization_id`, `period_year`, `period_month`)
- `idx_compliance_reports_status` (`status`)

### `event_count_reminder_sends`

**EventCountReminderSend** · `app/models/compliance_config.py`

> One quarterly reminder about one event count requirement to one member. The row is the idempotency key (pitfall #36): the sender inserts and commits it before sending, so a rerun or a second worker finds it and sends nothing. ``quarter_start`` is the first day of the requirement's quarter on the department's calendar.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK |  | → `organizations.id` ON DELETE CASCADE |
| `requirement_id` | VARCHAR(36) | no |  |  |  |
| `quarter_start` | DATE | no |  |  |  |
| `recipient_key` | VARCHAR(36) | no |  |  |  |
| `status` | VARCHAR(10) | no |  | `claimed` |  |
| `sent_at` | DATETIME | yes |  |  |  |
| `created_at` | DATETIME | yes |  | `now()` |  |

**Constraints**

- UNIQUE `uq_event_count_reminder_send` (`organization_id`, `requirement_id`, `quarter_start`, `recipient_key`)

### `monthly_training_email_sends`

**MonthlyTrainingEmailSend** · `app/models/compliance_config.py`

> One monthly training email to one recipient for one period. The row is the idempotency key: the sender inserts and commits it before sending, so a second worker or a rerun finds it and sends nothing (at most once, pitfall #36). The officer report also writes a department-level row (``kind="officer_snapshot"``, ``recipient_key="org"``) whose ``summary`` holds the ids out of compliance, for next month's "back in compliance".

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK |  | → `organizations.id` ON DELETE CASCADE |
| `kind` | VARCHAR(40) | no |  |  |  |
| `period` | VARCHAR(7) | no |  |  |  |
| `recipient_key` | VARCHAR(36) | no |  |  |  |
| `status` | VARCHAR(10) | no |  | `claimed` |  |
| `sent_at` | DATETIME | yes |  |  |  |
| `summary` | JSON | yes |  |  |  |
| `created_at` | DATETIME | yes |  | `now()` |  |

**Constraints**

- UNIQUE `uq_monthly_training_email_send` (`organization_id`, `kind`, `period`, `recipient_key`)

## Consent

### `user_consents`

**UserConsent** · `app/models/consent.py`

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `user_id` | VARCHAR(36) | no | FK, UQ-IDX |  | → `users.id` ON DELETE CASCADE |
| `consent_type` | ENUM(`photo_use`, `public_roster_listing`, `sms_notifications`) | no |  |  |  |
| `granted` | BOOL | no |  | `false` |  |
| `created_at` | DATETIME | no |  | `now()` |  |
| `updated_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- UNIQUE `idx_user_consent_unique` (`user_id`, `consent_type`)
- `ix_user_consents_organization_id` (`organization_id`)

## Crr

### `crr_activities`

**CrrActivity** · `app/models/crr.py`

> One CRR activity a department carried out: a log entry, or an activity recorded against an outreach event. Location is kept in two tiers (owner decisions, 2026-11-21/22). ZIP, city, state and county are plain, because reporting by area reads them and they are kept for audit. The street address, the resident's name, phone and email, and the notes are encrypted at rest, are recorded only when the recorder ticks "add resident details", are shown only to holders of ``crr.view_contact``, and are cleared after the department's retention period (``resident_details_cleared_at`` marks that it happened).

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `activity_type_id` | VARCHAR(36) | no | FK, IDX |  | → `crr_activity_types.id` ON DELETE RESTRICT |
| `event_id` | VARCHAR(36) | yes | FK, IDX |  | → `events.id` ON DELETE SET NULL |
| `occurred_at` | DATETIME | no |  |  |  |
| `zip_code` | VARCHAR(10) | yes |  |  |  |
| `city` | VARCHAR(100) | yes |  |  |  |
| `state` | VARCHAR(50) | yes |  |  |  |
| `county` | VARCHAR(100) | yes |  |  |  |
| `street_address` | TEXT | yes |  |  |  |
| `resident_name` | TEXT | yes |  |  |  |
| `resident_phone` | TEXT | yes |  |  |  |
| `resident_email` | TEXT | yes |  |  |  |
| `notes` | TEXT | yes |  |  |  |
| `resident_details_cleared_at` | DATETIME | yes |  |  |  |
| `recorded_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `created_at` | DATETIME | no |  | `now()` |  |
| `updated_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_crr_activities_event` (`event_id`)
- `ix_crr_activities_org_when` (`organization_id`, `occurred_at`)
- `ix_crr_activities_type` (`activity_type_id`)

### `crr_activity_counts`

**CrrActivityCount** · `app/models/crr.py`

> How many of one measure an activity achieved ("3 alarms installed").

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `activity_id` | VARCHAR(36) | no | PK, FK |  | → `crr_activities.id` ON DELETE CASCADE |
| `measure_id` | VARCHAR(36) | no | PK, FK, IDX |  | → `crr_activity_measures.id` ON DELETE RESTRICT |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `quantity` | INTEGER | no |  |  |  |

**Indexes**

- `ix_crr_activity_counts_measure` (`measure_id`)
- `ix_crr_activity_counts_org` (`organization_id`)

**Constraints**

- CHECK `ck_crr_activity_counts_ck_crr_activity_counts_quantity`: `quantity >= 0`

### `crr_activity_measures`

**CrrActivityMeasure** · `app/models/crr.py`

> A count an activity type records, such as "alarms installed". Phase 4's yearly goals are set per measure, which is why a count is a row of its own rather than a label inside the type.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `activity_type_id` | VARCHAR(36) | no | FK |  | → `crr_activity_types.id` ON DELETE CASCADE |
| `code` | VARCHAR(64) | no |  |  |  |
| `label` | VARCHAR(120) | no |  |  |  |
| `is_active` | BOOL | no |  | `1` |  |
| `sort_order` | INTEGER | no |  | `0` |  |
| `created_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_crr_activity_measures_org` (`organization_id`)

**Constraints**

- UNIQUE `uq_crr_activity_measures_code` (`activity_type_id`, `code`)

### `crr_activity_members`

**CrrActivityMember** · `app/models/crr.py`

> A member who carried out an activity, and for how long. The minutes are what Admin Hours is credited from, for a log entry only: an activity recorded against an event credits nothing, because the event's own attendance already does (owner decision, 2026-11-22).

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `activity_id` | VARCHAR(36) | no | PK, FK |  | → `crr_activities.id` ON DELETE CASCADE |
| `user_id` | VARCHAR(36) | no | PK, FK, IDX |  | → `users.id` ON DELETE CASCADE |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `minutes` | INTEGER | no |  |  |  |

**Indexes**

- `ix_crr_activity_members_org` (`organization_id`)
- `ix_crr_activity_members_user` (`user_id`)

**Constraints**

- CHECK `ck_crr_activity_members_ck_crr_activity_members_minutes`: `minutes >= 0 AND minutes <= 1440`

### `crr_activity_tags`

**CrrActivityTag** · `app/models/crr.py`

> A risk or population an activity was tagged with, copied from its type's defaults when recorded and changeable afterwards.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `activity_id` | VARCHAR(36) | no | PK, FK |  | → `crr_activities.id` ON DELETE CASCADE |
| `tag_id` | VARCHAR(36) | no | PK, FK, IDX |  | → `crr_tags.id` ON DELETE RESTRICT |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |

**Indexes**

- `ix_crr_activity_tags_org` (`organization_id`)
- `ix_crr_activity_tags_tag` (`tag_id`)

### `crr_activity_type_tags`

**CrrActivityTypeTag** · `app/models/crr.py`

> A tag an activity type carries by default. An activity copies its type's tags when it is recorded and can change them there, so editing a type's defaults never rewrites what was recorded.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `activity_type_id` | VARCHAR(36) | no | PK, FK |  | → `crr_activity_types.id` ON DELETE CASCADE |
| `tag_id` | VARCHAR(36) | no | PK, FK, IDX |  | → `crr_tags.id` ON DELETE CASCADE |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |

**Indexes**

- `ix_crr_activity_type_tags_org` (`organization_id`)
- `ix_crr_activity_type_tags_tag` (`tag_id`)

### `crr_activity_types`

**CrrActivityType** · `app/models/crr.py`

> A kind of CRR activity a department records.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `code` | VARCHAR(64) | no |  |  |  |
| `name` | VARCHAR(120) | no |  |  |  |
| `description` | TEXT | yes |  |  |  |
| `is_system` | BOOL | no |  | `0` |  |
| `is_active` | BOOL | no |  | `1` |  |
| `sort_order` | INTEGER | no |  | `0` |  |
| `admin_hours_category_id` | VARCHAR(36) | yes | FK |  | → `admin_hours_categories.id` ON DELETE SET NULL |
| `created_at` | DATETIME | no |  | `now()` |  |
| `updated_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_crr_activity_types_org` (`organization_id`, `is_active`)

**Constraints**

- UNIQUE `uq_crr_activity_types_code` (`organization_id`, `code`)

### `crr_tags`

**CrrTag** · `app/models/crr.py`

> A risk or a priority population an activity can be tagged with.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK |  | → `organizations.id` ON DELETE CASCADE |
| `kind` | VARCHAR(20) | no |  |  |  |
| `code` | VARCHAR(64) | no |  |  |  |
| `label` | VARCHAR(120) | no |  |  |  |
| `is_system` | BOOL | no |  | `0` |  |
| `is_active` | BOOL | no |  | `1` |  |
| `sort_order` | INTEGER | no |  | `0` |  |
| `created_at` | DATETIME | no |  | `now()` |  |

**Constraints**

- UNIQUE `uq_crr_tags_code` (`organization_id`, `kind`, `code`)

## Directory_Account

### `directory_account_provisions`

**DirectoryAccountProvision** · `app/models/directory_account.py`

> A member's directory account, as The Logbook created or found it

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `user_id` | VARCHAR(36) | no | FK, UQ-IDX |  | → `users.id` ON DELETE CASCADE |
| `provider` | VARCHAR(20) | no |  | `google` |  |
| `primary_email` | TEXT | no |  |  |  |
| `status` | VARCHAR(20) | no |  | `'pending'` |  |
| `external_user_id` | VARCHAR(64) | yes |  |  |  |
| `credentials_sent` | BOOL | no |  | `0` |  |
| `pending_groups` | JSON | yes |  |  |  |
| `pending_group_removals` | JSON | yes |  |  |  |
| `license_pending` | BOOL | no |  | `0` |  |
| `managed_on_premises` | BOOL | no |  | `0` |  |
| `last_error` | TEXT | yes |  |  |  |
| `attempts` | INTEGER | no |  | `0` |  |
| `last_attempt_at` | DATETIME | yes |  |  |  |
| `suspension_wanted` | BOOL | no |  | `0` |  |
| `suspension_settled` | BOOL | no |  | `1` |  |
| `suspended_by_logbook` | BOOL | no |  | `0` |  |
| `suspended_at` | DATETIME | yes |  |  |  |
| `suspension_error` | TEXT | yes |  |  |  |
| `suspension_requested_at` | DATETIME | yes |  |  |  |
| `name_pending` | BOOL | no |  | `0` |  |
| `long_suspended_since` | DATETIME | yes |  |  |  |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `ix_directory_account_provisions_org` (`organization_id`)
- UNIQUE `ix_directory_account_provisions_user` (`user_id`)

## Documents

### `document_folders`

**DocumentFolder** · `app/models/document.py`

> Document Folder model Represents a folder for organizing documents. Supports nested folders via parent_id.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `name` | VARCHAR(255) | no |  |  |  |
| `slug` | VARCHAR(100) | yes |  |  |  |
| `description` | TEXT | yes |  |  |  |
| `color` | VARCHAR(20) | yes |  | `'#3B82F6'` |  |
| `icon` | VARCHAR(50) | yes |  | `'folder'` |  |
| `is_system` | BOOL | no |  | `0` |  |
| `sort_order` | INTEGER | no |  | `0` |  |
| `parent_id` | VARCHAR(36) | yes | FK, IDX |  | → `document_folders.id` ON DELETE CASCADE |
| `visibility` | ENUM(`organization`, `leadership`, `owner`) | no |  | `organization` |  |
| `owner_user_id` | VARCHAR(36) | yes | FK, IDX |  | → `users.id` ON DELETE SET NULL |
| `allowed_roles` | JSON | yes |  |  |  |
| `required_permissions` | JSON | yes |  |  |  |
| `admin_only_confirmed_at` | DATETIME | yes |  |  |  |
| `admin_only_confirmed_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE RESTRICT |

**Indexes**

- `idx_doc_folders_org` (`organization_id`)
- `idx_doc_folders_org_slug` (`organization_id`, `slug`)
- `idx_doc_folders_owner` (`owner_user_id`)
- `idx_doc_folders_parent` (`parent_id`)
- `idx_doc_folders_parent_slug` (`parent_id`, `slug`)

### `documents`

**Document** · `app/models/document.py`

> Document model Represents a file uploaded or generated in the document management system.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `folder_id` | VARCHAR(36) | yes | FK, IDX |  | → `document_folders.id` ON DELETE SET NULL |
| `name` | VARCHAR(255) | no |  |  |  |
| `description` | TEXT | yes |  |  |  |
| `file_name` | VARCHAR(255) | yes |  |  |  |
| `file_path` | VARCHAR(500) | yes |  |  |  |
| `file_size` | BIGINT | yes |  | `0` |  |
| `file_type` | VARCHAR(100) | yes |  |  |  |
| `document_type` | ENUM(`uploaded`, `generated`) | no |  | `uploaded` |  |
| `status` | ENUM(`active`, `archived`) | no |  | `active` |  |
| `content_html` | LONGTEXT | yes |  |  |  |
| `source_type` | VARCHAR(50) | yes | IDX |  |  |
| `source_id` | VARCHAR(36) | yes |  |  |  |
| `under_correction_since` | DATETIME | yes |  |  |  |
| `version` | INTEGER | yes |  | `1` |  |
| `tags` | TEXT | yes |  |  |  |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |
| `uploaded_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE RESTRICT |

**Indexes**

- `idx_documents_folder` (`folder_id`)
- `idx_documents_org_status` (`organization_id`, `status`)
- `ix_documents_source` (`source_type`, `source_id`)

## Elections

### `ballot_send_jobs`

**BallotSendJob** · `app/models/election.py`

> One request to email ballots, run in the background. A department-sized send takes longer than any HTTP client or proxy will wait, so the request only records this row and returns; the send runs after the response and writes its outcome here for the page to poll. The row lives in the database rather than Redis so a poll answered by a different uvicorn worker sees it, and so it outlives a restart that interrupts the send. A queued or running row also blocks a second send for the same election: two overlapping sends mail every member twice, and each writes the election's record of who was sent a ballot from what it read when it started, so whichever finishes last overwrites the other's.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `election_id` | VARCHAR(36) | no | FK, IDX |  | → `elections.id` ON DELETE CASCADE |
| `requested_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `kind` | VARCHAR(20) | no |  | `ballots` |  |
| `status` | VARCHAR(20) | no |  | `queued` |  |
| `success` | BOOL | yes |  |  |  |
| `recipients_count` | INTEGER | no |  | `0` |  |
| `failed_count` | INTEGER | no |  | `0` |  |
| `skipped_count` | INTEGER | no |  | `0` |  |
| `skipped_details` | JSON | yes |  |  |  |
| `message` | TEXT | yes |  |  |  |
| `error` | TEXT | yes |  |  |  |
| `created_at` | DATETIME | no |  | `now()` |  |
| `started_at` | DATETIME | yes |  |  |  |
| `finished_at` | DATETIME | yes |  |  |  |

**Indexes**

- `ix_ballot_send_jobs_election_status` (`election_id`, `status`)
- `ix_ballot_send_jobs_organization_id` (`organization_id`)

### `candidates`

**Candidate** · `app/models/election.py`

> Candidate model for election candidates Can represent existing members or write-in candidates.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `election_id` | VARCHAR(36) | no | FK, IDX |  | → `elections.id` ON DELETE CASCADE |
| `user_id` | VARCHAR(36) | yes | FK, IDX |  | → `users.id` ON DELETE SET NULL |
| `name` | VARCHAR(200) | no |  |  |  |
| `position` | VARCHAR(100) | yes | IDX |  |  |
| `statement` | TEXT | yes |  |  |  |
| `photo_url` | VARCHAR(500) | yes |  |  |  |
| `nomination_date` | DATETIME | no |  | `now()` |  |
| `nominated_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `accepted` | BOOL | no |  | `True` |  |
| `accepted_on_behalf_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `accepted_on_behalf_at` | DATETIME | yes |  |  |  |
| `is_write_in` | BOOL | no |  | `False` |  |
| `merged_into_candidate_id` | VARCHAR(36) | yes |  |  |  |
| `display_order` | INTEGER | no |  | `0` |  |
| `created_at` | DATETIME | no |  | `now()` |  |
| `updated_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_candidates_election_id` (`election_id`)
- `ix_candidates_position` (`position`)
- `ix_candidates_user_id` (`user_id`)

**Constraints**

- UNIQUE `uq_candidates_election_user_position` (`election_id`, `user_id`, `position`)

### `elections`

**Election** · `app/models/election.py`

> Election model for managing elections within an organization Supports various election types including officer elections, board elections, and general voting.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `title` | VARCHAR(200) | no |  |  |  |
| `description` | TEXT | yes |  |  |  |
| `election_type` | VARCHAR(50) | no |  | `'general'` |  |
| `positions` | JSON | yes |  |  |  |
| `ballot_items` | JSON | yes |  |  |  |
| `position_eligibility` | JSON | yes |  |  |  |
| `eligibility_rules` | JSON | yes |  |  |  |
| `eligibility_override_reason` | TEXT | yes |  |  |  |
| `meeting_kind` | VARCHAR(20) | no |  | `regular` |  |
| `email_sent` | BOOL | no |  | `0` |  |
| `email_sent_at` | DATETIME | yes |  |  |  |
| `email_recipients` | JSON | yes |  |  |  |
| `email_skipped_details` | JSON | yes |  |  |  |
| `meeting_date` | DATETIME | yes |  |  |  |
| `meeting_id` | VARCHAR(36) | yes | FK |  | → `meetings.id` ON DELETE SET NULL |
| `event_id` | VARCHAR(36) | yes | FK |  | → `events.id` ON DELETE SET NULL |
| `start_date` | DATETIME | no | IDX |  |  |
| `end_date` | DATETIME | no |  |  |  |
| `auto_open` | BOOL | no |  | `0` |  |
| `reminder_hours_before_close` | INTEGER | yes |  |  |  |
| `reminder_sent_at` | DATETIME | yes |  |  |  |
| `nomination_deadline` | DATETIME | yes |  |  |  |
| `nominations_closed_at` | DATETIME | yes |  |  |  |
| `closed_at` | DATETIME | yes |  |  |  |
| `closed_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `status` | ENUM(`draft`, `nominations`, `open`, `closed`, `cancelled`) | no | IDX | `'draft'` |  |
| `anonymous_voting` | BOOL | no |  | `True` |  |
| `allow_write_ins` | BOOL | no |  | `False` |  |
| `max_votes_per_position` | INTEGER | no |  | `1` |  |
| `seats_per_position` | INTEGER | no |  | `1` |  |
| `results_visible_immediately` | BOOL | no |  | `False` |  |
| `eligible_voters` | JSON | yes |  |  |  |
| `voting_method` | VARCHAR(50) | no |  | `simple_majority` |  |
| `victory_condition` | VARCHAR(50) | no |  | `most_votes` |  |
| `victory_threshold` | INTEGER | yes |  |  |  |
| `victory_percentage` | INTEGER | yes |  |  |  |
| `tie_policy` | VARCHAR(20) | no |  | `co_winners` |  |
| `rcv_last_place_tie` | VARCHAR(20) | no |  | `earlier_rounds` |  |
| `eligible_roster_snapshot` | JSON | yes |  |  |  |
| `enable_runoffs` | BOOL | no |  | `0` |  |
| `runoff_type` | VARCHAR(50) | no |  | `top_two` |  |
| `max_runoff_rounds` | INTEGER | no |  | `3` |  |
| `is_runoff` | BOOL | no |  | `0` |  |
| `parent_election_id` | VARCHAR(36) | yes | FK |  | → `elections.id` ON DELETE RESTRICT |
| `runoff_round` | INTEGER | no |  | `0` |  |
| `voter_anonymity_salt` | VARCHAR(64) | yes |  |  |  |
| `attendees` | JSON | yes |  |  |  |
| `voter_overrides` | JSON | yes |  |  |  |
| `proxy_authorizations` | JSON | yes |  |  |  |
| `quorum_type` | VARCHAR(20) | no |  | `none` |  |
| `quorum_value` | INTEGER | yes |  |  |  |
| `last_chain_hash` | VARCHAR(64) | yes |  |  |  |
| `results_revisions` | JSON | yes |  |  |  |
| `rollback_history` | JSON | yes |  |  |  |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `created_at` | DATETIME | no |  | `now()` |  |
| `updated_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_elections_dates` (`start_date`, `end_date`)
- `ix_elections_organization_id` (`organization_id`)
- `ix_elections_status` (`status`)

### `manual_ballot_attestations`

**ManualBallotAttestation** · `app/models/election.py`

> One officer's confirmation that a paper-tally batch matches the physical count. The unique constraint makes double-attestation by the same officer impossible at the DB level.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `batch_id` | VARCHAR(36) | no | FK |  | → `manual_ballot_batches.id` ON DELETE CASCADE |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `attested_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `attested_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_manual_ballot_attestations_organization_id` (`organization_id`)

**Constraints**

- UNIQUE `uq_batch_attester` (`batch_id`, `attested_by`)

### `manual_ballot_batches`

**ManualBallotBatch** · `app/models/election.py`

> One paper-tally entry — the set of manual votes sharing a batch id. The batch is the unit of officer attestation: when the organization requires N attestations, the batch starts ``pending`` and its votes are excluded from results and stats until N distinct officers (other than the recording officer) confirm the counts. ``voided`` mirrors the soft-deleted votes of a corrected batch.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `election_id` | VARCHAR(36) | no | FK, IDX |  | → `elections.id` ON DELETE CASCADE |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `recorded_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `notes` | TEXT | yes |  |  |  |
| `status` | VARCHAR(20) | no |  | `pending` |  |
| `required_attestations` | INTEGER | no |  | `0` |  |
| `ballots_cast` | INTEGER | yes |  |  |  |
| `over_count_override` | BOOL | no |  | `0` |  |
| `created_at` | DATETIME | no |  | `now()` |  |
| `confirmed_at` | DATETIME | yes |  |  |  |
| `voided_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `voided_at` | DATETIME | yes |  |  |  |
| `void_reason` | TEXT | yes |  |  |  |
| `client_batch_key` | VARCHAR(64) | yes |  |  |  |

**Indexes**

- `ix_manual_ballot_batches_election_id` (`election_id`)
- `ix_manual_ballot_batches_organization_id` (`organization_id`)

**Constraints**

- UNIQUE `uq_manual_ballot_batches_client_key` (`election_id`, `client_batch_key`)

### `saved_ballot_templates`

**SavedBallotTemplate** · `app/models/election.py`

> Organization-scoped, reusable snapshot of a structured ballot. Templates contain configuration only: never candidates, voter rosters, votes, tokens, attendance, or election lifecycle state.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `name` | VARCHAR(200) | no |  |  |  |
| `name_key` | VARCHAR(64) | no |  |  |  |
| `description` | TEXT | yes |  |  |  |
| `ballot_items` | JSON | no |  |  |  |
| `voting_method` | VARCHAR(50) | no |  | `'simple_majority'` |  |
| `allow_write_ins` | BOOL | no |  | `False` |  |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `created_at` | DATETIME | no |  | `now()` |  |
| `updated_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_saved_ballot_templates_org` (`organization_id`)

**Constraints**

- UNIQUE `uq_saved_ballot_template_org_name_key` (`organization_id`, `name_key`)

### `votes`

**Vote** · `app/models/election.py`

> Vote model for recording votes Supports both anonymous and non-anonymous voting.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `election_id` | VARCHAR(36) | no | FK, IDX |  | → `elections.id` ON DELETE CASCADE |
| `candidate_id` | VARCHAR(36) | no | FK, IDX |  | → `candidates.id` ON DELETE CASCADE |
| `voter_id` | VARCHAR(36) | yes | FK, IDX |  | → `users.id` ON DELETE SET NULL |
| `voter_hash` | VARCHAR(64) | yes | IDX |  |  |
| `position` | VARCHAR(100) | yes |  |  |  |
| `vote_rank` | INTEGER | yes |  |  |  |
| `voted_at` | DATETIME | no |  | `now()` |  |
| `vote_signature` | VARCHAR(128) | yes |  |  |  |
| `signing_key_id` | VARCHAR(16) | yes |  |  |  |
| `vote_dedup_hash` | VARCHAR(64) | yes | UQ |  |  |
| `chain_hash` | VARCHAR(64) | yes |  |  |  |
| `receipt_hash` | VARCHAR(64) | yes |  |  |  |
| `is_test` | BOOL | no |  | `0` |  |
| `is_manual` | BOOL | no |  | `0` |  |
| `recorded_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `manual_batch_id` | VARCHAR(36) | yes | IDX |  |  |
| `paper_ballot_id` | VARCHAR(36) | yes |  |  |  |
| `is_proxy_vote` | BOOL | no | IDX | `0` |  |
| `proxy_voter_id` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `proxy_authorization_id` | VARCHAR(36) | yes |  |  |  |
| `proxy_delegating_user_id` | VARCHAR(36) | yes |  |  |  |
| `ip_address` | VARCHAR(45) | yes |  |  |  |
| `user_agent` | VARCHAR(500) | yes |  |  |  |
| `deleted_at` | DATETIME | yes | IDX |  |  |
| `deleted_by` | VARCHAR(36) | yes |  |  |  |
| `deletion_reason` | TEXT | yes |  |  |  |

**Indexes**

- `ix_votes_candidate_id` (`candidate_id`)
- `ix_votes_deleted_at` (`deleted_at`)
- `ix_votes_election_id` (`election_id`)
- `ix_votes_is_proxy_vote` (`is_proxy_vote`)
- `ix_votes_manual_batch_id` (`manual_batch_id`)
- `ix_votes_voter_hash` (`voter_hash`)
- `ix_votes_voter_id` (`voter_id`)

**Constraints**

- UNIQUE `uq_votes_vote_dedup_hash` (`vote_dedup_hash`)

### `voting_tokens`

**VotingToken** · `app/models/election.py`

> Voting token model for secure anonymous ballot access Each eligible voter receives a unique high-entropy token via email to access their ballot. Only the token's SHA-256 is stored (ELEC-5) — the raw value exists solely in the emailed link, so database read access never yields a live ballot credential. The token ensures anonymous voting while preventing duplicate votes.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `election_id` | VARCHAR(36) | no | FK, IDX |  | → `elections.id` ON DELETE CASCADE |
| `token` | VARCHAR(128) | no | UQ |  |  |
| `voter_hash` | VARCHAR(64) | no | IDX |  |  |
| `user_id` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `created_at` | DATETIME | no |  | `now()` |  |
| `expires_at` | DATETIME | no |  |  |  |
| `used` | BOOL | no |  | `0` |  |
| `used_at` | DATETIME | yes |  |  |  |
| `is_test` | BOOL | no |  | `0` |  |
| `eligible_item_ids` | JSON | yes |  |  |  |
| `eligible_positions` | JSON | yes |  |  |  |
| `first_accessed_at` | DATETIME | yes |  |  |  |
| `access_count` | INTEGER | no |  | `0` |  |
| `superseded_at` | DATETIME | yes |  |  |  |
| `positions_voted` | JSON | yes |  |  |  |

**Indexes**

- `ix_voting_tokens_election_id` (`election_id`)
- `ix_voting_tokens_organization_id` (`organization_id`)
- `ix_voting_tokens_voter_hash` (`voter_hash`)

**Constraints**

- UNIQUE `uq_voting_tokens_token` (`token`)

## Email Templates

### `email_attachments`

**EmailAttachment** · `app/models/email_template.py`

> Stored attachment that can be included with email templates. Files are stored in the configured file storage (MinIO/S3).

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `template_id` | VARCHAR(36) | no | FK, IDX |  | → `email_templates.id` ON DELETE CASCADE |
| `filename` | VARCHAR(255) | no |  |  |  |
| `content_type` | VARCHAR(100) | no |  |  |  |
| `file_size` | VARCHAR(20) | yes |  |  |  |
| `storage_path` | VARCHAR(500) | no |  |  |  |
| `created_at` | DATETIME | no |  | `now()` |  |
| `uploaded_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |

**Indexes**

- `ix_email_attachments_template_id` (`template_id`)

### `email_template_backups`

**EmailTemplateBackup** · `app/models/email_template.py`

> A template as it stood before a release reset it to the shipped default. Written by migration ``15c5bc7700aa``, which moved every stored template onto the solid-tab design, including ones a department had edited. What a department wrote is not thrown away: each reset row's previous content is copied here first, so it can be read back or restored by hand, and the migration's downgrade restores from it. ``template_id`` is SET NULL rather than CASCADE so a backup outlives the template it came from: deleting a template is exactly when somebody may want to see what it said. ``organization_id`` cascades, because a backup has no meaning once its department is gone.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `template_id` | VARCHAR(36) | yes | FK, IDX |  | → `email_templates.id` ON DELETE SET NULL |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `template_type` | VARCHAR(64) | no |  |  |  |
| `name` | VARCHAR(255) | yes |  |  |  |
| `subject` | VARCHAR(500) | yes |  |  |  |
| `html_body` | TEXT | yes |  |  |  |
| `text_body` | TEXT | yes |  |  |  |
| `css_styles` | TEXT | yes |  |  |  |
| `footer_key` | VARCHAR(32) | yes |  |  |  |
| `header_accent` | VARCHAR(7) | yes |  |  |  |
| `status_chip` | VARCHAR(40) | yes |  |  |  |
| `layout` | VARCHAR(16) | yes |  |  |  |
| `reason` | VARCHAR(64) | no |  |  |  |
| `created_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_email_template_backups_organization_id` (`organization_id`)
- `ix_email_template_backups_template_id` (`template_id`)

### `email_templates`

**EmailTemplate** · `app/models/email_template.py`

> Configurable email template stored in the database. Admins can edit subject, body (HTML), and CSS styles. Templates support variable interpolation using {{variable_name}} syntax.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `template_type` | ENUM(`welcome`, `password_reset`, `event_cancellation`, `event_reminder`, `training_approval`, `ballot_notification`, `member_dropped`, `inventory_change`, `cert_expiration`, `post_event_validation`, `post_shift_validation`, `property_return_reminder`, `inactivity_warning`, `election_report`, `ballot_eligibility_summary`, `election_rollback`, `election_deleted`, `member_archived`, `event_request_status`, `it_password_notification`, `duplicate_application`, `series_end_reminder`, `shift_decline`, `shift_assignment`, `shift_reminder`, `storefront_order_confirmation`, `storefront_new_order_admin`, `storefront_order_update`, `storefront_order_cancelled`, `storefront_payment_reminder`, `storefront_payment_received`, `storefront_window_open`, `storefront_window_closing`, `storefront_window_closed`, `storefront_vendor_order_placed`, `application_withdrawn`, `suggestion_submitted`, `equipment_request_update`, `inventory_request_submitted`, `external_course_match`, `training_record_voided`, `training_record_changed`, `event_waitlist_promotion`, `application_step_completed`, `application_status_link`, `application_going_inactive`, `application_follow_up_form`, `application_contact_changed`, `application_follow_up_reminder`, `application_follow_up_submitted`, `application_assigned`, `application_needs_attention`, `evaluation_step_waiting`, `evaluation_deadline_reminder`, `evaluation_overdue`, `evaluation_finalized`, `evaluation_deleted`, `evaluation_amended`, `evaluation_response`, `application_interview_requested`, `session_waiver_requested`, `session_waiver_decided`, `session_waiver_withdrawn`, `meeting_waiver_requested`, `meeting_waiver_decided`, `meeting_waiver_withdrawn`, `shift_evaluation_preceptor_link`, `election_nominations_open`, `election_nominated`, `election_nomination_accepted_for_you`, `election_proxy_authorized`, `pre_meeting_package`, `minutes_circulated`, `minutes_action_items`, `minutes_action_item_reminder`, `minutes_open_items_digest`, `meeting_action_item_reminder`, `leave_of_absence_notice`, `leave_ending_reminder`, `leave_ending_officer_notice`, `open_ended_leave_digest`, `leave_request_submitted`, `leave_request_denied`, `leave_request_for_member`, `leave_request_update`, `leave_request_reminder`, `leave_request_escalation`, `leave_ended_early`, `leave_cover_named`, `leave_cover_cleared`, `leave_cover_ended`, `guest_headcount_reminder`, `outreach_feedback_received`, `outreach_feedback_reminder`, `program_requirement_reopened`, `training_approval_reminder`, `screening_scheduled`, `application_recruitment_paused`, `application_recruitment_reopened`, `screening_appointment_reminder`, `screening_expiry_reminder`, `screening_appointment_day_of`, `medical_clearance_digest`, `event_request_status_link`, `outreach_unfilled_roles`, `custom`) | no |  |  |  |
| `single_type` | VARCHAR(64) | yes |  | server default |  |
| `name` | VARCHAR(255) | no |  |  |  |
| `description` | TEXT | yes |  |  |  |
| `subject` | VARCHAR(500) | no |  |  |  |
| `html_body` | TEXT | no |  |  |  |
| `text_body` | TEXT | yes |  |  |  |
| `css_styles` | TEXT | yes |  |  |  |
| `footer_key` | VARCHAR(32) | yes |  |  |  |
| `header_accent` | VARCHAR(7) | yes |  |  |  |
| `status_chip` | VARCHAR(40) | yes |  |  |  |
| `layout` | VARCHAR(16) | yes |  |  |  |
| `is_active` | BOOL | no |  | `1` |  |
| `allow_attachments` | BOOL | no |  | `0` |  |
| `default_cc` | JSON | yes |  |  |  |
| `default_bcc` | JSON | yes |  |  |  |
| `default_cc_position_ids` | JSON | yes |  |  |  |
| `available_variables` | JSON | yes |  | `list()` |  |
| `created_at` | DATETIME | no |  | `now()` |  |
| `updated_at` | DATETIME | no |  | `now()` |  |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `updated_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |

**Indexes**

- `idx_email_template_org_type` (`organization_id`, `template_type`)

**Constraints**

- UNIQUE `uq_email_templates_org_single_type` (`organization_id`, `single_type`)

### `message_history`

**MessageHistory** · `app/models/email_template.py`

> Log of every email sent by the application. Each row represents a single send attempt (one per recipient). Populated automatically by ``EmailService.send_email()``.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | yes | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `to_email` | TEXT | no |  |  |  |
| `recipient_fingerprints` | JSON | yes |  |  |  |
| `cc_emails` | TEXT | yes |  |  |  |
| `bcc_emails` | TEXT | yes |  |  |  |
| `recipient_user_ids` | JSON | yes |  |  |  |
| `failed_user_ids` | JSON | yes |  |  |  |
| `subject` | VARCHAR(500) | no |  |  |  |
| `template_type` | VARCHAR(50) | yes |  |  |  |
| `status` | ENUM(`sent`, `failed`) | no | IDX | `sent` |  |
| `error_message` | TEXT | yes |  |  |  |
| `recipient_count` | INTEGER | no |  | `1` |  |
| `sent_at` | DATETIME | no |  | `now()` |  |
| `sent_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |

**Indexes**

- `idx_message_history_org` (`organization_id`, `sent_at`)
- `idx_message_history_status` (`status`, `sent_at`)

### `scheduled_emails`

**ScheduledEmail** · `app/models/email_template.py`

> An email scheduled to be sent at a future date/time. Processed by the ``process_scheduled_emails`` scheduled task which runs every 5 minutes.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `template_id` | VARCHAR(36) | yes | FK |  | → `email_templates.id` ON DELETE SET NULL |
| `template_type` | ENUM(`welcome`, `password_reset`, `event_cancellation`, `event_reminder`, `training_approval`, `ballot_notification`, `member_dropped`, `inventory_change`, `cert_expiration`, `post_event_validation`, `post_shift_validation`, `property_return_reminder`, `inactivity_warning`, `election_report`, `ballot_eligibility_summary`, `election_rollback`, `election_deleted`, `member_archived`, `event_request_status`, `it_password_notification`, `duplicate_application`, `series_end_reminder`, `shift_decline`, `shift_assignment`, `shift_reminder`, `storefront_order_confirmation`, `storefront_new_order_admin`, `storefront_order_update`, `storefront_order_cancelled`, `storefront_payment_reminder`, `storefront_payment_received`, `storefront_window_open`, `storefront_window_closing`, `storefront_window_closed`, `storefront_vendor_order_placed`, `application_withdrawn`, `suggestion_submitted`, `equipment_request_update`, `inventory_request_submitted`, `external_course_match`, `training_record_voided`, `training_record_changed`, `event_waitlist_promotion`, `application_step_completed`, `application_status_link`, `application_going_inactive`, `application_follow_up_form`, `application_contact_changed`, `application_follow_up_reminder`, `application_follow_up_submitted`, `application_assigned`, `application_needs_attention`, `evaluation_step_waiting`, `evaluation_deadline_reminder`, `evaluation_overdue`, `evaluation_finalized`, `evaluation_deleted`, `evaluation_amended`, `evaluation_response`, `application_interview_requested`, `session_waiver_requested`, `session_waiver_decided`, `session_waiver_withdrawn`, `meeting_waiver_requested`, `meeting_waiver_decided`, `meeting_waiver_withdrawn`, `shift_evaluation_preceptor_link`, `election_nominations_open`, `election_nominated`, `election_nomination_accepted_for_you`, `election_proxy_authorized`, `pre_meeting_package`, `minutes_circulated`, `minutes_action_items`, `minutes_action_item_reminder`, `minutes_open_items_digest`, `meeting_action_item_reminder`, `leave_of_absence_notice`, `leave_ending_reminder`, `leave_ending_officer_notice`, `open_ended_leave_digest`, `leave_request_submitted`, `leave_request_denied`, `leave_request_for_member`, `leave_request_update`, `leave_request_reminder`, `leave_request_escalation`, `leave_ended_early`, `leave_cover_named`, `leave_cover_cleared`, `leave_cover_ended`, `guest_headcount_reminder`, `outreach_feedback_received`, `outreach_feedback_reminder`, `program_requirement_reopened`, `training_approval_reminder`, `screening_scheduled`, `application_recruitment_paused`, `application_recruitment_reopened`, `screening_appointment_reminder`, `screening_expiry_reminder`, `screening_appointment_day_of`, `medical_clearance_digest`, `event_request_status_link`, `outreach_unfilled_roles`, `custom`) | no |  |  |  |
| `to_emails` | TEXT | no |  |  |  |
| `cc_emails` | TEXT | yes |  |  |  |
| `bcc_emails` | TEXT | yes |  |  |  |
| `context` | JSON | no |  | `dict()` |  |
| `scheduled_at` | DATETIME | no |  |  |  |
| `status` | ENUM(`pending`, `sending`, `sent`, `failed`, `cancelled`) | no | IDX | `pending` |  |
| `sent_at` | DATETIME | yes |  |  |  |
| `error_message` | TEXT | yes |  |  |  |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `created_at` | DATETIME | no |  | `now()` |  |
| `updated_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `idx_scheduled_email_org` (`organization_id`, `status`)
- `idx_scheduled_email_status` (`status`, `scheduled_at`)

## Equipment_Check_Occasion

### `equipment_check_occasions`

**EquipmentCheckOccasion** · `app/models/equipment_check_occasion.py`

> A checklist a shift owed, with the revision that applied. ``template_id`` has no foreign key and the name and timing are copied, so deleting a checklist leaves the shifts that owed it on the record. ``check_id`` is filled only at that point: deleting the checklist also clears the check's own link to it, and this keeps the two together.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `shift_id` | VARCHAR(36) | no | FK |  | → `shifts.id` ON DELETE CASCADE |
| `template_id` | VARCHAR(36) | no |  |  |  |
| `template_name` | VARCHAR(200) | no |  |  |  |
| `check_timing` | VARCHAR(30) | no |  |  |  |
| `template_revision` | INTEGER | yes |  |  |  |
| `source` | VARCHAR(30) | no |  |  |  |
| `check_id` | VARCHAR(36) | yes | FK |  | → `shift_equipment_checks.id` ON DELETE SET NULL |
| `recorded_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `ix_equipment_check_occasions_org_template` (`organization_id`, `template_id`)

**Constraints**

- UNIQUE `uq_equipment_check_occasion_shift_template` (`shift_id`, `template_id`)

## Error Logging

### `error_logs`

**ErrorLog** · `app/models/error_log.py`

> Stores application error logs for monitoring

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | IDX |  |  |
| `error_type` | VARCHAR(50) | no |  |  |  |
| `error_message` | TEXT | no |  |  |  |
| `user_message` | TEXT | yes |  |  |  |
| `troubleshooting_steps` | JSON | yes |  | `list()` |  |
| `context` | JSON | yes |  | `dict()` |  |
| `user_id` | VARCHAR(36) | yes |  |  |  |
| `event_id` | VARCHAR(36) | yes |  |  |  |
| `created_at` | DATETIME | yes | IDX | `now()` |  |

**Indexes**

- `ix_error_logs_created` (`created_at`)
- `ix_error_logs_org_type` (`organization_id`, `error_type`)

## Evaluation

### `evaluation_amendments`

**EvaluationAmendment** · `app/models/evaluation.py`

> A finalized evaluation reopened as a new revision, and why. The reason is required and is announced to the member and everyone who signed. Only this record of the amendment is kept; the superseded text is not.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `evaluation_id` | VARCHAR(36) | no | FK |  | → `evaluations.id` ON DELETE CASCADE |
| `from_revision` | INTEGER | no |  |  |  |
| `to_revision` | INTEGER | no |  |  |  |
| `reason` | TEXT(16777215) | no |  |  |  |
| `amended_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `amended_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_evaluation_amendments_org_eval` (`organization_id`, `evaluation_id`)

**Constraints**

- UNIQUE `uq_evaluation_amendments_revision` (`evaluation_id`, `to_revision`)

### `evaluation_deletion_records`

**EvaluationDeletionRecord** · `app/models/evaluation.py`

> The permanent trace of a deleted evaluation. The evaluation row and its content are removed; this row stays on the member's history. ``evaluation_id`` deliberately has no foreign key — the row it named no longer exists. The names are copied at deletion time so the record still reads correctly after a rename or a removed account.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `member_id` | VARCHAR(36) | no | FK |  | → `users.id` ON DELETE RESTRICT |
| `evaluation_id` | VARCHAR(36) | no |  |  |  |
| `period_name` | VARCHAR(150) | yes |  |  |  |
| `period_start` | DATE | no |  |  |  |
| `period_end` | DATE | no |  |  |  |
| `template_name` | VARCHAR(150) | no |  |  |  |
| `evaluator_name` | VARCHAR(200) | yes |  |  |  |
| `was_finalized` | BOOL | no |  | `0` |  |
| `reason` | TEXT(16777215) | no |  |  |  |
| `deleted_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `deleted_by_name` | VARCHAR(200) | no |  |  |  |
| `deleted_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_evaluation_deletion_records_org_member` (`organization_id`, `member_id`)

**Constraints**

- UNIQUE `uq_evaluation_deletion_records_evaluation` (`evaluation_id`)

### `evaluation_documents`

**EvaluationDocument** · `app/models/evaluation.py`

> The finalized PDF of one revision, frozen. Generated once, when the last signature finalizes the revision, and served as that exact file from then on: a layout or logo change afterwards must not alter a signed record. ``file_sha256`` fingerprints the file bytes so a copy can be checked against the original; ``content_hash`` is the hash of the record every signature on the revision attested to, printed on the document. One per revision, so an amendment's new revision gets its own. A member's written response, attached after finalization, is printed in a second document for the same revision (``includes_response``), and the first is kept as it was signed (owner decision 2026-11-02).

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `evaluation_id` | VARCHAR(36) | no | FK |  | → `evaluations.id` ON DELETE CASCADE |
| `revision` | INTEGER | no |  |  |  |
| `file_path` | VARCHAR(500) | no |  |  |  |
| `file_sha256` | VARCHAR(64) | no |  |  |  |
| `content_hash` | VARCHAR(64) | no |  |  |  |
| `size_bytes` | INTEGER | no |  |  |  |
| `includes_response` | BOOL | no |  | `0` |  |
| `created_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_evaluation_documents_org_eval` (`organization_id`, `evaluation_id`)

**Constraints**

- UNIQUE `uq_evaluation_documents_variant` (`evaluation_id`, `revision`, `includes_response`)

### `evaluation_parts`

**EvaluationPart** · `app/models/evaluation.py`

> A block of authored content: the evaluator's ratings and narrative, the member's self-evaluation, or the member's post-finalization response. ``content`` holds the responses keyed by template item, including any score a data block's rule calculated, the score finally given and the written justification when the two differ.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `evaluation_id` | VARCHAR(36) | no | FK |  | → `evaluations.id` ON DELETE CASCADE |
| `revision` | INTEGER | no |  |  |  |
| `kind` | VARCHAR(24) | no |  |  |  |
| `author_id` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `content` | TEXT(16777215) | no |  |  |  |
| `status` | VARCHAR(16) | no |  | `draft` |  |
| `submitted_at` | DATETIME | yes |  |  |  |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `ix_evaluation_parts_org_eval` (`organization_id`, `evaluation_id`)

**Constraints**

- UNIQUE `uq_evaluation_parts_kind` (`evaluation_id`, `revision`, `kind`)

### `evaluation_periods`

**EvaluationPeriod** · `app/models/evaluation.py`

> A review period a manager opens, e.g. "2026 Annual Review". Bulk drafting runs against one period. Each member's own coverage within it is narrower when they joined partway through, separated or were on an approved leave; that is computed per evaluation, not stored here.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `name` | VARCHAR(150) | no |  |  |  |
| `start_date` | DATE | no |  |  |  |
| `end_date` | DATE | no |  |  |  |
| `is_closed` | BOOL | no |  | `0` |  |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `ix_evaluation_periods_org_dates` (`organization_id`, `start_date`)

**Constraints**

- CHECK `ck_evaluation_periods_date_order`: `end_date >= start_date`
- UNIQUE `uq_evaluation_periods_org_name` (`organization_id`, `name`)

### `evaluation_signatures`

**EvaluationSignature** · `app/models/evaluation.py`

> A signature given on one step of one revision. The signer must be signed in; ``signed_name`` is the name they typed and ``intent_confirmed`` their explicit confirmation that typing it is signing. ``content_hash`` is the SHA-256 of the exact content they were shown, and ``ip_address`` / ``user_agent`` record where it was given — together the intent and attribution evidence the ESIGN Act and UETA look for. A member's signature reads as an acknowledgement of receipt, not agreement.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `evaluation_id` | VARCHAR(36) | no | FK |  | → `evaluations.id` ON DELETE CASCADE |
| `revision` | INTEGER | no |  |  |  |
| `step_key` | VARCHAR(50) | no |  |  |  |
| `signer_id` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `signed_name` | VARCHAR(200) | no |  |  |  |
| `disposition` | VARCHAR(20) | no |  |  |  |
| `comment` | TEXT(16777215) | yes |  |  |  |
| `intent_confirmed` | BOOL | no |  | `0` |  |
| `content_hash` | VARCHAR(64) | no |  |  |  |
| `ip_address` | VARCHAR(45) | yes |  |  |  |
| `user_agent` | VARCHAR(512) | yes |  |  |  |
| `signed_at` | DATETIME | no |  |  |  |

**Indexes**

- `ix_evaluation_signatures_org_eval` (`organization_id`, `evaluation_id`)

**Constraints**

- UNIQUE `uq_evaluation_signatures_step` (`evaluation_id`, `revision`, `step_key`)

### `evaluation_steps`

**EvaluationStep** · `app/models/evaluation.py`

> The state of one workflow step on one revision of an evaluation. Copied from the template version's workflow when the evaluation (or an amendment's new revision) starts, with ``due_date`` resolved from the step's offset. ``completed`` is final; nothing moves a step back.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `evaluation_id` | VARCHAR(36) | no | FK |  | → `evaluations.id` ON DELETE CASCADE |
| `revision` | INTEGER | no |  |  |  |
| `step_key` | VARCHAR(50) | no |  |  |  |
| `step_order` | INTEGER | no |  |  |  |
| `step_type` | VARCHAR(30) | no |  |  |  |
| `status` | VARCHAR(16) | no |  | `pending` |  |
| `due_date` | DATE | yes |  |  |  |
| `completed_at` | DATETIME | yes |  |  |  |
| `completed_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `reminder_sent_at` | DATETIME | yes |  |  |  |
| `overdue_notice_sent_at` | DATETIME | yes |  |  |  |
| `flagged_items` | JSON | yes |  |  |  |
| `assignee_id` | VARCHAR(36) | yes | FK, IDX |  | → `users.id` ON DELETE SET NULL |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `ix_evaluation_steps_assignee_id` (`assignee_id`)
- `ix_evaluation_steps_org_due` (`organization_id`, `status`, `due_date`)

**Constraints**

- UNIQUE `uq_evaluation_steps_key` (`evaluation_id`, `revision`, `step_key`)

### `evaluation_template_versions`

**EvaluationTemplateVersion** · `app/models/evaluation.py`

> One version of a template's content and workflow. ``published_at`` NULL is the editable draft; once set, the row is frozen. ``definition`` holds the sections, items, evaluation tools, behavioral anchors, data blocks with their scoring rules, and rank-triggered officer sections; ``workflow`` holds the ordered steps and their deadlines (days after the period ends). Both are written only through the template service, which settles them to one canonical shape on every write (CLAUDE.md pitfall #20).

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `template_id` | VARCHAR(36) | no | FK |  | → `evaluation_templates.id` ON DELETE CASCADE |
| `version_number` | INTEGER | no |  |  |  |
| `definition` | JSON | no |  |  |  |
| `workflow` | JSON | no |  |  |  |
| `published_at` | DATETIME | yes |  |  |  |
| `published_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `ix_evaluation_template_versions_org_template` (`organization_id`, `template_id`)

**Constraints**

- UNIQUE `uq_evaluation_template_versions_number` (`template_id`, `version_number`)

### `evaluation_templates`

**EvaluationTemplate** · `app/models/evaluation.py`

> A department's evaluation form for one kind of member. A template matches members by ``member_class`` and ``member_status`` (see ``app/utils/membership.py``); NULL in either means "any". The content and workflow live on ``EvaluationTemplateVersion`` so that publishing a change never alters an evaluation already started. Retiring a template is ``is_active``; a template whose versions are referenced by an evaluation cannot be deleted (the version foreign key is RESTRICT).

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `name` | VARCHAR(150) | no |  |  |  |
| `description` | TEXT | yes |  |  |  |
| `kind` | VARCHAR(16) | no |  | `annual` |  |
| `member_class` | VARCHAR(20) | yes |  |  |  |
| `member_status` | VARCHAR(20) | yes |  |  |  |
| `is_active` | BOOL | no |  | `1` |  |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `ix_evaluation_templates_org_active` (`organization_id`, `is_active`)

**Constraints**

- UNIQUE `uq_evaluation_templates_org_name` (`organization_id`, `name`)

### `evaluations`

**Evaluation** · `app/models/evaluation.py`

> One member's evaluation for one period. ``period_start`` / ``period_end`` are the nominal dates (the period's, or custom dates for a one-off). ``coverage_start`` / ``coverage_end`` and ``excluded_ranges`` narrow them to the time the member was actually serving: from the first full month after joining, without separations or approved leaves of absence. Data blocks and requirements are measured over that coverage, not the nominal period. The evaluator can never be the member. That rule is enforced by the evaluation service rather than a CHECK constraint: MySQL refuses a CHECK on a column whose foreign key has a referential action, and ``evaluator_id`` must be SET NULL so an evaluator leaving the department does not block their removal.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `member_id` | VARCHAR(36) | no | FK |  | → `users.id` ON DELETE RESTRICT |
| `evaluator_id` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `period_id` | VARCHAR(36) | yes | FK |  | → `evaluation_periods.id` ON DELETE RESTRICT |
| `template_version_id` | VARCHAR(36) | no | FK |  | → `evaluation_template_versions.id` ON DELETE RESTRICT |
| `status` | VARCHAR(20) | no |  | `in_progress` |  |
| `revision` | INTEGER | no |  | `1` |  |
| `period_start` | DATE | no |  |  |  |
| `period_end` | DATE | no |  |  |  |
| `coverage_start` | DATE | yes |  |  |  |
| `coverage_end` | DATE | yes |  |  |  |
| `excluded_ranges` | JSON | yes |  |  |  |
| `includes_officer_sections` | BOOL | no |  | `0` |  |
| `data_snapshot` | TEXT(16777215) | yes |  |  |  |
| `snapshot_taken_at` | DATETIME | yes |  |  |  |
| `finalized_at` | DATETIME | yes |  |  |  |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `ix_evaluations_org_evaluator` (`organization_id`, `evaluator_id`)
- `ix_evaluations_org_member` (`organization_id`, `member_id`)
- `ix_evaluations_org_period` (`organization_id`, `period_id`)
- `ix_evaluations_org_status` (`organization_id`, `status`)

**Constraints**

- CHECK `ck_evaluations_period_order`: `period_end >= period_start`
- UNIQUE `uq_evaluations_member_period` (`member_id`, `period_id`)

## Event Requests

### `event_request_activity`

**EventRequestActivity** · `app/models/event_request.py`

> Audit trail for event request pipeline actions. Records every status change, task completion, note, and action taken on a request.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `request_id` | VARCHAR(36) | no | FK, IDX |  | → `event_requests.id` ON DELETE CASCADE |
| `action` | VARCHAR(100) | no |  |  |  |
| `old_status` | VARCHAR(50) | yes |  |  |  |
| `new_status` | VARCHAR(50) | yes |  |  |  |
| `notes` | TEXT | yes |  |  |  |
| `details` | JSON | yes |  |  |  |
| `performed_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `created_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `idx_event_req_activity_request` (`request_id`)

### `event_request_email_templates`

**EventRequestEmailTemplate** · `app/models/event_request.py`

> Reusable email templates for the event request pipeline. Departments can store common messages (e.g., directions to the station, volunteer signup instructions) and attach them to email triggers or send them manually.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `name` | VARCHAR(200) | no |  |  |  |
| `subject` | VARCHAR(500) | no |  |  |  |
| `body_html` | TEXT | no |  |  |  |
| `body_text` | TEXT | yes |  |  |  |
| `trigger` | VARCHAR(100) | yes |  |  |  |
| `trigger_days_before` | INTEGER | yes |  |  |  |
| `is_active` | BOOL | no |  | `True` |  |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `idx_email_tpl_org` (`organization_id`)

### `event_request_feedback`

**EventRequestFeedback** · `app/models/event_request.py`

> A requester's answers to the department's feedback form, one per request. Sent once a request is Completed, through the requester's status link. The answers themselves are a ``FormSubmission`` of the department's feedback form, so the Forms module's own screens can read them; this row ties that submission to the request. ``request_id`` is unique: the response is final once sent, and the constraint is what makes a second send (a double tap, a retried POST) a refusal rather than a second response (pitfall #36). ``rating`` is the answer to the question the department named as the rating, copied here when the response arrived, so the report's average does not move when the form is later edited or a question removed. A low rating can be marked as followed up by an events manager (``followed_up_at``, ``followed_up_by``, ``follow_up_note``), and the mark cleared again if it was made in error.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `request_id` | VARCHAR(36) | no | FK, UQ |  | → `event_requests.id` ON DELETE CASCADE |
| `form_id` | VARCHAR(36) | yes | FK |  | → `forms.id` ON DELETE SET NULL |
| `form_submission_id` | VARCHAR(36) | yes | FK |  | → `form_submissions.id` ON DELETE SET NULL |
| `rating` | INTEGER | yes |  |  |  |
| `submitted_at` | DATETIME | no |  | `now()` |  |
| `followed_up_at` | DATETIME | yes |  |  |  |
| `followed_up_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `follow_up_note` | TEXT | yes |  |  |  |

**Indexes**

- `idx_event_req_feedback_org_submitted` (`organization_id`, `submitted_at`)

**Constraints**

- UNIQUE `uq_event_request_feedback_request_id` (`request_id`)

### `event_requests`

**EventRequest** · `app/models/event_request.py`

> Public outreach event request. Created when a community member submits a request for the department to host or participate in a public event. Flows through a review pipeline before optionally being converted into an actual Event.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `contact_name` | VARCHAR(255) | no |  |  |  |
| `contact_email` | TEXT | yes |  |  |  |
| `contact_phone` | TEXT | yes |  |  |  |
| `organization_name` | VARCHAR(255) | yes |  |  |  |
| `outreach_type` | VARCHAR(100) | no |  | `'other'` |  |
| `description` | TEXT | no |  |  |  |
| `date_flexibility` | VARCHAR(30) | no |  | `'flexible'` |  |
| `preferred_date_start` | DATE | yes |  |  |  |
| `preferred_date_end` | DATE | yes |  |  |  |
| `preferred_timeframe` | VARCHAR(500) | yes |  |  |  |
| `preferred_time_of_day` | VARCHAR(20) | yes |  | `'flexible'` |  |
| `audience_size` | INTEGER | yes |  |  |  |
| `age_group` | VARCHAR(100) | yes |  |  |  |
| `venue_preference` | VARCHAR(20) | no |  | `'their_location'` |  |
| `venue_address` | TEXT | yes |  |  |  |
| `special_requests` | TEXT | yes |  |  |  |
| `status` | ENUM(`submitted`, `in_progress`, `scheduled`, `postponed`, `completed`, `declined`, `cancelled`) | no | IDX | `'submitted'` |  |
| `assigned_to` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `reviewer_notes` | TEXT | yes |  |  |  |
| `decline_reason` | TEXT | yes |  |  |  |
| `feedback_reminder_sent_at` | DATETIME | yes |  |  |  |
| `event_date` | DATETIME | yes |  |  |  |
| `event_end_date` | DATETIME | yes |  |  |  |
| `volunteer_setup_minutes` | INTEGER | yes |  |  |  |
| `event_location_id` | VARCHAR(36) | yes | FK |  | → `locations.id` ON DELETE RESTRICT |
| `task_completions` | JSON | yes |  | `dict()` |  |
| `event_id` | VARCHAR(36) | yes | FK |  | → `events.id` ON DELETE SET NULL |
| `staffing_shift_id` | VARCHAR(36) | yes | FK |  | → `shifts.id` ON DELETE SET NULL |
| `staffing_roles` | JSON | yes |  |  |  |
| `volunteer_call_sent_at` | DATETIME | yes |  |  |  |
| `status_link_sent_at` | DATETIME | yes |  |  |  |
| `status_token` | TEXT | yes |  |  |  |
| `status_token_hash` | VARCHAR(64) | yes | UQ, UQ-IDX |  |  |
| `source` | VARCHAR(20) | no |  | `web` |  |
| `form_submission_id` | VARCHAR(36) | yes | FK |  | → `form_submissions.id` ON DELETE SET NULL |
| `submission_key` | VARCHAR(64) | yes |  |  |  |
| `ip_address` | VARCHAR(45) | yes |  |  |  |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `idx_event_request_org_status` (`organization_id`, `status`)
- `idx_event_request_org_type` (`organization_id`, `outreach_type`)
- `ix_event_requests_status` (`status`)
- UNIQUE `ix_event_requests_status_token_hash` (`status_token_hash`)

**Constraints**

- UNIQUE `uq_event_requests_form_submission_id` (`form_submission_id`)
- UNIQUE `uq_event_requests_submission_key` (`organization_id`, `submission_key`)

## Events

### `event_attendance_petitions`

**EventAttendancePetition** · `app/models/event.py`

> A member's request to be recorded as present at an event that is over. The member missed the check-in window (no signal, a dead phone, forgot to scan) and asks the organizer to vouch for them. Nothing is credited by the request itself: approval writes a manager override onto the member's RSVP, and the event's normal finalize is what turns that into training records or admin hours. That keeps one path for credit, and is why approval is refused while attendance is finalized — reopening is the deliberate step that lets credited records change. One per member per event, so a rejection is the answer rather than the start of a resubmission loop.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `event_id` | VARCHAR(36) | no | FK, UQ-IDX |  | → `events.id` ON DELETE CASCADE |
| `user_id` | VARCHAR(36) | no | FK, IDX |  | → `users.id` ON DELETE CASCADE |
| `status` | ENUM(`pending`, `approved`, `rejected`, `withdrawn`) | no |  | `pending` |  |
| `reason` | TEXT | no |  |  |  |
| `withdrawal_count` | INTEGER | no |  | `0` |  |
| `requested_check_in_at` | DATETIME | yes |  |  |  |
| `requested_check_out_at` | DATETIME | yes |  |  |  |
| `reviewed_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `reviewed_at` | DATETIME | yes |  |  |  |
| `review_note` | TEXT | yes |  |  |  |
| `created_at` | DATETIME | no |  | `now()` |  |
| `updated_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- UNIQUE `ix_event_attendance_petitions_event_user` (`event_id`, `user_id`)
- `ix_event_attendance_petitions_organization_id` (`organization_id`)
- `ix_event_attendance_petitions_user_id` (`user_id`)

### `event_audience_entries`

**EventAudienceEntry** · `app/models/event.py`

> One position, added member or removed member on a restricted event. Every stored occurrence of a series carries its own rows, so a date's named additions and removals belong to that date alone.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `event_id` | VARCHAR(36) | no | FK |  | → `events.id` ON DELETE CASCADE |
| `kind` | VARCHAR(20) | no |  |  |  |
| `position_id` | VARCHAR(36) | yes | FK, IDX |  | → `positions.id` ON DELETE CASCADE |
| `user_id` | VARCHAR(36) | yes | FK, IDX |  | → `users.id` ON DELETE CASCADE |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `created_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_event_audience_entries_organization_id` (`organization_id`)
- `ix_event_audience_entries_position_id` (`position_id`)
- `ix_event_audience_entries_user_id` (`user_id`)

**Constraints**

- CHECK `ck_event_audience_entries_ck_event_audience_entries_kind`: `(kind = 'position' AND position_id IS NOT NULL AND user_id IS NULL) OR (kind IN ('member_added', 'member_removed') AND user_id IS NOT NULL AND position_id IS NULL)`
- UNIQUE `uq_event_audience_position` (`event_id`, `kind`, `position_id`)
- UNIQUE `uq_event_audience_user` (`event_id`, `kind`, `user_id`)

### `event_external_attendees`

**EventExternalAttendee** · `app/models/event.py`

> External (non-member) attendee at an event. Used primarily for public outreach events (public education, fundraisers, ceremonies) where community members attend but are not system users. Can be auto-created from public form submissions via Forms → Events integration.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `event_id` | VARCHAR(36) | no | FK, IDX |  | → `events.id` ON DELETE CASCADE |
| `name` | VARCHAR(255) | no |  |  |  |
| `email` | TEXT | yes |  |  |  |
| `email_hash` | VARCHAR(64) | yes | IDX |  |  |
| `phone` | TEXT | yes |  |  |  |
| `organization_name` | VARCHAR(255) | yes |  |  |  |
| `checked_in` | BOOL | no |  | `0` |  |
| `checked_in_at` | DATETIME | yes |  |  |  |
| `source` | VARCHAR(50) | yes |  |  |  |
| `source_id` | VARCHAR(36) | yes |  |  |  |
| `notes` | TEXT | yes |  |  |  |
| `prospect_id` | VARCHAR(36) | yes | FK, IDX |  | → `prospective_members.id` ON DELETE SET NULL |
| `created_at` | DATETIME | no |  | `now()` |  |
| `updated_at` | DATETIME | yes |  |  |  |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `updated_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |

**Indexes**

- `ix_ext_attendees_email_hash` (`email_hash`)
- `ix_ext_attendees_event_id` (`event_id`)
- `ix_ext_attendees_org_id` (`organization_id`)
- `ix_ext_attendees_prospect_id` (`prospect_id`)

### `event_rsvps`

**EventRSVP** · `app/models/event.py`

> Event RSVP model for tracking attendance Tracks member responses to event invitations.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `event_id` | VARCHAR(36) | no | FK, UQ-IDX |  | → `events.id` ON DELETE CASCADE |
| `user_id` | VARCHAR(36) | no | FK, IDX |  | → `users.id` ON DELETE CASCADE |
| `status` | ENUM(`going`, `not_going`, `maybe`, `waitlisted`) | no |  | `going` |  |
| `guest_count` | INTEGER | no |  | `0` |  |
| `is_volunteer` | BOOL | no |  | `0` |  |
| `answer_before_check_in` | VARCHAR(20) | yes |  |  |  |
| `guests_before_check_in` | INTEGER | yes |  |  |  |
| `present_without_seat` | BOOL | no |  | `0` |  |
| `notes` | TEXT | yes |  |  |  |
| `dietary_restrictions` | TEXT | yes |  |  |  |
| `accessibility_needs` | TEXT | yes |  |  |  |
| `responded_at` | DATETIME | no |  | `now()` |  |
| `updated_at` | DATETIME | no |  | `now()` |  |
| `checked_in` | BOOL | no |  | `0` |  |
| `checked_in_at` | DATETIME | yes |  |  |  |
| `checked_out_at` | DATETIME | yes |  |  |  |
| `attendance_duration_minutes` | INTEGER | yes |  |  |  |
| `early_check_in_minutes` | INTEGER | yes |  |  |  |
| `override_check_in_at` | DATETIME | yes |  |  |  |
| `override_check_out_at` | DATETIME | yes |  |  |  |
| `override_duration_minutes` | INTEGER | yes |  |  |  |
| `overridden_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE RESTRICT |
| `overridden_at` | DATETIME | yes |  |  |  |

**Indexes**

- UNIQUE `ix_event_rsvps_event_user` (`event_id`, `user_id`)
- `ix_event_rsvps_organization_id` (`organization_id`)
- `ix_event_rsvps_user_id` (`user_id`)

### `event_templates`

**EventTemplate** · `app/models/event.py`

> Event Template model for reusable event configurations Allows departments to create templates for events they run regularly (e.g., weekly meetings, annual holiday events, recurring trainings). Templates store the event structure without specific dates.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `name` | VARCHAR(200) | no |  |  |  |
| `description` | TEXT | yes |  |  |  |
| `event_type` | ENUM(`business_meeting`, `public_education`, `training`, `social`, `fundraiser`, `ceremony`, `other`, `recruitment`) | no |  | `other` |  |
| `default_title` | VARCHAR(200) | yes |  |  |  |
| `default_description` | TEXT | yes |  |  |  |
| `default_location_id` | VARCHAR(36) | yes | FK |  | → `locations.id` ON DELETE RESTRICT |
| `default_location` | VARCHAR(300) | yes |  |  |  |
| `default_location_details` | TEXT | yes |  |  |  |
| `default_duration_minutes` | INTEGER | yes |  |  |  |
| `default_volunteer_setup_minutes` | INTEGER | yes |  |  |  |
| `requires_rsvp` | BOOL | no |  | `0` |  |
| `max_attendees` | INTEGER | yes |  |  |  |
| `is_mandatory` | BOOL | no |  | `0` |  |
| `allow_guests` | BOOL | no |  | `0` |  |
| `ask_dietary_restrictions` | BOOL | no |  | `0` |  |
| `attendee_visibility` | VARCHAR(20) | yes |  |  |  |
| `check_in_window_type` | ENUM(`flexible`, `strict`, `window`) | yes |  |  |  |
| `check_in_minutes_before` | INTEGER | yes |  | `60` |  |
| `check_in_minutes_after` | INTEGER | yes |  | `15` |  |
| `require_checkout` | BOOL | no |  | `0` |  |
| `send_reminders` | BOOL | no |  | `1` |  |
| `reminder_schedule` | JSON | no |  | generated |  |
| `reminder_target` | VARCHAR(20) | no |  | `going` |  |
| `custom_fields_template` | JSON | yes |  |  |  |
| `training_details` | JSON | yes |  |  |  |
| `staffing_roles` | JSON | yes |  |  |  |
| `is_restricted` | BOOL | no |  | `0` |  |
| `audience_position_ids` | JSON | yes |  |  |  |
| `attendance_mode` | VARCHAR(20) | no |  | `in_person` |  |
| `virtual_meeting_url` | VARCHAR(500) | yes |  |  |  |
| `minutes_publish_target` | VARCHAR(20) | no |  | `none` |  |
| `custom_category` | VARCHAR(100) | yes |  |  |  |
| `mandatory_membership_types` | JSON | yes |  |  |  |
| `allowed_rsvp_statuses` | JSON | yes |  |  |  |
| `allow_guest_check_in` | BOOL | no |  | `0` |  |
| `guest_check_in_creates_prospect` | BOOL | no |  | `0` |  |
| `is_active` | BOOL | no |  | `1` |  |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE RESTRICT |
| `updated_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE RESTRICT |
| `created_at` | DATETIME | no |  | `now()` |  |
| `updated_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_event_templates_organization_id` (`organization_id`)

### `events`

**Event** · `app/models/event.py`

> Event model for managing department events Supports various event types including meetings, training, public education, and social events.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `title` | VARCHAR(200) | no |  |  |  |
| `description` | TEXT | yes |  |  |  |
| `event_type` | ENUM(`business_meeting`, `public_education`, `training`, `social`, `fundraiser`, `ceremony`, `other`, `recruitment`) | no | IDX | `other` |  |
| `custom_category` | VARCHAR(100) | yes | IDX |  |  |
| `location_id` | VARCHAR(36) | yes | FK, IDX |  | → `locations.id` ON DELETE RESTRICT |
| `location` | VARCHAR(300) | yes |  |  |  |
| `location_details` | TEXT | yes |  |  |  |
| `start_datetime` | DATETIME | no | IDX |  |  |
| `end_datetime` | DATETIME | no |  |  |  |
| `actual_start_time` | DATETIME | yes |  |  |  |
| `actual_end_time` | DATETIME | yes |  |  |  |
| `guest_headcount` | INTEGER | yes |  |  |  |
| `staffing_shift_id` | VARCHAR(36) | yes | FK |  | → `shifts.id` ON DELETE SET NULL |
| `staffing_roles` | JSON | yes |  |  |  |
| `volunteer_setup_minutes` | INTEGER | yes |  |  |  |
| `volunteer_call_sent_at` | DATETIME | yes |  |  |  |
| `outreach_outcome_note` | TEXT | yes |  |  |  |
| `outreach_apparatus_ids` | JSON | yes |  |  |  |
| `outreach_materials` | JSON | yes |  |  |  |
| `outreach_photos` | VARCHAR(20) | yes |  |  |  |
| `requires_rsvp` | BOOL | no |  | `0` |  |
| `rsvp_deadline` | DATETIME | yes |  |  |  |
| `max_attendees` | INTEGER | yes |  |  |  |
| `allowed_rsvp_statuses` | JSON | yes |  |  |  |
| `attendee_visibility` | VARCHAR(20) | yes |  |  |  |
| `is_restricted` | BOOL | no |  | `0` |  |
| `attendance_mode` | VARCHAR(20) | no |  | `in_person` |  |
| `virtual_meeting_url` | VARCHAR(500) | yes |  |  |  |
| `minutes_publish_target` | VARCHAR(20) | no |  | `none` |  |
| `is_mandatory` | BOOL | no |  | `0` |  |
| `mandatory_membership_types` | JSON | yes |  |  |  |
| `allow_guests` | BOOL | no |  | `0` |  |
| `ask_dietary_restrictions` | BOOL | no |  | `0` |  |
| `send_reminders` | BOOL | no |  | `1` |  |
| `reminder_schedule` | JSON | no |  | generated |  |
| `reminder_target` | VARCHAR(20) | no |  | `going` |  |
| `check_in_window_type` | ENUM(`flexible`, `strict`, `window`) | no |  | `flexible` |  |
| `check_in_minutes_before` | INTEGER | yes |  | `60` |  |
| `check_in_minutes_after` | INTEGER | yes |  | `15` |  |
| `require_checkout` | BOOL | no |  | `0` |  |
| `allow_guest_check_in` | BOOL | no |  | `0` |  |
| `guest_check_in_creates_prospect` | BOOL | no |  | `0` |  |
| `guest_check_in_token` | TEXT | yes |  |  |  |
| `guest_check_in_token_hash` | VARCHAR(64) | yes | UQ, UQ-IDX |  |  |
| `is_recurring` | BOOL | no |  | `0` |  |
| `recurrence_pattern` | ENUM(`daily`, `weekly`, `biweekly`, `monthly`, `monthly_weekday`, `annually`, `annually_weekday`, `custom`) | yes |  |  |  |
| `recurrence_end_date` | DATETIME | yes |  |  |  |
| `recurrence_custom_days` | JSON | yes |  |  |  |
| `recurrence_weekday` | INTEGER | yes |  |  |  |
| `recurrence_week_ordinal` | INTEGER | yes |  |  |  |
| `recurrence_month` | INTEGER | yes |  |  |  |
| `recurrence_exceptions` | JSON | yes |  |  |  |
| `rolling_recurrence` | BOOL | no |  | `0` |  |
| `recurrence_parent_id` | VARCHAR(36) | yes | FK, IDX |  | → `events.id` ON DELETE RESTRICT |
| `template_id` | VARCHAR(36) | yes | FK |  | → `event_templates.id` ON DELETE RESTRICT |
| `custom_fields` | JSON | yes |  |  |  |
| `attachments` | JSON | yes |  |  |  |
| `attendance_finalized_at` | DATETIME | yes |  |  |  |
| `attendance_finalized_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `is_draft` | BOOL | yes |  | `0` |  |
| `is_cancelled` | BOOL | no |  | `0` |  |
| `cancellation_reason` | TEXT | yes |  |  |  |
| `cancelled_at` | DATETIME | yes |  |  |  |
| `postponed_at` | DATETIME | yes |  |  |  |
| `postponed_from_start` | DATETIME | yes |  |  |  |
| `postponement_reason` | TEXT | yes |  |  |  |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE RESTRICT |
| `updated_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE RESTRICT |
| `organizer_id` | VARCHAR(36) | yes | FK, IDX | generated | → `users.id` ON DELETE SET NULL |
| `alternate_organizer_id` | VARCHAR(36) | yes | FK, IDX |  | → `users.id` ON DELETE SET NULL |
| `created_at` | DATETIME | no |  | `now()` |  |
| `updated_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_events_alternate_organizer_id` (`alternate_organizer_id`)
- `ix_events_custom_category` (`custom_category`)
- `ix_events_event_type` (`event_type`)
- UNIQUE `ix_events_guest_check_in_token_hash` (`guest_check_in_token_hash`)
- `ix_events_location_id` (`location_id`)
- `ix_events_organization_id` (`organization_id`)
- `ix_events_organizer_id` (`organizer_id`)
- `ix_events_recurrence_parent_id` (`recurrence_parent_id`)
- `ix_events_start_datetime` (`start_datetime`)

### `rsvp_history`

**RSVPHistory** · `app/models/event.py`

> RSVP History model for tracking RSVP status changes. Records each status change for audit and activity tracking purposes.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `rsvp_id` | VARCHAR(36) | no | FK, IDX |  | → `event_rsvps.id` ON DELETE CASCADE |
| `event_id` | VARCHAR(36) | no | FK, IDX |  | → `events.id` ON DELETE CASCADE |
| `user_id` | VARCHAR(36) | no | FK, IDX |  | → `users.id` ON DELETE CASCADE |
| `old_status` | VARCHAR(20) | yes |  |  |  |
| `new_status` | VARCHAR(20) | no |  |  |  |
| `changed_at` | DATETIME | no | IDX | `now()` |  |
| `changed_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `is_automatic` | BOOL | no |  | `0` |  |

**Indexes**

- `ix_rsvp_history_changed_at` (`changed_at`)
- `ix_rsvp_history_event_id` (`event_id`)
- `ix_rsvp_history_rsvp_id` (`rsvp_id`)
- `ix_rsvp_history_user_id` (`user_id`)

## External_Shift_Hours

### `external_agencies`

**ExternalAgency** · `app/models/external_shift_hours.py`

> A department members may staff apparatus for.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK |  | → `organizations.id` ON DELETE CASCADE |
| `name` | VARCHAR(255) | no |  |  |  |
| `is_active` | BOOL | no |  | `1` |  |
| `evaluate_shifts` | BOOL | no |  | `0` |  |
| `created_at` | DATETIME | no |  | `now()` |  |
| `updated_at` | DATETIME | no |  | `now()` |  |

**Constraints**

- UNIQUE `uq_external_agencies_org_name` (`organization_id`, `name`)

### `external_apparatus`

**ExternalApparatus** · `app/models/external_shift_hours.py`

> One unit belonging to an :class:`ExternalAgency`.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `agency_id` | VARCHAR(36) | no | FK |  | → `external_agencies.id` ON DELETE CASCADE |
| `name` | VARCHAR(100) | no |  |  |  |
| `apparatus_type` | VARCHAR(50) | yes |  |  |  |
| `is_active` | BOOL | no |  | `1` |  |
| `created_at` | DATETIME | no |  | `now()` |  |
| `updated_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_external_apparatus_org` (`organization_id`)

**Constraints**

- UNIQUE `uq_external_apparatus_agency_name` (`agency_id`, `name`)

### `external_shift_hours`

**ExternalShiftHours** · `app/models/external_shift_hours.py`

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `user_id` | VARCHAR(36) | no | FK |  | → `users.id` ON DELETE CASCADE |
| `shift_date` | DATE | no |  |  |  |
| `duration_minutes` | INTEGER | no |  |  |  |
| `start_at` | DATETIME | yes |  |  |  |
| `end_at` | DATETIME | yes |  |  |  |
| `external_apparatus_id` | VARCHAR(36) | yes | FK, IDX |  | → `external_apparatus.id` ON DELETE SET NULL |
| `agency_name` | VARCHAR(255) | no |  |  |  |
| `apparatus_name` | VARCHAR(100) | no |  |  |  |
| `role` | VARCHAR(100) | yes |  |  |  |
| `call_count` | INTEGER | yes |  |  |  |
| `notes` | TEXT | yes |  |  |  |
| `status` | VARCHAR(20) | no |  | `counted` |  |
| `reviewed_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `reviewed_at` | DATETIME | yes |  |  |  |
| `rejection_reason` | TEXT | yes |  |  |  |
| `vouched_for` | BOOL | no |  | `0` |  |
| `client_request_id` | VARCHAR(64) | yes |  |  |  |
| `created_at` | DATETIME | no |  | `now()` |  |
| `updated_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_external_shift_hours_apparatus` (`external_apparatus_id`)
- `ix_external_shift_hours_org_date` (`organization_id`, `shift_date`)
- `ix_external_shift_hours_org_user_date` (`organization_id`, `user_id`, `shift_date`)

**Constraints**

- CHECK `ck_external_shift_hours_ck_external_shift_hours_duration`: `duration_minutes > 0 AND duration_minutes <= 2880`
- CHECK `ck_external_shift_hours_ck_external_shift_hours_status`: `status IN ('pending', 'counted', 'rejected')`
- UNIQUE `uq_external_shift_hours_client_request` (`user_id`, `client_request_id`)

## Facilities

### `facilities`

**Facility** · `app/models/facilities.py`

> Main facility model for tracking buildings, stations, and properties.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, UQ-IDX |  | → `organizations.id` ON DELETE CASCADE |
| `name` | VARCHAR(200) | no |  |  |  |
| `facility_number` | VARCHAR(50) | yes |  |  |  |
| `facility_type_id` | VARCHAR(36) | no | FK, IDX |  | → `facility_types.id` ON DELETE RESTRICT |
| `status_id` | VARCHAR(36) | no | FK, IDX |  | → `facility_statuses.id` ON DELETE RESTRICT |
| `address_line1` | VARCHAR(200) | yes |  |  |  |
| `address_line2` | VARCHAR(200) | yes |  |  |  |
| `city` | VARCHAR(100) | yes |  |  |  |
| `state` | VARCHAR(50) | yes |  |  |  |
| `zip_code` | VARCHAR(20) | yes |  |  |  |
| `county` | VARCHAR(100) | yes |  |  |  |
| `latitude` | NUMERIC(10, 7) | yes |  |  |  |
| `longitude` | NUMERIC(10, 7) | yes |  |  |  |
| `year_built` | INTEGER | yes |  |  |  |
| `year_renovated` | INTEGER | yes |  |  |  |
| `square_footage` | INTEGER | yes |  |  |  |
| `num_floors` | INTEGER | yes |  |  |  |
| `num_bays` | INTEGER | yes |  |  |  |
| `lot_size_acres` | NUMERIC(10, 2) | yes |  |  |  |
| `is_owned` | BOOL | no |  | `1` |  |
| `lease_expiration` | DATE | yes |  |  |  |
| `property_tax_id` | VARCHAR(100) | yes |  |  |  |
| `max_occupancy` | INTEGER | yes |  |  |  |
| `sleeping_quarters` | INTEGER | yes |  |  |  |
| `phone` | VARCHAR(50) | yes |  |  |  |
| `fax` | VARCHAR(50) | yes |  |  |  |
| `email` | VARCHAR(200) | yes |  |  |  |
| `description` | TEXT | yes |  |  |  |
| `notes` | TEXT | yes |  |  |  |
| `status_changed_at` | DATETIME | yes |  |  |  |
| `status_changed_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `is_archived` | BOOL | no | IDX | `0` |  |
| `archived_at` | DATETIME | yes |  |  |  |
| `archived_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `idx_facilities_archived` (`is_archived`)
- UNIQUE `idx_facilities_org_number` (`organization_id`, `facility_number`)
- `idx_facilities_org_status` (`organization_id`, `status_id`)
- `idx_facilities_org_type` (`organization_id`, `facility_type_id`)
- `ix_facilities_facility_type_id` (`facility_type_id`)
- `ix_facilities_status_id` (`status_id`)

### `facility_access_keys`

**FacilityAccessKey** · `app/models/facilities.py`

> Keys, fobs, codes, and access credentials for a facility

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `facility_id` | VARCHAR(36) | no | FK, IDX |  | → `facilities.id` ON DELETE CASCADE |
| `key_type` | ENUM(`physical_key`, `fob`, `access_code`, `key_card`, `biometric`, `combination`, `other`) | no | IDX |  |  |
| `key_identifier` | VARCHAR(100) | yes |  |  |  |
| `description` | VARCHAR(300) | yes |  |  |  |
| `assigned_to_user_id` | VARCHAR(36) | yes | FK, IDX |  | → `users.id` ON DELETE SET NULL |
| `assigned_to_name` | VARCHAR(200) | yes |  |  |  |
| `issued_date` | DATE | yes |  |  |  |
| `returned_date` | DATE | yes |  |  |  |
| `is_active` | BOOL | no |  | `1` |  |
| `notes` | TEXT | yes |  |  |  |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `idx_facility_access_keys_facility` (`facility_id`)
- `idx_facility_access_keys_type` (`key_type`)
- `idx_facility_access_keys_user` (`assigned_to_user_id`)
- `ix_facility_access_keys_organization_id` (`organization_id`)

### `facility_capital_projects`

**FacilityCapitalProject** · `app/models/facilities.py`

> Capital improvement and renovation projects for a facility

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `facility_id` | VARCHAR(36) | no | FK, IDX |  | → `facilities.id` ON DELETE CASCADE |
| `project_name` | VARCHAR(300) | no |  |  |  |
| `description` | TEXT | yes |  |  |  |
| `project_type` | ENUM(`renovation`, `new_construction`, `repair`, `upgrade`, `expansion`, `demolition`, `environmental`, `ada_compliance`, `other`) | no | IDX | `'other'` |  |
| `project_status` | ENUM(`planning`, `approved`, `bidding`, `in_progress`, `on_hold`, `completed`, `cancelled`) | no | IDX | `'planning'` |  |
| `estimated_cost` | NUMERIC(12, 2) | yes |  |  |  |
| `actual_cost` | NUMERIC(12, 2) | yes |  |  |  |
| `budget_source` | VARCHAR(300) | yes |  |  |  |
| `start_date` | DATE | yes |  |  |  |
| `estimated_completion` | DATE | yes |  |  |  |
| `actual_completion` | DATE | yes |  |  |  |
| `contractor_name` | VARCHAR(200) | yes |  |  |  |
| `contractor_phone` | TEXT | yes |  |  |  |
| `contractor_email` | TEXT | yes |  |  |  |
| `project_manager` | VARCHAR(200) | yes |  |  |  |
| `permit_numbers` | TEXT | yes |  |  |  |
| `notes` | TEXT | yes |  |  |  |
| `attachments` | JSON | yes |  |  |  |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `idx_facility_capital_facility` (`facility_id`)
- `idx_facility_capital_status` (`project_status`)
- `idx_facility_capital_type` (`project_type`)
- `ix_facility_capital_projects_organization_id` (`organization_id`)

### `facility_compliance_checklists`

**FacilityComplianceChecklist** · `app/models/facilities.py`

> Regulatory/compliance checklists for a facility

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `facility_id` | VARCHAR(36) | no | FK, IDX |  | → `facilities.id` ON DELETE CASCADE |
| `checklist_name` | VARCHAR(300) | no |  |  |  |
| `description` | TEXT | yes |  |  |  |
| `compliance_type` | ENUM(`ada`, `fire_code`, `building_code`, `health`, `environmental`, `osha`, `nfpa`, `other`) | no | IDX |  |  |
| `due_date` | DATE | yes | IDX |  |  |
| `completed_date` | DATE | yes |  |  |  |
| `completed_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `is_completed` | BOOL | no | IDX | `0` |  |
| `notes` | TEXT | yes |  |  |  |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `idx_facility_compliance_completed` (`is_completed`)
- `idx_facility_compliance_due` (`due_date`)
- `idx_facility_compliance_facility` (`facility_id`)
- `idx_facility_compliance_type` (`compliance_type`)
- `ix_facility_compliance_checklists_organization_id` (`organization_id`)

### `facility_compliance_items`

**FacilityComplianceItem** · `app/models/facilities.py`

> Individual items within a compliance checklist

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `checklist_id` | VARCHAR(36) | no | FK, IDX |  | → `facility_compliance_checklists.id` ON DELETE CASCADE |
| `item_number` | INTEGER | yes |  |  |  |
| `description` | TEXT | no |  |  |  |
| `is_compliant` | BOOL | yes |  |  |  |
| `findings` | TEXT | yes |  |  |  |
| `corrective_action` | TEXT | yes |  |  |  |
| `corrective_action_deadline` | DATE | yes |  |  |  |
| `corrective_action_completed` | BOOL | no |  | `0` |  |
| `notes` | TEXT | yes |  |  |  |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `idx_facility_compliance_items_checklist` (`checklist_id`)
- `ix_facility_compliance_items_organization_id` (`organization_id`)

### `facility_documents`

**FacilityDocument** · `app/models/facilities.py`

> Documents associated with a facility (blueprints, permits, leases, etc.)

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `facility_id` | VARCHAR(36) | no | FK, IDX |  | → `facilities.id` ON DELETE CASCADE |
| `file_path` | VARCHAR(500) | no |  |  |  |
| `document_id` | VARCHAR(36) | yes |  |  |  |
| `file_name` | VARCHAR(200) | no |  |  |  |
| `mime_type` | VARCHAR(100) | yes |  |  |  |
| `document_type` | VARCHAR(100) | yes | IDX |  |  |
| `description` | TEXT | yes |  |  |  |
| `document_date` | DATE | yes |  |  |  |
| `expiration_date` | DATE | yes | IDX |  |  |
| `uploaded_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `uploaded_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `idx_facility_documents_expiration` (`expiration_date`)
- `idx_facility_documents_facility` (`facility_id`)
- `idx_facility_documents_org_document` (`organization_id`, `document_id`)
- `idx_facility_documents_type` (`document_type`)

### `facility_emergency_contacts`

**FacilityEmergencyContact** · `app/models/facilities.py`

> Emergency/vendor contacts for a facility (alarm company, plumber, etc.)

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `facility_id` | VARCHAR(36) | no | FK, IDX |  | → `facilities.id` ON DELETE CASCADE |
| `contact_type` | ENUM(`utility_provider`, `alarm_company`, `elevator_service`, `plumber`, `electrician`, `hvac_service`, `locksmith`, `general_contractor`, `fire_protection`, `pest_control`, `roofing`, `janitorial`, `other`) | no | IDX |  |  |
| `company_name` | VARCHAR(200) | yes |  |  |  |
| `contact_name` | VARCHAR(200) | yes |  |  |  |
| `phone` | TEXT | yes |  |  |  |
| `alt_phone` | TEXT | yes |  |  |  |
| `email` | TEXT | yes |  |  |  |
| `service_contract_number` | VARCHAR(100) | yes |  |  |  |
| `priority` | INTEGER | no |  | `1` |  |
| `notes` | TEXT | yes |  |  |  |
| `is_active` | BOOL | no |  | `1` |  |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `idx_facility_emerg_contacts_facility` (`facility_id`)
- `idx_facility_emerg_contacts_type` (`contact_type`)
- `ix_facility_emergency_contacts_organization_id` (`organization_id`)

### `facility_inspections`

**FacilityInspection** · `app/models/facilities.py`

> Inspection records for facilities — fire inspections, building code, ADA compliance, insurance, etc.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `facility_id` | VARCHAR(36) | no | FK, IDX |  | → `facilities.id` ON DELETE CASCADE |
| `inspection_type` | ENUM(`fire`, `building_code`, `health`, `ada`, `environmental`, `insurance`, `routine`, `other`) | no | IDX | `'routine'` |  |
| `title` | VARCHAR(300) | no |  |  |  |
| `description` | TEXT | yes |  |  |  |
| `inspection_date` | DATE | no | IDX |  |  |
| `next_inspection_date` | DATE | yes | IDX |  |  |
| `passed` | BOOL | yes | IDX |  |  |
| `inspector_name` | VARCHAR(200) | yes |  |  |  |
| `inspector_organization` | VARCHAR(200) | yes |  |  |  |
| `certificate_number` | VARCHAR(100) | yes |  |  |  |
| `inspector_license_number` | VARCHAR(100) | yes |  |  |  |
| `inspector_agency` | VARCHAR(200) | yes |  |  |  |
| `findings` | TEXT | yes |  |  |  |
| `corrective_actions` | TEXT | yes |  |  |  |
| `corrective_action_deadline` | DATE | yes |  |  |  |
| `corrective_action_completed` | BOOL | no |  | `0` |  |
| `corrective_action_completed_date` | DATE | yes |  |  |  |
| `attachments` | JSON | yes |  |  |  |
| `notes` | TEXT | yes |  |  |  |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `idx_facility_inspections_date` (`inspection_date`)
- `idx_facility_inspections_facility` (`facility_id`)
- `idx_facility_inspections_next` (`next_inspection_date`)
- `idx_facility_inspections_passed` (`passed`)
- `idx_facility_inspections_type` (`inspection_type`)
- `ix_facility_inspections_organization_id` (`organization_id`)

### `facility_insurance_policies`

**FacilityInsurancePolicy** · `app/models/facilities.py`

> Insurance policies covering a facility

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `facility_id` | VARCHAR(36) | no | FK, IDX |  | → `facilities.id` ON DELETE CASCADE |
| `policy_type` | ENUM(`property`, `liability`, `flood`, `earthquake`, `workers_comp`, `umbrella`, `equipment`, `other`) | no | IDX |  |  |
| `policy_number` | VARCHAR(100) | yes |  |  |  |
| `carrier_name` | VARCHAR(200) | no |  |  |  |
| `agent_name` | VARCHAR(200) | yes |  |  |  |
| `agent_phone` | TEXT | yes |  |  |  |
| `agent_email` | TEXT | yes |  |  |  |
| `coverage_amount` | NUMERIC(14, 2) | yes |  |  |  |
| `deductible` | NUMERIC(10, 2) | yes |  |  |  |
| `annual_premium` | NUMERIC(10, 2) | yes |  |  |  |
| `effective_date` | DATE | yes |  |  |  |
| `expiration_date` | DATE | yes | IDX |  |  |
| `notes` | TEXT | yes |  |  |  |
| `attachments` | JSON | yes |  |  |  |
| `is_active` | BOOL | no |  | `1` |  |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `idx_facility_insurance_expiration` (`expiration_date`)
- `idx_facility_insurance_facility` (`facility_id`)
- `idx_facility_insurance_type` (`policy_type`)
- `ix_facility_insurance_policies_organization_id` (`organization_id`)

### `facility_maintenance`

**FacilityMaintenance** · `app/models/facilities.py`

> Maintenance records for facilities. Tracks scheduled and unscheduled maintenance, repairs, inspections, and renovations. Supports historic back-dated entries.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `facility_id` | VARCHAR(36) | no | FK, IDX |  | → `facilities.id` ON DELETE CASCADE |
| `maintenance_type_id` | VARCHAR(36) | no | FK, IDX |  | → `facility_maintenance_types.id` ON DELETE RESTRICT |
| `system_id` | VARCHAR(36) | yes | FK, IDX |  | → `facility_systems.id` ON DELETE SET NULL |
| `scheduled_date` | DATE | yes |  |  |  |
| `due_date` | DATE | yes | IDX |  |  |
| `completed_date` | DATE | yes |  |  |  |
| `completed_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `performed_by` | VARCHAR(200) | yes |  |  |  |
| `is_completed` | BOOL | no | IDX | `0` |  |
| `is_overdue` | BOOL | no | IDX | `0` |  |
| `description` | TEXT | yes |  |  |  |
| `work_performed` | TEXT | yes |  |  |  |
| `findings` | TEXT | yes |  |  |  |
| `cost` | NUMERIC(10, 2) | yes |  |  |  |
| `vendor` | VARCHAR(200) | yes |  |  |  |
| `invoice_number` | VARCHAR(100) | yes |  |  |  |
| `work_order_number` | VARCHAR(100) | yes |  |  |  |
| `next_due_date` | DATE | yes |  |  |  |
| `notes` | TEXT | yes |  |  |  |
| `attachments` | JSON | yes |  |  |  |
| `is_historic` | BOOL | no | IDX | `0` |  |
| `occurred_date` | DATE | yes | IDX |  |  |
| `historic_source` | VARCHAR(200) | yes |  |  |  |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `idx_facility_maint_completed` (`is_completed`)
- `idx_facility_maint_due_date` (`due_date`)
- `idx_facility_maint_facility` (`facility_id`)
- `idx_facility_maint_historic` (`is_historic`)
- `idx_facility_maint_occurred` (`occurred_date`)
- `idx_facility_maint_overdue` (`is_overdue`)
- `idx_facility_maint_system` (`system_id`)
- `idx_facility_maint_type` (`maintenance_type_id`)
- `ix_facility_maintenance_organization_id` (`organization_id`)

### `facility_maintenance_types`

**FacilityMaintenanceType** · `app/models/facilities.py`

> Types of maintenance work that can be performed on facilities. Organizations get defaults and can add custom ones. System types (is_system=True) have organization_id=NULL.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | yes | FK, UQ-IDX |  | → `organizations.id` ON DELETE CASCADE |
| `name` | VARCHAR(200) | no |  |  |  |
| `description` | TEXT | yes |  |  |  |
| `category` | ENUM(`preventive`, `repair`, `inspection`, `renovation`, `cleaning`, `safety`, `other`) | yes |  | `'other'` |  |
| `default_interval_value` | INTEGER | yes |  |  |  |
| `default_interval_unit` | ENUM(`days`, `weeks`, `months`, `years`) | yes |  |  |  |
| `is_system` | BOOL | no |  | `0` |  |
| `is_active` | BOOL | no |  | `1` |  |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- UNIQUE `idx_facility_maint_types_org_name` (`organization_id`, `name`)

### `facility_occupants`

**FacilityOccupant** · `app/models/facilities.py`

> Units, crews, or teams assigned to a facility

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `facility_id` | VARCHAR(36) | no | FK, IDX |  | → `facilities.id` ON DELETE CASCADE |
| `unit_name` | VARCHAR(200) | no |  |  |  |
| `description` | TEXT | yes |  |  |  |
| `contact_name` | VARCHAR(200) | yes |  |  |  |
| `contact_phone` | TEXT | yes |  |  |  |
| `effective_date` | DATE | yes |  |  |  |
| `end_date` | DATE | yes |  |  |  |
| `is_active` | BOOL | no | IDX | `1` |  |
| `notes` | TEXT | yes |  |  |  |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `idx_facility_occupants_active` (`is_active`)
- `idx_facility_occupants_facility` (`facility_id`)
- `ix_facility_occupants_organization_id` (`organization_id`)

### `facility_photos`

**FacilityPhoto** · `app/models/facilities.py`

> Photos associated with a facility

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `facility_id` | VARCHAR(36) | no | FK, IDX |  | → `facilities.id` ON DELETE CASCADE |
| `file_path` | VARCHAR(500) | no |  |  |  |
| `document_id` | VARCHAR(36) | yes |  |  |  |
| `file_name` | VARCHAR(200) | no |  |  |  |
| `mime_type` | VARCHAR(100) | yes |  |  |  |
| `caption` | VARCHAR(500) | yes |  |  |  |
| `is_primary` | BOOL | no |  | `0` |  |
| `uploaded_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `uploaded_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `idx_facility_photos_facility` (`facility_id`)
- `idx_facility_photos_org_document` (`organization_id`, `document_id`)

### `facility_rooms`

**FacilityRoom** · `app/models/facilities.py`

> Individual rooms and spaces within a facility

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `facility_id` | VARCHAR(36) | no | FK, IDX |  | → `facilities.id` ON DELETE CASCADE |
| `parent_room_id` | VARCHAR(36) | yes | FK, IDX |  | → `facility_rooms.id` ON DELETE SET NULL |
| `name` | VARCHAR(200) | no |  |  |  |
| `room_number` | VARCHAR(50) | yes |  |  |  |
| `floor` | INTEGER | yes |  |  |  |
| `room_type` | ENUM(`apparatus_bay`, `bunk_room`, `kitchen`, `bathroom`, `office`, `training_room`, `storage`, `mechanical`, `lobby`, `common_area`, `laundry`, `gym`, `decontamination`, `dispatch`, `other`) | no | IDX | `'other'` |  |
| `zone_classification` | ENUM(`hot`, `transition`, `cold`, `unclassified`) | no |  | `unclassified` |  |
| `square_footage` | INTEGER | yes |  |  |  |
| `capacity` | INTEGER | yes |  |  |  |
| `description` | TEXT | yes |  |  |  |
| `equipment` | TEXT | yes |  |  |  |
| `sort_order` | INTEGER | yes |  | `0` |  |
| `is_active` | BOOL | no |  | `1` |  |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `updated_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `idx_facility_rooms_floor` (`facility_id`, `floor`)
- `idx_facility_rooms_type` (`room_type`)
- `ix_facility_rooms_organization_id` (`organization_id`)
- `ix_facility_rooms_parent_room_id` (`parent_room_id`)

### `facility_shutoff_locations`

**FacilityShutoffLocation** · `app/models/facilities.py`

> Utility shutoff locations within a facility (water main, gas main, etc.)

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `facility_id` | VARCHAR(36) | no | FK, IDX |  | → `facilities.id` ON DELETE CASCADE |
| `shutoff_type` | ENUM(`water_main`, `gas_main`, `electrical_main`, `fire_suppression`, `hvac`, `irrigation`, `other`) | no | IDX |  |  |
| `location_description` | TEXT | no |  |  |  |
| `floor` | INTEGER | yes |  |  |  |
| `notes` | TEXT | yes |  |  |  |
| `photo_path` | VARCHAR(500) | yes |  |  |  |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `idx_facility_shutoffs_facility` (`facility_id`)
- `idx_facility_shutoffs_type` (`shutoff_type`)
- `ix_facility_shutoff_locations_organization_id` (`organization_id`)

### `facility_statuses`

**FacilityStatus** · `app/models/facilities.py`

> Facility statuses (e.g. Operational, Under Renovation). Organizations get defaults and can add custom ones. System statuses (is_system=True) have organization_id=NULL.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | yes | FK, UQ-IDX |  | → `organizations.id` ON DELETE CASCADE |
| `name` | VARCHAR(100) | no |  |  |  |
| `description` | TEXT | yes |  |  |  |
| `color` | VARCHAR(7) | yes |  |  |  |
| `is_operational` | BOOL | no |  | `1` |  |
| `is_system` | BOOL | no |  | `0` |  |
| `is_active` | BOOL | no |  | `1` |  |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- UNIQUE `idx_facility_statuses_org_name` (`organization_id`, `name`)

### `facility_systems`

**FacilitySystem** · `app/models/facilities.py`

> Segments a facility into logical building systems (HVAC, electrical, plumbing, etc.) for targeted maintenance and inspection tracking.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `facility_id` | VARCHAR(36) | no | FK, IDX |  | → `facilities.id` ON DELETE CASCADE |
| `name` | VARCHAR(200) | no |  |  |  |
| `system_type` | ENUM(`hvac`, `electrical`, `plumbing`, `fire_suppression`, `fire_alarm`, `security`, `roofing`, `structural`, `elevator`, `generator`, `communications`, `doors_windows`, `flooring`, `painting`, `landscaping`, `parking`, `exhaust_extraction`, `cascade_air`, `decontamination`, `bay_door`, `air_quality_monitor`, `ppe_cleaning`, `alerting_system`, `shore_power`, `other`) | no |  | `'other'` |  |
| `description` | TEXT | yes |  |  |  |
| `manufacturer` | VARCHAR(200) | yes |  |  |  |
| `model_number` | VARCHAR(100) | yes |  |  |  |
| `serial_number` | VARCHAR(100) | yes |  |  |  |
| `install_date` | DATE | yes |  |  |  |
| `warranty_expiration` | DATE | yes |  |  |  |
| `expected_life_years` | INTEGER | yes |  |  |  |
| `condition` | ENUM(`excellent`, `good`, `fair`, `poor`, `critical`) | no | IDX | `'good'` |  |
| `last_serviced_date` | DATE | yes |  |  |  |
| `last_inspected_date` | DATE | yes |  |  |  |
| `last_tested_date` | DATE | yes |  |  |  |
| `next_test_due` | DATE | yes |  |  |  |
| `test_result` | VARCHAR(50) | yes |  |  |  |
| `certification_number` | VARCHAR(100) | yes |  |  |  |
| `certified_by` | VARCHAR(200) | yes |  |  |  |
| `test_frequency_days` | INTEGER | yes |  |  |  |
| `notes` | TEXT | yes |  |  |  |
| `sort_order` | INTEGER | yes |  | `0` |  |
| `is_active` | BOOL | no |  | `1` |  |
| `archived_at` | DATETIME | yes |  |  |  |
| `archived_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `idx_facility_systems_condition` (`condition`)
- `idx_facility_systems_type` (`facility_id`, `system_type`)
- `ix_facility_systems_organization_id` (`organization_id`)

### `facility_types`

**FacilityType** · `app/models/facilities.py`

> Facility types (e.g. Fire Station, Meeting Hall, Training Center). Organizations get default types on creation and can add custom ones. System types (is_system=True) have organization_id=NULL.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | yes | FK, UQ-IDX |  | → `organizations.id` ON DELETE CASCADE |
| `name` | VARCHAR(100) | no |  |  |  |
| `description` | TEXT | yes |  |  |  |
| `category` | ENUM(`station`, `training`, `administration`, `storage`, `meeting_hall`, `community`, `other`) | yes |  | `'other'` |  |
| `is_system` | BOOL | no |  | `0` |  |
| `is_active` | BOOL | no |  | `1` |  |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- UNIQUE `idx_facility_types_org_name` (`organization_id`, `name`)

### `facility_utility_accounts`

**FacilityUtilityAccount** · `app/models/facilities.py`

> Utility accounts (electric, gas, water, etc.) for a facility

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `facility_id` | VARCHAR(36) | no | FK, IDX |  | → `facilities.id` ON DELETE CASCADE |
| `utility_type` | ENUM(`electric`, `gas`, `water`, `sewer`, `internet`, `phone`, `trash`, `other`) | no |  |  |  |
| `provider_name` | VARCHAR(200) | no |  |  |  |
| `account_number` | VARCHAR(100) | yes |  |  |  |
| `meter_number` | VARCHAR(100) | yes |  |  |  |
| `contact_phone` | VARCHAR(50) | yes |  |  |  |
| `contact_email` | VARCHAR(200) | yes |  |  |  |
| `emergency_phone` | VARCHAR(50) | yes |  |  |  |
| `billing_cycle` | ENUM(`monthly`, `quarterly`, `annual`, `other`) | yes |  | `'monthly'` |  |
| `notes` | TEXT | yes |  |  |  |
| `is_active` | BOOL | no |  | `1` |  |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `idx_facility_utility_type` (`facility_id`, `utility_type`)
- `ix_facility_utility_accounts_organization_id` (`organization_id`)

### `facility_utility_readings`

**FacilityUtilityReading** · `app/models/facilities.py`

> Monthly/periodic utility cost and usage readings

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `utility_account_id` | VARCHAR(36) | no | FK, IDX |  | → `facility_utility_accounts.id` ON DELETE CASCADE |
| `reading_date` | DATE | no | IDX |  |  |
| `period_start` | DATE | yes |  |  |  |
| `period_end` | DATE | yes |  |  |  |
| `amount` | NUMERIC(10, 2) | yes |  |  |  |
| `usage_quantity` | NUMERIC(12, 3) | yes |  |  |  |
| `usage_unit` | VARCHAR(50) | yes |  |  |  |
| `notes` | TEXT | yes |  |  |  |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `created_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `idx_facility_utility_readings_account` (`utility_account_id`)
- `idx_facility_utility_readings_date` (`reading_date`)
- `ix_facility_utility_readings_organization_id` (`organization_id`)

## Finance

### `advance_returns`

**AdvanceReturn** · `app/models/finance.py`

> Unspent cash a member handed back against a cash advance. Append-only once exported; one recorded by mistake may be deleted until a QuickBooks export has carried it.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `advance_id` | VARCHAR(36) | no | FK, IDX |  | → `check_requests.id` ON DELETE CASCADE |
| `amount` | NUMERIC(12, 2) | no |  |  |  |
| `returned_at` | DATETIME | no |  |  |  |
| `payment_method` | VARCHAR(50) | yes |  |  |  |
| `reference` | VARCHAR(200) | yes |  |  |  |
| `notes` | TEXT | yes |  |  |  |
| `recorded_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `qb_exported_at` | DATETIME | yes |  |  |  |
| `qb_export_log_id` | VARCHAR(36) | yes | FK |  | → `finance_export_logs.id` ON DELETE SET NULL |
| `created_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_advance_returns_advance` (`advance_id`)
- `ix_advance_returns_org_returned` (`organization_id`, `returned_at`)

### `advance_statements`

**AdvanceStatement** · `app/models/finance.py`

> A quarterly statement emailed to a cash advance's holder. Only an advance on the periodic-statement method has them (app/services/cash_advances.py works out when each is due, and app/services/cash_advance_statements.py sends them). The row is the delivery record: what the statement listed as outstanding and when it reached the member's inbox. The unique key is what makes a second run of the scheduled task, or two at once, send a statement once (CLAUDE.md pitfall #36).

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `advance_id` | VARCHAR(36) | no | FK |  | → `check_requests.id` ON DELETE CASCADE |
| `statement_date` | DATE | no |  |  |  |
| `due_date` | DATE | no |  |  |  |
| `outstanding` | NUMERIC(12, 2) | no |  |  |  |
| `emailed_at` | DATETIME | yes |  |  |  |
| `created_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_advance_statements_org` (`organization_id`)

**Constraints**

- UNIQUE `uq_advance_statement_quarter` (`advance_id`, `statement_date`)

### `approval_chain_steps`

**ApprovalChainStep** · `app/models/finance.py`

> A single step in an approval chain

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `chain_id` | VARCHAR(36) | no | FK, IDX |  | → `approval_chains.id` ON DELETE CASCADE |
| `step_order` | INTEGER | no |  |  |  |
| `name` | VARCHAR(200) | no |  |  |  |
| `step_type` | ENUM(`approval`, `notification`) | no |  | `'approval'` |  |
| `approver_type` | ENUM(`position`, `permission`, `specific_user`, `email`) | yes |  |  |  |
| `approver_value` | VARCHAR(500) | yes |  |  |  |
| `notification_emails` | TEXT | yes |  |  |  |
| `email_template_id` | VARCHAR(36) | yes | FK |  | → `email_templates.id` ON DELETE SET NULL |
| `allow_self_approval` | BOOL | no |  | `False` |  |
| `auto_approve_under` | NUMERIC(12, 2) | yes |  |  |  |
| `required` | BOOL | no |  | `True` |  |
| `created_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_approval_chain_steps_chain` (`chain_id`, `step_order`)

### `approval_chains`

**ApprovalChain** · `app/models/finance.py`

> Configurable approval chain template

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `name` | VARCHAR(200) | no |  |  |  |
| `description` | TEXT | yes |  |  |  |
| `applies_to` | ENUM(`purchase_request`, `expense_report`, `check_request`, `reimbursement_request`) | no |  |  |  |
| `min_amount` | NUMERIC(12, 2) | yes |  |  |  |
| `max_amount` | NUMERIC(12, 2) | yes |  |  |  |
| `budget_category_id` | VARCHAR(36) | yes | FK |  | → `budget_categories.id` ON DELETE SET NULL |
| `is_default` | BOOL | no |  | `False` |  |
| `is_active` | BOOL | no |  | `True` |  |
| `created_by` | VARCHAR(36) | no | FK |  | → `users.id` ON DELETE RESTRICT |
| `created_at` | DATETIME | no |  | `now()` |  |
| `updated_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_approval_chains_org_applies` (`organization_id`, `applies_to`)

### `approval_step_records`

**ApprovalStepRecord** · `app/models/finance.py`

> Tracks actual approval step progression for a specific entity

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `chain_id` | VARCHAR(36) | no | FK |  | → `approval_chains.id` ON DELETE CASCADE |
| `step_id` | VARCHAR(36) | no | FK |  | → `approval_chain_steps.id` ON DELETE CASCADE |
| `entity_type` | ENUM(`purchase_request`, `expense_report`, `check_request`, `reimbursement_request`) | no | IDX |  |  |
| `entity_id` | VARCHAR(36) | no |  |  |  |
| `status` | ENUM(`pending`, `approved`, `denied`, `skipped`, `auto_approved`, `sent`) | no |  | `'pending'` |  |
| `assigned_to` | VARCHAR(36) | yes | FK, IDX |  | → `users.id` ON DELETE SET NULL |
| `acted_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `acted_at` | DATETIME | yes |  |  |  |
| `notes` | TEXT | yes |  |  |  |
| `approval_token` | TEXT | yes |  |  |  |
| `approval_token_hash` | VARCHAR(64) | yes | UQ, UQ-IDX |  |  |
| `token_expires_at` | DATETIME | yes |  |  |  |
| `email_status` | VARCHAR(16) | yes |  |  |  |
| `email_status_at` | DATETIME | yes |  |  |  |
| `email_link_version` | INTEGER | no |  | `0` |  |
| `approvers_notified_at` | DATETIME | yes |  |  |  |
| `superseded_at` | DATETIME | yes |  |  |  |
| `created_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- UNIQUE `ix_approval_step_records_approval_token_hash` (`approval_token_hash`)
- `ix_approval_step_records_assigned` (`assigned_to`, `status`)
- `ix_approval_step_records_entity` (`entity_type`, `entity_id`)

### `budget_amendments`

**BudgetAmendment** · `app/models/finance.py`

> Extra money leadership approved for a budget line, as recorded. Each row is an audit record of one increase: how much, why, who approved it and when, and which member entered it. An amendment is entered ``pending`` and moves nothing; a second officer -- a ``finance.budget_review`` or ``finance.manage`` holder other than the member who entered it -- confirms it, which raises the line's ``amount_budgeted`` by ``amount`` in the same transaction, or rejects it. ``amount_budgeted`` stays the single live ceiling the spend checks read. The line's *original* budget is not stored anywhere; it is ``amount_budgeted`` minus the sum of the *confirmed* rows (``FinanceService._budget_row``). There is no edit or delete path: an amendment is what the department approved. A mistaken one is corrected by a **reversing entry** (owner decision, 2026-10-09): a new row whose ``amount`` is negative -- the whole original, or since 2026-11-01 any part of it, so $2,500 entered for $250 is corrected by one reversal of $2,250 -- and whose ``reverses_amendment_id`` names it. The original stays on record, ``amount_budgeted`` drops by the amount, and the original budget -- current less the sum of every row, reversals included -- is unchanged. ``FinanceService.reverse_budget_amendment`` holds the rules.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `budget_id` | VARCHAR(36) | no | FK, IDX |  | → `budgets.id` ON DELETE CASCADE |
| `amount` | NUMERIC(12, 2) | no |  |  |  |
| `reason` | TEXT | no |  |  |  |
| `approved_by` | VARCHAR(200) | no |  |  |  |
| `approved_on` | DATE | no |  |  |  |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `created_at` | DATETIME | no |  | `now()` |  |
| `reverses_amendment_id` | VARCHAR(36) | yes | FK, UQ |  | → `budget_amendments.id` ON DELETE SET NULL |
| `reverses_amendment_ref` | VARCHAR(36) | yes |  |  |  |
| `status` | ENUM(`pending`, `confirmed`, `rejected`) | no |  | `'pending'` |  |
| `decided_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `decided_at` | DATETIME | yes |  |  |  |
| `decision_note` | TEXT | yes |  |  |  |

**Indexes**

- `ix_budget_amendments_budget_id` (`budget_id`)
- `ix_budget_amendments_organization_id` (`organization_id`)

**Constraints**

- UNIQUE `uq_budget_amendments_reverses_amendment_id` (`reverses_amendment_id`)

### `budget_categories`

**BudgetCategory** · `app/models/finance.py`

> Budget category (hierarchical)

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `name` | VARCHAR(200) | no |  |  |  |
| `description` | TEXT | yes |  |  |  |
| `parent_category_id` | VARCHAR(36) | yes | FK |  | → `budget_categories.id` ON DELETE SET NULL |
| `sort_order` | INTEGER | no |  | `0` |  |
| `is_active` | BOOL | no |  | `True` |  |
| `qb_account_name` | VARCHAR(200) | yes |  |  |  |
| `functional_class` | ENUM(`program`, `management_general`, `fundraising`) | yes |  |  |  |
| `owner_position_id` | VARCHAR(36) | yes | FK, IDX |  | → `positions.id` ON DELETE SET NULL |
| `charge_access` | ENUM(`open`, `restricted`) | yes |  |  |  |
| `created_at` | DATETIME | no |  | `now()` |  |
| `updated_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_budget_categories_org_id` (`organization_id`)
- `ix_budget_categories_owner_position_id` (`owner_position_id`)

### `budget_category_charge_positions`

**BudgetCategoryChargePosition** · `app/models/finance.py`

> A position named as able to charge a restricted category's lines. Only read while the category's own ``charge_access`` is ``restricted``: a category that inherits its rule inherits the parent's list with it, so the positions always belong to the category that set the restriction.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `category_id` | VARCHAR(36) | no | FK |  | → `budget_categories.id` ON DELETE CASCADE |
| `position_id` | VARCHAR(36) | no | FK, IDX |  | → `positions.id` ON DELETE CASCADE |
| `created_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_budget_category_charge_positions_organization_id` (`organization_id`)
- `ix_budget_category_charge_positions_position_id` (`position_id`)

**Constraints**

- UNIQUE `uq_budget_category_charge_positions_category_position` (`category_id`, `position_id`)

### `budget_requests`

**BudgetRequest** · `app/models/finance.py`

> A line owner's proposed amount for a budget line in a draft year. Either ``budget_id`` names the draft-year line the request is for, or — for a line that does not exist yet — ``category_id`` and ``station_id`` describe the proposed line and ``owner_position_id`` the position that will own it. Approving a proposal creates the line and links it here. Who may make one is the ownership rule in ``app/services/finance_budget_ownership.py``; the lifecycle is ``app/services/finance_budget_request_service.py``.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `fiscal_year_id` | VARCHAR(36) | no | FK, IDX |  | → `fiscal_years.id` ON DELETE CASCADE |
| `budget_id` | VARCHAR(36) | yes | FK, IDX |  | → `budgets.id` ON DELETE SET NULL |
| `category_id` | VARCHAR(36) | yes | FK |  | → `budget_categories.id` ON DELETE SET NULL |
| `station_id` | VARCHAR(36) | yes | FK |  | → `facilities.id` ON DELETE SET NULL |
| `owner_position_id` | VARCHAR(36) | yes | FK, IDX |  | → `positions.id` ON DELETE SET NULL |
| `requested_amount` | NUMERIC(12, 2) | yes |  |  |  |
| `justification` | TEXT | yes |  |  |  |
| `status` | ENUM(`draft`, `submitted`, `approved`, `adjusted`, `declined`) | no |  | `'draft'` |  |
| `approved_amount` | NUMERIC(12, 2) | yes |  |  |  |
| `decision_note` | TEXT | yes |  |  |  |
| `submitted_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `submitted_at` | DATETIME | yes |  |  |  |
| `decided_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `decided_at` | DATETIME | yes |  |  |  |
| `review_amount` | NUMERIC(12, 2) | yes |  |  |  |
| `review_note` | TEXT | yes |  |  |  |
| `reviewed_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `reviewed_at` | DATETIME | yes |  |  |  |
| `created_at` | DATETIME | no |  | `now()` |  |
| `updated_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_budget_requests_budget_id` (`budget_id`)
- `ix_budget_requests_fiscal_year_id` (`fiscal_year_id`)
- `ix_budget_requests_organization_id` (`organization_id`)
- `ix_budget_requests_owner_position_id` (`owner_position_id`)

### `budgets`

**Budget** · `app/models/finance.py`

> Budget line for a category within a fiscal year

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `fiscal_year_id` | VARCHAR(36) | no | FK |  | → `fiscal_years.id` ON DELETE CASCADE |
| `category_id` | VARCHAR(36) | no | FK |  | → `budget_categories.id` ON DELETE CASCADE |
| `amount_budgeted` | NUMERIC(12, 2) | no |  | `0` |  |
| `amount_spent` | NUMERIC(12, 2) | no |  | `0` |  |
| `amount_encumbered` | NUMERIC(12, 2) | no |  | `0` |  |
| `notes` | TEXT | yes |  |  |  |
| `station_id` | VARCHAR(36) | yes | FK |  | → `facilities.id` ON DELETE SET NULL |
| `owner_position_id` | VARCHAR(36) | yes | FK, IDX |  | → `positions.id` ON DELETE SET NULL |
| `created_by` | VARCHAR(36) | no | FK |  | → `users.id` ON DELETE RESTRICT |
| `created_at` | DATETIME | no |  | `now()` |  |
| `updated_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_budgets_org_fy_cat` (`organization_id`, `fiscal_year_id`, `category_id`)
- `ix_budgets_owner_position_id` (`owner_position_id`)

### `check_requests`

**CheckRequest** · `app/models/finance.py`

> Request to cut a check for payment

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `request_number` | VARCHAR(20) | no |  |  |  |
| `requested_by` | VARCHAR(36) | no | FK |  | → `users.id` ON DELETE RESTRICT |
| `fiscal_year_id` | VARCHAR(36) | no | FK |  | → `fiscal_years.id` ON DELETE CASCADE |
| `budget_id` | VARCHAR(36) | yes | FK |  | → `budgets.id` ON DELETE SET NULL |
| `functional_class` | ENUM(`program`, `management_general`, `fundraising`) | yes |  |  |  |
| `fund_campaign_id` | VARCHAR(36) | yes | FK, IDX |  | → `fundraising_campaigns.id` ON DELETE SET NULL |
| `grant_budget_item_id` | VARCHAR(36) | yes | FK, IDX |  | → `grant_budget_items.id` ON DELETE RESTRICT |
| `cover_budget_id` | VARCHAR(36) | yes | FK, IDX |  | → `budgets.id` ON DELETE RESTRICT |
| `grant_portion` | NUMERIC(12, 2) | yes |  |  |  |
| `cover_portion` | NUMERIC(12, 2) | yes |  |  |  |
| `is_advance` | BOOL | no |  | `0` |  |
| `raised_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `advance_return_method` | VARCHAR(20) | yes |  |  |  |
| `reimbursement_payout_id` | VARCHAR(36) | yes | FK, IDX |  | → `reimbursement_request_payouts.id` ON DELETE SET NULL |
| `expense_report_id` | VARCHAR(36) | yes | FK, IDX |  | → `expense_reports.id` ON DELETE SET NULL |
| `payee_name` | VARCHAR(300) | no |  |  |  |
| `payee_address` | TEXT | yes |  |  |  |
| `amount` | NUMERIC(12, 2) | no |  |  |  |
| `memo` | VARCHAR(500) | yes |  |  |  |
| `purpose` | TEXT | yes |  |  |  |
| `receipt_document_id` | VARCHAR(36) | yes | FK, IDX |  | → `documents.id` ON DELETE SET NULL |
| `status` | ENUM(`draft`, `submitted`, `pending_approval`, `approved`, `denied`, `issued`, `voided`, `cancelled`) | no |  | `'draft'` |  |
| `submitted_at` | DATETIME | yes |  |  |  |
| `approved_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `approved_at` | DATETIME | yes |  |  |  |
| `first_approved_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `first_approved_at` | DATETIME | yes |  |  |  |
| `second_approval_requested_at` | DATETIME | yes |  |  |  |
| `denial_reason` | TEXT | yes |  |  |  |
| `check_number` | VARCHAR(50) | yes |  |  |  |
| `check_date` | DATETIME | yes |  |  |  |
| `voided_at` | DATETIME | yes |  |  |  |
| `qb_exported_at` | DATETIME | yes |  |  |  |
| `qb_export_log_id` | VARCHAR(36) | yes | FK |  | → `finance_export_logs.id` ON DELETE SET NULL |
| `qb_export_account` | VARCHAR(200) | yes |  |  |  |
| `qb_export_offset_account` | VARCHAR(200) | yes |  |  |  |
| `qb_export_entry` | JSON | yes |  |  |  |
| `qb_export_parts` | JSON | yes |  |  |  |
| `qb_void_exported_at` | DATETIME | yes |  |  |  |
| `qb_void_export_log_id` | VARCHAR(36) | yes | FK |  | → `finance_export_logs.id` ON DELETE SET NULL |
| `notes` | TEXT | yes |  |  |  |
| `created_at` | DATETIME | no |  | `now()` |  |
| `updated_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_check_requests_cover_budget_id` (`cover_budget_id`)
- `ix_check_requests_expense_report_id` (`expense_report_id`)
- `ix_check_requests_fund_campaign_id` (`fund_campaign_id`)
- `ix_check_requests_grant_budget_item_id` (`grant_budget_item_id`)
- `ix_check_requests_org_status` (`organization_id`, `status`)
- `ix_check_requests_receipt_document_id` (`receipt_document_id`)
- `ix_check_requests_reimbursement_payout_id` (`reimbursement_payout_id`)

**Constraints**

- UNIQUE `uq_check_requests_org_number` (`organization_id`, `request_number`)

### `dues_payments`

**DuesPayment** · `app/models/finance.py`

> A single payment received against a member's dues (FIN-6). ``MemberDues`` used to be the only record of payment: one ``amount_paid`` total plus one set of ``payment_method`` / ``transaction_reference`` / ``notes`` columns, all overwritten by whichever payment was entered last. Nothing recorded that a payment had *happened*, so a retry could not be distinguished from a second instalment, and the detail of every earlier payment was destroyed as soon as another arrived. Each payment is now a row here, and the columns on ``MemberDues`` are derived from this ledger rather than mutated in place — see ``_apply_payment_totals``. That makes the total recomputable rather than accumulated, which is what allows a double-submission to be rejected without guessing. A payment that did not stand (a returned check, a refund) is reversed, not deleted: the row stays with who reversed it, when and why, and the totals leave it out (owner decision 2026-12-26).

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `member_dues_id` | VARCHAR(36) | no | FK, IDX |  | → `member_dues.id` ON DELETE CASCADE |
| `amount` | NUMERIC(12, 2) | no |  |  |  |
| `payment_method` | VARCHAR(50) | yes |  |  |  |
| `transaction_reference` | VARCHAR(200) | yes |  |  |  |
| `notes` | TEXT | yes |  |  |  |
| `received_at` | DATETIME | no |  |  |  |
| `recorded_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `qb_exported_at` | DATETIME | yes |  |  |  |
| `qb_export_log_id` | VARCHAR(36) | yes | FK |  | → `finance_export_logs.id` ON DELETE SET NULL |
| `qb_deposit_account` | VARCHAR(200) | yes |  |  |  |
| `qb_income_account` | VARCHAR(200) | yes |  |  |  |
| `reversed_at` | DATETIME | yes |  |  |  |
| `reversed_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `reversal_reason` | TEXT | yes |  |  |  |
| `qb_reversal_exported_at` | DATETIME | yes |  |  |  |
| `qb_reversal_export_log_id` | VARCHAR(36) | yes | FK |  | → `finance_export_logs.id` ON DELETE SET NULL |
| `created_at` | DATETIME | no |  | `now()` |  |
| `updated_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_dues_payments_dues` (`member_dues_id`, `received_at`)
- `ix_dues_payments_org_id` (`organization_id`)

**Constraints**

- UNIQUE `uq_dues_payment_reference` (`member_dues_id`, `transaction_reference`)

### `dues_schedules`

**DuesSchedule** · `app/models/finance.py`

> Schedule for dues collection

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `name` | VARCHAR(200) | no |  |  |  |
| `amount` | NUMERIC(12, 2) | no |  |  |  |
| `frequency` | ENUM(`annual`, `semi_annual`, `quarterly`, `monthly`) | no |  |  |  |
| `due_date` | DATETIME | no |  |  |  |
| `grace_period_days` | INTEGER | no |  | `30` |  |
| `late_fee_amount` | NUMERIC(12, 2) | yes |  |  |  |
| `fiscal_year_id` | VARCHAR(36) | yes | FK |  | → `fiscal_years.id` ON DELETE SET NULL |
| `applies_to_membership_types` | JSON | yes |  |  |  |
| `terms_effective_at` | DATETIME | yes |  |  |  |
| `qb_income_account` | VARCHAR(200) | yes |  |  |  |
| `qb_deposit_account` | VARCHAR(200) | yes |  |  |  |
| `is_active` | BOOL | no |  | `True` |  |
| `notes` | TEXT | yes |  |  |  |
| `created_by` | VARCHAR(36) | no | FK |  | → `users.id` ON DELETE RESTRICT |
| `created_at` | DATETIME | no |  | `now()` |  |
| `updated_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_dues_schedules_org_id` (`organization_id`)

### `expense_line_items`

**ExpenseLineItem** · `app/models/finance.py`

> Individual line item within an expense report

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `expense_report_id` | VARCHAR(36) | no | FK, IDX |  | → `expense_reports.id` ON DELETE CASCADE |
| `budget_id` | VARCHAR(36) | yes | FK |  | → `budgets.id` ON DELETE SET NULL |
| `functional_class` | ENUM(`program`, `management_general`, `fundraising`) | yes |  |  |  |
| `fund_campaign_id` | VARCHAR(36) | yes | FK, IDX |  | → `fundraising_campaigns.id` ON DELETE SET NULL |
| `grant_budget_item_id` | VARCHAR(36) | yes | FK, IDX |  | → `grant_budget_items.id` ON DELETE RESTRICT |
| `description` | VARCHAR(500) | no |  |  |  |
| `amount` | NUMERIC(12, 2) | no |  |  |  |
| `date_incurred` | DATETIME | no |  |  |  |
| `expense_type` | ENUM(`general`, `uniform_reimbursement`, `ppe_replacement`, `boot_allowance`, `training_reimbursement`, `certification_fee`, `conference`, `travel`, `meals`, `mileage`, `equipment_purchase`, `other`) | no |  | `'general'` |  |
| `receipt_url` | VARCHAR(500) | yes |  |  |  |
| `receipt_document_id` | VARCHAR(36) | yes | FK |  | → `documents.id` ON DELETE SET NULL |
| `merchant` | VARCHAR(300) | yes |  |  |  |
| `mileage_trips` | JSON | yes |  |  |  |
| `mileage_rate` | NUMERIC(6, 3) | yes |  |  |  |
| `substantiated_late` | BOOL | no |  | `0` |  |
| `created_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_expense_line_items_fund_campaign_id` (`fund_campaign_id`)
- `ix_expense_line_items_grant_budget_item_id` (`grant_budget_item_id`)
- `ix_expense_line_items_report` (`expense_report_id`)

### `expense_reports`

**ExpenseReport** · `app/models/finance.py`

> Expense report submitted by a member for reimbursement

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `report_number` | VARCHAR(20) | no |  |  |  |
| `submitted_by` | VARCHAR(36) | no | FK |  | → `users.id` ON DELETE RESTRICT |
| `fiscal_year_id` | VARCHAR(36) | no | FK |  | → `fiscal_years.id` ON DELETE CASCADE |
| `title` | VARCHAR(300) | no |  |  |  |
| `description` | TEXT | yes |  |  |  |
| `total_amount` | NUMERIC(12, 2) | no |  | `0` |  |
| `status` | ENUM(`draft`, `submitted`, `pending_approval`, `approved`, `denied`, `paid`, `cancelled`) | no |  | `'draft'` |  |
| `approved_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `approved_at` | DATETIME | yes |  |  |  |
| `first_approved_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `first_approved_at` | DATETIME | yes |  |  |  |
| `second_approval_requested_at` | DATETIME | yes |  |  |  |
| `denial_reason` | TEXT | yes |  |  |  |
| `paid_at` | DATETIME | yes |  |  |  |
| `advance_id` | VARCHAR(36) | yes | FK, IDX |  | → `check_requests.id` ON DELETE SET NULL |
| `advance_applied` | NUMERIC(12, 2) | yes |  |  |  |
| `purchase_request_id` | VARCHAR(36) | yes | FK, IDX |  | → `purchase_requests.id` ON DELETE SET NULL |
| `reimbursement_payout_id` | VARCHAR(36) | yes | FK, IDX |  | → `reimbursement_request_payouts.id` ON DELETE SET NULL |
| `submitted_at` | DATETIME | yes |  |  |  |
| `late_acknowledged_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `late_acknowledged_at` | DATETIME | yes |  |  |  |
| `budget_committed_at` | DATETIME | yes |  |  |  |
| `qb_exported_at` | DATETIME | yes |  |  |  |
| `qb_export_log_id` | VARCHAR(36) | yes | FK |  | → `finance_export_logs.id` ON DELETE SET NULL |
| `payment_method` | VARCHAR(50) | yes |  |  |  |
| `notes` | TEXT | yes |  |  |  |
| `created_at` | DATETIME | no |  | `now()` |  |
| `updated_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_expense_reports_advance_id` (`advance_id`)
- `ix_expense_reports_org_status` (`organization_id`, `status`)
- `ix_expense_reports_purchase_request_id` (`purchase_request_id`)
- `ix_expense_reports_reimbursement_payout_id` (`reimbursement_payout_id`)

**Constraints**

- UNIQUE `uq_expense_reports_org_number` (`organization_id`, `report_number`)

### `finance_export_entries`

**ExportEntry** · `app/models/finance.py`

> One payment, or the reversal of one, that a complete export carried. Each payment's own ``qb_export_log_id`` names only the newest file it went out in. A period sent twice is in two files, and the one the Treasurer imported may be the first, so the check for payments QuickBooks already holds reads every file from here.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `export_log_id` | VARCHAR(36) | no | FK |  | → `finance_export_logs.id` ON DELETE CASCADE |
| `entry_type` | ENUM(`purchase_request`, `expense_report`, `check_request`, `check_void`, `dues_payment`, `dues_reversal`, `advance_return`) | no |  |  |  |
| `entry_id` | VARCHAR(36) | no |  |  |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `deleted_in_quickbooks` | BOOL | no |  | `0` |  |

**Indexes**

- `ix_finance_export_entries_entry` (`organization_id`, `entry_type`, `entry_id`)

**Constraints**

- UNIQUE `uq_finance_export_entries_entry` (`export_log_id`, `entry_type`, `entry_id`)

### `finance_export_logs`

**ExportLog** · `app/models/finance.py`

> Log of an export attempt, including interrupted streams.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `export_type` | VARCHAR(50) | no |  |  |  |
| `date_range_start` | DATETIME | no |  |  |  |
| `date_range_end` | DATETIME | no |  |  |  |
| `record_count` | INTEGER | no |  | `0` |  |
| `file_format` | ENUM(`csv`, `iif`) | no |  |  |  |
| `exported_by` | VARCHAR(36) | no | FK |  | → `users.id` ON DELETE RESTRICT |
| `exported_at` | DATETIME | no |  | `now()` |  |
| `status` | VARCHAR(20) | no |  | `'pending'` |  |
| `error_message` | VARCHAR(500) | yes |  |  |  |
| `completed_at` | DATETIME | yes |  |  |  |
| `imported_at` | DATETIME | yes |  |  |  |
| `imported_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |

**Indexes**

- `ix_export_logs_org_id` (`organization_id`)

### `finance_export_mappings`

**ExportMapping** · `app/models/finance.py`

> Mapping between internal budget categories and QuickBooks accounts

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `internal_category` | VARCHAR(200) | no |  |  |  |
| `qb_account_name` | VARCHAR(200) | no |  |  |  |
| `qb_account_number` | VARCHAR(50) | yes |  |  |  |
| `qb_offset_account_name` | VARCHAR(200) | yes |  |  |  |
| `mapping_type` | ENUM(`expense`, `income`, `asset`) | no |  |  |  |
| `created_at` | DATETIME | no |  | `now()` |  |
| `updated_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_export_mappings_org_id` (`organization_id`)

### `finance_qb_chart_accounts`

**QuickBooksChartAccount** · `app/models/finance.py`

> One account of the department's QuickBooks chart of accounts, as the Treasurer last uploaded it. The journal-entry import matches accounts by name, so a name the chart does not hold fails at import, after the file has left. With a chart on file the export refuses such a name first. Each upload replaces the whole set; none on file turns the check off.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `name` | VARCHAR(255) | no |  |  |  |
| `account_type` | VARCHAR(100) | yes |  |  |  |
| `uploaded_at` | DATETIME | no |  |  |  |
| `uploaded_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |

**Indexes**

- `ix_finance_qb_chart_accounts_org_id` (`organization_id`)

### `fiscal_years`

**FiscalYear** · `app/models/finance.py`

> Fiscal year definition for the organization

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `name` | VARCHAR(100) | no |  |  |  |
| `start_date` | DATETIME | no |  |  |  |
| `end_date` | DATETIME | no |  |  |  |
| `status` | ENUM(`draft`, `active`, `closed`) | no |  | `'draft'` |  |
| `is_locked` | BOOL | no |  | `False` |  |
| `request_deadline` | DATE | yes |  |  |  |
| `planning_stage` | ENUM(`requests`, `leadership_review`, `board_review`, `adopted`) | yes |  |  |  |
| `adopted_on` | DATE | yes |  |  |  |
| `adoption_reference` | VARCHAR(500) | yes |  |  |  |
| `adoption_notes` | TEXT | yes |  |  |  |
| `adoption_recorded_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `adoption_recorded_at` | DATETIME | yes |  |  |  |
| `closing_started_at` | DATETIME | yes |  |  |  |
| `locked_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `locked_at` | DATETIME | yes |  |  |  |
| `lock_notes` | TEXT | yes |  |  |  |
| `created_by` | VARCHAR(36) | no | FK |  | → `users.id` ON DELETE RESTRICT |
| `created_at` | DATETIME | no |  | `now()` |  |
| `updated_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_fiscal_years_org_status` (`organization_id`, `status`)

### `grant_cover_approvals`

**GrantCoverApproval** · `app/models/finance.py`

> The owner's decision on using a department line to cover a grant overrun. Its own table, not a step of ApprovalStepRecord: that model's step_id and chain_id are assumed present throughout the approval code, and a cover approval belongs to no chain. One per document, made at submit: the cover is changed only while the document is a draft, a denial is final, and cancelling the document marks a pending one cancelled.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `entity_type` | ENUM(`purchase_request`, `expense_report`, `check_request`, `reimbursement_request`) | no |  |  |  |
| `entity_id` | VARCHAR(36) | no |  |  |  |
| `cover_budget_id` | VARCHAR(36) | no | FK |  | → `budgets.id` ON DELETE RESTRICT |
| `status` | ENUM(`pending`, `approved`, `denied`, `cancelled`) | no |  | `pending` |  |
| `acted_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `acted_at` | DATETIME | yes |  |  |  |
| `reason` | TEXT | yes |  |  |  |
| `overridden` | BOOL | no |  | `0` |  |
| `created_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_grant_cover_approvals_organization_id` (`organization_id`)

**Constraints**

- UNIQUE `uq_grant_cover_approvals_entity` (`entity_type`, `entity_id`)

### `member_dues`

**MemberDues** · `app/models/finance.py`

> Individual member dues payment record

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `dues_schedule_id` | VARCHAR(36) | no | FK, IDX |  | → `dues_schedules.id` ON DELETE CASCADE |
| `user_id` | VARCHAR(36) | no | FK, IDX |  | → `users.id` ON DELETE CASCADE |
| `billing_period` | VARCHAR(10) | no |  |  |  |
| `amount_due` | NUMERIC(12, 2) | no |  |  |  |
| `amount_paid` | NUMERIC(12, 2) | no |  | `0` |  |
| `status` | ENUM(`pending`, `paid`, `partial`, `overdue`, `waived`, `exempt`) | no |  | `'pending'` |  |
| `due_date` | DATETIME | no |  |  |  |
| `paid_date` | DATETIME | yes |  |  |  |
| `payment_method` | VARCHAR(50) | yes |  |  |  |
| `transaction_reference` | VARCHAR(200) | yes |  |  |  |
| `late_fee_applied` | NUMERIC(12, 2) | yes |  |  |  |
| `due_reminder_sent_at` | DATETIME | yes |  |  |  |
| `overdue_reminder_sent_at` | DATETIME | yes |  |  |  |
| `waived_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `waived_at` | DATETIME | yes |  |  |  |
| `waive_reason` | TEXT | yes |  |  |  |
| `notes` | TEXT | yes |  |  |  |
| `created_at` | DATETIME | no |  | `now()` |  |
| `updated_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_member_dues_org_id` (`organization_id`)
- `ix_member_dues_schedule` (`dues_schedule_id`, `status`)
- `ix_member_dues_user` (`user_id`, `status`)

**Constraints**

- UNIQUE `uq_member_dues_schedule_user_period` (`dues_schedule_id`, `user_id`, `billing_period`)

### `purchase_requests`

**PurchaseRequest** · `app/models/finance.py`

> Purchase request submitted by a member

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `request_number` | VARCHAR(20) | no |  |  |  |
| `fiscal_year_id` | VARCHAR(36) | no | FK |  | → `fiscal_years.id` ON DELETE CASCADE |
| `budget_id` | VARCHAR(36) | yes | FK |  | → `budgets.id` ON DELETE SET NULL |
| `functional_class` | ENUM(`program`, `management_general`, `fundraising`) | yes |  |  |  |
| `fund_campaign_id` | VARCHAR(36) | yes | FK, IDX |  | → `fundraising_campaigns.id` ON DELETE SET NULL |
| `grant_budget_item_id` | VARCHAR(36) | yes | FK, IDX |  | → `grant_budget_items.id` ON DELETE RESTRICT |
| `cover_budget_id` | VARCHAR(36) | yes | FK, IDX |  | → `budgets.id` ON DELETE RESTRICT |
| `grant_portion` | NUMERIC(12, 2) | yes |  |  |  |
| `cover_portion` | NUMERIC(12, 2) | yes |  |  |  |
| `requested_by` | VARCHAR(36) | no | FK |  | → `users.id` ON DELETE RESTRICT |
| `title` | VARCHAR(300) | no |  |  |  |
| `description` | TEXT | yes |  |  |  |
| `vendor` | VARCHAR(300) | yes |  |  |  |
| `estimated_amount` | NUMERIC(12, 2) | no |  |  |  |
| `actual_amount` | NUMERIC(12, 2) | yes |  |  |  |
| `reapproval_from_amount` | NUMERIC(12, 2) | yes |  |  |  |
| `status` | ENUM(`draft`, `submitted`, `pending_approval`, `approved`, `denied`, `ordered`, `received`, `paid`, `reimbursed`, `cancelled`) | no |  | `'draft'` |  |
| `submitted_at` | DATETIME | yes |  |  |  |
| `priority` | ENUM(`low`, `medium`, `high`, `urgent`) | no |  | `'medium'` |  |
| `approved_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `approved_at` | DATETIME | yes |  |  |  |
| `first_approved_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `first_approved_at` | DATETIME | yes |  |  |  |
| `second_approval_requested_at` | DATETIME | yes |  |  |  |
| `denial_reason` | TEXT | yes |  |  |  |
| `ordered_at` | DATETIME | yes |  |  |  |
| `received_at` | DATETIME | yes |  |  |  |
| `paid_at` | DATETIME | yes |  |  |  |
| `qb_exported_at` | DATETIME | yes |  |  |  |
| `qb_export_log_id` | VARCHAR(36) | yes | FK |  | → `finance_export_logs.id` ON DELETE SET NULL |
| `notes` | TEXT | yes |  |  |  |
| `receipt_url` | VARCHAR(500) | yes |  |  |  |
| `receipt_document_id` | VARCHAR(36) | yes | FK |  | → `documents.id` ON DELETE SET NULL |
| `apparatus_id` | VARCHAR(36) | yes | FK |  | → `apparatus.id` ON DELETE SET NULL |
| `facility_id` | VARCHAR(36) | yes | FK |  | → `facilities.id` ON DELETE SET NULL |
| `created_at` | DATETIME | no |  | `now()` |  |
| `updated_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_purchase_requests_cover_budget_id` (`cover_budget_id`)
- `ix_purchase_requests_fund_campaign_id` (`fund_campaign_id`)
- `ix_purchase_requests_grant_budget_item_id` (`grant_budget_item_id`)
- `ix_purchase_requests_org_fy` (`organization_id`, `fiscal_year_id`)
- `ix_purchase_requests_org_status` (`organization_id`, `status`)

**Constraints**

- UNIQUE `uq_purchase_requests_org_number` (`organization_id`, `request_number`)

### `quickbooks_connections`

**QuickBooksConnection** · `app/models/finance.py`

> A department's connection to its QuickBooks Online company. One row per department. The tokens Intuit issues are encrypted at rest; the refresh token changes as Intuit rotates it, and the newest one is the only one kept ("Always store the latest refresh_token value", Intuit's OAuth 2.0 guide). ``pending_attempt`` holds the one connect attempt in flight (its nonce, who started it, when it expires), encrypted too, so a callback can be completed once and only by the browser that began it.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, UQ |  | → `organizations.id` ON DELETE CASCADE |
| `status` | VARCHAR(20) | no |  | `'disconnected'` |  |
| `environment` | VARCHAR(20) | yes |  |  |  |
| `realm_id` | VARCHAR(32) | yes |  |  |  |
| `access_token` | TEXT | yes |  |  |  |
| `refresh_token` | TEXT | yes |  |  |  |
| `access_token_expires_at` | DATETIME | yes |  |  |  |
| `refresh_token_expires_at` | DATETIME | yes |  |  |  |
| `pending_attempt` | TEXT | yes |  |  |  |
| `post_from` | DATETIME | yes |  |  |  |
| `connected_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `connected_at` | DATETIME | yes |  |  |  |
| `last_sync_at` | DATETIME | yes |  |  |  |
| `last_error` | VARCHAR(500) | yes |  |  |  |
| `sync_lease_until` | DATETIME | yes |  |  |  |
| `created_at` | DATETIME | no |  | `now()` |  |
| `updated_at` | DATETIME | no |  | `now()` |  |

**Constraints**

- UNIQUE `uq_quickbooks_connections_organization_id` (`organization_id`)

### `quickbooks_postings`

**QuickBooksPosting** · `app/models/finance.py`

> One payment's journey to QuickBooks Online as a Purchase. The unique key on (organization, payment type, payment) is what makes a payment post once whatever runs twice: a second sweep finds the row and leaves it. ``request_id`` is sent as Intuit's ``requestid``, which makes Intuit answer a resent create with the original response instead of a second Purchase; it is kept across transient failures and replaced only after Intuit refused the request outright, when nothing was created.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `payment_type` | VARCHAR(20) | no |  |  |  |
| `payment_id` | VARCHAR(36) | no |  |  |  |
| `document_number` | VARCHAR(20) | no |  |  |  |
| `status` | VARCHAR(20) | no |  | `'queued'` |  |
| `request_id` | VARCHAR(50) | no | UQ |  |  |
| `realm_id` | VARCHAR(32) | yes |  |  |  |
| `qb_purchase_id` | VARCHAR(32) | yes |  |  |  |
| `qb_vendor_id` | VARCHAR(32) | yes |  |  |  |
| `vendor_name` | VARCHAR(300) | yes |  |  |  |
| `amount` | NUMERIC(12, 2) | yes |  |  |  |
| `attempts` | INTEGER | no |  | `0` |  |
| `next_attempt_at` | DATETIME | yes |  |  |  |
| `last_error` | VARCHAR(500) | yes |  |  |  |
| `posted_at` | DATETIME | yes |  |  |  |
| `created_at` | DATETIME | no |  | `now()` |  |
| `updated_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_quickbooks_postings_org_status` (`organization_id`, `status`)

**Constraints**

- UNIQUE `uq_quickbooks_postings_payment` (`organization_id`, `payment_type`, `payment_id`)
- UNIQUE `uq_quickbooks_postings_purchase` (`realm_id`, `qb_purchase_id`)
- UNIQUE `uq_quickbooks_postings_request_id` (`request_id`)

## Forms

### `form_fields`

**FormField** · `app/models/forms.py`

> Form Field model Represents a single field within a form definition.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `form_id` | VARCHAR(36) | no | FK, IDX |  | → `forms.id` ON DELETE CASCADE |
| `label` | VARCHAR(255) | no |  |  |  |
| `field_type` | ENUM(`text`, `textarea`, `number`, `email`, `phone`, `date`, `time`, `datetime`, `select`, `multiselect`, `checkbox`, `radio`, `file`, `signature`, `section_header`, `member_lookup`) | no |  |  |  |
| `placeholder` | VARCHAR(255) | yes |  |  |  |
| `help_text` | TEXT | yes |  |  |  |
| `default_value` | TEXT | yes |  |  |  |
| `required` | BOOL | yes |  | `False` |  |
| `min_length` | INTEGER | yes |  |  |  |
| `max_length` | INTEGER | yes |  |  |  |
| `min_value` | INTEGER | yes |  |  |  |
| `max_value` | INTEGER | yes |  |  |  |
| `validation_pattern` | VARCHAR(500) | yes |  |  |  |
| `options` | JSON | yes |  |  |  |
| `condition_field_id` | VARCHAR(36) | yes |  |  |  |
| `condition_operator` | VARCHAR(20) | yes |  |  |  |
| `condition_value` | VARCHAR(500) | yes |  |  |  |
| `sort_order` | INTEGER | no |  | `0` |  |
| `width` | VARCHAR(20) | yes |  | `'full'` |  |
| `applicant_field` | VARCHAR(40) | yes |  |  |  |
| `is_sensitive` | BOOL | no |  | `false` |  |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `idx_form_fields_form_order` (`form_id`, `sort_order`)

### `form_integrations`

**FormIntegration** · `app/models/forms.py`

> Form Integration model Defines how a form submission feeds data into other modules (e.g., membership interest form -> membership module, equipment assignment form -> inventory module).

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `form_id` | VARCHAR(36) | no | FK |  | → `forms.id` ON DELETE CASCADE |
| `organization_id` | VARCHAR(36) | no | FK |  | → `organizations.id` ON DELETE CASCADE |
| `target_module` | ENUM(`membership`, `inventory`, `events`) | no |  |  |  |
| `integration_type` | ENUM(`membership_interest`, `equipment_assignment`, `event_registration`, `event_request`) | no |  |  |  |
| `field_mappings` | JSON | no |  |  |  |
| `is_active` | BOOL | yes |  | `True` |  |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |

**Constraints**

- UNIQUE `uq_form_integration_target` (`form_id`, `target_module`)

### `form_submissions`

**FormSubmission** · `app/models/forms.py`

> Form Submission model Represents a completed submission of a form by a user or anonymous visitor.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `form_id` | VARCHAR(36) | no | FK, IDX |  | → `forms.id` ON DELETE CASCADE |
| `submitted_by` | VARCHAR(36) | yes | FK, IDX |  | → `users.id` ON DELETE SET NULL |
| `submitted_at` | DATETIME | yes |  | `now()` |  |
| `data` | JSON | no |  |  |  |
| `sensitive_data` | TEXT | yes |  |  |  |
| `submitter_name` | VARCHAR(255) | yes |  |  |  |
| `submitter_email` | TEXT | yes |  |  |  |
| `is_public_submission` | BOOL | yes |  | `False` |  |
| `submission_key` | VARCHAR(64) | yes |  |  |  |
| `ip_address` | VARCHAR(45) | yes |  |  |  |
| `user_agent` | VARCHAR(500) | yes |  |  |  |
| `integration_processed` | BOOL | yes |  | `False` |  |
| `integration_result` | JSON | yes |  |  |  |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `idx_form_submissions_org_form` (`organization_id`, `form_id`)
- `idx_form_submissions_org_user` (`organization_id`, `submitted_by`)
- `ix_form_submissions_form_id` (`form_id`)
- `ix_form_submissions_submitted_by` (`submitted_by`)

**Constraints**

- UNIQUE `uq_form_submissions_submission_key` (`form_id`, `submission_key`)

### `forms`

**Form** · `app/models/forms.py`

> Form model Represents a form definition/template that can be filled out by members or the public (if public access is enabled).

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `name` | VARCHAR(255) | no |  |  |  |
| `description` | TEXT | yes |  |  |  |
| `category` | ENUM(`safety`, `operations`, `administration`, `training`, `other`) | no |  | `operations` |  |
| `status` | ENUM(`draft`, `published`, `archived`) | no | IDX | `draft` |  |
| `allow_multiple_submissions` | BOOL | yes |  | `True` |  |
| `require_authentication` | BOOL | yes |  | `True` |  |
| `notify_on_submission` | BOOL | yes |  | `False` |  |
| `notification_emails` | TEXT | yes |  |  |  |
| `public_slug` | VARCHAR(12) | yes | UQ, UQ-IDX | `generate_slug()` |  |
| `is_public` | BOOL | yes |  | `False` |  |
| `allow_embed` | BOOL | no |  | `false` |  |
| `integration_type` | VARCHAR(50) | yes | IDX |  |  |
| `version` | INTEGER | yes |  | `1` |  |
| `is_template` | BOOL | yes | IDX | `False` |  |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |
| `published_at` | DATETIME | yes |  |  |  |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE RESTRICT |

**Indexes**

- `idx_forms_org_category` (`organization_id`, `category`)
- `idx_forms_org_status` (`organization_id`, `status`)
- `idx_forms_org_template` (`organization_id`, `is_template`)
- `ix_forms_integration_type` (`integration_type`)
- `ix_forms_is_template` (`is_template`)
- UNIQUE `ix_forms_public_slug` (`public_slug`)
- `ix_forms_status` (`status`)

## Grants & Fundraising

### `donations`

**Donation** · `app/models/grant.py`

> Donation model mapping to the existing donations table. Records individual donations including payment details, receipt/thank-you tracking, and dedications.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `campaign_id` | VARCHAR(36) | yes | FK, IDX |  | → `fundraising_campaigns.id` ON DELETE SET NULL |
| `donor_id` | VARCHAR(36) | yes | FK, IDX |  | → `donors.id` ON DELETE SET NULL |
| `pledge_id` | VARCHAR(36) | yes | FK, IDX |  | → `pledges.id` ON DELETE SET NULL |
| `amount` | NUMERIC(10, 2) | no |  |  |  |
| `currency` | VARCHAR(3) | no |  | `USD` |  |
| `donation_date` | DATETIME | no | IDX |  |  |
| `payment_method` | ENUM(`cash`, `check`, `credit_card`, `bank_transfer`, `paypal`, `venmo`, `other`) | no |  |  |  |
| `payment_status` | ENUM(`pending`, `completed`, `failed`, `refunded`, `cancelled`) | no |  | `completed` |  |
| `transaction_id` | VARCHAR(255) | yes |  |  |  |
| `check_number` | VARCHAR(50) | yes |  |  |  |
| `is_recurring` | BOOL | no |  | `0` |  |
| `recurring_frequency` | ENUM(`weekly`, `monthly`, `quarterly`, `annually`) | yes |  |  |  |
| `is_anonymous` | BOOL | no |  | `0` |  |
| `donor_name` | VARCHAR(255) | yes |  |  |  |
| `donor_email` | TEXT | yes |  |  |  |
| `public_name` | VARCHAR(255) | yes |  |  |  |
| `public_name_requested` | VARCHAR(255) | yes |  |  |  |
| `public_name_decision` | VARCHAR(10) | yes |  |  |  |
| `dedication_type` | ENUM(`in_honor`, `in_memory`) | yes |  |  |  |
| `dedication_name` | VARCHAR(255) | yes |  |  |  |
| `notes` | TEXT | yes |  |  |  |
| `receipt_sent` | BOOL | no |  | `0` |  |
| `thank_you_sent` | BOOL | no |  | `0` |  |
| `tax_deductible` | BOOL | no |  | `1` |  |
| `custom_fields` | JSON | yes |  |  |  |
| `recorded_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE RESTRICT |
| `created_at` | DATETIME | no |  | `now()` |  |
| `updated_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `idx_donations_campaign` (`campaign_id`)
- `idx_donations_date` (`donation_date`)
- `idx_donations_donor` (`donor_id`)
- `idx_donations_method` (`organization_id`, `payment_method`)
- `idx_donations_pledge` (`pledge_id`)
- `idx_donations_status` (`organization_id`, `payment_status`)

### `donors`

**Donor** · `app/models/grant.py`

> Donor model mapping to the existing donors table. Tracks donor contact information, donation history summaries, and communication preferences.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `user_id` | VARCHAR(36) | yes | FK, IDX |  | → `users.id` ON DELETE SET NULL |
| `first_name` | VARCHAR(100) | yes |  |  |  |
| `last_name` | VARCHAR(100) | yes |  |  |  |
| `email` | TEXT | yes |  |  |  |
| `email_hash` | VARCHAR(64) | yes |  |  |  |
| `phone` | TEXT | yes |  |  |  |
| `address_line1` | TEXT | yes |  |  |  |
| `address_line2` | TEXT | yes |  |  |  |
| `city` | TEXT | yes |  |  |  |
| `state` | TEXT | yes |  |  |  |
| `postal_code` | TEXT | yes |  |  |  |
| `country` | VARCHAR(100) | yes |  | `USA` |  |
| `donor_type` | ENUM(`individual`, `business`, `foundation`, `government`, `other`) | no |  | `individual` |  |
| `company_name` | VARCHAR(255) | yes |  |  |  |
| `total_donated` | NUMERIC(12, 2) | no |  | `0.00` |  |
| `donation_count` | INTEGER | no |  | `0` |  |
| `first_donation_date` | DATE | yes |  |  |  |
| `last_donation_date` | DATE | yes |  |  |  |
| `notes` | TEXT | yes |  |  |  |
| `tags` | JSON | yes |  |  |  |
| `communication_preferences` | JSON | yes |  |  |  |
| `is_anonymous` | BOOL | no |  | `0` |  |
| `active` | BOOL | no |  | `1` |  |
| `created_at` | DATETIME | no |  | `now()` |  |
| `updated_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `idx_donors_email_hash` (`organization_id`, `email_hash`)
- `idx_donors_name` (`organization_id`, `last_name`, `first_name`)
- `idx_donors_type` (`organization_id`, `donor_type`)
- `idx_donors_user` (`user_id`)

### `fundraising_campaigns`

**FundraisingCampaign** · `app/models/grant.py`

> Fundraising campaign model mapping to the existing fundraising_campaigns table. Represents a fundraising initiative with a goal amount, date range, and optional public donation page.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `name` | VARCHAR(255) | no |  |  |  |
| `description` | TEXT | yes |  |  |  |
| `campaign_type` | ENUM(`general`, `equipment`, `training`, `community`, `memorial`, `event`, `other`) | no |  |  |  |
| `goal_amount` | NUMERIC(12, 2) | no |  |  |  |
| `current_amount` | NUMERIC(12, 2) | no |  | `0.00` |  |
| `start_date` | DATE | no | IDX |  |  |
| `end_date` | DATE | yes |  |  |  |
| `status` | ENUM(`draft`, `active`, `paused`, `completed`, `cancelled`) | no |  | `draft` |  |
| `public_page_enabled` | BOOL | no |  | `0` |  |
| `public_page_url` | VARCHAR(255) | yes |  |  |  |
| `public_slug` | VARCHAR(100) | yes |  |  |  |
| `public_first_listed_at` | DATETIME | yes |  |  |  |
| `hero_image_url` | VARCHAR(500) | yes |  |  |  |
| `thank_you_message` | TEXT | yes |  |  |  |
| `public_show_goal` | BOOL | no |  | `0` |  |
| `public_show_raised` | BOOL | no |  | `0` |  |
| `public_show_progress` | BOOL | no |  | `0` |  |
| `public_donor_display` | VARCHAR(10) | no |  | `off` |  |
| `allow_anonymous` | BOOL | no |  | `1` |  |
| `minimum_donation` | NUMERIC(10, 2) | yes |  |  |  |
| `suggested_amounts` | JSON | yes |  |  |  |
| `custom_fields` | JSON | yes |  |  |  |
| `is_restricted` | BOOL | no |  | `0` |  |
| `restriction_purpose` | TEXT | yes |  |  |  |
| `active` | BOOL | no |  | `1` |  |
| `created_at` | DATETIME | no |  | `now()` |  |
| `updated_at` | DATETIME | no |  | `now()` |  |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE RESTRICT |

**Indexes**

- `idx_fundraising_campaigns_dates` (`start_date`, `end_date`)
- `idx_fundraising_campaigns_status` (`organization_id`, `status`)
- `idx_fundraising_campaigns_type` (`organization_id`, `campaign_type`)

**Constraints**

- UNIQUE `uq_fundraising_campaigns_org_public_slug` (`organization_id`, `public_slug`)

### `fundraising_events`

**FundraisingEvent** · `app/models/grant.py`

> Fundraising event model mapping to the existing fundraising_events table. Represents events tied to fundraising campaigns such as dinners, galas, auctions, and other fundraising activities.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `campaign_id` | VARCHAR(36) | yes | FK, IDX |  | → `fundraising_campaigns.id` ON DELETE CASCADE |
| `event_id` | VARCHAR(36) | yes | FK |  | → `events.id` ON DELETE SET NULL |
| `name` | VARCHAR(255) | no |  |  |  |
| `description` | TEXT | yes |  |  |  |
| `event_type` | ENUM(`dinner`, `gala`, `auction`, `raffle`, `golf_outing`, `walkathon`, `other`) | no |  |  |  |
| `event_date` | DATETIME | no | IDX |  |  |
| `location` | VARCHAR(300) | yes |  |  |  |
| `ticket_price` | NUMERIC(10, 2) | yes |  |  |  |
| `max_attendees` | INTEGER | yes |  |  |  |
| `current_attendees` | INTEGER | no |  | `0` |  |
| `revenue_goal` | NUMERIC(12, 2) | yes |  |  |  |
| `actual_revenue` | NUMERIC(12, 2) | no |  | `0.00` |  |
| `expenses` | NUMERIC(12, 2) | no |  | `0.00` |  |
| `status` | ENUM(`planning`, `open`, `sold_out`, `completed`, `cancelled`) | no |  | `planning` |  |
| `registration_url` | VARCHAR(500) | yes |  |  |  |
| `sponsors` | JSON | yes |  |  |  |
| `notes` | TEXT | yes |  |  |  |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE RESTRICT |
| `created_at` | DATETIME | no |  | `now()` |  |
| `updated_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `idx_fundraising_events_campaign` (`campaign_id`)
- `idx_fundraising_events_date` (`event_date`)
- `idx_fundraising_events_status` (`organization_id`, `status`)

### `grant_applications`

**GrantApplication** · `app/models/grant.py`

> Individual grant application tracked through the pipeline. Represents a specific application to a grant program, including financial details, timeline, compliance requirements, and status.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `opportunity_id` | VARCHAR(36) | yes | FK, IDX |  | → `grant_opportunities.id` ON DELETE SET NULL |
| `grant_program_name` | VARCHAR(255) | yes |  |  |  |
| `grant_agency` | VARCHAR(255) | yes |  |  |  |
| `application_status` | ENUM(`researching`, `preparing`, `internal_review`, `submitted`, `under_review`, `awarded`, `denied`, `active`, `reporting`, `closed`) | no | IDX | `researching` |  |
| `amount_requested` | NUMERIC(12, 2) | yes |  |  |  |
| `amount_awarded` | NUMERIC(12, 2) | yes |  |  |  |
| `match_amount` | NUMERIC(12, 2) | yes |  |  |  |
| `match_source` | VARCHAR(255) | yes |  |  |  |
| `application_deadline` | DATE | yes | IDX |  |  |
| `submitted_date` | DATE | yes |  |  |  |
| `award_date` | DATE | yes |  |  |  |
| `grant_start_date` | DATE | yes |  |  |  |
| `grant_end_date` | DATE | yes |  |  |  |
| `project_description` | TEXT | yes |  |  |  |
| `narrative_summary` | TEXT | yes |  |  |  |
| `budget_summary` | JSON | yes |  |  |  |
| `key_contacts` | JSON | yes |  |  |  |
| `federal_award_id` | VARCHAR(100) | yes |  |  |  |
| `nfirs_compliant` | BOOL | yes |  |  |  |
| `performance_period_months` | INTEGER | yes |  |  |  |
| `reporting_frequency` | ENUM(`monthly`, `quarterly`, `semi_annual`, `annual`) | yes |  |  |  |
| `next_report_due` | DATE | yes |  |  |  |
| `final_report_due` | DATE | yes |  |  |  |
| `compliance_tasks_generated` | BOOL | no |  | `0` |  |
| `assigned_to` | VARCHAR(36) | yes | FK, IDX |  | → `users.id` ON DELETE SET NULL |
| `priority` | ENUM(`low`, `medium`, `high`, `critical`) | no | IDX | `medium` |  |
| `linked_campaign_id` | VARCHAR(36) | yes | FK, IDX |  | → `fundraising_campaigns.id` ON DELETE SET NULL |
| `notes` | TEXT | yes |  |  |  |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE RESTRICT |
| `created_at` | DATETIME | no |  | `now()` |  |
| `updated_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_grant_applications_assigned_to` (`assigned_to`)
- `ix_grant_applications_deadline` (`application_deadline`)
- `ix_grant_applications_linked_campaign_id` (`linked_campaign_id`)
- `ix_grant_applications_opportunity_id` (`opportunity_id`)
- `ix_grant_applications_organization_id` (`organization_id`)
- `ix_grant_applications_priority` (`priority`)
- `ix_grant_applications_status` (`application_status`)

### `grant_budget_items`

**GrantBudgetItem** · `app/models/grant.py`

> Budget line item for a grant application. Tracks budgeted amounts, spending, and the split between federal share and local match for each budget category.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `application_id` | VARCHAR(36) | no | FK, IDX |  | → `grant_applications.id` ON DELETE CASCADE |
| `category` | ENUM(`equipment`, `personnel`, `training`, `contractual`, `supplies`, `travel`, `construction`, `indirect`, `other`) | no | IDX |  |  |
| `description` | VARCHAR(500) | yes |  |  |  |
| `amount_budgeted` | NUMERIC(12, 2) | no |  |  |  |
| `amount_spent` | NUMERIC(12, 2) | no |  | `0` |  |
| `amount_committed` | NUMERIC(12, 2) | no |  | `0` |  |
| `amount_remaining` | NUMERIC(12, 2) | yes |  |  |  |
| `federal_share` | NUMERIC(12, 2) | yes |  |  |  |
| `local_match` | NUMERIC(12, 2) | yes |  |  |  |
| `qb_account_name` | VARCHAR(200) | yes |  |  |  |
| `qb_offset_account_name` | VARCHAR(200) | yes |  |  |  |
| `functional_class` | ENUM(`program`, `management_general`, `fundraising`) | yes |  |  |  |
| `notes` | TEXT | yes |  |  |  |
| `sort_order` | INTEGER | no |  | `0` |  |
| `created_at` | DATETIME | no |  | `now()` |  |
| `updated_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_grant_budget_items_application_id` (`application_id`)
- `ix_grant_budget_items_category` (`category`)

### `grant_compliance_tasks`

**GrantComplianceTask** · `app/models/grant.py`

> Follow-up task, report, or compliance obligation for a grant. Tracks required reports, audits, site visits, and other compliance activities with due dates and reminders.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `application_id` | VARCHAR(36) | no | FK, IDX |  | → `grant_applications.id` ON DELETE CASCADE |
| `task_type` | ENUM(`performance_report`, `financial_report`, `progress_update`, `site_visit`, `audit`, `equipment_inventory`, `nfirs_submission`, `closeout_report`, `other`) | no |  |  |  |
| `title` | VARCHAR(255) | no |  |  |  |
| `description` | TEXT | yes |  |  |  |
| `due_date` | DATE | no | IDX |  |  |
| `completed_date` | DATE | yes |  |  |  |
| `status` | ENUM(`pending`, `in_progress`, `completed`, `overdue`, `waived`) | no | IDX | `pending` |  |
| `priority` | ENUM(`low`, `medium`, `high`, `critical`) | no |  | `medium` |  |
| `assigned_to` | VARCHAR(36) | yes | FK, IDX |  | → `users.id` ON DELETE SET NULL |
| `reminder_days_before` | INTEGER | no |  | `14` |  |
| `last_reminder_sent` | DATETIME | yes |  |  |  |
| `report_template` | TEXT | yes |  |  |  |
| `submission_url` | VARCHAR(500) | yes |  |  |  |
| `attachments` | JSON | yes |  |  |  |
| `notes` | TEXT | yes |  |  |  |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE RESTRICT |
| `created_at` | DATETIME | no |  | `now()` |  |
| `updated_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_grant_compliance_tasks_application_id` (`application_id`)
- `ix_grant_compliance_tasks_assigned_to` (`assigned_to`)
- `ix_grant_compliance_tasks_due_date` (`due_date`)
- `ix_grant_compliance_tasks_status` (`status`)

### `grant_expenditures`

**GrantExpenditure** · `app/models/grant.py`

> Individual spending record against a grant budget. Tracks actual expenditures including vendor, invoice details, and approval workflow.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `application_id` | VARCHAR(36) | no | FK, IDX |  | → `grant_applications.id` ON DELETE CASCADE |
| `budget_item_id` | VARCHAR(36) | yes | FK, IDX |  | → `grant_budget_items.id` ON DELETE SET NULL |
| `description` | VARCHAR(500) | no |  |  |  |
| `amount` | NUMERIC(12, 2) | no |  |  |  |
| `expenditure_date` | DATE | no | IDX |  |  |
| `vendor` | VARCHAR(300) | yes |  |  |  |
| `invoice_number` | VARCHAR(100) | yes |  |  |  |
| `receipt_url` | VARCHAR(500) | yes |  |  |  |
| `payment_method` | VARCHAR(100) | yes |  |  |  |
| `source` | ENUM(`manual`, `finance`) | no |  | `manual` |  |
| `finance_entity_type` | ENUM(`purchase_request`, `check_request`, `expense_line`) | yes |  |  |  |
| `finance_entity_id` | VARCHAR(36) | yes |  |  |  |
| `approved_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `approval_date` | DATE | yes |  |  |  |
| `notes` | TEXT | yes |  |  |  |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE RESTRICT |
| `created_at` | DATETIME | no |  | `now()` |  |
| `updated_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_grant_expenditures_application_id` (`application_id`)
- `ix_grant_expenditures_budget_item_id` (`budget_item_id`)
- `ix_grant_expenditures_expenditure_date` (`expenditure_date`)

**Constraints**

- UNIQUE `uq_grant_expenditures_finance_entity` (`finance_entity_type`, `finance_entity_id`)

### `grant_notes`

**GrantNote** · `app/models/grant.py`

> Activity log / note for a grant application. Records status changes, documents added, contacts made, milestones, and other activity on a grant application.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `application_id` | VARCHAR(36) | no | FK, IDX |  | → `grant_applications.id` ON DELETE CASCADE |
| `note_type` | ENUM(`general`, `status_change`, `document_added`, `contact_made`, `milestone`, `financial`, `compliance`) | no | IDX | `general` |  |
| `content` | TEXT | no |  |  |  |
| `metadata` | JSON | yes |  |  |  |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE RESTRICT |
| `created_at` | DATETIME | no | IDX | `now()` |  |

**Indexes**

- `ix_grant_notes_application_id` (`application_id`)
- `ix_grant_notes_created_at` (`created_at`)
- `ix_grant_notes_note_type` (`note_type`)

### `grant_opportunities`

**GrantOpportunity** · `app/models/grant.py`

> Library of available grant programs. Tracks grant opportunities from federal, state, and local agencies that the organization may be eligible to apply for.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `name` | VARCHAR(255) | no |  |  |  |
| `agency` | VARCHAR(255) | yes |  |  |  |
| `description` | TEXT | yes |  |  |  |
| `eligible_uses` | TEXT | yes |  |  |  |
| `typical_award_min` | NUMERIC(12, 2) | yes |  |  |  |
| `typical_award_max` | NUMERIC(12, 2) | yes |  |  |  |
| `eligibility_criteria` | TEXT | yes |  |  |  |
| `application_url` | VARCHAR(500) | yes |  |  |  |
| `program_url` | VARCHAR(500) | yes |  |  |  |
| `match_required` | BOOL | no |  | `0` |  |
| `match_percentage` | NUMERIC(5, 2) | yes |  |  |  |
| `match_description` | VARCHAR(500) | yes |  |  |  |
| `deadline_type` | ENUM(`fixed`, `recurring`, `rolling`) | yes |  |  |  |
| `deadline_date` | DATE | yes | IDX |  |  |
| `recurring_schedule` | JSON | yes |  |  |  |
| `required_documents` | JSON | yes |  |  |  |
| `tags` | JSON | yes |  |  |  |
| `category` | ENUM(`equipment`, `staffing`, `training`, `prevention`, `facilities`, `vehicles`, `wellness`, `community`, `other`) | yes | IDX |  |  |
| `federal_program_code` | VARCHAR(50) | yes | IDX |  |  |
| `is_active` | BOOL | no | IDX | `1` |  |
| `notes` | TEXT | yes |  |  |  |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE RESTRICT |
| `created_at` | DATETIME | no |  | `now()` |  |
| `updated_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_grant_opportunities_category` (`category`)
- `ix_grant_opportunities_deadline_date` (`deadline_date`)
- `ix_grant_opportunities_federal_program_code` (`federal_program_code`)
- `ix_grant_opportunities_is_active` (`is_active`)
- `ix_grant_opportunities_organization_id` (`organization_id`)

### `pledges`

**Pledge** · `app/models/grant.py`

> Pledge model mapping to the existing pledges table. Tracks donation pledges/commitments with fulfillment tracking and payment schedules.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `campaign_id` | VARCHAR(36) | yes | FK, IDX |  | → `fundraising_campaigns.id` ON DELETE SET NULL |
| `donor_id` | VARCHAR(36) | yes | FK, IDX |  | → `donors.id` ON DELETE SET NULL |
| `pledged_amount` | NUMERIC(10, 2) | no |  |  |  |
| `fulfilled_amount` | NUMERIC(10, 2) | no |  | `0.00` |  |
| `pledge_date` | DATE | no |  |  |  |
| `due_date` | DATE | yes | IDX |  |  |
| `status` | ENUM(`pending`, `partial`, `fulfilled`, `cancelled`, `overdue`) | no |  | `pending` |  |
| `payment_schedule` | JSON | yes |  |  |  |
| `reminder_enabled` | BOOL | no |  | `1` |  |
| `last_reminder_sent` | DATETIME | yes |  |  |  |
| `notes` | TEXT | yes |  |  |  |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE RESTRICT |
| `created_at` | DATETIME | no |  | `now()` |  |
| `updated_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `idx_pledges_campaign` (`campaign_id`)
- `idx_pledges_donor` (`donor_id`)
- `idx_pledges_due_date` (`due_date`)
- `idx_pledges_status` (`organization_id`, `status`)

## Historical_Import

### `historical_import_rows`

**HistoricalImportRow** · `app/models/historical_import.py`

> One data row of the file, exactly as read. Tenant-scoped only through its import (no tenant column of its own), so a lookup must constrain ``import_id`` to an import already resolved in the caller's organization (pitfall #14, the parent-resolution shape).

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `import_id` | VARCHAR(36) | no | FK, IDX |  | → `historical_imports.id` ON DELETE CASCADE |
| `line_number` | INTEGER | no |  |  |  |
| `raw` | JSON | no |  |  |  |

**Indexes**

- `ix_historical_import_rows_import_line` (`import_id`, `line_number`)

### `historical_imports`

**HistoricalImport** · `app/models/historical_import.py`

> One uploaded export and the decisions about how to read it.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `status` | VARCHAR(20) | no |  | `draft` |  |
| `source_filename` | VARCHAR(255) | no |  |  |  |
| `source_system` | VARCHAR(100) | no |  |  |  |
| `timezone` | VARCHAR(64) | no |  |  |  |
| `headers` | JSON | no |  |  |  |
| `column_mapping` | JSON | no |  |  |  |
| `hour_columns` | JSON | no |  |  |  |
| `call_columns` | JSON | no |  |  |  |
| `row_count` | INTEGER | no |  | `0` |  |
| `summary` | JSON | yes |  |  |  |
| `admin_settings` | JSON | yes |  |  |  |
| `member_mappings` | JSON | yes |  |  |  |
| `training_settings` | JSON | yes |  |  |  |
| `meeting_settings` | JSON | yes |  |  |  |
| `staffing_settings` | JSON | yes |  |  |  |
| `results` | JSON | yes |  |  |  |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `routed_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `routed_at` | DATETIME | yes |  |  |  |
| `created_at` | DATETIME | no |  | `now()` |  |
| `updated_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_historical_imports_org_status` (`organization_id`, `status`)

**Constraints**

- CHECK `ck_historical_imports_ck_historical_imports_status`: `status IN ('draft', 'routed')`

### `historical_staffing_files`

**HistoricalStaffingFile** · `app/models/historical_import.py`

> A staffing export attached to a historical import, while it is mapped. Staffing is the roster: who was scheduled into which seat. It credits no hours (the hours file did that), so it is kept beside the import rather than routed with its rows. It shares the import's source system, time zone and member decisions. One file of each kind per import; uploading another replaces it.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `historical_import_id` | VARCHAR(36) | no | FK |  | → `historical_imports.id` ON DELETE CASCADE |
| `kind` | VARCHAR(20) | no |  |  |  |
| `source_filename` | VARCHAR(255) | no |  |  |  |
| `headers` | JSON | no |  |  |  |
| `column_mapping` | JSON | no |  |  |  |
| `row_count` | INTEGER | no |  | `0` |  |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `created_at` | DATETIME | no |  | `now()` |  |
| `updated_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_historical_staffing_files_org` (`organization_id`)

**Constraints**

- CHECK `ck_historical_staffing_files_ck_historical_staffing_files_kind`: `kind IN ('seats', 'events')`
- UNIQUE `uq_historical_staffing_files_kind` (`historical_import_id`, `kind`)

### `historical_staffing_rows`

**HistoricalStaffingRow** · `app/models/historical_import.py`

> One data row of a staffing file, exactly as read. Tenant-scoped only through its file, which is resolved through an import already in the caller's organization (pitfall #14, parent resolution).

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `file_id` | VARCHAR(36) | no | FK, IDX |  | → `historical_staffing_files.id` ON DELETE CASCADE |
| `line_number` | INTEGER | no |  |  |  |
| `raw` | JSON | no |  |  |  |

**Indexes**

- `ix_historical_staffing_rows_file_line` (`file_id`, `line_number`)

### `imported_signup_reviews`

**ImportedSignupReview** · `app/models/historical_import.py`

> An imported sign-up that no recorded shift time backs. Written with the staffing roster, one row per roster seat, so officers who cannot open the import can settle what it could not (owner decisions, 2026-12-28): a sign-up alone is not attendance, and credits no hours until an officer says what happened. Rows outlive the import they came from.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `historical_import_id` | VARCHAR(36) | yes | FK |  | → `historical_imports.id` ON DELETE SET NULL |
| `source_system` | VARCHAR(100) | no |  |  |  |
| `seat_key` | VARCHAR(100) | no |  |  |  |
| `kind` | VARCHAR(20) | no |  |  |  |
| `status` | VARCHAR(20) | no |  | `open` |  |
| `user_id` | VARCHAR(36) | no | FK |  | → `users.id` ON DELETE CASCADE |
| `shift_assignment_id` | VARCHAR(36) | yes | FK |  | → `shift_assignments.id` ON DELETE CASCADE |
| `event_id` | VARCHAR(36) | yes | FK |  | → `events.id` ON DELETE CASCADE |
| `event_rsvp_id` | VARCHAR(36) | yes | FK |  | → `event_rsvps.id` ON DELETE CASCADE |
| `activity` | VARCHAR(200) | no |  |  |  |
| `title` | VARCHAR(200) | no |  |  |  |
| `starts_at` | DATETIME | no |  |  |  |
| `ends_at` | DATETIME | no |  |  |  |
| `has_times` | BOOL | no |  | `1` |  |
| `matched_kind` | VARCHAR(40) | yes |  |  |  |
| `matched_record_id` | VARCHAR(36) | yes |  |  |  |
| `covered_by_user_id` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `created_seat_id` | VARCHAR(36) | yes |  |  |  |
| `created_time_id` | VARCHAR(36) | yes |  |  |  |
| `recorded_start_at` | DATETIME | yes |  |  |  |
| `recorded_end_at` | DATETIME | yes |  |  |  |
| `previous_status` | VARCHAR(20) | yes |  |  |  |
| `note` | TEXT | yes |  |  |  |
| `resolved_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `resolved_at` | DATETIME | yes |  |  |  |
| `created_at` | DATETIME | no |  | `now()` |  |
| `updated_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_imported_signup_reviews_list` (`organization_id`, `kind`, `status`, `starts_at`)

**Constraints**

- CHECK `ck_imported_signup_reviews_ck_imported_signup_reviews_kind`: `kind IN ('shift', 'event')`
- CHECK `ck_imported_signup_reviews_ck_imported_signup_reviews_status`: `status IN ('open', 'matched', 'recorded', 'absent', 'covered', 'dismissed')`
- UNIQUE `uq_imported_signup_reviews_seat` (`organization_id`, `source_system`, `seat_key`)

### `imported_source_records`

**ImportedSourceRecord** · `app/models/historical_import.py`

> A source row that an import has turned into a record. The unique key is what makes a re-run a no-op: the row is looked up before it is written, and two commits racing past that lookup collide here rather than both writing. Several source rows may name one record — a member's back-to-back entries joined into one attendance — so ``record_id`` is not unique.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK |  | → `organizations.id` ON DELETE CASCADE |
| `source_system` | VARCHAR(100) | no |  |  |  |
| `source_id` | VARCHAR(100) | no |  |  |  |
| `record_kind` | VARCHAR(40) | no | IDX |  |  |
| `record_id` | VARCHAR(36) | no |  |  |  |
| `historical_import_id` | VARCHAR(36) | yes | FK |  | → `historical_imports.id` ON DELETE SET NULL |
| `created_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_imported_source_records_record` (`record_kind`, `record_id`)

**Constraints**

- UNIQUE `uq_imported_source_records_org_system_id` (`organization_id`, `source_system`, `source_id`)

## History

### `historical_member_period_titles`

**HistoricalMemberPeriodTitle** · `app/models/history.py`

> A title held during one service period. The held-from and held-to dates are optional (phase 5): a period of service often spans several titles, so the period's own start says nothing about when this one began. The timeline places a title only by its own held-from date, never by guessing from the period.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `period_id` | VARCHAR(36) | no | FK, IDX |  | → `historical_member_service_periods.id` ON DELETE CASCADE |
| `title_id` | VARCHAR(36) | no | FK, IDX |  | → `history_titles.id` ON DELETE RESTRICT |
| `held_from_date` | DATE | yes |  |  |  |
| `held_from_precision` | ENUM(`day`, `month`, `year`) | no |  | `year` |  |
| `held_from_circa` | BOOL | no |  | `0` |  |
| `held_to_date` | DATE | yes |  |  |  |
| `held_to_precision` | ENUM(`day`, `month`, `year`) | no |  | `year` |  |
| `held_to_circa` | BOOL | no |  | `0` |  |
| `position_term_id` | VARCHAR(36) | yes | FK |  | → `member_position_terms.id` ON DELETE SET NULL |
| `rank_term_id` | VARCHAR(36) | yes | FK |  | → `member_rank_terms.id` ON DELETE SET NULL |

**Indexes**

- `ix_hist_period_titles_period` (`period_id`)
- `ix_hist_period_titles_title` (`title_id`)

### `historical_member_relations`

**HistoricalMemberRelation** · `app/models/history.py`

> A family link between two people, stored once and read from both ends.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `member_id` | VARCHAR(36) | no | FK |  | → `historical_members.id` ON DELETE CASCADE |
| `related_member_id` | VARCHAR(36) | no | FK, IDX |  | → `historical_members.id` ON DELETE CASCADE |
| `relation_type` | ENUM(`parent_of`, `grandparent_of`, `sibling`, `spouse`, `other`) | no |  |  |  |
| `label` | VARCHAR(100) | yes |  |  |  |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `created_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_hist_relations_org_member` (`organization_id`, `member_id`)
- `ix_hist_relations_related` (`related_member_id`)

**Constraints**

- UNIQUE `uq_historical_member_relation` (`member_id`, `related_member_id`, `relation_type`)

### `historical_member_service_periods`

**HistoricalMemberServicePeriod** · `app/models/history.py`

> One stretch of service. A person who left and rejoined has several. No ``organization_id``: reached only through its member, which is.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `member_id` | VARCHAR(36) | no | FK, IDX |  | → `historical_members.id` ON DELETE CASCADE |
| `start_date` | DATE | yes |  |  |  |
| `start_precision` | ENUM(`day`, `month`, `year`) | no |  | `'year'` |  |
| `start_circa` | BOOL | no |  | `0` |  |
| `end_date` | DATE | yes |  |  |  |
| `end_precision` | ENUM(`day`, `month`, `year`) | no |  | `'year'` |  |
| `end_circa` | BOOL | no |  | `0` |  |
| `is_ongoing` | BOOL | no |  | `0` |  |
| `notes` | TEXT | yes |  |  |  |
| `sort_order` | INTEGER | no |  | `0` |  |
| `created_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_hist_service_periods_member` (`member_id`)

### `historical_members`

**HistoricalMember** · `app/models/history.py`

> A person who served the department, as the archive records them. The record keeps its own copy of the person's identity even when it is linked to an account: anonymizing that account later leaves the history record as it is (owner decision, recorded in docs/KNOWN_LIMITATIONS.md). Restricted fields — birth date, addresses, verification sources, research notes — are never sent to members or the public. Encrypted at rest because they are personal data about people who may still be living.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `user_id` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `first_name` | VARCHAR(100) | yes |  |  |  |
| `middle_name` | VARCHAR(100) | yes |  |  |  |
| `last_name` | VARCHAR(100) | no |  |  |  |
| `suffix` | VARCHAR(20) | yes |  |  |  |
| `nickname` | VARCHAR(100) | yes |  |  |  |
| `badge_number` | VARCHAR(50) | yes |  |  |  |
| `birth_date` | TEXT | yes |  |  |  |
| `birth_date_precision` | ENUM(`day`, `month`, `year`) | no |  | `'day'` |  |
| `birth_date_circa` | BOOL | no |  | `0` |  |
| `biography` | TEXT | yes |  |  |  |
| `addresses` | TEXT | yes |  |  |  |
| `verification_sources` | TEXT | yes |  |  |  |
| `research_notes` | TEXT | yes |  |  |  |
| `is_memorial` | BOOL | no |  | `0` |  |
| `is_line_of_duty_death` | BOOL | no |  | `0` |  |
| `death_date` | DATE | yes |  |  |  |
| `death_date_precision` | ENUM(`day`, `month`, `year`) | no |  | `'day'` |  |
| `death_date_circa` | BOOL | no |  | `0` |  |
| `death_date_visibility` | ENUM(`historian`, `members`, `public`) | no |  | `'historian'` |  |
| `death_circumstances` | TEXT | yes |  |  |  |
| `death_circumstances_visibility` | ENUM(`historian`, `members`, `public`) | no |  | `'historian'` |  |
| `burial_location` | TEXT | yes |  |  |  |
| `burial_location_visibility` | ENUM(`historian`, `members`, `public`) | no |  | `'historian'` |  |
| `publication_level` | ENUM(`draft`, `members`, `public`) | no |  | `'draft'` |  |
| `published_at` | DATETIME | yes |  |  |  |
| `published_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `public_snapshot` | JSON | yes |  |  |  |
| `public_revision_number` | INTEGER | yes |  |  |  |
| `substantial_revision_number` | INTEGER | no |  | `1` |  |
| `revision_number` | INTEGER | no |  | `1` |  |
| `import_id` | VARCHAR(36) | yes | FK, IDX |  | → `history_imports.id` ON DELETE SET NULL |
| `import_revision_number` | INTEGER | yes |  |  |  |
| `departure_revision_number` | INTEGER | yes |  |  |  |
| `departure_closed_on` | DATE | yes |  |  |  |
| `departure_closed_offices` | JSON | yes |  |  |  |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `updated_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `created_at` | DATETIME | no |  | `now()` |  |
| `updated_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_historical_members_import` (`import_id`)
- `ix_historical_members_org_last` (`organization_id`, `last_name`)
- `ix_historical_members_org_level` (`organization_id`, `publication_level`)
- `ix_historical_members_org_lodd` (`organization_id`, `is_line_of_duty_death`)

### `history_album_documents`

**HistoryAlbumDocument** · `app/models/history.py`

> One document's place in one album. ``position`` shares one sequence with ``history_album_items`` so an album interleaves photos and documents.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `album_id` | VARCHAR(36) | no | PK, FK |  | → `history_albums.id` ON DELETE CASCADE |
| `document_id` | VARCHAR(36) | no | PK, FK, IDX |  | → `history_documents.document_id` ON DELETE CASCADE |
| `position` | INTEGER | no |  | `0` |  |
| `created_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_history_album_documents_document` (`document_id`)

### `history_album_items`

**HistoryAlbumItem** · `app/models/history.py`

> One media item's place in one album.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `album_id` | VARCHAR(36) | no | PK, FK |  | → `history_albums.id` ON DELETE CASCADE |
| `media_id` | VARCHAR(36) | no | PK, FK, IDX |  | → `history_media.id` ON DELETE CASCADE |
| `position` | INTEGER | no |  | `0` |  |
| `created_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_history_album_items_media` (`media_id`)

### `history_albums`

**HistoryAlbum** · `app/models/history.py`

> A named group of media items, in an order the Historian sets.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `name` | VARCHAR(200) | no |  |  |  |
| `description` | TEXT | yes |  |  |  |
| `cover_media_id` | VARCHAR(36) | yes | FK |  | → `history_media.id` ON DELETE SET NULL |
| `level` | ENUM(`draft`, `members`) | no |  | `'draft'` |  |
| `sort_order` | INTEGER | no |  | `0` |  |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `created_at` | DATETIME | no |  | `now()` |  |
| `updated_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_history_albums_org_level` (`organization_id`, `level`)

### `history_apparatus`

**HistoryApparatus** · `app/models/history.py`

> A truck, wagon or engine in the department's history. History's own record (owner decision 1, phase 5), so the archive works with the Apparatus module off and keeps a truck after the fleet deletes it. A record made from a fleet truck copies its descriptive details once and keeps ``fleet_apparatus_id`` only to say so and to stop a second record being made from the same truck; nothing syncs afterwards. No price, VIN, plate, financing or maintenance figure is ever copied. Published like a person or photo, under ``record_type = "apparatus"``.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `name` | VARCHAR(200) | no |  |  |  |
| `apparatus_type_id` | VARCHAR(36) | yes | FK |  | → `history_apparatus_types.id` ON DELETE SET NULL |
| `year` | INTEGER | yes |  |  |  |
| `make` | VARCHAR(100) | yes |  |  |  |
| `model` | VARCHAR(100) | yes |  |  |  |
| `body_builder` | VARCHAR(100) | yes |  |  |  |
| `pump_gpm` | INTEGER | yes |  |  |  |
| `tank_gallons` | INTEGER | yes |  |  |  |
| `ladder_feet` | INTEGER | yes |  |  |  |
| `in_service_date` | DATE | yes |  |  |  |
| `in_service_precision` | ENUM(`day`, `month`, `year`) | no |  | `'year'` |  |
| `in_service_circa` | BOOL | no |  | `0` |  |
| `out_of_service_date` | DATE | yes |  |  |  |
| `out_of_service_precision` | ENUM(`day`, `month`, `year`) | no |  | `'year'` |  |
| `out_of_service_circa` | BOOL | no |  | `0` |  |
| `disposition` | ENUM(`in_service`, `sold`, `traded`, `scrapped`, `preserved`, `museum`, `unknown`) | no |  | `unknown` |  |
| `current_location` | VARCHAR(255) | yes |  |  |  |
| `description` | TEXT | yes |  |  |  |
| `research_notes` | TEXT | yes |  |  |  |
| `source_id` | VARCHAR(36) | yes | FK, IDX |  | → `history_sources.id` ON DELETE SET NULL |
| `accession_number` | VARCHAR(100) | yes |  |  |  |
| `fleet_apparatus_id` | VARCHAR(36) | yes | FK |  | → `apparatus.id` ON DELETE SET NULL |
| `publication_level` | ENUM(`draft`, `members`, `public`) | no |  | `'draft'` |  |
| `published_at` | DATETIME | yes |  |  |  |
| `published_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `public_snapshot` | JSON | yes |  |  |  |
| `public_revision_number` | INTEGER | yes |  |  |  |
| `substantial_revision_number` | INTEGER | no |  | `1` |  |
| `revision_number` | INTEGER | no |  | `1` |  |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `updated_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `created_at` | DATETIME | no |  | `now()` |  |
| `updated_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_history_apparatus_org_in_service` (`organization_id`, `in_service_date`)
- `ix_history_apparatus_org_level` (`organization_id`, `publication_level`)
- `ix_history_apparatus_org_type` (`organization_id`, `apparatus_type_id`)
- `ix_history_apparatus_source` (`source_id`)

**Constraints**

- UNIQUE `uq_history_apparatus_fleet` (`organization_id`, `fleet_apparatus_id`)

### `history_apparatus_designations`

**HistoryApparatusDesignation** · `app/models/history.py`

> One period under one unit number: Engine 1 from 1924, Engine 3 from 1951, Reserve Engine from 1968. A station is optional. No ``organization_id``: reached only through its apparatus, which is.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `apparatus_id` | VARCHAR(36) | no | FK, IDX |  | → `history_apparatus.id` ON DELETE CASCADE |
| `designation` | VARCHAR(100) | no |  |  |  |
| `station_id` | VARCHAR(36) | yes | FK, IDX |  | → `history_stations.id` ON DELETE SET NULL |
| `start_date` | DATE | yes |  |  |  |
| `start_precision` | ENUM(`day`, `month`, `year`) | no |  | `'year'` |  |
| `start_circa` | BOOL | no |  | `0` |  |
| `end_date` | DATE | yes |  |  |  |
| `end_precision` | ENUM(`day`, `month`, `year`) | no |  | `'year'` |  |
| `end_circa` | BOOL | no |  | `0` |  |
| `sort_order` | INTEGER | no |  | `0` |  |
| `created_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_history_designations_apparatus` (`apparatus_id`)
- `ix_history_designations_station` (`station_id`)

### `history_apparatus_types`

**HistoryApparatusType** · `app/models/history.py`

> One entry in a department's managed list of apparatus types (engine, ladder, tanker, ...). Managed like sources: retired or merged, never deleted.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK |  | → `organizations.id` ON DELETE CASCADE |
| `name` | VARCHAR(150) | no |  |  |  |
| `name_key` | VARCHAR(150) | no |  |  |  |
| `sort_order` | INTEGER | no |  | `0` |  |
| `is_retired` | BOOL | no |  | `0` |  |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `created_at` | DATETIME | no |  | `now()` |  |
| `updated_at` | DATETIME | no |  | `now()` |  |

**Constraints**

- UNIQUE `uq_history_apparatus_type_key` (`organization_id`, `name_key`)

### `history_article_apparatus`

**HistoryArticleApparatus** · `app/models/history.py`

> An apparatus an article is about or mentions.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `article_id` | VARCHAR(36) | no | PK, FK |  | → `history_articles.id` ON DELETE CASCADE |
| `apparatus_id` | VARCHAR(36) | no | PK, FK, IDX |  | → `history_apparatus.id` ON DELETE CASCADE |
| `position` | INTEGER | no |  | `0` |  |
| `created_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_history_article_apparatus_apparatus` (`apparatus_id`)

### `history_article_blocks`

**HistoryArticleBlock** · `app/models/history.py`

> One block of an article, in order: sanitized text (the minutes' HTML subset) or an archive photo with its caption. ``media_id`` is SET NULL so deleting a photo from the archive leaves the block in place with no photo, which every reader's view skips, rather than silently renumbering the article.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `article_id` | VARCHAR(36) | no | FK |  | → `history_articles.id` ON DELETE CASCADE |
| `position` | INTEGER | no |  |  |  |
| `kind` | ENUM(`text`, `photo`) | no |  |  |  |
| `html` | MEDIUMTEXT | yes |  |  |  |
| `media_id` | VARCHAR(36) | yes | FK, IDX |  | → `history_media.id` ON DELETE SET NULL |
| `caption` | VARCHAR(500) | yes |  |  |  |
| `size` | ENUM(`full`, `half`) | no |  | `'full'` |  |

**Indexes**

- `ix_history_article_blocks_media` (`media_id`)

**Constraints**

- UNIQUE `uq_history_article_blocks_position` (`article_id`, `position`)

### `history_article_documents`

**HistoryArticleDocument** · `app/models/history.py`

> A document an article draws on.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `article_id` | VARCHAR(36) | no | PK, FK |  | → `history_articles.id` ON DELETE CASCADE |
| `document_id` | VARCHAR(36) | no | PK, FK, IDX |  | → `history_documents.document_id` ON DELETE CASCADE |
| `position` | INTEGER | no |  | `0` |  |
| `created_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_history_article_documents_document` (`document_id`)

### `history_article_events`

**HistoryArticleEvent** · `app/models/history.py`

> An event an article tells of.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `article_id` | VARCHAR(36) | no | PK, FK |  | → `history_articles.id` ON DELETE CASCADE |
| `event_id` | VARCHAR(36) | no | PK, FK, IDX |  | → `history_events.id` ON DELETE CASCADE |
| `position` | INTEGER | no |  | `0` |  |
| `created_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_history_article_events_event` (`event_id`)

### `history_article_members`

**HistoryArticleMember** · `app/models/history.py`

> A past member an article is about or mentions.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `article_id` | VARCHAR(36) | no | PK, FK |  | → `history_articles.id` ON DELETE CASCADE |
| `member_id` | VARCHAR(36) | no | PK, FK, IDX |  | → `historical_members.id` ON DELETE CASCADE |
| `position` | INTEGER | no |  | `0` |  |
| `created_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_history_article_members_member` (`member_id`)

### `history_article_stations`

**HistoryArticleStation** · `app/models/history.py`

> A station an article is about or mentions (phase 8).

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `article_id` | VARCHAR(36) | no | PK, FK |  | → `history_articles.id` ON DELETE CASCADE |
| `station_id` | VARCHAR(36) | no | PK, FK, IDX |  | → `history_stations.id` ON DELETE CASCADE |
| `position` | INTEGER | no |  | `0` |  |
| `created_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_history_article_stations_station` (`station_id`)

### `history_articles`

**HistoryArticle** · `app/models/history.py`

> A written piece: a station's history, a past chief's profile, the story of a fire. Its body is an ordered list of blocks (text or an archive photo), so a photo is referenced by id and every reader's view and every export can check whether that reader may see it; the HTML allowlist never carries an image. Published like an event, under ``record_type = "article"``. ``byline`` is free text because a piece may be by a retired member with no account. ``citations`` holds the Historian's own references, in order; the archive items the article links to are listed beside them, not stored here. ``search_text`` is the plain text of the title, summary and text blocks, settled on every save so a search never parses HTML per row.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `title` | VARCHAR(200) | no |  |  |  |
| `subtitle` | VARCHAR(300) | yes |  |  |  |
| `byline` | VARCHAR(200) | yes |  |  |  |
| `summary` | TEXT | yes |  |  |  |
| `cover_media_id` | VARCHAR(36) | yes | FK, IDX |  | → `history_media.id` ON DELETE SET NULL |
| `citations` | JSON | yes |  |  |  |
| `search_text` | MEDIUMTEXT | yes |  |  |  |
| `research_notes` | TEXT | yes |  |  |  |
| `publication_level` | ENUM(`draft`, `members`, `public`) | no |  | `'draft'` |  |
| `published_at` | DATETIME | yes |  |  |  |
| `published_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `public_snapshot` | JSON | yes |  |  |  |
| `public_revision_number` | INTEGER | yes |  |  |  |
| `substantial_revision_number` | INTEGER | no |  | `1` |  |
| `revision_number` | INTEGER | no |  | `1` |  |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `updated_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `created_at` | DATETIME | no |  | `now()` |  |
| `updated_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_history_articles_cover` (`cover_media_id`)
- `ix_history_articles_org_level` (`organization_id`, `publication_level`)
- `ix_history_articles_org_updated` (`organization_id`, `updated_at`)

### `history_clearance_decisions`

**HistoryClearanceDecision** · `app/models/history.py`

> One step's decision on one request. No ``organization_id``: reached only through its request, which is.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `request_id` | VARCHAR(36) | no | FK, IDX |  | → `history_clearance_requests.id` ON DELETE CASCADE |
| `step_index` | INTEGER | no |  |  |  |
| `step_name` | VARCHAR(150) | no |  |  |  |
| `decision` | ENUM(`cleared`, `returned`) | no |  |  |  |
| `decided_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `decided_by_author` | BOOL | no |  | `0` |  |
| `note` | TEXT | yes |  |  |  |
| `decided_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_history_clearance_decisions_req` (`request_id`)

### `history_clearance_requests`

**HistoryClearanceRequest** · `app/models/history.py`

> One submission of one revision through the clearance list. ``steps`` is the list as it stood at submission. A request finishes the review it started even if the department edits its list meanwhile.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `record_type` | VARCHAR(30) | no |  |  |  |
| `record_id` | VARCHAR(36) | no |  |  |  |
| `revision_number` | INTEGER | no |  |  |  |
| `purpose` | ENUM(`public`, `review`) | no |  |  |  |
| `status` | ENUM(`pending`, `cleared`, `returned`, `withdrawn`) | no |  | `'pending'` |  |
| `steps` | JSON | no |  |  |  |
| `current_step_index` | INTEGER | no |  | `0` |  |
| `submitted_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `submitted_at` | DATETIME | no |  | `now()` |  |
| `closed_at` | DATETIME | yes |  |  |  |

**Indexes**

- `ix_history_clearance_requests_record` (`organization_id`, `record_type`, `record_id`)
- `ix_history_clearance_requests_status` (`organization_id`, `status`)

### `history_clearance_steps`

**HistoryClearanceStep** · `app/models/history.py`

> One step in a department's clearance list, in order. Any one member holding the step's position clears it. If the position is deleted the step keeps its place with no position, which blocks it with a message rather than letting records skip a review the department set up.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `step_order` | INTEGER | no |  |  |  |
| `name` | VARCHAR(150) | no |  |  |  |
| `position_id` | VARCHAR(36) | yes | FK |  | → `positions.id` ON DELETE SET NULL |
| `created_at` | DATETIME | no |  | `now()` |  |
| `updated_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_history_clearance_steps_org` (`organization_id`, `step_order`)

### `history_document_apparatus_tags`

**HistoryDocumentApparatusTag** · `app/models/history.py`

> An apparatus a document concerns.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `document_id` | VARCHAR(36) | no | PK, FK |  | → `history_documents.document_id` ON DELETE CASCADE |
| `apparatus_id` | VARCHAR(36) | no | PK, FK, IDX |  | → `history_apparatus.id` ON DELETE CASCADE |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `created_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_history_document_apparatus_apparatus` (`apparatus_id`)

### `history_document_files`

**HistoryDocumentFile** · `app/models/history.py`

> A derived file of a document: the stripped copy readers open, or its preview. The original is the ``documents`` row's own file. One row per file, so the storage tools can rewrite each path. No ``organization_id``: reached only through its document, which has one.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `document_id` | VARCHAR(36) | no | FK |  | → `history_documents.document_id` ON DELETE CASCADE |
| `role` | ENUM(`original`, `display`, `thumbnail`) | no |  |  |  |
| `file_path` | VARCHAR(500) | no |  |  |  |
| `mime_type` | VARCHAR(100) | no |  |  |  |
| `size_bytes` | INTEGER | no |  |  |  |
| `sha256` | VARCHAR(64) | no |  |  |  |
| `created_at` | DATETIME | no |  | `now()` |  |

**Constraints**

- UNIQUE `uq_history_document_file_role` (`document_id`, `role`)

### `history_document_station_tags`

**HistoryDocumentStationTag** · `app/models/history.py`

> A station a document concerns (phase 8).

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `document_id` | VARCHAR(36) | no | PK, FK |  | → `history_documents.document_id` ON DELETE CASCADE |
| `station_id` | VARCHAR(36) | no | PK, FK, IDX |  | → `history_stations.id` ON DELETE CASCADE |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `created_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_history_document_station_station` (`station_id`)

### `history_document_tags`

**HistoryDocumentTag** · `app/models/history.py`

> A person a document is about, by, to or names.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `document_id` | VARCHAR(36) | no | PK, FK |  | → `history_documents.document_id` ON DELETE CASCADE |
| `member_id` | VARCHAR(36) | no | PK, FK, IDX |  | → `historical_members.id` ON DELETE CASCADE |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `created_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_history_document_tags_member` (`member_id`)

### `history_document_types`

**HistoryDocumentType** · `app/models/history.py`

> One entry in a department's managed list of document types (letter, minutes, newspaper clipping, ...). Managed like sources: retired or merged, never deleted.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK |  | → `organizations.id` ON DELETE CASCADE |
| `name` | VARCHAR(150) | no |  |  |  |
| `name_key` | VARCHAR(150) | no |  |  |  |
| `sort_order` | INTEGER | no |  | `0` |  |
| `is_retired` | BOOL | no |  | `0` |  |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `created_at` | DATETIME | no |  | `now()` |  |
| `updated_at` | DATETIME | no |  | `now()` |  |

**Constraints**

- UNIQUE `uq_history_document_type_key` (`organization_id`, `name_key`)

### `history_documents`

**HistoryDocument** · `app/models/history.py`

> The archive's catalogue of one document, one-to-one with its row in the Documents module (phase 1 decision: the file lives in the protected History folder, the catalogue beside it). The ``documents`` row holds the original, which only ``history.manage`` downloads; everyone else reads the stripped copy in ``history_document_files``. Published like a photo, under ``record_type = "document"``, with ``document_id`` as the record id.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `document_id` | VARCHAR(36) | no | PK, FK |  | → `documents.id` ON DELETE CASCADE |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `kind` | ENUM(`pdf`, `image`) | no |  |  |  |
| `title` | VARCHAR(200) | no |  |  |  |
| `description` | TEXT | yes |  |  |  |
| `taken_date` | DATE | yes |  |  |  |
| `taken_date_precision` | ENUM(`day`, `month`, `year`) | no |  | `'year'` |  |
| `taken_date_circa` | BOOL | no |  | `0` |  |
| `place` | VARCHAR(255) | yes |  |  |  |
| `document_type_id` | VARCHAR(36) | yes | FK |  | → `history_document_types.id` ON DELETE SET NULL |
| `author` | VARCHAR(255) | yes |  |  |  |
| `recipient` | VARCHAR(255) | yes |  |  |  |
| `source_id` | VARCHAR(36) | yes | FK, IDX |  | → `history_sources.id` ON DELETE SET NULL |
| `rights_note` | TEXT | yes |  |  |  |
| `accession_number` | VARCHAR(100) | yes |  |  |  |
| `original_location` | VARCHAR(255) | yes |  |  |  |
| `research_notes` | TEXT | yes |  |  |  |
| `transcription` | MEDIUMTEXT | yes |  |  |  |
| `extracted_text` | MEDIUMTEXT | yes |  |  |  |
| `text_truncated` | BOOL | no |  | `0` |  |
| `page_count` | INTEGER | yes |  |  |  |
| `width` | INTEGER | yes |  |  |  |
| `height` | INTEGER | yes |  |  |  |
| `original_filename` | VARCHAR(255) | no |  |  |  |
| `batch_id` | VARCHAR(36) | yes |  |  |  |
| `publication_level` | ENUM(`draft`, `members`, `public`) | no |  | `'draft'` |  |
| `published_at` | DATETIME | yes |  |  |  |
| `published_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `public_snapshot` | JSON | yes |  |  |  |
| `public_revision_number` | INTEGER | yes |  |  |  |
| `substantial_revision_number` | INTEGER | no |  | `1` |  |
| `revision_number` | INTEGER | no |  | `1` |  |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `updated_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `created_at` | DATETIME | no |  | `now()` |  |
| `updated_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_history_documents_org_date` (`organization_id`, `taken_date`)
- `ix_history_documents_org_level` (`organization_id`, `publication_level`)
- `ix_history_documents_org_type` (`organization_id`, `document_type_id`)
- `ix_history_documents_source` (`source_id`)

### `history_event_apparatus`

**HistoryEventApparatus** · `app/models/history.py`

> An apparatus that took part in an event.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `event_id` | VARCHAR(36) | no | PK, FK |  | → `history_events.id` ON DELETE CASCADE |
| `apparatus_id` | VARCHAR(36) | no | PK, FK, IDX |  | → `history_apparatus.id` ON DELETE CASCADE |
| `created_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_history_event_apparatus_apparatus` (`apparatus_id`)

### `history_event_documents`

**HistoryEventDocument** · `app/models/history.py`

> A document about an event, in the event's order.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `event_id` | VARCHAR(36) | no | PK, FK |  | → `history_events.id` ON DELETE CASCADE |
| `document_id` | VARCHAR(36) | no | PK, FK, IDX |  | → `history_documents.document_id` ON DELETE CASCADE |
| `position` | INTEGER | no |  | `0` |  |
| `created_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_history_event_documents_document` (`document_id`)

### `history_event_media`

**HistoryEventMedia** · `app/models/history.py`

> A photo, recording or film of an event, in the event's order.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `event_id` | VARCHAR(36) | no | PK, FK |  | → `history_events.id` ON DELETE CASCADE |
| `media_id` | VARCHAR(36) | no | PK, FK, IDX |  | → `history_media.id` ON DELETE CASCADE |
| `position` | INTEGER | no |  | `0` |  |
| `created_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_history_event_media_media` (`media_id`)

### `history_event_members`

**HistoryEventMember** · `app/models/history.py`

> A past member's part in an event, with an optional role in their own words ("commanded", "injured").

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `event_id` | VARCHAR(36) | no | PK, FK |  | → `history_events.id` ON DELETE CASCADE |
| `member_id` | VARCHAR(36) | no | PK, FK, IDX |  | → `historical_members.id` ON DELETE CASCADE |
| `role` | VARCHAR(100) | yes |  |  |  |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `created_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_history_event_members_member` (`member_id`)

### `history_event_types`

**HistoryEventType** · `app/models/history.py`

> One entry in a department's managed list of event types (fire or incident, station, ceremony, ...). Managed like sources.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK |  | → `organizations.id` ON DELETE CASCADE |
| `name` | VARCHAR(150) | no |  |  |  |
| `name_key` | VARCHAR(150) | no |  |  |  |
| `sort_order` | INTEGER | no |  | `0` |  |
| `is_retired` | BOOL | no |  | `0` |  |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `created_at` | DATETIME | no |  | `now()` |  |
| `updated_at` | DATETIME | no |  | `now()` |  |

**Constraints**

- UNIQUE `uq_history_event_type_key` (`organization_id`, `name_key`)

### `history_events`

**HistoryEvent** · `app/models/history.py`

> Something that happened: a fire, a station opening, a parade, a line-of-duty death. Dated by a start date (required, so it can be placed on the timeline) and an optional end date for an event that ran over days or years, both partial and "circa". No civilian fields (owner decision 7): a civilian's name goes in the description, checked by the clearance list before anything is public, or in the encrypted research notes. Published like a person or photo, under ``record_type = "event"``.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `title` | VARCHAR(200) | no |  |  |  |
| `description` | TEXT | yes |  |  |  |
| `start_date` | DATE | no |  |  |  |
| `start_precision` | ENUM(`day`, `month`, `year`) | no |  | `'year'` |  |
| `start_circa` | BOOL | no |  | `0` |  |
| `end_date` | DATE | yes |  |  |  |
| `end_precision` | ENUM(`day`, `month`, `year`) | no |  | `'year'` |  |
| `end_circa` | BOOL | no |  | `0` |  |
| `place` | VARCHAR(255) | yes |  |  |  |
| `station_id` | VARCHAR(36) | yes | FK, IDX |  | → `history_stations.id` ON DELETE SET NULL |
| `event_type_id` | VARCHAR(36) | yes | FK |  | → `history_event_types.id` ON DELETE SET NULL |
| `research_notes` | TEXT | yes |  |  |  |
| `source_id` | VARCHAR(36) | yes | FK, IDX |  | → `history_sources.id` ON DELETE SET NULL |
| `publication_level` | ENUM(`draft`, `members`, `public`) | no |  | `'draft'` |  |
| `published_at` | DATETIME | yes |  |  |  |
| `published_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `public_snapshot` | JSON | yes |  |  |  |
| `public_revision_number` | INTEGER | yes |  |  |  |
| `substantial_revision_number` | INTEGER | no |  | `1` |  |
| `revision_number` | INTEGER | no |  | `1` |  |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `updated_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `created_at` | DATETIME | no |  | `now()` |  |
| `updated_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_history_events_org_level` (`organization_id`, `publication_level`)
- `ix_history_events_org_start` (`organization_id`, `start_date`)
- `ix_history_events_org_type` (`organization_id`, `event_type_id`)
- `ix_history_events_source` (`source_id`)
- `ix_history_events_station` (`station_id`)

### `history_import_rows`

**HistoryImportRow** · `app/models/history.py`

> One line of an uploaded file, with the Historian's decision about it. The cells and edits are encrypted: a roster file carries birth dates and notes about people who may still be living. No ``organization_id``: reached only through its import, which is.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `import_id` | VARCHAR(36) | no | FK, IDX |  | → `history_imports.id` ON DELETE CASCADE |
| `line_number` | INTEGER | no |  |  |  |
| `cells` | TEXT | no |  |  |  |
| `edits` | TEXT | yes |  |  |  |
| `suggestions` | JSON | yes |  |  |  |
| `decision` | ENUM(`match`, `map`, `create`, `skip`, `same_as`) | yes |  |  |  |
| `target_member_id` | VARCHAR(36) | yes | FK |  | → `historical_members.id` ON DELETE SET NULL |
| `target_user_id` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `target_row_id` | VARCHAR(36) | yes | FK |  | → `history_import_rows.id` ON DELETE SET NULL |
| `created_at` | DATETIME | no |  | `now()` |  |
| `updated_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_history_import_rows_import` (`import_id`, `line_number`)

### `history_import_title_mappings`

**HistoryImportTitleMapping** · `app/models/history.py`

> A department's remembered answer for one title text an import met. Keyed on the same casefolded form the title list uses, so "asst. chief" in next year's file finds the answer given for "Asst. Chief" this year.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK |  | → `organizations.id` ON DELETE CASCADE |
| `source_key` | VARCHAR(150) | no |  |  |  |
| `source_text` | VARCHAR(150) | no |  |  |  |
| `action` | ENUM(`map`, `create`, `drop`) | no |  |  |  |
| `title_id` | VARCHAR(36) | yes | FK |  | → `history_titles.id` ON DELETE SET NULL |
| `updated_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `created_at` | DATETIME | no |  | `now()` |  |
| `updated_at` | DATETIME | no |  | `now()` |  |

**Constraints**

- UNIQUE `uq_history_import_title_key` (`organization_id`, `source_key`)

### `history_imports`

**HistoryImport** · `app/models/history.py`

> One uploaded roster file, from draft through commit. The record outlives its rows: after a commit it is the audit of what was imported and the anchor "Remove this import's records" works from. The rows, which hold the file's personal data, are deleted on commit, on discard and when an untouched draft expires.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `status` | ENUM(`draft`, `committed`, `discarded`, `expired`) | no | IDX | `'draft'` |  |
| `source_filename` | VARCHAR(255) | no |  |  |  |
| `headers` | JSON | no |  |  |  |
| `column_mapping` | JSON | no |  |  |  |
| `row_count` | INTEGER | no |  | `0` |  |
| `summary` | JSON | yes |  |  |  |
| `expires_at` | DATETIME | yes |  |  |  |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `committed_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `committed_at` | DATETIME | yes |  |  |  |
| `created_at` | DATETIME | no |  | `now()` |  |
| `updated_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_history_imports_org_status` (`organization_id`, `status`)
- `ix_history_imports_status_expires` (`status`, `expires_at`)

### `history_media`

**HistoryMedia** · `app/models/history.py`

> A photo, audio recording or video in the archive, with its catalogue. Published like a person record: draft, members or public, the clearance list standing between it and the public, and a change history under ``record_type = "media"``.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `kind` | ENUM(`photo`, `audio`, `video`) | no |  |  |  |
| `title` | VARCHAR(200) | no |  |  |  |
| `description` | TEXT | yes |  |  |  |
| `taken_date` | DATE | yes |  |  |  |
| `taken_date_precision` | ENUM(`day`, `month`, `year`) | no |  | `'year'` |  |
| `taken_date_circa` | BOOL | no |  | `0` |  |
| `place` | VARCHAR(255) | yes |  |  |  |
| `creator` | VARCHAR(255) | yes |  |  |  |
| `source_id` | VARCHAR(36) | yes | FK, IDX |  | → `history_sources.id` ON DELETE SET NULL |
| `rights_note` | TEXT | yes |  |  |  |
| `accession_number` | VARCHAR(100) | yes |  |  |  |
| `original_location` | VARCHAR(255) | yes |  |  |  |
| `research_notes` | TEXT | yes |  |  |  |
| `original_filename` | VARCHAR(255) | no |  |  |  |
| `width` | INTEGER | yes |  |  |  |
| `height` | INTEGER | yes |  |  |  |
| `duration_seconds` | INTEGER | yes |  |  |  |
| `batch_id` | VARCHAR(36) | yes |  |  |  |
| `publication_level` | ENUM(`draft`, `members`, `public`) | no |  | `'draft'` |  |
| `published_at` | DATETIME | yes |  |  |  |
| `published_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `public_snapshot` | JSON | yes |  |  |  |
| `public_revision_number` | INTEGER | yes |  |  |  |
| `substantial_revision_number` | INTEGER | no |  | `1` |  |
| `revision_number` | INTEGER | no |  | `1` |  |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `updated_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `created_at` | DATETIME | no |  | `now()` |  |
| `updated_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_history_media_org_date` (`organization_id`, `taken_date`)
- `ix_history_media_org_kind` (`organization_id`, `kind`)
- `ix_history_media_org_level` (`organization_id`, `publication_level`)
- `ix_history_media_source` (`source_id`)

### `history_media_apparatus_tags`

**HistoryMediaApparatusTag** · `app/models/history.py`

> An apparatus shown or heard in a media item. No consent warning: a truck has no say.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `media_id` | VARCHAR(36) | no | PK, FK |  | → `history_media.id` ON DELETE CASCADE |
| `apparatus_id` | VARCHAR(36) | no | PK, FK, IDX |  | → `history_apparatus.id` ON DELETE CASCADE |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `created_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_history_media_apparatus_apparatus` (`apparatus_id`)

### `history_media_files`

**HistoryMediaFile** · `app/models/history.py`

> One stored file of a media item: its original, viewing copy or thumbnail. A row per file, so every stored path sits in one column that the storage tools (rescan, relocation, remote migration) can rewrite. No ``organization_id``: reached only through its media item, which is.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `media_id` | VARCHAR(36) | no | FK |  | → `history_media.id` ON DELETE CASCADE |
| `role` | ENUM(`original`, `display`, `thumbnail`) | no |  |  |  |
| `file_path` | VARCHAR(500) | no |  |  |  |
| `mime_type` | VARCHAR(100) | no |  |  |  |
| `size_bytes` | INTEGER | no |  |  |  |
| `sha256` | VARCHAR(64) | no |  |  |  |
| `created_at` | DATETIME | no |  | `now()` |  |

**Constraints**

- UNIQUE `uq_history_media_file_role` (`media_id`, `role`)

### `history_media_station_tags`

**HistoryMediaStationTag** · `app/models/history.py`

> A station shown or heard in a media item (phase 8).

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `media_id` | VARCHAR(36) | no | PK, FK |  | → `history_media.id` ON DELETE CASCADE |
| `station_id` | VARCHAR(36) | no | PK, FK, IDX |  | → `history_stations.id` ON DELETE CASCADE |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `created_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_history_media_station_station` (`station_id`)

### `history_media_tags`

**HistoryMediaTag** · `app/models/history.py`

> A person shown or heard in a media item.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `media_id` | VARCHAR(36) | no | PK, FK |  | → `history_media.id` ON DELETE CASCADE |
| `member_id` | VARCHAR(36) | no | PK, FK, IDX |  | → `historical_members.id` ON DELETE CASCADE |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `created_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_history_media_tags_member` (`member_id`)

### `history_public_settings`

**HistoryPublicSettings** · `app/models/history.py`

> What the department's website may show of its history, one row per department. Each switch opens one part of the public portal's History API, and all start off: publishing a record to the public clears it, but the department decides separately when its website starts showing that kind of record. Nothing here widens what a record shows; the clearance list decided that, and only the cleared public copy is ever served. ``widget_token_hash`` is the SHA-256 of the "Today in history" widget's secret link. The secret itself is shown once, when it is made, and never stored, like the calendar feed's token; replacing it stops the old link.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, UQ |  | → `organizations.id` ON DELETE CASCADE |
| `show_people` | BOOL | no |  | `0` |  |
| `show_honor_roll` | BOOL | no |  | `0` |  |
| `show_photos` | BOOL | no |  | `0` |  |
| `show_documents` | BOOL | no |  | `0` |  |
| `show_events` | BOOL | no |  | `0` |  |
| `show_apparatus` | BOOL | no |  | `0` |  |
| `show_articles` | BOOL | no |  | `0` |  |
| `show_timeline` | BOOL | no |  | `0` |  |
| `show_today` | BOOL | no |  | `0` |  |
| `show_stations` | BOOL | no |  | `0` |  |
| `widget_token_hash` | VARCHAR(64) | yes | UQ |  |  |
| `widget_token_created_at` | DATETIME | yes |  |  |  |
| `widget_theme` | ENUM(`auto`, `light`, `dark`) | no |  | `auto` |  |
| `widget_show_branding` | BOOL | no |  | `1` |  |
| `updated_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `created_at` | DATETIME | no |  | `now()` |  |
| `updated_at` | DATETIME | no |  | `now()` |  |

**Constraints**

- UNIQUE `uq_history_public_settings_organization_id` (`organization_id`)
- UNIQUE `uq_history_public_settings_widget_token_hash` (`widget_token_hash`)

### `history_record_redirects`

**HistoryRecordRedirect** · `app/models/history.py`

> Where a merged-away record's address now leads. By ``record_type`` and id rather than a foreign key, like revisions, so the same table serves every kind of archive record. Never chained: a later merge of the surviving record re-points every redirect that led to it.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `record_type` | VARCHAR(30) | no |  |  |  |
| `old_id` | VARCHAR(36) | no |  |  |  |
| `new_id` | VARCHAR(36) | no |  |  |  |
| `merged_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `created_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_history_redirects_new` (`organization_id`, `record_type`, `new_id`)

**Constraints**

- UNIQUE `uq_history_redirect_old` (`organization_id`, `record_type`, `old_id`)

### `history_revisions`

**HistoryRevision** · `app/models/history.py`

> One entry in an archive record's change history. Edits carry a snapshot of the whole record as it stood afterwards, restricted fields included, so the snapshot is encrypted like those fields are. Publication and clearance events carry no snapshot.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `record_type` | VARCHAR(30) | no |  |  |  |
| `record_id` | VARCHAR(36) | no |  |  |  |
| `revision_number` | INTEGER | no |  |  |  |
| `kind` | ENUM(`created`, `minor`, `substantial`, `published`, `unpublished`, `submitted`, `cleared`, `returned`, `withdrawn`) | no |  |  |  |
| `snapshot` | TEXT | yes |  |  |  |
| `note` | TEXT | yes |  |  |  |
| `actor_id` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `created_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_history_revisions_record` (`organization_id`, `record_type`, `record_id`, `created_at`)

### `history_sources`

**HistorySource** · `app/models/history.py`

> One entry in a department's managed list of sources and donors. Managed like the title list (owner decision): records point at the entry, an entry in use is retired or merged, never deleted.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK |  | → `organizations.id` ON DELETE CASCADE |
| `name` | VARCHAR(150) | no |  |  |  |
| `name_key` | VARCHAR(150) | no |  |  |  |
| `sort_order` | INTEGER | no |  | `0` |  |
| `is_retired` | BOOL | no |  | `0` |  |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `created_at` | DATETIME | no |  | `now()` |  |
| `updated_at` | DATETIME | no |  | `now()` |  |

**Constraints**

- UNIQUE `uq_history_source_key` (`organization_id`, `name_key`)

### `history_station_names`

**HistoryStationName** · `app/models/history.py`

> One name or number a station went by for a while: "Station 3" until 1972, "Station 23" after. Shown on the station page and searched; the station's own ``name`` stays the one shown everywhere else. No ``organization_id``: reached only through its station, which is.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `station_id` | VARCHAR(36) | no | FK, IDX |  | → `history_stations.id` ON DELETE CASCADE |
| `name` | VARCHAR(150) | no |  |  |  |
| `number` | VARCHAR(20) | yes |  |  |  |
| `start_date` | DATE | yes |  |  |  |
| `start_precision` | ENUM(`day`, `month`, `year`) | no |  | `'year'` |  |
| `start_circa` | BOOL | no |  | `0` |  |
| `end_date` | DATE | yes |  |  |  |
| `end_precision` | ENUM(`day`, `month`, `year`) | no |  | `'year'` |  |
| `end_circa` | BOOL | no |  | `0` |  |
| `sort_order` | INTEGER | no |  | `0` |  |
| `created_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_history_station_names_station` (`station_id`)

### `history_stations`

**HistoryStation** · `app/models/history.py`

> A station in the department's history: a firehouse, past or present. Began in phase 5 as an entry in a managed list of station names, which events and designation periods point at so a misspelling is corrected in one place and two names for one firehouse can be merged. Phase 8 made the list the records (owner decision 1): every entry keeps its id, so those links survive, and the settings list still adds, renames, merges and retires them. ``name`` is the one name shown on events, designation periods and pickers, whatever the station's own publication level (owner decision 4: names keep showing as they did while this was a list). ``is_retired`` only stops it being offered in pickers and is separate from publication, since most historic stations are retired. Published like an apparatus, under ``record_type = "station"``. A record started from a Facilities record copies its name, number and address once and keeps ``facility_id`` only to say so and to stop a second station linking the same facility; nothing syncs afterwards.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `name` | VARCHAR(150) | no |  |  |  |
| `name_key` | VARCHAR(150) | no |  |  |  |
| `sort_order` | INTEGER | no |  | `0` |  |
| `is_retired` | BOOL | no |  | `0` |  |
| `number` | VARCHAR(20) | yes |  |  |  |
| `address` | VARCHAR(255) | yes |  |  |  |
| `opened_date` | DATE | yes |  |  |  |
| `opened_precision` | ENUM(`day`, `month`, `year`) | no |  | `year` |  |
| `opened_circa` | BOOL | no |  | `0` |  |
| `closed_date` | DATE | yes |  |  |  |
| `closed_precision` | ENUM(`day`, `month`, `year`) | no |  | `year` |  |
| `closed_circa` | BOOL | no |  | `0` |  |
| `fate` | ENUM(`in_use`, `sold`, `demolished`, `repurposed`, `museum`, `unknown`) | no |  | `unknown` |  |
| `current_use` | VARCHAR(255) | yes |  |  |  |
| `description` | TEXT | yes |  |  |  |
| `research_notes` | TEXT | yes |  |  |  |
| `source_id` | VARCHAR(36) | yes | FK, IDX |  | → `history_sources.id` ON DELETE SET NULL |
| `facility_id` | VARCHAR(36) | yes | FK |  | → `facilities.id` ON DELETE SET NULL |
| `publication_level` | ENUM(`draft`, `members`, `public`) | no |  | `draft` |  |
| `published_at` | DATETIME | yes |  |  |  |
| `published_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `public_snapshot` | JSON | yes |  |  |  |
| `public_revision_number` | INTEGER | yes |  |  |  |
| `substantial_revision_number` | INTEGER | no |  | `1` |  |
| `revision_number` | INTEGER | no |  | `1` |  |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `updated_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `created_at` | DATETIME | no |  | `now()` |  |
| `updated_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_history_stations_org_level` (`organization_id`, `publication_level`)
- `ix_history_stations_source` (`source_id`)

**Constraints**

- UNIQUE `uq_history_station_facility` (`organization_id`, `facility_id`)
- UNIQUE `uq_history_station_key` (`organization_id`, `name_key`)

### `history_term_reviews`

**HistoryTermReview** · `app/models/history.py`

> What has been said and settled about one position or rank term. The change itself is read from the term; this holds only whether the Historian has been told of its start and its end, and has answered. The unique keys are what make a second notice, or a second answer, find the first (pitfall #36).

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `position_term_id` | VARCHAR(36) | yes | FK |  | → `member_position_terms.id` ON DELETE CASCADE |
| `rank_term_id` | VARCHAR(36) | yes | FK |  | → `member_rank_terms.id` ON DELETE CASCADE |
| `start_notified_at` | DATETIME | yes |  |  |  |
| `end_notified_at` | DATETIME | yes |  |  |  |
| `start_settled_at` | DATETIME | yes |  |  |  |
| `end_settled_at` | DATETIME | yes |  |  |  |
| `settled_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `followed_since` | DATETIME | yes |  |  |  |
| `created_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_history_term_reviews_org` (`organization_id`)

**Constraints**

- UNIQUE `uq_history_review_position_term` (`position_term_id`)
- UNIQUE `uq_history_review_rank_term` (`rank_term_id`)

### `history_titles`

**HistoryTitle** · `app/models/history.py`

> One entry in a department's managed list of historical titles. Records point at the entry rather than copying its text, so correcting a spelling here corrects it on every record, and a title that is in use can only be merged away, never deleted out from under the records using it.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK |  | → `organizations.id` ON DELETE CASCADE |
| `name` | VARCHAR(150) | no |  |  |  |
| `name_key` | VARCHAR(150) | no |  |  |  |
| `source` | ENUM(`rank`, `position`, `custom`) | no |  | `'custom'` |  |
| `sort_order` | INTEGER | no |  | `0` |  |
| `is_retired` | BOOL | no |  | `0` |  |
| `show_on_timeline` | BOOL | no |  | `0` |  |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `created_at` | DATETIME | no |  | `now()` |  |
| `updated_at` | DATETIME | no |  | `now()` |  |

**Constraints**

- UNIQUE `uq_history_title_key` (`organization_id`, `name_key`)

### `history_tracked_positions`

**HistoryTrackedPosition** · `app/models/history.py`

> Whether the Historian is told when one position changes hands. One row for each rank, office and committee the department has, written the first time the list is needed. ``tracked_since`` is what keeps a department's existing officers from all being reported on that day, and is moved to the moment a position is switched back on.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK |  | → `organizations.id` ON DELETE CASCADE |
| `position_id` | VARCHAR(36) | yes | FK |  | → `positions.id` ON DELETE CASCADE |
| `rank_code` | VARCHAR(100) | yes |  |  |  |
| `is_tracked` | BOOL | no |  | `True` |  |
| `tracked_since` | DATETIME | no |  |  |  |
| `created_at` | DATETIME | no |  | `now()` |  |

**Constraints**

- UNIQUE `uq_history_tracked_position` (`position_id`)
- UNIQUE `uq_history_tracked_rank` (`organization_id`, `rank_code`)

## IP Security

### `blocked_access_attempts`

**BlockedAccessAttempt** · `app/models/ip_security.py`

> Blocked Access Attempt model for logging denied requests. Records all requests that were blocked due to geo-blocking or IP blocklist. Critical for security auditing and identifying attack patterns.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `ip_address` | VARCHAR(45) | no | IDX |  |  |
| `country_code` | VARCHAR(2) | yes | IDX |  |  |
| `country_name` | VARCHAR(100) | yes |  |  |  |
| `user_id` | VARCHAR(36) | yes | FK, IDX |  | → `users.id` ON DELETE RESTRICT |
| `block_reason` | VARCHAR(100) | no | IDX |  |  |
| `block_details` | TEXT | yes |  |  |  |
| `request_path` | VARCHAR(500) | yes |  |  |  |
| `request_method` | VARCHAR(10) | yes |  |  |  |
| `user_agent` | TEXT | yes |  |  |  |
| `blocked_at` | DATETIME | yes | IDX | `now()` |  |

**Indexes**

- `idx_blocked_country_time` (`country_code`, `blocked_at`)
- `idx_blocked_ip_time` (`ip_address`, `blocked_at`)
- `idx_blocked_user` (`user_id`)
- `ix_blocked_access_attempts_block_reason` (`block_reason`)
- `ix_blocked_access_attempts_blocked_at` (`blocked_at`)

### `country_block_rules`

**CountryBlockRule** · `app/models/ip_security.py`

> Country Block Rule model for managing blocked countries. Allows dynamic management of blocked countries without code changes.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `country_code` | VARCHAR(2) | no | UQ |  |  |
| `country_name` | VARCHAR(100) | yes |  |  |  |
| `is_blocked` | BOOL | yes | IDX | `True` |  |
| `reason` | TEXT | no |  |  |  |
| `risk_level` | VARCHAR(20) | yes |  |  |  |
| `created_by` | VARCHAR(36) | no | FK |  | → `users.id` ON DELETE RESTRICT |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |
| `updated_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE RESTRICT |
| `blocked_attempts_count` | INTEGER | yes |  | `0` |  |
| `last_blocked_at` | DATETIME | yes |  |  |  |

**Indexes**

- `idx_country_rule_blocked` (`is_blocked`)

**Constraints**

- UNIQUE `uq_country_block_rules_country_code` (`country_code`)

### `ip_exception_audit_log`

**IPExceptionAuditLog** · `app/models/ip_security.py`

> Audit log for all IP exception actions. Tracks every action taken on IP exceptions for compliance and security.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `exception_id` | VARCHAR(36) | no | FK, IDX |  | → `ip_exceptions.id` ON DELETE CASCADE |
| `action` | VARCHAR(50) | no | IDX |  |  |
| `performed_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE RESTRICT |
| `performed_at` | DATETIME | yes | IDX | `now()` |  |
| `details` | TEXT | yes |  |  |  |
| `ip_address` | VARCHAR(45) | yes |  |  |  |

**Indexes**

- `idx_exception_audit_action` (`action`)
- `idx_exception_audit_exception` (`exception_id`)
- `idx_exception_audit_time` (`performed_at`)

### `ip_exceptions`

**IPException** · `app/models/ip_security.py`

> IP Exception model for user-specific allowlist/blocklist entries. ZERO-TRUST REQUIREMENTS: - Every exception MUST be tied to a specific user - Every exception MUST be approved by an IT administrator - Every exception MUST have a defined time period (no permanent exceptions) - All actions are logged for audit purposes

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `ip_address` | VARCHAR(45) | no | IDX |  |  |
| `exception_type` | ENUM(`allowlist`, `blocklist`) | no | IDX |  |  |
| `reason` | TEXT | no |  |  |  |
| `description` | TEXT | yes |  |  |  |
| `user_id` | VARCHAR(36) | no | FK, IDX |  | → `users.id` ON DELETE CASCADE |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `requested_duration_days` | INTEGER | no |  |  |  |
| `valid_from` | DATETIME | yes |  |  |  |
| `valid_until` | DATETIME | no | IDX |  |  |
| `approval_status` | ENUM(`pending`, `approved`, `rejected`, `expired`, `revoked`) | no | IDX | `'pending'` |  |
| `requested_by` | VARCHAR(36) | no | FK |  | → `users.id` ON DELETE RESTRICT |
| `requested_at` | DATETIME | yes |  | `now()` |  |
| `approved_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE RESTRICT |
| `approved_at` | DATETIME | yes |  |  |  |
| `approval_notes` | TEXT | yes |  |  |  |
| `approved_duration_days` | INTEGER | yes |  |  |  |
| `rejected_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE RESTRICT |
| `rejected_at` | DATETIME | yes |  |  |  |
| `rejection_reason` | TEXT | yes |  |  |  |
| `revoked_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE RESTRICT |
| `revoked_at` | DATETIME | yes |  |  |  |
| `revoke_reason` | TEXT | yes |  |  |  |
| `country_code` | VARCHAR(2) | yes |  |  |  |
| `country_name` | VARCHAR(100) | yes |  |  |  |
| `use_case` | VARCHAR(100) | yes |  |  |  |
| `last_used_at` | DATETIME | yes |  |  |  |
| `use_count` | INTEGER | yes |  | `0` |  |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `idx_ip_exception_approval` (`approval_status`)
- `idx_ip_exception_ip` (`ip_address`)
- `idx_ip_exception_org` (`organization_id`)
- `idx_ip_exception_type_status` (`exception_type`, `approval_status`)
- `idx_ip_exception_user` (`user_id`)
- `idx_ip_exception_valid_until` (`valid_until`)

## Integrations

### `calendar_sync_mappings`

**CalendarSyncMapping** · `app/models/integration.py`

> One department event as published to an external calendar. Written only by app.services.calendar_sync_service. ``content_hash`` is the digest of the payload the reconciler last meant the calendar to hold (empty once the event is due for deletion); with ``status`` "synced" the calendar is known to hold exactly that. ``last_error`` is sanitized.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `integration_id` | VARCHAR(36) | no | FK |  | → `integrations.id` ON DELETE CASCADE |
| `event_id` | VARCHAR(36) | no |  |  |  |
| `external_event_id` | VARCHAR(512) | yes |  |  |  |
| `external_calendar_id` | VARCHAR(512) | yes |  |  |  |
| `content_hash` | VARCHAR(64) | yes |  |  |  |
| `last_synced_at` | DATETIME | yes |  |  |  |
| `status` | VARCHAR(20) | no | IDX | `'synced'` |  |
| `attempt_count` | INTEGER | no |  | `0` |  |
| `next_attempt_at` | DATETIME | yes |  |  |  |
| `last_error` | TEXT | yes |  |  |  |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `ix_calendar_sync_mappings_organization_id` (`organization_id`)
- `ix_calendar_sync_mappings_status_next_attempt` (`status`, `next_attempt_at`)

**Constraints**

- UNIQUE `uq_calendar_sync_mappings_integration_event` (`integration_id`, `event_id`)

### `integration_sync_logs`

**IntegrationSyncLog** · `app/models/integration.py`

> One run of an integration: a sync, a connection check, a chat delivery. Bounded per integration (``MAX_SYNC_HISTORY`` in app.services.integration_health). ``summary`` holds integer counts only and ``error_message`` is sanitized, so the history never carries the records that moved or a provider's raw response.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `integration_id` | VARCHAR(36) | no | FK, IDX |  | → `integrations.id` ON DELETE CASCADE |
| `operation` | VARCHAR(50) | no |  |  |  |
| `trigger_source` | VARCHAR(20) | no |  |  |  |
| `status` | VARCHAR(20) | no |  |  |  |
| `started_at` | DATETIME | no |  | `now()` |  |
| `finished_at` | DATETIME | yes |  |  |  |
| `duration_ms` | INTEGER | yes |  |  |  |
| `summary` | JSON | yes |  |  |  |
| `error_message` | TEXT | yes |  |  |  |
| `triggered_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |

**Indexes**

- `ix_integration_sync_logs_integration_started` (`integration_id`, `started_at`)
- `ix_integration_sync_logs_org_started` (`organization_id`, `started_at`)

### `integrations`

**Integration** · `app/models/integration.py`

> Stores integration configurations per organization

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | UQ-IDX |  |  |
| `integration_type` | VARCHAR(50) | no |  |  |  |
| `name` | VARCHAR(100) | no |  |  |  |
| `description` | TEXT | yes |  |  |  |
| `category` | VARCHAR(50) | no |  |  |  |
| `status` | VARCHAR(20) | no |  | `'available'` |  |
| `config` | JSON | yes |  | `dict()` |  |
| `encrypted_config` | TEXT | yes |  |  |  |
| `enabled` | BOOL | yes |  | `False` |  |
| `contains_phi` | BOOL | yes |  | `False` |  |
| `last_sync_at` | DATETIME | yes |  |  |  |
| `last_success_at` | DATETIME | yes |  |  |  |
| `last_error` | TEXT | yes |  |  |  |
| `last_error_at` | DATETIME | yes |  |  |  |
| `consecutive_error_count` | INTEGER | no |  | `0` |  |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- UNIQUE `ix_integrations_org_type` (`organization_id`, `integration_type`)

### `weather_alerts`

**WeatherAlert** · `app/models/integration.py`

> An NWS alert the department's weather integration has seen. One row per NWS alert id per department: the unique key is what makes a second poll of the same alert a no-op, so members are told about each alert once however often the zone is polled. ``ended_at`` is set when the alert stops appearing in the zone's active list before it expires (NWS cancelled or replaced it). Only Severe and Extreme alerts are stored (owner decision 2026-10-29). The text is NWS's public bulletin, not member data.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `nws_id` | VARCHAR(255) | no |  |  |  |
| `event` | VARCHAR(255) | no |  |  |  |
| `severity` | VARCHAR(32) | no |  |  |  |
| `urgency` | VARCHAR(32) | yes |  |  |  |
| `headline` | VARCHAR(500) | yes |  |  |  |
| `description` | TEXT | yes |  |  |  |
| `instruction` | TEXT | yes |  |  |  |
| `area_desc` | TEXT | yes |  |  |  |
| `onset` | DATETIME | yes |  |  |  |
| `expires` | DATETIME | yes |  |  |  |
| `created_at` | DATETIME | no |  | `now()` |  |
| `ended_at` | DATETIME | yes |  |  |  |

**Indexes**

- `ix_weather_alerts_org_ended` (`organization_id`, `ended_at`)

**Constraints**

- UNIQUE `uq_weather_alerts_org_nws_id` (`organization_id`, `nws_id`)

## Inventory

### `checkout_records`

**CheckOutRecord** · `app/models/inventory.py`

> Check Out Record model Tracks temporary check-in/check-out of items from the pool. Used for items that aren't permanently assigned.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `item_id` | VARCHAR(36) | no | FK, IDX |  | → `inventory_items.id` ON DELETE CASCADE |
| `user_id` | VARCHAR(36) | no | FK, IDX |  | → `users.id` ON DELETE CASCADE |
| `checked_out_at` | DATETIME | no |  | `now()` |  |
| `expected_return_at` | DATETIME | yes |  |  |  |
| `checked_in_at` | DATETIME | yes | IDX |  |  |
| `checked_out_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE RESTRICT |
| `checked_in_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE RESTRICT |
| `checkout_reason` | TEXT | yes |  |  |  |
| `checkout_condition` | ENUM(`excellent`, `good`, `fair`, `poor`, `damaged`, `out_of_service`, `retired`) | yes |  |  |  |
| `return_condition` | ENUM(`excellent`, `good`, `fair`, `poor`, `damaged`, `out_of_service`, `retired`) | yes |  |  |  |
| `damage_notes` | TEXT | yes |  |  |  |
| `is_returned` | BOOL | no | IDX | `0` |  |
| `is_overdue` | BOOL | no | IDX | `0` |  |
| `created_at` | DATETIME | no |  | `now()` |  |
| `updated_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `idx_checkout_records_org_item` (`organization_id`, `item_id`)
- `idx_checkout_records_org_overdue` (`organization_id`, `is_overdue`)
- `idx_checkout_records_org_returned_expected` (`organization_id`, `is_returned`, `expected_return_at`)
- `idx_checkout_records_org_user` (`organization_id`, `user_id`)
- `ix_checkout_records_checked_in_at` (`checked_in_at`)
- `ix_checkout_records_is_overdue` (`is_overdue`)
- `ix_checkout_records_is_returned` (`is_returned`)
- `ix_checkout_records_item_id` (`item_id`)
- `ix_checkout_records_user_id` (`user_id`)

### `departure_clearance_items`

**DepartureClearanceItem** · `app/models/inventory.py`

> Departure Clearance Line Item One row per outstanding item (assignment, checkout, or pool issuance) that a departing member must return. Tracks the disposition of each line — returned, damaged, written off, or waived.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `clearance_id` | VARCHAR(36) | no | FK, IDX |  | → `departure_clearances.id` ON DELETE CASCADE |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `source_type` | VARCHAR(20) | no |  |  |  |
| `source_id` | VARCHAR(36) | no |  |  |  |
| `item_id` | VARCHAR(36) | yes | FK |  | → `inventory_items.id` ON DELETE SET NULL |
| `item_name` | VARCHAR(255) | no |  |  |  |
| `item_serial_number` | VARCHAR(255) | yes |  |  |  |
| `item_asset_tag` | VARCHAR(255) | yes |  |  |  |
| `item_value` | NUMERIC(10, 2) | yes |  |  |  |
| `quantity` | INTEGER | no |  | `1` |  |
| `disposition` | ENUM(`pending`, `returned`, `returned_damaged`, `written_off`, `waived`) | no |  | `pending` |  |
| `return_condition` | ENUM(`excellent`, `good`, `fair`, `poor`, `damaged`, `out_of_service`, `retired`) | yes |  |  |  |
| `resolved_at` | DATETIME | yes |  |  |  |
| `resolved_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE RESTRICT |
| `resolution_notes` | TEXT | yes |  |  |  |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `idx_clearance_item_disposition` (`clearance_id`, `disposition`)
- `idx_clearance_item_org` (`organization_id`)

### `departure_clearances`

**DepartureClearance** · `app/models/inventory.py`

> Departure Clearance model Tracks the overall clearance process when a member leaves the department. Created when a member is dropped; completed when all outstanding items are returned or accounted for. Serves as the single record of the member's departure property pipeline.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `user_id` | VARCHAR(36) | no | FK |  | → `users.id` ON DELETE CASCADE |
| `status` | ENUM(`initiated`, `in_progress`, `completed`, `closed_incomplete`) | no |  | `initiated` |  |
| `total_items` | INTEGER | no |  | `0` |  |
| `items_cleared` | INTEGER | no |  | `0` |  |
| `items_outstanding` | INTEGER | no |  | `0` |  |
| `total_value` | NUMERIC(10, 2) | no |  | `0` |  |
| `value_outstanding` | NUMERIC(10, 2) | no |  | `0` |  |
| `initiated_at` | DATETIME | yes |  | `now()` |  |
| `completed_at` | DATETIME | yes |  |  |  |
| `return_deadline` | DATETIME | yes |  |  |  |
| `initiated_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE RESTRICT |
| `completed_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE RESTRICT |
| `departure_type` | ENUM(`dropped_voluntary`, `dropped_involuntary`, `retired`) | yes |  |  |  |
| `notes` | TEXT | yes |  |  |  |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `idx_departure_clearance_org_status` (`organization_id`, `status`)
- `idx_departure_clearance_org_user` (`organization_id`, `user_id`)

### `equipment_kit_items`

**EquipmentKitItem** · `app/models/inventory.py`

> One line item in a kit template — specifies what item/category to include and how many.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `kit_id` | VARCHAR(36) | no | FK, IDX |  | → `equipment_kits.id` ON DELETE CASCADE |
| `item_id` | VARCHAR(36) | yes | FK |  | → `inventory_items.id` ON DELETE SET NULL |
| `category_id` | VARCHAR(36) | yes | FK |  | → `inventory_categories.id` ON DELETE SET NULL |
| `item_name` | VARCHAR(255) | no |  |  |  |
| `quantity` | INTEGER | no |  | `1` |  |
| `size_selectable` | BOOL | no |  | `0` |  |
| `optional` | BOOL | no |  | `0` |  |
| `sort_order` | INTEGER | no |  | `0` |  |

**Indexes**

- `idx_kit_items_kit` (`kit_id`)

### `equipment_kits`

**EquipmentKit** · `app/models/inventory.py`

> Kit/bundle template for issuing multiple items as a set. E.g., "New Member Uniform Kit" = 2 polo shirts + 2 pants + 1 belt + 1 cap. A single "issue kit" action creates multiple issuances/assignments at once.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `name` | VARCHAR(255) | no |  |  |  |
| `description` | TEXT | yes |  |  |  |
| `restricted_to_roles` | JSON | yes |  |  |  |
| `min_rank_order` | INTEGER | yes |  |  |  |
| `active` | BOOL | no |  | `1` |  |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE RESTRICT |

**Indexes**

- `idx_kits_org_active` (`organization_id`, `active`)

### `equipment_requests`

**EquipmentRequest** · `app/models/inventory.py`

> Equipment Request model Members can request equipment checkouts, pool issuances, or purchases. Admins/quartermasters review and approve/deny requests.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `requester_id` | VARCHAR(36) | no | FK, IDX |  | → `users.id` ON DELETE CASCADE |
| `item_name` | VARCHAR(255) | no |  |  |  |
| `item_id` | VARCHAR(36) | yes | FK |  | → `inventory_items.id` ON DELETE SET NULL |
| `category_id` | VARCHAR(36) | yes | FK |  | → `inventory_categories.id` ON DELETE SET NULL |
| `quantity` | INTEGER | no |  | `1` |  |
| `request_type` | ENUM(`checkout`, `issuance`, `purchase`, `return`) | no |  | `'checkout'` |  |
| `requested_duration` | VARCHAR(20) | no |  | `'temporary'` |  |
| `requested_size` | VARCHAR(50) | yes |  |  |  |
| `priority` | ENUM(`low`, `normal`, `high`) | no |  | `'normal'` |  |
| `reason` | TEXT | yes |  |  |  |
| `status` | ENUM(`pending`, `approved`, `denied`, `fulfilled`) | no | IDX | `'pending'` |  |
| `reviewed_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `reviewed_at` | DATETIME | yes |  |  |  |
| `review_notes` | TEXT | yes |  |  |  |
| `fulfilled_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `fulfilled_at` | DATETIME | yes |  |  |  |
| `fulfillment_type` | VARCHAR(20) | yes |  |  |  |
| `fulfillment_reference_id` | VARCHAR(36) | yes |  |  |  |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `idx_equip_requests_org_status` (`organization_id`, `status`)
- `idx_equip_requests_requester` (`requester_id`, `status`)
- `ix_equipment_requests_status` (`status`)

### `inventory_categories`

**InventoryCategory** · `app/models/inventory.py`

> Inventory Category model Organizes inventory items into categories for better organization and reporting.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `name` | VARCHAR(255) | no |  |  |  |
| `description` | TEXT | yes |  |  |  |
| `item_type` | ENUM(`uniform`, `ppe`, `tool`, `equipment`, `vehicle`, `electronics`, `consumable`, `other`, `medical`) | no |  |  |  |
| `parent_category_id` | VARCHAR(36) | yes | FK |  | → `inventory_categories.id` ON DELETE SET NULL |
| `requires_assignment` | BOOL | no |  | `0` |  |
| `requires_serial_number` | BOOL | no |  | `0` |  |
| `requires_maintenance` | BOOL | no |  | `0` |  |
| `low_stock_threshold` | INTEGER | yes |  |  |  |
| `allow_self_checkout` | BOOL | no |  | `0` |  |
| `self_checkout_loan_days` | INTEGER | yes |  |  |  |
| `nfpa_tracking_enabled` | BOOL | no |  | `0` |  |
| `extra_data` | JSON | yes |  |  |  |
| `active` | BOOL | no | IDX | `1` |  |
| `created_at` | DATETIME | no |  | `now()` |  |
| `updated_at` | DATETIME | no |  | `now()` |  |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE RESTRICT |

**Indexes**

- `idx_inventory_categories_org_active` (`organization_id`, `active`)
- `idx_inventory_categories_org_type` (`organization_id`, `item_type`)
- `ix_inventory_categories_active` (`active`)

### `inventory_impact_plans`

**InventoryImpactPlan** · `app/models/inventory.py`

> A saved, named impact-planner scenario. Persists the planner's filter set so a quartermaster can re-run recurring plans (e.g. an annual uniform refresh) without re-entering filters.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `name` | VARCHAR(255) | no |  |  |  |
| `description` | TEXT | yes |  |  |  |
| `filters` | JSON | no |  | `dict()` |  |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `idx_impact_plans_org` (`organization_id`)

### `inventory_item_pins`

**InventoryItemPin** · `app/models/inventory.py`

> A member's own shortlist of items, hoisted to the top of the items list. Per-user rather than per-organization: two quartermasters running different supply lines front different gear, and one curating their own list must not silently reorder the other's page. ``position`` is 0-based and ascending -- 0 is the front of the list. It is kept contiguous by the service on every unpin, so "move up" arithmetic never has to reason about gaps. ``organization_id`` is denormalized from the item so that every read is org-scoped without joining ``inventory_items`` (CLAUDE.md pitfall #14).

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `user_id` | VARCHAR(36) | no | FK |  | → `users.id` ON DELETE CASCADE |
| `item_id` | VARCHAR(36) | no | FK |  | → `inventory_items.id` ON DELETE CASCADE |
| `position` | INTEGER | no |  | `0` |  |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `idx_item_pins_org_user_position` (`organization_id`, `user_id`, `position`)

**Constraints**

- UNIQUE `uq_item_pin_user_item` (`user_id`, `item_id`)

### `inventory_items`

**InventoryItem** · `app/models/inventory.py`

> Inventory Item model Represents individual items in the inventory system with full tracking of serial numbers, purchase info, condition, maintenance, and assignments.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `category_id` | VARCHAR(36) | yes | FK, IDX |  | → `inventory_categories.id` ON DELETE SET NULL |
| `name` | VARCHAR(255) | no | IDX |  |  |
| `description` | TEXT | yes |  |  |  |
| `manufacturer` | VARCHAR(255) | yes |  |  |  |
| `model_number` | VARCHAR(255) | yes |  |  |  |
| `also_called` | JSON | yes |  |  |  |
| `serial_number` | VARCHAR(255) | yes | IDX |  |  |
| `asset_tag` | VARCHAR(255) | yes | IDX |  |  |
| `barcode` | VARCHAR(255) | yes | IDX |  |  |
| `purchase_date` | DATE | yes |  |  |  |
| `purchase_price` | NUMERIC(10, 2) | yes |  |  |  |
| `purchase_order` | VARCHAR(255) | yes |  |  |  |
| `vendor` | VARCHAR(255) | yes |  |  |  |
| `vendor_id` | VARCHAR(36) | yes | FK, IDX |  | → `inventory_vendors.id` ON DELETE SET NULL |
| `warranty_expiration` | DATE | yes |  |  |  |
| `expected_lifetime_years` | INTEGER | yes |  |  |  |
| `current_value` | NUMERIC(10, 2) | yes |  |  |  |
| `replacement_cost` | NUMERIC(10, 2) | yes |  |  |  |
| `size` | VARCHAR(50) | yes |  |  |  |
| `standard_size` | ENUM(`xxs`, `xs`, `s`, `m`, `l`, `xl`, `xxl`, `xxxl`, `xxxxl`, `6`, `6.5`, `7`, `7.5`, `8`, `8.5`, `9`, `9.5`, `10`, `10.5`, `11`, `11.5`, `12`, `12.5`, `13`, `14`, `15`, `28`, `30`, `32`, `34`, `36`, `38`, `40`, `42`, `44`, `46`, `one_size`, `custom`) | yes |  |  |  |
| `color` | VARCHAR(50) | yes |  |  |  |
| `style` | ENUM(`short_sleeve`, `long_sleeve`, `mens`, `womens`, `unisex`, `v_neck`, `crew_neck`, `polo`, `button_down`, `quarter_zip`) | yes |  |  |  |
| `style_attributes` | JSON | yes |  |  |  |
| `weight` | FLOAT | yes |  |  |  |
| `location_id` | VARCHAR(36) | yes | FK, IDX |  | → `locations.id` ON DELETE SET NULL |
| `storage_location` | VARCHAR(255) | yes |  |  |  |
| `storage_area_id` | VARCHAR(36) | yes | FK, IDX |  | → `storage_areas.id` ON DELETE SET NULL |
| `station` | VARCHAR(100) | yes |  |  |  |
| `condition` | ENUM(`excellent`, `good`, `fair`, `poor`, `damaged`, `out_of_service`, `retired`) | no | IDX | `good` |  |
| `status` | ENUM(`available`, `assigned`, `checked_out`, `in_maintenance`, `lost`, `stolen`, `retired`) | no | IDX | `available` |  |
| `status_notes` | TEXT | yes |  |  |  |
| `tracking_type` | ENUM(`individual`, `pool`) | no |  | `individual` |  |
| `variant_group_id` | VARCHAR(36) | yes | FK, IDX |  | → `item_variant_groups.id` ON DELETE SET NULL |
| `quantity` | INTEGER | no |  | `1` |  |
| `quantity_issued` | INTEGER | no |  | `0` |  |
| `unit_of_measure` | VARCHAR(50) | yes |  |  |  |
| `reorder_point` | INTEGER | yes |  |  |  |
| `apparatus_only` | BOOL | no |  | `0` |  |
| `last_inspection_date` | DATE | yes |  |  |  |
| `next_inspection_due` | DATE | yes | IDX |  |  |
| `inspection_interval_days` | INTEGER | yes |  |  |  |
| `assigned_to_user_id` | VARCHAR(36) | yes | FK, IDX |  | → `users.id` ON DELETE SET NULL |
| `assigned_date` | DATETIME | yes |  |  |  |
| `min_rank_order` | INTEGER | yes |  |  |  |
| `restricted_to_positions` | JSON | yes |  |  |  |
| `notes` | TEXT | yes |  |  |  |
| `custom_fields` | JSON | yes |  |  |  |
| `attachments` | JSON | yes |  |  |  |
| `active` | BOOL | no | IDX | `1` |  |
| `label_printed_at` | DATETIME | yes | IDX |  |  |
| `label_printed_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `created_at` | DATETIME | no |  | `now()` |  |
| `updated_at` | DATETIME | no |  | `now()` |  |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE RESTRICT |

**Indexes**

- `idx_inventory_items_assigned_to` (`assigned_to_user_id`)
- `idx_inventory_items_next_inspection` (`next_inspection_due`)
- `idx_inventory_items_org_active` (`organization_id`, `active`)
- `idx_inventory_items_org_category` (`organization_id`, `category_id`)
- `idx_inventory_items_org_status` (`organization_id`, `status`)
- `idx_inventory_items_tracking_type` (`organization_id`, `tracking_type`)
- `idx_inventory_items_variant_group` (`variant_group_id`)
- `ix_inventory_items_active` (`active`)
- `ix_inventory_items_asset_tag` (`asset_tag`)
- `ix_inventory_items_barcode` (`barcode`)
- `ix_inventory_items_category_id` (`category_id`)
- `ix_inventory_items_condition` (`condition`)
- `ix_inventory_items_label_printed_at` (`label_printed_at`)
- `ix_inventory_items_location_id` (`location_id`)
- `ix_inventory_items_name` (`name`)
- `ix_inventory_items_serial_number` (`serial_number`)
- `ix_inventory_items_status` (`status`)
- `ix_inventory_items_storage_area_id` (`storage_area_id`)
- `ix_inventory_items_vendor_id` (`vendor_id`)

**Constraints**

- UNIQUE `uq_item_org_asset_tag` (`organization_id`, `asset_tag`)
- UNIQUE `uq_item_org_barcode` (`organization_id`, `barcode`)
- UNIQUE `uq_item_org_serial_number` (`organization_id`, `serial_number`)

### `inventory_label_prints`

**InventoryLabelPrint** · `app/models/inventory.py`

> One confirmed label print for an item: who confirmed it, and when. ``inventory_items.label_printed_at`` / ``label_printed_by`` hold only the latest confirmation, and the label listener clears them when the encoded value changes. This is the history those two columns overwrite, written alongside them by ``mark_labels_printed`` and never cleared. ``organization_id`` is denormalized so every read is org-scoped without a join (CLAUDE.md pitfall #14).

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `item_id` | VARCHAR(36) | no | FK, IDX |  | → `inventory_items.id` ON DELETE CASCADE |
| `printed_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `printed_at` | DATETIME | no |  | `now()` |  |
| `label_value` | VARCHAR(255) | yes |  |  |  |

**Indexes**

- `idx_label_prints_item_printed` (`item_id`, `printed_at`)
- `idx_label_prints_org` (`organization_id`)

### `inventory_lot_recalls`

**InventoryLotRecall** · `app/models/inventory.py`

> A manufacturer's recall of one lot number of one supply. Recorded against the supply and the lot number rather than a single lot row, so it reaches every unit carrying that number: the shelf lots, the units already deployed on an apparatus (which keep only a snapshot of the number, see ``CheckItemDeployedLot``), and a later delivery of the same lot. While active (``lifted_at`` is NULL) those units are not stock: they do not count as on hand and cannot be swapped onto a truck. ``lot_number_key`` is the number trimmed and lowercased, the form every reader compares on, because a notice and a label rarely agree on case. ``lot_number`` keeps it as entered, for display. A lifted recall stays as the record of what was done and why.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `inventory_item_id` | VARCHAR(36) | no | FK |  | → `inventory_items.id` ON DELETE CASCADE |
| `lot_number` | VARCHAR(100) | no |  |  |  |
| `lot_number_key` | VARCHAR(100) | no |  |  |  |
| `reason` | TEXT | yes |  |  |  |
| `recalled_at` | DATETIME | yes |  | `now()` |  |
| `recalled_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `lifted_at` | DATETIME | yes |  |  |  |
| `lifted_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `lift_note` | TEXT | yes |  |  |  |

**Indexes**

- `idx_lot_recalls_org_item_key` (`organization_id`, `inventory_item_id`, `lot_number_key`)

### `inventory_lots`

**InventoryLot** · `app/models/inventory.py`

> A batch/lot of a consumable inventory item held as ready stock. One inventory item (e.g. "4x4 Gauze") can have many lots on hand, each with its own lot number and expiration date. Lots are the replacement stock a supply officer keeps ready to swap onto apparatus during equipment checks: when a crew swaps in a fresh unit, its lot's quantity is decremented and the deployed check item inherits the lot number and expiration.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `inventory_item_id` | VARCHAR(36) | no | FK, IDX |  | → `inventory_items.id` ON DELETE CASCADE |
| `lot_number` | VARCHAR(100) | yes |  |  |  |
| `expiration_date` | DATE | yes |  |  |  |
| `quantity` | INTEGER | no |  | `0` |  |
| `received_date` | DATE | yes |  |  |  |
| `storage_location` | VARCHAR(255) | yes |  |  |  |
| `unit_cost` | NUMERIC(10, 2) | yes |  |  |  |
| `notes` | TEXT | yes |  |  |  |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |

**Indexes**

- `idx_inventory_lots_org_exp` (`organization_id`, `expiration_date`)
- `ix_inventory_lots_inventory_item_id` (`inventory_item_id`)

### `inventory_nfc_audit_digests`

**InventoryNfcAuditDigest** · `app/models/inventory.py`

> One "shelf audits overdue" digest sent to an organization. The scheduler keeps task run times in memory, so a weekly task would fire again after every restart. The digest runs daily instead and sends only when the organization's last row here is a week old, which makes "weekly" true across deploys.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `sent_at` | DATETIME | no |  | `now()` |  |
| `overdue_count` | INTEGER | no |  | `0` |  |
| `recipient_count` | INTEGER | no |  | `0` |  |

**Indexes**

- `idx_inventory_nfc_audit_digest_org_sent` (`organization_id`, `sent_at`)

### `inventory_nfc_audit_items`

**InventoryNfcAuditItem** · `app/models/inventory.py`

> One item's line in a shelf audit.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `audit_id` | VARCHAR(36) | no | FK, IDX |  | → `inventory_nfc_audits.id` ON DELETE CASCADE |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `item_id` | VARCHAR(36) | yes | FK |  | → `inventory_items.id` ON DELETE SET NULL |
| `item_name` | VARCHAR(255) | no |  |  |  |
| `result` | ENUM(`found`, `missing`, `unexpected`) | no |  |  |  |
| `recorded_storage_area_id` | VARCHAR(36) | yes | FK |  | → `storage_areas.id` ON DELETE SET NULL |
| `recorded_storage_area_name` | VARCHAR(255) | yes |  |  |  |
| `moved` | BOOL | no |  | `0` |  |
| `created_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `idx_inventory_nfc_audit_item_org_item` (`organization_id`, `item_id`)
- `ix_inventory_nfc_audit_items_audit_id` (`audit_id`)

### `inventory_nfc_audits`

**InventoryNfcAudit** · `app/models/inventory.py`

> One shelf audit: the items tapped on a storage area, compared with the items the system says are there. Stored so a quartermaster can see when a shelf was last checked and what was off. Names are snapshotted because an audit is a record of a moment: the shelf or an item may be renamed or deleted later, and the audit must still say what it said.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `storage_area_id` | VARCHAR(36) | yes | FK |  | → `storage_areas.id` ON DELETE SET NULL |
| `storage_area_name` | VARCHAR(255) | no |  |  |  |
| `expected_count` | INTEGER | no |  | `0` |  |
| `found_count` | INTEGER | no |  | `0` |  |
| `missing_count` | INTEGER | no |  | `0` |  |
| `unexpected_count` | INTEGER | no |  | `0` |  |
| `audited_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `audited_at` | DATETIME | no |  | `now()` |  |
| `applied_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `applied_at` | DATETIME | yes |  |  |  |
| `client_submission_id` | VARCHAR(64) | yes |  |  |  |

**Indexes**

- `idx_inventory_nfc_audit_org_area_time` (`organization_id`, `storage_area_id`, `audited_at`)

**Constraints**

- UNIQUE `uq_inventory_nfc_audits_client_submission` (`organization_id`, `client_submission_id`)

### `inventory_nfc_scans`

**InventoryNfcScan** · `app/models/inventory.py`

> One sighting of an item — the "last seen" trail. Mostly staff taps of an NFC tag; also an item's creation and a barcode put-away (see ``InventoryNfcScanAction``). Only taps by ``inventory.manage`` holders are written (see ``InventoryNfcService.record_scan``'s callers). A member opening a written tag from their own phone leaves no row: a tap log of everybody would be a record of where each member was, which is not what the quartermaster asked for. The foreign keys other than the organization's are ``SET NULL`` so the trail outlives an unlinked tag, a deleted storage area, or a departed member; only deleting the item itself takes its trail with it.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `item_id` | VARCHAR(36) | no | FK |  | → `inventory_items.id` ON DELETE CASCADE |
| `tag_id` | VARCHAR(36) | yes | FK |  | → `inventory_nfc_tags.id` ON DELETE SET NULL |
| `action` | ENUM(`lookup`, `put_away`, `audit`, `created`, `barcode_put_away`) | no |  |  |  |
| `storage_area_id` | VARCHAR(36) | yes | FK |  | → `storage_areas.id` ON DELETE SET NULL |
| `from_storage_area_id` | VARCHAR(36) | yes | FK |  | → `storage_areas.id` ON DELETE SET NULL |
| `scanned_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `scanned_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `idx_inventory_nfc_scan_org_item_time` (`organization_id`, `item_id`, `scanned_at`)

### `inventory_nfc_tags`

**InventoryNfcTag** · `app/models/inventory.py`

> An NFC tag physically attached to an inventory item, a storage area, or an apparatus compartment on an equipment checklist. Exactly one of ``item_id`` / ``storage_area_id`` / ``check_compartment_id`` is set (enforced by ``ck_inventory_nfc_tags_one_target``). An item tag names a thing; a storage-area tag names a place, and tapping one during put-away is what moves items onto that shelf; a compartment tag names a place on a truck, and tapping one during an equipment check jumps to it. Only in use when the organization has switched NFC tracking on (see ``app/utils/inventory_nfc.py``); the table exists regardless. An item may carry several tags — one on the item, one on its case, a replacement for one that is wearing out — but a tag names exactly one item within an organization. The identifier is stored **hashed**, as it is for member ID cards (``models/nfc_tag.py``), even though an inventory tag grants nothing. The reason is the reader, not the tag: the quartermaster linking a tag holds the same phone that reads ID cards, and a member's card tapped here by mistake would otherwise leave that card's serial — which is the whole of its credential — in clear text in this table. Hashing with the same helper means that mistake leaks nothing.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `item_id` | VARCHAR(36) | yes | FK, IDX |  | → `inventory_items.id` ON DELETE CASCADE |
| `storage_area_id` | VARCHAR(36) | yes | FK, IDX |  | → `storage_areas.id` ON DELETE CASCADE |
| `check_compartment_id` | VARCHAR(36) | yes | FK, IDX |  | → `check_template_compartments.id` ON DELETE CASCADE |
| `uid_hash` | VARCHAR(64) | no |  |  |  |
| `uid_preview` | VARCHAR(8) | no |  |  |  |
| `credential_type` | ENUM(`serial`, `written`) | no |  | `serial` |  |
| `label` | VARCHAR(100) | yes |  |  |  |
| `status` | ENUM(`active`, `lost`) | no |  | `active` |  |
| `linked_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `linked_at` | DATETIME | no |  | `now()` |  |
| `created_at` | DATETIME | no |  | `now()` |  |
| `updated_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `idx_inventory_nfc_tag_org_item` (`organization_id`, `item_id`)
- `ix_inventory_nfc_tags_check_compartment_id` (`check_compartment_id`)
- `ix_inventory_nfc_tags_item_id` (`item_id`)
- `ix_inventory_nfc_tags_organization_id` (`organization_id`)
- `ix_inventory_nfc_tags_storage_area_id` (`storage_area_id`)

**Constraints**

- CHECK `ck_inventory_nfc_tags_one_target`: `(item_id IS NOT NULL AND storage_area_id IS NULL AND check_compartment_id IS NULL) OR (item_id IS NULL AND storage_area_id IS NOT NULL AND check_compartment_id IS NULL) OR (item_id IS NULL AND storage_area_id IS NULL AND check_compartment_id IS NOT NULL)`
- UNIQUE `uq_inventory_nfc_tag_org_uid` (`organization_id`, `uid_hash`)

### `inventory_notification_queue`

**InventoryNotificationQueue** · `app/models/inventory.py`

> Queues inventory change events for delayed, consolidated email notifications. A scheduled task processes records older than 1 hour, groups them per member, nets out offsetting actions (e.g. issue + return of the same item cancel out), and sends a single email per member summarising the net changes.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `user_id` | VARCHAR(36) | no | FK |  | → `users.id` ON DELETE CASCADE |
| `action_type` | ENUM(`assigned`, `unassigned`, `issued`, `returned`, `checked_out`, `checked_in`, `retired`) | no |  |  |  |
| `item_id` | VARCHAR(36) | yes | FK |  | → `inventory_items.id` ON DELETE SET NULL |
| `item_name` | VARCHAR(255) | no |  |  |  |
| `item_serial_number` | VARCHAR(255) | yes |  |  |  |
| `item_asset_tag` | VARCHAR(255) | yes |  |  |  |
| `quantity` | INTEGER | no |  | `1` |  |
| `performed_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE RESTRICT |
| `processed` | BOOL | no | IDX | `0` |  |
| `processed_at` | DATETIME | yes |  |  |  |
| `attempt_count` | INTEGER | no |  | `0` |  |
| `last_attempt_at` | DATETIME | yes |  |  |  |
| `created_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `idx_inv_notif_queue_org_user` (`organization_id`, `user_id`)
- `idx_inv_notif_queue_pending` (`processed`, `created_at`)

### `inventory_stock_requests`

**InventoryStockRequest** · `app/models/inventory.py`

> The client's key for one stock change, so a resend applies it once. A delivery, a pool issue or a partial return whose answer was lost is sent again with the same key, and the unique constraint is what stops the second one from moving stock (owner decision INV2-13; the shape ReorderReceipt gives a reorder's receipts). Committed with the change itself, so a request that was refused leaves no row and can be corrected and resent.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK |  | → `organizations.id` ON DELETE CASCADE |
| `kind` | VARCHAR(20) | no |  |  |  |
| `idempotency_key` | VARCHAR(100) | no |  |  |  |
| `target_id` | VARCHAR(36) | yes |  |  |  |
| `result_ids` | JSON | yes |  |  |  |
| `created_at` | DATETIME | no |  | `now()` |  |

**Constraints**

- UNIQUE `uq_inventory_stock_request_key` (`organization_id`, `kind`, `idempotency_key`)

### `inventory_vendor_contacts`

**InventoryVendorContact** · `app/models/inventory.py`

> A named person at a vendor — sales rep, service desk, accounts receivable. Separate from the vendor row because departments deal with more than one person at the same company, and the rep who quotes turnout gear is not the number to call about a warranty claim.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `vendor_id` | VARCHAR(36) | no | FK, IDX |  | → `inventory_vendors.id` ON DELETE CASCADE |
| `name` | VARCHAR(255) | no |  |  |  |
| `title` | VARCHAR(150) | yes |  |  |  |
| `email` | TEXT | yes |  |  |  |
| `phone` | TEXT | yes |  |  |  |
| `phone_extension` | VARCHAR(20) | yes |  |  |  |
| `notes` | TEXT | yes |  |  |  |
| `is_primary` | BOOL | no |  | `0` |  |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `idx_inventory_vendor_contacts_org_vendor` (`organization_id`, `vendor_id`)
- `ix_inventory_vendor_contacts_vendor_id` (`vendor_id`)

### `inventory_vendors`

**InventoryVendor** · `app/models/inventory.py`

> Vendor model A supplier the department buys equipment from. Items, reorder requests and purchase history point here instead of repeating a hand-typed company name, so "who did we buy this from, and who do we call about it" has one answer per organization rather than one per record. Company-level contact details (main line, orders inbox, remit-to address) live on this row; named people at the vendor live in :class:`InventoryVendorContact`.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `name` | VARCHAR(255) | no |  |  |  |
| `account_number` | VARCHAR(100) | yes |  |  |  |
| `website` | VARCHAR(255) | yes |  |  |  |
| `phone` | VARCHAR(50) | yes |  |  |  |
| `email` | VARCHAR(255) | yes |  |  |  |
| `fax` | VARCHAR(50) | yes |  |  |  |
| `address_line1` | VARCHAR(255) | yes |  |  |  |
| `address_line2` | VARCHAR(255) | yes |  |  |  |
| `city` | VARCHAR(100) | yes |  |  |  |
| `state` | VARCHAR(100) | yes |  |  |  |
| `postal_code` | VARCHAR(20) | yes |  |  |  |
| `country` | VARCHAR(100) | yes |  |  |  |
| `payment_terms` | VARCHAR(100) | yes |  |  |  |
| `notes` | TEXT | yes |  |  |  |
| `is_preferred` | BOOL | no |  | `0` |  |
| `is_active` | BOOL | no | IDX | `1` |  |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |

**Indexes**

- `idx_inventory_vendors_org_active` (`organization_id`, `is_active`)
- `ix_inventory_vendors_is_active` (`is_active`)

**Constraints**

- UNIQUE `uq_inventory_vendor_org_name` (`organization_id`, `name`)

### `inventory_write_offs`

**WriteOffRequest** · `app/models/inventory.py`

> Write-Off Request model When an inventory item is lost, damaged beyond repair, or otherwise needs to be removed from active inventory, a write-off request is created. Items above a configurable value threshold require supervisor approval before the write-off is finalized. Lower-value items may be auto-approved by quartermasters.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `item_id` | VARCHAR(36) | yes | FK, IDX |  | → `inventory_items.id` ON DELETE SET NULL |
| `item_name` | VARCHAR(255) | no |  |  |  |
| `item_serial_number` | VARCHAR(255) | yes |  |  |  |
| `item_asset_tag` | VARCHAR(255) | yes |  |  |  |
| `item_value` | NUMERIC(10, 2) | yes |  |  |  |
| `reason` | ENUM(`lost`, `damaged_beyond_repair`, `obsolete`, `stolen`, `other`) | no |  | `'lost'` |  |
| `description` | TEXT | no |  |  |  |
| `status` | ENUM(`pending`, `approved`, `denied`) | no | IDX | `pending` |  |
| `requested_by` | VARCHAR(36) | no | FK |  | → `users.id` ON DELETE RESTRICT |
| `reviewed_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `reviewed_at` | DATETIME | yes |  |  |  |
| `review_notes` | TEXT | yes |  |  |  |
| `clearance_id` | VARCHAR(36) | yes | FK |  | → `departure_clearances.id` ON DELETE SET NULL |
| `clearance_item_id` | VARCHAR(36) | yes |  |  |  |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `idx_write_off_item` (`item_id`)
- `idx_write_off_org_status` (`organization_id`, `status`)
- `ix_inventory_write_offs_status` (`status`)

### `issuance_allowances`

**IssuanceAllowance** · `app/models/inventory.py`

> Issuance Allowance model Defines how many units of a given category each member (by role or rank) can be issued per period. E.g. "Each firefighter gets 3 polo shirts per year."

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK |  | → `organizations.id` ON DELETE CASCADE |
| `category_id` | VARCHAR(36) | no | FK, IDX |  | → `inventory_categories.id` ON DELETE CASCADE |
| `role_id` | VARCHAR(36) | yes | FK |  | → `positions.id` ON DELETE CASCADE |
| `max_quantity` | INTEGER | no |  |  |  |
| `period_type` | VARCHAR(20) | yes |  | `'annual'` |  |
| `is_active` | BOOL | yes |  | `True` |  |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE RESTRICT |

**Indexes**

- `ix_issuance_allowances_category_id` (`category_id`)

**Constraints**

- UNIQUE `uq_allowance_org_cat_role` (`organization_id`, `category_id`, `role_id`)

### `item_assignments`

**ItemAssignment** · `app/models/inventory.py`

> Item Assignment model Tracks history of permanent assignments (who has had which items over time).

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `item_id` | VARCHAR(36) | no | FK, IDX |  | → `inventory_items.id` ON DELETE CASCADE |
| `user_id` | VARCHAR(36) | no | FK, IDX |  | → `users.id` ON DELETE CASCADE |
| `assignment_type` | ENUM(`permanent`, `temporary`) | no |  | `permanent` |  |
| `assigned_date` | DATETIME | no |  | `now()` |  |
| `returned_date` | DATETIME | yes |  |  |  |
| `expected_return_date` | DATETIME | yes |  |  |  |
| `assigned_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE RESTRICT |
| `returned_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE RESTRICT |
| `assignment_reason` | TEXT | yes |  |  |  |
| `return_condition` | ENUM(`excellent`, `good`, `fair`, `poor`, `damaged`, `out_of_service`, `retired`) | yes |  |  |  |
| `return_notes` | TEXT | yes |  |  |  |
| `is_active` | BOOL | no | IDX | `1` |  |
| `created_at` | DATETIME | no |  | `now()` |  |
| `updated_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `idx_item_assignments_item_active` (`item_id`, `is_active`)
- `idx_item_assignments_org_active` (`organization_id`, `is_active`)
- `idx_item_assignments_org_item` (`organization_id`, `item_id`)
- `idx_item_assignments_org_user` (`organization_id`, `user_id`)
- `ix_item_assignments_is_active` (`is_active`)
- `ix_item_assignments_user_id` (`user_id`)

### `item_issuances`

**ItemIssuance** · `app/models/inventory.py`

> Item Issuance model Tracks units issued from a pool-tracked inventory item. For example: "Dept T-Shirt (Medium)" has quantity=20; issuing 1 to a member creates an ItemIssuance, decrements the pool's quantity, and increments quantity_issued. Returning reverses the operation.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `item_id` | VARCHAR(36) | no | FK, IDX |  | → `inventory_items.id` ON DELETE CASCADE |
| `user_id` | VARCHAR(36) | no | FK, IDX |  | → `users.id` ON DELETE CASCADE |
| `quantity_issued` | INTEGER | no |  | `1` |  |
| `issued_at` | DATETIME | no |  | `now()` |  |
| `returned_at` | DATETIME | yes |  |  |  |
| `issued_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE RESTRICT |
| `returned_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE RESTRICT |
| `issue_reason` | TEXT | yes |  |  |  |
| `return_condition` | ENUM(`excellent`, `good`, `fair`, `poor`, `damaged`, `out_of_service`, `retired`) | yes |  |  |  |
| `return_notes` | TEXT | yes |  |  |  |
| `is_returned` | BOOL | no | IDX | `0` |  |
| `unit_cost_at_issuance` | NUMERIC(10, 2) | yes |  |  |  |
| `lot_allocations` | JSON | yes |  |  |  |
| `charge_status` | ENUM(`none`, `pending`, `charged`, `waived`) | yes |  | `none` |  |
| `charge_amount` | NUMERIC(10, 2) | yes |  |  |  |
| `created_at` | DATETIME | no |  | `now()` |  |
| `updated_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `idx_item_issuances_org_item` (`organization_id`, `item_id`)
- `idx_item_issuances_org_returned` (`organization_id`, `is_returned`)
- `idx_item_issuances_org_user` (`organization_id`, `user_id`)
- `ix_item_issuances_is_returned` (`is_returned`)
- `ix_item_issuances_item_id` (`item_id`)
- `ix_item_issuances_user_id` (`user_id`)

### `item_variant_groups`

**ItemVariantGroup** · `app/models/inventory.py`

> Groups pool items that are size/color/style variants of the same logical product. E.g., "Dept T-Shirt" groups all size/color combos. Quartermasters manage one group instead of hunting through a flat list.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `name` | VARCHAR(255) | no |  |  |  |
| `description` | TEXT | yes |  |  |  |
| `category_id` | VARCHAR(36) | yes | FK |  | → `inventory_categories.id` ON DELETE SET NULL |
| `base_price` | NUMERIC(10, 2) | yes |  |  |  |
| `base_replacement_cost` | NUMERIC(10, 2) | yes |  |  |  |
| `unit_of_measure` | VARCHAR(50) | yes |  |  |  |
| `active` | BOOL | no | IDX | `1` |  |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE RESTRICT |

**Indexes**

- `idx_variant_groups_org_active` (`organization_id`, `active`)
- `ix_item_variant_groups_active` (`active`)

### `maintenance_records`

**MaintenanceRecord** · `app/models/inventory.py`

> Maintenance Record model Tracks inspections, repairs, cleaning, and other maintenance activities.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `item_id` | VARCHAR(36) | no | FK, IDX |  | → `inventory_items.id` ON DELETE CASCADE |
| `maintenance_type` | ENUM(`inspection`, `repair`, `cleaning`, `testing`, `calibration`, `replacement`, `preventive`, `routine_inspection`, `advanced_inspection`, `independent_inspection`, `advanced_cleaning`, `decontamination`) | no |  |  |  |
| `scheduled_date` | DATE | yes | IDX |  |  |
| `completed_date` | DATE | yes | IDX |  |  |
| `next_due_date` | DATE | yes | IDX |  |  |
| `performed_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE RESTRICT |
| `vendor_name` | VARCHAR(255) | yes |  |  |  |
| `cost` | NUMERIC(10, 2) | yes |  |  |  |
| `condition_before` | ENUM(`excellent`, `good`, `fair`, `poor`, `damaged`, `out_of_service`, `retired`) | yes |  |  |  |
| `condition_after` | ENUM(`excellent`, `good`, `fair`, `poor`, `damaged`, `out_of_service`, `retired`) | yes |  |  |  |
| `description` | TEXT | yes |  |  |  |
| `parts_replaced` | JSON | yes |  |  |  |
| `parts_cost` | NUMERIC(10, 2) | yes |  |  |  |
| `labor_hours` | FLOAT | yes |  |  |  |
| `passed` | BOOL | yes |  |  |  |
| `notes` | TEXT | yes |  |  |  |
| `issues_found` | JSON | yes |  |  |  |
| `attachments` | JSON | yes |  |  |  |
| `is_completed` | BOOL | no | IDX | `0` |  |
| `created_at` | DATETIME | no |  | `now()` |  |
| `updated_at` | DATETIME | no |  | `now()` |  |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE RESTRICT |

**Indexes**

- `idx_maintenance_records_org_completed` (`organization_id`, `is_completed`)
- `idx_maintenance_records_org_item` (`organization_id`, `item_id`)
- `idx_maintenance_records_org_next_due` (`organization_id`, `next_due_date`)
- `idx_maintenance_records_org_scheduled` (`organization_id`, `scheduled_date`)
- `ix_maintenance_records_completed_date` (`completed_date`)
- `ix_maintenance_records_is_completed` (`is_completed`)
- `ix_maintenance_records_item_id` (`item_id`)
- `ix_maintenance_records_next_due_date` (`next_due_date`)
- `ix_maintenance_records_scheduled_date` (`scheduled_date`)

### `member_size_preferences`

**MemberSizePreferences** · `app/models/inventory.py`

> Stores a member's preferred sizes for different garment types. When issuing items, the system auto-suggests the correct size variant based on the member's preferences.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `user_id` | VARCHAR(36) | no | FK, UQ, UQ-IDX |  | → `users.id` ON DELETE CASCADE |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `shirt_size` | VARCHAR(20) | yes |  |  |  |
| `shirt_style` | VARCHAR(30) | yes |  |  |  |
| `garment_fit` | VARCHAR(20) | yes |  |  |  |
| `pant_waist` | VARCHAR(10) | yes |  |  |  |
| `pant_inseam` | VARCHAR(10) | yes |  |  |  |
| `jacket_size` | VARCHAR(20) | yes |  |  |  |
| `boot_size` | VARCHAR(10) | yes |  |  |  |
| `boot_width` | VARCHAR(10) | yes |  |  |  |
| `glove_size` | VARCHAR(10) | yes |  |  |  |
| `hat_size` | VARCHAR(10) | yes |  |  |  |
| `custom_sizes` | JSON | yes |  |  |  |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `idx_member_sizes_org` (`organization_id`)
- UNIQUE `ix_member_size_preferences_user_id` (`user_id`)

### `nfpa_exposure_records`

**NFPAExposureRecord** · `app/models/inventory.py`

> Tracks hazardous exposure events for NFPA-tracked PPE items. NFPA 1851 §6.2 requires recording exposure events (fire, hazmat, bloodborne pathogen) so that appropriate cleaning and inspection can be performed.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `item_id` | VARCHAR(36) | no | FK, IDX |  | → `inventory_items.id` ON DELETE CASCADE |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `exposure_type` | ENUM(`structure_fire`, `vehicle_fire`, `wildland_fire`, `hazmat`, `bloodborne_pathogen`, `chemical`, `smoke`, `other`) | no |  |  |  |
| `exposure_date` | DATE | no |  |  |  |
| `incident_number` | VARCHAR(100) | yes |  |  |  |
| `description` | TEXT | yes |  |  |  |
| `decon_required` | BOOL | no |  | `0` |  |
| `decon_completed` | BOOL | no |  | `0` |  |
| `decon_completed_date` | DATE | yes |  |  |  |
| `decon_method` | VARCHAR(255) | yes |  |  |  |
| `user_id` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE RESTRICT |

**Indexes**

- `idx_nfpa_exposure_org_date` (`organization_id`, `exposure_date`)
- `idx_nfpa_exposure_org_item` (`organization_id`, `item_id`)
- `ix_nfpa_exposure_records_item_id` (`item_id`)

### `nfpa_inspection_details`

**NFPAInspectionDetail** · `app/models/inventory.py`

> NFPA-specific inspection fields extending a MaintenanceRecord. When a maintenance record is created for an NFPA-tracked item with maintenance_type in (inspection, routine_inspection, advanced_inspection, independent_inspection), this record stores the structured pass/fail results required by NFPA 1851 Chapters 6-8.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `maintenance_record_id` | VARCHAR(36) | no | FK, UQ, UQ-IDX |  | → `maintenance_records.id` ON DELETE CASCADE |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `inspection_level` | ENUM(`routine`, `advanced`, `independent`) | no |  |  |  |
| `thermal_damage` | BOOL | yes |  |  |  |
| `moisture_barrier` | BOOL | yes |  |  |  |
| `seam_integrity` | BOOL | yes |  |  |  |
| `reflective_trim` | BOOL | yes |  |  |  |
| `closure_systems` | BOOL | yes |  |  |  |
| `liner_integrity` | BOOL | yes |  |  |  |
| `contamination_level` | ENUM(`none`, `light`, `moderate`, `heavy`, `gross`) | yes |  |  |  |
| `facepiece_seal` | BOOL | yes |  |  |  |
| `regulator_function` | BOOL | yes |  |  |  |
| `cylinder_pressure` | FLOAT | yes |  |  |  |
| `low_air_alarm` | BOOL | yes |  |  |  |
| `recommendation` | ENUM(`pass`, `repair`, `advanced_cleaning`, `retire`) | yes |  |  |  |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `idx_nfpa_inspection_org_level` (`organization_id`, `inspection_level`)
- UNIQUE `ix_nfpa_inspection_details_maintenance_record_id` (`maintenance_record_id`)

### `nfpa_item_compliance`

**NFPAItemCompliance** · `app/models/inventory.py`

> NFPA 1851/1852 compliance record for PPE and SCBA items. Stores lifecycle dates, ensemble grouping, and SCBA-specific fields required by NFPA standards. One-to-one with InventoryItem; only created when the item's category has nfpa_tracking_enabled = True.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `item_id` | VARCHAR(36) | no | FK, UQ, UQ-IDX |  | → `inventory_items.id` ON DELETE CASCADE |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `manufacture_date` | DATE | yes |  |  |  |
| `first_in_service_date` | DATE | yes |  |  |  |
| `expected_retirement_date` | DATE | yes |  |  |  |
| `retirement_reason` | VARCHAR(255) | yes |  |  |  |
| `is_retired_by_age` | BOOL | no |  | `0` |  |
| `ensemble_id` | VARCHAR(36) | yes | IDX |  |  |
| `ensemble_role` | VARCHAR(50) | yes |  |  |  |
| `cylinder_manufacture_date` | DATE | yes |  |  |  |
| `cylinder_expiration_date` | DATE | yes |  |  |  |
| `hydrostatic_test_date` | DATE | yes |  |  |  |
| `hydrostatic_test_due` | DATE | yes |  |  |  |
| `flow_test_date` | DATE | yes |  |  |  |
| `flow_test_due` | DATE | yes |  |  |  |
| `contamination_level` | ENUM(`none`, `light`, `moderate`, `heavy`, `gross`) | yes |  | `'none'` |  |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE RESTRICT |

**Indexes**

- `idx_nfpa_compliance_ensemble` (`organization_id`, `ensemble_id`)
- `idx_nfpa_compliance_retirement` (`organization_id`, `expected_retirement_date`)
- `ix_nfpa_item_compliance_ensemble_id` (`ensemble_id`)
- UNIQUE `ix_nfpa_item_compliance_item_id` (`item_id`)

### `property_return_reminders`

**PropertyReturnReminder** · `app/models/inventory.py`

> Tracks which property-return reminder notices have been sent to dropped members so we don't send duplicates.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `user_id` | VARCHAR(36) | no | FK, IDX |  | → `users.id` ON DELETE CASCADE |
| `reminder_type` | VARCHAR(20) | no |  |  |  |
| `items_outstanding` | INTEGER | no |  | `0` |  |
| `total_value_outstanding` | NUMERIC(10, 2) | no |  | `0` |  |
| `sent_to_member` | BOOL | no |  | `1` |  |
| `sent_to_admin` | BOOL | no |  | `1` |  |
| `sent_at` | DATETIME | yes |  | `now()` |  |
| `created_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `idx_prop_reminder_org_user` (`organization_id`, `user_id`)
- `idx_prop_reminder_type` (`user_id`, `reminder_type`)

### `reorder_receipts`

**ReorderReceipt** · `app/models/inventory.py`

> Immutable receipt history; one client receipt key may affect stock once.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `reorder_request_id` | VARCHAR(36) | no | FK, IDX |  | → `reorder_requests.id` ON DELETE CASCADE |
| `inventory_lot_id` | VARCHAR(36) | no | FK |  | → `inventory_lots.id` ON DELETE RESTRICT |
| `idempotency_key` | VARCHAR(100) | no |  |  |  |
| `quantity` | INTEGER | no |  |  |  |
| `unit_cost` | NUMERIC(10, 2) | yes |  |  |  |
| `storage_location` | VARCHAR(255) | yes |  |  |  |
| `received_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `received_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_reorder_receipts_org` (`organization_id`, `received_at`)
- `ix_reorder_receipts_request` (`reorder_request_id`)

**Constraints**

- UNIQUE `uq_reorder_receipt_key` (`reorder_request_id`, `idempotency_key`)

### `reorder_requests`

**ReorderRequest** · `app/models/inventory.py`

> Tracks reorder requests for inventory items that have dropped below their reorder point or low stock threshold. Admins/quartermasters create requests, track ordering status, and record receipt of goods.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `item_id` | VARCHAR(36) | yes | FK, IDX |  | → `inventory_items.id` ON DELETE SET NULL |
| `category_id` | VARCHAR(36) | yes | FK |  | → `inventory_categories.id` ON DELETE SET NULL |
| `item_name` | VARCHAR(255) | no |  |  |  |
| `quantity_requested` | INTEGER | no |  | `1` |  |
| `quantity_received` | INTEGER | no |  | `0` |  |
| `version` | INTEGER | no |  | `1` |  |
| `vendor` | VARCHAR(255) | yes |  |  |  |
| `vendor_contact` | VARCHAR(255) | yes |  |  |  |
| `vendor_id` | VARCHAR(36) | yes | FK, IDX |  | → `inventory_vendors.id` ON DELETE SET NULL |
| `estimated_unit_cost` | NUMERIC(10, 2) | yes |  |  |  |
| `actual_unit_cost` | NUMERIC(10, 2) | yes |  |  |  |
| `purchase_order_number` | VARCHAR(255) | yes |  |  |  |
| `expected_delivery_date` | DATE | yes |  |  |  |
| `status` | ENUM(`pending`, `approved`, `ordered`, `partially_received`, `received`, `cancelled`) | no | IDX | `pending` |  |
| `urgency` | ENUM(`low`, `normal`, `high`, `critical`) | no |  | `normal` |  |
| `notes` | TEXT | yes |  |  |  |
| `requested_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `approved_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `approved_at` | DATETIME | yes |  |  |  |
| `ordered_at` | DATETIME | yes |  |  |  |
| `received_at` | DATETIME | yes |  |  |  |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `idx_reorder_item` (`item_id`)
- `idx_reorder_org_status` (`organization_id`, `status`)
- `ix_reorder_requests_status` (`status`)
- `ix_reorder_requests_vendor_id` (`vendor_id`)

### `return_requests`

**ReturnRequest** · `app/models/inventory.py`

> Member-initiated return request. Members notify the quartermaster that they intend to return equipment. Only a quartermaster recording physical receipt can close the holding; the member's report remains alongside the independent inspection.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `requester_id` | VARCHAR(36) | no | FK, IDX |  | → `users.id` ON DELETE CASCADE |
| `return_type` | ENUM(`assignment`, `issuance`, `checkout`) | no |  |  |  |
| `item_id` | VARCHAR(36) | no | FK |  | → `inventory_items.id` ON DELETE CASCADE |
| `item_name` | VARCHAR(255) | no |  |  |  |
| `assignment_id` | VARCHAR(36) | yes | FK |  | → `item_assignments.id` ON DELETE SET NULL |
| `issuance_id` | VARCHAR(36) | yes | FK |  | → `item_issuances.id` ON DELETE SET NULL |
| `checkout_id` | VARCHAR(36) | yes | FK |  | → `checkout_records.id` ON DELETE SET NULL |
| `quantity_returning` | INTEGER | no |  | `1` |  |
| `reported_condition` | ENUM(`excellent`, `good`, `fair`, `poor`, `damaged`, `out_of_service`, `retired`) | no |  | `'good'` |  |
| `member_notes` | TEXT | yes |  |  |  |
| `status` | ENUM(`requested`, `received`, `inspected`, `denied`, `completed`) | no | IDX | `'requested'` |  |
| `reviewed_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `reviewed_at` | DATETIME | yes |  |  |  |
| `review_notes` | TEXT | yes |  |  |  |
| `observed_condition` | ENUM(`excellent`, `good`, `fair`, `poor`, `damaged`, `out_of_service`, `retired`) | yes |  |  |  |
| `verified_identifier` | VARCHAR(255) | yes |  |  |  |
| `received_quantity` | INTEGER | yes |  |  |  |
| `follow_up_type` | VARCHAR(32) | yes |  |  |  |
| `follow_up_id` | VARCHAR(36) | yes |  |  |  |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `idx_return_requests_org_status` (`organization_id`, `status`)
- `idx_return_requests_requester` (`requester_id`, `status`)
- `ix_return_requests_status` (`status`)

### `storage_areas`

**StorageArea** · `app/models/inventory.py`

> Storage Area model Provides structured storage location hierarchy within rooms/locations. Hierarchy: Room (Location) → Storage Area → Rack/Closet → Shelf → Box Each storage area can have a parent, enabling flexible nesting: - A rack belongs to a room (via location_id) - A shelf belongs to a rack (via parent_id) - A box belongs to a shelf (via parent_id) or directly to a room

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `name` | VARCHAR(255) | no |  |  |  |
| `label` | VARCHAR(100) | yes |  |  |  |
| `description` | TEXT | yes |  |  |  |
| `storage_type` | ENUM(`rack`, `shelf`, `box`, `cabinet`, `drawer`, `bin`, `other`) | no |  |  |  |
| `parent_id` | VARCHAR(36) | yes | FK, IDX |  | → `storage_areas.id` ON DELETE CASCADE |
| `location_id` | VARCHAR(36) | yes | FK, IDX |  | → `locations.id` ON DELETE SET NULL |
| `barcode` | VARCHAR(255) | yes |  |  |  |
| `audit_frequency` | ENUM(`weekly`, `monthly`, `quarterly`, `yearly`) | yes |  |  |  |
| `sort_order` | INTEGER | yes |  | `0` |  |
| `is_active` | BOOL | yes | IDX | `True` |  |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE RESTRICT |

**Indexes**

- `idx_storage_areas_location` (`location_id`)
- `idx_storage_areas_org` (`organization_id`)
- `idx_storage_areas_parent` (`parent_id`)
- `ix_storage_areas_is_active` (`is_active`)

## Inventory_Stock_Movement

### `inventory_stock_movements`

**InventoryStockMovement** · `app/models/inventory_stock_movement.py`

> One change to one on-hand count. ``lot_id`` is NULL when the count is the item's own. It carries no foreign key, and ``lot_number`` is copied, so the trail of a deleted lot still names it. ``member_id`` is the member stock was issued to or came back from; ``actor_id`` is who made the change. Both are SET NULL, so deleting a member keeps the counts.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `item_id` | VARCHAR(36) | no | FK |  | → `inventory_items.id` ON DELETE CASCADE |
| `lot_id` | VARCHAR(36) | yes |  |  |  |
| `lot_number` | VARCHAR(100) | yes |  |  |  |
| `reason` | VARCHAR(30) | no |  |  |  |
| `quantity_before` | INTEGER | no |  |  |  |
| `quantity_after` | INTEGER | no |  |  |  |
| `member_id` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `actor_id` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `detail` | VARCHAR(255) | yes |  |  |  |
| `moved_at` | DATETIME(6) | no |  |  |  |

**Indexes**

- `ix_inventory_stock_movements_org_item_moved` (`organization_id`, `item_id`, `moved_at`)

## Knowledge_Test

### `knowledge_question_banks`

**KnowledgeQuestionBank** · `app/models/knowledge_test.py`

> A standalone, reusable set of questions any test may draw from.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `name` | VARCHAR(255) | no |  |  |  |
| `description` | TEXT | yes |  |  |  |
| `active` | BOOL | no |  | `True` |  |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `ix_knowledge_question_banks_organization_id` (`organization_id`)

### `knowledge_test_attempt_requirements`

**KnowledgeTestAttemptRequirement** · `app/models/knowledge_test.py`

> The requirements an attempt counts toward, frozen when it starts.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `attempt_id` | VARCHAR(36) | no | FK |  | → `knowledge_test_attempts.id` ON DELETE CASCADE |
| `requirement_id` | VARCHAR(36) | no | FK, IDX |  | → `training_requirements.id` ON DELETE CASCADE |
| `passing_score` | FLOAT | yes |  |  |  |

**Indexes**

- `ix_knowledge_test_attempt_requirements_organization_id` (`organization_id`)
- `ix_knowledge_test_attempt_requirements_requirement_id` (`requirement_id`)

**Constraints**

- UNIQUE `uq_knowledge_attempt_requirement` (`attempt_id`, `requirement_id`)

### `knowledge_test_attempts`

**KnowledgeTestAttempt** · `app/models/knowledge_test.py`

> One member's sitting of a test.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `test_id` | VARCHAR(36) | no | FK, IDX |  | → `knowledge_tests.id` ON DELETE CASCADE |
| `user_id` | VARCHAR(36) | no | FK, IDX |  | → `users.id` ON DELETE CASCADE |
| `status` | VARCHAR(20) | no |  | `'in_progress'` |  |
| `attempt_number` | INTEGER | no |  | `1` |  |
| `started_at` | DATETIME | no |  |  |  |
| `expires_at` | DATETIME | yes |  |  |  |
| `submitted_at` | DATETIME | yes |  |  |  |
| `questions_snapshot` | JSON | no |  |  |  |
| `answers` | JSON | yes |  |  |  |
| `question_results` | JSON | yes |  |  |  |
| `score` | FLOAT | yes |  |  |  |
| `points_earned` | FLOAT | yes |  |  |  |
| `points_possible` | FLOAT | yes |  |  |  |
| `passed` | BOOL | yes |  |  |  |
| `passing_score` | FLOAT | no |  |  |  |
| `show_correct_answers` | BOOL | no |  | `False` |  |
| `leave_limit` | INTEGER | yes |  |  |  |
| `leaves` | JSON | yes |  |  |  |
| `ended_by_leaving` | BOOL | no |  | `0` |  |
| `credited` | BOOL | no |  | `False` |  |
| `credit_note` | VARCHAR(500) | yes |  |  |  |
| `reviewed_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `reviewed_at` | DATETIME | yes |  |  |  |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `idx_knowledge_attempt_org_status` (`organization_id`, `status`)
- `idx_knowledge_attempt_test_user` (`test_id`, `user_id`, `status`)
- `idx_knowledge_attempt_user` (`user_id`)
- `ix_knowledge_test_attempts_organization_id` (`organization_id`)

### `knowledge_test_bank_links`

**KnowledgeTestBankLink** · `app/models/knowledge_test.py`

> A test drawing from a standalone bank.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `test_id` | VARCHAR(36) | no | FK |  | → `knowledge_tests.id` ON DELETE CASCADE |
| `bank_id` | VARCHAR(36) | no | FK, IDX |  | → `knowledge_question_banks.id` ON DELETE CASCADE |
| `sort_order` | INTEGER | no |  | `0` |  |
| `created_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `ix_knowledge_test_bank_links_bank_id` (`bank_id`)
- `ix_knowledge_test_bank_links_organization_id` (`organization_id`)

**Constraints**

- UNIQUE `uq_knowledge_test_bank` (`test_id`, `bank_id`)

### `knowledge_test_draw_rules`

**KnowledgeTestDrawRule** · `app/models/knowledge_test.py`

> Draw ``count`` random units matching the filters onto every paper. Filters left null match anything; ``category_id`` and ``question_type`` together slice by both (e.g. 3 HazMat numeric questions). Rules are applied in ``sort_order``, each drawing from units no earlier rule took.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `test_id` | VARCHAR(36) | no | FK, IDX |  | → `knowledge_tests.id` ON DELETE CASCADE |
| `bank_id` | VARCHAR(36) | yes | FK |  | → `knowledge_question_banks.id` ON DELETE CASCADE |
| `category_id` | VARCHAR(36) | yes | FK |  | → `knowledge_topic_categories.id` ON DELETE CASCADE |
| `question_type` | VARCHAR(20) | yes |  |  |  |
| `count` | INTEGER | no |  |  |  |
| `sort_order` | INTEGER | no |  | `0` |  |
| `created_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `ix_knowledge_test_draw_rules_organization_id` (`organization_id`)
- `ix_knowledge_test_draw_rules_test_id` (`test_id`)

### `knowledge_test_evidence`

**KnowledgeTestEvidence** · `app/models/knowledge_test.py`

> A file a member uploaded as the answer to a ``file_upload`` question. Stored through ``FileStorageService`` in the training-records area under the attempt's directory, and listed by ``upload_relocation`` so erasure, relocation and orphan sweeps see it. Graded by an officer.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `attempt_id` | VARCHAR(36) | no | FK, IDX |  | → `knowledge_test_attempts.id` ON DELETE CASCADE |
| `question_id` | VARCHAR(36) | no |  |  |  |
| `user_id` | VARCHAR(36) | no | FK |  | → `users.id` ON DELETE CASCADE |
| `file_path` | VARCHAR(500) | no |  |  |  |
| `file_name` | VARCHAR(255) | no |  |  |  |
| `content_type` | VARCHAR(100) | no |  |  |  |
| `file_size` | INTEGER | no |  |  |  |
| `created_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `ix_knowledge_test_evidence_attempt_id` (`attempt_id`)
- `ix_knowledge_test_evidence_organization_id` (`organization_id`)

### `knowledge_test_evidence_reservations`

**KnowledgeTestEvidenceReservation** · `app/models/knowledge_test.py`

> Bytes an evidence upload holds against its attempt's and department's budgets while the file is stored. The evidence row replaces it in one commit, and a failed upload removes it. One older than the endpoint's reservation lifetime is from an upload that died and no longer counts.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `attempt_id` | VARCHAR(36) | no | FK, IDX |  | → `knowledge_test_attempts.id` ON DELETE CASCADE |
| `file_size` | INTEGER | no |  |  |  |
| `created_at` | DATETIME | no |  |  |  |

**Indexes**

- `ix_knowledge_test_evidence_reservations_attempt_id` (`attempt_id`)
- `ix_knowledge_test_evidence_reservations_organization_id` (`organization_id`)

### `knowledge_test_questions`

**KnowledgeTestQuestion** · `app/models/knowledge_test.py`

> One question, owned by a test or by a standalone bank.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `test_id` | VARCHAR(36) | yes | FK, IDX |  | → `knowledge_tests.id` ON DELETE CASCADE |
| `bank_id` | VARCHAR(36) | yes | FK, IDX |  | → `knowledge_question_banks.id` ON DELETE CASCADE |
| `category_id` | VARCHAR(36) | yes | FK, IDX |  | → `knowledge_topic_categories.id` ON DELETE SET NULL |
| `scenario_id` | VARCHAR(36) | yes | FK, IDX |  | → `knowledge_test_scenarios.id` ON DELETE SET NULL |
| `scenario_position` | INTEGER | no |  | `0` |  |
| `prompt` | TEXT | no |  |  |  |
| `question_type` | VARCHAR(20) | no |  |  |  |
| `options` | JSON | no |  |  |  |
| `correct_option_ids` | JSON | no |  |  |  |
| `config` | JSON | yes |  |  |  |
| `image_url` | VARCHAR(2000) | yes |  |  |  |
| `scoring_mode` | VARCHAR(20) | yes |  |  |  |
| `locked_progression` | BOOL | no |  | `0` |  |
| `explanation` | TEXT | yes |  |  |  |
| `points` | FLOAT | no |  | `1.0` |  |
| `sort_order` | INTEGER | no |  | `0` |  |
| `active` | BOOL | no |  | `True` |  |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `ix_knowledge_test_questions_bank_id` (`bank_id`)
- `ix_knowledge_test_questions_category_id` (`category_id`)
- `ix_knowledge_test_questions_organization_id` (`organization_id`)
- `ix_knowledge_test_questions_scenario_id` (`scenario_id`)
- `ix_knowledge_test_questions_test_id` (`test_id`)

**Constraints**

- CHECK `ck_knowledge_test_questions_one_owner`: `(test_id IS NULL) <> (bank_id IS NULL)`

### `knowledge_test_requirement_links`

**KnowledgeTestRequirementLink** · `app/models/knowledge_test.py`

> A ``knowledge_test`` requirement a passed attempt at the test credits. One test may serve many requirements (and through them many pipelines), and one requirement may be met by any of several tests.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `test_id` | VARCHAR(36) | no | FK |  | → `knowledge_tests.id` ON DELETE CASCADE |
| `requirement_id` | VARCHAR(36) | no | FK, IDX |  | → `training_requirements.id` ON DELETE CASCADE |
| `sort_order` | INTEGER | no |  | `0` |  |
| `created_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `ix_knowledge_test_requirement_links_organization_id` (`organization_id`)
- `ix_knowledge_test_requirement_links_requirement_id` (`requirement_id`)

**Constraints**

- UNIQUE `uq_knowledge_test_requirement` (`test_id`, `requirement_id`)

### `knowledge_test_retake_unlocks`

**KnowledgeTestRetakeUnlock** · `app/models/knowledge_test.py`

> An officer's permission for one member to sit a test once more. Consumed by the attempt it allows (``used_by_attempt_id``). It also lifts the cooldown for that attempt; it never lifts a requirement's ``max_attempts``.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `test_id` | VARCHAR(36) | no | FK, IDX |  | → `knowledge_tests.id` ON DELETE CASCADE |
| `user_id` | VARCHAR(36) | no | FK |  | → `users.id` ON DELETE CASCADE |
| `unlocked_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `note` | VARCHAR(500) | yes |  |  |  |
| `used_by_attempt_id` | VARCHAR(36) | yes | FK |  | → `knowledge_test_attempts.id` ON DELETE SET NULL |
| `created_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `idx_knowledge_unlock_test_user` (`test_id`, `user_id`)
- `ix_knowledge_test_retake_unlocks_organization_id` (`organization_id`)

### `knowledge_test_scenarios`

**KnowledgeTestScenario** · `app/models/knowledge_test.py`

> A story or case that several questions build on, in sequence. Owned like a question: by one test or by one bank. Its questions are drawn together as one unit, kept in ``scenario_position`` order however the rest of the paper is shuffled, and with ``locked_progression`` revealed one at a time with no going back.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `test_id` | VARCHAR(36) | yes | FK, IDX |  | → `knowledge_tests.id` ON DELETE CASCADE |
| `bank_id` | VARCHAR(36) | yes | FK, IDX |  | → `knowledge_question_banks.id` ON DELETE CASCADE |
| `title` | VARCHAR(255) | no |  |  |  |
| `narrative` | TEXT | yes |  |  |  |
| `image_url` | VARCHAR(2000) | yes |  |  |  |
| `category_id` | VARCHAR(36) | yes | FK |  | → `knowledge_topic_categories.id` ON DELETE SET NULL |
| `locked_progression` | BOOL | no |  | `False` |  |
| `sort_order` | INTEGER | no |  | `0` |  |
| `active` | BOOL | no |  | `True` |  |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `ix_knowledge_test_scenarios_bank_id` (`bank_id`)
- `ix_knowledge_test_scenarios_organization_id` (`organization_id`)
- `ix_knowledge_test_scenarios_test_id` (`test_id`)

**Constraints**

- CHECK `ck_knowledge_test_scenarios_one_owner`: `(test_id IS NULL) <> (bank_id IS NULL)`

### `knowledge_tests`

**KnowledgeTest** · `app/models/knowledge_test.py`

> A test definition: its settings, sources, draw rules and retake rules.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `name` | VARCHAR(255) | no |  |  |  |
| `description` | TEXT | yes |  |  |  |
| `instructions` | TEXT | yes |  |  |  |
| `passing_score` | FLOAT | yes |  |  |  |
| `time_limit_minutes` | INTEGER | yes |  |  |  |
| `question_count` | INTEGER | yes |  |  |  |
| `shuffle_questions` | BOOL | no |  | `True` |  |
| `show_correct_answers` | BOOL | no |  | `False` |  |
| `scoring_mode` | VARCHAR(20) | no |  | `all_or_nothing` |  |
| `retake_fresh_draw` | BOOL | no |  | `1` |  |
| `retake_cooldown_hours` | INTEGER | yes |  |  |  |
| `retake_requires_unlock` | BOOL | no |  | `0` |  |
| `leave_limit` | INTEGER | yes |  |  |  |
| `status` | VARCHAR(20) | no |  | `'draft'` |  |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `idx_knowledge_test_org_status` (`organization_id`, `status`)
- `ix_knowledge_tests_organization_id` (`organization_id`)

### `knowledge_topic_categories`

**KnowledgeTopicCategory** · `app/models/knowledge_test.py`

> A department's own topic label (HazMat, EMS, ...) for draw quotas.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `name` | VARCHAR(100) | no |  |  |  |
| `description` | TEXT | yes |  |  |  |
| `active` | BOOL | no |  | `True` |  |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `ix_knowledge_topic_categories_organization_id` (`organization_id`)

**Constraints**

- UNIQUE `uq_knowledge_topic_name` (`organization_id`, `name`)

## Label_Printer

### `label_printers`

**LabelPrinter** · `app/models/label_printer.py`

> A ZPL-capable network label printer belonging to an organization.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `name` | VARCHAR(100) | no |  |  |  |
| `location` | VARCHAR(200) | yes |  |  |  |
| `language` | VARCHAR(20) | no |  | `'zpl'` |  |
| `host` | VARCHAR(255) | no |  |  |  |
| `port` | INTEGER | no |  | `9100` |  |
| `dpi` | INTEGER | no |  | `203` |  |
| `label_format` | VARCHAR(50) | no |  | `'zebra_2x1'` |  |
| `custom_width` | FLOAT | yes |  |  |  |
| `custom_height` | FLOAT | yes |  |  |  |
| `darkness` | INTEGER | yes |  |  |  |
| `is_default` | BOOL | no |  | `False` |  |
| `is_active` | BOOL | no |  | `True` |  |
| `created_by_id` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  |  |  |

**Indexes**

- `ix_label_printers_organization_id` (`organization_id`)

**Constraints**

- UNIQUE `uq_label_printer_org_name` (`organization_id`, `name`)

## Leave_Request

### `leave_approver_covers`

**LeaveApproverCover** · `app/models/leave_request.py`

> An approver away for a period, and the officer deciding in their place. While the cover runs (``start_date`` to ``end_date``, calendar dates in the department's timezone) the stand-in holds the approver's seat on every request that approver may decide: they vote in the approver's place, get the reminders, and the approver cannot vote until it ends. The stand-in must manage leave (``members.manage``), checked when the cover is set and again whenever it is used, so a stand-in who loses that permission stops standing in.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `approver_id` | VARCHAR(36) | no | FK |  | → `users.id` ON DELETE CASCADE |
| `stand_in_id` | VARCHAR(36) | no | FK |  | → `users.id` ON DELETE CASCADE |
| `start_date` | DATE | no |  |  |  |
| `end_date` | DATE | no |  |  |  |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `created_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_leave_approver_covers_org_approver` (`organization_id`, `approver_id`)
- `ix_leave_approver_covers_org_end` (`organization_id`, `end_date`)

### `leave_notice_sends`

**LeaveNoticeSend** · `app/models/leave_request.py`

> A scheduled leave email claimed before it is sent. ``kind`` names the email and ``key`` what it was about: a leave's id and end date for the ending reminder (so moving the end date earns a new reminder), the month for the open-ended digest. The claim is taken and committed before the email goes out and released if the send fails, so a process that dies after claiming sends nothing (at most once): a missed reminder costs the member a nudge, a repeated one their trust in the mail.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK |  | → `organizations.id` ON DELETE CASCADE |
| `kind` | VARCHAR(40) | no |  |  |  |
| `key` | VARCHAR(120) | no |  |  |  |
| `created_at` | DATETIME | no |  | `now()` |  |

**Constraints**

- UNIQUE `uq_leave_notice_send` (`organization_id`, `kind`, `key`)

### `leave_request_messages`

**LeaveRequestMessage** · `app/models/leave_request.py`

> The conversation on a request: questions, answers and changed dates. ``body`` is encrypted at rest: a question about a leave, and its answer, can be as personal as the reason.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `request_id` | VARCHAR(36) | no | FK |  | → `leave_requests.id` ON DELETE CASCADE |
| `author_id` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `kind` | ENUM(`question`, `answer`, `proposal`, `proposal_accepted`, `proposal_declined`) | no |  |  |  |
| `body` | TEXT | yes |  |  |  |
| `position` | INTEGER | no |  |  |  |
| `created_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_leave_request_messages_org_request` (`organization_id`, `request_id`)

**Constraints**

- UNIQUE `uq_leave_request_message_position` (`request_id`, `position`)

### `leave_request_votes`

**LeaveRequestVote** · `app/models/leave_request.py`

> One approver's vote on one request, one per approver's seat. ``seat_id`` is the approver whose vote this is. A stand-in covering an away approver votes in that approver's place: ``voter_id`` is the stand-in, ``seat_id`` and ``on_behalf_of`` the approver, and the vote keeps counting for that approver once the cover ends. Otherwise ``seat_id`` is the voter and ``on_behalf_of`` is empty. The constraint is on the seat, so a seat is filled once per round whoever fills it.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `request_id` | VARCHAR(36) | no | FK, IDX |  | → `leave_requests.id` ON DELETE CASCADE |
| `voter_id` | VARCHAR(36) | no | FK |  | → `users.id` ON DELETE CASCADE |
| `seat_id` | VARCHAR(36) | no |  |  |  |
| `on_behalf_of` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `round` | INTEGER | no |  | `1` |  |
| `vote` | ENUM(`approve`, `deny`) | no |  |  |  |
| `note` | TEXT | yes |  |  |  |
| `created_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_leave_request_votes_org_request` (`organization_id`, `request_id`)
- `ix_leave_request_votes_request_id` (`request_id`)

**Constraints**

- UNIQUE `uq_leave_request_vote_seat_round` (`request_id`, `seat_id`, `round`)

### `leave_requests`

**LeaveRequest** · `app/models/leave_request.py`

> One member's request for a leave of absence. ``decision_rule`` is the department's rule when the request was made, kept on the row so a later change to the setting does not move the bar for a request already being voted on. ``reason`` is encrypted at rest: members explain a leave in their own words, often medical or family detail. ``leave_id`` is the leave an approval created; SET NULL so the request stays on record if that leave is later deleted. ``extends_leave_id`` is set when the dates overlap an active leave or start the day after it ends: approving the request moves that leave's dates rather than recording a second, overlapping one. **Two things pause voting.** ``info_requested_at`` is set while an approver's question waits on the member's answer; ``proposed_at`` while an approver's changed dates wait on the member to accept or decline them (``proposed_end_date`` NULL then means no end date). Accepting moves the request onto the proposed dates and starts a new ``vote_round``: votes cast on the old dates no longer count.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `user_id` | VARCHAR(36) | no | FK |  | → `users.id` ON DELETE CASCADE |
| `leave_type` | ENUM(`leave_of_absence`, `medical`, `military`, `personal`, `administrative`, `new_member`, `other`) | no |  | `leave_of_absence` |  |
| `start_date` | DATE | no |  |  |  |
| `end_date` | DATE | yes |  |  |  |
| `reason` | TEXT | yes |  |  |  |
| `status` | ENUM(`pending`, `approved`, `denied`, `withdrawn`) | no |  | `pending` |  |
| `decision_rule` | ENUM(`any`, `majority`, `all`) | no |  | `any` |  |
| `decided_at` | DATETIME | yes |  |  |  |
| `decided_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `extends_leave_id` | VARCHAR(36) | yes | FK |  | → `member_leaves_of_absence.id` ON DELETE SET NULL |
| `info_requested_at` | DATETIME | yes |  |  |  |
| `proposed_start_date` | DATE | yes |  |  |  |
| `proposed_end_date` | DATE | yes |  |  |  |
| `proposed_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `proposed_at` | DATETIME | yes |  |  |  |
| `vote_round` | INTEGER | no |  | `1` |  |
| `routed_to_chief` | BOOL | no |  | `0` |  |
| `leave_id` | VARCHAR(36) | yes | FK |  | → `member_leaves_of_absence.id` ON DELETE SET NULL |
| `created_at` | DATETIME | no |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `ix_leave_requests_org_status` (`organization_id`, `status`)
- `ix_leave_requests_org_user` (`organization_id`, `user_id`)

## Legal

### `legal_document_revisions`

**LegalDocumentRevision** · `app/models/legal.py`

> A proposed or published version of one public legal document.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `document_type` | ENUM(`privacy_policy`, `terms_of_service`) | no |  |  |  |
| `status` | ENUM(`draft`, `published`, `archived`) | no |  | `draft` |  |
| `body` | TEXT | no |  |  |  |
| `change_note` | TEXT | no |  |  |  |
| `effective_date` | VARCHAR(64) | yes |  |  |  |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `published_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `published_at` | DATETIME | yes |  |  |  |
| `reverts_to_default` | BOOL | no |  | `false` |  |
| `edited_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `edited_at` | DATETIME | yes |  |  |  |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `ix_legal_revisions_org_type_status` (`organization_id`, `document_type`, `status`)

## Locations

### `locations`

**Location** · `app/models/location.py`

> Location model for managing physical spaces Tracks locations where events can be held, such as meeting halls, conference rooms, offices, etc. Supports room booking and QR code display for event check-ins.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `name` | VARCHAR(200) | no | IDX |  |  |
| `description` | TEXT | yes |  |  |  |
| `address` | VARCHAR(255) | yes |  |  |  |
| `city` | VARCHAR(100) | yes |  |  |  |
| `state` | VARCHAR(50) | yes |  |  |  |
| `zip` | VARCHAR(20) | yes |  |  |  |
| `latitude` | VARCHAR(20) | yes |  |  |  |
| `longitude` | VARCHAR(20) | yes |  |  |  |
| `building` | VARCHAR(100) | yes |  |  |  |
| `building_key` | VARCHAR(100) | yes |  | server default |  |
| `floor` | VARCHAR(20) | yes |  |  |  |
| `room_number` | VARCHAR(50) | yes |  |  |  |
| `capacity` | INTEGER | yes |  |  |  |
| `is_active` | BOOL | no | IDX | `1` |  |
| `display_code` | VARCHAR(12) | yes | UQ, UQ-IDX |  |  |
| `nfc_badge_check_in_enabled` | BOOL | no |  | `0` |  |
| `facility_id` | VARCHAR(36) | yes | FK, IDX |  | → `facilities.id` ON DELETE SET NULL |
| `facility_room_id` | VARCHAR(36) | yes | FK, UQ |  | → `facility_rooms.id` ON DELETE SET NULL |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE RESTRICT |
| `created_at` | DATETIME | no |  | `now()` |  |
| `updated_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- UNIQUE `ix_locations_display_code` (`display_code`)
- `ix_locations_facility_id` (`facility_id`)
- `ix_locations_is_active` (`is_active`)
- `ix_locations_name` (`name`)
- `ix_locations_organization_id` (`organization_id`)

**Constraints**

- UNIQUE `uq_locations_facility_room_id` (`facility_room_id`)
- UNIQUE `uq_locations_org_name_building` (`organization_id`, `name`, `building_key`)

## Mcp_Oauth

### `mcp_oauth_authorizations`

**McpOAuthAuthorization** · `app/models/mcp_oauth.py`

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `client_pk` | VARCHAR(36) | no | FK, IDX |  | → `mcp_oauth_clients.id` ON DELETE CASCADE |
| `redirect_uri` | TEXT | no |  |  |  |
| `scope` | VARCHAR(255) | no |  |  |  |
| `state` | TEXT | yes |  |  |  |
| `code_challenge` | VARCHAR(128) | no |  |  |  |
| `resource` | VARCHAR(500) | no |  |  |  |
| `status` | VARCHAR(16) | no |  | `'pending'` |  |
| `user_id` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE CASCADE |
| `code_hash` | VARCHAR(64) | yes | UQ, UQ-IDX |  |  |
| `expires_at` | DATETIME | no |  |  |  |
| `decided_at` | DATETIME | yes |  |  |  |
| `consumed_at` | DATETIME | yes |  |  |  |
| `grant_id` | VARCHAR(36) | yes | FK |  | → `mcp_oauth_grants.id` ON DELETE SET NULL |
| `created_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_mcp_oauth_authorizations_client_pk` (`client_pk`)
- UNIQUE `ix_mcp_oauth_authorizations_code_hash` (`code_hash`)
- `ix_mcp_oauth_authorizations_organization_id` (`organization_id`)

### `mcp_oauth_clients`

**McpOAuthClient** · `app/models/mcp_oauth.py`

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `client_id` | VARCHAR(64) | no | UQ, UQ-IDX |  |  |
| `client_secret_hash` | VARCHAR(64) | yes |  |  |  |
| `name` | VARCHAR(100) | no |  |  |  |
| `redirect_uris` | JSON | no |  |  |  |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `created_at` | DATETIME | no |  | `now()` |  |
| `revoked_at` | DATETIME | yes |  |  |  |
| `revoked_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |

**Indexes**

- UNIQUE `ix_mcp_oauth_clients_client_id` (`client_id`)
- `ix_mcp_oauth_clients_organization_id` (`organization_id`)

### `mcp_oauth_grants`

**McpOAuthGrant** · `app/models/mcp_oauth.py`

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `client_pk` | VARCHAR(36) | no | FK, IDX |  | → `mcp_oauth_clients.id` ON DELETE CASCADE |
| `user_id` | VARCHAR(36) | no | FK, IDX |  | → `users.id` ON DELETE CASCADE |
| `scope` | VARCHAR(255) | no |  |  |  |
| `resource` | VARCHAR(500) | no |  |  |  |
| `access_token_hash` | VARCHAR(64) | yes |  |  |  |
| `access_expires_at` | DATETIME | yes |  |  |  |
| `refresh_token_hash` | VARCHAR(64) | yes |  |  |  |
| `refresh_expires_at` | DATETIME | yes |  |  |  |
| `expires_at` | DATETIME | no |  |  |  |
| `created_at` | DATETIME | no |  | `now()` |  |
| `last_used_at` | DATETIME | yes |  |  |  |
| `revoked_at` | DATETIME | yes |  |  |  |
| `revoked_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `revoked_reason` | VARCHAR(32) | yes |  |  |  |

**Indexes**

- `ix_mcp_oauth_grants_client_pk` (`client_pk`)
- `ix_mcp_oauth_grants_organization_id` (`organization_id`)
- `ix_mcp_oauth_grants_user_id` (`user_id`)

## Mcp_Service_Key

### `mcp_service_keys`

**McpServiceKey** · `app/models/mcp_service_key.py`

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `key_hash` | VARCHAR(64) | no | UQ, UQ-IDX |  |  |
| `key_prefix` | VARCHAR(24) | no |  |  |  |
| `name` | VARCHAR(100) | no |  |  |  |
| `expires_at` | DATETIME | yes |  |  |  |
| `last_used_at` | DATETIME | yes |  |  |  |
| `revoked_at` | DATETIME | yes |  |  |  |
| `revoked_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `created_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- UNIQUE `ix_mcp_service_keys_key_hash` (`key_hash`)
- `ix_mcp_service_keys_organization_id` (`organization_id`)

## Medical Screening

### `medical_clearance_digest_sends`

**MedicalClearanceDigestSend** · `app/models/medical_screening.py`

> One daily clearance digest sent to one recipient (owner decision 2026-12-14). The unique key ``(organization_id, recipient_id, digest_date)`` is what makes a second run on the same day, or two runs at once, send nothing more (pitfall #36). ``digest_date`` is the department's own date, so the key turns over at the department's midnight rather than UTC's. Holds no PHI: which officer was emailed on which day, not who was listed.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK |  | → `organizations.id` ON DELETE CASCADE |
| `recipient_id` | VARCHAR(36) | no | FK |  | → `users.id` ON DELETE CASCADE |
| `digest_date` | DATE | no |  |  |  |
| `sent_at` | DATETIME | yes |  | `now()` |  |

**Constraints**

- UNIQUE `uq_medical_clearance_digest_send` (`organization_id`, `recipient_id`, `digest_date`)

### `screening_appointment_reminder_sends`

**ScreeningAppointmentReminderSend** · `app/models/medical_screening.py`

> One day-before reminder sent for one record and appointment date. The unique key ``(screening_record_id, scheduled_date)`` is what makes a second daily run, or two runs at once, send it once (pitfall #36). The date is in the key so a rescheduled appointment is reminded again. Holds no PHI beyond what ``screening_records`` already keeps in plaintext: the record id and the scheduled date.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `screening_record_id` | VARCHAR(36) | no | FK |  | → `screening_records.id` ON DELETE CASCADE |
| `scheduled_date` | DATE | no |  |  |  |
| `sent_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `idx_screening_appointment_reminder_org` (`organization_id`)

**Constraints**

- UNIQUE `uq_screening_appointment_reminder` (`screening_record_id`, `scheduled_date`)

### `screening_awaiting_reminder_sends`

**ScreeningAwaitingReminderSend** · `app/models/medical_screening.py`

> One reminder about an unfinished visit, sent to one person. The unique key ``(screening_record_id, recipient_id, topic, waited_days)`` is what makes a second run send nothing (pitfall #36). ``topic`` says what the reminder was about, with the date it counts to where there is one, so moving that date sends the reminders again: * ``waiting`` -- no answer from the doctor yet; ``waited_days`` is the tier reached (30, 60, ...), so a visit still waiting is raised again. * ``limit:<date>`` -- clearance ends at the hard limit; ``waited_days`` is the days before it. * ``follow_up:<date>`` -- the member still owes something; ``waited_days`` is the days before it is due, 0 once it is. Holds no PHI: a record id, a recipient, a topic and a number of days.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `screening_record_id` | VARCHAR(36) | no | FK |  | → `screening_records.id` ON DELETE CASCADE |
| `recipient_id` | VARCHAR(36) | no | FK |  | → `users.id` ON DELETE CASCADE |
| `topic` | VARCHAR(32) | no |  | `waiting` |  |
| `waited_days` | INTEGER | no |  |  |  |
| `sent_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `idx_screening_awaiting_reminder_org` (`organization_id`)

**Constraints**

- UNIQUE `uq_screening_awaiting_reminder_topic` (`screening_record_id`, `recipient_id`, `topic`, `waited_days`)

### `screening_charges`

**ScreeningCharge** · `app/models/medical_screening.py`

> What one screening visit cost, recorded once the visit has taken place. Owner decisions of 2026-12-16 to 2026-12-18: finance learns that a visit happened, when, and what it cost -- never what kind of screening it was or how it came out. So this row carries no type, status, result or requirement: the record's own link to its requirement is ciphertext (MS-18), and a plaintext copy here would undo that. One charge per visit, by the unique ``screening_record_id``: a visit rescheduled because a device failed is the same visit carried on, not a second one (owner, 2026-12-18). ``standard_cost`` and ``billing_cadence`` are the price and billing terms when the visit was recorded, kept so that next year's price change does not rewrite what last year's visit cost. ``cost_override`` is the screening officer's figure for this one visit, and wins when set.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `screening_record_id` | VARCHAR(36) | no | FK |  | → `screening_records.id` ON DELETE CASCADE |
| `visit_date` | DATE | no |  |  |  |
| `standard_cost` | NUMERIC(10, 2) | yes |  |  |  |
| `cost_override` | NUMERIC(10, 2) | yes |  |  |  |
| `billing_cadence` | ENUM(`per_visit`, `monthly`, `quarterly`) | no |  | `per_visit` |  |
| `paid_by` | ENUM(`department`, `member`) | no |  | `department` |  |
| `override_set_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `override_set_at` | DATETIME | yes |  |  |  |
| `invoice_id` | VARCHAR(36) | yes | FK, IDX |  | → `screening_invoices.id` ON DELETE SET NULL |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `idx_screening_charge_org_visit` (`organization_id`, `visit_date`)
- `ix_screening_charges_invoice_id` (`invoice_id`)

**Constraints**

- UNIQUE `uq_screening_charge_record` (`screening_record_id`)

### `screening_info_pages`

**ScreeningInfoPage** · `app/models/medical_screening.py`

> The department's physicals information page, one per organization. What members read before a physical: where it happens, how to book it, what to bring, and the department's own FAQ. It describes department policy, not a person, so nothing here is PHI and the columns are plain. The confirmation email reads the office fields as template variables.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, UQ |  | → `organizations.id` ON DELETE CASCADE |
| `office_name` | VARCHAR(255) | yes |  |  |  |
| `address_line1` | VARCHAR(255) | yes |  |  |  |
| `address_line2` | VARCHAR(255) | yes |  |  |  |
| `city` | VARCHAR(100) | yes |  |  |  |
| `state` | VARCHAR(50) | yes |  |  |  |
| `zip_code` | VARCHAR(20) | yes |  |  |  |
| `phone` | VARCHAR(50) | yes |  |  |  |
| `email` | VARCHAR(255) | yes |  |  |  |
| `hours` | TEXT | yes |  |  |  |
| `scheduling_instructions` | TEXT | yes |  |  |  |
| `preparation_instructions` | TEXT | yes |  |  |  |
| `general_information` | TEXT | yes |  |  |  |
| `faq_entries` | JSON | yes |  |  |  |
| `content_format` | VARCHAR(10) | no |  | `text` |  |
| `admin_hours_category_id` | VARCHAR(36) | yes | FK |  | → `admin_hours_categories.id` ON DELETE SET NULL |
| `updated_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |

**Constraints**

- UNIQUE `uq_screening_info_pages_organization_id` (`organization_id`)

### `screening_invoices`

**ScreeningInvoice** · `app/models/medical_screening.py`

> A clinic's bill for screening visits, and the visits it covers. Owner decision 2026-12-18: the treasurer or the physicals coordinator records the invoice and marks which visits it covers. Finance may see each visit's member, date and cost, never what kind of screening it was: the visits are reached through :class:`ScreeningCharge`, which carries none. ``amount`` is what the clinic billed. It is kept apart from the sum of the matched visits so that a disagreement between the two shows rather than being overwritten. A paid invoice's visits are frozen: their cost, payer and date no longer change, and their totals are kept on the invoice itself (``settled_*``) in case a visit's record is later removed.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `vendor_name` | TEXT | no |  |  |  |
| `vendor_name_hash` | VARCHAR(64) | no |  |  |  |
| `invoice_number` | VARCHAR(100) | yes |  |  |  |
| `invoice_date` | DATE | no |  |  |  |
| `amount` | NUMERIC(10, 2) | no |  |  |  |
| `status` | ENUM(`open`, `paid`) | no |  | `open` |  |
| `paid_on` | DATE | yes |  |  |  |
| `settled_visit_count` | INTEGER | yes |  |  |  |
| `settled_total` | NUMERIC(10, 2) | yes |  |  |  |
| `settled_unpriced` | INTEGER | yes |  |  |  |
| `notes` | TEXT | yes |  |  |  |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `idx_screening_invoice_org_date` (`organization_id`, `invoice_date`)

**Constraints**

- UNIQUE `uq_screening_invoice_number` (`organization_id`, `vendor_name_hash`, `invoice_number`)

### `screening_records`

**ScreeningRecord** · `app/models/medical_screening.py`

> Individual screening instance for a user or prospective member. Created for either a user_id (active member) or a prospect_id (prospective member in the pipeline), never both. The one exception is set by the transfer to membership: it adds the new member's user_id to the prospect's records and keeps prospect_id, so both ids mark a record carried across (W71b-2, migration beedcad5b36a).

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `requirement_id` | TEXT | yes |  |  |  |
| `user_id` | VARCHAR(36) | yes | FK, IDX |  | → `users.id` ON DELETE CASCADE |
| `prospect_id` | VARCHAR(36) | yes | FK, IDX |  | → `prospective_members.id` ON DELETE CASCADE |
| `screening_type` | TEXT | no |  |  |  |
| `status` | TEXT | no |  | `'scheduled'` |  |
| `scheduled_date` | DATE | yes |  |  |  |
| `scheduled_time` | TIME | yes |  |  |  |
| `completed_date` | DATE | yes |  |  |  |
| `expiration_date` | DATE | yes |  |  |  |
| `provider_name` | TEXT | yes |  |  |  |
| `result_summary` | TEXT | yes |  |  |  |
| `result_data` | TEXT | yes |  |  |  |
| `reviewed_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `reviewed_at` | DATETIME | yes |  |  |  |
| `self_recorded` | BOOL | no |  | `0` |  |
| `long_gap_approved_at` | DATETIME | yes |  |  |  |
| `long_gap_approved_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `notes` | TEXT | yes |  |  |  |
| `follow_up_needed` | TEXT | yes |  |  |  |
| `follow_up_due` | DATE | yes |  |  |  |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `idx_screening_rec_expiration` (`organization_id`, `expiration_date`)
- `idx_screening_rec_prospect` (`prospect_id`)
- `idx_screening_rec_user` (`user_id`)

### `screening_reminder_sends`

**ScreeningReminderSend** · `app/models/medical_screening.py`

> One expiry reminder sent for one screening, at one tier (W71b-4). The unique key ``(screening_record_id, tier_days, due_date)`` is what makes a second daily run, or two runs at once, a no-op (pitfall #36): the run inserts this row before it sends, and a duplicate insert means another run already has that reminder. ``due_date`` is part of the key so an officer who corrects the record's expiration date re-arms the reminders for the new date rather than leaving them spent on the old one. Holds no PHI beyond what ``screening_records`` already keeps in plaintext: the record id and the due date.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `screening_record_id` | VARCHAR(36) | no | FK |  | → `screening_records.id` ON DELETE CASCADE |
| `tier_days` | INTEGER | no |  |  |  |
| `due_date` | DATE | no |  |  |  |
| `sent_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `idx_screening_reminder_org` (`organization_id`)

**Constraints**

- UNIQUE `uq_screening_reminder_send` (`screening_record_id`, `tier_days`, `due_date`)

### `screening_requirements`

**ScreeningRequirement** · `app/models/medical_screening.py`

> Organization-level definition of a required screening. Defines what screenings are required, how often, and for which roles. For example: 'Annual Physical Exam' required every 12 months for all firefighters and EMTs.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `name` | VARCHAR(255) | no |  |  |  |
| `screening_type` | ENUM(`physical_exam`, `medical_clearance`, `drug_screening`, `vision_hearing`, `fitness_assessment`, `psychological`) | no |  |  |  |
| `description` | TEXT | yes |  |  |  |
| `frequency_months` | INTEGER | yes |  |  |  |
| `due_basis` | ENUM(`after_visit`, `calendar`, `birth_month`) | no |  | `after_visit` |  |
| `due_month` | INTEGER | yes |  |  |  |
| `due_day` | INTEGER | yes |  |  |  |
| `applies_to_roles` | JSON | yes |  |  |  |
| `is_active` | BOOL | no |  | `1` |  |
| `grace_period_days` | INTEGER | no |  | `30` |  |
| `hard_limit_months` | INTEGER | yes |  |  |  |
| `required_for_duty` | BOOL | no |  | `0` |  |
| `standard_reference` | VARCHAR(120) | yes |  |  |  |
| `standard_component_key` | VARCHAR(64) | yes |  |  |  |
| `standard_cost` | NUMERIC(10, 2) | yes |  |  |  |
| `position_costs` | JSON | yes |  |  |  |
| `billing_cadence` | ENUM(`per_visit`, `monthly`, `quarterly`) | no |  | `per_visit` |  |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `idx_screening_req_org_type` (`organization_id`, `screening_type`)

**Constraints**

- UNIQUE `uq_screening_req_org_component` (`organization_id`, `standard_component_key`)

### `screening_schedule_notices`

**ScreeningScheduleNotice** · `app/models/medical_screening.py`

> One "your screening is scheduled" email sent for one appointment. The unique key ``(screening_record_id, scheduled_date, scheduled_time_key)`` is what makes a retried save, or two saves racing, send the confirmation once (pitfall #36). The date and time are in the key so a rescheduled appointment — a new day or a new hour — gets a confirmation of its own. Holds no PHI beyond what ``screening_records`` already keeps in plaintext: the record id and the appointment's date and time.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `screening_record_id` | VARCHAR(36) | no | FK |  | → `screening_records.id` ON DELETE CASCADE |
| `scheduled_date` | DATE | no |  |  |  |
| `scheduled_time_key` | VARCHAR(5) | no |  | `` |  |
| `sent_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `idx_screening_schedule_notice_org` (`organization_id`)

**Constraints**

- UNIQUE `uq_screening_schedule_notice_at` (`screening_record_id`, `scheduled_date`, `scheduled_time_key`)

## Meeting Minutes

### `meeting_minutes`

**MeetingMinutes** · `app/models/minute.py`

> Meeting Minutes model Records the official minutes of a meeting, including attendees, agenda items, motions, and action items.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `title` | VARCHAR(300) | no |  |  |  |
| `meeting_type` | ENUM(`business`, `special`, `committee`, `board`, `trustee`, `executive`, `annual`, `other`) | no | IDX | `business` |  |
| `meeting_date` | DATETIME | no | IDX |  |  |
| `location` | VARCHAR(300) | yes |  |  |  |
| `called_by` | VARCHAR(200) | yes |  |  |  |
| `called_to_order_at` | DATETIME | yes |  |  |  |
| `adjourned_at` | DATETIME | yes |  |  |  |
| `attendees` | JSON | yes |  |  |  |
| `quorum_met` | BOOL | yes |  |  |  |
| `quorum_count` | INTEGER | yes |  |  |  |
| `quorum_required` | INTEGER | yes |  |  |  |
| `quorum_basis` | VARCHAR(300) | yes |  |  |  |
| `quorum_override_reason` | VARCHAR(500) | yes |  |  |  |
| `quorum_override_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `quorum_override_by_name` | VARCHAR(200) | yes |  |  |  |
| `quorum_override_at` | DATETIME | yes |  |  |  |
| `quorum_type` | VARCHAR(20) | yes |  |  |  |
| `quorum_threshold` | FLOAT | yes |  |  |  |
| `sections` | JSON | yes |  |  |  |
| `template_id` | VARCHAR(36) | yes | FK |  | → `minutes_templates.id` ON DELETE SET NULL |
| `header_config` | JSON | yes |  |  |  |
| `footer_config` | JSON | yes |  |  |  |
| `published_document_id` | VARCHAR(36) | yes | IDX |  |  |
| `published_revision_version` | INTEGER | yes |  |  |  |
| `published_at` | DATETIME | yes |  |  |  |
| `agenda` | TEXT | yes |  |  |  |
| `old_business` | TEXT | yes |  |  |  |
| `new_business` | TEXT | yes |  |  |  |
| `treasurer_report` | TEXT | yes |  |  |  |
| `chief_report` | TEXT | yes |  |  |  |
| `committee_reports` | TEXT | yes |  |  |  |
| `announcements` | TEXT | yes |  |  |  |
| `notes` | TEXT | yes |  |  |  |
| `status` | ENUM(`draft`, `submitted`, `approved`, `rejected`) | no | IDX | `draft` |  |
| `submitted_at` | DATETIME | yes |  |  |  |
| `submitted_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE RESTRICT |
| `approved_at` | DATETIME | yes |  |  |  |
| `approved_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE RESTRICT |
| `rejected_at` | DATETIME | yes |  |  |  |
| `rejected_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE RESTRICT |
| `rejection_reason` | TEXT | yes |  |  |  |
| `adopted_on` | DATETIME | yes |  |  |  |
| `adopted_as_amended` | BOOL | yes |  |  |  |
| `adoption_moved_by` | VARCHAR(200) | yes |  |  |  |
| `adoption_seconded_by` | VARCHAR(200) | yes |  |  |  |
| `attendance_listing` | VARCHAR(20) | yes |  |  |  |
| `adopting_minutes_id` | VARCHAR(36) | yes | FK |  | → `meeting_minutes.id` ON DELETE SET NULL |
| `event_id` | VARCHAR(36) | yes | FK |  | → `events.id` ON DELETE SET NULL |
| `meeting_id` | VARCHAR(36) | yes | FK |  | → `meetings.id` ON DELETE SET NULL |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE RESTRICT |
| `created_at` | DATETIME | no |  | `now()` |  |
| `edit_version` | INTEGER | no |  | `0` |  |
| `updated_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_meeting_minutes_meeting_date` (`meeting_date`)
- `ix_meeting_minutes_meeting_type` (`meeting_type`)
- `ix_meeting_minutes_organization_id` (`organization_id`)
- `ix_meeting_minutes_published_document_id` (`published_document_id`)
- `ix_meeting_minutes_status` (`status`)

### `meeting_motions`

**Motion** · `app/models/minute.py`

> Motion model Records a formal motion made during a meeting, including who moved/seconded, the vote tally, and the result.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `minutes_id` | VARCHAR(36) | no | FK, IDX |  | → `meeting_minutes.id` ON DELETE CASCADE |
| `order` | INTEGER | no |  | `0` |  |
| `motion_text` | TEXT | no |  |  |  |
| `moved_by` | VARCHAR(200) | yes |  |  |  |
| `seconded_by` | VARCHAR(200) | yes |  |  |  |
| `discussion_notes` | TEXT | yes |  |  |  |
| `section_key` | VARCHAR(100) | yes |  |  |  |
| `previous_minutes_id` | VARCHAR(36) | yes | FK |  | → `meeting_minutes.id` ON DELETE SET NULL |
| `acceptance` | VARCHAR(20) | yes |  |  |  |
| `election_id` | VARCHAR(36) | yes | FK |  | → `elections.id` ON DELETE SET NULL |
| `ballot_item_id` | VARCHAR(100) | yes |  |  |  |
| `status` | ENUM(`pending`, `passed`, `failed`, `tabled`, `withdrawn`) | no |  | `passed` |  |
| `votes_for` | INTEGER | yes |  |  |  |
| `votes_against` | INTEGER | yes |  |  |  |
| `votes_abstain` | INTEGER | yes |  |  |  |
| `votes_recused` | INTEGER | yes |  |  |  |
| `threshold` | VARCHAR(20) | yes |  |  |  |
| `roll_call` | JSON | yes |  |  |  |
| `created_at` | DATETIME | no |  | `now()` |  |
| `updated_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_meeting_motions_minutes_id` (`minutes_id`)

### `minutes_action_items`

**ActionItem** · `app/models/minute.py`

> Action Item model Tracks tasks assigned during a meeting with assignee, due date, and completion tracking.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `minutes_id` | VARCHAR(36) | no | FK, IDX |  | → `meeting_minutes.id` ON DELETE CASCADE |
| `description` | TEXT | no |  |  |  |
| `assignee_id` | VARCHAR(36) | yes | FK, IDX |  | → `users.id` ON DELETE RESTRICT |
| `assignee_name` | VARCHAR(200) | yes |  |  |  |
| `due_date` | DATETIME | yes | IDX |  |  |
| `priority` | ENUM(`low`, `medium`, `high`, `urgent`) | no |  | `medium` |  |
| `status` | ENUM(`pending`, `in_progress`, `completed`, `cancelled`, `overdue`) | no | IDX | `pending` |  |
| `completed_at` | DATETIME | yes |  |  |  |
| `completion_notes` | TEXT | yes |  |  |  |
| `carried_from_id` | VARCHAR(36) | yes | FK, IDX |  | → `minutes_action_items.id` ON DELETE SET NULL |
| `carried_forward_at` | DATETIME | yes |  |  |  |
| `last_reminded_at` | DATETIME | yes |  |  |  |
| `reminder_bell_on` | DATE | yes |  |  |  |
| `assignment_emailed_to` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `assignment_emailed_at` | DATETIME | yes |  |  |  |
| `created_at` | DATETIME | no |  | `now()` |  |
| `updated_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_minutes_action_items_assignee_id` (`assignee_id`)
- `ix_minutes_action_items_carried_from_id` (`carried_from_id`)
- `ix_minutes_action_items_due_date` (`due_date`)
- `ix_minutes_action_items_minutes_id` (`minutes_id`)
- `ix_minutes_action_items_status` (`status`)

### `minutes_attachments`

**MinutesAttachment** · `app/models/minute.py`

> A file kept with a set of minutes: reports, handouts, the signed copy. The bytes live in ``FileStorageService``'s ``minutes-attachments`` area and are served through the minutes endpoints, so a file attached to executive-session minutes is as restricted as the minutes themselves. They are deliberately *not* filed as shared Documents, whose folder rights reach every ``documents.view`` holder. Once the minutes are published, the files the published copy lists (``published_at``) are also served through that document, under its own folder's rules (owner decision 2026-11-01).

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `minutes_id` | VARCHAR(36) | no | FK, IDX |  | → `meeting_minutes.id` ON DELETE CASCADE |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `title` | VARCHAR(200) | no |  |  |  |
| `category` | VARCHAR(30) | no |  | `other` |  |
| `description` | TEXT | yes |  |  |  |
| `original_name` | VARCHAR(255) | no |  |  |  |
| `file_path` | VARCHAR(500) | no |  |  |  |
| `mime_type` | VARCHAR(100) | no |  |  |  |
| `file_size` | INTEGER | no |  |  |  |
| `sha256` | VARCHAR(64) | no |  |  |  |
| `uploaded_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `uploaded_at` | DATETIME | no |  | `now()` |  |
| `published_at` | DATETIME | yes |  |  |  |

**Indexes**

- `ix_minutes_attachments_minutes_id` (`minutes_id`)
- `ix_minutes_attachments_organization_id` (`organization_id`)

### `minutes_closed_sessions`

**MinutesClosedSession** · `app/models/minute.py`

> A closed (executive) session held during a meeting. What the public record needs about it: why the body went into closed session, on what authority, when, who was in the room and for how long, and a summary safe to publish ("no action taken"). What was said stays in the minutes' own executive-session section, which is as restricted as the minutes themselves; the entry and exit times and the roster of who stayed are what let a reader see the closed session was properly held.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `minutes_id` | VARCHAR(36) | no | FK, IDX |  | → `meeting_minutes.id` ON DELETE CASCADE |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `motion_id` | VARCHAR(36) | yes | FK |  | → `meeting_motions.id` ON DELETE SET NULL |
| `reason` | VARCHAR(300) | no |  |  |  |
| `legal_basis` | VARCHAR(300) | yes |  |  |  |
| `started_at` | DATETIME | no |  |  |  |
| `ended_at` | DATETIME | yes |  |  |  |
| `participants` | JSON | yes |  |  |  |
| `summary` | TEXT | yes |  |  |  |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `created_at` | DATETIME | no |  | `now()` |  |
| `updated_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_minutes_closed_sessions_minutes_id` (`minutes_id`)
- `ix_minutes_closed_sessions_organization_id` (`organization_id`)

### `minutes_election_results`

**MinutesElectionResult** · `app/models/minute.py`

> An election's certified result, frozen into a set of minutes. The minutes are the permanent record; the election row is not (it can be rolled back, annotated, or deleted with its department's data). So the result the meeting heard is copied here, whole, at the moment a minutes manager imports it, and later changes to the election do not rewrite it.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `minutes_id` | VARCHAR(36) | no | FK, IDX |  | → `meeting_minutes.id` ON DELETE CASCADE |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `election_id` | VARCHAR(36) | yes | FK |  | → `elections.id` ON DELETE SET NULL |
| `election_title` | VARCHAR(300) | no |  |  |  |
| `election_closed_at` | DATETIME | yes |  |  |  |
| `snapshot` | JSON | no |  |  |  |
| `is_addendum` | BOOL | no |  | `0` |  |
| `superseded_at` | DATETIME | yes |  |  |  |
| `superseded_reason` | TEXT | yes |  |  |  |
| `superseded_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `current_election_id` | VARCHAR(36) | yes |  |  |  |
| `captured_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `created_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_minutes_election_results_minutes_id` (`minutes_id`)
- `ix_minutes_election_results_organization_id` (`organization_id`)

**Constraints**

- UNIQUE `uq_minutes_election_results_current` (`minutes_id`, `current_election_id`)

### `minutes_public_copies`

**MinutesPublicCopy** · `app/models/minute.py`

> The copy of a set of minutes posted on the department's public page. A snapshot taken when the minutes were published, not a live view: editing or reopening the minutes later does not change what the public sees until the corrected version is published over it. One row per set of minutes, replaced in place, with a note of the version it replaced. ``content`` holds only what the public page may show (see ``app/utils/minutes_public.py``); the full record stays in the minutes.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `minutes_id` | VARCHAR(36) | no | FK, UQ |  | → `meeting_minutes.id` ON DELETE CASCADE |
| `title` | VARCHAR(255) | no |  |  |  |
| `meeting_type` | VARCHAR(50) | no |  |  |  |
| `meeting_date` | DATETIME | yes |  |  |  |
| `content` | JSON | no |  |  |  |
| `revision_version` | INTEGER | yes |  |  |  |
| `posted_at` | DATETIME | no |  |  |  |
| `posted_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `replaced_version` | INTEGER | yes |  |  |  |
| `replaced_posted_at` | DATETIME | yes |  |  |  |
| `under_correction_since` | DATETIME | yes |  |  |  |
| `withdrawn_at` | DATETIME | yes |  |  |  |
| `withdrawn_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |

**Indexes**

- `ix_minutes_public_copies_listing` (`organization_id`, `withdrawn_at`)
- `ix_minutes_public_copies_organization_id` (`organization_id`)

**Constraints**

- UNIQUE `uq_minutes_public_copies_minutes_id` (`minutes_id`)

### `minutes_revisions`

**MinutesRevision** · `app/models/minute.py`

> An approved version of a set of minutes, immutable once written. One row per approval. Reopening a record for a correction supersedes its latest revision rather than deleting it, so the version the body approved first is still on file, with its hash, after the corrected version is approved as the next one.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `minutes_id` | VARCHAR(36) | no | FK, IDX |  | → `meeting_minutes.id` ON DELETE CASCADE |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `version` | INTEGER | no |  |  |  |
| `snapshot` | JSON | no |  |  |  |
| `content_hash` | VARCHAR(64) | no |  |  |  |
| `submitted_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `approved_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `approved_at` | DATETIME | no |  |  |  |
| `superseded_at` | DATETIME | yes |  |  |  |
| `superseded_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `superseded_reason` | TEXT | yes |  |  |  |
| `created_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_minutes_revisions_minutes_id` (`minutes_id`)
- `ix_minutes_revisions_organization_id` (`organization_id`)

**Constraints**

- UNIQUE `uq_minutes_revisions_version` (`minutes_id`, `version`)

### `minutes_signatures`

**MinutesSignature** · `app/models/minute.py`

> A signature on adopted minutes: who attested to which version, and when. Tied to the revision it was given on, and carrying that revision's content hash, so the signature is evidence of one exact version. Reopening the minutes supersedes the revision and the signatures stay with it, on file against the text they were given for; the corrected version starts with none.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `minutes_id` | VARCHAR(36) | no | FK, IDX |  | → `meeting_minutes.id` ON DELETE CASCADE |
| `revision_id` | VARCHAR(36) | no | FK, IDX |  | → `minutes_revisions.id` ON DELETE CASCADE |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `slot_key` | VARCHAR(50) | no |  |  |  |
| `slot_title` | VARCHAR(100) | no |  |  |  |
| `signer_id` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `signed_name` | VARCHAR(200) | no |  |  |  |
| `signed_at` | DATETIME | no |  |  |  |
| `content_hash` | VARCHAR(64) | no |  |  |  |

**Indexes**

- `ix_minutes_signatures_minutes_id` (`minutes_id`)
- `ix_minutes_signatures_organization_id` (`organization_id`)
- `ix_minutes_signatures_revision_id` (`revision_id`)

**Constraints**

- UNIQUE `uq_minutes_signatures_slot` (`revision_id`, `slot_key`)

### `minutes_suggestions`

**MinutesSuggestion** · `app/models/minute.py`

> A change a member proposes while the minutes are circulated for review. Minutes are locked once submitted, so a suggestion never edits them: it is a proposal the secretary reads, accepts or declines. Accepting one means "I will make this change" — the secretary recalls the minutes to draft, edits, and circulates again — and an accepted suggestion is what makes the adoption "as amended".

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `minutes_id` | VARCHAR(36) | no | FK, IDX |  | → `meeting_minutes.id` ON DELETE CASCADE |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `section_key` | VARCHAR(100) | yes |  |  |  |
| `comment` | TEXT | no |  |  |  |
| `proposed_text` | TEXT | yes |  |  |  |
| `base_content` | TEXT | yes |  |  |  |
| `proposed_content` | TEXT | yes |  |  |  |
| `changes` | JSON | yes |  |  |  |
| `applied_at` | DATETIME | yes |  |  |  |
| `status` | VARCHAR(20) | no |  | `open` |  |
| `resolution_note` | TEXT | yes |  |  |  |
| `resolved_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `resolved_at` | DATETIME | yes |  |  |  |
| `created_by` | VARCHAR(36) | yes | FK, IDX |  | → `users.id` ON DELETE SET NULL |
| `created_at` | DATETIME | no |  | `now()` |  |
| `updated_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_minutes_suggestions_created_by` (`created_by`)
- `ix_minutes_suggestions_minutes_id` (`minutes_id`)
- `ix_minutes_suggestions_organization_id` (`organization_id`)

### `minutes_templates`

**MinutesTemplate** · `app/models/minute.py`

> Meeting Minutes Template Defines a reusable template with predefined sections, ordering, and document header/footer configuration for uniform output.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `name` | VARCHAR(200) | no |  |  |  |
| `description` | TEXT | yes |  |  |  |
| `meeting_type` | ENUM(`business`, `special`, `committee`, `board`, `trustee`, `executive`, `annual`, `other`) | no | IDX | `business` |  |
| `is_default` | BOOL | no |  | `0` |  |
| `sections` | JSON | no |  |  |  |
| `header_config` | JSON | yes |  |  |  |
| `footer_config` | JSON | yes |  |  |  |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE RESTRICT |
| `created_at` | DATETIME | no |  | `now()` |  |
| `updated_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_minutes_templates_meeting_type` (`meeting_type`)
- `ix_minutes_templates_organization_id` (`organization_id`)

## Meetings

### `meeting_action_items`

**MeetingActionItem** · `app/models/meeting.py`

> Meeting Action Item model Tracks action items assigned during meetings.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `meeting_id` | VARCHAR(36) | no | FK, IDX |  | → `meetings.id` ON DELETE CASCADE |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `description` | TEXT | no |  |  |  |
| `assigned_to` | VARCHAR(36) | yes | FK, IDX |  | → `users.id` ON DELETE RESTRICT |
| `due_date` | DATE | yes |  |  |  |
| `status` | ENUM(`open`, `in_progress`, `completed`, `cancelled`) | no |  | `open` |  |
| `priority` | INTEGER | yes |  | `0` |  |
| `completed_at` | DATETIME | yes |  |  |  |
| `completion_notes` | TEXT | yes |  |  |  |
| `reminder_emailed_on` | DATE | yes |  |  |  |
| `reminder_bell_on` | DATE | yes |  |  |  |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `source` | VARCHAR(32) | yes |  |  |  |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `idx_action_items_assigned` (`assigned_to`, `status`)
- `idx_action_items_meeting` (`meeting_id`)
- `idx_action_items_org_status` (`organization_id`, `status`)

### `meeting_attendees`

**MeetingAttendee** · `app/models/meeting.py`

> Meeting Attendee model Tracks who attended a meeting.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `meeting_id` | VARCHAR(36) | no | FK, UQ-IDX |  | → `meetings.id` ON DELETE CASCADE |
| `user_id` | VARCHAR(36) | no | FK, IDX |  | → `users.id` ON DELETE CASCADE |
| `present` | BOOL | yes |  | `True` |  |
| `excused` | BOOL | yes |  | `False` |  |
| `waiver_reason` | TEXT(16777215) | yes |  |  |  |
| `waiver_granted_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE RESTRICT |
| `waiver_granted_at` | DATETIME | yes |  |  |  |
| `waiver_request_id` | VARCHAR(36) | yes | FK, IDX |  | → `attendance_waiver_requests.id` ON DELETE SET NULL |
| `checked_in_at` | DATETIME | yes |  |  |  |
| `recorded_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `recorded_via` | VARCHAR(20) | yes |  |  |  |
| `created_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `idx_meeting_attendees_organization` (`organization_id`)
- `idx_meeting_attendees_user` (`user_id`)
- `idx_meeting_attendees_waiver_request` (`waiver_request_id`)
- UNIQUE `uq_meeting_attendees_meeting_user` (`meeting_id`, `user_id`)

### `meetings`

**Meeting** · `app/models/meeting.py`

> Meeting model Represents a meeting with its minutes, attendees, and action items.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `title` | VARCHAR(255) | no |  |  |  |
| `meeting_type` | ENUM(`business`, `special`, `committee`, `board`, `trustee`, `executive`, `annual`, `other`) | no |  | `business` |  |
| `meeting_date` | DATE | no | IDX |  |  |
| `start_time` | TIME | yes |  |  |  |
| `end_time` | TIME | yes |  |  |  |
| `location` | VARCHAR(255) | yes |  |  |  |
| `event_id` | VARCHAR(36) | yes | FK, IDX |  | → `events.id` ON DELETE SET NULL |
| `location_id` | VARCHAR(36) | yes | FK, IDX |  | → `locations.id` ON DELETE RESTRICT |
| `called_by` | VARCHAR(255) | yes |  |  |  |
| `status` | ENUM(`draft`, `pending_approval`, `approved`) | no |  | `draft` |  |
| `agenda` | TEXT | yes |  |  |  |
| `agenda_items` | JSON | yes |  |  |  |
| `notes` | TEXT | yes |  |  |  |
| `motions` | TEXT | yes |  |  |  |
| `approved_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE RESTRICT |
| `approved_at` | DATETIME | yes |  |  |  |
| `attendance_review` | VARCHAR(20) | yes |  |  |  |
| `attendance_confirmed_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `attendance_confirmed_at` | DATETIME | yes |  |  |  |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE RESTRICT |

**Indexes**

- `idx_meetings_org_date` (`organization_id`, `meeting_date`)
- `idx_meetings_org_review` (`organization_id`, `attendance_review`)
- `idx_meetings_org_status` (`organization_id`, `status`)
- `idx_meetings_org_type` (`organization_id`, `meeting_type`)
- `ix_meetings_event_id` (`event_id`)
- `ix_meetings_location_id` (`location_id`)
- `ix_meetings_meeting_date` (`meeting_date`)

## Member Supervisors

### `member_supervisor_assignments`

**MemberSupervisorAssignment** · `app/models/member_supervisor.py`

> One stretch of time during which ``supervisor_id`` supervised ``member_id``. **At most one open row per member, enforced by the database.** MySQL has no partial unique index, so ``open_marker`` is a stored generated column that is 1 while ``ends_on`` is NULL and NULL once the row is closed; the unique key on ``(member_id, open_marker)`` then admits one open row and any number of closed ones, because MySQL treats NULLs as distinct. The expression reads ``ends_on`` only: MySQL refuses a stored generated column whose base column carries a foreign key with a referential action, and ``member_id`` is CASCADE. The service also takes the member's row lock before reading, so two concurrent changes queue rather than one failing on the key. **``supervisor_id`` is SET NULL, not CASCADE.** The rows are the *member's* history; hard-deleting the officer who once supervised them must not erase the record that the member had a supervisor over those dates. The row keeps its dates and reads "a former member". An open row left pointing at nobody is reported as no current supervisor, and setting a new one closes it as usual. ``member_id`` is CASCADE: the history belongs to the member and goes with them. "Never supervises themselves" is a service rule, not a CHECK, for the reason the ``Evaluation`` model gives: MySQL refuses a CHECK naming a column whose foreign key has a referential action.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `member_id` | VARCHAR(36) | no | FK |  | → `users.id` ON DELETE CASCADE |
| `supervisor_id` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `starts_on` | DATE | no |  |  |  |
| `ends_on` | DATE | yes |  |  |  |
| `open_marker` | INTEGER | yes |  | server default |  |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `created_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `ix_member_supervisor_assignments_org_member` (`organization_id`, `member_id`, `starts_on`)
- `ix_member_supervisor_assignments_org_supervisor` (`organization_id`, `supervisor_id`)

**Constraints**

- CHECK `ck_member_supervisor_assignments_date_order`: `ends_on IS NULL OR ends_on >= starts_on`
- UNIQUE `uq_member_supervisor_assignments_open` (`member_id`, `open_marker`)

## Member_Position_Term

### `member_position_terms`

**MemberPositionTerm** · `app/models/member_position_term.py`

> One stretch of time during which ``user_id`` held ``position_id``. **At most one open term per member and position, enforced by the database.** MySQL has no partial unique index, so ``open_marker`` is a stored generated column that is 1 while ``ended_at`` is NULL and NULL once the term is closed; the unique key on ``(user_id, position_id, open_marker)`` then admits one open term and any number of closed ones, because MySQL treats NULLs as distinct. The expression reads ``ended_at`` only: MySQL refuses a stored generated column whose base column carries a foreign key with a referential action. The ``user_positions`` primary key is what serializes two concurrent assignments of the same pair, so the unique key is a backstop rather than the lock. **The history outlives the position.** ``position_id`` is SET NULL, and ``position_name`` / ``position_kind`` are copied at assignment, so a position deleted outright leaves its terms readable under the name it had. Deleting a position closes its open terms first (see ``_close_terms_of_deleted_positions``). ``user_id`` is CASCADE: the history is the member's and goes with a hard-deleted member, as their ``user_positions`` rows do. ``assigned_by`` / ``ended_by`` are SET NULL so hard-deleting the officer who made a change keeps the dates.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `user_id` | VARCHAR(36) | no | FK |  | → `users.id` ON DELETE CASCADE |
| `position_id` | VARCHAR(36) | yes | FK, IDX |  | → `positions.id` ON DELETE SET NULL |
| `position_name` | VARCHAR(100) | no |  |  |  |
| `position_kind` | VARCHAR(20) | yes |  |  |  |
| `started_at` | DATETIME | no |  |  |  |
| `ended_at` | DATETIME | yes |  |  |  |
| `started_precision` | ENUM(`day`, `month`, `year`) | no |  | `day` |  |
| `started_circa` | BOOL | no |  | `0` |  |
| `ended_precision` | ENUM(`day`, `month`, `year`) | no |  | `day` |  |
| `ended_circa` | BOOL | no |  | `0` |  |
| `open_marker` | INTEGER | yes |  | server default |  |
| `assigned_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `ended_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |

**Indexes**

- `ix_member_position_terms_org_user` (`organization_id`, `user_id`, `started_at`)
- `ix_member_position_terms_position` (`position_id`)

**Constraints**

- CHECK `ck_member_position_terms_date_order`: `ended_at IS NULL OR ended_at >= started_at`
- UNIQUE `uq_member_position_terms_open` (`user_id`, `position_id`, `open_marker`)

## Member_Rank_Term

### `member_rank_terms`

**MemberRankTerm** · `app/models/member_rank_term.py`

> One stretch of time during which ``user_id`` held ``rank_code``. At most one open term per member, enforced by ``open_marker``: 1 while the term is open and NULL once it is closed, and MySQL treats NULLs in a unique key as distinct. ``rank_name`` is copied so a rank deleted later leaves its terms readable. ``user_id`` is CASCADE, as for position terms: the history is the member's.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `user_id` | VARCHAR(36) | no | FK |  | → `users.id` ON DELETE CASCADE |
| `rank_code` | VARCHAR(100) | no |  |  |  |
| `rank_name` | VARCHAR(200) | no |  |  |  |
| `started_at` | DATETIME | yes |  |  |  |
| `ended_at` | DATETIME | yes |  |  |  |
| `open_marker` | INTEGER | yes |  | server default |  |

**Indexes**

- `ix_member_rank_terms_org_user` (`organization_id`, `user_id`)

**Constraints**

- CHECK `ck_member_rank_terms_date_order`: `ended_at IS NULL OR started_at IS NULL OR ended_at >= started_at`
- UNIQUE `uq_member_rank_terms_open` (`user_id`, `open_marker`)

## Membership Pipeline

### `membership_pipeline_steps`

**MembershipPipelineStep** · `app/models/membership_pipeline.py`

> A single step within a membership pipeline. Steps can be action-based (send email, schedule meeting), checkbox-based (mark complete), or note-based (add comments). Coordinators can add, remove, and reorder steps.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `pipeline_id` | VARCHAR(36) | no | FK, UQ-IDX |  | → `membership_pipelines.id` ON DELETE CASCADE |
| `name` | VARCHAR(255) | no |  |  |  |
| `description` | TEXT | yes |  |  |  |
| `step_type` | ENUM(`action`, `checkbox`, `note`, `form_submission`, `document_upload`, `election_vote`, `manual_approval`, `meeting`, `status_page_toggle`, `automated_email`, `reference_check`, `checklist`, `interview_requirement`, `multi_approval`, `medical_screening`, `follow_up_form`) | no |  | `checkbox` |  |
| `action_type` | ENUM(`send_email`, `schedule_meeting`, `collect_document`, `custom`) | yes |  |  |  |
| `is_first_step` | BOOL | yes |  | `False` |  |
| `is_final_step` | BOOL | yes |  | `False` |  |
| `sort_order` | INTEGER | no |  | `0` |  |
| `email_template_id` | VARCHAR(36) | yes | FK, IDX |  | → `email_templates.id` ON DELETE SET NULL |
| `required` | BOOL | yes |  | `True` |  |
| `config` | JSON | yes |  | `dict()` |  |
| `inactivity_timeout_days` | INTEGER | yes |  |  |  |
| `notify_prospect_on_completion` | BOOL | no |  | `0` |  |
| `public_visible` | BOOL | no |  | `1` |  |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `ix_membership_pipeline_steps_email_template_id` (`email_template_id`)
- UNIQUE `uq_pipeline_step_order` (`pipeline_id`, `sort_order`)

### `membership_pipelines`

**MembershipPipeline** · `app/models/membership_pipeline.py`

> Pipeline definition for prospective member onboarding. Each organization can have multiple pipelines (e.g., from templates) but only one is marked as the default active pipeline.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `name` | VARCHAR(255) | no |  |  |  |
| `description` | TEXT | yes |  |  |  |
| `is_template` | BOOL | yes | IDX | `False` |  |
| `is_default` | BOOL | yes |  | `False` |  |
| `is_active` | BOOL | yes | IDX | `True` |  |
| `auto_transfer_on_approval` | BOOL | yes |  | `False` |  |
| `inactivity_config` | JSON | yes |  | `dict()` |  |
| `conversion_config` | JSON | yes |  |  |  |
| `public_status_enabled` | BOOL | no |  | `0` |  |
| `public_show_future_stages` | BOOL | no |  | `1` |  |
| `report_stage_groups` | JSON | yes |  | `list()` |  |
| `recruitment_paused` | BOOL | no |  | `0` |  |
| `recruitment_pause_mode` | VARCHAR(20) | no |  | `hold` |  |
| `recruitment_pause_freezes_applicants` | BOOL | no |  | `0` |  |
| `recruitment_pause_message` | TEXT | yes |  |  |  |
| `recruitment_paused_at` | DATETIME | yes |  |  |  |
| `recruitment_paused_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `recruitment_reopens_at` | DATETIME | yes |  |  |  |
| `recruitment_hold_retention_days` | INTEGER | yes |  |  |  |
| `created_by` | VARCHAR(36) | yes | FK, IDX |  | → `users.id` ON DELETE RESTRICT |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `idx_pipeline_org_default` (`organization_id`, `is_default`)
- `idx_pipeline_org_template` (`organization_id`, `is_template`)
- `ix_membership_pipelines_created_by` (`created_by`)
- `ix_membership_pipelines_is_active` (`is_active`)
- `ix_membership_pipelines_is_template` (`is_template`)

### `prospect_activity_log`

**ProspectActivityLog** · `app/models/membership_pipeline.py`

> Audit trail for prospect-related actions. Records every meaningful action taken on a prospect for accountability and history tracking.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `prospect_id` | VARCHAR(36) | no | FK, IDX |  | → `prospective_members.id` ON DELETE CASCADE |
| `action` | VARCHAR(100) | no | IDX |  |  |
| `details` | JSON | yes |  |  |  |
| `performed_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `created_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `idx_activity_log_action` (`action`)
- `idx_activity_log_prospect` (`prospect_id`)

### `prospect_assignments`

**ProspectAssignment** · `app/models/membership_pipeline.py`

> A member assigned to one applicant, as case manager or interviewer. The assignment is itself the grant: a member holding no pipeline permission (a board member asked to interview) reaches the applicant through it, and a holder of view or manage without ``prospective_members.view_all`` sees only the applicants they are assigned to. One row per member per role per applicant (``uq_prospect_assignment``), so assigning twice is a no-op. ``role`` is a String rather than a database ENUM so a later role needs no column rewrite; AssignmentRole is checked on every write.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `prospect_id` | VARCHAR(36) | no | FK, UQ-IDX |  | → `prospective_members.id` ON DELETE CASCADE |
| `user_id` | VARCHAR(36) | no | FK, IDX |  | → `users.id` ON DELETE CASCADE |
| `role` | VARCHAR(20) | no |  |  |  |
| `assigned_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `created_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `idx_prospect_assignment_org` (`organization_id`)
- `idx_prospect_assignment_user` (`user_id`, `organization_id`)
- UNIQUE `uq_prospect_assignment` (`prospect_id`, `user_id`, `role`)

### `prospect_documents`

**ProspectDocument** · `app/models/membership_pipeline.py`

> Document uploaded for a prospective member. Tracks files attached during the pipeline process, such as ID photos, background checks, certifications, etc.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `prospect_id` | VARCHAR(36) | no | FK, IDX |  | → `prospective_members.id` ON DELETE CASCADE |
| `step_id` | VARCHAR(36) | yes | FK |  | → `membership_pipeline_steps.id` ON DELETE SET NULL |
| `document_type` | VARCHAR(100) | no |  |  |  |
| `file_name` | VARCHAR(255) | no |  |  |  |
| `file_path` | VARCHAR(500) | no |  |  |  |
| `file_size` | INTEGER | yes |  | `0` |  |
| `mime_type` | VARCHAR(100) | yes |  |  |  |
| `uploaded_by` | VARCHAR(36) | yes | FK, IDX |  | → `users.id` ON DELETE SET NULL |
| `uploaded_by_applicant` | BOOL | no |  | `0` |  |
| `created_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `idx_prospect_doc_prospect` (`prospect_id`)
- `ix_prospect_documents_uploaded_by` (`uploaded_by`)

### `prospect_election_packages`

**ProspectElectionPackage** · `app/models/membership_pipeline.py`

> Election package for a prospective member. Bundles applicant information for the membership vote, integrating with the Elections module.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `prospect_id` | VARCHAR(36) | no | FK, IDX |  | → `prospective_members.id` ON DELETE CASCADE |
| `pipeline_id` | VARCHAR(36) | yes | FK |  | → `membership_pipelines.id` ON DELETE SET NULL |
| `step_id` | VARCHAR(36) | yes | FK |  | → `membership_pipeline_steps.id` ON DELETE SET NULL |
| `election_id` | VARCHAR(36) | yes | FK |  | → `elections.id` ON DELETE SET NULL |
| `status` | VARCHAR(20) | no | IDX | `draft` |  |
| `applicant_snapshot` | JSON | yes |  | `dict()` |  |
| `coordinator_notes` | TEXT(16777215) | yes |  |  |  |
| `package_config` | JSON | yes |  | `dict()` |  |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `idx_election_pkg_prospect` (`prospect_id`)
- `idx_election_pkg_status` (`status`)

### `prospect_event_links`

**ProspectEventLink** · `app/models/membership_pipeline.py`

> Links a prospective member to an upcoming event. Allows coordinators to associate relevant events (e.g., meetings, trainings, social gatherings) with a prospect so they can be invited or tracked against those events.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `prospect_id` | VARCHAR(36) | no | FK, UQ-IDX |  | → `prospective_members.id` ON DELETE CASCADE |
| `event_id` | VARCHAR(36) | no | FK, IDX |  | → `events.id` ON DELETE CASCADE |
| `notes` | TEXT | yes |  |  |  |
| `linked_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `created_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- UNIQUE `idx_prospect_event_link_unique` (`prospect_id`, `event_id`)
- `ix_prospect_event_links_event_id` (`event_id`)

### `prospect_form_requests`

**ProspectFormRequest** · `app/models/membership_pipeline.py`

> A follow-up form sent to one applicant from one Follow-up Form stage. The applicant opens it from an emailed link that needs no sign-in, so the link's token is a bearer credential, stored like the status-page token: ``token_hash`` (SHA-256) is the only column a lookup matches on, and ``token`` is kept encrypted only so a resend can repeat the same link. It is a separate credential from the status-page token on purpose: that one lapses after 30 days without a view and can be switched off per pipeline, and this link must keep working until the form is submitted. One row per applicant per stage (``uq_prospect_form_request_step``): the stage-entry send and the coordinator's Send now both resolve to it, so a retried or repeated send repeats the same link and never issues a second one (CLAUDE.md pitfall #36).

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `prospect_id` | VARCHAR(36) | no | FK, UQ-IDX |  | → `prospective_members.id` ON DELETE CASCADE |
| `step_id` | VARCHAR(36) | yes | FK |  | → `membership_pipeline_steps.id` ON DELETE SET NULL |
| `form_id` | VARCHAR(36) | yes | FK, IDX |  | → `forms.id` ON DELETE SET NULL |
| `token` | TEXT | yes |  |  |  |
| `token_hash` | VARCHAR(64) | yes | UQ-IDX |  |  |
| `first_sent_at` | DATETIME | yes |  |  |  |
| `last_sent_at` | DATETIME | yes |  |  |  |
| `reminder_count` | INTEGER | no |  | `0` |  |
| `last_reminder_at` | DATETIME | yes |  |  |  |
| `draft_data` | TEXT | yes |  |  |  |
| `draft_saved_at` | DATETIME | yes |  |  |  |
| `submission_id` | VARCHAR(36) | yes | FK |  | → `form_submissions.id` ON DELETE SET NULL |
| `submitted_at` | DATETIME | yes |  |  |  |
| `changes` | TEXT | yes |  |  |  |
| `contact_changed` | BOOL | no |  | `0` |  |
| `contact_change_reviewed_at` | DATETIME | yes |  |  |  |
| `contact_change_reviewed_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `idx_prospect_form_request_org` (`organization_id`)
- `ix_prospect_form_requests_form_id` (`form_id`)
- UNIQUE `uq_prospect_form_request_step` (`prospect_id`, `step_id`)
- UNIQUE `uq_prospect_form_request_token_hash` (`token_hash`)

### `prospect_interviews`

**ProspectInterview** · `app/models/membership_pipeline.py`

> Interview record for a prospective member. Tracks interviews conducted by department members (membership coordinators, chiefs, presidents, etc.) at different stages of the pipeline. Multiple interviewers can submit their own notes and recommendations.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `prospect_id` | VARCHAR(36) | no | FK, IDX |  | → `prospective_members.id` ON DELETE CASCADE |
| `pipeline_id` | VARCHAR(36) | yes | FK |  | → `membership_pipelines.id` ON DELETE SET NULL |
| `step_id` | VARCHAR(36) | yes | FK |  | → `membership_pipeline_steps.id` ON DELETE SET NULL |
| `interviewer_id` | VARCHAR(36) | yes | FK, IDX |  | → `users.id` ON DELETE SET NULL |
| `interviewer_role` | VARCHAR(100) | yes |  |  |  |
| `interviewer_positions` | JSON | yes |  |  |  |
| `notes` | TEXT(16777215) | yes |  |  |  |
| `recommendation` | ENUM(`recommend`, `recommend_with_reservations`, `do_not_recommend`, `undecided`) | yes |  |  |  |
| `recommendation_notes` | TEXT(16777215) | yes |  |  |  |
| `interview_date` | DATETIME | yes |  |  |  |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `idx_interview_interviewer` (`interviewer_id`)
- `idx_interview_prospect_interviewer` (`prospect_id`, `interviewer_id`)

### `prospect_references`

**ProspectReference** · `app/models/membership_pipeline.py`

> One person asked about an applicant: who, when contacted, and the outcome. A Reference Check stage is graded on the rows recorded against it (prospect_reference_service.reference_check_progress).

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `prospect_id` | VARCHAR(36) | no | FK, IDX |  | → `prospective_members.id` ON DELETE CASCADE |
| `step_id` | VARCHAR(36) | yes | FK, IDX |  | → `membership_pipeline_steps.id` ON DELETE SET NULL |
| `name` | VARCHAR(200) | no |  |  |  |
| `reference_type` | VARCHAR(100) | yes |  |  |  |
| `contact_info` | TEXT | yes |  |  |  |
| `notes` | TEXT | yes |  |  |  |
| `contacted_on` | DATE | yes |  |  |  |
| `outcome` | ENUM(`favorable`, `reservations`, `unfavorable`, `not_reached`) | yes |  |  |  |
| `recorded_by` | VARCHAR(36) | yes | FK, IDX |  | → `users.id` ON DELETE SET NULL |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `idx_prospect_reference_prospect_step` (`prospect_id`, `step_id`)
- `idx_prospect_reference_recorder` (`recorded_by`)
- `idx_prospect_reference_step` (`step_id`)

### `prospect_step_progress`

**ProspectStepProgress** · `app/models/membership_pipeline.py`

> Tracks a prospect's progress on each pipeline step. One record per prospect-step combination, updated as the prospect advances through the pipeline.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `prospect_id` | VARCHAR(36) | no | FK, UQ-IDX |  | → `prospective_members.id` ON DELETE CASCADE |
| `step_id` | VARCHAR(36) | no | FK, IDX |  | → `membership_pipeline_steps.id` ON DELETE CASCADE |
| `status` | ENUM(`pending`, `in_progress`, `completed`, `skipped`) | no |  | `pending` |  |
| `entered_at` | DATETIME | yes |  |  |  |
| `completed_at` | DATETIME | yes |  |  |  |
| `completed_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `notes` | TEXT | yes |  |  |  |
| `action_result` | JSON | yes |  |  |  |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- UNIQUE `idx_step_progress_prospect_step` (`prospect_id`, `step_id`)
- `ix_prospect_step_progress_step_id` (`step_id`)

### `prospective_members`

**ProspectiveMember** · `app/models/membership_pipeline.py`

> Prospective member record, kept separate from the users table. Only copied to the users table when elected into membership, either automatically or via manual transfer by the coordinator.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, UQ-IDX |  | → `organizations.id` ON DELETE CASCADE |
| `pipeline_id` | VARCHAR(36) | yes | FK, IDX |  | → `membership_pipelines.id` ON DELETE SET NULL |
| `first_name` | VARCHAR(100) | no |  |  |  |
| `last_name` | VARCHAR(100) | no |  |  |  |
| `email` | TEXT | no |  |  |  |
| `email_hash` | VARCHAR(64) | yes |  |  |  |
| `phone` | TEXT | yes |  |  |  |
| `mobile` | TEXT | yes |  |  |  |
| `date_of_birth` | TEXT | yes |  |  |  |
| `address_street` | TEXT | yes |  |  |  |
| `address_city` | TEXT | yes |  |  |  |
| `address_state` | TEXT | yes |  |  |  |
| `address_zip` | TEXT | yes |  |  |  |
| `interest_reason` | TEXT(16777215) | yes |  |  |  |
| `referral_source` | VARCHAR(255) | yes |  |  |  |
| `referred_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `desired_membership_type` | VARCHAR(50) | yes |  |  |  |
| `target_role_id` | VARCHAR(36) | yes | FK |  | → `positions.id` ON DELETE SET NULL |
| `current_step_id` | VARCHAR(36) | yes | FK |  | → `membership_pipeline_steps.id` ON DELETE SET NULL |
| `status` | ENUM(`active`, `on_hold`, `approved`, `rejected`, `withdrawn`, `inactive`, `transferred`) | no | IDX | `active` |  |
| `metadata` | JSON | yes |  | `dict()` |  |
| `form_submission_id` | VARCHAR(36) | yes | FK |  | → `form_submissions.id` ON DELETE SET NULL |
| `status_token` | TEXT | yes |  |  |  |
| `status_token_hash` | VARCHAR(64) | yes | UQ, UQ-IDX |  |  |
| `status_token_created_at` | DATETIME | yes |  |  |  |
| `transferred_user_id` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `transferred_at` | DATETIME | yes |  |  |  |
| `identity_edited_by_applicant_at` | DATETIME | yes |  |  |  |
| `deactivated_at` | DATETIME | yes |  |  |  |
| `deactivated_reason` | TEXT(16777215) | yes |  |  |  |
| `reactivated_at` | DATETIME | yes |  |  |  |
| `withdrawn_at` | DATETIME | yes |  |  |  |
| `withdrawal_reason` | TEXT(16777215) | yes |  |  |  |
| `inactive_since` | DATETIME | yes |  |  |  |
| `recruitment_hold` | VARCHAR(20) | yes |  |  |  |
| `notes` | TEXT(16777215) | yes |  |  |  |
| `active_email_hash` | VARCHAR(64) | yes |  | server default |  |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `idx_prospect_org_email_hash` (`organization_id`, `email_hash`)
- `idx_prospect_org_pipeline` (`organization_id`, `pipeline_id`)
- `idx_prospect_org_status` (`organization_id`, `status`)
- `ix_prospective_members_pipeline_id` (`pipeline_id`)
- `ix_prospective_members_status` (`status`)
- UNIQUE `ix_prospective_members_status_token_hash` (`status_token_hash`)
- UNIQUE `uq_prospect_org_active_email_hash` (`organization_id`, `active_email_hash`)

## Nfc_Tag

### `nfc_card_taps`

**NfcCardTap** · `app/models/nfc_tag.py`

> One tap of a card at a station or a room kiosk, whatever its outcome. Refusals are recorded as well as check-ins, because a refusal is the event an officer is usually asked about ("my card didn't work at the meeting"). The audit log keeps its own entries for taps that moved attendance; this table exists so the ID-card screen can filter by card, member and outcome without parsing audit JSON, and it is purged after the organization's retention period (``nfc_id_cards.tap_retention_months``). ``tag_id`` and ``user_id`` are SET NULL rather than CASCADE: deleting a mis-registered card must not erase the record that a tap happened, and the tap is evidence about the reader as much as about the member.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `tag_id` | VARCHAR(36) | yes | FK |  | → `nfc_tags.id` ON DELETE SET NULL |
| `user_id` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `unknown_uid_hash` | VARCHAR(64) | yes |  |  |  |
| `source` | ENUM(`station`, `kiosk`) | no |  |  |  |
| `location_id` | VARCHAR(36) | yes | FK |  | → `locations.id` ON DELETE SET NULL |
| `operator_id` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `target_type` | ENUM(`shift`, `event`, `admin_hours`) | yes |  |  |  |
| `target_id` | VARCHAR(36) | yes |  |  |  |
| `target_name` | VARCHAR(255) | yes |  |  |  |
| `outcome` | ENUM(`checked_in`, `checked_out`, `already_checked_in`, `already_checked_out`, `unknown_card`, `card_inactive`, `member_inactive`, `refused`) | no |  |  |  |
| `tapped_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `idx_nfc_card_tap_org_location` (`organization_id`, `location_id`)
- `idx_nfc_card_tap_org_tag` (`organization_id`, `tag_id`)
- `idx_nfc_card_tap_org_time` (`organization_id`, `tapped_at`)
- `idx_nfc_card_tap_org_user` (`organization_id`, `user_id`)

### `nfc_tags`

**NfcTag** · `app/models/nfc_tag.py`

> An NFC credential (ID card) issued to a member. SECURITY — the UID is stored **hashed**, never in clear text. A card UID is the whole of the secret: anything holding one can be cloned onto a writable tag, so a leaked database dump would otherwise be a stack of working ID cards. Lookups are by hash of the normalized UID, which is why ``uid_hash`` carries the unique constraint and there is no column holding the UID itself. ``uid_preview`` keeps the last four characters so an officer can tell two cards apart on screen and match one against the number printed on the card.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `user_id` | VARCHAR(36) | no | FK, IDX |  | → `users.id` ON DELETE CASCADE |
| `uid_hash` | VARCHAR(64) | no |  |  |  |
| `uid_preview` | VARCHAR(8) | no |  |  |  |
| `credential_type` | ENUM(`serial`, `written`) | no |  | `serial` |  |
| `label` | VARCHAR(100) | yes |  |  |  |
| `status` | ENUM(`active`, `suspended`, `lost`, `revoked`) | no | IDX | `active` |  |
| `issued_at` | DATETIME | no |  | `now()` |  |
| `last_used_at` | DATETIME | yes |  |  |  |
| `revoked_at` | DATETIME | yes |  |  |  |
| `revoked_reason` | TEXT | yes |  |  |  |
| `auto_suspended` | BOOL | no |  | `0` |  |
| `issued_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `created_at` | DATETIME | no |  | `now()` |  |
| `updated_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `idx_nfc_tag_org_user` (`organization_id`, `user_id`)
- `ix_nfc_tags_organization_id` (`organization_id`)
- `ix_nfc_tags_status` (`status`)
- `ix_nfc_tags_user_id` (`user_id`)

**Constraints**

- UNIQUE `uq_nfc_tag_org_uid` (`organization_id`, `uid_hash`)

## Notifications

### `department_message_deliveries`

**DepartmentMessageDelivery** · `app/models/notification.py`

> Durable, per-recipient claim and result for an external delivery.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `message_id` | VARCHAR(36) | no | FK, IDX |  | → `department_messages.id` ON DELETE CASCADE |
| `recipient_id` | VARCHAR(36) | no | FK |  | → `users.id` ON DELETE CASCADE |
| `channel` | VARCHAR(16) | no |  |  |  |
| `status` | VARCHAR(16) | no | IDX | `pending` |  |
| `idempotency_key` | VARCHAR(255) | no | UQ |  |  |
| `attempted_at` | DATETIME | yes |  | `now()` |  |
| `delivered_at` | DATETIME | yes |  |  |  |
| `error` | TEXT | yes |  |  |  |
| `attempt_count` | INTEGER | no |  | `1` |  |
| `next_attempt_at` | DATETIME | yes |  |  |  |

**Indexes**

- `idx_dept_msg_delivery_due` (`status`, `next_attempt_at`)
- `idx_dept_msg_delivery_message` (`message_id`)

**Constraints**

- UNIQUE `uq_department_message_deliveries_idempotency_key` (`idempotency_key`)
- UNIQUE `uq_dept_msg_delivery_recipient_channel` (`message_id`, `recipient_id`, `channel`)

### `department_message_reads`

**DepartmentMessageRead** · `app/models/notification.py`

> Tracks which users have read/acknowledged a department message.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `message_id` | VARCHAR(36) | no | FK |  | → `department_messages.id` ON DELETE CASCADE |
| `user_id` | VARCHAR(36) | no | FK, IDX |  | → `users.id` ON DELETE CASCADE |
| `read_at` | DATETIME | yes |  | `now()` |  |
| `acknowledged_at` | DATETIME | yes |  |  |  |

**Indexes**

- `idx_dept_msg_read_user` (`user_id`)

**Constraints**

- UNIQUE `uq_dept_msg_read_user` (`message_id`, `user_id`)

### `department_message_recipients`

**DepartmentMessageRecipient** · `app/models/notification.py`

> Durable, queryable delivery and resolution state for one recipient.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `message_id` | VARCHAR(36) | no | FK |  | → `department_messages.id` ON DELETE CASCADE |
| `user_id` | VARCHAR(36) | no | FK |  | → `users.id` ON DELETE CASCADE |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `read_at` | DATETIME | yes |  |  |  |
| `acknowledged_at` | DATETIME | yes |  |  |  |
| `previous_acknowledged_at` | DATETIME | yes |  |  |  |
| `cleared_at` | DATETIME | yes |  |  |  |
| `revoked_at` | DATETIME | yes |  |  |  |

**Indexes**

- `idx_dept_msg_recipient_org_user_message` (`organization_id`, `user_id`, `message_id`)
- `idx_dept_msg_recipient_unacknowledged` (`organization_id`, `user_id`, `acknowledged_at`)
- `idx_dept_msg_recipient_unread` (`organization_id`, `user_id`, `read_at`)

**Constraints**

- UNIQUE `uq_dept_msg_recipient_user` (`message_id`, `user_id`)

### `department_messages`

**DepartmentMessage** · `app/models/notification.py`

> Department Message model Represents an internal message/announcement sent by leadership to department members. Messages can target all members, specific roles, statuses, or individual members. They appear on the dashboard and remain visible until dismissed or expired.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `title` | VARCHAR(500) | no |  |  |  |
| `body` | TEXT | no |  |  |  |
| `priority` | ENUM(`normal`, `important`, `urgent`) | no |  | `normal` |  |
| `target_type` | ENUM(`all`, `roles`, `statuses`, `members`) | no |  | `all` |  |
| `target_roles` | JSON | yes |  |  |  |
| `target_statuses` | JSON | yes |  |  |  |
| `target_member_ids` | JSON | yes |  |  |  |
| `is_pinned` | BOOL | yes |  | `False` |  |
| `is_active` | BOOL | yes |  | `True` |  |
| `is_persistent` | BOOL | no |  | `0` |  |
| `requires_acknowledgment` | BOOL | yes |  | `False` |  |
| `ack_requests` | INTEGER | no |  | `0` |  |
| `posted_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `expires_at` | DATETIME | yes |  |  |  |
| `deleted_at` | DATETIME | yes |  |  |  |
| `scheduled_at` | DATETIME | yes | IDX |  |  |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `idx_dept_msg_org_active_expires` (`organization_id`, `is_active`, `expires_at`)
- `idx_dept_msg_org_pinned` (`organization_id`, `is_pinned`)
- `idx_dept_msg_scheduled_at` (`scheduled_at`)

### `notification_logs`

**NotificationLog** · `app/models/notification.py`

> Notification Log model Records sent notifications for tracking and debugging.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `rule_id` | VARCHAR(36) | yes | FK, IDX |  | → `notification_rules.id` ON DELETE SET NULL |
| `recipient_id` | VARCHAR(36) | yes | FK, IDX |  | → `users.id` ON DELETE SET NULL |
| `recipient_email` | TEXT | yes |  |  |  |
| `department_message_id` | VARCHAR(36) | yes | FK |  | → `department_messages.id` ON DELETE CASCADE |
| `channel` | ENUM(`email`, `in_app`) | no |  |  |  |
| `subject` | VARCHAR(500) | yes |  |  |  |
| `message` | TEXT | yes |  |  |  |
| `category` | VARCHAR(50) | yes | IDX |  |  |
| `sent_at` | DATETIME | no |  | `now()` |  |
| `delivered` | BOOL | yes |  | `_delivered_default()` |  |
| `read` | BOOL | yes |  | `False` |  |
| `read_at` | DATETIME | yes |  |  |  |
| `pinned` | BOOL | no |  | `0` |  |
| `error` | TEXT | yes |  |  |  |
| `action_url` | VARCHAR(500) | yes |  |  |  |
| `metadata` | JSON | yes |  |  |  |
| `expires_at` | DATETIME | yes | IDX |  |  |
| `created_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `idx_notif_logs_org_sent` (`organization_id`, `sent_at`)
- `idx_notif_logs_recipient` (`recipient_id`)
- `idx_notif_logs_recipient_sent` (`organization_id`, `recipient_id`, `sent_at`, `id`)
- `ix_notification_logs_category` (`category`)
- `ix_notification_logs_expires_at` (`expires_at`)
- `ix_notification_logs_rule_id` (`rule_id`)

**Constraints**

- UNIQUE `uq_notif_dept_message_recipient_channel` (`department_message_id`, `recipient_id`, `channel`)

### `notification_rules`

**NotificationRule** · `app/models/notification.py`

> Notification Rule model Defines automated notification rules for an organization.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `name` | VARCHAR(255) | no |  |  |  |
| `description` | TEXT | yes |  |  |  |
| `trigger` | ENUM(`event_reminder`, `training_expiry`, `schedule_change`, `new_member`, `member_dropped`, `maintenance_due`, `election_started`, `form_submitted`, `action_item_assigned`, `meeting_scheduled`, `document_uploaded`, `suggestion_submitted`, `equipment_request_update`, `medical_screening_expiry`, `medical_clearance_digest`, `inventory_request_submitted`) | no |  |  |  |
| `category` | ENUM(`events`, `training`, `scheduling`, `members`, `maintenance`, `general`) | no |  | `general` |  |
| `channel` | ENUM(`email`, `in_app`) | no |  | `in_app` |  |
| `enabled` | BOOL | yes |  | `True` |  |
| `config` | JSON | yes |  |  |  |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE RESTRICT |

**Indexes**

- `idx_notif_rules_org_enabled` (`organization_id`, `enabled`)
- `idx_notif_rules_org_trigger` (`organization_id`, `trigger`)

### `push_subscriptions`

**PushSubscription** · `app/models/notification.py`

> A single browser/device Web Push endpoint belonging to a user. One row per device, not per user: a member may install the PWA on a phone and a station tablet and expects both to ring. Endpoints are issued by the browser's push service and are opaque; `p256dh` and `auth` are the client's public key and shared secret, required to encrypt the payload so the push service (Apple/Google/Mozilla) cannot read it. Rows are removed when the push service reports the endpoint is gone (HTTP 404/410), which happens when the user uninstalls the PWA or clears site data — there is no unsubscribe callback to rely on.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `user_id` | VARCHAR(36) | no | FK, IDX |  | → `users.id` ON DELETE CASCADE |
| `endpoint` | TEXT | no |  |  |  |
| `endpoint_hash` | VARCHAR(64) | no |  |  |  |
| `p256dh` | VARCHAR(255) | no |  |  |  |
| `auth` | VARCHAR(255) | no |  |  |  |
| `user_agent` | VARCHAR(500) | yes |  |  |  |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `last_used_at` | DATETIME | yes |  |  |  |

**Indexes**

- `idx_push_sub_org_user` (`organization_id`, `user_id`)
- `ix_push_subscriptions_organization_id` (`organization_id`)
- `ix_push_subscriptions_user_id` (`user_id`)

**Constraints**

- UNIQUE `uq_push_sub_endpoint` (`endpoint_hash`)

## Onboarding

### `encryption_key_custody`

**EncryptionKeyCustody** · `app/models/onboarding.py`

> An administrator's confirmation that the installation's encryption key is stored somewhere other than the server and its backups. One row per key, identified by its fingerprint (``file_encryption.current_key_fingerprint()``), never by the key itself. A rotated key has a new fingerprint and so needs confirming again: the old confirmation was about a key that no longer protects new files. Installation-wide, like the key it describes, so it carries no organization_id.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `key_fingerprint` | VARCHAR(16) | no |  |  |  |
| `confirmed_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `confirmed_via` | VARCHAR(20) | no |  |  |  |
| `confirmed_at` | DATETIME | no |  | `now()` |  |

**Constraints**

- UNIQUE `uq_encryption_key_custody_key` (`key_fingerprint`)

### `onboarding_sessions`

**OnboardingSessionModel** · `app/models/onboarding.py`

> Server-side onboarding session storage SECURITY: Stores sensitive onboarding data encrypted server-side instead of in browser sessionStorage. This prevents passwords, API keys, and secrets from being exposed in the browser. Session data includes: - Department configuration - Email/authentication settings (encrypted) - File storage configuration (encrypted) - Admin user credentials (encrypted) - IT team information Sessions expire after 30 minutes of inactivity (see SESSION_EXPIRY_HOURS in api/v1/onboarding.py); each validated call slides the expiry forward, but never past SESSION_MAX_LIFETIME_HOURS (24h) after ``created_at``.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `session_id` | VARCHAR(64) | no | UQ, UQ-IDX |  |  |
| `data` | JSON | no |  | `dict()` |  |
| `ip_address` | VARCHAR(45) | no |  |  |  |
| `user_agent` | TEXT | yes |  |  |  |
| `expires_at` | DATETIME | no | IDX |  |  |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `ix_onboarding_sessions_expires_at` (`expires_at`)
- UNIQUE `ix_onboarding_sessions_session_id` (`session_id`)

### `onboarding_status`

**OnboardingStatus** · `app/models/onboarding.py`

> System-wide onboarding status Tracks whether the system has completed initial setup. Only one row should exist in this table.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `singleton` | INTEGER | no |  | `1` |  |
| `is_completed` | BOOL | no |  | `0` |  |
| `completed_at` | DATETIME | yes |  |  |  |
| `steps_completed` | JSON | yes |  | `dict()` |  |
| `current_step` | INTEGER | yes |  | `0` |  |
| `organization_name` | VARCHAR(255) | yes |  |  |  |
| `organization_type` | VARCHAR(50) | yes |  |  |  |
| `admin_email` | TEXT | yes |  |  |  |
| `admin_username` | VARCHAR(100) | yes |  |  |  |
| `security_keys_verified` | BOOL | yes |  | `False` |  |
| `database_verified` | BOOL | yes |  | `False` |  |
| `email_configured` | BOOL | yes |  | `False` |  |
| `enabled_modules` | JSON | yes |  | `list()` |  |
| `timezone` | VARCHAR(50) | yes |  | `'America/New_York'` |  |
| `setup_started_at` | DATETIME | yes |  | `now()` |  |
| `setup_ip_address` | VARCHAR(45) | yes |  |  |  |
| `setup_user_agent` | TEXT | yes |  |  |  |
| `setup_notes` | TEXT | yes |  |  |  |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |

**Constraints**

- UNIQUE `uq_onboarding_status_singleton` (`singleton`)

## Operational Ranks

### `operational_ranks`

**OperationalRank** · `app/models/operational_rank.py`

> Configurable operational rank for a department. Each organization maintains its own rank list. The ``rank_code`` is the machine-friendly slug stored on ``User.rank``; the ``display_name`` is shown in the UI.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK |  | → `organizations.id` ON DELETE CASCADE |
| `rank_code` | VARCHAR(100) | no |  |  |  |
| `display_name` | VARCHAR(200) | no |  |  |  |
| `description` | TEXT | yes |  |  |  |
| `sort_order` | INTEGER | no |  | `0` |  |
| `is_active` | BOOL | no |  | `1` |  |
| `eligible_positions` | JSON | yes |  | `list()` |  |
| `created_at` | DATETIME | no |  | `now()` |  |
| `updated_at` | DATETIME | no |  | `now()` |  |

**Constraints**

- UNIQUE `uq_ranks_org_code` (`organization_id`, `rank_code`)

## Org_Chart

### `org_chart_node_holders`

**OrgChartNodeHolder** · `app/models/org_chart.py`

> One person leadership listed in a seat by hand. These are stored; the people a seat gets from its link are not. Persisting the linked ones here as well would give the chart its own copy of the roster to go stale against the membership screen it is meant to follow — the whole point of the link is that there is one answer to "who is the Chief", not two.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `node_id` | VARCHAR(36) | no | FK, IDX |  | → `org_chart_nodes.id` ON DELETE CASCADE |
| `user_id` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `display_name` | VARCHAR(200) | yes |  |  |  |
| `sort_order` | INTEGER | no |  | `0` |  |
| `created_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_org_chart_node_holders_node` (`node_id`, `sort_order`)

### `org_chart_nodes`

**OrgChartNode** · `app/models/org_chart.py`

> One seat on the department's organizational chart.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `parent_id` | VARCHAR(36) | yes | FK |  | → `org_chart_nodes.id` ON DELETE SET NULL |
| `title` | VARCHAR(150) | no |  |  |  |
| `responsibility` | TEXT | yes |  |  |  |
| `position_id` | VARCHAR(36) | yes | FK |  | → `positions.id` ON DELETE SET NULL |
| `rank_code` | VARCHAR(100) | yes |  |  |  |
| `contact_email` | VARCHAR(320) | yes |  |  |  |
| `contact_phone` | VARCHAR(50) | yes |  |  |  |
| `sort_order` | INTEGER | no |  | `0` |  |
| `is_published` | BOOL | no |  | `1` |  |
| `created_at` | DATETIME | no |  | `now()` |  |
| `updated_at` | DATETIME | no |  | `now()` |  |
| `updated_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |

**Indexes**

- `ix_org_chart_nodes_org_parent` (`organization_id`, `parent_id`)

## Organization_Lock

### `organization_locks`

**OrganizationLock** · `app/models/organization_lock.py`

> One row per (organization, scope), taken with an exclusive lock. For a check that cannot be made safe by locking a single parent row: booking a room (EV-26) or enrolling a member in a program, where the check is a range read. That read has to be a locking read to see rows committed since the request's snapshot (CLAUDE.md pitfall #27), and a locking range read takes InnoDB gap locks that two *different* parents can share, so locking per room or per program let unrelated decisions deadlock on each other's inserts (the failure ``test_storefront_order_deadlock.py`` documents for the store). Not the ``organizations`` row: every insert into a table with an org foreign key takes a shared lock on it, so an exclusive lock there would stall every write in the department and deadlock against paths that lock something else first. Nothing references this table. Taken through ``app.utils.org_locks.lock_organization_scope``, which creates the row on first use.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `organization_id` | VARCHAR(36) | no | PK, FK |  | → `organizations.id` ON DELETE CASCADE |
| `scope` | VARCHAR(50) | no | PK |  |  |
| `created_at` | DATETIME | yes |  | `now()` |  |

## Organization_Officer

### `organization_officers`

**OrganizationOfficer** · `app/models/organization_officer.py`

> One department office and the member who currently holds it. ``user_id`` is the normal case: the name/email/phone are read from that member's record so they stay correct when the member updates their profile. The override columns exist for the cases a member record cannot express — an office held by someone without a login, a signature title that differs from the office label ("Fire Chief" vs. "Chief"), or a published office address that is not the holder's personal one.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK |  | → `organizations.id` ON DELETE CASCADE |
| `office_key` | VARCHAR(50) | no |  |  |  |
| `user_id` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `display_name` | VARCHAR(200) | yes |  |  |  |
| `title` | VARCHAR(150) | yes |  |  |  |
| `email` | TEXT | yes |  |  |  |
| `phone` | TEXT | yes |  |  |  |
| `created_at` | DATETIME | no |  | `now()` |  |
| `updated_at` | DATETIME | no |  | `now()` |  |
| `updated_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |

**Constraints**

- UNIQUE `uq_org_officer_org_office` (`organization_id`, `office_key`)

## Outreach_Goal

### `outreach_goals`

**OutreachGoal** · `app/models/outreach_goal.py`

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK |  | → `organizations.id` ON DELETE CASCADE |
| `year` | INTEGER | no |  |  |  |
| `measure_id` | VARCHAR(36) | yes | FK, IDX |  | → `crr_activity_measures.id` ON DELETE CASCADE |
| `outreach_metric` | VARCHAR(30) | yes |  |  |  |
| `target` | INTEGER | no |  |  |  |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `created_at` | DATETIME | no |  | `now()` |  |
| `updated_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_outreach_goals_measure` (`measure_id`)

**Constraints**

- CHECK `ck_outreach_goals_ck_outreach_goals_one_target`: `(measure_id IS NULL) <> (outreach_metric IS NULL)`
- CHECK `ck_outreach_goals_ck_outreach_goals_target`: `target > 0`
- UNIQUE `uq_outreach_goals_measure` (`organization_id`, `year`, `measure_id`)
- UNIQUE `uq_outreach_goals_metric` (`organization_id`, `year`, `outreach_metric`)

## Outside_Database

### `outside_conflicts`

**OutsideConflict** · `app/models/outside_database.py`

> A record of the other application that disagrees with The Logbook's. One for each record of theirs. A settled one is kept, so the same difference is not asked about again.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `pull_id` | VARCHAR(36) | no | FK |  | → `outside_database_pulls.id` ON DELETE CASCADE |
| `source_id` | VARCHAR(100) | no |  |  |  |
| `reason` | VARCHAR(20) | no |  |  |  |
| `content_hash` | VARCHAR(64) | no |  |  |  |
| `person` | VARCHAR(255) | no |  |  |  |
| `title` | VARCHAR(255) | no |  |  |  |
| `on_date` | DATE | yes |  |  |  |
| `theirs` | JSON | no |  |  |  |
| `ours` | JSON | no |  |  |  |
| `answer` | JSON | yes |  |  |  |
| `status` | VARCHAR(20) | no |  |  |  |
| `found_at` | DATETIME | no |  |  |  |
| `emailed_on` | DATE | yes |  |  |  |
| `settled_at` | DATETIME | yes |  |  |  |
| `settled_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |

**Indexes**

- `ix_outside_conflicts_org_status` (`organization_id`, `status`)

**Constraints**

- UNIQUE `uq_outside_conflicts_record` (`pull_id`, `source_id`)

### `outside_database_pulls`

**OutsideDatabasePull** · `app/models/outside_database.py`

> How one kind of record is read from the other database.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK |  | → `organizations.id` ON DELETE CASCADE |
| `kind` | VARCHAR(20) | no |  |  |  |
| `source_system` | VARCHAR(100) | no |  |  |  |
| `mapping` | JSON | no |  |  |  |
| `hashed_under` | VARCHAR(64) | yes |  |  |  |
| `nightly` | BOOL | no |  | `0` |  |
| `nightly_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `last_run_at` | DATETIME | yes |  |  |  |
| `last_result` | JSON | yes |  |  |  |
| `last_error` | TEXT | yes |  |  |  |
| `last_import_id` | VARCHAR(36) | yes | FK |  | → `historical_imports.id` ON DELETE SET NULL |
| `created_at` | DATETIME | no |  | `now()` |  |
| `updated_at` | DATETIME | no |  | `now()` |  |

**Constraints**

- UNIQUE `uq_outside_database_pulls_org_kind` (`organization_id`, `kind`)

### `outside_event_links`

**OutsideEventLink** · `app/models/outside_database.py`

> Which of the department's events one of the other application's is.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `pull_id` | VARCHAR(36) | no | FK |  | → `outside_database_pulls.id` ON DELETE CASCADE |
| `source_event_id` | VARCHAR(100) | no |  |  |  |
| `title` | VARCHAR(255) | no |  |  |  |
| `starts_at` | DATETIME | no |  |  |  |
| `signups` | INTEGER | no |  | `0` |  |
| `suggestions` | JSON | yes |  |  |  |
| `status` | VARCHAR(20) | no |  |  |  |
| `event_id` | VARCHAR(36) | yes | FK, IDX |  | → `events.id` ON DELETE SET NULL |
| `decided` | BOOL | no |  | `0` |  |
| `decided_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `created_at` | DATETIME | no |  | `now()` |  |
| `updated_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_outside_event_links_event` (`event_id`)
- `ix_outside_event_links_org` (`organization_id`)

**Constraints**

- UNIQUE `uq_outside_event_links_event` (`pull_id`, `source_event_id`)

### `outside_source_rows`

**OutsideSourceRow** · `app/models/outside_database.py`

> One row of the other database, as it was when it was pulled. The ledger says a row was imported; this says what it held then, so a later pull can tell a row that changed from one that did not.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `pull_id` | VARCHAR(36) | no | FK |  | → `outside_database_pulls.id` ON DELETE CASCADE |
| `source_id` | VARCHAR(100) | no |  |  |  |
| `content_hash` | VARCHAR(64) | no |  |  |  |
| `historical_import_id` | VARCHAR(36) | yes | FK, IDX |  | → `historical_imports.id` ON DELETE SET NULL |
| `created_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_outside_source_rows_import` (`historical_import_id`)
- `ix_outside_source_rows_org` (`organization_id`)

**Constraints**

- UNIQUE `uq_outside_source_rows_pull_id` (`pull_id`, `source_id`)

## Passkey

### `user_passkeys`

**UserPasskey** · `app/models/passkey.py`

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `user_id` | VARCHAR(36) | no | FK, IDX |  | → `users.id` ON DELETE CASCADE |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `credential_id` | TEXT | no |  |  |  |
| `credential_id_hash` | VARCHAR(64) | no | UQ, UQ-IDX |  |  |
| `public_key` | TEXT | no |  |  |  |
| `rp_id` | VARCHAR(255) | no |  |  |  |
| `sign_count` | BIGINT | no |  | `0` |  |
| `transports` | JSON | yes |  |  |  |
| `aaguid` | VARCHAR(36) | yes |  |  |  |
| `backed_up` | BOOL | no |  | `False` |  |
| `name` | VARCHAR(100) | no |  |  |  |
| `created_at` | DATETIME | no |  | `now()` |  |
| `last_used_at` | DATETIME | yes |  |  |  |

**Indexes**

- UNIQUE `ix_user_passkeys_credential_id_hash` (`credential_id_hash`)
- `ix_user_passkeys_organization_id` (`organization_id`)
- `ix_user_passkeys_user_id` (`user_id`)

### `webauthn_challenges`

**WebAuthnChallenge** · `app/models/passkey.py`

> A challenge handed to the browser, consumed by the response to it. Kept in the database rather than Redis because a challenge must be single-use across every worker: without Redis the per-process fallback other short-lived values use would let the response land on a worker that never issued it, and a member whose only second factor is a passkey would be locked out until Redis came back.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `user_id` | VARCHAR(36) | no | FK, IDX |  | → `users.id` ON DELETE CASCADE |
| `purpose` | VARCHAR(20) | no |  |  |  |
| `challenge` | VARCHAR(128) | no |  |  |  |
| `expires_at` | DATETIME | no |  |  |  |
| `created_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_webauthn_challenges_user_id` (`user_id`)

## Pending_File_Deletion

### `pending_file_deletions`

**PendingFileDeletion** · `app/models/pending_file_deletion.py`

> One stored file a committed delete has yet to remove. Written in the same transaction as the delete whose rows named the file, so a refused or rolled-back delete leaves no row; resolved (deleted) once the file is gone or another row is found still naming it. A row left behind is a removal a crash or an unreachable store interrupted, and the hourly sweep finishes it. The idempotency key is the row id: resolving a row is a ``DELETE ... WHERE id`` whose affected count says whether this run or an earlier one did it, and deleting a file that is already gone counts as deleted. There is deliberately no unique key on the path: two deletes of members who share a file each queue it, and a unique key would turn the second delete's commit into a misleading conflict. Duplicate rows are harmless; the first removes the file and the second finds it gone. No member column, and no foreign key to the deleted rows: nothing here identifies the person whose files these were.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `path` | TEXT | no |  |  |  |
| `area` | VARCHAR(40) | no |  |  |  |
| `reason` | VARCHAR(40) | no |  |  |  |
| `created_at` | DATETIME | no |  | `now()` |  |
| `attempts` | INTEGER | no |  | `0` |  |
| `last_attempt_at` | DATETIME | yes |  |  |  |
| `last_error` | VARCHAR(255) | yes |  |  |  |

**Indexes**

- `idx_pending_file_deletions_org` (`organization_id`)

## Public Portal

### `public_portal_access_log`

**PublicPortalAccessLog** · `app/models/public_portal.py`

> Audit log of all public portal API access. Records every request to the public API for security monitoring, anomaly detection, and compliance.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | yes | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `config_id` | VARCHAR(36) | yes | FK |  | → `public_portal_config.id` ON DELETE CASCADE |
| `api_key_id` | VARCHAR(36) | yes | FK, IDX |  | → `public_portal_api_keys.id` ON DELETE SET NULL |
| `ip_address` | VARCHAR(45) | no | IDX |  |  |
| `endpoint` | VARCHAR(255) | no | IDX |  |  |
| `method` | VARCHAR(10) | no |  |  |  |
| `status_code` | INTEGER | no | IDX |  |  |
| `response_time_ms` | INTEGER | yes |  |  |  |
| `user_agent` | TEXT | yes |  |  |  |
| `referer` | VARCHAR(500) | yes |  |  |  |
| `timestamp` | DATETIME | no | IDX | `now()` |  |
| `flagged_suspicious` | BOOL | no | IDX | `0` |  |
| `flag_reason` | TEXT | yes |  |  |  |

**Indexes**

- `idx_access_log_ip` (`ip_address`)
- `idx_access_log_org_timestamp` (`organization_id`, `timestamp`)
- `idx_access_log_suspicious` (`flagged_suspicious`)
- `idx_access_log_timestamp` (`timestamp`)
- `ix_public_portal_access_log_api_key_id` (`api_key_id`)
- `ix_public_portal_access_log_endpoint` (`endpoint`)
- `ix_public_portal_access_log_status_code` (`status_code`)

### `public_portal_api_keys`

**PublicPortalAPIKey** · `app/models/public_portal.py`

> API keys for accessing the public portal. Keys are hashed (bcrypt) before storage. Only a short selective prefix (first 16 chars: "logbook_" + 8 key chars) is stored in plaintext, both for identification and to make authentication lookups return a single candidate.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `config_id` | VARCHAR(36) | no | FK |  | → `public_portal_config.id` ON DELETE CASCADE |
| `key_hash` | VARCHAR(255) | no | UQ, UQ-IDX |  |  |
| `key_prefix` | VARCHAR(20) | no | IDX |  |  |
| `name` | VARCHAR(100) | no |  |  |  |
| `rate_limit_override` | INTEGER | yes |  |  |  |
| `expires_at` | DATETIME | yes |  |  |  |
| `last_used_at` | DATETIME | yes |  |  |  |
| `is_active` | BOOL | no | IDX | `1` |  |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `created_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `idx_api_key_active` (`is_active`)
- `idx_api_key_prefix` (`key_prefix`)
- UNIQUE `ix_public_portal_api_keys_key_hash` (`key_hash`)
- `ix_public_portal_api_keys_organization_id` (`organization_id`)

### `public_portal_config`

**PublicPortalConfig** · `app/models/public_portal.py`

> Configuration for the public portal module. Controls whether the public portal is enabled and sets default security parameters for API access.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, UQ, UQ-IDX |  | → `organizations.id` ON DELETE CASCADE |
| `enabled` | BOOL | no |  | `0` |  |
| `allowed_origins` | JSON | no |  | `list()` |  |
| `default_rate_limit` | INTEGER | no |  | `1000` |  |
| `cache_ttl_seconds` | INTEGER | no |  | `300` |  |
| `settings` | JSON | no |  | `dict()` |  |
| `created_at` | DATETIME | no |  | `now()` |  |
| `updated_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- UNIQUE `ix_public_portal_config_organization_id` (`organization_id`)

### `public_portal_data_whitelist`

**PublicPortalDataWhitelist** · `app/models/public_portal.py`

> Whitelist of data fields that can be exposed via the public portal. Uses a whitelist approach - only explicitly enabled fields are returned through the public API.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, UQ-IDX |  | → `organizations.id` ON DELETE CASCADE |
| `config_id` | VARCHAR(36) | no | FK |  | → `public_portal_config.id` ON DELETE CASCADE |
| `data_category` | VARCHAR(50) | no | IDX |  |  |
| `field_name` | VARCHAR(100) | no |  |  |  |
| `is_enabled` | BOOL | no | IDX | `0` |  |
| `created_at` | DATETIME | no |  | `now()` |  |
| `updated_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `idx_whitelist_category` (`data_category`)
- `idx_whitelist_enabled` (`is_enabled`)
- UNIQUE `idx_whitelist_unique` (`organization_id`, `data_category`, `field_name`)

## Public_Site

### `public_site_photos`

**PublicSitePhoto** · `app/models/public_site.py`

> A photo a department put on its public website. In one of three places. A ``slot`` (one photo per place on the website) or a news post, which the two unique constraints hold to one photo each; or, with neither ``slot`` nor ``post_id`` set, among the paragraphs of any text that names its id (``app/services/public_site_elements.py``). The pictures are kept in the database, as the store's product photos are, and re-encoded on the way in, so neither copy carries the location a phone writes into a photo. ``data`` is for a wide screen; ``small_data`` is what a phone or a thumbnail is sent.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK |  | → `organizations.id` ON DELETE CASCADE |
| `slot` | VARCHAR(20) | yes |  |  |  |
| `post_id` | VARCHAR(36) | yes | FK |  | → `public_site_posts.id` ON DELETE CASCADE |
| `alt_text` | VARCHAR(200) | no |  |  |  |
| `focus` | VARCHAR(10) | no |  | `center` |  |
| `width` | INTEGER | no |  |  |  |
| `height` | INTEGER | no |  |  |  |
| `small_width` | INTEGER | no |  |  |  |
| `digest` | VARCHAR(64) | no |  |  |  |
| `data` | BLOB(16777215) | no |  |  |  |
| `small_data` | BLOB(16777215) | no |  |  |  |
| `updated_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `created_at` | DATETIME | no |  | `now()` |  |
| `updated_at` | DATETIME | no |  | `now()` |  |

**Constraints**

- UNIQUE `uq_public_site_photos_org_slot` (`organization_id`, `slot`)
- UNIQUE `uq_public_site_photos_post` (`post_id`)

### `public_site_posts`

**PublicSitePost** · `app/models/public_site.py`

> A news post a department writes for its public website. A post is on the website only while it is ``published`` and the News page is switched on. Its ``slug`` is its address (``/news/<slug>``): cut from the title when the post is made and never changed after, so a link shared once keeps working when the title is corrected. The body is plain text, like every other text on the website.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `title` | VARCHAR(200) | no |  |  |  |
| `slug` | VARCHAR(100) | no |  |  |  |
| `body` | TEXT | no |  |  |  |
| `status` | VARCHAR(20) | no |  | `draft` |  |
| `published_at` | DATETIME | yes |  |  |  |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `updated_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `created_at` | DATETIME | no |  | `now()` |  |
| `updated_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_public_site_posts_org_status_published` (`organization_id`, `status`, `published_at`)

**Constraints**

- UNIQUE `uq_public_site_posts_org_slug` (`organization_id`, `slug`)

### `public_site_settings`

**PublicSiteSettings** · `app/models/public_site.py`

> What a department's public website shows, one row per department. Everything starts off: the site answers 404 until ``enabled`` is set, and each page and each contact detail has its own switch. The contact details themselves are not stored here. They are the department's own record (``Organization.phone``, ``email`` and address), so the website cannot drift from what the rest of the application holds. All text is plain text. The templates escape it and split it into paragraphs; no markup an administrator types reaches a public page. A page's text may place forms and buttons among its paragraphs, in the exact shapes ``app/services/public_site_elements.py`` reads.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, UQ |  | → `organizations.id` ON DELETE CASCADE |
| `enabled` | BOOL | no |  | `0` |  |
| `theme` | VARCHAR(20) | no |  | `classic` |  |
| `tagline` | VARCHAR(200) | yes |  |  |  |
| `welcome_text` | TEXT | yes |  |  |  |
| `about_text` | TEXT | yes |  |  |  |
| `emergency_notice` | VARCHAR(200) | yes |  |  |  |
| `show_about` | BOOL | no |  | `0` |  |
| `show_contact` | BOOL | no |  | `0` |  |
| `show_phone` | BOOL | no |  | `0` |  |
| `show_email` | BOOL | no |  | `0` |  |
| `show_address` | BOOL | no |  | `0` |  |
| `show_member_login` | BOOL | no |  | `0` |  |
| `show_events` | BOOL | no |  | `0` |  |
| `show_join` | BOOL | no |  | `0` |  |
| `show_news` | BOOL | no |  | `0` |  |
| `show_minutes` | BOOL | no |  | `0` |  |
| `show_support` | BOOL | no |  | `0` |  |
| `support_text` | TEXT | yes |  |  |  |
| `show_history` | BOOL | no |  | `0` |  |
| `show_fundraising` | BOOL | no |  | `0` |  |
| `paypal_url` | VARCHAR(255) | yes |  |  |  |
| `venmo_url` | VARCHAR(255) | yes |  |  |  |
| `zeffy_url` | VARCHAR(255) | yes |  |  |  |
| `join_text` | TEXT | yes |  |  |  |
| `contact_text` | TEXT | yes |  |  |  |
| `join_form_id` | VARCHAR(36) | yes | FK |  | → `forms.id` ON DELETE SET NULL |
| `program_request_form_id` | VARCHAR(36) | yes | FK |  | → `forms.id` ON DELETE SET NULL |
| `public_url` | VARCHAR(255) | yes |  |  |  |
| `door_color` | VARCHAR(7) | yes |  |  |  |
| `apparatus_color` | VARCHAR(7) | yes |  |  |  |
| `apparatus_cab_color` | VARCHAR(7) | yes |  |  |  |
| `apparatus_stripe_color` | VARCHAR(7) | yes |  |  |  |
| `apparatus_lettering` | VARCHAR(16) | yes |  |  |  |
| `updated_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `created_at` | DATETIME | no |  | `now()` |  |
| `updated_at` | DATETIME | no |  | `now()` |  |

**Constraints**

- UNIQUE `uq_public_site_settings_organization_id` (`organization_id`)

## Qualification

### `member_qualifications`

**MemberQualification** · `app/models/qualification.py`

> One qualification held by one member. Rows are per organization as well as per user: the same person can only be a member of one department here, but scoping the row means every read is org-filterable without a join back through ``users`` (CLAUDE.md pitfall #14).

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `user_id` | VARCHAR(36) | no | FK |  | → `users.id` ON DELETE CASCADE |
| `qualification_code` | VARCHAR(50) | no |  |  |  |
| `granted_on` | DATE | yes |  |  |  |
| `expires_on` | DATE | yes | IDX |  |  |
| `notes` | TEXT | yes |  |  |  |
| `training_supported` | BOOL | no |  | `false` |  |
| `training_granted_on` | DATE | yes |  |  |  |
| `training_expires_on` | DATE | yes |  |  |  |
| `withdrawn_at` | DATETIME | yes |  |  |  |
| `withdrawn_by` | VARCHAR(36) | yes |  |  |  |
| `withdrawn_reason` | TEXT | yes |  |  |  |
| `created_at` | DATETIME | no |  | `now()` |  |
| `updated_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_member_qual_org_code` (`organization_id`, `qualification_code`)
- `ix_member_qualifications_expires_on` (`expires_on`)

**Constraints**

- UNIQUE `uq_member_qualification` (`user_id`, `qualification_code`)

### `organization_qualifications`

**OrganizationQualification** · `app/models/qualification.py`

> A qualification a department defined for itself. The built-in vocabulary (``QUALIFICATIONS``) covers what every department certifies. This is the rest: the rescue swimmer, the tiller operator, the hazmat technician -- a speciality one department trains for and staffs a seat of its own with. It names nothing about seats. Which seats it clears is said where every custom seat's certifications are said, in the department's Position Names (``scheduling_module_configs.custom_positions``), and only a seat the department created can list it (owner decision, 2026-12-11) -- so defining one can never become a second route into the driver's or officer's seat. ``code`` is what ``member_qualifications.qualification_code`` and a seat's ``qualifications`` list store. It is derived from the name once, carries the ``dept_`` prefix no built-in code has, and never changes afterwards: renaming the qualification changes ``label`` only, so no holder and no seat has to be rewritten.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK |  | → `organizations.id` ON DELETE CASCADE |
| `code` | VARCHAR(50) | no |  |  |  |
| `label` | VARCHAR(100) | no |  |  |  |
| `name_key` | VARCHAR(200) COLLATE utf8mb4_bin | no |  |  |  |
| `description` | TEXT | yes |  |  |  |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `created_at` | DATETIME | no |  | `now()` |  |
| `updated_at` | DATETIME | no |  | `now()` |  |

**Constraints**

- UNIQUE `uq_org_qualification_code` (`organization_id`, `code`)
- UNIQUE `uq_org_qualification_name` (`organization_id`, `name_key`)

## Reimbursement_Request

### `reimbursement_request_documents`

**ReimbursementRequestDocument** · `app/models/reimbursement_request.py`

> A file attached to a reimbursement request, under one of its type's document labels (or none, for something extra the member added).

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `request_id` | VARCHAR(36) | no | FK, IDX |  | → `reimbursement_requests.id` ON DELETE CASCADE |
| `label` | VARCHAR(200) | yes |  |  |  |
| `for_completion` | BOOL | no |  | `0` |  |
| `document_id` | VARCHAR(36) | no | FK, IDX |  | → `documents.id` ON DELETE CASCADE |
| `uploaded_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `created_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_reimbursement_request_documents_document_id` (`document_id`)
- `ix_reimbursement_request_documents_request_id` (`request_id`)

### `reimbursement_request_payouts`

**ReimbursementRequestPayout** · `app/models/reimbursement_request.py`

> One stage of how an approved request is paid, set out from its type's payout plan when it is approved, so a later change to the plan does not rewrite what was approved. A stage is paid by an expense report (to the member) or a check request (to the vendor) that names it (``reimbursement_payout_id`` on each). The request's hold on its budget line stays in place until a stage is paid; paying it releases the stage's amount in the same budget change that spends the report's lines or the check, so the money is counted once (app/services/reimbursement_request_payouts.py).

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `request_id` | VARCHAR(36) | no | FK |  | → `reimbursement_requests.id` ON DELETE CASCADE |
| `position` | INTEGER | no |  |  |  |
| `label` | VARCHAR(200) | no |  |  |  |
| `amount` | NUMERIC(12, 2) | no |  |  |  |
| `after` | ENUM(`approval`, `completion`) | no |  |  |  |
| `payee` | ENUM(`member`, `vendor`, `either`) | no |  |  |  |
| `paid_at` | DATETIME | yes |  |  |  |
| `created_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_reimbursement_request_payouts_organization_id` (`organization_id`)

**Constraints**

- UNIQUE `uq_reimbursement_payouts_position` (`request_id`, `position`)

### `reimbursement_request_repayments`

**ReimbursementRequestRepayment** · `app/models/reimbursement_request.py`

> Money a member who left early paid back, or the rest waived. Recorded as money in, in the manner of a dues payment, not as a reversal of what was spent: the spend happened, and the line keeps it.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `request_id` | VARCHAR(36) | no | FK, IDX |  | → `reimbursement_requests.id` ON DELETE CASCADE |
| `kind` | ENUM(`repaid`, `waived`) | no |  |  |  |
| `amount` | NUMERIC(12, 2) | no |  |  |  |
| `received_on` | DATE | yes |  |  |  |
| `method` | VARCHAR(50) | yes |  |  |  |
| `reference` | VARCHAR(200) | yes |  |  |  |
| `note` | TEXT | yes |  |  |  |
| `recorded_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `created_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_reimbursement_request_repayments_organization_id` (`organization_id`)
- `ix_reimbursement_request_repayments_request_id` (`request_id`)

### `reimbursement_request_types`

**ReimbursementRequestType** · `app/models/reimbursement_request.py`

> A kind of reimbursement a department pre-approves, and its rules.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `name` | VARCHAR(200) | no |  |  |  |
| `description` | TEXT | yes |  |  |  |
| `is_active` | BOOL | no |  | `1` |  |
| `budget_category_id` | VARCHAR(36) | yes | FK |  | → `budget_categories.id` ON DELETE SET NULL |
| `approval_chain_id` | VARCHAR(36) | yes | FK |  | → `approval_chains.id` ON DELETE SET NULL |
| `cost_lines` | JSON | no |  | `list()` |  |
| `preferred_vendors` | JSON | no |  | `list()` |  |
| `documents` | JSON | no |  | `list()` |  |
| `gates` | JSON | no |  | `dict()` |  |
| `completion_questions` | JSON | no |  | `list()` |  |
| `payout_stages` | JSON | no |  | `list()` |  |
| `completion_window_days` | INTEGER | yes |  |  |  |
| `service_commitment` | JSON | yes |  |  |  |
| `training_course_id` | VARCHAR(36) | yes | FK |  | → `training_courses.id` ON DELETE SET NULL |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `created_at` | DATETIME | no |  | `now()` |  |
| `updated_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_reimbursement_request_types_organization_id` (`organization_id`)

**Constraints**

- UNIQUE `uq_reimbursement_request_types_org_name` (`organization_id`, `name`)

### `reimbursement_requests`

**ReimbursementRequest** · `app/models/reimbursement_request.py`

> A member's request to be paid back for something they have yet to buy.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `request_number` | VARCHAR(20) | no |  |  |  |
| `request_type_id` | VARCHAR(36) | no | FK, IDX |  | → `reimbursement_request_types.id` ON DELETE RESTRICT |
| `fiscal_year_id` | VARCHAR(36) | no | FK |  | → `fiscal_years.id` ON DELETE CASCADE |
| `requested_by` | VARCHAR(36) | no | FK |  | → `users.id` ON DELETE RESTRICT |
| `budget_id` | VARCHAR(36) | yes | FK, IDX |  | → `budgets.id` ON DELETE SET NULL |
| `budget_held_at` | DATETIME | yes |  |  |  |
| `title` | VARCHAR(300) | no |  |  |  |
| `description` | TEXT | yes |  |  |  |
| `vendor` | VARCHAR(300) | yes |  |  |  |
| `vendor_is_preferred` | BOOL | no |  | `0` |  |
| `start_date` | DATE | yes |  |  |  |
| `end_date` | DATE | yes |  |  |  |
| `cost_lines` | JSON | no |  | `list()` |  |
| `total_amount` | NUMERIC(12, 2) | no |  | `Decimal('0.00')` |  |
| `status` | ENUM(`draft`, `pending_approval`, `approved`, `denied`, `cancelled`, `paid`, `expired`, `member_left`) | no |  | `'draft'` |  |
| `gate_warnings` | JSON | no |  | `list()` |  |
| `submitted_at` | DATETIME | yes |  |  |  |
| `approved_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `approved_at` | DATETIME | yes |  |  |  |
| `first_approved_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `first_approved_at` | DATETIME | yes |  |  |  |
| `second_approval_requested_at` | DATETIME | yes |  |  |  |
| `denial_reason` | TEXT | yes |  |  |  |
| `completion_state` | ENUM(`claimed`, `verified`) | yes |  |  |  |
| `completion_answers` | JSON | yes |  |  |  |
| `completion_claimed_at` | DATETIME | yes |  |  |  |
| `completion_claimed_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `completion_claim_number` | INTEGER | no |  | `0` |  |
| `completion_verified_at` | DATETIME | yes |  |  |  |
| `completion_verified_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `completion_return_reason` | TEXT | yes |  |  |  |
| `completion_due_on` | DATE | yes |  |  |  |
| `completion_due_extended_at` | DATETIME | yes |  |  |  |
| `completion_due_extended_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `completion_due_extension_reason` | TEXT | yes |  |  |  |
| `completion_reminder_sent_for` | DATE | yes |  |  |  |
| `expired_at` | DATETIME | yes |  |  |  |
| `commitment` | JSON | yes |  |  |  |
| `commitment_accepted_at` | DATETIME | yes |  |  |  |
| `commitment_accepted_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `member_left_on` | DATE | yes |  |  |  |
| `repayment_due` | NUMERIC(12, 2) | yes |  |  |  |
| `repayment_settled_at` | DATETIME | yes |  |  |  |
| `training_record_id` | VARCHAR(36) | yes | FK |  | → `training_records.id` ON DELETE SET NULL |
| `created_at` | DATETIME | no |  | `now()` |  |
| `updated_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_reimbursement_requests_budget_id` (`budget_id`)
- `ix_reimbursement_requests_org_requester_fy` (`organization_id`, `requested_by`, `fiscal_year_id`)
- `ix_reimbursement_requests_org_status` (`organization_id`, `status`)
- `ix_reimbursement_requests_request_type_id` (`request_type_id`)

**Constraints**

- UNIQUE `uq_reimbursement_requests_org_number` (`organization_id`, `request_number`)

## Scheduling_Module_Config

### `scheduling_module_configs`

**SchedulingModuleConfig** · `app/models/scheduling_module_config.py`

> Per-organization scheduling module defaults (one row per org).

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, UQ, UQ-IDX |  | → `organizations.id` ON DELETE CASCADE |
| `default_duration_hours` | FLOAT | yes |  |  |  |
| `default_min_staffing` | INTEGER | yes |  |  |  |
| `require_assignment_confirmation` | BOOL | yes |  |  |  |
| `overtime_threshold_hours_per_week` | FLOAT | yes |  |  |  |
| `enabled_positions` | JSON | yes |  |  |  |
| `custom_positions` | JSON | yes |  |  |  |
| `trainer_qualifications` | JSON | yes |  |  |  |
| `medical_clearance_positions` | JSON | yes |  |  |  |
| `medical_clearance_enforcement` | VARCHAR(10) | yes |  |  |  |
| `apparatus_type_defaults` | JSON | yes |  |  |  |
| `resource_type_defaults` | JSON | yes |  |  |  |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |
| `updated_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |

**Indexes**

- UNIQUE `ix_scheduling_module_configs_organization_id` (`organization_id`)

## Security Alerts

### `security_alerts`

**SecurityAlertRecord** · `app/models/security_alert.py`

> Persistent security alert records Stores security alerts in the database so they are not lost on server restart. Supports acknowledge/resolve workflows.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `alert_type` | ENUM(`brute_force`, `session_hijack`, `data_exfiltration`, `log_tampering`, `anomaly_detected`, `unauthorized_access`, `privilege_escalation`, `suspicious_activity`, `external_data_transfer`, `rate_limit_exceeded`) | no | IDX |  |  |
| `threat_level` | ENUM(`low`, `medium`, `high`, `critical`) | no | IDX |  |  |
| `timestamp` | DATETIME | no | IDX | `now()` |  |
| `description` | TEXT | no |  |  |  |
| `source_ip` | VARCHAR(45) | yes |  |  |  |
| `user_id` | VARCHAR(36) | yes | IDX |  |  |
| `organization_id` | VARCHAR(36) | yes | IDX |  |  |
| `details` | JSON | no |  | `dict()` |  |
| `acknowledged` | BOOL | no |  | `0` |  |
| `acknowledged_by` | VARCHAR(255) | yes |  |  |  |
| `acknowledged_at` | DATETIME | yes |  |  |  |
| `resolved` | BOOL | no |  | `0` |  |
| `resolved_by` | VARCHAR(255) | yes |  |  |  |
| `resolved_at` | DATETIME | yes |  |  |  |
| `resolution_note` | TEXT | yes |  |  |  |
| `created_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `idx_security_alert_org_timestamp` (`organization_id`, `timestamp`)
- `idx_security_alert_timestamp` (`timestamp`)
- `idx_security_alert_type_level` (`alert_type`, `threat_level`)
- `ix_security_alerts_threat_level` (`threat_level`)
- `ix_security_alerts_user_id` (`user_id`)

## Shift_Evaluation

### `shift_evaluation_links`

**ShiftEvaluationLink** · `app/models/shift_evaluation.py`

> A no-login link an outside preceptor fills one evaluation out through. For a shift a member logged on an outside agency's unit: the preceptor belongs to the other agency and has no account. The member or a training officer creates the link and shows it as a QR code, copies it, or emails it. It works once, until ``expires_at``; creating another revokes it. The token is a bearer credential, stored like the follow-up form's: ``token_hash`` (SHA-256) is the only column a lookup matches on, and ``token`` is kept encrypted only so the same link can be shown again.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `external_shift_id` | VARCHAR(36) | no | FK |  | → `external_shift_hours.id` ON DELETE CASCADE |
| `member_id` | VARCHAR(36) | no | FK |  | → `users.id` ON DELETE CASCADE |
| `scope_key` | VARCHAR(40) | no |  |  |  |
| `token` | TEXT | yes |  |  |  |
| `token_hash` | VARCHAR(64) | no |  |  |  |
| `preceptor_email` | TEXT | yes |  |  |  |
| `last_sent_at` | DATETIME | yes |  |  |  |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `created_by_member` | BOOL | no |  | `0` |  |
| `expires_at` | DATETIME | no |  |  |  |
| `revoked_at` | DATETIME | yes |  |  |  |
| `used_at` | DATETIME | yes |  |  |  |
| `evaluation_id` | VARCHAR(36) | yes | FK, IDX |  | → `shift_evaluations.id` ON DELETE SET NULL |
| `submitted_ip` | VARCHAR(64) | yes |  |  |  |
| `submitted_user_agent` | VARCHAR(500) | yes |  |  |  |
| `created_at` | DATETIME | no |  | `now()` |  |
| `updated_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `idx_shift_evaluation_link_entry` (`organization_id`, `external_shift_id`, `scope_key`)
- `idx_shift_evaluation_link_evaluation` (`evaluation_id`)

**Constraints**

- UNIQUE `uq_shift_evaluation_link_token_hash` (`token_hash`)

### `shift_evaluation_templates`

**ShiftEvaluationTemplate** · `app/models/shift_evaluation.py`

> One evaluation form a department has defined.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `name` | VARCHAR(200) | no |  |  |  |
| `description` | TEXT | yes |  |  |  |
| `is_active` | BOOL | no |  | `1` |  |
| `version` | INTEGER | no |  | `1` |  |
| `scale` | JSON | no |  |  |  |
| `allow_not_applicable` | BOOL | no |  | `1` |  |
| `not_applicable_label` | VARCHAR(100) | no |  | `Not Observed` |  |
| `comment_required_at_or_below` | INTEGER | yes |  |  |  |
| `header_fields` | JSON | no |  |  |  |
| `statistics` | JSON | no |  |  |  |
| `sections` | JSON | no |  |  |  |
| `closing_comments_label` | VARCHAR(200) | yes |  |  |  |
| `closing_comments_hint` | VARCHAR(500) | yes |  |  |  |
| `evaluator_rule` | VARCHAR(30) | no |  | `shift_officer` |  |
| `evaluated_seats` | JSON | no |  |  |  |
| `created_at` | DATETIME | no |  | `now()` |  |
| `updated_at` | DATETIME | no |  | `now()` |  |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `updated_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |

**Indexes**

- `idx_shift_evaluation_template_org_active` (`organization_id`, `is_active`)

**Constraints**

- UNIQUE `uq_shift_evaluation_template_org_name` (`organization_id`, `name`)

### `shift_evaluation_versions`

**ShiftEvaluationVersion** · `app/models/shift_evaluation.py`

> What a submitted evaluation said before somebody saved over it. A submitted evaluation stays editable, and every change is kept with its author and shown (owner decision 2026-12-15, SCH2-42). One row per change: the answers it replaced, and who replaced them and when. The form itself is not kept, because a submitted evaluation never changes form.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `evaluation_id` | VARCHAR(36) | no | FK |  | → `shift_evaluations.id` ON DELETE CASCADE |
| `number` | INTEGER | no |  |  |  |
| `changed_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `changed_by_name` | VARCHAR(200) | yes |  |  |  |
| `changed_at` | DATETIME | no |  |  |  |
| `replaced` | TEXT | no |  |  |  |

**Indexes**

- `idx_shift_evaluation_version_org` (`organization_id`)

**Constraints**

- UNIQUE `uq_shift_evaluation_version_number` (`evaluation_id`, `number`)

### `shift_evaluations`

**ShiftEvaluation** · `app/models/shift_evaluation.py`

> One member's evaluation for one shift, filled out on a template. ``scope_key`` says what the evaluation is for: an enrollment id (one program), ``combined`` (every program, when the department allows one evaluation to count for several) or ``general`` (the department's general form). The unique key on (shift, member, scope) is what makes a second save, or two officers saving at once, land on the same row rather than a duplicate (Pitfall #36). The template is copied into ``template_snapshot`` on first save, so a later edit to the template never changes what this evaluation asked or how it is read back. The ratings and comments can name patients ("68 y/o syncope"), so they are encrypted at rest; the computed average is not, so statistics can be read without decrypting every row.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `shift_id` | VARCHAR(36) | yes | FK |  | → `shifts.id` ON DELETE SET NULL |
| `shift_date` | DATE | no |  |  |  |
| `shift_start` | DATETIME | yes |  |  |  |
| `shift_end` | DATETIME | yes |  |  |  |
| `unit_label` | VARCHAR(200) | yes |  |  |  |
| `occasion` | VARCHAR(20) | no |  | `shift` |  |
| `external_shift_id` | VARCHAR(36) | yes | FK |  | → `external_shift_hours.id` ON DELETE SET NULL |
| `preceptor_name` | VARCHAR(200) | yes |  |  |  |
| `member_id` | VARCHAR(36) | no | FK |  | → `users.id` ON DELETE CASCADE |
| `evaluator_id` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `scope_key` | VARCHAR(40) | no |  |  |  |
| `enrollment_ids` | JSON | no |  |  |  |
| `program_names` | JSON | no |  |  |  |
| `template_id` | VARCHAR(36) | yes | FK |  | → `shift_evaluation_templates.id` ON DELETE SET NULL |
| `template_version` | INTEGER | no |  |  |  |
| `template_snapshot` | JSON | no |  |  |  |
| `status` | VARCHAR(20) | no |  | `draft` |  |
| `header_values` | JSON | no |  |  |  |
| `statistics` | JSON | no |  |  |  |
| `responses` | TEXT | yes |  |  |  |
| `closing_comments` | TEXT | yes |  |  |  |
| `average_rating` | FLOAT | yes |  |  |  |
| `rated_count` | INTEGER | no |  | `0` |  |
| `low_rating_count` | INTEGER | no |  | `0` |  |
| `submitted_at` | DATETIME | yes |  |  |  |
| `created_at` | DATETIME | no |  | `now()` |  |
| `updated_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `idx_shift_evaluation_org_member_date` (`organization_id`, `member_id`, `shift_date`)
- `idx_shift_evaluation_org_shift` (`organization_id`, `shift_id`)

**Constraints**

- UNIQUE `uq_shift_evaluation_external_member_scope` (`external_shift_id`, `member_id`, `scope_key`)
- UNIQUE `uq_shift_evaluation_shift_member_scope` (`shift_id`, `member_id`, `scope_key`)

## Shift_History_Import

### `shift_history_import_mappings`

**ShiftHistoryImportMapping** · `app/models/shift_history_import.py`

> A review decision the department has committed, remembered for later files. A department brings its history in over several files, usually exported from the same system, so the same names, vehicles and positions recur. A decision is remembered only once an import using it is committed — a discarded draft teaches nothing — and a draft's own decision always wins over a remembered one. A member or outside unit the commit *created* is remembered as a mapping to the record it created, never as "create", so the next file cannot create the same person or unit a second time.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK |  | → `organizations.id` ON DELETE CASCADE |
| `kind` | VARCHAR(20) | no |  |  |  |
| `source_key` | VARCHAR(600) | no |  |  |  |
| `mapping` | JSON | no |  |  |  |
| `updated_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `created_at` | DATETIME | no |  | `now()` |  |
| `updated_at` | DATETIME | no |  | `now()` |  |

**Constraints**

- CHECK `ck_shift_history_import_mappings_ck_shift_history_import_mappings_kind`: `kind IN ('member', 'unit', 'position')`
- UNIQUE `uq_shift_history_import_mappings_org_kind_key` (`organization_id`, `kind`, `source_key`)

### `shift_history_import_rows`

**ShiftHistoryImportRow** · `app/models/shift_history_import.py`

> One data row of the file, kept as read plus the reviewer's edits. Tenant-scoped only through its import: it has no tenant column of its own, so every lookup by id must constrain ``import_id`` to an import already resolved in the caller's organization (pitfall #14, the parent-resolution shape).

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `import_id` | VARCHAR(36) | no | FK, IDX |  | → `shift_history_imports.id` ON DELETE CASCADE |
| `line_number` | INTEGER | no |  |  |  |
| `raw` | JSON | no |  |  |  |
| `edits` | JSON | yes |  |  |  |
| `excluded` | BOOL | no |  | `0` |  |
| `match_decision` | VARCHAR(20) | yes |  |  |  |
| `keep_separate` | BOOL | no |  | `0` |  |
| `outcome` | VARCHAR(20) | yes |  |  |  |
| `outcome_detail` | VARCHAR(255) | yes |  |  |  |
| `created_at` | DATETIME | no |  | `now()` |  |
| `updated_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_shift_history_import_rows_import_line` (`import_id`, `line_number`)

**Constraints**

- CHECK `ck_shift_history_import_rows_ck_shift_history_import_rows_match_decision`: `match_decision IS NULL OR match_decision IN ('accept', 'separate')`

### `shift_history_imports`

**ShiftHistoryImport** · `app/models/shift_history_import.py`

> One uploaded file and the review state around it.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `status` | VARCHAR(20) | no |  | `draft` |  |
| `source_filename` | VARCHAR(255) | no |  |  |  |
| `timezone` | VARCHAR(64) | no |  |  |  |
| `headers` | JSON | no |  |  |  |
| `column_mapping` | JSON | no |  |  |  |
| `member_mappings` | JSON | yes |  |  |  |
| `unit_mappings` | JSON | yes |  |  |  |
| `position_mappings` | JSON | yes |  |  |  |
| `existing_shift_decisions` | JSON | yes |  |  |  |
| `historical_import_id` | VARCHAR(36) | yes | FK, IDX |  | → `historical_imports.id` ON DELETE SET NULL |
| `source_system` | VARCHAR(100) | yes |  |  |  |
| `row_count` | INTEGER | no |  | `0` |  |
| `summary` | JSON | yes |  |  |  |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `committed_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `committed_at` | DATETIME | yes |  |  |  |
| `created_at` | DATETIME | no |  | `now()` |  |
| `updated_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_shift_history_imports_historical_import_id` (`historical_import_id`)
- `ix_shift_history_imports_org_status` (`organization_id`, `status`)

**Constraints**

- CHECK `ck_shift_history_imports_ck_shift_history_imports_status`: `status IN ('draft', 'committed')`

## Shift_Swap_Notice

### `open_swap_notices`

**OpenSwapNotice** · `app/models/shift_swap_notice.py`

> One member told about one open-swap seat; makes the fan-out run once.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `offering_shift_id` | VARCHAR(36) | no | FK |  | → `shifts.id` ON DELETE CASCADE |
| `offered_by_id` | VARCHAR(36) | no | FK |  | → `users.id` ON DELETE CASCADE |
| `recipient_id` | VARCHAR(36) | no | FK |  | → `users.id` ON DELETE CASCADE |
| `swap_request_id` | VARCHAR(36) | yes | FK |  | → `shift_swap_requests.id` ON DELETE SET NULL |
| `created_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_open_swap_notices_org` (`organization_id`)

**Constraints**

- UNIQUE `uq_open_swap_notices_seat_recipient` (`offering_shift_id`, `offered_by_id`, `recipient_id`)

## Short_Link

### `short_link_clicks`

**ShortLinkClick** · `app/models/short_link.py`

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `link_id` | VARCHAR(36) | no | FK, IDX |  | → `short_links.id` ON DELETE CASCADE |
| `clicked_at` | DATETIME | no | IDX | `now()` |  |
| `referrer_host` | VARCHAR(255) | yes |  |  |  |
| `device_type` | VARCHAR(16) | no |  | `other` |  |
| `browser` | VARCHAR(32) | yes |  |  |  |
| `os` | VARCHAR(32) | yes |  |  |  |
| `visitor_hash` | VARCHAR(64) | yes |  |  |  |

**Indexes**

- `ix_short_link_clicks_link_time` (`link_id`, `clicked_at`)
- `ix_short_link_clicks_org` (`organization_id`)
- `ix_short_link_clicks_time` (`clicked_at`)

### `short_links`

**ShortLink** · `app/models/short_link.py`

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `code` | VARCHAR(64) | no |  |  |  |
| `destination_url` | TEXT | no |  |  |  |
| `title` | VARCHAR(200) | yes |  |  |  |
| `is_active` | BOOL | no |  | `1` |  |
| `expires_at` | DATETIME | yes |  |  |  |
| `click_count` | INTEGER | no |  | `0` |  |
| `last_clicked_at` | DATETIME | yes |  |  |  |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `created_at` | DATETIME | no |  | `now()` |  |
| `updated_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_short_links_org_created` (`organization_id`, `created_at`)

**Constraints**

- UNIQUE `uq_short_links_code` (`code`)

## Skills Testing

### `skill_templates`

**SkillTemplate** · `app/models/skills_testing.py`

> Skill Template model Defines a reusable template for skills testing. Contains sections with nested criteria that examiners use to evaluate candidates. The sections field stores a JSON array of SkillTemplateSection objects, each containing an array of SkillCriterion objects.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `name` | VARCHAR(255) | no |  |  |  |
| `description` | TEXT | yes |  |  |  |
| `category` | VARCHAR(100) | yes |  |  |  |
| `version` | INTEGER | yes |  | `1` |  |
| `status` | VARCHAR(20) | yes |  | `'draft'` |  |
| `visibility` | VARCHAR(20) | yes |  | `'all_members'` |  |
| `sections` | JSON | no |  |  |  |
| `time_limit_seconds` | INTEGER | yes |  |  |  |
| `passing_percentage` | FLOAT | yes |  |  |  |
| `require_all_critical` | BOOL | yes |  | `True` |  |
| `score_pass_fail_criteria` | BOOL | no |  | `0` |  |
| `requirement_id` | VARCHAR(36) | yes | FK, IDX |  | → `training_requirements.id` ON DELETE SET NULL |
| `valid_for_months` | INTEGER | yes |  |  |  |
| `result_disclosure` | VARCHAR(20) | yes |  |  |  |
| `result_release` | VARCHAR(20) | yes |  |  |  |
| `result_viewer_positions` | JSON | yes |  |  |  |
| `tags` | JSON | yes |  |  |  |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE RESTRICT |

**Indexes**

- `idx_skill_template_category` (`organization_id`, `category`)
- `idx_skill_template_org_status` (`organization_id`, `status`)
- `ix_skill_templates_requirement_id` (`requirement_id`)

### `skill_test_viewers`

**SkillTestViewer** · `app/models/skills_testing.py`

> A person granted sight of one specific test's result. Covers the case the position and candidate rules cannot: "my preceptor should see how I did on this one." Named per test rather than per template because the relationship is to the *person tested*, not to the skill — a trainee's FTO changes, and a standing template-wide grant would quietly follow the skill onto every other candidate's results. A viewer sees the result at the same disclosure level the candidate does. They are being shown someone else's evaluation; there is no reading of "share this result" that means the observer should see more of it than its subject.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `test_id` | VARCHAR(36) | no | FK, IDX |  | → `skill_tests.id` ON DELETE CASCADE |
| `user_id` | VARCHAR(36) | no | FK, IDX |  | → `users.id` ON DELETE CASCADE |
| `granted_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `granted_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `ix_skill_test_viewers_test_id` (`test_id`)
- `ix_skill_test_viewers_user_id` (`user_id`)

**Constraints**

- UNIQUE `uq_skill_test_viewer` (`test_id`, `user_id`)

### `skill_tests`

**SkillTest** · `app/models/skills_testing.py`

> Skill Test model Represents a single test session where an examiner evaluates a candidate against a skill template. Stores per-section results and an overall score.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `template_id` | VARCHAR(36) | no | FK, IDX |  | → `skill_templates.id` ON DELETE CASCADE |
| `candidate_id` | VARCHAR(36) | no | FK, IDX |  | → `users.id` ON DELETE CASCADE |
| `examiner_id` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `requirement_id` | VARCHAR(36) | yes | FK, IDX |  | → `training_requirements.id` ON DELETE SET NULL |
| `status` | VARCHAR(20) | yes |  | `'draft'` |  |
| `result` | VARCHAR(20) | yes |  | `'incomplete'` |  |
| `is_practice` | BOOL | yes | IDX | `False` |  |
| `version` | INTEGER | no |  | `1` |  |
| `template_snapshot` | JSON | yes |  |  |  |
| `section_results` | JSON | yes |  |  |  |
| `overall_score` | FLOAT | yes |  |  |  |
| `elapsed_seconds` | INTEGER | yes |  |  |  |
| `notes` | TEXT | yes |  |  |  |
| `result_disclosure` | VARCHAR(20) | yes |  |  |  |
| `result_release` | VARCHAR(20) | yes |  |  |  |
| `result_viewer_positions` | JSON | yes |  |  |  |
| `validated_at` | DATETIME | yes |  |  |  |
| `validated_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `released_at` | DATETIME | yes |  |  |  |
| `released_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `resume_count` | INTEGER | no |  | `0` |  |
| `returned_at` | DATETIME | yes |  |  |  |
| `returned_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `return_reason` | TEXT | yes |  |  |  |
| `return_count` | INTEGER | no |  | `0` |  |
| `voided_at` | DATETIME | yes |  |  |  |
| `voided_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `void_reason` | TEXT | yes |  |  |  |
| `started_at` | DATETIME | yes |  |  |  |
| `completed_at` | DATETIME | yes |  |  |  |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `idx_skill_test_org_status` (`organization_id`, `status`)
- `idx_skill_test_org_validation` (`organization_id`, `is_practice`, `validated_at`)
- `idx_skill_test_practice_created` (`is_practice`, `created_at`)
- `idx_skill_test_template_candidate` (`template_id`, `candidate_id`)
- `ix_skill_tests_candidate_id` (`candidate_id`)
- `ix_skill_tests_requirement_id` (`requirement_id`)

## Staffing_Hold

### `staffing_holds`

**StaffingHold** · `app/models/staffing_hold.py`

> One reason a member is, was, or may be, not cleared to staff.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `user_id` | VARCHAR(36) | no | FK |  | → `users.id` ON DELETE CASCADE |
| `reason` | ENUM(`in_training`, `out_of_compliance`, `officer_decision`) | no |  |  |  |
| `state` | ENUM(`warned`, `proposed`, `in_effect`, `dismissed`, `ended`) | no |  |  |  |
| `cause` | VARCHAR(64) | no |  | `` |  |
| `open_key` | VARCHAR(128) | yes | UQ |  |  |
| `note` | TEXT | yes |  |  |  |
| `end_note` | TEXT | yes |  |  |  |
| `label` | TEXT | yes |  |  |  |
| `lapses_on` | DATE | yes |  |  |  |
| `warned_at` | DATETIME | yes |  |  |  |
| `grace_ends_on` | DATE | yes |  |  |  |
| `fixed_at` | DATETIME | yes |  |  |  |
| `officers_told_at` | DATETIME | yes |  |  |  |
| `effective_at` | DATETIME | yes |  |  |  |
| `confirmed_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `ended_at` | DATETIME | yes |  |  |  |
| `ended_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `created_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `idx_staffing_holds_org_user_state` (`organization_id`, `user_id`, `state`)

**Constraints**

- UNIQUE `uq_staffing_holds_open_key` (`open_key`)

## Station

### `station_codes`

**StationCode** · `app/models/station.py`

> A code on a station's screen, from being shown to being used once. In the database rather than Redis for the reason ``WebAuthnChallenge`` is: a code must be single-use across every worker.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `kind` | VARCHAR(20) | no |  |  |  |
| `code_hash` | VARCHAR(64) | no | UQ |  |  |
| `status` | VARCHAR(20) | no |  |  |  |
| `station_id` | VARCHAR(36) | yes | FK, IDX |  | → `stations.id` ON DELETE CASCADE |
| `holder_hash` | VARCHAR(64) | yes |  |  |  |
| `collector_hash` | VARCHAR(64) | yes |  |  |  |
| `user_id` | VARCHAR(36) | yes | FK, IDX |  | → `users.id` ON DELETE CASCADE |
| `proof_method` | VARCHAR(20) | yes |  |  |  |
| `sign_in_provider` | VARCHAR(50) | yes |  |  |  |
| `expires_at` | DATETIME | no | IDX |  |  |
| `created_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_station_codes_expires_at` (`expires_at`)
- `ix_station_codes_station_id` (`station_id`)
- `ix_station_codes_user_id` (`user_id`)

**Constraints**

- UNIQUE `uq_station_codes_code_hash` (`code_hash`)

### `station_pins`

**StationPin** · `app/models/station.py`

> The PIN a member enters after their ID card. It works only at stations.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `user_id` | VARCHAR(36) | no | PK, FK |  | → `users.id` ON DELETE CASCADE |
| `pin_hash` | VARCHAR(255) | no |  |  |  |
| `wrong_tries` | INTEGER | no |  | `0` |  |
| `turned_off_at` | DATETIME | yes |  |  |  |
| `sign_in_provider` | VARCHAR(50) | yes |  |  |  |
| `set_at` | DATETIME | no |  |  |  |

### `station_return_points`

**StationReturnPoint** · `app/models/station.py`

> The page a member was on when a station signed them out for being idle.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `station_id` | VARCHAR(36) | no | FK |  | → `stations.id` ON DELETE CASCADE |
| `user_id` | VARCHAR(36) | no | FK, IDX |  | → `users.id` ON DELETE CASCADE |
| `path` | VARCHAR(500) | no |  |  |  |
| `expires_at` | DATETIME | no |  |  |  |

**Indexes**

- `ix_station_return_points_user_id` (`user_id`)

**Constraints**

- UNIQUE `uq_station_return_point_station_user` (`station_id`, `user_id`)

### `stations`

**Station** · `app/models/station.py`

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `name` | VARCHAR(100) | no |  |  |  |
| `areas` | JSON | no |  |  |  |
| `location_id` | VARCHAR(36) | yes | FK, IDX |  | → `locations.id` ON DELETE SET NULL |
| `device_secret_hash` | VARCHAR(64) | yes | UQ |  |  |
| `is_active` | BOOL | no |  | `1` |  |
| `card_sign_in` | BOOL | no |  | `1` |  |
| `show_check_in` | BOOL | no |  | `0` |  |
| `created_by` | VARCHAR(36) | yes | FK, IDX |  | → `users.id` ON DELETE SET NULL |
| `created_at` | DATETIME | no |  | `now()` |  |
| `updated_at` | DATETIME | no |  | `now()` |  |
| `last_seen_at` | DATETIME | yes |  |  |  |
| `last_used_at` | DATETIME | yes |  |  |  |

**Indexes**

- `ix_stations_created_by` (`created_by`)
- `ix_stations_location_id` (`location_id`)
- `ix_stations_organization_id` (`organization_id`)

**Constraints**

- UNIQUE `uq_stations_device_secret_hash` (`device_secret_hash`)
- UNIQUE `uq_stations_org_name` (`organization_id`, `name`)

## Stored_File_Scan

### `stored_file_scans`

**StoredFileScan** · `app/models/stored_file_scan.py`

> One stored object the rescan has reached, and what clamd said. ``scan_key`` is the idempotency key: SHA-256 of ``file:<reference>`` for a file on the volume or in a department's store (so a file several rows share is scanned once), and of ``db:<table.column>:<row id>:<SHA-256 of the stored value>`` for an image held in the database (so a replaced photo is a new object and is scanned again). A key that is present is never scanned again; a scan that got no verdict writes no row, so the object is picked up by the next run.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `scan_key` | VARCHAR(64) | no |  |  |  |
| `source` | VARCHAR(64) | no |  |  |  |
| `row_id` | VARCHAR(36) | no |  |  |  |
| `reference` | TEXT | yes |  |  |  |
| `fingerprint` | VARCHAR(64) | yes |  |  |  |
| `verdict` | VARCHAR(20) | no | IDX |  |  |
| `signature` | VARCHAR(255) | yes |  |  |  |
| `removed_at` | DATETIME | yes |  |  |  |
| `created_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `idx_stored_file_scans_org` (`organization_id`)
- `idx_stored_file_scans_pending_removal` (`verdict`, `removed_at`)

**Constraints**

- UNIQUE `uq_stored_file_scans_scan_key` (`scan_key`)

## Storefront

### `store_order_events`

**StoreOrderEvent** · `app/models/storefront.py`

> Timeline entry on an order — the member-visible "order updates" feed

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `order_id` | VARCHAR(36) | no | FK, IDX |  | → `store_orders.id` ON DELETE CASCADE |
| `event_type` | ENUM(`created`, `status_changed`, `payment_reported`, `payment_recorded`, `refunded`, `message`, `note`, `cancelled`) | no |  |  |  |
| `from_status` | VARCHAR(50) | yes |  |  |  |
| `to_status` | VARCHAR(50) | yes |  |  |  |
| `message` | TEXT | yes |  |  |  |
| `is_member_visible` | BOOL | no |  | `1` |  |
| `notified` | BOOL | no |  | `0` |  |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `created_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_store_order_events_order_id` (`order_id`)
- `ix_store_order_events_organization_id` (`organization_id`)

### `store_order_items`

**StoreOrderItem** · `app/models/storefront.py`

> A line item on an order. Product name / variant / price are snapshotted at order time: catalog rows get renamed and repriced between order windows, and a receipt must keep saying what the member actually bought and paid.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `order_id` | VARCHAR(36) | no | FK, IDX |  | → `store_orders.id` ON DELETE CASCADE |
| `product_id` | VARCHAR(36) | yes | FK |  | → `store_products.id` ON DELETE SET NULL |
| `variant_id` | VARCHAR(36) | yes | FK |  | → `store_product_variants.id` ON DELETE SET NULL |
| `product_name` | VARCHAR(255) | no |  |  |  |
| `variant_label` | VARCHAR(120) | yes |  |  |  |
| `sku` | VARCHAR(100) | yes |  |  |  |
| `personalization_text` | VARCHAR(200) | yes |  |  |  |
| `personalization_thread_color` | VARCHAR(30) | yes |  |  |  |
| `personalization_method` | VARCHAR(20) | yes |  |  |  |
| `unit_price` | NUMERIC(10, 2) | no |  | `0` |  |
| `quantity` | INTEGER | no |  | `1` |  |
| `line_total` | NUMERIC(10, 2) | no |  | `0` |  |
| `fulfilled_quantity` | INTEGER | no |  | `0` |  |
| `product_stock_taken` | INTEGER | no |  | `0` |  |
| `variant_stock_taken` | INTEGER | no |  | `0` |  |
| `created_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_store_order_items_order_id` (`order_id`)
- `ix_store_order_items_organization_id` (`organization_id`)

### `store_order_windows`

**StoreOrderWindow** · `app/models/storefront.py`

> A time-boxed ordering period ("order window")

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `name` | VARCHAR(200) | no |  |  |  |
| `description` | TEXT | yes |  |  |  |
| `status` | ENUM(`draft`, `scheduled`, `open`, `closed`, `fulfilled`, `cancelled`) | no |  | `draft` |  |
| `opens_at` | DATETIME | yes |  |  |  |
| `closes_at` | DATETIME | yes |  |  |  |
| `auto_open` | BOOL | no |  | `1` |  |
| `auto_close` | BOOL | no |  | `1` |  |
| `expected_delivery_date` | DATE | yes |  |  |  |
| `pickup_instructions` | TEXT | yes |  |  |  |
| `vendor_name` | VARCHAR(200) | yes |  |  |  |
| `vendor_reference` | VARCHAR(120) | yes |  |  |  |
| `vendor_ordered_at` | DATETIME | yes |  |  |  |
| `vendor_ordered_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `include_all_products` | BOOL | no |  | `1` |  |
| `notify_on_open` | BOOL | no |  | `1` |  |
| `open_notice_sent_at` | DATETIME | yes |  |  |  |
| `closing_reminder_sent_at` | DATETIME | yes |  |  |  |
| `close_notice_sent_at` | DATETIME | yes |  |  |  |
| `opened_at` | DATETIME | yes |  |  |  |
| `closed_at` | DATETIME | yes |  |  |  |
| `closed_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `cancelled_at` | DATETIME | yes |  |  |  |
| `notes` | TEXT | yes |  |  |  |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `created_at` | DATETIME | no |  | `now()` |  |
| `updated_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_store_order_windows_org_status` (`organization_id`, `status`)

### `store_orders`

**StoreOrder** · `app/models/storefront.py`

> A member order placed against an order window

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `window_id` | VARCHAR(36) | yes | FK, IDX |  | → `store_order_windows.id` ON DELETE SET NULL |
| `user_id` | VARCHAR(36) | yes | FK, IDX |  | → `users.id` ON DELETE SET NULL |
| `order_number` | VARCHAR(30) | no |  |  |  |
| `customer_name` | VARCHAR(200) | no |  |  |  |
| `customer_email` | TEXT | yes |  |  |  |
| `customer_email_hash` | VARCHAR(64) | yes |  |  |  |
| `customer_phone` | TEXT | yes |  |  |  |
| `status` | ENUM(`submitted`, `awaiting_payment`, `paid`, `ordered`, `ready_for_pickup`, `fulfilled`, `cancelled`) | no |  | `submitted` |  |
| `payment_status` | ENUM(`unpaid`, `pending_verification`, `partial`, `paid`, `refunded`, `waived`) | no |  | `unpaid` |  |
| `payment_method` | ENUM(`venmo`, `paypal`, `cash_app`, `zelle`, `cash`, `check`, `payroll_deduction`, `other`) | yes |  |  |  |
| `subtotal` | NUMERIC(10, 2) | no |  | `0` |  |
| `tax_amount` | NUMERIC(10, 2) | no |  | `0` |  |
| `shipping_amount` | NUMERIC(10, 2) | no |  | `0` |  |
| `discount_amount` | NUMERIC(10, 2) | no |  | `0` |  |
| `total` | NUMERIC(10, 2) | no |  | `0` |  |
| `amount_paid` | NUMERIC(10, 2) | no |  | `0` |  |
| `payment_reference` | VARCHAR(200) | yes |  |  |  |
| `payment_reported_at` | DATETIME | yes |  |  |  |
| `paid_at` | DATETIME | yes |  |  |  |
| `payment_verified_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `fulfillment_method` | ENUM(`pickup`, `ship`) | no |  | `pickup` |  |
| `shipping_address` | TEXT | yes |  |  |  |
| `member_notes` | TEXT | yes |  |  |  |
| `admin_notes` | TEXT | yes |  |  |  |
| `submitted_at` | DATETIME | no |  | `now()` |  |
| `cancelled_at` | DATETIME | yes |  |  |  |
| `cancellation_reason` | TEXT | yes |  |  |  |
| `fulfilled_at` | DATETIME | yes |  |  |  |
| `fulfilled_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `payment_reminder_sent_at` | DATETIME | yes |  |  |  |
| `client_request_id` | VARCHAR(64) | yes |  |  |  |
| `created_at` | DATETIME | no |  | `now()` |  |
| `updated_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_store_orders_org_customer_email_hash` (`organization_id`, `customer_email_hash`)
- `ix_store_orders_org_payment` (`organization_id`, `payment_status`)
- `ix_store_orders_org_status` (`organization_id`, `status`)
- `ix_store_orders_org_window` (`organization_id`, `window_id`)
- `ix_store_orders_user_id` (`user_id`)
- `ix_store_orders_window_id` (`window_id`)

**Constraints**

- UNIQUE `uq_store_orders_member_client_request` (`user_id`, `client_request_id`)
- UNIQUE `uq_store_orders_org_number` (`organization_id`, `order_number`)

### `store_payment_events`

**StorePaymentEvent** · `app/models/storefront.py`

> A payment a provider says it received, and what we did about it. Every inbound capture is recorded here whether or not it could be matched, because the failures are the point: a payment that arrives with no usable reference still has to reach a human, and silently dropping it would leave a member marked unpaid with money gone from their account. This is a ledger of *external* reports, deliberately separate from ``store_orders.amount_paid``. Applying an event writes the payment through the normal service path; this table records that it happened and why.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `provider` | VARCHAR(30) | no |  | `paypal` |  |
| `external_id` | VARCHAR(120) | no |  |  |  |
| `event_id` | VARCHAR(120) | yes |  |  |  |
| `amount` | NUMERIC(10, 2) | no |  | `0` |  |
| `currency` | VARCHAR(3) | no |  | `USD` |  |
| `payer_name` | VARCHAR(200) | yes |  |  |  |
| `payer_email` | TEXT | yes |  |  |  |
| `reference` | VARCHAR(255) | yes |  |  |  |
| `status` | ENUM(`applied`, `matched`, `unmatched`, `ambiguous`, `ignored`, `duplicate`) | no |  | `unmatched` |  |
| `matched_order_id` | VARCHAR(36) | yes | FK, IDX |  | → `store_orders.id` ON DELETE SET NULL |
| `note` | TEXT | yes |  |  |  |
| `raw_payload` | JSON | yes |  |  |  |
| `received_at` | DATETIME | no |  | `now()` |  |
| `resolved_at` | DATETIME | yes |  |  |  |
| `resolved_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `created_at` | DATETIME | no |  | `now()` |  |
| `updated_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_store_payment_events_matched_order_id` (`matched_order_id`)
- `ix_store_payment_events_org_status` (`organization_id`, `status`)

**Constraints**

- UNIQUE `uq_store_payment_events_provider_external` (`organization_id`, `provider`, `external_id`)

### `store_product_images`

**StoreProductImage** · `app/models/storefront.py`

> Uploaded product photo, stored out of line from the catalog row. Kept in its own table (and served by its own endpoint) so listing the catalog never drags a few hundred KB of image bytes per product through the ORM -- the storefront lists every active product at once.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `product_id` | VARCHAR(36) | no | FK, UQ, UQ-IDX |  | → `store_products.id` ON DELETE CASCADE |
| `content_type` | VARCHAR(100) | no |  | `image/webp` |  |
| `data` | BLOB(16777215) | no |  |  |  |
| `byte_size` | INTEGER | no |  | `0` |  |
| `uploaded_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `created_at` | DATETIME | no |  | `now()` |  |
| `updated_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_store_product_images_organization_id` (`organization_id`)
- UNIQUE `ix_store_product_images_product_id` (`product_id`)

### `store_product_variants`

**StoreProductVariant** · `app/models/storefront.py`

> A size/color option on a product (e.g. "L / Navy")

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `product_id` | VARCHAR(36) | no | FK |  | → `store_products.id` ON DELETE CASCADE |
| `label` | VARCHAR(120) | no |  |  |  |
| `sku` | VARCHAR(100) | yes |  |  |  |
| `price_delta` | NUMERIC(10, 2) | no |  | `0` |  |
| `stock_quantity` | INTEGER | yes |  |  |  |
| `is_active` | BOOL | no |  | `1` |  |
| `sort_order` | INTEGER | no |  | `0` |  |
| `created_at` | DATETIME | no |  | `now()` |  |
| `updated_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_store_product_variants_organization_id` (`organization_id`)

**Constraints**

- UNIQUE `uq_store_product_variants_product_label` (`product_id`, `label`)

### `store_products`

**StoreProduct** · `app/models/storefront.py`

> A sellable item in the department catalog

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `name` | VARCHAR(255) | no |  |  |  |
| `sku` | VARCHAR(100) | yes |  |  |  |
| `description` | TEXT | yes |  |  |  |
| `image_url` | VARCHAR(500) | yes |  |  |  |
| `category` | VARCHAR(100) | yes |  |  |  |
| `inventory_item_id` | VARCHAR(36) | yes | FK |  | → `inventory_items.id` ON DELETE SET NULL |
| `price` | NUMERIC(10, 2) | no |  | `0` |  |
| `cost` | NUMERIC(10, 2) | yes |  |  |  |
| `is_taxable` | BOOL | no |  | `0` |  |
| `status` | ENUM(`draft`, `active`, `archived`) | no |  | `draft` |  |
| `max_per_member` | INTEGER | yes |  |  |  |
| `personalization_enabled` | BOOL | no |  | `0` |  |
| `personalization_required` | BOOL | no |  | `0` |  |
| `personalization_label` | VARCHAR(120) | yes |  |  |  |
| `personalization_max_length` | INTEGER | no |  | `30` |  |
| `personalization_price` | NUMERIC(10, 2) | no |  | `0` |  |
| `personalization_thread_color` | VARCHAR(30) | yes |  |  |  |
| `personalization_method` | VARCHAR(20) | yes |  |  |  |
| `track_stock` | BOOL | no |  | `0` |  |
| `stock_quantity` | INTEGER | yes |  |  |  |
| `requires_variant` | BOOL | no |  | `0` |  |
| `sort_order` | INTEGER | no |  | `0` |  |
| `internal_notes` | TEXT | yes |  |  |  |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `created_at` | DATETIME | no |  | `now()` |  |
| `updated_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_store_products_org_status` (`organization_id`, `status`)

**Constraints**

- UNIQUE `uq_store_products_org_sku` (`organization_id`, `sku`)

### `store_settings`

**StoreSettings** · `app/models/storefront.py`

> Per-organization storefront configuration (one row per org). ``is_enabled`` gates the *member-facing* store independently of the ``storefront`` module flag in ``Organization.settings.modules``: the module flag decides whether the feature appears in navigation at all, while this flag lets a quartermaster take the store down for maintenance without disabling the module and hiding the admin screens they need.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, UQ, UQ-IDX |  | → `organizations.id` ON DELETE CASCADE |
| `is_enabled` | BOOL | no |  | `0` |  |
| `store_name` | VARCHAR(200) | no |  | `Department Store` |  |
| `tagline` | VARCHAR(300) | yes |  |  |  |
| `description` | TEXT | yes |  |  |  |
| `currency` | VARCHAR(3) | no |  | `USD` |  |
| `show_open_order_banner` | BOOL | no |  | `1` |  |
| `accepted_payment_methods` | JSON | yes |  |  |  |
| `venmo_handle` | VARCHAR(100) | yes |  |  |  |
| `paypal_me_url` | VARCHAR(300) | yes |  |  |  |
| `paypal_email` | VARCHAR(255) | yes |  |  |  |
| `paypal_use_connected` | BOOL | no |  | `0` |  |
| `payment_policy` | ENUM(`none`, `before_pickup`, `before_vendor_order`) | no |  | `none` |  |
| `cash_app_cashtag` | VARCHAR(100) | yes |  |  |  |
| `zelle_handle` | VARCHAR(255) | yes |  |  |  |
| `zelle_instructions` | TEXT | yes |  |  |  |
| `check_payable_to` | VARCHAR(200) | yes |  |  |  |
| `check_mailing_address` | TEXT | yes |  |  |  |
| `cash_instructions` | TEXT | yes |  |  |  |
| `payroll_deduction_instructions` | TEXT | yes |  |  |  |
| `other_payment_instructions` | TEXT | yes |  |  |  |
| `payment_instructions` | TEXT | yes |  |  |  |
| `tax_rate` | NUMERIC(7, 5) | no |  | `0` |  |
| `shipping_flat_rate` | NUMERIC(10, 2) | yes |  |  |  |
| `allow_pickup` | BOOL | no |  | `1` |  |
| `allow_shipping` | BOOL | no |  | `0` |  |
| `pickup_location` | VARCHAR(300) | yes |  |  |  |
| `notify_emails` | JSON | yes |  |  |  |
| `notify_admins_on_order` | BOOL | no |  | `1` |  |
| `send_order_confirmation` | BOOL | no |  | `1` |  |
| `send_status_updates` | BOOL | no |  | `1` |  |
| `send_payment_reminders` | BOOL | no |  | `1` |  |
| `send_payment_receipts` | BOOL | no |  | `1` |  |
| `send_window_opened` | BOOL | no |  | `1` |  |
| `send_window_closing_reminder` | BOOL | no |  | `1` |  |
| `send_window_closed` | BOOL | no |  | `1` |  |
| `send_vendor_order_updates` | BOOL | no |  | `1` |  |
| `payment_reminder_days` | INTEGER | no |  | `3` |  |
| `window_reminder_hours` | INTEGER | no |  | `48` |  |
| `terms_text` | TEXT | yes |  |  |  |
| `receipt_footer` | TEXT | yes |  |  |  |
| `created_at` | DATETIME | no |  | `now()` |  |
| `updated_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- UNIQUE `ix_store_settings_organization_id` (`organization_id`)

### `store_window_products`

**StoreWindowProduct** · `app/models/storefront.py`

> Which catalog products a window offers, with per-window overrides

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `window_id` | VARCHAR(36) | no | FK |  | → `store_order_windows.id` ON DELETE CASCADE |
| `product_id` | VARCHAR(36) | no | FK, IDX |  | → `store_products.id` ON DELETE CASCADE |
| `price_override` | NUMERIC(10, 2) | yes |  |  |  |
| `quantity_limit` | INTEGER | yes |  |  |  |
| `max_per_member` | INTEGER | yes |  |  |  |
| `sort_order` | INTEGER | no |  | `0` |  |
| `created_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_store_window_products_organization_id` (`organization_id`)
- `ix_store_window_products_product_id` (`product_id`)

**Constraints**

- UNIQUE `uq_store_window_products_window_product` (`window_id`, `product_id`)

## Suggestion

### `suggestion_attachments`

**SuggestionAttachment** · `app/models/suggestion.py`

> A screenshot, re-encoded to WebP on upload. The display name is server-generated because a client filename can identify its author.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `suggestion_id` | VARCHAR(36) | no | FK, IDX |  | → `suggestions.id` ON DELETE CASCADE |
| `position` | INTEGER | no |  | `0` |  |
| `file_name` | VARCHAR(100) | no |  |  |  |
| `file_path` | VARCHAR(500) | no |  |  |  |
| `content_type` | VARCHAR(50) | no |  |  |  |
| `file_size` | INTEGER | no |  |  |  |
| `created_at` | DATETIME | no |  |  |  |

**Indexes**

- `idx_suggestion_attachments_org_suggestion` (`organization_id`, `suggestion_id`)
- `idx_suggestion_attachments_suggestion` (`suggestion_id`)

### `suggestion_box_reviewers`

**SuggestionBoxReviewer** · `app/models/suggestion.py`

> One reviewer grant on a box: either a position or a single member. Reviewers are the only people who can read a box's submissions (a ``SuggestionForward`` extends one suggestion, never the box). Holding ``suggestions.manage`` configures boxes but does not confer read access, so a complaint about an officer is not visible to that officer merely because they administer the boxes.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `box_id` | VARCHAR(36) | no | FK |  | → `suggestion_boxes.id` ON DELETE CASCADE |
| `position_id` | VARCHAR(36) | yes | FK |  | → `positions.id` ON DELETE CASCADE |
| `user_id` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE CASCADE |
| `created_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `idx_suggestion_reviewers_org_box` (`organization_id`, `box_id`)

**Constraints**

- UNIQUE `uq_suggestion_reviewer_pos` (`box_id`, `position_id`)
- UNIQUE `uq_suggestion_reviewer_user` (`box_id`, `user_id`)

### `suggestion_box_watchers`

**SuggestionBoxWatcher** · `app/models/suggestion.py`

> Someone told that a box received a submission, without being able to read it: either a position or a single member. Kept apart from ``SuggestionBoxReviewer`` because the two grant different things. A chief who wants to know the Compliance box is being used must not, by asking, become able to read a complaint about themselves.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `box_id` | VARCHAR(36) | no | FK |  | → `suggestion_boxes.id` ON DELETE CASCADE |
| `position_id` | VARCHAR(36) | yes | FK |  | → `positions.id` ON DELETE CASCADE |
| `user_id` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE CASCADE |
| `created_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `idx_suggestion_watchers_org_box` (`organization_id`, `box_id`)

**Constraints**

- UNIQUE `uq_suggestion_watcher_pos` (`box_id`, `position_id`)
- UNIQUE `uq_suggestion_watcher_user` (`box_id`, `user_id`)

### `suggestion_boxes`

**SuggestionBox** · `app/models/suggestion.py`

> A configurable intake box. Closing a box is ``is_active``. Deleting one cascades through every submission it received (screenshots, threads, forwards), so ``SuggestionService.delete_box`` requires the administrator to type the box's name before deleting a box that holds any submissions.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `name` | VARCHAR(100) | no |  |  |  |
| `description` | TEXT | yes |  |  |  |
| `anonymity_mode` | VARCHAR(16) | no |  | `allowed` |  |
| `follow_up_enabled` | BOOL | no |  | `0` |  |
| `is_active` | BOOL | no |  | `1` |  |
| `public_board_enabled` | BOOL | no |  | `0` |  |
| `intake_questions` | JSON | yes |  |  |  |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `idx_suggestion_boxes_org_active` (`organization_id`, `is_active`)

**Constraints**

- UNIQUE `uq_suggestion_box_org_name` (`organization_id`, `name`)

### `suggestion_forwards`

**SuggestionForward** · `app/models/suggestion.py`

> One suggestion forwarded to a member or a position. A forward makes its recipients reviewers of that single suggestion — they can read it, set its disposition and reply — without opening the rest of the box to them. Only the box's own reviewers can forward or withdraw one; a recipient cannot pass it on, so access never spreads further without a box reviewer's decision.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `suggestion_id` | VARCHAR(36) | no | FK |  | → `suggestions.id` ON DELETE CASCADE |
| `position_id` | VARCHAR(36) | yes | FK |  | → `positions.id` ON DELETE CASCADE |
| `user_id` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE CASCADE |
| `forwarded_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `created_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `idx_suggestion_forwards_org_suggestion` (`organization_id`, `suggestion_id`)

**Constraints**

- UNIQUE `uq_suggestion_forward_pos` (`suggestion_id`, `position_id`)
- UNIQUE `uq_suggestion_forward_user` (`suggestion_id`, `user_id`)

### `suggestion_messages`

**SuggestionMessage** · `app/models/suggestion.py`

> One entry in a follow-up thread. Ordered by ``sequence`` rather than ``created_at``: the submitter side of an anonymous thread is stored at day precision, so timestamps cannot order it.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `suggestion_id` | VARCHAR(36) | no | FK |  | → `suggestions.id` ON DELETE CASCADE |
| `sequence` | INTEGER | no |  |  |  |
| `author_role` | VARCHAR(16) | no |  |  |  |
| `author_id` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `body` | TEXT | no |  |  |  |
| `created_at` | DATETIME | no |  |  |  |

**Indexes**

- `idx_suggestion_messages_org_suggestion` (`organization_id`, `suggestion_id`)

**Constraints**

- UNIQUE `uq_suggestion_msg_seq` (`suggestion_id`, `sequence`)

### `suggestion_status_events`

**SuggestionStatusEvent** · `app/models/suggestion.py`

> One step a reviewer took that the submitter can see: a disposition change, a public response, or both at once. Deliberately carries no reviewer id. The submitter sees "Reviewers", not a name, and who acted is already in the audit log. Receipt is not stored as an event: it is the suggestion's own ``created_at``, which for an anonymous submission is already truncated to the day.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `suggestion_id` | VARCHAR(36) | no | FK |  | → `suggestions.id` ON DELETE CASCADE |
| `sequence` | INTEGER | no |  |  |  |
| `disposition` | VARCHAR(32) | no |  |  |  |
| `public_response` | TEXT | yes |  |  |  |
| `created_at` | DATETIME | no |  |  |  |

**Indexes**

- `idx_suggestion_status_events_org_suggestion` (`organization_id`, `suggestion_id`)

**Constraints**

- UNIQUE `uq_suggestion_status_event_seq` (`suggestion_id`, `sequence`)

### `suggestion_votes`

**SuggestionVote** · `app/models/suggestion.py`

> One member's support for a published suggestion. Who voted is stored only so a member can take their vote back and cannot vote twice; no endpoint returns another member's vote.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `suggestion_id` | VARCHAR(36) | no | FK |  | → `suggestions.id` ON DELETE CASCADE |
| `user_id` | VARCHAR(36) | no | FK |  | → `users.id` ON DELETE CASCADE |
| `created_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `idx_suggestion_votes_org_suggestion` (`organization_id`, `suggestion_id`)

**Constraints**

- UNIQUE `uq_suggestion_vote_user` (`suggestion_id`, `user_id`)

### `suggestions`

**Suggestion** · `app/models/suggestion.py`

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `box_id` | VARCHAR(36) | no | FK |  | → `suggestion_boxes.id` ON DELETE CASCADE |
| `is_anonymous` | BOOL | no |  | `False` |  |
| `submitted_by` | VARCHAR(36) | yes | FK, IDX |  | → `users.id` ON DELETE SET NULL |
| `follow_up_key_hash` | VARCHAR(64) | yes | UQ |  |  |
| `title` | VARCHAR(200) | no |  |  |  |
| `details` | TEXT | no |  |  |  |
| `intake_answers` | JSON | yes |  |  |  |
| `routed_from_box_id` | VARCHAR(36) | yes | FK |  | → `suggestion_boxes.id` ON DELETE SET NULL |
| `disposition` | VARCHAR(32) | no |  | `new` |  |
| `internal_note` | TEXT | yes |  |  |  |
| `disposition_updated_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `disposition_updated_at` | DATETIME | yes |  |  |  |
| `published_at` | DATETIME | yes |  |  |  |
| `published_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `published_title` | VARCHAR(200) | yes |  |  |  |
| `published_summary` | TEXT | yes |  |  |  |
| `created_at` | DATETIME | no |  |  |  |
| `updated_at` | DATETIME | no |  |  |  |

**Indexes**

- `idx_suggestions_org_box` (`organization_id`, `box_id`)
- `idx_suggestions_submitter` (`submitted_by`)

**Constraints**

- UNIQUE `uq_suggestions_follow_up_key_hash` (`follow_up_key_hash`)

## Testing_Checklist

### `testing_checklist_entries`

**TestingChecklistEntry** · `app/models/testing_checklist.py`

> One tester's finding on one page, in one run. Never merged with another tester's: two accounts marking the same page are two observations, and the one made by the account holding fewer grants is usually the interesting one.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `run_id` | VARCHAR(36) | no | FK, UQ-IDX |  | → `testing_runs.id` ON DELETE CASCADE |
| `user_id` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `route_path` | VARCHAR(200) | no |  |  |  |
| `status` | ENUM(`untested`, `pass`, `fail`, `blocked`) | no |  | `'untested'` |  |
| `note` | TEXT | yes |  |  |  |
| `params` | JSON | yes |  |  |  |
| `tested_as` | JSON | yes |  |  |  |
| `build_id` | VARCHAR(64) | yes |  |  |  |
| `expected_access` | ENUM(`open`, `allowed`, `denied`, `module-off`) | yes |  |  |  |
| `checked_at` | DATETIME | yes |  |  |  |
| `created_at` | DATETIME | no |  | `now()` |  |
| `updated_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- UNIQUE `idx_testing_check_unique` (`run_id`, `user_id`, `route_path`)
- `ix_testing_checklist_entries_organization_id` (`organization_id`)

### `testing_runs`

**TestingRun** · `app/models/testing_checklist.py`

> One named pass over the checklist. Starting a run archives the previous one by existing: the newest run is the current one. Nothing is closed, so there is no "two active runs" state to repair, and every earlier run stays readable and exportable.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, UQ-IDX |  | → `organizations.id` ON DELETE CASCADE |
| `sequence` | INTEGER | no |  |  |  |
| `label` | VARCHAR(120) | no |  |  |  |
| `build_id` | VARCHAR(64) | yes |  |  |  |
| `started_by_id` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `started_at` | DATETIME | no |  | `now()` |  |
| `created_at` | DATETIME | no |  | `now()` |  |
| `updated_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- UNIQUE `idx_testing_run_org_sequence` (`organization_id`, `sequence`)
- `ix_testing_runs_organization_id` (`organization_id`)

## Training

### `basic_apparatus`

**BasicApparatus** · `app/models/training.py`

> Lightweight apparatus/vehicle definition for shift scheduling. Used when the full Apparatus module is not enabled. Provides basic vehicle/unit definitions with crew positions for shift staffing.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `unit_number` | VARCHAR(20) | no |  |  |  |
| `name` | VARCHAR(100) | no |  |  |  |
| `apparatus_type` | VARCHAR(50) | no |  | `engine` |  |
| `min_staffing` | INTEGER | yes |  | `1` |  |
| `positions` | JSON | yes |  |  |  |
| `is_active` | BOOL | yes |  | `True` |  |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `idx_basic_apparatus_org` (`organization_id`)

### `competency_matrices`

**CompetencyMatrix** · `app/models/training.py`

> Competency Matrix model Maps positions/roles to required skills at specific competency levels. Based on NFPA 1021 (Fire Officer) and NFPA 1041 (Instructor) frameworks.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `name` | VARCHAR(255) | no |  |  |  |
| `description` | TEXT | yes |  |  |  |
| `position` | VARCHAR(100) | no | IDX |  |  |
| `role_id` | VARCHAR(36) | yes | IDX |  |  |
| `skill_requirements` | JSON | no |  | `list()` |  |
| `active` | BOOL | yes | IDX | `True` |  |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |

**Indexes**

- `idx_competency_matrix_org` (`organization_id`, `position`)
- `ix_competency_matrices_active` (`active`)
- `ix_competency_matrices_position` (`position`)
- `ix_competency_matrices_role_id` (`role_id`)

### `course_classes`

**CourseClass** · `app/models/training.py`

> Course Class model — one row of a multi-class course's syllabus. A recruit school is a single TrainingCourse whose syllabus is fifteen of these. A class is described *relative* to the course start (``day_offset`` + local ``start_time``); it becomes a real dated event only when a cohort is generated from the course.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `course_id` | VARCHAR(36) | no | FK, IDX |  | → `training_courses.id` ON DELETE CASCADE |
| `class_course_id` | VARCHAR(36) | no | FK, IDX |  | → `training_courses.id` ON DELETE CASCADE |
| `sequence` | INTEGER | no |  |  |  |
| `section_name` | VARCHAR(255) | yes |  |  |  |
| `title` | VARCHAR(255) | yes |  |  |  |
| `description` | TEXT | yes |  |  |  |
| `day_offset` | INTEGER | no |  | `0` |  |
| `start_time` | VARCHAR(5) | yes |  |  |  |
| `duration_minutes` | INTEGER | yes |  |  |  |
| `credit_hours` | FLOAT | yes |  |  |  |
| `instructor_id` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `instructor` | VARCHAR(255) | yes |  |  |  |
| `location_id` | VARCHAR(36) | yes | FK |  | → `locations.id` ON DELETE RESTRICT |
| `location` | VARCHAR(300) | yes |  |  |  |
| `category_id` | VARCHAR(36) | yes | FK |  | → `training_categories.id` ON DELETE SET NULL |
| `requirement_id` | VARCHAR(36) | yes | FK |  | → `training_requirements.id` ON DELETE SET NULL |
| `phase_id` | VARCHAR(36) | yes | FK |  | → `program_phases.id` ON DELETE SET NULL |
| `is_required` | BOOL | no |  | `True` |  |
| `counts_toward_certification` | BOOL | no |  | `True` |  |
| `active` | BOOL | no |  | `True` |  |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |

**Indexes**

- `idx_course_class_org_course` (`organization_id`, `course_id`)
- `ix_course_classes_class_course_id` (`class_course_id`)
- `ix_course_classes_course_id` (`course_id`)
- `ix_course_classes_organization_id` (`organization_id`)

**Constraints**

- UNIQUE `uq_course_class_sequence` (`course_id`, `sequence`)

### `course_cohort_classes`

**CourseCohortClass** · `app/models/training.py`

> Course Cohort Class model — a syllabus row materialized onto real dates. This row is the stable identity of "class 7 of the fall recruit school"; the Event and TrainingSession are its current realization. Keeping them separate is what makes rescheduling, cancelling, and idempotent regeneration possible.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `cohort_id` | VARCHAR(36) | no | FK, IDX |  | → `course_cohorts.id` ON DELETE CASCADE |
| `course_class_id` | VARCHAR(36) | yes | FK |  | → `course_classes.id` ON DELETE SET NULL |
| `sequence` | INTEGER | no |  |  |  |
| `title` | VARCHAR(255) | no |  |  |  |
| `description` | TEXT | yes |  |  |  |
| `scheduled_start` | DATETIME | no |  |  |  |
| `scheduled_end` | DATETIME | no |  |  |  |
| `event_id` | VARCHAR(36) | yes | FK, UQ |  | → `events.id` ON DELETE SET NULL |
| `training_session_id` | VARCHAR(36) | yes | FK |  | → `training_sessions.id` ON DELETE SET NULL |
| `status` | ENUM(`scheduled`, `completed`, `cancelled`) | no | IDX | `'scheduled'` |  |
| `class_course_id` | VARCHAR(36) | yes | FK |  | → `training_courses.id` ON DELETE SET NULL |
| `credit_hours` | FLOAT | yes |  |  |  |
| `instructor_id` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `instructor` | VARCHAR(255) | yes |  |  |  |
| `location_id` | VARCHAR(36) | yes | FK |  | → `locations.id` ON DELETE RESTRICT |
| `location` | VARCHAR(300) | yes |  |  |  |
| `category_id` | VARCHAR(36) | yes | FK |  | → `training_categories.id` ON DELETE SET NULL |
| `requirement_id` | VARCHAR(36) | yes | FK |  | → `training_requirements.id` ON DELETE SET NULL |
| `phase_id` | VARCHAR(36) | yes | FK |  | → `program_phases.id` ON DELETE SET NULL |
| `counts_toward_certification` | BOOL | no |  | `True` |  |
| `cancellation_reason` | TEXT | yes |  |  |  |
| `makeup_for_class_id` | VARCHAR(36) | yes | FK |  | → `course_cohort_classes.id` ON DELETE SET NULL |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `idx_cohort_class_start` (`organization_id`, `scheduled_start`)
- `ix_course_cohort_classes_cohort_id` (`cohort_id`)
- `ix_course_cohort_classes_organization_id` (`organization_id`)
- `ix_course_cohort_classes_status` (`status`)

**Constraints**

- UNIQUE `uq_cohort_class_sequence` (`cohort_id`, `sequence`)
- UNIQUE `uq_cohort_class_source` (`cohort_id`, `course_class_id`)
- UNIQUE `uq_course_cohort_classes_event_id` (`event_id`)

### `course_cohort_members`

**CourseCohortMember** · `app/models/training.py`

> Course Cohort Member model — the roster of one cohort. Links a member to the cohort and to the ProgramEnrollment that tracks their pipeline progress, so a student's classes and their credit are one record.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `cohort_id` | VARCHAR(36) | no | FK, IDX |  | → `course_cohorts.id` ON DELETE CASCADE |
| `user_id` | VARCHAR(36) | no | FK, IDX |  | → `users.id` ON DELETE CASCADE |
| `enrollment_id` | VARCHAR(36) | yes | FK |  | → `program_enrollments.id` ON DELETE SET NULL |
| `status` | ENUM(`active`, `withdrawn`, `completed`) | no |  | `'active'` |  |
| `notes` | TEXT | yes |  |  |  |
| `withdrawn_at` | DATETIME | yes |  |  |  |
| `added_at` | DATETIME | yes |  | `now()` |  |
| `added_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |

**Indexes**

- `ix_course_cohort_members_cohort_id` (`cohort_id`)
- `ix_course_cohort_members_organization_id` (`organization_id`)
- `ix_course_cohort_members_user_id` (`user_id`)

**Constraints**

- UNIQUE `uq_cohort_member_user` (`cohort_id`, `user_id`)

### `course_cohort_missed_classes`

**CohortMissedClass** · `app/models/training.py`

> An officer's decision for a class held before a member joined (W27-3). A member added to a running cohort is RSVP'd only to classes still to come, so every class before they joined needs a decision: credit them for it (they covered the material elsewhere), or schedule a make-up session for them alone. One row per member and class; a class with no row is still awaiting a decision.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `cohort_id` | VARCHAR(36) | no | FK, IDX |  | → `course_cohorts.id` ON DELETE CASCADE |
| `cohort_member_id` | VARCHAR(36) | no | FK |  | → `course_cohort_members.id` ON DELETE CASCADE |
| `cohort_class_id` | VARCHAR(36) | no | FK |  | → `course_cohort_classes.id` ON DELETE CASCADE |
| `resolution` | ENUM(`credited`, `makeup_scheduled`) | no |  |  |  |
| `training_record_id` | VARCHAR(36) | yes | FK |  | → `training_records.id` ON DELETE SET NULL |
| `makeup_class_id` | VARCHAR(36) | yes | FK |  | → `course_cohort_classes.id` ON DELETE SET NULL |
| `recorded_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `recorded_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `ix_course_cohort_missed_classes_cohort_id` (`cohort_id`)
- `ix_course_cohort_missed_classes_organization_id` (`organization_id`)

**Constraints**

- UNIQUE `uq_cohort_missed_class` (`cohort_member_id`, `cohort_class_id`)

### `course_cohorts`

**CourseCohort** · `app/models/training.py`

> Course Cohort model — one scheduled run of a multi-class course. "Recruit School — Fall 2026" starting 2026-09-08. Generating a cohort turns each syllabus row into a real Event + TrainingSession, enrolls the roster in the linked training program, and RSVPs them to every class.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `course_id` | VARCHAR(36) | no | FK, IDX |  | → `training_courses.id` ON DELETE CASCADE |
| `name` | VARCHAR(255) | no |  |  |  |
| `code` | VARCHAR(50) | yes |  |  |  |
| `description` | TEXT | yes |  |  |  |
| `start_date` | DATE | no |  |  |  |
| `status` | ENUM(`draft`, `scheduled`, `in_progress`, `completed`, `cancelled`) | no | IDX | `'draft'` |  |
| `program_id` | VARCHAR(36) | yes | FK |  | → `training_programs.id` ON DELETE SET NULL |
| `meeting_days` | JSON | yes |  |  |  |
| `default_start_time` | VARCHAR(5) | yes |  |  |  |
| `default_duration_minutes` | INTEGER | yes |  |  |  |
| `date_roll_policy` | ENUM(`none`, `next_business_day`, `next_meeting_day`) | no |  | `'none'` |  |
| `blackout_dates` | JSON | yes |  |  |  |
| `location_id` | VARCHAR(36) | yes | FK |  | → `locations.id` ON DELETE RESTRICT |
| `location` | VARCHAR(300) | yes |  |  |  |
| `requires_rsvp` | BOOL | no |  | `True` |  |
| `auto_create_records` | BOOL | no |  | `True` |  |
| `generated_at` | DATETIME | yes |  |  |  |
| `generated_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `notes` | TEXT | yes |  |  |  |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |

**Indexes**

- `idx_course_cohort_org_course` (`organization_id`, `course_id`)
- `ix_course_cohorts_course_id` (`course_id`)
- `ix_course_cohorts_organization_id` (`organization_id`)
- `ix_course_cohorts_status` (`status`)

### `external_category_mappings`

**ExternalCategoryMapping** · `app/models/training.py`

> External Category Mapping model Maps categories from external training platforms to internal TrainingCategories.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `provider_id` | VARCHAR(36) | no | FK, IDX |  | → `external_training_providers.id` ON DELETE CASCADE |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `external_category_id` | VARCHAR(255) | no |  |  |  |
| `external_category_name` | VARCHAR(255) | no |  |  |  |
| `external_category_code` | VARCHAR(100) | yes |  |  |  |
| `internal_category_id` | VARCHAR(36) | yes | FK |  | → `training_categories.id` ON DELETE SET NULL |
| `is_mapped` | BOOL | yes |  | `False` |  |
| `auto_mapped` | BOOL | yes |  | `False` |  |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |
| `mapped_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |

**Indexes**

- `idx_ext_mapping_external` (`provider_id`, `external_category_id`)
- `ix_external_category_mappings_organization_id` (`organization_id`)

### `external_course_mappings`

**ExternalCourseMapping** · `app/models/training.py`

> Maps a provider's course id to a course in the department's library. Target Solutions reissues a course under a new Course ID when it publishes a new version (a new HIPAA video, a re-accredited CAPCE course). Requirements link to the library course, never to a provider id, so mapping each version here keeps one annual requirement satisfied by whichever version a member took. Imports set ``TrainingRecord.course_id`` from this mapping.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `provider_id` | VARCHAR(36) | no | FK, UQ-IDX |  | → `external_training_providers.id` ON DELETE CASCADE |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `external_course_id` | VARCHAR(255) | no |  |  |  |
| `external_course_name` | VARCHAR(500) | no |  |  |  |
| `internal_course_id` | VARCHAR(36) | yes | FK, IDX |  | → `training_courses.id` ON DELETE SET NULL |
| `is_mapped` | BOOL | no |  | `False` |  |
| `notified_at` | DATETIME | yes |  |  |  |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |
| `mapped_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |

**Indexes**

- UNIQUE `idx_ext_course_mapping_external` (`provider_id`, `external_course_id`)
- `idx_ext_course_mapping_internal` (`internal_course_id`)
- `ix_external_course_mappings_organization_id` (`organization_id`)

### `external_training_imports`

**ExternalTrainingImport** · `app/models/training.py`

> External Training Import model Stores imported training records from external providers. Links external records to internal TrainingRecords.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `provider_id` | VARCHAR(36) | no | FK, UQ-IDX |  | → `external_training_providers.id` ON DELETE CASCADE |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `sync_log_id` | VARCHAR(36) | yes | FK, IDX |  | → `external_training_sync_logs.id` ON DELETE SET NULL |
| `external_record_id` | VARCHAR(255) | no |  |  |  |
| `external_user_id` | VARCHAR(255) | yes |  |  |  |
| `external_course_id` | VARCHAR(255) | yes |  |  |  |
| `external_category_id` | VARCHAR(255) | yes |  |  |  |
| `course_title` | VARCHAR(500) | no |  |  |  |
| `course_code` | VARCHAR(100) | yes |  |  |  |
| `description` | TEXT | yes |  |  |  |
| `duration_minutes` | INTEGER | yes |  |  |  |
| `credit_hours` | FLOAT | yes |  |  |  |
| `course_hours_credited` | FLOAT | yes |  |  |  |
| `completion_date` | DATETIME | yes |  |  |  |
| `score` | FLOAT | yes |  |  |  |
| `passed` | BOOL | yes |  |  |  |
| `external_category_name` | VARCHAR(255) | yes |  |  |  |
| `raw_data` | JSON | yes |  |  |  |
| `training_record_id` | VARCHAR(36) | yes | FK, IDX |  | → `training_records.id` ON DELETE SET NULL |
| `user_id` | VARCHAR(36) | yes | FK, IDX |  | → `users.id` ON DELETE SET NULL |
| `import_status` | VARCHAR(50) | yes | IDX | `'pending'` |  |
| `import_error` | TEXT | yes |  |  |  |
| `imported_at` | DATETIME | yes |  |  |  |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- UNIQUE `idx_ext_import_external` (`provider_id`, `external_record_id`)
- `idx_ext_import_provider` (`provider_id`, `import_status`)
- `idx_ext_import_user` (`user_id`)
- `ix_external_training_imports_import_status` (`import_status`)
- `ix_external_training_imports_organization_id` (`organization_id`)
- `ix_external_training_imports_sync_log_id` (`sync_log_id`)
- `ix_external_training_imports_training_record_id` (`training_record_id`)

### `external_training_providers`

**ExternalTrainingProvider** · `app/models/training.py`

> External Training Provider model Configuration for connecting to external training platforms like Vector Solutions, Target Solutions, Lexipol, etc.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `name` | VARCHAR(255) | no |  |  |  |
| `provider_type` | ENUM(`vector_solutions`, `target_solutions`, `lexipol`, `i_am_responding`, `custom_api`) | no | IDX |  |  |
| `description` | TEXT | yes |  |  |  |
| `api_base_url` | VARCHAR(500) | yes |  |  |  |
| `api_key` | TEXT | yes |  |  |  |
| `api_secret` | TEXT | yes |  |  |  |
| `client_id` | VARCHAR(255) | yes |  |  |  |
| `client_secret` | TEXT | yes |  |  |  |
| `auth_type` | VARCHAR(50) | yes |  | `'api_key'` |  |
| `config` | JSON | yes |  |  |  |
| `auto_sync_enabled` | BOOL | yes |  | `False` |  |
| `sync_interval_hours` | INTEGER | yes |  | `24` |  |
| `last_sync_at` | DATETIME | yes |  |  |  |
| `next_sync_at` | DATETIME | yes |  |  |  |
| `default_category_id` | VARCHAR(36) | yes | FK |  | → `training_categories.id` ON DELETE SET NULL |
| `active` | BOOL | yes | IDX | `True` |  |
| `connection_verified` | BOOL | yes |  | `False` |  |
| `last_connection_test` | DATETIME | yes |  |  |  |
| `connection_error` | TEXT | yes |  |  |  |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |

**Indexes**

- `idx_ext_provider_org` (`organization_id`, `active`)
- `idx_ext_provider_type` (`provider_type`)
- `ix_external_training_providers_active` (`active`)

### `external_training_sync_logs`

**ExternalTrainingSyncLog** · `app/models/training.py`

> External Training Sync Log model Tracks sync operations with external training providers.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `provider_id` | VARCHAR(36) | no | FK, IDX |  | → `external_training_providers.id` ON DELETE CASCADE |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `sync_type` | VARCHAR(50) | no |  |  |  |
| `status` | ENUM(`pending`, `in_progress`, `completed`, `failed`, `partial`) | yes | IDX | `'pending'` |  |
| `started_at` | DATETIME | yes | IDX | `now()` |  |
| `completed_at` | DATETIME | yes |  |  |  |
| `records_fetched` | INTEGER | yes |  | `0` |  |
| `records_imported` | INTEGER | yes |  | `0` |  |
| `records_updated` | INTEGER | yes |  | `0` |  |
| `records_skipped` | INTEGER | yes |  | `0` |  |
| `records_failed` | INTEGER | yes |  | `0` |  |
| `error_message` | TEXT | yes |  |  |  |
| `error_details` | JSON | yes |  |  |  |
| `sync_from_date` | DATE | yes |  |  |  |
| `sync_to_date` | DATE | yes |  |  |  |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `initiated_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |

**Indexes**

- `idx_sync_log_date` (`started_at`)
- `idx_sync_log_provider` (`provider_id`, `status`)
- `ix_external_training_sync_logs_organization_id` (`organization_id`)
- `ix_external_training_sync_logs_status` (`status`)

### `external_user_mappings`

**ExternalUserMapping** · `app/models/training.py`

> External User Mapping model Maps users from external training platforms to internal Users.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `provider_id` | VARCHAR(36) | no | FK, IDX |  | → `external_training_providers.id` ON DELETE CASCADE |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `external_user_id` | VARCHAR(255) | no |  |  |  |
| `external_username` | VARCHAR(255) | yes |  |  |  |
| `external_email` | TEXT | yes |  |  |  |
| `external_name` | VARCHAR(255) | yes |  |  |  |
| `internal_user_id` | VARCHAR(36) | yes | FK, IDX |  | → `users.id` ON DELETE SET NULL |
| `is_mapped` | BOOL | yes |  | `False` |  |
| `auto_mapped` | BOOL | yes |  | `False` |  |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |
| `mapped_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |

**Indexes**

- `idx_ext_user_external` (`provider_id`, `external_user_id`)
- `idx_ext_user_internal` (`internal_user_id`)
- `ix_external_user_mappings_organization_id` (`organization_id`)

### `instructor_qualifications`

**InstructorQualification** · `app/models/training.py`

> Instructor Qualification model Tracks which users are qualified to instruct or evaluate specific courses and skills. Based on NFPA 1041 requirements.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `user_id` | VARCHAR(36) | no | FK, IDX |  | → `users.id` ON DELETE CASCADE |
| `qualification_type` | VARCHAR(50) | no |  |  |  |
| `course_id` | VARCHAR(36) | yes | FK, IDX |  | → `training_courses.id` ON DELETE CASCADE |
| `skill_evaluation_id` | VARCHAR(36) | yes | FK, IDX |  | → `skill_evaluations.id` ON DELETE CASCADE |
| `category_id` | VARCHAR(36) | yes | FK |  | → `training_categories.id` ON DELETE CASCADE |
| `certification_number` | VARCHAR(100) | yes |  |  |  |
| `issuing_agency` | VARCHAR(255) | yes |  |  |  |
| `certification_level` | VARCHAR(50) | yes |  |  |  |
| `issued_date` | DATE | yes |  |  |  |
| `expiration_date` | DATE | yes | IDX |  |  |
| `active` | BOOL | yes | IDX | `True` |  |
| `verified` | BOOL | yes |  | `False` |  |
| `verified_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `verified_at` | DATETIME | yes |  |  |  |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |

**Indexes**

- `idx_instructor_qual_course` (`course_id`)
- `idx_instructor_qual_expiration` (`expiration_date`)
- `idx_instructor_qual_skill` (`skill_evaluation_id`)
- `idx_instructor_qual_user` (`user_id`, `active`)
- `ix_instructor_qualifications_active` (`active`)
- `ix_instructor_qualifications_organization_id` (`organization_id`)

### `member_competencies`

**MemberCompetency** · `app/models/training.py`

> Member Competency model Tracks a member's current competency level for a specific skill. Updated when skill evaluations are completed. Supports skill decay tracking (requires re-validation after N months).

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `user_id` | VARCHAR(36) | no | FK, IDX |  | → `users.id` ON DELETE CASCADE |
| `skill_evaluation_id` | VARCHAR(36) | no | FK, IDX |  | → `skill_evaluations.id` ON DELETE CASCADE |
| `current_level` | ENUM(`novice`, `advanced_beginner`, `competent`, `proficient`, `expert`) | no |  | `'novice'` |  |
| `previous_level` | ENUM(`novice`, `advanced_beginner`, `competent`, `proficient`, `expert`) | yes |  |  |  |
| `last_evaluated_at` | DATETIME | yes |  |  |  |
| `last_evaluator_id` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `evaluation_count` | INTEGER | yes |  | `0` |  |
| `last_score` | FLOAT | yes |  |  |  |
| `decay_months` | INTEGER | yes |  |  |  |
| `decay_warning_sent` | BOOL | yes |  | `False` |  |
| `next_evaluation_due` | DATE | yes | IDX |  |  |
| `score_history` | JSON | yes |  |  |  |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `idx_member_comp_decay` (`next_evaluation_due`)
- `idx_member_comp_org` (`organization_id`)
- `idx_member_comp_user` (`user_id`, `skill_evaluation_id`)
- `ix_member_competencies_skill_evaluation_id` (`skill_evaluation_id`)

### `multi_agency_trainings`

**MultiAgencyTraining** · `app/models/training.py`

> Multi-Agency Training model Tags training records and sessions as multi-agency exercises, records participating organizations, and supports cross-org credential verification. Industry standard: NFPA 1500 Chapter 5 and FEMA NIMS require documented joint training.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `training_session_id` | VARCHAR(36) | yes | FK, IDX |  | → `training_sessions.id` ON DELETE CASCADE |
| `training_record_id` | VARCHAR(36) | yes | FK |  | → `training_records.id` ON DELETE SET NULL |
| `exercise_name` | VARCHAR(255) | no |  |  |  |
| `exercise_type` | VARCHAR(50) | no |  |  |  |
| `description` | TEXT | yes |  |  |  |
| `participating_organizations` | JSON | no |  |  |  |
| `lead_agency` | VARCHAR(255) | yes |  |  |  |
| `total_participants` | INTEGER | yes |  |  |  |
| `ics_position_assignments` | JSON | yes |  |  |  |
| `nims_compliant` | BOOL | yes |  | `False` |  |
| `after_action_report` | TEXT | yes |  |  |  |
| `lessons_learned` | JSON | yes |  |  |  |
| `mutual_aid_agreement_id` | VARCHAR(100) | yes |  |  |  |
| `exercise_date` | DATE | no | IDX |  |  |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |

**Indexes**

- `idx_multi_agency_date` (`exercise_date`)
- `idx_multi_agency_org` (`organization_id`)
- `idx_multi_agency_session` (`training_session_id`)

### `program_enrollments`

**ProgramEnrollment** · `app/models/training.py`

> Program Enrollment model Tracks member enrollment in training programs.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `user_id` | VARCHAR(36) | no | FK, IDX |  | → `users.id` ON DELETE CASCADE |
| `program_id` | VARCHAR(36) | no | FK, IDX |  | → `training_programs.id` ON DELETE CASCADE |
| `enrolled_at` | DATETIME | no |  | `now()` |  |
| `target_completion_date` | DATE | yes | IDX |  |  |
| `current_phase_id` | VARCHAR(36) | yes | FK |  | → `program_phases.id` ON DELETE SET NULL |
| `progress_percentage` | FLOAT | yes |  | `0.0` |  |
| `status` | ENUM(`active`, `completed`, `expired`, `on_hold`, `withdrawn`, `failed`) | no | IDX | `active` |  |
| `completed_at` | DATETIME | yes |  |  |  |
| `completion_reason` | TEXT | yes |  |  |  |
| `withdrawn_at` | DATETIME | yes |  |  |  |
| `withdrawal_reason` | TEXT | yes |  |  |  |
| `notes` | TEXT | yes |  |  |  |
| `deadline_warning_sent` | BOOL | yes |  | `False` |  |
| `deadline_warning_sent_at` | DATETIME | yes |  |  |  |
| `struggling_alert_sent_at` | DATETIME | yes |  |  |  |
| `cycle_started_at` | DATETIME | yes |  |  |  |
| `next_recert_reset_at` | DATE | yes | IDX |  |  |
| `last_recert_reset_at` | DATETIME | yes |  |  |  |
| `created_at` | DATETIME | no |  | `now()` |  |
| `updated_at` | DATETIME | no |  | `now()` |  |
| `enrolled_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |

**Indexes**

- `idx_enrollment_deadline` (`target_completion_date`)
- `idx_enrollment_program` (`program_id`, `status`)
- `idx_enrollment_user` (`user_id`, `status`)
- `ix_program_enrollments_next_recert_reset_at` (`next_recert_reset_at`)
- `ix_program_enrollments_organization_id` (`organization_id`)
- `ix_program_enrollments_status` (`status`)

### `program_milestone_achievements`

**ProgramMilestoneAchievement** · `app/models/training.py`

> One enrollment's record of meeting one milestone. The unique (milestone, enrollment) pair is what makes a milestone fire at most once per enrollment: the progress write, the skills and knowledge test hooks and the scheduled sweep can all evaluate the same member at once, and only the one whose insert lands sends anything. A cycle reset deletes the enrollment's rows so the new cycle earns its milestones again; a new enrollment has none to begin with.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `milestone_id` | VARCHAR(36) | no | FK |  | → `program_milestones.id` ON DELETE CASCADE |
| `enrollment_id` | VARCHAR(36) | no | FK, IDX |  | → `program_enrollments.id` ON DELETE CASCADE |
| `outcome` | VARCHAR(20) | no |  |  |  |
| `reached_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_program_milestone_achievements_enrollment_id` (`enrollment_id`)

**Constraints**

- UNIQUE `uq_milestone_achievement` (`milestone_id`, `enrollment_id`)

### `program_milestone_items`

**ProgramMilestoneItem** · `app/models/training.py`

> A course, skills test or knowledge test a milestone waits for. Exactly one of the three target columns is set, matching ``item_type``; the service enforces it on every write. CASCADE on each target: an item whose course or test is deleted outright has nothing left to complete, and keeping it would leave an "all" milestone that can never be reached.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `milestone_id` | VARCHAR(36) | no | FK, IDX |  | → `program_milestones.id` ON DELETE CASCADE |
| `item_type` | VARCHAR(20) | no |  |  |  |
| `course_id` | VARCHAR(36) | yes | FK, IDX |  | → `training_courses.id` ON DELETE CASCADE |
| `skill_template_id` | VARCHAR(36) | yes | FK, IDX |  | → `skill_templates.id` ON DELETE CASCADE |
| `knowledge_test_id` | VARCHAR(36) | yes | FK, IDX |  | → `knowledge_tests.id` ON DELETE CASCADE |
| `sort_order` | INTEGER | no |  | `0` |  |
| `created_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_program_milestone_items_course_id` (`course_id`)
- `ix_program_milestone_items_knowledge_test_id` (`knowledge_test_id`)
- `ix_program_milestone_items_milestone_id` (`milestone_id`)
- `ix_program_milestone_items_skill_template_id` (`skill_template_id`)

### `program_milestones`

**ProgramMilestone** · `app/models/training.py`

> Program Milestone model Defines milestones/checkpoints within a program or phase.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `program_id` | VARCHAR(36) | no | FK, IDX |  | → `training_programs.id` ON DELETE CASCADE |
| `phase_id` | VARCHAR(36) | yes | FK, IDX |  | → `program_phases.id` ON DELETE CASCADE |
| `name` | VARCHAR(255) | no |  |  |  |
| `description` | TEXT | yes |  |  |  |
| `completion_percentage_threshold` | FLOAT | yes |  |  |  |
| `notification_message` | TEXT | yes |  |  |  |
| `requires_verification` | BOOL | yes |  | `False` |  |
| `verification_notes` | TEXT | yes |  |  |  |
| `item_match_mode` | VARCHAR(10) | no |  | `all` |  |
| `counts_prior_completions` | BOOL | no |  | `false` |  |
| `notify_member` | BOOL | no |  | `true` |  |
| `notify_position_ids` | JSON | yes |  |  |  |
| `notify_user_ids` | JSON | yes |  |  |  |
| `officer_message` | TEXT | yes |  |  |  |
| `created_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `idx_milestone_program` (`program_id`)
- `ix_program_milestones_phase_id` (`phase_id`)

### `program_phases`

**ProgramPhase** · `app/models/training.py`

> Program Phase model Represents a phase/stage within a training program.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `program_id` | VARCHAR(36) | no | FK |  | → `training_programs.id` ON DELETE CASCADE |
| `phase_number` | INTEGER | no |  |  |  |
| `name` | VARCHAR(255) | no |  |  |  |
| `description` | TEXT | yes |  |  |  |
| `prerequisite_phase_ids` | JSON | yes |  |  |  |
| `requires_manual_advancement` | BOOL | yes |  | `False` |  |
| `time_limit_days` | INTEGER | yes |  |  |  |
| `created_at` | DATETIME | no |  | `now()` |  |
| `updated_at` | DATETIME | no |  | `now()` |  |

**Constraints**

- UNIQUE `uq_program_phases_program_id_phase_number` (`program_id`, `phase_number`)

### `program_requirements`

**ProgramRequirement** · `app/models/training.py`

> Program Requirement model Links training requirements to programs/phases.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `program_id` | VARCHAR(36) | no | FK, IDX |  | → `training_programs.id` ON DELETE CASCADE |
| `phase_id` | VARCHAR(36) | yes | FK, IDX |  | → `program_phases.id` ON DELETE CASCADE |
| `requirement_id` | VARCHAR(36) | no | FK, IDX |  | → `training_requirements.id` ON DELETE CASCADE |
| `is_required` | BOOL | yes |  | `True` |  |
| `is_prerequisite` | BOOL | yes |  | `False` |  |
| `sort_order` | INTEGER | yes |  | `0` |  |
| `owns_requirement` | BOOL | no |  | `true` |  |
| `program_specific_description` | TEXT | yes |  |  |  |
| `custom_deadline_days` | INTEGER | yes |  |  |  |
| `notification_message` | TEXT | yes |  |  |  |
| `created_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `idx_prog_req_phase` (`phase_id`)
- `idx_prog_req_program` (`program_id`)
- `ix_program_requirements_requirement_id` (`requirement_id`)

### `recertification_pathways`

**RecertificationPathway** · `app/models/training.py`

> Recertification Pathway model Defines how to renew an expiring certification. Maps expiring certifications to the courses/hours needed for renewal, with support for grace periods and prerequisite chains. Industry standard: NREMT recertification requires specific category-hours (e.g., 50 CE hours distributed across topics for EMT).

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `name` | VARCHAR(255) | no |  |  |  |
| `description` | TEXT | yes |  |  |  |
| `source_requirement_id` | VARCHAR(36) | yes | FK, IDX |  | → `training_requirements.id` ON DELETE CASCADE |
| `renewal_type` | VARCHAR(50) | no |  | `'hours'` |  |
| `required_hours` | FLOAT | yes |  |  |  |
| `required_courses` | JSON | yes |  |  |  |
| `category_hour_requirements` | JSON | yes |  |  |  |
| `requires_assessment` | BOOL | yes |  | `False` |  |
| `assessment_course_id` | VARCHAR(36) | yes | FK |  | → `training_courses.id` ON DELETE SET NULL |
| `renewal_window_days` | INTEGER | yes |  | `90` |  |
| `grace_period_days` | INTEGER | yes |  | `0` |  |
| `max_lapse_days` | INTEGER | yes |  |  |  |
| `prerequisite_pathway_ids` | JSON | yes |  |  |  |
| `new_expiration_months` | INTEGER | yes |  |  |  |
| `auto_create_record` | BOOL | yes |  | `True` |  |
| `active` | BOOL | yes | IDX | `True` |  |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |

**Indexes**

- `idx_recert_pathway_org` (`organization_id`, `active`)
- `idx_recert_pathway_source` (`source_requirement_id`)
- `ix_recertification_pathways_active` (`active`)

### `renewal_tasks`

**RenewalTask** · `app/models/training.py`

> Renewal Task model Auto-generated when a certification enters its renewal window. Guides the member through the renewal process.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `user_id` | VARCHAR(36) | no | FK, IDX |  | → `users.id` ON DELETE CASCADE |
| `pathway_id` | VARCHAR(36) | no | FK, IDX |  | → `recertification_pathways.id` ON DELETE CASCADE |
| `training_record_id` | VARCHAR(36) | yes | FK |  | → `training_records.id` ON DELETE SET NULL |
| `status` | ENUM(`pending`, `in_progress`, `completed`, `expired`, `lapsed`) | yes | IDX | `'pending'` |  |
| `certification_expiration_date` | DATE | no | IDX |  |  |
| `renewal_window_opens` | DATE | no |  |  |  |
| `grace_period_ends` | DATE | yes |  |  |  |
| `hours_completed` | FLOAT | yes |  | `0` |  |
| `courses_completed` | JSON | yes |  |  |  |
| `category_hours_completed` | JSON | yes |  |  |  |
| `assessment_passed` | BOOL | yes |  | `False` |  |
| `progress_percentage` | FLOAT | yes |  | `0.0` |  |
| `completed_at` | DATETIME | yes |  |  |  |
| `new_record_id` | VARCHAR(36) | yes | FK |  | → `training_records.id` ON DELETE SET NULL |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `idx_renewal_task_expiration` (`certification_expiration_date`)
- `idx_renewal_task_pathway` (`pathway_id`)
- `idx_renewal_task_user` (`user_id`, `status`)
- `ix_renewal_tasks_organization_id` (`organization_id`)
- `ix_renewal_tasks_status` (`status`)

### `requirement_progress`

**RequirementProgress** · `app/models/training.py`

> Requirement Progress model Tracks individual requirement progress within a program enrollment.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `enrollment_id` | VARCHAR(36) | no | FK, IDX |  | → `program_enrollments.id` ON DELETE CASCADE |
| `requirement_id` | VARCHAR(36) | no | FK, IDX |  | → `training_requirements.id` ON DELETE CASCADE |
| `status` | ENUM(`not_started`, `in_progress`, `completed`, `verified`, `waived`) | no | IDX | `not_started` |  |
| `progress_value` | FLOAT | yes |  | `0.0` |  |
| `progress_percentage` | FLOAT | yes |  | `0.0` |  |
| `progress_notes` | JSON | yes |  |  |  |
| `started_at` | DATETIME | yes |  |  |  |
| `completed_at` | DATETIME | yes |  |  |  |
| `verified_at` | DATETIME | yes |  |  |  |
| `verified_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `verification_notes` | TEXT | yes |  |  |  |
| `due_warning_sent_for` | DATE | yes |  |  |  |
| `due_warning_days_before` | INTEGER | yes |  |  |  |
| `overdue_notice_sent_for` | DATE | yes |  |  |  |
| `completion_notice_sent_at` | DATETIME | yes |  |  |  |
| `created_at` | DATETIME | no |  | `now()` |  |
| `updated_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `idx_progress_enrollment` (`enrollment_id`, `status`)
- `idx_progress_requirement` (`requirement_id`)
- `ix_requirement_progress_status` (`status`)

### `requirement_progress_credits`

**RequirementProgressCredit** · `app/models/training.py`

> Idempotency ledger for automated requirement-progress credit. One row per (progress, source record) accrual. The unique constraint on (progress_id, source_type, source_id) is the safeguard: an automated feed that tries to apply the same source a second time is rejected at the DB level, so replays and cross-feed reprocessing cannot double-credit. Each row also records the units it contributed, which is what lets an officer cleanly un-apply a single credit later (see revoke path) without recomputing the whole enrollment by hand.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `progress_id` | VARCHAR(36) | no | FK |  | → `requirement_progress.id` ON DELETE CASCADE |
| `source_type` | ENUM(`training_session`, `shift_report`, `external_import`, `officer_apply`, `shift_evaluation`) | no |  |  |  |
| `source_id` | VARCHAR(64) | no |  |  |  |
| `units` | FLOAT | no |  | `0.0` |  |
| `previous_status` | VARCHAR(50) | yes |  |  |  |
| `phase_before_id` | VARCHAR(36) | yes |  |  |  |
| `phase_after_id` | VARCHAR(36) | yes |  |  |  |
| `applied_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `created_at` | DATETIME | yes |  | `now()` |  |

**Constraints**

- UNIQUE `uq_progress_credit_source` (`progress_id`, `source_type`, `source_id`)

### `rolling_requirement_last_met`

**RollingRequirementLastMet** · `app/models/training.py`

> The last day the daily compliance-notice task found a member meeting a rolling requirement. A rolling requirement has no period to key a non-compliance notice on: its window ends on the grading day. Keying the notice on the requirement alone stopped the daily repeat (#4482) but told a member only once ever. The notice key carries this date instead (owner decision 2026-11-23), so every day of one lapse shares a key and a lapse after a recovery has a new one. Written by ``compliance_member_notices`` only; one row per member and requirement, moved forward on each run that finds the requirement met.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `user_id` | VARCHAR(36) | no | FK |  | → `users.id` ON DELETE CASCADE |
| `requirement_id` | VARCHAR(36) | no | FK |  | → `training_requirements.id` ON DELETE CASCADE |
| `last_met_on` | DATE | no |  |  |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `ix_rolling_requirement_last_met_organization_id` (`organization_id`)

**Constraints**

- UNIQUE `uq_rolling_last_met_user_req` (`user_id`, `requirement_id`)

### `self_report_configs`

**SelfReportConfig** · `app/models/training.py`

> Self-Report Configuration model Organization-level configuration for what fields are required when members self-report training, and whether officer approval is needed.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, UQ, UQ-IDX |  | → `organizations.id` ON DELETE CASCADE |
| `require_approval` | BOOL | no |  | `1` |  |
| `auto_approve_under_hours` | FLOAT | yes |  |  |  |
| `approval_deadline_days` | INTEGER | no |  | `14` |  |
| `notify_officer_on_submit` | BOOL | no |  | `1` |  |
| `notify_member_on_decision` | BOOL | no |  | `1` |  |
| `field_config` | JSON | no |  | generated |  |
| `allowed_training_types` | JSON | yes |  |  |  |
| `max_hours_per_submission` | FLOAT | yes |  |  |  |
| `member_instructions` | TEXT | yes |  |  |  |
| `attachment_retention_days` | INTEGER | yes |  |  |  |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |
| `updated_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |

**Indexes**

- UNIQUE `ix_self_report_configs_organization_id` (`organization_id`)

### `shift_assignments`

**ShiftAssignment** · `app/models/training.py`

> Assigns a specific member to a specific shift with a designated position.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `shift_id` | VARCHAR(36) | no | FK, IDX |  | → `shifts.id` ON DELETE CASCADE |
| `user_id` | VARCHAR(36) | no | FK, IDX |  | → `users.id` ON DELETE CASCADE |
| `position` | VARCHAR(100) | no |  | `firefighter` |  |
| `assignment_status` | ENUM(`assigned`, `confirmed`, `declined`, `pending`, `cancelled`, `no_show`) | no |  | `assigned` |  |
| `outreach_role` | VARCHAR(100) | yes |  |  |  |
| `is_training` | BOOL | no |  | `0` |  |
| `training_program_id` | VARCHAR(36) | yes | FK |  | → `training_programs.id` ON DELETE SET NULL |
| `training_evaluator_id` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `assigned_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `confirmed_at` | DATETIME | yes |  |  |  |
| `notes` | TEXT | yes |  |  |  |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `idx_shift_assign_org` (`organization_id`)
- `idx_shift_assign_shift_status` (`shift_id`, `assignment_status`)
- `idx_shift_assign_user` (`user_id`)

**Constraints**

- UNIQUE `uq_shift_assignment_shift_user` (`shift_id`, `user_id`)

### `shift_attendance`

**ShiftAttendance** · `app/models/training.py`

> Shift Attendance model (Framework) Tracks individual member attendance on shifts.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `shift_id` | VARCHAR(36) | no | FK, IDX |  | → `shifts.id` ON DELETE CASCADE |
| `user_id` | VARCHAR(36) | no | FK, IDX |  | → `users.id` ON DELETE CASCADE |
| `checked_in_at` | DATETIME | yes |  |  |  |
| `checked_out_at` | DATETIME | yes |  |  |  |
| `duration_minutes` | INTEGER | yes |  |  |  |
| `call_count` | INTEGER | yes |  |  |  |
| `created_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `idx_shift_att_shift` (`shift_id`)
- `idx_shift_att_user` (`user_id`)

**Constraints**

- UNIQUE `uq_shift_attendance_shift_user` (`shift_id`, `user_id`)

### `shift_calls`

**ShiftCall** · `app/models/training.py`

> Shift Call model (Framework) Records calls/incidents responded to during a shift.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `shift_id` | VARCHAR(36) | no | FK, IDX |  | → `shifts.id` ON DELETE CASCADE |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `incident_number` | VARCHAR(100) | yes |  |  |  |
| `incident_type` | VARCHAR(100) | yes | IDX |  |  |
| `dispatched_at` | DATETIME | yes |  |  |  |
| `on_scene_at` | DATETIME | yes |  |  |  |
| `cleared_at` | DATETIME | yes |  |  |  |
| `cancelled_en_route` | BOOL | yes |  | `False` |  |
| `medical_refusal` | BOOL | yes |  | `False` |  |
| `responding_members` | JSON | yes |  |  |  |
| `notes` | TEXT | yes |  |  |  |
| `created_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `idx_call_shift` (`shift_id`)
- `idx_call_type` (`incident_type`)
- `ix_shift_calls_organization_id` (`organization_id`)

### `shift_completion_reports`

**ShiftCompletionReport** · `app/models/training.py`

> Shift Completion Report model Allows shift officers to report on a trainee's experience during a shift. Feeds into pipeline requirement progress for shift-based and call-based requirements.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `shift_id` | VARCHAR(36) | yes | FK |  | → `shifts.id` ON DELETE SET NULL |
| `shift_date` | DATE | no |  |  |  |
| `trainee_id` | VARCHAR(36) | no | FK, IDX |  | → `users.id` ON DELETE CASCADE |
| `officer_id` | VARCHAR(36) | yes | FK, IDX |  | → `users.id` ON DELETE SET NULL |
| `hours_on_shift` | FLOAT | no |  |  |  |
| `calls_responded` | INTEGER | no |  | `0` |  |
| `call_types` | JSON | yes |  |  |  |
| `performance_rating` | INTEGER | yes |  |  |  |
| `areas_of_strength` | TEXT | yes |  |  |  |
| `areas_for_improvement` | TEXT | yes |  |  |  |
| `officer_narrative` | TEXT | yes |  |  |  |
| `skills_observed` | JSON | yes |  |  |  |
| `tasks_performed` | JSON | yes |  |  |  |
| `data_sources` | JSON | yes |  |  |  |
| `enrollment_id` | VARCHAR(36) | yes | FK, IDX |  | → `program_enrollments.id` ON DELETE SET NULL |
| `requirements_progressed` | JSON | yes |  |  |  |
| `review_status` | VARCHAR(20) | no |  | `approved` |  |
| `reviewed_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `reviewed_at` | DATETIME | yes |  |  |  |
| `reviewer_notes` | TEXT | yes |  |  |  |
| `review_history` | JSON | yes |  |  |  |
| `trainee_acknowledged` | BOOL | no |  | `0` |  |
| `trainee_acknowledged_at` | DATETIME | yes |  |  |  |
| `trainee_comments` | TEXT(16777215) | yes |  |  |  |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `idx_shift_report_enrollment` (`enrollment_id`)
- `idx_shift_report_officer` (`officer_id`)
- `idx_shift_report_org_date` (`organization_id`, `shift_date`)
- `idx_shift_report_review` (`organization_id`, `review_status`)
- `idx_shift_report_trainee` (`trainee_id`, `shift_date`)

**Constraints**

- UNIQUE `uq_shift_report_shift_trainee` (`shift_id`, `trainee_id`)

### `shift_equipment_check_items`

**ShiftEquipmentCheckItem** · `app/models/training.py`

> Individual item result within a completed equipment check. Snapshots the compartment and item name at the time of the check so historical records remain accurate even if the template changes.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `check_id` | VARCHAR(36) | no | FK, IDX |  | → `shift_equipment_checks.id` ON DELETE CASCADE |
| `template_item_id` | VARCHAR(36) | yes | IDX |  |  |
| `compartment_name` | TEXT | no |  |  |  |
| `item_name` | VARCHAR(200) | no |  |  |  |
| `check_type` | VARCHAR(30) | yes |  |  |  |
| `status` | VARCHAR(30) | no |  |  |  |
| `quantity_found` | INTEGER | yes |  |  |  |
| `required_quantity` | INTEGER | yes |  |  |  |
| `expected_quantity` | INTEGER | yes |  |  |  |
| `count_unit` | VARCHAR(50) | yes |  |  |  |
| `critical_minimum_quantity` | INTEGER | yes |  |  |  |
| `level_reading` | FLOAT | yes |  |  |  |
| `level_unit` | VARCHAR(50) | yes |  |  |  |
| `serial_number` | VARCHAR(100) | yes |  |  |  |
| `lot_number` | VARCHAR(100) | yes |  |  |  |
| `serial_found` | VARCHAR(100) | yes |  |  |  |
| `lot_found` | VARCHAR(100) | yes |  |  |  |
| `expiration_found` | DATE | yes |  |  |  |
| `updated_serial` | BOOL | no |  | `0` |  |
| `photo_urls` | JSON | yes |  |  |  |
| `is_expired` | BOOL | no |  | `False` |  |
| `expiration_date` | DATE | yes |  |  |  |
| `notes` | TEXT | yes |  |  |  |
| `created_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `idx_shift_equip_check_item_check` (`check_id`)
- `idx_shift_equip_check_item_tmpl` (`template_item_id`)

**Constraints**

- UNIQUE `uq_shift_equip_check_item_line` (`check_id`, `template_item_id`)

### `shift_equipment_check_seals`

**ShiftEquipmentCheckSeal** · `app/models/training.py`

> The tamper seal a crew read on one sealed container during a check. A seal that still carries the number from the last count is proof nobody opened the bag, which is why confirming it clears the contents count in a tap. The record is what makes that claim auditable afterwards: the number read, whether it was intact, and how many positions the crew therefore did not count by hand. Without those, a cleared bag is indistinguishable from one nobody looked at. The compartment name is snapshotted for the same reason item results are: the template may be renamed or restructured, and the record has to keep saying which bag was sealed.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `check_id` | VARCHAR(36) | no | FK, IDX |  | → `shift_equipment_checks.id` ON DELETE CASCADE |
| `template_compartment_id` | VARCHAR(36) | yes | IDX |  |  |
| `compartment_name` | TEXT | no |  |  |  |
| `seal_number` | VARCHAR(100) | yes |  |  |  |
| `intact` | BOOL | no |  | `1` |  |
| `cleared_item_count` | INTEGER | no |  | `0` |  |
| `notes` | TEXT | yes |  |  |  |
| `created_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `idx_shift_equip_check_seal_check` (`check_id`)
- `idx_shift_equip_check_seal_compartment` (`template_compartment_id`)

### `shift_equipment_checks`

**ShiftEquipmentCheck** · `app/models/training.py`

> A completed equipment checklist submission for a shift. Links to the template that was used, the shift, and the member who performed the check. Stores aggregate counts for quick display.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `shift_id` | VARCHAR(36) | yes | FK, IDX |  | → `shifts.id` ON DELETE SET NULL |
| `template_id` | VARCHAR(36) | yes | FK, IDX |  | → `equipment_check_templates.id` ON DELETE SET NULL |
| `apparatus_id` | VARCHAR(36) | yes |  |  |  |
| `checked_by` | VARCHAR(36) | yes | FK, IDX |  | → `users.id` ON DELETE SET NULL |
| `checked_at` | DATETIME | yes |  | `now()` |  |
| `check_timing` | VARCHAR(30) | no |  |  |  |
| `check_context` | VARCHAR(30) | no |  | `shift_based` |  |
| `overall_status` | VARCHAR(30) | no |  |  |  |
| `total_items` | INTEGER | no |  | `0` |  |
| `completed_items` | INTEGER | no |  | `0` |  |
| `failed_items` | INTEGER | no |  | `0` |  |
| `notes` | TEXT | yes |  |  |  |
| `signature_data` | TEXT | yes |  |  |  |
| `client_submission_id` | VARCHAR(100) | yes |  |  |  |
| `template_revision` | INTEGER | yes |  |  |  |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `idx_shift_equip_check_org_date` (`organization_id`, `checked_at`)
- `idx_shift_equip_check_shift_timing` (`shift_id`, `check_timing`)
- `idx_shift_equip_check_template` (`template_id`)
- `idx_shift_equip_check_user` (`checked_by`)

**Constraints**

- UNIQUE `uq_shift_equipment_check_client_submission` (`organization_id`, `client_submission_id`)
- UNIQUE `uq_shift_equipment_check_shift_template` (`shift_id`, `template_id`)

### `shift_pattern_occurrences`

**ShiftPatternOccurrence** · `app/models/training.py`

> One row per occurrence a pattern has generated: the durable key that stops generation recreating it. The older guard matches a shift from the pattern's template starting at the occurrence's date and time, so deleting a generated shift or moving its start left nothing for that guard to find and the next scheduled run put the original back with its full crew (KNOWN_LIMITATIONS, shifts-module review item 1). This row outlives both: deleting the shift only clears ``shift_id``. Removed with its pattern.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `pattern_id` | VARCHAR(36) | no | FK |  | → `shift_patterns.id` ON DELETE CASCADE |
| `occurrence_date` | DATE | no |  |  |  |
| `shift_type` | VARCHAR(16) | no |  |  |  |
| `shift_id` | VARCHAR(36) | yes | FK, IDX |  | → `shifts.id` ON DELETE SET NULL |
| `created_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `idx_shift_pattern_occ_org` (`organization_id`)
- `idx_shift_pattern_occ_shift` (`shift_id`)

**Constraints**

- UNIQUE `uq_shift_pattern_occurrence` (`pattern_id`, `occurrence_date`, `shift_type`)

### `shift_patterns`

**ShiftPattern** · `app/models/training.py`

> Recurring shift pattern for automatic schedule generation. Supports platoon rotations, weekly schedules, etc.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `name` | VARCHAR(200) | no |  |  |  |
| `description` | TEXT | yes |  |  |  |
| `pattern_type` | ENUM(`daily`, `weekly`, `platoon`, `custom`) | no |  | `'weekly'` |  |
| `template_id` | VARCHAR(36) | yes | FK |  | → `shift_templates.id` ON DELETE SET NULL |
| `rotation_days` | INTEGER | yes |  |  |  |
| `days_on` | INTEGER | yes |  |  |  |
| `days_off` | INTEGER | yes |  |  |  |
| `schedule_config` | JSON | yes |  |  |  |
| `start_date` | DATE | no |  |  |  |
| `end_date` | DATE | yes |  |  |  |
| `assigned_members` | JSON | yes |  |  |  |
| `is_active` | BOOL | no |  | `1` |  |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |

**Indexes**

- `idx_shift_pattern_org` (`organization_id`)

### `shift_pre_work_sessions`

**ShiftPreWorkSession** · `app/models/training.py`

> Time a member spent preparing for a shift before its check-in opened. Kept apart from ``ShiftAttendance`` on purpose. Attendance is read as one row per member per shift in many places (check-in, check-out, close-out, shift counts for compliance), so a second row for the prep hour would either raise ``MultipleResultsFound`` or count the member's shift twice. A session here adds approved *hours* to the shift and never a shift.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `shift_id` | VARCHAR(36) | no | FK, IDX |  | → `shifts.id` ON DELETE CASCADE |
| `user_id` | VARCHAR(36) | no | FK, IDX |  | → `users.id` ON DELETE CASCADE |
| `apparatus_id` | VARCHAR(36) | yes |  |  |  |
| `started_at` | DATETIME | no |  |  |  |
| `ended_at` | DATETIME | yes |  |  |  |
| `duration_minutes` | INTEGER | yes |  |  |  |
| `note` | TEXT | yes |  |  |  |
| `status` | ENUM(`active`, `pending`, `approved`, `rejected`) | no |  | `active` |  |
| `approved_minutes` | INTEGER | yes |  |  |  |
| `reviewed_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `reviewed_at` | DATETIME | yes |  |  |  |
| `review_note` | TEXT | yes |  |  |  |
| `created_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `idx_pre_work_org_status` (`organization_id`, `status`)
- `idx_pre_work_shift` (`shift_id`)
- `idx_pre_work_user_status` (`user_id`, `status`)

### `shift_swap_requests`

**ShiftSwapRequest** · `app/models/training.py`

> Request to swap shifts between two members.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `requesting_user_id` | VARCHAR(36) | no | FK, IDX |  | → `users.id` ON DELETE CASCADE |
| `offering_shift_id` | VARCHAR(36) | no | FK |  | → `shifts.id` ON DELETE CASCADE |
| `requesting_shift_id` | VARCHAR(36) | yes | FK |  | → `shifts.id` ON DELETE SET NULL |
| `target_user_id` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `target_accepted_at` | DATETIME | yes |  |  |  |
| `status` | ENUM(`pending`, `approved`, `denied`, `cancelled`) | no | IDX | `pending` |  |
| `reason` | TEXT | yes |  |  |  |
| `reviewed_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `reviewed_at` | DATETIME | yes |  |  |  |
| `reviewer_notes` | TEXT | yes |  |  |  |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `idx_swap_req_org` (`organization_id`)
- `idx_swap_req_status` (`status`)
- `idx_swap_req_user` (`requesting_user_id`)

### `shift_template_equipment_checks`

**ShiftTemplateEquipmentCheck** · `app/models/training.py`

> One equipment checklist a shift template puts on the shifts it creates. Deliberately thin: the two sides, the org, and an order. Timing (start/end of shift) and position eligibility stay on ``EquipmentCheckTemplate``, which is where they are edited and where every other reader already looks — duplicating either here is how the two come to disagree with no way to tell which is right. Presence is meaningful. A template with **no** links falls back to apparatus-based resolution, which is how every shift worked before this table existed. A template **with** links carries exactly those, so an officer can also deliberately give a shift a checklist its apparatus would not have suggested. Both foreign keys CASCADE rather than SET NULL, so pitfall #2 does not apply: a link row with either side missing describes nothing.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `shift_template_id` | VARCHAR(36) | no | FK |  | → `shift_templates.id` ON DELETE CASCADE |
| `equipment_check_template_id` | VARCHAR(36) | no | FK |  | → `equipment_check_templates.id` ON DELETE CASCADE |
| `sort_order` | INTEGER | no |  | `0` |  |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `idx_stec_org_template` (`organization_id`, `shift_template_id`)

**Constraints**

- UNIQUE `uq_stec_template_pair` (`shift_template_id`, `equipment_check_template_id`)

### `shift_templates`

**ShiftTemplate** · `app/models/training.py`

> Reusable shift template for quick shift creation. E.g., "Day Shift", "Night Shift", "Weekend Duty"

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `name` | VARCHAR(200) | no |  |  |  |
| `description` | TEXT | yes |  |  |  |
| `start_time_of_day` | VARCHAR(5) | no |  |  |  |
| `end_time_of_day` | VARCHAR(5) | no |  |  |  |
| `duration_hours` | FLOAT | no |  |  |  |
| `color` | VARCHAR(7) | yes |  |  |  |
| `positions` | JSON | yes |  |  |  |
| `min_staffing` | INTEGER | no |  | `1` |  |
| `category` | VARCHAR(20) | yes |  | `'standard'` |  |
| `apparatus_type` | VARCHAR(50) | yes |  |  |  |
| `apparatus_id` | VARCHAR(36) | yes |  |  |  |
| `is_default` | BOOL | no |  | `0` |  |
| `is_active` | BOOL | no |  | `1` |  |
| `open_to_all_members` | BOOL | no |  | `0` |  |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |

**Indexes**

- `idx_shift_template_org` (`organization_id`)

### `shift_time_off`

**ShiftTimeOff** · `app/models/training.py`

> Member request for time off / unavailability.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `user_id` | VARCHAR(36) | no | FK, IDX |  | → `users.id` ON DELETE CASCADE |
| `start_date` | DATE | no | IDX |  |  |
| `end_date` | DATE | no |  |  |  |
| `reason` | TEXT | yes |  |  |  |
| `status` | ENUM(`pending`, `approved`, `denied`, `cancelled`) | no |  | `pending` |  |
| `approved_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `approved_at` | DATETIME | yes |  |  |  |
| `reviewer_notes` | TEXT | yes |  |  |  |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `idx_timeoff_dates` (`start_date`, `end_date`)
- `idx_timeoff_org` (`organization_id`)
- `idx_timeoff_user` (`user_id`)

### `shift_waitlist_entries`

**ShiftWaitlistEntry** · `app/models/training.py`

> A member waiting for a role on a full volunteer signup sheet. Owner decision, 2026-12-12. Only a signup sheet (``Shift.is_outreach``) has a waiting list, and a member waits for one role on it. When a seat in that role frees, the member who has waited longest is seated and the row is deleted: a row means "still waiting", nothing else. The order is ``created_at`` then ``id``.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `shift_id` | VARCHAR(36) | no | FK |  | → `shifts.id` ON DELETE CASCADE |
| `user_id` | VARCHAR(36) | no | FK, IDX |  | → `users.id` ON DELETE CASCADE |
| `outreach_role` | VARCHAR(100) | no |  |  |  |
| `created_at` | DATETIME(6) | no |  | `CURRENT_TIMESTAMP(6)` |  |

**Indexes**

- `idx_shift_waitlist_org` (`organization_id`)
- `idx_shift_waitlist_user` (`user_id`)

**Constraints**

- UNIQUE `uq_shift_waitlist_shift_user` (`shift_id`, `user_id`)

### `shifts`

**Shift** · `app/models/training.py`

> Shift model (Framework) Records shift information for tracking member participation and activities.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `shift_date` | DATE | no | IDX |  |  |
| `start_time` | DATETIME | no |  |  |  |
| `end_time` | DATETIME | yes |  |  |  |
| `apparatus_id` | VARCHAR(36) | yes |  |  |  |
| `station_id` | VARCHAR(36) | yes |  |  |  |
| `template_id` | VARCHAR(36) | yes | FK |  | → `shift_templates.id` ON DELETE SET NULL |
| `platoon` | VARCHAR(20) | yes |  |  |  |
| `shift_officer_id` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `color` | VARCHAR(7) | yes |  |  |  |
| `positions` | JSON | yes |  |  |  |
| `min_staffing` | INTEGER | yes |  |  |  |
| `training_positions` | JSON | yes |  |  |  |
| `notes` | TEXT | yes |  |  |  |
| `activities` | JSON | yes |  |  |  |
| `pass_down_notes` | TEXT | yes |  |  |  |
| `evaluation_requirements` | JSON | yes |  |  |  |
| `open_to_all_members` | BOOL | no |  | `0` |  |
| `is_outreach` | BOOL | no |  | `0` |  |
| `duty_type` | VARCHAR(20) | no |  | `in_station` |  |
| `call_count` | INTEGER | yes |  |  |  |
| `total_hours` | FLOAT | yes |  |  |  |
| `closeout_step` | INTEGER | yes |  |  |  |
| `checks_recorded_for` | VARCHAR(36) | yes |  |  |  |
| `late_signup_until` | DATETIME | yes |  |  |  |
| `is_finalized` | BOOL | no |  | `0` |  |
| `finalized_at` | DATETIME | yes |  |  |  |
| `finalized_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `status` | ENUM(`scheduled`, `cancelled`) | no |  | `scheduled` |  |
| `cancelled_at` | DATETIME | yes |  |  |  |
| `cancelled_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `cancellation_reason` | TEXT | yes |  |  |  |
| `created_at` | DATETIME | no |  | `now()` |  |
| `updated_at` | DATETIME | no |  | `now()` |  |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |

**Indexes**

- `idx_shift_date` (`organization_id`, `shift_date`)
- `ix_shifts_shift_date` (`shift_date`)

### `skill_checkoffs`

**SkillCheckoff** · `app/models/training.py`

> Skill Checkoff model Records individual skill evaluations.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `user_id` | VARCHAR(36) | no | FK, IDX |  | → `users.id` ON DELETE CASCADE |
| `skill_evaluation_id` | VARCHAR(36) | no | FK, IDX |  | → `skill_evaluations.id` ON DELETE CASCADE |
| `evaluator_id` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `status` | VARCHAR(20) | no |  |  |  |
| `session_id` | VARCHAR(36) | yes | FK, IDX |  | → `training_sessions.id` ON DELETE SET NULL |
| `apparatus_id` | VARCHAR(36) | yes | FK, IDX |  | → `apparatus.id` ON DELETE SET NULL |
| `conditions` | JSON | yes |  |  |  |
| `evaluation_results` | JSON | yes |  |  |  |
| `score` | FLOAT | yes |  |  |  |
| `notes` | TEXT | yes |  |  |  |
| `evaluated_at` | DATETIME | yes |  | `now()` |  |
| `created_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `idx_checkoff_skill` (`skill_evaluation_id`)
- `idx_checkoff_user` (`user_id`)
- `ix_skill_checkoffs_apparatus_id` (`apparatus_id`)
- `ix_skill_checkoffs_organization_id` (`organization_id`)
- `ix_skill_checkoffs_session_id` (`session_id`)

### `skill_evaluations`

**SkillEvaluation** · `app/models/training.py`

> Skill Evaluation model Defines skills that require evaluation/checkoff.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `name` | VARCHAR(255) | no |  |  |  |
| `description` | TEXT | yes |  |  |  |
| `category` | VARCHAR(100) | yes |  |  |  |
| `evaluation_criteria` | JSON | yes |  |  |  |
| `passing_requirements` | TEXT | yes |  |  |  |
| `required_for_programs` | JSON | yes |  |  |  |
| `allowed_evaluators` | JSON | yes |  |  |  |
| `active` | BOOL | yes | IDX | `True` |  |
| `created_at` | DATETIME | no |  | `now()` |  |
| `updated_at` | DATETIME | no |  | `now()` |  |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |

**Indexes**

- `idx_skill_org_category` (`organization_id`, `category`)
- `ix_skill_evaluations_active` (`active`)

### `standing_shift_claims`

**StandingShiftClaim** · `app/models/training.py`

> A member's recurring claim on a shift — "every Tuesday night". This is a *member's* commitment, not a department schedule: shift patterns (``ShiftPattern``) generate the shifts, and a standing claim seats one member on the ones that match it. Giving up a single date leaves the claim intact, which is the whole point of storing it rather than just writing the assignments once. The claim is read in two places, and both must exist for it to mean anything: creating one seats the member on the matching shifts that already exist, and creating a *shift* seats the members whose active claims match it.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `user_id` | VARCHAR(36) | no | FK, IDX |  | → `users.id` ON DELETE CASCADE |
| `pattern` | ENUM(`weekly`, `biweekly`, `monthly`) | no |  | `weekly` |  |
| `weekday` | INTEGER | no |  |  |  |
| `period` | ENUM(`day`, `night`) | no |  | `day` |  |
| `position` | VARCHAR(100) | no |  | `firefighter` |  |
| `apparatus_id` | VARCHAR(36) | yes |  |  |  |
| `start_date` | DATE | no |  |  |  |
| `end_date` | DATE | no |  |  |  |
| `is_active` | BOOL | no |  | `1` |  |
| `ended_at` | DATETIME | yes |  |  |  |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `idx_standing_claim_lookup` (`organization_id`, `is_active`, `weekday`)
- `idx_standing_claim_org` (`organization_id`)
- `idx_standing_claim_user` (`user_id`)

### `training_approvals`

**TrainingApproval** · `app/models/training.py`

> Training Approval model Tracks pending training time approvals for training officers. Created when a training session is finalized.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `training_session_id` | VARCHAR(36) | no | FK, IDX |  | → `training_sessions.id` ON DELETE CASCADE |
| `event_id` | VARCHAR(36) | no | FK, IDX |  | → `events.id` ON DELETE CASCADE |
| `approval_token` | VARCHAR(64) | no | UQ, UQ-IDX |  |  |
| `token_expires_at` | DATETIME | no |  |  |  |
| `status` | ENUM(`pending`, `approved`, `modified`, `rejected`) | yes | IDX | `'pending'` |  |
| `approved_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `approved_at` | DATETIME | yes |  |  |  |
| `approval_notes` | TEXT | yes |  |  |  |
| `approval_deadline` | DATETIME | no | IDX |  |  |
| `reminder_sent_at` | DATETIME | yes |  |  |  |
| `attendee_data` | JSON | no |  |  |  |
| `created_at` | DATETIME | no |  | `now()` |  |
| `updated_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `idx_approval_deadline` (`approval_deadline`)
- `idx_approval_session` (`training_session_id`)
- `idx_approval_status` (`status`)
- UNIQUE `ix_training_approvals_approval_token` (`approval_token`)
- `ix_training_approvals_event_id` (`event_id`)
- `ix_training_approvals_organization_id` (`organization_id`)

### `training_categories`

**TrainingCategory** · `app/models/training.py`

> Training Category model Defines categories that training sessions can be applied towards. Examples: Fire Training, EMS Training, Driver Training, Officer Development, etc. Training hours can count towards multiple categories.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `name` | VARCHAR(255) | no |  |  |  |
| `code` | VARCHAR(50) | yes |  |  |  |
| `registry_code` | VARCHAR(100) | yes |  |  |  |
| `description` | TEXT | yes |  |  |  |
| `color` | VARCHAR(7) | yes |  |  |  |
| `parent_category_id` | VARCHAR(36) | yes | FK, IDX |  | → `training_categories.id` ON DELETE SET NULL |
| `sort_order` | INTEGER | yes |  | `0` |  |
| `icon` | VARCHAR(50) | yes |  |  |  |
| `active` | BOOL | yes | IDX | `True` |  |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |

**Indexes**

- `idx_category_org_code` (`organization_id`, `code`)
- `idx_category_parent` (`parent_category_id`)
- `idx_category_registry_code` (`organization_id`, `registry_code`)
- `ix_training_categories_active` (`active`)

### `training_courses`

**TrainingCourse** · `app/models/training.py`

> Training Course model Represents a specific training course or class that can be assigned to members.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `name` | VARCHAR(255) | no |  |  |  |
| `code` | VARCHAR(50) | yes |  |  |  |
| `description` | TEXT | yes |  |  |  |
| `training_type` | ENUM(`certification`, `continuing_education`, `skills_practice`, `orientation`, `refresher`, `specialty`, `policy_acknowledgment`) | no |  |  |  |
| `duration_hours` | FLOAT | yes |  |  |  |
| `credit_hours` | FLOAT | yes |  |  |  |
| `prerequisites` | JSON | yes |  |  |  |
| `expiration_months` | INTEGER | yes |  |  |  |
| `grants_qualification` | VARCHAR(50) | yes | IDX |  |  |
| `instructor` | VARCHAR(255) | yes |  |  |  |
| `max_participants` | INTEGER | yes |  |  |  |
| `materials_required` | JSON | yes |  |  |  |
| `category_ids` | JSON | yes |  |  |  |
| `program_id` | VARCHAR(36) | yes | FK |  | → `training_programs.id` ON DELETE SET NULL |
| `active` | BOOL | yes | IDX | `True` |  |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |

**Indexes**

- `idx_course_org_code` (`organization_id`, `code`)
- `ix_training_courses_active` (`active`)
- `ix_training_courses_grants_qualification` (`grants_qualification`)

### `training_credit_duplicate_flags`

**TrainingCreditDuplicateFlag** · `app/models/training.py`

> A finalize's credit that may repeat a record the member already had. Owner decision 2026-11-23: when a Training event's finalize credits a member who already holds an approved self-report or a hand-entered completed record for the same day and the same course (or a close name), neither record is merged into the other. The pair is flagged here for an officer, who keeps both or voids one. The unique pair is what keeps a re-finalize from flagging again (pitfall #36): the event's record keeps its id across finalizes (it is keyed by ``source_event_id``), so a second detection of the same pair finds this row. A pair is open while ``resolution`` is NULL and both records stand; voiding either record closes it without touching this row.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `user_id` | VARCHAR(36) | no | FK |  | → `users.id` ON DELETE CASCADE |
| `event_record_id` | VARCHAR(36) | no | FK |  | → `training_records.id` ON DELETE CASCADE |
| `other_record_id` | VARCHAR(36) | no | FK, IDX |  | → `training_records.id` ON DELETE CASCADE |
| `match_reason` | VARCHAR(20) | no |  |  |  |
| `created_at` | DATETIME | no |  | `now()` |  |
| `resolution` | VARCHAR(20) | yes |  |  |  |
| `resolved_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `resolved_at` | DATETIME | yes |  |  |  |

**Indexes**

- `idx_training_credit_dup_org_open` (`organization_id`, `resolution`)
- `idx_training_credit_dup_other` (`other_record_id`)

**Constraints**

- UNIQUE `uq_training_credit_dup_pair` (`event_record_id`, `other_record_id`)

### `training_effectiveness_evaluations`

**TrainingEffectivenessEvaluation** · `app/models/training.py`

> Training Effectiveness Evaluation model Implements the Kirkpatrick Model for measuring training effectiveness. Level 1 (Reaction): Post-training survey Level 2 (Learning): Pre/post assessment scores Level 3 (Behavior): On-the-job observation Level 4 (Results): Incident performance correlation

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `user_id` | VARCHAR(36) | no | FK, IDX |  | → `users.id` ON DELETE CASCADE |
| `training_record_id` | VARCHAR(36) | yes | FK, IDX |  | → `training_records.id` ON DELETE CASCADE |
| `training_session_id` | VARCHAR(36) | yes | FK |  | → `training_sessions.id` ON DELETE SET NULL |
| `course_id` | VARCHAR(36) | yes | FK |  | → `training_courses.id` ON DELETE SET NULL |
| `evaluation_level` | ENUM(`reaction`, `learning`, `behavior`, `results`) | no | IDX |  |  |
| `survey_responses` | JSON | yes |  |  |  |
| `overall_rating` | FLOAT | yes |  |  |  |
| `pre_assessment_score` | FLOAT | yes |  |  |  |
| `post_assessment_score` | FLOAT | yes |  |  |  |
| `knowledge_gain_percentage` | FLOAT | yes |  |  |  |
| `behavior_observations` | JSON | yes |  |  |  |
| `behavior_rating` | FLOAT | yes |  |  |  |
| `results_metrics` | JSON | yes |  |  |  |
| `results_notes` | TEXT | yes |  |  |  |
| `evaluated_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `evaluated_at` | DATETIME | yes |  | `now()` |  |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `idx_effectiveness_level` (`evaluation_level`)
- `idx_effectiveness_org` (`organization_id`)
- `idx_effectiveness_record` (`training_record_id`)
- `idx_effectiveness_user` (`user_id`)

### `training_module_configs`

**TrainingModuleConfig** · `app/models/training.py`

> Training Module Configuration model Organization-level configuration controlling what training data members can see about themselves. Each field group can be toggled on/off. Training officers and chiefs always see everything regardless of settings.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, UQ, UQ-IDX |  | → `organizations.id` ON DELETE CASCADE |
| `show_training_history` | BOOL | no |  | `1` |  |
| `show_training_hours` | BOOL | no |  | `1` |  |
| `show_certification_status` | BOOL | no |  | `1` |  |
| `show_pipeline_progress` | BOOL | no |  | `1` |  |
| `show_requirement_details` | BOOL | no |  | `1` |  |
| `show_shift_reports` | BOOL | no |  | `1` |  |
| `show_shift_stats` | BOOL | no |  | `1` |  |
| `show_officer_narrative` | BOOL | no |  | `0` |  |
| `show_performance_rating` | BOOL | no |  | `1` |  |
| `show_areas_of_strength` | BOOL | no |  | `1` |  |
| `show_areas_for_improvement` | BOOL | no |  | `1` |  |
| `show_skills_observed` | BOOL | no |  | `1` |  |
| `skills_result_disclosure` | VARCHAR(20) | yes |  | `full` |  |
| `skills_result_release` | VARCHAR(20) | yes |  | `on_completion` |  |
| `practical_skills_method` | VARCHAR(30) | yes |  |  |  |
| `general_shift_evaluation_template_id` | VARCHAR(36) | yes | FK |  | → `shift_evaluation_templates.id` ON DELETE SET NULL |
| `general_shift_evaluation_mode` | VARCHAR(20) | yes |  |  |  |
| `one_shift_evaluation_for_multiple_programs` | BOOL | no |  | `0` |  |
| `shift_evaluation_link_days` | INTEGER | no |  | `7` |  |
| `show_submission_history` | BOOL | no |  | `1` |  |
| `allow_member_report_export` | BOOL | no |  | `0` |  |
| `report_review_required` | BOOL | no |  | `0` |  |
| `report_review_role` | VARCHAR(50) | no |  | `training_officer` |  |
| `rating_label` | VARCHAR(100) | no |  | `Performance Rating` |  |
| `rating_scale_type` | VARCHAR(20) | no |  | `stars` |  |
| `rating_scale_labels` | JSON | yes |  |  |  |
| `apparatus_type_skills` | JSON | yes |  |  |  |
| `apparatus_type_tasks` | JSON | yes |  |  |  |
| `form_show_performance_rating` | BOOL | no |  | `1` |  |
| `form_show_areas_of_strength` | BOOL | no |  | `1` |  |
| `form_show_areas_for_improvement` | BOOL | no |  | `1` |  |
| `form_show_officer_narrative` | BOOL | no |  | `1` |  |
| `form_show_skills_observed` | BOOL | no |  | `1` |  |
| `form_show_tasks_performed` | BOOL | no |  | `1` |  |
| `form_show_call_types` | BOOL | no |  | `1` |  |
| `shift_reports_enabled` | BOOL | yes |  | `1` |  |
| `shift_reports_include_training` | BOOL | yes |  | `1` |  |
| `shift_review_call_types` | JSON | yes |  |  |  |
| `shift_review_default_skills` | JSON | yes |  |  |  |
| `shift_review_default_tasks` | JSON | yes |  |  |  |
| `manual_entry_enabled` | BOOL | yes |  | `0` |  |
| `manual_entry_require_apparatus` | BOOL | yes |  | `1` |  |
| `manual_entry_apparatus_ids` | JSON | yes |  |  |  |
| `manual_entry_default_start_time` | VARCHAR(5) | yes |  |  |  |
| `manual_entry_default_duration_hours` | FLOAT | yes |  |  |  |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |
| `updated_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |

**Indexes**

- UNIQUE `ix_training_module_configs_organization_id` (`organization_id`)

### `training_programs`

**TrainingProgram** · `app/models/training.py`

> Training Program model Defines custom training programs (probationary, driver candidate, officer development, etc.) with phases, requirements, and milestones.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `name` | VARCHAR(255) | no |  |  |  |
| `description` | TEXT | yes |  |  |  |
| `code` | VARCHAR(50) | yes |  |  |  |
| `version` | INTEGER | yes |  | `1` |  |
| `target_position` | VARCHAR(100) | yes | IDX |  |  |
| `target_roles` | JSON | yes |  |  |  |
| `structure_type` | ENUM(`sequential`, `phases`, `flexible`) | no |  | `flexible` |  |
| `prerequisite_program_ids` | JSON | yes |  |  |  |
| `allows_concurrent_enrollment` | BOOL | yes |  | `True` |  |
| `time_limit_days` | INTEGER | yes |  |  |  |
| `warning_days_before` | INTEGER | yes |  | `30` |  |
| `reminder_conditions` | JSON | yes |  |  |  |
| `shift_evaluation_template_id` | VARCHAR(36) | yes | FK |  | → `shift_evaluation_templates.id` ON DELETE SET NULL |
| `recert_enabled` | BOOL | no |  | `0` |  |
| `recert_interval_months` | INTEGER | yes |  |  |  |
| `recert_anchor_month` | INTEGER | yes |  |  |  |
| `recert_anchor_day` | INTEGER | yes |  |  |  |
| `active` | BOOL | yes | IDX | `1` |  |
| `is_template` | BOOL | yes |  | `0` |  |
| `created_at` | DATETIME | no |  | `now()` |  |
| `updated_at` | DATETIME | no |  | `now()` |  |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |

**Indexes**

- `idx_program_org_active` (`organization_id`, `active`)
- `idx_program_position` (`target_position`)
- `ix_training_programs_active` (`active`)

### `training_records`

**TrainingRecord** · `app/models/training.py`

> Training Record model Tracks individual training completions for members.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `user_id` | VARCHAR(36) | no | FK, IDX |  | → `users.id` ON DELETE CASCADE |
| `course_id` | VARCHAR(36) | yes | FK, IDX |  | → `training_courses.id` ON DELETE SET NULL |
| `granted_qualification` | VARCHAR(50) | yes |  |  |  |
| `granted_by_course_id` | VARCHAR(36) | yes |  |  |  |
| `granted_expiration_months` | INTEGER | yes |  |  |  |
| `category_id` | VARCHAR(36) | yes | FK, IDX |  | → `training_categories.id` ON DELETE SET NULL |
| `course_name` | VARCHAR(255) | no |  |  |  |
| `course_code` | VARCHAR(50) | yes |  |  |  |
| `training_type` | ENUM(`certification`, `continuing_education`, `skills_practice`, `orientation`, `refresher`, `specialty`, `policy_acknowledgment`) | no |  |  |  |
| `scheduled_date` | DATE | yes |  |  |  |
| `completion_date` | DATE | yes | IDX |  |  |
| `expiration_date` | DATE | yes | IDX |  |  |
| `start_time` | TIME | yes |  |  |  |
| `hours_completed` | FLOAT | no |  |  |  |
| `credit_hours` | FLOAT | yes |  |  |  |
| `certification_number` | VARCHAR(100) | yes |  |  |  |
| `issuing_agency` | VARCHAR(255) | yes |  |  |  |
| `match_key` | VARCHAR(255) | yes |  |  |  |
| `certification_key` | VARCHAR(255) | yes |  |  |  |
| `status` | ENUM(`scheduled`, `in_progress`, `completed`, `cancelled`, `failed`) | yes | IDX | `'scheduled'` |  |
| `score` | FLOAT | yes |  |  |  |
| `passing_score` | FLOAT | yes |  |  |  |
| `passed` | BOOL | yes |  |  |  |
| `instructor` | VARCHAR(255) | yes |  |  |  |
| `location_id` | VARCHAR(36) | yes | FK, IDX |  | → `locations.id` ON DELETE RESTRICT |
| `location` | VARCHAR(255) | yes |  |  |  |
| `apparatus_id` | VARCHAR(36) | yes | FK, IDX |  | → `apparatus.id` ON DELETE SET NULL |
| `rank_at_completion` | VARCHAR(100) | yes |  |  |  |
| `station_at_completion` | VARCHAR(100) | yes |  |  |  |
| `external_provider_id` | VARCHAR(36) | yes | FK, IDX |  | → `external_training_providers.id` ON DELETE SET NULL |
| `external_record_id` | VARCHAR(255) | yes |  |  |  |
| `source_event_id` | VARCHAR(36) | yes | FK, UQ-IDX |  | → `events.id` ON DELETE SET NULL |
| `notes` | TEXT | yes |  |  |  |
| `attachments` | JSON | yes |  |  |  |
| `voided_at` | DATETIME | yes |  |  |  |
| `voided_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `void_reason` | TEXT | yes |  |  |  |
| `alert_90_sent_at` | DATETIME | yes |  |  |  |
| `alert_60_sent_at` | DATETIME | yes |  |  |  |
| `alert_30_sent_at` | DATETIME | yes |  |  |  |
| `alert_7_sent_at` | DATETIME | yes |  |  |  |
| `expiry_alert_in_app_tier` | INTEGER | yes |  |  |  |
| `expiry_alert_email_attempts` | INTEGER | no |  | `0` |  |
| `escalation_sent_at` | DATETIME | yes |  |  |  |
| `escalation_in_app_sent_at` | DATETIME | yes |  |  |  |
| `escalation_email_attempts` | INTEGER | no |  | `0` |  |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |

**Indexes**

- `idx_record_category` (`category_id`)
- `idx_record_completion` (`completion_date`)
- `idx_record_expiration` (`expiration_date`)
- `idx_record_external` (`external_provider_id`, `external_record_id`)
- `idx_record_location` (`location_id`)
- `idx_record_user_certification_key` (`user_id`, `certification_key`)
- `idx_record_user_match_key` (`user_id`, `match_key`)
- `idx_record_user_status` (`user_id`, `status`)
- `ix_training_records_apparatus_id` (`apparatus_id`)
- `ix_training_records_course_id` (`course_id`)
- `ix_training_records_organization_id` (`organization_id`)
- `ix_training_records_status` (`status`)
- UNIQUE `uq_training_record_event_user` (`source_event_id`, `user_id`)

### `training_requirement_overrides`

**TrainingRequirementOverride** · `app/models/training.py`

> A Chief's ruling that a member meets a requirement over a period. Distinct from a TrainingWaiver, which excuses days and leaves the member to meet the rest: an override counts the member as meeting the requirement whenever it is graded as of a date from ``start_date`` to ``end_date``, however short they are. Rare by design: only a requirement with ``allows_chief_override`` accepts one, and only a member holding a Chief position may record or revoke it. Revoked, not deleted, so the record of who granted it survives.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `requirement_id` | VARCHAR(36) | no | FK |  | → `training_requirements.id` ON DELETE CASCADE |
| `user_id` | VARCHAR(36) | no | FK |  | → `users.id` ON DELETE CASCADE |
| `start_date` | DATE | no |  |  |  |
| `end_date` | DATE | no |  |  |  |
| `reason` | TEXT | no |  |  |  |
| `granted_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `granted_at` | DATETIME | no |  | `now()` |  |
| `revoked_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `revoked_at` | DATETIME | yes |  |  |  |

**Indexes**

- `idx_requirement_override_org_req_user` (`organization_id`, `requirement_id`, `user_id`)

### `training_requirements`

**TrainingRequirement** · `app/models/training.py`

> Training Requirement model Defines training requirements for the organization or specific roles. Can be sourced from department, state, or national registries.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `name` | VARCHAR(255) | no |  |  |  |
| `description` | TEXT | yes |  |  |  |
| `requirement_type` | ENUM(`hours`, `courses`, `certification`, `shifts`, `calls`, `skills_evaluation`, `checklist`, `knowledge_test`, `evaluated_shifts`, `transports`, `refusals`, `session_attendance`, `evaluated_calls`) | no | IDX |  |  |
| `training_type` | ENUM(`certification`, `continuing_education`, `skills_practice`, `orientation`, `refresher`, `specialty`, `policy_acknowledgment`) | yes |  |  |  |
| `source` | ENUM(`department`, `state`, `national`) | no |  | `department` |  |
| `registry_name` | VARCHAR(100) | yes |  |  |  |
| `registry_code` | VARCHAR(50) | yes |  |  |  |
| `name_match_until` | DATE | yes |  |  |  |
| `is_editable` | BOOL | yes |  | `True` |  |
| `allows_external_credit` | BOOL | no |  | `0` |  |
| `shift_credited` | BOOL | no |  | `0` |  |
| `credited_seat` | VARCHAR(100) | yes |  |  |  |
| `required_hours` | FLOAT | yes |  |  |  |
| `required_courses` | JSON | yes |  |  |  |
| `required_shifts` | INTEGER | yes |  |  |  |
| `required_calls` | INTEGER | yes |  |  |  |
| `required_transports` | INTEGER | yes |  |  |  |
| `required_refusals` | INTEGER | yes |  |  |  |
| `evaluation_excludes_lowest_rating` | BOOL | no |  | `0` |  |
| `required_call_types` | JSON | yes |  |  |  |
| `required_skills` | JSON | yes |  |  |  |
| `checklist_items` | JSON | yes |  |  |  |
| `passing_score` | FLOAT | yes |  |  |  |
| `max_attempts` | INTEGER | yes |  |  |  |
| `required_attendance_pct` | FLOAT | yes |  |  |  |
| `allows_chief_override` | BOOL | no |  | `0` |  |
| `frequency` | ENUM(`annual`, `biannual`, `quarterly`, `monthly`, `one_time`) | no |  |  |  |
| `year` | INTEGER | yes |  |  |  |
| `due_date_type` | ENUM(`calendar_period`, `rolling`, `certification_period`, `fixed_date`) | yes |  | `'calendar_period'` |  |
| `rolling_period_months` | INTEGER | yes |  |  |  |
| `period_start_month` | INTEGER | yes |  | `1` |  |
| `period_start_day` | INTEGER | yes |  | `1` |  |
| `period_end_month` | INTEGER | yes |  |  |  |
| `period_end_day` | INTEGER | yes |  |  |  |
| `include_current_month` | BOOL | yes |  |  |  |
| `recency_days` | INTEGER | yes |  |  |  |
| `escalate_after_days` | INTEGER | yes |  |  |  |
| `category_ids` | JSON | yes |  |  |  |
| `applies_to_all` | BOOL | yes |  | `True` |  |
| `required_roles` | JSON | yes |  |  |  |
| `required_positions` | JSON | yes |  |  |  |
| `required_membership_types` | JSON | yes |  |  |  |
| `new_member_cutoff_date` | DATE | yes |  |  |  |
| `existing_member_deadline` | DATE | yes |  |  |  |
| `applies_to_joined_before` | DATE | yes |  |  |  |
| `start_date` | DATE | yes |  |  |  |
| `due_date` | DATE | yes | IDX |  |  |
| `time_limit_days` | INTEGER | yes |  |  |  |
| `active` | BOOL | yes | IDX | `True` |  |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |

**Indexes**

- `idx_requirement_due` (`due_date`)
- `idx_requirement_org_source` (`organization_id`, `source`)
- `idx_requirement_type` (`requirement_type`)
- `idx_requirement_year` (`organization_id`, `year`)
- `ix_training_requirements_active` (`active`)

### `training_session_requirements`

**TrainingSessionRequirement** · `app/models/training.py`

> A session that counts toward a SESSION_ATTENDANCE requirement. A link table rather than ``TrainingSession.requirement_id``: that column credits one requirement with the session's training, while one drill usually belongs to several attendance requirements at once (the same drills graded at 60% for active members and 30% for senior members). A session linked to none is optional and counts against nobody.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `session_id` | VARCHAR(36) | no | FK |  | → `training_sessions.id` ON DELETE CASCADE |
| `requirement_id` | VARCHAR(36) | no | FK, IDX |  | → `training_requirements.id` ON DELETE CASCADE |
| `created_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `idx_training_session_requirement_org` (`organization_id`)
- `ix_training_session_requirements_requirement_id` (`requirement_id`)

**Constraints**

- UNIQUE `uq_training_session_requirement` (`session_id`, `requirement_id`)

### `training_sessions`

**TrainingSession** · `app/models/training.py`

> Training Session model Links an Event to a TrainingCourse to create a scheduled training session. When members check in to the event, TrainingRecords are automatically created.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `event_id` | VARCHAR(36) | no | FK, UQ, UQ-IDX |  | → `events.id` ON DELETE CASCADE |
| `course_id` | VARCHAR(36) | yes | FK |  | → `training_courses.id` ON DELETE SET NULL |
| `category_id` | VARCHAR(36) | yes | FK, IDX |  | → `training_categories.id` ON DELETE SET NULL |
| `program_id` | VARCHAR(36) | yes | FK, IDX |  | → `training_programs.id` ON DELETE SET NULL |
| `phase_id` | VARCHAR(36) | yes | FK |  | → `program_phases.id` ON DELETE SET NULL |
| `requirement_id` | VARCHAR(36) | yes | FK |  | → `training_requirements.id` ON DELETE SET NULL |
| `course_name` | VARCHAR(255) | no |  |  |  |
| `course_code` | VARCHAR(50) | yes |  |  |  |
| `training_type` | ENUM(`certification`, `continuing_education`, `skills_practice`, `orientation`, `refresher`, `specialty`, `policy_acknowledgment`) | no |  |  |  |
| `credit_hours` | FLOAT | no |  |  |  |
| `instructor` | VARCHAR(255) | yes |  |  |  |
| `instructor_id` | VARCHAR(36) | yes | FK, IDX |  | → `users.id` ON DELETE SET NULL |
| `co_instructors` | JSON | yes |  |  |  |
| `apparatus_id` | VARCHAR(36) | yes | FK, IDX |  | → `apparatus.id` ON DELETE SET NULL |
| `issues_certification` | BOOL | yes |  | `False` |  |
| `certification_number_prefix` | VARCHAR(50) | yes |  |  |  |
| `issuing_agency` | VARCHAR(255) | yes |  |  |  |
| `expiration_months` | INTEGER | yes |  |  |  |
| `counts_toward_certification` | BOOL | no |  | `1` |  |
| `auto_create_records` | BOOL | yes |  | `True` |  |
| `require_completion_confirmation` | BOOL | yes |  | `False` |  |
| `approval_deadline_days` | INTEGER | yes |  | `7` |  |
| `is_finalized` | BOOL | yes |  | `False` |  |
| `finalized_at` | DATETIME | yes |  |  |  |
| `finalized_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `created_at` | DATETIME | no |  | `now()` |  |
| `updated_at` | DATETIME | no |  | `now()` |  |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |

**Indexes**

- `idx_training_session_org` (`organization_id`)
- `ix_training_sessions_apparatus_id` (`apparatus_id`)
- `ix_training_sessions_category_id` (`category_id`)
- UNIQUE `ix_training_sessions_event_id` (`event_id`)
- `ix_training_sessions_instructor_id` (`instructor_id`)
- `ix_training_sessions_program_id` (`program_id`)

### `training_submissions`

**TrainingSubmission** · `app/models/training.py`

> Training Submission model Tracks self-reported training from members. Once approved, a TrainingRecord is created from the submission data.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `submitted_by` | VARCHAR(36) | no | FK, IDX |  | → `users.id` ON DELETE CASCADE |
| `course_name` | VARCHAR(255) | no |  |  |  |
| `course_code` | VARCHAR(50) | yes |  |  |  |
| `training_type` | ENUM(`certification`, `continuing_education`, `skills_practice`, `orientation`, `refresher`, `specialty`, `policy_acknowledgment`) | no |  |  |  |
| `description` | TEXT | yes |  |  |  |
| `completion_date` | DATE | no | IDX |  |  |
| `start_time` | TIME | yes |  |  |  |
| `hours_completed` | FLOAT | no |  |  |  |
| `credit_hours` | FLOAT | yes |  |  |  |
| `instructor` | VARCHAR(255) | yes |  |  |  |
| `location` | VARCHAR(255) | yes |  |  |  |
| `certification_number` | VARCHAR(100) | yes |  |  |  |
| `issuing_agency` | VARCHAR(255) | yes |  |  |  |
| `expiration_date` | DATE | yes |  |  |  |
| `category_id` | VARCHAR(36) | yes | FK |  | → `training_categories.id` ON DELETE SET NULL |
| `attachments` | JSON | yes |  |  |  |
| `status` | ENUM(`draft`, `pending_review`, `approved`, `rejected`, `revision_requested`) | no | IDX | `pending_review` |  |
| `reviewed_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `reviewed_at` | DATETIME | yes |  |  |  |
| `reviewer_notes` | TEXT | yes |  |  |  |
| `training_record_id` | VARCHAR(36) | yes | FK |  | → `training_records.id` ON DELETE SET NULL |
| `recorded_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `crew_batch_id` | VARCHAR(36) | yes | IDX |  |  |
| `shift_id` | VARCHAR(36) | yes | FK |  | → `shifts.id` ON DELETE SET NULL |
| `submitted_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |
| `client_request_id` | VARCHAR(64) | yes |  |  |  |

**Indexes**

- `idx_submission_date` (`completion_date`)
- `idx_submission_org_status` (`organization_id`, `status`)
- `idx_submission_user` (`submitted_by`, `status`)
- `ix_training_submissions_crew_batch_id` (`crew_batch_id`)
- `ix_training_submissions_status` (`status`)

**Constraints**

- UNIQUE `uq_submission_member_client_request` (`submitted_by`, `client_request_id`)

### `training_unmet_since`

**TrainingUnmetSince** · `app/models/training.py`

> The first month-end a member was seen unmet on a requirement for which nothing else dates the lapse. The monthly training emails count days out of compliance from an expiry date, a rolling last-met date or a passed catch-up deadline where one exists. A requirement unmet with none of those starts its clock here. Written and cleared by ``monthly_training_report`` only: deleted once the requirement is met, or in the first month-end report that does not count the lapse (the requirement not applying), so a later lapse starts a new clock.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `user_id` | VARCHAR(36) | no | FK |  | → `users.id` ON DELETE CASCADE |
| `requirement_id` | VARCHAR(36) | no | FK |  | → `training_requirements.id` ON DELETE CASCADE |
| `unmet_since` | DATE | no |  |  |  |
| `last_reported_on` | DATE | yes |  |  |  |
| `created_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `ix_training_unmet_since_organization_id` (`organization_id`)

**Constraints**

- UNIQUE `uq_training_unmet_since` (`user_id`, `requirement_id`)

### `training_waivers`

**TrainingWaiver** · `app/models/training.py`

> Training Waiver / Leave of Absence Records periods where a member is excused from training requirements. When a rolling-period requirement is calculated (e.g., average 6 hours over 12 months), waived months are excluded from the denominator so the member's required average is computed only over months they were active.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `user_id` | VARCHAR(36) | no | FK, IDX |  | → `users.id` ON DELETE CASCADE |
| `waiver_type` | ENUM(`leave_of_absence`, `medical`, `military`, `personal`, `administrative`, `new_member`, `other`) | no |  | `leave_of_absence` |  |
| `reason` | TEXT | yes |  |  |  |
| `start_date` | DATE | no | IDX |  |  |
| `end_date` | DATE | yes |  |  |  |
| `requirement_ids` | JSON | yes |  |  |  |
| `granted_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `granted_at` | DATETIME | yes |  |  |  |
| `active` | BOOL | no |  | `1` |  |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `idx_training_waivers_dates` (`start_date`, `end_date`)
- `idx_training_waivers_org_user` (`organization_id`, `user_id`)
- `ix_training_waivers_user_id` (`user_id`)

### `xapi_statements`

**XAPIStatement** · `app/models/training.py`

> xAPI (Experience API / Tin Can) Statement model Stores learning activity statements in xAPI format. Enables ingestion from any xAPI-compliant learning platform without building provider-specific connectors.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `actor_email` | TEXT | yes |  |  |  |
| `actor_name` | VARCHAR(255) | yes |  |  |  |
| `user_id` | VARCHAR(36) | yes | FK, IDX |  | → `users.id` ON DELETE SET NULL |
| `verb_id` | VARCHAR(500) | no | IDX |  |  |
| `verb_display` | VARCHAR(100) | yes |  |  |  |
| `object_id` | VARCHAR(500) | no |  |  |  |
| `object_name` | VARCHAR(500) | yes |  |  |  |
| `object_type` | VARCHAR(100) | yes |  |  |  |
| `score_scaled` | FLOAT | yes |  |  |  |
| `score_raw` | FLOAT | yes |  |  |  |
| `score_min` | FLOAT | yes |  |  |  |
| `score_max` | FLOAT | yes |  |  |  |
| `success` | BOOL | yes |  |  |  |
| `completion` | BOOL | yes |  |  |  |
| `duration_seconds` | INTEGER | yes |  |  |  |
| `context_registration` | VARCHAR(36) | yes |  |  |  |
| `context_platform` | VARCHAR(255) | yes |  |  |  |
| `context_extensions` | JSON | yes |  |  |  |
| `raw_statement` | JSON | no |  |  |  |
| `processed` | BOOL | yes | IDX | `False` |  |
| `training_record_id` | VARCHAR(36) | yes | FK |  | → `training_records.id` ON DELETE SET NULL |
| `source_provider_id` | VARCHAR(36) | yes | FK |  | → `external_training_providers.id` ON DELETE SET NULL |
| `statement_timestamp` | DATETIME | no | IDX |  |  |
| `stored_at` | DATETIME | yes |  | `now()` |  |
| `created_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `idx_xapi_org` (`organization_id`)
- `idx_xapi_processed` (`processed`)
- `idx_xapi_timestamp` (`statement_timestamp`)
- `idx_xapi_verb` (`verb_id`)
- `ix_xapi_statements_user_id` (`user_id`)

## Training_Course_Link

### `training_course_link_records`

**TrainingCourseLinkRecord** · `app/models/training_course_link.py`

> A record a link changed, and the category and type it had before.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `link_id` | VARCHAR(36) | no | FK |  | → `training_course_links.id` ON DELETE CASCADE |
| `record_id` | VARCHAR(36) | no | FK, IDX |  | → `training_records.id` ON DELETE CASCADE |
| `previous_category_id` | VARCHAR(36) | yes |  |  |  |
| `previous_training_type` | VARCHAR(50) | yes |  |  |  |

**Indexes**

- `ix_training_course_link_records_record` (`record_id`)

**Constraints**

- UNIQUE `uq_training_course_link_records_link_record` (`link_id`, `record_id`)

### `training_course_links`

**TrainingCourseLink** · `app/models/training_course_link.py`

> One name's records linked to one library course.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `course_id` | VARCHAR(36) | yes | FK |  | → `training_courses.id` ON DELETE SET NULL |
| `course_name` | VARCHAR(255) | no |  |  |  |
| `name_key` | VARCHAR(255) | no |  |  |  |
| `label` | VARCHAR(255) | no |  |  |  |
| `record_count` | INTEGER | no |  | `0` |  |
| `linked_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `linked_at` | DATETIME | no |  | `now()` |  |
| `undone_at` | DATETIME | yes |  |  |  |
| `undone_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |

**Indexes**

- `ix_training_course_links_org_linked` (`organization_id`, `linked_at`)

## Users, Organizations & Access Control

### `member_leaves_of_absence`

**MemberLeaveOfAbsence** · `app/models/user.py`

> Member Leave of Absence Records periods where a member is on leave from the department. When a rolling-period requirement is calculated, months that fall within a leave period are excluded from the denominator so the member is not penalised for time they were inactive. Managed through the membership module and read by training and shift modules.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `user_id` | VARCHAR(36) | no | FK, IDX |  | → `users.id` ON DELETE CASCADE |
| `leave_type` | ENUM(`leave_of_absence`, `medical`, `military`, `personal`, `administrative`, `new_member`, `other`) | no |  | `leave_of_absence` |  |
| `reason` | TEXT | yes |  |  |  |
| `start_date` | DATE | no | IDX |  |  |
| `end_date` | DATE | yes |  |  |  |
| `granted_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE RESTRICT |
| `granted_at` | DATETIME | yes |  |  |  |
| `active` | BOOL | no |  | `1` |  |
| `exempt_from_training_waiver` | BOOL | no |  | `0` |  |
| `linked_training_waiver_id` | VARCHAR(36) | yes |  |  |  |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `idx_member_leave_dates` (`start_date`, `end_date`)
- `idx_member_leave_org_user` (`organization_id`, `user_id`)
- `ix_member_leaves_of_absence_user_id` (`user_id`)

### `member_service_periods`

**MemberServicePeriod** · `app/models/user.py`

> One continuous stint of membership, for calculating length of service. A member who leaves (dropped or retired) and later rejoins has two or more rows here. Credited service is the sum of the rows with ``counts_toward_service`` set, so the time away between stints is never counted. When a department restarts a returning member's clock, the earlier stints stay on record with ``counts_toward_service`` false: they are shown as prior service rather than deleted. A member with no rows at all has never separated, and their service is derived from ``users.hire_date`` exactly as it was before this table existed -- which is why no backfill was needed. ``start_date`` NULL means "the member's hire date". A member's first stint is always stored this way: the first stint and the hire date are one date (owner decision 2026-12-26), and pointing at the column rather than copying it leaves nothing to disagree. Every later stint carries its own date.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `user_id` | VARCHAR(36) | no | FK, IDX |  | → `users.id` ON DELETE CASCADE |
| `start_date` | DATE | yes |  |  |  |
| `end_date` | DATE | yes |  |  |  |
| `separation_status` | VARCHAR(32) | yes |  |  |  |
| `counts_toward_service` | BOOL | no |  | `1` |  |
| `notes` | TEXT(16777215) | yes |  |  |  |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `ix_member_service_periods_org_user` (`organization_id`, `user_id`)
- `ix_member_service_periods_user_id` (`user_id`)

### `membership_tier_deferrals`

**MembershipTierDeferral** · `app/models/user.py`

> A member an officer said "Not now" to for one membership tier. They have the years for a tier that needs confirming, and stay off its waiting list until an officer puts them back. Removed when the tier is confirmed. A row whose tier has since left the ladder is read by nothing.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `user_id` | VARCHAR(36) | no | FK |  | → `users.id` ON DELETE CASCADE |
| `tier_id` | VARCHAR(50) | no |  |  |  |
| `note` | TEXT | yes |  |  |  |
| `deferred_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `deferred_at` | DATETIME | no |  |  |  |

**Indexes**

- `ix_membership_tier_deferrals_organization_id` (`organization_id`)

**Constraints**

- UNIQUE `uq_membership_tier_deferral_member_tier` (`user_id`, `tier_id`)

### `organizations`

**Organization** · `app/models/user.py`

> Organization/Department model Supports multi-tenancy - each organization is isolated. Contains comprehensive organization details including addresses, contact information, and regulatory identifiers.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `name` | VARCHAR(255) | no |  |  |  |
| `short_name` | VARCHAR(20) | yes |  |  |  |
| `slug` | VARCHAR(100) | no | UQ |  |  |
| `description` | TEXT | yes |  |  |  |
| `reorder_vendor_required` | BOOL | no |  | `0` |  |
| `reorder_po_required` | BOOL | no |  | `0` |  |
| `organization_type` | ENUM(`fire_department`, `ems_only`, `fire_ems_combined`) | no |  | `fire_department` |  |
| `timezone` | VARCHAR(50) | yes |  | `'America/New_York'` |  |
| `phone` | VARCHAR(20) | yes |  |  |  |
| `fax` | VARCHAR(20) | yes |  |  |  |
| `email` | VARCHAR(255) | yes |  |  |  |
| `website` | VARCHAR(255) | yes |  |  |  |
| `mailing_address_line1` | VARCHAR(255) | yes |  |  |  |
| `mailing_address_line2` | VARCHAR(255) | yes |  |  |  |
| `mailing_city` | VARCHAR(100) | yes |  |  |  |
| `mailing_state` | VARCHAR(50) | yes |  |  |  |
| `mailing_zip` | VARCHAR(20) | yes |  |  |  |
| `mailing_country` | VARCHAR(100) | yes |  | `'USA'` |  |
| `physical_address_same` | BOOL | yes |  | `True` |  |
| `physical_address_line1` | VARCHAR(255) | yes |  |  |  |
| `physical_address_line2` | VARCHAR(255) | yes |  |  |  |
| `physical_city` | VARCHAR(100) | yes |  |  |  |
| `physical_state` | VARCHAR(50) | yes |  |  |  |
| `physical_zip` | VARCHAR(20) | yes |  |  |  |
| `physical_country` | VARCHAR(100) | yes |  | `'USA'` |  |
| `identifier_type` | ENUM(`fdid`, `state_id`, `department_id`) | no |  | `department_id` |  |
| `fdid` | VARCHAR(50) | yes |  |  |  |
| `state_id` | VARCHAR(50) | yes |  |  |  |
| `department_id` | VARCHAR(50) | yes |  |  |  |
| `county` | VARCHAR(100) | yes |  |  |  |
| `founded_year` | INTEGER | yes |  |  |  |
| `tax_id` | VARCHAR(50) | yes |  |  |  |
| `logo` | LONGTEXT | yes |  |  |  |
| `type` | VARCHAR(50) | yes |  | `'fire_department'` |  |
| `settings` | JSON | yes |  | `dict()` |  |
| `active` | BOOL | yes | IDX | `1` |  |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `ix_organizations_active` (`active`)

**Constraints**

- UNIQUE `uq_organizations_slug` (`slug`)

### `password_history`

**PasswordHistory** · `app/models/user.py`

> Password history for HIPAA compliance (§164.312(d)) Stores hashes of previous passwords to prevent reuse. The system checks the last N entries (configured via HIPAA_PASSWORD_HISTORY_COUNT) before allowing a password change.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `user_id` | VARCHAR(36) | no | FK, IDX |  | → `users.id` ON DELETE CASCADE |
| `password_hash` | VARCHAR(255) | no |  |  |  |
| `created_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `idx_password_history_user_created` (`user_id`, `created_at`)

### `positions`

**Position** · `app/models/user.py`

> Corporate Position model for permission-based access control. Positions are the primary source of permissions. Each member may hold multiple positions (e.g., Treasurer + Safety Officer). The ``it_manager`` position is the "System Owner" with wildcard access. Every member receives the ``member`` position by default.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, UQ-IDX |  | → `organizations.id` ON DELETE CASCADE |
| `name` | VARCHAR(100) | no |  |  |  |
| `slug` | VARCHAR(100) | no |  |  |  |
| `description` | TEXT | yes |  |  |  |
| `permissions` | JSON | yes |  | `list()` |  |
| `is_system` | BOOL | yes |  | `False` |  |
| `priority` | INTEGER | yes |  | `0` |  |
| `kind` | VARCHAR(20) | no | IDX | `office` |  |
| `settings` | JSON | yes |  |  |  |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- UNIQUE `idx_position_org_slug` (`organization_id`, `slug`)
- `ix_positions_kind` (`kind`)

### `prospects`

**Prospect** · `app/models/user.py`

> Prospective member – someone who has expressed interest in joining the department but has not yet been accepted. Prospects are lightweight records without department credentials (no department ID, no department email, no User record). When a prospect is accepted and converted to Probationary membership, a full User record is created and this record is marked as converted.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `first_name` | VARCHAR(100) | no |  |  |  |
| `middle_name` | VARCHAR(100) | yes |  |  |  |
| `last_name` | VARCHAR(100) | no |  |  |  |
| `email` | TEXT | yes |  |  |  |
| `phone` | TEXT | yes |  |  |  |
| `mobile` | TEXT | yes |  |  |  |
| `address_street` | TEXT | yes |  |  |  |
| `address_city` | TEXT | yes |  |  |  |
| `address_state` | TEXT | yes |  |  |  |
| `address_zip` | TEXT | yes |  |  |  |
| `status` | VARCHAR(50) | yes |  | `'applied'` |  |
| `notes` | TEXT(16777215) | yes |  |  |  |
| `referred_by` | VARCHAR(255) | yes |  |  |  |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |

**Indexes**

- `idx_prospect_org_status` (`organization_id`, `status`)

### `sessions`

**Session** · `app/models/user.py`

> User session model for tracking active sessions

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `user_id` | VARCHAR(36) | no | FK, IDX |  | → `users.id` ON DELETE CASCADE |
| `token` | VARCHAR(512) | no | UQ, UQ-IDX |  |  |
| `refresh_token` | VARCHAR(512) | yes | IDX |  |  |
| `ip_address` | VARCHAR(45) | yes |  |  |  |
| `user_agent` | TEXT | yes |  |  |  |
| `geo_location` | JSON | yes |  |  |  |
| `expires_at` | DATETIME | no | IDX |  |  |
| `created_at` | DATETIME | yes |  | `now()` |  |
| `last_activity` | DATETIME | yes |  | `now()` |  |
| `is_kiosk` | BOOL | no |  | `0` |  |
| `sign_in_provider` | VARCHAR(50) | yes |  |  |  |
| `stepup_verified_at` | DATETIME | yes |  |  |  |
| `station_id` | VARCHAR(36) | yes | FK, IDX |  | → `stations.id` ON DELETE CASCADE |

**Indexes**

- `ix_sessions_expires_at` (`expires_at`)
- `ix_sessions_refresh_token` (`refresh_token`)
- `ix_sessions_station_id` (`station_id`)
- UNIQUE `ix_sessions_token` (`token`)
- `ix_sessions_user_id` (`user_id`)

### `user_positions`

`app/models/user.py`

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `user_id` | VARCHAR(36) | no | PK, FK |  | → `users.id` ON DELETE CASCADE |
| `position_id` | VARCHAR(36) | no | PK, FK |  | → `positions.id` ON DELETE CASCADE |
| `assigned_at` | DATETIME | yes | IDX | `now()` |  |
| `assigned_by` | VARCHAR(36) | yes | FK, IDX |  | → `users.id` ON DELETE RESTRICT |

**Indexes**

- `ix_user_positions_assigned_at` (`assigned_at`)
- `ix_user_positions_assigned_by` (`assigned_by`)

### `users`

**User** · `app/models/user.py`

> User model with comprehensive authentication and profile support. Every converted member has a User record. Prospective members do **not** – they live in the ``prospects`` table until accepted.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, UQ-IDX |  | → `organizations.id` ON DELETE CASCADE |
| `username` | VARCHAR(100) | no |  |  |  |
| `email` | TEXT | no |  |  |  |
| `email_hash` | VARCHAR(64) | yes |  |  |  |
| `personal_email` | TEXT | yes |  |  |  |
| `password_hash` | VARCHAR(255) | yes |  |  |  |
| `oauth_provider` | VARCHAR(50) | yes |  |  |  |
| `oauth_subject` | VARCHAR(255) | yes | IDX |  |  |
| `first_name` | VARCHAR(100) | yes |  |  |  |
| `middle_name` | VARCHAR(100) | yes |  |  |  |
| `last_name` | VARCHAR(100) | yes |  |  |  |
| `preferred_name` | VARCHAR(100) | yes |  |  |  |
| `membership_number` | VARCHAR(50) | yes |  |  |  |
| `badge_code` | VARCHAR(16) | yes |  | `generate_badge_code()` |  |
| `previous_membership_number` | VARCHAR(50) | yes |  |  |  |
| `phone` | TEXT | yes |  |  |  |
| `mobile` | TEXT | yes |  |  |  |
| `photo_url` | TEXT | yes |  |  |  |
| `date_of_birth` | TEXT | yes |  |  |  |
| `hire_date` | DATE | yes |  |  |  |
| `rank` | VARCHAR(100) | yes |  |  |  |
| `station` | VARCHAR(100) | yes |  |  |  |
| `platoon` | VARCHAR(20) | yes |  |  |  |
| `address_street` | TEXT | yes |  |  |  |
| `address_city` | TEXT | yes |  |  |  |
| `address_state` | TEXT | yes |  |  |  |
| `address_zip` | TEXT | yes |  |  |  |
| `address_country` | VARCHAR(100) | yes |  | `'USA'` |  |
| `referral_source` | VARCHAR(255) | yes |  |  |  |
| `interest_reason` | TEXT(16777215) | yes |  |  |  |
| `referred_by_user_id` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `emergency_contacts` | TEXT | yes |  | `list()` |  |
| `event_dietary_restrictions` | TEXT | yes |  |  |  |
| `event_accessibility_needs` | TEXT | yes |  |  |  |
| `notification_preferences` | JSON | yes |  | `dict()` |  |
| `profile_visibility` | JSON | yes |  |  |  |
| `bottom_nav_slots` | JSON | yes |  |  |  |
| `dashboard_pulse` | JSON | yes |  |  |  |
| `dashboard_work` | JSON | yes |  |  |  |
| `membership_type` | VARCHAR(50) | yes |  | `'active'` |  |
| `member_class` | VARCHAR(20) | yes | IDX |  |  |
| `member_status` | VARCHAR(50) | yes | IDX |  |  |
| `member_class_since` | DATETIME | yes |  |  |  |
| `member_status_since` | DATETIME | yes |  |  |  |
| `voting_wait_from` | DATE | yes |  |  |  |
| `voting_wait_waived` | BOOL | no |  | `0` |  |
| `voting_wait_override_reason` | VARCHAR(500) | yes |  |  |  |
| `membership_type_changed_at` | DATETIME | yes |  |  |  |
| `status` | ENUM(`active`, `suspended`, `probationary`, `dropped_voluntary`, `dropped_involuntary`, `deceased`, `archived`) | no | IDX | `active` |  |
| `status_changed_at` | DATETIME | yes |  |  |  |
| `status_change_reason` | TEXT(16777215) | yes |  |  |  |
| `archived_at` | DATETIME | yes |  |  |  |
| `no_longer_rides` | BOOL | no |  | `0` |  |
| `retired_on` | DATE | yes |  |  |  |
| `retired_recorded_at` | DATETIME | yes |  |  |  |
| `retired_ended_at` | DATETIME | yes |  |  |  |
| `compliance_exempt` | BOOL | no |  | `0` |  |
| `email_verified` | BOOL | yes |  | `False` |  |
| `mfa_enabled` | BOOL | yes |  | `False` |  |
| `mfa_secret` | VARCHAR(255) | yes |  |  |  |
| `mfa_backup_codes` | JSON | yes |  |  |  |
| `mfa_last_timestep` | INTEGER | yes |  |  |  |
| `mfa_grace_started_at` | DATETIME | yes |  |  |  |
| `password_changed_at` | DATETIME | yes |  |  |  |
| `must_change_password` | BOOL | no |  | `0` |  |
| `password_expiry_notified_at` | DATETIME | yes |  |  |  |
| `failed_login_attempts` | INTEGER | yes |  | `0` |  |
| `locked_until` | DATETIME | yes |  |  |  |
| `password_reset_token` | VARCHAR(128) | yes | IDX |  |  |
| `password_reset_expires_at` | DATETIME | yes |  |  |  |
| `calendar_feed_token` | TEXT | yes |  |  |  |
| `calendar_feed_token_hash` | VARCHAR(64) | yes | UQ, UQ-IDX |  |  |
| `last_login_at` | DATETIME | yes | IDX |  |  |
| `created_at` | DATETIME | yes | IDX | `now()` |  |
| `updated_at` | DATETIME | yes |  | `now()` |  |
| `deleted_at` | DATETIME | yes |  |  |  |
| `anonymized_at` | DATETIME | yes |  |  |  |

**Indexes**

- `idx_user_created_at` (`created_at`)
- `idx_user_last_login_at` (`last_login_at`)
- UNIQUE `idx_user_org_badge_code` (`organization_id`, `badge_code`)
- UNIQUE `idx_user_org_email_hash` (`organization_id`, `email_hash`)
- UNIQUE `idx_user_org_membership_number` (`organization_id`, `membership_number`)
- `idx_user_org_status_deleted` (`organization_id`, `status`, `deleted_at`)
- UNIQUE `idx_user_org_username` (`organization_id`, `username`)
- UNIQUE `ix_users_calendar_feed_token_hash` (`calendar_feed_token_hash`)
- `ix_users_member_class` (`member_class`)
- `ix_users_member_status` (`member_status`)
- `ix_users_oauth_subject` (`oauth_subject`)
- `ix_users_password_reset_token` (`password_reset_token`)
- `ix_users_status` (`status`)

## Youth_Firesetter

### `youth_firesetter_cases`

**YouthFiresetterCase** · `app/models/youth_firesetter.py`

> One child referred for juvenile firesetter intervention.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `referred_on` | DATE | no |  |  |  |
| `referral_source` | VARCHAR(30) | no |  |  |  |
| `child_first_name` | TEXT | yes |  |  |  |
| `child_age` | TEXT | yes |  |  |  |
| `guardian_name` | TEXT | yes |  |  |  |
| `guardian_phone` | TEXT | yes |  |  |  |
| `guardian_email` | TEXT | yes |  |  |  |
| `notes` | TEXT | yes |  |  |  |
| `referred_on_to` | VARCHAR(30) | no |  | `none` |  |
| `status` | VARCHAR(10) | no |  | `open` |  |
| `closed_on` | DATE | yes |  |  |  |
| `outcome` | VARCHAR(30) | yes |  |  |  |
| `details_cleared_at` | DATETIME | yes |  |  |  |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `created_at` | DATETIME | no |  | `now()` |  |
| `updated_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_youth_firesetter_cases_org_closed` (`organization_id`, `closed_on`)
- `ix_youth_firesetter_cases_org_referred` (`organization_id`, `referred_on`)

### `youth_firesetter_sessions`

**YouthFiresetterSession** · `app/models/youth_firesetter.py`

> One education or intervention session held for a case.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `case_id` | VARCHAR(36) | no | FK, IDX |  | → `youth_firesetter_cases.id` ON DELETE CASCADE |
| `held_on` | DATE | no |  |  |  |
| `minutes` | INTEGER | yes |  |  |  |
| `delivered_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `created_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_youth_firesetter_sessions_case` (`case_id`)
- `ix_youth_firesetter_sessions_org_held` (`organization_id`, `held_on`)

**Constraints**

- CHECK `ck_youth_firesetter_sessions_ck_youth_firesetter_sessions_minutes`: `minutes IS NULL OR (minutes >= 0 AND minutes <= 1440)`

## Zeffy

### `zeffy_campaign_links`

**ZeffyCampaignLink** · `app/models/zeffy.py`

> Routes one Zeffy campaign's payments to one Logbook record.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK |  | → `organizations.id` ON DELETE CASCADE |
| `zeffy_campaign_id` | VARCHAR(120) | no |  |  |  |
| `zeffy_campaign_title` | VARCHAR(255) | yes |  |  |  |
| `target_type` | ENUM(`fundraising_campaign`, `fundraising_event`, `dues_schedule`) | no |  |  |  |
| `fundraising_campaign_id` | VARCHAR(36) | yes | FK |  | → `fundraising_campaigns.id` ON DELETE SET NULL |
| `fundraising_event_id` | VARCHAR(36) | yes | FK |  | → `fundraising_events.id` ON DELETE SET NULL |
| `dues_schedule_id` | VARCHAR(36) | yes | FK |  | → `dues_schedules.id` ON DELETE SET NULL |
| `apply_from` | DATETIME | no |  |  |  |
| `synced_through` | DATETIME | yes |  |  |  |
| `sync_window_end` | DATETIME | yes |  |  |  |
| `sync_cursor` | VARCHAR(255) | yes |  |  |  |
| `created_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `created_at` | DATETIME | no |  | `now()` |  |
| `updated_at` | DATETIME | no |  | `now()` |  |

**Constraints**

- UNIQUE `uq_zeffy_campaign_links_org_campaign` (`organization_id`, `zeffy_campaign_id`)

### `zeffy_payments`

**ZeffyPayment** · `app/models/zeffy.py`

> A payment Zeffy reported, and what the Logbook applied for it.

| Column | Type | Null | Key | Default | References |
|---|---|---|---|---|---|
| `id` | VARCHAR(36) | no | PK | `generate_uuid()` |  |
| `organization_id` | VARCHAR(36) | no | FK, IDX |  | → `organizations.id` ON DELETE CASCADE |
| `zeffy_payment_id` | VARCHAR(120) | no |  |  |  |
| `zeffy_campaign_id` | VARCHAR(120) | yes |  |  |  |
| `zeffy_parent_campaign_id` | VARCHAR(120) | yes |  |  |  |
| `campaign_title` | VARCHAR(255) | yes |  |  |  |
| `campaign_category` | VARCHAR(30) | yes |  |  |  |
| `payment_type` | VARCHAR(20) | yes |  |  |  |
| `zeffy_status` | VARCHAR(30) | yes |  |  |  |
| `refund_status` | VARCHAR(10) | yes |  |  |  |
| `dispute_status` | VARCHAR(20) | yes |  |  |  |
| `deleted_in_zeffy` | BOOL | no |  | `0` |  |
| `amount` | NUMERIC(12, 2) | no |  | `0` |  |
| `refunded_amount` | NUMERIC(12, 2) | no |  | `0` |  |
| `currency` | VARCHAR(3) | no |  | `USD` |  |
| `ticket_count` | INTEGER | no |  | `0` |  |
| `paid_at` | DATETIME | yes |  |  |  |
| `payer_name` | VARCHAR(200) | yes |  |  |  |
| `payer_email` | TEXT | yes |  |  |  |
| `receipt_url` | VARCHAR(500) | yes |  |  |  |
| `state` | ENUM(`pending`, `ignored`, `unlinked`, `before_start`, `unmatched`, `applied`, `reversed`, `needs_review`, `handled`) | no |  | `unlinked` |  |
| `state_detail` | VARCHAR(255) | yes |  |  |  |
| `applied_target_type` | ENUM(`fundraising_campaign`, `fundraising_event`, `dues_schedule`) | yes |  |  |  |
| `donation_id` | VARCHAR(36) | yes | FK |  | → `donations.id` ON DELETE SET NULL |
| `fundraising_event_id` | VARCHAR(36) | yes | FK |  | → `fundraising_events.id` ON DELETE SET NULL |
| `member_dues_id` | VARCHAR(36) | yes | FK |  | → `member_dues.id` ON DELETE SET NULL |
| `applied_amount` | NUMERIC(12, 2) | no |  | `0` |  |
| `applied_tickets` | INTEGER | no |  | `0` |  |
| `handled_by` | VARCHAR(36) | yes | FK |  | → `users.id` ON DELETE SET NULL |
| `handled_at` | DATETIME | yes |  |  |  |
| `handled_note` | VARCHAR(500) | yes |  |  |  |
| `handled_net` | NUMERIC(12, 2) | yes |  |  |  |
| `raw_payload` | JSON | yes |  |  |  |
| `last_event_at` | DATETIME | yes |  |  |  |
| `created_at` | DATETIME | no |  | `now()` |  |
| `updated_at` | DATETIME | no |  | `now()` |  |

**Indexes**

- `ix_zeffy_payments_org_campaign` (`organization_id`, `zeffy_campaign_id`)
- `ix_zeffy_payments_org_paid` (`organization_id`, `paid_at`)
- `ix_zeffy_payments_org_state` (`organization_id`, `state`)

**Constraints**

- UNIQUE `uq_zeffy_payments_org_payment` (`organization_id`, `zeffy_payment_id`)

---

## Foreign key reference

Every foreign key in the schema, grouped by the table it points at — the map of which id lives where.

### → `users` (577 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `admin_hours_categories` | `created_by` | RESTRICT | yes |
| `admin_hours_categories` | `updated_by` | RESTRICT | yes |
| `admin_hours_entries` | `approved_by` | RESTRICT | yes |
| `admin_hours_entries` | `user_id` | CASCADE | no |
| `admin_hub_metric_preferences` | `user_id` | CASCADE | yes |
| `advance_returns` | `recorded_by` | SET NULL | yes |
| `apparatus` | `archived_by` | SET NULL | yes |
| `apparatus` | `created_by` | SET NULL | yes |
| `apparatus` | `status_changed_by` | SET NULL | yes |
| `apparatus_component_notes` | `created_by` | SET NULL | yes |
| `apparatus_component_notes` | `reported_by` | SET NULL | yes |
| `apparatus_component_notes` | `resolved_by` | SET NULL | yes |
| `apparatus_components` | `archived_by` | SET NULL | yes |
| `apparatus_components` | `created_by` | SET NULL | yes |
| `apparatus_documents` | `uploaded_by` | SET NULL | yes |
| `apparatus_equipment` | `assigned_by` | SET NULL | yes |
| `apparatus_event_crew_messages` | `sent_by` | SET NULL | yes |
| `apparatus_event_seat_calls` | `sent_by` | SET NULL | yes |
| `apparatus_event_seat_requests` | `decided_by` | SET NULL | yes |
| `apparatus_event_seat_requests` | `user_id` | CASCADE | no |
| `apparatus_event_templates` | `created_by` | SET NULL | yes |
| `apparatus_fuel_logs` | `recorded_by` | SET NULL | yes |
| `apparatus_location_history` | `created_by` | SET NULL | yes |
| `apparatus_maintenance` | `completed_by` | SET NULL | yes |
| `apparatus_maintenance` | `created_by` | SET NULL | yes |
| `apparatus_nfpa_compliance` | `last_checked_by` | SET NULL | yes |
| `apparatus_operators` | `certified_by` | SET NULL | yes |
| `apparatus_operators` | `created_by` | SET NULL | yes |
| `apparatus_operators` | `user_id` | CASCADE | no |
| `apparatus_photos` | `uploaded_by` | SET NULL | yes |
| `apparatus_service_providers` | `archived_by` | SET NULL | yes |
| `apparatus_service_providers` | `created_by` | SET NULL | yes |
| `apparatus_status_history` | `changed_by` | SET NULL | yes |
| `approval_chains` | `created_by` | RESTRICT | no |
| `approval_step_records` | `acted_by` | SET NULL | yes |
| `approval_step_records` | `assigned_to` | SET NULL | yes |
| `attendance_waiver_attachments` | `uploaded_by` | SET NULL | yes |
| `attendance_waiver_decline_reminders` | `user_id` | CASCADE | no |
| `attendance_waiver_request_actions` | `actor_id` | SET NULL | yes |
| `attendance_waiver_requests` | `decided_by` | SET NULL | yes |
| `attendance_waiver_requests` | `user_id` | CASCADE | no |
| `ballot_send_jobs` | `requested_by` | SET NULL | yes |
| `blocked_access_attempts` | `user_id` | RESTRICT | yes |
| `budget_amendments` | `created_by` | SET NULL | yes |
| `budget_amendments` | `decided_by` | SET NULL | yes |
| `budget_requests` | `decided_by` | SET NULL | yes |
| `budget_requests` | `reviewed_by` | SET NULL | yes |
| `budget_requests` | `submitted_by` | SET NULL | yes |
| `budgets` | `created_by` | RESTRICT | no |
| `candidates` | `accepted_on_behalf_by` | SET NULL | yes |
| `candidates` | `nominated_by` | SET NULL | yes |
| `candidates` | `user_id` | SET NULL | yes |
| `check_item_deployed_lots` | `deployed_by` | SET NULL | yes |
| `check_item_truck_stock` | `restock_reported_by` | SET NULL | yes |
| `check_requests` | `approved_by` | SET NULL | yes |
| `check_requests` | `first_approved_by` | SET NULL | yes |
| `check_requests` | `raised_by` | SET NULL | yes |
| `check_requests` | `requested_by` | RESTRICT | no |
| `check_template_items` | `restock_reported_by` | SET NULL | yes |
| `checkout_records` | `checked_in_by` | RESTRICT | yes |
| `checkout_records` | `checked_out_by` | RESTRICT | yes |
| `checkout_records` | `user_id` | CASCADE | no |
| `competency_matrices` | `created_by` | SET NULL | yes |
| `compliance_configs` | `updated_by` | SET NULL | yes |
| `compliance_reports` | `generated_by` | SET NULL | yes |
| `country_block_rules` | `created_by` | RESTRICT | no |
| `country_block_rules` | `updated_by` | RESTRICT | yes |
| `course_classes` | `created_by` | SET NULL | yes |
| `course_classes` | `instructor_id` | SET NULL | yes |
| `course_cohort_classes` | `instructor_id` | SET NULL | yes |
| `course_cohort_members` | `added_by` | SET NULL | yes |
| `course_cohort_members` | `user_id` | CASCADE | no |
| `course_cohort_missed_classes` | `recorded_by` | SET NULL | yes |
| `course_cohorts` | `created_by` | SET NULL | yes |
| `course_cohorts` | `generated_by` | SET NULL | yes |
| `crr_activities` | `recorded_by` | SET NULL | yes |
| `crr_activity_members` | `user_id` | CASCADE | no |
| `department_message_deliveries` | `recipient_id` | CASCADE | no |
| `department_message_reads` | `user_id` | CASCADE | no |
| `department_message_recipients` | `user_id` | CASCADE | no |
| `department_messages` | `posted_by` | SET NULL | yes |
| `departure_clearance_items` | `resolved_by` | RESTRICT | yes |
| `departure_clearances` | `completed_by` | RESTRICT | yes |
| `departure_clearances` | `initiated_by` | RESTRICT | yes |
| `departure_clearances` | `user_id` | CASCADE | no |
| `directory_account_provisions` | `created_by` | SET NULL | yes |
| `directory_account_provisions` | `user_id` | CASCADE | no |
| `document_folders` | `admin_only_confirmed_by` | SET NULL | yes |
| `document_folders` | `created_by` | RESTRICT | yes |
| `document_folders` | `owner_user_id` | SET NULL | yes |
| `documents` | `uploaded_by` | RESTRICT | yes |
| `donations` | `recorded_by` | RESTRICT | yes |
| `donors` | `user_id` | SET NULL | yes |
| `driver_exceptions` | `requested_by` | SET NULL | yes |
| `driver_exceptions` | `reviewed_by` | SET NULL | yes |
| `driver_exceptions` | `user_id` | CASCADE | no |
| `dues_payments` | `recorded_by` | SET NULL | yes |
| `dues_payments` | `reversed_by` | SET NULL | yes |
| `dues_schedules` | `created_by` | RESTRICT | no |
| `elections` | `closed_by` | SET NULL | yes |
| `elections` | `created_by` | SET NULL | yes |
| `email_attachments` | `uploaded_by` | SET NULL | yes |
| `email_templates` | `created_by` | SET NULL | yes |
| `email_templates` | `updated_by` | SET NULL | yes |
| `encryption_key_custody` | `confirmed_by` | SET NULL | yes |
| `equipment_check_templates` | `created_by` | SET NULL | yes |
| `equipment_kits` | `created_by` | RESTRICT | yes |
| `equipment_requests` | `fulfilled_by` | SET NULL | yes |
| `equipment_requests` | `requester_id` | CASCADE | no |
| `equipment_requests` | `reviewed_by` | SET NULL | yes |
| `evaluation_amendments` | `amended_by` | SET NULL | yes |
| `evaluation_deletion_records` | `deleted_by` | SET NULL | yes |
| `evaluation_deletion_records` | `member_id` | RESTRICT | no |
| `evaluation_parts` | `author_id` | SET NULL | yes |
| `evaluation_periods` | `created_by` | SET NULL | yes |
| `evaluation_signatures` | `signer_id` | SET NULL | yes |
| `evaluation_steps` | `assignee_id` | SET NULL | yes |
| `evaluation_steps` | `completed_by` | SET NULL | yes |
| `evaluation_template_versions` | `created_by` | SET NULL | yes |
| `evaluation_template_versions` | `published_by` | SET NULL | yes |
| `evaluation_templates` | `created_by` | SET NULL | yes |
| `evaluations` | `created_by` | SET NULL | yes |
| `evaluations` | `evaluator_id` | SET NULL | yes |
| `evaluations` | `member_id` | RESTRICT | no |
| `event_apparatus_seats` | `assigned_by` | SET NULL | yes |
| `event_apparatus_seats` | `user_id` | SET NULL | yes |
| `event_attendance_petitions` | `reviewed_by` | SET NULL | yes |
| `event_attendance_petitions` | `user_id` | CASCADE | no |
| `event_audience_entries` | `created_by` | SET NULL | yes |
| `event_audience_entries` | `user_id` | CASCADE | yes |
| `event_external_attendees` | `created_by` | SET NULL | yes |
| `event_external_attendees` | `updated_by` | SET NULL | yes |
| `event_hour_mappings` | `created_by` | RESTRICT | yes |
| `event_request_activity` | `performed_by` | SET NULL | yes |
| `event_request_email_templates` | `created_by` | SET NULL | yes |
| `event_request_feedback` | `followed_up_by` | SET NULL | yes |
| `event_requests` | `assigned_to` | SET NULL | yes |
| `event_rsvps` | `overridden_by` | RESTRICT | yes |
| `event_rsvps` | `user_id` | CASCADE | no |
| `event_templates` | `created_by` | RESTRICT | yes |
| `event_templates` | `updated_by` | RESTRICT | yes |
| `events` | `alternate_organizer_id` | SET NULL | yes |
| `events` | `attendance_finalized_by` | SET NULL | yes |
| `events` | `created_by` | RESTRICT | yes |
| `events` | `organizer_id` | SET NULL | yes |
| `events` | `updated_by` | RESTRICT | yes |
| `expense_reports` | `approved_by` | SET NULL | yes |
| `expense_reports` | `first_approved_by` | SET NULL | yes |
| `expense_reports` | `late_acknowledged_by` | SET NULL | yes |
| `expense_reports` | `submitted_by` | RESTRICT | no |
| `external_category_mappings` | `mapped_by` | SET NULL | yes |
| `external_course_mappings` | `mapped_by` | SET NULL | yes |
| `external_shift_hours` | `reviewed_by` | SET NULL | yes |
| `external_shift_hours` | `user_id` | CASCADE | no |
| `external_training_imports` | `user_id` | SET NULL | yes |
| `external_training_providers` | `created_by` | SET NULL | yes |
| `external_training_sync_logs` | `initiated_by` | SET NULL | yes |
| `external_user_mappings` | `internal_user_id` | SET NULL | yes |
| `external_user_mappings` | `mapped_by` | SET NULL | yes |
| `facilities` | `archived_by` | SET NULL | yes |
| `facilities` | `created_by` | SET NULL | yes |
| `facilities` | `status_changed_by` | SET NULL | yes |
| `facility_access_keys` | `assigned_to_user_id` | SET NULL | yes |
| `facility_access_keys` | `created_by` | SET NULL | yes |
| `facility_capital_projects` | `created_by` | SET NULL | yes |
| `facility_compliance_checklists` | `completed_by` | SET NULL | yes |
| `facility_compliance_checklists` | `created_by` | SET NULL | yes |
| `facility_documents` | `uploaded_by` | SET NULL | yes |
| `facility_inspections` | `created_by` | SET NULL | yes |
| `facility_insurance_policies` | `created_by` | SET NULL | yes |
| `facility_maintenance` | `completed_by` | SET NULL | yes |
| `facility_maintenance` | `created_by` | SET NULL | yes |
| `facility_occupants` | `created_by` | SET NULL | yes |
| `facility_photos` | `uploaded_by` | SET NULL | yes |
| `facility_rooms` | `created_by` | SET NULL | yes |
| `facility_rooms` | `updated_by` | SET NULL | yes |
| `facility_shutoff_locations` | `created_by` | SET NULL | yes |
| `facility_systems` | `archived_by` | SET NULL | yes |
| `facility_systems` | `created_by` | SET NULL | yes |
| `facility_utility_accounts` | `created_by` | SET NULL | yes |
| `facility_utility_readings` | `created_by` | SET NULL | yes |
| `finance_export_logs` | `exported_by` | RESTRICT | no |
| `finance_export_logs` | `imported_by` | SET NULL | yes |
| `finance_qb_chart_accounts` | `uploaded_by` | SET NULL | yes |
| `fiscal_years` | `adoption_recorded_by` | SET NULL | yes |
| `fiscal_years` | `created_by` | RESTRICT | no |
| `fiscal_years` | `locked_by` | SET NULL | yes |
| `form_submissions` | `submitted_by` | SET NULL | yes |
| `forms` | `created_by` | RESTRICT | yes |
| `fundraising_campaigns` | `created_by` | RESTRICT | yes |
| `fundraising_events` | `created_by` | RESTRICT | yes |
| `grant_applications` | `assigned_to` | SET NULL | yes |
| `grant_applications` | `created_by` | RESTRICT | yes |
| `grant_compliance_tasks` | `assigned_to` | SET NULL | yes |
| `grant_compliance_tasks` | `created_by` | RESTRICT | yes |
| `grant_cover_approvals` | `acted_by` | SET NULL | yes |
| `grant_expenditures` | `approved_by` | SET NULL | yes |
| `grant_expenditures` | `created_by` | RESTRICT | yes |
| `grant_notes` | `created_by` | RESTRICT | yes |
| `grant_opportunities` | `created_by` | RESTRICT | yes |
| `historical_imports` | `created_by` | SET NULL | yes |
| `historical_imports` | `routed_by` | SET NULL | yes |
| `historical_member_relations` | `created_by` | SET NULL | yes |
| `historical_members` | `created_by` | SET NULL | yes |
| `historical_members` | `published_by` | SET NULL | yes |
| `historical_members` | `updated_by` | SET NULL | yes |
| `historical_members` | `user_id` | SET NULL | yes |
| `historical_staffing_files` | `created_by` | SET NULL | yes |
| `history_albums` | `created_by` | SET NULL | yes |
| `history_apparatus` | `created_by` | SET NULL | yes |
| `history_apparatus` | `published_by` | SET NULL | yes |
| `history_apparatus` | `updated_by` | SET NULL | yes |
| `history_apparatus_types` | `created_by` | SET NULL | yes |
| `history_articles` | `created_by` | SET NULL | yes |
| `history_articles` | `published_by` | SET NULL | yes |
| `history_articles` | `updated_by` | SET NULL | yes |
| `history_clearance_decisions` | `decided_by` | SET NULL | yes |
| `history_clearance_requests` | `submitted_by` | SET NULL | yes |
| `history_document_apparatus_tags` | `created_by` | SET NULL | yes |
| `history_document_station_tags` | `created_by` | SET NULL | yes |
| `history_document_tags` | `created_by` | SET NULL | yes |
| `history_document_types` | `created_by` | SET NULL | yes |
| `history_documents` | `created_by` | SET NULL | yes |
| `history_documents` | `published_by` | SET NULL | yes |
| `history_documents` | `updated_by` | SET NULL | yes |
| `history_event_members` | `created_by` | SET NULL | yes |
| `history_event_types` | `created_by` | SET NULL | yes |
| `history_events` | `created_by` | SET NULL | yes |
| `history_events` | `published_by` | SET NULL | yes |
| `history_events` | `updated_by` | SET NULL | yes |
| `history_import_rows` | `target_user_id` | SET NULL | yes |
| `history_import_title_mappings` | `updated_by` | SET NULL | yes |
| `history_imports` | `committed_by` | SET NULL | yes |
| `history_imports` | `created_by` | SET NULL | yes |
| `history_media` | `created_by` | SET NULL | yes |
| `history_media` | `published_by` | SET NULL | yes |
| `history_media` | `updated_by` | SET NULL | yes |
| `history_media_apparatus_tags` | `created_by` | SET NULL | yes |
| `history_media_station_tags` | `created_by` | SET NULL | yes |
| `history_media_tags` | `created_by` | SET NULL | yes |
| `history_public_settings` | `updated_by` | SET NULL | yes |
| `history_record_redirects` | `merged_by` | SET NULL | yes |
| `history_revisions` | `actor_id` | SET NULL | yes |
| `history_sources` | `created_by` | SET NULL | yes |
| `history_stations` | `created_by` | SET NULL | yes |
| `history_stations` | `published_by` | SET NULL | yes |
| `history_stations` | `updated_by` | SET NULL | yes |
| `history_term_reviews` | `settled_by` | SET NULL | yes |
| `history_titles` | `created_by` | SET NULL | yes |
| `imported_signup_reviews` | `covered_by_user_id` | SET NULL | yes |
| `imported_signup_reviews` | `resolved_by` | SET NULL | yes |
| `imported_signup_reviews` | `user_id` | CASCADE | no |
| `instructor_qualifications` | `created_by` | SET NULL | yes |
| `instructor_qualifications` | `user_id` | CASCADE | no |
| `instructor_qualifications` | `verified_by` | SET NULL | yes |
| `integration_sync_logs` | `triggered_by` | SET NULL | yes |
| `inventory_categories` | `created_by` | RESTRICT | yes |
| `inventory_impact_plans` | `created_by` | SET NULL | yes |
| `inventory_item_pins` | `user_id` | CASCADE | no |
| `inventory_items` | `assigned_to_user_id` | SET NULL | yes |
| `inventory_items` | `created_by` | RESTRICT | yes |
| `inventory_items` | `label_printed_by` | SET NULL | yes |
| `inventory_label_prints` | `printed_by` | SET NULL | yes |
| `inventory_lot_recalls` | `lifted_by` | SET NULL | yes |
| `inventory_lot_recalls` | `recalled_by` | SET NULL | yes |
| `inventory_lots` | `created_by` | SET NULL | yes |
| `inventory_nfc_audits` | `applied_by` | SET NULL | yes |
| `inventory_nfc_audits` | `audited_by` | SET NULL | yes |
| `inventory_nfc_scans` | `scanned_by` | SET NULL | yes |
| `inventory_nfc_tags` | `linked_by` | SET NULL | yes |
| `inventory_notification_queue` | `performed_by` | RESTRICT | yes |
| `inventory_notification_queue` | `user_id` | CASCADE | no |
| `inventory_stock_movements` | `actor_id` | SET NULL | yes |
| `inventory_stock_movements` | `member_id` | SET NULL | yes |
| `inventory_vendors` | `created_by` | SET NULL | yes |
| `inventory_write_offs` | `requested_by` | RESTRICT | no |
| `inventory_write_offs` | `reviewed_by` | SET NULL | yes |
| `ip_exception_audit_log` | `performed_by` | RESTRICT | yes |
| `ip_exceptions` | `approved_by` | RESTRICT | yes |
| `ip_exceptions` | `rejected_by` | RESTRICT | yes |
| `ip_exceptions` | `requested_by` | RESTRICT | no |
| `ip_exceptions` | `revoked_by` | RESTRICT | yes |
| `ip_exceptions` | `user_id` | CASCADE | no |
| `issuance_allowances` | `created_by` | RESTRICT | yes |
| `item_assignments` | `assigned_by` | RESTRICT | yes |
| `item_assignments` | `returned_by` | RESTRICT | yes |
| `item_assignments` | `user_id` | CASCADE | no |
| `item_issuances` | `issued_by` | RESTRICT | yes |
| `item_issuances` | `returned_by` | RESTRICT | yes |
| `item_issuances` | `user_id` | CASCADE | no |
| `item_variant_groups` | `created_by` | RESTRICT | yes |
| `knowledge_question_banks` | `created_by` | SET NULL | yes |
| `knowledge_test_attempts` | `reviewed_by` | SET NULL | yes |
| `knowledge_test_attempts` | `user_id` | CASCADE | no |
| `knowledge_test_evidence` | `user_id` | CASCADE | no |
| `knowledge_test_retake_unlocks` | `unlocked_by` | SET NULL | yes |
| `knowledge_test_retake_unlocks` | `user_id` | CASCADE | no |
| `knowledge_tests` | `created_by` | SET NULL | yes |
| `label_printers` | `created_by_id` | SET NULL | yes |
| `leave_approver_covers` | `approver_id` | CASCADE | no |
| `leave_approver_covers` | `created_by` | SET NULL | yes |
| `leave_approver_covers` | `stand_in_id` | CASCADE | no |
| `leave_request_messages` | `author_id` | SET NULL | yes |
| `leave_request_votes` | `on_behalf_of` | SET NULL | yes |
| `leave_request_votes` | `voter_id` | CASCADE | no |
| `leave_requests` | `decided_by` | SET NULL | yes |
| `leave_requests` | `proposed_by` | SET NULL | yes |
| `leave_requests` | `user_id` | CASCADE | no |
| `legal_document_revisions` | `created_by` | SET NULL | yes |
| `legal_document_revisions` | `edited_by` | SET NULL | yes |
| `legal_document_revisions` | `published_by` | SET NULL | yes |
| `locations` | `created_by` | RESTRICT | yes |
| `maintenance_records` | `created_by` | RESTRICT | yes |
| `maintenance_records` | `performed_by` | RESTRICT | yes |
| `manual_ballot_attestations` | `attested_by` | SET NULL | yes |
| `manual_ballot_batches` | `recorded_by` | SET NULL | yes |
| `manual_ballot_batches` | `voided_by` | SET NULL | yes |
| `mcp_oauth_authorizations` | `user_id` | CASCADE | yes |
| `mcp_oauth_clients` | `created_by` | SET NULL | yes |
| `mcp_oauth_clients` | `revoked_by` | SET NULL | yes |
| `mcp_oauth_grants` | `revoked_by` | SET NULL | yes |
| `mcp_oauth_grants` | `user_id` | CASCADE | no |
| `mcp_service_keys` | `created_by` | SET NULL | yes |
| `mcp_service_keys` | `revoked_by` | SET NULL | yes |
| `medical_clearance_digest_sends` | `recipient_id` | CASCADE | no |
| `meeting_action_items` | `assigned_to` | RESTRICT | yes |
| `meeting_action_items` | `created_by` | SET NULL | yes |
| `meeting_attendees` | `recorded_by` | SET NULL | yes |
| `meeting_attendees` | `user_id` | CASCADE | no |
| `meeting_attendees` | `waiver_granted_by` | RESTRICT | yes |
| `meeting_minutes` | `approved_by` | RESTRICT | yes |
| `meeting_minutes` | `created_by` | RESTRICT | yes |
| `meeting_minutes` | `quorum_override_by` | SET NULL | yes |
| `meeting_minutes` | `rejected_by` | RESTRICT | yes |
| `meeting_minutes` | `submitted_by` | RESTRICT | yes |
| `meetings` | `approved_by` | RESTRICT | yes |
| `meetings` | `attendance_confirmed_by` | SET NULL | yes |
| `meetings` | `created_by` | RESTRICT | yes |
| `member_competencies` | `last_evaluator_id` | SET NULL | yes |
| `member_competencies` | `user_id` | CASCADE | no |
| `member_dues` | `user_id` | CASCADE | no |
| `member_dues` | `waived_by` | SET NULL | yes |
| `member_leaves_of_absence` | `granted_by` | RESTRICT | yes |
| `member_leaves_of_absence` | `user_id` | CASCADE | no |
| `member_position_terms` | `assigned_by` | SET NULL | yes |
| `member_position_terms` | `ended_by` | SET NULL | yes |
| `member_position_terms` | `user_id` | CASCADE | no |
| `member_qualifications` | `user_id` | CASCADE | no |
| `member_rank_terms` | `user_id` | CASCADE | no |
| `member_service_periods` | `created_by` | SET NULL | yes |
| `member_service_periods` | `user_id` | CASCADE | no |
| `member_size_preferences` | `user_id` | CASCADE | no |
| `member_supervisor_assignments` | `created_by` | SET NULL | yes |
| `member_supervisor_assignments` | `member_id` | CASCADE | no |
| `member_supervisor_assignments` | `supervisor_id` | SET NULL | yes |
| `membership_pipelines` | `created_by` | RESTRICT | yes |
| `membership_pipelines` | `recruitment_paused_by` | SET NULL | yes |
| `membership_tier_deferrals` | `deferred_by` | SET NULL | yes |
| `membership_tier_deferrals` | `user_id` | CASCADE | no |
| `message_history` | `sent_by` | SET NULL | yes |
| `minutes_action_items` | `assignee_id` | RESTRICT | yes |
| `minutes_action_items` | `assignment_emailed_to` | SET NULL | yes |
| `minutes_attachments` | `uploaded_by` | SET NULL | yes |
| `minutes_closed_sessions` | `created_by` | SET NULL | yes |
| `minutes_election_results` | `captured_by` | SET NULL | yes |
| `minutes_election_results` | `superseded_by` | SET NULL | yes |
| `minutes_public_copies` | `posted_by` | SET NULL | yes |
| `minutes_public_copies` | `withdrawn_by` | SET NULL | yes |
| `minutes_revisions` | `approved_by` | SET NULL | yes |
| `minutes_revisions` | `submitted_by` | SET NULL | yes |
| `minutes_revisions` | `superseded_by` | SET NULL | yes |
| `minutes_signatures` | `signer_id` | SET NULL | yes |
| `minutes_suggestions` | `created_by` | SET NULL | yes |
| `minutes_suggestions` | `resolved_by` | SET NULL | yes |
| `minutes_templates` | `created_by` | RESTRICT | yes |
| `multi_agency_trainings` | `created_by` | SET NULL | yes |
| `nfc_card_taps` | `operator_id` | SET NULL | yes |
| `nfc_card_taps` | `user_id` | SET NULL | yes |
| `nfc_tags` | `issued_by` | SET NULL | yes |
| `nfc_tags` | `user_id` | CASCADE | no |
| `nfpa_exposure_records` | `created_by` | RESTRICT | yes |
| `nfpa_exposure_records` | `user_id` | SET NULL | yes |
| `nfpa_item_compliance` | `created_by` | RESTRICT | yes |
| `notification_logs` | `recipient_id` | SET NULL | yes |
| `notification_rules` | `created_by` | RESTRICT | yes |
| `open_swap_notices` | `offered_by_id` | CASCADE | no |
| `open_swap_notices` | `recipient_id` | CASCADE | no |
| `org_calls` | `created_by` | SET NULL | yes |
| `org_chart_node_holders` | `user_id` | SET NULL | yes |
| `org_chart_nodes` | `updated_by` | SET NULL | yes |
| `organization_officers` | `updated_by` | SET NULL | yes |
| `organization_officers` | `user_id` | SET NULL | yes |
| `organization_qualifications` | `created_by` | SET NULL | yes |
| `outreach_goals` | `created_by` | SET NULL | yes |
| `outside_conflicts` | `settled_by` | SET NULL | yes |
| `outside_database_pulls` | `nightly_by` | SET NULL | yes |
| `outside_event_links` | `decided_by` | SET NULL | yes |
| `password_history` | `user_id` | CASCADE | no |
| `pledges` | `created_by` | RESTRICT | yes |
| `program_enrollments` | `enrolled_by` | SET NULL | yes |
| `program_enrollments` | `user_id` | CASCADE | no |
| `property_return_reminders` | `user_id` | CASCADE | no |
| `prospect_activity_log` | `performed_by` | SET NULL | yes |
| `prospect_assignments` | `assigned_by` | SET NULL | yes |
| `prospect_assignments` | `user_id` | CASCADE | no |
| `prospect_documents` | `uploaded_by` | SET NULL | yes |
| `prospect_event_links` | `linked_by` | SET NULL | yes |
| `prospect_form_requests` | `contact_change_reviewed_by` | SET NULL | yes |
| `prospect_interviews` | `interviewer_id` | SET NULL | yes |
| `prospect_references` | `recorded_by` | SET NULL | yes |
| `prospect_step_progress` | `completed_by` | SET NULL | yes |
| `prospective_members` | `referred_by` | SET NULL | yes |
| `prospective_members` | `transferred_user_id` | SET NULL | yes |
| `public_portal_api_keys` | `created_by` | SET NULL | yes |
| `public_site_photos` | `updated_by` | SET NULL | yes |
| `public_site_posts` | `created_by` | SET NULL | yes |
| `public_site_posts` | `updated_by` | SET NULL | yes |
| `public_site_settings` | `updated_by` | SET NULL | yes |
| `purchase_requests` | `approved_by` | SET NULL | yes |
| `purchase_requests` | `first_approved_by` | SET NULL | yes |
| `purchase_requests` | `requested_by` | RESTRICT | no |
| `push_subscriptions` | `user_id` | CASCADE | no |
| `quickbooks_connections` | `connected_by` | SET NULL | yes |
| `recertification_pathways` | `created_by` | SET NULL | yes |
| `reimbursement_request_documents` | `uploaded_by` | SET NULL | yes |
| `reimbursement_request_repayments` | `recorded_by` | SET NULL | yes |
| `reimbursement_request_types` | `created_by` | SET NULL | yes |
| `reimbursement_requests` | `approved_by` | SET NULL | yes |
| `reimbursement_requests` | `commitment_accepted_by` | SET NULL | yes |
| `reimbursement_requests` | `completion_claimed_by` | SET NULL | yes |
| `reimbursement_requests` | `completion_due_extended_by` | SET NULL | yes |
| `reimbursement_requests` | `completion_verified_by` | SET NULL | yes |
| `reimbursement_requests` | `first_approved_by` | SET NULL | yes |
| `reimbursement_requests` | `requested_by` | RESTRICT | no |
| `renewal_tasks` | `user_id` | CASCADE | no |
| `reorder_receipts` | `received_by` | SET NULL | yes |
| `reorder_requests` | `approved_by` | SET NULL | yes |
| `reorder_requests` | `requested_by` | SET NULL | yes |
| `requirement_progress` | `verified_by` | SET NULL | yes |
| `requirement_progress_credits` | `applied_by` | SET NULL | yes |
| `return_requests` | `requester_id` | CASCADE | no |
| `return_requests` | `reviewed_by` | SET NULL | yes |
| `rolling_requirement_last_met` | `user_id` | CASCADE | no |
| `rsvp_history` | `changed_by` | SET NULL | yes |
| `rsvp_history` | `user_id` | CASCADE | no |
| `saved_ballot_templates` | `created_by` | SET NULL | yes |
| `saved_reports` | `created_by` | SET NULL | yes |
| `scheduled_emails` | `created_by` | SET NULL | yes |
| `scheduling_module_configs` | `updated_by` | SET NULL | yes |
| `screening_awaiting_reminder_sends` | `recipient_id` | CASCADE | no |
| `screening_charges` | `override_set_by` | SET NULL | yes |
| `screening_info_pages` | `updated_by` | SET NULL | yes |
| `screening_invoices` | `created_by` | SET NULL | yes |
| `screening_records` | `long_gap_approved_by` | SET NULL | yes |
| `screening_records` | `reviewed_by` | SET NULL | yes |
| `screening_records` | `user_id` | CASCADE | yes |
| `self_report_configs` | `updated_by` | SET NULL | yes |
| `sessions` | `user_id` | CASCADE | no |
| `shift_assignments` | `assigned_by` | SET NULL | yes |
| `shift_assignments` | `training_evaluator_id` | SET NULL | yes |
| `shift_assignments` | `user_id` | CASCADE | no |
| `shift_attendance` | `user_id` | CASCADE | no |
| `shift_completion_reports` | `officer_id` | SET NULL | yes |
| `shift_completion_reports` | `reviewed_by` | SET NULL | yes |
| `shift_completion_reports` | `trainee_id` | CASCADE | no |
| `shift_equipment_checks` | `checked_by` | SET NULL | yes |
| `shift_evaluation_links` | `created_by` | SET NULL | yes |
| `shift_evaluation_links` | `member_id` | CASCADE | no |
| `shift_evaluation_templates` | `created_by` | SET NULL | yes |
| `shift_evaluation_templates` | `updated_by` | SET NULL | yes |
| `shift_evaluation_versions` | `changed_by` | SET NULL | yes |
| `shift_evaluations` | `evaluator_id` | SET NULL | yes |
| `shift_evaluations` | `member_id` | CASCADE | no |
| `shift_history_import_mappings` | `updated_by` | SET NULL | yes |
| `shift_history_imports` | `committed_by` | SET NULL | yes |
| `shift_history_imports` | `created_by` | SET NULL | yes |
| `shift_patterns` | `created_by` | SET NULL | yes |
| `shift_pre_work_sessions` | `reviewed_by` | SET NULL | yes |
| `shift_pre_work_sessions` | `user_id` | CASCADE | no |
| `shift_swap_requests` | `requesting_user_id` | CASCADE | no |
| `shift_swap_requests` | `reviewed_by` | SET NULL | yes |
| `shift_swap_requests` | `target_user_id` | SET NULL | yes |
| `shift_templates` | `created_by` | SET NULL | yes |
| `shift_time_off` | `approved_by` | SET NULL | yes |
| `shift_time_off` | `user_id` | CASCADE | no |
| `shift_waitlist_entries` | `user_id` | CASCADE | no |
| `shifts` | `cancelled_by` | SET NULL | yes |
| `shifts` | `created_by` | SET NULL | yes |
| `shifts` | `finalized_by` | SET NULL | yes |
| `shifts` | `shift_officer_id` | SET NULL | yes |
| `short_links` | `created_by` | SET NULL | yes |
| `skill_checkoffs` | `evaluator_id` | SET NULL | yes |
| `skill_checkoffs` | `user_id` | CASCADE | no |
| `skill_evaluations` | `created_by` | SET NULL | yes |
| `skill_templates` | `created_by` | RESTRICT | yes |
| `skill_test_viewers` | `granted_by` | SET NULL | yes |
| `skill_test_viewers` | `user_id` | CASCADE | no |
| `skill_tests` | `candidate_id` | CASCADE | no |
| `skill_tests` | `examiner_id` | SET NULL | yes |
| `skill_tests` | `released_by` | SET NULL | yes |
| `skill_tests` | `returned_by` | SET NULL | yes |
| `skill_tests` | `validated_by` | SET NULL | yes |
| `skill_tests` | `voided_by` | SET NULL | yes |
| `staffing_holds` | `confirmed_by` | SET NULL | yes |
| `staffing_holds` | `ended_by` | SET NULL | yes |
| `staffing_holds` | `user_id` | CASCADE | no |
| `standing_shift_claims` | `user_id` | CASCADE | no |
| `station_codes` | `user_id` | CASCADE | yes |
| `station_pins` | `user_id` | CASCADE | no |
| `station_return_points` | `user_id` | CASCADE | no |
| `stations` | `created_by` | SET NULL | yes |
| `storage_areas` | `created_by` | RESTRICT | yes |
| `store_order_events` | `created_by` | SET NULL | yes |
| `store_order_windows` | `closed_by` | SET NULL | yes |
| `store_order_windows` | `created_by` | SET NULL | yes |
| `store_order_windows` | `vendor_ordered_by` | SET NULL | yes |
| `store_orders` | `fulfilled_by` | SET NULL | yes |
| `store_orders` | `payment_verified_by` | SET NULL | yes |
| `store_orders` | `user_id` | SET NULL | yes |
| `store_payment_events` | `resolved_by` | SET NULL | yes |
| `store_product_images` | `uploaded_by` | SET NULL | yes |
| `store_products` | `created_by` | SET NULL | yes |
| `suggestion_box_reviewers` | `user_id` | CASCADE | yes |
| `suggestion_box_watchers` | `user_id` | CASCADE | yes |
| `suggestion_boxes` | `created_by` | SET NULL | yes |
| `suggestion_forwards` | `forwarded_by` | SET NULL | yes |
| `suggestion_forwards` | `user_id` | CASCADE | yes |
| `suggestion_messages` | `author_id` | SET NULL | yes |
| `suggestion_votes` | `user_id` | CASCADE | no |
| `suggestions` | `disposition_updated_by` | SET NULL | yes |
| `suggestions` | `published_by` | SET NULL | yes |
| `suggestions` | `submitted_by` | SET NULL | yes |
| `template_change_logs` | `user_id` | SET NULL | yes |
| `testing_checklist_entries` | `user_id` | SET NULL | yes |
| `testing_runs` | `started_by_id` | SET NULL | yes |
| `training_approvals` | `approved_by` | SET NULL | yes |
| `training_categories` | `created_by` | SET NULL | yes |
| `training_course_links` | `linked_by` | SET NULL | yes |
| `training_course_links` | `undone_by` | SET NULL | yes |
| `training_courses` | `created_by` | SET NULL | yes |
| `training_credit_duplicate_flags` | `resolved_by` | SET NULL | yes |
| `training_credit_duplicate_flags` | `user_id` | CASCADE | no |
| `training_effectiveness_evaluations` | `evaluated_by` | SET NULL | yes |
| `training_effectiveness_evaluations` | `user_id` | CASCADE | no |
| `training_module_configs` | `updated_by` | SET NULL | yes |
| `training_programs` | `created_by` | SET NULL | yes |
| `training_records` | `created_by` | SET NULL | yes |
| `training_records` | `user_id` | CASCADE | no |
| `training_records` | `voided_by` | SET NULL | yes |
| `training_requirement_overrides` | `granted_by` | SET NULL | yes |
| `training_requirement_overrides` | `revoked_by` | SET NULL | yes |
| `training_requirement_overrides` | `user_id` | CASCADE | no |
| `training_requirements` | `created_by` | SET NULL | yes |
| `training_sessions` | `created_by` | SET NULL | yes |
| `training_sessions` | `finalized_by` | SET NULL | yes |
| `training_sessions` | `instructor_id` | SET NULL | yes |
| `training_submissions` | `recorded_by` | SET NULL | yes |
| `training_submissions` | `reviewed_by` | SET NULL | yes |
| `training_submissions` | `submitted_by` | CASCADE | no |
| `training_unmet_since` | `user_id` | CASCADE | no |
| `training_waivers` | `granted_by` | SET NULL | yes |
| `training_waivers` | `user_id` | CASCADE | no |
| `user_consents` | `user_id` | CASCADE | no |
| `user_passkeys` | `user_id` | CASCADE | no |
| `user_positions` | `assigned_by` | RESTRICT | yes |
| `user_positions` | `user_id` | CASCADE | no |
| `users` | `referred_by_user_id` | SET NULL | yes |
| `votes` | `proxy_voter_id` | SET NULL | yes |
| `votes` | `recorded_by` | SET NULL | yes |
| `votes` | `voter_id` | SET NULL | yes |
| `voting_tokens` | `user_id` | SET NULL | yes |
| `webauthn_challenges` | `user_id` | CASCADE | no |
| `xapi_statements` | `user_id` | SET NULL | yes |
| `youth_firesetter_cases` | `created_by` | SET NULL | yes |
| `youth_firesetter_sessions` | `delivered_by` | SET NULL | yes |
| `zeffy_campaign_links` | `created_by` | SET NULL | yes |
| `zeffy_payments` | `handled_by` | SET NULL | yes |

### → `organizations` (399 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `admin_hours_categories` | `organization_id` | CASCADE | no |
| `admin_hours_entries` | `organization_id` | CASCADE | no |
| `admin_hub_metric_preferences` | `organization_id` | CASCADE | no |
| `advance_returns` | `organization_id` | CASCADE | no |
| `advance_statements` | `organization_id` | CASCADE | no |
| `apparatus` | `organization_id` | CASCADE | no |
| `apparatus_component_notes` | `organization_id` | CASCADE | no |
| `apparatus_components` | `organization_id` | CASCADE | no |
| `apparatus_documents` | `organization_id` | CASCADE | no |
| `apparatus_equipment` | `organization_id` | CASCADE | no |
| `apparatus_event_crew_messages` | `organization_id` | CASCADE | no |
| `apparatus_event_seat_calls` | `organization_id` | CASCADE | no |
| `apparatus_event_seat_requests` | `organization_id` | CASCADE | no |
| `apparatus_event_templates` | `organization_id` | CASCADE | no |
| `apparatus_fuel_logs` | `organization_id` | CASCADE | no |
| `apparatus_location_history` | `organization_id` | CASCADE | no |
| `apparatus_maintenance` | `organization_id` | CASCADE | no |
| `apparatus_maintenance_types` | `organization_id` | CASCADE | yes |
| `apparatus_nfpa_compliance` | `organization_id` | CASCADE | no |
| `apparatus_operators` | `organization_id` | CASCADE | no |
| `apparatus_photos` | `organization_id` | CASCADE | no |
| `apparatus_service_providers` | `organization_id` | CASCADE | no |
| `apparatus_status_history` | `organization_id` | CASCADE | no |
| `apparatus_statuses` | `organization_id` | CASCADE | yes |
| `apparatus_types` | `organization_id` | CASCADE | yes |
| `approval_chains` | `organization_id` | CASCADE | no |
| `attendance_waiver_attachments` | `organization_id` | CASCADE | no |
| `attendance_waiver_closing_reminders` | `organization_id` | CASCADE | no |
| `attendance_waiver_decline_reminders` | `organization_id` | CASCADE | no |
| `attendance_waiver_email_sends` | `organization_id` | CASCADE | no |
| `attendance_waiver_request_actions` | `organization_id` | CASCADE | no |
| `attendance_waiver_requests` | `organization_id` | CASCADE | no |
| `ballot_send_jobs` | `organization_id` | CASCADE | no |
| `basic_apparatus` | `organization_id` | CASCADE | no |
| `budget_amendments` | `organization_id` | CASCADE | no |
| `budget_categories` | `organization_id` | CASCADE | no |
| `budget_category_charge_positions` | `organization_id` | CASCADE | no |
| `budget_requests` | `organization_id` | CASCADE | no |
| `budgets` | `organization_id` | CASCADE | no |
| `calendar_sync_mappings` | `organization_id` | CASCADE | no |
| `check_item_deployed_lots` | `organization_id` | CASCADE | no |
| `check_item_truck_stock` | `organization_id` | CASCADE | no |
| `check_requests` | `organization_id` | CASCADE | no |
| `checkout_records` | `organization_id` | CASCADE | no |
| `competency_matrices` | `organization_id` | CASCADE | no |
| `compliance_configs` | `organization_id` | CASCADE | no |
| `compliance_reports` | `organization_id` | CASCADE | no |
| `course_classes` | `organization_id` | CASCADE | no |
| `course_cohort_classes` | `organization_id` | CASCADE | no |
| `course_cohort_members` | `organization_id` | CASCADE | no |
| `course_cohort_missed_classes` | `organization_id` | CASCADE | no |
| `course_cohorts` | `organization_id` | CASCADE | no |
| `crr_activities` | `organization_id` | CASCADE | no |
| `crr_activity_counts` | `organization_id` | CASCADE | no |
| `crr_activity_measures` | `organization_id` | CASCADE | no |
| `crr_activity_members` | `organization_id` | CASCADE | no |
| `crr_activity_tags` | `organization_id` | CASCADE | no |
| `crr_activity_type_tags` | `organization_id` | CASCADE | no |
| `crr_activity_types` | `organization_id` | CASCADE | no |
| `crr_tags` | `organization_id` | CASCADE | no |
| `department_message_recipients` | `organization_id` | CASCADE | no |
| `department_messages` | `organization_id` | CASCADE | no |
| `departure_clearance_items` | `organization_id` | CASCADE | no |
| `departure_clearances` | `organization_id` | CASCADE | no |
| `directory_account_provisions` | `organization_id` | CASCADE | no |
| `document_folders` | `organization_id` | CASCADE | no |
| `documents` | `organization_id` | CASCADE | no |
| `donations` | `organization_id` | CASCADE | no |
| `donors` | `organization_id` | CASCADE | no |
| `driver_exceptions` | `organization_id` | CASCADE | no |
| `dues_payments` | `organization_id` | CASCADE | no |
| `dues_schedules` | `organization_id` | CASCADE | no |
| `elections` | `organization_id` | CASCADE | no |
| `email_template_backups` | `organization_id` | CASCADE | no |
| `email_templates` | `organization_id` | CASCADE | no |
| `equipment_check_bulk_delete_requests` | `organization_id` | CASCADE | no |
| `equipment_check_bulk_requests` | `organization_id` | CASCADE | no |
| `equipment_check_occasions` | `organization_id` | CASCADE | no |
| `equipment_check_template_revisions` | `organization_id` | CASCADE | no |
| `equipment_check_templates` | `organization_id` | CASCADE | no |
| `equipment_kits` | `organization_id` | CASCADE | no |
| `equipment_requests` | `organization_id` | CASCADE | no |
| `evaluation_amendments` | `organization_id` | CASCADE | no |
| `evaluation_deletion_records` | `organization_id` | CASCADE | no |
| `evaluation_documents` | `organization_id` | CASCADE | no |
| `evaluation_parts` | `organization_id` | CASCADE | no |
| `evaluation_periods` | `organization_id` | CASCADE | no |
| `evaluation_signatures` | `organization_id` | CASCADE | no |
| `evaluation_steps` | `organization_id` | CASCADE | no |
| `evaluation_template_versions` | `organization_id` | CASCADE | no |
| `evaluation_templates` | `organization_id` | CASCADE | no |
| `evaluations` | `organization_id` | CASCADE | no |
| `event_apparatus_plans` | `organization_id` | CASCADE | no |
| `event_apparatus_seats` | `organization_id` | CASCADE | no |
| `event_apparatus_units` | `organization_id` | CASCADE | no |
| `event_attendance_petitions` | `organization_id` | CASCADE | no |
| `event_audience_entries` | `organization_id` | CASCADE | no |
| `event_count_reminder_sends` | `organization_id` | CASCADE | no |
| `event_external_attendees` | `organization_id` | CASCADE | no |
| `event_hour_mappings` | `organization_id` | CASCADE | no |
| `event_request_email_templates` | `organization_id` | CASCADE | no |
| `event_request_feedback` | `organization_id` | CASCADE | no |
| `event_requests` | `organization_id` | CASCADE | no |
| `event_rsvps` | `organization_id` | CASCADE | no |
| `event_templates` | `organization_id` | CASCADE | no |
| `events` | `organization_id` | CASCADE | no |
| `evoc_levels` | `organization_id` | CASCADE | yes |
| `expense_reports` | `organization_id` | CASCADE | no |
| `external_agencies` | `organization_id` | CASCADE | no |
| `external_apparatus` | `organization_id` | CASCADE | no |
| `external_category_mappings` | `organization_id` | CASCADE | no |
| `external_course_mappings` | `organization_id` | CASCADE | no |
| `external_shift_hours` | `organization_id` | CASCADE | no |
| `external_training_imports` | `organization_id` | CASCADE | no |
| `external_training_providers` | `organization_id` | CASCADE | no |
| `external_training_sync_logs` | `organization_id` | CASCADE | no |
| `external_user_mappings` | `organization_id` | CASCADE | no |
| `facilities` | `organization_id` | CASCADE | no |
| `facility_access_keys` | `organization_id` | CASCADE | no |
| `facility_capital_projects` | `organization_id` | CASCADE | no |
| `facility_compliance_checklists` | `organization_id` | CASCADE | no |
| `facility_compliance_items` | `organization_id` | CASCADE | no |
| `facility_documents` | `organization_id` | CASCADE | no |
| `facility_emergency_contacts` | `organization_id` | CASCADE | no |
| `facility_inspections` | `organization_id` | CASCADE | no |
| `facility_insurance_policies` | `organization_id` | CASCADE | no |
| `facility_maintenance` | `organization_id` | CASCADE | no |
| `facility_maintenance_types` | `organization_id` | CASCADE | yes |
| `facility_occupants` | `organization_id` | CASCADE | no |
| `facility_photos` | `organization_id` | CASCADE | no |
| `facility_rooms` | `organization_id` | CASCADE | no |
| `facility_shutoff_locations` | `organization_id` | CASCADE | no |
| `facility_statuses` | `organization_id` | CASCADE | yes |
| `facility_systems` | `organization_id` | CASCADE | no |
| `facility_types` | `organization_id` | CASCADE | yes |
| `facility_utility_accounts` | `organization_id` | CASCADE | no |
| `facility_utility_readings` | `organization_id` | CASCADE | no |
| `finance_export_entries` | `organization_id` | CASCADE | no |
| `finance_export_logs` | `organization_id` | CASCADE | no |
| `finance_export_mappings` | `organization_id` | CASCADE | no |
| `finance_qb_chart_accounts` | `organization_id` | CASCADE | no |
| `fiscal_years` | `organization_id` | CASCADE | no |
| `form_integrations` | `organization_id` | CASCADE | no |
| `form_submissions` | `organization_id` | CASCADE | no |
| `forms` | `organization_id` | CASCADE | no |
| `fundraising_campaigns` | `organization_id` | CASCADE | no |
| `fundraising_events` | `organization_id` | CASCADE | no |
| `grant_applications` | `organization_id` | CASCADE | no |
| `grant_cover_approvals` | `organization_id` | CASCADE | no |
| `grant_opportunities` | `organization_id` | CASCADE | no |
| `historical_imports` | `organization_id` | CASCADE | no |
| `historical_member_relations` | `organization_id` | CASCADE | no |
| `historical_members` | `organization_id` | CASCADE | no |
| `historical_staffing_files` | `organization_id` | CASCADE | no |
| `history_albums` | `organization_id` | CASCADE | no |
| `history_apparatus` | `organization_id` | CASCADE | no |
| `history_apparatus_types` | `organization_id` | CASCADE | no |
| `history_articles` | `organization_id` | CASCADE | no |
| `history_clearance_requests` | `organization_id` | CASCADE | no |
| `history_clearance_steps` | `organization_id` | CASCADE | no |
| `history_document_types` | `organization_id` | CASCADE | no |
| `history_documents` | `organization_id` | CASCADE | no |
| `history_event_types` | `organization_id` | CASCADE | no |
| `history_events` | `organization_id` | CASCADE | no |
| `history_import_title_mappings` | `organization_id` | CASCADE | no |
| `history_imports` | `organization_id` | CASCADE | no |
| `history_media` | `organization_id` | CASCADE | no |
| `history_public_settings` | `organization_id` | CASCADE | no |
| `history_record_redirects` | `organization_id` | CASCADE | no |
| `history_revisions` | `organization_id` | CASCADE | no |
| `history_sources` | `organization_id` | CASCADE | no |
| `history_stations` | `organization_id` | CASCADE | no |
| `history_term_reviews` | `organization_id` | CASCADE | no |
| `history_titles` | `organization_id` | CASCADE | no |
| `history_tracked_positions` | `organization_id` | CASCADE | no |
| `imported_signup_reviews` | `organization_id` | CASCADE | no |
| `imported_source_records` | `organization_id` | CASCADE | no |
| `instructor_qualifications` | `organization_id` | CASCADE | no |
| `integration_sync_logs` | `organization_id` | CASCADE | no |
| `inventory_categories` | `organization_id` | CASCADE | no |
| `inventory_impact_plans` | `organization_id` | CASCADE | no |
| `inventory_item_pins` | `organization_id` | CASCADE | no |
| `inventory_items` | `organization_id` | CASCADE | no |
| `inventory_label_prints` | `organization_id` | CASCADE | no |
| `inventory_lot_recalls` | `organization_id` | CASCADE | no |
| `inventory_lots` | `organization_id` | CASCADE | no |
| `inventory_nfc_audit_digests` | `organization_id` | CASCADE | no |
| `inventory_nfc_audit_items` | `organization_id` | CASCADE | no |
| `inventory_nfc_audits` | `organization_id` | CASCADE | no |
| `inventory_nfc_scans` | `organization_id` | CASCADE | no |
| `inventory_nfc_tags` | `organization_id` | CASCADE | no |
| `inventory_notification_queue` | `organization_id` | CASCADE | no |
| `inventory_stock_movements` | `organization_id` | CASCADE | no |
| `inventory_stock_requests` | `organization_id` | CASCADE | no |
| `inventory_vendor_contacts` | `organization_id` | CASCADE | no |
| `inventory_vendors` | `organization_id` | CASCADE | no |
| `inventory_write_offs` | `organization_id` | CASCADE | no |
| `ip_exceptions` | `organization_id` | CASCADE | no |
| `issuance_allowances` | `organization_id` | CASCADE | no |
| `item_assignments` | `organization_id` | CASCADE | no |
| `item_issuances` | `organization_id` | CASCADE | no |
| `item_variant_groups` | `organization_id` | CASCADE | no |
| `knowledge_question_banks` | `organization_id` | CASCADE | no |
| `knowledge_test_attempt_requirements` | `organization_id` | CASCADE | no |
| `knowledge_test_attempts` | `organization_id` | CASCADE | no |
| `knowledge_test_bank_links` | `organization_id` | CASCADE | no |
| `knowledge_test_draw_rules` | `organization_id` | CASCADE | no |
| `knowledge_test_evidence` | `organization_id` | CASCADE | no |
| `knowledge_test_evidence_reservations` | `organization_id` | CASCADE | no |
| `knowledge_test_questions` | `organization_id` | CASCADE | no |
| `knowledge_test_requirement_links` | `organization_id` | CASCADE | no |
| `knowledge_test_retake_unlocks` | `organization_id` | CASCADE | no |
| `knowledge_test_scenarios` | `organization_id` | CASCADE | no |
| `knowledge_tests` | `organization_id` | CASCADE | no |
| `knowledge_topic_categories` | `organization_id` | CASCADE | no |
| `label_printers` | `organization_id` | CASCADE | no |
| `leave_approver_covers` | `organization_id` | CASCADE | no |
| `leave_notice_sends` | `organization_id` | CASCADE | no |
| `leave_request_messages` | `organization_id` | CASCADE | no |
| `leave_request_votes` | `organization_id` | CASCADE | no |
| `leave_requests` | `organization_id` | CASCADE | no |
| `legal_document_revisions` | `organization_id` | CASCADE | no |
| `locations` | `organization_id` | CASCADE | no |
| `maintenance_records` | `organization_id` | CASCADE | no |
| `manual_ballot_attestations` | `organization_id` | CASCADE | no |
| `manual_ballot_batches` | `organization_id` | CASCADE | no |
| `mcp_oauth_authorizations` | `organization_id` | CASCADE | no |
| `mcp_oauth_clients` | `organization_id` | CASCADE | no |
| `mcp_oauth_grants` | `organization_id` | CASCADE | no |
| `mcp_service_keys` | `organization_id` | CASCADE | no |
| `medical_clearance_digest_sends` | `organization_id` | CASCADE | no |
| `meeting_action_items` | `organization_id` | CASCADE | no |
| `meeting_attendees` | `organization_id` | CASCADE | no |
| `meeting_minutes` | `organization_id` | CASCADE | no |
| `meetings` | `organization_id` | CASCADE | no |
| `member_competencies` | `organization_id` | CASCADE | no |
| `member_dues` | `organization_id` | CASCADE | no |
| `member_leaves_of_absence` | `organization_id` | CASCADE | no |
| `member_position_terms` | `organization_id` | CASCADE | no |
| `member_qualifications` | `organization_id` | CASCADE | no |
| `member_rank_terms` | `organization_id` | CASCADE | no |
| `member_service_periods` | `organization_id` | CASCADE | no |
| `member_size_preferences` | `organization_id` | CASCADE | no |
| `member_supervisor_assignments` | `organization_id` | CASCADE | no |
| `membership_pipelines` | `organization_id` | CASCADE | no |
| `membership_tier_deferrals` | `organization_id` | CASCADE | no |
| `message_history` | `organization_id` | CASCADE | yes |
| `minutes_attachments` | `organization_id` | CASCADE | no |
| `minutes_closed_sessions` | `organization_id` | CASCADE | no |
| `minutes_election_results` | `organization_id` | CASCADE | no |
| `minutes_public_copies` | `organization_id` | CASCADE | no |
| `minutes_revisions` | `organization_id` | CASCADE | no |
| `minutes_signatures` | `organization_id` | CASCADE | no |
| `minutes_suggestions` | `organization_id` | CASCADE | no |
| `minutes_templates` | `organization_id` | CASCADE | no |
| `monthly_training_email_sends` | `organization_id` | CASCADE | no |
| `multi_agency_trainings` | `organization_id` | CASCADE | no |
| `nfc_card_taps` | `organization_id` | CASCADE | no |
| `nfc_tags` | `organization_id` | CASCADE | no |
| `nfpa_exposure_records` | `organization_id` | CASCADE | no |
| `nfpa_inspection_details` | `organization_id` | CASCADE | no |
| `nfpa_item_compliance` | `organization_id` | CASCADE | no |
| `notification_logs` | `organization_id` | CASCADE | no |
| `notification_rules` | `organization_id` | CASCADE | no |
| `open_swap_notices` | `organization_id` | CASCADE | no |
| `operational_ranks` | `organization_id` | CASCADE | no |
| `org_call_responses` | `organization_id` | CASCADE | no |
| `org_calls` | `organization_id` | CASCADE | no |
| `org_chart_nodes` | `organization_id` | CASCADE | no |
| `organization_locks` | `organization_id` | CASCADE | no |
| `organization_officers` | `organization_id` | CASCADE | no |
| `organization_qualifications` | `organization_id` | CASCADE | no |
| `outreach_goals` | `organization_id` | CASCADE | no |
| `outside_conflicts` | `organization_id` | CASCADE | no |
| `outside_database_pulls` | `organization_id` | CASCADE | no |
| `outside_event_links` | `organization_id` | CASCADE | no |
| `outside_source_rows` | `organization_id` | CASCADE | no |
| `pending_file_deletions` | `organization_id` | CASCADE | no |
| `pledges` | `organization_id` | CASCADE | no |
| `positions` | `organization_id` | CASCADE | no |
| `program_enrollments` | `organization_id` | CASCADE | no |
| `property_return_reminders` | `organization_id` | CASCADE | no |
| `prospect_assignments` | `organization_id` | CASCADE | no |
| `prospect_form_requests` | `organization_id` | CASCADE | no |
| `prospective_members` | `organization_id` | CASCADE | no |
| `prospects` | `organization_id` | CASCADE | no |
| `public_portal_access_log` | `organization_id` | CASCADE | yes |
| `public_portal_api_keys` | `organization_id` | CASCADE | no |
| `public_portal_config` | `organization_id` | CASCADE | no |
| `public_portal_data_whitelist` | `organization_id` | CASCADE | no |
| `public_site_photos` | `organization_id` | CASCADE | no |
| `public_site_posts` | `organization_id` | CASCADE | no |
| `public_site_settings` | `organization_id` | CASCADE | no |
| `purchase_requests` | `organization_id` | CASCADE | no |
| `push_subscriptions` | `organization_id` | CASCADE | no |
| `quickbooks_connections` | `organization_id` | CASCADE | no |
| `quickbooks_postings` | `organization_id` | CASCADE | no |
| `recertification_pathways` | `organization_id` | CASCADE | no |
| `reimbursement_request_payouts` | `organization_id` | CASCADE | no |
| `reimbursement_request_repayments` | `organization_id` | CASCADE | no |
| `reimbursement_request_types` | `organization_id` | CASCADE | no |
| `reimbursement_requests` | `organization_id` | CASCADE | no |
| `renewal_tasks` | `organization_id` | CASCADE | no |
| `reorder_receipts` | `organization_id` | CASCADE | no |
| `reorder_requests` | `organization_id` | CASCADE | no |
| `return_requests` | `organization_id` | CASCADE | no |
| `rolling_requirement_last_met` | `organization_id` | CASCADE | no |
| `saved_ballot_templates` | `organization_id` | CASCADE | no |
| `saved_reports` | `organization_id` | CASCADE | no |
| `scheduled_emails` | `organization_id` | CASCADE | no |
| `scheduling_module_configs` | `organization_id` | CASCADE | no |
| `screening_appointment_reminder_sends` | `organization_id` | CASCADE | no |
| `screening_awaiting_reminder_sends` | `organization_id` | CASCADE | no |
| `screening_charges` | `organization_id` | CASCADE | no |
| `screening_info_pages` | `organization_id` | CASCADE | no |
| `screening_invoices` | `organization_id` | CASCADE | no |
| `screening_records` | `organization_id` | CASCADE | no |
| `screening_reminder_sends` | `organization_id` | CASCADE | no |
| `screening_requirements` | `organization_id` | CASCADE | no |
| `screening_schedule_notices` | `organization_id` | CASCADE | no |
| `self_report_configs` | `organization_id` | CASCADE | no |
| `shift_assignments` | `organization_id` | CASCADE | no |
| `shift_calls` | `organization_id` | CASCADE | no |
| `shift_completion_reports` | `organization_id` | CASCADE | no |
| `shift_equipment_checks` | `organization_id` | CASCADE | no |
| `shift_evaluation_links` | `organization_id` | CASCADE | no |
| `shift_evaluation_templates` | `organization_id` | CASCADE | no |
| `shift_evaluation_versions` | `organization_id` | CASCADE | no |
| `shift_evaluations` | `organization_id` | CASCADE | no |
| `shift_history_import_mappings` | `organization_id` | CASCADE | no |
| `shift_history_imports` | `organization_id` | CASCADE | no |
| `shift_pattern_occurrences` | `organization_id` | CASCADE | no |
| `shift_patterns` | `organization_id` | CASCADE | no |
| `shift_pre_work_sessions` | `organization_id` | CASCADE | no |
| `shift_swap_requests` | `organization_id` | CASCADE | no |
| `shift_template_equipment_checks` | `organization_id` | CASCADE | no |
| `shift_templates` | `organization_id` | CASCADE | no |
| `shift_time_off` | `organization_id` | CASCADE | no |
| `shift_waitlist_entries` | `organization_id` | CASCADE | no |
| `shifts` | `organization_id` | CASCADE | no |
| `short_link_clicks` | `organization_id` | CASCADE | no |
| `short_links` | `organization_id` | CASCADE | no |
| `skill_checkoffs` | `organization_id` | CASCADE | no |
| `skill_evaluations` | `organization_id` | CASCADE | no |
| `skill_templates` | `organization_id` | CASCADE | no |
| `skill_tests` | `organization_id` | CASCADE | no |
| `staffing_holds` | `organization_id` | CASCADE | no |
| `standing_shift_claims` | `organization_id` | CASCADE | no |
| `stations` | `organization_id` | CASCADE | no |
| `storage_areas` | `organization_id` | CASCADE | no |
| `store_order_events` | `organization_id` | CASCADE | no |
| `store_order_items` | `organization_id` | CASCADE | no |
| `store_order_windows` | `organization_id` | CASCADE | no |
| `store_orders` | `organization_id` | CASCADE | no |
| `store_payment_events` | `organization_id` | CASCADE | no |
| `store_product_images` | `organization_id` | CASCADE | no |
| `store_product_variants` | `organization_id` | CASCADE | no |
| `store_products` | `organization_id` | CASCADE | no |
| `store_settings` | `organization_id` | CASCADE | no |
| `store_window_products` | `organization_id` | CASCADE | no |
| `stored_file_scans` | `organization_id` | CASCADE | no |
| `suggestion_attachments` | `organization_id` | CASCADE | no |
| `suggestion_box_reviewers` | `organization_id` | CASCADE | no |
| `suggestion_box_watchers` | `organization_id` | CASCADE | no |
| `suggestion_boxes` | `organization_id` | CASCADE | no |
| `suggestion_forwards` | `organization_id` | CASCADE | no |
| `suggestion_messages` | `organization_id` | CASCADE | no |
| `suggestion_status_events` | `organization_id` | CASCADE | no |
| `suggestion_votes` | `organization_id` | CASCADE | no |
| `suggestions` | `organization_id` | CASCADE | no |
| `template_change_logs` | `organization_id` | CASCADE | no |
| `testing_checklist_entries` | `organization_id` | CASCADE | no |
| `testing_runs` | `organization_id` | CASCADE | no |
| `training_approvals` | `organization_id` | CASCADE | no |
| `training_categories` | `organization_id` | CASCADE | no |
| `training_course_links` | `organization_id` | CASCADE | no |
| `training_courses` | `organization_id` | CASCADE | no |
| `training_credit_duplicate_flags` | `organization_id` | CASCADE | no |
| `training_effectiveness_evaluations` | `organization_id` | CASCADE | no |
| `training_module_configs` | `organization_id` | CASCADE | no |
| `training_programs` | `organization_id` | CASCADE | no |
| `training_records` | `organization_id` | CASCADE | no |
| `training_requirement_overrides` | `organization_id` | CASCADE | no |
| `training_requirements` | `organization_id` | CASCADE | no |
| `training_session_requirements` | `organization_id` | CASCADE | no |
| `training_sessions` | `organization_id` | CASCADE | no |
| `training_submissions` | `organization_id` | CASCADE | no |
| `training_unmet_since` | `organization_id` | CASCADE | no |
| `training_waivers` | `organization_id` | CASCADE | no |
| `user_consents` | `organization_id` | CASCADE | no |
| `user_passkeys` | `organization_id` | CASCADE | no |
| `users` | `organization_id` | CASCADE | no |
| `voting_tokens` | `organization_id` | CASCADE | no |
| `weather_alerts` | `organization_id` | CASCADE | no |
| `xapi_statements` | `organization_id` | CASCADE | no |
| `youth_firesetter_cases` | `organization_id` | CASCADE | no |
| `youth_firesetter_sessions` | `organization_id` | CASCADE | no |
| `zeffy_campaign_links` | `organization_id` | CASCADE | no |
| `zeffy_payments` | `organization_id` | CASCADE | no |

### → `events` (27 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `admin_hours_entries` | `source_event_id` | SET NULL | yes |
| `apparatus_event_crew_messages` | `event_id` | CASCADE | no |
| `apparatus_event_seat_requests` | `event_id` | CASCADE | no |
| `attendance_waiver_decline_reminders` | `event_id` | CASCADE | no |
| `attendance_waiver_requests` | `event_id` | SET NULL | yes |
| `course_cohort_classes` | `event_id` | SET NULL | yes |
| `crr_activities` | `event_id` | SET NULL | yes |
| `elections` | `event_id` | SET NULL | yes |
| `event_apparatus_plans` | `event_id` | CASCADE | no |
| `event_apparatus_seats` | `event_id` | CASCADE | no |
| `event_apparatus_units` | `event_id` | CASCADE | no |
| `event_attendance_petitions` | `event_id` | CASCADE | no |
| `event_audience_entries` | `event_id` | CASCADE | no |
| `event_external_attendees` | `event_id` | CASCADE | no |
| `event_requests` | `event_id` | SET NULL | yes |
| `event_rsvps` | `event_id` | CASCADE | no |
| `events` | `recurrence_parent_id` | RESTRICT | yes |
| `fundraising_events` | `event_id` | SET NULL | yes |
| `imported_signup_reviews` | `event_id` | CASCADE | yes |
| `meeting_minutes` | `event_id` | SET NULL | yes |
| `meetings` | `event_id` | SET NULL | yes |
| `outside_event_links` | `event_id` | SET NULL | yes |
| `prospect_event_links` | `event_id` | CASCADE | no |
| `rsvp_history` | `event_id` | CASCADE | no |
| `training_approvals` | `event_id` | CASCADE | no |
| `training_records` | `source_event_id` | SET NULL | yes |
| `training_sessions` | `event_id` | CASCADE | no |

### → `inventory_items` (24 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `check_item_deployed_lots` | `inventory_item_id` | SET NULL | yes |
| `check_template_items` | `inventory_item_id` | SET NULL | yes |
| `checkout_records` | `item_id` | CASCADE | no |
| `departure_clearance_items` | `item_id` | SET NULL | yes |
| `equipment_kit_items` | `item_id` | SET NULL | yes |
| `equipment_requests` | `item_id` | SET NULL | yes |
| `inventory_item_pins` | `item_id` | CASCADE | no |
| `inventory_label_prints` | `item_id` | CASCADE | no |
| `inventory_lot_recalls` | `inventory_item_id` | CASCADE | no |
| `inventory_lots` | `inventory_item_id` | CASCADE | no |
| `inventory_nfc_audit_items` | `item_id` | SET NULL | yes |
| `inventory_nfc_scans` | `item_id` | CASCADE | no |
| `inventory_nfc_tags` | `item_id` | CASCADE | yes |
| `inventory_notification_queue` | `item_id` | SET NULL | yes |
| `inventory_stock_movements` | `item_id` | CASCADE | no |
| `inventory_write_offs` | `item_id` | SET NULL | yes |
| `item_assignments` | `item_id` | CASCADE | no |
| `item_issuances` | `item_id` | CASCADE | no |
| `maintenance_records` | `item_id` | CASCADE | no |
| `nfpa_exposure_records` | `item_id` | CASCADE | no |
| `nfpa_item_compliance` | `item_id` | CASCADE | no |
| `reorder_requests` | `item_id` | SET NULL | yes |
| `return_requests` | `item_id` | CASCADE | no |
| `store_products` | `inventory_item_id` | SET NULL | yes |

### → `apparatus` (20 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `apparatus_component_notes` | `apparatus_id` | CASCADE | no |
| `apparatus_components` | `apparatus_id` | CASCADE | no |
| `apparatus_documents` | `apparatus_id` | CASCADE | no |
| `apparatus_equipment` | `apparatus_id` | CASCADE | no |
| `apparatus_event_template_units` | `apparatus_id` | CASCADE | no |
| `apparatus_fuel_logs` | `apparatus_id` | CASCADE | no |
| `apparatus_location_history` | `apparatus_id` | CASCADE | no |
| `apparatus_maintenance` | `apparatus_id` | CASCADE | no |
| `apparatus_nfpa_compliance` | `apparatus_id` | CASCADE | no |
| `apparatus_operators` | `apparatus_id` | CASCADE | no |
| `apparatus_photos` | `apparatus_id` | CASCADE | no |
| `apparatus_status_history` | `apparatus_id` | CASCADE | no |
| `driver_exceptions` | `apparatus_id` | CASCADE | yes |
| `equipment_check_templates` | `apparatus_id` | CASCADE | yes |
| `event_apparatus_units` | `apparatus_id` | CASCADE | no |
| `history_apparatus` | `fleet_apparatus_id` | SET NULL | yes |
| `purchase_requests` | `apparatus_id` | SET NULL | yes |
| `skill_checkoffs` | `apparatus_id` | SET NULL | yes |
| `training_records` | `apparatus_id` | SET NULL | yes |
| `training_sessions` | `apparatus_id` | SET NULL | yes |

### → `facilities` (19 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `budget_requests` | `station_id` | SET NULL | yes |
| `budgets` | `station_id` | SET NULL | yes |
| `facility_access_keys` | `facility_id` | CASCADE | no |
| `facility_capital_projects` | `facility_id` | CASCADE | no |
| `facility_compliance_checklists` | `facility_id` | CASCADE | no |
| `facility_documents` | `facility_id` | CASCADE | no |
| `facility_emergency_contacts` | `facility_id` | CASCADE | no |
| `facility_inspections` | `facility_id` | CASCADE | no |
| `facility_insurance_policies` | `facility_id` | CASCADE | no |
| `facility_maintenance` | `facility_id` | CASCADE | no |
| `facility_occupants` | `facility_id` | CASCADE | no |
| `facility_photos` | `facility_id` | CASCADE | no |
| `facility_rooms` | `facility_id` | CASCADE | no |
| `facility_shutoff_locations` | `facility_id` | CASCADE | no |
| `facility_systems` | `facility_id` | CASCADE | no |
| `facility_utility_accounts` | `facility_id` | CASCADE | no |
| `history_stations` | `facility_id` | SET NULL | yes |
| `locations` | `facility_id` | SET NULL | yes |
| `purchase_requests` | `facility_id` | SET NULL | yes |

### → `shifts` (17 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `equipment_check_occasions` | `shift_id` | CASCADE | no |
| `event_requests` | `staffing_shift_id` | SET NULL | yes |
| `events` | `staffing_shift_id` | SET NULL | yes |
| `open_swap_notices` | `offering_shift_id` | CASCADE | no |
| `org_call_responses` | `shift_id` | SET NULL | yes |
| `shift_assignments` | `shift_id` | CASCADE | no |
| `shift_attendance` | `shift_id` | CASCADE | no |
| `shift_calls` | `shift_id` | CASCADE | no |
| `shift_completion_reports` | `shift_id` | SET NULL | yes |
| `shift_equipment_checks` | `shift_id` | SET NULL | yes |
| `shift_evaluations` | `shift_id` | SET NULL | yes |
| `shift_pattern_occurrences` | `shift_id` | SET NULL | yes |
| `shift_pre_work_sessions` | `shift_id` | CASCADE | no |
| `shift_swap_requests` | `offering_shift_id` | CASCADE | no |
| `shift_swap_requests` | `requesting_shift_id` | SET NULL | yes |
| `shift_waitlist_entries` | `shift_id` | CASCADE | no |
| `training_submissions` | `shift_id` | SET NULL | yes |

### → `locations` (15 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `apparatus` | `current_location_id` | RESTRICT | yes |
| `apparatus` | `primary_station_id` | RESTRICT | yes |
| `apparatus_location_history` | `location_id` | RESTRICT | no |
| `course_classes` | `location_id` | RESTRICT | yes |
| `course_cohort_classes` | `location_id` | RESTRICT | yes |
| `course_cohorts` | `location_id` | RESTRICT | yes |
| `event_requests` | `event_location_id` | RESTRICT | yes |
| `event_templates` | `default_location_id` | RESTRICT | yes |
| `events` | `location_id` | RESTRICT | yes |
| `inventory_items` | `location_id` | SET NULL | yes |
| `meetings` | `location_id` | RESTRICT | yes |
| `nfc_card_taps` | `location_id` | SET NULL | yes |
| `stations` | `location_id` | SET NULL | yes |
| `storage_areas` | `location_id` | SET NULL | yes |
| `training_records` | `location_id` | RESTRICT | yes |

### → `positions` (15 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `budget_categories` | `owner_position_id` | SET NULL | yes |
| `budget_category_charge_positions` | `position_id` | CASCADE | no |
| `budget_requests` | `owner_position_id` | SET NULL | yes |
| `budgets` | `owner_position_id` | SET NULL | yes |
| `event_audience_entries` | `position_id` | CASCADE | yes |
| `history_clearance_steps` | `position_id` | SET NULL | yes |
| `history_tracked_positions` | `position_id` | CASCADE | yes |
| `issuance_allowances` | `role_id` | CASCADE | yes |
| `member_position_terms` | `position_id` | SET NULL | yes |
| `org_chart_nodes` | `position_id` | SET NULL | yes |
| `prospective_members` | `target_role_id` | SET NULL | yes |
| `suggestion_box_reviewers` | `position_id` | CASCADE | yes |
| `suggestion_box_watchers` | `position_id` | CASCADE | yes |
| `suggestion_forwards` | `position_id` | CASCADE | yes |
| `user_positions` | `position_id` | CASCADE | no |

### → `training_requirements` (14 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `course_classes` | `requirement_id` | SET NULL | yes |
| `course_cohort_classes` | `requirement_id` | SET NULL | yes |
| `knowledge_test_attempt_requirements` | `requirement_id` | CASCADE | no |
| `knowledge_test_requirement_links` | `requirement_id` | CASCADE | no |
| `program_requirements` | `requirement_id` | CASCADE | no |
| `recertification_pathways` | `source_requirement_id` | CASCADE | yes |
| `requirement_progress` | `requirement_id` | CASCADE | no |
| `rolling_requirement_last_met` | `requirement_id` | CASCADE | no |
| `skill_templates` | `requirement_id` | SET NULL | yes |
| `skill_tests` | `requirement_id` | SET NULL | yes |
| `training_requirement_overrides` | `requirement_id` | CASCADE | no |
| `training_session_requirements` | `requirement_id` | CASCADE | no |
| `training_sessions` | `requirement_id` | SET NULL | yes |
| `training_unmet_since` | `requirement_id` | CASCADE | no |

### → `training_courses` (13 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `course_classes` | `class_course_id` | CASCADE | no |
| `course_classes` | `course_id` | CASCADE | no |
| `course_cohort_classes` | `class_course_id` | SET NULL | yes |
| `course_cohorts` | `course_id` | CASCADE | no |
| `external_course_mappings` | `internal_course_id` | SET NULL | yes |
| `instructor_qualifications` | `course_id` | CASCADE | yes |
| `program_milestone_items` | `course_id` | CASCADE | yes |
| `recertification_pathways` | `assessment_course_id` | SET NULL | yes |
| `reimbursement_request_types` | `training_course_id` | SET NULL | yes |
| `training_course_links` | `course_id` | SET NULL | yes |
| `training_effectiveness_evaluations` | `course_id` | SET NULL | yes |
| `training_records` | `course_id` | SET NULL | yes |
| `training_sessions` | `course_id` | SET NULL | yes |

### → `training_records` (12 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `course_cohort_missed_classes` | `training_record_id` | SET NULL | yes |
| `external_training_imports` | `training_record_id` | SET NULL | yes |
| `multi_agency_trainings` | `training_record_id` | SET NULL | yes |
| `reimbursement_requests` | `training_record_id` | SET NULL | yes |
| `renewal_tasks` | `new_record_id` | SET NULL | yes |
| `renewal_tasks` | `training_record_id` | SET NULL | yes |
| `training_course_link_records` | `record_id` | CASCADE | no |
| `training_credit_duplicate_flags` | `event_record_id` | CASCADE | no |
| `training_credit_duplicate_flags` | `other_record_id` | CASCADE | no |
| `training_effectiveness_evaluations` | `training_record_id` | CASCADE | yes |
| `training_submissions` | `training_record_id` | SET NULL | yes |
| `xapi_statements` | `training_record_id` | SET NULL | yes |

### → `meeting_minutes` (11 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `meeting_minutes` | `adopting_minutes_id` | SET NULL | yes |
| `meeting_motions` | `minutes_id` | CASCADE | no |
| `meeting_motions` | `previous_minutes_id` | SET NULL | yes |
| `minutes_action_items` | `minutes_id` | CASCADE | no |
| `minutes_attachments` | `minutes_id` | CASCADE | no |
| `minutes_closed_sessions` | `minutes_id` | CASCADE | no |
| `minutes_election_results` | `minutes_id` | CASCADE | no |
| `minutes_public_copies` | `minutes_id` | CASCADE | no |
| `minutes_revisions` | `minutes_id` | CASCADE | no |
| `minutes_signatures` | `minutes_id` | CASCADE | no |
| `minutes_suggestions` | `minutes_id` | CASCADE | no |

### → `prospective_members` (11 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `event_external_attendees` | `prospect_id` | SET NULL | yes |
| `prospect_activity_log` | `prospect_id` | CASCADE | no |
| `prospect_assignments` | `prospect_id` | CASCADE | no |
| `prospect_documents` | `prospect_id` | CASCADE | no |
| `prospect_election_packages` | `prospect_id` | CASCADE | no |
| `prospect_event_links` | `prospect_id` | CASCADE | no |
| `prospect_form_requests` | `prospect_id` | CASCADE | no |
| `prospect_interviews` | `prospect_id` | CASCADE | no |
| `prospect_references` | `prospect_id` | CASCADE | no |
| `prospect_step_progress` | `prospect_id` | CASCADE | no |
| `screening_records` | `prospect_id` | CASCADE | yes |

### → `budgets` (9 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `budget_amendments` | `budget_id` | CASCADE | no |
| `budget_requests` | `budget_id` | SET NULL | yes |
| `check_requests` | `budget_id` | SET NULL | yes |
| `check_requests` | `cover_budget_id` | RESTRICT | yes |
| `expense_line_items` | `budget_id` | SET NULL | yes |
| `grant_cover_approvals` | `cover_budget_id` | RESTRICT | no |
| `purchase_requests` | `budget_id` | SET NULL | yes |
| `purchase_requests` | `cover_budget_id` | RESTRICT | yes |
| `reimbursement_requests` | `budget_id` | SET NULL | yes |

### → `elections` (9 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `ballot_send_jobs` | `election_id` | CASCADE | no |
| `candidates` | `election_id` | CASCADE | no |
| `elections` | `parent_election_id` | RESTRICT | yes |
| `manual_ballot_batches` | `election_id` | CASCADE | no |
| `meeting_motions` | `election_id` | SET NULL | yes |
| `minutes_election_results` | `election_id` | SET NULL | yes |
| `prospect_election_packages` | `election_id` | SET NULL | yes |
| `votes` | `election_id` | CASCADE | no |
| `voting_tokens` | `election_id` | CASCADE | no |

### → `history_media` (9 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `history_album_items` | `media_id` | CASCADE | no |
| `history_albums` | `cover_media_id` | SET NULL | yes |
| `history_article_blocks` | `media_id` | SET NULL | yes |
| `history_articles` | `cover_media_id` | SET NULL | yes |
| `history_event_media` | `media_id` | CASCADE | no |
| `history_media_apparatus_tags` | `media_id` | CASCADE | no |
| `history_media_files` | `media_id` | CASCADE | no |
| `history_media_station_tags` | `media_id` | CASCADE | no |
| `history_media_tags` | `media_id` | CASCADE | no |

### → `training_categories` (9 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `course_classes` | `category_id` | SET NULL | yes |
| `course_cohort_classes` | `category_id` | SET NULL | yes |
| `external_category_mappings` | `internal_category_id` | SET NULL | yes |
| `external_training_providers` | `default_category_id` | SET NULL | yes |
| `instructor_qualifications` | `category_id` | CASCADE | yes |
| `training_categories` | `parent_category_id` | SET NULL | yes |
| `training_records` | `category_id` | SET NULL | yes |
| `training_sessions` | `category_id` | SET NULL | yes |
| `training_submissions` | `category_id` | SET NULL | yes |

### → `training_programs` (9 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `course_cohorts` | `program_id` | SET NULL | yes |
| `evoc_levels` | `training_program_id` | SET NULL | yes |
| `program_enrollments` | `program_id` | CASCADE | no |
| `program_milestones` | `program_id` | CASCADE | no |
| `program_phases` | `program_id` | CASCADE | no |
| `program_requirements` | `program_id` | CASCADE | no |
| `shift_assignments` | `training_program_id` | SET NULL | yes |
| `training_courses` | `program_id` | SET NULL | yes |
| `training_sessions` | `program_id` | SET NULL | yes |

### → `finance_export_logs` (8 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `advance_returns` | `qb_export_log_id` | SET NULL | yes |
| `check_requests` | `qb_export_log_id` | SET NULL | yes |
| `check_requests` | `qb_void_export_log_id` | SET NULL | yes |
| `dues_payments` | `qb_export_log_id` | SET NULL | yes |
| `dues_payments` | `qb_reversal_export_log_id` | SET NULL | yes |
| `expense_reports` | `qb_export_log_id` | SET NULL | yes |
| `finance_export_entries` | `export_log_id` | CASCADE | no |
| `purchase_requests` | `qb_export_log_id` | SET NULL | yes |

### → `fundraising_campaigns` (8 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `check_requests` | `fund_campaign_id` | SET NULL | yes |
| `donations` | `campaign_id` | SET NULL | yes |
| `expense_line_items` | `fund_campaign_id` | SET NULL | yes |
| `fundraising_events` | `campaign_id` | CASCADE | yes |
| `grant_applications` | `linked_campaign_id` | SET NULL | yes |
| `pledges` | `campaign_id` | SET NULL | yes |
| `purchase_requests` | `fund_campaign_id` | SET NULL | yes |
| `zeffy_campaign_links` | `fundraising_campaign_id` | SET NULL | yes |

### → `historical_members` (8 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `historical_member_relations` | `member_id` | CASCADE | no |
| `historical_member_relations` | `related_member_id` | CASCADE | no |
| `historical_member_service_periods` | `member_id` | CASCADE | no |
| `history_article_members` | `member_id` | CASCADE | no |
| `history_document_tags` | `member_id` | CASCADE | no |
| `history_event_members` | `member_id` | CASCADE | no |
| `history_import_rows` | `target_member_id` | SET NULL | yes |
| `history_media_tags` | `member_id` | CASCADE | no |

### → `knowledge_tests` (8 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `knowledge_test_attempts` | `test_id` | CASCADE | no |
| `knowledge_test_bank_links` | `test_id` | CASCADE | no |
| `knowledge_test_draw_rules` | `test_id` | CASCADE | no |
| `knowledge_test_questions` | `test_id` | CASCADE | yes |
| `knowledge_test_requirement_links` | `test_id` | CASCADE | no |
| `knowledge_test_retake_unlocks` | `test_id` | CASCADE | no |
| `knowledge_test_scenarios` | `test_id` | CASCADE | yes |
| `program_milestone_items` | `knowledge_test_id` | CASCADE | yes |

### → `documents` (7 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `apparatus_documents` | `document_id` | CASCADE | yes |
| `apparatus_photos` | `document_id` | CASCADE | yes |
| `check_requests` | `receipt_document_id` | SET NULL | yes |
| `expense_line_items` | `receipt_document_id` | SET NULL | yes |
| `history_documents` | `document_id` | CASCADE | no |
| `purchase_requests` | `receipt_document_id` | SET NULL | yes |
| `reimbursement_request_documents` | `document_id` | CASCADE | no |

### → `external_training_providers` (7 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `external_category_mappings` | `provider_id` | CASCADE | no |
| `external_course_mappings` | `provider_id` | CASCADE | no |
| `external_training_imports` | `provider_id` | CASCADE | no |
| `external_training_sync_logs` | `provider_id` | CASCADE | no |
| `external_user_mappings` | `provider_id` | CASCADE | no |
| `training_records` | `external_provider_id` | SET NULL | yes |
| `xapi_statements` | `source_provider_id` | SET NULL | yes |

### → `fiscal_years` (7 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `budget_requests` | `fiscal_year_id` | CASCADE | no |
| `budgets` | `fiscal_year_id` | CASCADE | no |
| `check_requests` | `fiscal_year_id` | CASCADE | no |
| `dues_schedules` | `fiscal_year_id` | SET NULL | yes |
| `expense_reports` | `fiscal_year_id` | CASCADE | no |
| `purchase_requests` | `fiscal_year_id` | CASCADE | no |
| `reimbursement_requests` | `fiscal_year_id` | CASCADE | no |

### → `forms` (7 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `event_request_feedback` | `form_id` | SET NULL | yes |
| `form_fields` | `form_id` | CASCADE | no |
| `form_integrations` | `form_id` | CASCADE | no |
| `form_submissions` | `form_id` | CASCADE | no |
| `prospect_form_requests` | `form_id` | SET NULL | yes |
| `public_site_settings` | `join_form_id` | SET NULL | yes |
| `public_site_settings` | `program_request_form_id` | SET NULL | yes |

### → `historical_imports` (7 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `historical_import_rows` | `import_id` | CASCADE | no |
| `historical_staffing_files` | `historical_import_id` | CASCADE | no |
| `imported_signup_reviews` | `historical_import_id` | SET NULL | yes |
| `imported_source_records` | `historical_import_id` | SET NULL | yes |
| `outside_database_pulls` | `last_import_id` | SET NULL | yes |
| `outside_source_rows` | `historical_import_id` | SET NULL | yes |
| `shift_history_imports` | `historical_import_id` | SET NULL | yes |

### → `history_documents` (7 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `history_album_documents` | `document_id` | CASCADE | no |
| `history_article_documents` | `document_id` | CASCADE | no |
| `history_document_apparatus_tags` | `document_id` | CASCADE | no |
| `history_document_files` | `document_id` | CASCADE | no |
| `history_document_station_tags` | `document_id` | CASCADE | no |
| `history_document_tags` | `document_id` | CASCADE | no |
| `history_event_documents` | `document_id` | CASCADE | no |

### → `inventory_categories` (7 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `equipment_kit_items` | `category_id` | SET NULL | yes |
| `equipment_requests` | `category_id` | SET NULL | yes |
| `inventory_categories` | `parent_category_id` | SET NULL | yes |
| `inventory_items` | `category_id` | SET NULL | yes |
| `issuance_allowances` | `category_id` | CASCADE | no |
| `item_variant_groups` | `category_id` | SET NULL | yes |
| `reorder_requests` | `category_id` | SET NULL | yes |

### → `membership_pipeline_steps` (7 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `prospect_documents` | `step_id` | SET NULL | yes |
| `prospect_election_packages` | `step_id` | SET NULL | yes |
| `prospect_form_requests` | `step_id` | SET NULL | yes |
| `prospect_interviews` | `step_id` | SET NULL | yes |
| `prospect_references` | `step_id` | SET NULL | yes |
| `prospect_step_progress` | `step_id` | CASCADE | no |
| `prospective_members` | `current_step_id` | SET NULL | yes |

### → `storage_areas` (7 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `inventory_items` | `storage_area_id` | SET NULL | yes |
| `inventory_nfc_audit_items` | `recorded_storage_area_id` | SET NULL | yes |
| `inventory_nfc_audits` | `storage_area_id` | SET NULL | yes |
| `inventory_nfc_scans` | `from_storage_area_id` | SET NULL | yes |
| `inventory_nfc_scans` | `storage_area_id` | SET NULL | yes |
| `inventory_nfc_tags` | `storage_area_id` | CASCADE | yes |
| `storage_areas` | `parent_id` | CASCADE | yes |

### → `admin_hours_categories` (6 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `admin_hours_entries` | `category_id` | CASCADE | no |
| `apparatus_event_templates` | `admin_hours_category_id` | SET NULL | yes |
| `crr_activity_types` | `admin_hours_category_id` | SET NULL | yes |
| `event_apparatus_plans` | `admin_hours_category_id` | SET NULL | yes |
| `event_hour_mappings` | `admin_hours_category_id` | CASCADE | no |
| `screening_info_pages` | `admin_hours_category_id` | SET NULL | yes |

### → `budget_categories` (6 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `approval_chains` | `budget_category_id` | SET NULL | yes |
| `budget_categories` | `parent_category_id` | SET NULL | yes |
| `budget_category_charge_positions` | `category_id` | CASCADE | no |
| `budget_requests` | `category_id` | SET NULL | yes |
| `budgets` | `category_id` | CASCADE | no |
| `reimbursement_request_types` | `budget_category_id` | SET NULL | yes |

### → `history_articles` (6 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `history_article_apparatus` | `article_id` | CASCADE | no |
| `history_article_blocks` | `article_id` | CASCADE | no |
| `history_article_documents` | `article_id` | CASCADE | no |
| `history_article_events` | `article_id` | CASCADE | no |
| `history_article_members` | `article_id` | CASCADE | no |
| `history_article_stations` | `article_id` | CASCADE | no |

### → `history_stations` (6 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `history_apparatus_designations` | `station_id` | SET NULL | yes |
| `history_article_stations` | `station_id` | CASCADE | no |
| `history_document_station_tags` | `station_id` | CASCADE | no |
| `history_events` | `station_id` | SET NULL | yes |
| `history_media_station_tags` | `station_id` | CASCADE | no |
| `history_station_names` | `station_id` | CASCADE | no |

### → `program_phases` (6 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `course_classes` | `phase_id` | SET NULL | yes |
| `course_cohort_classes` | `phase_id` | SET NULL | yes |
| `program_enrollments` | `current_phase_id` | SET NULL | yes |
| `program_milestones` | `phase_id` | CASCADE | yes |
| `program_requirements` | `phase_id` | CASCADE | yes |
| `training_sessions` | `phase_id` | SET NULL | yes |

### → `training_sessions` (6 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `course_cohort_classes` | `training_session_id` | SET NULL | yes |
| `multi_agency_trainings` | `training_session_id` | CASCADE | yes |
| `skill_checkoffs` | `session_id` | SET NULL | yes |
| `training_approvals` | `training_session_id` | CASCADE | no |
| `training_effectiveness_evaluations` | `training_session_id` | SET NULL | yes |
| `training_session_requirements` | `session_id` | CASCADE | no |

### → `attendance_waiver_requests` (5 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `attendance_waiver_attachments` | `request_id` | CASCADE | no |
| `attendance_waiver_closing_reminders` | `request_id` | CASCADE | no |
| `attendance_waiver_email_sends` | `request_id` | CASCADE | no |
| `attendance_waiver_request_actions` | `request_id` | CASCADE | no |
| `meeting_attendees` | `waiver_request_id` | SET NULL | yes |

### → `check_template_compartments` (5 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `check_template_compartments` | `parent_compartment_id` | SET NULL | yes |
| `check_template_items` | `compartment_id` | CASCADE | no |
| `equipment_check_bulk_delete_requests` | `compartment_id` | CASCADE | no |
| `equipment_check_bulk_requests` | `compartment_id` | CASCADE | no |
| `inventory_nfc_tags` | `check_compartment_id` | CASCADE | yes |

### → `email_templates` (5 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `approval_chain_steps` | `email_template_id` | SET NULL | yes |
| `email_attachments` | `template_id` | CASCADE | no |
| `email_template_backups` | `template_id` | SET NULL | yes |
| `membership_pipeline_steps` | `email_template_id` | SET NULL | yes |
| `scheduled_emails` | `template_id` | SET NULL | yes |

### → `equipment_check_templates` (5 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `check_template_compartments` | `template_id` | CASCADE | no |
| `equipment_check_template_revisions` | `template_id` | CASCADE | no |
| `shift_equipment_checks` | `template_id` | SET NULL | yes |
| `shift_template_equipment_checks` | `equipment_check_template_id` | CASCADE | no |
| `template_change_logs` | `template_id` | CASCADE | no |

### → `evaluations` (5 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `evaluation_amendments` | `evaluation_id` | CASCADE | no |
| `evaluation_documents` | `evaluation_id` | CASCADE | no |
| `evaluation_parts` | `evaluation_id` | CASCADE | no |
| `evaluation_signatures` | `evaluation_id` | CASCADE | no |
| `evaluation_steps` | `evaluation_id` | CASCADE | no |

### → `history_apparatus` (5 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `history_apparatus_designations` | `apparatus_id` | CASCADE | no |
| `history_article_apparatus` | `apparatus_id` | CASCADE | no |
| `history_document_apparatus_tags` | `apparatus_id` | CASCADE | no |
| `history_event_apparatus` | `apparatus_id` | CASCADE | no |
| `history_media_apparatus_tags` | `apparatus_id` | CASCADE | no |

### → `history_events` (5 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `history_article_events` | `event_id` | CASCADE | no |
| `history_event_apparatus` | `event_id` | CASCADE | no |
| `history_event_documents` | `event_id` | CASCADE | no |
| `history_event_media` | `event_id` | CASCADE | no |
| `history_event_members` | `event_id` | CASCADE | no |

### → `history_sources` (5 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `history_apparatus` | `source_id` | SET NULL | yes |
| `history_documents` | `source_id` | SET NULL | yes |
| `history_events` | `source_id` | SET NULL | yes |
| `history_media` | `source_id` | SET NULL | yes |
| `history_stations` | `source_id` | SET NULL | yes |

### → `screening_records` (5 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `screening_appointment_reminder_sends` | `screening_record_id` | CASCADE | no |
| `screening_awaiting_reminder_sends` | `screening_record_id` | CASCADE | no |
| `screening_charges` | `screening_record_id` | CASCADE | no |
| `screening_reminder_sends` | `screening_record_id` | CASCADE | no |
| `screening_schedule_notices` | `screening_record_id` | CASCADE | no |

### → `suggestions` (5 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `suggestion_attachments` | `suggestion_id` | CASCADE | no |
| `suggestion_forwards` | `suggestion_id` | CASCADE | no |
| `suggestion_messages` | `suggestion_id` | CASCADE | no |
| `suggestion_status_events` | `suggestion_id` | CASCADE | no |
| `suggestion_votes` | `suggestion_id` | CASCADE | no |

### → `crr_activities` (4 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `admin_hours_entries` | `source_crr_activity_id` | SET NULL | yes |
| `crr_activity_counts` | `activity_id` | CASCADE | no |
| `crr_activity_members` | `activity_id` | CASCADE | no |
| `crr_activity_tags` | `activity_id` | CASCADE | no |

### → `department_messages` (4 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `department_message_deliveries` | `message_id` | CASCADE | no |
| `department_message_reads` | `message_id` | CASCADE | no |
| `department_message_recipients` | `message_id` | CASCADE | no |
| `notification_logs` | `department_message_id` | CASCADE | yes |

### → `form_submissions` (4 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `event_request_feedback` | `form_submission_id` | SET NULL | yes |
| `event_requests` | `form_submission_id` | SET NULL | yes |
| `prospect_form_requests` | `submission_id` | SET NULL | yes |
| `prospective_members` | `form_submission_id` | SET NULL | yes |

### → `grant_applications` (4 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `grant_budget_items` | `application_id` | CASCADE | no |
| `grant_compliance_tasks` | `application_id` | CASCADE | no |
| `grant_expenditures` | `application_id` | CASCADE | no |
| `grant_notes` | `application_id` | CASCADE | no |

### → `grant_budget_items` (4 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `check_requests` | `grant_budget_item_id` | RESTRICT | yes |
| `expense_line_items` | `grant_budget_item_id` | RESTRICT | yes |
| `grant_expenditures` | `budget_item_id` | SET NULL | yes |
| `purchase_requests` | `grant_budget_item_id` | RESTRICT | yes |

### → `knowledge_question_banks` (4 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `knowledge_test_bank_links` | `bank_id` | CASCADE | no |
| `knowledge_test_draw_rules` | `bank_id` | CASCADE | yes |
| `knowledge_test_questions` | `bank_id` | CASCADE | yes |
| `knowledge_test_scenarios` | `bank_id` | CASCADE | yes |

### → `knowledge_test_attempts` (4 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `knowledge_test_attempt_requirements` | `attempt_id` | CASCADE | no |
| `knowledge_test_evidence` | `attempt_id` | CASCADE | no |
| `knowledge_test_evidence_reservations` | `attempt_id` | CASCADE | no |
| `knowledge_test_retake_unlocks` | `used_by_attempt_id` | SET NULL | yes |

### → `meetings` (4 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `elections` | `meeting_id` | SET NULL | yes |
| `meeting_action_items` | `meeting_id` | CASCADE | no |
| `meeting_attendees` | `meeting_id` | CASCADE | no |
| `meeting_minutes` | `meeting_id` | SET NULL | yes |

### → `membership_pipelines` (4 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `membership_pipeline_steps` | `pipeline_id` | CASCADE | no |
| `prospect_election_packages` | `pipeline_id` | SET NULL | yes |
| `prospect_interviews` | `pipeline_id` | SET NULL | yes |
| `prospective_members` | `pipeline_id` | SET NULL | yes |

### → `program_enrollments` (4 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `course_cohort_members` | `enrollment_id` | SET NULL | yes |
| `program_milestone_achievements` | `enrollment_id` | CASCADE | no |
| `requirement_progress` | `enrollment_id` | CASCADE | no |
| `shift_completion_reports` | `enrollment_id` | SET NULL | yes |

### → `shift_equipment_checks` (4 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `apparatus_maintenance` | `equipment_check_id` | SET NULL | yes |
| `equipment_check_occasions` | `check_id` | SET NULL | yes |
| `shift_equipment_check_items` | `check_id` | CASCADE | no |
| `shift_equipment_check_seals` | `check_id` | CASCADE | no |

### → `store_products` (4 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `store_order_items` | `product_id` | SET NULL | yes |
| `store_product_images` | `product_id` | CASCADE | no |
| `store_product_variants` | `product_id` | CASCADE | no |
| `store_window_products` | `product_id` | CASCADE | no |

### → `suggestion_boxes` (4 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `suggestion_box_reviewers` | `box_id` | CASCADE | no |
| `suggestion_box_watchers` | `box_id` | CASCADE | no |
| `suggestions` | `box_id` | CASCADE | no |
| `suggestions` | `routed_from_box_id` | SET NULL | yes |

### → `apparatus_event_templates` (3 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `apparatus_event_template_units` | `template_id` | CASCADE | no |
| `apparatus_event_templates` | `duplicated_from_id` | SET NULL | yes |
| `event_apparatus_plans` | `template_id` | SET NULL | yes |

### → `approval_chains` (3 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `approval_chain_steps` | `chain_id` | CASCADE | no |
| `approval_step_records` | `chain_id` | CASCADE | no |
| `reimbursement_request_types` | `approval_chain_id` | SET NULL | yes |

### → `check_requests` (3 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `advance_returns` | `advance_id` | CASCADE | no |
| `advance_statements` | `advance_id` | CASCADE | no |
| `expense_reports` | `advance_id` | SET NULL | yes |

### → `course_cohort_classes` (3 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `course_cohort_classes` | `makeup_for_class_id` | SET NULL | yes |
| `course_cohort_missed_classes` | `cohort_class_id` | CASCADE | no |
| `course_cohort_missed_classes` | `makeup_class_id` | SET NULL | yes |

### → `course_cohorts` (3 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `course_cohort_classes` | `cohort_id` | CASCADE | no |
| `course_cohort_members` | `cohort_id` | CASCADE | no |
| `course_cohort_missed_classes` | `cohort_id` | CASCADE | no |

### → `crr_activity_types` (3 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `crr_activities` | `activity_type_id` | RESTRICT | no |
| `crr_activity_measures` | `activity_type_id` | CASCADE | no |
| `crr_activity_type_tags` | `activity_type_id` | CASCADE | no |

### → `event_rsvps` (3 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `admin_hours_entries` | `source_rsvp_id` | SET NULL | yes |
| `imported_signup_reviews` | `event_rsvp_id` | CASCADE | yes |
| `rsvp_history` | `rsvp_id` | CASCADE | no |

### → `inventory_vendors` (3 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `inventory_items` | `vendor_id` | SET NULL | yes |
| `inventory_vendor_contacts` | `vendor_id` | CASCADE | no |
| `reorder_requests` | `vendor_id` | SET NULL | yes |

### → `knowledge_topic_categories` (3 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `knowledge_test_draw_rules` | `category_id` | CASCADE | yes |
| `knowledge_test_questions` | `category_id` | SET NULL | yes |
| `knowledge_test_scenarios` | `category_id` | SET NULL | yes |

### → `outside_database_pulls` (3 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `outside_conflicts` | `pull_id` | CASCADE | no |
| `outside_event_links` | `pull_id` | CASCADE | no |
| `outside_source_rows` | `pull_id` | CASCADE | no |

### → `public_portal_config` (3 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `public_portal_access_log` | `config_id` | CASCADE | yes |
| `public_portal_api_keys` | `config_id` | CASCADE | no |
| `public_portal_data_whitelist` | `config_id` | CASCADE | no |

### → `reimbursement_requests` (3 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `reimbursement_request_documents` | `request_id` | CASCADE | no |
| `reimbursement_request_payouts` | `request_id` | CASCADE | no |
| `reimbursement_request_repayments` | `request_id` | CASCADE | no |

### → `shift_evaluation_templates` (3 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `shift_evaluations` | `template_id` | SET NULL | yes |
| `training_module_configs` | `general_shift_evaluation_template_id` | SET NULL | yes |
| `training_programs` | `shift_evaluation_template_id` | SET NULL | yes |

### → `shift_templates` (3 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `shift_patterns` | `template_id` | SET NULL | yes |
| `shift_template_equipment_checks` | `shift_template_id` | CASCADE | no |
| `shifts` | `template_id` | SET NULL | yes |

### → `skill_evaluations` (3 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `instructor_qualifications` | `skill_evaluation_id` | CASCADE | yes |
| `member_competencies` | `skill_evaluation_id` | CASCADE | no |
| `skill_checkoffs` | `skill_evaluation_id` | CASCADE | no |

### → `stations` (3 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `sessions` | `station_id` | CASCADE | yes |
| `station_codes` | `station_id` | CASCADE | yes |
| `station_return_points` | `station_id` | CASCADE | no |

### → `store_orders` (3 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `store_order_events` | `order_id` | CASCADE | no |
| `store_order_items` | `order_id` | CASCADE | no |
| `store_payment_events` | `matched_order_id` | SET NULL | yes |

### → `apparatus_components` (2 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `apparatus_component_notes` | `component_id` | CASCADE | no |
| `apparatus_maintenance` | `component_id` | SET NULL | yes |

### → `apparatus_service_providers` (2 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `apparatus_component_notes` | `service_provider_id` | SET NULL | yes |
| `apparatus_maintenance` | `service_provider_id` | SET NULL | yes |

### → `apparatus_statuses` (2 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `apparatus` | `status_id` | RESTRICT | no |
| `apparatus_status_history` | `status_id` | RESTRICT | no |

### → `check_template_items` (2 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `check_item_deployed_lots` | `template_item_id` | CASCADE | no |
| `check_item_truck_stock` | `template_item_id` | CASCADE | no |

### → `crr_activity_measures` (2 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `crr_activity_counts` | `measure_id` | RESTRICT | no |
| `outreach_goals` | `measure_id` | CASCADE | yes |

### → `crr_tags` (2 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `crr_activity_tags` | `tag_id` | RESTRICT | no |
| `crr_activity_type_tags` | `tag_id` | CASCADE | no |

### → `departure_clearances` (2 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `departure_clearance_items` | `clearance_id` | CASCADE | no |
| `inventory_write_offs` | `clearance_id` | SET NULL | yes |

### → `document_folders` (2 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `document_folders` | `parent_id` | CASCADE | yes |
| `documents` | `folder_id` | SET NULL | yes |

### → `donors` (2 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `donations` | `donor_id` | SET NULL | yes |
| `pledges` | `donor_id` | SET NULL | yes |

### → `dues_schedules` (2 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `member_dues` | `dues_schedule_id` | CASCADE | no |
| `zeffy_campaign_links` | `dues_schedule_id` | SET NULL | yes |

### → `event_requests` (2 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `event_request_activity` | `request_id` | CASCADE | no |
| `event_request_feedback` | `request_id` | CASCADE | no |

### → `evoc_levels` (2 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `apparatus` | `required_evoc_level_id` | SET NULL | yes |
| `apparatus_operators` | `evoc_level_id` | SET NULL | yes |

### → `expense_reports` (2 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `check_requests` | `expense_report_id` | SET NULL | yes |
| `expense_line_items` | `expense_report_id` | CASCADE | no |

### → `external_shift_hours` (2 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `shift_evaluation_links` | `external_shift_id` | CASCADE | no |
| `shift_evaluations` | `external_shift_id` | SET NULL | yes |

### → `facility_rooms` (2 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `facility_rooms` | `parent_room_id` | SET NULL | yes |
| `locations` | `facility_room_id` | SET NULL | yes |

### → `fundraising_events` (2 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `zeffy_campaign_links` | `fundraising_event_id` | SET NULL | yes |
| `zeffy_payments` | `fundraising_event_id` | SET NULL | yes |

### → `history_albums` (2 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `history_album_documents` | `album_id` | CASCADE | no |
| `history_album_items` | `album_id` | CASCADE | no |

### → `history_imports` (2 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `historical_members` | `import_id` | SET NULL | yes |
| `history_import_rows` | `import_id` | CASCADE | no |

### → `history_titles` (2 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `historical_member_period_titles` | `title_id` | RESTRICT | no |
| `history_import_title_mappings` | `title_id` | SET NULL | yes |

### → `integrations` (2 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `calendar_sync_mappings` | `integration_id` | CASCADE | no |
| `integration_sync_logs` | `integration_id` | CASCADE | no |

### → `inventory_lots` (2 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `check_item_deployed_lots` | `inventory_lot_id` | SET NULL | yes |
| `reorder_receipts` | `inventory_lot_id` | RESTRICT | no |

### → `leave_requests` (2 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `leave_request_messages` | `request_id` | CASCADE | no |
| `leave_request_votes` | `request_id` | CASCADE | no |

### → `mcp_oauth_clients` (2 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `mcp_oauth_authorizations` | `client_pk` | CASCADE | no |
| `mcp_oauth_grants` | `client_pk` | CASCADE | no |

### → `member_dues` (2 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `dues_payments` | `member_dues_id` | CASCADE | no |
| `zeffy_payments` | `member_dues_id` | SET NULL | yes |

### → `member_leaves_of_absence` (2 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `leave_requests` | `extends_leave_id` | SET NULL | yes |
| `leave_requests` | `leave_id` | SET NULL | yes |

### → `member_position_terms` (2 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `historical_member_period_titles` | `position_term_id` | SET NULL | yes |
| `history_term_reviews` | `position_term_id` | CASCADE | yes |

### → `member_rank_terms` (2 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `historical_member_period_titles` | `rank_term_id` | SET NULL | yes |
| `history_term_reviews` | `rank_term_id` | CASCADE | yes |

### → `org_chart_nodes` (2 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `org_chart_node_holders` | `node_id` | CASCADE | no |
| `org_chart_nodes` | `parent_id` | SET NULL | yes |

### → `program_milestones` (2 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `program_milestone_achievements` | `milestone_id` | CASCADE | no |
| `program_milestone_items` | `milestone_id` | CASCADE | no |

### → `reimbursement_request_payouts` (2 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `check_requests` | `reimbursement_payout_id` | SET NULL | yes |
| `expense_reports` | `reimbursement_payout_id` | SET NULL | yes |

### → `shift_evaluations` (2 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `shift_evaluation_links` | `evaluation_id` | SET NULL | yes |
| `shift_evaluation_versions` | `evaluation_id` | CASCADE | no |

### → `skill_templates` (2 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `program_milestone_items` | `skill_template_id` | CASCADE | yes |
| `skill_tests` | `template_id` | CASCADE | no |

### → `store_order_windows` (2 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `store_orders` | `window_id` | SET NULL | yes |
| `store_window_products` | `window_id` | CASCADE | no |

### → `apparatus_equipment` (1 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `check_template_items` | `equipment_id` | SET NULL | yes |

### → `apparatus_event_template_units` (1 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `apparatus_event_template_seats` | `unit_id` | CASCADE | no |

### → `apparatus_maintenance_types` (1 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `apparatus_maintenance` | `maintenance_type_id` | RESTRICT | no |

### → `apparatus_types` (1 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `apparatus` | `apparatus_type_id` | RESTRICT | no |

### → `approval_chain_steps` (1 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `approval_step_records` | `step_id` | CASCADE | no |

### → `attendance_waiver_request_actions` (1 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `attendance_waiver_email_sends` | `action_id` | CASCADE | no |

### → `budget_amendments` (1 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `budget_amendments` | `reverses_amendment_id` | SET NULL | yes |

### → `candidates` (1 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `votes` | `candidate_id` | CASCADE | no |

### → `check_item_truck_stock` (1 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `check_item_deployed_lots` | `truck_stock_id` | CASCADE | yes |

### → `checkout_records` (1 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `return_requests` | `checkout_id` | SET NULL | yes |

### → `compliance_configs` (1 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `compliance_profiles` | `config_id` | CASCADE | no |

### → `course_classes` (1 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `course_cohort_classes` | `course_class_id` | SET NULL | yes |

### → `course_cohort_members` (1 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `course_cohort_missed_classes` | `cohort_member_id` | CASCADE | no |

### → `donations` (1 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `zeffy_payments` | `donation_id` | SET NULL | yes |

### → `equipment_kits` (1 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `equipment_kit_items` | `kit_id` | CASCADE | no |

### → `evaluation_periods` (1 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `evaluations` | `period_id` | RESTRICT | yes |

### → `evaluation_template_versions` (1 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `evaluations` | `template_version_id` | RESTRICT | no |

### → `evaluation_templates` (1 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `evaluation_template_versions` | `template_id` | CASCADE | no |

### → `event_apparatus_plans` (1 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `event_apparatus_units` | `plan_id` | CASCADE | no |

### → `event_apparatus_seats` (1 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `apparatus_event_seat_requests` | `seat_id` | CASCADE | no |

### → `event_apparatus_units` (1 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `event_apparatus_seats` | `unit_id` | CASCADE | no |

### → `event_templates` (1 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `events` | `template_id` | RESTRICT | yes |

### → `external_agencies` (1 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `external_apparatus` | `agency_id` | CASCADE | no |

### → `external_apparatus` (1 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `external_shift_hours` | `external_apparatus_id` | SET NULL | yes |

### → `external_training_sync_logs` (1 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `external_training_imports` | `sync_log_id` | SET NULL | yes |

### → `facility_compliance_checklists` (1 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `facility_compliance_items` | `checklist_id` | CASCADE | no |

### → `facility_maintenance_types` (1 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `facility_maintenance` | `maintenance_type_id` | RESTRICT | no |

### → `facility_statuses` (1 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `facilities` | `status_id` | RESTRICT | no |

### → `facility_systems` (1 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `facility_maintenance` | `system_id` | SET NULL | yes |

### → `facility_types` (1 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `facilities` | `facility_type_id` | RESTRICT | no |

### → `facility_utility_accounts` (1 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `facility_utility_readings` | `utility_account_id` | CASCADE | no |

### → `grant_opportunities` (1 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `grant_applications` | `opportunity_id` | SET NULL | yes |

### → `historical_member_service_periods` (1 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `historical_member_period_titles` | `period_id` | CASCADE | no |

### → `historical_staffing_files` (1 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `historical_staffing_rows` | `file_id` | CASCADE | no |

### → `history_apparatus_types` (1 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `history_apparatus` | `apparatus_type_id` | SET NULL | yes |

### → `history_clearance_requests` (1 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `history_clearance_decisions` | `request_id` | CASCADE | no |

### → `history_document_types` (1 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `history_documents` | `document_type_id` | SET NULL | yes |

### → `history_event_types` (1 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `history_events` | `event_type_id` | SET NULL | yes |

### → `history_import_rows` (1 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `history_import_rows` | `target_row_id` | SET NULL | yes |

### → `inventory_nfc_audits` (1 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `inventory_nfc_audit_items` | `audit_id` | CASCADE | no |

### → `inventory_nfc_tags` (1 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `inventory_nfc_scans` | `tag_id` | SET NULL | yes |

### → `ip_exceptions` (1 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `ip_exception_audit_log` | `exception_id` | CASCADE | no |

### → `item_assignments` (1 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `return_requests` | `assignment_id` | SET NULL | yes |

### → `item_issuances` (1 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `return_requests` | `issuance_id` | SET NULL | yes |

### → `item_variant_groups` (1 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `inventory_items` | `variant_group_id` | SET NULL | yes |

### → `knowledge_test_scenarios` (1 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `knowledge_test_questions` | `scenario_id` | SET NULL | yes |

### → `maintenance_records` (1 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `nfpa_inspection_details` | `maintenance_record_id` | CASCADE | no |

### → `manual_ballot_batches` (1 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `manual_ballot_attestations` | `batch_id` | CASCADE | no |

### → `mcp_oauth_grants` (1 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `mcp_oauth_authorizations` | `grant_id` | SET NULL | yes |

### → `meeting_motions` (1 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `minutes_closed_sessions` | `motion_id` | SET NULL | yes |

### → `minutes_action_items` (1 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `minutes_action_items` | `carried_from_id` | SET NULL | yes |

### → `minutes_revisions` (1 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `minutes_signatures` | `revision_id` | CASCADE | no |

### → `minutes_templates` (1 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `meeting_minutes` | `template_id` | SET NULL | yes |

### → `nfc_tags` (1 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `nfc_card_taps` | `tag_id` | SET NULL | yes |

### → `notification_rules` (1 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `notification_logs` | `rule_id` | SET NULL | yes |

### → `org_calls` (1 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `org_call_responses` | `call_id` | CASCADE | no |

### → `pledges` (1 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `donations` | `pledge_id` | SET NULL | yes |

### → `public_portal_api_keys` (1 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `public_portal_access_log` | `api_key_id` | SET NULL | yes |

### → `public_site_posts` (1 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `public_site_photos` | `post_id` | CASCADE | yes |

### → `purchase_requests` (1 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `expense_reports` | `purchase_request_id` | SET NULL | yes |

### → `recertification_pathways` (1 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `renewal_tasks` | `pathway_id` | CASCADE | no |

### → `reimbursement_request_types` (1 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `reimbursement_requests` | `request_type_id` | RESTRICT | no |

### → `reorder_requests` (1 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `reorder_receipts` | `reorder_request_id` | CASCADE | no |

### → `requirement_progress` (1 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `requirement_progress_credits` | `progress_id` | CASCADE | no |

### → `requirement_progress_credits` (1 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `apparatus_operators` | `completion_credit_id` | CASCADE | yes |

### → `screening_invoices` (1 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `screening_charges` | `invoice_id` | SET NULL | yes |

### → `shift_assignments` (1 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `imported_signup_reviews` | `shift_assignment_id` | CASCADE | yes |

### → `shift_history_imports` (1 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `shift_history_import_rows` | `import_id` | CASCADE | no |

### → `shift_patterns` (1 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `shift_pattern_occurrences` | `pattern_id` | CASCADE | no |

### → `shift_swap_requests` (1 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `open_swap_notices` | `swap_request_id` | SET NULL | yes |

### → `short_links` (1 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `short_link_clicks` | `link_id` | CASCADE | no |

### → `skill_tests` (1 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `skill_test_viewers` | `test_id` | CASCADE | no |

### → `store_product_variants` (1 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `store_order_items` | `variant_id` | SET NULL | yes |

### → `testing_runs` (1 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `testing_checklist_entries` | `run_id` | CASCADE | no |

### → `training_course_links` (1 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `training_course_link_records` | `link_id` | CASCADE | no |

### → `youth_firesetter_cases` (1 references)

| From table | Column | On delete | Nullable |
|---|---|---|---|
| `youth_firesetter_sessions` | `case_id` | CASCADE | no |

---

## Tables without `organization_id`

These tables are not directly tenant-scoped. Each must reach its organization through a parent row, so **every query against one has to join through an org-scoped parent** (CLAUDE.md pitfall #14a). This list is the review checklist for multi-tenant isolation.

| Table | Scoped via |
|---|---|
| `apparatus_event_template_seats` | `apparatus_event_template_units` |
| `apparatus_event_template_units` | `apparatus`, `apparatus_event_templates` |
| `approval_chain_steps` | `approval_chains`, `email_templates` |
| `approval_step_records` | `approval_chain_steps`, `approval_chains`, `users` |
| `audit_chain_head` | — _(root table)_ |
| `audit_log_checkpoints` | — _(root table)_ |
| `audit_ship_state` | — _(root table)_ |
| `blocked_access_attempts` | `users` |
| `candidates` | `elections`, `users` |
| `check_template_compartments` | `check_template_compartments`, `equipment_check_templates` |
| `check_template_items` | `apparatus_equipment`, `check_template_compartments`, `inventory_items`, `users` |
| `compliance_profiles` | `compliance_configs` |
| `country_block_rules` | `users` |
| `department_message_deliveries` | `department_messages`, `users` |
| `department_message_reads` | `department_messages`, `users` |
| `email_attachments` | `email_templates`, `users` |
| `encryption_key_custody` | `users` |
| `equipment_kit_items` | `equipment_kits`, `inventory_categories`, `inventory_items` |
| `event_request_activity` | `event_requests`, `users` |
| `expense_line_items` | `budgets`, `documents`, `expense_reports`, `fundraising_campaigns`, `grant_budget_items` |
| `form_fields` | `forms` |
| `grant_budget_items` | `grant_applications` |
| `grant_compliance_tasks` | `grant_applications`, `users` |
| `grant_expenditures` | `grant_applications`, `grant_budget_items`, `users` |
| `grant_notes` | `grant_applications`, `users` |
| `historical_import_rows` | `historical_imports` |
| `historical_member_period_titles` | `historical_member_service_periods`, `history_titles`, `member_position_terms`, `member_rank_terms` |
| `historical_member_service_periods` | `historical_members` |
| `historical_staffing_rows` | `historical_staffing_files` |
| `history_album_documents` | `history_albums`, `history_documents` |
| `history_album_items` | `history_albums`, `history_media` |
| `history_apparatus_designations` | `history_apparatus`, `history_stations` |
| `history_article_apparatus` | `history_apparatus`, `history_articles` |
| `history_article_blocks` | `history_articles`, `history_media` |
| `history_article_documents` | `history_articles`, `history_documents` |
| `history_article_events` | `history_articles`, `history_events` |
| `history_article_members` | `historical_members`, `history_articles` |
| `history_article_stations` | `history_articles`, `history_stations` |
| `history_clearance_decisions` | `history_clearance_requests`, `users` |
| `history_document_apparatus_tags` | `history_apparatus`, `history_documents`, `users` |
| `history_document_files` | `history_documents` |
| `history_document_station_tags` | `history_documents`, `history_stations`, `users` |
| `history_document_tags` | `historical_members`, `history_documents`, `users` |
| `history_event_apparatus` | `history_apparatus`, `history_events` |
| `history_event_documents` | `history_documents`, `history_events` |
| `history_event_media` | `history_events`, `history_media` |
| `history_event_members` | `historical_members`, `history_events`, `users` |
| `history_import_rows` | `historical_members`, `history_import_rows`, `history_imports`, `users` |
| `history_media_apparatus_tags` | `history_apparatus`, `history_media`, `users` |
| `history_media_files` | `history_media` |
| `history_media_station_tags` | `history_media`, `history_stations`, `users` |
| `history_media_tags` | `historical_members`, `history_media`, `users` |
| `history_station_names` | `history_stations` |
| `ip_exception_audit_log` | `ip_exceptions`, `users` |
| `meeting_motions` | `elections`, `meeting_minutes` |
| `membership_pipeline_steps` | `email_templates`, `membership_pipelines` |
| `minutes_action_items` | `meeting_minutes`, `minutes_action_items`, `users` |
| `onboarding_sessions` | — _(root table)_ |
| `onboarding_status` | — _(root table)_ |
| `org_chart_node_holders` | `org_chart_nodes`, `users` |
| `organizations` | — _(root table)_ |
| `password_history` | `users` |
| `program_milestone_achievements` | `program_enrollments`, `program_milestones` |
| `program_milestone_items` | `knowledge_tests`, `program_milestones`, `skill_templates`, `training_courses` |
| `program_milestones` | `program_phases`, `training_programs` |
| `program_phases` | `training_programs` |
| `program_requirements` | `program_phases`, `training_programs`, `training_requirements` |
| `prospect_activity_log` | `prospective_members`, `users` |
| `prospect_documents` | `membership_pipeline_steps`, `prospective_members`, `users` |
| `prospect_election_packages` | `elections`, `membership_pipeline_steps`, `membership_pipelines`, `prospective_members` |
| `prospect_event_links` | `events`, `prospective_members`, `users` |
| `prospect_interviews` | `membership_pipeline_steps`, `membership_pipelines`, `prospective_members`, `users` |
| `prospect_references` | `membership_pipeline_steps`, `prospective_members`, `users` |
| `prospect_step_progress` | `membership_pipeline_steps`, `prospective_members`, `users` |
| `reimbursement_request_documents` | `documents`, `reimbursement_requests`, `users` |
| `requirement_progress` | `program_enrollments`, `training_requirements`, `users` |
| `requirement_progress_credits` | `requirement_progress`, `users` |
| `rsvp_history` | `event_rsvps`, `events`, `users` |
| `sessions` | `stations`, `users` |
| `shift_attendance` | `shifts`, `users` |
| `shift_equipment_check_items` | `shift_equipment_checks` |
| `shift_equipment_check_seals` | `shift_equipment_checks` |
| `shift_history_import_rows` | `shift_history_imports` |
| `skill_test_viewers` | `skill_tests`, `users` |
| `station_codes` | `stations`, `users` |
| `station_pins` | `users` |
| `station_return_points` | `stations`, `users` |
| `training_course_link_records` | `training_course_links`, `training_records` |
| `user_positions` | `positions`, `users` |
| `votes` | `candidates`, `elections`, `users` |
| `webauthn_challenges` | `users` |

