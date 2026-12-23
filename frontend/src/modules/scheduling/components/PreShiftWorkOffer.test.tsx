import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { PreShiftEligibleShift } from '../services/api';

vi.mock('../services/api', () => ({ schedulingService: { startPreShiftWork: vi.fn() } }));
vi.mock('../../../hooks/useTimezone', () => ({ useTimezone: () => 'America/Chicago' }));

import PreShiftWorkOffer from './PreShiftWorkOffer';

const shift = {
  id: 's1',
  shift_date: '2026-12-24',
  start_time: '2026-12-24T12:00:00Z',
  end_time: '2026-12-25T00:00:00Z',
  position: 'ems',
  apparatus_name: 'Engine 1',
} as unknown as PreShiftEligibleShift;

describe('PreShiftWorkOffer', () => {
  it('names the seat in words, not by its stored code', async () => {
    const user = userEvent.setup();
    render(<PreShiftWorkOffer shifts={[shift]} onStarted={vi.fn()} />);

    await user.click(screen.getByRole('button', { name: /Doing pre-shift work/ }));

    expect(screen.getByText(/· EMT/)).toBeInTheDocument();
    expect(screen.queryByText(/· ems/)).not.toBeInTheDocument();
  });
});
