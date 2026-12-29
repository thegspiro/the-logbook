/**
 * The department's public website settings (`/api/v1/public-site/settings`).
 *
 * snake_case on the wire: `schemas/public_site.py` carries no alias generator.
 */

export interface PublicSiteThemeOption {
  value: string;
  label: string;
  description: string;
}

export interface PublicSiteContactOnRecord {
  phone: string | null;
  email: string | null;
  address_lines: string[];
}

export interface PublicSiteSwitches {
  enabled: boolean;
  show_about: boolean;
  show_contact: boolean;
  show_phone: boolean;
  show_email: boolean;
  show_address: boolean;
  show_member_login: boolean;
  show_events: boolean;
  show_join: boolean;
  show_news: boolean;
  show_minutes: boolean;
  show_support: boolean;
  show_history: boolean;
  show_fundraising: boolean;
}

export interface PublicSiteText {
  tagline: string | null;
  welcome_text: string | null;
  about_text: string | null;
  emergency_notice: string | null;
  join_text: string | null;
  contact_text: string | null;
  public_url: string | null;
  support_text: string | null;
  /** The department's own donation page at each provider; null shows no button. */
  paypal_url: string | null;
  venmo_url: string | null;
  zeffy_url: string | null;
  /** The fire station look's colors, each "#rrggbb"; null is the look's own. */
  door_color: string | null;
  apparatus_color: string | null;
  apparatus_cab_color: string | null;
  apparatus_stripe_color: string | null;
  /** Painted across the front of the drawn engine; null leaves it blank. */
  apparatus_lettering: string | null;
}

/** A set of colors to start from. The first is what null colors are shown as. */
export interface PublicSiteApparatusPreset {
  value: string;
  label: string;
  door_color: string;
  apparatus_color: string;
  apparatus_cab_color: string;
  apparatus_stripe_color: string;
}

export type PublicSitePhotoSlot = 'main' | 'join' | 'visit' | 'support' | 'about';
export type PublicSitePhotoFocus = 'center' | 'top' | 'bottom' | 'left' | 'right';

export interface PublicSitePhoto {
  id: string;
  alt_text: string;
  /** The part kept in view where a page crops the photo. */
  focus: PublicSitePhotoFocus;
  width: number;
  height: number;
  /** Changes when the picture does. */
  version: string;
}

/** The photo in each place that has one. */
export type PublicSitePhotos = Partial<Record<PublicSitePhotoSlot, PublicSitePhoto>>;

export interface PublicSitePhotoValues {
  /** null keeps the picture already there. */
  file: File | null;
  alt_text: string;
  focus: PublicSitePhotoFocus;
}

/** The public forms the website links to, by id; null links none. */
export interface PublicSiteFormLinks {
  join_form_id: string | null;
  program_request_form_id: string | null;
}

/** A published, public form the website may link to. */
export interface PublicSiteFormOption {
  id: string;
  name: string;
  /** Only a signed-in member may send it in, so on a page it is a button to its own page. */
  needs_sign_in: boolean;
}

export interface PublicSiteSettings extends PublicSiteSwitches, PublicSiteText, PublicSiteFormLinks {
  theme: string;
  themes: PublicSiteThemeOption[];
  apparatus_presets: PublicSiteApparatusPreset[];
  form_options: PublicSiteFormOption[];
  /** False while no form can be linked: Forms is off, or the members' address is not public. */
  form_links_available: boolean;
  /** False while the members' address is not one a form can be shown in a page from. */
  forms_can_be_framed: boolean;
  /** Whether the department posts its minutes publicly at all (a Minutes setting, not one of these). */
  minutes_posted_publicly: boolean;
  /** Whether History has any part the website can show switched on for the public (a History setting). */
  history_parts_public: boolean;
  /** Whether Fundraising has an active campaign marked for the public website (decided on each campaign). */
  fundraising_goals_public: boolean;
  contact_on_record: PublicSiteContactOnRecord;
  /** False when the installation holds more than one department. */
  servable: boolean;
}

/** Every field the settings form owns, sent whole on each save. */
export interface PublicSiteSettingsUpdate extends PublicSiteSwitches, PublicSiteText, PublicSiteFormLinks {
  theme: string;
}

/** Every page of the website (PublicSiteDraft in the backend's schemas). */
export type PublicSitePageName =
  'home' | 'about' | 'history' | 'events' | 'news' | 'minutes' | 'join' | 'support' | 'contact';

export type PublicSitePostStatus = 'draft' | 'published';

/** A news post for the public website. Its `slug` is its address, /news/<slug>. */
export interface PublicSitePost {
  id: string;
  title: string;
  slug: string;
  body: string;
  status: PublicSitePostStatus;
  /** On a published post this may be a time still to come; see `scheduled`. */
  published_at: string | null;
  /** Published for a time that has not come yet, so not on the website. */
  scheduled: boolean;
  photo: PublicSitePhoto | null;
  created_at: string;
  updated_at: string;
}

export interface PublicSitePostList {
  posts: PublicSitePost[];
  total: number;
  skip: number;
  limit: number;
}

/** Every field the post editor owns, sent whole on each save. */
export interface PublicSitePostValues {
  title: string;
  body: string;
  status: PublicSitePostStatus;
  /**
   * With status "published": a UTC instant still to come keeps the post off
   * the website until then, and null publishes it now. Left out, a waiting
   * post keeps its time.
   */
  publish_at?: string | null | undefined;
}
