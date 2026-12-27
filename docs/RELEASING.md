# Releasing The Logbook

Release candidates use SemVer: `1.0.0-rc.2`, `1.0.0-rc.3`, then `1.0.0`.
`1.0.0-rc.1` was named but never tagged or published, so the first
candidate tag is `v1.0.0-rc.2` and no `v1.0.0-rc.1` tag is ever pushed.
The root `package.json` is the source of truth. Keep the frontend workspace
manifest and the version fields in the root lockfile in sync; the workflow
rejects a tag or manifest that disagrees. The release version is built into
the backend image and reported by the frontend's `/version.json` alongside
its build ID and timestamp.

## Cut a candidate (owner approval required)

1. Check CI and rehearse on a separate department install using the
   [release readiness plan](RELEASE_CANDIDATE_PLAN.md). Review
   [known limitations](KNOWN_LIMITATIONS.md) and agree on a pilot and review date.
2. From the approved commit on `main`, create and push the matching Git tag:

   ```bash
   version=$(node -p 'require("./package.json").version')
   git tag -a "v$version" -m "The Logbook $version"
   git push origin "refs/tags/v$version"
   ```

   **Pushing the tag publishes images.** Branch pushes and manual runs on a
   branch cannot publish. The [Release Image workflow](../.github/workflows/release-image.yml)
   builds amd64 and arm64 images in GHCR under `thegspiro/the-logbook-backend`,
   `thegspiro/the-logbook-frontend`, and `thegspiro/the-logbook` (combined,
   for Unraid). All get the exact SemVer, Git tag, and `sha-<short>` tags;
   only stable releases get `latest` and the major.minor alias. Never move or
   reuse a version tag to fix a release: cut the next candidate.
   The Unraid Community Applications template tracks `latest`; testing the
   candidate there requires explicitly selecting the exact combined image tag.

3. Check that each exact version tag is pullable and has both architectures
   (for example, `docker buildx imagetools inspect ghcr.io/thegspiro/the-logbook-backend:1.0.0-rc.2`).
   When the images are verified, create a GitHub Release marked **pre-release**
   against that tag using that candidate's notes, `release-notes/<version>.md`. The
   tag is read from `package.json`, so the version bump and that notes file
   land on `main` before the tag is pushed.

## Host one install per department

Use independent stacks, configuration, secrets, data volumes and backups.
Follow the [deployment guide](DEPLOYMENT.md) for TLS and production
configuration. For a pinned deployment, check out the matching release
checkout and append `docker-compose.release.yml` to the production Compose
file list. For example, in the department's `.env`:

```dotenv
COMPOSE_FILE=docker-compose.yml:docker-compose.prod.yml:docker-compose.release.yml
LOGBOOK_VERSION=1.0.0-rc.2
```

Keep any existing proxy overlay/profile and HTTPS entrance. The release
overlay removes the backend/frontend build definitions; it does not start
a second stack or change the database settings.
For the bundled nginx proxy, the mounted certificate directory and files
must be readable by the container's root process. On a rootful Docker host,
keep the private key root-owned and mode `0600`; do not make it world-readable.

```bash
docker compose pull backend frontend
docker compose run --rm --pull never backend python -m app.preflight
docker compose up -d --no-build
curl -fsS https://your-department.example/health
curl -fsS https://your-department.example/version.json
```

Expect `"ready":true` (not merely a running container) and the intended
frontend version. Check onboarding for a new installation and sign in for an
existing one. See [upgrading](UPGRADING.md) for configuration changes. The
preflight there uses `--build` for source deployments; use the pull and
`--pull never` preflight above for pinned images instead.

## Upgrade and roll back

1. Before exposing the upgrade to writes, put the department in maintenance
   and take a verified, encrypted [backup](BACKUP.md). For production Compose,
   run the backup sidecar once and confirm the verification succeeded in
   its output:

   ```bash
   docker compose run --rm -e RUN_ONCE=1 -e VERIFY_EVERY_N_BACKUPS=1 backup
   ```

   Look for `RESTORE VERIFICATION PASSED`. The sidecar restores the dump
   into a private MySQL instance, not into the live database container,
   and exits nonzero if the drill fails. Test with a department-sized backup.

   The sidecar writes to the `backups` volume. Copy the archives out while
   the stack is up, because `backup.sh --restore` reads them from the host:

   ```bash
   mkdir -p backups && docker compose cp backup:/backups/. backups/
   ```

   Save the previous checkout, image references, Compose configuration and
   encryption keys. Copy the archive and key material off the host separately
   as described in the backup guide.

2. Update the Compose checkout and pin, then pull, preflight, and start as
   above. If the reverse proxy resolves upstream names only at startup,
   reload it after replacing the app containers (for the bundled proxy,
   use `docker compose --profile production restart nginx`). Startup
   applies the migration path automatically. Check backend
   logs, confirm readiness and the frontend version, and sign in and check
   known department records before ending maintenance.
3. If a release cannot be recovered in place, block writes, preserve a
   snapshot of the failed state for investigation, and restore the prior
   checkout, images, configuration and **pre-upgrade** data. Follow
   [database, uploads and audit archive recovery](BACKUP.md). Restore the
   database into an empty schema before letting the previous backend run
   against it; don't point it at a database migrated by a newer release.
   `backup.sh --restore` drops every table first, which gives it one:

   ```bash
   docker compose down
   git checkout <previous release>    # and its LOGBOOK_VERSION in .env
   docker compose pull backend frontend   # built from source: docker compose build
   docker compose up -d --no-build --wait mysql
   docker compose create --no-build backend   # so its uploads volume can be reached
   git fetch origin main              # the scripts to borrow, see below
   git diff --quiet HEAD -- scripts && git restore --source=origin/main --staged --worktree scripts
   grep -q detect_stopped_backend_container scripts/backup.sh &&
     ./scripts/backup.sh --restore backups/<pre-upgrade archive>
   ```

   Checking out the previous release also brings back its own `backup.sh`. The
   script from before 2026-12-27 cannot reach a stopped backend's uploads: it
   puts them in `./uploads` beside the checkout and still reports success. The
   scripts on `main` restore into the volume, so borrow them for the restore,
   and check that the output says `Restoring into /app/uploads in container`.

   If the last command prints nothing, the scripts were not borrowed and nothing
   has been restored: don't start the backend. The usual cause is local edits
   under `scripts/`, which borrowing would overwrite. Copy them elsewhere, run
   `git restore --staged --worktree scripts`, and repeat from `git fetch`.

   Once it prints `Restore completed successfully!`, put the previous release's
   own scripts back and start it:

   ```bash
   git restore --staged --worktree scripts
   docker compose up -d --no-build
   ```

   Restore files and keys with the matching database. Confirm readiness,
   login and department records before reopening. Writes made after the
   backup are not included. Do not use `alembic downgrade` as a substitute
   for restoring a verified backup.
