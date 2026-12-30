import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { saveBeforeSignOut } from '../utils/unsavedEntries';
import { AUTO_SAVE_INTERVAL_MS } from '../constants/config';
import { renderWithRouter } from '../test/utils';
import type { SkillTest } from '../types/skillsTesting';

// Officer-only controls are gated on training.manage. Selector-aware, because
// useTimezone also reads this store with a selector.
let mockIsOfficer = false;
let mockStation: object | null = null;
let mockViewerId: string | null = 'user-2';
vi.mock('../stores/authStore', () => ({
  useAuthStore: vi.fn((selector?: (s: unknown) => unknown) => {
    const state = {
      user: mockViewerId ? { id: mockViewerId, station: mockStation } : null,
      checkPermission: () => mockIsOfficer,
    };
    return typeof selector === 'function' ? selector(state) : state;
  }),
}));

// The draft→in_progress retry fetches the current version through the service
// rather than loadTest, so the store's local scoring is not overwritten.
const mockGetTest = vi.fn();
vi.mock('../services/api', async () => {
  const actual = await vi.importActual<typeof import('../services/api')>('../services/api');
  return {
    ...actual,
    skillsTestingService: {
      ...actual.skillsTestingService,
      getTest: (id: string) => mockGetTest(id) as Promise<unknown>,
    },
  };
});

import ActiveSkillTestPage from './ActiveSkillTestPage';

// Mock the store
const mockLoadTest = vi.fn();
const mockUpdateTest = vi.fn();
const mockSaveTestOnExit = vi.fn<(...args: unknown[]) => Promise<void>>();
const mockHoldSaveBehind = vi.fn<(...args: unknown[]) => Promise<void>>();
const mockCompleteTest = vi.fn();
const mockSetActiveSectionIndex = vi.fn<(index: number) => void>();
const mockSetActiveTestTimer = vi.fn();
const mockSetActiveTestRunning = vi.fn<(running: boolean) => void>();
const mockUpdateCriterionResult = vi.fn();
const mockClearCurrentTest = vi.fn();
const mockCreateTest = vi.fn();

const mockCompletedTest = {
  id: 'test-1',
  organization_id: 'org-1',
  template_id: 'tpl-1',
  template_name: 'SCBA Evaluation',
  candidate_id: 'user-1',
  candidate_name: 'John Smith',
  examiner_id: 'user-2',
  examiner_name: 'Captain Jones',
  status: 'completed' as const,
  result: 'pass' as const,
  is_practice: false,
  section_results: [],
  overall_score: 95,
  elapsed_seconds: 180,
  notes: '',
  started_at: '2026-01-15T10:00:00Z',
  completed_at: '2026-01-15T10:30:00Z',
  created_at: '2026-01-15T10:00:00Z',
  updated_at: '2026-01-15T10:30:00Z',
  version: 7,
};

const mockInProgressTest = {
  ...mockCompletedTest,
  status: 'draft' as const,
  result: 'incomplete' as const,
  overall_score: undefined,
  completed_at: undefined,
};

const mockInProgressPracticeTest = {
  ...mockInProgressTest,
  is_practice: true,
};

const mockCompletedPracticeTest = {
  ...mockCompletedTest,
  is_practice: true,
};

/** Abandoned mid-session. update_test rejects every write to it with a 400. */
const mockCancelledTest = {
  ...mockCompletedTest,
  status: 'cancelled' as const,
  result: 'incomplete' as const,
  overall_score: undefined,
  completed_at: undefined,
};

const mockVoidedTest = {
  ...mockCompletedTest,
  status: 'voided' as const,
  voided_at: '2026-01-16T09:00:00Z',
  voided_by_name: 'Chief Adams',
  void_reason: 'Scored against the wrong candidate',
};

/** Completed after being resumed — the recorded time is not a stopwatch reading. */
const mockUnverifiedTimingTest = {
  ...mockCompletedTest,
  resume_count: 2,
  timing_verified: false,
};

/** A two-section scorecard: a statement that marks itself, then scoreable steps. */
const mockTestWithSections = {
  ...mockInProgressPracticeTest,
  template_sections: [
    {
      name: 'Donning',
      criteria: [
        { label: 'Read this to the candidate', type: 'statement', statement_text: 'You have two minutes.' },
        { label: 'Straps tightened', type: 'pass_fail', required: true },
      ],
    },
    {
      name: 'Doffing',
      criteria: [{ label: 'Mask stowed', type: 'pass_fail' }],
    },
  ] as unknown as Record<string, unknown>[],
};

/** A scorecard whose opening statement is read inside the time limit, so the
 *  examiner starts the clock as they read it. */
const mockTestWithTimedStatement = {
  ...mockInProgressPracticeTest,
  template_sections: [
    {
      name: 'Donning',
      criteria: [
        {
          label: 'Read this to the candidate',
          type: 'statement',
          statement_text: 'Your time starts now.',
          starts_timer: true,
        },
        { label: 'Straps tightened', type: 'pass_fail', required: true },
      ],
    },
  ] as unknown as Record<string, unknown>[],
};

/** A scorecard whose first section is a stopwatch step. */
const mockTimedTest = {
  ...mockInProgressPracticeTest,
  template_sections: [
    {
      name: 'Hose advance',
      criteria: [{ label: 'Advance to the door', type: 'time_limit', required: true, time_limit_seconds: 60 }],
    },
    {
      name: 'Doffing',
      criteria: [{ label: 'Mask stowed', type: 'pass_fail' }],
    },
  ] as unknown as Record<string, unknown>[],
};

/** A single checklist step — the type with no obvious way to record a failure. */
const mockChecklistTest = {
  ...mockInProgressPracticeTest,
  template_sections: [
    {
      name: 'Tools',
      criteria: [
        { label: 'Carried the right tools', type: 'checklist', required: true, checklist_items: ['Halligan', 'Axe'] },
      ],
    },
  ] as unknown as Record<string, unknown>[],
};

/** A single scored step, already given full marks. */
const mockScoredStepTest = {
  ...mockInProgressPracticeTest,
  template_sections: [
    {
      name: 'Ladder',
      criteria: [{ label: 'Climb angle', type: 'score', required: true, max_score: 3, passing_score: 2 }],
    },
  ] as unknown as Record<string, unknown>[],
  section_results: [
    {
      section_id: 'section-0',
      section_name: 'Ladder',
      criteria_results: [{ criterion_id: 'criterion-0-0', passed: true, score: 3 }],
    },
  ],
};

/** The same scorecard with every scoreable step already marked. */
const mockFullyScoredTest = {
  ...mockTestWithSections,
  section_results: [
    {
      section_id: 'section-0',
      section_name: 'Donning',
      criteria_results: [
        { criterion_id: 'criterion-0-0', passed: true },
        { criterion_id: 'criterion-0-1', passed: true },
      ],
    },
    {
      section_id: 'section-1',
      section_name: 'Doffing',
      criteria_results: [{ criterion_id: 'criterion-1-0', passed: false }],
    },
  ],
};

// `template_sections` stays loosely typed: the fixtures above give their
// sections only the fields the page reads, not the ids a saved template has.
let currentMockTest: (Omit<SkillTest, 'template_sections'> & { template_sections?: Record<string, unknown>[] }) | null =
  null;
// The page reads the running flag through getState() as well as through the
// hook, so the mock has to hold it like the real store does.
let mockTimerRunning = false;
let mockSectionIndex = 0;
let mockTimer = 0;
let mockOfflineState: null | {
  testId: string;
  queued: boolean;
  completionQueued: boolean;
  failed: string | null;
} = null;
let mockStoreError: string | null = null;

function buildStoreState() {
  return {
    currentTest: currentMockTest,
    testLoading: false,
    loadTest: mockLoadTest,
    updateTest: mockUpdateTest,
    saveTestOnExit: mockSaveTestOnExit,
    holdSaveBehind: mockHoldSaveBehind,
    completeTest: mockCompleteTest,
    activeTestTimer: mockTimer,
    activeTestRunning: mockTimerRunning,
    activeSectionIndex: mockSectionIndex,
    setActiveSectionIndex: mockSetActiveSectionIndex,
    setActiveTestTimer: mockSetActiveTestTimer,
    setActiveTestRunning: mockSetActiveTestRunning,
    updateCriterionResult: mockUpdateCriterionResult,
    clearCurrentTest: mockClearCurrentTest,
    createTest: mockCreateTest,
    offlineState: mockOfflineState,
    error: mockStoreError,
  };
}

vi.mock('../stores/skillsTestingStore', () => ({
  useSkillsTestingStore: Object.assign(
    vi.fn((selector) => {
      const state = buildStoreState();
      if (typeof selector === 'function') {
        return (selector as (s: typeof state) => unknown)(state);
      }
      return state;
    }),
    {
      getState: () => buildStoreState(),
    }
  ),
}));

const mockToastError = vi.fn<(message: string) => void>();
const mockToastSuccess = vi.fn<(message: string) => void>();
vi.mock('react-hot-toast', () => ({
  default: {
    success: (message: string) => mockToastSuccess(message),
    error: (message: string) => mockToastError(message),
  },
}));

// Mock react-router
const mockNavigate = vi.fn();
vi.mock('react-router', async () => {
  const actual = await vi.importActual('react-router');
  return {
    ...actual,
    useNavigate: () => mockNavigate,
    useParams: () => ({ testId: 'test-1' }),
  };
});

describe('ActiveSkillTestPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    currentMockTest = null;
    mockTimerRunning = false;
    mockSectionIndex = 0;
    mockIsOfficer = false;
    mockStation = null;
    mockOfflineState = null;
    mockStoreError = null;
    mockSetActiveTestRunning.mockImplementation((running: boolean) => {
      mockTimerRunning = running;
    });
    mockSetActiveSectionIndex.mockImplementation((index: number) => {
      mockSectionIndex = index;
    });
    mockViewerId = 'user-2';
    mockTimer = 0;
    mockUpdateTest.mockReset();
    mockUpdateTest.mockImplementation(() => Promise.resolve(currentMockTest));
    mockSaveTestOnExit.mockReset();
    mockSaveTestOnExit.mockResolvedValue(undefined);
    mockHoldSaveBehind.mockReset();
    mockHoldSaveBehind.mockResolvedValue(undefined);
    mockLoadTest.mockResolvedValue(undefined);
  });

  describe('Offline (skills offline plan)', () => {
    it('says scoring is saved on this device while it waits to sync', () => {
      currentMockTest = mockTestWithSections;
      mockOfflineState = { testId: 'test-1', queued: true, completionQueued: false, failed: null };
      renderWithRouter(<ActiveSkillTestPage />);
      expect(screen.getByText('Sending the scoring saved on this device…')).toBeInTheDocument();
    });

    it('says a manual save made with no signal went to this device, not to the server', async () => {
      const user = userEvent.setup();
      currentMockTest = mockTestWithSections;
      // The store queues the write and resolves, as it does offline.
      mockUpdateTest.mockImplementation(() => {
        mockOfflineState = { testId: 'test-1', queued: true, completionQueued: false, failed: null };
        return Promise.resolve(currentMockTest);
      });
      renderWithRouter(<ActiveSkillTestPage />);
      await user.click(screen.getByRole('button', { name: 'Save' }));
      await waitFor(() =>
        expect(mockToastSuccess).toHaveBeenCalledWith('Saved on this device — it will be sent when you are back online')
      );
      expect(mockToastSuccess).not.toHaveBeenCalledWith('Progress saved');
    });

    it('shows a waiting screen, not a result, for a submission queued offline', () => {
      currentMockTest = mockTestWithSections;
      mockOfflineState = { testId: 'test-1', queued: true, completionQueued: true, failed: null };
      renderWithRouter(<ActiveSkillTestPage />);
      expect(screen.getByRole('heading', { name: 'Submitted on this device' })).toBeInTheDocument();
      expect(screen.queryByText(/PASS|FAIL/)).not.toBeInTheDocument();
    });

    it('names a refusal and offers to discard, keeping the scoring until then', () => {
      currentMockTest = mockTestWithSections;
      mockOfflineState = {
        testId: 'test-1',
        queued: true,
        completionQueued: false,
        failed: 'Cannot update a voided test',
      };
      renderWithRouter(<ActiveSkillTestPage />);
      expect(screen.getByRole('alert')).toHaveTextContent('Cannot update a voided test');
      expect(screen.getByRole('button', { name: 'Discard from this device' })).toBeInTheDocument();
    });

    it('explains a test that cannot be opened offline instead of spinning', () => {
      currentMockTest = null;
      mockStoreError = 'You are offline, and this test has not been opened on this device yet.';
      renderWithRouter(<ActiveSkillTestPage />);
      expect(screen.getByText(mockStoreError)).toBeInTheDocument();
    });

    // A failed open was plain text with only a way out: not announced to a
    // screen reader, and once signal came back the examiner had to navigate
    // away and find the test again.
    it('announces a failed open and offers Try again', async () => {
      currentMockTest = null;
      mockStoreError = 'Network Error';
      const user = userEvent.setup();
      renderWithRouter(<ActiveSkillTestPage />);
      expect(screen.getByRole('alert')).toHaveTextContent('Network Error');
      mockLoadTest.mockClear();

      await user.click(screen.getByRole('button', { name: 'Try again' }));

      expect(mockLoadTest).toHaveBeenCalledWith('test-1');
    });
  });

  describe('Loading state', () => {
    it('should show loading spinner when test is loading', () => {
      currentMockTest = null;
      renderWithRouter(<ActiveSkillTestPage />);

      // Should show the loading spinner (test is null so it shows loading)
      expect(screen.getAllByRole('status').length).toBeGreaterThanOrEqual(1);
    });
  });

  describe('Completed test view', () => {
    it('should show test passed result', () => {
      currentMockTest = mockCompletedTest;
      renderWithRouter(<ActiveSkillTestPage />);

      expect(screen.getByText(/Passed/)).toBeInTheDocument();
      expect(screen.getByText('95%')).toBeInTheDocument();
    });

    it('should show candidate name', () => {
      currentMockTest = mockCompletedTest;
      renderWithRouter(<ActiveSkillTestPage />);

      expect(screen.getByText('John Smith')).toBeInTheDocument();
    });

    it('should show elapsed time', () => {
      currentMockTest = mockCompletedTest;
      renderWithRouter(<ActiveSkillTestPage />);

      expect(screen.getByText('3:00')).toBeInTheDocument();
    });

    it('should show back to tests button', () => {
      currentMockTest = mockCompletedTest;
      renderWithRouter(<ActiveSkillTestPage />);

      expect(screen.getByRole('link', { name: /back to tests/i })).toBeInTheDocument();
    });
  });

  describe('Voided test view', () => {
    // A voided test used to fall through to the live evaluation screen, which
    // offered editable criteria and a Complete Test button for a record the
    // API refuses every write on.
    it('should show the read-only result view, not the live evaluation screen', () => {
      currentMockTest = mockVoidedTest;
      renderWithRouter(<ActiveSkillTestPage />);

      expect(screen.queryByRole('button', { name: /finish/i })).not.toBeInTheDocument();
      expect(screen.getByRole('link', { name: /back to tests/i })).toBeInTheDocument();
    });

    it('should state the result was withdrawn rather than showing it as a standing pass', () => {
      currentMockTest = mockVoidedTest;
      renderWithRouter(<ActiveSkillTestPage />);

      expect(screen.getByText('Voided')).toBeInTheDocument();
      expect(screen.getByText(/withdrawn and counts toward nothing/)).toBeInTheDocument();
      expect(screen.queryByText('Passed')).not.toBeInTheDocument();
    });
  });

  // A cancelled test used to fall through to the live evaluation screen, for
  // the same reason a voided one did — but that fix only covered voided. The
  // API refuses every write to a cancelled test with a 400.
  describe('Cancelled test view', () => {
    it('should show the read-only result view, not the live evaluation screen', () => {
      currentMockTest = mockCancelledTest;
      renderWithRouter(<ActiveSkillTestPage />);

      expect(screen.queryByRole('button', { name: /finish/i })).not.toBeInTheDocument();
      expect(screen.getByRole('link', { name: /back to tests/i })).toBeInTheDocument();
    });

    it('should state that nothing was decided rather than showing a pass or fail', () => {
      currentMockTest = mockCancelledTest;
      renderWithRouter(<ActiveSkillTestPage />);

      expect(screen.getByText('Cancelled')).toBeInTheDocument();
      expect(screen.getByText(/closed out before it finished/)).toBeInTheDocument();
      expect(screen.queryByText('Passed')).not.toBeInTheDocument();
      expect(screen.queryByText('Failed')).not.toBeInTheDocument();
    });
  });

  describe('Draft test view', () => {
    it('should show section indicator for draft tests', () => {
      currentMockTest = mockTestWithSections;
      renderWithRouter(<ActiveSkillTestPage />);

      expect(screen.getByText('Section 1 of 2')).toBeInTheDocument();
    });

    // A blank body under a running clock tells the examiner nothing. This is
    // reachable whenever a template was published with no steps in it.
    it('should explain itself when the template has no steps', () => {
      currentMockTest = mockInProgressTest;
      renderWithRouter(<ActiveSkillTestPage />);

      expect(screen.getByText('Nothing to score on this test')).toBeInTheDocument();
    });

    it('should show template name in header', () => {
      currentMockTest = mockInProgressTest;
      renderWithRouter(<ActiveSkillTestPage />);

      expect(screen.getByText('SCBA Evaluation')).toBeInTheDocument();
    });

    it('should show template name in header for draft test', () => {
      currentMockTest = mockInProgressTest;
      renderWithRouter(<ActiveSkillTestPage />);

      expect(screen.getByText('SCBA Evaluation')).toBeInTheDocument();
    });

    it('should have Save and Finish buttons', () => {
      currentMockTest = mockInProgressTest;
      renderWithRouter(<ActiveSkillTestPage />);

      expect(screen.getByRole('button', { name: /^save$/i })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /finish & review/i })).toBeInTheDocument();
    });

    it('should show timer controls', () => {
      currentMockTest = mockInProgressTest;
      renderWithRouter(<ActiveSkillTestPage />);

      // Timer display should show 00:00
      expect(screen.getByText('00:00')).toBeInTheDocument();
      // Should have play/pause button
      expect(screen.getByRole('button', { name: /^start timer$/i })).toBeInTheDocument();
    });
  });

  describe('Navigation', () => {
    it('should load test on mount', () => {
      currentMockTest = mockInProgressTest;
      renderWithRouter(<ActiveSkillTestPage />);

      expect(mockLoadTest).toHaveBeenCalledWith('test-1');
    });

    it('should clear test on unmount', () => {
      currentMockTest = mockInProgressTest;
      const { unmount } = renderWithRouter(<ActiveSkillTestPage />);

      unmount();

      expect(mockClearCurrentTest).toHaveBeenCalledWith();
    });
  });

  // The examiner is watching the candidate, not the phone. A clock that only
  // runs when someone remembers to press play records 00:00 against skills whose
  // time limit is itself a pass/fail criterion.
  describe('Timer auto-start', () => {
    it('should start the clock when a criterion is scored', async () => {
      const user = userEvent.setup();
      currentMockTest = mockTestWithSections;
      renderWithRouter(<ActiveSkillTestPage />);

      await user.click(screen.getByRole('button', { name: 'PASS' }));

      expect(mockSetActiveTestRunning).toHaveBeenCalledWith(true);
    });

    it('should stamp the test as under way without discarding what is already scored', async () => {
      const user = userEvent.setup();
      currentMockTest = { ...mockTestWithSections, section_results: [] };
      renderWithRouter(<ActiveSkillTestPage />);

      await user.click(screen.getByRole('button', { name: 'PASS' }));

      // update_test returns the whole record and the store adopts the response,
      // so the status write has to carry the scoring with it.
      expect(mockUpdateTest).toHaveBeenCalledWith('test-1', {
        status: 'in_progress',
        section_results: [],
        elapsed_seconds: 0,
        expected_version: 7,
      });
    });

    it('should start the clock when moving to the next section', async () => {
      const user = userEvent.setup();
      currentMockTest = mockTestWithSections;
      renderWithRouter(<ActiveSkillTestPage />);

      await user.click(screen.getByRole('button', { name: /next/i }));

      expect(mockSetActiveSectionIndex).toHaveBeenCalledWith(1);
      expect(mockSetActiveTestRunning).toHaveBeenCalledWith(true);
    });

    // Statements mark themselves passed as the section renders. Treating that
    // as an examiner action would start timing the moment the test is opened,
    // before the candidate is anywhere near the equipment.
    it('should not start the clock for a statement marking itself on render', () => {
      currentMockTest = mockTestWithSections;
      renderWithRouter(<ActiveSkillTestPage />);

      // The statement did mark itself — the point is that it did so silently.
      expect(mockUpdateCriterionResult).toHaveBeenCalledWith(
        'section-0',
        'criterion-0-0',
        { passed: true },
        'Donning',
        'Read this to the candidate'
      );
      expect(mockSetActiveTestRunning).not.toHaveBeenCalledWith(true);
    });

    // Sheets differ on where the opening statement sits. When it is read inside
    // the time limit the examiner needs a way to start the clock as they read
    // it — but still on their tap, not on render: a test is often opened
    // several minutes before the candidate is in position.
    it('should offer a start-clock button on a statement read inside the time limit', () => {
      currentMockTest = mockTestWithTimedStatement;
      renderWithRouter(<ActiveSkillTestPage />);

      expect(screen.getByRole('button', { name: /start clock & read/i })).toBeInTheDocument();
      expect(mockSetActiveTestRunning).not.toHaveBeenCalledWith(true);
    });

    it('should start the clock when that button is tapped', async () => {
      const user = userEvent.setup();
      currentMockTest = mockTestWithTimedStatement;
      renderWithRouter(<ActiveSkillTestPage />);

      await user.click(screen.getByRole('button', { name: /start clock & read/i }));

      expect(mockSetActiveTestRunning).toHaveBeenCalledWith(true);
    });

    it('should not offer the button on a statement read before the clock starts', () => {
      currentMockTest = mockTestWithSections;
      renderWithRouter(<ActiveSkillTestPage />);

      expect(screen.queryByRole('button', { name: /start clock & read/i })).not.toBeInTheDocument();
    });

    it('should replace the button with a running-clock note once timing', () => {
      currentMockTest = mockTestWithTimedStatement;
      mockTimerRunning = true;
      renderWithRouter(<ActiveSkillTestPage />);

      expect(screen.queryByRole('button', { name: /start clock & read/i })).not.toBeInTheDocument();
      expect(screen.getByText(/inside the time limit\. The clock is running\./i)).toBeInTheDocument();
    });

    // A pause is a decision — equipment reset, an interruption — and scoring
    // the step that follows must not silently restart the clock.
    it('should leave a deliberately paused clock alone', async () => {
      const user = userEvent.setup();
      currentMockTest = mockTestWithSections;
      mockTimerRunning = true;
      renderWithRouter(<ActiveSkillTestPage />);

      await user.click(screen.getByRole('button', { name: /pause timer/i }));
      expect(mockSetActiveTestRunning).toHaveBeenCalledWith(false);

      await user.click(screen.getByRole('button', { name: 'PASS' }));

      expect(mockSetActiveTestRunning).not.toHaveBeenCalledWith(true);
    });
  });

  // Regression: "View Results" navigates from /test/:id/active to /test/:id,
  // and both routes render THIS component, so react-router swaps the URL
  // without remounting. The review screen is shown whenever `reviewing` is set
  // and the results view is gated on `!reviewing`, so unless completing clears
  // the flag the page re-renders the identical review screen and the button
  // appears to do nothing at all.
  describe('Practice: View Results', () => {
    it('should show the results view after View Results is clicked', async () => {
      const user = userEvent.setup();
      currentMockTest = mockInProgressPracticeTest;

      // Completing swaps the store's test for the scored one, as the real
      // completeTest action does.
      mockCompleteTest.mockImplementation(() => {
        currentMockTest = mockCompletedPracticeTest;
        return Promise.resolve(mockCompletedPracticeTest);
      });
      mockUpdateTest.mockResolvedValue(mockInProgressPracticeTest);

      renderWithRouter(<ActiveSkillTestPage />);

      await user.click(screen.getByRole('button', { name: /finish/i }));

      const viewResults = await screen.findByRole('button', { name: /view results/i });
      await user.click(viewResults);

      // The results view — not the review screen — must now be on screen.
      expect(await screen.findByText('Practice Results')).toBeInTheDocument();
      expect(screen.getByText('Passed')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /view results/i })).not.toBeInTheDocument();
    });

    it('should complete the test when View Results is clicked', async () => {
      const user = userEvent.setup();
      currentMockTest = mockInProgressPracticeTest;
      mockCompleteTest.mockImplementation(() => {
        currentMockTest = mockCompletedPracticeTest;
        return Promise.resolve(mockCompletedPracticeTest);
      });
      mockUpdateTest.mockResolvedValue(mockInProgressPracticeTest);

      renderWithRouter(<ActiveSkillTestPage />);
      await user.click(screen.getByRole('button', { name: /finish/i }));
      await user.click(await screen.findByRole('button', { name: /view results/i }));

      await waitFor(() => expect(mockCompleteTest).toHaveBeenCalledWith('test-1'));
    });

    // The scoring commits server-side before its response reaches the phone, so
    // a timeout or a dropped cell connection surfaces as a failure on a test
    // that is in fact finished. The examiner used to be shown an error and had
    // to refresh the page to discover the results were already there.
    it('should show the filed results when the completion landed but its response did not', async () => {
      const user = userEvent.setup();
      currentMockTest = mockInProgressPracticeTest;
      mockUpdateTest.mockResolvedValue(mockInProgressPracticeTest);
      mockCompleteTest.mockImplementation(() => {
        currentMockTest = mockCompletedPracticeTest;
        return Promise.reject(new Error('Network Error'));
      });

      renderWithRouter(<ActiveSkillTestPage />);
      await user.click(screen.getByRole('button', { name: /finish/i }));
      await user.click(await screen.findByRole('button', { name: /view results/i }));

      // Re-read from the server rather than trust the failed call.
      await waitFor(() => expect(mockLoadTest).toHaveBeenCalledWith('test-1'));
      expect(await screen.findByText('Practice Results')).toBeInTheDocument();
      expect(mockNavigate).toHaveBeenCalledWith('/training/skills-testing/test/test-1');
      expect(mockToastError).not.toHaveBeenCalled();
    });

    // The pre-submit save sends elapsed_seconds, which update_test refuses on a
    // completed test — so a screen still showing the review of a test that has
    // since been finalized must not re-run it.
    it('should show existing results instead of re-saving an already-completed test', async () => {
      const user = userEvent.setup();
      currentMockTest = mockInProgressPracticeTest;
      // The save that opens the review screen comes back with the test already
      // finalized (an officer completed it from the admin screen meanwhile).
      mockUpdateTest.mockImplementation(() => {
        currentMockTest = mockCompletedPracticeTest;
        return Promise.resolve(mockCompletedPracticeTest);
      });

      renderWithRouter(<ActiveSkillTestPage />);
      await user.click(screen.getByRole('button', { name: /finish/i }));

      const savesBeforeViewResults = mockUpdateTest.mock.calls.length;
      await user.click(await screen.findByRole('button', { name: /view results/i }));

      expect(mockUpdateTest.mock.calls.length).toBe(savesBeforeViewResults);
      expect(mockCompleteTest).not.toHaveBeenCalled();
      expect(mockNavigate).toHaveBeenCalledWith('/training/skills-testing/test/test-1');
    });

    it('should report the server error rather than a fixed string', async () => {
      const user = userEvent.setup();
      currentMockTest = mockInProgressPracticeTest;
      mockUpdateTest.mockResolvedValue(mockInProgressPracticeTest);
      mockCompleteTest.mockRejectedValue(
        Object.assign(new Error('Maximum attempts (2) reached for this requirement.'), {
          status: 400,
        })
      );

      renderWithRouter(<ActiveSkillTestPage />);
      await user.click(screen.getByRole('button', { name: /finish/i }));
      await user.click(await screen.findByRole('button', { name: /view results/i }));

      await waitFor(() =>
        expect(mockToastError).toHaveBeenCalledWith('Maximum attempts (2) reached for this requirement.')
      );
    });

    it('should name a concurrent edit when the server reports a conflict', async () => {
      const user = userEvent.setup();
      currentMockTest = mockInProgressPracticeTest;
      mockUpdateTest.mockRejectedValue(Object.assign(new Error('conflict'), { status: 409 }));

      renderWithRouter(<ActiveSkillTestPage />);
      await user.click(screen.getByRole('button', { name: /finish/i }));

      await waitFor(() => expect(mockToastError).toHaveBeenCalledWith('Failed to save progress'));
    });
  });

  // An examiner scoring a candidate in the field needs to know, without
  // hunting, who they are scoring, how much is left, and which sections still
  // have blanks in them.
  describe('Orientation while scoring', () => {
    it('should name the candidate on the scoring screen', () => {
      currentMockTest = mockTestWithSections;
      renderWithRouter(<ActiveSkillTestPage />);

      expect(screen.getByText('John Smith')).toBeInTheDocument();
    });

    it('should count the steps still to be scored', () => {
      currentMockTest = mockTestWithSections;
      renderWithRouter(<ActiveSkillTestPage />);

      // Two scoreable steps across the two sections; the statement is not one.
      expect(screen.getByText('0/2')).toBeInTheDocument();
    });

    // The dots this replaced were 10px squares that said nothing about what was
    // done — the only way to find an unscored step was to walk every section.
    it('should label each section chip with what it still needs', () => {
      currentMockTest = mockFullyScoredTest;
      renderWithRouter(<ActiveSkillTestPage />);

      expect(screen.getByRole('button', { name: /Section 2, Doffing: 1 of 1 steps scored/ })).toBeInTheDocument();
      expect(screen.getByText('2/2')).toBeInTheDocument();
    });

    it('counts a step not observed as handled, and points as neither passed nor failed', () => {
      currentMockTest = {
        ...mockTestWithSections,
        template_sections: [
          {
            name: 'Donning',
            criteria: [
              { label: 'Straps tightened', type: 'pass_fail' },
              { label: 'Seal quality', type: 'score', max_score: 5 },
            ],
          },
        ] as unknown as Record<string, unknown>[],
        section_results: [
          {
            section_id: 'section-0',
            section_name: 'Donning',
            criteria_results: [
              { criterion_id: 'criterion-0-0', criterion_label: 'Straps tightened', passed: null, waived: true },
              { criterion_id: 'criterion-0-1', criterion_label: 'Seal quality', passed: true, score: 0 },
            ],
          },
        ] as never,
      };
      renderWithRouter(<ActiveSkillTestPage />);
      expect(screen.getByText('2 of 2 steps scored')).toBeInTheDocument();
      expect(screen.getByText('1 not observed')).toBeInTheDocument();
      expect(screen.queryByText('1 passed')).not.toBeInTheDocument();
    });

    it('offers the full mark of a 2.5-point step', () => {
      currentMockTest = {
        ...mockTestWithSections,
        template_sections: [
          { name: 'Donning', criteria: [{ label: 'Seal quality', type: 'score', max_score: 2.5 }] },
        ] as unknown as Record<string, unknown>[],
      };
      renderWithRouter(<ActiveSkillTestPage />);
      for (const points of ['0', '1', '2', '2.5']) {
        expect(screen.getByRole('button', { name: points })).toBeInTheDocument();
      }
    });

    it('should jump to the section whose chip is tapped', async () => {
      const user = userEvent.setup();
      currentMockTest = mockTestWithSections;
      renderWithRouter(<ActiveSkillTestPage />);

      await user.click(screen.getByRole('button', { name: /Section 2, Doffing/ }));

      expect(mockSetActiveSectionIndex).toHaveBeenCalledWith(1);
    });
  });

  // The primary button used to be "Complete Test" on every section — the
  // biggest, reddest control on screen ended the evaluation, while moving on
  // was a small grey button beside it.
  describe('Bottom bar emphasis', () => {
    it('should offer Next, not Finish, as the main action mid-test', () => {
      currentMockTest = mockTestWithSections;
      renderWithRouter(<ActiveSkillTestPage />);

      expect(screen.getByRole('button', { name: /^next$/i })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /^finish$/i })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /finish & review/i })).not.toBeInTheDocument();
    });

    it('should promote Finish once the last section is showing', () => {
      currentMockTest = mockTestWithSections;
      mockSectionIndex = 1;
      renderWithRouter(<ActiveSkillTestPage />);

      expect(screen.queryByRole('button', { name: /^next$/i })).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: /finish & review/i })).toBeInTheDocument();
    });
  });

  // Finishing with blanks left is the failure mode with real consequences: the
  // scorer treats an unscored critical step exactly like a failed one.
  describe('Finishing with steps unscored', () => {
    it('should say how many steps are blank and what the critical ones cost', async () => {
      const user = userEvent.setup();
      currentMockTest = mockTestWithSections;
      renderWithRouter(<ActiveSkillTestPage />);

      await user.click(screen.getByRole('button', { name: /^finish$/i }));

      expect(await screen.findByText('Some steps have no result')).toBeInTheDocument();
      expect(screen.getByText(/2 steps still have no result/)).toBeInTheDocument();
      expect(screen.getByText(/1 of them is marked Critical, which scores the same as a fail/)).toBeInTheDocument();
      // The test cannot be filed with blanks, so the dialog must not imply it
      // can be pushed past — it routes to the review screen, which lists them.
      expect(screen.getByText(/cannot be submitted until every step has one/)).toBeInTheDocument();
    });

    it('should leave the examiner on the scoring screen when they choose to keep scoring', async () => {
      const user = userEvent.setup();
      currentMockTest = mockTestWithSections;
      renderWithRouter(<ActiveSkillTestPage />);

      await user.click(screen.getByRole('button', { name: /^finish$/i }));
      await user.click(await screen.findByRole('button', { name: /keep scoring/i }));

      expect(screen.queryByText('Some steps have no result')).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: /^finish$/i })).toBeInTheDocument();
      expect(mockUpdateTest).not.toHaveBeenCalled();
    });

    it('should go straight to review when every step has been scored', async () => {
      const user = userEvent.setup();
      currentMockTest = mockFullyScoredTest;
      mockSectionIndex = 1;
      mockUpdateTest.mockResolvedValue(mockFullyScoredTest);
      renderWithRouter(<ActiveSkillTestPage />);

      await user.click(screen.getByRole('button', { name: /finish & review/i }));

      expect(await screen.findByText('Check the scorecard')).toBeInTheDocument();
      expect(screen.queryByText('Some steps have no result')).not.toBeInTheDocument();
    });
  });

  // A blank step is not a neutral omission: a point-carrying one enlarges the
  // denominator and earns nothing, and a blank critical step already scores as
  // a failure. The review screen is the last point at which the person who
  // watched the evolution can still fix it, so the scorecard cannot be filed
  // until every step carries a judgement.
  describe('Blocking a scorecard with blanks', () => {
    beforeEach(() => {
      // Section 0 of 2, so the action bar reads "Finish" rather than
      // "Finish & Review". Set explicitly rather than inherited — see
      // CLAUDE.md Pitfall #28.
      mockSectionIndex = 0;
      mockUpdateTest.mockReset();
      mockUpdateCriterionResult.mockReset();
    });

    /** Reach the review screen with two steps still blank.
     *
     *  Returns the blocking panel, which is where the assertions belong: every
     *  blank step also appears in the scorecard below it, so an unscoped query
     *  matches twice. */
    async function reachReview(user: ReturnType<typeof userEvent.setup>, official = false) {
      const test = official ? { ...mockTestWithSections, is_practice: false } : mockTestWithSections;
      currentMockTest = test;
      mockUpdateTest.mockResolvedValue(test);
      renderWithRouter(<ActiveSkillTestPage />);

      await user.click(screen.getByRole('button', { name: /^finish$/i }));
      await user.click(await screen.findByRole('button', { name: /review them/i }));
      await screen.findByText('Check the scorecard');
      return screen.getByRole('alert');
    }

    it('names every blank step rather than counting them', async () => {
      const user = userEvent.setup();
      const panel = await reachReview(user);

      // A count told the examiner how many were missing and left them to find
      // which — on a forty-step sheet that is the whole sheet, re-read.
      expect(within(panel).getByText(/2 steps have no result yet/)).toBeInTheDocument();
      expect(within(panel).getByText('Straps tightened')).toBeInTheDocument();
      expect(within(panel).getByText('Mask stowed')).toBeInTheDocument();
      // The statement is not the examiner's to resolve — it marks itself.
      expect(within(panel).queryByText('Read this to the candidate')).toBeNull();
    });

    it('refuses to submit an official test while a step is blank', async () => {
      const user = userEvent.setup();
      await reachReview(user, true);

      expect(screen.getByRole('button', { name: /submit test/i })).toBeDisabled();
    });

    // A practice scorecard the candidate then reviews has to add up the same
    // way an official one does, so it is gated identically.
    it('refuses to score a practice attempt while a step is blank', async () => {
      const user = userEvent.setup();
      await reachReview(user);

      expect(screen.getByRole('button', { name: /view results/i })).toBeDisabled();
    });

    // The way out for a step that genuinely could not be watched — the
    // evolution never reached the hydrant, the prop failed.
    it('records a step as not observed, with a reason', async () => {
      const user = userEvent.setup();
      await reachReview(user);

      await user.click(screen.getByRole('button', { name: /^not observed$/i }));
      await user.type(
        await screen.findByLabelText(/why could this step not be observed/i),
        'The evolution never reached the hydrant'
      );
      await user.click(screen.getByRole('button', { name: /record as not observed/i }));

      // The evidence is cleared with the verdict: a score left behind would
      // print in the CSV export beside an outcome of "waived".
      expect(mockUpdateCriterionResult).toHaveBeenCalledWith(
        'section-1',
        'criterion-1-0',
        {
          waived: true,
          waive_reason: 'The evolution never reached the hydrant',
          passed: null,
          score: undefined,
          time_seconds: undefined,
          checklist_completed: undefined,
        },
        'Doffing',
        'Mask stowed'
      );
    });

    // `waived` outranks the verdict everywhere it is read, and the store merges
    // shallowly — so without this a step marked after being waived would stay
    // out of the point pool, scored but not counted.
    it('clears the waiver when the step is marked after all', async () => {
      const user = userEvent.setup();
      currentMockTest = mockTestWithSections;
      renderWithRouter(<ActiveSkillTestPage />);

      await user.click(screen.getByRole('button', { name: /^pass$/i }));

      expect(mockUpdateCriterionResult).toHaveBeenCalledWith(
        'section-0',
        'criterion-0-1',
        expect.objectContaining({ passed: true, waived: undefined, waive_reason: undefined }),
        'Donning',
        'Straps tightened'
      );
    });

    // A skill the candidate must demonstrate is never "not applicable", and
    // the API rejects the waiver — so offering the button would only fail at
    // submission, after the examiner has left the drill ground.
    it('never offers the waiver on a critical step', async () => {
      const user = userEvent.setup();
      const panel = await reachReview(user);

      // Two blank steps are listed, and only the non-critical one may be
      // waived — so exactly one button, and it is not the critical step's.
      expect(within(panel).getByText('Straps tightened')).toBeInTheDocument();
      expect(within(panel).getByText('(Critical)')).toBeInTheDocument();
      expect(within(panel).getAllByRole('button', { name: /^not observed$/i })).toHaveLength(1);

      await user.click(within(panel).getByRole('button', { name: /^not observed$/i }));
      await user.type(await screen.findByLabelText(/why could this step not be observed/i), 'never reached it');
      await user.click(screen.getByRole('button', { name: /record as not observed/i }));

      // The waiver landed on 'Mask stowed', not on the critical step above it.
      expect(mockUpdateCriterionResult).toHaveBeenCalledWith(
        'section-1',
        'criterion-1-0',
        expect.objectContaining({ waived: true }),
        'Doffing',
        'Mask stowed'
      );
    });
  });

  describe('Correcting a mark', () => {
    // A checklist only counted as scored once a box was ticked, so the case an
    // examiner most needs to record — the candidate did none of it — could only
    // be entered by ticking a box and unticking it again.
    it('should let a checklist be recorded as not done at all', async () => {
      const user = userEvent.setup();
      currentMockTest = mockChecklistTest;
      renderWithRouter(<ActiveSkillTestPage />);

      await user.click(screen.getByRole('button', { name: /candidate did none of these/i }));

      expect(mockUpdateCriterionResult).toHaveBeenCalledWith(
        'section-0',
        'criterion-0-0',
        { checklist_completed: [false, false], passed: false },
        'Tools',
        'Carried the right tools'
      );
    });

    it('should clear a score when the same number is tapped again', async () => {
      const user = userEvent.setup();
      currentMockTest = mockScoredStepTest;
      renderWithRouter(<ActiveSkillTestPage />);

      await user.click(screen.getByRole('button', { name: '3' }));

      expect(mockUpdateCriterionResult).toHaveBeenCalledWith(
        'section-0',
        'criterion-0-0',
        { score: undefined, passed: null },
        'Ladder',
        'Climb angle'
      );
    });

    // Without this the only way out of a mis-tap is to record the opposite
    // verdict on a candidate — there is no other route back to "not scored".
    it('should clear a pass when the same button is tapped again', async () => {
      const user = userEvent.setup();
      currentMockTest = mockFullyScoredTest;
      renderWithRouter(<ActiveSkillTestPage />);

      await user.click(screen.getByRole('button', { name: 'PASS' }));

      expect(mockUpdateCriterionResult).toHaveBeenCalledWith(
        'section-0',
        'criterion-0-1',
        { passed: null },
        'Donning',
        'Straps tightened'
      );
    });
  });

  // The stopwatch on a timed step lives in that criterion's own component, and
  // the whole section is torn down on Prev/Next. Only Stop used to write a
  // value, so an examiner who timed an evolution and moved on lost the reading
  // on the very step whose time limit is the pass/fail criterion.
  describe('Timed steps', () => {
    it('should record a running stopwatch when the step is torn down', async () => {
      const user = userEvent.setup();
      // A stopwatch part-way through an evolution: 42s on the clock, no verdict
      // written yet, which is exactly the state Stop would have resolved.
      currentMockTest = {
        ...mockTimedTest,
        section_results: [
          {
            section_id: 'section-0',
            section_name: 'Hose advance',
            criteria_results: [{ criterion_id: 'criterion-0-0', passed: null, time_seconds: 42 }],
          },
        ],
      };
      const { unmount } = renderWithRouter(<ActiveSkillTestPage />);

      await user.click(screen.getByRole('button', { name: /start timer for advance to the door/i }));
      // Whatever removes the criterion — moving section, leaving the screen —
      // runs the same cleanup, and until now none of them wrote the reading.
      unmount();

      expect(mockUpdateCriterionResult).toHaveBeenCalledWith(
        'section-0',
        'criterion-0-0',
        { time_seconds: 42, passed: true },
        'Hose advance',
        'Advance to the door'
      );
    });

    // Until Stop is pressed the parent hears nothing, and that can be minutes
    // into an evolution that is already under way.
    it('should start the test clock when the stopwatch starts', async () => {
      const user = userEvent.setup();
      currentMockTest = mockTimedTest;
      renderWithRouter(<ActiveSkillTestPage />);

      await user.click(screen.getByRole('button', { name: /start timer for advance to the door/i }));

      expect(mockSetActiveTestRunning).toHaveBeenCalledWith(true);
    });
  });

  // loadTest resets the section index, so returning to an interrupted
  // evaluation dropped the examiner at section 1 to hunt for where they got to.
  describe('Resuming an interrupted test', () => {
    it('does not report a resume against a different test after navigation', async () => {
      const user = userEvent.setup();
      currentMockTest = {
        ...mockTestWithSections,
        id: 'resumed-test',
        status: 'in_progress' as const,
        elapsed_seconds: 180,
      };
      const { rerender } = renderWithRouter(<ActiveSkillTestPage />);

      currentMockTest = {
        ...mockTestWithSections,
        id: 'unrelated-test',
        status: 'in_progress' as const,
        elapsed_seconds: 0,
      };
      rerender(<ActiveSkillTestPage />);
      await user.click(screen.getByRole('button', { name: /^save$/i }));

      await waitFor(() =>
        expect(mockUpdateTest).toHaveBeenLastCalledWith(
          'unrelated-test',
          expect.not.objectContaining({ resumed: true })
        )
      );
    });

    it('should open at the first section that still has blank steps', () => {
      currentMockTest = {
        ...mockFullyScoredTest,
        status: 'in_progress' as const,
        section_results: [
          {
            section_id: 'section-0',
            section_name: 'Donning',
            criteria_results: [
              { criterion_id: 'criterion-0-0', passed: true },
              { criterion_id: 'criterion-0-1', passed: true },
            ],
          },
        ],
      };
      renderWithRouter(<ActiveSkillTestPage />);

      expect(mockSetActiveSectionIndex).toHaveBeenCalledWith(1);
    });

    // A draft has not been started, so there is nothing to resume — and being
    // dropped past section 1 on a fresh test would be baffling.
    it('should leave a test that has not been started at the top', () => {
      currentMockTest = { ...mockTestWithSections, status: 'draft' as const };
      renderWithRouter(<ActiveSkillTestPage />);

      expect(mockSetActiveSectionIndex).not.toHaveBeenCalled();
    });
  });

  describe('Saving only what the examiner changed', () => {
    const live = { ...mockTestWithSections, status: 'in_progress' as const, elapsed_seconds: 0 };
    const scored = [
      {
        section_id: 'section-0',
        section_name: 'Donning',
        criteria_results: [{ criterion_id: 'criterion-0-1', passed: true }],
      },
    ];

    afterEach(() => vi.useRealTimers());

    it('writes nothing on the autosave tick when the test was only opened', async () => {
      vi.useFakeTimers();
      currentMockTest = null;
      const { rerender } = renderWithRouter(<ActiveSkillTestPage />);
      // The test arrives after the first paint, as it does from the server.
      currentMockTest = { ...live, section_results: scored };
      rerender(<ActiveSkillTestPage />);

      await act(() => vi.advanceTimersByTimeAsync(AUTO_SAVE_INTERVAL_MS * 2));

      expect(mockUpdateTest).not.toHaveBeenCalled();
    });

    it('autosaves a mark made since', async () => {
      vi.useFakeTimers();
      currentMockTest = live;
      const { rerender } = renderWithRouter(<ActiveSkillTestPage />);
      currentMockTest = { ...live, section_results: scored };
      rerender(<ActiveSkillTestPage />);

      await act(() => vi.advanceTimersByTimeAsync(AUTO_SAVE_INTERVAL_MS));

      expect(mockUpdateTest).toHaveBeenCalledTimes(1);
      expect(mockUpdateTest).toHaveBeenCalledWith('test-1', expect.objectContaining({ section_results: scored }));
    });

    it('saves the last marks when the examiner leaves', async () => {
      currentMockTest = live;
      const { rerender, unmount } = renderWithRouter(<ActiveSkillTestPage />);
      currentMockTest = { ...live, section_results: scored };
      rerender(<ActiveSkillTestPage />);

      unmount();

      await waitFor(() => expect(mockSaveTestOnExit).toHaveBeenCalledTimes(1));
      expect(mockSaveTestOnExit).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'test-1' }),
        expect.objectContaining({ section_results: scored, expected_version: 7 }),
        false
      );
    });

    it('saves the last marks before a sign-out, and says when it could not', async () => {
      currentMockTest = live;
      const { rerender } = renderWithRouter(<ActiveSkillTestPage />);
      currentMockTest = { ...live, section_results: scored };
      rerender(<ActiveSkillTestPage />);

      mockSaveTestOnExit.mockRejectedValueOnce(new Error('refused'));
      await expect(saveBeforeSignOut()).resolves.toBe(false);
      await expect(saveBeforeSignOut()).resolves.toBe(true);

      expect(mockSaveTestOnExit).toHaveBeenCalledTimes(2);
      expect(mockSaveTestOnExit).toHaveBeenLastCalledWith(
        expect.objectContaining({ id: 'test-1' }),
        expect.objectContaining({ section_results: scored }),
        false
      );
    });

    it('saves them as the page is hidden, which a refresh and a closed tab both do', () => {
      currentMockTest = live;
      const { rerender } = renderWithRouter(<ActiveSkillTestPage />);
      currentMockTest = { ...live, section_results: scored };
      rerender(<ActiveSkillTestPage />);

      const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
      document.dispatchEvent(new Event('visibilitychange'));
      visibility.mockRestore();

      expect(mockSaveTestOnExit).toHaveBeenCalledWith(expect.anything(), expect.anything(), true);
    });

    it('keeps marks newer than a save still on its way when the page is hidden', async () => {
      const user = userEvent.setup();
      currentMockTest = { ...live, section_results: scored };
      mockUpdateTest.mockReturnValueOnce(new Promise(() => undefined));
      const { rerender } = renderWithRouter(<ActiveSkillTestPage />);
      const hide = () => {
        const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
        document.dispatchEvent(new Event('visibilitychange'));
        visibility.mockRestore();
      };
      await user.click(screen.getByRole('button', { name: /^save$/i }));
      await waitFor(() => expect(mockUpdateTest).toHaveBeenCalledTimes(1));

      // Nothing newer than what is on its way: nothing to hold.
      hide();
      expect(mockHoldSaveBehind).not.toHaveBeenCalled();

      const newer = [{ ...scored[0], criteria_results: [{ criterion_id: 'criterion-0-1', passed: false }] }];
      currentMockTest = { ...live, section_results: newer } as typeof currentMockTest;
      rerender(<ActiveSkillTestPage />);
      hide();

      expect(mockHoldSaveBehind).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'test-1' }),
        expect.objectContaining({ section_results: newer, expected_version: 7 }),
        { section_results: scored, elapsed_seconds: 0 },
        expect.any(Promise)
      );
      expect(mockSaveTestOnExit).not.toHaveBeenCalled();
    });

    it('says at a sign-out that review notes not yet submitted would be lost', async () => {
      const user = userEvent.setup();
      currentMockTest = mockFullyScoredTest;
      mockUpdateTest.mockResolvedValueOnce(mockFullyScoredTest);
      renderWithRouter(<ActiveSkillTestPage />);
      await user.click(screen.getByRole('button', { name: /finish/i }));
      const [notes] = await screen.findAllByPlaceholderText('Add notes for this section...');
      await expect(saveBeforeSignOut()).resolves.toBe(true);

      await user.type(notes as HTMLElement, 'Repeat the ladder setup');
      await expect(saveBeforeSignOut()).resolves.toBe(false);
    });

    it('holds nothing behind a submission, whose review notes it would take off', async () => {
      const user = userEvent.setup();
      currentMockTest = mockFullyScoredTest;
      mockUpdateTest.mockResolvedValueOnce(mockFullyScoredTest);
      renderWithRouter(<ActiveSkillTestPage />);
      await user.click(screen.getByRole('button', { name: /finish/i }));
      const [notes] = await screen.findAllByPlaceholderText('Add notes for this section...');
      await user.type(notes as HTMLElement, 'Repeat the equipment check');
      mockUpdateTest.mockReturnValueOnce(new Promise(() => undefined));

      await user.click(screen.getByRole('button', { name: /view results/i }));
      await waitFor(() => expect(mockUpdateTest).toHaveBeenCalledTimes(2));
      expect(JSON.stringify(mockUpdateTest.mock.calls[1])).toContain('Repeat the equipment check');
      const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
      document.dispatchEvent(new Event('visibilitychange'));
      visibility.mockRestore();

      expect(mockHoldSaveBehind).not.toHaveBeenCalled();
    });

    it('saves nothing on the way out when nothing changed', async () => {
      currentMockTest = live;
      const { unmount } = renderWithRouter(<ActiveSkillTestPage />);
      unmount();
      await Promise.resolve();
      expect(mockSaveTestOnExit).not.toHaveBeenCalled();
    });

    it.each([
      ['user-2', true],
      ['officer-9', false],
    ])('reports a resume for viewer %s: %s', async (viewer, reported) => {
      const user = userEvent.setup();
      mockViewerId = viewer;
      currentMockTest = { ...live, elapsed_seconds: 180 };
      renderWithRouter(<ActiveSkillTestPage />);
      await user.click(screen.getByRole('button', { name: /^save$/i }));

      await waitFor(() => expect(mockUpdateTest).toHaveBeenCalled());
      const sent = mockUpdateTest.mock.calls[0]?.[1] as { resumed?: boolean };
      expect(sent.resumed === true).toBe(reported);
    });
  });

  // The examiner's original complaint: the controls that change section sit at
  // the bottom of the page, so without this the next section renders still
  // scrolled down, below its own instructions. An examiner watching a candidate
  // never looks up, so anything above the fold is simply missed.
  //
  // The content sits in its own `overflow-y-auto` container, so resetting the
  // window alone was never enough — that container's offset is what these
  // assert. jsdom has no layout, so scrollTop always reads 0 and a plain
  // assertion would pass whether or not the code wrote anything; and entering
  // review swaps in a different node, so watching one element would miss it.
  // Recording writes on the prototype covers whichever node the effect targets.
  describe('Landing at the top of each screen', () => {
    let writes: number[] = [];
    let restoreScrollTop: (() => void) | null = null;

    const watchScrollTopWrites = () => {
      writes = [];
      const original = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollTop');
      Object.defineProperty(Element.prototype, 'scrollTop', {
        get: () => 400,
        set: (value: number) => {
          writes.push(value);
        },
        configurable: true,
      });
      restoreScrollTop = () => {
        if (original) Object.defineProperty(Element.prototype, 'scrollTop', original);
        else delete (Element.prototype as unknown as Record<string, unknown>)['scrollTop'];
      };
    };

    afterEach(() => {
      restoreScrollTop?.();
      restoreScrollTop = null;
    });

    it('scrolls the section body back to the top when the section changes', () => {
      currentMockTest = mockTestWithSections;
      const { rerender } = renderWithRouter(<ActiveSkillTestPage />);

      watchScrollTopWrites();
      mockSectionIndex = 1;
      rerender(<ActiveSkillTestPage />);

      expect(writes).toContain(0);
    });

    it('scrolls back to the top on the way into review', async () => {
      const user = userEvent.setup();
      currentMockTest = mockFullyScoredTest;
      mockSectionIndex = 1;
      mockUpdateTest.mockResolvedValue(mockFullyScoredTest);
      renderWithRouter(<ActiveSkillTestPage />);

      watchScrollTopWrites();
      await user.click(screen.getByRole('button', { name: /finish & review/i }));
      await screen.findByText('Check the scorecard');

      expect(writes).toContain(0);
    });
  });

  describe('Leaving the test', () => {
    // Training Admin is officer-only. A member examiner, or anyone on a
    // practice run, came from the member-facing list and has to be sent back
    // to it — the header used to send everyone to the admin page.
    it('should return a practice run to the member-facing list', async () => {
      currentMockTest = mockTestWithSections;
      renderWithRouter(<ActiveSkillTestPage />);

      expect(screen.getByRole('link', { name: /leave this test/i })).toHaveAttribute(
        'href',
        '/training/skills-testing'
      );
    });
  });

  // The email endpoint requires training.manage, so for a member examiner the
  // button could only ever 403.
  // Each tap started another practice attempt: a second tap while the first
  // request was out left an orphaned draft behind the one the examiner opened.
  describe('Retaking a practice attempt', () => {
    beforeEach(() => {
      mockCreateTest.mockReset();
    });

    it('starts one new attempt however many times Retake is tapped while it is pending', async () => {
      let finish: (value: { id: string }) => void = () => undefined;
      mockCreateTest.mockReturnValue(
        new Promise<{ id: string }>((resolve) => {
          finish = resolve;
        })
      );
      currentMockTest = mockCompletedPracticeTest;
      const user = userEvent.setup();
      renderWithRouter(<ActiveSkillTestPage />);

      const retake = screen.getByRole('button', { name: /retake/i });
      await user.click(retake);
      await user.click(retake);

      expect(mockCreateTest).toHaveBeenCalledTimes(1);
      expect(retake).toBeDisabled();
      finish({ id: 'test-2' });
      await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith('/training/skills-testing/test/test-2/active'));
    });
  });

  describe('Emailing practice results', () => {
    it('should offer the email button to an officer', () => {
      mockIsOfficer = true;
      currentMockTest = mockCompletedPracticeTest;
      renderWithRouter(<ActiveSkillTestPage />);

      expect(screen.getByRole('button', { name: /email results to candidate/i })).toBeInTheDocument();
    });

    it('should not offer it at a shared station', () => {
      mockIsOfficer = true;
      mockViewerId = 'officer-1';
      mockStation = { id: 's1', name: 'Hall', areas: ['training'] };
      currentMockTest = mockCompletedPracticeTest;
      renderWithRouter(<ActiveSkillTestPage />);

      expect(screen.queryByRole('button', { name: /email results to candidate/i })).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: /retake/i })).toBeInTheDocument();
    });

    it('should not offer it to a member examiner', () => {
      currentMockTest = mockCompletedPracticeTest;
      renderWithRouter(<ActiveSkillTestPage />);

      expect(screen.queryByRole('button', { name: /email results to candidate/i })).not.toBeInTheDocument();
      // The rest of the practice bar is still theirs.
      expect(screen.getByRole('button', { name: /retake/i })).toBeInTheDocument();
    });
  });

  // A resumed test's clock carried on from the last save, so the recorded
  // seconds are not a stopwatch reading. The live screen already said so; the
  // completed view — the one the validating officer reads — showed the figure
  // as ordinary "Total Time".
  describe('Unverified timing on the completed view', () => {
    it('should mark the total time when the timing is unverified', () => {
      currentMockTest = mockUnverifiedTimingTest;
      renderWithRouter(<ActiveSkillTestPage />);

      expect(screen.getByText('Total Time')).toBeInTheDocument();
      expect(screen.getByText(/Not verified — scoring was resumed/)).toBeInTheDocument();
    });

    it('should leave a straight-through test unmarked', () => {
      currentMockTest = mockCompletedTest;
      renderWithRouter(<ActiveSkillTestPage />);

      expect(screen.getByText('Total Time')).toBeInTheDocument();
      expect(screen.queryByText(/Not verified/)).not.toBeInTheDocument();
    });
  });

  // The draft→in_progress transition shares the optimistic-concurrency version
  // with every other save. Fired-and-forgotten it raced the autosave: losing
  // meant the clock ran locally against a stuck draft, winning meant the next
  // autosave carried a consumed version and raised a conflict that wasn't one.
  describe('Draft start racing the autosave', () => {
    it('should make a save wait for the transition and use the refreshed version', async () => {
      const user = userEvent.setup();
      currentMockTest = mockTestWithSections;

      let resolveTransition!: () => void;
      mockUpdateTest.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveTransition = () => {
              // The store adopts the server response: in_progress, version bumped.
              currentMockTest = { ...mockTestWithSections, status: 'in_progress' as const, version: 8 };
              resolve(currentMockTest);
            };
          })
      );
      renderWithRouter(<ActiveSkillTestPage />);

      // Scoring the first step starts the clock and fires the transition.
      await user.click(screen.getByRole('button', { name: 'PASS' }));
      expect(mockUpdateTest).toHaveBeenCalledWith('test-1', expect.objectContaining({ expected_version: 7 }));

      // A save issued while the transition is still in flight must not race it.
      await user.click(screen.getByRole('button', { name: /^save$/i }));
      expect(mockUpdateTest).toHaveBeenCalledTimes(1);

      await act(async () => {
        resolveTransition();
      });

      await waitFor(() => expect(mockUpdateTest).toHaveBeenCalledTimes(2));
      expect(mockUpdateTest).toHaveBeenLastCalledWith('test-1', expect.objectContaining({ expected_version: 8 }));
      expect(mockToastError).not.toHaveBeenCalled();
    });

    it('should refetch and retry once when the transition hits a conflict', async () => {
      const user = userEvent.setup();
      currentMockTest = mockTestWithSections;
      // AppError-shaped, as the store rethrows an axios 409 the page inspects.
      mockUpdateTest.mockRejectedValueOnce({ message: 'conflict', status: 409 });
      // An officer edited the draft's details in between; still a draft.
      mockGetTest.mockResolvedValue({ ...mockTestWithSections, version: 9 });

      renderWithRouter(<ActiveSkillTestPage />);
      await user.click(screen.getByRole('button', { name: 'PASS' }));

      await waitFor(() => expect(mockUpdateTest).toHaveBeenCalledTimes(2));
      expect(mockGetTest).toHaveBeenCalledWith('test-1');
      expect(mockUpdateTest).toHaveBeenLastCalledWith(
        'test-1',
        expect.objectContaining({ status: 'in_progress', expected_version: 9 })
      );
      expect(mockToastError).not.toHaveBeenCalled();
    });

    // The retry re-sends this screen's scoring against a version the server
    // will accept. If the concurrent write changed a criterion, that write is
    // exactly what the retry would flatten — the data loss optimistic
    // concurrency exists to prevent — so it must not be attempted at all.
    it('should refuse to retry when the concurrent write changed a score', async () => {
      const user = userEvent.setup();
      currentMockTest = mockFullyScoredTest;
      mockUpdateTest.mockRejectedValueOnce({ message: 'conflict', status: 409 });
      // Another examiner flipped the second step to a fail while this screen
      // still holds it as a pass.
      mockGetTest.mockResolvedValue({
        ...mockFullyScoredTest,
        version: 9,
        section_results: [
          {
            section_id: 'section-0',
            section_name: 'Donning',
            criteria_results: [
              { criterion_id: 'criterion-0-0', passed: true },
              { criterion_id: 'criterion-0-1', passed: false },
            ],
          },
        ],
      });

      renderWithRouter(<ActiveSkillTestPage />);
      await user.click(screen.getByRole('button', { name: 'PASS' }));

      await waitFor(() => expect(mockGetTest).toHaveBeenCalledWith('test-1'));
      // One write only: the failed transition. No retry carried the stale copy.
      expect(mockUpdateTest).toHaveBeenCalledTimes(1);
      expect(await screen.findByText(/Someone else changed this test/)).toBeInTheDocument();
    });

    // A step scored elsewhere that this screen has never seen would be dropped
    // just as surely as one that was changed.
    it('should refuse to retry when the concurrent write added a score', async () => {
      const user = userEvent.setup();
      currentMockTest = mockTestWithSections;
      mockUpdateTest.mockRejectedValueOnce({ message: 'conflict', status: 409 });
      mockGetTest.mockResolvedValue({
        ...mockTestWithSections,
        version: 9,
        section_results: [
          {
            section_id: 'section-1',
            section_name: 'Doffing',
            criteria_results: [{ criterion_id: 'criterion-1-0', passed: true }],
          },
        ],
      });

      renderWithRouter(<ActiveSkillTestPage />);
      await user.click(screen.getByRole('button', { name: 'PASS' }));

      await waitFor(() => expect(mockGetTest).toHaveBeenCalledWith('test-1'));
      expect(mockUpdateTest).toHaveBeenCalledTimes(1);
      expect(await screen.findByText(/Someone else changed this test/)).toBeInTheDocument();
    });

    // The common 409: an officer edited the draft's details, leaving every
    // recorded result alone. Re-sending the local scoring overwrites nobody,
    // so the clock still starts.
    it('should still retry when the concurrent write left every score untouched', async () => {
      const user = userEvent.setup();
      currentMockTest = mockFullyScoredTest;
      mockUpdateTest.mockRejectedValueOnce({ message: 'conflict', status: 409 });
      mockGetTest.mockResolvedValue({
        ...mockFullyScoredTest,
        version: 9,
        notes: 'Rescheduled to Tuesday',
      });

      renderWithRouter(<ActiveSkillTestPage />);
      await user.click(screen.getByRole('button', { name: 'FAIL' }));

      await waitFor(() => expect(mockUpdateTest).toHaveBeenCalledTimes(2));
      expect(mockUpdateTest).toHaveBeenLastCalledWith(
        'test-1',
        expect.objectContaining({
          status: 'in_progress',
          expected_version: 9,
          section_results: mockFullyScoredTest.section_results,
        })
      );
      expect(screen.queryByText(/Someone else changed this test/)).not.toBeInTheDocument();
    });

    it('should give up visibly when the retry conflicts too', async () => {
      const user = userEvent.setup();
      currentMockTest = mockTestWithSections;
      mockUpdateTest.mockRejectedValue({ message: 'conflict', status: 409 });
      mockGetTest.mockResolvedValue({ ...mockTestWithSections, version: 9 });

      renderWithRouter(<ActiveSkillTestPage />);
      await user.click(screen.getByRole('button', { name: 'PASS' }));

      // A second 409 is a genuine concurrent edit — the banner, not silence.
      expect(await screen.findByText(/Someone else changed this test/)).toBeInTheDocument();
    });
  });
});
