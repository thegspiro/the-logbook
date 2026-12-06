import { expect, test } from '@playwright/test';
import type { ShiftCreate, ShiftRecord } from '../modules/scheduling';
import { formatCalendarDate } from '../utils/dateFormatting';
import { json, signIn } from './helpers';

test('an officer creates a shift and opens it on the refreshed calendar', async ({ page, isMobile }) => {
  const today = new Date();
  const target = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + 1, 15));
  const date = target.toISOString().slice(0, 10);
  const unit = 'Engine 91';
  const apparatusId = 'engine-91';
  const shiftId = 'parade-shift';
  const positions = [{ position: 'firefighter', required: true }];
  const notes = 'Cover the downtown district during the parade.';
  let shift: ShiftRecord | undefined;

  await signIn(page, { permissions: ['scheduling.view', 'scheduling.manage'] });
  await page.route('**/api/v1/scheduling/apparatus-options', (route) =>
    route.fulfill(
      json({
        options: [{ id: apparatusId, name: 'Parade Coverage', unit_number: unit, source: 'apparatus', positions }],
      })
    )
  );
  await page.route('**/api/v1/scheduling/eligibility/positions?**', (route) =>
    route.fulfill(json({ positions: ['firefighter'], is_excluded: false, open_positions: ['firefighter'] }))
  );
  await page.route(`**/api/v1/scheduling/shifts/${shiftId}`, (route) => route.fulfill(json(shift)));
  await page.route(`**/api/v1/scheduling/shifts/${shiftId}/{handoff,my-attendance}`, (route) =>
    route.fulfill(json(null))
  );
  await page.route('**/api/v1/scheduling/calendar/month?**', (route) => {
    const query = new URL(route.request().url()).searchParams;
    const targetMonth =
      query.get('year') === String(target.getUTCFullYear()) && query.get('month') === String(target.getUTCMonth() + 1);
    return route.fulfill(json(shift && targetMonth ? [shift] : []));
  });
  await page.route('**/api/v1/scheduling/shifts', (route) => {
    const request = route.request();
    if (request.method() !== 'POST') return route.fallback();
    const created = request.postDataJSON() as ShiftCreate;
    expect(created).toMatchObject({ shift_date: date, apparatus_id: apparatusId, notes, positions });
    expect(Date.parse(created.end_time ?? '')).toBeGreaterThan(Date.parse(created.start_time));
    expect(shift).toBeUndefined();
    shift = {
      id: shiftId,
      organization_id: 'org-1',
      shift_date: created.shift_date,
      start_time: created.start_time,
      end_time: created.end_time ?? null,
      notes,
      apparatus_id: apparatusId,
      apparatus_unit_number: unit,
      positions,
      attendee_count: 0,
      call_count: 0,
      is_finalized: false,
      created_at: today.toISOString(),
      updated_at: today.toISOString(),
    };
    return route.fulfill(json(shift, 201));
  });

  await page.goto('/scheduling?view=month');
  await page.getByRole('button', { name: 'Create Shift', exact: true }).click();

  const form = page.getByRole('dialog', { name: 'Create Shift' });
  await form.getByLabel('Start Date').fill(date);
  await form.getByRole('combobox', { name: 'Apparatus', exact: true }).selectOption(apparatusId);
  await form.getByRole('button', { name: 'Additional Options' }).click();
  await form.getByLabel('Notes').fill(notes);
  await form.getByRole('button', { name: 'Create Shift', exact: true }).click();
  await expect(form).toBeHidden();

  const calendar = page.getByRole('grid', {
    name: isMobile ? 'Month calendar, compact' : 'Month calendar',
    exact: true,
  });
  const day = formatCalendarDate(date, { month: 'long', day: 'numeric' });
  await calendar.getByRole('gridcell', { name: new RegExp(`${day}, \\d+ open seat`) }).click();
  await page.getByRole('button', { name: 'Shift details', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Shift Details' }).getByText(notes)).toBeVisible();
});
