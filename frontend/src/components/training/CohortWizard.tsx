/**
 * Cohort Wizard
 *
 * Turns a course syllabus into a running class schedule: pick the course, set a
 * start date and meeting rules, review (and edit) every computed date, choose
 * the roster, and generate.
 *
 * The preview step is the point of the whole wizard. Generating a recruit
 * school drops fifteen events onto the department calendar and RSVPs the whole
 * roster to each; the officer sees exactly what will happen — including dates
 * that had to move around a weekend or holiday, and any room double-booking —
 * before anything is created.
 *
 * Rooms are chosen per cohort, with a per-class override on the preview step:
 * recruit schools move rooms (the burn tower for live fire, the hall for
 * lectures). The backend resolves each class's room — the officer's pick, else
 * the syllabus row's own room, else the cohort's — and conflict-checks that
 * room, so the preview shows the room and clash the generated class will have.
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import toast from 'react-hot-toast';
import { AlertTriangle, CalendarPlus, ChevronLeft, ChevronRight, Search, Users } from 'lucide-react';
import { ProgressSteps } from '../ux/ProgressSteps';
import { Skeleton } from '../ux/Skeleton';
import DateTimeQuarterHour from '../ux/DateTimeQuarterHour';
import { courseCohortService, locationsService, trainingService, userService } from '../../services/api';
import type { Location } from '../../services/api';
import { useTimezone } from '../../hooks/useTimezone';
import {
  formatCalendarDate,
  formatDate,
  formatForDateTimeInput,
  formatShortDateTime,
  getTodayLocalDate,
  localToUTC,
} from '../../utils/dateFormatting';
import { DateRollPolicy, MEETING_WEEKDAYS, isActiveAccount } from '../../constants/enums';
import { getErrorMessage } from '../../utils/errorHandling';
import type {
  CohortClassOverride,
  CohortSchedulePreviewResponse,
  CourseCohortDetail,
  PreviewClass,
  TrainingCourse,
} from '../../types/training';
import type { User } from '../../types/user';
import { formatMemberName, memberNumberTag } from '../../utils/memberName';

interface CohortWizardProps {
  onComplete: (cohort: CourseCohortDetail) => void;
  onCancel: () => void;
  /** Pre-select a course (e.g. launched from the course library). */
  initialCourseId?: string;
}

const STEPS = [
  { label: 'Course', description: 'Which program' },
  { label: 'Schedule', description: 'Start date & pattern' },
  { label: 'Preview', description: 'Check the dates' },
  { label: 'Roster', description: 'Who attends' },
  { label: 'Generate', description: 'Confirm' },
];

/** Per-class edits keyed by syllabus class id. `location` is a room id; absent means the default. */
type Overrides = Record<
  string,
  { start?: string | undefined; end?: string | undefined; skip?: boolean; location?: string | undefined }
>;

const MIN_DURATION = 1;
const MAX_DURATION = 1440;

const LOCATION_SOURCE_LABEL: Record<'class' | 'syllabus' | 'cohort', string> = {
  class: 'chosen for this class',
  syllabus: 'from the syllabus',
  cohort: "the cohort's room",
};

const classes = (count: number): string => `${count} class${count === 1 ? '' : 'es'}`;

/** The edits the backend needs, for the preview and for generation alike. */
const toClassOverrides = (overrides: Overrides): CohortClassOverride[] =>
  Object.entries(overrides)
    .filter(([, value]) => value.skip || value.start || value.location)
    .map(([classId, value]) => ({
      course_class_id: classId,
      skip: value.skip ?? false,
      scheduled_start: value.start || undefined,
      scheduled_end: value.end || undefined,
      location_id: value.location || undefined,
    }));

export const CohortWizard: React.FC<CohortWizardProps> = ({ onComplete, onCancel, initialCourseId }) => {
  const tz = useTimezone();

  const [step, setStep] = useState(0);
  const [courses, setCourses] = useState<TrainingCourse[]>([]);
  const [members, setMembers] = useState<User[]>([]);
  const [locations, setLocations] = useState<Location[]>([]);
  const [loading, setLoading] = useState(true);
  const [previewing, setPreviewing] = useState(false);
  const [generating, setGenerating] = useState(false);

  // Step 1 — course
  const [courseId, setCourseId] = useState(initialCourseId ?? '');
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [description, setDescription] = useState('');
  const [notes, setNotes] = useState('');

  // Step 2 — schedule
  const [startDate, setStartDate] = useState(getTodayLocalDate(tz));
  const [meetingDays, setMeetingDays] = useState<number[]>([]);
  const [defaultStartTime, setDefaultStartTime] = useState('');
  // Kept as typed so a half-entered value is not coerced while the officer types.
  const [defaultDuration, setDefaultDuration] = useState('');
  const [rollPolicy, setRollPolicy] = useState<DateRollPolicy>(DateRollPolicy.NONE);
  const [blackoutDates, setBlackoutDates] = useState<string[]>([]);
  const [cohortLocationId, setCohortLocationId] = useState('');

  // Step 3 — preview
  const [preview, setPreview] = useState<CohortSchedulePreviewResponse | null>(null);
  const [overrides, setOverrides] = useState<Overrides>({});

  // Step 4 — roster
  const [memberSearch, setMemberSearch] = useState('');
  const [selectedMembers, setSelectedMembers] = useState<string[]>([]);

  // Step 5 — pipeline and event behaviour. Both switches start at the
  // schema's defaults (CourseCohortBase), so an officer who never touches them
  // gets what the API gave before the wizard offered them.
  const [generateProgram, setGenerateProgram] = useState(true);
  const [requiresRsvp, setRequiresRsvp] = useState(true);
  const [autoCreateRecords, setAutoCreateRecords] = useState(true);

  // Blank means "use each class's own length"; the bounds are the schema's
  // (CohortScheduleConfig.default_duration_minutes, ge=1 le=1440).
  const durationMinutes = defaultDuration.trim() === '' ? undefined : Number(defaultDuration);
  const durationInvalid =
    durationMinutes !== undefined &&
    (!Number.isInteger(durationMinutes) || durationMinutes < MIN_DURATION || durationMinutes > MAX_DURATION);

  const selectedCourse = courses.find((c) => c.id === courseId);

  useEffect(() => {
    const load = async () => {
      setLoading(true);
      try {
        const [courseList, memberList, locationList] = await Promise.all([
          // Only courses a cohort can be generated from; one with an empty
          // syllabus would fail at the preview (W27-4).
          trainingService.getCourses(true, { withClasses: true }),
          userService.getUsers(),
          // A room is optional; a failed location list must not stop the
          // officer generating a cohort without one.
          locationsService.getLocations({ is_active: true }).catch(() => [] as Location[]),
        ]);
        setCourses(courseList);
        // Only current members can be enrolled; imported former members are not.
        setMembers(memberList.filter((m) => isActiveAccount(m.status)));
        setLocations(locationList);
      } catch (err: unknown) {
        toast.error(getErrorMessage(err, 'Failed to load courses'));
      } finally {
        setLoading(false);
      }
    };
    void load();
  }, []);

  // Default the cohort name off the course, e.g. "Recruit School — Fall 2026".
  useEffect(() => {
    if (selectedCourse && !name) {
      setName(`${selectedCourse.name} — ${getTodayLocalDate(tz).slice(0, 4)}`);
    }
    // Only seed the name when the course changes; never fight the officer's typing.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [courseId]);

  /**
   * Build the schedule. Leaving the schedule step starts from a clean slate
   * (`kept` is empty); a recalculation on the preview step keeps the officer's
   * edits and sends them, so each class is checked in the room and at the
   * time it will actually have.
   */
  const runPreview = useCallback(
    async (kept: Overrides = {}, skippedDays: string[] = blackoutDates) => {
      if (!courseId) return;
      setPreviewing(true);
      try {
        const classOverrides = toClassOverrides(kept);
        const result = await courseCohortService.previewSchedule({
          course_id: courseId,
          start_date: startDate,
          meeting_days: meetingDays.length > 0 ? meetingDays : undefined,
          default_start_time: defaultStartTime || undefined,
          default_duration_minutes: durationMinutes,
          date_roll_policy: rollPolicy,
          blackout_dates: skippedDays.length > 0 ? skippedDays : undefined,
          location_id: cohortLocationId || undefined,
          classes: classOverrides.length > 0 ? classOverrides : undefined,
        });
        setPreview(result);
        setOverrides(kept);
        setBlackoutDates(skippedDays);
      } catch (err: unknown) {
        toast.error(getErrorMessage(err, 'Could not build the schedule'));
        setPreview(null);
      } finally {
        setPreviewing(false);
      }
    },
    [courseId, startDate, meetingDays, defaultStartTime, durationMinutes, rollPolicy, blackoutDates, cohortLocationId]
  );

  const changeClassLocation = (classId: string, locationId: string) => {
    const next: Overrides = {
      ...overrides,
      [classId]: { ...overrides[classId], location: locationId || undefined },
    };
    // Re-check straight away: a room picked here is only worth picking if the
    // officer sees whether it is free.
    void runPreview(next);
  };

  const suggestedBlackouts = preview?.suggested_blackout_dates ?? [];

  const filteredMembers = useMemo(() => {
    const query = memberSearch.trim().toLowerCase();
    if (!query) return members;
    return members.filter((m) =>
      `${m.first_name ?? ''} ${m.preferred_name ?? ''} ${m.last_name ?? ''} ${m.email ?? ''} ${memberNumberTag(m)}`
        .toLowerCase()
        .includes(query)
    );
  }, [members, memberSearch]);

  const includedClasses = useMemo(
    () => (preview?.classes ?? []).filter((c) => !overrides[c.course_class_id]?.skip),
    [preview, overrides]
  );

  const effectiveStart = (item: PreviewClass): string => overrides[item.course_class_id]?.start ?? item.scheduled_start;

  // By date, not syllabus order: moving one class can put it before the first
  // or after the last.
  const includedStarts = includedClasses
    .map(effectiveStart)
    .sort((a, b) => new Date(a).getTime() - new Date(b).getTime());
  const firstStart = includedStarts[0];
  const lastStart = includedStarts[includedStarts.length - 1];

  const handleAdvance = async () => {
    if (step === 0) {
      if (!courseId) {
        toast.error('Pick a course');
        return;
      }
      if (!name.trim()) {
        toast.error('Give this cohort a name');
        return;
      }
    }
    if (step === 1) {
      if (!startDate) {
        toast.error('Pick a start date');
        return;
      }
      if (durationInvalid) {
        toast.error(`Default class length must be a whole number between ${MIN_DURATION} and ${MAX_DURATION} minutes`);
        return;
      }
      await runPreview();
    }
    if (step === 2 && includedClasses.length === 0) {
      toast.error('At least one class must be included');
      return;
    }
    setStep((s) => Math.min(s + 1, STEPS.length - 1));
  };

  const handleGenerate = async () => {
    if (!preview) return;
    setGenerating(true);
    try {
      const classOverrides = toClassOverrides(overrides);

      const cohort = await courseCohortService.createCohort({
        course_id: courseId,
        name: name.trim(),
        code: code.trim() || undefined,
        description: description.trim() || undefined,
        notes: notes.trim() || undefined,
        start_date: startDate,
        meeting_days: meetingDays.length > 0 ? meetingDays : undefined,
        default_start_time: defaultStartTime || undefined,
        default_duration_minutes: durationMinutes,
        requires_rsvp: requiresRsvp,
        auto_create_records: autoCreateRecords,
        date_roll_policy: rollPolicy,
        blackout_dates: blackoutDates.length > 0 ? blackoutDates : undefined,
        location_id: cohortLocationId || undefined,
        generate_program: generateProgram && !selectedCourse?.program_id,
        program_id: selectedCourse?.program_id || undefined,
        classes: classOverrides.length > 0 ? classOverrides : undefined,
        member_user_ids: selectedMembers.length > 0 ? selectedMembers : undefined,
      });

      toast.success(`Generated ${classes(cohort.classes.length)}`);
      (cohort.warnings ?? []).forEach((warning) => toast.error(warning));
      onComplete(cohort);
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Could not generate the cohort'));
    } finally {
      setGenerating(false);
    }
  };

  const toggleMeetingDay = (day: number) => {
    setMeetingDays((current) =>
      current.includes(day) ? current.filter((d) => d !== day) : [...current, day].sort((a, b) => a - b)
    );
  };

  const toggleMember = (userId: string) => {
    setSelectedMembers((current) =>
      current.includes(userId) ? current.filter((id) => id !== userId) : [...current, userId]
    );
  };

  // Rebuilt at once: generation skips these days, so the dates on screen must
  // be the ones it will use.
  const toggleBlackout = (day: string) => {
    const next = blackoutDates.includes(day) ? blackoutDates.filter((d) => d !== day) : [...blackoutDates, day].sort();
    void runPreview(overrides, next);
  };

  if (loading) {
    return (
      <div className="space-y-3">
        <Skeleton className="h-12 w-full" />
        <Skeleton className="h-40 w-full" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <ProgressSteps steps={STEPS} currentStep={step} />

      {/* ── Step 1: course ─────────────────────────────────────── */}
      {step === 0 && (
        <div className="card space-y-4 p-5">
          <div>
            <label className="form-label" htmlFor="cohort-course">
              Course
            </label>
            <select
              id="cohort-course"
              value={courseId}
              onChange={(e) => setCourseId(e.target.value)}
              className="form-input"
            >
              <option value="">Select a course…</option>
              {courses.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                  {c.code ? ` (${c.code})` : ''}
                </option>
              ))}
            </select>
            <p className="text-theme-text-muted mt-1 text-xs">The course must already have classes on its syllabus.</p>
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div>
              <label className="form-label" htmlFor="cohort-name">
                Cohort name
              </label>
              <input
                id="cohort-name"
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Recruit School — Fall 2026"
                className="form-input"
              />
            </div>
            <div>
              <label className="form-label" htmlFor="cohort-code">
                Code <span className="text-theme-text-muted">(optional)</span>
              </label>
              <input
                spellCheck={false}
                id="cohort-code"
                type="text"
                value={code}
                onChange={(e) => setCode(e.target.value)}
                placeholder="RS-2026-F"
                maxLength={50}
                className="form-input"
              />
            </div>
          </div>

          <div>
            <label className="form-label" htmlFor="cohort-description">
              Description <span className="text-theme-text-muted">(optional)</span>
            </label>
            <textarea
              id="cohort-description"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              rows={2}
              className="form-input"
            />
          </div>

          <div>
            <label className="form-label" htmlFor="cohort-notes">
              Notes <span className="text-theme-text-muted">(optional)</span>
            </label>
            <textarea
              id="cohort-notes"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              rows={2}
              className="form-input"
            />
            <p className="text-theme-text-muted mt-1 text-xs">
              Shown to training officers only; members see the description.
            </p>
          </div>
        </div>
      )}

      {/* ── Step 2: schedule ───────────────────────────────────── */}
      {step === 1 && (
        <div className="card space-y-5 p-5">
          <div>
            <label className="form-label" htmlFor="cohort-start">
              Start date
            </label>
            <input
              id="cohort-start"
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              className="form-input md:max-w-xs"
            />
            <p className="text-theme-text-muted mt-1 text-xs">Every class is scheduled relative to this date.</p>
          </div>

          <div>
            <span className="form-label">
              Meeting days <span className="text-theme-text-muted">(optional)</span>
            </span>
            <div className="hscroll mt-1 flex gap-2">
              {MEETING_WEEKDAYS.map((day) => (
                <button
                  key={day.value}
                  type="button"
                  onClick={() => toggleMeetingDay(day.value)}
                  aria-pressed={meetingDays.includes(day.value)}
                  className={`mobile-touch-target rounded-lg border px-3 text-sm ${
                    meetingDays.includes(day.value)
                      ? 'border-red-500 bg-red-600/20 text-red-800 dark:text-red-400'
                      : 'border-theme-surface-border bg-theme-surface-secondary text-theme-text-muted'
                  }`}
                >
                  {day.short}
                </button>
              ))}
            </div>
            <p className="text-theme-text-muted mt-1 text-xs">Used by the &ldquo;next meeting day&rdquo; rule below.</p>
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div>
              <label className="form-label" htmlFor="cohort-policy">
                When a class lands on a skipped day
              </label>
              <select
                id="cohort-policy"
                value={rollPolicy}
                onChange={(e) => setRollPolicy(e.target.value as DateRollPolicy)}
                className="form-input"
              >
                <option value={DateRollPolicy.NONE}>Keep the computed date</option>
                <option value={DateRollPolicy.NEXT_BUSINESS_DAY}>Move weekends to the next weekday</option>
                <option value={DateRollPolicy.NEXT_MEETING_DAY}>Move to the next meeting day</option>
              </select>
            </div>
            <div>
              <label className="form-label" htmlFor="cohort-time">
                Default start time <span className="text-theme-text-muted">(optional)</span>
              </label>
              <input
                id="cohort-time"
                type="time"
                step={900}
                value={defaultStartTime}
                onChange={(e) => setDefaultStartTime(e.target.value)}
                className="form-input"
              />
              <p className="text-theme-text-muted mt-1 text-xs">Only used for classes with no time of their own.</p>
            </div>
            <div>
              <label className="form-label" htmlFor="cohort-duration">
                Default class length (minutes) <span className="text-theme-text-muted">(optional)</span>
              </label>
              <input
                id="cohort-duration"
                type="number"
                inputMode="numeric"
                min={MIN_DURATION}
                max={MAX_DURATION}
                step={1}
                value={defaultDuration}
                onChange={(e) => setDefaultDuration(e.target.value)}
                aria-invalid={durationInvalid}
                aria-describedby="cohort-duration-help"
                className="form-input md:max-w-xs"
              />
              <p
                id="cohort-duration-help"
                className={`mt-1 text-xs ${durationInvalid ? 'text-red-700 dark:text-red-400' : 'text-theme-text-muted'}`}
              >
                {durationInvalid
                  ? `Enter a whole number between ${MIN_DURATION} and ${MAX_DURATION} minutes.`
                  : 'Only used for classes with no length of their own.'}
              </p>
            </div>
          </div>

          <div>
            <label className="form-label" htmlFor="cohort-location">
              Room <span className="text-theme-text-muted">(optional)</span>
            </label>
            <select
              id="cohort-location"
              value={cohortLocationId}
              onChange={(e) => setCohortLocationId(e.target.value)}
              className="form-input md:max-w-md"
            >
              <option value="">No room booked</option>
              {locations.map((loc) => (
                <option key={loc.id} value={loc.id}>
                  {loc.name}
                </option>
              ))}
            </select>
            <p className="text-theme-text-muted mt-1 text-xs">
              Booked for every class that has no room of its own on the syllabus. You can change the room for a single
              class on the next step.
            </p>
          </div>
        </div>
      )}

      {/* ── Step 3: preview ────────────────────────────────────── */}
      {step === 2 && (
        <div className="space-y-4">
          {previewing ? (
            <Skeleton className="h-64 w-full" />
          ) : !preview ? (
            <div className="alert-warning">
              Could not build a schedule. Go back and check the course has classes on its syllabus.
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-theme-text-muted text-sm">
                  {classes(includedClasses.length)}
                  {firstStart ? ` from ${formatDate(firstStart, tz)}` : ''}. Times shown in {tz}.
                </p>
                <button
                  type="button"
                  onClick={() => void runPreview(overrides)}
                  className="btn-icon border-theme-surface-border border px-3 text-sm"
                >
                  Recalculate
                </button>
              </div>

              {suggestedBlackouts.length > 0 && (
                <div className="card-secondary space-y-2 p-4">
                  <p className="text-theme-text-primary text-sm font-medium">Holidays in this range</p>
                  <p className="text-theme-text-muted text-xs">
                    Select any the department does not train on. Classes that fall on one move to the next open day.
                  </p>
                  <div className="hscroll flex gap-2">
                    {suggestedBlackouts.map((day) => (
                      <button
                        key={day}
                        type="button"
                        onClick={() => toggleBlackout(day)}
                        aria-pressed={blackoutDates.includes(day)}
                        className={`mobile-touch-target rounded-lg border px-3 text-xs whitespace-nowrap ${
                          blackoutDates.includes(day)
                            ? 'border-red-500 bg-red-600/20 text-red-800 dark:text-red-400'
                            : 'border-theme-surface-border bg-theme-surface-secondary text-theme-text-muted'
                        }`}
                      >
                        {/* A suggested blackout is a bare "YYYY-MM-DD"
                            holiday, not an instant. Run through the
                            timezone-aware formatter it was parsed as UTC
                            midnight and rendered a day early for anyone west
                            of UTC — Veterans Day offered as 11/10. */}
                        {formatCalendarDate(day)}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <ul className="space-y-2">
                {preview.classes.map((item) => {
                  const override = overrides[item.course_class_id];
                  const skipped = override?.skip ?? false;
                  return (
                    <li key={item.course_class_id} className={`card-secondary p-3 ${skipped ? 'opacity-50' : ''}`}>
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <span className="bg-theme-surface flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold">
                              {item.sequence}
                            </span>
                            <span className="text-theme-text-primary font-medium">{item.title}</span>
                            {item.section_name && <span className="badge">{item.section_name}</span>}
                          </div>
                          <p className="text-theme-text-secondary mt-1 text-sm">
                            {formatShortDateTime(effectiveStart(item), tz)}
                          </p>
                          <p className="text-theme-text-muted mt-0.5 text-xs">
                            {item.location_name
                              ? `${item.location_name} — ${LOCATION_SOURCE_LABEL[item.location_source ?? 'cohort']}`
                              : 'No room booked'}
                          </p>
                          {item.warnings.map((warning) => (
                            <p
                              key={warning}
                              className="mt-1 flex items-start gap-1 text-xs text-amber-700 dark:text-amber-400"
                            >
                              <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />
                              <span>{warning}</span>
                            </p>
                          ))}
                        </div>

                        <div className="flex flex-col items-end gap-2">
                          <DateTimeQuarterHour
                            value={formatForDateTimeInput(effectiveStart(item), tz)}
                            onChange={(value: string) => {
                              const utcStart = localToUTC(value, tz);
                              if (!utcStart) {
                                // Cleared: back to the date the schedule gave it.
                                setOverrides((current) => ({
                                  ...current,
                                  [item.course_class_id]: {
                                    ...current[item.course_class_id],
                                    start: undefined,
                                    end: undefined,
                                  },
                                }));
                                return;
                              }
                              const durationMs =
                                new Date(item.scheduled_end).getTime() - new Date(item.scheduled_start).getTime();
                              setOverrides((current) => ({
                                ...current,
                                [item.course_class_id]: {
                                  ...current[item.course_class_id],
                                  start: utcStart,
                                  end: new Date(new Date(utcStart).getTime() + durationMs).toISOString(),
                                },
                              }));
                            }}
                          />
                          {locations.length > 0 && (
                            <select
                              aria-label={`Room for ${item.title}`}
                              value={override?.location ?? ''}
                              onChange={(e) => changeClassLocation(item.course_class_id, e.target.value)}
                              disabled={skipped || previewing}
                              className="form-input-sm w-48"
                            >
                              <option value="">Default room</option>
                              {locations.map((loc) => (
                                <option key={loc.id} value={loc.id}>
                                  {loc.name}
                                </option>
                              ))}
                            </select>
                          )}
                          <label className="text-theme-text-muted flex items-center gap-2 text-xs">
                            <input
                              type="checkbox"
                              checked={skipped}
                              onChange={() =>
                                setOverrides((current) => ({
                                  ...current,
                                  [item.course_class_id]: {
                                    ...current[item.course_class_id],
                                    skip: !skipped,
                                  },
                                }))
                              }
                            />
                            <span>Skip this class</span>
                          </label>
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </>
          )}
        </div>
      )}

      {/* ── Step 4: roster ─────────────────────────────────────── */}
      {step === 3 && (
        <div className="card space-y-4 p-5">
          <div>
            <p className="text-theme-text-primary font-medium">Who is taking this course?</p>
            <p className="text-theme-text-muted text-sm">
              Selected members are enrolled in the pipeline and added to every class on their calendar. You can add more
              later.
            </p>
          </div>

          <div className="relative">
            <Search
              className="text-theme-text-muted absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2"
              aria-hidden="true"
            />
            <input
              type="text"
              value={memberSearch}
              onChange={(e) => setMemberSearch(e.target.value)}
              placeholder="Search members…"
              aria-label="Search members"
              className="form-input pl-10"
            />
          </div>

          <div className="max-h-80 space-y-1 overflow-y-auto">
            {filteredMembers.map((member) => (
              <label
                key={member.id}
                className="hover:bg-theme-surface-hover touch:py-3 flex cursor-pointer items-start gap-3 rounded-lg p-2"
              >
                <input
                  type="checkbox"
                  checked={selectedMembers.includes(member.id)}
                  onChange={() => toggleMember(member.id)}
                  className="mt-1"
                />
                <span className="text-theme-text-primary text-sm">{formatMemberName(member)}</span>
                <span className="text-theme-text-muted mt-0.5 min-w-0 text-xs break-all">
                  {member.email || memberNumberTag(member)}
                </span>
              </label>
            ))}
            {filteredMembers.length === 0 && (
              <p className="text-theme-text-muted p-3 text-sm">No members match that search.</p>
            )}
          </div>

          <p className="text-theme-text-secondary flex items-center gap-2 text-sm">
            <Users className="h-4 w-4" />
            {selectedMembers.length} selected
          </p>
        </div>
      )}

      {/* ── Step 5: confirm ────────────────────────────────────── */}
      {step === 4 && (
        <div className="card space-y-4 p-5">
          <h3 className="text-theme-text-primary font-semibold">Ready to generate</h3>

          <dl className="grid grid-cols-1 gap-3 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-theme-text-muted">Course</dt>
              <dd className="text-theme-text-primary">{selectedCourse?.name}</dd>
            </div>
            <div>
              <dt className="text-theme-text-muted">Cohort</dt>
              <dd className="text-theme-text-primary">{name}</dd>
            </div>
            <div>
              <dt className="text-theme-text-muted">Classes</dt>
              <dd className="text-theme-text-primary">{includedClasses.length}</dd>
            </div>
            <div>
              <dt className="text-theme-text-muted">Members</dt>
              <dd className="text-theme-text-primary">{selectedMembers.length}</dd>
            </div>
            <div>
              <dt className="text-theme-text-muted">Room</dt>
              <dd className="text-theme-text-primary">
                {locations.find((loc) => loc.id === cohortLocationId)?.name ?? 'No room booked'}
              </dd>
            </div>
            <div>
              <dt className="text-theme-text-muted">First class</dt>
              <dd className="text-theme-text-primary">{firstStart ? formatShortDateTime(firstStart, tz) : '—'}</dd>
            </div>
            <div>
              <dt className="text-theme-text-muted">Last class</dt>
              <dd className="text-theme-text-primary">{lastStart ? formatShortDateTime(lastStart, tz) : '—'}</dd>
            </div>
          </dl>

          {selectedCourse?.program_id ? (
            <p className="alert-info text-sm">Members will be enrolled in this course&rsquo;s existing pipeline.</p>
          ) : (
            <label className="flex items-start gap-3 text-sm">
              <input
                type="checkbox"
                checked={generateProgram}
                onChange={(e) => setGenerateProgram(e.target.checked)}
                className="mt-1"
              />
              <span>
                <span className="text-theme-text-primary font-medium">Build a matching pipeline</span>
                <span className="text-theme-text-muted block">
                  Creates a program whose phases mirror the syllabus sections, so attendance progresses each member
                  automatically.
                </span>
              </span>
            </label>
          )}

          <label className="flex items-start gap-3 text-sm">
            <input
              type="checkbox"
              checked={requiresRsvp}
              onChange={(e) => setRequiresRsvp(e.target.checked)}
              className="form-checkbox mt-1"
            />
            <span>
              <span className="text-theme-text-primary font-medium">Ask members to RSVP</span>
              <span className="text-theme-text-muted block">
                Each class event asks the roster to confirm attendance.
              </span>
            </span>
          </label>

          <label className="flex items-start gap-3 text-sm">
            <input
              type="checkbox"
              checked={autoCreateRecords}
              onChange={(e) => setAutoCreateRecords(e.target.checked)}
              className="form-checkbox mt-1"
            />
            <span>
              <span className="text-theme-text-primary font-medium">
                Start an in-progress training record when members check in
              </span>
              <span className="text-theme-text-muted block">
                Records are completed when attendance is finalized either way.
              </span>
            </span>
          </label>

          <p className="text-theme-text-muted text-sm">
            This creates {includedClasses.length} training event
            {includedClasses.length === 1 ? '' : 's'} on the department calendar.
          </p>
        </div>
      )}

      {/* ── Navigation ─────────────────────────────────────────── */}
      <div className="action-bar-safe flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={step === 0 ? onCancel : () => setStep((s) => s - 1)}
          className="btn-icon border-theme-surface-border flex items-center gap-1 border px-4"
        >
          <ChevronLeft className="h-4 w-4" />
          <span>{step === 0 ? 'Cancel' : 'Back'}</span>
        </button>

        {step < STEPS.length - 1 ? (
          <button
            type="button"
            onClick={() => void handleAdvance()}
            disabled={previewing}
            className="btn-primary flex items-center gap-1"
          >
            <span>{previewing ? 'Calculating…' : 'Next'}</span>
            <ChevronRight className="h-4 w-4" />
          </button>
        ) : (
          <button
            type="button"
            onClick={() => void handleGenerate()}
            disabled={generating}
            className="btn-primary flex items-center gap-2"
          >
            {generating ? (
              <span>Generating…</span>
            ) : (
              <>
                <CalendarPlus className="h-4 w-4" />
                <span>Generate {classes(includedClasses.length)}</span>
              </>
            )}
          </button>
        )}
      </div>
    </div>
  );
};

export default CohortWizard;
