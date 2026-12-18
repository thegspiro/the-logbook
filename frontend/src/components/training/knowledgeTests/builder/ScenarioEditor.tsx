import { useState } from 'react';
import type { FormEvent } from 'react';
import { Modal } from '@/components/Modal';
import type { KnowledgeCategory, KnowledgeScenarioAdmin, KnowledgeScenarioWrite } from '@/types/knowledgeTest';
import { getErrorMessage } from '@/utils/errorHandling';
import { CheckField, NumberField, SelectField, TextField } from './BuilderFields';

export function ScenarioEditor({
  scenario,
  categories,
  onSave,
  onClose,
}: {
  scenario: KnowledgeScenarioAdmin | 'new';
  categories: KnowledgeCategory[];
  onSave: (data: KnowledgeScenarioWrite) => Promise<void>;
  onClose: () => void;
}) {
  const existing = scenario === 'new' ? null : scenario;
  const [title, setTitle] = useState(existing?.title || '');
  const [narrative, setNarrative] = useState(existing?.narrative || '');
  const [image, setImage] = useState(existing?.image_url || '');
  const [category, setCategory] = useState(existing?.category_id || '');
  const [order, setOrder] = useState(existing?.sort_order ?? null);
  const [active, setActive] = useState(existing?.active ?? true);
  const [locked, setLocked] = useState(existing?.locked_progression ?? false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (saving) return;
    if (!title.trim()) {
      setError('Enter a scenario title.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      await onSave({
        title: title.trim(),
        narrative: narrative.trim() || null,
        image_url: image.trim() || null,
        category_id: category || null,
        locked_progression: locked,
        sort_order: order,
        active,
      });
      onClose();
    } catch (err: unknown) {
      setError(getErrorMessage(err, 'Could not save the scenario'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      isOpen
      title={existing ? 'Edit scenario' : 'Add scenario'}
      size="lg"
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
            {saving ? 'Saving…' : 'Save scenario'}
          </button>
        </div>
      }
    >
      <fieldset disabled={saving} className="space-y-3">
        <TextField label="Title" value={title} change={setTitle} maxLength={255} required />
        <TextField
          label="Story or background (optional)"
          value={narrative}
          change={setNarrative}
          maxLength={10000}
          rows={5}
        />
        <TextField
          label="Image URL (optional)"
          value={image}
          change={setImage}
          maxLength={2000}
          placeholder="https://…"
        />
        <SelectField label="Topic category" value={category} change={setCategory}>
          <option value="">No topic</option>
          {categories
            .filter((item) => item.active || item.id === category)
            .map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
        </SelectField>
        <NumberField
          label="Sort order (lower numbers first)"
          value={order}
          change={setOrder}
          min={0}
          max={2147483647}
        />
        <CheckField
          label="Locked progression: reveal one question at a time and lock submitted answers"
          checked={locked}
          change={setLocked}
        />
        <CheckField label="Active" checked={active} change={setActive} />
        {error && (
          <p className="text-theme-alert-danger-text text-sm" role="alert">
            {error}
          </p>
        )}
      </fieldset>
    </Modal>
  );
}
