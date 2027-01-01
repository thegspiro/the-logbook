import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import userEvent from '@testing-library/user-event';
import { ConfirmProvider } from '../../../contexts/ConfirmContext';

// Forms batch 23: the apparatus form under the shared field, its summary, the
// single-save rule on edit and the discard question.

vi.mock('@/hooks/useRanks', () => ({ useRanks: () => ({ ranks: [], loading: false }) }));
vi.mock('@/modules/scheduling/components/shiftTemplateTypes', () => ({ getPositionOptions: () => [] }));
vi.mock('@/modules/scheduling/services/shiftSettingsApi', () => ({
  ensureShiftSettingsLoaded: () => Promise.resolve({}),
  getCachedShiftSettings: () => ({ customPositions: [] }),
}));
vi.mock('../hooks/useApparatusNfpaSettings', () => ({ useApparatusNfpaSettings: () => ({ enabled: false }) }));

const store = {
  currentApparatus: null as Record<string, unknown> | null,
  types: [{ id: 'type-1', name: 'Engine' }],
  statuses: [{ id: 'st-in', name: 'In Service', requiresReason: false, isArchivedStatus: false }],
  isLoading: false,
  fetchApparatus: vi.fn(),
  fetchTypes: vi.fn(),
  fetchStatuses: vi.fn(),
};
vi.mock('../store/apparatusStore', () => ({ useApparatusStore: () => store }));

const createApparatus = vi.fn();
const updateApparatus = vi.fn();
vi.mock('../services/api', () => ({
  apparatusService: {
    createApparatus: (...args: unknown[]) => createApparatus(...args) as unknown,
    updateApparatus: (...args: unknown[]) => updateApparatus(...args) as unknown,
  },
  evocLevelService: { getLevels: () => Promise.resolve([]) },
}));

const toastError = vi.fn();
const toastSuccess = vi.fn();
vi.mock('react-hot-toast', () => ({
  default: {
    success: (...args: unknown[]) => toastSuccess(...args) as unknown,
    error: (...args: unknown[]) => toastError(...args) as unknown,
  },
}));

import ApparatusFormPage from './ApparatusFormPage';
import { useAuthStore } from '../../../stores/authStore';
import type { CurrentUser } from '../../../types/auth';

const existing = {
  id: 'app-1',
  unitNumber: 'E-2',
  name: 'Pumper',
  make: 'Pierce',
  apparatusTypeId: 'type-1',
  statusId: 'st-in',
  minStaffing: 3,
  crewPositions: [],
  isFinanced: false,
  nfpaTrackingEnabled: false,
};

const unprocessable = (field: string, msg: string) =>
  Object.assign(new Error('Unprocessable'), {
    isAxiosError: true,
    response: { status: 422, data: { detail: [{ loc: ['body', field], msg }] } },
  });

const renderAt = (path: string) =>
  render(
    <ConfirmProvider>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/apparatus/new" element={<ApparatusFormPage />} />
          <Route path="/apparatus/:id/edit" element={<ApparatusFormPage />} />
          <Route path="/apparatus" element={<p>Apparatus list</p>} />
        </Routes>
      </MemoryRouter>
    </ConfirmProvider>
  );

describe('ApparatusFormPage (batch 23)', () => {
  beforeEach(() => {
    localStorage.setItem('has_session', 'true');
    store.currentApparatus = null;
    createApparatus.mockReset();
    updateApparatus.mockReset();
    toastError.mockReset();
    toastSuccess.mockReset();
    createApparatus.mockResolvedValue({ id: 'new' });
    updateApparatus.mockResolvedValue(existing);
  });

  afterEach(() => {
    store.currentApparatus = null;
  });

  it('lists what is missing in a summary at the top and sends nothing', async () => {
    const user = userEvent.setup();
    renderAt('/apparatus/new');
    await user.click(await screen.findByRole('button', { name: 'Add Apparatus' }));
    const summary = await screen.findByRole('alert', { name: /Fix these before adding the apparatus/ });
    expect(summary).toHaveTextContent('Unit Number: Unit number is required');
    expect(summary).toHaveFocus();
    expect(createApparatus).not.toHaveBeenCalled();
    expect(toastError).not.toHaveBeenCalled();
  });

  it('names an out-of-range year on its field before anything is sent', async () => {
    const user = userEvent.setup();
    renderAt('/apparatus/new');
    await user.type(await screen.findByRole('textbox', { name: /^Unit Number/ }), 'E-9');
    await user.selectOptions(screen.getByRole('combobox', { name: /^Apparatus Type/ }), 'type-1');
    await user.selectOptions(screen.getByRole('combobox', { name: /^Status/ }), 'st-in');
    await user.type(screen.getByRole('spinbutton', { name: 'Year' }), '1850');
    await user.click(screen.getByRole('button', { name: 'Add Apparatus' }));
    expect(await screen.findByRole('spinbutton', { name: 'Year' })).toHaveAccessibleDescription(
      'Enter a whole number from 1900 to 2100.'
    );
    expect(createApparatus).not.toHaveBeenCalled();
  });

  it('puts a refusal from the server on the field it names when adding', async () => {
    createApparatus.mockRejectedValue(unprocessable('vin', 'String should have at most 17 characters'));
    const user = userEvent.setup();
    renderAt('/apparatus/new');
    await user.type(await screen.findByRole('textbox', { name: /^Unit Number/ }), 'E-9');
    await user.selectOptions(screen.getByRole('combobox', { name: /^Apparatus Type/ }), 'type-1');
    await user.selectOptions(screen.getByRole('combobox', { name: /^Status/ }), 'st-in');
    await user.click(screen.getByRole('button', { name: 'Add Apparatus' }));
    expect(await screen.findByRole('textbox', { name: 'VIN' })).toHaveAccessibleDescription(
      'String should have at most 17 characters.'
    );
    expect(toastError).not.toHaveBeenCalled();
  });

  it('says what moved over from the setup list when adding a vehicle already on it', async () => {
    createApparatus.mockResolvedValue({ id: 'new', setupSwitch: { templates: 1, shifts: 12, standingShifts: 0 } });
    const user = userEvent.setup();
    renderAt('/apparatus/new');
    await user.type(await screen.findByRole('textbox', { name: /^Unit Number/ }), 'A106E');
    await user.selectOptions(screen.getByRole('combobox', { name: /^Apparatus Type/ }), 'type-1');
    await user.selectOptions(screen.getByRole('combobox', { name: /^Status/ }), 'st-in');
    await user.click(screen.getByRole('button', { name: 'Add Apparatus' }));
    await screen.findByText('Apparatus list');
    expect(toastSuccess).toHaveBeenCalledWith(
      'Apparatus added. 1 shift template and 12 upcoming shifts now use this record instead of the one from setup.'
    );
  });

  it('says the same when saving one that was already there', async () => {
    store.currentApparatus = existing;
    updateApparatus.mockResolvedValue({
      ...existing,
      setupSwitch: { templates: 0, shifts: 0, standingShifts: 0 },
    });
    const user = userEvent.setup();
    renderAt('/apparatus/app-1/edit');
    await user.type(await screen.findByRole('textbox', { name: 'Name/Nickname' }), ' 2');
    await user.click(screen.getByRole('button', { name: 'Save Changes' }));
    await screen.findByText('Apparatus list');
    expect(toastSuccess).toHaveBeenCalledWith('Apparatus updated. Its record from setup is retired.');
  });

  it('saves the rest of an edit and keeps a refused field flagged', async () => {
    store.currentApparatus = existing;
    updateApparatus.mockRejectedValueOnce(unprocessable('make', 'Make is not allowed')).mockResolvedValue(existing);
    const user = userEvent.setup();
    renderAt('/apparatus/app-1/edit');
    const name = await screen.findByRole('textbox', { name: 'Name/Nickname' });
    await user.clear(name);
    await user.type(name, 'Old Reliable');
    await user.click(screen.getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => expect(updateApparatus).toHaveBeenCalledTimes(2));
    const resent: unknown = updateApparatus.mock.calls[1]?.[1];
    expect(resent).toMatchObject({ name: 'Old Reliable' });
    expect(resent).not.toHaveProperty('make');
    expect(await screen.findByText('Apparatus saved, except make. Fix it and save again.')).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Make' })).toHaveAccessibleDescription('Make is not allowed.');
    expect(screen.queryByText('Apparatus list')).not.toBeInTheDocument();
  });

  it('keeps a failure no field answers for on the page, not in a toast', async () => {
    store.currentApparatus = existing;
    updateApparatus.mockRejectedValue(
      Object.assign(new Error('Conflict'), {
        isAxiosError: true,
        response: { status: 409, data: { detail: 'Unit number E-2 is already in use' } },
      })
    );
    const user = userEvent.setup();
    renderAt('/apparatus/app-1/edit');
    await screen.findByRole('textbox', { name: 'Name/Nickname' });
    await user.click(screen.getByRole('button', { name: 'Save Changes' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Unit number E-2 is already in use');
    expect(toastError).not.toHaveBeenCalled();
  });

  it('asks before Cancel throws typed changes away', async () => {
    const user = userEvent.setup();
    renderAt('/apparatus/new');
    await user.type(await screen.findByRole('textbox', { name: /^Unit Number/ }), 'E-9');
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(await screen.findByRole('button', { name: 'Keep editing' })).toBeInTheDocument();
    expect(screen.queryByText('Apparatus list')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Discard changes' }));
    expect(await screen.findByText('Apparatus list')).toBeInTheDocument();
  });

  describe('lowering a stored reading (AP2-13)', () => {
    const metered = { ...existing, currentMileage: 12000, currentHours: 300 };
    const mileage = () => screen.findByRole('spinbutton', { name: /Current Mileage/ });
    const reason = () => screen.queryByRole('textbox', { name: /Reason for Lowering/ });

    it('asks why, and sends the reason with it', async () => {
      store.currentApparatus = metered;
      updateApparatus.mockResolvedValue({});
      const user = userEvent.setup();
      renderAt('/apparatus/app-1/edit');
      await user.clear(await mileage());
      await user.type(await mileage(), '40');

      await user.click(screen.getByRole('button', { name: 'Save Changes' }));
      // The rest of the form is saved; the reading waits for its reason.
      await waitFor(() => expect(updateApparatus).toHaveBeenCalledTimes(1));
      expect(updateApparatus.mock.calls[0]?.[1]).not.toHaveProperty('currentMileage');
      expect(reason()).toHaveAccessibleDescription(/Say why the reading is going down/);

      await user.type(screen.getByRole('textbox', { name: /Reason for Lowering/ }), 'Odometer replaced');
      await user.click(screen.getByRole('button', { name: 'Save Changes' }));
      await waitFor(() => expect(updateApparatus).toHaveBeenCalledTimes(2));
      const sent: unknown = updateApparatus.mock.calls[1]?.[1];
      expect(sent).toMatchObject({ currentMileage: 40, readingCorrectionReason: 'Odometer replaced' });
      expect(sent).not.toHaveProperty('currentHours');
    });

    it('still clears the reading once its reason is given', async () => {
      store.currentApparatus = metered;
      updateApparatus.mockResolvedValue({});
      const user = userEvent.setup();
      renderAt('/apparatus/app-1/edit');
      await user.clear(await mileage());
      await user.click(screen.getByRole('button', { name: 'Save Changes' }));
      await waitFor(() => expect(updateApparatus).toHaveBeenCalledTimes(1));

      await user.type(screen.getByRole('textbox', { name: /Reason for Lowering/ }), 'Odometer removed');
      await user.click(screen.getByRole('button', { name: 'Save Changes' }));
      await waitFor(() => expect(updateApparatus).toHaveBeenCalledTimes(2));
      expect(updateApparatus.mock.calls[1]?.[1]).toMatchObject({
        currentMileage: null,
        readingCorrectionReason: 'Odometer removed',
      });
    });

    it('asks nothing for a higher reading, and leaves an untouched one out', async () => {
      store.currentApparatus = metered;
      updateApparatus.mockResolvedValue({});
      const user = userEvent.setup();
      renderAt('/apparatus/app-1/edit');
      await user.clear(await mileage());
      await user.type(await mileage(), '12001');
      expect(reason()).not.toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: 'Save Changes' }));
      await waitFor(() => expect(updateApparatus).toHaveBeenCalledTimes(1));
      const sent: unknown = updateApparatus.mock.calls[0]?.[1];
      expect(sent).toMatchObject({ currentMileage: 12001 });
      expect(sent).not.toHaveProperty('readingCorrectionReason');
      expect(sent).not.toHaveProperty('currentHours');
    });
  });

  it('caps the unit number at the server limit', async () => {
    renderAt('/apparatus/new');
    expect(await screen.findByRole('textbox', { name: /^Unit Number/ })).toHaveAttribute('maxlength', '50');
  });
});

describe('ApparatusFormPage shows what is on file', () => {
  beforeEach(() => {
    localStorage.setItem('has_session', 'true');
    updateApparatus.mockReset();
    updateApparatus.mockResolvedValue(existing);
  });

  afterEach(() => {
    store.currentApparatus = null;
  });

  it('fills the number boxes from decimals sent as text, and a stored 0', async () => {
    store.currentApparatus = { ...existing, currentHours: '1234.50', purchasePrice: '650000.00', currentMileage: 0 };
    renderAt('/apparatus/app-1/edit');
    expect(await screen.findByRole('spinbutton', { name: 'Current Hours' })).toHaveValue(1234.5);
    expect(screen.getByRole('spinbutton', { name: 'Purchase Price' })).toHaveValue(650000);
    expect(screen.getByRole('spinbutton', { name: 'Current Mileage' })).toHaveValue(0);
  });

  it('takes the current value the Overview shows', async () => {
    store.currentApparatus = { ...existing, currentValue: '90000.00' };
    renderAt('/apparatus/app-1/edit');
    expect(await screen.findByRole('spinbutton', { name: 'Current Value' })).toHaveValue(90000);
  });

  it('leaves a cleared minimum staffing empty and asks for it', async () => {
    store.currentApparatus = existing;
    const user = userEvent.setup();
    renderAt('/apparatus/app-1/edit');
    const box = await screen.findByRole('spinbutton', { name: /^Minimum Staffing/ });
    await user.clear(box);
    expect(box).toHaveValue(null);
    await user.click(screen.getByRole('button', { name: 'Save Changes' }));
    expect(await screen.findByText('Minimum staffing is required')).toBeInTheDocument();
  });

  it('shows the required EVOC level at a shared station without letting it change', async () => {
    store.currentApparatus = {
      ...existing,
      requiredEvocLevelId: 'evoc-2',
      requiredEvocLevel: { id: 'evoc-2', name: 'Engine', levelNumber: 2 },
    };
    const { unmount } = renderAt('/apparatus/app-1/edit');
    expect(await screen.findByRole('combobox', { name: /^Required EVOC Level/ })).toBeEnabled();
    unmount();
    useAuthStore.setState({ user: { station: { name: 'Bay', areas: ['apparatus'] } } as unknown as CurrentUser });
    try {
      renderAt('/apparatus/app-1/edit');
      const level = await screen.findByRole('combobox', { name: /^Required EVOC Level/ });
      expect(level).toHaveDisplayValue(/Engine/);
      expect(level).toBeDisabled();
    } finally {
      useAuthStore.setState({ user: null });
    }
  });

  it('offers no way back into service at a shared station', async () => {
    const offered = store.statuses;
    const down = { id: 'st-down', name: 'Down', requiresReason: false, isArchivedStatus: false, isAvailable: false };
    store.statuses = [...offered.map((s) => ({ ...s, isAvailable: true })), down];
    store.currentApparatus = { ...existing, statusId: down.id, statusRecord: down };
    try {
      const { unmount } = renderAt('/apparatus/app-1/edit');
      const elsewhere = await screen.findByRole('combobox', { name: /^Status/ });
      expect(within(elsewhere).getByRole('option', { name: 'In Service' })).toBeInTheDocument();
      expect(screen.queryByText(/back in service from your own/)).not.toBeInTheDocument();
      unmount();

      useAuthStore.setState({ user: { station: { name: 'Bay', areas: ['apparatus'] } } as unknown as CurrentUser });
      const view = renderAt('/apparatus/app-1/edit');
      const status = await screen.findByRole('combobox', { name: /^Status/ });
      expect(status).toHaveDisplayValue('Down');
      expect(within(status).queryByRole('option', { name: 'In Service' })).not.toBeInTheDocument();
      expect(screen.getByText(/back in service from your own/)).toBeInTheDocument();
      view.unmount();

      // One in service can still be taken out.
      store.currentApparatus = { ...existing, statusId: 'st-in', statusRecord: { id: 'st-in', isAvailable: true } };
      renderAt('/apparatus/app-1/edit');
      const working = await screen.findByRole('combobox', { name: /^Status/ });
      expect(within(working).getByRole('option', { name: 'Down' })).toBeInTheDocument();
      expect(within(working).getByRole('option', { name: 'In Service' })).toBeInTheDocument();
    } finally {
      store.statuses = offered;
      useAuthStore.setState({ user: null });
    }
  });

  it('names a type and status that are no longer offered', async () => {
    store.currentApparatus = {
      ...existing,
      apparatusTypeId: 'type-old',
      apparatusType: { id: 'type-old', name: 'Snorkel' },
      statusId: 'st-sold',
      statusRecord: { id: 'st-sold', name: 'Sold' },
      isArchived: true,
    };
    renderAt('/apparatus/app-1/edit');
    expect(await screen.findByRole('combobox', { name: /^Apparatus Type/ })).toHaveDisplayValue(/^Snorkel/);
    const status = screen.getByRole('combobox', { name: /^Status/ });
    expect(status).toHaveDisplayValue(/^Sold/);
    // It has left the fleet, and the server refuses it a working status.
    expect(within(status).queryByRole('option', { name: 'In Service' })).not.toBeInTheDocument();
  });
});
