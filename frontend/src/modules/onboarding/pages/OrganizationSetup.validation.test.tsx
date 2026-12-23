/**
 * A field that fails validation says so next to itself.
 *
 * The validator stored the ZIP error under `mailingZip` while the address
 * form looked it up as `mailingZipCode`, so ZIP Code was the one required
 * field with no message beside it — the summary named it, the field did not.
 * Messages were also not tied to their fields, so a screen reader reported an
 * invalid input without saying why (workflow review W01-1).
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react-router')>()),
  useNavigate: () => vi.fn(),
}));
vi.mock('../services/api-client', () => ({ apiClient: { getStatus: vi.fn() } }));
vi.mock('../hooks/useOnboardingSession', () => ({
  useOnboardingSession: () => ({
    hasSession: true,
    isLoading: false,
    initializeSession: () => Promise.resolve(true),
    saveOrganization: vi.fn(),
  }),
}));
vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }));

import OrganizationSetup from './OrganizationSetup';
import { ThemeProvider } from '../../../contexts/ThemeContext';

describe('OrganizationSetup — field errors', () => {
  it('shows the ZIP code error beside the ZIP code field', async () => {
    render(
      <ThemeProvider>
        <OrganizationSetup />
      </ThemeProvider>
    );

    await userEvent.click(screen.getByRole('button', { name: /^continue/i }));

    const zip = screen.getByLabelText(/^zip code/i);
    expect(zip).toHaveAttribute('aria-invalid', 'true');
    expect(zip).toHaveAccessibleDescription('ZIP code is required');
  });

  it('describes every invalid field by its own message', async () => {
    render(
      <ThemeProvider>
        <OrganizationSetup />
      </ThemeProvider>
    );

    await userEvent.click(screen.getByRole('button', { name: /^continue/i }));

    expect(screen.getByLabelText(/^organization name/i)).toHaveAccessibleDescription('Organization name is required');
    expect(screen.getByLabelText(/^city/i)).toHaveAccessibleDescription('City is required');
    expect(screen.getByLabelText(/^state/i)).toHaveAccessibleDescription('State is required');
  });

  // W01-15: the errors were listed in a toast and a summary while focus stayed
  // on Continue, so a keyboard or screen-reader user had to hunt for the field.
  it('moves focus to the first invalid field when Continue fails', async () => {
    render(
      <ThemeProvider>
        <OrganizationSetup />
      </ThemeProvider>
    );

    await userEvent.click(screen.getByRole('button', { name: /^continue/i }));

    expect(screen.getByLabelText(/^organization name/i)).toHaveFocus();
  });

  it('moves focus past the fields that are already valid', async () => {
    render(
      <ThemeProvider>
        <OrganizationSetup />
      </ThemeProvider>
    );

    await userEvent.type(screen.getByLabelText(/^organization name/i), 'Valley Fire');
    await userEvent.click(screen.getByRole('button', { name: /^continue/i }));

    expect(screen.getByLabelText(/^street address/i)).toHaveFocus();
  });
});

describe('OrganizationSetup — logo', () => {
  it('offers only the PNG and JPEG files the server accepts', () => {
    render(
      <ThemeProvider>
        <OrganizationSetup />
      </ThemeProvider>
    );

    expect(screen.getByText('PNG or JPG (max 5MB)')).toBeInTheDocument();
    expect(screen.queryByText(/WebP/)).not.toBeInTheDocument();
    expect(screen.getByLabelText('Logo file')).toHaveAttribute('accept', 'image/png,image/jpeg,image/jpg');
  });
});

describe('OrganizationSetup — errors in the other sections', () => {
  it('clears the message beside an address field once that field is changed', async () => {
    render(
      <ThemeProvider>
        <OrganizationSetup />
      </ThemeProvider>
    );

    await userEvent.click(screen.getByRole('button', { name: /^continue/i }));
    await userEvent.type(screen.getByLabelText(/^zip code/i), '22046');

    expect(screen.getByLabelText(/^zip code/i)).not.toHaveAccessibleDescription('ZIP code is required');
    expect(screen.getByLabelText(/^city/i)).toHaveAccessibleDescription('City is required');
  });

  it('opens the Contact section when the website is what is wrong', async () => {
    render(
      <ThemeProvider>
        <OrganizationSetup />
      </ThemeProvider>
    );

    await userEvent.type(screen.getByLabelText(/^website/i), 'not a website');
    await userEvent.click(screen.getByRole('button', { name: /^contact/i }));
    expect(screen.queryByLabelText(/^website/i)).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /^continue/i }));

    expect(await screen.findByLabelText(/^website/i)).toHaveAccessibleDescription(/Enter a valid website address/);
  });

  it.each(['www.Station5.community', 'https://town.gov/fire?dept=5#news', 'HTTP://department.org'])(
    'accepts %s as a website',
    async (address) => {
      render(
        <ThemeProvider>
          <OrganizationSetup />
        </ThemeProvider>
      );

      await userEvent.type(screen.getByLabelText(/^website/i), address);
      await userEvent.click(screen.getByRole('button', { name: /^continue/i }));

      expect(screen.getByLabelText(/^website/i)).not.toHaveAccessibleDescription(/Enter a valid website address/);
      expect(screen.queryByText(/Enter a valid website address/)).not.toBeInTheDocument();
      expect(screen.getByLabelText<HTMLInputElement>(/^website/i).value).toMatch(/^https?:\/\/[a-z]/i);
    }
  );
});
