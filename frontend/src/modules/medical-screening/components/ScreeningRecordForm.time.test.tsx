/**
 * The appointment time on a screening record (owner, 2026-12-05).
 *
 * Offered once there is a scheduled date, sent as "HH:MM", sent as null when
 * cleared on an edit (CLAUDE.md pitfall #1, update half), and dropped when the
 * date is cleared, since the server refuses a time with no date.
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

const subjects: ScreeningSubjects = {
  members: [{ id: 'u-1', name: 'Jake Thompson' }],
  prospects: [],
};

const timed: ScreeningRecord = {
  id: 'rec-1',
  organization_id: 'org-1',
  user_id: 'u-1',
  screening_type: 'physical_exam',
  status: 'scheduled',
  scheduled_date: '2099-01-15',
  scheduled_time: '09:30:00',
  self_recorded: false,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-05T00:00:00Z',
};

const hour = () => screen.getByRole('combobox', { name: 'Appointment time hour' });
const minute = () => screen.getByRole('combobox', { name: 'Appointment time minute' });
const period = () => screen.getByRole('combobox', { name: 'Appointment time AM/PM' });
const sent = (onSave: ReturnType<typeof vi.fn>) => onSave.mock.calls[0]?.[0] as Record<string, unknown>;

describe('ScreeningRecordForm — appointment time', () => {
  beforeEach(() => {
    listSubjects.mockReset();
    listSubjects.mockResolvedValue(structuredClone(subjects));
  });

  it('is offered only once there is a scheduled date, and is sent as HH:MM', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn().mockResolvedValue(undefined);
    renderWithRouter(<ScreeningRecordForm record={null} requirements={[]} onSave={onSave} onClose={vi.fn()} />);

    await screen.findByRole('option', { name: 'Jake Thompson' }, { timeout: 5000 });
    await user.selectOptions(screen.getByRole('combobox', { name: /member/i }), 'u-1');
    expect(screen.queryByRole('combobox', { name: 'Appointment time hour' })).not.toBeInTheDocument();

    await user.type(screen.getByLabelText('Scheduled Date'), '2099-01-15');
    await user.selectOptions(hour(), '2');
    await user.selectOptions(minute(), '15');
    await user.selectOptions(period(), 'PM');
    await user.click(screen.getByRole('button', { name: 'Add Record' }));

    expect(sent(onSave).scheduled_time).toBe('14:15');
  });

  it('opens an edit with the stored time', async () => {
    renderWithRouter(<ScreeningRecordForm record={timed} requirements={[]} onSave={vi.fn()} onClose={vi.fn()} />);

    await screen.findByLabelText('Scheduled Date');
    expect(hour()).toHaveValue('9');
    expect(minute()).toHaveValue('30');
    expect(period()).toHaveValue('AM');
  });

  it('offers the confirmation when an edit moves only the time, which emails again', async () => {
    const user = userEvent.setup();
    renderWithRouter(<ScreeningRecordForm record={timed} requirements={[]} onSave={vi.fn()} onClose={vi.fn()} />);

    await screen.findByLabelText('Scheduled Date');
    expect(screen.queryByRole('checkbox', { name: /confirmation/ })).not.toBeInTheDocument();
    await user.selectOptions(hour(), '1');
    await user.selectOptions(period(), 'PM');

    expect(screen.getByRole('checkbox', { name: /Email the member a confirmation/ })).toBeChecked();
  });

  it('sends null when the time is cleared on an edit', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn().mockResolvedValue(undefined);
    renderWithRouter(<ScreeningRecordForm record={timed} requirements={[]} onSave={onSave} onClose={vi.fn()} />);

    await user.click(await screen.findByRole('button', { name: 'Clear time' }));
    await user.click(screen.getByRole('button', { name: /save|update/i }));

    expect(sent(onSave)).toHaveProperty('scheduled_time', null);
  });

  it('drops the time when the date is cleared', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn().mockResolvedValue(undefined);
    renderWithRouter(<ScreeningRecordForm record={timed} requirements={[]} onSave={onSave} onClose={vi.fn()} />);

    await user.clear(await screen.findByLabelText('Scheduled Date'));
    expect(screen.queryByRole('combobox', { name: 'Appointment time hour' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /save|update/i }));

    expect(sent(onSave)).toMatchObject({ scheduled_date: null, scheduled_time: null });
  });
});
