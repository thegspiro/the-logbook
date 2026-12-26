import { useState } from 'react';
import type { FormEvent } from 'react';
import { Modal } from '@/components/Modal';
import type {
  KnowledgeBank,
  KnowledgeCategory,
  KnowledgeDrawRuleWrite,
  KnowledgeQuestionType,
  KnowledgeScoringMode,
  KnowledgeTestCreate,
  KnowledgeTestDetail,
} from '@/types/knowledgeTest';
import type { TrainingRequirementEnhanced } from '@/types/training';
import { getErrorMessage } from '@/utils/errorHandling';
import { knowledgeQuestionLabels } from '@/utils/knowledgeTestForm';
import { CheckField, ItemList, NumberField, SelectField, TextField } from './BuilderFields';

interface TestSettingsEditorProps {
  test: KnowledgeTestDetail | 'new';
  categories: KnowledgeCategory[];
  banks: KnowledgeBank[];
  requirements: TrainingRequirementEnhanced[];
  onSave: (data: KnowledgeTestCreate) => Promise<void>;
  onClose: () => void;
}

/** The server's default for a new test (`DEFAULT_LEAVE_LIMIT`). */
const DEFAULT_LEAVE_LIMIT = 3;

function settingsFrom(test: TestSettingsEditorProps['test']) {
  const existing = test === 'new' ? null : test;
  return {
    name: existing?.name || '',
    description: existing?.description || '',
    instructions: existing?.instructions || '',
    limits: {
      passing_score: existing?.passing_score ?? null,
      time_limit_minutes: existing?.time_limit_minutes ?? null,
      question_count: existing?.question_count ?? null,
      retake_cooldown_hours: existing?.retake_cooldown_hours ?? null,
      leave_limit: existing ? existing.leave_limit : DEFAULT_LEAVE_LIMIT,
    },
    scoring_mode: existing?.scoring_mode ?? 'all_or_nothing',
    shuffle_questions: existing?.shuffle_questions ?? true,
    show_correct_answers: existing?.show_correct_answers ?? false,
    retake_fresh_draw: existing?.retake_fresh_draw ?? true,
    retake_requires_unlock: existing?.retake_requires_unlock ?? false,
    requirement_ids: existing?.requirement_ids ?? [],
    bank_ids: existing?.bank_ids ?? [],
    draw_rules:
      existing?.draw_rules.map(({ bank_id, category_id, question_type, count }): KnowledgeDrawRuleWrite => ({
        bank_id,
        category_id,
        question_type,
        count,
      })) ?? [],
  };
}

const toggleId = (ids: string[], id: string, enabled: boolean) =>
  enabled ? [...ids, id] : ids.filter((entry) => entry !== id);

export function TestSettingsEditor({
  test,
  requirements,
  banks,
  categories,
  onClose,
  onSave,
}: TestSettingsEditorProps) {
  const [form, setForm] = useState(() => settingsFrom(test));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const linkedBanks = form.bank_ids.map(
    (id) =>
      banks.find((bank) => bank.id === id) ??
      (test === 'new' ? undefined : test.banks.find((bank) => bank.id === id)) ?? { id, name: 'Unavailable bank' }
  );
  const requirementOptions = [
    ...requirements,
    ...(test === 'new'
      ? []
      : test.requirements.filter((linked) => !requirements.some((requirement) => requirement.id === linked.id))),
  ];
  const bankOptions = [...banks, ...linkedBanks.filter((linked) => !banks.some((bank) => bank.id === linked.id))];
  const limit = (key: keyof typeof form.limits, value: number | null) =>
    setForm({ ...form, limits: { ...form.limits, [key]: value } });

  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (saving) return;
    const name = form.name.trim();
    if (!name) {
      setError('Name is required');
      return;
    }
    if (form.draw_rules.some((rule) => rule.bank_id && !form.bank_ids.includes(rule.bank_id))) {
      setError('Remove or update quotas for unlinked banks before saving.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      const empty = test === 'new' ? undefined : null;
      await onSave({
        name,
        description: form.description.trim() || empty,
        instructions: form.instructions.trim() || empty,
        passing_score: form.limits.passing_score ?? empty,
        time_limit_minutes: form.limits.time_limit_minutes ?? empty,
        question_count: form.limits.question_count ?? empty,
        retake_cooldown_hours: form.limits.retake_cooldown_hours ?? null,
        // Null on a new test too: leaving it out would mean the default.
        leave_limit: form.limits.leave_limit,
        bank_ids: form.bank_ids,
        requirement_ids: form.requirement_ids,
        draw_rules: form.draw_rules,
        scoring_mode: form.scoring_mode,
        shuffle_questions: form.shuffle_questions,
        show_correct_answers: form.show_correct_answers,
        retake_fresh_draw: form.retake_fresh_draw,
        retake_requires_unlock: form.retake_requires_unlock,
      });
      onClose();
    } catch (err: unknown) {
      setError(getErrorMessage(err, 'Could not save the test'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      isOpen
      size="xl"
      title={test === 'new' ? 'New knowledge test' : 'Edit test settings'}
      onClose={() => {
        if (!saving) onClose();
      }}
      onSubmit={(event) => void save(event)}
      footer={
        <div className="flex justify-end gap-2">
          <button type="button" className="btn-secondary" disabled={saving} onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn-primary" disabled={saving}>
            {saving ? 'Saving…' : 'Save'}
          </button>
        </div>
      }
    >
      <fieldset disabled={saving} className="space-y-5">
        <TextField
          label="Name"
          maxLength={255}
          required
          value={form.name}
          change={(name) => setForm({ ...form, name })}
        />
        <TextField
          label="Description (optional)"
          rows={2}
          maxLength={5000}
          value={form.description}
          change={(description) => setForm({ ...form, description })}
        />
        <TextField
          label="Instructions (optional)"
          rows={3}
          maxLength={5000}
          value={form.instructions}
          change={(instructions) => setForm({ ...form, instructions })}
        />
        <div className="grid gap-3 sm:grid-cols-2">
          <NumberField
            label="Passing score % (optional)"
            value={form.limits.passing_score}
            change={(value) => limit('passing_score', value)}
            min={0}
            max={100}
            step="any"
          />
          <NumberField
            label="Time limit in minutes (optional)"
            value={form.limits.time_limit_minutes}
            change={(value) => limit('time_limit_minutes', value)}
            min={1}
            max={600}
          />
          <SelectField
            label="Scoring mode"
            value={form.scoring_mode}
            change={(value) => {
              const scoring_mode: KnowledgeScoringMode = value === 'partial' ? 'partial' : 'all_or_nothing';
              setForm({ ...form, scoring_mode });
            }}
          >
            <option value="all_or_nothing">All or nothing</option>
            <option value="partial">Partial credit</option>
          </SelectField>
          <CheckField
            label="Show correct answers after grading"
            checked={form.show_correct_answers}
            change={(show_correct_answers) => setForm({ ...form, show_correct_answers })}
          />
        </div>
        <fieldset className="space-y-2">
          <legend className="form-label">Leaving the test</legend>
          <p className="text-theme-text-muted text-sm">
            Members are warned each time they switch away from an open test, and the results show how often they left
            and for how long. Leave this blank to warn and record without ever submitting the test.
          </p>
          <NumberField
            label="Submit after leaving this many times (optional)"
            value={form.limits.leave_limit}
            change={(value) => limit('leave_limit', value)}
            min={1}
            max={20}
          />
        </fieldset>
        <fieldset className="space-y-2">
          <legend className="form-label">Counts toward requirements</legend>
          <p className="text-theme-text-muted text-sm">
            Link up to 25 knowledge-test requirements across your training pipelines. Each requirement keeps its own
            passing score. If the test has no passing score, the first linked requirement with a score supplies the
            fallback.
          </p>
          {requirementOptions.length === 0 && (
            <p className="text-theme-text-muted text-sm">No knowledge-test requirements available.</p>
          )}
          {requirementOptions.map((requirement) => (
            <CheckField
              key={requirement.id}
              label={`${requirement.name}${'passing_score' in requirement && typeof requirement.passing_score === 'number' ? ` (pass at ${requirement.passing_score}%)` : ''}`}
              checked={form.requirement_ids.includes(requirement.id)}
              disabled={!form.requirement_ids.includes(requirement.id) && form.requirement_ids.length >= 25}
              change={(checked) =>
                setForm({ ...form, requirement_ids: toggleId(form.requirement_ids, requirement.id, checked) })
              }
            />
          ))}
          {form.requirement_ids.length > 1 && (
            <p className="text-theme-text-muted text-sm">
              Link order:{' '}
              {form.requirement_ids
                .map((id) => requirementOptions.find((item) => item.id === id)?.name ?? id)
                .join(', ')}
            </p>
          )}
        </fieldset>
        <fieldset className="space-y-2">
          <legend className="form-label">Reusable question banks</legend>
          {bankOptions.length === 0 && (
            <p className="text-theme-text-muted text-sm">
              No reusable banks yet. Create one in Question Banks &amp; Topics.
            </p>
          )}
          {bankOptions.map((bank) => (
            <CheckField
              key={bank.id}
              label={bank.name}
              checked={form.bank_ids.includes(bank.id)}
              disabled={!form.bank_ids.includes(bank.id) && form.bank_ids.length >= 25}
              change={(checked) => setForm({ ...form, bank_ids: toggleId(form.bank_ids, bank.id, checked) })}
            />
          ))}
        </fieldset>
        <fieldset className="space-y-3">
          <legend className="form-label">Draw and shuffle</legend>
          <p className="text-theme-text-muted text-sm">
            A standalone question or a whole scenario is one draw unit. With quotas, the draw includes at least the
            quota total. With neither a size nor quotas, it includes all units.
          </p>
          <NumberField
            label="Draw size (optional)"
            value={form.limits.question_count}
            change={(value) => limit('question_count', value)}
            min={1}
            max={500}
          />
          <CheckField
            label="Shuffle questions and choice options"
            checked={form.shuffle_questions}
            change={(shuffle_questions) => setForm({ ...form, shuffle_questions })}
          />
          <ItemList<KnowledgeDrawRuleWrite>
            title="Draw quotas (applied in order)"
            singular="quota"
            items={form.draw_rules}
            max={50}
            ordered
            create={() => ({ count: 1 })}
            change={(draw_rules) => setForm({ ...form, draw_rules })}
            render={(rule, update, i) => (
              <div className="space-y-2">
                <p className="text-sm font-medium">Quota {i + 1}</p>
                <div className="grid gap-2 sm:grid-cols-2">
                  <NumberField
                    label="Units to draw"
                    value={rule.count}
                    change={(count) => update({ ...rule, count: count ?? NaN })}
                    min={1}
                    max={500}
                    required
                  />
                  <SelectField
                    label="Quota bank"
                    value={rule.bank_id || ''}
                    change={(bank_id) => update({ ...rule, bank_id: bank_id || null })}
                  >
                    <option value="">Any source</option>
                    {rule.bank_id && !form.bank_ids.includes(rule.bank_id) && (
                      <option value={rule.bank_id}>Unlinked bank</option>
                    )}
                    {linkedBanks.map((bank) => (
                      <option key={bank.id} value={bank.id}>
                        {bank.name}
                      </option>
                    ))}
                  </SelectField>
                  <SelectField
                    label="Quota topic"
                    value={rule.category_id || ''}
                    change={(category_id) => update({ ...rule, category_id: category_id || null })}
                  >
                    <option value="">Any topic</option>
                    {rule.category_id && !categories.some((category) => category.id === rule.category_id) && (
                      <option value={rule.category_id}>Unavailable topic</option>
                    )}
                    {categories.map((category) => (
                      <option key={category.id} value={category.id}>
                        {category.name}
                      </option>
                    ))}
                  </SelectField>
                  <SelectField
                    label="Quota question type"
                    value={rule.question_type || ''}
                    change={(value) =>
                      update({
                        ...rule,
                        question_type: Object.prototype.hasOwnProperty.call(knowledgeQuestionLabels, value)
                          ? (value as KnowledgeQuestionType)
                          : null,
                      })
                    }
                  >
                    <option value="">Any type</option>
                    {Object.entries(knowledgeQuestionLabels).map(([value, label]) => (
                      <option key={value} value={value}>
                        {label}
                      </option>
                    ))}
                  </SelectField>
                </div>
              </div>
            )}
          />
        </fieldset>
        <fieldset className="space-y-2">
          <legend className="form-label">Retake rules</legend>
          <CheckField
            label="Draw a fresh paper on each retake"
            checked={form.retake_fresh_draw}
            change={(retake_fresh_draw) => setForm({ ...form, retake_fresh_draw })}
          />
          <NumberField
            label="Cooldown in hours (optional)"
            value={form.limits.retake_cooldown_hours}
            change={(value) => limit('retake_cooldown_hours', value)}
            min={1}
            max={8760}
          />
          <CheckField
            label="Require an officer unlock for retakes"
            checked={form.retake_requires_unlock}
            change={(retake_requires_unlock) => setForm({ ...form, retake_requires_unlock })}
          />
        </fieldset>
        {error && (
          <p className="text-theme-alert-danger-text text-sm" role="alert">
            {error}
          </p>
        )}
      </fieldset>
    </Modal>
  );
}
