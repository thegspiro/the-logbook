/**
 * Ballots now send in the background, so a large roster keeps the dialog in
 * its sending state for minutes rather than failing at the 30-second request
 * timeout. The dialog says so, and that leaving the page does not stop it.
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { Election } from '../../types/election';

import SendBallotEmailsModal from './SendBallotEmailsModal';

const election: Election = {
  id: 'e-1',
  organization_id: 'org-1',
  title: 'Test Election',
  election_type: 'general',
  start_date: '2099-12-10T19:00:00Z',
  end_date: '2099-12-10T21:00:00Z',
  status: 'open',
  anonymous_voting: true,
  allow_write_ins: false,
  max_votes_per_position: 1,
  results_visible_immediately: false,
  email_sent: false,
  eligible_voters: [],
  voting_method: 'simple_majority',
  victory_condition: 'majority',
  enable_runoffs: false,
  runoff_type: 'top_two',
  max_runoff_rounds: 3,
  is_runoff: false,
  runoff_round: 0,
  created_at: '2099-12-01T00:00:00Z',
  updated_at: '2099-12-01T00:00:00Z',
};

const renderModal = (sending: boolean) =>
  render(
    <SendBallotEmailsModal
      election={election}
      sending={sending}
      error={null}
      onSubmit={vi.fn()}
      onClose={vi.fn()}
      timezone="UTC"
    />
  );

describe('SendBallotEmailsModal', () => {
  it('explains that a send in progress continues if the page is left', () => {
    renderModal(true);

    expect(screen.getByRole('status')).toHaveTextContent(/If you leave this page the send carries on/);
    expect(screen.getByRole('button', { name: 'Sending...' })).toBeDisabled();
  });

  it('says nothing about progress before the send starts', () => {
    renderModal(false);

    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Send Ballots' })).toBeEnabled();
  });

  it('names the subject a blank line actually sends', () => {
    // A blank subject is sent as undefined, and the server then uses the
    // ballot email template's subject, "Ballot Available: <title>" unless the
    // department edited it. The placeholder said "Vote Now", which no email
    // ever carried.
    renderModal(false);

    const subject = screen.getByRole('textbox', { name: 'Custom subject line' });
    expect(subject).toHaveAttribute('placeholder', 'Ballot Available: Test Election');
    expect(subject).toHaveAccessibleDescription(/Leave blank to use the subject from the ballot email template/);
  });
});
