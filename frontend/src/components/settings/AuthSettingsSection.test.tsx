/**
 * App review B21 pass 8 (ORU2-50): the sign-in settings' fields had visible
 * labels that named nothing, so a screen reader announced the client secret as
 * an unnamed password field and its show/hide button as an unnamed button.
 */

import { describe, it, expect, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';

import AuthSettingsSection from './AuthSettingsSection';
import type { AuthSettings } from '../../types/user';

const renderSection = (authSettings: AuthSettings, authSecretVisible = false) =>
  render(
    <AuthSettingsSection
      authSettings={authSettings}
      onAuthSettingsChange={vi.fn()}
      savingAuth={false}
      authSecretVisible={authSecretVisible}
      onToggleSecretVisible={vi.fn()}
      onSave={vi.fn()}
    />
  );

describe('AuthSettingsSection — every field has a name', () => {
  it('names the provider choice and marks the chosen one', () => {
    renderSection({ provider: 'microsoft' });
    const group = screen.getByRole('group', { name: 'Authentication Provider' });
    expect(within(group).getByRole('button', { name: /Microsoft AD/, pressed: true })).toBeInTheDocument();
    expect(within(group).getByRole('button', { name: /Local Passwords/, pressed: false })).toBeInTheDocument();
  });

  it('says what choosing a provider changes', () => {
    // It adds a sign-in button; passwords keep working. The screen said it
    // changed "how every member signs in", and its own note said otherwise.
    renderSection({ provider: 'local' });

    expect(screen.queryByText(/changes how every member signs in/i)).not.toBeInTheDocument();
    expect(screen.getByText(/adds its button to the sign-in page/i)).toBeInTheDocument();
  });

  it('names the Google fields and the secret toggle', () => {
    renderSection({ provider: 'google' });
    expect(screen.getByLabelText('Client ID')).toBeInTheDocument();
    expect(screen.getByLabelText('Client Secret')).toHaveAttribute('type', 'password');
    expect(screen.getByRole('button', { name: 'Show client secret' })).toBeInTheDocument();
  });

  it('names the Microsoft fields', () => {
    renderSection({ provider: 'microsoft' });
    expect(screen.getByLabelText('Tenant ID')).toBeInTheDocument();
    expect(screen.getByLabelText('Client ID (Application ID)')).toBeInTheDocument();
    expect(screen.getByLabelText('Client Secret')).toHaveAttribute('type', 'password');
  });

  it('names the Authentik fields, and the toggle once the secret is shown', () => {
    renderSection({ provider: 'authentik' }, true);
    expect(screen.getByLabelText('Authentik Server URL')).toBeInTheDocument();
    expect(screen.getByLabelText('Client ID')).toBeInTheDocument();
    expect(screen.getByLabelText('Client Secret')).toHaveAttribute('type', 'text');
    expect(screen.getByRole('button', { name: 'Hide client secret' })).toBeInTheDocument();
  });
});

// A ~16px eye icon was the only way to check a pasted secret on a phone.
describe('AuthSettingsSection — app review B21 pass 9: the secret toggle meets the touch minimum', () => {
  it.each(['google', 'microsoft', 'authentik'] as const)('on %s', (provider) => {
    renderSection({ provider });
    expect(screen.getByRole('button', { name: 'Show client secret' })).toHaveClass('touch-target-phone');
    expect(screen.getByLabelText('Client Secret')).toHaveClass('pr-12');
  });
});
