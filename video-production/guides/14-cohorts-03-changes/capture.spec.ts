import { expect, test, type Page } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, ZONE, centre, choose, prepare, recordShots, settle, tap, zoned } from '../../lib/recorder';
import { json } from '../10-pipelines-01-progress/pipeline';
import { PERMISSIONS } from '../14-cohorts-01-syllabus/course';
import {
  COHORT_ID,
  COHORT_NAME,
  COHORT_ROOM,
  RECRUIT_IDS,
  START,
  at,
  cohortClasses,
  cohortMember,
  cohortRecord,
  preview,
} from '../14-cohorts-02-generate/schedule';

/**
 * Multi-Class Courses & Cohorts, Chapter 4 — "When Plans Change", on a
 * landscape tablet.
 *
 * The fall intake two weeks in: five classes held. Forcible Entry is moved
 * from Thursday night to Saturday morning (the PATCH is asserted), the drill
 * night is cancelled (asserted), and the rest of the schedule is shifted a
 * week (asserted), keeping its 7 PM start across the November clock change.
 * On the roster a late joiner is added (asserted); of the five classes held
 * before he joined, Orientation is credited (asserted) and SCBA gets a
 * make-up session (asserted). One recruit is withdrawn (the DELETE is
 * asserted). The cohort page has no button for a one-off class for the whole
 * roster, so the script's "Add class" beat is left out. Every name and number
 * is invented. The browser clock is fixed at 9 AM on Wednesday, October 20,
 * 2027.
 */

const SCREEN = { width: 1180, height: 820 };
const NOW = zoned(new Date('2027-10-20T00:00:00Z'), 9, 0);
const HELD = 5;
const GUS = 'u-gus';

const rows = preview({
  start_date: START,
  blackout_dates: ['2027-11-11'],
  location_id: COHORT_ROOM,
  classes: [{ course_class_id: 'cls-5', location_id: 'loc-bay' }],
}).classes;

const local = (iso: string) => {
  const d = new Date(iso);
  const key = d.toLocaleDateString('en-CA', { timeZone: ZONE });
  const [h, m] = d
    .toLocaleTimeString('en-GB', { timeZone: ZONE, hour: '2-digit', minute: '2-digit', hour12: false })
    .split(':')
    .map(Number);
  return { key, h: h ?? 0, m: m ?? 0 };
};
const plusDays = (key: string, n: number) => {
  const d = new Date(`${key}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

type Missed = {
  cohort_class_id: string;
  sequence: number;
  title: string;
  scheduled_start: string;
  scheduled_end: string;
  credit_hours: number | null;
  resolution: null | 'credited' | 'makeup_scheduled';
  pending: boolean;
  training_record_id: string | null;
  makeup_class_id: string | null;
  makeup_scheduled_start: string | null;
  makeup_status: string | null;
  recorded_at: string | null;
};

const state = {
  classes: cohortClasses(rows, (i) =>
    i < HELD ? { status: 'completed', checked_in_count: 4 } : { checked_in_count: 0 }
  ) as Record<string, unknown>[],
  members: RECRUIT_IDS.map((id) => cohortMember(id, { progress_percentage: 33 })) as Record<string, unknown>[],
  missed: [] as Missed[],
  rescheduled: null as null | Record<string, unknown>,
  cancelled: null as null | { id: string; body: Record<string, unknown> },
  shifted: null as null | Record<string, unknown>,
  added: null as null | Record<string, unknown>,
  credited: null as null | string,
  makeup: null as null | { id: string; body: Record<string, unknown> },
  removed: null as null | string,
};

const detail = () =>
  cohortRecord(state.classes, state.members, { status: 'in_progress', program_name: 'Recruit School' });

async function mockCohort(page: Page) {
  const base = `/api/v1/training/cohorts/${COHORT_ID}`;
  await page.route('**/api/v1/training/skills-testing/candidates**', (route) =>
    json(route, [{ id: GUS, name: 'Gus Moreau', member_reference: 'R-108' }])
  );
  await page.route(
    (url) => url.pathname.startsWith(base),
    (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname.slice(base.length);
      const method = request.method();
      const body = (method === 'GET' || method === 'DELETE' ? {} : (request.postDataJSON() ?? {})) as Record<
        string,
        unknown
      >;
      let m: RegExpExecArray | null;
      if ((m = /^\/classes\/([^/]+)$/.exec(path)) && method === 'PATCH') {
        state.rescheduled = { id: m[1], ...body };
        state.classes = state.classes.map((c) => (c.id === m?.[1] ? { ...c, ...body } : c));
        return json(
          route,
          state.classes.find((c) => c.id === m?.[1])
        );
      }
      if ((m = /^\/classes\/([^/]+)\/cancel$/.exec(path))) {
        state.cancelled = { id: m[1] ?? '', body };
        state.classes = state.classes.map((c) =>
          c.id === m?.[1] ? { ...c, status: 'cancelled', cancellation_reason: body.reason } : c
        );
        return json(
          route,
          state.classes.find((c) => c.id === m?.[1])
        );
      }
      if (path === '/shift') {
        state.shifted = body;
        const days = Number(body.days);
        let moved = 0;
        state.classes = state.classes.map((c) => {
          if (c.status !== 'scheduled') return c;
          moved += 1;
          const s = local(String(c.scheduled_start));
          const e = local(String(c.scheduled_end));
          return {
            ...c,
            scheduled_start: at(plusDays(s.key, days), s.h, s.m),
            scheduled_end: at(plusDays(e.key, days), e.h, e.m),
          };
        });
        return json(route, { success_count: moved, errors: [], warnings: [] });
      }
      if (path === '/members' && method === 'POST') {
        state.added = body;
        state.members = [
          ...state.members,
          cohortMember(GUS, { progress_percentage: 0, missed_classes_pending: HELD, added_at: NOW.toISOString() }),
        ];
        state.missed = state.classes.slice(0, HELD).map((c) => ({
          cohort_class_id: String(c.id),
          sequence: Number(c.sequence),
          title: String(c.title),
          scheduled_start: String(c.scheduled_start),
          scheduled_end: String(c.scheduled_end),
          credit_hours: 3,
          resolution: null,
          pending: true,
          training_record_id: null,
          makeup_class_id: null,
          makeup_scheduled_start: null,
          makeup_status: null,
          recorded_at: null,
        }));
        return json(route, { success_count: 1, errors: [], warnings: [] });
      }
      if (path === `/members/${GUS}/missed-classes`) return json(route, state.missed);
      if ((m = /^\/members\/[^/]+\/missed-classes\/([^/]+)\/(credit|makeup)$/.exec(path))) {
        const id = m[1] ?? '';
        if (m[2] === 'credit') state.credited = id;
        else state.makeup = { id, body };
        state.missed = state.missed.map((x) =>
          x.cohort_class_id === id
            ? m?.[2] === 'credit'
              ? {
                  ...x,
                  resolution: 'credited',
                  pending: false,
                  training_record_id: 'tr-1',
                  recorded_at: NOW.toISOString(),
                }
              : {
                  ...x,
                  resolution: 'makeup_scheduled',
                  pending: false,
                  makeup_class_id: 'cc-makeup',
                  makeup_scheduled_start: String(body.scheduled_start),
                  makeup_status: 'scheduled',
                }
            : x
        );
        const pending = state.missed.filter((x) => x.pending).length;
        state.members = state.members.map((x) => (x.user_id === GUS ? { ...x, missed_classes_pending: pending } : x));
        return json(route, { missed_class: state.missed.find((x) => x.cohort_class_id === id), warnings: [] });
      }
      if ((m = /^\/members\/([^/]+)$/.exec(path)) && method === 'DELETE') {
        state.removed = m[1] ?? null;
        state.members = state.members.map((x) =>
          x.user_id === m?.[1] ? { ...x, status: 'withdrawn', withdrawn_at: NOW.toISOString() } : x
        );
        return route.fulfill({ status: 204, body: '' });
      }
      return json(route, detail());
    }
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 14-cohorts-03-changes', async ({ page }) => {
  test.setTimeout(600_000);
  if (process.env.VIDEO_DEBUG) {
    page.on('request', (r) => {
      if (r.url().includes('/api/v1/')) console.log('REQ', r.method(), r.url().replace(/^.*\/api\/v1/, ''));
    });
    page.on('console', (m) => {
      if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 300));
    });
  }
  await page.clock.setFixedTime(NOW);
  await prepare(page);
  await signIn(page, { permissions: PERMISSIONS });
  await mockCohort(page);
  // The member profile's event attendance requirements. None are set up in
  // this department, so the section stays empty rather than showing a failed read.
  await page.route('**/api/v1/compliance/event-requirements/members/**', (route) => json(route, []));
  await page.goto(`/training/cohorts/${COHORT_ID}`);
  await settle(page);

  const main = page.getByRole('main');
  const classRow = (title: string) =>
    main
      .locator('li')
      .filter({ has: page.getByText(title, { exact: true }) })
      .first();
  await main.getByRole('heading', { name: COHORT_NAME }).waitFor();

  await recordShots(page, '14-cohorts-03-changes', async (shot) => {
    await shot('intro', async () => {
      await page.waitForTimeout(1200);
    });
    await shot('counts', async () => {
      await centre(page, classRow('Fire Behavior'));
    });
    await shot('resched', async () => {
      const entry = classRow('Forcible Entry');
      await centre(page, entry);
      await tap(page, entry.getByRole('button', { name: 'Reschedule Forcible Entry' }));
      const date = entry.locator('input[type="date"]');
      await date.waitFor();
      await date.fill('2027-10-23');
      await choose(page, entry.getByLabel('Time hour'), '9');
      await choose(page, entry.getByLabel('Time AM/PM'), 'AM');
    });
    await shot('moved', async () => {
      await tap(page, main.getByRole('button', { name: 'Move class' }));
      await expect.poll(() => state.rescheduled).toMatchObject({ scheduled_start: at('2027-10-23', 9) });
      await page.getByText('Class moved — the calendar event moved with it').waitFor();
    });
    await shot('cancel', async () => {
      const drill = classRow('Company Drill Night');
      await centre(page, drill);
      await tap(page, drill.getByRole('button', { name: 'Cancel Company Drill Night' }));
      await page.getByRole('heading', { name: 'Cancel this class?' }).waitFor();
    });
    await shot('cancelled', async () => {
      await tap(page, page.getByRole('button', { name: 'Cancel class' }));
      await expect.poll(() => state.cancelled?.id).toBe('cc-8');
      await page.getByText('Class cancelled — attendees will see the cancellation').waitFor();
      await centre(page, classRow('Company Drill Night'));
    });
    await shot('shift', async () => {
      const shift = main.getByRole('button', { name: 'Shift remaining' });
      await centre(page, shift);
      await tap(page, shift);
      await expect(main.locator('#shift-days')).toHaveValue('7');
      await centre(page, main.locator('#shift-days'));
    });
    await shot('shifted', async () => {
      await tap(page, main.getByRole('button', { name: 'Apply', exact: true }));
      await expect.poll(() => state.shifted).toEqual({ days: 7 });
      await page.getByText(/^Moved \d+ upcoming classes$/).waitFor();
    });
    await shot('dst', async () => {
      await centre(page, classRow('Live Fire Training'));
    });
    await shot('roster', async () => {
      const tab = main.getByRole('button', { name: /^Roster \(/ });
      await centre(page, tab);
      await tap(page, tab);
      await main.getByText('Progress').first().waitFor();
    });
    await shot('add', async () => {
      await tap(page, main.getByRole('button', { name: 'Add member' }));
      const search = page.getByRole('searchbox', { name: 'Search members by name' });
      await search.waitFor();
      await search.pressSequentially('Gus', { delay: 110 });
      const pick = page.getByRole('button', { name: /Gus Moreau/ });
      await pick.waitFor();
      await tap(page, pick);
      await expect.poll(() => state.added).toEqual({ user_ids: [GUS] });
    });
    await shot('missed', async () => {
      await page.getByRole('heading', { name: 'Classes Gus Moreau missed' }).waitFor();
      await page.getByRole('button', { name: 'Credit as completed' }).first().waitFor();
    });
    await shot('credit', async () => {
      await tap(page, page.getByRole('button', { name: 'Credit as completed' }).first());
      const confirm = page.getByRole('heading', { name: 'Credit this class?' });
      await confirm.waitFor();
      await page.waitForTimeout(900);
      await tap(
        page,
        page.getByRole('dialog', { name: 'Credit this class?' }).getByRole('button', { name: 'Credit as completed' })
      );
      await expect.poll(() => state.credited).toBe('cc-1');
      await page.getByText('Credited as completed').waitFor();
    });
    await shot('makeup', async () => {
      await tap(page, page.getByRole('button', { name: 'Schedule make-up' }).first());
      const missed = page.getByRole('dialog', { name: 'Classes Gus Moreau missed' });
      const date = missed.locator('input[type="date"]');
      await date.waitFor();
      await date.fill('2027-10-30');
      await choose(page, missed.getByLabel('Time hour'), '10');
      await choose(page, missed.getByLabel('Time AM/PM'), 'AM');
      await tap(page, missed.getByRole('button', { name: 'Schedule', exact: true }));
      await expect.poll(() => state.makeup?.body).toMatchObject({ scheduled_start: at('2027-10-30', 10) });
      await page
        .getByText(/^Make-up session /)
        .first()
        .waitFor();
    });
    await shot('remove', async () => {
      await tap(page, page.getByRole('button', { name: 'Close modal' }));
      const remove = main.getByRole('button', { name: 'Remove Dev Patel' });
      await centre(page, remove);
      await tap(page, remove);
      await page.getByRole('heading', { name: 'Remove from this cohort?' }).waitFor();
      await page.waitForTimeout(900);
      await tap(
        page,
        page
          .getByRole('dialog', { name: 'Remove from this cohort?' })
          .getByRole('button', { name: 'Remove', exact: true })
      );
      await expect.poll(() => state.removed).toBe('u-dev');
      await page.getByText('Member withdrawn from the cohort').waitFor();
    });
    await shot('outro', async () => {
      await page.waitForTimeout(800);
    });
  });

  expect(state.rescheduled).toMatchObject({ id: 'cc-6', scheduled_end: at('2027-10-23', 12) });
  expect(state.cancelled?.body).toEqual({ reason: 'Cancelled by the training officer' });
  expect(state.makeup?.id).toBe('cc-2');
  expect(state.makeup?.body).toMatchObject({ scheduled_end: at('2027-10-30', 13) });
});
