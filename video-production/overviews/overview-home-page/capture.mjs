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
  await page.waitForTimeout(150);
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
  await open(phone, `/events/${id}/check-in`, 3500);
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

const STEPS = {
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
