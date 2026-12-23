/**
 * Open a juvenile firesetter case, or work an existing one: its details, its
 * sessions, and closing or reopening it.
 *
 * The case is minimal by owner decision (2026-11-29): the child's first name
 * and age, never a surname or birth date. Once its details have been cleared
 * after the retention period it is read-only; it can still be deleted.
 */

import React, { useEffect, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { Trash2 } from 'lucide-react';
import { Modal } from '../../components/Modal';
import { useConfirm } from '../../contexts/ConfirmContext';
import { youthFiresetterService } from '../../services/youthFiresetterServices';
import type { YouthFiresetterCase, YouthFiresetterFormOptions } from '../../types/youthFiresetter';
import { formatCalendarDate } from '../../utils/dateFormatting';
import { getErrorMessage } from '../../utils/errorHandling';
import {
  buildClose,
  buildCreate,
  buildSession,
  buildUpdate,
  caseValues,
  childLabel,
  emptyCase,
  labelOf,
  type CaseFormValues,
} from './caseForm';

interface YouthFiresetterCaseDialogProps {
  isOpen: boolean;
  /** The case being worked; null opens a new one. */
  found: YouthFiresetterCase | null;
  options: YouthFiresetterFormOptions;
  /** Today on the department's calendar, "YYYY-MM-DD". */
  today: string;
  onClose: () => void;
  /** A case was opened or changed: the server's record of it. */
  onSaved: (saved: YouthFiresetterCase) => void;
  onDeleted: (caseId: string) => void;
}

const YouthFiresetterCaseDialog: React.FC<YouthFiresetterCaseDialogProps> = ({
  isOpen,
  found,
  options,
  today,
  onClose,
  onSaved,
  onDeleted,
}) => {
  const { confirm } = useConfirm();
  const [values, setValues] = useState<CaseFormValues>(() => emptyCase(today));
  const [closedOn, setClosedOn] = useState(today);
  const [outcome, setOutcome] = useState('');
  const [session, setSession] = useState({ heldOn: today, minutes: '', deliveredBy: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // A fresh form for each case opened, so one child's details never carry
  // into the next. Not for each answer about the same case: recording a
  // session, closing or reopening saves only itself, and the details typed
  // but not saved yet stay in the form.
  const opened = useRef<string | null>(null);
  useEffect(() => {
    const key = isOpen ? (found?.id ?? 'new') : null;
    if (key === opened.current) return;
    opened.current = key;
    if (key === null) return;
    setValues(found ? caseValues(found) : emptyCase(today));
    setClosedOn(today);
    setOutcome('');
    setSession({ heldOn: today, minutes: '', deliveredBy: '' });
    setError(null);
  }, [isOpen, found, today]);

  const set = <K extends keyof CaseFormValues>(key: K, value: CaseFormValues[K]) =>
    setValues((current) => ({ ...current, [key]: value }));

  const run = async (work: () => Promise<YouthFiresetterCase>, success: string) => {
    setBusy(true);
    setError(null);
    try {
      const saved = await work();
      toast.success(success);
      onSaved(saved);
      return true;
    } catch (err: unknown) {
      setError(getErrorMessage(err, 'The case could not be saved.'));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const save = async () => {
    if (!found) {
      const { payload, error: invalid } = buildCreate(values, today);
      if (!payload) return setError(invalid);
      await run(() => youthFiresetterService.createCase(payload), 'Case opened.');
      return undefined;
    }
    const { payload, error: invalid } = buildUpdate(values, today);
    if (!payload) return setError(invalid);
    await run(() => youthFiresetterService.updateCase(found.id, payload), 'Case saved.');
    return undefined;
  };

  const close = async () => {
    if (!found) return;
    const { payload, error: invalid } = buildClose(closedOn, outcome, found.referred_on, today);
    if (!payload) return setError(invalid);
    await run(() => youthFiresetterService.updateCase(found.id, payload), 'Case closed.');
    return undefined;
  };

  const reopen = async () => {
    if (!found) return;
    await run(() => youthFiresetterService.updateCase(found.id, { status: 'open' }), 'Case reopened.');
  };

  const addSession = async () => {
    if (!found) return;
    const { payload, error: invalid } = buildSession(
      session.heldOn,
      session.minutes,
      session.deliveredBy,
      found.referred_on,
      today
    );
    if (!payload) return setError(invalid);
    const added = await run(() => youthFiresetterService.addSession(found.id, payload), 'Session recorded.');
    if (added) setSession({ heldOn: today, minutes: '', deliveredBy: '' });
    return undefined;
  };

  const removeSession = async (sessionId: string) => {
    if (!found) return;
    const ok = await confirm({
      title: 'Remove this session?',
      message: 'It is removed from the case.',
      confirmLabel: 'Remove',
      cancelLabel: 'Keep it',
    });
    if (ok) await run(() => youthFiresetterService.deleteSession(found.id, sessionId), 'Session removed.');
  };

  const deleteCase = async () => {
    if (!found) return;
    const ok = await confirm({
      title: 'Delete this case?',
      message: 'The case and its sessions are deleted, and leave the counts on Outreach Impact.',
      confirmLabel: 'Delete case',
      cancelLabel: 'Keep it',
    });
    if (!ok) return;
    setBusy(true);
    try {
      await youthFiresetterService.deleteCase(found.id);
      toast.success('Case deleted.');
      onDeleted(found.id);
    } catch (err: unknown) {
      setError(getErrorMessage(err, 'The case could not be deleted.'));
    } finally {
      setBusy(false);
    }
  };

  const readOnly = Boolean(found?.details_cleared);
  const closed = found?.status === 'closed';

  const text = (key: keyof CaseFormValues, label: string, extra: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <div>
      <label htmlFor={`yfs-${key}`} className="form-label">
        {label}
      </label>
      <input
        id={`yfs-${key}`}
        className="form-input"
        value={values[key]}
        disabled={readOnly || busy}
        onChange={(e) => set(key, e.target.value)}
        {...extra}
      />
    </div>
  );

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={found ? `Case: ${childLabel(found)}` : 'Open a case'}
      size="lg"
      footer={
        <div className="flex flex-wrap justify-between gap-2">
          {found ? (
            <button
              type="button"
              className="btn-secondary inline-flex items-center gap-1.5"
              onClick={() => void deleteCase()}
              disabled={busy}
            >
              <Trash2 className="h-4 w-4" aria-hidden="true" />
              Delete case
            </button>
          ) : (
            <span />
          )}
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn-secondary" onClick={onClose} disabled={busy}>
              {readOnly ? 'Close' : 'Cancel'}
            </button>
            {!readOnly && (
              <button type="button" className="btn-primary" onClick={() => void save()} disabled={busy}>
                {found ? 'Save changes' : 'Open case'}
              </button>
            )}
          </div>
        </div>
      }
    >
      <div className="space-y-5">
        {error && (
          <p className="alert-danger text-sm" role="alert">
            {error}
          </p>
        )}
        {readOnly && (
          <p className="alert-info text-sm">
            This case&apos;s details were cleared after the retention period. It can no longer be changed.
          </p>
        )}

        <div className="grid gap-4 sm:grid-cols-2">
          {text('referredOn', 'Referred on', { type: 'date', max: today, required: true })}
          <div>
            <label htmlFor="yfs-referralSource" className="form-label">
              Referred by
            </label>
            <select
              id="yfs-referralSource"
              className="form-input"
              value={values.referralSource}
              disabled={readOnly || busy}
              onChange={(e) => set('referralSource', e.target.value)}
            >
              <option value="">Choose…</option>
              {options.referral_sources.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        {!readOnly && (
          <fieldset>
            <legend className="form-label">The child</legend>
            <p id="yfs-child-hint" className="text-theme-text-muted mb-2 text-xs">
              First name and age only. Details are encrypted, seen only by those who work these cases, and cleared{' '}
              {options.retention_months} months after the case closes.
            </p>
            <div className="grid gap-4 sm:grid-cols-2">
              {text('childFirstName', 'First name', { maxLength: 100, autoComplete: 'off' })}
              {text('childAge', 'Age', { type: 'number', min: 0, max: 17, inputMode: 'numeric' })}
            </div>
          </fieldset>
        )}

        {!readOnly && (
          <fieldset>
            <legend className="form-label">Parent or guardian</legend>
            <div className="grid gap-4 sm:grid-cols-3">
              {text('guardianName', 'Name', { maxLength: 100, autoComplete: 'off' })}
              {text('guardianPhone', 'Phone', { maxLength: 40, autoComplete: 'off', type: 'tel' })}
              {text('guardianEmail', 'Email', { maxLength: 255, autoComplete: 'off', type: 'email' })}
            </div>
          </fieldset>
        )}

        <div>
          <label htmlFor="yfs-referredOnTo" className="form-label">
            Referred on to
          </label>
          <select
            id="yfs-referredOnTo"
            className="form-input"
            value={values.referredOnTo}
            disabled={readOnly || busy}
            onChange={(e) => set('referredOnTo', e.target.value)}
          >
            {options.referred_on_to.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </div>

        {!readOnly && (
          <div>
            <label htmlFor="yfs-notes" className="form-label">
              Notes (optional)
            </label>
            <textarea
              id="yfs-notes"
              className="form-input"
              rows={3}
              maxLength={2000}
              value={values.notes}
              disabled={busy}
              onChange={(e) => set('notes', e.target.value)}
            />
          </div>
        )}

        {found && (
          <section aria-labelledby="yfs-sessions-heading" className="border-theme-surface-border border-t pt-4">
            <h3 id="yfs-sessions-heading" className="text-theme-text-primary font-semibold">
              Sessions
            </h3>
            {found.sessions.length === 0 ? (
              <p className="text-theme-text-muted mt-1 text-sm">No sessions recorded yet.</p>
            ) : (
              <ul className="mt-2 space-y-1">
                {found.sessions.map((s) => (
                  <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                    <span className="text-theme-text-primary">
                      {formatCalendarDate(s.held_on)}
                      {s.minutes !== null ? ` · ${s.minutes} min` : ''}
                      {s.delivered_by_name ? ` · ${s.delivered_by_name}` : ''}
                    </span>
                    {!readOnly && (
                      <button
                        type="button"
                        className="btn-icon"
                        aria-label={`Remove the session on ${formatCalendarDate(s.held_on)}`}
                        disabled={busy}
                        onClick={() => void removeSession(s.id)}
                      >
                        <Trash2 className="h-4 w-4" aria-hidden="true" />
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {!readOnly && (
              <div className="mt-3 flex flex-wrap items-end gap-3">
                <div>
                  <label htmlFor="yfs-session-date" className="form-label">
                    Session date
                  </label>
                  <input
                    id="yfs-session-date"
                    type="date"
                    className="form-input"
                    max={today}
                    value={session.heldOn}
                    disabled={busy}
                    onChange={(e) => setSession((c) => ({ ...c, heldOn: e.target.value }))}
                  />
                </div>
                <div className="w-28">
                  <label htmlFor="yfs-session-minutes" className="form-label">
                    Minutes
                  </label>
                  <input
                    id="yfs-session-minutes"
                    type="number"
                    min={0}
                    max={1440}
                    inputMode="numeric"
                    className="form-input"
                    value={session.minutes}
                    disabled={busy}
                    onChange={(e) => setSession((c) => ({ ...c, minutes: e.target.value }))}
                  />
                </div>
                <div className="min-w-0 flex-1">
                  <label htmlFor="yfs-session-member" className="form-label">
                    Delivered by
                  </label>
                  <select
                    id="yfs-session-member"
                    className="form-input"
                    value={session.deliveredBy}
                    disabled={busy}
                    onChange={(e) => setSession((c) => ({ ...c, deliveredBy: e.target.value }))}
                  >
                    <option value="">Not recorded</option>
                    {options.members.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name}
                      </option>
                    ))}
                  </select>
                </div>
                <button
                  type="button"
                  className="btn-secondary touch:min-h-11"
                  disabled={busy}
                  onClick={() => void addSession()}
                >
                  Record session
                </button>
              </div>
            )}
          </section>
        )}

        {found && !readOnly && (
          <section aria-labelledby="yfs-status-heading" className="border-theme-surface-border border-t pt-4">
            <h3 id="yfs-status-heading" className="text-theme-text-primary font-semibold">
              {closed ? 'Closed' : 'Close the case'}
            </h3>
            {closed ? (
              <div className="mt-1 flex flex-wrap items-center justify-between gap-2 text-sm">
                <span className="text-theme-text-secondary">
                  {formatCalendarDate(found.closed_on)} · {labelOf(options.outcomes, found.outcome)}
                </span>
                <button type="button" className="btn-secondary" disabled={busy} onClick={() => void reopen()}>
                  Reopen
                </button>
              </div>
            ) : (
              <div className="mt-2 flex flex-wrap items-end gap-3">
                <div>
                  <label htmlFor="yfs-closed-on" className="form-label">
                    Closed on
                  </label>
                  <input
                    id="yfs-closed-on"
                    type="date"
                    className="form-input"
                    min={found.referred_on}
                    max={today}
                    value={closedOn}
                    disabled={busy}
                    onChange={(e) => setClosedOn(e.target.value)}
                  />
                </div>
                <div className="min-w-0 flex-1">
                  <label htmlFor="yfs-outcome" className="form-label">
                    Outcome
                  </label>
                  <select
                    id="yfs-outcome"
                    className="form-input"
                    value={outcome}
                    disabled={busy}
                    onChange={(e) => setOutcome(e.target.value)}
                  >
                    <option value="">Choose…</option>
                    {options.outcomes.map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                </div>
                <button type="button" className="btn-secondary" disabled={busy} onClick={() => void close()}>
                  Close case
                </button>
              </div>
            )}
          </section>
        )}
      </div>
    </Modal>
  );
};

export default YouthFiresetterCaseDialog;
