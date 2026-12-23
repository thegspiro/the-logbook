# Contributing

The full guide is
[`CONTRIBUTING.md`](https://github.com/thegspiro/the-logbook/blob/main/CONTRIBUTING.md)
in the repository. This page is the short version.

## Set Up

- **Try the app without installing anything but Docker:** the
  [Docker local trial](Deployment-Docker#install-manually).
- **Work on the code:** the
  [native development setup](Installation#development-setup) (Python 3.13+,
  Node.js 22.22.1+ with npm 10+, MySQL 8.0, Redis 7).

How the code is organized is in
[`ARCHITECTURE.md`](https://github.com/thegspiro/the-logbook/blob/main/ARCHITECTURE.md),
[Backend Development](Development-Backend) and
[Frontend Development](Development-Frontend). The rules a change has to follow
are in
[`CLAUDE.md`](https://github.com/thegspiro/the-logbook/blob/main/CLAUDE.md).

## Send a Change

1. Fork the repository and create a branch.
2. Make the change, with tests. A bug fix needs a test that failed before it.
3. Update the documentation it affects. Do not add an entry to `CHANGELOG.md`,
   which is closed.
4. Run the checks from the repository root:

   ```bash
   npm install            # first, so the pinned tools run and not the newest ones
   npm run lint
   npm run test:frontend
   npm run test:backend   # needs the backend's Python environment
   ```

5. Open a pull request and fill in the template. Title it in the conventional
   form, such as `fix(auth): resolve MFA token validation issue`. A maintainer
   reviews it, and CI must pass.

## Ask or Report

- **A bug or an idea:** [GitHub Issues](https://github.com/thegspiro/the-logbook/issues).
  Search first, then say what you did, what happened, what you expected, and
  which browser and version you use.
- **A question:** [Discussions](https://github.com/thegspiro/the-logbook/discussions).
- **A security problem:** report it privately through a
  [GitHub security advisory](https://github.com/thegspiro/the-logbook/security/advisories/new),
  never in a public issue.

Contributions are licensed under the MIT License.
