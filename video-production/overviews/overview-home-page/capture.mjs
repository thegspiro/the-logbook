// Films the app screens the home page overview shows: still pictures of the
// real app, in the order things happen, each with the on-screen position of
// whatever the video points at. render.mjs moves a camera over them, so a page
// is never re-filmed to change a zoom. README.md here has the run order.
//
//   node capture.mjs <create|checkin|finalize|rest>
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

import { totpForStep } from '../../../scripts/screenshots/totp.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.join(HERE, '..', '..', '..');
const OUT = path.join(HERE, '..', '..', 'build', 'overviews', 'overview-home-page');
const SHOTS = path.join(OUT, 'shots');
const MARKS = path.join(OUT, 'marks.json');
const BASE = process.env.OVERVIEW_URL ?? 'http://localhost:3000';
const TZ = 'America/New_York';
const MEMBER = 'nbelhaj';
const DRILL = 'Hose and Ladder Drill';
const { chromium } = createRequire(path.join(REPO, 'frontend', 'package.json'))('@playwright/test');

fs.mkdirSync(SHOTS, { recursive: true });
const need = (name) => {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set; see README.md`);
  return value;
};
const readMarks = () => (fs.existsSync(MARKS) ? JSON.parse(fs.readFileSync(MARKS, 'utf8')) : {});

/** One still, plus the page position of each named element in it. */
async function snap(page, name, marks = {}) {
  await page.evaluate(() => document.fonts.ready);
  const found = {};
  for (const [key, locator] of Object.entries(marks)) {
    const box = await locator.first().boundingBox();
    if (!box) throw new Error(`${name}: nothing on screen for "${key}"`);
    found[key] = [box.x, box.y, box.width, box.height].map((n) => Math.round(n * 10) / 10);
  }
  await page.screenshot({
    path: path.join(SHOTS, `${name}.jpg`),
    type: 'jpeg',
    quality: 93,
  });
  const all = readMarks();
  all[name] = { size: page.viewportSize(), marks: found };
  fs.writeFileSync(MARKS, JSON.stringify(all, null, 1));
}

async function signIn(browser, user, password, options = {}) {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 1000 },
    deviceScaleFactor: 3,
    timezoneId: TZ,
    locale: 'en-US',
    colorScheme: 'light',
    ...options,
  });
  // The demo stack has no virus scanner, and every officer's page says so.
  await context.route(/\/api\/v1\/system-notices$/, (route) => route.fulfill({ json: [] }));
  const page = await context.newPage();
  // The server may be running on a set clock (README.md), so the page follows it.
  const answer = await context.request.get(`${BASE}/api/v1/auth/branding`);
  const serverNow = Date.parse(answer.headers().date);
  await context.clock.install({ time: serverNow });
  await page.goto(`${BASE}/login`, { timeout: 90000 });
  await page.locator('input[type=password]').waitFor({ timeout: 60000 });
  await page.locator('input').first().fill(user);
  await page.locator('input[type=password]').fill(password);
  await page.keyboard.press('Enter');
  const mfa = page.locator('#mfa-code');
  const inside = (timeout) => page.waitForURL((url) => !url.pathname.includes('login'), { timeout });
  await Promise.race([mfa.waitFor({ timeout: 40000 }), inside(40000)]);
  if (await mfa.isVisible()) {
    const secret = fs.readFileSync(need('SCREENSHOT_TOTP_FILE'), 'utf8').match(/=\s*"?([A-Z2-7=]+)/)[1];
    // The server takes each code once, and the step before this one may have
    // just spent the current code, so one refusal waits for the next code.
    let step = -1;
    for (let attempt = 0; ; attempt += 1) {
      const now = await page.evaluate(() => Date.now());
      if (Math.floor(now / 30000) === step) await page.waitForTimeout((step + 1) * 30000 - now + 1000);
      step = Math.max(step + 1, Math.floor(now / 30000));
      await mfa.fill(totpForStep(secret, step));
      const [answered] = await Promise.all([
        page.waitForResponse((r) => r.url().includes('/api/v1/auth/mfa/login') && r.request().method() === 'POST'),
        page.getByRole('button', { name: /^verify$/i }).click(),
      ]);
      if (answered.ok()) break;
      if (attempt === 1 || answered.status() === 429) {
        throw new Error(`${user}: sign-in code refused (${answered.status()})`);
      }
    }
    await inside(20000);
  }
  await page.waitForTimeout(1500);
  return page;
}
const officer = (browser, options) => signIn(browser, 'chief', need('SCREENSHOT_ADMIN_PASSWORD'), options);
const member = (browser, options) => signIn(browser, MEMBER, need('SCREENSHOT_MEMBER_PASSWORD'), options);

async function open(page, route, settle = 3000) {
  await page.goto(`${BASE}${route}`);
  await page.waitForTimeout(settle);
}
/** Puts an element near the top of the view, `gap` pixels down. */
async function toTop(page, locator, gap = 24) {
  await locator.first().evaluate((el, g) => {
    el.style.scrollMarginTop = `${g}px`;
    el.scrollIntoView({ block: 'start' });
  }, gap);
  // A picture taken too soon after a long scroll shows the page half way there.
  await page.waitForTimeout(900);
}
const api = (page, url) =>
  page.evaluate(async (u) => {
    const response = await fetch(`/api/v1${u}`, { credentials: 'include' });
    if (!response.ok) throw new Error(`${u}: ${response.status}`);
    return response.json();
  }, url);
async function drillId(page) {
  const events = await api(page, '/events?limit=500');
  const drill = events.find((event) => event.title === DRILL);
  if (!drill) throw new Error('no drill yet: run the create step first');
  return drill.id;
}

/**
 * Swaps the page's QR code for one that no scanner reads: the corner squares
 * and seeded noise. The app's codes open live links, so a real one is never
 * filmed. lib/recorder.ts has the same rule for the lessons, but it only loads
 * inside a Playwright test, which this script is not.
 */
async function decoyQr(container) {
  await container.locator('svg').first().waitFor({ state: 'attached' });
  await container.evaluate((root) => {
    const N = 33;
    const PAD = 4;
    const span = N + PAD * 2;
    let seed = 0x5eed1234;
    const noise = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed < 0x80000000;
    };
    const corners = [
      [0, 0],
      [N - 7, 0],
      [0, N - 7],
    ];
    let d = '';
    for (let y = 0; y < N; y += 1) {
      for (let x = 0; x < N; x += 1) {
        const corner = corners.find(([cx, cy]) => x >= cx - 1 && x <= cx + 7 && y >= cy - 1 && y <= cy + 7);
        let dark;
        if (corner) {
          const ring = Math.max(Math.abs(x - corner[0] - 3), Math.abs(y - corner[1] - 3));
          dark = ring === 3 || ring < 2;
        } else dark = noise();
        if (dark) d += `M${x + PAD} ${y + PAD}h1v1h-1z`;
      }
    }
    const old = root.querySelector('svg');
    const size = old.getAttribute('width') ?? '300';
    old.outerHTML =
      `<svg width="${size}" height="${size}" viewBox="0 0 ${span} ${span}" shape-rendering="crispEdges">` +
      `<rect width="${span}" height="${span}" fill="#fff"/><path d="${d}"/></svg>`;
  });
}

async function create(browser) {
  // Tall enough to hold the form from its title down to the location.
  const page = await officer(browser, {
    viewport: { width: 1280, height: 1300 },
  });
  await open(page, '/training/sessions/new', 4000);
  const title = page.locator('#event-title');
  await toTop(page, page.getByRole('heading', { name: 'Event Details' }));
  const marks = {
    title,
    start: page.locator('#start-datetime'),
    schedule: page.getByRole('heading', { name: 'Schedule' }),
    twoHours: page.getByRole('button', { name: '2 hours' }),
    location: page.locator('#location-select'),
  };
  // Filling a field scrolls it into view; the camera needs the page to stay put.
  const film = async (name) => {
    await toTop(page, page.getByRole('heading', { name: 'Event Details' }));
    await snap(page, name, marks);
  };
  await film('form-00');
  for (let n = 1; n <= DRILL.length; n += 1) {
    await title.pressSequentially(DRILL[n - 1]);
    await film(`form-t${String(n).padStart(2, '0')}`);
  }
  await title.blur();
  const today = await page.evaluate(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  });
  await page.locator('#start-datetime').fill(today);
  const [hour, minute, half] = [0, 1, 2].map((n) =>
    page.locator('#start-datetime ~ select, #start-datetime ~ * select').nth(n)
  );
  await film('form-d1');
  await hour.selectOption({ label: '7' });
  await film('form-d2');
  await minute.selectOption({ label: '00' });
  await half.selectOption({ label: 'PM' });
  await film('form-d3');
  await page.getByRole('button', { name: '2 hours' }).click();
  await page.mouse.move(5, 5);
  await page.waitForTimeout(400);
  await film('form-d4');
  await page.locator('#location-select').selectOption({ label: 'Station 1 - Headquarters' });
  await page.waitForTimeout(600);
  await film('form-l1');

  const existing = await api(page, '/events?limit=500');
  if (existing.some((event) => event.title === DRILL)) return;
  // The other steps keep what the form fills in for itself.
  for (let step = 0; step < 3; step += 1) {
    await page.getByRole('button', { name: /^next/i }).click();
    await page.waitForTimeout(900);
    await page.screenshot({
      path: path.join(OUT, `check-form-step${step + 2}.png`),
    });
  }
  await page
    .getByRole('button', { name: /create|publish|save/i })
    .last()
    .click();
  await page.waitForURL(/\/events\/[0-9a-f-]{36}/, { timeout: 20000 });
}

// Everyone who comes to the drill. The three left out give the Compliance
// Matrix somebody to list.
const ABSENT = ['Duarte', 'Whitfield', 'Solberg'];

async function checkin(browser) {
  const page = await officer(browser);
  const id = await drillId(page);
  await open(page, `/events/${id}/qr-code`, 3500);
  await decoyQr(page.locator('.qr-container'));
  await snap(page, 'qr', {
    title: page.getByRole('heading', { name: DRILL }),
    code: page.locator('.qr-container'),
  });

  const phone = await member(browser, {
    viewport: { width: 390, height: 780 },
    deviceScaleFactor: 4,
    isMobile: true,
    hasTouch: true,
  });
  // The page only checks in a member who arrived with the code on display, which
  // changes every minute, so take it now and arrive the way a scan does.
  const { check_in_code: code } = await api(page, `/events/${id}/qr-check-in-data`);
  await open(phone, `/events/${id}/check-in?code=${encodeURIComponent(code)}`, 3500);
  const tap = phone.getByRole('button', { name: 'Check In to This Event' });
  await snap(phone, 'phone-1', { tap });
  await tap.click();
  const done = phone.getByText(/You.re Checked In/i);
  await done.waitFor({ timeout: 15000 });
  await phone.waitForTimeout(1200);
  await snap(phone, 'phone-2', { done });

  // The rest of the crew, through the same endpoint the officer's list uses.
  const failed = await page.evaluate(
    async ({ id, absent, member }) => {
      const csrf = document.cookie.match(/csrf_token=([^;]+)/)?.[1] ?? '';
      const users = await (await fetch('/api/v1/users', { credentials: 'include' })).json();
      const problems = [];
      for (const user of users) {
        if (absent.includes(user.last_name) || user.username === member || user.status !== 'active') continue;
        const response = await fetch(`/api/v1/events/${id}/add-attendee`, {
          method: 'POST',
          credentials: 'include',
          headers: {
            'Content-Type': 'application/json',
            'X-CSRF-Token': decodeURIComponent(csrf),
          },
          body: JSON.stringify({ user_id: user.id, checked_in: true }),
        });
        if (!response.ok) problems.push(`${user.last_name}: ${response.status} ${await response.text()}`);
      }
      return problems;
    },
    { id, absent: ABSENT, member: MEMBER }
  );
  if (failed.length > 0) throw new Error(`not checked in:\n${failed.join('\n')}`);
}

/** The member's own training page: the drill requirement, then the record of it. */
async function myTraining(browser, suffix) {
  const page = await member(browser);
  await open(page, '/training/my-training', 4000);
  const requirement = page
    .locator('div', { has: page.getByText('hrs total') })
    .filter({ hasText: /^Monthly Company Drill/ });
  await toTop(page, page.getByRole('heading', { name: 'Training Requirements' }));
  await snap(page, `requirements-${suffix}`, {
    requirement: requirement.last(),
  });
  await toTop(page, page.getByRole('heading', { name: 'Recent Training' }));
  await snap(page, `records-${suffix}`, {
    row: page.getByRole('row').filter({ hasText: DRILL }),
  });
}

const before = (browser) => myTraining(browser, 'before');

async function finalize(browser) {
  const page = await officer(browser);
  await open(page, `/events/${await drillId(page)}`, 3500);
  const button = page.getByRole('button', { name: 'Finalize Attendance' });
  await snap(page, 'finalize-1', {
    button,
    title: page.getByRole('heading', { name: DRILL }),
  });
  await button.first().click();
  const confirm = page.getByRole('button', { name: 'Finalize and close' });
  await confirm.waitFor();
  await page.waitForTimeout(600);
  await snap(page, 'finalize-2', { confirm, dialog: page.getByRole('dialog') });
  await confirm.click();
  await page.waitForTimeout(1500);
  await snap(page, 'finalize-3');
  await myTraining(browser, 'after');
}

async function dashboard(browser) {
  const page = await officer(browser);
  await page.waitForTimeout(2500);
  const tour = page.locator('main').getByRole('button', { name: /dismiss|close|hide/i });
  if (await tour.first().isVisible()) await tour.first().click();
  await page.waitForTimeout(800);
  await snap(page, 'dashboard');
}

/** The next day's Engine 1 shift, which still needs a firefighter. */
async function schedule(browser) {
  // Wide enough for the week's cells to spell out how many seats are open.
  const page = await member(browser, {
    viewport: { width: 1680, height: 1000 },
  });
  await open(page, '/scheduling', 4000);
  const tomorrow = await page.evaluate(() => new Date(Date.now() + 86400000).getDate());
  await toTop(page, page.locator('main').getByText('Week', { exact: true }));
  await snap(page, 'schedule-1', {
    open: page.getByText(/open seats? this week/i),
  });
  await page.locator('main').getByText(String(tomorrow), { exact: true }).first().dispatchEvent('click');
  await page.waitForTimeout(1200);
  const seat = page.locator('main button:visible').filter({ hasText: 'Take a seat on this shift' });
  await snap(page, 'schedule-2', { seat });
  await seat.first().click();
  await page.waitForTimeout(1500);
  await snap(page, 'schedule-3', {
    you: page.locator('main').getByText(/^you$/i),
  });
}

async function records(browser) {
  const page = await officer(browser);
  const items = await api(page, '/inventory/items?limit=200');
  const coat = (items.items ?? items).find((item) => item.name === 'Bunker Coat' && item.assigned_to_user_id);
  await open(page, `/inventory/items/${coat.id}`);
  await snap(page, 'coat-1', {
    title: page.getByRole('heading', { name: 'Bunker Coat' }),
  });
  await toTop(page, page.getByRole('heading', { name: 'Assignment' }), 40);
  await snap(page, 'coat-2', {
    owner: page.locator('main').getByText('Nadia Belhaj', { exact: true }),
    first: page.getByText('Assigned to Nadia Belhaj'),
    last: page.getByText(/^Routine Inspection/),
  });

  const fleet = await api(page, '/apparatus?page_size=50');
  const engine = (fleet.items ?? fleet).find((unit) => (unit.unitNumber ?? unit.unit_number) === 'E-1');
  await open(page, `/apparatus/${engine.id}`);
  await page
    .getByRole('tab', { name: 'Maintenance' })
    .or(page.getByRole('button', { name: 'Maintenance', exact: true }))
    .first()
    .click();
  await page.waitForTimeout(1500);
  await snap(page, 'engine', {
    title: page.getByRole('heading', { name: 'E-1' }),
    due: page.getByText(/^Due \d/),
    done: page.getByText(/^Completed \d/),
  });
}

async function matrix(browser) {
  const page = await officer(browser);
  await open(page, '/training/admin?page=dashboard&tab=compliance', 5000);
  await toTop(page, page.getByRole('heading', { name: 'Compliance', exact: true }));
  const next = page.getByRole('button', { name: /Solberg, Ingrid/ });
  await snap(page, 'matrix-1', {
    next,
    first: page.getByRole('button', { name: /Duarte, Rafael/ }),
  });
  await next.first().click();
  await page.waitForTimeout(900);
  await snap(page, 'matrix-2', {
    next,
    name: page.getByRole('heading', { name: /Solberg, Ingrid/ }),
    missing: page.getByText('Monthly Company Drill', { exact: true }),
  });
}

/** Calls the API as the page's member does, and gives back its answer. */
const send = (page, method, url, body) =>
  page.evaluate(
    async ({ method, url, body }) => {
      const csrf = document.cookie.match(/csrf_token=([^;]+)/)?.[1] ?? '';
      const response = await fetch(`/api/v1${url}`, {
        method,
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': decodeURIComponent(csrf) },
        body: JSON.stringify(body),
      });
      if (!response.ok) throw new Error(`${method} ${url}: ${response.status} ${await response.text()}`);
      return response.json();
    },
    { method, url, body }
  );

// ---- for the Binder shorts (../binder-shorts), after its demo.sql --------------

const PHONE = { viewport: { width: 390, height: 780 }, deviceScaleFactor: 4, isMobile: true, hasTouch: true };

/** What next year's budget lines are asking for, and who asks. */
const REQUESTS = [
  [
    'Personal Protective Equipment',
    'Quartermaster',
    42500,
    'Six sets of turnout gear are due for replacement.',
    'Henrik Vance',
  ],
  [
    'Apparatus Maintenance',
    'Apparatus Officer',
    51000,
    'Pump test repairs, and tires for Engine 2.',
    'Tobias Lindqvist',
  ],
  ['Training & Certification', 'Training Officer', 24800, 'Two members to Driver/Operator class.', 'Owen Kittredge'],
  ['Station Utilities', 'Facilities Manager', 9600, 'Heating oil went up in both stations.', 'Marcus Bell'],
  ['Communications', 'IT Manager', 15250, 'Batteries and two spare portable radios.', 'Sofia Marchetti'],
];

async function budget(browser) {
  const page = await officer(browser);
  const years = await api(page, '/finance/fiscal-years');
  const name = `FY${new Date().getFullYear() + 1}`;
  let year = years.find((one) => one.name === name);
  if (!year) {
    const next = Number(name.slice(2));
    year = await send(page, 'POST', '/finance/fiscal-years', {
      name,
      startDate: `${next}-01-01T05:00:00Z`,
      endDate: `${next}-12-31T05:00:00Z`,
    });
  }
  const categories = await api(page, '/finance/budget-categories');
  const positions = await api(page, '/roles');
  const made = await api(page, `/finance/budget-requests?fiscal_year_id=${year.id}`);
  for (const [category, position, requestedAmount, justification] of REQUESTS) {
    if (made.some((one) => one.categoryName === category)) continue;
    const request = await send(page, 'POST', '/finance/budget-requests', {
      fiscalYearId: year.id,
      categoryId: categories.find((one) => one.name === category).id,
      ownerPositionId: positions.find((one) => one.name === position).id,
      requestedAmount,
      justification,
    });
    await send(page, 'POST', `/finance/budget-requests/${request.id}/submit`, {});
  }
  await open(page, '/finance/settings', 3000);
  const deadline = page.getByLabel('Request deadline', { exact: true });
  await deadline.fill('');
  await toTop(page, page.getByRole('heading', { name: 'Fiscal Years' }), 30);
  await snap(page, 'deadline-1', { deadline });
  await deadline.fill(`${name.slice(2)}-01-31`);
  await deadline.blur();
  await page.getByRole('button', { name: 'Save deadline' }).click();
  await page.waitForTimeout(6000); // until the notice is gone
  await toTop(page, page.getByRole('heading', { name: 'Fiscal Years' }), 30);
  await snap(page, 'deadline-2', { deadline });
  // One sign-in made every request, so the list is told who asked for each. Narrow,
  // so that a line's owner and amount stand close enough to be filmed together.
  await page.route(/\/finance\/budget-requests\?/, async (route) => {
    const response = await route.fetch();
    const asked = await response.json();
    const by = new Map(REQUESTS.map(([category, , , , member]) => [category, member]));
    await route.fulfill({
      response,
      json: asked.map((one) => ({ ...one, submittedByName: by.get(one.categoryName) ?? one.submittedByName })),
    });
  });
  await page.setViewportSize({ width: 620, height: 1000 });
  await open(page, '/finance/budget-requests/review', 3000);
  await toTop(page, page.getByLabel('Fiscal year'), 40);
  await snap(page, 'budget-requests-1');
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await page.waitForTimeout(900);
  await snap(page, 'budget-requests-2');
}

/** Nadia fails the flashlight on Engine 2's morning check; the shift's officer hears of it. */
async function check(browser) {
  const phone = await member(browser, PHONE);
  await open(phone, '/inventory/checklists/my', 3500);
  const today = phone.locator('main section, main div', { has: phone.getByText('Today', { exact: true }) }).last();
  await today
    .getByRole('button', { name: /Open checklist/ })
    .first()
    .click();
  const answers = phone.getByRole('group', { name: 'Flashlight', exact: true });
  await answers.waitFor();
  const fail = answers.getByRole('button', { name: 'Fail' });
  const before = phone.getByText('Spare cylinder', { exact: true });
  await toTop(phone, before, 270);
  await snap(phone, 'check-1', { tap: fail });
  await fail.click();
  // A failed item asks what is wrong with it, and will not be filed without an answer.
  const words = phone.getByRole('textbox', { name: /wrong with Flashlight/ });
  await words.fill('Dead. Changed the batteries, still dead.');
  await words.blur();
  await toTop(phone, before, 270);
  await snap(phone, 'check-2', { note: words });
  const passAll = phone.getByRole('button', { name: /^Mark all items in/ }); // each goes once it is used
  while ((await passAll.count()) > 0) await passAll.first().click();
  await phone.waitForTimeout(500);
  await phone.screenshot({ path: path.join(OUT, 'check-truck.png') });
  await phone.getByRole('button', { name: /Submit Report/ }).click();
  await phone.waitForTimeout(3000);
  await phone.screenshot({ path: path.join(OUT, 'check-submitted.png') });
}

/** What reaches the officer of that shift. */
async function alert(browser) {
  const phone = await officer(browser, PHONE);
  await open(phone, '/notifications?tab=inbox', 3500);
  const inbox = phone.getByRole('tab', { name: /My Notifications/ });
  const subject = phone.getByText('Equipment Check Failed').first();
  await subject.waitFor();
  await toTop(phone, inbox, 80);
  await snap(phone, 'alert-1', { tap: subject });
  await subject.click();
  await phone.waitForTimeout(1200);
  await toTop(phone, inbox, 80);
  await snap(phone, 'alert-2');
}

/** A school asks on the public form; the request joins the others and somebody takes it. */
async function outreach(browser) {
  const context = await browser.newContext({ ...PHONE, timezoneId: TZ, locale: 'en-US', colorScheme: 'light' });
  const form = await context.newPage();
  const page = await officer(browser, { viewport: { width: 620, height: 1000 } });
  const forms = await api(page, '/forms?limit=100');
  const { public_slug: slug } = (forms.forms ?? forms.items ?? forms).find(
    (one) => one.name === 'Request a Public Event'
  );
  await open(form, `/f/${slug}`, 3500);
  await form.getByLabel(/Your Name/).fill('Dana Whitmore');
  await form.getByLabel(/Email Address/).fill('dwhitmore@example.org');
  await form.getByLabel(/Your Organization/).fill('Oakville Elementary PTA');
  await form.getByLabel(/^Type of Event/).selectOption({ label: 'Fire Safety Demo' });
  await form.getByLabel(/^Description/).fill('Can you bring the truck to our school?');
  await form.getByLabel(/^Description/).blur();
  await toTop(form, form.getByText('Your Organization'), 20);
  await snap(form, 'request-form');

  await open(page, '/events/admin?tab=requests', 3500);
  await toTop(page, page.getByPlaceholder(/Search requester/), 24);
  const take = page.getByRole('button', { name: /Take it/ });
  await snap(page, 'requests-1', { take, search: page.getByPlaceholder(/Search requester/) });
  await take.first().click();
  await page.waitForTimeout(2000);
  await page.mouse.move(5, 5);
  await toTop(page, page.getByPlaceholder(/Search requester/), 24);
  await page.waitForTimeout(4000); // until the notice is gone
  await snap(page, 'requests-2');
}

/** A year of smoke alarm visits, the next one being logged, and what they add up to. */
async function alarms(browser) {
  const page = await officer(browser, { viewport: { width: 1280, height: 1000 } });
  await open(page, '/events/crr-activities', 3000);
  const options = await api(page, '/crr/form-options');
  const type = options.activity_types.find((one) => one.name === 'Smoke alarm install');
  const measure = type.measures.find((one) => one.label === 'Alarms installed');
  const year = new Date().getFullYear();
  const logged = await api(page, '/crr/activities?limit=1');
  const VISITS = 52;
  if (logged.total < VISITS) {
    // Spread from New Year's Day to now: the app refuses a visit in the future.
    const start = Date.UTC(year, 0, 1, 5);
    const step = (Date.now() - start) / VISITS;
    for (let visit = logged.total; visit < VISITS; visit += 1) {
      await send(page, 'POST', '/crr/activities', {
        activity_type_id: type.id,
        occurred_at: new Date(start + visit * step).toISOString(),
        counts: { [measure.id]: 2 + (visit % 5) },
        city: 'Oakville',
      });
    }
    await send(page, 'POST', '/outreach-goals', { year, target: 200, measure_id: measure.id });
  }
  await page.getByRole('button', { name: 'Log a CRR activity' }).click();
  const dialog = page.getByRole('dialog', { name: 'Log a CRR activity' });
  await dialog.getByLabel(/Activity type/).selectOption({ label: type.name });
  const count = dialog.getByLabel('Alarms installed', { exact: true });
  await count.waitFor();
  await snap(page, 'crr-log-1', { count, dialog });
  await count.fill('3');
  await count.blur();
  await snap(page, 'crr-log-2', { count, dialog });

  await page.setViewportSize({ width: 620, height: 1000 });
  await open(page, '/events/admin?tab=community&period=year', 4500);
  const goals = page.locator('[aria-labelledby="ce-goals-heading"]');
  await toTop(page, goals, 60);
  await snap(page, 'crr-total', { goals });
}

const STEPS = {
  check,
  alert,
  outreach,
  alarms,
  budget,
  create,
  checkin,
  before,
  finalize,
  dashboard,
  schedule,
  records,
  matrix,
};
const step = STEPS[process.argv[2]];
if (!step) throw new Error(`usage: node capture.mjs <${Object.keys(STEPS).join('|')}>`);
const browser = await chromium.launch({
  executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH || undefined,
});
try {
  await step(browser);
} finally {
  await browser.close();
}
