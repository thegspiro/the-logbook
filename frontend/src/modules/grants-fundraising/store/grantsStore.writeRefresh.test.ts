/**
 * App review B14 pass 7: a write on the grant detail page re-fetches the
 * grant to read back the totals the server recomputes. A write that saved
 * and a re-fetch that failed was reported as a failed save, inviting the
 * same budget line twice; and a re-fetch that landed after the officer had
 * opened another grant replaced that grant on screen.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { GrantApplication } from '../types';

const mockGetApplication = vi.fn();
const mockCreateBudgetItem = vi.fn();
const mockCreateNote = vi.fn();

vi.mock('../services/api', () => ({
  grantsService: {
    getApplication: (...args: unknown[]) => mockGetApplication(...args) as unknown,
    createBudgetItem: (...args: unknown[]) => mockCreateBudgetItem(...args) as unknown,
    createNote: (...args: unknown[]) => mockCreateNote(...args) as unknown,
  },
  fundraisingService: {},
}));

import { useGrantsStore } from './grantsStore';

const application = (id: string, grantProgramName: string): GrantApplication => ({
  id,
  organizationId: 'org-1',
  opportunityId: null,
  grantProgramName,
  grantAgency: 'Test Agency',
  applicationStatus: 'active',
  amountRequested: null,
  amountAwarded: null,
  matchAmount: null,
  matchSource: null,
  applicationDeadline: null,
  submittedDate: null,
  awardDate: null,
  grantStartDate: null,
  grantEndDate: null,
  projectDescription: null,
  narrativeSummary: null,
  budgetSummary: null,
  keyContacts: null,
  federalAwardId: null,
  nfirsCompliant: null,
  performancePeriodMonths: null,
  reportingFrequency: null,
  nextReportDue: null,
  finalReportDue: null,
  assignedTo: null,
  priority: 'medium',
  linkedCampaignId: null,
  notes: null,
  createdBy: null,
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
});

describe('grantsStore writes on the detail page', () => {
  beforeEach(() => {
    mockGetApplication.mockReset();
    mockCreateBudgetItem.mockReset();
    mockCreateNote.mockReset();
    useGrantsStore.setState({
      currentApplication: application('A', 'Alpha'),
      selectedApplication: application('A', 'Alpha'),
      isLoading: false,
      error: null,
    });
  });

  it('reports a saved line as saved when only the re-fetch fails', async () => {
    mockCreateBudgetItem.mockResolvedValue({ id: 'line-1' });
    mockGetApplication.mockRejectedValue(new Error('network'));

    await expect(useGrantsStore.getState().addBudgetItem('A', { category: 'equipment' })).resolves.toEqual({
      id: 'line-1',
    });
    expect(useGrantsStore.getState().error).toMatch(/saved/i);
  });

  it('does not let a late re-fetch replace the grant opened since', async () => {
    let releaseA: (value: GrantApplication) => void = () => undefined;
    mockCreateNote.mockResolvedValue({ id: 'note-1' });
    mockGetApplication
      .mockImplementationOnce(() => new Promise<GrantApplication>((resolve) => (releaseA = resolve)))
      .mockResolvedValueOnce(application('B', 'Bravo'));

    const write = useGrantsStore.getState().addGrantNote('A', { content: 'Called the agency' });
    await vi.waitFor(() => expect(mockGetApplication).toHaveBeenCalledTimes(1));
    await useGrantsStore.getState().fetchApplication('B');
    releaseA(application('A', 'Alpha'));
    await write;

    expect(useGrantsStore.getState().currentApplication?.id).toBe('B');
  });

  it('does not cancel a grant load started while a write was saving', async () => {
    // The refresh used the page-load counter, so a write that finished after
    // the officer had opened another grant dropped that grant's load for good.
    let saveNote: (value: unknown) => void = () => undefined;
    let releaseB: (value: GrantApplication) => void = () => undefined;
    mockCreateNote.mockImplementationOnce(() => new Promise((resolve) => (saveNote = resolve)));
    mockGetApplication
      .mockImplementationOnce(() => new Promise<GrantApplication>((resolve) => (releaseB = resolve)))
      .mockResolvedValue(application('A', 'Alpha'));

    const write = useGrantsStore.getState().addGrantNote('A', { content: 'Called the agency' });
    const load = useGrantsStore.getState().fetchApplication('B');
    saveNote({ id: 'note-1' });
    await write;
    releaseB(application('B', 'Bravo'));
    await load;

    expect(useGrantsStore.getState().currentApplication?.id).toBe('B');
  });
});
