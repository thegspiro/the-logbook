import React, { useState, useEffect } from 'react';
import { useDialog } from '../hooks/useDialog';
import {
  FileText,
  Plus,
  Edit,
  Trash2,
  Copy,
  ChevronDown,
  ChevronUp,
  Users,
  Award,
  AlertCircle,
  CheckCircle,
  Search,
  Filter,
  RefreshCcw,
  X,
  Tag,
  Clock,
  ExternalLink,
} from 'lucide-react';
import { eventService, trainingService, trainingProgramService } from '../services/api';
import { RequirementModal } from '../components/training/RequirementModal';
import { positionLabel } from '../modules/scheduling/utils/positionLabels';
import { ensureShiftSettingsLoaded } from '../modules/scheduling/services/shiftSettingsApi';
import { RegistryImportPanel } from '../components/training/RegistryImportPanel';
import { RequirementDeleteDialog, type RequirementDeleteAction } from '../components/training/RequirementDeleteDialog';
import { useCourseLibrary } from '../hooks/useCourseLibrary';
import { useCallTypeLabels } from '../modules/scheduling/hooks/useCallTypeLabels';
import { isSafeExternalUrl } from '@/utils/safeUrl';
import { toChecklistItems } from '../utils/checklistItems';
import { formatCalendarDate } from '../utils/dateFormatting';
import { countOf } from '../utils/countOf';
import { isUuid, monthName, slugInWords } from '../utils/requirementWording';
import { TRAINING_TYPE_LABELS } from '../constants/enums';
import type {
  TrainingRequirement,
  TrainingRequirementCreate,
  TrainingRequirementUpdate,
  TrainingCategory,
  DueDateType,
  RegistryInfo,
  RequirementFrequency,
} from '../types/training';
import toast from 'react-hot-toast';
import { getErrorMessage } from '@/utils/errorHandling';
import { grandfatheringSummary } from '@/utils/requirementGrandfathering';
import { ambiguousAttendanceWarning } from '@/utils/attendanceRequirementOverlap';

type FilterSource = 'all' | 'department' | 'state' | 'national';

// Worded as RequirementModal's Frequency options are: "biannual" is stored
// for a two-year cycle, and printed raw it reads as twice a year.
const FREQUENCY_LABELS: Record<RequirementFrequency, string> = {
  annual: 'Annual',
  biannual: 'Every 2 years',
  quarterly: 'Quarterly',
  monthly: 'Monthly',
  one_time: 'One time',
};

const frequencyLabel = (frequency: RequirementFrequency): string => FREQUENCY_LABELS[frequency] ?? frequency;

/**
 * Training Requirements Management Page
 *
 * Allows training officers to create, manage, and track training requirements.
 * Supports department, state, and national registry requirements.
 */
const TrainingRequirementsPage: React.FC = () => {
  const [requirements, setRequirements] = useState<TrainingRequirement[]>([]);
  // A failed load is not an empty department: the empty state invited
  // re-creating requirements that already exist.
  const [loadError, setLoadError] = useState<string | null>(null);
  const [categories, setCategories] = useState<TrainingCategory[]>([]);
  const [registries, setRegistries] = useState<RegistryInfo[]>([]);
  const [loading, setLoading] = useState(true);
  // positionLabel reads a cache the scheduling settings fill in the
  // background; rendering again once they land shows a custom seat under the
  // department's own name, as the member cards and the matrix already do.
  const [, setSeatNamesLoaded] = useState(false);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [showTemplateModal, setShowTemplateModal] = useState(false);
  const [templateSeed, setTemplateSeed] = useState<TrainingRequirementCreate | null>(null);
  const [selectedRequirement, setSelectedRequirement] = useState<TrainingRequirement | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [searchTerm, setSearchTerm] = useState('');
  const [filterSource, setFilterSource] = useState<FilterSource>('all');
  // Inactive requirements no longer grade anyone; they stay reachable behind
  // this toggle so one can be reactivated or permanently deleted.
  const [showInactive, setShowInactive] = useState(false);
  const [deleting, setDeleting] = useState<TrainingRequirement | null>(null);
  // The department's own member categories, by id. Read from the events
  // endpoint for the reason RequirementModal gives: every officer may call it.
  const [memberCategoryNames, setMemberCategoryNames] = useState<Map<string, string>>(new Map());

  useEffect(() => {
    let cancelled = false;
    eventService
      .getVisibleEventTypesWithCategories()
      .then((data) => {
        if (!cancelled && Array.isArray(data?.membership_types)) {
          setMemberCategoryNames(new Map(data.membership_types.map((t) => [t.value, t.label])));
        }
      })
      .catch(() => {
        // The stored ids are shown in words instead.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Course catalog, so a requirement's linked course ids render as names.
  const { courses } = useCourseLibrary();
  const courseNameById = React.useMemo(() => new Map(courses.map((c) => [c.id, c.name])), [courses]);

  // Build a lookup from registry name to source_url
  const registryUrlMap = React.useMemo(() => {
    const map: Record<string, string> = {};
    for (const reg of registries) {
      if (reg.source_url) {
        map[reg.name] = reg.source_url;
      }
    }
    return map;
  }, [registries]);

  useEffect(() => {
    let cancelled = false;
    void ensureShiftSettingsLoaded().then(() => {
      if (!cancelled) setSeatNamesLoaded(true);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    void fetchData();
  }, []);

  const fetchData = async () => {
    try {
      setLoading(true);
      setLoadError(null);
      const [reqs, cats, regs] = await Promise.all([
        trainingService.getRequirements({ active_only: false }),
        trainingService.getCategories(false),
        trainingProgramService.getRegistries().catch(() => [] as RegistryInfo[]),
      ]);
      setRequirements(reqs);
      setCategories(cats);
      setRegistries(regs);
    } catch (err: unknown) {
      setLoadError(getErrorMessage(err, 'Failed to load training requirements'));
    } finally {
      setLoading(false);
    }
  };

  const handleDelete = async (requirement: TrainingRequirement, action: RequirementDeleteAction) => {
    try {
      if (action === 'deactivate') {
        await trainingService.updateRequirement(requirement.id, { active: false });
      } else {
        await trainingService.deleteRequirement(
          requirement.id,
          action === 'permanent' ? { permanent: true } : undefined
        );
      }
    } catch (error) {
      toast.error(
        getErrorMessage(
          error,
          action === 'deactivate' ? 'Failed to deactivate requirement' : 'Failed to delete requirement'
        )
      );
      throw error;
    }

    if (action === 'deactivate') {
      setRequirements((current) => current.map((r) => (r.id === requirement.id ? { ...r, active: false } : r)));
      toast.success(`"${requirement.name}" was deactivated`);
      return;
    }

    // The ordinary delete answers 204 whether it deleted or deactivated (it
    // deactivates when something started using the requirement after the
    // dialog checked), so whether the row survived says which happened.
    try {
      const fresh = await trainingService.getRequirements({ active_only: false });
      setRequirements(fresh);
      toast.success(
        fresh.some((r) => r.id === requirement.id)
          ? `"${requirement.name}" is still in use, so it was deactivated instead of deleted`
          : action === 'permanent'
            ? `"${requirement.name}" was permanently deleted`
            : 'Requirement deleted'
      );
    } catch (_error) {
      toast.success(
        action === 'permanent' ? 'Requirement deleted' : 'Requirement deleted, or deactivated if it was still in use'
      );
      void fetchData();
    }
  };

  const handleDuplicate = async (requirement: TrainingRequirement) => {
    try {
      // Copy every quantity field: the create endpoint rejects e.g. a shifts
      // requirement without required_shifts, so a partial copy 422s or
      // silently loses data (checklist items, passing scores, etc.)
      const newReq: TrainingRequirementCreate = {
        name: `${requirement.name} (Copy)`,
        description: requirement.description,
        requirement_type: requirement.requirement_type || 'hours',
        source: requirement.source,
        registry_name: requirement.registry_name,
        registry_code: requirement.registry_code,
        allows_external_credit: requirement.allows_external_credit,
        shift_credited: requirement.shift_credited,
        credited_seat: requirement.credited_seat ?? null,
        training_type: requirement.training_type,
        required_hours: requirement.required_hours,
        required_courses: requirement.required_courses,
        required_shifts: requirement.required_shifts,
        required_calls: requirement.required_calls,
        required_transports: requirement.required_transports,
        required_refusals: requirement.required_refusals,
        // Required for a session-attendance requirement; without it every
        // copy of one was refused.
        required_attendance_pct: requirement.required_attendance_pct,
        allows_chief_override: requirement.allows_chief_override,
        evaluation_excludes_lowest_rating: requirement.evaluation_excludes_lowest_rating,
        required_call_types: requirement.required_call_types,
        required_skills: requirement.required_skills,
        checklist_items: requirement.checklist_items,
        passing_score: requirement.passing_score,
        max_attempts: requirement.max_attempts,
        frequency: requirement.frequency,
        year: requirement.year,
        applies_to_all: requirement.applies_to_all,
        required_roles: requirement.required_roles,
        required_positions: requirement.required_positions,
        required_membership_types: requirement.required_membership_types,
        start_date: requirement.start_date,
        due_date: requirement.due_date,
        time_limit_days: requirement.time_limit_days,
        due_date_type: requirement.due_date_type,
        rolling_period_months: requirement.rolling_period_months,
        period_start_month: requirement.period_start_month,
        period_start_day: requirement.period_start_day,
        period_end_month: requirement.period_end_month,
        period_end_day: requirement.period_end_day,
        include_current_month: requirement.include_current_month,
        recency_days: requirement.recency_days,
        escalate_after_days: requirement.escalate_after_days ?? null,
        category_ids: requirement.category_ids,
        new_member_cutoff_date: requirement.new_member_cutoff_date,
        existing_member_deadline: requirement.existing_member_deadline,
      };

      const created = await trainingService.createRequirement(newReq);
      setRequirements([...requirements, created]);
      // Only a "new members only" edit can set that limit, so the copy grades
      // everyone it is assigned to and the officer has to know.
      toast.success(
        requirement.applies_to_joined_before
          ? `Requirement duplicated. The copy is not limited to members who joined before ${formatCalendarDate(requirement.applies_to_joined_before)}.`
          : 'Requirement duplicated'
      );
      warnIfAmbiguous(created);
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Failed to duplicate requirement'));
    }
  };

  const toggleActive = async (id: string) => {
    const requirement = requirements.find((r) => r.id === id);
    if (!requirement) return;

    try {
      await trainingService.updateRequirement(id, { active: !requirement.active });
      setRequirements(requirements.map((r) => (r.id === id ? { ...r, active: !r.active } : r)));
      toast.success(requirement.active ? 'Requirement deactivated' : 'Requirement activated');
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Failed to update requirement'));
    }
  };

  // Non-blocking: the save has already gone through. Two session-attendance
  // requirements over the same membership types leave the backend unable to
  // pick the one that governs a member (governing_attendance_requirement), so
  // the officer is told which ones collide.
  // On a new-members-only save the original row (`replacedId`) was narrowed
  // to existing members, so it is not a rival to its own copy.
  const warnIfAmbiguous = (saved: TrainingRequirement, replacedId?: string) => {
    const warning = ambiguousAttendanceWarning(
      saved,
      requirements.filter((r) => r.id !== replacedId)
    );
    if (warning) toast(warning, { icon: '⚠️', duration: 10000 });
  };

  // A failed save rejects to the editor, which puts the reason on its field
  // or, for a refusal no field answers for (a new-members-only save on a
  // requirement that already holds the earlier standard), says it in the
  // form (owner form rule, 2026-11-05). `keepOpen` is an edit saved without a
  // refused field: the list takes the saved record and the editor stays open.
  const handleSave = async (
    data: TrainingRequirementCreate | TrainingRequirementUpdate,
    isEdit: boolean,
    id?: string,
    options?: { keepOpen: boolean }
  ) => {
    if (isEdit && id) {
      const updated = await trainingService.updateRequirement(id, data);
      if (updated.id !== id) {
        // Saved for new members only: the original was narrowed and a copy
        // created, so both rows changed — reload rather than patch one in.
        await fetchData();
        toast.success('Saved for new members. The current standard stays in place for existing members.');
      } else {
        setRequirements((prev) => prev.map((r) => (r.id === id ? updated : r)));
        if (!options?.keepOpen) toast.success('Requirement updated');
      }
      warnIfAmbiguous(updated, id);
      if (options?.keepOpen && updated.id === id) return;
    } else {
      const created = await trainingService.createRequirement(data as TrainingRequirementCreate);
      setRequirements((prev) => [...prev, created]);
      toast.success('Requirement created');
      warnIfAmbiguous(created);
    }
    setShowCreateModal(false);
    setSelectedRequirement(null);
    setTemplateSeed(null);
  };

  const filteredRequirements = requirements.filter((req) => {
    const matchesSearch =
      req.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
      req.description?.toLowerCase().includes(searchTerm.toLowerCase());
    const matchesSource = filterSource === 'all' || req.source === filterSource;
    const matchesActive = showInactive || req.active;
    return matchesSearch && matchesSource && matchesActive;
  });
  const inactiveCount = requirements.filter((req) => !req.active).length;
  const hiddenInactive = !showInactive && inactiveCount > 0;
  const isFiltered = !!searchTerm || filterSource !== 'all';

  if (loading) {
    return (
      <div className="min-h-screen">
        <div className="py-8">
          <div className="flex h-64 items-center justify-center">
            <div className="text-theme-text-primary" role="status" aria-live="polite">
              Loading requirements...
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen">
      <div data-page-main className="py-8">
        {/* The hub's section nav already names this page and says what it is for; the title stays for screen-reader heading navigation only. */}
        <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-end">
          <h2 className="sr-only">Training Requirements</h2>

          <div className="flex flex-wrap items-center gap-3">
            <button
              onClick={() => {
                void fetchData();
              }}
              className="btn-icon bg-theme-surface-hover hover:bg-theme-surface-secondary text-theme-text-primary transition-colors"
              aria-label="Refresh requirements"
            >
              <RefreshCcw className="h-5 w-5" aria-hidden="true" />
            </button>
            <button
              onClick={() => setShowTemplateModal(true)}
              className="btn-info flex items-center space-x-2 font-medium"
            >
              <Copy className="h-5 w-5" aria-hidden="true" />
              <span>Use Template</span>
            </button>
            <button
              onClick={() => setShowCreateModal(true)}
              className="btn-success flex items-center space-x-2 font-medium"
            >
              <Plus className="h-5 w-5" aria-hidden="true" />
              <span>Create Requirement</span>
            </button>
          </div>
        </div>

        {/* Filters */}
        <div className="card mb-6 p-4" role="search" aria-label="Search and filter requirements">
          <div className="flex flex-col gap-4 md:flex-row">
            {/* Search */}
            <div className="flex-1">
              <div className="relative">
                <Search
                  className="text-theme-text-muted absolute top-1/2 left-3 h-5 w-5 -translate-y-1/2 transform"
                  aria-hidden="true"
                />
                <label htmlFor="req-search" className="sr-only">
                  Search requirements
                </label>
                <input
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  id="req-search"
                  type="text"
                  aria-label="Search requirements..."
                  placeholder="Search requirements..."
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  className="form-input placeholder-theme-text-muted pr-4 pl-10 focus:border-transparent"
                />
              </div>
            </div>

            {/* Source Filter */}
            <div className="flex items-center space-x-2">
              <Filter className="text-theme-text-muted h-5 w-5" aria-hidden="true" />
              <label htmlFor="source-filter" className="sr-only">
                Filter by source
              </label>
              <select
                id="source-filter"
                value={filterSource}
                onChange={(e) => setFilterSource(e.target.value as FilterSource)}
                className="form-input"
              >
                <option value="all">All Sources</option>
                <option value="department">Department</option>
                <option value="state">State</option>
                <option value="national">National</option>
              </select>
            </div>

            <label className="text-theme-text-secondary touch:min-h-11 flex items-center gap-2 text-sm whitespace-nowrap">
              <input
                type="checkbox"
                checked={showInactive}
                onChange={(e) => setShowInactive(e.target.checked)}
                className="form-checkbox"
              />
              Show inactive ({inactiveCount})
            </label>
          </div>
        </div>

        {/* Requirements List */}
        <div className="space-y-4">
          {loadError ? (
            <div className="alert-danger flex flex-wrap items-center justify-between gap-3" role="alert">
              <p className="text-theme-alert-danger-text text-sm">{loadError}</p>
              <button type="button" className="btn-secondary text-sm" onClick={() => void fetchData()}>
                Retry
              </button>
            </div>
          ) : filteredRequirements.length === 0 ? (
            <div className="card p-12 text-center">
              <FileText className="text-theme-text-muted mx-auto mb-4 h-16 w-16" aria-hidden="true" />
              <h2 className="text-theme-text-primary mb-2 text-xl font-semibold">No Requirements Found</h2>
              <p className="text-theme-text-muted mb-6">
                {isFiltered
                  ? 'Try adjusting your search or filters'
                  : hiddenInactive
                    ? `${inactiveCount} inactive requirement${inactiveCount === 1 ? ' is' : 's are'} hidden. Select Show inactive to see ${inactiveCount === 1 ? 'it' : 'them'}.`
                    : 'Create a requirement, or start from a template'}
              </p>
              {isFiltered ? (
                <button
                  onClick={() => {
                    setSearchTerm('');
                    setFilterSource('all');
                  }}
                  className="btn-secondary px-6 py-3 font-medium"
                >
                  Clear search and filters
                </button>
              ) : hiddenInactive ? (
                <button onClick={() => setShowInactive(true)} className="btn-secondary px-6 py-3 font-medium">
                  Show inactive
                </button>
              ) : (
                <button onClick={() => setShowCreateModal(true)} className="btn-success px-6 py-3 font-medium">
                  Create First Requirement
                </button>
              )}
            </div>
          ) : (
            filteredRequirements.map((requirement) => (
              <RequirementCard
                key={requirement.id}
                requirement={requirement}
                categories={categories}
                courseNameById={courseNameById}
                memberCategoryNames={memberCategoryNames}
                registryUrlMap={registryUrlMap}
                isExpanded={expandedId === requirement.id}
                onToggleExpand={() => setExpandedId(expandedId === requirement.id ? null : requirement.id)}
                onEdit={() => {
                  setSelectedRequirement(requirement);
                  setShowCreateModal(true);
                }}
                onDelete={() => setDeleting(requirement)}
                onDuplicate={() => {
                  void handleDuplicate(requirement);
                }}
                onToggleActive={() => {
                  void toggleActive(requirement.id);
                }}
              />
            ))
          )}
        </div>

        {/* Below the list, not above it: the department's own requirements are
            what an officer opens this page to see, and the import cards are an
            occasional action. This page renders only inside the
            training.manage-gated hub, which is what both registry calls require. */}
        <RegistryImportPanel registries={registries} onImported={() => void fetchData()} />

        <RequirementDeleteDialog requirement={deleting} onClose={() => setDeleting(null)} onConfirm={handleDelete} />

        {/* Create/Edit Modal */}
        {showCreateModal && (
          <RequirementModal
            requirement={selectedRequirement}
            template={templateSeed}
            categories={categories}
            onClose={() => {
              setShowCreateModal(false);
              setSelectedRequirement(null);
              setTemplateSeed(null);
            }}
            onSave={handleSave}
          />
        )}

        {/* Template Modal */}
        {showTemplateModal && (
          <TemplateModal
            onClose={() => setShowTemplateModal(false)}
            onSelect={(template) => {
              // Open the create form pre-filled instead of saving immediately,
              // so officers confirm hours/assignment before the requirement
              // starts counting against members
              setTemplateSeed(template);
              setShowTemplateModal(false);
              setShowCreateModal(true);
            }}
          />
        )}
      </div>
    </div>
  );
};

// Requirement Card Component
interface RequirementCardProps {
  requirement: TrainingRequirement;
  categories: TrainingCategory[];
  /** Course id → name, for rendering linked courses instead of raw ids. */
  courseNameById: Map<string, string>;
  /** Member category id → the department's name for it. */
  memberCategoryNames: Map<string, string>;
  registryUrlMap: Record<string, string>;
  isExpanded: boolean;
  onToggleExpand: () => void;
  onEdit: () => void;
  onDelete: () => void;
  onDuplicate: () => void;
  onToggleActive: () => void;
}

const RequirementCard: React.FC<RequirementCardProps> = ({
  requirement,
  categories,
  courseNameById,
  memberCategoryNames,
  registryUrlMap,
  isExpanded,
  onToggleExpand,
  onEdit,
  onDelete,
  onDuplicate,
  onToggleActive,
}) => {
  const callTypeLabel = useCallTypeLabels();
  const memberCategories = (requirement.required_membership_types ?? [])
    .map((t) => memberCategoryNames.get(t) ?? slugInWords(t))
    .join(', ');
  // Requirements saved before the course picker hold course *names* here:
  // those show as stored, and only an id nothing resolves is put in words.
  const courseName = (stored: string) =>
    courseNameById.get(stored) ?? (isUuid(stored) ? 'A course no longer in the library' : stored);

  const getRequirementTypeLabel = (type: string) => {
    switch (type) {
      case 'hours':
        return 'Hours';
      case 'courses':
        return 'Courses';
      case 'certification':
        return 'Certification';
      case 'shifts':
        return 'Shifts';
      case 'calls':
        return 'Calls';
      case 'skills_evaluation':
        return 'Skills Evaluation';
      case 'checklist':
        return 'Checklist';
      case 'knowledge_test':
        return 'Knowledge Test';
      case 'evaluated_shifts':
        return 'Evaluated Shifts';
      case 'transports':
        return 'Transports';
      case 'refusals':
        return 'Refusals';
      case 'evaluated_calls':
        return 'Evaluated Calls';
      case 'session_attendance':
        return 'Session Attendance';
      default:
        return type;
    }
  };

  const getDueDateTypeLabel = (type: DueDateType) => {
    switch (type) {
      case 'calendar_period':
        return 'Calendar Period';
      case 'rolling':
        return 'Rolling';
      case 'certification_period':
        return 'Certification Period';
      case 'fixed_date':
        return 'Fixed Date';
      default:
        return type;
    }
  };

  const getCategoryNames = () => {
    if (!requirement.category_ids?.length) return null;
    return categories
      .filter((c) => requirement.category_ids?.includes(c.id))
      .map((c) => c.name)
      .join(', ');
  };

  return (
    <div className="card overflow-hidden">
      {/* Header */}
      <div className="p-6">
        <div className="split-row gap-4 sm:items-start">
          <div className="split-row-main">
            <div className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1">
              <h2 className="text-theme-text-primary text-lg font-bold">{requirement.name}</h2>
              {requirement.requirement_type && (
                <span className="rounded-sm bg-green-700 px-2 py-1 text-xs font-semibold text-white">
                  {getRequirementTypeLabel(requirement.requirement_type)}
                </span>
              )}
              {/* A one-time requirement has no due-date cycle, so showing its
                  (unused) due date type here read as a recurring schedule —
                  "Calendar Period" implies an annual Dec 31 reset. */}
              {requirement.frequency === 'one_time' ? (
                <span className="rounded bg-teal-700 px-2 py-1 text-xs font-semibold text-white">One Time</span>
              ) : (
                <span
                  className={`rounded px-2 py-1 text-xs font-semibold ${
                    requirement.due_date_type === 'rolling'
                      ? 'bg-purple-600 text-white'
                      : requirement.due_date_type === 'calendar_period'
                        ? 'bg-blue-600 text-white'
                        : requirement.due_date_type === 'certification_period'
                          ? 'bg-orange-700 text-white'
                          : 'bg-theme-surface-hover text-theme-text-primary'
                  }`}
                >
                  {getDueDateTypeLabel(requirement.due_date_type)}
                </span>
              )}
              {requirement.source && requirement.source !== 'department' && (
                <span
                  className={`rounded px-2 py-1 text-xs font-semibold ${
                    requirement.source === 'national'
                      ? 'bg-blue-500/20 text-blue-700 dark:text-blue-400'
                      : 'bg-green-500/20 text-green-800 dark:text-green-400'
                  }`}
                >
                  {requirement.registry_name || (requirement.source === 'national' ? 'National' : 'State')}
                </span>
              )}
              {!requirement.active && (
                <span className="bg-theme-surface-hover text-theme-text-primary rounded-sm px-2 py-1 text-xs font-semibold">
                  Inactive
                </span>
              )}
            </div>
            {requirement.description && <p className="text-theme-text-muted mb-3 text-sm">{requirement.description}</p>}

            {/* Misconfiguration warning — a requirement with no target for its
                type can never be completed (and used to read as compliant). */}
            {requirement.config_warning && (
              <div className="mb-3 flex items-start gap-2 rounded-md border border-yellow-500/40 bg-yellow-500/10 px-3 py-2">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-yellow-700 dark:text-yellow-400" />
                <p className="text-xs text-yellow-800 dark:text-yellow-300">{requirement.config_warning}</p>
              </div>
            )}

            {/* Quick Info */}
            <div className="flex flex-wrap gap-3 text-sm">
              {!!requirement.required_hours && (
                <div className="text-theme-text-secondary flex items-center space-x-2">
                  <Clock className="h-4 w-4" aria-hidden="true" />
                  <span>{countOf(requirement.required_hours, 'hour')}</span>
                </div>
              )}
              <div className="text-theme-text-secondary flex items-center space-x-2">
                <Award className="h-4 w-4" aria-hidden="true" />
                <span>
                  {requirement.frequency === 'one_time'
                    ? 'One time — never resets'
                    : frequencyLabel(requirement.frequency)}
                </span>
              </div>
              {requirement.applies_to_all ? (
                <div className="text-theme-text-secondary flex items-center space-x-2">
                  <Users className="h-4 w-4" aria-hidden="true" />
                  <span>All Members</span>
                </div>
              ) : (
                <div className="text-theme-text-secondary flex items-center space-x-2">
                  <Users className="h-4 w-4" aria-hidden="true" />
                  <span>{memberCategories || 'Specific Ranks/Positions'}</span>
                </div>
              )}
              {requirement.due_date_type === 'rolling' && requirement.rolling_period_months && (
                <div className="text-theme-text-secondary flex items-center space-x-2">
                  <RefreshCcw className="h-4 w-4" aria-hidden="true" />
                  <span>
                    {requirement.rolling_period_months === 1
                      ? 'Every month'
                      : `Every ${requirement.rolling_period_months} months`}
                  </span>
                </div>
              )}
              {getCategoryNames() && (
                <div className="text-theme-text-secondary flex items-center space-x-2">
                  <Tag className="h-4 w-4" aria-hidden="true" />
                  <span>{getCategoryNames()}</span>
                </div>
              )}
              {grandfatheringSummary(requirement) && (
                <div className="text-theme-text-secondary flex items-center space-x-2">
                  <Users className="h-4 w-4" aria-hidden="true" />
                  <span>{grandfatheringSummary(requirement)}</span>
                </div>
              )}
            </div>
          </div>

          {/* Actions */}
          <div className="split-row-aside flex flex-wrap items-center gap-2 sm:ml-4">
            <button
              onClick={onToggleActive}
              className={`rounded-lg p-2 transition-colors ${
                requirement.active
                  ? 'bg-green-600/20 text-green-800 hover:bg-green-600/30 dark:text-green-400'
                  : 'bg-theme-surface-hover/20 text-theme-text-muted hover:bg-theme-surface-hover/30'
              }`}
              title={requirement.active ? 'Deactivate' : 'Activate'}
              aria-label={`${requirement.active ? 'Deactivate' : 'Activate'} ${requirement.name}`}
            >
              {requirement.active ? (
                <CheckCircle className="h-5 w-5" aria-hidden="true" />
              ) : (
                <AlertCircle className="h-5 w-5" aria-hidden="true" />
              )}
            </button>
            <button
              onClick={onEdit}
              className="rounded-lg bg-blue-600/20 p-2 text-blue-700 transition-colors hover:bg-blue-600/30 dark:text-blue-400"
              title="Edit"
              aria-label={`Edit ${requirement.name}`}
            >
              <Edit className="h-5 w-5" aria-hidden="true" />
            </button>
            <button
              onClick={onDuplicate}
              className="rounded-lg bg-purple-600/20 p-2 text-purple-700 transition-colors hover:bg-purple-600/30 dark:text-purple-400"
              title="Duplicate"
              aria-label={`Duplicate ${requirement.name}`}
            >
              <Copy className="h-5 w-5" aria-hidden="true" />
            </button>
            <button
              onClick={onDelete}
              className="rounded-lg bg-red-600/20 p-2 text-red-800 transition-colors hover:bg-red-600/30 dark:text-red-400"
              title="Delete"
              aria-label={`Delete ${requirement.name}`}
            >
              <Trash2 className="h-5 w-5" aria-hidden="true" />
            </button>
            <button
              onClick={onToggleExpand}
              className="bg-theme-surface-hover hover:bg-theme-surface-secondary text-theme-text-primary rounded-lg p-2 transition-colors"
              title={isExpanded ? 'Collapse' : 'Expand'}
              aria-label={isExpanded ? 'Collapse details' : 'Expand details'}
            >
              {isExpanded ? (
                <ChevronUp className="h-5 w-5" aria-hidden="true" />
              ) : (
                <ChevronDown className="h-5 w-5" aria-hidden="true" />
              )}
            </button>
          </div>
        </div>

        {/* Expanded Details */}
        {isExpanded && (
          <div className="border-theme-surface-border mt-6 space-y-4 border-t pt-6">
            <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
              <DetailSection title="Requirement Details">
                <DetailRow
                  label="Source"
                  value={
                    requirement.source === 'national'
                      ? requirement.registry_name || 'National'
                      : requirement.source === 'state'
                        ? requirement.registry_name || 'State'
                        : 'Department'
                  }
                />
                {requirement.registry_name &&
                  registryUrlMap[requirement.registry_name] &&
                  isSafeExternalUrl(registryUrlMap[requirement.registry_name]) && (
                    <div className="flex justify-between">
                      <span className="text-theme-text-muted text-sm">Citation:</span>
                      <a
                        href={registryUrlMap[requirement.registry_name]}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex items-center space-x-1 text-sm text-blue-600 hover:underline dark:text-blue-400"
                      >
                        <ExternalLink className="h-3 w-3" aria-hidden="true" />
                        <span>View source</span>
                      </a>
                    </div>
                  )}
                <DetailRow
                  label="Training Type"
                  value={
                    requirement.training_type
                      ? (TRAINING_TYPE_LABELS[requirement.training_type] ?? slugInWords(requirement.training_type))
                      : 'Any'
                  }
                />
                {/* Due date type, period and year describe a recurring cycle
                    that a one-time requirement does not have — the backend
                    evaluates one_time over an unbounded window and ignores all
                    three, so surfacing them only implied an annual reset. */}
                {requirement.frequency !== 'one_time' && (
                  <DetailRow label="Due Date Type" value={getDueDateTypeLabel(requirement.due_date_type)} />
                )}
                <DetailRow
                  label="Frequency"
                  value={
                    requirement.frequency === 'one_time'
                      ? 'One time — completion never expires'
                      : frequencyLabel(requirement.frequency)
                  }
                />
                {!!requirement.required_hours && (
                  <DetailRow label="Required Hours" value={countOf(requirement.required_hours, 'hour')} />
                )}
                {requirement.required_shifts != null && (
                  <DetailRow
                    label={
                      requirement.requirement_type === 'evaluated_shifts'
                        ? 'Required Evaluated Shifts'
                        : 'Required Shifts'
                    }
                    value={String(requirement.required_shifts)}
                  />
                )}
                {requirement.required_attendance_pct != null && (
                  <DetailRow
                    label="Sessions to Attend"
                    value={`${requirement.required_attendance_pct}% of linked sessions`}
                  />
                )}
                {requirement.credited_seat && (
                  <DetailRow label="Counts Time As" value={positionLabel(requirement.credited_seat)} />
                )}
                {requirement.required_calls != null && (
                  <DetailRow
                    label={
                      requirement.requirement_type === 'evaluated_calls' ? 'Required Evaluated Calls' : 'Required Calls'
                    }
                    value={String(requirement.required_calls)}
                  />
                )}
                {requirement.requirement_type === 'calls' && !!requirement.required_call_types?.length && (
                  <DetailRow
                    label="Call Types That Count"
                    value={requirement.required_call_types.map(callTypeLabel).join(', ')}
                  />
                )}
                {requirement.required_transports != null && (
                  <DetailRow label="Required Transports" value={String(requirement.required_transports)} />
                )}
                {requirement.required_refusals != null && (
                  <DetailRow label="Required Refusals" value={String(requirement.required_refusals)} />
                )}
                {requirement.requirement_type === 'evaluated_shifts' && (
                  <DetailRow
                    label="Lowest Rating"
                    value={
                      requirement.evaluation_excludes_lowest_rating
                        ? 'An evaluation with any item at the lowest rating does not count'
                        : 'Every submitted evaluation counts'
                    }
                  />
                )}
                {requirement.required_courses && requirement.required_courses.length > 0 && (
                  <DetailRow
                    label={requirement.requirement_type === 'certification' ? 'Earned By' : 'Required Courses'}
                    value={requirement.required_courses.map(courseName).join(', ')}
                  />
                )}
                {requirement.recency_days != null && (
                  <DetailRow
                    label="Recency Window"
                    value={`Completed within the last ${countOf(requirement.recency_days, 'day')}`}
                  />
                )}
                {requirement.checklist_items && requirement.checklist_items.length > 0 && (
                  <DetailRow label="Checklist Items" value={String(requirement.checklist_items.length)} />
                )}
                {requirement.passing_score != null && (
                  <DetailRow label="Passing Score" value={`${requirement.passing_score}%`} />
                )}
                {requirement.max_attempts != null && (
                  <DetailRow label="Max Attempts" value={String(requirement.max_attempts)} />
                )}
                {(requirement.requirement_type === 'hours' || requirement.requirement_type === 'courses') && (
                  <DetailRow
                    label="Imported Training"
                    value={
                      requirement.allows_external_credit
                        ? 'Counts toward this requirement'
                        : 'Does not count toward this requirement'
                    }
                  />
                )}
                {requirement.requirement_type === 'session_attendance' && requirement.allows_chief_override && (
                  <DetailRow label="Chief Override" value="Allowed for a member" />
                )}
                {requirement.year && requirement.frequency !== 'one_time' && (
                  <DetailRow label="Year" value={String(requirement.year)} />
                )}
                {requirement.due_date && (
                  <DetailRow label="Due Date" value={formatCalendarDate(requirement.due_date)} />
                )}
                {requirement.frequency !== 'one_time' &&
                  requirement.due_date_type === 'rolling' &&
                  requirement.rolling_period_months && (
                    <DetailRow label="Rolling Period" value={countOf(requirement.rolling_period_months, 'month')} />
                  )}
                {requirement.frequency !== 'one_time' && requirement.due_date_type === 'calendar_period' && (
                  <DetailRow
                    label="Period Start"
                    value={`${monthName(requirement.period_start_month || 1)} ${requirement.period_start_day || 1}`}
                  />
                )}
                {requirement.frequency !== 'one_time' &&
                  requirement.due_date_type === 'calendar_period' &&
                  requirement.period_end_month && (
                    <DetailRow
                      label="Period End"
                      value={
                        requirement.period_end_day
                          ? `${monthName(requirement.period_end_month)} ${requirement.period_end_day}`
                          : `Last day of ${monthName(requirement.period_end_month)}`
                      }
                    />
                  )}
              </DetailSection>

              <DetailSection title="Assignment">
                <DetailRow label="Applies To" value={requirement.applies_to_all ? 'All Members' : 'Specific Groups'} />
                {memberCategories && <DetailRow label="Member Categories" value={memberCategories} />}
                {requirement.required_roles && requirement.required_roles.length > 0 && (
                  <DetailRow label="Ranks" value={requirement.required_roles.map(slugInWords).join(', ')} />
                )}
                {requirement.required_positions && requirement.required_positions.length > 0 && (
                  <DetailRow label="Positions" value={requirement.required_positions.map(slugInWords).join(', ')} />
                )}
                {requirement.category_ids && requirement.category_ids.length > 0 && (
                  <DetailRow label="Categories" value={getCategoryNames() || ''} />
                )}
                {requirement.escalate_after_days != null && (
                  <DetailRow
                    label="Tell the Chief"
                    value={
                      requirement.escalate_after_days === 0
                        ? 'At the next month-end'
                        : `After ${countOf(requirement.escalate_after_days, 'day')} out of compliance`
                    }
                  />
                )}
                {requirement.start_date && (
                  <DetailRow label="Start Date" value={formatCalendarDate(requirement.start_date)} />
                )}
              </DetailSection>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

const DetailSection: React.FC<{ title: string; children: React.ReactNode }> = ({ title, children }) => (
  <div>
    <h3 className="text-theme-text-primary mb-3 font-semibold">{title}</h3>
    <div className="space-y-2">{children}</div>
  </div>
);

const DetailRow: React.FC<{ label: string; value: string }> = ({ label, value }) => (
  <div className="flex justify-between gap-4">
    <span className="text-theme-text-muted shrink-0 text-sm">{label}:</span>
    <span className="text-theme-text-primary text-right text-sm font-medium">{value}</span>
  </div>
);

const TemplateModal: React.FC<{
  onClose: () => void;
  onSelect: (template: TrainingRequirementCreate) => void;
}> = ({ onClose, onSelect }) => {
  // Templates default to applies_to_all: true (or explicit membership types)
  // because a requirement with applies_to_all: false and no targeting applies
  // to nobody and vanishes from every member's compliance view. Selecting a
  // template opens the create form, where officers can narrow the assignment.
  //
  // A regulation that mandates one topic (HIPAA, bloodborne pathogens, hazmat)
  // is a Courses template, never an hours one: an hours requirement filtered
  // only by training type is met by an hour of anything of that type, so two
  // medical CE courses satisfied the HIPAA refresher. The officer links the
  // department's own course, the same way NIMS works below. The hour-total
  // templates (NFPA 1001/1500, NREMT) stay hours: any CE is what those count.
  const templates: TrainingRequirementCreate[] = [
    {
      name: 'NFPA 1001 Firefighter Annual Training',
      description: 'Annual continuing education for firefighters certified to NFPA 1001 Firefighter I & II',
      requirement_type: 'hours',
      training_type: 'continuing_education',
      required_hours: 36,
      frequency: 'annual',
      applies_to_all: true,
      due_date_type: 'calendar_period',
      period_start_month: 1,
      period_start_day: 1,
      source: 'national',
      registry_name: 'NFPA',
      registry_code: 'NFPA 1001',
    },
    {
      name: 'NFPA 1500 Occupational Safety Training',
      description: 'Annual occupational health and safety training required for all members',
      requirement_type: 'hours',
      training_type: 'continuing_education',
      required_hours: 8,
      frequency: 'annual',
      applies_to_all: true,
      due_date_type: 'calendar_period',
      period_start_month: 1,
      period_start_day: 1,
      source: 'national',
      registry_name: 'NFPA',
      registry_code: 'NFPA 1500',
    },
    {
      name: 'NREMT EMT Recertification',
      description:
        '40 hours of continuing education per 2-year National Registry cycle (national, local/state, and individual components)',
      requirement_type: 'hours',
      training_type: 'continuing_education',
      required_hours: 40,
      frequency: 'biannual',
      applies_to_all: true,
      due_date_type: 'rolling',
      rolling_period_months: 24,
      source: 'national',
      registry_name: 'NREMT',
      registry_code: 'NREMT',
    },
    {
      name: 'CPR/BLS Certification',
      description: 'Maintain a current CPR/BLS provider certification (2-year certification cycle)',
      requirement_type: 'certification',
      frequency: 'biannual',
      applies_to_all: true,
      due_date_type: 'rolling',
      rolling_period_months: 24,
    },
    {
      name: 'Hazmat Operations Refresher',
      description:
        'Annual hazardous materials operations-level refresher required by OSHA 29 CFR 1910.120. Link your hazmat refresher course from the course library.',
      requirement_type: 'courses',
      training_type: 'refresher',
      frequency: 'annual',
      applies_to_all: true,
      due_date_type: 'calendar_period',
      period_start_month: 1,
      period_start_day: 1,
      source: 'national',
      registry_name: 'OSHA',
      registry_code: '29 CFR 1910.120',
    },
    {
      name: 'Bloodborne Pathogens Annual Refresher',
      description:
        'Annual bloodborne pathogens and exposure control plan training required by OSHA 29 CFR 1910.1030 for members with occupational exposure. Link your bloodborne pathogens course from the course library.',
      requirement_type: 'courses',
      training_type: 'refresher',
      frequency: 'annual',
      applies_to_all: true,
      due_date_type: 'calendar_period',
      period_start_month: 1,
      period_start_day: 1,
      source: 'national',
      registry_name: 'OSHA',
      registry_code: '29 CFR 1910.1030',
    },
    {
      name: 'HIPAA Privacy & Security Awareness',
      description:
        'Annual HIPAA privacy and security training for all personnel with access to protected health information (patient care reports, EMS records). Link your HIPAA course from the course library.',
      requirement_type: 'courses',
      training_type: 'continuing_education',
      frequency: 'annual',
      applies_to_all: true,
      due_date_type: 'calendar_period',
      period_start_month: 1,
      period_start_day: 1,
      source: 'national',
      registry_name: 'HIPAA',
      registry_code: '45 CFR 164.530(b)',
    },
    {
      name: 'SCBA Fit Test & Respiratory Protection',
      description: 'Annual respirator fit testing and respiratory protection training required by OSHA 29 CFR 1910.134',
      requirement_type: 'checklist',
      checklist_items: toChecklistItems([
        'Medical clearance for respirator use current',
        'Annual quantitative/qualitative fit test passed',
        'SCBA donning, doffing, and emergency procedures reviewed',
        'Facepiece seal check and user maintenance reviewed',
      ]),
      frequency: 'annual',
      applies_to_all: true,
      due_date_type: 'calendar_period',
      period_start_month: 1,
      period_start_day: 1,
      source: 'national',
      registry_name: 'OSHA',
      registry_code: '29 CFR 1910.134',
    },
    {
      name: 'NIMS/ICS Initial Certification',
      // The four FEMA courses are named in the description rather than seeded
      // into required_courses: that field holds course-library ids, which are
      // per-department, so a starter template can't know them. The officer
      // links the matching library courses when applying the template.
      description:
        'One-time incident command system courses required for emergency responders under the National Incident Management System. Link ICS-100, ICS-200, IS-700, and IS-800 from the course library.',
      requirement_type: 'courses',
      training_type: 'certification',
      frequency: 'one_time',
      applies_to_all: true,
      source: 'national',
      registry_name: 'FEMA',
      registry_code: 'NIMS',
    },
    {
      name: 'New Member Orientation Checklist',
      description: 'One-time onboarding checklist for probationary members — completed once, never repeats',
      requirement_type: 'checklist',
      training_type: 'orientation',
      checklist_items: toChecklistItems([
        'Station tour and facility safety orientation',
        'PPE issued and fit checked',
        'SCBA fit test completed',
        'Radio and communications procedures reviewed',
        'Department SOPs/SOGs reviewed',
      ]),
      frequency: 'one_time',
      applies_to_all: false,
      required_membership_types: ['probationary'],
    },
  ];

  const dialogRef = useDialog<HTMLDivElement>({ onClose });

  return (
    <div
      className="modal-overlay z-50 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="template-modal-title"
      onKeyDown={(e) => {
        if (e.key === 'Escape') onClose();
      }}
    >
      <div ref={dialogRef} className="modal-panel max-h-[80dvh] w-full max-w-4xl overflow-y-auto p-6">
        <div className="mb-6 flex items-center justify-between">
          <div>
            <h2 id="template-modal-title" className="text-theme-text-primary text-xl font-bold">
              Select a Template
            </h2>
            <p className="text-theme-text-muted mt-1">
              Start from a common standard — you can review and adjust everything before saving
            </p>
          </div>
          <button
            onClick={onClose}
            className="hover:bg-theme-surface-hover text-theme-text-muted rounded-lg p-2 transition-colors"
            aria-label="Close dialog"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <div className="mb-6 grid grid-cols-1 gap-4 md:grid-cols-2">
          {templates.map((template, idx) => (
            <button
              key={idx}
              onClick={() => onSelect(template)}
              className="card hover:bg-theme-surface-hover p-4 text-left"
            >
              <h3 className="text-theme-text-primary mb-2 font-semibold">{template.name}</h3>
              <p className="text-theme-text-muted mb-3 text-sm">{template.description}</p>
              <div className="flex flex-wrap items-center gap-2 space-x-2">
                {/* Mirrors the requirement card's badge: a one-time template has no
                    due-date cycle, so "Calendar Period" misdescribed it. */}
                {template.frequency === 'one_time' ? (
                  <span className="rounded bg-teal-700 px-2 py-1 text-xs font-semibold text-white">One Time</span>
                ) : (
                  <span
                    className={`rounded px-2 py-1 text-xs font-semibold text-white ${
                      template.due_date_type === 'rolling' ? 'bg-purple-600' : 'bg-blue-600'
                    }`}
                  >
                    {template.due_date_type === 'rolling' ? 'Rolling' : 'Calendar Period'}
                  </span>
                )}
                {template.registry_name && (
                  <span className="rounded bg-blue-500/20 px-2 py-1 text-xs font-semibold text-blue-700 dark:text-blue-400">
                    {template.registry_name}
                  </span>
                )}
                {!!template.required_hours && (
                  <span className="text-theme-text-muted text-xs">{template.required_hours} hours</span>
                )}
                {template.checklist_items && (
                  <span className="text-theme-text-muted text-xs">{template.checklist_items.length} items</span>
                )}
                {template.required_courses && (
                  <span className="text-theme-text-muted text-xs">{template.required_courses.length} courses</span>
                )}
                <span className="text-theme-text-muted text-xs">{frequencyLabel(template.frequency)}</span>
              </div>
            </button>
          ))}
        </div>

        <div className="flex justify-end">
          <button
            onClick={onClose}
            className="bg-theme-surface-hover hover:bg-theme-surface-secondary text-theme-text-primary rounded-lg px-4 py-2 transition-colors"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
};

export default TrainingRequirementsPage;
