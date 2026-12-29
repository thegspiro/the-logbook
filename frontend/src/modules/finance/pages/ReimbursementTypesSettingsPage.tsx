/**
 * Reimbursement Types Settings Page
 *
 * The finance office (`finance.manage`) sets up the kinds of reimbursement
 * members may ask for -- EMT school, a conference, textbooks -- each with its
 * cost lines, preferred vendors, documents, eligibility limits and approval
 * chain (owner decision, 2026-12-16). A type with requests filed under it
 * cannot be deleted, so those requests keep the rules they were filed under;
 * it is turned off instead, and members are no longer offered it.
 */

import React, { useCallback, useEffect, useState } from 'react';
import { GraduationCap, Pencil, Plus, Trash2 } from 'lucide-react';
import toast from 'react-hot-toast';
import { FinancePageHeader } from '../hub/FinancePageHeader';
import { EmptyState } from '@/components/ux/EmptyState';
import { SkeletonPage } from '@/components/ux/Skeleton';
import { useConfirm } from '@/contexts/ConfirmContext';
import { getErrorMessage, toAppError } from '@/utils/errorHandling';
import { formatCurrency } from '@/utils/currencyFormatting';
import { trainingService } from '@/services/trainingServices';
import { approvalChainService, budgetCategoryService } from '../services/api';
import { reimbursementTypeService } from '../services/reimbursementApi';
import { ReimbursementTypeDialog } from '../components/ReimbursementTypeDialog';
import { commitmentSummary, repaymentSummary } from '../utils/commitmentSummary';
import type {
  ApprovalChain,
  BudgetCategory,
  ReimbursementRequestTypeRecord,
  ReimbursementStoredGates,
  ReimbursementTrainingCourseOption,
} from '../types';

type DialogState = { mode: 'closed' } | { mode: 'create' } | { mode: 'edit'; type: ReimbursementRequestTypeRecord };

/** The type's limits in a sentence each, for its card. */
function gateSummary(gates: ReimbursementStoredGates): string[] {
  const out: string[] = [];
  const how = (mode: string) => (mode === 'warn' ? ' (approvers are told)' : '');
  if (gates.allowed_statuses) {
    out.push(`Open to ${gates.allowed_statuses.value.join(', ')} members${how(gates.allowed_statuses.mode)}`);
  }
  if (gates.min_membership_months) {
    out.push(
      `After ${String(gates.min_membership_months.value)} ${
        Number(gates.min_membership_months.value) === 1 ? 'month' : 'months'
      } of membership${how(gates.min_membership_months.mode)}`
    );
  }
  if (gates.max_per_request) {
    out.push(`Up to ${formatCurrency(gates.max_per_request.value)} a request${how(gates.max_per_request.mode)}`);
  }
  if (gates.max_per_member_per_year) {
    out.push(
      `Up to ${formatCurrency(gates.max_per_member_per_year.value)} a member a year${how(gates.max_per_member_per_year.mode)}`
    );
  }
  if (gates.max_requests_per_year) {
    out.push(
      `${String(gates.max_requests_per_year.value)} request${gates.max_requests_per_year.value === 1 ? '' : 's'} a member a year${how(gates.max_requests_per_year.mode)}`
    );
  }
  return out;
}

const ReimbursementTypesSettingsPage: React.FC = () => {
  const { confirm } = useConfirm();
  const [types, setTypes] = useState<ReimbursementRequestTypeRecord[]>([]);
  const [categories, setCategories] = useState<BudgetCategory[]>([]);
  const [chains, setChains] = useState<ApprovalChain[]>([]);
  const [courses, setCourses] = useState<ReimbursementTrainingCourseOption[]>([]);
  const [coursesUnavailable, setCoursesUnavailable] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pickerError, setPickerError] = useState<string | null>(null);
  // True only once both lists have answered (or been refused): until then,
  // first load or a retry, the dialog would offer "Default" in place of a
  // chain list still on its way.
  const [pickersReady, setPickersReady] = useState(false);
  const [dialog, setDialog] = useState<DialogState>({ mode: 'closed' });

  const load = useCallback(async () => {
    setError(null);
    try {
      setTypes(await reimbursementTypeService.list({ includeInactive: true }));
    } catch (err: unknown) {
      setError(getErrorMessage(err, 'Could not load the reimbursement types'));
    } finally {
      setLoaded(true);
    }
  }, []);

  // The pickers in the dialog. Both lists need finance.view, which a
  // finance.manage holder may lack: refused (403), the dialog offers "None"
  // and "Default", which save as they say. Any other failure would leave the
  // same two choices looking like the department's whole list, and a type
  // saved from them routes by default, so editing waits for a retry.
  const loadPickers = useCallback(async () => {
    setPickersReady(false);
    setPickerError(null);
    const [categoryList, chainList] = await Promise.allSettled([
      budgetCategoryService.list(),
      approvalChainService.list(),
    ]);
    const refused = (reason: unknown) => toAppError(reason).status === 403;
    let failed: unknown;
    if (categoryList.status === 'fulfilled') {
      setCategories(categoryList.value);
    } else {
      setCategories([]);
      if (!refused(categoryList.reason)) failed = categoryList.reason;
    }
    if (chainList.status === 'fulfilled') {
      setChains(chainList.value);
    } else {
      setChains([]);
      if (!refused(chainList.reason)) failed = failed ?? chainList.reason;
    }
    if (failed !== undefined) {
      setPickerError(
        `The approval chains and budget categories could not be loaded, so types cannot be added or edited yet (${getErrorMessage(failed, 'request failed')}).`
      );
      return;
    }
    setPickersReady(true);
  }, []);

  // Courses are optional on a type, so a failure here does not stop editing:
  // the dialog keeps a type's stored course and says the list is missing.
  const loadCourses = useCallback(async () => {
    try {
      const list = await trainingService.getCourses(true);
      setCourses(list.map((course) => ({ id: course.id, name: course.name })));
      setCoursesUnavailable(false);
    } catch {
      setCourses([]);
      setCoursesUnavailable(true);
    }
  }, []);

  useEffect(() => {
    void load();
    void loadPickers();
    void loadCourses();
  }, [load, loadPickers, loadCourses]);

  const handleDelete = async (type: ReimbursementRequestTypeRecord) => {
    const ok = await confirm({
      title: `Delete ${type.name}?`,
      message: 'Members will no longer be offered it. This cannot be undone.',
      confirmLabel: 'Delete type',
      cancelLabel: 'Keep it',
      variant: 'danger',
    });
    if (!ok) return;
    try {
      await reimbursementTypeService.delete(type.id);
      toast.success(`${type.name} deleted`);
      await load();
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Could not delete the type'));
    }
  };

  const header = (
    <FinancePageHeader
      title="Reimbursement Types"
      description="What members may ask to be paid back for, and the rules each request follows"
      actions={
        <button
          type="button"
          onClick={() => setDialog({ mode: 'create' })}
          disabled={!pickersReady}
          className="btn-primary inline-flex items-center gap-2"
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          Add type
        </button>
      }
    />
  );

  if (!loaded) {
    return (
      <div className="space-y-6">
        {header}
        <SkeletonPage rows={4} showStats={false} />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {header}

      {error && (
        <div role="alert" className="alert-danger flex flex-wrap items-center justify-between gap-3">
          <span>{error}</span>
          <button type="button" onClick={() => void load()} className="btn-secondary">
            Retry
          </button>
        </div>
      )}

      {pickerError && (
        <div role="alert" className="alert-danger flex flex-wrap items-center justify-between gap-3">
          <span>{pickerError}</span>
          <button type="button" onClick={() => void loadPickers()} className="btn-secondary">
            Retry
          </button>
        </div>
      )}

      {types.length === 0 && !error ? (
        <EmptyState
          icon={GraduationCap}
          title="No reimbursement types yet"
          description="Add one, such as EMT school, so members can ask for approval before they spend."
          actions={
            !pickersReady ? [] : [{ label: 'Add type', onClick: () => setDialog({ mode: 'create' }), icon: Plus }]
          }
        />
      ) : (
        <ul className="card-grid gap-3" aria-label="Reimbursement types">
          {types.map((type) => {
            const limits = gateSummary(type.gates);
            return (
              <li key={type.id} className="card flex flex-col gap-2 p-4">
                <div className="flex items-start justify-between gap-2">
                  <h2 className="text-theme-text-primary min-w-0 font-semibold wrap-break-word">{type.name}</h2>
                  {!type.isActive && (
                    <span className="badge shrink-0 bg-gray-200 text-gray-700 dark:bg-gray-500/20 dark:text-gray-300">
                      Off
                    </span>
                  )}
                </div>
                {type.description && <p className="text-theme-text-secondary text-sm">{type.description}</p>}
                <dl className="text-theme-text-secondary space-y-1 text-sm">
                  <div>
                    <dt className="inline">Paid from: </dt>
                    <dd className="text-theme-text-primary inline">{type.budgetCategoryName ?? 'No category'}</dd>
                  </div>
                  <div>
                    <dt className="inline">Approved by: </dt>
                    <dd className="text-theme-text-primary inline">{type.approvalChainName ?? 'Default chain'}</dd>
                  </div>
                  {type.costLines.length > 0 && (
                    <div>
                      <dt className="inline">Costs: </dt>
                      <dd className="text-theme-text-primary inline">
                        {type.costLines.map((line) => line.label).join(', ')}
                      </dd>
                    </div>
                  )}
                  {type.documents.length > 0 && (
                    <div>
                      <dt className="inline">Documents: </dt>
                      <dd className="text-theme-text-primary inline">
                        {type.documents.map((doc) => doc.label).join(', ')}
                      </dd>
                    </div>
                  )}
                  {type.trainingCourseName && (
                    <div>
                      <dt className="inline">Starts training: </dt>
                      <dd className="text-theme-text-primary inline">{type.trainingCourseName}</dd>
                    </div>
                  )}
                  {type.serviceCommitment && (
                    <div>
                      <dt className="inline">Service commitment: </dt>
                      <dd className="text-theme-text-primary inline">
                        {commitmentSummary(type.serviceCommitment)}. {repaymentSummary(type.serviceCommitment)}
                      </dd>
                    </div>
                  )}
                </dl>
                {limits.length > 0 && (
                  <ul className="text-theme-text-secondary list-disc pl-5 text-sm">
                    {limits.map((limit) => (
                      <li key={limit}>{limit}</li>
                    ))}
                  </ul>
                )}
                <div className="mt-auto flex flex-wrap items-center justify-between gap-2 pt-2">
                  <span className="text-theme-text-secondary text-xs">
                    {type.requestCount} request{type.requestCount === 1 ? '' : 's'} filed
                  </span>
                  <span className="flex gap-1">
                    <button
                      type="button"
                      onClick={() => setDialog({ mode: 'edit', type })}
                      disabled={!pickersReady}
                      className="btn-icon text-theme-text-secondary hover:text-theme-text-primary"
                      aria-label={`Edit ${type.name}`}
                    >
                      <Pencil className="h-4 w-4" aria-hidden="true" />
                    </button>
                    {type.requestCount === 0 && (
                      <button
                        type="button"
                        onClick={() => void handleDelete(type)}
                        className="btn-icon text-theme-text-secondary hover:text-theme-text-primary"
                        aria-label={`Delete ${type.name}`}
                      >
                        <Trash2 className="h-4 w-4" aria-hidden="true" />
                      </button>
                    )}
                  </span>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {dialog.mode !== 'closed' && (
        <ReimbursementTypeDialog
          existing={dialog.mode === 'edit' ? dialog.type : undefined}
          categories={categories}
          chains={chains}
          courses={courses}
          coursesUnavailable={coursesUnavailable}
          onClose={() => setDialog({ mode: 'closed' })}
          onSaved={() => {
            setDialog({ mode: 'closed' });
            void load();
          }}
          onPartlySaved={() => void load()}
        />
      )}
    </div>
  );
};

export default ReimbursementTypesSettingsPage;
