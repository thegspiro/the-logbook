/**
 * What the Public Website editor holds and where each part of it is edited:
 * one screen for each page of the website, plus the ones that belong to the
 * whole of it.
 */

import { FilePenLine, Globe, Palette } from 'lucide-react';
import type { SettingsSection } from '../../components/settings/SettingsLayout';
import type { FieldSpecs } from '../../hooks/useFieldErrors';
import { blankToNull } from '../../utils/formValues';
import { LETTERING_MAX_LENGTH } from './components/ApparatusColors';
import { WEBSITE_PREVIEW_URL } from './services/publicSitePreview';
import type { ElementSources } from './pageText';
import type {
  PublicSiteFormLinks,
  PublicSitePageName,
  PublicSitePhotos,
  PublicSitePhotoSlot,
  PublicSiteSettings,
  PublicSiteSettingsUpdate,
  PublicSiteSwitches,
  PublicSiteText,
} from './types/publicSite';

export type TextField = keyof PublicSiteText;
export type SwitchField = keyof PublicSiteSwitches;
export type FormLinkField = keyof PublicSiteFormLinks;
/** The text of a page, in which forms and buttons can be placed. */
export type PageTextField = 'welcome_text' | 'about_text' | 'join_text' | 'support_text' | 'contact_text';

/** Text boxes and pickers hold '' for nothing; the API holds null. */
export type WebsiteForm = PublicSiteSwitches & Record<TextField | FormLinkField, string> & { theme: string };

// Mirrors the limits in backend/app/schemas/public_site.py.
export const MAX_LENGTH: Record<TextField, number> = {
  tagline: 200,
  welcome_text: 2000,
  about_text: 20000,
  emergency_notice: 200,
  join_text: 5000,
  contact_text: 5000,
  public_url: 255,
  support_text: 5000,
  paypal_url: 255,
  venmo_url: 255,
  zeffy_url: 255,
  door_color: 7,
  apparatus_color: 7,
  apparatus_cab_color: 7,
  apparatus_stripe_color: 7,
  apparatus_lettering: LETTERING_MAX_LENGTH,
};

export const FIELDS: FieldSpecs<TextField> = {
  public_url: { id: 'public-site-public-url', label: 'Website address' },
  door_color: { id: 'public-site-door_color', label: 'Bay door' },
  apparatus_color: { id: 'public-site-apparatus_color', label: 'Engine body' },
  apparatus_cab_color: { id: 'public-site-apparatus_cab_color', label: 'Engine cab' },
  apparatus_stripe_color: { id: 'public-site-apparatus_stripe_color', label: 'Stripe' },
  apparatus_lettering: { id: 'public-site-apparatus_lettering', label: 'Name on the cab' },
  tagline: { id: 'public-site-tagline', label: 'Tagline' },
  welcome_text: { id: 'public-site-welcome-text', label: 'Welcome text' },
  about_text: { id: 'public-site-about-text', label: 'About text' },
  join_text: { id: 'public-site-join-text', label: 'Join text' },
  contact_text: { id: 'public-site-contact-text', label: 'Contact text' },
  support_text: { id: 'public-site-support-text', label: 'Support text' },
  paypal_url: { id: 'public-site-paypal-url', label: 'PayPal link' },
  venmo_url: { id: 'public-site-venmo-url', label: 'Venmo link' },
  zeffy_url: { id: 'public-site-zeffy-url', label: 'Zeffy link' },
  emergency_notice: { id: 'public-site-emergency-notice', label: 'Emergency notice' },
};

export const APPARATUS_FIELDS = [
  'door_color',
  'apparatus_color',
  'apparatus_cab_color',
  'apparatus_stripe_color',
  'apparatus_lettering',
] as const;

// ============================================================================
// Screens
// ============================================================================

export type SectionKey = 'overview' | 'look' | 'pages';

export type PageKey = PublicSitePageName | 'every-page';

/** One screen of the editor. */
export type ScreenKey = Exclude<SectionKey, 'pages'> | PageKey;

interface EditorPage {
  key: PageKey;
  label: string;
  /** The page's own switch; the home page has none. */
  shown?: SwitchField;
  /** Where the page is on the website, under its home address. */
  path?: string;
}

/** A page of the website itself. */
export interface WebsitePage extends EditorPage {
  key: PublicSitePageName;
}

/** The website's pages, in the order of its own menu (_PAGES in backend/app/api/public/site.py). */
export const WEBSITE_PAGES: readonly WebsitePage[] = [
  { key: 'home', label: 'Home', path: '' },
  { key: 'about', label: 'About', shown: 'show_about', path: 'about' },
  { key: 'history', label: 'History', shown: 'show_history', path: 'history' },
  { key: 'events', label: 'Events', shown: 'show_events', path: 'events' },
  { key: 'news', label: 'News', shown: 'show_news', path: 'news' },
  { key: 'minutes', label: 'Minutes', shown: 'show_minutes', path: 'minutes' },
  { key: 'join', label: 'Join', shown: 'show_join', path: 'join' },
  { key: 'support', label: 'Support', shown: 'show_support', path: 'support' },
  { key: 'contact', label: 'Contact', shown: 'show_contact', path: 'contact' },
];

/** What every page of the website carries, edited beside the pages themselves. */
const EVERY_PAGE: EditorPage = { key: 'every-page', label: 'Every page' };

const EDITOR_PAGES: readonly EditorPage[] = [...WEBSITE_PAGES, EVERY_PAGE];

/** The screen each setting is edited on. A setting left out does not compile. */
const SCREEN_OF: Record<keyof WebsiteForm, ScreenKey> = {
  enabled: 'overview',
  public_url: 'overview',
  theme: 'look',
  door_color: 'look',
  apparatus_color: 'look',
  apparatus_cab_color: 'look',
  apparatus_stripe_color: 'look',
  apparatus_lettering: 'look',
  tagline: 'home',
  welcome_text: 'home',
  show_about: 'about',
  about_text: 'about',
  show_history: 'history',
  show_events: 'events',
  program_request_form_id: 'events',
  show_news: 'news',
  show_minutes: 'minutes',
  show_join: 'join',
  join_text: 'join',
  join_form_id: 'join',
  show_support: 'support',
  support_text: 'support',
  paypal_url: 'support',
  venmo_url: 'support',
  zeffy_url: 'support',
  show_fundraising: 'support',
  show_contact: 'contact',
  contact_text: 'contact',
  show_phone: 'contact',
  show_email: 'contact',
  show_address: 'contact',
  emergency_notice: 'every-page',
  show_member_login: 'every-page',
};

const FORM_FIELDS = Object.keys(SCREEN_OF) as (keyof WebsiteForm)[];

export const screenLabel = (screen: ScreenKey): string => {
  if (screen === 'overview') return 'Overview';
  if (screen === 'look') return 'Look';
  return EDITOR_PAGES.find((page) => page.key === screen)?.label ?? '';
};

/** The screen holding the field with this DOM id. */
export const screenOfFieldId = (id: string): ScreenKey | undefined => {
  const name = (Object.keys(FIELDS) as TextField[]).find((field) => FIELDS[field].id === id);
  return name && SCREEN_OF[name];
};

export const sectionOf = (screen: ScreenKey): SectionKey =>
  screen === 'overview' || screen === 'look' ? screen : 'pages';

/** An address naming no screen, or one that does not exist, opens the Overview. */
export const screenFromUrl = (params: URLSearchParams): ScreenKey => {
  const tab = params.get('tab');
  if (tab === 'look') return 'look';
  if (tab !== 'pages') return 'overview';
  return EDITOR_PAGES.find((page) => page.key === params.get('page'))?.key ?? 'home';
};

export const urlOfScreen = (screen: ScreenKey): Record<string, string> => {
  const section = sectionOf(screen);
  return section === 'pages' ? { tab: section, page: screen } : { tab: section };
};

// ============================================================================
// What visitors see
// ============================================================================

export type PageState = 'on' | 'off' | 'empty';

export const PAGE_STATE_LABEL: Record<PageState, string> = {
  on: 'On',
  off: 'Off',
  empty: 'On, with nothing to show',
};

/** Why a page that is switched on is still left off the website. */
export const EMPTY_REASON: Partial<Record<PublicSitePageName, string>> = {
  minutes: 'Your department does not post its minutes publicly',
  history: 'History has nothing switched on for the public',
};

/**
 * Whether a page is on the website. "empty" is switched on, and still left off
 * the website, because the module it draws from has made nothing public.
 */
export const pageState = (
  page: EditorPage,
  switches: PublicSiteSwitches,
  settings: Pick<PublicSiteSettings, 'minutes_posted_publicly' | 'history_parts_public'>
): PageState => {
  if (page.shown && !switches[page.shown]) return 'off';
  if (page.key === 'minutes' && !settings.minutes_posted_publicly) return 'empty';
  if (page.key === 'history' && !settings.history_parts_public) return 'empty';
  return 'on';
};

export const websiteSections = (
  form: WebsiteForm,
  settings: PublicSiteSettings
): SettingsSection<SectionKey, PageKey>[] => [
  {
    key: 'overview',
    label: 'Overview',
    icon: Globe,
    description: 'Publish the website, set its address and choose which pages it has',
  },
  {
    key: 'look',
    label: 'Look',
    icon: Palette,
    description: 'The design every page wears, and your apparatus colors',
  },
  {
    key: 'pages',
    label: 'Pages',
    icon: FilePenLine,
    description: 'The text, photo and links on each page, one page at a time',
    subPagesLabel: 'Website pages',
    subPages: EDITOR_PAGES.map((page) => ({
      key: page.key,
      label: page.label,
      hint: page.shown
        ? PAGE_STATE_LABEL[pageState(page, form, settings)]
        : page.key === 'home'
          ? 'Always on'
          : 'Notice and sign-in link',
    })),
  },
];

/** The place for a photo on each page that has one. */
export const PHOTO_ON: Partial<Record<ScreenKey, PublicSitePhotoSlot>> = {
  home: 'main',
  about: 'about',
  events: 'visit',
  join: 'join',
  support: 'support',
};

/** Changes when any of the photos, or how one is shown or described, does. */
export const photoKey = (photos: PublicSitePhotos | null): string =>
  Object.entries(photos ?? {})
    .map(([slot, photo]) => [slot, photo.id, photo.version, photo.focus, photo.alt_text].join(' '))
    .sort()
    .join();

/**
 * What is drawn beside a screen's boxes: the page it edits, or the home page
 * for one whose settings show on every page. The Overview has its gallery.
 */
export const draftOf = (
  screen: ScreenKey,
  form: WebsiteForm,
  settings: PublicSiteSettings
): { page: PublicSitePageName; label: string; note?: string; drawable: boolean } | null => {
  if (screen === 'overview') return null;
  const page = WEBSITE_PAGES.find((candidate) => candidate.key === screen);
  if (!page) return { page: 'home', label: 'Home', drawable: true };
  const { key, label } = page;
  // Asked as if it were on: a page is written before it is shown.
  const on = page.shown ? { ...form, [page.shown]: true } : form;
  if (pageState(page, on, settings) === 'empty') {
    return { page: key, label, note: 'Nothing to show: this page is not on the website.', drawable: false };
  }
  return pageState(page, form, settings) === 'off'
    ? { page: key, label, note: 'This page is off. Visitors see it once you switch it on.', drawable: true }
    : { page: key, label, drawable: true };
};

/**
 * The preview of the page a screen edits, in a tab of its own. That preview draws what is saved, so
 * a page that is not saved as on has none and the home page is opened instead.
 */
export const previewOf = (screen: ScreenKey, settings: PublicSiteSettings): { url: string; label: string } => {
  const page = WEBSITE_PAGES.find((candidate) => candidate.key === screen);
  if (page?.path && pageState(page, settings, settings) === 'on') {
    return { url: `${WEBSITE_PREVIEW_URL}${page.path}`, label: 'Preview this page' };
  }
  return { url: WEBSITE_PREVIEW_URL, label: 'Preview website' };
};

/** What can be placed in a page's text. `form` holds changes that are not saved yet. */
export const elementSources = (
  settings: PublicSiteSettings,
  form: PublicSiteSwitches & { public_url: string | null } = settings
): ElementSources => ({
  forms: settings.form_links_available ? settings.form_options : [],
  formsAvailable: settings.form_links_available,
  formsOnThePage: settings.forms_can_be_framed && /^https:\/\//i.test(form.public_url?.trim() ?? ''),
  pages: WEBSITE_PAGES.map((page) => ({
    key: page.key,
    label: page.label,
    on: pageState(page, form, settings) === 'on',
  })),
});

// ============================================================================
// The form
// ============================================================================

export function toForm(settings: PublicSiteSettings): WebsiteForm {
  // A linked form that has since been unpublished or made private is no
  // longer among the options. It reads as "none", so the next save clears the
  // stale link instead of sending back an id the server would refuse.
  const offered = (id: string | null) => (id && settings.form_options.some((form) => form.id === id) ? id : '');
  return {
    enabled: settings.enabled,
    show_about: settings.show_about,
    show_contact: settings.show_contact,
    show_phone: settings.show_phone,
    show_email: settings.show_email,
    show_address: settings.show_address,
    show_member_login: settings.show_member_login,
    show_events: settings.show_events,
    show_join: settings.show_join,
    show_news: settings.show_news,
    show_minutes: settings.show_minutes,
    show_support: settings.show_support,
    show_history: settings.show_history,
    show_fundraising: settings.show_fundraising,
    theme: settings.theme,
    tagline: settings.tagline ?? '',
    welcome_text: settings.welcome_text ?? '',
    about_text: settings.about_text ?? '',
    emergency_notice: settings.emergency_notice ?? '',
    join_text: settings.join_text ?? '',
    contact_text: settings.contact_text ?? '',
    public_url: settings.public_url ?? '',
    support_text: settings.support_text ?? '',
    paypal_url: settings.paypal_url ?? '',
    venmo_url: settings.venmo_url ?? '',
    zeffy_url: settings.zeffy_url ?? '',
    door_color: settings.door_color ?? '',
    apparatus_color: settings.apparatus_color ?? '',
    apparatus_cab_color: settings.apparatus_cab_color ?? '',
    apparatus_stripe_color: settings.apparatus_stripe_color ?? '',
    apparatus_lettering: settings.apparatus_lettering ?? '',
    join_form_id: offered(settings.join_form_id),
    program_request_form_id: offered(settings.program_request_form_id),
  };
}

/** Every field the form owns, so a box that was emptied is cleared (CLAUDE.md pitfall #1, update half). */
export const toUpdate = (form: WebsiteForm): PublicSiteSettingsUpdate => ({
  ...form,
  tagline: blankToNull(form.tagline),
  welcome_text: blankToNull(form.welcome_text),
  about_text: blankToNull(form.about_text),
  emergency_notice: blankToNull(form.emergency_notice),
  join_text: blankToNull(form.join_text),
  contact_text: blankToNull(form.contact_text),
  public_url: blankToNull(form.public_url),
  support_text: blankToNull(form.support_text),
  paypal_url: blankToNull(form.paypal_url),
  venmo_url: blankToNull(form.venmo_url),
  zeffy_url: blankToNull(form.zeffy_url),
  door_color: blankToNull(form.door_color),
  apparatus_color: blankToNull(form.apparatus_color),
  apparatus_cab_color: blankToNull(form.apparatus_cab_color),
  apparatus_stripe_color: blankToNull(form.apparatus_stripe_color),
  apparatus_lettering: blankToNull(form.apparatus_lettering),
  join_form_id: blankToNull(form.join_form_id),
  program_request_form_id: blankToNull(form.program_request_form_id),
});

const comparable = (value: string | boolean) => (typeof value === 'string' ? value.trim() : value);

/** The screens holding a change that is not saved, in the order the editor lists them. */
export const changedScreens = (form: WebsiteForm, saved: WebsiteForm): ScreenKey[] => {
  const changed = new Set(
    FORM_FIELDS.filter((name) => comparable(form[name]) !== comparable(saved[name])).map((name) => SCREEN_OF[name])
  );
  const inOrder: ScreenKey[] = ['overview', 'look', ...EDITOR_PAGES.map((page) => page.key)];
  return inOrder.filter((screen) => changed.has(screen));
};
