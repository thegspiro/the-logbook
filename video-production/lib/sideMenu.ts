import type { Locator } from '@playwright/test';

/**
 * An entry in the app's side menu, by its label. The menu's pages are links,
 * and the groups that unfold are buttons; a capture names the entry it wants
 * without having to know which one it is.
 *
 * It also matters for "this entry is not in the menu": a check for the wrong
 * role finds nothing and passes even when the entry is there.
 */
export function menuEntry(menu: Locator, options: { name: string | RegExp; exact?: boolean }): Locator {
  return menu.getByRole('link', options).or(menu.getByRole('button', options));
}
