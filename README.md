<p align="center">
  <img src="static/logo.png" alt="The Logbook" width="200" />
</p>

# The Logbook

An open-source, modular intranet platform designed for fire departments, emergency services, healthcare organizations, and other institutions requiring secure internal communication and management systems.

## Features

- **Modular Architecture** — Enable only the modules you need
- **HIPAA-Oriented Security** — Built with healthcare privacy and security standards in mind (external review required for compliance certification)
- **Flexible Configuration** — Customize workflows, rules, and policies to match your organization
- **Tamper-Proof Logging** — Cryptographic audit trails with integrity verification
- **Multi-Tenancy Ready** — Host multiple organizations on a single installation
- **Integration Framework** — Connect with Microsoft 365, Google Workspace, and more
- **Role-Based Access Control** — Granular permissions with 31 default positions
- **Mobile Responsive** — Progressive Web App (PWA) support
- **Public Kiosk Displays** — Tablet-friendly pages for room QR code check-in, no login required
- **Unified Location System** — Single source of truth for all rooms, buildings, and venues across every module

## Core Modules

| Module                               | Description                                                                                                                                                       |
| ------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **User Management & Authentication** | Member profiles, roles, permissions, OAuth 2.0 SSO (Google, Microsoft), MFA                                                                                       |
| **Document Management**              | 7 system folders (SOPs, Policies, Forms, Reports, Training Materials, Meeting Minutes, General), custom folders, grid/list views, document viewer                 |
| **Communication Tools**              | Announcements, messaging, notifications                                                                                                                           |
| **Calendar & Scheduling**            | Week/month views, shift templates (day, night, morning), staffing requirements, optional platoon rotations (A/B/C) with leave-aware staffing and hold-over roster |
| **Dashboard**                        | Organization stats, training progress widget, member overview                                                                                                     |

## Modules

### Event Management

Event creation, editing, and duplication with type filtering. RSVP with admin overrides, recurring events (daily/weekly/monthly/yearly), event templates, file attachments, location booking conflict prevention, cancel notifications, organization timezone support, QR code check-in, self-check-in pages, check-out tracking, and analytics.

### Locations & Kiosk Display

Unified location management that serves as the single source of truth for rooms, buildings, and venues across all modules. Location Setup Wizard with address, building, floor, room, and capacity fields.

- **Kiosk Display** — Each location gets a non-guessable display URL (`/display/{code}`) designed for tablets left in rooms. The page automatically shows the current event's QR code and cycles to the next event. No authentication required on the display — auth happens on the scanning member's device.
- **Facility Bridge** — Facility Rooms own and synchronize their linked Location records for shared scheduling and check-in. Standalone Locations may optionally reference a Facility for context, but they do not create or update Facility Rooms.
- **Universal Picker** — Events, Training, and Meetings all reference the same `locations` table. Turning Facilities on or off never breaks location references.

### Training & Certification Tracking ([Documentation](docs/TRAINING_PROGRAMS.md))

- Multi-type requirements (hours, shifts, calls, skills, checklists)
- Phase-based program progression with manual and automatic advancement
- NFPA, NREMT, and Pro Board registry integration
- Member progress tracking and dashboard widgets
- Template system with duplication and versioning
- Prerequisite programs and concurrent enrollment controls
- Training session creation with approval workflow and location dropdown
- Member self-reported training submissions with an officer review/approval queue
- Percentage **or** point-based scoring on training records (e.g. 145/150)
- Check-in/check-out tracking integrated with events
- Milestone system with conditional reminders
- Officer dashboard, requirements management, and external training integration pages
- Compliance and competency matrix with frequency-aware evaluation

### Member Directory & Tracking

Member list, profiles, add/import, training history per member. Configurable drop notifications with CC recipients, personal email support, and editable email templates. Membership tiers (Probationary, Active, Senior, Life) with auto-advancement on credited years of service (time away between stints is not counted), tier-based training exemptions, and voting eligibility gated by meeting attendance.

### Meeting Minutes ([Documentation](docs/MEETING_MINUTES_MODULE.md))

- 8 meeting types (business, special, committee, board, trustee, executive, annual, other)
- Template system with configurable default sections per meeting type
- Dynamic sections with reordering, add/remove
- Draft, Review, Approved lifecycle with edit protection
- Publish approved minutes to Documents module as styled HTML
- Event linking and full-text search

### Custom Forms ([Documentation](docs/FORMS_MODULE.md))

- Drag-and-drop form builder with 15+ field types
- Public-facing forms via unique URL slugs with QR code generation
- Cross-module integrations (membership interest, equipment assignment)
- Submission management with filtering and export
- Member lookup fields for internal workflows
- Bot protection (honeypot), rate limiting, and input sanitization

### Elections & Voting

Full election system with ballots and candidate management.

### Inventory Management

Full CRUD with item types, status/condition tracking, category management, search and filtering. Barcode or QR labels, optional NFC tags for put-away and shelf audits, and a self-service kiosk where members borrow and return loaner gear by tapping their ID card.

### Compliance Management

Compliance tracking and auditing across training requirements, certifications, and member records.

### Facilities Management

Building and property management including maintenance, inspections, utilities, access keys, shutoff locations, capital projects, insurance, and occupants. Links to Locations for room-level data.

### Reports

Reports catalog with member, training, event, and compliance report categories.

### Additional Modules

| Module                       | Description                                                                                                                                                                                                                                                                                                                                                                                                                               |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Department Storefront**    | Optional store for member merchandise: catalog, sizes, name embroidery, ordering windows, and payment tracking (Venmo/PayPal/Cash App/Zelle), with a per-department rule for whether an unpaid order reaches the vendor or can be collected. The platform never takes a payment — it records what is owed and settles it. Nine notices, each with its own switch, a preview and a test send, and all of them editable in Email Templates. |
| **Module Configuration**     | Priority-based module overview system                                                                                                                                                                                                                                                                                                                                                                                                     |
| **Navigation Options**       | Configurable top and side navigation layouts                                                                                                                                                                                                                                                                                                                                                                                              |
| Vehicle/Apparatus Management | Vehicle and apparatus tracking                                                                                                                                                                                                                                                                                                                                                                                                            |
| Fundraising & Grants         | Grant application tracking and fundraising/donation management                                                                                                                                                                                                                                                                                                                                                                            |
| Budget & Finance Tracking    | Fiscal years, budgets, purchase/expense/check requests, and approval chains                                                                                                                                                                                                                                                                                                                                                               |
| Medical Screening            | Member medical screening records and compliance (PHI)                                                                                                                                                                                                                                                                                                                                                                                     |
| Prospective Members          | Applicant intake and membership pipeline                                                                                                                                                                                                                                                                                                                                                                                                  |
| Public Portal                | Public-facing event request and form submission portal                                                                                                                                                                                                                                                                                                                                                                                    |
| Integrations                 | Salesforce sync and third-party integration management                                                                                                                                                                                                                                                                                                                                                                                    |
| Skills Testing               | Skill test templates, sessions, and official record management                                                                                                                                                                                                                                                                                                                                                                            |
| Admin Hours                  | Member administrative-hours tracking and clock-in records                                                                                                                                                                                                                                                                                                                                                                                 |
| Operational Ranks            | Rank definitions and default rank permissions                                                                                                                                                                                                                                                                                                                                                                                             |
| Incident Reporting           | _Planned_                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Equipment Maintenance        | _Planned_                                                                                                                                                                                                                                                                                                                                                                                                                                 |

## Quick Start

### One-Line Install (Any Platform)

Works on Linux (Ubuntu, Debian, Fedora, CentOS, Alpine, Arch), macOS, and Raspberry Pi:

```bash
curl -sSL https://raw.githubusercontent.com/thegspiro/the-logbook/main/scripts/universal-install.sh | bash -s -- --public-url https://logbook.example.org
```

This automatically:

- ✅ Detects your OS and architecture (x86_64, ARM64, ARMv7)
- ✅ Installs Docker if needed
- ✅ Generates secure secrets
- ✅ Configures optimal settings for your hardware
- ✅ Starts all services

**Access:** `http://localhost:3000`

### Installation Profiles

Choose a profile based on your hardware:

| Profile    | RAM  | Best For                          |
| ---------- | ---- | --------------------------------- |
| `minimal`  | 3GB  | Raspberry Pi, small VPS           |
| `standard` | 4GB  | Most deployments (default)        |
| `full`     | 8GB+ | Large organizations, all features |

```bash
# Raspberry Pi / Low memory
curl -sSL .../universal-install.sh | bash -s -- --public-url https://logbook.example.org --profile minimal

# Standard (default)
curl -sSL .../universal-install.sh | bash -s -- --public-url https://logbook.example.org

# Full with Elasticsearch, S3 storage
curl -sSL .../universal-install.sh | bash -s -- --public-url https://logbook.example.org --profile full
```

### Platform-Specific Guides

<details>
<summary><strong>🐳 Docker (Manual)</strong></summary>

```bash
git clone https://github.com/thegspiro/the-logbook.git
cd the-logbook
cp .env.example .env

# Generate secrets (copy output to .env)
openssl rand -hex 32  # SECRET_KEY (64 hex chars)
openssl rand -hex 32  # ENCRYPTION_KEY (64 hex chars)
openssl rand -hex 16  # ENCRYPTION_SALT (32 hex chars)

docker compose up -d
```

> **Which `.env` file?** `.env.example` is the quick-start config (~30 variables) — fill in your secrets and go. If you need cloud storage (S3, Azure, GCS), OAuth/SSO (Google, Microsoft), SMS (Twilio), HIPAA tuning, or advanced security settings, copy `.env.example.full` instead. See [Choosing Your Configuration File](#choosing-your-configuration-file) below for details.

</details>

<details>
<summary><strong>🍓 Raspberry Pi</strong></summary>

```bash
# Automatic (recommended)
curl -sSL https://raw.githubusercontent.com/thegspiro/the-logbook/main/scripts/universal-install.sh | bash -s -- --public-url https://logbook.example.org --profile minimal

# Manual with ARM + minimal profiles
git clone https://github.com/thegspiro/the-logbook.git
cd the-logbook
cp .env.example .env
docker compose -f docker-compose.yml -f docker-compose.minimal.yml -f docker-compose.arm.yml up -d
```

</details>

<details>
<summary><strong>☁️ AWS / Azure / GCP</strong></summary>

```bash
# EC2/VM - SSH in, then:
curl -sSL https://raw.githubusercontent.com/thegspiro/the-logbook/main/scripts/universal-install.sh | bash -s -- --public-url https://logbook.example.org

# With a managed MySQL and Redis (RDS + ElastiCache, or another provider):
# set DB_HOST, DB_PORT, REDIS_HOST, REDIS_PORT and the TLS settings in .env,
# then layer the external-services override so the bundled ones stay off
docker compose -f docker-compose.yml -f docker-compose.prod.yml \
  -f docker-compose.external-services.yml up -d
```

See [AWS Deployment Guide](docs/deployment/aws.md) for detailed AWS instructions, [Azure Deployment Guide](docs/deployment/azure.md) for Azure, [Google Cloud Deployment Guide](docs/deployment/gcp.md) for Google Cloud, [DigitalOcean Deployment Guide](docs/deployment/digitalocean.md) for DigitalOcean, or [Production Deployment](wiki/Deployment-Production.md#cloud-platforms) for other cloud platforms.

</details>

<details>
<summary><strong>🖥️ Unraid</strong></summary>

```bash
curl -sSL https://raw.githubusercontent.com/thegspiro/the-logbook/main/unraid/unraid-setup.sh | bash
```

Access: `http://YOUR-UNRAID-IP:7880`

See [Unraid Quick Start](unraid/QUICK-START.md) for details.

</details>

<details>
<summary><strong>🖧 Proxmox VE</strong></summary>

```bash
# Create an LXC container with nesting enabled, then inside it:
curl -fsSL https://get.docker.com | sh
git clone https://github.com/thegspiro/the-logbook.git /opt/the-logbook
cd /opt/the-logbook
cp .env.example .env
# Edit .env with your settings (set strong secrets + ENVIRONMENT=production)
# The bundled MySQL/Redis speak plaintext, and the production override refuses
# to boot against them unless you accept that explicitly (as the installers do):
echo "SECURITY_REQUIRE_TLS=false" >> .env
# Layer the production override so the deployment is hardened (no --reload,
# docs disabled, HTTPS enforced) instead of the base development posture:
docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d
```

Access: `http://YOUR-LXC-IP:3000`

See [Proxmox Deployment Guide](docs/deployment/proxmox.md) for details.

</details>

<details>
<summary><strong>💾 Synology NAS</strong></summary>

```bash
# SSH into your Synology NAS, then:
sudo mkdir -p /volume1/docker/the-logbook
cd /volume1/docker/the-logbook
sudo git clone https://github.com/thegspiro/the-logbook.git .
sudo cp .env.example .env
# Edit .env with your settings (set strong secrets + ENVIRONMENT=production)
# The bundled MySQL/Redis speak plaintext, and the production override refuses
# to boot against them unless you accept that explicitly (as the installers do):
echo "SECURITY_REQUIRE_TLS=false" | sudo tee -a .env
# Layer the production override for a hardened deployment:
sudo docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d
```

Access: `http://YOUR-NAS-IP:3000`

See [Synology Deployment Guide](docs/deployment/synology.md) for details.

</details>

<details>
<summary><strong>🔧 Traditional (No Docker)</strong></summary>

```bash
git clone https://github.com/thegspiro/the-logbook.git
cd the-logbook
./install.sh --traditional
```

Installs directly with systemd services (Ubuntu/Debian only).

</details>

### Choosing Your Configuration File

Two environment templates are provided. Choose the one that fits your deployment:

|                 | `.env.example`                | `.env.example.full`                         |
| --------------- | ----------------------------- | ------------------------------------------- |
| **Best for**    | Quick setup, most deployments | Production hardening, advanced integrations |
| **Variables**   | ~30                           | ~100+                                       |
| **Default env** | `development`                 | `development`                               |
| **Setup time**  | 5 minutes                     | 15–30 minutes                               |

**Use `.env.example` (recommended start)** if you want to get running quickly with sensible defaults. It covers security keys, database, Redis, CORS, ports, timezone, basic module toggles, email, and backups. This is sufficient for most single-server deployments.

```bash
cp .env.example .env
```

**Use `.env.example.full`** if you need any of the following:

- Cloud file storage (AWS S3, Azure Blob, Google Cloud Storage)
- OAuth / SSO providers (Microsoft Azure AD, Google OAuth)
- SMS notifications (Twilio)
- Fine-grained HIPAA controls (session timeout, password age, audit retention)
- Advanced security (IP whitelisting, geofencing, account lockout tuning, cookie settings)
- Feature flags, compliance toggles (GDPR, CCPA, Section 508)
- Infrastructure ports (Nginx, Elasticsearch, MinIO, MailHog)
- Development tools (database seeding, profiling, mock email/SMS)

```bash
cp .env.example.full .env
```

Both files include inline comments explaining every variable and commands to generate required secrets. You can always start with `.env.example` and add variables from `.env.example.full` later as your needs grow — they are fully compatible.

### First Time Setup

After starting the containers:

1. Open `http://localhost:3000` in your browser
2. Complete the onboarding wizard (organization setup, admin account)
3. Configure modules and settings as needed
4. Add locations via the Location Setup Wizard (enables kiosk displays)
5. Set up email notifications (optional)

For API access: `http://localhost:3001/docs` (development only — API docs are disabled in the production configuration)

See the [Onboarding Guide](ONBOARDING.md) or the [project Wiki](https://github.com/thegspiro/the-logbook/wiki) for detailed instructions.

## Supported Platforms

| Platform                                                 | Architecture  | Profile           | Status           |
| -------------------------------------------------------- | ------------- | ----------------- | ---------------- |
| **Linux** (Ubuntu, Debian, Fedora, CentOS, Alpine, Arch) | x86_64        | All               | ✅ Full support  |
| **macOS** (Intel & Apple Silicon)                        | x86_64, ARM64 | All               | ✅ Full support  |
| **Windows** (WSL2)                                       | x86_64        | All               | ✅ Full support  |
| **Raspberry Pi 4/5**                                     | ARM64         | minimal, standard | ✅ Full support  |
| **Raspberry Pi 3**                                       | ARMv7         | —                 | ❌ Not supported |
| **AWS** (EC2 VM)                                         | x86_64, ARM64 | All               | ✅ Full support  |
| **Azure** (VM)                                           | x86_64        | All               | ✅ Full support  |
| **Google Cloud** (Compute Engine VM)                     | x86_64        | All               | ✅ Full support  |
| **DigitalOcean** (Droplet)                               | x86_64        | All               | ✅ Full support  |
| **Proxmox VE** (LXC, VM)                                 | x86_64        | All               | ✅ Full support  |
| **Synology NAS** (DS+, XS+ series)                       | x86_64        | minimal, standard | ✅ Full support  |
| **Unraid**                                               | x86_64        | standard          | ✅ Optimized     |

Every cloud row means the Docker Compose stack on a virtual machine. Container
services — AWS ECS and Fargate, Azure Container Instances, Google Cloud Run,
DigitalOcean App Platform — are not supported: the repository ships no
definitions for them, and they would need the persistent `uploads` and
`audit_archives` volumes, the ClamAV sidecar and the startup migration lock
re-created by hand.

ARMv7 (32-bit) hosts cannot run the stack: the ClamAV image every profile requires is published for amd64, arm64 and ppc64le only.

## Documentation

**[The Logbook Wiki](https://github.com/thegspiro/the-logbook/wiki)** — Comprehensive documentation including installation, configuration, troubleshooting, and development guides.

**[thelogbook.us](https://thelogbook.us/)** — The public documentation site _(2026-11-23)_: the [training guides](docs/training/README.md), the wiki's setup and administration pages and the reference docs, with search, an FAQ and a Videos page. It is built from the Markdown in this repository, unedited, by [`docs-site/`](docs-site/README.md) (MkDocs with Material for MkDocs, served by one nginx container); a merge to `main` publishes the image `ghcr.io/thegspiro/the-logbook-docs`. Review rotations, audits, agent rules, video scripts and red-team reports are kept off it. It opens on a home page with **Features** and **Why The Logbook** pages beside the guides, in the application's own colours and logo _(2026-11-24)_. To preview it locally or run your own copy, see [`docs-site/README.md`](docs-site/README.md); a hosted copy runs on its own isolated Docker network behind its own Cloudflare Tunnel, with no host port published.

### Getting Started

- [Onboarding Guide](ONBOARDING.md) — First-time setup wizard
- [Contributing Guide](CONTRIBUTING.md) — How to contribute

### Deployment

- [General Deployment Guide](docs/DEPLOYMENT.md) — Overview of all deployment methods
- [AWS Deployment](docs/deployment/aws.md) — EC2, RDS, and ElastiCache
- [Azure Deployment](docs/deployment/azure.md) — Azure VM, Azure Database for MySQL, and Azure Managed Redis
- [Google Cloud Deployment](docs/deployment/gcp.md) — Compute Engine, Cloud SQL for MySQL, and Memorystore for Redis
- [DigitalOcean Deployment](docs/deployment/digitalocean.md) — Droplet, Managed MySQL, and Managed Valkey
- [Proxmox Deployment](docs/deployment/proxmox.md) — LXC and VM
- [Synology NAS Deployment](docs/deployment/synology.md) — Docker on Synology DS+/XS+
- [Unraid Quick Start](unraid/QUICK-START.md) — One-command Unraid setup
- [Unraid Setup Guide](docs/deployment/unraid.md) — Full Unraid install, configuration, HTTPS, backups, and updating
- [Docker Build & Publish](docs/DOCKER-BUILD-PUBLISH.md) — Docker image management

### Modules & Features

- [Training Programs](docs/TRAINING_PROGRAMS.md) — Training management, requirements, certifications
- [Training Module Backend](backend/app/docs/TRAINING_MODULE.md) — Backend API for training
- [Meeting Minutes](docs/MEETING_MINUTES_MODULE.md) — Minutes management, templates, document publishing
- [Custom Forms](docs/FORMS_MODULE.md) — Form builder, public forms, cross-module integrations
- [Public API](docs/PUBLIC_API_DOCUMENTATION.md) — Public forms and kiosk display endpoints
- [Drop Notifications](docs/DROP_NOTIFICATIONS.md) — Configurable notifications, CC recipients, email templates
- [Application Pages](APPLICATION_PAGES.md) — Complete page inventory and route map
- [Role System](ROLE_SYSTEM_README.md) — Role-based access control (31 default positions)

### Development

- [Python Backend Guide](wiki/Development-Backend.md) — Backend development
- [TypeScript Safeguards](docs/TYPESCRIPT_SAFEGUARDS.md) — Multi-layer build protection
- [Testing Guide](TESTING.md) — Test suites for onboarding and event components

### Security & Troubleshooting

- [Security Guide](SECURITY.md) — Security policy and compliance
- [Compliance Hub](docs/COMPLIANCE.md) — Framework alignment, control inventory, known gaps
- [Backup & Disaster Recovery](docs/BACKUP.md) — Backups, restore drills, RTO/RPO
- [Key Rotation](docs/KEY_ROTATION.md) — Rotating encryption keys safely
- [Post-Quantum TLS](docs/POST_QUANTUM_TLS.md) — Quantum-resistant key exchange for the browser connection
- [Troubleshooting Guide](docs/TROUBLESHOOTING.md) — All modules including locations, kiosk, and training
- [Deployment Troubleshooting](docs/TROUBLESHOOTING.md#container--docker-diagnostics) — Docker and deployment issues (same guide, Docker section)

## Technology Stack

| Layer              | Technologies                                      |
| ------------------ | ------------------------------------------------- |
| **Backend**        | Python 3.13, FastAPI, SQLAlchemy (async), Alembic |
| **Frontend**       | React 19, TypeScript, Tailwind CSS                |
| **Database**       | MySQL 8.0+                                        |
| **Cache**          | Redis 7+                                          |
| **Search**         | Elasticsearch (optional)                          |
| **File Storage**   | Local, S3, Azure Blob, Google Cloud Storage       |
| **Authentication** | OAuth 2.0 (Google, Microsoft), TOTP-based MFA     |

## Security & Compliance

- **Password Security** — Argon2id hashing (OWASP recommended)
- **Encryption** — AES-256 at rest for sensitive data, TLS 1.3 in transit
- **Multi-Factor Authentication** — TOTP-based 2FA
- **Tamper-Proof Audit Logs** — Blockchain-inspired hash chain with enforced 7-year retention (signed archives before purge) and optional off-host shipping to a SIEM
- **Session Security** — JWT with automatic timeout
- **Rate Limiting** — Brute force protection (5 failed attempts = 15-minute lockout by default; wrong two-factor codes count toward it)
- **Input Sanitization** — XSS and SQL injection prevention
- **HIPAA-Oriented Security** — PHI encryption, audit retention, access controls (external audit required for compliance certification)
- **Section 508 Accessible** — WCAG 2.1 Level AA compliance
- **Public Endpoints** — Kiosk displays and public forms use non-guessable codes; no sensitive data exposed
- **Member Privacy Rights** — self-service personal-data export, consent tracking (photo use, roster listing, SMS), and an anonymization workflow that scrubs a departed member's PII while retaining operational history
- **Records Retention** — per-department retention schedules with safety floors, enforced daily; official records (documents, minutes) are never auto-deleted
- **Key Rotation** — encryption keys rotate with no downtime via a legacy-key ring and a drain script
- **Supply Chain** — Dependabot, blocking dependency audits (pip-audit, npm audit, Trivy), secret scanning, and an SPDX SBOM per CI run
- **Vulnerability Disclosure** — RFC 9116 `/.well-known/security.txt` on every deployment

See [SECURITY.md](SECURITY.md) for comprehensive security documentation and
[docs/COMPLIANCE.md](docs/COMPLIANCE.md) for the compliance hub — framework
alignment (HIPAA, ISO/IEC 27001/27701/22301, WCAG, NFPA), a control inventory
usable as audit evidence, and honestly-tracked gaps.

**Important**: While this software provides security features, organizations are responsible for proper configuration, staff training, and ongoing compliance with applicable regulations.

## License

This project is licensed under the MIT License — see the [LICENSE](LICENSE) file for details.

## Contributing

Please read [CONTRIBUTING.md](CONTRIBUTING.md) for details on our code of conduct and the process for submitting pull requests.

## Support

- **Documentation**: [The Logbook Wiki](https://github.com/thegspiro/the-logbook/wiki)
- **Documentation site**: https://thelogbook.us/ (built from this repository; see [docs-site/README.md](docs-site/README.md))
- **Issues**: https://github.com/thegspiro/the-logbook/issues
- **Discussions**: https://github.com/thegspiro/the-logbook/discussions
- **Security**: [SECURITY.md](SECURITY.md)
