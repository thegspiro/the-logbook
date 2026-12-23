# The Logbook - Unraid Integration

Everything needed to run The Logbook on Unraid lives in this directory:
setup and update scripts, Unraid-tuned Docker Compose files, the Community
Applications template, and the guides below.

## Which guide do I need?

| I want to…                                       | Read                                                                       |
| ------------------------------------------------ | -------------------------------------------------------------------------- |
| Install quickly with one command                 | [QUICK-START.md](./QUICK-START.md)                                         |
| Install, configure, and operate (the full guide) | [docs/deployment/unraid.md](../docs/deployment/unraid.md)                  |
| Install via the Community Applications template  | [UNRAID-INSTALLATION.md](./UNRAID-INSTALLATION.md) — see status below      |
| Build the images locally instead of pulling      | [BUILD-FROM-SOURCE-ON-UNRAID.md](./BUILD-FROM-SOURCE-ON-UNRAID.md)         |
| Submit the app to Community Applications         | [COMMUNITY-APP-SUBMISSION.md](./COMMUNITY-APP-SUBMISSION.md) (maintainers) |

## Install method status

- **Docker Compose (available now).** The supported path today. One command:

  ```bash
  curl -sSL https://raw.githubusercontent.com/thegspiro/the-logbook/main/unraid/unraid-setup.sh | bash
  ```

  The script clones the repository to `/mnt/user/appdata/the-logbook`,
  generates secure credentials, sets Unraid permissions, and builds and starts
  all containers (frontend, backend, MySQL 8.0, Redis 7, nightly backup
  sidecar, ClamAV malware scanner). Access the app at `http://YOUR-UNRAID-IP:7880` and complete the
  onboarding wizard. Requires Docker Compose — install the **Docker Compose
  Manager** plugin from Community Applications first.

- **Community Applications template (once a release is published).** The
  template ([the-logbook.xml](./the-logbook.xml)) runs one combined container,
  `ghcr.io/thegspiro/the-logbook`, holding the web interface and the API
  (built from [`docker/combined/`](../docker/combined/Dockerfile), published by
  the `Release Image` workflow on each `v*.*.*` tag). MySQL 8.0 and Redis are
  **not** inside it: install them as their own containers first and give the
  template their addresses. Until the first release is published the pull
  fails with "manifest unknown", and the template has not yet been submitted
  to Community Applications, so searching the Apps tab will not find it — add
  it by its template URL (see
  [UNRAID-INSTALLATION.md](./UNRAID-INSTALLATION.md)). Status: "Unraid
  Community Apps Template" in
  [KNOWN_LIMITATIONS.md](../docs/KNOWN_LIMITATIONS.md).

  The container runs as uid 1000: create its appdata folders and
  `chown -R 1000:1000` them before the first start, or it exits naming the
  folder it cannot write.

## Security posture

The Unraid stack runs with `ENVIRONMENT=production`, which enforces a startup
security gate (strong secrets required, `DEBUG=false`, **API docs (`/docs`)
off** — enabling them blocks boot, and `SECURITY_ENFORCE_HTTPS=true`) — and
marks auth cookies `Secure`, which browsers refuse to send over plain
`http://`. The setup script therefore **requires the public HTTPS URL of a
reverse proxy** (Swag, Nginx Proxy Manager) before it writes `.env`; there is
no plain-HTTP install mode. The **update path validates an existing `.env`
too**: a config with an `http://` origin or secure cookies disabled triggers
the same HTTPS migration prompt (set `ALLOW_INSECURE_HTTP=yes` to
explicitly — and temporarily — keep a plaintext LAN trial; for such a trial,
uncommenting `COOKIE_SECURE=false` in `.env` is what makes logins work over
plain HTTP, and it must be removed again once the proxy is live). Note the
compose still **publishes ports `7880`/`7881` in plaintext on all host
interfaces** so the proxy can reach them — once HTTPS works, set
`BIND_ADDRESS` in `.env` (e.g. `127.0.0.1`) to stop LAN clients bypassing the
proxy. `TRUSTED_PROXY_IPS` already covers the containers on this machine; add
the address of a proxy that runs on another one.
Details:
[HTTPS with Reverse Proxy](../docs/deployment/unraid.md#https-with-reverse-proxy)
and [Security Hardening](./UNRAID-INSTALLATION.md#security-hardening).

## Files in this directory

| File                                                                           | Purpose                                                                              |
| ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------ |
| [unraid-setup.sh](./unraid-setup.sh)                                           | Automated install/update/clean-install script (the one-liner above)                  |
| [update.sh](./update.sh)                                                       | Updater for the build-from-source layout only (refuses an `unraid-setup.sh` install) |
| [validate-deployment.sh](./validate-deployment.sh)                             | Post-install validation and frontend build diagnosis                                 |
| [docker-compose-unraid.yml](./docker-compose-unraid.yml)                       | Unraid-tuned compose file the setup script installs (builds images locally)          |
| [docker-compose-build-from-source.yml](./docker-compose-build-from-source.yml) | Compose file that builds images locally                                              |
| [the-logbook.xml](./the-logbook.xml)                                           | Community Applications template                                                      |
| [.env.example](./.env.example)                                                 | Environment template the setup script starts from                                    |

## System requirements

| Component | Minimum | Recommended |
| --------- | ------- | ----------- |
| Unraid    | 6.9.0+  | 6.12.0+     |
| RAM       | 8 GB    | 16 GB       |
| Storage   | 20 GB   | 50 GB+      |
| CPU cores | 2       | 4+          |

Default ports: frontend (WebUI) `7880`, backend API `7881` — change via
`FRONTEND_PORT` / `BACKEND_PORT` in `.env` (and update `ALLOWED_ORIGINS` to
match).

## Configuration, backups, troubleshooting

These are covered once, in the full guide, rather than repeated here:

- [Configuration](../docs/deployment/unraid.md#configuration) — `.env` settings,
  ports, email; modules are enabled per organization in-app (Organization/Admin
  Settings > Modules), not via environment variables
- [Backup and Restore](../docs/deployment/unraid.md#backup-and-restore) —
  automated daily backups with restore drills, manual backup/restore
- [Updating](../docs/deployment/unraid.md#updating) — including the
  build-context repair step that prevents mid-rebuild failures
- [Troubleshooting](../docs/deployment/unraid.md#troubleshooting) — container
  conflicts, port conflicts, database issues, full rebuild

## Getting help

1. [Troubleshooting](../docs/deployment/unraid.md#troubleshooting) in the full guide
2. [docs/TROUBLESHOOTING.md](../docs/TROUBLESHOOTING.md) for application-level issues
3. [Unraid Community Forums](https://forums.unraid.net/) — post in the Docker Containers section with your Unraid version, container logs, and steps to reproduce
4. [GitHub Issues](https://github.com/thegspiro/the-logbook/issues) for bug reports

## License

The Logbook is open source software. See [LICENSE](../LICENSE) for details.
