const mockDriverCandidates = vi.fn();

vi.mock('../../../services/api', () => ({
  apparatusEventService: {
    getAssignableMembers: () => Promise.resolve([]),
    getDriverCandidates: (...args: unknown[]) => mockDriverCandidates(...args) as unknown,
  },
}));

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen } from '@testing-library/react';
import { renderWithRouter } from '../../../test/utils';
import {
  ApparatusEventEvocMode,
  ApparatusEventSeatType,
  type CrewSeat,
  type CrewUnit,
} from '../../../types/apparatusEvent';
import { AssignSeatDialog } from './AssignSeatDialog';

const seat = { id: 'seat-1', name: 'Driver', seat_type: ApparatusEventSeatType.DRIVER } as CrewSeat;
const unit = { id: 'unit-1', unit_number: 'E1', required_evoc_level_name: 'EVOC 3', seats: [seat] } as CrewUnit;
const target = { unit, seat, label: 'Driver' };

const renderDialog = () =>
  renderWithRouter(<AssignSeatDialog eventId="night-1" target={target} onClose={vi.fn()} onAssigned={vi.fn()} />);

describe('AssignSeatDialog driver rule', () => {
  beforeEach(() => {
    mockDriverCandidates.mockReset();
  });

  it('does not say anyone can drive while the check is running', () => {
    mockDriverCandidates.mockReturnValue(new Promise(() => undefined));
    renderDialog();
    expect(screen.getByText('Checking…')).toBeInTheDocument();
    expect(screen.queryByText(/anyone can drive/)).not.toBeInTheDocument();
  });

  it('does not say anyone can drive when the check failed', async () => {
    mockDriverCandidates.mockRejectedValue(new Error('offline'));
    renderDialog();
    expect(await screen.findByText(/Could not check who can drive/)).toBeInTheDocument();
    expect(screen.queryByText(/anyone can drive/)).not.toBeInTheDocument();
  });

  it('says so once the check finds no level on the apparatus', async () => {
    mockDriverCandidates.mockResolvedValue({
      evoc_mode: ApparatusEventEvocMode.ENFORCE,
      required_evoc_level_name: null,
      candidates: [],
    });
    renderDialog();
    expect(await screen.findByText(/anyone can drive it/)).toBeInTheDocument();
  });
});
