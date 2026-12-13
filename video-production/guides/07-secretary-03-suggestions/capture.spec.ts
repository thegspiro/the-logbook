import { expect, test, type Page } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, ZONE, centre, choose, dayKey, prepare, recordShots, settle, tap, zoneDay } from '../../lib/recorder';
import { json } from '../10-pipelines-01-progress/pipeline';

/**
 * Secretary & Administrative Officer, Chapter 7 — "Suggestion Boxes", on a
 * landscape tablet: the officer's setup-and-triage path.
 *
 * Administration › Forms & Comms › Suggestion Boxes lists Oakville Fire
 * Department's three boxes: the seeded Compliance box (reviewed by the
 * Compliance Officer position, nobody holding it), Station concerns (always
 * anonymous, reviewed by the Secretary) and Apparatus wish list (always named,
 * one-way). The administrator presses New box and builds "Training ideas":
 * description, Submitter chooses, Allow follow-up, the Secretary position as
 * reviewer. Save box is asserted to POST every field the dialog owns, with no
 * watchers, no idea board and no questions. Editing Compliance shows the
 * Accepting submissions switch, and is cancelled unchanged.
 *
 * Then the reviewer's side, under Suggestions › Review (three open): an
 * anonymous Station concerns submission, dated to the day only, is set Under
 * review with an internal note (the PATCH is asserted to carry exactly the
 * disposition and the note, and no response, which was left blank), answered
 * in its follow-up thread (asserted: the reply body), and forwarded to the
 * Training Officer position (asserted: that one position, no members), which
 * then lists with its withdraw control. The signed-in user stands in for both
 * the administrator and the reviewer. Every name and number is invented, and
 * no screenshot is attached, so no file is ever fetched.
 */

const SCREEN = { width: 1180, height: 820 };
const NAME = 'Training ideas';
const DESCRIPTION = 'Ideas for drills, classes and training nights. Read by the Secretary.';
const NOTE = 'Checked the drill log. Three Tuesday drills cancelled in a row. Raise with the Training Officer.';
const REPLY = 'Thank you for raising this. We are looking into the drill schedule and will update you here.';

const daysAgo = (n: number) => `${dayKey(zoneDay(-n))}T12:00:00Z`;
const now = () => new Date().toISOString();

const POSITIONS = {
  chief: { id: 'pos-chief', name: 'Chief' },
  deputy: { id: 'pos-deputy', name: 'Deputy Chief' },
  compliance: { id: 'pos-compliance', name: 'Compliance Officer' },
  secretary: { id: 'pos-secretary', name: 'Secretary' },
  training: { id: 'pos-training', name: 'Training Officer' },
  safety: { id: 'pos-safety', name: 'Safety Officer' },
};
const MEMBERS = [
  { id: 'u-john', name: 'John Smith' },
  { id: 'u-kara', name: 'Kara Smithers' },
  { id: 'u-riley', name: 'Riley Park' },
  { id: 'u-avery', name: 'Avery Brooks' },
];
const OPTIONS = { positions: Object.values(POSITIONS), members: MEMBERS };

const option = (value: string, label: string) => ({ value, label, routeToBoxId: null });

/** The seeded Compliance box's two questions, as the admin view returns them. */
const COMPLIANCE_QUESTIONS = [
  {
    id: 'compliance_concern_type',
    label: 'What kind of concern is this?',
    helpText: null,
    type: 'radio',
    required: true,
    options: [
      option('policy', 'Policy or procedure'),
      option('safety', 'Safety'),
      option('training_record', 'Training record'),
      option('regulatory', 'Regulatory or legal'),
      option('other', 'Other'),
    ],
    conditionQuestionId: null,
    conditionOperator: null,
    conditionValue: null,
  },
  {
    id: 'compliance_immediate_risk',
    label: 'Is anyone at immediate risk?',
    helpText:
      'This box is not watched around the clock. If someone is in danger now, contact the officer on duty or emergency services directly.',
    type: 'radio',
    required: true,
    options: [option('yes', 'Yes'), option('no', 'No')],
    conditionQuestionId: 'compliance_concern_type',
    conditionOperator: 'equals',
    conditionValue: 'safety',
  },
];

const box = (
  id: string,
  name: string,
  description: string,
  anonymityMode: string,
  followUpEnabled: boolean,
  reviewerPositions: { id: string; name: string }[],
  submissionCount: number,
  intakeQuestions: unknown[] = []
) => ({
  id,
  name,
  description,
  anonymityMode,
  followUpEnabled,
  publicBoardEnabled: false,
  intakeQuestions,
  isActive: true,
  reviewerPositions,
  reviewerMembers: [],
  watcherPositions: [],
  watcherMembers: [],
  submissionCount,
  createdAt: daysAgo(80),
  updatedAt: daysAgo(80),
});

const COMPLIANCE = box(
  'box-compliance',
  'Compliance',
  'Report a compliance concern: a policy, safety, training-record or regulatory issue. Reviewed by the Compliance Officer.',
  'allowed',
  true,
  [POSITIONS.compliance],
  0,
  COMPLIANCE_QUESTIONS
);
const STATION = box(
  'box-station',
  'Station concerns',
  'Something at the station worrying you? No name is ever recorded. Read by the Secretary.',
  'required',
  true,
  [POSITIONS.secretary],
  7
);
const APPARATUS = box(
  'box-apparatus',
  'Apparatus wish list',
  'Equipment you would like on the trucks. Every request carries your name.',
  'disabled',
  false,
  [POSITIONS.secretary],
  4
);

const publicBox = ({ id, name, description, anonymityMode, followUpEnabled }: typeof STATION) => ({
  id,
  name,
  description,
  anonymityMode,
  followUpEnabled,
  publicBoardEnabled: false,
  intakeQuestions: [],
});

const summary = (
  id: string,
  from: typeof STATION,
  title: string,
  author: string | null,
  disposition: string,
  age: number,
  messageCount: number
) => ({
  id,
  boxId: from.id,
  boxName: from.name,
  title,
  isAnonymous: author === null,
  submitterName: author,
  disposition,
  messageCount,
  attachmentCount: 0,
  createdAt: daysAgo(age),
  timestampPrecision: author === null ? 'day' : 'exact',
});

const QUEUE = [
  summary('sg-drills', STATION, 'Night drills keep getting cancelled', null, 'new', 2, 1),
  summary('sg-camera', APPARATUS, 'Second thermal imaging camera for Engine 2', 'Kara Smithers', 'new', 4, 0),
  summary('sg-door', STATION, 'Bay door sticks on cold mornings', null, 'under_review', 9, 0),
];

const DRILLS = {
  id: 'sg-drills',
  boxId: STATION.id,
  boxName: STATION.name,
  title: 'Night drills keep getting cancelled',
  details:
    'Tuesday night drills have been called off at the last minute for three weeks running. New members on our shift are falling behind on their hours.',
  isAnonymous: true,
  submitterName: null,
  followUpEnabled: true,
  canFollowUp: true,
  disposition: 'new',
  internalNote: null,
  dispositionUpdatedByName: null,
  dispositionUpdatedAt: null,
  attachments: [],
  messages: [
    {
      id: 'msg-1',
      authorRole: 'submitter',
      authorName: null,
      isMine: false,
      body: 'It happened again last night.',
      createdAt: daysAgo(1),
      timestampPrecision: 'day',
    },
  ],
  createdAt: daysAgo(2),
  timestampPrecision: 'day',
  canForward: true,
  viaForward: false,
  forwards: [] as Record<string, unknown>[],
  timeline: [{ disposition: 'new', publicResponse: null, createdAt: daysAgo(2), timestampPrecision: 'day' }],
  boardEnabled: false,
  canPublish: false,
  publishedAt: null,
  publishedTitle: null,
  publishedSummary: null,
  voteCount: 0,
  intakeAnswers: [],
  routedFromBoxName: null,
};

const state = {
  boxes: [APPARATUS, COMPLIANCE, STATION] as Record<string, unknown>[],
  detail: DRILLS as Record<string, unknown>,
  created: [] as unknown[],
  updates: [] as unknown[],
  replies: [] as unknown[],
  forwards: [] as unknown[],
};

async function mock(page: Page) {
  const at =
    (p: string) =>
    (url: URL): boolean =>
      url.pathname === `/api/v1/suggestions${p}`;
  await page.route(at('/admin/reviewer-options'), (route) => json(route, OPTIONS));
  await page.route(at('/admin/boxes'), async (route) => {
    if (route.request().method() !== 'POST') return json(route, state.boxes);
    const body = route.request().postDataJSON() as Record<string, unknown>;
    state.created.push(body);
    const saved = {
      ...box('box-training', NAME, DESCRIPTION, 'allowed', true, [POSITIONS.secretary], 0),
      createdAt: now(),
      updatedAt: now(),
    };
    state.boxes = [...state.boxes, saved];
    return json(route, saved, 201);
  });
  await page.route(at('/boxes'), (route) => json(route, [APPARATUS, COMPLIANCE, STATION].map(publicBox)));
  await page.route(at('/review/summary'), (route) =>
    json(route, { isReviewer: true, openCount: 3, boxes: [APPARATUS, STATION].map(publicBox) })
  );
  await page.route(at('/review'), (route) => json(route, { items: QUEUE, total: QUEUE.length }));
  await page.route(at('/review/forward-options'), (route) => json(route, OPTIONS));
  await page.route(at('/review/sg-drills'), async (route) => {
    if (route.request().method() !== 'PATCH') return json(route, state.detail);
    const body = route.request().postDataJSON() as { disposition: string; internalNote: string };
    state.updates.push(body);
    state.detail = {
      ...state.detail,
      disposition: body.disposition,
      internalNote: body.internalNote,
      dispositionUpdatedByName: 'Alex Tester',
      dispositionUpdatedAt: now(),
      timeline: [
        ...DRILLS.timeline,
        { disposition: body.disposition, publicResponse: null, createdAt: daysAgo(0), timestampPrecision: 'day' },
      ],
    };
    return json(route, state.detail);
  });
  await page.route(at('/review/sg-drills/messages'), async (route) => {
    const body = route.request().postDataJSON() as { body: string };
    state.replies.push(body);
    state.detail = {
      ...state.detail,
      messages: [
        ...DRILLS.messages,
        {
          id: 'msg-2',
          authorRole: 'reviewer',
          authorName: 'Alex Tester',
          isMine: true,
          body: body.body,
          createdAt: now(),
          timestampPrecision: 'exact',
        },
      ],
    };
    return json(route, state.detail, 201);
  });
  await page.route(at('/review/sg-drills/forwards'), async (route) => {
    state.forwards.push(route.request().postDataJSON());
    state.detail = {
      ...state.detail,
      forwards: [
        {
          id: 'fw-1',
          kind: 'position',
          targetId: POSITIONS.training.id,
          name: POSITIONS.training.name,
          forwardedByName: 'Alex Tester',
          createdAt: now(),
        },
      ],
    };
    return json(route, state.detail, 201);
  });
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 07-secretary-03-suggestions', async ({ page }) => {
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
  await signIn(page, { permissions: [...TEST_USER.permissions, 'suggestions.manage'] });
  await mock(page);
  await page.goto('/communications/suggestion-boxes');

  const main = page.getByRole('main');
  const newBox = main.getByRole('button', { name: 'New box' });
  await newBox.waitFor({ timeout: 15_000 });
  await main.getByText('Station concerns', { exact: true }).waitFor();
  await settle(page);

  await recordShots(page, '07-secretary-03-suggestions', async (shot) => {
    await shot('boxes', async () => {
      await expect(main.getByRole('heading', { name: 'Suggestion Boxes' })).toBeVisible();
      await expect(main.getByText('Always anonymous · Follow-up allowed · 7 submissions')).toBeVisible();
    });
    await shot('permission', async () => {
      const station = main.getByRole('listitem').filter({ hasText: 'Station concerns' });
      await centre(page, station);
      await expect(station.getByText('Reviewers: Secretary')).toBeVisible();
    });

    const dialog = page.getByRole('dialog', { name: 'New suggestion box' });
    await shot('new', async () => {
      await tap(page, newBox);
      const name = dialog.getByRole('textbox', { name: 'Name', exact: true });
      await tap(page, name);
      await name.pressSequentially(NAME, { delay: 30 });
      const description = dialog.getByRole('textbox', { name: /^Description/ });
      await tap(page, description);
      await description.pressSequentially(DESCRIPTION, { delay: 20 });
    });
    await shot('anonymity', async () => {
      const anonymity = dialog.getByRole('combobox', { name: 'Anonymity' });
      await centre(page, anonymity);
      await choose(page, anonymity, 'allowed');
      await expect(anonymity.getByRole('option')).toHaveText(['Submitter chooses', 'Always anonymous', 'Always named']);
    });
    await shot('follow-up', async () => {
      const followUp = dialog.getByRole('checkbox', { name: /^Allow follow-up/ });
      await tap(page, followUp);
      await expect(followUp).toBeChecked();
    });
    await shot('reviewers', async () => {
      await centre(page, dialog.getByText('Only reviewers can read this box', { exact: false }));
      const secretary = dialog
        .getByRole('group', { name: 'Reviewer positions' })
        .getByRole('checkbox', { name: 'Secretary' });
      await tap(page, secretary);
      await expect(secretary).toBeChecked();
    });
    await shot('save', async () => {
      await tap(page, dialog.getByRole('button', { name: 'Save box' }));
      await expect.poll(() => state.created.length).toBe(1);
      expect(state.created[0]).toEqual({
        name: NAME,
        description: DESCRIPTION,
        anonymityMode: 'allowed',
        followUpEnabled: true,
        isActive: true,
        reviewerPositionIds: [POSITIONS.secretary.id],
        reviewerMemberIds: [],
        watcherPositionIds: [],
        watcherMemberIds: [],
        publicBoardEnabled: false,
        intakeQuestions: [],
      });
      await expect(dialog).toBeHidden();
      const compliance = main.getByRole('listitem').filter({ hasText: 'Reviewers: Compliance Officer' });
      await centre(page, compliance);
      await expect(main.getByText(NAME, { exact: true })).toBeVisible();
    });

    const edit = page.getByRole('dialog', { name: 'Edit suggestion box' });
    await shot(
      'compliance',
      async () => {
        await tap(page, main.getByRole('button', { name: 'Edit Compliance' }));
        const accepting = edit.getByRole('checkbox', { name: 'Accepting submissions' });
        await centre(page, accepting);
        await expect(accepting).toBeChecked();
        await expect(
          edit.getByRole('group', { name: 'Reviewer positions' }).getByRole('checkbox', { name: 'Compliance Officer' })
        ).toBeChecked();
      },
      async () => {
        // Nothing was changed, so Cancel closes without the discard question.
        await edit.getByRole('button', { name: 'Cancel' }).click();
        await expect(edit).toBeHidden();
        await page.goto('/suggestions');
        await page.getByRole('tab', { name: /^Review/ }).waitFor({ timeout: 15_000 });
        await settle(page);
      }
    );

    const queue = main.getByRole('list', { name: 'Submissions' });
    await shot('review', async () => {
      const reviewTab = page.getByRole('tab', { name: /^Review/ });
      await expect(reviewTab).toHaveText('Review3');
      await tap(page, reviewTab);
      await queue.getByRole('button', { name: /Night drills keep getting cancelled/ }).waitFor();
      await settle(page);
    });
    await shot('disposition', async () => {
      await tap(page, queue.getByRole('button', { name: /Night drills keep getting cancelled/ }));
      await expect(main.getByRole('heading', { name: 'Night drills keep getting cancelled' })).toBeVisible();
      const disposition = main.getByRole('combobox', { name: 'Disposition' });
      await centre(page, disposition);
      await choose(page, disposition, 'under_review');
      const note = main.getByRole('textbox', { name: /^Internal note/ });
      await tap(page, note);
      await note.pressSequentially(NOTE, { delay: 15 });
      await tap(page, main.getByRole('button', { name: 'Save', exact: true }));
      await expect.poll(() => state.updates.length).toBe(1);
      // The response to the submitter was left blank, so it is not sent.
      expect(state.updates[0]).toEqual({ disposition: 'under_review', internalNote: NOTE });
      await expect(main.getByText('Last set by Alex Tester', { exact: false })).toBeVisible();
    });
    await shot('reply', async () => {
      const thread = main.getByRole('region', { name: 'Follow-up conversation' });
      await centre(page, thread);
      await expect(thread.getByText('Anonymous submitter', { exact: false })).toBeVisible();
      const reply = thread.getByRole('textbox', { name: 'Reply' });
      await tap(page, reply);
      await reply.pressSequentially(REPLY, { delay: 15 });
      await tap(page, thread.getByRole('button', { name: 'Send reply' }));
      await expect.poll(() => state.replies.length).toBe(1);
      expect(state.replies[0]).toEqual({ body: REPLY });
      await expect(thread.getByText(REPLY)).toBeVisible();
    });
    await shot('forward', async () => {
      const forwarded = main.getByRole('region', { name: 'Forwarded to' });
      await centre(page, forwarded);
      await tap(page, forwarded.getByRole('button', { name: 'Forward', exact: true }));
      const modal = page.getByRole('dialog', { name: 'Forward for review' });
      await expect(modal.getByText('The submitter stays anonymous.', { exact: false })).toBeVisible();
      const training = modal
        .getByRole('group', { name: 'Positions', exact: true })
        .getByRole('checkbox', { name: 'Training Officer' });
      await tap(page, training);
      await tap(page, modal.getByRole('button', { name: 'Forward', exact: true }));
      await expect.poll(() => state.forwards.length).toBe(1);
      expect(state.forwards[0]).toEqual({ positionIds: [POSITIONS.training.id], memberIds: [] });
      await expect(modal).toBeHidden();
      await expect(forwarded.getByRole('button', { name: 'Withdraw forward to Training Officer' })).toBeVisible();
    });
  });
});
