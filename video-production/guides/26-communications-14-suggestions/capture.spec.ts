import { centre, choose, settle, tap } from '../../lib/recorder';
import { MEMBER, OFFICER, SECRETARY, communicationsGuide } from '../../lib/communications';

/**
 * The Communications Guide, Episode 14 — "A Suggestion Box People Trust".
 *
 * A box made for concerns, one sent without a name, the key that comes with it, and the reviewer
 * writing back.
 */

communicationsGuide(
  '26-communications-14-suggestions',
  'a suggestion box people trust',
  OFFICER,
  '/communications/suggestion-boxes',
  async ({ page, shot, as, ring, beat, type }) => {
    const dialog = page.getByRole('dialog');

    await shot('hook', () => beat(2));
    await shot('box', async () => {
      await beat(1.5);
      await tap(page, page.getByRole('button', { name: 'New box' }));
      await dialog.waitFor();
      await type(dialog.getByRole('textbox', { name: /^Name/ }), 'Station concerns');
      await type(
        dialog.getByLabel('Description (shown to members)'),
        'Anything that is not working at the station. Only the President reads it.'
      );
    });
    await shot('names', async () => {
      const names = dialog.getByLabel('Anonymity');
      await centre(page, names);
      await beat(1.5);
      await choose(page, names, { label: 'Always anonymous' });
      await ring(names);
    });
    await shot('readers', async () => {
      const president = dialog
        .getByRole('group', { name: 'Reviewers' })
        .getByRole('checkbox', { name: 'President', exact: true });
      await centre(page, president);
      await tap(page, president);
      await ring(president.locator('xpath=..'));
    });
    await shot(
      'position',
      () =>
        ring(
          dialog
            .getByRole('group', { name: 'Reviewers' })
            .getByRole('checkbox', { name: 'President', exact: true })
            .locator('xpath=..')
        ),
      () =>
        dialog
          .getByRole('checkbox', { name: /^Allow follow-up/ })
          .evaluate((el) => el.scrollIntoView({ block: 'center' }))
    );
    await shot(
      'send',
      async () => {
        const reply = dialog.getByRole('checkbox', { name: /^Allow follow-up/ });
        await beat(0.6);
        if (!(await reply.isChecked())) await tap(page, reply);
        await ring(reply.locator('xpath=ancestor::label[1]'));
      },
      async () => {
        await dialog.getByRole('button', { name: 'Save box' }).click();
        await dialog.waitFor({ state: 'hidden' });
        await as(MEMBER, '/suggestions');
        await page.getByLabel('Suggestion box').selectOption({ label: 'Training ideas' });
        await page.getByRole('checkbox', { name: /^Submit anonymously/ }).check();
        await page.getByLabel('Title').fill('Practice the new radios');
        await page.getByLabel('Details').fill('Ten minutes at the start of every drill.');
        await page
          .getByRole('button', { name: 'Submit anonymously' })
          .evaluate((el) => el.scrollIntoView({ block: 'center' }));
        await page.waitForTimeout(400);
      }
    );
    await shot(
      'key',
      async () => {
        await tap(page, page.getByRole('button', { name: 'Submit anonymously' }));
        const key = page.getByText('Save your follow-up key').first();
        await key.waitFor();
        await centre(page, key);
        await beat(1);
        await ring(page.locator('code, [data-follow-up-key]').first());
      },
      async () => {
        await as(SECRETARY, '/suggestions?tab=review');
        await page.getByRole('button', { name: /^Run a drill after dark/ }).click();
        await page.getByRole('combobox', { name: 'Disposition' }).waitFor();
        await settle(page);
      }
    );
    await shot(
      'close',
      async () => {
        await beat(3);
        const stands = page.getByRole('combobox', { name: 'Disposition' });
        await choose(page, stands, { label: 'Accepted' });
        await type(page.getByLabel(/^Response to the submitter/), 'Good idea. February drill is after dark.');
        await tap(
          page,
          page.getByRole('region', { name: 'Disposition' }).getByRole('button', { name: 'Save', exact: true })
        );
      },
      () => as(OFFICER, '/communications/suggestion-boxes')
    );
    await shot('compliance', async () => {
      await ring(page.getByText('Compliance', { exact: true }).first());
      await beat(5);
      await ring(page.getByText('Reviewers: Compliance Officer'));
    });
  }
);
