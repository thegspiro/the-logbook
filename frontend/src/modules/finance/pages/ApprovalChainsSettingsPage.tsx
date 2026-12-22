/**
 * Approval Chains Settings Page
 *
 * Create approval chains, edit a chain's name, description and active flag,
 * and add, edit, reorder and delete its steps.
 * Protected by finance.configure_approvals permission.
 *
 * Also flags approval steps nobody can act on (a position that no longer
 * exists, a departed member, nobody active), from the backend's
 * approver-coverage report — the same matching rule approve / deny enforce,
 * so this page does not re-derive it.
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Plus, Trash2, ChevronDown, ChevronRight, ChevronUp, AlertTriangle, GitBranch, Pencil } from 'lucide-react';
import toast from 'react-hot-toast';
import { useSubmitGuard } from '@/hooks/useSubmitGuard';
import { formatCurrencyWhole } from '@/utils/currencyFormatting';
import { getErrorMessage } from '@/utils/errorHandling';
import { StepRenumberError, useFinanceStore } from '../store/financeStore';
import { SkeletonPage } from '@/components/ux/Skeleton';
import { AdminPageHeader } from '@/components/admin/AdminPageHeader';
import { DualApprovalSettingsCard } from '../components/DualApprovalSettingsCard';
import { SubstantiationSettingsCard } from '../components/SubstantiationSettingsCard';
import { MileageRateSettingsCard } from '../components/MileageRateSettingsCard';
import { FundOverspendSettingsCard } from '../components/FundOverspendSettingsCard';
import { AdvanceReturnMethodSettingsCard } from '../components/AdvanceReturnMethodSettingsCard';
import { EmptyState } from '@/components/ux/EmptyState';
import { ApprovalEntityType, ApprovalStepType, ApproverCoverageProblem, ApproverType } from '../types';
import type { ApprovalChain, ApprovalChainStep, ApprovalChainUpdatePayload, ApproverCoverageRow } from '../types';
import { approvalChainService } from '../services/api';
import { ApprovalStepDialog } from '../components/ApprovalStepDialog';
import { ApprovalChainEditDialog } from '../components/ApprovalChainEditDialog';
import { useApproverOptions } from '../hooks/useApproverOptions';
import type { ApproverOptions } from '../hooks/useApproverOptions';
import { buildStepCreatePayload, buildStepUpdatePayload, stepToFormValues } from '../utils/approvalStepForm';
import type { StepFormValues } from '../utils/approvalStepForm';

import { useConfirm } from '../../../contexts/ConfirmContext';
import { CHAIN_RANGE_HINT, chainRangeError } from '../utils/approvalChainRange';
import { MAX_MONEY_AMOUNT } from '../utils/moneyLimits';
// =============================================================================
// Constants
// =============================================================================

const ENTITY_TYPE_LABELS: Record<string, string> = {
  [ApprovalEntityType.PURCHASE_REQUEST]: 'Purchase Requests',
  [ApprovalEntityType.EXPENSE_REPORT]: 'Expense Reports',
  [ApprovalEntityType.CHECK_REQUEST]: 'Check Requests',
  [ApprovalEntityType.REIMBURSEMENT_REQUEST]: 'Reimbursement Requests',
};

const STEP_TYPE_LABELS: Record<string, string> = {
  [ApprovalStepType.APPROVAL]: 'Approval',
  [ApprovalStepType.NOTIFICATION]: 'Notification',
};

const APPROVER_TYPE_LABELS: Record<string, string> = {
  [ApproverType.POSITION]: 'Position',
  [ApproverType.PERMISSION]: 'Permission',
  [ApproverType.SPECIFIC_USER]: 'Member',
  [ApproverType.EMAIL]: 'Email',
};

const inputClass = 'form-input';
const selectClass = inputClass;
const labelClass = 'form-label';

const iconButtonClass =
  'text-theme-text-secondary hover:bg-theme-surface-hover hover:text-theme-text-primary inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded disabled:cursor-not-allowed disabled:opacity-40';

/** The approver as a person would name it: a position's name rather than its slug, a member's name rather than their id. */
function approverLabel(step: ApprovalChainStep, options: ApproverOptions): string {
  const value = step.approverValue || '';
  const list =
    step.approverType === ApproverType.POSITION
      ? options.positions
      : step.approverType === ApproverType.SPECIFIC_USER
        ? options.users
        : null;
  return list?.find((o) => o.value === value)?.label || value;
}

const NO_VALUE_TEXT: Partial<Record<ApproverType, string>> = {
  [ApproverType.POSITION]: 'No position chosen',
  [ApproverType.SPECIFIC_USER]: 'No member chosen',
  [ApproverType.PERMISSION]: 'No permission chosen',
  [ApproverType.EMAIL]: 'No email address entered',
};

const NOT_FOUND_TEXT: Partial<Record<ApproverType, string>> = {
  [ApproverType.POSITION]: 'That position no longer exists',
  [ApproverType.SPECIFIC_USER]: 'That member no longer exists',
  [ApproverType.PERMISSION]: 'That permission no longer exists',
};

/** Plain words for a coverage problem code. */
function coverageProblemText(row: ApproverCoverageRow): string {
  const type = row.approverType ?? undefined;
  switch (row.problem) {
    case ApproverCoverageProblem.NO_VALUE:
      return (type && NO_VALUE_TEXT[type]) || 'No position or member chosen';
    case ApproverCoverageProblem.NOT_FOUND:
      return (type && NOT_FOUND_TEXT[type]) || 'That position, member or permission no longer exists';
    case ApproverCoverageProblem.INVALID_EMAIL:
      return 'Not a valid email address';
    case ApproverCoverageProblem.NO_ACTIVE_MEMBERS:
    default:
      return 'No active member can act on this step';
  }
}

const requestsWaiting = (count: number) => `${String(count)} request${count === 1 ? '' : 's'} waiting`;

/** Nothing for a step with no coverage problem. */
const CoverageWarning: React.FC<{ row: ApproverCoverageRow | undefined }> = ({ row }) =>
  row ? (
    <div className="mt-1 flex flex-wrap items-center gap-2 text-xs">
      <span className="badge gap-1 bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300">
        <AlertTriangle className="h-3 w-3" aria-hidden="true" />
        {coverageProblemText(row)}
      </span>
      {row.pendingRequestCount > 0 && (
        <span className="font-medium text-amber-800 dark:text-amber-300">
          {requestsWaiting(row.pendingRequestCount)}
        </span>
      )}
    </div>
  ) : null;

// =============================================================================
// Chain Card Component
// =============================================================================

interface ChainCardProps {
  chain: ApprovalChain;
  /** The budget category the chain is limited to, by name, or null. */
  categoryName: string | null;
  busy: boolean;
  approverOptions: ApproverOptions;
  /** Coverage rows with a problem, by step id. */
  coverageProblems: Map<string, ApproverCoverageRow>;
  onDelete: (id: string) => void;
  onEdit: (chain: ApprovalChain) => void;
  onAddStep: (chain: ApprovalChain) => void;
  onEditStep: (chain: ApprovalChain, step: ApprovalChainStep) => void;
  onDeleteStep: (chain: ApprovalChain, step: ApprovalChainStep) => void;
  onMoveStep: (chain: ApprovalChain, step: ApprovalChainStep, direction: 'up' | 'down') => void;
}

const ChainCard: React.FC<ChainCardProps> = ({
  chain,
  categoryName,
  busy,
  approverOptions,
  coverageProblems,
  onDelete,
  onEdit,
  onAddStep,
  onEditStep,
  onDeleteStep,
  onMoveStep,
}) => {
  const [expanded, setExpanded] = useState(false);

  const sortedSteps = [...chain.steps].sort(
    (a, b) => a.stepOrder - b.stepOrder || a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id)
  );
  const problemCount = chain.steps.filter((s) => coverageProblems.has(s.id)).length;

  return (
    <div className="card">
      {/* Header. The row wraps, and the name keeps a minimum width, so the
          step count and buttons drop below it on a phone instead of
          squeezing it to a word a line. */}
      <div className="flex flex-wrap items-center justify-between gap-2 p-4">
        <button
          type="button"
          onClick={() => setExpanded(!expanded)}
          className="touch:min-h-11 flex min-w-[14rem] flex-1 items-center gap-3 text-left"
          aria-expanded={expanded}
        >
          {expanded ? (
            <ChevronDown className="text-theme-text-secondary h-4 w-4" />
          ) : (
            <ChevronRight className="text-theme-text-secondary h-4 w-4" />
          )}
          <div>
            <h3 className="text-theme-text-primary font-semibold">{chain.name}</h3>
            <div className="text-theme-text-secondary mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
              <span>{ENTITY_TYPE_LABELS[chain.appliesTo] ?? chain.appliesTo}</span>
              {categoryName && (
                <>
                  <span className="text-theme-text-secondary/50">|</span>
                  <span>Category: {categoryName}</span>
                </>
              )}
              {chain.minAmount != null && (
                <>
                  <span className="text-theme-text-secondary/50">|</span>
                  <span>Min: {formatCurrencyWhole(chain.minAmount)}</span>
                </>
              )}
              {chain.maxAmount != null && (
                <>
                  <span className="text-theme-text-secondary/50">|</span>
                  <span>Max: {formatCurrencyWhole(chain.maxAmount)}</span>
                </>
              )}
              {chain.isDefault && (
                <span className="rounded bg-blue-100 px-1.5 py-0.5 text-xs font-medium text-blue-700 dark:bg-blue-500/20 dark:text-blue-400">
                  Default
                </span>
              )}
              {!chain.isActive && (
                <span className="rounded bg-gray-100 px-1.5 py-0.5 text-xs font-medium text-gray-600 dark:bg-gray-500/20 dark:text-gray-400">
                  Inactive
                </span>
              )}
              {problemCount > 0 && (
                <span className="rounded bg-amber-100 px-1.5 py-0.5 text-xs font-medium text-amber-800 dark:bg-amber-500/20 dark:text-amber-300">
                  {problemCount === 1 ? '1 step needs an approver' : `${String(problemCount)} steps need an approver`}
                </span>
              )}
            </div>
          </div>
        </button>
        <div className="ml-auto flex items-center gap-1">
          <span className="text-theme-text-secondary mr-1 text-xs">
            {chain.steps.length} step{chain.steps.length !== 1 ? 's' : ''}
          </span>
          <button
            type="button"
            onClick={() => onEdit(chain)}
            disabled={busy}
            className={iconButtonClass}
            aria-label={`Edit chain ${chain.name}`}
            title="Edit chain"
          >
            <Pencil className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => onDelete(chain.id)}
            disabled={busy}
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded text-red-700 hover:bg-red-50 hover:text-red-800 disabled:cursor-not-allowed disabled:opacity-40 dark:text-red-400 dark:hover:bg-red-500/10"
            aria-label={`Delete chain ${chain.name}`}
            title="Delete chain"
          >
            <Trash2 className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Steps (expanded) */}
      {expanded && (
        <div className="border-theme-surface-border border-t p-4">
          {chain.description && <p className="text-theme-text-secondary mb-3 text-sm">{chain.description}</p>}

          {sortedSteps.length === 0 ? (
            <p className="text-theme-text-secondary text-sm">
              No steps yet. Requests routed to this chain get no approval steps.
            </p>
          ) : (
            <ol className="space-y-2" aria-label={`Steps in ${chain.name}`}>
              {sortedSteps.map((step, index) => (
                // On a phone the four 44px buttons would take most of the
                // row and leave the step's details a few letters wide, so
                // the details fill the row and the buttons wrap below them.
                <li key={step.id} className="flex flex-wrap items-center gap-2 sm:flex-nowrap">
                  <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-red-100 text-xs font-bold text-red-700 dark:bg-red-500/20 dark:text-red-400">
                    {index + 1}
                  </div>
                  <div className="border-theme-surface-border min-w-0 flex-1 basis-[calc(100%-2rem)] rounded border p-2 sm:basis-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-theme-text-primary text-sm font-medium">{step.name}</span>
                      <span
                        className={`rounded px-1.5 py-0.5 text-xs font-medium ${
                          step.stepType === ApprovalStepType.NOTIFICATION
                            ? 'bg-blue-100 text-blue-700 dark:bg-blue-500/20 dark:text-blue-400'
                            : 'bg-green-100 text-green-700 dark:bg-green-500/20 dark:text-green-400'
                        }`}
                      >
                        {STEP_TYPE_LABELS[step.stepType] ?? step.stepType}
                      </span>
                      {step.approverType && (
                        <span className="text-theme-text-secondary text-xs wrap-anywhere">
                          {APPROVER_TYPE_LABELS[step.approverType] ?? step.approverType}
                          {step.approverValue ? `: ${approverLabel(step, approverOptions)}` : ''}
                        </span>
                      )}
                    </div>
                    <CoverageWarning row={coverageProblems.get(step.id)} />
                    {step.autoApproveUnder != null && (
                      <p className="text-theme-text-secondary mt-0.5 text-xs">
                        Auto-approves under {formatCurrencyWhole(step.autoApproveUnder)}
                      </p>
                    )}
                  </div>
                  <div className="flex w-full shrink-0 flex-wrap items-center justify-end sm:w-auto">
                    <button
                      type="button"
                      onClick={() => onMoveStep(chain, step, 'up')}
                      disabled={busy || index === 0}
                      className={iconButtonClass}
                      aria-label={`Move ${step.name} up`}
                      title="Move up"
                    >
                      <ChevronUp className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onMoveStep(chain, step, 'down')}
                      disabled={busy || index === sortedSteps.length - 1}
                      className={iconButtonClass}
                      aria-label={`Move ${step.name} down`}
                      title="Move down"
                    >
                      <ChevronDown className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onEditStep(chain, step)}
                      disabled={busy}
                      className={iconButtonClass}
                      aria-label={`Edit ${step.name}`}
                      title="Edit step"
                    >
                      <Pencil className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteStep(chain, step)}
                      disabled={busy}
                      className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded text-red-700 hover:bg-red-50 hover:text-red-800 disabled:cursor-not-allowed disabled:opacity-40 dark:text-red-400 dark:hover:bg-red-500/10"
                      aria-label={`Delete ${step.name}`}
                      title="Delete step"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </li>
              ))}
            </ol>
          )}

          <p className="text-theme-text-secondary mt-3 text-xs">
            A request gets this chain&rsquo;s steps when it is submitted, so a step you add applies only to requests
            submitted after that. Editing, reordering, or deleting a step also affects requests already waiting on this
            chain.
          </p>

          <button
            type="button"
            onClick={() => onAddStep(chain)}
            disabled={busy}
            className="btn-secondary mt-3 inline-flex items-center gap-2"
          >
            <Plus className="h-4 w-4" />
            Add step
          </button>
        </div>
      )}
    </div>
  );
};

// =============================================================================
// Main Page Component
// =============================================================================

const ApprovalChainsSettingsPage: React.FC = () => {
  const { confirm } = useConfirm();
  const {
    approvalChains,
    approvalChainsLoad,
    budgetCategories,
    isLoading,
    error,
    fetchApprovalChains,
    fetchBudgetCategories,
    createApprovalChain,
    deleteApprovalChain,
    updateApprovalChain,
    addChainStep,
    updateChainStep,
    deleteChainStep,
    moveChainStep,
  } = useFinanceStore();

  const [showCreateForm, setShowCreateForm] = useState(false);
  const { busy, run } = useSubmitGuard();
  const approverOptions = useApproverOptions();
  const [stepDialog, setStepDialog] = useState<{ chain: ApprovalChain; step: ApprovalChainStep | null } | null>(null);
  const [editingChain, setEditingChain] = useState<ApprovalChain | null>(null);
  const [formData, setFormData] = useState({
    name: '',
    description: '',
    appliesTo: ApprovalEntityType.PURCHASE_REQUEST as ApprovalEntityType,
    minAmount: '',
    maxAmount: '',
    budgetCategoryId: '',
    isDefault: false,
  });

  // `null` until loaded; `'failed'` when the report could not be read, which
  // is said rather than shown as "every step is covered".
  const [coverage, setCoverage] = useState<ApproverCoverageRow[] | 'failed' | null>(null);
  const coverageRequest = useRef(0);
  const refreshCoverage = useCallback(async () => {
    // Mutations can overlap a slower earlier read; only the latest answers.
    const request = ++coverageRequest.current;
    try {
      const rows = await approvalChainService.getApproverCoverage();
      if (request === coverageRequest.current) setCoverage(rows);
    } catch {
      if (request === coverageRequest.current) setCoverage('failed');
    }
  }, []);

  useEffect(() => {
    void fetchApprovalChains();
    void fetchBudgetCategories();
    void refreshCoverage();
  }, [fetchApprovalChains, fetchBudgetCategories, refreshCoverage]);

  const coverageProblems = new Map<string, ApproverCoverageRow>(
    Array.isArray(coverage) ? coverage.filter((row) => row.problem !== null).map((row) => [row.stepId, row]) : []
  );

  const handleCreate = () =>
    run(async () => {
      if (!formData.name.trim()) {
        toast.error('Chain name is required');
        return;
      }
      const rangeError = chainRangeError(formData.minAmount, formData.maxAmount);
      if (rangeError) {
        toast.error(rangeError);
        return;
      }

      try {
        await createApprovalChain({
          name: formData.name.trim(),
          description: formData.description.trim() || undefined,
          applies_to: formData.appliesTo,
          min_amount: formData.minAmount || undefined,
          max_amount: formData.maxAmount || undefined,
          budget_category_id: formData.budgetCategoryId || undefined,
          is_default: formData.isDefault,
        });
        toast.success('Approval chain created');
        setShowCreateForm(false);
        setFormData({
          name: '',
          description: '',
          appliesTo: ApprovalEntityType.PURCHASE_REQUEST,
          minAmount: '',
          maxAmount: '',
          budgetCategoryId: '',
          isDefault: false,
        });
      } catch {
        // Error handled by store
      } finally {
        void refreshCoverage();
      }
    });

  const handleDelete = async (id: string) => {
    // A request's approval history is stored against the chain and goes with
    // it, so the backend refuses to delete a chain any request has used and
    // says why; that message is shown as is.
    if (
      !(await confirm({
        title: 'Delete approval chain',
        message: (
          <div className="space-y-2">
            <p>Only a chain that no request has been routed through yet can be deleted.</p>
            <p>
              If requests have used it, deleting would erase their approval history, so it is refused. Turn the chain
              off instead: edit it and clear Active. Nothing new is routed through it, and the history is kept.
            </p>
          </div>
        ),
        confirmLabel: 'Delete',
        cancelLabel: 'Keep it',
      }))
    ) {
      return;
    }
    await run(async () => {
      try {
        await deleteApprovalChain(id);
        toast.success('Approval chain deleted');
      } catch (err: unknown) {
        toast.error(getErrorMessage(err, 'Could not delete the chain.'));
      } finally {
        void refreshCoverage();
      }
    });
  };

  // The dialog handles a refusal itself (a refused field stays flagged on it
  // while the rest saves), so this only sends and refreshes.
  const saveChain = async (data: ApprovalChainUpdatePayload) => {
    if (!editingChain) return;
    try {
      await updateApprovalChain(editingChain.id, data);
    } finally {
      void refreshCoverage();
    }
  };

  const handleSaveStep = (values: StepFormValues) =>
    run(async () => {
      if (!stepDialog) return;
      const { chain, step } = stepDialog;
      try {
        if (step) {
          await updateChainStep(chain.id, step.id, buildStepUpdatePayload(values));
          toast.success('Step saved');
        } else {
          const nextOrder = chain.steps.reduce((max, s) => Math.max(max, s.stepOrder), 0) + 1;
          await addChainStep(chain.id, buildStepCreatePayload(values, nextOrder));
          toast.success('Step added');
        }
        setStepDialog(null);
      } finally {
        void refreshCoverage();
      }
      // No catch: a failed save rejects into ApprovalStepDialog, which puts a
      // 422 on the field it names and shows anything else (a refused approver
      // value, in the API's own words) inside the dialog, still open to
      // correct it (forms review F-3). A toast here swallowed it behind the
      // dialog.
    });

  const handleDeleteStep = async (chain: ApprovalChain, step: ApprovalChainStep) => {
    // Every request routed through a chain gets a record for each of its
    // steps, and those records cascade with the step, so delete_chain_step
    // refuses a step any request has used. A step added since the chain was
    // last used has none and deletes.
    if (
      !(await confirm({
        title: 'Delete step',
        message: (
          <div className="space-y-2">
            <p>
              &ldquo;{step.name}&rdquo; can be deleted only if no request has been routed through it yet, such as a step
              added since the chain was last used.
            </p>
            <p>
              If requests have used it, deleting is refused so the record of who approved or denied it is kept. To
              change who approves future requests, edit the step, or set up a new chain and turn this one off.
            </p>
          </div>
        ),
        confirmLabel: 'Delete step',
        cancelLabel: 'Keep it',
      }))
    ) {
      return;
    }
    await run(async () => {
      try {
        await deleteChainStep(chain.id, step.id);
        toast.success('Step deleted');
      } catch (err: unknown) {
        toast.error(
          err instanceof StepRenumberError
            ? `${err.message} Check the order below.`
            : getErrorMessage(err, 'Could not delete the step.')
        );
      } finally {
        void refreshCoverage();
      }
    });
  };

  const handleMoveStep = (chain: ApprovalChain, step: ApprovalChainStep, direction: 'up' | 'down') =>
    run(async () => {
      try {
        await moveChainStep(chain.id, step.id, direction);
      } catch (err: unknown) {
        toast.error(getErrorMessage(err, 'Could not reorder the steps.'));
      } finally {
        void refreshCoverage();
      }
    });

  if ((isLoading || approvalChainsLoad === 'loading' || approvalChainsLoad === 'idle') && approvalChains.length === 0) {
    return (
      <div className="space-y-6">
        <AdminPageHeader
          title="Approval Chains"
          description="Set who approves purchase requests, expense reports, check requests and reimbursement requests"
        />
        <SkeletonPage rows={4} showStats={false} />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* The trail's "Settings" crumb is the way back to Finance Settings. */}
      <AdminPageHeader
        title="Approval Chains"
        description="Set who approves purchase requests, expense reports, check requests and reimbursement requests"
        actions={
          // Not while the chains failed to load: a chain added beside ones that
          // cannot be seen is the duplicate default chain FIN2-31 guards against.
          approvalChainsLoad === 'failed' && approvalChains.length === 0 ? undefined : (
            <button
              type="button"
              onClick={() => setShowCreateForm(!showCreateForm)}
              className="btn-primary inline-flex items-center gap-2 text-sm"
            >
              <Plus className="h-4 w-4" />
              New Chain
            </button>
          )
        }
      />

      <DualApprovalSettingsCard positions={approverOptions.positions} />
      <SubstantiationSettingsCard />
      <MileageRateSettingsCard />
      <FundOverspendSettingsCard />
      <AdvanceReturnMethodSettingsCard />

      {/* Error. A failed chains load has its own alert below, with Try again;
          saying it here as well put two alerts on the page for one failure. */}
      {error && !(approvalChainsLoad === 'failed' && approvalChains.length === 0) && (
        <div
          role="alert"
          className="flex items-center gap-3 rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-400"
        >
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <p>{error}</p>
        </div>
      )}

      {coverageProblems.size > 0 && (
        <div
          role="status"
          className="flex items-start gap-3 rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-300"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <p>
            {coverageProblems.size === 1
              ? '1 approval step has no one who can act on it. Requests waiting on it need an approvals admin to override, or fix the step.'
              : `${String(coverageProblems.size)} approval steps have no one who can act on them. Requests waiting on them need an approvals admin to override, or fix the step.`}
          </p>
        </div>
      )}
      {coverage === 'failed' && (
        <p className="text-theme-text-secondary text-sm">
          Could not check whether every approval step has someone who can act on it.
        </p>
      )}

      {/* Create Form */}
      {showCreateForm && (
        <div className="card p-6">
          <h2 className="text-theme-text-primary mb-4 text-lg font-semibold">New Approval Chain</h2>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <label htmlFor="new-chain-name" className={labelClass}>
                Name *
              </label>
              <input
                id="new-chain-name"
                type="text"
                className={inputClass}
                placeholder="e.g., Large Purchase Approval"
                value={formData.name}
                onChange={(e) => setFormData({ ...formData, name: e.target.value })}
              />
            </div>
            <div className="sm:col-span-2">
              <label htmlFor="new-chain-description" className={labelClass}>
                Description
              </label>
              <textarea
                id="new-chain-description"
                className={inputClass}
                rows={2}
                placeholder="When this chain should be used..."
                value={formData.description}
                onChange={(e) => setFormData({ ...formData, description: e.target.value })}
              />
            </div>
            <div>
              <label htmlFor="new-chain-applies-to" className={labelClass}>
                Applies To *
              </label>
              <select
                id="new-chain-applies-to"
                className={selectClass}
                value={formData.appliesTo}
                aria-describedby="new-chain-applies-to-help"
                onChange={(e) => {
                  const appliesTo = e.target.value as ApprovalEntityType;
                  // An expense report is routed on its total alone (its lines can charge
                  // different categories), so the server refuses a category on its chain.
                  setFormData({
                    ...formData,
                    appliesTo,
                    budgetCategoryId: appliesTo === ApprovalEntityType.EXPENSE_REPORT ? '' : formData.budgetCategoryId,
                  });
                }}
              >
                <option value={ApprovalEntityType.PURCHASE_REQUEST}>Purchase Requests</option>
                <option value={ApprovalEntityType.EXPENSE_REPORT}>Expense Reports</option>
                <option value={ApprovalEntityType.CHECK_REQUEST}>Check Requests</option>
                <option value={ApprovalEntityType.REIMBURSEMENT_REQUEST}>Reimbursement Requests</option>
              </select>
              <p id="new-chain-applies-to-help" className="text-theme-text-secondary mt-1 text-xs">
                A chain routes only this type of request. A type with no chain of its own is decided by hand by a
                finance approver.
              </p>
            </div>
            {formData.appliesTo !== ApprovalEntityType.EXPENSE_REPORT && (
              <div>
                <label htmlFor="new-chain-category" className={labelClass}>
                  Budget Category (optional)
                </label>
                <select
                  id="new-chain-category"
                  className={selectClass}
                  value={formData.budgetCategoryId}
                  onChange={(e) => setFormData({ ...formData, budgetCategoryId: e.target.value })}
                >
                  <option value="">Any category</option>
                  {/* A deactivated category is kept for the records that use it, not offered for new chains. */}
                  {budgetCategories
                    .filter((cat) => cat.isActive)
                    .map((cat) => (
                      <option key={cat.id} value={cat.id}>
                        {cat.name}
                      </option>
                    ))}
                </select>
              </div>
            )}
            <div>
              <label htmlFor="new-chain-min" className={labelClass}>
                Min Amount ($)
              </label>
              <input
                id="new-chain-min"
                type="number"
                step="0.01"
                min="0"
                max={MAX_MONEY_AMOUNT}
                className={inputClass}
                placeholder="0.00"
                value={formData.minAmount}
                onChange={(e) => setFormData({ ...formData, minAmount: e.target.value })}
              />
            </div>
            <div>
              <label htmlFor="new-chain-max" className={labelClass}>
                Max Amount ($)
              </label>
              <input
                id="new-chain-max"
                type="number"
                step="0.01"
                min="0"
                max={MAX_MONEY_AMOUNT}
                className={inputClass}
                placeholder="No limit"
                value={formData.maxAmount}
                onChange={(e) => setFormData({ ...formData, maxAmount: e.target.value })}
              />
            </div>
            <p className="text-theme-text-secondary text-xs sm:col-span-2">{CHAIN_RANGE_HINT}</p>
            <div className="sm:col-span-2">
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={formData.isDefault}
                  onChange={(e) => setFormData({ ...formData, isDefault: e.target.checked })}
                  className="border-theme-surface-border rounded"
                />
                <span className="text-theme-text-primary text-sm">
                  Default chain (preferred when no more specific chain matches)
                </span>
              </label>
            </div>
          </div>
          <div className="border-theme-surface-border mt-4 flex items-center justify-end gap-3 border-t pt-4">
            <button
              type="button"
              onClick={() => setShowCreateForm(false)}
              className="border-theme-surface-border text-theme-text-secondary hover:bg-theme-surface-hover rounded-lg border px-4 py-2 text-sm font-medium"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleCreate()}
              className="inline-flex items-center gap-2 rounded-lg bg-red-800 px-4 py-2 text-sm font-medium text-white hover:bg-red-900 disabled:cursor-not-allowed disabled:opacity-50"
            >
              Create Chain
            </button>
          </div>
        </div>
      )}

      {/* Chain List. A failed load is not an empty list: "No approval chains
          configured" with New Chain invited a second default chain beside the
          department's real ones. */}
      {approvalChainsLoad === 'failed' && approvalChains.length === 0 ? (
        <div className="alert-danger flex flex-wrap items-center justify-between gap-3" role="alert">
          <p>The approval chains could not be loaded, so any configured are not shown.</p>
          <button type="button" className="btn-secondary btn-sm" onClick={() => void fetchApprovalChains()}>
            Try again
          </button>
        </div>
      ) : approvalChains.length === 0 ? (
        <EmptyState
          icon={GitBranch}
          title="No approval chains configured"
          description="A chain sets the approval steps a request goes through, based on its type, amount, and budget category."
          actions={[
            {
              label: 'New Chain',
              onClick: () => setShowCreateForm(true),
              icon: Plus,
            },
          ]}
        />
      ) : (
        <div className="space-y-3">
          {approvalChains.map((chain) => (
            <ChainCard
              key={chain.id}
              chain={chain}
              categoryName={
                chain.budgetCategoryId
                  ? (budgetCategories.find((cat) => cat.id === chain.budgetCategoryId)?.name ?? null)
                  : null
              }
              busy={busy}
              approverOptions={approverOptions}
              coverageProblems={coverageProblems}
              onDelete={(id) => void handleDelete(id)}
              onEdit={setEditingChain}
              onAddStep={(c) => setStepDialog({ chain: c, step: null })}
              onEditStep={(c, s) => setStepDialog({ chain: c, step: s })}
              onDeleteStep={(c, s) => void handleDeleteStep(c, s)}
              onMoveStep={(c, s, direction) => void handleMoveStep(c, s, direction)}
            />
          ))}
        </div>
      )}

      {stepDialog && (
        <ApprovalStepDialog
          mode={stepDialog.step ? 'edit' : 'add'}
          {...(stepDialog.step ? { initialValues: stepToFormValues(stepDialog.step) } : {})}
          approverOptions={approverOptions}
          saving={busy}
          onClose={() => setStepDialog(null)}
          onSubmit={handleSaveStep}
        />
      )}

      {editingChain && (
        <ApprovalChainEditDialog
          chain={editingChain}
          onClose={() => setEditingChain(null)}
          save={saveChain}
          onSaved={() => {
            toast.success('Chain saved');
            setEditingChain(null);
          }}
        />
      )}
    </div>
  );
};

export default ApprovalChainsSettingsPage;
