import type { ReturnRequestItem } from '../types';

export const RETURN_REQUEST_TYPE_LABELS: Record<ReturnRequestItem['return_type'], string> = {
  assignment: 'Assignment',
  issuance: 'Issuance',
  checkout: 'Checkout',
};

export const RETURN_REQUEST_STATUS_LABELS: Record<ReturnRequestItem['status'], string> = {
  requested: 'Requested',
  received: 'Received',
  inspected: 'Inspected',
  denied: 'Denied',
  completed: 'Completed',
};

export const RETURN_REQUEST_STATUS_BADGES: Record<ReturnRequestItem['status'], string> = {
  requested: 'bg-yellow-500/10 text-yellow-800 dark:text-yellow-400',
  received: 'bg-green-500/10 text-green-800 dark:text-green-400',
  inspected: 'text-theme-text-muted',
  denied: 'bg-red-500/10 text-red-700 dark:text-red-400',
  completed: 'bg-blue-500/10 text-blue-700 dark:text-blue-400',
};
