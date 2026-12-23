/**
 * The evaluations list and the draft dialog: a manager may name the
 * evaluator or leave it to the member's supervisor; a conductor is the
 * evaluator of what they draft and is not offered the choice.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../../../test/utils';
import type { BulkDraftPreview, DraftOptions, EvaluationSummary } from '../types/evaluations';

let granted = new Set<string>(['evaluations.conduct', 'evaluations.manage']);
vi.mock('../../../stores/authStore', () => ({
  useAuthStore: (selector: (s: { checkPermission: (p: string) => boolean }) => unknown) =>
    selector({ checkPermission: (p: string) => granted.has(p) }),
}));

const navigate = vi.fn();
vi.mock('react-router', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-router')>();
  return { ...actual, useNavigate: () => navigate };
});

const list = vi.fn();
const draftOptions = vi.fn();
const create = vi.fn();
const removed = vi.fn();
const bulkPreview = vi.fn();
const bulkDraft = vi.fn();
const attention = vi.fn();
const exportPeriod = vi.fn();
const gradeSpread = vi.fn();
const LEVELS = ['Unsatisfactory', 'Needs improvement', 'Meets expectations', 'Exceeds expectations', 'Outstanding'];
const tally = (counts: number[], other: number) => {
  const full = LEVELS.map((_, i) => counts[i] ?? 0);
  return { counts: full, other, total: full.reduce((sum, n) => sum + n, other) };
};
const exportPeriodPdfs = vi.fn();
const saveBlob = vi.fn();
vi.mock('../../../utils/saveBlob', () => ({ saveBlob: (...a: unknown[]) => saveBlob(...a) as unknown }));
vi.mock('../services/evaluationsApi', () => ({
  evaluationsService: {
    list: (...a: unknown[]) => list(...a) as unknown,
    attention: (...a: unknown[]) => attention(...a) as unknown,
    draftOptions: (...a: unknown[]) => draftOptions(...a) as unknown,
    create: (...a: unknown[]) => create(...a) as unknown,
    removed: (...a: unknown[]) => removed(...a) as unknown,
    bulkPreview: (...a: unknown[]) => bulkPreview(...a) as unknown,
    bulkDraft: (...a: unknown[]) => bulkDraft(...a) as unknown,
    exportPeriod: (...a: unknown[]) => exportPeriod(...a) as unknown,
    gradeSpread: (...a: unknown[]) => gradeSpread(...a) as unknown,
    exportPeriodPdfs: (...a: unknown[]) => exportPeriodPdfs(...a) as unknown,
  },
}));
vi.mock('../../../hooks/useTimezone', () => ({ useTimezone: () => 'UTC' }));

import EvaluationListPage from './EvaluationListPage';

const SUMMARY: EvaluationSummary = {
  id: 'ev1',
  member: { id: 'm1', name: 'Pat Member' },
  evaluator: { id: 'e1', name: 'Jordan Captain' },
  period_id: 'p1',
  period_name: '2026 Annual',
  period_start: '2026-01-01',
  period_end: '2026-12-31',
  template_name: 'Operational Annual',
  kind: 'annual',
  status: 'in_progress',
  current_step: 'Self-evaluation',
  current_step_due: '2027-01-14',
  created_at: null,
};

const OPTIONS: DraftOptions = {
  members: [
    { id: 'm1', name: 'Pat Member' },
    { id: 'e1', name: 'Jordan Captain' },
  ],
  evaluators: [{ id: 'e1', name: 'Jordan Captain' }],
  periods: [{ id: 'p1', name: '2026 Annual', start_date: '2026-01-01', end_date: '2026-12-31' }],
  templates: [
    { id: 't1', name: 'Operational Annual', kind: 'annual' },
    { id: 't2', name: 'Probationary Check-in', kind: 'interim' },
  ],
};

const PREVIEW: BulkDraftPreview = {
  period: { id: 'p1', name: '2026 Annual', start_date: '2026-01-01', end_date: '2026-12-31' },
  kind: 'annual',
  rows: [
    {
      member: { id: 'm1', name: 'Pat Member' },
      template: { id: 't1', name: 'Operational Annual' },
      evaluator: { id: 'e1', name: 'Jordan Captain' },
    },
    { member: { id: 'm2', name: 'Lee Recruit' }, skip_reason: 'Served no full month of the period.' },
    { member: { id: 'm3', name: 'Sam Driver' }, template: { id: 't1', name: 'Operational Annual' }, evaluator: null },
    {
      member: { id: 'm4', name: 'Ash Probie' },
      template: { id: 't1', name: 'Operational Annual' },
      evaluator: { id: 'e1', name: 'Jordan Captain' },
    },
  ],
  evaluators: [
    { id: 'e1', name: 'Jordan Captain' },
    { id: 'e2', name: 'Robin Lieutenant' },
  ],
};

describe('EvaluationListPage', () => {
  beforeEach(() => {
    for (const m of [
      list,
      draftOptions,
      create,
      navigate,
      removed,
      bulkPreview,
      bulkDraft,
      attention,
      exportPeriod,
      saveBlob,
    ])
      m.mockReset();
    attention.mockResolvedValue({ mine: 0, overdue: 0 });
    list.mockResolvedValue([SUMMARY]);
    draftOptions.mockResolvedValue(OPTIONS);
    create.mockResolvedValue({ ...SUMMARY, id: 'new-ev' });
    removed.mockResolvedValue([]);
    bulkPreview.mockResolvedValue(PREVIEW);
    bulkDraft.mockResolvedValue({
      drafted: 1,
      results: [
        { member_id: 'm1', evaluation_id: 'ev9' },
        { member_id: 'm3', error: 'Sam already has an evaluation for 2026 Annual.' },
      ],
    });
    granted = new Set(['evaluations.conduct', 'evaluations.manage']);
  });

  it('lists each evaluation with what it is waiting on', async () => {
    renderWithRouter(<EvaluationListPage />);
    expect(await screen.findByRole('link', { name: 'Pat Member' })).toHaveAttribute('href', '/reports/evaluations/ev1');
    expect(screen.getByText(/Self-evaluation · due/)).toBeInTheDocument();
  });

  it('filters by status', async () => {
    const user = userEvent.setup();
    renderWithRouter(<EvaluationListPage />);
    await screen.findByRole('link', { name: 'Pat Member' });
    await user.selectOptions(screen.getByLabelText('Show'), 'finalized');
    await waitFor(() => expect(list).toHaveBeenLastCalledWith({ status: 'finalized' }));
  });

  it("a manager's draft leaves the evaluator to the server when none is chosen", async () => {
    const user = userEvent.setup();
    renderWithRouter(<EvaluationListPage />);
    await user.click(await screen.findByRole('button', { name: 'New evaluation' }));
    await user.selectOptions(await screen.findByLabelText('Member'), 'm1');
    await user.selectOptions(screen.getByLabelText('Review period'), 'p1');
    expect(screen.getByLabelText('Evaluator')).toHaveValue('');
    const draftButtons = screen.getAllByRole('button', { name: 'Draft evaluation' });
    await user.click(draftButtons[draftButtons.length - 1] as HTMLElement);

    await waitFor(() =>
      expect(create).toHaveBeenCalledWith({
        member_id: 'm1',
        period_id: 'p1',
        evaluator_id: undefined,
        kind: 'annual',
        template_id: undefined,
      })
    );
    expect(navigate).toHaveBeenCalledWith('/reports/evaluations/new-ev');
  });

  it('lets the drafter choose a form of the chosen kind, for a member no form fits', async () => {
    const user = userEvent.setup();
    renderWithRouter(<EvaluationListPage />);
    await user.click(await screen.findByRole('button', { name: 'New evaluation' }));
    await user.selectOptions(await screen.findByLabelText('Member'), 'm1');
    await user.selectOptions(screen.getByLabelText('Review period'), 'p1');
    const form = screen.getByLabelText('Form');
    expect(
      within(form)
        .getAllByRole('option')
        .map((o) => o.textContent)
    ).toEqual(["Matched to the member's class and status", 'Operational Annual']);

    await user.selectOptions(screen.getByLabelText('Kind'), 'interim');
    expect(
      within(form)
        .getAllByRole('option')
        .map((o) => o.textContent)
    ).toEqual(["Matched to the member's class and status", 'Probationary Check-in']);
    await user.selectOptions(form, 't2');
    const draftButtons = screen.getAllByRole('button', { name: 'Draft evaluation' });
    await user.click(draftButtons[draftButtons.length - 1] as HTMLElement);

    await waitFor(() =>
      expect(create).toHaveBeenCalledWith({
        member_id: 'm1',
        period_id: 'p1',
        evaluator_id: undefined,
        kind: 'interim',
        template_id: 't2',
      })
    );
  });

  it('does not offer a conductor the choice of evaluator', async () => {
    granted = new Set(['evaluations.conduct']);
    const user = userEvent.setup();
    renderWithRouter(<EvaluationListPage />);
    await user.click(await screen.findByRole('button', { name: 'New evaluation' }));
    await screen.findByLabelText('Member');
    expect(screen.queryByLabelText('Evaluator')).not.toBeInTheDocument();
    expect(screen.getByText(/You will be the evaluator/)).toBeInTheDocument();
  });

  it('drafts a whole period: previews, lets the manager untick and assign, then reports each one', async () => {
    const user = userEvent.setup();
    renderWithRouter(<EvaluationListPage />);
    await user.click(await screen.findByRole('button', { name: 'Draft a review period' }));
    await user.selectOptions(await screen.findByLabelText('Review period'), 'p1');
    await user.click(screen.getByRole('button', { name: 'Preview members' }));

    expect(await screen.findByText('Served no full month of the period.')).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: /Lee Recruit/ })).toBeDisabled();
    // Sam has no evaluator by default, so nothing drafts until one is chosen.
    expect(screen.getByRole('button', { name: 'Draft 3 evaluations' })).toBeDisabled();
    // Said beside the button, not at the foot of the list where it scrolls away.
    expect(screen.getByRole('button', { name: 'Draft 3 evaluations' })).toHaveAccessibleDescription(
      'Choose an evaluator for each ticked member who has none, or untick them.'
    );
    await user.selectOptions(screen.getByLabelText('Evaluator for Sam Driver'), 'e2');
    await user.click(screen.getByRole('checkbox', { name: /Ash Probie/ }));
    await user.click(screen.getByRole('button', { name: 'Draft 2 evaluations' }));

    await waitFor(() =>
      expect(bulkDraft).toHaveBeenCalledWith('p1', 'annual', [
        { member_id: 'm1', evaluator_id: 'e1' },
        { member_id: 'm3', evaluator_id: 'e2' },
      ])
    );
    // A check-in opens with the evaluator alone, so it names nobody it did not write to.
    expect(
      await screen.findByText('Drafted 1 evaluation. Everyone whose part is open now has been emailed.')
    ).toBeInTheDocument();
    expect(screen.getByText('Sam Driver: Sam already has an evaluation for 2026 Annual.')).toBeInTheDocument();
    expect(list).toHaveBeenCalledTimes(2);
  });

  it('says nobody was emailed when nothing could be drafted', async () => {
    bulkDraft.mockResolvedValue({
      drafted: 0,
      results: [{ member_id: 'm1', error: 'Pat already has an evaluation for 2026 Annual.' }],
    });
    const user = userEvent.setup();
    renderWithRouter(<EvaluationListPage />);
    await user.click(await screen.findByRole('button', { name: 'Draft a review period' }));
    await user.selectOptions(await screen.findByLabelText('Review period'), 'p1');
    await user.click(screen.getByRole('button', { name: 'Preview members' }));
    await user.selectOptions(await screen.findByLabelText('Evaluator for Sam Driver'), 'e2');
    await user.click(screen.getByRole('button', { name: 'Draft 3 evaluations' }));

    expect(await screen.findByText('No evaluations were drafted.')).toBeInTheDocument();
    expect(screen.queryByText(/emailed/)).not.toBeInTheDocument();
  });

  it('offers drafting a period only to a manager', async () => {
    granted = new Set(['evaluations.conduct']);
    renderWithRouter(<EvaluationListPage />);
    await screen.findByRole('link', { name: 'Pat Member' });
    expect(screen.queryByRole('button', { name: 'Draft a review period' })).not.toBeInTheDocument();
    expect(removed).not.toHaveBeenCalled();
  });

  it('lists deleted evaluations with their reasons for those who may see them', async () => {
    removed.mockResolvedValue([
      {
        id: 'd1',
        member: { id: 'm1', name: 'Pat Member' },
        period_name: '2025 Annual',
        period_start: '2025-01-01',
        period_end: '2025-12-31',
        template_name: 'Operational Annual',
        evaluator_name: null,
        was_finalized: false,
        reason: 'Drafted twice.',
        deleted_by_name: 'Chief Reyes',
        deleted_at: '2026-02-01T15:00:00Z',
      },
    ]);
    renderWithRouter(<EvaluationListPage />);
    expect(await screen.findByRole('heading', { name: 'Deleted evaluations' })).toBeInTheDocument();
    expect(screen.getByText('Drafted twice.')).toBeInTheDocument();
    expect(screen.getByText(/Pat Member · 2025 Annual/)).toBeInTheDocument();
  });

  describe('period results', () => {
    const DONE: EvaluationSummary = {
      ...SUMMARY,
      id: 'ev2',
      member: { id: 'm2', name: 'Lee Recruit' },
      status: 'finalized',
      current_step: null,
      current_step_due: null,
      overall_grade: 'Meets expectations',
    };
    const DONE_TOO: EvaluationSummary = { ...DONE, id: 'ev3', member: { id: 'm3', name: 'Sam Driver' } };
    const ELSEWHERE: EvaluationSummary = {
      ...DONE,
      id: 'ev4',
      member: { id: 'm4', name: 'Ash Probie' },
      period_id: 'p0',
      period_name: '2025 Annual',
      overall_grade: 'Outstanding',
    };

    beforeEach(() => {
      list.mockReset();
      list.mockResolvedValue([SUMMARY, DONE, DONE_TOO, ELSEWHERE]);
      exportPeriod.mockResolvedValue(new Blob(['csv']));
      // No grades by evaluator unless a test sends some.
      gradeSpread.mockReset();
      gradeSpread.mockResolvedValue({ levels: LEVELS, evaluators: [], department: tally([], 0) });
      exportPeriodPdfs.mockReset();
      exportPeriodPdfs.mockResolvedValue(new Blob(['zip']));
    });

    it('shows view_all the grade column, the period counts and the export', async () => {
      granted = new Set(['evaluations.view_all']);
      const user = userEvent.setup();
      renderWithRouter(<EvaluationListPage />);
      await screen.findByRole('link', { name: 'Pat Member' });
      expect(screen.getByRole('columnheader', { name: 'Overall grade' })).toBeInTheDocument();

      await user.selectOptions(screen.getByLabelText('Period'), 'p1');

      expect(screen.queryByRole('link', { name: 'Ash Probie' })).not.toBeInTheDocument();
      const results = screen.getByRole('region', { name: 'Period results' });
      expect(within(results).getByText('2 of 3 complete')).toBeInTheDocument();
      expect(
        within(results)
          .getAllByRole('term')
          .map((t) => t.textContent)
      ).toEqual(['Meets expectations']);
      expect(
        within(results)
          .getAllByRole('definition')
          .map((d) => d.textContent)
      ).toEqual(['2']);
      await user.click(within(results).getByRole('button', { name: 'Export CSV' }));
      await waitFor(() => expect(exportPeriod).toHaveBeenCalledWith('p1'));
      expect(saveBlob).toHaveBeenCalledWith(expect.any(Blob), 'evaluation-results.csv');
    });

    it('drops a chosen period that the Show filter leaves nothing in', async () => {
      granted = new Set(['evaluations.view_all']);
      list.mockImplementation(({ status }: { status?: string }) =>
        Promise.resolve(status === 'finalized' ? [ELSEWHERE] : [SUMMARY, DONE, DONE_TOO, ELSEWHERE])
      );
      const user = userEvent.setup();
      renderWithRouter(<EvaluationListPage />);
      await screen.findByRole('link', { name: 'Pat Member' });
      await user.selectOptions(screen.getByLabelText('Period'), 'p1');
      expect(screen.queryByRole('link', { name: 'Ash Probie' })).not.toBeInTheDocument();

      await user.selectOptions(screen.getByLabelText('Show'), 'finalized');

      expect(await screen.findByRole('link', { name: 'Ash Probie' })).toBeInTheDocument();
      expect(screen.getByLabelText('Period')).toHaveValue('');
    });

    it("shows view_all each evaluator's grades beside the department's", async () => {
      granted = new Set(['evaluations.view_all']);
      gradeSpread.mockResolvedValue({
        levels: LEVELS,
        evaluators: [
          { evaluator_id: 'e1', name: 'Jordan Captain', ...tally([0, 0, 0, 3, 0], 0) },
          { evaluator_id: 'e2', name: 'Sam Lieutenant', ...tally([0, 1, 2, 0, 0], 1) },
        ],
        department: tally([0, 1, 2, 3, 0], 1),
      });
      const user = userEvent.setup();
      renderWithRouter(<EvaluationListPage />);
      await screen.findByRole('link', { name: 'Pat Member' });

      await user.selectOptions(screen.getByLabelText('Period'), 'p1');

      expect(gradeSpread).toHaveBeenCalledWith('p1');
      const results = screen.getByRole('region', { name: 'Period results' });
      await within(results).findByText('Whole department');
      const rows = within(results).getAllByRole('listitem');
      const row = (name: string) => rows.find((item) => within(item).queryByText(name) !== null);
      expect(row('Whole department')).toHaveTextContent('Exceeds expectations3');
      expect(row('Whole department')).toHaveTextContent('Not on the five grades1');
      expect(row('Jordan Captain')).toHaveTextContent('Exceeds expectations3');
      expect(row('Sam Lieutenant')).toHaveTextContent('Meets expectations2');
    });

    it("downloads the period's signed PDFs for view_all", async () => {
      granted = new Set(['evaluations.view_all']);
      const user = userEvent.setup();
      renderWithRouter(<EvaluationListPage />);
      await screen.findByRole('link', { name: 'Pat Member' });
      await user.selectOptions(screen.getByLabelText('Period'), 'p1');

      const results = screen.getByRole('region', { name: 'Period results' });
      await user.click(within(results).getByRole('button', { name: 'Download signed PDFs' }));

      await waitFor(() => expect(exportPeriodPdfs).toHaveBeenCalledWith('p1', ''));
      expect(saveBlob).toHaveBeenCalledWith(expect.any(Blob), 'evaluation-pdfs.zip');
    });

    // Owner decision 2026-12-16: the zip holds what Show leaves on the list.
    it('sends the Show filter with the signed-PDF request', async () => {
      granted = new Set(['evaluations.view_all']);
      const user = userEvent.setup();
      renderWithRouter(<EvaluationListPage />);
      await screen.findByRole('link', { name: 'Pat Member' });
      await user.selectOptions(screen.getByLabelText('Show'), 'finalized');
      await user.selectOptions(await screen.findByLabelText('Period'), 'p1');

      const results = await screen.findByRole('region', { name: 'Period results' });
      await user.click(within(results).getByRole('button', { name: 'Download signed PDFs' }));

      await waitFor(() => expect(exportPeriodPdfs).toHaveBeenCalledWith('p1', 'finalized'));
    });

    it('shows no grades or export without view_all', async () => {
      granted = new Set(['evaluations.conduct', 'evaluations.manage']);
      const user = userEvent.setup();
      renderWithRouter(<EvaluationListPage />);
      await screen.findByRole('link', { name: 'Pat Member' });
      await user.selectOptions(screen.getByLabelText('Period'), 'p1');

      expect(screen.queryByRole('columnheader', { name: 'Overall grade' })).not.toBeInTheDocument();
      expect(screen.queryByRole('region', { name: 'Period results' })).not.toBeInTheDocument();
    });
  });

  // App review B16 pass 8 (open since pass 6): the list had no stale-response
  // guard, and a failed reload left another filter's rows under the new one.
  describe('when a load answers late or fails', () => {
    const FINAL: EvaluationSummary = {
      ...SUMMARY,
      id: 'ev3',
      member: { id: 'm3', name: 'Sam Driver' },
      status: 'finalized',
      current_step: null,
      current_step_due: null,
    };

    it('shows the newest filter when an earlier load answers after it', async () => {
      let answerFirst: (rows: EvaluationSummary[]) => void = () => undefined;
      list.mockReturnValueOnce(
        new Promise<EvaluationSummary[]>((resolve) => {
          answerFirst = resolve;
        })
      );
      list.mockResolvedValueOnce([FINAL]);
      const user = userEvent.setup();
      renderWithRouter(<EvaluationListPage />);

      await user.selectOptions(screen.getByLabelText('Show'), 'finalized');
      expect(await screen.findByRole('link', { name: 'Sam Driver' })).toBeInTheDocument();

      await act(async () => {
        answerFirst([SUMMARY]);
        await Promise.resolve();
      });
      expect(screen.queryByRole('link', { name: 'Pat Member' })).not.toBeInTheDocument();
      expect(screen.getByRole('link', { name: 'Sam Driver' })).toBeInTheDocument();
    });

    it("announces a failed reload and does not show the earlier filter's rows under the new one", async () => {
      list.mockResolvedValueOnce([SUMMARY]);
      list.mockRejectedValueOnce(new Error('Server unavailable'));
      const user = userEvent.setup();
      renderWithRouter(<EvaluationListPage />);
      await screen.findByRole('link', { name: 'Pat Member' });

      await user.selectOptions(screen.getByLabelText('Show'), 'finalized');

      expect(await screen.findByRole('alert')).toHaveTextContent('Server unavailable');
      expect(screen.queryByRole('link', { name: 'Pat Member' })).not.toBeInTheDocument();
      expect(screen.queryByText('No evaluations')).not.toBeInTheDocument();
    });

    it('announces a failed load of the deleted evaluations', async () => {
      removed.mockRejectedValue(new Error('Deletion records unavailable'));
      renderWithRouter(<EvaluationListPage />);

      expect(await screen.findByRole('alert')).toHaveTextContent('Deletion records unavailable');
      expect(screen.getByRole('link', { name: 'Pat Member' })).toBeInTheDocument();
    });
  });
});
