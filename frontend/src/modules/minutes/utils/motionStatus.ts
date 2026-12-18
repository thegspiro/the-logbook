import type { MotionStatus } from '../types/minutes';

export const MOTION_STATUS_LABELS: Record<MotionStatus, string> = {
  pending: 'Pending',
  passed: 'Passed',
  failed: 'Failed',
  tabled: 'Tabled',
  withdrawn: 'Withdrawn',
};
