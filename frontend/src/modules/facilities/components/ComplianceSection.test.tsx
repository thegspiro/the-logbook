import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ConfirmProvider } from '../../../contexts/ConfirmContext';
import { COMPLIANCE_TYPE_OPTIONS } from '../constants';

const getComplianceChecklists = vi.fn();
const createComplianceChecklist = vi.fn();
const deleteComplianceChecklist = vi.fn();

vi.mock('../../../services/api', () => ({
  facilitiesService: {
    getComplianceChecklists: (...args: unknown[]) => getComplianceChecklists(...args) as unknown,
    createComplianceChecklist: (...args: unknown[]) => createComplianceChecklist(...args) as unknown,
    deleteComplianceChecklist: (...args: unknown[]) => deleteComplianceChecklist(...args) as unknown,
  },
}));

const mockTimezone = vi.fn(() => 'UTC');
vi.mock('../../../hooks/useTimezone', () => ({ useTimezone: () => mockTimezone() }));

import ComplianceSection from './ComplianceSection';

// Mirrors ComplianceType in backend/app/models/facilities.py. Any value the
// form offers outside this set is a guaranteed 422 from the create endpoint.
const BACKEND_COMPLIANCE_TYPES = [
  'ada',
  'fire_code',
  'building_code',
  'health',
  'environmental',
  'osha',
  'nfpa',
  'other',
];

// The shape FacilityComplianceChecklistResponse actually serializes:
// camelCase aliases of the ORM columns, so the name arrives as checklistName.
const storedChecklist = {
  id: 'checklist-1',
  organizationId: 'org-1',
  facilityId: 'facility-1',
  checklistName: 'NFPA 1500 Annual Review',
  description: null,
  complianceType: 'nfpa',
  dueDate: null,
  isCompleted: false,
  completedDate: null,
  completedBy: null,
  createdBy: 'user-1',
  createdAt: '2026-10-01T00:00:00Z',
  updatedAt: '2026-10-01T00:00:00Z',
};

const renderSection = () =>
  render(
    <ConfirmProvider>
      <ComplianceSection facilityId="facility-1" canCreate canDelete />
    </ConfirmProvider>
  );

describe('ComplianceSection', () => {
  beforeEach(() => {
    getComplianceChecklists.mockReset();
    createComplianceChecklist.mockReset();
    deleteComplianceChecklist.mockReset();
    getComplianceChecklists.mockResolvedValue([storedChecklist]);
    createComplianceChecklist.mockResolvedValue(storedChecklist);
    deleteComplianceChecklist.mockResolvedValue(undefined);
  });

  it('renders the stored checklist name from the response', async () => {
    renderSection();

    expect(await screen.findByText('NFPA 1500 Annual Review')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Delete NFPA 1500 Annual Review' })).toBeInTheDocument();
  });

  it('creates a checklist with the checklist_name key the backend requires', async () => {
    renderSection();
    await screen.findByText('Compliance Checklists (1)');

    fireEvent.click(screen.getByRole('button', { name: /Add Checklist/i }));
    fireEvent.change(screen.getByPlaceholderText('e.g., NFPA 1500 Annual Review'), {
      target: { value: '  OSHA walkthrough  ' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Create Checklist' }));

    await waitFor(() => expect(createComplianceChecklist).toHaveBeenCalledTimes(1));
    // Blank optional fields are omitted from a create payload (pitfall #1).
    expect(createComplianceChecklist).toHaveBeenCalledWith({
      facility_id: 'facility-1',
      compliance_type: 'nfpa',
      checklist_name: 'OSHA walkthrough',
    });
  });

  it('sends the optional fields when they are filled in', async () => {
    renderSection();
    await screen.findByText('Compliance Checklists (1)');

    fireEvent.click(screen.getByRole('button', { name: /Add Checklist/i }));
    fireEvent.change(screen.getByPlaceholderText('e.g., NFPA 1500 Annual Review'), {
      target: { value: 'Health permit' },
    });
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'health' } });
    fireEvent.change(screen.getByLabelText('Due Date'), { target: { value: '2026-12-31' } });
    fireEvent.change(screen.getByLabelText('Description'), { target: { value: 'Kitchen' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create Checklist' }));

    await waitFor(() => expect(createComplianceChecklist).toHaveBeenCalledTimes(1));
    expect(createComplianceChecklist).toHaveBeenCalledWith({
      facility_id: 'facility-1',
      compliance_type: 'health',
      checklist_name: 'Health permit',
      description: 'Kitchen',
      due_date: '2026-12-31',
    });
  });

  it('offers only compliance types the backend accepts', () => {
    expect([...COMPLIANCE_TYPE_OPTIONS].sort()).toEqual([...BACKEND_COMPLIANCE_TYPES].sort());
  });
});

describe('ComplianceSection refusals and discarding', () => {
  beforeEach(() => {
    getComplianceChecklists.mockReset();
    createComplianceChecklist.mockReset();
    getComplianceChecklists.mockResolvedValue([storedChecklist]);
  });

  it('names a missing title on its field and creates nothing', async () => {
    renderSection();
    await screen.findByText('Compliance Checklists (1)');
    fireEvent.click(screen.getByRole('button', { name: /Add Checklist/i }));
    fireEvent.click(screen.getByRole('button', { name: 'Create Checklist' }));

    expect(screen.getByRole('textbox', { name: /^Title/ })).toHaveAccessibleDescription(
      'Enter a title for the checklist.'
    );
    expect(createComplianceChecklist).not.toHaveBeenCalled();
  });

  it('puts a 422 on the field it names', async () => {
    createComplianceChecklist.mockRejectedValueOnce({
      response: { status: 422, data: { detail: [{ field: 'checklist_name', message: 'Value is too long.' }] } },
    });
    renderSection();
    await screen.findByText('Compliance Checklists (1)');
    fireEvent.click(screen.getByRole('button', { name: /Add Checklist/i }));
    fireEvent.change(screen.getByPlaceholderText('e.g., NFPA 1500 Annual Review'), { target: { value: 'Long' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create Checklist' }));

    await waitFor(() =>
      expect(screen.getByRole('textbox', { name: /^Title/ })).toHaveAccessibleDescription(/Value is too long\./)
    );
  });

  it('asks before Cancel discards a typed title', async () => {
    renderSection();
    await screen.findByText('Compliance Checklists (1)');
    fireEvent.click(screen.getByRole('button', { name: /Add Checklist/i }));
    fireEvent.change(screen.getByPlaceholderText('e.g., NFPA 1500 Annual Review'), { target: { value: 'OSHA' } });
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Keep editing' }));
    expect(screen.getByPlaceholderText('e.g., NFPA 1500 Annual Review')).toHaveValue('OSHA');
  });
});

// App review B4 pass 7, FAC2-16: the due date, a calendar date, was compared
// with the clock as UTC midnight, so from 7 PM Eastern a checklist due
// tomorrow already read as overdue.
describe('ComplianceSection due dates in the department zone', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    // 8:30 PM on 30 November in New York; already 1 December in UTC.
    vi.setSystemTime(new Date('2026-12-01T01:30:00Z'));
    mockTimezone.mockReset();
    mockTimezone.mockReturnValue('America/New_York');
    getComplianceChecklists.mockReset();
  });

  afterEach(() => {
    vi.useRealTimers();
    mockTimezone.mockReset();
    mockTimezone.mockReturnValue('UTC');
  });

  it('does not mark a checklist due tomorrow as overdue', async () => {
    getComplianceChecklists.mockResolvedValue([{ ...storedChecklist, dueDate: '2026-12-01' }]);
    renderSection();

    const due = await screen.findByText(/^Due:/);
    expect(due).not.toHaveClass('text-red-500');
  });

  it('marks one due yesterday as overdue', async () => {
    getComplianceChecklists.mockResolvedValue([{ ...storedChecklist, dueDate: '2026-11-29' }]);
    renderSection();

    const due = await screen.findByText(/^Due:/);
    expect(due).toHaveClass('text-red-500');
  });
});

describe('ComplianceSection when the load fails', () => {
  beforeEach(() => {
    getComplianceChecklists.mockReset();
    getComplianceChecklists.mockRejectedValueOnce(new Error('Network Error'));
    getComplianceChecklists.mockResolvedValue([storedChecklist]);
  });

  it('says the load failed instead of reading as an empty list, and retries', async () => {
    renderSection();

    expect(await screen.findByRole('alert')).toHaveTextContent('Failed to load compliance checklists');
    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent(/^Compliance Checklists$/);
    expect(screen.queryByText('No compliance checklists yet.')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));

    expect(await screen.findByText('NFPA 1500 Annual Review')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent('Compliance Checklists (1)');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(getComplianceChecklists).toHaveBeenCalledTimes(2);
  });
});
