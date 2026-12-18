import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { learningPaths } from '../../pages/learning/learningPaths';
import { useLearningProgressStore } from '../../stores/learningProgressStore';
import DashboardOrientation from './DashboardOrientation';

vi.mock('../../hooks/useEnabledModules', () => ({
  useEnabledModules: () => ({ isModuleOn: () => true, enabledModules: null, isLoading: false }),
}));

let canManageEvents = true;
vi.mock('../../stores/authStore', () => ({
  useAuthStore: (selector?: (state: Record<string, unknown>) => unknown) => {
    const state = { user: { id: 'member-a' }, checkPermission: () => canManageEvents };
    return selector ? selector(state) : state;
  },
}));

const renderPrompt = () =>
  render(
    <MemoryRouter>
      <DashboardOrientation />
    </MemoryRouter>
  );

const completePath = (path: (typeof learningPaths)[number]) => {
  for (const step of path.steps) {
    useLearningProgressStore.getState().setStepComplete(path.id, step.id, true);
  }
};

const completeEverything = () => {
  useLearningProgressStore.getState().loadFor('member-a');
  for (const path of learningPaths) {
    completePath(path);
  }
};

describe('DashboardOrientation', () => {
  beforeEach(() => {
    localStorage.clear();
    canManageEvents = true;
    useLearningProgressStore.setState({ userId: null, completed: {}, promptDismissed: false });
  });

  it('points a brand-new member straight at the first lesson', () => {
    renderPrompt();

    expect(screen.getByText('New here? Start with the basics')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Start' })).toHaveAttribute('href', '/learning/getting-started');
  });

  it('switches to a resume prompt once orientation is under way', () => {
    useLearningProgressStore.getState().loadFor('member-a');
    useLearningProgressStore.getState().setStepComplete('getting-started', 'dashboard', true);

    renderPrompt();

    // The total is read from the lesson data so a new lesson step does not break this test.
    const total = learningPaths.reduce((sum, path) => sum + path.steps.length, 0);
    expect(screen.getByText(`Orientation: 1 of ${total} tasks done`)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Continue' })).toHaveAttribute(
      'href',
      '/learning/getting-started#step-account'
    );
  });

  it('continues at the first task of the next unfinished lesson', () => {
    useLearningProgressStore.getState().loadFor('member-a');
    learningPaths.filter(({ id }) => id === 'getting-started').forEach(completePath);

    renderPrompt();

    expect(screen.getByRole('link', { name: 'Continue' })).toHaveAttribute('href', '/learning/mobile#step-install');
  });

  it('disappears once every task is done', () => {
    completeEverything();

    const { container } = renderPrompt();

    expect(container).toBeEmptyDOMElement();
  });

  it('does not keep orientation open for inaccessible coordinator tasks', () => {
    canManageEvents = false;
    useLearningProgressStore.getState().loadFor('member-a');
    learningPaths.filter((path) => !path.requiredPermissions).forEach(completePath);

    expect(renderPrompt().container).toBeEmptyDOMElement();
  });

  it('stays gone after the member waves it off', async () => {
    const user = userEvent.setup();
    const { container, unmount } = renderPrompt();

    await user.click(screen.getByRole('button', { name: 'Dismiss orientation prompt' }));
    expect(container).toBeEmptyDOMElement();

    unmount();
    expect(renderPrompt().container).toBeEmptyDOMElement();
  });
});
