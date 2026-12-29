/**
 * App review B21 pass 7: a failed settings load is not the built-in defaults.
 *
 * The Email, Storage and Sign-in sections start from defaults (no email,
 * local storage, local passwords) and take the department's settings when the
 * load answers. A failed load left the defaults on screen behind a toast, and
 * each section saves its whole object, with an explicit null replacing the
 * stored value: one Save of the Sign-in screen switched a department off its
 * SSO provider.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const mockGetSettings = vi.fn();
const mockGetEnabledModules = vi.fn();
const mockGetProfile = vi.fn();
const mockGetAuthServerStatus = vi.fn();
const mockUpdateAuthSettings = vi.fn();

vi.mock('../services/api', () => ({
  organizationService: {
    getSettings: (...args: unknown[]) => mockGetSettings(...args) as unknown,
    getEnabledModules: (...args: unknown[]) => mockGetEnabledModules(...args) as unknown,
    getProfile: (...args: unknown[]) => mockGetProfile(...args) as unknown,
    getAuthServerStatus: (...args: unknown[]) => mockGetAuthServerStatus(...args) as unknown,
    updateAuthSettings: (...args: unknown[]) => mockUpdateAuthSettings(...args) as unknown,
  },
}));

import SettingsPage from './SettingsPage';
import { renderWithRouter } from '../test/utils';

const openSection = (tab: string) => {
  window.history.pushState({}, '', `/settings?tab=${tab}`);
  return renderWithRouter(<SettingsPage />);
};

const AUTH_SAVE = 'Save Authentication Settings';
const SECTIONS = [
  ['email', 'Save Email Settings'],
  ['storage', 'Save Storage Settings'],
  ['authentication', AUTH_SAVE],
] as const;

describe('SettingsPage when the settings cannot be loaded', () => {
  beforeEach(() => {
    mockGetSettings.mockReset();
    mockGetSettings.mockResolvedValue({ auth: { provider: 'google', google_client_secret: '••••••••' } });
    mockGetEnabledModules.mockReset();
    mockGetEnabledModules.mockResolvedValue({ enabled_modules: [], module_settings: {} });
    mockGetProfile.mockReset();
    mockGetProfile.mockResolvedValue({ name: 'Station 12', timezone: 'America/New_York' });
    mockGetAuthServerStatus.mockReset();
    mockGetAuthServerStatus.mockResolvedValue({ google: true, microsoft: false, authentik: false });
    mockUpdateAuthSettings.mockReset();
    mockUpdateAuthSettings.mockResolvedValue({ provider: 'google' });
  });

  // The page no longer shows the stored credentials, so it does not send them.
  it('saves only the chosen provider on the authentication section', async () => {
    const user = userEvent.setup();
    openSection('authentication');

    await user.click(await screen.findByRole('button', { name: AUTH_SAVE }));

    expect(mockUpdateAuthSettings).toHaveBeenCalledWith({ provider: 'google' });
  });

  it.each(SECTIONS)('offers no Save over the defaults on the %s section', async (tab, saveLabel) => {
    mockGetSettings.mockRejectedValue(new Error('Server error'));
    openSection(tab);

    expect(await screen.findByText(/settings could not be loaded/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: saveLabel })).not.toBeInTheDocument();
  });

  it('shows the settings once Try again loads them', async () => {
    mockGetSettings.mockRejectedValueOnce(new Error('Server error'));
    const user = userEvent.setup();
    openSection('authentication');

    await user.click(await screen.findByRole('button', { name: 'Try again' }));

    expect(await screen.findByRole('button', { name: AUTH_SAVE })).toBeInTheDocument();
  });

  // Try again puts the load back in flight while the page is already shown,
  // and the sections hold the same defaults until it answers, so they are not
  // offered then either.
  it.each(SECTIONS)('offers no Save on the %s section while Try again is loading', async (tab, saveLabel) => {
    mockGetSettings.mockRejectedValueOnce(new Error('Server error')).mockReturnValueOnce(new Promise(() => undefined));
    const user = userEvent.setup();
    openSection(tab);

    await user.click(await screen.findByRole('button', { name: 'Try again' }));

    await waitFor(() => expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument());
    expect(screen.queryByRole('button', { name: saveLabel })).not.toBeInTheDocument();
    expect(screen.getByText(/loading the department's settings/i)).toBeInTheDocument();
  });

  // The three loads were one Promise.all, so a failed profile or module list
  // also left these sections on their defaults.
  it('keeps the sections when only the profile or the modules fail', async () => {
    mockGetProfile.mockRejectedValue(new Error('Server error'));
    mockGetEnabledModules.mockRejectedValue(new Error('Server error'));
    openSection('authentication');

    expect(await screen.findByRole('button', { name: AUTH_SAVE })).toBeInTheDocument();
    expect(screen.queryByText(/settings could not be loaded/i)).not.toBeInTheDocument();
  });

  // The modules read as switched off, "0 / 12 enabled", and the profile as a
  // department with no name whose fields took no typing.
  it.each([
    ['modules', /modules could not be loaded/i, /\d+ \/ \d+ enabled/],
    ['general', /profile could not be loaded/i, 'Department Name'],
  ] as const)('says so on the %s section rather than showing it empty', async (tab, notice, emptyState) => {
    mockGetProfile.mockRejectedValueOnce(new Error('Server error'));
    mockGetEnabledModules.mockRejectedValueOnce(new Error('Server error'));
    const user = userEvent.setup();
    openSection(tab);

    expect(await screen.findByText(notice)).toBeInTheDocument();
    expect(screen.queryByText(emptyState)).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Try again' }));

    expect(await screen.findByText(emptyState)).toBeInTheDocument();
    expect(screen.queryByText(notice)).not.toBeInTheDocument();
  });

  it('shows the timezone the department has, even one the list does not offer', async () => {
    mockGetProfile.mockResolvedValue({ name: 'Station 12', timezone: 'America/Boise' });
    openSection('general');

    expect(await screen.findByLabelText('Timezone')).toHaveValue('America/Boise');
  });
});
