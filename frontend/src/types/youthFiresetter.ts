/**
 * Juvenile firesetter intervention cases (owner decisions, 2026-11-29).
 * snake_case, matching the backend's schemas/youth_firesetter.py.
 */

export interface YouthFiresetterSession {
  id: string;
  /** "YYYY-MM-DD", a date on the department's calendar. */
  held_on: string;
  minutes: number | null;
  delivered_by: string | null;
  delivered_by_name: string | null;
}

export interface YouthFiresetterCase {
  id: string;
  referred_on: string;
  referral_source: string;
  /** First name only: a surname is not part of the minimal case. Null once cleared. */
  child_first_name: string | null;
  child_age: number | null;
  guardian_name: string | null;
  guardian_phone: string | null;
  guardian_email: string | null;
  notes: string | null;
  referred_on_to: string;
  status: 'open' | 'closed';
  closed_on: string | null;
  outcome: string | null;
  /** The identifying details were cleared after the retention period; read-only from then. */
  details_cleared: boolean;
  sessions: YouthFiresetterSession[];
  created_at: string;
}

export interface YouthFiresetterCaseList {
  items: YouthFiresetterCase[];
  total: number;
}

export interface YouthFiresetterOption {
  value: string;
  label: string;
}

export interface YouthFiresetterFormOptions {
  referral_sources: YouthFiresetterOption[];
  referred_on_to: YouthFiresetterOption[];
  outcomes: YouthFiresetterOption[];
  members: { id: string; name: string }[];
  retention_months: number;
}

export interface YouthFiresetterCaseCreate {
  referred_on: string;
  referral_source: string;
  child_first_name?: string | undefined;
  child_age?: number | undefined;
  guardian_name?: string | undefined;
  guardian_phone?: string | undefined;
  guardian_email?: string | undefined;
  notes?: string | undefined;
  referred_on_to?: string | undefined;
}

/** A PATCH: an omitted key is left alone and null clears it (pitfall #1). */
export interface YouthFiresetterCaseUpdate {
  referred_on?: string | undefined;
  referral_source?: string | undefined;
  child_first_name?: string | null | undefined;
  child_age?: number | null | undefined;
  guardian_name?: string | null | undefined;
  guardian_phone?: string | null | undefined;
  guardian_email?: string | null | undefined;
  notes?: string | null | undefined;
  referred_on_to?: string | undefined;
  status?: 'open' | 'closed' | undefined;
  closed_on?: string | null | undefined;
  outcome?: string | null | undefined;
}

export interface YouthFiresetterSessionCreate {
  held_on: string;
  minutes?: number | undefined;
  delivered_by?: string | undefined;
}
