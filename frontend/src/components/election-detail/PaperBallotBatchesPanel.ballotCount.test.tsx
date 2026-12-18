/**
 * A batch's total_ballots sums every race's tally — votes, not sheets — so a
 * four-sheet batch over three offices read "11 ballots". The card names the
 * attested sheet count as ballots and the tally as votes.
 */

import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

vi.mock('../../hooks/useTimezone', () => ({ useTimezone: () => 'UTC' }));

import PaperBallotBatchesPanel from './PaperBallotBatchesPanel';
import type { ManualBallotBatch } from '../../types/election';

const batch = (extra: Partial<ManualBallotBatch>): ManualBallotBatch => ({
  batch_id: 'b1',
  status: 'confirmed',
  recorded_by: 'u1',
  recorded_by_name: 'Casey Lin',
  recorded_at: '2026-09-30T06:00:00Z',
  notes: null,
  ballots_cast: 4,
  over_count_override: false,
  required_attestations: 0,
  attestations: [],
  totals: [],
  total_ballots: 11,
  ...extra,
});

const renderPanel = (b: ManualBallotBatch) =>
  render(
    <PaperBallotBatchesPanel
      batches={[b]}
      currentUserId="u2"
      electionOpen
      attestingBatchId={null}
      onAttest={() => undefined}
      onVoid={() => undefined}
    />
  );

describe('PaperBallotBatchesPanel ballot count', () => {
  it('shows the attested sheet count as ballots and the tally as votes', () => {
    renderPanel(batch({}));
    expect(screen.getByText('4 ballots · 11 votes')).toBeInTheDocument();
    expect(screen.queryByText('11 ballots')).not.toBeInTheDocument();
  });

  it('shows only the votes when no sheet count was recorded', () => {
    renderPanel(batch({ ballots_cast: null, total_ballots: 1 }));
    expect(screen.getByText('1 vote')).toBeInTheDocument();
  });

  it('uses the singular for one ballot', () => {
    renderPanel(batch({ ballots_cast: 1, total_ballots: 3 }));
    expect(screen.getByText('1 ballot · 3 votes')).toBeInTheDocument();
  });
});
