/**
 * MS2-19: the Records tab pages through every record and narrows them, and
 * a manager can send an appointment email again (owner decision 2026-12-22).
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import toast from 'react-hot-toast';
import { renderWithRouter } from '../../../test/utils';
import type { ScreeningRecord } from '../types';

const listRecords = vi.fn();
const listSubjects = vi.fn();
const resendScheduleNotice = vi.fn();
const deleteRecordCall = vi.fn();

vi.mock('../services/api', () => ({
  medicalScreeningService: {
    listRecords: (...a: unknown[]) => listRecords(...a) as unknown,
    listSubjects: (...a: unknown[]) => listSubjects(...a) as unknown,
    resendScheduleNotice: (...a: unknown[]) => resendScheduleNotice(...a) as unknown,
    deleteRecord: (...a: unknown[]) => deleteRecordCall(...a) as unknown,
  },
}));

import { useMedicalScreeningStore } from '../store/medicalScreeningStore';
import { ScreeningRecordsPanel } from './ScreeningRecordsPanel';

const record = (overrides: Partial<ScreeningRecord> = {}): ScreeningRecord => ({
  id: 'rec-1',
  organization_id: 'org-1',
  user_id: 'u-1',
  user_name: 'Devon Ellis',
  screening_type: 'physical_exam',
  status: 'scheduled',
  scheduled_date: '2199-05-04',
  self_recorded: false,
  created_at: '2026-10-01T00:00:00Z',
  updated_at: '2026-10-01T00:00:00Z',
  ...overrides,
});

const renderPanel = (canManage = true) =>
  renderWithRouter(
    <ScreeningRecordsPanel canManage={canManage} canViewNarrative={false} onEdit={vi.fn()} onDelete={vi.fn()} />
  );

describe('ScreeningRecordsPanel', () => {
  beforeEach(() => {
    for (const mock of [listRecords, listSubjects, resendScheduleNotice, deleteRecordCall]) mock.mockReset();
    listRecords.mockResolvedValue({ records: [record()], total: 130 });
    listSubjects.mockResolvedValue({
      members: [{ id: 'u-1', name: 'Devon Ellis' }],
      prospects: [{ id: 'p-1', name: 'Rowan Vale' }],
    });
    resendScheduleNotice.mockResolvedValue(undefined);
    deleteRecordCall.mockResolvedValue(undefined);
    useMedicalScreeningStore.setState({ records: [], recordsTotal: 0, recordsVersion: 0, recordsError: null });
  });

  it('shows how many records there are and reaches past the first page', async () => {
    const user = userEvent.setup();
    renderPanel();

    expect(await screen.findByText('130')).toBeInTheDocument();
    expect(listRecords).toHaveBeenLastCalledWith({ skip: 0, limit: 25 });

    await user.click(screen.getByRole('button', { name: /^(page )?6$/i }));
    await waitFor(() => expect(listRecords).toHaveBeenLastCalledWith({ skip: 125, limit: 25 }));
  });

  it('narrows by person and by type, from the first page', async () => {
    const user = userEvent.setup();
    renderPanel();
    await screen.findByText(/^Devon Ellis —/);
    await user.click(screen.getByRole('button', { name: /^(page )?2$/i }));

    await user.selectOptions(screen.getByLabelText('Person'), 'Rowan Vale');
    await waitFor(() => expect(listRecords).toHaveBeenLastCalledWith({ prospect_id: 'p-1', skip: 0, limit: 25 }));

    await user.selectOptions(screen.getByLabelText('Person'), 'Devon Ellis');
    await user.selectOptions(screen.getByLabelText('Screening type'), 'drug_screening');
    await waitFor(() =>
      expect(listRecords).toHaveBeenLastCalledWith({
        user_id: 'u-1',
        screening_type: 'drug_screening',
        skip: 0,
        limit: 25,
      })
    );
  });

  it('offers everyone with a record on file, closed applicants included', async () => {
    renderPanel();

    expect(await screen.findByRole('option', { name: 'Rowan Vale' })).toBeInTheDocument();
    expect(listSubjects).toHaveBeenCalledWith(true);
  });

  it('says the filters found nothing rather than that there are no records', async () => {
    const user = userEvent.setup();
    renderPanel();
    await screen.findByText(/^Devon Ellis —/);
    listRecords.mockResolvedValue({ records: [], total: 0 });

    await user.selectOptions(screen.getByLabelText('Screening type'), 'psychological');

    expect(await screen.findByText('No records match these filters.')).toBeInTheDocument();
    expect(screen.queryByText('No screening records yet.')).not.toBeInTheDocument();
  });

  it('steps back when the last record on the last page is deleted', async () => {
    const user = userEvent.setup();
    listRecords.mockResolvedValue({ records: [record()], total: 26 });
    renderPanel();
    await user.click(await screen.findByRole('button', { name: /^(page )?2$/i }));
    await waitFor(() => expect(listRecords).toHaveBeenLastCalledWith({ skip: 25, limit: 25 }));

    listRecords.mockResolvedValue({ records: [], total: 25 });
    await useMedicalScreeningStore.getState().deleteRecord('rec-1');

    await waitFor(() => expect(listRecords).toHaveBeenLastCalledWith({ skip: 0, limit: 25 }));
  });

  it('offers a failed load again', async () => {
    const user = userEvent.setup();
    listRecords.mockRejectedValueOnce(new Error('Records could not be loaded'));
    renderPanel();

    expect(await screen.findByText('Records could not be loaded')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText(/^Devon Ellis —/)).toBeInTheDocument();
  });

  it('sends the appointment email again only once confirmed', async () => {
    const success = vi.spyOn(toast, 'success').mockReturnValue('t');
    const user = userEvent.setup();
    renderPanel();

    await user.click(await screen.findByRole('button', { name: 'Resend Devon Ellis Physical Exam appointment email' }));
    const dialog = await screen.findByRole('dialog');
    expect(resendScheduleNotice).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole('button', { name: 'Send Email' }));

    await waitFor(() => expect(resendScheduleNotice).toHaveBeenCalledWith('rec-1'));
    await waitFor(() => expect(success).toHaveBeenCalledWith('Appointment email sent to Devon Ellis'));
    success.mockRestore();
  });

  it('offers no resend for a past or finished screening', async () => {
    listRecords.mockResolvedValue({
      records: [
        record({ scheduled_date: '2020-01-01' }),
        record({ id: 'rec-2', user_name: 'Rowan Vale', status: 'passed' }),
      ],
      total: 2,
    });
    renderPanel();

    expect(await screen.findByRole('button', { name: /^Edit Rowan Vale/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Resend/ })).not.toBeInTheDocument();
  });

  it('gives a view-only reader the type filter and no list of people', async () => {
    renderPanel(false);

    expect(await screen.findByText(/^Devon Ellis —/)).toBeInTheDocument();
    expect(screen.getByLabelText('Screening type')).toBeInTheDocument();
    expect(screen.queryByLabelText('Person')).not.toBeInTheDocument();
    expect(listSubjects).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: /^Resend/ })).not.toBeInTheDocument();
  });
});
