/**
 * Every Email Templates tab is addressable by `?tab=`.
 *
 * The page held its tab in plain `useState('templates')`, so none of the five
 * could be linked to. Two consequences, and the second is the one that made
 * this worth fixing rather than noting:
 *
 * - A secretary could not send a colleague a link to the **Footers** library,
 *   which is the tab a colleague is most likely to be pointed at.
 * - The screenshot harness could only ever shoot the default tab. That is
 *   exactly how `02-21` and `02-41` came to be byte-identical images published
 *   under two different captions, and how `04-20` and `17-01` did the same —
 *   all four were hub routes defaulting to a tab nobody asked for.
 *
 * Asserted against the source rather than a render. Reaching the tab strip
 * needs the page's whole store, permission and fetch surface mocked, and the
 * defect is two small expressions; a render test would pass against a mock
 * that happened to produce the right tab. Same approach as
 * `NotificationsPage.tab.test.tsx`, for the same reason.
 */

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const source = readFileSync(join(__dirname, 'EmailTemplatesPage.tsx'), 'utf8');

const TABS = ['templates', 'footers', 'officers', 'scheduled', 'history', 'recipients'];

describe('EmailTemplatesPage tab deep links', () => {
  it('reads the tab back out of the URL', () => {
    expect(source).toContain('useSearchParams');
    expect(source).toContain("searchParams.get('tab')");
  });

  it.each(TABS)('lists %s among the addressable tabs', (tab) => {
    const declared = source.slice(
      source.indexOf('const EMAIL_TEMPLATES_TABS'),
      source.indexOf('type EmailTemplatesTab')
    );
    expect(declared).toContain(`'${tab}'`);
  });

  it('validates the query value against the declared tabs', () => {
    // A bare cast would let `?tab=nonsense` through and render nothing at all.
    expect(source).toContain('EMAIL_TEMPLATES_TABS.includes(');
  });

  it('writes the tab back to the URL when it changes', () => {
    const handler = source.slice(
      source.indexOf('const handleTabChange'),
      source.indexOf('const handleTabChange') + 300
    );
    expect(handler).toContain('setSearchParams({ tab })');
  });

  // The page now renders its sections through the shared SettingsLayout, which
  // maps one section list onto the nav and calls one handler. There is no
  // longer a per-tab call site to miss — the equivalent omission is a tab that
  // never reaches SECTIONS, so that is what these assert.
  it.each(TABS)('offers %s as a section the shell can render', (tab) => {
    const declared = source.slice(source.indexOf('const SECTIONS'), source.indexOf('export const EmailTemplatesPage'));
    expect(declared).toContain(`key: '${tab}'`);
  });

  it('routes every section through the handler rather than bare state', () => {
    expect(source).toContain('onSectionChange={handleTabChange}');
    expect(source).not.toContain('setActiveTab(');
  });

  it('derives the active tab from the URL rather than mirroring it into state', () => {
    // The first version of this fix read the parameter once with
    // `useState(initialTab)`. That makes a link work and leaves the **Back
    // button** broken: click Footers then Officers, press Back, and the URL
    // says `?tab=footers` while the page still renders Officers.
    //
    // Asserting the absence of the state is the point. A sync `useEffect` would
    // also work, but it reintroduces two sources of truth and one more ordering
    // problem to get wrong; there is nothing for this page to hold that the URL
    // does not already say.
    expect(source).toMatch(/const activeTab: EmailTemplatesTab =/);
    expect(source).not.toMatch(/useState<EmailTemplatesTab>/);
  });
});

/**
 * The editor and the preview are side by side, not behind tabs.
 *
 * Asserted against the source for the same reason as the tab deep links
 * above: reaching the layout in a render needs the page's whole store,
 * permission and fetch surface mocked, and what is being checked here is a
 * handful of expressions. A render test would pass against a mock that
 * happened to produce the right pane.
 */
describe('EmailTemplatesPage editor layout', () => {
  // Three columns need ~812px before the editor gets any: from `lg` with the
  // sidebar open that crushed the editor to nothing. Two columns from `xl`
  // (list beside a shared editor/preview), three only from `2xl`.
  it('lays the list beside the editor at xl and all three columns at 2xl', () => {
    expect(source).toContain('xl:grid-cols-[296px_minmax(0,1fr)]');
    expect(source).toContain('2xl:grid-cols-[296px_minmax(0,1fr)_468px]');
    expect(source).not.toContain(' lg:grid-cols-');
  });

  it('keeps the edit/preview strip only below 2xl', () => {
    // From `2xl` both panes are on screen and a switch decides nothing; below
    // it the two share a column, and the strip is what swaps them.
    expect(source).toContain('2xl:hidden');
    expect(source).toMatch(/className="tab-scroll [^"]*2xl:hidden"/);
  });

  it('previews the unsaved draft rather than the stored template', () => {
    expect(source).toContain('previewOverrides');
    expect(source).toContain('html_body: draft.htmlBody');
  });

  it('omits the accent and layout when the draft has none', () => {
    // A template that has never been recoloured stores neither, and renders
    // with the colourway its type ships with. The form holds that absence as
    // an empty string, and '' is not one of the seven accents or three
    // layouts the API takes — so sending it 422'd, and because the preview is
    // one request for the whole pane, the failure blanked the preview rather
    // than marking a field. `|| undefined` omits the key, which is what the
    // endpoint reads as "use the saved value".
    expect(source).toContain('header_accent: draft.headerAccent || undefined');
    expect(source).toContain('layout: draft.layout || undefined');
  });

  it('still sends the fields whose empty string means "cleared"', () => {
    // The mirror-image bug: the footer, chip and plain-text body all have
    // a reachable cleared state, and the endpoint distinguishes those
    // with `is not None`. Coercing them to undefined would preview the saved
    // content while the editor showed an empty box.
    expect(source).toContain('text_body: draft.textBody,');
    expect(source).not.toContain('css_styles');
    expect(source).toContain('footer_key: draft.footerKey,');
    expect(source).toContain('status_chip: draft.statusChip,');
  });

  it('debounces the preview instead of firing per keystroke', () => {
    // Each preview is a round trip that inlines the whole stylesheet
    // server-side. Per-keystroke would put a request on the wire for every
    // character of a paragraph and paint them back out of order.
    expect(source).toContain('PREVIEW_DEBOUNCE_MS');
    expect(source).toMatch(/const PREVIEW_DEBOUNCE_MS = \d+/);
  });

  it('does not tell admins to press Reset to adopt the design', () => {
    // Migration 15c5bc7700aa moved every template onto the current design,
    // edited ones included. The banner that predated it told admins to press
    // Reset "to adopt it", which since then only discards their wording.
    const flat = source.replace(/\s+/g, ' ');
    expect(flat).not.toContain('to adopt it');
    expect(flat).not.toContain('A new email design is available');
    expect(flat).toContain('there is nothing to adopt');
    expect(flat).toContain('<span className="font-semibold">Previous version</span>');
  });

  it('binds Ctrl+S once rather than on every render', () => {
    // The handler previously had no dependency array, so for a textarea it
    // was a listener added and removed per character typed.
    const effect = source.slice(source.indexOf("e.key === 's'"));
    expect(effect.slice(0, 600)).toContain('}, [draft.isDirty');
  });
});

/**
 * A saved email appearance renders the preview again.
 *
 * The Footers tab's Light and dark mode card changes what the server sends,
 * but the Templates tab's preview was rendered before it and only re-renders
 * when the draft, the template or the preview member changes. Switching to
 * Always light left the Light/Dark switch over a dark rendering the
 * department no longer sends, until Refresh was pressed.
 */
describe('EmailTemplatesPage preview after an appearance change', () => {
  it('hears from the appearance card when a choice is saved', () => {
    expect(source).toMatch(/<EmailAppearanceCard onSaved=\{[^}]+\} \/>/);
  });

  it('re-renders the preview when the appearance changes', () => {
    const effect = source.slice(source.indexOf('const previewTimer'), source.indexOf('const handleToggleActive'));
    expect(effect).toContain('appearanceVersion');
  });
});
