/**
 * Operators Tab Component
 *
 * Displays certified operators assigned to an apparatus with
 * support for add/edit/delete via modals.
 */

import React, { useState } from 'react';
import { Users, Pencil, Trash2 } from 'lucide-react';
import toast from 'react-hot-toast';
import type { ApparatusOperator } from '../types';
import { formatDate, getTodayLocalDate } from '../../../utils/dateFormatting';
import { apparatusOperatorService } from '../services/api';
import { getErrorMessage } from '../../../utils/errorHandling';
import { ConfirmDialog } from '../../../components/ux/ConfirmDialog';
import { useAuthStore } from '../../../stores/authStore';
import { OperatorModal } from './OperatorModal';

interface OperatorsTabProps {
  operators: ApparatusOperator[];
  loadingTab: boolean;
  timezone: string;
  apparatusId: string;
  onRefresh: () => void;
}

/** A lapsed certification is not read as a current one, nor a date shown for
 * a certification the driver no longer has. */
const certificationText = (op: ApparatusOperator, timezone: string) => {
  if (!op.isCertified) return 'Not Certified';
  const expires = op.certificationExpiration?.split('T')[0];
  if (!expires) return 'Certified';
  const lapsed = expires < getTodayLocalDate(timezone);
  return `${lapsed ? 'Certification expired' : 'Certified • Expires'} ${formatDate(expires, timezone)}`;
};

export const OperatorsTab: React.FC<OperatorsTabProps> = ({
  operators,
  loadingTab,
  timezone,
  apparatusId,
  onRefresh,
}) => {
  // Creating, editing and removing an operator all require apparatus.manage on
  // the backend; apparatus.edit is not enough for any of them. A shared station
  // is refused all three (app/core/station_areas.py).
  const holdsManage = useAuthStore((state) => state.checkPermission('apparatus.manage'));
  const atStation = useAuthStore((state) => Boolean(state.user?.station));
  const canManage = holdsManage && !atStation;
  const [showModal, setShowModal] = useState(false);
  const [editOperator, setEditOperator] = useState<ApparatusOperator | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ApparatusOperator | null>(null);

  const handleAdd = () => {
    setEditOperator(null);
    setShowModal(true);
  };

  const handleEdit = (op: ApparatusOperator) => {
    setEditOperator(op);
    setShowModal(true);
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    try {
      await apparatusOperatorService.deleteOperator(deleteTarget.id);
      toast.success('Operator removed');
      setDeleteTarget(null);
      onRefresh();
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to remove operator'));
    }
  };

  return (
    <>
      <div className="card p-6">
        <div className="mb-6 flex items-center justify-between">
          <h2 className="text-theme-text-primary flex items-center gap-2 font-bold">
            <Users className="h-5 w-5" />
            Certified Operators
          </h2>
          {canManage && (
            <button onClick={handleAdd} className="btn-primary text-sm">
              Add Operator
            </button>
          )}
        </div>
        {holdsManage && atStation && (
          <p className="text-theme-text-muted mb-4 text-sm">
            Operators cannot be changed at a shared station. Use your own phone or computer.
          </p>
        )}
        {loadingTab ? (
          <div className="py-8 text-center">
            <div className="border-theme-text-primary mx-auto h-8 w-8 animate-spin rounded-full border-b-2"></div>
          </div>
        ) : operators.length === 0 ? (
          <p className="text-theme-text-muted py-8 text-center">
            No operators yet.
            {canManage && ' Select Add Operator to record who drives this apparatus.'}
          </p>
        ) : (
          <div className="space-y-3">
            {operators.map((op) => (
              <div key={op.id} className="card-secondary flex items-center justify-between p-4">
                <div className="min-w-0 flex-1">
                  {/* userId is the fallback, not the label: a roster row that
                      reads "Operator ID: a8c2c854-…" names nobody. */}
                  <p className="text-theme-text-primary font-medium">{op.userName || op.userId}</p>
                  <div className="mt-0.5 flex items-center gap-2">
                    <p className="text-theme-text-muted text-sm">{certificationText(op, timezone)}</p>
                    {op.evocLevel && (
                      <span className="inline-flex items-center rounded bg-blue-500/10 px-2 py-0.5 text-xs font-medium text-blue-700 dark:text-blue-400">
                        {op.evocLevel.name}
                      </span>
                    )}
                  </div>
                  {op.licenseTypeRequired && (
                    <p className="text-theme-text-muted mt-0.5 text-xs">
                      License: {op.licenseTypeRequired}
                      {op.licenseVerified && ' (Verified)'}
                    </p>
                  )}
                  {op.hasRestrictions && (
                    <p className="mt-1 text-sm text-yellow-700 dark:text-yellow-400">
                      Has Restrictions
                      {op.restrictionNotes && ` — ${op.restrictionNotes}`}
                    </p>
                  )}
                </div>
                <div className="ml-4 flex items-center gap-3">
                  <span
                    className={`rounded px-2 py-1 text-xs ${
                      op.isActive
                        ? 'bg-green-500/10 text-green-800 dark:text-green-400'
                        : 'bg-theme-surface-secondary text-theme-text-muted'
                    }`}
                  >
                    {op.isActive ? 'Active' : 'Inactive'}
                  </span>
                  {canManage && (
                    <>
                      <button
                        aria-label="Edit operator"
                        onClick={() => handleEdit(op)}
                        className="text-theme-text-muted hover:text-theme-text-primary hover:bg-theme-surface-secondary rounded-md p-1.5 transition-colors"
                        title="Edit operator"
                      >
                        <Pencil className="h-4 w-4" />
                      </button>
                      <button
                        aria-label="Remove operator"
                        onClick={() => setDeleteTarget(op)}
                        className="text-theme-text-muted hover:bg-theme-surface-secondary rounded-md p-1.5 transition-colors hover:text-red-600"
                        title="Remove operator"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <OperatorModal
        isOpen={showModal}
        onClose={() => setShowModal(false)}
        onSaved={onRefresh}
        apparatusId={apparatusId}
        editOperator={editOperator}
      />

      <ConfirmDialog
        isOpen={deleteTarget !== null}
        onClose={() => setDeleteTarget(null)}
        onConfirm={() => void handleDelete()}
        title="Remove Operator"
        message={`Remove ${deleteTarget?.userName || 'this member'} as an operator of this apparatus? You can't undo this.`}
        confirmLabel="Remove operator"
        variant="danger"
      />
    </>
  );
};

export default OperatorsTab;
