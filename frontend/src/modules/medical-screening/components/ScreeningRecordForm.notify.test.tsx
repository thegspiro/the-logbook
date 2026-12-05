/**
 * The "Email the member a confirmation" box (owner, 2026-12-05).
 *
 * It is offered only when this save would email the member or applicant — a
 * record becoming scheduled, or moving date, on a date that has not passed —
 * and clearing it sends `notify_member: false`. Left ticked, the key stays out
 * of the payload so the server's default (send) applies.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen } from '@testing-library/react';
import { renderWithRouter } from '../../../test/utils';
import userEvent from '@testing-library/user-event';
import type { ScreeningRecord, ScreeningSubjects } from '../types';

const listSubjects = vi.fn<() => Promise<ScreeningSubjects>>();
vi.mock('../services/api', () => ({
  medicalScreeningService: {
    listSubjects: () => listSubjects(),
  },
}));

import { ScreeningRecordForm } from './ScreeningRecordForm';

// Far from any day the suite runs on, so neither date can cross "today".
const FUTURE = '2099-01-15';
const PAST = '2000-01-15';
const BOX = /Email the member a confirmation/;

const subjects: ScreeningSubjects = {
  members: [{ id: 'u-1', name: 'Jake Thompson' }],
  prospects: [{ id: 'p-1', name: 'Alex Rivera' }],
};

const scheduled: ScreeningRecord = {
  id: 'rec-1',
  organization_id: 'org-1',
  user_id: 'u-1',
  screening_type: 'physical_exam',
  status: 'scheduled',
  scheduled_date: FUTURE,
  self_recorded: false,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-05T00:00:00Z',
};

const setDate = async (user: ReturnType<typeof userEvent.setup>, value: string) => {
  const input = screen.getByLabelText('Scheduled Date');
  await user.clear(input);
  await user.type(input, value);
};

const sent = (onSave: ReturnType<typeof vi.fn>) => onSave.mock.calls[0]?.[0] as Record<string, unknown>;

describe('ScreeningRecordForm — confirmation email box', () => {
  beforeEach(() => {
    listSubjects.mockReset();
    listSubjects.mockResolvedValue(structuredClone(subjects));
  });

  it('is offered for a new member record scheduled ahead, and clearing it says so', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn().mockResolvedValue(undefined);
    renderWithRouter(<ScreeningRecordForm record={null} requirements={[]} onSave={onSave} onClose={vi.fn()} />);

    await screen.findByRole('option', { name: 'Jake Thompson' }, { timeout: 5000 });
    await user.selectOptions(screen.getByRole('combobox', { name: /member/i }), 'u-1');
    await setDate(user, FUTURE);
    const box = screen.getByRole('checkbox', { name: BOX });
    expect(box).toBeChecked();
    await user.click(box);
    await user.click(screen.getByRole('button', { name: 'Add Record' }));

    expect(sent(onSave).notify_member).toBe(false);
  });

  it('leaves the key out when the box stays ticked', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn().mockResolvedValue(undefined);
    renderWithRouter(<ScreeningRecordForm record={null} requirements={[]} onSave={onSave} onClose={vi.fn()} />);

    await screen.findByRole('option', { name: 'Jake Thompson' }, { timeout: 5000 });
    await user.selectOptions(screen.getByRole('combobox', { name: /member/i }), 'u-1');
    await setDate(user, FUTURE);
    await user.click(screen.getByRole('button', { name: 'Add Record' }));

    expect(sent(onSave)).not.toHaveProperty('notify_member');
  });

  it('is not offered for a date that has passed', async () => {
    const user = userEvent.setup();
    renderWithRouter(<ScreeningRecordForm record={null} requirements={[]} onSave={vi.fn()} onClose={vi.fn()} />);

    await screen.findByRole('option', { name: 'Jake Thompson' }, { timeout: 5000 });
    await setDate(user, PAST);

    expect(screen.queryByRole('checkbox', { name: BOX })).not.toBeInTheDocument();
  });

  it('is offered for a prospect, who is emailed a private link, and names them', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn().mockResolvedValue(undefined);
    renderWithRouter(<ScreeningRecordForm record={null} requirements={[]} onSave={onSave} onClose={vi.fn()} />);

    await screen.findByRole('option', { name: 'Jake Thompson' }, { timeout: 5000 });
    await user.click(screen.getByRole('radio', { name: 'Prospect' }));
    await user.selectOptions(screen.getByRole('combobox', { name: /prospect/i }), 'p-1');
    await setDate(user, FUTURE);

    expect(screen.queryByRole('checkbox', { name: BOX })).not.toBeInTheDocument();
    await user.click(screen.getByRole('checkbox', { name: /Email the applicant a confirmation/ }));
    await user.click(screen.getByRole('button', { name: 'Add Record' }));

    expect(sent(onSave).notify_member).toBe(false);
  });

  it("is offered when an edit moves a prospect's date", async () => {
    const user = userEvent.setup();
    const prospectRecord: ScreeningRecord = { ...scheduled, user_id: undefined, prospect_id: 'p-1' };
    renderWithRouter(
      <ScreeningRecordForm record={prospectRecord} requirements={[]} onSave={vi.fn()} onClose={vi.fn()} />
    );

    await setDate(user, '2099-02-01');

    expect(screen.getByRole('checkbox', { name: /Email the applicant a confirmation/ })).toBeChecked();
  });

  it('is not offered when an edit leaves the appointment as it was', async () => {
    renderWithRouter(<ScreeningRecordForm record={scheduled} requirements={[]} onSave={vi.fn()} onClose={vi.fn()} />);

    expect(await screen.findByLabelText('Scheduled Date')).toHaveValue(FUTURE);
    expect(screen.queryByRole('checkbox', { name: BOX })).not.toBeInTheDocument();
  });

  it('is offered when an edit moves the date', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn().mockResolvedValue(undefined);
    renderWithRouter(<ScreeningRecordForm record={scheduled} requirements={[]} onSave={onSave} onClose={vi.fn()} />);

    await setDate(user, '2099-02-20');
    await user.click(screen.getByRole('checkbox', { name: BOX }));
    await user.click(screen.getByRole('button', { name: /save|update/i }));

    expect(sent(onSave).notify_member).toBe(false);
    expect(sent(onSave).scheduled_date).toBe('2099-02-20');
  });
});
