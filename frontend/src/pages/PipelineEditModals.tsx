/**
 * Edit modals for the pipeline detail page — program details, phases,
 * requirements, and milestones. Each is a small controlled form that calls the
 * matching training-program service method and then asks the parent to reload.
 */

import { CallTypeRequirementPicker } from '../components/training/CallTypeRequirementPicker';
import { EvaluationRequirementFields } from '../components/training/EvaluationRequirementFields';
import React, { useEffect, useState } from 'react';
import { DialogPanel } from '../components/ux/DialogPanel';
import toast from 'react-hot-toast';
import { X, AlertCircle } from 'lucide-react';
import { trainingProgramService, trainingService } from '../services/api';
import { CourseLibraryPicker } from '../components/training/CourseLibraryPicker';
import { RequirementLibraryPicker } from '../components/training/RequirementLibraryPicker';
import { RecencyWindowField } from '../components/training/RecencyWindowField';
import { ChecklistItemsEditor } from '../components/training/ChecklistItemsEditor';
import { ProgramEnrollmentRulesFields } from '../components/training/ProgramEnrollmentRulesFields';
import { ProgramRequirementSettingsFields } from '../components/training/ProgramRequirementSettingsFields';
import { REQUIREMENT_TYPE_LABELS } from '../constants/enums';
import { useCourseLibrary } from '../hooks/useCourseLibrary';
import { useRequirementLibrary } from '../hooks/useRequirementLibrary';
import { getErrorMessage } from '../utils/errorHandling';
import { blankToNull } from '../utils/formValues';
import { countTargetError } from '../utils/requirementTargets';
import { ShiftEvaluationTemplateSelect } from '../components/training/ShiftEvaluationTemplateSelect';
import { TargetPositionSelect } from '../components/training/TargetPositionSelect';
import {
  programRequirementSettingsError,
  programRequirementSettingsFrom,
  toProgramRequirementSettingsCreate,
  toProgramRequirementSettingsUpdate,
  type ProgramRequirementSettingsForm,
} from '../utils/programRequirementSettings';
import type {
  ChecklistItem,
  MilestoneItemInput,
  MilestoneItemType,
  MilestoneMatchMode,
  MilestoneOptions,
  MilestoneRecipientLabel,
  ProgramMilestone,
  ProgramPhase,
  ProgramRequirement,
  ProgramStructureType,
  TrainingProgram,
} from '../types/training';
import { useTablist } from '../hooks/useTablist';
import { useConfirm } from '../contexts/ConfirmContext';

/** Order the requirement-type picker offers, commonest first. */
const REQUIREMENT_TYPE_OPTIONS: { value: string; label: string }[] = [
  'hours',
  'shifts',
  'calls',
  'courses',
  'skills_evaluation',
  'knowledge_test',
  'checklist',
  'certification',
  'evaluated_shifts',
  'transports',
  'refusals',
  'evaluated_calls',
].map((value) => ({ value, label: REQUIREMENT_TYPE_LABELS[value] ?? value }));

// "Sequential" is deliberately absent: nothing in the system ever enforced an
// order between requirements, so it behaved exactly like Flexible while telling
// the officer otherwise. Programs already saved as sequential keep the value —
// it is added back to this list below when one is being edited — but it is not
// offered as a new choice.
const STRUCTURE_TYPES: { value: ProgramStructureType; label: string }[] = [
  { value: 'phases', label: 'Phases — stages, in order' },
  { value: 'flexible', label: 'One list — any order' },
];

const MONTHS: { value: number; label: string }[] = [
  { value: 1, label: 'January' },
  { value: 2, label: 'February' },
  { value: 3, label: 'March' },
  { value: 4, label: 'April' },
  { value: 5, label: 'May' },
  { value: 6, label: 'June' },
  { value: 7, label: 'July' },
  { value: 8, label: 'August' },
  { value: 9, label: 'September' },
  { value: 10, label: 'October' },
  { value: 11, label: 'November' },
  { value: 12, label: 'December' },
];

// Shared modal shell.
const ModalShell: React.FC<{
  title: string;
  onClose: () => void;
  onSubmit: () => void;
  submitting: boolean;
  submitLabel?: string;
  children: React.ReactNode;
}> = ({ title, onClose, onSubmit, submitting, submitLabel = 'Save', children }) => (
  <div
    className="modal-overlay z-50 flex items-center justify-center p-4"
    role="dialog"
    aria-modal="true"
    aria-label={title}
    onKeyDown={(e) => {
      if (e.key === 'Escape') onClose();
    }}
  >
    <DialogPanel onClose={onClose} className="flex max-h-[90dvh] w-full max-w-lg flex-col">
      <div className="border-theme-surface-border flex items-center justify-between border-b p-5">
        <h2 className="text-theme-text-primary text-lg font-bold">{title}</h2>
        <button
          data-dialog-close
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="text-theme-text-muted hover:text-theme-text-primary"
        >
          <X className="h-5 w-5" />
        </button>
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          onSubmit();
        }}
        className="space-y-4 overflow-y-auto p-5"
      >
        {children}
        <div className="flex justify-end gap-3 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="bg-theme-surface text-theme-text-primary hover:bg-theme-surface-hover rounded-lg px-4 py-2 text-sm"
          >
            Cancel
          </button>
          <button type="submit" className="btn-primary text-sm" disabled={submitting}>
            {submitting ? 'Saving…' : submitLabel}
          </button>
        </div>
      </form>
    </DialogPanel>
  </div>
);

// ---------------------------------------------------------------------------
// Program details
// ---------------------------------------------------------------------------

export const EditProgramModal: React.FC<{
  program: TrainingProgram;
  onClose: () => void;
  onSaved: () => void;
}> = ({ program, onClose, onSaved }) => {
  const [name, setName] = useState(program.name);
  const [description, setDescription] = useState(program.description ?? '');
  const [code, setCode] = useState(program.code ?? '');
  const [structureType, setStructureType] = useState<ProgramStructureType>(program.structure_type);
  const [targetPosition, setTargetPosition] = useState(program.target_position ?? '');
  const [timeLimit, setTimeLimit] = useState(program.time_limit_days?.toString() ?? '');
  const [warnDays, setWarnDays] = useState(program.warning_days_before?.toString() ?? '');
  const [extraWarnDays, setExtraWarnDays] = useState(
    (program.reminder_conditions?.days_before_deadline ?? []).join(', ')
  );
  const [remindBelow, setRemindBelow] = useState(
    program.reminder_conditions?.send_if_below_percentage?.toString() ?? ''
  );
  const [isTemplate, setIsTemplate] = useState(!!program.is_template);
  const [active, setActive] = useState(program.active !== false);
  const [recertEnabled, setRecertEnabled] = useState(!!program.recert_enabled);
  const [recertInterval, setRecertInterval] = useState(program.recert_interval_months?.toString() ?? '24');
  const [recertAnchorMonth, setRecertAnchorMonth] = useState(program.recert_anchor_month?.toString() ?? '');
  const [recertAnchorDay, setRecertAnchorDay] = useState(program.recert_anchor_day?.toString() ?? '');
  // Seeded from the resolved list when the response carries it, so an id whose
  // program was deleted is dropped on save rather than refused by the server.
  const [prerequisiteIds, setPrerequisiteIds] = useState<string[]>(
    program.prerequisite_programs?.map((p) => p.id) ?? program.prerequisite_program_ids ?? []
  );
  const [allowsConcurrent, setAllowsConcurrent] = useState(program.allows_concurrent_enrollment !== false);
  const [shiftEvaluationTemplateId, setShiftEvaluationTemplateId] = useState(
    program.shift_evaluation_template_id ?? ''
  );
  const [submitting, setSubmitting] = useState(false);
  const { confirm } = useConfirm();

  // Unticking Active withdraws everyone still in progress, as deleting a
  // pipeline with graduates does, so the officer is told how many first. The
  // count comes from every enrollment, not a status-filtered list.
  const confirmDeactivation = async (): Promise<boolean> => {
    const all = await trainingProgramService.getProgramEnrollments(program.id).catch(() => null);
    const inProgress = all?.filter((e) => e.status === 'active' || e.status === 'on_hold').length;
    const withdrawn =
      inProgress === undefined
        ? 'Every member still in progress on it (active or on hold) will be withdrawn.'
        : inProgress === 0
          ? 'No members are in progress on it, so nobody is withdrawn.'
          : `${inProgress} ${inProgress === 1 ? 'member is' : 'members are'} in progress on it and will be withdrawn.`;
    return confirm({
      title: 'Deactivate pipeline',
      message:
        `Deactivate “${program.name}”? It leaves the pipeline list and nobody new can be enrolled. ${withdrawn} ` +
        `Graduates and other finished enrollments are kept. Reactivating it later will not re-enroll anyone ` +
        `who was withdrawn.`,
      confirmLabel: inProgress === 0 ? 'Deactivate' : 'Deactivate and withdraw',
      cancelLabel: 'Keep it active',
      variant: 'warning',
    });
  };

  const submit = async () => {
    if (!name.trim()) {
      toast.error('Name is required');
      return;
    }
    // Unlike the limits below, this column cannot be cleared: the server
    // refuses a null, and storing one would break the programs list.
    if (!warnDays.trim()) {
      toast.error('First warning is required');
      return;
    }
    // A fixed anchor needs both parts; require them together to avoid an
    // ambiguous "reset in March, day unknown".
    if (recertEnabled && !!recertAnchorMonth !== !!recertAnchorDay) {
      toast.error('Set both the reset month and day, or leave both blank');
      return;
    }
    // A cycle that ends on one calendar date can only run whole years.
    if (recertEnabled && recertAnchorMonth && Number(recertInterval || 12) % 12 !== 0) {
      toast.error('A cycle that ends on a fixed date must be whole years, such as 12 or 24 months');
      return;
    }
    // "30, 14, 7" -> [30, 14, 7]. A non-numeric entry is a typo worth naming
    // rather than silently dropping a reminder the department expects.
    const parsedWarnDays = extraWarnDays
      .split(',')
      .map((part) => part.trim())
      .filter(Boolean);
    if (parsedWarnDays.some((part) => !/^\d+$/.test(part))) {
      toast.error('Reminder days must be whole numbers separated by commas, e.g. 30, 14, 7');
      return;
    }
    if (program.active !== false && !active && !(await confirmDeactivation())) return;
    setSubmitting(true);
    try {
      // An emptied field goes out as null, not an omitted key: the update is
      // partial, so an omitted key keeps the stored value. A stale target
      // position kept unlocking shift seats, a stale time limit kept putting
      // deadlines on new enrollments, and a stale recert anchor kept resetting
      // progress on the old date.
      await trainingProgramService.updateProgram(program.id, {
        name: name.trim(),
        description: blankToNull(description),
        code: blankToNull(code),
        structure_type: structureType,
        target_position: blankToNull(targetPosition),
        time_limit_days: timeLimit ? Number(timeLimit) : null,
        warning_days_before: Number(warnDays),
        reminder_conditions: {
          days_before_deadline: parsedWarnDays.map(Number),
          // Omitting this one does clear it: the backend replaces the whole
          // reminder_conditions object rather than merging into it.
          send_if_below_percentage: remindBelow ? Number(remindBelow) : undefined,
        },
        is_template: isTemplate,
        active,
        recert_enabled: recertEnabled,
        // With recert off these stay untouched (recert_enabled gates every
        // reader), so turning it back on restores the earlier schedule.
        recert_interval_months: recertEnabled ? (recertInterval ? Number(recertInterval) : null) : undefined,
        recert_anchor_month: recertEnabled ? (recertAnchorMonth ? Number(recertAnchorMonth) : null) : undefined,
        recert_anchor_day: recertEnabled ? (recertAnchorDay ? Number(recertAnchorDay) : null) : undefined,
        // Always sent: an emptied list must reach the server as [] to clear.
        prerequisite_program_ids: prerequisiteIds,
        allows_concurrent_enrollment: allowsConcurrent,
        // Always sent, so choosing "No evaluation form" clears it.
        shift_evaluation_template_id: blankToNull(shiftEvaluationTemplateId),
      });
      toast.success('Pipeline updated');
      onSaved();
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Failed to update pipeline'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <ModalShell title="Edit pipeline details" onClose={onClose} onSubmit={() => void submit()} submitting={submitting}>
      <div>
        <label className="form-label" htmlFor="ep-name">
          Name
        </label>
        <input id="ep-name" className="form-input" value={name} onChange={(e) => setName(e.target.value)} />
      </div>
      <div>
        <label className="form-label" htmlFor="ep-desc">
          Description
        </label>
        <textarea
          id="ep-desc"
          className="form-input"
          rows={3}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
        />
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div>
          <label className="form-label" htmlFor="ep-code">
            Code
          </label>
          <input
            spellCheck={false}
            id="ep-code"
            className="form-input"
            value={code}
            onChange={(e) => setCode(e.target.value)}
            placeholder="e.g. FF-RECRUIT"
          />
        </div>
        <div>
          <label className="form-label" htmlFor="ep-structure">
            Structure
          </label>
          <select
            id="ep-structure"
            className="form-input"
            value={structureType}
            onChange={(e) => setStructureType(e.target.value as ProgramStructureType)}
          >
            {(STRUCTURE_TYPES.some((s) => s.value === structureType)
              ? STRUCTURE_TYPES
              : [...STRUCTURE_TYPES, { value: structureType, label: 'Sequential (legacy)' }]
            ).map((s) => (
              <option key={s.value} value={s.value}>
                {s.label}
              </option>
            ))}
          </select>
        </div>
      </div>
      <ShiftEvaluationTemplateSelect
        id="ep-evaluation-template"
        value={shiftEvaluationTemplateId}
        onChange={setShiftEvaluationTemplateId}
      />
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div>
          <label className="form-label" htmlFor="ep-target">
            Target position
          </label>
          {/* A select, as in the wizard: typed by hand, a program for one of
              the department's own seats needed that seat's internal key. */}
          <TargetPositionSelect id="ep-target" value={targetPosition} onChange={setTargetPosition} />
        </div>
        <div>
          <label className="form-label" htmlFor="ep-limit">
            Time limit (days)
          </label>
          <input
            inputMode="decimal"
            id="ep-limit"
            type="number"
            min={1}
            className="form-input"
            value={timeLimit}
            onChange={(e) => setTimeLimit(e.target.value)}
          />
        </div>
      </div>
      <div className="border-theme-surface-border space-y-3 rounded-md border p-3">
        <p className="text-theme-text-primary text-sm font-medium">Deadline reminders</p>
        <div>
          <label className="form-label" htmlFor="ep-warn">
            First warning (days before the due date)
          </label>
          <input
            inputMode="decimal"
            id="ep-warn"
            type="number"
            min={0}
            className="form-input"
            value={warnDays}
            onChange={(e) => setWarnDays(e.target.value)}
          />
        </div>
        <div>
          <label className="form-label" htmlFor="ep-warn-extra">
            All reminder days (optional)
          </label>
          <input
            id="ep-warn-extra"
            className="form-input"
            value={extraWarnDays}
            onChange={(e) => setExtraWarnDays(e.target.value)}
            placeholder="e.g. 30, 14, 7"
          />
          <p className="text-theme-text-muted mt-1 text-xs">
            Leave blank to use the first warning above plus follow-ups 14 and 7 days out.
          </p>
        </div>
        <div>
          <label className="form-label" htmlFor="ep-warn-below">
            Only remind members below this percent complete (optional)
          </label>
          <input
            inputMode="decimal"
            id="ep-warn-below"
            type="number"
            min={0}
            max={100}
            className="form-input"
            value={remindBelow}
            onChange={(e) => setRemindBelow(e.target.value)}
            placeholder="e.g. 40"
          />
          <p className="text-theme-text-muted mt-1 text-xs">
            Leave blank to remind everyone. Set it to stop nagging members who are already on track.
          </p>
        </div>
      </div>
      <div className="flex items-center gap-6">
        <label className="text-theme-text-secondary inline-flex items-center gap-2 text-sm">
          <input type="checkbox" checked={isTemplate} onChange={(e) => setIsTemplate(e.target.checked)} /> Template
        </label>
        <label className="text-theme-text-secondary inline-flex items-center gap-2 text-sm">
          <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} /> Active
        </label>
      </div>
      <ProgramEnrollmentRulesFields
        excludeProgramId={program.id}
        knownPrerequisites={program.prerequisite_programs}
        selectedIds={prerequisiteIds}
        onSelectedIdsChange={setPrerequisiteIds}
        allowsConcurrent={allowsConcurrent}
        onAllowsConcurrentChange={setAllowsConcurrent}
      />
      <div className="border-theme-surface-border space-y-3 rounded-md border p-3">
        <label className="text-theme-text-primary inline-flex items-center gap-2 text-sm font-medium">
          <input type="checkbox" checked={recertEnabled} onChange={(e) => setRecertEnabled(e.target.checked)} />
          Recertification cycle (auto-reset)
        </label>
        <p className="text-theme-text-muted text-xs">
          Clears each member&apos;s progress on a recurring deadline so a fresh certification cycle can begin — e.g.
          NREMT&apos;s biennial recert due every other March 30.
        </p>
        {recertEnabled && (
          <div className="space-y-3">
            <div>
              <label className="form-label" htmlFor="ep-recert-interval">
                Cycle length (months)
              </label>
              <input
                inputMode="decimal"
                id="ep-recert-interval"
                type="number"
                min={1}
                max={120}
                className="form-input"
                value={recertInterval}
                onChange={(e) => setRecertInterval(e.target.value)}
                placeholder="e.g. 24 for a two-year cycle"
              />
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="form-label" htmlFor="ep-recert-month">
                  Reset month <span className="text-theme-text-muted">(optional)</span>
                </label>
                <select
                  id="ep-recert-month"
                  className="form-input"
                  value={recertAnchorMonth}
                  onChange={(e) => setRecertAnchorMonth(e.target.value)}
                >
                  <option value="">Roll from enrollment date</option>
                  {MONTHS.map((m) => (
                    <option key={m.value} value={m.value}>
                      {m.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="form-label" htmlFor="ep-recert-day">
                  Reset day <span className="text-theme-text-muted">(optional)</span>
                </label>
                <input
                  inputMode="decimal"
                  id="ep-recert-day"
                  type="number"
                  min={1}
                  max={31}
                  className="form-input"
                  value={recertAnchorDay}
                  onChange={(e) => setRecertAnchorDay(e.target.value)}
                  placeholder="e.g. 30"
                />
              </div>
            </div>
            <p className="text-theme-text-muted text-xs">
              Set a month and day to pin the reset to a fixed calendar date; leave them blank to reset on a rolling
              schedule from each member&apos;s enrollment date.
            </p>
          </div>
        )}
      </div>
    </ModalShell>
  );
};

// ---------------------------------------------------------------------------
// Phase (add / edit)
// ---------------------------------------------------------------------------

export const PhaseFormModal: React.FC<{
  programId: string;
  phase?: ProgramPhase | undefined;
  nextPhaseNumber: number;
  /** Every phase in the program, so this one can be gated behind others. */
  allPhases?: ProgramPhase[];
  onClose: () => void;
  onSaved: () => void;
}> = ({ programId, phase, nextPhaseNumber, allPhases = [], onClose, onSaved }) => {
  const [name, setName] = useState(phase?.name ?? '');
  const [description, setDescription] = useState(phase?.description ?? '');
  const [timeLimit, setTimeLimit] = useState(phase?.time_limit_days?.toString() ?? '');
  const [manual, setManual] = useState(!!phase?.requires_manual_advancement);
  const [prerequisites, setPrerequisites] = useState<string[]>(phase?.prerequisite_phase_ids ?? []);
  const [submitting, setSubmitting] = useState(false);

  // A phase can't be gated behind itself, and there is nothing to pick from
  // until the program has more than one phase.
  const selectablePhases = allPhases.filter((p) => p.id !== phase?.id);

  const togglePrerequisite = (id: string) => {
    setPrerequisites((prev) => (prev.includes(id) ? prev.filter((p) => p !== id) : [...prev, id]));
  };

  const submit = async () => {
    if (!name.trim()) {
      toast.error('Name is required');
      return;
    }
    setSubmitting(true);
    try {
      if (phase) {
        // null on a clear: an omitted key keeps the stored value.
        await trainingProgramService.updateProgramPhase(programId, phase.id, {
          name: name.trim(),
          description: blankToNull(description),
          time_limit_days: timeLimit ? Number(timeLimit) : null,
          requires_manual_advancement: manual,
          prerequisite_phase_ids: prerequisites,
        });
        toast.success('Phase updated');
      } else {
        await trainingProgramService.createProgramPhase(programId, {
          program_id: programId,
          phase_number: nextPhaseNumber,
          name: name.trim(),
          description: description.trim() || undefined,
          time_limit_days: timeLimit ? Number(timeLimit) : undefined,
          requires_manual_advancement: manual,
          prerequisite_phase_ids: prerequisites.length ? prerequisites : undefined,
        });
        toast.success('Phase added');
      }
      onSaved();
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Failed to save phase'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <ModalShell
      title={phase ? 'Edit phase' : 'Add phase'}
      onClose={onClose}
      onSubmit={() => void submit()}
      submitting={submitting}
    >
      <div>
        <label className="form-label" htmlFor="ph-name">
          Name
        </label>
        <input id="ph-name" className="form-input" value={name} onChange={(e) => setName(e.target.value)} />
      </div>
      <div>
        <label className="form-label" htmlFor="ph-desc">
          Description
        </label>
        <textarea
          id="ph-desc"
          className="form-input"
          rows={2}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
        />
      </div>
      <div>
        <label className="form-label" htmlFor="ph-limit">
          Time limit (days)
        </label>
        <input
          inputMode="decimal"
          id="ph-limit"
          type="number"
          min={1}
          className="form-input"
          value={timeLimit}
          onChange={(e) => setTimeLimit(e.target.value)}
        />
      </div>
      <label className="text-theme-text-secondary inline-flex items-center gap-2 text-sm">
        <input type="checkbox" checked={manual} onChange={(e) => setManual(e.target.checked)} />
        Require officer approval to advance out of this phase
      </label>
      {selectablePhases.length > 0 && (
        <div>
          <span className="form-label">Finish these phases first</span>
          <p className="text-theme-text-muted mb-2 text-xs">
            Leave all unchecked to let members reach this phase in the normal order. Tick a phase to hold them back
            until it is finished.
          </p>
          <div className="space-y-1">
            {selectablePhases.map((p) => (
              <label key={p.id} className="text-theme-text-secondary flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={prerequisites.includes(p.id)}
                  onChange={() => togglePrerequisite(p.id)}
                />
                Phase {p.phase_number}: {p.name}
              </label>
            ))}
          </div>
        </div>
      )}
    </ModalShell>
  );
};

// ---------------------------------------------------------------------------
// Requirement (add / edit)
// ---------------------------------------------------------------------------

export const RequirementFormModal: React.FC<{
  programId: string;
  phaseId: string | null;
  link?: ProgramRequirement | undefined;
  sortOrder: number;
  /** Requirement ids already attached to this program, to block double-linking. */
  linkedRequirementIds?: string[];
  onClose: () => void;
  onSaved: () => void;
}> = ({ programId, phaseId, link, sortOrder, linkedRequirementIds = [], onClose, onSaved }) => {
  const tablist = useTablist();
  const req = link?.requirement;
  const [name, setName] = useState(req?.name ?? '');
  const [description, setDescription] = useState(req?.description ?? '');
  const [type, setType] = useState<string>(req?.requirement_type ?? 'hours');
  const [hours, setHours] = useState(req?.required_hours?.toString() ?? '');
  const [shifts, setShifts] = useState(req?.required_shifts?.toString() ?? '');
  const [calls, setCalls] = useState(req?.required_calls?.toString() ?? '');
  const [transports, setTransports] = useState(req?.required_transports?.toString() ?? '');
  const [refusals, setRefusals] = useState(req?.required_refusals?.toString() ?? '');
  const [excludesLowest, setExcludesLowest] = useState(req?.evaluation_excludes_lowest_rating === true);
  const [callTypes, setCallTypes] = useState<string[]>(req?.required_call_types ?? []);
  const [passing, setPassing] = useState(req?.passing_score?.toString() ?? '');
  const [attempts, setAttempts] = useState(req?.max_attempts?.toString() ?? '');
  const [checklist, setChecklist] = useState<ChecklistItem[]>(req?.checklist_items ?? []);
  const [requiredCourses, setRequiredCourses] = useState<string[]>(req?.required_courses ?? []);
  const [recencyDays, setRecencyDays] = useState<number | undefined>(req?.recency_days ?? undefined);
  const [isRequired, setIsRequired] = useState(link?.is_required !== false);
  // Only asked when adding: whether members already enrolled take on the new
  // requirement too. Defaults to yes, which is what adding always did.
  const [applyToCurrent, setApplyToCurrent] = useState(true);
  const [allowsExternal, setAllowsExternal] = useState(req?.allows_external_credit === true);
  // The link's own settings, for this program only — editable on a shared
  // department requirement too, since they never reach the department's copy.
  const [linkSettings, setLinkSettings] = useState<ProgramRequirementSettingsForm>(() =>
    programRequirementSettingsFrom(link)
  );
  const [submitting, setSubmitting] = useState(false);
  const { courses, loading: coursesLoading, error: coursesError } = useCourseLibrary();
  const linksCourses = type === 'courses' || type === 'certification';

  // Adding offers two routes: attach a requirement the department already
  // tracks (the common case — CPR, HIPAA, an imported NFPA item), or define a
  // program-specific one. Editing has no mode; it always edits the requirement
  // behind the existing link.
  const [mode, setMode] = useState<'existing' | 'new'>('existing');
  const [existingId, setExistingId] = useState('');
  const { requirements: library, loading: libraryLoading, error: libraryError } = useRequirementLibrary();
  const linkingExisting = !link && mode === 'existing';
  // A linked-in requirement is the department's row, so edits here reach every
  // other program and the department requirements page.
  const editingShared = Boolean(link) && link?.owns_requirement === false;

  const linkExisting = async () => {
    if (!existingId) {
      toast.error('Pick a requirement to link');
      return;
    }
    const settingsProblem = programRequirementSettingsError(linkSettings);
    if (settingsProblem) {
      toast.error(settingsProblem);
      return;
    }
    setSubmitting(true);
    try {
      await trainingProgramService.addProgramRequirement(programId, {
        program_id: programId,
        phase_id: phaseId ?? undefined,
        requirement_id: existingId,
        is_required: isRequired,
        sort_order: sortOrder,
        // The department owns this one; unlinking must not delete it.
        owns_requirement: false,
        apply_to_current_enrollments: applyToCurrent,
        ...toProgramRequirementSettingsCreate(linkSettings),
      });
      toast.success('Requirement linked');
      onSaved();
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Failed to link requirement'));
    } finally {
      setSubmitting(false);
    }
  };

  const submit = async () => {
    if (linkingExisting) {
      await linkExisting();
      return;
    }
    if (!name.trim()) {
      toast.error('Name is required');
      return;
    }
    const targetProblem = countTargetError(type, name, {
      required_hours: hours,
      required_shifts: shifts,
      required_calls: calls,
      required_transports: transports,
      required_refusals: refusals,
    });
    if (targetProblem) {
      toast.error(targetProblem);
      return;
    }
    const settingsProblem = programRequirementSettingsError(linkSettings);
    if (settingsProblem) {
      toast.error(settingsProblem);
      return;
    }
    setSubmitting(true);
    try {
      // Every optional field is sent on every save, as an explicit null when
      // it does not apply. Omitting reads as "leave alone", which is how a
      // requirement switched from hours to shifts kept its old hours target
      // and went on evaluating against it. The same reasoning already applied
      // to required_courses below; it applies to all of them.
      const payload = {
        name: name.trim(),
        description: blankToNull(description),
        requirement_type: type as never,
        required_hours: type === 'hours' && hours ? Number(hours) : null,
        required_shifts: (type === 'shifts' || type === 'evaluated_shifts') && shifts ? Number(shifts) : null,
        required_calls: (type === 'calls' || type === 'evaluated_calls') && calls ? Number(calls) : null,
        required_transports: type === 'transports' && transports ? Number(transports) : null,
        required_refusals: type === 'refusals' && refusals ? Number(refusals) : null,
        // A boolean on every save: the column refuses null.
        evaluation_excludes_lowest_rating: type === 'evaluated_shifts' && excludesLowest,
        // Empty means every call counts, so switching away clears it.
        required_call_types: type === 'calls' ? callTypes : [],
        passing_score: type === 'knowledge_test' && passing ? Number(passing) : null,
        max_attempts: type === 'knowledge_test' && attempts ? Number(attempts) : null,
        checklist_items: type === 'checklist' ? checklist.filter((i) => i.text.trim()) : null,
        // A leftover course id narrows the hours evaluator to only that
        // course's records, so switching away has to clear the links.
        required_courses: linksCourses ? requiredCourses : [],
        // Null lifts a freshness window the officer previously set.
        recency_days: linksCourses ? (recencyDays ?? null) : null,
        allows_external_credit: allowsExternal,
      };
      if (link) {
        await trainingProgramService.updateRequirementEnhanced(link.requirement_id, payload);
        // Every link field the form owns goes on every save, a cleared one as
        // null — an omitted key would leave the old value in place.
        await trainingProgramService.updateProgramRequirement(programId, link.id, {
          is_required: isRequired,
          ...toProgramRequirementSettingsUpdate(linkSettings),
        });
        toast.success('Requirement updated');
      } else {
        const created = await trainingProgramService.createRequirementEnhanced({
          ...payload,
          frequency: 'one_time',
          applies_to_all: false,
        } as never);
        try {
          await trainingProgramService.addProgramRequirement(programId, {
            program_id: programId,
            phase_id: phaseId ?? undefined,
            requirement_id: created.id,
            is_required: isRequired,
            sort_order: sortOrder,
            // Created here for this program, so unlinking may clean it up.
            owns_requirement: true,
            apply_to_current_enrollments: applyToCurrent,
            ...toProgramRequirementSettingsCreate(linkSettings),
          });
        } catch (linkError: unknown) {
          // Nothing uses the requirement yet. Left behind it would sit in the
          // department's list, with another beside it for each further Save.
          await trainingService.deleteRequirement(created.id).catch(() => undefined);
          throw linkError;
        }
        toast.success('Requirement added');
      }
      onSaved();
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Failed to save requirement'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <ModalShell
      title={link ? 'Edit requirement' : 'Add requirement'}
      onClose={onClose}
      onSubmit={() => void submit()}
      submitting={submitting}
      submitLabel={linkingExisting ? 'Link requirement' : 'Save'}
    >
      {!link && (
        <div className="tab-scroll" role="tablist" {...tablist} aria-label="How to add the requirement">
          {(
            [
              { value: 'existing', label: 'Use an existing requirement' },
              { value: 'new', label: 'Create a new one' },
            ] as const
          ).map((opt) => (
            <button
              key={opt.value}
              type="button"
              role="tab"
              aria-selected={mode === opt.value}
              onClick={() => setMode(opt.value)}
              className={`shrink-0 border-b-2 px-3 py-2 text-sm whitespace-nowrap ${
                mode === opt.value
                  ? 'border-red-700 font-medium text-red-700 dark:border-red-400 dark:text-red-400'
                  : 'text-theme-text-secondary hover:text-theme-text-primary border-transparent'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      )}

      {linkingExisting && (
        <RequirementLibraryPicker
          idPrefix="rq"
          requirements={library}
          loading={libraryLoading}
          error={libraryError}
          linkedIds={linkedRequirementIds}
          selectedId={existingId}
          onChange={setExistingId}
        />
      )}

      {editingShared && (
        <div className="flex items-start gap-3 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3">
          <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-amber-700 dark:text-amber-400" aria-hidden="true" />
          <p className="text-theme-text-secondary text-sm">
            This is a department requirement linked into the program. Changes here apply everywhere it is used — only
            &ldquo;Required to complete the phase&rdquo; and the &ldquo;In this program&rdquo; settings are specific to
            this program.
          </p>
        </div>
      )}

      {!linkingExisting && (
        <>
          <div>
            <label className="form-label" htmlFor="rq-name">
              Name
            </label>
            <input id="rq-name" className="form-input" value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <div>
            <label className="form-label" htmlFor="rq-desc">
              Description
            </label>
            <textarea
              id="rq-desc"
              className="form-input"
              rows={2}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </div>
          <div>
            <label className="form-label" htmlFor="rq-type">
              Type
            </label>
            <select id="rq-type" className="form-input" value={type} onChange={(e) => setType(e.target.value)}>
              {REQUIREMENT_TYPE_OPTIONS.map((t) => (
                <option key={t.value} value={t.value}>
                  {t.label}
                </option>
              ))}
            </select>
          </div>
          {type === 'hours' && (
            <div>
              <label className="form-label" htmlFor="rq-hours">
                Required hours
              </label>
              <input
                inputMode="decimal"
                id="rq-hours"
                type="number"
                min={0}
                step={0.5}
                className="form-input"
                value={hours}
                onChange={(e) => setHours(e.target.value)}
              />
            </div>
          )}
          {type === 'shifts' && (
            <div>
              <label className="form-label" htmlFor="rq-shifts">
                Required shifts
              </label>
              <input
                inputMode="decimal"
                id="rq-shifts"
                type="number"
                min={1}
                className="form-input"
                value={shifts}
                onChange={(e) => setShifts(e.target.value)}
              />
            </div>
          )}
          {type === 'calls' && (
            <div>
              <label className="form-label" htmlFor="rq-calls">
                Required calls
              </label>
              <input
                inputMode="decimal"
                id="rq-calls"
                type="number"
                min={1}
                className="form-input"
                value={calls}
                onChange={(e) => setCalls(e.target.value)}
              />
              <div className="mt-3">
                <CallTypeRequirementPicker value={callTypes} onChange={setCallTypes} />
              </div>
            </div>
          )}
          <EvaluationRequirementFields
            idPrefix="rq"
            type={type}
            shifts={shifts}
            calls={calls}
            transports={transports}
            refusals={refusals}
            excludesLowest={excludesLowest}
            onShiftsChange={setShifts}
            onCallsChange={setCalls}
            onTransportsChange={setTransports}
            onRefusalsChange={setRefusals}
            onExcludesLowestChange={setExcludesLowest}
          />
          {type === 'knowledge_test' && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="form-label" htmlFor="rq-pass">
                  Passing score (%)
                </label>
                <input
                  inputMode="decimal"
                  id="rq-pass"
                  type="number"
                  min={0}
                  max={100}
                  className="form-input"
                  value={passing}
                  onChange={(e) => setPassing(e.target.value)}
                />
              </div>
              <div>
                <label className="form-label" htmlFor="rq-att">
                  Max attempts
                </label>
                <input
                  inputMode="decimal"
                  id="rq-att"
                  type="number"
                  min={1}
                  className="form-input"
                  value={attempts}
                  onChange={(e) => setAttempts(e.target.value)}
                />
              </div>
            </div>
          )}
          {type === 'checklist' && <ChecklistItemsEditor idPrefix="rq" items={checklist} onChange={setChecklist} />}
          {linksCourses && (
            <CourseLibraryPicker
              idPrefix="rq"
              compact
              courses={courses}
              loading={coursesLoading}
              error={coursesError}
              variant={type === 'certification' ? 'certification' : 'courses'}
              selectedIds={requiredCourses}
              onChange={setRequiredCourses}
            />
          )}
          {linksCourses && <RecencyWindowField idPrefix="rq" value={recencyDays} onChange={setRecencyDays} />}
          {(type === 'hours' || type === 'courses') && (
            <div className="flex items-start gap-3 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3">
              <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-amber-700 dark:text-amber-400" aria-hidden="true" />
              <div className="space-y-2">
                <p className="text-theme-text-secondary text-sm">
                  {allowsExternal ? (
                    <>
                      Imported courses <strong>will</strong> count toward this requirement when they carry a matching
                      category (e.g. a Vector Solutions completion).
                    </>
                  ) : (
                    <>
                      By default, imported courses (e.g. Vector Solutions) <strong>will not</strong> count toward this
                      requirement — only an in-house session, a skills test, or manual sign-off satisfies it.
                    </>
                  )}
                </p>
                <label className="flex cursor-pointer items-start gap-2">
                  <input
                    type="checkbox"
                    className="mt-0.5"
                    checked={allowsExternal}
                    onChange={(e) => setAllowsExternal(e.target.checked)}
                  />
                  <span className="text-theme-text-secondary text-sm">
                    Accept external / imported training credit for this requirement
                  </span>
                </label>
              </div>
            </div>
          )}
        </>
      )}
      <label className="text-theme-text-secondary inline-flex items-center gap-2 text-sm">
        <input type="checkbox" checked={isRequired} onChange={(e) => setIsRequired(e.target.checked)} />
        Required to complete the phase
      </label>
      <ProgramRequirementSettingsFields
        idPrefix="rq"
        value={linkSettings}
        onChange={(field, value) => setLinkSettings((current) => ({ ...current, [field]: value }))}
      />
      {!link && (
        <fieldset className="space-y-2">
          <legend className="form-label">Members already enrolled</legend>
          <label className="text-theme-text-secondary flex items-start gap-2 text-sm">
            <input
              type="radio"
              name="apply-to-current-enrollments"
              className="mt-1"
              checked={applyToCurrent}
              onChange={() => setApplyToCurrent(true)}
            />
            <span>Hold them to it too — it is added to their progress now</span>
          </label>
          <label className="text-theme-text-secondary flex items-start gap-2 text-sm">
            <input
              type="radio"
              name="apply-to-current-enrollments"
              className="mt-1"
              checked={!applyToCurrent}
              onChange={() => setApplyToCurrent(false)}
            />
            <span>Only members who enroll from now on — it is recorded as waived for everyone already enrolled</span>
          </label>
        </fieldset>
      )}
    </ModalShell>
  );
};

// ---------------------------------------------------------------------------
// Milestone (add / edit)
// ---------------------------------------------------------------------------

const MILESTONE_ITEM_LABELS: Record<MilestoneItemType, string> = {
  course: 'Course',
  skill_test: 'Skills test',
  knowledge_test: 'Knowledge test',
};

const OPTION_KEYS: Record<MilestoneItemType, 'courses' | 'skill_tests' | 'knowledge_tests'> = {
  course: 'courses',
  skill_test: 'skill_tests',
  knowledge_test: 'knowledge_tests',
};

interface ChosenItem extends MilestoneItemInput {
  name?: string | null | undefined;
}

const itemKey = (item: MilestoneItemInput) => `${item.item_type}:${item.item_id}`;

/** What decides when a milestone is reached; an edit that changes it re-baselines. */
const triggerSignature = (
  usePercentage: boolean,
  threshold: string,
  items: MilestoneItemInput[],
  matchMode: MilestoneMatchMode,
  countsPrior: boolean
) =>
  JSON.stringify([
    usePercentage ? Number(threshold) : null,
    items.map(itemKey).sort(),
    // How the items combine only matters once there is more than one.
    items.length > 1 ? matchMode : 'all',
    items.length > 0 ? countsPrior : false,
  ]);

export const MilestoneFormModal: React.FC<{
  programId: string;
  phases: ProgramPhase[];
  milestone?: ProgramMilestone | undefined;
  onClose: () => void;
  onSaved: () => void;
}> = ({ programId, phases, milestone, onClose, onSaved }) => {
  const initialItems: ChosenItem[] = (milestone?.items ?? []).map((item) => ({
    item_type: item.item_type,
    item_id: item.item_id,
    name: item.name,
  }));
  const initialThreshold = milestone ? milestone.completion_percentage_threshold : 100;
  const [name, setName] = useState(milestone?.name ?? '');
  const [description, setDescription] = useState(milestone?.description ?? '');
  const [usePercentage, setUsePercentage] = useState(initialThreshold !== null && initialThreshold !== undefined);
  const [threshold, setThreshold] = useState(initialThreshold?.toString() ?? '100');
  const [items, setItems] = useState<ChosenItem[]>(initialItems);
  const [matchMode, setMatchMode] = useState<MilestoneMatchMode>(milestone?.item_match_mode ?? 'all');
  const [countsPrior, setCountsPrior] = useState(milestone?.counts_prior_completions ?? false);
  const [notifyMember, setNotifyMember] = useState(milestone?.notify_member ?? true);
  const [message, setMessage] = useState(milestone?.notification_message ?? '');
  const [positionIds, setPositionIds] = useState<string[]>((milestone?.notify_positions ?? []).map((p) => p.id));
  const [users, setUsers] = useState<MilestoneRecipientLabel[]>(milestone?.notify_users ?? []);
  const [officerMessage, setOfficerMessage] = useState(milestone?.officer_message ?? '');
  const [phaseId, setPhaseId] = useState(milestone?.phase_id ?? '');
  const [submitting, setSubmitting] = useState(false);

  const [options, setOptions] = useState<MilestoneOptions | null>(null);
  const [optionsError, setOptionsError] = useState('');
  const [pickType, setPickType] = useState<MilestoneItemType>('course');
  const [pickId, setPickId] = useState('');
  const [pickUserId, setPickUserId] = useState('');

  const [initialSignature] = useState(() =>
    triggerSignature(
      initialThreshold !== null && initialThreshold !== undefined,
      initialThreshold?.toString() ?? '100',
      initialItems,
      milestone?.item_match_mode ?? 'all',
      milestone?.counts_prior_completions ?? false
    )
  );

  useEffect(() => {
    if (milestone) setPhaseId(milestone.phase_id ?? '');
  }, [milestone]);

  useEffect(() => {
    let cancelled = false;
    trainingProgramService
      .getMilestoneOptions()
      .then((data) => {
        if (!cancelled) setOptions(data);
      })
      .catch((err: unknown) => {
        if (!cancelled) setOptionsError(getErrorMessage(err, 'Could not load courses, tests and recipients'));
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const triggersChanged =
    milestone !== undefined &&
    triggerSignature(usePercentage, threshold, items, matchMode, countsPrior) !== initialSignature;

  const chosenKeys = new Set(items.map(itemKey));
  const pickable = (options?.[OPTION_KEYS[pickType]] ?? []).filter(
    (option) => !chosenKeys.has(itemKey({ item_type: pickType, item_id: option.id }))
  );
  const chosenUserIds = new Set(users.map((u) => u.id));
  const pickableMembers = (options?.members ?? []).filter((m) => !chosenUserIds.has(m.id));
  const hasOfficerRecipients = positionIds.length > 0 || users.length > 0;

  const addItem = () => {
    const option = pickable.find((o) => o.id === pickId);
    if (!option) return;
    setItems((current) => [...current, { item_type: pickType, item_id: option.id, name: option.name }]);
    setPickId('');
  };

  const addUser = () => {
    const option = pickableMembers.find((m) => m.id === pickUserId);
    if (!option) return;
    setUsers((current) => [...current, { id: option.id, name: option.name }]);
    setPickUserId('');
  };

  const togglePosition = (id: string) => {
    setPositionIds((current) => (current.includes(id) ? current.filter((p) => p !== id) : [...current, id]));
  };

  const submit = async () => {
    if (!name.trim()) {
      toast.error('Name is required');
      return;
    }
    const pct = Number(threshold);
    if (usePercentage && (threshold.trim() === '' || Number.isNaN(pct) || pct < 0 || pct > 100)) {
      toast.error('Percentage must be 0–100');
      return;
    }
    if (!usePercentage && items.length === 0) {
      toast.error('Choose a percentage, at least one course or test, or both');
      return;
    }
    const itemInputs: MilestoneItemInput[] = items.map((item) => ({
      item_type: item.item_type,
      item_id: item.item_id,
    }));
    const userIds = users.map((u) => u.id);
    setSubmitting(true);
    try {
      if (milestone) {
        // Every field the form owns is sent, so a cleared one is cleared.
        await trainingProgramService.updateMilestone(programId, milestone.id, {
          name: name.trim(),
          description: blankToNull(description),
          completion_percentage_threshold: usePercentage ? pct : null,
          // null on a clear, so members get the default message again rather
          // than the old custom text an omitted key would keep.
          notification_message: blankToNull(message),
          items: itemInputs,
          item_match_mode: matchMode,
          counts_prior_completions: countsPrior,
          notify_member: notifyMember,
          notify_position_ids: positionIds,
          notify_user_ids: userIds,
          officer_message: hasOfficerRecipients ? blankToNull(officerMessage) : null,
        });
        toast.success('Milestone updated');
      } else {
        await trainingProgramService.createMilestone(programId, {
          program_id: programId,
          phase_id: phaseId || undefined,
          name: name.trim(),
          description: description.trim() || undefined,
          completion_percentage_threshold: usePercentage ? pct : undefined,
          notification_message: message.trim() || undefined,
          items: itemInputs,
          item_match_mode: matchMode,
          counts_prior_completions: countsPrior,
          notify_member: notifyMember,
          notify_position_ids: positionIds,
          notify_user_ids: userIds,
          officer_message: (hasOfficerRecipients && officerMessage.trim()) || undefined,
        });
        toast.success('Milestone added');
      }
      onSaved();
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Failed to save milestone'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <ModalShell
      title={milestone ? 'Edit milestone' : 'Add milestone'}
      onClose={onClose}
      onSubmit={() => void submit()}
      submitting={submitting}
    >
      <div>
        <label className="form-label" htmlFor="ms-name">
          Name
        </label>
        <input id="ms-name" className="form-input" value={name} onChange={(e) => setName(e.target.value)} />
      </div>
      <div>
        <label className="form-label" htmlFor="ms-desc">
          Description
        </label>
        <textarea
          id="ms-desc"
          className="form-input"
          rows={2}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
        />
      </div>
      {!milestone && phases.length > 0 && (
        <div>
          <label className="form-label" htmlFor="ms-phase">
            Phase (optional)
          </label>
          <select id="ms-phase" className="form-input" value={phaseId} onChange={(e) => setPhaseId(e.target.value)}>
            <option value="">Program-level</option>
            {phases.map((p) => (
              <option key={p.id} value={p.id}>
                Phase {p.phase_number}: {p.name}
              </option>
            ))}
          </select>
        </div>
      )}

      {optionsError && (
        <p className="text-sm text-red-700 dark:text-red-400" role="alert">
          {optionsError}
        </p>
      )}

      <fieldset className="space-y-3">
        <legend className="form-label">Reached when</legend>
        <label className="text-theme-text-secondary flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            className="form-checkbox"
            checked={usePercentage}
            onChange={(e) => setUsePercentage(e.target.checked)}
          />
          <span>The member is this far through the program</span>
        </label>
        {usePercentage && (
          <div className="flex items-center gap-2 pl-6">
            <input
              inputMode="decimal"
              id="ms-thresh"
              aria-label="Percentage complete"
              type="number"
              min={0}
              max={100}
              className="form-input w-28"
              value={threshold}
              onChange={(e) => setThreshold(e.target.value)}
            />
            <span className="text-theme-text-secondary text-sm">% complete</span>
          </div>
        )}

        <div className="space-y-2">
          <p className="text-theme-text-secondary text-sm">
            {usePercentage ? 'And the member has completed' : 'The member has completed'}
          </p>
          {items.length > 0 && (
            <ul className="space-y-1" aria-label="Courses and tests">
              {items.map((item) => (
                <li
                  key={itemKey(item)}
                  className="border-theme-surface-border flex items-center justify-between gap-2 rounded-md border px-3 py-2 text-sm"
                >
                  <span className="text-theme-text-primary">
                    <span className="text-theme-text-muted">{MILESTONE_ITEM_LABELS[item.item_type]}: </span>
                    {item.name || item.item_id}
                  </span>
                  <button
                    type="button"
                    className="btn-icon text-theme-text-muted hover:text-theme-text-primary"
                    aria-label={`Remove ${item.name || item.item_id}`}
                    onClick={() => setItems((current) => current.filter((c) => itemKey(c) !== itemKey(item)))}
                  >
                    <X className="h-4 w-4" aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
          )}
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-[10rem_1fr_auto]">
            <select
              aria-label="Kind of item"
              className="form-input"
              value={pickType}
              onChange={(e) => {
                setPickType(e.target.value as MilestoneItemType);
                setPickId('');
              }}
            >
              {(Object.keys(MILESTONE_ITEM_LABELS) as MilestoneItemType[]).map((type) => (
                <option key={type} value={type}>
                  {MILESTONE_ITEM_LABELS[type]}
                </option>
              ))}
            </select>
            <select
              aria-label={`Choose a ${MILESTONE_ITEM_LABELS[pickType].toLowerCase()}`}
              className="form-input"
              value={pickId}
              disabled={!options}
              onChange={(e) => setPickId(e.target.value)}
            >
              <option value="">{options ? 'Choose…' : 'Loading…'}</option>
              {pickable.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.detail ? `${option.name} (${option.detail})` : option.name}
                </option>
              ))}
            </select>
            <button type="button" className="btn-secondary" onClick={addItem} disabled={!pickId}>
              Add
            </button>
          </div>
          {items.length > 1 && (
            <div className="space-y-1">
              <label className="text-theme-text-secondary flex items-center gap-2 text-sm">
                <input
                  type="radio"
                  name="ms-match-mode"
                  checked={matchMode === 'all'}
                  onChange={() => setMatchMode('all')}
                />
                <span>All of these</span>
              </label>
              <label className="text-theme-text-secondary flex items-center gap-2 text-sm">
                <input
                  type="radio"
                  name="ms-match-mode"
                  checked={matchMode === 'any'}
                  onChange={() => setMatchMode('any')}
                />
                <span>Any one of these</span>
              </label>
            </div>
          )}
          {items.length > 0 && (
            <label className="text-theme-text-secondary flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                className="form-checkbox mt-0.5"
                checked={countsPrior}
                onChange={(e) => setCountsPrior(e.target.checked)}
              />
              <span>
                Count courses and tests completed before the member&rsquo;s current enrollment or cycle. Otherwise only
                ones completed since then count.
              </span>
            </label>
          )}
        </div>
      </fieldset>

      <fieldset className="space-y-3">
        <legend className="form-label">Who is told</legend>
        <label className="text-theme-text-secondary flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            className="form-checkbox"
            checked={notifyMember}
            onChange={(e) => setNotifyMember(e.target.checked)}
          />
          <span>The member</span>
        </label>
        {notifyMember && (
          <div className="pl-6">
            <label className="form-label" htmlFor="ms-msg">
              Message to the member
            </label>
            <input
              id="ms-msg"
              className="form-input"
              placeholder="Congratulations! You've reached this milestone."
              value={message}
              onChange={(e) => setMessage(e.target.value)}
            />
          </div>
        )}

        {options && options.positions.length > 0 && (
          <div>
            <p className="text-theme-text-secondary text-sm">Everyone holding these positions</p>
            <div className="border-theme-surface-border mt-1 max-h-40 space-y-1 overflow-y-auto rounded-md border p-2">
              {options.positions.map((position) => (
                <label key={position.id} className="text-theme-text-secondary flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    className="form-checkbox"
                    checked={positionIds.includes(position.id)}
                    onChange={() => togglePosition(position.id)}
                  />
                  <span>{position.name}</span>
                </label>
              ))}
            </div>
          </div>
        )}

        <div className="space-y-2">
          <p className="text-theme-text-secondary text-sm">Specific members</p>
          {users.length > 0 && (
            <ul className="space-y-1" aria-label="Members to notify">
              {users.map((user) => (
                <li
                  key={user.id}
                  className="border-theme-surface-border flex items-center justify-between gap-2 rounded-md border px-3 py-2 text-sm"
                >
                  <span className="text-theme-text-primary">{user.name || 'Former member'}</span>
                  <button
                    type="button"
                    className="btn-icon text-theme-text-muted hover:text-theme-text-primary"
                    aria-label={`Remove ${user.name || 'member'}`}
                    onClick={() => setUsers((current) => current.filter((u) => u.id !== user.id))}
                  >
                    <X className="h-4 w-4" aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
          )}
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_auto]">
            <select
              aria-label="Choose a member to notify"
              className="form-input"
              value={pickUserId}
              disabled={!options}
              onChange={(e) => setPickUserId(e.target.value)}
            >
              <option value="">{options ? 'Choose a member…' : 'Loading…'}</option>
              {pickableMembers.map((member) => (
                <option key={member.id} value={member.id}>
                  {member.detail ? `${member.name} (${member.detail})` : member.name}
                </option>
              ))}
            </select>
            <button type="button" className="btn-secondary" onClick={addUser} disabled={!pickUserId}>
              Add
            </button>
          </div>
        </div>

        {hasOfficerRecipients && (
          <div>
            <label className="form-label" htmlFor="ms-officer-msg">
              Note for the officers (optional)
            </label>
            <textarea
              id="ms-officer-msg"
              className="form-input"
              rows={2}
              placeholder="Uniform issue may be due."
              value={officerMessage}
              onChange={(e) => setOfficerMessage(e.target.value)}
            />
            <p className="text-theme-text-muted mt-1 text-xs">
              They are told &ldquo;[member] has reached [milestone]&rdquo;, followed by this note.
            </p>
          </div>
        )}
      </fieldset>

      {triggersChanged && (
        <div className="flex items-start gap-3 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3" role="status">
          <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-amber-700 dark:text-amber-400" aria-hidden="true" />
          <p className="text-theme-text-secondary text-sm">
            Members who already meet the updated milestone won&rsquo;t be notified. Only members who reach it from now
            on are.
          </p>
        </div>
      )}
    </ModalShell>
  );
};
