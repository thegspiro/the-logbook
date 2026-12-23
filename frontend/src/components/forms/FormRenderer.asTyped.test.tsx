/**
 * Answers are sent as typed. An HTML sanitizer used to run over them first,
 * which dropped anything after a "<" and turned "&" into "&amp;". The server
 * and React each escape for themselves.
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('../../services/api', () => ({ formsService: {} }));
vi.mock('../../hooks/useRanks', () => ({
  useRanks: () => ({ formatRank: (r: string) => r, ranks: [], loading: false }),
}));

import FormRenderer from './FormRenderer';
import type { FieldDefinition } from './FieldRenderer';

const base = { required: false, sort_order: 0, width: 'full' };
const note: FieldDefinition = { ...base, id: 'note', label: 'Note', field_type: 'text' };

describe('FormRenderer answers', () => {
  it('sends the text the member typed', async () => {
    const onSubmit = vi.fn().mockResolvedValue(true);
    const user = userEvent.setup();
    render(<FormRenderer fields={[note]} onSubmit={onSubmit} />);

    await user.type(screen.getByLabelText(/Note/), 'BP <90 & falling');
    await user.click(screen.getByRole('button', { name: /submit/i }));

    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith({ note: 'BP <90 & falling' }));
  });

  it('locks time questions along with the rest of a read-only form', () => {
    render(
      <FormRenderer
        readOnly
        fields={[
          { ...base, id: 'at', label: 'Arrived', field_type: 'time' },
          { ...base, id: 'when', label: 'Reported', field_type: 'datetime' },
        ]}
      />
    );

    const controls = [...screen.getAllByRole('combobox'), screen.getByLabelText(/Reported/, { selector: 'input' })];
    expect(controls).toHaveLength(7);
    controls.forEach((control) => expect(control).toBeDisabled());
  });
});
