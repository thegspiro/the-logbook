/**
 * The item editor must never leave a draft in a shape the backend refuses,
 * and must not fight the user while they type.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { ItemEditor } from './ItemEditor';
import type { EvaluationDataSource, TemplateItem } from '../../types/evaluations';
import { newItem, withTool } from '../../utils/evaluationTemplate';

const changes = vi.fn();

/** Holds the item in state, as the sections editor does. */
function Harness({ initial, sources = [] }: { initial: TemplateItem; sources?: EvaluationDataSource[] }) {
  const [item, setItem] = useState(initial);
  return (
    <ItemEditor
      item={item}
      index={0}
      count={1}
      dataSources={sources}
      onChange={(next) => {
        changes(next);
        setItem(next);
      }}
      onRemove={() => undefined}
      onMove={() => undefined}
    />
  );
}

const lastChange = (): TemplateItem => changes.mock.calls[changes.mock.calls.length - 1]?.[0] as TemplateItem;

describe('ItemEditor', () => {
  beforeEach(() => {
    changes.mockReset();
  });

  it('drops the scoring rule when removing the top level leaves it no bands', async () => {
    const item: TemplateItem = {
      ...newItem('Training', []),
      data_block: {
        source: 'training.hours',
        scoring_rule: { bands: [{ min: 0, max: null, score: 5 }] },
      },
    };
    const user = userEvent.setup();
    render(<Harness initial={item} />);

    await user.click(screen.getByRole('button', { name: /remove top level/i }));

    expect(lastChange().levels).toHaveLength(4);
    expect(lastChange().data_block).toEqual({ source: 'training.hours', scoring_rule: null });
  });

  it('lets the user type several checklist options, spaces and all', async () => {
    const user = userEvent.setup();
    render(<Harness initial={withTool(newItem('Gear', []), 'checklist')} />);

    const box = screen.getByLabelText(/checklist options/i);
    await user.type(box, 'SCBA check{Enter}Radio  check{Enter}');

    expect(box).toHaveValue('SCBA check\nRadio  check\n');
    expect(lastChange().checklist_options).toEqual(['SCBA check', 'Radio  check']);
  });

  it('offers the data sources grouped by module', () => {
    const sources: EvaluationDataSource[] = [
      {
        key: 'training.hours',
        label: 'Training hours',
        unit: 'hours',
        module: 'training',
        description: '',
        scoreable: true,
      },
      {
        key: 'shifts.count',
        label: 'Shifts worked',
        unit: 'count',
        module: 'scheduling',
        description: '',
        scoreable: true,
      },
    ];
    render(<Harness initial={newItem('Training', [])} sources={sources} />);

    const select = screen.getByLabelText(/data shown with this item/i);
    const groups = within(select)
      .getAllByRole('group')
      .map((g) => [
        g.getAttribute('label'),
        within(g)
          .getAllByRole('option')
          .map((o) => o.textContent),
      ]);
    expect(groups).toEqual([
      ['Training', ['Training hours']],
      ['Shifts', ['Shifts worked']],
    ]);
  });

  it('says which values a scoring rule leaves without a suggestion', () => {
    const sources: EvaluationDataSource[] = [
      {
        key: 'training.hours',
        label: 'Training hours',
        unit: 'hours',
        module: 'training',
        description: '',
        scoreable: true,
      },
    ];
    const item: TemplateItem = {
      ...newItem('Training', []),
      data_block: {
        source: 'training.hours',
        scoring_rule: {
          bands: [
            { min: 0, max: 10, score: 2 },
            { min: 20, max: null, score: 4 },
          ],
        },
      },
    };
    render(<Harness initial={item} sources={sources} />);

    expect(screen.getByRole('status')).toHaveTextContent('No rating is suggested for values from 10 up to 20.');
  });

  it('says nothing when the bands cover every value', () => {
    const sources: EvaluationDataSource[] = [
      {
        key: 'training.hours',
        label: 'Training hours',
        unit: 'hours',
        module: 'training',
        description: '',
        scoreable: true,
      },
    ];
    const item: TemplateItem = {
      ...newItem('Training', []),
      data_block: {
        source: 'training.hours',
        scoring_rule: {
          bands: [
            { min: 0, max: 10, score: 2 },
            { min: 10, max: null, score: 4 },
          ],
        },
      },
    };
    render(<Harness initial={item} sources={sources} />);

    expect(screen.queryByText(/no rating is suggested/i)).not.toBeInTheDocument();
  });

  it('marks a source the department has turned off, and says why once chosen', () => {
    const sources: EvaluationDataSource[] = [
      {
        key: 'calls.response_pct',
        label: 'Call response rate',
        unit: 'percent',
        module: 'calls',
        description: 'Calls responded to out of all department calls.',
        scoreable: true,
        unavailable_reason: 'Call tracking is turned off.',
      },
      {
        key: 'training.hours',
        label: 'Training hours',
        unit: 'hours',
        module: 'training',
        description: '',
        scoreable: true,
        unavailable_reason: null,
      },
    ];
    const item: TemplateItem = {
      ...newItem('Calls', []),
      data_block: { source: 'calls.response_pct', scoring_rule: null },
    };
    render(<Harness initial={item} sources={sources} />);

    expect(screen.getByRole('option', { name: 'Call response rate (turned off)' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Training hours' })).toBeInTheDocument();
    expect(screen.getByText(/call tracking is turned off\. until it is turned on/i)).toBeInTheDocument();
  });

  it('switching to a goal review clears figures and N/A, and offers neither', async () => {
    const item: TemplateItem = {
      ...newItem('Attendance', []),
      allow_na: true,
      data_block: { source: 'training.hours', scoring_rule: null },
    };
    const user = userEvent.setup();
    render(<Harness initial={item} />);

    await user.selectOptions(screen.getByLabelText('Evaluation tool'), 'goal_review');

    expect(lastChange()).toMatchObject({ tool: 'goal_review', allow_na: false, data_block: null, weight: 0 });
    expect(screen.queryByLabelText('Data shown with this item')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Comment box')).not.toBeInTheDocument();
    expect(screen.getByText(/does not count toward any grade/)).toBeInTheDocument();
  });
});

// App review B16 pass 8: the weight and a band's "From" turned an emptied box
// into 0 at once, so a value could not be cleared and typed again without the
// 0 appearing under the cursor.
describe('ItemEditor number boxes while a value is typed', () => {
  const hours: EvaluationDataSource = {
    key: 'training.hours',
    label: 'Training hours',
    unit: 'hours',
    module: 'training',
    description: '',
    scoreable: true,
  };

  beforeEach(() => {
    changes.mockReset();
  });

  it('leaves an emptied weight empty, keeps the stored weight, and takes the number typed next', async () => {
    const user = userEvent.setup();
    render(<Harness initial={{ ...newItem('Training', []), weight: 40 }} />);

    const weight = screen.getByLabelText('Weight in overall (%)');
    await user.clear(weight);
    expect(weight).toHaveValue(null);
    expect(changes).not.toHaveBeenCalled();

    await user.type(weight, '25');
    expect(weight).toHaveValue(25);
    expect(lastChange().weight).toBe(25);
  });

  it('shows the stored weight again when the box is left empty', async () => {
    const user = userEvent.setup();
    render(<Harness initial={{ ...newItem('Training', []), weight: 40 }} />);

    const weight = screen.getByLabelText('Weight in overall (%)');
    await user.clear(weight);
    await user.tab();
    expect(weight).toHaveValue(40);
  });

  it('leaves an emptied band "From" empty until a number is typed', async () => {
    const item: TemplateItem = {
      ...newItem('Training', []),
      data_block: { source: 'training.hours', scoring_rule: { bands: [{ min: 10, max: null, score: 4 }] } },
    };
    const user = userEvent.setup();
    render(<Harness initial={item} sources={[hours]} />);

    const from = screen.getByLabelText('Band 1 from');
    await user.clear(from);
    expect(from).toHaveValue(null);

    await user.type(from, '12');
    expect(lastChange().data_block?.scoring_rule?.bands[0]?.min).toBe(12);
  });
});

// The backend stores a weight as a whole number and refuses anything else, so
// a typed decimal must not reach the draft.
describe('ItemEditor settings the backend would refuse or ignore', () => {
  beforeEach(() => {
    changes.mockReset();
  });

  it('stores a typed decimal weight as a whole number', async () => {
    const user = userEvent.setup();
    render(<Harness initial={{ ...newItem('Training', []), weight: 40 }} />);

    const weight = screen.getByLabelText('Weight in overall (%)');
    await user.clear(weight);
    await user.type(weight, '12.6');

    expect(lastChange().weight).toBe(13);
  });

  // Rounding 12.6 to 13 must not rewrite the box mid-number: the next digit
  // would then be appended to 13 and read 137, stored as 100.
  it('lets a decimal be typed to the end before showing the whole number', async () => {
    const user = userEvent.setup();
    render(<Harness initial={{ ...newItem('Training', []), weight: 40 }} />);

    const weight = screen.getByLabelText('Weight in overall (%)');
    await user.clear(weight);
    await user.type(weight, '12.67');
    expect(lastChange().weight).toBe(13);

    await user.tab();
    expect(weight).toHaveValue(13);
  });

  it('offers no comment setting on a written answer, which has no comment box', () => {
    render(<Harness initial={withTool(newItem('Summary', []), 'narrative')} />);

    expect(screen.queryByLabelText('Comment box')).not.toBeInTheDocument();
  });

  it('names the comment setting for both parts that fill it in', () => {
    render(<Harness initial={newItem('Training', [])} />);

    expect(screen.getByLabelText('Comment box')).toBeInTheDocument();
  });
});
