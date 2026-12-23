/**
 * App review B16 pass 7: an approval step naming a position the department
 * has since deleted showed the first position as chosen, while the stored id
 * was the deleted one. Every save was then refused ("names a position that
 * does not exist"), and picking the option already on screen changed nothing.
 */
import { describe, it, expect, vi } from 'vitest';
import { useState } from 'react';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../../../../test/utils';
import {
  EvaluationStepType,
  EvaluationTemplateKind,
  StepActorKind,
  type TemplateWorkflow,
} from '../../types/evaluations';
import { WorkflowEditor } from './WorkflowEditor';

const workflow: TemplateWorkflow = {
  steps: [
    {
      key: 'approval',
      type: EvaluationStepType.APPROVAL,
      label: 'Approval',
      actor: { kind: StepActorKind.POSITION, position_id: 'deleted-position' },
      due_days: 7,
    },
  ],
  reminder_days_before: 3,
  evaluator_may_proceed_without_self_evaluation: false,
  response_window_days: 14,
};

describe('WorkflowEditor approval steps', () => {
  it('shows no position as chosen when the stored one no longer exists, and lets one be picked', async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    renderWithRouter(
      <WorkflowEditor
        workflow={workflow}
        kind={EvaluationTemplateKind.ANNUAL}
        positions={[{ id: 'captain', name: 'Captain' }]}
        onChange={onChange}
      />
    );

    const select = screen.getByLabelText('Who acts');
    expect(select).toHaveValue('');

    await user.selectOptions(select, 'captain');

    const next = onChange.mock.lastCall?.[0] as TemplateWorkflow | undefined;
    expect(next?.steps[0]?.actor.position_id).toBe('captain');
  });
});

// App review B16 pass 8: an emptied due-days or reminder box snapped back to
// the stored number, so typing a new one appended to it ("7" then "14" read
// 714, and a reminder of "3" then "5" read 35, cut to 30).
describe('WorkflowEditor number boxes while a value is typed', () => {
  function Harness({ onChange }: { onChange: (w: TemplateWorkflow) => void }) {
    const [current, setCurrent] = useState(workflow);
    return (
      <WorkflowEditor
        workflow={current}
        kind={EvaluationTemplateKind.ANNUAL}
        positions={[{ id: 'captain', name: 'Captain' }]}
        onChange={(next) => {
          setCurrent(next);
          onChange(next);
        }}
      />
    );
  }

  it('lets the due days be cleared and retyped', async () => {
    const onChange = vi.fn<(w: TemplateWorkflow) => void>();
    const user = userEvent.setup();
    renderWithRouter(<Harness onChange={onChange} />);

    const due = screen.getByLabelText('Due (days after period ends)');
    await user.clear(due);
    expect(due).toHaveValue(null);

    await user.type(due, '14');
    expect(due).toHaveValue(14);
    expect(onChange.mock.lastCall?.[0].steps[0]?.due_days).toBe(14);
  });

  it('lets the reminder days be cleared and retyped', async () => {
    const onChange = vi.fn<(w: TemplateWorkflow) => void>();
    const user = userEvent.setup();
    renderWithRouter(<Harness onChange={onChange} />);

    const reminder = screen.getByLabelText('Reminder email (days before each deadline)');
    await user.clear(reminder);
    await user.type(reminder, '5');
    expect(reminder).toHaveValue(5);
    expect(onChange.mock.lastCall?.[0].reminder_days_before).toBe(5);
  });

  it('shows the stored due days again when the box is left empty', async () => {
    const user = userEvent.setup();
    renderWithRouter(<Harness onChange={vi.fn()} />);

    const due = screen.getByLabelText('Due (days after period ends)');
    await user.clear(due);
    await user.tab();
    expect(due).toHaveValue(7);
  });
});

// The member is shown the items calibration flagged once the evaluation is
// released to them; only the step itself is kept from them.
describe('WorkflowEditor calibration step', () => {
  it('says what the member sees of calibration', () => {
    renderWithRouter(
      <WorkflowEditor
        workflow={{
          ...workflow,
          steps: [
            {
              key: 'calibration',
              type: EvaluationStepType.CALIBRATION,
              label: 'Calibration',
              actor: { kind: StepActorKind.VIEW_ALL, position_id: null },
              due_days: 7,
            },
          ],
        }}
        kind={EvaluationTemplateKind.ANNUAL}
        positions={[]}
        onChange={vi.fn()}
      />
    );

    expect(
      screen.getByText(/the member sees which items were flagged once the evaluation is released/i)
    ).toBeInTheDocument();
    expect(screen.queryByText('Hidden from member')).not.toBeInTheDocument();
  });
});
