import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { signIn } from './helpers';

/**
 * Finance > Settings > Reimbursement Types > Add a reimbursement type, the
 * payout plan's stage row.
 *
 * The two selects in each stage row had fixed widths (w-52, w-44) sized for
 * desktop text. On a phone the global rule in index.css raises every select to
 * 16px so iOS does not zoom on focus, and at that size the chosen option no
 * longer fit: "Once completion is v…", "Member or vend…".
 */

const VIEWPORTS = [
  { name: 'iPhone 390x844', width: 390, height: 844 },
  { name: 'desktop 1280x800', width: 1280, height: 800 },
];

const openAddDialog = async (page: Page) => {
  // The shared fixtures already serve reimbursement types, budget categories
  // and approval chains, which is all the page needs before its Add button
  // enables.
  await signIn(page, { permissions: ['finance.view', 'finance.manage'] });
  await page.goto('/finance/settings/reimbursement-types');
  const add = page.getByRole('button', { name: 'Add type', exact: true }).first();
  await expect(add).toBeEnabled();
  await add.click();
  const dialog = page.getByRole('dialog', { name: 'Add a reimbursement type' });
  await expect(dialog).toBeVisible();
  return dialog;
};

/**
 * How many pixels the select's selected text overflows the room it has; zero
 * or less means it fits.
 *
 * The text is measured with a canvas 2D context set to the select's computed
 * font, which is the font the browser draws the closed select's label in, so
 * the measurement follows the 16px phone size and any WebKit/Chromium glyph
 * width difference without a hard-coded number. The room is the content box
 * (clientWidth minus horizontal padding; clientWidth already excludes the
 * border) less 20px for the native dropdown arrow, which both engines draw
 * inside the content box of an `appearance: auto` select. 20px is what
 * Chromium itself reserves when it sizes a `width: auto` select to its longest
 * option, whose text it draws whole, so the allowance is no stricter than the
 * browser's own fit; WebKit's arrow is narrower.
 */
const overflow = (select: Locator) =>
  select.evaluate((el) => {
    const node = el as HTMLSelectElement;
    const style = getComputedStyle(node);
    const context = document.createElement('canvas').getContext('2d');
    if (!context) throw new Error('no 2d canvas context');
    context.font = style.font || `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    const text = node.options[node.selectedIndex]?.text ?? '';
    const textWidth = context.measureText(text).width;
    const room = node.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) - 20;
    return { text, textWidth, room, over: textWidth - room };
  });

for (const viewport of VIEWPORTS) {
  test.describe(`reimbursement stage selects at ${viewport.name}`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } });

    test('show the whole chosen option', async ({ page }) => {
      const dialog = await openAddDialog(page);
      await dialog.getByRole('button', { name: 'Add a stage' }).click();

      const after = dialog.getByLabel('When stage 1 is paid');
      const payee = dialog.getByLabel('Who stage 1 pays');
      await after.selectOption({ label: 'Once completion is verified' });
      await payee.selectOption({ label: 'Member or vendor' });

      for (const select of [after, payee]) {
        const measured = await overflow(select);
        expect.soft(measured.over, JSON.stringify(measured)).toBeLessThanOrEqual(0);
      }
    });
  });
}
