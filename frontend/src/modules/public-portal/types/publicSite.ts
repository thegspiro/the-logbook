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
  public_url: string | null;
  support_text: string | null;
  /** The department's own donation page at each provider; null shows no button. */
  paypal_url: string | null;
  venmo_url: string | null;
  zeffy_url: string | null;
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
}

export interface PublicSiteSettings extends PublicSiteSwitches, PublicSiteText, PublicSiteFormLinks {
  theme: string;
  themes: PublicSiteThemeOption[];
  form_options: PublicSiteFormOption[];
  /** False while no form can be linked: Forms is off, or the members' address is not public. */
  form_links_available: boolean;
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
