import { useState } from 'react';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { useConfirm } from '@/contexts/ConfirmContext';
import type {
  KnowledgeCategory,
  KnowledgeQuestionAdmin,
  KnowledgeQuestionWrite,
  KnowledgeScenarioAdmin,
  KnowledgeScenarioWrite,
} from '@/types/knowledgeTest';
import { getErrorMessage } from '@/utils/errorHandling';
import { knowledgeQuestionLabels } from '@/utils/knowledgeTestForm';
import { QuestionEditor } from './QuestionEditor';
import { ScenarioEditor } from './ScenarioEditor';

interface OwnedContentPanelProps {
  questions: KnowledgeQuestionAdmin[];
  scenarios: KnowledgeScenarioAdmin[];
  categories: KnowledgeCategory[];
  saveQuestion: (id: string | null, data: KnowledgeQuestionWrite) => Promise<void>;
  deleteQuestion: (id: string) => Promise<void>;
  saveScenario: (id: string | null, data: KnowledgeScenarioWrite) => Promise<void>;
  deleteScenario: (id: string) => Promise<void>;
}

export function OwnedContentPanel({
  questions,
  scenarios,
  categories,
  saveQuestion,
  deleteQuestion,
  saveScenario,
  deleteScenario,
}: OwnedContentPanelProps) {
  const [questionEditor, setQuestionEditor] = useState<KnowledgeQuestionAdmin | 'new' | null>(null);
  const [scenarioEditor, setScenarioEditor] = useState<KnowledgeScenarioAdmin | 'new' | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const { confirm } = useConfirm();

  const remove = async (kind: 'question' | 'scenario', id: string, label: string) => {
    if (busy) return;
    const accepted = await confirm({
      title: `Delete ${kind}?`,
      confirmLabel: `Delete ${kind}`,
      variant: 'danger',
      message:
        kind === 'scenario'
          ? `"${label}" will be deleted. Its questions will become standalone.`
          : 'This question will be removed from future attempts. Existing attempts keep their copy.',
    });
    if (!accepted) return;
    setBusy(true);
    setError('');
    try {
      await (kind === 'question' ? deleteQuestion(id) : deleteScenario(id));
    } catch (err: unknown) {
      setError(getErrorMessage(err, `Could not delete the ${kind}`));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      <section className="space-y-2" aria-label="Scenarios">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-theme-text-primary font-semibold">Scenarios</h3>
          <button
            type="button"
            className="btn-secondary inline-flex items-center gap-2"
            disabled={busy}
            onClick={() => setScenarioEditor('new')}
          >
            <Plus className="h-4 w-4" aria-hidden="true" /> Add scenario
          </button>
        </div>
        {scenarios.length === 0 ? (
          <p className="text-theme-text-muted text-sm">No scenarios. Add a story to group related questions.</p>
        ) : (
          <ol className="space-y-2">
            {scenarios.map((scenario, i) => (
              <li key={scenario.id} className="card flex flex-wrap items-start justify-between gap-2 p-3">
                <div className="min-w-0 flex-1">
                  <p className="text-theme-text-primary font-medium break-words">{scenario.title}</p>
                  <p className="text-theme-text-muted text-sm">
                    {scenario.question_ids.length} {scenario.question_ids.length === 1 ? 'question' : 'questions'} ·
                    Order {scenario.sort_order}
                    {scenario.locked_progression ? ' · Locked progression' : ''}
                    {scenario.active ? '' : ' · Inactive'}
                  </p>
                </div>
                <div className="flex gap-1">
                  <button
                    type="button"
                    className="btn-icon"
                    aria-label={`Edit scenario ${i + 1}`}
                    disabled={busy}
                    onClick={() => setScenarioEditor(scenario)}
                  >
                    <Pencil className="h-4 w-4" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    className="btn-icon"
                    aria-label={`Delete scenario ${i + 1}`}
                    disabled={busy}
                    onClick={() => void remove('scenario', scenario.id, scenario.title)}
                  >
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>
              </li>
            ))}
          </ol>
        )}
      </section>
      <section className="space-y-2" aria-label="Questions">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-theme-text-primary font-semibold">Questions</h3>
          <button
            type="button"
            className="btn-primary inline-flex items-center gap-2"
            disabled={busy}
            onClick={() => setQuestionEditor('new')}
          >
            <Plus className="h-4 w-4" aria-hidden="true" /> Add question
          </button>
        </div>
        {questions.length === 0 ? (
          <p className="text-theme-text-muted text-sm">No owned questions yet.</p>
        ) : (
          <ol className="space-y-2">
            {questions.map((question, i) => {
              const scenario = scenarios.find((item) => item.id === question.scenario_id);
              const topic = categories.find((item) => item.id === question.category_id);
              return (
                <li key={question.id} className="card flex flex-wrap items-start justify-between gap-2 p-3">
                  <div className="min-w-0 flex-1">
                    <p className="text-theme-text-primary text-sm font-medium break-words">
                      {i + 1}. {question.prompt}
                    </p>
                    <p className="text-theme-text-muted text-xs">
                      {knowledgeQuestionLabels[question.question_type]} · {question.points} pt
                      {question.points === 1 ? '' : 's'}
                      {topic ? ` · ${topic.name}` : ''}
                      {scenario ? ` · ${scenario.title}, position ${question.scenario_position}` : ''}
                      {question.active ? '' : ' · Inactive'}
                    </p>
                  </div>
                  <div className="flex gap-1">
                    <button
                      type="button"
                      className="btn-icon"
                      aria-label={`Edit question ${i + 1}`}
                      disabled={busy}
                      onClick={() => setQuestionEditor(question)}
                    >
                      <Pencil className="h-4 w-4" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      className="btn-icon"
                      aria-label={`Delete question ${i + 1}`}
                      disabled={busy}
                      onClick={() => void remove('question', question.id, question.prompt)}
                    >
                      <Trash2 className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </div>
                </li>
              );
            })}
          </ol>
        )}
      </section>
      {error && (
        <p className="text-theme-alert-danger-text text-sm" role="alert">
          {error}
        </p>
      )}
      {questionEditor && (
        <QuestionEditor
          question={questionEditor}
          categories={categories}
          scenarios={scenarios}
          onClose={() => setQuestionEditor(null)}
          onSave={(data) => saveQuestion(questionEditor === 'new' ? null : questionEditor.id, data)}
        />
      )}
      {scenarioEditor && (
        <ScenarioEditor
          scenario={scenarioEditor}
          categories={categories}
          onClose={() => setScenarioEditor(null)}
          onSave={(data) => saveScenario(scenarioEditor === 'new' ? null : scenarioEditor.id, data)}
        />
      )}
    </div>
  );
}
