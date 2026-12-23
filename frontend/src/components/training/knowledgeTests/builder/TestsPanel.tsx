import { useState } from 'react';
import { BookOpenCheck, Pencil, Plus, Trash2 } from 'lucide-react';
import { LoadFailedNotice } from '@/components/training/LoadFailedNotice';
import { EmptyState } from '@/components/ux/EmptyState';
import { useConfirm } from '@/contexts/ConfirmContext';
import { trainingProgramService } from '@/services/api';
import { knowledgeTestService } from '@/services/knowledgeTestService';
import type { KnowledgeTest } from '@/types/knowledgeTest';
import { getErrorMessage } from '@/utils/errorHandling';
import { TestDetailsPanel } from './TestDetailsPanel';
import { TestSettingsEditor } from './TestSettingsEditor';
import { KNOWLEDGE_TEST_STATUS_LABELS } from '@/utils/knowledgeTestForm';
import { useBuilderLoad } from './useBuilderLoad';

const loadRequirements = async () =>
  (await trainingProgramService.getRequirementsEnhanced({ requirement_type: 'knowledge_test' })).filter(
    (requirement) => requirement.requirement_type === 'knowledge_test'
  );
const loadTests = () => knowledgeTestService.list();
const loadBanks = () => knowledgeTestService.listBanks();
const loadCategories = () => knowledgeTestService.listCategories();

export function TestsPanel() {
  const tests = useBuilderLoad(loadTests, 'Could not load knowledge tests');
  const bankList = useBuilderLoad(loadBanks, 'Could not load reusable question banks');
  const categoryList = useBuilderLoad(loadCategories, 'Could not load topics');
  const requirementList = useBuilderLoad(loadRequirements, 'Could not load knowledge-test requirements');
  const [selected, setSelected] = useState<{ id: string; settings: boolean } | null>(null);
  const [creating, setCreating] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState('');
  const { confirm } = useConfirm();

  const remove = async (test: KnowledgeTest) => {
    if (deleting) return;
    const ok = await confirm({
      title: 'Delete test?',
      message: `"${test.name}" and its owned questions will be deleted. Reusable banks are kept.`,
      confirmLabel: 'Delete test',
      cancelLabel: 'Keep it',
      variant: 'danger',
    });
    if (!ok) return;
    setDeleting(true);
    setError('');
    try {
      await knowledgeTestService.remove(test.id);
      tests.reload();
    } catch (err: unknown) {
      setError(getErrorMessage(err, 'Could not delete the test'));
    } finally {
      setDeleting(false);
    }
  };

  const banks = bankList.resource.status === 'ready' ? bankList.resource.data : [];
  const categories = categoryList.resource.status === 'ready' ? categoryList.resource.data : [];
  const requirements = requirementList.resource.status === 'ready' ? requirementList.resource.data : [];
  const missingReferences = [bankList, categoryList, requirementList];

  return (
    <div className="space-y-4">
      {missingReferences.map((entry) =>
        entry.resource.status === 'error' ? (
          <LoadFailedNotice key={entry.resource.message} message={entry.resource.message} onRetry={entry.reload} />
        ) : null
      )}
      {selected ? (
        <TestDetailsPanel
          key={selected.id}
          testId={selected.id}
          openSettings={selected.settings}
          banks={banks}
          categories={categories}
          requirements={requirements}
          onBack={() => {
            setSelected(null);
            tests.reload();
          }}
        />
      ) : (
        <>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-theme-text-primary text-lg font-semibold">Tests</h2>
              <p className="text-theme-text-secondary text-sm">
                Build and publish online tests that count toward training requirements.
              </p>
            </div>
            <button
              type="button"
              className="btn-primary inline-flex items-center gap-2"
              onClick={() => setCreating(true)}
            >
              <Plus className="h-4 w-4" aria-hidden="true" /> New test
            </button>
          </div>
          {error && (
            <p className="text-theme-alert-danger-text text-sm" role="alert">
              {error}
            </p>
          )}
          {tests.resource.status === 'loading' && (
            <p className="text-theme-text-muted" role="status">
              Loading knowledge tests…
            </p>
          )}
          {tests.resource.status === 'error' && (
            <LoadFailedNotice message={tests.resource.message} onRetry={tests.reload} />
          )}
          {tests.resource.status === 'ready' &&
            (tests.resource.data.length === 0 ? (
              <EmptyState
                icon={BookOpenCheck}
                title="No knowledge tests yet"
                description="Create a test, add its questions, and publish it for members to take."
                actions={[{ label: 'New test', onClick: () => setCreating(true), icon: Plus }]}
              />
            ) : (
              <ul className="card-grid">
                {tests.resource.data.map((test) => (
                  <li key={test.id} className="card flex flex-col gap-2 p-4">
                    <div className="flex items-start justify-between gap-2">
                      <h3 className="text-theme-text-primary font-semibold break-words">{test.name}</h3>
                      <span className="badge bg-theme-surface-secondary text-theme-text-secondary">
                        {KNOWLEDGE_TEST_STATUS_LABELS[test.status]}
                      </span>
                    </div>
                    <p className="text-theme-text-secondary text-sm">
                      {test.active_question_count} active question{test.active_question_count === 1 ? '' : 's'} ·{' '}
                      {test.attempt_count} attempt{test.attempt_count === 1 ? '' : 's'} · pass at{' '}
                      {test.effective_passing_score}%
                    </p>
                    {test.requirements.length > 0 && (
                      <p className="text-theme-text-muted text-sm">
                        Counts toward: {test.requirements.map((item) => item.name).join(', ')}
                      </p>
                    )}
                    <div className="mt-auto flex flex-wrap gap-2 pt-2">
                      <button
                        type="button"
                        className="btn-primary"
                        onClick={() => setSelected({ id: test.id, settings: false })}
                      >
                        Questions &amp; results
                      </button>
                      <button
                        type="button"
                        className="btn-secondary inline-flex items-center gap-2"
                        onClick={() => setSelected({ id: test.id, settings: true })}
                      >
                        <Pencil className="h-4 w-4" aria-hidden="true" /> Settings
                      </button>
                      {test.attempt_count === 0 && (
                        <button
                          type="button"
                          className="btn-secondary inline-flex items-center gap-2"
                          disabled={deleting}
                          onClick={() => void remove(test)}
                        >
                          <Trash2 className="h-4 w-4" aria-hidden="true" /> Delete
                        </button>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            ))}
        </>
      )}
      {creating && (
        <TestSettingsEditor
          test="new"
          banks={banks}
          categories={categories}
          requirements={requirements}
          onClose={() => setCreating(false)}
          onSave={async (data) => {
            const created = await knowledgeTestService.create(data);
            setSelected({ id: created.id, settings: false });
          }}
        />
      )}
    </div>
  );
}
