import { expect, test, type Page } from '@playwright/test';

import { SCALE, ZONE, centre, choose, recordShots, settle, tap } from '../../lib/recorder';
import {
  BAY,
  CASEY,
  DANA,
  DREW,
  Department,
  HALL,
  JAMIE,
  JORDAN,
  MEMBER_GRANTS,
  ORG,
  RILEY,
  SAM,
  VIEW,
  day,
  going,
  iso,
  json,
  nameOf,
  nextWeekday,
  on,
  scene,
  toast,
  type,
} from '../19-events-01-job/department';

/**
 * Event Manager Guide, Episode 16: "Need Months Off? How Leave Works", on a
 * landscape tablet.
 *
 * Sam needs about three months off. Casey, the captain, turns leave requests on
 * and picks who decides; Sam asks from Leave Requests; Casey approves it, which
 * records the leave; Sam's events during it say On leave; and two months in,
 * Sam ends it early. Every write is asserted, and answered as
 * leave_request_service.py answers it.
 *
 * The hook is filmed with requests already on, so Sam has the form to open; the
 * settings are then shown as a department finds them.
 */

const ID = '19-events-16-leave';
const NOW = on(0, 10);
const FIRST = 10;
const LAST = 100;
const RETURNS = 66;
const ASKED = on(0, 10, 5);
const DECIDED = on(0, 16, 30);

const soon = nextWeekday(4, 3);
const during = nextWeekday(4, FIRST + 1);
const meetingDay = nextWeekday(1, during + 1);
const drills = [
  scene('evt-ladder', 'Hose and Ladder Drill', 'training', on(soon, 19), 2, {
    where: BAY,
    organizer: CASEY,
    rows: going(RILEY, DREW, JAMIE, SAM),
    extra: { requires_rsvp: true, is_mandatory: true },
  }),
  scene('evt-pump', 'Pump Operations Drill', 'training', on(during, 19), 2, {
    where: BAY,
    organizer: CASEY,
    rows: going(RILEY, DREW, JORDAN),
    extra: { requires_rsvp: true, is_mandatory: true },
  }),
  scene('evt-meeting', 'Business Meeting', 'business_meeting', on(meetingDay, 19), 2, {
    where: HALL,
    rows: going(RILEY, JAMIE, DANA),
    extra: { requires_rsvp: true, is_mandatory: true },
  }),
];
const dept = new Department(NOW, drills);
dept.as('member', SAM);

const REQUESTS = '/api/v1/users/leave-requests';
const REQUEST_ID = 'leave-request-1';
const LEAVE_ID = 'leave-1';
const REASON = 'Looking after my father while he recovers.';
const CAPTAIN = 'pos-captain';
const POSITIONS = [
  { id: CAPTAIN, name: 'Captain', holder_count: 1 },
  { id: 'pos-chief', name: 'Fire Chief', holder_count: 1 },
  { id: 'pos-lieutenant', name: 'Lieutenant', holder_count: 2 },
  { id: 'pos-president', name: 'President', holder_count: 1 },
];

/** A department's leave settings before anybody touches them. */
const DEFAULTS = {
  end_reminder_days: 7,
  end_reminder_copy_officers: true,
  requests_enabled: false,
  request_approver_position_ids: [] as string[],
  request_decision_rule: 'any',
  request_escalation_days: 21,
};
let settings = { ...DEFAULTS, requests_enabled: true };

interface Asked {
  leave_type: string;
  start_date: string;
  end_date: string;
  reason: string;
  status: 'pending' | 'approved';
}
let asked: Asked | null = null;
let leaveEnds: string | null = null;
const sent: { call: string; body: unknown }[] = [];

const deciding = () => dept.me === CASEY;

/** LeaveRequestResponse, worded for whoever is signed in. */
function request(r: Asked) {
  const pending = r.status === 'pending';
  const { status, ...fields } = r;
  return {
    id: REQUEST_ID,
    user_id: SAM.id,
    member_name: nameOf(SAM),
    ...fields,
    status,
    decision_rule: 'any',
    created_at: iso(ASKED),
    decided_at: pending ? null : iso(DECIDED),
    decided_by_name: pending ? null : nameOf(CASEY),
    leave_id: pending ? null : LEAVE_ID,
    extends_leave: null,
    awaiting: null,
    proposal: null,
    messages: [],
    vote_round: 1,
    votes: pending
      ? []
      : [
          {
            voter_id: CASEY.id,
            voter_name: nameOf(CASEY),
            round: 1,
            vote: 'approve',
            on_behalf_of_name: null,
            note: null,
            created_at: iso(DECIDED),
          },
        ],
    approvals: pending ? 0 : 1,
    denials: 0,
    approver_count: 1,
    approvals_needed: 1,
    routed_to_chief: false,
    can_vote: pending && deciding(),
    can_ask: pending && deciding(),
    can_answer: false,
    can_respond_to_changes: false,
    my_vote: !pending && deciding() ? 'approve' : null,
  };
}

function myLeaves() {
  if (deciding() || asked?.status !== 'approved') return [];
  return [
    {
      id: LEAVE_ID,
      organization_id: ORG,
      user_id: SAM.id,
      leave_type: asked.leave_type,
      reason: asked.reason,
      start_date: asked.start_date,
      end_date: leaveEnds ?? asked.end_date,
      granted_by: CASEY.id,
      granted_at: iso(DECIDED),
      active: true,
      exempt_from_training_waiver: false,
      linked_training_waiver_id: 'waiver-1',
      created_at: iso(DECIDED),
      updated_at: iso(DECIDED),
    },
  ];
}

/** Registered after the department's own routes, so these answer first. */
async function leaveRoutes(page: Page) {
  await page.route(
    (url) => url.pathname.startsWith('/api/v1/users/leaves-of-absence/'),
    (route) => {
      const { pathname } = new URL(route.request().url());
      if (pathname.endsWith('/me')) return json(route, myLeaves());
      if (route.request().method() === 'PUT') {
        const body = route.request().postDataJSON() as typeof settings;
        sent.push({ call: 'PUT settings', body });
        settings = body;
      }
      return json(route, { ...settings, available_positions: POSITIONS });
    }
  );
  await page.route(
    (url) => url.pathname === REQUESTS || url.pathname.startsWith(`${REQUESTS}/`),
    (route) => {
      const req = route.request();
      const sub = new URL(req.url()).pathname.slice(REQUESTS.length).replace(/^\//, '');
      const method = req.method();
      const body: unknown = method === 'GET' || !req.postData() ? null : req.postDataJSON();
      if (method !== 'GET') sent.push({ call: `${method} ${sub}`.trim(), body });
      const waiting = asked?.status === 'pending';

      if (sub === 'config') return json(route, { requests_enabled: settings.requests_enabled });
      if (sub === 'summary') {
        return json(route, {
          requests_enabled: settings.requests_enabled,
          to_decide: deciding() && waiting ? 1 : 0,
          waiting_on_me: 0,
        });
      }
      if (sub === 'covers') {
        return json(route, { covers: [], approvers: [], stand_ins: [], suggested: [], today: day(0) });
      }
      if (sub === 'me') return json(route, asked && !deciding() ? [request(asked)] : []);
      if (sub === '' && method === 'GET') return json(route, asked && deciding() && waiting ? [request(asked)] : []);
      if (sub === '' && method === 'POST') {
        asked = { ...(body as Omit<Asked, 'status'>), status: 'pending' };
        return json(route, request(asked), 201);
      }
      if (sub === `${REQUEST_ID}/vote` && asked) {
        asked.status = 'approved';
        return json(route, request(asked));
      }
      if (sub === `my-leaves/${LEAVE_ID}/end-early` && asked) {
        leaveEnds = day(RETURNS - 1);
        return json(route, {
          leave_id: LEAVE_ID,
          start_date: asked.start_date,
          end_date: leaveEnds,
          previous_end_date: asked.end_date,
          first_day_back: (body as { first_day_back: string }).first_day_back,
        });
      }
      return json(route, { detail: 'Not found' }, 404);
    }
  );
}

/** Casey, who manages members and holds the position that decides. */
function asOfficer() {
  dept.as('member', CASEY);
  dept.grants = [...MEMBER_GRANTS, 'members.manage'];
}
function asSam() {
  dept.as('member', SAM);
  dept.grants = null;
}

test.use({ viewport: VIEW, deviceScaleFactor: SCALE, timezoneId: ZONE });

test(`capture ${ID}`, async ({ page }) => {
  test.setTimeout(600_000);
  const main = page.getByRole('main');
  const askForm = main.getByRole('region', { name: 'Ask for leave' });
  await dept.open(page, '/events');
  await leaveRoutes(page);
  await page.goto('/members/leave-requests');
  await askForm.waitFor();
  await settle(page);

  await recordShots(page, ID, async (shot) => {
    await shot(
      'hook',
      async () => {
        await page.waitForTimeout(6000);
        await centre(page, askForm.getByRole('button', { name: 'Send request' }));
      },
      async () => {
        settings = { ...DEFAULTS };
        asOfficer();
        await page.goto('/members/admin/settings/leave');
        await expect(main.getByRole('switch', { name: 'Members may ask for leave' })).toBeEnabled();
        await settle(page);
      }
    );

    await shot('turn-on', async () => {
      const allow = main.getByRole('switch', { name: 'Members may ask for leave' });
      await expect(allow).not.toBeChecked();
      await page.waitForTimeout(8500);
      await tap(page, allow);
      await expect(allow).toBeChecked();
      await main.getByRole('checkbox', { name: /^Captain/ }).waitFor();
    });

    await shot(
      'deciders',
      async () => {
        const captain = main.getByRole('checkbox', { name: /^Captain/ });
        await tap(page, captain);
        await expect(captain).toBeChecked();
        await page.waitForTimeout(700);
        await centre(page, main.getByRole('radio', { name: /^A majority of approvers/ }));
        await expect.poll(() => sent.length).toBe(2);
        expect(sent.at(-1)).toEqual({
          call: 'PUT settings',
          body: { ...DEFAULTS, requests_enabled: true, request_approver_position_ids: [CAPTAIN] },
        });
      },
      async () => {
        asSam();
        await dept.at(page, ASKED);
        await page.goto('/members/leave-requests');
        await askForm.waitFor();
        await settle(page);
      }
    );

    await shot(
      'ask',
      async () => {
        await page.waitForTimeout(700);
        await choose(page, askForm.getByLabel('Kind of leave'), 'personal');
        const first = askForm.getByLabel('First day');
        await tap(page, first);
        await first.fill(day(FIRST));
        const last = askForm.getByLabel('Last day', { exact: true });
        await tap(page, last);
        await last.fill(day(LAST));
        await page.waitForTimeout(2200);
        await type(page, askForm.getByLabel('Reason (optional)'), REASON);
        await page.waitForTimeout(1200);
        await tap(page, askForm.getByRole('button', { name: 'Send request' }));
        await toast(page, 'Your request was sent to the approvers.').waitFor();
        expect(sent.at(-1)).toEqual({
          call: 'POST',
          body: { leave_type: 'personal', start_date: day(FIRST), end_date: day(LAST), reason: REASON },
        });
        await centre(page, main.getByText('The first approver to answer decides.'));
      },
      async () => {
        asOfficer();
        await dept.at(page, DECIDED);
        await page.goto('/members/leave-requests');
        await main.getByText(nameOf(SAM), { exact: true }).waitFor();
        await settle(page);
      }
    );

    await shot(
      'decide',
      async () => {
        await page.waitForTimeout(3000);
        const question = main.getByRole('button', { name: 'Ask a question' });
        await centre(page, question);
        await expect(main.getByRole('button', { name: 'Approve with changes' })).toBeVisible();
        await page.waitForTimeout(3600);
        await tap(page, main.getByRole('button', { name: 'Approve', exact: true }));
        await toast(page, 'Approved. The leave is now recorded.').waitFor();
        expect(sent.at(-1)).toEqual({ call: `POST ${REQUEST_ID}/vote`, body: { vote: 'approve' } });
      },
      async () => {
        asSam();
        for (const e of drills.slice(1)) e.extra.user_on_leave = true;
        await page.goto('/events');
        await main.getByText('On leave').first().waitFor();
        await settle(page);
      }
    );

    await shot(
      'effect',
      async () => {
        await expect(main.getByText('On leave')).toHaveCount(2);
        await page.waitForTimeout(1500);
        await centre(page, main.getByText('On leave').last());
      },
      async () => {
        await dept.at(page, on(RETURNS - 6, 9));
        await page.goto('/members/leave-requests');
        await main.getByRole('button', { name: /back early/ }).waitFor();
        await settle(page);
      }
    );

    await shot('back', async () => {
      await page.waitForTimeout(2600);
      await tap(page, main.getByRole('button', { name: /back early/ }));
      const back = main.getByLabel('Your first day back');
      await tap(page, back);
      await back.fill(day(RETURNS));
      await page.waitForTimeout(500);
      await tap(page, main.getByRole('button', { name: 'End my leave' }));
      const confirm = page.getByRole('dialog', { name: 'End your leave early?' });
      await confirm.waitFor();
      await page.waitForTimeout(900);
      await tap(page, confirm.getByRole('button', { name: 'End my leave' }));
      await toast(page, /^Your leave now ends/).waitFor();
      expect(sent.at(-1)).toEqual({
        call: `POST my-leaves/${LEAVE_ID}/end-early`,
        body: { first_day_back: day(RETURNS) },
      });
    });
  });
});
