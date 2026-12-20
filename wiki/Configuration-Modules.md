# Module Configuration

The Logbook uses a modular architecture — enable only the modules your organization needs.

---

## Enabling/Disabling Modules

### During Onboarding

The onboarding wizard includes a **Module Selection** step where you choose which modules to enable. You can also configure each module's settings during onboarding.

### After Onboarding

Navigate to **Settings > Modules** to enable or disable modules at any time. Changes take effect immediately.

> **Module availability is per-organization, not per-deployment.** It is stored in
> the organization's settings (`enabled_modules`) and configured entirely inside
> the app (Organization/Admin Settings → Modules). There are **no**
> deployment-level `MODULE_*_ENABLED` environment variables — the backend never
> reads them and all API routers register unconditionally. In a multi-tenant
> install each organization controls its own enabled modules independently.

---

## Available Modules

### Core (Always Enabled)

| Module                      | Description                                                 |
| --------------------------- | ----------------------------------------------------------- |
| **Members**                 | Member directory, profiles, admin management, audit history |
| **Dashboard**               | Organization dashboard with module-specific widgets         |
| **Documents**               | File storage with folder hierarchy                          |
| **[Events](Module-Events)** | Event management, QR check-in, reminders                    |
| **Settings**                | Organization and system configuration                       |

### Optional Modules

| Module                                                                                                        | Description                                                                                                                | Dependencies |
| ------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- | ------------ |
| **[Training](Module-Training)**                                                                               | Training records, requirements, programs, multi-class courses and cohorts, compliance                                      | —            |
| **[Compliance](Module-Compliance)**                                                                           | Compliance matrix, competency tracking, cert alerts                                                                        | Training     |
| **[Scheduling](Module-Scheduling)**                                                                           | Shift scheduling, signup, swap/time-off requests                                                                           | —            |
| **In-App Notifications**                                                                                      | Bell, inbox, push notifications, and notification rules. On by default; email notices can still be sent when it is off.    | —            |
| **[Elections](Module-Elections)**                                                                             | Ranked-choice voting, ballot forensics                                                                                     | —            |
| **[Inventory](Module-Inventory)**                                                                             | Equipment tracking, assignments, pool items, labels                                                                        | —            |
| **[Facilities](https://github.com/thegspiro/the-logbook/blob/main/docs/training/06-apparatus-facilities.md)** | Building management, maintenance, inspections                                                                              | —            |
| **[Apparatus](Module-Apparatus)**                                                                             | Vehicle management, crew positions, maintenance                                                                            | —            |
| **Forms**                                                                                                     | Custom form builder with public forms and QR codes                                                                         | —            |
| **Meeting Minutes**                                                                                           | Meeting minutes with templates and publish workflow                                                                        | —            |
| **[Admin Hours](Module-Admin-Hours)**                                                                         | Administrative hours tracking with QR code clock-in/clock-out                                                              | —            |
| **Prospective Members**                                                                                       | Applicant pipeline with stages and election packages                                                                       | —            |
| **[History](Module-History)**                                                                                 | Department archive: past members, Honor Roll, roster import, photos, recordings and documents, clearance before publishing | —            |
| **[Short Links](Module-Short-Links)**                                                                         | The department's own link shortener: short addresses on its own site, QR codes, click counts. Off by default               | —            |

### Module Interactions

Some modules provide enhanced functionality when used together:

- **Scheduling + Apparatus**: Shifts can be linked to vehicles
- **Training + Events**: Events generate training sessions for attendance credit; a course cohort generates the events too — one per class of a multi-class course, with the roster RSVP'd
- **Training + Scheduling**: Shift reports auto-credit training programs
- **Compliance + Training**: Compliance draws from training data
- **Elections + Prospective Members**: Pipeline stages can trigger election packages
- **Facilities vs Locations**: Facilities module replaces the lightweight Locations page
- **Apparatus Full vs Basic**: When disabled, a lightweight Apparatus Basic page is available
- **Elections + Meetings**: Elections can be linked to meeting records for procedural compliance
- **Meeting Minutes gates Action Items**: switching Meeting Minutes off also closes **Action Items** (`/action-items`) and removes **Add an action item** from Quick Add
- **Apparatus + Scheduling for vehicle check-in codes**: the Check-In QR Codes page lists vehicle shift check-in codes only when both are on
- **Switched-off modules and old notifications**: a notification card hides its button to a Training or Scheduling page, or to My Equipment and **Start Checklist** under Inventory, while that module is off, and the dashboard's **My Updates** row opens the inbox instead of the switched-off page
- **Events with Training off**: a Training event's page drops its training-session card while Training is off, and saving the event no longer reads training-session details
- **Inventory gates equipment checklists** _(2026-08-31)_: equipment checklists moved out of Scheduling into Inventory, and the `/api/v1/equipment-checks` router moved to `module_gate("inventory")` with them. **A department that had Inventory switched off but uses equipment checks has it switched back on automatically** on upgrade (migration `7e2f11397849`) — otherwise it would lose the crew-facing half that still lives on the shift screen. If Inventory is switched off deliberately afterwards, the checklist entries disappear rather than erroring

---

## Module-Specific Configuration

<!-- video: 03-admin-05-modules.mp4 -->
<!-- /video -->

Each module may have its own settings page accessible after enabling:

| Module      | Settings Location                                                                                                               |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------- |
| Training    | Training Administration > Settings & Data                                                                                       |
| Scheduling  | Scheduling Administration > Settings                                                                                            |
| Events      | Events Administration > Settings                                                                                                |
| Inventory   | Inventory Administration > Settings                                                                                             |
| Facilities  | Facilities > Settings                                                                                                           |
| Admin Hours | Administration > Admin Hours (Categories and Review Rules tabs)                                                                 |
| History     | History > Titles, lists and clearance (titles, clearance list, sources, document types, stations, apparatus types, event types) |

---

**See also:** [Environment Variables](Configuration-Environment) | [Security Configuration](Configuration-Security)
