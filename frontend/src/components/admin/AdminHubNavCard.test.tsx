import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import AdminHubNavCard from './AdminHubNavCard';

const renderCard = () =>
  render(
    <AdminHubNavCard current={{ label: 'Roster', hint: 'Everyone in the department' }}>
      <button type="button" data-hub-label="Add & Import" data-hub-hint="One member, or a whole file">
        Add
      </button>
    </AdminHubNavCard>
  );

const line = () => screen.getByTestId('admin-hub-hint');

describe('AdminHubNavCard', () => {
  it('describes the open section', () => {
    renderCard();
    expect(line()).toHaveTextContent('Roster: Everyone in the department');
    expect(line()).toHaveAttribute('aria-live', 'polite');
  });

  it('describes the section a mouse points at, and goes back when it leaves', () => {
    renderCard();

    fireEvent.pointerOver(screen.getByRole('button'), { pointerType: 'mouse' });
    expect(line()).toHaveTextContent('Add & Import: One member, or a whole file');
    // A tab carries its own description for a screen reader.
    expect(line()).toHaveAttribute('aria-live', 'off');

    // Out to nowhere, so the pointer leaves the card as well as the button.
    fireEvent.pointerOut(screen.getByRole('button'), { pointerType: 'mouse' });
    expect(line()).toHaveTextContent('Roster: Everyone in the department');
  });

  it('describes the section the keyboard reaches', async () => {
    const user = userEvent.setup();
    renderCard();

    await user.tab();
    expect(line()).toHaveTextContent('Add & Import: One member, or a whole file');
    await user.tab();
    expect(line()).toHaveTextContent('Roster: Everyone in the department');
  });

  // A tap opens the page; the line must say what that page is, not stay on
  // whatever the finger landed on.
  it('ignores a finger', () => {
    renderCard();

    fireEvent.pointerOver(screen.getByRole('button'), { pointerType: 'touch' });
    expect(line()).toHaveTextContent('Roster: Everyone in the department');
  });
});
