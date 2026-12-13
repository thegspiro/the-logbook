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
  courses: [],
};

const TILLER = {
  id: 'd2',
  code: 'dept_tiller',
  label: 'Tiller Operator',
  description: null,
  holders: 2,
  seats: ['Tiller'],
  courses: [],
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

  it('sends the description alone when the name was not changed, so a rename made meanwhile stands', async () => {
    // Somebody else renamed it while this form was open; the answer says so.
    mockUpdate.mockResolvedValue(
      catalogue({ ...SWIMMER, label: 'Swiftwater Swimmer', description: 'Annual practical' }, TILLER)
    );
    const user = userEvent.setup();
    renderWithRouter(<DepartmentQualificationsPanel />);

    await user.click(await screen.findByRole('button', { name: 'Edit Rescue Swimmer' }));
    const description = screen.getByLabelText(/Description/);
    await user.clear(description);
    await user.type(description, 'Annual practical');
    await user.click(screen.getByRole('button', { name: 'Save qualification' }));

    // The name the form opened with is not sent back.
    await waitFor(() => expect(mockUpdate).toHaveBeenCalledWith('d1', { description: 'Annual practical' }));
    expect(await screen.findByText('Swiftwater Swimmer')).toBeInTheDocument();
  });

  // Owner decision, 2026-11-05: on a single-save form a value the record
  // cannot hold is not written, the rest saves, and the field stays flagged.
  describe('a rename the record cannot hold', () => {
    const edited = { ...SWIMMER, description: 'Annual practical' };

    const editDescription = async (user: ReturnType<typeof userEvent.setup>, name: string) => {
      await user.click(await screen.findByRole('button', { name: 'Edit Rescue Swimmer' }));
      const nameField = screen.getByLabelText('Name');
      await user.clear(nameField);
      if (name) await user.type(nameField, name);
      const description = screen.getByLabelText(/Description/);
      await user.clear(description);
      await user.type(description, 'Annual practical');
      await user.click(screen.getByRole('button', { name: 'Save qualification' }));
    };

    it('saves the description under the stored name when the name is cleared, and flags the name', async () => {
      mockUpdate.mockResolvedValue(catalogue(edited, TILLER));
      const user = userEvent.setup();
      renderWithRouter(<DepartmentQualificationsPanel />);

      await editDescription(user, '');

      // No name in the request: the server keeps whatever the name is now.
      await waitFor(() => expect(mockUpdate).toHaveBeenCalledWith('d1', { description: 'Annual practical' }));
      expect(mockUpdate).toHaveBeenCalledTimes(1);
      const alert = await screen.findByRole('alert');
      expect(alert).toHaveTextContent('A qualification needs a name.');
      expect(alert).toHaveTextContent('still called “Rescue Swimmer”');
      expect(alert).toHaveTextContent('The description was saved.');
      // The form stays open with what was typed, and the field itself is
      // marked and points at the reason.
      const nameField = screen.getByLabelText('Name');
      expect(nameField).toHaveValue('');
      expect(nameField).toHaveAttribute('aria-invalid', 'true');
      expect(nameField).toHaveAccessibleDescription(/A qualification needs a name\./);
      expect(screen.getByLabelText(/Description/)).toHaveValue('Annual practical');
    });

    it('resends without the name when the server refuses it, and shows the server’s reason', async () => {
      mockUpdate
        .mockRejectedValueOnce({
          response: {
            status: 400,
            data: { detail: "This department already has a qualification named 'Tiller Operator'." },
          },
        })
        .mockResolvedValueOnce(catalogue(edited, TILLER));
      const user = userEvent.setup();
      renderWithRouter(<DepartmentQualificationsPanel />);

      await editDescription(user, 'Tiller Operator');

      await waitFor(() => expect(mockUpdate).toHaveBeenCalledTimes(2));
      expect(mockUpdate).toHaveBeenNthCalledWith(1, 'd1', {
        label: 'Tiller Operator',
        description: 'Annual practical',
      });
      expect(mockUpdate).toHaveBeenNthCalledWith(2, 'd1', { description: 'Annual practical' });
      const alert = await screen.findByRole('alert');
      expect(alert).toHaveTextContent("already has a qualification named 'Tiller Operator'");
      expect(alert).toHaveTextContent('The description was saved.');
      expect(screen.getByLabelText('Name')).toHaveValue('Tiller Operator');
    });

    it('leaves a rename somebody else made in place, and says what it is called now', async () => {
      // The form opened on "Rescue Swimmer"; it has since been renamed.
      mockUpdate.mockResolvedValue(catalogue({ ...edited, label: 'Swiftwater Swimmer' }, TILLER));
      const user = userEvent.setup();
      renderWithRouter(<DepartmentQualificationsPanel />);

      await editDescription(user, '');

      await waitFor(() => expect(mockUpdate).toHaveBeenCalledWith('d1', { description: 'Annual practical' }));
      expect(await screen.findByRole('alert')).toHaveTextContent('still called “Swiftwater Swimmer”');
    });

    it('sends nothing when only the name was cleared', async () => {
      const user = userEvent.setup();
      renderWithRouter(<DepartmentQualificationsPanel />);

      await user.click(await screen.findByRole('button', { name: 'Edit Rescue Swimmer' }));
      await user.clear(screen.getByLabelText('Name'));
      await user.click(screen.getByRole('button', { name: 'Save qualification' }));

      const alert = await screen.findByRole('alert');
      expect(alert).toHaveTextContent('still called “Rescue Swimmer”');
      expect(alert).not.toHaveTextContent('The description was saved.');
      expect(mockUpdate).not.toHaveBeenCalled();
    });

    it('does not resend when the failure is not a refusal', async () => {
      mockUpdate.mockRejectedValue({ response: { status: 500, data: { detail: 'Server error' } } });
      const user = userEvent.setup();
      renderWithRouter(<DepartmentQualificationsPanel />);

      await editDescription(user, 'Swiftwater Swimmer');

      expect(await screen.findByRole('alert')).toBeInTheDocument();
      expect(mockUpdate).toHaveBeenCalledTimes(1);
    });
  });

  it('does not offer to delete one that a member holds or a seat requires', async () => {
    renderWithRouter(<DepartmentQualificationsPanel />);

    expect(await screen.findByRole('button', { name: 'Delete Tiller Operator' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Delete Rescue Swimmer' })).toBeEnabled();
  });

  it('does not offer to delete one a course certifies, and names the course', async () => {
    mockGet.mockResolvedValue(catalogue({ ...SWIMMER, courses: ['Swim Test'] }));
    renderWithRouter(<DepartmentQualificationsPanel />);

    expect(await screen.findByText(/certified by Swim Test/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Delete Rescue Swimmer' })).toBeDisabled();
  });

  describe('from the keyboard', () => {
    it('puts focus in the name when the form opens, and saves on Enter', async () => {
      mockCreate.mockResolvedValue(catalogue(SWIMMER, TILLER));
      const user = userEvent.setup();
      renderWithRouter(<DepartmentQualificationsPanel />);

      await user.click(await screen.findByRole('button', { name: 'Add' }));
      expect(screen.getByLabelText('Name')).toHaveFocus();
      await user.keyboard('Hazmat Technician{Enter}');

      await waitFor(() => expect(mockCreate).toHaveBeenCalledWith({ label: 'Hazmat Technician', description: null }));
      // Saved and closed: focus is back on the button that opened it.
      await waitFor(() => expect(screen.getByRole('button', { name: 'Add' })).toHaveFocus());
    });

    it('returns focus to the row’s Edit button when an edit is cancelled', async () => {
      const user = userEvent.setup();
      renderWithRouter(<DepartmentQualificationsPanel />);

      await user.click(await screen.findByRole('button', { name: 'Edit Tiller Operator' }));
      expect(screen.getByLabelText('Name')).toHaveFocus();
      await user.click(screen.getByRole('button', { name: 'Cancel' }));

      expect(screen.getByRole('button', { name: 'Edit Tiller Operator' })).toHaveFocus();
    });

    it('does not take focus when the page first loads', async () => {
      renderWithRouter(<DepartmentQualificationsPanel />);

      expect(await screen.findByRole('button', { name: 'Add' })).not.toHaveFocus();
    });

    it('ignores a second Enter while the first save is on its way', async () => {
      let finish: (value: QualificationCatalogue) => void = () => {};
      mockCreate.mockReturnValue(new Promise<QualificationCatalogue>((resolve) => (finish = resolve)));
      const user = userEvent.setup();
      renderWithRouter(<DepartmentQualificationsPanel />);

      await user.click(await screen.findByRole('button', { name: 'Add' }));
      await user.keyboard('Hazmat Technician{Enter}{Enter}');
      finish(catalogue(SWIMMER, TILLER));

      await waitFor(() => expect(screen.queryByLabelText('Name')).not.toBeInTheDocument());
      expect(mockCreate).toHaveBeenCalledTimes(1);
    });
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
    // Past the cache: nothing invalidated it, so it still holds the counts
    // that were wrong.
    expect(mockGet).toHaveBeenLastCalledWith({ fresh: true });
  });

  it('offers to try again when the list cannot be read', async () => {
    mockGet.mockRejectedValueOnce(new Error('offline'));
    const user = userEvent.setup();
    renderWithRouter(<DepartmentQualificationsPanel />);

    await user.click(await screen.findByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Rescue Swimmer')).toBeInTheDocument();
  });
});
