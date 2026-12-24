/**
 * Where a set of minutes stands once published: the library copy, the public
 * copy beside it, and why there is no public copy when there is not one.
 * What it says comes from the server (`GET /minutes-records/{id}/publishing`),
 * never from a local reading of the department's settings.
 */

import React from 'react';
import { Link } from 'react-router';
import { useTimezone } from '../../../hooks/useTimezone';
import { formatDate } from '../../../utils/dateFormatting';
import type { MinutesPublishingStatus } from '../types/minutes';

interface PublishingStatusNoteProps {
  status: MinutesPublishingStatus | null;
  withdrawing: boolean;
  onWithdraw: () => void;
}

export const PublishingStatusNote: React.FC<PublishingStatusNoteProps> = ({ status, withdrawing, onWithdraw }) => {
  const tz = useTimezone();
  if (!status) return null;

  const versionText = (version: number | null) => (version === null ? '' : ` (version ${version})`);
  const lines: React.ReactNode[] = [];
  const places = status.private_meeting_places ?? null;
  const keptFromLibrary = places !== null && !places.includes('library');
  const keptFromPublic = places !== null && !places.includes('public');

  if (places !== null && places.length === 0) {
    lines.push(
      <p key="private-kept">
        These are a private meeting&apos;s minutes, and the meeting keeps them with its audience. To publish them, an
        event manager chooses where under “When final minutes are approved, publish to” on the meeting.
      </p>
    );
  } else if (!status.library_allowed) {
    lines.push(
      <p key="library-blocked">
        These are executive-session minutes. The department has not allowed publishing them, so there is nothing to
        publish. A settings administrator can change that under Minutes → Publishing.
      </p>
    );
  } else if (status.library_published) {
    lines.push(
      <p key="library">
        Filed in Documents{versionText(status.library_version)}
        {status.library_published_at ? `, ${formatDate(status.library_published_at, tz)}` : ''}.
        {keptFromLibrary && " Only the private meeting's audience can open it there."}
      </p>
    );
  } else if (keptFromLibrary) {
    lines.push(
      <p key="library-private">
        Publishing files a copy in Documents that only the private meeting&apos;s audience can open.
      </p>
    );
  }

  if (status.public_posted) {
    lines.push(
      <p key="public">
        Posted on the{' '}
        <Link to={`/public/minutes/${status.public_copy_id ?? ''}`} className="text-theme-accent-blue underline">
          public minutes page
        </Link>
        {versionText(status.public_version)}
        {status.public_posted_at ? `, ${formatDate(status.public_posted_at, tz)}` : ''}.
        {status.public_replaced_version !== null && ` It replaced version ${status.public_replaced_version}.`}
        {status.public_under_correction && ' It is marked on that page as being corrected.'}
      </p>
    );
  } else if (status.public_withdrawn) {
    lines.push(
      <p key="withdrawn">
        The public copy was taken down. Publishing again
        {status.public_allowed
          ? ' posts a fresh one.'
          : keptFromPublic
            ? ' will not post it, because this private meeting does not publish to the public page.'
            : ' will not post it, because public posting is off.'}
      </p>
    );
  } else if (status.library_allowed) {
    lines.push(
      <p key="not-public">
        {status.public_allowed
          ? 'Publishing will also post a public copy.'
          : keptFromPublic
            ? 'Not posted publicly. This private meeting does not publish its minutes to the public page.'
            : 'Not posted publicly. The department has public posting off for these minutes.'}
      </p>
    );
  }

  if (lines.length === 0) return null;
  return (
    <div className="text-theme-text-secondary mb-3 space-y-1 text-sm" role="status" data-testid="publishing-status">
      {lines}
      {status.public_posted && (
        <button type="button" onClick={onWithdraw} disabled={withdrawing} className="btn-secondary mt-2">
          {withdrawing ? 'Taking down…' : 'Take the public copy down'}
        </button>
      )}
    </div>
  );
};

export default PublishingStatusNote;
