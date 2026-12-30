/**
 * Maintenance Tab Component
 *
 * Displays maintenance records for an apparatus with status indicators,
 * cost information, and supports add/edit/delete via modals.
 */

import React, { useState } from 'react';
import { Wrench, Pencil, Trash2 } from 'lucide-react';
import toast from 'react-hot-toast';
import type { ApparatusMaintenance } from '../types';
import { formatCurrency } from '@/utils/currencyFormatting';
import { formatDate } from '../../../utils/dateFormatting';
import { apparatusMaintenanceService } from '../services/api';
import { getErrorMessage } from '../../../utils/errorHandling';
import { useAuthStore } from '../../../stores/authStore';
import { ConfirmDialog } from '../../../components/ux/ConfirmDialog';
import { MaintenanceRecordModal } from './MaintenanceRecordModal';

interface MaintenanceTabProps {
  maintenanceRecords: ApparatusMaintenance[];
  loadingTab: boolean;
  timezone: string;
  apparatusId: string;
  onRefresh: () => void;
}

export const MaintenanceTab: React.FC<MaintenanceTabProps> = ({
  maintenanceRecords,
  loadingTab,
  timezone,
  apparatusId,
  onRefresh,
}) => {
  const [showModal, setShowModal] = useState(false);
  const [editRecord, setEditRecord] = useState<ApparatusMaintenance | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ApparatusMaintenance | null>(null);
  // The backend's gates: recording or editing a record takes maintenance,
  // edit or manage; deleting one takes manage alone.
  const checkPermission = useAuthStore((state) => state.checkPermission);
  const canRecord =
    checkPermission('apparatus.maintenance') ||
    checkPermission('apparatus.edit') ||
    checkPermission('apparatus.manage');
  const canRemove = checkPermission('apparatus.manage');

  const handleAdd = () => {
    setEditRecord(null);
    setShowModal(true);
  };

  const handleEdit = (record: ApparatusMaintenance) => {
    setEditRecord(record);
    setShowModal(true);
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    try {
      await apparatusMaintenanceService.deleteMaintenanceRecord(deleteTarget.id);
      toast.success('Maintenance record deleted');
      setDeleteTarget(null);
      onRefresh();
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to delete maintenance record'));
    }
  };

  return (
    <>
      <div className="card p-6">
        <div className="mb-6 flex items-center justify-between">
          <h2 className="text-theme-text-primary flex items-center gap-2 font-bold">
            <Wrench className="h-5 w-5" />
            Maintenance Records
          </h2>
          {canRecord && (
            <button onClick={handleAdd} className="btn-primary text-sm">
              Add Record
            </button>
          )}
        </div>
        {loadingTab ? (
          <div className="py-8 text-center">
            <div className="border-theme-text-primary mx-auto h-8 w-8 animate-spin rounded-full border-b-2"></div>
          </div>
        ) : maintenanceRecords.length === 0 ? (
          <p className="text-theme-text-muted py-8 text-center">
            No maintenance records yet.{canRecord && ' Select Add Record to log service or schedule upcoming work.'}
          </p>
        ) : (
          <div className="space-y-3">
            {maintenanceRecords.map((record) => (
              <div key={record.id} className="card-secondary p-4">
                <div className="flex items-center justify-between">
                  <div className="min-w-0 flex-1">
                    <p className="text-theme-text-primary font-medium">
                      {record.maintenanceType?.name || 'Maintenance'}
                    </p>
                    <p className="text-theme-text-muted text-sm">
                      {record.isCompleted
                        ? `Completed ${formatDate(record.completedDate, timezone)}`
                        : record.dueDate
                          ? `Due ${formatDate(record.dueDate, timezone)}`
                          : record.scheduledDate
                            ? `Scheduled ${formatDate(record.scheduledDate, timezone)}`
                            : 'No due date'}
                    </p>
                    {record.description && (
                      <p className="text-theme-text-secondary mt-1 truncate text-sm">{record.description}</p>
                    )}
                    {record.vendor && <p className="text-theme-text-muted mt-1 text-xs">Vendor: {record.vendor}</p>}
                  </div>
                  <div className="ml-4 flex items-center gap-3">
                    <div className="text-right">
                      {record.cost != null && <p className="text-theme-text-primary">{formatCurrency(record.cost)}</p>}
                      <span
                        className={`rounded px-2 py-1 text-xs ${
                          record.isCompleted
                            ? 'bg-green-500/10 text-green-800 dark:text-green-400'
                            : record.isOverdue
                              ? 'bg-red-500/10 text-red-700 dark:text-red-400'
                              : 'bg-yellow-500/10 text-yellow-800 dark:text-yellow-400'
                        }`}
                      >
                        {record.isCompleted ? 'Completed' : record.isOverdue ? 'Overdue' : 'Pending'}
                      </span>
                    </div>
                    <div className="flex flex-col gap-1">
                      {canRecord && (
                        <button
                          aria-label="Edit record"
                          onClick={() => handleEdit(record)}
                          className="text-theme-text-muted hover:text-theme-text-primary hover:bg-theme-surface-secondary touch-target-phone rounded-md p-1.5 transition-colors"
                          title="Edit record"
                        >
                          <Pencil className="h-4 w-4" />
                        </button>
                      )}
                      {canRemove && (
                        <button
                          aria-label="Delete record"
                          onClick={() => setDeleteTarget(record)}
                          className="text-theme-text-muted hover:bg-theme-surface-secondary touch-target-phone rounded-md p-1.5 transition-colors hover:text-red-600"
                          title="Delete record"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <MaintenanceRecordModal
        isOpen={showModal}
        onClose={() => setShowModal(false)}
        onSaved={onRefresh}
        apparatusId={apparatusId}
        editRecord={editRecord}
      />

      <ConfirmDialog
        isOpen={deleteTarget !== null}
        onClose={() => setDeleteTarget(null)}
        onConfirm={() => void handleDelete()}
        title="Delete Maintenance Record"
        message={`Delete this ${deleteTarget?.maintenanceType?.name || 'maintenance'} record? You can't undo this.`}
        confirmLabel="Delete record"
        variant="danger"
      />
    </>
  );
};

export default MaintenanceTab;
