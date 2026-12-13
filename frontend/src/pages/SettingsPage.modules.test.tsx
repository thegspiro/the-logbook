/**
 * Three of the opt-in module switches (Communications, Incidents & Reports,
 * HR & Payroll) are stored and read by nothing: no route is gated on them
 * and no screen hides behind them. Listed beside modules that do work, with
 * descriptions promising features that do not exist, they read as working
 * switches (CLAUDE.md Pitfall #19), so each says it is not in effect yet.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen } from '@testing-library/react';

const mockGetSettings = vi.fn();
const mockGetEnabledModules = vi.fn();
const mockGetProfile = vi.fn();

vi.mock('../services/api', () => ({
  organizationService: {
    getSettings: (...args: unknown[]) => mockGetSettings(...args) as unknown,
    getEnabledModules: (...args: unknown[]) => mockGetEnabledModules(...args) as unknown,
    getProfile: (...args: unknown[]) => mockGetProfile(...args) as unknown,
  },
}));

import SettingsPage from './SettingsPage';
import { renderWithRouter } from '../test/utils';

describe('SettingsPage additional modules', () => {
  beforeEach(() => {
    mockGetSettings.mockReset();
    mockGetSettings.mockResolvedValue({});
    mockGetEnabledModules.mockReset();
    mockGetEnabledModules.mockResolvedValue({ enabled_modules: [], module_settings: {} });
    mockGetProfile.mockReset();
    mockGetProfile.mockResolvedValue({ name: 'Station 12', timezone: 'America/New_York' });
    window.history.pushState({}, '', '/settings?tab=modules&page=additional');
  });

  it.each(['Communications', 'Incidents & Reports', 'HR & Payroll'])(
    'says the %s switch is not in effect yet',
    async (name) => {
      renderWithRouter(<SettingsPage />);
      expect(await screen.findByText(name)).toBeInTheDocument();
      expect(screen.getByTestId(`module-not-in-effect-${name}`)).toHaveTextContent('Not in effect yet');
    }
  );

  it('says it of those three and no other module', async () => {
    renderWithRouter(<SettingsPage />);
    expect(await screen.findByText('Elections & Voting')).toBeInTheDocument();
    expect(screen.getAllByText('Not in effect yet')).toHaveLength(3);
  });
});
