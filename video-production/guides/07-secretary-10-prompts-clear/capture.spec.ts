import { expect, test, type Page, type Route } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, ZONE, centre, dayKey, prepare, recordShots, settle, tap, zoneDay } from '../../lib/recorder';
import { json } from '../10-pipelines-01-progress/pipeline';

/**
 * Secretary & Administrative Guide, the COMMUNICATIONS insert — "When a
 * Prompt Clears Itself", on a landscape tablet.
 *
 * The officer's inbox holds two training-submission prompts, folded into one
 * stack, and an unrelated meeting reminder. They approve Kara Smithers'
 * submission in Submissions to Review (the review POST is asserted), and back
 * in the inbox only her prompt is gone. The mock archives prompts the way
 * archive_related_notifications does after a review: every in-app row in the
 * `training_submission` category whose metadata names that submission, and
 * nothing else. The subjects and messages are the backend's own wording
 * (TrainingSubmissionService._notify_reviewers, the event reminder task).
 * Every name is invented.
 */

const SCREEN = { width: 1180, height: 820 };
const ORG = 'org-demo';
const REVIEW_QUEUE_URL = '/training/admin?page=records&tab=submissions';

const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();
const hoursAgo = (n: number) => new Date(Date.now() - n * 3_600_000).toISOString();
const recent = (n: number) => dayKey(zoneDay(-n));
const shortDate = (key: string) =>
  new Date(`${key}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: '2-digit', year: 'numeric' });

function submission(id: string, who: string, name: string, course: string, type: string, age: number, hours: number) {
  return {
    id,
    organization_id: ORG,
    submitted_by: who,
    submitter_name: name,
    course_name: course,
    training_type: type,
    completion_date: recent(age),
    hours_completed: hours,
    credit_hours: hours,
    attachments: [],
    status: 'pending_review',
    submitted_at: daysAgo(age - 1),
    updated_at: daysAgo(age - 1),
  };
}

const KARA = submission('s-kara', 'u-kara', 'Kara Smithers', 'CPR and AED Recertification', 'certification', 3, 4);
const JOHN = submission(
  's-john',
  'u-john',
  'John Smith',
  'Hazardous Materials Operations Refresher',
  'refresher',
  5,
  8
);

/** _notify_reviewers' prompt for one submission. */
function prompt(s: typeof KARA, sentAt: string) {
  return {
    id: `ntf-${s.id}`,
    organization_id: ORG,
    rule_id: null,
    rule_name: null,
    recipient_id: TEST_USER.id,
    recipient_email: null,
    recipient_name: null,
    channel: 'in_app',
    category: 'training_submission',
    subject: `Training submission awaiting approval — ${s.submitter_name}`,
    message: `${s.submitter_name} submitted ${s.course_name} (${s.hours_completed}h, completed ${shortDate(s.completion_date)}) for review.`,
    sent_at: sentAt,
    delivered: true,
    read: false,
    read_at: null,
    pinned: false,
    error: null,
    action_url: REVIEW_QUEUE_URL,
    metadata: { submission_id: s.id, submitted_by: s.submitted_by } as Record<string, string>,
    expires_at: null,
    created_at: sentAt,
  };
}

const MEETING = {
  ...prompt(KARA, hoursAgo(30)),
  id: 'ntf-meeting',
  category: 'event_reminder',
  subject: 'Reminder: Monthly Business Meeting',
  message: 'Monthly Business Meeting starts Thursday at 7:00 PM at Station 1.',
  action_url: '/events/ev-meeting',
  metadata: { event_id: 'ev-meeting' } as Record<string, string>,
};

const state = {
  submissions: [KARA, JOHN],
  inbox: [prompt(KARA, hoursAgo(50)), MEETING, prompt(JOHN, hoursAgo(98))].sort((a, b) =>
    b.sent_at.localeCompare(a.sent_at)
  ),
  reviews: [] as { submission: string; body: Record<string, unknown> }[],
};

const pending = () => state.submissions.filter((s) => s.status === 'pending_review');

async function submissions(route: Route) {
  const request = route.request();
  const path = new URL(request.url()).pathname.replace(/^.*\/training\/submissions/, '');
  if (path === '/config')
    return json(route, {
      id: 'cfg-demo',
      organization_id: ORG,
      require_approval: true,
      auto_approve_under_hours: null,
      approval_deadline_days: 14,
      notify_officer_on_submit: true,
      notify_member_on_decision: true,
      field_config: {},
      max_hours_per_submission: null,
      member_instructions: null,
      attachment_retention_days: null,
      created_at: daysAgo(200),
      updated_at: daysAgo(30),
    });
  if (path === '/pending/count') return json(route, { pending_count: pending().length });
  if (path === '/pending') return json(route, pending());
  if (path === '/all') return json(route, state.submissions);
  const review = path.match(/^\/([^/]+)\/review$/);
  if (review && request.method() === 'POST') {
    const id = review[1] ?? '';
    const body = request.postDataJSON() as { action: string };
    state.reviews.push({ submission: id, body });
    const target = state.submissions.find((s) => s.id === id);
    if (!target) return json(route, { detail: 'Submission not found' }, 404);
    target.status = body.action === 'approve' ? 'approved' : 'rejected';
    // archive_related_notifications(org, "training_submission", "submission_id", id)
    state.inbox = state.inbox.filter((n) => !(n.category === 'training_submission' && n.metadata.submission_id === id));
    return json(route, target);
  }
  return json(route, { detail: `Not mocked: ${request.method()} ${path}` }, 404);
}

async function mock(page: Page) {
  await page.route('**/api/v1/admin-hub/training/summary**', (route) =>
    json(route, {
      moduleKey: 'training',
      generatedAt: new Date().toISOString(),
      timezone: ZONE,
      metrics: [
        { key: 'compliance_rate', label: 'Compliance', value: '88%', context: '37 of 42 members', fixed: false },
        { key: 'hours_this_quarter', label: 'Hours this quarter', value: '1,240', context: 'to date', fixed: false },
        { key: 'active_programs', label: 'Active programs', value: '3', context: 'open for enrollment', fixed: false },
        { key: 'needs_attention', label: 'Needs attention', value: '0', context: 'nothing waiting', fixed: true },
      ],
      attention: [],
    })
  );
  await page.route('**/api/v1/training/waivers/requests?**', (route) => json(route, { items: [], total: 0 }));
  await page.route(/\/api\/v1\/training\/submissions(\/|\?|$)/, submissions);
  await page.route('**/api/v1/notifications/my?**', (route) =>
    json(route, { logs: state.inbox, total: state.inbox.length, skip: 0, limit: 50, next_cursor: null })
  );
  await page.route('**/api/v1/notifications/my/unread-count**', (route) =>
    json(route, { unread_count: state.inbox.filter((n) => !n.read).length })
  );
  await page.route('**/api/v1/notifications/my/unread-by-category**', (route) => {
    const categories: Record<string, number> = {};
    for (const n of state.inbox) if (!n.read) categories[n.category] = (categories[n.category] ?? 0) + 1;
    return json(route, { categories });
  });
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 07-secretary-10-prompts-clear', async ({ page }) => {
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
  await signIn(page, { permissions: TEST_USER.permissions });
  await mock(page);

  const main = page.getByRole('main');
  const stack = main.getByRole('button', { name: /^2 training submissions awaiting approval/ });
  const karaPrompt = main.getByText('Training submission awaiting approval — Kara Smithers');
  const johnPrompt = main.getByText('Training submission awaiting approval — John Smith');
  const meeting = main.getByText('Reminder: Monthly Business Meeting');

  const openInbox = async () => {
    await page.goto('/notifications?tab=inbox');
    await meeting.waitFor({ timeout: 15_000 });
    await settle(page);
  };
  await openInbox();

  await recordShots(page, '07-secretary-10-prompts-clear', async (shot) => {
    await shot('inbox', async () => {
      await expect(stack).toBeVisible();
      await centre(page, stack);
      await page.waitForTimeout(2000);
    });
    await shot(
      'expand',
      async () => {
        await tap(page, stack);
        await expect(stack).toHaveAttribute('aria-expanded', 'true');
        await expect(karaPrompt).toBeVisible();
        await expect(johnPrompt).toBeVisible();
        await page.waitForTimeout(2500);
      },
      async () => {
        await page.goto(REVIEW_QUEUE_URL);
        await main.getByRole('button', { name: /^CPR and AED Recertification/ }).waitFor({ timeout: 15_000 });
        await settle(page);
      }
    );
    await shot(
      'approve',
      async () => {
        const header = main.getByRole('button', { name: /^CPR and AED Recertification/ });
        const card = main.locator('div.card').filter({ has: header });
        await centre(page, header);
        await tap(page, header);
        await tap(page, card.getByRole('button', { name: 'Approve', exact: true }));
        await tap(page, card.getByRole('button', { name: 'Confirm Approval' }));
        await expect.poll(() => state.reviews).toEqual([{ submission: 's-kara', body: { action: 'approve' } }]);
        await page.getByText('Submission approved').first().waitFor();
        await page.waitForTimeout(1200);
      },
      openInbox
    );
    await shot('after', async () => {
      await expect(stack).toHaveCount(0);
      await expect(karaPrompt).toHaveCount(0);
      await expect(johnPrompt).toBeVisible();
      await expect(meeting).toBeVisible();
      await centre(page, johnPrompt);
      await page.waitForTimeout(2500);
    });
    await shot('rule', async () => {
      await page.waitForTimeout(800);
    });
    await shot('email', async () => {
      await centre(page, meeting);
      await page.waitForTimeout(800);
    });
  });
});
