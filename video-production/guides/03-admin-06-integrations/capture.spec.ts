import { expect, test, type Page, type Request, type Route } from '@playwright/test';

import { TEST_USER, mockApi } from '../../../frontend/src/e2e/helpers';
import { SCALE, ZONE, centre, prepare, recordShots, settle, tap } from '../../lib/recorder';
import { json } from '../10-pipelines-01-progress/pipeline';

/**
 * IT Manager Guide, Chapter 7 — "External Integrations", on a landscape tablet.
 *
 * Oakville Fire Department as 03-admin-05-modules left it. Dana Whitfield,
 * the System Owner, holds IT Manager (`*`), with an authenticator app and no
 * passkey, so the step-up asks for a code.
 *
 * Followed as the app runs it, not as the script first wrote it:
 * - Integrations is a standard module that Oakville left off, so the page is
 *   reached only after Organization Settings → Modules turns it on (PATCH
 *   /organization/modules). Its menu entry is under Forms & Comms.
 * - The list is the backend's INTEGRATION_CATALOG (api/v1/endpoints/
 *   integrations.py), every row seeded for every department: 30 entries, 15
 *   coming soon. Google Calendar and Outlook count among those while the
 *   server's CALENDAR_SYNC_ENABLED is off, its default (_effective_status);
 *   with it on they publish one way into a calendar of their own. The script's
 *   "members export to their personal calendars" is the member's own feed on
 *   My Shifts, not an integration.
 * - Connecting needs a step-up (require_stepup on /connect). PayPal refuses
 *   to connect without client_id and client_secret, with the backend's own
 *   "PayPal needs: …" (_CREDENTIALS_REQUIRED_TO_CONNECT, worded by _field_label).
 * - A webhook address is refused when it resolves to a private address
 *   (validate_integration_url), with the validator's own message.
 * - Email: the link-address card, the five platforms, the "Not configured"
 *   warning (missing_for_enabled refuses that save), and Test Connection,
 *   which signs in and sends nothing (check_email_settings).
 * - Label printers: the server dials the printer, only inside
 *   LABEL_PRINTER_ALLOWED_NETWORKS (empty by default: printer_transport.py),
 *   on 9100–9109 or 6101; saving checks the port but not the address.
 *
 * Every write is asserted by body, and any write this capture does not expect,
 * and any read none of its routes answers, fails the run at the end. Names are
 * invented; emails are at example.com, hosts at example.net or .invalid, and
 * the printer and the refused webhook use RFC 5737 addresses. No key or secret
 * shown is real.
 */

const SCREEN = { width: 1180, height: 820 };

const DEPARTMENT = 'Oakville Fire Department';
const ORG_ID = 'org-1';

const OWNER = {
  id: 'owner-1',
  first: 'Dana',
  last: 'Whitfield',
  username: 'dwhitfield',
  email: 'dana.whitfield@example.com',
};

/** Six arbitrary digits; the step-up route below accepts only these. */
const AUTHENTICATOR_CODE = '615284';

/** Where the app appears to live; the dev server's own address is never shown. */
const SHOWN_ORIGIN = 'https://logbook.oakville-fire.invalid';

/** Oakville's records system, on the station network (RFC 5737). */
const STATION_WEBHOOK = 'https://192.0.2.10/hooks/logbook';
const PUBLIC_WEBHOOK = 'https://hooks.example.net/logbook';
const WEBHOOK_SECRET = 'not-a-real-secret';

const PRINTER = {
  name: 'Supply Room Printer',
  location: 'Station 1 supply room',
  host: '192.0.2.40',
};

const HOUR = 3_600_000;
const ahead = (ms: number) => new Date(Date.now() + ms).toISOString();

// ── Modules, as 03-admin-05-modules left them ──

const MODULE_SETTINGS: Record<string, boolean> = {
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

const ESSENTIAL_MODULES = ['members', 'events', 'documents', 'roles', 'settings'];

// ── The integration catalog, as INTEGRATION_CATALOG seeds it ──

/** [type, name, category, status, description, contains PHI] */
const CATALOG: [string, string, string, string, string, boolean?][] = [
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

interface Integration {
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

const SEEDED_AT = new Date(Date.now() - 30 * 24 * HOUR).toISOString();

/** _integration_to_dict for a row nobody has connected yet. */
const integrationRow = ([type, name, category, status, description, phi]: (typeof CATALOG)[number]): Integration => ({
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
const REDACTED = '••••••••';

const EMAIL_SERVICE = {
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

const ORGANIZATION_SETTINGS: Record<string, unknown> = {
  contact_info_visibility: { enabled: false, show_email: false, show_phone: false, show_mobile: false },
  email_service: EMAIL_SERVICE,
  file_storage: { platform: 'local' },
  auth: { provider: 'local' },
  appearance: { navigation_layout: 'left' },
  forms: { embed_allowed_origins: [] },
};

/** EmailLinkDomainResponse for a server whose FRONTEND_URL is its public address. */
const LINK_DOMAIN = {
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

const PROFILE = {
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

interface Printer {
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
const PROBE_ANSWER = {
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

interface State {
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

const state: State = {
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

const enabledModules = () => [
  ...ESSENTIAL_MODULES,
  ...Object.entries(state.moduleSettings)
    .filter(([, on]) => on)
    .map(([key]) => key),
];

const modulesResponse = () => ({
  enabled_modules: enabledModules(),
  module_settings: state.moduleSettings,
  configured: true,
});

/** A write this capture does not make: recorded, refused, and failed at the end. */
const refuse = (route: Route, request: Request, path: string) => {
  state.unexpected.push(`${request.method()} ${path}`);
  return json(route, { detail: 'Not in this guide' }, 404);
};

/** The answer require_stepup gives a session that has not re-verified. */
const stepUpRequired = (route: Route, path: string) => {
  state.refused.push(path);
  return route.fulfill({
    status: 403,
    contentType: 'application/json',
    headers: { 'X-Stepup-Required': 'true' },
    body: JSON.stringify({ detail: 'Please confirm your identity to continue.', code: 'LB-AUTH-013' }),
  });
};

const feedPath = () => `/api/public/v1/calendar/org/${state.feedToken}.ics`;

const replaceIntegration = (next: Integration) => {
  state.integrations = state.integrations.map((i) => (i.id === next.id ? next : i));
};

/** What connect_integration does with this body, for the three this guide connects. */
async function connect(route: Route, integration: Integration, body: unknown) {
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

async function integrationsRoute(route: Route, request: Request) {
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

async function labelPrintersRoute(route: Route, request: Request) {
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

async function organizationSettingsRoute(route: Route, request: Request) {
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

const OWNER_ME = {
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

async function mockIntegrations(page: Page) {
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
async function decoyOrigin(page: Page) {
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
async function drawLogo(page: Page): Promise<string> {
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

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 03-admin-06-integrations', async ({ page }) => {
  test.setTimeout(600_000);
  if (process.env.VIDEO_DEBUG) {
    page.on('request', (r) => {
      if (r.url().includes('/api/v1/')) console.log('REQ', r.method(), r.url().replace(/^.*?\/api\/v1/, ''));
    });
    page.on('console', (m) => {
      if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 300));
    });
  }
  await prepare(page);
  await decoyOrigin(page);
  await mockIntegrations(page);

  // Off camera: draw the logo on the app origin and plant the session.
  await page.goto('/privacy');
  state.logo = await drawLogo(page);
  await page.evaluate(() => localStorage.setItem('has_session', '1'));
  const devOrigin = new URL(page.url()).origin;

  await page.goto('/dashboard');
  const main = page.getByRole('main');
  await main.getByRole('heading', { name: `Hi, ${OWNER.first}`, level: 1 }).waitFor({ timeout: 15_000 });
  await settle(page);

  const nav = page.getByRole('navigation', { name: 'Side navigation' });
  const navButton = (name: string) => nav.getByRole('button', { name, exact: true });
  const group = (label: string) =>
    nav.locator(`button[aria-controls="submenu-${label.replace(/[^a-zA-Z0-9]+/g, '-')}"]`);
  const openGroup = async (label: string) => {
    const button = group(label);
    if ((await button.getAttribute('aria-expanded')) !== 'true') {
      await tap(page, button);
      await expect(button).toHaveAttribute('aria-expanded', 'true');
    }
  };
  const settingsSection = (name: string) =>
    main.getByRole('navigation', { name: 'Settings sections' }).getByRole('button', { name, exact: true });
  const card = (type: string) => main.getByTestId(`integration-card-${type}`);
  const connectDialog = (name: string) => page.getByRole('dialog', { name: `Connect ${name}`, exact: true });
  const stepUpDialog = page.getByRole('dialog', { name: "Confirm it's you", exact: true });
  /** Nothing on screen carries the dev server's address. */
  const noDevOrigin = () => expect(page.locator('body')).not.toContainText(devOrigin);

  await recordShots(page, '03-admin-06-integrations', async (shot) => {
    // ── The Integrations page ──

    await shot('intro', async () => {
      await expect(group('Forms & Comms')).toBeVisible();
      await page.waitForTimeout(1500);
    });

    await shot('module-on', async () => {
      await centre(page, nav.getByText('Administration', { exact: true }));
      await page.waitForTimeout(600);
      await openGroup('Organization Settings');
      await tap(page, navButton('Organization'));
      await page.waitForURL('**/settings**');
      await main.getByRole('heading', { name: 'Organization Settings', level: 1 }).waitFor();
      await settle(page);
      await tap(page, settingsSection('Modules'));
      await expect(main.getByText('7 / 12 enabled')).toBeVisible();
      const enable = main.getByRole('button', { name: 'Enable External Integrations', exact: true });
      await centre(page, enable);
      await page.waitForTimeout(800);
      await tap(page, enable);
      await expect.poll(() => state.modulePatches).toEqual([{ integrations: true }]);
      await expect(main.getByRole('button', { name: 'Disable External Integrations', exact: true })).toBeVisible();
      await expect(main.getByText('8 / 12 enabled')).toBeVisible();
    });

    await shot('catalog', async () => {
      await openGroup('Forms & Comms');
      await tap(page, navButton('Integrations'));
      await page.waitForURL('**/integrations');
      await main.getByRole('heading', { name: 'Integrations', level: 1 }).waitFor();
      const stats = main.getByRole('region', { name: 'Integration statistics' });
      // Coming Soon entries cannot be used, so they are not counted as available.
      await expect(stats).toContainText('Available Integrations15');
      await expect(stats).toContainText('Active0');
      await expect(stats).toContainText('Ready to Set Up15');
      await expect(main.getByText('Coming Soon', { exact: true })).toHaveCount(15);
      await settle(page);
      await centre(page, stats);
    });

    await shot('history', async () => {
      const history = main.getByRole('heading', { name: 'Historical Data Import', level: 2 });
      await centre(page, history);
      await expect(main.getByRole('link', { name: 'Open', exact: true })).toBeVisible();
    });

    await shot('stepup', async () => {
      await centre(page, card('paypal'));
      await page.waitForTimeout(800);
      await tap(page, main.getByRole('button', { name: 'Connect PayPal', exact: true }));
      const dialog = connectDialog('PayPal');
      await dialog.waitFor();
      await expect(dialog.getByLabel('Client ID')).toHaveValue('');
      await expect(dialog.getByLabel('Client Secret')).toHaveValue('');
      await page.waitForTimeout(1200);
      await tap(page, dialog.getByRole('button', { name: 'Connect', exact: true }));
      await stepUpDialog.waitFor();
      expect(state.refused).toEqual(['POST /integrations/int-paypal/connect']);
      const code = stepUpDialog.getByLabel('Authenticator code');
      await tap(page, code);
      await code.pressSequentially(AUTHENTICATOR_CODE, { delay: 140 });
      await page.waitForTimeout(400);
      await tap(page, stepUpDialog.getByRole('button', { name: 'Confirm', exact: true }));
      await expect.poll(() => state.stepUps).toEqual([{ code: AUTHENTICATOR_CODE }]);
      await expect(stepUpDialog).toHaveCount(0);
    });

    await shot('keys-first', async () => {
      // The retried connect, as the form sends it: blank keys are left out.
      await expect
        .poll(() => state.connects)
        .toEqual([
          {
            id: 'int-paypal',
            body: {
              config: { environment: 'sandbox', auto_apply_payments: true, paypal_me_url: '', account_email: '' },
            },
          },
        ]);
      await expect(page.getByText('PayPal needs: Client ID, Client Secret')).toBeVisible();
      await page.waitForTimeout(3500);
      const dialog = connectDialog('PayPal');
      await tap(page, dialog.getByRole('button', { name: 'Cancel', exact: true }));
      await expect(dialog).toHaveCount(0);
      await expect(main.getByRole('button', { name: 'Connect PayPal', exact: true })).toBeVisible();
    });

    // ── Calendar feeds ──

    await shot('ical-open', async () => {
      await centre(page, card('ical'));
      await tap(page, main.getByRole('button', { name: 'Connect iCalendar (ICS)', exact: true }));
      const dialog = connectDialog('iCalendar (ICS)');
      await dialog.waitFor();
      await page.waitForTimeout(800);
      for (const label of ['Business Meeting', 'Training', 'Public Education']) {
        await tap(page, dialog.getByRole('checkbox', { name: label, exact: true }));
      }
      await tap(page, dialog.getByRole('checkbox', { name: /^Include duty shifts/ }));
      await page.waitForTimeout(600);
      await tap(page, dialog.getByRole('button', { name: 'Connect', exact: true }));
      await expect.poll(() => state.connects.length).toBe(2);
      expect(state.connects[1]).toEqual({
        id: 'int-ical',
        body: {
          config: { included_event_types: ['business_meeting', 'training', 'public_education'], include_shifts: true },
        },
      });
      await expect(dialog).toHaveCount(0);
    });

    const feedLink = card('ical').getByRole('textbox', { name: 'Department events feed URL', exact: true });

    await shot('ical-link', async () => {
      await expect(feedLink).toHaveValue(`${SHOWN_ORIGIN}/api/public/v1/calendar/org/feed-token-first-0000.ics`);
      await expect(card('ical')).toContainText('Connected');
      await centre(page, card('ical'));
    });

    await shot('ical-reset', async () => {
      await tap(page, card('ical').getByRole('button', { name: 'Reset link', exact: true }));
      const ask = page.getByRole('dialog', { name: 'Reset the department feed link?', exact: true });
      await ask.waitFor();
      await page.waitForTimeout(1500);
      await tap(page, ask.getByRole('button', { name: 'Reset link', exact: true }));
      await expect.poll(() => state.feedRotations).toBe(1);
      await expect(feedLink).toHaveValue(`${SHOWN_ORIGIN}/api/public/v1/calendar/org/feed-token-second-0000.ics`);
    });

    await shot('calendars', async () => {
      await centre(page, card('google-calendar'));
      await expect(card('google-calendar')).toContainText('Coming Soon');
      await expect(card('outlook')).toContainText('Coming Soon');
      await expect(card('google-calendar').getByRole('button')).toHaveCount(0);
    });

    // ── Webhooks ──

    await shot('webhook-refused', async () => {
      await centre(page, card('generic-webhook'));
      await tap(page, main.getByRole('button', { name: 'Connect Generic Webhooks', exact: true }));
      const dialog = connectDialog('Generic Webhooks');
      await dialog.waitFor();
      const url = dialog.getByLabel('Webhook URL');
      await tap(page, url);
      await url.pressSequentially(STATION_WEBHOOK, { delay: 45 });
      await tap(page, dialog.getByRole('button', { name: 'Connect', exact: true }));
      await expect.poll(() => state.connects.length).toBe(3);
      expect(state.connects[2]).toEqual({
        id: 'int-generic-webhook',
        body: { config: { url: STATION_WEBHOOK, secret: '', event_types: [] } },
      });
      await expect(page.getByText(/^URL resolves to a private\/internal IP address \(192\.0\.2\.10\)/)).toBeVisible();
    });

    await shot('webhook-connect', async () => {
      const dialog = connectDialog('Generic Webhooks');
      const url = dialog.getByLabel('Webhook URL');
      await url.fill('');
      await url.pressSequentially(PUBLIC_WEBHOOK, { delay: 45 });
      const secret = dialog.getByLabel('Secret (optional)');
      await tap(page, secret);
      await secret.pressSequentially(WEBHOOK_SECRET, { delay: 45 });
      await tap(page, dialog.getByRole('checkbox', { name: /^A training record is added/ }));
      await page.waitForTimeout(800);
      await tap(page, dialog.getByRole('button', { name: 'Connect', exact: true }));
      await expect.poll(() => state.connects.length).toBe(4);
      expect(state.connects[3]).toEqual({
        id: 'int-generic-webhook',
        body: { config: { url: PUBLIC_WEBHOOK, secret: WEBHOOK_SECRET, event_types: ['training.recorded'] } },
      });
      await expect(dialog).toHaveCount(0);
    });

    await shot('webhook-test', async () => {
      await centre(page, card('generic-webhook'));
      await expect(card('generic-webhook')).toContainText('Connected');
      await tap(page, card('generic-webhook').getByRole('button', { name: 'Test Generic Webhooks', exact: true }));
      await expect.poll(() => state.connectionTests).toEqual(['int-generic-webhook']);
      await expect(page.getByText('Test webhook delivered successfully')).toBeVisible();
      await page.waitForTimeout(1500);
      await centre(page, card('slack'));
    });

    // ── Email ──

    await shot('email-link', async () => {
      await openGroup('Organization Settings');
      await tap(page, navButton('Organization'));
      await main.getByRole('heading', { name: 'Organization Settings', level: 1 }).waitFor();
      await tap(page, settingsSection('Email'));
      await main.getByRole('heading', { name: 'Email Configuration', level: 3 }).waitFor();
      await expect(main.getByTestId('email-link-domain-url')).toHaveText(SHOWN_ORIGIN);
      await expect(main.getByText('Set by the FRONTEND_URL setting.')).toBeVisible();
      await noDevOrigin();
      await settle(page);
      await centre(page, main.getByRole('heading', { name: 'Email link address', level: 4 }));
    });

    const platforms = main.getByRole('group', { name: 'Email Platform' });

    await shot('email-platform', async () => {
      await expect(platforms.getByRole('button', { name: 'SMTP (any provider)', exact: true })).toHaveAttribute(
        'aria-pressed',
        'true'
      );
      await expect(main.getByLabel('SMTP Host')).toHaveValue('smtp.example.com');
      await centre(page, platforms);
      await page.waitForTimeout(2500);
      await centre(page, main.getByLabel('Fill in settings for a known provider'));
    });

    await shot('email-trap', async () => {
      await centre(page, platforms);
      await tap(page, platforms.getByRole('button', { name: 'Not configured', exact: true }));
      await expect(main.getByRole('alert').filter({ hasText: 'no platform is selected' })).toBeVisible();
      await expect(main.getByRole('button', { name: 'Test Connection', exact: true })).toBeDisabled();
      await centre(page, main.getByRole('alert').filter({ hasText: 'no platform is selected' }));
    });

    await shot('email-test', async () => {
      await centre(page, platforms);
      await tap(page, platforms.getByRole('button', { name: 'SMTP (any provider)', exact: true }));
      await expect(main.getByRole('alert').filter({ hasText: 'no platform is selected' })).toHaveCount(0);
      const test = main.getByRole('button', { name: 'Test Connection', exact: true });
      await centre(page, test);
      await tap(page, test);
      await expect.poll(() => state.emailTests).toEqual([EMAIL_SERVICE]);
      await expect(page.getByText('SMTP connection successful')).toBeVisible();
      await noDevOrigin();
    });

    // ── Label printers ──

    await shot('printers-open', async () => {
      await tap(page, settingsSection('Label Printers'));
      await main.getByRole('heading', { name: 'Label Printers', level: 3 }).waitFor();
      await expect(main.getByText(/^No label printers yet\./)).toBeVisible();
      await expect(main.getByText(/^The server prints only to networks listed in its/)).toBeVisible();
      await settle(page);
    });

    await shot('printer-add', async () => {
      await tap(page, main.getByRole('button', { name: 'Add a printer', exact: true }));
      await main.getByRole('heading', { name: 'Add a printer', level: 4 }).waitFor();
      await expect(main.getByLabel('Printer language')).toHaveValue('zpl');
      for (const [label, value] of [
        ['Name', PRINTER.name],
        [/^Location/, PRINTER.location],
        ['Hostname or IP address', PRINTER.host],
      ] as const) {
        const field = main.getByLabel(label, typeof label === 'string' ? { exact: true } : {});
        await tap(page, field);
        await field.pressSequentially(value, { delay: 45 });
      }
      await expect(main.getByLabel('Port', { exact: true })).toHaveValue('9100');
      await centre(page, main.getByLabel('Port', { exact: true }));
    });

    await shot('printer-probe', async () => {
      await expect(main.getByLabel('Resolution')).toHaveValue('203');
      await tap(page, main.getByRole('button', { name: 'Test connection', exact: true }));
      await expect.poll(() => state.probes).toEqual([{ host: PRINTER.host, port: 9100, language: 'zpl' }]);
      await expect(main.getByLabel('Resolution')).toHaveValue('300');
      await expect(main.getByText('ZPL desktop printer · 300 dpi · V1.0')).toBeVisible();
      await page.waitForTimeout(2500);
      const add = main.getByRole('button', { name: 'Add printer', exact: true });
      await centre(page, add);
      await tap(page, add);
      await expect
        .poll(() => state.printerCreates)
        .toEqual([
          {
            name: PRINTER.name,
            host: PRINTER.host,
            port: 9100,
            language: 'zpl',
            dpi: 300,
            label_format: 'zebra_2x1',
            location: PRINTER.location,
            is_default: true,
          },
        ]);
      await expect(main.getByText(PRINTER.name, { exact: true })).toBeVisible();
    });

    await shot('printer-test', async () => {
      await centre(page, main.getByText(PRINTER.name, { exact: true }));
      await tap(page, main.getByRole('button', { name: 'Send test label', exact: true }));
      await expect.poll(() => state.testLabels).toEqual(['printer-1']);
      await expect(page.getByText(`Test label sent to ${PRINTER.name}`)).toBeVisible();
      await page.waitForTimeout(2500);
      const status = main.getByRole('button', { name: 'Check status', exact: true });
      const box = await status.boundingBox();
      if (box) await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 12 });
    });

    await shot('outro', async () => {
      await page.mouse.move(SCREEN.width - 8, SCREEN.height - 8);
      await centre(page, main.getByRole('heading', { name: 'Organization Settings', level: 1 }));
      await settle(page);
    });
  });

  expect(state.unexpected).toEqual([]);
  expect([...state.unmocked]).toEqual([]);
});
