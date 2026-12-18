import { useState } from 'react';
import { Plus } from 'lucide-react';
import { LoadFailedNotice } from '@/components/training/LoadFailedNotice';
import { useConfirm } from '@/contexts/ConfirmContext';
import { knowledgeTestService } from '@/services/knowledgeTestService';
import type { KnowledgeBank, KnowledgeCategory } from '@/types/knowledgeTest';
import { getErrorMessage } from '@/utils/errorHandling';
import { BankDetailsPanel, BankUsage } from './BankDetailsPanel';
import { LibraryEntryEditor } from './LibraryEntryEditor';
import { useBuilderLoad } from './useBuilderLoad';

const loadBanks = () => knowledgeTestService.listBanks();
const loadTopics = () => knowledgeTestService.listCategories();

export function QuestionLibraryPanel() {
  const banks = useBuilderLoad(loadBanks, 'Could not load question banks');
  const topics = useBuilderLoad(loadTopics, 'Could not load topics');
  const [bankId, setBankId] = useState<string | null>(null);
  const [creatingBank, setCreatingBank] = useState(false);
  const [editingTopic, setEditingTopic] = useState<KnowledgeCategory | 'new' | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const { confirm } = useConfirm();

  const remove = async (entry: KnowledgeBank | KnowledgeCategory) => {
    if (busy || ('tests' in entry && entry.tests.length)) return;
    const isBank = 'tests' in entry;
    const noun = isBank ? 'question bank' : 'topic';
    const ok = await confirm({
      title: `Delete ${noun}?`,
      confirmLabel: `Delete ${noun}`,
      variant: 'danger',
      message: isBank
        ? `"${entry.name}" and its owned questions will be deleted.`
        : `"${entry.name}" will be deleted. Questions tagged with it will become untagged.`,
    });
    if (!ok) return;
    setBusy(true);
    setError('');
    try {
      if (isBank) {
        await knowledgeTestService.deleteBank(entry.id);
        banks.reload();
      } else {
        await knowledgeTestService.deleteCategory(entry.id);
        topics.reload();
      }
    } catch (err: unknown) {
      setError(getErrorMessage(err, `Could not delete the ${noun}`));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      {topics.resource.status === 'error' && (
        <LoadFailedNotice message={topics.resource.message} onRetry={topics.reload} />
      )}
      {bankId ? (
        <BankDetailsPanel
          key={bankId}
          bankId={bankId}
          categories={topics.resource.status === 'ready' ? topics.resource.data : []}
          onBack={() => {
            setBankId(null);
            banks.reload();
            topics.reload();
          }}
        />
      ) : (
        <>
          {error && (
            <p className="text-theme-alert-danger-text text-sm" role="alert">
              {error}
            </p>
          )}
          <section className="space-y-3" aria-label="Question banks">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-theme-text-primary text-lg font-semibold">Question banks</h2>
                <p className="text-theme-text-secondary text-sm">
                  Keep reusable questions and scenarios in one place and link them to multiple tests.
                </p>
              </div>
              <button
                type="button"
                className="btn-primary inline-flex items-center gap-2"
                disabled={busy}
                onClick={() => setCreatingBank(true)}
              >
                <Plus className="h-4 w-4" aria-hidden="true" /> New bank
              </button>
            </div>
            {banks.resource.status === 'loading' && (
              <p className="text-theme-text-muted" role="status">
                Loading question banks…
              </p>
            )}
            {banks.resource.status === 'error' && (
              <LoadFailedNotice message={banks.resource.message} onRetry={banks.reload} />
            )}
            {banks.resource.status === 'ready' &&
              (banks.resource.data.length === 0 ? (
                <p className="text-theme-text-muted text-sm">No reusable question banks yet.</p>
              ) : (
                <ul className="card-grid">
                  {banks.resource.data.map((bank) => (
                    <li key={bank.id} className="card space-y-2 p-4">
                      <h3 className="text-theme-text-primary font-semibold break-words">{bank.name}</h3>
                      {bank.description && <p className="text-theme-text-secondary text-sm">{bank.description}</p>}
                      <p className="text-theme-text-muted text-sm">
                        {bank.active_question_count} active of {bank.question_count} questions
                        {bank.active ? '' : ' · Inactive'}
                      </p>
                      <BankUsage bank={bank} />
                      <div className="flex flex-wrap gap-2">
                        <button type="button" className="btn-secondary" onClick={() => setBankId(bank.id)}>
                          Open bank
                        </button>
                        <button
                          type="button"
                          className="btn-secondary"
                          disabled={busy || bank.tests.length > 0}
                          aria-label={`Delete bank ${bank.name}`}
                          onClick={() => void remove(bank)}
                        >
                          Delete bank
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              ))}
          </section>
          <section className="space-y-3" aria-label="Topics">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-theme-text-primary text-lg font-semibold">Topics</h2>
                <p className="text-theme-text-secondary text-sm">
                  Tag questions and scenarios for topic-based draw quotas.
                </p>
              </div>
              <button
                type="button"
                className="btn-primary inline-flex items-center gap-2"
                disabled={busy}
                onClick={() => setEditingTopic('new')}
              >
                <Plus className="h-4 w-4" aria-hidden="true" /> New topic
              </button>
            </div>
            {topics.resource.status === 'loading' && (
              <p className="text-theme-text-muted" role="status">
                Loading topics…
              </p>
            )}
            {topics.resource.status === 'ready' &&
              (topics.resource.data.length === 0 ? (
                <p className="text-theme-text-muted text-sm">No topics yet.</p>
              ) : (
                <ul className="card-grid">
                  {topics.resource.data.map((topic) => (
                    <li key={topic.id} className="card space-y-2 p-4">
                      <h3 className="text-theme-text-primary font-semibold break-words">{topic.name}</h3>
                      {topic.description && <p className="text-theme-text-secondary text-sm">{topic.description}</p>}
                      <p className="text-theme-text-muted text-sm">
                        {topic.question_count} tagged questions{topic.active ? '' : ' · Inactive'}
                      </p>
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          className="btn-secondary"
                          disabled={busy}
                          aria-label={`Edit topic ${topic.name}`}
                          onClick={() => setEditingTopic(topic)}
                        >
                          Edit topic
                        </button>
                        <button
                          type="button"
                          className="btn-secondary"
                          disabled={busy}
                          aria-label={`Delete topic ${topic.name}`}
                          onClick={() => void remove(topic)}
                        >
                          Delete topic
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              ))}
          </section>
        </>
      )}
      {creatingBank && (
        <LibraryEntryEditor
          kind="bank"
          entry="new"
          onClose={() => setCreatingBank(false)}
          onSave={async (data) => {
            const detail = await knowledgeTestService.createBank(data);
            setBankId(detail.id);
          }}
        />
      )}
      {editingTopic && (
        <LibraryEntryEditor
          kind="topic"
          entry={editingTopic}
          onClose={() => setEditingTopic(null)}
          onSave={async (data) => {
            if (editingTopic === 'new') await knowledgeTestService.createCategory(data);
            else await knowledgeTestService.updateCategory(editingTopic.id, data);
            topics.reload();
          }}
        />
      )}
    </div>
  );
}
