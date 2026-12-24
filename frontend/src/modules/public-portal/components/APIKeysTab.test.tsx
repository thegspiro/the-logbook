/**
 * API Keys tab — the rate limit a key is created with, and the one it shows.
 *
 * The create form sent its number as `rate_limit`. The backend's create schema
 * names the field `rate_limit_override` and ignores keys it does not declare,
 * so the request succeeded and every key ran at the organization default no
 * matter what was typed. The list then printed `rate_limit ||
 * effective_rate_limit` — neither of which the endpoint served — as "/hour"
 * with no number, so nothing on the screen could reveal the first bug either.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { PublicPortalAPIKey } from '../types';
import { ConfirmProvider } from '../../../contexts/ConfirmContext';

const mockListAPIKeys = vi.fn();
const mockCreateAPIKey = vi.fn();
const mockRevokeAPIKey = vi.fn();

vi.mock('../services/publicPortalApi', () => ({
  listAPIKeys: (...a: unknown[]) => mockListAPIKeys(...a) as unknown,
  createAPIKey: (...a: unknown[]) => mockCreateAPIKey(...a) as unknown,
  revokeAPIKey: (...a: unknown[]) => mockRevokeAPIKey(...a) as unknown,
}));

vi.mock('react-hot-toast', () => ({
  toast: { error: vi.fn(), success: vi.fn() },
}));

// Import the component AFTER the mocks are in place.
import { APIKeysTab } from './APIKeysTab';

const apiKey = (overrides: Partial<PublicPortalAPIKey> & { id: string; name: string }): PublicPortalAPIKey => ({
  organization_id: 'org-1',
  key_prefix: `logbook_${overrides.id}`,
  rate_limit_override: null,
  effective_rate_limit: 1000,
  expires_at: null,
  last_used_at: null,
  is_active: true,
  created_by: null,
  created_at: '2026-10-01T00:00:00Z',
  is_expired: false,
  ...overrides,
});

const KEYS: PublicPortalAPIKey[] = [
  apiKey({ id: 'default', name: 'Website', rate_limit_override: null, effective_rate_limit: 250 }),
  apiKey({ id: 'custom', name: 'Kiosk', rate_limit_override: 40, effective_rate_limit: 40 }),
];

const renderTab = async () => {
  render(<APIKeysTab />);
  await screen.findByRole('table', { name: 'API keys list' });
};

const tableRowFor = (name: string): HTMLElement =>
  within(screen.getByRole('table', { name: 'API keys list' })).getByRole('row', { name: new RegExp(`^${name} `) });

const openCreateDialog = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.click(screen.getByRole('button', { name: 'Create API Key' }));
  return screen.getByRole('dialog');
};

describe('APIKeysTab', () => {
  // The block states what it depends on rather than inheriting a neighbour's
  // implementation (CLAUDE.md #28).
  beforeEach(() => {
    mockListAPIKeys.mockReset();
    mockCreateAPIKey.mockReset();
    mockRevokeAPIKey.mockReset();
    mockListAPIKeys.mockResolvedValue(KEYS);
    mockCreateAPIKey.mockResolvedValue({ ...apiKey({ id: 'new', name: 'New' }), api_key: 'logbook_secret' });
  });

  describe('the listed rate limit', () => {
    it('shows the organization default for a key that has no override', async () => {
      await renderTab();

      expect(within(tableRowFor('Website')).getByText('250/hour')).toBeInTheDocument();
    });

    it('shows the override for a key that has one', async () => {
      await renderTab();

      expect(within(tableRowFor('Kiosk')).getByText('40/hour')).toBeInTheDocument();
    });

    it('never renders a bare "/hour" on the phone cards either', async () => {
      await renderTab();

      expect(screen.queryByText(/^\/hour$/)).not.toBeInTheDocument();
      expect(screen.getAllByText('250/hour')).toHaveLength(2);
      expect(screen.getAllByText('40/hour')).toHaveLength(2);
    });
  });

  describe('creating a key', () => {
    it('sends the typed limit as rate_limit_override', async () => {
      const user = userEvent.setup();
      await renderTab();

      const dialog = await openCreateDialog(user);
      await user.type(within(dialog).getByLabelText(/Key Name/), 'Station sign');
      await user.type(within(dialog).getByLabelText('Rate Limit (requests/hour)'), '120');
      await user.click(within(dialog).getByRole('button', { name: 'Create API Key' }));

      expect(mockCreateAPIKey).toHaveBeenCalledTimes(1);
      expect(mockCreateAPIKey).toHaveBeenCalledWith({
        name: 'Station sign',
        rate_limit_override: 120,
        expires_at: undefined,
      });
      // The name the backend drops must not be on the wire at all.
      const payload = JSON.parse(JSON.stringify(mockCreateAPIKey.mock.calls[0]?.[0])) as Record<string, unknown>;
      expect(payload).toStrictEqual({ name: 'Station sign', rate_limit_override: 120 });
    });

    it('omits the override when the field is left blank, so the key takes the default', async () => {
      const user = userEvent.setup();
      await renderTab();

      const dialog = await openCreateDialog(user);
      await user.type(within(dialog).getByLabelText(/Key Name/), 'Website two');
      await user.click(within(dialog).getByRole('button', { name: 'Create API Key' }));

      expect(mockCreateAPIKey).toHaveBeenCalledTimes(1);
      const payload = JSON.parse(JSON.stringify(mockCreateAPIKey.mock.calls[0]?.[0])) as Record<string, unknown>;
      expect(payload).toStrictEqual({ name: 'Website two' });
    });

    it('sends no expiry when a picked expiration date is cleared again', async () => {
      const user = userEvent.setup();
      await renderTab();

      const dialog = await openCreateDialog(user);
      await user.type(within(dialog).getByLabelText(/Key Name/), 'Kiosk two');
      const dateInput = within(dialog).getByLabelText('Expiration Date');
      fireEvent.change(dateInput, { target: { value: '2027-01-15' } });
      fireEvent.change(dateInput, { target: { value: '' } });
      await user.click(within(dialog).getByRole('button', { name: 'Create API Key' }));

      expect(mockCreateAPIKey).toHaveBeenCalledTimes(1);
      const payload = JSON.parse(JSON.stringify(mockCreateAPIKey.mock.calls[0]?.[0])) as Record<string, unknown>;
      expect(payload).toStrictEqual({ name: 'Kiosk two' });
    });

    it('refuses an expiry that has already passed', async () => {
      const user = userEvent.setup();
      await renderTab();

      const dialog = await openCreateDialog(user);
      await user.type(within(dialog).getByLabelText(/Key Name/), 'Kiosk three');
      fireEvent.change(within(dialog).getByLabelText('Expiration Date'), { target: { value: '2020-01-15' } });
      await user.click(within(dialog).getByRole('button', { name: 'Create API Key' }));

      expect(within(dialog).getByRole('alert')).toHaveTextContent('Choose a time that is still to come');
      expect(mockCreateAPIKey).not.toHaveBeenCalled();
    });

    it('sends the name trimmed', async () => {
      const user = userEvent.setup();
      await renderTab();

      const dialog = await openCreateDialog(user);
      await user.type(within(dialog).getByLabelText(/Key Name/), '  Station sign  ');
      await user.click(within(dialog).getByRole('button', { name: 'Create API Key' }));

      expect(mockCreateAPIKey).toHaveBeenCalledTimes(1);
      const payload = JSON.parse(JSON.stringify(mockCreateAPIKey.mock.calls[0]?.[0])) as Record<string, unknown>;
      expect(payload).toStrictEqual({ name: 'Station sign' });
    });

    it('refuses a name made only of spaces', async () => {
      const user = userEvent.setup();
      await renderTab();

      const dialog = await openCreateDialog(user);
      await user.type(within(dialog).getByLabelText(/Key Name/), '   ');
      await user.click(within(dialog).getByRole('button', { name: 'Create API Key' }));

      expect(mockCreateAPIKey).not.toHaveBeenCalled();
      expect(within(dialog).getByRole('alert')).toHaveTextContent('Enter a name for the key.');
    });
  });

  // App review B26 pass 6, PP2-3: a refresh that failed after creating a key
  // swapped the tab for its error box, which held none of the dialogs, so the
  // key's secret (shown once) was never seen.
  describe('when the list fails to reload after a create', () => {
    beforeEach(() => {
      mockListAPIKeys.mockReset();
      mockListAPIKeys.mockResolvedValueOnce(KEYS).mockRejectedValue(new Error('502 Bad Gateway'));
    });

    it('still shows the new key', async () => {
      const user = userEvent.setup();
      await renderTab();

      const dialog = await openCreateDialog(user);
      await user.type(within(dialog).getByLabelText(/Key Name/), 'Station sign');
      await user.click(within(dialog).getByRole('button', { name: 'Create API Key' }));

      expect(await screen.findByRole('dialog', { name: 'API Key Created' })).toHaveTextContent('logbook_secret');
      expect(screen.getByRole('alert')).toHaveTextContent("Couldn't load API keys");
    });
  });

  // PP2-6: the revoke button stayed live while the request ran, and a failure
  // was re-thrown into a voided promise.
  describe('revoking a key', () => {
    it('keeps the dialog, disabled, while the request runs, and open after a failure', async () => {
      let fail: (reason: Error) => void = () => undefined;
      mockRevokeAPIKey.mockReset();
      mockRevokeAPIKey.mockReturnValue(
        new Promise((_resolve, reject) => {
          fail = reject;
        })
      );
      const user = userEvent.setup();
      await renderTab();

      await user.click(within(tableRowFor('Website')).getByRole('button', { name: /revoke/i }));
      const dialog = screen.getByRole('dialog', { name: 'Revoke API Key?' });
      await user.click(within(dialog).getByRole('button', { name: 'Revoke Key' }));

      expect(within(dialog).getByRole('button', { name: 'Revoking...' })).toBeDisabled();
      fail(new Error('403 step-up required'));
      expect(await within(dialog).findByRole('button', { name: 'Revoke Key' })).toBeEnabled();
      expect(mockRevokeAPIKey).toHaveBeenCalledTimes(1);
    });
  });
});

/**
 * When a key expires, and whether it was ever used (app review B26, PP7-2).
 *
 * The list showed neither: no column carried `expires_at`, so a key about to
 * stop working looked like any other until it did, and a key never used read
 * "N/A" in Last Used, which says the value is missing rather than that nothing
 * has used the key. The phone cards showed neither field at all.
 */
describe('APIKeysTab expiry and last use', () => {
  const cellOf = (row: HTMLElement, label: string): HTMLElement => {
    const column = screen
      .getAllByRole('columnheader')
      .findIndex((header) => header.textContent?.trim().toLowerCase() === label.toLowerCase());
    const cell = within(row).getAllByRole('cell')[column];
    if (column < 0 || !cell) throw new Error(`no ${label} cell`);
    return cell;
  };

  beforeEach(() => {
    mockListAPIKeys.mockReset();
    mockCreateAPIKey.mockReset();
    mockRevokeAPIKey.mockReset();
    mockListAPIKeys.mockResolvedValue([
      apiKey({ id: 'web', name: 'Website', expires_at: '2027-01-15T17:00:00Z', last_used_at: '2026-11-30T12:00:00Z' }),
      apiKey({ id: 'kiosk', name: 'Kiosk' }),
    ]);
  });

  it('shows when a key expires, and Never for one that does not', async () => {
    await renderTab();

    expect(cellOf(tableRowFor('Website'), 'Expires')).toHaveTextContent(/2027/);
    expect(cellOf(tableRowFor('Kiosk'), 'Expires')).toHaveTextContent(/^Never$/);
  });

  it('says Never for a key nothing has used yet', async () => {
    await renderTab();

    expect(cellOf(tableRowFor('Kiosk'), 'Last Used')).toHaveTextContent(/^Never$/);
    expect(cellOf(tableRowFor('Website'), 'Last Used')).toHaveTextContent(/2026/);
  });

  it('puts both on the phone cards too', async () => {
    await renderTab();

    expect(screen.getByText(/^Expires: .*2027/)).toBeInTheDocument();
    expect(screen.getByText('Expires: Never')).toBeInTheDocument();
    expect(screen.getByText('Last used: Never')).toBeInTheDocument();
  });
});

/**
 * The one showing of a new key's secret (app review B26 pass 8, PP8-F1/F2).
 *
 * The Copy button said "Copied!" before the clipboard write had finished, and
 * whether or not it worked: a refused write (no permission, a page served over
 * plain HTTP where the Clipboard API is missing) still read "Copied!", and the
 * administrator closed the only showing of a key they had not saved. A stray
 * Escape or the header X closed that showing too, without a word.
 */
describe('APIKeysTab new key reveal', () => {
  beforeEach(() => {
    mockListAPIKeys.mockReset();
    mockCreateAPIKey.mockReset();
    mockRevokeAPIKey.mockReset();
    mockListAPIKeys.mockResolvedValue(KEYS);
    mockCreateAPIKey.mockResolvedValue({ ...apiKey({ id: 'new', name: 'New' }), api_key: 'logbook_secret' });
  });

  const revealNewKey = async (user: ReturnType<typeof userEvent.setup>) => {
    render(
      <ConfirmProvider>
        <APIKeysTab />
      </ConfirmProvider>
    );
    await screen.findByRole('table', { name: 'API keys list' });
    const dialog = await openCreateDialog(user);
    await user.type(within(dialog).getByLabelText(/Key Name/), 'Station sign');
    await user.click(within(dialog).getByRole('button', { name: 'Create API Key' }));
    return screen.findByRole('dialog', { name: 'API Key Created' });
  };

  it('does not say Copied when the clipboard refuses the key', async () => {
    const user = userEvent.setup();
    const reveal = await revealNewKey(user);
    vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new DOMException('Denied', 'NotAllowedError'));

    await user.click(within(reveal).getByRole('button', { name: 'Copy API key to clipboard' }));

    expect(await within(reveal).findByRole('alert')).toHaveTextContent(/couldn't copy the key/i);
    expect(within(reveal).queryByText('Copied!')).not.toBeInTheDocument();
  });

  it('says Copied once the clipboard has taken the key', async () => {
    const user = userEvent.setup();
    const reveal = await revealNewKey(user);
    const write = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue(undefined);

    await user.click(within(reveal).getByRole('button', { name: 'Copy API key to clipboard' }));

    expect(await within(reveal).findByText('Copied!')).toBeInTheDocument();
    expect(write).toHaveBeenCalledWith('logbook_secret');
  });

  it('asks before Escape closes the only showing of the key', async () => {
    const user = userEvent.setup();
    await revealNewKey(user);

    await user.keyboard('{Escape}');
    const question = await screen.findByRole('dialog', { name: 'Close without saving the key?' });
    await user.click(within(question).getByRole('button', { name: 'Keep it open' }));

    expect(screen.getByRole('dialog', { name: 'API Key Created' })).toHaveTextContent('logbook_secret');
  });

  it("closes without asking from I've Saved the Key", async () => {
    const user = userEvent.setup();
    const reveal = await revealNewKey(user);

    await user.click(within(reveal).getByRole('button', { name: "I've Saved the Key" }));

    expect(screen.queryByRole('dialog', { name: 'API Key Created' })).not.toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: 'Close without saving the key?' })).not.toBeInTheDocument();
  });
});
