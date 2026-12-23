import {
  CHIEF,
  COORDINATOR,
  IT_MANAGER,
  TAB,
  onlyRecordsOf,
  physicalsGuide,
  requirement,
  type Physicals,
} from '../../lib/physicals';
import { centre, settle, tap } from '../../lib/recorder';

/**
 * Physicals Coordinator, Episode 2 — "Who Can See the Results".
 *
 * Robin Keane, the IT manager, shows which positions hold the medical
 * permissions: not the chief, not the safety officer. The chief's one page
 * lists names and dates only. Then what members see of
 * their own, and the line in the audit log that every look leaves.
 */

/**
 * Riley Donovan passes as an applicant and joins the same day, in a department
 * whose physicals are due at the end of one month. That month comes up within
 * the half year a visit can be early, so their first annual is over a year out.
 */
async function lateFirstAnnual(meanwhile: Physicals['meanwhile']): Promise<void> {
  const today = new Date();
  const month = ((today.getMonth() + 5) % 12) + 1;
  let prospect = '';
  await meanwhile('nbrandt', async (call) => {
    const { id } = await call<{ id: string }>('POST', '/prospective-members/prospects', {
      first_name: 'Riley',
      last_name: 'Donovan',
      email: 'riley.donovan@example.org',
      phone: '(203) 555-0163',
      desired_membership_type: 'active',
    });
    prospect = id;
    // Past the application, so the pass below completes the stage they are on.
    await call('POST', `/prospective-members/prospects/${id}/advance`);
  });
  await meanwhile(COORDINATOR, async (call) => {
    const { id } = await requirement(call, 'Annual Physical');
    await call('PUT', `/medical-screening/requirements/${id}`, {
      due_basis: 'calendar',
      due_month: month,
    });
    await call('POST', '/medical-screening/records', {
      prospect_id: prospect,
      requirement_id: id,
      screening_type: 'physical_exam',
      status: 'passed',
      completed_date: new Intl.DateTimeFormat('en-CA', {
        timeZone: 'America/New_York',
      }).format(today),
      notify_member: false,
    });
  });
  await meanwhile('nbrandt', (call) => call('POST', `/prospective-members/prospects/${prospect}/transfer`, {}));
}

physicalsGuide(
  '21-physicals-02-who-sees',
  'physicals coordinator: who can see the results',
  `${TAB}records`,
  async ({ page, shot, open, top, ring, beat, signInAs, meanwhile }) => {
    await lateFirstAnnual(meanwhile);
    await onlyRecordsOf(page, 'Nora Lindgren');
    await shot(
      'hook',
      async () => {
        const row = page.getByText(/^Nora Lindgren — Annual Physical/);
        await ring(row);
      },
      async () => {
        await signInAs(IT_MANAGER);
        await open('/settings/roles');
      }
    );

    const position = (name: string) => page.getByRole('heading', { name, exact: true, level: 2 });
    await shot('two', async () => {
      await beat(3.5);
      await ring(position('IT Manager'));
      await beat(3.5);
      await centre(page, position('Physicals Coordinator'));
      await ring(position('Physicals Coordinator'));
    });

    const role = page.getByRole('dialog');
    const permission = (name: string) => role.getByText(`medical_screening.${name}`, { exact: true });
    const show = async (name: string) => {
      await tap(page, page.getByRole('button', { name: `Edit ${name}`, exact: true }));
      await role.waitFor();
      await permission('view_details').evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'smooth' }));
      await settle(page);
      await beat(0.4);
    };
    const close = async () => {
      await role.getByRole('button', { name: 'Cancel' }).click();
      await role.waitFor({ state: 'hidden' });
    };
    const medical = () => [permission('view'), permission('view_details'), permission('manage')] as const;
    await shot(
      'chief',
      async () => {
        await show('Chief');
        await ring(...medical());
      },
      async () => {
        await close();
        await signInAs(CHIEF);
        await open('/medical-screening/first-annuals');
      }
    );
    await shot(
      'gap',
      async () => {
        await beat(1.5);
        await ring(
          page.getByRole('heading', {
            name: 'First Annual Approvals',
            level: 1,
          })
        );
        await beat(2);
        await ring(page.getByRole('listitem').filter({ hasText: 'Riley Donovan' }));
      },
      async () => {
        await signInAs(IT_MANAGER);
        await open('/settings/roles');
        await centre(page, position('Physicals Coordinator'));
      }
    );
    await shot('assign', async () => {
      await beat(1);
      await show('Physicals Coordinator');
      await ring(...medical());
    });
    await shot('view', () => ring(permission('view')));
    await shot('details', () => ring(permission('view_details')));
    await shot('manage', () => ring(permission('manage')));
    await shot('limit', () => ring(permission('view')));
    await shot(
      'second',
      () => ring(...medical()),
      async () => {
        await signInAs(COORDINATOR);
        await open(`${TAB}info`);
        await top(
          page.getByRole('heading', {
            name: 'What members see about their own screenings',
          }),
          150
        );
      }
    );

    await shot('own', () => ring(page.getByRole('group', { name: 'What members see' })));
    await shot(
      'choices',
      async () => {
        await beat(1.5);
        await ring(page.getByRole('radio', { name: /^Determination only/ }).locator('xpath=ancestor::label'));
        await beat(1.8);
        await ring(page.getByRole('radio', { name: /^Requirements and due dates/ }).locator('xpath=ancestor::label'));
        await beat(2);
        await ring(page.getByRole('radio', { name: /^Full record/ }).locator('xpath=ancestor::label'));
        await beat(1.5);
        await ring(page.getByRole('radio', { name: /^Requirements and due dates/ }).locator('xpath=ancestor::label'));
      },
      async () => {
        await signInAs('jpike');
        await open('/account?tab=privacy');
      }
    );
    await shot(
      'download',
      async () => {
        const download = page.getByRole('button', {
          name: /download my data/i,
        });
        await centre(page, download);
        await ring(download);
      },
      async () => {
        await signInAs(IT_MANAGER);
        await open('/admin/audit-log');
        await page.getByRole('combobox').nth(1).selectOption('medical_screening');
        await settle(page);
        await top(page.getByRole('combobox').first(), 60);
      }
    );
    await shot('logged', async () => {
      await beat(1.5);
      await ring(page.getByText('mellis', { exact: true }).first());
    });
  }
);
