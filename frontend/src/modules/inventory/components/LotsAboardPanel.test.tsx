import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import LotsAboardPanel from './LotsAboardPanel';

const onSave = vi.fn();
const LOT = { id: 'lot-1', lotNumber: 'A1', quantity: 3, isExpired: false };

const edit = async () => {
  const user = userEvent.setup();
  render(<LotsAboardPanel lots={[LOT]} onSave={(...a: unknown[]) => onSave(...a) as Promise<boolean>} />);
  await user.click(screen.getByRole('button', { name: 'Correct' }));
  return user;
};

describe('LotsAboardPanel', () => {
  beforeEach(() => {
    onSave.mockReset();
    onSave.mockResolvedValue(true);
  });

  it('does not take a lot off the truck because its quantity box was cleared', async () => {
    const user = await edit();
    await user.clear(screen.getByLabelText('Quantity'));

    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    expect(screen.getByText(/Enter how many are aboard/)).toBeInTheDocument();
    expect(onSave).not.toHaveBeenCalled();
  });

  it('keeps what was typed when the save fails', async () => {
    onSave.mockResolvedValue(false);
    const user = await edit();
    await user.clear(screen.getByLabelText('Lot #'));
    await user.type(screen.getByLabelText('Lot #'), 'B2');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(onSave).toHaveBeenCalledWith('lot-1', { quantity: 3, lotNumber: 'B2' });
    expect(screen.getByLabelText('Lot #')).toHaveValue('B2');
  });

  it('closes the editor once the lot is saved, zero included', async () => {
    const user = await edit();
    await user.clear(screen.getByLabelText('Quantity'));
    await user.type(screen.getByLabelText('Quantity'), '0');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(onSave).toHaveBeenCalledWith('lot-1', { quantity: 0 });
    expect(screen.queryByLabelText('Quantity')).not.toBeInTheDocument();
  });
});
