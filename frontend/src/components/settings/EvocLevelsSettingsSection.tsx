/**
 * EVOC Levels Settings Section
 *
 * Manages the department's EVOC (Emergency Vehicle Operator Course) ladder and
 * the training program that certifies each level.
 *
 * This screen is what makes driver qualification real. Each level can be linked
 * to a training program; when a member completes that program the backend
 * auto-creates operator records on every apparatus requiring that level or
 * lower (see `EvocLevelService.auto_add_operators_for_evoc_completion`). Until
 * levels exist, apparatus carry no EVOC requirement and the driver checks pass
 * everyone unconditionally.
 *
 * Self-contained: owns its own fetching and state rather than threading a dozen
 * props through SettingsPage.
 */

import React, { useCallback, useEffect, useState } from 'react';
import { Loader2, Plus, Pencil, Trash2, X, Check, Link2, ShieldCheck, EyeOff } from 'lucide-react';
import toast from 'react-hot-toast';
import { evocLevelService } from '../../modules/apparatus/services/api';
import type { EvocLevel } from '../../modules/apparatus/types';
import { trainingProgramService } from '../../services/api';
import type { TrainingProgram } from '../../types/training';
import { getErrorMessage, toAppError } from '../../utils/errorHandling';
import { useConfirm } from '../../contexts/ConfirmContext';

interface LevelForm {
  levelNumber: string;
  name: string;
  code: string;
  description: string;
  isCumulative: boolean;
  trainingProgramId: string;
  isActive: boolean;
}

const EMPTY_FORM: LevelForm = {
  levelNumber: '',
  name: '',
  code: '',
  description: '',
  isCumulative: true,
  trainingProgramId: '',
  isActive: true,
};

// The backend's support code for a module the department switched off
// (ErrorCode.ORG_MODULE_DISABLED): stable, unlike the message's wording.
const MODULE_DISABLED_CODE = 'LB-ORG-002';

/**
 * Whether the certifying programs could be read. They live behind the Training
 * router, which is switched on independently of Apparatus, so a department can
 * run this ladder with no programs to link at all.
 */
type ProgramsState = 'loaded' | 'module_off' | 'failed';

const toForm = (level: EvocLevel): LevelForm => ({
  levelNumber: String(level.levelNumber),
  name: level.name,
  code: level.code,
  description: level.description ?? '',
  isCumulative: level.isCumulative,
  trainingProgramId: level.trainingProgramId ?? '',
  isActive: level.isActive,
});

const EvocLevelsSettingsSection: React.FC = () => {
  const { confirm } = useConfirm();
  const [levels, setLevels] = useState<EvocLevel[]>([]);
  const [programs, setPrograms] = useState<TrainingProgram[]>([]);
  const [programsState, setProgramsState] = useState<ProgramsState>('loaded');
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [editingLevel, setEditingLevel] = useState<EvocLevel | null>(null);
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState<LevelForm>(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const loadLevels = useCallback(async () => {
    // activeOnly false: deactivated levels must stay visible here, since this
    // screen is the only place to reactivate one.
    const data = await evocLevelService.getLevels({ activeOnly: false });
    setLevels([...data].sort((a, b) => a.levelNumber - b.levelNumber));
  }, []);

  // After a write that succeeded. A failed reload must not be reported as a
  // failed write: the form would stay open and a second Add would collide
  // with the level just created (AP2-44).
  const refreshAfterWrite = useCallback(async () => {
    try {
      await loadLevels();
    } catch {
      toast.error('Saved, but the list could not be refreshed. Reload the page.');
    }
  }, [loadLevels]);

  // Never rejects: the ladder must not depend on Training. A department that
  // runs Apparatus without Training gets a 403 here on every visit, and
  // treating that as a failed load hid the levels behind a Try again that
  // could never succeed.
  const loadPrograms = useCallback(async () => {
    try {
      const data = await trainingProgramService.getPrograms();
      setPrograms(data.filter((program) => !program.is_template));
      setProgramsState('loaded');
    } catch (err: unknown) {
      setPrograms([]);
      setProgramsState(toAppError(err).code === MODULE_DISABLED_CODE ? 'module_off' : 'failed');
    }
  }, []);

  // Only the levels failing is a failed load: without them the screen would
  // say none are configured and suggest adding level 1 again. The programs
  // failing leaves the ladder usable with linking shown as unavailable, so a
  // linked level is never called uncertified.
  const load = useCallback(async () => {
    setLoading(true);
    setLoadFailed(false);
    try {
      await Promise.all([loadLevels(), loadPrograms()]);
    } catch {
      setLevels([]);
      setLoadFailed(true);
    } finally {
      setLoading(false);
    }
  }, [loadLevels, loadPrograms]);

  useEffect(() => {
    void load();
  }, [load]);

  const resetForm = () => {
    setEditingLevel(null);
    setAdding(false);
    setForm(EMPTY_FORM);
  };

  const nextLevelNumber = () => {
    const highest = levels.reduce((max, level) => Math.max(max, level.levelNumber), 0);
    return String(Math.min(highest + 1, 10));
  };

  const handleSave = async () => {
    const levelNumber = Number(form.levelNumber);
    if (!Number.isInteger(levelNumber) || levelNumber < 1 || levelNumber > 10) {
      toast.error('Level number must be between 1 and 10');
      return;
    }

    setSaving(true);
    try {
      if (editingLevel) {
        // Update: send every field the form owns, using null (not an omitted
        // key) to clear, or the backend's exclude_unset leaves the old value.
        await evocLevelService.updateLevel(editingLevel.id, {
          levelNumber,
          name: form.name.trim(),
          code: form.code.trim().toUpperCase(),
          description: form.description.trim() || null,
          isCumulative: form.isCumulative,
          trainingProgramId: form.trainingProgramId || null,
          isActive: form.isActive,
        });
        toast.success('EVOC level updated');
      } else {
        // Create: omit blanks so empty strings never reach a validator.
        await evocLevelService.createLevel({
          levelNumber,
          name: form.name.trim(),
          code: form.code.trim().toUpperCase(),
          description: form.description.trim() || undefined,
          isCumulative: form.isCumulative,
          trainingProgramId: form.trainingProgramId || undefined,
          sortOrder: levelNumber,
          isActive: form.isActive,
        });
        toast.success('EVOC level created');
      }
      resetForm();
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to save EVOC level'));
      return;
    } finally {
      setSaving(false);
    }
    await refreshAfterWrite();
  };

  const handleDelete = async (level: EvocLevel) => {
    const confirmed = await confirm({
      title: `Delete ${level.name}?`,
      message:
        'The level is removed from the ladder and can no longer be required by any apparatus. ' +
        'A level members hold cannot be deleted, since their operator records would lose it: ' +
        'deactivate it instead to stop using it.',
      confirmLabel: 'Delete level',
      cancelLabel: 'Keep it',
    });
    if (!confirmed) return;

    setDeletingId(level.id);
    try {
      await evocLevelService.deleteLevel(level.id);
      toast.success('EVOC level deleted');
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to delete EVOC level'));
      return;
    } finally {
      setDeletingId(null);
    }
    await refreshAfterWrite();
  };

  const handleToggleActive = async (level: EvocLevel) => {
    try {
      await evocLevelService.updateLevel(level.id, { isActive: !level.isActive });
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to update EVOC level'));
      return;
    }
    await refreshAfterWrite();
  };

  const programName = (programId: string | null) =>
    programId ? (programs.find((program) => program.id === programId)?.name ?? null) : null;

  const programsUnavailable = programsState !== 'loaded';
  const unavailableReason =
    programsState === 'module_off' ? 'the Training module is off' : 'the training programs could not be loaded';

  const isFormValid = form.name.trim() !== '' && form.code.trim() !== '' && form.levelNumber !== '';

  return (
    <div className="space-y-4">
      {/* Title and description come from the page's SettingsPanelHead, which
          renders them as the <h2> every settings section uses. This carried its
          own <h3> while the global settings page mounted it bare; keeping both
          showed the heading twice, and keeping only the <h3> would leave it with
          no <h2> above it — a heading-order jump the accessibility pass counts,
          which is what it did on the rank ladder beside it. */}
      <div className="flex items-center justify-end gap-3">
        {!adding && !editingLevel && !loading && !loadFailed && (
          <button
            type="button"
            onClick={() => {
              setAdding(true);
              setEditingLevel(null);
              setForm({ ...EMPTY_FORM, levelNumber: nextLevelNumber() });
            }}
            className="btn-info inline-flex shrink-0 items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium"
          >
            <Plus className="h-4 w-4" />
            Add Level
          </button>
        )}
      </div>

      {(adding || editingLevel) && (
        <div className="border-theme-surface-border bg-theme-surface-secondary/50 rounded-lg border p-4">
          <p className="text-theme-text-primary mb-3 text-sm font-medium">
            {editingLevel ? `Edit ${editingLevel.name}` : 'New EVOC Level'}
          </p>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-6">
            <div className="sm:col-span-1">
              <label htmlFor="evoc-number" className="text-theme-text-muted mb-1 block text-xs font-medium">
                Level
              </label>
              <input
                inputMode="decimal"
                id="evoc-number"
                type="number"
                min={1}
                max={10}
                value={form.levelNumber}
                onChange={(e) => setForm((prev) => ({ ...prev, levelNumber: e.target.value }))}
                className="form-input"
              />
            </div>
            <div className="sm:col-span-3">
              <label htmlFor="evoc-name" className="text-theme-text-muted mb-1 block text-xs font-medium">
                Name
              </label>
              <input
                id="evoc-name"
                type="text"
                value={form.name}
                onChange={(e) => setForm((prev) => ({ ...prev, name: e.target.value }))}
                placeholder="e.g. EVOC 3 - Engine / Pumper"
                className="form-input"
                maxLength={100}
                autoFocus
              />
            </div>
            <div className="sm:col-span-2">
              <label htmlFor="evoc-code" className="text-theme-text-muted mb-1 block text-xs font-medium">
                Code
              </label>
              <input
                spellCheck={false}
                id="evoc-code"
                type="text"
                value={form.code}
                onChange={(e) => setForm((prev) => ({ ...prev, code: e.target.value.toUpperCase() }))}
                placeholder="e.g. EVOC3"
                className="form-input"
                maxLength={50}
              />
            </div>
          </div>

          <div className="mt-3">
            <label htmlFor="evoc-description" className="text-theme-text-muted mb-1 block text-xs font-medium">
              Description
            </label>
            <input
              id="evoc-description"
              type="text"
              value={form.description}
              onChange={(e) => setForm((prev) => ({ ...prev, description: e.target.value }))}
              placeholder="Which apparatus this level covers"
              className="form-input"
            />
          </div>

          <div className="mt-3">
            <label htmlFor="evoc-program" className="text-theme-text-muted mb-1 block text-xs font-medium">
              Certifying training program
            </label>
            {/* While the programs cannot be read the control is locked, and the
                form keeps the level's stored link: save sends it back
                unchanged rather than clearing a link nobody chose to remove. */}
            <select
              id="evoc-program"
              value={form.trainingProgramId}
              onChange={(e) => setForm((prev) => ({ ...prev, trainingProgramId: e.target.value }))}
              className="form-input"
              disabled={programsUnavailable}
            >
              <option value="">Not linked — certify operators manually</option>
              {programsUnavailable && form.trainingProgramId !== '' && (
                <option value={form.trainingProgramId}>Linked program (kept as it is)</option>
              )}
              {programs.map((program) => (
                <option key={program.id} value={program.id}>
                  {program.name}
                </option>
              ))}
            </select>
            <p className="text-theme-text-muted mt-1 text-xs">
              {programsUnavailable
                ? `Program linking is unavailable because ${unavailableReason}. Any existing link is kept when you save.`
                : 'Completing this program adds the member as an operator on every apparatus requiring this level.'}
            </p>
          </div>

          <div className="mt-3 flex flex-wrap gap-4">
            <label className="text-theme-text-secondary flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={form.isCumulative}
                onChange={(e) => setForm((prev) => ({ ...prev, isCumulative: e.target.checked }))}
                className="form-checkbox"
              />
              Cumulative — grants all lower levels
            </label>
            <label className="text-theme-text-secondary flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={form.isActive}
                onChange={(e) => setForm((prev) => ({ ...prev, isActive: e.target.checked }))}
                className="form-checkbox"
              />
              Active
            </label>
          </div>

          <div className="mt-4 flex justify-end gap-2">
            <button
              type="button"
              onClick={resetForm}
              className="border-theme-surface-border text-theme-text-muted hover:text-theme-text-primary inline-flex items-center gap-1 rounded-md border px-3 py-1.5 text-sm font-medium"
            >
              <X className="h-3.5 w-3.5" /> Cancel
            </button>
            <button
              type="button"
              onClick={() => {
                void handleSave();
              }}
              disabled={saving || !isFormValid}
              className="btn-info inline-flex items-center gap-1 rounded-md px-3 py-1.5 text-sm font-medium disabled:cursor-not-allowed disabled:opacity-50"
            >
              {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
              {editingLevel ? 'Save' : 'Add'}
            </button>
          </div>
        </div>
      )}

      {!loading && !loadFailed && programsState === 'failed' && (
        <div className="alert-danger flex flex-wrap items-center justify-between gap-3" role="alert">
          <p className="text-theme-text-primary text-sm">
            Could not load the training programs, so program links are not shown and cannot be changed. The ladder
            itself is up to date.
          </p>
          <button type="button" className="btn-secondary btn-sm" onClick={() => void loadPrograms()}>
            Try again
          </button>
        </div>
      )}

      {loading ? (
        <div className="flex justify-center py-8" role="status" aria-live="polite">
          <Loader2 className="text-theme-text-muted h-5 w-5 animate-spin" />
        </div>
      ) : loadFailed ? (
        <div className="alert-danger flex flex-wrap items-center justify-between gap-3" role="alert">
          <p className="text-theme-text-primary text-sm">
            Could not load the EVOC levels, so the ladder is not shown and no level can be added.
          </p>
          <button type="button" className="btn-secondary btn-sm" onClick={() => void load()}>
            Try again
          </button>
        </div>
      ) : levels.length === 0 ? (
        <p className="text-theme-text-muted py-8 text-center text-sm">
          No EVOC levels configured. Without them, apparatus cannot carry a driving requirement.
        </p>
      ) : (
        <div className="space-y-1">
          {levels.map((level) => {
            const linkedProgram = programName(level.trainingProgramId);
            return (
              <div
                key={level.id}
                className={`hover:bg-theme-surface-secondary/50 group flex items-start gap-3 rounded-lg px-3 py-2.5 transition-colors ${
                  level.isActive ? '' : 'opacity-60'
                }`}
              >
                <span className="bg-theme-accent-blue-muted text-theme-accent-blue mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-xs font-bold">
                  {level.levelNumber}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-theme-text-primary text-sm font-medium">{level.name}</p>
                    <code className="bg-theme-surface-secondary text-theme-text-muted rounded-sm px-1.5 py-0.5 text-xs">
                      {level.code}
                    </code>
                    {level.isCumulative && (
                      <span className="text-theme-text-muted inline-flex items-center gap-1 text-[11px]">
                        <ShieldCheck className="h-3 w-3" />
                        Cumulative
                      </span>
                    )}
                    {!level.isActive && (
                      <span className="inline-flex items-center gap-1 rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-800 dark:text-amber-400">
                        <EyeOff className="h-3 w-3" />
                        Inactive
                      </span>
                    )}
                  </div>
                  {level.description && <p className="text-theme-text-muted mt-0.5 text-xs">{level.description}</p>}
                  <p className="mt-1 inline-flex items-center gap-1.5 text-xs">
                    <Link2 className="text-theme-text-muted h-3 w-3 shrink-0" />
                    {linkedProgram ? (
                      <span className="text-theme-text-secondary">
                        Certified by <span className="font-medium">{linkedProgram}</span>
                      </span>
                    ) : programsUnavailable && level.trainingProgramId ? (
                      <span className="text-theme-text-muted">
                        Linked to a training program, not shown because {unavailableReason}
                      </span>
                    ) : (
                      <span className="text-theme-text-muted">
                        No certifying program — operators must be added by hand
                      </span>
                    )}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-1 transition-opacity pointer-fine:opacity-0 pointer-fine:group-focus-within:opacity-100 pointer-fine:group-hover:opacity-100">
                  <button
                    type="button"
                    onClick={() => {
                      void handleToggleActive(level);
                    }}
                    className="text-theme-text-muted hover:text-theme-accent-blue hover:bg-theme-accent-blue-muted touch-target-phone rounded-sm px-2 py-1.5 text-xs"
                  >
                    {level.isActive ? 'Deactivate' : 'Activate'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setEditingLevel(level);
                      setAdding(false);
                      setForm(toForm(level));
                    }}
                    className="text-theme-text-muted hover:text-theme-accent-blue hover:bg-theme-accent-blue-muted touch-target-phone rounded-sm p-1.5"
                    aria-label={`Edit ${level.name}`}
                  >
                    <Pencil className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      void handleDelete(level);
                    }}
                    disabled={deletingId === level.id}
                    className="text-theme-text-muted touch-target-phone rounded-sm p-1.5 hover:bg-red-500/10 hover:text-red-500 disabled:opacity-50"
                    aria-label={`Delete ${level.name}`}
                  >
                    {deletingId === level.id ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Trash2 className="h-3.5 w-3.5" />
                    )}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

export default EvocLevelsSettingsSection;
