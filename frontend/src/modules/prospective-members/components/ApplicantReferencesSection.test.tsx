/**
 * MP2-18: references recorded on a Reference Check stage — who, when
 * contacted, and what they said.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../../../test/utils';
import type { Applicant, ApplicantReference, ApplicantReferences } from '../types';

const mockGet = vi.fn();
const mockAdd = vi.fn();
const mockUpdate = vi.fn();
const mockDelete = vi.fn();
vi.mock('../services/api', () => ({
  applicantService: {
    getReferences: (...a: unknown[]) => mockGet(...a) as unknown,
    addReference: (...a: unknown[]) => mockAdd(...a) as unknown,
    updateReference: (...a: unknown[]) => mockUpdate(...a) as unknown,
    deleteReference: (...a: unknown[]) => mockDelete(...a) as unknown,
  },
}));

const mockRefresh = vi.fn();
vi.mock('../store/prospectiveMembersStore', () => ({
  useProspectiveMembersStore: { getState: () => ({ refreshApplicant: mockRefresh }) },
}));
vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }));

import toast from 'react-hot-toast';
import ApplicantReferencesSection from './ApplicantReferencesSection';
import { ApplicantAccessContext, READ_ONLY_ACCESS } from './ApplicantAccessContext';

const applicant = (overrides: Partial<Applicant> = {}): Applicant =>
  ({
    id: 'prospect-1',
    status: 'active',
    current_stage_id: 'step-2',
    current_stage_type: 'reference_check',
    current_stage_config: {
      required_count: 2,
      reference_types: ['Professional', 'Personal'],
      require_all_before_advance: true,
    },
    ...overrides,
  }) as Applicant;

const pat: ApplicantReference = {
  id: 'ref-1',
  prospect_id: 'prospect-1',
  step_id: 'step-2',
  name: 'Pat Lee',
  reference_type: 'Professional',
  contact_info: '555-0100',
  contacted_on: '2026-01-15',
  outcome: 'favorable',
  notes: 'Reliable',
  recorded_by_name: 'Dana Cole',
};

const answer = (overrides: Partial<ApplicantReferences> = {}): ApplicantReferences => ({
  references: [pat],
  stage: {
    step_id: 'step-2',
    required_count: 2,
    answered_count: 1,
    unfavorable_count: 0,
    required_before_advance: true,
    complete: false,
  },
  ...overrides,
});

describe('ApplicantReferencesSection', () => {
  beforeEach(() => {
    for (const mock of [mockGet, mockAdd, mockUpdate, mockDelete, mockRefresh]) mock.mockReset();
    vi.mocked(toast.error).mockReset();
    mockGet.mockResolvedValue(answer());
    mockAdd.mockResolvedValue(pat);
    mockUpdate.mockResolvedValue(pat);
    mockDelete.mockResolvedValue(undefined);
  });

  it('lists each reference and the count the server reports', async () => {
    renderWithRouter(<ApplicantReferencesSection applicant={applicant()} tz="UTC" />);

    expect(await screen.findByText('Pat Lee')).toBeInTheDocument();
    expect(screen.getByText('Professional · 555-0100')).toBeInTheDocument();
    expect(screen.getByText('Favorable')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('1 of 2 references answered');
  });

  it('records one, leaves blanks empty, and re-reads the applicant', async () => {
    const user = userEvent.setup();
    renderWithRouter(<ApplicantReferencesSection applicant={applicant()} tz="UTC" />);

    await user.click(await screen.findByRole('button', { name: 'Add reference' }));
    await user.type(screen.getByLabelText(/^Name/), ' Sam Roe ');
    await user.selectOptions(screen.getByLabelText('Type'), 'Personal');
    await user.type(screen.getByLabelText('Contacted on'), '2026-01-16');
    await user.selectOptions(screen.getByLabelText('Outcome'), 'Favorable with reservations');
    await user.click(screen.getByRole('button', { name: 'Save reference' }));

    await waitFor(() => expect(mockRefresh).toHaveBeenCalledWith('prospect-1'));
    expect(mockAdd).toHaveBeenCalledWith('prospect-1', {
      name: 'Sam Roe',
      reference_type: 'Personal',
      contact_info: null,
      contacted_on: '2026-01-16',
      outcome: 'reservations',
      notes: null,
    });
    expect(mockGet).toHaveBeenCalledTimes(2);
  });

  it('asks for a name, and for the date once there is an outcome', async () => {
    const user = userEvent.setup();
    renderWithRouter(<ApplicantReferencesSection applicant={applicant()} tz="UTC" />);

    await user.click(await screen.findByRole('button', { name: 'Add reference' }));
    await user.selectOptions(screen.getByLabelText('Outcome'), 'Could not reach them');
    await user.click(screen.getByRole('button', { name: 'Save reference' }));

    expect(screen.getByLabelText(/^Name/)).toHaveAccessibleDescription("Enter the reference's name");
    expect(screen.getByLabelText('Contacted on')).toHaveAccessibleDescription('Enter the date they were contacted');
    expect(mockAdd).not.toHaveBeenCalled();
  });

  it('sends null for a box emptied while editing', async () => {
    const user = userEvent.setup();
    renderWithRouter(<ApplicantReferencesSection applicant={applicant()} tz="UTC" />);

    await user.click(await screen.findByRole('button', { name: 'Edit reference from Pat Lee' }));
    await user.clear(screen.getByLabelText('Notes'));
    await user.click(screen.getByRole('button', { name: 'Save reference' }));

    await waitFor(() =>
      expect(mockUpdate).toHaveBeenCalledWith('prospect-1', 'ref-1', expect.objectContaining({ notes: null }))
    );
  });

  it('keeps the form open when the save is refused', async () => {
    mockAdd.mockRejectedValue(new Error('refused'));
    const user = userEvent.setup();
    renderWithRouter(<ApplicantReferencesSection applicant={applicant()} tz="UTC" />);

    await user.click(await screen.findByRole('button', { name: 'Add reference' }));
    await user.type(screen.getByLabelText(/^Name/), 'Sam Roe');
    await user.click(screen.getByRole('button', { name: 'Save reference' }));

    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(screen.getByLabelText(/^Name/)).toHaveValue('Sam Roe');
  });

  it('deletes one only after it is confirmed', async () => {
    const user = userEvent.setup();
    renderWithRouter(<ApplicantReferencesSection applicant={applicant()} tz="UTC" />);

    await user.click(await screen.findByRole('button', { name: 'Delete reference from Pat Lee' }));
    expect(mockDelete).not.toHaveBeenCalled();
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Delete reference' }));

    await waitFor(() => expect(mockDelete).toHaveBeenCalledWith('prospect-1', 'ref-1'));
  });

  it('keeps showing them on a later stage, without adding more', async () => {
    mockGet.mockResolvedValue(answer({ stage: null }));
    renderWithRouter(
      <ApplicantReferencesSection
        applicant={applicant({ current_stage_type: 'checklist', current_stage_config: undefined })}
        tz="UTC"
      />
    );

    expect(await screen.findByText('Pat Lee')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add reference' })).not.toBeInTheDocument();
  });

  it('asks for nothing when the viewer may not see the whole file', () => {
    renderWithRouter(
      <ApplicantAccessContext.Provider value={READ_ONLY_ACCESS}>
        <ApplicantReferencesSection applicant={applicant()} tz="UTC" />
      </ApplicantAccessContext.Provider>
    );

    expect(screen.queryByText('Reference Checks')).not.toBeInTheDocument();
    expect(mockGet).not.toHaveBeenCalled();
  });
});
