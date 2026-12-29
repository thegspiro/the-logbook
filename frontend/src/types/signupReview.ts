/**
 * Imported sign-ups for officers to settle. snake_case, as the API sends them
 * (`backend/app/schemas/signup_review.py` carries no alias generator).
 */

export const SignupReviewKind = { SHIFT: 'shift', EVENT: 'event' } as const;
export type SignupReviewKind = (typeof SignupReviewKind)[keyof typeof SignupReviewKind];

export const SignupReviewStatus = {
  OPEN: 'open',
  MATCHED: 'matched',
  RECORDED: 'recorded',
  ABSENT: 'absent',
  COVERED: 'covered',
  DISMISSED: 'dismissed',
} as const;
export type SignupReviewStatus = (typeof SignupReviewStatus)[keyof typeof SignupReviewStatus];

export const SignupReviewView = { OPEN: 'open', MATCHED: 'matched', SETTLED: 'settled' } as const;
export type SignupReviewView = (typeof SignupReviewView)[keyof typeof SignupReviewView];

export interface SignupReviewItem {
  id: string;
  kind: SignupReviewKind;
  status: SignupReviewStatus;
  member_id: string;
  member: string;
  activity: string;
  title: string;
  starts_at: string;
  ends_at: string;
  /** False when the import gave only the date, so the times are fillers. */
  has_times: boolean;
  shift_id?: string | null;
  event_id?: string | null;
  /** What recorded time backs a matched sign-up. */
  matched_kind?: string | null;
  covered_by?: string | null;
  note?: string | null;
  resolved_by?: string | null;
  resolved_at?: string | null;
}

export interface SignupReviewMember {
  id: string;
  name: string;
}

export interface SignupReviewPage {
  items: SignupReviewItem[];
  total: number;
  /** How many more match but are older than the 18 months shown by default. */
  older: number;
  members: SignupReviewMember[];
}

export interface SignupReviewQuery {
  kind: SignupReviewKind;
  view: SignupReviewView;
  member_id?: string | undefined;
  date_from?: string | undefined;
  date_to?: string | undefined;
  include_older?: boolean | undefined;
  offset: number;
  limit: number;
}
