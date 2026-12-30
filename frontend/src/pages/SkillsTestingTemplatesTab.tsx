/**
 * Skills Testing - Templates Tab
 *
 * Renders inside the Training Admin Hub for managing skill evaluation templates.
 * Training officers use this to create, edit, publish, duplicate, and archive templates.
 */

import React, { useEffect, useState, useCallback, useRef } from 'react';
import { useNavigate } from 'react-router';
import toast from 'react-hot-toast';
import {
  ClipboardCheck,
  Plus,
  Search,
  FileText,
  Users,
  TrendingUp,
  BarChart3,
  Copy,
  Pencil,
  Printer,
  Trash2,
  Eye,
  Send,
  CheckCircle2,
  BookOpen,
} from 'lucide-react';
import { useAuthStore } from '../stores/authStore';
import { useSkillsTestingStore } from '../stores/skillsTestingStore';
import type { SkillTemplateListItem } from '../types/skillsTesting';
import { FormStatus } from '../constants/enums';
import { getErrorMessage } from '../utils/errorHandling';
import { ConfirmDialog } from '../components/ux';
import { SkillSheetLibraryModal } from '../components/training/SkillSheetLibraryModal';
import { LoadFailedNotice } from '../components/training/LoadFailedNotice';

// ── Shared sub-components ──────────────────────────────────────

const StatusBadge: React.FC<{ status: string }> = ({ status }) => {
  const styles: Record<string, string> = {
    draft: 'bg-yellow-100 text-yellow-800 dark:bg-yellow-900/30 dark:text-yellow-300',
    published: 'bg-green-100 text-green-800 dark:bg-green-900/30 dark:text-green-300',
    archived: 'bg-theme-surface-secondary text-theme-text-primary',
  };
  const labels: Record<string, string> = { draft: 'Draft', published: 'Published', archived: 'Archived' };

  return (
    <span
      className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ${styles[status] ?? styles['draft']}`}
    >
      {labels[status] ?? status.replace(/_/g, ' ')}
    </span>
  );
};

// The API sends null when nothing has been tested, or nothing tested carried
// points. Shown as 0% it read as a department failing every test, beside a
// pass rate of 100%.
const percentOrDash = (value: number | null | undefined): string =>
  value === null || value === undefined ? '—' : `${Math.round(value)}%`;

const SummaryCard: React.FC<{
  label: string;
  value: string | number;
  icon: React.ReactNode;
  color: string;
  /** Makes the tile the way into the work it counts. Only some are actionable —
   *  a pass rate is a fact, a queue is a job. */
  onClick?: () => void;
}> = ({ label, value, icon, color, onClick }) => {
  const body = (
    <div className="flex items-center justify-between">
      <div className="text-left">
        <p className="text-theme-text-muted text-sm">{label}</p>
        <p className="text-theme-text-primary mt-1 text-2xl font-bold">{value}</p>
      </div>
      <div className={`rounded-lg p-3 ${color}`}>{icon}</div>
    </div>
  );

  if (onClick) {
    return (
      <button onClick={onClick} className="card w-full p-4 hover:border-purple-500/60">
        {body}
      </button>
    );
  }

  return <div className="card p-4">{body}</div>;
};

const TemplateRow: React.FC<{
  template: SkillTemplateListItem;
  onEdit: () => void;
  onView: () => void;
  onPublish: () => void;
  onDuplicate: () => void;
  /** A duplicate of this template is on its way to the server. */
  duplicating: boolean;
  onPrint: () => void;
  onDelete: () => void;
}> = ({ template, onEdit, onView, onPublish, onDuplicate, duplicating, onPrint, onDelete }) => (
  <tr className="hover:bg-theme-surface-hover transition-colors">
    <td data-label="Template" className="rwd-table-lead px-4 py-3">
      <div>
        <p className="text-theme-text-primary font-medium">{template.name}</p>
        {template.description && (
          <p className="text-theme-text-muted line-clamp-2 text-sm md:line-clamp-1">{template.description}</p>
        )}
      </div>
    </td>
    <td data-label="Category" className="hidden px-4 py-3 md:table-cell">
      <span className="text-theme-text-muted text-sm">{template.category ?? '—'}</span>
    </td>
    <td data-label="Status" className="px-4 py-3">
      <div className="flex flex-wrap items-center gap-1.5">
        <StatusBadge status={template.status} />
        {template.visibility && template.visibility !== 'all_members' && (
          <span className="inline-flex items-center rounded-full bg-blue-100 px-2 py-0.5 text-xs font-medium text-blue-800 dark:bg-blue-900/30 dark:text-blue-300">
            {template.visibility === 'officers_only' ? 'Officers' : 'Assigned'}
          </span>
        )}
      </div>
    </td>
    <td data-label="Sections" className="hidden px-4 py-3 text-center lg:table-cell">
      <span className="text-theme-text-muted text-sm">{template.section_count}</span>
    </td>
    <td data-label="Criteria" className="hidden px-4 py-3 text-center lg:table-cell">
      <span className="text-theme-text-muted text-sm">{template.criteria_count}</span>
    </td>
    {/* rwd-table-lead drops the "Actions" prefix on a phone: beside it, five
        touch-sized buttons were wider than the card. The row of icons needs no
        label at the foot of the card. Wrapping is phone-only — at desktop widths
        the column sizes to its buttons, as it always has. */}
    <td data-label="Actions" className="rwd-table-lead px-4 py-3">
      <div className="flex items-center justify-end gap-1 max-md:min-w-0 max-md:flex-wrap">
        <button
          aria-label="View"
          onClick={onView}
          className="hover:bg-theme-surface-hover touch:min-h-11 touch:min-w-11 inline-flex items-center justify-center rounded-sm p-1.5 transition-colors"
          title="View"
        >
          <Eye className="text-theme-text-muted h-4 w-4" />
        </button>
        {/* The server refuses to change or re-archive an archived sheet. */}
        {template.status !== FormStatus.ARCHIVED && (
          <button
            aria-label="Edit"
            onClick={onEdit}
            className="hover:bg-theme-surface-hover touch:min-h-11 touch:min-w-11 inline-flex items-center justify-center rounded-sm p-1.5 transition-colors"
            title="Edit"
          >
            <Pencil className="text-theme-text-muted h-4 w-4" />
          </button>
        )}
        {template.status === FormStatus.DRAFT && (
          <button
            aria-label="Publish"
            onClick={onPublish}
            className="hover:bg-theme-surface-hover touch:min-h-11 touch:min-w-11 inline-flex items-center justify-center rounded-sm p-1.5 transition-colors"
            title="Publish"
          >
            <Send className="h-4 w-4 text-green-700 dark:text-green-600" />
          </button>
        )}
        <button
          aria-label="Duplicate"
          onClick={onDuplicate}
          disabled={duplicating}
          className="hover:bg-theme-surface-hover touch:min-h-11 touch:min-w-11 inline-flex items-center justify-center rounded-sm p-1.5 transition-colors disabled:cursor-not-allowed disabled:opacity-50"
          title="Duplicate"
        >
          <Copy className="text-theme-text-muted h-4 w-4" />
        </button>
        {/* The paper fallback for a burn tower or apparatus bay with no signal.
            Offered on drafts too — an author proofreads a sheet far more
            easily on the printed form than in the builder. */}
        <button
          aria-label="Print blank sheet"
          onClick={onPrint}
          className="hover:bg-theme-surface-hover touch:min-h-11 touch:min-w-11 inline-flex items-center justify-center rounded-sm p-1.5 transition-colors"
          title="Print blank sheet"
        >
          <Printer className="text-theme-text-muted h-4 w-4" />
        </button>
        {template.status !== FormStatus.ARCHIVED && (
          <button
            aria-label="Archive"
            onClick={onDelete}
            className="hover:bg-theme-surface-hover touch:min-h-11 touch:min-w-11 inline-flex items-center justify-center rounded-sm p-1.5 transition-colors"
            title="Archive"
          >
            <Trash2 className="h-4 w-4 text-red-500" />
          </button>
        )}
      </div>
    </td>
  </tr>
);

// ── Main component ─────────────────────────────────────────────

const SkillsTestingTemplatesTab: React.FC = () => {
  const navigate = useNavigate();
  const checkPermission = useAuthStore((s) => s.checkPermission);
  // The API reports the review queue to training.manage holders only (a
  // member gets 0, since the count is of other people's evaluations), so the
  // card is shown to the people it counts for and nobody else.
  const canValidate = checkPermission('training.manage');
  const {
    templates,
    templatesLoading,
    templatesError,
    loadTemplates,
    deleteTemplate,
    publishTemplate,
    duplicateTemplate,
    summary,
    summaryLoading,
    loadSummary,
  } = useSkillsTestingStore();
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('');
  // Held as the whole row, not just an id, so the confirmation can name the
  // template the officer is about to publish or archive. A bare "this template"
  // is no help on a screen listing a dozen of them.
  const [publishTarget, setPublishTarget] = useState<SkillTemplateListItem | null>(null);
  const [archiveTarget, setArchiveTarget] = useState<SkillTemplateListItem | null>(null);
  const [busy, setBusy] = useState(false);
  const [libraryOpen, setLibraryOpen] = useState(false);
  const duplicatingRef = useRef(false);
  const [duplicatingId, setDuplicatingId] = useState<string | null>(null);

  const reloadTemplates = useCallback(
    () => loadTemplates(statusFilter ? { status: statusFilter } : undefined),
    [loadTemplates, statusFilter]
  );

  useEffect(() => {
    void reloadTemplates();
    void loadSummary();
  }, [reloadTemplates, loadSummary]);

  const filteredTemplates = templates.filter(
    (t) =>
      t.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
      (t.category ?? '').toLowerCase().includes(searchQuery.toLowerCase())
  );

  const handlePublish = useCallback(async () => {
    if (!publishTarget) return;
    setBusy(true);
    try {
      await publishTemplate(publishTarget.id);
      setPublishTarget(null);
      void loadTemplates(statusFilter ? { status: statusFilter } : undefined);
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Failed to publish template'));
    } finally {
      setBusy(false);
    }
  }, [publishTarget, publishTemplate, loadTemplates, statusFilter]);

  const handleDuplicate = useCallback(
    async (id: string) => {
      // Each request makes another copy, so a second tap while the first is out
      // would leave two. The ref guards (two taps can land before the re-render
      // that disables the button); the state disables it.
      if (duplicatingRef.current) return;
      duplicatingRef.current = true;
      setDuplicatingId(id);
      try {
        const newTemplate = await duplicateTemplate(id);
        void navigate(`/training/skills-testing/templates/${newTemplate.id}/edit`);
      } catch (err: unknown) {
        toast.error(getErrorMessage(err, 'Failed to duplicate template'));
      } finally {
        duplicatingRef.current = false;
        setDuplicatingId(null);
      }
    },
    [duplicateTemplate, navigate]
  );

  const handleArchive = useCallback(async () => {
    if (!archiveTarget) return;
    setBusy(true);
    try {
      await deleteTemplate(archiveTarget.id);
      setArchiveTarget(null);
    } catch (err: unknown) {
      // The dialog stays open so the officer can retry or cancel.
      toast.error(getErrorMessage(err, 'Failed to archive template'));
    } finally {
      setBusy(false);
    }
  }, [archiveTarget, deleteTemplate]);

  return (
    <div className="py-6">
      {/* Summary Cards */}
      {!summaryLoading && summary && (
        <div className={`mb-6 grid grid-cols-2 gap-4 ${canValidate ? 'lg:grid-cols-5' : 'lg:grid-cols-4'}`}>
          <SummaryCard
            label="Templates"
            value={summary.total_templates}
            icon={<FileText className="h-5 w-5 text-blue-600" />}
            color="bg-blue-100 dark:bg-blue-900/30"
          />
          <SummaryCard
            label="Tests This Month"
            value={summary.tests_this_month}
            icon={<Users className="h-5 w-5 text-purple-600" />}
            color="bg-purple-100 dark:bg-purple-900/30"
          />
          {/* Always on for an officer, zero included: a queue that only
              appeared while non-empty also hid the pass rate whenever it did,
              and an empty queue is worth knowing at a glance. */}
          {canValidate && (
            <SummaryCard
              label="Needs Validation"
              value={summary.pending_validation ?? 0}
              icon={<CheckCircle2 className="h-5 w-5 text-purple-600" />}
              color="bg-purple-100 dark:bg-purple-900/30"
              // A way into the queue, not only a count of it: the tile opens
              // the Test Records tab filtered to exactly those tests.
              onClick={() => void navigate('/training/admin?page=skills-testing&tab=tests&status=pending_validation')}
            />
          )}
          <SummaryCard
            label="Pass Rate"
            value={percentOrDash(summary.pass_rate)}
            icon={<TrendingUp className="h-5 w-5 text-green-700 dark:text-green-600" />}
            color="bg-green-100 dark:bg-green-900/30"
          />
          <SummaryCard
            label="Avg Score"
            value={percentOrDash(summary.average_score)}
            icon={<BarChart3 className="h-5 w-5 text-orange-700 dark:text-orange-600" />}
            color="bg-orange-100 dark:bg-orange-900/30"
          />
        </div>
      )}

      {/* Toolbar */}
      <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:flex-wrap">
        <div className="field-min relative flex-1">
          <Search className="text-theme-text-muted absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2" />
          <input
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            type="text"
            aria-label="Search templates..."
            placeholder="Search templates..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="form-input placeholder:text-theme-text-muted pr-4 pl-10"
          />
        </div>
        <div className="flex flex-wrap gap-2">
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="form-input flex-1 px-3"
            // Inline: index.css resets min-width on phone-width selects in unlayered CSS.
            style={{ minWidth: '9.5rem' }}
            aria-label="Filter by status"
          >
            <option value="">All Statuses</option>
            <option value="draft">Draft</option>
            <option value="published">Published</option>
            <option value="archived">Archived</option>
          </select>
          <button
            onClick={() => setLibraryOpen(true)}
            className="border-theme-surface-border text-theme-text-primary hover:bg-theme-surface-hover flex shrink-0 items-center gap-2 rounded-lg border px-3 py-2 text-sm font-medium whitespace-nowrap transition-colors"
          >
            <BookOpen className="h-4 w-4" />
            <span className="hidden sm:inline">Add from library</span>
            <span className="sm:hidden">Library</span>
          </button>
          <button
            onClick={() => void navigate('/training/skills-testing/templates/new')}
            className="btn-primary flex shrink-0 items-center gap-2 font-medium whitespace-nowrap"
          >
            <Plus className="h-4 w-4" />
            <span className="hidden sm:inline">New Template</span>
            <span className="sm:hidden">New</span>
          </button>
        </div>
      </div>

      {/* Templates Table */}
      {templatesLoading ? (
        <div className="flex justify-center py-12" role="status" aria-live="polite">
          <div className="h-8 w-8 animate-spin rounded-full border-t-2 border-b-2 border-red-500" />
        </div>
      ) : templatesError ? (
        // Not the empty library: offering "Browse the sheet library" on a load
        // that failed invites importing sheets the department already has.
        <LoadFailedNotice message={templatesError} onRetry={() => void reloadTemplates()} />
      ) : filteredTemplates.length === 0 ? (
        <div className="card px-4 py-12 text-center">
          <ClipboardCheck className="text-theme-text-muted mx-auto mb-3 h-12 w-12" />
          <p className="text-theme-text-muted">No templates found</p>
          {/* Where a new department actually lands, so the library is offered
              first: copying a ready-made NREMT sheet is a shorter path to a
              first evaluation than authoring one from a blank form. */}
          <div className="mt-4 flex flex-wrap justify-center gap-2">
            <button onClick={() => setLibraryOpen(true)} className="btn-primary text-sm">
              Browse the sheet library
            </button>
            <button
              onClick={() => void navigate('/training/skills-testing/templates/new')}
              className="border-theme-surface-border text-theme-text-primary hover:bg-theme-surface-hover min-h-11 rounded-lg border px-4 py-2 text-sm font-medium transition-colors"
            >
              Start from scratch
            </button>
          </div>
        </div>
      ) : (
        <div className="card overflow-hidden">
          <div className="rwd-table-container overflow-x-auto">
            {/* Reflows to one card per template when this wrapper is under
                64rem — a phone, or a tablet with the side navigation open.
                Scrolled sideways, the name was left a few characters wide and
                half the actions sat off the edge of the card. */}
            <table className="rwd-table rwd-table-wide w-full">
              <thead>
                <tr className="border-theme-surface-border border-b">
                  <th
                    scope="col"
                    className="text-theme-text-muted px-4 py-3 text-left text-xs font-medium tracking-wider uppercase"
                  >
                    Template
                  </th>
                  <th
                    scope="col"
                    className="text-theme-text-muted hidden px-4 py-3 text-left text-xs font-medium tracking-wider uppercase md:table-cell"
                  >
                    Category
                  </th>
                  <th
                    scope="col"
                    className="text-theme-text-muted px-4 py-3 text-left text-xs font-medium tracking-wider uppercase"
                  >
                    Status
                  </th>
                  <th
                    scope="col"
                    className="text-theme-text-muted hidden px-4 py-3 text-center text-xs font-medium tracking-wider uppercase lg:table-cell"
                  >
                    Sections
                  </th>
                  <th
                    scope="col"
                    className="text-theme-text-muted hidden px-4 py-3 text-center text-xs font-medium tracking-wider uppercase lg:table-cell"
                  >
                    Criteria
                  </th>
                  <th
                    scope="col"
                    className="text-theme-text-muted px-4 py-3 text-right text-xs font-medium tracking-wider uppercase"
                  >
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody className="divide-theme-surface-border divide-y">
                {filteredTemplates.map((template) => (
                  <TemplateRow
                    key={template.id}
                    template={template}
                    onEdit={() => void navigate(`/training/skills-testing/templates/${template.id}/edit`)}
                    onView={() => void navigate(`/training/skills-testing/templates/${template.id}`)}
                    onPublish={() => setPublishTarget(template)}
                    onDuplicate={() => void handleDuplicate(template.id)}
                    // One copy at a time: every row's button is disabled
                    // while one runs, matching the guard in handleDuplicate.
                    duplicating={duplicatingId !== null}
                    // A new tab: the print view calls window.print() on load,
                    // and navigating the current tab would drop an officer out
                    // of the templates list to get back to a print dialog.
                    onPrint={() =>
                      window.open(
                        `/training/skills-testing/print/template?id=${encodeURIComponent(template.id)}`,
                        '_blank',
                        'noopener'
                      )
                    }
                    onDelete={() => setArchiveTarget(template)}
                  />
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <SkillSheetLibraryModal
        isOpen={libraryOpen}
        onClose={() => setLibraryOpen(false)}
        onImported={() => {
          // Imported sheets land as drafts, so reloading the filter the user
          // already had would show nothing new under Published or Archived and
          // read as a failed import. Move the view to what the import actually
          // produced — which is also where the next step is, since a draft has
          // to be reviewed and published before anyone can test against it.
          setStatusFilter('draft');
          // Explicitly, not via the statusFilter effect: setting state to the
          // value it already holds re-renders nothing, so an import made while
          // already filtered to Draft would not refresh.
          void loadTemplates({ status: 'draft' });
          void loadSummary();
        }}
      />

      <ConfirmDialog
        isOpen={publishTarget !== null}
        onClose={() => setPublishTarget(null)}
        onConfirm={() => void handlePublish()}
        title="Publish this template?"
        message={`"${publishTarget?.name ?? ''}" becomes available to start tests from. Each test keeps a copy of the template it was taken against, so later edits never re-score a test already run.`}
        cancelLabel="Not yet"
        confirmLabel="Publish"
        variant="info"
        loading={busy}
      />

      <ConfirmDialog
        isOpen={archiveTarget !== null}
        onClose={() => setArchiveTarget(null)}
        onConfirm={() => void handleArchive()}
        title="Archive this template?"
        message={`"${archiveTarget?.name ?? ''}" stops appearing when starting a new test. It is not deleted — tests already taken against it keep their scorecards, and you can still find it under the Archived filter. An archived template cannot be brought back; duplicate it to use it again.`}
        cancelLabel="Keep it"
        confirmLabel="Archive"
        variant="warning"
        loading={busy}
      />
    </div>
  );
};

export default SkillsTestingTemplatesTab;
