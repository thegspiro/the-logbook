/**
 * How a converted member gets their password.
 *
 * The dialog used to offer a single "Send welcome email" checkbox and report
 * "Conversion Complete" either way — so a department without email, or an
 * email that failed to send, produced a member with a password nobody knew
 * and no sign of it. It now asks how the password will reach them, withdraws
 * the email option when email cannot send, and says what is left to do.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AxiosError, AxiosHeaders } from 'axios';
import type { AxiosResponse } from 'axios';
import { ConfirmProvider } from '../../../contexts/ConfirmContext';
import type { Applicant } from '../types';

const mockConvertToMember = vi.fn();
const mockGetWelcomeEmailAvailability = vi.fn();
const mockRefreshPipelineView = vi.fn();
const mockGetPipeline = vi.fn();
const mockGetTierNames = vi.fn();

vi.mock('../services/api', () => ({
  applicantService: {
    convertToMember: (...args: unknown[]) => mockConvertToMember(...args) as unknown,
  },
  pipelineService: {
    getPipeline: (...args: unknown[]) => mockGetPipeline(...args) as unknown,
  },
}));
vi.mock('../../../services/api', () => ({
  userService: {
    getWelcomeEmailAvailability: (...args: unknown[]) => mockGetWelcomeEmailAvailability(...args) as unknown,
  },
  // The Starting status control lists the department's own tiers.
  memberStatusService: {
    getTierNames: (...args: unknown[]) => mockGetTierNames(...args) as unknown,
  },
}));
// The pipeline on screen, whose conversion rule pre-fills class and status.
const currentPipeline = {
  id: 'pipe-1',
  conversion_config: {
    operational: { member_class: 'operational', member_status: 'probationary' },
    administrative: { member_class: 'administrative', member_status: 'probationary' },
  },
};
vi.mock('../store/prospectiveMembersStore', () => ({
  useProspectiveMembersStore: () => ({ refreshPipelineView: mockRefreshPipelineView, currentPipeline }),
}));
vi.mock('./TargetRolePicker', () => ({ default: () => null }));
const mockUseRanks = vi.fn();
vi.mock('../../../hooks/useRanks', () => ({ useRanks: (...args: unknown[]) => mockUseRanks(...args) as unknown }));
vi.mock('../../../hooks/useTimezone', () => ({ useTimezone: () => 'UTC' }));
vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }));

import { ConversionModal } from './ConversionModal';

const applicant: Applicant = {
  id: 'p1',
  pipeline_id: 'pipe-1',
  first_name: 'Devon',
  last_name: 'Marsh',
  email: 'devon@example.org',
  current_stage_id: 'stage-3',
  stage_entered_at: '2026-09-01T12:00:00Z',
  status: 'active',
  stage_history: [],
  total_stages: 3,
  last_activity_at: '2026-09-01T12:00:00Z',
  target_membership_type: 'regular',
  created_at: '2026-09-01T12:00:00Z',
  updated_at: '2026-09-01T12:00:00Z',
};

const openStepTwo = async (user: ReturnType<typeof userEvent.setup>) => {
  render(<ConversionModal isOpen onClose={vi.fn()} applicant={applicant} />, { wrapper: ConfirmProvider });
  await user.click(screen.getByRole('button', { name: /continue/i }));
};

const emailOption = () => screen.getByRole('radio', { name: /email them a link to choose a password/i });
const setNowOption = () => screen.getByRole('radio', { name: /set an initial password now/i });
const laterOption = () => screen.getByRole('radio', { name: /set it later/i });
const convert = () => screen.getByRole('button', { name: /convert to member/i });

beforeEach(() => {
  vi.clearAllMocks();
  mockGetWelcomeEmailAvailability.mockReset();
  mockGetWelcomeEmailAvailability.mockResolvedValue({ available: true });
  mockUseRanks.mockReset();
  mockUseRanks.mockReturnValue({
    rankOptions: [
      { value: 'firefighter', label: 'Firefighter' },
      { value: 'fire_chief', label: 'Fire Chief', disabled: true },
    ],
    loading: false,
    failed: false,
  });
  mockGetTierNames.mockReset();
  mockGetTierNames.mockResolvedValue([]);
  mockConvertToMember.mockReset();
  mockConvertToMember.mockResolvedValue({
    applicant_id: 'p1',
    user_id: 'u-new',
    membership_type: 'regular',
    message: 'Prospect Devon Marsh transferred to membership as dmarsh',
    membership_number: 'FF-104',
    welcome_email_sent: true,
  });
  mockRefreshPipelineView.mockResolvedValue(undefined);
});

// The rank was a free-text box: a name typed as the screens show it, a rank not
// on the ladder and one above the coordinator's own access all read as fine
// until the server refused the conversion.
describe('the starting rank', () => {
  it("offers the department's ranks, and greys out one the coordinator cannot give", async () => {
    const user = userEvent.setup();
    await openStepTwo(user);

    const rank = screen.getByRole('combobox', { name: 'Rank' });
    expect(screen.getByRole('option', { name: 'Fire Chief (grants access you do not have)' })).toBeDisabled();

    await user.selectOptions(rank, 'Firefighter');
    await user.click(convert());
    await waitFor(() => expect(mockConvertToMember).toHaveBeenCalled());
    expect(mockConvertToMember.mock.calls[0]?.[1]).toHaveProperty('rank', 'firefighter');
  });

  it('says so when the ranks could not be read', async () => {
    mockUseRanks.mockReturnValue({ rankOptions: [], loading: false, failed: true });
    await openStepTwo(userEvent.setup());

    expect(screen.getByText(/rank list could not be loaded/i)).toBeInTheDocument();
  });
});

describe('when email can send', () => {
  it('defaults to emailing a link to choose a password', async () => {
    const user = userEvent.setup();
    await openStepTwo(user);
    await waitFor(() => expect(mockGetWelcomeEmailAvailability).toHaveBeenCalled());

    expect(emailOption()).toBeChecked();
    expect(emailOption()).toBeEnabled();

    await user.click(convert());

    await waitFor(() => expect(mockConvertToMember).toHaveBeenCalled());
    const payload = mockConvertToMember.mock.calls[0]?.[1] as Record<string, unknown>;
    expect(payload.send_welcome_email).toBe(true);
    expect(payload.password).toBeUndefined();
    expect(await screen.findByText(/welcome email with a link to choose a password was sent/i)).toBeInTheDocument();
  });

  it('says so when the welcome email did not go out', async () => {
    mockConvertToMember.mockResolvedValue({
      applicant_id: 'p1',
      user_id: 'u-new',
      membership_type: 'regular',
      message: 'done',
      welcome_email_sent: false,
    });
    const user = userEvent.setup();
    await openStepTwo(user);
    await waitFor(() => expect(mockGetWelcomeEmailAvailability).toHaveBeenCalled());

    await user.click(convert());

    const warning = await screen.findByRole('alert');
    expect(warning).toHaveTextContent(/could not be sent/i);
    expect(warning).toHaveTextContent(/reset password/i);
  });

  it('reports a Google account created with its password delivered', async () => {
    mockConvertToMember.mockResolvedValue({
      applicant_id: 'p1',
      user_id: 'u-new',
      membership_type: 'regular',
      message: 'done',
      welcome_email_sent: true,
      google_account: {
        status: 'created',
        email: 'devon.marsh@firedept.org',
        credentials_sent: true,
        last_error: null,
      },
    });
    const user = userEvent.setup();
    await openStepTwo(user);
    await user.click(convert());

    expect(await screen.findByText(/Google account devon\.marsh@firedept\.org was created/)).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('warns when the Google account was not created, without failing the conversion', async () => {
    mockConvertToMember.mockResolvedValue({
      applicant_id: 'p1',
      user_id: 'u-new',
      membership_type: 'regular',
      message: 'done',
      welcome_email_sent: true,
      google_account: {
        status: 'failed',
        email: 'devon.marsh@firedept.org',
        credentials_sent: false,
        last_error: 'No licenses left.',
      },
    });
    const user = userEvent.setup();
    await openStepTwo(user);
    await user.click(convert());

    const warning = await screen.findByRole('alert');
    expect(warning).toHaveTextContent(/was not created/);
    expect(warning).toHaveTextContent('No licenses left.');
    expect(screen.getByText('Conversion Complete')).toBeInTheDocument();
  });

  it('shows the membership number the server assigned', async () => {
    const user = userEvent.setup();
    await openStepTwo(user);
    await user.click(convert());

    expect(await screen.findByText('Membership #: FF-104')).toBeInTheDocument();
  });
});

// App review B9 pass 7, MP2-24: Escape and the header X closed the dialog
// while a conversion was running, so its result panel was never seen.
describe('while a conversion is running', () => {
  it('does not close on Escape or the close button', async () => {
    mockConvertToMember.mockReturnValue(new Promise(() => undefined));
    const onClose = vi.fn();
    const user = userEvent.setup();
    render(<ConversionModal isOpen onClose={onClose} applicant={applicant} />, { wrapper: ConfirmProvider });
    await user.click(screen.getByRole('button', { name: /continue/i }));
    await waitFor(() => expect(mockGetWelcomeEmailAvailability).toHaveBeenCalled());
    await user.click(convert());
    await waitFor(() => expect(mockConvertToMember).toHaveBeenCalled());

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.getByRole('button', { name: 'Close dialog' })).toBeDisabled();

    expect(onClose).not.toHaveBeenCalled();
  });
});

describe('when email cannot send', () => {
  beforeEach(() => {
    mockGetWelcomeEmailAvailability.mockReset();
    mockGetWelcomeEmailAvailability.mockResolvedValue({ available: false });
  });

  it('withdraws the email option and moves to setting a password', async () => {
    const user = userEvent.setup();
    await openStepTwo(user);

    await waitFor(() => expect(emailOption()).toBeDisabled());
    expect(setNowOption()).toBeChecked();
    expect(screen.getByText(/email isn't set up for this department/i)).toBeInTheDocument();
  });

  it('will not convert with a password that is too short or does not match', async () => {
    const user = userEvent.setup();
    await openStepTwo(user);
    await waitFor(() => expect(setNowOption()).toBeChecked());

    await user.type(screen.getByLabelText('Password'), 'short');
    await user.click(convert());
    expect(screen.getByRole('alert')).toHaveTextContent(/at least 12 characters/i);

    await user.clear(screen.getByLabelText('Password'));
    await user.type(screen.getByLabelText('Password'), 'Hydrant$Blue947');
    await user.type(screen.getByLabelText('Confirm password'), 'Hydrant$Blue948');
    await user.click(convert());
    expect(screen.getByRole('alert')).toHaveTextContent(/do not match/i);

    expect(mockConvertToMember).not.toHaveBeenCalled();
  });

  it('sends the chosen password and no welcome email', async () => {
    const user = userEvent.setup();
    await openStepTwo(user);
    await waitFor(() => expect(setNowOption()).toBeChecked());

    await user.type(screen.getByLabelText('Password'), 'Hydrant$Blue947');
    await user.type(screen.getByLabelText('Confirm password'), 'Hydrant$Blue947');
    await user.click(convert());

    await waitFor(() => expect(mockConvertToMember).toHaveBeenCalled());
    const payload = mockConvertToMember.mock.calls[0]?.[1] as Record<string, unknown>;
    expect(payload.password).toBe('Hydrant$Blue947');
    expect(payload.send_welcome_email).toBe(false);
    expect(await screen.findByText(/give devon marsh the password you set/i)).toBeInTheDocument();
  });

  it('can still convert now and leave the password for later', async () => {
    const user = userEvent.setup();
    await openStepTwo(user);
    await waitFor(() => expect(setNowOption()).toBeChecked());

    await user.click(laterOption());
    await user.click(convert());

    await waitFor(() => expect(mockConvertToMember).toHaveBeenCalled());
    const payload = mockConvertToMember.mock.calls[0]?.[1] as Record<string, unknown>;
    expect(payload.send_welcome_email).toBe(false);
    expect(payload.password).toBeUndefined();
    expect(await screen.findByRole('alert')).toHaveTextContent(/no password they know yet/i);
  });
});

it('no longer reads "Step 3 of 2" once the conversion is done', async () => {
  const user = userEvent.setup();
  await openStepTwo(user);
  await user.click(convert());

  await screen.findByText('Conversion Complete');
  expect(screen.queryByText(/step 3 of 2/i)).not.toBeInTheDocument();
});

describe('what the applicant becomes', () => {
  // Pre-filled from the pipeline's conversion rule for the applicant's track,
  // the same rule automatic conversion applies.
  const openFor = async (user: ReturnType<typeof userEvent.setup>, overrides: Partial<Applicant>) => {
    render(<ConversionModal isOpen onClose={vi.fn()} applicant={{ ...applicant, ...overrides }} />, {
      wrapper: ConfirmProvider,
    });
    await user.click(screen.getByRole('button', { name: /continue/i }));
  };
  const classSelect = () => screen.getByRole('combobox', { name: 'Member class' });
  const statusSelect = () => screen.getByRole('combobox', { name: 'Starting status' });

  beforeEach(() => {
    mockGetPipeline.mockReset();
    mockGetTierNames.mockReset();
    mockGetTierNames.mockResolvedValue([]);
  });

  // Owner decision 2026-11-01: the department's own tiers are offered, by the
  // department's names, beside the two built-in starting statuses.
  it("offers the department's own tiers and sends the one chosen", async () => {
    mockGetTierNames.mockResolvedValue([
      { id: 'probationary', name: 'Probationary' },
      { id: 'active', name: 'Active Member' },
      { id: 'cadet', name: 'Cadet' },
    ]);
    const user = userEvent.setup();
    await openFor(user, { target_membership_type: 'regular' });

    expect(await screen.findByRole('option', { name: 'Cadet' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Active Member' })).toHaveValue('regular');

    await user.selectOptions(statusSelect(), 'cadet');
    await user.click(convert());

    await waitFor(() => expect(mockConvertToMember).toHaveBeenCalled());
    const payload = mockConvertToMember.mock.calls[0]?.[1] as Record<string, unknown>;
    expect(payload).toMatchObject({ member_class: 'operational', member_status: 'cadet' });
  });

  it("starts from the pipeline's rule for an administrative applicant", async () => {
    const user = userEvent.setup();
    await openFor(user, { target_membership_type: 'administrative' });

    expect(classSelect()).toHaveValue('administrative');
    expect(statusSelect()).toHaveValue('probationary');

    await user.click(convert());

    await waitFor(() => expect(mockConvertToMember).toHaveBeenCalled());
    const payload = mockConvertToMember.mock.calls[0]?.[1] as Record<string, unknown>;
    expect(payload).toMatchObject({ member_class: 'administrative', member_status: 'probationary' });
  });

  it('can be changed for this one applicant', async () => {
    const user = userEvent.setup();
    await openFor(user, { target_membership_type: 'regular' });
    expect(classSelect()).toHaveValue('operational');

    await user.selectOptions(classSelect(), 'social');
    await user.selectOptions(statusSelect(), 'regular');
    await user.click(convert());

    await waitFor(() => expect(mockConvertToMember).toHaveBeenCalled());
    const payload = mockConvertToMember.mock.calls[0]?.[1] as Record<string, unknown>;
    expect(payload).toMatchObject({ member_class: 'social', member_status: 'regular' });
  });

  it("reads another pipeline's rule from the server", async () => {
    mockGetPipeline.mockResolvedValue({
      id: 'pipe-2',
      conversion_config: {
        operational: { member_class: 'operational', member_status: 'regular' },
        administrative: { member_class: 'administrative', member_status: 'regular' },
      },
    });
    const user = userEvent.setup();
    await openFor(user, { pipeline_id: 'pipe-2', target_membership_type: 'regular' });

    await waitFor(() => expect(statusSelect()).toHaveValue('regular'));
    expect(mockGetPipeline).toHaveBeenCalledWith('pipe-2');
  });

  it('waits for a choice when the rule cannot be read', async () => {
    mockGetPipeline.mockRejectedValue(new Error('offline'));
    const user = userEvent.setup();
    await openFor(user, { pipeline_id: 'pipe-2' });

    await waitFor(() => expect(mockGetPipeline).toHaveBeenCalled());
    expect(classSelect()).toHaveValue('');
    expect(convert()).toBeDisabled();
  });
});

describe('what the dialog must not drop or misreport', () => {
  const openWith = (overrides: Partial<Applicant>) =>
    render(<ConversionModal isOpen onClose={vi.fn()} applicant={{ ...applicant, ...overrides }} />, {
      wrapper: ConfirmProvider,
    });

  it('refuses half an emergency contact instead of converting without it', async () => {
    const user = userEvent.setup();
    await openStepTwo(user);
    await user.type(screen.getByLabelText('Emergency contact name'), 'Sam Marsh');
    await user.click(convert());

    expect(mockConvertToMember).not.toHaveBeenCalled();

    await user.type(screen.getByLabelText('Emergency contact phone'), '555-0100');
    await user.click(convert());
    await waitFor(() => expect(mockConvertToMember).toHaveBeenCalledTimes(1));
  });

  it('asks for the note the last stage requires before converting', async () => {
    const user = userEvent.setup();
    openWith({
      current_stage_type: 'manual_approval',
      current_stage_required: true,
      current_stage_config: { approver_roles: [], require_notes: true },
    });
    await user.click(screen.getByRole('button', { name: /continue/i }));
    expect(screen.getByText(/Notes \(required by this stage\)/)).toBeInTheDocument();
    await user.click(convert());

    expect(mockConvertToMember).not.toHaveBeenCalled();
  });

  it('says a skipped stage was skipped', () => {
    openWith({
      stage_history: [
        {
          id: 'h1',
          stage_id: 's1',
          stage_name: 'Background Check',
          stage_type: 'manual_approval',
          status: 'skipped',
          entered_at: '2026-08-01T12:00:00Z',
          completed_at: '2026-08-02T12:00:00Z',
          artifacts: [],
        },
      ],
    });

    expect(screen.getByText(/Background Check \(skipped\)/)).toBeInTheDocument();
  });
});

describe('an applicant with the name of an existing member', () => {
  const refusal = (detail: unknown) =>
    new AxiosError('Conflict', 'ERR_BAD_REQUEST', undefined, undefined, {
      status: 409,
      statusText: 'Conflict',
      data: { detail },
      headers: {},
      config: { headers: new AxiosHeaders() },
    } as AxiosResponse);
  const nameMatch = refusal({ reason: 'name_match', message: 'A member with this name is on file.' });

  it('asks, and converts once the coordinator says it is another person', async () => {
    mockConvertToMember.mockRejectedValueOnce(nameMatch);
    const user = userEvent.setup();
    await openStepTwo(user);
    await user.click(convert());

    expect(await screen.findByText('A member with this name is on file.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Different person, convert' }));

    expect(await screen.findByText('Conversion Complete')).toBeInTheDocument();
    expect(mockConvertToMember).toHaveBeenCalledTimes(2);
    expect(mockConvertToMember.mock.calls[0]?.[1]).not.toHaveProperty('confirm_name_match');
    expect(mockConvertToMember.mock.calls[1]?.[1]).toMatchObject({ confirm_name_match: true });
  });

  it('converts nobody when the coordinator goes back to check', async () => {
    mockConvertToMember.mockRejectedValueOnce(nameMatch);
    const user = userEvent.setup();
    await openStepTwo(user);
    await user.click(convert());
    await user.click(await screen.findByRole('button', { name: 'Go back and check' }));

    await waitFor(() => expect(convert()).toBeEnabled());
    expect(mockConvertToMember).toHaveBeenCalledTimes(1);
  });

  it('does not offer to go on when the email matches', async () => {
    mockConvertToMember.mockRejectedValueOnce(refusal('A member already uses this email'));
    const user = userEvent.setup();
    await openStepTwo(user);
    await user.click(convert());

    await waitFor(() => expect(convert()).toBeEnabled());
    expect(screen.queryByRole('button', { name: 'Different person, convert' })).not.toBeInTheDocument();
    expect(mockConvertToMember).toHaveBeenCalledTimes(1);
  });
});
