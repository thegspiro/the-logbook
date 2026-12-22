import { expect, test, type Page } from '@playwright/test';

import { SCALE, ZONE, centre, choose, offCamera, recordShots, settle, tap } from '../../lib/recorder';
import {
  BAY,
  CASEY,
  DREW,
  Department,
  JAMIE,
  JORDAN,
  MEMBER_GRANTS,
  ORG,
  RILEY,
  SAM,
  TAYLOR,
  VIEW,
  day,
  going,
  iso,
  json,
  nameOf,
  nextWeekday,
  on,
  openEvent,
  scene,
  toast,
  type,
} from '../19-events-01-job/department';

/**
 * Event Manager Guide, Episode 15: "Can't Make It? How Waivers Work", on a
 * landscape tablet.
 *
 * Jordan cannot make Thursday's drill, which counts toward attendance. Casey,
 * the training officer, turns session waivers on and sets the rules; Jordan
 * answers Not Going and asks to be excused in the same form; Casey opens the
 * request from Waiver Requests and approves it; Jordan's page says excused.
 * Last, one waiver for a member who is out for months, on Members' Waivers
 * page. Every write is asserted, and answered as attendance_waiver_service.py
 * and member_leave_service.py answer it.
 *
 * The hook is filmed with waivers already on, so its card offers the request;
 * the settings are then shown as they were before that.
 */

const ID = '19-events-15-waivers';
const NOW = on(0, 10);
const THURSDAY = nextWeekday(4, 3);
const YEAR = day(THURSDAY).slice(0, 4);
const drill = scene('evt-ladder', 'Hose and Ladder Drill', 'training', on(THURSDAY, 19), 2, {
  where: BAY,
  organizer: CASEY,
  rows: going(RILEY, SAM, DREW, JAMIE, TAYLOR),
  extra: { requires_rsvp: true, is_mandatory: true, counts_toward_attendance: true },
});
const dept = new Department(NOW, [drill]);
dept.as('member', JORDAN);

const OFFICER_GRANTS = [...MEMBER_GRANTS, 'training.manage', 'members.manage'];
const BASE = '/api/v1/training/waivers/requests';
const REQUEST_ID = 'waiver-1';
const CATEGORIES = ['Work', 'Illness', 'Family'];
const REASON = 'Covering a night shift at work.';
const CAPTAIN = 'pos-captain';
const POSITIONS = [
  { id: CAPTAIN, name: 'Captain' },
  { id: 'pos-lieutenant', name: 'Lieutenant' },
  { id: 'pos-chief', name: 'Fire Chief' },
  { id: 'pos-training', name: 'Training Officer' },
];

/** The policy as a department finds it: off, and a written explanation required. */
let policy: Record<string, unknown> = {
  enabled: false,
  deadline: 'before_start',
  cap: null,
  cap_period: 'calendar_year',
  categories: CATEGORIES,
  category_required: true,
  reason_text: 'required',
  attachment: 'off',
  attachment_retention_days: 365,
  approver_position_ids: [],
  cc_position_ids: [],
  chief_alternate_user_id: null,
};

interface Asked {
  category: string;
  reason: string;
  status: 'pending' | 'approved';
}
let asked: Asked | null = null;
const leaves: Record<string, unknown>[] = [];
const sent: { call: string; body: unknown }[] = [];

/** Jordan asks in the morning; Casey decides that afternoon. */
const ASKED = on(0, 10, 5);
const DECIDED = on(0, 16, 30);

const deciding = () => dept.me === CASEY;

function eligibility() {
  return {
    event_id: drill.id,
    allowed: !asked,
    refusal_code: asked ? 'already_requested' : null,
    refusal: asked ? 'You have already asked to be excused from this session.' : null,
    deadline: iso(drill.start),
    deadline_preset: 'before_start',
    session_date: day(THURSDAY),
    cap: 3,
    cap_period: 'calendar_year',
    cap_used: 1,
    cap_remaining: 2,
    on_leave: false,
    leave_notice: null,
    categories: CATEGORIES,
    category_required: true,
    reason_text: 'required',
    attachment: 'off',
    existing_request_id: asked ? REQUEST_ID : null,
    existing_request_status: asked?.status ?? null,
  };
}

/** AttendanceWaiverRequestResponse, worded for whoever is signed in. */
function waiver(r: Asked) {
  const pending = r.status === 'pending';
  const entry = (n: number, action: string, by: string, at: Date) => ({
    id: `act-${n}`,
    action,
    actor_id: null,
    actor_name: by,
    note: null,
    created_at: iso(at),
  });
  const cap = deciding() && pending;
  return {
    id: REQUEST_ID,
    organization_id: ORG,
    workflow: 'training_session',
    user_id: JORDAN.id,
    member_name: nameOf(JORDAN),
    event_id: drill.id,
    event_title: drill.title,
    event_start: iso(drill.start),
    session_date: day(THURSDAY),
    series_batch_id: null,
    status: r.status,
    category: r.category,
    reason: r.reason,
    submitted_at: iso(ASKED),
    decided_at: pending ? null : iso(DECIDED),
    decided_by: pending ? null : CASEY.id,
    decided_by_name: pending ? null : nameOf(CASEY),
    chief_override: false,
    // expires_at_for: the end of the seventh day after the session.
    expires_at: pending ? iso(on(THURSDAY + 8, 0)) : null,
    info_requested_at: null,
    reconfirm_requested_at: null,
    can_withdraw: pending && !deciding(),
    can_confirm: false,
    can_respond: false,
    can_request_info: pending && deciding(),
    can_decide: pending && deciding(),
    can_override: false,
    can_attach: false,
    can_remove_attachment: false,
    attachments: [],
    actions: [
      entry(1, 'submitted', nameOf(JORDAN), ASKED),
      ...(pending ? [] : [entry(2, 'approved', nameOf(CASEY), DECIDED)]),
    ],
    cap: cap ? 3 : null,
    cap_period: cap ? 'calendar_year' : null,
    cap_used: cap ? 1 : null,
    cap_remaining: cap ? 2 : null,
  };
}

/** Registered after the department's own routes, so these answer first. */
async function waiverRoutes(page: Page) {
  await page.route(
    (url) => url.pathname === BASE || url.pathname.startsWith(`${BASE}/`),
    async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      const sub = url.pathname.slice(BASE.length).replace(/^\//, '');
      const method = req.method();
      const body: unknown = method === 'GET' || !req.postData() ? null : req.postDataJSON();
      if (method !== 'GET') sent.push({ call: `${method} ${sub}`.trim(), body });
      const waiting = asked?.status === 'pending';

      if (sub === 'policy') {
        if (method === 'PUT') policy = body as Record<string, unknown>;
        return json(route, policy);
      }
      if (sub === 'policy/positions') return json(route, { positions: POSITIONS });
      if (sub === 'policy/alternate') return json(route, { members: [], alternate: null });
      if (sub === 'attention') return json(route, { decides: deciding(), pending: deciding() && waiting ? 1 : 0 });
      if (sub === 'eligibility') return json(route, eligibility());
      if (sub === '' && method === 'GET') {
        const wanted = url.searchParams.get('state') === 'pending' ? waiting : asked !== null && !waiting;
        return json(route, {
          items: asked && wanted ? [waiver(asked)] : [],
          total: wanted ? 1 : 0,
          skip: 0,
          limit: 50,
        });
      }
      if (sub === '' && method === 'POST') {
        const { category, reason } = body as { category: string; reason: string };
        asked = { category, reason, status: 'pending' };
        return json(route, waiver(asked), 201);
      }
      if (sub === REQUEST_ID && asked) return json(route, waiver(asked));
      if (sub === `${REQUEST_ID}/approve` && asked) {
        asked.status = 'approved';
        return json(route, waiver(asked));
      }
      return json(route, { detail: 'Not found' }, 404);
    }
  );
  await page.route(
    (url) => url.pathname === '/api/v1/users/leaves-of-absence',
    (route) => {
      if (route.request().method() === 'GET') return json(route, leaves);
      const body = route.request().postDataJSON() as Record<string, unknown>;
      sent.push({ call: 'POST leaves-of-absence', body });
      const made = {
        id: 'leave-1',
        organization_id: ORG,
        granted_by: CASEY.id,
        granted_at: iso(dept.now),
        active: true,
        linked_training_waiver_id: null,
        created_at: iso(dept.now),
        updated_at: iso(dept.now),
        ...body,
      };
      leaves.push(made);
      return json(route, made, 201);
    }
  );
  await page.route(
    (url) => url.pathname === '/api/v1/training/waivers',
    (route) => json(route, [])
  );
  await page.route('**/api/v1/training/requirements**', (route) => json(route, []));
}

/** Casey, who runs training and manages members. */
function asOfficer() {
  dept.as('member', CASEY);
  dept.grants = OFFICER_GRANTS;
}
function asJordan() {
  dept.as('member', JORDAN);
  dept.grants = null;
}

test.use({ viewport: VIEW, deviceScaleFactor: SCALE, timezoneId: ZONE });

test(`capture ${ID}`, async ({ page }) => {
  test.setTimeout(600_000);
  const main = page.getByRole('main');
  await dept.open(page, '/events');
  await waiverRoutes(page);
  await openEvent(page, drill);
  await main.getByRole('button', { name: 'Request to be excused' }).waitFor();

  await recordShots(page, ID, async (shot) => {
    await shot(
      'hook',
      async () => {
        await page.waitForTimeout(3500);
        const card = main.getByText(/^This session counts toward your attendance requirement\./);
        await centre(page, card);
      },
      async () => {
        asOfficer();
        await page.goto('/training/admin?page=settings&tab=session-waivers');
        await main.getByRole('checkbox', { name: /^Members may ask to be excused/ }).waitFor();
        await main.getByRole('checkbox', { name: 'Captain' }).first().waitFor();
        await settle(page);
      }
    );

    await shot('turn-on', async () => {
      await page.waitForTimeout(5500);
      const on = main.getByRole('checkbox', { name: /^Members may ask to be excused/ });
      await expect(on).not.toBeChecked();
      await tap(page, on);
      await expect(on).toBeChecked();
    });

    await shot(
      'rules',
      async () => {
        await centre(page, main.getByRole('radio', { name: 'Before the session starts' }));
        await page.waitForTimeout(700);
        await tap(page, main.getByRole('checkbox', { name: 'Limit how many waivers a member can have' }));
        await expect(main.getByLabel('Most waivers per member')).toHaveValue('3');
        await page.waitForTimeout(900);
        await tap(
          page,
          main.getByRole('group', { name: 'Positions that decide waiver requests' }).getByRole('checkbox', {
            name: 'Captain',
          })
        );
        await page.waitForTimeout(500);
        await tap(page, main.getByRole('button', { name: /^Save/ }));
        await toast(page, 'Waiver request settings saved').waitFor();
        expect(sent).toEqual([
          {
            call: 'PUT policy',
            body: expect.objectContaining({ enabled: true, cap: 3, approver_position_ids: [CAPTAIN] }) as unknown,
          },
        ]);
      },
      async () => {
        asJordan();
        await dept.at(page, ASKED);
        await openEvent(page, drill);
        await main.getByRole('button', { name: 'Request to be excused' }).waitFor();
      }
    );

    await shot(
      'ask',
      async () => {
        await tap(page, main.getByRole('button', { name: 'RSVP Now' }).first());
        const form = page.getByRole('dialog', { name: `RSVP for ${drill.title}` });
        await tap(page, form.getByRole('radio', { name: 'Not Going' }));
        const ask = form.getByRole('checkbox', { name: 'Ask to be excused from this session' });
        await expect(ask).toBeChecked();
        await expect(form.getByText(`You have used 1 of 3 waivers for ${YEAR} (2 left).`)).toBeVisible();
        await centre(page, ask);
        await page.waitForTimeout(600);
        await choose(page, form.getByLabel(/^Reason category/), 'Work');
        await type(page, form.getByLabel(/^Explanation/), REASON);
        await page.waitForTimeout(400);
        await tap(page, form.getByRole('button', { name: 'Submit RSVP' }));
        await expect(form).toBeHidden();
        expect(sent.at(-1)).toEqual({
          call: 'POST',
          body: { event_id: drill.id, category: 'Work', reason: REASON },
        });
        const waiting = main.getByText(/It is waiting for a decision\./);
        await waiting.waitFor();
        await centre(page, waiting);
      },
      async () => {
        asOfficer();
        await dept.at(page, DECIDED);
        await page.goto('/attendance-waivers');
        await main.getByRole('link', { name: new RegExp(nameOf(JORDAN)) }).waitFor();
        await settle(page);
      }
    );

    await shot('review', async () => {
      await page.waitForTimeout(3200);
      await tap(page, main.getByRole('link', { name: new RegExp(nameOf(JORDAN)) }));
      await main.getByRole('heading', { name: `${nameOf(JORDAN)} asks to be excused` }).waitFor();
      await expect(
        main.getByText(`${nameOf(JORDAN)} has had 1 of 3 waivers approved for ${YEAR} (2 left).`)
      ).toBeVisible();
      await page.waitForTimeout(4200);
      await centre(page, main.getByRole('heading', { name: 'Ask for more information' }));
    });

    await shot(
      'decide',
      async () => {
        await tap(page, main.getByRole('radio', { name: 'Approve' }));
        await page.waitForTimeout(2800);
        await centre(page, main.getByText('If nobody decides', { exact: true }));
        await page.waitForTimeout(3800);
        await tap(page, main.getByRole('button', { name: 'Record decision' }));
        const confirm = page.getByRole('dialog', { name: 'Approve this request?' });
        await confirm.waitFor();
        await page.waitForTimeout(500);
        await tap(page, confirm.getByRole('button', { name: 'Approve', exact: true }));
        await toast(page, 'Request approved').waitFor();
        expect(sent.at(-1)?.call).toBe(`POST ${REQUEST_ID}/approve`);
      },
      async () => {
        asJordan();
        await openEvent(page, drill);
        await main.getByText(/^You are excused from this session/).waitFor();
      }
    );

    await shot(
      'excused',
      async () => {
        await page.waitForTimeout(500);
        await centre(page, main.getByText(/^You are excused from this session/));
      },
      async () => {
        asOfficer();
        await page.goto('/members/admin/waivers?tab=create');
        await main.getByRole('heading', { name: 'Create New Waiver' }).waitFor();
        await settle(page);
      }
    );

    await shot('leave', async () => {
      await page.waitForTimeout(2600);
      await choose(page, main.getByLabel('Member', { exact: true }), SAM.id);
      await expect(main.getByRole('checkbox', { name: 'Training Requirements' })).toBeChecked();
      await expect(main.getByRole('checkbox', { name: 'Meeting Attendance & Shift Requirements' })).toBeChecked();
      const from = main.getByRole('textbox', { name: 'Start Date' });
      await tap(page, from);
      await from.fill(day(7));
      const until = main.getByRole('textbox', { name: 'End Date' });
      await tap(page, until);
      await until.fill(day(100));
      await page.waitForTimeout(600);
      await tap(page, main.getByRole('button', { name: 'Create Waiver' }).last());
      const done = main.getByText(`Waiver created for ${nameOf(SAM)}`);
      await done.waitFor();
      expect(sent.at(-1)).toEqual({
        call: 'POST leaves-of-absence',
        body: {
          user_id: SAM.id,
          leave_type: 'leave_of_absence',
          start_date: day(7),
          end_date: day(100),
          exempt_from_training_waiver: false,
        },
      });
      await offCamera(() => settle(page));
      await centre(page, done);
    });
  });
});
