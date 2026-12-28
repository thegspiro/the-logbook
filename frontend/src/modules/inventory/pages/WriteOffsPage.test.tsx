import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../../../test/utils';

const mockGetWriteOffRequests = vi.fn();
const mockReviewWriteOff = vi.fn();
const mockToastSuccess = vi.fn();
const mockToastError = vi.fn();

vi.mock('../../../services/api', () => ({
  inventoryService: {
    getWriteOffRequests: (...args: unknown[]) => mockGetWriteOffRequests(...args) as unknown,
    reviewWriteOff: (...args: unknown[]) => mockReviewWriteOff(...args) as unknown,
  },
}));

vi.mock('react-hot-toast', () => ({
  default: {
    success: (...args: unknown[]) => mockToastSuccess(...args) as unknown,
    error: (...args: unknown[]) => mockToastError(...args) as unknown,
  },
}));

import WriteOffsPage from './WriteOffsPage';
import { InsideQuartermaster } from '../test/InsideQuartermaster';
import { useAuthStore } from '../../../stores/authStore';
import type { CurrentUser } from '../../../types/auth';

const makeWriteOff = (overrides: Record<string, unknown> = {}) => ({
  id: 'wo-1',
  item_name: 'Damaged Helmet',
  status: 'pending',
  reason: 'damaged_beyond_repair',
  requester_name: 'Jane Smith',
  description: 'Cracked shell from incident',
  item_serial_number: 'SN-12345',
  item_asset_tag: 'AT-001',
  item_value: 450.0,
  current_status: 'available',
  current_holder: undefined,
  replacement_value: 625,
  active_assignment_count: 0,
  active_checkout_count: 0,
  active_issuance_count: 0,
  acknowledgement_required: false,
  acknowledgement_threshold: 1000,
  holder_signature: 'none',
  review_notes: '',
  created_at: '2026-02-10T10:00:00Z',
  ...overrides,
});

describe('WriteOffsPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetWriteOffRequests.mockResolvedValue([makeWriteOff()]);
  });

  it('renders its title, with the way back left to the admin header', async () => {
    renderWithRouter(<WriteOffsPage />);
    expect(screen.getByRole('heading', { level: 2, name: 'Write-Off Requests' })).toBeInTheDocument();
    expect(screen.getByText('Process loss and damage write-off requests')).toBeInTheDocument();
    // InventoryAdminLayout draws the trail and area tabs around this page.
    expect(screen.queryByRole('link', { name: /Back to Admin/ })).not.toBeInTheDocument();
    await waitFor(() => {
      expect(mockGetWriteOffRequests).toHaveBeenCalledWith({ status: 'pending' });
    });
  });

  it('loads and displays write-off requests', async () => {
    renderWithRouter(<WriteOffsPage />);
    await waitFor(() => {
      expect(screen.getByText('Damaged Helmet')).toBeInTheDocument();
    });
    expect(screen.getByText('Pending', { selector: 'span' })).toBeInTheDocument();
    expect(screen.getByText(/Jane Smith/)).toBeInTheDocument();
    expect(screen.getByText('Cracked shell from incident')).toBeInTheDocument();
    expect(screen.getByText(/SN-12345/)).toBeInTheDocument();
    expect(screen.getByText(/AT-001/)).toBeInTheDocument();
    expect(screen.getByText(/\$450\.00/)).toBeInTheDocument();
  });

  it('names the refresh button', async () => {
    renderWithRouter(<WriteOffsPage />);

    expect(await screen.findByRole('button', { name: 'Refresh' })).toBeInTheDocument();
  });

  it('shows empty state when no write-offs', async () => {
    const user = userEvent.setup();
    mockGetWriteOffRequests.mockResolvedValue([]);
    renderWithRouter(<WriteOffsPage />);
    await screen.findByRole('heading', { name: 'No matching write-offs' });
    await user.selectOptions(screen.getByLabelText('Filter by status'), '');
    await waitFor(() => {
      expect(screen.getByText('No Write-Offs')).toBeInTheDocument();
    });
  });

  it('says there are no matches when only another status has write-offs', async () => {
    const user = userEvent.setup();
    mockGetWriteOffRequests.mockResolvedValueOnce([]).mockResolvedValueOnce([makeWriteOff({ status: 'approved' })]);
    renderWithRouter(<WriteOffsPage />);

    expect(await screen.findByRole('heading', { name: 'No matching write-offs' })).toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText('Filter by status'), '');
    expect(await screen.findByText('Approved', { selector: 'span' })).toBeInTheDocument();
  });

  it('filters by status', async () => {
    const user = userEvent.setup();
    renderWithRouter(<WriteOffsPage />);
    await waitFor(() => {
      expect(mockGetWriteOffRequests).toHaveBeenCalledWith({ status: 'pending' });
    });
    const select = screen.getByLabelText('Filter by status');
    await user.selectOptions(select, 'approved');
    await waitFor(() => {
      expect(mockGetWriteOffRequests).toHaveBeenCalledWith({ status: 'approved' });
    });
  });

  it('opens review modal on Review button click', async () => {
    const user = userEvent.setup();
    renderWithRouter(<WriteOffsPage />);
    await waitFor(() => {
      expect(screen.getByText('Damaged Helmet')).toBeInTheDocument();
    });
    await user.click(screen.getByText('Review'));
    await waitFor(() => {
      expect(screen.getByText(/Review note/)).toBeInTheDocument();
    });
    // The reason appears in both the list card and the modal.
    expect(screen.getAllByText(/Reason: Damaged beyond repair/)).toHaveLength(2);
  });

  // INV2-31: approval needs a second person.
  it('leaves approving your own request to another officer, and lets you withdraw it', async () => {
    const before = useAuthStore.getState();
    useAuthStore.setState({ user: { id: 'me' } as CurrentUser });
    try {
      const user = userEvent.setup();
      mockGetWriteOffRequests.mockResolvedValue([makeWriteOff({ requested_by: 'me' })]);
      renderWithRouter(<WriteOffsPage />);

      await user.click(await screen.findByRole('button', { name: 'Review' }));

      expect(screen.getByText(/another officer has to approve it/)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Approve and retire item' })).toBeDisabled();
      expect(screen.getByRole('button', { name: 'Deny' })).toBeEnabled();
    } finally {
      useAuthStore.setState(before, true);
    }
  });

  it('approves an ordinary retirement with a required note', async () => {
    const user = userEvent.setup();
    mockReviewWriteOff.mockResolvedValue({});
    const reload = vi.fn().mockResolvedValue(undefined);
    renderWithRouter(
      <InsideQuartermaster reload={reload}>
        <WriteOffsPage />
      </InsideQuartermaster>
    );
    await waitFor(() => {
      expect(screen.getByText('Damaged Helmet')).toBeInTheDocument();
    });
    await user.click(screen.getByText('Review'));
    await user.type(await screen.findByPlaceholderText('Document the reason for this decision...'), 'Reviewed damage');
    await user.click(await screen.findByText('Approve and retire item'));
    await waitFor(() => {
      expect(mockReviewWriteOff).toHaveBeenCalledWith('wo-1', {
        status: 'approved',
        review_notes: 'Reviewed damage',
        acknowledgement: false,
        expected_item_status: 'available',
        expected_holder_signature: 'none',
      });
    });
    expect(mockToastSuccess).toHaveBeenCalledWith('Write-off approved');
    // The header's figures count what this page just settled.
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
  });

  it('denies a write-off with notes', async () => {
    const user = userEvent.setup();
    mockReviewWriteOff.mockResolvedValue({});
    renderWithRouter(<WriteOffsPage />);
    await waitFor(() => {
      expect(screen.getByText('Damaged Helmet')).toBeInTheDocument();
    });
    await user.click(screen.getByText('Review'));
    const notesField = await screen.findByPlaceholderText('Document the reason for this decision...');
    await user.type(notesField, 'Needs more documentation');
    await user.click(screen.getByText('Deny'));
    await waitFor(() => {
      expect(mockReviewWriteOff).toHaveBeenCalledWith('wo-1', {
        status: 'denied',
        review_notes: 'Needs more documentation',
        acknowledgement: false,
        expected_item_status: 'available',
        expected_holder_signature: 'none',
      });
    });
    expect(mockToastSuccess).toHaveBeenCalledWith('Write-off denied');
  });

  it('requires acknowledgement for a held item and describes records that close', async () => {
    const user = userEvent.setup();
    mockGetWriteOffRequests.mockResolvedValue([
      makeWriteOff({
        reason: 'lost',
        current_holder: 'Alex Member',
        current_status: 'assigned',
        active_assignment_count: 1,
        acknowledgement_required: true,
        holder_signature: 'member-1:a1',
      }),
    ]);
    renderWithRouter(<WriteOffsPage />);
    await user.click(await screen.findByText('Review'));
    expect(screen.getByText('Alex Member')).toBeInTheDocument();
    expect(screen.getByText(/close 1 active assignment/)).toBeInTheDocument();
    const approve = screen.getByRole('button', { name: 'Approve and mark lost' });
    await user.type(screen.getByPlaceholderText('Document the reason for this decision...'), 'Confirmed loss');
    // Pressing it names what is missing rather than the button sitting greyed out (forms review F-3).
    await user.click(approve);
    expect(screen.getByRole('checkbox')).toHaveAccessibleDescription(
      'Tick the acknowledgement before approving this write-off.'
    );
    expect(mockReviewWriteOff).not.toHaveBeenCalled();
    await user.click(screen.getByRole('checkbox'));
    mockReviewWriteOff.mockResolvedValue({});
    await user.click(approve);
    await waitFor(() => expect(mockReviewWriteOff).toHaveBeenCalled());
  });

  it('names a missing review note on its field and decides nothing', async () => {
    const user = userEvent.setup();
    renderWithRouter(<WriteOffsPage />);
    await user.click(await screen.findByText('Review'));
    await user.click(screen.getByRole('button', { name: 'Deny' }));

    expect(screen.getByRole('textbox', { name: 'Review note' })).toHaveAccessibleDescription(
      'Write a review note saying why you decided this.'
    );
    expect(mockReviewWriteOff).not.toHaveBeenCalled();
  });

  it('puts a refused review note on its field, announced', async () => {
    const user = userEvent.setup();
    mockReviewWriteOff.mockRejectedValueOnce({
      response: { status: 422, data: { detail: [{ field: 'review_notes', message: 'Value is too long.' }] } },
    });
    renderWithRouter(<WriteOffsPage />);
    await user.click(await screen.findByText('Review'));
    await user.type(screen.getByRole('textbox', { name: 'Review note' }), 'Noted');
    await user.click(screen.getByRole('button', { name: 'Deny' }));

    await waitFor(() =>
      expect(screen.getByRole('textbox', { name: 'Review note' })).toHaveAccessibleDescription(
        'Review note is too long — keep it to 2000 characters.'
      )
    );
    expect(mockToastError).not.toHaveBeenCalled();
  });

  it('asks before closing over a typed note', async () => {
    const user = userEvent.setup();
    renderWithRouter(<WriteOffsPage />);
    await user.click(await screen.findByText('Review'));
    await user.type(screen.getByRole('textbox', { name: 'Review note' }), 'Half a thought');
    await user.click(screen.getByRole('button', { name: 'Close modal' }));
    await user.click(await screen.findByRole('button', { name: 'Keep editing' }));
    expect(screen.getByRole('textbox', { name: 'Review note' })).toHaveValue('Half a thought');
  });

  it.each([
    ['lost', 'Lost'],
    ['damaged_beyond_repair', 'Damaged beyond repair'],
    ['obsolete', 'Obsolete'],
    ['stolen', 'Stolen'],
    ['other', 'Other'],
  ])('names the reason %s in words on the card and in the review', async (reason, label) => {
    const user = userEvent.setup();
    mockGetWriteOffRequests.mockResolvedValue([makeWriteOff({ reason })]);
    renderWithRouter(<WriteOffsPage />);
    await user.click(await screen.findByText('Review'));
    expect(screen.getByText(new RegExp(`^Reason: ${label} · Requested by`))).toBeInTheDocument();
    expect(screen.getByText(`Reason: ${label}`)).toBeInTheDocument();
  });

  it('shows both the charge and the clearance a request belongs to', async () => {
    const user = userEvent.setup();
    mockGetWriteOffRequests.mockResolvedValue([
      makeWriteOff({ linked_charge_record: 'Charged $45.00', clearance_record: 'Part of a departure clearance' }),
    ]);
    renderWithRouter(<WriteOffsPage />);
    await user.click(await screen.findByRole('button', { name: /Review/ }));

    expect(await screen.findByText('Charged $45.00. Part of a departure clearance')).toBeInTheDocument();
  });

  it('names the current item status in words in the review', async () => {
    const user = userEvent.setup();
    mockGetWriteOffRequests.mockResolvedValue([makeWriteOff({ current_status: 'in_maintenance' })]);
    renderWithRouter(<WriteOffsPage />);
    await user.click(await screen.findByText('Review'));
    expect(screen.getByText('In Maintenance')).toBeInTheDocument();
    expect(screen.queryByText('in_maintenance')).not.toBeInTheDocument();
  });

  it('labels stolen approval according to the resulting status', async () => {
    const user = userEvent.setup();
    mockGetWriteOffRequests.mockResolvedValue([makeWriteOff({ reason: 'stolen' })]);
    renderWithRouter(<WriteOffsPage />);
    await user.click(await screen.findByText('Review'));
    expect(screen.getByRole('button', { name: 'Approve and mark stolen' })).toBeInTheDocument();
  });

  it('does not show Review for non-pending write-offs', async () => {
    mockGetWriteOffRequests.mockResolvedValue([makeWriteOff({ status: 'approved' })]);
    renderWithRouter(<WriteOffsPage />);
    await waitFor(() => {
      expect(screen.getByText('Damaged Helmet')).toBeInTheDocument();
    });
    expect(screen.queryByText('Review')).not.toBeInTheDocument();
  });

  // Was a toast behind "No Write-Offs"; the failure is now said in the list.
  it('handles API error on load', async () => {
    mockGetWriteOffRequests.mockRejectedValue(new Error('Failed'));
    renderWithRouter(<WriteOffsPage />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Failed');
  });
});

/**
 * Arriving from the inventory hub's "Needs attention" queue.
 *
 * Its own block with its own resets: `vi.clearAllMocks()` clears calls but not
 * implementations, so a block that configures nothing inherits its neighbour's
 * (CLAUDE.md #28).
 */
describe('WriteOffsPage — opened from the attention queue', () => {
  beforeEach(() => {
    mockGetWriteOffRequests.mockReset();
    mockGetWriteOffRequests.mockResolvedValue([makeWriteOff()]);
    mockReviewWriteOff.mockReset();
    mockReviewWriteOff.mockResolvedValue({});
  });

  afterEach(() => {
    window.history.pushState({}, '', '/');
  });

  it('opens the review dialog for the write-off the link names', async () => {
    window.history.pushState({}, '', '/inventory/admin/write-offs?request=wo-1');
    renderWithRouter(<WriteOffsPage />);

    expect(await screen.findByText('Review Write-Off: Damaged Helmet')).toBeInTheDocument();
  });

  it('leaves the list alone when the write-off has already been resolved', async () => {
    // Somebody else may have decided it between the queue rendering and the
    // click; a working page beats an error about work nobody still owes.
    window.history.pushState({}, '', '/inventory/admin/write-offs?request=gone');
    renderWithRouter(<WriteOffsPage />);
    await screen.findByText('Damaged Helmet');

    expect(screen.queryByText(/Review Write-Off:/)).not.toBeInTheDocument();
  });
});

describe('WriteOffsPage — failed and overtaken loads', () => {
  beforeEach(() => {
    mockGetWriteOffRequests.mockReset();
    mockGetWriteOffRequests.mockResolvedValue([makeWriteOff()]);
  });

  it('says the list failed rather than "No Write-Offs", and retries', async () => {
    mockGetWriteOffRequests.mockRejectedValueOnce(new Error('boom'));
    const user = userEvent.setup();
    renderWithRouter(<WriteOffsPage />);

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('boom');
    expect(screen.queryByText('No Write-Offs')).not.toBeInTheDocument();
    expect(screen.queryByText('No matching write-offs')).not.toBeInTheDocument();
    await user.click(within(alert).getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Damaged Helmet')).toBeInTheDocument();
  });

  it("clears the previous filter's rows when the next filter fails", async () => {
    const user = userEvent.setup();
    renderWithRouter(<WriteOffsPage />);
    await screen.findByText('Damaged Helmet');

    mockGetWriteOffRequests.mockRejectedValueOnce(new Error('boom'));
    await user.selectOptions(screen.getByLabelText('Filter by status'), 'approved');
    await screen.findByRole('alert');
    expect(screen.queryByText('Damaged Helmet')).not.toBeInTheDocument();
  });

  it('drops a slower response for an earlier filter', async () => {
    let releasePending: (v: unknown) => void = () => {};
    mockGetWriteOffRequests.mockImplementation((params: { status?: string }) =>
      params.status === 'pending'
        ? new Promise((resolve) => {
            releasePending = resolve;
          })
        : Promise.resolve([makeWriteOff({ id: 'wo-2', item_name: 'Approved Radio', status: 'approved' })])
    );
    const user = userEvent.setup();
    renderWithRouter(<WriteOffsPage />);
    await user.selectOptions(screen.getByLabelText('Filter by status'), 'approved');
    expect(await screen.findByText('Approved Radio')).toBeInTheDocument();

    releasePending([makeWriteOff()]);
    await new Promise((r) => setTimeout(r, 0));
    expect(screen.queryByText('Damaged Helmet')).not.toBeInTheDocument();
    expect(screen.getByText('Approved Radio')).toBeInTheDocument();
  });
});
