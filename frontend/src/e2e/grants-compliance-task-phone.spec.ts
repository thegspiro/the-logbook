import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { json, signIn } from './helpers';

/**
 * A grant's Compliance & Follow-Up tab, on a phone, as a fundraising manager
 * sees it.
 *
 * Each task card puts its title beside the status picker and delete button.
 * While a task is open the Mark Complete button makes that cluster too wide to
 * share the row, so it wraps below. Once the task is completed the button goes,
 * the cluster fits, and the title column was squeezed to a word a line.
 */

const APP = '00000000-0000-4000-8000-0000000000a1';
const TASK = '00000000-0000-4000-8000-0000000000a2';

const application = {
  id: APP,
  organizationId: 'org-1',
  opportunityId: null,
  grantProgramName: 'Station Generator Grant',
  grantAgency: 'Riverbend Community Foundation',
  applicationStatus: 'awarded',
  amountRequested: '36000.00',
  amountAwarded: '36000.00',
  matchAmount: null,
  matchSource: null,
  applicationDeadline: null,
  submittedDate: null,
  awardDate: null,
  grantStartDate: null,
  grantEndDate: null,
  projectDescription: null,
  narrativeSummary: null,
  budgetSummary: null,
  keyContacts: null,
  federalAwardId: null,
  nfirsCompliant: null,
  performancePeriodMonths: null,
  reportingFrequency: null,
  nextReportDue: null,
  finalReportDue: null,
  assignedTo: null,
  priority: 'medium',
  linkedCampaignId: null,
  notes: null,
  createdBy: 'user-1',
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
  budgetItems: [],
  expenditures: [],
  complianceTasks: [
    {
      id: TASK,
      applicationId: APP,
      taskType: 'financial_report',
      title: 'Six-Month Financial Report',
      description: null,
      dueDate: '2027-01-11',
      status: 'completed',
      priority: 'high',
      reminderDaysBefore: 14,
      reportTemplate: null,
      submissionUrl: null,
      notes: null,
      completedDate: '2026-12-21',
      assignedTo: null,
      lastReminderSent: null,
      attachments: null,
      createdBy: 'user-1',
      createdAt: '2026-12-21T00:00:00Z',
      updatedAt: '2026-12-21T00:00:00Z',
    },
  ],
  grantNotes: [],
  allowedNextStatuses: ['active', 'closed'],
  totalExpended: '0.00',
  overspentBy: null,
};

const openTasks = async (page: Page) => {
  await signIn(page, { permissions: ['fundraising.view', 'fundraising.manage'] });
  // `signIn` installs a catch-all for /api/v1/**, and Playwright runs the most
  // recently registered matching route first, so this goes on after it.
  await page.route(`**/api/v1/grants/applications/${APP}`, (route) => route.fulfill(json(application)));
  await page.goto(`/grants/applications/${APP}`);
  await page.getByRole('button', { name: 'Compliance & Follow-Up', exact: true }).click();
};

test.describe('compliance task card on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("keeps a completed task's title readable beside its controls", async ({ page }) => {
    await openTasks(page);

    const title = page.getByRole('heading', { level: 4, name: 'Six-Month Financial Report' });
    await expect(page.getByRole('button', { name: 'Delete compliance task Six-Month Financial Report' })).toBeVisible();
    await expect(title).toBeVisible();
    const box = await title.boundingBox();
    // One line of text: the title is laid out at its own width, not squeezed
    // into a column a word wide.
    expect(box?.width ?? 0).toBeGreaterThan(120);
    expect(box?.height ?? 0).toBeLessThan(30);
  });
});
