import { outreachGuide } from '../../lib/outreach';
import { centre, choose, settle, tap } from '../../lib/recorder';

/**
 * Community Outreach, Episode 9 — "Log Community Risk Reduction".
 *
 * Two smoke alarms on a Tuesday: the counts, the risk, the ZIP code, an
 * invented resident, and the members who went. Then the same card on an event,
 * and the list as a Community Outreach Team member sees it.
 */

outreachGuide(
  '20-outreach-09-prevention',
  'community outreach: log community risk reduction',
  '/events/admin?tab=crr_activities',
  async ({ page, shot, open, top, ring, beat, type, signInAs }) => {
    const heading = page.getByRole('heading', {
      name: 'CRR Activities',
      level: 2,
    });
    const dialog = page.getByRole('dialog', { name: 'Log a CRR activity' });

    await top(heading);
    await shot('hook', async () => undefined);
    await shot('log', async () => {
      await beat(5);
      await tap(page, page.getByRole('button', { name: 'Log a CRR activity' }));
      await dialog.waitFor();
    });
    await shot('pick', async () => {
      await choose(page, dialog.getByRole('combobox', { name: 'Activity type' }), { label: 'Smoke alarm install' });
      await beat(1.5);
      await type(dialog.getByRole('spinbutton', { name: 'Alarms installed' }), '2');
      await type(dialog.getByRole('spinbutton', { name: 'Homes' }), '1');
    });
    await shot('risk', async () => {
      const older = dialog.getByRole('checkbox', { name: 'Older adults' });
      await centre(page, older);
      await ring(dialog.getByRole('checkbox', { name: 'Fire' }));
      await beat(1.5);
      await ring(null);
      await tap(page, older);
    });
    await shot('zip', async () => {
      const zip = dialog.getByRole('textbox', { name: 'ZIP code' });
      await centre(page, zip);
      await type(zip, '06795');
      await zip.blur();
      await ring(dialog.getByRole('textbox', { name: 'City' }));
    });

    await shot('resident', async () => {
      const add = dialog.getByRole('checkbox', {
        name: 'Add resident details',
      });
      await centre(page, add);
      await tap(page, add);
      const street = dialog.getByRole('textbox', { name: 'Street address' });
      await centre(page, street);
      await type(street, '18 Alder Street');
      await type(dialog.getByRole('textbox', { name: 'Resident name' }), 'Harriet Lowe');
    });
    await shot('leave', () => ring(dialog.getByRole('checkbox', { name: 'Add resident details' })));

    await shot('who', async () => {
      // Scrolled with the wheel: scrollIntoView moves the dialog's own frame too.
      const more = dialog.getByRole('button', { name: 'Add a member' });
      await dialog.getByRole('textbox', { name: /^Notes/ }).hover();
      await page.mouse.wheel(0, 1200);
      await page.waitForTimeout(800);
      await tap(page, more);
      await page.mouse.wheel(0, 400);
      await page.waitForTimeout(600);
      const member = dialog.getByRole('combobox', { name: 'Member' }).last();
      await choose(page, member, { label: 'Marcus Webb' });
      await dialog.getByRole('spinbutton', { name: 'Minutes' }).last().fill('45');
    });
    await shot(
      'record',
      async () => {
        await tap(page, dialog.getByRole('button', { name: 'Record activity' }));
        await dialog.waitFor({ state: 'hidden' });
        const first = page.getByRole('listitem', { name: 'Smoke alarm install' }).first();
        await first.waitFor();
        await top(heading);
      },
      async () => {
        await open('/events');
        await page.getByText('Fire Safety Demo — Oakville Community Library').click();
        await settle(page);
        await page.getByRole('tab', { name: 'Staffing & outreach' }).click();
        await settle(page);
        await page
          .getByRole('region', { name: 'CRR activities' })
          .evaluate((el) => el.scrollIntoView({ block: 'center' }));
        await page.waitForTimeout(500);
      }
    );
    await shot(
      'event',
      () => ring(page.getByRole('button', { name: 'Record an activity' })),
      async () => {
        await signInAs('jpruitt');
        await open('/events/crr-activities');
      }
    );
    await shot('team', async () => {
      await beat(1);
      await ring(page.getByRole('button', { name: 'Log a CRR activity' }));
    });
  }
);
