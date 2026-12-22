/**
 * The builder's controls for a form graded by section: a weight per
 * section, item weights read as shares of their section, the running totals
 * publishing checks, and the grade ranges.
 */
import { describe, it, expect, vi } from 'vitest';
import { useState } from 'react';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../../../../test/utils';
import type { TemplateDefinition } from '../../types/evaluations';
import { SectionsEditor } from './SectionsEditor';

const LEVELS = [1, 2, 3, 4, 5].map((value) => ({ value, label: `L${value}`, anchor: `A${value}` }));

const definition: TemplateDefinition = {
  overall_mode: 'sectioned',
  officer_ranks: [],
  sections: [
    {
      key: 'ops',
      title: 'Operations',
      description: null,
      officer_only: false,
      weight: 60,
      items: [
        {
          key: 'scene',
          label: 'Scene performance',
          help_text: null,
          tool: 'labeled_scale',
          levels: LEVELS,
          allow_na: false,
          weight: 70,
          require_example_for: [],
          checklist_options: [],
          comment: 'optional',
          include_in_self_evaluation: true,
          data_block: null,
        },
      ],
    },
  ],
};

function Harness({ onChange }: { onChange: (d: TemplateDefinition) => void }) {
  const [current, setCurrent] = useState(definition);
  return (
    <SectionsEditor
      definition={current}
      dataSources={[]}
      ranks={[]}
      onChange={(next) => {
        setCurrent(next);
        onChange(next);
      }}
    />
  );
}

describe('SectionsEditor, graded by section', () => {
  it('shows the section weight and the totals that must reach 100% to publish', () => {
    renderWithRouter(<Harness onChange={vi.fn()} />);

    expect(screen.getByLabelText('Section weight in overall (%)')).toHaveValue(60);
    expect(screen.getByLabelText('Weight in section (%)')).toHaveValue(70);
    expect(
      screen.getByText('Item weights in this section add up to 70% — they must total 100% to publish.')
    ).toBeInTheDocument();
    expect(screen.getByText('Section weights add up to 60% — they must total 100% to publish.')).toBeInTheDocument();
  });

  it('edits a section weight and the lowest score for a grade', async () => {
    const changed = vi.fn<(d: TemplateDefinition) => void>();
    const user = userEvent.setup();
    renderWithRouter(<Harness onChange={changed} />);

    const weight = screen.getByLabelText('Section weight in overall (%)');
    await user.clear(weight);
    await user.type(weight, '100');
    expect(changed).toHaveBeenLastCalledWith(
      expect.objectContaining({ sections: [expect.objectContaining({ weight: 100 })] })
    );

    const outstanding = screen.getByLabelText('Outstanding from');
    expect(outstanding).toHaveValue(4.5);
    await user.clear(outstanding);
    await user.type(outstanding, '4.8');
    const last = changed.mock.lastCall?.[0];
    expect(last?.grade_bands?.find((band) => band.level === 5)?.min).toBe(4.8);
    expect(screen.getByText('Unsatisfactory below that')).toBeInTheDocument();
  });

  it('offers grading by section among the overall settings', () => {
    renderWithRouter(<Harness onChange={vi.fn()} />);
    expect(screen.getByLabelText('Overall rating')).toHaveValue('sectioned');
    expect(screen.getByRole('option', { name: 'Graded by section' })).toBeInTheDocument();
  });
});

// App review B16 pass 7: a rank deleted after the form named it had no
// checkbox, so it could not be removed, and every save was refused with
// "These ranks are not defined in your department".
describe('SectionsEditor officer ranks', () => {
  it('lists a rank that no longer exists, so it can be removed', async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    renderWithRouter(
      <SectionsEditor
        definition={{ ...definition, officer_ranks: ['captain', 'retired_rank'] }}
        dataSources={[]}
        ranks={[{ rank_code: 'captain', display_name: 'Captain', is_active: true }]}
        onChange={onChange}
      />
    );

    const gone = screen.getByRole('checkbox', { name: /retired_rank \(no longer defined\)/ });
    expect(gone).toBeChecked();
    await user.click(gone);

    const next = onChange.mock.lastCall?.[0] as TemplateDefinition | undefined;
    expect(next?.officer_ranks).toEqual(['captain']);
  });
});

// App review B16 pass 8: an emptied section weight became 0 at once.
describe('SectionsEditor section weight while a value is typed', () => {
  it('leaves an emptied weight empty until a number is typed', async () => {
    const changed = vi.fn<(d: TemplateDefinition) => void>();
    const user = userEvent.setup();
    renderWithRouter(<Harness onChange={changed} />);

    const weight = screen.getByLabelText('Section weight in overall (%)');
    await user.clear(weight);
    expect(weight).toHaveValue(null);
    expect(changed).not.toHaveBeenCalled();

    await user.type(weight, '40');
    expect(changed.mock.lastCall?.[0].sections[0]?.weight).toBe(40);
  });
});

// App review B16 pass 8: removing a section with items asked first, but
// removing an item — its levels, wording and scoring rule — did not.
describe('SectionsEditor removing an item', () => {
  it('asks first, and keeps the item when the answer is no', async () => {
    const changed = vi.fn<(d: TemplateDefinition) => void>();
    const user = userEvent.setup();
    renderWithRouter(<Harness onChange={changed} />);

    await user.click(screen.getByRole('button', { name: 'Remove Scene performance' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('Scene performance');
    await user.click(within(dialog).getByRole('button', { name: 'Keep it' }));

    expect(changed).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Remove Scene performance' })).toBeInTheDocument();
  });

  it('removes the item once confirmed', async () => {
    const changed = vi.fn<(d: TemplateDefinition) => void>();
    const user = userEvent.setup();
    renderWithRouter(<Harness onChange={changed} />);

    await user.click(screen.getByRole('button', { name: 'Remove Scene performance' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Remove item' }));

    await waitFor(() => expect(changed.mock.lastCall?.[0].sections[0]?.items).toEqual([]));
  });
});

describe('SectionsEditor section weight', () => {
  it('stores a typed decimal as a whole number, which is all the backend accepts', async () => {
    const changed = vi.fn<(d: TemplateDefinition) => void>();
    const user = userEvent.setup();
    renderWithRouter(<Harness onChange={changed} />);

    const weight = screen.getByLabelText('Section weight in overall (%)');
    await user.clear(weight);
    await user.type(weight, '33.4');

    expect(changed.mock.lastCall?.[0].sections[0]?.weight).toBe(33);
  });
});
