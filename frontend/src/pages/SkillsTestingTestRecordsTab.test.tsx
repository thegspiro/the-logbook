import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../test/utils';
import { useAuthStore } from '../stores/authStore';
import { STATION_DEVICE_KEY } from '../utils/stationDevice';
import SkillsTestingTestRecordsTab from './SkillsTestingTestRecordsTab';
import { calendarDaysBetween } from '../utils/dateFormatting';
import type { SkillTestListItem, SkillTestListParams } from '../types/skillsTesting';

const mockLoadTests = vi.fn<(params?: SkillTestListParams) => void>();
const mockLoadTemplates = vi.fn();
const mockDeleteTest = vi.fn();
const mockVoidTest = vi.fn();
const mockCancelTest = vi.fn();
const mockReleaseTest = vi.fn();
const mockValidateTest = vi.fn();
const mockBulkValidateTests = vi.fn();

const completedTest = {
  id: 'test-1',
  template_id: 'tpl-1',
  template_name: 'SCBA Evaluation',
  candidate_id: 'user-1',
  candidate_name: 'John Smith',
  examiner_id: 'user-2',
  examiner_name: 'Captain Jones',
  status: 'completed' as const,
  result: 'pass' as const,
  is_practice: false,
  overall_score: 95,
  started_at: '2026-01-15T10:00:00Z',
  completed_at: '2026-01-15T10:30:00Z',
  created_at: '2026-01-15T10:00:00Z',
};

const unfinishedTest = {
  ...completedTest,
  id: 'test-2',
  status: 'in_progress' as const,
  result: 'incomplete' as const,
  overall_score: undefined,
  completed_at: undefined,
};

// A cancelled test has no completion date either, which is why "not completed"
// was the wrong test for "still scoreable".
const cancelledTest = {
  ...completedTest,
  id: 'test-3',
  template_name: 'Ladder Evolution',
  status: 'cancelled' as const,
  result: 'incomplete' as const,
  overall_score: undefined,
  completed_at: undefined,
};

const practiceTest = {
  ...completedTest,
  id: 'test-3',
  is_practice: true,
};

const pendingTest = {
  ...completedTest,
  id: 'test-4',
  pending_validation: true,
};

let mockTests: SkillTestListItem[] = [];
let mockTestsTotal = 0;

vi.mock('../stores/skillsTestingStore', () => ({
  useSkillsTestingStore: () => ({
    tests: mockTests,
    testsTotal: mockTestsTotal,
    testsLoading: false,
    loadTests: mockLoadTests,
    deleteTest: mockDeleteTest,
    voidTest: mockVoidTest,
    cancelTest: mockCancelTest,
    releaseTest: mockReleaseTest,
    validateTest: mockValidateTest,
    bulkValidateTests: (...a: unknown[]) => mockBulkValidateTests(...a) as unknown,
    templates: [{ id: 'tpl-1', name: 'SCBA Evaluation' }],
    loadTemplates: mockLoadTemplates,
  }),
}));

const mockToastSuccess = vi.fn<(message: string) => void>();
const mockToastError = vi.fn<(message: string) => void>();
vi.mock('react-hot-toast', () => ({
  default: {
    success: (message: string) => mockToastSuccess(message),
    error: (message: string) => mockToastError(message),
  },
}));

const mockNavigate = vi.fn();
vi.mock('react-router', async () => {
  const actual = await vi.importActual('react-router');
  return { ...actual, useNavigate: () => mockNavigate };
});

describe('SkillsTestingTestRecordsTab', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockTests = [];
    mockTestsTotal = 0;
    mockCancelTest.mockResolvedValue(undefined);
    mockDeleteTest.mockResolvedValue(undefined);
    mockValidateTest.mockResolvedValue(undefined);
  });

  // An unfinished test is the one row with work waiting on it, and it read as
  // muted grey status text that said nothing about being the way back in.
  describe('Resuming an unfinished test', () => {
    it('invites the officer back into a test that was left part-done', () => {
      mockTests = [unfinishedTest];
      renderWithRouter(<SkillsTestingTestRecordsTab />);

      expect(screen.getByText('Resume')).toBeInTheDocument();
    });

    it('offers to start a draft that was never opened', () => {
      // Never opened, so it carries no start time at all.
      const { started_at: _neverStarted, ...draft } = unfinishedTest;
      mockTests = [{ ...draft, status: 'draft' as const }];
      renderWithRouter(<SkillsTestingTestRecordsTab />);

      const row = screen.getByRole('group', { name: new RegExp(unfinishedTest.template_name) });
      expect(within(row).getByText('Start')).toBeInTheDocument();
    });

    // A cancelled test is closed. It has no completion date, so gating the
    // affordance on `completed_at` offered it as resumable and routed it to the
    // scoring screen — the one row the guide calls read-only.
    it('offers no way back into a cancelled test', () => {
      mockTests = [cancelledTest];
      renderWithRouter(<SkillsTestingTestRecordsTab />);

      // Scoped to the row: the page's own "Start Test" button reads "Start" on a phone.
      const row = screen.getByRole('group', { name: /Ladder Evolution/ });
      expect(within(row).queryByText('Resume')).not.toBeInTheDocument();
      expect(within(row).queryByText('Start')).not.toBeInTheDocument();
    });

    it('opens a cancelled test on its scorecard, not the scoring screen', async () => {
      const user = userEvent.setup();
      mockTests = [cancelledTest];
      renderWithRouter(<SkillsTestingTestRecordsTab />);

      await user.click(screen.getByText('Ladder Evolution'));

      expect(mockNavigate).toHaveBeenCalledWith('/training/skills-testing/test/test-3');
    });

    it('opens an unfinished test on the scoring screen', async () => {
      const user = userEvent.setup();
      mockTests = [unfinishedTest];
      renderWithRouter(<SkillsTestingTestRecordsTab />);

      await user.click(screen.getByText('SCBA Evaluation'));

      expect(mockNavigate).toHaveBeenCalledWith('/training/skills-testing/test/test-2/active');
    });

    it('opens a finished test on its scorecard', async () => {
      const user = userEvent.setup();
      mockTests = [completedTest];
      renderWithRouter(<SkillsTestingTestRecordsTab />);

      await user.click(screen.getByText('SCBA Evaluation'));

      expect(mockNavigate).toHaveBeenCalledWith('/training/skills-testing/test/test-1');
    });
  });

  // These were window.confirm / window.prompt. A browser may suppress a prompt,
  // and a suppressed one returns null — indistinguishable from "cancelled" — so
  // cancelling a test could silently do nothing.
  describe('Closing out a test', () => {
    it('asks in-app before cancelling, and keeps the reason optional', async () => {
      const user = userEvent.setup();
      mockTests = [unfinishedTest];
      renderWithRouter(<SkillsTestingTestRecordsTab />);

      await user.click(screen.getByRole('button', { name: /cancel unfinished test for John Smith/i }));
      expect(await screen.findByText('Cancel unfinished test')).toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: /^cancel test$/i }));

      expect(mockCancelTest).toHaveBeenCalledWith('test-2', undefined);
    });

    it('passes a typed reason through to the cancel call', async () => {
      const user = userEvent.setup();
      mockTests = [unfinishedTest];
      renderWithRouter(<SkillsTestingTestRecordsTab />);

      await user.click(screen.getByRole('button', { name: /cancel unfinished test for John Smith/i }));
      await user.type(await screen.findByLabelText(/reason/i), 'Drill called off for a run');
      await user.click(screen.getByRole('button', { name: /^cancel test$/i }));

      expect(mockCancelTest).toHaveBeenCalledWith('test-2', 'Drill called off for a run');
    });

    it('does not cancel when the officer backs out', async () => {
      const user = userEvent.setup();
      mockTests = [unfinishedTest];
      renderWithRouter(<SkillsTestingTestRecordsTab />);

      await user.click(screen.getByRole('button', { name: /cancel unfinished test for John Smith/i }));
      await user.click(await screen.findByRole('button', { name: /keep it open/i }));

      expect(mockCancelTest).not.toHaveBeenCalled();
    });

    it('confirms in-app before deleting a practice attempt', async () => {
      const user = userEvent.setup();
      mockTests = [practiceTest];
      renderWithRouter(<SkillsTestingTestRecordsTab />);

      await user.click(screen.getByRole('button', { name: /delete practice attempt for John Smith/i }));
      expect(await screen.findByText('Delete practice attempt?')).toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: /^delete$/i }));

      expect(mockDeleteTest).toHaveBeenCalledWith('test-3');
    });
  });

  it('gives the reason the server refused a cancel, and can filter to drafts', async () => {
    const user = userEvent.setup();
    mockCancelTest.mockReset();
    mockCancelTest.mockRejectedValue(new Error('This test was completed by its examiner'));
    mockTests = [unfinishedTest];
    renderWithRouter(<SkillsTestingTestRecordsTab />);
    expect(screen.getByRole('option', { name: 'Draft' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /cancel unfinished test for John Smith/i }));
    await user.click(await screen.findByRole('button', { name: /^cancel test$/i }));

    await waitFor(() => expect(mockToastError).toHaveBeenCalledWith('This test was completed by its examiner'));
  });

  describe('Validating a member-run result', () => {
    it('spells out what accepting the result does before doing it', async () => {
      const user = userEvent.setup();
      mockTests = [pendingTest];
      renderWithRouter(<SkillsTestingTestRecordsTab />);

      await user.click(screen.getByRole('button', { name: /validate result for John Smith/i }));

      expect(await screen.findByText('Validate this result?')).toBeInTheDocument();
      expect(screen.getByText(/uses one of their attempts/)).toBeInTheDocument();
      // Validating releases nothing the test is set to hold back.
      expect(screen.getByText(/unless this test keeps its results back or waits for a release/)).toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: /^validate$/i }));

      expect(mockValidateTest).toHaveBeenCalledWith('test-4');
    });
  });

  // Releasing emails the candidate. A second tap while the first request was
  // still out released it again, and the candidate got two emails.
  describe('Rejecting a member-run result', () => {
    it('does not promise the candidate the reason for a submission nobody accepted', async () => {
      mockTests = [pendingTest];
      const user = userEvent.setup();
      renderWithRouter(<SkillsTestingTestRecordsTab />);

      await user.click(screen.getByRole('button', { name: new RegExp(`Void test for ${pendingTest.candidate_name}`) }));

      const dialog = screen.getByRole('dialog');
      expect(within(dialog).queryByText(/can see this reason/)).not.toBeInTheDocument();
      expect(within(dialog).queryByText(/marked as voided/)).not.toBeInTheDocument();
      expect(
        within(dialog).getByText(
          new RegExp(`${pendingTest.candidate_name} is told the test was voided, but is not shown this reason`)
        )
      ).toBeInTheDocument();
    });

    it('still warns that the member can read the reason for a result that stands', async () => {
      mockTests = [completedTest];
      const user = userEvent.setup();
      renderWithRouter(<SkillsTestingTestRecordsTab />);

      await user.click(
        screen.getByRole('button', { name: new RegExp(`Void test for ${completedTest.candidate_name}`) })
      );

      expect(within(screen.getByRole('dialog')).getByText(/The member can see this reason/)).toBeInTheDocument();
    });
  });

  describe("The officer's own result in the queue", () => {
    afterEach(() => {
      useAuthStore.setState({ user: null });
    });

    it('offers no validate, void or selection on a row where the officer is the candidate', async () => {
      useAuthStore.setState({ user: { id: pendingTest.candidate_id, permissions: ['training.manage'] } as never });
      mockTests = [pendingTest];
      const user = userEvent.setup();
      renderWithRouter(<SkillsTestingTestRecordsTab />);
      await user.selectOptions(screen.getByLabelText(/filter by status/i), 'pending_validation');

      const row = screen.getByRole('group', { name: new RegExp(pendingTest.candidate_name) });
      expect(within(row).queryByRole('button', { name: /^Validate result/ })).not.toBeInTheDocument();
      expect(within(row).queryByRole('button', { name: /^Void test/ })).not.toBeInTheDocument();
      expect(within(row).queryByRole('checkbox')).not.toBeInTheDocument();
      expect(within(row).getByText(/Another officer decides this one/)).toBeInTheDocument();
    });
  });

  describe('At a shared station', () => {
    beforeEach(() => {
      useAuthStore.setState({
        user: {
          id: 'officer-9',
          permissions: ['training.manage'],
          station: { id: 's1', name: 'Hall', areas: ['training'] },
        } as never,
      });
    });
    afterEach(() => {
      useAuthStore.setState({ user: null });
    });

    it('offers no decision on a result, and still cancels an unfinished test', async () => {
      mockTests = [pendingTest, completedTest, { ...practiceTest, id: 'test-9' }, unfinishedTest];
      const user = userEvent.setup();
      renderWithRouter(<SkillsTestingTestRecordsTab />);

      expect(
        screen.queryByRole('button', { name: /^(Validate result|Release results|Void test|Delete practice)/ })
      ).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: /^Cancel unfinished test/ })).toBeInTheDocument();

      await user.selectOptions(screen.getByLabelText(/filter by status/i), 'pending_validation');
      expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /^Accept/ })).not.toBeInTheDocument();
    });
  });

  describe('Releasing a result', () => {
    beforeEach(() => {
      mockReleaseTest.mockReset();
      mockReleaseTest.mockResolvedValue(undefined);
    });

    it('releases once however many times the button is tapped while it is pending', async () => {
      let finish: () => void = () => undefined;
      mockReleaseTest.mockReturnValue(
        new Promise<void>((resolve) => {
          finish = resolve;
        })
      );
      const user = userEvent.setup();
      mockTests = [completedTest];
      renderWithRouter(<SkillsTestingTestRecordsTab />);

      const release = screen.getByRole('button', { name: /release results to John Smith/i });
      await user.click(release);
      await user.click(release);

      expect(mockReleaseTest).toHaveBeenCalledTimes(1);
      expect(release).toBeDisabled();
      finish();
      await waitFor(() => expect(mockToastSuccess).toHaveBeenCalledWith('Results released to John Smith'));
    });

    // The scorecard refuses to release a result nobody has accepted ("Accept
    // the result first."); the list offered it anyway.
    it('offers no release on a result still waiting to be accepted', () => {
      mockTests = [pendingTest];
      renderWithRouter(<SkillsTestingTestRecordsTab />);

      expect(screen.getByRole('button', { name: /validate result for John Smith/i })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /release results to John Smith/i })).not.toBeInTheDocument();
    });
  });

  // After a drill night the queue is a list of peer-run results to sign off.
  // Selection is confined to that view: elsewhere the list mixes drafts,
  // practice runs and closed records, and no single action spans them.
  describe('The review queue', () => {
    const secondPending = { ...pendingTest, id: 'test-5', candidate_name: 'Dana Ruiz' };

    async function openQueue(user: ReturnType<typeof userEvent.setup>) {
      await user.selectOptions(screen.getByLabelText(/filter by status/i), 'pending_validation');
    }

    it('offers no selection outside the queue', () => {
      mockTests = [completedTest, pendingTest];
      renderWithRouter(<SkillsTestingTestRecordsTab />);

      expect(screen.queryByLabelText(/select every result/i)).not.toBeInTheDocument();
    });

    it('selects and accepts the chosen results', async () => {
      const user = userEvent.setup();
      mockTests = [pendingTest, secondPending];
      mockBulkValidateTests.mockResolvedValue({ validated: ['test-4'], skipped: [] });
      renderWithRouter(<SkillsTestingTestRecordsTab />);
      await openQueue(user);

      await user.click(await screen.findByLabelText(/select john smith's scba evaluation result/i));
      await user.click(screen.getByRole('button', { name: /accept 1/i }));

      expect(mockBulkValidateTests).toHaveBeenCalledWith(['test-4']);
    });

    it('select-all covers exactly what is on screen', async () => {
      const user = userEvent.setup();
      mockTests = [pendingTest, secondPending];
      mockBulkValidateTests.mockResolvedValue({ validated: ['test-4', 'test-5'], skipped: [] });
      renderWithRouter(<SkillsTestingTestRecordsTab />);
      await openQueue(user);

      await user.click(await screen.findByLabelText(/select every result/i));
      await user.click(screen.getByRole('button', { name: /accept 2/i }));

      expect(mockBulkValidateTests).toHaveBeenCalledWith(['test-4', 'test-5']);
    });

    // The list is paged, so a search in the browser would only ever search
    // the page on screen. It goes to the server with the queue's own filter.
    it('searches the queue on the server', async () => {
      const user = userEvent.setup();
      mockTests = [pendingTest, secondPending];
      renderWithRouter(<SkillsTestingTestRecordsTab />);
      await openQueue(user);
      await user.type(screen.getByPlaceholderText(/search tests/i), 'Dana');

      await waitFor(() =>
        expect(mockLoadTests).toHaveBeenLastCalledWith(
          expect.objectContaining({ pending_validation: true, search: 'Dana', offset: 0 })
        )
      );
    });

    it('cannot accept with nothing selected', async () => {
      const user = userEvent.setup();
      mockTests = [pendingTest];
      renderWithRouter(<SkillsTestingTestRecordsTab />);
      await openQueue(user);

      expect(await screen.findByRole('button', { name: /^accept$/i })).toBeDisabled();
    });

    // Partial success is the normal outcome — a colleague may have acted on one
    // of the selection since the queue loaded. Reported, or the officer walks
    // away believing the queue is clear.
    it('reports what could not be accepted', async () => {
      const user = userEvent.setup();
      mockTests = [pendingTest, secondPending];
      mockBulkValidateTests.mockResolvedValue({
        validated: ['test-4'],
        skipped: [{ test_id: 'test-5', reason: 'No attempts remaining' }],
      });
      renderWithRouter(<SkillsTestingTestRecordsTab />);
      await openQueue(user);

      await user.click(await screen.findByLabelText(/select every result/i));
      await user.click(screen.getByRole('button', { name: /accept 2/i }));

      expect(mockToastSuccess).toHaveBeenCalledWith('Accepted 1');
      expect(mockToastError).toHaveBeenCalledWith('1 could not be accepted: No attempts remaining');
    });

    it('clears the selection when the filter changes', async () => {
      const user = userEvent.setup();
      mockTests = [pendingTest];
      renderWithRouter(<SkillsTestingTestRecordsTab />);
      await openQueue(user);
      await user.click(await screen.findByLabelText(/select every result/i));
      expect(screen.getByRole('button', { name: /accept 1/i })).toBeInTheDocument();

      await user.selectOptions(screen.getByLabelText(/filter by status/i), 'completed');
      await openQueue(user);

      expect(await screen.findByRole('button', { name: /^accept$/i })).toBeDisabled();
    });
  });

  // SKT3-2: the tab used to fetch the department's whole history on every
  // load, and export it the same way.
  describe('Paging and the export window', () => {
    const lastLoad = (): SkillTestListParams => {
      const calls = mockLoadTests.mock.calls;
      return calls[calls.length - 1]?.[0] ?? {};
    };

    afterEach(() => {
      window.history.pushState({}, '', '/');
    });

    it('loads the first page of the last twelve months', () => {
      renderWithRouter(<SkillsTestingTestRecordsTab />);

      const params = lastLoad();
      expect(params.limit).toBe(25);
      expect(params.offset).toBe(0);
      expect(calendarDaysBetween(params.date_to, params.date_from)).toBe(365);
    });

    it('pages through the server rather than the browser', async () => {
      const user = userEvent.setup();
      mockTests = [completedTest];
      mockTestsTotal = 60;
      renderWithRouter(<SkillsTestingTestRecordsTab />);

      expect(screen.getByText('60')).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: /next page/i }));

      expect(lastLoad()).toEqual(expect.objectContaining({ limit: 25, offset: 25 }));
    });

    it('offers no pager when everything fits on one page', () => {
      mockTests = [completedTest];
      mockTestsTotal = 1;
      renderWithRouter(<SkillsTestingTestRecordsTab />);

      expect(screen.queryByRole('button', { name: /next page/i })).not.toBeInTheDocument();
    });

    it('exports exactly the range and filters on screen', async () => {
      const user = userEvent.setup();
      renderWithRouter(<SkillsTestingTestRecordsTab />);
      await user.selectOptions(screen.getByLabelText(/filter by status/i), 'completed');

      const params = lastLoad();
      const link = screen.getByRole('link', { name: /export/i });
      const query = new URL(link.getAttribute('href') ?? '', 'http://x').searchParams;
      expect(query.get('detail')).toBe('criteria');
      expect(query.get('status')).toBe('completed');
      expect(query.get('date_from')).toBe(params.date_from);
      expect(query.get('date_to')).toBe(params.date_to);
      // Paging is the list's business; the file is the whole filtered set.
      expect(query.has('limit')).toBe(false);
      expect(query.has('offset')).toBe(false);
    });

    it('offers no export link at a shared station, and says why', async () => {
      localStorage.setItem(STATION_DEVICE_KEY, '1');
      try {
        renderWithRouter(<SkillsTestingTestRecordsTab />);

        expect(await screen.findByRole('button', { name: /export unavailable/i })).toBeDisabled();
        expect(screen.queryByRole('link', { name: /export/i })).not.toBeInTheDocument();
        expect(screen.getByText(/not available at a shared station/i)).toBeInTheDocument();
      } finally {
        localStorage.removeItem(STATION_DEVICE_KEY);
      }
    });

    it('cannot export once the range is cleared, and says why', async () => {
      const user = userEvent.setup();
      renderWithRouter(<SkillsTestingTestRecordsTab />);

      await user.click(screen.getByRole('button', { name: /clear date range/i }));

      expect(screen.queryByRole('link', { name: /export/i })).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: /export unavailable/i })).toBeDisabled();
      expect(screen.getByText(/choose a date range to export/i)).toBeInTheDocument();
      expect(lastLoad().date_from).toBeUndefined();
    });

    // The Needs Validation tile counts every result awaiting sign-off; a
    // default window would hide the oldest ones behind it.
    it('opens the review queue from its deep link undated', () => {
      window.history.pushState({}, '', '/?status=pending_validation');
      renderWithRouter(<SkillsTestingTestRecordsTab />);

      const params = lastLoad();
      expect(params.pending_validation).toBe(true);
      expect(params.date_from).toBeUndefined();
      expect(params.date_to).toBeUndefined();
    });
  });
});
