import {
  COORDINATOR,
  TAB,
  dayFrom,
  halfPastNine,
  pencil,
  physicalsGuide,
  requirement,
  type Subjects,
} from '../../lib/physicals';
import { centre, choose, settle, tap } from '../../lib/recorder';
import { privateLink } from '../../lib/replay';

/**
 * Physicals Coordinator, Episode 10 — "Physicals for New Applicants".
 *
 * Riley Donovan is booked and reads the page their email links to, signed in
 * as nobody. Quentin Abara's pass moves them out of the Medical Screening
 * stage, and is already counted on the day they become a member.
 */

physicalsGuide(
  '21-physicals-10-applicants',
  'physicals coordinator: physicals for new applicants',
  `${TAB}records`,
  async ({ page, shot, open, inbox, top, ring, beat, signInAs, meanwhile }) => {
    const dialog = page.getByRole('dialog', { name: /Screening Record$/ });
    await shot('hook', async () => {
      await beat(5.5);
      await tap(page, page.getByRole('button', { name: 'Add Record' }));
      await dialog.waitFor();
      await beat(0.5);
      await tap(page, dialog.getByRole('radio', { name: 'Prospect' }));
      await choose(page, dialog.getByRole('combobox', { name: 'Prospect' }), {
        label: 'Riley Donovan',
      });
    });
    await shot(
      'same',
      async () => {
        await choose(page, dialog.getByRole('combobox', { name: /^Linked Requirement/ }), { label: 'Annual Physical' });
        const day = dialog.getByLabel('Scheduled Date');
        await centre(page, day);
        await day.fill(await dayFrom(page, 16, { weekday: true }));
        await halfPastNine(dialog);
      },
      async () => {
        await dialog.getByRole('button', { name: 'Add Record' }).click();
        await dialog.waitFor({ state: 'hidden' });
        await settle(page);
        await inbox('Riley Donovan', 'applicant');
      }
    );
    await shot(
      'email',
      () => beat(0.1),
      async () => {
        await signInAs(null);
        await open(`/physicals/${privateLink()}`);
      }
    );

    const stage = page.getByRole('group', { name: 'Medical Screening stage' });
    const board = async () => {
      await signInAs('nbrandt');
      await open('/prospective-members');
      await top(stage, 80);
    };
    await shot(
      'link',
      async () => {
        await beat(3);
        await top(
          page.getByRole('heading', {
            name: 'What to bring and how to prepare',
          }),
          90
        );
      },
      board
    );
    await shot(
      'stage',
      () => ring(stage.getByRole('button', { name: /^Quentin Abara/ })),
      async () => {
        await signInAs(COORDINATOR);
        await open(`${TAB}records`);
      }
    );
    await shot(
      'pass',
      async () => {
        await tap(page, pencil(page, 'Quentin Abara'));
        await dialog.waitFor();
        await choose(page, dialog.getByRole('combobox', { name: 'Status' }), {
          label: 'Passed',
        });
        await dialog.getByLabel('Completed Date').fill(await dayFrom(page, -1));
        await beat(1);
        await tap(page, dialog.getByRole('button', { name: 'Save Changes' }));
        await dialog.waitFor({ state: 'hidden' });
        await settle(page);
      },
      board
    );
    await shot(
      'committee',
      () =>
        ring(
          page.getByRole('group', { name: 'Membership Vote stage' }).getByRole('button', { name: /^Quentin Abara/ })
        ),
      async () => {
        await meanwhile('nbrandt', async (call) => {
          const { items } = await call<{
            items: { id: string; last_name: string }[];
          }>('GET', '/prospective-members/prospects');
          const applicant = items.find((p) => p.last_name === 'Abara');
          if (!applicant) throw new Error('Quentin Abara is not in the pipeline');
          await call('POST', `/prospective-members/prospects/${applicant.id}/transfer`, {});
        });
        await signInAs(COORDINATOR);
        await open(`${TAB}compliance`);
        await page.getByRole('button', { name: 'View Quentin Abara compliance' }).click();
        await settle(page);
        await centre(page, page.getByRole('region', { name: 'Quentin Abara' }));
      }
    );
    await shot('join', () =>
      ring(page.getByRole('region', { name: 'Quentin Abara' }).getByText('Annual Physical', { exact: true }))
    );
  },
  // Quentin was booked last week, so the pass has a visit to go on.
  async (call) => {
    const { prospects } = await call<Subjects>('GET', '/medical-screening/subjects');
    const applicant = prospects.find((p) => p.name === 'Quentin Abara');
    if (!applicant) throw new Error('Quentin Abara is not in the pipeline');
    const { id } = await requirement(call, 'Annual Physical');
    const yesterday = new Date(Date.now() - 86_400_000);
    await call('POST', '/medical-screening/records', {
      prospect_id: applicant.id,
      requirement_id: id,
      screening_type: 'physical_exam',
      status: 'scheduled',
      scheduled_date: new Intl.DateTimeFormat('en-CA', {
        timeZone: 'America/New_York',
      }).format(yesterday),
      scheduled_time: '10:00',
    });
  }
);
