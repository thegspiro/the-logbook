/**
 * The department's training categories (owner decision, 2026-12-23): training
 * officers add, rename and retire them here.
 *
 * Retiring rather than deleting: records and requirements point at a category
 * by id and go on counting under it. It only stops being offered.
 */

import React, { useCallback, useEffect, useState } from 'react';
import { Archive, Loader2, Pencil, Plus, RotateCcw } from 'lucide-react';
import toast from 'react-hot-toast';
import { useConfirm } from '../../contexts/ConfirmContext';
import { useInlineFormFocus } from '../../hooks/useInlineFormFocus';
import { trainingService } from '../../services/api';
import type { TrainingCategory } from '../../types/training';
import { getErrorMessage, toAppError } from '../../utils/errorHandling';
import { blankToNull } from '../../utils/formValues';

interface DraftState {
  /** Set when editing an existing category. */
  existing: TrainingCategory | null;
  name: string;
  code: string;
  description: string;
  parentId: string;
}

const draftOf = (category: TrainingCategory | null): DraftState => ({
  existing: category,
  name: category?.name ?? '',
  code: category?.code ?? '',
  description: category?.description ?? '',
  parentId: category?.parent_category_id ?? '',
});

const NAME_NEEDED = 'A category needs a name.';

export const TrainingCategoriesPanel: React.FC = () => {
  const { confirm } = useConfirm();
  const [categories, setCategories] = useState<TrainingCategory[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [draft, setDraft] = useState<DraftState | null>(null);
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  // Whether the message on show is about the name, so the field itself says so.
  const [nameFlagged, setNameFlagged] = useState(false);

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      setCategories(await trainingService.getCategories(false));
    } catch (err: unknown) {
      setLoadError(getErrorMessage(err, 'Unable to load training categories.'));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const focus = useInlineFormFocus(draft !== null, draft?.existing?.id ?? null);

  const openDraft = (category: TrainingCategory | null) => {
    setSaveError(null);
    setNameFlagged(false);
    setDraft(draftOf(category));
  };

  const save = async () => {
    if (!draft || saving) return;
    const { existing } = draft;
    const name = draft.name.trim();
    if (!existing && !name) {
      setNameFlagged(true);
      setSaveError(NAME_NEEDED);
      return;
    }
    setSaving(true);
    setSaveError(null);
    setNameFlagged(false);
    try {
      if (!existing) {
        await trainingService.createCategory({
          name,
          code: draft.code.trim() || undefined,
          description: draft.description.trim() || undefined,
          parent_category_id: draft.parentId || undefined,
        });
        toast.success('Category added');
      } else {
        const rest = {
          code: blankToNull(draft.code),
          description: blankToNull(draft.description),
          parent_category_id: blankToNull(draft.parentId),
        };
        // A refused name is left out and the rest still saves (owner decision,
        // 2026-11-05). An unchanged one is not sent: it would undo a rename
        // somebody else made while this was open.
        const keepName = async (reason: string) => {
          const saved = await trainingService.updateCategory(existing.id, rest);
          setDraft({ ...draft, existing: saved });
          setNameFlagged(true);
          setSaveError(`${reason} It is still called “${existing.name}”. Everything else was saved.`);
          await load();
        };
        if (!name) {
          await keepName(NAME_NEEDED);
          return;
        }
        const renamed = name !== existing.name;
        try {
          await trainingService.updateCategory(existing.id, renamed ? { name, ...rest } : rest);
        } catch (err: unknown) {
          const { status } = toAppError(err);
          if (!renamed || (status !== 400 && status !== 422)) throw err;
          await keepName(getErrorMessage(err, 'That name cannot be used.'));
          return;
        }
        toast.success('Category saved');
      }
      setDraft(null);
      await load();
    } catch (err: unknown) {
      setSaveError(getErrorMessage(err, 'Unable to save the category.'));
    } finally {
      setSaving(false);
    }
  };

  const setActive = async (category: TrainingCategory, active: boolean) => {
    if (
      !active &&
      !(await confirm({
        title: `Retire ${category.name}?`,
        message:
          'It will no longer be offered when training, courses or requirements are entered. Training already filed under it stays there and still counts toward the requirements that use it. You can restore it later.',
        confirmLabel: 'Retire',
        cancelLabel: 'Keep it',
      }))
    )
      return;
    setBusyId(category.id);
    try {
      await trainingService.updateCategory(category.id, { active });
      toast.success(active ? 'Category restored' : 'Category retired');
      await load();
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, `Unable to ${active ? 'restore' : 'retire'} the category.`));
    } finally {
      setBusyId(null);
    }
  };

  if (loadError) {
    return (
      <div className="card p-6">
        <p role="alert" className="text-sm text-red-700 dark:text-red-400">
          {loadError}
        </p>
        <button type="button" onClick={() => void load()} className="btn-secondary mt-3 text-sm">
          Try again
        </button>
      </div>
    );
  }

  if (!categories) {
    return (
      <div className="flex justify-center py-8" role="status" aria-label="Loading training categories">
        <Loader2 className="text-theme-text-muted h-6 w-6 animate-spin" />
      </div>
    );
  }

  const active = categories.filter((c) => c.active);
  const retired = categories.filter((c) => !c.active);
  const childrenOf = (id: string) => active.filter((c) => c.parent_category_id === id);
  // One whose parent is retired is listed on its own rather than nowhere.
  const topLevel = active.filter((c) => !active.some((p) => p.id === c.parent_category_id));
  const editedHasChildren = !!draft?.existing && categories.some((c) => c.parent_category_id === draft.existing?.id);
  const parents = active.filter((c) => !c.parent_category_id && c.id !== draft?.existing?.id);

  const row = (category: TrainingCategory, children: TrainingCategory[]) => (
    <li key={category.id} aria-label={category.name} className="py-3">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <p className="text-theme-text-primary font-medium break-words">
            {category.name}
            {category.code && (
              <span className="text-theme-text-muted ml-2 font-mono text-xs font-normal">{category.code}</span>
            )}
          </p>
          {category.description && (
            <p className="text-theme-text-secondary text-sm break-words">{category.description}</p>
          )}
        </div>
        <div className="flex shrink-0 gap-1">
          <button
            ref={focus.editButton(category.id)}
            type="button"
            onClick={() => openDraft(category)}
            className="btn-icon"
            aria-label={`Edit ${category.name}`}
            title="Edit"
            disabled={draft !== null}
          >
            <Pencil className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => void setActive(category, false)}
            className="btn-icon"
            aria-label={`Retire ${category.name}`}
            title="Retire"
            disabled={draft !== null || busyId !== null}
          >
            <Archive className="h-4 w-4" />
          </button>
        </div>
      </div>
      {children.length > 0 && (
        <ul
          aria-label={`Inside ${category.name}`}
          className="border-theme-surface-border divide-theme-surface-border mt-2 ml-2 divide-y border-l pl-4"
        >
          {children.map((child) => row(child, []))}
        </ul>
      )}
    </li>
  );

  return (
    <div className="space-y-6">
      <div className="card p-6">
        <div className="mb-1 flex items-center justify-between gap-2">
          <h2 className="text-theme-text-primary text-lg font-semibold">Training categories</h2>
          {!draft && (
            <button
              ref={focus.addButton}
              type="button"
              onClick={() => openDraft(null)}
              className="btn-secondary inline-flex shrink-0 items-center gap-1.5 text-sm"
            >
              <Plus className="h-3.5 w-3.5" />
              Add
            </button>
          )}
        </div>
        <p className="text-theme-text-muted mb-4 text-sm">
          What training is filed under, such as Fire or EMS. A requirement can count hours in the categories you choose
          on it. Members choose from the main categories when they submit training.
        </p>

        {active.length === 0 && !draft && <p className="text-theme-text-secondary text-sm">No categories yet.</p>}
        {active.length > 0 && (
          <ul aria-label="Training categories" className="divide-theme-surface-border divide-y">
            {topLevel.map((category) => row(category, childrenOf(category.id)))}
          </ul>
        )}

        {draft && (
          <form
            ref={focus.form}
            noValidate
            aria-busy={saving}
            onSubmit={(e) => {
              e.preventDefault();
              void save();
            }}
          >
            <fieldset className="border-theme-surface-border m-0 mt-4 min-w-0 space-y-3 rounded-lg border p-3">
              <legend className="text-theme-text-secondary px-1 text-xs font-medium uppercase">
                {draft.existing ? `Edit ${draft.existing.name}` : 'Add a category'}
              </legend>
              {draft.existing && (
                <p className="text-theme-text-muted text-sm">
                  A new name shows everywhere, on training already filed under it too.
                </p>
              )}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="sm:col-span-2">
                  <label htmlFor="training-category-name" className="form-label">
                    Name
                  </label>
                  <input
                    id="training-category-name"
                    type="text"
                    className="form-input"
                    maxLength={255}
                    placeholder="e.g. Driver Training"
                    value={draft.name}
                    aria-invalid={nameFlagged || undefined}
                    aria-describedby={nameFlagged ? 'training-category-error' : undefined}
                    onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                  />
                </div>
                <div>
                  <label htmlFor="training-category-code" className="form-label">
                    Short code <span className="text-theme-text-muted font-normal">(optional)</span>
                  </label>
                  <input
                    spellCheck={false}
                    id="training-category-code"
                    type="text"
                    className="form-input"
                    maxLength={50}
                    placeholder="e.g. DRIVER"
                    value={draft.code}
                    onChange={(e) => setDraft({ ...draft, code: e.target.value })}
                  />
                </div>
              </div>
              {editedHasChildren ? (
                <p className="text-theme-text-muted text-sm">
                  This category has subcategories, so it stays at the top level.
                </p>
              ) : (
                <div>
                  <label htmlFor="training-category-parent" className="form-label">
                    Inside <span className="text-theme-text-muted font-normal">(optional)</span>
                  </label>
                  <select
                    id="training-category-parent"
                    className="form-input"
                    value={draft.parentId}
                    onChange={(e) => setDraft({ ...draft, parentId: e.target.value })}
                  >
                    <option value="">None, it stands on its own</option>
                    {parents.map((parent) => (
                      <option key={parent.id} value={parent.id}>
                        {parent.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              <div>
                <label htmlFor="training-category-description" className="form-label">
                  Description <span className="text-theme-text-muted font-normal">(optional)</span>
                </label>
                <textarea
                  id="training-category-description"
                  className="form-input"
                  rows={2}
                  maxLength={2000}
                  value={draft.description}
                  onChange={(e) => setDraft({ ...draft, description: e.target.value })}
                />
              </div>
              {saveError && (
                <p id="training-category-error" role="alert" className="text-sm text-red-700 dark:text-red-400">
                  {saveError}
                </p>
              )}
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setDraft(null)} className="btn-secondary">
                  Cancel
                </button>
                <button type="submit" aria-disabled={saving} className="btn-primary inline-flex items-center gap-2">
                  {saving && <Loader2 className="h-4 w-4 animate-spin" />}
                  Save category
                </button>
              </div>
            </fieldset>
          </form>
        )}
      </div>

      {retired.length > 0 && (
        <div className="card p-6">
          <h2 className="text-theme-text-primary mb-1 text-lg font-semibold">Retired</h2>
          <p className="text-theme-text-muted mb-3 text-sm">
            No longer offered. Training filed under them still counts where a requirement uses them.
          </p>
          <ul aria-label="Retired categories" className="divide-theme-surface-border divide-y">
            {retired.map((category) => (
              <li key={category.id} className="flex items-center justify-between gap-2 py-2">
                <span className="text-theme-text-secondary min-w-0 break-words">{category.name}</span>
                <button
                  type="button"
                  onClick={() => void setActive(category, true)}
                  className="btn-secondary inline-flex shrink-0 items-center gap-1.5 text-sm"
                  aria-label={`Restore ${category.name}`}
                  disabled={busyId !== null}
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Restore
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
};

export default TrainingCategoriesPanel;
