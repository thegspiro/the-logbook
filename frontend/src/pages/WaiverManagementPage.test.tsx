/**
 * Waiver Management: what the create form offers, and what it sends.
 *
 * A leave of absence has no field saying whether it covers meetings or shifts;
 * every reader treats it as covering both. The form offered the two as
 * separate choices, so "Meeting Attendance" alone created a leave that also
 * excused every shift (workflow review W13).
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../test/utils';
import { useAuthStore } from '../stores/authStore';
import type { CurrentUser } from '../types/auth';

const mockListLeaves = vi.fn();
const mockListWaivers = vi.fn();
const mockCreateLeave = vi.fn();
const mockCreateWaiver = vi.fn();
const mockDeleteLeave = vi.fn();
const mockUpdateLeave = vi.fn();
const mockGetUsers = vi.fn();
const mockGetRequirements = vi.fn();

vi.mock('../services/api', () => ({
  memberStatusService: {
    listLeavesOfAbsence: (...args: unknown[]) => mockListLeaves(...args) as unknown,
    listTrainingWaivers: (...args: unknown[]) => mockListWaivers(...args) as unknown,
    createLeaveOfAbsence: (...args: unknown[]) => mockCreateLeave(...args) as unknown,
    createTrainingWaiver: (...args: unknown[]) => mockCreateWaiver(...args) as unknown,
    deleteLeaveOfAbsence: (...args: unknown[]) => mockDeleteLeave(...args) as unknown,
    updateLeaveOfAbsence: (...args: unknown[]) => mockUpdateLeave(...args) as unknown,
    deleteTrainingWaiver: vi.fn(),
  },
  userService: {
    getUsers: (...args: unknown[]) => mockGetUsers(...args) as unknown,
  },
  trainingService: {
    getRequirements: (...args: unknown[]) => mockGetRequirements(...args) as unknown,
  },
}));

vi.mock('../hooks/useRanks', () => ({
  useRanks: () => ({
    formatRank: (code: string | null | undefined) => (code === 'fire_chief' ? 'Chief' : (code ?? '')),
  }),
}));

const mockToastError = vi.fn();
vi.mock('react-hot-toast', () => ({
  default: { error: (...args: unknown[]) => mockToastError(...args) as unknown, success: vi.fn() },
}));

import { WaiverManagementPage } from './WaiverManagementPage';

const chief = { id: 'u1', username: 'cmorgan', full_name: 'Casey Morgan', rank: 'fire_chief', status: 'active' };

const leave = {
  id: 'loa-1',
  user_id: 'u1',
  leave_type: 'medical',
  reason: null,
  start_date: '2026-01-01',
  end_date: null,
  granted_by: null,
  granted_at: null,
  active: true,
  exempt_from_training_waiver: true,
  linked_training_waiver_id: null,
};

const fillAndSubmit = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.selectOptions(screen.getByLabelText('Member'), 'u1');
  await user.type(screen.getByLabelText('Start Date'), '2026-10-01');
  await user.type(screen.getByLabelText('End Date', { exact: true }), '2026-12-31');
  // The tab strip carries a "Create Waiver" button too; this is the form's.
  const submit = screen
    .getAllByRole('button', { name: 'Create Waiver' })
    .find((b) => b.getAttribute('type') === 'submit');
  await user.click(submit ?? document.body);
};

describe('WaiverManagementPage — creating a waiver (workflow review W13)', () => {
  beforeEach(() => {
    for (const m of [
      mockListLeaves,
      mockListWaivers,
      mockCreateLeave,
      mockCreateWaiver,
      mockGetUsers,
      mockGetRequirements,
      mockToastError,
    ]) {
      m.mockReset();
    }
    mockGetRequirements.mockResolvedValue([
      { id: 'req-drill', name: 'Monthly Drill Attendance' },
      { id: 'req-hours', name: 'Annual Fire Training Hours' },
    ]);
    mockListLeaves.mockResolvedValue([]);
    mockListWaivers.mockResolvedValue([]);
    mockCreateLeave.mockResolvedValue({});
    mockCreateWaiver.mockResolvedValue({});
    mockGetUsers.mockResolvedValue([chief]);
    window.history.replaceState({}, '', '/members/admin/waivers?tab=create');
  });

  it('offers meetings and shifts as one choice, because a leave covers both', async () => {
    renderWithRouter(<WaiverManagementPage />);

    const group = await screen.findByRole('group', { name: 'Applies To' });
    const boxes = within(group).getAllByRole('checkbox');
    expect(boxes).toHaveLength(2);
    expect(within(group).getByLabelText('Meeting Attendance & Shift Requirements')).toBeChecked();
    expect(within(group).queryByLabelText('Meeting Attendance')).not.toBeInTheDocument();
  });

  it('creates a leave that keeps training active when training is left out', async () => {
    const user = userEvent.setup();
    renderWithRouter(<WaiverManagementPage />);
    await screen.findByRole('group', { name: 'Applies To' });

    await user.click(screen.getByLabelText('Training Requirements'));
    await fillAndSubmit(user);

    await waitFor(() => expect(mockCreateLeave).toHaveBeenCalled());
    expect(mockCreateLeave.mock.calls[0]?.[0]).toMatchObject({ user_id: 'u1', exempt_from_training_waiver: true });
    expect(mockCreateWaiver).not.toHaveBeenCalled();
  });

  it('says so when the dates went onto a leave the member already has', async () => {
    mockCreateLeave.mockResolvedValue({ extended_existing: true });
    const user = userEvent.setup();
    renderWithRouter(<WaiverManagementPage />);
    await screen.findByRole('group', { name: 'Applies To' });

    await fillAndSubmit(user);

    expect(await screen.findByText(/is already on leave around these dates/)).toBeInTheDocument();
  });

  it('creates a standalone training waiver when only training is chosen', async () => {
    const user = userEvent.setup();
    renderWithRouter(<WaiverManagementPage />);
    await screen.findByRole('group', { name: 'Applies To' });

    await user.click(screen.getByLabelText('Meeting Attendance & Shift Requirements'));
    await fillAndSubmit(user);

    await waitFor(() => expect(mockCreateWaiver).toHaveBeenCalled());
    expect(mockCreateLeave).not.toHaveBeenCalled();
  });

  // Workflow review, training events: excusing one missed drill waived that day
  // for every requirement, and under a "full month" leave rule cut the member's
  // annual hours target. A training-only waiver can now name what it excuses.
  it('scopes a training-only waiver to the requirements ticked', async () => {
    const user = userEvent.setup();
    renderWithRouter(<WaiverManagementPage />);
    await screen.findByRole('group', { name: 'Applies To' });

    expect(screen.queryByRole('group', { name: 'Training requirements excused' })).not.toBeInTheDocument();
    await user.click(screen.getByLabelText('Meeting Attendance & Shift Requirements'));
    const scope = await screen.findByRole('group', { name: 'Training requirements excused' });
    await user.click(within(scope).getByLabelText('Monthly Drill Attendance'));
    await fillAndSubmit(user);

    await waitFor(() => expect(mockCreateWaiver).toHaveBeenCalled());
    expect(mockCreateWaiver.mock.calls[0]?.[0]).toMatchObject({ user_id: 'u1', requirement_ids: ['req-drill'] });
  });

  it('sends no requirement list when none is ticked, excusing every requirement', async () => {
    const user = userEvent.setup();
    renderWithRouter(<WaiverManagementPage />);
    await screen.findByRole('group', { name: 'Applies To' });

    await user.click(screen.getByLabelText('Meeting Attendance & Shift Requirements'));
    await fillAndSubmit(user);

    await waitFor(() => expect(mockCreateWaiver).toHaveBeenCalled());
    expect(mockCreateWaiver.mock.calls[0]?.[0]).not.toHaveProperty('requirement_ids');
  });

  it('labels the form and names each member by rank, not rank code', async () => {
    renderWithRouter(<WaiverManagementPage />);

    const member = await screen.findByLabelText('Member');
    expect(within(member).getByRole('option', { name: 'Casey Morgan (Chief)' })).toBeInTheDocument();
    expect(screen.getByLabelText('Waiver Type')).toBeInTheDocument();
    expect(screen.getByLabelText('Reason')).toBeInTheDocument();
  });
});

describe('WaiverManagementPage — deactivating and filtering (workflow review W13)', () => {
  beforeEach(() => {
    for (const m of [mockListLeaves, mockListWaivers, mockDeleteLeave, mockGetUsers, mockToastError]) {
      m.mockReset();
    }
    mockListLeaves.mockResolvedValue([leave]);
    mockListWaivers.mockResolvedValue([]);
    mockGetUsers.mockResolvedValue([chief]);
  });

  it("shows the server's reason when a deactivation is refused", async () => {
    const user = userEvent.setup();
    mockDeleteLeave.mockRejectedValue({ response: { status: 400, data: { detail: 'Leave already ended.' } } });
    window.history.replaceState({}, '', '/members/admin/waivers?tab=active');
    renderWithRouter(<WaiverManagementPage />);

    await user.click(await screen.findByRole('button', { name: 'Deactivate' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Deactivate' }));

    await waitFor(() => expect(mockToastError).toHaveBeenCalledWith('Leave already ended.'));
  });

  // Member lifecycle: a leave's dates could be changed only through the API.
  it('edits a leave from the active list and reloads it', async () => {
    const user = userEvent.setup();
    mockUpdateLeave.mockReset();
    mockUpdateLeave.mockResolvedValue({});
    window.history.replaceState({}, '', '/members/admin/waivers?tab=active');
    renderWithRouter(<WaiverManagementPage />);

    await user.click(await screen.findByRole('button', { name: 'Edit the leave for Casey Morgan' }));
    const dialog = screen.getByRole('dialog', { name: 'Edit leave — Casey Morgan' });
    expect(within(dialog).getByLabelText('Permanent (no end date)')).toBeChecked();
    await user.click(within(dialog).getByLabelText('Permanent (no end date)'));
    await user.type(within(dialog).getByLabelText('End date'), '2026-03-31');
    await user.click(within(dialog).getByRole('button', { name: 'Save leave' }));

    await waitFor(() =>
      expect(mockUpdateLeave).toHaveBeenCalledWith('loa-1', {
        start_date: '2026-01-01',
        end_date: '2026-03-31',
        reason: null,
      })
    );
    await waitFor(() => expect(mockListLeaves).toHaveBeenCalledTimes(2));
  });

  it('says which history filter is selected', async () => {
    const user = userEvent.setup();
    window.history.replaceState({}, '', '/members/admin/waivers?tab=history');
    renderWithRouter(<WaiverManagementPage />);

    const future = await screen.findByRole('button', { name: 'Future' });
    expect(screen.getByRole('button', { name: 'All' })).toHaveAttribute('aria-pressed', 'true');
    await user.click(future);
    expect(future).toHaveAttribute('aria-pressed', 'true');
  });
});

// Owner decision 2026-11-22/23: nobody excuses their own training. The server
// refuses a waiver for oneself and an edit of one's own; the form says so as
// soon as the officer picks themselves, rather than after a refused submit.
describe('WaiverManagementPage — a waiver for oneself', () => {
  const signedInAs = (id: string): CurrentUser => ({
    id,
    username: 'cmorgan',
    email: 'cmorgan@example.test',
    organization_id: 'org-1',
    timezone: 'UTC',
    roles: [],
    positions: [],
    rank: 'fire_chief',
    membership_type: null,
    permissions: ['training.manage'],
    is_active: true,
    email_verified: true,
    mfa_enabled: false,
    password_expired: false,
    must_change_password: false,
  });

  beforeEach(() => {
    for (const m of [
      mockListLeaves,
      mockListWaivers,
      mockCreateLeave,
      mockCreateWaiver,
      mockGetUsers,
      mockGetRequirements,
    ]) {
      m.mockReset();
    }
    mockGetRequirements.mockResolvedValue([]);
    mockListLeaves.mockResolvedValue([]);
    mockListWaivers.mockResolvedValue([]);
    mockGetUsers.mockResolvedValue([
      chief,
      { id: 'u2', username: 'jlee', full_name: 'Jordan Lee', rank: null, status: 'active' },
    ]);
    useAuthStore.setState({ user: signedInAs('u1') });
  });

  afterEach(() => {
    useAuthStore.setState({ user: null });
  });

  it('explains the refusal, points to a leave request, and does not submit', async () => {
    const user = userEvent.setup();
    window.history.replaceState({}, '', '/members/admin/waivers?tab=create');
    renderWithRouter(<WaiverManagementPage />);
    await screen.findByRole('group', { name: 'Applies To' });

    await fillAndSubmit(user);

    const note = screen.getByRole('note');
    expect(note).toHaveTextContent('You cannot excuse your own requirements');
    expect(within(note).getByRole('link', { name: 'submit a leave request' })).toHaveAttribute(
      'href',
      '/members/leave-requests'
    );
    const submit = screen
      .getAllByRole('button', { name: 'Create Waiver' })
      .find((b) => b.getAttribute('type') === 'submit');
    expect(submit).toBeDisabled();
    expect(mockCreateWaiver).not.toHaveBeenCalled();
    expect(mockCreateLeave).not.toHaveBeenCalled();
  });

  it('shows no such note for another member', async () => {
    const user = userEvent.setup();
    window.history.replaceState({}, '', '/members/admin/waivers?tab=create');
    renderWithRouter(<WaiverManagementPage />);
    await screen.findByRole('group', { name: 'Applies To' });

    await user.selectOptions(screen.getByLabelText('Member'), 'u2');
    expect(screen.queryByRole('note')).not.toBeInTheDocument();
  });

  it("offers no Edit on the officer's own leave, which only another officer may change", async () => {
    mockListLeaves.mockResolvedValue([leave, { ...leave, id: 'loa-2', user_id: 'u2' }]);
    window.history.replaceState({}, '', '/members/admin/waivers?tab=active');
    renderWithRouter(<WaiverManagementPage />);

    expect(await screen.findByRole('button', { name: 'Edit the leave for Jordan Lee' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit the leave for Casey Morgan' })).not.toBeInTheDocument();
  });
});

// App review B21 pass 7: the training waivers' load degraded every failure to
// an empty list, meant for the 403 a department without Training gets. A
// server error then hid every standalone training waiver as "No active waivers."
describe('WaiverManagementPage — when training waivers cannot be loaded', () => {
  beforeEach(() => {
    for (const m of [mockListLeaves, mockListWaivers, mockGetUsers, mockGetRequirements]) m.mockReset();
    useAuthStore.setState({
      user: {
        id: 'u1',
        username: 'cmorgan',
        email: 'cmorgan@example.test',
        organization_id: 'org-1',
        timezone: 'UTC',
        roles: [],
        positions: [],
        rank: null,
        membership_type: null,
        permissions: ['training.manage'],
        is_active: true,
        email_verified: true,
        mfa_enabled: false,
        password_expired: false,
        must_change_password: false,
      },
    });
    mockListLeaves.mockResolvedValue([]);
    mockGetUsers.mockResolvedValue([chief]);
    mockGetRequirements.mockResolvedValue([]);
    window.history.replaceState({}, '', '/members/admin/waivers?tab=active');
  });

  afterEach(() => {
    useAuthStore.setState({ user: null });
  });

  it('says so, instead of that there are none', async () => {
    mockListWaivers.mockRejectedValue({ response: { status: 500, data: { detail: 'Server error' } } });
    renderWithRouter(<WaiverManagementPage />);

    expect(await screen.findByText(/training waivers could not be loaded/i)).toBeInTheDocument();
    expect(screen.queryByText('No active waivers.')).not.toBeInTheDocument();
  });

  it('still shows the empty state where Training is off', async () => {
    mockListWaivers.mockRejectedValue({
      response: { status: 403, data: { detail: 'Module not enabled', code: 'LB-ORG-002' } },
    });
    renderWithRouter(<WaiverManagementPage />);

    expect(await screen.findByText('No active waivers.')).toBeInTheDocument();
    expect(screen.queryByText(/training waivers could not be loaded/i)).not.toBeInTheDocument();
  });

  it('retries a failed load and shows the resulting empty state', async () => {
    const user = userEvent.setup();
    mockListWaivers.mockRejectedValueOnce({ response: { status: 403 } }).mockResolvedValue([]);
    renderWithRouter(<WaiverManagementPage />);

    await user.click(await screen.findByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('No active waivers.')).toBeInTheDocument();
    expect(mockListWaivers).toHaveBeenCalledTimes(2);
  });
});

describe('WaiverManagementPage — what the lists say a waiver covers', () => {
  beforeEach(() => {
    useAuthStore.setState({ user: { id: 'u9', permissions: ['training.manage'] } as unknown as CurrentUser });
    for (const m of [mockListLeaves, mockListWaivers, mockGetUsers, mockGetRequirements, mockCreateWaiver])
      m.mockReset();
    mockGetUsers.mockResolvedValue([chief]);
    mockListLeaves.mockResolvedValue([]);
    mockListWaivers.mockResolvedValue([]);
    mockGetRequirements.mockResolvedValue([{ id: 'req-drill', name: 'Monthly Drill Attendance' }]);
  });

  afterEach(() => {
    useAuthStore.setState({ user: null });
    window.history.replaceState({}, '', '/');
  });

  it.each(['active', 'history'])('names the only requirements a limited waiver excuses (%s tab)', async (tab) => {
    mockListWaivers.mockResolvedValue([
      {
        id: 'w1',
        user_id: 'u1',
        waiver_type: 'medical',
        reason: null,
        start_date: '2026-01-01',
        end_date: null,
        requirement_ids: ['req-drill', 'req-retired'],
        granted_by: null,
        granted_at: null,
        active: true,
      },
    ]);
    window.history.replaceState({}, '', `/members/admin/waivers?tab=${tab}`);
    renderWithRouter(<WaiverManagementPage />);

    expect(await screen.findByText('Only: Monthly Drill Attendance, 1 requirement not named here')).toBeInTheDocument();
  });

  it('offers Edit in All Waivers for a leave that has not started, which the Active tab leaves out', async () => {
    mockListLeaves.mockResolvedValue([{ ...leave, start_date: '2999-01-01' }]);
    window.history.replaceState({}, '', '/members/admin/waivers?tab=history');
    renderWithRouter(<WaiverManagementPage />);

    expect(await screen.findByRole('button', { name: 'Edit the leave for Casey Morgan' })).toBeInTheDocument();
  });

  it('warns that a training waiver would excuse everything when the requirements cannot be listed', async () => {
    const user = userEvent.setup();
    mockGetRequirements.mockRejectedValueOnce(new Error('Network down'));
    window.history.replaceState({}, '', '/members/admin/waivers?tab=create');
    renderWithRouter(<WaiverManagementPage />);
    await screen.findByRole('group', { name: 'Applies To' });
    await user.click(screen.getByLabelText('Meeting Attendance & Shift Requirements'));

    const warning = await screen.findByRole('alert');
    expect(warning).toHaveTextContent('this waiver would excuse every one of them');
    await user.click(within(warning).getByRole('button', { name: 'Try again' }));

    const scope = await screen.findByRole('group', { name: 'Training requirements excused' });
    expect(within(scope).getByLabelText('Monthly Drill Attendance')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});
