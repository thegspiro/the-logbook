import { expect, test } from '@playwright/test';
import { json, signIn, TEST_USER } from './helpers';

const PERMISSIONS = [...TEST_USER.permissions, 'scheduling.view', 'scheduling.manage'];

const MEMBER_HOURS_REPORT = {
  members: [
    {
      user_id: 'member-1',
      email: 'delia.okonkwo@oakville.example.org',
      first_name: 'Delia',
      last_name: 'Okonkwo',
      shifts_attended: 4,
      worked_minutes: 2_880,
      worked_hours: 48,
      shifts_scheduled: 4,
      scheduled_minutes: 2_880,
      scheduled_hours: 48,
      external_shifts: 1,
      external_minutes: 720,
      external_hours: 12,
    },
  ],
  period_start: '2026-12-01',
  period_end: '2026-12-31',
  total_members: 1,
};

// The Show box under Shifts with other departments was 10rem wide, which cut
// "Awaiting approval" off at "Awaiting appro" on every screen: the one choice
// an officer working the approval queue picks.
test.describe('Scheduling reports — Shifts with other departments filter', () => {
  for (const viewport of [
    { name: 'iPhone 390x844', width: 390, height: 844 },
    { name: 'Laptop 1280x800', width: 1280, height: 800 },
  ]) {
    test(`every Show choice fits its box — ${viewport.name}`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await signIn(page, { permissions: PERMISSIONS });
      await page.route('**/api/v1/scheduling/reports/member-hours**', (route) => {
        void route.fulfill(json(MEMBER_HOURS_REPORT));
      });
      await page.route('**/api/v1/scheduling/external-hours?**', (route) => {
        void route.fulfill(json({ items: [], total: 0 }));
      });
      await page.goto('/scheduling/admin/reports');

      const select = page.getByLabel('Show', { exact: true });
      await select.waitFor();
      const { widest, room } = await select.evaluate((el: HTMLSelectElement) => {
        const style = getComputedStyle(el);
        const context = document.createElement('canvas').getContext('2d');
        if (!context) return { widest: Number.POSITIVE_INFINITY, room: 0 };
        context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
        const widths = Array.from(el.options, (option) => context.measureText(option.text).width);
        return {
          widest: Math.max(...widths),
          room: el.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight),
        };
      });
      expect(widest, 'the widest Show choice, against the room its box gives the text').toBeLessThanOrEqual(room);
    });
  }
});
