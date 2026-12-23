/**
 * The department's own qualifications: a speciality it trains for and staffs
 * a seat of its own with (rescue swimmer, tiller operator, hazmat technician).
 *
 * A definition is a name. It clears a seat only when a seat the department
 * created lists it, under Position Names in scheduling settings, and it is put on
 * a member from the Qualifications card on their profile. Neither is done
 * here, so the panel says where both are.
 *
 * The built-in list is shown beside it, read-only, so nobody defines a second
 * "Paramedic" — the server refuses that too.
 */

import React, { useCallback, useEffect, useState } from 'react';
import { useInlineFormFocus } from '../../hooks/useInlineFormFocus';
import { Loader2, Pencil, Plus, Trash2 } from 'lucide-react';
import toast from 'react-hot-toast';
import { qualificationCatalogueService } from '../../services/api';
import type { DepartmentQualification, QualificationCatalogue } from '../../types/user';
import { useConfirm } from '../../contexts/ConfirmContext';
import { getErrorMessage, toAppError } from '../../utils/errorHandling';
import { blankToNull } from '../../utils/formValues';

interface DraftState {
  /** Set when editing an existing definition. */
  existing: DepartmentQualification | null;
  label: string;
  description: string;
}

const emptyDraft = (): DraftState => ({ existing: null, label: '', description: '' });

const usedBy = (q: DepartmentQualification): string => {
  const parts: string[] = [];
  parts.push(q.holders === 1 ? '1 member has it' : `${q.holders} members have it`);
  parts.push(q.seats.length === 0 ? 'no seat requires it yet' : `qualifies for ${q.seats.join(', ')}`);
  if (q.courses.length > 0) parts.push(`certified by ${q.courses.join(', ')}`);
  return parts.join(' · ');
};

export const DepartmentQualificationsPanel: React.FC = () => {
  const { confirm } = useConfirm();
  const [catalogue, setCatalogue] = useState<QualificationCatalogue | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [draft, setDraft] = useState<DraftState | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  // Whether the message on show is about the name, so the field itself says so.
  const [nameError, setNameFlagged] = useState(false);
  const nameFlagged = nameError && saveError !== null;

  const load = useCallback(async (fresh = false) => {
    setLoading(true);
    setLoadError(null);
    try {
      setCatalogue(await qualificationCatalogueService.get({ fresh }));
    } catch (err: unknown) {
      setLoadError(getErrorMessage(err, 'Unable to load qualifications.'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const focus = useInlineFormFocus(draft !== null, draft?.existing?.id ?? null);

  const save = async () => {
    if (!draft || saving) return;
    const label = draft.label.trim();
    // Both fields on every save: a cleared description is an explicit null.
    const description = blankToNull(draft.description);
    const existing = draft.existing;

    if (!existing) {
      // A new qualification is its name; there is nothing to save without one.
      if (!label) {
        setSaveError('Give the qualification a name.');
        setNameFlagged(true);
        return;
      }
      setSaving(true);
      setSaveError(null);
      setNameFlagged(false);
      try {
        setCatalogue(await qualificationCatalogueService.create({ label, description }));
        setDraft(null);
        toast.success('Qualification added');
      } catch (err: unknown) {
        setSaveError(getErrorMessage(err, 'Unable to save the qualification.'));
      } finally {
        setSaving(false);
      }
      return;
    }

    // An edit is a single-save form (owner decision, 2026-11-05): a name the
    // record cannot hold is not written, the description still saves under
    // the name it has, and the name stays as typed, flagged, until fixed.
    // The description goes without a name, so the server leaves the name as
    // it stands now. Sending back the name this form opened with would undo
    // a rename somebody else made while it was open.
    const keepName = async (reason: string) => {
      const descriptionChanged = description !== (existing.description ?? null);
      let current = existing;
      if (descriptionChanged) {
        const saved = await qualificationCatalogueService.update(existing.id, { description });
        setCatalogue(saved);
        current = saved.department.find((q) => q.id === existing.id) ?? existing;
        setDraft({ ...draft, existing: current });
      }
      setNameFlagged(true);
      setSaveError(
        `${reason} It is still called “${current.label}”.${descriptionChanged ? ' The description was saved.' : ''}`
      );
    };

    setSaving(true);
    setSaveError(null);
    setNameFlagged(false);
    try {
      if (!label) {
        await keepName('A qualification needs a name.');
        return;
      }
      try {
        // The name goes only when this form changed it. Sent unchanged, it
        // is the name the form opened with, and would undo a rename somebody
        // else made while it was open, exactly as in keepName above.
        setCatalogue(
          await qualificationCatalogueService.update(
            existing.id,
            label === existing.label ? { description } : { label, description }
          )
        );
      } catch (err: unknown) {
        // 400 and 422 are the server refusing what was sent. Only the name
        // can be refused, so a refusal while renaming is about the name.
        const { status } = toAppError(err);
        if ((status !== 400 && status !== 422) || label === existing.label) throw err;
        await keepName(getErrorMessage(err, 'That name cannot be used.'));
        return;
      }
      setDraft(null);
      toast.success('Qualification saved');
    } catch (err: unknown) {
      setSaveError(getErrorMessage(err, 'Unable to save the qualification.'));
    } finally {
      setSaving(false);
    }
  };

  const remove = async (q: DepartmentQualification) => {
    const confirmed = await confirm({
      title: 'Delete qualification?',
      message: `${q.label} will no longer be offered on member profiles or in Position Names.`,
      confirmLabel: 'Delete',
      cancelLabel: 'Keep it',
    });
    if (!confirmed) return;
    try {
      setCatalogue(await qualificationCatalogueService.remove(q.id));
      toast.success('Qualification deleted');
    } catch (err: unknown) {
      // The server refuses while a member holds it or a seat lists it, and
      // says which; the counts on screen may be older than that answer.
      toast.error(getErrorMessage(err, 'Unable to delete the qualification.'));
      // Read past the cache: a refused delete invalidates nothing, so the
      // cached catalogue is the very one whose counts were wrong.
      void load(true);
    }
  };

  if (loading) {
    return (
      <div className="flex justify-center py-8" role="status" aria-live="polite">
        <Loader2 className="text-theme-text-muted h-6 w-6 animate-spin" />
      </div>
    );
  }

  if (loadError || !catalogue) {
    return (
      <div className="card p-6">
        <p role="alert" className="text-sm text-red-600 dark:text-red-400">
          {loadError ?? 'Unable to load qualifications.'}
        </p>
        <button type="button" onClick={() => void load()} className="btn-secondary mt-3 text-sm">
          Try again
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="card p-6">
        <div className="mb-1 flex items-center justify-between gap-2">
          <h2 className="text-theme-text-primary text-lg font-semibold">Department qualifications</h2>
          {!draft && (
            <button
              ref={focus.addButton}
              type="button"
              onClick={() => {
                setSaveError(null);
                setDraft(emptyDraft());
              }}
              className="btn-secondary inline-flex shrink-0 items-center gap-1.5 text-sm"
            >
              <Plus className="h-3.5 w-3.5" />
              Add
            </button>
          )}
        </div>
        <p className="text-theme-text-muted mb-4 text-sm">
          Specialities this department certifies for itself. Put one on a member from the Qualifications card on their
          profile, or have a course certify it in the Course Library. To make it clear a member for a seat, tick it for
          one of the department’s own seats under Position Names, in Scheduling Administration → Settings → General. It
          cannot clear a built-in seat such as driver or officer.
        </p>

        {catalogue.department.length === 0 && !draft && (
          <p className="text-theme-text-secondary text-sm">None defined yet.</p>
        )}

        {catalogue.department.length > 0 && (
          <ul className="divide-theme-surface-border divide-y">
            {catalogue.department.map((q) => {
              const inUse = q.holders > 0 || q.seats.length > 0 || q.courses.length > 0;
              return (
                <li key={q.id} className="flex items-start justify-between gap-2 py-3">
                  <div className="min-w-0 flex-1">
                    <p className="text-theme-text-primary font-medium break-words">{q.label}</p>
                    {q.description && <p className="text-theme-text-secondary text-sm break-words">{q.description}</p>}
                    <p className="text-theme-text-muted text-xs break-words">{usedBy(q)}</p>
                  </div>
                  <div className="flex shrink-0 gap-1">
                    <button
                      ref={focus.editButton(q.id)}
                      type="button"
                      onClick={() => {
                        setSaveError(null);
                        setDraft({ existing: q, label: q.label, description: q.description ?? '' });
                      }}
                      className="btn-icon"
                      aria-label={`Edit ${q.label}`}
                      title="Edit"
                      disabled={draft !== null}
                    >
                      <Pencil className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void remove(q)}
                      className="btn-icon text-red-700 disabled:cursor-not-allowed disabled:opacity-40 dark:text-red-400"
                      aria-label={`Delete ${q.label}`}
                      title={inUse ? 'In use: remove it from members, seats and courses first' : 'Delete'}
                      disabled={draft !== null || inUse}
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}

        {draft && (
          // A form, so Enter in the name saves. The fields are not disabled
          // while it saves: that would drop focus from the button just
          // pressed. A second submit is ignored instead.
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
                {draft.existing ? `Edit ${draft.existing.label}` : 'Add a qualification'}
              </legend>
              {draft.existing && (
                <p className="text-theme-text-muted text-sm">
                  Renaming it changes the name everywhere. Members who hold it and seats that require it keep it.
                </p>
              )}
              <div>
                <label htmlFor="department-qualification-label" className="form-label">
                  Name
                </label>
                <input
                  id="department-qualification-label"
                  type="text"
                  className="form-input"
                  maxLength={100}
                  placeholder="e.g. Rescue Swimmer"
                  value={draft.label}
                  aria-invalid={nameFlagged || undefined}
                  aria-describedby={nameFlagged ? 'department-qualification-error' : undefined}
                  onChange={(e) => setDraft({ ...draft, label: e.target.value })}
                />
              </div>
              <div>
                <label htmlFor="department-qualification-description" className="form-label">
                  Description <span className="text-theme-text-muted font-normal">(optional)</span>
                </label>
                <textarea
                  id="department-qualification-description"
                  className="form-input"
                  rows={2}
                  maxLength={2000}
                  placeholder="What a member must do to earn it"
                  value={draft.description}
                  onChange={(e) => setDraft({ ...draft, description: e.target.value })}
                />
              </div>
              {saveError && (
                <p id="department-qualification-error" role="alert" className="text-sm text-red-600 dark:text-red-400">
                  {saveError}
                </p>
              )}
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setDraft(null)} className="btn-secondary">
                  Cancel
                </button>
                <button type="submit" aria-disabled={saving} className="btn-primary inline-flex items-center gap-2">
                  {saving && <Loader2 className="h-4 w-4 animate-spin" />}
                  Save qualification
                </button>
              </div>
            </fieldset>
          </form>
        )}
      </div>

      <div className="card p-6">
        <h2 className="text-theme-text-primary mb-1 text-lg font-semibold">Built-in qualifications</h2>
        <p className="text-theme-text-muted mb-3 text-sm">
          Every department has these. They cannot be changed here, and a department qualification cannot take one of
          their names.
        </p>
        <ul className="text-theme-text-secondary flex flex-wrap gap-2 text-sm">
          {catalogue.built_in.map((q) => (
            <li key={q.code} className="bg-theme-surface-hover rounded-sm px-2 py-1">
              {q.label}
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
};

export default DepartmentQualificationsPanel;
