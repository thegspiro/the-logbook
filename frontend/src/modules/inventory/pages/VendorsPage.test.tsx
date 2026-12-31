import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../../../test/utils';
import type { InventoryVendor, InventoryVendorContact } from '../types';

const mockGetVendors = vi.fn();
const mockCreateVendor = vi.fn();
const mockUpdateVendor = vi.fn();
const mockDeactivateVendor = vi.fn();
const mockAddVendorContact = vi.fn();
const mockDeleteVendorContact = vi.fn();
const mockGetUnlinkedVendorNames = vi.fn();
const mockAttachVendorName = vi.fn();
const mockMergeVendors = vi.fn();
const mockCheckPermission = vi.fn();

vi.mock('../../../services/api', () => ({
  inventoryService: {
    getVendors: (...a: unknown[]) => mockGetVendors(...a) as unknown,
    createVendor: (...a: unknown[]) => mockCreateVendor(...a) as unknown,
    updateVendor: (...a: unknown[]) => mockUpdateVendor(...a) as unknown,
    deactivateVendor: (...a: unknown[]) => mockDeactivateVendor(...a) as unknown,
    addVendorContact: (...a: unknown[]) => mockAddVendorContact(...a) as unknown,
    updateVendorContact: vi.fn(),
    deleteVendorContact: (...a: unknown[]) => mockDeleteVendorContact(...a) as unknown,
    getUnlinkedVendorNames: (...a: unknown[]) => mockGetUnlinkedVendorNames(...a) as unknown,
    attachVendorName: (...a: unknown[]) => mockAttachVendorName(...a) as unknown,
    mergeVendors: (...a: unknown[]) => mockMergeVendors(...a) as unknown,
  },
}));

const mockUser: { current: unknown } = { current: null };
vi.mock('../../../stores/authStore', () => ({
  useAuthStore: (selector?: (s: { checkPermission: (p: string) => boolean; user: unknown }) => unknown) => {
    const state = { checkPermission: (p: string) => mockCheckPermission(p) as boolean, user: mockUser.current };
    return selector ? selector(state) : state;
  },
}));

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

import VendorsPage from './VendorsPage';

const makeContact = (overrides: Partial<InventoryVendorContact> = {}): InventoryVendorContact => ({
  id: 'c-1',
  organization_id: 'org-1',
  vendor_id: 'v-1',
  name: 'Dana Reyes',
  title: 'Account Manager',
  email: 'dana@galls.test',
  phone: '555-0101',
  is_primary: true,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
  ...overrides,
});

const makeVendor = (overrides: Partial<InventoryVendor> = {}): InventoryVendor => ({
  id: 'v-1',
  organization_id: 'org-1',
  name: 'Galls',
  account_number: 'FCFD-2201',
  phone: '555-0100',
  email: 'orders@galls.test',
  city: 'Lexington',
  state: 'KY',
  is_preferred: true,
  is_active: true,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
  contacts: [makeContact()],
  item_count: 4,
  open_reorder_count: 1,
  total_purchase_value: 1200,
  ...overrides,
});

describe('VendorsPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetVendors.mockReset();
    mockGetVendors.mockResolvedValue([]);
    mockCreateVendor.mockReset();
    mockCreateVendor.mockResolvedValue(makeVendor());
    mockUpdateVendor.mockReset();
    mockUpdateVendor.mockResolvedValue(makeVendor());
    mockDeactivateVendor.mockReset();
    mockDeactivateVendor.mockResolvedValue(undefined);
    mockAddVendorContact.mockReset();
    mockAddVendorContact.mockResolvedValue(makeContact());
    mockDeleteVendorContact.mockReset();
    mockDeleteVendorContact.mockResolvedValue(undefined);
    mockCheckPermission.mockReset();
    mockCheckPermission.mockReturnValue(true);
    mockGetUnlinkedVendorNames.mockReset();
    mockGetUnlinkedVendorNames.mockResolvedValue([]);
    mockAttachVendorName.mockReset();
    mockAttachVendorName.mockResolvedValue({ items_linked: 4, reorders_linked: 2 });
    mockUser.current = null;
    mockMergeVendors.mockReset();
    mockMergeVendors.mockResolvedValue({
      items_moved: 12,
      reorders_moved: 3,
      contacts_moved: 1,
      merged_name: 'Galls Inc.',
      vendor_name: 'Galls',
    });
  });

  it('loads active vendors on mount', async () => {
    renderWithRouter(<VendorsPage />);
    await waitFor(() => {
      expect(mockGetVendors).toHaveBeenCalledWith({ search: undefined, active_only: true });
    });
  });

  it('does not request manager-only cleanup data for view-only users', async () => {
    mockCheckPermission.mockReturnValue(false);

    renderWithRouter(<VendorsPage />);

    await waitFor(() => {
      expect(mockGetVendors).toHaveBeenCalledWith({ search: undefined, active_only: true });
    });
    expect(mockGetUnlinkedVendorNames).not.toHaveBeenCalled();
  });

  it('shows the empty state when no vendors are on file', async () => {
    renderWithRouter(<VendorsPage />);
    expect(await screen.findByText('No vendors yet')).toBeInTheDocument();
  });

  it('shows a vendor with its contact details and purchasing counts', async () => {
    mockGetVendors.mockResolvedValue([makeVendor()]);
    renderWithRouter(<VendorsPage />);

    expect(await screen.findByText('Galls')).toBeInTheDocument();
    expect(screen.getByText('Account FCFD-2201')).toBeInTheDocument();
    expect(screen.getByText('orders@galls.test')).toBeInTheDocument();
    expect(screen.getByText('Dana Reyes')).toBeInTheDocument();
    expect(screen.getByText('4 items')).toBeInTheDocument();
    expect(screen.getByText('1 open reorder')).toBeInTheDocument();
  });

  it('does not render an unsafe vendor website as a link', async () => {
    mockGetVendors.mockResolvedValue([makeVendor({ website: 'javascript:alert(1)' })]);
    renderWithRouter(<VendorsPage />);

    expect(await screen.findByText('Galls')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'javascript:alert(1)' })).not.toBeInTheDocument();
  });

  it('creates a vendor with its primary contact in one pass', async () => {
    const user = userEvent.setup();
    renderWithRouter(<VendorsPage />);
    await screen.findByText('No vendors yet');

    await user.click(screen.getByRole('button', { name: /New Vendor/i }));
    await user.type(screen.getByLabelText('Vendor Name *'), 'Fire Supply Co');
    await user.type(screen.getByLabelText('Name'), 'Alex Chen');
    await user.type(screen.getByLabelText(/^Email$/, { selector: '#vendor-contact-email' }), 'alex@fsc.test');
    await user.click(screen.getByRole('button', { name: 'Add Vendor' }));

    await waitFor(() => {
      expect(mockCreateVendor).toHaveBeenCalledWith(
        expect.objectContaining({
          name: 'Fire Supply Co',
          contacts: [
            expect.objectContaining({
              name: 'Alex Chen',
              email: 'alex@fsc.test',
              is_primary: true,
            }),
          ],
        })
      );
    });
  });

  it('will not drop contact details typed without a contact name', async () => {
    const user = userEvent.setup();
    renderWithRouter(<VendorsPage />);
    await screen.findByText('No vendors yet');

    await user.click(screen.getByRole('button', { name: /New Vendor/i }));
    await user.type(screen.getByLabelText('Vendor Name *'), 'Fire Supply Co');
    await user.type(screen.getByLabelText(/^Phone$/, { selector: '#vendor-contact-phone' }), '555-0100');
    await user.click(screen.getByRole('button', { name: 'Add Vendor' }));

    const contactName = screen.getByLabelText('Name');
    await waitFor(() => expect(contactName).toHaveAttribute('aria-invalid', 'true'));
    expect(contactName).toHaveAccessibleDescription('Contact name is required to save a contact');
    expect(mockCreateVendor).not.toHaveBeenCalled();

    await user.type(screen.getByLabelText('Name'), 'Alex Chen');
    await user.click(screen.getByRole('button', { name: 'Add Vendor' }));

    await waitFor(() => expect(mockCreateVendor).toHaveBeenCalledTimes(1));
    expect(mockCreateVendor.mock.calls[0]?.[0]).toMatchObject({
      name: 'Fire Supply Co',
      contacts: [{ name: 'Alex Chen', phone: '555-0100', is_primary: true }],
    });
  });

  describe('new vendor dialog refusing a save', () => {
    it('names the missing vendor name under its field and focuses it', async () => {
      const user = userEvent.setup();
      renderWithRouter(<VendorsPage />);
      await screen.findByText('No vendors yet');

      await user.click(screen.getByRole('button', { name: /New Vendor/i }));
      await user.click(screen.getByRole('button', { name: 'Add Vendor' }));

      const name = screen.getByRole('textbox', { name: /^Vendor Name/ });
      expect(name).toHaveAttribute('aria-invalid', 'true');
      expect(name).toHaveAttribute('aria-required', 'true');
      expect(name).toHaveAccessibleDescription('Enter the vendor name.');
      expect(name).toHaveFocus();
      expect(mockCreateVendor).not.toHaveBeenCalled();
      expect(mockToastError).not.toHaveBeenCalled();
    });

    it('puts a 422 on the field the server names', async () => {
      const user = userEvent.setup();
      mockCreateVendor.mockRejectedValue({
        response: { status: 422, data: { detail: [{ field: 'account_number', message: 'Value is too long.' }] } },
      });
      renderWithRouter(<VendorsPage />);
      await screen.findByText('No vendors yet');

      await user.click(screen.getByRole('button', { name: /New Vendor/i }));
      await user.type(screen.getByLabelText('Vendor Name *'), 'Fire Supply Co');
      await user.click(screen.getByRole('button', { name: 'Add Vendor' }));

      const account = await screen.findByRole('textbox', { name: 'Account Number', description: 'Value is too long.' });
      expect(account).toHaveAttribute('aria-invalid', 'true');
      expect(account).toHaveFocus();
    });

    it('shows a server failure inside the dialog rather than as a toast', async () => {
      const user = userEvent.setup();
      mockCreateVendor.mockRejectedValue(new Error('Vendor service unavailable'));
      renderWithRouter(<VendorsPage />);
      await screen.findByText('No vendors yet');

      await user.click(screen.getByRole('button', { name: /New Vendor/i }));
      await user.type(screen.getByLabelText('Vendor Name *'), 'Fire Supply Co');
      await user.click(screen.getByRole('button', { name: 'Add Vendor' }));

      expect(await screen.findByRole('alert')).toHaveTextContent('Vendor service unavailable');
      expect(screen.getByRole('dialog')).toBeInTheDocument();
      expect(mockToastError).not.toHaveBeenCalled();
    });
  });

  it('sends explicit nulls when an edit clears a field', async () => {
    const user = userEvent.setup();
    mockGetVendors.mockResolvedValue([makeVendor()]);
    renderWithRouter(<VendorsPage />);

    await user.click(await screen.findByRole('button', { name: 'Edit Galls' }));
    await user.clear(screen.getByLabelText('Account Number'));
    await user.click(screen.getByRole('button', { name: 'Save Changes' }));

    await waitFor(() => {
      expect(mockUpdateVendor).toHaveBeenCalledWith('v-1', expect.objectContaining({ account_number: null }));
    });
  });

  it('puts a refused field on its field, announced, and creates nothing', async () => {
    const user = userEvent.setup();
    mockCreateVendor.mockRejectedValueOnce({
      response: { status: 422, data: { detail: [{ field: 'postal_code', message: 'Value is too long.' }] } },
    });
    renderWithRouter(<VendorsPage />);
    await screen.findByText('No vendors yet');

    await user.click(screen.getByRole('button', { name: /New Vendor/i }));
    await user.type(screen.getByLabelText('Vendor Name *'), 'Fire Supply Co');
    await user.type(screen.getByLabelText('Postal Code'), '12345');
    await user.click(screen.getByRole('button', { name: 'Add Vendor' }));

    const zip = screen.getByLabelText('Postal Code');
    await waitFor(() => expect(zip).toHaveAccessibleDescription('Value is too long.'));
    expect(zip).toHaveAttribute('maxLength', '20');
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('saves the rest of an edit, keeps a refused field flagged and stays open', async () => {
    const user = userEvent.setup();
    mockGetVendors.mockResolvedValue([makeVendor()]);
    mockUpdateVendor.mockRejectedValueOnce({
      response: { status: 422, data: { detail: [{ field: 'website', message: 'Website must start with http' }] } },
    });
    renderWithRouter(<VendorsPage />);

    await user.click(await screen.findByRole('button', { name: 'Edit Galls' }));
    await user.clear(screen.getByLabelText('Website'));
    await user.type(screen.getByLabelText('Website'), 'galls.com');
    await user.click(screen.getByRole('button', { name: 'Save Changes' }));

    await waitFor(() => expect(mockUpdateVendor).toHaveBeenCalledTimes(2));
    expect(mockUpdateVendor.mock.calls[1]?.[1]).not.toHaveProperty('website');
    expect(screen.getByLabelText('Website')).toHaveAccessibleDescription('Website must start with http.');
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('asks before Escape discards a vendor being typed', async () => {
    const user = userEvent.setup();
    renderWithRouter(<VendorsPage />);
    await screen.findByText('No vendors yet');

    await user.click(screen.getByRole('button', { name: /New Vendor/i }));
    await user.type(screen.getByLabelText('Vendor Name *'), 'Fire Supply Co');
    fireEvent.keyDown(document, { key: 'Escape' });
    await user.click(await screen.findByRole('button', { name: 'Keep editing' }));
    expect(screen.getByLabelText('Vendor Name *')).toHaveValue('Fire Supply Co');

    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    await user.click(await screen.findByRole('button', { name: 'Discard changes' }));
    await waitFor(() => expect(screen.queryByLabelText('Vendor Name *')).not.toBeInTheDocument());
  });

  it('puts a refused contact field on its field in the contacts dialog', async () => {
    const user = userEvent.setup();
    mockGetVendors.mockResolvedValue([makeVendor()]);
    mockAddVendorContact.mockRejectedValueOnce({
      response: { status: 422, data: { detail: [{ field: 'phone_extension', message: 'Value is too long.' }] } },
    });
    renderWithRouter(<VendorsPage />);

    await user.click(await screen.findByRole('button', { name: /Contacts \(1\)/ }));
    await user.type(screen.getByLabelText('Name *'), 'Sam Ortiz');
    await user.type(screen.getByLabelText('Ext.'), '12');
    await user.click(screen.getByRole('button', { name: 'Add Contact' }));

    await waitFor(() => expect(screen.getByLabelText('Ext.')).toHaveAccessibleDescription('Value is too long.'));
  });

  it('deactivates a vendor only after the confirmation is accepted', async () => {
    const user = userEvent.setup();
    mockGetVendors.mockResolvedValue([makeVendor()]);
    renderWithRouter(<VendorsPage />);

    await user.click(await screen.findByRole('button', { name: 'Deactivate Galls' }));
    // The dialog says what survives deactivation, because the items keep their link.
    expect(await screen.findByText(/keep their link/)).toBeInTheDocument();
    expect(mockDeactivateVendor).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Deactivate' }));
    await waitFor(() => {
      expect(mockDeactivateVendor).toHaveBeenCalledWith('v-1');
    });
  });

  it('reactivates an inactive vendor without a confirmation', async () => {
    const user = userEvent.setup();
    mockGetVendors.mockResolvedValue([makeVendor({ is_active: false })]);
    renderWithRouter(<VendorsPage />);

    await user.click(await screen.findByRole('button', { name: 'Reactivate Galls' }));
    await waitFor(() => {
      expect(mockUpdateVendor).toHaveBeenCalledWith('v-1', { is_active: true });
    });
  });

  it('adds a contact from the contacts modal', async () => {
    const user = userEvent.setup();
    mockGetVendors.mockResolvedValue([makeVendor()]);
    renderWithRouter(<VendorsPage />);

    await user.click(await screen.findByRole('button', { name: /Contacts \(1\)/ }));
    await user.type(screen.getByLabelText('Name *'), 'Sam Ortiz');
    await user.click(screen.getByRole('button', { name: 'Add Contact' }));

    await waitFor(() => {
      expect(mockAddVendorContact).toHaveBeenCalledWith('v-1', expect.objectContaining({ name: 'Sam Ortiz' }));
    });
  });

  it('hides the management actions without inventory.manage', async () => {
    mockCheckPermission.mockReturnValue(false);
    mockGetVendors.mockResolvedValue([makeVendor()]);
    renderWithRouter(<VendorsPage />);

    await screen.findByText('Galls');
    expect(screen.queryByRole('button', { name: /New Vendor/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit Galls' })).not.toBeInTheDocument();
  });

  it('requests inactive vendors when the toggle is on', async () => {
    const user = userEvent.setup();
    renderWithRouter(<VendorsPage />);
    await screen.findByText('No vendors yet');

    await user.click(screen.getByLabelText('Show inactive'));
    await waitFor(() => {
      expect(mockGetVendors).toHaveBeenCalledWith({ search: undefined, active_only: false });
    });
  });

  describe('names that were never attached to a vendor', () => {
    const unlinked = [{ name: 'Corner Medical Supply', item_count: 9, reorder_count: 2 }];

    it('counts them in a banner', async () => {
      mockGetUnlinkedVendorNames.mockResolvedValue(unlinked);
      renderWithRouter(<VendorsPage />);

      expect(await screen.findByText(/1 supplier name not on the list/)).toBeInTheDocument();
      expect(screen.getByText(/9 items and 2 reorders/)).toBeInTheDocument();
    });

    it('says nothing when every name is on the list', async () => {
      renderWithRouter(<VendorsPage />);
      await screen.findByText('No vendors yet');
      expect(screen.queryByText(/not on the list/)).not.toBeInTheDocument();
    });

    it('keeps the banner from members who cannot act on it', async () => {
      mockCheckPermission.mockReturnValue(false);
      mockGetUnlinkedVendorNames.mockResolvedValue(unlinked);
      renderWithRouter(<VendorsPage />);

      await screen.findByText('No vendors yet');
      expect(screen.queryByText(/not on the list/)).not.toBeInTheDocument();
    });

    it('adds the name as a vendor and attaches its rows in one action', async () => {
      const user = userEvent.setup();
      mockGetUnlinkedVendorNames.mockResolvedValue(unlinked);
      mockCreateVendor.mockResolvedValue(makeVendor({ id: 'v-new', name: 'Corner Medical Supply' }));
      renderWithRouter(<VendorsPage />);

      await user.click(await screen.findByRole('button', { name: /Review and attach/ }));
      await user.click(await screen.findByRole('button', { name: 'Add as vendor' }));

      await waitFor(() => {
        expect(mockCreateVendor).toHaveBeenCalledWith({ name: 'Corner Medical Supply' });
      });
      expect(mockAttachVendorName).toHaveBeenCalledWith('v-new', 'Corner Medical Supply');
    });

    it('attaches the name to a vendor already on the list', async () => {
      const user = userEvent.setup();
      mockGetUnlinkedVendorNames.mockResolvedValue(unlinked);
      mockGetVendors.mockResolvedValue([makeVendor()]);
      renderWithRouter(<VendorsPage />);

      await user.click(await screen.findByRole('button', { name: /Review and attach/ }));
      await user.selectOptions(
        await screen.findByLabelText('Attach Corner Medical Supply to an existing vendor'),
        'v-1'
      );
      await user.click(screen.getByRole('button', { name: 'Attach' }));

      await waitFor(() => {
        expect(mockAttachVendorName).toHaveBeenCalledWith('v-1', 'Corner Medical Supply');
      });
    });
  });

  describe('merging a duplicate', () => {
    it('folds the chosen duplicate into the vendor whose card was used', async () => {
      const user = userEvent.setup();
      mockGetVendors.mockResolvedValue([
        makeVendor(),
        makeVendor({ id: 'v-2', name: 'Galls Inc.', is_preferred: false }),
      ]);
      renderWithRouter(<VendorsPage />);

      await user.click(await screen.findByRole('button', { name: 'Merge a duplicate into Galls' }));
      await user.selectOptions(await screen.findByLabelText('Duplicate to merge in'), 'v-2');
      await user.click(screen.getByRole('button', { name: 'Merge Vendors' }));

      await waitFor(() => {
        expect(mockMergeVendors).toHaveBeenCalledWith('v-1', 'v-2');
      });
    });

    it('is not offered at a shared station', async () => {
      mockUser.current = { station: { id: 's-1', name: 'Supply room', areas: ['inventory'] } };
      mockGetVendors.mockResolvedValue([makeVendor(), makeVendor({ id: 'v-2', name: 'Galls Inc.' })]);
      renderWithRouter(<VendorsPage />);

      expect(await screen.findByRole('button', { name: 'Edit Galls' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /^Merge a duplicate/ })).not.toBeInTheDocument();
    });

    it('will not merge until a duplicate is chosen', async () => {
      const user = userEvent.setup();
      mockGetVendors.mockResolvedValue([makeVendor(), makeVendor({ id: 'v-2', name: 'Galls Inc.' })]);
      renderWithRouter(<VendorsPage />);

      await user.click(await screen.findByRole('button', { name: 'Merge a duplicate into Galls' }));
      expect(await screen.findByRole('button', { name: 'Merge Vendors' })).toBeDisabled();
    });

    it('does not offer a vendor as its own duplicate', async () => {
      const user = userEvent.setup();
      mockGetVendors.mockResolvedValue([makeVendor(), makeVendor({ id: 'v-2', name: 'Galls Inc.' })]);
      renderWithRouter(<VendorsPage />);

      await user.click(await screen.findByRole('button', { name: 'Merge a duplicate into Galls' }));
      await screen.findByLabelText('Duplicate to merge in');
      expect(screen.getByRole('option', { name: 'Galls Inc.' })).toBeInTheDocument();
      expect(screen.queryByRole('option', { name: 'Galls' })).not.toBeInTheDocument();
    });
  });
});

describe('VendorsPage — failed, empty and overtaken searches', () => {
  beforeEach(() => {
    mockGetVendors.mockReset();
    mockGetVendors.mockResolvedValue([makeVendor()]);
    mockGetUnlinkedVendorNames.mockReset();
    mockGetUnlinkedVendorNames.mockResolvedValue([]);
    mockCheckPermission.mockReset();
    mockCheckPermission.mockReturnValue(true);
  });

  it('says the list failed instead of "No vendors yet", with no Add First Vendor, and retries', async () => {
    mockGetVendors.mockRejectedValueOnce(new Error('boom'));
    const user = userEvent.setup();
    renderWithRouter(<VendorsPage />);

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('boom');
    expect(screen.queryByText('No vendors yet')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add First Vendor' })).not.toBeInTheDocument();
    await user.click(within(alert).getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Galls')).toBeInTheDocument();
  });

  it('says a search matched nothing rather than that there are no vendors', async () => {
    const user = userEvent.setup();
    renderWithRouter(<VendorsPage />);
    await screen.findByText('Galls');

    mockGetVendors.mockResolvedValue([]);
    await user.type(screen.getByLabelText('Search vendors'), 'zzz');
    expect(await screen.findByText(/No vendors match/)).toBeInTheDocument();
    expect(screen.queryByText('No vendors yet')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add First Vendor' })).not.toBeInTheDocument();
  });

  it('drops a slower answer for an earlier search', async () => {
    let releaseFirst: (v: unknown) => void = () => {};
    mockGetVendors.mockImplementation((params: { search?: string }) => {
      if (params.search === 'g')
        return new Promise((resolve) => {
          releaseFirst = resolve;
        });
      if (params.search === 'gr') return Promise.resolve([makeVendor({ id: 'v-2', name: 'Grainger' })]);
      return Promise.resolve([makeVendor()]);
    });
    const user = userEvent.setup();
    renderWithRouter(<VendorsPage />);
    await screen.findByText('Galls');

    await user.type(screen.getByLabelText('Search vendors'), 'g');
    await waitFor(() => expect(mockGetVendors).toHaveBeenCalledWith(expect.objectContaining({ search: 'g' })));
    await user.type(screen.getByLabelText('Search vendors'), 'r');
    expect(await screen.findByText('Grainger')).toBeInTheDocument();

    await act(async () => {
      releaseFirst([makeVendor({ id: 'v-3', name: 'Globe Gear' })]);
      await Promise.resolve();
    });
    expect(screen.queryByText('Globe Gear')).not.toBeInTheDocument();
    expect(screen.getByText('Grainger')).toBeInTheDocument();
  });
});

describe('VendorsPage — vendors the list is not showing', () => {
  const galls = makeVendor();
  const old = makeVendor({ id: 'v-2', name: 'Galls Inc.', is_active: false, open_reorder_count: 2 });

  beforeEach(() => {
    mockGetVendors.mockReset();
    mockGetVendors.mockImplementation(({ search, active_only }: { search?: string; active_only?: boolean }) =>
      Promise.resolve(
        [galls, old].filter((v) => (!active_only || v.is_active) && v.name.toLowerCase().includes(search ?? ''))
      )
    );
    mockGetUnlinkedVendorNames.mockReset();
    mockGetUnlinkedVendorNames.mockResolvedValue([]);
    mockCreateVendor.mockReset();
    mockAttachVendorName.mockReset();
    mockToastError.mockReset();
    mockCheckPermission.mockReset();
    mockCheckPermission.mockReturnValue(true);
  });

  it('offers an inactive duplicate to merge, and keeps the tiles during a search', async () => {
    const user = userEvent.setup();
    renderWithRouter(<VendorsPage />);
    await user.click(await screen.findByRole('button', { name: 'Merge a duplicate into Galls' }));
    expect(await screen.findByRole('option', { name: 'Galls Inc. (inactive)' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Cancel' }));

    await user.type(screen.getByLabelText('Search vendors'), 'zzz');
    await screen.findByText(/No vendors match/);
    // 1 active vendor, 1 preferred, 1 + 2 open reorders.
    expect(screen.getByText('3')).toBeInTheDocument();
    expect(screen.getAllByText('1')).toHaveLength(2);
  });

  it('says every vendor is inactive rather than that there are none', async () => {
    mockGetVendors.mockImplementation(({ active_only }: { active_only?: boolean }) =>
      Promise.resolve(active_only ? [] : [old])
    );
    renderWithRouter(<VendorsPage />);
    expect(await screen.findByText('No active vendors')).toBeInTheDocument();
    expect(screen.queryByText('No vendors yet')).not.toBeInTheDocument();
  });

  it('leaves an added vendor ready to attach when linking its items fails', async () => {
    mockGetUnlinkedVendorNames.mockResolvedValue([{ name: 'Grainger', item_count: 2, reorder_count: 0 }]);
    const added = makeVendor({ id: 'v-new', name: 'Grainger' });
    mockCreateVendor.mockImplementation(() => {
      mockGetVendors.mockResolvedValue([galls, added]);
      return Promise.resolve(added);
    });
    mockAttachVendorName.mockRejectedValue(new Error('offline'));
    const user = userEvent.setup();
    renderWithRouter(<VendorsPage />);
    await user.click(await screen.findByRole('button', { name: /Review and attach/ }));
    await user.click(await screen.findByRole('button', { name: 'Add as vendor' }));

    await waitFor(() =>
      expect(mockToastError).toHaveBeenCalledWith(expect.stringContaining('Grainger was added as a vendor'))
    );
    await waitFor(() => expect(screen.getByLabelText('Attach Grainger to an existing vendor')).toHaveValue('v-new'));
    expect(screen.getByRole('button', { name: 'Attach' })).toBeEnabled();
  });
});
