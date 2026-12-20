import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { PartContent, TemplateDefinition, TemplateItem } from '../../types/evaluations';
import { SelfComparisonPanel } from './SelfComparisonPanel';

const scaleItem = (key: string, label: string): TemplateItem => ({
  key,
  label,
  help_text: null,
  tool: 'labeled_scale',
  levels: [
    { value: 1, label: 'Needs work', anchor: null },
    { value: 2, label: 'Developing', anchor: null },
    { value: 3, label: 'Solid', anchor: null },
    { value: 4, label: 'Strong', anchor: null },
  ],
  allow_na: false,
  weight: 1,
  require_example_for: [],
  checklist_options: [],
  comment: 'none',
  include_in_self_evaluation: true,
  data_block: null,
});

const definition: TemplateDefinition = {
  sections: [
    {
      key: 'core',
      title: 'Core',
      description: null,
      officer_only: false,
      items: [scaleItem('teamwork', 'Teamwork'), scaleItem('safety', 'Safety')],
    },
  ],
  overall_mode: 'none',
  officer_ranks: [],
};

const self: PartContent = { answers: { teamwork: { rating: 4 }, safety: { rating: 3 } } };
const farApart: PartContent = { answers: { teamwork: { rating: 2 }, safety: { rating: 3 } } };
const close: PartContent = { answers: { teamwork: { rating: 3 }, safety: { rating: 3 } } };

describe('SelfComparisonPanel', () => {
  it('shows only the far-apart items while Show only those is ticked', async () => {
    const user = userEvent.setup();
    render(<SelfComparisonPanel definition={definition} self={self} evaluator={farApart} />);

    await user.click(screen.getByRole('checkbox', { name: 'Show only those' }));

    expect(screen.getByText('Teamwork')).toBeInTheDocument();
    expect(screen.queryByText('Safety')).not.toBeInTheDocument();
  });

  it('lists every item again once a rerating leaves nothing far apart', async () => {
    const user = userEvent.setup();
    const { rerender } = render(<SelfComparisonPanel definition={definition} self={self} evaluator={farApart} />);
    await user.click(screen.getByRole('checkbox', { name: 'Show only those' }));

    rerender(<SelfComparisonPanel definition={definition} self={self} evaluator={close} />);

    expect(screen.getByText('No rated item is far apart.')).toBeInTheDocument();
    expect(screen.queryByRole('checkbox', { name: 'Show only those' })).not.toBeInTheDocument();
    expect(screen.getByText('Teamwork')).toBeInTheDocument();
    expect(screen.getByText('Safety')).toBeInTheDocument();
  });
});
