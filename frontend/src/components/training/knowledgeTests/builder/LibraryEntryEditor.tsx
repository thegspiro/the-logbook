import { useState } from 'react';
import type { FormEvent } from 'react';
import { Modal } from '@/components/Modal';
import type { KnowledgeBank, KnowledgeCategory, KnowledgeCategoryWrite } from '@/types/knowledgeTest';
import { getErrorMessage } from '@/utils/errorHandling';
import { CheckField, TextField } from './BuilderFields';

export function LibraryEntryEditor({
  entry,
  kind,
  onClose,
  onSave,
}: {
  entry: KnowledgeBank | KnowledgeCategory | 'new';
  kind: 'bank' | 'topic';
  onClose: () => void;
  onSave: (data: KnowledgeCategoryWrite) => Promise<void>;
}) {
  const initial = entry === 'new' ? null : entry;
  const [name, setName] = useState(initial?.name || '');
  const [description, setDescription] = useState(initial?.description || '');
  const [active, setActive] = useState(initial?.active ?? true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (saving) return;
    if (!name.trim()) {
      setError('Name is required.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      await onSave({ name: name.trim(), description: description.trim() || null, active });
      onClose();
    } catch (err: unknown) {
      setError(getErrorMessage(err, `Could not save the ${kind}`));
    } finally {
      setSaving(false);
    }
  };
  const noun = kind === 'bank' ? 'question bank' : 'topic';
  return (
    <Modal
      isOpen
      title={`${initial ? 'Edit' : 'New'} ${noun}`}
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
            {saving ? 'Saving…' : `Save ${kind}`}
          </button>
        </div>
      }
    >
      <fieldset disabled={saving} className="space-y-3">
        <TextField label="Name" value={name} change={setName} maxLength={kind === 'bank' ? 255 : 100} required />
        <TextField
          label="Description (optional)"
          value={description}
          change={setDescription}
          rows={3}
          maxLength={kind === 'bank' ? 5000 : 2000}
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
