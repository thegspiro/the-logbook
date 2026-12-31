/**
 * Clearance-to-staff values that only the clearance screens read. enums.ts is
 * downloaded before the first page can draw, so these stay out of it.
 */
import type { ClearanceReason } from './enums';

/** What can lapse and count against clearance (clearance_lapses.py). */
export const ClearanceLapseKind = {
  CERTIFICATION: 'certification',
  TRAINING: 'training',
  ACTIVITY: 'activity',
  PHYSICAL: 'physical',
  MEETINGS: 'meetings',
  DUES: 'dues',
} as const;
export type ClearanceLapseKind = (typeof ClearanceLapseKind)[keyof typeof ClearanceLapseKind];

/** What a department can choose to stop for a member who is not cleared. */
export const ClearanceActivity = {
  SHIFT_SIGNUP: 'shift_signup',
  TRAINING_SEATS: 'training_seats',
  EVENTS: 'events',
  REIMBURSEMENTS: 'reimbursements',
  STORE_ORDERS: 'store_orders',
} as const;
export type ClearanceActivity = (typeof ClearanceActivity)[keyof typeof ClearanceActivity];

/** Finishes "They cannot …", worded as the member's email words it. */
export const CLEARANCE_ACTIVITY_LABELS: Record<ClearanceActivity, string> = {
  shift_signup: 'sign up for a shift during the leave',
  training_seats: 'ride in a training seat',
  events: 'attend events other than training',
  reimbursements: 'ask for a reimbursement',
  store_orders: 'place a store order',
};

/** Worded as the member's email words them (staffing_clearance_notices.py). */
export const CLEARANCE_REASON_LABELS: Record<ClearanceReason, string> = {
  in_training: 'Still in training',
  on_leave: 'On a leave of absence',
  out_of_compliance: 'Out of compliance',
  officer_decision: "An officer's decision",
};
