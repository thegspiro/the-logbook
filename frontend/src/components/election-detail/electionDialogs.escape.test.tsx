/**
 * ELEC2-45: Escape and the election dialogs.
 *
 * Each dialog disables Cancel while its request is in flight, but also kept its
 * own Escape handler beside `useDialog`'s. Escape therefore closed the dialog
 * mid-request: a failure then landed in a closed dialog, and the officer could
 * reopen it and send the ballots, the reminder or the package a second time.
 * The extra handler also meant one Escape called `onClose` twice.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderWithRouter as render } from '../../test/utils';
import userEvent from '@testing-library/user-event';
import type { Election } from '../../types/election';

const mockGetPackageRecipients = vi.fn();
vi.mock('../../services/api', () => ({
  electionService: {
    getPackageRecipients: (...args: unknown[]) => mockGetPackageRecipients(...args) as unknown,
    downloadPackagePdf: vi.fn(),
  },
}));

import SendBallotEmailsModal from './SendBallotEmailsModal';
import RemindNonVotersModal from './RemindNonVotersModal';
import DeleteElectionModal from './DeleteElectionModal';
import CloneElectionModal from './CloneElectionModal';
import RollbackElectionModal from './RollbackElectionModal';
import MergeWriteInsModal from './MergeWriteInsModal';
import PreMeetingPackageModal from './PreMeetingPackageModal';
import EditDatesModal from './EditDatesModal';
import ExtendElectionModal from './ExtendElectionModal';

const election = {
  id: 'e-1',
  title: 'Officer Election',
  status: 'open',
  email_sent: false,
  eligible_voters: [],
  total_votes: 0,
} as unknown as Election;

type BusyDialog = (busy: boolean, onClose: () => void) => React.ReactElement;

const busyDialogs: Array<[string, BusyDialog]> = [
  [
    'SendBallotEmailsModal',
    (busy, onClose) => (
      <SendBallotEmailsModal
        election={election}
        sending={busy}
        error={null}
        onSubmit={vi.fn()}
        onClose={onClose}
        timezone="UTC"
      />
    ),
  ],
  [
    'RemindNonVotersModal',
    (busy, onClose) => (
      <RemindNonVotersModal
        nonVoterCount={3}
        reminderSentAt={null}
        sending={busy}
        error={null}
        onSubmit={vi.fn()}
        onClose={onClose}
      />
    ),
  ],
  [
    'DeleteElectionModal',
    (busy, onClose) => (
      <DeleteElectionModal
        election={election}
        isDraft={false}
        deleting={busy}
        error={null}
        onSubmit={vi.fn()}
        onClose={onClose}
      />
    ),
  ],
  [
    'CloneElectionModal',
    (busy, onClose) => (
      <CloneElectionModal
        sourceTitle="Officer Election"
        cloning={busy}
        error={null}
        onSubmit={vi.fn()}
        onClose={onClose}
      />
    ),
  ],
  [
    'RollbackElectionModal',
    (busy, onClose) => (
      <RollbackElectionModal
        currentStatus="closed"
        targetStatus="open"
        rolling={busy}
        error={null}
        endDate="2099-01-01T00:00:00Z"
        linksRetired={false}
        timezone="UTC"
        onSubmit={vi.fn()}
        onClose={onClose}
      />
    ),
  ],
  [
    'MergeWriteInsModal',
    (busy, onClose) => (
      <MergeWriteInsModal candidates={[]} merging={busy} error={null} onSubmit={vi.fn()} onClose={onClose} />
    ),
  ],
  [
    'PreMeetingPackageModal',
    (busy, onClose) => (
      <PreMeetingPackageModal
        electionId="e-1"
        electionTitle="Officer Election"
        sending={busy}
        error={null}
        onSubmit={vi.fn()}
        onClose={onClose}
      />
    ),
  ],
];

describe('election dialogs and Escape (ELEC2-45)', () => {
  beforeEach(() => {
    mockGetPackageRecipients.mockReset();
    mockGetPackageRecipients.mockResolvedValue([]);
  });

  it.each(busyDialogs)('%s stays open on Escape while its request is in flight', async (_name, dialog) => {
    const onClose = vi.fn();
    render(dialog(true, onClose));

    await userEvent.keyboard('{Escape}');

    expect(onClose).not.toHaveBeenCalled();
  });

  it.each(busyDialogs)('%s closes once on Escape when idle', async (_name, dialog) => {
    const onClose = vi.fn();
    render(dialog(false, onClose));

    await userEvent.keyboard('{Escape}');

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('EditDatesModal closes once on Escape', async () => {
    const onClose = vi.fn();
    render(
      <EditDatesModal
        currentStartDate="2026-12-01T10:00:00Z"
        currentEndDate="2026-12-02T10:00:00Z"
        error={null}
        onSubmit={vi.fn()}
        onClose={onClose}
        timezone="UTC"
      />
    );

    await userEvent.keyboard('{Escape}');

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('ExtendElectionModal closes once on Escape', async () => {
    const onClose = vi.fn();
    render(
      <ExtendElectionModal
        currentEndDate="2026-12-02T10:00:00Z"
        error={null}
        onSubmit={vi.fn()}
        onClose={onClose}
        timezone="UTC"
      />
    );

    await userEvent.keyboard('{Escape}');

    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
