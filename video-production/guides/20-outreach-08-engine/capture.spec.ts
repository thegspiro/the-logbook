import { outreachGuide } from '../../lib/outreach';
import { centre, choose, settle, tap } from '../../lib/recorder';

/**
 * Community Outreach, Episode 8 — "Take the Engine Along".
 *
 * A template for the summer concerts, a run of Friday nights made from it, and
 * a crew added to a school visit. Engine 1 is already promised to a parade on
 * one of those Fridays, so the warning on screen is a real one, and that night
 * comes off the list.
 */

/** Seven in the evening and nine, Eastern daylight time, on Friday, June 18. */
const PARADE = {
  start_datetime: '2027-06-18T23:00:00Z',
  end_datetime: '2027-06-19T01:00:00Z',
  location: 'Main Street',
};

outreachGuide(
  '20-outreach-08-engine',
  'community outreach: take the engine along',
  '/events/admin?tab=apparatus_events',
  async ({ page, shot, open, top, ring, beat, type }) => {
    const heading = page.getByRole('heading', {
      name: 'Apparatus Events',
      level: 2,
    });
    const unit = page.getByRole('region', { name: 'E-1' });

    await top(heading);
    await shot('hook', () => ring(page.getByText('E-1', { exact: true }).first()));
    await shot('new', async () => {
      await beat(1.5);
      await tap(page, page.getByRole('button', { name: 'New template' }));
      await top(page.getByRole('heading', { name: 'New template' }));
    });
    await shot('fill', async () => {
      await type(page.getByRole('textbox', { name: 'Template name *' }), 'Engine at the park concert');
      await centre(page, unit.getByRole('combobox', { name: 'Apparatus' }));
      await tap(page, unit.getByRole('button', { name: 'Add seat' }));
      const seat = unit.getByRole('textbox', { name: 'Seat', exact: true }).last();
      await type(seat, 'Crew');
      await unit.getByRole('spinbutton', { name: 'Count' }).last().fill('2');
    });
    const rule = page.getByRole('group', { name: 'Driver EVOC rule' });
    await shot('driver', async () => {
      await centre(page, rule);
      await ring(rule.getByText('Enforce', { exact: true }));
    });
    await shot('warn', () => ring(rule.getByText('Warn only', { exact: true })));
    const hours = page.getByRole('combobox', { name: 'Admin Hours category' });
    await shot('hours', async () => {
      await centre(page, hours);
      await ring(hours);
    });
    await shot('neither', async () => {
      await beat(3);
      const save = page.getByRole('button', { name: 'Save template' });
      await centre(page, save);
      await tap(page, save);
      await page.getByRole('heading', { name: 'Engine at the park concert' }).waitFor();
      await settle(page);
    });

    await shot('nights', async () => {
      const card = page.getByRole('article').filter({ hasText: 'Engine at the park concert' });
      await tap(page, card.getByRole('button', { name: 'Schedule nights' }));
      await top(page.getByRole('heading', { name: /Schedule nights from/ }));
      await page.getByRole('textbox', { name: 'Night 1' }).fill('2027-06-04');
      await beat(1);
      const weekly = page.getByRole('button', { name: 'Every week' });
      await centre(page, weekly);
      await tap(page, weekly);
      await top(page.getByRole('heading', { name: /Schedule nights from/ }));
    });
    await shot(
      'conflict',
      async () => {
        const warning = page.getByText(/already/i).first();
        await centre(page, warning);
        await ring(warning);
        await beat(2.5);
        await ring(null);
        await tap(page, page.getByRole('button', { name: 'Remove night 3' }));
        await beat(0.5);
        const create = page.getByRole('button', { name: 'Create 4 nights' });
        await centre(page, create);
        await tap(page, create);
        await create.waitFor({ state: 'hidden' });
        await page.getByText('Engine at the park concert').first().waitFor();
        await settle(page);
      },
      async () => {
        await open('/events/admin?tab=apparatus_events');
        await page.getByRole('tab', { name: 'Upcoming nights' }).click();
        await settle(page);
        await page.getByRole('link', { name: /winter market 1\/8\/2027/ }).click();
        await settle(page);
        const tab = page.getByRole('tab', { name: 'Staffing & outreach' });
        await tab.click();
        await settle(page);
        await top(tab, 60);
      }
    );
    const dialog = page.getByRole('dialog');
    await shot(
      'email',
      async () => {
        await tap(page, page.getByRole('button', { name: 'Email members' }));
        await dialog.waitFor();
      },
      async () => {
        await page.keyboard.press('Escape');
        await dialog.waitFor({ state: 'hidden' });
      }
    );
    await shot(
      'crew',
      async () => {
        await tap(page, page.getByRole('button', { name: 'Message crew' }));
        await dialog.waitFor();
        await type(dialog.getByRole('textbox').last(), 'Meet at the station at 4:30. Dress warm.');
        await beat(1);
        await tap(page, dialog.getByRole('button', { name: 'Send to crew' }));
        await dialog.waitFor({ state: 'hidden' });
        await ring(page.getByText(/not a shift/));
      },
      async () => {
        await open('/events/admin?tab=requests');
        await page.getByText('Fairview School').click();
        await settle(page);
        await page
          .getByRole('region', { name: 'Apparatus Crew' })
          .evaluate((el) => el.scrollIntoView({ block: 'center' }));
        await page.waitForTimeout(500);
      }
    );

    const crew = page.getByRole('region', { name: 'Apparatus Crew' });
    await shot('visit', async () => {
      await beat(1.5);
      const template = crew.getByRole('combobox', { name: 'Template' });
      const concert = template.locator('option', {
        hasText: 'Engine at the park concert',
      });
      await choose(page, template, (await concert.getAttribute('value')) ?? '');
      await tap(page, crew.getByRole('button', { name: 'Add apparatus crew' }));
      await crew.getByText('0 of 3 seats filled').waitFor();
      await ring(crew.getByText('0 of 3 seats filled'));
    });
    await shot('siren', async () => undefined);
  },
  async (call) => {
    const [market] = await call<{ id: string }[]>('GET', '/apparatus-events/templates');
    if (!market) throw new Error('the demo department has no apparatus event template');
    await call('POST', `/apparatus-events/templates/${market.id}/schedule`, {
      title: 'Firefighters’ parade',
      nights: [PARADE],
    });
  }
);
