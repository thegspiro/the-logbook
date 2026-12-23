/**
 * Shift Calls Section
 *
 * Lets shift officers log, review, edit, and remove the calls/incidents a crew
 * responded to during a shift. Surfaces the backend shift-call endpoints
 * (create/list/update/delete) that feed each shift's call count.
 *
 * **Logging is gated on the department's call-tracking mode** (`canLog`), which
 * mirrors the backend: `create_shift_call` and `update_shift_call` refuse
 * unless the mode is `detailed`. Without the gate this rendered its full form
 * to a count-only department, whose officers got "Detailed call records are
 * disabled for this organization" as a red toast on save — an affordance that
 * could only ever fail.
 *
 * Reading is *not* gated, and deleting stays available to anyone who could
 * manage the shift (behind a confirmation, until the shift is finalized —
 * `delete_shift_call` refuses after that), both deliberately and both matching
 * the backend: rows written before a mode switch are still the department's
 * history, so they stay visible, and they must stay clearable — removing one
 * cannot manufacture incident detail the department has opted out of.
 */

import React, { useState, useEffect, useCallback } from 'react';
import { Flame, Plus, Trash2, Pencil, Loader2, X, Check } from 'lucide-react';
import toast from 'react-hot-toast';
import { schedulingService } from '../../modules/scheduling/services/api';
import type { ShiftCallRecord } from '../../modules/scheduling/types';
import { formatDateTime, localToUTC } from '../../utils/dateFormatting';
import { getErrorMessage, toAppError } from '../../utils/errorHandling';
import { useConfirm } from '../../contexts/ConfirmContext';
import { labelCallTypeChoices } from '../../modules/scheduling/components/callTypeChoices';
import { useOrgCallTypes } from '../../modules/scheduling/hooks/useCallTypeLabels';
import { shiftLoadToastId } from './shiftLoadToast';

interface ShiftCallsSectionProps {
  shiftId: string;
  canManage: boolean;
  /**
   * Whether the department logs individual calls at all — i.e. its
   * `call_tracking.mode` is `detailed`. False hides every write affordance
   * except delete, and hides the section outright when nothing is on record.
   */
  canLog: boolean;
  tz: string;
  /** Called after a call is added/edited/removed so the parent can refresh counts. */
  onChange?: () => void;
}

interface CallForm {
  incident_type: string;
  incident_number: string;
  dispatched_at: string;
  cleared_at: string;
  cancelled_en_route: boolean;
  medical_refusal: boolean;
  notes: string;
}

const emptyForm: CallForm = {
  incident_type: '',
  incident_number: '',
  dispatched_at: '',
  cleared_at: '',
  cancelled_en_route: false,
  medical_refusal: false,
  notes: '',
};

const inputCls = 'form-input px-3 text-sm focus:ring-violet-500';

/** Convert a `datetime-local` value to a UTC ISO string in the org timezone. */
const toUtcIso = (localValue: string, timezone: string): string | undefined =>
  localValue ? localToUTC(localValue, timezone) || undefined : undefined;

/** Convert a stored UTC ISO string to a `datetime-local` value in the org timezone. */
const toLocalInput = (iso: string | null | undefined, timezone: string): string => {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(d);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}T${get('hour')}:${get('minute')}`;
};

const callToForm = (call: ShiftCallRecord, timezone: string): CallForm => ({
  incident_type: call.incident_type,
  incident_number: call.incident_number ?? '',
  dispatched_at: toLocalInput(call.dispatched_at, timezone),
  cleared_at: toLocalInput(call.cleared_at, timezone),
  cancelled_en_route: call.cancelled_en_route,
  medical_refusal: call.medical_refusal,
  notes: call.notes ?? '',
});

export const ShiftCallsSection: React.FC<ShiftCallsSectionProps> = ({ shiftId, canManage, canLog, tz, onChange }) => {
  const [calls, setCalls] = useState<ShiftCallRecord[]>([]);
  const [loading, setLoading] = useState(true);
  // A failed load is not an empty list: "No calls logged" claimed something
  // about a shift whose calls never arrived.
  const [loadFailed, setLoadFailed] = useState(false);
  // Calls are shown to the shift's crew, its officer and scheduling
  // administrators; for anyone else the section is left out.
  const [refused, setRefused] = useState(false);
  // null = form hidden, 'new' = adding, otherwise the id of the call being edited
  const [formMode, setFormMode] = useState<string | null>(null);
  const [form, setForm] = useState<CallForm>(emptyForm);
  const orgCallTypes = useOrgCallTypes();
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const { confirm } = useConfirm();

  const loadCalls = useCallback(async () => {
    setLoading(true);
    try {
      const data = await schedulingService.getShiftCalls(shiftId);
      setCalls(data);
      setLoadFailed(false);
      setRefused(false);
    } catch (err) {
      setCalls([]);
      // The shift's officer may log a call without the grant that lists them,
      // so for them a refused list is said rather than hiding the section.
      if (!canManage && toAppError(err).status === 403) {
        setRefused(true);
        return;
      }
      setLoadFailed(true);
      toast.error(getErrorMessage(err, 'Failed to load calls'), { id: shiftLoadToastId(shiftId) });
    } finally {
      setLoading(false);
    }
  }, [shiftId, canManage]);

  useEffect(() => {
    void loadCalls();
  }, [loadCalls]);

  const openAdd = () => {
    setForm(emptyForm);
    setFormMode('new');
  };

  const openEdit = (call: ShiftCallRecord) => {
    setForm(callToForm(call, tz));
    setFormMode(call.id);
  };

  const closeForm = () => {
    setFormMode(null);
    setForm(emptyForm);
  };

  const handleSave = async () => {
    if (!form.incident_type.trim()) {
      toast.error('Incident type is required');
      return;
    }
    const payload = {
      incident_type: form.incident_type.trim(),
      incident_number: form.incident_number.trim() || undefined,
      dispatched_at: toUtcIso(form.dispatched_at, tz),
      cleared_at: toUtcIso(form.cleared_at, tz),
      cancelled_en_route: form.cancelled_en_route,
      medical_refusal: form.medical_refusal,
      notes: form.notes.trim() || undefined,
    };
    setSaving(true);
    try {
      if (formMode === 'new') {
        await schedulingService.createCall(shiftId, payload);
        toast.success('Call logged');
      } else if (formMode) {
        // The update endpoint reads exclude_unset, so a blank field must go as
        // null — omitted, an emptied incident number, note or time would keep
        // its stored value behind the success toast (CLAUDE.md pitfall #1).
        await schedulingService.updateCall(formMode, {
          ...payload,
          incident_number: payload.incident_number ?? null,
          dispatched_at: payload.dispatched_at ?? null,
          cleared_at: payload.cleared_at ?? null,
          notes: payload.notes ?? null,
        });
        toast.success('Call updated');
      }
      closeForm();
      await loadCalls();
      onChange?.();
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to save call'));
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (call: ShiftCallRecord) => {
    const callId = call.id;
    // Named as the row names it, so the dialog says which of several calls goes.
    const label = call.incident_number ? `${call.incident_type} #${call.incident_number}` : call.incident_type;
    if (
      !(await confirm({
        title: 'Remove call',
        message: `Remove the ${label} call from this shift? It comes off the shift's call count and cannot be restored.`,
        confirmLabel: 'Remove',
        cancelLabel: 'Keep it',
      }))
    )
      return;
    setDeletingId(callId);
    try {
      await schedulingService.deleteCall(callId);
      toast.success('Call removed');
      if (formMode === callId) closeForm();
      await loadCalls();
      onChange?.();
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to remove call'));
    } finally {
      setDeletingId(null);
    }
  };

  const renderForm = () => (
    <div className="space-y-3 rounded-lg border border-violet-500/20 bg-violet-500/5 p-3">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div>
          <label htmlFor="call-type" className="text-theme-text-secondary mb-1 block text-xs font-medium">
            Incident Type *
          </label>
          {/* The department's call-type list, by label. incident_type stays
              text because the NFIRS/NEMSIS exports and the ePCR import read
              and write it as text; a call logged before this picker keeps its
              own wording as an option so editing it does not change it. */}
          <select
            id="call-type"
            value={form.incident_type}
            onChange={(e) => setForm((p) => ({ ...p, incident_type: e.target.value }))}
            className={inputCls}
          >
            <option value="">Select a call type…</option>
            {labelCallTypeChoices(orgCallTypes, form.incident_type ? [form.incident_type] : []).map((c) => (
              <option key={c.value} value={c.value}>
                {c.label}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="call-number" className="text-theme-text-secondary mb-1 block text-xs font-medium">
            Incident #
          </label>
          <input
            id="call-number"
            type="text"
            value={form.incident_number}
            onChange={(e) => setForm((p) => ({ ...p, incident_number: e.target.value }))}
            placeholder="Optional"
            className={inputCls}
          />
        </div>
        <div>
          <label htmlFor="call-dispatched" className="text-theme-text-secondary mb-1 block text-xs font-medium">
            Dispatched
          </label>
          <input
            id="call-dispatched"
            type="datetime-local"
            value={form.dispatched_at}
            onChange={(e) => setForm((p) => ({ ...p, dispatched_at: e.target.value }))}
            className={inputCls}
          />
        </div>
        <div>
          <label htmlFor="call-cleared" className="text-theme-text-secondary mb-1 block text-xs font-medium">
            Cleared
          </label>
          <input
            id="call-cleared"
            type="datetime-local"
            value={form.cleared_at}
            onChange={(e) => setForm((p) => ({ ...p, cleared_at: e.target.value }))}
            className={inputCls}
          />
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-4">
        <label className="text-theme-text-secondary flex cursor-pointer items-center gap-2 text-xs select-none">
          <input
            type="checkbox"
            checked={form.cancelled_en_route}
            onChange={(e) => setForm((p) => ({ ...p, cancelled_en_route: e.target.checked }))}
            className="border-theme-input-border h-4 w-4 rounded text-violet-600 focus:ring-violet-500"
          />
          Cancelled en route
        </label>
        <label className="text-theme-text-secondary flex cursor-pointer items-center gap-2 text-xs select-none">
          <input
            type="checkbox"
            checked={form.medical_refusal}
            onChange={(e) => setForm((p) => ({ ...p, medical_refusal: e.target.checked }))}
            className="border-theme-input-border h-4 w-4 rounded text-violet-600 focus:ring-violet-500"
          />
          Medical refusal
        </label>
      </div>
      <div>
        <label htmlFor="call-notes" className="text-theme-text-secondary mb-1 block text-xs font-medium">
          Notes
        </label>
        <textarea
          id="call-notes"
          value={form.notes}
          onChange={(e) => setForm((p) => ({ ...p, notes: e.target.value }))}
          rows={2}
          placeholder="Optional details"
          className={inputCls + ' resize-none'}
        />
      </div>
      <div className="flex items-center justify-end gap-2">
        <button
          onClick={closeForm}
          className="text-theme-text-secondary hover:text-theme-text-primary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs"
        >
          <X className="h-3.5 w-3.5" /> Cancel
        </button>
        <button
          onClick={() => {
            void handleSave();
          }}
          disabled={saving}
          className="inline-flex items-center gap-1.5 rounded-lg bg-violet-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-violet-800 disabled:opacity-50"
        >
          {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
          {formMode === 'new' ? 'Save Call' : 'Update Call'}
        </button>
      </div>
    </div>
  );

  // Adding and editing need both the permission and the department's mode;
  // deleting needs only the permission (see the docblock).
  // Not gated on the load: listing calls needs a scheduling grant, but the
  // shift's named officer may log one without it, so a refused list must not
  // take away a write the server allows.
  const canWrite = canManage && canLog;

  // Nothing to show and nothing that could be added: a count-only department
  // should not carry an empty "Calls" heading on every shift panel it opens.
  if (!canLog && !loading && !loadFailed && calls.length === 0) return null;
  if (refused) return null;

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <h3 className="text-theme-text-primary flex items-center gap-2 text-sm font-semibold">
          <Flame className="h-4 w-4 text-orange-500" aria-hidden="true" />
          {/* "Calls / Runs" offered two words for one thing. Calls, which is
              what the count, the log button and the close-out row already say. */}
          Calls
          {!loading && calls.length > 0 && (
            <span className="text-theme-text-muted text-xs font-normal">({calls.length})</span>
          )}
        </h3>
        {canWrite && formMode === null && (
          <button
            onClick={openAdd}
            className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium text-violet-600 transition-colors hover:bg-violet-500/10 dark:text-violet-400"
          >
            <Plus className="h-3.5 w-3.5" /> Log Call
          </button>
        )}
      </div>

      {canWrite && formMode === 'new' && renderForm()}

      {/* Says why the Log Call button is gone rather than leaving an officer
          to conclude the screen is broken. Only shown when there is something
          on record — with nothing to explain, the section does not render. */}
      {canManage && !canLog && !loading && calls.length > 0 && (
        <p className="text-theme-text-muted text-xs">
          Your department no longer logs individual calls. These are earlier records &mdash; they can be removed, but
          not added to or edited.
        </p>
      )}

      {loading ? (
        <div className="flex items-center justify-center py-4" role="status" aria-live="polite">
          <Loader2 className="text-theme-text-muted h-5 w-5 animate-spin" aria-hidden="true" />
          <span className="sr-only">Loading calls…</span>
        </div>
      ) : loadFailed ? (
        <p className="text-theme-text-muted text-xs">
          The calls could not be loaded, so the calls logged on this shift are not shown.
        </p>
      ) : calls.length === 0 ? (
        <p className="text-theme-text-muted text-xs">No calls logged for this shift.</p>
      ) : (
        <div className="space-y-2">
          {calls.map((call) =>
            formMode === call.id ? (
              <div key={call.id}>{renderForm()}</div>
            ) : (
              <div key={call.id} className="card flex items-start justify-between gap-3 p-2.5">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-theme-text-primary text-sm font-medium capitalize">{call.incident_type}</span>
                    {call.incident_number && (
                      <span className="text-theme-text-muted text-xs">#{call.incident_number}</span>
                    )}
                    {call.cancelled_en_route && (
                      <span className="rounded-full bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-medium text-amber-800 dark:text-amber-400">
                        Cancelled en route
                      </span>
                    )}
                    {call.medical_refusal && (
                      <span className="rounded-full bg-blue-500/10 px-1.5 py-0.5 text-[10px] font-medium text-blue-700 dark:text-blue-400">
                        Refusal
                      </span>
                    )}
                  </div>
                  {call.dispatched_at && (
                    <p className="text-theme-text-muted mt-0.5 text-xs">
                      Dispatched {formatDateTime(call.dispatched_at, tz)}
                      {call.cleared_at ? ` — cleared ${formatDateTime(call.cleared_at, tz)}` : ''}
                    </p>
                  )}
                  {call.notes && <p className="text-theme-text-secondary mt-0.5 text-xs">{call.notes}</p>}
                </div>
                {canManage && (
                  <div className="flex shrink-0 items-center gap-1">
                    {canLog && (
                      <button
                        onClick={() => openEdit(call)}
                        className="text-theme-text-muted rounded-lg p-1.5 transition-colors hover:bg-violet-500/10 hover:text-violet-500"
                        title="Edit call"
                        aria-label="Edit call"
                      >
                        <Pencil className="h-4 w-4" />
                      </button>
                    )}
                    <button
                      onClick={() => {
                        void handleDelete(call);
                      }}
                      disabled={deletingId === call.id}
                      className="rounded-lg p-1.5 text-red-500 transition-colors hover:bg-red-500/10 disabled:opacity-50 dark:text-red-400"
                      title="Remove call"
                      aria-label="Remove call"
                    >
                      {deletingId === call.id ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Trash2 className="h-4 w-4" />
                      )}
                    </button>
                  </div>
                )}
              </div>
            )
          )}
        </div>
      )}
    </div>
  );
};

export default ShiftCallsSection;
