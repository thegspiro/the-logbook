/**
 * Follow-up the member still owes, and the hard limit (owner, 2026-12-30): what
 * medical staff enter, and what the member and the compliance list then show.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../../../test/utils';
import type { MyScreenings, ScreeningRecord, ScreeningRequirement } from '../types';

const getMyScreenings = vi.fn();
const getUserCompliance = vi.fn();
vi.mock('../services/api', () => ({
  medicalScreeningService: {
    listPositions: () => Promise.resolve([]),
    getRecordCharge: () => Promise.resolve(null),
    getMyScreenings: (...a: unknown[]) => getMyScreenings(...a) as unknown,
    getUserCompliance: (...a: unknown[]) => getUserCompliance(...a) as unknown,
  },
}));

import { MyPhysicalsPanel } from './MyPhysicalsPanel';
import { ScreeningRecordForm } from './ScreeningRecordForm';
import { ScreeningRequirementForm } from './ScreeningRequirementForm';
import { SubjectCompliancePanel } from './SubjectCompliancePanel';

const NEEDED = 'Follow-up needed from the member (optional)';
const EMAIL_BOX = /Email the member that follow-up is needed/;

const record: ScreeningRecord = {
  id: 'rec-1',
  organization_id: 'org-1',
  user_id: 'u-1',
  requirement_id: 'req-1',
  screening_type: 'physical_exam',
  status: 'pending_review',
  completed_date: '2026-05-20',
  self_recorded: false,
  follow_up_needed: 'Eye exam results',
  follow_up_due: '2026-06-10',
  created_at: '2026-05-20T00:00:00Z',
  updated_at: '2026-05-20T00:00:00Z',
};

const requirement: ScreeningRequirement = {
  id: 'req-1',
  organization_id: 'org-1',
  name: 'Annual Physical',
  screening_type: 'physical_exam',
  due_basis: 'after_visit',
  frequency_months: 12,
  is_active: true,
  grace_period_days: 30,
  hard_limit_months: 15,
  required_for_duty: true,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
  position_costs: [],
  billing_cadence: 'per_visit',
};

const payload = (onSave: ReturnType<typeof vi.fn>) => onSave.mock.calls[0]?.[0] as Record<string, unknown>;

describe('follow-up on a screening record', () => {
  const open = (existing: ScreeningRecord, showNarrative = true) => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    renderWithRouter(
      <ScreeningRecordForm
        record={existing}
        requirements={[requirement]}
        onSave={onSave}
        onClose={vi.fn()}
        showNarrative={showNarrative}
      />
    );
    return onSave;
  };

  it('saves what is needed and by when, and can skip the email', async () => {
    const user = userEvent.setup();
    const onSave = open({ ...record, follow_up_needed: null, follow_up_due: null });
    expect(screen.queryByLabelText(EMAIL_BOX)).not.toBeInTheDocument();
    await user.type(screen.getByLabelText(NEEDED), 'Sleep study');
    await user.type(screen.getByLabelText('Follow-up due (optional)'), '2026-07-01');
    await user.click(screen.getByLabelText(EMAIL_BOX));
    await user.click(screen.getByRole('button', { name: 'Save Changes' }));
    expect(payload(onSave)).toMatchObject({
      follow_up_needed: 'Sleep study',
      follow_up_due: '2026-07-01',
      notify_follow_up: false,
    });
  });

  it('clears both with a null', async () => {
    const user = userEvent.setup();
    const onSave = open(record);
    await user.clear(screen.getByLabelText(NEEDED));
    await user.clear(screen.getByLabelText('Follow-up due (optional)'));
    await user.click(screen.getByRole('button', { name: 'Save Changes' }));
    expect(payload(onSave)).toMatchObject({ follow_up_needed: null, follow_up_due: null });
  });

  it('saves the rest of an edit when the date has nothing asked for', async () => {
    const user = userEvent.setup();
    const onSave = open(record);
    await user.clear(screen.getByLabelText(NEEDED));
    await user.click(screen.getByRole('button', { name: 'Save Changes' }));
    expect(screen.getByLabelText(NEEDED)).toHaveAccessibleDescription(/Say what is needed, or clear the date/);
    expect(payload(onSave)).toMatchObject({ status: 'pending_review' });
    expect(payload(onSave)).not.toHaveProperty('follow_up_needed');
    expect(payload(onSave)).not.toHaveProperty('follow_up_due');
    expect(onSave.mock.calls[0]?.[1]).toEqual({ keepOpen: true });
  });

  it('needs a linked requirement and the day of the visit', async () => {
    const user = userEvent.setup();
    const onSave = open(record);
    await user.selectOptions(screen.getByLabelText(/Linked Requirement/), '');
    await user.click(screen.getByRole('button', { name: 'Save Changes' }));
    expect(screen.getByLabelText(/Linked Requirement/)).toHaveAccessibleDescription(/Choose the requirement/);
    expect(payload(onSave)).not.toHaveProperty('requirement_id');

    await user.selectOptions(screen.getByLabelText(/Linked Requirement/), 'req-1');
    await user.clear(screen.getByLabelText('Completed Date'));
    await user.click(screen.getByRole('button', { name: 'Save Changes' }));
    expect(screen.getByLabelText('Completed Date')).toHaveAccessibleDescription(/Enter the day of the visit/);
    expect(onSave.mock.calls[1]?.[0]).not.toHaveProperty('completed_date');
  });

  it('saves an unrelated change when both are cleared', async () => {
    const user = userEvent.setup();
    const onSave = open(record);
    await user.selectOptions(screen.getByLabelText(/Linked Requirement/), '');
    await user.clear(screen.getByLabelText('Completed Date'));
    await user.type(screen.getByLabelText(/^Notes/), 'Called the clinic');
    await user.click(screen.getByRole('button', { name: 'Save Changes' }));
    expect(payload(onSave)).toMatchObject({ notes: 'Called the clinic' });
    expect(payload(onSave)).not.toHaveProperty('requirement_id');
    expect(payload(onSave)).not.toHaveProperty('completed_date');
  });

  it('keeps the email off when part of the edit is refused', async () => {
    const user = userEvent.setup();
    const onSave = open({ ...record, status: 'passed' });
    await user.selectOptions(screen.getByLabelText('Status'), 'pending_review');
    await user.selectOptions(screen.getByLabelText(/Linked Requirement/), '');
    await user.click(screen.getByLabelText(EMAIL_BOX));
    await user.click(screen.getByRole('button', { name: 'Save Changes' }));
    expect(payload(onSave)).toMatchObject({ status: 'pending_review', notify_follow_up: false });
  });

  it('holds the status back when the stored record could not carry the follow-up', async () => {
    const user = userEvent.setup();
    const onSave = open({ ...record, status: 'failed', completed_date: null });
    await user.selectOptions(screen.getByLabelText('Status'), 'pending_review');
    await user.click(screen.getByRole('button', { name: 'Save Changes' }));
    expect(screen.getByLabelText('Status')).toHaveAccessibleDescription(/Not saved/);
    expect(payload(onSave)).not.toHaveProperty('status');
  });

  it('does not link an old pass while its new status is held back', async () => {
    const user = userEvent.setup();
    const onSave = open({ ...record, status: 'passed', completed_date: null, requirement_id: null });
    await user.selectOptions(screen.getByLabelText('Status'), 'pending_review');
    await user.selectOptions(screen.getByLabelText(/Linked Requirement/), 'req-1');
    await user.type(screen.getByLabelText(/^Notes/), 'Called the clinic');
    await user.click(screen.getByRole('button', { name: 'Save Changes' }));
    expect(payload(onSave)).toMatchObject({ notes: 'Called the clinic' });
    for (const field of ['status', 'requirement_id', 'completed_date', 'expiration_date']) {
      expect(payload(onSave)).not.toHaveProperty(field);
    }
  });

  it('leaves a record alone whose requirement was deleted', async () => {
    const user = userEvent.setup();
    const onSave = open({ ...record, requirement_id: null });
    await user.click(screen.getByRole('button', { name: 'Save Changes' }));
    expect(payload(onSave)).toMatchObject({ follow_up_needed: 'Eye exam results' });
  });

  it('leaves the stored words alone once the doctor has answered', async () => {
    const user = userEvent.setup();
    const onSave = open(record);
    await user.selectOptions(screen.getByLabelText('Status'), 'passed');
    expect(screen.queryByLabelText(NEEDED)).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Save Changes' }));
    expect(payload(onSave)).not.toHaveProperty('follow_up_needed');
  });

  it('is neither shown nor sent without the clinical detail permission', async () => {
    const user = userEvent.setup();
    const onSave = open(record, false);
    expect(screen.queryByLabelText(NEEDED)).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Save Changes' }));
    expect(payload(onSave)).not.toHaveProperty('follow_up_needed');
  });
});

describe('the hard limit on a requirement', () => {
  const LIMIT = 'Hard limit (months since last clearance) (optional)';
  const open = () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    renderWithRouter(<ScreeningRequirementForm requirement={requirement} onSave={onSave} onClose={vi.fn()} />);
    return onSave;
  };

  it('is cleared with a null', async () => {
    const user = userEvent.setup();
    const onSave = open();
    await user.clear(screen.getByLabelText(LIMIT));
    await user.click(screen.getByRole('button', { name: 'Save Changes' }));
    expect(payload(onSave)).toMatchObject({ hard_limit_months: null });
  });

  it('cannot be shorter than the frequency', async () => {
    const user = userEvent.setup();
    const onSave = open();
    await user.clear(screen.getByLabelText(LIMIT));
    await user.type(screen.getByLabelText(LIMIT), '11');
    await user.click(screen.getByRole('button', { name: 'Save Changes' }));
    expect(screen.getByLabelText(LIMIT)).toHaveAccessibleDescription(/can't be shorter than the frequency/);
    expect(payload(onSave)).not.toHaveProperty('hard_limit_months');
  });
});

describe('a frequency longer than the stored hard limit', () => {
  it('is left out with the limit, so the rest of the edit saves', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn().mockResolvedValue(undefined);
    renderWithRouter(<ScreeningRequirementForm requirement={requirement} onSave={onSave} onClose={vi.fn()} />);
    const frequency = screen.getByLabelText(/Frequency \(months\)/);
    await user.clear(frequency);
    await user.type(frequency, '24');
    await user.click(screen.getByRole('button', { name: 'Save Changes' }));
    expect(frequency).toHaveAccessibleDescription(/can't be longer than the hard limit \(15 months\)/);
    expect(payload(onSave)).toMatchObject({ name: 'Annual Physical' });
    expect(payload(onSave)).not.toHaveProperty('frequency_months');
    expect(payload(onSave)).not.toHaveProperty('hard_limit_months');
  });
});

describe('what is shown', () => {
  beforeEach(() => {
    getMyScreenings.mockReset();
    getUserCompliance.mockReset();
  });

  it('tells the member what is needed and how long their clearance lasts', async () => {
    const mine: MyScreenings = {
      member_view: 'standing',
      duty_clearance: 'cleared',
      claims_admin_hours: false,
      items: [
        {
          requirement_id: 'req-1',
          requirement_name: 'Annual Physical',
          is_compliant: true,
          expiring_soon: false,
          due_date: '2026-09-01',
          in_grace_period: false,
          last_done: '2026-05-20',
          self_recorded: false,
          appointment: null,
          awaiting_result_since: '2026-05-20',
          hard_limit_on: '2026-09-01',
          follow_up_needed: 'Eye exam results',
          follow_up_due: '2026-06-10',
        },
      ],
    };
    getMyScreenings.mockResolvedValue(mine);
    renderWithRouter(<MyPhysicalsPanel />);
    expect(await screen.findByText('Eye exam results')).toBeInTheDocument();
    expect(screen.getByText(/Your medical office needs this from you by .*2026/)).toBeInTheDocument();
    expect(screen.getByText(/This counts until .*2026 at the latest/)).toBeInTheDocument();
    expect(screen.getByText('You are cleared for duty.')).toBeInTheDocument();
  });

  it('tells medical staff that follow-up is open, and where to read it', async () => {
    getUserCompliance.mockResolvedValue({
      subject_id: 'u-1',
      subject_name: 'Jake Thompson',
      subject_type: 'user',
      total_requirements: 1,
      compliant_count: 1,
      non_compliant_count: 0,
      expiring_soon_count: 0,
      is_fully_compliant: true,
      self_recorded_count: 0,
      items: [
        {
          requirement_id: 'req-1',
          requirement_name: 'Annual Physical',
          screening_type: 'physical_exam',
          is_compliant: true,
          self_recorded: false,
          awaiting_result_since: '2026-05-20',
          hard_limit_on: '2026-09-01',
          follow_up_record_id: 'rec-1',
          follow_up_due: '2026-06-10',
        },
      ],
    });
    renderWithRouter(
      <SubjectCompliancePanel subject={{ type: 'user', id: 'u-1', name: 'Jake Thompson' }} onClose={vi.fn()} />
    );
    expect(
      await screen.findByText(/Follow-up needed by .*2026. What is needed is on their record/)
    ).toBeInTheDocument();
    expect(screen.getByText(/Counts until .*2026 at the latest, your hard limit/)).toBeInTheDocument();
  });
});
