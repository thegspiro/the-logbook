import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import ElectionVoteConfig from './ElectionVoteConfig';
import type { ElectionStageConfig } from '../../types';

const baseConfig: ElectionStageConfig = {
  voting_method: 'simple_majority',
  victory_condition: 'majority',
  eligible_voter_roles: [],
  anonymous_voting: true,
};

describe('ElectionVoteConfig two-thirds', () => {
  // two_thirds is a victory condition; the backend rejects it as a voting
  // method, and only reads the exact fraction from victory_condition.
  it('offers two-thirds as a victory condition and writes it there', () => {
    const setConfig = vi.fn();
    render(<ElectionVoteConfig config={baseConfig} setConfig={setConfig} errors={{}} />);

    fireEvent.change(screen.getByLabelText('Victory Condition'), { target: { value: 'two_thirds' } });

    expect(setConfig).toHaveBeenCalledWith({ ...baseConfig, victory_condition: 'two_thirds' });
  });

  // The vote runs on the ballot the applicant is added to, under that
  // election's own voting method and secrecy, so neither is chosen here.
  it('offers no setting the vote does not read', () => {
    render(<ElectionVoteConfig config={baseConfig} setConfig={vi.fn()} errors={{}} />);

    expect(screen.queryByLabelText('Voting Method')).not.toBeInTheDocument();
    expect(screen.queryByText(/Anonymous voting/i)).not.toBeInTheDocument();
  });
});
