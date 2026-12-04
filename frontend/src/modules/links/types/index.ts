/**
 * Link shortener types. snake_case, as `backend/app/schemas/short_link.py`
 * serializes them: that module carries no alias generator.
 */

export interface ShortLink {
  id: string;
  code: string;
  /** "/go/<code>". Joined to the address the app is being used on. */
  short_path: string;
  destination_url: string;
  title: string | null;
  is_active: boolean;
  expires_at: string | null;
  /** Whether a visitor is redirected right now: on, and not expired. */
  is_live: boolean;
  click_count: number;
  last_clicked_at: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface ShortLinkList {
  items: ShortLink[];
  total: number;
}

export interface ShortLinkCreate {
  destination_url: string;
  title?: string | undefined;
  code?: string | undefined;
  expires_at?: string | undefined;
}

/** An omitted key is left alone; a null clears it. */
export interface ShortLinkUpdate {
  destination_url?: string | undefined;
  title?: string | null | undefined;
  is_active?: boolean | undefined;
  expires_at?: string | null | undefined;
}

export interface DailyClicks {
  /** A calendar date in the department's timezone, "YYYY-MM-DD". */
  date: string;
  clicks: number;
}

export interface ClickBreakdownRow {
  label: string;
  clicks: number;
}

export interface ShortLinkStats {
  link: ShortLink;
  days: number;
  retention_days: number;
  /** People only; crawlers and link previews are in `bot_hits`. */
  total_clicks: number;
  unique_visitors: number;
  bot_hits: number;
  series: DailyClicks[];
  referrers: ClickBreakdownRow[];
  devices: ClickBreakdownRow[];
  browsers: ClickBreakdownRow[];
  operating_systems: ClickBreakdownRow[];
}
