import { centre, settle, tap } from '../../lib/recorder';
import { CHIEF, communicationsGuide, emails } from '../../lib/communications';

/**
 * The Communications Guide, Episode 8 — "Make the Emails Sound Like You".
 *
 * The event reminder as it arrived, its template found and reworded, a blank picked from the list,
 * a test sent, and the switch and Reset that undo it.
 */

communicationsGuide(
  '26-communications-08-wording',
  'make the emails sound like you',
  CHIEF,
  '/communications/email-templates?tab=templates',
  async ({ page, shot, open, top, ring, beat, type, inbox }) => {
    const OLD = 'this is a reminder about an upcoming event.';
    const NEW = 'we saved you a spot. See you there!';
    const body = page.getByRole('textbox', { name: /^HTML Body/ });
    const editor = page.getByRole('button', { name: 'Edit', exact: true });
    const reminder = page.getByRole('button', { name: /^Event Reminder (Default|Edited)/ });
    /** Select `words` in the template and bring them into view, as a reader would find them. */
    const find = (words: string, caret = false) =>
      body.evaluate(
        (el, [text, end]) => {
          const area = el as HTMLTextAreaElement;
          const from = area.value.indexOf(text);
          if (from < 0) throw new Error(`the template has no "${text}"`);
          const full = area.value;
          // Cutting the text short makes the box scroll to where the words are.
          area.scrollTop = 0;
          area.focus();
          area.setSelectionRange(end ? from + text.length : from, from + text.length);
          const line = parseFloat(getComputedStyle(area).lineHeight) || 20;
          const ghost = area.cloneNode() as HTMLTextAreaElement;
          ghost.style.cssText = `position:absolute;visibility:hidden;height:0;min-height:0;width:${area.clientWidth}px`;
          area.after(ghost);
          ghost.value = full.slice(0, from);
          const y = ghost.scrollHeight;
          ghost.remove();
          area.scrollTop = Math.max(0, y - line * 5);
        },
        [words, caret] as const
      );
    const pick = async () => {
      await page.getByRole('textbox', { name: 'Filter templates' }).fill('event');
      await reminder.click();
      await editor.waitFor();
      await settle(page);
    };

    await inbox('Ben Harlow', emails.reminder, emails.uniform);
    await shot(
      'hook',
      () => beat(1),
      () => open('/communications/email-templates?tab=templates')
    );
    await shot('find', async () => {
      await beat(3.5);
      await type(page.getByRole('textbox', { name: 'Filter templates' }), 'event');
      await beat(0.5);
      await tap(page, reminder);
      await editor.waitFor();
      await top(editor, 170);
      await ring(editor);
      await beat(2);
      await tap(page, page.getByRole('button', { name: 'Preview', exact: true }));
    });
    await shot('words', async () => {
      await top(editor, 170);
      await tap(page, editor);
      await centre(page, body);
      await find(OLD);
      await beat(2.5);
      await page.keyboard.type(NEW, { delay: process.env.VIDEO_DRY_RUN === '1' ? 0 : 30 });
      await beat(2);
      await find('{{event_title}}');
    });
    await shot('variables', async () => {
      await find(NEW, true);
      const list = page.getByRole('button', { name: /^Available Variables/ });
      await tap(page, list);
      const blank = page.getByRole('button', { name: /location_name/ }).first();
      await blank.waitFor();
      await centre(page, blank);
      await ring(blank);
    });
    await shot(
      'test',
      async () => {
        const send = page.getByRole('button', { name: 'Send Test to Me' });
        await tap(page, page.getByRole('button', { name: 'Save', exact: true }));
        // It stays off while the page holds words that are not saved.
        await page.waitForFunction((el) => !(el as HTMLButtonElement).disabled, await send.elementHandle());
        await beat(0.8);
        await tap(page, send);
        await page.waitForTimeout(1500);
      },
      () => inbox('Dana Ruiz', emails.wording)
    );
    await shot(
      'read',
      () => beat(1),
      async () => {
        await open('/communications/email-templates?tab=templates');
        await pick();
        await top(page.getByRole('button', { name: 'Reset' }), 200);
      }
    );
    await shot('off', async () => {
      const power = page.getByRole('button', { name: 'Switch this email off' });
      await ring(power);
      await beat(1.5);
      await tap(page, power);
      await tap(page, page.getByRole('dialog').getByRole('button', { name: 'Switch off' }));
      await page.getByRole('button', { name: 'Switch this email on' }).waitFor();
    });
    await shot('reset', () => ring(page.getByRole('button', { name: 'Reset' })));
  }
);
