import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../../../test/utils';
import type { InventoryItem, MaintenanceRecord } from '../types';

const mockGetMaintenanceDueItems = vi.fn();
const mockGetItems = vi.fn();
const mockGetItemMaintenanceHistory = vi.fn();
const mockCreateMaintenanceRecord = vi.fn();
const mockUpdateItem = vi.fn();
const mockGetItem = vi.fn();
const mockGetOpenMaintenanceRecords = vi.fn();
const mockUpdateMaintenanceRecord = vi.fn();
const mockGetNeverInspectedItems = vi.fn();
const mockGetCategories = vi.fn();

vi.mock('../../../services/api', () => ({
  inventoryService: {
    getMaintenanceDueItems: (...a: unknown[]) => mockGetMaintenanceDueItems(...a) as unknown,
    getItems: (...a: unknown[]) => mockGetItems(...a) as unknown,
    getItemMaintenanceHistory: (...a: unknown[]) => mockGetItemMaintenanceHistory(...a) as unknown,
    createMaintenanceRecord: (...a: unknown[]) => mockCreateMaintenanceRecord(...a) as unknown,
    updateItem: (...a: unknown[]) => mockUpdateItem(...a) as unknown,
    getItem: (...a: unknown[]) => mockGetItem(...a) as unknown,
    getOpenMaintenanceRecords: (...a: unknown[]) => mockGetOpenMaintenanceRecords(...a) as unknown,
    updateMaintenanceRecord: (...a: unknown[]) => mockUpdateMaintenanceRecord(...a) as unknown,
    getNeverInspectedItems: (...a: unknown[]) => mockGetNeverInspectedItems(...a) as unknown,
    getCategories: (...a: unknown[]) => mockGetCategories(...a) as unknown,
  },
}));

vi.mock('../../../stores/authStore', () => ({
  // checkPermission is here because the page's breadcrumb trail reads it to
  // decide which ancestors this viewer may follow. The component tolerates its
  // absence rather than taking the page down, so a stub without it would still
  // pass — silently exercising the fallback instead of the real path.
  useAuthStore: (
    selector?: (s: {
      user: { full_name: string; email: string };
      checkPermission: (permission: string) => boolean;
    }) => unknown
  ) => {
    const state = {
      user: { full_name: 'Quartermaster', email: 'qm@x.c' },
      checkPermission: (permission: string) => permission === 'inventory.manage',
    };
    return selector ? selector(state) : state;
  },
}));

const mockTimezone = vi.fn(() => 'UTC');
vi.mock('../../../hooks/useTimezone', () => ({ useTimezone: () => mockTimezone() }));

const mockToastSuccess = vi.fn();
const mockToastError = vi.fn();
vi.mock('react-hot-toast', () => ({
  default: {
    success: (...a: unknown[]): void => {
      mockToastSuccess(...a);
    },
    error: (...a: unknown[]): void => {
      mockToastError(...a);
    },
  },
}));

import InventoryMaintenancePage from './InventoryMaintenancePage';

const makeItem = (overrides: Partial<InventoryItem> = {}): InventoryItem => ({
  id: 'it-1',
  organization_id: 'org-1',
  name: 'Helmet',
  condition: 'good',
  status: 'available',
  tracking_type: 'individual',
  quantity: 1,
  quantity_issued: 0,
  active: true,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
  next_inspection_due: '2026-07-01T00:00:00Z',
  ...overrides,
});

const makeRecord = (overrides: Partial<MaintenanceRecord> = {}): MaintenanceRecord => ({
  id: 'm-1',
  organization_id: 'org-1',
  item_id: 'it-1',
  maintenance_type: 'inspection',
  passed: true,
  is_completed: true,
  description: 'Annual inspection',
  completed_date: '2026-02-01T00:00:00Z',
  created_at: '2026-02-01T00:00:00Z',
  updated_at: '2026-02-01T00:00:00Z',
  ...overrides,
});

// The never-inspected list and the categories load beside every block's own
// data; each block starts from none of either (CLAUDE.md pitfall #28).
beforeEach(() => {
  mockGetNeverInspectedItems.mockReset();
  mockGetNeverInspectedItems.mockResolvedValue([]);
  mockGetCategories.mockReset();
  mockGetCategories.mockResolvedValue([]);
});

// Due items render in both a desktop table and mobile cards.
const firstButton = (name: string | RegExp): HTMLElement => {
  const [btn] = screen.getAllByRole('button', { name });
  if (!btn) throw new Error(`button not found: ${String(name)}`);
  return btn;
};

describe('InventoryMaintenancePage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetMaintenanceDueItems.mockResolvedValue([]);
    mockGetItem.mockResolvedValue(makeItem());
    mockGetItems.mockResolvedValue({ items: [], total: 0 });
    mockGetItemMaintenanceHistory.mockResolvedValue([]);
    mockCreateMaintenanceRecord.mockResolvedValue({});
    mockUpdateItem.mockResolvedValue({});
    mockGetOpenMaintenanceRecords.mockReset();
    mockGetOpenMaintenanceRecords.mockResolvedValue([]);
    mockUpdateMaintenanceRecord.mockReset();
    mockUpdateMaintenanceRecord.mockResolvedValue({});
  });

  it('shows the empty state when nothing is due', async () => {
    renderWithRouter(<InventoryMaintenancePage />);
    expect(await screen.findByText('No items due for maintenance.')).toBeInTheDocument();
  });

  it('reports a failed load in place of the list', async () => {
    mockGetMaintenanceDueItems.mockRejectedValue(new Error('boom'));
    renderWithRouter(<InventoryMaintenancePage />);
    expect(await screen.findByText('boom')).toBeInTheDocument();
  });

  it('lists items due for maintenance', async () => {
    mockGetMaintenanceDueItems.mockResolvedValue([makeItem()]);
    renderWithRouter(<InventoryMaintenancePage />);
    expect((await screen.findAllByText('Helmet')).length).toBeGreaterThan(0);
  });

  it('schedules work with only a due date and task description', async () => {
    mockGetMaintenanceDueItems.mockResolvedValue([makeItem()]);
    const user = userEvent.setup();
    renderWithRouter(<InventoryMaintenancePage />);
    await screen.findAllByText('Helmet');

    await user.click(firstButton('Log Maintenance'));
    await user.type(await screen.findByPlaceholderText('Describe the maintenance task...'), 'Inspect shell');
    await user.type(screen.getByLabelText('Due Date *'), '2026-09-01');
    await user.click(screen.getByRole('button', { name: 'Save Record' }));

    await waitFor(() => expect(mockCreateMaintenanceRecord).toHaveBeenCalledTimes(1));
    expect(mockCreateMaintenanceRecord.mock.calls[0]?.[0]).toMatchObject({
      item_id: 'it-1',
      description: 'Inspect shell',
      scheduled_date: '2026-09-01',
      is_completed: false,
    });
    expect(mockToastSuccess).toHaveBeenCalledWith('Maintenance record saved');
  });

  it('opens an incomplete repair and confirms the out-of-service transition', async () => {
    mockGetMaintenanceDueItems.mockResolvedValue([makeItem()]);
    const user = userEvent.setup();
    renderWithRouter(<InventoryMaintenancePage />);
    await screen.findAllByText('Helmet');
    await user.click(firstButton('Log Maintenance'));
    await user.click(screen.getByRole('button', { name: 'Open repair' }));
    expect(screen.getByText('This will mark the item out of service.')).toBeInTheDocument();
    await user.type(screen.getByPlaceholderText('Describe the maintenance task...'), 'Broken strap');
    await user.click(screen.getByRole('button', { name: 'Save Record' }));
    await waitFor(() =>
      expect(mockCreateMaintenanceRecord).toHaveBeenCalledWith(
        expect.objectContaining({ maintenance_type: 'repair', is_completed: false })
      )
    );
  });

  it('requires and records inspection results without showing completion-only fields', async () => {
    mockGetMaintenanceDueItems.mockResolvedValue([makeItem()]);
    const user = userEvent.setup();
    renderWithRouter(<InventoryMaintenancePage />);
    await screen.findAllByText('Helmet');
    await user.click(firstButton('Log Maintenance'));
    await user.click(screen.getByRole('button', { name: 'Record inspection' }));
    expect(screen.queryByLabelText('Cost ($)')).not.toBeInTheDocument();
    await user.type(screen.getByPlaceholderText('Describe the maintenance task...'), 'Safety inspection');
    await user.click(screen.getByRole('button', { name: 'Save Record' }));
    expect(mockToastError).toHaveBeenCalledWith('Select a pass/fail result');
    await user.click(screen.getByLabelText(/fail/i));
    expect(screen.getByText('This will mark the item out of service.')).toBeInTheDocument();
  });

  // A pass said the item "will remain out of service", which was untrue for an
  // assigned coat that stayed assigned; the choice buttons showed no state.
  it('says a passed inspection leaves the status alone, and shows which action is chosen', async () => {
    mockGetMaintenanceDueItems.mockResolvedValue([makeItem()]);
    const user = userEvent.setup();
    renderWithRouter(<InventoryMaintenancePage />);
    await screen.findAllByText('Helmet');
    await user.click(firstButton('Log Maintenance'));
    const inspection = screen.getByRole('button', { name: 'Record inspection' });
    await user.click(inspection);

    expect(inspection).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Schedule maintenance' })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByText(/Choose pass or fail/)).toBeInTheDocument();
    await user.click(screen.getByLabelText(/pass/i));
    expect(screen.getByText("This records the inspection without changing the item's status.")).toBeInTheDocument();
    expect(screen.queryByText(/will remain out of service/)).not.toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Task Description *' })).toBeInTheDocument();
  });

  // The date was the UTC one, which from 7 PM Central is already tomorrow.
  describe('at 9 PM Central, when UTC is already the next day', () => {
    beforeEach(() => {
      mockTimezone.mockReturnValue('America/Chicago');
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date('2026-09-30T02:00:00Z'));
    });
    afterEach(() => {
      vi.useRealTimers();
      mockTimezone.mockReturnValue('UTC');
    });

    it("dates an inspection today in the department's zone", async () => {
      mockGetMaintenanceDueItems.mockResolvedValue([makeItem()]);
      const user = userEvent.setup();
      renderWithRouter(<InventoryMaintenancePage />);
      await screen.findAllByText('Helmet');
      await user.click(firstButton('Log Maintenance'));
      await user.click(screen.getByRole('button', { name: 'Record inspection' }));

      expect(screen.getByLabelText('Completion Date *')).toHaveValue('2026-09-29');
    });
  });

  it('loads maintenance history for a selected item', async () => {
    mockGetMaintenanceDueItems.mockResolvedValue([makeItem()]);
    mockGetItemMaintenanceHistory.mockResolvedValue([makeRecord()]);
    const user = userEvent.setup();
    renderWithRouter(<InventoryMaintenancePage />);
    await screen.findAllByText('Helmet');

    await user.click(firstButton('Helmet'));
    await waitFor(() => expect(mockGetItemMaintenanceHistory).toHaveBeenCalledWith('it-1'));
    expect(await screen.findByText('Annual inspection')).toBeInTheDocument();
  });

  // App review B3 pass 7, INV2-17: a slower response for the item picked
  // first listed its records under the item picked second.
  it("never lists an earlier item's history under the item picked after it", async () => {
    mockGetMaintenanceDueItems.mockResolvedValue([makeItem(), makeItem({ id: 'it-2', name: 'Radio' })]);
    let releaseHelmet: (records: MaintenanceRecord[]) => void = () => undefined;
    mockGetItemMaintenanceHistory.mockImplementation((id: string) =>
      id === 'it-1'
        ? new Promise<MaintenanceRecord[]>((resolve) => {
            releaseHelmet = resolve;
          })
        : Promise.resolve([makeRecord({ id: 'm-2', item_id: 'it-2', description: 'Battery swap' })])
    );
    const user = userEvent.setup();
    renderWithRouter(<InventoryMaintenancePage />);
    await screen.findAllByText('Helmet');

    await user.click(firstButton('Helmet'));
    await user.click(screen.getByRole('button', { name: /Due Items/ }));
    await user.click(firstButton('Radio'));
    expect(await screen.findByText('Battery swap')).toBeInTheDocument();

    await act(async () => {
      releaseHelmet([makeRecord({ description: 'Shell cracked' })]);
      await Promise.resolve();
    });

    expect(screen.queryByText('Shell cracked')).not.toBeInTheDocument();
    expect(screen.getByText('Battery swap')).toBeInTheDocument();
  });

  it('prompts to pick an item when opening history with no selection', async () => {
    const user = userEvent.setup();
    renderWithRouter(<InventoryMaintenancePage />);
    await screen.findByText('No items due for maintenance.');

    await user.click(screen.getByRole('button', { name: /Maintenance History/ }));
    expect(await screen.findByText(/Select an item from the Due Items tab/)).toBeInTheDocument();
  });
});

/**
 * Arriving from an item's inspections tab via "+ Add Record".
 *
 * Own block with its own resets: `vi.clearAllMocks()` clears calls but not
 * implementations, so a block that configures nothing inherits its
 * neighbour's (CLAUDE.md #28). renderWithRouter mounts a BrowserRouter that
 * reads window.location, so the URL is the fixture and has to be put back.
 */
describe('InventoryMaintenancePage — opened for one named item', () => {
  beforeEach(() => {
    mockGetMaintenanceDueItems.mockReset();
    mockGetMaintenanceDueItems.mockResolvedValue([]);
    mockGetItems.mockReset();
    mockGetItems.mockResolvedValue({ items: [], total: 0 });
    mockGetItemMaintenanceHistory.mockReset();
    mockGetItemMaintenanceHistory.mockResolvedValue([]);
    mockGetItem.mockReset();
    mockGetItem.mockResolvedValue(makeItem({ id: 'far-off', name: 'Spare Nozzle' }));
    mockGetOpenMaintenanceRecords.mockReset();
    mockGetOpenMaintenanceRecords.mockResolvedValue([]);
  });

  afterEach(() => {
    window.history.pushState({}, '', '/');
  });

  it('opens the maintenance form for an item the lists do not carry', async () => {
    // This page loads what is due within 90 days plus what is in maintenance.
    // An item whose next inspection is further out is in neither, so it has to
    // be fetched by id or the link lands on a page with nothing selected.
    window.history.pushState({}, '', '/inventory/admin/maintenance?item=far-off');
    renderWithRouter(<InventoryMaintenancePage />);

    await waitFor(() => expect(mockGetItem).toHaveBeenCalledWith('far-off'));
    expect(await screen.findByText(/Spare Nozzle/)).toBeInTheDocument();
  });

  it('consumes the parameter so Back does not reopen the form', async () => {
    window.history.pushState({}, '', '/inventory/admin/maintenance?item=far-off');
    renderWithRouter(<InventoryMaintenancePage />);

    await waitFor(() => expect(window.location.search).toBe(''));
  });

  it('stays quiet when the item no longer exists', async () => {
    // A 404 is the expected case: it may have been retired between the link
    // rendering and being followed, and a working page beats an error about a
    // record nobody holds.
    mockGetItem.mockRejectedValue({ response: { status: 404, data: { detail: 'Not found' } } });
    window.history.pushState({}, '', '/inventory/admin/maintenance?item=gone');
    renderWithRouter(<InventoryMaintenancePage />);

    await waitFor(() => expect(mockGetItem).toHaveBeenCalledWith('gone'));
    expect(mockToastError).not.toHaveBeenCalled();
  });

  it('reports an operational failure rather than pretending the item is gone', async () => {
    // Offline, a 403, a 500 — the officer is left on a generic page with no
    // form and, the parameter being unchanged, no retry this visit. Silence
    // there is indistinguishable from a record that was simply retired.
    mockGetItem.mockRejectedValue({ response: { status: 500, data: { detail: 'boom' } } });
    window.history.pushState({}, '', '/inventory/admin/maintenance?item=far-off');
    renderWithRouter(<InventoryMaintenancePage />);

    await waitFor(() => expect(mockToastError).toHaveBeenCalled());
  });

  it.each([
    { status: 'available', warningCount: 0 },
    { status: 'in_maintenance', warningCount: 1 },
  ] as const)(
    'shows the Complete work out-of-service warning $warningCount times for $status',
    async ({ status, warningCount }) => {
      mockGetItem.mockResolvedValue(makeItem({ id: 'far-off', status }));
      const cleaning = makeRecord({
        item_id: 'far-off',
        maintenance_type: 'cleaning',
        description: 'Clean the nozzle',
        is_completed: false,
      });
      delete cleaning.passed;
      delete cleaning.completed_date;
      mockGetOpenMaintenanceRecords.mockResolvedValue([cleaning]);
      window.history.pushState({}, '', '/inventory/admin/maintenance?item=far-off');
      const user = userEvent.setup();
      renderWithRouter(<InventoryMaintenancePage />);

      await user.click(await screen.findByRole('button', { name: 'Complete work' }));
      expect(await screen.findByText(/completes the open cleaning/)).toBeInTheDocument();
      expect(screen.queryAllByText(/will remain out of service/)).toHaveLength(warningCount);
    }
  );

  it('does not offer Retired as the condition after work', async () => {
    // Retiring is the item's own retire action; the API refuses a maintenance
    // record that would write RETIRED onto the item (MSUP-25).
    window.history.pushState({}, '', '/inventory/admin/maintenance?item=far-off');
    const user = userEvent.setup();
    renderWithRouter(<InventoryMaintenancePage />);

    await user.click(await screen.findByRole('button', { name: 'Complete work' }));
    const picker = screen.getByLabelText(/Condition After Work/);
    const values = within(picker)
      .getAllByRole('option')
      .map((option) => option.getAttribute('value'));
    expect(values).not.toContain('retired');
    expect(values).toContain('good');
  });

  it('asks for nothing when no item is named', async () => {
    window.history.pushState({}, '', '/inventory/admin/maintenance');
    renderWithRouter(<InventoryMaintenancePage />);

    await waitFor(() => expect(mockGetMaintenanceDueItems).toHaveBeenCalled());
    expect(mockGetItem).not.toHaveBeenCalled();
  });
});

/**
 * INV-17: "Complete work" closes the item's open record instead of logging a
 * second, completed one and leaving the first open forever.
 */
describe('InventoryMaintenancePage — completing open work', () => {
  // An open record has no result and no completion date; with
  // exactOptionalPropertyTypes those keys are removed, not set to undefined.
  const openRepair = (overrides: Partial<MaintenanceRecord> = {}): MaintenanceRecord => {
    const record = makeRecord({
      id: 'open-1',
      maintenance_type: 'repair',
      is_completed: false,
      scheduled_date: '2026-09-01',
      description: 'Replace strap',
    });
    delete record.passed;
    delete record.completed_date;
    return { ...record, ...overrides };
  };

  beforeEach(() => {
    mockGetMaintenanceDueItems.mockReset();
    mockGetMaintenanceDueItems.mockResolvedValue([makeItem()]);
    mockGetItems.mockReset();
    mockGetItems.mockResolvedValue({ items: [], total: 0 });
    mockGetItemMaintenanceHistory.mockReset();
    mockGetItemMaintenanceHistory.mockResolvedValue([]);
    mockCreateMaintenanceRecord.mockReset();
    mockCreateMaintenanceRecord.mockResolvedValue({});
    mockUpdateMaintenanceRecord.mockReset();
    mockUpdateMaintenanceRecord.mockResolvedValue({});
    mockGetOpenMaintenanceRecords.mockReset();
    mockGetOpenMaintenanceRecords.mockResolvedValue([]);
    mockToastError.mockReset();
  });

  const fillCompletion = async (user: ReturnType<typeof userEvent.setup>) => {
    await user.type(screen.getByPlaceholderText('Describe the work performed...'), 'New strap fitted');
    await user.type(screen.getByLabelText('Technician / Vendor *'), 'Bench tech');
    await user.selectOptions(screen.getByLabelText(/Condition After Work/), 'good');
  };

  it('closes the single open record instead of creating a new one', async () => {
    mockGetOpenMaintenanceRecords.mockResolvedValue([openRepair({ notes: 'Strap frayed' })]);
    const user = userEvent.setup();
    renderWithRouter(<InventoryMaintenancePage />);
    await screen.findAllByText('Helmet');
    await user.click(firstButton('Log Maintenance'));
    await user.click(screen.getByRole('button', { name: 'Complete work' }));

    expect(await screen.findByText(/completes the open repair/)).toBeInTheDocument();
    await fillCompletion(user);
    await user.click(screen.getByRole('button', { name: 'Save Record' }));

    await waitFor(() => expect(mockUpdateMaintenanceRecord).toHaveBeenCalledTimes(1));
    expect(mockGetOpenMaintenanceRecords).toHaveBeenCalledWith('it-1');
    expect(mockCreateMaintenanceRecord).not.toHaveBeenCalled();
    const [itemId, recordId, payload] = mockUpdateMaintenanceRecord.mock.calls[0] as [
      string,
      string,
      Record<string, unknown>,
    ];
    expect(itemId).toBe('it-1');
    expect(recordId).toBe('open-1');
    expect(payload).toMatchObject({
      is_completed: true,
      condition_after: 'good',
      vendor_name: 'Bench tech',
      notes: 'Strap frayed\nWork performed: New strap fitted',
    });
    expect(payload).not.toHaveProperty('description');
  });

  it('does not suggest returning available equipment to service after cleaning', async () => {
    mockGetOpenMaintenanceRecords.mockResolvedValue([openRepair({ maintenance_type: 'cleaning' })]);
    mockGetItem.mockResolvedValue(makeItem());
    const user = userEvent.setup();
    renderWithRouter(<InventoryMaintenancePage />);
    await screen.findAllByText('Helmet');
    await user.click(firstButton('Log Maintenance'));
    await user.click(screen.getByRole('button', { name: 'Complete work' }));
    await fillCompletion(user);
    await user.click(screen.getByRole('button', { name: 'Save Record' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Save Record' })).not.toBeInTheDocument());
    expect(mockUpdateMaintenanceRecord).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: 'Return to service' })).not.toBeInTheDocument();
  });

  it('lets the officer pick among several open records, defaulting to the earliest', async () => {
    mockGetOpenMaintenanceRecords.mockResolvedValue([
      openRepair(),
      openRepair({
        id: 'open-2',
        maintenance_type: 'cleaning',
        description: 'Deep clean',
        scheduled_date: '2026-09-20',
      }),
    ]);
    const user = userEvent.setup();
    renderWithRouter(<InventoryMaintenancePage />);
    await screen.findAllByText('Helmet');
    await user.click(firstButton('Log Maintenance'));
    await user.click(screen.getByRole('button', { name: 'Complete work' }));

    const picker = await screen.findByRole('combobox', { name: /Open record being completed/ });
    expect(picker).toHaveValue('open-1');
    await user.selectOptions(picker, 'open-2');
    await fillCompletion(user);
    await user.click(screen.getByRole('button', { name: 'Save Record' }));

    await waitFor(() => expect(mockUpdateMaintenanceRecord).toHaveBeenCalledTimes(1));
    expect(mockUpdateMaintenanceRecord.mock.calls[0]?.[1]).toBe('open-2');
  });

  it('never closes an open inspection, which needs a pass/fail result', async () => {
    mockGetOpenMaintenanceRecords.mockResolvedValue([
      openRepair({ id: 'insp-1', maintenance_type: 'inspection', description: 'Annual' }),
    ]);
    const user = userEvent.setup();
    renderWithRouter(<InventoryMaintenancePage />);
    await screen.findAllByText('Helmet');
    await user.click(firstButton('Log Maintenance'));
    await user.click(screen.getByRole('button', { name: 'Complete work' }));

    expect(await screen.findByText(/no open maintenance/)).toBeInTheDocument();
    await fillCompletion(user);
    await user.click(screen.getByRole('button', { name: 'Save Record' }));

    await waitFor(() => expect(mockCreateMaintenanceRecord).toHaveBeenCalledTimes(1));
    expect(mockUpdateMaintenanceRecord).not.toHaveBeenCalled();
  });

  it('does not save while it cannot tell which record is open', async () => {
    mockGetOpenMaintenanceRecords.mockRejectedValue(new Error('offline'));
    const user = userEvent.setup();
    renderWithRouter(<InventoryMaintenancePage />);
    await screen.findAllByText('Helmet');
    await user.click(firstButton('Log Maintenance'));
    await user.click(screen.getByRole('button', { name: 'Complete work' }));

    expect(await screen.findByText(/could not be loaded/)).toBeInTheDocument();
    expect(mockToastError).toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Save Record' })).toBeDisabled();
  });
});

/**
 * INV-17 follow-on (owner decision 2026-10-12): "Record inspection" closes the
 * item's scheduled inspection, mirroring Complete work, instead of recording a
 * second inspection and leaving the scheduled one open forever.
 */
describe('InventoryMaintenancePage — recording a scheduled inspection', () => {
  const openInspection = (overrides: Partial<MaintenanceRecord> = {}): MaintenanceRecord => {
    const record = makeRecord({
      id: 'insp-1',
      maintenance_type: 'routine_inspection',
      is_completed: false,
      scheduled_date: '2026-09-01',
      description: 'Annual NFPA 1851 inspection',
    });
    delete record.passed;
    delete record.completed_date;
    return { ...record, ...overrides };
  };

  beforeEach(() => {
    mockGetMaintenanceDueItems.mockReset();
    mockGetMaintenanceDueItems.mockResolvedValue([makeItem()]);
    mockGetItems.mockReset();
    mockGetItems.mockResolvedValue({ items: [], total: 0 });
    mockGetItemMaintenanceHistory.mockReset();
    mockGetItemMaintenanceHistory.mockResolvedValue([]);
    mockCreateMaintenanceRecord.mockReset();
    mockCreateMaintenanceRecord.mockResolvedValue({});
    mockUpdateMaintenanceRecord.mockReset();
    mockUpdateMaintenanceRecord.mockResolvedValue({});
    mockGetOpenMaintenanceRecords.mockReset();
    mockGetOpenMaintenanceRecords.mockResolvedValue([]);
    mockToastError.mockReset();
    mockToastSuccess.mockReset();
  });

  const openInspectionForm = async (user: ReturnType<typeof userEvent.setup>) => {
    renderWithRouter(<InventoryMaintenancePage />);
    await screen.findAllByText('Helmet');
    await user.click(firstButton('Log Maintenance'));
    await user.click(screen.getByRole('button', { name: 'Record inspection' }));
  };

  it('closes the single scheduled inspection with its result', async () => {
    mockGetOpenMaintenanceRecords.mockResolvedValue([openInspection({ notes: 'Booked with vendor' })]);
    const user = userEvent.setup();
    await openInspectionForm(user);

    expect(await screen.findByText(/closes the scheduled routine inspection/)).toBeInTheDocument();
    await user.type(screen.getByPlaceholderText('Describe the maintenance task...'), 'Liner intact');
    await user.click(screen.getByLabelText(/fail/i));
    await user.click(screen.getByRole('button', { name: 'Save Record' }));

    await waitFor(() => expect(mockUpdateMaintenanceRecord).toHaveBeenCalledTimes(1));
    expect(mockGetOpenMaintenanceRecords).toHaveBeenCalledWith('it-1');
    expect(mockCreateMaintenanceRecord).not.toHaveBeenCalled();
    const [itemId, recordId, payload] = mockUpdateMaintenanceRecord.mock.calls[0] as [
      string,
      string,
      Record<string, unknown>,
    ];
    expect(itemId).toBe('it-1');
    expect(recordId).toBe('insp-1');
    expect(payload).toMatchObject({
      is_completed: true,
      passed: false,
      notes: 'Booked with vendor\nInspection notes: Liner intact',
    });
    expect(payload['completed_date']).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(payload).not.toHaveProperty('description');
    expect(mockToastSuccess).toHaveBeenCalledWith('Inspection recorded');
    // A failed inspection is not offered a return to service.
    expect(screen.queryByRole('button', { name: 'Return to service' })).not.toBeInTheDocument();
  });

  it('lets the officer pick among several scheduled inspections, defaulting to the earliest', async () => {
    mockGetMaintenanceDueItems.mockResolvedValue([makeItem({ status: 'in_maintenance' })]);
    mockGetItem.mockResolvedValue(makeItem({ status: 'in_maintenance' }));
    mockGetOpenMaintenanceRecords.mockResolvedValue([
      openInspection(),
      openInspection({ id: 'insp-2', maintenance_type: 'advanced_inspection', scheduled_date: '2026-09-20' }),
    ]);
    const user = userEvent.setup();
    await openInspectionForm(user);

    const picker = await screen.findByRole('combobox', { name: /Scheduled inspection being recorded/ });
    expect(picker).toHaveValue('insp-1');
    await user.selectOptions(picker, 'insp-2');
    await user.type(screen.getByPlaceholderText('Describe the maintenance task...'), 'Seams checked');
    await user.click(screen.getByLabelText(/pass/i));
    await user.click(screen.getByRole('button', { name: 'Save Record' }));

    await waitFor(() => expect(mockUpdateMaintenanceRecord).toHaveBeenCalledTimes(1));
    expect(mockUpdateMaintenanceRecord.mock.calls[0]?.[1]).toBe('insp-2');
    expect(mockUpdateMaintenanceRecord.mock.calls[0]?.[2]).toMatchObject({ passed: true });
    expect(await screen.findByRole('button', { name: 'Return to service' })).toBeInTheDocument();
  });

  it('records a new inspection when none is scheduled, never closing open repairs', async () => {
    mockGetItem.mockResolvedValue(makeItem());
    mockGetOpenMaintenanceRecords.mockResolvedValue([
      openInspection({ id: 'rep-1', maintenance_type: 'repair', description: 'Replace strap' }),
    ]);
    const user = userEvent.setup();
    await openInspectionForm(user);

    expect(await screen.findByText(/no scheduled inspection open/)).toBeInTheDocument();
    await user.type(screen.getByPlaceholderText('Describe the maintenance task...'), 'Safety inspection');
    await user.click(screen.getByLabelText(/pass/i));
    await user.click(screen.getByRole('button', { name: 'Save Record' }));

    await waitFor(() => expect(mockCreateMaintenanceRecord).toHaveBeenCalledTimes(1));
    expect(mockUpdateMaintenanceRecord).not.toHaveBeenCalled();
    expect(mockCreateMaintenanceRecord).toHaveBeenCalledWith(
      expect.objectContaining({ maintenance_type: 'inspection', is_completed: true, passed: true })
    );
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Save Record' })).not.toBeInTheDocument());
    expect(screen.queryByRole('button', { name: 'Return to service' })).not.toBeInTheDocument();
  });

  it('does not save while it cannot tell whether an inspection is scheduled', async () => {
    mockGetOpenMaintenanceRecords.mockRejectedValue(new Error('offline'));
    const user = userEvent.setup();
    await openInspectionForm(user);

    expect(await screen.findByText(/scheduled inspections could not be loaded/)).toBeInTheDocument();
    expect(mockToastError).toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Save Record' })).toBeDisabled();
  });
});

// W42-6: an item that needs inspecting but has never had one has no due date,
// so the Due Items list never showed it.
// makeItem gives every item a due date; a never-inspected one has none.
const neverInspected = (overrides: Partial<InventoryItem>): InventoryItem => {
  const item = makeItem(overrides);
  delete item.next_inspection_due;
  return item;
};

describe('InventoryMaintenancePage — items never inspected', () => {
  const turnout = { id: 'cat-1', name: 'Turnout Gear', requires_maintenance: true };

  beforeEach(() => {
    mockGetMaintenanceDueItems.mockReset();
    mockGetMaintenanceDueItems.mockResolvedValue([]);
    mockGetItems.mockReset();
    mockGetItems.mockResolvedValue({ items: [], total: 0 });
    mockToastError.mockReset();
    mockGetCategories.mockResolvedValue([turnout]);
    mockGetNeverInspectedItems.mockResolvedValue([
      neverInspected({ id: 'coat', name: 'Structural Coat', category_id: 'cat-1' }),
      neverInspected({ id: 'meter', name: 'Gas Meter', inspection_interval_days: 90 }),
    ]);
  });

  it('lists them on their own tab, saying why each needs inspecting', async () => {
    const user = userEvent.setup();
    renderWithRouter(<InventoryMaintenancePage />);

    await user.click(await screen.findByRole('button', { name: 'Never Inspected (2)' }));

    const coat = screen.getByRole('row', { name: /Structural Coat/ });
    const meter = screen.getByRole('row', { name: /Gas Meter/ });
    expect(within(coat).getByText('Turnout Gear')).toBeInTheDocument();
    expect(within(coat).getByText('Turnout Gear requires maintenance')).toBeInTheDocument();
    expect(within(meter).getByText('Every 90 days')).toBeInTheDocument();
    // What counts as due is unchanged: the Due Items tab still has nothing.
    expect(screen.getByRole('button', { name: 'Due Items (0)' })).toBeInTheDocument();
  });

  it('opens the maintenance form for a never-inspected item', async () => {
    const user = userEvent.setup();
    renderWithRouter(<InventoryMaintenancePage />);

    await user.click(await screen.findByRole('button', { name: 'Never Inspected (2)' }));
    const coat = screen.getByRole('row', { name: /Structural Coat/ });
    await user.click(within(coat).getByRole('button', { name: 'Log Maintenance' }));

    expect(await screen.findByRole('dialog')).toHaveTextContent('Structural Coat');
  });

  it('keeps the due list when the never-inspected list fails to load', async () => {
    mockGetMaintenanceDueItems.mockResolvedValue([makeItem()]);
    mockGetNeverInspectedItems.mockRejectedValue(new Error('offline'));
    renderWithRouter(<InventoryMaintenancePage />);

    expect((await screen.findAllByText('Helmet')).length).toBeGreaterThan(0);
    await waitFor(() => expect(mockToastError).toHaveBeenCalledTimes(1));
    expect(screen.getByRole('button', { name: 'Never Inspected' })).toBeInTheDocument();
  });

  // App review B3 pass 7, INV2-16: the tab read "Every item that needs
  // inspecting has had one." after the list failed to load.
  it('says the list failed to load rather than that nothing needs inspecting', async () => {
    mockGetNeverInspectedItems.mockRejectedValue(new Error('offline'));
    const user = userEvent.setup();
    renderWithRouter(<InventoryMaintenancePage />);

    await waitFor(() => expect(mockToastError).toHaveBeenCalledTimes(1));
    await user.click(screen.getByRole('button', { name: 'Never Inspected' }));

    expect(screen.getByRole('alert')).toHaveTextContent('Could not load the items never inspected');
    expect(screen.queryByText('Every item that needs inspecting has had one.')).not.toBeInTheDocument();
  });

  it('does not say nothing needs inspecting while the list is still loading', async () => {
    mockGetNeverInspectedItems.mockReturnValue(new Promise(() => undefined));
    const user = userEvent.setup();
    renderWithRouter(<InventoryMaintenancePage />);

    await user.click(await screen.findByRole('button', { name: 'Never Inspected' }));

    expect(screen.queryByText('Every item that needs inspecting has had one.')).not.toBeInTheDocument();
    expect(screen.getByText('Loading items never inspected')).toBeInTheDocument();
  });

  it("names a due item's category rather than its station", async () => {
    mockGetMaintenanceDueItems.mockResolvedValue([makeItem({ category_id: 'cat-1', station: 'Station 1' })]);
    renderWithRouter(<InventoryMaintenancePage />);

    const row = await screen.findByRole('row', { name: /Helmet/ });
    await waitFor(() => expect(within(row).getByText('Turnout Gear')).toBeInTheDocument());
    expect(within(row).queryByText('Station 1')).not.toBeInTheDocument();
  });
});

// `next_inspection_due` is a calendar date. Read as UTC midnight and compared
// with the clock, an inspection due tomorrow read "Due today" from 7 PM the
// evening before in US Eastern, and one due today read "1d overdue".
describe('InventoryMaintenancePage — due dates at 7:30 PM Eastern', () => {
  beforeEach(() => {
    mockGetMaintenanceDueItems.mockReset();
    mockGetItems.mockReset();
    mockGetItems.mockResolvedValue({ items: [], total: 0 });
    mockGetOpenMaintenanceRecords.mockReset();
    mockGetOpenMaintenanceRecords.mockResolvedValue([]);
    mockTimezone.mockReturnValue('America/New_York');
    vi.useFakeTimers({ toFake: ['Date'] });
    // 7:30 PM on 9 December in New York; already 10 December in UTC.
    vi.setSystemTime(new Date('2026-12-10T00:30:00Z'));
  });
  afterEach(() => {
    vi.useRealTimers();
    mockTimezone.mockReturnValue('UTC');
  });

  it('counts an inspection due tomorrow as a day away, not due today', async () => {
    mockGetMaintenanceDueItems.mockResolvedValue([makeItem({ next_inspection_due: '2026-12-10' })]);
    renderWithRouter(<InventoryMaintenancePage />);
    await screen.findAllByText('Helmet');

    expect(screen.getAllByText('1d').length).toBeGreaterThan(0);
    expect(screen.queryByText('Due today')).not.toBeInTheDocument();
  });

  it('counts an inspection due today as due today, not overdue', async () => {
    mockGetMaintenanceDueItems.mockResolvedValue([makeItem({ next_inspection_due: '2026-12-09' })]);
    renderWithRouter(<InventoryMaintenancePage />);
    await screen.findAllByText('Helmet');

    expect(screen.getAllByText('Due today').length).toBeGreaterThan(0);
    expect(screen.queryByText('1d overdue')).not.toBeInTheDocument();
  });
});

describe('InventoryMaintenancePage failures and history', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    for (const m of [mockGetMaintenanceDueItems, mockGetItems, mockGetItemMaintenanceHistory]) m.mockReset();
    mockGetMaintenanceDueItems.mockResolvedValue([makeItem()]);
    mockGetItems.mockResolvedValue({ items: [], total: 0 });
    mockGetItemMaintenanceHistory.mockResolvedValue([]);
  });

  it('says the due list failed to load rather than that nothing is due', async () => {
    mockGetMaintenanceDueItems.mockRejectedValue(new Error('Server is down'));
    renderWithRouter(<InventoryMaintenancePage />);

    expect(await screen.findByRole('alert')).toHaveTextContent('Server is down');
    expect(screen.queryByText('No items due for maintenance.')).not.toBeInTheDocument();
    expect(screen.getAllByText('—')).toHaveLength(3);
  });

  it('says a history failed to load rather than that there is none', async () => {
    mockGetItemMaintenanceHistory.mockRejectedValue(new Error('History is down'));
    const user = userEvent.setup();
    renderWithRouter(<InventoryMaintenancePage />);
    await user.click(await screen.findByRole('button', { name: 'Helmet' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('History is down');
    expect(screen.queryByText(/No maintenance records for/)).not.toBeInTheDocument();
  });

  it('marks scheduled work as scheduled, names who did the work and prices it in full', async () => {
    mockGetItemMaintenanceHistory.mockResolvedValue([
      {
        id: 'm-2',
        maintenance_type: 'inspection',
        is_completed: false,
        scheduled_date: '2026-12-01',
        performed_by: 'a8c2c854',
      },
      {
        id: 'm-1',
        maintenance_type: 'repair',
        is_completed: true,
        completed_date: '2026-02-01',
        performed_by: 'a8c2c854',
        performed_by_name: 'Dana Ruiz',
        cost: 12.5,
      },
    ]);
    const user = userEvent.setup();
    renderWithRouter(<InventoryMaintenancePage />);
    await user.click(await screen.findByRole('button', { name: 'Helmet' }));

    expect(await screen.findByText('Scheduled')).toBeInTheDocument();
    expect(screen.getByText('Due: 12/1/2026')).toBeInTheDocument();
    expect(screen.getByText('By: Dana Ruiz')).toBeInTheDocument();
    expect(screen.queryByText(/a8c2c854/)).not.toBeInTheDocument();
    expect(screen.getByText('$12.50')).toBeInTheDocument();
  });
});
