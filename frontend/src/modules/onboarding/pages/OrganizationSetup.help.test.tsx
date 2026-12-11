/**
 * App review B25 pass 9 (the ONB2-27 class on Organization Setup): a field's
 * help text sat under the input as a bare paragraph. Only a validation error
 * was tied to the field, so a screen reader announced "Year Founded" without
 * the hint, and County without its explanation.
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

const renderPage = async () => {
  render(
    <ThemeProvider>
      <OrganizationSetup />
    </ThemeProvider>
  );
  await userEvent.click(screen.getByRole('button', { name: /additional information/i }));
};

describe('OrganizationSetup — field help', () => {
  it('describes a field by its help text', async () => {
    await renderPage();

    expect(screen.getByLabelText(/^county/i)).toHaveAccessibleDescription(
      'County or jurisdiction your organization serves'
    );
  });

  it('keeps the help and adds the error once the field is invalid', async () => {
    await renderPage();

    await userEvent.type(screen.getByLabelText(/^year founded/i), '12');
    await userEvent.click(screen.getByRole('button', { name: /^continue/i }));

    expect(screen.getByLabelText(/^year founded/i)).toHaveAccessibleDescription(
      'Year your organization was established Year founded must be between 1600 and 2100'
    );
  });
});
