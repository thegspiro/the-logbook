import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { EditKindChoice } from './EditKindChoice';

const renderChoice = (props: Partial<ComponentProps<typeof EditKindChoice>> = {}) =>
  render(
    <EditKindChoice
      kind="minor"
      note=""
      onKindChange={vi.fn()}
      onNoteChange={vi.fn()}
      isPublic
      changesWaiting={false}
      {...props}
    />
  );

describe('EditKindChoice', () => {
  it('promises an immediate public change only for a person', () => {
    const { unmount } = renderChoice({ minorGoesLive: true });
    expect(screen.getByText('This change reaches the public copy straight away.')).toBeInTheDocument();
    unmount();
    renderChoice();
    expect(screen.getByText(/is held until it is cleared, even when marked minor/)).toBeInTheDocument();
  });

  it('says a minor edit waits behind changes already waiting', () => {
    renderChoice({ minorGoesLive: true, changesWaiting: true });
    expect(screen.getByText(/this one waits with them/)).toBeInTheDocument();
  });
});
