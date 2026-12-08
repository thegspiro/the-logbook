import { expect, test, type Page } from '@playwright/test';
import type { SelfReportConfig, TrainingSubmission } from '../types/training';
import { json, signIn, TEST_USER } from './helpers';

test('a member reports training and sees its approval by an officer', async ({ page, isMobile }) => {
  const course = 'Pediatric CPR Refresher';
  const description = 'Practiced infant CPR and the use of pediatric AED pads.';
  const officerNote = 'Course verified against the provider roster.';
  const date = '2026-03-18';
  const timestamp = `${date}T15:00:00Z`;
  const config: SelfReportConfig = {
    id: 'training-config',
    organization_id: 'org-1',
    require_approval: true,
    approval_deadline_days: 14,
    notify_officer_on_submit: true,
    notify_member_on_decision: true,
    field_config: { instructor: { visible: true, required: false, label: 'Instructor' } },
    created_at: timestamp,
    updated_at: timestamp,
  };
  let submission: TrainingSubmission | undefined;
  const officerId = 'training-officer';
  const signInForTraining = async (actor: Page, permissions: string[]) => {
    await signIn(actor, { permissions });
    await actor.route('**/api/v1/organization/modules', (route) =>
      route.fulfill(json({ configured: true, enabled_modules: ['training'], module_settings: {} }))
    );
  };

  await signInForTraining(page, ['training.view']);
  await page.route('**/api/v1/training/submissions/config', (route) => route.fulfill(json(config)));
  await page.route('**/api/v1/training/submissions/my**', (route) =>
    route.fulfill(json(submission ? [submission] : []))
  );
  await page.route('**/api/v1/training/submissions', (route) => {
    const request = route.request();
    if (request.method() !== 'POST') return route.fallback();
    expect(request.postDataJSON()).toMatchObject({
      course_name: course,
      completion_date: date,
      start_time: '09:30',
      training_type: 'continuing_education',
      description,
      hours_completed: 1,
    });
    expect(submission).toBeUndefined();
    submission = {
      id: 'member-training-submission',
      organization_id: 'org-1',
      submitted_by: TEST_USER.id,
      course_name: course,
      training_type: 'continuing_education',
      description,
      completion_date: date,
      hours_completed: 1,
      status: 'pending_review',
      submitted_at: timestamp,
      updated_at: timestamp,
    };
    return route.fulfill(json(submission, 201));
  });

  await page.goto('/training/submit');
  const form = page.locator('#main-content');
  await form.getByLabel(/Course or class name/).fill(course);
  await form.getByLabel(/^Date/).fill(date);
  await form.getByLabel(/Start time/).fill('09:30');
  await form.getByRole('button', { name: '1h', exact: true }).click();
  await form.getByLabel('What it covered').fill(description);
  await form.getByRole('button', { name: isMobile ? 'Submit' : 'Submit Training', exact: true }).click();
  await expect(form.getByText('Training Submitted', { exact: true })).toBeVisible();
  await expect(form.getByText('Sent to the training officer for review.')).toBeVisible();

  const officer = await page.context().newPage();
  await signInForTraining(officer, ['training.view', 'training.manage']);
  await officer.route('**/api/v1/auth/me', (route) =>
    route.fulfill(
      json({ ...TEST_USER, id: officerId, first_name: 'Taylor', permissions: ['training.view', 'training.manage'] })
    )
  );
  await officer.route('**/api/v1/training/submissions/config', (route) => route.fulfill(json(config)));
  await officer.route('**/api/v1/training/submissions/pending', (route) =>
    route.fulfill(json(submission?.status === 'pending_review' ? [submission] : []))
  );
  await officer.route('**/api/v1/training/submissions/pending/count', (route) =>
    route.fulfill(json({ pending_count: submission?.status === 'pending_review' ? 1 : 0 }))
  );
  await officer.route('**/api/v1/training/submissions/member-training-submission/review', (route) => {
    expect(route.request().method()).toBe('POST');
    expect(route.request().postDataJSON()).toMatchObject({ action: 'approve', reviewer_notes: officerNote });
    if (submission?.status !== 'pending_review') {
      return route.fulfill(json({ detail: 'No pending submission to approve' }, 409));
    }
    submission = { ...submission, status: 'approved', reviewed_by: officerId, reviewer_notes: officerNote };
    return route.fulfill(json(submission));
  });
  await officer.goto('/training/admin?page=records&tab=submissions');
  const pending = officer.getByRole('button', { name: new RegExp(course) });
  await expect(pending.getByText('Pending Review', { exact: true })).toBeVisible();
  await pending.click();
  await officer.getByLabel('Notes for the member').fill(officerNote);
  await officer.getByRole('button', { name: 'Confirm Approval' }).click();
  await expect(officer.getByText('All caught up!', { exact: true })).toBeVisible();

  await page.reload();
  const row = form.getByRole('listitem').filter({ has: page.getByText(course, { exact: true }) });
  await expect(row.getByText('Approved', { exact: true })).toBeVisible();
});
