import { expect, test, type Page } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import {
  SCALE,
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
import { json } from '../10-pipelines-01-progress/pipeline';

/**
 * Secretary & Administrative Officer, Chapter 2 — "Meeting Minutes", on a
 * landscape tablet. Covers the script's Creating Minutes and Action Items;
 * circulating and adopting are the next part of the chapter and not filmed
 * here.
 *
 * The secretary opens Minutes, where last month's business meeting is listed
 * with its adopted minutes, and selects Record Minutes: title, meeting type,
 * called by, date, a seven o'clock start and the place. Start Recording is
 * asserted to POST exactly those fields to /meetings. The new card's book
 * icon starts its minutes from the department's one business outline (the
 * POST to from-meeting carries no outline and no body), and the minutes open
 * on the built-in order of business, as the server lays it out.
 *
 * Take roll call → Suggest from event or members lists every active member as
 * absent (no event is linked); Mark all members present, Pat Delgado excused,
 * Taylor Quinn absent, and Save attendance is asserted to PUT the seven lines.
 * Use scheduled time on Call to Order PUTs the meeting's start. New Business
 * is written in the rich-text editor (a bold lead and a bulleted list) and its
 * save is asserted to send every section with the edit version. A motion moved
 * by John Smith, seconded by Riley Park, passed four to one, and an action item
 * for John (high priority, due in twelve days) are asserted as posted. Carry
 * forward open items offers last month's open item for Kara Smithers, and
 * carrying it is asserted to POST its id. Every name, title and number is
 * invented. Responses are snake_case, as the meetings and minutes schemas are.
 */

const SCREEN = { width: 1180, height: 820 };
const ORG = 'org-1';
const DAY = 86_400_000;
const STAMP = '2026-09-01T15:00:00Z';

const month = (d: Date) => new Intl.DateTimeFormat('en-US', { month: 'long', timeZone: 'UTC' }).format(d);

// Held two evenings ago; last month's falls on the same date of the month before.
const MEETING_DAY = zoneDay(-2);
const PREV_DAY = new Date(
  Date.UTC(MEETING_DAY.getUTCFullYear(), MEETING_DAY.getUTCMonth() - 1, Math.min(MEETING_DAY.getUTCDate(), 28))
);
const MEETING_START = zoned(MEETING_DAY, 19, 0).toISOString();
const PREV_START = zoned(PREV_DAY, 19, 0).toISOString();

const TITLE = `Regular Business Meeting, ${month(MEETING_DAY)}`;
const PREV_TITLE = `Regular Business Meeting, ${month(PREV_DAY)}`;
const CALLED_BY = 'President Avery Brooks';
const PLACE = 'Station 1 Meeting Room';

const MEETING_ID = 'mtg-new';
const MINUTES_ID = 'mn-new';
const PREV_MEETING_ID = 'mtg-prev';
const PREV_MINUTES_ID = 'mn-prev';

const SECRETARY = { id: TEST_USER.id, name: 'Alex Tester' };
const JOHN = { id: 'u-john', name: 'John Smith' };
const KARA = { id: 'u-kara', name: 'Kara Smithers' };
const ROSTER = [
  SECRETARY,
  { id: 'u-avery', name: 'Avery Brooks' },
  JOHN,
  KARA,
  { id: 'u-pat', name: 'Pat Delgado' },
  { id: 'u-riley', name: 'Riley Park' },
  { id: 'u-taylor', name: 'Taylor Quinn' },
];
const ROLL: Record<string, string> = { 'u-pat': 'excused', 'u-taylor': 'absent' };

const BOLD_LEAD = 'Hose replacement';
const LEAD_REST = ': three lengths failed their annual service test.';
const BULLETS = ['Engine 2: two lengths', 'Engine 4: one length'];
const NEW_BUSINESS_HTML =
  `<p><strong>${BOLD_LEAD}</strong>${LEAD_REST}</p>` +
  `<ul>${BULLETS.map((b) => `<li><p>${b}</p></li>`).join('')}</ul>`;

const MOTION_TEXT = 'To buy six lengths of 2½-inch hose, not to exceed $4,000.';
const ACTION_TEXT = 'Get three quotes for replacement hose and report at the next meeting.';
const DUE = dayKey(zoneDay(12));
const CARRIED_TEXT = 'Report on the pancake breakfast fundraiser account.';

// ── Meetings ────────────────────────────────────────────────────────

const meetingRecord = (
  id: string,
  title: string,
  day: Date,
  status: string,
  attendees: number,
  creator: string,
  created: string
) => ({
  id,
  organization_id: ORG,
  title,
  meeting_type: 'business',
  meeting_date: dayKey(day),
  start_time: '19:00:00',
  end_time: null,
  location: PLACE,
  called_by: CALLED_BY,
  status,
  agenda: null,
  agenda_items: [],
  notes: null,
  motions: null,
  created_at: created,
  updated_at: created,
  created_by: TEST_USER.id,
  creator_name: creator,
  attendee_count: attendees,
  action_item_count: 0,
});

const meetings = [meetingRecord(PREV_MEETING_ID, PREV_TITLE, PREV_DAY, 'approved', 18, 'Alex Tester', PREV_START)];

const listItem = (
  id: string,
  title: string,
  meetingId: string,
  date: string,
  status: string,
  counts: [number, number, number]
) => ({
  id,
  title,
  meeting_type: 'business',
  meeting_date: date,
  status,
  location: PLACE,
  called_by: CALLED_BY,
  meeting_id: meetingId,
  motions_count: counts[0],
  action_items_count: counts[1],
  open_action_items: counts[2],
  created_at: date,
});

const minutesList = [
  listItem(PREV_MINUTES_ID, `Minutes: ${PREV_TITLE}`, PREV_MEETING_ID, PREV_START, 'approved', [3, 2, 1]),
];

// ── The new minutes, as create_from_meeting lays them out ───────────

/** DEFAULT_BUSINESS_SECTIONS in models/minute.py, through _sections_from_outline. */
const SECTIONS = (
  [
    ['call_to_order', 'Call to Order', true],
    ['roll_call', 'Roll Call / Attendance', true],
    ['approval_of_previous', 'Approval of Previous Minutes', false],
    ['treasurer_report', "Treasurer's Report", false],
    ['chief_report', "Chief's Report", false],
    ['committee_reports', 'Committee Reports', false],
    ['old_business', 'Old Business', false],
    ['new_business', 'New Business', false],
    ['announcements', 'Announcements', false],
    ['public_comment', 'Public Comment', false],
    ['adjournment', 'Adjournment', true],
  ] as const
).map(([key, title, required], order) => ({
  order,
  key,
  title,
  content: '',
  format: 'text',
  required,
  needs_motion: false,
  motion_text: '',
}));

const created = new Date(Date.now() - 60_000).toISOString();

const actionItem = (id: string, minutesId: string, description: string, who: { id: string; name: string }) => ({
  id,
  minutes_id: minutesId,
  description,
  assignee_id: who.id,
  assignee_name: who.name,
  due_date: null as string | null,
  priority: 'medium',
  status: 'pending',
  completed_at: null,
  completion_notes: null,
  carried_from_id: null as string | null,
  carried_forward_at: null,
  created_at: created,
  updated_at: created,
});

const OLD_ITEM = {
  ...actionItem('ai-prev', PREV_MINUTES_ID, CARRIED_TEXT, KARA),
  due_date: `${dayKey(new Date(PREV_DAY.getTime() + 21 * DAY))}T00:00:00`,
  created_at: PREV_START,
  updated_at: PREV_START,
  minutes_title: `Minutes: ${PREV_TITLE}`,
  meeting_date: PREV_START,
};

const minutes = {
  id: MINUTES_ID,
  organization_id: ORG,
  title: `Minutes: ${TITLE}`,
  meeting_id: MEETING_ID,
  meeting_type: 'business',
  meeting_date: MEETING_START,
  location: PLACE,
  called_by: CALLED_BY,
  called_to_order_at: null as string | null,
  adjourned_at: null,
  attendees: [] as { user_id: string; name: string; role: null; status: string; present: boolean; note: null }[],
  attendance_listing: null,
  attendance_listing_effective: 'all',
  quorum_met: null as boolean | null,
  quorum_count: null as number | null,
  event_id: null,
  template_id: 'outline-business',
  sections: structuredClone(SECTIONS) as unknown[],
  published_document_id: null,
  status: 'draft',
  submitted_by: null,
  created_by: TEST_USER.id,
  created_at: created,
  updated_at: created,
  edit_version: 1,
  motions: [] as unknown[],
  action_items: [] as unknown[],
};

const state = {
  meetings: [] as unknown[],
  fromMeeting: [] as { path: string; template: string | null; body: unknown }[],
  puts: [] as unknown[],
  motions: [] as unknown[],
  items: [] as unknown[],
  carried: [] as { body: unknown; otherTypes: string | null }[],
};

const listed = () => (state.fromMeeting.length > 0 ? [...minutesList, newListItem()] : minutesList);
const newListItem = () =>
  listItem(MINUTES_ID, minutes.title, MEETING_ID, MEETING_START, 'draft', [
    minutes.motions.length,
    minutes.action_items.length,
    minutes.action_items.length,
  ]);

// Registered after signIn's fixtures, so these answer first for their URLs.
async function mock(page: Page) {
  await page.route(
    (url) => url.pathname === '/api/v1/meetings',
    (route) => {
      const req = route.request();
      if (req.method() === 'POST') {
        const body = req.postDataJSON() as Record<string, string | null>;
        state.meetings.push(body);
        const record = meetingRecord(MEETING_ID, body.title ?? '', MEETING_DAY, 'draft', 0, 'Alex Tester', created);
        meetings.unshift(record);
        return json(route, record, 201);
      }
      return json(route, { meetings, total: meetings.length, skip: 0, limit: 50 });
    }
  );
  await page.route('**/api/v1/meetings/stats/summary**', (route) => {
    const thisMonth = dayKey(zoneDay(0)).slice(0, 7);
    return json(route, {
      total_meetings: meetings.length,
      meetings_this_month: meetings.filter((m) => m.meeting_date.startsWith(thisMonth)).length,
      open_action_items: 0,
      pending_approval: 0,
    });
  });

  await page.route(
    (url) => url.pathname.startsWith('/api/v1/minutes-records'),
    async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      const path = url.pathname.replace('/api/v1/minutes-records', '');
      const method = req.method();
      const one = `/${MINUTES_ID}`;

      if (path === '' && method === 'GET') return json(route, listed());
      if (path === '/stats')
        return json(route, { total: listed().length, this_month: 0, open_action_items: 1, pending_approval: 0 });
      if (path === '/action-items/mine') return json(route, []);
      if (path === '/templates' && method === 'GET') {
        return json(route, [
          {
            id: 'outline-business',
            name: 'Monthly Business Meeting',
            meeting_type: 'business',
            is_default: true,
            section_count: SECTIONS.length,
            created_at: STAMP,
          },
        ]);
      }
      if (path === '/settings') {
        return json(route, { proxy_attendance: false, attendance_listing: 'all', quorum_counts_late: true });
      }
      if (path === '/action-item-assignees') return json(route, ROSTER);
      if (path === `/from-meeting/${MEETING_ID}` && method === 'POST') {
        state.fromMeeting.push({
          path: url.pathname,
          template: url.searchParams.get('template_id'),
          body: req.postDataJSON(),
        });
        return json(
          route,
          {
            id: MINUTES_ID,
            title: minutes.title,
            meeting_date: MEETING_START,
            meeting_id: MEETING_ID,
            status: 'draft',
          },
          201
        );
      }

      if (path === one && method === 'GET') return json(route, minutes);
      if (path === one && method === 'PUT') {
        const body = req.postDataJSON() as Record<string, unknown>;
        state.puts.push(body);
        const { expected_version: _version, attendees, ...rest } = body;
        Object.assign(minutes, rest);
        if (Array.isArray(attendees)) {
          minutes.attendees = (attendees as { status: string }[]).map((a) => ({
            ...(a as (typeof minutes.attendees)[number]),
            present: ['present', 'late', 'left_early'].includes(a.status),
          }));
        }
        minutes.edit_version += 1;
        return json(route, minutes);
      }
      if (path === `${one}/attendance-suggestions`) {
        return json(route, {
          source: 'roster',
          event_title: null,
          entries: ROSTER.map((m) => ({
            user_id: m.id,
            name: m.name,
            role: null,
            status: 'absent',
            present: false,
            note: null,
          })),
        });
      }
      if (path === `${one}/quorum`) {
        minutes.quorum_count = minutes.attendees.filter((a) => a.present).length;
        minutes.quorum_met = minutes.quorum_count >= 4;
        return json(route, { quorum_met: minutes.quorum_met, present: minutes.quorum_count });
      }
      if (path === `${one}/motions` && method === 'POST') {
        const body = req.postDataJSON() as Record<string, unknown>;
        state.motions.push(body);
        const motion = {
          id: 'mo-hose',
          minutes_id: MINUTES_ID,
          section_key: null,
          discussion_notes: null,
          acceptance: null,
          votes_abstain: null,
          votes_recused: null,
          threshold: null,
          roll_call: null,
          suggested_status: 'passed',
          election_id: null,
          created_at: created,
          updated_at: created,
          ...body,
        };
        minutes.motions.push(motion);
        return json(route, motion, 201);
      }
      if (path === `${one}/action-items` && method === 'POST') {
        const body = req.postDataJSON() as { assignee_id: string; due_date: string; priority: string };
        state.items.push(body);
        const item = {
          ...actionItem('ai-hose', MINUTES_ID, ACTION_TEXT, JOHN),
          due_date: `${body.due_date}T00:00:00`,
          priority: body.priority,
        };
        minutes.action_items.push(item);
        return json(route, item, 201);
      }
      if (path === `${one}/open-action-items`) return json(route, [OLD_ITEM]);
      if (path === `${one}/carry-forward` && method === 'POST') {
        state.carried.push({ body: req.postDataJSON(), otherTypes: url.searchParams.get('include_other_types') });
        const copy = { ...OLD_ITEM, id: 'ai-carried', minutes_id: MINUTES_ID, carried_from_id: OLD_ITEM.id };
        const { minutes_title: _t, meeting_date: _d, ...item } = copy;
        minutes.action_items.push(item);
        return json(route, [item]);
      }
      for (const sub of [
        'suggestions',
        'closed-sessions',
        'election-results',
        'attachments',
        'importable-elections',
        'revisions',
      ]) {
        if (path === `${one}/${sub}`) return json(route, []);
      }
      return route.fallback();
    }
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 07-secretary-01-minutes', async ({ page }) => {
  test.setTimeout(600_000);
  if (process.env.VIDEO_DEBUG) {
    page.on('request', (r) => {
      if (r.url().includes('/api/v1/')) console.log('REQ', r.method(), r.url().replace(/^.*\/api\/v1/, ''));
    });
    page.on('console', (m) => {
      if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 300));
    });
  }
  await prepare(page);
  // What the secretary position grants, beside the fixture administrator's.
  await signIn(page, {
    permissions: [...TEST_USER.permissions, 'meetings.view', 'meetings.manage', 'minutes.view', 'minutes.manage'],
  });
  await mock(page);
  await page.goto('/minutes');

  const main = page.getByRole('main');
  await main.getByRole('heading', { name: PREV_TITLE }).waitFor({ timeout: 15_000 });
  await main.getByRole('link', { name: new RegExp(`Minutes: ${PREV_TITLE}`) }).waitFor();
  await settle(page);

  const recordDialog = page.getByRole('dialog', { name: 'Record Meeting Minutes' });

  await recordShots(page, '07-secretary-01-minutes', async (shot) => {
    await shot('intro', async () => {
      await page.waitForTimeout(1500);
      await centre(page, main.getByRole('heading', { name: PREV_TITLE }));
    });

    await shot('record', async () => {
      await tap(page, main.getByRole('button', { name: 'Record Minutes' }));
      await recordDialog.waitFor();
      const title = recordDialog.getByRole('textbox', { name: 'Meeting Title' });
      await tap(page, title);
      await title.pressSequentially(TITLE, { delay: 40 });
      await choose(page, recordDialog.getByRole('combobox', { name: 'Meeting Type' }), 'business');
      const calledBy = recordDialog.getByRole('textbox', { name: 'Called By' });
      await tap(page, calledBy);
      await calledBy.pressSequentially(CALLED_BY, { delay: 40 });
      const date = recordDialog.getByLabel('Meeting Date');
      await tap(page, date);
      await date.fill(dayKey(MEETING_DAY));
      // The hour select carries the picker's own name, not the field label.
      await choose(page, recordDialog.getByRole('combobox', { name: 'Time hour' }), '7');
      await choose(page, recordDialog.getByRole('combobox', { name: 'Time minute' }), '00');
      await choose(page, recordDialog.getByRole('combobox', { name: 'Time AM/PM' }), 'PM');
      const place = recordDialog.getByRole('textbox', { name: 'Location' });
      await tap(page, place);
      await place.pressSequentially(PLACE, { delay: 40 });
    });

    await shot('open', async () => {
      await tap(page, recordDialog.getByRole('button', { name: 'Start Recording' }));
      await recordDialog.waitFor({ state: 'detached' });
      expect(state.meetings).toEqual([
        {
          title: TITLE,
          meeting_type: 'business',
          meeting_date: dayKey(MEETING_DAY),
          start_time: '19:00:00',
          location: PLACE,
          called_by: CALLED_BY,
          notes: null,
        },
      ]);
      const card = main.getByRole('heading', { name: TITLE, exact: true });
      await card.waitFor();
      await centre(page, card);
      await page.waitForTimeout(1500);
      await tap(page, main.getByRole('button', { name: `Create minutes from ${TITLE}` }));
      await page.waitForURL(`**/minutes/${MINUTES_ID}`);
      await main.getByRole('heading', { name: 'Meeting Sections' }).waitFor();
      expect(state.fromMeeting).toEqual([
        { path: `/api/v1/minutes-records/from-meeting/${MEETING_ID}`, template: null, body: null },
      ]);
      await settle(page);
    });

    const attendance = main.getByRole('heading', { name: /^Attendance/ });
    await shot('roll', async () => {
      await centre(page, attendance);
      await tap(page, main.getByRole('button', { name: 'Take roll call' }));
      await tap(page, main.getByRole('button', { name: 'Suggest from event or members' }));
      await main.getByRole('combobox', { name: 'Attendance for Taylor Quinn' }).waitFor();
      await page.waitForTimeout(1200);
      await tap(page, main.getByRole('button', { name: 'Mark all members present' }));
      await expect(main.getByRole('combobox', { name: 'Attendance for Pat Delgado' })).toHaveValue('present');
    });

    await shot('absent', async () => {
      await choose(page, main.getByRole('combobox', { name: 'Attendance for Pat Delgado' }), 'excused');
      await choose(page, main.getByRole('combobox', { name: 'Attendance for Taylor Quinn' }), 'absent');
      await tap(page, main.getByRole('button', { name: 'Save attendance' }));
      await page.getByText('Attendance saved').first().waitFor();
      expect(state.puts).toEqual([
        {
          attendees: ROSTER.map((m) => ({
            user_id: m.id,
            name: m.name,
            role: null,
            status: ROLL[m.id] ?? 'present',
            note: null,
          })),
        },
      ]);
      await main.getByText('5 present · 1 excused · 1 absent').waitFor();
      await centre(page, attendance);
    });

    await shot('order', async () => {
      await centre(page, main.getByRole('heading', { name: 'New Business', exact: true }));
      await page.waitForTimeout(1800);
      const callToOrder = main.getByRole('heading', { name: /^Call to Order/ });
      await centre(page, callToOrder);
      await tap(page, main.getByRole('button', { name: /^Use scheduled time/ }));
      await main.getByText('Called to order at 7:00 PM').waitFor();
      expect(state.puts.slice(1)).toEqual([{ called_to_order_at: MEETING_START }]);
    });

    await shot('write', async () => {
      const edit = main.getByRole('button', { name: 'Edit New Business' });
      await centre(page, edit);
      await tap(page, edit);
      const editor = main.getByRole('textbox', { name: 'New Business content' });
      const tools = main.getByRole('toolbar', { name: 'Formatting for New Business content' });
      await centre(page, editor);
      await tap(page, editor);
      page.on('console', (m) => console.log('PAGE', m.text()));
      await page.evaluate(() => {
        const ed = document.querySelector('#section-edit-new_business');
        if (!ed) return;
        ed.addEventListener('blur', () => console.log('BLUR', performance.now(), ed.isConnected));
        ed.addEventListener('focus', () => console.log('FOCUS', performance.now()));
        document.addEventListener('keydown', (e) =>
          console.log('KEY', e.key, (e.target as HTMLElement).tagName, (e.target as HTMLElement).id, ed.isConnected)
        );
        new MutationObserver((recs) => {
          for (const r of recs)
            for (const n of Array.from(r.removedNodes)) if (n.contains(ed)) console.log('REMOVED', performance.now());
        }).observe(document.body, { childList: true, subtree: true });
      });
      await tap(page, tools.getByRole('button', { name: 'Bold' }));
      await page.keyboard.type(BOLD_LEAD, { delay: 45 });
      await tap(page, tools.getByRole('button', { name: 'Bold' }));
      await page.keyboard.type(LEAD_REST, { delay: 35 });
      await page.keyboard.press('Enter');
      await tap(page, tools.getByRole('button', { name: 'Bulleted list' }));
      await page.keyboard.type(BULLETS[0] ?? '', { delay: 40 });
      await page.keyboard.press('Enter');
      await page.keyboard.type(BULLETS[1] ?? '', { delay: 40 });
      await tap(page, main.getByRole('button', { name: 'Save', exact: true }));
      await page.getByText('Section saved').first().waitFor();
      expect(state.puts.slice(2)).toEqual([
        {
          sections: SECTIONS.map((s) =>
            s.key === 'new_business' ? { ...s, content: NEW_BUSINESS_HTML, format: 'html' } : s
          ),
          expected_version: 3,
        },
      ]);
      await main.getByText(BULLETS[1] ?? '').waitFor();
    });

    const motionForm = main.getByRole('form', { name: 'Add motion' });
    await shot('motion', async () => {
      const panel = main.getByRole('button', { name: 'Motions (0)' });
      await centre(page, panel);
      await tap(page, panel);
      await tap(page, main.getByRole('button', { name: 'Add Motion', exact: true }));
      const text = motionForm.getByRole('textbox', { name: 'Motion text' });
      await tap(page, text);
      await text.pressSequentially(MOTION_TEXT, { delay: 35 });
      await choose(page, motionForm.getByRole('combobox', { name: 'Moved by' }), JOHN.name);
      await choose(page, motionForm.getByRole('combobox', { name: 'Seconded by' }), 'Riley Park');
      await choose(page, motionForm.getByRole('combobox', { name: 'Motion status' }), 'passed');
      const votesFor = motionForm.getByRole('spinbutton', { name: 'For', exact: true });
      await centre(page, votesFor);
      await tap(page, votesFor);
      await votesFor.fill('4');
      const against = motionForm.getByRole('spinbutton', { name: 'Against', exact: true });
      await tap(page, against);
      await against.fill('1');
      await tap(page, motionForm.getByRole('button', { name: 'Add Motion' }));
      await page.getByText('Motion added').first().waitFor();
      expect(state.motions).toEqual([
        {
          motion_text: MOTION_TEXT,
          moved_by: JOHN.name,
          seconded_by: 'Riley Park',
          status: 'passed',
          votes_for: 4,
          votes_against: 1,
          order: 0,
        },
      ]);
      await main.getByText(`Moved by: ${JOHN.name}`).waitFor();
    });

    const actionForm = main.getByRole('form', { name: 'Add action item' });
    await shot('action', async () => {
      const panel = main.getByRole('button', { name: 'Action Items (0)' });
      await centre(page, panel);
      await tap(page, panel);
      await tap(page, main.getByRole('button', { name: 'Add Action Item', exact: true }));
      const text = actionForm.getByRole('textbox', { name: 'Action item description' });
      await centre(page, text);
      await tap(page, text);
      await text.pressSequentially(ACTION_TEXT, { delay: 35 });
      const assignee = actionForm.getByRole('combobox', { name: 'Assignee' });
      await expect(assignee).toBeEnabled();
      await choose(page, assignee, JOHN.id);
      const due = actionForm.getByLabel('Due date');
      await tap(page, due);
      await due.fill(DUE);
      await choose(page, actionForm.getByRole('combobox', { name: 'Priority' }), 'high');
      await tap(page, actionForm.getByRole('button', { name: 'Add Action Item' }));
      await page.getByText('Action item added').first().waitFor();
      expect(state.items).toEqual([
        { description: ACTION_TEXT, assignee_id: JOHN.id, due_date: DUE, priority: 'high' },
      ]);
      await main.getByText(`Assigned to: ${JOHN.name}`).waitFor();
    });

    const carry = page.getByRole('dialog', { name: 'Carry action items forward' });
    await shot('carry', async () => {
      await tap(page, main.getByRole('button', { name: 'Carry forward open items' }));
      const old = carry.getByRole('checkbox', { name: new RegExp(CARRIED_TEXT) });
      await old.waitFor();
      await page.waitForTimeout(1500);
      await tap(page, old);
      await expect(old).toBeChecked();
      await tap(page, carry.getByRole('button', { name: 'Carry forward (1)' }));
      await page.getByText('Carried 1 action item forward').first().waitFor();
      expect(state.carried).toEqual([{ body: { item_ids: [OLD_ITEM.id] }, otherTypes: 'false' }]);
      await carry.waitFor({ state: 'detached' });
      await main.getByText(`Assigned to: ${KARA.name}`).waitFor();
    });

    await shot('tracked', async () => {
      await centre(page, main.getByRole('button', { name: 'Action Items (2)' }));
      await page.waitForTimeout(1000);
    });
  });
});
