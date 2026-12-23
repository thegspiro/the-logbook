# GitHub Wiki Setup for The Logbook

This directory contains all the wiki pages for The Logbook project. These pages are designed to be deployed to the GitHub Wiki.

---

## 📚 What's Included

### Core Pages

- **Home.md** - Wiki home page with overview and navigation
- **\_Sidebar.md** - Navigation sidebar for all wiki pages

### Getting Started

- **Installation.md** - Complete installation guide for all platforms
- **Onboarding.md** - First-time setup wizard guide
- **Quick-Reference.md** - Common commands and quick solutions

### Deployment & Configuration

- **Deployment-Unraid.md** - Installing, updating and troubleshooting on Unraid
- **Deployment-Docker.md** - Docker Compose installation and operations
- **Deployment-Production.md** - HTTPS, backups, monitoring and cloud platforms
- **Configuration-Environment.md** - Environment variables reference
- **Configuration-Modules.md** - Module configuration
- **Configuration-Security.md** - Security settings

### Development

- **Development-Backend.md** - Python/FastAPI backend development
- **Development-Frontend.md** - React/TypeScript frontend development
- **Contributing.md** - Contribution guidelines

### Modules

Per-module pages are listed in full in `_Sidebar.md`. Added most recently:

- **Module-Governance-Org-Chart.md** — the department's chain of command (`/governance/org-chart`), added 2026-08-24
- **Module-Testing-Checklist.md** — the pre-launch walkthrough, which became a switched-off-by-default module on 2026-08-27
- **Module-Short-Links.md** — the department's own link shortener (`/links`, `/go/<short name>`), a switched-off-by-default module added 2026-12-04

### Release handoffs

One page per month (`Recent-Changes-YYYY-MM.md`), each holding one section per
documentation pass, newest first. A pass adds its section at the top of the
current month's page; a new month starts a new page. The current one is
**Recent-Changes-2026-12.md**; `_Sidebar.md` links every month.

### Security

- **Security-Overview.md** - Security policy and compliance
- **Security-Authentication.md** - Auth systems (local, OAuth/OIDC, MFA)
- **Security-Encryption.md** - Encryption implementation
- **Security-Audit-Logging.md** - Tamper-evident audit trails
- **Security-HIPAA.md** - Security features aligned with HIPAA requirements

### Troubleshooting

- **Troubleshooting.md** — _generated at publish time_ from `docs/TROUBLESHOOTING.md`; there is no copy of it in this directory to edit. `setup-wiki.sh` writes it into the wiki clone with a do-not-edit header
  The per-area pages (Containers / Frontend / Backend / Database) were consolidated into that same guide on 2026-08-08 and now live in it as the **Container & Docker**, **Frontend & Browser**, **Backend Service** and **Database Diagnostics** sections. They were never in `setup-wiki.sh`'s publish list, so the sidebar links to them had been dead on the published wiki.

### Reference

- **Role-System.md** - RBAC documentation
- **API-Reference.md** - Complete API documentation
- **Database-Schema.md** - Database structure
- **Technology-Stack.md** - Tech stack details

---

## 🤖 Publishing Is Automatic

A merge to `main` that changes anything under `wiki/`, or either of the two
files the generated pages are built from (`docs/TROUBLESHOOTING.md`,
`docs/ERROR_CODES.md`), publishes the wiki. The **Wiki Publish** workflow
(`.github/workflows/wiki-publish.yml`) runs `setup-wiki.sh`, the same script
described below, so a page merged to `main` appears on the Wiki tab a minute
or two later with nothing to run by hand.

- **Only `main` is published.** A pull request does not publish, and a manual
  run started from another branch is skipped: its job does not run.
- **A run publishes the tip of `main` as it is when the job starts**, not the
  commit that started it. Publishes queue rather than overlap, so re-running an
  old run cannot put older pages back. A change to the workflow file itself
  also starts a publish.
- **To publish again without a change**, open Actions → Wiki Publish → Run
  workflow, on `main`.
- **Each wiki commit names the commit on `main` it came from**, so a page on
  the wiki can be traced back to the change that produced it.
- **An edit made on the Wiki tab itself is overwritten** by the next publish
  of that page. Change the file under `wiki/` instead.
- **If a publish fails**, the workflow run is red and the wiki keeps its
  previous content. The script's own refusals (an uncommitted or symlinked
  image, a hand-made `Troubleshooting.md`) fail the run with the same message
  they print by hand.

The script still works by hand, for a fork or a first-time setup:

## 🚀 Quick Setup (Automated)

### Method 1: Using the Setup Script (Recommended)

```bash
cd wiki
./setup-wiki.sh
```

This will:

1. Clone your GitHub Wiki repository
2. Copy all wiki pages
3. Commit and push to GitHub
4. Display the wiki URL

**Done!** Your wiki is now live at: `https://github.com/thegspiro/the-logbook/wiki`

---

## 📖 Manual Setup

If you prefer to set up the wiki manually:

### Step 1: Enable Wiki on GitHub

1. Go to https://github.com/thegspiro/the-logbook/settings
2. Scroll to "Features" section
3. Check "✓ Wikis"
4. Click "Save"

### Step 2: Clone Wiki Repository

```bash
# Clone the wiki repo (separate from main repo)
git clone https://github.com/thegspiro/the-logbook.wiki.git
cd the-logbook.wiki
```

### Step 3: Copy Wiki Pages

```bash
# Copy all wiki files from this directory
cp /path/to/the-logbook/wiki/*.md .

# Troubleshooting.md is generated, not stored here — add it too
cp /path/to/the-logbook/docs/TROUBLESHOOTING.md Troubleshooting.md
```

The script does more than this copy: it leaves out this README, builds
`Error-Codes.md` from `docs/ERROR_CODES.md`, and copies `images/`. Prefer it.

### Step 4: Commit and Push

```bash
# Add all files
git add .

# Commit
git commit -m "Initial wiki setup with comprehensive documentation"

# Push to GitHub
git push origin master
```

### Step 5: Verify

Visit: https://github.com/thegspiro/the-logbook/wiki

---

## 🔄 Updating the Wiki

Merging to `main` publishes on its own; see
[Publishing Is Automatic](#-publishing-is-automatic). To publish by hand:

### Automated Update

```bash
cd wiki
./setup-wiki.sh
```

### Manual Update

```bash
# Make changes to wiki/*.md files
# Then:

cd ../the-logbook.wiki
cp ../the-logbook/wiki/*.md .
git add .
git commit -m "Update wiki pages"
git push origin master
```

---

## 📝 Adding New Wiki Pages

### 1. Create the Page

Create a new markdown file in the `wiki/` directory:

```bash
cd wiki
nano My-New-Page.md
```

### 2. Add to Sidebar

Edit `_Sidebar.md` and add your page:

```markdown
### My Section

- [My New Page](My-New-Page)
```

### 3. Link from Other Pages

Link to your page from relevant pages:

```markdown
See [My New Page](My-New-Page) for more details.
```

### 4. Deploy

```bash
./setup-wiki.sh
```

---

## 🎨 Wiki Page Guidelines

### File Naming

- Use `Title-Case-With-Hyphens.md`
- No spaces in filenames
- Use descriptive names

**Examples:**

- ✅ `Deployment-Unraid.md`
- ✅ `Configuration-Environment.md`
- ❌ `deployment unraid.md`
- ❌ `config.md`

### Page Structure

```markdown
# Page Title

Brief introduction paragraph.

---

## Section 1

Content here...

### Subsection 1.1

More details...

---

## Section 2

More content...

---

**See also:** [Related Page 1](Page-1) | [Related Page 2](Page-2)
```

### Internal Links

```markdown
[Link Text](Page-Name)
```

**Example:**

```markdown
See the [Installation Guide](Installation) for setup instructions.
```

### External Links

```markdown
[Link Text](https://full-url.com)
```

### Links to Files in the Main Repository

```markdown
[docs/BACKUP.md](https://github.com/thegspiro/the-logbook/blob/main/docs/BACKUP.md)
```

Use the absolute `blob/main` URL, never a relative `../docs/BACKUP.md`. The
relative form resolves while browsing this directory on GitHub, and the docs
link checker accepts it, but the published wiki lives at
`github.com/thegspiro/the-logbook/wiki/<Page>`, where `../docs/...` resolves to
a path that does not exist. The sidebar carried twelve such links to modules
that had no wiki page. If a topic a reader needs only exists under `docs/`, give
it a wiki page and link to that page.

### Images

Put the file in `wiki/images/` and reference it relative to the page:

```markdown
![Members list with the filter row open](images/members-filter.png)
```

`setup-wiki.sh` copies the whole `images/` directory into the wiki clone, so
that path resolves once published. The directory is the **only** place a wiki
image can live — nothing else in this directory is published but `*.md`.

Three things follow from that, worth knowing before adding one:

- **The path is checked, and so is its location.** `scripts/check_docs_links.py`
  resolves image targets as files and additionally rejects a wiki image that
  lands outside `images/` — pointing at `../docs/training/images/…` would
  resolve fine in this repository and still publish broken, since that
  directory is not copied. Those checks are the reason to prefer a relative
  path over an absolute `raw.githubusercontent.com` URL, which cannot be
  verified.
- **Only committed files are published.** The publish copies tracked files
  only, so a scratch capture or editor artifact sitting in `images/` is left
  behind and named in the output rather than pushed to a public wiki
  unreviewed. Commit an image before expecting it to appear.
- **Deleting an image here deletes it from the published wiki.** The
  destination is cleared before every copy — including when you delete the
  last image and the directory goes with it — so the live wiki matches this
  one rather than accumulating every image ever published.
- **Images are committed to this repository**, where they are reviewable in a
  pull request alongside the page that uses them. Keep them reasonably sized —
  `docs/training/images/` is about 117 MB across more than 1,300 captures, and the wiki does not
  need that scale.

An external URL still works where the image genuinely lives elsewhere (a shields.io
badge, say), and is not link-checked:

```markdown
![License](https://img.shields.io/badge/License-MIT-green.svg)
```

### Code Blocks

````markdown
```bash
docker compose up -d
```
````

### Tables

```markdown
| Column 1 | Column 2 |
| -------- | -------- |
| Value 1  | Value 2  |
```

### Alerts/Callouts

```markdown
**⚠️ Warning:** Important information

**✅ Tip:** Helpful suggestion

**❌ Don't:** What to avoid
```

---

## 🗂️ Wiki Structure

### Current Organization

```
Home.md (landing page)
├── Getting Started
│   ├── Installation
│   ├── Onboarding
│   └── Quick-Reference
├── Deployment
│   ├── Deployment-Unraid
│   ├── Deployment-Docker
│   └── Deployment-Production
├── Configuration
│   ├── Configuration-Environment
│   ├── Configuration-Modules
│   └── Configuration-Security
├── Development
│   ├── Development-Backend
│   ├── Development-Frontend
│   └── Contributing
├── Modules
│   ├── Module-Training
│   ├── Module-Elections
│   └── ...
├── Security
│   ├── Security-Overview
│   ├── Security-Authentication
│   └── ...
├── Troubleshooting
│   ├── Troubleshooting
│   └── (per-area diagnostics are sections inside Troubleshooting)
└── Reference
    ├── API-Reference
    ├── Database-Schema
    └── ...
```

---

## 🔧 Maintenance

### Syncing with Documentation

Wiki pages are edited here, not copied from other files. When a document under
`docs/` changes, update the wiki page that covers the same subject in the same
pull request. `Security-Overview.md` in particular is its own page: do not
overwrite it with `SECURITY.md`.

> **Troubleshooting and Error Codes are the exceptions.** `Troubleshooting.md`
> is generated from `docs/TROUBLESHOOTING.md` by `setup-wiki.sh` itself, so it is always
> current as of the last publish and there is nothing here to copy or edit.
> That guide is the single source for troubleshooting content — the former
> `docs/troubleshooting/README.md` and the hand-maintained wiki copy were
> consolidated into it after the three drifted apart.
>
> **Development-Backend** is the maintained backend guide; `docs/backend/python-backend.md` only points to it.

### Regular Updates

Recommended schedule:

- Publishing needs no schedule: each merge to `main` that touches `wiki/`
  (or the two generated sources) publishes it
- Review and update troubleshooting quarterly

---

## 📋 Checklist for New Wiki Pages

- [ ] Create `.md` file with proper naming
- [ ] Add clear title and introduction
- [ ] Include code examples where appropriate
- [ ] Add internal links to related pages
- [ ] Update `_Sidebar.md` with new page link
- [ ] Link from relevant existing pages
- [ ] Test all links after deployment
- [ ] Merge to `main` — the Wiki Publish workflow deploys it (or run `./setup-wiki.sh` by hand on a fork)

---

## 🐛 Troubleshooting Wiki Setup

### Permission Denied When Pushing

```bash
# Make sure you're authenticated with GitHub
gh auth login

# Or use SSH
git remote set-url origin git@github.com:thegspiro/the-logbook.wiki.git
```

### Wiki Not Enabled

1. Go to repository Settings
2. Check "Wikis" under Features
3. Save changes
4. Try cloning again

### Changes Not Showing

- Clear browser cache
- Wait a few seconds for GitHub to rebuild
- Check you pushed to `master` branch
- Verify files were committed: `git log`

### Script Fails

```bash
# Run with debug output
bash -x setup-wiki.sh

# Check permissions
chmod +x setup-wiki.sh

# Ensure you're in wiki directory
pwd  # Should end with /wiki
```

---

## 📊 Wiki Statistics

Published pages: **80** (78 in this directory, plus the generated
Troubleshooting and Error-Codes)
Total lines in this directory: **~46,000**
Coverage:

- ✅ Installation & Setup
- ✅ Deployment (all platforms)
- ✅ Configuration
- ✅ Development
- ✅ Security
- ✅ Troubleshooting
- ✅ API Reference

---

## 🤝 Contributing to Wiki

See **[Contributing Guide](../CONTRIBUTING.md)** for guidelines.

Wiki-specific tips:

- Keep pages focused on one topic
- Use clear, simple language
- Include lots of code examples
- Add screenshots where helpful
- Update sidebar when adding pages
- Test all internal links

---

## 🔗 Useful Links

- **GitHub Wiki:** https://github.com/thegspiro/the-logbook/wiki
- **Main Repository:** https://github.com/thegspiro/the-logbook
- **Issues:** https://github.com/thegspiro/the-logbook/issues
- **Discussions:** https://github.com/thegspiro/the-logbook/discussions

---

## 📞 Need Help?

- **GitHub Wiki Docs:** https://docs.github.com/en/communities/documenting-your-project-with-wikis
- **Markdown Guide:** https://www.markdownguide.org/
- **Create Issue:** https://github.com/thegspiro/the-logbook/issues/new

---

**Ready to deploy?** Merge to `main` and the Wiki Publish workflow puts it live in a minute or two; on a fork, run `./setup-wiki.sh`. 🚀
