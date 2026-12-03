/**
 * My IP Exceptions — a refused request keeps what the member typed.
 *
 * The page caught the store's rethrow and returned normally, so the form could
 * not tell a refusal from a success and cleared every field either way: the
 * member read the error toast and found nothing left to correct.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { IPException } from '../types';

const mockGetMyExceptions = vi.fn();
const mockRequestException = vi.fn();

vi.mock('../services/api', () => ({
  ipSecurityService: {
    getMyExceptions: (...a: unknown[]) => mockGetMyExceptions(...a) as unknown,
    requestException: (...a: unknown[]) => mockRequestException(...a) as unknown,
  },
}));

const mockToastError = vi.fn();
const mockToastSuccess = vi.fn();
vi.mock('react-hot-toast', () => ({
  default: {
    error: (...a: unknown[]) => mockToastError(...a) as unknown,
    success: (...a: unknown[]) => mockToastSuccess(...a) as unknown,
  },
}));

// Import AFTER the mocks are in place.
import MyIPExceptionsPage from './MyIPExceptionsPage';
import { useIPSecurityStore } from '../store/ipSecurityStore';

const created: IPException = {
  id: 'ex-1',
  ipAddress: '203.0.113.50',
  exceptionType: 'country_block',
  reason: 'Deployed overseas',
  userId: 'u-1',
  organizationId: 'org-1',
  requestedDurationDays: 7,
  validUntil: '2026-10-24T00:00:00Z',
  approvalStatus: 'pending',
  requestedBy: 'u-1',
};

const fillAndSubmit = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.click(await screen.findByRole('button', { name: 'New Request' }));
  await user.type(screen.getByLabelText(/^IP Address/), '203.0.113.50');
  await user.selectOptions(screen.getByLabelText(/^Use Case/), 'travel');
  await user.type(screen.getByLabelText(/^Justification/), 'Deployed overseas');
  await user.click(screen.getByRole('button', { name: 'Submit Request' }));
};

describe('MyIPExceptionsPage request form', () => {
  beforeEach(() => {
    mockGetMyExceptions.mockReset();
    mockRequestException.mockReset();
    mockToastError.mockReset();
    mockToastSuccess.mockReset();
    mockGetMyExceptions.mockResolvedValue([]);
    useIPSecurityStore.setState({
      myExceptions: [],
      isLoading: false,
      isSaving: false,
      error: null,
      myExceptionsError: null,
    });
  });

  it('keeps the typed request after the server refuses it, and says why', async () => {
    mockRequestException.mockRejectedValue(new Error('That address is already covered'));
    const user = userEvent.setup();
    render(<MyIPExceptionsPage />);

    await fillAndSubmit(user);

    await waitFor(() => expect(mockToastError).toHaveBeenCalledTimes(1));
    expect(mockRequestException).toHaveBeenCalledTimes(1);
    expect(mockToastSuccess).not.toHaveBeenCalled();
    expect(screen.getByLabelText(/^IP Address/)).toHaveValue('203.0.113.50');
    expect(screen.getByLabelText(/^Use Case/)).toHaveValue('travel');
    expect(screen.getByLabelText(/^Justification/)).toHaveValue('Deployed overseas');
  });

  it('closes the form after an accepted request', async () => {
    mockRequestException.mockResolvedValue(created);
    const user = userEvent.setup();
    render(<MyIPExceptionsPage />);

    await fillAndSubmit(user);

    await waitFor(() => expect(mockToastSuccess).toHaveBeenCalledWith('IP exception request submitted'));
    expect(screen.queryByLabelText(/^IP Address/)).not.toBeInTheDocument();
  });

  it('puts a server refusal on the field it names, without a toast naming the API field', async () => {
    mockRequestException.mockRejectedValue({
      response: {
        status: 422,
        data: { detail: [{ field: 'ip_address', message: 'String should have at most 45 characters' }] },
      },
    });
    const user = userEvent.setup();
    render(<MyIPExceptionsPage />);

    await fillAndSubmit(user);

    const ip = screen.getByLabelText(/^IP Address/);
    await waitFor(() => expect(ip).toHaveAccessibleDescription('IP address is too long — keep it to 45 characters.'));
    expect(ip).toHaveAttribute('aria-invalid', 'true');
    expect(ip).toHaveValue('203.0.113.50');
    expect(mockToastError).not.toHaveBeenCalled();
  });

  it('says on the field what a request is missing, and files nothing', async () => {
    const user = userEvent.setup();
    render(<MyIPExceptionsPage />);

    await user.click(await screen.findByRole('button', { name: 'New Request' }));
    await user.click(screen.getByRole('button', { name: 'Submit Request' }));

    expect(screen.getByLabelText(/^IP Address/)).toHaveAccessibleDescription('Enter the IP address to allow.');
    expect(screen.getByLabelText(/^Justification/)).toHaveAttribute('aria-required', 'true');
    expect(mockRequestException).not.toHaveBeenCalled();
  });
});

describe('MyIPExceptionsPage list load', () => {
  beforeEach(() => {
    mockGetMyExceptions.mockReset();
    mockRequestException.mockReset();
    mockToastError.mockReset();
    mockToastSuccess.mockReset();
    mockGetMyExceptions.mockResolvedValue([]);
    useIPSecurityStore.setState({
      myExceptions: [],
      isLoading: false,
      isSaving: false,
      error: null,
      myExceptionsError: null,
    });
  });

  it('keeps a failed load in place of the table, with a retry, instead of saying there is nothing', async () => {
    mockGetMyExceptions.mockRejectedValueOnce(new Error('Gateway timeout'));
    const user = userEvent.setup();
    render(<MyIPExceptionsPage />);

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Gateway timeout');
    expect(screen.queryByText(/You have no pending or approved IP exceptions/)).not.toBeInTheDocument();
    expect(mockToastError).not.toHaveBeenCalled();

    mockGetMyExceptions.mockResolvedValueOnce([created]);
    await user.click(screen.getByRole('button', { name: 'Try again' }));

    expect(await screen.findByText('203.0.113.50')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(mockGetMyExceptions).toHaveBeenLastCalledWith(false);
  });

  // From review on #4854: a request shares the store's error field with the
  // list, and clearing it for the request took the list's failure with it,
  // which put "You have no pending or approved IP exceptions" back.
  it.each([
    ['refused', () => mockRequestException.mockRejectedValueOnce(new Error('Server error'))],
    ['accepted', () => mockRequestException.mockResolvedValueOnce(created)],
  ])('keeps the failed list load on screen after a request is %s', async (_outcome, arrange) => {
    mockGetMyExceptions.mockRejectedValueOnce(new Error('Gateway timeout'));
    arrange();
    const user = userEvent.setup();
    render(<MyIPExceptionsPage />);
    expect(await screen.findByText('Your IP exceptions could not be loaded.')).toBeInTheDocument();

    await fillAndSubmit(user);

    await waitFor(() => expect(mockRequestException).toHaveBeenCalledTimes(1));
    expect(screen.getByText('Your IP exceptions could not be loaded.')).toBeInTheDocument();
    expect(screen.queryByText(/You have no pending or approved IP exceptions/)).not.toBeInTheDocument();
  });

  it('keeps the newer list when the earlier load answers last', async () => {
    let releaseFirst: (rows: IPException[]) => void = () => undefined;
    mockGetMyExceptions
      .mockReturnValueOnce(
        new Promise<IPException[]>((resolve) => {
          releaseFirst = resolve;
        })
      )
      .mockResolvedValueOnce([{ ...created, id: 'ex-2', ipAddress: '198.51.100.2', approvalStatus: 'expired' }]);
    const user = userEvent.setup();
    render(<MyIPExceptionsPage />);

    await user.click(screen.getByLabelText(/Show expired/));
    expect(await screen.findByText('198.51.100.2')).toBeInTheDocument();

    releaseFirst([created]);
    await waitFor(() => expect(useIPSecurityStore.getState().isLoading).toBe(false));
    expect(screen.getByText('198.51.100.2')).toBeInTheDocument();
    expect(screen.queryByText('203.0.113.50')).not.toBeInTheDocument();
  });
});
