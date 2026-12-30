/**
 * The two things an officer does about a failed check, offered beside its
 * findings: open a repair, and take the rig out of service. Neither happens on
 * its own — a failed check flags the rig (EC2-20) and alerts, and the call on
 * whether the truck still answers calls stays a person's.
 *
 * Only a full Apparatus has repairs and a status; the page does not render this
 * for a basic one.
 */

import React, { useEffect, useId, useState } from 'react';
import { Link } from 'react-router';
import { Loader2, PowerOff, Wrench } from 'lucide-react';
import toast from 'react-hot-toast';
import { equipmentCheckService } from '@/modules/inventory/services/equipmentCheckApi';
import {
  apparatusMaintenanceTypeService,
  apparatusService,
  apparatusStatusService,
} from '@/modules/apparatus/services/api';
import { STATUS_REASON_MAX, type ApparatusMaintenanceType, type ApparatusStatus } from '@/modules/apparatus/types';
import type { CheckLogEntry } from '../types/equipmentCheck';
import { Modal } from '../../../components/Modal';
import { useAuthStore } from '../../../stores/authStore';
import { getErrorMessage, toAppError } from '../../../utils/errorHandling';

/**
 * The endpoint's refusal when neither the request nor the setting names a
 * type, matched word for word: raised by `open_repair_from_check` in
 * backend/app/services/equipment_check_service.py
 * (`raise ValueError("Choose a repair type.")`). Change both together.
 */
const NO_REPAIR_TYPE = 'Choose a repair type.';

interface RigFindingsActionsProps {
  apparatusId: string;
  unitLabel: string;
  /** The rig's latest check that carried findings. */
  check: CheckLogEntry & { checkId: string };
  /** The rig's status changed; the page's readiness verdict should be asked again. */
  onStatusChanged: () => void;
}

export const RigFindingsActions: React.FC<RigFindingsActionsProps> = ({
  apparatusId,
  unitLabel,
  check,
  onStatusChanged,
}) => {
  const checkPermission = useAuthStore((state) => state.checkPermission);
  // The repair endpoint's gate, and the status-change endpoint's.
  const canOpenRepair =
    checkPermission('apparatus.maintenance') ||
    checkPermission('apparatus.edit') ||
    checkPermission('apparatus.manage');
  const mayChangeStatus = checkPermission('apparatus.edit') || checkPermission('apparatus.manage');
  // A shift moved to another rig after its check brings the check along, and
  // what it found is on the first rig: this one must not be taken down for it.
  // The repair is still offered, because the server files it on the checked rig.
  const checkedThisRig = check.checkedApparatusId === apparatusId;
  const canChangeStatus = mayChangeStatus && checkedThisRig;

  const [statuses, setStatuses] = useState<ApparatusStatus[]>([]);
  // Null until read. A status that could not be read hides the button rather
  // than offering to take down a rig that may already be down.
  const [currentStatus, setCurrentStatus] = useState<ApparatusStatus | null>(null);
  const [statusLoadFailed, setStatusLoadFailed] = useState(false);
  const [statusReloadKey, setStatusReloadKey] = useState(0);

  useEffect(() => {
    if (!canChangeStatus) return undefined;
    let current = true;
    setCurrentStatus(null);
    setStatusLoadFailed(false);
    void (async () => {
      try {
        const [rig, list] = await Promise.all([
          apparatusService.getApparatus(apparatusId),
          apparatusStatusService.getStatuses({ isActive: true }),
        ]);
        if (!current) return;
        setStatuses(list);
        setCurrentStatus(rig.statusRecord ?? list.find((s) => s.id === rig.statusId) ?? null);
      } catch (err: unknown) {
        if (!current) return;
        // A refusal means the member may not read the rig (a custom position
        // with apparatus.edit but not apparatus.view): the button stays
        // hidden, as it would be without the permission. Anything else is a
        // failure the member should hear about, not a button quietly missing.
        if (toAppError(err).status !== 403) setStatusLoadFailed(true);
      }
    })();
    return () => {
      current = false;
    };
  }, [apparatusId, canChangeStatus, statusReloadKey]);

  // --- Open a repair ------------------------------------------------------

  const [repairing, setRepairing] = useState(false);
  const [typePickerOpen, setTypePickerOpen] = useState(false);
  const [types, setTypes] = useState<ApparatusMaintenanceType[] | null>(null);
  const [typesFailed, setTypesFailed] = useState(false);
  const [chosenType, setChosenType] = useState('');
  const typeSelectId = useId();

  const openTypePicker = () => {
    setChosenType('');
    setTypePickerOpen(true);
    if (types !== null) return;
    setTypesFailed(false);
    void (async () => {
      try {
        setTypes(await apparatusMaintenanceTypeService.getMaintenanceTypes());
      } catch {
        setTypesFailed(true);
      }
    })();
  };

  const openRepair = async (maintenanceTypeId?: string) => {
    setRepairing(true);
    try {
      const result = await equipmentCheckService.openRepair(check.checkId, maintenanceTypeId);
      setTypePickerOpen(false);
      toast.success(
        <span>
          {result.created ? 'Repair opened. ' : 'A repair is already open for this check. '}
          <Link to={`/apparatus/${result.apparatusId}?tab=maintenance`} className="font-medium underline">
            Open the maintenance list
          </Link>
        </span>
      );
    } catch (err: unknown) {
      const appError = toAppError(err);
      if (appError.status === 400 && appError.message === NO_REPAIR_TYPE && !maintenanceTypeId) {
        openTypePicker();
      } else {
        toast.error(getErrorMessage(err, 'Failed to open a repair'));
      }
    } finally {
      setRepairing(false);
    }
  };

  // --- Take the rig out of service ---------------------------------------

  const unavailable = statuses.filter((s) => s.isAvailable === false);
  const fullReason = `Out of service after the ${check.templateName} check: ${check.findings.join(', ')}`;
  // Five long findings can pass the limit, and the server would refuse a reason nobody typed.
  const defaultReason =
    fullReason.length > STATUS_REASON_MAX ? `${fullReason.slice(0, STATUS_REASON_MAX - 1)}…` : fullReason;
  const [statusDialogOpen, setStatusDialogOpen] = useState(false);
  const [chosenStatus, setChosenStatus] = useState('');
  const [reason, setReason] = useState('');
  const [changing, setChanging] = useState(false);
  const statusSelectId = useId();
  const reasonId = useId();
  const reasonHintId = useId();
  // The check log lists at most five findings per check, so the prefilled
  // reason can name fewer items than the check found.
  const unlistedFindings = check.findingCount > check.findings.length;

  const openStatusDialog = () => {
    const preferred = unavailable.find((s) => s.defaultStatus === 'out_of_service') ?? unavailable[0];
    setChosenStatus(preferred?.id ?? '');
    setReason(defaultReason);
    setStatusDialogOpen(true);
  };

  const takeOutOfService = async () => {
    const status = unavailable.find((s) => s.id === chosenStatus);
    if (!status) return;
    setChanging(true);
    try {
      await apparatusService.changeStatus(apparatusId, {
        statusId: status.id,
        ...(reason.trim() ? { reason: reason.trim() } : {}),
      });
      setCurrentStatus(status);
      setStatusDialogOpen(false);
      toast.success(`${unitLabel} is now ${status.name}`);
      onStatusChanged();
    } catch (err: unknown) {
      // The dialog stays open, so the reason as written survives a retry.
      toast.error(getErrorMessage(err, 'Failed to change the status'));
    } finally {
      setChanging(false);
    }
  };

  const showStatusChange = canChangeStatus && currentStatus?.isAvailable === true && unavailable.length > 0;
  const showStatusLoadFailed = canChangeStatus && statusLoadFailed;
  const showOtherRig = mayChangeStatus && !checkedThisRig;
  if (!canOpenRepair && !showStatusChange && !showStatusLoadFailed && !showOtherRig) return null;

  return (
    <div className="flex flex-wrap gap-2">
      {canOpenRepair && (
        <button
          type="button"
          className="btn-secondary inline-flex items-center gap-1.5 text-sm"
          disabled={repairing}
          onClick={() => void openRepair()}
        >
          {repairing ? (
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          ) : (
            <Wrench className="h-4 w-4" aria-hidden="true" />
          )}
          Open a repair
        </button>
      )}
      {showStatusChange && (
        <button
          type="button"
          className="btn-secondary inline-flex items-center gap-1.5 text-sm"
          onClick={openStatusDialog}
        >
          <PowerOff className="h-4 w-4" aria-hidden="true" />
          Take the rig out of service
        </button>
      )}
      {showOtherRig && (
        <p className="text-theme-text-secondary w-full text-sm">
          The latest check with findings was done on a different rig, before its shift was moved to {unitLabel}. To take
          that rig out of service, open it in Apparatus.
        </p>
      )}
      {showStatusLoadFailed && (
        <div className="alert-warning flex w-full flex-wrap items-center gap-2 text-sm" role="alert">
          <span>
            The rig&apos;s current status could not be loaded, so it cannot be taken out of service from here.
          </span>
          <button type="button" className="btn-secondary text-sm" onClick={() => setStatusReloadKey((key) => key + 1)}>
            Retry
          </button>
        </div>
      )}

      <Modal
        isOpen={typePickerOpen}
        onClose={() => setTypePickerOpen(false)}
        title="Choose a repair type"
        size="sm"
        onSubmit={(e) => {
          e.preventDefault();
          if (chosenType) void openRepair(chosenType);
        }}
        footer={
          <div className="flex justify-end gap-2">
            <button type="button" className="btn-secondary" onClick={() => setTypePickerOpen(false)}>
              Cancel
            </button>
            <button
              type="submit"
              className="btn-primary inline-flex items-center gap-2"
              disabled={repairing || !chosenType}
            >
              {repairing && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
              Open the repair
            </button>
          </div>
        }
      >
        <div className="space-y-3">
          <p className="text-theme-text-secondary text-sm">
            Your department has no type set for a repair from a check, or the one it set has been removed. Pick one for
            this repair; an administrator can set the default under the scheduling notification settings.
          </p>
          {typesFailed ? (
            <p className="alert-danger text-sm" role="alert">
              The maintenance types could not be loaded.
            </p>
          ) : types === null ? (
            <p className="text-theme-text-muted text-sm" role="status">
              Loading the maintenance types…
            </p>
          ) : (
            <div>
              <label htmlFor={typeSelectId} className="form-label">
                Repair type
              </label>
              <select
                id={typeSelectId}
                className="form-input"
                value={chosenType}
                onChange={(e) => setChosenType(e.target.value)}
              >
                <option value="">Choose a type</option>
                {types.map((type) => (
                  <option key={type.id} value={type.id}>
                    {type.name}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>
      </Modal>

      <Modal
        isOpen={statusDialogOpen}
        onClose={() => setStatusDialogOpen(false)}
        title="Take the rig out of service"
        size="sm"
        onSubmit={(e) => {
          e.preventDefault();
          void takeOutOfService();
        }}
        footer={
          <div className="flex justify-end gap-2">
            <button type="button" className="btn-secondary" onClick={() => setStatusDialogOpen(false)}>
              Keep it in service
            </button>
            <button
              type="submit"
              className="btn-primary inline-flex items-center gap-2"
              disabled={changing || !chosenStatus}
            >
              {changing && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
              Take out of service
            </button>
          </div>
        }
      >
        <div className="space-y-3">
          <p className="text-theme-text-secondary text-sm">
            {unitLabel} will show as unable to respond to calls, on its shifts and on the fleet board, until its status
            is changed back.
          </p>
          <div>
            <label htmlFor={statusSelectId} className="form-label">
              New status
            </label>
            <select
              id={statusSelectId}
              className="form-input"
              value={chosenStatus}
              onChange={(e) => setChosenStatus(e.target.value)}
            >
              {unavailable.map((status) => (
                <option key={status.id} value={status.id}>
                  {status.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor={reasonId} className="form-label">
              Reason
            </label>
            <textarea
              id={reasonId}
              className="form-input"
              rows={3}
              maxLength={STATUS_REASON_MAX}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              {...(unlistedFindings ? { 'aria-describedby': reasonHintId } : {})}
            />
            {unlistedFindings && (
              <p id={reasonHintId} className="text-theme-text-muted mt-1 text-xs">
                This check found {check.findingCount} items; only the first {check.findings.length} are listed. Edit the
                reason to name the rest.
              </p>
            )}
          </div>
        </div>
      </Modal>
    </div>
  );
};

export default RigFindingsActions;
