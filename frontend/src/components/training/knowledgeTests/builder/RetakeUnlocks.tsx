import { useCallback, useState } from 'react';
import { LoadFailedNotice } from '@/components/training/LoadFailedNotice';
import { useConfirm } from '@/contexts/ConfirmContext';
import { useTimezone } from '@/hooks/useTimezone';
import { knowledgeTestService } from '@/services/knowledgeTestService';
import type { KnowledgeRetakeUnlock } from '@/types/knowledgeTest';
import { formatDateTime } from '@/utils/dateFormatting';
import { getErrorMessage } from '@/utils/errorHandling';
import { useBuilderLoad } from './useBuilderLoad';

/** The retakes an officer has unlocked and the member has not used yet.
 *  Nothing is drawn when there are none. */
export function RetakeUnlocks({ testId }: { testId: string }) {
  const load = useCallback(() => knowledgeTestService.listRetakeUnlocks(testId), [testId]);
  const { resource, reload } = useBuilderLoad(load, 'Could not load unlocked retakes');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const { confirm } = useConfirm();
  const timezone = useTimezone();

  if (resource.status === 'loading') return null;
  if (resource.status === 'error') return <LoadFailedNotice message={resource.message} onRetry={reload} />;
  const unused = resource.data.filter((unlock) => !unlock.used_by_attempt_id);
  if (!unused.length) return null;

  const withdraw = async (unlock: KnowledgeRetakeUnlock) => {
    const ok = await confirm({
      title: 'Withdraw this unlock?',
      message: `${unlock.user_name ?? 'This member'} goes back to waiting for an officer or the cooldown before another attempt.`,
      confirmLabel: 'Withdraw',
      cancelLabel: 'Keep it',
    });
    if (!ok) return;
    setBusy(true);
    setError('');
    try {
      await knowledgeTestService.deleteRetakeUnlock(testId, unlock.id);
      reload();
    } catch (err: unknown) {
      setError(getErrorMessage(err, 'Could not withdraw the unlock'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="card space-y-2 p-4" aria-label="Unlocked retakes">
      <h3 className="text-theme-text-primary font-semibold">Unlocked retakes not used yet</h3>
      {error && (
        <p role="alert" className="alert-danger">
          {error}
        </p>
      )}
      <ul className="space-y-2">
        {unused.map((unlock) => (
          <li key={unlock.id} className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0 text-sm">
              <p className="font-medium break-words">{unlock.user_name ?? 'Former member'}</p>
              <p className="text-theme-text-secondary break-words">
                {unlock.created_at && `Unlocked ${formatDateTime(unlock.created_at, timezone)}`}
                {unlock.note && ` · ${unlock.note}`}
              </p>
            </div>
            <button type="button" className="btn-secondary" disabled={busy} onClick={() => void withdraw(unlock)}>
              Withdraw
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
