import { expect } from '@playwright/test';

import { centre, choose, settle, tap } from '../../lib/recorder';
import { OFFICER, testingGuide } from '../../lib/testing';

/**
 * Knowledge and Skills Tests, Episode 6 — "Audit Day: Prove They're Qualified".
 *
 * One question about one driver, answered from the qualification, the training
 * record behind it and the skills tests since, then the same for everybody.
 */

testingGuide(
  '27-testing-06-audit-day',
  'audit day',
  OFFICER,
  '/members',
  async ({ page, shot, open, top, ring, beat, type, hub }) => {
    const heading = (name: string | RegExp) => page.getByRole('heading', { name }).first();
    const search = page.getByLabel('Search tests...');
    const admin = async (area: string, tab: string) => {
      await open(`/training/admin?page=${area}&tab=${tab}`);
      await page.waitForTimeout(500);
      await settle(page);
      await top(page.locator('[id^="training-admin-tabpanel-"]').filter({ visible: true }).first());
    };
    let history = '';

    await shot(
      'hook',
      () => beat(3),
      async () => {
        await page.getByRole('link', { name: 'Walt Brennan' }).filter({ visible: true }).first().click();
        await heading('Walt Brennan').waitFor();
        await settle(page);
      }
    );
    await shot('profile', async () => {
      await beat(3);
      await tap(
        page,
        page
          .getByRole('tablist', { name: 'Member profile sections' })
          .getByRole('tab', { name: 'Training', exact: true })
      );
      const card = heading('Qualifications');
      await card.waitFor();
      await settle(page);
      await centre(page, card);
      await ring(card.locator('xpath=../..'));
      await beat(9);
    });
    await shot(
      'record',
      async () => {
        const full = page.getByText('View Full History');
        await tap(page, full);
        await heading('Training History').waitFor();
        await settle(page);
        history = new URL(page.url()).pathname;
        await choose(page, page.getByLabel('Training period'), {
          label: 'All Time',
        });
        await settle(page);
        await type(page.getByLabel('Search courses...'), 'Pump');
        const row = page.getByRole('list', { name: 'Training records' }).getByRole('listitem').first();
        await centre(page, row);
        await ring(row);
        await beat(4);
        await ring(page.getByRole('button', { name: 'Files for Pump Operations' }));
      },
      async () => {
        await hub('tests', search);
      }
    );
    await shot('skills', async () => {
      await beat(4.5);
      await type(search, 'Brennan');
      await page.waitForTimeout(800);
      await settle(page);
    });
    await shot(
      'scorecard',
      async () => {
        await tap(page, page.getByText('Engine 1 Pump Panel').filter({ visible: true }).first());
        await settle(page);
        await beat(1.5);
        await page.mouse.wheel(0, 420);
        await beat(2);
      },
      async () => {
        await hub('tests', search);
        // The export follows the search, and the auditor asked about one member.
        await search.fill('Brennan');
        await expect(page.getByText(/Grace Tanaka/).filter({ visible: true })).toHaveCount(0);
        await settle(page);
      }
    );
    await shot(
      'export',
      async () => {
        await beat(1);
        await ring(search);
        await beat(2);
        const dates = page.locator('input[type="date"]');
        await ring(dates.first().locator('xpath=../..'));
        await beat(1.5);
        await ring(page.getByText('Export', { exact: true }).filter({ visible: true }).first().locator('xpath=..'));
      },
      async () => {
        await open(history);
        await choose(page, page.getByLabel('Training period'), {
          label: 'All Time',
        });
        await settle(page);
      }
    );
    await shot(
      'packet',
      async () => {
        await beat(4);
        await tap(page, page.getByLabel('Add signature lines to PDF'));
        await beat(0.5);
        await ring(page.getByRole('button', { name: 'Export PDF' }));
      },
      () => admin('dashboard', 'compliance')
    );
    await shot(
      'matrix',
      async () => {
        await beat(5.5);
        const ben = page.getByText('Harlow, Ben').filter({ visible: true }).first();
        await tap(page, ben);
        await settle(page);
        await ring(page.getByText('Annual Training Hours').filter({ visible: true }).first().locator('xpath=../..'));
      },
      () => admin('compliance', 'record-completeness')
    );
    await shot(
      'quality',
      () => beat(3),
      () => admin('compliance', 'annual-report')
    );
    await shot(
      'report',
      async () => {
        await beat(3);
        await ring(page.getByRole('button', { name: /Export CSV/ }).first());
      },
      () => open('/training/admin')
    );
    await shot('close', () => beat(3));
  }
);
