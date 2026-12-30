/**
 * Manual Shift Report Page
 *
 * Standalone page for departments that don't use the scheduling module.
 * Officers select an apparatus, enter start/end datetimes, and the page
 * auto-calculates shift hours (including shifts that span midnight).
 *
 * Only accessible when the scheduling module is disabled.
 */

import React, { useCallback, useState, useEffect, useMemo, useRef } from 'react';
import { useNavigate } from 'react-router';
import {
  FileText,
  Loader2,
  Search,
  User as UserIcon,
  X,
  Save,
  ChevronDown,
  ChevronUp,
  AlertCircle,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { shiftCompletionService, trainingModuleConfigService } from '../../services/api';
import { userService } from '../../services/api';
import { schedulingService } from '../../modules/scheduling/services/api';
import type { ApparatusOption } from '../../modules/scheduling/services/api';
import { useAuthStore } from '../../stores/authStore';
import { useTimezone } from '../../hooks/useTimezone';
import { addCalendarDays, getTodayLocalDate } from '../../utils/dateFormatting';
import { enumLabel } from '../../utils/displayValue';
import { getErrorMessage } from '../../utils/errorHandling';
import { displayNameOf, memberNumberTag } from '../../utils/memberName';
import { labelCallTypeChoices } from '../../modules/scheduling/components/callTypeChoices';
import { useOrgCallTypes } from '../../modules/scheduling/hooks/useCallTypeLabels';
import { StarRating } from '../../modules/scheduling/components/StarRating';
import { LoadFailedNotice } from '../../components/training/LoadFailedNotice';
import { TrainingPageHeader } from '../../components/training/TrainingPageHeader';
import { DraftRestoredNotice } from '../../components/ux/DraftRestoredNotice';
import { useSessionDraft } from '../../hooks/useSessionDraft';
import type { BatchShiftReportCreate, CrewMemberEvaluation, TrainingModuleConfig } from '../../types/training';
import type { User } from '../../types/user';
import { isActiveAccount } from '../../constants/enums';

/**
 * The department's default start and end time for a fresh report, and how many
 * calendar days past the shift date the end falls (a 24h default starting at
 * 07:00 ends the next day). Count the days off the shift date, not off the
 * clock, or an officer filing in the evening west of UTC gets an end date two
 * days out and a 36-hour shift.
 */
function defaultShiftTimes(cfg: TrainingModuleConfig | null): {
  startTime: string;
  endTime: string;
  daysOver: number;
} {
  const startTime = cfg?.manual_entry_default_start_time ?? '';
  if (!startTime || !cfg?.manual_entry_default_duration_hours) {
    return { startTime, endTime: '', daysOver: 0 };
  }
  const [h, m] = startTime.split(':').map(Number);
  const startMinutes = (h ?? 0) * 60 + (m ?? 0);
  const endMinutes = startMinutes + Math.round(cfg.manual_entry_default_duration_hours * 60);
  const endH = Math.floor(endMinutes / 60) % 24;
  const endM = endMinutes % 60;
  return {
    startTime,
    endTime: `${String(endH).padStart(2, '0')}:${String(endM).padStart(2, '0')}`,
    daysOver: Math.floor(endMinutes / (24 * 60)),
  };
}

/** Hours between two local date and time pairs, across midnight; 0 when the end is not after the start. */
function calculateHours(startDate: string, startTime: string, endDate: string, endTime: string): number {
  if (!startDate || !startTime || !endDate || !endTime) return 0;
  const start = new Date(`${startDate}T${startTime}`);
  const end = new Date(`${endDate}T${endTime}`);
  const diffMs = end.getTime() - start.getTime();
  if (diffMs <= 0) return 0;
  return Math.round((diffMs / 3_600_000) * 100) / 100;
}

const toggleCallType = (setter: React.Dispatch<React.SetStateAction<string[]>>, type: string) => {
  setter((prev) => (prev.includes(type) ? prev.filter((t) => t !== type) : [...prev, type]));
};

interface CrewEntry {
  user_id: string;
  user_name: string;
}

/**
 * What the report keeps in its local draft (useSessionDraft): the shift, its
 * calls and narrative, the crew and their evaluations. None of it is PHI —
 * this form asks for no medical or emergency-contact details.
 */
interface ShiftReportDraft {
  apparatusId: string;
  shiftDate: string;
  startTime: string;
  endDate: string;
  endTime: string;
  callsResponded: number;
  callTypes: string[];
  narrative: string;
  crew: CrewEntry[];
  selectedIds: string[];
  traineeEvals: Record<string, CrewMemberEvaluation>;
}

export const ManualShiftReportPage: React.FC = () => {
  const { user } = useAuthStore();
  const navigate = useNavigate();
  const tz = useTimezone();

  // Form state
  const [apparatusId, setApparatusId] = useState('');
  const [shiftDate, setShiftDate] = useState(getTodayLocalDate(tz));
  const [startTime, setStartTime] = useState('');
  const [endDate, setEndDate] = useState(getTodayLocalDate(tz));
  const [endTime, setEndTime] = useState('');
  const [callsResponded, setCallsResponded] = useState(0);
  const [callTypes, setCallTypes] = useState<string[]>([]);
  const orgCallTypes = useOrgCallTypes();
  const [narrative, setNarrative] = useState('');

  // Crew
  const [members, setMembers] = useState<User[]>([]);
  const [crew, setCrew] = useState<CrewEntry[]>([]);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [memberSearch, setMemberSearch] = useState('');

  // Config & apparatus
  const [config, setConfig] = useState<TrainingModuleConfig | null>(null);
  const [apparatusOptions, setApparatusOptions] = useState<ApparatusOption[]>([]);
  const [loadingApparatus, setLoadingApparatus] = useState(true);

  // Evaluations
  const [traineeEvals, setTraineeEvals] = useState<Record<string, CrewMemberEvaluation>>({});
  const [expandedMemberId, setExpandedMemberId] = useState<string | null>(null);

  // Submission
  const [submitting, setSubmitting] = useState(false);
  const [savingDraft, setSavingDraft] = useState(false);

  // The department's default times arrive with the config; a draft is
  // restored only after that, so the defaults do not land on top of it.
  const [defaultsSettled, setDefaultsSettled] = useState(false);
  const draft = useSessionDraft<ShiftReportDraft>({
    form: 'manual-shift-report',
    ready: defaultsSettled,
    value: {
      apparatusId,
      shiftDate,
      startTime,
      endDate,
      endTime,
      callsResponded,
      callTypes,
      narrative,
      crew,
      selectedIds: Array.from(selectedIds),
      traineeEvals,
    },
    // The dates and times start filled in, so only what the officer adds counts.
    isEmpty: (v) =>
      !v.apparatusId && !v.narrative.trim() && v.crew.length === 0 && v.callTypes.length === 0 && !v.callsResponded,
    onRestore: (saved) => {
      setApparatusId(saved.apparatusId);
      setShiftDate(saved.shiftDate);
      setStartTime(saved.startTime);
      setEndDate(saved.endDate);
      setEndTime(saved.endTime);
      setCallsResponded(saved.callsResponded);
      setCallTypes(saved.callTypes);
      setNarrative(saved.narrative);
      setCrew(saved.crew);
      setSelectedIds(new Set(saved.selectedIds));
      setTraineeEvals(saved.traineeEvals);
    },
  });

  // Auto-calculated hours
  const calculatedHours = useMemo(
    () => calculateHours(shiftDate, startTime, endDate, endTime),
    [shiftDate, startTime, endDate, endTime]
  );

  const [membersFailed, setMembersFailed] = useState(false);
  const [configFailed, setConfigFailed] = useState(false);
  const [apparatusFailed, setApparatusFailed] = useState(false);

  const loadMembers = useCallback(() => {
    setMembersFailed(false);
    userService
      .getUsers()
      // Only current members can be added to a shift crew.
      .then((users) => setMembers(users.filter((u) => isActiveAccount(u.status))))
      .catch(() => setMembersFailed(true));
  }, []);

  // The defaults fill in blank times only: the settings can arrive after the
  // officer has typed theirs, on a slow load or a retry.
  const typedTimes = useRef({ startTime, endTime });
  typedTimes.current = { startTime, endTime };

  const loadConfig = useCallback(() => {
    setConfigFailed(false);
    trainingModuleConfigService
      .getConfig()
      .then((cfg) => {
        setConfig(cfg);
        const typed = typedTimes.current;
        if (typed.startTime || typed.endTime) return;
        const defaults = defaultShiftTimes(cfg);
        if (defaults.startTime) setStartTime(defaults.startTime);
        if (defaults.endTime) setEndTime(defaults.endTime);
        if (defaults.daysOver > 0) {
          setEndDate((prev) => addCalendarDays(prev, defaults.daysOver));
        }
      })
      .catch(() => setConfigFailed(true))
      .finally(() => setDefaultsSettled(true));
  }, []);

  const loadApparatus = useCallback(() => {
    setApparatusFailed(false);
    setLoadingApparatus(true);
    schedulingService
      .getApparatusOptions()
      .then((res) => setApparatusOptions(res.options.filter((o) => o.source !== 'default')))
      .catch(() => setApparatusFailed(true))
      .finally(() => setLoadingApparatus(false));
  }, []);

  // Fetched on mount, and again only when a failed one is retried.
  useEffect(() => {
    loadMembers();
    loadConfig();
    loadApparatus();
  }, [loadMembers, loadConfig, loadApparatus]);

  // Filter apparatus by config's allowed IDs
  const availableApparatus = useMemo(() => {
    const allowedIds = config?.manual_entry_apparatus_ids;
    if (!allowedIds || allowedIds.length === 0) return apparatusOptions;
    return apparatusOptions.filter((a) => a.id && allowedIds.includes(a.id));
  }, [apparatusOptions, config?.manual_entry_apparatus_ids]);

  const filteredMembers = useMemo(() => {
    if (memberSearch.trim().length < 2) return [];
    const q = memberSearch.toLowerCase();
    return members
      .filter((m) => {
        const name = displayNameOf(m).toLowerCase();
        const legalName = `${m.first_name || ''} ${m.last_name || ''}`.toLowerCase();
        return (
          (name.includes(q) ||
            legalName.includes(q) ||
            (m.username || '').toLowerCase().includes(q) ||
            memberNumberTag(m).toLowerCase().includes(q)) &&
          !crew.some((c) => c.user_id === m.id) &&
          m.id !== user?.id
        );
      })
      .slice(0, 10);
  }, [memberSearch, members, crew, user?.id]);

  const addMember = (m: User) => {
    // The crew list is the training record of who rode, so it carries the
    // legal name even though the picker that chose the member shows theirs.
    const name = `${m.first_name || ''} ${m.last_name || ''}`.trim() || m.username;
    setCrew((prev) => [...prev, { user_id: m.id, user_name: name }]);
    setSelectedIds((prev) => new Set([...prev, m.id]));
    setMemberSearch('');
  };

  const removeMember = (userId: string) => {
    setCrew((prev) => prev.filter((c) => c.user_id !== userId));
    setSelectedIds((prev) => {
      const n = new Set(prev);
      n.delete(userId);
      return n;
    });
  };

  const toggleMember = (userId: string) => {
    setSelectedIds((prev) => {
      const n = new Set(prev);
      if (n.has(userId)) n.delete(userId);
      else n.add(userId);
      return n;
    });
  };

  const updateEval = (userId: string, field: keyof CrewMemberEvaluation, value: unknown) => {
    setTraineeEvals((prev) => ({
      ...prev,
      [userId]: { ...prev[userId], user_id: userId, [field]: value },
    }));
  };

  const handleSubmit = async (asDraft: boolean) => {
    if (config?.manual_entry_require_apparatus && !apparatusId) {
      toast.error('Select an apparatus');
      return;
    }
    if (!shiftDate) {
      toast.error('Enter a shift date');
      return;
    }
    if (!startTime || !endTime) {
      toast.error('Enter start and end times');
      return;
    }
    if (calculatedHours <= 0) {
      toast.error('End time must be after start time');
      return;
    }
    if (selectedIds.size === 0) {
      toast.error('Select at least one crew member');
      return;
    }

    const evaluations: CrewMemberEvaluation[] = Array.from(selectedIds)
      .map((id) => traineeEvals[id])
      .filter(
        (ev): ev is CrewMemberEvaluation =>
          !!ev && !!(ev.performance_rating || ev.areas_of_strength || ev.areas_for_improvement || ev.remarks)
      );

    const selectedApparatus = availableApparatus.find((a) => a.id === apparatusId);
    const apparatusLabel = selectedApparatus
      ? `${selectedApparatus.name}${selectedApparatus.unit_number ? ` (${selectedApparatus.unit_number})` : ''}`
      : '';

    const fullNarrative = [
      apparatusLabel ? `Apparatus: ${apparatusLabel}` : '',
      `Shift: ${shiftDate} ${startTime} — ${endDate} ${endTime}`,
      narrative,
    ]
      .filter(Boolean)
      .join('\n');

    const payload: BatchShiftReportCreate = {
      shift_date: shiftDate,
      hours_on_shift: calculatedHours,
      calls_responded: callsResponded || 0,
      ...(callTypes.length ? { call_types: callTypes } : {}),
      ...(fullNarrative.trim() ? { officer_narrative: fullNarrative.trim() } : {}),
      crew_member_ids: Array.from(selectedIds),
      ...(evaluations.length > 0 ? { trainee_evaluations: evaluations } : {}),
      save_as_draft: asDraft,
    };

    if (asDraft) setSavingDraft(true);
    else setSubmitting(true);

    try {
      const result = await shiftCompletionService.batchCreateReports(payload);
      const msg = asDraft
        ? `Saved ${result.created} draft${result.created !== 1 ? 's' : ''}`
        : `Submitted ${result.created} report${result.created !== 1 ? 's' : ''}`;
      draft.clear();
      toast.success(msg);
      void navigate('/training/admin?page=records&tab=shift-reports');
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Failed to submit reports'));
    } finally {
      setSubmitting(false);
      setSavingDraft(false);
    }
  };

  // The department's one call-type list, by label: a report not linked to a
  // shift stores its call types as text.
  const callTypeOptions = labelCallTypeChoices(orgCallTypes, callTypes).map((c) => c.value);
  const includeTraining = config?.shift_reports_include_training ?? true;

  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
      {/* Opened from the hub's Shift Reports tab, which the trail leads back to. */}
      <TrainingPageHeader
        adminHeader
        icon={FileText}
        title="Log Shift Report"
        subtitle="Manually log hours, calls, and evaluations for your crew."
        underHub="/training/admin"
        parentCrumbs={[{ label: 'Shift Reports', path: '/training/admin?page=records&tab=shift-reports' }]}
        actions={
          <button onClick={() => void navigate(-1)} className="btn-secondary text-sm">
            Cancel
          </button>
        }
      />
      {/* The form keeps its reading width under the full-width strip. */}
      <div className="mx-auto max-w-3xl space-y-6">
        {draft.restored && (
          <DraftRestoredNotice
            onDiscard={() => {
              draft.discard();
              // Back to a fresh report's dates and times, or the discarded
              // report's shift would be filed under the new one.
              const today = getTodayLocalDate(tz);
              const defaults = defaultShiftTimes(config);
              setShiftDate(today);
              setStartTime(defaults.startTime);
              setEndDate(defaults.daysOver > 0 ? addCalendarDays(today, defaults.daysOver) : today);
              setEndTime(defaults.endTime);
              setApparatusId('');
              setCallsResponded(0);
              setCallTypes([]);
              setNarrative('');
              setCrew([]);
              setSelectedIds(new Set());
              setTraineeEvals({});
            }}
          />
        )}
        {configFailed && (
          <LoadFailedNotice
            message="The department's shift report settings could not be loaded."
            onRetry={loadConfig}
          />
        )}
        <div className="card space-y-5 p-5">
          {/* Apparatus Selection */}
          <div>
            <label htmlFor="shift-apparatus" className="text-theme-text-secondary mb-1 block text-sm font-medium">
              Apparatus{config?.manual_entry_require_apparatus ? ' *' : ''}
            </label>
            {loadingApparatus ? (
              <div className="text-theme-text-muted flex items-center gap-2 py-2 text-sm">
                <Loader2 className="h-4 w-4 animate-spin" /> Loading apparatus...
              </div>
            ) : apparatusFailed ? (
              <LoadFailedNotice message="The apparatus list could not be loaded." onRetry={loadApparatus} />
            ) : availableApparatus.length === 0 ? (
              <div className="text-theme-text-muted flex items-center gap-2 py-2 text-sm">
                <AlertCircle className="h-4 w-4" />
                No apparatus configured. Contact an administrator.
              </div>
            ) : (
              <select
                id="shift-apparatus"
                value={apparatusId}
                onChange={(e) => setApparatusId(e.target.value)}
                className="form-input text-sm focus:ring-violet-500"
              >
                <option value="">Select apparatus...</option>
                {availableApparatus.map((a) => (
                  <option key={a.id || a.name} value={a.id || a.name}>
                    {a.name}
                    {a.unit_number ? ` (${a.unit_number})` : ''} — {enumLabel(a.apparatus_type)}
                  </option>
                ))}
              </select>
            )}
          </div>

          {/* Date & Time */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div>
              <label htmlFor="shift-start-date" className="text-theme-text-secondary mb-1 block text-sm font-medium">
                Start Date *
              </label>
              <input
                id="shift-start-date"
                type="date"
                value={shiftDate}
                onChange={(e) => {
                  setShiftDate(e.target.value);
                  if (!endDate || endDate < e.target.value) setEndDate(e.target.value);
                }}
                className="form-input text-sm focus:ring-violet-500"
              />
            </div>
            <div>
              <label htmlFor="shift-start-time" className="text-theme-text-secondary mb-1 block text-sm font-medium">
                Start Time *
              </label>
              <input
                id="shift-start-time"
                type="time"
                value={startTime}
                onChange={(e) => setStartTime(e.target.value)}
                className="form-input text-sm focus:ring-violet-500"
              />
            </div>
            <div>
              <label htmlFor="shift-end-date" className="text-theme-text-secondary mb-1 block text-sm font-medium">
                End Date *
              </label>
              <input
                id="shift-end-date"
                type="date"
                value={endDate}
                min={shiftDate}
                onChange={(e) => setEndDate(e.target.value)}
                className="form-input text-sm focus:ring-violet-500"
              />
            </div>
            <div>
              <label htmlFor="shift-end-time" className="text-theme-text-secondary mb-1 block text-sm font-medium">
                End Time *
              </label>
              <input
                id="shift-end-time"
                type="time"
                value={endTime}
                onChange={(e) => setEndTime(e.target.value)}
                className="form-input text-sm focus:ring-violet-500"
              />
            </div>
          </div>

          {/* Calculated hours display */}
          {calculatedHours > 0 && (
            <div className="flex items-center gap-2 rounded-lg border border-green-500/20 bg-green-500/5 px-3 py-2 text-sm text-green-800 dark:text-green-400">
              <FileText className="h-4 w-4 shrink-0" />
              <span className="font-medium">{calculatedHours}h</span> shift duration
              {calculatedHours > 24 && <span className="text-theme-text-muted text-xs">(multi-day shift)</span>}
            </div>
          )}

          {/* Calls */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label
                htmlFor="shift-calls-responded"
                className="text-theme-text-secondary mb-1 block text-sm font-medium"
              >
                Calls Responded
              </label>
              <input
                inputMode="numeric"
                id="shift-calls-responded"
                type="number"
                min="0"
                value={callsResponded || 0}
                onChange={(e) => setCallsResponded(parseInt(e.target.value) || 0)}
                className="form-input text-sm focus:ring-violet-500"
              />
            </div>
          </div>

          {/* Call Types */}
          {callTypeOptions.length > 0 && (
            <div role="group" aria-label="Call Types">
              <span className="text-theme-text-secondary mb-1.5 block text-sm font-medium">Call Types</span>
              <div className="flex flex-wrap gap-1.5">
                {callTypeOptions.map((type: string) => (
                  <button
                    key={type}
                    type="button"
                    onClick={() => toggleCallType(setCallTypes, type)}
                    aria-pressed={callTypes.includes(type)}
                    className={`rounded-full border px-2.5 py-1 text-xs font-medium transition-colors ${
                      callTypes.includes(type)
                        ? 'border-blue-500/30 bg-blue-500/10 text-blue-700 dark:text-blue-400'
                        : 'bg-theme-surface-hover text-theme-text-muted border-theme-surface-border hover:border-blue-500/30'
                    }`}
                  >
                    {type}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Narrative */}
          <div>
            <label
              htmlFor="shift-overall-shift-narrative"
              className="text-theme-text-secondary mb-1 block text-sm font-medium"
            >
              Overall Shift Narrative
            </label>
            <textarea
              id="shift-overall-shift-narrative"
              rows={3}
              value={narrative}
              onChange={(e) => setNarrative(e.target.value)}
              placeholder="General observations about the shift for leadership review..."
              className="form-input resize-none text-sm focus:ring-violet-500"
            />
          </div>

          {/* Crew Members */}
          <div role="group" aria-label="Crew Members">
            <span className="text-theme-text-secondary mb-2 block text-sm font-medium">
              Crew Members
              {crew.length > 0 && (
                <span className="text-theme-text-muted ml-2 text-xs font-normal">
                  ({selectedIds.size} of {crew.length} selected)
                </span>
              )}
            </span>

            <div className="relative mb-3">
              <Search className="text-theme-text-muted absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2" />
              <input
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                type="text"
                aria-label="Search members to add"
                placeholder="Search members to add..."
                value={memberSearch}
                onChange={(e) => setMemberSearch(e.target.value)}
                className="form-input pr-3 pl-9 text-sm focus:ring-violet-500"
              />
            </div>

            {filteredMembers.length > 0 && (
              <div className="card mb-3 max-h-40 overflow-y-auto">
                {filteredMembers.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => addMember(m)}
                    className="hover:bg-theme-surface-hover flex w-full items-center gap-2 px-3 py-2 text-left text-sm transition-colors"
                  >
                    <UserIcon className="text-theme-text-muted h-3.5 w-3.5 shrink-0" />
                    <span>{displayNameOf(m)}</span>
                    <span className="text-theme-text-muted text-xs">
                      {m.username ? `@${m.username}` : memberNumberTag(m)}
                    </span>
                  </button>
                ))}
              </div>
            )}
            {membersFailed && (
              <LoadFailedNotice className="mb-3" message="The member list could not be loaded." onRetry={loadMembers} />
            )}
            {!membersFailed && memberSearch.trim().length >= 2 && filteredMembers.length === 0 && (
              <p className="text-theme-text-muted border-theme-surface-border mb-3 rounded-lg border px-3 py-2 text-xs">
                No matching members found.
              </p>
            )}

            {crew.length === 0 ? (
              <p className="text-theme-text-muted py-4 text-sm">Search and add members above.</p>
            ) : (
              <div className="space-y-2">
                {crew.map((member) => {
                  const isSelected = selectedIds.has(member.user_id);
                  const isExpanded = expandedMemberId === member.user_id;
                  const eval_ = traineeEvals[member.user_id];

                  return (
                    <div key={member.user_id} className="border-theme-surface-border rounded-lg border">
                      <div className="flex items-center gap-3 px-3 py-2.5">
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={() => toggleMember(member.user_id)}
                          aria-label={`Include ${member.user_name} in the report`}
                          className="border-theme-surface-border rounded text-violet-600 focus:ring-violet-500"
                        />
                        <span className="text-theme-text-primary flex-1 text-sm">{member.user_name}</span>
                        {includeTraining && (
                          <button
                            type="button"
                            onClick={() => setExpandedMemberId(isExpanded ? null : member.user_id)}
                            className="inline-flex items-center gap-1 text-xs text-violet-600 hover:underline dark:text-violet-400"
                          >
                            {isExpanded ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
                            Evaluate
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => removeMember(member.user_id)}
                          className="text-theme-text-muted transition-colors hover:text-red-500"
                          aria-label={`Remove ${member.user_name}`}
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>

                      {isExpanded && (
                        <div className="border-theme-surface-border space-y-3 border-t px-4 pt-1 pb-3">
                          <div role="group" aria-label="Performance Rating">
                            <span className="text-theme-text-secondary mb-1 block text-xs font-medium">
                              Performance Rating
                            </span>
                            <StarRating
                              value={eval_?.performance_rating || 0}
                              onChange={(v) => updateEval(member.user_id, 'performance_rating', v)}
                              size="sm"
                            />
                          </div>
                          <div>
                            <label
                              htmlFor={`shift-strengths-${member.user_id}`}
                              className="text-theme-text-secondary mb-1 block text-xs font-medium"
                            >
                              Strengths
                            </label>
                            <input
                              id={`shift-strengths-${member.user_id}`}
                              type="text"
                              value={eval_?.areas_of_strength || ''}
                              onChange={(e) => updateEval(member.user_id, 'areas_of_strength', e.target.value)}
                              className="form-input text-sm focus:ring-violet-500"
                              placeholder="Areas of strength..."
                            />
                          </div>
                          <div>
                            <label
                              htmlFor={`shift-areas-for-improvement-${member.user_id}`}
                              className="text-theme-text-secondary mb-1 block text-xs font-medium"
                            >
                              Areas for Improvement
                            </label>
                            <input
                              id={`shift-areas-for-improvement-${member.user_id}`}
                              type="text"
                              value={eval_?.areas_for_improvement || ''}
                              onChange={(e) => updateEval(member.user_id, 'areas_for_improvement', e.target.value)}
                              className="form-input text-sm focus:ring-violet-500"
                              placeholder="Areas to work on..."
                            />
                          </div>
                          <div>
                            <label
                              htmlFor={`shift-remarks-${member.user_id}`}
                              className="text-theme-text-secondary mb-1 block text-xs font-medium"
                            >
                              Remarks
                            </label>
                            <textarea
                              id={`shift-remarks-${member.user_id}`}
                              rows={2}
                              value={eval_?.remarks || ''}
                              onChange={(e) => updateEval(member.user_id, 'remarks', e.target.value)}
                              className="form-input resize-none text-sm focus:ring-violet-500"
                              placeholder="Additional notes..."
                            />
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Submit */}
          <div className="border-theme-surface-border flex flex-wrap items-center gap-3 border-t pt-2">
            <button
              onClick={() => {
                void handleSubmit(true);
              }}
              disabled={savingDraft || submitting}
              className="border-theme-surface-border text-theme-text-secondary hover:bg-theme-surface-hover touch:min-h-11 inline-flex items-center gap-2 rounded-lg border px-5 py-2.5 text-sm font-medium transition-colors disabled:opacity-50"
            >
              {savingDraft ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
              Save as Draft
            </button>
            <button
              onClick={() => {
                void handleSubmit(false);
              }}
              disabled={submitting || savingDraft}
              className="touch:min-h-11 inline-flex items-center gap-2 rounded-lg bg-violet-700 px-6 py-2.5 text-sm font-medium text-white transition-colors hover:bg-violet-800 disabled:opacity-50"
            >
              {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileText className="h-4 w-4" />}
              Submit Report{selectedIds.size > 1 ? `s (${selectedIds.size})` : ''}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default ManualShiftReportPage;
