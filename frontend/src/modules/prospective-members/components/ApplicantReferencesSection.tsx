/**
 * The references checked for an applicant: who, when contacted, and what they
 * said.
 *
 * Shown on a Reference Check stage, and afterwards while any are on file. How
 * many the stage still needs is the server's count, the one it refuses to
 * advance on. Someone who could not be reached is listed but not counted.
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import toast from 'react-hot-toast';
import { applicantService } from '../services/api';
import { useProspectiveMembersStore } from '../store/prospectiveMembersStore';
import { REFERENCE_OUTCOME_LABELS, ReferenceOutcome } from '../types';
import type { Applicant, ApplicantReference, ApplicantReferences, ReferenceInput } from '../types';
import { useApplicantAccess } from './ApplicantAccessContext';
import FormField from '../../../components/ux/FormField';
import { ApplicantStatus, StageType } from '../../../constants/enums';
import { useConfirm } from '../../../contexts/ConfirmContext';
import { formatDate, getTodayLocalDate } from '../../../utils/dateFormatting';
import { getErrorMessage } from '../../../utils/errorHandling';
import { blankToNull } from '../../../utils/formValues';

interface ApplicantReferencesSectionProps {
  applicant: Applicant;
  tz: string;
}

interface Draft {
  name: string;
  reference_type: string;
  contact_info: string;
  contacted_on: string;
  outcome: ReferenceOutcome | '';
  notes: string;
}

const EMPTY_DRAFT: Draft = {
  name: '',
  reference_type: '',
  contact_info: '',
  contacted_on: '',
  outcome: '',
  notes: '',
};

const OUTCOME_CLASSES: Record<ReferenceOutcome, string> = {
  [ReferenceOutcome.FAVORABLE]: 'text-emerald-800 dark:text-emerald-300',
  [ReferenceOutcome.RESERVATIONS]: 'text-amber-800 dark:text-amber-300',
  [ReferenceOutcome.UNFAVORABLE]: 'text-red-800 dark:text-red-300',
  [ReferenceOutcome.NOT_REACHED]: 'text-theme-text-muted',
};

const ApplicantReferencesSection: React.FC<ApplicantReferencesSectionProps> = ({ applicant, tz }) => {
  const access = useApplicantAccess();
  const { confirm } = useConfirm();
  const onStage = applicant.current_stage_type === StageType.REFERENCE_CHECK;
  const canEdit = applicant.status === ApplicantStatus.ACTIVE && access.can_work;
  const canSee = access.can_see_full;

  const [data, setData] = useState<ApplicantReferences | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  // The reference being edited, 'new' for one being added, null for neither.
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft>(EMPTY_DRAFT);
  const [errors, setErrors] = useState<Partial<Record<keyof Draft, string>>>({});
  const [isSaving, setIsSaving] = useState(false);
  // The dialog reuses this section for the next applicant opened; an answer
  // that arrives late for the previous one must not replace theirs.
  const showing = useRef(applicant.id);

  const load = useCallback(async (applicantId: string) => {
    try {
      const result = await applicantService.getReferences(applicantId);
      if (showing.current !== applicantId) return;
      setData(result);
      setLoadError(null);
    } catch (err: unknown) {
      if (showing.current === applicantId) setLoadError(getErrorMessage(err, 'References could not be loaded.'));
    }
  }, []);

  useEffect(() => {
    showing.current = applicant.id;
    setData(null);
    setLoadError(null);
    setEditing(null);
    if (applicant.id && canSee) void load(applicant.id);
    // The stage's progress is part of the answer, so a move reads it again.
  }, [applicant.id, applicant.current_stage_id, canSee, load]);

  if (!canSee || (!onStage && !loadError && !data?.references.length)) return null;

  const config = applicant.current_stage_config;
  const configuredTypes =
    onStage && config && 'reference_types' in config ? config.reference_types.map((t) => t.trim()).filter(Boolean) : [];
  // A type kept from before the stage's list changed stays selectable.
  const types =
    draft.reference_type && !configuredTypes.includes(draft.reference_type)
      ? [...configuredTypes, draft.reference_type]
      : configuredTypes;

  const startAdding = () => {
    setDraft(EMPTY_DRAFT);
    setErrors({});
    setEditing('new');
  };

  const startEditing = (reference: ApplicantReference) => {
    setDraft({
      name: reference.name,
      reference_type: reference.reference_type ?? '',
      contact_info: reference.contact_info ?? '',
      contacted_on: reference.contacted_on ?? '',
      outcome: reference.outcome ?? '',
      notes: reference.notes ?? '',
    });
    setErrors({});
    setEditing(reference.id);
  };

  const afterChange = async () => {
    await load(applicant.id);
    // Recording the last one needed can advance the applicant.
    void useProspectiveMembersStore.getState().refreshApplicant(applicant.id);
  };

  const save = async () => {
    const found: Partial<Record<keyof Draft, string>> = {};
    if (!draft.name.trim()) found.name = "Enter the reference's name";
    if (draft.outcome && !draft.contacted_on) found.contacted_on = 'Enter the date they were contacted';
    setErrors(found);
    if (Object.keys(found).length > 0) return;

    const payload: ReferenceInput = {
      name: draft.name.trim(),
      reference_type: blankToNull(draft.reference_type),
      contact_info: blankToNull(draft.contact_info),
      contacted_on: blankToNull(draft.contacted_on),
      outcome: draft.outcome || null,
      notes: blankToNull(draft.notes),
    };
    setIsSaving(true);
    try {
      if (editing === 'new') await applicantService.addReference(applicant.id, payload);
      else if (editing) await applicantService.updateReference(applicant.id, editing, payload);
      setEditing(null);
      toast.success('Reference saved');
      await afterChange();
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'The reference could not be saved.'));
    } finally {
      setIsSaving(false);
    }
  };

  const remove = async (reference: ApplicantReference) => {
    const confirmed = await confirm({
      title: 'Delete this reference?',
      message: `What ${reference.name} said, and how to contact them, will be removed from this applicant's record. This cannot be undone.`,
      confirmLabel: 'Delete reference',
      cancelLabel: 'Keep it',
    });
    if (!confirmed) return;
    try {
      await applicantService.deleteReference(applicant.id, reference.id);
      toast.success('Reference deleted');
      await afterChange();
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'The reference could not be deleted.'));
    }
  };

  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => setDraft((prev) => ({ ...prev, [key]: value }));

  const form = (
    <form
      className="card space-y-3 p-3"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <FormField label="Name" required error={errors.name} maxLength={200} count={draft.name.length}>
        {(field) => (
          <input {...field} className="form-input" value={draft.name} onChange={(e) => set('name', e.target.value)} />
        )}
      </FormField>
      <FormField label="Type">
        {(field) =>
          configuredTypes.length > 0 ? (
            <select
              {...field}
              className="form-input"
              value={draft.reference_type}
              onChange={(e) => set('reference_type', e.target.value)}
            >
              <option value="">Not specified</option>
              {types.map((type) => (
                <option key={type} value={type}>
                  {type}
                </option>
              ))}
            </select>
          ) : (
            <input
              {...field}
              className="form-input"
              maxLength={100}
              value={draft.reference_type}
              onChange={(e) => set('reference_type', e.target.value)}
            />
          )
        }
      </FormField>
      <FormField label="Phone or email" maxLength={500} count={draft.contact_info.length}>
        {(field) => (
          <input
            {...field}
            className="form-input"
            value={draft.contact_info}
            onChange={(e) => set('contact_info', e.target.value)}
          />
        )}
      </FormField>
      <FormField label="Contacted on" error={errors.contacted_on}>
        {(field) => (
          <input
            {...field}
            type="date"
            className="form-input"
            max={getTodayLocalDate(tz)}
            value={draft.contacted_on}
            onChange={(e) => set('contacted_on', e.target.value)}
          />
        )}
      </FormField>
      <FormField label="Outcome" hint="A reference counts once they have answered.">
        {(field) => (
          <select
            {...field}
            className="form-input"
            value={draft.outcome}
            onChange={(e) => set('outcome', e.target.value as ReferenceOutcome | '')}
          >
            <option value="">Not contacted yet</option>
            {Object.values(ReferenceOutcome).map((outcome) => (
              <option key={outcome} value={outcome}>
                {REFERENCE_OUTCOME_LABELS[outcome]}
              </option>
            ))}
          </select>
        )}
      </FormField>
      <FormField label="Notes" maxLength={5000} count={draft.notes.length}>
        {(field) => (
          <textarea
            {...field}
            rows={3}
            className="form-input"
            value={draft.notes}
            onChange={(e) => set('notes', e.target.value)}
          />
        )}
      </FormField>
      <div className="flex flex-wrap justify-end gap-2">
        <button type="button" className="btn-secondary" disabled={isSaving} onClick={() => setEditing(null)}>
          Cancel
        </button>
        <button type="submit" className="btn-primary" disabled={isSaving}>
          {isSaving ? 'Saving...' : 'Save reference'}
        </button>
      </div>
    </form>
  );

  const stage = data?.stage;

  return (
    <section className="border-theme-surface-border border-b p-4" aria-label="Reference checks">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h3 className="text-theme-text-muted text-xs font-medium tracking-wider uppercase">Reference Checks</h3>
        {onStage && canEdit && editing === null && (
          <button
            type="button"
            onClick={startAdding}
            className="text-theme-text-primary touch-target-phone flex items-center gap-1 text-xs font-medium"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            Add reference
          </button>
        )}
      </div>

      {loadError && (
        <p role="alert" className="text-xs text-red-800 dark:text-red-300">
          {loadError}
        </p>
      )}
      {stage && (
        <p className="text-theme-text-secondary mb-2 text-xs" role="status">
          {stage.answered_count} of {stage.required_count} reference{stage.required_count === 1 ? '' : 's'} answered
          {stage.unfavorable_count > 0 && '. One or more were unfavorable, so this stage waits for you to advance it'}
        </p>
      )}

      <div className="space-y-2">
        {data?.references.map((reference) =>
          editing === reference.id ? (
            <React.Fragment key={reference.id}>{form}</React.Fragment>
          ) : (
            <div key={reference.id} className="card p-3 text-xs">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-theme-text-primary text-sm font-medium wrap-break-word">{reference.name}</p>
                  {(reference.reference_type || reference.contact_info) && (
                    <p className="text-theme-text-muted wrap-break-word">
                      {[reference.reference_type, reference.contact_info].filter(Boolean).join(' · ')}
                    </p>
                  )}
                </div>
                {canEdit && editing === null && (
                  <div className="flex shrink-0">
                    <button
                      type="button"
                      className="btn-icon"
                      aria-label={`Edit reference from ${reference.name}`}
                      onClick={() => startEditing(reference)}
                    >
                      <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      className="btn-icon"
                      aria-label={`Delete reference from ${reference.name}`}
                      onClick={() => void remove(reference)}
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>
                )}
              </div>
              <p className="mt-1">
                {reference.outcome ? (
                  <span className={`font-medium ${OUTCOME_CLASSES[reference.outcome]}`}>
                    {REFERENCE_OUTCOME_LABELS[reference.outcome]}
                  </span>
                ) : (
                  <span className="text-theme-text-muted">Not contacted yet</span>
                )}
                {reference.contacted_on && (
                  <span className="text-theme-text-muted"> · Contacted {formatDate(reference.contacted_on, tz)}</span>
                )}
                {reference.recorded_by_name && (
                  <span className="text-theme-text-muted"> · Recorded by {reference.recorded_by_name}</span>
                )}
              </p>
              {reference.notes && (
                <p className="text-theme-text-secondary mt-1 wrap-break-word whitespace-pre-wrap">{reference.notes}</p>
              )}
            </div>
          )
        )}
        {editing === 'new' && form}
        {data && data.references.length === 0 && editing === null && (
          <p className="text-theme-text-muted text-xs">No references recorded yet.</p>
        )}
      </div>
    </section>
  );
};

export default ApplicantReferencesSection;
