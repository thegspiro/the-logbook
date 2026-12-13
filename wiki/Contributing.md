# Contributing to Intranet Platform

> **Published copy — not the canonical source.** The maintained original is
> [`CONTRIBUTING.md`](https://github.com/thegspiro/the-logbook/blob/main/CONTRIBUTING.md)
> in the repository root, and this page may lag behind it. Make content changes
> there first, then mirror them here.

First off, thank you for considering contributing to the Intranet Platform! It's people like you that make this platform a great tool for fire departments and emergency services worldwide.

## Table of Contents

- [Code of Conduct](#code-of-conduct)
- [How Can I Contribute?](#how-can-i-contribute)
- [Development Setup](#development-setup)
- [Pull Request Process](#pull-request-process)
- [Coding Standards](#coding-standards)
- [Creating Modules](#creating-modules)
- [Testing](#testing)
- [Documentation](#documentation)

## Code of Conduct

This project and everyone participating in it is governed by our [Code of Conduct](https://github.com/thegspiro/the-logbook/blob/main/CONTRIBUTING.md#code-of-conduct). By participating, you are expected to uphold this code.

## How Can I Contribute?

### Reporting Bugs

Before creating bug reports, please check the existing issues to avoid duplicates. When you create a bug report, include as many details as possible:

- **Use a clear and descriptive title**
- **Describe the exact steps to reproduce the problem**
- **Provide specific examples**
- **Describe the behavior you observed and what you expected**
- **Include screenshots if relevant**
- **Include your environment details** (OS, Node version, browser, etc.)

### Suggesting Features

Feature suggestions are welcome! Please:

- **Use a clear and descriptive title**
- **Provide a detailed description of the suggested feature**
- **Explain why this feature would be useful**
- **Include examples of how it would work**

### Contributing Code

1. **Fork the repository**
2. **Create a feature branch** (`git checkout -b feature/amazing-feature`)
3. **Make your changes**
4. **Write or update tests**
5. **Update documentation**
6. **Commit your changes** (`git commit -m 'Add amazing feature'`)
7. **Push to the branch** (`git push origin feature/amazing-feature`)
8. **Open a Pull Request**

## Development Setup

### Prerequisites

- Python >= 3.13
- Node.js >= 22.22.1 and npm >= 10 (the `engines` floor in `package.json` and `frontend/package.json`)
- MySQL >= 8.0
- Redis >= 7
- Docker & Docker Compose (optional but recommended)

### Quick Start

Clone your fork, then choose the [Docker local trial](Deployment-Docker#install-manually)
or [native development setup](Installation#development-setup). If you want to
run the application without installing Python, Node.js, MySQL or Redis on
your host, use Docker.

### Project Structure

See [ARCHITECTURE.md](https://github.com/thegspiro/the-logbook/blob/main/ARCHITECTURE.md) for detailed information about the project organization.

## Pull Request Process

1. **Update Documentation**: Ensure any new features or changes are documented
2. **Add Tests**: All new code should include appropriate tests
3. **Follow Code Style**: Run `npm run lint` and `npm run format`
4. **Pass CI/CD**: Ensure all tests pass in GitHub Actions
5. **Get Reviews**: At least one maintainer must approve your PR. A
   pull request from a branch of this repository also gets an automated
   Claude review comment on each push, once the owner has set it up; it only
   comments and cannot block a merge. See
   [CONTRIBUTING.md](https://github.com/thegspiro/the-logbook/blob/main/CONTRIBUTING.md#pull-request-process)
6. **Squash Commits**: Clean up commit history before merging

`CHANGELOG.md` is closed to new entries — do not add one. See
[Changelog entries are no longer part of a pull request](https://github.com/thegspiro/the-logbook/blob/main/CLAUDE.md#changelog-entries-are-no-longer-part-of-a-pull-request).

### PR Title Format

Use conventional commits format:

```
type(scope): description

Examples:
feat(training): add certification expiration alerts
fix(auth): resolve MFA token validation issue
docs(api): update authentication endpoints
chore(deps): update dependencies
```

Types: `feat`, `fix`, `docs`, `style`, `refactor`, `test`, `chore`

## Coding Standards

### TypeScript

- Use TypeScript for all new code
- Avoid `any` type - use proper types or `unknown`
- Use interfaces for objects, types for unions/primitives
- Document complex types with JSDoc comments

### Code Style

We use ESLint and Prettier for code formatting:

```bash
# Check linting
npm run lint

# Fix linting issues (frontend ESLint; `npm run format` covers the backend)
npm run lint:fix --workspace frontend

# Format code
npm run format
```

> **Run `npm install` before any of these, and treat a `MODULE_NOT_FOUND` as a
> stop sign.** With no `node_modules`, `npx <tool>` does not fail — it silently
> downloads whatever version is current on the registry and runs _that_ instead
> of the one this repo pins. On 2026-08-16 that turned a routine
> `npx prettier --write` over some Markdown into three corrupted literals,
> including a quoted API error string (`end_date` → `end*date`) in prose the
> author had never touched. The pinned Prettier does not do that; the fetched one
> did.
>
> The formatter is only the example. Anything reached through `npx` — ESLint,
> Prettier, `tsc` — is a different program when the workspace is empty. Use
> `npx --no-install <tool>` if you want it to fail loudly rather than improvise.

### Best Practices

- **DRY**: Don't Repeat Yourself
- **SOLID**: Follow SOLID principles
- **Error Handling**: Always handle errors appropriately
- **Security**: Follow OWASP guidelines
- **Performance**: Consider performance implications
- **Accessibility**: Ensure UI is accessible (WCAG 2.1 AA)

### File Naming

- Use kebab-case for file names: `user-service.ts`
- React components: PascalCase: `UserProfile.tsx`
- Test files: `*.test.ts` or `*.spec.ts`

### Database

- Always create migrations for schema changes
- Include both `up` and `down` migrations
- Test migrations before committing
- Document any data transformations

### API Design

- Follow RESTful principles
- Use proper HTTP status codes
- Version your APIs (`/api/v1/...`)
- Document all endpoints with OpenAPI/Swagger
- Validate all inputs
- Return consistent error formats

## Creating Modules

Modules are feature areas, not plugins. There is no runtime plugin loader and
no per-module manifest file — a module is a frontend directory, a set of
backend endpoints, and two registry entries that make it visible and
toggleable per organization.

1. **Frontend directory** — `frontend/src/modules/<module>/`:

```
frontend/src/modules/my-module/
├── index.ts          # barrel export (routes, store, services, types)
├── routes.tsx        # getMyModuleRoutes() → Fragment of <Route> elements
├── pages/
├── components/
├── services/api.ts   # module API client
├── store/            # Zustand store
└── types/
```

Only `index.ts` and `routes.tsx` are required; the rest appear as the module
grows. Export the route factory from `index.ts` and call it in `App.tsx`.
Build the module's API client with the shared `createApiClient()`
(`frontend/src/utils/createApiClient.ts`) rather than a bare `axios.create()`
— it carries the cookie and CSRF configuration that authenticated requests
need.

2. **Backend** — endpoints in `backend/app/api/v1/endpoints/<module>.py`,
   registered in `backend/app/api/v1/api.py`:

```python
api_router.include_router(
    scheduling.router, prefix="/scheduling", tags=["scheduling"]
)
```

Business logic belongs in `backend/app/services/<module>_service.py`, ORM
models in `models/`, Pydantic schemas in `schemas/`. Guard each route with
`Depends(require_permission("my_module.view"))` and org-scope every query.

3. **Register the module** where setup and Settings can offer it:
   - `ModuleSettings` in `backend/app/schemas/organization.py` — the stored
     on/off field — and exactly one of the buckets in
     `backend/app/services/onboarding.py` (`ONBOARDING_CORE_MODULES`,
     `ONBOARDING_OFFERED_MODULES` or `ONBOARDING_SETTINGS_ONLY_MODULES`).
   - `frontend/src/modules/onboarding/config/moduleRegistry.ts` — the single
     source for onboarding, the module overview, and position setup.
   - `STANDARD_MODULES` or `ADDITIONAL_MODULES` in
     `frontend/src/pages/SettingsPage.tsx`, if an administrator should be able
     to switch it on or off later.

   `backend/tests/test_onboarding_module_parity.py` fails when these disagree.

   Availability is decided **per organization at runtime** (`enabled_modules`
   in organization settings), which the navigation reads. There are no
   deployment-level module environment flags.

4. **Include tests**: co-located `*.test.tsx` on the frontend, `backend/tests/`
   on the backend.
5. **Document**: a `wiki/Module-<Name>.md` page, plus a guide in
   `docs/training/` if the module is member-facing.

## Testing

### Running Tests

```bash
# All tests
npm test

# Backend tests
npm run test:backend

# Frontend tests
npm run test:frontend

# Frontend watch mode (Vitest watches when run in an interactive terminal)
npm test --workspace frontend

# E2E tests (Playwright). CI runs these on chromium only — the config's
# mobile projects deliberately fail the navigation specs, whose destinations
# sit behind a hamburger menu at that width.
npm run test:e2e --workspace frontend -- --project=chromium

# Frontend coverage
npm test --workspace frontend -- --run --coverage
```

Both the Playwright suite and the container tests now run in CI (they existed
but had never been wired up). If you add a spec, assume it will run on every
pull request.

### Writing Tests

- Write tests for all new features
- Maintain or improve code coverage
- Use descriptive test names
- Follow AAA pattern (Arrange, Act, Assert)
- Mock external dependencies
- Test edge cases and error conditions

### Test Structure

```typescript
describe("UserService", () => {
  describe("createUser", () => {
    it("should create a new user with valid data", async () => {
      // Arrange
      const userData = { username: "test", email: "test@example.com" };

      // Act
      const result = await userService.createUser(userData);

      // Assert
      expect(result).toBeDefined();
      expect(result.username).toBe("test");
    });

    it("should throw error with duplicate email", async () => {
      // Test error case
    });
  });
});
```

## Documentation

### Code Documentation

- Use JSDoc for functions and classes
- Document complex algorithms
- Explain "why" not "what" in comments
- Keep comments up to date

```typescript
/**
 * Verifies the integrity of audit log chain
 *
 * @param startId - First log entry ID to verify
 * @param endId - Last log entry ID to verify
 * @returns Verification results with any errors found
 * @throws {DatabaseError} If unable to access audit logs
 */
async function verifyLogIntegrity(
  startId: number,
  endId: number,
): Promise<VerificationResult> {
  // Implementation
}
```

### User Documentation

- Update relevant docs in `/docs`
- Include screenshots for UI features
- Provide examples and use cases
- Keep language clear and concise

### API Documentation

- Document all endpoints with OpenAPI/Swagger
- Include request/response examples
- Document error responses
- Keep API docs synchronized with code

## Security

- Never commit secrets or credentials
- Use environment variables for configuration
- Sanitize all user inputs
- Follow principle of least privilege
- Report security vulnerabilities privately to security@intranet-platform.org

## License

By contributing, you agree that your contributions will be licensed under the MIT License.

## Questions?

- Open a [Discussion](https://github.com/thegspiro/the-logbook/discussions)
- Join our [Community Forum](https://community.the-logbook.org)
- Email: dev@the-logbook.org

## Recognition

Contributors will be recognized in:

- README.md contributors section
- Release notes
- Annual contributor highlights

Thank you for contributing! 🎉
