import { useCallback, useState } from 'react';
import { ArrowLeft, Pencil } from 'lucide-react';
import { Link } from 'react-router';
import { LoadFailedNotice } from '@/components/training/LoadFailedNotice';
import { useTimezone } from '@/hooks/useTimezone';
import { knowledgeTestService } from '@/services/knowledgeTestService';
import type {
  KnowledgeAttemptSummary,
  KnowledgeBank,
  KnowledgeCategory,
  KnowledgeTestDetail,
  KnowledgeTestStatus,
  KnowledgeTestUsage,
} from '@/types/knowledgeTest';
import type { TrainingRequirementEnhanced } from '@/types/training';
import { formatDateTime } from '@/utils/dateFormatting';
import { getErrorMessage } from '@/utils/errorHandling';
import { describeLeaves } from '../shared/leaves';
import { OwnedContentPanel } from './OwnedContentPanel';
import { TestSettingsEditor } from './TestSettingsEditor';
import { RetakeUnlocks } from './RetakeUnlocks';
import { KNOWLEDGE_TEST_STATUS_LABELS } from '@/utils/knowledgeTestForm';
import { useBuilderLoad } from './useBuilderLoad';

interface TestDetailsPanelProps {
  testId: string;
  openSettings: boolean;
  categories: KnowledgeCategory[];
  banks: KnowledgeBank[];
  requirements: TrainingRequirementEnhanced[];
  onBack: () => void;
}

export function TestDetailsPanel({
  testId,
  openSettings,
  categories,
  banks,
  requirements,
  onBack,
}: TestDetailsPanelProps) {
  const [editing, setEditing] = useState(openSettings);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const loadDetail = useCallback(async () => {
    const test = await knowledgeTestService.get(testId);
    if (!('questions' in test)) throw new Error('You do not have access to edit this test.');
    return test;
  }, [testId]);
  const loadUsage = useCallback(() => knowledgeTestService.getUsage(testId), [testId]);
  const loadAttempts = useCallback(() => knowledgeTestService.listAttempts(testId), [testId]);
  const detail = useBuilderLoad(loadDetail, 'Could not load test details');
  const usage = useBuilderLoad(loadUsage, 'Could not load linked requirements and pipelines');
  const attempts = useBuilderLoad(loadAttempts, 'Could not load attempt results');

  const changeStatus = async (status: KnowledgeTestStatus) => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      detail.adopt(await knowledgeTestService.update(testId, { status }));
    } catch (err: unknown) {
      setError(getErrorMessage(err, 'Could not change test status'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      <button type="button" className="btn-secondary inline-flex items-center gap-2" onClick={onBack}>
        <ArrowLeft className="h-4 w-4" aria-hidden="true" /> All tests
      </button>
      {detail.resource.status === 'loading' && (
        <p className="text-theme-text-muted" role="status">
          Loading test…
        </p>
      )}
      {detail.resource.status === 'error' && (
        <LoadFailedNotice message={detail.resource.message} onRetry={detail.reload} />
      )}
      {detail.resource.status === 'ready' && (
        <TestOverview
          test={detail.resource.data}
          busy={busy}
          openSettings={() => setEditing(true)}
          changeStatus={changeStatus}
        />
      )}
      {error && (
        <p className="text-theme-alert-danger-text text-sm" role="alert">
          {error}
        </p>
      )}
      {detail.resource.status === 'ready' && (
        <>
          <section className="card space-y-2 p-4" aria-label="Test usage">
            <h3 className="text-theme-text-primary font-semibold">Test usage</h3>
            {usage.resource.status === 'loading' && (
              <p className="text-theme-text-muted text-sm" role="status">
                Loading test usage…
              </p>
            )}
            {usage.resource.status === 'error' && (
              <LoadFailedNotice message={usage.resource.message} onRetry={usage.reload} />
            )}
            {usage.resource.status === 'ready' && <TestUsage usage={usage.resource.data} />}
          </section>
          <OwnedContentPanel
            questions={detail.resource.data.questions}
            scenarios={detail.resource.data.scenarios}
            categories={categories}
            saveQuestion={async (id, data) =>
              detail.adopt(
                id
                  ? await knowledgeTestService.replaceQuestion(testId, id, data)
                  : await knowledgeTestService.addQuestion(testId, data)
              )
            }
            deleteQuestion={async (id) => detail.adopt(await knowledgeTestService.deleteQuestion(testId, id))}
            saveScenario={async (id, data) =>
              detail.adopt(
                id
                  ? await knowledgeTestService.replaceScenario(testId, id, data)
                  : await knowledgeTestService.addScenario(testId, data)
              )
            }
            deleteScenario={async (id) => detail.adopt(await knowledgeTestService.deleteScenario(testId, id))}
          />
          <section className="space-y-2" aria-label="Results">
            <h3 className="text-theme-text-primary font-semibold">Results</h3>
            {attempts.resource.status === 'loading' && (
              <p className="text-theme-text-muted text-sm" role="status">
                Loading results…
              </p>
            )}
            {attempts.resource.status === 'error' && (
              <LoadFailedNotice message={attempts.resource.message} onRetry={attempts.reload} />
            )}
            {attempts.resource.status === 'ready' && <AttemptResults attempts={attempts.resource.data} />}
          </section>
          <RetakeUnlocks testId={testId} />
          {editing && (
            <TestSettingsEditor
              test={detail.resource.data}
              banks={banks}
              categories={categories}
              requirements={requirements}
              onClose={() => setEditing(false)}
              onSave={async (data) => {
                detail.adopt(await knowledgeTestService.update(testId, data));
                usage.reload();
              }}
            />
          )}
        </>
      )}
    </div>
  );
}

function TestOverview({
  test,
  busy,
  openSettings,
  changeStatus,
}: {
  test: KnowledgeTestDetail;
  busy: boolean;
  openSettings: () => void;
  changeStatus: (status: KnowledgeTestStatus) => Promise<void>;
}) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <h2 className="text-theme-text-primary text-lg font-semibold break-words">{test.name}</h2>
        <p className="text-theme-text-secondary text-sm">
          {KNOWLEDGE_TEST_STATUS_LABELS[test.status]} · {test.drawable_unit_count} question
          {test.drawable_unit_count === 1 ? '' : 's'} to draw from (a scenario counts as one) · pass at{' '}
          {test.effective_passing_score}%
        </p>
        {test.banks.length > 0 && (
          <p className="text-theme-text-muted text-sm">Banks: {test.banks.map((bank) => bank.name).join(', ')}</p>
        )}
      </div>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className="btn-secondary inline-flex items-center gap-2"
          disabled={busy}
          onClick={openSettings}
        >
          <Pencil className="h-4 w-4" aria-hidden="true" /> Settings
        </button>
        {test.status !== 'published' ? (
          <button type="button" className="btn-primary" disabled={busy} onClick={() => void changeStatus('published')}>
            Publish
          </button>
        ) : (
          <button type="button" className="btn-secondary" disabled={busy} onClick={() => void changeStatus('draft')}>
            Unpublish
          </button>
        )}
        {test.status !== 'archived' && (
          <button type="button" className="btn-secondary" disabled={busy} onClick={() => void changeStatus('archived')}>
            Archive
          </button>
        )}
      </div>
    </div>
  );
}

function TestUsage({ usage }: { usage: KnowledgeTestUsage }) {
  const programs = [...new Map(usage.programs.map((program) => [program.id, program])).values()];
  return (
    <div className="grid gap-3 text-sm sm:grid-cols-2">
      <div>
        <h4 className="font-medium">Linked requirements</h4>
        {usage.requirements.length ? (
          <ul className="list-disc pl-5">
            {usage.requirements.map((requirement) => (
              <li key={requirement.id}>{requirement.name}</li>
            ))}
          </ul>
        ) : (
          <p className="text-theme-text-muted">No linked requirements.</p>
        )}
      </div>
      <div>
        <h4 className="font-medium">Linked pipelines</h4>
        {programs.length ? (
          <ul className="list-disc pl-5">
            {programs.map((program) => (
              <li key={program.id}>
                <Link className="text-theme-text-primary underline" to={`/training/programs/${program.id}`}>
                  {program.name}
                </Link>
                {' · '}
                {[...new Set(usage.programs.filter((link) => link.id === program.id).map((link) => link.via))].join(
                  ' and '
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-theme-text-muted">
            No linked pipelines. A pipeline can use the test through a linked requirement or a milestone.
          </p>
        )}
      </div>
    </div>
  );
}

function AttemptResults({ attempts }: { attempts: KnowledgeAttemptSummary[] }) {
  const timezone = useTimezone();
  if (!attempts.length) return <p className="text-theme-text-muted text-sm">Nobody has taken this test yet.</p>;
  return (
    <table className="rwd-table w-full text-sm">
      <thead>
        <tr className="text-theme-text-muted text-left">
          <th scope="col">Member</th>
          <th scope="col">Started</th>
          <th scope="col">Score</th>
          <th scope="col">Left the test</th>
          <th scope="col">Requirement</th>
        </tr>
      </thead>
      <tbody>
        {attempts.map((attempt) => (
          <tr key={attempt.id} className="border-theme-surface-border border-t">
            <td data-label="Member">{attempt.user_name ?? '—'}</td>
            <td data-label="Started">{formatDateTime(attempt.started_at, timezone)}</td>
            <td data-label="Score">
              {attempt.status === 'in_progress'
                ? 'In progress'
                : attempt.status === 'pending_review'
                  ? 'Pending review'
                  : attempt.score === null
                    ? '—'
                    : `${attempt.score}% (${attempt.passed ? 'pass' : 'fail'})`}
            </td>
            <td data-label="Left the test">{describeLeaves(attempt)}</td>
            <td data-label="Requirement">{attempt.credited ? 'Recorded' : (attempt.credit_note ?? '—')}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
