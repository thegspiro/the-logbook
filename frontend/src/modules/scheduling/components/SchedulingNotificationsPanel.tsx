/**
 * Scheduling Notifications Panel
 *
 * Shift decline/drop, assignment, shift reminder and equipment check
 * failure alert settings, all stored in the organization's settings JSON
 * and each read by the sender it configures.
 *
 * Six on/off switches (New Assignment, Assignment Confirmed, Assignment
 * Declined, Time-Off Approved, Swap Request, Understaffed Shift) used to sit
 * above these. They stored `schedule_change` notification rules that no
 * sender consulted, so they were removed (owner decision W36-1, CLAUDE.md
 * pitfall 19) rather than left implying a notice could be silenced.
 *
 * Extracted from the SchedulingPage monolith for maintainability.
 */

import React, { useState, useEffect, useCallback, useId, useRef } from 'react';
import { Bell, Clock, Loader2, Mail, AlertTriangle, UserPlus } from 'lucide-react';
import toast from 'react-hot-toast';
import { organizationService } from '../../../services/api';
import { getErrorMessage } from '../../../utils/errorHandling';
import { useEmailListInput } from '../../../hooks/useEmailListInput';
import { FormField } from '../../../components/ux/FormField';
import { apparatusMaintenanceTypeService } from '@/modules/apparatus/services/api';
import type { ApparatusMaintenanceType } from '@/modules/apparatus/types';

interface DeclineSettings {
  notify_on_decline: boolean;
  notify_roles: string[];
  notify_shift_officer: boolean;
  send_email: boolean;
  cc_emails: string[];
}

interface AssignmentSettings {
  notify_on_assignment: boolean;
  send_email: boolean;
  cc_emails: string[];
}

interface ShiftReminderSettings {
  enabled: boolean;
  lookahead_hours: number;
  send_email: boolean;
  cc_emails: string[];
}

interface EquipmentCheckAlertSettings {
  notify_on_failure: boolean;
  notify_roles: string[];
  notify_shift_officer: boolean;
  send_email: boolean;
  cc_emails: string[];
  /** The maintenance type "Open a repair" files a failed check under; null asks each time. */
  repair_maintenance_type_id: string | null;
}

const DEFAULT_DECLINE_SETTINGS: DeclineSettings = {
  notify_on_decline: true,
  notify_roles: ['chief', 'deputy_chief', 'captain'],
  notify_shift_officer: true,
  send_email: false,
  cc_emails: [],
};

const DEFAULT_ASSIGNMENT_SETTINGS: AssignmentSettings = {
  notify_on_assignment: true,
  send_email: false,
  cc_emails: [],
};

// send_email defaults to true because the reminder sender does
// (`reminder_cfg.get("send_email", True)` in scheduled_tasks.py): a department
// that never saved this panel receives reminder emails, so the box must show
// ticked. A false default here showed it unticked while the emails went out.
const DEFAULT_REMINDER_SETTINGS: ShiftReminderSettings = {
  enabled: true,
  lookahead_hours: 2,
  send_email: true,
  cc_emails: [],
};

// Only what shows before the settings load. The server reports
// EquipmentCheckAlertSettings' defaults (backend schemas/organization.py) for
// a department that never saved this section, and the failure-alert sender
// reads that same model, so these must match it.
const DEFAULT_EQUIPMENT_ALERT_SETTINGS: EquipmentCheckAlertSettings = {
  notify_on_failure: true,
  notify_roles: ['chief', 'captain'],
  notify_shift_officer: true,
  send_email: false,
  cc_emails: [],
  repair_maintenance_type_id: null,
};

const AVAILABLE_ROLES = [
  { value: 'chief', label: 'Chief' },
  { value: 'deputy_chief', label: 'Deputy Chief' },
  { value: 'assistant_chief', label: 'Assistant Chief' },
  { value: 'captain', label: 'Captain' },
  { value: 'lieutenant', label: 'Lieutenant' },
  { value: 'sergeant', label: 'Sergeant' },
];

interface CcEmailInputProps {
  id: string;
  cc: ReturnType<typeof useEmailListInput>;
  emails: string[];
  /** Whether this list's section is saving, which disables its fieldset. */
  saving: boolean;
}

/**
 * One "CC additional email addresses" list. Its box was labelled only by its
 * placeholder, and Add stored whatever was typed; the hook now refuses an
 * address that is not one and this shows why, on the field.
 */
const CcEmailInput: React.FC<CcEmailInputProps> = ({ id, cc, emails, saving }) => {
  const inputRef = useRef<HTMLInputElement>(null);
  // Every add or remove saves the section, and the section's fieldset is
  // disabled while it saves, which makes the browser drop focus to the page.
  // Armed only by a change that starts a save: a refused address starts
  // none, and must not pull focus back when some other control's save ends.
  const refocusAfterSave = useRef(false);

  useEffect(() => {
    if (saving || !refocusAfterSave.current) return;
    refocusAfterSave.current = false;
    // Only when focus was lost to the page; never away from a control the
    // officer has since moved to.
    const active = document.activeElement;
    if (active === null || active === document.body) inputRef.current?.focus();
  }, [saving]);

  const add = () => {
    if (cc.add()) refocusAfterSave.current = true;
  };
  const remove = (email: string) => {
    refocusAfterSave.current = true;
    cc.remove(email);
  };

  return (
    <FormField
      id={id}
      label="CC additional email addresses"
      labelClassName="text-theme-text-secondary mb-1.5 block text-xs font-medium"
      error={cc.error}
    >
      {(field) => (
        <>
          <div className="mb-2 flex items-center gap-2">
            <input
              spellCheck={false}
              {...field}
              ref={inputRef}
              type="email"
              autoComplete="off"
              value={cc.inputValue}
              onChange={(e) => cc.setInputValue(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  add();
                }
              }}
              placeholder="email@example.com"
              className="form-input-sm flex-1"
            />
            <button
              type="button"
              onClick={add}
              className="touch:min-h-11 rounded-lg bg-violet-700 px-3 py-1 text-xs text-white hover:bg-violet-800"
            >
              Add
            </button>
          </div>
          {emails.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {emails.map((email) => (
                <span
                  key={email}
                  className="bg-theme-surface-hover text-theme-text-secondary inline-flex max-w-full items-center gap-1 rounded-full px-2 py-0.5 text-xs break-all"
                >
                  {email}
                  <button
                    type="button"
                    onClick={() => remove(email)}
                    aria-label={`Remove ${email}`}
                    className="text-theme-text-muted hover:text-red-500"
                  >
                    <span aria-hidden="true">&times;</span>
                  </button>
                </span>
              ))}
            </div>
          )}
        </>
      )}
    </FormField>
  );
};

export const SchedulingNotificationsPanel: React.FC = () => {
  const reminderLookaheadId = useId();
  const reminderHeadingId = useId();

  // Shift decline/drop notification settings (stored in org settings)
  const [declineSettings, setDeclineSettings] = useState<DeclineSettings>(DEFAULT_DECLINE_SETTINGS);
  const [loadingDecline, setLoadingDecline] = useState(true);
  const [savingDecline, setSavingDecline] = useState(false);

  const [assignmentSettings, setAssignmentSettings] = useState<AssignmentSettings>(DEFAULT_ASSIGNMENT_SETTINGS);
  const [loadingAssignment, setLoadingAssignment] = useState(true);
  const [savingAssignment, setSavingAssignment] = useState(false);

  const [reminderSettings, setReminderSettings] = useState<ShiftReminderSettings>(DEFAULT_REMINDER_SETTINGS);
  const [loadingReminder, setLoadingReminder] = useState(true);
  const [savingReminder, setSavingReminder] = useState(false);

  const [equipAlertSettings, setEquipAlertSettings] = useState<EquipmentCheckAlertSettings>(
    DEFAULT_EQUIPMENT_ALERT_SETTINGS
  );
  const [loadingEquipAlerts, setLoadingEquipAlerts] = useState(true);
  const [savingEquipAlerts, setSavingEquipAlerts] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  // The repair type select's choices. Listing them takes apparatus.view or
  // apparatus.manage, which the settings.manage or
  // organization.update_settings holder saving this panel may not hold.
  const [maintenanceTypes, setMaintenanceTypes] = useState<ApparatusMaintenanceType[] | null>(null);
  const [maintenanceTypesFailed, setMaintenanceTypesFailed] = useState(false);
  const repairTypeId = useId();

  useEffect(() => {
    let current = true;
    void (async () => {
      try {
        const types = await apparatusMaintenanceTypeService.getMaintenanceTypes();
        if (current) setMaintenanceTypes(types);
      } catch {
        if (current) setMaintenanceTypesFailed(true);
      }
    })();
    return () => {
      current = false;
    };
  }, []);

  // Load org settings (decline + equipment alerts)
  useEffect(() => {
    const load = async () => {
      setLoadFailed(false);
      setLoadingDecline(true);
      setLoadingAssignment(true);
      setLoadingReminder(true);
      setLoadingEquipAlerts(true);
      try {
        const settings = await organizationService.getSettings();
        const settingsObj = settings as Record<string, unknown>;
        const sched = settingsObj.scheduling as Partial<DeclineSettings> | undefined;
        if (sched) {
          setDeclineSettings({ ...DEFAULT_DECLINE_SETTINGS, ...sched });
        }
        const assignCfg = settingsObj.scheduling_assignment as Partial<AssignmentSettings> | undefined;
        if (assignCfg) {
          setAssignmentSettings({ ...DEFAULT_ASSIGNMENT_SETTINGS, ...assignCfg });
        }
        const reminderCfg = settingsObj.shift_reminders as Partial<ShiftReminderSettings> | undefined;
        if (reminderCfg) {
          setReminderSettings({ ...DEFAULT_REMINDER_SETTINGS, ...reminderCfg });
        }
        const equipAlerts = settingsObj.equipment_check_alerts as Partial<EquipmentCheckAlertSettings> | undefined;
        if (equipAlerts) {
          setEquipAlertSettings({ ...DEFAULT_EQUIPMENT_ALERT_SETTINGS, ...equipAlerts });
        }
      } catch {
        // A section with no stored value is handled above by its defaults; a
        // thrown read is a failure. Showing the defaults as live controls let
        // one click save a whole section of them over what is stored.
        setLoadFailed(true);
      } finally {
        setLoadingDecline(false);
        setLoadingAssignment(false);
        setLoadingReminder(false);
        setLoadingEquipAlerts(false);
      }
    };
    void load();
  }, [reloadKey]);

  const saveDeclineSettings = async (updated: DeclineSettings) => {
    setSavingDecline(true);
    try {
      await organizationService.updateSettings({ scheduling: updated });
      setDeclineSettings(updated);
      toast.success('Decline notification settings saved');
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to save settings'));
    } finally {
      setSavingDecline(false);
    }
  };

  const saveAssignmentSettings = async (updated: AssignmentSettings) => {
    setSavingAssignment(true);
    try {
      await organizationService.updateSettings({ scheduling_assignment: updated });
      setAssignmentSettings(updated);
      toast.success('Assignment notification settings saved');
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to save settings'));
    } finally {
      setSavingAssignment(false);
    }
  };

  const onAssignCcChange = useCallback(
    (emails: string[]) => {
      void saveAssignmentSettings({ ...assignmentSettings, cc_emails: emails });
    },
    [assignmentSettings]
  );
  const assignCc = useEmailListInput(assignmentSettings.cc_emails, onAssignCcChange);

  const saveReminderSettings = async (updated: ShiftReminderSettings) => {
    setSavingReminder(true);
    try {
      await organizationService.updateSettings({ shift_reminders: updated });
      setReminderSettings(updated);
      toast.success('Shift reminder settings saved');
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to save settings'));
    } finally {
      setSavingReminder(false);
    }
  };

  const onReminderCcChange = useCallback(
    (emails: string[]) => {
      void saveReminderSettings({ ...reminderSettings, cc_emails: emails });
    },
    [reminderSettings]
  );
  const reminderCc = useEmailListInput(reminderSettings.cc_emails, onReminderCcChange);

  const saveEquipAlertSettings = async (updated: EquipmentCheckAlertSettings) => {
    setSavingEquipAlerts(true);
    try {
      await organizationService.updateSettings({ equipment_check_alerts: updated });
      setEquipAlertSettings(updated);
      toast.success('Equipment check alert settings saved');
    } catch (err) {
      toast.error(getErrorMessage(err, 'Failed to save settings'));
    } finally {
      setSavingEquipAlerts(false);
    }
  };

  const toggleRole = (role: string) => {
    const updated = { ...declineSettings };
    if (updated.notify_roles.includes(role)) {
      updated.notify_roles = updated.notify_roles.filter((r) => r !== role);
    } else {
      updated.notify_roles = [...updated.notify_roles, role];
    }
    void saveDeclineSettings(updated);
  };

  const toggleEquipRole = (role: string) => {
    const updated = { ...equipAlertSettings };
    if (updated.notify_roles.includes(role)) {
      updated.notify_roles = updated.notify_roles.filter((r) => r !== role);
    } else {
      updated.notify_roles = [...updated.notify_roles, role];
    }
    void saveEquipAlertSettings(updated);
  };

  const onDeclineCcChange = useCallback(
    (emails: string[]) => {
      void saveDeclineSettings({ ...declineSettings, cc_emails: emails });
    },
    [declineSettings]
  );
  const declineCc = useEmailListInput(declineSettings.cc_emails, onDeclineCcChange);

  const onEquipCcChange = useCallback(
    (emails: string[]) => {
      void saveEquipAlertSettings({ ...equipAlertSettings, cc_emails: emails });
    },
    [equipAlertSettings]
  );
  const equipCc = useEmailListInput(equipAlertSettings.cc_emails, onEquipCcChange);

  if (loadFailed) {
    return (
      <div className="alert-danger flex flex-wrap items-center justify-between gap-3" role="alert">
        <p>The scheduling notification settings could not be loaded, so they cannot be changed yet.</p>
        <button type="button" className="btn-secondary btn-sm" onClick={() => setReloadKey((key) => key + 1)}>
          Try again
        </button>
      </div>
    );
  }

  return (
    <div className="card-secondary p-4 sm:p-5">
      <div className="mb-1 flex items-center gap-2">
        <Bell className="h-4 w-4 text-violet-500" />
        <h3 className="text-theme-text-primary text-base font-semibold">Scheduling Notifications</h3>
      </div>
      <p className="text-theme-text-muted mb-4 text-xs">
        Choose who is told when shifts are declined, assigned or coming up, and when an equipment check fails.
      </p>

      {/* Shift Decline/Drop Notification Settings */}
      <div>
        <div className="mb-1 flex items-center gap-2">
          <Mail className="h-4 w-4 text-amber-500" />
          <h4 className="text-theme-text-primary text-sm font-semibold">Shift Decline / Drop Alerts</h4>
          {savingDecline && <Loader2 className="text-theme-text-muted h-3 w-3 animate-spin" />}
        </div>
        <p className="text-theme-text-muted mb-3 text-xs">
          Alert specific roles when a member declines or drops a shift, or when approved time off empties their seat.
        </p>

        {loadingDecline ? (
          <div className="text-theme-text-muted flex items-center gap-2 py-2 text-sm" role="status" aria-live="polite">
            <Loader2 className="h-4 w-4 animate-spin" /> Loading settings...
          </div>
        ) : (
          // Every control here saves the whole section, built from the state the
          // last save wrote. A second change made while one is in flight would
          // be built from that stale state and drop the first, so the section is
          // locked until its save settles.
          <fieldset disabled={savingDecline} className="min-w-0 space-y-3">
            {/* Master toggle */}
            <label className="mobile-touch-row flex cursor-pointer items-center gap-3">
              <input
                type="checkbox"
                checked={declineSettings.notify_on_decline}
                onChange={(e) => {
                  void saveDeclineSettings({ ...declineSettings, notify_on_decline: e.target.checked });
                }}
                className="border-theme-surface-border h-4 w-4 rounded text-violet-600 focus:ring-violet-500"
              />
              <span className="text-theme-text-primary text-sm">Enable decline/drop notifications</span>
            </label>

            {declineSettings.notify_on_decline && (
              <>
                {/* Notify shift officer */}
                <label className="mobile-touch-row ml-4 flex cursor-pointer items-center gap-3">
                  <input
                    type="checkbox"
                    checked={declineSettings.notify_shift_officer}
                    onChange={(e) => {
                      void saveDeclineSettings({ ...declineSettings, notify_shift_officer: e.target.checked });
                    }}
                    className="border-theme-surface-border h-4 w-4 rounded text-violet-600 focus:ring-violet-500"
                  />
                  <span className="text-theme-text-secondary text-sm">Notify the shift officer</span>
                </label>

                {/* Notify roles */}
                <div className="ml-4">
                  <p className="text-theme-text-secondary mb-1.5 text-xs font-medium">Notify these roles:</p>
                  <div className="flex flex-wrap gap-2">
                    {AVAILABLE_ROLES.map((role) => (
                      <button
                        key={role.value}
                        type="button"
                        aria-pressed={declineSettings.notify_roles.includes(role.value)}
                        onClick={() => toggleRole(role.value)}
                        className={`mobile-touch-target rounded-lg border px-2.5 text-xs transition-colors ${
                          declineSettings.notify_roles.includes(role.value)
                            ? 'border-violet-500/30 bg-violet-500/10 text-violet-700 dark:text-violet-400'
                            : 'bg-theme-surface-hover border-theme-surface-border text-theme-text-muted hover:text-theme-text-secondary'
                        }`}
                      >
                        {role.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Send email toggle */}
                <label className="mobile-touch-row ml-4 flex cursor-pointer items-center gap-3">
                  <input
                    type="checkbox"
                    checked={declineSettings.send_email}
                    onChange={(e) => {
                      void saveDeclineSettings({ ...declineSettings, send_email: e.target.checked });
                    }}
                    className="border-theme-surface-border h-4 w-4 rounded text-violet-600 focus:ring-violet-500"
                  />
                  <span className="text-theme-text-secondary text-sm">Also send email notification</span>
                </label>

                {/* CC emails */}
                {declineSettings.send_email && (
                  <div className="ml-4">
                    <CcEmailInput
                      id="cc-decline"
                      cc={declineCc}
                      emails={declineSettings.cc_emails}
                      saving={savingDecline}
                    />
                  </div>
                )}
              </>
            )}
          </fieldset>
        )}
      </div>

      {/* Shift Assignment Notification Settings */}
      <div className="border-theme-surface-border mt-5 border-t pt-5">
        <div className="mb-1 flex items-center gap-2">
          <UserPlus className="h-4 w-4 text-blue-500" />
          <h4 className="text-theme-text-primary text-sm font-semibold">Shift Assignment Alerts</h4>
          {savingAssignment && <Loader2 className="text-theme-text-muted h-3 w-3 animate-spin" />}
        </div>
        <p className="text-theme-text-muted mb-3 text-xs">Notify members when they are assigned to a shift.</p>

        {loadingAssignment ? (
          <div className="text-theme-text-muted flex items-center gap-2 py-2 text-sm">
            <Loader2 className="h-4 w-4 animate-spin" /> Loading settings...
          </div>
        ) : (
          <fieldset disabled={savingAssignment} className="min-w-0 space-y-3">
            {/* Master toggle */}
            <label className="mobile-touch-row flex cursor-pointer items-center gap-3">
              <input
                type="checkbox"
                checked={assignmentSettings.notify_on_assignment}
                onChange={(e) => {
                  void saveAssignmentSettings({ ...assignmentSettings, notify_on_assignment: e.target.checked });
                }}
                className="border-theme-surface-border h-4 w-4 rounded text-blue-600 focus:ring-blue-500"
              />
              <span className="text-theme-text-primary text-sm">Enable assignment notifications</span>
            </label>

            {assignmentSettings.notify_on_assignment && (
              <>
                {/* Send email toggle */}
                <label className="mobile-touch-row ml-4 flex cursor-pointer items-center gap-3">
                  <input
                    type="checkbox"
                    checked={assignmentSettings.send_email}
                    onChange={(e) => {
                      void saveAssignmentSettings({ ...assignmentSettings, send_email: e.target.checked });
                    }}
                    className="border-theme-surface-border h-4 w-4 rounded text-blue-600 focus:ring-blue-500"
                  />
                  <span className="text-theme-text-secondary text-sm">Also send email notification</span>
                </label>

                {/* CC emails */}
                {assignmentSettings.send_email && (
                  <div className="ml-4">
                    <CcEmailInput
                      id="cc-assignment"
                      cc={assignCc}
                      emails={assignmentSettings.cc_emails}
                      saving={savingAssignment}
                    />
                  </div>
                )}
              </>
            )}
          </fieldset>
        )}
      </div>

      {/* Start-of-Shift Reminder Settings */}
      <section aria-labelledby={reminderHeadingId} className="border-theme-surface-border mt-5 border-t pt-5">
        <div className="mb-1 flex items-center gap-2">
          <Clock className="h-4 w-4 text-green-500" />
          <h4 id={reminderHeadingId} className="text-theme-text-primary text-sm font-semibold">
            Start-of-Shift Reminders
          </h4>
          {savingReminder && <Loader2 className="text-theme-text-muted h-3 w-3 animate-spin" />}
        </div>
        <p className="text-theme-text-muted mb-3 text-xs">
          Remind assigned members before their shift starts. Includes the list of equipment checklists they need to
          complete.
        </p>

        {loadingReminder ? (
          <div className="text-theme-text-muted flex items-center gap-2 py-2 text-sm">
            <Loader2 className="h-4 w-4 animate-spin" /> Loading settings...
          </div>
        ) : (
          <fieldset disabled={savingReminder} className="min-w-0 space-y-3">
            {/* Master toggle */}
            <label className="mobile-touch-row flex cursor-pointer items-center gap-3">
              <input
                type="checkbox"
                checked={reminderSettings.enabled}
                onChange={(e) => {
                  void saveReminderSettings({ ...reminderSettings, enabled: e.target.checked });
                }}
                className="border-theme-surface-border h-4 w-4 rounded text-green-700 focus:ring-green-500 dark:text-green-600"
              />
              <span className="text-theme-text-primary text-sm">Enable start-of-shift reminders</span>
            </label>

            {reminderSettings.enabled && (
              <>
                {/* Lookahead hours */}
                <div className="ml-4">
                  {/* htmlFor rather than wrapping: the select is the label's
                      sibling, and this keeps the block layout while still giving
                      it a name. Without the association a screen reader
                      announces a combo box with no question attached. */}
                  <label
                    htmlFor={reminderLookaheadId}
                    className="text-theme-text-secondary mb-1 block text-xs font-medium"
                  >
                    How long before the shift starts:
                  </label>
                  <select
                    id={reminderLookaheadId}
                    value={reminderSettings.lookahead_hours}
                    onChange={(e) => {
                      void saveReminderSettings({
                        ...reminderSettings,
                        lookahead_hours: Number(e.target.value),
                      });
                    }}
                    className="form-input-sm"
                  >
                    <option value={1}>1 hour</option>
                    <option value={2}>2 hours</option>
                    <option value={3}>3 hours</option>
                    <option value={4}>4 hours</option>
                    <option value={6}>6 hours</option>
                    <option value={12}>12 hours</option>
                    <option value={24}>24 hours</option>
                  </select>
                </div>

                {/* Send email toggle */}
                <label className="mobile-touch-row ml-4 flex cursor-pointer items-center gap-3">
                  <input
                    type="checkbox"
                    checked={reminderSettings.send_email}
                    onChange={(e) => {
                      void saveReminderSettings({ ...reminderSettings, send_email: e.target.checked });
                    }}
                    className="border-theme-surface-border h-4 w-4 rounded text-green-700 focus:ring-green-500 dark:text-green-600"
                  />
                  <span className="text-theme-text-secondary text-sm">Also send email notification</span>
                </label>

                {/* CC emails */}
                {reminderSettings.send_email && (
                  <div className="ml-4">
                    <CcEmailInput
                      id="cc-reminder"
                      cc={reminderCc}
                      emails={reminderSettings.cc_emails}
                      saving={savingReminder}
                    />
                  </div>
                )}
              </>
            )}
          </fieldset>
        )}
      </section>

      {/* Equipment Check Failure Alerts */}
      <div className="border-theme-surface-border mt-5 border-t pt-5">
        <div className="mb-1 flex items-center gap-2">
          <AlertTriangle className="h-4 w-4 text-red-500" />
          <h4 className="text-theme-text-primary text-sm font-semibold">Equipment Check Alerts</h4>
          {savingEquipAlerts && <Loader2 className="text-theme-text-muted h-3 w-3 animate-spin" />}
        </div>
        <p className="text-theme-text-muted mb-3 text-xs">
          Alert specific roles when an equipment check fails. Failed checks also flag the apparatus with a deficiency
          indicator.
        </p>

        {loadingEquipAlerts ? (
          <div className="text-theme-text-muted flex items-center gap-2 py-2 text-sm" role="status" aria-live="polite">
            <Loader2 className="h-4 w-4 animate-spin" /> Loading settings...
          </div>
        ) : (
          <fieldset disabled={savingEquipAlerts} className="min-w-0 space-y-3">
            {/* Master toggle */}
            <label className="mobile-touch-row flex cursor-pointer items-center gap-3">
              <input
                type="checkbox"
                checked={equipAlertSettings.notify_on_failure}
                onChange={(e) => {
                  void saveEquipAlertSettings({
                    ...equipAlertSettings,
                    notify_on_failure: e.target.checked,
                  });
                }}
                className="border-theme-surface-border h-4 w-4 rounded text-red-600 focus:ring-red-500"
              />
              <span className="text-theme-text-primary text-sm">Notify on equipment check failure</span>
            </label>

            {equipAlertSettings.notify_on_failure && (
              <>
                {/* Notify shift officer */}
                <label className="mobile-touch-row ml-4 flex cursor-pointer items-center gap-3">
                  <input
                    type="checkbox"
                    checked={equipAlertSettings.notify_shift_officer}
                    onChange={(e) => {
                      void saveEquipAlertSettings({
                        ...equipAlertSettings,
                        notify_shift_officer: e.target.checked,
                      });
                    }}
                    className="border-theme-surface-border h-4 w-4 rounded text-red-600 focus:ring-red-500"
                  />
                  <span className="text-theme-text-secondary text-sm">Notify the shift officer</span>
                </label>

                {/* Notify roles */}
                <div className="ml-4">
                  <p className="text-theme-text-secondary mb-1.5 text-xs font-medium">Notify these roles:</p>
                  <div className="flex flex-wrap gap-2">
                    {AVAILABLE_ROLES.map((role) => (
                      <button
                        key={role.value}
                        type="button"
                        aria-pressed={equipAlertSettings.notify_roles.includes(role.value)}
                        onClick={() => toggleEquipRole(role.value)}
                        className={`mobile-touch-target rounded-lg border px-2.5 text-xs transition-colors ${
                          equipAlertSettings.notify_roles.includes(role.value)
                            ? 'border-red-500/30 bg-red-500/10 text-red-700 dark:text-red-400'
                            : 'bg-theme-surface-hover border-theme-surface-border text-theme-text-muted hover:text-theme-text-secondary'
                        }`}
                      >
                        {role.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Send email toggle */}
                <label className="mobile-touch-row ml-4 flex cursor-pointer items-center gap-3">
                  <input
                    type="checkbox"
                    checked={equipAlertSettings.send_email}
                    onChange={(e) => {
                      void saveEquipAlertSettings({
                        ...equipAlertSettings,
                        send_email: e.target.checked,
                      });
                    }}
                    className="border-theme-surface-border h-4 w-4 rounded text-red-600 focus:ring-red-500"
                  />
                  <span className="text-theme-text-secondary text-sm">Also send email notification</span>
                </label>

                {/* CC emails */}
                {equipAlertSettings.send_email && (
                  <div className="ml-4">
                    <CcEmailInput
                      id="cc-equipment-alert"
                      cc={equipCc}
                      emails={equipAlertSettings.cc_emails}
                      saving={savingEquipAlerts}
                    />
                  </div>
                )}
              </>
            )}

            {/* Read by "Open a repair" whether or not the alert is on, so it
                sits outside the alert's own options. */}
            <div>
              {maintenanceTypesFailed ? (
                <p className="text-theme-text-muted text-xs">
                  The maintenance types could not be loaded, so the repair type cannot be changed here.
                </p>
              ) : maintenanceTypes === null ? (
                <p className="text-theme-text-muted text-xs" role="status">
                  Loading the maintenance types…
                </p>
              ) : (
                <>
                  <label htmlFor={repairTypeId} className="form-label">
                    Repair type
                  </label>
                  <select
                    id={repairTypeId}
                    className="form-input max-w-sm"
                    value={equipAlertSettings.repair_maintenance_type_id ?? ''}
                    onChange={(e) => {
                      void saveEquipAlertSettings({
                        ...equipAlertSettings,
                        // An explicit null clears the stored type (Pitfall #1).
                        repair_maintenance_type_id: e.target.value || null,
                      });
                    }}
                  >
                    <option value="">Ask each time</option>
                    {maintenanceTypes.map((type) => (
                      <option key={type.id} value={type.id}>
                        {type.name}
                      </option>
                    ))}
                    {/* A stored type no longer listed (made inactive) still shows as chosen. */}
                    {equipAlertSettings.repair_maintenance_type_id &&
                      !maintenanceTypes.some((t) => t.id === equipAlertSettings.repair_maintenance_type_id) && (
                        <option value={equipAlertSettings.repair_maintenance_type_id}>A type no longer offered</option>
                      )}
                  </select>
                  <p className="text-theme-text-muted mt-1 text-xs">
                    What a repair opened from a failed check is filed under.
                  </p>
                </>
              )}
            </div>
          </fieldset>
        )}
      </div>
    </div>
  );
};

export default SchedulingNotificationsPanel;
