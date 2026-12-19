#!/bin/bash
# ============================================
# THE LOGBOOK - GITHUB WIKI SETUP SCRIPT
# ============================================
# This script automates the deployment of wiki pages to GitHub Wiki
#
# Usage:
#   ./setup-wiki.sh
#
# What it does:
#   1. Clones the GitHub Wiki repository
#   2. Copies all wiki pages
#   3. Commits and pushes to GitHub
# ============================================

set -e  # Exit on error

# Colors for output
GREEN='\033[0;32m'
BLUE='\033[0;34m'
YELLOW='\033[1;33m'
RED='\033[0;31m'
NC='\033[0m' # No Color

# Configuration
REPO_OWNER="thegspiro"
REPO_NAME="the-logbook"
WIKI_REPO_URL="https://github.com/${REPO_OWNER}/${REPO_NAME}.wiki.git"
WIKI_DIR="../../the-logbook.wiki"

echo -e "${BLUE}============================================${NC}"
echo -e "${BLUE}THE LOGBOOK - GitHub Wiki Setup${NC}"
echo -e "${BLUE}============================================${NC}"
echo ""

# Check if we're in the wiki directory
if [ ! -f "Home.md" ]; then
    echo -e "${RED}Error: Please run this script from the wiki/ directory${NC}"
    exit 1
fi

# Check if git is installed
if ! command -v git &> /dev/null; then
    echo -e "${RED}Error: git is not installed${NC}"
    exit 1
fi

# Step 1: Clone Wiki Repository
echo -e "${BLUE}Step 1: Cloning GitHub Wiki repository...${NC}"

if [ -d "$WIKI_DIR" ]; then
    echo -e "${YELLOW}Wiki directory already exists. Updating...${NC}"
    cd "$WIKI_DIR"
    # Named remote and branch: the clone .github/workflows/wiki-publish.yml
    # prepares is not guaranteed an upstream, and a bare `git pull` stops
    # there. A wiki's only branch is master.
    git pull origin master
    cd - > /dev/null
else
    echo "Cloning $WIKI_REPO_URL"
    git clone "$WIKI_REPO_URL" "$WIKI_DIR"
fi

echo -e "${GREEN}✓ Wiki repository ready${NC}"
echo ""

# Step 2: Copy Wiki Files
echo -e "${BLUE}Step 2: Copying wiki pages...${NC}"

# Every page in this directory is published, discovered rather than listed.
#
# This used to be a hand-maintained array of eleven filenames. Nobody updated it
# when a page was added, so by 2026-08 there were 41 pages here and 11 being
# published — and _Sidebar.md, which IS published, linked to 28 of the missing
# ones. Every one of those sidebar entries was a dead link on the live wiki, and
# editing a page like Module-Training.md changed nothing a reader could see.
#
# That is the same failure the generated Troubleshooting page below was
# introduced to stop, one level up: a second place that has to be updated by
# hand will eventually disagree with the first. A glob cannot fall behind.
#
# Two deliberate exclusions:
#   README.md          — maintainer instructions for this directory, not a page.
#                        GitHub Wikis have no index page, so a published README
#                        would appear as a stray "README" entry.
#   Troubleshooting.md — generated below from docs/TROUBLESHOOTING.md. It should
#                        not exist here; the guard catches it if someone
#                        re-creates one by hand.
#   Error-Codes.md     — generated below from docs/ERROR_CODES.md, same reason.
WIKI_EXCLUDE=("README.md" "Troubleshooting.md" "Error-Codes.md")

if [ -f "Troubleshooting.md" ]; then
    echo -e "${RED}✗${NC} wiki/Troubleshooting.md exists but is generated from"
    echo -e "  docs/TROUBLESHOOTING.md at publish time. Delete it and add any"
    echo -e "  new entries to docs/TROUBLESHOOTING.md instead."
    exit 1
fi

if [ -f "Error-Codes.md" ]; then
    echo -e "${RED}✗${NC} wiki/Error-Codes.md exists but is generated from"
    echo -e "  docs/ERROR_CODES.md at publish time. Delete it and add any"
    echo -e "  new codes to docs/ERROR_CODES.md instead."
    exit 1
fi

WIKI_FILES=()
for file in *.md; do
    skip=""
    for excluded in "${WIKI_EXCLUDE[@]}"; do
        [ "$file" = "$excluded" ] && skip=1 && break
    done
    [ -n "$skip" ] && continue
    WIKI_FILES+=("$file")
done

if [ ${#WIKI_FILES[@]} -eq 0 ]; then
    echo -e "${RED}Error: no wiki pages found to publish${NC}"
    exit 1
fi

# Copy each file
for file in "${WIKI_FILES[@]}"; do
    cp "$file" "$WIKI_DIR/"
    echo -e "${GREEN}✓${NC} Copied $file"
done

echo -e "${GREEN}✓${NC} ${#WIKI_FILES[@]} pages staged for publication"

# Pages merged into others and deleted here. The copy above is additive and the
# wiki clone persists between runs, so a page deleted from wiki/ would otherwise
# stay published forever with its last, stale content. This is a named list and
# not "remove whatever wiki/ lacks", because pages can also be created directly
# on the live wiki and a sweep would silently delete them. Add a page here in
# the same change that deletes it from wiki/.
WIKI_RETIRED=(
    "Unraid-Quick-Start.md"
    "Deployment-Guide.md"
    # Per-pass change logs, merged into Recent-Changes-YYYY-MM.md.
    "Recent-Changes-2026-08-10-to-16.md"
    "Recent-Changes-2026-08-12-to-14.md"
    "Recent-Changes-2026-08-15-to-16.md"
    "Recent-Changes-2026-08-16-to-17.md"
    "Recent-Changes-2026-08-17-to-19.md"
    "Recent-Changes-2026-08-19-to-23.md"
    "Recent-Changes-2026-08-23-to-24.md"
    "Recent-Changes-2026-08-24-to-31.md"
    "Recent-Changes-2026-08-31-to-09-06.md"
    "Recent-Changes-2026-09-06-to-09-12.md"
    "Recent-Changes-2026-09-12-to-09-15.md"
    "Recent-Changes-2026-09-15-to-09-23.md"
    "Recent-Changes-2026-09-24-to-10-04.md"
    "Recent-Changes-2026-10-03-to-10-04.md"
    "Recent-Changes-2026-10-04-to-10-05.md"
    "Recent-Changes-2026-10-05-to-10-06.md"
    "Recent-Changes-2026-10-06-to-10-07.md"
    "Recent-Changes-2026-10-07-to-10-08.md"
    "Recent-Changes-2026-10-08-to-10-11.md"
    "Recent-Changes-2026-10-11-to-10-12.md"
)

for file in "${WIKI_RETIRED[@]}"; do
    if [ -f "$file" ]; then
        echo -e "${RED}✗${NC} $file is listed in WIKI_RETIRED but exists in wiki/."
        echo -e "  Remove it from WIKI_RETIRED or delete the page, then publish."
        exit 1
    fi
    if [ -f "$WIKI_DIR/$file" ]; then
        rm "$WIKI_DIR/$file"
        echo -e "${GREEN}✓${NC} Removed retired page $file"
    fi
done

# Images travel with the pages.
#
# This script copied *.md and nothing else until 2026-09-06, which meant a wiki
# page could not show a screenshot at all. Nothing failed: `cp` was never asked
# for the image, so the publish succeeded and the page rendered a broken image
# on the live wiki. wiki/README.md had recommended exactly that relative-path
# syntax since the directory was created, and Module-Training.md carries three
# screenshot briefs that could not have been filled.
#
# The whole directory is copied rather than a list of files, for the same
# reason the page glob above is a glob: a hand-maintained list falls behind.
#
# The destination is removed first because the wiki clone PERSISTS between runs
# (this script pulls it when it already exists). A plain copy is additive, so
# an image deleted here would stay published forever, and a page renamed from
# under one would leave an orphan nobody ever looks at.
WIKI_IMAGES_DIR="images"

# The clear runs UNCONDITIONALLY, before the copy, and that ordering is the
# whole point. Deleting the last image removes the directory too — git cannot
# track an empty one — so a clear nested inside an `if [ -d images ]` would be
# skipped in exactly the case that needs it, stranding every published image in
# the persistent clone forever.
#
# ${WIKI_DIR:?} refuses to expand to bare "/images" if WIKI_DIR is ever unset
# by an edit above — this is an `rm -rf`, so it does not get to rely on a
# variable being set 60 lines earlier.
rm -rf "${WIKI_DIR:?}/$WIKI_IMAGES_DIR"

# Only TRACKED files are published. `cp -R` of the directory would sweep up
# whatever happens to be sitting there — an editor artifact, a scratch capture,
# a screenshot taken but not yet reviewed — and the `git add .` below would push
# it to a public wiki, unreviewed. That is the opposite of what wiki/README.md
# promises about images being reviewable in a pull request, and this application
# handles PHI: an unreviewed screenshot is not a file to publish by accident.
#
# -z and `read -d ''` so a filename containing a space or newline cannot split
# into two paths.
#
# Tracked is not the same as committed. `git ls-files` filters filenames while
# `cp` reads the working tree, so a tracked screenshot overwritten locally and
# not yet committed would publish its uncommitted bytes — the same unreviewed
# content this block exists to keep off a public wiki, wearing a reviewed
# filename. Refuse rather than warn: the maintainer running this is watching a
# publish succeed, not reading its output.
dirty_images=$(git diff --name-only HEAD -- "$WIKI_IMAGES_DIR")
if [ -n "$dirty_images" ]; then
    echo -e "${RED}✗${NC} Tracked image(s) under $WIKI_IMAGES_DIR/ differ from HEAD:"
    echo "$dirty_images" | sed 's/^/    /'
    echo -e "  Commit them (so they are reviewable) or restore them, then publish."
    exit 1
fi

# A tracked symlink is the third way unreviewed bytes reach the public wiki,
# and the least visible. Git tracks a link as mode 120000 — it is a legitimately
# committed, reviewed-looking entry — but `cp` without -P follows it, so
# `images/capture.png -> /home/someone/member-export.csv` publishes a file from
# the publisher's machine that was never in the repository at all. Reproduced
# before this guard existed: the destination received the target's bytes.
#
# Rejecting beats copying with -P. Publishing the link itself would leave a
# dangling symlink on the wiki, and the checker cannot see the difference
# either — a symlink's path is still lexically inside wiki/images/.
symlink_images=""
while IFS= read -r -d '' img; do
    [ -L "$img" ] && symlink_images="${symlink_images}    ${img}"$'\n'
done < <(git ls-files -z "$WIKI_IMAGES_DIR")

if [ -n "$symlink_images" ]; then
    echo -e "${RED}✗${NC} Symlink(s) tracked under $WIKI_IMAGES_DIR/:"
    printf '%s' "$symlink_images"
    echo -e "  Publishing follows these and copies the target's bytes — a file"
    echo -e "  from this machine, not from the repository. Replace them with"
    echo -e "  real files."
    exit 1
fi

image_count=0
while IFS= read -r -d '' img; do
    mkdir -p "$WIKI_DIR/$(dirname "$img")"
    cp "$img" "$WIKI_DIR/$img"
    image_count=$((image_count + 1))
done < <(git ls-files -z "$WIKI_IMAGES_DIR")

if [ "$image_count" -gt 0 ]; then
    echo -e "${GREEN}✓${NC} Copied $image_count tracked image(s) from $WIKI_IMAGES_DIR/"
else
    # Not an error: the wiki has no images yet. A page referencing one that is
    # missing — or one outside wiki/images/, which this script cannot publish —
    # is caught in CI by scripts/check_docs_links.py.
    echo -e "${BLUE}·${NC} No tracked files in $WIKI_IMAGES_DIR/ — no images to publish"
fi

untracked_images=$(git ls-files --others --exclude-standard "$WIKI_IMAGES_DIR")
if [ -n "$untracked_images" ]; then
    echo -e "${YELLOW}!${NC} Untracked file(s) under $WIKI_IMAGES_DIR/ were NOT published:"
    echo "$untracked_images" | sed 's/^/    /'
    echo -e "  Commit them if they belong on the wiki."
fi

# Troubleshooting is GENERATED, not maintained here.
#
# There used to be three troubleshooting documents — docs/TROUBLESHOOTING.md,
# docs/troubleshooting/README.md and a hand-edited wiki/Troubleshooting.md.
# wiki/README.md told maintainers to refresh the wiki copy with `cp`, nobody
# did, and all three drifted apart for five months. Generating the wiki page
# from the single source at publish time is what stops that recurring: there is
# no second file anyone can edit.
TROUBLESHOOTING_SRC="../docs/TROUBLESHOOTING.md"
if [ -f "$TROUBLESHOOTING_SRC" ]; then
    {
        echo "<!-- GENERATED FILE — DO NOT EDIT."
        echo "     Source: docs/TROUBLESHOOTING.md in the main repository."
        echo "     Regenerate by running wiki/setup-wiki.sh. -->"
        echo ""
        cat "$TROUBLESHOOTING_SRC"
    } > "$WIKI_DIR/Troubleshooting.md"
    echo -e "${GREEN}✓${NC} Generated Troubleshooting.md from docs/TROUBLESHOOTING.md"
else
    echo -e "${RED}✗${NC} $TROUBLESHOOTING_SRC not found — wiki Troubleshooting page not generated"
    exit 1
fi

# Error-Codes is generated from the same single source the app serves
# (docs/ERROR_CODES.md mirrors backend/app/core/error_codes.py, enforced by
# backend/tests/test_error_codes.py) — a hand-maintained wiki copy would be
# the drift problem all over again.
ERROR_CODES_SRC="../docs/ERROR_CODES.md"
if [ -f "$ERROR_CODES_SRC" ]; then
    {
        echo "<!-- GENERATED FILE — DO NOT EDIT."
        echo "     Source: docs/ERROR_CODES.md in the main repository."
        echo "     Regenerate by running wiki/setup-wiki.sh. -->"
        echo ""
        cat "$ERROR_CODES_SRC"
    } > "$WIKI_DIR/Error-Codes.md"
    echo -e "${GREEN}✓${NC} Generated Error-Codes.md from docs/ERROR_CODES.md"
else
    echo -e "${RED}✗${NC} $ERROR_CODES_SRC not found — wiki Error-Codes page not generated"
    exit 1
fi

echo -e "${GREEN}✓ All wiki pages copied${NC}"
echo ""

# Step 3: Commit and Push
echo -e "${BLUE}Step 3: Committing changes to GitHub Wiki...${NC}"

cd "$WIKI_DIR"

# Configure git if needed
git config user.name "Wiki Bot" 2>/dev/null || true
git config user.email "wiki@the-logbook.io" 2>/dev/null || true

# Add all changes
git add .

# Check if there are changes to commit
if git diff --staged --quiet; then
    echo -e "${YELLOW}No changes to commit${NC}"
else
    # Commit changes
    # WIKI_COMMIT_MESSAGE lets the publishing workflow name the commit on
    # main it published from; by hand, the timestamp is all there is to say.
    git commit -m "${WIKI_COMMIT_MESSAGE:-Update wiki pages - $(date '+%Y-%m-%d %H:%M:%S')}"

    # Push to GitHub
    echo ""
    echo -e "${BLUE}Pushing to GitHub...${NC}"
    git push origin master

    echo -e "${GREEN}✓ Wiki updated successfully!${NC}"
fi

cd - > /dev/null

echo ""
echo -e "${BLUE}============================================${NC}"
echo -e "${GREEN}Setup Complete!${NC}"
echo -e "${BLUE}============================================${NC}"
echo ""
echo -e "Your wiki is now available at:"
echo -e "${GREEN}https://github.com/${REPO_OWNER}/${REPO_NAME}/wiki${NC}"
echo ""
echo -e "Wiki pages deployed:"
for file in "${WIKI_FILES[@]}"; do
    if [ -f "$file" ]; then
        page_name="${file%.md}"
        echo -e "  • ${GREEN}$page_name${NC}"
    fi
done
echo ""
echo -e "${BLUE}Next steps:${NC}"
echo "  1. Visit your wiki to verify pages"
echo "  2. Customize pages as needed"
echo "  3. Enable wiki in repository settings if not already enabled"
echo ""
