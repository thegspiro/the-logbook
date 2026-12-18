import { beforeEach, describe, expect, it } from 'vitest';

import { useLearningProgressStore } from './learningProgressStore';

const reset = () => useLearningProgressStore.setState({ userId: null, completed: {}, promptDismissed: false });

describe('learningProgressStore', () => {
  beforeEach(() => {
    localStorage.clear();
    reset();
  });

  it('keeps one member’s progress out of another member’s view', () => {
    // The v1 bug: a shared station browser wrote every member's checkmarks to
    // the same key, so whoever signed in next saw — and overwrote — them.
    const store = useLearningProgressStore.getState();

    store.loadFor('member-a');
    useLearningProgressStore.getState().setStepComplete('getting-started', 'dashboard', true);

    useLearningProgressStore.getState().loadFor('member-b');
    expect(useLearningProgressStore.getState().completed).toEqual({});

    useLearningProgressStore.getState().setStepComplete('mobile', 'install', true);
    useLearningProgressStore.getState().loadFor('member-a');
    expect(useLearningProgressStore.getState().completed).toEqual({ 'getting-started.dashboard': true });
  });

  it('persists progress across a reload for the same member', () => {
    useLearningProgressStore.getState().loadFor('member-a');
    useLearningProgressStore.getState().setStepComplete('getting-started', 'account', true);

    reset();
    useLearningProgressStore.getState().loadFor('member-a');

    expect(useLearningProgressStore.getState().completed).toEqual({ 'getting-started.account': true });
  });

  it('discards the unattributable v1 payload instead of adopting it', () => {
    localStorage.setItem('logbook.learning-progress.v1', JSON.stringify({ 'getting-started.dashboard': true }));

    useLearningProgressStore.getState().loadFor('member-a');

    expect(useLearningProgressStore.getState().completed).toEqual({});
    expect(localStorage.getItem('logbook.learning-progress.v1')).toBeNull();
  });

  it('ignores a stored value that is not a map of booleans', () => {
    localStorage.setItem('logbook.learning-progress.v2.member-a', '["nope"]');
    useLearningProgressStore.getState().loadFor('member-a');
    expect(useLearningProgressStore.getState().completed).toEqual({});

    reset();
    localStorage.setItem('logbook.learning-progress.v2.member-a', '{ not json');
    useLearningProgressStore.getState().loadFor('member-a');
    expect(useLearningProgressStore.getState().completed).toEqual({});

    reset();
    localStorage.setItem('logbook.learning-progress.v2.member-a', JSON.stringify({ good: true, bad: 'yes' }));
    useLearningProgressStore.getState().loadFor('member-a');
    expect(useLearningProgressStore.getState().completed).toEqual({ good: true });
  });

  it('clears progress and the dashboard dismissal together on reset', () => {
    useLearningProgressStore.getState().loadFor('member-a');
    useLearningProgressStore.getState().setStepComplete('getting-started', 'dashboard', true);
    useLearningProgressStore.getState().dismissPrompt();
    expect(localStorage.getItem('logbook.learning-prompt-dismissed.v1.member-a')).toBe('1');

    useLearningProgressStore.getState().reset();

    expect(useLearningProgressStore.getState().completed).toEqual({});
    // Un-dismissed on purpose: a member starting over needs the dashboard
    // prompt back, or there is no route to the lessons from where they land.
    expect(useLearningProgressStore.getState().promptDismissed).toBe(false);
    expect(localStorage.getItem('logbook.learning-progress.v2.member-a')).toBeNull();
    expect(localStorage.getItem('logbook.learning-prompt-dismissed.v1.member-a')).toBeNull();
  });

  it('remembers a dismissal per member', () => {
    useLearningProgressStore.getState().loadFor('member-a');
    useLearningProgressStore.getState().dismissPrompt();

    useLearningProgressStore.getState().loadFor('member-b');
    expect(useLearningProgressStore.getState().promptDismissed).toBe(false);

    useLearningProgressStore.getState().loadFor('member-a');
    expect(useLearningProgressStore.getState().promptDismissed).toBe(true);
  });

  it('does not delete a step another tab recorded', () => {
    useLearningProgressStore.getState().loadFor('member-a');
    useLearningProgressStore.getState().setStepComplete('getting-started', 'dashboard', true);

    // A second tab, holding its own snapshot from before that write, records a
    // different step straight to storage.
    localStorage.setItem(
      'logbook.learning-progress.v2.member-a',
      JSON.stringify({ 'getting-started.dashboard': true, 'mobile.install': true })
    );

    useLearningProgressStore.getState().setStepComplete('getting-started', 'account', true);

    const persisted: unknown = JSON.parse(localStorage.getItem('logbook.learning-progress.v2.member-a') ?? '{}');
    expect(persisted).toEqual({
      'getting-started.dashboard': true,
      'mobile.install': true,
      'getting-started.account': true,
    });
    // The merged result is adopted, so this tab stops overwriting from a stale
    // snapshot on its next write too.
    expect(useLearningProgressStore.getState().completed).toEqual(persisted);
  });

  it('does not undo another tab’s change to a step in its stale snapshot', () => {
    const { loadFor, setStepComplete } = useLearningProgressStore.getState();
    loadFor('member-a');
    setStepComplete('getting-started', 'dashboard', true);
    const key = 'logbook.learning-progress.v2.member-a';
    localStorage.setItem(key, JSON.stringify({ 'getting-started.dashboard': false }));

    setStepComplete('getting-started', 'account', true);

    const expected = { 'getting-started.dashboard': false, 'getting-started.account': true };
    expect(JSON.parse(localStorage.getItem(key) ?? '{}')).toEqual(expected);
    expect(useLearningProgressStore.getState().completed).toEqual(expected);
  });

  it('does not restore other checkmarks after a reset in another tab', () => {
    const { loadFor, setStepComplete } = useLearningProgressStore.getState();
    loadFor('member-a');
    setStepComplete('getting-started', 'dashboard', true);
    const key = 'logbook.learning-progress.v2.member-a';
    localStorage.removeItem(key);

    setStepComplete('getting-started', 'account', true);

    const expected = { 'getting-started.account': true };
    expect(JSON.parse(localStorage.getItem(key) ?? '{}')).toEqual(expected);
    expect(useLearningProgressStore.getState().completed).toEqual(expected);
  });

  it('still lets a member untick a step', () => {
    useLearningProgressStore.getState().loadFor('member-a');
    useLearningProgressStore.getState().setStepComplete('getting-started', 'dashboard', true);
    useLearningProgressStore.getState().setStepComplete('getting-started', 'dashboard', false);

    expect(useLearningProgressStore.getState().completed).toEqual({ 'getting-started.dashboard': false });
  });

  it('still tracks progress in memory when there is no signed-in member', () => {
    useLearningProgressStore.getState().loadFor(null);
    useLearningProgressStore.getState().setStepComplete('getting-started', 'dashboard', true);

    expect(useLearningProgressStore.getState().completed).toEqual({ 'getting-started.dashboard': true });
    expect(localStorage.length).toBe(0);
  });
});
