/**
 * App review B16 pass 7: an approval step naming a position the department
 * has since deleted showed the first position as chosen, while the stored id
 * was the deleted one. Every save was then refused ("names a position that
 * does not exist"), and picking the option already on screen changed nothing.
 */
import { describe, it, expect, vi } from 'vitest';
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
