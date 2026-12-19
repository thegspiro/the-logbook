import { readFile } from 'node:fs/promises';

import { expect, test, type Page, type Route } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import {
  SCALE,
  SCREEN,
  ZONE,
  centre,
  choose,
  dayKey,
  prepare,
  recordShots,
  settle,
  tap,
  zoneDay,
  zoned,
} from '../../lib/recorder';
import { json } from '../../guides/10-pipelines-01-progress/pipeline';

/**
 * Short 8CZ — "Export the Audit Log", on a phone, for an officer holding
 * audit.view and audit.export ("Export audit logs").
 *
 * Organization Settings › Audit Log (/admin/audit-log, AuditLogPage): Export
 * sits beside Refresh only for audit.export. Severity is set to Warning and
 * Category to authentication. Export's first GET
 * /security/audit-log/export/file is answered the way require_stepup answers
 * a session that has not re-verified (403 LB-AUTH-013); the shared client
 * opens "Confirm it's you", the code is typed, POST /auth/step-up is asserted
 * to carry exactly that code, and the client repeats the export. The repeat is
 * asserted to carry exactly severity=warning and event_category=authentication
 * (the route has no search parameter), and the browser to save
 * audit-log-<today>.json with "Audit log exported." on screen.
 *
 * The file is laid out the way download_audit_log_export streams it
 * (backend/app/api/v1/endpoints/security_monitoring.py): the header
 * (exported_at, exported_by, filters, chain_seq_through), then the entries in
 * chain order, each audit_logger.serialize_row plus username and the session
 * fingerprint, then total_entries. It is written with Python json.dumps's
 * separators and the 19-digit timestamp_nanos as raw integers, as the server
 * sends it. The downloaded bytes are asserted to be that body, unchanged. The
 * viewer drawn over the app shows the same document indented, built from the
 * same values (never by parsing the file, which would round timestamp_nanos);
 * it stands in for a phone's file viewer. The hashes and key ids are
 * invented, and do not verify.
 *
 * Reset then reloads the unfiltered log, which now opens with the export's
 * own audit_log_exported entry (security, warning), as _start_export_file
 * records it. The "one at a time" and "no row limit" lines are the export
 * claim (429 for a second export) and the uncapped stream of the same file.
 *
 * Every GET that reaches the fixtures' catch-all (which answers `{}`) is
 * recorded and fails the capture. Names, ids and addresses are invented; IPs
 * are RFC 5737.
 */

const iso = (d: Date) => d.toISOString();
const TODAY = zoneDay(0);
const MORNING = zoned(TODAY, 9, 12);
const CODE = '402915';
const ORG = '0b6f3c2e-5d41-4a7e-9c18-2f7d6a1e0c55';
const ME = { id: 'u-atester', username: 'atester' };
const FILE = `audit-log-${dayKey(TODAY)}.json`;

type Severity = 'info' | 'warning' | 'critical';

interface Entry {
  id: number;
  at: Date;
  nanos: string;
  event_type: string;
  event_category: string;
  severity: Severity;
  user_id: string | null;
  username: string | null;
  ip_address: string;
  user_agent: string;
  event_data: Record<string, unknown>;
}

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148';
const DESKTOP = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36';

let nextId = 4812;
function entry(
  offset: number,
  hour: number,
  minute: number,
  e: Omit<Entry, 'id' | 'at' | 'nanos' | 'ip_address' | 'user_agent'> & { ip?: string; ua?: string }
): Entry {
  const at = zoned(zoneDay(offset), hour, minute);
  const { ip, ua, ...rest } = e;
  nextId -= 7;
  return {
    id: nextId,
    at,
    // Sub-second digits the DATETIME column drops; invented, but 19 digits like the real ones.
    nanos: `${at.getTime()}${String(100000 + (nextId % 900000)).padStart(6, '0')}`,
    ip_address: ip ?? '198.51.100.24',
    user_agent: ua ?? DESKTOP,
    ...rest,
  };
}

const failed = (username: string, id: string, ip: string) => ({
  event_type: 'login_failed',
  event_category: 'authentication',
  severity: 'warning' as const,
  user_id: id,
  username,
  ip,
  ua: IPHONE,
  event_data: { reason: 'invalid_password', stage: 'password' },
});

// Newest first, as the list route returns them.
const LOG: Entry[] = [
  entry(0, 8, 47, {
    event_type: 'login_success',
    event_category: 'authentication',
    severity: 'info',
    user_id: ME.id,
    username: ME.username,
    event_data: { method: 'password', mfa: true },
  }),
  entry(0, 7, 3, failed('jreyes', 'u-jreyes', '203.0.113.58')),
  entry(-1, 21, 40, {
    event_type: 'role_updated',
    event_category: 'user_management',
    severity: 'info',
    user_id: 'u-dwhitfield',
    username: 'dwhitfield',
    event_data: { role: 'Lieutenant', added_permissions: ['scheduling.manage'] },
  }),
  entry(-1, 19, 15, {
    event_type: 'account_locked',
    event_category: 'authentication',
    severity: 'warning',
    user_id: 'u-pnatarajan',
    username: 'pnatarajan',
    ip: '192.0.2.117',
    ua: IPHONE,
    event_data: { stage: 'password', max_attempts: 5, lockout_minutes: 30 },
  }),
  entry(-1, 19, 14, failed('pnatarajan', 'u-pnatarajan', '192.0.2.117')),
  entry(-2, 6, 52, {
    event_type: 'shift_report_reviewed',
    event_category: 'scheduling',
    severity: 'info',
    user_id: 'u-dwhitfield',
    username: 'dwhitfield',
    event_data: { shift_report_id: 'sr-2291' },
  }),
  entry(-3, 22, 8, failed('mlee', 'u-mlee', '203.0.113.9')),
];

const state = {
  exported: false,
  steppedUp: false,
  refused: 0,
  stepUps: [] as Record<string, unknown>[],
  exports: [] as Record<string, string>[],
  lists: [] as Record<string, string>[],
  body: '',
  unmocked: new Set<string>(),
};

const EXPORT_ENTRY: Entry = {
  id: 4813,
  at: MORNING,
  nanos: `${MORNING.getTime()}004127`,
  event_type: 'audit_log_exported',
  event_category: 'security',
  severity: 'warning',
  user_id: ME.id,
  username: ME.username,
  ip_address: '198.51.100.24',
  user_agent: DESKTOP,
  event_data: {
    exported_by: ME.username,
    format: 'file',
    filters: { event_type: null, event_category: 'authentication', severity: 'warning' },
  },
};

const shown = () => (state.exported ? [EXPORT_ENTRY, ...LOG] : LOG);

const listRow = (e: Entry) => ({
  id: e.id,
  timestamp: iso(e.at),
  event_type: e.event_type,
  event_category: e.event_category,
  severity: e.severity,
  user_id: e.user_id,
  username: e.username,
  ip_address: e.ip_address,
  event_data: e.event_data,
});

/** An invented 64-hex digest, fixed per input. */
function hex(seed: string, length = 64): string {
  let h = 2166136261;
  let out = '';
  for (let round = 0; out.length < length; round += 1) {
    for (const ch of `${seed}:${round}`) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0;
    out += h.toString(16).padStart(8, '0');
  }
  return out.slice(0, length);
}

/** Marks a value written as raw digits, as Python writes an int. */
class Raw {
  constructor(readonly digits: string) {}
}

/** Python's json.dumps: ", " and ": " separators, or an indented layout. */
function dumps(value: unknown, indent?: number, depth = 0): string {
  if (value instanceof Raw) return value.digits;
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  const pad = indent === undefined ? '' : '\n' + ' '.repeat(indent * (depth + 1));
  const end = indent === undefined ? '' : '\n' + ' '.repeat(indent * depth);
  const sep = indent === undefined ? ', ' : ',';
  if (Array.isArray(value)) {
    if (value.length === 0) return '[]';
    return `[${value.map((v) => pad + dumps(v, indent, depth + 1)).join(sep)}${end}]`;
  }
  const keys = Object.entries(value as Record<string, unknown>);
  if (keys.length === 0) return '{}';
  return `{${keys.map(([k, v]) => `${pad}${JSON.stringify(k)}: ${dumps(v, indent, depth + 1)}`).join(sep)}${end}}`;
}

const KEY_ID = hex('signing-key', 16);

/** The rows the file holds, in chain order (oldest first), with their chain fields. */
function fileEntries(q: Record<string, string>) {
  const chain = [...LOG].reverse();
  const seqOf = new Map(chain.map((e, i) => [e.id, 9041 + i * 3]));
  return chain
    .filter(
      (e) => (!q.severity || e.severity === q.severity) && (!q.event_category || e.event_category === q.event_category)
    )
    .map((e) => {
      const seq = seqOf.get(e.id) ?? 0;
      return {
        id: e.id,
        timestamp: e.at.toISOString().replace(/\.\d{3}Z$/, '.000000+00:00'),
        timestamp_nanos: new Raw(e.nanos),
        event_type: e.event_type,
        event_category: e.event_category,
        severity: e.severity,
        user_id: e.user_id,
        organization_id: ORG,
        ip_address: e.ip_address,
        user_agent: e.user_agent,
        event_data: e.event_data,
        chain_seq: seq,
        previous_hash: hex(`row-${seq - 1}`),
        current_hash: hex(`row-${seq}`),
        hash_version: 4,
        signing_key_id: KEY_ID,
        username: e.username,
        session_id: `sha256:${hex(`session-${e.username ?? ''}`, 16)}`,
      };
    });
}

const SEALED_THROUGH = 9041 + (LOG.length - 1) * 3;

function header(q: Record<string, string>) {
  return {
    exported_at: MORNING.toISOString()
      .replace('Z', '+00:00')
      .replace(/\.(\d{3})/, '.$1418'),
    exported_by: ME.username,
    filters: { event_type: null, event_category: q.event_category ?? null, severity: q.severity ?? null },
    chain_seq_through: SEALED_THROUGH,
  };
}

/** The bytes _export_file_chunks streams: header, then entries joined by ",", then the count. */
function fileBody(q: Record<string, string>): string {
  const rows = fileEntries(q);
  const head = dumps(header(q));
  return `${head.slice(0, -1)}, "entries": [${rows.map((r) => dumps(r)).join(',')}], "total_entries": ${rows.length}}`;
}

/** The same document, indented for the viewer. */
function fileShown(q: Record<string, string>): string {
  const rows = fileEntries(q);
  return dumps({ ...header(q), entries: rows, total_entries: rows.length }, 2);
}

const params = (url: URL) => Object.fromEntries(url.searchParams.entries());

async function auditRoute(route: Route) {
  const url = new URL(route.request().url());
  if (url.pathname === '/api/v1/audit-logs/stats') {
    const rows = shown();
    const tally = (key: (e: Entry) => string) =>
      rows.reduce<Record<string, number>>((acc, e) => ({ ...acc, [key(e)]: (acc[key(e)] ?? 0) + 1 }), {});
    return json(route, {
      total: rows.length,
      by_severity: tally((e) => e.severity),
      by_category: tally((e) => e.event_category),
    });
  }
  const q = params(url);
  state.lists.push(q);
  const rows = shown().filter(
    (e) => (!q.severity || e.severity === q.severity) && (!q.event_category || e.event_category === q.event_category)
  );
  const skip = Number(q.skip ?? 0);
  const limit = Number(q.limit ?? 25);
  return json(route, { logs: rows.slice(skip, skip + limit).map(listRow), total: rows.length, skip, limit });
}

async function mock(page: Page) {
  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  // What the app shell reads for its navigation and badges.
  await page.route('**/api/v1/organization/modules', (route) =>
    json(route, { configured: true, enabled_modules: ['events', 'training'], module_settings: {} })
  );
  await page.route('**/api/v1/users/me/crew', (route) => json(route, { members: [] }));
  await page.route('**/api/v1/integrations/connected', (route) => json(route, []));
  await page.route('**/api/v1/finance/my-budgets/summary', (route) => json(route, { ownsAny: false }));
  await page.route('**/api/v1/training/waivers/requests/attention', (route) =>
    json(route, { decides: false, pending: 0 })
  );
  await page.route('**/api/v1/meetings/waiver-requests/attention', (route) =>
    json(route, { decides: false, pending: 0 })
  );
  await page.route('**/api/v1/auth/me', (route) =>
    json(route, {
      ...TEST_USER,
      id: ME.id,
      username: ME.username,
      timezone: ZONE,
      permissions: ['audit.view', 'audit.export'],
      // An authenticator app and no passkey: the step-up asks for a code.
      mfa_enabled: true,
      passkey_count: 0,
    })
  );
  await page.route(
    (url) => url.pathname === '/api/v1/audit-logs' || url.pathname === '/api/v1/audit-logs/stats',
    auditRoute
  );
  await page.route('**/api/v1/security/audit-log/export/file**', (route) => {
    const q = params(new URL(route.request().url()));
    if (!state.steppedUp) {
      state.refused += 1;
      return route.fulfill({
        status: 403,
        contentType: 'application/json',
        headers: { 'X-Stepup-Required': 'true' },
        body: JSON.stringify({ detail: 'Please confirm your identity to continue.', code: 'LB-AUTH-013' }),
      });
    }
    state.exports.push(q);
    state.exported = true;
    state.body = fileBody(q);
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      headers: { 'Content-Disposition': 'attachment; filename="audit-log.json"' },
      body: state.body,
    });
  });
  await page.route('**/api/v1/auth/step-up', (route) => {
    const body = route.request().postDataJSON() as Record<string, unknown>;
    state.stepUps.push(body);
    if (body.code !== CODE) return json(route, { detail: 'Verification failed', code: 'LB-AUTH-004' }, 400);
    state.steppedUp = true;
    return json(route, { verified: true, valid_for_minutes: 10 });
  });
}

/** Show the file over the app, the way a phone's file viewer would. */
async function openViewer(page: Page, file: string, text: string) {
  await page.evaluate(
    ({ file, text }) => {
      document.documentElement.style.overflow = 'hidden';
      document.documentElement.style.scrollbarGutter = 'auto';
      const shell = document.createElement('div');
      shell.id = 'video-file-viewer';
      shell.style.cssText =
        'position:fixed;inset:0;z-index:2147483000;background:#1e1f22;display:flex;flex-direction:column;' +
        'opacity:0;transition:opacity .3s ease-out;font-family:Inter,"DejaVu Sans",system-ui,sans-serif';
      const top = document.createElement('div');
      top.style.cssText =
        'height:48px;flex:0 0 48px;background:#2b2d31;color:#e8eaed;display:flex;align-items:center;' +
        'padding:0 14px;box-shadow:0 1px 4px rgba(0,0,0,.5);font-size:14px';
      top.textContent = file;
      const scroller = document.createElement('div');
      scroller.id = 'video-file-scroll';
      scroller.style.cssText = 'flex:1;overflow-y:auto;overflow-x:hidden;scrollbar-width:none;padding:10px 12px 50vh';
      const pre = document.createElement('pre');
      pre.textContent = text;
      pre.style.cssText =
        'margin:0;color:#d4d4d4;font:12px/1.5 "DejaVu Sans Mono",ui-monospace,monospace;' +
        'white-space:pre-wrap;word-break:break-all';
      scroller.appendChild(pre);
      shell.append(top, scroller);
      document.body.appendChild(shell);
      requestAnimationFrame(() => {
        shell.style.opacity = '1';
      });
    },
    { file, text }
  );
  await page.waitForTimeout(500);
}

/** Smooth-scroll the viewer so the line containing `needle` sits near the top. */
async function scrollViewer(page: Page, needle: string) {
  await page.evaluate((needle) => {
    const scroller = document.getElementById('video-file-scroll');
    const pre = scroller?.querySelector('pre');
    if (!scroller || !pre?.firstChild) throw new Error('no viewer');
    const at = (pre.textContent ?? '').indexOf(needle);
    if (at < 0) throw new Error(`not in the file: ${needle}`);
    const range = document.createRange();
    range.setStart(pre.firstChild, at);
    range.setEnd(pre.firstChild, at + needle.length);
    const top = range.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop;
    scroller.scrollTo({ top: top - 24, behavior: 'smooth' });
  }, needle);
  await page.waitForTimeout(1400);
}

async function closeViewer(page: Page) {
  await page.evaluate(() => {
    const shell = document.getElementById('video-file-viewer');
    if (!shell) return;
    shell.style.opacity = '0';
    setTimeout(() => {
      shell.remove();
      document.documentElement.style.overflow = '';
      document.documentElement.style.scrollbarGutter = '';
    }, 320);
  });
  await page.waitForTimeout(500);
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8cz-export-audit-log', async ({ page }) => {
  test.setTimeout(300_000);
  page.setDefaultTimeout(15_000);
  if (process.env.VIDEO_DEBUG) {
    page.on('request', (r) => {
      if (r.url().includes('/api/v1/')) console.log('REQ', r.method(), r.url().replace(/^.*\/api\/v1/, ''));
    });
    page.on('console', (m) => {
      if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 300));
    });
  }

  // The fixtures' catch-all answers anything nobody mocked with `{}`.
  page.on('response', async (res) => {
    const req = res.request();
    if (req.method() !== 'GET' || !res.url().includes('/api/v1/')) return;
    const body = await res.text().catch(() => '');
    if (body.trim() === '{}') state.unmocked.add(`GET ${new URL(res.url()).pathname}`);
  });

  await prepare(page);
  await page.clock.setFixedTime(MORNING);
  await signIn(page, { permissions: ['audit.view', 'audit.export'] });
  await mock(page);
  await page.goto('/admin/audit-log');

  const main = page.getByRole('main');
  const exportButton = main.getByRole('button', { name: 'Export', exact: true });
  const refresh = main.getByRole('button', { name: 'Refresh audit log' });
  const events = main.getByLabel('Audit events');
  await events.getByText('login_success').waitFor();
  await settle(page);

  const stepUp = page.getByRole('dialog', { name: "Confirm it's you" });

  await recordShots(page, '8cz-export-audit-log', async (shot) => {
    await shot('hook', async () => {
      await expect(exportButton).toBeVisible();
      await expect(refresh).toBeVisible();
      await page.waitForTimeout(2200);
    });

    await shot('filter', async () => {
      const severity = main.getByLabel('Filter by severity');
      const category = main.getByLabel('Filter by category');
      await centre(page, severity);
      await page.waitForTimeout(500);
      await choose(page, severity, 'warning');
      await page.waitForTimeout(500);
      await choose(page, category, 'authentication');
      await expect
        .poll(() => state.lists.at(-1))
        .toEqual({
          severity: 'warning',
          event_category: 'authentication',
          skip: '0',
          limit: '25',
        });
      await expect(events.getByRole('article')).toHaveCount(4);
      await page.waitForTimeout(700);
      await centre(page, main.getByRole('searchbox', { name: 'Search audit log' }));
      await page.waitForTimeout(600);
    });

    let download: Promise<import('@playwright/test').Download> | null = null;
    await shot('stepup', async () => {
      await centre(page, exportButton);
      await page.waitForTimeout(500);
      download = page.waitForEvent('download', { timeout: 30_000 });
      await tap(page, exportButton);
      await stepUp.waitFor();
      expect(state.refused).toBe(1);
      expect(state.exports).toEqual([]);
      const code = stepUp.getByLabel('Authenticator code');
      await tap(page, code);
      await code.pressSequentially(CODE, { delay: 140 });
      await page.waitForTimeout(400);
      await tap(page, stepUp.getByRole('button', { name: 'Confirm', exact: true }));
      await expect.poll(() => state.stepUps).toEqual([{ code: CODE }]);
    });

    let saved = '';
    await shot('saved', async () => {
      await expect(stepUp).toHaveCount(0);
      if (!download) throw new Error('no download awaited');
      const file = await download;
      expect(file.suggestedFilename()).toBe(FILE);
      // The repeated request: severity and category, and nothing for the search box.
      expect(state.exports).toEqual([{ severity: 'warning', event_category: 'authentication' }]);
      saved = await readFile(await file.path(), 'utf8');
      expect(saved).toBe(state.body);
      expect(saved).toContain('"timestamp_nanos": 1');
      await expect(page.getByText('Audit log exported.', { exact: true })).toBeVisible();
      await page.waitForTimeout(1500);
    });

    await shot('file', async () => {
      const q = { severity: 'warning', event_category: 'authentication' };
      await openViewer(page, FILE, fileShown(q));
      await page.waitForTimeout(1600);
      await scrollViewer(page, '"previous_hash"');
      await page.waitForTimeout(2200);
    });

    await shot('limits', async () => {
      await scrollViewer(page, '"total_entries"');
      await page.waitForTimeout(1200);
      await closeViewer(page);
      const reset = main.getByRole('button', { name: 'Reset', exact: true });
      await centre(page, reset);
      await tap(page, reset);
      const exported = events.getByRole('article').first();
      await expect(exported).toContainText('audit_log_exported');
      await expect(exported).toContainText('warning');
      await expect(exported).toContainText(`${ME.username} · security`);
      await centre(page, exported);
      await page.waitForTimeout(1200);
    });
  });

  expect(state.exports).toHaveLength(1);
  expect([...state.unmocked]).toEqual([]);
});
