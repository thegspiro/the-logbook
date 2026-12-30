import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { formatTime } from '../../utils/dateFormatting';
import { renderWithRouter } from '../../test/utils';
import toast from 'react-hot-toast';
import { ShiftReportsTab } from './ShiftReportsTab';
import type { OfficerShiftAnalytics, ShiftCompletionReport } from '../../types/training';

const mockGetMyReports = vi.fn();
const mockGetFiledReports = vi.fn();
const mockGetDraftReports = vi.fn();
const mockGetPendingReview = vi.fn();
const mockGetFlagged = vi.fn();
const mockGetConfig = vi.fn();
const mockGetUsers = vi.fn();
const mockGetRecentShifts = vi.fn();
const mockGetByOfficer = vi.fn();
const mockGetOfficerAnalytics = vi.fn();
const mockGetShiftCrewStatus = vi.fn();
const mockGetEvaluationRoster = vi.fn();
const mockGetShift = vi.fn();
const mockBatchCreate = vi.fn();
const mockUpdateReport = vi.fn();
const mockGetReport = vi.fn();
const mockReviewReport = vi.fn();
const mockBatchReview = vi.fn();
const mockSubmitAll = vi.fn();
const mockGetOrgSettings = vi.fn();
const mockGetReviewAccess = vi.fn();
let canManage = true;
let canViewAnalytics = false;
let station: { id: string; name: string } | null = null;

vi.mock('../../services/api', () => ({
  shiftCompletionService: {
    getMyReports: (...a: unknown[]) => mockGetMyReports(...a) as unknown,
    getFiledReports: (...a: unknown[]) => mockGetFiledReports(...a) as unknown,
    getDraftReports: (...a: unknown[]) => mockGetDraftReports(...a) as unknown,
    getPendingReviewReports: (...a: unknown[]) => mockGetPendingReview(...a) as unknown,
    getFlaggedReports: (...a: unknown[]) => mockGetFlagged(...a) as unknown,
    getReportsByOfficer: (...a: unknown[]) => mockGetByOfficer(...a) as unknown,
    getOfficerAnalytics: (...a: unknown[]) => mockGetOfficerAnalytics(...a) as unknown,
    getMyStats: () => Promise.resolve(null),
    getShiftCrewStatus: (...a: unknown[]) => mockGetShiftCrewStatus(...a) as unknown,
    batchCreateReports: (...a: unknown[]) => mockBatchCreate(...a) as unknown,
    updateReport: (...a: unknown[]) => mockUpdateReport(...a) as unknown,
    getReport: (...a: unknown[]) => mockGetReport(...a) as unknown,
    reviewReport: (...a: unknown[]) => mockReviewReport(...a) as unknown,
    batchReviewReports: (...a: unknown[]) => mockBatchReview(...a) as unknown,
    submitAllDrafts: (...a: unknown[]) => mockSubmitAll(...a) as unknown,
    getReviewAccess: (...a: unknown[]) => mockGetReviewAccess(...a) as unknown,
  },
  trainingModuleConfigService: {
    getConfig: (...a: unknown[]) => mockGetConfig(...a) as unknown,
  },
  shiftEvaluationService: {
    getRoster: (...a: unknown[]) => mockGetEvaluationRoster(...a) as unknown,
  },
  userService: {
    getUsers: (...a: unknown[]) => mockGetUsers(...a) as unknown,
  },
  organizationService: {
    getSettings: (...a: unknown[]) => mockGetOrgSettings(...a) as unknown,
  },
}));

vi.mock('../../modules/scheduling/services/api', () => ({
  schedulingService: {
    getRecentShiftsForReports: (...a: unknown[]) => mockGetRecentShifts(...a) as unknown,
    getShifts: (...a: unknown[]) => mockGetRecentShifts(...a) as unknown,
    getShift: (...a: unknown[]) => mockGetShift(...a) as unknown,
  },
}));

// jsdom has no IndexedDB, which the offline queue opens on mount.
vi.mock('../../utils/shiftReportOfflineQueue', () => ({
  pendingReportCount: () => Promise.resolve(0),
  enqueueShiftReport: () => Promise.resolve(),
  listOwnPendingReports: () => Promise.resolve([]),
  dequeueShiftReport: () => Promise.resolve(),
}));

vi.mock('../../hooks/useTimezone', () => ({
  useTimezone: () => 'America/New_York',
}));

vi.mock('../../stores/authStore', () => ({
  useAuthStore: () => ({
    user: { id: 'user-1', first_name: 'Dana', last_name: 'Ruiz', station },
    checkPermission: (p: string) => (p === 'training.view_analytics' ? canViewAnalytics : canManage),
  }),
}));

let searchParams = new URLSearchParams();
vi.mock('react-router', async () => {
  const actual = await vi.importActual('react-router');
  return {
    ...actual,
    useSearchParams: () => [searchParams, vi.fn()],
  };
});

beforeEach(() => {
  vi.clearAllMocks();
  searchParams = new URLSearchParams();
  // A report saves its draft when it closes, so one test's draft would
  // otherwise be restored into the next test's report for the same shift.
  localStorage.clear();
  // Drafts are saved only while a member is signed in.
  // No department form unless a block says otherwise.
  mockGetEvaluationRoster.mockReset();
  mockGetEvaluationRoster.mockResolvedValue({ shift_id: 'sh1', requirements: [] });
  canManage = true;
  canViewAnalytics = false;
  station = null;
  mockGetMyReports.mockResolvedValue([]);
  mockGetFiledReports.mockResolvedValue([]);
  mockGetDraftReports.mockResolvedValue([]);
  mockGetPendingReview.mockResolvedValue([]);
  mockGetFlagged.mockResolvedValue([]);
  mockGetConfig.mockResolvedValue({});
  mockGetUsers.mockResolvedValue([]);
  mockGetRecentShifts.mockResolvedValue({ shifts: [], total: 0 });
  mockGetByOfficer.mockReset();
  mockGetByOfficer.mockResolvedValue([]);
  mockGetOfficerAnalytics.mockReset();
  mockGetOfficerAnalytics.mockResolvedValue(null);
  mockGetOrgSettings.mockReset();
  mockGetOrgSettings.mockResolvedValue({});
  mockGetReviewAccess.mockReset();
  mockGetReviewAccess.mockResolvedValue({ can_review: false, by_role: false });
});

describe('ShiftReportsTab — at a shared station', () => {
  // The server refuses the review queue and the department's reports there.
  beforeEach(() => {
    canViewAnalytics = true;
    mockGetConfig.mockResolvedValue({ report_review_required: true });
  });

  it.each([
    ['offers them on the officer’s own device', null, true],
    ['keeps to the officer’s own reports there', { id: 's1', name: 'Bay desk' }, false],
  ])('%s', async (_name, at, offered) => {
    station = at;
    searchParams = new URLSearchParams('view=pending-review');
    renderWithRouter(<ShiftReportsTab />);
    expect(await screen.findByRole('button', { name: 'Written by me' })).toBeInTheDocument();
    // The review tabs wait for the department's settings.
    await waitFor(() => expect(screen.queryAllByRole('button', { name: 'Flagged' })).toHaveLength(offered ? 1 : 0));
    expect(screen.queryAllByText(/Only your own reports open at this station/)).toHaveLength(offered ? 0 : 1);
    expect(mockGetConfig).toHaveBeenCalled();
    for (const name of ['Department', 'Review Queue', 'Flagged']) {
      expect(screen.queryAllByRole('button', { name })).toHaveLength(offered ? 1 : 0);
    }
    expect(mockGetPendingReview.mock.calls.length > 0).toBe(offered);
  });
});

describe('ShiftReportsTab — a reviewer by the department role', () => {
  // 2026-10-31: the reviewer role chosen in Shift Reports settings lets its
  // holders review without training.manage. The server says who they are.
  beforeEach(() => {
    canManage = false;
    mockGetReviewAccess.mockResolvedValue({ can_review: true, by_role: true });
  });

  it('offers the review queue and flagged lists', async () => {
    const user = userEvent.setup();
    renderWithRouter(<ShiftReportsTab />);

    await user.click(await screen.findByRole('button', { name: 'Review Queue' }));

    expect(screen.getByRole('button', { name: 'Flagged' })).toBeInTheDocument();
    await waitFor(() => expect(mockGetPendingReview).toHaveBeenCalled());
  });

  it('opens the queue a notification links to', async () => {
    searchParams = new URLSearchParams('view=pending-review');
    renderWithRouter(<ShiftReportsTab />);

    await waitFor(() => expect(mockGetPendingReview).toHaveBeenCalled());
  });

  it('offers neither to a member the role does not cover', async () => {
    mockGetReviewAccess.mockResolvedValue({ can_review: false, by_role: false });
    renderWithRouter(<ShiftReportsTab />);

    await waitFor(() => expect(mockGetReviewAccess).toHaveBeenCalled());
    expect(screen.queryByRole('button', { name: 'Review Queue' })).not.toBeInTheDocument();
  });
});

describe('ShiftReportsTab — the view named in the URL', () => {
  // The training module's "Go to Shift Reports" button links to
  // ?tab=shift-reports&view=create. Only `drafts` was honoured, so an officer
  // told to "select a shift and validate hours" landed on the filed list.
  it('opens the new-report form for view=create', async () => {
    searchParams = new URLSearchParams('view=create');
    renderWithRouter(<ShiftReportsTab />);

    expect(await screen.findByText('New Shift Completion Report')).toBeInTheDocument();
  });

  it('still opens the drafts view for view=drafts', async () => {
    searchParams = new URLSearchParams('view=drafts');
    renderWithRouter(<ShiftReportsTab />);

    expect(await screen.findByText(/No draft reports/)).toBeInTheDocument();
  });

  it('falls back to the filed list when the view is not one it knows', async () => {
    searchParams = new URLSearchParams('view=nonsense');
    renderWithRouter(<ShiftReportsTab />);

    // The list's own empty state, not the toggle button: every view renders
    // the whole toggle, so finding the button proved nothing about which view
    // was selected. This string belongs to the filed list alone.
    expect(await screen.findByText('No reports filed yet')).toBeInTheDocument();
    expect(screen.queryByText('New Shift Completion Report')).not.toBeInTheDocument();
  });
});

describe('ShiftReportsTab — a member with no reports', () => {
  beforeEach(() => {
    canManage = false;
  });

  // A member has one view, and it was presented as a one-segment toggle: a
  // highlighted "About me" button that did nothing when pressed.
  it('names the view instead of rendering a one-button toggle', async () => {
    renderWithRouter(<ShiftReportsTab />);

    expect(await screen.findByRole('heading', { name: 'Shift reports about you' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'About me' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /New/ })).not.toBeInTheDocument();
  });

  it('explains when a report will appear and what it holds', async () => {
    renderWithRouter(<ShiftReportsTab />);

    expect(await screen.findByRole('heading', { name: 'No shift reports yet' })).toBeInTheDocument();
    expect(screen.getByText(/When an officer files a report for a shift you worked/)).toBeInTheDocument();
    expect(screen.getByText(/A place to acknowledge it/)).toBeInTheDocument();
    expect(screen.queryByText(/Each report is reviewed before it is shared with you/)).not.toBeInTheDocument();
  });

  it('says reports are reviewed first when the department requires review', async () => {
    mockGetConfig.mockResolvedValue({ report_review_required: true });
    renderWithRouter(<ShiftReportsTab />);

    expect(await screen.findByText(/Each report is reviewed before it is shared with you/)).toBeInTheDocument();
  });
});

describe('ShiftReportsTab — an officer who has filed nothing', () => {
  it('keeps the view toggle and offers to write the first report', async () => {
    renderWithRouter(<ShiftReportsTab />);

    expect(await screen.findByText('No reports filed yet')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'About me' })).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Write a report' }));

    expect(await screen.findByText('New Shift Completion Report')).toBeInTheDocument();
  });
});

describe('ShiftReportsTab — Written by me', () => {
  const report = (over: Partial<ShiftCompletionReport>): ShiftCompletionReport => ({
    id: 'r-1',
    organization_id: 'org-1',
    shift_date: '2026-09-20',
    trainee_id: 'user-2',
    officer_id: 'user-1',
    trainee_name: 'Sam Lee',
    officer_name: 'Dana Ruiz',
    hours_on_shift: 12,
    calls_responded: 3,
    review_status: 'approved',
    trainee_acknowledged: false,
    created_at: '2026-09-20T20:00:00Z',
    updated_at: '2026-09-20T20:00:00Z',
    ...over,
  });

  const analytics = (statusCounts: Record<string, number>): OfficerShiftAnalytics => ({
    total_reports: 2,
    total_hours: 24,
    total_calls: 6,
    avg_rating: null,
    status_counts: statusCounts,
    trainees: [],
    monthly: [],
  });

  it('lists the reports under a heading, without naming the viewer as author on each', async () => {
    mockGetByOfficer.mockResolvedValue([report({ id: 'r-1' }), report({ id: 'r-2', trainee_name: 'Alex Kim' })]);
    renderWithRouter(<ShiftReportsTab />);

    expect(await screen.findByRole('heading', { name: /Reports you've written \(2\)/ })).toBeInTheDocument();
    expect(screen.queryByText('Dana Ruiz')).not.toBeInTheDocument();
  });

  it('says when an approved report has not been acknowledged by the member', async () => {
    mockGetByOfficer.mockResolvedValue([
      report({ id: 'r-1' }),
      report({ id: 'r-2', trainee_name: 'Alex Kim', trainee_acknowledged: true }),
    ]);
    renderWithRouter(<ShiftReportsTab />);

    expect(await screen.findAllByText('Not acknowledged yet')).toHaveLength(1);
    expect(screen.getByText('Acknowledged')).toBeInTheDocument();
  });

  it('labels how long a pending report has waited instead of a bare day count', async () => {
    mockGetByOfficer.mockResolvedValue([
      report({ review_status: 'pending_review', created_at: new Date(Date.now() - 3 * 86400000).toISOString() }),
    ]);
    renderWithRouter(<ShiftReportsTab />);

    expect(await screen.findByText('Waiting 3 days')).toBeInTheDocument();
  });

  it('makes the drafts tile a button that opens the drafts view', async () => {
    mockGetByOfficer.mockResolvedValue([report({})]);
    mockGetOfficerAnalytics.mockResolvedValue(analytics({ draft: 2 }));
    renderWithRouter(<ShiftReportsTab />);

    expect(await screen.findByRole('heading', { name: 'Your reporting summary' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Awaiting review/ })).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: /2 Drafts to finish/ }));

    expect(await screen.findByText('No draft reports')).toBeInTheDocument();
  });
  it('shows the reviewer comment on a flagged report once, not twice', async () => {
    mockGetByOfficer.mockResolvedValue([
      report({
        review_status: 'flagged',
        reviewer_notes: 'Rating does not match narrative.',
        reviewer_name: 'Chief Moss',
      }),
    ]);
    renderWithRouter(<ShiftReportsTab />);

    await userEvent.click(await screen.findByRole('button', { name: /Sam Lee/ }));

    expect(screen.getByText('Rating does not match narrative.')).toBeInTheDocument();
    expect(screen.queryByText(/Flagged for Review/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Re-Review Report/ })).toBeInTheDocument();
  });

  it('charts reports per month under month names, sized by the figure it shows', async () => {
    mockGetByOfficer.mockResolvedValue([report({})]);
    mockGetOfficerAnalytics.mockResolvedValue({
      ...analytics({}),
      monthly: [
        { month: '2026-07', reports: 4, hours: 10 },
        { month: '2026-08', reports: 1, hours: 40 },
      ],
    });
    renderWithRouter(<ShiftReportsTab />);

    expect(await screen.findByText('Reports written per month')).toBeInTheDocument();
    expect(screen.getByText('Jul')).toBeInTheDocument();
    expect(screen.getByText('Aug')).toBeInTheDocument();
    // August has more hours but fewer reports: its bar is the shorter one.
    expect(screen.getByTitle('Jul: 4 reports').style.height).toBe('100%');
    expect(screen.getByTitle('Aug: 1 report').style.height).toBe('25%');
  });
});

describe('ShiftReportsTab — acknowledging a report about me', () => {
  it('names the comment box by its label', async () => {
    canManage = false;
    searchParams = new URLSearchParams('view=my-reports');
    mockGetMyReports.mockResolvedValue([
      {
        id: 'r-9',
        organization_id: 'org-1',
        shift_date: '2026-09-28',
        trainee_id: 'user-1',
        officer_id: 'user-2',
        officer_name: 'Tariq Nolan',
        hours_on_shift: 12,
        calls_responded: 2,
        review_status: 'approved',
        trainee_acknowledged: false,
        created_at: '2026-09-28T20:00:00Z',
        updated_at: '2026-09-28T20:00:00Z',
      },
    ]);
    renderWithRouter(<ShiftReportsTab />);

    await userEvent.click(await screen.findByRole('button', { name: /Tariq Nolan/ }));
    await userEvent.click(await screen.findByRole('button', { name: 'Acknowledge Report' }));

    expect(screen.getByLabelText('Comments (optional)')).toBeInTheDocument();
  });
});

describe('ShiftReportsTab — the author is not on their own crew list', () => {
  beforeEach(() => {
    mockGetShift.mockReset();
    mockGetShiftCrewStatus.mockReset();
    mockGetShift.mockResolvedValue({
      id: 'sh1',
      shift_date: '2026-10-03',
      start_time: '2026-10-03T11:00:00Z',
      end_time: '2026-10-03T23:00:00Z',
      apparatus_name: 'Engine 5',
      call_count: 0,
    });
    mockGetShiftCrewStatus.mockResolvedValue([
      { user_id: 'user-1', user_name: 'Dana Ruiz', has_active_enrollment: false, has_existing_report: false },
      { user_id: 'u2', user_name: 'Sam Ortiz', has_active_enrollment: false, has_existing_report: false },
    ]);
  });

  // A report about yourself is refused server-side; offering the checkbox
  // would only produce a silently skipped row.
  it('lists the rest of the crew but not the viewer', async () => {
    searchParams = new URLSearchParams('view=create&shift=sh1');
    renderWithRouter(<ShiftReportsTab />);

    expect(await screen.findByText('Sam Ortiz')).toBeInTheDocument();
    expect(screen.queryByText('Dana Ruiz')).not.toBeInTheDocument();
    expect(screen.getByText('(1 of 1 selected)')).toBeInTheDocument();
  });
});

describe('ShiftReportsTab — department totals are a leadership view', () => {
  const totals: OfficerShiftAnalytics = {
    total_reports: 9,
    total_hours: 108,
    total_calls: 30,
    avg_rating: null,
    status_counts: {},
    trainees: [],
    monthly: [],
  };

  // The defect: "Written by me" rendered the whole department's totals
  // under "Your reporting summary", to every officer who files reports.
  it("asks only for the viewer's own figures under Written by me", async () => {
    renderWithRouter(<ShiftReportsTab />);

    await screen.findByRole('button', { name: 'Written by me' });
    expect(mockGetOfficerAnalytics).toHaveBeenCalledWith('mine');
    expect(mockGetOfficerAnalytics).not.toHaveBeenCalledWith('department');
  });

  it('offers no Department view to an officer without the analytics permission', async () => {
    renderWithRouter(<ShiftReportsTab />);

    await screen.findByRole('button', { name: 'Written by me' });
    expect(screen.queryByRole('button', { name: /Department/ })).not.toBeInTheDocument();
  });

  it('ignores ?view=department for an officer without the permission', async () => {
    searchParams = new URLSearchParams('view=department');
    renderWithRouter(<ShiftReportsTab />);

    expect(await screen.findByText('No reports filed yet')).toBeInTheDocument();
    expect(mockGetOfficerAnalytics).not.toHaveBeenCalledWith('department');
  });

  it('shows leadership the department totals under their own heading, with no list', async () => {
    canViewAnalytics = true;
    mockGetOfficerAnalytics.mockImplementation((scope: string) =>
      Promise.resolve(scope === 'department' ? totals : null)
    );
    renderWithRouter(<ShiftReportsTab />);

    await userEvent.click(await screen.findByRole('button', { name: /Department/ }));

    expect(await screen.findByRole('heading', { name: 'Department reporting summary' })).toBeInTheDocument();
    expect(screen.getByText('9')).toBeInTheDocument();
    expect(screen.getByText('Reports filed')).toBeInTheDocument();
    expect(mockGetOfficerAnalytics).toHaveBeenCalledWith('department');
    expect(screen.queryByRole('heading', { name: /Reports you've written/ })).not.toBeInTheDocument();
  });
});

describe('ShiftReportsTab — calls are counted per member', () => {
  beforeEach(() => {
    mockGetShift.mockReset();
    mockGetShiftCrewStatus.mockReset();
    mockBatchCreate.mockReset();
    mockGetShift.mockResolvedValue({
      id: 'sh1',
      shift_date: '2026-10-03',
      start_time: '2026-10-03T11:00:00Z',
      end_time: '2026-10-03T23:00:00Z',
      apparatus_name: 'Engine 5',
      call_count: 4,
    });
    mockGetShiftCrewStatus.mockResolvedValue([
      {
        user_id: 'u2',
        user_name: 'Sam Ortiz',
        has_active_enrollment: false,
        has_existing_report: false,
        calls_responded: 4,
        calls_source: 'closeout',
      },
      {
        user_id: 'u3',
        user_name: 'Lee Park',
        has_active_enrollment: false,
        has_existing_report: false,
        calls_responded: 2,
        calls_source: 'closeout',
      },
    ]);
    mockBatchCreate.mockResolvedValue({ created: 2, skipped: 0, report_ids: ['r1', 'r2'] });
  });

  it("shows each member's calls from the close-out, not one shift-wide box", async () => {
    searchParams = new URLSearchParams('view=create&shift=sh1');
    renderWithRouter(<ShiftReportsTab />);

    expect(await screen.findByLabelText('Calls for Sam Ortiz')).toHaveValue(4);
    expect(screen.getByLabelText('Calls for Lee Park')).toHaveValue(2);
    expect(screen.getAllByText('from close-out')).toHaveLength(2);
    // The shift-level box was discarded server-side for every linked shift.
    expect(screen.queryByText('Calls Responded')).not.toBeInTheDocument();
  });

  it('sends only the corrections, so unchanged members keep the derived count', async () => {
    searchParams = new URLSearchParams('view=create&shift=sh1');
    renderWithRouter(<ShiftReportsTab />);

    const lee = await screen.findByLabelText('Calls for Lee Park');
    await userEvent.clear(lee);
    await userEvent.type(lee, '1');
    await userEvent.click(screen.getByRole('button', { name: /Submit Reports \(2\)/ }));

    expect(mockBatchCreate).toHaveBeenCalledWith(
      expect.objectContaining({ shift_id: 'sh1', member_call_counts: { u3: 1 } })
    );
  });

  it('sends no corrections when nothing was changed', async () => {
    searchParams = new URLSearchParams('view=create&shift=sh1');
    renderWithRouter(<ShiftReportsTab />);

    await screen.findByLabelText('Calls for Sam Ortiz');
    await userEvent.click(screen.getByRole('button', { name: /Submit Reports \(2\)/ }));

    expect(mockBatchCreate).toHaveBeenCalledTimes(1);
    const [payload] = mockBatchCreate.mock.calls[0] as [Record<string, unknown>];
    expect(payload).not.toHaveProperty('member_call_counts');
    expect(payload).not.toHaveProperty('member_hours');
  });

  it('shows recorded hours, and sends an officer correction to them', async () => {
    mockGetShiftCrewStatus.mockResolvedValue([
      {
        user_id: 'u2',
        user_name: 'Sam Ortiz',
        has_active_enrollment: false,
        has_existing_report: false,
        hours_on_shift: 10.25,
      },
      {
        user_id: 'u3',
        user_name: 'Lee Park',
        has_active_enrollment: false,
        has_existing_report: false,
        hours_on_shift: null,
      },
    ]);
    searchParams = new URLSearchParams('view=create&shift=sh1');
    renderWithRouter(<ShiftReportsTab />);

    const sam = await screen.findByLabelText('Hours for Sam Ortiz');
    expect(sam).toHaveValue(10.25);
    // None recorded: the shift's own length stands in.
    expect(screen.getByLabelText('Hours for Lee Park')).toHaveValue(12);
    await userEvent.clear(sam);
    await userEvent.type(sam, '8');
    await userEvent.click(screen.getByRole('button', { name: /Submit Reports \(2\)/ }));

    expect(mockBatchCreate).toHaveBeenCalledWith(expect.objectContaining({ member_hours: { u2: 8 } }));
  });

  it('offers no report on a member the shift was closed out without', async () => {
    mockGetShiftCrewStatus.mockResolvedValue([
      { user_id: 'u2', user_name: 'Sam Ortiz', has_active_enrollment: false, has_existing_report: false },
      {
        user_id: 'u3',
        user_name: 'Lee Park',
        has_active_enrollment: false,
        has_existing_report: false,
        attendance_missing: true,
      },
    ]);
    searchParams = new URLSearchParams('view=create&shift=sh1');
    renderWithRouter(<ShiftReportsTab />);

    expect(await screen.findByText(/closed out with no attendance for this member/)).toBeInTheDocument();
    expect(screen.queryByLabelText('Hours for Lee Park')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /Submit Report/ }));
    expect(mockBatchCreate).toHaveBeenCalledWith(expect.objectContaining({ crew_member_ids: ['u2'] }));
  });
});

describe('ShiftReportsTab — a report opened from a shift link', () => {
  const shift = {
    id: 'sh1',
    shift_date: '2026-10-03',
    start_time: '2026-10-03T11:00:00Z',
    end_time: '2026-10-03T23:00:00Z',
    apparatus_name: 'Engine 5',
    call_count: 4,
  };

  beforeEach(() => {
    mockGetShift.mockReset();
    mockGetShiftCrewStatus.mockReset();
    mockGetShift.mockResolvedValue(shift);
    mockGetShiftCrewStatus.mockResolvedValue([
      {
        user_id: 'u2',
        user_name: 'Sam Ortiz',
        has_active_enrollment: false,
        has_existing_report: false,
        calls_responded: 4,
        calls_source: 'closeout',
      },
    ]);
  });

  // The report saves a draft as it closes. Closed before the shift had
  // loaded, that draft held today's date and no hours, and opening the
  // report again laid it over the shift's own.
  it("keeps the shift's date and hours when it closed before the shift loaded", async () => {
    mockGetShift.mockReturnValueOnce(new Promise(() => undefined));
    searchParams = new URLSearchParams('view=create&shift=sh1');
    const { unmount } = renderWithRouter(<ShiftReportsTab />);
    unmount();

    renderWithRouter(<ShiftReportsTab />);

    await screen.findByLabelText('Calls for Sam Ortiz');
    // The draft is laid over the form by an effect of the render that shows
    // the crew, so let that settle before reading the fields.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(screen.getByLabelText('Shift Date')).toHaveValue('2026-10-03');
    expect(screen.getByLabelText(/Hours on Shift/)).toHaveValue(12);
  });

  // A report reopened while its shift is still loading must not save over the
  // draft it is about to restore: the autosave and the save on close both ran
  // before the restore, with an empty narrative and no crew edits.
  it('keeps a saved draft when the report closes again before its shift loads', async () => {
    localStorage.setItem(
      'shift-report-draft-sh1',
      JSON.stringify({
        shiftId: 'sh1',
        shiftLabel: '',
        formData: { shift_id: 'sh1', officer_narrative: 'Radio fault on Engine 5' },
        crewSelections: ['u2'],
        traineeEvals: {},
        crewRemarks: {},
        memberCalls: { u2: '7' },
        savedAt: Date.now(),
      })
    );
    mockGetShift.mockReturnValueOnce(new Promise(() => undefined));
    searchParams = new URLSearchParams('view=create&shift=sh1');
    const { unmount } = renderWithRouter(<ShiftReportsTab />);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 1200));
    });
    unmount();

    renderWithRouter(<ShiftReportsTab />);

    await screen.findByLabelText('Calls for Sam Ortiz');
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(screen.getByLabelText('Calls for Sam Ortiz')).toHaveValue(7);
    expect(screen.getByLabelText('Overall Shift Narrative')).toHaveValue('Radio fault on Engine 5');
  });

  // Offline, the shift never loads, but what the officer types is still
  // theirs to keep; only the placeholder date and hours are left out.
  it("keeps notes typed while the shift could not load, and the shift's own date and hours", async () => {
    mockGetShift.mockRejectedValueOnce(new Error('offline'));
    searchParams = new URLSearchParams('view=create&shift=sh1');
    const { unmount } = renderWithRouter(<ShiftReportsTab />);
    await waitFor(() => expect(mockGetShift).toHaveBeenCalledTimes(1));
    await userEvent.type(screen.getByLabelText('Overall Shift Narrative'), 'Engine 5 radio fault');
    unmount();

    renderWithRouter(<ShiftReportsTab />);

    await screen.findByLabelText('Calls for Sam Ortiz');
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(screen.getByLabelText('Overall Shift Narrative')).toHaveValue('Engine 5 radio fault');
    expect(screen.getByLabelText('Shift Date')).toHaveValue('2026-10-03');
    expect(screen.getByLabelText(/Hours on Shift/)).toHaveValue(12);
  });

  // A restored draft names its crew and hours, so it passed the submit
  // checks before the crew had loaded; the payload's call corrections and
  // evaluations come from the loaded crew, so they were left out, and the
  // draft holding them was deleted.
  it("refuses to submit a restored draft before the shift's crew has loaded", async () => {
    localStorage.setItem(
      'shift-report-draft-sh1',
      JSON.stringify({
        shiftId: 'sh1',
        shiftLabel: '',
        formData: { shift_id: 'sh1', shift_date: '2026-10-03', hours_on_shift: 12 },
        crewSelections: ['u2'],
        traineeEvals: {},
        crewRemarks: {},
        memberCalls: { u2: '7' },
        savedAt: Date.now(),
      })
    );
    mockGetShiftCrewStatus.mockReset();
    mockGetShiftCrewStatus.mockRejectedValue(new Error('offline'));
    mockBatchCreate.mockReset();
    mockBatchCreate.mockResolvedValue({ created: 1, skipped: 0, report_ids: ['r1'] });
    searchParams = new URLSearchParams('view=create&shift=sh1');
    renderWithRouter(<ShiftReportsTab />);

    await waitFor(() => expect(mockGetShiftCrewStatus).toHaveBeenCalled());
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    await userEvent.click(screen.getByRole('button', { name: /Submit Report/ }));

    expect(mockBatchCreate).not.toHaveBeenCalled();
    const kept = JSON.parse(localStorage.getItem('shift-report-draft-sh1') ?? '{}') as {
      memberCalls?: Record<string, string>;
    };
    expect(kept.memberCalls).toEqual({ u2: '7' });
  });

  // Leaving for Written by me and coming back through New report loads the
  // crew again. That load put back the draft as it was when the report
  // opened, over the corrections made since, and the autosave kept it.
  it('keeps crew corrections made since the report opened when it comes back from another view', async () => {
    searchParams = new URLSearchParams('view=create&shift=sh1');
    renderWithRouter(<ShiftReportsTab />);

    const calls = await screen.findByLabelText('Calls for Sam Ortiz');
    await userEvent.clear(calls);
    await userEvent.type(calls, '8');
    await userEvent.clear(screen.getByLabelText(/Hours on Shift/));
    await userEvent.type(screen.getByLabelText(/Hours on Shift/), '10');
    await userEvent.click(screen.getByRole('button', { name: 'Written by me' }));
    await userEvent.click(await screen.findByRole('button', { name: /New report/ }));

    await waitFor(() => expect(mockGetShiftCrewStatus).toHaveBeenCalledTimes(2));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(screen.getByLabelText('Calls for Sam Ortiz')).toHaveValue(8);
    expect(screen.getByLabelText(/Hours on Shift/)).toHaveValue(10);
  });

  // Refresh in the crew section loads only the crew, but marked the shift as
  // loaded, so the shift's own date was never laid over today's placeholder:
  // the server skips a report whose date is not its shift's.
  it("takes the shift's date when it loads after the crew was refreshed on its own", async () => {
    mockGetShift.mockRejectedValueOnce(new Error('offline'));
    mockGetShiftCrewStatus.mockReset();
    mockGetShiftCrewStatus.mockResolvedValue([]);
    searchParams = new URLSearchParams('view=create&shift=sh1');
    renderWithRouter(<ShiftReportsTab />);

    await waitFor(() => expect(mockGetShift).toHaveBeenCalledTimes(1));
    await userEvent.click(await screen.findByRole('button', { name: 'Refresh' }));
    await waitFor(() => expect(mockGetShiftCrewStatus).toHaveBeenCalledTimes(1));
    await userEvent.click(screen.getByRole('button', { name: 'Written by me' }));
    await userEvent.click(await screen.findByRole('button', { name: /New report/ }));

    // Refresh now asks for the shift as well; the return asks again.
    await waitFor(() => expect(mockGetShift).toHaveBeenCalledTimes(3));
    await waitFor(() => expect(screen.getByLabelText('Shift Date')).toHaveValue('2026-10-03'));
  });

  // Refresh loaded only the crew, so a report whose shift failed to load
  // could not be sent until it was reopened.
  it("loads the shift's details too when the crew is refreshed, so the report can be sent", async () => {
    mockGetShift.mockRejectedValueOnce(new Error('offline'));
    mockBatchCreate.mockReset();
    mockBatchCreate.mockResolvedValue({ created: 1, skipped: 0, report_ids: ['r1'] });
    searchParams = new URLSearchParams('view=create&shift=sh1');
    renderWithRouter(<ShiftReportsTab />);

    await waitFor(() => expect(mockGetShift).toHaveBeenCalledTimes(1));
    await userEvent.click(await screen.findByRole('button', { name: 'Refresh' }));
    await screen.findByLabelText('Calls for Sam Ortiz');
    await userEvent.click(screen.getByRole('button', { name: /Submit Report/ }));

    expect(mockBatchCreate).toHaveBeenCalledWith(
      expect.objectContaining({ shift_id: 'sh1', shift_date: '2026-10-03', hours_on_shift: 12 })
    );
  });

  // A Refresh still loading one shift answered after another shift was
  // picked, and put the report back on the first shift.
  it('keeps the shift picked since a Refresh was sent when it answers late', async () => {
    mockGetShift.mockRejectedValueOnce(new Error('offline'));
    mockGetShiftCrewStatus.mockReset();
    mockGetShiftCrewStatus.mockResolvedValue([]);
    mockGetRecentShifts.mockResolvedValue({
      shifts: [{ id: 'sh2', shift_date: '2026-10-04', apparatus_name: 'Engine 7', attendee_count: 3, call_count: 0 }],
      total: 1,
    });
    searchParams = new URLSearchParams('view=create&shift=sh1');
    const { rerender } = renderWithRouter(<ShiftReportsTab />);
    await waitFor(() => expect(mockGetShift).toHaveBeenCalledTimes(1));

    let answer: (value: typeof shift) => void = () => undefined;
    mockGetShift.mockReturnValueOnce(
      new Promise((resolve) => {
        answer = resolve;
      })
    );
    await userEvent.click(await screen.findByRole('button', { name: 'Refresh' }));
    searchParams = new URLSearchParams('view=create');
    rerender(<ShiftReportsTab />);
    await userEvent.click(await screen.findByRole('button', { name: 'Change shift' }));
    await userEvent.click(await screen.findByRole('button', { name: /Engine 7/ }));
    await waitFor(() => expect(mockGetShiftCrewStatus).toHaveBeenLastCalledWith('sh2'));

    await act(async () => {
      answer(shift);
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(mockGetShiftCrewStatus).toHaveBeenLastCalledWith('sh2');
    expect(screen.getByLabelText('Shift Date')).toHaveValue('2026-10-04');
  });

  // Before the shift loads its date and hours are placeholders and are left
  // out of the draft, but hours the officer typed are theirs, not a
  // placeholder, and were dropped on every save.
  it('saves hours typed while the shift could not load', async () => {
    mockGetShift.mockReset();
    mockGetShift.mockRejectedValue(new Error('offline'));
    searchParams = new URLSearchParams('view=create&shift=sh1');
    renderWithRouter(<ShiftReportsTab />);

    await waitFor(() => expect(mockGetShift).toHaveBeenCalledTimes(1));
    await userEvent.type(screen.getByLabelText(/Hours on Shift/), '10');
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 1200));
    });

    const saved = JSON.parse(localStorage.getItem('shift-report-draft-sh1') ?? '{}') as {
      formData?: Record<string, unknown>;
    };
    expect(saved.formData?.hours_on_shift).toBe(10);
  });

  // The shift's details arriving after the officer corrected its hours laid
  // the scheduled hours back over the correction.
  it('keeps hours typed before the shift loads when it then loads', async () => {
    let releaseShift: (value: typeof shift) => void = () => undefined;
    mockGetShift.mockReturnValueOnce(
      new Promise((resolve) => {
        releaseShift = resolve;
      })
    );
    searchParams = new URLSearchParams('view=create&shift=sh1');
    renderWithRouter(<ShiftReportsTab />);

    await userEvent.type(screen.getByLabelText(/Hours on Shift/), '10');
    await act(async () => {
      releaseShift(shift);
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    await screen.findByLabelText('Calls for Sam Ortiz');
    expect(screen.getByLabelText('Shift Date')).toHaveValue('2026-10-03');
    expect(screen.getByLabelText(/Hours on Shift/)).toHaveValue(10);
  });
});

describe('ShiftReportsTab — skills observed on a trainee', () => {
  beforeEach(() => {
    mockGetShift.mockReset();
    mockGetShiftCrewStatus.mockReset();
    mockBatchCreate.mockReset();
    mockGetConfig.mockResolvedValue({ practical_skills_method: 'shift_signoffs' });
    mockGetShift.mockResolvedValue({
      id: 'sh1',
      shift_date: '2026-10-03',
      start_time: '2026-10-03T11:00:00Z',
      end_time: '2026-10-03T23:00:00Z',
      apparatus_name: 'Engine 5',
      call_count: 4,
    });
    mockGetShiftCrewStatus.mockResolvedValue([
      {
        user_id: 'u2',
        user_name: 'Sam Ortiz',
        has_active_enrollment: true,
        enrollment_id: 'en-1',
        program_name: 'Probationary Firefighter',
        has_existing_report: false,
        calls_responded: 4,
        calls_source: 'closeout',
      },
    ]);
    mockBatchCreate.mockResolvedValue({ created: 1, skipped: 0, report_ids: ['r1'] });
  });

  // The chips wrap across the row, so a picked skill's score is set in the
  // list under them; this pins that the pair still lands on the right skill.
  it('scores a picked skill from the list under the chips and files it', async () => {
    const user = userEvent.setup();
    searchParams = new URLSearchParams('view=create&shift=sh1');
    renderWithRouter(<ShiftReportsTab />);

    await user.click(await screen.findByRole('button', { name: /Evaluate/ }));
    await user.click(screen.getByRole('button', { name: 'Ladder operations' }));
    expect(screen.getByRole('button', { name: '\u2713 Ladder operations' })).toHaveAttribute('aria-pressed', 'true');
    await user.click(screen.getByRole('button', { name: /Ladder operations: score 4/ }));
    await user.click(screen.getByRole('button', { name: /Submit Report/ }));

    expect(mockBatchCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        trainee_evaluations: [
          expect.objectContaining({
            user_id: 'u2',
            skills_observed: [{ skill_name: 'Ladder operations', demonstrated: true, score: 4 }],
          }),
        ],
      })
    );
  });

  it('offers no score until a skill is picked', async () => {
    const user = userEvent.setup();
    searchParams = new URLSearchParams('view=create&shift=sh1');
    renderWithRouter(<ShiftReportsTab />);

    await user.click(await screen.findByRole('button', { name: /Evaluate/ }));

    expect(screen.getByRole('button', { name: 'Ladder operations' })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.queryByText('Score:')).not.toBeInTheDocument();
  });
});

describe('ShiftReportsTab — reports filed by the officer on the rig', () => {
  const shift = (id: string, officer: string) => ({
    id,
    shift_date: '2026-10-03',
    apparatus_name: `Engine ${id}`,
    shift_officer_id: officer,
    attendee_count: 3,
    call_count: 0,
  });

  beforeEach(() => {
    mockGetRecentShifts.mockResolvedValue({ shifts: [shift('1', 'user-1'), shift('2', 'someone-else')], total: 2 });
  });

  it('offers every recent shift when the department has no such rule', async () => {
    searchParams = new URLSearchParams('view=create');
    renderWithRouter(<ShiftReportsTab />);

    expect(await screen.findByText(/Engine 1/)).toBeInTheDocument();
    expect(screen.getByText(/Engine 2/)).toBeInTheDocument();
  });

  it('offers only shifts the viewer was Shift Officer on when the rule is on', async () => {
    mockGetOrgSettings.mockResolvedValue({ shift_reports: { authorship: 'shift_officer' } });
    searchParams = new URLSearchParams('view=create');
    renderWithRouter(<ShiftReportsTab />);

    expect(await screen.findByText(/Engine 1/)).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText(/Engine 2/)).not.toBeInTheDocument());
  });

  // Change shift kept the outgoing shift's form, so a note restored from one
  // shift's draft was saved under, and filed with, the next shift picked.
  it("keeps one shift's draft notes off the next shift picked", async () => {
    localStorage.setItem(
      'shift-report-draft-1',
      JSON.stringify({
        shiftId: '1',
        shiftLabel: '',
        formData: { shift_id: '1', officer_narrative: 'Radio fault on Engine 1' },
        crewSelections: [],
        traineeEvals: {},
        crewRemarks: {},
        memberCalls: {},
        savedAt: Date.now(),
      })
    );
    mockGetShiftCrewStatus.mockReset();
    mockGetShiftCrewStatus.mockReturnValueOnce(new Promise(() => undefined)).mockResolvedValue([]);
    searchParams = new URLSearchParams('view=create');
    renderWithRouter(<ShiftReportsTab />);

    await userEvent.click(await screen.findByRole('button', { name: /Engine 1/ }));
    expect(await screen.findByLabelText('Overall Shift Narrative')).toHaveValue('Radio fault on Engine 1');
    await userEvent.click(screen.getByRole('button', { name: 'Change shift' }));
    await userEvent.click(await screen.findByRole('button', { name: /Engine 2/ }));

    expect(await screen.findByLabelText('Overall Shift Narrative')).toHaveValue('');
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 1200));
    });
    const second = JSON.parse(localStorage.getItem('shift-report-draft-2') ?? '{}') as {
      formData?: Record<string, unknown>;
    };
    expect(second.formData?.officer_narrative ?? '').toBe('');
    const first = JSON.parse(localStorage.getItem('shift-report-draft-1') ?? '{}') as {
      formData?: Record<string, unknown>;
    };
    expect(first.formData?.officer_narrative).toBe('Radio fault on Engine 1');
  });

  const storeDraft = (shiftId: string, draft: Record<string, unknown>) =>
    localStorage.setItem(
      `shift-report-draft-${shiftId}`,
      JSON.stringify({
        shiftId,
        shiftLabel: '',
        formData: { shift_id: shiftId },
        crewSelections: [],
        traineeEvals: {},
        crewRemarks: {},
        memberCalls: {},
        savedAt: Date.now(),
        ...draft,
      })
    );
  const storedDraft = (shiftId: string) =>
    JSON.parse(localStorage.getItem(`shift-report-draft-${shiftId}`) ?? '{}') as {
      formData?: Record<string, unknown>;
      memberCalls?: Record<string, string>;
    };
  const sam = {
    user_id: 'u2',
    user_name: 'Sam Ortiz',
    has_active_enrollment: false,
    has_existing_report: false,
    calls_responded: 4,
    calls_source: 'closeout',
  };

  // Picking a shift again after Change shift treated the cleared crew choices
  // as restored, so leaving it before its crew loaded saved them empty.
  it("keeps a shift's saved crew choices when it is picked again and left before its crew loads", async () => {
    storeDraft('1', { crewSelections: ['u2'], memberCalls: { u2: '7' } });
    mockGetShiftCrewStatus.mockReset();
    mockGetShiftCrewStatus.mockResolvedValueOnce([sam]).mockReturnValueOnce(new Promise(() => undefined));
    searchParams = new URLSearchParams('view=create');
    renderWithRouter(<ShiftReportsTab />);

    await userEvent.click(await screen.findByRole('button', { name: /Engine 1/ }));
    await waitFor(() => expect(screen.getByLabelText('Calls for Sam Ortiz')).toHaveValue(7));
    await userEvent.click(screen.getByRole('button', { name: 'Change shift' }));
    await userEvent.click(await screen.findByRole('button', { name: /Engine 1/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Change shift' }));

    expect(storedDraft('1').memberCalls).toEqual({ u2: '7' });
  });

  // A corrected hours figure came back only with the crew, so leaving the
  // shift before its crew loaded saved the scheduled hours over it.
  it("keeps a shift's corrected hours when it is left before its crew loads", async () => {
    storeDraft('1', { formData: { shift_id: '1', shift_date: '2026-10-03', hours_on_shift: 10 } });
    mockGetShiftCrewStatus.mockReset();
    mockGetShiftCrewStatus.mockReturnValue(new Promise(() => undefined));
    searchParams = new URLSearchParams('view=create');
    renderWithRouter(<ShiftReportsTab />);

    await userEvent.click(await screen.findByRole('button', { name: /Engine 1/ }));
    expect(await screen.findByLabelText(/Hours on Shift/)).toHaveValue(10);
    await userEvent.click(screen.getByRole('button', { name: 'Change shift' }));

    expect(storedDraft('1').formData?.hours_on_shift).toBe(10);
  });

  it('says why the list is empty when the viewer officered none of them', async () => {
    mockGetOrgSettings.mockResolvedValue({ shift_reports: { authorship: 'shift_officer' } });
    mockGetRecentShifts.mockResolvedValue({ shifts: [shift('2', 'someone-else')], total: 1 });
    searchParams = new URLSearchParams('view=create');
    renderWithRouter(<ShiftReportsTab />);

    expect(await screen.findByText(/No recent shifts where you were the Shift Officer/)).toBeInTheDocument();
  });
});

describe('ShiftReportsTab — choosing the shift to report on', () => {
  const day = {
    id: 'day',
    shift_date: '2026-12-21',
    start_time: '2026-12-21T12:00:00Z',
    apparatus_name: 'Engine 1',
    apparatus_unit_number: 'E-1',
    shift_officer_id: 'user-1',
    shift_officer_name: 'Dana Ruiz',
    attendee_count: 3,
    call_count: 0,
  };
  const night = { ...day, id: 'night', shift_date: '2026-12-22', start_time: '2026-12-23T00:00:00Z' };

  const offered = () => screen.getAllByRole('button', { name: /Engine 1/ }).map((b) => b.textContent ?? '');

  beforeEach(() => {
    mockGetRecentShifts.mockReset();
    // Oldest first, as the list endpoint answers.
    mockGetRecentShifts.mockResolvedValue({ shifts: [day, night], total: 2 });
    searchParams = new URLSearchParams('view=create');
  });

  it('lists the newest shift first, by its date and start time', async () => {
    renderWithRouter(<ShiftReportsTab />);
    await screen.findAllByRole('button', { name: /Engine 1/ });

    // The report an officer is here to write is nearly always for the shift
    // that just ended, which sat at the foot of a scrolling box; and two
    // shifts on one rig and date could not be told apart without a time.
    const rows = offered();
    expect(rows[0]).toContain(`Tue, Dec 22, 2026 · ${formatTime(night.start_time, 'America/New_York')}`);
    expect(rows[1]).toContain(`Mon, Dec 21, 2026 · ${formatTime(day.start_time, 'America/New_York')}`);
    expect(rows.join(' ')).not.toContain('2026-12-22');
  });

  it('finds a shift by its unit number and by the date as it is written', async () => {
    const user = userEvent.setup();
    renderWithRouter(<ShiftReportsTab />);
    const search = await screen.findByPlaceholderText(/Search shifts/);
    await screen.findAllByRole('button', { name: /Engine 1/ });

    await user.type(search, 'e-1');
    expect(offered()).toHaveLength(2);

    await user.clear(search);
    await user.type(search, 'dec 22');
    expect(offered()).toHaveLength(1);
    expect(offered()[0]).toContain('Dec 22');
  });

  it('says so when no shift matches the search', async () => {
    const user = userEvent.setup();
    renderWithRouter(<ShiftReportsTab />);
    const search = await screen.findByPlaceholderText(/Search shifts/);
    await screen.findAllByRole('button', { name: /Engine 1/ });

    await user.type(search, 'tanker');

    expect(screen.getByText('No recent shifts match “tanker”.')).toBeInTheDocument();
  });
});

describe('ShiftReportsTab — an acting Shift Officer without training.manage', () => {
  beforeEach(() => {
    canManage = false;
    mockGetShift.mockReset();
    mockGetShiftCrewStatus.mockReset();
    mockGetShift.mockResolvedValue({
      id: 'sh1',
      shift_date: '2026-10-03',
      start_time: '2026-10-03T11:00:00Z',
      end_time: '2026-10-03T23:00:00Z',
      apparatus_name: 'Engine 5',
      shift_officer_id: 'user-1',
      call_count: 0,
    });
    mockGetShiftCrewStatus.mockResolvedValue([
      { user_id: 'u2', user_name: 'Sam Ortiz', has_active_enrollment: false, has_existing_report: false },
    ]);
  });

  it("opens the report form from their own shift's File Shift Report button", async () => {
    searchParams = new URLSearchParams('shift=sh1');
    renderWithRouter(<ShiftReportsTab />);

    expect(await screen.findByText('New Shift Completion Report')).toBeInTheDocument();
    expect(await screen.findByText('Sam Ortiz')).toBeInTheDocument();
  });

  it('keeps a member who was not the Shift Officer on their own view', async () => {
    mockGetShift.mockResolvedValue({ id: 'sh1', shift_date: '2026-10-03', shift_officer_id: 'someone-else' });
    searchParams = new URLSearchParams('shift=sh1');
    renderWithRouter(<ShiftReportsTab />);

    expect(await screen.findByRole('heading', { name: 'Shift reports about you' })).toBeInTheDocument();
    await waitFor(() => expect(mockGetShift).toHaveBeenCalled());
    expect(screen.queryByText('New Shift Completion Report')).not.toBeInTheDocument();
  });

  it('offers their own drafts and lets them complete one', async () => {
    mockGetDraftReports.mockResolvedValue([
      {
        id: 'd1',
        organization_id: 'org-1',
        shift_date: '2026-10-03',
        trainee_id: 'u2',
        officer_id: 'user-1',
        trainee_name: 'Sam Ortiz',
        hours_on_shift: 12,
        calls_responded: 2,
        review_status: 'draft',
        trainee_acknowledged: false,
        created_at: '2026-10-03T23:00:00Z',
        updated_at: '2026-10-03T23:00:00Z',
      },
    ]);
    renderWithRouter(<ShiftReportsTab />);

    await userEvent.click(await screen.findByRole('button', { name: /Drafts/ }));
    expect(await screen.findByRole('heading', { name: 'Reports to finish' })).toBeInTheDocument();
    await userEvent.click(await screen.findByRole('button', { name: /Sam Ortiz/ }));
    expect(screen.getByRole('button', { name: /Complete Draft/ })).toBeInTheDocument();
  });

  it('shows no officer switch to a member with nothing to file', async () => {
    renderWithRouter(<ShiftReportsTab />);

    await screen.findByRole('heading', { name: 'Shift reports about you' });
    await waitFor(() => expect(mockGetDraftReports).toHaveBeenCalled());
    expect(screen.queryByRole('button', { name: /Drafts/ })).not.toBeInTheDocument();
  });
});

describe("ShiftReportsTab — a training manager and another officer's draft", () => {
  const draftBy = (officerId: string | null) => ({
    id: 'd1',
    organization_id: 'org-1',
    shift_date: '2026-10-03',
    trainee_id: 'u2',
    officer_id: officerId,
    trainee_name: 'Sam Ortiz',
    hours_on_shift: 12,
    calls_responded: 2,
    review_status: 'draft',
    trainee_acknowledged: false,
    created_at: '2026-10-03T23:00:00Z',
    updated_at: '2026-10-03T23:00:00Z',
  });

  const openDraft = async () => {
    renderWithRouter(<ShiftReportsTab />);
    await userEvent.click(await screen.findByRole('button', { name: /Drafts/ }));
    await userEvent.click(await screen.findByRole('button', { name: /Sam Ortiz/ }));
  };

  beforeEach(() => {
    canManage = true;
    mockGetDraftReports.mockReset();
  });

  it("offers no Complete Draft on a live officer's draft, which the server refuses", async () => {
    mockGetDraftReports.mockResolvedValue([draftBy('officer-2')]);
    await openDraft();

    expect(screen.queryByRole('button', { name: /Complete Draft/ })).not.toBeInTheDocument();
  });

  it('offers Complete Draft on a draft whose officer was deleted', async () => {
    mockGetDraftReports.mockResolvedValue([draftBy(null)]);
    await openDraft();

    expect(screen.getByRole('button', { name: /Complete Draft/ })).toBeInTheDocument();
  });
});

describe('ShiftReportsTab — flagged reports with review switched off', () => {
  // A flag survives an administrator turning review off, because the review
  // endpoint does not consult the setting. The Flagged view must follow the
  // reports, not the setting, or they sit in no list anyone can act from.
  beforeEach(() => {
    mockGetConfig.mockReset();
    mockGetConfig.mockResolvedValue({ report_review_required: false });
    mockGetFlagged.mockReset();
    mockGetFlagged.mockResolvedValue([]);
  });

  it('offers the Flagged view while a flagged report exists', async () => {
    mockGetFlagged.mockResolvedValue([{ id: 'r-1', review_status: 'flagged' }]);
    renderWithRouter(<ShiftReportsTab />);

    expect(await screen.findByRole('button', { name: /Flagged/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Review Queue/ })).not.toBeInTheDocument();
  });

  it('shows nothing new to a department with no flagged reports', async () => {
    renderWithRouter(<ShiftReportsTab />);

    await waitFor(() => expect(mockGetFlagged).toHaveBeenCalled());
    await screen.findByText('No reports filed yet');
    expect(screen.queryByRole('button', { name: /Flagged/ })).not.toBeInTheDocument();
  });

  it('does not probe when review is on, where the view is always offered', async () => {
    mockGetConfig.mockResolvedValue({ report_review_required: true });
    renderWithRouter(<ShiftReportsTab />);

    expect(await screen.findByRole('button', { name: /Flagged/ })).toBeInTheDocument();
    expect(mockGetFlagged).not.toHaveBeenCalled();
  });

  it('does not probe for a member who cannot review', async () => {
    canManage = false;
    mockGetFlagged.mockResolvedValue([{ id: 'r-1', review_status: 'flagged' }]);
    renderWithRouter(<ShiftReportsTab />);

    await screen.findByRole('heading', { name: 'No shift reports yet' });
    expect(mockGetFlagged).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: /Flagged/ })).not.toBeInTheDocument();
  });
});

describe('ShiftReportsTab — completing a draft sends every field the form owns', () => {
  // PUT /training/shift-reports/{id} dumps with exclude_unset, so a key the
  // payload omits means "leave it alone". A field the officer emptied has to
  // go out as null (text, rating) or [] (lists) or the old value survives
  // behind "Draft saved".
  const draft: ShiftCompletionReport = {
    id: 'd1',
    organization_id: 'org-1',
    shift_id: 'sh1',
    shift_date: '2026-10-03',
    trainee_id: 'u2',
    officer_id: 'user-1',
    trainee_name: 'Sam Ortiz',
    hours_on_shift: 12,
    calls_responded: 2,
    call_types: ['fire'],
    performance_rating: 3,
    areas_of_strength: 'Calm on scene',
    areas_for_improvement: 'Radio discipline',
    officer_narrative: 'Solid first shift.',
    skills_observed: [{ skill_name: 'Hose Lines', demonstrated: true }],
    tasks_performed: [{ task: 'Truck check' }],
    review_status: 'draft',
    trainee_acknowledged: false,
    created_at: '2026-10-03T23:00:00Z',
    updated_at: '2026-10-03T23:00:00Z',
  };

  beforeEach(() => {
    mockGetConfig.mockReset();
    mockGetConfig.mockResolvedValue({ shift_review_default_skills: ['Hose Lines', 'Ladders'] });
    mockGetDraftReports.mockReset();
    mockGetDraftReports.mockResolvedValue([structuredClone(draft)]);
    mockUpdateReport.mockReset();
    mockUpdateReport.mockResolvedValue(structuredClone(draft));
  });

  const openDraft = async () => {
    renderWithRouter(<ShiftReportsTab />);
    await userEvent.click(await screen.findByRole('button', { name: /Drafts/ }));
    await userEvent.click(await screen.findByRole('button', { name: /Sam Ortiz/ }));
    await userEvent.click(screen.getByRole('button', { name: /Complete Draft/ }));
    await screen.findByRole('heading', { name: 'Complete Draft Report' });
  };

  it('sends null and [] for the fields the officer emptied', async () => {
    await openDraft();

    await userEvent.clear(screen.getByPlaceholderText(/Summary of trainee performance/));
    await userEvent.clear(screen.getByLabelText('Areas of Strength'));
    await userEvent.clear(screen.getByLabelText('Areas for Improvement'));
    // Clicking the selected star again clears the rating, as on the new-report form.
    await userEvent.click(screen.getByRole('button', { name: '3 stars' }));
    await userEvent.click(screen.getByRole('button', { name: 'Hose Lines' }));
    await userEvent.click(screen.getByRole('button', { name: 'Save Draft' }));

    await waitFor(() => expect(mockUpdateReport).toHaveBeenCalledTimes(1));
    expect(mockUpdateReport).toHaveBeenCalledWith('d1', {
      hours_on_shift: 12,
      calls_responded: 2,
      call_types: ['fire'],
      performance_rating: null,
      areas_of_strength: null,
      areas_for_improvement: null,
      officer_narrative: null,
      skills_observed: [],
      tasks_performed: [{ task: 'Truck check' }],
    });
  });

  it('sends the unchanged fields as they were', async () => {
    await openDraft();

    await userEvent.click(screen.getByRole('button', { name: 'Save Draft' }));

    await waitFor(() => expect(mockUpdateReport).toHaveBeenCalledTimes(1));
    expect(mockUpdateReport).toHaveBeenCalledWith('d1', {
      hours_on_shift: 12,
      calls_responded: 2,
      call_types: ['fire'],
      performance_rating: 3,
      areas_of_strength: 'Calm on scene',
      areas_for_improvement: 'Radio discipline',
      officer_narrative: 'Solid first shift.',
      skills_observed: [{ skill_name: 'Hose Lines', demonstrated: true }],
      tasks_performed: [{ task: 'Truck check' }],
    });
  });

  it('clears on submit as well as on save', async () => {
    await openDraft();

    await userEvent.clear(screen.getByPlaceholderText(/Summary of trainee performance/));
    await userEvent.click(screen.getByRole('button', { name: /Submit Report/ }));

    await waitFor(() => expect(mockUpdateReport).toHaveBeenCalledTimes(1));
    expect(mockUpdateReport).toHaveBeenCalledWith(
      'd1',
      expect.objectContaining({ officer_narrative: null, review_status: 'approved' })
    );
  });
});

describe('ShiftReportsTab — a trainee evaluated on a department form', () => {
  beforeEach(() => {
    mockGetShift.mockReset();
    mockGetShiftCrewStatus.mockReset();
    mockGetShift.mockResolvedValue({
      id: 'sh1',
      shift_date: '2026-10-03',
      start_time: '2026-10-03T11:00:00Z',
      end_time: '2026-10-03T23:00:00Z',
      apparatus_name: 'Ambulance 106',
      call_count: 5,
    });
    mockGetShiftCrewStatus.mockResolvedValue([
      {
        user_id: 'u2',
        user_name: 'Marcus Bell',
        has_active_enrollment: true,
        enrollment_id: 'en-1',
        program_name: 'EMT Field Internship',
        has_existing_report: false,
        calls_responded: 5,
        calls_source: 'closeout',
      },
    ]);
    mockGetEvaluationRoster.mockReset();
    mockGetEvaluationRoster.mockResolvedValue({
      shift_id: 'sh1',
      shift_date: '2026-10-03',
      requirements: [
        {
          member_id: 'u2',
          member_name: 'Marcus Bell',
          seat: 'ems',
          scope_key: 'en-1',
          program_names: ['EMT Field Internship'],
          required: true,
          template_options: [{ id: 'tpl-1', name: 'EMT Shift Evaluation' }],
          evaluation: null,
        },
      ],
    });
  });

  it('links to the evaluation page instead of offering the generic rating panel', async () => {
    searchParams = new URLSearchParams('view=create&shift=sh1');
    renderWithRouter(<ShiftReportsTab />);

    const link = await screen.findByRole('link', { name: 'Start evaluation for Marcus Bell' });
    expect(link).toHaveAttribute('href', '/scheduling/shift-reports/sh1/evaluations/u2/en-1');
    expect(screen.getByText('Not started')).toBeInTheDocument();
    expect(screen.getByText('Required before close-out')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Evaluate/ })).not.toBeInTheDocument();
  });

  it('drops the previous shift’s evaluation lines while the next shift loads', async () => {
    searchParams = new URLSearchParams('view=create&shift=sh1');
    const { rerender } = renderWithRouter(<ShiftReportsTab />);
    expect(await screen.findByRole('link', { name: 'Start evaluation for Marcus Bell' })).toBeInTheDocument();

    // The next shift's roster has not answered yet.
    mockGetEvaluationRoster.mockReturnValueOnce(new Promise(() => undefined));
    mockGetShift.mockResolvedValue({
      id: 'sh2',
      shift_date: '2026-10-04',
      start_time: '2026-10-04T11:00:00Z',
      end_time: '2026-10-04T23:00:00Z',
      apparatus_name: 'Ambulance 106',
      call_count: 2,
    });
    searchParams = new URLSearchParams('view=create&shift=sh2');
    rerender(<ShiftReportsTab />);

    await waitFor(() => expect(mockGetEvaluationRoster).toHaveBeenCalledWith('sh2'));
    expect(screen.queryByRole('link', { name: /evaluation for Marcus Bell/ })).not.toBeInTheDocument();
  });

  it('keeps the generic panel for a trainee whose program has no form', async () => {
    mockGetEvaluationRoster.mockResolvedValue({ shift_id: 'sh1', requirements: [] });
    searchParams = new URLSearchParams('view=create&shift=sh1');
    renderWithRouter(<ShiftReportsTab />);

    expect(await screen.findByRole('button', { name: /Evaluate/ })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /evaluation for Marcus Bell/ })).not.toBeInTheDocument();
  });
});

describe('ShiftReportsTab — the report draft survives a trip to an evaluation', () => {
  beforeEach(() => {
    localStorage.clear();
    mockGetShift.mockReset();
    mockGetShift.mockResolvedValue({
      id: 'sh1',
      shift_date: '2026-10-03',
      start_time: '2026-10-03T11:00:00Z',
      end_time: '2026-10-03T23:00:00Z',
      apparatus_name: 'Ambulance 106',
      call_count: 5,
    });
    mockGetShiftCrewStatus.mockReset();
    mockGetShiftCrewStatus.mockResolvedValue([
      {
        user_id: 'u2',
        user_name: 'Marcus Bell',
        has_active_enrollment: true,
        enrollment_id: 'en-1',
        program_name: 'EMT Field Internship',
        has_existing_report: false,
        calls_responded: 5,
        calls_source: 'closeout',
      },
    ]);
    searchParams = new URLSearchParams('view=create&shift=sh1');
  });

  it('keeps calls typed for a member just before leaving', async () => {
    const user = userEvent.setup();
    const view = renderWithRouter(<ShiftReportsTab />);

    const calls = await screen.findByLabelText('Calls for Marcus Bell');
    await user.clear(calls);
    await user.type(calls, '9');
    // Straight to the evaluation page, inside the autosave's one-second wait.
    view.unmount();

    renderWithRouter(<ShiftReportsTab />);
    await waitFor(() => expect(screen.getByLabelText('Calls for Marcus Bell')).toHaveValue(9));
  });

  it('brings back a trainee’s ratings saved in the draft', async () => {
    localStorage.setItem(
      'shift-report-draft-sh1',
      JSON.stringify({
        shiftId: 'sh1',
        shiftLabel: '',
        formData: { shift_id: 'sh1' },
        crewSelections: ['u2'],
        traineeEvals: {
          u2: { user_id: 'u2', performance_rating: 4, areas_of_strength: 'Calm on scene' },
        },
        crewRemarks: {},
        memberCalls: {},
        savedAt: Date.now(),
      })
    );
    renderWithRouter(<ShiftReportsTab />);
    await screen.findByLabelText('Calls for Marcus Bell');

    await waitFor(
      () => {
        const saved = JSON.parse(localStorage.getItem('shift-report-draft-sh1') ?? '{}') as {
          traineeEvals?: Record<string, { areas_of_strength?: string }>;
        };
        expect(saved.traineeEvals?.u2?.areas_of_strength).toBe('Calm on scene');
      },
      { timeout: 3000 }
    );
    // And it is the draft's, not merely left over: the autosave has run since.
    await new Promise((resolve) => setTimeout(resolve, 1200));
    const saved = JSON.parse(localStorage.getItem('shift-report-draft-sh1') ?? '{}') as {
      traineeEvals?: Record<string, { areas_of_strength?: string }>;
    };
    expect(saved.traineeEvals?.u2?.areas_of_strength).toBe('Calm on scene');
  });
});

describe('ShiftReportsTab — app review B19 pass 7', () => {
  const report = (over: Partial<ShiftCompletionReport>): ShiftCompletionReport => ({
    id: 'r-1',
    organization_id: 'org-1',
    shift_date: '2026-09-20',
    trainee_id: 'user-2',
    officer_id: 'user-3',
    trainee_name: 'Alex Kim',
    officer_name: 'Jo Park',
    hours_on_shift: 12,
    calls_responded: 3,
    review_status: 'pending_review',
    trainee_acknowledged: false,
    created_at: '2026-09-20T20:00:00Z',
    updated_at: '2026-09-20T20:00:00Z',
    ...over,
  });

  // A failed load left the list empty, and the review queue read "All reports
  // have been reviewed." while reports were waiting.
  it('says the reports could not be loaded instead of that none are waiting', async () => {
    searchParams = new URLSearchParams('view=pending-review');
    mockGetPendingReview.mockRejectedValueOnce(new Error('Server error'));
    const user = userEvent.setup();
    renderWithRouter(<ShiftReportsTab />);

    expect(await screen.findByText(/reports could not be loaded/i)).toBeInTheDocument();
    expect(screen.queryByText('All reports have been reviewed.')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Try again' }));

    expect(await screen.findByText('All reports have been reviewed.')).toBeInTheDocument();
  });

  // The selection box sat unnamed, so a screen reader announced only
  // "checkbox" beside every report in the queue.
  it("names each report's selection box by the member and the shift", async () => {
    searchParams = new URLSearchParams('view=pending-review');
    mockGetPendingReview.mockResolvedValue([
      report({ id: 'r-a' }),
      report({ id: 'r-b', trainee_name: 'Jordan Park', shift_label: 'E-1 — Engine 1' }),
    ]);
    renderWithRouter(<ShiftReportsTab />);

    expect(await screen.findByRole('checkbox', { name: /^Select the report on Alex Kim, / })).toBeInTheDocument();
    expect(
      screen.getByRole('checkbox', { name: /^Select the report on Jordan Park, .*E-1 — Engine 1$/ })
    ).toBeInTheDocument();
  });

  // A role reviewer opening the queue from a notice starts on their own
  // reports and is moved to the queue once the server confirms the role; the
  // first list answering last put their own reports under the queue.
  it('shows the queue, not the list it replaced, whichever answers last', async () => {
    canManage = false;
    mockGetReviewAccess.mockResolvedValue({ can_review: true, by_role: true });
    searchParams = new URLSearchParams('view=pending-review');
    let releaseMine: (reports: ShiftCompletionReport[]) => void = () => undefined;
    mockGetMyReports.mockImplementationOnce(() => new Promise((resolve) => (releaseMine = resolve)));
    mockGetPendingReview.mockResolvedValue([report({ id: 'r-pending' })]);
    renderWithRouter(<ShiftReportsTab />);

    expect(await screen.findByText(/Alex Kim/)).toBeInTheDocument();
    await act(async () =>
      releaseMine([
        report({ id: 'r-mine', trainee_id: 'user-1', trainee_name: 'Morgan Late', officer_name: 'Morgan Late' }),
      ])
    );

    expect(screen.getByText(/Alex Kim/)).toBeInTheDocument();
    expect(screen.queryByText(/Morgan Late/)).not.toBeInTheDocument();
  });

  // Picking a second shift before the first's crew arrived put the first
  // shift's crew under the second; the server then skipped all of them.
  it('shows the crew of the shift picked last, whichever answers last', async () => {
    const shiftRow = (id: string, apparatus: string) => ({
      id,
      shift_date: '2026-10-03',
      start_time: '2026-10-03T11:00:00Z',
      end_time: '2026-10-03T23:00:00Z',
      apparatus_name: apparatus,
      attendee_count: 2,
      call_count: 0,
      total_hours: 0,
      shift_officer_id: 'user-1',
    });
    mockGetRecentShifts.mockResolvedValue({
      shifts: [shiftRow('sh1', 'Engine 1'), shiftRow('sh2', 'Engine 2')],
      total: 2,
    });
    let releaseFirst: (crew: unknown[]) => void = () => undefined;
    mockGetShiftCrewStatus.mockReset();
    mockGetShiftCrewStatus
      .mockImplementationOnce(() => new Promise((resolve) => (releaseFirst = resolve)))
      .mockResolvedValueOnce([
        { user_id: 'u3', user_name: 'Second Crew', has_active_enrollment: false, has_existing_report: false },
      ]);
    searchParams = new URLSearchParams('view=create');
    const user = userEvent.setup();
    renderWithRouter(<ShiftReportsTab />);

    await user.click(await screen.findByRole('button', { name: /Engine 1/ }));
    await user.click(screen.getByRole('button', { name: 'Change shift' }));
    await user.click(await screen.findByRole('button', { name: /Engine 2/ }));
    expect(await screen.findByText('Second Crew')).toBeInTheDocument();

    await act(async () =>
      releaseFirst([
        { user_id: 'u2', user_name: 'First Crew', has_active_enrollment: false, has_existing_report: false },
      ])
    );

    expect(screen.queryByText('First Crew')).not.toBeInTheDocument();
    expect(screen.getByText('Second Crew')).toBeInTheDocument();
  });
});

describe('ShiftReportsTab opened by a dashboard staffing tile', () => {
  const scope = { platoon: 'A', horizon_days: 14 };

  it('filters the list on the server and says the filter emptied it', async () => {
    searchParams = new URLSearchParams('tab=shift-reports&platoon=A&horizon_days=14');
    renderWithRouter(<ShiftReportsTab />);

    expect(await screen.findByText('No reports match the filter')).toBeInTheDocument();
    expect(screen.getByText('Filtered to Platoon A, next 14 days')).toBeInTheDocument();
    expect(mockGetByOfficer).toHaveBeenCalledWith(scope);
  });

  it('filters the review queue rather than calling it finished', async () => {
    searchParams = new URLSearchParams('tab=shift-reports&view=pending-review&platoon=A&horizon_days=14');
    renderWithRouter(<ShiftReportsTab />);

    expect(await screen.findByText('No reports match the filter')).toBeInTheDocument();
    expect(mockGetPendingReview).toHaveBeenCalledWith(scope);
    expect(screen.queryByText('All reports have been reviewed.')).not.toBeInTheDocument();
  });

  it('does not offer Submit All over a filtered list of drafts', async () => {
    const draft = { id: 'r1', shift_date: '2026-08-20', review_status: 'draft', officer_id: 'user-1' };
    mockGetDraftReports.mockResolvedValue([draft]);
    searchParams = new URLSearchParams('tab=shift-reports&view=drafts&platoon=A');
    renderWithRouter(<ShiftReportsTab />);

    expect(await screen.findByText('1 draft pending')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Submit All Drafts/ })).not.toBeInTheDocument();
  });

  it('shows no filter over the department totals, which are not filtered', async () => {
    canViewAnalytics = true;
    searchParams = new URLSearchParams('tab=shift-reports&view=department&platoon=A');
    renderWithRouter(<ShiftReportsTab />);

    await waitFor(() => expect(mockGetOfficerAnalytics).toHaveBeenCalledWith('department'));
    expect(screen.queryByText(/Filtered to/)).not.toBeInTheDocument();
  });
});

describe('ShiftReportsTab — full review 2026-12-23', () => {
  const report = (overrides: Partial<ShiftCompletionReport> = {}): ShiftCompletionReport =>
    ({
      id: 'r1',
      organization_id: 'org-1',
      shift_id: 'sh1',
      shift_date: '2026-12-20',
      trainee_id: 'trainee-1',
      trainee_name: 'Pat Doe',
      officer_id: 'officer-9',
      officer_name: 'Lee Officer',
      hours_on_shift: 12,
      calls_responded: 2,
      call_types: [],
      review_status: 'pending_review',
      trainee_acknowledged: false,
      created_at: '2026-12-21T00:00:00Z',
      ...overrides,
    }) as unknown as ShiftCompletionReport;

  beforeEach(() => {
    for (const mock of [
      mockGetReport,
      mockReviewReport,
      mockBatchReview,
      mockSubmitAll,
      mockUpdateReport,
      mockBatchCreate,
    ])
      mock.mockReset();
    vi.spyOn(toast, 'error').mockImplementation(() => '');
    vi.spyOn(toast, 'success').mockImplementation(() => '');
  });

  const open = async (user: ReturnType<typeof userEvent.setup>, name: RegExp) =>
    user.click(await screen.findByRole('button', { name }));

  describe('a reviewer by the department role', () => {
    beforeEach(() => {
      canManage = false;
      mockGetReviewAccess.mockResolvedValue({ can_review: true, by_role: true });
    });

    it('names the queue rather than calling it reports about them', async () => {
      searchParams = new URLSearchParams('view=pending-review');
      mockGetPendingReview.mockResolvedValue([report()]);
      renderWithRouter(<ShiftReportsTab />);

      expect(await screen.findByRole('heading', { name: 'Reports waiting for your review' })).toBeInTheDocument();
      expect(screen.queryByText('Shift reports about you')).not.toBeInTheDocument();
    });

    it('shows why a report was flagged and lets them review it again', async () => {
      const user = userEvent.setup();
      searchParams = new URLSearchParams('view=flagged');
      mockGetFlagged.mockResolvedValue([report({ review_status: 'flagged', reviewer_notes: 'Which hose?' })]);
      renderWithRouter(<ShiftReportsTab />);

      await open(user, /Pat Doe/);

      expect(screen.getByText('Which hose?')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Re-Review Report' })).toBeInTheDocument();
    });
  });

  it('prints the report on its own page, not the list on screen', async () => {
    const user = userEvent.setup();
    mockGetByOfficer.mockResolvedValue([report({ officer_id: 'user-1' })]);
    renderWithRouter(<ShiftReportsTab />);

    await open(user, /Pat Doe/);

    expect(screen.getByRole('link', { name: 'Print Report' })).toHaveAttribute(
      'href',
      '/scheduling/shift-reports/print?id=r1'
    );
  });

  describe('a report a notice links to', () => {
    beforeEach(() => {
      searchParams = new URLSearchParams('report=r1');
    });

    it('is shown when the list it opens on does not hold it', async () => {
      mockGetReport.mockResolvedValue(report({ review_status: 'approved', areas_for_improvement: 'Hose work' }));
      renderWithRouter(<ShiftReportsTab />);

      expect(await screen.findByRole('heading', { name: 'The report you were sent to' })).toBeInTheDocument();
      expect(screen.getByText('Hose work')).toBeInTheDocument();
      expect(mockGetReport).toHaveBeenCalledWith('r1');
    });

    it('is not repeated when the list holds it', async () => {
      mockGetReport.mockResolvedValue(report());
      mockGetByOfficer.mockResolvedValue([report()]);
      renderWithRouter(<ShiftReportsTab />);

      expect(await screen.findByRole('button', { name: /Pat Doe/ })).toBeInTheDocument();
      await waitFor(() => expect(mockGetReport).toHaveBeenCalled());
      expect(screen.getAllByRole('button', { name: /Pat Doe/ })).toHaveLength(1);
    });

    it('says so when it cannot be opened', async () => {
      mockGetReport.mockRejectedValue(new Error('404'));
      renderWithRouter(<ShiftReportsTab />);

      expect(await screen.findByText(/The report you were sent to could not be opened/)).toBeInTheDocument();
    });
  });

  describe('a report flagged back to the officer who filed it', () => {
    beforeEach(() => {
      canManage = false;
      searchParams = new URLSearchParams('report=r1');
      mockGetReport.mockResolvedValue(
        report({
          officer_id: 'user-1',
          review_status: 'flagged',
          reviewer_notes: 'Which hose?',
          officer_narrative: 'ok',
        })
      );
    });

    const revise = async (user: ReturnType<typeof userEvent.setup>) => {
      await user.click(await screen.findByRole('button', { name: 'Revise Report' }));
      await user.type(screen.getByLabelText('Officer Narrative'), ' then');
      await user.click(screen.getByRole('button', { name: 'Save and Send for Review' }));
    };

    it('shows the comment and can be revised, leaving its status to the server', async () => {
      const user = userEvent.setup();
      mockUpdateReport.mockResolvedValue(report({ review_status: 'pending_review' }));
      renderWithRouter(<ShiftReportsTab />);

      expect(await screen.findByText('Which hose?')).toBeInTheDocument();
      await revise(user);

      const [id, sent] = mockUpdateReport.mock.calls[0] as [string, Record<string, unknown>];
      expect(id).toBe('r1');
      expect(sent.officer_narrative).toBe('ok then');
      expect(sent).not.toHaveProperty('review_status');
      expect(toast.success).toHaveBeenCalledWith('Report revised and sent back for review');
    });

    it('says when nothing was changed and it is still flagged', async () => {
      const user = userEvent.setup();
      mockUpdateReport.mockResolvedValue(report({ review_status: 'flagged' }));
      renderWithRouter(<ShiftReportsTab />);
      await revise(user);

      expect(toast.error).toHaveBeenCalledWith('Nothing was changed, so the report is still flagged');
    });
  });

  it('keeps the review queue while reports wait in it after review was switched off', async () => {
    mockGetConfig.mockResolvedValue({ report_review_required: false });
    mockGetPendingReview.mockResolvedValue([report()]);
    renderWithRouter(<ShiftReportsTab />);

    expect(await screen.findByRole('button', { name: 'Review Queue' })).toBeInTheDocument();
  });

  it('keeps the fields when a report is flagged rather than approved', async () => {
    const user = userEvent.setup();
    searchParams = new URLSearchParams('view=pending-review');
    mockGetPendingReview.mockResolvedValue([report()]);
    mockReviewReport.mockResolvedValue({});
    renderWithRouter(<ShiftReportsTab />);
    await open(user, /Pat Doe/);
    await user.click(screen.getByRole('button', { name: 'Review Report' }));
    await user.click(screen.getByRole('checkbox', { name: 'Officer Narrative' }));
    await user.type(screen.getByLabelText('Reviewer Comment'), 'Say more');
    await user.click(screen.getByRole('button', { name: 'Flag for Revision' }));

    expect(mockReviewReport).toHaveBeenCalledWith('r1', {
      review_status: 'flagged',
      reviewer_notes: 'Say more',
      redact_fields: undefined,
    });
  });

  it('says how many reports in a batch could not be reviewed', async () => {
    const user = userEvent.setup();
    searchParams = new URLSearchParams('view=pending-review');
    mockGetPendingReview.mockResolvedValue([report(), report({ id: 'r2' })]);
    mockBatchReview.mockResolvedValue({ reviewed: 1, failed: 1 });
    renderWithRouter(<ShiftReportsTab />);
    await user.click(await screen.findByRole('checkbox', { name: /Select all/ }));
    await user.click(screen.getByRole('button', { name: 'Approve Selected' }));

    expect(toast.error).toHaveBeenCalledWith('1 report approved. 1 could not be approved');
  });

  describe('drafts', () => {
    beforeEach(() => {
      searchParams = new URLSearchParams('view=drafts');
    });

    it('offers to submit only the drafts that are the viewer’s own', async () => {
      mockGetDraftReports.mockResolvedValue([
        report({ review_status: 'draft', officer_id: 'user-1' }),
        report({ id: 'r2', review_status: 'draft' }),
      ]);
      renderWithRouter(<ShiftReportsTab />);

      expect(await screen.findByRole('button', { name: 'Submit My Drafts (1)' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Submit All Drafts' })).not.toBeInTheDocument();
    });

    it('does not report success when some drafts stayed behind', async () => {
      const user = userEvent.setup();
      mockGetDraftReports.mockResolvedValue([report({ review_status: 'draft', officer_id: 'user-1' })]);
      mockSubmitAll.mockResolvedValue({ submitted: 1, total: 3 });
      renderWithRouter(<ShiftReportsTab />);
      await user.click(await screen.findByRole('button', { name: 'Submit All Drafts' }));

      expect(toast.success).not.toHaveBeenCalled();
      expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('Submitted 1 of 3 drafts'));
    });

    it('asks for the rating on the department’s scale and leaves out switched-off sections', async () => {
      const user = userEvent.setup();
      mockGetConfig.mockResolvedValue({
        rating_scale_type: 'competency',
        rating_scale_labels: { '1': 'Not yet', '2': 'Ready' },
        form_show_officer_narrative: false,
        form_show_areas_of_strength: false,
      });
      mockGetDraftReports.mockResolvedValue([
        report({ review_status: 'draft', officer_id: 'user-1', areas_of_strength: 'Calm' }),
      ]);
      renderWithRouter(<ShiftReportsTab />);
      await open(user, /Pat Doe/);
      await user.click(screen.getByRole('button', { name: 'Complete Draft' }));

      expect(screen.getByRole('button', { name: 'Ready' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: '5 stars' })).not.toBeInTheDocument();
      expect(screen.queryByLabelText('Officer Narrative')).not.toBeInTheDocument();
      // Switched off, but it holds something: it stays so it can be cleared.
      expect(screen.getByLabelText('Areas of Strength')).toHaveValue('Calm');
    });
  });
});
