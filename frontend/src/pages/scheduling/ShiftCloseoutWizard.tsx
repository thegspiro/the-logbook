/**
 * Shift Close-Out Wizard
 *
 * Three questions, one per screen, reached from the post-shift validation
 * notification: when everyone was on, how many calls the apparatus ran, then
 * a confirmation that credits both to each member.
 *
 * Each step saves as it advances (`PATCH .../closeout/attendance`, then
 * `.../closeout/calls`), so a phone locking mid-flow resumes where it left
 * off instead of starting over. The server's `closeout_step` decides the entry
 * screen; nothing here is held only in component state.
 *
 * **The call count has exactly one source: the per-type rows.** The total is
 * derived from them and rendered read-only. An earlier design had a total
 * input *and* a breakdown, each claiming to own the number, which needed a
 * reconciliation rule per direction — the downward one was missing, so
 * revising a count down left the total stranded at its old value and that
 * stale figure was what got saved.
 *
 * **A call another unit already logged is ticked, not typed.** The picker on
 * step 2 lists the calls other units recorded while this shift was on; ticking
 * one claims it (`attach_call_ids`) so the department counts the incident once
 * and each unit gets the run. The unit's total is the typed rows plus the
 * ticked calls — the typed rows are only the calls this unit logged itself,
 * because a claimed call keeps the type the other unit gave it.
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, ArrowLeft, Check, CheckCircle2, Loader2 } from 'lucide-react';
import toast from 'react-hot-toast';
import { schedulingService } from '../../modules/scheduling/services/api';
import ShiftPreShiftWorkSection from '../../modules/scheduling/components/ShiftPreShiftWorkSection';
import TraineeReportGate, { type TraineeReportGateState } from '../../modules/scheduling/components/TraineeReportGate';
import type { CloseoutState, CloseoutAttendanceEntry, MemberCallCredit } from '../../modules/scheduling/types';
import { formatCalendarDate, formatForDateTimeInput, localToUTC } from '../../utils/dateFormatting';
import { getErrorMessage } from '../../utils/errorHandling';
import { boundMemberCallCredits } from './closeoutCallCredits';
import {
  MAX_ATTENDANCE_HOURS,
  MIN_ATTENDANCE_HOURS,
  UNCATEGORISED,
  addHoursLocal,
  deriveCallTotal,
  hoursBetween,
  num,
  parseHoursEntry,
} from './closeoutMath';
import { formatHours, roundHoursToQuarter, sumHoursToQuarter } from '../../utils/hoursFormatting';

interface ShiftCloseoutWizardProps {
  shiftId: string;
  unitLabel: string;
  /** IANA timezone the crew works in — every time shown is converted to it. */
  tz: string;
  /** End-of-shift equipment checks still outstanding on this shift. */
  outstandingChecks: number;
  /** Whether those checks block close-out for this department. */
  requireChecks: boolean;
  /**
   * The shift's scheduled start and end (UTC ISO). Typed hours for a member
   * who never checked in are counted from the start, matching what the old
   * checklist's manual-hours field stored; the end backs the one-tap fill.
   */
  shiftStart: string;
  shiftEnd?: string | null | undefined;
  onCancel: () => void;
  onFinalized: () => void;
}

/** Local editable copy of one member's row. Times are datetime-local strings. */
interface MemberDraft {
  userId: string;
  name: string;
  inLocal: string;
  outLocal: string;
  missingCheckout: boolean;
  /** Nothing at all was recorded — assigned, but never checked in. */
  missingCheckIn: boolean;
  /**
   * What the officer is typing in the Hours box, or null when the box shows
   * the hours derived from the two times. Held separately because the
   * derived figure cannot represent a half-typed "11." — re-deriving on each
   * keystroke would eat the decimal point.
   */
  hoursDraft: string | null;
  /**
   * Always a concrete number, seeded from the apparatus count. Held as a
   * string so the field shows exactly what state holds — rendering a
   * fallback the state did not contain meant clearing and retyping appended
   * to the number on screen.
   */
  credit: string;
  /**
   * Whether the officer actually changed this credit.
   *
   * Needed because a seeded credit and a typed one are indistinguishable by
   * value: on a fresh close-out the count is not known yet, so every credit
   * seeds to 0, and treating that as an officer's answer pinned the whole
   * crew at 0 once a real count arrived.
   */
  creditTouched: boolean;
}

const inputClass = 'form-input px-2 py-1 text-sm focus:ring-violet-500';

export const ShiftCloseoutWizard: React.FC<ShiftCloseoutWizardProps> = ({
  shiftId,
  unitLabel,
  tz,
  outstandingChecks,
  requireChecks,
  shiftStart,
  shiftEnd,
  onCancel,
  onFinalized,
}) => {
  const [state, setState] = useState<CloseoutState | null>(null);
  const [step, setStep] = useState(1);
  const [loading, setLoading] = useState(true);
  // A failed load rendered nothing, so the officer's tap on Close out seemed
  // to do nothing at all. It is shown, with a retry and a way back.
  const [loadFailed, setLoadFailed] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [saving, setSaving] = useState(false);
  const [members, setMembers] = useState<MemberDraft[]>([]);
  const [counts, setCounts] = useState<Record<string, string>>({});
  /** Ids of the other units' calls this shift claims — the picker's ticks. */
  const [claimed, setClaimed] = useState<Set<string>>(new Set());
  const [passDownNotes, setPassDownNotes] = useState('');
  const [overrideChecks, setOverrideChecks] = useState(false);
  const [overrideReason, setOverrideReason] = useState('');

  // Enforcement is a hard block server-side. Without the override the shift
  // simply cannot be closed out, so the wizard has to carry it — replacing the
  // old checklist meant replacing everything it could do, not most of it.
  const blocked = requireChecks && outstandingChecks > 0;
  const [reportGate, setReportGate] = useState<TraineeReportGateState>({ blocked: false, override: false, reason: '' });
  const overrideBlocked = (blocked && (!overrideChecks || overrideReason.trim() === '')) || reportGate.blocked;

  /**
   * Seed the local drafts from whatever the server already holds.
   *
   * `adoptServerStep` is set only on first load. Re-hydrating after a save
   * must not move the officer: the save handler advances the step itself, and
   * letting the response drive it too meant two sources for one decision.
   */
  const hydrate = useCallback(
    (next: CloseoutState, adoptServerStep = false) => {
      setState(next);
      const seeded: Record<string, string> = { [UNCATEGORISED]: '' };
      next.call_types.forEach((t) => {
        seeded[t.slug] = '';
      });
      // The server's tally covers every call this shift is on, claimed ones
      // included. Those are shown as ticks, not typed counts, so their types
      // come off the tally first — otherwise a claimed MVA would appear both
      // ticked and typed, and be saved as two calls.
      const attached = next.attachable_calls.filter((c) => c.attached);
      const ownTypes: Record<string, number> = { ...(next.reported_call_types || {}) };
      attached.forEach((c) => {
        const slug = c.call_type;
        if (slug && (ownTypes[slug] ?? 0) > 0) ownTypes[slug] = (ownTypes[slug] ?? 0) - 1;
      });
      let typed = 0;
      Object.entries(ownTypes).forEach(([slug, n]) => {
        if (n <= 0) return;
        // A type retired since this shift was saved has no row to show it, so
        // its count folds into the uncategorised remainder below rather than
        // inflating a total nobody can see or edit.
        if (slug in seeded) {
          seeded[slug] = String(n);
          typed += n;
        }
      });
      // Whatever the shift recorded beyond its typed breakdown was never given
      // a type, so it belongs in the uncategorised row rather than vanishing.
      const remainder = (next.reported_call_count || 0) - attached.length - typed;
      if (remainder > 0) seeded[UNCATEGORISED] = String(remainder);
      // Seed credits here rather than in an effect: an effect runs after the
      // first paint, so the confirm step rendered a frame of empty credit
      // fields before filling them in.
      const seededTotal = (deriveCallTotal(seeded) ?? 0) + attached.length;
      setMembers((prev) => {
        const local = new Map(prev.map((m) => [m.userId, m]));
        return next.members.map((m) => {
          // Per-member credit is only persisted at finalize, so the server
          // reports null for it all the way through the wizard. Re-seeding
          // from that would wipe an adjustment the officer had already made
          // the moment they stepped back and saved again — silently, and only
          // for the member they had singled out.
          const held = local.get(m.user_id);
          const credit =
            held?.creditTouched && held.credit.trim() !== ''
              ? Math.min(num(held.credit), seededTotal)
              : (m.call_count ?? seededTotal);
          return {
            userId: m.user_id,
            name: m.user_name,
            inLocal: formatForDateTimeInput(m.checked_in_at, tz),
            outLocal: formatForDateTimeInput(m.checked_out_at, tz),
            // Kept from the local copy once known: after step 1 saves, the
            // server holds the officer's times and no longer reports the gap,
            // and the row would stop saying why its times were typed by hand.
            missingCheckout: held?.missingCheckout ?? m.missing_checkout,
            missingCheckIn: held?.missingCheckIn ?? !m.checked_in_at,
            hoursDraft: null,
            credit: String(Math.min(credit, seededTotal)),
            creditTouched: held?.creditTouched ?? false,
          };
        });
      });
      setCounts(seeded);
      setClaimed(new Set(attached.map((c) => c.id)));
      // Resume where the officer left off. A finalized shift has no wizard.
      if (adoptServerStep) {
        setStep(next.is_finalized ? 3 : Math.min(next.closeout_step + 1, 3));
        // A reopened shift keeps its pass-down. Later saves leave the box alone:
        // by then it may hold what the officer is typing.
        setPassDownNotes(next.pass_down_notes ?? '');
      }
    },
    [tz]
  );

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      setLoading(true);
      setLoadFailed(false);
      try {
        const next = await schedulingService.getCloseoutState(shiftId);
        if (!cancelled) hydrate(next, true);
      } catch (err: unknown) {
        if (!cancelled) {
          setLoadFailed(true);
          toast.error(getErrorMessage(err, 'Could not load the close-out'));
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [shiftId, hydrate, loadAttempt]);

  const combinedHours = useMemo(
    () => sumHoursToQuarter(members.map((m) => hoursBetween(m.inLocal, m.outLocal, tz))),
    [members, tz]
  );
  const shiftStartLocal = useMemo(() => formatForDateTimeInput(shiftStart, tz), [shiftStart, tz]);
  const shiftEndLocal = useMemo(() => formatForDateTimeInput(shiftEnd, tz), [shiftEnd, tz]);
  const noHoursCount = members.filter((m) => hoursBetween(m.inLocal, m.outLocal, tz) === 0).length;
  // An hours entry that cannot be recorded leaves the times untouched, so
  // letting Next through would save the old times under a box showing the
  // new figure.
  const hasInvalidHours = members.some(
    (m) => m.hoursDraft !== null && m.hoursDraft.trim() !== '' && parseHoursEntry(m.hoursDraft) === null
  );
  // Typed rows plus ticked calls. Still null while neither has been touched:
  // null is "not answered", 0 is a quiet tour, and they are stored differently.
  const callTotal = useMemo(() => {
    const typed = deriveCallTotal(counts);
    if (typed === null && claimed.size === 0) return null;
    return (typed ?? 0) + claimed.size;
  }, [counts, claimed]);
  const totalOrZero = callTotal ?? 0;

  /** Credit defaults to the apparatus count and can never exceed it. */
  const creditOf = useCallback(
    (m: MemberDraft): number => (m.credit.trim() === '' ? totalOrZero : Math.min(num(m.credit), totalOrZero)),
    [totalOrZero]
  );
  const highestCredit = useMemo(() => members.reduce((hi, m) => Math.max(hi, creditOf(m)), 0), [members, creditOf]);
  const anyoneShort = totalOrZero > 0 && members.some((m) => creditOf(m) < totalOrZero);

  /**
   * Give the whole crew the apparatus count in one tap.
   *
   * A reopened shift seeds each member from the credit saved when it was
   * last closed out, deliberately — an officer's earlier reduction for a
   * member who left mid-shift must survive a reopen. So a total revised
   * upward leaves everyone at the old figure, and without this the officer
   * retypes every row. Marked as touched so stepping back and saving again
   * keeps it, the same as a typed credit.
   */
  const creditEveryoneFully = () => {
    setMembers((prev) => prev.map((m) => ({ ...m, credit: String(totalOrZero), creditTouched: true })));
  };

  const setMemberField = (userId: string, field: 'inLocal' | 'outLocal' | 'credit', value: string) => {
    setMembers((prev) =>
      prev.map((m) =>
        m.userId === userId
          ? {
              ...m,
              [field]: value,
              creditTouched: m.creditTouched || field === 'credit',
              // A time edit supersedes a typed figure; the box re-derives.
              hoursDraft: field === 'credit' ? m.hoursDraft : null,
            }
          : m
      )
    );
  };

  /**
   * Record hours for a member rather than times.
   *
   * The span is stored as times either way — the server derives duration
   * from them — so typed hours become an end time: counted from the member's
   * check-in, or from the shift's start when they never checked in.
   */
  const setMemberHours = (userId: string, value: string) => {
    setMembers((prev) =>
      prev.map((m) => {
        if (m.userId !== userId) return m;
        const hours = parseHoursEntry(value);
        const start = m.inLocal || shiftStartLocal;
        if (hours === null || !start) return { ...m, hoursDraft: value };
        return { ...m, hoursDraft: value, inLocal: start, outLocal: addHoursLocal(start, hours, tz) };
      })
    );
  };

  /** One tap for the commonest case: on until the shift ended. */
  const fillToShiftEnd = (userId: string) => {
    setMembers((prev) =>
      prev.map((m) =>
        m.userId === userId
          ? { ...m, inLocal: m.inLocal || shiftStartLocal, outLocal: shiftEndLocal, hoursDraft: null }
          : m
      )
    );
  };

  const derivedHoursText = (m: MemberDraft): string =>
    m.inLocal && m.outLocal ? String(roundHoursToQuarter(hoursBetween(m.inLocal, m.outLocal, tz))) : '';

  const saveAttendance = async () => {
    setSaving(true);
    try {
      const entries: CloseoutAttendanceEntry[] = members.map((m) => ({
        user_id: m.userId,
        // localToUTC returns '' for a blank field; send null so the server
        // records "no time" rather than rejecting an empty string.
        checked_in_at: localToUTC(m.inLocal, tz) || null,
        checked_out_at: localToUTC(m.outLocal, tz) || null,
      }));
      hydrate(await schedulingService.saveCloseoutAttendance(shiftId, entries));
      setStep(2);
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Could not save the times'));
    } finally {
      setSaving(false);
    }
  };

  const saveCalls = async () => {
    setSaving(true);
    try {
      const known = new Set(state?.call_types.map((t) => t.slug) ?? []);
      const types: Record<string, number> = {};
      Object.entries(counts).forEach(([slug, v]) => {
        if (slug !== UNCATEGORISED && known.has(slug) && num(v) > 0) types[slug] = num(v);
      });
      // Sent as a change against what the server already holds, so a call
      // another officer detached meanwhile is not silently re-claimed.
      const wasAttached = new Set((state?.attachable_calls ?? []).filter((c) => c.attached).map((c) => c.id));
      const attach = [...claimed].filter((id) => !wasAttached.has(id));
      const detach = [...wasAttached].filter((id) => !claimed.has(id));
      hydrate(
        await schedulingService.saveCloseoutCalls(shiftId, {
          reported_call_count: callTotal,
          reported_call_types: Object.keys(types).length ? types : undefined,
          attach_call_ids: attach.length ? attach : undefined,
          detach_call_ids: detach.length ? detach : undefined,
        })
      );
      setStep(3);
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Could not save the call count'));
    } finally {
      setSaving(false);
    }
  };

  const finalize = async () => {
    setSaving(true);
    try {
      const bounded = boundMemberCallCredits(
        members.map((m) => ({ user_id: m.userId, call_count: creditOf(m) })),
        totalOrZero
      );
      if (bounded.error) {
        toast.error(bounded.error);
        return;
      }
      const credits: MemberCallCredit[] = bounded.credits;
      const opts: {
        member_call_counts: MemberCallCredit[];
        pass_down_notes?: string;
        override_incomplete_checks?: boolean;
        override_reason?: string;
        override_missing_reports?: boolean;
        report_override_reason?: string;
      } = { member_call_counts: credits };
      // Notes saved before a reopening are cleared by sending the blank.
      if (passDownNotes.trim() || state?.pass_down_notes) opts.pass_down_notes = passDownNotes.trim();
      if (blocked && overrideChecks) {
        opts.override_incomplete_checks = true;
        if (overrideReason.trim()) opts.override_reason = overrideReason.trim();
      }
      if (reportGate.override) {
        opts.override_missing_reports = true;
        opts.report_override_reason = reportGate.reason;
      }
      await schedulingService.finalizeShift(shiftId, undefined, opts);
      toast.success('Shift closed out');
      onFinalized();
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Could not close out the shift'));
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="text-theme-text-muted flex items-center justify-center gap-2 p-8 text-sm">
        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
        Loading close-out…
      </div>
    );
  }
  if (loadFailed || !state) {
    return (
      <div className="alert-danger flex flex-wrap items-center justify-between gap-3" role="alert">
        <p>The close-out could not be loaded.</p>
        <div className="flex gap-2">
          <button type="button" className="btn-secondary btn-sm" onClick={onCancel}>
            Cancel
          </button>
          <button type="button" className="btn-secondary btn-sm" onClick={() => setLoadAttempt((n) => n + 1)}>
            Try again
          </button>
        </div>
      </div>
    );
  }

  // Only the department's current types are offered. A count left behind
  // against a type an admin has since removed would be invisible, counted in
  // the total, and rejected by the server as an unknown slug with no field to
  // clear it — so the row list is the authority and stale keys are dropped.
  const rows = state.call_types.map((t) => ({ slug: t.slug, label: t.label }));
  rows.push({ slug: UNCATEGORISED, label: 'Not categorised' });
  const typeLabel = (slug?: string | null): string =>
    slug ? (state.call_types.find((t) => t.slug === slug)?.label ?? 'Retired type') : 'Not categorised';
  const toggleClaim = (callId: string, on: boolean) =>
    setClaimed((prev) => {
      const next = new Set(prev);
      if (on) next.add(callId);
      else next.delete(callId);
      return next;
    });

  return (
    <div className="border-theme-surface-border bg-theme-surface space-y-3 rounded-lg border p-4">
      {/* Progress */}
      <nav aria-label="Close-out progress" className="flex items-center">
        {[1, 2, 3].map((n, i) => (
          <React.Fragment key={n}>
            <span
              aria-current={n === step ? 'step' : undefined}
              aria-label={`Step ${n} of 3`}
              className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold ${
                n < step
                  ? 'bg-green-700 text-white'
                  : n === step
                    ? 'bg-red-800 text-white'
                    : 'border-theme-surface-border text-theme-text-muted border'
              }`}
            >
              {n < step ? <Check className="h-3 w-3" aria-hidden="true" /> : n}
            </span>
            {i < 2 && <span className={`mx-2 h-0.5 flex-1 ${n < step ? 'bg-green-600' : 'bg-theme-surface-border'}`} />}
          </React.Fragment>
        ))}
      </nav>

      {/* ---------------- Step 1 — attendance ---------------- */}
      {step === 1 && (
        <div className="space-y-3">
          <h4 className="text-theme-text-primary text-sm font-semibold">When was everyone on?</h4>
          <p className="text-theme-text-muted text-xs">
            Taken from check-in. Change anyone whose times were off, or type their hours if they forgot to check in or
            out.
          </p>
          <div className="divide-theme-surface-border divide-y">
            {members.map((m) => {
              const unresolved = !m.inLocal || !m.outLocal;
              const flag = m.missingCheckIn
                ? 'no check-in recorded'
                : m.missingCheckout
                  ? 'no check-out recorded'
                  : null;
              const hoursInvalid =
                m.hoursDraft !== null && m.hoursDraft.trim() !== '' && parseHoursEntry(m.hoursDraft) === null;
              // Only offered while it would produce a real span: a member who
              // checked in after the scheduled end has nothing to fill to.
              // The officer's own row, when they run the shift without
              // scheduling.manage: the server refuses a change to it (ADV2-8),
              // so it is shown, sent back as it is, and not editable here.
              const ownLocked = state?.own_hours_locked_user_id === m.userId;
              const canFillToEnd =
                !ownLocked && flag !== null && shiftEndLocal !== '' && (m.inLocal || shiftStartLocal) < shiftEndLocal;
              const fillLabel = m.inLocal ? 'Until shift end' : 'Full shift';
              return (
                <div key={m.userId} className="space-y-2 py-3">
                  <div className="flex flex-wrap items-baseline justify-between gap-x-2">
                    <p className="text-theme-text-primary min-w-0 truncate text-sm font-medium">{m.name}</p>
                    {flag && (
                      <p className="text-xs">
                        <span className={unresolved ? 'text-amber-700 dark:text-amber-400' : 'text-theme-text-muted'}>
                          {flag}
                        </span>
                        {!unresolved && <span className="text-theme-text-muted"> · entered at close-out</span>}
                      </p>
                    )}
                  </div>
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_6rem]">
                    <label className="block min-w-0">
                      <span className="text-theme-text-muted mb-0.5 block text-xs">Start</span>
                      <input
                        type="datetime-local"
                        className={`${inputClass} w-full`}
                        value={m.inLocal}
                        disabled={ownLocked}
                        aria-label={`Start time for ${m.name}`}
                        onChange={(e) => setMemberField(m.userId, 'inLocal', e.target.value)}
                      />
                    </label>
                    <label className="block min-w-0">
                      <span className="text-theme-text-muted mb-0.5 block text-xs">End</span>
                      <input
                        type="datetime-local"
                        className={`${inputClass} w-full`}
                        value={m.outLocal}
                        disabled={ownLocked}
                        aria-label={`End time for ${m.name}`}
                        onChange={(e) => setMemberField(m.userId, 'outLocal', e.target.value)}
                      />
                    </label>
                    <label className="col-span-2 block sm:col-span-1">
                      <span className="text-theme-text-muted mb-0.5 block text-xs">Hours</span>
                      <input
                        type="number"
                        min={MIN_ATTENDANCE_HOURS}
                        max={MAX_ATTENDANCE_HOURS}
                        step={MIN_ATTENDANCE_HOURS}
                        inputMode="decimal"
                        placeholder="—"
                        className={`${inputClass} w-full text-right tabular-nums`}
                        value={m.hoursDraft ?? derivedHoursText(m)}
                        disabled={ownLocked}
                        aria-label={`Hours for ${m.name}`}
                        aria-invalid={hoursInvalid || undefined}
                        onChange={(e) => setMemberHours(m.userId, e.target.value)}
                        // A valid entry snaps to what the times now say; an
                        // invalid one stays put so its message stays with it.
                        onBlur={() => {
                          if (!hoursInvalid) {
                            setMembers((prev) =>
                              prev.map((x) => (x.userId === m.userId ? { ...x, hoursDraft: null } : x))
                            );
                          }
                        }}
                      />
                    </label>
                  </div>
                  {ownLocked && (
                    <p className="text-theme-text-secondary text-xs">
                      Your own times come from your check-in and check-out. A scheduling admin can correct them.
                    </p>
                  )}
                  {hoursInvalid && (
                    <p className="text-xs text-red-700 dark:text-red-300" role="alert">
                      Enter between {MIN_ATTENDANCE_HOURS} and {MAX_ATTENDANCE_HOURS} hours.
                    </p>
                  )}
                  {canFillToEnd && (
                    <button
                      type="button"
                      onClick={() => fillToShiftEnd(m.userId)}
                      className="text-xs font-medium text-violet-700 hover:underline dark:text-violet-300"
                      aria-label={`${fillLabel} for ${m.name}`}
                    >
                      {fillLabel}
                    </button>
                  )}
                </div>
              );
            })}
          </div>
          <div className="border-theme-surface-border text-theme-text-secondary flex flex-wrap justify-between gap-x-2 border-t pt-2 text-xs">
            <span>
              {members.length} member{members.length === 1 ? '' : 's'}
              {noHoursCount > 0 && (
                <span className="text-amber-700 dark:text-amber-400"> · {noHoursCount} with no hours</span>
              )}
            </span>
            {/* "Combined", not "total": summed across the crew it is several
                times the length of the shift and reads as an error without it. */}
            <strong className="text-theme-text-primary tabular-nums">
              {formatHours(combinedHours)} combined hours
            </strong>
          </div>
          {/* Reviewed here because this is where the officer is already
              settling everyone's hours. Approval is saved on its own and is not
              part of the attendance save, so it can also wait until after
              finalizing. */}
          <ShiftPreShiftWorkSection shiftId={shiftId} className="border-theme-surface-border border-t pt-3" />
        </div>
      )}

      {/* ---------------- Step 2 — calls ---------------- */}
      {step === 2 && (
        <div className="space-y-3">
          <h4 className="text-theme-text-primary text-sm font-semibold">How many calls did {unitLabel} run?</h4>
          <div
            className="border-theme-surface-border bg-theme-surface-secondary flex flex-col items-center rounded-lg border p-3"
            aria-live="polite"
          >
            <span
              className={`text-3xl font-semibold tabular-nums ${
                callTotal === null ? 'text-theme-text-muted' : 'text-theme-text-primary'
              }`}
              data-testid="call-total"
            >
              {callTotal === null ? '—' : callTotal}
            </span>
            <span className="text-theme-text-muted text-[10px] tracking-wider uppercase">Total calls</span>
          </div>
          {state.attachable_calls.length > 0 && (
            <fieldset className="space-y-1">
              <legend className="text-theme-text-secondary text-xs font-medium">Already logged by another unit</legend>
              <p className="text-theme-text-muted text-xs">
                Tick any of these {unitLabel} was also on. The department counts each one once, and {unitLabel} gets the
                run — don’t enter it again below.
              </p>
              <div className="divide-theme-surface-border divide-y">
                {state.attachable_calls.map((c) => {
                  const units = c.unit_labels.length ? c.unit_labels.join(', ') : 'Another unit';
                  const label = `${units} · ${typeLabel(c.call_type)} · ${formatCalendarDate(c.call_date, {
                    month: 'short',
                    day: 'numeric',
                  })}`;
                  return (
                    <label key={c.id} className="touch:min-h-11 touch:py-3 flex cursor-pointer items-start gap-2 py-2">
                      <input
                        type="checkbox"
                        className="form-checkbox mt-0.5"
                        checked={claimed.has(c.id)}
                        onChange={(e) => toggleClaim(c.id, e.target.checked)}
                      />
                      <span className="text-theme-text-secondary min-w-0 flex-1 text-sm">{label}</span>
                    </label>
                  );
                })}
              </div>
            </fieldset>
          )}
          <p className="text-theme-text-muted text-xs">
            {state.attachable_calls.length > 0
              ? `Enter the calls only ${unitLabel} logged by type below.`
              : 'Enter them by type below.'}{' '}
            If you don’t break them down, enter them all under “Not categorised”.
          </p>
          <div className="divide-theme-surface-border divide-y">
            {rows.map((r) => (
              <div key={r.slug} className="flex items-center gap-2 py-2">
                <span className="text-theme-text-secondary min-w-0 flex-1 text-sm">{r.label}</span>
                <input
                  type="number"
                  min={0}
                  inputMode="numeric"
                  placeholder="0"
                  className={`${inputClass} w-16 text-right tabular-nums`}
                  value={counts[r.slug] ?? ''}
                  aria-label={`${r.label} calls`}
                  onChange={(e) => setCounts((prev) => ({ ...prev, [r.slug]: e.target.value }))}
                />
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ---------------- Step 3 — confirm ---------------- */}
      {step === 3 && (
        <div className="space-y-3">
          <h4 className="text-theme-text-primary text-sm font-semibold">Does this look right?</h4>
          <div className="grid grid-cols-2 gap-2">
            <div className="border-theme-surface-border bg-theme-surface-secondary rounded-lg border p-2">
              <p className="text-theme-text-primary text-xl font-semibold tabular-nums">{formatHours(combinedHours)}</p>
              <p className="text-theme-text-muted text-[10px] tracking-wider uppercase">Combined hours</p>
            </div>
            <div className="border-theme-surface-border bg-theme-surface-secondary rounded-lg border p-2">
              <p className="text-theme-text-primary text-xl font-semibold tabular-nums">{totalOrZero}</p>
              <p className="text-theme-text-muted text-[10px] tracking-wider uppercase">Calls</p>
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-theme-text-muted min-w-0 flex-1 text-xs">
              {/* A member's call_count is only stored at finalize, so a non-null
                  one means this is a reopened shift showing its saved credit. */}
              {state.members.some((m) => m.call_count != null)
                ? 'Each member keeps the calls credited when this shift was last closed out. Change anyone whose number is wrong.'
                : 'Everyone starts with the apparatus’s call count. Lower it for anyone who wasn’t on every call.'}
            </p>
            {anyoneShort && (
              <button
                type="button"
                onClick={creditEveryoneFully}
                className="touch:min-h-11 text-xs font-medium text-violet-700 hover:underline dark:text-violet-300"
              >
                Give everyone all {totalOrZero} call{totalOrZero === 1 ? '' : 's'}
              </button>
            )}
          </div>
          <div className="divide-theme-surface-border divide-y">
            {members.map((m) => (
              <div key={m.userId} className="flex items-center gap-2 py-2">
                <div className="min-w-0 flex-1">
                  <p className="text-theme-text-primary truncate text-sm">{m.name}</p>
                  {hoursBetween(m.inLocal, m.outLocal, tz) > 0 ? (
                    <p className="text-theme-text-muted text-xs tabular-nums">
                      {formatHours(hoursBetween(m.inLocal, m.outLocal, tz))}h
                    </p>
                  ) : (
                    // Finalizing credits nothing for this member; say so here,
                    // where it can still be fixed by stepping back.
                    <p className="text-xs text-amber-700 dark:text-amber-400">no hours recorded</p>
                  )}
                </div>
                <input
                  type="number"
                  min={0}
                  max={totalOrZero}
                  inputMode="numeric"
                  className={`${inputClass} w-16 text-right tabular-nums`}
                  value={m.credit}
                  aria-label={`Calls credited to ${m.name}`}
                  onChange={(e) => setMemberField(m.userId, 'credit', e.target.value)}
                  // Snap the display into range only on blur. Clamping per
                  // keystroke rewrites "1" before the "2" of "12" arrives.
                  onBlur={() => setMemberField(m.userId, 'credit', String(creditOf(m)))}
                />
              </div>
            ))}
          </div>
          {totalOrZero > 0 && highestCredit < totalOrZero && (
            <div className="flex items-start gap-2 rounded-md border border-amber-500/20 bg-amber-500/10 p-2">
              <AlertTriangle
                className="mt-0.5 h-4 w-4 shrink-0 text-amber-700 dark:text-amber-600"
                aria-hidden="true"
              />
              <p className="text-xs text-amber-700 dark:text-amber-400">
                Nobody is credited with all {totalOrZero} calls — the highest is {highestCredit}. That is right if the
                crew turned over mid-shift; otherwise a member is credited too low, or the total is too high.
              </p>
            </div>
          )}
          <p className="text-theme-text-muted text-xs">
            The department records {totalOrZero} call{totalOrZero === 1 ? '' : 's'} — per-member credit is never added
            into the department’s total.
          </p>

          <div>
            <label htmlFor="closeout-pass-down" className="text-theme-text-secondary mb-1 block text-xs font-medium">
              Pass-down to next crew (optional)
            </label>
            <textarea
              id="closeout-pass-down"
              rows={2}
              className={`${inputClass} w-full`}
              placeholder="Apparatus issues, ongoing incidents, staffing notes…"
              value={passDownNotes}
              onChange={(e) => setPassDownNotes(e.target.value)}
            />
          </div>

          <TraineeReportGate shiftId={shiftId} onChange={setReportGate} />

          {blocked && (
            <div className="space-y-2 rounded-md border border-red-500/20 bg-red-500/5 p-2">
              <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-red-700 dark:text-red-300">
                <input
                  type="checkbox"
                  checked={overrideChecks}
                  onChange={(e) => setOverrideChecks(e.target.checked)}
                  className="border-theme-surface-border rounded"
                />
                Close out anyway, with {outstandingChecks} equipment check
                {outstandingChecks === 1 ? '' : 's'} outstanding
              </label>
              {overrideChecks && (
                <input
                  type="text"
                  className={`${inputClass} w-full`}
                  placeholder="Why are the checks outstanding?"
                  aria-label="Reason for closing out with checks outstanding"
                  value={overrideReason}
                  onChange={(e) => setOverrideReason(e.target.value)}
                />
              )}
              <p className="text-xs text-red-600 dark:text-red-300">
                {overrideChecks
                  ? 'A reason is required — it goes on the shift’s record.'
                  : 'Complete the outstanding checks, or check the box to override.'}
              </p>
            </div>
          )}
        </div>
      )}

      {/* ---------------- Nav ---------------- */}
      <div className="flex items-center justify-between gap-2 pt-1">
        <button
          type="button"
          onClick={() => (step > 1 ? setStep(step - 1) : onCancel())}
          className="text-theme-text-secondary hover:text-theme-text-primary inline-flex items-center gap-1 px-2 py-1.5 text-sm"
        >
          {step > 1 && <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />}
          {step > 1 ? 'Back' : 'Cancel'}
        </button>
        <button
          type="button"
          disabled={saving || (step === 1 && hasInvalidHours) || (step === 3 && overrideBlocked)}
          onClick={() => {
            if (step === 1) void saveAttendance();
            else if (step === 2) void saveCalls();
            else void finalize();
          }}
          className={`inline-flex items-center gap-1.5 rounded-lg px-4 py-1.5 text-sm font-medium text-white transition-colors disabled:opacity-50 ${
            step === 3 ? 'bg-green-700 hover:bg-green-800' : 'bg-violet-700 hover:bg-violet-800'
          }`}
        >
          {saving ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
          ) : step === 3 ? (
            <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
          ) : null}
          {step === 3 ? 'Close out shift' : 'Next'}
        </button>
      </div>
    </div>
  );
};

export default ShiftCloseoutWizard;
