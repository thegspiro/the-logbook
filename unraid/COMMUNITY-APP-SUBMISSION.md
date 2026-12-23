# Submitting The Logbook to Unraid Community Apps

For maintainers. Community Apps reads templates straight from this repository:
you submit the repository once at
[ca.unraid.net/submit](https://ca.unraid.net/submit), and there is no separate
template repository to fork.

## What is ready and what is missing

- [ ] Image published to a public registry. Nothing is published until a release
      tag is pushed; see [Publishing the image](#publishing-the-image).
- [ ] Template installed and tested on an Unraid server against that image.
- [ ] `ca_profile.xml` at the root of the repository, with a non-empty
      `<Profile>`. Unraid
      [blocks a submission without it](https://ca.unraid.net/submit/help/repository-info-xml),
      and it does not exist yet.
- [ ] A support thread on the [Unraid forums](https://forums.unraid.net/). The
      template's `<Support>` points at GitHub Issues until there is one.
- [ ] Screenshots with no real member data in them.
- [x] Template: [the-logbook.xml](./the-logbook.xml).
- [x] Icon: `static/logo.png`, a 1024 by 1024 PNG.
- [x] Public repository with an open-source `LICENSE`.
- [x] Installation guide: [UNRAID-INSTALLATION.md](./UNRAID-INSTALLATION.md).

## Publishing the image

The template runs `ghcr.io/thegspiro/the-logbook`, a single image holding the
web interface (nginx, port 3000) and the API (uvicorn on 127.0.0.1:3001),
built from `docker/combined/Dockerfile` via `docker-bake.hcl`.
`.github/workflows/release-image.yml` builds it for amd64 and arm64 and pushes
it to GHCR:

1. **Push an approved release tag** — follow the
   [release guide](../docs/RELEASING.md). A stable tag publishes `:latest`,
   which is what the template pulls. To try a release candidate, select its
   exact version tag. Manual runs against a branch do not publish images.
2. **After the first publish, make the package public**: the repository's
   **Packages → the-logbook → Package settings → Change visibility**. GHCR
   creates packages private, and Unraid pulls anonymously.
3. **Install it on an Unraid server from the template** before submitting.

Releases need an owner: somebody who tags them, checks the workflow went
green, and answers when an update breaks an install.

To build the same image locally: `docker buildx bake -f docker-bake.hcl
combined --load`.

## Testing the template

```bash
# From a clone of this repository: check the XML is well formed
xmllint --noout unraid/the-logbook.xml

# On the Unraid server: make the template selectable in Docker > Add Container
cp unraid/the-logbook.xml /boot/config/plugins/dockerMan/templates-user/my-TheLogbook.xml
```

Install from it, then check that:

- the container starts and
  `docker inspect TheLogbook --format='{{.State.Health.Status}}'` says `healthy`
- the setup wizard and signing in work through an HTTPS reverse proxy
- an uploaded file and a new record survive a restart
- changing the repository tag and clicking **Apply** updates the container and
  runs its database migrations

The template must name no fixed IP address, mark every password field
`Mask="true"`, and keep `<Category>` in step with the project: it says
`Status:Beta` until the first stable release.

## Submitting

1. Add `ca_profile.xml` and merge it to `main`. The smallest valid file is:

   ```xml
   <CommunityApplications>
     <Profile>The Logbook, an intranet for fire departments and EMS.</Profile>
     <Icon>https://raw.githubusercontent.com/thegspiro/the-logbook/main/static/logo.png</Icon>
     <WebPage>https://github.com/thegspiro/the-logbook</WebPage>
   </CommunityApplications>
   ```

2. Open [ca.unraid.net/submit/new](https://ca.unraid.net/submit/new), enter this
   repository's address and run **Validate and Scan**. Fix what it reports and
   scan again. The checks are described in
   [Unraid's submission help](https://ca.unraid.net/submit/help).
3. Follow the review under **My submissions** on the same site.
4. When the app is listed, update the status notes at the top of
   [UNRAID-INSTALLATION.md](./UNRAID-INSTALLATION.md) and in
   [KNOWN_LIMITATIONS.md](../docs/KNOWN_LIMITATIONS.md), and point the
   template's `<Support>` at the forum thread.

Later template changes are made in `unraid/the-logbook.xml` on `main`; run
**Validate and Scan** again after each one.
