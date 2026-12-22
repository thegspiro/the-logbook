import { expect, test, type Page, type Route } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, ZONE, centre, prepare, recordShots, settle, tap, zoneDay, zoned } from '../../lib/recorder';

/**
 * Short 8HQ — "Proposing New Privacy Wording Doesn't Publish It", on a phone.
 *
 * Governance › Legal Documents, as a lieutenant holding legal.propose only:
 * Propose a revision opens the editor seeded with the department's published
 * Privacy Policy, "five years" becomes "seven years", Save draft is refused
 * until the change note is filled (the editor's own check, so nothing is
 * sent), and the second Save draft posts the proposal. The public /privacy
 * page, opened from the screen's own link, still shows five years. Off
 * camera the Fire Chief (legal.propose and legal.publish) signs in; she taps
 * Publish and Publish it, the published history shows the new version live
 * and the old one replaced, and /privacy shows seven years.
 *
 * The stand-in server applies the backend's rules
 * (app/api/v1/endpoints/legal_documents.py, app/services/legal_service.py,
 * app/schemas/legal.py): proposing needs legal.propose, legal.publish or
 * settings.manage, the body and change note are stripped and must not be
 * blank, ten open drafts per member per document is the cap; publishing needs
 * legal.publish or settings.manage, only a draft can be published, the live
 * revision is archived, and the text is written to settings["legal"], which
 * is all GET /api/public/v1/legal reads. Nothing stops a publisher from
 * publishing a proposal of their own; here the two are different people.
 *
 * The screen's "Open /privacy" link opens a new tab; the capture follows it
 * in the same tab instead, so the recording can show the page.
 *
 * Asserted: exactly two writes — POST /legal-documents/revisions with the
 * exact body, and POST /legal-documents/revisions/<id>/publish with none —
 * the dialog and toasts word for word, and no GET left unmocked. Every name
 * and the department are invented.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const ORG_NAME = 'Oakville Fire Department';
const NEW_ID = 'rev-privacy-seven-years';

const LIEUTENANT = {
  ...TEST_USER,
  id: 'u-okafor',
  username: 'mokafor',
  email: 'mokafor@example.org',
  first_name: 'Morgan',
  last_name: 'Okafor',
  permissions: ['legal.propose'],
};
const CHIEF = {
  ...TEST_USER,
  id: 'u-whitfield',
  username: 'dwhitfield',
  email: 'dwhitfield@example.org',
  first_name: 'Dana',
  last_name: 'Whitfield',
  permissions: ['legal.propose', 'legal.publish'],
};
const NAMES: Record<string, string> = {
  [LIEUTENANT.id]: 'Morgan Okafor',
  [CHIEF.id]: 'Dana Whitfield',
  'u-lindqvist': 'Pat Lindqvist',
};

const OLD_PARAGRAPH = 'Training records are kept for five years after a member leaves the department.';
const NEW_PARAGRAPH = 'Training records are kept for seven years after a member leaves the department.';
const OLD_BODY = [
  '## Who runs this system',
  `${ORG_NAME} runs this system for its members. The department decides who can use it and what each member can see.`,
  '## How long we keep records',
  OLD_PARAGRAPH,
  '## Questions',
  'Ask the department secretary at secretary@example.org.',
].join('\n\n');
const NEW_BODY = OLD_BODY.replace(OLD_PARAGRAPH, NEW_PARAGRAPH);
const NOTE = 'Matches the seven-year retention in Article IV of the bylaws, adopted at the November business meeting.';

const PROPOSE = ['legal.propose', 'legal.publish', 'settings.manage'];
const PUBLISH = ['legal.publish', 'settings.manage'];
const MAX_OPEN_DRAFTS_PER_MEMBER = 10;

interface Revision {
  id: string;
  document_type: 'privacy_policy' | 'terms_of_service';
  status: 'draft' | 'published' | 'archived';
  body: string;
  change_note: string;
  effective_date: string | null;
  created_by: string | null;
  published_by: string | null;
  published_at: string | null;
  reverts_to_default: boolean;
  edited_by: string | null;
  edited_at: string | null;
  created_at: string;
  updated_at: string;
}

const state = {
  who: LIEUTENANT as typeof LIEUTENANT,
  now: '',
  legal: {} as Record<string, string | null>,
  revisions: [] as Revision[],
  created: [] as unknown[],
  published: [] as (string | null)[],
  writes: [] as string[],
  unmocked: new Set<string>(),
};

const SETTINGS_KEY = { privacy_policy: 'privacy_policy', terms_of_service: 'terms_of_service' } as const;
const DATE_KEY = {
  privacy_policy: 'privacy_policy_effective_date',
  terms_of_service: 'terms_of_service_effective_date',
} as const;
const PUBLIC_PATH = { privacy_policy: '/privacy', terms_of_service: '/terms' } as const;

const holds = (perms: string[]) => perms.some((p) => state.who.permissions.includes(p));

/** effective_date_for: the per-type key when present, else the legacy shared one. */
function effectiveDate(type: Revision['document_type']): string | null {
  if (DATE_KEY[type] in state.legal) return state.legal[DATE_KEY[type]] || null;
  return state.legal.last_updated ?? null;
}

/** _clean_text in app/api/public/legal.py. */
const clean = (v: unknown, max: number) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);

/** _to_response: LegalRevisionResponse, camelCase. */
function response(r: Revision) {
  return {
    id: r.id,
    documentType: r.document_type,
    status: r.status,
    body: r.body,
    changeNote: r.change_note,
    effectiveDate: r.effective_date,
    createdBy: r.created_by,
    createdByName: NAMES[r.created_by ?? ''] ?? null,
    publishedBy: r.published_by,
    publishedByName: NAMES[r.published_by ?? ''] ?? null,
    publishedAt: r.published_at,
    revertsToDefault: r.reverts_to_default,
    editedBy: r.edited_by,
    editedByName: NAMES[r.edited_by ?? ''] ?? null,
    editedAt: r.edited_at,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

/** GET /legal-documents, as get_legal_documents builds it (first page of ten). */
function overview() {
  const documents = (['privacy_policy', 'terms_of_service'] as const).map((type) => {
    const mine = state.revisions.filter((r) => r.document_type === type);
    const drafts = mine
      .filter((r) => r.status === 'draft')
      .sort((a, b) => b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id));
    const history = mine
      .filter((r) => r.status !== 'draft')
      .sort(
        (a, b) =>
          (b.published_at ?? b.created_at).localeCompare(a.published_at ?? a.created_at) || b.id.localeCompare(a.id)
      );
    const published = mine
      .filter((r) => r.status === 'published')
      .sort((a, b) => (b.published_at ?? '').localeCompare(a.published_at ?? ''))[0];
    const live = state.legal[SETTINGS_KEY[type]];
    const liveBody = typeof live === 'string' && live.trim() ? live : null;
    return {
      documentType: type,
      publicPath: PUBLIC_PATH[type],
      usingPlatformDefault: liveBody === null,
      publishedBody: liveBody,
      publishedEffectiveDate: liveBody ? effectiveDate(type) : null,
      publishedAt: published?.published_at ?? null,
      publishedByName: published ? (NAMES[published.published_by ?? ''] ?? null) : null,
      drafts: drafts.slice(0, 10).map(response),
      draftsTotal: drafts.length,
      history: history.slice(0, 10).map(response),
      historyTotal: history.length,
    };
  });
  return { organizationName: ORG_NAME, canPublish: holds(PUBLISH), documents };
}

const refuse = (route: Route) => json(route, { detail: 'You do not have permission to perform this action' }, 403);
const invalid = (route: Route, field: string, msg: string) =>
  json(route, { detail: [{ type: 'value_error', loc: ['body', field], msg: `Value error, ${msg}` }] }, 422);

/** POST /legal-documents/revisions: LegalRevisionCreate, then create_draft. */
function createRevision(route: Route) {
  if (!holds(PROPOSE)) return refuse(route);
  const payload = route.request().postDataJSON() as Record<string, unknown>;
  state.created.push(payload);
  const type = payload.documentType;
  if (type !== 'privacy_policy' && type !== 'terms_of_service') {
    return invalid(route, 'documentType', "Input should be 'privacy_policy' or 'terms_of_service'");
  }
  const body = typeof payload.body === 'string' ? payload.body.trim() : '';
  const note = typeof payload.changeNote === 'string' ? payload.changeNote.trim() : '';
  if (!body) return invalid(route, 'body', 'Document text cannot be blank');
  if (body.length > 100_000) return invalid(route, 'body', 'String should have at most 100000 characters');
  if (!note) return invalid(route, 'changeNote', 'Change note cannot be blank');
  if (note.length > 2000) return invalid(route, 'changeNote', 'String should have at most 2000 characters');
  const date = typeof payload.effectiveDate === 'string' ? payload.effectiveDate.trim() || null : null;
  if (date && date.length > 64) return invalid(route, 'effectiveDate', 'String should have at most 64 characters');
  const open = state.revisions.filter(
    (r) => r.document_type === type && r.created_by === state.who.id && r.status === 'draft'
  ).length;
  if (open >= MAX_OPEN_DRAFTS_PER_MEMBER) {
    const label = type === 'privacy_policy' ? 'the privacy policy' : 'the terms of service';
    return json(
      route,
      {
        detail: `You already have ${MAX_OPEN_DRAFTS_PER_MEMBER} open proposals for ${label}. Publish or withdraw one first.`,
      },
      400
    );
  }
  const revision: Revision = {
    id: NEW_ID,
    document_type: type,
    status: 'draft',
    body,
    change_note: note,
    effective_date: date,
    created_by: state.who.id,
    published_by: null,
    published_at: null,
    reverts_to_default: false,
    edited_by: null,
    edited_at: null,
    created_at: state.now,
    updated_at: state.now,
  };
  state.revisions.push(revision);
  return json(route, response(revision), 201);
}

/** POST /legal-documents/revisions/{id}/publish: publish() and _write_settings. */
function publishRevision(route: Route, id: string) {
  if (!holds(PUBLISH)) return refuse(route);
  state.published.push(route.request().postData());
  const revision = state.revisions.find((r) => r.id === id);
  if (!revision) return json(route, { detail: 'Revision not found' }, 404);
  if (revision.status === 'published') return json(route, { detail: 'This revision is already published' }, 400);
  if (revision.status !== 'draft') return json(route, { detail: 'Only drafts can be published' }, 400);
  for (const r of state.revisions) {
    if (r.document_type === revision.document_type && r.status === 'published') r.status = 'archived';
  }
  revision.status = 'published';
  revision.published_by = state.who.id;
  revision.published_at = state.now;
  revision.updated_at = state.now;
  state.legal = {
    ...state.legal,
    [SETTINGS_KEY[revision.document_type]]: revision.body,
    [DATE_KEY[revision.document_type]]: revision.effective_date,
  };
  return json(route, response(revision));
}

async function mock(page: Page) {
  // Registered first, so consulted last: a legal-documents request no route
  // below answered would otherwise get the signIn fixtures.
  await page.route(
    (url) => url.pathname.startsWith('/api/v1/legal-documents'),
    (route) => {
      const req = route.request();
      if (req.method() === 'GET') state.unmocked.add(new URL(req.url()).pathname);
      return route.fallback();
    }
  );
  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  await page.route('**/api/v1/auth/me', (route) => json(route, state.who));
  // The layout's own reads, answered as the server answers a member with none of each.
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
  await page.route(
    (url) => url.pathname.startsWith('/api/v1/legal-documents'),
    (route) => {
      const req = route.request();
      const path = new URL(req.url()).pathname.replace(/^\/api\/v1\/legal-documents/, '');
      if (req.method() === 'GET' && path === '') return holds(PROPOSE) ? json(route, overview()) : refuse(route);
      if (req.method() === 'POST' && path === '/revisions') return createRevision(route);
      const publish = /^\/revisions\/([^/]+)\/publish$/.exec(path);
      if (req.method() === 'POST' && publish) return publishRevision(route, publish[1] ?? '');
      return route.fallback();
    }
  );
  // The public page's one call, outside /api/v1 and so outside the fixtures.
  await page.route(
    (url) => url.pathname.startsWith('/api/public/'),
    (route) => {
      const req = route.request();
      if (req.method() !== 'GET' || new URL(req.url()).pathname !== '/api/public/v1/legal') {
        state.unmocked.add(`${req.method()} ${new URL(req.url()).pathname}`);
        return json(route, { detail: 'Not Found' }, 404);
      }
      const privacy = clean(state.legal.privacy_policy, 100_000);
      const terms = clean(state.legal.terms_of_service, 100_000);
      const privacyDate = clean(effectiveDate('privacy_policy'), 64);
      const termsDate = clean(effectiveDate('terms_of_service'), 64);
      return json(route, {
        organizationName: ORG_NAME,
        privacyPolicy: privacy,
        termsOfService: terms,
        privacyPolicyLastUpdated: privacyDate,
        termsOfServiceLastUpdated: termsDate,
        lastUpdated: privacyDate || termsDate,
      });
    }
  );
}

/**
 * "Open /privacy" opens a new tab, which the recording would never see. The
 * click is followed in this tab instead, as an in-app navigation.
 */
async function sameTabLegalLinks(page: Page) {
  await page.addInitScript(() => {
    document.addEventListener(
      'click',
      (e) => {
        const link = (e.target as Element | null)?.closest?.('a[target="_blank"]');
        const href = link?.getAttribute('href');
        if (href !== '/privacy' && href !== '/terms') return;
        e.preventDefault();
        e.stopPropagation();
        window.history.pushState({}, '', href);
        window.dispatchEvent(new PopStateEvent('popstate'));
      },
      true
    );
  });
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8hq-propose-not-publish', async ({ page }) => {
  test.setTimeout(300_000);
  page.setDefaultTimeout(15_000);
  if (process.env.VIDEO_DEBUG) {
    page.on('request', (r) => {
      if (r.url().includes('/api/')) console.log('REQ', r.method(), r.url().replace(/^.*\/api\//, ''));
    });
    page.on('console', (m) => {
      if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 300));
    });
  }
  page.on('request', (r) => {
    if (r.url().includes('/api/') && r.method() !== 'GET') {
      state.writes.push(`${r.method()} ${new URL(r.url()).pathname}`);
    }
  });
  // The signIn fixtures answer anything they do not know with `{}`.
  page.on('response', async (res) => {
    const req = res.request();
    if (req.method() !== 'GET' || !res.url().includes('/api/v1/')) return;
    const text = await res.text().catch(() => '');
    if (text.trim() === '{}') state.unmocked.add(`GET ${new URL(res.url()).pathname}`);
  });

  const today = zoneDay(0);
  const morning = zoned(today, 10, 0);
  state.now = morning.toISOString();
  const adopted = zoned(zoneDay(-412), 19, 30).toISOString();
  state.legal = { privacy_policy: OLD_BODY };
  state.revisions = [
    {
      id: 'rev-privacy-adopted',
      document_type: 'privacy_policy',
      status: 'published',
      body: OLD_BODY,
      change_note: "Replaces the built-in notice with the department's own, as adopted by the board.",
      effective_date: null,
      created_by: 'u-lindqvist',
      published_by: 'u-lindqvist',
      published_at: adopted,
      reverts_to_default: false,
      edited_by: null,
      edited_at: null,
      created_at: adopted,
      updated_at: adopted,
    },
  ];

  await prepare(page);
  await sameTabLegalLinks(page);
  await page.clock.setFixedTime(morning);
  await signIn(page, { permissions: LIEUTENANT.permissions });
  await mock(page);
  await page.goto('/governance/legal');

  const main = page.getByRole('main');
  const propose = main.getByRole('button', { name: 'Propose a revision' });
  await propose.waitFor();
  await expect(main.getByRole('tab', { name: 'Privacy Policy' })).toHaveAttribute('aria-selected', 'true');
  await settle(page);

  const dialog = page.getByRole('dialog', { name: 'Propose a Privacy Policy revision' });
  const text = dialog.getByRole('textbox', { name: /^Document text/ });
  const note = dialog.getByRole('textbox', { name: /^What does this change, and why\?/ });
  const saveDraft = dialog.getByRole('button', { name: 'Save draft' });
  const card = main.getByRole('listitem').filter({ hasText: 'Morgan Okafor proposed this' });
  const openPrivacy = main.getByRole('link', { name: 'Open /privacy' });
  // The public page's own landmark: during the route change the governance
  // page's collapsed copies of the same text are still in the document.
  const publicPage = page
    .getByRole('main')
    .filter({ has: page.getByRole('heading', { name: 'Privacy Policy', level: 1 }) });
  const publicParagraph = (words: string) => publicPage.getByText(words, { exact: true });

  await recordShots(page, '8hq-propose-not-publish', async (shot) => {
    await shot('hook', async () => {
      await expect(main.getByText(`${ORG_NAME} publishes its own wording, published by Pat Lindqvist`)).toBeVisible();
      await expect(main.getByRole('heading', { name: 'Proposed revisions (0)' })).toBeVisible();
      await page.waitForTimeout(1200);
      await centre(page, propose);
      await page.waitForTimeout(800);
      await tap(page, propose);
      await dialog.waitFor();
      await settle(page);
    });

    await shot('edit', async () => {
      await expect(text).toHaveValue(OLD_BODY);
      await centre(page, text);
      // Select "five" in the box and type over it, as a member would.
      const start = OLD_BODY.indexOf('five years');
      await text.evaluate(
        (el, [from, to]) => {
          const area = el as HTMLTextAreaElement;
          area.focus();
          area.setSelectionRange(from ?? 0, to ?? 0);
        },
        [start, start + 'five'.length]
      );
      await page.waitForTimeout(700);
      await page.keyboard.type('seven', { delay: 120 });
      await expect(text).toHaveValue(NEW_BODY);
      await page.waitForTimeout(800);
    });

    await shot('reason', async () => {
      await centre(page, saveDraft);
      await tap(page, saveDraft);
      const refused = dialog.getByText('Say what this revision changes and why.', { exact: true });
      await refused.waitFor();
      await centre(page, note);
      await page.waitForTimeout(700);
      // The editor's own check: nothing was sent.
      expect(state.writes).toEqual([]);
      await tap(page, note);
      await note.fill(NOTE);
      await expect(refused).toHaveCount(0);
    });

    await shot('save', async () => {
      await tap(page, saveDraft);
      await expect.poll(() => state.created.length).toBe(1);
      expect(state.created[0]).toEqual({ documentType: 'privacy_policy', body: NEW_BODY, changeNote: NOTE });
      await expect(dialog).toHaveCount(0);
      await page.getByText('Draft saved. It is not public until it is published.', { exact: true }).waitFor();
      await expect(main.getByRole('heading', { name: 'Proposed revisions (1)' })).toBeVisible();
      await expect(card.getByText(NOTE, { exact: true })).toBeVisible();
      // legal.propose alone: the proposer may edit or discard their own, never publish.
      await expect(card.getByRole('button', { name: 'Edit' })).toBeVisible();
      await expect(card.getByRole('button', { name: 'Publish' })).toHaveCount(0);
      await centre(page, card);
      await page.waitForTimeout(1200);
    });

    await shot(
      'public',
      async () => {
        await centre(page, openPrivacy);
        await page.waitForTimeout(500);
        await tap(page, openPrivacy);
        await page.waitForURL('**/privacy');
        await page.getByRole('heading', { name: 'Privacy Policy', level: 1 }).waitFor();
        const old = publicParagraph(OLD_PARAGRAPH);
        await old.waitFor();
        await expect(old).toBeInViewport();
        await page.waitForTimeout(600);
      },
      // Off camera (recordShots pauses the recording for this): the chief signs in.
      async () => {
        state.who = CHIEF;
        await page.goto('/governance/legal');
        await card.waitFor();
        await page.evaluate(() => document.fonts.ready);
        await card.evaluate((el) => el.scrollIntoView({ block: 'center' }));
        await page.waitForTimeout(300);
      }
    );

    await shot('publish', async () => {
      const publish = card.getByRole('button', { name: 'Publish' });
      await centre(page, publish);
      await tap(page, publish);
      const confirm = page.getByRole('dialog', { name: 'Publish the Privacy Policy?' });
      await confirm.waitFor();
      await expect(
        confirm.getByText(
          'Everyone who visits /privacy sees this text immediately. The version published now is archived, not deleted.',
          { exact: true }
        )
      ).toBeVisible();
      await expect(confirm.getByRole('button', { name: 'Not yet' })).toBeVisible();
      await page.waitForTimeout(1500);
      await tap(page, confirm.getByRole('button', { name: 'Publish it' }));
      await expect.poll(() => state.published.length).toBe(1);
      expect(state.published[0]).toBeNull();
      await page.getByText('Privacy Policy published', { exact: true }).waitFor();
      await expect(main.getByRole('heading', { name: 'Proposed revisions (0)' })).toBeVisible();
    });

    await shot('history', async () => {
      const history = main.getByRole('heading', { name: 'Published history' });
      await centre(page, history);
      const liveNow = main.getByText('Live now — published by Dana Whitfield', { exact: true });
      await expect(liveNow).toBeVisible();
      await expect(main.getByText('Proposed by Morgan Okafor', { exact: true })).toBeVisible();
      await expect(main.getByText('Replaced — published by Pat Lindqvist', { exact: true })).toBeVisible();
      await page.waitForTimeout(800);
      await centre(page, main.getByText('Replaced — published by Pat Lindqvist', { exact: true }));
      await page.waitForTimeout(1200);
    });

    await shot('live', async () => {
      await centre(page, openPrivacy);
      await page.waitForTimeout(400);
      await tap(page, openPrivacy);
      await page.waitForURL('**/privacy');
      const fresh = publicParagraph(NEW_PARAGRAPH);
      await fresh.waitFor();
      await expect(publicParagraph(OLD_PARAGRAPH)).toHaveCount(0);
      await expect(fresh).toBeInViewport();
      await page.waitForTimeout(1500);
    });
  });

  expect(state.writes).toEqual(
    ['/api/v1/legal-documents/revisions', `/api/v1/legal-documents/revisions/${NEW_ID}/publish`].map(
      (path) => `POST ${path}`
    )
  );
  expect([...state.unmocked]).toEqual([]);
});
