import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../../test/utils';
import type { ShiftEvaluationFormResponse, ShiftEvaluationRoster } from '../../types/training';

const mockGetForm = vi.fn();
const mockGetRoster = vi.fn();
const mockSave = vi.fn();
const mockGetOutsideForm = vi.fn();
const mockGetOutsideRoster = vi.fn();
const mockSaveOutside = vi.fn();
vi.mock('../../services/api', () => ({
  shiftEvaluationService: {
    getForm: (...a: unknown[]) => mockGetForm(...a) as unknown,
    getRoster: (...a: unknown[]) => mockGetRoster(...a) as unknown,
    save: (...a: unknown[]) => mockSave(...a) as unknown,
    getOutsideForm: (...a: unknown[]) => mockGetOutsideForm(...a) as unknown,
    getOutsideRoster: (...a: unknown[]) => mockGetOutsideRoster(...a) as unknown,
    saveOutside: (...a: unknown[]) => mockSaveOutside(...a) as unknown,
  },
}));

const mockToastError = vi.fn();
vi.mock('react-hot-toast', () => ({
  default: { success: vi.fn(), error: (...a: unknown[]) => mockToastError(...a) as unknown },
}));

vi.mock('../../hooks/useTimezone', () => ({ useTimezone: () => 'UTC' }));

let currentUserId = 'officer-1';
vi.mock('../../stores/authStore', () => ({
  useAuthStore: (selector: (s: { user: { id: string } }) => unknown) => selector({ user: { id: currentUserId } }),
}));

const mockNavigate = vi.fn();
let params: Record<string, string> = { shiftId: 'sh1', memberId: 'u2', scopeKey: 'en-1' };
vi.mock('react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react-router')>()),
  useParams: () => params,
  useNavigate: () => mockNavigate,
}));

import { saveBeforeSignOut } from '../../utils/unsavedEntries';
import ShiftEvaluationPage from './ShiftEvaluationPage';

const requirement = {
  member_id: 'u2',
  member_name: 'Marcus Bell',
  seat: 'ems',
  scope_key: 'en-1',
  program_names: ['EMT Field Internship'],
  required: true,
  template_options: [{ id: 'tpl-1', name: 'EMT Shift Evaluation' }],
  evaluation: null,
};

const form = (overrides: Partial<ShiftEvaluationFormResponse> = {}): ShiftEvaluationFormResponse => ({
  requirement,
  occasion: 'shift',
  shift_id: 'sh1',
  external_shift_id: null,
  shift_date: '2026-10-23',
  shift_start: '2026-10-23T22:00:00Z',
  shift_end: '2026-10-24T10:00:00Z',
  unit_label: 'Ambulance 106',
  platoon: 'B',
  template_id: 'tpl-1',
  template: {
    name: 'EMT Shift Evaluation',
    scale: [
      { value: 1, label: 'Unsatisfactory' },
      { value: 2, label: 'Needs Improvement' },
      { value: 3, label: 'Meets Expectations' },
      { value: 4, label: 'Exceeds Expectations' },
    ],
    allow_not_applicable: true,
    not_applicable_label: 'Not Observed',
    comment_required_at_or_below: 2,
    header_fields: [
      { key: 'platoon', label: 'Shift (A, B, C)', type: 'choice', options: ['A', 'B', 'C'], required: true },
    ],
    statistics: ['calls', 'transports', 'refusals'],
    sections: [
      {
        key: 'clinical',
        title: 'Clinical Performance',
        column_heading: 'Skill Area',
        items: [
          { key: 'als', label: 'Assist with ALS skills', comment_always_required: true },
          { key: 'vitals', label: 'Vital Signs', comment_always_required: false },
        ],
      },
    ],
    closing_comments_label: 'Preceptor Comments',
    closing_comments_hint: null,
  },
  evaluation: null,
  prefill_statistics: { calls: 5 },
  ...overrides,
});

const roster: ShiftEvaluationRoster = {
  occasion: 'shift',
  shift_id: 'sh1',
  external_shift_id: null,
  shift_date: '2026-10-23',
  shift_start: null,
  shift_end: null,
  unit_label: 'Ambulance 106',
  platoon: 'B',
  requirements: [requirement, { ...requirement, member_id: 'u3', member_name: 'Priya Natarajan', scope_key: 'en-2' }],
};

describe('ShiftEvaluationPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    currentUserId = 'officer-1';
    params = { shiftId: 'sh1', memberId: 'u2', scopeKey: 'en-1' };
    mockGetForm.mockReset();
    mockGetForm.mockResolvedValue(form());
    mockGetRoster.mockReset();
    mockGetRoster.mockResolvedValue(roster);
    mockSave.mockReset();
    mockSave.mockImplementation((_s: string, _m: string, _k: string, body: { submit: boolean }) =>
      Promise.resolve({
        ...form().evaluation,
        id: 'ev-1',
        status: body.submit ? 'submitted' : 'draft',
        template: form().template,
        template_id: 'tpl-1',
        updated_at: '2026-10-24T11:00:00Z',
      })
    );
  });

  it('starts from the shift: its platoon and its call count', async () => {
    renderWithRouter(<ShiftEvaluationPage />);

    expect(await screen.findByRole('heading', { name: 'EMT Shift Evaluation — Marcus Bell' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'B' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByLabelText('Number of Calls')).toHaveValue('5');
    expect(screen.getByLabelText('Number of Transports')).toHaveValue('');
    expect(mockGetForm).toHaveBeenCalledWith('sh1', 'u2', 'en-1', undefined);
  });

  it('lists what is left instead of submitting an unfinished evaluation', async () => {
    const user = userEvent.setup();
    renderWithRouter(<ShiftEvaluationPage />);

    await user.click(await screen.findByRole('button', { name: /Submit evaluation/ }));

    const alert = screen.getByRole('alert');
    expect(within(alert).getByText('Rate “Assist with ALS skills”.')).toBeInTheDocument();
    expect(within(alert).getByText('Enter the number of transports.')).toBeInTheDocument();
    expect(mockSave).not.toHaveBeenCalled();
  });

  it('submits a finished evaluation and returns to the shift report', async () => {
    const user = userEvent.setup();
    renderWithRouter(<ShiftEvaluationPage />);

    await user.type(await screen.findByLabelText('Number of Transports'), '3');
    await user.type(screen.getByLabelText('Number of Refusals'), '1');
    const als = screen.getByRole('radiogroup', { name: 'Assist with ALS skills rating' });
    await user.click(within(als).getByRole('radio', { name: '3 – Meets Expectations' }));
    await user.type(screen.getByLabelText(/^Comment/), '  12-lead on a chest pain call ');
    const vitals = screen.getByRole('radiogroup', { name: 'Vital Signs rating' });
    await user.click(within(vitals).getByRole('radio', { name: 'N/A – Not Observed' }));
    await user.click(screen.getByRole('button', { name: /Submit evaluation/ }));

    await waitFor(() =>
      expect(mockSave).toHaveBeenCalledWith('sh1', 'u2', 'en-1', {
        template_id: 'tpl-1',
        header_values: { platoon: 'B' },
        statistics: { calls: 5, transports: 3, refusals: 1 },
        responses: {
          als: { rating: 3, not_applicable: false, comment: '12-lead on a chest pain call' },
          vitals: { rating: null, not_applicable: true, comment: null },
        },
        closing_comments: null,
        submit: true,
      })
    );
    expect(mockNavigate).toHaveBeenCalledWith('/scheduling?tab=shift-reports&shift=sh1&view=create');
  });

  it('opens a low rating’s comment box and requires it', async () => {
    const user = userEvent.setup();
    renderWithRouter(<ShiftEvaluationPage />);

    const vitals = await screen.findByRole('radiogroup', { name: 'Vital Signs rating' });
    await user.click(within(vitals).getByRole('radio', { name: '2 – Needs Improvement' }));

    expect(screen.getByText(/required for a rating of 2 or lower/)).toBeInTheDocument();
  });

  it('will not let a member fill out their own evaluation', async () => {
    currentUserId = 'u2';
    renderWithRouter(<ShiftEvaluationPage />);

    expect(await screen.findByText(/This is your own evaluation/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Submit evaluation/ })).toBeDisabled();
  });

  describe('edits to a submitted evaluation', () => {
    const submittedForm = () =>
      form({
        evaluation: {
          id: 'ev-1',
          member_id: 'u2',
          member_name: 'Marcus Bell',
          evaluator_id: 'officer-1',
          evaluator_name: 'Sam Okafor',
          occasion: 'shift',
          shift_id: 'sh1',
          external_shift_id: null,
          preceptor_name: null,
          shift_date: '2026-10-23',
          shift_start: null,
          shift_end: null,
          unit_label: 'Ambulance 106',
          scope_key: 'en-1',
          program_names: ['EMT Field Internship'],
          template_id: 'tpl-1',
          template_version: 1,
          template: form().template,
          header_values: { platoon: 'B' },
          statistics: { calls: 5, transports: 1, refusals: 0 },
          responses: {},
          closing_comments: null,
          status: 'submitted',
          average_rating: null,
          rated_count: 0,
          low_rating_count: 0,
          submitted_at: '2026-10-24T11:00:00Z',
          updated_at: '2026-10-24T11:00:00Z',
        },
      });
    const leaving = () => {
      const event = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };

    beforeEach(() => {
      mockGetForm.mockReset();
      mockGetForm.mockResolvedValue(submittedForm());
    });

    // They are never saved by the autosave, so leaving has to say so.
    it('says they are not saved, and asks before the browser drops them', async () => {
      const user = userEvent.setup();
      renderWithRouter(<ShiftEvaluationPage />);

      const transports = await screen.findByLabelText('Number of Transports');
      expect(leaving()).toBe(false);
      await user.type(transports, '2');

      expect(screen.getByText('Changes not saved')).toBeInTheDocument();
      expect(leaving()).toBe(true);
    });

    it('asks before the back link or another member drops them', async () => {
      const user = userEvent.setup();
      renderWithRouter(<ShiftEvaluationPage />);
      await user.type(await screen.findByLabelText('Number of Transports'), '2');

      await user.click(screen.getByRole('link', { name: 'Back to shift report' }));
      await user.click(await screen.findByRole('button', { name: 'Stay here' }));
      expect(mockNavigate).not.toHaveBeenCalled();
      expect(screen.getByLabelText('Number of Transports')).toHaveValue('12');

      await user.click(screen.getByRole('link', { name: /Priya Natarajan/ }));
      await user.click(await screen.findByRole('button', { name: 'Discard changes' }));
      expect(mockNavigate).toHaveBeenCalledWith('/scheduling/shift-reports/sh1/evaluations/u3/en-2');
      expect(mockSave).not.toHaveBeenCalled();
    });
  });

  it('does not file one member’s answers under the next when the next fails to open', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime.bind(vi) });
      const view = renderWithRouter(<ShiftEvaluationPage />);
      await user.type(await screen.findByLabelText('Number of Transports'), '3');

      mockGetForm.mockRejectedValue(new Error('offline'));
      params = { shiftId: 'sh1', memberId: 'u3', scopeKey: 'en-2' };
      view.rerender(<ShiftEvaluationPage />);
      expect(await screen.findByRole('alert')).toBeInTheDocument();
      await vi.advanceTimersByTimeAsync(120_000);

      expect(mockSave.mock.calls.map((call) => call[1] as string)).toEqual(['u2']);
    } finally {
      vi.useRealTimers();
    }
  });

  it('restores a saved draft', async () => {
    mockGetForm.mockResolvedValue(
      form({
        evaluation: {
          id: 'ev-1',
          member_id: 'u2',
          member_name: 'Marcus Bell',
          evaluator_id: 'officer-1',
          evaluator_name: 'Sam Okafor',
          occasion: 'shift',
          shift_id: 'sh1',
          external_shift_id: null,
          preceptor_name: null,
          shift_date: '2026-10-23',
          shift_start: null,
          shift_end: null,
          unit_label: 'Ambulance 106',
          scope_key: 'en-1',
          program_names: ['EMT Field Internship'],
          template_id: 'tpl-1',
          template_version: 1,
          template: form().template,
          status: 'draft',
          header_values: { platoon: 'C' },
          statistics: { calls: 6 },
          responses: { vitals: { rating: 4, not_applicable: false, comment: null } },
          closing_comments: 'Good start',
          average_rating: 4,
          rated_count: 1,
          low_rating_count: 0,
          submitted_at: null,
          updated_at: '2026-10-24T09:00:00Z',
        },
      })
    );
    renderWithRouter(<ShiftEvaluationPage />);

    expect(await screen.findByText('Draft saved')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'C' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByLabelText('Number of Calls')).toHaveValue('6');
    const vitals = screen.getByRole('radiogroup', { name: 'Vital Signs rating' });
    expect(within(vitals).getByRole('radio', { name: '4 – Exceeds Expectations' })).toHaveAttribute(
      'aria-checked',
      'true'
    );
    expect(screen.getByRole('textbox', { name: 'Preceptor Comments' })).toHaveValue('Good start');
  });

  it('moves between the shift’s evaluations', async () => {
    renderWithRouter(<ShiftEvaluationPage />);

    const strip = await screen.findByRole('navigation', { name: 'Evaluations on this shift' });
    expect(within(strip).getByRole('link', { name: /Marcus Bell/ })).toHaveAttribute('aria-current', 'page');
    expect(within(strip).getByRole('link', { name: /Priya Natarajan/ })).toHaveAttribute(
      'href',
      '/scheduling/shift-reports/sh1/evaluations/u3/en-2'
    );
  });

  describe('an outside shift', () => {
    const outsideForm = () =>
      form({
        occasion: 'external',
        shift_id: null,
        external_shift_id: 'entry-1',
        unit_label: 'ACFD Medic 101',
        platoon: null,
        prefill_statistics: {},
      });

    beforeEach(() => {
      params = { entryId: 'entry-1', scopeKey: 'en-1' };
      mockGetOutsideForm.mockReset();
      mockGetOutsideForm.mockResolvedValue(outsideForm());
      mockGetOutsideRoster.mockReset();
      mockGetOutsideRoster.mockResolvedValue({
        ...roster,
        occasion: 'external',
        shift_id: null,
        external_shift_id: 'entry-1',
        requirements: [requirement],
      });
      mockSaveOutside.mockReset();
      mockSaveOutside.mockImplementation((_e: string, _k: string, body: { submit: boolean }) =>
        Promise.resolve({
          id: 'ev-1',
          status: body.submit ? 'submitted' : 'draft',
          template: outsideForm().template,
          template_id: 'tpl-1',
          preceptor_name: 'Pat Preceptor',
          updated_at: '2026-10-24T11:00:00Z',
        })
      );
    });

    it('opens the logged shift, suggesting no calls', async () => {
      renderWithRouter(<ShiftEvaluationPage />);

      expect(await screen.findByRole('heading', { name: 'EMT Shift Evaluation — Marcus Bell' })).toBeInTheDocument();
      expect(screen.getByText(/· ACFD Medic 101 · EMT Field Internship/)).toBeInTheDocument();
      expect(screen.getByLabelText('Number of Calls')).toHaveValue('');
      expect(mockGetOutsideForm).toHaveBeenCalledWith('entry-1', 'en-1', undefined);
      expect(mockGetForm).not.toHaveBeenCalled();
      expect(screen.getByRole('link', { name: /Back to outside shifts/ })).toHaveAttribute(
        'href',
        '/training/admin?page=settings&tab=shift-evaluations'
      );
    });

    it('asks for the preceptor before submitting', async () => {
      const user = userEvent.setup();
      renderWithRouter(<ShiftEvaluationPage />);

      await user.click(await screen.findByRole('button', { name: /Submit evaluation/ }));

      const alert = screen.getByRole('alert');
      expect(within(alert).getByText('Enter the preceptor who evaluated the shift.')).toBeInTheDocument();
      expect(mockSaveOutside).not.toHaveBeenCalled();
    });

    it('submits with the preceptor named and returns to the list', async () => {
      const user = userEvent.setup();
      renderWithRouter(<ShiftEvaluationPage />);

      await user.type(await screen.findByRole('textbox', { name: 'Preceptor' }), '  Pat Preceptor ');
      await user.click(screen.getByRole('button', { name: 'B' }));
      await user.type(screen.getByLabelText('Number of Calls'), '6');
      await user.type(screen.getByLabelText('Number of Transports'), '4');
      await user.type(screen.getByLabelText('Number of Refusals'), '1');
      const als = screen.getByRole('radiogroup', { name: 'Assist with ALS skills rating' });
      await user.click(within(als).getByRole('radio', { name: '3 – Meets Expectations' }));
      await user.type(screen.getByLabelText(/^Comment/), 'IV start');
      const vitals = screen.getByRole('radiogroup', { name: 'Vital Signs rating' });
      await user.click(within(vitals).getByRole('radio', { name: '4 – Exceeds Expectations' }));
      await user.click(screen.getByRole('button', { name: /Submit evaluation/ }));

      await waitFor(() =>
        expect(mockSaveOutside).toHaveBeenCalledWith('entry-1', 'en-1', {
          template_id: 'tpl-1',
          header_values: { platoon: 'B' },
          statistics: { calls: 6, transports: 4, refusals: 1 },
          responses: {
            als: { rating: 3, not_applicable: false, comment: 'IV start' },
            vitals: { rating: 4, not_applicable: false, comment: null },
          },
          closing_comments: null,
          preceptor_name: 'Pat Preceptor',
          submit: true,
        })
      );
      expect(mockSave).not.toHaveBeenCalled();
      expect(mockNavigate).toHaveBeenCalledWith('/training/admin?page=settings&tab=shift-evaluations');
    });
  });
});

describe('ShiftEvaluationPage — keeping the officer’s work', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    currentUserId = 'officer-1';
    params = { shiftId: 'sh1', memberId: 'u2', scopeKey: 'en-1' };
    mockGetForm.mockReset();
    mockGetForm.mockResolvedValue(form());
    mockGetRoster.mockReset();
    mockGetRoster.mockResolvedValue(roster);
    mockSave.mockReset();
    mockSave.mockImplementation((_s: string, _m: string, _k: string, body: { submit: boolean }) =>
      Promise.resolve({
        id: 'ev-1',
        status: body.submit ? 'submitted' : 'draft',
        template: form().template,
        template_id: 'tpl-1',
        updated_at: '2026-10-24T11:00:00Z',
        statistics: {},
        header_values: {},
        responses: {},
        closing_comments: null,
      })
    );
  });

  it('autosaves while the officer keeps working, not only after a pause', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const user = userEvent.setup({ advanceTimers: (ms) => vi.advanceTimersByTime(ms) });
      renderWithRouter(<ShiftEvaluationPage />);
      const transports = await screen.findByLabelText('Number of Transports');

      // An edit every 10 seconds: never a 30-second pause.
      await user.type(transports, '1');
      await vi.advanceTimersByTimeAsync(10_000);
      await user.type(screen.getByLabelText('Number of Refusals'), '1');
      await vi.advanceTimersByTimeAsync(10_000);
      await user.clear(transports);
      await user.type(transports, '2');
      await vi.advanceTimersByTimeAsync(12_000);

      expect(mockSave).toHaveBeenCalledWith('sh1', 'u2', 'en-1', expect.objectContaining({ submit: false }));
    } finally {
      vi.useRealTimers();
    }
  });

  it('saves the draft when the officer leaves the page', async () => {
    const user = userEvent.setup();
    const { unmount } = renderWithRouter(<ShiftEvaluationPage />);

    await user.type(await screen.findByLabelText('Number of Transports'), '3');
    unmount();

    await waitFor(() =>
      expect(mockSave).toHaveBeenCalledWith(
        'sh1',
        'u2',
        'en-1',
        expect.objectContaining({
          submit: false,
          statistics: expect.objectContaining({ transports: 3 }) as unknown,
        })
      )
    );
  });

  it('saves the draft before a sign-out, once', async () => {
    const user = userEvent.setup();
    const { unmount } = renderWithRouter(<ShiftEvaluationPage />);

    await user.type(await screen.findByLabelText('Number of Transports'), '3');
    let saved: boolean | 'stay' = false;
    await act(async () => {
      saved = await saveBeforeSignOut();
    });

    expect(saved).toBe(true);
    expect(mockSave).toHaveBeenCalledWith(
      'sh1',
      'u2',
      'en-1',
      expect.objectContaining({ statistics: expect.objectContaining({ transports: 3 }) as unknown })
    );
    unmount();
    expect(mockSave).toHaveBeenCalledTimes(1);
  });

  it('reports a draft it could not save before a sign-out', async () => {
    const user = userEvent.setup();
    mockSave.mockRejectedValue(new Error('Network Error'));
    renderWithRouter(<ShiftEvaluationPage />);

    await user.type(await screen.findByLabelText('Number of Transports'), '3');
    let saved: boolean | 'stay' = true;
    await act(async () => {
      saved = await saveBeforeSignOut();
    });
    expect(saved).toBe(false);
  });

  it('still sends what was typed while a save was in flight', async () => {
    const user = userEvent.setup();
    let release: () => void = () => undefined;
    mockSave.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = () =>
            resolve({
              id: 'ev-1',
              status: 'draft',
              template: form().template,
              template_id: 'tpl-1',
              updated_at: '2026-10-24T11:00:00Z',
              statistics: {},
              header_values: {},
              responses: {},
              closing_comments: null,
            });
        })
    );
    const { unmount } = renderWithRouter(<ShiftEvaluationPage />);

    await user.type(await screen.findByLabelText('Number of Transports'), '3');
    await user.click(screen.getByRole('button', { name: /Save draft/ }));
    await user.type(screen.getByLabelText('Number of Refusals'), '2');
    release();
    expect(await screen.findByText('Draft saved')).toBeInTheDocument();
    unmount();

    await waitFor(() =>
      expect(mockSave).toHaveBeenLastCalledWith(
        'sh1',
        'u2',
        'en-1',
        expect.objectContaining({
          statistics: expect.objectContaining({ transports: 3, refusals: 2 }) as unknown,
        })
      )
    );
  });

  it('does not show one member’s save on the next member’s page', async () => {
    const user = userEvent.setup();
    let release: () => void = () => undefined;
    mockSave.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = () =>
            resolve({
              id: 'ev-1',
              status: 'draft',
              template: { ...form().template, name: 'Marcus’s form' },
              template_id: 'tpl-1',
              updated_at: '2026-10-24T11:00:00Z',
              statistics: {},
              header_values: {},
              responses: {},
              closing_comments: null,
            });
        })
    );
    const priya = form({
      requirement: { ...requirement, member_id: 'u3', member_name: 'Priya Natarajan', scope_key: 'en-2' },
    });
    const { rerender } = renderWithRouter(<ShiftEvaluationPage />);

    await user.type(await screen.findByLabelText('Number of Transports'), '3');
    await user.click(screen.getByRole('button', { name: /Save draft/ }));
    mockGetForm.mockResolvedValueOnce(priya);
    params = { shiftId: 'sh1', memberId: 'u3', scopeKey: 'en-2' };
    rerender(<ShiftEvaluationPage />);
    expect(await screen.findByRole('heading', { name: 'EMT Shift Evaluation — Priya Natarajan' })).toBeInTheDocument();
    release();

    // Every save, the one in flight and the one leaving Marcus flushes, is
    // Marcus's; none of it reaches Priya's page.
    await waitFor(() => expect(mockSave).toHaveBeenCalled());
    expect(mockSave.mock.calls.every((call) => call[1] === 'u2')).toBe(true);
    expect(screen.getByRole('heading', { name: 'EMT Shift Evaluation — Priya Natarajan' })).toBeInTheDocument();
    expect(screen.queryByText(/Marcus’s form/)).not.toBeInTheDocument();
  });

  // App review B19 pass 8 (SCH2-56): a slower load for the evaluation the
  // officer had left landed after the one they moved to, and painted the
  // first member's form under the second member's address — where a save
  // would have been filed against the second member.
  it('does not paint the evaluation the officer left when its load lands last', async () => {
    let releaseMarcus: () => void = () => undefined;
    mockGetForm.mockReset();
    mockGetForm.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          releaseMarcus = () => resolve(form());
        })
    );
    const priya = form({
      requirement: { ...requirement, member_id: 'u3', member_name: 'Priya Natarajan', scope_key: 'en-2' },
    });
    mockGetForm.mockResolvedValue(priya);
    const { rerender } = renderWithRouter(<ShiftEvaluationPage />);

    params = { shiftId: 'sh1', memberId: 'u3', scopeKey: 'en-2' };
    rerender(<ShiftEvaluationPage />);
    expect(await screen.findByRole('heading', { name: 'EMT Shift Evaluation — Priya Natarajan' })).toBeInTheDocument();

    releaseMarcus();
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(screen.getByRole('heading', { name: 'EMT Shift Evaluation — Priya Natarajan' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'EMT Shift Evaluation — Marcus Bell' })).not.toBeInTheDocument();
  });

  it('closes an opened comment box when the officer switches to another form', async () => {
    const user = userEvent.setup();
    const options = [
      { id: 'tpl-1', name: 'EMT Shift Evaluation' },
      { id: 'tpl-2', name: 'Driver Evaluation' },
    ];
    const first = form({ requirement: { ...requirement, template_options: options } });
    // The second form asks about vital signs too, under the same item key.
    const second = form({
      requirement: { ...requirement, template_options: options },
      template_id: 'tpl-2',
      template: { ...form().template, name: 'Driver Evaluation' },
    });
    mockGetForm.mockReset();
    mockGetForm.mockResolvedValueOnce(first).mockResolvedValueOnce(second);
    renderWithRouter(<ShiftEvaluationPage />);

    await user.click(await screen.findByRole('button', { name: '+ Add comment' }));
    expect(screen.queryByRole('button', { name: '+ Add comment' })).not.toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText('Form'), 'tpl-2');
    expect(await screen.findByRole('heading', { name: 'Driver Evaluation — Marcus Bell' })).toBeInTheDocument();

    // The empty box opened on the first form is not carried onto the second.
    expect(screen.getByRole('button', { name: '+ Add comment' })).toBeInTheDocument();
  });

  it('closes an opened comment box when the officer moves to another crew member', async () => {
    const user = userEvent.setup();
    const priya = form({
      requirement: { ...requirement, member_id: 'u3', member_name: 'Priya Natarajan', scope_key: 'en-2' },
    });
    const { rerender } = renderWithRouter(<ShiftEvaluationPage />);

    await user.click(await screen.findByRole('button', { name: '+ Add comment' }));
    expect(screen.queryByRole('button', { name: '+ Add comment' })).not.toBeInTheDocument();

    mockGetForm.mockResolvedValueOnce(priya);
    params = { shiftId: 'sh1', memberId: 'u3', scopeKey: 'en-2' };
    rerender(<ShiftEvaluationPage />);
    expect(await screen.findByRole('heading', { name: 'EMT Shift Evaluation — Priya Natarajan' })).toBeInTheDocument();

    expect(screen.getByRole('button', { name: '+ Add comment' })).toBeInTheDocument();
  });

  it('keeps the form and the answers when another form fails to open', async () => {
    const user = userEvent.setup();
    const twoForms = form({
      requirement: {
        ...requirement,
        template_options: [
          { id: 'tpl-1', name: 'EMT Shift Evaluation' },
          { id: 'tpl-2', name: 'Driver Evaluation' },
        ],
      },
    });
    mockGetForm.mockReset();
    mockGetForm.mockResolvedValueOnce(twoForms).mockRejectedValueOnce(new Error('offline'));
    renderWithRouter(<ShiftEvaluationPage />);

    await user.type(await screen.findByLabelText('Number of Transports'), '3');
    await user.selectOptions(screen.getByLabelText('Form'), 'tpl-2');
    await user.click(await screen.findByRole('button', { name: 'Switch form' }));

    await waitFor(() => expect(mockToastError).toHaveBeenCalled());
    expect(screen.getByLabelText('Form')).toHaveValue('tpl-1');
    expect(screen.getByLabelText('Number of Transports')).toHaveValue('3');
  });
});
