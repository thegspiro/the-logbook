import type { ClearanceActivity } from '../constants/clearance';
import type { ClearanceReason } from '../constants/enums';

/** Why an officer may mark a member not cleared. Leave is read from the leave record. */
export type ClearanceHoldReason = Exclude<ClearanceReason, 'on_leave'>;

export interface ClearanceHold {
  id: string;
  reason: ClearanceHoldReason;
  state: 'proposed' | 'in_effect' | 'dismissed' | 'ended';
  note?: string | null;
  effective_at?: string | null;
  placed_by_name?: string | null;
  ended_at?: string | null;
  ended_by_name?: string | null;
  end_note?: string | null;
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
}

export interface ClearanceChange {
  clearance: MemberClearance;
  email_sent: boolean;
  shifts_released: number;
}
