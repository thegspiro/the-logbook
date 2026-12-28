/** A past meeting already confirmed, or set aside as not a meeting: read only. */

import React, { useState } from 'react';
import { Link } from 'react-router';
import { PromptDialog } from '../../../../components/ux/PromptDialog';
import type { PastMeetingDetail, PastMeetingMember } from '../../../../types/pastMeeting';
import { PastMeetingState } from '../../../../types/pastMeeting';
import { formatDate, formatNumber } from '../../../../utils/dateFormatting';

interface SettledAttendanceProps {
  meeting: PastMeetingDetail;
  tz: string;
  busy: boolean;
  onReopen: (reason: string) => void;
  onRestore: () => void;
}

const Names: React.FC<{ title: string; members: PastMeetingMember[]; reasons?: boolean }> = ({
  title,
  members,
  reasons = false,
}) => (
  <section aria-label={title}>
    <h3 className="text-theme-text-primary text-base font-semibold">
      {title} ({formatNumber(members.length)})
    </h3>
    {members.length === 0 ? (
      <p className="text-theme-text-secondary text-sm">Nobody</p>
    ) : (
      <ul className="text-theme-text-primary mt-1 grid grid-cols-1 gap-x-6 gap-y-1 text-sm sm:grid-cols-2 lg:grid-cols-3">
        {members.map((m) => (
          <li key={m.user_id} className="min-w-0 break-words">
            {m.name}
            {reasons && m.excused_reason && (
              <span className="text-theme-text-secondary block text-sm">{m.excused_reason}</span>
            )}
          </li>
        ))}
      </ul>
    )}
  </section>
);

export const SettledAttendance: React.FC<SettledAttendanceProps> = ({ meeting, tz, busy, onReopen, onRestore }) => {
  const [asking, setAsking] = useState(false);

  if (meeting.state === PastMeetingState.DISMISSED) {
    return (
      <div className="card space-y-3 p-4">
        <p className="text-theme-text-primary text-sm">
          This was marked as not a meeting, so it never counts toward voting. Restore it if that was a mistake.
        </p>
        <button type="button" className="btn-primary" disabled={busy} onClick={onRestore}>
          Restore
        </button>
      </div>
    );
  }

  const present = meeting.members.filter((m) => m.present);
  const excused = meeting.members.filter((m) => m.excused);
  const absent = meeting.members.filter((m) => !m.present && !m.excused && !m.joined_after);
  return (
    <div className="card space-y-4 p-4">
      <p className="text-theme-text-primary text-sm">
        Confirmed
        {meeting.confirmed_by_name && ` by ${meeting.confirmed_by_name}`}
        {meeting.confirmed_at && ` on ${formatDate(meeting.confirmed_at, tz)}`}. This meeting counts toward voting.
      </p>
      <Names title="Present" members={present} />
      <Names title="Excused" members={excused} reasons />
      <Names title="Absent" members={absent} />
      {meeting.approved ? (
        <p className="text-theme-text-primary text-sm">
          The meeting itself is approved. To correct the attendance, reopen it on the{' '}
          <Link to="/minutes" className="underline">
            Minutes page
          </Link>
          .
        </p>
      ) : (
        <button type="button" className="btn-secondary" disabled={busy} onClick={() => setAsking(true)}>
          Reopen to correct it
        </button>
      )}
      <PromptDialog
        isOpen={asking}
        onClose={() => setAsking(false)}
        onSubmit={(reason) => {
          setAsking(false);
          onReopen(reason);
        }}
        title="Reopen this meeting?"
        message="It stops counting toward voting until you confirm it again. The reason is kept in the audit log."
        label="Reason"
        required
        minLength={5}
        maxLength={500}
        multiline
        confirmLabel="Reopen"
        cancelLabel="Keep it confirmed"
      />
    </div>
  );
};

export default SettledAttendance;
