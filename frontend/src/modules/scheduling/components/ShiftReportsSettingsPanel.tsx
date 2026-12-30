/**
 * Shift Reports Settings Panel
 *
 * Controls whether post-shift validation is enabled, whether officer reports
 * are required, and surfaces the training module's shift-review defaults (call
 * types, skills, tasks) so officers know what form they'll be filing.
 *
 * Settings are stored in org.settings under the "shift_reports" key.
 * Training defaults are read from the TrainingModuleConfig API.
 *
 * The sibling `checklist_timing` block under that same key is edited in
 * Inventory (Inventory Admin → Checklist Settings) and is deliberately not loaded or
 * saved here. The settings endpoint deep-merges, so sending only
 * `post_shift_validation` leaves it alone — sending the whole `shift_reports`
 * object from both screens is what would let whichever saved last revert the
 * other.
 */

import React, { useState, useEffect, useCallback } from 'react';
import {
  ChevronDown,
  ChevronUp,
  FileText,
  Loader2,
  GraduationCap,
  Clock,
  Plus,
  X,
  SlidersHorizontal,
  Truck,
  Star,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { Link } from 'react-router';
import { organizationService } from '../../../services/api';
import { trainingModuleConfigService } from '../../../services/trainingServices';
import { offersShiftSignoffs } from '../../../stores/practicalSkillsStore';
import { schedulingService } from '../services/api';
import { getErrorMessage } from '../../../utils/errorHandling';
import EditableTagList from './EditableTagList';
import TagChip from './TagChip';
import { tagChipKeys } from './tagChipKeys';
import {
  DEFAULT_COMPETENCY_LABELS,
  SAMPLE_SKILLS,
  SAMPLE_TASKS,
  SAMPLE_APPARATUS_SKILLS,
  SAMPLE_APPARATUS_TASKS,
} from '../constants/shiftReportConstants';
import type { ShiftReportSettings } from '../types/shiftSettings';
import type { TrainingModuleConfig } from '../../../types/training';

type SectionKey =
  | 'feature-toggles'
  | 'post-shift'
  | 'training-defaults'
  | 'apparatus-skills'
  | 'form-sections'
  | 'review-workflow'
  | 'rating-scale';

const SECTIONS: {
  key: SectionKey;
  label: string;
  icon: React.ElementType;
  description: string;
}[] = [
  {
    key: 'feature-toggles',
    label: "What's turned on",
    icon: SlidersHorizontal,
    description: 'Shift reports and training evaluations',
  },
  {
    key: 'post-shift',
    label: 'Filing & Validation',
    icon: FileText,
    description: 'Who files reports, and officer review after a shift',
  },
  {
    key: 'training-defaults',
    label: 'Feedback Defaults',
    icon: GraduationCap,
    description: 'Call types, skills, and tasks',
  },
  {
    key: 'apparatus-skills',
    label: 'Apparatus Skills',
    icon: Truck,
    description: 'Skills & tasks per apparatus type',
  },
  {
    key: 'form-sections',
    label: 'Form Sections',
    icon: SlidersHorizontal,
    description: 'Which fields the report form shows',
  },
  {
    key: 'review-workflow',
    label: 'Review Workflow',
    icon: Clock,
    description: 'Report approval requirements',
  },
  {
    key: 'rating-scale',
    label: 'Rating Scale',
    icon: Star,
    description: 'Rating levels and display style',
  },
];

// ─── Defaults ──────────────────────────────────────────────────────────────

const DEFAULT_SETTINGS: ShiftReportSettings = {
  authorship: 'any_officer',
  post_shift_validation: {
    enabled: true,
    require_officer_report: false,
    validation_window_hours: 2,
  },
};

function useAsyncSave(): [(fn: () => Promise<void>, successMsg: string, errorMsg: string) => Promise<void>, boolean] {
  const [isSaving, setIsSaving] = useState(false);
  const run = useCallback(async (fn: () => Promise<void>, successMsg: string, errorMsg: string) => {
    setIsSaving(true);
    try {
      await fn();
      toast.success(successMsg);
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, errorMsg));
    } finally {
      setIsSaving(false);
    }
  }, []);
  return [run, isSaving];
}

const checkboxClass = 'form-checkbox';

/** A report's rating is stored on a 1 to 5 scale, so a sixth level could be named but never chosen. */
const MAX_RATING_LEVELS = 5;

// ─── Component ─────────────────────────────────────────────────────────────

export const ShiftReportsSettingsPanel: React.FC = () => {
  const [activeSection, setActiveSection] = useState<SectionKey>('feature-toggles');
  const [settings, setSettings] = useState<ShiftReportSettings>(DEFAULT_SETTINGS);
  const [loading, setLoading] = useState(true);
  // Saving over settings that never loaded would replace the department's own
  // with this screen's defaults, so nothing is offered until they have.
  const [settingsFailed, setSettingsFailed] = useState(false);
  const [trainingFailed, setTrainingFailed] = useState(false);
  const [windowHours, setWindowHours] = useState('');

  const [trainingConfig, setTrainingConfig] = useState<TrainingModuleConfig | null>(null);
  const [loadingTraining, setLoadingTraining] = useState(true);

  const [runSaveSettings, saving] = useAsyncSave();
  const [runSaveTraining, savingTraining] = useAsyncSave();
  const [runSaveAppType, savingAppType] = useAsyncSave();
  const [runSaveRating, savingRating] = useAsyncSave();
  const [skillEvalNames, setSkillEvalNames] = useState<Set<string>>(new Set());

  // Editable lists for training defaults
  const [skills, setSkills] = useState<string[]>([]);
  const [tasks, setTasks] = useState<string[]>([]);

  // New-item inputs
  const [newSkill, setNewSkill] = useState('');
  const [newTask, setNewTask] = useState('');

  // Per-apparatus-type mapping
  const [apparatusTypes, setApparatusTypes] = useState<string[]>([]);
  const [selectedAppType, setSelectedAppType] = useState('');
  const [appTypeSkills, setAppTypeSkills] = useState<Record<string, string[]>>({});
  const [appTypeTasks, setAppTypeTasks] = useState<Record<string, string[]>>({});
  // Rating scale editor
  const [ratingLabels, setRatingLabels] = useState<Record<string, string>>({});

  // ── Load settings ──

  const loadSettings = useCallback(async () => {
    setLoading(true);
    setSettingsFailed(false);
    try {
      const orgSettings = await organizationService.getSettings();
      const obj = orgSettings as Record<string, unknown>;
      const saved = obj.shift_reports as Partial<ShiftReportSettings> | undefined;
      const validation = { ...DEFAULT_SETTINGS.post_shift_validation, ...saved?.post_shift_validation };
      setSettings({
        authorship: saved?.authorship === 'shift_officer' ? 'shift_officer' : 'any_officer',
        post_shift_validation: validation,
      });
      setWindowHours(String(validation.validation_window_hours));
    } catch {
      setSettingsFailed(true);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSettings();
  }, [loadSettings]);

  const loadTrainingConfig = useCallback(async () => {
    setLoadingTraining(true);
    setTrainingFailed(false);
    try {
      const config = await trainingModuleConfigService.getConfig();
      setTrainingConfig(config);
      setSkills(config.shift_review_default_skills?.length ? config.shift_review_default_skills : SAMPLE_SKILLS);
      setTasks(config.shift_review_default_tasks?.length ? config.shift_review_default_tasks : SAMPLE_TASKS);
      setAppTypeSkills(
        config.apparatus_type_skills && Object.keys(config.apparatus_type_skills).length > 0
          ? config.apparatus_type_skills
          : SAMPLE_APPARATUS_SKILLS
      );
      setAppTypeTasks(
        config.apparatus_type_tasks && Object.keys(config.apparatus_type_tasks).length > 0
          ? config.apparatus_type_tasks
          : SAMPLE_APPARATUS_TASKS
      );
      // The names reports use until the department chooses its own.
      setRatingLabels(config.rating_scale_labels ?? DEFAULT_COMPETENCY_LABELS);
    } catch {
      setTrainingFailed(true);
    } finally {
      setLoadingTraining(false);
    }
  }, []);

  useEffect(() => {
    void loadTrainingConfig();
  }, [loadTrainingConfig]);

  useEffect(() => {
    trainingModuleConfigService
      .getSkillNames()
      .then((names) => {
        setSkillEvalNames(new Set(names.map((n) => n.name.toLowerCase())));
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    schedulingService
      .getApparatusOptions()
      .then(({ options }) => {
        const fromApi = options.map((a) => a.apparatus_type);
        const sampleTypes = Object.keys(SAMPLE_APPARATUS_SKILLS);
        const merged = [...new Set([...fromApi, ...sampleTypes])];
        merged.sort();
        setApparatusTypes(merged);
        if (merged.length > 0) {
          setSelectedAppType((prev) => prev || (merged[0] ?? ''));
        }
      })
      .catch(() => {
        const fallback = Object.keys(SAMPLE_APPARATUS_SKILLS).sort();
        setApparatusTypes(fallback);
        if (fallback.length > 0) {
          setSelectedAppType((prev) => prev || (fallback[0] ?? ''));
        }
      });
  }, []);

  // ── Save handlers ──

  const saveSettings = useCallback(
    async (updated: ShiftReportSettings) => {
      await runSaveSettings(
        async () => {
          await organizationService.updateSettings({ shift_reports: updated });
          setSettings(updated);
        },
        'Shift report settings saved',
        'Failed to save settings'
      );
    },
    [runSaveSettings]
  );

  const saveTrainingDefaults = useCallback(async () => {
    await runSaveTraining(
      async () => {
        const result = await trainingModuleConfigService.updateConfig({
          shift_review_default_skills: skills,
          shift_review_default_tasks: tasks,
        });
        setTrainingConfig(result);
      },
      'Training feedback defaults saved',
      'Failed to save training defaults'
    );
  }, [skills, tasks, runSaveTraining]);

  const saveAppTypeMapping = useCallback(
    async (updatedSkills: Record<string, string[]>, updatedTasks: Record<string, string[]>) => {
      await runSaveAppType(
        async () => {
          const result = await trainingModuleConfigService.updateConfig({
            apparatus_type_skills: updatedSkills,
            apparatus_type_tasks: updatedTasks,
          });
          setTrainingConfig(result);
        },
        'Apparatus skills/tasks saved',
        'Failed to save'
      );
    },
    [runSaveAppType]
  );

  // ── Post-shift validation helpers ──

  const updateValidation = useCallback(
    (field: keyof ShiftReportSettings['post_shift_validation'], value: boolean | number) => {
      const updated: ShiftReportSettings = {
        ...settings,
        post_shift_validation: { ...settings.post_shift_validation, [field]: value },
      };
      void saveSettings(updated);
    },
    [settings, saveSettings]
  );

  // ── Tag-list helpers ──

  const addItem = useCallback(
    (
      list: string[],
      setList: React.Dispatch<React.SetStateAction<string[]>>,
      item: string,
      setInput: React.Dispatch<React.SetStateAction<string>>
    ) => {
      const trimmed = item.trim();
      if (!trimmed || list.includes(trimmed)) return;
      setList((prev) => [...prev, trimmed]);
      setInput('');
    },
    []
  );

  const removeItem = useCallback(
    (list: string[], setList: React.Dispatch<React.SetStateAction<string[]>>, index: number) => {
      setList(list.filter((_, i) => i !== index));
    },
    []
  );

  const moveItem = useCallback(
    (list: string[], setList: React.Dispatch<React.SetStateAction<string[]>>, index: number, direction: -1 | 1) => {
      const target = index + direction;
      if (target < 0 || target >= list.length) return;
      const updated = [...list];
      const temp = updated[index] ?? '';
      updated[index] = updated[target] ?? '';
      updated[target] = temp;
      setList(updated);
    },
    []
  );

  const trainingDirty =
    trainingConfig &&
    (JSON.stringify(skills) !== JSON.stringify(trainingConfig.shift_review_default_skills ?? []) ||
      JSON.stringify(tasks) !== JSON.stringify(trainingConfig.shift_review_default_tasks ?? []));

  // ── Render ──

  if (loading) {
    return (
      <div className="flex items-center justify-center py-12" role="status" aria-live="polite">
        <Loader2 className="text-theme-text-muted h-5 w-5 animate-spin" />
        <span className="text-theme-text-muted ml-2 text-sm">Loading settings...</span>
      </div>
    );
  }

  const loadFailed = (retry: () => Promise<void>) => (
    <div className="alert-danger flex flex-wrap items-center justify-between gap-3" role="alert">
      <p>These settings could not be loaded, so they are not shown here.</p>
      <button type="button" className="btn-secondary btn-sm" onClick={() => void retry()}>
        Try again
      </button>
    </div>
  );

  // Under Skills Testing the skill lists in Feedback Defaults and Apparatus
  // Skills feed a form section that is switched off. They stay editable, so a
  // department that switches back keeps its lists, but they say so rather
  // than looking like settings that take effect.
  const skillsOff = trainingConfig ? !offersShiftSignoffs(trainingConfig.practical_skills_method ?? null) : false;

  const renderSection = () => {
    if (activeSection === 'post-shift') {
      if (settingsFailed) return loadFailed(loadSettings);
    } else if (trainingFailed) {
      return loadFailed(loadTrainingConfig);
    }
    switch (activeSection) {
      case 'feature-toggles':
        return (
          <div>
            <p className="text-theme-text-muted mb-4 text-sm">
              Turn shift reports on or off, and choose what they include.
            </p>
            {loadingTraining ? (
              <div className="flex items-center justify-center py-6" role="status" aria-live="polite">
                <Loader2 className="text-theme-text-muted h-5 w-5 animate-spin" />
                <span className="text-theme-text-muted ml-2 text-sm">Loading config...</span>
              </div>
            ) : !trainingConfig ? (
              <p className="text-theme-text-muted text-sm italic">Configuration is not available.</p>
            ) : (
              <div className="space-y-4">
                <label className="mobile-touch-row cursor-pointer gap-3">
                  <input
                    type="checkbox"
                    checked={trainingConfig.shift_reports_enabled ?? true}
                    onChange={(e) => {
                      const checked = e.target.checked;
                      void runSaveTraining(
                        async () => {
                          const result = await trainingModuleConfigService.updateConfig({
                            shift_reports_enabled: checked,
                          });
                          setTrainingConfig(result);
                        },
                        `Shift reports ${checked ? 'enabled' : 'disabled'}`,
                        'Failed to update'
                      );
                    }}
                    disabled={savingTraining}
                    className={checkboxClass}
                  />
                  <div>
                    <span className="text-theme-text-primary text-sm font-medium">Enable Shift Reports</span>
                    <p className="text-theme-text-muted text-xs">
                      Officers can file end-of-shift reports for crew members, and every crew member gets hours and call
                      credit. Turning this off hides the Shift Reports tab.
                    </p>
                  </div>
                </label>
                <label
                  className={`mobile-touch-row cursor-pointer gap-3 ${!(trainingConfig.shift_reports_enabled ?? true) ? 'pointer-events-none opacity-50' : ''}`}
                >
                  <input
                    type="checkbox"
                    checked={trainingConfig.shift_reports_include_training ?? true}
                    onChange={(e) => {
                      const checked = e.target.checked;
                      void runSaveTraining(
                        async () => {
                          const result = await trainingModuleConfigService.updateConfig({
                            shift_reports_include_training: checked,
                          });
                          setTrainingConfig(result);
                        },
                        `Training evaluations ${checked ? 'included' : 'excluded'} from shift reports`,
                        'Failed to update'
                      );
                    }}
                    disabled={savingTraining || !(trainingConfig.shift_reports_enabled ?? true)}
                    className={checkboxClass}
                  />
                  <div>
                    <span className="text-theme-text-primary text-sm font-medium">Include Training Evaluations</span>
                    <p className="text-theme-text-muted text-xs">
                      Trainees enrolled in a training program get a fuller evaluation section (performance rating,
                      skills, tasks, strengths and improvements). Requires the Training module.
                    </p>
                  </div>
                </label>
              </div>
            )}
          </div>
        );
      case 'post-shift':
        return (
          <div>
            <p className="text-theme-text-muted mb-4 text-sm">
              Who files a shift&apos;s completion reports, and whether the shift officer is prompted to validate
              attendance, hours and call counts before the shift is finalized.
            </p>

            <div className="space-y-4">
              <label className="mobile-touch-row cursor-pointer gap-3">
                <input
                  type="checkbox"
                  checked={settings.authorship === 'shift_officer'}
                  onChange={(e) => {
                    const updated: ShiftReportSettings = {
                      ...settings,
                      authorship: e.target.checked ? 'shift_officer' : 'any_officer',
                    };
                    void saveSettings(updated);
                  }}
                  disabled={saving}
                  className={checkboxClass}
                />
                <div>
                  <span className="text-theme-text-primary text-sm font-medium">
                    Reports are filed by the officer on the rig
                  </span>
                  <p className="text-theme-text-muted text-xs">
                    Only the shift&apos;s assigned Shift Officer can file its completion reports, and the drafts created
                    when a shift is finalized are assigned to them. A shift with no Shift Officer can&apos;t have
                    reports until one is set. Reports not linked to a shift are unaffected.
                  </p>
                </div>
              </label>

              <label className="mobile-touch-row cursor-pointer gap-3">
                <input
                  type="checkbox"
                  checked={settings.post_shift_validation.enabled}
                  onChange={(e) => updateValidation('enabled', e.target.checked)}
                  disabled={saving}
                  className={checkboxClass}
                />
                <div>
                  <span className="text-theme-text-primary text-sm font-medium">Enable post-shift validation</span>
                  <p className="text-theme-text-muted text-xs">
                    Notify the shift officer after a shift ends to review and confirm records.
                  </p>
                </div>
              </label>

              {settings.post_shift_validation.enabled && (
                <>
                  <label className="mobile-touch-row cursor-pointer gap-3">
                    <input
                      type="checkbox"
                      checked={settings.post_shift_validation.require_officer_report}
                      onChange={(e) => updateValidation('require_officer_report', e.target.checked)}
                      disabled={saving}
                      className={checkboxClass}
                    />
                    <div>
                      <span className="text-theme-text-primary text-sm font-medium">
                        Require officer shift completion report
                      </span>
                      <p className="text-theme-text-muted text-xs">
                        Each member in a training seat needs a shift completion report for the shift before it can be
                        closed out, and the post-shift reminder says so. A scheduling admin can close out without them,
                        giving a reason that goes on the record.
                      </p>
                    </div>
                  </label>

                  <div>
                    <label
                      htmlFor="shift-report-validation-window"
                      className="text-theme-text-primary mb-1 block text-sm font-medium"
                    >
                      Validation window (hours after shift end)
                    </label>
                    <p className="text-theme-text-muted mb-2 text-xs">
                      How long after a shift ends to send the validation reminder to the officer.
                    </p>
                    <input
                      inputMode="decimal"
                      type="number"
                      min={1}
                      max={24}
                      id="shift-report-validation-window"
                      value={windowHours}
                      onChange={(e) => setWindowHours(e.target.value)}
                      // Saved on leaving the box: saving each keystroke stored
                      // the 1 of a 12 and locked the box before the 2.
                      onBlur={() => {
                        const saved = settings.post_shift_validation.validation_window_hours;
                        const hours = Number(windowHours);
                        if (windowHours.trim() === '' || !Number.isInteger(hours) || hours < 1 || hours > 24) {
                          toast.error('Enter a whole number of hours from 1 to 24');
                          setWindowHours(String(saved));
                        } else if (hours !== saved) {
                          updateValidation('validation_window_hours', hours);
                        }
                      }}
                      disabled={saving}
                      className="form-input-sm w-20 rounded-lg"
                    />
                  </div>
                </>
              )}
            </div>
          </div>
        );
      case 'training-defaults':
        return (
          <div>
            <p className="text-theme-text-muted mb-4 text-sm">
              Define the default skills and tasks that appear on the officer&apos;s shift completion report form.
              Officers can add to these lists when filing a report.
            </p>

            {loadingTraining ? (
              <div className="flex items-center justify-center py-6" role="status" aria-live="polite">
                <Loader2 className="text-theme-text-muted h-5 w-5 animate-spin" />
                <span className="text-theme-text-muted ml-2 text-sm">Loading training config...</span>
              </div>
            ) : !trainingConfig ? (
              <p className="text-theme-text-muted text-sm italic">
                Training settings aren&apos;t available. Turn on the Training module to set shift report defaults.
              </p>
            ) : (
              <div className="space-y-5">
                {/* Call types are the department's one list, edited with the
                    rest of call tracking. A second, free-text list here was
                    what let reports and training requirements disagree about
                    what a call type was called. */}
                <div className="border-theme-surface-border rounded-lg border p-3">
                  <p className="text-theme-text-primary text-sm font-medium">Call types</p>
                  <p className="text-theme-text-muted mt-0.5 text-xs">
                    Reports, the call log and training requirements all use the department&apos;s call-type list. Add,
                    rename or turn off types in{' '}
                    <Link
                      to="/scheduling/admin/settings/general"
                      className="font-medium text-violet-700 hover:underline dark:text-violet-300"
                    >
                      General → Call types
                    </Link>
                    .
                  </p>
                </div>

                {/* Skills */}
                {skillsOff && <SkillsOffNotice />}
                <TagListEditor
                  label="Observable Skills"
                  description="Skills officers can mark as demonstrated during the shift."
                  items={skills}
                  onRemove={(i) => removeItem(skills, setSkills, i)}
                  onMove={(i, d) => moveItem(skills, setSkills, i, d)}
                  inputValue={newSkill}
                  onInputChange={setNewSkill}
                  onAdd={() => addItem(skills, setSkills, newSkill, setNewSkill)}
                  placeholder="e.g. SCBA donning/doffing"
                />

                {/* Tasks */}
                <TagListEditor
                  label="Default Tasks"
                  description="Tasks to track on the shift completion report."
                  items={tasks}
                  onRemove={(i) => removeItem(tasks, setTasks, i)}
                  onMove={(i, d) => moveItem(tasks, setTasks, i, d)}
                  inputValue={newTask}
                  onInputChange={setNewTask}
                  onAdd={() => addItem(tasks, setTasks, newTask, setNewTask)}
                  placeholder="e.g. Apparatus check-off"
                />

                {/* Save button */}
                {trainingDirty && (
                  <div className="flex justify-end pt-2">
                    <button
                      onClick={() => void saveTrainingDefaults()}
                      disabled={savingTraining}
                      className="mobile-touch-target gap-1.5 rounded-lg bg-violet-700 px-4 text-sm font-medium text-white transition-colors hover:bg-violet-800 disabled:opacity-50"
                    >
                      {savingTraining && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                      Save Training Defaults
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        );
      case 'apparatus-skills':
        if (!trainingConfig || apparatusTypes.length === 0) return null;
        return (
          <div>
            <p className="text-theme-text-muted mb-4 text-sm">
              Assign specific skills and tasks to each apparatus type. When an officer files a report linked to a shift,
              the form will show skills and tasks relevant to that shift&apos;s apparatus instead of the general
              defaults above.
            </p>

            {/* Type selector */}
            <div className="mb-4 flex flex-wrap gap-1.5">
              {apparatusTypes.map((t) => (
                <button
                  key={t}
                  onClick={() => setSelectedAppType(t)}
                  className={`mobile-touch-target rounded-lg px-3 text-sm font-medium capitalize transition-colors ${
                    selectedAppType === t
                      ? 'bg-violet-700 text-white'
                      : 'bg-theme-surface-hover text-theme-text-muted hover:text-theme-text-primary'
                  }`}
                >
                  {t}
                  {appTypeSkills[t]?.length || appTypeTasks[t]?.length
                    ? ` (${(appTypeSkills[t]?.length ?? 0) + (appTypeTasks[t]?.length ?? 0)})`
                    : ''}
                </button>
              ))}
            </div>

            {selectedAppType && (
              <div className="border-theme-surface-border space-y-5 border-t pt-4">
                {/* Skills for selected type */}
                <div>
                  <p className="text-theme-text-primary mb-1 text-sm font-medium">
                    Skills for <span className="capitalize">{selectedAppType}</span>
                  </p>
                  <p className="text-theme-text-muted mb-2 text-xs">
                    These override the general defaults when a shift uses this apparatus type. Leave empty to use the
                    general defaults.
                  </p>
                  {skillsOff && <SkillsOffNotice />}

                  <EditableTagList
                    items={appTypeSkills[selectedAppType] ?? []}
                    onItemsChange={(updated) => setAppTypeSkills({ ...appTypeSkills, [selectedAppType]: updated })}
                    placeholder="e.g. Pump operations"
                    defaultSuggestions={skills}
                    suggestionsLabel={`Copy from general defaults (${skills.length} skills)`}
                    getTagClassName={(item) => {
                      const isLinked = skillEvalNames.has(item.toLowerCase());
                      return isLinked
                        ? 'bg-green-500/10 text-green-800 dark:text-green-400 border border-green-500/20'
                        : 'bg-amber-500/10 text-amber-800 dark:text-amber-400 border border-amber-500/20';
                    }}
                    getTagTitle={(item) => {
                      const isLinked = skillEvalNames.has(item.toLowerCase());
                      return isLinked
                        ? 'Linked to training skill evaluation'
                        : "No matching skill evaluation found \u2014 won't track competency";
                    }}
                  />

                  {skillEvalNames.size > 0 && (appTypeSkills[selectedAppType] ?? []).length > 0 && (
                    <p className="text-theme-text-muted mt-2 text-[10px]">
                      <span className="mr-1 inline-block h-2 w-2 rounded-full bg-green-500" />
                      Linked to training module
                      <span className="mr-1 ml-2 inline-block h-2 w-2 rounded-full bg-amber-500" />
                      No matching skill evaluation
                    </p>
                  )}
                </div>

                {/* Tasks for selected type */}
                <div>
                  <p className="text-theme-text-primary mb-1 text-sm font-medium">
                    Tasks for <span className="capitalize">{selectedAppType}</span>
                  </p>

                  <EditableTagList
                    items={appTypeTasks[selectedAppType] ?? []}
                    onItemsChange={(updated) => setAppTypeTasks({ ...appTypeTasks, [selectedAppType]: updated })}
                    placeholder="e.g. Apparatus check-off"
                    defaultSuggestions={tasks}
                    suggestionsLabel={`Copy from general defaults (${tasks.length} tasks)`}
                  />
                </div>

                {/* Save button */}
                <div className="flex justify-end pt-2">
                  <button
                    onClick={() => void saveAppTypeMapping(appTypeSkills, appTypeTasks)}
                    disabled={savingAppType}
                    className="mobile-touch-target gap-1.5 rounded-lg bg-violet-700 px-4 text-sm font-medium text-white transition-colors hover:bg-violet-800 disabled:opacity-50"
                  >
                    {savingAppType && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                    Save Apparatus Skills &amp; Tasks
                  </button>
                </div>
              </div>
            )}
          </div>
        );
      case 'form-sections':
        if (!trainingConfig) return null;
        return (
          <div>
            <p className="text-theme-text-muted mb-4 text-sm">
              Choose which optional sections appear on the shift completion report form when officers file a new report.
              Core fields (trainee, date, hours) are always shown.
            </p>

            <div className="space-y-3">
              {[
                {
                  field: 'form_show_performance_rating' as const,
                  label: 'Performance Rating',
                  desc: 'Star or competency rating for the trainee.',
                },
                {
                  field: 'form_show_areas_of_strength' as const,
                  label: 'Areas of Strength',
                  desc: 'Free-text field for positive feedback.',
                },
                {
                  field: 'form_show_areas_for_improvement' as const,
                  label: 'Areas for Improvement',
                  desc: 'Free-text field for developmental feedback.',
                },
                {
                  field: 'form_show_officer_narrative' as const,
                  label: 'Officer Narrative',
                  desc: 'General observations and overall assessment.',
                },
                {
                  field: 'form_show_call_types' as const,
                  label: 'Call / Incident Types',
                  desc: 'Categorize calls responded during the shift.',
                },
                {
                  field: 'form_show_skills_observed' as const,
                  label: 'Skills Observed',
                  desc: 'Checklist of skills demonstrated on shift.',
                },
                {
                  field: 'form_show_tasks_performed' as const,
                  label: 'Tasks Performed',
                  desc: 'Track tasks completed during the shift.',
                },
              ].map(({ field, label, desc }) => {
                // The skills list is a sign-off record, so under Skills Testing
                // it is off whatever this switch says. Shown that way rather
                // than as a live switch that changes nothing.
                const lockedOff =
                  field === 'form_show_skills_observed' &&
                  !offersShiftSignoffs(trainingConfig.practical_skills_method ?? null);
                return (
                  <label key={field} className={`mobile-touch-row gap-3 ${lockedOff ? '' : 'cursor-pointer'}`}>
                    <input
                      type="checkbox"
                      checked={lockedOff ? false : (trainingConfig[field] ?? true)}
                      onChange={(e) => {
                        const checked = e.target.checked;
                        void runSaveTraining(
                          async () => {
                            const result = await trainingModuleConfigService.updateConfig({ [field]: checked });
                            setTrainingConfig(result);
                          },
                          `${label} ${checked ? 'enabled' : 'disabled'}`,
                          'Failed to update'
                        );
                      }}
                      disabled={savingTraining || lockedOff}
                      className={checkboxClass}
                    />
                    <div>
                      <span className="text-theme-text-primary text-sm font-medium">{label}</span>
                      <p className="text-theme-text-muted text-xs">
                        {lockedOff
                          ? 'Off: the department records practical skills with Skills Testing. Change it under Training Administration → Settings & Data → Practical Skills.'
                          : desc}
                      </p>
                    </div>
                  </label>
                );
              })}
            </div>
          </div>
        );
      case 'review-workflow':
        if (!trainingConfig) return null;
        return (
          <div>
            <p className="text-theme-text-muted mb-4 text-sm">
              Controls whether shift completion reports require approval before the trainee can see them.
            </p>

            <div className="space-y-4">
              <label className="mobile-touch-row cursor-pointer gap-3">
                <input
                  type="checkbox"
                  checked={trainingConfig.report_review_required}
                  onChange={(e) => {
                    const checked = e.target.checked;
                    void runSaveTraining(
                      async () => {
                        const result = await trainingModuleConfigService.updateConfig({
                          report_review_required: checked,
                        });
                        setTrainingConfig(result);
                      },
                      'Review workflow updated',
                      'Failed to update'
                    );
                  }}
                  disabled={savingTraining}
                  className={checkboxClass}
                />
                <div>
                  <span className="text-theme-text-primary text-sm font-medium">
                    Require report review before trainee visibility
                  </span>
                  <p className="text-theme-text-muted text-xs">
                    Reports must be approved by a reviewer before the trainee can see them.
                  </p>
                </div>
              </label>

              {trainingConfig.report_review_required && (
                <div>
                  <label
                    htmlFor="shift-reports-settings-panel-reviewer-role"
                    className="text-theme-text-primary mb-1 block text-sm font-medium"
                  >
                    Reviewer role
                  </label>
                  <select
                    id="shift-reports-settings-panel-reviewer-role"
                    value={trainingConfig.report_review_role}
                    onChange={(e) => {
                      const role = e.target.value;
                      void runSaveTraining(
                        async () => {
                          const result = await trainingModuleConfigService.updateConfig({ report_review_role: role });
                          setTrainingConfig(result);
                        },
                        'Reviewer role updated',
                        'Failed to update'
                      );
                    }}
                    disabled={savingTraining}
                    className="form-input-sm rounded-lg"
                  >
                    <option value="training_officer">Training Officer</option>
                    <option value="captain">Captain</option>
                    <option value="chief">Chief</option>
                  </select>
                  <p className="text-theme-text-muted mt-1 text-xs">
                    Members holding this position or rank can review reports about other members, as can anyone who
                    manages training.
                  </p>
                </div>
              )}
            </div>
          </div>
        );
      case 'rating-scale':
        if (!trainingConfig) return null;
        return (
          <div>
            <p className="text-theme-text-muted mb-4 text-sm">
              Define the rating levels officers use when evaluating trainees. You can add, remove and rename levels,
              from two up to five. Each level gets a numeric value starting at 1.
            </p>

            {/* Scale type */}
            <div role="group" aria-label="Display style" className="mb-4">
              <span className="text-theme-text-primary mb-1 block text-sm font-medium">Display style</span>
              <div className="flex gap-2">
                {(['competency', 'stars'] as const).map((st) => (
                  <button
                    key={st}
                    onClick={() => {
                      void runSaveRating(
                        async () => {
                          const result = await trainingModuleConfigService.updateConfig({ rating_scale_type: st });
                          setTrainingConfig(result);
                        },
                        'Display style updated',
                        'Failed to update'
                      );
                    }}
                    disabled={savingRating}
                    className={`mobile-touch-target rounded-lg border px-3 text-sm font-medium transition-colors ${
                      trainingConfig.rating_scale_type === st
                        ? 'border-violet-600 bg-violet-700 text-white'
                        : 'bg-theme-surface-hover text-theme-text-muted border-theme-surface-border hover:border-violet-500/30'
                    }`}
                  >
                    {st === 'stars' ? 'Stars (1-5)' : 'Labeled Bubbles'}
                  </button>
                ))}
              </div>
            </div>

            {/* Custom label */}
            <div className="mb-4">
              <label
                htmlFor="shift-reports-settings-panel-field-label"
                className="text-theme-text-primary mb-1 block text-sm font-medium"
              >
                Field label
              </label>
              <input
                id="shift-reports-settings-panel-field-label"
                type="text"
                value={trainingConfig.rating_label}
                onChange={(e) => {
                  const val = e.target.value;
                  setTrainingConfig((prev) => (prev ? { ...prev, rating_label: val } : prev));
                }}
                onBlur={() => {
                  void runSaveRating(
                    async () => {
                      const result = await trainingModuleConfigService.updateConfig({
                        rating_label: trainingConfig.rating_label,
                      });
                      setTrainingConfig(result);
                    },
                    'Rating label saved',
                    'Failed to update'
                  );
                }}
                className="form-input-sm w-full max-w-64 rounded-lg"
              />
            </div>

            {/* Level labels editor */}
            {trainingConfig.rating_scale_type !== 'stars' && (
              <div role="group" aria-label="Rating levels">
                <span className="text-theme-text-primary mb-2 block text-sm font-medium">Rating levels</span>
                <div className="space-y-2">
                  {Object.keys(ratingLabels)
                    .sort((a, b) => Number(a) - Number(b))
                    .map((key) => (
                      <div key={key} className="flex items-center gap-2">
                        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-violet-500/10 text-sm font-bold text-violet-700 dark:text-violet-400">
                          {key}
                        </span>
                        <input
                          aria-label={`Label for rating ${key}`}
                          type="text"
                          value={ratingLabels[key] ?? ''}
                          onChange={(e) =>
                            setRatingLabels((prev) => ({
                              ...prev,
                              [key]: e.target.value,
                            }))
                          }
                          className="form-input-sm flex-1 rounded-lg"
                          placeholder={`Level ${key} label`}
                        />
                        <button
                          type="button"
                          onClick={() => {
                            const updated = { ...ratingLabels };
                            delete updated[key];
                            const renumbered: Record<string, string> = {};
                            // In level order: sorted by name, removing one level
                            // shuffled what every other number meant.
                            Object.keys(updated)
                              .sort((a, b) => Number(a) - Number(b))
                              .map((k) => updated[k] ?? '')
                              .forEach((v, i) => {
                                renumbered[String(i + 1)] = v;
                              });
                            setRatingLabels(renumbered);
                          }}
                          disabled={Object.keys(ratingLabels).length <= 2}
                          className="text-theme-text-muted mobile-touch-target transition-colors hover:text-red-500 disabled:opacity-30"
                          title="Remove level"
                          aria-label={`Remove level ${key}`}
                        >
                          <X className="h-4 w-4" />
                        </button>
                      </div>
                    ))}
                </div>

                <button
                  type="button"
                  onClick={() => {
                    const nextKey = String(Object.keys(ratingLabels).length + 1);
                    setRatingLabels((prev) => ({
                      ...prev,
                      [nextKey]: '',
                    }));
                  }}
                  disabled={Object.keys(ratingLabels).length >= MAX_RATING_LEVELS}
                  className="mobile-touch-target mt-2 gap-1 text-xs text-violet-600 hover:underline disabled:opacity-50 disabled:hover:no-underline dark:text-violet-400"
                >
                  <Plus className="h-3 w-3" /> Add level
                </button>

                {/* Save */}
                <div className="flex justify-end pt-3">
                  <button
                    onClick={() => {
                      void runSaveRating(
                        async () => {
                          const result = await trainingModuleConfigService.updateConfig({
                            rating_scale_labels: ratingLabels,
                          });
                          setTrainingConfig(result);
                        },
                        'Rating scale saved',
                        'Failed to save'
                      );
                    }}
                    disabled={
                      savingRating ||
                      JSON.stringify(ratingLabels) === JSON.stringify(trainingConfig?.rating_scale_labels ?? {})
                    }
                    className={`mobile-touch-target gap-1.5 rounded-lg px-4 text-sm font-medium transition-colors ${
                      JSON.stringify(ratingLabels) === JSON.stringify(trainingConfig?.rating_scale_labels ?? {})
                        ? 'cursor-default bg-violet-700 text-white'
                        : 'bg-violet-700 text-white hover:bg-violet-800'
                    } disabled:opacity-50`}
                  >
                    {savingRating && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                    Save Rating Scale
                  </button>
                </div>
              </div>
            )}
          </div>
        );
      default:
        return null;
    }
  };

  return (
    <div className="flex flex-col gap-6 lg:flex-row">
      {/* Mobile: horizontal scrollable tabs.
          Eight sections do not fit 375px and are not meant to — the strip
          scrolls. `data-mobile-scroll-region` declares that intent to the mobile
          presentation pass, which otherwise reads the last button sitting past
          the viewport edge as the page overflowing. The marker comes with a
          contract, and the keyboard half of it is the part worth naming: the
          sections past the fold have to be reachable without a pointer.

          They already are, and that is why there is no `tabIndex` here. Tabbing
          to the last button scrolls it into view, so the strip satisfies WCAG
          2.1.1 through its children; making the container focusable as well
          would only add a stop that lands on nothing. The container takes
          `tabIndex={0}` in the other case — a wide table or a chart, where there
          is nothing inside to tab to at all. */}
      <nav className="border-theme-surface-border -mx-4 border-b px-4 lg:hidden">
        <div
          className="flex scrollbar-thin gap-1 overflow-x-auto scroll-smooth pb-2"
          aria-label="Shift report settings sections"
          data-mobile-scroll-region
        >
          {SECTIONS.map(({ key, label, icon: Icon }) => {
            const isActive = activeSection === key;
            return (
              <button
                key={key}
                onClick={() => setActiveSection(key)}
                className={`mobile-touch-target shrink-0 gap-2 rounded-lg px-3 text-sm font-medium whitespace-nowrap transition-colors ${
                  isActive
                    ? 'bg-violet-500/10 text-violet-700 dark:text-violet-400'
                    : 'text-theme-text-secondary hover:bg-theme-surface-hover hover:text-theme-text-primary'
                }`}
                aria-current={isActive ? 'page' : undefined}
              >
                <Icon className={`h-4 w-4 shrink-0 ${isActive ? '' : 'text-theme-text-muted'}`} />
                {label}
              </button>
            );
          })}
        </div>
      </nav>

      {/* Desktop: sidebar. From lg, not md: the app's own navigation is open
          from md, so at 768px this 13rem column left the section ~167px and
          the rating-scale field ran off the screen. */}
      <nav className="hidden shrink-0 lg:block lg:w-52" aria-label="Shift report settings sections">
        <div className="space-y-1 lg:sticky lg:top-24">
          {SECTIONS.map(({ key, label, icon: Icon, description }) => {
            const isActive = activeSection === key;
            return (
              <button
                key={key}
                onClick={() => setActiveSection(key)}
                className={`flex w-full items-start gap-3 rounded-lg px-3 py-2.5 text-left transition-colors ${
                  isActive
                    ? 'bg-violet-500/10 text-violet-700 dark:text-violet-400'
                    : 'text-theme-text-secondary hover:bg-theme-surface-hover hover:text-theme-text-primary'
                }`}
                aria-current={isActive ? 'page' : undefined}
              >
                <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${isActive ? '' : 'text-theme-text-muted'}`} />
                <div className="min-w-0">
                  <p className="text-sm font-medium">{label}</p>
                  {/* Full violet-400, not /70: the dimmed tint measured 3.89:1 on
                      the high-contrast theme, under AA. Dark-mode hierarchy
                      comes from size here, as it does elsewhere. */}
                  <p
                    className={`text-xs ${isActive ? 'text-violet-700 dark:text-violet-400' : 'text-theme-text-muted'}`}
                  >
                    {description}
                  </p>
                </div>
              </button>
            );
          })}
        </div>
      </nav>

      {/* Content panel */}
      <div data-page-main className="min-w-0 flex-1">
        <div className="card p-4 sm:p-6">{renderSection()}</div>
      </div>
    </div>
  );
};

// ─── Tag List Editor ───────────────────────────────────────────────────────

/** Says why a skill list is not in effect, and where that is decided. */
const SkillsOffNotice: React.FC = () => (
  <p className="alert-info text-theme-text-primary mb-3 p-3 text-xs" role="note">
    Not in effect: the department records practical skills with Skills Testing, so the report form shows no skills list.
    These skills are kept and apply again if the department switches to shift report sign-offs under{' '}
    <Link
      to="/training/admin?page=settings&tab=practical-skills"
      className="font-medium text-violet-700 hover:underline dark:text-violet-300"
    >
      Training Administration → Settings &amp; Data → Practical Skills
    </Link>
    .
  </p>
);

interface TagListEditorProps {
  label: string;
  description: string;
  items: string[];
  onRemove: (index: number) => void;
  onMove?: (index: number, direction: -1 | 1) => void;
  inputValue: string;
  onInputChange: (value: string) => void;
  onAdd: () => void;
  placeholder: string;
}

const TagListEditor: React.FC<TagListEditorProps> = ({
  label,
  description,
  items,
  onRemove,
  onMove,
  inputValue,
  onInputChange,
  onAdd,
  placeholder,
}) => {
  const keys = tagChipKeys(items);

  return (
    <div role="group" aria-label={label}>
      <span className="text-theme-text-primary mb-0.5 block text-sm font-medium">{label}</span>
      <p className="text-theme-text-muted mb-2 text-xs">{description}</p>

      {items.length > 0 && (
        <div className="mb-2 flex flex-wrap gap-1.5">
          {items.map((item, i) => (
            <TagChip
              key={keys[i]}
              item={item}
              className="border border-violet-500/20 bg-violet-500/10 text-violet-700 dark:text-violet-400"
              actions={[
                ...(onMove
                  ? [
                      {
                        icon: ChevronUp,
                        onClick: () => onMove(i, -1),
                        label: `Move ${item} up`,
                        disabled: i === 0,
                        className: 'hover:bg-violet-500/20',
                      },
                      {
                        icon: ChevronDown,
                        onClick: () => onMove(i, 1),
                        label: `Move ${item} down`,
                        disabled: i === items.length - 1,
                        className: 'hover:bg-violet-500/20',
                      },
                    ]
                  : []),
                {
                  icon: X,
                  onClick: () => onRemove(i),
                  label: `Remove ${item}`,
                  className: 'hover:bg-violet-500/20',
                },
              ]}
            />
          ))}
        </div>
      )}

      <div className="flex gap-2">
        <input
          aria-label={`Add to ${label}`}
          type="text"
          value={inputValue}
          onChange={(e) => onInputChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              onAdd();
            }
          }}
          placeholder={placeholder}
          className="form-input-sm flex-1 rounded-lg"
        />
        <button
          type="button"
          onClick={onAdd}
          disabled={!inputValue.trim()}
          className="btn-secondary text-theme-text-secondary inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium disabled:opacity-40"
        >
          <Plus className="h-3.5 w-3.5" />
          Add
        </button>
      </div>
    </div>
  );
};

export default ShiftReportsSettingsPanel;
