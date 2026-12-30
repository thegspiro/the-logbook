/**
 * Member Visibility: what members see of their own training on My Training,
 * and, for a training manager, how shift reports are reviewed and rated.
 *
 * A destination of Training Administration (Settings & Data → Member
 * Visibility). Someone who holds `training.configure` without `training.manage`
 * cannot open the hub, so `MemberVisibilityPage` draws the same panel on a page
 * of its own.
 */

import React, { useCallback, useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { trainingModuleConfigService } from '../../services/api';
import { LoadFailedNotice } from '../../components/training/LoadFailedNotice';
import { SkeletonCard } from '../../components/ux/Skeleton';
import { DEFAULT_COMPETENCY_LABELS } from '../../modules/scheduling/constants/shiftReportConstants';
import { useAuthStore } from '../../stores/authStore';
import type { TrainingModuleConfig as TMConfig } from '../../types/training';
import { getErrorMessage } from '../../utils/errorHandling';

// ==================== Settings Card ====================

const SettingsCard: React.FC<{ title: string; children: React.ReactNode }> = ({ title, children }) => (
  <div className="bg-theme-surface border-theme-surface-border overflow-hidden rounded-lg border">
    <h3 className="text-theme-text-primary border-theme-surface-border border-b px-4 py-2.5 text-sm font-semibold">
      {title}
    </h3>
    {children}
  </div>
);

// ==================== Config Editor (Officers Only) ====================

interface ConfigEditorProps {
  config: TMConfig;
  onSave: (updates: Partial<TMConfig>) => Promise<void>;
  /**
   * Whether the caller holds `training.manage`. The disclosure settings above
   * the divider answer to `training.configure`; everything below it — the
   * review workflow and the rating scale — configures the shift-report system
   * and the backend rejects it without `training.manage`. Offering controls
   * that can only 403 is worse than not offering them.
   */
  canManageTraining: boolean;
}

const VISIBILITY_FIELDS: Array<{ key: keyof TMConfig; label: string; description: string; group: string }> = [
  {
    key: 'show_training_history',
    label: 'Training History',
    description: 'Members can see their training record list',
    group: 'Training Records',
  },
  {
    key: 'show_training_hours',
    label: 'Training Hours Summary',
    description: 'Members can see their total hours',
    group: 'Training Records',
  },
  {
    key: 'show_certification_status',
    label: 'Certification Status',
    description: 'Members can see certification expiration dates',
    group: 'Training Records',
  },
  {
    key: 'show_pipeline_progress',
    label: 'Pipeline Progress',
    description: 'Members can see their program enrollment progress',
    group: 'Pipeline',
  },
  {
    key: 'show_requirement_details',
    label: 'Requirement Details',
    description: 'Members can see individual requirement progress',
    group: 'Pipeline',
  },
  {
    key: 'show_shift_reports',
    label: 'Shift Reports',
    description: 'Members can see their shift completion reports',
    group: 'Shift Reports',
  },
  {
    key: 'show_shift_stats',
    label: 'Shift Statistics',
    description: 'Members can see aggregate shift stats (hours, calls)',
    group: 'Shift Reports',
  },
  {
    key: 'show_performance_rating',
    label: 'Performance Rating',
    description: 'Members can see their 1-5 performance rating',
    group: 'Officer Observations',
  },
  {
    key: 'show_areas_of_strength',
    label: 'Areas of Strength',
    description: 'Members can see officer-noted strengths',
    group: 'Officer Observations',
  },
  {
    key: 'show_areas_for_improvement',
    label: 'Areas for Improvement',
    description: 'Members can see improvement notes',
    group: 'Officer Observations',
  },
  {
    key: 'show_skills_observed',
    label: 'Skills Observed',
    description: 'Members can see observed skill evaluations',
    group: 'Officer Observations',
  },
  {
    key: 'show_officer_narrative',
    label: 'Officer Narrative',
    description: 'Members can see officer written narratives (off by default)',
    group: 'Officer Observations',
  },
  {
    key: 'show_submission_history',
    label: 'Submission History',
    description: 'Members can see their self-reported submissions',
    group: 'Self-Reported',
  },
  {
    key: 'allow_member_report_export',
    label: 'Allow Report Export',
    description: 'Members can download their own training data',
    group: 'Reports',
  },
];

const RIGHT_COLUMN_GROUPS = new Set(['Officer Observations']);

const SKILLS_DISCLOSURE_OPTIONS = [
  { value: 'full', label: 'Full results — scores and examiner notes' },
  { value: 'scores', label: 'Scores only — pass/fail and points, no written notes' },
  { value: 'none', label: 'Nothing — results are never shown to the member' },
];

const SKILLS_RELEASE_OPTIONS = [
  { value: 'on_completion', label: 'As soon as the examiner submits' },
  { value: 'on_release', label: 'Only after an officer releases the result' },
];

const REVIEW_ROLE_OPTIONS = [
  { value: 'training_officer', label: 'Training Officer' },
  { value: 'captain', label: 'Captain' },
  { value: 'chief', label: 'Chief' },
];

const RATING_SCALE_OPTIONS = [
  { value: 'stars', label: 'Star Rating (1-5 stars)' },
  { value: 'competency', label: 'Competency Scale (Unsatisfactory → Exemplary)' },
  { value: 'custom', label: 'Custom Labels' },
];

const ConfigEditor: React.FC<ConfigEditorProps> = ({ config, onSave, canManageTraining }) => {
  const [draft, setDraft] = useState<Partial<TMConfig>>({});
  const [saving, setSaving] = useState(false);

  const groups = [...new Set(VISIBILITY_FIELDS.map((f) => f.group))];

  // A draft holds only real differences from the saved config, so the save
  // bar's count is of changes, and a setting put back to its saved value stops
  // counting. An unset boolean reads as off, which is how its checkbox shows it.
  const edit = (patch: Partial<TMConfig>) => {
    const next: Partial<TMConfig> = { ...draft, ...patch };
    for (const key of Object.keys(patch) as (keyof TMConfig)[]) {
      const saved = config[key];
      const value = next[key];
      if (JSON.stringify(value) === JSON.stringify(saved) || (saved === undefined && value === false)) {
        delete next[key];
      }
    }
    setDraft(next);
  };

  const getCurrentValue = (key: keyof TMConfig) => {
    return draft[key] !== undefined ? (draft[key] as boolean) : (config[key] as boolean);
  };

  const getStringValue = (key: keyof TMConfig) => {
    return (draft[key] !== undefined ? draft[key] : config[key]) as string;
  };

  const getLabelsValue = (): Record<string, string> => {
    return draft.rating_scale_labels ?? config.rating_scale_labels ?? DEFAULT_COMPETENCY_LABELS;
  };

  const handleSave = async () => {
    if (Object.keys(draft).length === 0) return;
    setSaving(true);
    try {
      await onSave(draft);
      setDraft({});
    } catch (err: unknown) {
      // A refused save used to return the button to "Save N Changes" with
      // nothing said.
      toast.error(getErrorMessage(err, 'Could not save the visibility settings.'));
    } finally {
      setSaving(false);
    }
  };

  const currentScaleType = getStringValue('rating_scale_type') || 'stars';

  const changeCount = Object.keys(draft).length;
  const leftGroups = groups.filter((g) => !RIGHT_COLUMN_GROUPS.has(g));
  const rightGroups = groups.filter((g) => RIGHT_COLUMN_GROUPS.has(g));

  const renderGroup = (group: string) => (
    <SettingsCard key={group} title={group}>
      <div className="divide-theme-surface-border divide-y">
        {VISIBILITY_FIELDS.filter((f) => f.group === group).map((field) => (
          <label
            key={field.key}
            className="hover:bg-theme-surface-hover flex cursor-pointer items-center justify-between gap-4 px-4 py-3 transition-colors"
          >
            <div className="min-w-0">
              <p className="text-theme-text-primary text-sm font-medium">{field.label}</p>
              <p className="text-theme-text-muted text-xs">{field.description}</p>
            </div>
            <input
              type="checkbox"
              checked={getCurrentValue(field.key)}
              onChange={(e) => edit({ [field.key]: e.target.checked })}
              className="form-checkbox shrink-0"
            />
          </label>
        ))}
      </div>
    </SettingsCard>
  );

  return (
    <div className="space-y-8">
      <section className="space-y-4">
        <div>
          <h2 className="text-theme-text-primary text-sm font-semibold tracking-wide uppercase">
            What Members Can See
          </h2>
          <p className="text-theme-text-muted mt-1 max-w-3xl text-sm">
            Control what training data members can see on their personal training page. Officers and administrators
            always see the full dataset regardless of these settings. Withheld fields are left out of the API response,
            not merely hidden on screen, and the member export honors them too.
          </p>
        </div>

        {/* Two explicit stacks rather than a grid or CSS columns: the groups
            run from one setting to five, so a grid row stretches every card
            to its tallest neighbour and CSS columns balance unpredictably.
            Officer Observations and the skills-test card are the two tall
            ones, so they share a column and the short groups fill the other. */}
        <div className="grid items-start gap-4 lg:grid-cols-2">
          <div className="space-y-4">{leftGroups.map(renderGroup)}</div>
          <div className="space-y-4">
            {rightGroups.map(renderGroup)}

            {/* Skills-test results — the department default. Individual templates and
              tests may override both settings; this is what applies when they
              don't. */}
            <SettingsCard title="Skills-Test Results">
              <div className="divide-theme-surface-border divide-y">
                <div className="px-4 py-3">
                  <p className="text-theme-text-primary mb-1 text-sm font-medium">What the member sees</p>
                  <p className="text-theme-text-muted mb-2 text-xs">
                    Examiner notes are often candid working notes for the training file rather than feedback written for
                    the member to read. Officers always see everything.
                  </p>
                  <select
                    aria-label="What the member sees"
                    value={getStringValue('skills_result_disclosure') || 'full'}
                    onChange={(e) => edit({ skills_result_disclosure: e.target.value })}
                    className="form-input text-sm"
                  >
                    {SKILLS_DISCLOSURE_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>

                {getStringValue('skills_result_disclosure') !== 'none' && (
                  <div className="px-4 py-3">
                    <p className="text-theme-text-primary mb-1 text-sm font-medium">When they see it</p>
                    <p className="text-theme-text-muted mb-2 text-xs">
                      Requiring a release lets an officer review the scorecard, or deliver a failure in person, before
                      the member reads it. Practice attempts are never held back.
                    </p>
                    <select
                      aria-label="When they see it"
                      value={getStringValue('skills_result_release') || 'on_completion'}
                      onChange={(e) => edit({ skills_result_release: e.target.value })}
                      className="form-input text-sm"
                    >
                      {SKILLS_RELEASE_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>
            </SettingsCard>
          </div>
        </div>
      </section>

      {/* The shift-report half of this panel needs `training.manage`;
          `training.configure` alone is refused for these fields by the
          backend, so a Membership Coordinator is shown the disclosure
          settings they own and not controls that would only 403. */}
      {canManageTraining && (
        // These last two groups are not visibility settings — they configure
        // the officer's shift-report form and the review it goes through.
        // They stay here rather than moving wholesale to Scheduling →
        // Shift Reports because that screen is gated on `scheduling.manage`,
        // which a training officer need not hold; presenting them under their
        // own heading is what stops them reading as things members can see.
        <section className="border-theme-surface-border space-y-4 border-t pt-6">
          <div>
            <h2 className="text-theme-text-primary text-sm font-semibold tracking-wide uppercase">
              Shift Report Configuration
            </h2>
            <p className="text-theme-text-muted mt-1 max-w-3xl text-sm">
              These change the report form officers fill in and who signs it off — not what members see. The same
              settings appear in Scheduling Administration → Settings → Shift Reports.
            </p>
          </div>

          <div className="grid items-start gap-4 lg:grid-cols-2">
            <SettingsCard title="Report Review Workflow">
              <div className="divide-theme-surface-border divide-y">
                <label className="hover:bg-theme-surface-hover flex cursor-pointer items-center justify-between gap-4 px-4 py-3 transition-colors">
                  <div className="min-w-0">
                    <p className="text-theme-text-primary text-sm font-medium">Require Review Before Visibility</p>
                    <p className="text-theme-text-muted text-xs">
                      Reports must be reviewed and approved before trainees can see them
                    </p>
                  </div>
                  <input
                    type="checkbox"
                    checked={getCurrentValue('report_review_required')}
                    onChange={(e) => edit({ report_review_required: e.target.checked })}
                    className="form-checkbox shrink-0"
                  />
                </label>

                {getCurrentValue('report_review_required') && (
                  <div className="px-4 py-3">
                    <p className="text-theme-text-primary mb-1 text-sm font-medium">Review Role</p>
                    <p className="text-theme-text-muted mb-2 text-xs">
                      Who should review reports before they are visible to trainees?
                    </p>
                    <select
                      aria-label="Review Role"
                      value={getStringValue('report_review_role') || 'training_officer'}
                      onChange={(e) => edit({ report_review_role: e.target.value })}
                      className="form-input text-sm"
                    >
                      {REVIEW_ROLE_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                    <p className="text-theme-text-muted mt-1 text-xs">
                      Members holding this position or rank can review reports about other members, as can anyone who
                      manages training.
                    </p>
                  </div>
                )}
              </div>
            </SettingsCard>

            <SettingsCard title="Rating Scale">
              <div className="divide-theme-surface-border divide-y">
                <div className="px-4 py-3">
                  <p className="text-theme-text-primary mb-1 text-sm font-medium">Rating Label</p>
                  <p className="text-theme-text-muted mb-2 text-xs">
                    How the rating field is labeled to officers (e.g. &ldquo;Performance Rating&rdquo;, &ldquo;Skills
                    Assessment&rdquo;)
                  </p>
                  <input
                    type="text"
                    aria-label="Rating Label"
                    value={getStringValue('rating_label') ?? ''}
                    onChange={(e) => edit({ rating_label: e.target.value })}
                    placeholder="Performance Rating"
                    className="form-input text-sm"
                  />
                </div>

                <div className="px-4 py-3">
                  <p className="text-theme-text-primary mb-1 text-sm font-medium">Scale Type</p>
                  <p className="text-theme-text-muted mb-2 text-xs">How the rating is displayed</p>
                  <select
                    aria-label="Scale Type"
                    value={currentScaleType}
                    onChange={(e) => {
                      const patch: Partial<TMConfig> = { rating_scale_type: e.target.value };
                      // Set default labels when switching to competency
                      if (e.target.value === 'competency') {
                        patch.rating_scale_labels = DEFAULT_COMPETENCY_LABELS;
                      }
                      edit(patch);
                    }}
                    className="form-input text-sm"
                  >
                    {RATING_SCALE_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>

                {(currentScaleType === 'competency' || currentScaleType === 'custom') && (
                  <div className="px-4 py-3">
                    <p className="text-theme-text-primary mb-1 text-sm font-medium">Scale Labels</p>
                    <p className="text-theme-text-muted mb-2 text-xs">Define labels for each level (1-5)</p>
                    <div className="space-y-2">
                      {[1, 2, 3, 4, 5].map((level) => {
                        const labels = getLabelsValue();
                        return (
                          <div key={level} className="flex items-center gap-2">
                            <span className="text-theme-text-muted w-6 text-center font-mono text-sm">{level}</span>
                            <input
                              type="text"
                              aria-label={`Scale label for level ${level}`}
                              value={labels[String(level)] || ''}
                              onChange={(e) => {
                                const updated = { ...getLabelsValue(), [String(level)]: e.target.value };
                                edit({ rating_scale_labels: updated });
                              }}
                              placeholder={DEFAULT_COMPETENCY_LABELS[String(level)]}
                              className="form-input-sm flex-1"
                            />
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            </SettingsCard>
          </div>
        </section>
      )}

      {/* Sticky so a change made at the top of the panel can be saved without
          scrolling to the bottom to find out a button has appeared. The offset
          clears the mobile bottom nav, which would otherwise paint over it. */}
      {changeCount > 0 && (
        <div className="popover-panel sticky bottom-[calc(var(--bottom-nav-height,0px)+0.75rem)] z-10 flex items-center justify-between gap-3 px-4 py-3">
          <p className="text-theme-text-secondary text-sm" role="status">
            {changeCount} unsaved change{changeCount > 1 ? 's' : ''}
          </p>
          <button
            onClick={() => {
              void handleSave();
            }}
            disabled={saving}
            className="btn-primary text-sm font-medium disabled:opacity-60"
          >
            {saving ? 'Saving…' : `Save ${changeCount} Change${changeCount > 1 ? 's' : ''}`}
          </button>
        </div>
      )}
    </div>
  );
};

// ==================== Panel ====================

const MemberVisibilitySettingsPanel: React.FC = () => {
  const canManageTraining = useAuthStore((state) => state.checkPermission('training.manage'));
  const [config, setConfig] = useState<TMConfig | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      setConfig(await trainingModuleConfigService.getConfig());
    } catch (err: unknown) {
      setError(getErrorMessage(err, 'The visibility settings could not be loaded.'));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleSave = async (updates: Partial<TMConfig>) => {
    setConfig(await trainingModuleConfigService.updateConfig(updates));
    toast.success('Settings saved');
  };

  return (
    <div className="py-6">
      {error ? (
        <LoadFailedNotice message={error} onRetry={() => void load()} />
      ) : config ? (
        <ConfigEditor config={config} onSave={handleSave} canManageTraining={canManageTraining} />
      ) : (
        <SkeletonCard />
      )}
    </div>
  );
};

export default MemberVisibilitySettingsPanel;
