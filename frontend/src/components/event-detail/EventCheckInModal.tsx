import React from 'react';
import { Modal } from '../Modal';
import { RSVPStatus } from '../../constants/enums';
import type { RSVP } from '../../types/event';
import { getRSVPStatusLabel, getRSVPStatusColor } from '../../utils/eventHelpers';
import { formatTime } from '../../utils/dateFormatting';
import { formatLegalName, formatMemberName, memberNumberTag } from '../../utils/memberName';

interface EligibleMember {
  id: string;
  first_name: string;
  last_name: string;
  preferred_name?: string | null | undefined;
  membership_number?: string | null | undefined;
  // Hidden by the org's contact-visibility settings or the member's own
  // profile choice; not every eligible member has a searchable/displayable
  // email.
  email: string | null;
}

interface EventCheckInModalProps {
  eligibleMembers: EligibleMember[];
  /**
   * Who organized the event. Required rather than optional because
   * `exactOptionalPropertyTypes` refuses an explicit `undefined` for an
   * optional prop, and the caller has a nullable value to pass.
   */
  organizerName: string | null;
  rsvps: RSVP[];
  memberSearch: string;
  onMemberSearchChange: (search: string) => void;
  bulkAddLoading: boolean;
  onBulkAddAllEligible: () => void;
  onCheckIn: (userId: string) => void;
  onClose: () => void;
  timezone: string;
  /** Shown once check-in has closed: the form that records one member with
   * the times they were there (workflow review W80-8). */
  lateEntry?: React.ReactNode;
  /** Members whose check-in is on its way: their Check In is disabled. */
  checkingInUserIds?: ReadonlySet<string> | undefined;
}

const EventCheckInModal: React.FC<EventCheckInModalProps> = ({
  eligibleMembers,
  organizerName,
  rsvps,
  memberSearch,
  onMemberSearchChange,
  bulkAddLoading,
  onBulkAddAllEligible,
  onCheckIn,
  onClose,
  timezone,
  lateEntry,
  checkingInUserIds,
}) => {
  // Who said they are coming leads the list — including the volunteers who
  // claimed a role on an outreach event's signup sheet, who are given a going
  // RSVP (owner decision, 2026-11-20) — so the person checking in finds the
  // crew without scrolling the roster. The order within each part is kept.
  const going = new Set(rsvps.filter((r) => r.status === RSVPStatus.GOING).map((r) => r.user_id));
  const filteredMembers = eligibleMembers
    .filter(
      (member) =>
        memberSearch === '' ||
        // Either name finds the member: the one they go by, or the legal one.
        `${formatMemberName(member)} ${formatLegalName(member)}`.toLowerCase().includes(memberSearch.toLowerCase()) ||
        `${member.email ?? ''} ${memberNumberTag(member)}`.toLowerCase().includes(memberSearch.toLowerCase())
    )
    .sort((a, b) => Number(going.has(b.id)) - Number(going.has(a.id)));

  return (
    <Modal
      isOpen
      onClose={onClose}
      title="Check In Members"
      titleId="checkin-modal-title"
      aria-describedby="checkin-modal-description"
      size="lg"
      footer={
        <>
          <button
            type="button"
            onClick={onClose}
            className="btn-secondary text-theme-text-secondary inline-flex w-full justify-center text-base font-medium shadow-xs focus:ring-offset-2 sm:ml-3 sm:w-auto sm:text-sm"
          >
            Done
          </button>
        </>
      }
    >
      <div className="mb-4">
        <p id="checkin-modal-description" className="text-theme-text-secondary text-sm">
          Check in members who are at the event. Anyone you check in after it starts is credited from the event&apos;s
          start; use Edit Times for someone who arrived late.
        </p>
        {/* This dialog covers the page that names the organizer, and it is the
            screen where attendance is actually changed. */}
        {organizerName && <p className="text-theme-text-muted mt-1 text-sm">Event organized by {organizerName}</p>}
      </div>

      {lateEntry}

      <div className="mb-4">
        <button
          onClick={onBulkAddAllEligible}
          disabled={bulkAddLoading}
          className="btn-success btn-md inline-flex items-center gap-2 font-medium"
        >
          {bulkAddLoading ? (
            <>
              <svg
                className="h-4 w-4 animate-spin"
                xmlns="http://www.w3.org/2000/svg"
                fill="none"
                viewBox="0 0 24 24"
                aria-hidden="true"
              >
                <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"></path>
              </svg>
              Adding...
            </>
          ) : (
            <>
              <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0z"
                />
              </svg>
              Add All Eligible as Going
            </>
          )}
        </button>
      </div>

      <div className="mb-4">
        <label htmlFor="member-search" className="text-theme-text-secondary mb-2 block text-sm font-medium">
          Search Members
        </label>
        <input
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          type="text"
          id="member-search"
          value={memberSearch}
          onChange={(e) => onMemberSearchChange(e.target.value)}
          placeholder="Search by name, email or number..."
          className="form-input shadow-xs sm:text-sm"
        />
      </div>

      <div className="border-theme-surface-border max-h-96 overflow-y-auto rounded-md border">
        {filteredMembers.map((member) => {
          const rsvp = rsvps.find((r) => r.user_id === member.id);
          const isCheckedIn = rsvp?.checked_in || false;

          return (
            <div
              key={member.id}
              className="border-theme-surface-border hover:bg-theme-surface-hover flex items-center justify-between border-b p-3"
            >
              <div className="min-w-0 flex-1">
                <p className="text-theme-text-primary text-sm font-medium">{formatMemberName(member)}</p>
                <p className="text-theme-text-muted text-xs break-all">{member.email || memberNumberTag(member)}</p>
                {rsvp && (
                  <div className="mt-1 flex items-center space-x-2">
                    <span
                      className={`inline-flex items-center rounded px-2 py-0.5 text-xs font-medium ${getRSVPStatusColor(
                        rsvp.status
                      )}`}
                    >
                      {getRSVPStatusLabel(rsvp.status)}
                    </span>
                    {isCheckedIn && (
                      <span className="text-xs text-green-700 dark:text-green-600">
                        ✓ Checked in at {rsvp.checked_in_at && formatTime(rsvp.checked_in_at, timezone)}
                      </span>
                    )}
                  </div>
                )}
              </div>
              <div>
                {isCheckedIn ? (
                  <span className="inline-flex items-center rounded-md bg-green-100 px-3 py-1.5 text-sm font-medium text-green-800 dark:bg-green-500/20 dark:text-green-400">
                    Checked In
                  </span>
                ) : (
                  <button
                    onClick={() => {
                      onCheckIn(member.id);
                    }}
                    disabled={checkingInUserIds?.has(member.id) === true}
                    // Every row's button reads "Check In"; the name says whose.
                    aria-label={`Check in ${formatMemberName(member)}`}
                    className="btn-primary inline-flex items-center rounded-md px-3 py-1.5 text-sm font-medium"
                  >
                    Check In
                  </button>
                )}
              </div>
            </div>
          );
        })}
        {filteredMembers.length === 0 && (
          <div className="text-theme-text-muted p-4 text-center">
            {memberSearch ? 'No members found matching your search.' : 'No members available for check-in.'}
          </div>
        )}
      </div>
    </Modal>
  );
};

export default EventCheckInModal;
