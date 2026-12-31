import { useCallback } from 'react';
import { useConfirm } from '../contexts/ConfirmContext';
import { saveBeforeSignOut } from '../utils/unsavedEntries';
import { useSkillsLogoutGuard } from './useSkillsLogoutGuard';

/**
 * What an interactive sign-out does before the session ends: save what the open
 * page saves by itself, ask about entries that would be lost, then ask about
 * unsent skills evaluations. Resolves true when sign-out may go ahead.
 */
export function useSignOutGuard(): () => Promise<boolean> {
  const { confirm } = useConfirm();
  const skillsMayGo = useSkillsLogoutGuard();
  return useCallback(async () => {
    const saved = await saveBeforeSignOut();
    if (saved === 'stay') return false;
    if (
      !saved &&
      !(await confirm({
        title: 'Sign out without saving?',
        message: 'What you entered on this page has not been saved. Signing out discards it.',
        confirmLabel: 'Sign out and discard',
        cancelLabel: 'Stay signed in',
        variant: 'danger',
      }))
    ) {
      return false;
    }
    return skillsMayGo();
  }, [confirm, skillsMayGo]);
}
