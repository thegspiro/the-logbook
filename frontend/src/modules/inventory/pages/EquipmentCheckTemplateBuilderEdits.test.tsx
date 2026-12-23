/* eslint-disable testing-library/no-node-access */
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ConfirmProvider } from '../../../contexts/ConfirmContext';

const api = vi.hoisted(() => ({
  getEquipmentCheckTemplate: vi.fn(),
  updateCheckItem: vi.fn(),
  addCheckItem: vi.fn(),
  addCheckItemsBulk: vi.fn(),
  deleteCheckItem: vi.fn(),
  deleteCheckItemsBulk: vi.fn(),
  reorderItems: vi.fn(),
  replaceCompartments: vi.fn(),
  addCompartment: vi.fn(),
  updateCompartment: vi.fn(),
  updateEquipmentCheckTemplate: vi.fn(),
  getCsvSampleUrl: () => '/sample.csv',
}));
const getApparatusOptions = vi.hoisted(() => vi.fn());
const toast = vi.hoisted(() => Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }));

vi.mock('react-hot-toast', () => ({ default: toast }));
vi.mock('@/modules/scheduling', () => ({ schedulingService: { getApparatusOptions } }));
vi.mock('@/modules/inventory/services/equipmentCheckApi', () => ({ equipmentCheckService: api }));
vi.mock('@/stores/authStore', () => ({
  useAuthStore: (selector?: (state: { checkPermission: () => boolean }) => unknown) => {
    const state = { checkPermission: () => false };
    return selector ? selector(state) : state;
  },
}));

import EquipmentCheckTemplateBuilder from './EquipmentCheckTemplateBuilder';

const item = (id: string, name: string, extra: Record<string, unknown> = {}) => ({
  id,
  name,
  compartmentId: 'cab',
  sortOrder: 0,
  checkType: 'function',
  isRequired: true,
  hasExpiration: false,
  expirationWarningDays: 30,
  ...extra,
});
const location = (id: string, name: string, items: unknown[] = [], extra: Record<string, unknown> = {}) => ({
  id,
  name,
  templateId: 't1',
  sortOrder: 0,
  containerType: 'compartment',
  items,
  ...extra,
});
const checklist = (compartments: unknown[], extra: Record<string, unknown> = {}) => ({
  id: 't1',
  organizationId: 'org-1',
  name: 'Engine check',
  checkTiming: 'start_of_shift',
  templateType: 'equipment',
  isActive: false,
  sortOrder: 0,
  compartments,
  ...extra,
});

const threeItems = () => [item('radio', 'Radio'), item('lamp', 'Lamp'), item('axe', 'Axe')];

const setWidth = (width: number) =>
  vi.mocked(window.matchMedia).mockImplementation((query: string) => {
    const min = /min-width:\s*(\d+)px/.exec(query);
    return {
      matches: min ? width >= Number(min[1]) : false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    };
  });

const open = (path = '/templates/t1') =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <ConfirmProvider>
        <Routes>
          <Route path="/templates/new" element={<EquipmentCheckTemplateBuilder />} />
          <Route path="/templates/:templateId" element={<EquipmentCheckTemplateBuilder />} />
        </Routes>
      </ConfirmProvider>
    </MemoryRouter>
  );

const answer = async (label: string) =>
  userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: label }));

const importFile = async (accept: string, content: string, type: string) => {
  const input = [...document.querySelectorAll<HTMLInputElement>('input[type="file"]')].find((el) =>
    el.accept.includes(accept)
  );
  if (!input) throw new Error(`no ${accept} file input`);
  fireEvent.change(input, { target: { files: [new File([content], `import.${accept}`, { type })] } });
  // The file is read on a timer of the browser's own.
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
};

const itemNames = () => screen.getAllByLabelText(/^Item name/).map((el) => (el as HTMLInputElement).value);

beforeEach(() => {
  for (const mock of Object.values(api)) if ('mockReset' in mock) mock.mockReset();
  toast.mockReset();
  toast.success.mockReset();
  toast.error.mockReset();
  getApparatusOptions.mockReset();
  getApparatusOptions.mockResolvedValue({ source: 'default', options: [] });
  api.updateCheckItem.mockResolvedValue({});
  api.updateCompartment.mockResolvedValue({});
  api.updateEquipmentCheckTemplate.mockResolvedValue({});
  api.getEquipmentCheckTemplate.mockResolvedValue(checklist([location('cab', 'Cab', threeItems())]));
  setWidth(1440);
});

describe('checklist builder: selection', () => {
  it('keeps the ticks on their items when another row is deleted', async () => {
    api.deleteCheckItem.mockResolvedValue(undefined);
    api.deleteCheckItemsBulk.mockResolvedValue({ deletedItemIds: ['lamp'], replayed: false });
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'Lamp selection checkbox' }));

    const menu = screen.getByLabelText('Actions for Radio').closest('details');
    fireEvent.click(within(menu as HTMLElement).getByRole('button', { name: 'Delete' }));
    await answer('Delete');
    await waitFor(() => expect(screen.queryByDisplayValue('Radio')).not.toBeInTheDocument());

    fireEvent.click(screen.getByRole('button', { name: 'Delete selected items' }));
    await answer('Delete 1');
    await waitFor(() => expect(api.deleteCheckItemsBulk).toHaveBeenCalledWith('cab', ['lamp'], expect.any(String)));
  });

  it('moves ticked items on a phone in the order they were in', async () => {
    setWidth(390);
    api.getEquipmentCheckTemplate.mockResolvedValue(
      checklist([location('cab', 'Cab', threeItems()), location('bag', 'Bag')])
    );
    open();
    fireEvent.click((await screen.findAllByRole('button', { name: 'Select items' }))[0] as HTMLElement);
    fireEvent.click(screen.getByRole('button', { name: 'Select Radio' }));
    fireEvent.click(screen.getByRole('button', { name: 'Select Lamp' }));
    fireEvent.change(screen.getByLabelText('Move selected items'), { target: { value: '1' } });
    await waitFor(() => expect(api.updateCheckItem).toHaveBeenCalledTimes(2));
    expect(api.updateCheckItem.mock.calls.map((call) => call[0] as string)).toEqual(['radio', 'lamp']);
  });
});

describe('checklist builder: deletes and edits in flight', () => {
  it('cancels a deleted item’s unsent edit', async () => {
    api.deleteCheckItem.mockResolvedValue(undefined);
    open();
    fireEvent.change(await screen.findByDisplayValue('Radio'), { target: { value: 'Radio 2' } });
    const menu = screen.getByLabelText('Actions for Radio 2').closest('details');
    fireEvent.click(within(menu as HTMLElement).getByRole('button', { name: 'Delete' }));
    await answer('Delete');
    await waitFor(() => expect(api.deleteCheckItem).toHaveBeenCalledWith('radio'));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 1700));
    });
    expect(api.updateCheckItem).not.toHaveBeenCalled();
  }, 10_000);

  it('keeps what was typed while a delete was being answered', async () => {
    let finish = () => {};
    api.deleteCheckItem.mockImplementation(() => new Promise<void>((resolve) => (finish = resolve)));
    open();
    await screen.findByDisplayValue('Radio');
    const menu = screen.getByLabelText('Actions for Radio').closest('details');
    fireEvent.click(within(menu as HTMLElement).getByRole('button', { name: 'Delete' }));
    await answer('Delete');
    await waitFor(() => expect(api.deleteCheckItem).toHaveBeenCalled());
    fireEvent.change(screen.getByDisplayValue('Lamp'), { target: { value: 'Hand lamp' } });
    await act(async () => {
      finish();
      await Promise.resolve();
    });
    await waitFor(() => expect(screen.queryByDisplayValue('Radio')).not.toBeInTheDocument());
    expect(screen.getByDisplayValue('Hand lamp')).toBeInTheDocument();
  });
});

describe('checklist builder: loading and saving', () => {
  it('says a checklist could not be loaded, and loads it on Try again', async () => {
    api.getEquipmentCheckTemplate.mockRejectedValueOnce(new Error('Service unavailable'));
    open();
    expect(await screen.findByRole('alert')).toHaveTextContent('This checklist could not be loaded');
    expect(screen.queryByRole('button', { name: 'Publish' })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByDisplayValue('Radio')).toBeInTheDocument();
  });

  it('does not add a new location twice when a later step of the save failed', async () => {
    // Unsaved locations on a saved checklist: an import into an empty one.
    api.getEquipmentCheckTemplate.mockResolvedValue(checklist([]));
    open();
    await screen.findByDisplayValue('Engine check');
    await importFile('json', JSON.stringify({ compartments: [{ name: 'Trunk' }, { name: 'Pump' }] }), '');
    expect(await screen.findByDisplayValue('Trunk')).toBeInTheDocument();

    api.addCompartment
      .mockResolvedValueOnce(location('new-1', 'Trunk'))
      .mockRejectedValueOnce(new Error('Connection lost'))
      .mockResolvedValueOnce(location('new-2', 'Pump'));
    await userEvent.click(screen.getByRole('button', { name: /Save draft/ }));
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    await userEvent.click(screen.getByRole('button', { name: /Save draft/ }));
    await waitFor(() => expect(api.addCompartment).toHaveBeenCalledTimes(3));
    const sent = api.addCompartment.mock.calls.map((call) => call[1] as { name: string; sort_order: number });
    expect(sent.map(({ name, sort_order }) => [name, sort_order])).toEqual([
      ['Trunk', 0],
      ['Pump', 1],
      ['Pump', 1],
    ]);
  });

  it('asks about publishing, not saving, when publishing with warnings', async () => {
    api.getEquipmentCheckTemplate.mockResolvedValue(
      checklist([location('cab', 'Cab', [item('o2', 'Oxygen', { hasExpiration: true })])])
    );
    open();
    await screen.findByDisplayValue('Oxygen');
    await userEvent.click(screen.getByRole('button', { name: 'Publish' }));
    expect(await screen.findByRole('dialog')).toHaveTextContent('Publish with warnings?');
    expect(screen.getByRole('button', { name: 'Publish anyway' })).toBeInTheDocument();
  });
});

describe('checklist builder: import', () => {
  it('restores nesting, photos, timing, positions and the required default from a JSON file', async () => {
    api.replaceCompartments.mockResolvedValue([
      location('n1', 'Rear', [], { imageUrl: 'https://example.org/rear.jpg' }),
      location('n2', 'Bag', [item('x', 'Gauze')]),
    ]);
    open();
    await screen.findByDisplayValue('Radio');
    await importFile(
      'json',
      JSON.stringify({
        name: 'Night check',
        checkTiming: 'end_of_shift',
        templateType: 'vehicle',
        apparatusType: 'engine',
        assignedPositions: ['driver'],
        compartments: [
          { name: 'Rear', imageUrl: 'https://example.org/rear.jpg' },
          { name: 'Bag', storedInside: 0, items: [{ name: 'Gauze', checkType: 'function' }] },
        ],
      }),
      'application/json'
    );
    await answer('Import');
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Imported 2 locations'));
    const sent = api.replaceCompartments.mock.calls[0]?.[1] as Array<Record<string, unknown>>;
    expect(sent[0]).toMatchObject({ image_url: 'https://example.org/rear.jpg' });
    expect((sent[1]?.items as Array<Record<string, unknown>>)[0]).toMatchObject({ is_required: true });

    api.getEquipmentCheckTemplate.mockResolvedValue(checklist([]));
    await userEvent.click(screen.getByRole('button', { name: /Save draft/ }));
    await waitFor(() =>
      expect(api.updateCompartment).toHaveBeenCalledWith('n2', expect.objectContaining({ parent_compartment_id: 'n1' }))
    );
    expect(api.updateEquipmentCheckTemplate).toHaveBeenCalledWith(
      't1',
      expect.objectContaining({
        name: 'Night check',
        check_timing: 'end_of_shift',
        template_type: 'vehicle',
        apparatus_type: 'engine',
        assigned_positions: ['driver'],
      })
    );
  });

  it('skips nameless spreadsheet rows, blanks words in number columns and reads a level minimum', async () => {
    open('/templates/new');
    await screen.findAllByRole('button', { name: /Publish/ });
    await importFile(
      'csv',
      'Compartment,Item Name,Check Type,Expected Quantity,Min Level,Level Unit\nCab,Oil,level,,5,quarts\nCab,,count,3,,\nCab,Gauze,count,a few,,\n',
      'text/csv'
    );
    const preview = await screen.findByRole('dialog', { name: 'CSV Import Preview' });
    expect(preview).toHaveTextContent('2 items');
    expect(within(preview).getByText('Level')).toBeInTheDocument();
    expect(toast.error).toHaveBeenCalledWith('1 row has no item name and will not be imported');
    expect(toast.error).toHaveBeenCalledWith('1 quantity is not a number and will be left blank');
    await userEvent.click(within(preview).getByRole('button', { name: 'Import 2 Items' }));
    expect(await screen.findByLabelText('Minimum level for Oil')).toHaveValue(5);
    expect(itemNames()).toEqual(['Oil', 'Gauze']);
  });
});

describe('checklist builder: what the screen says', () => {
  it('counts only the lines a crew answers', async () => {
    api.getEquipmentCheckTemplate.mockResolvedValue(
      checklist([
        location('cab', 'Cab', [
          item('h', 'Lights', { checkType: 'header' }),
          item('s', 'Read this first', { checkType: 'text' }),
          item('radio', 'Radio'),
        ]),
      ])
    );
    open();
    await screen.findByDisplayValue('Radio');
    expect(screen.getByText('1 item')).toBeInTheDocument();
    expect(screen.getByText('1 req')).toBeInTheDocument();
    expect(screen.getByText(/0 of 1 items linked/)).toBeInTheDocument();
  });

  it('names positions and vehicle types in words, and shows a unit of its own', async () => {
    api.getEquipmentCheckTemplate.mockResolvedValue(
      checklist(
        [location('cab', 'Cab', [item('o2', 'Oxygen', { checkType: 'level', minLevel: 5, levelUnit: 'bar' })])],
        {
          apparatusType: 'brush_truck',
          assignedPositions: ['driver'],
        }
      )
    );
    open();
    expect(await screen.findByLabelText('Level unit for Oxygen')).toHaveDisplayValue('bar');
    expect(screen.getByText('Driver/Operator')).toBeInTheDocument();
    expect(screen.getByText(/all Brush truck units/i)).toBeInTheDocument();
  });

  it('drops the chosen truck when the type no longer matches it', async () => {
    getApparatusOptions.mockResolvedValue({
      source: 'apparatus',
      options: [
        { id: 'e1', name: 'Engine 1', apparatus_type: 'engine' },
        { id: 'l1', name: 'Ladder 1', apparatus_type: 'ladder' },
      ],
    });
    api.getEquipmentCheckTemplate.mockResolvedValue(
      checklist([location('cab', 'Cab', threeItems())], { apparatusType: 'engine', apparatusId: 'e1' })
    );
    open();
    await userEvent.click(await screen.findByRole('button', { name: /Engine 1/ }));
    fireEvent.change(await screen.findByLabelText(/Where will it be used/), { target: { value: 'ladder' } });
    await userEvent.keyboard('{Escape}');
    await userEvent.click(screen.getByRole('button', { name: /Save draft/ }));
    await waitFor(() =>
      expect(api.updateEquipmentCheckTemplate).toHaveBeenCalledWith(
        't1',
        expect.objectContaining({ apparatus_type: 'ladder', apparatus_id: null })
      )
    );
  });

  it('labels every field in the item editor and refills emptied warning days', async () => {
    setWidth(390);
    api.getEquipmentCheckTemplate.mockResolvedValue(
      checklist([location('cab', 'Cab', [item('g', 'Gauze', { checkType: 'count', hasExpiration: true })])])
    );
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'Edit Gauze' }));
    const editor = within(await screen.findByRole('dialog', { name: 'Gauze' }));
    for (const label of ['Name', 'Check Type', 'Par', 'Min to Pass', 'Serial #', 'Lot #', 'Expiration Date'])
      expect(editor.getByLabelText(label)).toBeInTheDocument();
    const days = editor.getByLabelText('Warning Days');
    fireEvent.change(days, { target: { value: '' } });
    fireEvent.blur(days);
    expect(editor.getByLabelText('Warning Days')).toHaveValue(30);
  });

  it('takes a phone from Review to the line that needs attention', async () => {
    setWidth(390);
    api.getEquipmentCheckTemplate.mockResolvedValue(
      checklist([location('cab', 'Cab', [item('g', 'Gauze', { checkType: 'count' })])])
    );
    open();
    await userEvent.click(await screen.findByRole('button', { name: 'Review' }));
    expect(await screen.findByRole('dialog', { name: 'Gauze' })).toBeInTheDocument();
  });
});
