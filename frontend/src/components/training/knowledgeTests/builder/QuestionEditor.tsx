import { useState } from 'react';
import type { FormEvent } from 'react';
import { Modal } from '@/components/Modal';
import type {
  KnowledgeCategory,
  KnowledgeQuestionAdmin,
  KnowledgeQuestionType,
  KnowledgeQuestionWrite,
  KnowledgeScenarioAdmin,
} from '@/types/knowledgeTest';
import { getErrorMessage } from '@/utils/errorHandling';
import {
  knowledgeQuestionLabels,
  needsQuestionImage,
  newQuestion,
  questionFrom,
  questionPayload,
  questionProblem,
} from '@/utils/knowledgeTestForm';
import { CheckField, NumberField, SelectField, TextField } from './BuilderFields';
import { QuestionConfigFields } from './QuestionConfigFields';

interface QuestionEditorProps {
  question: KnowledgeQuestionAdmin | 'new';
  categories: KnowledgeCategory[];
  scenarios: KnowledgeScenarioAdmin[];
  onClose: () => void;
  onSave: (data: KnowledgeQuestionWrite) => Promise<void>;
}

export function QuestionEditor({ question, categories, scenarios, onClose, onSave }: QuestionEditorProps) {
  const [form, setForm] = useState(() => (question === 'new' ? newQuestion() : questionFrom(question)));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (saving) return;
    const problem = questionProblem(form);
    if (problem) {
      setError(problem);
      return;
    }
    setSaving(true);
    setError('');
    try {
      await onSave(questionPayload(form));
      onClose();
    } catch (err: unknown) {
      setError(getErrorMessage(err, 'Could not save the question'));
    } finally {
      setSaving(false);
    }
  };

  const typeChange = (type: string) => {
    if (!Object.prototype.hasOwnProperty.call(knowledgeQuestionLabels, type) || type === form.type) return;
    const next = newQuestion(type as KnowledgeQuestionType);
    setForm({
      ...next,
      prompt: form.prompt,
      explanation: form.explanation,
      points: form.points,
      active: form.active,
      category_id: form.category_id,
      scenario_id: form.scenario_id,
      scenario_position: form.scenario_position,
      scoring_mode: form.scoring_mode,
      locked_progression: form.locked_progression,
      image_url: form.image_url,
    });
  };

  return (
    <Modal
      isOpen
      onClose={() => {
        if (!saving) onClose();
      }}
      title={question === 'new' ? 'Add question' : 'Edit question'}
      size="xl"
      onSubmit={(event) => void save(event)}
      noValidate
      footer={
        <div className="flex justify-end gap-2">
          <button type="button" className="btn-secondary" disabled={saving} onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn-primary" disabled={saving}>
            {saving ? 'Saving…' : 'Save question'}
          </button>
        </div>
      }
    >
      <fieldset disabled={saving} className="space-y-4">
        <TextField
          label="Question"
          rows={3}
          maxLength={10000}
          value={form.prompt}
          change={(prompt) => setForm({ ...form, prompt })}
        />
        <SelectField label="Type" value={form.type} change={typeChange}>
          {Object.entries(knowledgeQuestionLabels).map(([type, label]) => (
            <option key={type} value={type}>
              {label}
            </option>
          ))}
        </SelectField>
        <TextField
          label={needsQuestionImage(form.type) ? 'Image URL (required)' : 'Image URL (optional)'}
          value={form.image_url}
          maxLength={2000}
          change={(image_url) => setForm({ ...form, image_url })}
          placeholder="https://…"
        />
        <QuestionConfigFields form={form} change={setForm} />
        <div className="grid gap-3 sm:grid-cols-2">
          <NumberField
            label="Points (more than 0)"
            value={form.points ? Number(form.points) : null}
            min={0}
            max={100}
            step="any"
            change={(value) => setForm({ ...form, points: value?.toString() ?? '' })}
          />
          <SelectField
            label="Scoring override"
            value={form.scoring_mode || ''}
            change={(value) =>
              setForm({
                ...form,
                scoring_mode: value === 'partial' || value === 'all_or_nothing' ? value : null,
              })
            }
          >
            <option value="">Use test scoring mode</option>
            <option value="all_or_nothing">All or nothing</option>
            <option value="partial">Partial credit</option>
          </SelectField>
          <SelectField
            label="Topic category"
            value={form.category_id || ''}
            change={(value) => setForm({ ...form, category_id: value || null })}
          >
            <option value="">No topic</option>
            {categories
              .filter((category) => category.active || category.id === form.category_id)
              .map((category) => (
                <option key={category.id} value={category.id}>
                  {category.name}
                  {category.active ? '' : ' (inactive)'}
                </option>
              ))}
          </SelectField>
          <SelectField
            label="Scenario"
            value={form.scenario_id || ''}
            change={(value) => {
              const target = scenarios.find((scenario) => scenario.id === value);
              setForm({ ...form, scenario_id: value || null, scenario_position: target?.question_ids.length ?? 0 });
            }}
          >
            <option value="">Standalone question</option>
            {scenarios.map((scenario) => (
              <option key={scenario.id} value={scenario.id}>
                {scenario.title}
                {scenario.active ? '' : ' (inactive)'}
              </option>
            ))}
          </SelectField>
          {form.scenario_id && (
            <NumberField
              label="Position in scenario (zero-based)"
              value={form.scenario_position}
              min={0}
              max={1000}
              change={(value) => setForm({ ...form, scenario_position: value ?? 0 })}
            />
          )}
        </div>
        <TextField
          label="Explanation (optional)"
          rows={3}
          maxLength={5000}
          value={form.explanation}
          change={(explanation) => setForm({ ...form, explanation })}
        />
        <CheckField
          label="Lock this question after its answer is saved"
          checked={form.locked_progression}
          change={(locked_progression) => setForm({ ...form, locked_progression })}
        />
        <CheckField label="Active" checked={form.active} change={(active) => setForm({ ...form, active })} />
        {error && (
          <p className="text-theme-alert-danger-text text-sm" role="alert">
            {error}
          </p>
        )}
      </fieldset>
    </Modal>
  );
}
