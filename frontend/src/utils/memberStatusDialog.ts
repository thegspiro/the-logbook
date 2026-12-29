import { UserStatus } from '../constants/enums';

export type MemberStatusDialog = 'change' | 'reactivate' | 'anonymize';

/**
 * No ordinary status change leads out of `archived` (the backend refuses every
 * one), so the only useful dialog there is reactivation.
 *
 * Settled when the dialog is opened, not while it is up: reactivating re-reads
 * the member before the dialog closes, and the new status would otherwise swap
 * in the change dialog underneath the officer.
 */
export const statusDialogFor = (status: string): MemberStatusDialog =>
  status === UserStatus.ARCHIVED ? 'reactivate' : 'change';
