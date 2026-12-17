/**
 * The builder's preview: the unsaved form, filled with sample figures or —
 * for a builder who may read them — a chosen member's, and shown as either
 * the evaluator's form or the member's self-evaluation.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../../../../test/utils';
import type { PreviewOptions, TemplateDefinition, TemplatePreview, TemplateWorkflow } from '../../types/evaluations';

const previewOptions = vi.fn();
const preview = vi.fn();
const previewPdf = vi.fn();
vi.mock('../../services/evaluationsApi', () => ({
  evaluationTemplatesService: {
    previewOptions: (...a: unknown[]) => previewOptions(...a) as unknown,
    preview: (...a: unknown[]) => preview(...a) as unknown,
    previewPdf: (...a: unknown[]) => previewPdf(...a) as unknown,
  },
}));

const saveBlob = vi.fn();
vi.mock('../../../../utils/saveBlob', () => ({
  saveBlob: (...a: unknown[]) => saveBlob(...a) as unknown,
}));

const toastError = vi.fn();
vi.mock('react-hot-toast', () => ({
  default: { error: (...a: unknown[]) => toastError(...a) as unknown },
}));

import { TemplatePreviewPanel } from './TemplatePreviewPanel';

const LEVELS = [1, 2, 3, 4, 5].map((value) => ({ value, label: `Level ${value}`, anchor: `Behavior ${value}` }));

const definition: TemplateDefinition = {
  overall_mode: 'none',
  officer_ranks: ['captain'],
  sections: [
    {
      key: 'core',
      title: 'Core',
      description: null,
      officer_only: false,
      items: [
        {
          key: 'training',
          label: 'Training participation',
          help_text: null,
          tool: 'labeled_scale',
          levels: LEVELS,
          allow_na: false,
          weight: 0,
          require_example_for: [],
          checklist_options: [],
          comment: 'optional',
          include_in_self_evaluation: true,
          data_block: { source: 'training.hours', scoring_rule: null },
        },
        {
          key: 'scene',
          label: 'Scene performance',
          help_text: null,
          tool: 'labeled_scale',
          levels: LEVELS,
          allow_na: false,
          weight: 0,
          require_example_for: [],
          checklist_options: [],
          comment: 'optional',
          include_in_self_evaluation: false,
          data_block: null,
        },
      ],
    },
    {
      key: 'leadership',
      title: 'Leadership',
      description: null,
      officer_only: true,
      items: [],
    },
  ],
};

const workflow: TemplateWorkflow = {
  steps: [
    {
      key: 'ack',
      type: 'member_acknowledgement',
      label: 'Member acknowledgement',
      actor: { kind: 'member', position_id: null },
      due_days: 58,
    },
  ],
  reminder_days_before: 3,
  evaluator_may_proceed_without_self_evaluation: true,
  response_window_days: 30,
};

const panel = (
  <TemplatePreviewPanel
    definition={definition}
    workflow={workflow}
    templateName="Operational Annual"
    templateId="tpl-1"
  />
);

const OPTIONS: PreviewOptions = {
  can_use_member_data: false,
  members: [],
  periods: [
    { id: 'p1', name: '2026 Annual Review', start_date: '2026-01-01', end_date: '2026-12-31', is_closed: false },
  ],
};

function result(overrides: Partial<TemplatePreview> = {}): TemplatePreview {
  return {
    sample: true,
    member_name: null,
    period_name: '2026 Annual Review',
    period_start: '2026-01-01',
    period_end: '2026-12-31',
    coverage_start: null,
    coverage_end: null,
    includes_officer_sections: true,
    sources: [
      {
        key: 'training.hours',
        label: 'Training hours',
        unit: 'hours',
        module: 'training',
        description: '',
        scoreable: true,
      },
    ],
    data: { 'training.hours': { available: true, value: 36 } },
    suggested_scores: { training: 4 },
    overall_levels: [],
    note: 'Sample figures. Choose a member to see real ones.',
    ...overrides,
  };
}

const PDF = new Blob(['%PDF-'], { type: 'application/pdf' });

describe('TemplatePreviewPanel', () => {
  beforeEach(() => {
    previewOptions.mockReset();
    preview.mockReset();
    previewPdf.mockReset();
    saveBlob.mockReset();
    toastError.mockReset();
    previewOptions.mockResolvedValue(OPTIONS);
    preview.mockResolvedValue(result());
    previewPdf.mockResolvedValue(PDF);
  });

  it('shows the unsaved form with sample figures over the latest period', async () => {
    renderWithRouter(panel);

    expect(await screen.findByText('36 h')).toBeInTheDocument();
    expect(screen.getByText('Suggested: Level 4')).toBeInTheDocument();
    expect(screen.queryByText(/the form's rating for/)).not.toBeInTheDocument();
    expect(preview).toHaveBeenCalledWith(definition, '', 'p1', 'tpl-1');
    expect(screen.getByLabelText('Figures from')).toBeDisabled();
    expect(screen.getByText(/needs the View all evaluations permission/)).toBeInTheDocument();
  });

  it('prints the scoring range behind a suggested rating, as the server worded it', async () => {
    preview.mockResolvedValue(result({ suggested_ranges: { training: '24 h to under 40 h' } }));
    renderWithRouter(panel);

    expect(await screen.findByText('Suggested: Level 4')).toBeInTheDocument();
    expect(screen.getByText("the form's rating for 24 h to under 40 h")).toBeInTheDocument();
  });

  it('lists every range of the scoring rule and marks the one the figure fell in', async () => {
    preview.mockResolvedValue(
      result({
        scoring_bands: {
          training: [
            { score: 2, range: 'under 24 h', matched: false },
            { score: 4, range: '24 h to under 40 h', matched: true },
            { score: 5, range: '40 h or more', matched: false },
          ],
        },
      })
    );
    renderWithRouter(panel);

    await screen.findByText('Suggested: Level 4');
    const rows = within(screen.getByRole('list', { name: /^How .* is scored$/ })).getAllByRole('listitem');
    expect(rows.map((row) => row.textContent)).toEqual([
      'Level 2: under 24 h',
      'Level 4: 24 h to under 40 h',
      'Level 5: 40 h or more',
    ]);
    expect(rows.map((row) => row.getAttribute('aria-current'))).toEqual([null, 'true', null]);
  });

  it('measures a chosen member for a builder who may read their figures', async () => {
    previewOptions.mockResolvedValue({
      ...OPTIONS,
      can_use_member_data: true,
      members: [{ id: 'm1', name: 'Pat Member' }],
    });
    const user = userEvent.setup();
    renderWithRouter(panel);
    await screen.findByText('36 h');

    preview.mockResolvedValue(
      result({
        sample: false,
        member_name: 'Pat Member',
        includes_officer_sections: false,
        data: { 'training.hours': { available: true, value: 11.5 } },
        suggested_scores: { training: 2 },
        note: null,
      })
    );
    await user.selectOptions(screen.getByLabelText('Figures from'), 'm1');

    await waitFor(() => expect(preview).toHaveBeenLastCalledWith(definition, 'm1', 'p1', 'tpl-1'));
    expect(await screen.findByText('11.5 h')).toBeInTheDocument();
    expect(screen.getByText(/Pat Member's figures/)).toBeInTheDocument();
    // Not an officer, so the officer-only section is left out and said so.
    expect(screen.queryByText('Leadership')).not.toBeInTheDocument();
    expect(screen.getByText(/One officer-only section is hidden/)).toBeInTheDocument();
  });

  // A goal-review item showed one made-up goal whoever was chosen, so a
  // first-year member's preview asked for a rating their evaluation never will.
  it("rates the chosen member's own earlier goals, or none on their first review", async () => {
    const withGoalReview: TemplateDefinition = {
      ...definition,
      sections: [
        {
          key: 'development',
          title: 'Development',
          description: null,
          officer_only: false,
          items: [
            {
              key: 'last_goals',
              label: "Last year's goals",
              help_text: null,
              tool: 'goal_review',
              levels: [],
              allow_na: false,
              weight: 0,
              require_example_for: [],
              checklist_options: [],
              comment: 'none',
              include_in_self_evaluation: false,
              data_block: null,
            },
          ],
        },
      ],
    };
    previewOptions.mockResolvedValue({
      ...OPTIONS,
      can_use_member_data: true,
      members: [
        { id: 'm1', name: 'Pat Member' },
        { id: 'm2', name: 'Sam Senior' },
      ],
    });
    const user = userEvent.setup();
    renderWithRouter(
      <TemplatePreviewPanel
        definition={withGoalReview}
        workflow={workflow}
        templateName="Operational Annual"
        templateId="tpl-1"
      />
    );

    // Sample figures have no member, so an example shows what is asked.
    expect(await screen.findByText(/Example: the goals the member's previous review set/)).toBeInTheDocument();

    preview.mockResolvedValue(
      result({ sample: false, member_name: 'Pat Member', note: null, goals_under_review: null })
    );
    await user.selectOptions(screen.getByLabelText('Figures from'), 'm1');
    expect(await screen.findByText(/no goals from an earlier review on this form/)).toBeInTheDocument();
    expect(screen.queryByText(/Example: the goals/)).not.toBeInTheDocument();
    expect(screen.queryByRole('radio', { name: 'Met' })).not.toBeInTheDocument();

    preview.mockResolvedValue(
      result({
        sample: false,
        member_name: 'Sam Senior',
        note: null,
        goals_under_review: {
          evaluation_id: 'e-2025',
          period_name: '2025 Annual',
          period_start: '2025-01-01',
          period_end: '2025-12-31',
          goals: [{ key: 'goals:g1', label: 'Goals for the coming year', text: 'Lead two drills.' }],
        },
      })
    );
    await user.selectOptions(screen.getByLabelText('Figures from'), 'm2');
    expect(await screen.findByText('Lead two drills.')).toBeInTheDocument();
    expect(screen.getByText(/Goals set in the review for 2025 Annual/)).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'Met' })).toBeInTheDocument();
  });

  // App review B16 pass 7: switching members quickly let the first member's
  // slower answer land last, so the panel showed their figures under the
  // second member's name in the picker.
  it("shows the chosen member's figures even when an earlier choice answers late", async () => {
    previewOptions.mockResolvedValue({
      ...OPTIONS,
      can_use_member_data: true,
      members: [
        { id: 'm1', name: 'Pat Member' },
        { id: 'm2', name: 'Sam Member' },
      ],
    });
    const user = userEvent.setup();
    renderWithRouter(panel);
    await screen.findByText('36 h');

    let answerPat: (v: TemplatePreview) => void = () => undefined;
    preview
      .mockImplementationOnce(() => new Promise((resolve) => (answerPat = resolve)))
      .mockResolvedValueOnce(
        result({ sample: false, member_name: 'Sam Member', data: { 'training.hours': { available: true, value: 22 } } })
      );
    await user.selectOptions(screen.getByLabelText('Figures from'), 'm1');
    await user.selectOptions(screen.getByLabelText('Figures from'), 'm2');
    expect(await screen.findByText('22 h')).toBeInTheDocument();

    await act(async () =>
      answerPat(
        result({
          sample: false,
          member_name: 'Pat Member',
          data: { 'training.hours': { available: true, value: 11.5 } },
        })
      )
    );

    expect(screen.getByText('22 h')).toBeInTheDocument();
    expect(screen.queryByText('11.5 h')).not.toBeInTheDocument();
  });

  it("shows only the self-evaluation's items, without a suggested rating, as the member", async () => {
    const user = userEvent.setup();
    renderWithRouter(panel);
    await screen.findByText('Scene performance');

    await user.selectOptions(screen.getByLabelText('Show the form as'), 'self_evaluation');

    expect(screen.getByText('Training participation')).toBeInTheDocument();
    expect(screen.queryByText('Scene performance')).not.toBeInTheDocument();
    expect(screen.queryByText(/Suggested:/)).not.toBeInTheDocument();
  });

  it('says what went wrong when the preview fails', async () => {
    preview.mockRejectedValue(new Error('Review period not found.'));
    renderWithRouter(panel);

    expect(await screen.findByText('Review period not found.')).toBeInTheDocument();
  });

  describe('downloading the PDF', () => {
    it('sends the form, workflow and choices on screen, and saves the file under the template name', async () => {
      const user = userEvent.setup();
      renderWithRouter(panel);
      await screen.findByText('36 h');
      await user.selectOptions(screen.getByLabelText('Show the form as'), 'self_evaluation');

      await user.click(screen.getByRole('button', { name: 'Download PDF' }));

      await waitFor(() => expect(saveBlob).toHaveBeenCalledWith(PDF, 'Operational Annual - preview.pdf'));
      expect(previewPdf).toHaveBeenCalledWith({
        definition,
        workflow,
        name: 'Operational Annual',
        part: 'self_evaluation',
        memberId: '',
        periodId: 'p1',
        templateId: 'tpl-1',
      });
      // Sample figures identify nobody, so nothing is asked first.
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    it("asks before a member's figures leave the Logbook, and sends nothing when declined", async () => {
      previewOptions.mockResolvedValue({
        ...OPTIONS,
        can_use_member_data: true,
        members: [{ id: 'm1', name: 'Pat Member' }],
      });
      preview.mockResolvedValue(result({ sample: false, member_name: 'Pat Member', note: null }));
      const user = userEvent.setup();
      renderWithRouter(panel);
      await screen.findByText('36 h');
      await user.selectOptions(screen.getByLabelText('Figures from'), 'm1');
      await screen.findByText(/Pat Member's figures/);

      await user.click(screen.getByRole('button', { name: 'Download PDF' }));
      const dialog = await screen.findByRole('dialog');
      expect(dialog).toHaveTextContent('This PDF will show Pat Member’s figures');
      await user.click(screen.getByRole('button', { name: 'Go back' }));

      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      expect(previewPdf).not.toHaveBeenCalled();

      await user.click(screen.getByRole('button', { name: 'Download PDF' }));
      await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Download PDF' }));

      await waitFor(() => expect(saveBlob).toHaveBeenCalledWith(PDF, 'Operational Annual - preview.pdf'));
      expect(previewPdf).toHaveBeenCalledWith(expect.objectContaining({ memberId: 'm1', part: 'evaluator' }));
    });

    // App review B16 pass 7 (from review): a failed switch from sample
    // figures to a member left the sample preview up, and Download PDF then
    // skipped the confirmation while asking for the member's figures.
    it("never sends a member's figures without asking, when their preview failed", async () => {
      previewOptions.mockResolvedValue({
        ...OPTIONS,
        can_use_member_data: true,
        members: [{ id: 'm1', name: 'Pat Member' }],
      });
      const user = userEvent.setup();
      renderWithRouter(panel);
      await screen.findByText('36 h');

      preview.mockRejectedValue(new Error('Server error'));
      await user.selectOptions(screen.getByLabelText('Figures from'), 'm1');
      expect(await screen.findByText('Server error')).toBeInTheDocument();

      // The sample preview is gone, so there is nothing to download.
      expect(screen.getByRole('button', { name: 'Download PDF' })).toBeDisabled();
      expect(previewPdf).not.toHaveBeenCalled();
      expect(screen.queryByText('36 h')).not.toBeInTheDocument();
    });

    it('says why when the PDF cannot be made, and saves nothing', async () => {
      previewPdf.mockRejectedValue(new Error('Review period not found.'));
      const user = userEvent.setup();
      renderWithRouter(panel);
      await screen.findByText('36 h');

      await user.click(screen.getByRole('button', { name: 'Download PDF' }));

      await waitFor(() => expect(toastError).toHaveBeenCalledWith('Review period not found.'));
      expect(saveBlob).not.toHaveBeenCalled();
    });

    it('offers no PDF of a form with nothing in it', async () => {
      renderWithRouter(
        <TemplatePreviewPanel
          definition={{ ...definition, sections: [] }}
          templateId="tpl-1"
          workflow={workflow}
          templateName="Operational Annual"
        />
      );

      await screen.findByText(/Add a section on the Sections/);
      expect(screen.getByRole('button', { name: 'Download PDF' })).toBeDisabled();
    });
  });
});
