import { outreachGuide } from '../../lib/outreach';
import { centre, choose, settle, tap } from '../../lib/recorder';

/**
 * Community Outreach, Episode 5 — "Put It on the Calendar".
 *
 * Hollis Street School agreed to Friday, January 22 at ten. Renee schedules
 * it with half an hour of setup, shows what that made, then moves it a week for
 * rain. Fairview School is postponed too, with the new date left open.
 */

outreachGuide(
  '20-outreach-05-calendar',
  'community outreach: put it on the calendar',
  '/events/admin?tab=requests',
  async ({ page, shot, open, top, ring, beat, type }) => {
    const article = page.getByRole('article');
    const time = async (label: string, hour: string) => {
      await page.getByLabel(`${label} hour`).selectOption(hour);
      await page.getByLabel(`${label} minute`).selectOption('00');
    };

    await page.getByText('Hollis Street School').click();
    await settle(page);
    const note = article.getByText(/Called Priya/);
    await note.evaluate((el) => el.scrollIntoView({ block: 'center' }));
    await page.waitForTimeout(500);
    await shot('hook', () => ring(note));

    const setup = article.getByRole('combobox', { name: 'Volunteer Setup' });
    await shot('when', async () => {
      await top(article);
      await tap(page, article.getByRole('button', { name: 'Schedule event' }));
      await top(article.getByRole('heading', { name: 'Schedule Event' }));
      await article.getByLabel(/Start Date & Time/).fill('2027-01-22');
      await beat(0.4);
      await time('Start time', '10');
      await tap(page, article.getByRole('button', { name: '1 hour', exact: true }));
    });
    await shot('setup', () => ring(setup));
    await shot('two', async () => {
      await choose(page, setup, { label: '30 minutes before the start' });
      await beat(1);
      await centre(page, setup);
    });

    const room = article.getByRole('combobox', { name: 'Location / Room' });
    await shot('where', async () => {
      await centre(page, room);
      await ring(room);
    });
    await shot('confirm', async () => {
      await tap(
        page,
        article.getByRole('button', {
          name: 'Confirm & Create Calendar Event',
        })
      );
      await article.getByText(/in \d+ days/).waitFor();
    });
    await shot('calendar', async () => {
      await top(article);
      await ring(article.getByText('Jan 22, 10:00 AM').first());
    });
    await shot('public', async () => {
      const arrive = article.getByText(/Volunteers arrive/);
      await top(arrive, 300);
      await ring(arrive);
    });

    const reason = article.getByRole('textbox', {
      name: 'Reason for postponing',
    });
    const postpone = async (why: string) => {
      await top(article);
      await tap(page, article.getByRole('button', { name: 'More' }));
      await tap(page, article.getByRole('button', { name: 'Postpone', exact: true }));
      await type(reason, why);
    };
    await shot('rain', async () => {
      await postpone('Heavy rain forecast');
      await article.locator('input[type="date"]').fill('2027-01-29');
      await time('New tentative time', '10');
    });
    await shot(
      'moved',
      async () => {
        await tap(page, article.getByRole('button', { name: 'Confirm Postpone' }));
        await article
          .getByText(/Jan 29/)
          .first()
          .waitFor();
        await top(article);
        await ring(article.getByText('Jan 29, 10:00 AM').first());
      },
      async () => {
        await open('/events/admin?tab=requests');
        await page.getByText('Fairview School').click();
        await settle(page);
        await top(article);
      }
    );
    await shot('open', async () => {
      await postpone('The school gym is closed');
      await ring(article.locator('input[type="date"]'));
    });
    await shot('off', async () => {
      await tap(page, article.getByRole('button', { name: 'Confirm Postpone' }));
      await article.getByText('Postponed', { exact: true }).first().waitFor();
      await top(article);
    });
    await shot('again', () => ring(article.getByRole('button', { name: 'Schedule event' })));
    await shot('next', async () => undefined);
  }
);
