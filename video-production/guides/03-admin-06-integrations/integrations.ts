import type { Page, Request, Route } from '@playwright/test';

import { TEST_USER, mockApi } from '../../../frontend/src/e2e/helpers';
import { NOTHING_WAITING } from '../../lib/dashboardWork';
import { ZONE } from '../../lib/recorder';
import { json } from '../10-pipelines-01-progress/pipeline';

/**
 * Oakville Fire Department's Integrations page as 03-admin-05-modules left
 * it, with Dana Whitfield signed in, and the routes that answer for it,
 * shared by the guides filmed there. Every write is recorded in `state`; one
 * no route expects, and any read none answers, is listed for the capture to
 * fail on. Names are invented, hosts are example or .invalid, and no key or
 * secret is real.
 */

export const SCREEN = { width: 1180, height: 820 };

export const DEPARTMENT = 'Oakville Fire Department';
export const ORG_ID = 'org-1';

export const OWNER = {
  id: 'owner-1',
  first: 'Dana',
  last: 'Whitfield',
  username: 'dwhitfield',
  email: 'dana.whitfield@example.com',
};

/** Six arbitrary digits; the step-up route below accepts only these. */
export const AUTHENTICATOR_CODE = '615284';

/** Where the app appears to live; the dev server's own address is never shown. */
export const SHOWN_ORIGIN = 'https://logbook.oakville-fire.invalid';

/** Oakville's records system, on the station network (RFC 5737). */
export const STATION_WEBHOOK = 'https://192.0.2.10/hooks/logbook';
export const PUBLIC_WEBHOOK = 'https://hooks.example.net/logbook';
export const WEBHOOK_SECRET = 'not-a-real-secret';

export const PRINTER = {
  name: 'Supply Room Printer',
  location: 'Station 1 supply room',
  host: '192.0.2.40',
};

export const HOUR = 3_600_000;
export const ahead = (ms: number) => new Date(Date.now() + ms).toISOString();

// ── Modules, as 03-admin-05-modules left them ──

export const MODULE_SETTINGS: Record<string, boolean> = {
  training: true,
  inventory: true,
  scheduling: true,
  apparatus: true,
  minutes: true,
  reports: true,
  notifications: false,
  forms: true,
  integrations: false,
  facilities: false,
  prospective_members: false,
  public_info: false,
  communications: false,
  elections: true,
  mobile: false,
  incidents: false,
  hr_payroll: false,
  grants: false,
  storefront: false,
  medical_supplies: false,
  finance: false,
  medical_screening: false,
  testing: false,
  history: false,
  links: false,
};

export const ESSENTIAL_MODULES = ['members', 'events', 'documents', 'roles', 'settings'];

// ── The integration catalog, as INTEGRATION_CATALOG seeds it ──

/** [type, name, category, status, description, contains PHI] */
export const CATALOG: [string, string, string, string, string, boolean?][] = [
  [
    'google-calendar',
    'Google Calendar',
    'Calendar',
    // Reported as coming soon while the server's calendar sync is off.
    'coming_soon',
    "Publish department events one way to a dedicated calendar that The Logbook creates in the department's Google account; members subscribe to that calendar. Edits made in Google are not copied back.",
  ],
  [
    'outlook',
    'Microsoft Outlook',
    'Calendar',
    'coming_soon',
    "Publish department events one way to a dedicated calendar that The Logbook creates in the department's Microsoft 365 account; members subscribe to that calendar. Edits made in Outlook are not copied back.",
  ],
  ['slack', 'Slack', 'Messaging', 'available', 'Send automated notifications to Slack channels for real-time updates.'],
  [
    'discord',
    'Discord',
    'Messaging',
    'available',
    'Post updates to Discord servers for volunteer department communication.',
  ],
  [
    'csv-import',
    'CSV Import/Export',
    'Data',
    'coming_soon',
    'Import and export data in CSV format for reporting and migration. Not yet usable as a configured integration — there is no generic import/export route here. Individual modules do ship their own working CSV exports (members, admin hours, finance, compliance reports) from their own pages.',
  ],
  [
    'ical',
    'iCalendar (ICS)',
    'Calendar',
    'available',
    "A read-only subscribe link to the department's published events — title, time, location and type, no descriptions or attendee details. Works with Apple Calendar, Google Calendar, Outlook and any app that subscribes to an iCal URL.",
  ],
  [
    'microsoft-teams',
    'Microsoft Teams',
    'Messaging',
    'available',
    'Send automated notifications to Teams channels via incoming webhooks.',
  ],
  [
    'nws-weather',
    'NWS Weather Alerts',
    'Safety',
    'available',
    "Receive NOAA weather alerts (tornado, flood, fire weather) for your station's zone. Free — no API key required.",
  ],
  [
    'nfirs-export',
    'NFIRS Export',
    'Reporting',
    'coming_soon',
    'Export incident data in NFIRS 5.0 format for state fire marshal reporting. Not yet usable: The Logbook has no incident/run record to export from, and no export route is wired up. The field mapping exists in nfirs_service.py awaiting an incident module.',
  ],
  [
    'generic-webhook',
    'Generic Webhooks',
    'Automation',
    'available',
    'Send outbound webhooks to any URL when events occur. Includes HMAC-SHA256 signatures for verification.',
  ],
  [
    'epcr-import',
    'Generic ePCR Import',
    'EMS',
    'coming_soon',
    'Import run data from any ePCR vendor (ImageTrend, ESO, Zoll, etc.) via CSV or NEMSIS XML file export. Not yet usable: the NEMSIS parser exists but there is no upload route and no incident record to import into.',
    true,
  ],
  [
    'nemsis-export',
    'NEMSIS Response Module Export',
    'EMS',
    'coming_soon',
    'Export dispatch and response data in NEMSIS 3.5 format for state EMS reporting. Not yet usable: there is no response record to export from and no export route is wired up. The field mapping exists in nemsis_service.py awaiting an incident module.',
    true,
  ],
  [
    'salesforce',
    'Salesforce',
    'CRM',
    'available',
    'Sync department contacts, donors, and community engagement data with Salesforce CRM. Supports push, pull, or bidirectional sync of members, events, training records, and incidents.',
  ],
  [
    'nfc-id-cards',
    'NFC ID Cards',
    'Access Control',
    'available',
    "Issue member ID cards carrying an NFC tag, and check members in to shifts, meetings and admin hours by tapping one against a reader. Cards are issued by an officer from the member's profile; members cannot register their own. Turn this off and no card can be issued or read.",
  ],
  [
    'google-workspace',
    'Google Workspace',
    'Access Control',
    'available',
    'Create a Google Workspace account for each applicant the department converts to a member, at their department email address, and add it to the groups you choose. Uses a service account with domain-wide delegation. Only an organization administrator can connect or change it.',
  ],
  [
    'microsoft-365',
    'Microsoft 365',
    'Access Control',
    'available',
    'Create a Microsoft 365 account for each applicant the department converts to a member, at their department email address, license it and add it to the groups you choose. Uses an Entra ID application with Microsoft Graph permissions. Only an organization administrator can connect or change it, and only one of Google Workspace and Microsoft 365 can be connected.',
  ],
  [
    'documenso',
    'Documenso',
    'Documents',
    'available',
    'Send documents for electronic signature via Documenso, the open-source DocuSign alternative. Works with Documenso Cloud or a self-hosted instance.',
  ],
  [
    'calcom',
    'Cal.com',
    'Scheduling',
    'available',
    'Pull scheduled bookings from Cal.com, the open-source Calendly alternative. Surface member interviews, inspections, and appointments as Logbook events.',
  ],
  [
    'paypal',
    'PayPal',
    'Payments',
    'available',
    "Reconcile store payments automatically. Connect the department's own PayPal Business account and PayPal will tell Logbook what it received; captures whose reference carries a store order number settle that order without anyone marking it paid by hand. No payment is ever taken on this site.",
  ],
  [
    'zeffy',
    'Zeffy',
    'Payments',
    'available',
    "Read donations, event tickets and memberships sold through the department's Zeffy account into the Logbook. Link each Zeffy campaign to a fundraising campaign, fundraising event or dues schedule, and its payments are recorded there as they arrive, including refunds. Read-only: nothing is ever changed in Zeffy, and Zeffy keeps issuing the tax receipts.",
  ],
  [
    'claude-mcp',
    'Claude (MCP)',
    'AI Assistants',
    'available',
    'Let Claude answer questions about the department over the Model Context Protocol: rosters, schedules, training and certification status, inventory, apparatus, facilities, published minutes and documents. Member records never carry personal information — phone numbers, email, home addresses, dates of birth, emergency contacts, medical results — whatever the settings, and free text is scrubbed of phone numbers and email addresses; other details typed into published content pass through. Off until an IT administrator connects it and issues a service key.',
  ],
  [
    'active911',
    'Active911',
    'Dispatch',
    'coming_soon',
    'Receive dispatch alerts and mapping from Active911 paging platform.',
  ],
  [
    'google-maps',
    'Google Maps',
    'Mapping',
    'coming_soon',
    'Hydrant mapping, pre-plan locations, and route optimization.',
  ],
  ['zapier', 'Zapier', 'Automation', 'coming_soon', 'Connect to 5,000+ apps with no-code automation workflows.'],
  [
    'whatsapp',
    'WhatsApp Business',
    'Messaging',
    'coming_soon',
    'Send department notifications via WhatsApp for international teams.',
  ],
  [
    'imagetrend',
    'ImageTrend',
    'EMS',
    'coming_soon',
    'Connect to ImageTrend for automated ePCR sync. Requires ImageTrend Connect API access (contact your ImageTrend rep to verify your plan includes API access).',
  ],
  [
    'eso-solutions',
    'ESO Solutions',
    'EMS',
    'coming_soon',
    "Import run reports from ESO. Requires ESO API agreement (most departments can use the Generic ePCR Import with ESO's CSV export in the meantime).",
  ],
  [
    'nremt',
    'NREMT Verification',
    'EMS',
    'coming_soon',
    'Verify EMS certification status. Note: NREMT does not currently offer a programmatic API — this integration is pending future NREMT API availability.',
  ],
  [
    'firstwatch',
    'FirstWatch',
    'EMS',
    'coming_soon',
    'Clinical quality analytics integration. Requires FirstWatch vendor partnership.',
  ],
  ['pulse-point', 'PulsePoint', 'Dispatch', 'coming_soon', 'CPR/AED citizen responder alerts and public safety data.'],
];

export interface Integration {
  id: string;
  organization_id: string;
  integration_type: string;
  name: string;
  description: string;
  category: string;
  status: string;
  config: Record<string, unknown>;
  enabled: boolean;
  contains_phi: boolean;
  last_sync_at: string | null;
  last_success_at: string | null;
  last_error: string | null;
  last_error_at: string | null;
  consecutive_error_count: number;
  credential_days_left: number | null;
  credential_expiring: boolean;
  health: string;
  supports_sync: boolean;
  created_at: string;
  updated_at: string;
}

export const SEEDED_AT = new Date(Date.now() - 30 * 24 * HOUR).toISOString();

/** _integration_to_dict for a row nobody has connected yet. */
export const integrationRow = ([
  type,
  name,
  category,
  status,
  description,
  phi,
]: (typeof CATALOG)[number]): Integration => ({
  id: `int-${type}`,
  organization_id: ORG_ID,
  integration_type: type,
  name,
  description,
  category,
  status,
  config: {},
  enabled: false,
  contains_phi: phi === true,
  last_sync_at: null,
  last_success_at: null,
  last_error: null,
  last_error_at: null,
  consecutive_error_count: 0,
  credential_days_left: null,
  credential_expiring: false,
  health: 'unknown',
  supports_sync: type === 'salesforce',
  created_at: SEEDED_AT,
  updated_at: SEEDED_AT,
});

// ── Organization settings, as setup saved them (02-setup-05-integrations) ──

/** EmailServiceSettings.redacted(): a saved secret comes back as this marker. */
export const REDACTED = '••••••••';

export const EMAIL_SERVICE = {
  enabled: true,
  platform: 'selfhosted',
  smtp_host: 'smtp.example.com',
  smtp_port: 587,
  smtp_user: 'notifications@example.com',
  smtp_password: REDACTED,
  smtp_encryption: 'tls',
  use_tls: true,
  from_email: 'notifications@example.com',
  from_name: DEPARTMENT,
};

export const ORGANIZATION_SETTINGS: Record<string, unknown> = {
  contact_info_visibility: { enabled: false, show_email: false, show_phone: false, show_mobile: false },
  email_service: EMAIL_SERVICE,
  file_storage: { platform: 'local' },
  auth: { provider: 'local' },
  appearance: { navigation_layout: 'left' },
  forms: { embed_allowed_origins: [] },
};

/** EmailLinkDomainResponse for a server whose FRONTEND_URL is its public address. */
export const LINK_DOMAIN = {
  effective_url: SHOWN_ORIGIN,
  configured_url: SHOWN_ORIGIN,
  deployment_url: SHOWN_ORIGIN,
  override_url: null,
  source: 'frontend_url',
  is_loopback: false,
  is_private_network: false,
  is_https: true,
  email_enabled: true,
  allowed_hosts: [new URL(SHOWN_ORIGIN).host],
};

export const PROFILE = {
  name: DEPARTMENT,
  short_name: 'OFD',
  timezone: ZONE,
  phone: '(217) 555-0140',
  email: 'contact@example.com',
  website: '',
  county: '',
  founded_year: null,
  logo: null,
  mailing_address: { line1: '400 Station Street', line2: '', city: 'Oakville', state: 'IL', zip: '62999' },
  physical_address_same: true,
  physical_address: { line1: '', line2: '', city: '', state: '', zip: '' },
};

// ── Label printers ──

export interface Printer {
  id: string;
  name: string;
  location: string | null;
  host: string;
  port: number;
  language: string;
  dpi: number;
  label_format: string;
  custom_width: number | null;
  custom_height: number | null;
  darkness: number | null;
  is_default: boolean;
  is_active: boolean;
}

/** A ZPL printer answering ~HI with its own resolution, and no faults. */
export const PROBE_ANSWER = {
  responded: true,
  identified: true,
  model: 'ZPL desktop printer',
  firmware: 'V1.0',
  reported_dpi: 300,
  errors: [],
  warnings: [],
  status_available: true,
};

// ── State ──

export interface State {
  moduleSettings: Record<string, boolean>;
  modulePatches: Record<string, unknown>[];
  integrations: Integration[];
  connects: { id: string; body: unknown }[];
  /** Writes refused for want of a step-up, by path. */
  refused: string[];
  stepUps: Record<string, unknown>[];
  steppedUp: boolean;
  feedToken: string;
  feedRotations: number;
  connectionTests: string[];
  emailTests: Record<string, unknown>[];
  probes: Record<string, unknown>[];
  printers: Printer[];
  printerCreates: Record<string, unknown>[];
  testLabels: string[];
  logo: string;
  unexpected: string[];
  unmocked: Set<string>;
}

export const state: State = {
  moduleSettings: { ...MODULE_SETTINGS },
  modulePatches: [],
  integrations: [...CATALOG].sort((a, b) => a[1].toLowerCase().localeCompare(b[1].toLowerCase())).map(integrationRow),
  connects: [],
  refused: [],
  stepUps: [],
  steppedUp: false,
  feedToken: 'feed-token-first-0000',
  feedRotations: 0,
  connectionTests: [],
  emailTests: [],
  probes: [],
  printers: [],
  printerCreates: [],
  testLabels: [],
  logo: '',
  unexpected: [],
  unmocked: new Set(),
};

export const enabledModules = () => [
  ...ESSENTIAL_MODULES,
  ...Object.entries(state.moduleSettings)
    .filter(([, on]) => on)
    .map(([key]) => key),
];

export const modulesResponse = () => ({
  enabled_modules: enabledModules(),
  module_settings: state.moduleSettings,
  configured: true,
});

/** A write this capture does not make: recorded, refused, and failed at the end. */
export const refuse = (route: Route, request: Request, path: string) => {
  state.unexpected.push(`${request.method()} ${path}`);
  return json(route, { detail: 'Not in this guide' }, 404);
};

/** The answer require_stepup gives a session that has not re-verified. */
export const stepUpRequired = (route: Route, path: string) => {
  state.refused.push(path);
  return route.fulfill({
    status: 403,
    contentType: 'application/json',
    headers: { 'X-Stepup-Required': 'true' },
    body: JSON.stringify({ detail: 'Please confirm your identity to continue.', code: 'LB-AUTH-013' }),
  });
};

export const feedPath = () => `/api/public/v1/calendar/org/${state.feedToken}.ics`;

export const replaceIntegration = (next: Integration) => {
  state.integrations = state.integrations.map((i) => (i.id === next.id ? next : i));
};

/** What connect_integration does with this body, for the three this guide connects. */
export async function connect(route: Route, integration: Integration, body: unknown) {
  const path = `/integrations/${integration.id}/connect`;
  if (!state.steppedUp) return stepUpRequired(route, `POST ${path}`);
  state.connects.push({ id: integration.id, body });
  const config =
    typeof body === 'object' && body !== null && 'config' in body
      ? ((body as { config: Record<string, unknown> }).config ?? {})
      : {};
  if (integration.integration_type === 'paypal') {
    const labels: Record<string, string> = { client_id: 'Client ID', client_secret: 'Client Secret' };
    const missing = Object.keys(labels).filter((key) => !config[key]);
    if (missing.length > 0) {
      return json(route, { detail: `PayPal needs: ${missing.map((key) => labels[key] ?? key).join(', ')}` }, 400);
    }
  }
  if (integration.integration_type === 'generic-webhook' && config.url === STATION_WEBHOOK) {
    return json(
      route,
      {
        detail:
          'URL resolves to a private/internal IP address (192.0.2.10). Integration URLs must point to public endpoints.',
      },
      400
    );
  }
  if (integration.integration_type !== 'ical' && integration.integration_type !== 'generic-webhook') {
    return refuse(route, route.request(), path);
  }
  // Secrets are stored apart and never echoed back.
  const publicConfig = Object.fromEntries(Object.entries(config).filter(([key]) => key !== 'secret'));
  const now = new Date().toISOString();
  const connected: Integration = {
    ...integration,
    status: 'connected',
    enabled: true,
    config: { ...integration.config, ...publicConfig },
    updated_at: now,
  };
  replaceIntegration(connected);
  return json(route, connected);
}

export async function integrationsRoute(route: Route, request: Request) {
  const method = request.method();
  const path = new URL(request.url()).pathname.replace(/^\/api\/v1\/integrations\/?/, '');
  if (method === 'GET' && path === '') return json(route, state.integrations);
  if (method === 'GET' && path === 'connected') {
    return json(
      route,
      state.integrations.map((i) => ({ integration_type: i.integration_type, status: i.status, enabled: i.enabled }))
    );
  }
  const [id = '', ...rest] = path.split('/');
  const action = rest.join('/');
  const integration = state.integrations.find((i) => i.id === id);
  if (!integration) {
    if (method === 'GET') {
      state.unmocked.add(`GET /integrations/${path}`);
      return route.fallback();
    }
    return refuse(route, request, `/integrations/${path}`);
  }
  if (method === 'POST' && action === 'connect') return connect(route, integration, request.postDataJSON());
  if (integration.integration_type === 'ical' && integration.status === 'connected') {
    if (method === 'GET' && action === 'ical-feed')
      return json(route, { token: state.feedToken, feed_path: feedPath() });
    if (method === 'POST' && action === 'ical-feed/rotate') {
      state.feedRotations += 1;
      state.feedToken = 'feed-token-second-0000';
      return json(route, { token: state.feedToken, feed_path: feedPath() });
    }
  }
  if (
    method === 'POST' &&
    action === 'test-connection' &&
    integration.integration_type === 'generic-webhook' &&
    integration.status === 'connected'
  ) {
    state.connectionTests.push(integration.id);
    const now = new Date().toISOString();
    // A successful test is recorded as a run, so the card reads healthy after.
    replaceIntegration({ ...integration, last_success_at: now, health: 'healthy', updated_at: now });
    return json(route, { success: true, message: 'Test webhook delivered successfully' });
  }
  if (method === 'GET') {
    state.unmocked.add(`GET /integrations/${path}`);
    return route.fallback();
  }
  return refuse(route, request, `/integrations/${path}`);
}

export async function labelPrintersRoute(route: Route, request: Request) {
  const method = request.method();
  const path = new URL(request.url()).pathname.replace(/^\/api\/v1\/label-printers\/?/, '');
  if (method === 'GET' && path === '') return json(route, { printers: state.printers });
  if (method === 'POST' && path === 'probe') {
    state.probes.push(request.postDataJSON() as Record<string, unknown>);
    return json(route, PROBE_ANSWER);
  }
  if (method === 'POST' && path === '') {
    const body = request.postDataJSON() as Record<string, unknown>;
    state.printerCreates.push(body);
    const printer: Printer = {
      id: 'printer-1',
      name: String(body.name),
      location: typeof body.location === 'string' ? body.location : null,
      host: String(body.host),
      port: Number(body.port),
      language: String(body.language),
      dpi: Number(body.dpi),
      label_format: String(body.label_format),
      custom_width: null,
      custom_height: null,
      darkness: null,
      is_default: body.is_default === true,
      is_active: true,
    };
    state.printers = [printer];
    return json(route, printer, 201);
  }
  const saved = state.printers.find((p) => path === `${p.id}/test`);
  if (method === 'POST' && saved) {
    state.testLabels.push(saved.id);
    return json(route, {
      printer_id: saved.id,
      printer_name: saved.name,
      printer_errors: [],
      printer_warnings: [],
      status_known: true,
    });
  }
  if (method === 'GET') {
    state.unmocked.add(`GET /label-printers/${path}`);
    return route.fallback();
  }
  return refuse(route, request, `/label-printers/${path}`);
}

export async function organizationSettingsRoute(route: Route, request: Request) {
  const method = request.method();
  const path = new URL(request.url()).pathname.replace(/^\/api\/v1\/organization\/settings\/?/, '');
  if (method === 'GET' && path === '') return json(route, ORGANIZATION_SETTINGS);
  if (method === 'GET' && path === 'email/link-domain') return json(route, LINK_DOMAIN);
  if (method === 'POST' && path === 'email/test') {
    state.emailTests.push(request.postDataJSON() as Record<string, unknown>);
    // test_smtp_connection on a STARTTLS server that accepted the login.
    return json(route, {
      success: true,
      message: 'SMTP connection successful',
      details: { connected: true, tls_enabled: true, authenticated: true },
    });
  }
  if (method === 'GET') {
    state.unmocked.add(`GET /organization/settings/${path}`);
    return route.fallback();
  }
  return refuse(route, request, `/organization/settings/${path}`);
}

// ── Dana's own record ──

export const OWNER_ME = {
  ...TEST_USER,
  id: OWNER.id,
  organization_id: ORG_ID,
  username: OWNER.username,
  email: OWNER.email,
  first_name: OWNER.first,
  last_name: OWNER.last,
  membership_type: 'active',
  rank: 'lieutenant',
  timezone: ZONE,
  permissions: ['*'],
  // An authenticator app and no passkey: the step-up asks for a code.
  mfa_enabled: true,
  passkey_count: 0,
};

export async function mockIntegrations(page: Page) {
  // The E2E fixtures first, serving empty collections.
  await mockApi(page, { empty: true, permissions: ['*'] });
  // Every read that reaches here was answered by no route of this guide's and
  // would get the fixtures' generic answer; it is recorded, and fails the run.
  await page.route('**/api/v1/**', (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname.replace(/^\/api\/v1/, '');
    if (request.method() === 'GET') state.unmocked.add(`GET ${path}`);
    else state.unexpected.push(`${request.method()} ${path}`);
    return route.fallback();
  });
  // The routes below are registered later, so they win where they overlap.
  await page.route(
    (url) => url.pathname === '/api/v1/integrations' || url.pathname.startsWith('/api/v1/integrations/'),
    (route) => integrationsRoute(route, route.request())
  );
  await page.route(
    (url) => url.pathname === '/api/v1/label-printers' || url.pathname.startsWith('/api/v1/label-printers/'),
    (route) => labelPrintersRoute(route, route.request())
  );
  await page.route(
    (url) =>
      url.pathname === '/api/v1/organization/settings' || url.pathname.startsWith('/api/v1/organization/settings/'),
    (route) => organizationSettingsRoute(route, route.request())
  );
  await page.route('**/api/v1/organization/modules', (route) => {
    const request = route.request();
    if (request.method() === 'PATCH') {
      const body = request.postDataJSON() as Record<string, unknown>;
      state.modulePatches.push(body);
      for (const [key, value] of Object.entries(body)) {
        if (typeof value === 'boolean') state.moduleSettings = { ...state.moduleSettings, [key]: value };
      }
      return json(route, modulesResponse());
    }
    if (request.method() !== 'GET') return refuse(route, request, '/organization/modules');
    return json(route, modulesResponse());
  });
  await page.route('**/api/v1/organization/profile', (route) => {
    if (route.request().method() !== 'GET') return refuse(route, route.request(), '/organization/profile');
    return json(route, PROFILE);
  });
  await page.route('**/api/v1/auth/step-up', (route) => {
    const body = route.request().postDataJSON() as Record<string, unknown>;
    state.stepUps.push(body);
    if (body.code !== AUTHENTICATOR_CODE)
      return json(route, { detail: 'Verification failed', code: 'LB-AUTH-004' }, 400);
    state.steppedUp = true;
    return json(route, { verified: true, valid_for_minutes: 10 });
  });
  await page.route('**/api/v1/organization/setup-checklist', (route) =>
    json(route, { items: [], completed_count: 6, total_count: 15, enabled_modules: enabledModules() })
  );
  await page.route('**/api/v1/onboarding/status', (route) =>
    json(route, {
      needs_onboarding: false,
      is_completed: true,
      current_step: 12,
      total_steps: 12,
      steps_completed: {},
      organization_name: DEPARTMENT,
    })
  );
  await page.route('**/api/v1/auth/me', (route) => json(route, OWNER_ME));
  await page.route('**/api/v1/auth/branding', (route) =>
    json(route, { name: DEPARTMENT, logo: state.logo, navigation_layout: 'left' })
  );

  // ── The dashboard's personal reads, answered as for an account with no
  // shifts, events, training, gear or hours yet. ──
  await page.route('**/api/v1/dashboard/work', (route) => json(route, NOTHING_WAITING));
  await page.route('**/api/v1/scheduling/my-hours-history**', (route) =>
    json(route, { current_month: { hours: 0, shifts: 0, calls: 0 }, months: [], years: [], all_time: { hours: 0 } })
  );
  await page.route('**/api/v1/scheduling/my-shifts**', (route) => json(route, { shifts: [], total: 0 }));
  await page.route('**/api/v1/scheduling/shifts/open**', (route) => json(route, []));
  await page.route('**/api/v1/scheduling/eligibility/positions**', (route) =>
    json(route, { positions: [], is_excluded: false })
  );
  await page.route('**/api/v1/admin-hours/summary**', (route) =>
    json(route, {
      totalHours: 0,
      totalEntries: 0,
      approvedHours: 0,
      approvedEntries: 0,
      pendingHours: 0,
      pendingEntries: 0,
      byCategory: [],
    })
  );
  await page.route(`**/api/v1/inventory/users/${OWNER.id}/inventory**`, (route) =>
    json(route, { permanent_assignments: [], issued_items: [], active_checkouts: [] })
  );
  await page.route('**/api/v1/users/me/crew', (route) => json(route, { members: [] }));
  await page.route('**/api/v1/users/leave-requests/summary', (route) =>
    json(route, { requests_enabled: false, to_decide: 0, waiting_on_me: 0 })
  );
  await page.route('**/api/v1/users/property-return-reminders/overdue', (route) =>
    json(route, { overdue_count: 0, members: [] })
  );
  await page.route('**/api/v1/meetings/waiver-requests/attention', (route) =>
    json(route, { decides: false, pending: 0 })
  );
  await page.route('**/api/v1/training/waivers/requests/attention', (route) =>
    json(route, { decides: true, pending: 0 })
  );
  await page.route('**/api/v1/training/programs/enrollments/me**', (route) => json(route, []));
  await page.route(
    (url) => url.pathname === '/api/v1/events',
    (route) => json(route, [])
  );
  await page.route('**/api/v1/training/module-config/my-training**', (route) =>
    json(route, { hours_summary: { hours_this_month: 0, total_hours: 0 }, certifications: [] })
  );
  await page.route('**/api/v1/training/module-config/config', (route) =>
    json(route, { organization_id: ORG_ID, practical_skills_method: 'skills_testing' })
  );
  await page.route('**/api/v1/scheduling/settings**', (route) =>
    json(route, {
      platoons_enabled: false,
      require_end_of_shift_checks: false,
      call_tracking: { mode: 'detailed', call_types: [] },
      signup_closes_minutes_before: 0,
      late_signup_grace_minutes: 60,
      open_ended_shift_cushion_hours: 12,
    })
  );
  // The shell's own reads: no notices, the shipped session limits, and
  // scheduling as setup left it.
  await page.route('**/api/v1/system-notices', (route) => json(route, []));
  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  await page.route('**/api/v1/auth/session-settings', (route) =>
    json(route, {
      session_timeout_minutes: 15,
      password_max_age_days: 90,
      session_ends_at: ahead(11 * HOUR),
      is_kiosk: false,
      kiosk_available: true,
    })
  );
  await page.route('**/api/v1/messages/inbox**', (route) => {
    const path = new URL(route.request().url()).pathname;
    return json(route, path.endsWith('/unread-count') ? { unread_count: 0 } : []);
  });
}

/**
 * Show the app under SHOWN_ORIGIN wherever it prints its own address: the
 * calendar feed link (an input's value) and the PayPal webhook address (text).
 *
 * The email link-address card compares the address it is viewed at with the
 * one emails use. On a real installation they are the same, and it shows
 * neither its mismatch warning nor "Use the address I'm on now"; here the page
 * runs on the dev server, so both would appear, and print the dev server's
 * address. They are hidden, as the department would see the card.
 */
export async function decoyOrigin(page: Page) {
  await page.addInitScript((shown) => {
    const real = window.location.origin;
    const native = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
    if (native?.set && native.get) {
      const { get, set } = native;
      Object.defineProperty(HTMLInputElement.prototype, 'value', {
        configurable: true,
        get() {
          return get.call(this);
        },
        set(v: unknown) {
          set.call(this, typeof v === 'string' ? v.split(real).join(shown) : v);
        },
      });
    }
    const scrub = () => {
      const body = document.body;
      if (!body) return;
      const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const text = node.nodeValue ?? '';
        if (text.includes(real)) node.nodeValue = text.split(real).join(shown);
      }
      for (const el of body.querySelectorAll<HTMLElement>('.alert-warning, button')) {
        const text = el.textContent ?? '';
        if (text.includes('You are viewing this site at') || text.startsWith('Use the address I')) {
          el.style.display = 'none';
        }
      }
    };
    new MutationObserver(scrub).observe(document, { subtree: true, childList: true, characterData: true });
  }, SHOWN_ORIGIN);
}

/** The plain round logo 02-setup-01-organization uploaded. */
export async function drawLogo(page: Page): Promise<string> {
  const url = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 256;
    const g = canvas.getContext('2d');
    if (!g) return '';
    g.fillStyle = '#991b1b';
    g.beginPath();
    g.arc(128, 128, 120, 0, Math.PI * 2);
    g.fill();
    g.strokeStyle = '#ffffff';
    g.lineWidth = 8;
    g.beginPath();
    g.arc(128, 128, 100, 0, Math.PI * 2);
    g.stroke();
    g.fillStyle = '#ffffff';
    g.font = 'bold 64px sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText('OFD', 128, 132);
    return canvas.toDataURL('image/png');
  });
  if (!url) throw new Error('could not draw the logo');
  return url;
}
