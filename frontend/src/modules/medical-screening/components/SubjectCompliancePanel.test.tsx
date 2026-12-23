import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ComplianceSummary } from '../types';

const mockGetUserCompliance = vi.fn();
const mockGetProspectCompliance = vi.fn();
const mockAddBirthday = vi.fn();

vi.mock('../services/api', () => ({
  medicalScreeningService: {
    getUserCompliance: (...a: unknown[]) => mockGetUserCompliance(...a) as unknown,
    getProspectCompliance: (...a: unknown[]) => mockGetProspectCompliance(...a) as unknown,
    addBirthday: (...a: unknown[]) => mockAddBirthday(...a) as unknown,
  },
}));

import { SubjectCompliancePanel } from './SubjectCompliancePanel';
import { useMedicalScreeningStore } from '../store/medicalScreeningStore';
import { useAuthStore } from '../../../stores/authStore';

const signInWith = (permissions: string[]) =>
  useAuthStore.setState({ user: { id: 'me', permissions, positions: [] } as never, isAuthenticated: true });

const summary = (overrides: Partial<ComplianceSummary> = {}): ComplianceSummary => ({
  subject_id: 'u-1',
  subject_name: 'Jake Thompson',
  subject_type: 'user',
  total_requirements: 3,
  compliant_count: 2,
  non_compliant_count: 1,
  expiring_soon_count: 1,
  is_fully_compliant: false,
  self_recorded_count: 0,
  items: [
    {
      requirement_id: 'req-1',
      requirement_name: 'Annual physical',
      screening_type: 'physical_exam',
      is_compliant: true,
      last_screening_date: '2026-01-10',
      expiration_date: '2027-01-10',
      days_until_expiration: 120,
      status: 'passed',
      self_recorded: false,
    },
    {
      requirement_id: 'req-2',
      requirement_name: 'Respirator fit',
      screening_type: 'fitness_assessment',
      is_compliant: true,
      expiration_date: '2026-10-20',
      days_until_expiration: 9,
      status: 'passed',
      self_recorded: true,
    },
    {
      requirement_id: 'req-3',
      requirement_name: 'Drug screen',
      screening_type: 'drug_screening',
      is_compliant: false,
      self_recorded: false,
    },
  ],
  ...overrides,
});

describe('SubjectCompliancePanel', () => {
  beforeEach(() => {
    mockGetUserCompliance.mockReset();
    mockGetProspectCompliance.mockReset();
    mockGetUserCompliance.mockResolvedValue(summary());
    mockGetProspectCompliance.mockResolvedValue(
      summary({
        subject_id: 'p-1',
        subject_name: 'Alex Rivera',
        subject_type: 'prospect',
        total_requirements: 0,
        compliant_count: 0,
        non_compliant_count: 0,
        expiring_soon_count: 0,
        is_fully_compliant: true,
        items: [],
      })
    );
    useMedicalScreeningStore.setState({ compliance: null, complianceLoading: false, complianceError: null });
  });

  it("shows a member's requirements as the server graded them", async () => {
    render(<SubjectCompliancePanel subject={{ type: 'user', id: 'u-1', name: 'Jake Thompson' }} onClose={vi.fn()} />);

    expect(await screen.findByText('2 of 3 requirements met · 1 not met · 1 expiring soon')).toBeInTheDocument();
    expect(mockGetUserCompliance).toHaveBeenCalledWith('u-1');
    expect(screen.getByRole('heading', { name: 'Jake Thompson' })).toBeInTheDocument();
    expect(screen.getByText('Met')).toBeInTheDocument();
    expect(screen.getByText('Expires in 9 days')).toBeInTheDocument();
    expect(screen.getByText('No qualifying record')).toBeInTheDocument();
    expect(screen.getByText('Self-recorded')).toBeInTheDocument();
  });

  it('reads a prospect through the prospect endpoint and does not call zero requirements compliant', async () => {
    render(<SubjectCompliancePanel subject={{ type: 'prospect', id: 'p-1', name: 'Alex Rivera' }} onClose={vi.fn()} />);

    expect(await screen.findByText('No active requirement applies to this person.')).toBeInTheDocument();
    expect(mockGetProspectCompliance).toHaveBeenCalledWith('p-1');
    expect(mockGetUserCompliance).not.toHaveBeenCalled();
    expect(screen.queryByText(/requirements met/)).not.toBeInTheDocument();
  });

  it('renders nothing and asks for nothing until someone is chosen', () => {
    const { container } = render(<SubjectCompliancePanel subject={null} onClose={vi.fn()} />);

    expect(container).toBeEmptyDOMElement();
    expect(mockGetUserCompliance).not.toHaveBeenCalled();
  });

  it('closes', async () => {
    const onClose = vi.fn();
    const user = userEvent.setup();
    render(<SubjectCompliancePanel subject={{ type: 'user', id: 'u-1', name: 'Jake Thompson' }} onClose={onClose} />);

    await user.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  // Deep-dive review 2026-11-02: the panel renders below the whole roster, so
  // on a 20-member department View opened it ~1,300px under the row tapped and
  // the tap looked like it did nothing — on a phone and at 1280x900 alike.
  it('brings itself into view and takes focus when someone is chosen', async () => {
    const scrollIntoView = vi.mocked(Element.prototype.scrollIntoView);
    scrollIntoView.mockClear();
    const { rerender } = render(
      <SubjectCompliancePanel subject={{ type: 'user', id: 'u-1', name: 'Jake Thompson' }} onClose={vi.fn()} />
    );

    const heading = screen.getByRole('heading', { name: 'Jake Thompson' });
    expect(heading).toHaveFocus();
    expect(scrollIntoView).toHaveBeenCalledTimes(1);
    expect(scrollIntoView.mock.instances[0]).toBe(screen.getByRole('region', { name: 'Jake Thompson' }));

    rerender(
      <SubjectCompliancePanel subject={{ type: 'prospect', id: 'p-1', name: 'Alex Rivera' }} onClose={vi.fn()} />
    );
    expect(screen.getByRole('heading', { name: 'Alex Rivera' })).toHaveFocus();
    expect(scrollIntoView).toHaveBeenCalledTimes(2);
  });

  // W71b-1: a failed result now leaves the requirement unmet; the panel must
  // say it failed, not that it "Expired", which sends an officer to book a
  // routine renewal for a member who was found unfit.
  it('labels a requirement unmet by a failed result as failed', async () => {
    mockGetUserCompliance.mockResolvedValue(
      summary({
        compliant_count: 0,
        non_compliant_count: 1,
        expiring_soon_count: 0,
        total_requirements: 1,
        items: [
          {
            requirement_id: 'req-1',
            requirement_name: 'Annual physical',
            screening_type: 'physical_exam',
            is_compliant: false,
            last_screening_date: '2026-10-25',
            status: 'failed',
            self_recorded: false,
          },
        ],
      })
    );
    render(<SubjectCompliancePanel subject={{ type: 'user', id: 'u-1', name: 'Jake Thompson' }} onClose={vi.fn()} />);

    expect(await screen.findByText('Failed — not cleared')).toBeInTheDocument();
    expect(screen.queryByText('Expired')).not.toBeInTheDocument();
  });

  // MS-16 (owner decision 2026-11-01): past due inside the grace period still
  // counts, and the panel says it is past due rather than "Expires in -5 days".
  it('labels a requirement in its grace period as past due with the end date', async () => {
    mockGetUserCompliance.mockResolvedValue(
      summary({
        compliant_count: 1,
        non_compliant_count: 0,
        expiring_soon_count: 1,
        total_requirements: 1,
        is_fully_compliant: true,
        items: [
          {
            requirement_id: 'req-1',
            requirement_name: 'Annual physical',
            screening_type: 'physical_exam',
            is_compliant: true,
            last_screening_date: '2025-10-30',
            expiration_date: '2026-10-30',
            days_until_expiration: -5,
            in_grace_period: true,
            grace_period_ends: '2026-11-29',
            status: 'passed',
            self_recorded: false,
          },
        ],
      })
    );
    render(<SubjectCompliancePanel subject={{ type: 'user', id: 'u-1', name: 'Jake Thompson' }} onClose={vi.fn()} />);

    expect(await screen.findByText(/^Past due — grace period until/)).toBeInTheDocument();
    expect(screen.queryByText(/Expires in -5/)).not.toBeInTheDocument();
  });

  // App review B1 pass 7, MS2-13: a lapsed waiver has no completed date, so
  // the label read "No qualifying record" although a waiver exists and only
  // needs renewing.
  it('says a lapsed waiver expired, not that there is no record', async () => {
    mockGetUserCompliance.mockResolvedValue(
      summary({
        compliant_count: 0,
        non_compliant_count: 1,
        expiring_soon_count: 0,
        total_requirements: 1,
        items: [
          {
            requirement_id: 'req-1',
            requirement_name: 'Annual physical',
            screening_type: 'physical_exam',
            is_compliant: false,
            last_screening_date: undefined,
            status: 'waived',
            self_recorded: false,
          },
        ],
      })
    );
    render(<SubjectCompliancePanel subject={{ type: 'user', id: 'u-1', name: 'Jake Thompson' }} onClose={vi.fn()} />);

    expect(await screen.findByText('Waiver expired')).toBeInTheDocument();
    expect(screen.queryByText('No qualifying record')).not.toBeInTheDocument();
  });

  const one = (item: Partial<ComplianceSummary['items'][number]>) =>
    summary({
      items: [
        {
          requirement_id: 'req-1',
          requirement_name: 'Annual physical',
          screening_type: 'physical_exam',
          is_compliant: true,
          self_recorded: false,
          ...item,
        },
      ],
    });
  const open = () =>
    render(<SubjectCompliancePanel subject={{ type: 'user', id: 'u-1', name: 'Jake Thompson' }} onClose={vi.fn()} />);

  it.each([
    [true, 'Compliant, waiting on the doctor'],
    [false, 'Waiting on the doctor, not cleared yet'],
  ])('says a visit is waiting on the doctor (compliant: %s)', async (is_compliant, label) => {
    mockGetUserCompliance.mockResolvedValue(one({ is_compliant, awaiting_result_since: '2026-05-20' }));
    open();
    expect(await screen.findByText(label)).toBeInTheDocument();
    expect(screen.getByText(/visit on May 20, 2026/)).toBeInTheDocument();
  });

  it('says a yearly due date plainly, and what the Chief could allow', async () => {
    mockGetUserCompliance.mockResolvedValue(
      one({
        expiration_date: '2027-02-10',
        expiration_from_frequency: true,
        due_basis: 'calendar',
        days_until_expiration: 200,
        due_without_chief_approval: '2027-06-30',
      })
    );
    open();
    expect(await screen.findByText(/due Feb 10, 2027/)).toBeInTheDocument();
    expect(screen.queryByText(/by frequency/)).not.toBeInTheDocument();
    expect(screen.getByText(/The Chief can allow Jun 30, 2027 instead/)).toBeInTheDocument();
  });

  describe('a missing birthday', () => {
    beforeEach(() => {
      mockAddBirthday.mockReset();
      mockAddBirthday.mockResolvedValue(undefined);
      mockGetUserCompliance.mockResolvedValue(one({ missing_birthday: true, due_basis: 'birth_month' }));
    });

    it('is added here by whoever manages screenings, and the standing is read again', async () => {
      const user = userEvent.setup();
      signInWith(['medical_screening.manage']);
      open();
      await user.type(await screen.findByLabelText('Date of birth'), '1990-03-28');
      await user.click(screen.getByRole('button', { name: 'Add birthday' }));
      expect(mockAddBirthday).toHaveBeenCalledWith({ user_id: 'u-1', date_of_birth: '1990-03-28' });
      expect(mockGetUserCompliance).toHaveBeenCalledTimes(2);
    });

    it('is only reported to someone who can view', async () => {
      signInWith(['medical_screening.view']);
      open();
      expect(await screen.findByText(/no birthday on file/)).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Add birthday' })).not.toBeInTheDocument();
    });
  });
});
