import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import toast from 'react-hot-toast';
import { renderWithRouter } from '../../test/utils';
import type { QualificationCatalogue } from '../../types/user';

const mockGet = vi.fn();
const mockCreate = vi.fn();
const mockUpdate = vi.fn();
const mockRemove = vi.fn();
vi.mock('../../services/api', () => ({
  qualificationCatalogueService: {
    get: (...args: unknown[]) => mockGet(...args) as unknown,
    create: (...args: unknown[]) => mockCreate(...args) as unknown,
    update: (...args: unknown[]) => mockUpdate(...args) as unknown,
    remove: (...args: unknown[]) => mockRemove(...args) as unknown,
  },
}));

vi.mock('react-hot-toast', () => ({
  default: { success: vi.fn(), error: vi.fn() },
}));

// Import AFTER mocks
import { DepartmentQualificationsPanel } from './DepartmentQualificationsPanel';

const BUILT_IN = [{ code: 'emt', label: 'EMT', positions: ['ems'] }];

const SWIMMER = {
  id: 'd1',
  code: 'dept_rescue_swimmer',
  label: 'Rescue Swimmer',
  description: 'Annual pool test',
  holders: 0,
  seats: [],
};

const TILLER = {
  id: 'd2',
  code: 'dept_tiller',
  label: 'Tiller Operator',
  description: null,
  holders: 2,
  seats: ['Tiller'],
};

const catalogue = (...department: QualificationCatalogue['department']): QualificationCatalogue => ({
  built_in: BUILT_IN,
  department,
});

describe('DepartmentQualificationsPanel', () => {
  beforeEach(() => {
    mockGet.mockReset();
    mockGet.mockResolvedValue(catalogue(SWIMMER, TILLER));
    mockCreate.mockReset();
    mockUpdate.mockReset();
    mockRemove.mockReset();
    vi.mocked(toast.error).mockReset();
  });

  it('lists each definition with who uses it, and the built-in ones beside them', async () => {
    renderWithRouter(<DepartmentQualificationsPanel />);

    expect(await screen.findByText('Rescue Swimmer')).toBeInTheDocument();
    expect(screen.getByText('Annual pool test')).toBeInTheDocument();
    expect(screen.getByText('0 members have it · no seat requires it yet')).toBeInTheDocument();
    expect(screen.getByText('2 members have it · qualifies for Tiller')).toBeInTheDocument();
    expect(screen.getByText('EMT')).toBeInTheDocument();
  });

  it('says so when none is defined', async () => {
    mockGet.mockResolvedValue(catalogue());
    renderWithRouter(<DepartmentQualificationsPanel />);

    expect(await screen.findByText('None defined yet.')).toBeInTheDocument();
  });

  it('adds one, sending the name trimmed and a blank description as null', async () => {
    mockGet.mockResolvedValue(catalogue());
    mockCreate.mockResolvedValue(catalogue(SWIMMER));
    const user = userEvent.setup();
    renderWithRouter(<DepartmentQualificationsPanel />);

    await user.click(await screen.findByRole('button', { name: /Add/ }));
    await user.type(screen.getByLabelText('Name'), '  Rescue Swimmer ');
    await user.click(screen.getByRole('button', { name: 'Save qualification' }));

    await waitFor(() => expect(mockCreate).toHaveBeenCalledWith({ label: 'Rescue Swimmer', description: null }));
    expect(await screen.findByText('Rescue Swimmer')).toBeInTheDocument();
  });

  it('refuses a blank name without calling the server', async () => {
    mockGet.mockResolvedValue(catalogue());
    const user = userEvent.setup();
    renderWithRouter(<DepartmentQualificationsPanel />);

    await user.click(await screen.findByRole('button', { name: /Add/ }));
    await user.click(screen.getByRole('button', { name: 'Save qualification' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Give the qualification a name.');
    expect(mockCreate).not.toHaveBeenCalled();
  });

  it('shows the server’s reason when a name is refused, and keeps the form open', async () => {
    mockGet.mockResolvedValue(catalogue());
    mockCreate.mockRejectedValue({
      response: { data: { detail: "'Paramedic' is already one of the built-in qualifications." } },
    });
    const user = userEvent.setup();
    renderWithRouter(<DepartmentQualificationsPanel />);

    await user.click(await screen.findByRole('button', { name: /Add/ }));
    await user.type(screen.getByLabelText('Name'), 'Paramedic');
    await user.click(screen.getByRole('button', { name: 'Save qualification' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('already one of the built-in qualifications');
    expect(screen.getByLabelText('Name')).toHaveValue('Paramedic');
  });

  it('renames one by its id, sending both fields', async () => {
    mockUpdate.mockResolvedValue(catalogue({ ...SWIMMER, label: 'Swiftwater Swimmer', description: null }, TILLER));
    const user = userEvent.setup();
    renderWithRouter(<DepartmentQualificationsPanel />);

    await user.click(await screen.findByRole('button', { name: 'Edit Rescue Swimmer' }));
    const name = screen.getByLabelText('Name');
    await user.clear(name);
    await user.type(name, 'Swiftwater Swimmer');
    await user.clear(screen.getByLabelText(/Description/));
    await user.click(screen.getByRole('button', { name: 'Save qualification' }));

    await waitFor(() =>
      expect(mockUpdate).toHaveBeenCalledWith('d1', { label: 'Swiftwater Swimmer', description: null })
    );
    expect(await screen.findByText('Swiftwater Swimmer')).toBeInTheDocument();
  });

  it('does not offer to delete one that a member holds or a seat requires', async () => {
    renderWithRouter(<DepartmentQualificationsPanel />);

    expect(await screen.findByRole('button', { name: 'Delete Tiller Operator' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Delete Rescue Swimmer' })).toBeEnabled();
  });

  it('deletes an unused one only after confirmation', async () => {
    mockRemove.mockResolvedValue(catalogue(TILLER));
    const user = userEvent.setup();
    renderWithRouter(<DepartmentQualificationsPanel />);

    await user.click(await screen.findByRole('button', { name: 'Delete Rescue Swimmer' }));
    expect(mockRemove).not.toHaveBeenCalled();
    await user.click(await screen.findByRole('button', { name: 'Delete' }));

    await waitFor(() => expect(mockRemove).toHaveBeenCalledWith('d1'));
    await waitFor(() => expect(screen.queryByText('Rescue Swimmer')).not.toBeInTheDocument());
  });

  it('reports the server’s refusal and re-reads the list when a delete is turned down', async () => {
    // Someone granted it between this screen loading and the click.
    mockRemove.mockRejectedValue({
      response: { data: { detail: "'Rescue Swimmer' cannot be deleted while 1 member has it on record." } },
    });
    const user = userEvent.setup();
    renderWithRouter(<DepartmentQualificationsPanel />);

    await user.click(await screen.findByRole('button', { name: 'Delete Rescue Swimmer' }));
    await user.click(await screen.findByRole('button', { name: 'Delete' }));

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('1 member has it on record')));
    await waitFor(() => expect(mockGet).toHaveBeenCalledTimes(2));
  });

  it('offers to try again when the list cannot be read', async () => {
    mockGet.mockRejectedValueOnce(new Error('offline'));
    const user = userEvent.setup();
    renderWithRouter(<DepartmentQualificationsPanel />);

    await user.click(await screen.findByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Rescue Swimmer')).toBeInTheDocument();
  });
});
