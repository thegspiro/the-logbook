import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../test/utils';

const getLocations = vi.fn();
const getSettings = vi.fn();
const updateSettings = vi.fn();
const updateLocation = vi.fn();
const createLocation = vi.fn();
const deleteLocation = vi.fn();
const mockToastError = vi.fn();
let permissions: string[] = [];

vi.mock('../services/api', () => ({
  locationsService: {
    getLocations: (...args: unknown[]) => getLocations(...args) as unknown,
    updateLocation: (...args: unknown[]) => updateLocation(...args) as unknown,
    createLocation: (...args: unknown[]) => createLocation(...args) as unknown,
    deleteLocation: (...args: unknown[]) => deleteLocation(...args) as unknown,
  },
  organizationService: {
    getSettings: (...args: unknown[]) => getSettings(...args) as unknown,
    updateSettings: (...args: unknown[]) => updateSettings(...args) as unknown,
  },
}));

vi.mock('react-hot-toast', () => ({
  default: {
    error: (...args: unknown[]): void => {
      mockToastError(...args);
    },
    success: vi.fn(),
  },
}));

vi.mock('../stores/authStore', () => ({
  useAuthStore: (selector: (state: { checkPermission: (p: string) => boolean }) => unknown) =>
    selector({ checkPermission: (p: string) => permissions.includes(p) }),
}));

import LocationsPage from './LocationsPage';

const station = {
  id: 'st-1',
  organization_id: 'org-1',
  name: 'Station 1',
  address: '100 Main Street',
  city: 'Springfield',
  state: 'IL',
  zip: '62701',
  is_active: true,
};
const room = {
  id: 'rm-1',
  organization_id: 'org-1',
  name: 'Training Room A',
  building: 'Station 1',
  room_number: '101',
  floor: '2',
  capacity: 30,
  description: 'Projector on the north wall',
  is_active: true,
  display_code: null,
};

const openStation = async () => {
  const user = userEvent.setup();
  await user.click(await screen.findByRole('button', { name: /1 room/ }));
  await screen.findByText('Training Room A #101');
};

describe('LocationsPage controls', () => {
  beforeEach(() => {
    getLocations.mockReset();
    getSettings.mockReset();
    updateLocation.mockReset();
    getLocations.mockResolvedValue([station, room]);
    getSettings.mockResolvedValue({ station_mode: null });
  });

  it('offers a member no control the server would refuse', async () => {
    permissions = [];
    renderWithRouter(<LocationsPage />);
    await openStation();

    expect(screen.queryByRole('button', { name: /Add Station/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Set Single-Station' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Run Setup Wizard' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit station' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Delete station' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Add Room/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit room' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Delete room' })).not.toBeInTheDocument();
  });

  it('lists and searches a synchronized room even without a standalone location for its building', async () => {
    permissions = [];
    getLocations.mockResolvedValue([
      station,
      room,
      {
        ...room,
        id: 'rm-2',
        name: 'Drill Room',
        building: 'Station 17',
        facility_room_id: 'facility-room-17',
        address: '17 Station Road',
        room_number: null,
      },
    ]);
    renderWithRouter(<LocationsPage />);

    expect(await screen.findByRole('heading', { name: 'Station 17' })).toBeInTheDocument();
    expect(screen.getByText('Drill Room')).toBeInTheDocument();
    await userEvent.setup().type(screen.getByRole('textbox', { name: /Search stations or rooms/ }), 'Drill Room');
    expect(screen.queryByRole('heading', { name: 'Station 1' })).not.toBeInTheDocument();
    expect(screen.getByText('Drill Room')).toBeInTheDocument();
  });

  it('offers a location manager the location controls, and station mode only with settings access', async () => {
    permissions = ['locations.manage'];
    renderWithRouter(<LocationsPage />);
    await openStation();

    expect(screen.getByRole('button', { name: /Add Station/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Edit station' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Delete station' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Add Room/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Edit room' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Delete room' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Set Single-Station' })).not.toBeInTheDocument();
  });

  it('offers station mode to someone who can change settings', async () => {
    permissions = ['settings.manage'];
    renderWithRouter(<LocationsPage />);
    await openStation();

    expect(screen.getByRole('button', { name: 'Set Single-Station' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Add Station/ })).not.toBeInTheDocument();
  });
});

describe('LocationsPage editors clear fields on update', () => {
  beforeEach(() => {
    permissions = ['locations.manage'];
    getLocations.mockReset();
    getSettings.mockReset();
    updateLocation.mockReset();
    getLocations.mockResolvedValue([{ ...station, description: 'Main firehouse' }, room]);
    getSettings.mockResolvedValue({ station_mode: null });
    updateLocation.mockResolvedValue({});
  });

  it('sends null for every station field the user emptied', async () => {
    const user = userEvent.setup();
    renderWithRouter(<LocationsPage />);
    await user.click(await screen.findByRole('button', { name: 'Edit station' }));

    for (const label of ['City', 'State', 'Zip', 'Description']) {
      await user.clear(screen.getByLabelText(label));
    }
    await user.click(screen.getByRole('button', { name: 'Update' }));

    await waitFor(() => expect(updateLocation).toHaveBeenCalledTimes(1));
    expect(updateLocation).toHaveBeenCalledWith('st-1', {
      name: 'Station 1',
      address: '100 Main Street',
      city: null,
      state: null,
      zip: null,
      description: null,
    });
  });

  it('refuses to clear a station address, which would hide the station and its rooms', async () => {
    const user = userEvent.setup();
    renderWithRouter(<LocationsPage />);
    await user.click(await screen.findByRole('button', { name: 'Edit station' }));

    await user.clear(screen.getByLabelText(/^Street Address/));
    await user.click(screen.getByRole('button', { name: 'Update' }));

    expect(updateLocation).not.toHaveBeenCalled();
  });

  it('sends null for every room field the user emptied', async () => {
    const user = userEvent.setup();
    renderWithRouter(<LocationsPage />);
    await openStation();
    await user.click(screen.getByRole('button', { name: 'Edit room' }));

    for (const label of ['Room Number', 'Floor', 'Capacity', 'Description']) {
      await user.clear(screen.getByLabelText(label));
    }
    await user.click(screen.getByRole('button', { name: 'Update' }));

    await waitFor(() => expect(updateLocation).toHaveBeenCalledTimes(1));
    expect(updateLocation).toHaveBeenCalledWith('rm-1', {
      name: 'Training Room A',
      building: 'Station 1',
      room_number: null,
      floor: null,
      capacity: null,
      description: null,
    });
  });
});

/** The shape an axios rejection carrying a FastAPI `detail` arrives in. */
const serverError = (detail: string) =>
  Object.assign(new Error('Request failed with status code 400'), {
    isAxiosError: true,
    response: { status: 400, data: { detail } },
  });

describe('LocationsPage create validation', () => {
  beforeEach(() => {
    permissions = ['locations.manage'];
    getLocations.mockReset();
    getSettings.mockReset();
    updateLocation.mockReset();
    createLocation.mockReset();
    mockToastError.mockReset();
    getLocations.mockResolvedValue([station, room]);
    getSettings.mockResolvedValue({ station_mode: 'multi_station' });
    updateLocation.mockResolvedValue({});
    createLocation.mockResolvedValue({ id: 'new-1' });
  });

  it('will not add a station without a street address', async () => {
    // groupLocations treats only an addressed location as a station, so one
    // created without an address lost its rooms from the page.
    const user = userEvent.setup();
    renderWithRouter(<LocationsPage />);
    await user.click(await screen.findByRole('button', { name: /Add Station/ }));

    const dialog = screen.getByRole('dialog', { name: 'Add Station' });
    await user.type(within(dialog).getByLabelText('Station Name / Number *'), 'Station 2');
    await user.click(within(dialog).getByRole('button', { name: 'Add Station' }));

    const address = within(dialog).getByLabelText('Street Address *');
    expect(address).toHaveAccessibleDescription('A station needs a street address.');
    expect(address).toHaveFocus();
    expect(address).toHaveAttribute('aria-invalid', 'true');
    expect(createLocation).not.toHaveBeenCalled();

    await user.type(address, '200 Oak Avenue');
    await user.click(within(dialog).getByRole('button', { name: 'Add Station' }));

    await waitFor(() => expect(createLocation).toHaveBeenCalledTimes(1));
    expect(createLocation.mock.calls[0]?.[0]).toMatchObject({ name: 'Station 2', address: '200 Oak Avenue' });
  });

  it('refuses a room capacity of 0, which the server rejects', async () => {
    const user = userEvent.setup();
    renderWithRouter(<LocationsPage />);
    await openStation();
    await user.click(screen.getByRole('button', { name: 'Edit room' }));

    fireEvent.change(screen.getByLabelText('Capacity'), { target: { value: '0' } });
    await user.click(screen.getByRole('button', { name: 'Update' }));

    expect(screen.getByLabelText('Capacity')).toHaveAccessibleDescription(
      'Capacity must be a whole number of at least 1, or left blank.'
    );
    expect(updateLocation).not.toHaveBeenCalled();
  });

  // Forms review F-3: Add Station and Add Room stayed greyed out until a name
  // was typed, with nothing saying why.
  it('names a missing station name and address on an empty save, focusing the first', async () => {
    const user = userEvent.setup();
    renderWithRouter(<LocationsPage />);
    await user.click(await screen.findByRole('button', { name: /Add Station/ }));
    const dialog = screen.getByRole('dialog', { name: 'Add Station' });

    await user.click(within(dialog).getByRole('button', { name: 'Add Station' }));

    const name = within(dialog).getByLabelText('Station Name / Number *');
    expect(name).toHaveAttribute('aria-invalid', 'true');
    expect(name).toHaveAccessibleDescription('Enter the station name or number.');
    expect(name).toHaveFocus();
    expect(within(dialog).getByLabelText('Street Address *')).toHaveAccessibleDescription(
      'A station needs a street address.'
    );
    expect(createLocation).not.toHaveBeenCalled();
  });

  it('names a missing room name on an empty save', async () => {
    const user = userEvent.setup();
    renderWithRouter(<LocationsPage />);
    await openStation();
    await user.click(screen.getByRole('button', { name: 'Edit room' }));
    const nameBox = screen.getByLabelText('Room Name *');
    await user.clear(nameBox);

    await user.click(screen.getByRole('button', { name: 'Update' }));

    expect(nameBox).toHaveAccessibleDescription('Enter a name for the room.');
    expect(nameBox).toHaveFocus();
    expect(updateLocation).not.toHaveBeenCalled();
  });

  it('puts a server refusal on a new station field and creates nothing', async () => {
    createLocation.mockRejectedValueOnce({
      response: { status: 422, data: { detail: [{ field: 'name', message: 'Value is too long.' }] } },
    });
    const user = userEvent.setup();
    renderWithRouter(<LocationsPage />);
    await user.click(await screen.findByRole('button', { name: /Add Station/ }));

    const dialog = screen.getByRole('dialog', { name: 'Add Station' });
    await user.type(within(dialog).getByLabelText('Station Name / Number *'), 'Station 2');
    // Enter submits: the dialog is a real form (forms review F-7).
    await user.type(within(dialog).getByLabelText('Street Address *'), '200 Oak Avenue{Enter}');

    const name = within(dialog).getByLabelText('Station Name / Number *');
    await waitFor(() => expect(name).toHaveAccessibleDescription('Value is too long.'));
    expect(name).toHaveAttribute('aria-invalid', 'true');
    expect(name).toHaveAttribute('maxLength', '200');
    expect(createLocation).toHaveBeenCalledTimes(1);
    expect(mockToastError).not.toHaveBeenCalled();
  });

  it('saves the rest of an edited room and keeps the refused field flagged', async () => {
    updateLocation.mockRejectedValueOnce({
      response: { status: 422, data: { detail: [{ field: 'floor', message: 'Value is too long.' }] } },
    });
    const user = userEvent.setup();
    renderWithRouter(<LocationsPage />);
    await openStation();
    await user.click(screen.getByRole('button', { name: 'Edit room' }));

    await user.type(screen.getByLabelText('Floor'), 'X');
    await user.click(screen.getByRole('button', { name: 'Update' }));

    const floor = await screen.findByLabelText('Floor');
    await waitFor(() => expect(floor).toHaveAccessibleDescription('Value is too long.'));
    expect(updateLocation).toHaveBeenCalledTimes(2);
    expect(updateLocation.mock.calls[1]?.[1]).not.toHaveProperty('floor');
  });

  it('puts a refused field from the server on that field, and other refusals in the dialog', async () => {
    createLocation
      .mockRejectedValueOnce({
        response: { status: 422, data: { detail: [{ field: 'zip', message: 'Value is too long.' }] } },
      })
      .mockRejectedValueOnce(serverError('A location named "Station 2" already exists'));
    const user = userEvent.setup();
    renderWithRouter(<LocationsPage />);
    await user.click(await screen.findByRole('button', { name: /Add Station/ }));
    const dialog = screen.getByRole('dialog', { name: 'Add Station' });
    await user.type(within(dialog).getByLabelText('Station Name / Number *'), 'Station 2');
    await user.type(within(dialog).getByLabelText('Street Address *'), '200 Oak Avenue');

    await user.click(within(dialog).getByRole('button', { name: 'Add Station' }));
    const zip = await within(dialog).findByRole('textbox', { name: 'Zip', description: 'Value is too long.' });
    expect(zip).toHaveFocus();

    await user.click(within(dialog).getByRole('button', { name: 'Add Station' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('A location named "Station 2" already exists');
  });

  it('asks before Escape discards a half-typed station', async () => {
    const user = userEvent.setup();
    renderWithRouter(<LocationsPage />);
    await user.click(await screen.findByRole('button', { name: /Add Station/ }));
    const dialog = screen.getByRole('dialog', { name: 'Add Station' });
    await user.type(within(dialog).getByLabelText('Station Name / Number *'), 'Station 2');

    await user.keyboard('{Escape}');
    await user.click(await screen.findByRole('button', { name: 'Keep editing' }));
    expect(within(dialog).getByLabelText('Station Name / Number *')).toHaveValue('Station 2');
  });
});

describe('LocationsPage setup wizard', () => {
  beforeEach(() => {
    permissions = ['locations.manage'];
    getLocations.mockReset();
    getSettings.mockReset();
    createLocation.mockReset();
    mockToastError.mockReset();
    // No locations yet, so the wizard opens itself, on the stations step
    // because the mode is already chosen.
    getLocations.mockResolvedValue([]);
    getSettings.mockResolvedValue({ station_mode: 'multi_station' });
    createLocation.mockResolvedValue({ id: 'new-1' });
  });

  const fillStation = async (user: ReturnType<typeof userEvent.setup>, idx: number, name: string, address: string) => {
    const nameBox = screen.getAllByLabelText('Station Name / Number *')[idx];
    const addressBox = screen.getAllByLabelText('Street Address *')[idx];
    if (!nameBox || !addressBox) throw new Error(`station ${idx} is not on screen`);
    await user.type(nameBox, name);
    await user.type(addressBox, address);
  };

  it('will not save a station without a street address', async () => {
    const user = userEvent.setup();
    renderWithRouter(<LocationsPage />);
    await screen.findByRole('button', { name: /Continue to Rooms/ });

    await user.type(screen.getByLabelText('Station Name / Number *'), 'Station 1');
    await user.click(screen.getByRole('button', { name: /Continue to Rooms/ }));

    expect(mockToastError).toHaveBeenCalledWith('Every station needs a street address');
    expect(createLocation).not.toHaveBeenCalled();
  });

  it('keeps the stations that saved, shows the server error, and retries only the rest', async () => {
    createLocation
      .mockResolvedValueOnce({ id: 'st-a' })
      .mockRejectedValueOnce(serverError('A location named "Station 2" already exists'));
    const user = userEvent.setup();
    renderWithRouter(<LocationsPage />);
    await screen.findByRole('button', { name: /Continue to Rooms/ });

    await user.click(screen.getByRole('button', { name: /Add Another Station/ }));
    await fillStation(user, 0, 'Station 1', '100 Main Street');
    await fillStation(user, 1, 'Station 2', '200 Oak Avenue');
    await user.click(screen.getByRole('button', { name: /Continue to Rooms/ }));

    await waitFor(() => expect(mockToastError).toHaveBeenCalledWith('A location named "Station 2" already exists'));
    expect(createLocation).toHaveBeenCalledTimes(2);

    await user.click(screen.getByRole('button', { name: /Continue to Rooms/ }));

    await waitFor(() => expect(createLocation).toHaveBeenCalledTimes(3));
    expect(createLocation.mock.calls.map((call) => (call[0] as { name: string }).name)).toEqual([
      'Station 1',
      'Station 2',
      'Station 2',
    ]);
  });

  it('refuses a room capacity of 0, and retries only the rooms that did not save', async () => {
    const user = userEvent.setup();
    renderWithRouter(<LocationsPage />);
    await screen.findByRole('button', { name: /Continue to Rooms/ });
    await fillStation(user, 0, 'Station 1', '100 Main Street');
    await user.click(screen.getByRole('button', { name: /Continue to Rooms/ }));
    await screen.findByLabelText('Room Name *');

    await user.type(screen.getByLabelText('Room Name *'), 'Kitchen');
    fireEvent.change(screen.getByLabelText('Capacity'), { target: { value: '0' } });
    await user.click(screen.getByRole('button', { name: /^Add Room$/ }));
    expect(mockToastError).toHaveBeenCalledWith('Capacity must be a whole number of at least 1, or left blank');
    expect(screen.queryByText('Rooms added (1)')).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Capacity'), { target: { value: '' } });
    await user.click(screen.getByRole('button', { name: /^Add Room$/ }));
    await user.type(screen.getByLabelText('Room Name *'), 'Gym');
    await user.click(screen.getByRole('button', { name: /^Add Room$/ }));
    expect(screen.getByText('Rooms added (2)')).toBeInTheDocument();

    createLocation.mockReset();
    createLocation.mockResolvedValueOnce({ id: 'rm-a' }).mockRejectedValueOnce(serverError('Room name is too long'));
    await user.click(screen.getByRole('button', { name: /Save Rooms & Finish/ }));

    await waitFor(() => expect(mockToastError).toHaveBeenCalledWith('Room name is too long'));
    expect(createLocation).toHaveBeenCalledTimes(2);

    createLocation.mockResolvedValue({ id: 'rm-b' });
    await user.click(screen.getByRole('button', { name: /Save Rooms & Finish/ }));

    await waitFor(() => expect(createLocation).toHaveBeenCalledTimes(3));
    expect(createLocation.mock.calls.map((call) => (call[0] as { name: string }).name)).toEqual([
      'Kitchen',
      'Gym',
      'Gym',
    ]);
    expect(createLocation.mock.calls[0]?.[0]).not.toHaveProperty('capacity');
  });
});

describe('LocationsPage deleting a station', () => {
  beforeEach(() => {
    permissions = ['locations.manage'];
    getLocations.mockReset();
    getSettings.mockReset();
    deleteLocation.mockReset();
    mockToastError.mockReset();
    getLocations.mockResolvedValue([station, room]);
    getSettings.mockResolvedValue({ station_mode: null });
    deleteLocation.mockResolvedValue(undefined);
  });

  it('says that referenced rooms and stations are kept as inactive, not that events block it', async () => {
    const user = userEvent.setup();
    renderWithRouter(<LocationsPage />);
    await user.click(await screen.findByRole('button', { name: 'Delete station' }));

    expect(
      await screen.findByText(/events, event templates or apparatus still use is deactivated instead of deleted/)
    ).toBeInTheDocument();
    expect(deleteLocation).not.toHaveBeenCalled();
  });

  it("shows the server's message and reloads the list when a delete fails part-way", async () => {
    // The room goes, then the station is refused: the room is already gone,
    // so the list has to be re-read rather than left showing it.
    deleteLocation.mockImplementation((id: string) =>
      id === 'st-1'
        ? Promise.reject({
            response: {
              status: 409,
              data: { detail: 'This location was just put into use by another record, so it could not be removed.' },
            },
          })
        : Promise.resolve(undefined)
    );
    const user = userEvent.setup();
    renderWithRouter(<LocationsPage />);
    await user.click(await screen.findByRole('button', { name: 'Delete station' }));
    const dialog = await screen.findByRole('dialog', { name: 'Delete station' });
    await user.click(within(dialog).getByRole('button', { name: 'Delete station' }));

    await waitFor(() =>
      expect(mockToastError).toHaveBeenCalledWith(
        'This location was just put into use by another record, so it could not be removed.'
      )
    );
    expect(deleteLocation).toHaveBeenCalledWith('rm-1');
    expect(deleteLocation).toHaveBeenCalledWith('st-1');
    await waitFor(() => expect(getLocations).toHaveBeenCalledTimes(2));
    expect(mockToastError).not.toHaveBeenCalledWith(expect.stringContaining('may have events'));
  });
});

describe('LocationsPage searching', () => {
  const kitchen = { ...room, id: 'rm-2', name: 'Kitchen', room_number: null };

  beforeEach(() => {
    permissions = ['locations.manage'];
    getLocations.mockReset();
    getSettings.mockReset();
    updateLocation.mockReset();
    deleteLocation.mockReset();
    getLocations.mockResolvedValue([station, room, kitchen]);
    getSettings.mockResolvedValue({ station_mode: 'multi_station' });
    updateLocation.mockResolvedValue({});
    deleteLocation.mockResolvedValue(undefined);
  });

  const search = async (user: ReturnType<typeof userEvent.setup>, text: string) => {
    await screen.findByRole('heading', { name: 'Station 1' });
    await user.type(screen.getByRole('textbox', { name: /Search stations or rooms/ }), text);
  };

  it('shows the station a found room belongs to, opened on that room', async () => {
    const user = userEvent.setup();
    renderWithRouter(<LocationsPage />);
    await search(user, 'kitchen');

    expect(screen.getByRole('heading', { name: 'Station 1' })).toBeInTheDocument();
    expect(screen.getByText('Kitchen')).toBeInTheDocument();
    expect(screen.queryByText('Training Room A #101')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /1 of 2 rooms/ })).toBeInTheDocument();
  });

  it('renames every room of a station found by name, not only those the search shows', async () => {
    const user = userEvent.setup();
    renderWithRouter(<LocationsPage />);
    await search(user, 'Main Street');
    await user.click(screen.getByRole('button', { name: 'Edit station' }));
    const name = screen.getByLabelText(/^Station Name/);
    await user.clear(name);
    await user.type(name, 'Station 9');
    await user.click(screen.getByRole('button', { name: 'Update' }));

    await waitFor(() => expect(updateLocation).toHaveBeenCalledTimes(3));
    expect(updateLocation).toHaveBeenCalledWith('rm-1', { building: 'Station 9' });
    expect(updateLocation).toHaveBeenCalledWith('rm-2', { building: 'Station 9' });
  });

  it('counts and removes the hidden rooms too when a station is deleted', async () => {
    const user = userEvent.setup();
    renderWithRouter(<LocationsPage />);
    await search(user, 'kitchen');
    await user.click(screen.getByRole('button', { name: 'Delete station' }));
    const dialog = await screen.findByRole('dialog', { name: 'Delete station' });
    await user.click(within(dialog).getByRole('button', { name: 'Delete station' }));

    await waitFor(() => expect(deleteLocation).toHaveBeenCalledWith('st-1'));
    expect(deleteLocation).toHaveBeenCalledWith('rm-1');
    expect(deleteLocation).toHaveBeenCalledWith('rm-2');
  });

  it('says nothing matched rather than that there are no locations', async () => {
    const user = userEvent.setup();
    renderWithRouter(<LocationsPage />);
    await search(user, 'zzz');

    expect(screen.getByText('No stations or rooms match your search.')).toBeInTheDocument();
    expect(screen.queryByText(/No locations yet/i)).not.toBeInTheDocument();
  });
});

describe('LocationsPage when the list does not load', () => {
  beforeEach(() => {
    permissions = ['locations.manage'];
    getLocations.mockReset();
    getSettings.mockReset();
    getSettings.mockResolvedValue({ station_mode: 'multi_station' });
  });

  it('says so and offers a retry instead of opening first-time setup', async () => {
    getLocations.mockRejectedValueOnce(new Error('offline')).mockResolvedValue([station, room]);
    const user = userEvent.setup();
    renderWithRouter(<LocationsPage />);

    expect(await screen.findByText('The locations could not be loaded.')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Try again|Retry/ }));
    expect(await screen.findByRole('heading', { name: 'Station 1' })).toBeInTheDocument();
  });
});

describe('LocationsPage setup wizard, leaving and coming back', () => {
  beforeEach(() => {
    permissions = ['locations.manage', 'settings.manage'];
    getLocations.mockReset();
    getSettings.mockReset();
    updateSettings.mockReset();
    createLocation.mockReset();
    mockToastError.mockReset();
    getLocations.mockResolvedValue([]);
    getSettings.mockResolvedValue({ station_mode: null });
    updateSettings.mockResolvedValue({});
    createLocation.mockResolvedValue({ id: 'new-1' });
  });

  const addStation = async (user: ReturnType<typeof userEvent.setup>) => {
    await user.type(await screen.findByLabelText('Station Name / Number *'), 'Station 1');
    await user.type(screen.getByLabelText('Street Address *'), '100 Main Street');
    await user.click(screen.getByRole('button', { name: /Continue to Rooms/ }));
    await screen.findByLabelText('Room Name *');
  };

  it('starts at the stations for someone who may not change the setting', async () => {
    permissions = ['locations.manage'];
    renderWithRouter(<LocationsPage />);

    expect(await screen.findByLabelText('Station Name / Number *')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Back/ })).not.toBeInTheDocument();
  });

  it('shows the stations it saved when it is closed part-way', async () => {
    permissions = ['locations.manage'];
    const user = userEvent.setup();
    renderWithRouter(<LocationsPage />);
    await addStation(user);
    getLocations.mockResolvedValue([station]);

    await user.keyboard('{Escape}');

    expect(await screen.findByRole('heading', { name: 'Station 1' })).toBeInTheDocument();
  });

  it('does not add a saved station again after going back to choose single station', async () => {
    const user = userEvent.setup();
    renderWithRouter(<LocationsPage />);
    await user.click(await screen.findByRole('button', { name: /We operate from one location/ }));
    await addStation(user);

    await user.click(screen.getByRole('button', { name: /Back/ }));
    await user.click(await screen.findByRole('button', { name: /Back/ }));
    await user.click(await screen.findByRole('button', { name: /We operate from one location/ }));
    await user.click(await screen.findByRole('button', { name: /Continue to Rooms/ }));

    await screen.findByLabelText('Room Name *');
    expect(createLocation).toHaveBeenCalledTimes(1);
  });

  it.each<[string, (user: ReturnType<typeof userEvent.setup>) => Promise<void>]>([
    ['Escape', (user) => user.keyboard('{Escape}')],
    ['Skip for now', (user) => user.click(screen.getByRole('button', { name: /Skip for now/ }))],
  ])('asks before %s loses rooms that are not saved', async (_way, leave) => {
    permissions = ['locations.manage'];
    const user = userEvent.setup();
    renderWithRouter(<LocationsPage />);
    await addStation(user);
    await user.type(screen.getByLabelText('Room Name *'), 'Kitchen');
    await user.click(screen.getByRole('button', { name: /^Add Room$/ }));

    await leave(user);

    await user.click(await screen.findByRole('button', { name: 'Keep editing' }));
    expect(screen.getByText('Rooms added (1)')).toBeInTheDocument();
  });

  it('refuses a second room of one name, whether just added or already on file', async () => {
    permissions = ['locations.manage', 'settings.manage'];
    getLocations.mockResolvedValue([station, room]);
    getSettings.mockResolvedValue({ station_mode: 'multi_station' });
    const user = userEvent.setup();
    renderWithRouter(<LocationsPage />);
    await user.click(await screen.findByRole('button', { name: 'Run Setup Wizard' }));
    expect(await screen.findByText('Already here: Training Room A')).toBeInTheDocument();

    await user.type(screen.getByLabelText('Room Name *'), 'training room a');
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: /^Add Room$/ }));

    expect(mockToastError).toHaveBeenCalledWith('This station already has a room named "training room a"');
    expect(screen.queryByText('Rooms added (1)')).not.toBeInTheDocument();
  });

  it('does not promise that the mode places members or events', async () => {
    renderWithRouter(<LocationsPage />);
    await screen.findByRole('button', { name: /We operate from one location/ });

    expect(screen.queryByText(/Members and events are assigned/)).not.toBeInTheDocument();
    expect(screen.queryByText(/no need to choose a station/)).not.toBeInTheDocument();
  });
});
