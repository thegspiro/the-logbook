import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { AssignmentActions } from './AssignmentActions';

describe('AssignmentActions', () => {
  it('shows a stored status as words', () => {
    render(
      <AssignmentActions
        assignmentId="a-1"
        effectiveStatus="no_show"
        isCurrentUser={false}
        canAssign={false}
        locked
        onConfirm={vi.fn()}
        onDecline={vi.fn()}
        onRemove={vi.fn()}
        pendingConfirming={false}
        pendingDeclining={false}
        pendingRemoving={false}
      />
    );
    expect(screen.getByText('no show')).toBeInTheDocument();
  });
});
