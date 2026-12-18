# The Logbook - Frontend

React + TypeScript + Vite frontend application for The Logbook fire department intranet.

## Features

- ⚡ **Vite** - Lightning fast build tool
- ⚛️ **React 19** - Latest React with hooks
- 📘 **TypeScript** - Type safety
- 🎨 **Tailwind CSS** - Utility-first CSS
- 🚀 **React Router** - Client-side routing
- 🔔 **React Hot Toast** - Beautiful notifications
- 📱 **PWA Ready** - Progressive Web App support
- ♿ **Accessible** - WCAG 2.1 Level AA compliant

## Getting Started

### Prerequisites

- Node.js 22.22.1 or higher
- npm 10 or higher (both are the `engines` floor in `package.json`; there is no `engine-strict`, so npm warns on an older version rather than refusing) — this repo uses npm workspaces with a single root lockfile, so run `npm install` from the repo root, not from `frontend/`

### Installation

```bash
# Install dependencies
npm install

# Copy environment variables
cp .env.example .env

# Start development server
npm run dev
```

The app will be available at http://localhost:3000

### Environment Variables

**For development (with Vite dev server proxy):**

```env
VITE_API_URL=/api/v1
```

**For production (Docker with nginx proxy):**

```env
VITE_API_URL=/api/v1
```

The Vite dev proxy defaults to `http://localhost:3001`. For a different
backend address, set `VITE_BACKEND_URL` when starting Vite (for example,
`VITE_BACKEND_URL=http://localhost:8000 npm run dev`). Setting it in
`frontend/.env` does not change the proxy. In production, nginx handles the
proxying and only `VITE_API_URL=/api/v1` is needed.

## Development

```bash
# Start dev server
npm run dev

# Build for production
npm run build

# Preview production build
npm run preview

# Run tests
npm run test

# Lint code
npm run lint

# Format code
npm run format

# Type check
npm run typecheck
```

## Project Structure

```
frontend/
├── public/              # Static assets
│   └── favicon.svg      # App icon
├── src/
│   ├── components/      # Reusable components
│   ├── pages/           # Page components
│   ├── modules/         # Feature modules
│   │   └── onboarding/pages/
│   │       ├── Welcome.tsx          # Landing page with fade-in
│   │       └── OnboardingCheck.tsx  # Onboarding status check
│   ├── hooks/           # Custom React hooks
│   ├── utils/           # Utility functions
│   ├── types/           # TypeScript types
│   ├── styles/          # Global styles
│   │   └── index.css    # Tailwind import, @theme tokens and @utility classes
│   ├── App.tsx          # Main app component
│   ├── main.tsx         # Entry point
│   └── vite-env.d.ts    # Vite TypeScript definitions
├── index.html           # HTML template
├── vite.config.ts       # Vite configuration
├── postcss.config.js    # Loads @tailwindcss/postcss (Tailwind v4 is configured in CSS; there is no tailwind.config.js)
├── tsconfig.json        # TypeScript configuration
└── package.json         # Dependencies
```

## Pages

### Welcome Page (/)

The landing page with a beautiful fade-in animation:

- Blank screen for 3 seconds
- "Welcome to The Logbook" title fades in
- Description paragraph fades in after 1 second
- Security feature badges
- Auto-redirects to onboarding check after 10 seconds

### Onboarding Check (/onboarding)

Checks if the system needs onboarding:

- Calls `/api/v1/onboarding/status`
- Redirects to onboarding wizard if needed
- Redirects to login if already complete
- Shows error message if backend is unreachable

## Building for Production

```bash
# Build the app
npm run build

# The built files will be in the dist/ folder
# Serve with any static file server or use nginx
```

### Progressive Web App validation

The production build generates the web app manifest and service worker. It
precaches the application shell for offline launches, caches visited frontend
chunks, and deliberately keeps authenticated API responses out of browser
caches. Install icons, iOS launch images, screenshots, and an in-app install
prompt are also included.

Run the production PWA contract check after changing the manifest, service
worker caching rules, or install assets:

```bash
npm run validate:pwa
```

The check builds the production app and fails when the manifest link, required
install metadata and icons, offline navigation shell, push worker, or
network-only rules are missing. Service workers require a secure context in
deployment (HTTPS, with `localhost` permitted for local testing).

For a browser-level check, `npm run test:pwa` builds and serves the production
bundle, confirms that Chromium installs and controls the page with the generated
service worker, activates an updated worker, verifies API requests are absent
from Cache Storage, and opens the login shell after taking the browser fully
offline. The ordinary Playwright suite cannot provide this coverage because it
runs against Vite's development server, where service-worker registration is
disabled.

All generated frontend chunks are precached so a cold offline launch never
fails on a transitive JavaScript import. Authenticated API responses are never
cached, so screens that require server data still need connectivity. Features
that queue offline mutations, such as supported field-report drafts, own their
persistence and synchronization behavior separately from the service worker.

## Docker

```bash
# Development
docker-compose up frontend

# Production build — run from the repository root, not from frontend/.
# The image installs from the workspace lockfile at the root, so the root
# must be the build context.
docker build -f frontend/Dockerfile --target production -t logbook-frontend .
docker run -p 80:80 logbook-frontend
```

## Accessibility

The frontend is built with accessibility in mind:

- ✅ Semantic HTML
- ✅ ARIA labels where needed
- ✅ Keyboard navigation
- ✅ Focus indicators
- ✅ Skip to main content link
- ✅ Screen reader friendly
- ✅ High contrast colors
- ✅ Proper heading hierarchy

## Browser Support

- Chrome/Edge (last 2 versions)
- Firefox (last 2 versions)
- Safari (last 2 versions)
- iOS Safari (last 2 versions)
- Android Chrome (last 2 versions)

## Contributing

1. Follow the existing code style
2. Write TypeScript with proper types
3. Ensure accessibility standards
4. Test on multiple browsers
5. Update documentation

## License

MIT License - see LICENSE file for details
