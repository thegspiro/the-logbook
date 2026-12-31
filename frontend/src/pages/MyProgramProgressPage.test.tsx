import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../test/utils';
import MyProgramProgressPage from './MyProgramProgressPage';

const mockGetEnrollmentProgress = vi.fn();
const mockGetProgramPhases = vi.fn();
const mockGetProgramRequirements = vi.fn();
const mockWithdrawEnrollment = vi.fn();
const mockUpdateProgress = vi.fn();

import { useAuthStore } from '../stores/authStore';

vi.mock('../services/api', () => ({
  trainingProgramService: {
    getEnrollmentProgress: (...a: unknown[]) => mockGetEnrollmentProgress(...a) as unknown,
    getProgramPhases: (...a: unknown[]) => mockGetProgramPhases(...a) as unknown,
    getProgramRequirements: (...a: unknown[]) => mockGetProgramRequirements(...a) as unknown,
    withdrawEnrollment: (...a: unknown[]) => mockWithdrawEnrollment(...a) as unknown,
    updateProgress: (...a: unknown[]) => mockUpdateProgress(...a) as unknown,
  },
}));

vi.mock('../hooks/useTimezone', () => ({ useTimezone: () => 'America/New_York' }));
vi.mock('../utils/dateFormatting', () => ({ formatDate: (d: string) => d || 'N/A' }));

const mockNavigate = vi.fn();
vi.mock('react-router', async () => {
  const actual = await vi.importActual('react-router');
  return {
    ...actual,
    useNavigate: () => mockNavigate,
    useParams: () => ({ enrollmentId: 'enr-1' }),
  };
});

describe('MyProgramProgressPage', () => {
  it.each([
    [1, '1 day left'],
    [2, '2 days left'],
    [-1, '1 day overdue'],
  ])('writes %i days remaining in words', async (days, wording) => {
    mockGetEnrollmentProgress.mockResolvedValue({
      enrollment: { id: 'enr-1', progress_percentage: 50, enrolled_at: '2026-02-01T00:00:00Z', status: 'active' },
      program: { id: 'prog-1', name: 'Recruit School' },
      requirement_progress: [],
      completed_requirements: 0,
      total_requirements: 0,
      next_milestones: [],
      is_behind_schedule: false,
      time_remaining_days: days,
    });
    renderWithRouter(<MyProgramProgressPage />);

    expect(await screen.findByText(wording)).toBeInTheDocument();
  });

  beforeEach(() => {
    vi.clearAllMocks();
    mockGetEnrollmentProgress.mockResolvedValue({
      enrollment: {
        id: 'enr-1',
        current_phase_id: 'ph-1',
        progress_percentage: 50,
        enrolled_at: '2026-02-01T00:00:00Z',
        status: 'active',
      },
      program: { id: 'prog-1', name: 'Recruit School' },
      current_phase: { id: 'ph-1', phase_number: 1, name: 'Basics' },
      requirement_progress: [
        {
          id: 'rp-1',
          requirement_id: 'req-1',
          status: 'completed',
          progress_percentage: 100,
          requirement: { id: 'req-1', name: 'Hose Ops' },
        },
        {
          id: 'rp-2',
          requirement_id: 'req-2',
          status: 'in_progress',
          progress_value: 12,
          progress_percentage: 50,
          requirement: { id: 'req-2', name: 'Ladder Ops', requirement_type: 'hours', required_hours: 24 },
        },
        {
          id: 'rp-3',
          requirement_id: 'req-3',
          status: 'waived',
          progress_percentage: 100,
          requirement: { id: 'req-3', name: 'Online Coursework', requirement_type: 'courses' },
        },
      ],
      completed_requirements: 1,
      total_requirements: 2,
      next_milestones: [],
      is_behind_schedule: false,
    });
    mockGetProgramPhases.mockResolvedValue([
      {
        id: 'ph-1',
        program_id: 'prog-1',
        phase_number: 1,
        name: 'Basics',
        requires_manual_advancement: false,
        created_at: '',
        updated_at: '',
      },
      {
        id: 'ph-2',
        program_id: 'prog-1',
        phase_number: 2,
        name: 'Advanced',
        requires_manual_advancement: false,
        created_at: '',
        updated_at: '',
      },
    ]);
    mockGetProgramRequirements.mockResolvedValue([
      {
        id: 'pr-1',
        program_id: 'prog-1',
        phase_id: 'ph-1',
        requirement_id: 'req-1',
        is_required: true,
        is_prerequisite: false,
        sort_order: 0,
        created_at: '',
      },
      {
        id: 'pr-2',
        program_id: 'prog-1',
        phase_id: 'ph-2',
        requirement_id: 'req-2',
        is_required: true,
        is_prerequisite: false,
        sort_order: 0,
        created_at: '',
      },
    ]);
    mockWithdrawEnrollment.mockResolvedValue({ id: 'enr-1', status: 'withdrawn' });
  });

  it('shows the program, current phase, and requirements grouped by phase', async () => {
    renderWithRouter(<MyProgramProgressPage />);

    expect(await screen.findByRole('heading', { name: 'Recruit School' })).toBeInTheDocument();
    expect(screen.getByText(/Phase 1 — Basics/)).toBeInTheDocument();
    // Requirements land under their phase headers.
    expect(screen.getByText(/Phase 1: Basics/)).toBeInTheDocument();
    expect(screen.getByText(/Phase 2: Advanced/)).toBeInTheDocument();
    expect(screen.getByText('Hose Ops')).toBeInTheDocument();
    expect(screen.getByText('Ladder Ops')).toBeInTheDocument();
    // Current-phase marker.
    expect(screen.getByText('You are here')).toBeInTheDocument();
  });

  it('shows the numeric target for a count-based requirement', async () => {
    renderWithRouter(<MyProgramProgressPage />);

    // "12 / 24 hrs" tells the student exactly what's left, not just a status.
    expect(await screen.findByText(/12 \/ 24 hrs/)).toBeInTheDocument();
  });

  it('says a linked requirement is the figure from the training record', async () => {
    // W26-1: the same 4 of 6 the member sees under Training Requirements.
    mockGetEnrollmentProgress.mockResolvedValue({
      enrollment: {
        id: 'enr-1',
        current_phase_id: null,
        progress_percentage: 33,
        enrolled_at: '2026-02-01T00:00:00Z',
        status: 'active',
      },
      program: { id: 'prog-1', name: 'Driver Candidate Program' },
      current_phase: null,
      requirement_progress: [
        {
          id: 'rp-9',
          requirement_id: 'req-9',
          status: 'in_progress',
          progress_value: 4,
          progress_percentage: 66.67,
          reads_compliance: true,
          requirement: { id: 'req-9', name: 'Annual Hazmat Hours', requirement_type: 'hours', required_hours: 6 },
        },
      ],
      completed_requirements: 0,
      total_requirements: 1,
      next_milestones: [],
      is_behind_schedule: false,
    });
    mockGetProgramPhases.mockResolvedValue([]);
    mockGetProgramRequirements.mockResolvedValue([]);
    renderWithRouter(<MyProgramProgressPage />);

    expect(await screen.findByText(/4 \/ 6 hrs/)).toBeInTheDocument();
    expect(screen.getByText(/Counted from your training record/)).toBeInTheDocument();
  });

  it('shows an action hint only on requirements that are not satisfied', async () => {
    renderWithRouter(<MyProgramProgressPage />);

    // The in-progress hours requirement (Ladder Ops) tells the student what to do.
    expect(await screen.findByText(/Attend training sessions to log hours/)).toBeInTheDocument();
    // The completed requirement (Hose Ops) has no action hint.
    expect(screen.queryByText(/Get signed off/)).not.toBeInTheDocument();
    // A waived requirement is also satisfied and must not tell the student to act.
    expect(screen.queryByText(/Finish the assigned coursework/)).not.toBeInTheDocument();
  });

  it('lets a member leave the program after confirming', async () => {
    renderWithRouter(<MyProgramProgressPage />);

    await userEvent.click(await screen.findByRole('button', { name: /Leave program/i }));
    // Confirm dialog appears; confirm the withdrawal.
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByRole('button', { name: /Leave program/i }));

    await waitFor(() => expect(mockWithdrawEnrollment).toHaveBeenCalledWith('enr-1'));
    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith('/training'));
  });

  it('counts down to the target only while the program is unfinished', async () => {
    const progress = (await mockGetEnrollmentProgress()) as { enrollment: Record<string, unknown> };
    const late = { ...progress, time_remaining_days: -12, is_behind_schedule: true };
    mockGetEnrollmentProgress.mockResolvedValue(late);
    const { unmount } = renderWithRouter(<MyProgramProgressPage />);
    expect(await screen.findByText('12 days overdue')).toBeInTheDocument();
    expect(screen.getByText('Behind schedule')).toBeInTheDocument();
    unmount();

    mockGetEnrollmentProgress.mockResolvedValue({
      ...late,
      enrollment: { ...progress.enrollment, status: 'completed' },
    });
    renderWithRouter(<MyProgramProgressPage />);
    expect(await screen.findByText('Hose Ops')).toBeInTheDocument();
    expect(screen.queryByText('12 days overdue')).not.toBeInTheDocument();
    expect(screen.queryByText('Behind schedule')).not.toBeInTheDocument();
  });

  it('hides the Leave button when the enrollment is not active', async () => {
    mockGetEnrollmentProgress.mockResolvedValue({
      enrollment: {
        id: 'enr-1',
        current_phase_id: 'ph-1',
        progress_percentage: 100,
        enrolled_at: '2026-02-01T00:00:00Z',
        status: 'completed',
      },
      program: { id: 'prog-1', name: 'Recruit School' },
      current_phase: { id: 'ph-1', phase_number: 1, name: 'Basics' },
      requirement_progress: [],
      completed_requirements: 0,
      total_requirements: 0,
      next_milestones: [],
      is_behind_schedule: false,
    });

    renderWithRouter(<MyProgramProgressPage />);

    expect(await screen.findByRole('heading', { name: 'Recruit School' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Leave program/i })).not.toBeInTheDocument();
  });
});

describe('MyProgramProgressPage — where the enrollment stands', () => {
  const standing = (status: string, extra: Record<string, unknown> = {}) => {
    mockGetEnrollmentProgress.mockReset();
    mockGetEnrollmentProgress.mockResolvedValue({
      enrollment: {
        id: 'enr-1',
        current_phase_id: null,
        progress_percentage: 40,
        enrolled_at: '2026-02-01T00:00:00Z',
        status,
      },
      program: { id: 'prog-1', name: 'Recruit School' },
      current_phase: null,
      requirement_progress: [],
      completed_requirements: 0,
      total_requirements: 1,
      next_milestones: [],
      is_behind_schedule: true,
      ...extra,
    });
    mockGetProgramPhases.mockReset();
    mockGetProgramPhases.mockResolvedValue([]);
    mockGetProgramRequirements.mockReset();
    mockGetProgramRequirements.mockResolvedValue([]);
    renderWithRouter(<MyProgramProgressPage />);
  };

  it.each([
    ['on_hold', 'On Hold'],
    ['expired', 'Expired'],
    ['withdrawn', 'Withdrawn'],
    ['completed', 'Completed'],
    ['active', 'Active'],
  ])('names a %s enrollment', async (status, label) => {
    standing(status);
    expect(await screen.findByText(`Status: ${label}`)).toBeInTheDocument();
  });

  it('calls only a running enrollment behind schedule', async () => {
    standing('expired', { time_remaining_days: -3 });
    expect(await screen.findByText('Status: Expired')).toBeInTheDocument();
    expect(screen.queryByText('Behind schedule')).not.toBeInTheDocument();
  });

  it('says a running enrollment is behind schedule', async () => {
    standing('active');
    expect(await screen.findByText('Behind schedule')).toBeInTheDocument();
  });

  it.each([
    [1, '1 day left'],
    [-1, '1 day overdue'],
    [2, '2 days left'],
  ])('counts %i days in words that fit', async (days, text) => {
    standing('active', { time_remaining_days: days });
    expect(await screen.findByText(text)).toBeInTheDocument();
  });

  it('counts no days once the enrollment has ended', async () => {
    standing('completed', { time_remaining_days: -20 });
    expect(await screen.findByText('Status: Completed')).toBeInTheDocument();
    expect(screen.queryByText(/overdue/)).not.toBeInTheDocument();
  });
});

describe('MyProgramProgressPage — checklist steps', () => {
  const checklistRecord = {
    id: 'rp-check',
    enrollment_id: 'enr-1',
    requirement_id: 'req-check',
    status: 'in_progress',
    progress_value: 1,
    progress_percentage: 33,
    progress_notes: { checklist_done: ['s1'] },
    created_at: '',
    updated_at: '',
    requirement: {
      id: 'req-check',
      name: 'Station Orientation',
      requirement_type: 'checklist',
      checklist_items: [
        { id: 's1', text: 'Station tour', member_visible: true },
        { id: 's2', text: 'PPE issued', member_visible: true, member_can_complete: true },
        { id: 's3', text: 'References called', member_visible: false },
      ],
    },
  };

  beforeEach(() => {
    vi.clearAllMocks();
    mockGetEnrollmentProgress.mockResolvedValue({
      enrollment: {
        id: 'enr-1',
        current_phase_id: null,
        progress_percentage: 33,
        enrolled_at: '2026-02-01T00:00:00Z',
        status: 'active',
      },
      program: { id: 'prog-1', name: 'Recruit School' },
      current_phase: null,
      requirement_progress: [checklistRecord],
      completed_requirements: 0,
      total_requirements: 1,
      next_milestones: [],
      is_behind_schedule: false,
    });
    mockGetProgramPhases.mockResolvedValue([]);
    mockGetProgramRequirements.mockResolvedValue([
      {
        id: 'pr-check',
        program_id: 'prog-1',
        phase_id: null,
        requirement_id: 'req-check',
        is_required: true,
        is_prerequisite: false,
        sort_order: 0,
        created_at: '',
      },
    ]);
    mockUpdateProgress.mockResolvedValue({
      ...checklistRecord,
      progress_notes: { checklist_done: ['s1'], checklist_claimed: ['s2'] },
    });
  });

  it('names the steps instead of leaving the member to guess', async () => {
    renderWithRouter(<MyProgramProgressPage />);

    expect(await screen.findByText('Station tour')).toBeInTheDocument();
    expect(screen.getByText('PPE issued')).toBeInTheDocument();
  });

  it('lets a member report an enabled step for officer validation', async () => {
    renderWithRouter(<MyProgramProgressPage />);

    await userEvent.click(await screen.findByRole('checkbox', { name: 'Report PPE issued complete' }));

    await waitFor(() => expect(mockUpdateProgress).toHaveBeenCalledWith('rp-check', { checklist_claimed: ['s2'] }));
    expect(await screen.findByText(/PPE issued — awaiting officer validation/)).toBeInTheDocument();
  });

  it('shows the steps with nothing to change at a shared station', async () => {
    useAuthStore.setState({ user: { id: 'u1', station: { id: 's1', name: 'Hall', areas: ['training'] } } as never });
    try {
      renderWithRouter(<MyProgramProgressPage />);

      expect(await screen.findByText('PPE issued')).toBeInTheDocument();
      expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /Leave program/i })).not.toBeInTheDocument();
    } finally {
      useAuthStore.setState({ user: null });
    }
  });

  it('keeps an officer-only step off the page but still counts it', async () => {
    renderWithRouter(<MyProgramProgressPage />);

    await screen.findByText('Station tour');
    // The text of a hidden step is never rendered...
    expect(screen.queryByText('References called')).not.toBeInTheDocument();
    // ...but it is accounted for, so "1 / 3 steps" still adds up on screen.
    expect(screen.getByText(/1 more step your officer records/)).toBeInTheDocument();
    expect(screen.getByText(/1 \/ 3 steps/)).toBeInTheDocument();
  });
});

describe('MyProgramProgressPage — locked requirements', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetEnrollmentProgress.mockResolvedValue({
      enrollment: {
        id: 'enr-1',
        current_phase_id: null,
        progress_percentage: 0,
        enrolled_at: '2026-02-01T00:00:00Z',
        status: 'active',
      },
      program: { id: 'prog-1', name: 'Recruit School' },
      requirement_progress: [
        {
          id: 'rp-gate',
          requirement_id: 'req-gate',
          status: 'not_started',
          progress_percentage: 0,
          requirement: { id: 'req-gate', name: 'Orientation' },
        },
        {
          id: 'rp-locked',
          requirement_id: 'req-locked',
          status: 'not_started',
          progress_percentage: 0,
          requirement: { id: 'req-locked', name: 'Ride-Alongs' },
        },
      ],
      completed_requirements: 0,
      total_requirements: 2,
      next_milestones: [],
      is_behind_schedule: false,
      locked_requirements: { 'req-locked': ['Orientation'] },
    });
    mockGetProgramPhases.mockResolvedValue([]);
    mockGetProgramRequirements.mockResolvedValue([
      {
        id: 'pr-gate',
        program_id: 'prog-1',
        phase_id: null,
        requirement_id: 'req-gate',
        is_required: true,
        is_prerequisite: true,
        sort_order: 0,
        created_at: '',
      },
      {
        id: 'pr-locked',
        program_id: 'prog-1',
        phase_id: null,
        requirement_id: 'req-locked',
        is_required: true,
        is_prerequisite: false,
        sort_order: 1,
        created_at: '',
      },
    ]);
  });

  it('says what unlocks a gated requirement rather than hiding it', async () => {
    renderWithRouter(<MyProgramProgressPage />);

    // The step is still listed — a step that vanishes reads as a bug.
    expect(await screen.findByText('Ride-Alongs')).toBeInTheDocument();
    expect(screen.getByText(/Locked until you finish Orientation/)).toBeInTheDocument();
  });

  it('leaves the prerequisite itself open', async () => {
    renderWithRouter(<MyProgramProgressPage />);

    await screen.findByText('Orientation');
    // Exactly one of the two requirements is gated — the prerequisite is not
    // locked behind itself.
    expect(screen.getAllByText(/Locked until/)).toHaveLength(1);
  });
});

describe('MyProgramProgressPage — due dates and the program’s own wording', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetEnrollmentProgress.mockReset();
    mockGetEnrollmentProgress.mockResolvedValue({
      enrollment: {
        id: 'enr-1',
        current_phase_id: null,
        progress_percentage: 30,
        enrolled_at: '2026-02-01T00:00:00Z',
        status: 'active',
      },
      program: { id: 'prog-1', name: 'Recruit School' },
      requirement_progress: [
        {
          id: 'rp-late',
          requirement_id: 'req-late',
          status: 'in_progress',
          progress_percentage: 40,
          due_date: '2026-03-03',
          is_overdue: true,
          program_specific_description: 'Book through the county class list.',
          requirement: { id: 'req-late', name: 'CPR', description: 'The department-wide CPR standard.' },
        },
        {
          id: 'rp-soon',
          requirement_id: 'req-soon',
          status: 'not_started',
          progress_percentage: 0,
          due_date: '2026-04-01',
          is_overdue: false,
          program_specific_description: null,
          requirement: { id: 'req-soon', name: 'Ladder Drills', description: 'Raise and climb a 24-ft ladder.' },
        },
        {
          id: 'rp-none',
          requirement_id: 'req-none',
          status: 'not_started',
          progress_percentage: 0,
          due_date: null,
          is_overdue: false,
          requirement: { id: 'req-none', name: 'Station Tour' },
        },
      ],
      completed_requirements: 0,
      total_requirements: 3,
      next_milestones: [],
      is_behind_schedule: false,
    });
    mockGetProgramPhases.mockReset();
    mockGetProgramPhases.mockResolvedValue([]);
    mockGetProgramRequirements.mockReset();
    mockGetProgramRequirements.mockResolvedValue([]);
  });

  it('shows the server’s due date and overdue verdict per requirement', async () => {
    renderWithRouter(<MyProgramProgressPage />);

    expect(await screen.findByText(/Overdue — was due 2026-03-03/)).toBeInTheDocument();
    expect(screen.getByText(/^Due 2026-04-01/)).toBeInTheDocument();
    // A requirement with no due date says nothing about one.
    expect(screen.getAllByText(/Due |was due/)).toHaveLength(2);
  });

  it('replaces the generic description with the program’s own when one is set', async () => {
    renderWithRouter(<MyProgramProgressPage />);

    expect(await screen.findByText('Book through the county class list.')).toBeInTheDocument();
    expect(screen.queryByText('The department-wide CPR standard.')).not.toBeInTheDocument();
    expect(screen.getByText('Raise and climb a 24-ft ladder.')).toBeInTheDocument();
  });

  it('never calls a satisfied requirement overdue', async () => {
    const progress = (await mockGetEnrollmentProgress()) as {
      requirement_progress: Record<string, unknown>[];
    };
    const late = progress.requirement_progress[0] ?? {};
    mockGetEnrollmentProgress.mockResolvedValue({
      ...progress,
      // Even if a stale flag arrived with it, a completed row is not late.
      requirement_progress: [{ ...late, status: 'completed', progress_percentage: 100 }],
    });
    renderWithRouter(<MyProgramProgressPage />);

    expect(await screen.findByText(/^Due 2026-03-03/)).toBeInTheDocument();
    expect(screen.queryByText(/Overdue/)).not.toBeInTheDocument();
  });
});

describe('MyProgramProgressPage — an inactive requirement', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetEnrollmentProgress.mockReset();
    mockGetEnrollmentProgress.mockResolvedValue({
      enrollment: {
        id: 'enr-1',
        current_phase_id: null,
        progress_percentage: 100,
        enrolled_at: '2026-02-01T00:00:00Z',
        status: 'active',
      },
      program: { id: 'prog-1', name: 'Hazmat Ops' },
      requirement_progress: [
        {
          id: 'rp-live',
          requirement_id: 'req-live',
          status: 'completed',
          progress_percentage: 100,
          requirement: { id: 'req-live', name: 'Hazmat Awareness', active: true },
        },
        {
          id: 'rp-retired',
          requirement_id: 'req-retired',
          status: 'in_progress',
          progress_percentage: 50,
          requirement: { id: 'req-retired', name: 'Legacy Decon Drill', active: false },
        },
      ],
      completed_requirements: 1,
      total_requirements: 1,
      next_milestones: [],
      is_behind_schedule: false,
      locked_requirements: {},
    });
    mockGetProgramPhases.mockReset();
    mockGetProgramPhases.mockResolvedValue([]);
    mockGetProgramRequirements.mockReset();
    mockGetProgramRequirements.mockResolvedValue([]);
  });

  it('keeps it listed, marked as not currently required', async () => {
    renderWithRouter(<MyProgramProgressPage />);

    expect(await screen.findByText('Legacy Decon Drill')).toBeInTheDocument();
    expect(screen.getAllByText('Inactive — not currently required')).toHaveLength(1);
  });
});

describe('MyProgramProgressPage — no active requirements', () => {
  // Every required item in the pipeline is inactive. The server completes
  // nobody for finishing an empty set and says so; the stored 100% is left
  // over from before and must not be shown as progress.
  const progress = (status: string) => ({
    enrollment: {
      id: 'enr-1',
      current_phase_id: 'ph-1',
      progress_percentage: 100,
      enrolled_at: '2026-02-01T00:00:00Z',
      status,
    },
    program: { id: 'prog-1', name: 'Hazmat Ops' },
    current_phase: { id: 'ph-1', phase_number: 1, name: 'Awareness' },
    requirement_progress: [
      {
        id: 'rp-retired',
        requirement_id: 'req-retired',
        status: 'in_progress',
        progress_percentage: 40,
        due_date: null,
        is_overdue: false,
        requirement: { id: 'req-retired', name: 'Legacy Decon Drill', active: false },
      },
    ],
    completed_requirements: 0,
    total_requirements: 0,
    next_milestones: [{ id: 'ms-1', name: 'Halfway', completion_percentage_threshold: 50 }],
    is_behind_schedule: true,
    locked_requirements: {},
    no_active_requirements: true,
    phases_without_active_requirements: ['ph-1'],
  });

  beforeEach(() => {
    vi.clearAllMocks();
    mockGetEnrollmentProgress.mockReset();
    mockGetEnrollmentProgress.mockResolvedValue(progress('active'));
    mockGetProgramPhases.mockReset();
    mockGetProgramPhases.mockResolvedValue([
      {
        id: 'ph-1',
        program_id: 'prog-1',
        phase_number: 1,
        name: 'Awareness',
        requires_manual_advancement: false,
        created_at: '',
        updated_at: '',
      },
    ]);
    mockGetProgramRequirements.mockReset();
    mockGetProgramRequirements.mockResolvedValue([
      {
        id: 'pr-1',
        program_id: 'prog-1',
        phase_id: 'ph-1',
        requirement_id: 'req-retired',
        is_required: true,
        is_prerequisite: false,
        sort_order: 0,
        created_at: '',
      },
    ]);
  });

  it('says there are no active requirements instead of a percentage', async () => {
    renderWithRouter(<MyProgramProgressPage />);

    expect(await screen.findByText('Legacy Decon Drill')).toBeInTheDocument();
    // Once for the pipeline, once for its only phase.
    expect(screen.getAllByText('No active requirements')).toHaveLength(2);
    expect(screen.getByText(/so it will not complete on its own/)).toBeInTheDocument();
    expect(screen.queryByText('100%')).not.toBeInTheDocument();
    expect(screen.queryByText(/0\/0 requirements complete/)).not.toBeInTheDocument();
    expect(screen.queryByText('Behind schedule')).not.toBeInTheDocument();
    // The heading was "Next milestones" until every milestone was listed.
    expect(screen.queryByRole('heading', { name: 'Milestones' })).not.toBeInTheDocument();
    // The phase is not marked complete just because nothing in it counts.
    expect(screen.queryByLabelText('Phase complete')).not.toBeInTheDocument();
  });

  it('leaves a finished enrollment showing the figure it finished with', async () => {
    mockGetEnrollmentProgress.mockResolvedValue(progress('completed'));
    renderWithRouter(<MyProgramProgressPage />);

    expect(await screen.findByText('100%')).toBeInTheDocument();
    // The phase notice still explains why the phase itself is not complete.
    expect(screen.getAllByText('No active requirements')).toHaveLength(1);
  });

  it('shows no due or overdue date beside an inactive requirement, only the badge', async () => {
    renderWithRouter(<MyProgramProgressPage />);

    expect(await screen.findByText('Legacy Decon Drill')).toBeInTheDocument();
    expect(screen.getByText('Inactive — not currently required')).toBeInTheDocument();
    expect(screen.queryByText(/Due |was due|Overdue/)).not.toBeInTheDocument();
  });
});

describe('MyProgramProgressPage — milestones', () => {
  const base = {
    enrollment: {
      id: 'enr-1',
      current_phase_id: null,
      progress_percentage: 40,
      enrolled_at: '2026-02-01T00:00:00Z',
      status: 'active',
    },
    program: { id: 'prog-1', name: 'Recruit School' },
    requirement_progress: [],
    completed_requirements: 0,
    total_requirements: 1,
    next_milestones: [],
    is_behind_schedule: false,
  };

  beforeEach(() => {
    mockGetEnrollmentProgress.mockReset();
    mockGetProgramPhases.mockReset();
    mockGetProgramPhases.mockResolvedValue([]);
    mockGetProgramRequirements.mockReset();
    mockGetProgramRequirements.mockResolvedValue([]);
  });

  it('lists every milestone with what is done and what is reached', async () => {
    mockGetEnrollmentProgress.mockResolvedValue({
      ...base,
      milestones: [
        {
          id: 'ms-1',
          name: 'Quarter way',
          completion_percentage_threshold: 25,
          percentage_met: true,
          item_match_mode: 'all',
          items: [],
          reached: true,
          reached_at: '2026-03-01T00:00:00Z',
        },
        {
          id: 'ms-2',
          name: 'Engine ready',
          completion_percentage_threshold: null,
          percentage_met: true,
          item_match_mode: 'all',
          items: [
            { item_type: 'course', item_id: 'c-1', name: 'Pump Operations', completed: true },
            { item_type: 'knowledge_test', item_id: 'k-1', name: 'Hydraulics Exam', completed: false },
          ],
          reached: false,
          reached_at: null,
        },
      ],
    });
    renderWithRouter(<MyProgramProgressPage />);

    expect(await screen.findByRole('heading', { name: 'Milestones' })).toBeInTheDocument();
    expect(screen.getByText('Reached 2026-03-01T00:00:00Z')).toBeInTheDocument();
    expect(screen.getByText('After completing all of Pump Operations and Hydraulics Exam')).toBeInTheDocument();
    const [pump, hydraulics] = within(
      screen.getByRole('list', { name: 'Courses and tests for Engine ready' })
    ).getAllByRole('listitem');
    expect(pump).toHaveTextContent('Pump Operations');
    expect(within(pump as HTMLElement).getByLabelText('Completed')).toBeInTheDocument();
    expect(hydraulics).toHaveTextContent('Hydraulics Exam');
    expect(within(hydraulics as HTMLElement).getByLabelText('Not completed')).toBeInTheDocument();
  });

  it('still lists upcoming percentage milestones from a response without the full list', async () => {
    mockGetEnrollmentProgress.mockResolvedValue({
      ...base,
      next_milestones: [{ id: 'ms-1', name: 'Halfway', completion_percentage_threshold: 50, created_at: '' }],
    });
    renderWithRouter(<MyProgramProgressPage />);

    expect(await screen.findByText('Halfway')).toBeInTheDocument();
    expect(screen.getByText('At 50% complete')).toBeInTheDocument();
  });
});
