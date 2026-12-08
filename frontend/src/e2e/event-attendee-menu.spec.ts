import { expect, test } from '@playwright/test';
import { signIn, TEST_USER } from './helpers';

const event = {
  id: 'attendee-menu',
  organization_id: 'org-1',
  title: 'Monthly Business Meeting',
  event_type: 'business_meeting',
  location: 'Station 1',
  start_datetime: '2030-08-20T18:00:00Z',
  end_datetime: '2030-08-20T20:00:00Z',
  requires_rsvp: true,
  allowed_rsvp_statuses: ['going', 'not_going'],
  allow_guests: false,
  is_mandatory: false,
  send_reminders: false,
  is_cancelled: false,
  is_recurring: false,
  going_count: 1,
  created_at: '2026-08-20T10:00:00Z',
  updated_at: '2026-08-20T10:00:00Z',
};

const rsvp = {
  id: 'rsvp-1',
  event_id: event.id,
  user_id: 'member-1',
  status: 'going',
  guest_count: 0,
  responded_at: '2026-08-21T10:00:00Z',
  updated_at: '2026-08-21T10:00:00Z',
  checked_in: false,
  user_name: 'Jordan Avery',
  user_email: 'jordan.avery@example.org',
  dietary_restrictions: 'Nut allergy',
  accessibility_needs: 'Ramp access',
};

const stats = {
  event_id: event.id,
  total_rsvps: 1,
  going_count: 1,
  not_going_count: 0,
  maybe_count: 0,
  checked_in_count: 0,
  total_guests: 0,
};

const history = [
  {
    id: 'history-1',
    rsvp_id: rsvp.id,
    event_id: event.id,
    user_id: rsvp.user_id,
    old_status: null,
    new_status: 'going',
    changed_at: '2026-08-21T10:00:00Z',
    changed_by: null,
    is_automatic: false,
    user_name: rsvp.user_name,
    changer_name: null,
  },
];

// The last attendee's menu hangs below the Attendance card, over the RSVP
// Activity card. Both cards blur their backdrop, so each is a stacking context
// and the later one painted over the menu: only the email line showed, and the
// actions under it could not be reached.
test.describe('Event attendance — attendee actions menu', () => {
  for (const viewport of [
    { name: 'tablet 1024x768', width: 1024, height: 768 },
    { name: 'phone 390x844', width: 390, height: 844 },
  ]) {
    test(`every menu item is on top of the section below — ${viewport.name}`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await signIn(page, { permissions: TEST_USER.permissions });
      await page.route('**/api/v1/events/attendee-menu', (route) => route.fulfill({ json: event }));
      await page.route('**/api/v1/events/attendee-menu/rsvps**', (route) => route.fulfill({ json: [rsvp] }));
      await page.route('**/api/v1/events/attendee-menu/rsvp-history**', (route) => route.fulfill({ json: history }));
      await page.route('**/api/v1/events/attendee-menu/stats', (route) => route.fulfill({ json: stats }));
      await page.goto('/events/attendee-menu');

      await page.getByRole('tab', { name: /Attendance/ }).click();
      await expect(page.getByRole('button', { name: /RSVP Activity/ })).toBeVisible();
      await page.getByRole('button', { name: 'Actions for Jordan Avery' }).click();

      for (const item of [
        page.getByText(rsvp.user_email),
        page.getByText(rsvp.accessibility_needs),
        page.getByRole('button', { name: 'Edit Times' }),
        page.getByRole('button', { name: 'Remove' }),
      ]) {
        const onTop = await item.evaluate((el) => {
          // Centred, so the phone's fixed bottom bar is not what is on top, and
          // at once: the page scrolls smoothly by default.
          el.scrollIntoView({ block: 'center', behavior: 'instant' });
          const box = el.getBoundingClientRect();
          const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
          // A menu that opens past the edge of a phone is no more reachable
          // than one that is painted over.
          const onScreen = box.left >= 0 && box.right <= window.innerWidth;
          return onScreen && hit !== null && el.contains(hit);
        });
        expect(onTop).toBe(true);
      }
    });
  }

  // A row at the foot of a phone screen opened its menu behind the fixed
  // bottom bar, where its last actions could be seen but not tapped.
  test('a menu with no room below opens upward, clear of the bottom bar', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await signIn(page, { permissions: TEST_USER.permissions });
    const roster = Array.from({ length: 12 }, (_, i) => ({
      ...rsvp,
      id: `rsvp-${i}`,
      user_id: `member-${i}`,
      user_name: `Member ${i}`,
      user_email: `member${i}@example.org`,
    }));
    await page.route('**/api/v1/events/attendee-menu', (route) => route.fulfill({ json: event }));
    await page.route('**/api/v1/events/attendee-menu/rsvps**', (route) => route.fulfill({ json: roster }));
    await page.route('**/api/v1/events/attendee-menu/rsvp-history**', (route) => route.fulfill({ json: history }));
    await page.route('**/api/v1/events/attendee-menu/stats', (route) => route.fulfill({ json: stats }));
    await page.goto('/events/attendee-menu?tab=attendance');

    const trigger = page.getByRole('button', { name: 'Actions for Member 6' });
    // The row sits just above the bottom bar, as the last visible row does.
    await trigger.evaluate((el) => {
      el.scrollIntoView({ block: 'end', behavior: 'instant' });
      window.scrollBy({ top: 80, behavior: 'instant' });
    });
    await trigger.click();

    const reachable = await page.getByRole('button', { name: 'Remove' }).evaluate((el) => {
      const box = el.getBoundingClientRect();
      const bar = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--bottom-nav-height'));
      const barPx = (Number.isFinite(bar) ? bar : 0) * parseFloat(getComputedStyle(document.documentElement).fontSize);
      const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
      return box.top >= 0 && box.bottom <= window.innerHeight - barPx && hit !== null && el.contains(hit);
    });
    expect(reachable).toBe(true);
  });
});
