import type { MeetingType } from '../modules/minutes/types/minutes';

/** Backend `ReviewState` (schemas/past_meetings.py). */
export const PastMeetingState = {
  PENDING: 'pending',
  CONFIRMED: 'confirmed',
  DISMISSED: 'dismissed',
} as const;
export type PastMeetingState = (typeof PastMeetingState)[keyof typeof PastMeetingState];

export interface PastMeetingSummary {
  id: string;
  title: string;
  meeting_type: MeetingType;
  /** Calendar date, YYYY-MM-DD. */
  meeting_date: string;
  state: PastMeetingState;
  present: number;
  recorded: number;
  imported: boolean;
  confirmed_by_name: string | null;
  confirmed_at: string | null;
}

export interface PastMeetingList {
  meetings: PastMeetingSummary[];
  total: number;
  counts: Record<PastMeetingState, number>;
}

export interface PastMeetingMember {
  user_id: string;
  name: string;
  present: boolean;
  excused: boolean;
  excused_reason: string | null;
  joined_after: boolean;
  excused_by_request: boolean;
}

export interface PastMeetingDetail extends PastMeetingSummary {
  members: PastMeetingMember[];
  may_excuse_self: boolean;
  approved: boolean;
}

export interface PastMeetingCreate {
  meeting_date: string;
  meeting_type: MeetingType;
  title?: string | undefined;
}

export interface NameCandidate {
  user_id: string;
  name: string;
}

export interface PastMeetingName {
  text: string;
  match: NameCandidate | null;
  candidates: NameCandidate[];
}

/** The whole roll: a member in neither list is recorded absent. */
export interface PastMeetingConfirm {
  present_user_ids: string[];
  excused: { user_id: string; reason: string }[];
}
