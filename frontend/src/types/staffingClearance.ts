import type { ClearanceActivity } from '../constants/clearance';
import type { ClearanceReason } from '../constants/enums';

/** Why an officer may mark a member not cleared. Leave is read from the leave record. */
export type ClearanceHoldReason = Exclude<ClearanceReason, 'on_leave'>;

export type ClearanceHoldState = 'warned' | 'proposed' | 'in_effect' | 'dismissed' | 'ended';

export interface ClearanceHold {
  id: string;
  reason: ClearanceHoldReason;
  state: ClearanceHoldState;
  note?: string | null;
  effective_at?: string | null;
  placed_by_name?: string | null;
  /** Placed by the rule for new members, so no officer is named. */
  automatic?: boolean;
  ended_at?: string | null;
  ended_by_name?: string | null;
  end_note?: string | null;
  /** What lapsed, for a hold that came from a lapse. */
  label?: string | null;
  /** The lapse behind it was fixed; an officer has yet to confirm. */
  fixed_at?: string | null;
}

/** Something the member could be marked not cleared for. They are still cleared. */
export interface ClearanceLapse {
  id: string;
  state: ClearanceHoldState;
  label: string;
  lapses_on?: string | null;
  /** Null means they have not been told, so nobody can mark them for it yet. */
  warned_at?: string | null;
  grace_ends_on?: string | null;
}

export interface MemberClearance {
  /** False for a member who is not operational and whom nothing holds. */
  applies: boolean;
  cleared: boolean;
  /** False when the viewer may know only that the member is not cleared. */
  can_see_reason: boolean;
  /** Whether the viewer may end a reason. */
  can_change: boolean;
  /** Whether they may give a new one, which only an operational member can have. */
  can_add: boolean;
  reasons: ClearanceReason[];
  /** What the department stops for these reasons, crew seats aside. */
  stops: ClearanceActivity[];
  leave_start?: string | null;
  /** Null with `leave_start` set means the leave has no end date. */
  leave_end?: string | null;
  holds: ClearanceHold[];
  lapses: ClearanceLapse[];
}

export interface ClearanceChange {
  clearance: MemberClearance;
  email_sent: boolean;
  shifts_released: number;
}

/** One lapse or reason on the confirming officers' list. */
export interface ClearanceWaitingItem extends Omit<ClearanceLapse, 'id' | 'label'> {
  hold_id: string;
  reason: ClearanceHoldReason;
  label?: string | null;
  effective_at?: string | null;
  fixed_at?: string | null;
}

export interface ClearanceWaitingMember {
  user_id: string;
  member_name: string;
  /** Shifts they would be taken off if marked not cleared now. */
  future_shifts: number;
  /** Everything that held them is fixed. */
  ready: boolean;
  /** False on the viewer's own entry. */
  can_decide: boolean;
  items: ClearanceWaitingItem[];
}

interface LapseRule {
  enabled: boolean;
  warn_days: number;
  grace_days: number;
}

interface PickedLapseRule extends LapseRule {
  requirement_ids: string[];
}

/** Which lapses count against clearance, and how long each one waits. */
export interface ClearanceLapseSettings {
  minimum_notice_days: number;
  automatic_return: boolean;
  certification: PickedLapseRule;
  training: PickedLapseRule;
  activity: PickedLapseRule;
  /** No grace here: each screening requirement has its own. */
  physical: Omit<LapseRule, 'grace_days'>;
  meetings: { enabled: boolean; min_pct: number; months: number; grace_days: number };
  dues: LapseRule;
}
