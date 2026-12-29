/**
 * The sign-in settings choose a provider and report whether the server is set
 * up for it. The credential boxes the page used to have were read by nothing
 * (owner request, 2026-12-24): the server's environment holds the real ones.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const mockGetAuthServerStatus = vi.fn();
vi.mock('../../services/api', () => ({
  organizationService: {
    getAuthServerStatus: (...args: unknown[]) => mockGetAuthServerStatus(...args) as unknown,
  },
}));

import AuthSettingsSection from './AuthSettingsSection';

const renderSection = (provider: string) =>
  render(
    <AuthSettingsSection
      authSettings={{ provider }}
      onAuthSettingsChange={vi.fn()}
      savingAuth={false}
      onSave={vi.fn()}
    />
  );

const SSO = [
  ['google', 'Google', 'GOOGLE_REDIRECT_URI'],
  ['microsoft', 'Microsoft', 'AZURE_AD_REDIRECT_URI'],
  ['authentik', 'Authentik', 'AUTHENTIK_REDIRECT_URI'],
] as const;

describe('AuthSettingsSection', () => {
  beforeEach(() => {
    mockGetAuthServerStatus.mockReset();
    mockGetAuthServerStatus.mockResolvedValue({ google: false, microsoft: false, authentik: false });
  });

  it('names the provider choice and marks the chosen one', async () => {
    renderSection('microsoft');
    const group = screen.getByRole('group', { name: 'Authentication Provider' });
    expect(within(group).getByRole('button', { name: /Microsoft AD/, pressed: true })).toBeInTheDocument();
    expect(within(group).getByRole('button', { name: /Local Passwords/, pressed: false })).toBeInTheDocument();
    expect(await screen.findByText(/not set up for Microsoft/)).toBeInTheDocument();
  });

  it('says what choosing a provider changes', () => {
    // It adds a sign-in button; passwords keep working. The screen said it
    // changed "how every member signs in", and its own note said otherwise.
    renderSection('local');

    expect(screen.queryByText(/changes how every member signs in/i)).not.toBeInTheDocument();
    expect(screen.getByText(/adds its button to the sign-in page/i)).toBeInTheDocument();
  });

  it.each(SSO)('on %s, names the missing server settings and asks for no credentials', async (provider, name, env) => {
    const others = { google: true, microsoft: true, authentik: true, [provider]: false };
    mockGetAuthServerStatus.mockResolvedValue(others);
    renderSection(provider);

    expect(await screen.findByText(`The server is not set up for ${name} yet`)).toBeInTheDocument();
    expect(screen.getByText(env)).toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/secret/i)).not.toBeInTheDocument();
  });

  it.each(SSO)('on %s, says so when the server is set up', async (provider, name, env) => {
    const only = { google: false, microsoft: false, authentik: false, [provider]: true };
    mockGetAuthServerStatus.mockResolvedValue(only);
    renderSection(provider);

    expect(await screen.findByText(`The server is set up for ${name}`)).toBeInTheDocument();
    expect(screen.queryByText(env)).not.toBeInTheDocument();
  });

  it('does not report "not set up" when the check fails, and offers another try', async () => {
    mockGetAuthServerStatus.mockRejectedValueOnce(new Error('Server error'));
    const user = userEvent.setup();
    renderSection('google');

    expect(await screen.findByText(/Could not check whether the server is set up for Google/)).toBeInTheDocument();
    expect(screen.queryByText(/not set up for Google yet/)).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Try again' }));

    expect(await screen.findByText('The server is not set up for Google yet')).toBeInTheDocument();
  });

  it('checks nothing for local passwords', () => {
    renderSection('local');
    expect(mockGetAuthServerStatus).not.toHaveBeenCalled();
  });
});
