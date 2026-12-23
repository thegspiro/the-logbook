import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../../../test/utils';
import type { EquipmentKit, KitIssuePlan, KitProductOption } from '../types';

const mockGetEquipmentKits = vi.fn();
const mockGetEquipmentKit = vi.fn();
const mockGetKitProductOptions = vi.fn();
const mockGetKitIssuePlan = vi.fn();
const mockGetCategories = vi.fn();
const mockCreateEquipmentKit = vi.fn();
const mockUpdateEquipmentKit = vi.fn();
const mockIssueKitToMember = vi.fn();
const mockCheckPermission = vi.fn();

vi.mock('../../../services/api', () => ({
  inventoryService: {
    getEquipmentKits: (...a: unknown[]) => mockGetEquipmentKits(...a) as unknown,
    getEquipmentKit: (...a: unknown[]) => mockGetEquipmentKit(...a) as unknown,
    getKitProductOptions: (...a: unknown[]) => mockGetKitProductOptions(...a) as unknown,
    getKitIssuePlan: (...a: unknown[]) => mockGetKitIssuePlan(...a) as unknown,
    getCategories: (...a: unknown[]) => mockGetCategories(...a) as unknown,
    createEquipmentKit: (...a: unknown[]) => mockCreateEquipmentKit(...a) as unknown,
    updateEquipmentKit: (...a: unknown[]) => mockUpdateEquipmentKit(...a) as unknown,
    issueKitToMember: (...a: unknown[]) => mockIssueKitToMember(...a) as unknown,
  },
}));

vi.mock('../../../stores/authStore', () => ({
  useAuthStore: (selector?: (s: { checkPermission: (p: string) => boolean }) => unknown) => {
    const state = { checkPermission: (p: string) => mockCheckPermission(p) as boolean };
    return selector ? selector(state) : state;
  },
}));

// Stub the member picker (it pulls in a camera scanner) with a select button.
vi.mock('../../../components/MemberPickerModal', () => ({
  MemberPickerModal: ({
    isOpen,
    onSelect,
  }: {
    isOpen: boolean;
    onSelect: (m: { userId: string; memberName: string }) => void;
  }) =>
    isOpen ? (
      <button type="button" onClick={() => onSelect({ userId: 'u-9', memberName: 'Picked' })}>
        pick-member
      </button>
    ) : null,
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

import EquipmentKitsPage from './EquipmentKitsPage';

const makeKit = (overrides: Partial<EquipmentKit> = {}): EquipmentKit => ({
  id: 'k-1',
  organization_id: 'org-1',
  name: 'Recruit Kit',
  active: true,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
  line_items: [],
  ...overrides,
});

const jacket: KitProductOption = {
  key: 'vg:jackets',
  name: 'Blauer Jacket',
  category_id: 'cat-outer',
  category_name: 'Outerwear',
  has_sizes: true,
  variants: [
    { item_id: 'j-m', item_ids: ['j-m'], label: 'M — Red', size_label: 'M', available: 4 },
    { item_id: 'j-l', item_ids: ['j-l'], label: 'L — Red', size_label: 'L', available: 2 },
  ],
};

const makePlan = (overrides: Partial<KitIssuePlan['lines'][number]> = {}): KitIssuePlan => ({
  kit_id: 'k-1',
  user_id: 'u-9',
  lines: [
    {
      line_id: 'li-1',
      item_name: 'Blauer Jacket',
      quantity: 1,
      optional: false,
      size_selectable: true,
      issuable: true,
      member_size: 'L',
      selected_item_id: 'j-l',
      variants: jacket.variants,
      ...overrides,
    },
  ],
});

describe('EquipmentKitsPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetEquipmentKits.mockReset();
    mockGetKitProductOptions.mockReset();
    mockGetKitIssuePlan.mockReset();
    mockGetEquipmentKits.mockResolvedValue([]);
    mockGetKitProductOptions.mockResolvedValue([]);
    mockGetKitIssuePlan.mockResolvedValue({ kit_id: 'k-1', user_id: 'u-9', lines: [] });
    mockGetCategories.mockResolvedValue([]);
    mockGetEquipmentKit.mockResolvedValue(makeKit());
    mockCreateEquipmentKit.mockResolvedValue({});
    mockUpdateEquipmentKit.mockResolvedValue({});
    mockIssueKitToMember.mockResolvedValue({ message: 'ok', items_issued: 3 });
    mockCheckPermission.mockReturnValue(true);
  });

  it('shows the empty state when there are no kits', async () => {
    renderWithRouter(<EquipmentKitsPage />);
    expect(await screen.findByText(/No active kits yet/)).toBeInTheDocument();
    expect(mockGetEquipmentKits).toHaveBeenCalledWith(true);
  });

  // Was a toast behind the create-first empty state; now said in the list.
  it('reports a failed kit load in place of the list', async () => {
    mockGetEquipmentKits.mockRejectedValue(new Error('boom'));
    renderWithRouter(<EquipmentKitsPage />);
    expect(await screen.findByRole('alert')).toHaveTextContent('boom');
  });

  it('renders kit cards', async () => {
    mockGetEquipmentKits.mockResolvedValue([makeKit()]);
    renderWithRouter(<EquipmentKitsPage />);
    expect(await screen.findByText('Recruit Kit')).toBeInTheDocument();
  });

  it('reloads including inactive kits when toggled', async () => {
    renderWithRouter(<EquipmentKitsPage />);
    await screen.findByText(/No active kits yet/);
    await userEvent.click(screen.getByLabelText('Show inactive'));
    await waitFor(() => expect(mockGetEquipmentKits).toHaveBeenCalledWith(false));
  });

  it('creates a kit with a custom line item', async () => {
    mockGetEquipmentKits.mockResolvedValue([makeKit()]);
    const user = userEvent.setup();
    renderWithRouter(<EquipmentKitsPage />);
    await screen.findByText('Recruit Kit');

    await user.click(screen.getByRole('button', { name: /Add Kit/ }));
    await user.type(await screen.findByPlaceholderText('e.g. New Recruit Kit'), 'Officer Kit');
    // Named for its line, not by a placeholder that vanishes as it is typed
    // into (forms review F-8).
    await user.type(screen.getByRole('textbox', { name: 'Custom item name, line 1' }), 'Helmet');
    await user.click(screen.getByLabelText('Optional'));
    await user.click(screen.getByRole('button', { name: 'Create Kit' }));

    await waitFor(() => expect(mockCreateEquipmentKit).toHaveBeenCalledTimes(1));
    expect(mockCreateEquipmentKit.mock.calls[0]?.[0]).toMatchObject({
      name: 'Officer Kit',
      line_items: [{ item_name: 'Helmet', optional: true }],
    });
    expect(mockToastSuccess).toHaveBeenCalledWith('Kit created');
  });

  it('edits a kit (fetches full detail first)', async () => {
    mockGetEquipmentKits.mockResolvedValue([makeKit()]);
    mockGetEquipmentKit.mockResolvedValue(
      makeKit({
        line_items: [
          {
            id: 'li-1',
            kit_id: 'k-1',
            item_name: 'Helmet',
            quantity: 1,
            size_selectable: false,
            optional: false,
            sort_order: 0,
          },
        ],
      })
    );
    const user = userEvent.setup();
    renderWithRouter(<EquipmentKitsPage />);
    await screen.findByText('Recruit Kit');

    await user.click(screen.getByRole('button', { name: 'Edit Recruit Kit' }));
    await waitFor(() => expect(mockGetEquipmentKit).toHaveBeenCalledWith('k-1'));
    expect(await screen.findByText('Edit Kit')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Update Kit' }));

    await waitFor(() => expect(mockUpdateEquipmentKit).toHaveBeenCalledTimes(1));
    expect(mockUpdateEquipmentKit.mock.calls[0]?.[0]).toBe('k-1');
  });

  it('toggles a kit active state', async () => {
    mockGetEquipmentKits.mockResolvedValue([makeKit({ active: true })]);
    const user = userEvent.setup();
    renderWithRouter(<EquipmentKitsPage />);
    await screen.findByText('Recruit Kit');

    await user.click(screen.getByRole('button', { name: 'Deactivate Recruit Kit' }));
    await waitFor(() => expect(mockUpdateEquipmentKit).toHaveBeenCalledWith('k-1', { active: false }));
  });

  it('issues a kit to a selected member', async () => {
    mockGetEquipmentKits.mockResolvedValue([makeKit({ active: true })]);
    const user = userEvent.setup();
    renderWithRouter(<EquipmentKitsPage />);
    await screen.findByText('Recruit Kit');

    await user.click(screen.getByRole('button', { name: 'Issue Recruit Kit to a member' }));
    await user.click(await screen.findByRole('button', { name: 'pick-member' }));
    await user.click(await screen.findByRole('button', { name: 'Issue to Picked' }));

    await waitFor(() => expect(mockIssueKitToMember).toHaveBeenCalledWith('k-1', 'u-9', {}, []));
    expect(mockToastSuccess).toHaveBeenCalledWith('Issued 3 items from "Recruit Kit"');
  });

  // Tapping a name in the picker issued the whole kit at once, so a slip onto
  // the neighbouring row handed every item to the wrong member.
  it('names the member and waits for a confirmation before issuing a kit', async () => {
    // Shaped like the list response: an item_count and no line items.
    mockGetEquipmentKits.mockResolvedValue([
      {
        id: 'k-1',
        organization_id: 'org-1',
        name: 'Recruit Kit',
        active: true,
        created_at: '2026-01-01T00:00:00Z',
        updated_at: '2026-01-01T00:00:00Z',
        item_count: 3,
      },
    ]);
    mockGetKitIssuePlan.mockResolvedValue({
      kit_id: 'k-1',
      user_id: 'u-9',
      lines: ['Helmet', 'Gloves', 'Hood'].map((name, i) => ({
        line_id: `li-${i}`,
        item_name: name,
        quantity: 1,
        optional: false,
        size_selectable: false,
        // The hood names no catalog item, so it is not one of the items issued.
        issuable: name !== 'Hood',
        selected_item_id: `it-${i}`,
        variants: [],
      })),
    });
    const user = userEvent.setup();
    renderWithRouter(<EquipmentKitsPage />);
    await screen.findByText('Recruit Kit');

    await user.click(screen.getByRole('button', { name: 'Issue Recruit Kit to a member' }));
    await user.click(await screen.findByRole('button', { name: 'pick-member' }));

    const dialog = await screen.findByRole('dialog', { name: 'Issue Recruit Kit?' });
    expect(dialog).toHaveTextContent(/Issue 2 items from "Recruit Kit" to Picked\./);
    await user.click(screen.getByRole('button', { name: "Don't issue" }));

    expect(mockIssueKitToMember).not.toHaveBeenCalled();
  });

  it('names the fields of each line item', async () => {
    const user = userEvent.setup();
    renderWithRouter(<EquipmentKitsPage />);
    await screen.findByText(/No active kits yet/);

    await user.click(screen.getAllByRole('button', { name: /Add Kit/ })[0] ?? document.body);
    const dialog = await screen.findByRole('dialog', { name: 'Add Equipment Kit' });

    expect(within(dialog).getByRole('combobox', { name: 'Item' })).toBeInTheDocument();
    expect(within(dialog).getByRole('combobox', { name: 'Category' })).toBeInTheDocument();
    expect(within(dialog).getByRole('spinbutton', { name: 'Qty' })).toHaveValue(1);
  });

  // A kit is a template issued to many members, so a line names a product and
  // its size is settled per member, not picked once when the kit is built.
  it('adds a sized product without picking a size', async () => {
    mockGetKitProductOptions.mockResolvedValue([jacket]);
    const user = userEvent.setup();
    renderWithRouter(<EquipmentKitsPage />);
    await screen.findByText(/No active kits yet/);

    await user.click(screen.getAllByRole('button', { name: /Add Kit/ })[0] ?? document.body);
    const dialog = await screen.findByRole('dialog', { name: 'Add Equipment Kit' });
    await user.type(within(dialog).getByPlaceholderText('e.g. New Recruit Kit'), 'Recruit Kit');
    const itemSelect = within(dialog).getByRole('combobox', { name: 'Item' });
    // One option per product, not one per size.
    expect(
      within(itemSelect)
        .getAllByRole('option')
        .map((o) => o.textContent)
    ).toEqual(['Select or type custom...', 'Blauer Jacket']);
    await user.selectOptions(itemSelect, 'vg:jackets');
    expect(within(dialog).getByRole('combobox', { name: 'Size' })).toHaveValue('__member__');
    await user.click(screen.getByRole('button', { name: 'Create Kit' }));

    await waitFor(() => expect(mockCreateEquipmentKit).toHaveBeenCalledTimes(1));
    expect(mockCreateEquipmentKit.mock.calls[0]?.[0]).toMatchObject({
      line_items: [{ item_id: 'j-m', item_name: 'Blauer Jacket', category_id: 'cat-outer', size_selectable: true }],
    });
  });

  it('lets a line be pinned to one size', async () => {
    mockGetKitProductOptions.mockResolvedValue([jacket]);
    const user = userEvent.setup();
    renderWithRouter(<EquipmentKitsPage />);
    await screen.findByText(/No active kits yet/);

    await user.click(screen.getAllByRole('button', { name: /Add Kit/ })[0] ?? document.body);
    const dialog = await screen.findByRole('dialog', { name: 'Add Equipment Kit' });
    await user.type(within(dialog).getByPlaceholderText('e.g. New Recruit Kit'), 'Recruit Kit');
    await user.selectOptions(within(dialog).getByRole('combobox', { name: 'Item' }), 'vg:jackets');
    await user.selectOptions(within(dialog).getByRole('combobox', { name: 'Size' }), 'j-l');
    await user.click(screen.getByRole('button', { name: 'Create Kit' }));

    await waitFor(() => expect(mockCreateEquipmentKit).toHaveBeenCalledTimes(1));
    expect(mockCreateEquipmentKit.mock.calls[0]?.[0]).toMatchObject({
      line_items: [{ item_id: 'j-l', item_name: 'Blauer Jacket — L — Red', size_selectable: false }],
    });
  });

  it("issues the member's size, or the size the quartermaster changes it to", async () => {
    mockGetEquipmentKits.mockResolvedValue([makeKit({ active: true })]);
    mockGetKitIssuePlan.mockResolvedValue(makePlan());
    const user = userEvent.setup();
    renderWithRouter(<EquipmentKitsPage />);
    await screen.findByText('Recruit Kit');

    await user.click(screen.getByRole('button', { name: 'Issue Recruit Kit to a member' }));
    await user.click(await screen.findByRole('button', { name: 'pick-member' }));

    await waitFor(() => expect(mockGetKitIssuePlan).toHaveBeenCalledWith('k-1', 'u-9'));
    const dialog = await screen.findByRole('dialog', { name: 'Issue Recruit Kit?' });
    const size = within(dialog).getByRole('combobox', { name: 'Size for Blauer Jacket' });
    expect(size).toHaveValue('j-l');
    expect(dialog).toHaveTextContent("Member's size: L");

    await user.selectOptions(size, 'j-m');
    await user.click(within(dialog).getByRole('button', { name: 'Issue to Picked' }));

    await waitFor(() => expect(mockIssueKitToMember).toHaveBeenCalledWith('k-1', 'u-9', { 'li-1': 'j-m' }, []));
  });

  it('asks for a size when the member has none on file', async () => {
    mockGetEquipmentKits.mockResolvedValue([makeKit({ active: true })]);
    mockGetKitIssuePlan.mockResolvedValue(makePlan({ member_size: null, selected_item_id: null }));
    const user = userEvent.setup();
    renderWithRouter(<EquipmentKitsPage />);
    await screen.findByText('Recruit Kit');

    await user.click(screen.getByRole('button', { name: 'Issue Recruit Kit to a member' }));
    await user.click(await screen.findByRole('button', { name: 'pick-member' }));

    const dialog = await screen.findByRole('dialog', { name: 'Issue Recruit Kit?' });
    expect(dialog).toHaveTextContent('No size on file for this member');
    const issue = within(dialog).getByRole('button', { name: 'Issue to Picked' });
    expect(issue).toBeDisabled();

    await user.selectOptions(within(dialog).getByRole('combobox', { name: 'Size for Blauer Jacket' }), 'j-m');
    expect(issue).toBeEnabled();
  });

  it('waits for an item to be picked for a required line that names none', async () => {
    mockGetEquipmentKits.mockResolvedValue([makeKit({ active: true })]);
    mockGetKitProductOptions.mockResolvedValue([
      jacket,
      { ...jacket, key: 'vg:boots', name: 'Station Boot', category_id: 'cat-boots', variants: [] },
    ]);
    const unlinked = {
      issuable: false,
      size_selectable: false,
      selected_item_id: null,
      variants: [],
      category_id: 'cat-outer',
    };
    const required = makePlan({ ...unlinked, item_name: 'Any jacket' });
    const optional = makePlan({ ...unlinked, line_id: 'li-2', item_name: 'Any spare', optional: true });
    mockGetKitIssuePlan.mockResolvedValue({ ...required, lines: [...required.lines, ...optional.lines] });
    const user = userEvent.setup();
    renderWithRouter(<EquipmentKitsPage />);
    await screen.findByText('Recruit Kit');

    await user.click(screen.getByRole('button', { name: 'Issue Recruit Kit to a member' }));
    await user.click(await screen.findByRole('button', { name: 'pick-member' }));

    const dialog = await screen.findByRole('dialog', { name: 'Issue Recruit Kit?' });
    const issue = within(dialog).getByRole('button', { name: 'Issue to Picked' });
    expect(issue).toBeDisabled();
    // Only the line's own category is offered.
    expect(within(dialog).queryByText(/Station Boot/)).not.toBeInTheDocument();

    await user.selectOptions(within(dialog).getByRole('combobox', { name: 'Item for Any jacket' }), 'j-l');
    await user.click(issue);

    await waitFor(() => expect(mockIssueKitToMember).toHaveBeenCalledWith('k-1', 'u-9', { 'li-1': 'j-l' }, []));
  });

  it('lets an optional line with no size on file be left out', async () => {
    mockGetEquipmentKits.mockResolvedValue([makeKit({ active: true })]);
    mockGetKitIssuePlan.mockResolvedValue(makePlan({ optional: true, member_size: null, selected_item_id: null }));
    mockIssueKitToMember.mockResolvedValue({ message: 'ok', items_issued: 2, lines_left_out: ['Gloves'] });
    const user = userEvent.setup();
    renderWithRouter(<EquipmentKitsPage />);
    await user.click(await screen.findByRole('button', { name: 'Issue Recruit Kit to a member' }));
    await user.click(await screen.findByRole('button', { name: 'pick-member' }));

    const dialog = await screen.findByRole('dialog', { name: 'Issue Recruit Kit?' });
    const issue = within(dialog).getByRole('button', { name: 'Issue to Picked' });
    expect(issue).toBeDisabled();
    await user.click(within(dialog).getByRole('checkbox', { name: 'Leave this item out: Blauer Jacket' }));
    expect(dialog).toHaveTextContent('Issue 0 items');
    await user.click(issue);

    await waitFor(() => expect(mockIssueKitToMember).toHaveBeenCalledWith('k-1', 'u-9', {}, ['li-1']));
    // An optional line the server could not issue is named, not passed over.
    expect(mockToastError).toHaveBeenCalledWith('Not issued: Gloves');
  });

  it('hides management actions without the manage permission', async () => {
    mockCheckPermission.mockReturnValue(false);
    mockGetEquipmentKits.mockResolvedValue([makeKit()]);
    renderWithRouter(<EquipmentKitsPage />);
    await screen.findByText('Recruit Kit');

    expect(screen.queryByRole('button', { name: /Add Kit/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit Recruit Kit' })).not.toBeInTheDocument();
  });
});

describe('EquipmentKitsPage add dialog validation', () => {
  beforeEach(() => {
    mockGetEquipmentKits.mockReset();
    mockGetKitProductOptions.mockReset();
    mockGetCategories.mockReset();
    mockCreateEquipmentKit.mockReset();
    mockCheckPermission.mockReset();
    mockToastError.mockReset();
    mockGetEquipmentKits.mockResolvedValue([makeKit()]);
    mockGetKitProductOptions.mockResolvedValue([]);
    mockGetCategories.mockResolvedValue([]);
    mockCreateEquipmentKit.mockResolvedValue({});
    mockCheckPermission.mockReturnValue(true);
  });

  const openAdd = async () => {
    const user = userEvent.setup();
    renderWithRouter(<EquipmentKitsPage />);
    await screen.findByText('Recruit Kit');
    await user.click(screen.getByRole('button', { name: /Add Kit/ }));
    await screen.findByText('Add Equipment Kit');
    return user;
  };

  it('names the missing name under its field and sends nothing', async () => {
    const user = await openAdd();
    await user.click(screen.getByRole('button', { name: 'Create Kit' }));
    const name = screen.getByRole('textbox', { name: 'Name' });
    expect(name).toHaveAttribute('aria-invalid', 'true');
    expect(name).toHaveAccessibleDescription('Enter a name for the kit.');
    expect(name).toHaveFocus();
    expect(screen.getByRole('group', { name: 'Line Items' })).toHaveAccessibleDescription(
      'Add at least one item to the kit.'
    );
    expect(mockCreateEquipmentKit).not.toHaveBeenCalled();
    expect(mockToastError).not.toHaveBeenCalled();
  });

  it.each(['0', '2.5', ''])('refuses a quantity of "%s" instead of saving another number', async (typed) => {
    const user = await openAdd();
    await user.type(screen.getByRole('textbox', { name: 'Name' }), 'Officer Kit');
    await user.type(screen.getByRole('textbox', { name: 'Custom item name, line 1' }), 'Bugle');
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Qty' }), { target: { value: typed } });
    await user.click(screen.getByRole('button', { name: 'Create Kit' }));

    expect(screen.getByRole('group', { name: 'Line Items' })).toHaveAccessibleDescription(
      'Line 1: enter a quantity of 1 or more, as a whole number.'
    );
    expect(mockCreateEquipmentKit).not.toHaveBeenCalled();
  });

  it('does not drop a line that was started but names no item', async () => {
    const user = await openAdd();
    await user.type(screen.getByRole('textbox', { name: 'Name' }), 'Officer Kit');
    await user.type(screen.getByRole('textbox', { name: 'Custom item name, line 1' }), 'Bugle');
    await user.click(screen.getByRole('button', { name: /Add Item/ }));
    fireEvent.change(screen.getAllByRole('spinbutton', { name: 'Qty' })[1] ?? document.body, {
      target: { value: '3' },
    });
    await user.click(screen.getByRole('button', { name: 'Create Kit' }));

    expect(screen.getByRole('group', { name: 'Line Items' })).toHaveAccessibleDescription(/Line 2 has no item/);
    expect(mockCreateEquipmentKit).not.toHaveBeenCalled();
  });

  it('says the item list did not load', async () => {
    mockGetKitProductOptions.mockRejectedValue(new Error('boom'));
    await openAdd();
    expect(await screen.findByText('The list of items could not be loaded.')).toBeInTheDocument();
  });

  it('names a kit with no items under the line items and focuses them', async () => {
    const user = await openAdd();
    await user.type(screen.getByRole('textbox', { name: 'Name' }), 'Officer Kit');
    await user.click(screen.getByRole('button', { name: 'Create Kit' }));
    const group = screen.getByRole('group', { name: 'Line Items' });
    expect(group).toHaveAccessibleDescription('Add at least one item to the kit.');
    expect(group).toHaveFocus();
    expect(mockCreateEquipmentKit).not.toHaveBeenCalled();
    expect(mockToastError).not.toHaveBeenCalled();
  });

  it('puts a 422 on the field it names', async () => {
    mockCreateEquipmentKit.mockRejectedValue({
      response: { status: 422, data: { detail: [{ field: 'name', message: 'Value is too long.' }] } },
    });
    const user = await openAdd();
    await user.type(screen.getByRole('textbox', { name: 'Name' }), 'Officer Kit');
    await user.type(screen.getByPlaceholderText('Custom item name'), 'Helmet');
    await user.click(screen.getByRole('button', { name: 'Create Kit' }));
    expect(await screen.findByRole('textbox', { name: 'Name', description: 'Value is too long.' })).toHaveFocus();
  });

  it('shows a server failure inside the dialog, not as a toast', async () => {
    mockCreateEquipmentKit.mockRejectedValue(new Error('Database unavailable'));
    const user = await openAdd();
    await user.type(screen.getByRole('textbox', { name: 'Name' }), 'Officer Kit');
    await user.type(screen.getByPlaceholderText('Custom item name'), 'Helmet');
    await user.click(screen.getByRole('button', { name: 'Create Kit' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Database unavailable');
    expect(mockToastError).not.toHaveBeenCalled();
    expect(screen.getByText('Add Equipment Kit')).toBeInTheDocument();
  });
});

describe('EquipmentKitsPage dialog: edits and discarding', () => {
  beforeEach(() => {
    mockGetEquipmentKits.mockReset();
    mockGetKitProductOptions.mockReset();
    mockGetCategories.mockReset();
    mockGetEquipmentKit.mockReset();
    mockUpdateEquipmentKit.mockReset();
    mockCheckPermission.mockReset();
    mockToastSuccess.mockReset();
    mockGetEquipmentKits.mockResolvedValue([makeKit()]);
    mockGetKitProductOptions.mockResolvedValue([]);
    mockGetCategories.mockResolvedValue([]);
    mockGetEquipmentKit.mockResolvedValue(
      makeKit({
        line_items: [
          {
            id: 'li-1',
            kit_id: 'k-1',
            item_name: 'Helmet',
            quantity: 1,
            size_selectable: false,
            optional: false,
            sort_order: 0,
          },
        ],
      })
    );
    mockCheckPermission.mockReturnValue(true);
  });

  it('saves the name of an edit whose line items are refused, keeping the stored lines', async () => {
    mockUpdateEquipmentKit
      .mockRejectedValueOnce({
        response: {
          status: 422,
          data: { detail: [{ field: 'line_items', message: 'List should have at most 100 items' }] },
        },
      })
      .mockResolvedValueOnce({});
    const user = userEvent.setup();
    renderWithRouter(<EquipmentKitsPage />);
    await screen.findByText('Recruit Kit');
    await user.click(screen.getByRole('button', { name: 'Edit Recruit Kit' }));
    const name = await screen.findByRole('textbox', { name: 'Name' });
    await user.type(name, ' 2027');
    await user.click(screen.getByRole('button', { name: 'Update Kit' }));

    await waitFor(() => expect(mockUpdateEquipmentKit).toHaveBeenCalledTimes(2));
    expect(mockUpdateEquipmentKit.mock.calls[1]?.[1]).not.toHaveProperty('line_items');
    expect(mockUpdateEquipmentKit.mock.calls[1]?.[1]).toMatchObject({ name: 'Recruit Kit 2027' });
    expect(screen.getByRole('alert')).toHaveTextContent('Kit saved, except line items.');
    expect(mockToastSuccess).not.toHaveBeenCalled();
  });

  it('asks before Cancel discards an edit', async () => {
    const user = userEvent.setup();
    renderWithRouter(<EquipmentKitsPage />);
    await screen.findByText('Recruit Kit');
    await user.click(screen.getByRole('button', { name: 'Edit Recruit Kit' }));
    await user.type(await screen.findByRole('textbox', { name: 'Name' }), ' 2027');
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    await user.click(await screen.findByRole('button', { name: 'Keep editing' }));
    expect(screen.getByRole('textbox', { name: 'Name' })).toHaveValue('Recruit Kit 2027');
  });
});

describe('EquipmentKitsPage — a failed load', () => {
  beforeEach(() => {
    mockGetKitProductOptions.mockReset();
    mockGetKitProductOptions.mockResolvedValue([]);
    mockCheckPermission.mockReset();
    mockCheckPermission.mockReturnValue(true);
    mockGetEquipmentKits.mockReset();
    mockGetEquipmentKits.mockResolvedValue([]);
    mockGetCategories.mockReset();
    mockGetCategories.mockResolvedValue([]);
  });

  it('says the kits failed to load instead of offering to add one, and retries', async () => {
    mockGetEquipmentKits.mockRejectedValueOnce(new Error('boom'));
    const user = userEvent.setup();
    renderWithRouter(<EquipmentKitsPage />);

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('boom');
    expect(screen.queryByText(/No active kits yet/)).not.toBeInTheDocument();
    await user.click(within(alert).getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText(/No active kits yet/)).toBeInTheDocument();
  });
});
