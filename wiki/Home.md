# Welcome to The Logbook Wiki

> **Recent changes:** See [January 2027](Recent-Changes-2027-01) for the
> latest updates, newest first. For earlier release notes, see
> [December](Recent-Changes-2026-12), [November](Recent-Changes-2026-11), [October](Recent-Changes-2026-10),
> [September](Recent-Changes-2026-09) and [August](Recent-Changes-2026-08).

![The Logbook](https://img.shields.io/badge/Version-1.0.0--rc.1-blue.svg)
![License](https://img.shields.io/badge/License-MIT-green.svg)
![Python](https://img.shields.io/badge/Python-3.13-blue.svg)
![React](https://img.shields.io/badge/React-19-blue.svg)

An open-source, highly flexible, secure, and modular intranet platform for fire departments and other emergency services. Each installation serves one department. Built with HIPAA requirements in mind.

---

## 🚀 Quick Start

### Unraid

Set up an [HTTPS reverse proxy](Deployment-Unraid#https-reverse-proxy) first.

```bash
curl -sSL https://raw.githubusercontent.com/thegspiro/the-logbook/main/unraid/unraid-setup.sh | bash
```

Open the public HTTPS URL you entered during setup. The reverse proxy uses
port 7880 on the Unraid host by default.

**[→ Full Unraid Guide](Deployment-Unraid)**

### Docker Compose (Local Trial)

```bash
git clone https://github.com/thegspiro/the-logbook.git
cd the-logbook
cp .env.example .env
# Replace all CHANGE_ME values using the instructions in .env.
docker compose up -d
```

Open `http://localhost:3000` once the services are healthy. For a deployment
members will use, follow the [production setup](Deployment-Production).

**[→ Complete Installation Guide](Installation)**

---

## 📚 Documentation Sections

> **Also on the web** _(2026-11-23)_: this wiki, the training guides and the
> reference docs are published as one searchable site at
> **[thelogbook.us](https://thelogbook.us/)**. It is built from the same
> Markdown, unedited, so a change here appears there after the next merge to
> `main`. How it is built, and how to run a copy, is in
> [`docs-site/README.md`](https://github.com/thegspiro/the-logbook/blob/main/docs-site/README.md).

### 🎯 Getting Started

- **[Installation Guide](Installation)** - Complete setup instructions
- **[Onboarding Guide](Onboarding)** - First-time setup wizard
- **[Quick Reference](Quick-Reference)** - Common commands and tasks

### 🚢 Deployment

- **[Unraid Deployment](Deployment-Unraid)** - Deploying and updating on Unraid
- **[Docker Deployment](Deployment-Docker)** - Docker Compose deployment
- **[Production Deployment](Deployment-Production)** - Production best practices

### 🔧 Configuration

- **[Environment Variables](Configuration-Environment)** - `.env` settings explained
- **[Module Configuration](Configuration-Modules)** - Enable/disable modules
- **[Security Configuration](Configuration-Security)** - Security settings
- **[Shared Stations](Shared-Stations)** - Department touchscreens that members sign in to with their phone, or with an ID card and PIN _(2026-12-31)_

### 💻 Development

- **[Backend Development](Development-Backend)** - Python/FastAPI development
- **[Frontend Development](Development-Frontend)** - React/TypeScript development
- **[Contributing Guide](Contributing)** - How to contribute

### 📦 Modules

- **[Training & Certification](Module-Training)** - Training records, programs, certifications and compliance
- **[Elections & Voting](Module-Elections)** - Election management system
- **[Event Management](Module-Events)** - QR code check-in system
- **[Communications](Module-Communications)** - Department messages with acknowledgment tracking, email/SMS escalation, and scheduled send
- **[Scheduling](Module-Scheduling)** - Shift scheduling, signup, swaps, templates, pattern presets & reports
- **[Admin Hours](Module-Admin-Hours)** - Administrative hours tracking with QR code clock-in/clock-out, bulk approve, CSV export
- **[Hours Board](Module-Hours-Board)** - Each member's yearly hours and calls in department-defined lists, for year-end awards _(2026-12-16)_
- **[Member ID Card](Member-ID-Cards)** - Digital member identification with QR code, barcode, and print support
- **[Apparatus](Module-Apparatus)** - Vehicle management (full module or lightweight basic)
- **[Inventory](Module-Inventory)** - Gear, uniforms and EMS supplies: tracking, assignments, pool items, thermal labels
- **[Medical Supplies](Module-Medical-Supplies)** - EMS consumables as dated lots, domain-scoped permissions, EMS Supply Officer role
- **[Compliance](Module-Compliance)** - Compliance tracking
- **[Compliance Configuration](Compliance-Configuration)** - Thresholds, profiles and report settings
- **[Training Compliance Calculations](Training-Compliance-Calculations)** - How a member's compliance figure is worked out
- **[Calculations Reference](https://github.com/thegspiro/the-logbook/blob/main/docs/CALCULATIONS.md)** - Every calculation across the app in one place (quorum, elections, compliance, hours, grades, tests, finance, inventory), with its formula and exceptions
- **[Skills Testing](Module-Skills-Testing)** - Skill evaluations, scorecards and officer sign-off
- **[Medical Screening](Module-Medical-Screening)** - Physicals, fit tests and other screenings (PHI)
- **[Performance Evaluations](Module-Evaluations)** - Yearly evaluations and check-ins: forms, figures, signing, PDFs, responses
- **[Prospective Members](Module-Prospective-Members)** - Applicant pipeline from inquiry to membership
- **[Meeting Minutes](Module-Meeting-Minutes)** - Agendas, minutes, circulation and adoption
- **[History](Module-History)** - Past members, the Honor Roll, roster import, person merge, photos and media, documents, events, apparatus, timeline, Today in history
- **[Finance](Module-Finance)** - Budgets, purchase requests, approvals, dues
- **[Label Printing](Module-Label-Printing)** - Thermal and sheet labels for inventory and equipment
- **[Short Links](Module-Short-Links)** - The department's own link shortener: short addresses, QR codes and click counts _(2026-12-04)_
- **[Grants & Fundraising](Module-Grants-Fundraising)** - Grant applications, campaigns, donors and donations
- **[Organization Chart](Module-Governance-Org-Chart)** - The department's chain of command
- **[Legal Documents](Module-Governance-Legal)** - The department's own privacy notice and terms of service
- **[Public Programs](Public-Programs)** - Community programs and public outreach
- **[Public Website](Public-Website)** - The department's public site
- **[Inventory NFC Tags](Inventory-NFC-Tags)** - Tapping a tag to open or check an item
- **[Pre-Launch Testing Checklist](Module-Testing-Checklist)** - The walkthrough to run before going live
- **[Administration Pages](Administration-Pages)** - What each administration area holds

### 🔌 Integrations & Imports

- **[Microsoft 365](Integration-Microsoft-365)** and **[Google Workspace](Integration-Google-Workspace)**
- **[Salesforce](Integration-Salesforce)** - Bidirectional CRM sync
- **[Cal.com](Integration-Calcom)**, **[Documenso](Integration-Documenso)**, **[PayPal](Integration-PayPal)** and **[Zeffy](Integration-Zeffy)**
- **[Claude (MCP)](Integration-Claude-MCP)** - Letting Claude read department records
- **[MySQL Database](Integration-MySQL-Database)** - Reading another application's database during a transition
- **[Historical Data Import](Integration-Historical-Data-Import)** and **[Scheduling History Import](Scheduling-History-Import)**

### 🔐 Security

- **[Security Overview](Security-Overview)** - Security policy and compliance
- **[Authentication](Security-Authentication)** - Passwords, passkeys, OAuth/OIDC, MFA
- **[Encryption](Security-Encryption)** - AES-256-GCM encryption
- **[Audit Logging](Security-Audit-Logging)** - Tamper-evident audit trails
- **[Privacy & Data Rights](Security-Privacy)** - Data export, anonymization, consent, retention
- **[Compliance Hub](Compliance-Hub)** - Framework alignment and control inventory
- **[Key Rotation](Security-Key-Rotation)** - Rotating signing and encryption keys
- **[Backup & Disaster Recovery](Backup-Recovery)** - Backups, restores and drills
- **[HIPAA Security Features](Security-HIPAA)** - Security features aligned with HIPAA requirements

### 🛠️ Troubleshooting

- **[Error Codes](Error-Codes)** - What an on-screen LB-\* code means and how to resolve it
- **[Common Issues](Troubleshooting)** - Solutions to common problems
- **[Container Diagnostics](Troubleshooting#container--docker-diagnostics)** - Docker container issues
- **[Frontend Diagnostics](Troubleshooting#frontend--browser-diagnostics)** - Frontend not loading
- **[Backend Diagnostics](Troubleshooting#backend-service-diagnostics)** - API errors
- **[Database Diagnostics](Troubleshooting#database-diagnostics)** - Database connection problems

### 📖 Reference

- **[API Documentation](API-Reference)** - Complete API reference
- **[Database Schema](Database-Schema)** - Database structure
- **[Role System](Role-System)** - RBAC documentation
- **[Technology Stack](Technology-Stack)** - Tech stack details

---

## 🌟 Key Features

- ✅ **Modular Architecture** - Enable only what you need
- ✅ **HIPAA-Oriented Security** - Built with healthcare privacy and security standards in mind
- ✅ **Tamper-Evident Logging** - Each audit entry is chained to the one before it, so an edit or deletion shows
- ✅ **Role-Based Access Control** - Granular permissions
- ✅ **Progressive Web App** - Installable on iOS and Android, with a phone bottom tab bar and **Web Push to the lock screen** _(2026-08-07, opt-in via `PUSH_ENABLED`)_
- ✅ **Integration Ready** - Microsoft 365, Google Workspace, Salesforce
- ✅ **Guided Installation** - An interactive setup script for Unraid and an onboarding wizard on first start

---

## 🛠️ Technology Stack

| Component          | Technology                                                         |
| ------------------ | ------------------------------------------------------------------ |
| **Backend**        | Python 3.13, FastAPI, SQLAlchemy                                   |
| **Frontend**       | React 19, TypeScript 7.0, Vite 8.4                                 |
| **Database**       | MySQL 8.0+ (MariaDB 10.11+ for ARM)                                |
| **Cache**          | Redis 7+                                                           |
| **Authentication** | Passwords, passkeys, OIDC (Google, Microsoft, Authentik), TOTP MFA |
| **Encryption**     | AES-256-GCM, Argon2id                                              |
| **Container**      | Docker, Docker Compose                                             |

---

## 📊 Latest Updates

Each month's changes have their own page:
[January 2027](Recent-Changes-2027-01), [December](Recent-Changes-2026-12),
[November](Recent-Changes-2026-11), [October](Recent-Changes-2026-10),
[September](Recent-Changes-2026-09) and [August 2026](Recent-Changes-2026-08).
February to July 2026 are in the
[changelog archive](https://github.com/thegspiro/the-logbook/tree/main/docs/changelog).

---

## 🤝 Contributing

We welcome contributions! Please see our **[Contributing Guide](Contributing)** for details.

---

## 📄 License

This project is licensed under the MIT License - see the [LICENSE](https://github.com/thegspiro/the-logbook/blob/main/LICENSE) file for details.

---

## 🔗 Quick Links

- **[GitHub Repository](https://github.com/thegspiro/the-logbook)**
- **[Report an Issue](https://github.com/thegspiro/the-logbook/issues)**
- **[Request a Feature](https://github.com/thegspiro/the-logbook/issues/new)**
- **[Discussions](https://github.com/thegspiro/the-logbook/discussions)**

---

## 💬 Getting Help

1. **Check the [Troubleshooting Guide](Troubleshooting)** first
2. **Search [existing issues](https://github.com/thegspiro/the-logbook/issues)**
3. **Ask in [Discussions](https://github.com/thegspiro/the-logbook/discussions)**
4. **Create a [new issue](https://github.com/thegspiro/the-logbook/issues/new)** with details

---

**Ready to get started?** → **[Installation Guide](Installation)** or **[Unraid Deployment](Deployment-Unraid)**
