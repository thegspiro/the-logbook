/**
 * Volunteer staffing for an outreach event, on the event page.
 *
 * Owner decision, 2026-11-20: an outreach event an officer created directly
 * can open the same role-based signup sheet a public request opens, starting
 * from a request type's role preset. An event scheduled from a request is
 * staffed from the request; this card shows that sheet and links there to
 * change it. Rendered only when the detail endpoint says the caller may staff
 * the event (`can_staff_event`).
 *
 * Once its own sheet is open, the organizer can email the membership for help
 * (owner decision, 2026-11-22), as a request's sheet always could.
 */

import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router';
import toast from 'react-hot-toast';
import { Megaphone, Send, UserPlus } from 'lucide-react';
import { eventRequestService, eventService } from '../../services/api';
import MemberAudiencePicker from '../member-audience/MemberAudiencePicker';
import { EMPTY_AUDIENCE, type MemberAudienceChoice } from '../../types/memberAudience';
import { useAuthStore } from '../../stores/authStore';
import { useTimezone } from '../../hooks/useTimezone';
import { formatShortDateTime } from '../../utils/dateFormatting';
import type { EventStaffing, OutreachEventTypeConfig, OutreachRole, StaffingRoleNeed } from '../../types/event';
import VolunteerSeatBoard from './VolunteerSeatBoard';
import OpenSheetRequired from '../staffing/OpenSheetRequired';
import { StaffingRolesEditor } from '../staffing/StaffingRolesEditor';
import { asArray } from '../../utils/asArray';
import { getErrorMessage } from '../../utils/errorHandling';
import { initialRoleNeeds, staffingNeedsInvalid } from '../../utils/outreachRoles';
import { requestPagePath } from '../../pages/event-requests/requestInbox';

interface EventStaffingCardProps {
  eventId: string;
  /** The event has ended, so the board offers no seat. */
  isPast?: boolean;
  /** An unpublished event: its planned sheet opens when it is published. */
  isDraft?: boolean;
}

const EventStaffingCard: React.FC<EventStaffingCardProps> = ({ eventId, isPast = false, isDraft = false }) => {
  // A shared station sends nobody a message: the backend refuses it.
  const atStation = useAuthStore((s) => Boolean(s.user?.station));
  const [staffing, setStaffing] = useState<EventStaffing | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [roles, setRoles] = useState<OutreachRole[]>([]);
  const [types, setTypes] = useState<OutreachEventTypeConfig[]>([]);
  const [rolesFailed, setRolesFailed] = useState(false);
  const [presetType, setPresetType] = useState('');
  // The rows as the organizer left them; null until they touch the form, so
  // the starting rows below can follow whatever loads last.
  const [editedNeeds, setNeeds] = useState<StaffingRoleNeed[] | null>(null);
  const [busy, setBusy] = useState(false);
  // The seat board reads its own copy of the sheet; a new key has it read again.
  const [boardVersion, setBoardVersion] = useState(0);
  const [showCall, setShowCall] = useState(false);
  const [callMessage, setCallMessage] = useState('');
  const [callAudience, setCallAudience] = useState<MemberAudienceChoice>(EMPTY_AUDIENCE);
  const [callCount, setCallCount] = useState<number | null>(null);
  const tz = useTimezone();

  const load = useCallback(async () => {
    try {
      setStaffing(await eventService.getStaffing(eventId));
      setLoadError(null);
    } catch (err: unknown) {
      setLoadError(getErrorMessage(err, 'Could not load volunteer staffing.'));
    }
  }, [eventId]);

  useEffect(() => {
    void load();
    const loadConfig = async () => {
      try {
        const [roleList, settings] = await Promise.all([
          eventRequestService.getOutreachRoles(),
          eventService.getModuleSettings(),
        ]);
        const configured = asArray<OutreachRole>(roleList);
        setRoles(configured);
        setTypes(asArray<OutreachEventTypeConfig>(settings?.outreach_event_types ?? []));
      } catch {
        // Without the vocabulary the form offers nothing to pick; the sheet
        // itself still loads above.
        setRolesFailed(true);
      }
    };
    void loadConfig();
  }, [load]);

  // Roles the event was created with (or a template or duplicate carried),
  // less any the department has since removed from its settings.
  const planned = (staffing?.planned_roles ?? []).filter((need) => roles.some((r) => r.value === need.role));
  // Until the organizer edits, the form shows the roles the event is waiting
  // to open, or else one of the first configured role. Derived on render
  // rather than copied into state by an effect, which drew the fallback row
  // for a frame before the waiting roles replaced it.
  const needs = editedNeeds ?? (planned.length > 0 ? planned : initialRoleNeeds([], null, roles));

  const choosePreset = (value: string) => {
    setPresetType(value);
    setNeeds(initialRoleNeeds(types, value, roles));
  };

  const open = async () => {
    setBusy(true);
    try {
      setStaffing(await eventService.openStaffing(eventId, { roles: needs }));
      setNeeds(null);
      toast.success(
        isDraft
          ? 'Saved. Members can sign up once the event is published.'
          : 'Volunteer signups are open on the schedule.'
      );
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Could not open volunteer signups.'));
    } finally {
      setBusy(false);
    }
  };

  const sendCall = async () => {
    setBusy(true);
    try {
      const result = await eventService.sendVolunteerCall(eventId, {
        ...callAudience,
        message: callMessage.trim() || undefined,
      });
      toast.success(result.message);
      setShowCall(false);
      setCallMessage('');
      setCallAudience(EMPTY_AUDIENCE);
      await load();
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Could not email the membership.'));
    } finally {
      setBusy(false);
    }
  };

  const presets = types.filter((t) => (t.default_roles?.length ?? 0) > 0);

  return (
    <section className="card p-6" aria-labelledby="event-staffing-heading">
      <h2
        id="event-staffing-heading"
        className="text-theme-text-primary mb-3 flex items-center gap-2 text-lg font-semibold"
      >
        <UserPlus className="h-5 w-5" aria-hidden="true" />
        Volunteer staffing
      </h2>
      {loadError && (
        <p className="text-sm text-red-800 dark:text-red-300" role="alert">
          {loadError}
        </p>
      )}
      {staffing?.shift_id ? (
        <div className="space-y-3">
          <VolunteerSeatBoard key={boardVersion} eventId={eventId} isPast={isPast} onChanged={load} />
          {!staffing.request_id && !isPast && (
            <OpenSheetRequired
              roles={staffing.roles}
              onSave={async (changed) => {
                setStaffing(await eventService.setRequiredSeats(eventId, changed));
                setBoardVersion((version) => version + 1);
              }}
            />
          )}
          {!staffing.request_id && (!atStation || staffing.volunteer_call_sent_at) && (
            <div className="border-theme-surface-border space-y-3 border-t pt-3">
              <div className="flex flex-wrap items-center gap-3">
                {!atStation && (
                  <button
                    type="button"
                    onClick={() => setShowCall(!showCall)}
                    disabled={busy}
                    aria-expanded={showCall}
                    className="btn-info flex items-center gap-1.5 px-3 text-sm font-medium"
                  >
                    <Megaphone className="h-4 w-4" aria-hidden="true" />
                    Email the Membership
                  </button>
                )}
                {staffing.volunteer_call_sent_at && (
                  <span className="text-theme-text-muted text-xs">
                    Last sent {formatShortDateTime(staffing.volunteer_call_sent_at, tz)}
                  </span>
                )}
              </div>
              {showCall && (
                <div className="card-secondary space-y-3 p-4">
                  <p className="text-theme-text-muted text-xs">
                    Emails the members you choose with the event details, the roles still open and a link to sign up.
                    Members who have turned off volunteer call emails are skipped.
                  </p>
                  <MemberAudiencePicker value={callAudience} onChange={setCallAudience} onCount={setCallCount} />
                  <label htmlFor="event-volunteer-call-note" className="form-label">
                    Note (optional)
                  </label>
                  <textarea
                    id="event-volunteer-call-note"
                    value={callMessage}
                    onChange={(e) => setCallMessage(e.target.value)}
                    rows={3}
                    maxLength={2000}
                    placeholder="e.g. Looking for two people with the smoke trailer."
                    className="form-input placeholder-theme-text-muted text-sm"
                  />
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => void sendCall()}
                      disabled={busy || !callCount}
                      className="btn-primary flex items-center gap-1.5 text-sm font-medium"
                    >
                      <Send className="h-4 w-4" aria-hidden="true" />
                      {busy ? 'Sending…' : 'Send Request for Help'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowCall(false)}
                      className="touch-target-phone text-theme-text-muted hover:text-theme-text-primary px-4 py-2 text-sm font-medium"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      ) : staffing?.request_id ? (
        <p className="text-theme-text-secondary text-sm">
          Volunteer signups are not open yet.{' '}
          <Link
            to={requestPagePath(staffing.request_id)}
            className="font-medium text-blue-700 underline dark:text-blue-400"
          >
            Open them from the request
          </Link>
        </p>
      ) : (
        staffing && (
          <div className="space-y-3">
            <p className="text-theme-text-secondary text-sm">
              Say what help you need and members can claim a role from Scheduling → Open Shifts.
            </p>
            {planned.length > 0 && (
              <p className="text-theme-text-secondary text-sm" data-testid="planned-staffing-note">
                {isDraft
                  ? 'Members will see signups for these roles when you publish the event. You can change the roles until then.'
                  : 'These roles were set when the event was created, but signups are not open. Open them when you are ready.'}
              </p>
            )}
            {presets.length > 0 && (
              <div>
                <label htmlFor="event-staffing-preset" className="form-label">
                  Start from
                </label>
                <select
                  id="event-staffing-preset"
                  value={presetType}
                  onChange={(e) => choosePreset(e.target.value)}
                  className="form-input"
                >
                  <option value="">No preset</option>
                  {presets.map((t) => (
                    <option key={t.value} value={t.value}>
                      {t.label}
                    </option>
                  ))}
                </select>
              </div>
            )}
            <StaffingRolesEditor
              rolesFailed={rolesFailed}
              roles={roles}
              needs={needs}
              onChange={setNeeds}
              action={
                <button
                  type="button"
                  onClick={() => void open()}
                  disabled={busy || needs.length === 0 || staffingNeedsInvalid(needs)}
                  className="btn-primary"
                >
                  {isDraft
                    ? busy
                      ? 'Saving…'
                      : planned.length > 0
                        ? 'Save roles'
                        : 'Open signups when published'
                    : busy
                      ? 'Opening…'
                      : 'Open signups'}
                </button>
              }
            />
          </div>
        )
      )}
    </section>
  );
};

export default EventStaffingCard;
