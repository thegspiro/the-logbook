import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../../test/utils';
import type { MemberQualification } from '../../types/user';

const mockList = vi.fn();
const mockSave = vi.fn();
const mockRemove = vi.fn();
const mockRestore = vi.fn();
const mockCatalogue = vi.fn();
vi.mock('../../services/api', () => ({
  memberQualificationService: {
    list: (...args: unknown[]) => mockList(...args) as unknown,
    save: (...args: unknown[]) => mockSave(...args) as unknown,
    remove: (...args: unknown[]) => mockRemove(...args) as unknown,
    restore: (...args: unknown[]) => mockRestore(...args) as unknown,
  },
  qualificationCatalogueService: {
    get: (...args: unknown[]) => mockCatalogue(...args) as unknown,
  },
}));

vi.mock('react-hot-toast', () => ({
  default: { success: vi.fn(), error: vi.fn() },
}));

// Import AFTER mocks
import { QualificationsSection } from './QualificationsSection';

const EMT: MemberQualification = {
  id: 'q1',
  user_id: 'u1',
  qualification_code: 'emt',
  label: 'EMT',
  positions: ['ems'],
  granted_on: '2019-05-01',
  expires_on: '2027-03-31',
  notes: 'State #42',
  source: 'manual',
  in_force: true,
};

const FROM_RECORD: MemberQualification = {
  ...EMT,
  id: 'q2',
  qualification_code: 'driver_operator',
  label: 'Driver / Operator',
  positions: ['driver'],
  notes: null,
  source: 'training_record',
  in_force: false,
};

const SWIMMER: MemberQualification = {
  ...EMT,
  id: 'q3',
  qualification_code: 'dept_rescue_swimmer',
  label: 'Rescue Swimmer',
  positions: [],
  notes: null,
  department_defined: true,
};

const CATALOGUE = {
  built_in: [],
  department: [
    { id: 'd1', code: 'dept_rescue_swimmer', label: 'Rescue Swimmer', description: null, holders: 0, seats: [] },
    { id: 'd2', code: 'dept_tiller', label: 'Tiller Operator', description: null, holders: 0, seats: [] },
  ],
};

// A member manager by default, which is who the card was built for; the
// training-manager cases say so.
const renderSection = (permissions: { members?: boolean; training?: boolean } = { members: true }) =>
  renderWithRouter(
    <QualificationsSection
      userId="u1"
      memberName="Pat Medic"
      tz="UTC"
      canManageMembers={permissions.members === true}
      canManageTraining={permissions.training === true}
    />
  );

describe('QualificationsSection', () => {
  beforeEach(() => {
    mockList.mockReset();
    mockList.mockResolvedValue([EMT, FROM_RECORD]);
    mockSave.mockReset();
    mockSave.mockResolvedValue([EMT]);
    mockRemove.mockReset();
    mockRemove.mockResolvedValue([FROM_RECORD]);
    mockRestore.mockReset();
    mockRestore.mockResolvedValue([EMT, FROM_RECORD]);
    mockCatalogue.mockReset();
    mockCatalogue.mockResolvedValue(CATALOGUE);
  });

  it('says when completed training also supports an entered card, and until when', async () => {
    mockList.mockResolvedValue([
      { ...EMT, training_supported: true, training_granted_on: '2026-01-05', training_expires_on: '2028-01-05' },
    ]);
    renderSection();

    expect(await screen.findByText(/Also supported by completed training until/)).toHaveTextContent('2028');
  });

  it('says so when that training never lapses', async () => {
    mockList.mockResolvedValue([{ ...EMT, training_supported: true, training_expires_on: null }]);
    renderSection();

    expect(await screen.findByText('Also supported by completed training, with no expiry')).toBeInTheDocument();
  });

  it('says nothing about training on a card it does not support', async () => {
    renderSection();

    expect(await screen.findByText('EMT')).toBeInTheDocument();
    expect(screen.queryByText(/Also supported by completed training/)).not.toBeInTheDocument();
  });

  it('lists each qualification with whether the scheduler counts it and where it came from', async () => {
    renderSection();

    expect(await screen.findByText('EMT')).toBeInTheDocument();
    expect(screen.getByText('In force')).toBeInTheDocument();
    expect(screen.getByText('Not in force')).toBeInTheDocument();
    expect(screen.getByText(/Entered directly/)).toBeInTheDocument();
    expect(screen.getByText(/From a training record/)).toBeInTheDocument();
    expect(mockList).toHaveBeenCalledWith('u1');
  });

  it('adds a licence the member already held, sending every field', async () => {
    mockList.mockResolvedValue([]);
    const user = userEvent.setup();
    renderSection();

    await user.click(await screen.findByRole('button', { name: /Add/ }));
    await user.selectOptions(screen.getByLabelText('Qualification'), 'paramedic');
    await user.type(screen.getByLabelText(/Granted/), '2016-09-15');
    await user.click(screen.getByRole('button', { name: 'Save qualification' }));

    await waitFor(() => expect(mockSave).toHaveBeenCalledTimes(1));
    // A blank expiry is an explicit null — "does not expire" — not an omitted key.
    expect(mockSave).toHaveBeenCalledWith('u1', 'paramedic', {
      granted_on: '2016-09-15',
      expires_on: null,
      notes: null,
    });
  });

  it('offers the officer-in-charge card and saves it with its expiry', async () => {
    // David: cleared to be the officer on a shift without holding a rank.
    mockList.mockResolvedValue([]);
    const user = userEvent.setup();
    renderSection();

    await user.click(await screen.findByRole('button', { name: /Add/ }));
    await user.selectOptions(screen.getByLabelText('Qualification'), 'officer_in_charge');
    await user.type(screen.getByLabelText(/Granted/), '2026-01-10');
    await user.type(screen.getByLabelText(/Expires/), '2028-01-10');
    await user.click(screen.getByRole('button', { name: 'Save qualification' }));

    await waitFor(() => expect(mockSave).toHaveBeenCalledTimes(1));
    expect(mockSave).toHaveBeenCalledWith('u1', 'officer_in_charge', {
      granted_on: '2026-01-10',
      expires_on: '2028-01-10',
      notes: null,
    });
  });

  it('refuses an expiry before the grant date without calling the server', async () => {
    mockList.mockResolvedValue([]);
    const user = userEvent.setup();
    renderSection();

    await user.click(await screen.findByRole('button', { name: /Add/ }));
    await user.selectOptions(screen.getByLabelText('Qualification'), 'emt');
    await user.type(screen.getByLabelText(/Granted/), '2020-01-01');
    await user.type(screen.getByLabelText(/Expires/), '2019-01-01');
    await user.click(screen.getByRole('button', { name: 'Save qualification' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('cannot be before');
    expect(mockSave).not.toHaveBeenCalled();
  });

  it('warns that editing a record-derived grant makes it a direct entry', async () => {
    const user = userEvent.setup();
    renderSection();

    await user.click(await screen.findByRole('button', { name: 'Edit Driver / Operator' }));

    expect(screen.getByText(/voiding that record will no longer remove it/)).toBeInTheDocument();
    await user.clear(screen.getByLabelText(/Expires/));
    await user.click(screen.getByRole('button', { name: 'Save qualification' }));
    await waitFor(() =>
      expect(mockSave).toHaveBeenCalledWith('u1', 'driver_operator', {
        granted_on: '2019-05-01',
        expires_on: null,
        notes: null,
      })
    );
  });

  it('removes a qualification only after confirmation', async () => {
    const user = userEvent.setup();
    renderSection();

    await user.click(await screen.findByRole('button', { name: 'Remove EMT' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/Pat Medic will no longer be cleared/)).toBeInTheDocument();
    expect(mockRemove).not.toHaveBeenCalled();

    await user.click(within(dialog).getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(mockRemove).toHaveBeenCalledWith('u1', 'emt', 'manual', undefined));
  });

  it('withdraws a card from a training record, with the reason given', async () => {
    const user = userEvent.setup();
    renderSection();

    await user.click(await screen.findByRole('button', { name: 'Withdraw Driver / Operator' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/Completing the course again will not bring it back/)).toBeInTheDocument();
    await user.type(within(dialog).getByLabelText(/Reason/), '  Licence suspended  ');
    await user.click(within(dialog).getByRole('button', { name: 'Withdraw' }));

    await waitFor(() =>
      expect(mockRemove).toHaveBeenCalledWith('u1', 'driver_operator', 'training_record', 'Licence suspended')
    );
  });

  it('withdraws without a reason when none is typed', async () => {
    const user = userEvent.setup();
    renderSection();

    await user.click(await screen.findByRole('button', { name: 'Withdraw Driver / Operator' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Withdraw' }));

    await waitFor(() => expect(mockRemove).toHaveBeenCalledWith('u1', 'driver_operator', 'training_record', undefined));
  });

  it('shows a withdrawn card as withdrawn, by whom and why, and offers to restore it', async () => {
    mockList.mockResolvedValue([
      {
        ...FROM_RECORD,
        withdrawn: true,
        withdrawn_at: '2026-12-01T15:00:00Z',
        withdrawn_by_name: 'Sam Chief',
        withdrawn_reason: 'Licence suspended',
      },
    ]);
    const user = userEvent.setup();
    renderSection();

    expect(await screen.findByText('Withdrawn')).toBeInTheDocument();
    expect(screen.getByText(/by Sam Chief: Licence suspended/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Withdraw Driver/ })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Restore Driver / Operator' }));
    const dialog = await screen.findByRole('dialog');
    expect(mockRestore).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole('button', { name: 'Restore' }));

    await waitFor(() => expect(mockRestore).toHaveBeenCalledWith('u1', 'driver_operator'));
  });

  it('reads the list again when a removal is refused', async () => {
    mockRemove.mockRejectedValue({ response: { status: 409, data: { detail: 'This qualification has changed.' } } });
    const user = userEvent.setup();
    renderSection();

    await user.click(await screen.findByRole('button', { name: 'Remove EMT' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Remove' }));

    await waitFor(() => expect(mockList).toHaveBeenCalledTimes(2));
  });
  it('puts focus in the form when it opens, saves on Enter, and hands focus back', async () => {
    mockList.mockResolvedValue([]);
    mockSave.mockResolvedValue([]);
    const user = userEvent.setup();
    renderSection();

    await user.click(await screen.findByRole('button', { name: /Add/ }));
    expect(screen.getByLabelText('Qualification')).toHaveFocus();
    await user.selectOptions(screen.getByLabelText('Qualification'), 'paramedic');
    await user.type(screen.getByLabelText(/Granted/), '2016-09-15{Enter}');

    await waitFor(() => expect(mockSave).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByRole('button', { name: /Add/ })).toHaveFocus());
  });

  describe('the department’s own qualifications', () => {
    const optionLabels = () =>
      within(screen.getByLabelText('Qualification'))
        .getAllByRole('option')
        .map((option) => option.textContent);

    it('offers a member manager both kinds', async () => {
      mockList.mockResolvedValue([]);
      const user = userEvent.setup();
      renderSection({ members: true });

      await user.click(await screen.findByRole('button', { name: /Add/ }));
      await waitFor(() => expect(optionLabels()).toContain('Rescue Swimmer'));
      expect(optionLabels()).toContain('Paramedic');
      expect(optionLabels()).toContain('Tiller Operator');
    });

    it('offers a training manager only the department’s own', async () => {
      mockList.mockResolvedValue([]);
      const user = userEvent.setup();
      renderSection({ training: true });

      await user.click(await screen.findByRole('button', { name: /Add/ }));
      expect(optionLabels()).toEqual(['Select…', 'Rescue Swimmer', 'Tiller Operator']);
    });

    it('saves one under its own code', async () => {
      mockList.mockResolvedValue([]);
      mockSave.mockResolvedValue([SWIMMER]);
      const user = userEvent.setup();
      renderSection({ training: true });

      await user.click(await screen.findByRole('button', { name: /Add/ }));
      await user.selectOptions(screen.getByLabelText('Qualification'), 'dept_rescue_swimmer');
      await user.click(screen.getByRole('button', { name: 'Save qualification' }));

      await waitFor(() =>
        expect(mockSave).toHaveBeenCalledWith('u1', 'dept_rescue_swimmer', {
          granted_on: null,
          expires_on: null,
          notes: null,
        })
      );
      expect(await screen.findByText('Rescue Swimmer')).toBeInTheDocument();
    });

    it('lets a training manager change the department’s own and only read the built-in ones', async () => {
      mockList.mockResolvedValue([EMT, SWIMMER]);
      renderSection({ training: true });

      expect(await screen.findByRole('button', { name: 'Edit Rescue Swimmer' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Remove Rescue Swimmer' })).toBeInTheDocument();
      // Listed, so the training manager can see what the member holds...
      expect(screen.getByText('EMT')).toBeInTheDocument();
      // ...but the server would refuse the change, so it is not offered.
      expect(screen.queryByRole('button', { name: 'Edit EMT' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Remove EMT' })).not.toBeInTheDocument();
    });

    it('offers a training manager no Add when the department has defined none', async () => {
      mockList.mockResolvedValue([EMT]);
      mockCatalogue.mockResolvedValue({ built_in: [], department: [] });
      renderSection({ training: true });

      expect(await screen.findByText('EMT')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /Add/ })).not.toBeInTheDocument();
    });

    it('still offers the built-in ones when the catalogue cannot be read', async () => {
      mockList.mockResolvedValue([]);
      mockCatalogue.mockRejectedValue(new Error('offline'));
      const user = userEvent.setup();
      renderSection({ members: true });

      await user.click(await screen.findByRole('button', { name: /Add/ }));
      expect(optionLabels()).toContain('Paramedic');
      expect(optionLabels()).not.toContain('Rescue Swimmer');
    });
  });
});
