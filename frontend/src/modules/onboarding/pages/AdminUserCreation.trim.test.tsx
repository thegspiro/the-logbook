/**
 * The administrator's details are sent as entered, less the spaces around them
 * (app review B25 pass 8, ONB2-22).
 *
 * The server does not strip them. A membership number of only spaces counted
 * as a number, so the account was stored with "   " and did not get the first
 * number in the department's sequence the field's help text promises for a
 * blank one; " Riley " was stored as the owner's name, spaces and all. A name
 * past the server's 100 characters was refused only after submitting.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';

const navigate = vi.fn();
vi.mock('react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react-router')>()),
  useNavigate: () => navigate,
}));
const { getStatus, createSystemOwner } = vi.hoisted(() => ({ getStatus: vi.fn(), createSystemOwner: vi.fn() }));
vi.mock('../services/api-client', () => ({
  apiClient: {
    getStatus: (...args: unknown[]) => getStatus(...args) as unknown,
    createSystemOwner: (...args: unknown[]) => createSystemOwner(...args) as unknown,
  },
}));
vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }));

import SystemOwnerCreation from './AdminUserCreation';
import { useOnboardingStore } from '../store';
import { ThemeProvider } from '../../../contexts/ThemeContext';

const PASSWORD = 'Hydrant$Blue947';

const fillAndSubmit = async (membershipNumber: string) => {
  const user = userEvent.setup();
  render(
    <ThemeProvider>
      <MemoryRouter>
        <SystemOwnerCreation />
      </MemoryRouter>
    </ThemeProvider>
  );
  const fill = async (label: RegExp, value: string) => {
    await user.click(screen.getByLabelText(label));
    await user.paste(value);
  };
  await fill(/^first name/i, ' Riley ');
  await fill(/^last name/i, ' Owner ');
  await fill(/^membership number/i, membershipNumber);
  await fill(/^username/i, 'riley_owner');
  await fill(/^email address/i, 'riley@example.org');
  await fill(/^password \*/i, PASSWORD);
  await fill(/^confirm password/i, PASSWORD);
  await user.click(screen.getByRole('button', { name: 'Create Account & Continue' }));
  await waitFor(() => expect(createSystemOwner).toHaveBeenCalledTimes(1));
};

describe('the System Owner details sent to the server', { timeout: 20_000 }, () => {
  beforeEach(() => {
    navigate.mockReset();
    getStatus.mockReset();
    getStatus.mockResolvedValue({ data: { steps_completed: {} } });
    createSystemOwner.mockReset();
    // Refused, so the test stops at the request and never reaches sign-in.
    createSystemOwner.mockResolvedValue({ error: 'Refused for the test' });
    useOnboardingStore.setState({ departmentName: 'Falls Church VFD' });
  });

  it('trims the names and treats a membership number of only spaces as blank', async () => {
    await fillAndSubmit('   ');

    expect(createSystemOwner).toHaveBeenCalledWith(
      expect.objectContaining({ first_name: 'Riley', last_name: 'Owner', membership_number: undefined })
    );
  });

  it('trims a membership number that was given', async () => {
    await fillAndSubmit(' FF-1234 ');

    expect(createSystemOwner).toHaveBeenCalledWith(expect.objectContaining({ membership_number: 'FF-1234' }));
  });

  // The server refuses longer values with a 422, and a refused request clears
  // both password fields, so the limit is better met while typing.
  it('stops the names and membership number at the lengths the server accepts', () => {
    render(
      <ThemeProvider>
        <MemoryRouter>
          <SystemOwnerCreation />
        </MemoryRouter>
      </ThemeProvider>
    );

    expect(screen.getByLabelText(/^first name/i)).toHaveAttribute('maxLength', '100');
    expect(screen.getByLabelText(/^last name/i)).toHaveAttribute('maxLength', '100');
    expect(screen.getByLabelText(/^membership number/i)).toHaveAttribute('maxLength', '50');
  });
});
