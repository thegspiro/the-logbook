/**
 * Patterns Tab
 *
 * Manage recurring shift patterns and generate shifts from them.
 * Admins can:
 * - Pick from common fire department presets (24/48, Kelly, etc.)
 * - Build a fully custom cycle with day/night/off toggles
 * - Create manual patterns (daily, weekly, platoon, custom dates)
 * - Generate shifts from any pattern for a given date range
 */

import React, { useState, useEffect, useCallback, useMemo, Suspense } from 'react';
import {
  Plus,
  RefreshCw,
  Loader2,
  Trash2,
  Play,
  ChevronDown,
  ChevronUp,
  Zap,
  Wrench,
  SlidersHorizontal,
  Sun,
  Moon,
  Pause,
  Edit2,
  X,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { schedulingService } from '../../modules/scheduling/services/api';
import { reportGeneration } from '../../modules/scheduling/utils/patternGeneration';
import type { ShiftTemplateRecord } from '../../modules/scheduling/services/api';
import type { ShiftPattern } from '../../types/scheduling';
import { formatCalendarDate, formatTimeOfDay, getTodayLocalDate } from '../../utils/dateFormatting';
import { useTimezone } from '../../hooks/useTimezone';
import { getErrorMessage } from '../../utils/errorHandling';
import type { PresetPatternDef, CycleEntry, WeekdayShiftType } from './shiftPatternPresets';
import { PlatoonSelector } from './PlatoonSelector';
import PatternTemplateInactiveNotice from '../../modules/scheduling/components/PatternTemplateInactiveNotice';
import { useSchedulingStore } from '../../modules/scheduling/store/schedulingStore';
import { lazyWithRetry } from '../../utils/lazyWithRetry';
import { onOffCycle } from '../../modules/scheduling/utils/rotationCoverage';
import { patternToFormData } from '../../modules/scheduling/components/shiftTemplateTypes';

const PresetPatterns = lazyWithRetry(() => import('./PresetPatterns'));
const CustomPatternBuilder = lazyWithRetry(() => import('./CustomPatternBuilder'));
// The one edit form for a stored pattern; this section is the only place a
// pattern is made or changed (W32-6).
const PatternFormModal = lazyWithRetry(() => import('../../modules/scheduling/components/PatternFormModal'));

type CreationMode = 'preset' | 'custom' | 'manual';

const PATTERN_TYPE_LABELS: Record<string, string> = {
  daily: 'Daily',
  weekly: 'Weekly',
  platoon: 'Platoon Rotation',
  custom: 'Custom',
};

const WEEKDAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/**
 * The shifts a stored weekly pattern carries per weekday, or null when it has
 * none (a plain weekly pattern). schedule_config is unvalidated JSON, so
 * anything malformed is dropped, mirroring what the generator will accept.
 */
const readWeekdayShifts = (config: Record<string, unknown>): Partial<Record<number, WeekdayShiftType[]>> | null => {
  const raw = config.weekday_shifts;
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const parsed: Partial<Record<number, WeekdayShiftType[]>> = {};
  for (const [key, types] of Object.entries(raw)) {
    const weekday = Number(key);
    if (!Number.isInteger(weekday) || weekday < 0 || weekday > 6 || !Array.isArray(types)) continue;
    const valid = (['day', 'night'] as const).filter((t) => types.includes(t));
    if (valid.length > 0) parsed[weekday] = valid;
  }
  return Object.keys(parsed).length > 0 ? parsed : null;
};

const BOTH_SHIFTS: WeekdayShiftType[] = ['day', 'night'];
const DATE_PARTS = { month: 'short', day: 'numeric', year: 'numeric' } as const;

/** A typed number of days, or null when it is blank, not whole or below `least`. */
const wholeDays = (value: string, least: number): number | null => {
  const days = Number(value);
  return value.trim() !== '' && Number.isInteger(days) && days >= least && days <= 366 ? days : null;
};

const inputCls = 'form-input px-3 text-sm focus:ring-violet-500';

const LazyFallback = () => (
  <div className="flex items-center justify-center py-8" role="status" aria-live="polite">
    <Loader2 className="text-theme-text-muted h-5 w-5 animate-spin" />
  </div>
);

/** Visual cycle strip for patterns that have a cycle_pattern in their config. */
const CycleStrip: React.FC<{ config: Record<string, unknown> }> = ({ config }) => {
  const cp = config.cycle_pattern;
  if (!Array.isArray(cp) || cp.length === 0) return null;
  const entries = cp as string[];
  const summary = entries.map((e, i) => `Day ${i + 1}: ${e}`).join(', ');
  return (
    <div className="mt-1.5 flex gap-px" role="img" aria-label={`Cycle pattern: ${summary}`}>
      {entries.map((entry, i) => {
        let bg = 'bg-theme-surface-hover';
        if (entry === 'on') bg = 'bg-violet-500';
        else if (entry === 'day') bg = 'bg-amber-400 dark:bg-amber-500';
        else if (entry === 'night') bg = 'bg-indigo-500 dark:bg-indigo-400';
        return (
          <div
            key={i}
            className={`h-1.5 flex-1 rounded-xs ${bg}`}
            title={`Day ${i + 1}: ${entry}`}
            aria-hidden="true"
          />
        );
      })}
    </div>
  );
};

export const PatternsTab: React.FC = () => {
  const [patterns, setPatterns] = useState<ShiftPattern[]>([]);
  const [templates, setTemplates] = useState<ShiftTemplateRecord[]>([]);
  const [loading, setLoading] = useState(true);
  // A failed first load is not "No patterns yet": the list is unknown, not empty.
  const [loadError, setLoadError] = useState<string | null>(null);

  // Create form
  const [showCreate, setShowCreate] = useState(false);
  const [creationMode, setCreationMode] = useState<CreationMode>('preset');
  const [selectedPreset, setSelectedPreset] = useState<PresetPatternDef | null>(null);
  const [customCyclePattern, setCustomCyclePattern] = useState<CycleEntry[]>(
    Array.from({ length: 7 }, () => 'off' as const)
  );

  const [createForm, setCreateForm] = useState<{
    name: string;
    description: string;
    pattern_type: 'daily' | 'weekly' | 'platoon' | 'custom';
    template_id: string;
    day_template_id: string;
    night_template_id: string;
    start_date: string;
    end_date: string;
    days_on: string;
    days_off: string;
    weekdays: number[];
    dates: string[];
  }>({
    name: '',
    description: '',
    pattern_type: 'weekly',
    template_id: '',
    day_template_id: '',
    night_template_id: '',
    start_date: '',
    end_date: '',
    days_on: '1',
    days_off: '2',
    weekdays: [1, 2, 3, 4, 5],
    dates: [],
  });
  const [dateToAdd, setDateToAdd] = useState('');
  const [creating, setCreating] = useState(false);

  // Manual weekly patterns: when on, each active weekday carries day and/or
  // night shifts instead of one shift from a single template. A weekday with
  // no entry in the map defaults to both, so switching the option on or
  // adding a day needs no extra clicks.
  const [splitDayNight, setSplitDayNight] = useState(false);
  const [weekdayShiftChoices, setWeekdayShiftChoices] = useState<Partial<Record<number, WeekdayShiftType[]>>>({});

  // Platoons declared by a rotation pattern (membership lives on profiles)
  const { members, loadMembers, platoonsEnabled, autoGenerateWeeks, loadSettings } = useSchedulingStore();
  const tz = useTimezone();
  const [platoons, setPlatoons] = useState<string[]>(['A', 'B', 'C']);

  // Generate form
  const [generatingFor, setGeneratingFor] = useState<string | null>(null);
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [editingPattern, setEditingPattern] = useState<ShiftPattern | null>(null);
  // Memoized: the form re-seeds itself whenever this object changes, and a save
  // that keeps a refused field flagged reloads the list behind the dialog.
  const editingForm = useMemo(() => (editingPattern ? patternToFormData(editingPattern) : undefined), [editingPattern]);
  const [generateForm, setGenerateForm] = useState({
    start_date: '',
    end_date: '',
  });
  const [generating, setGenerating] = useState(false);

  // Inline delete confirmation
  const [confirmingDelete, setConfirmingDelete] = useState<string | null>(null);

  // Expanded pattern detail
  const [expandedId, setExpandedId] = useState<string | null>(null);

  // Only the first load shows the spinner. A refresh after a pause, edit or
  // delete keeps the list on screen: swapping it for the spinner dropped the
  // scroll position and slid the next card under the pointer.
  const loadData = useCallback(async () => {
    try {
      const [patternsData, templatesData] = await Promise.all([
        // Paused patterns too: pausing is what sets one inactive, and the list
        // is where it is resumed. Deleting removes the row, so nothing deleted
        // comes back with them.
        schedulingService.getPatterns({ active_only: false }),
        // Deactivated templates too: a pattern that names one still shows its
        // name. The pickers below offer only `activeTemplates`.
        schedulingService.getTemplates({ active_only: false }),
      ]);
      setPatterns(patternsData);
      setTemplates(templatesData);
      setExpandedId((current) => current ?? patternsData[0]?.id ?? null);
      setLoadError(null);
    } catch (err) {
      const message = getErrorMessage(err, 'Failed to load patterns');
      setLoadError(message);
      toast.error(message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  useEffect(() => {
    void loadMembers();
    void loadSettings();
  }, [loadMembers, loadSettings]);

  // Escape key closes inline confirmations
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && confirmingDelete) setConfirmingDelete(null);
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [confirmingDelete]);

  // When a preset is selected, populate the form
  const handlePresetSelect = useCallback(
    (preset: PresetPatternDef) => {
      setSelectedPreset((prev) => (prev?.id === preset.id ? null : preset));
      if (selectedPreset?.id === preset.id) return; // deselecting
      setCreateForm((prev) => ({
        ...prev,
        name: preset.name,
        description: preset.description,
        pattern_type: preset.patternType,
      }));
    },
    [selectedPreset]
  );

  const resetCreateForm = useCallback(() => {
    setShowCreate(false);
    setCreationMode('preset');
    setSelectedPreset(null);
    setCustomCyclePattern(Array.from({ length: 7 }, () => 'off' as const));
    setSplitDayNight(false);
    setWeekdayShiftChoices({});
    setPlatoons(['A', 'B', 'C']);
    setCreateForm({
      name: '',
      description: '',
      pattern_type: 'weekly',
      template_id: '',
      day_template_id: '',
      night_template_id: '',
      start_date: '',
      end_date: '',
      days_on: '1',
      days_off: '2',
      weekdays: [1, 2, 3, 4, 5],
      dates: [],
    });
    setDateToAdd('');
  }, []);

  /** The rotation the form describes, a day at a time; empty when it is not a rotation. */
  const rotationCycle = useMemo((): readonly CycleEntry[] => {
    if (creationMode === 'custom') return customCyclePattern;
    if (creationMode === 'preset') {
      if (selectedPreset?.patternType !== 'platoon') return [];
      return selectedPreset.cyclePattern ?? onOffCycle(selectedPreset.daysOn ?? 1, selectedPreset.daysOff ?? 1);
    }
    if (createForm.pattern_type !== 'platoon') return [];
    const daysOn = wholeDays(createForm.days_on, 1);
    const daysOff = wholeDays(createForm.days_off, 0);
    return daysOn === null || daysOff === null ? [] : onOffCycle(daysOn, daysOff);
  }, [
    creationMode,
    customCyclePattern,
    selectedPreset,
    createForm.pattern_type,
    createForm.days_on,
    createForm.days_off,
  ]);

  /** Every kind of shift the form's choices will generate. */
  const shiftTypesUsed = useMemo((): ReadonlySet<CycleEntry> => {
    const used = new Set<CycleEntry>(rotationCycle);
    if (creationMode === 'preset' && selectedPreset?.weekdayShifts) {
      for (const shifts of Object.values(selectedPreset.weekdayShifts)) shifts?.forEach((s) => used.add(s));
    }
    if (creationMode === 'manual' && createForm.pattern_type === 'weekly' && splitDayNight) {
      for (const day of createForm.weekdays) (weekdayShiftChoices[day] ?? BOTH_SHIFTS).forEach((s) => used.add(s));
    }
    used.delete('off');
    return used;
  }, [
    rotationCycle,
    creationMode,
    selectedPreset,
    createForm.pattern_type,
    createForm.weekdays,
    splitDayNight,
    weekdayShiftChoices,
  ]);

  /** Whether the form asks for a day and a night template rather than one. */
  const hasDayNight =
    shiftTypesUsed.has('day') ||
    shiftTypesUsed.has('night') ||
    (creationMode === 'manual' && createForm.pattern_type === 'weekly' && splitDayNight);
  // A day marked plain "On" in a cycle that also has day or night shifts is
  // built from the day template.
  const needsDayTemplate = shiftTypesUsed.has('day') || shiftTypesUsed.has('on');
  const needsNightTemplate = shiftTypesUsed.has('night');

  /**
   * A rotation counts its cycle from the start date; daily, weekly and
   * custom-date patterns have no cycle to anchor, so for them the date only
   * bounds when the automatic generator begins creating shifts.
   */
  const isRotationPattern = (): boolean => {
    if (creationMode === 'preset' && selectedPreset) return selectedPreset.patternType === 'platoon';
    if (creationMode === 'custom') return true;
    return createForm.pattern_type === 'platoon';
  };

  const handleCreate = async () => {
    if (!createForm.name || !createForm.start_date) {
      toast.error('Name and start date are required');
      return;
    }

    if (createForm.end_date && createForm.end_date < createForm.start_date) {
      toast.error('The end date must be on or after the start date');
      return;
    }

    // Template is required for generation
    if (!hasDayNight && !createForm.template_id) {
      toast.error('Choose a shift template for this pattern');
      return;
    }

    setCreating(true);
    try {
      const scheduleConfig: Record<string, unknown> = {};
      let patternType = createForm.pattern_type;
      let daysOn: number | undefined;
      let daysOff: number | undefined;
      let rotationDays: number | undefined;
      let weekdayShifts: Partial<Record<number, WeekdayShiftType[]>> | undefined;

      if (creationMode === 'preset' && selectedPreset) {
        patternType = selectedPreset.patternType;
        if (selectedPreset.weekdayShifts) {
          weekdayShifts = selectedPreset.weekdayShifts;
        } else {
          if (selectedPreset.cyclePattern) {
            scheduleConfig.cycle_pattern = selectedPreset.cyclePattern;
          } else {
            daysOn = selectedPreset.daysOn;
            daysOff = selectedPreset.daysOff;
          }
          rotationDays = selectedPreset.cycleDays;
        }
      } else if (creationMode === 'custom') {
        patternType = 'platoon';
        const hasOnDuty = customCyclePattern.some((e) => e !== 'off');
        if (!hasOnDuty) {
          toast.error('Custom pattern must have at least one on-duty day');
          setCreating(false);
          return;
        }
        scheduleConfig.cycle_pattern = customCyclePattern;
        rotationDays = customCyclePattern.length;
      } else {
        // Manual mode
        if (patternType === 'weekly') {
          if (createForm.weekdays.length === 0) {
            toast.error('Choose at least one active day');
            setCreating(false);
            return;
          }
          scheduleConfig.weekdays = createForm.weekdays;
          if (splitDayNight) {
            weekdayShifts = {};
            for (const day of createForm.weekdays) {
              weekdayShifts[day] = weekdayShiftChoices[day] ?? BOTH_SHIFTS;
            }
            if (Object.values(weekdayShifts).some((shifts) => !shifts || shifts.length === 0)) {
              toast.error('Choose Day, Night or both for every active day');
              setCreating(false);
              return;
            }
          }
        }
        if (patternType === 'platoon') {
          if (rotationCycle.length === 0) {
            toast.error('Enter whole numbers: 1 or more days on, 0 or more days off');
            setCreating(false);
            return;
          }
          daysOn = Number(createForm.days_on);
          daysOff = Number(createForm.days_off);
          rotationDays = rotationCycle.length;
        }
        if (patternType === 'custom') {
          if (createForm.dates.length === 0) {
            toast.error('Add at least one date');
            setCreating(false);
            return;
          }
          // Generation skips a date outside the pattern's own start and end.
          const outside = createForm.dates.find(
            (date) => date < createForm.start_date || (createForm.end_date && date > createForm.end_date)
          );
          if (outside) {
            toast.error(`${formatCalendarDate(outside, DATE_PARTS)} is outside the pattern's start and end dates`);
            setCreating(false);
            return;
          }
          scheduleConfig.dates = createForm.dates;
        }
      }

      // A night shift generated from the day template would carry day hours
      // without a word, so each shift type in use needs its own template.
      if (hasDayNight) {
        if (needsDayTemplate && !createForm.day_template_id) {
          toast.error('Choose a day shift template');
          setCreating(false);
          return;
        }
        if (needsNightTemplate && !createForm.night_template_id) {
          toast.error('Choose a night shift template');
          setCreating(false);
          return;
        }
      }

      if (weekdayShifts) {
        // The generator reads weekday_shifts; weekdays is written alongside
        // so the pattern list's day chips show which days are covered.
        scheduleConfig.weekday_shifts = weekdayShifts;
        scheduleConfig.weekdays = Object.keys(weekdayShifts)
          .map(Number)
          .sort((a, b) => a - b);
      }

      // Attach day/night template IDs if the pattern uses them
      if (hasDayNight) {
        if (createForm.day_template_id) {
          scheduleConfig.day_template_id = createForm.day_template_id;
        }
        if (createForm.night_template_id) {
          scheduleConfig.night_template_id = createForm.night_template_id;
        }
      }

      // Declare the platoons a rotation covers. Generation pulls current
      // members by their profile platoon (User.platoon) — no per-pattern crew
      // snapshot is stored.
      if (platoonsEnabled && patternType === 'platoon' && platoons.length > 0) {
        scheduleConfig.platoons = platoons;
      }

      const created = await schedulingService.createPattern({
        name: createForm.name,
        description: createForm.description || undefined,
        pattern_type: patternType,
        // Only what this form shows: a template picked before switching to a
        // day and night rotation is not on screen any more.
        template_id: hasDayNight ? createForm.day_template_id || createForm.night_template_id : createForm.template_id,
        start_date: createForm.start_date,
        end_date: createForm.end_date || undefined,
        days_on: daysOn,
        days_off: daysOff,
        rotation_days: rotationDays,
        schedule_config: Object.keys(scheduleConfig).length > 0 ? scheduleConfig : undefined,
      });
      toast.success('Pattern created');
      const generated = created.auto_generated;
      if (generated?.error) {
        toast.error(generated.error);
      } else if (generated) {
        reportGeneration(generated);
      }
      resetCreateForm();
      void loadData();
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to create pattern'));
    } finally {
      setCreating(false);
    }
  };

  const handleGenerate = async (patternId: string) => {
    if (!generateForm.start_date || !generateForm.end_date) {
      toast.error('Start and end dates are required');
      return;
    }
    setGenerating(true);
    try {
      const result = await schedulingService.generateShiftsFromPattern(patternId, {
        start_date: generateForm.start_date,
        end_date: generateForm.end_date,
      });
      reportGeneration(result);
      setGeneratingFor(null);
      setGenerateForm({ start_date: '', end_date: '' });
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to generate shifts'));
    } finally {
      setGenerating(false);
    }
  };

  const handleTogglePattern = async (pattern: ShiftPattern) => {
    const resume = !pattern.is_active;
    setTogglingId(pattern.id);
    try {
      await schedulingService.updatePattern(pattern.id, { is_active: resume });
      toast.success(resume ? 'Pattern resumed' : 'Pattern paused — it generates no new shifts until resumed');
      if (!resume) setGeneratingFor(null);
      void loadData();
    } catch (err) {
      toast.error(getErrorMessage(err, resume ? 'Failed to resume pattern' : 'Failed to pause pattern'));
    } finally {
      setTogglingId(null);
    }
  };

  const handleUpdatePattern = async (data: Record<string, unknown>, options?: { keepOpen?: boolean }) => {
    if (!editingPattern) return;
    await schedulingService.updatePattern(editingPattern.id, data);
    void loadData();
    // A save that kept a refused field back leaves the dialog open with that
    // field flagged (owner rule, 2026-11-05); the list behind it still refreshes.
    if (options?.keepOpen) return;
    toast.success('Pattern updated');
    setEditingPattern(null);
  };

  const handleDelete = async (patternId: string) => {
    try {
      await schedulingService.deletePattern(patternId);
      toast.success('Pattern deleted');
      setConfirmingDelete(null);
      void loadData();
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to delete pattern'));
    }
  };

  const toggleWeekday = (day: number) => {
    setCreateForm((prev) => ({
      ...prev,
      weekdays: prev.weekdays.includes(day) ? prev.weekdays.filter((d) => d !== day) : [...prev.weekdays, day].sort(),
    }));
  };

  const addDate = () => {
    if (!dateToAdd) return;
    setCreateForm((prev) => ({ ...prev, dates: [...new Set([...prev.dates, dateToAdd])].sort() }));
    setDateToAdd('');
  };

  const activeTemplates = templates.filter((t) => t.is_active);

  // Advisory, never a block: some departments staff a 24/48 as two 12-hour
  // halves, so a shorter template can be exactly what they mean. What was
  // wrong was saying nothing while the preset promised 24 hours on duty.
  const presetLengthMismatch = (() => {
    const expected = creationMode === 'preset' ? selectedPreset?.shiftHours : undefined;
    const template = activeTemplates.find((t) => t.id === createForm.template_id);
    if (!expected || !template?.duration_hours) return null;
    if (Math.abs(template.duration_hours - expected) < 0.01) return null;
    return { expected, template };
  })();

  if (loading) {
    return (
      <div className="flex items-center justify-center py-20" role="status" aria-live="polite">
        <Loader2 className="text-theme-text-muted h-8 w-8 animate-spin" aria-hidden="true" />
        <span className="sr-only">Loading shift patterns…</span>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header. The heading lived here as well as on the page around it, so
          "Shift Patterns" was printed twice, one line apart. The page owns the
          title and the sentence under it; this row keeps only its controls. */}
      <div className="flex justify-end gap-3">
        <div className="flex items-center gap-2">
          <button
            onClick={() => {
              void loadData();
            }}
            className="btn-icon text-theme-text-muted hover:text-theme-text-primary transition-colors"
            aria-label="Refresh patterns"
          >
            <RefreshCw className="h-4 w-4" />
          </button>
          <button
            onClick={() => setShowCreate(!showCreate)}
            className="touch:min-h-11 flex items-center gap-1.5 rounded-lg bg-violet-700 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-violet-800"
          >
            <Plus className="h-4 w-4" /> New Pattern
          </button>
        </div>
      </div>

      {/* ============================================
          CREATE FORM
          ============================================ */}
      {showCreate && (
        <div className="overflow-hidden rounded-xl border border-violet-500/20 bg-violet-500/5">
          {/* Creation mode selector */}
          <div className="border-b border-violet-500/10 p-4 sm:p-5">
            <h4 className="text-theme-text-primary mb-3 text-sm font-semibold">Create Shift Pattern</h4>
            <div className="flex flex-wrap gap-2">
              {[
                {
                  mode: 'preset' as const,
                  label: 'Fire Dept Presets',
                  icon: Zap,
                  desc: 'Common schedules',
                },
                {
                  mode: 'custom' as const,
                  label: 'Custom Builder',
                  icon: Wrench,
                  desc: 'Build your own cycle',
                },
                {
                  mode: 'manual' as const,
                  label: 'Manual Setup',
                  icon: SlidersHorizontal,
                  desc: 'Daily / weekly / platoon',
                },
              ].map(({ mode, label, icon: Icon, desc }) => (
                <button
                  key={mode}
                  type="button"
                  aria-pressed={creationMode === mode}
                  onClick={() => {
                    setCreationMode(mode);
                    setSelectedPreset(null);
                  }}
                  className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-left transition ${
                    creationMode === mode
                      ? 'border-violet-500 bg-violet-500/10 text-violet-900 dark:text-violet-300'
                      : 'border-theme-surface-border text-theme-text-muted hover:border-violet-500/40'
                  }`}
                >
                  <Icon className="h-4 w-4 shrink-0" />
                  <div>
                    <p className="text-xs font-semibold">{label}</p>
                    <p className="text-[10px] opacity-70">{desc}</p>
                  </div>
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-4 p-4 sm:p-5">
            {/* Preset selection */}
            {creationMode === 'preset' && (
              <Suspense fallback={<LazyFallback />}>
                <PresetPatterns onSelect={handlePresetSelect} selectedId={selectedPreset?.id} />
              </Suspense>
            )}

            {/* Custom builder */}
            {creationMode === 'custom' && (
              <Suspense fallback={<LazyFallback />}>
                <CustomPatternBuilder cyclePattern={customCyclePattern} onChange={setCustomCyclePattern} />
              </Suspense>
            )}

            {/* Manual mode: pattern type & type-specific fields */}
            {creationMode === 'manual' && (
              <>
                <div>
                  <label className="text-theme-text-secondary mb-1 block text-xs font-medium" htmlFor="pattern-type">
                    Pattern Type
                  </label>
                  <select
                    id="pattern-type"
                    value={createForm.pattern_type}
                    onChange={(e) =>
                      setCreateForm((p) => ({
                        ...p,
                        pattern_type: e.target.value as 'daily' | 'weekly' | 'platoon' | 'custom',
                      }))
                    }
                    className={inputCls}
                  >
                    <option value="daily">Daily</option>
                    <option value="weekly">Weekly</option>
                    <option value="platoon">Platoon Rotation</option>
                    <option value="custom">Custom Dates</option>
                  </select>
                </div>

                {/* Weekly: weekday picker */}
                {createForm.pattern_type === 'weekly' && (
                  <div>
                    <p id="pattern-active-days" className="text-theme-text-secondary mb-2 block text-xs font-medium">
                      Active Days
                    </p>
                    <div role="group" aria-labelledby="pattern-active-days" className="flex flex-wrap gap-1.5">
                      {WEEKDAY_LABELS.map((label, i) => (
                        <button
                          key={i}
                          type="button"
                          aria-pressed={createForm.weekdays.includes(i)}
                          onClick={() => toggleWeekday(i)}
                          className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
                            createForm.weekdays.includes(i)
                              ? 'border-violet-600 bg-violet-700 text-white'
                              : 'border-theme-surface-border text-theme-text-muted hover:border-violet-500'
                          }`}
                        >
                          {label}
                        </button>
                      ))}
                    </div>

                    <label className="text-theme-text-secondary mt-3 flex items-center gap-2 text-xs font-medium">
                      <input
                        type="checkbox"
                        checked={splitDayNight}
                        onChange={(e) => setSplitDayNight(e.target.checked)}
                        className="form-checkbox"
                      />
                      Separate day and night shifts
                    </label>

                    {splitDayNight && (
                      <div className="mt-3 space-y-2">
                        <p className="text-theme-text-muted text-[11px]">
                          Choose the shifts each active day carries. A day can have both.
                        </p>
                        {createForm.weekdays.length === 0 && (
                          <p className="text-theme-text-muted text-[11px]">Select an active day above first.</p>
                        )}
                        {createForm.weekdays.map((day) => {
                          const chosen = weekdayShiftChoices[day] ?? ['day', 'night'];
                          return (
                            <div
                              key={day}
                              role="group"
                              aria-label={`${WEEKDAY_LABELS[day] ?? ''} shifts`}
                              className="flex items-center gap-2"
                            >
                              <span className="text-theme-text-secondary w-10 text-xs font-medium">
                                {WEEKDAY_LABELS[day]}
                              </span>
                              {(['day', 'night'] as const).map((shiftType) => {
                                const pressed = chosen.includes(shiftType);
                                return (
                                  <button
                                    key={shiftType}
                                    type="button"
                                    aria-pressed={pressed}
                                    onClick={() =>
                                      setWeekdayShiftChoices((prev) => ({
                                        ...prev,
                                        [day]: pressed ? chosen.filter((s) => s !== shiftType) : [...chosen, shiftType],
                                      }))
                                    }
                                    className={`touch-target-phone flex items-center gap-1 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
                                      pressed
                                        ? 'border-violet-600 bg-violet-700 text-white'
                                        : 'border-theme-surface-border text-theme-text-muted hover:border-violet-500'
                                    }`}
                                  >
                                    {shiftType === 'day' ? (
                                      <Sun className="h-3 w-3" aria-hidden="true" />
                                    ) : (
                                      <Moon className="h-3 w-3" aria-hidden="true" />
                                    )}
                                    {shiftType === 'day' ? 'Day' : 'Night'}
                                  </button>
                                );
                              })}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}

                {/* Custom: the dates themselves */}
                {createForm.pattern_type === 'custom' && (
                  <div>
                    <label
                      className="text-theme-text-secondary mb-1 block text-xs font-medium"
                      htmlFor="pattern-add-date"
                    >
                      Shift Dates *
                    </label>
                    <div className="flex max-w-sm gap-2">
                      <input
                        id="pattern-add-date"
                        type="date"
                        value={dateToAdd}
                        onChange={(e) => setDateToAdd(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key !== 'Enter') return;
                          e.preventDefault();
                          addDate();
                        }}
                        className={inputCls}
                      />
                      <button
                        type="button"
                        onClick={addDate}
                        disabled={!dateToAdd}
                        className="btn-secondary shrink-0 text-sm"
                      >
                        Add date
                      </button>
                    </div>
                    {createForm.dates.length > 0 && (
                      <ul className="mt-2 flex flex-wrap gap-1.5" aria-label="Shift dates">
                        {createForm.dates.map((date) => (
                          <li
                            key={date}
                            className="text-theme-text-secondary inline-flex items-center gap-1 rounded-full border border-violet-500/20 bg-violet-500/10 py-0.5 pr-1 pl-2.5 text-xs"
                          >
                            {formatCalendarDate(date, DATE_PARTS)}
                            <button
                              type="button"
                              onClick={() =>
                                setCreateForm((prev) => ({ ...prev, dates: prev.dates.filter((d) => d !== date) }))
                              }
                              className="touch-target-phone hover:text-theme-text-primary inline-flex items-center justify-center rounded-full p-0.5"
                              aria-label={`Remove ${formatCalendarDate(date, DATE_PARTS)}`}
                            >
                              <X className="h-3 w-3" aria-hidden="true" />
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}

                {/* Platoon: days on/off */}
                {createForm.pattern_type === 'platoon' && (
                  <div>
                    <div className="form-grid-2">
                      <div>
                        <label
                          className="text-theme-text-secondary mb-1 block text-xs font-medium"
                          htmlFor="pattern-days-on"
                        >
                          Days On
                        </label>
                        <input
                          inputMode="decimal"
                          id="pattern-days-on"
                          type="number"
                          min="1"
                          value={createForm.days_on}
                          onChange={(e) =>
                            setCreateForm((p) => ({
                              ...p,
                              days_on: e.target.value,
                            }))
                          }
                          className={inputCls}
                        />
                      </div>
                      <div>
                        <label
                          className="text-theme-text-secondary mb-1 block text-xs font-medium"
                          htmlFor="pattern-days-off"
                        >
                          Days Off
                        </label>
                        <input
                          inputMode="decimal"
                          id="pattern-days-off"
                          type="number"
                          min="0"
                          value={createForm.days_off}
                          onChange={(e) =>
                            setCreateForm((p) => ({
                              ...p,
                              days_off: e.target.value,
                            }))
                          }
                          className={inputCls}
                        />
                      </div>
                    </div>
                    <p className="text-theme-text-muted mt-2 text-xs">
                      {rotationCycle.length > 0 && `The rotation repeats every ${rotationCycle.length} days. `}A common
                      24/48 schedule uses 1 day on and 2 days off.
                    </p>
                  </div>
                )}
              </>
            )}

            {/* ---- Common fields for all modes ---- */}
            {(creationMode !== 'preset' || selectedPreset) && (
              <>
                <div className="space-y-4 border-t border-violet-500/10 pt-4">
                  <h5 className="text-theme-text-secondary text-xs font-semibold tracking-wider uppercase">
                    Pattern Details
                  </h5>

                  <div className="form-grid-2">
                    <div>
                      <label
                        className="text-theme-text-secondary mb-1 block text-xs font-medium"
                        htmlFor="pattern-name"
                      >
                        Pattern Name *
                      </label>
                      <input
                        id="pattern-name"
                        type="text"
                        value={createForm.name}
                        onChange={(e) => setCreateForm((p) => ({ ...p, name: e.target.value }))}
                        placeholder="e.g., A-Shift 24/48"
                        className={inputCls}
                      />
                    </div>
                    <div>
                      <label
                        className="text-theme-text-secondary mb-1 block text-xs font-medium"
                        htmlFor="pattern-description"
                      >
                        Description
                      </label>
                      <input
                        id="pattern-description"
                        type="text"
                        value={createForm.description}
                        onChange={(e) =>
                          setCreateForm((p) => ({
                            ...p,
                            description: e.target.value,
                          }))
                        }
                        placeholder="Optional description"
                        className={inputCls}
                      />
                    </div>
                  </div>

                  {/* Template selection — different UI for day/night vs single */}
                  {hasDayNight ? (
                    <div className="space-y-3">
                      <p className="text-theme-text-muted flex items-center gap-1.5 text-xs">
                        <Sun className="h-3.5 w-3.5 text-amber-500" />
                        <Moon className="h-3.5 w-3.5 text-indigo-900 dark:text-indigo-300" />
                        {needsDayTemplate && needsNightTemplate
                          ? 'This pattern uses day and night shifts. Select a template for each.'
                          : 'Select the template for each kind of shift this pattern uses.'}
                      </p>
                      <div className="form-grid-2">
                        <div>
                          <label
                            className="text-theme-text-secondary mb-1 block text-xs font-medium"
                            htmlFor="pattern-day-template"
                          >
                            <Sun className="mr-1 inline h-3 w-3 text-amber-500" />
                            Day Shift Template{needsDayTemplate ? ' *' : ''}
                          </label>
                          <select
                            id="pattern-day-template"
                            value={createForm.day_template_id}
                            onChange={(e) =>
                              setCreateForm((p) => ({
                                ...p,
                                day_template_id: e.target.value,
                              }))
                            }
                            className={inputCls}
                          >
                            <option value="">Select template…</option>
                            {activeTemplates.map((t) => (
                              <option key={t.id} value={t.id}>
                                {t.name} ({formatTimeOfDay(t.start_time_of_day)} - {formatTimeOfDay(t.end_time_of_day)})
                              </option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label
                            className="text-theme-text-secondary mb-1 block text-xs font-medium"
                            htmlFor="pattern-night-template"
                          >
                            <Moon className="mr-1 inline h-3 w-3 text-indigo-900 dark:text-indigo-300" />
                            Night Shift Template{needsNightTemplate ? ' *' : ''}
                          </label>
                          <select
                            id="pattern-night-template"
                            value={createForm.night_template_id}
                            onChange={(e) =>
                              setCreateForm((p) => ({
                                ...p,
                                night_template_id: e.target.value,
                              }))
                            }
                            className={inputCls}
                          >
                            <option value="">Select template…</option>
                            {activeTemplates.map((t) => (
                              <option key={t.id} value={t.id}>
                                {t.name} ({formatTimeOfDay(t.start_time_of_day)} - {formatTimeOfDay(t.end_time_of_day)})
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div>
                      <label
                        className="text-theme-text-secondary mb-1 block text-xs font-medium"
                        htmlFor="pattern-template"
                      >
                        Shift Template *
                      </label>
                      <select
                        id="pattern-template"
                        value={createForm.template_id}
                        onChange={(e) =>
                          setCreateForm((p) => ({
                            ...p,
                            template_id: e.target.value,
                          }))
                        }
                        className={inputCls}
                      >
                        <option value="">Select template…</option>
                        {activeTemplates.map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.name} ({formatTimeOfDay(t.start_time_of_day)} - {formatTimeOfDay(t.end_time_of_day)})
                          </option>
                        ))}
                      </select>
                      {activeTemplates.length === 0 && (
                        <p className="mt-1 text-[11px] text-amber-900 dark:text-amber-300">
                          No templates found. Create one in the Templates tab first.
                        </p>
                      )}
                      {presetLengthMismatch && (
                        <p className="alert-warning mt-2 text-xs" role="status">
                          This rotation is built on {presetLengthMismatch.expected}-hour shifts, but{' '}
                          {presetLengthMismatch.template.name} runs {presetLengthMismatch.template.duration_hours}{' '}
                          hours, so each duty day gets one {presetLengthMismatch.template.duration_hours}-hour shift.
                          That is right if you staff the rotation in shorter halves; otherwise choose a{' '}
                          {presetLengthMismatch.expected}-hour template.
                        </p>
                      )}
                    </div>
                  )}

                  <div className="form-grid-2">
                    <div>
                      <label
                        className="text-theme-text-secondary mb-1 block text-xs font-medium"
                        htmlFor="pattern-start-date"
                      >
                        Start Date *
                      </label>
                      <input
                        id="pattern-start-date"
                        type="date"
                        value={createForm.start_date}
                        onChange={(e) =>
                          setCreateForm((p) => ({
                            ...p,
                            start_date: e.target.value,
                          }))
                        }
                        className={inputCls}
                      />
                      <p className="text-theme-text-muted mt-1 text-[11px]">
                        {isRotationPattern()
                          ? 'The cycle begins counting from this date'
                          : 'Automatic generation starts on or after this date'}
                      </p>
                    </div>
                    <div>
                      <label
                        className="text-theme-text-secondary mb-1 block text-xs font-medium"
                        htmlFor="pattern-end-date"
                      >
                        End Date (optional)
                      </label>
                      <input
                        id="pattern-end-date"
                        type="date"
                        value={createForm.end_date}
                        onChange={(e) =>
                          setCreateForm((p) => ({
                            ...p,
                            end_date: e.target.value,
                          }))
                        }
                        className={inputCls}
                      />
                    </div>
                  </div>
                </div>

                {/* Platoon declaration (platoon rotations only) */}
                {platoonsEnabled && isRotationPattern() && (
                  <PlatoonSelector
                    members={members}
                    platoons={platoons}
                    onPlatoonsChange={setPlatoons}
                    cycle={rotationCycle}
                  />
                )}

                {/* Actions */}
                <div className="flex items-center justify-end gap-2 pt-2">
                  <button
                    onClick={resetCreateForm}
                    className="text-theme-text-secondary hover:text-theme-text-primary px-3 py-1.5 text-sm"
                  >
                    Cancel
                  </button>
                  <button
                    onClick={() => {
                      void handleCreate();
                    }}
                    disabled={creating}
                    className="touch:min-h-11 flex items-center gap-1.5 rounded-lg bg-violet-700 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-violet-800 disabled:opacity-50"
                  >
                    {creating ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
                    Create Pattern
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* ============================================
          PATTERN LIST
          ============================================ */}
      {loadError && (
        <div role="alert" className="alert-danger flex flex-wrap items-center justify-between gap-3 text-sm">
          <p>
            {patterns.length === 0
              ? 'The shift patterns could not be loaded.'
              : 'The shift patterns could not be refreshed, so this list may be out of date.'}{' '}
            {loadError}
          </p>
          <button type="button" className="btn-secondary btn-sm" onClick={() => void loadData()}>
            Try again
          </button>
        </div>
      )}
      {loadError && patterns.length === 0 ? null : patterns.length === 0 && !showCreate ? (
        <div className="border-theme-surface-border rounded-xl border border-dashed py-16 text-center">
          <RefreshCw className="text-theme-text-muted mx-auto mb-3 h-12 w-12" />
          <h3 className="text-theme-text-primary mb-1 text-lg font-medium">No patterns yet</h3>
          <p className="text-theme-text-muted mb-4 text-sm">
            Create a shift pattern to automatically generate recurring shifts.
          </p>
          <button
            onClick={() => setShowCreate(true)}
            className="touch:min-h-11 inline-flex items-center gap-1.5 rounded-lg bg-violet-700 px-4 py-2 text-sm text-white hover:bg-violet-800"
          >
            <Plus className="h-4 w-4" /> Create First Pattern
          </button>
        </div>
      ) : (
        <div className="space-y-3">
          {patterns.map((pattern) => {
            const isExpanded = expandedId === pattern.id;
            const isGenerating = generatingFor === pattern.id;
            const templateName = templates.find((t) => t.id === pattern.template_id)?.name;
            // The server decides whether the pattern is held (Pitfall #29).
            const heldBy = pattern.inactive_templates ?? [];
            // The server answers 409 for a paused pattern or one held by an
            // inactive template, so neither is offered a Generate it would refuse.
            const canGenerate = pattern.is_active && heldBy.length === 0;
            // Automatic generation is keeping this pattern filled, so pressing
            // Generate is an extra rather than a step the officer still owes.
            const isAutomatic =
              autoGenerateWeeks !== null &&
              canGenerate &&
              !(pattern.end_date && pattern.end_date < getTodayLocalDate(tz));
            const config: Record<string, unknown> = pattern.schedule_config ?? {};
            const weekdays = config.weekdays as number[] | undefined;
            const weekdayShifts = readWeekdayShifts(config);
            const cyclePattern = config.cycle_pattern as string[] | undefined;
            const customDates =
              pattern.pattern_type === 'custom' && Array.isArray(config.dates)
                ? config.dates.filter((date): date is string => typeof date === 'string')
                : [];
            const patternPlatoons = Array.isArray(config.platoons)
              ? config.platoons.filter((platoon): platoon is string => typeof platoon === 'string')
              : [];

            return (
              <div key={pattern.id} className="card overflow-hidden">
                {/* A pattern row used to be one big button with a bare chevron:
                    everything a pattern is for — generating the shifts — was
                    behind a glyph that said nothing about what it hid. The
                    toggle names itself, and the one action worth taking sits on
                    the row. */}
                {/* Below 640px the toggle takes the whole row and Generate wraps
                    under it: side by side, the pattern's name and dates got
                    32px of a 390px phone and spilled out of their box. */}
                <div className="flex flex-wrap items-start gap-x-2 sm:flex-nowrap sm:items-center">
                  <button
                    onClick={() => setExpandedId(isExpanded ? null : pattern.id)}
                    className="flex min-w-0 flex-1 basis-full items-start justify-between gap-3 p-4 text-left sm:basis-0 sm:items-center sm:p-5"
                    aria-expanded={isExpanded}
                    aria-controls={`pattern-details-${pattern.id}`}
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <div
                        className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-lg ${
                          pattern.is_active ? 'bg-violet-500/10' : 'bg-theme-surface-secondary'
                        }`}
                      >
                        <RefreshCw
                          className={`h-5 w-5 ${pattern.is_active ? 'text-violet-500' : 'text-theme-text-muted'}`}
                        />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="text-theme-text-primary text-sm font-semibold">{pattern.name}</p>
                          <span className="rounded-full bg-violet-500/10 px-2 py-0.5 text-[10px] font-medium text-violet-900 capitalize dark:text-violet-300">
                            {PATTERN_TYPE_LABELS[pattern.pattern_type] ?? pattern.pattern_type}
                          </span>
                          {!pattern.is_active && (
                            <span className="bg-theme-surface-secondary text-theme-text-muted rounded-full px-2 py-0.5 text-[10px] font-medium">
                              Paused
                            </span>
                          )}
                        </div>
                        <p className="text-theme-text-muted mt-0.5 text-xs">
                          {templateName && <span>Template: {templateName} · </span>}
                          Starts:{' '}
                          {formatCalendarDate(pattern.start_date, {
                            month: 'short',
                            day: 'numeric',
                            year: 'numeric',
                          })}
                          {pattern.end_date && (
                            <span>
                              {' '}
                              · Ends:{' '}
                              {formatCalendarDate(pattern.end_date, {
                                month: 'short',
                                day: 'numeric',
                                year: 'numeric',
                              })}
                            </span>
                          )}
                        </p>
                        {isAutomatic && (
                          <p className="text-theme-text-secondary mt-0.5 text-xs">
                            Shifts are added automatically every day, {autoGenerateWeeks}{' '}
                            {autoGenerateWeeks === 1 ? 'week' : 'weeks'} ahead.
                          </p>
                        )}
                        {weekdays && weekdays.length > 0 && (
                          <div className="mt-1 flex gap-1">
                            {WEEKDAY_LABELS.map((label, i) => {
                              const shifts = weekdayShifts?.[i] ?? [];
                              return (
                                <span
                                  key={i}
                                  className={`flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[9px] font-medium ${
                                    weekdays.includes(i)
                                      ? 'bg-violet-500/10 text-violet-900 dark:text-violet-300'
                                      : 'text-theme-text-muted opacity-40'
                                  }`}
                                >
                                  {label.charAt(0)}
                                  {shifts.includes('day') && (
                                    <Sun className="h-2.5 w-2.5 text-amber-500" aria-hidden="true" />
                                  )}
                                  {shifts.includes('night') && (
                                    <Moon
                                      className="h-2.5 w-2.5 text-indigo-900 dark:text-indigo-300"
                                      aria-hidden="true"
                                    />
                                  )}
                                </span>
                              );
                            })}
                          </div>
                        )}
                        {cyclePattern && <CycleStrip config={config} />}
                      </div>
                    </div>
                    <span className="text-theme-text-muted flex shrink-0 items-center gap-1 text-xs font-medium">
                      {isExpanded ? 'Hide' : 'Details'}
                      {isExpanded ? (
                        <ChevronUp className="h-4 w-4" aria-hidden="true" />
                      ) : (
                        <ChevronDown className="h-4 w-4" aria-hidden="true" />
                      )}
                    </span>
                  </button>
                  <button
                    type="button"
                    // One of these per pattern, and on a phone its text is just
                    // "Generate" — beside the form's own Generate button.
                    aria-label={`Generate shifts from ${pattern.name}`}
                    onClick={() => {
                      setExpandedId(pattern.id);
                      setGeneratingFor(pattern.id);
                      setGenerateForm({ start_date: '', end_date: '' });
                    }}
                    disabled={!canGenerate}
                    className={`flex shrink-0 items-center gap-1.5 disabled:opacity-50 max-sm:mx-4 max-sm:mb-4 sm:mr-5 ${
                      isAutomatic
                        ? 'btn-secondary px-2.5 py-1.5 text-xs'
                        : 'touch:min-h-11 rounded-lg bg-emerald-800 px-3 py-2 text-sm font-medium text-white transition-colors hover:bg-emerald-900'
                    }`}
                  >
                    <Play className="h-3.5 w-3.5" aria-hidden="true" />
                    {/* Never sr-only: hiding the text on a phone leaves the same
                        bare glyph this change exists to replace. Shorter there,
                        not absent. */}
                    <span className="hidden sm:inline">Generate shifts</span>
                    <span className="sm:hidden">Generate</span>
                  </button>
                </div>

                {/* Outside the row toggle: a status region does not belong
                    inside a button. */}
                {heldBy.length > 0 && (
                  <div className="px-4 pb-4 sm:px-5">
                    <PatternTemplateInactiveNotice names={heldBy} />
                  </div>
                )}

                {/* Expanded details */}
                {isExpanded && (
                  <div
                    id={`pattern-details-${pattern.id}`}
                    className="border-theme-surface-border space-y-4 border-t p-4 sm:p-5"
                  >
                    {pattern.description && <p className="text-theme-text-secondary text-sm">{pattern.description}</p>}

                    {pattern.pattern_type === 'platoon' && !cyclePattern && (
                      <div className="flex flex-wrap gap-4 text-sm">
                        <span className="text-theme-text-muted">
                          Days on: <span className="text-theme-text-primary font-medium">{pattern.days_on ?? 1}</span>
                        </span>
                        <span className="text-theme-text-muted">
                          Days off: <span className="text-theme-text-primary font-medium">{pattern.days_off ?? 1}</span>
                        </span>
                        <span className="text-theme-text-muted">
                          Rotation:{' '}
                          {/* What generation follows. The stored rotation_days is
                              not read, and older patterns hold any number. */}
                          <span className="text-theme-text-primary font-medium">
                            {(pattern.days_on ?? 1) + (pattern.days_off ?? 1)} days
                          </span>
                        </span>
                      </div>
                    )}

                    {patternPlatoons && patternPlatoons.length > 0 && (
                      <div className="space-y-1.5">
                        <p className="text-theme-text-secondary text-xs font-medium">
                          Platoons (members assigned on their profile)
                        </p>
                        <div className="flex flex-wrap gap-1.5">
                          {patternPlatoons.map((p) => (
                            <span
                              key={p}
                              className="text-theme-text-secondary rounded-full border border-violet-500/20 bg-violet-500/10 px-2 py-0.5 text-[11px]"
                            >
                              Platoon {p}
                            </span>
                          ))}
                        </div>
                      </div>
                    )}

                    {pattern.pattern_type === 'custom' && (
                      <p className="text-theme-text-muted text-sm">
                        Dates:{' '}
                        <span className="text-theme-text-primary font-medium">
                          {customDates.length > 0
                            ? customDates.map((date) => formatCalendarDate(date, DATE_PARTS)).join(', ')
                            : 'none, so this pattern makes no shifts'}
                        </span>
                      </p>
                    )}

                    {weekdayShifts && (
                      <div className="space-y-2">
                        <p className="text-theme-text-secondary text-xs font-medium">Weekly shifts</p>
                        <ul className="flex flex-wrap gap-1.5">
                          {WEEKDAY_NAMES.map((name, i) => {
                            const shifts = weekdayShifts[i];
                            if (!shifts) return null;
                            return (
                              <li
                                key={name}
                                className="text-theme-text-secondary rounded-full border border-violet-500/20 bg-violet-500/10 px-2 py-0.5 text-[11px]"
                              >
                                {name}: {shifts.map((s) => (s === 'day' ? 'Day' : 'Night')).join(' + ')}
                              </li>
                            );
                          })}
                        </ul>
                      </div>
                    )}

                    {cyclePattern && (
                      <div className="space-y-2">
                        <p className="text-theme-text-secondary text-xs font-medium">
                          Cycle Pattern ({cyclePattern.length}-day rotation)
                        </p>
                        <div className="flex flex-wrap gap-1">
                          {cyclePattern.map((entry, i) => {
                            let cls = 'bg-theme-surface-hover text-theme-text-muted';
                            if (entry === 'on') cls = 'bg-violet-500/20 text-violet-600 dark:text-violet-300';
                            else if (entry === 'day') cls = 'bg-amber-500/20 text-amber-900 dark:text-amber-300';
                            else if (entry === 'night') cls = 'bg-indigo-500/20 text-indigo-600 dark:text-indigo-300';
                            return (
                              <span key={i} className={`rounded-sm px-2 py-1 text-[10px] font-semibold ${cls}`}>
                                D{i + 1}: {String(entry).charAt(0).toUpperCase() + String(entry).slice(1)}
                              </span>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {/* Generate shifts form */}
                    {isGenerating ? (
                      <div className="space-y-3 rounded-lg border border-emerald-500/20 bg-emerald-500/5 p-4">
                        <h4 className="text-theme-text-primary flex items-center gap-2 text-sm font-medium">
                          <Play className="h-3.5 w-3.5 text-emerald-500" /> Generate Shifts
                        </h4>
                        <p className="text-theme-text-muted text-xs">
                          Creates a shift for each matching day in the selected range. Duplicates are skipped
                          automatically.
                          {isAutomatic &&
                            ' You only need this for dates further out than automatic generation reaches.'}
                        </p>
                        <div className="form-grid-2">
                          <div>
                            <label
                              className="text-theme-text-secondary mb-1 block text-xs font-medium"
                              htmlFor={`pattern-generate-start-${pattern.id}`}
                            >
                              Start Date *
                            </label>
                            <input
                              id={`pattern-generate-start-${pattern.id}`}
                              type="date"
                              value={generateForm.start_date}
                              onChange={(e) =>
                                setGenerateForm((p) => ({
                                  ...p,
                                  start_date: e.target.value,
                                }))
                              }
                              className={inputCls}
                            />
                          </div>
                          <div>
                            <label
                              className="text-theme-text-secondary mb-1 block text-xs font-medium"
                              htmlFor={`pattern-generate-end-${pattern.id}`}
                            >
                              End Date *
                            </label>
                            <input
                              id={`pattern-generate-end-${pattern.id}`}
                              type="date"
                              value={generateForm.end_date}
                              onChange={(e) =>
                                setGenerateForm((p) => ({
                                  ...p,
                                  end_date: e.target.value,
                                }))
                              }
                              className={inputCls}
                            />
                          </div>
                        </div>
                        <div className="flex items-center justify-end gap-2">
                          <button
                            onClick={() => setGeneratingFor(null)}
                            className="text-theme-text-secondary px-3 py-1.5 text-sm"
                          >
                            Cancel
                          </button>
                          <button
                            onClick={() => {
                              void handleGenerate(pattern.id);
                            }}
                            disabled={generating || !canGenerate}
                            className="flex items-center gap-1.5 rounded-lg bg-emerald-700 px-4 py-2 text-sm text-white hover:bg-emerald-800 disabled:opacity-50"
                          >
                            {generating ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <Play className="h-3.5 w-3.5" />
                            )}
                            Generate
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="action-bar">
                        <button
                          onClick={() => {
                            setGeneratingFor(pattern.id);
                            setGenerateForm({ start_date: '', end_date: '' });
                          }}
                          disabled={!canGenerate}
                          className={`flex items-center gap-1.5 px-3 py-2 text-sm disabled:opacity-50 ${
                            isAutomatic
                              ? 'btn-secondary'
                              : 'touch:min-h-11 rounded-lg bg-emerald-800 text-white transition-colors hover:bg-emerald-900'
                          }`}
                        >
                          <Play className="h-3.5 w-3.5" /> Generate Shifts
                        </button>
                        <button
                          onClick={() => {
                            void handleTogglePattern(pattern);
                          }}
                          disabled={togglingId === pattern.id}
                          className="btn-secondary flex items-center gap-1.5 px-3 py-2 text-sm disabled:opacity-50"
                          aria-label={`${pattern.is_active ? 'Pause' : 'Resume'} ${pattern.name}`}
                        >
                          {pattern.is_active ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                          {pattern.is_active ? 'Pause' : 'Resume'}
                        </button>
                        <button
                          onClick={() => setEditingPattern(pattern)}
                          className="btn-secondary flex items-center gap-1.5 px-3 py-2 text-sm"
                          aria-label={`Edit ${pattern.name}`}
                        >
                          <Edit2 className="h-3.5 w-3.5" aria-hidden="true" /> Edit
                        </button>
                        <div className="flex-1" />
                        {confirmingDelete === pattern.id ? (
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-xs text-red-500">
                              Delete pattern? Existing shifts will not be removed.
                            </span>
                            <button
                              onClick={() => {
                                void handleDelete(pattern.id);
                              }}
                              className="btn-primary rounded-md px-2.5 py-1.5 text-xs"
                              aria-label="Confirm delete"
                            >
                              Yes, delete
                            </button>
                            <button
                              onClick={() => setConfirmingDelete(null)}
                              className="text-theme-text-muted hover:text-theme-text-primary px-2.5 py-1.5 text-xs"
                              aria-label="Cancel delete"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <button
                            onClick={() => setConfirmingDelete(pattern.id)}
                            className="touch:min-h-11 flex items-center gap-1.5 rounded-lg border border-red-500/30 px-3 py-2 text-sm text-red-900 transition-colors hover:bg-red-500/10 dark:text-red-300"
                          >
                            <Trash2 className="h-3.5 w-3.5" /> Delete
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {editingPattern && (
        <Suspense fallback={null}>
          <PatternFormModal
            isOpen
            onClose={() => setEditingPattern(null)}
            onSubmit={handleUpdatePattern}
            initialData={editingForm}
            title="Edit Pattern"
            templates={templates}
          />
        </Suspense>
      )}
    </div>
  );
};

export default PatternsTab;
