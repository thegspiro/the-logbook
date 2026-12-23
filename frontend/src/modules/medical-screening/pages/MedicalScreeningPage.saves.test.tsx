/**
 * What the page says and re-reads once a screening save is answered.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, act, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import type { ExpiringScreening, ScreeningRecord, ScreeningRequirement } from '../types';
import { ConfirmProvider } from '../../../contexts/ConfirmContext';
import { useAuthStore } from '../../../stores/authStore';

const listRequirements = vi.fn();
const listRecords = vi.fn();
const getExpiringScreenings = vi.fn();
const updateRequirement = vi.fn();
const createRecord = vi.fn();

vi.mock('../services/api', () => ({
  medicalScreeningService: {
    listRequirements: (...a: unknown[]) => listRequirements(...a) as unknown,
    listRecords: (...a: unknown[]) => listRecords(...a) as unknown,
    listSubjects: () => Promise.resolve({ members: [], prospects: [] }),
    getExpiringScreenings: (...a: unknown[]) => getExpiringScreenings(...a) as unknown,
    updateRequirement: (...a: unknown[]) => updateRequirement(...a) as unknown,
    createRecord: (...a: unknown[]) => createRecord(...a) as unknown,
  },
}));

// The form's own behavior has its own tests; here it is the page's answer to
// a save that matters, so the form is reduced to the function it calls.
let save: (data: unknown, options?: { keepOpen?: boolean }) => Promise<void> = () => Promise.resolve();
vi.mock('../components/ScreeningRecordForm', () => ({
  ScreeningRecordForm: (props: { onSave: typeof save }) => {
    save = props.onSave;
    return <p>Record form</p>;
  },
}));

import { MedicalScreeningPage } from './MedicalScreeningPage';
import { useMedicalScreeningStore } from '../store/medicalScreeningStore';

const expiring = (days: number): ExpiringScreening =>
  ({
    record_id: `rec-${days}`,
    screening_type: 'physical_exam',
    days_until_expiration: days,
    expiration_date: '2026-10-01',
  }) as ExpiringScreening;

const renderPage = async () => {
  render(
    <MemoryRouter initialEntries={['/medical-screening?tab=records']}>
      <ConfirmProvider>
        <MedicalScreeningPage />
      </ConfirmProvider>
    </MemoryRouter>
  );
  await waitFor(() => expect(getExpiringScreenings).toHaveBeenCalledTimes(1));
};

describe('MedicalScreeningPage saves', () => {
  beforeEach(() => {
    for (const fn of [listRequirements, listRecords, getExpiringScreenings, updateRequirement, createRecord]) {
      fn.mockReset();
    }
    listRequirements.mockResolvedValue([]);
    listRecords.mockResolvedValue({ records: [], total: 0 });
    getExpiringScreenings.mockResolvedValue([]);
    useAuthStore.setState({ checkPermission: () => true });
  });

  it('counts a screening in its grace period as past due, not as expiring', async () => {
    getExpiringScreenings.mockResolvedValue([expiring(-3), expiring(6)]);
    await renderPage();

    expect(
      await screen.findByText('1 screening expiring in the next 30 days, 1 screening past due and in the grace period')
    ).toBeInTheDocument();
  });

  it('hands a refused save back to the form, whatever the reason', async () => {
    createRecord.mockRejectedValue(new Error('Server unavailable'));
    await renderPage();
    fireEvent.click(screen.getByRole('button', { name: /Add Record/i }));
    await screen.findByText('Record form');

    await expect(save({})).rejects.toThrow('Server unavailable');
  });

  it('asks again what is expiring once a record is saved', async () => {
    createRecord.mockResolvedValue({ id: 'rec-9' });
    await renderPage();
    fireEvent.click(screen.getByRole('button', { name: /Add Record/i }));
    await screen.findByText('Record form');

    await act(async () => {
      await save({});
    });

    expect(getExpiringScreenings).toHaveBeenLastCalledWith(60);
    expect(getExpiringScreenings).toHaveBeenCalledTimes(2);
  });
});

describe('renaming a requirement', () => {
  it('renames it on the records already listed', async () => {
    updateRequirement.mockReset();
    updateRequirement.mockResolvedValue({ id: 'req-1', name: 'Yearly physical' });
    useMedicalScreeningStore.setState({
      requirements: [{ id: 'req-1', name: 'Annual physical' } as ScreeningRequirement],
      records: [{ id: 'rec-1', requirement_id: 'req-1', requirement_name: 'Annual physical' } as ScreeningRecord],
    });

    await useMedicalScreeningStore.getState().updateRequirement('req-1', { name: 'Yearly physical' });

    expect(useMedicalScreeningStore.getState().records[0]?.requirement_name).toBe('Yearly physical');
  });
});
