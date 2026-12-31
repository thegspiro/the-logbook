/**
 * Medical Screening Page
 *
 * Main page for managing medical screening requirements,
 * records, and compliance tracking.
 */

import React, { useEffect, useState, useCallback } from 'react';
import { Link, useSearchParams } from 'react-router';
import {
  Stethoscope,
  Plus,
  Loader2,
  AlertTriangle,
  CheckCircle,
  Shield,
  Trash2,
  Edit2,
  BookOpen,
  Library,
  Receipt,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { useMedicalScreeningStore } from '../store/medicalScreeningStore';
import { ScreeningRequirementForm } from '../components/ScreeningRequirementForm';
import { ScreeningRecordForm } from '../components/ScreeningRecordForm';
import { ScreeningRecordsPanel } from '../components/ScreeningRecordsPanel';
import { ComplianceDashboard } from '../components/ComplianceDashboard';
import { ScreeningInfoPageForm } from '../components/ScreeningInfoPageForm';
import { AdoptStandardDialog } from '../components/AdoptStandardDialog';
import { MemberViewSetting } from '../components/MemberViewSetting';
import { useCanViewNarrative } from '../hooks/useCanViewNarrative';
import { dueRuleText } from '../utils/dueRule';
import { costSummary } from '../utils/screeningCost';
import { useAuthStore } from '../../../stores/authStore';
import { useEnabledModules } from '../../../hooks/useEnabledModules';
import AdminPageHeader from '../../../components/admin/AdminPageHeader';
import AdminPageTabs from '../../../components/admin/AdminPageTabs';
import type { AdminHubCardTab } from '../../../components/admin/AdminHubCardTabs';
import { adminTabPanelProps } from '../../../components/admin/adminTabPanel';
import { ConfirmDialog } from '../../../components/ux/ConfirmDialog';
import { getErrorMessage } from '../../../utils/errorHandling';
import { SCREENING_TYPE_LABELS, SCREENING_INFO_PATH } from '../types';
import type {
  ScreeningRequirement,
  ScreeningRecord,
  ScreeningRequirementCreate,
  ScreeningRequirementUpdate,
  ScreeningRecordCreate,
  ScreeningRecordUpdate,
  ScreeningSaveOptions,
} from '../types';

const MEDICAL_SCREENING_TABS = ['requirements', 'records', 'compliance', 'info'] as const;
type Tab = (typeof MEDICAL_SCREENING_TABS)[number];

export const MedicalScreeningPage: React.FC = () => {
  // All three tabs are addressable. They were plain state, so Compliance —
  // the tab an officer has cause to send a colleague, and the one this
  // module's reporting lives on — could not be linked to and the Back button
  // did nothing after a tab change.
  //
  // Derived from the URL rather than mirrored into state: mirroring reads the
  // parameter once, on mount, so every later URL change is ignored, which is
  // precisely what Back is. Same fix, and same reasoning, as the Email
  // Templates tabs.
  const [searchParams, setSearchParams] = useSearchParams();
  const requestedTab = searchParams.get('tab');
  const activeTab: Tab = MEDICAL_SCREENING_TABS.includes(requestedTab as Tab) ? (requestedTab as Tab) : 'requirements';
  const setActiveTab = (tab: Tab) => setSearchParams({ tab });
  // MS-14: the provider, result summary and notes are clinical narrative,
  // returned only with medical_screening.view_details (or .manage).
  const canViewNarrative = useCanViewNarrative();
  // The route opens on `.view`; every create, edit and delete needs `.manage`
  // (MS2-11), so a reader is not offered a form the server will refuse.
  const canManage = useAuthStore((state) => state.checkPermission('medical_screening.manage'));
  const { isModuleOn } = useEnabledModules();
  const [showRequirementForm, setShowRequirementForm] = useState(false);
  const [editingRequirement, setEditingRequirement] = useState<ScreeningRequirement | null>(null);
  const [showAdoptStandard, setShowAdoptStandard] = useState(false);
  const [showRecordForm, setShowRecordForm] = useState(false);
  const [editingRecord, setEditingRecord] = useState<ScreeningRecord | null>(null);
  // `subject` is whose record it is: the confirmation must say so, because the
  // delete cannot be undone and the type alone is the same for every member.
  const [deleteTarget, setDeleteTarget] = useState<{
    type: 'requirement' | 'record';
    id: string;
    name: string;
    subject?: string | undefined;
  } | null>(null);
  const [deleting, setDeleting] = useState(false);

  const {
    requirements,
    expiringScreenings,
    requirementsLoading,
    requirementsError,
    expiringError,
    fetchRequirements,
    createRequirement,
    updateRequirement,
    deleteRequirement,
    createRecord,
    updateRecord,
    deleteRecord,
    fetchExpiringScreenings,
  } = useMedicalScreeningStore();

  useEffect(() => {
    void fetchRequirements();
    // The Compliance tab's 60 days, though the banner counts only 30: opened
    // from a link, that tab asks before this does, so this answer is the one
    // both of them show.
    void fetchExpiringScreenings(60);
  }, [fetchRequirements, fetchExpiringScreenings]);

  // Counted from the rows, not taken from `length`: the store slice holds the
  // Compliance tab's 60 days, and the banner says "the next 30 days". It once
  // read 3 against a list of 6, 31 and 56 days.
  const tabLoading = activeTab === 'requirements' && requirementsLoading;
  // A failed load is shown in place of the list, never beside an empty one
  // that would read as "nothing recorded".
  const tabError = activeTab === 'requirements' ? requirementsError : null;

  const expiringWithin30 = expiringScreenings.filter(
    (screening) => (screening.days_until_expiration ?? Infinity) <= 30
  );
  // The list also carries screenings already past due but inside their grace
  // period, which are not "expiring in the next 30 days".
  const pastDue = expiringWithin30.filter((screening) => (screening.days_until_expiration ?? 0) < 0).length;
  const comingDue = expiringWithin30.length - pastDue;
  const countOf = (n: number) => `${n} screening${n === 1 ? '' : 's'}`;

  // What is due follows from the records and requirements, so a save or delete
  // changes it. 60 days, as the retry below: the Compliance tab shares the list.
  const refreshExpiring = useCallback(() => void fetchExpiringScreenings(60), [fetchExpiringScreenings]);

  const handleSaveRequirement = useCallback(
    async (data: ScreeningRequirementCreate | ScreeningRequirementUpdate, options?: ScreeningSaveOptions) => {
      // A refusal is the form's to show: it says "Saved, except…" and "Record
      // saved" on the strength of this resolving.
      if (editingRequirement) {
        await updateRequirement(editingRequirement.id, data);
        if (!options?.keepOpen) toast.success('Requirement updated');
      } else {
        await createRequirement(data as ScreeningRequirementCreate);
        toast.success('Requirement created');
      }
      refreshExpiring();
      // A partial save: the form stays open with the refused fields flagged.
      if (options?.keepOpen) return;
      setShowRequirementForm(false);
      setEditingRequirement(null);
    },
    [editingRequirement, createRequirement, updateRequirement, refreshExpiring]
  );

  const handleSaveRecord = useCallback(
    async (data: ScreeningRecordCreate | ScreeningRecordUpdate, options?: ScreeningSaveOptions) => {
      // A refusal is the form's to show; see handleSaveRequirement.
      if (editingRecord) {
        await updateRecord(editingRecord.id, data);
        if (!options?.keepOpen) toast.success('Record updated');
      } else {
        await createRecord(data as ScreeningRecordCreate);
        toast.success('Record created');
      }
      refreshExpiring();
      // A partial save: the form stays open with the refused fields flagged.
      if (options?.keepOpen) return;
      setShowRecordForm(false);
      setEditingRecord(null);
    },
    [editingRecord, createRecord, updateRecord, refreshExpiring]
  );

  const handleDelete = useCallback(async () => {
    // A second tap while the first request runs sent a second DELETE, which
    // answered 404 and toasted a failure beside the first one's success.
    if (!deleteTarget || deleting) return;
    setDeleting(true);
    try {
      if (deleteTarget.type === 'requirement') {
        await deleteRequirement(deleteTarget.id);
        toast.success('Requirement deleted');
      } else {
        await deleteRecord(deleteTarget.id);
        toast.success('Record deleted');
      }
      refreshExpiring();
    } catch (err: unknown) {
      toast.error(
        getErrorMessage(err, `Failed to delete ${deleteTarget.type === 'requirement' ? 'requirement' : 'record'}`)
      );
    } finally {
      setDeleting(false);
    }
    setDeleteTarget(null);
  }, [deleteTarget, deleting, deleteRequirement, deleteRecord, refreshExpiring]);

  const tabs: AdminHubCardTab<Tab>[] = [
    {
      id: 'requirements',
      label: 'Requirements',
      description: 'What members must complete, and how often',
      icon: Shield,
    },
    {
      id: 'records',
      label: 'Records',
      description: 'Appointments and results for each person',
      icon: Stethoscope,
    },
    {
      id: 'compliance',
      label: 'Compliance',
      description: 'Who is up to date, and who is due next',
      icon: CheckCircle,
    },
    // The page every member reads; edited here, so it sits with the module.
    {
      id: 'info',
      label: 'Info Page',
      description: 'The directions and forms every member sees',
      icon: BookOpen,
    },
  ];

  return (
    <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-8">
      <AdminPageHeader
        title="Medical Screening"
        description="Set screening requirements, record screenings, and see which ones expire soon."
        className="mb-3"
        actions={
          !canManage ? undefined : activeTab === 'requirements' ? (
            <>
              <button
                onClick={() => setShowAdoptStandard(true)}
                className="btn-secondary flex shrink-0 items-center gap-2 text-sm font-medium"
              >
                <Library className="h-4 w-4" aria-hidden="true" />
                Start from a standard
              </button>
              <button
                onClick={() => {
                  setEditingRequirement(null);
                  setShowRequirementForm(true);
                }}
                className="btn-primary flex shrink-0 items-center gap-2 text-sm font-medium"
              >
                <Plus className="h-4 w-4" />
                Add Requirement
              </button>
            </>
          ) : activeTab === 'records' ? (
            <div className="flex flex-wrap gap-2">
              {/* The coordinator matches clinic invoices to visits too (owner decision 2026-12-18). */}
              {isModuleOn('finance') && (
                <Link
                  to="/finance/screening-invoices"
                  className="btn-secondary flex shrink-0 items-center gap-2 text-sm font-medium"
                >
                  <Receipt className="h-4 w-4" aria-hidden="true" />
                  Clinic invoices
                </Link>
              )}
              <button
                onClick={() => {
                  setEditingRecord(null);
                  setShowRecordForm(true);
                }}
                className="btn-primary flex shrink-0 items-center gap-2 text-sm font-medium"
              >
                <Plus className="h-4 w-4" />
                Add Record
              </button>
            </div>
          ) : undefined
        }
      />

      {/* Expiring Soon Alert */}
      {expiringWithin30.length > 0 && (
        <div className="mb-4 rounded-lg border border-amber-300 bg-amber-50 p-3 dark:border-amber-700 dark:bg-amber-900/20">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 text-amber-700 dark:text-amber-400" />
            <span className="text-sm font-medium text-amber-800 dark:text-amber-300">
              {[
                ...(comingDue > 0 ? [`${countOf(comingDue)} expiring in the next 30 days`] : []),
                ...(pastDue > 0 ? [`${countOf(pastDue)} past due and in the grace period`] : []),
              ].join(', ')}
            </span>
          </div>
        </div>
      )}

      {/* No banner reads as "nothing expires in 30 days", which a failed check
          has not shown. The Compliance tab's 60-day read shares this list and
          its error, so the retry asks for 60 days: the banner counts only its
          30 from the rows, and a 30-day retry would drop days 31-60 from the
          Compliance list. */}
      {expiringError && (
        <div className="alert-warning mb-4 flex flex-wrap items-center justify-between gap-3" role="alert">
          <span className="text-sm">Screenings expiring in the next 30 days could not be checked.</span>
          <button type="button" onClick={() => void fetchExpiringScreenings(60)} className="btn-secondary text-sm">
            Check again
          </button>
        </div>
      )}

      <AdminPageTabs<Tab>
        tabs={tabs}
        activeTab={activeTab}
        onTabChange={setActiveTab}
        label="Medical Screening sections"
        idPrefix="medical-screening"
        className="mb-6"
      />

      <div {...adminTabPanelProps('medical-screening', activeTab)}>
        {/* Each tab shows its own list's state. The Compliance tab's roster,
          panel and expiring list load and report for themselves. */}
        {tabError && (
          <div
            role="alert"
            className="mb-4 rounded-lg border border-red-300 bg-red-50 p-3 text-sm text-red-800 dark:border-red-700 dark:bg-red-900/20 dark:text-red-300"
          >
            {tabError}
          </div>
        )}

        {tabLoading && (
          <div className="flex items-center justify-center py-12" role="status" aria-live="polite">
            <Loader2 className="text-theme-text-muted h-8 w-8 animate-spin" />
          </div>
        )}

        {/* Requirements Tab */}
        {activeTab === 'requirements' && !requirementsLoading && !requirementsError && (
          <div className="space-y-3">
            {requirements.length === 0 ? (
              <div className="border-theme-surface-border rounded-lg border border-dashed py-12 text-center">
                <Shield className="text-theme-text-muted mx-auto mb-2 h-8 w-8" />
                <p className="text-theme-text-muted mb-1">No screening requirements yet.</p>
                <p className="text-theme-text-muted text-sm">
                  Add a requirement for each screening members must complete.
                </p>
              </div>
            ) : (
              requirements.map((req) => (
                <div key={req.id} className="card flex items-center justify-between p-4">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-theme-text-primary text-sm font-medium">{req.name}</h3>
                      <span
                        className={`rounded-full px-2 py-0.5 text-xs ${
                          req.is_active
                            ? 'bg-green-100 text-green-800 dark:bg-green-900/30 dark:text-green-400'
                            : 'bg-gray-100 text-gray-800 dark:bg-gray-900/30 dark:text-gray-400'
                        }`}
                      >
                        {req.is_active ? 'Active' : 'Inactive'}
                      </span>
                      {req.required_for_duty && (
                        <span className="rounded-full bg-red-100 px-2 py-0.5 text-xs text-red-800 dark:bg-red-900/30 dark:text-red-300">
                          Required for duty
                        </span>
                      )}
                      {req.standard_reference && (
                        <span className="bg-theme-surface-hover text-theme-text-secondary rounded-full px-2 py-0.5 text-xs">
                          {req.standard_reference}
                        </span>
                      )}
                    </div>
                    <p className="text-theme-text-muted mt-1 text-xs">
                      {SCREENING_TYPE_LABELS[req.screening_type] ?? req.screening_type}
                      {req.frequency_months
                        ? ` — Every ${req.frequency_months} month${req.frequency_months === 1 ? '' : 's'}`
                        : ' — One-time'}
                      {dueRuleText(req) ? `, ${dueRuleText(req)}` : ''}
                      {req.hard_limit_months ? `, hard limit ${req.hard_limit_months} months` : ''}
                      {req.applies_to_positions?.length
                        ? ` — ${req.applies_to_positions
                            .map((p) => (p.removed ? `${p.name} (no longer a position)` : p.name))
                            .join(', ')}`
                        : ''}
                    </p>
                    {req.description && <p className="text-theme-text-muted mt-1 text-xs">{req.description}</p>}
                    {costSummary(req) && <p className="text-theme-text-muted mt-1 text-xs">{costSummary(req)}</p>}
                  </div>
                  {canManage && (
                    <div className="flex items-center gap-2">
                      <button
                        onClick={() => {
                          setEditingRequirement(req);
                          setShowRequirementForm(true);
                        }}
                        className="text-theme-text-muted hover:text-theme-text-primary touch-target-phone transition-colors"
                        aria-label={`Edit ${req.name}`}
                      >
                        <Edit2 className="h-4 w-4" />
                      </button>
                      <button
                        onClick={() => setDeleteTarget({ type: 'requirement', id: req.id, name: req.name })}
                        className="text-theme-text-muted touch-target-phone transition-colors hover:text-red-700 dark:hover:text-red-400"
                        aria-label={`Delete ${req.name}`}
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        )}

        {activeTab === 'records' && (
          <ScreeningRecordsPanel
            canManage={canManage}
            canViewNarrative={canViewNarrative}
            onEdit={(record) => {
              setEditingRecord(record);
              setShowRecordForm(true);
            }}
            onDelete={(record) =>
              setDeleteTarget({
                type: 'record',
                id: record.id,
                name: SCREENING_TYPE_LABELS[record.screening_type] ?? record.screening_type,
                subject: record.user_name || record.prospect_name || undefined,
              })
            }
          />
        )}

        {/* Compliance Tab */}
        {activeTab === 'compliance' && <ComplianceDashboard />}

        {/* Info Page Tab — the form saves through medical_screening.manage, so a
          reader is sent to the page itself rather than shown a form the
          server would refuse. */}
        {activeTab === 'info' && <MemberViewSetting canManage={canManage} />}
        {activeTab === 'info' &&
          (canManage ? (
            <ScreeningInfoPageForm />
          ) : (
            <div className="card p-4 text-sm sm:p-6">
              <p className="text-theme-text-secondary mb-3">
                The physicals information page is what every member reads. Editing it needs the Medical Screening manage
                permission.
              </p>
              <Link to={SCREENING_INFO_PATH} className="btn-secondary inline-flex items-center gap-2 text-sm">
                <BookOpen className="h-4 w-4" aria-hidden="true" />
                Open the information page
              </Link>
            </div>
          ))}
      </div>

      {/* Requirement Form Modal */}
      {showRequirementForm && (
        <ScreeningRequirementForm
          requirement={editingRequirement}
          onSave={handleSaveRequirement}
          onClose={() => {
            setShowRequirementForm(false);
            setEditingRequirement(null);
          }}
        />
      )}

      {showAdoptStandard && (
        <AdoptStandardDialog onAdopted={() => void fetchRequirements()} onClose={() => setShowAdoptStandard(false)} />
      )}

      {/* Record Form Modal */}
      {showRecordForm && (
        <ScreeningRecordForm
          record={editingRecord}
          requirements={requirements}
          showNarrative={canViewNarrative}
          onSave={handleSaveRecord}
          onClose={() => {
            setShowRecordForm(false);
            setEditingRecord(null);
          }}
        />
      )}

      {/* Delete Confirmation */}
      <ConfirmDialog
        isOpen={!!deleteTarget}
        title={`Delete ${deleteTarget?.type === 'requirement' ? 'Requirement' : 'Record'}`}
        message={
          deleteTarget?.type === 'requirement'
            ? `Delete “${deleteTarget.name}”? Screening records filed under it are kept, but will no longer be linked to a requirement. You can't undo this.`
            : `Delete ${deleteTarget?.subject ? `${deleteTarget.subject}'s` : 'this'} ${deleteTarget?.name ?? ''} record? You can't undo this.`
        }
        confirmLabel={deleteTarget?.type === 'requirement' ? 'Delete Requirement' : 'Delete Record'}
        variant="danger"
        loading={deleting}
        onConfirm={() => void handleDelete()}
        onClose={() => {
          if (!deleting) setDeleteTarget(null);
        }}
      />
    </div>
  );
};
