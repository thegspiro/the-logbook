/**
 * "3 past meetings are not confirmed": shown wherever an officer reads or sets
 * up who may vote, since voter rules leave those meetings out (owner decision,
 * 2026-12-28: use confirmed attendance only, and warn rather than block).
 */

import React, { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { pastMeetingService } from '../../../../services/pastMeetingService';
import { useAuthStore } from '../../../../stores/authStore';
import { countOf } from '../../../../utils/countOf';
import { PAST_MEETINGS_PATH } from './paths';

export const PastMeetingsReminder: React.FC = () => {
  const { checkPermission } = useAuthStore();
  const canConfirm = checkPermission('meetings.manage');
  const canSee = canConfirm || checkPermission('elections.manage');
  const [pending, setPending] = useState(0);

  useEffect(() => {
    if (!canSee) return undefined;
    let current = true;
    pastMeetingService
      .pendingCount()
      .then((count) => {
        if (current) setPending(count);
      })
      .catch(() => {
        // A reminder beside the page's own content: failing to load it must
        // not put an error over an election that loaded.
      });
    return () => {
      current = false;
    };
  }, [canSee]);

  if (!canSee || pending < 1) return null;

  const one = pending === 1;
  return (
    <div className="alert-warning mb-6" role="status">
      <p className="text-theme-text-primary text-sm font-semibold">
        {countOf(pending, 'past meeting')} {one ? 'is' : 'are'} not confirmed
      </p>
      <p className="text-theme-text-primary mt-1 text-sm">
        {one ? 'It does' : 'They do'} not count toward voting until someone checks the attendance.{' '}
        {canConfirm
          ? 'Confirm before the next election.'
          : 'Ask your secretary, or anyone who can manage meetings, to confirm before the next election.'}
      </p>
      {canConfirm && (
        <Link
          to={PAST_MEETINGS_PATH}
          className="text-theme-text-primary touch-target-phone mt-1 inline-flex items-center text-sm font-medium underline"
        >
          Confirm past meetings
        </Link>
      )}
    </div>
  );
};

export default PastMeetingsReminder;
