import { outreachGuide } from '../../lib/outreach';
import { centre, choose, settle, tap } from '../../lib/recorder';

/**
 * Community Outreach, Episode 6 — "Find Your Volunteers".
 *
 * Fairview School's visit has a date and nobody to run it. Renee opens the
 * signup sheet, emails the membership, and shows the same thing on an event of
 * their own. Hugo Silva, a member, finds the library visit in Open Shifts.
 * Then the staffing badge, seating somebody by hand, and the email the
 * application sends three days out.
 */

const TABLE = {
  title: 'Home safety table at the library fair',
  event_type: 'public_education',
  start_datetime: '2027-01-23T15:00:00Z',
  end_datetime: '2027-01-23T18:00:00Z',
  location: 'Oakville Community Library',
};

outreachGuide(
  '20-outreach-06-volunteers',
  'community outreach: find your volunteers',
  '/events/admin?tab=requests',
  async ({ page, shot, open, inbox, top, ring, beat, type, signInAs }) => {
    const article = page.getByRole('article');
    const staffing = article.getByRole('heading', {
      name: 'Volunteer Staffing',
    });
    const panel = page.getByRole('region', { name: 'Volunteer staffing' });
    const eventStaffing = async (name: string) => {
      await open('/events');
      await page.getByRole('heading', { name }).click();
      await settle(page);
      const tab = page.getByRole('tab', { name: 'Staffing & outreach' });
      await tab.click();
      await settle(page);
      await top(tab, 60);
    };

    await page.getByText('Fairview School').click();
    await settle(page);
    await shot('hook', async () => {
      await beat(5);
      await ring(article.getByText('Open volunteer signups'));
    });
    await shot('sheet', () => top(staffing));
    await shot('presets', () => ring(article.getByRole('combobox', { name: 'Role needed' }).first()));
    await shot(
      'open',
      async () => {
        await beat(1);
        await tap(page, article.getByRole('button', { name: 'Open Signups' }));
        await article.getByText(/Essential 0\/3/).waitFor();
      },
      () => eventStaffing(TABLE.title)
    );

    await shot('own', () => ring(page.getByRole('tab', { name: 'Staffing & outreach' })));
    await shot(
      'preset',
      async () => {
        await choose(page, panel.getByRole('combobox', { name: 'Start from' }), { label: 'Fire Safety Demo' });
        await beat(1);
        await tap(page, panel.getByRole('button', { name: 'Open signups' }));
        await panel.getByText(/Essential 0\/3/).waitFor();
      },
      async () => {
        await open('/events/admin?tab=requests');
        await page.getByText('Fairview School').click();
        await settle(page);
        await top(staffing);
      }
    );

    await shot('call', async () => {
      await beat(1);
      await tap(page, article.getByRole('button', { name: 'Email the Membership' }));
      await beat(1);
      await tap(page, article.getByRole('checkbox', { name: 'Operational' }));
    });
    await shot(
      'note',
      async () => {
        const note = article.getByPlaceholder(/Optional note/);
        await centre(page, note);
        await type(note, 'Third graders, twenty-four of them, very excited.');
        await tap(page, article.getByRole('button', { name: 'Send Request for Help' }));
      },
      async () => {
        await signInAs('hsilva');
        await open('/scheduling?tab=open-shifts');
      }
    );
    await shot(
      'members',
      async () => {
        await beat(1);
        await ring(
          page.getByRole('button', {
            name: /^Sign up for event on Sat, Dec 26/,
          })
        );
      },
      () => eventStaffing('Fire Safety Demo — Oakville Community Library')
    );
    await shot(
      'waiting',
      async () => {
        const wait = page.getByRole('button', { name: 'Wait for Educator' });
        await centre(page, wait);
        await ring(wait);
      },
      async () => {
        await signInAs('rcastellanos');
        await eventStaffing('Fire Safety Demo — Oakville Community Library');
      }
    );

    await shot('badge', () => ring(page.getByText(/Essential 2\/3/)));
    await shot(
      'assign',
      async () => {
        await tap(page, page.getByRole('button', { name: 'Assign someone as Demonstrator' }));
        const member = page.getByRole('combobox', {
          name: 'Assign someone as Demonstrator',
        });
        await centre(page, member);
        await choose(page, member, { label: 'Erin Walsh' });
        await tap(page, page.getByRole('button', { name: 'Assign', exact: true }));
        await page.getByText(/Essential 3\/3/).waitFor();
        await top(page.getByRole('tab', { name: 'Staffing & outreach' }), 60);
        await ring(page.getByText(/Essential 3\/3/));
      },
      () => inbox('Renee Castellanos · Oakville Fire Department', 'short')
    );
    await shot('short', async () => undefined);
    await shot('thanks', async () => undefined);
  },
  (call) => call('POST', '/events', TABLE)
);
