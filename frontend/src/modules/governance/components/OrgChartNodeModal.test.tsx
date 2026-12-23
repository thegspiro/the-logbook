/**
 * Forms review F-9: the position's contact phone was a plain text box, so a
 * phone showed the full keyboard, and the browser offered the officer's own
 * number for a line that belongs to the position.
 */
import { beforeEach, describe, it, expect, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../../../test/utils';
import type { OrgChartNode } from '../types/orgChart';
import { OrgChartNodeModal } from './OrgChartNodeModal';

describe('OrgChartNodeModal contact phone', () => {
  it('is a phone field that does not offer the officer their own number', () => {
    renderWithRouter(
      <OrgChartNodeModal
        isOpen
        nodes={[]}
        members={[]}
        roles={[]}
        ranks={[]}
        isSaving={false}
        onCancel={vi.fn()}
        onSave={vi.fn()}
      />
    );

    const phone = screen.getByLabelText(/Contact phone/);
    expect(phone).toHaveAttribute('type', 'tel');
    expect(phone).toHaveAttribute('autocomplete', 'off');
  });
});

describe('OrgChartNodeModal people and changes', () => {
  const seat: OrgChartNode = {
    id: 'seat-1',
    title: 'Chaplain',
    holders: [],
    sortOrder: 0,
    isPublished: true,
    depth: 0,
  };
  const onSave = vi.fn();
  const onCancel = vi.fn();

  beforeEach(() => {
    onSave.mockReset();
    onSave.mockResolvedValue(undefined);
    onCancel.mockReset();
  });

  const renderSeat = (holders: OrgChartNode['holders'], saveError?: string) =>
    renderWithRouter(
      <OrgChartNodeModal
        isOpen
        editingNode={{ ...seat, holders }}
        nodes={[]}
        members={[{ id: 'user-1', name: 'Dana Reyes' }]}
        roles={[]}
        ranks={[]}
        isSaving={false}
        saveError={saveError}
        onCancel={onCancel}
        onSave={onSave}
      />
    );

  it('keeps the name a member is shown under through an unrelated save', async () => {
    const user = userEvent.setup();
    renderSeat([{ userId: 'user-1', name: 'Rev. D. Reyes', displayName: 'Rev. D. Reyes' }]);

    expect(screen.getByLabelText(/Show this name instead/)).toHaveValue('Rev. D. Reyes');
    await user.click(screen.getByRole('button', { name: 'Save position' }));

    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        holders: [expect.objectContaining({ userId: 'user-1', displayName: 'Rev. D. Reyes' })],
      })
    );
  });

  it('names a holder who is no longer a current member', () => {
    renderSeat([{ userId: 'user-gone', name: 'Pat Doe' }]);
    expect(screen.getByLabelText('Person 1')).toHaveDisplayValue('Pat Doe (not a current member)');
  });

  it('asks before Cancel throws away what was typed', async () => {
    const user = userEvent.setup();
    renderSeat([]);
    await user.type(screen.getByLabelText(/What is this position in charge of/), 'Pastoral care.');
    await user.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(onCancel).not.toHaveBeenCalled();
    await user.click(await screen.findByRole('button', { name: 'Discard changes' }));
    await waitFor(() => expect(onCancel).toHaveBeenCalledTimes(1));
  });

  it('closes at once when nothing was changed', async () => {
    const user = userEvent.setup();
    renderSeat([{ userId: 'user-1', name: 'Dana Reyes' }]);
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('shows why a save failed inside the dialog', () => {
    renderSeat([], 'Another position already reports here');
    expect(screen.getByRole('alert')).toHaveTextContent('Another position already reports here');
  });

  it('stops at the most people a position can hold', () => {
    renderSeat(Array.from({ length: 25 }, (_, i) => ({ name: `Trustee ${i + 1}` })));
    expect(screen.getByRole('button', { name: 'Add a person' })).toBeDisabled();
    expect(screen.getByText(/at most 25 people/)).toBeInTheDocument();
  });

  it.each([
    [/Position title/, '150'],
    [/What is this position in charge of/, '2000'],
    [/Contact email/, '320'],
    [/Contact phone/, '50'],
  ])('limits %s to what the server stores', (label, limit) => {
    renderSeat([]);
    expect(screen.getByLabelText(label)).toHaveAttribute('maxlength', limit);
  });
});
