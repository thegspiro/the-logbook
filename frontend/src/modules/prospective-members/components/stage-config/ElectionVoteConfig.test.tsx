import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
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

  it('does not offer two-thirds as a voting method', () => {
    render(<ElectionVoteConfig config={baseConfig} setConfig={vi.fn()} errors={{}} />);

    const method = screen.getByLabelText('Voting Method');
    expect(within(method).queryByRole('option', { name: /two-thirds/i })).toBeNull();
  });
});
