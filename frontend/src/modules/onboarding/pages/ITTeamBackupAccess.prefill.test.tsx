/**
 * The first IT contact is filled from the System Owner when the step opens
 * with it blank, and left alone once it has been typed in. App review B25
 * pass 9 moved this prefill out from behind an exhaustive-deps suppression;
 * these tests pin the behaviour it had before the move.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render } from '@testing-library/react';
import { MemoryRouter } from 'react-router';

vi.mock('../services/api-client', () => ({ apiClient: { saveITTeam: vi.fn() } }));
vi.mock('../../../hooks/useRanks', () => ({
  useRanks: () => ({
    ranks: [],
    rankOptions: [],
    loading: false,
    failed: false,
    refetch: vi.fn(),
    formatRank: (r: string) => r,
  }),
}));

import ITTeamBackupAccess from './ITTeamBackupAccess';
import { useOnboardingStore } from '../store';
import { ThemeProvider } from '../../../contexts/ThemeContext';

const renderStep = () =>
  render(
    <ThemeProvider>
      <MemoryRouter>
        <ITTeamBackupAccess />
      </MemoryRouter>
    </ThemeProvider>
  );

const blankPrimary = { id: '1', name: '', email: '', phone: '', role: 'Primary IT Contact' };

beforeEach(() => {
  useOnboardingStore.setState({
    departmentName: 'Falls Church VFD',
    systemOwnerFirstName: 'Riley',
    systemOwnerLastName: 'Owner',
    systemOwnerEmail: 'riley.owner@example.org',
    itTeamMembers: [blankPrimary],
  });
});

describe('IT contact prefill', () => {
  it('fills a blank first contact from the System Owner', () => {
    renderStep();

    expect(useOnboardingStore.getState().itTeamMembers[0]).toEqual({
      ...blankPrimary,
      name: 'Riley Owner',
      email: 'riley.owner@example.org',
      role: 'IT Manager',
    });
  });

  it('leaves a first contact that has been typed in, and the rest of the list', () => {
    const typed = { id: '1', name: 'Sam Tech', email: '', phone: '', role: 'IT Support' };
    const second = { id: '2', name: '', email: '', phone: '', role: 'IT Support' };
    useOnboardingStore.setState({ itTeamMembers: [typed, second] });
    renderStep();

    expect(useOnboardingStore.getState().itTeamMembers).toEqual([typed, second]);
  });

  it('fills nothing before the System Owner exists', () => {
    useOnboardingStore.setState({ systemOwnerFirstName: '' });
    renderStep();

    expect(useOnboardingStore.getState().itTeamMembers).toEqual([blankPrimary]);
  });
});
