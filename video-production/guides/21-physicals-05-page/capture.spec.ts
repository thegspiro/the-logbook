import { TAB, checkMorgansOwn, physicalsGuide } from '../../lib/physicals';
import { phoneOfTexts } from '../../lib/physicals-scenes';
import { centre, settle, tap } from '../../lib/recorder';

/**
 * Physicals Coordinator, Episode 5 — "Write the Page That Answers the Phone".
 *
 * Morgan fills an empty information page from the top, and then reads it as a
 * member would. The two forms were already in the Medical Screening folder.
 */

physicalsGuide(
  '21-physicals-05-page',
  'physicals coordinator: write the page that answers the phone',
  `${TAB}info`,
  async ({ page, shot, open, scene, top, ring, beat, type, meanwhile }) => {
    const box = (name: string) => page.getByRole('textbox', { name, exact: true });
    const region = (name: string) => page.getByRole('region', { name });

    await checkMorgansOwn(meanwhile);
    await scene(phoneOfTexts());
    await shot(
      'hook',
      () => beat(5),
      async () => {
        await open(`${TAB}info`);
        await top(region('Where physicals take place'), 40);
      }
    );
    await shot('office', async () => {
      await beat(2);
      await type(box('Office name'), 'Oakville Occupational Health');
      await type(box('Address'), '250 Station Road');
      await type(box('City'), 'Oakville');
      await type(box('State'), 'CT');
      await type(box('ZIP code'), '06779');
      await type(box('Phone'), '(203) 555-0177');
      await type(box('Hours'), 'Monday to Friday, 7:30 AM to 3:30 PM');
    });
    await shot('instructions', async () => {
      await top(region('Instructions'), 40);
      await type(box('How to schedule'), 'Call the clinic, then set your date on this page.');
      const bring = 'What to bring and how to prepare';
      await box(bring).click();
      await tap(
        page,
        page.getByRole('toolbar', { name: `Formatting for ${bring}` }).getByRole('button', { name: 'Bulleted list' })
      );
      const line = (text: string) => box(bring).pressSequentially(text, { delay: 30 });
      await line("Bring your driver's license.");
      await page.keyboard.press('Enter');
      await line('Bring your glasses.');
      await page.keyboard.press('Enter');
      await line('Do not eat for eight hours before the visit.');
    });

    await shot('questions', async () => {
      const add = page.getByRole('button', { name: 'Add question' });
      await top(region('Frequently asked questions'), 90);
      await tap(page, add);
      await type(box('Question 1'), 'How long does it take?');
      await type(box('Answer to question 1'), 'About ninety minutes.');
    });
    await shot('forms', async () => {
      const forms = region('Forms');
      await centre(page, forms);
      await beat(1);
      await ring(forms.getByText('Medical Screening', { exact: true }));
      await beat(3);
      await ring(forms);
    });

    await shot('save', async () => {
      await tap(page, page.getByRole('button', { name: 'Save page' }));
      await page.getByText('Information page saved').first().waitFor();
      await beat(0.8);
      await tap(page, page.getByRole('link', { name: 'View as a member' }));
      await page.getByRole('heading', { name: 'Physicals', level: 1 }).waitFor();
      await settle(page);
    });
    await shot('finished', async () => {
      await top(page.getByRole('heading', { name: 'What to bring and how to prepare' }), 90);
    });
  },
  (call) =>
    call('PUT', '/medical-screening/info', {
      content_format: 'html',
      faq_entries: [],
    })
);
