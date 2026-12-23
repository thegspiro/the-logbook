/**
 * The way out of a full-page form nothing drafts: closing or reloading the tab
 * warns, and the form's own Cancel and back link ask before discarding what
 * was entered.
 */

import { useNavigate } from 'react-router';
import { useDiscardGuard } from '@/hooks/useDiscardGuard';
import { useUnsavedChanges } from '@/hooks/useUnsavedChanges';

export function useLeaveForm(isDirty: boolean, to: string): () => void {
  const navigate = useNavigate();
  useUnsavedChanges({ hasChanges: isDirty });
  return useDiscardGuard({
    isDirty,
    onClose: () => void navigate(to),
    message: 'What you entered in this form has not been saved. Leaving it will lose it.',
  });
}
