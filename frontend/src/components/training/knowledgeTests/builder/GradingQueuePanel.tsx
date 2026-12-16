import { useCallback, useState } from 'react';
import { LoadFailedNotice } from '@/components/training/LoadFailedNotice';
import { useTimezone } from '@/hooks/useTimezone';
import { knowledgeTestService } from '@/services/knowledgeTestService';
import type { KnowledgeAttempt, KnowledgeAttemptSummary } from '@/types/knowledgeTest';
import { formatDateTime } from '@/utils/dateFormatting';
import { AttemptReviewDialog } from '../grading/AttemptReviewDialog';
import { RetakeUnlockDialog } from '../grading/RetakeUnlockDialog';
import { SelectField } from './BuilderFields';
import { useBuilderLoad } from './useBuilderLoad';

const loadQueue = () => knowledgeTestService.listReviewQueue();
const loadTests = () => knowledgeTestService.list();

interface AttemptRow extends KnowledgeAttemptSummary {
  testName: string;
  pendingCount?: number | undefined;
}

export function GradingQueuePanel() {
  const [testId, setTestId] = useState('');
  const [selected, setSelected] = useState<string | null>(null);
  const [unlock, setUnlock] = useState<AttemptRow | null>(null);
  const [unlocked, setUnlocked] = useState<AttemptRow | null>(null);
  const [updates, setUpdates] = useState<Record<string, KnowledgeAttempt>>({});
  const [autoScores, setAutoScores] = useState<Record<string, Record<string, number>>>({});
  const timezone = useTimezone();
  const queue = useBuilderLoad(loadQueue, 'Could not load the grading queue');
  const tests = useBuilderLoad(loadTests, 'Could not load the test filters');
  const waiting = queue.resource.status === 'ready' ? queue.resource.data : [];
  const test = tests.resource.status === 'ready' ? tests.resource.data.find((item) => item.id === testId) : undefined;
  const pending = waiting.filter((item) => (updates[item.id]?.status ?? item.status) === 'pending_review');

  const renderRows = (rows: AttemptRow[]) => (
    <ul className="space-y-2">
      {rows.map((row) => {
        const saved = updates[row.id];
        const attempt = saved ?? row;
        const pendingCount = saved?.pending_question_count ?? row.pendingCount;
        return (
          <li key={row.id} className="card flex flex-wrap items-center justify-between gap-3 p-4">
            <div className="min-w-0 space-y-1">
              <p className="font-semibold break-words">
                {row.user_name ?? 'Member'} · {row.testName}
              </p>
              <p className="text-theme-text-secondary text-sm">
                {attempt.status === 'pending_review'
                  ? 'Pending review'
                  : attempt.status === 'submitted'
                    ? 'Submitted'
                    : 'In progress'}
                {attempt.submitted_at && ` · ${formatDateTime(attempt.submitted_at, timezone)}`} · Attempt{' '}
                {attempt.attempt_number}
              </p>
              <p className="text-theme-text-secondary text-sm">
                {attempt.score !== null ? `Score: ${attempt.score}%` : 'Score not finalized'}
                {saved?.points_earned != null &&
                  saved.points_possible != null &&
                  ` · ${saved.points_earned} of ${saved.points_possible} points`}
                {pendingCount !== undefined && ` · ${pendingCount} awaiting review`}
              </p>
            </div>
            {attempt.status !== 'in_progress' && (
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => setSelected(row.id)}
                  aria-label={`Review attempt for ${row.user_name ?? 'member'}, ${row.testName}, attempt ${row.attempt_number}`}
                >
                  Review attempt
                </button>
                {attempt.status === 'submitted' && !attempt.passed && (
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={() => {
                      setUnlocked(null);
                      setUnlock(row);
                    }}
                    aria-label={`Unlock retake for ${row.user_name ?? 'member'}, ${row.testName}, attempt ${row.attempt_number}`}
                  >
                    Unlock retake
                  </button>
                )}
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );

  return (
    <section className="space-y-4">
      <header>
        <h2 className="text-theme-text-primary font-semibold">Grading Queue</h2>
        <p className="text-theme-text-muted text-sm">
          Review pending submissions or select a test to see its attempt history.
        </p>
      </header>
      {tests.resource.status === 'error' && (
        <LoadFailedNotice message={tests.resource.message} onRetry={tests.reload} />
      )}
      {tests.resource.status === 'ready' && (
        <SelectField label="Filter by test" value={testId} change={setTestId}>
          <option value="">All tests — pending review</option>
          {tests.resource.data.map((item) => (
            <option key={item.id} value={item.id}>
              {item.name}
            </option>
          ))}
        </SelectField>
      )}
      {unlocked && (
        <p role="status" className="alert-success">
          Retake unlocked for {unlocked.user_name ?? 'the member'} on {unlocked.testName}.
        </p>
      )}
      {test ? (
        <TestAttempts
          key={test.id}
          testId={test.id}
          testName={test.name}
          pendingCounts={new Map(waiting.map((item) => [item.id, item.pending_question_count]))}
          renderRows={renderRows}
        />
      ) : (
        <>
          {queue.resource.status === 'loading' && <p role="status">Loading grading queue…</p>}
          {queue.resource.status === 'error' && (
            <LoadFailedNotice message={queue.resource.message} onRetry={queue.reload} />
          )}
          {queue.resource.status === 'ready' &&
            (pending.length ? (
              renderRows(
                pending.map((item) => ({
                  ...item,
                  testName: item.test_name,
                  pendingCount: item.pending_question_count,
                }))
              )
            ) : (
              <p className="text-theme-text-muted">No attempts awaiting review.</p>
            ))}
        </>
      )}
      {selected && (
        <AttemptReviewDialog
          key={selected}
          id={selected}
          onClose={() => setSelected(null)}
          autoScores={autoScores[selected] ?? {}}
          onSaved={(next, originals) => {
            setAutoScores((previous) => ({ ...previous, [next.id]: { ...previous[next.id], ...originals } }));
            setUpdates((previous) => ({ ...previous, [next.id]: next }));
          }}
        />
      )}
      {unlock && (
        <RetakeUnlockDialog
          testId={unlock.test_id}
          userId={unlock.user_id}
          name={unlock.user_name ?? 'member'}
          testName={unlock.testName}
          onClose={() => setUnlock(null)}
          onUnlocked={() => {
            setUnlock(null);
            setUnlocked(unlock);
          }}
        />
      )}
    </section>
  );
}

function TestAttempts({
  testId,
  testName,
  pendingCounts,
  renderRows,
}: {
  testId: string;
  testName: string;
  pendingCounts: Map<string, number>;
  renderRows: (rows: AttemptRow[]) => React.ReactNode;
}) {
  const load = useCallback(() => knowledgeTestService.listAttempts(testId), [testId]);
  const { resource, reload } = useBuilderLoad(load, 'Could not load attempts for this test');
  if (resource.status === 'loading') return <p role="status">Loading test attempts…</p>;
  if (resource.status === 'error') return <LoadFailedNotice message={resource.message} onRetry={reload} />;
  if (!resource.data.length) return <p className="text-theme-text-muted">No attempts for this test.</p>;
  return renderRows(
    resource.data.map((attempt) => ({
      ...attempt,
      testName,
      pendingCount: pendingCounts.get(attempt.id) ?? (attempt.status === 'submitted' ? 0 : undefined),
    }))
  );
}
