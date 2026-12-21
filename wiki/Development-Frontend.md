# Frontend Development

Guide to developing the React/TypeScript frontend for The Logbook.

---

## Technology Stack

| Technology      | Version | Purpose                                           |
| --------------- | ------- | ------------------------------------------------- |
| React           | 19      | UI framework                                      |
| TypeScript      | 7.0     | Compiler (`tsc-native`); 5.9 for type-aware lint  |
| Vite            | 8.3     | Build tool and dev server                         |
| Vitest          | 5       | Unit/integration testing                          |
| Tailwind CSS    | 4.x     | Utility-first CSS                                 |
| Zod             | 4       | Schema validation                                 |
| ESLint          | 10      | Linting (flat config)                             |
| React Router    | 8.4     | Client-side routing (core `react-router` package) |
| React Hook Form | 7.89    | Form management                                   |
| Lucide React    | 1.x     | Icons                                             |
| React Hot Toast | —       | Toast notifications                               |
| DOMPurify       | —       | XSS sanitization                                  |

---

## Getting Started

### Prerequisites

- Node.js 22.22.1+
- npm 10+ (the `engines` floor in `package.json` and `frontend/package.json`)

### Setup

```bash
# Install from the repo root — the workspace uses a single root lockfile.
# Do not run npm install inside frontend/ (see "No nested
# frontend/package-lock.json" in docs/KNOWN_LIMITATIONS.md).
npm install
cd frontend
cp .env.example .env
# Edit .env if needed
npm run dev
```

The dev server starts at `http://localhost:3000` with hot module replacement
(`server.port` in `vite.config.ts`), and proxies `/api` to
`http://localhost:3001` by default. To change the backend URL, set
`VITE_BACKEND_URL` in the shell that starts Vite, not in `frontend/.env`:

```bash
VITE_BACKEND_URL=http://localhost:8000 npm run dev
```

### Environment Variables

```bash
# Development
VITE_API_URL=/api/v1

# Production (build-time only)
VITE_API_URL=/api/v1
```

> **Critical:** Vite replaces `import.meta.env.VITE_*` at build time. These cannot be changed after building.

---

## Commands

```bash
npm run dev              # Start dev server (port 3000)
npm run build            # Typecheck (tsc-native), then production build
npm run preview          # Preview production build
npm run test             # Run tests (Vitest)
npm run lint             # Lint code
npm run lint:fix         # Lint and auto-fix
npm run format           # Format code
npm run typecheck        # TypeScript type checking (application code)
npm run typecheck:tests  # TypeScript type checking (test files)
```

---

## Project Structure

```
frontend/src/
├── components/        # Reusable UI components
│   ├── layout/        # Layout components (AppLayout, navigation, etc.)
│   ├── settings/      # SettingsLayout and the settings sections
│   ├── ux/            # UX components (Skeleton, Breadcrumbs, Pagination, etc.)
│   ├── <feature>/     # Shared feature folders (events, members, training, ...)
│   └── *.tsx          # Shared top-level components (Modal, ErrorBoundary,
│                      #   ProtectedRoute, ...)
├── constants/         # Centralized constants (config.ts, enums.ts)
├── pages/             # Page components (one per route)
├── modules/           # Feature modules (self-contained)
│   ├── action-items/        # Action items from meetings
│   ├── admin/               # Admin pages routes
│   ├── admin-hours/         # Admin hours tracking
│   ├── apparatus/           # Apparatus/vehicle management
│   ├── communications/      # Email templates & messaging
│   ├── documents/           # Document management routes
│   ├── elections/           # Elections & voting
│   ├── events/              # Event management routes
│   ├── facilities/          # Facilities management routes
│   ├── finance/             # Budgets, purchase requests, dues, approvals
│   ├── forms/               # Custom forms routes
│   ├── governance/          # Legal documents and org chart
│   ├── grants-fundraising/  # Grants, campaigns, donors
│   ├── integrations/        # Integration routes
│   ├── inventory/           # Inventory routes
│   ├── ip-security/         # IP exceptions and blocked-access review
│   ├── medical-screening/   # Medical screening requirements and records
│   ├── medical-supplies/    # EMS stock, separate from gear and uniforms
│   ├── membership/          # Membership management
│   ├── minutes/             # Meeting minutes routes
│   ├── notifications/       # Notification routes
│   ├── onboarding/          # Onboarding wizard
│   ├── prospective-members/ # Applicant pipeline
│   ├── public-portal/       # Public portal
│   ├── reports/             # Departmental reports and exports
│   ├── scheduling/          # Scheduling module
│   ├── settings/            # Settings routes
│   ├── storefront/          # Department store and order windows
│   ├── testing/             # In-app testing checklist (testingRegistry.ts)
│   └── training/            # Training module
├── hooks/             # Custom React hooks
├── services/          # Global API services, one file per domain
│   ├── api.ts                 # Barrel re-export of the domain services
│   ├── apiClient.ts           # Shared axios instance with interceptors
│   ├── authService.ts         # Authentication API
│   ├── userServices.ts        # User management API
│   ├── eventServices.ts       # Event management API
│   ├── trainingServices.ts    # Training API
│   ├── inventoryService.ts    # Inventory API
│   ├── electionService.ts     # Elections API
│   ├── communicationsServices.ts  # Communications API
│   ├── documentsService.ts    # Documents API
│   ├── formsServices.ts       # Forms API
│   ├── adminServices.ts       # Admin API
│   ├── facilitiesServices.ts  # Facilities API
│   ├── meetingsServices.ts    # Meetings API
│   └── ...                    # Further domain services
├── stores/            # State management
├── types/             # TypeScript type definitions
├── utils/             # Utility functions
└── styles/            # Global styles and CSS variables
```

### Module Structure

Each module follows a consistent structure:

```
modules/<module>/
├── index.ts           # Barrel export
├── routes.tsx         # Route definitions with lazyWithRetry()
├── pages/             # Module-specific page components
├── components/        # Module-specific components
├── services/          # Module-specific API service
├── store/             # Module-specific Zustand store
└── types/             # Module-specific TypeScript types
```

---

## Coding Standards

### TypeScript

- **No `as any`** — Use proper types. All `as any` assertions have been removed.
- **Interface over Type** — Prefer `interface` for object shapes
- **Strict mode** — TypeScript strict mode is enabled with additional checks: `exactOptionalPropertyTypes`, `noImplicitReturns`, `noImplicitOverride`, `allowUnreachableCode: false`, `allowUnusedLabels: false`
- **exactOptionalPropertyTypes** — Do not assign `undefined` to optional properties; omit them instead
- **Explicit return types** — On exported functions

### React

- **Functional components** — No class components
- **Hooks** — Use React hooks for state and lifecycle
- **Memoization** — Use `useMemo` and `useCallback` for expensive operations
- **Error boundaries** — Wrap module-level components

### CSS

- **Tailwind CSS v4** — Use utility classes for styling; configuration via `@theme` directives in CSS (not `tailwind.config.js`)
- **Theme tokens** — Use the `theme-*` utility classes (`bg-theme-surface`, `text-theme-text-primary`), which read the CSS variables below
- **Dark mode** — Use `bg-theme-surface-modal` for modal backgrounds
- **Responsive** — Mobile-first responsive design
- **Wide tables** — `rwd-table` reflows rows into labelled cards under a 768px
  viewport; a table that can outgrow its card adds `rwd-table-container` on its
  scroll wrapper and one tier (`-narrow`, `-wide`, `-xwide`, `-2xwide`) so it
  reflows on the card's width. Every body `<td>` carries a `data-label`. In a
  card of 30rem or more, a wide, xwide or 2xwide table's cards set their cells
  out in 10rem columns, label above value, with the `rwd-table-lead` cell as
  the title and `rwd-table-corner` pinning a selection checkbox top right
  _(2026-11-24)_. Full rule: CLAUDE.md, Pitfall #39
- **Sorting in card mode** — card mode hides the `<thead>` and its
  `SortableHeader`s, so a sortable reflow table also renders `CardSortControl`
  (`components/ux/`) inside its container, before the table, with the same sort
  state, handler and tier. CSS (`.rwd-card-sort` in `index.css`) shows it
  exactly while the headers are hidden _(2026-11-24)_. A table sorted on the
  server with a default column passes `allowDefault={false}`, so the control
  offers no "Default order" it cannot honour (grant applications).
  `e2e/card-sort-control.spec.ts` holds every table with the control: medical
  supplies, the impact planner and grant applications joined it on
  2026-11-26 (#4724). Inventory items keeps its own **Sort:** select rather
  than `CardSortControl`, but since #4760 it carries
  `rwd-card-sort rwd-card-sort-xwide` inside a `rwd-table-container` around
  its tables, so it shows exactly while they are cards; the spec covers it.
  `expectContentStaysInCard` in `e2e/tableFit.ts`
  is the spill check on its own, for specs that measure their table
  themselves (#4725)
- **Buttons side by side** — use the `btn-*` utilities rather than a hand-built
  button: the filled ones carry a transparent 1px border with a mouse, so they
  match `btn-secondary`'s height. Make a button that holds only an icon a
  flex container (`inline-flex items-center justify-center`) so the icon
  centres, and give a button whose label can wrap `text-left`.
  `e2e/button-alignment.spec.ts` holds the cases a route-by-route audit found
  out of line _(2026-11-24)_. With a mouse at 768px or wider, a `btn-icon` / `btn-icon-sm` that
  is a direct sibling of a standard text button stretches to the row's height
  and gets `min-width: 42px` (a rule in `index.css`, #4738). A menu trigger
  nested in the `relative` box its popover hangs from is out of that
  selector's reach and sets its own size. An underline tab pads both sides
  (`py-3`, not `pb-3`) so its label is centred
  (`e2e/tab-label-centre.spec.ts`), and a checkbox row with its own padding
  aligns to the top at the call site (`items-start` plus `mt-0.5`,
  `e2e/checkbox-first-line.spec.ts`)

### ESLint

- **ESLint v10** with flat config (`eslint.config.js`, not `.eslintrc.json`)
- **@typescript-eslint** plugins for TypeScript-specific rules
- Run `npm run lint:fix --workspace frontend` from the repo root to auto-fix issues

---

## Theming

The application supports light, dark and high-contrast themes via CSS
variables in `src/styles/index.css`. `:root` holds the light values, and the
`.dark` and `.high-contrast` classes override them:

```css
:root {
  --surface-bg: #ffffff;
  --surface-modal: #ffffff;
  --surface-border: #e2e8f0;
  --text-primary: #0f172a;
  --text-secondary: #334155;
  --text-muted: #475569;
}

.dark {
  --surface-bg: rgba(255, 255, 255, 0.06);
  --surface-modal: #1e293b;
  --surface-border: rgba(255, 255, 255, 0.2);
  --text-primary: #ffffff;
  --text-secondary: #ffffff;
  --text-muted: #ffffff;
}
```

The `@theme` block maps them to Tailwind colors (for example
`--color-theme-surface: var(--surface-bg)`), which is what makes classes such
as `bg-theme-surface` and `text-theme-text-primary` available.

---

## Accessibility

<!-- video: 8gs-corner-messages-vertical.mp4 -->
<!-- /video -->

The application targets WCAG 2.1 Level AA:

- Semantic HTML elements
- ARIA labels on interactive elements
- `aria-describedby` linking form validation errors to inputs
- Keyboard navigation support (including G/E/M shortcuts)
- Focus indicators on all interactive elements (`focus-visible` styles)
- Skip-to-main-content links (targeting correct element inside React root)
- High contrast ratios (4.5:1 body text, 3:1 large text)
- High-contrast accessibility theme option (pure black/white, yellow focus rings)
- Screen reader friendly
- Zoom to 200% without horizontal scroll
- Print-optimized CSS (`@media print` hides nav, resets backgrounds, shows link URLs)
- **Error toasts stay until closed** _(2026-12-19)_. `App.tsx` gives
  `toast.error` an infinite duration and renders every notice through
  `components/AppToast.tsx`, which adds a **Close this notice** button to
  errors (WCAG 2.2.1: a magnifier user can miss a timed notice). Do not pass
  a `duration` to `toast.error` — it overrides the default, and
  `App.toast.test.ts` fails the build on one. Success and info toasts keep
  their 4-second timer. A long notice scrolls inside its own height cap
  (`.app-toast` in `styles/index.css`); `useFocusTrap` adds open notices'
  close buttons to the end of a dialog's Tab cycle; and `authStore` removes
  every open notice at sign-out and when a different member signs in, since
  an error can name other members

---

## API Integration

API calls are organized into domain-specific service files in `src/services/`. Each service uses the shared axios instance from `apiClient.ts`, with consistent interceptors:

```typescript
// Example: fetch members
import { userService } from "@/services/userServices";

const users = await userService.getUsers();

// Or use the raw API client (the module's default export)
import api from "@/services/apiClient";
const response = await api.get("/users");
```

The shared API client automatically:

- Sends httpOnly cookies with `withCredentials: true`
- Attaches CSRF token on state-changing requests
- Handles 401 → refresh → retry flow
- Includes stale-while-revalidate caching for GET requests
- Translates technical errors to user-friendly messages

Module-scoped services (e.g., `modules/scheduling/services/api.ts`) use `createApiClient()` for the same interceptor setup.

**A write clears the cache it changes, through any client** _(2026-11-23)_.
After a successful POST/PUT/PATCH/DELETE, both the global client and every
`createApiClient()` instance call `invalidateAfterMutation`
(`utils/apiCache.ts`), which clears the written resource's cached GETs plus
those named for it in `RELATED_PREFIXES` — a `/scheduling` or
`/event-requests` write also clears `/events` and `/dashboard`, so a signup
made through the Scheduling client no longer leaves the event page and the
dashboard stale for up to 30 seconds. `toCachePath` maps a module request onto
the cache's `/api/v1` keys. A new cross-resource dependency (a write in one
module that changes what another module's GET returns) belongs in
`RELATED_PREFIXES`.

---

## Building for Production

```bash
npm run build
# Output: frontend/dist/
```

The Docker build uses a multi-stage Dockerfile:

1. **Build stage** — npm install + npm run build (with VITE\_\* build args)
2. **Runtime stage** — Nginx serving static files + API proxy

---

## Browser Support

| Browser        | Support         |
| -------------- | --------------- |
| Chrome / Edge  | Last 2 versions |
| Firefox        | Last 2 versions |
| Safari         | Last 2 versions |
| iOS Safari     | Last 2 versions |
| Android Chrome | Last 2 versions |

---

**See also:** [Backend Development](Development-Backend) | [Technology Stack](Technology-Stack) | [Contributing](Contributing)
