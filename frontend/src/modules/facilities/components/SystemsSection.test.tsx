import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithRouter } from '../../../test/utils';

const getSystems = vi.fn();
const createSystem = vi.fn();
const updateSystem = vi.fn();
const deleteSystem = vi.fn();

vi.mock('../../../services/api', () => ({
  facilitiesService: {
    getSystems: (...args: unknown[]) => getSystems(...args) as unknown,
    createSystem: (...args: unknown[]) => createSystem(...args) as unknown,
    updateSystem: (...args: unknown[]) => updateSystem(...args) as unknown,
    deleteSystem: (...args: unknown[]) => deleteSystem(...args) as unknown,
  },
}));

import SystemsSection from './SystemsSection';

const hvac = {
  id: 'sys-1',
  facilityId: 'facility-1',
  name: 'Main HVAC Unit',
  systemType: 'hvac',
  condition: 'good',
  description: 'Rooftop unit',
  manufacturer: 'Carrier',
  modelNumber: 'CX-200',
  serialNumber: 'SN-4471',
  installDate: '2020-05-01',
  warrantyExpiration: '2030-05-01',
  testFrequencyDays: 90,
  notes: 'Filter changed quarterly',
  createdAt: '2026-08-16T00:00:00Z',
  updatedAt: '2026-08-16T00:00:00Z',
};

function renderSection() {
  return renderWithRouter(<SystemsSection facilityId="facility-1" canCreate canEdit canDelete />);
}

describe('SystemsSection save payload', () => {
  beforeEach(() => {
    getSystems.mockReset();
    createSystem.mockReset();
    updateSystem.mockReset();
    getSystems.mockResolvedValue([hvac]);
    createSystem.mockResolvedValue(hvac);
    updateSystem.mockResolvedValue(hvac);
  });

  it('sends null for every field emptied on edit, so the clear persists', async () => {
    const user = userEvent.setup();
    renderSection();
    await user.click(await screen.findByRole('button', { name: 'Edit Main HVAC Unit' }));

    for (const value of [
      'Carrier',
      'CX-200',
      'SN-4471',
      '2020-05-01',
      '2030-05-01',
      '90',
      'Filter changed quarterly',
    ]) {
      await user.clear(screen.getByDisplayValue(value));
    }
    await user.click(screen.getByRole('button', { name: /Save Changes/ }));

    await waitFor(() => expect(updateSystem).toHaveBeenCalledTimes(1));
    expect(updateSystem).toHaveBeenCalledWith('sys-1', {
      facility_id: 'facility-1',
      name: 'Main HVAC Unit',
      system_type: 'hvac',
      condition: 'good',
      // No input for description on this form; the stored value is carried.
      description: 'Rooftop unit',
      manufacturer: null,
      model_number: null,
      serial_number: null,
      install_date: null,
      warranty_expiration: null,
      notes: null,
      test_frequency_days: null,
    });
  });

  it('still omits blank fields on create', async () => {
    const user = userEvent.setup();
    renderSection();
    await screen.findByText('Main HVAC Unit');
    await user.click(screen.getByRole('button', { name: /Add System/ }));
    await user.type(screen.getByPlaceholderText('e.g., Main HVAC Unit'), 'Fire Alarm Panel');
    await user.click(screen.getByRole('button', { name: /Save System/ }));

    await waitFor(() => expect(createSystem).toHaveBeenCalledTimes(1));
    const payload: unknown = createSystem.mock.calls[0]?.[0];
    expect(JSON.parse(JSON.stringify(payload))).toEqual({
      facility_id: 'facility-1',
      name: 'Fire Alarm Panel',
      system_type: 'other',
      condition: 'good',
    });
  });
});

describe('SystemsSection test frequency', () => {
  beforeEach(() => {
    getSystems.mockReset();
    getSystems.mockResolvedValue([hvac]);
  });

  // It said "Enter the next test date yourself", and the form has no such field.
  it('says the number schedules nothing, and points at no field the form lacks', async () => {
    const user = userEvent.setup();
    renderSection();
    await screen.findByText('Main HVAC Unit');
    await user.click(screen.getByRole('button', { name: /Add System/ }));

    expect(screen.getByLabelText('Test Frequency (days)')).toHaveAccessibleDescription(
      'For reference only. No test is scheduled from this.'
    );
  });
});

describe('SystemsSection removing a system', () => {
  // The endpoint archives; the dialog used to promise a permanent delete.
  beforeEach(() => {
    getSystems.mockReset();
    deleteSystem.mockReset();
    getSystems.mockResolvedValue([hvac]);
    deleteSystem.mockResolvedValue(undefined);
  });

  it('calls it archiving, and says the record is kept', async () => {
    const user = userEvent.setup();
    renderSection();
    await user.click(await screen.findByRole('button', { name: 'Archive Main HVAC Unit' }));

    expect(
      await screen.findByText(
        /Archive "Main HVAC Unit"\? It leaves this facility's systems list, but its record and history are kept\./
      )
    ).toBeInTheDocument();
    expect(screen.queryByText(/cannot be undone/)).not.toBeInTheDocument();
    expect(deleteSystem).not.toHaveBeenCalled();
  });

  it('archives once confirmed', async () => {
    const user = userEvent.setup();
    renderSection();
    await user.click(await screen.findByRole('button', { name: 'Archive Main HVAC Unit' }));
    await user.click(await screen.findByRole('button', { name: 'Archive' }));

    await waitFor(() => expect(deleteSystem).toHaveBeenCalledWith('sys-1'));
  });
});

describe('SystemsSection refusals and discarding', () => {
  beforeEach(() => {
    getSystems.mockReset();
    createSystem.mockReset();
    updateSystem.mockReset();
    getSystems.mockResolvedValue([hvac]);
  });

  it('names a missing name on its field and adds nothing', async () => {
    const user = userEvent.setup();
    renderSection();
    await screen.findByText('Main HVAC Unit');
    await user.click(screen.getByRole('button', { name: /Add System/ }));
    await user.click(screen.getByRole('button', { name: /Save System/ }));

    expect(screen.getByRole('textbox', { name: /^Name/ })).toHaveAccessibleDescription('Enter a name for the system.');
    expect(createSystem).not.toHaveBeenCalled();
  });

  it('puts a 422 on the field it names', async () => {
    createSystem.mockRejectedValueOnce({
      response: { status: 422, data: { detail: [{ field: 'serial_number', message: 'Value is too long.' }] } },
    });
    const user = userEvent.setup();
    renderSection();
    await screen.findByText('Main HVAC Unit');
    await user.click(screen.getByRole('button', { name: /Add System/ }));
    await user.type(screen.getByPlaceholderText('e.g., Main HVAC Unit'), 'Panel');
    await user.click(screen.getByRole('button', { name: /Save System/ }));

    await waitFor(() =>
      expect(screen.getByRole('textbox', { name: /^Serial Number/ })).toHaveAccessibleDescription(/Value is too long\./)
    );
  });

  it('saves the rest of an edit and keeps a refused field flagged, open', async () => {
    updateSystem
      .mockRejectedValueOnce({
        response: { status: 422, data: { detail: [{ field: 'manufacturer', message: 'Value is too long.' }] } },
      })
      .mockResolvedValueOnce(hvac);
    const user = userEvent.setup();
    renderSection();
    await user.click(await screen.findByRole('button', { name: 'Edit Main HVAC Unit' }));
    await user.click(screen.getByRole('button', { name: /Save Changes/ }));

    await waitFor(() => expect(updateSystem).toHaveBeenCalledTimes(2));
    expect(updateSystem.mock.calls[1]?.[1]).not.toHaveProperty('manufacturer');
    expect(updateSystem.mock.calls[1]?.[1]).toMatchObject({ name: 'Main HVAC Unit' });
    expect(screen.getByRole('alert')).toHaveTextContent('System saved, except manufacturer.');
    expect(screen.getByRole('textbox', { name: /^Manufacturer/ })).toHaveAccessibleDescription(/Value is too long\./);
  });

  it('asks before Cancel discards a typed name', async () => {
    const user = userEvent.setup();
    renderSection();
    await screen.findByText('Main HVAC Unit');
    await user.click(screen.getByRole('button', { name: /Add System/ }));
    await user.type(screen.getByPlaceholderText('e.g., Main HVAC Unit'), 'Panel');
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    await user.click(await screen.findByRole('button', { name: 'Keep editing' }));
    expect(screen.getByPlaceholderText('e.g., Main HVAC Unit')).toHaveValue('Panel');
  });

  it('asks before Add System discards a half-typed system', async () => {
    const user = userEvent.setup();
    renderSection();
    await screen.findByText('Main HVAC Unit');
    await user.click(screen.getByRole('button', { name: /Add System/ }));
    await user.type(screen.getByPlaceholderText('e.g., Main HVAC Unit'), 'Panel');
    await user.click(screen.getByRole('button', { name: /Add System/ }));
    await user.click(await screen.findByRole('button', { name: 'Keep editing' }));
    expect(screen.getByPlaceholderText('e.g., Main HVAC Unit')).toHaveValue('Panel');
  });

  it('asks before Edit replaces a half-typed system, and opens the record once discarded', async () => {
    const user = userEvent.setup();
    renderSection();
    await screen.findByText('Main HVAC Unit');
    await user.click(screen.getByRole('button', { name: /Add System/ }));
    await user.type(screen.getByPlaceholderText('e.g., Main HVAC Unit'), 'Panel');
    await user.click(screen.getByRole('button', { name: 'Edit Main HVAC Unit' }));
    await user.click(await screen.findByRole('button', { name: 'Keep editing' }));
    expect(screen.getByPlaceholderText('e.g., Main HVAC Unit')).toHaveValue('Panel');

    await user.click(screen.getByRole('button', { name: 'Edit Main HVAC Unit' }));
    await user.click(await screen.findByRole('button', { name: 'Discard changes' }));
    expect(screen.getByPlaceholderText('e.g., Main HVAC Unit')).toHaveValue('Main HVAC Unit');
  });

  it('gives the row icon buttons a phone-sized touch target', async () => {
    renderSection();
    expect(await screen.findByRole('button', { name: 'Edit Main HVAC Unit' })).toHaveClass('touch-target-phone');
    expect(screen.getByRole('button', { name: 'Archive Main HVAC Unit' })).toHaveClass('touch-target-phone');
  });
});

describe('SystemsSection when the load fails', () => {
  beforeEach(() => {
    getSystems.mockReset();
    getSystems.mockRejectedValueOnce(new Error('Network Error'));
    getSystems.mockResolvedValue([hvac]);
  });

  it('says the load failed instead of reading as an empty list, and retries', async () => {
    const user = userEvent.setup();
    renderSection();

    expect(await screen.findByRole('alert')).toHaveTextContent('Failed to load building systems');
    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent(/^Building Systems$/);
    expect(screen.queryByText('No building systems recorded.')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Try again' }));

    expect(await screen.findByText('Main HVAC Unit')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent('Building Systems (1)');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(getSystems).toHaveBeenCalledTimes(2);
  });
});
