import { useCallback, useState } from 'react';
import { ArrowLeft } from 'lucide-react';
import { LoadFailedNotice } from '@/components/training/LoadFailedNotice';
import { knowledgeTestService } from '@/services/knowledgeTestService';
import type { KnowledgeBank, KnowledgeCategory } from '@/types/knowledgeTest';
import { LibraryEntryEditor } from './LibraryEntryEditor';
import { OwnedContentPanel } from './OwnedContentPanel';
import { useBuilderLoad } from './useBuilderLoad';

export function BankUsage({ bank }: { bank: KnowledgeBank }) {
  if (!bank.tests.length) return null;
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <span className="badge bg-theme-surface-secondary text-theme-text-secondary">In use · protected</span>
      <span className="text-theme-text-muted">
        Used by {bank.tests.map((test) => test.name).join(', ')}. Unlink before deleting.
      </span>
    </div>
  );
}

export function BankDetailsPanel({
  bankId,
  categories,
  onBack,
}: {
  bankId: string;
  categories: KnowledgeCategory[];
  onBack: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const load = useCallback(() => knowledgeTestService.getBank(bankId), [bankId]);
  const bank = useBuilderLoad(load, 'Could not load the question bank');
  const detail = bank.resource.status === 'ready' ? bank.resource.data : null;

  return (
    <div className="space-y-4">
      <button type="button" className="btn-secondary inline-flex items-center gap-2" onClick={onBack}>
        <ArrowLeft className="h-4 w-4" aria-hidden="true" /> All banks and topics
      </button>
      {bank.resource.status === 'loading' && (
        <p className="text-theme-text-muted" role="status">
          Loading bank…
        </p>
      )}
      {bank.resource.status === 'error' && <LoadFailedNotice message={bank.resource.message} onRetry={bank.reload} />}
      {detail && (
        <>
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h2 className="text-theme-text-primary text-lg font-semibold">{detail.name}</h2>
              {detail.description && <p className="text-theme-text-secondary text-sm">{detail.description}</p>}
              <p className="text-theme-text-muted text-sm">
                {detail.active_question_count} active questions{detail.active ? '' : ' · Inactive'}
              </p>
              <BankUsage bank={detail} />
            </div>
            <button type="button" className="btn-secondary" onClick={() => setEditing(true)}>
              Edit bank
            </button>
          </div>
          <OwnedContentPanel
            questions={detail.questions}
            scenarios={detail.scenarios}
            categories={categories}
            saveQuestion={async (id, data) =>
              bank.adopt(
                id
                  ? await knowledgeTestService.replaceBankQuestion(bankId, id, data)
                  : await knowledgeTestService.addBankQuestion(bankId, data)
              )
            }
            deleteQuestion={async (id) => bank.adopt(await knowledgeTestService.deleteBankQuestion(bankId, id))}
            saveScenario={async (id, data) =>
              bank.adopt(
                id
                  ? await knowledgeTestService.replaceBankScenario(bankId, id, data)
                  : await knowledgeTestService.addBankScenario(bankId, data)
              )
            }
            deleteScenario={async (id) => bank.adopt(await knowledgeTestService.deleteBankScenario(bankId, id))}
          />
          {editing && (
            <LibraryEntryEditor
              entry={detail}
              kind="bank"
              onClose={() => setEditing(false)}
              onSave={async (data) => bank.adopt(await knowledgeTestService.updateBank(bankId, data))}
            />
          )}
        </>
      )}
    </div>
  );
}
